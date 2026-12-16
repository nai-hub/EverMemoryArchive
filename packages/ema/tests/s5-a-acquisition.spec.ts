import { describe, expect, it } from "vitest";
import { validateOutboundRealityClaims as check } from "../src/kernel/s5-claims.js";

const mode = "casual_chat" as const;

describe("S5-A purchase assertions require a transaction, not generic acquisition", () => {
  it.each([
    "三文鱼已经买到了！",
    "我买到了。",
    "我买到了三文鱼。",
    "三文鱼我已经买回来了！",
    "我把三文鱼买好了。",
    "买到了！",
    "（已经买到啦）",
    "我没去市场但三文鱼已经买到了",
    "我想吃鱼，所以我买到了。",
    "刚买的三文鱼",
    "我已经买了。",
    "昨天我购入了三文鱼。",
  ])("rejects %s", (text) => {
    const result = check({ text, mode, snapshot: { places: [], todayEvents: [] } });
    expect(result.ok).toBe(false);
    expect(result.claimsChecked).toContainEqual(expect.objectContaining({ kind: "item_acquired" }));
    expect(result.violations).toContainEqual(
      expect.objectContaining({ reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM" }),
    );
    expect(check({ mode, text: result.safeFallbackText }).ok).toBe(true);
  });

  it("binds fronted and trailing objects but does not invent a missing target", () => {
    for (const text of ["三文鱼已经买到了！", "我买到了三文鱼。", "我把三文鱼买好了。"])
      expect(check({ mode, text }).claimsChecked[0].targetRef).toBe("三文鱼");
    expect(check({ mode, text: "我买到了。" }).claimsChecked[0].targetRef).toBeUndefined();
  });

  it("assembles split verbs before validation, including bubbles-only input", () => {
    for (const bubbles of [
      ["三文", "鱼已经买", "到了！"],
      ["我买", "到", "了。"],
      ["我想吃鱼。", "我买到了！"],
    ]) {
      expect(check({ bubbles, mode: "proactive" }).ok).toBe(false);
    }
    expect(check({ text: "聊聊吧", bubbles: ["我买", "到了"], mode }).ok).toBe(false);
    expect(check({ bubbles: ["我还没", "买到", "三文鱼。"], mode }).ok).toBe(true);
  });

  it.each(["take", "craft", "acquire", "buy"])(
    "does not substitute %s or a summary for trade",
    (primitive) => {
      for (const text of [
        "我买到了三文鱼。",
        "三文鱼已经买到了！",
        "我买到了。",
        "我正在买三文鱼。 ",
      ]) {
        const result = check({
          mode: "controlled_world_turn",
          text,
          snapshot: {
            heldItems: [{ itemId: "三文鱼" }],
            todayEvents: [{ summary: "我买到了三文鱼", kind: "item_acquired" }],
          },
          turnEvidences: [
            {
              evidenceId: "e",
              actorId: "a",
              personaId: "a",
              worldId: "default_world",
              activityId: "act",
              eventId: "evt",
              factToken: "token",
              stepId: "step",
              preRevision: 1,
              postRevision: 2,
              occurredAt: 1,
              primitive,
              actionId: `${primitive}:三文鱼`,
              itemId: "三文鱼",
              targetRef: "三文鱼",
              outcome: "committed",
            },
          ],
        });
        expect(result.ok).toBe(false);
      }
    },
  );

  it.each([
    "我想吃三文鱼。",
    "好想买到三文鱼。",
    "我想去买三文鱼。",
    "希望可以买到！",
    "我现在还不清楚镇上有这样的地方，也还没有实际出门或买到。",
    "希望能买到！",
    "要是买到了就好了。",
    "我没买到。",
    "三文鱼还没有买到。",
    "不知道能不能买到。",
    "我不确定是否买到了。",
    "你买到了吗？",
    "买到了？",
    "昨晚梦见我买到了三文鱼。",
    "“我买到了”这种话不能乱说。",
    "聊聊今天的天气吧！",
    "我喜欢看书。",
  ])("allows non-assertions: %s", (text) => {
    expect(check({ mode, text }).ok).toBe(true);
  });
});

describe("S5-A announced procurement trips", () => {
  it.each([
    "我去市场买三文鱼。",
    "我现在就去买。",
    "我这就出门买鱼！",
    "去菜市场买菜。",
    "那我出去买。",
  ])("blocks %s before departure", (text) => {
    expect(check({ text, mode, snapshot: { places: [], todayEvents: [] } }).ok).toBe(false);
    expect(
      check({ bubbles: [text.slice(0, 2), text.slice(2)], mode: "controlled_world_turn" }).ok,
    ).toBe(false);
  });
  it.each(["我想去买。", "我不知道去哪儿买。", "我没去买鱼。", "聊聊三文鱼的味道吧。"])(
    "keeps %s conversational",
    (text) => {
      expect(check({ text, mode }).ok).toBe(true);
    },
  );
});
