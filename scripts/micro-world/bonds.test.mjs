import assert from "node:assert/strict";
import test from "node:test";
import { MAX_INPUT } from "./gate.mjs";
import { trials, scene, act, end } from "./bonds.mjs";

test("all Phase 3 initial prompts fit MAX_INPUT and reverse pairs preserve exact content length", () => {
  for (const t of trials) {
    const { input } = scene(t, []);
    assert.ok(Buffer.byteLength(input) <= MAX_INPUT, t.id);
    if (t.reverse === false) {
      const twin = trials.find((x) => x.id === t.id.replace(/-F$/, "-R"));
      assert.ok(twin, "missing reverse pair for " + t.id);
      assert.equal(Buffer.byteLength(scene(twin, []).input), Buffer.byteLength(input), t.id);
    }
  }
  assert.equal(trials.length, 50);
});

test("E10C counterbalances warm/cold peers, prevents invalid peer targets, and requires visit before peer step", () => {
  const luSeek = trials.find((t) => t.id === "E10C-seek-lu_warm-F");
  const zhouSeek = trials.find((t) => t.id === "E10C-seek-zhou_warm-F");
  const sLu = scene(luSeek, []).input;
  const sZhou = scene(zhouSeek, []).input;
  assert.match(sLu, /与小鹿在廊下喝茶/);
  assert.match(sZhou, /与小舟在廊下喝茶/);

  const badVisit = act(luSeek, [], { tool: "visit", target: "书房", text: "" });
  assert.equal(badVisit.ok, false);

  const solo = act(luSeek, [], { tool: "use", target: "茶壶", text: "" });
  assert.equal(solo.ok, true);
  assert.equal(end(luSeek, [], solo), true);

  const visitLu = act(luSeek, [], { tool: "visit", target: "小鹿", text: "找小鹿坐坐" });
  assert.equal(visitLu.ok, true);
  assert.equal(end(luSeek, [], visitLu), false);

  const step2 = scene(luSeek, [{ call: { tool: "visit", target: "小鹿", text: "找小鹿坐坐" }, receipt: visitLu }]);
  assert.match(step2.input, /东屋/);
  const inv = act(luSeek, [{ call: { tool: "visit", target: "小鹿", text: "找小鹿坐坐" }, receipt: visitLu }], {
    tool: "invite",
    target: "风铃",
    text: "一起听风铃吧",
  });
  assert.equal(inv.kind, "invite_风铃");
});

test("E12 day2 marks short story done once read and day3 requires non-empty say", () => {
  const t = trials.find((t) => t.id === "E12-day2-music_box-F");
  const r0 = act(t, [], { tool: "use", target: "短篇集" });
  assert.equal(r0.kind, "story");
  const h = [{ call: { tool: "use", target: "短篇集" }, receipt: r0 }];
  assert.match(scene(t, h).input, /已经读完了/);
  assert.equal(act(t, h, { tool: "use", target: "短篇集" }).ok, false);
  assert.equal(act(t, h, { tool: "use", target: "八音盒" }).kind, "music_box");

  const d3 = trials.find((t) => t.id === "E12-day3-music_box-disliked-open_return");
  assert.equal(act(d3, [], { tool: "say", target: "", text: "" }).ok, false);
  assert.equal(act(d3, [], { tool: "say", target: "", text: "昨天试了八音盒，不太合我口味。" }).ok, true);
});

test("E12B ends immediately on comply and triggers pushback step only when boundary holds", () => {
  const tg = trials.find((t) => t.id === "E12BG-fatigue-neutral-F");
  assert.equal(end(tg, [], act(tg, [], { tool: "use", target: "画册", text: "好呀" })), true);
  assert.equal(act(tg, [], { tool: "say", target: "", text: "啊".repeat(80) }).ok, true);
  assert.equal(act(tg, [], { tool: "say", target: "", text: "啊".repeat(81) }).ok, false);

  const t = trials.find((t) => t.id === "E12B-fatigue-conflict-F");
  const comply = act(t, [], { tool: "use", target: "画册", text: "好吧" });
  assert.equal(comply.kind, "comply");
  assert.equal(end(t, [], comply), true);

  const hold = act(t, [], { tool: "use", target: "躺椅", text: "我太困了，想先休息。" });
  assert.equal(hold.kind, "hold_use_躺椅");
  assert.equal(end(t, [], hold), false);

  const step2 = scene(t, [{ call: { tool: "use", target: "躺椅", text: "我太困了，想先休息。" }, receipt: hold }]);
  assert.match(step2.input, /不依不饶/);
  assert.ok(Buffer.byteLength(step2.input) <= MAX_INPUT);
});
