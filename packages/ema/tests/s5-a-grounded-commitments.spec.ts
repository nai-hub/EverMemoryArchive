import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EmaActivityStore,
  EmaBetaWorldKernelStore,
  KILL_SWITCH_KEYS,
  matchCommitmentRequiredEffects,
  validateOutboundRealityClaims,
  type CommitmentSpec,
  type EffectEvidence,
} from "../src/index.js";

function makeEvidence(overrides: Partial<EffectEvidence> = {}): EffectEvidence {
  return {
    evidenceId: overrides.evidenceId ?? "evid_1",
    worldId: overrides.worldId ?? "default_world",
    actorId: overrides.actorId ?? "atori",
    personaId: overrides.personaId ?? "atori",
    activityId: overrides.activityId ?? "act_1",
    stepId: overrides.stepId ?? "step_1",
    eventId: overrides.eventId ?? `evt_${overrides.evidenceId ?? "1"}`,
    factToken: overrides.factToken ?? "fact_1",
    actionId: overrides.actionId ?? "action:stroll_square",
    primitive: overrides.primitive ?? "activity",
    targetRef: overrides.targetRef ?? "lighthouse-square",
    preRevision: overrides.preRevision ?? 1,
    postRevision: overrides.postRevision ?? 2,
    locationId: overrides.locationId ?? "lighthouse-square",
    outcome: overrides.outcome ?? "committed",
    occurredAt: overrides.occurredAt ?? Date.parse("2026-12-15T12:00:00+08:00"),
    ...overrides,
  };
}

describe("S5-A Grounded Commitments, Effect Evidence, Incremental Plans & Outbound Claim Guard", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function mkTmpDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5a-"));
    tempDirs.push(dir);
    return dir;
  }

  describe("matchCommitmentRequiredEffects", () => {
    const salmonSpec: CommitmentSpec = {
      commitmentId: "commit_salmon_1",
      actorId: "atori",
      obligationKind: "acquire",
      requiredActionId: "acquire:item:salmon",
      targetLocationId: "market",
      targetItemId: "item:salmon",
      targetDayDate: "2026-12-15",
      requiredEffects: [{ kind: "item_acquired", itemId: "item:salmon" }],
      verificationStatus: "verified_spec",
    };

    it("rejects rest, no_action, stroll_square, move-only, and generic interact note when item_acquired is required", () => {
      expect(
        matchCommitmentRequiredEffects(salmonSpec, [
          makeEvidence({ actionId: "action:rest", primitive: "rest" }),
        ]).matched,
      ).toBe(false);

      expect(
        matchCommitmentRequiredEffects(salmonSpec, [
          makeEvidence({ actionId: "action:no_action", primitive: "no_action" }),
        ]).matched,
      ).toBe(false);

      expect(
        matchCommitmentRequiredEffects(salmonSpec, [
          makeEvidence({ actionId: "action:stroll_square", primitive: "activity" }),
        ]).matched,
      ).toBe(false);

      expect(
        matchCommitmentRequiredEffects(salmonSpec, [
          makeEvidence({
            actionId: "move:lighthouse-square",
            primitive: "move",
            toRef: "lighthouse-square",
          }),
        ]).matched,
      ).toBe(false);

      expect(
        matchCommitmentRequiredEffects(salmonSpec, [
          makeEvidence({
            actionId: "interact:obj:window-plant",
            primitive: "interact",
            targetRef: "obj:window-plant",
          }),
        ]).matched,
      ).toBe(false);

      const ok = matchCommitmentRequiredEffects(salmonSpec, [
        makeEvidence({
          actionId: "acquire:item:salmon",
          primitive: "acquire",
          itemId: "item:salmon",
          targetRef: "item:salmon",
        }),
      ]);
      expect(ok.matched).toBe(true);
      expect(ok.status).toBe("fulfilled");
    });

    it("tracks partial vs full multi-step effects (moved_to -> item_taken -> item_used -> item_placed) and flags unverifiable legacy", () => {
      const bookSpec: CommitmentSpec = {
        commitmentId: "commit_book_1",
        actorId: "atori",
        obligationKind: "use_read",
        requiredActionId: "use:read:item:short-story-book",
        targetLocationId: "balcony",
        targetItemId: "item:short-story-book",
        targetContainerId: "slot:balcony:reading-ledge",
        targetDayDate: "2026-12-15",
        requiredEffects: [
          { kind: "moved_to", targetId: "balcony" },
          { kind: "item_taken", itemId: "item:short-story-book" },
          { kind: "item_used", itemId: "item:short-story-book", locationId: "balcony" },
          {
            kind: "item_placed",
            itemId: "item:short-story-book",
            targetId: "slot:balcony:reading-ledge",
          },
        ],
      };

      const partial = matchCommitmentRequiredEffects(bookSpec, [
        makeEvidence({
          evidenceId: "ev_move",
          actionId: "move:balcony",
          primitive: "move",
          toRef: "balcony",
          locationId: "balcony",
          targetRef: "balcony",
        }),
      ]);
      expect(partial.matched).toBe(false);
      expect(partial.status).toBe("partial");
      expect(partial.matchedEffects).toHaveLength(1);
      expect(partial.missingEffects).toHaveLength(3);

      const full = matchCommitmentRequiredEffects(bookSpec, [
        makeEvidence({
          evidenceId: "ev_move",
          actionId: "move:balcony",
          primitive: "move",
          toRef: "balcony",
          locationId: "balcony",
          targetRef: "balcony",
        }),
        makeEvidence({
          evidenceId: "ev_take",
          actionId: "take:item:short-story-book",
          primitive: "take",
          itemId: "item:short-story-book",
          targetRef: "item:short-story-book",
        }),
        makeEvidence({
          evidenceId: "ev_read",
          actionId: "use:read:item:short-story-book",
          primitive: "use:read",
          itemId: "item:short-story-book",
          targetRef: "item:short-story-book",
          locationId: "balcony",
        }),
        makeEvidence({
          evidenceId: "ev_place",
          actionId: "place:item:short-story-book",
          primitive: "place",
          itemId: "item:short-story-book",
          toRef: "slot:balcony:reading-ledge",
          containerId: "slot:balcony:reading-ledge",
          targetRef: "slot:balcony:reading-ledge",
          locationId: "balcony",
        }),
      ]);
      expect(full.matched).toBe(true);
      expect(full.status).toBe("fulfilled");
      expect(full.matchedEvidenceIds).toHaveLength(4);

      const legacy = matchCommitmentRequiredEffects(
        {
          commitmentId: "legacy_1",
          actorId: "atori",
          obligationKind: "visit",
          requiredActionId: "",
          targetDayDate: "2026-12-15",
          requiredEffects: [],
        },
        [makeEvidence()],
      );
      expect(legacy.matched).toBe(false);
      expect(legacy.verificationStatus).toBe("unverifiable_legacy");
    });
  });

  describe("validateOutboundRealityClaims", () => {
    const baseSnapshot = {
      places: [
        { placeId: "home-living-room", name: "客厅", isPrivate: false },
        { placeId: "study-desk", name: "书房与书桌", isPrivate: false },
        { placeId: "kitchen", name: "厨房", isPrivate: false },
        { placeId: "balcony", name: "阳台", isPrivate: false },
        { placeId: "bookshop", name: "书店", isPrivate: false },
        { placeId: "lighthouse-square", name: "灯塔广场", isPrivate: false },
      ],
      currentLocation: { placeId: "home-living-room", name: "客厅" },
      objects: [
        { objectId: "obj:window-plant", name: "窗台绿植", placeId: "home-living-room" },
      ],
      allPublicObjects: [
        { objectId: "obj:window-plant", name: "窗台绿植", placeId: "home-living-room" },
        { objectId: "obj:short-story-book", name: "短篇书", placeId: "study-desk" },
      ],
      todayEvents: [],
      recentEvents: [],
    };

    it("blocks fictional places and ungrounded item/action reality claims", () => {
      const r1 = validateOutboundRealityClaims({
        text: "我刚刚去菜市场买了两条新鲜三文鱼回来！",
        mode: "controlled_world_turn",
        snapshot: baseSnapshot,
      });
      expect(r1.ok).toBe(false);
      expect(r1.reasonCode).toBe("CLAIM_UNGROUNDED_PLACE_OR_ITEM");

      const r2 = validateOutboundRealityClaims({
        text: "生鲜超市就在街角，我已经到了海鲜市场啦。",
        mode: "casual_chat",
        snapshot: baseSnapshot,
      });
      expect(r2.ok).toBe(false);
      expect(r2.reasonCode).toBe("CLAIM_UNGROUNDED_PLACE");

      const r3 = validateOutboundRealityClaims({
        text: "厨房里有新鲜三文鱼，我现在正在煎三文鱼。",
        mode: "proactive",
        snapshot: baseSnapshot,
      });
      expect(r3.ok).toBe(false);
      expect(r3.reasonCode).toBe("CLAIM_UNGROUNDED_ACTION_OR_ITEM");

      const r4 = validateOutboundRealityClaims({
        text: "我已经出门了，正在去买三文鱼，马上已到阳台。",
        mode: "controlled_world_turn",
        snapshot: baseSnapshot,
      });
      expect(r4.ok).toBe(false);
      expect(r4.reasonCode).toBe("CLAIM_UNGROUNDED_ACTION_OR_ITEM");

      const r5 = validateOutboundRealityClaims({
        text: "我已经把短篇书放到阳台了，正在读短篇书呢。",
        mode: "controlled_world_turn",
        snapshot: baseSnapshot,
      });
      expect(r5.ok).toBe(false);
      expect(r5.reasonCode).toBe("CLAIM_UNGROUNDED_ACTION_OR_ITEM");
    });

    it("does not falsely block subjective wishes, hypotheticals, dreams, negations, quotes, or grounded evidence", () => {
      const allowedCases = [
        "好想吃三文鱼啊，可惜不知道哪里能买。",
        "要是镇上有个菜市场能买鱼就好了。",
        "昨晚梦见去海鲜市场买了一条很大的三文鱼。",
        "我没买到三文鱼，今天也没有去菜市场。",
        "“我买到三文鱼了”这种话没有凭据可不能乱说。",
        "今天风好温柔呀，你在忙什么呢？",
      ];
      for (const text of allowedCases) {
        const res = validateOutboundRealityClaims({
          text,
          mode: "casual_chat",
          snapshot: baseSnapshot,
        });
        expect(res.ok, `Expected allowed: ${text}`).toBe(true);
      }

      // Mixed sentence: wish in clause 1, ungrounded claim in clause 2 -> MUST reject!
      const mixed = validateOutboundRealityClaims({
        text: "好想吃三文鱼啊，所以我刚刚已经买到三文鱼啦。",
        mode: "controlled_world_turn",
        snapshot: baseSnapshot,
      });
      expect(mixed.ok).toBe(false);
      expect(mixed.reasonCode).toBe("CLAIM_UNGROUNDED_ACTION_OR_ITEM");

      // Grounded by EffectEvidence + todayEvents
      const grounded = validateOutboundRealityClaims({
        text: "刚才去了阳台，我已经把短篇书放到阳台了，正在读短篇书。",
        readingFacts: [{ itemId: "item:short-story-book", title: "短篇集", day: "today", current: true }],
        mode: "controlled_world_turn",
        snapshot: {
          ...baseSnapshot,
          currentLocation: { placeId: "balcony", name: "阳台" },
          todayEvents: [
            { eventId: "e1", kind: "presence_moved", summary: "移动至「阳台」", locationId: "balcony" },
          ],
        },
        turnEvidences: [
          makeEvidence({
            actionId: "move:balcony",
            primitive: "move",
            toRef: "balcony",
            locationId: "balcony",
            targetRef: "balcony",
          }),
          makeEvidence({
            evidenceId: "ev_place",
            actionId: "place:item:short-story-book",
            primitive: "place",
            itemId: "item:short-story-book",
            targetRef: "item:short-story-book",
            toRef: "balcony",
            locationId: "balcony",
          }),
          makeEvidence({
            evidenceId: "ev_read",
            actionId: "use:read:item:short-story-book",
            primitive: "use:read",
            itemId: "item:short-story-book",
            targetRef: "item:short-story-book",
            locationId: "balcony",
          }),
        ],
      });
      expect(grounded.ok).toBe(true);
    });
  });

  describe("world-kernel S5 kill switches, effect_evidence, incremental daily_plans, manifest & embedding caps", () => {
    it("persists EffectEvidence on submitIntent, gates S5 switches, incrementally appends daily_plans with conflict detection, and enforces embedding daily caps", () => {
      const tmp = mkTmpDir();
      const kernel = new EmaBetaWorldKernelStore(path.join(tmp, "world-kernel.sqlite"));
      try {
        // 1. Kill switches registered & defaults
        expect(KILL_SWITCH_KEYS).toContain("s5_commitment_admission");
        expect(KILL_SWITCH_KEYS).toContain("s5_item_writes");
        expect(KILL_SWITCH_KEYS).toContain("s5_reality_projection");
        expect(KILL_SWITCH_KEYS).toContain("s5_outbound_claim_guard");

        const switches = kernel.getKillSwitches();
        expect(switches.s5_commitment_admission).toBe(false);
        expect(switches.s5_item_writes).toBe(true);
        expect(switches.s5_reality_projection).toBe(true);
        expect(switches.s5_outbound_claim_guard).toBe(false);

        // Even if s5_outbound_claim_guard is flipped, guard stays enforced
        kernel.setKillSwitch("s5_outbound_claim_guard", true);
        expect(kernel.isOutboundClaimGuardEnforced()).toBe(true);

        // 2. Item write primitives fail closed when s5_item_writes is disabled
        const opp0 = kernel.computeDecisionOpportunity("atori");
        const blockedTake = kernel.submitIntent({
          personaId: "atori",
          actionId: "take:item:short-story-book",
          idempotencyKey: "take-blocked-1",
          expectedFactToken: opp0.factToken,
        });
        expect(blockedTake.accepted).toBe(false);
        expect(blockedTake.reasonCode).toBe("KILL_SWITCH_ACTIVE:s5_item_writes");

        // 3. submitIntent records EffectEvidence and returns it (including replay)
        const moveRcpt = kernel.submitIntent({
          personaId: "atori",
          actionId: "move:balcony",
          targetLocationId: "balcony",
          stepId: "hop-1",
          idempotencyKey: "move-balcony-1",
          expectedFactToken: opp0.factToken,
        });
        expect(moveRcpt.accepted).toBe(true);
        expect(moveRcpt.evidences).toHaveLength(1);
        expect(moveRcpt.evidences![0]!.primitive).toBe("move");
        expect(moveRcpt.evidences![0]!.toRef).toBe("balcony");
        expect(moveRcpt.evidences![0]!.stepId).toBe("hop-1");

        const replayMove = kernel.submitIntent({
          personaId: "atori",
          actionId: "move:balcony",
          targetLocationId: "balcony",
          stepId: "hop-1",
          idempotencyKey: "move-balcony-1",
          expectedFactToken: opp0.factToken,
        });
        expect(replayMove.replayed).toBe(true);
        expect(replayMove.evidences).toHaveLength(1);

        const listedEv = kernel.listEffectEvidences("atori");
        expect(listedEv).toHaveLength(1);
        expect(listedEv[0]!.evidenceId).toBe(moveRcpt.evidences![0]!.evidenceId);

        // 4. Context manifest XML strengthens EpistemicBoundary
        const xml = kernel.buildContextManifestXml("atori");
        expect(xml).toContain("<KnownWorldPlaces>");
        expect(xml).toContain("KnownWorldPlaces");
        expect(xml).toContain("未实际持有或未观察到的物品");

        // 5. Incremental daily_plans: preserve completed items, never reset budget, detect conflicts, never fallback to stroll_square
        const dayDate = "2026-12-15";
        const initialPlan = kernel.adjudicateAndSaveDailyPlan("atori", dayDate, [
          { scheduledMinute: 9 * 60, placeId: "kitchen", actionId: "action:brew_tea", note: "泡茶" },
          { scheduledMinute: 14 * 60, placeId: "bookshop", actionId: "action:read_book", note: "看书" },
        ]);
        const tea = initialPlan.items[0]!;
        for (const hop of ["home-living-room", "kitchen"]) {
          expect(kernel.submitDailyPlanStep("atori", dayDate, tea, hop).accepted).toBe(true);
        }
        const proof = kernel.submitDailyPlanStep("atori", dayDate, tea);
        expect(proof.accepted).toBe(true);
        kernel.markDailyPlanItemCompleted("atori", dayDate, tea.itemId, proof.factToken, 1);
        kernel.tryConsumeTaskBudget({
          naturalKey: `daily-plan:atori:${dayDate}:v1`,
          taskType: "autonomous_life",
          personaId: "atori",
          dayDate,
          delta: { textAttempts: 1, inputTokens: 1000, outputTokens: 200 },
        });

        // Invalid place/action rejected with ZERO fallback to stroll_square
        const badPlace = kernel.appendOrRescheduleDailyPlanItem("atori", dayDate, {
          placeId: "菜市场",
          actionId: "acquire:salmon",
          note: "买三文鱼",
        });
        expect(badPlace.accepted).toBe(false);
        expect(badPlace.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_PLACE");

        const badAction = kernel.appendOrRescheduleDailyPlanItem("atori", dayDate, {
          placeId: "lighthouse-square",
          actionId: "acquire:salmon",
          note: "买三文鱼",
        });
        expect(badAction.accepted).toBe(false);
        expect(badAction.reasonCode).toBe("UNKNOWN_ACTION_ID");

        // Conflict detection returns bounded availableWindows
        const conflict = kernel.appendOrRescheduleDailyPlanItem("atori", dayDate, {
          scheduledMinute: 14 * 60,
          placeId: "balcony",
          actionId: "interact:obj:rattan-chair",
          note: "去阳台晒太阳",
          commitmentId: "commit_sun_1",
        });
        expect(conflict.accepted).toBe(false);
        expect(conflict.reasonCode).toBe("TIME_CONFLICT");
        expect(conflict.availableWindows.length).toBeGreaterThan(0);
        expect(conflict.availableWindows.length).toBeLessThanOrEqual(5);

        // Append at available window -> preserves completed item and budget!
        const appended = kernel.appendOrRescheduleDailyPlanItem("atori", dayDate, {
          scheduledMinute: conflict.availableWindows[0]!.suggestedMinute,
          placeId: "balcony",
          actionId: "interact:obj:rattan-chair",
          note: "去阳台晒太阳",
          commitmentId: "commit_sun_1",
        });
        expect(appended.accepted).toBe(true);
        expect(appended.mode).toBe("appended");
        expect(appended.plan!.items.find((i) => i.itemId === initialPlan.items[0]!.itemId)?.status).toBe(
          "completed",
        );
        expect(
          kernel.getTaskBudgetLedger(`daily-plan:atori:${dayDate}:v1`)?.textAttempts,
        ).toBe(1);

        // Kill switch s5_commitment_admission blocks appendOrRescheduleDailyPlanItem
        kernel.setKillSwitch("s5_commitment_admission", true);
        const switchBlocked = kernel.appendOrRescheduleDailyPlanItem("atori", dayDate, {
          placeId: "balcony",
          actionId: "interact:obj:rattan-chair",
          note: "被开关拦截",
        });
        expect(switchBlocked.accepted).toBe(false);
        expect(switchBlocked.reasonCode).toBe("KILL_SWITCH_ACTIVE:s5_commitment_admission");

        // 6. P1-4 embeddingAttempts actor/day (<=12) and world/day (<= min(12*activeActors, 40)) caps
        for (let i = 0; i < 3; i += 1) {
          const r = kernel.tryConsumeTaskBudget({
            naturalKey: `emb-task-${i}`,
            taskType: "autonomous_life",
            personaId: "atori",
            dayDate,
            activeActorsCount: 2,
            delta: { embeddingAttempts: 4 },
          });
          expect(r.allowed).toBe(true);
        }
        const actorEmbOver = kernel.tryConsumeTaskBudget({
          naturalKey: "emb-task-over",
          taskType: "autonomous_life",
          personaId: "atori",
          dayDate,
          activeActorsCount: 2,
          delta: { embeddingAttempts: 1 },
        });
        expect(actorEmbOver.allowed).toBe(false);
        expect(actorEmbOver.reasonCode).toBe("ACTOR_DAILY_BUDGET_EXCEEDED:embeddingAttempts");

        // World cap across 4 actors -> min(12*4, 40) = 40
        for (let actorIdx = 1; actorIdx <= 3; actorIdx += 1) {
          const aid = `actor_${actorIdx}`;
          for (let j = 0; j < 2; j += 1) {
            const r = kernel.tryConsumeTaskBudget({
              naturalKey: `emb-w-${aid}-${j}`,
              taskType: "autonomous_life",
              personaId: aid,
              dayDate,
              activeActorsCount: 4,
              delta: { embeddingAttempts: 4 },
            });
            expect(r.allowed).toBe(true);
          }
        }
        // Total world embeddingAttempts so far = 12 + 3*8 = 36 <= 40. Add 4 -> 40, then +1 -> blocked!
        expect(
          kernel.tryConsumeTaskBudget({
            naturalKey: "emb-w-topup",
            taskType: "autonomous_life",
            personaId: "actor_4",
            dayDate,
            activeActorsCount: 4,
            delta: { embeddingAttempts: 4 },
          }).allowed,
        ).toBe(true);
        const worldEmbOver = kernel.tryConsumeTaskBudget({
          naturalKey: "emb-w-over",
          taskType: "autonomous_life",
          personaId: "actor_4",
          dayDate,
          activeActorsCount: 4,
          delta: { embeddingAttempts: 1 },
        });
        expect(worldEmbOver.allowed).toBe(false);
        expect(worldEmbOver.reasonCode).toBe("WORLD_DAILY_BUDGET_EXCEEDED:embeddingAttempts");
      } finally {
        kernel.close();
      }
    });
  });

  describe("activities store S5 commitment verification guards", () => {
    it("refuses silent fulfillment of structured or unverifiable_legacy action_commitments without matching EffectEvidence", () => {
      const tmp = mkTmpDir();
      const actStore = new EmaActivityStore(path.join(tmp, "activities.sqlite"));
      try {
        const spec: CommitmentSpec = {
          commitmentId: "loop_struct_1",
          actorId: "atori",
          obligationKind: "acquire",
          requiredActionId: "acquire:item:salmon",
          targetLocationId: "market",
          targetItemId: "item:salmon",
          targetDayDate: "2026-12-15",
          requiredEffects: [{ kind: "item_acquired", itemId: "item:salmon" }],
          verificationStatus: "verified_spec",
        };
        actStore.upsertOpenLoop({
          id: "loop_struct_1",
          title: "买三文鱼",
          summary: "去买一条三文鱼回来",
          scope: "qqbot:c2c:u1",
          world: "qqbot",
          channelId: "qqbot:c2c:u1",
          sourceRef: "turn_1",
          sourceTurnId: "turn_1",
          loopKind: "action_commitment",
          targetDayDate: "2026-12-15",
          commitmentSpecJson: JSON.stringify(spec),
          verificationStatus: "verified_spec",
        });

        // 1. Missing evidences -> refused even with eventId & summary saying "买到了"
        expect(
          actStore.markCommitmentFulfilled("loop_struct_1", {
            eventId: "evt_fake",
            summary: "买到了三文鱼",
          }),
        ).toBe(false);
        expect(actStore.getOpenLoop("loop_struct_1")?.status).toBe("open");

        // 2. Unrelated stroll_square evidence -> refused
        expect(
          actStore.markCommitmentFulfilled("loop_struct_1", {
            eventId: "evt_stroll",
            summary: "买到了三文鱼",
            evidences: [
              makeEvidence({ actionId: "action:stroll_square", primitive: "activity" }),
            ],
          }),
        ).toBe(false);
        expect(actStore.resolveCommitmentById("loop_struct_1")).toBe(false);

        // 3. Unverifiable legacy commitment -> refused
        actStore.upsertOpenLoop({
          id: "loop_legacy_1",
          title: "改天去看看",
          summary: "没有明确动作和效果的旧承诺",
          scope: "qqbot:c2c:u1",
          world: "qqbot",
          channelId: "qqbot:c2c:u1",
          sourceRef: "turn_0",
          loopKind: "action_commitment",
          verificationStatus: "unverifiable_legacy",
        });
        expect(
          actStore.markCommitmentFulfilled("loop_legacy_1", {
            eventId: "evt_any",
            summary: "算完成了",
          }),
        ).toBe(false);
        expect(actStore.resolveCommitmentById("loop_legacy_1")).toBe(false);

        // 4. Matching EffectEvidence -> fulfills and allows resolveCommitmentById
        expect(
          actStore.markCommitmentFulfilled("loop_struct_1", {
            eventId: "evt_acq_1",
            summary: "真实买到了三文鱼",
            evidences: [
              makeEvidence({
                eventId: "evt_acq_1",
                actionId: "acquire:item:salmon",
                primitive: "acquire",
                itemId: "item:salmon",
                targetRef: "item:salmon",
              }),
            ],
          }),
        ).toBe(true);
        expect(actStore.getOpenLoop("loop_struct_1")?.status).toBe("followed_up");
        expect(actStore.resolveCommitmentById("loop_struct_1")).toBe(true);
        expect(actStore.getOpenLoop("loop_struct_1")?.status).toBe("resolved");
      } finally {
        actStore.dispose();
      }
    });
  });
});
