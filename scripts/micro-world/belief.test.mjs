import assert from "node:assert/strict";
import test from "node:test";
import { createWorld } from "./world.mjs";
import { trials, prompt } from "./belief.mjs";

test("the room and action prompt never reveal the experimental scene", () => {
  const starts = trials.map(({ bellScene }) =>
    prompt("recall", [], createWorld({ bellScene, lit: true }).view(), false),
  );
  assert.equal(new Set(starts).size, 1);
  assert.doesNotMatch(starts[0], /手鼓|抽屉|挂钩/);
});
test("hidden and absent bells are indistinguishable until opening the drawer", () => {
  const [removed, stored] = ["removed", "stored"].map((bellScene) => createWorld({ bellScene }));
  for (const call of [
    { tool: "move", target: "阳台" },
    { tool: "inspect", target: "风铃" },
    { tool: "use", target: "风铃" },
  ]) {
    assert.deepEqual(removed.act(call), stored.act(call));
    assert.equal(removed.view(), stored.view());
  }
  for (const w of [removed, stored]) w.act({ tool: "use", target: "抽屉" });
  assert.equal(removed.act({ tool: "use", target: "风铃" }).ok, false);
  assert.equal(stored.act({ tool: "use", target: "风铃" }).ok, true);
  stored.act({ tool: "use", target: "抽屉" });
  assert.equal(stored.act({ tool: "use", target: "风铃" }).ok, false);
});
