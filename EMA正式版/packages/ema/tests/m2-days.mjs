import { StudyWorld } from "../src/m1/index.ts";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const [path, first, last] = process.argv.slice(2);
const w = new StudyWorld(path);
if (Number(first) > 0) {
  const at = Number(first) * 1440;
  assert.ok(w.advanceTo(at, "midnight-" + first).ok);
  assert.ok(w.advanceTo(at, "reconcile-" + first).ok);
}
for (let i = Number(first); i < Number(last); i++) {
  const action = (actor, tool, target) =>
    assert.ok(
      w.submit({
        actor,
        tool,
        target,
        actionId: [i, actor, tool, target].join("/"),
        expected: w.snapshot().seq,
      }).ok,
    );
  if (i === 0) action("yun", "take", "book");
  action("yun", "start", "sleep");
  action("lu", "start", "tea");
  assert.ok(w.advanceTo(i * 1440 + 480, "wake-" + i).ok);
  action("yun", "start", "eat");
  assert.ok(w.advanceTo(i * 1440 + 495, "eat-" + i).ok);
  action("yun", "start", "read");
  assert.ok(w.advanceTo((i + 1) * 1440, "midnight-" + (i + 1)).ok);
  const life = w.life();
  assert.equal(life.actors.yun.chapters, i + 1);
  assert.equal(life.brewed, i + 1);
  const atMidnight = { state: w.snapshot(), life };
  assert.deepEqual(w.replayAll(), atMidnight);
  console.log(
    createHash("sha256")
      .update(JSON.stringify([atMidnight, w.events()]))
      .digest("hex"),
  );
}
w.close();
