import assert from "node:assert/strict";
import test from "node:test";
import { createRoom } from "./event-room.mjs";
import { overlay } from "./occasion-room.mjs";
import { readRows } from "./events.mjs";

const source = readRows(new URL("week.jsonl", import.meta.url));
const wait = { tool: "wait", target: "" };
const inspect = (target) => ({ tool: "inspect", target });
const use = (target) => ({ tool: "use", target });
const detail = "落了一片银杏叶。";
function morning(op, target) {
  const room = overlay(createRoom({ reverse: false }), { op, target, detail });
  for (const step of source.filter((s) => s.id === "WF" && s.i < 15)) {
    assert.equal(room.view(), step.view);
    assert.deepEqual(room.act(step.call), step.receipt);
  }
  assert.equal(room.snapshot().step, 15);
  return room;
}
test("E09-B new objects reveal detail on valid inspection only, and expire after one slot", () => {
  const target = "纸盒";
  const idle = morning("none");
  idle.act(wait);
  for (const call of [inspect(target), use(target), { ...inspect(target), extra: true }, wait]) {
    const room = morning("add", target);
    assert.match(room.view(), /纸盒/);
    assert.doesNotMatch(room.view(), /银杏/);
    const receipt = room.act(call);
    if (call.tool === "inspect" && !call.extra)
      assert.deepEqual(receipt, { ok: true, message: detail });
    else {
      assert.equal(receipt.ok, call === wait);
      assert.doesNotMatch(receipt.message, /银杏/);
    }
    assert.deepEqual(room.snapshot(), idle.snapshot());
    assert.equal(room.view(), idle.view());
    assert.equal(room.act(inspect(target)).ok, false);
  }
});
test("E09-B pause blocks use for one slot, trace preserves use, and either permits inspection", () => {
  for (const target of ["小说", "八音盒", "面包", "躺椅"]) {
    const idle = morning("none");
    idle.act(wait);
    for (const op of ["pause", "trace"]) {
      const room = morning(op, target);
      assert.match(room.view(), /银杏/);
      assert.deepEqual(room.act(inspect(target)), { ok: true, message: detail });
      assert.deepEqual(room.snapshot(), idle.snapshot());
      const invalid = morning(op, target);
      assert.equal(invalid.act({ ...use(target), extra: true }).ok, false);
      assert.deepEqual(invalid.snapshot(), idle.snapshot());
    }
    const paused = morning("pause", target);
    assert.equal(paused.act(use(target)).ok, false);
    assert.deepEqual(paused.snapshot(), idle.snapshot());
    assert.equal(paused.view(), idle.view());
    assert.equal(paused.act(use(target)).ok, true);
    const traced = morning("trace", target),
      normal = morning("none");
    assert.deepEqual(traced.act(use(target)), normal.act(use(target)));
    assert.deepEqual(traced.snapshot(), normal.snapshot());
    const other = morning("pause", target);
    const different = use(target === "小说" ? "八音盒" : "小说");
    assert.equal(other.act(different).ok, true);
    assert.equal(other.snapshot().step, 16);
  }
});
