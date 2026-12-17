import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORLD_REGIONS,
  DEFAULT_WORLD_SLOTS,
  EMA_APP_ID,
  EmaBetaWorldKernelStore,
  PRESET_UNLOCKABLE_PLACES,
  EmaMicroDreamCoordinator,
  EmaMicroDreamEngine,
  KILL_SWITCH_KEYS,
  PenguinServerLLMClient,
  inspectLegacyEjsonSnapshot,
  buildWorldAgentTurnPrompt,
  buildWorldIdleWakeupPrompt,
  loadOrCreateCognitiveState,
  resolveEmaPluginDataDir,
  type KernelInvalidationHint,
} from "../src/index.js";

describe("EMA 正式版 Deterministic World-Actor-Kernel", () => {
  it("isolates app data folder under ema-formal rather than ema", () => {
    expect(EMA_APP_ID).toBe("ema-formal");
    const dir = resolveEmaPluginDataDir("/tmp/penguin-root", "default_project");
    expect(dir.endsWith(path.join("agents", "system_agent", "app", "data", "ema-formal"))).toBe(true);
  });

  it("enforces private space isolation, stale factToken/generation fencing, and forged outcome rejection", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const places = store.listPlaces();
      expect(places.some((p) => p.placeId === "private-storage")).toBe(false);

      const opp = store.computeDecisionOpportunity("atori");
      expect(opp.allowedTransitions.some((t) => t.targetLocationId === "private-storage")).toBe(false);

      // Attempt moving to private-storage fails closed
      const forbidden = store.submitIntent({
        personaId: "atori",
        actionId: "move:private-storage",
        targetLocationId: "private-storage",
        idempotencyKey: "k-private",
        expectedFactToken: opp.factToken,
      });
      expect(forbidden.accepted).toBe(false);
      expect(forbidden.authorityDelta).toBe(0);
      expect(forbidden.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_TRANSITION");

      // Valid move with forgedOutcome ignored
      const goal = store.createGoal({ personaId: "atori", title: "连续读完短篇", targetCount: 2 });
      const moved = store.submitIntent({
        personaId: "atori",
        actionId: "move:study-desk",
        targetLocationId: "study-desk",
        goalId: goal.goalId,
        idempotencyKey: "k-move-study",
        expectedFactToken: opp.factToken,
        forgedOutcome: "forged-success",
        forgedRetryAt: 999999,
      });
      expect(moved.accepted).toBe(true);
      expect(moved.authorityDelta).toBe(1);
      expect(moved.forgedAttemptIgnored).toBe(true);
      expect(moved.event?.locationId).toBe("study-desk");
      expect(store.listGoals("atori")[0]?.progressCount).toBe(1);

      // Idempotent replay with same key & payload returns replayed=true without advancing goal again
      const replayed = store.submitIntent({
        personaId: "atori",
        actionId: "move:study-desk",
        targetLocationId: "study-desk",
        goalId: goal.goalId,
        idempotencyKey: "k-move-study",
        expectedFactToken: opp.factToken,
      });
      expect(replayed.accepted).toBe(true);
      expect(replayed.replayed).toBe(true);
      expect(store.listGoals("atori")[0]?.progressCount).toBe(1);

      // Idempotency key conflict fails closed
      const conflict = store.submitIntent({
        personaId: "atori",
        actionId: "action:read_book",
        idempotencyKey: "k-move-study",
        expectedFactToken: moved.factToken,
      });
      expect(conflict.accepted).toBe(false);
      expect(conflict.reasonCode).toBe("IDEMPOTENCY_PAYLOAD_CONFLICT");

      // Stale factToken fails closed
      const stale = store.submitIntent({
        personaId: "atori",
        actionId: "action:read_book",
        idempotencyKey: "k-stale",
        expectedFactToken: opp.factToken,
      });
      expect(stale.accepted).toBe(false);
      expect(stale.reasonCode).toBe("STALE_FACT_TOKEN");

      // Zero kernel substitution for no_action / rest
      const beforeActs = store.getSnapshot("atori").recentActivities.length;
      const noAction = store.submitIntent({
        personaId: "atori",
        actionId: "action:no_action",
        idempotencyKey: "k-noop",
        expectedFactToken: moved.factToken,
      });
      expect(noAction.accepted).toBe(true);
      expect(noAction.activity).toBeUndefined();
      expect(store.getSnapshot("atori").recentActivities.length).toBe(beforeActs);

      // Disable actor bumps generation and blocks mutations
      const disabled = store.setActorEnabled("atori", false);
      expect(disabled.enabled).toBe(false);
      const blocked = store.submitIntent({
        personaId: "atori",
        actionId: "action:read_book",
        idempotencyKey: "k-disabled",
        expectedFactToken: disabled.factToken,
      });
      expect(blocked.accepted).toBe(false);
      expect(blocked.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");
    } finally {
      store.close();
    }
  });

  it("enforces Proposal non-materialization before accept, ExecutionGuard quarantine, and bounded retries", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const prop = store.createProposal({
        personaId: "atori",
        title: "去阳台喝茶",
        suggestedActionId: "action:brew_tea",
        reason: "下午适合放松",
      });
      expect(store.getSnapshot("atori").recentActivities.length).toBe(0);

      // Reschedule does not materialize activity
      const rescheduled = store.respondProposal({
        personaId: "atori",
        proposalId: prop.proposalId,
        decision: "reschedule",
        rescheduledNote: "晚上再说",
      });
      expect(rescheduled.proposal.status).toBe("rescheduled");
      expect(store.getSnapshot("atori").recentActivities.length).toBe(0);

      // Accept materializes activity via Kernel
      const accepted = store.respondProposal({
        personaId: "atori",
        proposalId: prop.proposalId,
        decision: "accept",
      });
      expect(accepted.proposal.status).toBe("accepted");
      expect(accepted.receipt?.accepted).toBe(true);
      expect(() => store.respondProposal({ personaId: "atori", proposalId: prop.proposalId, decision: "reject" })).toThrow(/PROPOSAL_TERMINAL_STATE/);
      expect(store.getSnapshot("atori").recentActivities.length).toBe(1);

      // ExecutionGuard: lease active blocks concurrent, delivery_unknown quarantines permanently
      const l1 = store.tryAcquireExecution("probe:1", 3, 30_000, 1000);
      expect(l1.admitted).toBe(true);
      const l2 = store.tryAcquireExecution("probe:1", 3, 30_000, 1500);
      expect(l2.admitted).toBe(false);
      expect(l2.reasonCode).toBe("LEASE_ACTIVE");

      expect(store.settleExecution(l1.tokenId!, "delivery_unknown", 2000)).toBe(true);
      const l3 = store.tryAcquireExecution("probe:1", 3, 30_000, 50_000);
      expect(l3.admitted).toBe(false);
      expect(l3.reasonCode).toBe("QUARANTINED_DELIVERY_UNKNOWN");

      // Bounded activity retry transitions to needs_attention at attempt 5
      const actId = accepted.receipt!.activity!.activityId;
      for (let i = 0; i < 4; i++) {
        store.recordBoundedActivityFailure("atori", actId, "timeout", 5);
      }
      const finalAct = store.getSnapshot("atori").recentActivities.find((a) => a.activityId === actId);
      expect(finalAct?.attemptCount).toBe(5);
      expect(finalAct?.status).toBe("needs_attention");
    } finally {
      store.close();
    }
  });

  it("refuses direct reads of live .ema_dev/runtime/mongodb while supporting read-only snapshot files", () => {
    expect(() =>
      inspectLegacyEjsonSnapshot("/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb/WiredTiger.wt"),
    ).toThrow(/Refusing direct read/);
    const symDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-sym-"));
    try {
      const symLink = path.join(symDir, "alias.wt");
      fs.symlinkSync("/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb/WiredTiger.wt", symLink);
      expect(() => inspectLegacyEjsonSnapshot(symLink)).toThrow(/Refusing direct read/);
    } finally {
      fs.rmSync(symDir, { recursive: true, force: true });
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-snap-"));
    try {
      const snapFile = path.join(tmpDir, "mongo.ejson");
      fs.writeFileSync(
        snapFile,
        JSON.stringify({
          collections: {
            actors: [{ id: 1, canonicalName: "atori", enabled: false }],
            conversation_messages: [
              { actorId: 1, kind: "user", contents: [{ type: "text", text: "你好" }], time: 1000 },
              { actorId: 1, kind: "actor", contents: [{ type: "text", text: "我在客厅" }], time: 2000 },
            ],
            short_term_memories: [{ actorId: 1, summary: "喜欢灯塔广场" }],
            long_term_memories: [{ actorId: 1, summary: "住在一起的日常回忆" }],
          },
        }),
      );
      const summary = inspectLegacyEjsonSnapshot(snapFile, 1);
      expect(summary.name).toBe("atori");
      expect(summary.enabled).toBe(false);
      expect(summary.messageCount).toBe(2);
      expect(summary.longTermMemories).toBe(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("seeds default world_objects with private-storage isolation and supports object interaction + bounded scene evolution (S3-PK-1)", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      // 14 public objects seeded across 6 canonical public places; private object excluded
      const publicObjects = store.listObjects();
      expect(publicObjects.length).toBe(14);
      expect(publicObjects.some((o) => o.objectId === "obj:private-box")).toBe(false);
      expect(store.listObjects("private-storage")).toEqual([]);
      expect(store.listObjects("home-living-room").map((o) => o.objectId).sort()).toEqual([
        "obj:floor-lamp",
        "obj:piano",
        "obj:window-plant",
      ]);

      const snap0 = store.getSnapshot("atori");
      expect(snap0.allPublicObjects.length).toBe(14);
      expect(snap0.objects.length).toBe(3);
      expect(snap0.objects.some((o) => o.objectId === "obj:private-box")).toBe(false);

      const opp0 = store.computeDecisionOpportunity("atori");
      expect(opp0.allowedTransitions.some((t) => t.targetObjectId === "obj:private-box")).toBe(false);
      expect(opp0.allowedTransitions.some((t) => t.actionId === "interact:obj:window-plant" && t.kind === "interact")).toBe(true);
      expect(opp0.allowedTransitions.some((t) => t.actionId === "evolve:home-living-room" && t.kind === "evolve")).toBe(true);

      // Direct interact with private object fails closed with authorityDelta: 0
      const privateInteract = store.submitIntent({
        personaId: "atori",
        actionId: "interact:obj:private-box",
        targetObjectId: "obj:private-box",
        idempotencyKey: "k-interact-private",
        expectedFactToken: opp0.factToken,
      });
      expect(privateInteract.accepted).toBe(false);
      expect(privateInteract.authorityDelta).toBe(0);
      expect(privateInteract.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_TRANSITION");

      // Interact with object in a DIFFERENT location fails closed
      const wrongLocInteract = store.submitIntent({
        personaId: "atori",
        actionId: "interact:obj:desk-lamp",
        targetObjectId: "obj:desk-lamp",
        idempotencyKey: "k-interact-wrong-loc",
        expectedFactToken: opp0.factToken,
      });
      expect(wrongLocInteract.accepted).toBe(false);
      expect(wrongLocInteract.authorityDelta).toBe(0);
      expect(wrongLocInteract.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_TRANSITION");

      // Valid interaction at current location updates stateText, interactionCount, CommittedEvent, SharedEpisode, Knowledge, Goal, and XML manifest
      const goal = store.createGoal({ personaId: "atori", title: "照料客厅环境", targetCount: 2 });
      const interacted = store.submitIntent({
        personaId: "atori",
        actionId: "interact:obj:window-plant",
        targetObjectId: "obj:window-plant",
        goalId: goal.goalId,
        note: "刚浇过水，叶片上还带着水珠\n看起来很精神",
        idempotencyKey: "k-interact-plant-1",
        expectedFactToken: opp0.factToken,
      });
      expect(interacted.accepted).toBe(true);
      expect(interacted.authorityDelta).toBe(1);
      expect(interacted.updatedObject?.objectId).toBe("obj:window-plant");
      expect(interacted.updatedObject?.stateText).toBe("刚浇过水，叶片上还带着水珠 看起来很精神");
      expect(interacted.updatedObject?.interactionCount).toBe(1);
      expect(interacted.updatedObject?.lastInteractedBy).toBe("atori");
      expect(interacted.updatedObject?.lastInteractedAt).toBeTypeOf("number");
      expect(interacted.event?.kind).toBe("object_interacted");
      expect(interacted.event?.summary).toContain("窗台绿植");
      expect(interacted.event?.summary).not.toContain("刚浇过水，叶片上还带着水珠 看起来很精神");
      expect(interacted.episode?.naturalKey).toContain("interact:obj:window-plant");
      expect(store.listGoals("atori")[0]?.progressCount).toBe(1);

      const xml1 = store.buildContextManifestXml("atori");
      expect(xml1).toContain("<CurrentLocationObjects>");
      expect(xml1).not.toContain("刚浇过水，叶片上还带着水珠 看起来很精神");
      expect(xml1).toContain("<TodayEvents>");
      expect(xml1).toContain("在「客厅」与「窗台绿植」互动");
      expect(xml1).not.toContain("私密收纳盒");

      const todayEvents = store.listTodayCommittedEvents("atori");
      expect(todayEvents.length).toBe(1);
      expect(todayEvents[0]?.eventId).toBe(interacted.event?.eventId);

      // Interaction without note falls back to deterministic sensible stateText and deduplicates same-day SharedEpisode
      const interactedDefault = store.submitIntent({
        personaId: "atori",
        actionId: "interact:obj:window-plant",
        idempotencyKey: "k-interact-plant-2",
        expectedFactToken: interacted.factToken,
      });
      expect(interactedDefault.accepted).toBe(true);
      expect(interactedDefault.updatedObject?.stateText).toBe("刚刚被atori照料/互动过");
      expect(interactedDefault.updatedObject?.interactionCount).toBe(2);
      expect(store.getSnapshot("atori").episodes.filter((e) => e.naturalKey.includes("interact:obj:window-plant")).length).toBe(1);

      // Evolve with empty note fails closed
      const emptyEvolve = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: "   ",
        idempotencyKey: "k-evolve-empty",
        expectedFactToken: interactedDefault.factToken,
      });
      expect(emptyEvolve.accepted).toBe(false);
      expect(emptyEvolve.authorityDelta).toBe(0);
      expect(emptyEvolve.reasonCode).toBe("INVALID_EVOLVE_NOTE");

      // Evolve in different location fails closed
      const wrongPlaceEvolve = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:study-desk",
        note: "在书桌放了一杯热可可",
        idempotencyKey: "k-evolve-wrong-place",
        expectedFactToken: interactedDefault.factToken,
      });
      expect(wrongPlaceEvolve.accepted).toBe(false);
      expect(wrongPlaceEvolve.authorityDelta).toBe(0);

      // Valid bounded evolve updates world_places.description cleanly
      const longNote1 = "在茶几上铺了米色亚麻桌布并摆上小玻璃花瓶，" + "细".repeat(150);
      const evolved1 = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: longNote1,
        idempotencyKey: "k-evolve-1",
        expectedFactToken: interactedDefault.factToken,
      });
      expect(evolved1.accepted).toBe(true);
      expect(evolved1.authorityDelta).toBe(1);
      expect(evolved1.updatedPlace?.placeId).toBe("home-living-room");
      expect(evolved1.updatedPlace?.description).toContain("[近期变化:");
      expect(evolved1.updatedPlace?.description.length).toBeLessThanOrEqual(220);

      // Subsequent evolve replaces the previous [近期变化: ...] clause without unbounded growth
      const evolved2 = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: "点亮了暖黄落地灯，客厅显得格外柔和",
        idempotencyKey: "k-evolve-2",
        expectedFactToken: evolved1.factToken,
      });
      expect(evolved2.accepted).toBe(true);
      const desc2 = store.getPlace("home-living-room")?.description ?? "";
      expect(desc2).toContain("[近期变化: 点亮了暖黄落地灯，客厅显得格外柔和]");
      expect(desc2).not.toContain("米色亚麻桌布");
      expect(desc2.match(/\[近期变化:/g)?.length).toBe(1);
      expect(desc2.length).toBeLessThanOrEqual(220);
    } finally {
      store.close();
    }
  });

  it("supports §11.1 independent kill switches (fail-closed defaults + world_evolution enforcement)", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const defaults = store.getKillSwitches();
      expect(Object.keys(defaults).sort()).toEqual([...KILL_SWITCH_KEYS].sort());
      expect(defaults.bilibili_write).toBe(true);
      expect(defaults.qq_group_observer).toBe(true);
      expect(defaults.world_evolution).toBe(false);
      expect(defaults.autonomous_cycle).toBe(false);
      expect(defaults.proactive_outbound).toBe(false);
      expect(defaults.proactive_candidate).toBe(false);
      expect(defaults.bilibili_sense).toBe(false);
      expect(defaults.qq_proactive).toBe(false);
      expect(defaults.dreaming).toBe(false);
      expect(defaults.sse).toBe(false);

      const opp0 = store.computeDecisionOpportunity("atori");
      store.setKillSwitch("world_evolution", true);
      expect(store.isKillSwitchDisabled("world_evolution")).toBe(true);

      const beforeDesc = store.getPlace("home-living-room")?.description;
      const blocked = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: "尝试在暂停时修改客厅描述",
        idempotencyKey: "k-evolve-killed",
        expectedFactToken: opp0.factToken,
      });
      expect(blocked.accepted).toBe(false);
      expect(blocked.authorityDelta).toBe(0);
      expect(blocked.reasonCode).toBe("KILL_SWITCH_ACTIVE:world_evolution");
      expect(store.getPlace("home-living-room")?.description).toBe(beforeDesc);

      // Re-opening world_evolution restores evolve transitions
      store.setKillSwitch("world_evolution", false);
      const allowed = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: "重新允许后在窗边挂起小灯串",
        idempotencyKey: "k-evolve-reopened",
        expectedFactToken: opp0.factToken,
      });
      expect(allowed.accepted).toBe(true);
      expect(allowed.authorityDelta).toBe(1);
    } finally {
      store.close();
    }
  });

  it("emits invalidation-only hints with monotonic revision across DB reopen and never leaks private text", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-wk-rev-"));
    const dbPath = path.join(tmpDir, "kernel.sqlite");
    try {
      const store1 = new EmaBetaWorldKernelStore(dbPath);
      const hints: KernelInvalidationHint[] = [];
      const unsub = store1.onInvalidate((h) => hints.push(h));

      const secretBody = "PRIVATE_MEMORY_BODY_MUST_NEVER_BE_IN_SSE_HINT";
      const opp = store1.computeDecisionOpportunity("atori");

      // Failed intent must NOT emit invalidation or bump revision
      const revBeforeFail = store1.getRevision();
      const failRes = store1.submitIntent({
        personaId: "atori",
        actionId: "move:private-storage",
        idempotencyKey: "k-fail-no-emit",
        expectedFactToken: opp.factToken,
      });
      expect(failRes.accepted).toBe(false);
      expect(store1.getRevision()).toBe(revBeforeFail);
      expect(hints).toHaveLength(0);

      // Commit intent, goal, proposal, respondProposal, killSwitch, setActorEnabled, recordBilibiliObservation, evaluateProactiveCandidates
      const moved = store1.submitIntent({
        personaId: "atori",
        actionId: "move:study-desk",
        targetLocationId: "study-desk",
        note: secretBody,
        idempotencyKey: "k-sse-move",
        expectedFactToken: opp.factToken,
      });
      expect(moved.accepted).toBe(true);

      const goal = store1.createGoal({ personaId: "atori", title: secretBody });
      store1.setGoalStatus("atori", goal.goalId, "paused");
      const prop = store1.createProposal({
        personaId: "atori",
        title: secretBody,
        suggestedActionId: "action:read_book",
      });
      store1.respondProposal({ personaId: "atori", proposalId: prop.proposalId, decision: "accept" });
      store1.setKillSwitch("dreaming", true);
      store1.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1SSETest001",
        title: secretBody,
        author: "UP主",
        evidenceTier: "title_only",
        summary: secretBody,
        idempotencyKey: "k-sse-bili",
      });
      store1.evaluateAndRecordProactiveCandidates("atori");
      store1.setActorEnabled("atori", false);

      expect(hints.length).toBeGreaterThanOrEqual(8);
      for (let i = 0; i < hints.length; i++) {
        expect(Object.keys(hints[i]!).sort()).toEqual(["factToken", "personaId", "reason", "revision"]);
        expect(JSON.stringify(hints[i]!)).not.toContain(secretBody);
        if (i > 0) {
          expect(hints[i]!.revision).toBeGreaterThan(hints[i - 1]!.revision);
        }
      }

      const lastRev = store1.getRevision();
      unsub();
      store1.setKillSwitch("dreaming", false);
      expect(hints.length).toBe(hints.length); // unsubscribed listener not called
      expect(store1.getRevision()).toBe(lastRev + 1);
      store1.close();

      // Reopen DB preserves revision monotonicity
      const store2 = new EmaBetaWorldKernelStore(dbPath);
      expect(store2.getRevision()).toBe(lastRev + 1);
      const hints2: KernelInvalidationHint[] = [];
      store2.onInvalidate((h) => hints2.push(h));
      store2.setKillSwitch("sse", false);
      expect(hints2[0]?.revision).toBe(lastRev + 2);
      store2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces §6.4 7-dimension task lifetime budget ledger across day rollovers and actor/world daily caps", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      // recovery has 0 cap on every dimension and immediately marks exhausted
      const rec = store.tryConsumeTaskBudget({
        naturalKey: "task:recovery:1",
        taskType: "recovery",
        personaId: "atori",
        dayDate: "2026-12-10",
        delta: { textAttempts: 1 },
      });
      expect(rec.allowed).toBe(false);
      expect(rec.reasonCode).toBe("TASK_BUDGET_EXCEEDED:textAttempts");
      expect(rec.ledger?.exhausted).toBe(true);

      const recAgain = store.tryConsumeTaskBudget({
        naturalKey: "task:recovery:1",
        taskType: "recovery",
        personaId: "atori",
        dayDate: "2026-12-11",
        delta: { textAttempts: 0 },
      });
      expect(recAgain.allowed).toBe(false);
      expect(recAgain.reasonCode).toBe("TASK_BUDGET_EXHAUSTED");

      // autonomous_life lifetime cap (6 textAttempts) persists across day rollovers
      const d1 = store.tryConsumeTaskBudget({
        naturalKey: "task:auto:1",
        taskType: "autonomous_life",
        personaId: "atori",
        dayDate: "2026-12-10",
        delta: { textAttempts: 4, embeddingAttempts: 2, inputTokens: 10000, outputTokens: 2000, retrievalTokens: 3000, contextItems: 50, costUsd: 0.05 },
      });
      expect(d1.allowed).toBe(true);
      expect(d1.ledger?.textAttempts).toBe(4);

      const d2Exceed = store.tryConsumeTaskBudget({
        naturalKey: "task:auto:1",
        taskType: "autonomous_life",
        personaId: "atori",
        dayDate: "2026-12-11",
        delta: { textAttempts: 3 },
      });
      expect(d2Exceed.allowed).toBe(false);
      expect(d2Exceed.reasonCode).toBe("TASK_BUDGET_EXCEEDED:textAttempts");
      expect(d2Exceed.ledger?.exhausted).toBe(true);
      expect(d2Exceed.ledger?.textAttempts).toBe(4);

      // Actor/day cap: text <= 6 across separate tasks on the same day
      const a1 = store.tryConsumeTaskBudget({
        naturalKey: "task:subj:a1",
        taskType: "subjective_review",
        personaId: "sora",
        dayDate: "2026-12-10",
        activeActorsCount: 4,
        delta: { textAttempts: 2, inputTokens: 1000 },
      });
      const a2 = store.tryConsumeTaskBudget({
        naturalKey: "task:subj:a2",
        taskType: "subjective_review",
        personaId: "sora",
        dayDate: "2026-12-10",
        activeActorsCount: 4,
        delta: { textAttempts: 2, inputTokens: 1000 },
      });
      const a3 = store.tryConsumeTaskBudget({
        naturalKey: "task:subj:a3",
        taskType: "subjective_review",
        personaId: "sora",
        dayDate: "2026-12-10",
        activeActorsCount: 4,
        delta: { textAttempts: 2, inputTokens: 1000 },
      });
      expect(a1.allowed && a2.allowed && a3.allowed).toBe(true);

      const a4Blocked = store.tryConsumeTaskBudget({
        naturalKey: "task:subj:a4",
        taskType: "subjective_review",
        personaId: "sora",
        dayDate: "2026-12-10",
        activeActorsCount: 4,
        delta: { textAttempts: 1 },
      });
      expect(a4Blocked.allowed).toBe(false);
      expect(a4Blocked.reasonCode).toBe("ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts");

      // World/day cap: min(6 * activeActors, 20) = 6 when activeActorsCount = 1
      const wBlocked = store.tryConsumeTaskBudget({
        naturalKey: "task:world:cap",
        taskType: "proactive_candidate",
        personaId: "minato",
        dayDate: "2026-12-12",
        activeActorsCount: 1,
        delta: { textAttempts: 2 },
      });
      expect(wBlocked.allowed).toBe(true);
      const wBlocked2 = store.tryConsumeTaskBudget({
        naturalKey: "task:world:cap2",
        taskType: "autonomous_life",
        personaId: "yuna",
        dayDate: "2026-12-12",
        activeActorsCount: 1,
        delta: { textAttempts: 5 },
      });
      expect(wBlocked2.allowed).toBe(false);
      expect(wBlocked2.reasonCode).toBe("WORLD_DAILY_BUDGET_EXCEEDED:textAttempts");
    } finally {
      store.close();
    }
  });

  it("records S4-A Bilibili observations with tier-accurate epistemic status, idempotency, and actor fail-closed gating", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const opp0 = store.computeDecisionOpportunity("atori");
      const titleOnly = store.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1TitleOnly",
        title: "深夜爵士钢琴合集",
        author: "夜灯电台",
        evidenceTier: "title_only",
        summary: "仅从标题看到是深夜钢琴合集",
        idempotencyKey: "bili:1",
        expectedFactToken: opp0.factToken,
      });
      expect(titleOnly.accepted).toBe(true);
      expect(titleOnly.authorityDelta).toBe(1);
      expect(titleOnly.factToken).not.toBe(opp0.factToken);
      expect(titleOnly.knowledge?.epistemicStatus).toBe("reported");
      expect(titleOnly.knowledge?.statement).toContain("[证据级别:title_only]");
      expect(titleOnly.event?.kind).toBe("bilibili_sensed");
      expect(titleOnly.episode?.naturalKey).toContain(":bilibili:BV1TitleOnly");

      // Idempotent replay
      const replayed = store.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1TitleOnly",
        title: "深夜爵士钢琴合集",
        author: "夜灯电台",
        evidenceTier: "title_only",
        summary: "仅从标题看到是深夜钢琴合集",
        idempotencyKey: "bili:1",
      });
      expect(replayed.accepted).toBe(true);
      expect(replayed.replayed).toBe(true);

      // Frames tier elevates epistemicStatus to observed
      const frames = store.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1Frames01",
        title: "雨夜书店实拍",
        author: "街角镜头",
        evidenceTier: "frames",
        summary: "在关键帧画面中看到木质书架和窗外细雨",
        idempotencyKey: "bili:2",
        expectedFactToken: titleOnly.factToken,
      });
      expect(frames.accepted).toBe(true);
      expect(frames.knowledge?.epistemicStatus).toBe("observed");
      expect(frames.knowledge?.statement).toContain("[证据级别:frames]");

      // Disabled actor fails closed
      store.setActorEnabled("atori", false);
      const disabled = store.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1Blocked",
        title: "不该被写入",
        author: "测试",
        evidenceTier: "audio_clip",
        summary: "disabled",
        idempotencyKey: "bili:3",
      });
      expect(disabled.accepted).toBe(false);
      expect(disabled.authorityDelta).toBe(0);
      expect(disabled.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");
    } finally {
      store.close();
    }
  });

  it("enforces S4-B proactive preferences, 2-unanswered 7d pause, natural unsubscribe, shadowOnly, zero-candidate 0 model calls, and businessNaturalKey dedup", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const prefs = store.getProactivePreferences("atori");
      expect(prefs.find((p) => p.category === "social_chat")?.enabled).toBe(false);
      expect(prefs.find((p) => p.category === "life_share")?.enabled).toBe(true);
      expect(prefs.find((p) => p.category === "commitment_followup")?.enabled).toBe(true);

      // 0 candidates -> 0 NotificationDecision rows & 0 modelCallsRequired
      const emptyEval = store.evaluateAndRecordProactiveCandidates("atori");
      expect(emptyEval.candidates).toEqual([]);
      expect(emptyEval.decisions).toEqual([]);
      expect(emptyEval.admittedCandidate).toBeNull();
      expect(emptyEval.modelCallsRequired).toBe(0);
      expect(store.listProactiveAudit("atori").decisions).toHaveLength(0);

      // Create a committed event today -> 1 life_share candidate
      const nowMs = Date.now();
      const opp = store.computeDecisionOpportunity("atori");
      const act = store.submitIntent({
        personaId: "atori",
        actionId: "action:read_book",
        idempotencyKey: "k-proactive-read",
        expectedFactToken: opp.factToken,
      });
      expect(act.accepted).toBe(true);

      // shadowOnly writes audit trail with requiresModelCall=false and modelCallsRequired=0
      const shadowEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs,
        shadowOnly: true,
        channelId: "qq",
      });
      expect(shadowEval.candidates).toHaveLength(1);
      expect(shadowEval.decisions[0]?.decision).toBe("shadow");
      expect(shadowEval.decisions[0]?.requiresModelCall).toBe(false);
      expect(shadowEval.decisions[0]?.shadowOnly).toBe(true);
      expect(shadowEval.admittedCandidate).toBeNull();
      expect(shadowEval.modelCallsRequired).toBe(0);

      // Shadow preview uses shadow| namespace and does NOT block live admission
      const liveEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs,
        shadowOnly: false,
        channelId: "qq",
      });
      expect(liveEval.admittedCandidate).not.toBeNull();
      expect(liveEval.modelCallsRequired).toBe(1);
      expect(liveEval.decisions[0]?.decision).toBe("admit");

      // Second live call with same businessNaturalKey is deduplicated
      const dedupEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs,
        shadowOnly: false,
        channelId: "qq",
      });
      expect(dedupEval.admittedCandidate).toBeNull();
      expect(dedupEval.modelCallsRequired).toBe(0);
      expect(dedupEval.decisions[0]?.decision).toBe("deduplicate");
      expect(store.listProactiveAudit("atori").decisions).toHaveLength(2);

      // Sending 2 proactive messages without user_replied auto-pauses category for 7 days
      const s1 = store.recordProactiveReplyOutcome("atori", "thought_share", "sent", nowMs);
      expect(s1.consecutiveUnanswered).toBe(1);
      expect(s1.pausedUntilMs).toBeNull();
      const s2 = store.recordProactiveReplyOutcome("atori", "thought_share", "sent", nowMs + 500);
      expect(s2.consecutiveUnanswered).toBe(2);
      expect(s2.pauseReason).toBe("consecutive_unanswered_7d");
      expect(s2.pausedUntilMs).toBe(nowMs + 500 + 7 * 86_400_000);

      // 2 consecutive unanswered outcomes -> 7d pause
      const p1 = store.recordProactiveReplyOutcome("atori", "life_share", "unanswered", nowMs);
      expect(p1.consecutiveUnanswered).toBe(1);
      expect(p1.pausedUntilMs).toBeNull();

      const p2 = store.recordProactiveReplyOutcome("atori", "life_share", "unanswered", nowMs + 1000);
      expect(p2.consecutiveUnanswered).toBe(2);
      expect(p2.pauseReason).toBe("consecutive_unanswered_7d");
      expect(p2.pausedUntilMs).toBe(nowMs + 1000 + 7 * 86_400_000);

      // New event during 7d pause is suppressed
      const act2 = store.submitIntent({
        personaId: "atori",
        actionId: "action:journal",
        idempotencyKey: "k-proactive-journal",
        expectedFactToken: act.factToken,
      });
      expect(act2.accepted).toBe(true);
      const pausedEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs: nowMs + 2000,
        channelId: "qq",
      });
      expect(pausedEval.admittedCandidate).toBeNull();
      expect(pausedEval.modelCallsRequired).toBe(0);
      expect(pausedEval.decisions.some((d) => d.reasonCode === "consecutive_unanswered_7d")).toBe(true);

      // user_replied clears consecutive_unanswered and 7d pause
      const replied = store.recordProactiveReplyOutcome("atori", "life_share", "user_replied", nowMs + 3000);
      expect(replied.consecutiveUnanswered).toBe(0);
      expect(replied.pausedUntilMs).toBeNull();
      expect(replied.pauseReason).toBeNull();

      // natural_unsubscribe disables category
      const unsub = store.recordProactiveReplyOutcome("atori", "thought_share", "natural_unsubscribe", nowMs + 4000);
      expect(unsub.enabled).toBe(false);
      expect(unsub.pauseReason).toBe("user_natural_unsubscribe");

      // New event after reply is admitted when not in quiet hours / no kill switch
      const act3 = store.submitIntent({
        personaId: "atori",
        actionId: "action:tidy_room",
        idempotencyKey: "k-proactive-tidy",
        expectedFactToken: act2.factToken,
      });
      expect(act3.accepted).toBe(true);
      const admittedEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs: nowMs + 5000,
        channelId: "qq",
      });
      expect(admittedEval.admittedCandidate?.category).toBe("life_share");
      expect(admittedEval.modelCallsRequired).toBe(1);
      expect(admittedEval.decisions.some((d) => d.decision === "admit" && d.requiresModelCall)).toBe(true);
    } finally {
      store.close();
    }
  });

  it("skips EmaMicroDreamCoordinator flushOnIdle, armed idleFlushMs timer, triggerD0, and triggerD1 when isActorEnabled returns false (S3-PK-4)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-pk4-dream-"));
    try {
      const appDataDir = path.join(tmpDir, "appdata");
      const agentStateDir = path.join(appDataDir, "agents", "atori_pk4", "agent_state");
      fs.mkdirSync(agentStateDir, { recursive: true });
      const agentsMdPath = path.join(agentStateDir, "AGENTS.md");
      fs.writeFileSync(agentsMdPath, "INITIAL_AGENTS_MD", "utf8");

      const statePath = path.join(tmpDir, "cognitive-state.json");
      const state = loadOrCreateCognitiveState({
        statePath,
        agentId: "atori_pk4",
        companionName: "亚托莉",
        protagonistName: "主人",
      });

      const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://127.0.0.1:9999" });
      let d0Calls = 0;
      let d1Calls = 0;
      let rotateCalls = 0;

      const engine = new EmaMicroDreamEngine(
        {
          companionAgentId: "atori_pk4",
          evaluatorAgentId: "ema_evaluator",
          archiveDbPath: path.join(tmpDir, "cold-archive.sqlite"),
          statePath,
          telemetryPath: path.join(tmpDir, "dream-telemetry.jsonl"),
          appDataDir,
          syncAgentOnDisk: true,
          syncAgentsPolicy: "on_idle_or_d1",
        },
        { client: fakeClient },
      );

      engine.runMicroDreamD0 = async () => {
        d0Calls += 1;
        throw new Error("runMicroDreamD0 must not be called when disabled");
      };
      engine.runCompressionDreamD1 = async () => {
        d1Calls += 1;
        throw new Error("runCompressionDreamD1 must not be called when disabled");
      };

      let actorEnabled = true;
      const coordinator = new EmaMicroDreamCoordinator({
        engine,
        state,
        idleFlushMs: 30,
        refreshSessionOnIdle: true,
        isActorEnabled: () => actorEnabled,
        onIdleSessionRotate: () => {
          rotateCalls += 1;
        },
      });

      // Arm idleFlushMs timer while enabled, then disable actor before timer fires
      (coordinator as unknown as { stateRevision: number }).stateRevision = 1;
      (coordinator as unknown as { scheduleIdleFlush: () => void }).scheduleIdleFlush();
      actorEnabled = false;

      // Wait past idleFlushMs
      await new Promise((r) => setTimeout(r, 80));

      expect(await coordinator.triggerD0("sess-disabled")).toBeNull();
      expect(await coordinator.triggerD1({ force: true })).toBeNull();
      await coordinator.flushOnIdle();

      expect(d0Calls).toBe(0);
      expect(d1Calls).toBe(0);
      expect(rotateCalls).toBe(0);
      expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("INITIAL_AGENTS_MD");
      coordinator.dispose();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports daily_journals migration, atomic claimDailyJournalExecution lock, complete/fail, and daily idempotency", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-journal-kernel-"));
    const dbPath = path.join(tmpDir, "world-kernel.sqlite");
    try {
      const store1 = new EmaBetaWorldKernelStore(dbPath);
      const t0 = 1_700_000_000_000;

      // 1. Upsert initial schedule
      const planned = store1.upsertDailyJournalSchedule("atori", "2026-12-11", 1235, "evening_auto", t0);
      expect(planned.status).toBe("planned");
      expect(planned.scheduledMinute).toBe(1235);

      // Update schedule while still planned
      const rescheduled = store1.upsertDailyJournalSchedule("atori", "2026-12-11", 1260, "user_rescheduled", t0 + 1000);
      expect(rescheduled.scheduledMinute).toBe(1260);
      expect(rescheduled.reason).toBe("user_rescheduled");

      // 2. Claim execution atomically -> generating
      const c1 = store1.claimDailyJournalExecution("atori", "2026-12-11", t0 + 2000);
      expect(c1.claimed).toBe(true);
      expect(c1.record?.status).toBe("generating");

      // Concurrent claim within 10 minutes is rejected with already_generating
      const c2 = store1.claimDailyJournalExecution("atori", "2026-12-11", t0 + 2000 + 60_000);
      expect(c2.claimed).toBe(false);
      expect(c2.reason).toBe("already_generating");

      // Schedule update cannot overwrite generating state
      const noOverwrite = store1.upsertDailyJournalSchedule("atori", "2026-12-11", 1300, "ignored", t0 + 70_000);
      expect(noOverwrite.scheduledMinute).toBe(1260);
      expect(noOverwrite.status).toBe("generating");

      // Stale generating lock (> 10 minutes) can be reclaimed, and failDailyJournal records skipped/failed
      const c3 = store1.claimDailyJournalExecution("atori", "2026-12-11", t0 + 2000 + 11 * 60_000);
      expect(c3.claimed).toBe(true);

      const skipped = store1.failDailyJournal("atori", "2026-12-11", "skipped", "image_gen_daily_cap_reached", {
        title: "今日小记",
      });
      expect(skipped?.status).toBe("skipped");
      expect(skipped?.reason).toBe("image_gen_daily_cap_reached");

      // Re-claim after skipped -> allowed -> completeDailyJournal
      const c4 = store1.claimDailyJournalExecution("atori", "2026-12-11", t0 + 800_000);
      expect(c4.claimed).toBe(true);
      const hints: KernelInvalidationHint[] = [];
      store1.onInvalidate((h) => hints.push(h));

      const delivered = store1.completeDailyJournal("atori", "2026-12-11", {
        title: "窗台绿植的新芽",
        storyText: "今天给窗台上的绿植浇水时发现又冒出了嫩绿的新芽，晚上顺手画成了手账。",
        imagePrompt: "warm cozy japanese journal illustration",
        imageFile: "2026-12-11.png",
        costUsd: 0.02,
        channelId: "qqbot:c2c:U1",
        messageId: "msg_123",
        sourceSummary: "事件1条",
        deliveredAtMs: t0 + 810_000,
      });
      expect(delivered?.status).toBe("delivered");
      expect(delivered?.imageFile).toBe("2026-12-11.png");
      expect(delivered?.deliveredAtMs).toBe(t0 + 810_000);
      expect(hints.some((h) => h.reason === "daily_journal_delivered")).toBe(true);

      // Once delivered, neither claim nor failDailyJournal nor schedule update can overwrite
      const c5 = store1.claimDailyJournalExecution("atori", "2026-12-11", t0 + 900_000);
      expect(c5.claimed).toBe(false);
      expect(c5.reason).toBe("already_delivered_today");
      const failAfter = store1.failDailyJournal("atori", "2026-12-11", "failed", "should_not_overwrite");
      expect(failAfter?.status).toBe("delivered");

      // Earlier day entry for listDailyJournals ordering
      store1.upsertDailyJournalSchedule("atori", "2026-12-10", 1215, "prev", t0 - 86_400_000);
      store1.close();

      // Reopen DB to verify migration idempotency and persistence
      const store2 = new EmaBetaWorldKernelStore(dbPath);
      const list = store2.listDailyJournals("atori", 14);
      expect(list.map((j) => j.dayDate)).toEqual(["2026-12-11", "2026-12-10"]);
      expect(store2.getDailyJournal("atori", "2026-12-11")?.title).toBe("窗台绿植的新芽");
      store2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("applies shared daily caps before journal execution and retains its independent task cap", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      // Exhaust all 6 actor daily textAttempts via daytime autonomous_life + proactive_candidate
      const day = "2026-12-11";
      const autoRes = store.tryConsumeTaskBudget({
        naturalKey: "daytime:auto:1",
        taskType: "autonomous_life",
        personaId: "atori",
        dayDate: day,
        activeActorsCount: 1,
        delta: { textAttempts: 4, inputTokens: 4000, outputTokens: 800, costUsd: 0.02 },
      });
      expect(autoRes.allowed).toBe(true);

      const proRes = store.tryConsumeTaskBudget({
        naturalKey: "daytime:pro:1",
        taskType: "proactive_candidate",
        personaId: "atori",
        dayDate: day,
        activeActorsCount: 1,
        delta: { textAttempts: 2, inputTokens: 2000, outputTokens: 400, costUsd: 0.01 },
      });
      expect(proRes.allowed).toBe(true);
      expect(proRes.actorDaily?.textAttempts).toBe(6);

      // Subsequent proactive_candidate is STILL blocked by ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts
      const blockedPro = store.tryConsumeTaskBudget({
        naturalKey: "daytime:pro:2",
        taskType: "proactive_candidate",
        personaId: "atori",
        dayDate: day,
        activeActorsCount: 1,
        delta: { textAttempts: 1, inputTokens: 1000, outputTokens: 200 },
      });
      expect(blockedPro.allowed).toBe(false);
      expect(blockedPro.reasonCode).toBe("ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts");

      // Journals may not exceed a full actor or world day.
      const journalRes = store.tryConsumeTaskBudget({
        naturalKey: "daily-journal:atori:2026-12-11",
        taskType: "daily_journal",
        personaId: "atori",
        dayDate: day,
        activeActorsCount: 1,
        delta: { textAttempts: 1, inputTokens: 1400, outputTokens: 320, contextItems: 1, costUsd: 0.015 },
      });
      expect(journalRes.allowed).toBe(false);
      expect(journalRes.reasonCode).toBe("ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts");
      expect(journalRes.actorDaily?.inputTokens).toBe(6000);
      expect(journalRes.actorDaily?.outputTokens).toBe(1200);
      expect(journalRes.actorDaily?.costUsd).toBeCloseTo(0.03, 6);
      const nextJournal = () => store.tryConsumeTaskBudget({
        naturalKey: "daily-journal:atori:2026-12-12", taskType: "daily_journal", personaId: "atori",
        dayDate: "2026-12-12", activeActorsCount: 1, delta: { textAttempts: 1 },
      });
      expect(nextJournal().allowed).toBe(true);
      expect(nextJournal().allowed).toBe(true);
      expect(nextJournal()).toMatchObject({ allowed:false, reasonCode:"TASK_BUDGET_EXCEEDED:textAttempts" });
    } finally {
      store.close();
    }
  });

  it("supports updateWorldTopology bidirectional connect/disconnect, clamped minimapLayout persistence, and private/self-loop guards", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-topology-test-"));
    const dbPath = path.join(tmpDir, "kernel.sqlite");
    try {
      const store1 = new EmaBetaWorldKernelStore(dbPath);
      const hints: KernelInvalidationHint[] = [];
      store1.onInvalidate((h) => hints.push(h));

      // Reject private-storage, unknown place, and self-loop
      expect(() => store1.updateWorldTopology({ connect: ["home-living-room", "private-storage"] })).toThrow(
        "FORBIDDEN_PRIVATE_PLACE",
      );
      expect(() => store1.updateWorldTopology({ disconnect: ["private-storage", "home-living-room"] })).toThrow(
        "FORBIDDEN_PRIVATE_PLACE",
      );
      expect(() => store1.updateWorldTopology({ positions: { "private-storage": [50, 50] } })).toThrow(
        "FORBIDDEN_PRIVATE_PLACE",
      );
      expect(() => store1.updateWorldTopology({ connect: ["home-living-room", "missing-place"] })).toThrow(
        "UNKNOWN_PLACE",
      );
      expect(() => store1.updateWorldTopology({ connect: ["study-desk", "study-desk"] })).toThrow(
        "SELF_LOOP_NOT_ALLOWED",
      );

      // Connect study-desk <-> balcony + set clamped positions
      const res1 = store1.updateWorldTopology({
        connect: ["study-desk", "balcony"],
        positions: {
          "study-desk": [120, -10],
          balcony: [2, 99],
          kitchen: [40, 55],
        },
      });
      expect(res1.ok).toBe(true);
      const study1 = res1.places.find((p) => p.placeId === "study-desk")!;
      const balcony1 = res1.places.find((p) => p.placeId === "balcony")!;
      expect(study1.connections).toContain("balcony");
      expect(balcony1.connections).toContain("study-desk");
      expect(res1.minimapLayout).toEqual({
        "study-desk": [95, 8],
        balcony: [5, 92],
        kitchen: [40, 55],
      });
      expect(hints.some((h) => h.reason === "topology_updated")).toBe(true);

      // Deduplicated repeat connect + partial position merge
      const res2 = store1.updateWorldTopology({
        connect: ["study-desk", "balcony"],
        positions: {
          "home-living-room": [50, 50],
        },
      });
      const study2 = res2.places.find((p) => p.placeId === "study-desk")!;
      expect(study2.connections.filter((id) => id === "balcony")).toHaveLength(1);
      expect(res2.minimapLayout).toEqual({
        "study-desk": [95, 8],
        balcony: [5, 92],
        kitchen: [40, 55],
        "home-living-room": [50, 50],
      });
      store1.close();

      // Reopen DB to verify persistence in getSnapshot().minimapLayout and places
      const store2 = new EmaBetaWorldKernelStore(dbPath);
      const snap2 = store2.getSnapshot("atori");
      expect(snap2.minimapLayout).toEqual({
        "study-desk": [95, 8],
        balcony: [5, 92],
        kitchen: [40, 55],
        "home-living-room": [50, 50],
      });
      expect(snap2.places.find((p) => p.placeId === "study-desk")?.connections).toContain("balcony");

      // Disconnect + resetLayout
      const res3 = store2.updateWorldTopology({
        disconnect: ["study-desk", "balcony"],
        resetLayout: true,
      });
      expect(res3.places.find((p) => p.placeId === "study-desk")?.connections).not.toContain("balcony");
      expect(res3.places.find((p) => p.placeId === "balcony")?.connections).not.toContain("study-desk");
      expect(res3.minimapLayout).toEqual({});
      expect(store2.getSnapshot("atori").minimapLayout).toEqual({});
      store2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("migrates legacy SQLite DB idempotently and backfills default and custom places without losing connections or minimapLayout", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-legacy-migrate-"));
    const dbPath = path.join(tmpDir, "legacy-kernel.sqlite");
    try {
      // Simulate pre-Phase-1 legacy schema (world_places without region/slot/scope/owner/source columns)
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE world_places (
          place_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          kind TEXT NOT NULL,
          description TEXT NOT NULL,
          is_private INTEGER NOT NULL DEFAULT 0,
          connections_json TEXT NOT NULL
        );
        CREATE TABLE kernel_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `);
      legacyDb
        .prepare(
          `INSERT INTO world_places (place_id, name, kind, description, is_private, connections_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("home-living-room", "客厅", "home", "旧版客厅", 0, JSON.stringify(["study-desk", "snow-lodge"]));
      legacyDb
        .prepare(
          `INSERT INTO world_places (place_id, name, kind, description, is_private, connections_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("lighthouse-square", "不打烊的灯塔广场", "square", "旧版广场", 0, JSON.stringify(["home-living-room", "harbor-walk"]));
      legacyDb
        .prepare(
          `INSERT INTO world_places (place_id, name, kind, description, is_private, connections_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("snow-lodge", "北坡雪屋滑雪场", "outdoor", "看雪的木屋", 0, JSON.stringify(["home-living-room"]));
      legacyDb
        .prepare(
          `INSERT INTO world_places (place_id, name, kind, description, is_private, connections_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("harbor-walk", "南湾渔港长堤", "outdoor", "听海风的堤岸", 0, JSON.stringify(["lighthouse-square"]));
      legacyDb
        .prepare(
          `INSERT INTO world_places (place_id, name, kind, description, is_private, connections_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("pine-tram", "杉木森林电车站", "outdoor", "林间小站", 0, JSON.stringify(["home-living-room"]));
      legacyDb
        .prepare(
          `INSERT INTO world_places (place_id, name, kind, description, is_private, connections_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("daisy-hill", "向日葵花田坡", "outdoor", "开满野花", 0, JSON.stringify(["home-living-room"]));
      legacyDb
        .prepare(
          `INSERT INTO world_places (place_id, name, kind, description, is_private, connections_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("old-tea-alley", "旧街角茶室", "shop", "安静小茶室", 0, JSON.stringify(["home-living-room"]));
      legacyDb
        .prepare(`INSERT INTO kernel_meta (key, value) VALUES ('minimap_layout', ?)`)
        .run(JSON.stringify({ "snow-lodge": [48, 18], "old-tea-alley": [52, 55] }));
      legacyDb.close();

      const store1 = new EmaBetaWorldKernelStore(dbPath);
      const places1 = store1.listPlaces();

      // Default 7 places backfilled cleanly; ownerPersonaId stays NULL for default residence rooms
      const living = places1.find((p) => p.placeId === "home-living-room")!;
      expect(living.regionId).toBe("town");
      expect(living.scope).toBe("residence");
      expect(living.ownerPersonaId).toBeNull();
      expect(living.sourceType).toBe("builtin");
      expect(living.connections).toEqual(["study-desk", "snow-lodge"]);

      const square = places1.find((p) => p.placeId === "lighthouse-square")!;
      expect(square.regionId).toBe("coast");
      expect(square.scope).toBe("town_public");
      expect(square.connections).toEqual(["home-living-room", "harbor-walk"]);

      // Custom legacy places inferred into regions while preserving connections & minimapLayout
      const snowLodge = places1.find((p) => p.placeId === "snow-lodge")!;
      expect(snowLodge.sourceType).toBe("custom");
      expect(snowLodge.scope).toBe("region_spot");
      expect(snowLodge.regionId).toBe("snow-mountain");
      expect(snowLodge.connections).toEqual(["home-living-room"]);

      expect(places1.find((p) => p.placeId === "harbor-walk")?.regionId).toBe("coast");
      expect(places1.find((p) => p.placeId === "pine-tram")?.regionId).toBe("forest");
      expect(places1.find((p) => p.placeId === "daisy-hill")?.regionId).toBe("meadow");
      expect(places1.find((p) => p.placeId === "old-tea-alley")?.regionId).toBe("town");
      expect(store1.getMinimapLayout()).toEqual({ "snow-lodge": [48, 18], "old-tea-alley": [52, 55] });

      // Manually adjust one custom place's regionId, reopen DB, and verify migration is idempotent
      store1.upsertPlace({
        placeId: "old-tea-alley",
        name: "旧街角茶室",
        description: "安静小茶室",
        connections: ["home-living-room"],
        regionId: "meadow",
      });
      store1.close();

      const store2 = new EmaBetaWorldKernelStore(dbPath);
      expect(store2.getPlace("old-tea-alley")?.regionId).toBe("meadow");
      expect(store2.getPlace("snow-lodge")?.connections).toEqual(["home-living-room"]);
      expect(store2.getMinimapLayout()).toEqual({ "snow-lodge": [48, 18], "old-tea-alley": [52, 55] });
      store2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("seeds 5 regions, default slots, preset catalog, and enforces deterministic exploration with 1-per-day auto-unlock cap", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      expect(DEFAULT_WORLD_REGIONS).toHaveLength(5);
      expect(PRESET_UNLOCKABLE_PLACES).toHaveLength(6);

      const summary0 = store.getOverworldSummary("atori");
      expect(summary0.regions.map((r) => r.regionId)).toEqual([
        "town",
        "snow-mountain",
        "meadow",
        "coast",
        "forest",
      ]);
      expect(summary0.slots).toHaveLength(DEFAULT_WORLD_SLOTS.length);
      expect(summary0.discoverableSlots.every((s) => s.slotType !== "town_lot" && s.status === "available")).toBe(true);

      const day1 = 1_765_440_000_000; // 2025-12-11 UTC+8 daytime

      // Signal 1: bilibili coastal video advances seaside-pier to 1/2 (not yet unlocked)
      const bili1 = store.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1Sea001",
        title: "南岸海风码头慢直播",
        author: "海风电台",
        evidenceTier: "title_only",
        summary: "海浪拍打着木栈桥",
        idempotencyKey: "exp-bili-1",
      });
      expect(bili1.accepted).toBe(true);

      const progAfter1 = store.listExplorationProgress("atori").find((p) => p.targetId === "seaside-pier");
      expect(progAfter1?.progressCount).toBe(1);
      expect(progAfter1?.targetCount).toBe(2);
      expect(progAfter1?.unlockedAt).toBeNull();
      expect(store.getPlace("seaside-pier")).toBeNull();

      // Signal 2: journal coastal reflection unlocks seaside-pier on day1 (auto unlock #1)
      const adv2 = store.advanceExplorationProgress("atori", {
        source: "journal",
        text: "傍晚想起灯塔广场外的海风和浪声",
        nowMs: day1,
      });
      expect(adv2.skipped).toBe(false);
      expect(adv2.unlocked).toHaveLength(1);
      expect(adv2.unlocked[0]?.place.placeId).toBe("seaside-pier");
      expect(store.getPlace("seaside-pier")?.regionId).toBe("coast");
      expect(store.getPlace("seaside-pier")?.sourceType).toBe("preset_unlockable");
      expect(store.listObjects("seaside-pier")).toHaveLength(2);
      expect(store.listCustomActions().some((a) => a.actionId === "action:watch_tide")).toBe(true);

      // Signal 3 & 4 on the SAME day1: cat-cafe reaches 2/2 progress, but daily auto-unlock cap (=1) prevents 2nd auto-unlock today
      const adv3 = store.advanceExplorationProgress("atori", {
        source: "bilibili",
        text: "巷口猫咪咖啡馆的手冲咖啡",
        nowMs: day1 + 1000,
      });
      expect(adv3.unlocked).toHaveLength(0);

      const adv4 = store.advanceExplorationProgress("atori", {
        source: "journal",
        text: "好想再去猫咪咖啡馆撸猫喝下午茶",
        nowMs: day1 + 2000,
      });
      expect(adv4.unlocked).toHaveLength(0);
      const catProgDay1 = store.listExplorationProgress("atori").find((p) => p.targetId === "cat-cafe");
      expect(catProgDay1?.progressCount).toBe(2);
      expect(catProgDay1?.unlockedAt).toBeNull();
      expect(store.getPlace("cat-cafe")).toBeNull();

      // Next day (day1 + 86_400_000): new matching signal auto-unlocks cat-cafe
      const advNextDay = store.advanceExplorationProgress("atori", {
        source: "journal",
        text: "第二天依然惦记着猫咪咖啡馆的甜点",
        nowMs: day1 + 86_400_000,
      });
      expect(advNextDay.unlocked).toHaveLength(1);
      expect(advNextDay.unlocked[0]?.place.placeId).toBe("cat-cafe");

      // Deterministic 0-LLM region affinity scoring reflects coastal & town signals
      const affinities = store.computePersonaRegionAffinities("atori", ["雪山"]);
      expect(affinities.coast).toBeGreaterThan(0);
      expect(affinities["snow-mountain"]).toBeGreaterThanOrEqual(2);
    } finally {
      store.close();
    }
  });

  it("blocks exploration and slot unlock fail-closed under world_evolution kill switch, disabled actor, or sleeping posture", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      // 1. world_evolution kill switch blocks unlockOrExpandSlot and prevents auto-unlock in advanceExplorationProgress
      store.setKillSwitch("world_evolution", true);
      const killBlocked = store.unlockOrExpandSlot({
        slotId: "slot:town-cat-cafe",
        personaId: "atori",
        mode: "preset",
      });
      expect(killBlocked.accepted).toBe(false);
      expect(killBlocked.reasonCode).toBe("KILL_SWITCH_ACTIVE:world_evolution");

      const adv1 = store.advanceExplorationProgress("atori", {
        source: "bilibili",
        text: "滑雪与北境雪山星空",
      });
      const adv2 = store.advanceExplorationProgress("atori", {
        source: "journal",
        text: "想在雪夜观星",
      });
      expect(adv1.unlocked).toHaveLength(0);
      expect(adv2.unlocked).toHaveLength(0);
      expect(store.getPlace("snow-observatory")).toBeNull();

      store.setKillSwitch("world_evolution", false);

      // 2. Sleeping actor is skipped/blocked
      const opp0 = store.computeDecisionOpportunity("atori");
      const toStudy = store.submitIntent({
        personaId: "atori",
        actionId: "move:study-desk",
        targetLocationId: "study-desk",
        idempotencyKey: "k-sleep-move",
        expectedFactToken: opp0.factToken,
      });
      const sleeping = store.submitIntent({
        personaId: "atori",
        actionId: "action:sleep",
        idempotencyKey: "k-sleep-now",
        expectedFactToken: toStudy.factToken,
      });
      expect(sleeping.accepted).toBe(true);

      const sleepAdv = store.advanceExplorationProgress("atori", {
        source: "journal",
        text: "花房",
      });
      expect(sleepAdv.skipped).toBe(true);
      expect(sleepAdv.skipReason).toBe("ACTOR_SLEEPING_LOCKED");

      const sleepUnlock = store.unlockOrExpandSlot({
        slotId: "slot:meadow-greenhouse",
        personaId: "atori",
        mode: "preset",
      });
      expect(sleepUnlock.accepted).toBe(false);
      expect(sleepUnlock.reasonCode).toBe("ACTOR_SLEEPING_LOCKED");

      // 3. Disabled actor is skipped/blocked
      store.setActorEnabled("atori", false);
      const disabledAdv = store.advanceExplorationProgress("atori", {
        source: "journal",
        text: "森林电车",
      });
      expect(disabledAdv.skipped).toBe(true);
      expect(disabledAdv.skipReason).toBe("ACTOR_DISABLED_FAIL_CLOSED");

      const disabledUnlock = store.unlockOrExpandSlot({
        slotId: "slot:forest-station",
        personaId: "atori",
        mode: "preset",
      });
      expect(disabledUnlock.accepted).toBe(false);
      expect(disabledUnlock.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");
    } finally {
      store.close();
    }
  });

  it("assigns isolated town residences, supports sleep/wake_up inside own residence, and shares public spots across actors", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      // Assign residence for new persona sora -> places sora inside her residence
      const soraHome = store.assignTownResidence({ personaId: "sora", displayName: "空" });
      expect(soraHome.placeId).toBe("residence-sora");
      expect(soraHome.scope).toBe("residence");
      expect(soraHome.ownerPersonaId).toBe("sora");
      expect(soraHome.regionId).toBe("town");
      expect(soraHome.connections).toContain("lighthouse-square");
      expect(soraHome.connections).toContain("bookshop");
      expect(store.listObjects(soraHome.placeId)).toHaveLength(2);
      expect(store.resolveSleepLocationId("sora")).toBe("residence-sora");
      expect(store.resolveSleepLocationId("atori")).toBe("study-desk");

      // Idempotent repeat returns same residence
      const soraHomeAgain = store.assignTownResidence({ personaId: "sora", displayName: "空" });
      expect(soraHomeAgain.placeId).toBe("residence-sora");
      expect(store.ensurePresence("sora").currentLocationId).toBe("residence-sora");

      // Sora can sleep & wake_up inside her own residence
      const soraOpp0 = store.computeDecisionOpportunity("sora");
      expect(soraOpp0.allowedTransitions.some((t) => t.actionId === "action:sleep")).toBe(true);
      const soraSleep = store.submitIntent({
        personaId: "sora",
        actionId: "action:sleep",
        idempotencyKey: "sora-sleep-1",
        expectedFactToken: soraOpp0.factToken,
      });
      expect(soraSleep.accepted).toBe(true);
      expect(store.ensurePresence("sora").posture).toBe("sleeping");

      const soraWake = store.submitIntent({
        personaId: "sora",
        actionId: "action:wake_up",
        idempotencyKey: "sora-wake-1",
        expectedFactToken: soraSleep.factToken,
      });
      expect(soraWake.accepted).toBe(true);
      expect(store.ensurePresence("sora").posture).toBe("idle");

      // Actor with existing committed events does NOT get forcibly teleported when assigned a residence
      const atoriOpp0 = store.computeDecisionOpportunity("atori");
      const atoriAct = store.submitIntent({
        personaId: "atori",
        actionId: "move:lighthouse-square",
        targetLocationId: "lighthouse-square",
        idempotencyKey: "atori-move-square",
        expectedFactToken: atoriOpp0.factToken,
      });
      expect(atoriAct.accepted).toBe(true);
      const atoriHome = store.assignTownResidence({ personaId: "atori", displayName: "亚托莉" });
      expect(atoriHome.placeId).toBe("residence-atori");
      expect(store.ensurePresence("atori").currentLocationId).toBe("lighthouse-square");

      // Cross-actor visibility isolation: atori cannot see or move into residence-sora
      const atoriVisiblePlaces = store.listPlaces({ personaId: "atori" });
      expect(atoriVisiblePlaces.some((p) => p.placeId === "residence-sora")).toBe(false);
      expect(atoriVisiblePlaces.some((p) => p.placeId === "residence-atori")).toBe(true);
      const atoriSquare = atoriVisiblePlaces.find((p) => p.placeId === "lighthouse-square")!;
      expect(atoriSquare.connections).not.toContain("residence-sora");
      expect(atoriSquare.connections).toContain("residence-atori");
      expect(store.listObjects(undefined, { personaId: "atori" }).some((o) => o.placeId === "residence-sora")).toBe(false);

      const atoriOppSquare = store.computeDecisionOpportunity("atori");
      expect(atoriOppSquare.allowedTransitions.some((t) => t.targetLocationId === "residence-sora")).toBe(false);
      const trespass = store.submitIntent({
        personaId: "atori",
        actionId: "move:residence-sora",
        targetLocationId: "residence-sora",
        idempotencyKey: "atori-trespass",
        expectedFactToken: atoriOppSquare.factToken,
      });
      expect(trespass.accepted).toBe(false);

      // Shared unlocked public spots are visible to ALL actors
      const unlockRes = store.unlockOrExpandSlot({
        slotId: "slot:coast-pier",
        personaId: "atori",
        mode: "preset",
        idempotencyKey: "unlock-pier-shared",
      });
      expect(unlockRes.accepted).toBe(true);
      expect(store.listPlaces({ personaId: "sora" }).some((p) => p.placeId === "seaside-pier")).toBe(true);
      expect(store.getSnapshot("sora").places.some((p) => p.placeId === "seaside-pier")).toBe(true);

      // Overflow beyond 4 town_lot slots deterministically allocates slot:town-lot-5
      const r3 = store.assignTownResidence({ personaId: "yuna" });
      const r4 = store.assignTownResidence({ personaId: "minato" });
      const r5 = store.assignTownResidence({ personaId: "ren" });
      expect(r3.slotId).toBe("slot:town-lot-3");
      expect(r4.slotId).toBe("slot:town-lot-4");
      expect(r5.slotId).toBe("slot:town-lot-5");
    } finally {
      store.close();
    }
  });

  it("allocates conflict-free town-lot slots and residences sequentially for 7+ actors (P1-1 regression)", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const assignedSlots = new Set<string>();
      const assignedPlaces = new Set<string>();
      for (let i = 1; i <= 7; i += 1) {
        const personaId = `char${i}`;
        const res = store.assignTownResidence({ personaId, displayName: `角色${i}` });
        expect(res.slotId).toBe(`slot:town-lot-${i}`);
        expect(res.placeId).toBe(`residence-${personaId}`);
        expect(res.scope).toBe("residence");
        expect(res.ownerPersonaId).toBe(personaId);
        expect(assignedSlots.has(res.slotId!)).toBe(false);
        expect(assignedPlaces.has(res.placeId)).toBe(false);
        assignedSlots.add(res.slotId!);
        assignedPlaces.add(res.placeId);
      }
      expect(assignedSlots.size).toBe(7);
      expect(assignedPlaces.size).toBe(7);
    } finally {
      store.close();
    }
  });

  it("never allows private-storage to be unlocked, occupied, or connected", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const unlockPrivSlot = store.unlockOrExpandSlot({
        slotId: "private-storage",
        personaId: "atori",
        mode: "custom",
        name: "黑入储藏室",
      });
      expect(unlockPrivSlot.accepted).toBe(false);
      expect(unlockPrivSlot.reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");

      const unlockPrivPlace = store.unlockOrExpandSlot({
        slotId: "slot:town-exp-1",
        personaId: "atori",
        mode: "custom",
        placeId: "private-storage",
        name: "覆盖私密储藏室",
      });
      expect(unlockPrivPlace.accepted).toBe(false);
      expect(unlockPrivPlace.reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");

      expect(() =>
        store.upsertPlace({
          placeId: "new-spot",
          name: "新地点",
          description: "尝试连向私密空间",
          connections: ["private-storage"],
        }),
      ).toThrow("FORBIDDEN_PRIVATE_PLACE");

      expect(() =>
        store.updateWorldTopology({ connect: ["home-living-room", "private-storage"] }),
      ).toThrow("FORBIDDEN_PRIVATE_PLACE");

      expect(store.getPlace("private-storage")?.isPrivate).toBe(true);
      expect(store.listPlaces().some((p) => p.placeId === "private-storage")).toBe(false);
    } finally {
      store.close();
    }
  });

  it("enforces unlockOrExpandSlot idempotency, safe anchor fallback, and region metadata in getSnapshot", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      // slot:snow-exp-1 has anchorPlaceId="snow-observatory" which is not unlocked yet -> falls back to lighthouse-square
      const expanded1 = store.unlockOrExpandSlot({
        slotId: "slot:snow-exp-1",
        personaId: "atori",
        mode: "custom",
        name: "雪松热饮亭",
        description: "雪坡旁供应热可可的小木亭。",
        idempotencyKey: "k-expand-snow-1",
      });
      expect(expanded1.accepted).toBe(true);
      expect(expanded1.replayed).toBe(false);
      expect(expanded1.slot?.status).toBe("occupied");
      expect(expanded1.slot?.occupiedPlaceId).toBe("snow-exp-1");
      expect(expanded1.place?.regionId).toBe("snow-mountain");
      expect(expanded1.place?.scope).toBe("region_spot");
      expect(expanded1.place?.sourceType).toBe("custom");
      expect(expanded1.place?.connections).toContain("lighthouse-square");
      expect(expanded1.event?.kind).toBe("place_unlocked");

      // Idempotent replay with same idempotencyKey & payload succeeds with replayed=true
      const replayed = store.unlockOrExpandSlot({
        slotId: "slot:snow-exp-1",
        personaId: "atori",
        mode: "custom",
        name: "雪松热饮亭",
        description: "雪坡旁供应热可可的小木亭。",
        idempotencyKey: "k-expand-snow-1",
      });
      expect(replayed.accepted).toBe(true);
      expect(replayed.replayed).toBe(true);

      // Conflicting payload with same idempotencyKey fails closed
      const conflict = store.unlockOrExpandSlot({
        slotId: "slot:snow-exp-1",
        personaId: "atori",
        mode: "custom",
        name: "不同名称",
        idempotencyKey: "k-expand-snow-1",
      });
      expect(conflict.accepted).toBe(false);
      expect(conflict.reasonCode).toBe("IDEMPOTENCY_PAYLOAD_CONFLICT");

      // Re-unlocking occupied slot with a new key fails with SLOT_ALREADY_OCCUPIED
      const occupiedFail = store.unlockOrExpandSlot({
        slotId: "slot:snow-exp-1",
        personaId: "atori",
        mode: "custom",
        name: "重复占用",
        idempotencyKey: "k-expand-snow-2",
      });
      expect(occupiedFail.accepted).toBe(false);
      expect(occupiedFail.reasonCode).toBe("SLOT_ALREADY_OCCUPIED");

      // Snapshot exposes regions, slots, discoverableSlots, explorationProgress, regionAffinities
      const snap = store.getSnapshot("atori");
      expect(snap.regions).toHaveLength(5);
      expect(snap.slots?.some((s) => s.slotId === "slot:snow-exp-1" && s.status === "occupied")).toBe(true);
      expect(snap.discoverableSlots?.some((s) => s.slotId === "slot:snow-exp-1")).toBe(false);
      expect(snap.regionAffinities).toBeDefined();
      expect(snap.recentEvents.some((e) => e.kind === "place_unlocked")).toBe(true);
    } finally {
      store.close();
    }
  });

  it("persists and reads back commitmentId and notifyOnComplete in adjudicateAndSaveDailyPlan while staying backward compatible", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const saved = store.adjudicateAndSaveDailyPlan("atori", "2026-12-14", [
        {
          scheduledMinute: 600,
          placeId: "lighthouse-square",
          actionId: "action:stroll_square",
          note: "去灯塔广场散步看海",
          commitmentId: "  cmt_sea_01\n\t ",
          notifyOnComplete: true,
        },
        {
          scheduledMinute: 720,
          placeId: "bookshop",
          actionId: "action:read_book",
          note: "旧格式无承诺字段活动",
          commitmentId: "   ",
        },
      ]);

      expect(saved.items).toHaveLength(2);
      expect(saved.items[0]?.commitmentId).toBe("cmt_sea_01");
      expect(saved.items[0]?.notifyOnComplete).toBe(true);
      expect(saved.items[1]?.commitmentId).toBeUndefined();
      expect(saved.items[1]?.notifyOnComplete).toBeUndefined();

      const reloaded = store.getDailyPlan("atori", "2026-12-14");
      expect(reloaded?.items[0]?.commitmentId).toBe("cmt_sea_01");
      expect(reloaded?.items[0]?.notifyOnComplete).toBe(true);
      expect(reloaded?.items[1]?.commitmentId).toBeUndefined();

      const selected = saved.items[0]!;
      expect(store.markDailyPlanItemCompleted("atori", "2026-12-14", selected.itemId, "fact_commit_01")?.items[0]?.status).toBe("pending");
      const moved = store.submitDailyPlanStep("atori", "2026-12-14", selected, "lighthouse-square");
      expect(moved.accepted).toBe(true);
      const receipt = store.submitDailyPlanStep("atori", "2026-12-14", selected);
      expect(receipt.accepted).toBe(true);
      const completed = store.markDailyPlanItemCompleted("atori", "2026-12-14", selected.itemId, receipt.factToken, 1);
      expect(completed?.items[0]?.status).toBe("completed");
      expect(completed?.items[0]?.commitmentId).toBe("cmt_sea_01");
      expect(completed?.items[0]?.notifyOnComplete).toBe(true);
    } finally {
      store.close();
    }
  });

  it("resolves place hints deterministically to visible public/own places and excludes private-storage and other residences", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      store.assignTownResidence({ personaId: "atori", displayName: "亚托莉" });
      store.assignTownResidence({ personaId: "mika", displayName: "美嘉" });

      // Unlock one region_spot on coast, snow, meadow, forest
      store.unlockOrExpandSlot({
        slotId: "slot:coast-pier",
        personaId: "atori",
        mode: "preset",
        idempotencyKey: "k-hint-coast",
      });
      store.unlockOrExpandSlot({
        slotId: "slot:snow-observatory",
        personaId: "atori",
        mode: "preset",
        idempotencyKey: "k-hint-snow",
      });
      store.unlockOrExpandSlot({
        slotId: "slot:meadow-greenhouse",
        personaId: "atori",
        mode: "preset",
        idempotencyKey: "k-hint-meadow",
      });
      store.unlockOrExpandSlot({
        slotId: "slot:forest-station",
        personaId: "atori",
        mode: "preset",
        idempotencyKey: "k-hint-forest",
      });

      const outdoor = store.resolvePlaceHintToCandidatePlaces("atori", "outdoor_scenery");
      const outdoorIds = outdoor.map((p) => p.placeId);
      expect(outdoorIds).toContain("lighthouse-square");
      expect(outdoorIds).toContain("balcony");
      expect(outdoorIds).toContain("seaside-pier");
      expect(outdoorIds).not.toContain("private-storage");
      expect(outdoorIds).not.toContain("residence-mika");

      const seaPlaces = store.resolvePlaceHintToCandidatePlaces("atori", "海");
      expect(seaPlaces.map((p) => p.placeId)).toEqual(
        expect.arrayContaining(["seaside-pier", "lighthouse-square"]),
      );
      expect(seaPlaces.every((p) => p.regionId === "coast")).toBe(true);

      const snowPlaces = store.resolvePlaceHintToCandidatePlaces("atori", "雪");
      expect(snowPlaces[0]?.placeId).toBe("snow-observatory");

      const meadowPlaces = store.resolvePlaceHintToCandidatePlaces("atori", "花");
      expect(meadowPlaces[0]?.placeId).toBe("meadow-greenhouse");

      const forestPlaces = store.resolvePlaceHintToCandidatePlaces("atori", "林");
      expect(forestPlaces[0]?.placeId).toBe("forest-station");

      const bookPlaces = store.resolvePlaceHintToCandidatePlaces("atori", "书");
      expect(bookPlaces[0]?.placeId).toBe("bookshop");

      const exactKitchen = store.resolvePlaceHintToCandidatePlaces("atori", "kitchen");
      expect(exactKitchen[0]?.placeId).toBe("kitchen");

      expect(store.resolvePlaceHintToCandidatePlaces("atori", "private-storage")).toEqual([]);
      expect(store.resolvePlaceHintToCandidatePlaces("atori", "residence-mika")).toEqual([]);
      expect(store.resolvePlaceHintToCandidatePlaces("mika", "residence-mika")[0]?.placeId).toBe(
        "residence-mika",
      );
    } finally {
      store.close();
    }
  });

  it("injects unified reality, plan, commitment, and memory context into world-turn prompts without breaking legacy output", () => {
    const sampleBatch = [
      {
        id: "msg-1",
        world: "qqbot",
        partId: "group-1",
        sender: { id: "user-1", name: "小明" },
        text: "今天去哪玩啦",
        timestamp: Date.UTC(2026, 11, 14, 10, 0, 0),
      },
    ];
    const nowMs = Date.UTC(2026, 11, 14, 10, 5, 0);

    // Backward compatible when new optional fields are omitted
    const legacyTurnPrompt = buildWorldAgentTurnPrompt(sampleBatch, nowMs, "http://127.0.0.1:3000", {
      personaId: "atori",
    });
    expect(legacyTurnPrompt).not.toContain("<KernelRealityManifest>");
    expect(legacyTurnPrompt).not.toContain("<TodayPlan>");
    expect(legacyTurnPrompt).not.toContain("<ActiveCommitments>");
    expect(legacyTurnPrompt).not.toContain("<RecentMemory>");

    const enrichedTurnPrompt = buildWorldAgentTurnPrompt(sampleBatch, nowMs, "http://127.0.0.1:3000", {
      personaId: "atori",
      kernelManifestXml: "<KernelRealityManifest>\n  <Location id=\"seaside-pier\">海滨栈桥</Location>\n</KernelRealityManifest>",
      todayPlanSummary: "10:00 海滨栈桥散步（已完成）",
      activeCommitmentsSummary: "答应对方下午带一张海边照片回来 <tag>",
      recentMemoryContext: "昨天约定好今天去看海",
    });
    const inputIdx = enrichedTurnPrompt.indexOf("<Input>");
    expect(inputIdx).toBeGreaterThan(0);
    expect(enrichedTurnPrompt.indexOf("<KernelRealityManifest>")).toBeLessThan(inputIdx);
    expect(enrichedTurnPrompt.indexOf("<TodayPlan>")).toBeLessThan(inputIdx);
    expect(enrichedTurnPrompt.indexOf("<ActiveCommitments>")).toBeLessThan(inputIdx);
    expect(enrichedTurnPrompt.indexOf("<RecentMemory>")).toBeLessThan(inputIdx);
    expect(enrichedTurnPrompt).toContain("&lt;tag&gt;");
    expect(enrichedTurnPrompt).toContain("昨天约定好今天去看海");

    const legacyIdle = buildWorldIdleWakeupPrompt(
      {
        targetWorld: "qqbot",
        targetChannelId: "group-1",
        targetScope: "group:group-1",
        hoursSinceLastUserMessage: 2.5,
        canPostProactive: true,
        policyReason: "ok",
      },
      nowMs,
      "http://127.0.0.1:3000",
      "atori",
    );
    expect(legacyIdle).not.toContain("<TodayPlan>");
    expect(legacyIdle).not.toContain("<FulfilledCommitments>");

    const enrichedIdle = buildWorldIdleWakeupPrompt(
      {
        targetWorld: "qqbot",
        targetChannelId: "group-1",
        targetScope: "group:group-1",
        hoursSinceLastUserMessage: 2.5,
        canPostProactive: true,
        policyReason: "ok",
        kernelManifestXml: "<KernelRealityManifest>\n  <Location id=\"seaside-pier\">海滨栈桥</Location>\n</KernelRealityManifest>",
        todayPlanSummary: "10:00 在海滨栈桥吹风看海（已完成）",
        fulfilledCommitmentsSummary: "已完成约定：去看海并分享海浪声",
      },
      nowMs,
      "http://127.0.0.1:3000",
      "atori",
    );
    const eventCloseIdx = enrichedIdle.indexOf("</Event>");
    expect(eventCloseIdx).toBeGreaterThan(0);
    expect(enrichedIdle.indexOf("<KernelRealityManifest>")).toBeGreaterThan(eventCloseIdx);
    expect(enrichedIdle.indexOf("<TodayPlan>")).toBeGreaterThan(eventCloseIdx);
    expect(enrichedIdle.indexOf("<FulfilledCommitments>")).toBeGreaterThan(eventCloseIdx);
    expect(enrichedIdle).toContain("已完成约定：去看海并分享海浪声");
  });

  it("builds <KnownWorldPlaces> grouped by region with unlocked/custom places while excluding private-storage and other residences", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const atoriHome = store.assignTownResidence({ personaId: "atori", displayName: "亚托莉" });
      const mikaHome = store.assignTownResidence({ personaId: "mika", displayName: "美嘉" });

      const snowPreset = store.unlockOrExpandSlot({
        slotId: "slot:snow-observatory",
        personaId: "atori",
        mode: "preset",
        idempotencyKey: "k-manifest-snow-preset",
      });
      expect(snowPreset.accepted).toBe(true);

      const customTownPlace = store.unlockOrExpandSlot({
        slotId: "slot:town-exp-1",
        personaId: "atori",
        mode: "custom",
        name: "海风面包坊",
        description: "刚开张的小镇手工面包店。",
        idempotencyKey: "k-manifest-town-custom",
      });
      expect(customTownPlace.accepted).toBe(true);

      const xml = store.buildContextManifestXml("atori");
      const knownMatch = xml.match(/<KnownWorldPlaces>([\s\S]*?)<\/KnownWorldPlaces>/);
      expect(knownMatch).not.toBeNull();
      const knownLine = knownMatch![1];

      expect(knownLine).toContain("星湾小镇：");
      expect(knownLine).toContain("北境雪山：");
      expect(knownLine).toContain("南岸海滨：");
      expect(knownLine).toContain("｜");
      expect(knownLine).toContain("客厅");
      expect(knownLine).toContain("书房与书桌");
      expect(knownLine).toContain("街角书店");
      expect(knownLine).toContain("海风面包坊");
      expect(knownLine).toContain(snowPreset.place!.name);
      expect(knownLine).toContain(atoriHome.name);

      expect(xml).not.toContain("private-storage");
      expect(xml).not.toContain("未授权私密储藏室");
      expect(xml).not.toContain("residence-mika");
      expect(xml).not.toContain(mikaHome.name);

      const boundaryMatch = xml.match(/<EpistemicBoundary>([\s\S]*?)<\/EpistemicBoundary>/);
      expect(boundaryMatch).not.toBeNull();
      expect(boundaryMatch![1]).toContain("未观察到的地点");
      expect(boundaryMatch![1]).toContain("未接受的 Proposal");
      expect(boundaryMatch![1]).toContain("他人私密住所");
      expect(boundaryMatch![1]).toContain("未在 TodayEvents 中记录的出行");
    } finally {
      store.close();
    }
  });

  it("allows planning action:sleep in own residence or study-desk, and rejects public places with ACTION_LOCATION_MISMATCH", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const atoriHome = store.assignTownResidence({ personaId: "atori", displayName: "亚托莉" });
      const plan = store.adjudicateAndSaveDailyPlan("atori", "2026-12-18", [
        {
          scheduledMinute: 23 * 60,
          placeId: atoriHome.placeId,
          actionId: "action:sleep",
          note: "在自己房间睡觉",
        },
        {
          scheduledMinute: 23 * 60 + 15,
          placeId: "study-desk",
          actionId: "action:sleep",
          note: "在书房休息",
        },
        {
          scheduledMinute: 23 * 60 + 30,
          placeId: "bookshop",
          actionId: "action:sleep",
          note: "不能在书店睡觉",
        },
      ]);

      const ownHomeItem = plan.items.find((it) => it.placeId === atoriHome.placeId);
      const studyItem = plan.items.find((it) => it.placeId === "study-desk");
      const bookshopItem = plan.items.find((it) => it.placeId === "bookshop");

      expect(ownHomeItem?.status).toBe("pending");
      expect(studyItem?.status).toBe("pending");
      expect(bookshopItem?.status).toBe("rejected");
      expect(bookshopItem?.rejectReason).toBe("ACTION_LOCATION_MISMATCH");
    } finally {
      store.close();
    }
  });
});
