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

it("fences the morning writer against lease expiry, another process and a newer commitment", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "ema-daily-fence-"));
  const file = join(dir, "world.sqlite");
  const first = new EmaBetaWorldKernelStore(file);
  const other = new EmaBetaWorldKernelStore(file);
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const fixture = new DatabaseSync(file);
    try {
      fixture.exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<120)
        INSERT INTO world_events(event_id,natural_key,event_kind,scope,place_id,title,description,
          provenance_kind,provenance_ref,payload_json,starts_at,expires_at,created_at)
        SELECT 'e'||n,'k'||n,'notice','public','lighthouse-square','fixture','','fixture','','{}',1,2,1 FROM seq`);
    } finally { fixture.close(); }
    const batches = [first, other, first, other, first].map(s => s.expireDueWorldEvents(10).eventIds);
    expect(batches.map(batch => batch.length)).toEqual([32, 32, 32, 24, 0]);
    expect(new Set(batches.flat()).size).toBe(120);
    const actor = "alpha", day = "2026-12-18", key = `daily-plan:${actor}:${day}:v0`;
    first.ensurePresence(actor);
    const intent = { key: `pending_chat_intent:${actor}`, value: "first" };
    const event = { cooldownKey: `chat_intent_last_at:${actor}`, previousAt: 0, intent };
    first.setMeta(intent.key, intent.value);
    expect(first.claimLifeEvent(event, 1000)).toBe(true);
    other.setMeta(intent.key, "second");
    expect(other.claimLifeEvent(event, 1010)).toBe(false);
    expect(other.claimLifeEvent({ ...event, previousAt: 1000 }, 2000)).toBe(false);
    expect(first.getMeta(intent.key)).toBe("second");
    const lease = first.tryAcquireExecution(key, 1, 120_000);
    expect(lease.admitted).toBe(true);
    expect(other.tryAcquireExecution(key, 1, 120_000).admitted).toBe(false);
    const guard = { source: "llm" as const, expectedRevision: 0, leaseTokenId: lease.tokenId! };
    const item = { scheduledMinute: 600, actionId: "action:stroll_square", placeId: "lighthouse-square", note: "散步" };
    first.adjudicateAndSaveDailyPlan(actor, day, [{ ...item, placeId: "unavailable" }], { ...guard, skipIfAllRejected: true });
    expect(other.getDailyPlan(actor, day)).toBeNull();
    expect(() => first.adjudicateAndSaveDailyPlan(actor, day, [], { ...guard, leaseTokenId: "unknown" })).toThrow("STALE_PLAN_LEASE");
    const next = "2026-12-19";
    const expired = first.tryAcquireExecution(`daily-plan:${actor}:${next}:v0`, 1, 5000, Date.now() - 130_000);
    expect(() => first.adjudicateAndSaveDailyPlan(actor, next, [], { ...guard, leaseTokenId: expired.tokenId! })).toThrow("STALE_PLAN_LEASE");
    expect(other.appendOrRescheduleDailyPlanItem(actor, day, { ...item, commitmentId: "reserved" }).accepted).toBe(true);
    const prior = other.getDailyPlan(actor, day);
    expect(() => first.adjudicateAndSaveDailyPlan(actor, day, [], { ...guard, replace: true })).toThrow("STALE_PLAN_REVISION");
    expect(first.getDailyPlan(actor, day)).toEqual(prior);
  } finally {
    first.close();
    other.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
