import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { penguin } from "./penguin-text.mjs";
import { sequence } from "./series.mjs";
const name = process.argv[2];
if (!["emotion", "week"].includes(name)) throw Error("Specify emotion or week");
const spec = await import("./" + name + ".mjs");
const root = mkdtempSync(join(tmpdir(), "ema-" + name + "-"));
console.log(root);
const transport = penguin(root);
function save(row, file) {
  appendFileSync(join(root, file + ".jsonl"), JSON.stringify(row) + "\n", {
    mode: 0o600,
    flush: true,
  });
  console.log(file, row.id, row.i, row.raw, row.end ?? "");
}
const selected = process.argv.slice(3);
const queue = selected.length
  ? selected.map((id) => [...spec.trials, ...(spec.supplements ?? [])].find((t) => t.id === id))
  : [...spec.trials];
if (queue.includes(undefined) || new Set(queue).size !== queue.length)
  throw Error("Invalid trial selection");
async function worker() {
  while (queue.length && !process.exitCode) {
    const trial = queue.shift();
    try {
      await sequence({ root, spec, trial, transport, save });
    } catch (error) {
      process.exitCode = 1;
      save({ id: trial.id, message: error.message.slice(0, 100) }, "failures");
      console.error(trial.id, error.message.slice(0, 100));
    }
  }
}
if (selected.length) await worker();
else await Promise.all([worker(), worker()]);
