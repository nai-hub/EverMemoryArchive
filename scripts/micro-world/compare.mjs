import { mkdtempSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { LlamaCompletion } from "node-llama-cpp";
import { withModel } from "./local-model.mjs";
import { personas } from "./experiment.mjs";
import { openGate, MAX_STEPS, MAX_INPUT, MAX_OUTPUT } from "./gate.mjs";
import { request } from "./wish.mjs";
import { createWorld } from "./world.mjs";

const seeds = [391, 1103, 2069, 3541, 5021, 6277];
const settings = { temperature: 0.55, topP: 0.9, topK: 20 };
await withModel(async ({ llama, model, info }) => {
  const dir = mkdtempSync(join(tmpdir(), "ema-wish-"));
  console.log(dir);
  const log = (row) =>
    appendFileSync(join(dir, "runs.jsonl"), JSON.stringify(row) + "\n", { mode: 0o600 });
  log({ ...info, seeds, personas, settings });
  const grammars = new Map();
  const context = await model.createContext({ contextSize: 4096, threads: 6 });
  const sequence = context.getSequence();
  const completion = new LlamaCompletion({ contextSequence: sequence });
  try {
    for (const seed of seeds)
      for (const lit of [false, true])
        for (const id of Object.keys(personas)) {
          let first;
          for (const mode of ["base", "once", "keep"]) {
            await sequence.clearHistory();
            const world = createWorld({ lit });
            const history = [];
            const gate = openGate(join(dir, [seed, lit, id, mode].join("-")));
            try {
              for (let i = 0; i < MAX_STEPS; i++) {
                const view = world.view();
                // Fork from exactly the same elicited response, replaying only the local world.
                if (mode === "keep" && !i) {
                  world.act(first.call);
                  history.push(first);
                  if (first.receipt.done) break;
                  continue;
                }
                const { prompt, schema } = request(mode, personas[id], history, view);
                if (!grammars.has(schema))
                  grammars.set(schema, await llama.createGrammarForJsonSchema(schema));
                const tokens = model.tokenize(prompt, true);
                if (tokens.length > MAX_INPUT) throw Error("Input limit");
                const record = await gate.step(
                  id,
                  i,
                  () =>
                    completion.generateCompletion(tokens, {
                      ...settings,
                      seed: seed + i,
                      grammar: grammars.get(schema),
                      maxTokens: MAX_OUTPUT,
                      signal: AbortSignal.timeout(90000),
                    }),
                  (raw) => {
                    const { wish, ...call } = JSON.parse(raw);
                    const receipt = world.act(call);
                    return { raw, wish, call, receipt, view, after: world.snapshot() };
                  },
                );
                history.push(record);
                if (mode === "once" && !i) first = record;
                if (record.receipt.done) break;
              }
              log({ seed, lit, id, mode, history });
              console.log(
                seed,
                lit,
                id,
                mode,
                history[0].wish ?? "",
                history.map((x) => x.call.tool + "." + x.call.target).join(" "),
              );
            } finally {
              gate.close();
            }
          }
        }
  } finally {
    await context.dispose();
  }
});
