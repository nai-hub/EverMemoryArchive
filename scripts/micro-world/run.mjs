import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withModel } from "./local-model.mjs";
import { LlamaCompletion } from "node-llama-cpp";
import { openGate, MAX_INPUT, MAX_OUTPUT } from "./gate.mjs";
import { personas, trial, schema, instructions } from "./experiment.mjs";

await withModel(async ({ llama, model, info }) => {
  const root = mkdtempSync(join(tmpdir(), "ema-micro-"));
  console.log(root);
  const log = (event) =>
    appendFileSync(join(root, "trace.jsonl"), JSON.stringify(event) + "\n", { mode: 0o600 });
  const settings = { temperature: 0.55, topP: 0.9, topK: 20, seed: 391 };
  log({ ...info, settings, instructions, personas });
  const grammar = await llama.createGrammarForJsonSchema(schema);
  for (const lit of [false, true]) {
    const gate = openGate(join(root, lit ? "light" : "dark"));
    try {
      for (const id of Object.keys(personas)) {
        const context = await model.createContext({ contextSize: 4096, threads: 6 });
        try {
          const completion = new LlamaCompletion({ contextSequence: context.getSequence() });
          const end = await trial({
            id,
            lit,
            gate,
            prepare(prompt, index) {
              const tokens = model.tokenize(prompt, true);
              if (tokens.length > MAX_INPUT) throw Error("Input limit");
              return () =>
                completion.generateCompletion(tokens, {
                  ...settings,
                  seed: settings.seed + index,
                  grammar,
                  maxTokens: MAX_OUTPUT,
                  signal: AbortSignal.timeout(90000),
                });
            },
            onStep(step) {
              log({ id, lit, ...step });
              console.log(id, lit, step.raw, step.receipt.message);
            },
          });
          log({ id, lit, end });
        } finally {
          await context.dispose();
        }
      }
    } finally {
      gate.close();
    }
  }
});
