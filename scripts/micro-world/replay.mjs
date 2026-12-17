import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createWorld } from "./world.mjs";

const [meta, ...rows] = readFileSync(
  process.argv[2] ?? new URL("sample.jsonl", import.meta.url),
  "utf8",
)
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
console.log(meta.model);
let index = 0;
for (const lit of [false, true]) {
  for (const [id, profile] of Object.entries(meta.personas)) {
    console.log("\n" + profile + " 初始" + (lit ? "亮灯" : "熄灯"));
    const world = createWorld({ lit });
    let count = 0;
    while (true) {
      const row = rows[index++];
      assert.equal(row?.id, id);
      assert.equal(row.lit, lit);
      if (row.end) {
        assert.ok(count > 0);
        assert.equal(row.end, world.snapshot().done ? "stop" : "limit");
        if (row.end === "limit") assert.equal(count, 6);
        console.log(row.end === "stop" ? "主动停下" : "到达上限");
        break;
      }
      assert.ok(++count <= 6 && !world.snapshot().done);
      assert.equal(world.view(), row.view);
      const call = JSON.parse(row.raw);
      assert.deepEqual(call, row.call);
      assert.deepEqual(world.act(call), row.receipt);
      assert.deepEqual(world.snapshot(), row.after);
      console.log(count, call.tool, call.target, "→", row.receipt.message);
    }
  }
}
assert.equal(index, rows.length);
