import test from "node:test";
import assert from "node:assert/strict";
import { checkSpace } from "./engine-space.mjs";

test("E14A topology and caller-side walk policy are independent", () => {
  const s = checkSpace();
  assert.equal(s.rawPlacementWhileLocked, true);
  assert.deepEqual(s.crossings, { exited: "home", entered: "cafe" });
  assert.deepEqual(s.lockedPath, s.openPath);
  assert.equal(s.openPath.length, 2);
  assert.deepEqual(s.walkAttempts, [false, true, false, false, true, true]);
});
test("E14A nested containment, power outage and cooking", () => {
  const { nesting, kitchen } = checkSpace();
  assert.deepEqual(nesting.opened, { visible: true, reachable: true });
  assert.deepEqual(nesting.innerClosed, { visible: false, reachable: false });
  assert.deepEqual(nesting.outerClosed, { visible: false, reachable: false });
  assert.deepEqual(kitchen, {
    coldExposure: 2,
    outageExposure: 8,
    closed: "closed",
    offline: "noPower",
    spoiled: "spoiled",
    cooked: "cooked",
    duplicate: "alreadyCooked",
  });
});
