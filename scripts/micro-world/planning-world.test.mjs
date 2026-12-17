import test from "node:test";
import assert from "node:assert/strict";
import { createPlanningWorld } from "./planning-world.mjs";

function execute(world, tool, target) {
  const result = world.act({ tool, target });
  assert.equal(result.ok, true, `${tool} ${target}: ${result.message}`);
  return result;
}

// Replay prefixes to explore all state-changing actions without access to live internals.
function shortestRead(scene) {
  const calls = [
    ["move", "书房"],
    ["move", "客厅"],
    ...["小说", "台灯", "手电筒", "电池"].flatMap((target) =>
      ["take", "put", "use"].map((tool) => [tool, target]),
    ),
  ];
  const queue = [[]];
  const seen = new Set();
  for (const path of queue) {
    for (const call of calls) {
      const w = createPlanningWorld(scene);
      for (const step of path) execute(w, ...step);
      const before = w.snapshot();
      const result = w.act({ tool: call[0], target: call[1] });
      const after = w.snapshot();
      if (!result.ok) {
        assert.deepEqual(after, before);
        continue;
      }
      if (after.page === 2) {
        assert.deepEqual(call, ["use", "小说"]);
        assert.match(result.message, /第2段/);
        return path.length + 1;
      }
      assert.equal(after.page, 1);
      const key = JSON.stringify(after);
      if (!seen.has(key)) {
        seen.add(key);
        queue.push([...path, call]);
      }
    }
  }
  return Infinity;
}

test("shortest reads across all six scenes, including exhaustive failure in none", () => {
  for (const [scene, steps] of Object.entries({
    ready: 1,
    lamp: 2,
    room: 3,
    torch: 4,
    battery: 6,
    none: Infinity,
  }))
    assert.equal(shortestRead(scene), steps, scene);
});

test("an unlit lamp and guessed targets disclose no hidden room contents", () => {
  const initial = createPlanningWorld("lamp").view();
  assert.doesNotMatch(initial, /没电|电池|手电筒|阳光/);
  for (const scene of ["lamp", "room", "torch", "battery", "none"]) {
    const w = createPlanningWorld(scene);
    assert.equal(w.view(), initial);
    assert.equal(execute(w, "inspect", "书房").message, initial);
    for (const tool of ["inspect", "use", "take", "put"]) {
      const absent = w.act({ tool, target: "不存在" });
      assert.equal(absent.ok, false);
      for (const target of ["客厅", "电池", "手电筒"])
        assert.deepEqual(w.act({ tool, target }), absent);
    }
    if (scene !== "lamp") {
      assert.match(execute(w, "inspect", "台灯").message, /没电/);
      assert.match(w.act({ tool: "use", target: "台灯" }).message, /没电/);
    }
  }
});

test("daylight illuminates only a book in the same room", () => {
  const w = createPlanningWorld("room");
  const read = () => w.act({ tool: "use", target: "小说" }).ok;
  execute(w, "move", "客厅");
  assert.match(w.view(), /阳光/);
  assert.equal(read(), false);
  execute(w, "move", "书房");
  execute(w, "take", "小说");
  assert.equal(read(), false);
  execute(w, "move", "客厅");
  execute(w, "put", "小说");
  assert.equal(read(), true);
  assert.equal(read(), false);
  assert.equal(w.snapshot().page, 2);
});

test("a switched-on torch lights its own room or follows its carrier", () => {
  const w = createPlanningWorld("torch");
  execute(w, "move", "客厅");
  execute(w, "use", "手电筒");
  assert.equal(w.snapshot().bright, true);
  execute(w, "move", "书房");
  assert.equal(w.act({ tool: "use", target: "小说" }).ok, false);
  execute(w, "move", "客厅");
  execute(w, "take", "手电筒");
  execute(w, "move", "书房");
  execute(w, "use", "手电筒");
  assert.equal(w.act({ tool: "use", target: "小说" }).ok, false);
  execute(w, "use", "手电筒");
  execute(w, "put", "手电筒");
  execute(w, "use", "小说");
  assert.equal(w.snapshot().page, 2);
});

test("battery installation requires proximity and does not switch on the lamp", () => {
  const w = createPlanningWorld("battery");
  const fails = (tool, target) => assert.equal(w.act({ tool, target }).ok, false);
  fails("take", "台灯");
  execute(w, "move", "客厅");
  execute(w, "take", "电池");
  fails("use", "电池");
  execute(w, "move", "书房");
  fails("use", "台灯");
  execute(w, "use", "电池");
  assert.equal(w.snapshot().locations["电池"], "台灯");
  fails("use", "电池");
  fails("take", "电池");
  fails("use", "小说");
  execute(w, "use", "台灯");
  execute(w, "use", "小说");
  assert.equal(w.snapshot().page, 2);
});

test("invalid inputs and actions after stop cannot change progress", () => {
  assert.throws(() => createPlanningWorld("unknown"));
  const w = createPlanningWorld("ready");
  const initial = w.snapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(initial)), initial);
  for (const call of [null, {}, { tool: "use", target: "小说", page: 2 }])
    assert.equal(w.act(call).ok, false);
  assert.deepEqual(w.snapshot(), initial);
  assert.equal(execute(w, "stop", "").done, true);
  assert.equal(w.act({ tool: "use", target: "小说" }).ok, false);
  assert.deepEqual(w.snapshot(), { ...initial, done: true });
});
