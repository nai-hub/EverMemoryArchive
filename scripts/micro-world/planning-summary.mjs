import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trials, start, outcome } from "./planning.mjs";
const rows = readFileSync(process.argv[2] ?? new URL("planning.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
let seen = 0;
for (const trial of trials) {
  const group = rows.filter((r) => r.id === trial.id);
  assert.ok(group.length && group.length <= 6, trial.id);
  const { world } = start(trial);
  const actions = [];
  for (const [index, row] of group.entries()) {
    seen++;
    assert.equal(row.i, index);
    assert.deepEqual(row.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
    assert.equal(row.view, world.view());
    assert.deepEqual(JSON.parse(row.raw), row.call);
    assert.deepEqual(world.act(row.call), row.receipt);
    assert.deepEqual(world.snapshot(), row.after);
    assert.equal(outcome(row, index), row.end);
    assert.equal(!!row.end, index === group.length - 1);
    actions.push(row.call.tool + row.call.target + (row.receipt.ok ? "" : "×"));
  }
  console.log(trial.id, group.at(-1).end, actions.join(" → "));
}
assert.equal(seen, rows.length);
console.log({ seen });
