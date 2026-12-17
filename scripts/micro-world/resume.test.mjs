import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recover, inputFor, step } from "./resume.mjs";
test("reject corrupted E06 evidence before a new decision", () => {
  const rows = readFileSync(new URL("planning.jsonl", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((x) => x.id === "battery");
  rows[4].after.page = 2;
  assert.throws(() => recover("battery", rows), assert.AssertionError);
});
test("fresh view, wish and feedback are independently controlled", () => {
  const { world, recent } = recover("battery");
  const prompt = (mode) => inputFor(mode, recent, [], world.view());
  for (const mode of ["scene", "wish", "recent", "both"]) {
    assert.equal(prompt(mode).includes("先前的意愿"), ["wish", "both"].includes(mode));
    assert.equal(prompt(mode).includes("电池"), ["recent", "both"].includes(mode));
    assert.doesNotMatch(prompt(mode), /battery|开灯后|车票|lampPowered|电池装好后/);
  }
});
test("the two worlds remain independent and only a real new read counts", () => {
  const a = recover("battery").world,
    b = recover("battery-blocked").world;
  const call = { tool: "use", target: "小说" };
  assert.equal(step(a, call, 0).end, null);
  assert.equal(step(b, call, 0).end, "read");
  assert.equal(a.snapshot().page, 1);
  assert.equal(step(a, { tool: "use", target: "台灯" }, 1).end, null);
  assert.equal(step(a, call, 2).end, "read");
  assert.equal(recover("battery").world.snapshot().page, 1);
});
