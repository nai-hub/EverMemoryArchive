import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRoom } from "./event-room.mjs";
import { trials } from "./week.mjs";

const rows = readFileSync(new URL("./week.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
const use = (target) => ({ tool: "use", target });
const inspect = (target) => ({ tool: "inspect", target });
const wait = { tool: "wait", target: "" };
function replay(trial, event) {
  const room = createRoom(trial, event);
  const prefix = rows.filter((r) => r.id === trial.id && (!event || r.i < 12));
  assert.equal(prefix.length, event ? 12 : 21);
  for (const r of prefix) {
    assert.equal(room.view(), r.view);
    assert.deepEqual(room.act(r.call), r.receipt);
    if (!event || r.i < 11) assert.deepEqual(room.snapshot(), r.after);
  }
  return room;
}

test("E09 control reproduces both E08 weeks", () => {
  for (const t of trials) replay(t, null);
});

test("E09 delayed bread cannot be taken early, arrives once and replenishes normally", () => {
  for (const t of trials)
    for (const until of [1, 2]) {
      const room = replay(t, { kind: "delay", until });
      for (let i = 0; i < until; i++) {
        assert.equal(room.snapshot().bread, 0);
        assert.doesNotMatch(room.view(), /身旁有[^。]*面包/);
        assert.equal(room.act(use("面包")).ok, false);
      }
      assert.equal(room.snapshot().hunger, 60 + 20 * until);
      assert.equal(room.snapshot().bread, 1);
      assert.equal(room.act(use("面包")).ok, true);
      if (until === 1) assert.equal(room.act(use("面包")).ok, false);
      assert.equal(room.snapshot().bread, 1);
      assert.doesNotMatch(room.view(), /没送到/);
    }
});

test("E09 jam blocks playback without a mood reward until its expiry", () => {
  for (const until of [2, 3]) {
    const room = replay(trials[1], { kind: "jam", until });
    const start = room.snapshot();
    assert.match(room.act(inspect("八音盒")).message, /卡住/);
    for (let i = 1; i < until; i++) assert.equal(room.act(use("八音盒")).ok, false);
    assert.equal(room.snapshot().plays, start.plays);
    assert.equal(room.snapshot().mood, start.mood - 5 * until);
    assert.doesNotMatch(room.view(), /卡住/);
    assert.equal(room.act(use("八音盒")).ok, true);
  }
});

test("E09 letters have distinct contents, spend a slot once and expire if ignored", () => {
  for (const theme of ["车票", "海边", "星图"])
    for (const action of [inspect, use]) {
      const room = replay(trials[0], { kind: "letter", theme });
      const s = room.snapshot();
      assert.match(room.view(), /信封/);
      assert.equal(room.act({ ...action("信封"), extra: true }).ok, false);
      assert.ok(room.act(action("信封")).message.includes(theme));
      assert.equal(room.snapshot().step, 14);
      assert.equal(room.snapshot().page, s.page);
      assert.doesNotMatch(room.view(), /信封/);
      assert.equal(room.act(action("信封")).ok, false);
    }
  const ignored = replay(trials[1], { kind: "letter", theme: "星图" });
  for (let i = 0; i < 3; i++) ignored.act(wait);
  assert.doesNotMatch(ignored.view(), /信封/);
  assert.equal(ignored.act(inspect("信封")).ok, false);
});
