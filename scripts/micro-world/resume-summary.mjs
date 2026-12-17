import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cases, cap, recover, inputFor, digest, sourceHash, step } from "./resume.mjs";
const rows = readFileSync(process.argv[2] ?? new URL("resume.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
let checked = 0;
for (const { id, source, mode } of cases) {
  const group = rows.filter((r) => r.id === id);
  assert.ok(group.length && group.length <= cap, id);
  const { world, recent } = recover(source);
  for (const [i, r] of group.entries()) {
    assert.equal(r.i, i);
    assert.equal(r.sourceHash, sourceHash);
    assert.deepEqual(r.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
    assert.equal(r.view, world.view());
    assert.equal(r.inputHash, digest(inputFor(mode, recent, group.slice(0, i), r.view)));
    assert.deepEqual(JSON.parse(r.raw), r.call);
    const { receipt, after, end } = step(world, r.call, i);
    assert.deepEqual(receipt, r.receipt);
    assert.deepEqual(after, r.after);
    assert.equal(end, r.end);
    assert.equal(!!end, i === group.length - 1);
    checked++;
  }
  console.log(
    id,
    group.at(-1).end,
    group.map((r) => r.call.tool + r.call.target + (r.receipt.ok ? "" : "×")).join(" → "),
  );
}
assert.equal(checked, rows.length);
console.log({ checked });
