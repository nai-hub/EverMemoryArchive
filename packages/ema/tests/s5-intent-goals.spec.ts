import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmaBetaWorldKernelStore,
  MAX_ACTIVE_GOALS,
  buildLifeSetbackFeedback,
  findShortestPublicPath,
  syncDerivedGoals,
} from "../src/kernel/index.js";
import { validateOutboundRealityClaims } from "../src/kernel/s5-claims.js";

const A = "atori";
const B = "sora";

let dir: string;
let store: EmaBetaWorldKernelStore;
let db: DatabaseSync;

function openStore() {
  store = new EmaBetaWorldKernelStore(path.join(dir, "world.sqlite"));
  db = new DatabaseSync(store.dbPath);
}

function closeStore() {
  db.close();
  store.close();
}

function enableWorldAndAbundance(nowMs = Date.UTC(2026, 11, 16, 4, 0, 0)) {
  // 12:00 Asia/Shanghai (daytime, corner-market open 07:00-21:00)
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_reality_projection", false);
  store.installHousehold({ personaId: A, dryRun: false });
  store.installAbundanceBatch1({ personaId: A, dryRun: false, nowMs });
  store.installAbundanceBatch2({ personaId: A, dryRun: false, nowMs });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-intent-goals-"));
  openStore();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  closeStore();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("S5 intent-goals schema compatibility & bare-world isolation", () => {
  it("adds actor_experiences and extended s3_goals columns idempotently without auto-seeding bare worlds", () => {
    const opp = store.computeDecisionOpportunity(A);
    expect(opp.allowedTransitions.some((t) => t.kind === "goal")).toBe(false);
    expect(store.listGoals(A)).toEqual([]);
    expect(store.listRecentActorExperiences(A)).toEqual([]);

    const goalCols = db
      .prepare(`PRAGMA table_info(s3_goals)`)
      .all()
      .map((c) => String((c as { name: string }).name));
    expect(goalCols).toEqual(
      expect.arrayContaining([
        "source_ref",
        "target_place_id",
        "target_action_id",
        "target_item_id",
        "last_feedback",
      ]),
    );

    const expTable = db
      .prepare(`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'actor_experiences'`)
      .get();
    expect(expTable).toBeTruthy();

    // Reopening the database must remain idempotent
    closeStore();
    openStore();
    expect(store.listGoals(A)).toEqual([]);
    expect(store.listRecentActorExperiences(A)).toEqual([]);
  });
});

describe("S5 derived goal creation, cap (<= 3), deduplication & auto-completion", () => {
  const dayNoon = Date.UTC(2026, 11, 16, 4, 0, 0); // 12:00 Asia/Shanghai

  beforeEach(() => {
    enableWorldAndAbundance(dayNoon);
  });

  it("derives goal from MISSING_INGREDIENTS / SOURCE_SOLD_OUT, enforces cap <= 3 & deduplicates, ignores fictional wishes", () => {
    // Fictional hints must never create executable goals
    const fictional = syncDerivedGoals(
      db,
      store,
      A,
      {
        bilibiliHints: ["好想去火星看看", "想买不存在的龙虾"],
        memoryHints: ["去外太空吃龙虾"],
        setbackReasonCode: "MISSING_INGREDIENTS",
        setbackMeta: { placeId: "kitchen", itemName: "龙虾", recipeId: "recipe:lobster-feast" },
      },
      dayNoon,
    );
    expect(fictional.createdGoals).toEqual([]);
    expect(store.listGoals(A)).toEqual([]);

    // Real missing-ingredient setback -> corner-market salmon goal
    const fromMissing = syncDerivedGoals(
      db,
      store,
      A,
      {
        setbackReasonCode: "MISSING_INGREDIENTS",
        setbackMeta: {
          placeId: "kitchen",
          recipeId: "recipe:pan-seared-salmon",
          itemName: "新鲜三文鱼",
        },
      },
      dayNoon + 1000,
    );
    expect(fromMissing.createdGoals).toHaveLength(1);
    expect(fromMissing.createdGoals[0]).toMatchObject({
      title: "去街角小市集买新鲜三文鱼",
      targetPlaceId: "corner-market",
      targetActionId: "acquire:src:market:salmon",
      status: "active",
    });

    // Repeated SOURCE_SOLD_OUT for salmon deduplicates without adding a second copy
    const dupSoldOut = syncDerivedGoals(
      db,
      store,
      A,
      {
        setbackReasonCode: "SOURCE_SOLD_OUT",
        setbackMeta: {
          placeId: "corner-market",
          sourceId: "src:market:salmon",
          itemName: "新鲜三文鱼",
        },
      },
      dayNoon + 2000,
    );
    expect(dupSoldOut.createdGoals).toEqual([]);
    expect(dupSoldOut.activeGoals).toHaveLength(1);

    // Hints match at most 1 lightweight goal per call, never stuffing to 3 at once
    const hint1 = syncDerivedGoals(
      db,
      store,
      A,
      {
        bilibiliHints: ["深夜面包房刚出炉的牛角面包很香", "玻璃花房的洋甘菊开了", "海边咖啡馆不错"],
      },
      dayNoon + 3000,
    );
    expect(hint1.createdGoals).toHaveLength(1);
    expect(hint1.createdGoals[0]).toMatchObject({
      targetPlaceId: "midnight-bakery",
      targetActionId: "acquire:src:bakery:croissant",
    });
    expect(hint1.activeGoals).toHaveLength(2);

    // Second call with coffee hint brings active goals to cap 3
    const hint2 = syncDerivedGoals(
      db,
      store,
      A,
      { memoryHints: ["想去海边咖啡馆喝手冲咖啡"] },
      dayNoon + 4000,
    );
    expect(hint2.createdGoals).toHaveLength(1);
    expect(hint2.activeGoals).toHaveLength(MAX_ACTIVE_GOALS);

    // Further hints cannot exceed MAX_ACTIVE_GOALS = 3
    const hint3 = syncDerivedGoals(
      db,
      store,
      A,
      { memoryHints: ["想去街角公园散步", "想去玻璃花房看洋甘菊"] },
      dayNoon + 5000,
    );
    expect(hint3.createdGoals).toEqual([]);
    expect(hint3.activeGoals).toHaveLength(MAX_ACTIVE_GOALS);
  });

  it("derives continue-reading goal from unread-to-end physical book and auto-completes on a new read", () => {
    vi.useFakeTimers();
    vi.setSystemTime(dayNoon);

    // Move to bookshop and read 海风散文集 once
    const opp0 = store.computeDecisionOpportunity(A);
    const hop1 = store.submitIntent({
      personaId: A,
      actionId: "move:lighthouse-square",
      targetLocationId: "lighthouse-square",
      expectedFactToken: opp0.factToken,
      idempotencyKey: "read-setup-1",
    });
    const hop2 = store.submitIntent({
      personaId: A,
      actionId: "move:bookshop",
      targetLocationId: "bookshop",
      expectedFactToken: hop1.factToken,
      idempotencyKey: "read-setup-2",
    });
    const readOpp = store.computeDecisionOpportunity(A);
    const readChoice = readOpp.allowedTransitions.find(
      (t) => t.actionId === "use:read:book:seabreeze-essays",
    )!;
    const read1 = store.submitIntent({
      personaId: A,
      opportunityId: readOpp.opportunityId,
      actionId: readChoice.actionId,
      targetLocationId: readChoice.targetLocationId,
      targetItemId: readChoice.targetItemId,
      targetContainerId: readChoice.targetContainerId,
      expectedItemRevision: readChoice.itemRevision,
      expectedPlacementRevision: readChoice.placementRevision,
      expectedContainerRevision: readChoice.containerRevision,
      expectedFactToken: hop2.factToken,
      expectedGeneration: readOpp.runtimeGeneration,
      idempotencyKey: "read-setup-3",
    });
    expect(read1.accepted).toBe(true);

    // Sync creates "继续读《海风散文集》" and does NOT immediately mark it complete from read1
    vi.setSystemTime(dayNoon + 1000);
    const derived = syncDerivedGoals(db, store, A, undefined, dayNoon + 1000);
    expect(derived.createdGoals).toHaveLength(1);
    const readGoal = derived.createdGoals[0]!;
    expect(readGoal.title).toBe("继续读《海风散文集》");
    expect(readGoal.status).toBe("active");

    // Calling sync again without a new read keeps it active
    const noopSync = syncDerivedGoals(db, store, A, undefined, dayNoon + 2000);
    expect(noopSync.completedGoalIds).toEqual([]);

    // Execute a second read via executeGoalIntent -> completes the reading goal
    vi.setSystemTime(dayNoon + 3000);
    const oppBeforeExec = store.computeDecisionOpportunity(A);
    const goalChoice = oppBeforeExec.allowedTransitions.find(
      (t) => t.kind === "goal" && t.goalId === readGoal.goalId,
    )!;
    expect(goalChoice).toBeDefined();

    const res = store.executeGoalIntent({
      personaId: A,
      opportunityId: oppBeforeExec.opportunityId,
      actionId: goalChoice.actionId,
      goalId: readGoal.goalId,
      expectedFactToken: oppBeforeExec.factToken,
      expectedGeneration: oppBeforeExec.runtimeGeneration,
      idempotencyKey: "exec-continue-read",
    });
    expect(res.accepted).toBe(true);
    expect(res.goal?.status).toBe("completed");
    expect(res.goal?.progressCount).toBe(1);

    // Calling sync again won't immediately re-spawn a duplicate continue-read goal
    const afterDone = syncDerivedGoals(db, store, A, undefined, dayNoon + 4000);
    expect(afterDone.createdGoals).toEqual([]);
  });

  it("auto-completes craft goal when item_crafted evidence is committed", () => {
    const craftGoal = store.createGoal({
      personaId: A,
      title: "在厨房做香煎三文鱼",
      targetPlaceId: "kitchen",
      targetActionId: "craft:recipe:pan-seared-salmon",
      targetCount: 1,
      nowMs: dayNoon,
    });

    // Walk to corner-market, buy salmon, return to kitchen, craft pan-seared-salmon
    const opp0 = store.computeDecisionOpportunity(A);
    const h1 = store.submitIntent({
      personaId: A,
      actionId: "move:lighthouse-square",
      targetLocationId: "lighthouse-square",
      expectedFactToken: opp0.factToken,
      idempotencyKey: "craft-h1",
      nowMs: dayNoon,
    });
    const h2 = store.submitIntent({
      personaId: A,
      actionId: "move:corner-market",
      targetLocationId: "corner-market",
      expectedFactToken: h1.factToken,
      idempotencyKey: "craft-h2",
      nowMs: dayNoon,
    });
    const acq = store.submitIntent({
      personaId: A,
      actionId: "acquire:src:market:salmon",
      targetLocationId: "corner-market",
      expectedFactToken: h2.factToken,
      expectedGeneration: h2.runtimeGeneration,
      idempotencyKey: "craft-acq",
      nowMs: dayNoon,
    });
    const h3 = store.submitIntent({
      personaId: A,
      actionId: "move:lighthouse-square",
      targetLocationId: "lighthouse-square",
      expectedFactToken: acq.factToken,
      idempotencyKey: "craft-h3",
      nowMs: dayNoon,
    });
    const h4 = store.submitIntent({
      personaId: A,
      actionId: "move:home-living-room",
      targetLocationId: "home-living-room",
      expectedFactToken: h3.factToken,
      idempotencyKey: "craft-h4",
      nowMs: dayNoon,
    });
    const h5 = store.submitIntent({
      personaId: A,
      actionId: "move:kitchen",
      targetLocationId: "kitchen",
      expectedFactToken: h4.factToken,
      idempotencyKey: "craft-h5",
      nowMs: dayNoon,
    });
    const crafted = store.submitIntent({
      personaId: A,
      actionId: "craft:recipe:pan-seared-salmon",
      targetLocationId: "kitchen",
      expectedFactToken: h5.factToken,
      expectedGeneration: h5.runtimeGeneration,
      idempotencyKey: "craft-salmon",
      nowMs: dayNoon + 500,
    });
    expect(crafted.accepted).toBe(true);

    const synced = syncDerivedGoals(db, store, A, undefined, dayNoon + 1000);
    expect(synced.completedGoalIds).toContain(craftGoal.goalId);
    expect(store.listGoals(A).find((g) => g.goalId === craftGoal.goalId)?.status).toBe("completed");
  });
});

describe("S5 deterministic BFS & multi-hop goal execution with life setbacks", () => {
  const dayNoon = Date.UTC(2026, 11, 16, 4, 0, 0); // 12:00 Shanghai
  const lateNight = Date.UTC(2026, 11, 16, 15, 0, 0); // 23:00 Shanghai (corner-market closed 07-21)

  beforeEach(() => {
    enableWorldAndAbundance(dayNoon);
  });

  it("finds shortest public path while rejecting private places, other residences, and one-way edges", () => {
    const places = store.listPlaces({ personaId: A });
    expect(findShortestPublicPath(places, "home-living-room", "corner-market")).toEqual([
      "home-living-room",
      "lighthouse-square",
      "corner-market",
    ]);
    expect(findShortestPublicPath(places, "home-living-room", "private-storage")).toBeNull();

    // One-way broken edge must not be traversed
    const syntheticPlaces = [
      { ...places[0]!, placeId: "p1", isPrivate: false, connections: ["p2"] },
      { ...places[0]!, placeId: "p2", isPrivate: false, connections: [] },
    ];
    expect(findShortestPublicPath(syntheticPlaces, "p1", "p2")).toBeNull();
  });

  it("exposes <= 3 natural-Chinese goal options and executes multi-hop move + acquire via real submitIntent", () => {
    // Create 4 bound goals -> computeDecisionOpportunity exposes at most 3, with no internal ID leaks
    for (const [title, placeId, actionId] of [
      ["去街角小市集买新鲜三文鱼", "corner-market", "acquire:src:market:salmon"],
      ["去深夜面包房买牛角面包", "midnight-bakery", "acquire:src:bakery:croissant"],
      ["去玻璃花房带枝洋甘菊鲜花", "meadow-greenhouse", "acquire:src:greenhouse:chamomile"],
      ["去街角公园散步透透气", "town-park", undefined],
    ] as const) {
      store.createGoal({
        personaId: A,
        title,
        targetPlaceId: placeId,
        targetActionId: actionId,
        targetCount: 1,
        nowMs: dayNoon,
      });
    }

    const opp = store.computeDecisionOpportunity(A);
    const goalOptions = opp.allowedTransitions.filter((t) => t.kind === "goal");
    expect(goalOptions).toHaveLength(3);
    for (const opt of goalOptions) {
      expect(opt.label).not.toMatch(
        /actionId|targetItemId|JSON|goal:|item:|slot:|container:|action:|move:|FactToken/,
      );
      expect(opt.label).toMatch(/^去「.+」完成：/);
    }

    const salmonOpt = goalOptions.find((t) => t.label.includes("买新鲜三文鱼"))!;
    expect(salmonOpt).toBeDefined();

    // Enforce security gates before execution
    expect(
      store.executeGoalIntent({
        personaId: A,
        opportunityId: "stale-opp",
        actionId: salmonOpt.actionId,
        goalId: salmonOpt.goalId,
        expectedFactToken: opp.factToken,
        expectedGeneration: opp.runtimeGeneration,
        idempotencyKey: "bad-opp",
      }),
    ).toMatchObject({ accepted: false, reasonCode: "STALE_OPPORTUNITY", authorityDelta: 0 });

    expect(
      store.executeGoalIntent({
        personaId: A,
        opportunityId: opp.opportunityId,
        actionId: salmonOpt.actionId,
        goalId: salmonOpt.goalId,
        expectedFactToken: opp.factToken,
        expectedGeneration: undefined,
        idempotencyKey: "missing-gen",
      }),
    ).toMatchObject({ accepted: false, reasonCode: "STALE_GENERATION", authorityDelta: 0 });

    const submitSpy = vi.spyOn(store, "submitIntent");
    const result = store.executeGoalIntent({
      personaId: A,
      opportunityId: opp.opportunityId,
      actionId: salmonOpt.actionId,
      goalId: salmonOpt.goalId,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      idempotencyKey: "goal-salmon-trip",
      nowMs: dayNoon,
    });

    expect(result.accepted).toBe(true);
    expect(result.replayed).toBe(false);
    expect(result.finalLocationId).toBe("corner-market");
    expect(result.authorityDelta).toBe(3);
    expect(result.hopReceipts).toHaveLength(2);
    expect(result.hopReceipts.map((r) => r.actionId)).toEqual([
      "move:lighthouse-square",
      "move:corner-market",
    ]);
    expect(result.finalActionReceipt?.accepted).toBe(true);
    expect(result.finalActionReceipt?.actionId).toBe("acquire:src:market:salmon");
    expect(result.goal?.status).toBe("completed");
    expect(result.goal?.progressCount).toBe(1);
    expect(submitSpy).toHaveBeenCalledTimes(3);
    expect(store.getSnapshot(A).heldItems?.some((it) => it.name === "新鲜三文鱼")).toBe(true);

    // Idempotent replay does not re-execute hops or acquire again
    const replay = store.executeGoalIntent({
      personaId: A,
      opportunityId: opp.opportunityId,
      actionId: salmonOpt.actionId,
      goalId: salmonOpt.goalId,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      idempotencyKey: "goal-salmon-trip",
      nowMs: dayNoon,
    });
    expect(replay).toMatchObject({ accepted: true, replayed: true, finalLocationId: "corner-market" });
    expect(submitSpy).toHaveBeenCalledTimes(3);
  });

  it("stops safely at corner-market on SOURCE_SOLD_OUT / SOURCE_CLOSED, records setback experience & goal feedback, and never substitutes", () => {
    // Exhaust salmon daily quota using actor B first
    store.assignTownResidence({ personaId: B });
    const oppB0 = store.computeDecisionOpportunity(B);
    const b1 = store.submitIntent({
      personaId: B,
      actionId: "move:lighthouse-square",
      targetLocationId: "lighthouse-square",
      expectedFactToken: oppB0.factToken,
      idempotencyKey: "b-hop1",
      nowMs: dayNoon,
    });
    const b2 = store.submitIntent({
      personaId: B,
      actionId: "move:corner-market",
      targetLocationId: "corner-market",
      expectedFactToken: b1.factToken,
      idempotencyKey: "b-hop2",
      nowMs: dayNoon,
    });
    const bBuy1 = store.submitIntent({
      personaId: B,
      actionId: "acquire:src:market:salmon",
      targetLocationId: "corner-market",
      expectedFactToken: b2.factToken,
      expectedGeneration: b2.runtimeGeneration,
      idempotencyKey: "b-buy-1",
      nowMs: dayNoon,
    });
    const bBuy2 = store.submitIntent({
      personaId: B,
      actionId: "acquire:src:market:salmon",
      targetLocationId: "corner-market",
      expectedFactToken: bBuy1.factToken,
      expectedGeneration: bBuy1.runtimeGeneration,
      idempotencyKey: "b-buy-2",
      nowMs: dayNoon,
    });
    expect(bBuy2.accepted).toBe(true);

    // Actor A goes with a goal to buy salmon during rainy weather without umbrella
    store.setWeatherOverride({ condition: "rainy", temperature: "cool", expiresAtMs: dayNoon + 3600_000 });
    const salmonGoal = store.createGoal({
      personaId: A,
      title: "去街角小市集买新鲜三文鱼",
      targetPlaceId: "corner-market",
      targetActionId: "acquire:src:market:salmon",
      targetCount: 1,
      nowMs: dayNoon,
    });

    const oppA = store.computeDecisionOpportunity(A);
    const salmonOpt = oppA.allowedTransitions.find(
      (t) => t.kind === "goal" && t.goalId === salmonGoal.goalId,
    )!;
    const resSoldOut = store.executeGoalIntent({
      personaId: A,
      opportunityId: oppA.opportunityId,
      actionId: salmonOpt.actionId,
      goalId: salmonGoal.goalId,
      expectedFactToken: oppA.factToken,
      expectedGeneration: oppA.runtimeGeneration,
      idempotencyKey: "a-sold-out-trip",
      nowMs: dayNoon,
    });

    expect(resSoldOut.accepted).toBe(false);
    expect(resSoldOut.reasonCode).toBe("SOURCE_SOLD_OUT");
    expect(resSoldOut.finalLocationId).toBe("corner-market");
    expect(resSoldOut.authorityDelta).toBe(2);
    expect(resSoldOut.setbackExperience?.kind).toBe("setback");
    expect(resSoldOut.setbackExperience?.reasonCode).toBe("SOURCE_SOLD_OUT");
    expect(resSoldOut.setbackExperience?.summary).toContain("新鲜三文鱼");
    expect(resSoldOut.setbackExperience?.summary).toContain("卖完了");
    expect(resSoldOut.goal?.status).toBe("active");
    expect(resSoldOut.goal?.lastFeedback).toContain("卖完了");
    // Held items must NOT contain salmon or any substituted item (e.g. milk/tea)
    expect(store.getSnapshot(A).heldItems).toEqual([]);

    // Rain-without-umbrella experience was also recorded from outdoor hop causality
    const experiences = store.listRecentActorExperiences(A);
    expect(experiences.some((e) => e.reasonCode === "OUTING_RAIN_NO_UMBRELLA")).toBe(true);

    // Now test SOURCE_CLOSED from home at lateNight
    const bReturn = store.submitIntent({
      personaId: A,
      actionId: "move:lighthouse-square",
      targetLocationId: "lighthouse-square",
      expectedFactToken: resSoldOut.factToken,
      idempotencyKey: "a-back-1",
      nowMs: lateNight,
    });
    store.submitIntent({
      personaId: A,
      actionId: "move:home-living-room",
      targetLocationId: "home-living-room",
      expectedFactToken: bReturn.factToken,
      idempotencyKey: "a-back-2",
      nowMs: lateNight,
    });
    const oppNight = store.computeDecisionOpportunity(A);
    const closedRes = store.executeGoalIntent({
      personaId: A,
      opportunityId: oppNight.opportunityId,
      actionId: `goal:${salmonGoal.goalId}`,
      goalId: salmonGoal.goalId,
      expectedFactToken: oppNight.factToken,
      expectedGeneration: oppNight.runtimeGeneration,
      idempotencyKey: "a-closed-trip",
      nowMs: lateNight,
    });
    expect(closedRes.accepted).toBe(false);
    expect(closedRes.reasonCode).toBe("SOURCE_CLOSED");
    expect(closedRes.finalLocationId).toBe("corner-market");
    expect(closedRes.setbackExperience?.reasonCode).toBe("SOURCE_CLOSED");
    expect(closedRes.goal?.lastFeedback).toContain("没开门");
  });

  it("stops with INSUFFICIENT_LIGHT setback on night reading goal without turning on lamp", () => {
    vi.useFakeTimers();
    vi.setSystemTime(lateNight);

    const readGoal = store.createGoal({
      personaId: A,
      title: "继续读《海风散文集》",
      targetPlaceId: "bookshop",
      targetActionId: "use:read:book:seabreeze-essays",
      targetItemId: "book:seabreeze-essays",
      targetCount: 1,
      nowMs: lateNight,
    });

    const opp = store.computeDecisionOpportunity(A);
    const res = store.executeGoalIntent({
      personaId: A,
      opportunityId: opp.opportunityId,
      actionId: `goal:${readGoal.goalId}`,
      goalId: readGoal.goalId,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      idempotencyKey: "night-read-setback",
      nowMs: lateNight,
    });

    expect(res.accepted).toBe(false);
    expect(res.reasonCode).toBe("INSUFFICIENT_LIGHT");
    expect(res.finalLocationId).toBe("bookshop");
    expect(res.setbackExperience?.kind).toBe("setback");
    expect(res.setbackExperience?.reasonCode).toBe("INSUFFICIENT_LIGHT");
    expect(res.setbackExperience?.summary).toContain("光线太暗");
    expect(res.goal?.lastFeedback).toContain("光线太暗");
  });

  it("blocks sleeping actor without writing setback, and filters technical errors from actor_experiences", () => {
    const goal = store.createGoal({
      personaId: A,
      title: "去街角小市集买新鲜三文鱼",
      targetPlaceId: "corner-market",
      targetActionId: "acquire:src:market:salmon",
      targetCount: 1,
      nowMs: dayNoon,
    });
    const preOpp = store.computeDecisionOpportunity(A);

    // Move to study-desk & sleep
    const s1 = store.submitIntent({
      personaId: A,
      actionId: "move:study-desk",
      targetLocationId: "study-desk",
      expectedFactToken: preOpp.factToken,
      idempotencyKey: "go-study-sleep",
    });
    const s2 = store.submitIntent({
      personaId: A,
      actionId: "action:sleep",
      expectedFactToken: s1.factToken,
      idempotencyKey: "sleep-now",
    });
    expect(s2.accepted).toBe(true);

    // Sleeping opportunity does not expose goal transitions; executeGoalIntent fails closed
    expect(
      store.executeGoalIntent({
        personaId: A,
        opportunityId: preOpp.opportunityId,
        actionId: `goal:${goal.goalId}`,
        goalId: goal.goalId,
        expectedFactToken: s2.factToken,
        expectedGeneration: s2.runtimeGeneration,
        idempotencyKey: "sleep-blocked-goal",
      }),
    ).toMatchObject({ accepted: false, reasonCode: "ACTOR_SLEEPING_LOCKED", authorityDelta: 0 });

    // Technical error codes must NEVER be converted or written into actor_experiences
    for (const techCode of [
      "EXECUTION_GUARD_BLOCKED",
      "TIMEOUT",
      "REQUEST_TIMEOUT",
      "BUDGET_EXCEEDED",
      "ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts",
      "ACTOR_SLEEPING_LOCKED",
      "ACTOR_DISABLED_FAIL_CLOSED",
    ]) {
      expect(buildLifeSetbackFeedback(techCode, { placeName: "街角小市集" })).toBeNull();
      expect(
        store.recordActorExperience({
          personaId: A,
          kind: "setback",
          reasonCode: techCode,
          summary: "不该写入的技术故障",
        }),
      ).toBeNull();
    }
    expect(store.listRecentActorExperiences(A)).toEqual([]);
  });
});

describe("S5 experiences manifest & outbound claim guard (thought vs setback)", () => {
  const dayNoon = Date.UTC(2026, 11, 16, 4, 0, 0);

  beforeEach(() => {
    enableWorldAndAbundance(dayNoon);
  });

  it("separates thought from setback/highlight in buildContextManifestXml and share-tracking", () => {
    const goal = store.createGoal({
      personaId: A,
      title: "去街角小市集买新鲜三文鱼",
      targetPlaceId: "corner-market",
      targetActionId: "acquire:src:market:salmon",
      lastFeedback: "去了街角小市集，但今天的新鲜三文鱼已经卖完了",
      targetCount: 1,
      nowMs: dayNoon,
    });
    expect(goal.goalId).toBeTruthy();

    const thought = store.recordActorExperience({
      personaId: A,
      kind: "thought",
      placeId: "corner-market",
      summary: "想去街角小市集买新鲜三文鱼",
      subjectiveNote: "晚上或许能做香煎三文鱼",
      occurredAt: dayNoon + 100,
    })!;
    const setback = store.recordActorExperience({
      personaId: A,
      kind: "setback",
      reasonCode: "SOURCE_SOLD_OUT",
      placeId: "corner-market",
      summary: "去了街角小市集，但今天的新鲜三文鱼已经卖完了",
      occurredAt: dayNoon + 200,
    })!;
    expect(thought).toBeTruthy();
    expect(setback).toBeTruthy();

    const xml = store.buildContextManifestXml(A, { nowMs: dayNoon + 300 });
    expect(xml).toContain("<ActivePersonalGoals>");
    expect(xml).toContain("目标地点：街角小市集");
    expect(xml).toContain("<RecentExperiences>");
    expect(xml).toContain("[主观念头/未执行]");
    expect(xml).toContain("[真实经历]");

    expect(store.listRecentActorExperiences(A, { unsharedInChatOnly: true })).toHaveLength(2);
    expect(store.markExperiencesShared(A, [setback.experienceId], "chat")).toBe(1);
    expect(store.listRecentActorExperiences(A, { unsharedInChatOnly: true }).map((e) => e.experienceId)).toEqual([
      thought.experienceId,
    ]);
    expect(store.markExperiencesShared(A, [setback.experienceId], "proactive")).toBe(1);
    expect(
      store
        .listRecentActorExperiences(A, { unsharedProactivelyOnly: true })
        .map((e) => e.experienceId),
    ).toEqual([thought.experienceId]);
  });

  it("allows grounded setback statements while strictly blocking thought-only claims and fabricated successes", () => {
    const places = store.listPlaces({ personaId: A });
    const currentLocation = store.getPlace("home-living-room")!;

    // 1. Thought alone MUST NOT ground any factual travel, rain, or success claim
    const thoughtOnly = [
      {
        experienceId: "exp_thought_1",
        personaId: A,
        kind: "thought" as const,
        placeId: "corner-market",
        summary: "去街角小市集买到了新鲜三文鱼，下雨没带伞淋湿了袖口",
        occurredAt: dayNoon,
        sharedInChat: false,
        sharedProactively: false,
      },
    ];
    for (const blockedByThought of [
      "去街角小市集了，但今天的三文鱼卖完了",
      "下雨没带伞淋湿了袖口",
      "买到三文鱼了",
      "做好香煎三文鱼了",
    ]) {
      expect(
        validateOutboundRealityClaims({
          text: blockedByThought,
          mode: "casual_chat",
          snapshot: {
            places,
            currentLocation,
            recentExperiences: thoughtOnly,
            worldWeather: {
              condition: "sunny",
              temperature: "mild",
              summary: "晴朗",
              isRainy: false,
              isChilly: false,
            },
          },
        }).ok,
        blockedByThought,
      ).toBe(false);
    }

    // 2. Real setback experiences ground realistic setback / negative reality utterances
    const realSetbacks = [
      {
        experienceId: "exp_setback_market",
        personaId: A,
        kind: "setback" as const,
        reasonCode: "SOURCE_SOLD_OUT",
        placeId: "corner-market",
        summary: "去了街角小市集，但今天的新鲜三文鱼已经卖完了",
        occurredAt: dayNoon,
        sharedInChat: false,
        sharedProactively: false,
      },
      {
        experienceId: "exp_setback_bakery",
        personaId: A,
        kind: "setback" as const,
        reasonCode: "SOURCE_CLOSED",
        placeId: "midnight-bakery",
        summary: "深夜面包房现在还没开门",
        occurredAt: dayNoon,
        sharedInChat: false,
        sharedProactively: false,
      },
      {
        experienceId: "exp_setback_rain",
        personaId: A,
        kind: "setback" as const,
        reasonCode: "OUTING_RAIN_NO_UMBRELLA",
        placeId: "lighthouse-square",
        summary: "外面正在下雨，没撑伞出门淋湿了袖口",
        occurredAt: dayNoon,
        sharedInChat: false,
        sharedProactively: false,
      },
      {
        experienceId: "exp_setback_kitchen",
        personaId: A,
        kind: "setback" as const,
        reasonCode: "MISSING_INGREDIENTS",
        placeId: "kitchen",
        summary: "想做香煎三文鱼时发现冰箱和厨房里还缺新鲜三文鱼",
        occurredAt: dayNoon,
        sharedInChat: false,
        sharedProactively: false,
      },
    ];

    for (const allowedSetback of [
      "去街角小市集了，但今天的三文鱼卖完了",
      "面包房还没开门",
      "下雨没带伞淋湿了袖口",
      "冰箱里还缺三文鱼",
    ]) {
      expect(
        validateOutboundRealityClaims({
          text: allowedSetback,
          mode: "casual_chat",
          snapshot: {
            places,
            currentLocation,
            recentExperiences: realSetbacks,
          },
        }).ok,
        allowedSetback,
      ).toBe(true);
    }

    // 3. Even with real setbacks, fabricated success claims MUST still be 100% blocked
    for (const fakeSuccess of [
      "买到三文鱼了",
      "我已经买到了新鲜三文鱼。",
      "做好香煎三文鱼了",
      "我做好了香煎三文鱼。",
    ]) {
      expect(
        validateOutboundRealityClaims({
          text: fakeSuccess,
          mode: "casual_chat",
          snapshot: {
            places,
            currentLocation,
            recentExperiences: realSetbacks,
          },
        }).ok,
        fakeSuccess,
      ).toBe(false);
    }
  });
});
