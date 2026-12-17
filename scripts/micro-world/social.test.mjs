import test from "node:test";
import assert from "node:assert/strict";
import { trials, session } from "./social.mjs";
test("personal preferences are private and unavailable on day two; a rejected action never enters shared history", () => {
  const t = trials.find((t) => t.id === "split-yun");
  const day = session(t, "today");
  assert.doesNotMatch(day.prepare(0).input, /听个够/);
  const invalid = day.apply("yun", { tool: "accept", target: "小说", text: "秘密" });
  assert.equal(invalid.receipt.ok, false);
  assert.doesNotMatch(day.prepare(1).input, /秘密|故事到了关键处/);
  const say = day.apply("lu", { tool: "say", target: "", text: "随风去" });
  const a = session(t, "recall", [invalid, say]).prepare(0);
  const b = session(t, "hidden", [invalid, say]).prepare(0);
  assert.equal(a.view, b.view);
  assert.equal(a.actor, "lu");
  assert.doesNotMatch(b.input, /随风去|听个够|故事到了关键处/);
  assert.doesNotMatch(a.input, /秘密|听个够|故事到了关键处/);
  assert.match(a.input, /随风去/);
});
