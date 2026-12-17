import test from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "./world.mjs";

test("sealed contents and remote objects cannot be detected by guessing names", () => {
  const w = createWorld();
  assert.doesNotMatch(w.view(), /八音盒|风铃/);
  const before = w.snapshot();
  for (const tool of ["inspect", "use", "take", "put"]) {
    const absent = w.act({ tool, target: "不存在" });
    assert.equal(absent.ok, false);
    for (const target of ["八音盒", "风铃"]) assert.deepEqual(w.act({ tool, target }), absent);
  }
  assert.deepEqual(w.snapshot(), before);
  assert.match(w.act({ tool: "use", target: "盒子" }).message, /八音盒/);
  assert.equal(w.act({ tool: "take", target: "八音盒" }).ok, true);
  assert.equal(w.act({ tool: "use", target: "盒子" }).ok, true);
  assert.equal(w.act({ tool: "move", target: "阳台" }).ok, true);
  assert.equal(w.act({ tool: "use", target: "八音盒" }).ok, true);
  assert.equal(w.act({ tool: "put", target: "八音盒" }).ok, true);
  assert.equal(w.snapshot().locations["八音盒"], "阳台");
});

test("reading follows the lamp location and holds progress after failure", () => {
  const w = createWorld();
  const read = () => w.act({ tool: "use", target: "小说" }).ok;
  assert.equal(read(), false);
  assert.equal(w.snapshot().page, 0);
  assert.equal(w.act({ tool: "use", target: "台灯" }).ok, true);
  assert.equal(read(), true);
  for (const [tool, target] of [
    ["take", "台灯"],
    ["move", "阳台"],
    ["put", "台灯"],
    ["move", "书房"],
  ]) {
    assert.equal(w.act({ tool, target }).ok, true);
  }
  assert.equal(read(), false);
  assert.equal(w.snapshot().page, 1);
  assert.doesNotMatch(w.view(), /台灯/);
  assert.equal(w.act({ tool: "take", target: "小说" }).ok, true);
  assert.equal(w.act({ tool: "move", target: "阳台" }).ok, true);
  assert.equal(read(), true);
  assert.equal(read(), true);
  assert.equal(read(), false);
  assert.equal(w.snapshot().page, 3);
});

test("invalid calls and actions following stop cannot modify the world", () => {
  const w = createWorld({ lit: true });
  const before = w.snapshot();
  for (const call of [
    null,
    {},
    { tool: "use", target: "小说", page: 3 },
    { tool: "take", target: "盒子" },
  ]) {
    assert.equal(w.act(call).ok, false);
  }
  assert.deepEqual(w.snapshot(), before);
  assert.equal(w.act({ tool: "use", target: "小说" }).ok, true);
  assert.equal(w.act({ tool: "stop", target: "" }).done, true);
  const final = w.snapshot();
  assert.equal(w.act({ tool: "use", target: "台灯" }).ok, false);
  assert.deepEqual(w.snapshot(), final);
});
