import { openGate, MAX_STEPS } from "./gate.mjs";
import { penguin } from "./penguin-text.mjs";
import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trials, start, prompt, outcome } from "./planning.mjs";

const root = mkdtempSync(join(tmpdir(), "ema-e06-"));
console.log(root);
const transport = penguin(root);
const queue = trials.slice();
async function run(trial) {
  const { world, prior } = start(trial);
  const gate = openGate(join(root, trial.id), { outputReservation: 1300 });
  const history = [];
  try {
    for (let i = 0; i < MAX_STEPS; i++) {
      const view = world.view();
      const input = prompt(prior, history, view);
      if (Buffer.byteLength(input) > 3072) throw Error("input limit");
      transport.check();
      const row = await gate.step(
        "yun",
        i,
        () => transport.generate(input),
        (data) => {
          const { model, tokens, raw, result: call } = transport.parse(data);
          const receipt = world.act(call);
          return {
            id: trial.id,
            i,
            model,
            tokens,
            raw,
            view,
            call,
            receipt,
            after: world.snapshot(),
          };
        },
      );
      const end = outcome(row, i);
      appendFileSync(join(root, "records.jsonl"), JSON.stringify({ ...row, end }) + "\n", {
        mode: 0o600,
      });
      console.log(trial.id, i, row.raw, row.receipt.message, end ?? "");
      history.push(row);
      if (end) break;
    }
  } finally {
    gate.close();
  }
}
async function worker() {
  while (queue.length) {
    const trial = queue.shift();
    try {
      await run(trial);
    } catch (error) {
      console.error(trial.id, error.name, error.message.slice(0, 100));
      process.exitCode = 1;
    }
  }
}
await Promise.all([worker(), worker(), worker()]);
