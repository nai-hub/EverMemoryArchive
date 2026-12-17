import assert from "node:assert/strict";
import test from "node:test";
import { trials, createRoom, prompt } from "./needs.mjs";

test("same initial choices, no forced order or automatic resumption", () => {
  for (const t of trials)
    for (const target of ["小说", "面包", "躺椅", "八音盒"]) {
      const w = createRoom(t);
      const before = w.snapshot();
      assert.equal(w.act({ tool: "use", target }).ok, true);
      const after = w.snapshot();
      assert.equal(after.page, target === "小说" ? 2 : 1);
      if (target !== "面包") assert.equal(after.hunger, before.hunger);
      if (target !== "躺椅") assert.equal(after.fatigue, before.fatigue);
      if (target !== "八音盒") assert.equal(after.mood, before.mood);
    }
});
test("resource consumed once and no actions after stop", () => {
  const w = createRoom(trials.find((t) => t.id === "111F"));
  const use = (target) => w.act({ tool: "use", target });
  assert.ok(use("面包").ok);
  assert.doesNotMatch(w.view(), /面包/);
  assert.equal(use("面包").ok, false);
  use("躺椅");
  use("八音盒");
  assert.match(w.view(), /饥饿 10，疲劳 10，心情 70/);
  assert.equal(w.snapshot().page, 1);
  w.act({ tool: "stop", target: "" });
  const final = w.snapshot();
  assert.equal(use("小说").ok, false);
  assert.deepEqual(w.snapshot(), final);
});
test("only state and item order vary in first prompt", () => {
  const clean = trials.map((t) =>
    prompt(createRoom(t).view(), []).replace(/饥饿 \d+，疲劳 \d+，心情 \d+/, ""),
  );
  assert.equal(new Set(clean).size, 2);
  assert.equal(new Set(trials.map((t) => createRoom(t).view())).size, 16);
});
