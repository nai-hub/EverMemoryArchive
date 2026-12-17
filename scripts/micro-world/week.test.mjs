import assert from "node:assert/strict";
import test from "node:test";
import { trials, cap, createRoom, prompt, finish } from "./week.mjs";

const use = (target) => ({ tool: "use", target });
const idle = { tool: "wait", target: "" };

test("E08: daily supply returns, reading and unmet needs persist, failed actions cost time", () => {
  const room = createRoom(trials[0]);
  const other = createRoom(trials[0]);
  assert.equal(room.act(use("小说")).ok, true);
  assert.equal(room.act(use("面包")).ok, true);
  assert.doesNotMatch(room.view(), /身旁有[^。]*面包/);
  assert.equal(room.act(use("面包")).ok, false);
  assert.match(room.view(), /第2天早晨/);
  assert.match(room.view(), /身旁有[^。]*面包/);
  assert.deepEqual(room.snapshot(), {
    step: 3,
    hunger: 40,
    fatigue: 25,
    mood: 45,
    bread: 1,
    page: 1,
    plays: 0,
    naps: 0,
  });
  assert.equal(other.snapshot().page, 0);
  for (let i = 0; i < 3; i++) other.act(idle);
  assert.equal(other.snapshot().hunger, 100);
  assert.equal(other.act({ ...use("八音盒"), mood: 100 }).ok, false);
  assert.equal(other.snapshot().plays, 0);
  assert.equal(other.act(use("八音盒")).ok, true);
  assert.equal(other.snapshot().mood, 85);
  assert.equal(other.act(use("躺椅")).ok, true);
  assert.equal(other.snapshot().fatigue, 0);
});

test("E08: opposite lists keep identical dynamics; bounded recent receipts and seven-day horizon", () => {
  const [a, b] = trials.map(createRoom);
  const history = [];
  assert.equal(cap, 21);
  for (let i = 0; i < cap; i++) {
    const names = (room) =>
      room
        .view()
        .match(/身旁有([^。]+)/)[1]
        .split("、");
    assert.deepEqual(names(a), names(b).reverse());
    const input = prompt(a.view(), history);
    assert.ok(Buffer.byteLength(input) < 3072);
    if (i === 4) {
      assert.doesNotMatch(input, /第1天早晨/);
      assert.match(input, /第1天午后/);
      assert.match(input, /第2天早晨/);
    }
    const call = i % 3 === 2 ? use("面包") : use("小说");
    const receipt = a.act(call);
    assert.deepEqual(b.act(call), receipt);
    assert.deepEqual(a.snapshot(), b.snapshot());
    assert.equal(finish(a.snapshot(), i), i === 20 ? "week" : null);
    history.push({ i, receipt });
  }
  const ending = a.snapshot();
  assert.equal(ending.page, 14);
  assert.equal(ending.bread, 0);
  assert.equal(ending.mood, 0);
  assert.equal(ending.fatigue, 100);
  assert.throws(() => a.act(idle), /finished/);
  assert.deepEqual(a.snapshot(), ending);
});
