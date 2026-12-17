import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_QUIET_POLICY,
  EmaActivityRegistry,
  EmaActivityScheduler,
  EmaActivityStore,
  EmaMicroDreamEngine,
  OpenLoopAmbientActivity,
  PenguinServerLLMClient,
  computeNextOrganicWakeDelayMs,
  emptyMetrics,
  evaluateQuietPolicy,
  ensureEmaGlobalConfig,
  getLocalTimeParts,
  isMinuteInQuietHours,
  loadEmaGlobalConfig,
  loadOrCreateCognitiveState,
  readActivityCommitmentsSnapshot,
  readActivityStoreSnapshot,
  updateEmaActivitiesPersonaSection,
  type DeliverIntentOutcome,
  type ForkCompleteResponse,
  type LlmCallResponse,
  type ProactiveIntent,
} from "../src/index.js";

const tmpDirs: string[] = [];

function mkTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-activities-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.useRealTimers();
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeIntent(overrides: Partial<ProactiveIntent> = {}): ProactiveIntent {
  return {
    id: "intent-1",
    activityId: "builtin-open-loop-ambient",
    kind: "proactive_message",
    scope: "qqbot:c2c:owner",
    world: "qqbot",
    channelId: "qqbot:c2c:owner",
    mood: "warm",
    title: "答辩怎么样了",
    message: "刚才架构答辩顺利吗？回来跟我说说呀。",
    diaryNote: "一直在等主人答辩结束的消息。",
    reason: "due_open_loop",
    ...overrides,
  };
}

describe("Track 1: Hardened Open Loops, Quiet Policy & Autonomous Activity Scheduler", () => {
  it("computes exact DST-safe local day boundaries for America/New_York spring-forward (23h) and fall-back (25h)", () => {
    // 2026-03-08 is US Spring Forward (EST UTC-5 -> EDT UTC-4 at 02:00 local)
    // Local noon on 2026-03-08 = 16:00Z; local midnight start = 05:00Z; next day midnight = 04:00Z (23h day!)
    const springNoon = Date.parse("2026-03-08T16:00:00Z");
    const spring = getLocalTimeParts(springNoon, "America/New_York");
    expect(spring.dayStartMs).toBe(Date.parse("2026-03-08T05:00:00Z"));
    expect(spring.dayEndMs).toBe(Date.parse("2026-03-09T04:00:00Z"));
    expect((spring.dayEndMs - spring.dayStartMs) / 3600_000).toBe(23);

    // 2026-11-01 is US Fall Back (EDT UTC-4 -> EST UTC-5 at 02:00 local)
    // Local noon on 2026-11-01 = 17:00Z; local midnight start = 04:00Z; next day midnight = 05:00Z (25h day!)
    const fallNoon = Date.parse("2026-11-01T17:00:00Z");
    const fall = getLocalTimeParts(fallNoon, "America/New_York");
    expect(fall.dayStartMs).toBe(Date.parse("2026-11-01T04:00:00Z"));
    expect(fall.dayEndMs).toBe(Date.parse("2026-11-02T05:00:00Z"));
    expect((fall.dayEndMs - fall.dayStartMs) / 3600_000).toBe(25);
  });

  it("evaluates Quiet Policy guardrails: quiet hours, future-inbound non-grace, backoff, cap & hard drop on scope mismatch", () => {
    expect(isMinuteInQuietHours(2 * 60, 23 * 60 + 30, 8 * 60 + 30)).toBe(true);
    expect(isMinuteInQuietHours(14 * 60, 23 * 60 + 30, 8 * 60 + 30)).toBe(false);

    const daytimeMs = Date.parse("2026-12-07T06:00:00Z"); // 14:00 Asia/Shanghai
    const nightMs = Date.parse("2026-12-07T18:00:00Z"); // 02:00 Asia/Shanghai
    const tzPolicy = { timeZone: "Asia/Shanghai" };

    // 1. Daytime allowed
    expect(
      evaluateQuietPolicy({
        intent: makeIntent(),
        nowMs: daytimeMs,
        sentTodayCount: 0,
        lastSentAtMs: null,
        consecutiveUnansweredCount: 0,
        lastUserInboundAtMs: daytimeMs - 3 * 3600_000,
        policy: tzPolicy,
      }).action,
    ).toBe("deliver");

    // 2. Quiet hours with future timestamp MUST NOT grant grace!
    const futureInbound = evaluateQuietPolicy({
      intent: makeIntent(),
      nowMs: nightMs,
      sentTodayCount: 0,
      lastSentAtMs: null,
      consecutiveUnansweredCount: 0,
      lastUserInboundAtMs: nightMs + 5 * 60_000,
      policy: tzPolicy,
    });
    expect(futureInbound.allow).toBe(false);
    expect(futureInbound.reason).toBe("quiet_hours");

    // 3. Hard scope isolation: cross-scope mismatch MUST be `drop` (never `record_as_diary_only`)
    const crossScope = evaluateQuietPolicy({
      intent: makeIntent({
        scope: "qqbot:group:g1",
        channelId: "qqbot:group:g1",
        relatedLoopId: "loop_dm_1",
        relatedLoopScope: "qqbot:c2c:owner",
      }),
      nowMs: daytimeMs,
      sentTodayCount: 0,
      lastSentAtMs: null,
      consecutiveUnansweredCount: 0,
      lastUserInboundAtMs: daytimeMs - 3600_000,
      policy: tzPolicy,
    });
    expect(crossScope.allow).toBe(false);
    expect(crossScope.action).toBe("drop");
    expect(crossScope.reason).toContain("scope_mismatch");

    // 4. Exponential backoff: 1 unanswered -> 180m cooldown; 2 unanswered -> hard suppressed
    expect(
      evaluateQuietPolicy({
        intent: makeIntent(),
        nowMs: daytimeMs,
        sentTodayCount: 1,
        lastSentAtMs: daytimeMs - 120 * 60_000,
        consecutiveUnansweredCount: 1,
        lastUserInboundAtMs: daytimeMs - 5 * 3600_000,
        policy: tzPolicy,
      }).reason,
    ).toContain("cooldown_active");

    expect(
      evaluateQuietPolicy({
        intent: makeIntent(),
        nowMs: daytimeMs,
        sentTodayCount: 2,
        lastSentAtMs: daytimeMs - 10 * 3600_000,
        consecutiveUnansweredCount: 2,
        lastUserInboundAtMs: daytimeMs - 12 * 3600_000,
        policy: tzPolicy,
      }).reason,
    ).toContain("unanswered_suppressed");
  });

  it("isolates per-route watermarks, prevents out-of-order inbound regression, and keeps cold snapshot strictly read-only", () => {
    const tmp = mkTmpDir();
    const dbPath = path.join(tmp, "activities.sqlite");
    const now = Date.parse("2026-12-07T06:00:00Z");
    const dayEnd = now + 12 * 3600_000;

    // Cold read on missing DB creates ZERO files
    const missing = readActivityStoreSnapshot(dbPath, now - 12 * 3600_000, dayEnd);
    expect(missing.exists).toBe(false);
    expect(fs.existsSync(dbPath)).toBe(false);

    const store = new EmaActivityStore(dbPath);
    const routeA = { world: "qqbot", channelId: "shared_chan", scope: "qqbot:c2c:owner" };
    const routeB = { world: "web", channelId: "shared_chan", scope: "web:room:1" };

    store.recordUserInbound({ ...routeA, nowMs: now - 5000 });
    store.commitProactiveDelivery({
      intentId: "p1",
      ...routeA,
      activityId: "act",
      mood: "warm",
      title: "t1",
      messagePreview: "m1",
      diaryNote: "d1",
      nowMs: now - 3000,
    });
    store.commitProactiveDelivery({
      intentId: "p2",
      ...routeA,
      activityId: "act",
      mood: "warm",
      title: "t2",
      messagePreview: "m2",
      diaryNote: "d2",
      nowMs: now - 1000,
    });

    // Inbound on routeB (same channelId, different world/scope) MUST NOT reset routeA's streak!
    store.recordUserInbound({ ...routeB, nowMs: now });
    expect(store.getDeliveryStats(now - 3600_000, dayEnd, routeA).targetUnansweredStreak).toBe(2);

    // Out-of-order older inbound on routeA (earlier than p1/p2) MUST NOT clear p1/p2!
    store.recordUserInbound({ ...routeA, nowMs: now - 4000 });
    expect(store.getDeliveryStats(now - 3600_000, dayEnd, routeA).targetUnansweredStreak).toBe(2);

    // Newer inbound on routeA resets routeA's streak cleanly to 0
    store.recordUserInbound({ ...routeA, nowMs: now + 1000 });
    expect(store.getDeliveryStats(now - 3600_000, dayEnd, routeA).targetUnansweredStreak).toBe(0);

    // True read-only snapshot reads exact counts cleanly
    const snap = readActivityStoreSnapshot(dbPath, now - 3600_000, dayEnd);
    expect(snap.exists).toBe(true);
    expect(snap.journalCount).toBe(2);
    expect(snap.deliveryStats.personaSentTodayCount).toBe(2);

    store.dispose();
  });

  it("keeps dryRun side-effect-free, aborts delivery if inbound arrives mid-eval, and handles skipped_busy vs suppression cleanly", async () => {
    const tmp = mkTmpDir();
    const store = new EmaActivityStore(path.join(tmp, "activities.sqlite"));
    let clockMs = Date.parse("2026-12-07T06:00:00Z"); // 14:00 Asia/Shanghai
    const route = { world: "qqbot", channelId: "qqbot:c2c:owner", scope: "qqbot:c2c:owner" };

    store.recordUserInbound({ ...route, nowMs: clockMs - 3 * 3600_000 });
    const loop = store.upsertOpenLoop({
      title: "下午架构答辩",
      summary: "主人下午两点答辩",
      ...route,
      dueAtMs: clockMs - 1000,
      sourceRef: "archive://L0/live_001",
      nowMs: clockMs - 3 * 3600_000,
    });
    // Also seed an expired stale loop to verify dryRun does NOT mutate it
    const stale = store.upsertOpenLoop({
      title: "上周旧事",
      summary: "应该被非 dryRun 过期",
      ...route,
      dueAtMs: clockMs - 72 * 3600_000,
      sourceRef: "archive://L0/old_001",
      nowMs: clockMs - 96 * 3600_000,
    });

    let bumpInboundMidEval = false;
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (): Promise<LlmCallResponse> => {
      if (bumpInboundMidEval) {
        store.recordUserInbound({ ...route, nowMs: clockMs + 100 });
      }
      return {
        text: JSON.stringify({
          kind: "proactive_message",
          relatedLoopId: loop.id,
          mood: "warm",
          title: "关心答辩结果",
          message: "答辩结束了吗？回来跟我讲讲呀！",
          diaryNote: "惦记着主人下午的架构答辩。",
          reason: "due_open_loop",
        }),
        thinking: "",
        sessionId: "act-1",
        metrics: emptyMetrics(),
      };
    };

    let nextOutcome: DeliverIntentOutcome = { status: "skipped_busy", reason: "channel_busy" };
    const registry = new EmaActivityRegistry();
    registry.register(
      new OpenLoopAmbientActivity({
        client: fakeClient,
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
      }),
    );

    const scheduler = new EmaActivityScheduler({
      store,
      registry,
      policy: { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, maxConsecutiveUnanswered: 2 },
      now: () => clockMs,
      deliverIntent: async () => nextOutcome,
    });

    // 1. dryRun: MUST NOT expire stale loop, bump tickCount, write journal, or deliver
    const dry = await scheduler.runTick({ dryRun: true });
    expect(dry.delivered).toBe(false);
    expect(dry.policyDecision?.allow).toBe(true);
    expect(store.getOpenLoop(stale.id)?.status).toBe("open");
    expect(store.countJournalEntries()).toBe(0);
    expect(scheduler.getStatus().tickCount).toBe(0);

    // 2. Inbound arrives mid-evaluation -> delivery aborted cleanly (`inbound_arrived_during_evaluation`)
    bumpInboundMidEval = true;
    const aborted = await scheduler.runTick({ dryRun: false });
    expect(aborted.delivered).toBe(false);
    expect(aborted.policyDecision?.reason).toBe("inbound_arrived_during_evaluation");
    expect(store.getOpenLoop(stale.id)?.status).toBe("expired");
    expect(store.countJournalEntries()).toBe(0);

    // 3. skipped_busy outcome -> NOT misclassified as suppressed_proactive and NOT counted as delivered
    bumpInboundMidEval = false;
    clockMs += 5 * 60_000;
    const busy = await scheduler.runTick({ dryRun: false });
    expect(busy.delivered).toBe(false);
    expect(busy.deliveryOutcome?.status).toBe("skipped_busy");
    expect(store.countJournalEntries()).toBe(0);

    // 4. Real adapter ACK delivered -> commits delivery + loop + journal atomically!
    nextOutcome = { status: "delivered", adapterMessageId: "qq_msg_777" };
    const sent = await scheduler.runTick({ dryRun: false });
    expect(sent.delivered).toBe(true);
    expect(store.getOpenLoop(loop.id)?.status).toBe("followed_up");
    expect(store.countJournalEntries()).toBe(1);

    // 5. Next tick inside cooldown -> policy suppresses to `suppressed_proactive` diary entry
    clockMs += 20 * 60_000;
    const suppressed = await scheduler.runTick({ dryRun: false });
    expect(suppressed.delivered).toBe(false);
    expect(suppressed.policyDecision?.reason).toContain("cooldown_active");
    expect(suppressed.journalEntry?.kind).toBe("suppressed_proactive");
    expect(store.countJournalEntries()).toBe(2);

    await scheduler.disposeAsync();
  });

  it("disables Open-Loop extraction on mixed-scope D_0 batches and extracts/resolves atomically on single-scope batches", async () => {
    const tmp = mkTmpDir();
    const store = new EmaActivityStore(path.join(tmp, "activities.sqlite"));
    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const tracePath = path.join(tmp, "sess-ol_001.jsonl");

    const writeTrace = (turns: Array<{ user: string; assistant: string }>) => {
      const lines = [
        JSON.stringify({ type: "event_msg", payload: { type: "session_meta" } }),
        ...turns.flatMap((t, idx) => [
          JSON.stringify({
            type: "model_msg",
            timestamp: `2026-12-07T06:0${idx}:00Z`,
            origin: [],
            payload: { type: "text", role: "user", text: t.user },
          }),
          JSON.stringify({
            type: "model_msg",
            timestamp: `2026-12-07T06:0${idx}:05Z`,
            origin: [],
            payload: { type: "text", role: "assistant", text: t.assistant },
          }),
        ]),
      ];
      fs.writeFileSync(tracePath, `${lines.join("\n")}\n`, "utf8");
    };

    // Mixed batch (DM + Group) -> Open-Loop extraction MUST be disabled so DM hook never leaks to group!
    writeTrace([
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>私聊秘密：今晚去体检</Message></Input>",
        assistant: "<OS>记下</OS><Action>好</Action>",
      },
      {
        user: "<Input><Channel>qqbot:group:g1</Channel><Name>群友</Name><Message>群里哈喽</Message></Input>",
        assistant: "<OS>打招呼</OS><Action>哈喽</Action>",
      },
    ]);

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.completeInFork = async (_sid, prompt): Promise<ForkCompleteResponse> => {
      // Even if a buggy model tried to return openLoops on a mixed batch, engine ignores them!
      if (!prompt.includes("openLoops")) {
        return {
          text: JSON.stringify({
            title: "混合频道消息",
            summary: "处理了私聊和群聊各一条消息。",
            innerOSArc: "平稳。",
            keyFacts: ["群聊打招呼"],
            openLoops: [{ title: "泄露私聊", summary: "不该落入群聊", dueInMinutes: 60 }],
          }),
          thinking: "",
          sessionId: "f-mixed",
          usedFork: true,
          metrics: emptyMetrics(),
        };
      }
      return {
        text: JSON.stringify({
          title: "晚上拔智齿",
          summary: "主人说晚上八点去拔智齿。",
          innerOSArc: "安慰。",
          keyFacts: ["今晚八点拔智齿"],
          openLoops: [{ title: "晚上拔智齿", summary: "晚上八点拔智齿", dueInMinutes: 180 }],
          resolvedLoopIds: [],
        }),
        thinking: "",
        sessionId: "f-single",
        usedFork: true,
        metrics: emptyMetrics(),
      };
    };

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        archiveDbPath,
        statePath,
        syncAgentOnDisk: false,
        getOpenLoopsForScope: (route) =>
          store.listOpenLoops({ statuses: ["open", "followed_up"], ...route }).map((l) => ({
            id: l.id,
            title: l.title,
            summary: l.summary,
          })),
        onOpenLoopsExtracted: (payload) => {
          store.applyD0OpenLoopDelta(payload);
        },
      },
      { client: fakeClient },
    );

    // 1. Mixed batch -> 0 Open Loops extracted!
    const mixedRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-ol",
      tracePathOverride: tracePath,
    });
    expect(mixedRes.extractedOpenLoops).toBeUndefined();
    expect(store.countOpenLoops()).toBe(0);

    // 2. Single-scope DM batch -> extracts Open Loop anchored to event timestamp!
    writeTrace([
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>私聊秘密：今晚去体检</Message></Input>",
        assistant: "<OS>记下</OS><Action>好</Action>",
      },
      {
        user: "<Input><Channel>qqbot:group:g1</Channel><Name>群友</Name><Message>群里哈喽</Message></Input>",
        assistant: "<OS>打招呼</OS><Action>哈喽</Action>",
      },
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>我晚上八点要去拔智齿</Message></Input>",
        assistant: "<OS>安慰</OS><Action>别怕</Action>",
      },
    ]);
    const singleRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-ol",
      tracePathOverride: tracePath,
    });
    expect(singleRes.extractedOpenLoops).toHaveLength(1);
    const loops = store.listOpenLoops({ statuses: ["open"], scope: "qqbot:c2c:owner" });
    expect(loops).toHaveLength(1);
    expect(loops[0].dueAtMs).toBe(Date.parse("2026-12-07T06:02:00Z") + 180 * 60_000);

    store.dispose();
  });

  it("pins proactive route via config and refuses to drift to DM or other channels", async () => {
    const dir = mkTmpDir();
    const cfg = ensureEmaGlobalConfig({ dataRoot: dir, emaDataDir: path.join(dir, "ema") });
    updateEmaActivitiesPersonaSection(cfg.configPath, "sakana-kawaii", () => ({
      world: "qqbot",
      channel_id: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      scope: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      label: "示例交流群",
      heartbeat_interval_minutes: 45,
      allow_route_drift: false,
    }));
    const reloadedCfg = loadEmaGlobalConfig(cfg.configPath);
    expect(reloadedCfg.activities?.personas["sakana-kawaii"]).toMatchObject({
      world: "qqbot",
      channelId: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      scope: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      label: "示例交流群",
      heartbeatIntervalMinutes: 45,
      allowRouteDrift: false,
    });

    const dbPath = path.join(dir, "pinned.sqlite");
    const store = new EmaActivityStore(dbPath);
    const pinnedRoute = {
      world: "qqbot",
      channelId: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      scope: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
    };

    const nowMs = Date.UTC(2026, 11, 7, 7, 0, 0); // 15:00 Asia/Shanghai
    // User sends inbound messages in DM and another group AFTER startup
    store.recordUserInbound({
      world: "qqbot",
      channelId: "qqbot:c2c:owner_dm",
      scope: "qqbot:c2c:owner_dm",
      nowMs: nowMs - 120 * 60_000,
    });
    store.recordUserInbound({
      world: "qqbot",
      channelId: "qqbot:group:some_other_group",
      scope: "qqbot:group:some_other_group",
      nowMs: nowMs - 10 * 60_000,
    });

    const deliveredTargets: string[] = [];
    const registry = new EmaActivityRegistry();
    registry.register({
      id: "test-pinned",
      name: "Test Pinned",
      evaluate: async (ctx) => ({
        intent: {
          id: "intent-pinned-1",
          activityId: "test-pinned",
          kind: "proactive_message",
          scope: ctx.targetScope,
          world: ctx.targetWorld,
          channelId: ctx.targetChannelId,
          mood: "warm",
          title: "群里冒泡",
          message: "下午好呀，示例交流群里今天安静悄悄的",
          diaryNote: "去群里打了个招呼",
          reason: "test",
        },
        metrics: emptyMetrics(),
      }),
    });

    const scheduler = new EmaActivityScheduler({
      store,
      registry,
      pinnedRoute,
      pinnedLabel: "示例交流群",
      allowRouteDrift: false,
      policy: { timeZone: "Asia/Shanghai" },
      now: () => nowMs,
      deliverIntent: async (intent) => {
        deliveredTargets.push(intent.channelId);
        return { status: "delivered", adapterMessageId: "qq-grp-proactive-1" };
      },
    });

    const tick = await scheduler.runTick({ dryRun: false });
    expect(tick.delivered).toBe(true);
    expect(deliveredTargets).toEqual(["qqbot:group:GROUP_OPENID_EXAMPLE_0001"]);
    expect(scheduler.getStatus().pinnedRoute).toEqual({
      ...pinnedRoute,
      label: "示例交流群",
    });

    // Scheduler with NO pinnedRoute and allowRouteDrift: false refuses to drift!
    const unpinnedScheduler = new EmaActivityScheduler({
      store,
      registry,
      allowRouteDrift: false,
      now: () => nowMs,
      deliverIntent: async () => ({ status: "delivered", adapterMessageId: "nope" }),
    });
    const skipped = await unpinnedScheduler.runTick({ dryRun: false });
    expect(skipped.skipped).toBe(true);
    expect(skipped.reason).toBe("no_pinned_target_route");

    await scheduler.disposeAsync();
  });

  it("schedules organic circadian wakeups (sleeps through quiet hours, honors Open Loop due times, never metronomic)", () => {
    const shanghaiPolicy = { ...DEFAULT_QUIET_POLICY, timeZone: "Asia/Shanghai" };
    // 1. Quiet hours (02:00 Asia/Shanghai) -> sleeps until 07:30 + morning jitter (0..60m, i.e. 08:00 ± 30m)
    const nightMs = Date.parse("2026-12-07T02:00:00+08:00");
    const morningPlan = computeNextOrganicWakeDelayMs({
      nowMs: nightMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      random: () => 0.5, // +30m after 07:30 -> 08:00 (6h = 360m)
    });
    expect(morningPlan.reason).toBe("morning_wake");
    expect(morningPlan.delayMs).toBe(360 * 60_000);

    // 2. Afternoon work lull (15:00) leans longer than evening (20:00) for same random draw
    const afternoonMs = Date.parse("2026-12-07T15:00:00+08:00");
    const eveningMs = Date.parse("2026-12-07T20:00:00+08:00");
    const aftPlan = computeNextOrganicWakeDelayMs({
      nowMs: afternoonMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      random: () => 0.5,
    });
    const evePlan = computeNextOrganicWakeDelayMs({
      nowMs: eveningMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      random: () => 0.5,
    });
    expect(aftPlan.reason).toBe("organic_rhythm");
    expect(evePlan.reason).toBe("organic_rhythm");
    expect(aftPlan.delayMs).toBeGreaterThan(evePlan.delayMs);

    // 3. Upcoming Open Loop due in 40m wakes around dueAtMs + 0..2m slack instead of waiting 2.5h
    const loopPlan = computeNextOrganicWakeDelayMs({
      nowMs: afternoonMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      earliestOpenLoopDueAtMs: afternoonMs + 40 * 60_000,
      random: () => 0.5, // +1m slack -> 41m
    });
    expect(loopPlan.reason).toBe("open_loop_due");
    expect(loopPlan.delayMs).toBe(41 * 60_000);

    // 4. Self-paced model suggestion applies ±20% human jitter
    const selfPlan = computeNextOrganicWakeDelayMs({
      nowMs: afternoonMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      suggestedDelayMinutes: 150,
      random: () => 0.25, // 0.9x -> 135m
    });
    expect(selfPlan.reason).toBe("self_paced");
    expect(selfPlan.delayMs).toBe(135 * 60_000);
  });

  it("supports action_commitment cross-day dayOffset, same-topic dedup updates, fulfillment lifecycle, care pruning, and read-only commitment snapshots", async () => {
    const tmp = mkTmpDir();
    const dbPath = path.join(tmp, "commitments.sqlite");

    // 1. Read-only snapshot on missing DB returns [] and never creates a file
    expect(readActivityCommitmentsSnapshot(dbPath)).toEqual([]);
    expect(fs.existsSync(dbPath)).toBe(false);

    // 2. Legacy DB without loop_kind column returns [] gracefully on read-only snapshot
    const { DatabaseSync } = await import("node:sqlite");
    const legacyDbPath = path.join(tmp, "legacy.sqlite");
    const legacyDb = new DatabaseSync(legacyDbPath);
    legacyDb.exec(`
      CREATE TABLE open_loops (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        scope TEXT NOT NULL,
        world TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        status TEXT NOT NULL,
        due_at_ms INTEGER,
        source_ref TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        follow_up_count INTEGER NOT NULL DEFAULT 0,
        last_followed_up_at_ms INTEGER
      );
    `);
    legacyDb.close();
    expect(readActivityCommitmentsSnapshot(legacyDbPath)).toEqual([]);

    // Opening legacy DB with EmaActivityStore performs idempotent column migration
    const migratedStore = new EmaActivityStore(legacyDbPath);
    migratedStore.upsertOpenLoop({
      title: "旧数据关怀",
      summary: "旧表兼容测试",
      world: "qqbot",
      channelId: "qqbot:c2c:owner",
      scope: "qqbot:c2c:owner",
      sourceRef: "archive://L0/legacy",
    });
    expect(migratedStore.listOpenLoops()).toHaveLength(1);
    migratedStore.dispose();

    const store = new EmaActivityStore(dbPath);
    const route = { world: "qqbot", channelId: "qqbot:c2c:owner", scope: "qqbot:c2c:owner" };
    const otherRoute = { world: "qqbot", channelId: "qqbot:group:g2", scope: "qqbot:group:g2" };
    // Saturday 2026-12-12 20:00 Asia/Shanghai
    const saturdayMs = Date.parse("2026-12-12T20:00:00+08:00");

    // 3. Extract action_commitment with dayOffset: 1 -> Sunday 2026-12-13, dueAtMs stays null
    const firstDelta = store.applyD0OpenLoopDelta({
      batchKey: "batch-sat-1",
      ...route,
      sourceRef: "archive://L0/sat_1",
      eventTimestampMs: saturdayMs,
      extracted: [
        {
          title: "周日出门看风景",
          summary: "周日去海边看风景并拍照分享",
          loopKind: "action_commitment",
          dayOffset: 1,
          placeHint: "coast",
          actionHint: "散步拍照",
          notifyOnComplete: true,
        },
      ],
      resolvedLoopIds: [],
    });
    expect(firstDelta).toEqual({ applied: true, upsertedCount: 1, resolvedCount: 0 });

    const sundayLoops = store.listActionCommitments({ targetDayDate: "2026-12-13" });
    expect(sundayLoops).toHaveLength(1);
    expect(sundayLoops[0].loopKind).toBe("action_commitment");
    expect(sundayLoops[0].targetDayDate).toBe("2026-12-13");
    expect(sundayLoops[0].dueAtMs).toBeNull();
    expect(sundayLoops[0].placeHint).toBe("coast");
    expect(sundayLoops[0].actionHint).toBe("散步拍照");
    expect(sundayLoops[0].notifyOnComplete).toBe(true);
    expect(sundayLoops[0].dedupKey).toBe("action_commitment:周日出门看风景");

    // 4. Same-topic dedup update (same normalized title with punctuation, new sourceRef) refreshes in-place
    const secondDelta = store.applyD0OpenLoopDelta({
      batchKey: "batch-sat-2",
      ...route,
      sourceRef: "archive://L0/sat_2",
      eventTimestampMs: saturdayMs + 10 * 60_000,
      extracted: [
        {
          title: "周日 出门看风景！",
          summary: "周日一早去东澳岛海岸看日出并分享照片",
          loopKind: "action_commitment",
          dayOffset: 1,
          placeHint: "outdoor_scenery",
          actionHint: "拍日出照片",
          notifyOnComplete: true,
        },
      ],
      resolvedLoopIds: [],
    });
    expect(secondDelta.applied).toBe(true);
    expect(store.listActionCommitments()).toHaveLength(1);
    const updated = store.getOpenLoop(sundayLoops[0].id)!;
    expect(updated.summary).toBe("周日一早去东澳岛海岸看日出并分享照片");
    expect(updated.placeHint).toBe("outdoor_scenery");
    expect(updated.actionHint).toBe("拍日出照片");
    expect(updated.updatedAtMs).toBe(saturdayMs + 10 * 60_000);

    // Explicit dedupKey update also merges even with a different title, while another route stays isolated
    store.applyD0OpenLoopDelta({
      batchKey: "batch-sat-3",
      ...route,
      sourceRef: "archive://L0/sat_3",
      eventTimestampMs: saturdayMs + 20 * 60_000,
      extracted: [
        {
          title: "东澳岛海岸行程",
          summary: "确认周日带相机去东澳岛看风景",
          loopKind: "action_commitment",
          dayOffset: 1,
          dedupKey: "action_commitment:周日出门看风景",
        },
      ],
      resolvedLoopIds: [],
    });
    expect(store.listActionCommitments()).toHaveLength(1);
    expect(store.getOpenLoop(sundayLoops[0].id)?.summary).toBe("确认周日带相机去东澳岛看风景");

    store.applyD0OpenLoopDelta({
      batchKey: "batch-other-route",
      ...otherRoute,
      sourceRef: "archive://L0/other_1",
      eventTimestampMs: saturdayMs + 20 * 60_000,
      extracted: [
        {
          title: "周日出门看风景",
          summary: "群里约的另一个行程",
          loopKind: "action_commitment",
          dayOffset: 1,
        },
      ],
      resolvedLoopIds: [],
    });
    expect(store.listActionCommitments()).toHaveLength(2);

    // Read-only snapshot reflects active commitments for targetDayDate without mutating DB
    const roSnap = readActivityCommitmentsSnapshot(dbPath, { targetDayDate: "2026-12-13" });
    expect(roSnap).toHaveLength(2);

    // 5. Fulfillment lifecycle: markCommitmentFulfilled -> onlyFulfilled query -> resolveCommitmentById
    const sundayMs = Date.parse("2026-12-13T10:30:00+08:00");
    expect(
      store.markCommitmentFulfilled(sundayLoops[0].id, {
        eventId: "world_evt_sun_1",
        summary: "在东澳岛拍到了好看的海岸晨光",
        nowMs: sundayMs,
      }),
    ).toBe(true);
    const fulfilledLoop = store.getOpenLoop(sundayLoops[0].id)!;
    expect(fulfilledLoop.status).toBe("followed_up");
    expect(fulfilledLoop.fulfilledEventId).toBe("world_evt_sun_1");
    expect(fulfilledLoop.fulfilledAtMs).toBe(sundayMs);
    expect(fulfilledLoop.fulfilledSummary).toBe("在东澳岛拍到了好看的海岸晨光");

    const onlyFulfilled = store.listActionCommitments({ onlyFulfilled: true });
    expect(onlyFulfilled).toHaveLength(1);
    expect(onlyFulfilled[0].id).toBe(sundayLoops[0].id);

    expect(store.resolveCommitmentById(sundayLoops[0].id, sundayMs + 60_000)).toBe(true);
    expect(store.getOpenLoop(sundayLoops[0].id)?.status).toBe("resolved");
    expect(readActivityCommitmentsSnapshot(dbPath, { targetDayDate: "2026-12-13" })).toHaveLength(1);

    // 6. pruneStaleCareLoops cleans care_followup > 48h but keeps action_commitment intact;
    //    expireStaleOpenLoops preserves its 14-day default for undated care loops.
    const oldCare = store.upsertOpenLoop({
      title: "两天前早睡关怀",
      summary: "提醒早点休息",
      ...route,
      sourceRef: "archive://L0/care_old",
      nowMs: saturdayMs - 50 * 3600_000,
    });
    const recentCare = store.upsertOpenLoop({
      title: "刚刚喝水关怀",
      summary: "记得喝水",
      ...route,
      sourceRef: "archive://L0/care_new",
      nowMs: saturdayMs - 2 * 3600_000,
    });
    expect(store.expireStaleOpenLoops(saturdayMs)).toBe(0); // undated < 14d untouched
    expect(store.pruneStaleCareLoops(saturdayMs)).toBe(1); // > 48h care_followup expired
    expect(store.getOpenLoop(oldCare.id)?.status).toBe("expired");
    expect(store.getOpenLoop(recentCare.id)?.status).toBe("open");
    // The unresolved action_commitment on otherRoute remains open!
    expect(store.listActionCommitments({ statuses: ["open"] })).toHaveLength(1);

    store.dispose();
  });

  it("supports applyD0OpenLoopDelta updates, semantic care_followup clustering, and per-route 5-item cap", () => {
    const tmp = mkTmpDir();
    const store = new EmaActivityStore(path.join(tmp, "semantic-dedup.sqlite"));
    const route = { world: "qqbot", channelId: "qqbot:c2c:owner", scope: "qqbot:c2c:owner" };
    const otherRoute = { world: "qqbot", channelId: "qqbot:group:g1", scope: "qqbot:group:g1" };
    const t0 = Date.parse("2026-12-14T10:00:00+08:00");

    // 1) applyD0OpenLoopDelta updates target active loop in-place (summary, dueAtMs, sourceRef, updatedAtMs)
    const seeded = store.upsertOpenLoop({
      title: "挑蟹小技巧",
      summary: "主人打算周末去市场挑蟹",
      ...route,
      dueAtMs: t0 + 120 * 60_000,
      sourceRef: "archive://L0/seed_1",
      nowMs: t0,
    });
    const otherSeeded = store.upsertOpenLoop({
      title: "跨路由隔离记录",
      summary: "不应被其他路由 updates 修改",
      ...otherRoute,
      sourceRef: "archive://L0/other_seed",
      nowMs: t0,
    });

    const updDelta = store.applyD0OpenLoopDelta({
      batchKey: "batch-upd-1",
      ...route,
      sourceRef: "archive://L0/upd_1",
      eventTimestampMs: t0 + 10 * 60_000,
      updates: [
        { loopId: seeded.id, summary: "主人买好螃蟹了，晚上问问清蒸味道", dueInMinutes: 60 },
        { loopId: otherSeeded.id, summary: "越权修改尝试", dueInMinutes: 10 },
      ],
      extracted: [],
      resolvedLoopIds: [],
    });
    expect(updDelta).toEqual({ applied: true, upsertedCount: 1, resolvedCount: 0 });
    const updatedSeeded = store.getOpenLoop(seeded.id)!;
    expect(updatedSeeded.summary).toBe("主人买好螃蟹了，晚上问问清蒸味道");
    expect(updatedSeeded.dueAtMs).toBe(t0 + 70 * 60_000);
    expect(updatedSeeded.sourceRef).toBe("archive://L0/upd_1");
    expect(updatedSeeded.updatedAtMs).toBe(t0 + 10 * 60_000);
    expect(store.getOpenLoop(otherSeeded.id)?.summary).toBe("不应被其他路由 updates 修改");

    // 2) Semantic clustering merges synonymous care_followup topics in the same route
    store.applyD0OpenLoopDelta({
      batchKey: "batch-piano-1",
      ...route,
      sourceRef: "archive://L0/piano_1",
      eventTimestampMs: t0 + 20 * 60_000,
      extracted: [
        {
          title: "练琴轻声回访",
          summary: "晚上轻声问问练琴进展",
          dueInMinutes: 90,
          loopKind: "care_followup",
        },
      ],
      resolvedLoopIds: [],
    });
    store.applyD0OpenLoopDelta({
      batchKey: "batch-piano-2",
      ...route,
      sourceRef: "archive://L0/piano_2",
      eventTimestampMs: t0 + 30 * 60_000,
      extracted: [
        {
          title: "轻声问练琴",
          summary: "稍微问下主人练琴怎么样",
          dueInMinutes: 120,
          loopKind: "care_followup",
        },
      ],
      resolvedLoopIds: [],
    });

    // "晚上露一手" (with 杂炊 in summary) + "晚上聊杂炊进展" also cluster into 1 loop
    store.applyD0OpenLoopDelta({
      batchKey: "batch-zacui-1",
      ...route,
      sourceRef: "archive://L0/zacui_1",
      eventTimestampMs: t0 + 40 * 60_000,
      extracted: [
        {
          title: "晚上露一手",
          summary: "晚上要露一手做杂炊，到时候问问味道",
          dueInMinutes: 180,
          loopKind: "care_followup",
        },
      ],
      resolvedLoopIds: [],
    });
    store.applyD0OpenLoopDelta({
      batchKey: "batch-zacui-2",
      ...route,
      sourceRef: "archive://L0/zacui_2",
      eventTimestampMs: t0 + 50 * 60_000,
      extracted: [
        {
          title: "晚上聊杂炊进展",
          summary: "轻声问问主人杂炊做得怎么样",
          dueInMinutes: 200,
          loopKind: "care_followup",
        },
      ],
      resolvedLoopIds: [],
    });

    // Distinct topics ("拔智齿", "喝奶茶") must NOT falsely merge with each other or with "练琴"
    store.applyD0OpenLoopDelta({
      batchKey: "batch-distinct-1",
      ...route,
      sourceRef: "archive://L0/distinct_1",
      eventTimestampMs: t0 + 60 * 60_000,
      extracted: [
        { title: "拔智齿", summary: "轻声问问主人拔智齿疼不疼", loopKind: "care_followup" },
        { title: "喝奶茶", summary: "轻声问问主人喝奶茶甜不甜", loopKind: "care_followup" },
      ],
      resolvedLoopIds: [],
    });

    // Same topic on another route stays isolated
    store.applyD0OpenLoopDelta({
      batchKey: "batch-other-piano",
      ...otherRoute,
      sourceRef: "archive://L0/other_piano",
      eventTimestampMs: t0 + 65 * 60_000,
      extracted: [
        { title: "练琴轻声回访", summary: "群聊路由的练琴回访", loopKind: "care_followup" },
      ],
      resolvedLoopIds: [],
    });

    const routeActiveAfterCluster = store.listOpenLoops({ statuses: ["open", "followed_up"], ...route });
    // 挑蟹 + 练琴(merged) + 杂炊(merged) + 拔智齿 + 喝奶茶 = 5
    expect(routeActiveAfterCluster).toHaveLength(5);
    expect(routeActiveAfterCluster.filter((l) => l.title.includes("练琴"))).toHaveLength(1);
    expect(routeActiveAfterCluster.find((l) => l.title.includes("练琴"))?.summary).toBe("稍微问下主人练琴怎么样");
    expect(routeActiveAfterCluster.filter((l) => l.title.includes("杂炊"))).toHaveLength(1);
    expect(routeActiveAfterCluster.find((l) => l.title.includes("杂炊"))?.title).toBe("晚上聊杂炊进展");
    expect(store.listOpenLoops({ statuses: ["open", "followed_up"], ...otherRoute })).toHaveLength(2);

    // 3) Per-route cap (max 5 active care_followup): inserting a 6th expires the oldest care_followup,
    //    while action_commitment is never evicted by the care_followup cap.
    store.applyD0OpenLoopDelta({
      batchKey: "batch-commitment-keep",
      ...route,
      sourceRef: "archive://L0/commit_1",
      eventTimestampMs: t0 + 70 * 60_000,
      extracted: [
        {
          title: "明天拍景分享",
          summary: "明天去海边拍日出分享照片",
          loopKind: "action_commitment",
          dayOffset: 1,
        },
      ],
      resolvedLoopIds: [],
    });

    store.applyD0OpenLoopDelta({
      batchKey: "batch-cap-6th",
      ...route,
      sourceRef: "archive://L0/cap_6",
      eventTimestampMs: t0 + 80 * 60_000,
      extracted: [
        {
          title: "准备面试",
          summary: "问问明天面试准备得怎么样",
          loopKind: "care_followup",
        },
      ],
      resolvedLoopIds: [],
    });

    const routeActiveAfterCap = store.listOpenLoops({ statuses: ["open", "followed_up"], ...route });
    const activeCareAfterCap = routeActiveAfterCap.filter((l) => l.loopKind !== "action_commitment");
    const activeCommitmentsAfterCap = routeActiveAfterCap.filter((l) => l.loopKind === "action_commitment");
    expect(activeCareAfterCap).toHaveLength(5);
    expect(activeCommitmentsAfterCap).toHaveLength(1);
    expect(activeCommitmentsAfterCap[0].title).toBe("明天拍景分享");
    // Oldest care_followup (seeded "挑蟹小技巧", updated at t0 + 10m) was expired
    expect(store.getOpenLoop(seeded.id)?.status).toBe("expired");

    store.dispose();
  });

  it("scheduler runTick automatically calls pruneStaleCareLoops for >48h care_followup while preserving action_commitment", async () => {
    const tmp = mkTmpDir();
    const store = new EmaActivityStore(path.join(tmp, "sched-prune.sqlite"));
    const nowMs = Date.parse("2026-12-14T15:00:00+08:00");
    const route = { world: "qqbot", channelId: "qqbot:c2c:owner", scope: "qqbot:c2c:owner" };

    store.recordUserInbound({ ...route, nowMs: nowMs - 2 * 3600_000 });
    const oldUndatedCare = store.upsertOpenLoop({
      title: "三天前练琴回访",
      summary: "无截止时间的过期轻关怀",
      ...route,
      sourceRef: "archive://L0/old_care",
      nowMs: nowMs - 60 * 3600_000,
    });
    const freshCare = store.upsertOpenLoop({
      title: "刚约好的喝茶回访",
      summary: "两小时前的轻关怀",
      ...route,
      sourceRef: "archive://L0/fresh_care",
      nowMs: nowMs - 2 * 3600_000,
    });
    const oldCommitment = store.upsertOpenLoop({
      title: "明天拍景分享",
      summary: "三天前约好的跨日拍摄承诺",
      ...route,
      loopKind: "action_commitment",
      targetDayDate: "2026-12-15",
      sourceRef: "archive://L0/old_commit",
      nowMs: nowMs - 72 * 3600_000,
    });

    const registry = new EmaActivityRegistry();
    registry.register({
      id: "noop_act",
      name: "noop",
      evaluate: async () => ({
        intent: {
          id: "intent_noop",
          activityId: "noop_act",
          kind: "noop",
          scope: route.scope,
          world: route.world,
          channelId: route.channelId,
          mood: "calm",
          title: "noop",
          message: "",
          diaryNote: "",
          reason: "nothing_to_send",
        },
        metrics: emptyMetrics(),
      }),
    });

    const scheduler = new EmaActivityScheduler({
      store,
      registry,
      policy: { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, maxConsecutiveUnanswered: 2 },
      now: () => nowMs,
      deliverIntent: async () => ({ status: "abstained", reason: "noop" }),
    });

    // dryRun tick must NOT prune
    const dryRes = await scheduler.runTick({ dryRun: true });
    expect(dryRes.expiredLoopsCount).toBe(0);
    expect(store.getOpenLoop(oldUndatedCare.id)?.status).toBe("open");

    // Non-read-only tick prunes >48h care_followup and reports accumulated expiredLoopsCount
    const liveRes = await scheduler.runTick({ dryRun: false });
    expect(liveRes.expiredLoopsCount).toBe(1);
    expect(store.getOpenLoop(oldUndatedCare.id)?.status).toBe("expired");
    expect(store.getOpenLoop(freshCare.id)?.status).toBe("open");
    expect(store.getOpenLoop(oldCommitment.id)?.status).toBe("open");

    store.dispose();
  });

  it("remediateDuplicateCareLoops supports dry-run audit, noise/duplicate cleanup, commitment preservation, and idempotent re-runs", () => {
    const tmp = mkTmpDir();
    const store = new EmaActivityStore(path.join(tmp, "remediate.sqlite"));
    const route = { world: "qqbot", channelId: "qqbot:c2c:owner", scope: "qqbot:c2c:owner" };
    const otherRoute = { world: "qqbot", channelId: "qqbot:group:g2", scope: "qqbot:group:g2" };
    const baseMs = Date.parse("2026-12-14T12:00:00+08:00");

    // Seed realistic duplicate fixture (bypassing applyD0OpenLoopDelta dedup via upsertOpenLoop)
    const p1 = store.upsertOpenLoop({
      title: "练琴轻声回访",
      summary: "静默结束，轻声问问练琴进展",
      ...route,
      sourceRef: "archive://L0/p1",
      nowMs: baseMs - 40_000,
    });
    const p2 = store.upsertOpenLoop({
      title: "轻声问练琴",
      summary: "静默期冷却中，稍微问下练琴",
      ...route,
      sourceRef: "archive://L0/p2",
      nowMs: baseMs - 30_000,
    });
    const p3 = store.upsertOpenLoop({
      title: "练琴进度关心",
      summary: "晚上轻声回访练琴怎么样",
      ...route,
      sourceRef: "archive://L0/p3",
      nowMs: baseMs - 10_000,
    });

    const z1 = store.upsertOpenLoop({
      title: "晚上露一手",
      summary: "晚上要露一手做杂炊，cooldown结束后问问",
      ...route,
      sourceRef: "archive://L0/z1",
      nowMs: baseMs - 25_000,
    });
    const z2 = store.upsertOpenLoop({
      title: "晚上聊杂炊进展",
      summary: "问问主人杂炊做得怎么样",
      ...route,
      sourceRef: "archive://L0/z2",
      nowMs: baseMs - 5_000,
    });

    const noiseOnly = store.upsertOpenLoop({
      title: "静默期回访",
      summary: "静默结束，cooldown后再问候",
      ...route,
      sourceRef: "archive://L0/noise_only",
      nowMs: baseMs - 20_000,
    });

    const distinctCare = store.upsertOpenLoop({
      title: "拔智齿",
      summary: "问问主人拔智齿疼不疼",
      ...route,
      sourceRef: "archive://L0/tooth",
      nowMs: baseMs - 15_000,
    });

    const commitment = store.upsertOpenLoop({
      title: "明天拍景分享",
      summary: "明天出门去海边拍日出分享照片",
      ...route,
      loopKind: "action_commitment",
      targetDayDate: "2026-12-15",
      sourceRef: "archive://L0/commit",
      nowMs: baseMs - 50_000,
    });

    const otherRouteCare = store.upsertOpenLoop({
      title: "练琴轻声回访",
      summary: "另一路由的独立练琴关怀",
      ...otherRoute,
      sourceRef: "archive://L0/other_p",
      nowMs: baseMs - 35_000,
    });

    // 1. Default dryRun: true -> zero writes, accurate audit report
    const dryReport = store.remediateDuplicateCareLoops();
    expect(dryReport.dryRun).toBe(true);
    expect(dryReport.scannedCount).toBe(9);
    expect(dryReport.mergedCount).toBe(4);
    expect(dryReport.expiredCount).toBe(4);
    expect(dryReport.preservedCommitmentIds).toEqual([commitment.id]);
    expect(new Set(dryReport.affectedIds)).toEqual(new Set([p1.id, p2.id, z1.id, noiseOnly.id]));
    // Verify zero DB mutations under dryRun
    expect(store.countOpenLoops(["open", "followed_up"])).toBe(9);
    expect(store.getOpenLoop(p1.id)?.status).toBe("open");

    // 2. Apply remediation (dryRun: false)
    const applyReport = store.remediateDuplicateCareLoops({ dryRun: false, nowMs: baseMs });
    expect(applyReport.dryRun).toBe(false);
    expect(applyReport.scannedCount).toBe(9);
    expect(applyReport.mergedCount).toBe(4);
    expect(applyReport.expiredCount).toBe(4);
    expect(applyReport.preservedCommitmentIds).toEqual([commitment.id]);

    expect(store.getOpenLoop(p1.id)?.status).toBe("expired");
    expect(store.getOpenLoop(p2.id)?.status).toBe("expired");
    expect(store.getOpenLoop(p3.id)?.status).toBe("open");
    expect(store.getOpenLoop(z1.id)?.status).toBe("expired");
    expect(store.getOpenLoop(z2.id)?.status).toBe("open");
    expect(store.getOpenLoop(noiseOnly.id)?.status).toBe("expired");
    expect(store.getOpenLoop(distinctCare.id)?.status).toBe("open");
    expect(store.getOpenLoop(commitment.id)?.status).toBe("open");
    expect(store.getOpenLoop(otherRouteCare.id)?.status).toBe("open");

    // 3. Re-running remediation is strictly idempotent (0 changes)
    const rerunReport = store.remediateDuplicateCareLoops({ dryRun: false, nowMs: baseMs + 1000 });
    expect(rerunReport.mergedCount).toBe(0);
    expect(rerunReport.expiredCount).toBe(0);
    expect(rerunReport.affectedIds).toEqual([]);
    expect(rerunReport.preservedCommitmentIds).toEqual([commitment.id]);

    store.dispose();
  });

  it("enforces externalProactiveGate and invokes onExternalProactiveDelivered only upon non-read-only delivery commit", async () => {
    const tmp = mkTmpDir();
    const store = new EmaActivityStore(path.join(tmp, "external-gate.sqlite"));
    const registry = new EmaActivityRegistry();
    const route = { world: "qqbot", channelId: "qqbot:c2c:owner", scope: "qqbot:c2c:owner" };
    let nowMs = Date.parse("2026-12-14T15:00:00+08:00");
    store.recordUserInbound({ ...route, nowMs: nowMs - 2 * 3600_000 });

    let gateDecision: { allow: boolean; reason?: string } = {
      allow: false,
      reason: "kill_switch:proactive_outbound",
    };
    let gateCalls = 0;
    let shouldPost = false;
    let shouldThrowInCallback = false;
    const observedInputs: Array<{ canPostProactive: boolean; policyReason: string }> = [];
    const deliveredEvents: Array<{ momentKind: string; nowMs: number }> = [];

    const scheduler = new EmaActivityScheduler({
      store,
      registry,
      pinnedRoute: route,
      policy: { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, maxConsecutiveUnanswered: 2 },
      now: () => nowMs,
      externalProactiveGate: () => {
        gateCalls += 1;
        return gateDecision;
      },
      onExternalProactiveDelivered: (event) => {
        deliveredEvents.push(event);
        if (shouldThrowInCallback) {
          throw new Error("non-fatal callback error");
        }
      },
      runIdleWakeupInActorSession: async (input) => {
        observedInputs.push({
          canPostProactive: input.canPostProactive,
          policyReason: input.policyReason,
        });
        return {
          acted: true,
          postedProactive: shouldPost,
          messagePreview: shouldPost ? "下午好呀，刚刚路过街角书店想起你。" : undefined,
          summary: "逛了一圈",
        };
      },
    });

    // 1) dryRun: true must NOT invoke externalProactiveGate or onExternalProactiveDelivered
    const dryRes = await scheduler.runTick({ dryRun: true });
    expect(dryRes.policyDecision?.allow).toBe(true);
    expect(gateCalls).toBe(0);
    expect(observedInputs).toHaveLength(0);
    expect(deliveredEvents).toHaveLength(0);

    // 2) Gate blocks proactive delivery with explicit reason
    const blockedRes = await scheduler.runTick({ dryRun: false });
    expect(gateCalls).toBe(1);
    expect(observedInputs[0]).toEqual({
      canPostProactive: false,
      policyReason: "kill_switch:proactive_outbound",
    });
    expect(blockedRes.policyDecision).toEqual({
      allow: false,
      action: "record_as_diary_only",
      reason: "kill_switch:proactive_outbound",
    });
    expect(blockedRes.delivered).toBe(false);
    expect(deliveredEvents).toHaveLength(0);

    // 3) Gate blocks without reason -> fallback reason external_proactive_gate_blocked
    gateDecision = { allow: false };
    const blockedFallbackRes = await scheduler.runTick({ dryRun: false });
    expect(observedInputs[1]).toEqual({
      canPostProactive: false,
      policyReason: "external_proactive_gate_blocked",
    });
    expect(blockedFallbackRes.policyDecision).toEqual({
      allow: false,
      action: "record_as_diary_only",
      reason: "external_proactive_gate_blocked",
    });

    // 4) preview: true with postedProactive: true must NOT fire onExternalProactiveDelivered
    gateDecision = { allow: true };
    shouldPost = true;
    const previewRes = await scheduler.runTick({ preview: true });
    expect(previewRes.delivered).toBe(true);
    expect(deliveredEvents).toHaveLength(0);

    // 5) Live non-read-only tick with delivered === true fires onExternalProactiveDelivered after commit (and tolerates callback throw)
    shouldThrowInCallback = true;
    nowMs += 60_000;
    const liveRes = await scheduler.runTick({ dryRun: false });
    expect(liveRes.delivered).toBe(true);
    expect(observedInputs[3]?.canPostProactive).toBe(true);
    expect(deliveredEvents).toHaveLength(1);
    expect(deliveredEvents[0]?.nowMs).toBe(nowMs);
    expect(typeof deliveredEvents[0]?.momentKind).toBe("string");
    expect(store.getDeliveryStats(nowMs - 86_400_000, nowMs + 86_400_000, route).personaSentTodayCount).toBe(1);

    await scheduler.dispose();
  });

  it("startQuietBoundaryOnly tracks quiet transitions & updatePolicy without starting organic wake timer", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-18T22:59:00+08:00"));
    const dir = mkTmpDir();
    const store = new EmaActivityStore(path.join(dir, "quiet-only.sqlite"));
    const transitions: boolean[] = [];
    let idleCalls = 0;
    const scheduler = new EmaActivityScheduler({
      store,
      registry: new EmaActivityRegistry(),
      pinnedRoute: { world: "qqbot", channelId: "c2c:1", scope: "c2c:1" },
      policy: {
        quietHoursStartMinute: 23 * 60,
        quietHoursEndMinute: 7 * 60,
        timeZone: "Asia/Shanghai",
      },
      now: () => Date.now(),
      onQuietHoursTransition: async ({ inQuietHours }) => {
        transitions.push(inQuietHours);
      },
      runIdleWakeupInActorSession: async () => {
        idleCalls += 1;
        return { acted: false, postedProactive: false };
      },
    });

    try {
      scheduler.startQuietBoundaryOnly();
      scheduler.updatePolicy({ quietHoursEndMinute: 7 * 60 + 15 });
      expect(scheduler.getStatus().running).toBe(false);
      expect(scheduler.getStatus().nextWakeAtMs).toBeNull();

      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(transitions).toEqual([true]);
      await vi.advanceTimersByTimeAsync(8 * 3600_000 + 20 * 60_000);
      expect(transitions).toEqual([true, false]);
      expect(idleCalls).toBe(0);
      expect(scheduler.getStatus().running).toBe(false);
      expect(scheduler.getStatus().nextWakeAtMs).toBeNull();
    } finally {
      await scheduler.disposeAsync();
    }
  });
});
