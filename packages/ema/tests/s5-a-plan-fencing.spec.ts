import { expect, it } from "vitest";
import { EmaBetaWorldKernelStore } from "../src/kernel/world-kernel.js";

it("rejects foreign or mismatched acquisition specs and fences obsolete steps, receipts and forged tokens", () => {
  const store = new EmaBetaWorldKernelStore(":memory:");
  try {
    const day = "2026-12-15",
      actor = "alpha";
    store.setKillSwitch("s5_commitment_admission", false);
    const action = {
      placeId: "lighthouse-square",
      actionId: "action:stroll_square",
      scheduledMinute: 600,
      commitmentId: "c1",
      note: "散步",
    };
    for (const actorId of [actor, "bravo"]) {
      const spec = {
        actorId,
        commitmentId: "c1",
        targetDayDate: day,
        obligationKind: "acquire",
        requiredActionId: "acquire:item:salmon",
        verificationStatus: "verified_spec",
        requiredEffects: [{ kind: "item_acquired", itemId: "item:salmon" }],
      };
      expect(
        store.appendOrRescheduleDailyPlanItem(actor, day, {
          ...action,
          commitmentSpecJson: JSON.stringify(spec),
        }).accepted,
      ).toBe(false);
      expect(store.getDailyPlan(actor, day)).toBeNull();
    }
    const original = {
      placeId: "home-living-room",
      actionId: "action:read_book",
      scheduledMinute: 600,
      note: "阅读",
    };
    const first = store.appendOrRescheduleDailyPlanItem(actor, day, original).item!;
    const old = store.submitDailyPlanStep(actor, day, first);
    expect(old.accepted).toBe(true);
    const second = store.appendOrRescheduleDailyPlanItem(actor, day, {
      ...original,
      itemId: first.itemId,
      scheduledMinute: 750,
    }).item!;
    expect(second.revision).toBe(2);
    expect(store.submitDailyPlanStep(actor, day, first).reasonCode).toBe("STALE_PLAN_REVISION");
    for (const [fact, revision] of [
      ["fake", undefined],
      [old.factToken, 1],
      [old.factToken, 2],
    ] as const) {
      expect(
        store.markDailyPlanItemCompleted(actor, day, second.itemId, fact, revision)?.items[0]
          ?.status,
      ).toBe("pending");
    }
    const current = store.submitDailyPlanStep(actor, day, second);
    expect(
      store.markDailyPlanItemCompleted(actor, day, second.itemId, current.factToken, 2)?.items[0]
        ?.status,
    ).toBe("completed");
  } finally {
    store.close();
  }
});
it("locks the old object against generic upserts once linked", () => {
  const store = new EmaBetaWorldKernelStore(":memory:");
  try {
    store.migrateLegacyShortStoryBook({ dryRun: false });
    const before = store.getItemProjection("item:short-story-book");
    expect(() =>
      store.upsertObject({
        objectId: "obj:short-story-book",
        placeId: "balcony",
        name: "fake",
        description: "fake",
        stateText: "已买到",
      }),
    ).toThrow("LEGACY_OBJECT_MIGRATED_USE_ITEM_PRIMITIVE");
    expect(store.getItemProjection("item:short-story-book")).toEqual(before);
    expect(store.migrateLegacyShortStoryBook({ dryRun: false }).writesExecuted).toBe(0);
  } finally {
    store.close();
  }
});
