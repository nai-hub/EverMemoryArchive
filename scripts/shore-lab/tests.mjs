import assert from "node:assert/strict";
import { withWorld } from "./bridge.mjs";
import { observe, feedback, fresh, body } from "./mind.mjs";

// Perturbations are fixtures, not goals fed into the seven-day runs.
export async function probes(godot) {
  const m = fresh();
  const start = await withWorld(godot, null, async (v, step) => {
    assert.equal(v.minute, 420);
    assert(!v.visible.includes("book"));
    assert.equal((await step({ op: "take", target: "book" })).receipt.reason, "not_visible");
    assert.equal((await step({ op: "warp" })).receipt.reason, "unknown_op");
    for (const op of ["move", "take", "take", "read", "move"]) {
      const target =
        op === "move"
          ? v.room === "bedroom"
            ? "living"
            : "beach"
          : op === "take"
            ? v.held.length
              ? "pencil"
              : "paper"
            : "book";
      const result = await step({ op, target });
      assert(result.receipt.ok);
      v = result.view;
      observe(m, v);
      feedback(m, v, { op, target }, result.receipt);
    }
    assert.equal(m.progress, 1);
    assert.equal(v.minute, 480);
    for (let i = 0; i < 6; i++) {
      const { view, receipt } = await step({ op: "wait" });
      assert(!view.visible.includes("book"));
      assert(!JSON.stringify({ view, receipt }).includes("kitchen"));
      observe(m, view);
    }
    assert.equal(m.seen.book, "living");
    m.plan = { steps: [{ op: "draw", target: "shell" }] };
    const a = m.plan.steps[0];
    const { view, receipt } = await step(a);
    assert.equal(receipt.reason, "rain");
    feedback(m, view, a, receipt);
    assert(m.plan.shelter);
  });
  assert.equal(start.loc.book, "kitchen");
  assert.equal(start.drawings.shell, 0);
  assert.equal(Object.keys(start.loc).length, 35);
  const resumed = await withWorld(godot, start, async (v, step) => {
    async function perform() {
      const a = body(v, m);
      const result = await step(a);
      assert(result.receipt.ok);
      v = result.view;
      feedback(m, v, a, result.receipt);
      observe(m, v);
      return a;
    }
    for (let i = 0; i < 4; i++) assert.equal((await perform()).op, "wait");
    assert.equal((await perform()).op, "draw");
    assert.deepEqual(m.drawn, ["shell"]);
    m.plan = { steps: [{ op: "read", target: "book" }] };
    assert.equal((await perform()).target, "living");
    assert(m.lost.includes("book"));
    assert.equal((await step({ op: "read", target: "book" })).receipt.reason, "no_local_book");
    assert.equal((await perform()).target, "kitchen");
    assert.equal(m.seen.book, "kitchen");
    assert.equal((await perform()).op, "read");
    assert.equal(m.progress, 2);
    assert((await step({ op: "take", target: "jar" })).receipt.ok);
    assert((await step({ op: "move", target: "beach" })).receipt.ok);
    assert((await step({ op: "take", target: "shell" })).receipt.ok);
    const put = { op: "put", target: "jar", item: "shell" };
    assert((await step(put)).receipt.ok);
    assert(!(await step(put)).receipt.ok);
  });
  assert.equal(resumed.drawings.shell, 1);
  await withWorld(godot, resumed, async (v, step) => {
    assert(![...v.visible, ...v.held].includes("shell"));
    const contents = async () => (await step({ op: "inspect", target: "jar" })).receipt.contents;
    assert.deepEqual(await contents(), ["shell"]);
    const action = { op: "retrieve", target: "jar", item: "shell" };
    assert((await step(action)).receipt.ok);
    assert(!(await step(action)).receipt.ok);
    assert.deepEqual(await contents(), []);
  });
  const night = {
    ...start,
    room: "living",
    minute: 19 * 60,
    loc: { ...start.loc, book: "living" },
  };
  await withWorld(godot, night, async (v, step) => {
    assert.equal(v.light, false);
    const read = { op: "read", target: "book" };
    assert.equal((await step(read)).receipt.reason, "dark");
    assert((await step({ op: "switch", target: "lamp" })).view.light);
    assert.equal((await step(read)).receipt.progress, 2);
  });
  console.log("Probes PASS");
  return [
    "locality",
    "unknown-op",
    "darkness and local lamp",
    "unobserved displacement",
    "search and resume",
    "rain interruption",
    "container restart and duplicate rejection",
  ];
}
