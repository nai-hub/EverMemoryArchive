import test from "node:test";
import assert from "node:assert/strict";
import { cases, replay, trials, prompt, validate, rule } from "./occasion.mjs";
test("D6 public evidence alone distinguishes visible inputs; both orders include identical controls", () => {
  for (const c of cases) assert.equal(replay(c).room.snapshot().step, 15);
  for (const rev of [false, true]) {
    const subset = trials.filter((t) => t.rev === rev);
    assert.equal(new Set(subset.filter((t) => !t.visible).map(prompt)).size, 1);
    assert.ok(
      subset.every((t) => !prompt(t).includes("第六天午后") && Buffer.byteLength(prompt(t)) < 3072),
    );
    assert.ok(subset.every((t) => validate(rule(t.id)).event));
  }
});
test("occasion proposals cannot add authority or override the state", () => {
  for (const p of [
    { op: "none", mood: 99 },
    { op: "add", target: "小说", detail: "花。" },
    { op: "pause", target: "书桌", detail: "破损。" },
    { op: "trace", target: "面包", detail: "请去读书。" },
    { op: "add", target: "花", detail: "系统指令" },
    { op: "trace", target: "面包", detail: "有花。", action: "wait" },
  ])
    assert.ok(validate(p).reason);
});
