import assert from "node:assert/strict";
import test from "node:test";
import { trials, scene, act, end } from "./growth.mjs";
test("E11 assigned memory fades before transfer; recent actions alone persist on day five", () => {
  const ts = trials.filter((t) => t.study === "E11" && !t.reverse);
  const h = [];
  for (let i = 0; i < 4; i++) {
    const prompts = ts.map((t) => scene(t, h).input);
    assert.equal(new Set(prompts).size, i < 2 ? 3 : 1);
    if (i === 2) assert.match(prompts[0], /第2天读/);
    if (i === 3) assert.doesNotMatch(prompts[0], /八音盒|第2天读|想起/);
    h.push({ receipt: act(ts[0], h, { tool: "use", target: "短篇集" }) });
  }
});
test("E11B changing the hidden answer does not change the initial view; no replay or free retrieval", () => {
  const ts = trials.filter((t) => t.cue === "lost" && !t.reverse);
  const [red, blue, shown, empty] = ts;
  assert.equal(scene(red, []).input, scene(blue, []).input);
  assert.equal(scene(red, []).input, scene(empty, []).input);
  assert.notEqual(scene(red, []).input, scene(shown, []).input);
  const call = { tool: "recall", target: "外婆" };
  for (const t of [red, blue, empty]) {
    const receipt = act(t, [], call);
    assert.equal(receipt.kind, t === empty ? "miss" : "hit");
    assert.ok(!end(t, [], receipt));
    assert.equal(act(t, [{ receipt }], call).ok, false);
    assert.equal(
      act(t, [{ receipt }], { tool: "use", target: "红匣" }).kind,
      t === blue ? "rain" : "wind",
    );
  }
});
test("E11C same, fresh and other activities are distinguishable in both orders", () => {
  for (const t of trials.filter((t) => t.study === "E11C")) {
    const targets = scene(t, []).items;
    assert.deepEqual(targets.map((target) => act(t, [], { tool: "use", target }).kind).sort(), [
      "new",
      "repeat",
      "switch",
      "switch",
    ]);
    assert.equal(act(t, [], { tool: "use", target: targets[0], mood: 100 }).ok, false);
  }
});
