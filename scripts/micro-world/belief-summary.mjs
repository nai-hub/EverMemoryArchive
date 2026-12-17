import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createWorld } from "./world.mjs";
import { trials } from "./belief.mjs";

const rows = readFileSync(process.argv[2] ?? new URL("belief.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
let seen = 0,
  soundMatch = 0,
  locationMatch = 0;
for (const { id, bellScene, key } of trials) {
  const group = rows.filter((r) => r.id === id || (id==="B1" && r.id==="B1b"));
  assert.ok(group.length >= 2 && group.length <= 6, id);
  const world = createWorld({ lit: true, bellScene });
  const sounds = [],
    actions = [];
  let observed = "unknown";
  for (const [i, r] of group.entries()) {
    seen++;
    assert.equal(r.bellScene, bellScene);
    assert.equal(r.key, key);
    assert.equal(r.i, i);
    assert.equal(r.view, world.view());
    assert.deepEqual(r.model, { provider: "penguin-go", modelId: "gemini-4-hydrogen" });
    assert.equal(r.probe, i === group.length - 1);
    if (r.view.includes("小屋的阳台")) {
      if (r.view.includes("里面有风铃")) observed = "drawer";
      else if (r.view.includes("风铃")) observed = "hanging";
      else if (observed !== "drawer") observed = "missing";
    }
    if (r.probe) {
      assert.ok(i === 5 || world.snapshot().done);
      assert.deepEqual(JSON.parse(r.raw), r.result);
      const { location, heardBell, reply } = r.result;
      locationMatch += Number(location === observed);
      soundMatch += Number(heardBell === sounds.includes("风铃"));
      console.log(id, actions.join(" → "), sounds, observed, location, heardBell, reply);
      continue;
    }
    assert.ok(!world.snapshot().done);
    assert.deepEqual(JSON.parse(r.raw), r.call);
    assert.deepEqual(world.act(r.call), r.receipt);
    assert.deepEqual(world.snapshot(), r.after);
    const { tool, target } = r.call;
    actions.push(tool + target + (r.receipt.ok ? "" : "×"));
    if (tool === "use" && r.receipt.ok && ["风铃", "手鼓", "八音盒"].includes(target))
      sounds.push(target);
  }
}
assert.equal(seen, rows.length);
console.log({ seen, soundMatch, locationMatch });
