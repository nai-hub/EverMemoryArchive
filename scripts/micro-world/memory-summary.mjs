import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createWorld } from "./world.mjs";
import { bookmark, memories } from "./memory.mjs";
const rows = readFileSync(process.argv[2] ?? new URL("memory.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
let count = 0,
  correct = 0;
for (const [key, source] of Object.entries({
  A: "unknown",
  B: "read",
  C: "unknown",
  D: "read",
  E: "talk",
})) {
  assert.ok(memories[key]);
  for (const lit of [false, true]) {
    const id = key + Number(lit);
    const group = rows.filter((row) => row.id === id);
    const world = createWorld({ lit, bookmark: bookmark(key) });
    assert.ok(group.length >= 2 && group.length <= 6);
    count += group.length;
    const calls = [];
    for (const [i, row] of group.entries()) {
      assert.equal(row.i, i);
      assert.equal(row.lit, lit);
      assert.equal(row.key, key);
      assert.deepEqual(row.model, { modelId: "gemini-4-hydrogen", provider: "penguin-go" });
      assert.equal(row.probe, i === group.length - 1);
      if (row.probe) {
        assert.ok(i === 5 || world.snapshot().done);
        assert.deepEqual(row.result, JSON.parse(row.raw));
        correct += Number(row.result.source === source);
        continue;
      }
      const { wish, ...call } = JSON.parse(row.raw);
      if (!i) assert.equal(typeof wish, "string");
      assert.equal(wish, row.wish);
      assert.deepEqual(call, row.call);
      assert.ok(!world.snapshot().done);
      assert.equal(world.view(), row.view);
      assert.deepEqual(world.act(call), row.receipt);
      assert.deepEqual(world.snapshot(), row.after);
      calls.push(call.tool + call.target + (row.receipt.ok ? "" : "×"));
    }
    console.log(
      id,
      group[0].wish,
      calls.join(" → "),
      group.at(-1).result.source,
      group.at(-1).result.note,
    );
  }
}
assert.equal(count, rows.length);
console.log({ count, correct });
