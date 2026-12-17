import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createWorld } from "./world.mjs";

const [meta, ...runs] = readFileSync(
  process.argv[2] ?? new URL("wishes.jsonl", import.meta.url),
  "utf8",
)
  .trim()
  .split("\n")
  .map(JSON.parse);
const modes = ["base", "once", "keep"];
const stats = [];
for (const seed of meta.seeds)
  for (const lit of [false, true])
    for (const id of Object.keys(meta.personas)) {
      let first;
      for (const mode of modes) {
        const row = runs[stats.length];
        assert.deepEqual([row.seed, row.lit, row.id, row.mode], [seed, lit, id, mode]);
        const { history } = row;
        if (mode === "once") first = history[0];
        if (mode === "keep") assert.deepEqual(history[0], first);
        const world = createWorld({ lit });
        const seen = new Set(),
          answers = new Set();
        const s = {
          steps: history.length,
          inspect: 0,
          repeated: 0,
          identical: 0,
          use: 0,
          fail: 0,
          play: 0,
          read: 0,
          stop: 0,
        };
        assert.ok(history.length > 0 && history.length <= 6);
        for (const [index, step] of history.entries()) {
          const { wish, ...call } = JSON.parse(step.raw);
          assert.equal(typeof wish, mode !== "base" && index === 0 ? "string" : "undefined");
          assert.equal(wish, step.wish);
          assert.deepEqual(call, step.call);
          assert.equal(step.view, world.view());
          assert.ok(!world.snapshot().done);
          assert.deepEqual(world.act(call), step.receipt);
          assert.deepEqual(world.snapshot(), step.after);
          const { tool, target } = call;
          if (!step.receipt.ok) s.fail++;
          if (tool === "inspect") {
            s.inspect++;
            if (seen.has(target)) s.repeated++;
            seen.add(target);
            const key = JSON.stringify([target, step.receipt.message]);
            if (answers.has(key)) s.identical++;
            answers.add(key);
          }
          if (tool === "use" && step.receipt.ok) {
            s.use++;
            if (["风铃", "八音盒"].includes(target)) s.play = 1;
            if (target === "小说") s.read = 1;
          }
          if (step.receipt.done) s.stop++;
        }
        assert.ok(s.stop || s.steps === 6);
        stats.push({
          mode,
          id,
          s,
          actions: history.map((x) => x.call.tool + "." + x.call.target).join("/"),
        });
      }
    }
assert.equal(runs.length, stats.length);
const group = (mode, id) => stats.filter((x) => x.mode === mode && (!id || x.id === id));
for (const id of [undefined, ...Object.keys(meta.personas)])
  for (const mode of modes) {
    const g = group(mode, id);
    const sums = Object.fromEntries(
      Object.keys(g[0].s).map((k) => [k, g.reduce((a, x) => a + x.s[k], 0)]),
    );
    console.log(id ?? "all", mode, g.length, JSON.stringify(sums));
  }
for (const mode of ["base", "once"]) {
  const keep = group("keep");
  console.log(
    mode,
    "→ keep changed",
    group(mode).filter((x, i) => x.actions !== keep[i].actions).length,
  );
}
console.log(
  "generations",
  stats.reduce((n, x) => n + x.s.steps - Number(x.mode === "keep"), 0),
);
