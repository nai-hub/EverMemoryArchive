import { bindBudgetFixture } from "./budget-fixture.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  EmaActivityStore,
  EmaPersonalMemoStore,
  SimpleEmaRouter,
  ensureEmaGlobalConfig,
  getLocalTimeParts,
  readActivityStoreSnapshot,
  loadOrCreateCognitiveState,
  type CommitmentSpec,
  type CompanionCognitiveState,
  type KernelInvalidationHint,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import { createEmaFormalRoutes } from "../src/routes.js";
import { closeAllKernelStores, getOrCreateKernelStore } from "../src/routes/kernel-world.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { getPersonaChatState } from "../src/services/chat-session.js";
import {
  admitSameDayActionCommitment,
  executeScheduledDailyStepOrLifeStep,
  generateDailyWorldPlan,
  triggerDailyJournalShare,
  triggerProactiveWorldShare,
} from "../src/services/autonomous-life.js";
import { setWorldAssetImageGenRunnerForTests } from "../src/services/world-asset-gen.js";
import type { WorkbenchHost } from "../src/shared.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("Memory & Action Commitment -> Morning Plan -> Execution -> Proactive Share -> Auto-Resolution", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    setWorldAssetImageGenRunnerForTests(null);
    closeAllKernelStores();
    closeAllBudgetLedgers();
    for (const dir of tempRoots.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupEnv(options?: { failHost?: boolean; hostTextFn?: (prompt: string) => string }) {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-commit-flow-"));
    tempRoots.push(dataRoot);
    const globalCfg = ensureEmaGlobalConfig({ dataRoot });

    fs.mkdirSync(path.dirname(globalCfg.world.qqbot!.dbPath), { recursive: true });
    const qdb = new DatabaseSync(globalCfg.world.qqbot!.dbPath);
    qdb.exec(`
      CREATE TABLE IF NOT EXISTS channels (
        channel_id TEXT PRIMARY KEY,
        updated_at INTEGER NOT NULL
      );
    `);
    qdb.prepare(`INSERT INTO channels (channel_id, updated_at) VALUES (?, ?)`).run(
      "qqbot:c2c:TEST_COMMIT_USER",
      Date.now(),
    );
    qdb.close();

    const postedMessages: Array<{ channelId: string; message: string; proactive?: boolean }> = [];
    const router = new SimpleEmaRouter();
    router.serve("/world/qqbot/actions/message.post", async (ctx) => {
      const body = (ctx.body || {}) as { channelId?: string; message?: string; proactive?: boolean };
      postedMessages.push({
        channelId: String(body.channelId || ""),
        message: String(body.message || ""),
        proactive: body.proactive,
      });
      return { ok: true, id: `qq_commit_msg_${postedMessages.length}` };
    });

    const worldHub = {
      router,
      dispose: () => {},
    } as unknown as SharedWorldHub;

    const capturedPrompts: string[] = [];
    let currentFailHost = Boolean(options?.failHost);
    let customHostFn = options?.hostTextFn;

    const host: WorkbenchHost = {
      createSession: async () => ({ sessionId: `sess_${capturedPrompts.length + 1}` }),
      run: async (_sid, inputs) => {
        capturedPrompts.push(inputs[0]?.text || "");
        return { sessionId: `sess_${capturedPrompts.length}`, queued: true };
      },
      sessionResult: async () => {
        if (currentFailHost) {
          return { status: "failed", text: "", error: "simulated_llm_failure" };
        }
        const lastPrompt = capturedPrompts[capturedPrompts.length - 1] || "";
        const text = customHostFn
          ? customHostFn(lastPrompt)
          : lastPrompt.includes("主动 QQ 日常分享")
            ? "刚才按约出门去灯塔广场吹了吹风，海风好舒服呀，回来就想第一时间跟你说！"
            : JSON.stringify({
                plan: [
                  { time: "08:30", placeId: "kitchen", actionId: "action:brew_tea", note: "早上先泡一杯热茶" },
                  { time: "14:00", placeId: "bookshop", actionId: "action:read_book", note: "下午去书店看会书" },
                ],
              });
        return { status: "completed", text, error: null };
      },
    };
    bindBudgetFixture(host.run!);

    const app = createEmaFormalRoutes({ dataRoot, worldHub, host });
    return {
      dataRoot,
      globalCfg,
      worldHub,
      host,
      app,
      postedMessages,
      capturedPrompts,
      setFailHost: (v: boolean) => {
        currentFailHost = v;
      },
      setHostTextFn: (fn: (prompt: string) => string) => {
        customHostFn = fn;
      },
    };
  }

  async function reqJson(
    app: ReturnType<typeof createEmaFormalRoutes>,
    method: string,
    subPath: string,
    body?: unknown,
  ) {
    const res = await app.request(`http://localhost/api/plugins/@local/ema-formal${subPath}`, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json()) as Record<string, any>;
    return { status: res.status, data };
  }

  it("completes the full Saturday commitment -> Sunday plan (LLM + fallback) -> execution -> fulfilled -> QQ share + chat_updated SSE -> resolved lifecycle", async () => {
    const {
      globalCfg,
      worldHub,
      host,
      app,
      postedMessages,
      capturedPrompts,
      setFailHost,
      setHostTextFn,
    } = setupEnv();

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "高性能测试角色",
    });

    const personaDir = path.join(globalCfg.personasDir, "atori");
    const activitiesDbPath = path.join(personaDir, "activities.sqlite");
    const saturdayMs = Date.parse("2026-12-12T16:00:00+08:00");
    const sundayMorningMs = Date.parse("2026-12-13T08:15:00+08:00");
    const sundayDayMs = Date.parse("2026-12-13T10:30:00+08:00");

    // Seed cognitive-state.json with memoryIndex & softThreads + personal-memo.sqlite
    const cogState = loadOrCreateCognitiveState(path.join(personaDir, "cognitive-state.json"), {
      agentId: "ema_formal_atori",
      protagonistName: "主人",
    });
    const patchedState: CompanionCognitiveState = {
      ...cogState,
      memoryIndex: [
        {
          sceneId: "sc_old",
          order: 1,
          chapter: "日常",
          title: "更早的记忆",
          setting: "客厅",
          summary: "不应出现在最近5条里的旧记忆",
          innerOSArc: "平静",
          keyFacts: [],
        },
        ...Array.from({ length: 5 }, (_, idx) => ({
          sceneId: `sc_${idx + 1}`,
          order: idx + 2,
          chapter: "周末",
          title: `周六记忆${idx + 1}`,
          setting: "QQ聊天",
          summary: `周六聊到想在晴天出去看风景第${idx + 1}段`,
          innerOSArc: "期待",
          keyFacts: ["周日出门看风景"],
        })),
      ],
      softThreads: [
        { topic: "更早线索", context: "不应注入的旧线索", updatedAt: "2026-12-10T10:00:00+08:00" },
        { topic: "海边风向标", context: "约定看看广场上的夜光风向标", updatedAt: "2026-12-12T15:00:00+08:00" },
        { topic: "周日天气", context: "周日听说会放晴", updatedAt: "2026-12-12T15:10:00+08:00" },
        { topic: "拍照约定", context: "出门回来后跟主人聊聊感受", updatedAt: "2026-12-12T15:20:00+08:00" },
        { topic: "热茶余温", context: "出门前记得喝点水", updatedAt: "2026-12-12T15:30:00+08:00" },
      ],
      updatedAt: new Date(saturdayMs).toISOString(),
    };
    fs.writeFileSync(path.join(personaDir, "cognitive-state.json"), JSON.stringify(patchedState, null, 2));

    const memoStore = new EmaPersonalMemoStore(path.join(personaDir, "personal-memo.sqlite"));
    memoStore.addItem({
      kind: "todo",
      title: "带小相机出门",
      content: "周日看风景时顺手拍下海边晨光",
      scope: "qqbot:c2c:TEST_COMMIT_USER",
    });
    memoStore.dispose();

    // 1) Saturday: applyD0OpenLoopDelta writes Sunday action_commitment + undated active commitment
    const actStore = new EmaActivityStore(activitiesDbPath);
    const deltaRes = actStore.applyD0OpenLoopDelta({
      batchKey: "sat-commit-batch-1",
      world: "qqbot",
      channelId: "qqbot:c2c:TEST_COMMIT_USER",
      scope: "qqbot:c2c:TEST_COMMIT_USER",
      sourceRef: "archive://L0/sat_chat_1",
      eventTimestampMs: saturdayMs,
      extracted: [
        {
          title: "周日出门看风景",
          summary: "周日天气好的时候去户外看海景吹吹风",
          loopKind: "action_commitment",
          dayOffset: 1, // 2026-12-13 (Sunday)
          placeHint: "outdoor_scenery",
          actionHint: "散步看风景",
          notifyOnComplete: true,
        },
        {
          title: "抽空翻看新书目录",
          summary: "有空的时候顺路去书店看看新书",
          loopKind: "action_commitment",
          placeHint: "bookshop",
          actionHint: "逛书店",
          notifyOnComplete: true,
        },
      ],
      resolvedLoopIds: [],
    });
    expect(deltaRes.applied).toBe(true);
    const commitments = actStore.listActionCommitments();
    expect(commitments).toHaveLength(2);
    const sundayCommitment = commitments.find((c) => c.targetDayDate === "2026-12-13")!;
    const undatedCommitment = commitments.find((c) => c.targetDayDate === null)!;
    expect(sundayCommitment).toBeDefined();
    expect(undatedCommitment).toBeDefined();
    actStore.dispose();

    // 2a) Sunday morning LLM path: prompt injects commitments + memories, safety net auto-fills omitted commitmentId
    const llmPlanRes = await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      nowMs: sundayMorningMs,
    });
    expect(llmPlanRes.ok).toBe(true);
    expect(llmPlanRes.usedModel).toBe(true);
    expect(capturedPrompts).toHaveLength(1);
    const planPrompt = capturedPrompts[0]!;
    expect(planPrompt).toContain("### 今日待履约的约定");
    expect(planPrompt).toContain("### 近期聊天记忆与软线索");
    expect(planPrompt).toContain(`commitmentId="${sundayCommitment.id}"`);
    expect(planPrompt).toContain(`commitmentId="${undatedCommitment.id}"`);
    expect(planPrompt).toContain("lighthouse-square");
    expect(planPrompt).toContain("周六记忆1");
    expect(planPrompt).toContain("周六记忆5");
    expect(planPrompt).not.toContain("不应出现在最近5条里的旧记忆");
    expect(planPrompt).toContain("海边风向标");
    expect(planPrompt).not.toContain("不应注入的旧线索");
    expect(planPrompt).toContain("带小相机出门");

    const sundayItemInLlmPlan = llmPlanRes.plan!.items.find(
      (it) => it.commitmentId === sundayCommitment.id,
    );
    expect(sundayItemInLlmPlan).toBeDefined();
    expect(sundayItemInLlmPlan!.status).toBe("pending");
    expect(sundayItemInLlmPlan!.notifyOnComplete).toBe(true);
    expect(["seaside-pier", "lighthouse-square", "balcony"]).toContain(sundayItemInLlmPlan!.placeId);
    expect(
      llmPlanRes.plan!.items.some(
        (it) => it.commitmentId === undatedCommitment.id && it.status === "pending",
      ),
    ).toBe(true);

    // 2b) Sunday fallback path: even when LLM fails, fallback plan includes outdoor scenery commitment
    setFailHost(true);
    const fbPlanRes = await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      nowMs: sundayMorningMs,
      force: true,
    });
    expect(fbPlanRes.ok).toBe(true);
    expect(fbPlanRes.usedModel).toBe(false);
    const sundayItemInFb = fbPlanRes.plan!.items.find(
      (it) => it.commitmentId === sundayCommitment.id,
    );
    expect(sundayItemInFb).toBeDefined();
    expect(sundayItemInFb!.status).toBe("pending");
    expect(sundayItemInFb!.notifyOnComplete).toBe(true);
    expect(["seaside-pier", "lighthouse-square", "balcony"]).toContain(sundayItemInFb!.placeId);

    // 2c) LLM path where LLM explicitly preserves commitmentId and explicitItems passthrough
    setFailHost(false);
    setHostTextFn((p) => {
      if (p.includes("主动 QQ 日常分享")) {
        return "我刚才照着昨晚答应你的，去灯塔广场散步看风景了，海风吹过来特别舒服！";
      }
      return JSON.stringify({
        plan: [
          {
            time: "08:15",
            placeId: "lighthouse-square",
            actionId: "action:stroll_square",
            note: "履行约定去灯塔广场散步看海景",
            commitmentId: sundayCommitment.id,
            notifyOnComplete: true,
          },
        ],
      });
    });

    const explicitLlmRes = await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      nowMs: sundayMorningMs,
      force: true,
    });
    expect(explicitLlmRes.ok).toBe(true);
    expect(explicitLlmRes.plan!.items[0]?.commitmentId).toBe(sundayCommitment.id);
    expect(explicitLlmRes.plan!.items[0]?.placeId).toBe("lighthouse-square");

    // 3) Sunday execution -> fulfilled -> QQ share -> chat-session.json + chat_updated SSE -> resolved
    const kernelStore = getOrCreateKernelStore(globalCfg);
    const invalidations: KernelInvalidationHint[] = [];
    const unsubscribe = kernelStore.onInvalidate((hint) => {
      invalidations.push(hint);
    });

    try {
      expect(kernelStore.ensurePresence("atori").currentLocationId).toBe("home-living-room");

      const stepRes = executeScheduledDailyStepOrLifeStep("atori", {
        globalCfg,
        personasDir: globalCfg.personasDir,
        worldHub,
        host,
        nowMs: sundayDayMs,
      });
      expect(stepRes.ok).toBe(true);
      expect(stepRes.reason).toBe("daily_plan_executed");
      expect(stepRes.snapshot.opportunity.currentLocation.placeId).toBe("lighthouse-square");
      expect(stepRes.commitmentSharePromise).toBeDefined();

      // Immediately after execution (before share resolves), activities.sqlite is fulfilled ("followed_up")
      const midStore = new EmaActivityStore(activitiesDbPath);
      const midLoop = midStore.getOpenLoop(sundayCommitment.id)!;
      expect(midLoop.status).toBe("followed_up");
      expect(midLoop.fulfilledAtMs).toBe(sundayDayMs);
      expect(midLoop.fulfilledEventId).toBeTruthy();
      midStore.dispose();

      // Await proactive share completion
      const shareRes = await stepRes.commitmentSharePromise!;
      expect(shareRes).toBeDefined();
      expect((shareRes as any).status).toBe("delivered");
      expect(postedMessages).toHaveLength(1);
      expect(postedMessages[0]!.channelId).toBe("qqbot:c2c:TEST_COMMIT_USER");
      expect(postedMessages[0]!.message).toContain("灯塔广场");

      // Share prompt injected the fulfilled commitment
      const sharePrompt = capturedPrompts[capturedPrompts.length - 1]!;
      expect(sharePrompt).toContain("### 今日刚刚兑现的约定");
      expect(sharePrompt).toContain("灯塔广场");

      // Unified chat-session.json updated
      const chat = getPersonaChatState("atori", globalCfg.personasDir);
      expect(
        chat.messages.some(
          (m) =>
            m.world === "qqbot" &&
            m.channel === "qqbot:c2c:TEST_COMMIT_USER" &&
            m.text.includes("灯塔广场"),
        ),
      ).toBe(true);

      // SSE chat_updated invalidation emitted
      expect(
        invalidations.some((h) => h.personaId === "atori" && h.reason === "chat_updated"),
      ).toBe(true);

      // Finally resolved in activities.sqlite
      const finalStore = new EmaActivityStore(activitiesDbPath);
      const finalLoop = finalStore.getOpenLoop(sundayCommitment.id)!;
      expect(finalLoop.status).toBe("resolved");
      finalStore.dispose();
    } finally {
      unsubscribe();
    }
  });

  it("strictly abstains commitmentSharePromise during quietHours or when actor is disabled, preserving fulfilled status for later wakeup share", async () => {
    const { globalCfg, worldHub, host, app, postedMessages, capturedPrompts } = setupEnv({
      hostTextFn: () => "昨晚半夜出门看了看风景，今早醒来第一件事就想分享给你！",
    });

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试角色",
    });

    const personaDir = path.join(globalCfg.personasDir, "atori");
    const activitiesDbPath = path.join(personaDir, "activities.sqlite");
    const saturdayMs = Date.parse("2026-12-12T16:00:00+08:00");
    const sundayQuietMs = Date.parse("2026-12-13T23:45:00+08:00");
    const mondayMorningMs = Date.parse("2026-12-14T09:15:00+08:00");

    const actStore = new EmaActivityStore(activitiesDbPath);
    actStore.applyD0OpenLoopDelta({
      batchKey: "quiet-commit-batch-1",
      world: "qqbot",
      channelId: "qqbot:c2c:TEST_COMMIT_USER",
      scope: "qqbot:c2c:TEST_COMMIT_USER",
      sourceRef: "archive://L0/quiet_1",
      eventTimestampMs: saturdayMs,
      extracted: [
        {
          title: "去阳台看看夜色",
          summary: "周日去阳台吹吹风看夜色",
          loopKind: "action_commitment",
          dayOffset: 1,
          placeHint: "balcony",
          notifyOnComplete: true,
        },
        {
          title: "去广场看看风向标",
          summary: "另一条待测试禁用门禁的约定",
          loopKind: "action_commitment",
          dayOffset: 2,
          placeHint: "lighthouse-square",
          notifyOnComplete: true,
        },
      ],
      resolvedLoopIds: [],
    });
    const loops = actStore.listActionCommitments();
    const quietLoop = loops.find((l) => l.targetDayDate === "2026-12-13")!;
    const disabledLoop = loops.find((l) => l.targetDayDate === "2026-12-14")!;
    actStore.dispose();

    // explicitItems passthrough of commitmentId + notifyOnComplete
    const planRes = await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: Date.parse("2026-12-13T09:00:00+08:00"),
      explicitItems: [
        {
          time: "10:00",
          placeId: "balcony",
          actionId: "interact:obj:rattan-chair",
          note: "在阳台藤椅上看看风景",
          commitmentId: quietLoop.id,
          notifyOnComplete: true,
        },
      ],
    });
    expect(planRes.ok).toBe(true);
    expect(planRes.plan?.items[0]?.commitmentId).toBe(quietLoop.id);
    expect(planRes.plan?.items[0]?.notifyOnComplete).toBe(true);

    // 4a) Execute during quietHours (with ignoreQuietHours on step so activity runs, share still blocked!)
    const quietStep = executeScheduledDailyStepOrLifeStep("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: sundayQuietMs,
      ignoreQuietHours: true,
    });
    expect(quietStep.ok).toBe(true);
    expect(quietStep.commitmentSharePromise).toBeDefined();

    const quietShareRes = await quietStep.commitmentSharePromise!;
    expect((quietShareRes as any).status).toBe("abstained");
    expect((quietShareRes as any).reason).toBe("QUIET_HOURS_ACTIVE");
    expect(postedMessages).toHaveLength(0);

    // Commitment stays fulfilled ("followed_up"), NOT resolved
    const checkStore1 = new EmaActivityStore(activitiesDbPath);
    const afterQuiet = checkStore1.getOpenLoop(quietLoop.id)!;
    expect(afterQuiet.status).toBe("followed_up");
    expect(afterQuiet.fulfilledAtMs).toBe(sundayQuietMs);
    checkStore1.dispose();

    // Later on Monday morning without explicit commitmentContext, triggerProactiveWorldShare picks up onlyFulfilled & resolves it
    const morningShare = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: mondayMorningMs,
    });
    expect(morningShare.status).toBe("delivered");
    expect(postedMessages).toHaveLength(1);
    expect(capturedPrompts[capturedPrompts.length - 1]).toContain("### 今日刚刚兑现的约定");

    const checkStore2 = new EmaActivityStore(activitiesDbPath);
    expect(checkStore2.getOpenLoop(quietLoop.id)?.status).toBe("resolved");

    // 4b) Disabled actor blocks proactive share & preserves fulfilled status
    checkStore2.markCommitmentFulfilled(disabledLoop.id, {
      eventId: "evt_disabled_1",
      summary: "看了灯塔广场风向标",
      nowMs: mondayMorningMs + 60_000,
    });
    checkStore2.dispose();

    const kernelStore = getOrCreateKernelStore(globalCfg);
    kernelStore.setActorEnabled("atori", false);

    const disabledShare = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: mondayMorningMs + 120_000,
      force: true,
      commitmentContext: {
        loopId: disabledLoop.id,
        title: disabledLoop.title,
        fulfilledSummary: "看了灯塔广场风向标",
      },
    });
    expect(disabledShare.status).toBe("abstained");
    expect(disabledShare.reason).toBe("actor_disabled");
    expect(postedMessages).toHaveLength(1);

    const checkStore3 = new EmaActivityStore(activitiesDbPath);
    expect(checkStore3.getOpenLoop(disabledLoop.id)?.status).toBe("followed_up");
    checkStore3.dispose();
  });

  it("shares cooldown & daily cap with EmaActivityStore and syncs delivered shares back to activities.sqlite", async () => {
    const { globalCfg, worldHub, host, app, postedMessages, capturedPrompts } = setupEnv();

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "共享冷却测试角色",
    });

    const personaDir = path.join(globalCfg.personasDir, "atori");
    const activitiesDbPath = path.join(personaDir, "activities.sqlite");
    const channelId = "qqbot:c2c:TEST_COMMIT_USER";
    const route = { world: "qqbot", channelId, scope: channelId };
    const { dayStartMs, dayEndMs } = getLocalTimeParts(Date.now(), "Asia/Shanghai");
    const baseMs = dayStartMs + 10 * 3600_000;

    // Seed a committed world event so triggerProactiveWorldShare has an active candidate
    const kernelStore = getOrCreateKernelStore(globalCfg);
    const presence = kernelStore.ensurePresence("atori");
    kernelStore.submitIntent({
      personaId: "atori",
      actionId: "action:brew_tea",
      idempotencyKey: "shared-cd-evt-1",
      expectedFactToken: presence.factToken,
      note: "早上在客厅泡了一壶热茶",
    });

    // Seed an existing ActivityScheduler proactive delivery 20 minutes before baseMs (within 90m cooldown)
    const firstSentAtMs = baseMs - 20 * 60_000;
    const actStore = new EmaActivityStore(activitiesDbPath);
    actStore.commitProactiveDelivery({
      intentId: "sched_pro_1",
      world: "qqbot",
      channelId,
      scope: channelId,
      activityId: "actor-session-idle-wakeup",
      momentKind: "life_snippet",
      mood: "warm",
      title: "调度器先行问候",
      messagePreview: "早上好呀，刚起来泡了杯茶。",
      diaryNote: "早上好呀，刚起来泡了杯茶。",
      adapterMessageId: "qq_sched_1",
      nowMs: firstSentAtMs,
    });
    actStore.dispose();

    // 1a) Non-forced triggerProactiveWorldShare within minCooldownMinutes -> blocked by SHARED_COOLDOWN_ACTIVE
    const blockedNonForce = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: baseMs,
    });
    expect(blockedNonForce.status).toBe("abstained");
    expect(blockedNonForce.reason).toBe("SHARED_COOLDOWN_ACTIVE");
    expect(postedMessages).toHaveLength(0);
    expect(capturedPrompts).toHaveLength(0);

    // 1b) Force + respectSchedulerCooldown: true -> also blocked by SHARED_COOLDOWN_ACTIVE
    const blockedRespectCooldown = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: baseMs + 60_000,
      force: true,
      respectSchedulerCooldown: true,
    });
    expect(blockedRespectCooldown.status).toBe("abstained");
    expect(blockedRespectCooldown.reason).toBe("SHARED_COOLDOWN_ACTIVE");
    expect(postedMessages).toHaveLength(0);
    expect(capturedPrompts).toHaveLength(0);

    // Simulate user reply after step 1b so targetUnansweredStreak resets to 0 (90m base cooldown)
    const replyStore = new EmaActivityStore(activitiesDbPath);
    replyStore.recordUserInbound({ ...route, nowMs: baseMs + 2 * 60_000 });
    replyStore.dispose();

    // 2) After minCooldownMinutes (95m after firstSentAtMs), triggerProactiveWorldShare delivers
    //    and syncs back to activities.sqlite (updating targetLastSentAtMs & personaSentTodayCount)
    const deliverMs = firstSentAtMs + 95 * 60_000;
    const deliveredShare = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: deliverMs,
    });
    expect(deliveredShare.status).toBe("delivered");
    expect(postedMessages).toHaveLength(1);

    const snapAfterDelivery = readActivityStoreSnapshot(
      activitiesDbPath,
      dayStartMs,
      dayEndMs,
      route,
    );
    expect(snapAfterDelivery.exists).toBe(true);
    expect(snapAfterDelivery.deliveryStats.personaSentTodayCount).toBe(2);
    expect(snapAfterDelivery.deliveryStats.targetLastSentAtMs).toBe(deliverMs);

    // 3) Subsequent non-forced share 5 minutes later (with a fresh event) is blocked by the synced cooldown
    const p2 = kernelStore.ensurePresence("atori");
    kernelStore.submitIntent({
      personaId: "atori",
      actionId: "interact:obj:window-plant",
      idempotencyKey: "shared-cd-evt-2",
      expectedFactToken: p2.factToken,
      note: "顺手给窗台绿植浇了水",
    });
    const blockedAfterSync = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: deliverMs + 5 * 60_000,
    });
    expect(blockedAfterSync.status).toBe("abstained");
    expect(blockedAfterSync.reason).toBe("SHARED_COOLDOWN_ACTIVE");
    expect(postedMessages).toHaveLength(1);

    // 4) Seed deliveries up to dailyProactiveCap (default 4) -> even past cooldown, blocked by SHARED_DAILY_CAP_REACHED
    const capStore = new EmaActivityStore(activitiesDbPath);
    capStore.commitProactiveDelivery({
      intentId: "sched_pro_3",
      world: "qqbot",
      channelId,
      scope: channelId,
      activityId: "actor-session-idle-wakeup",
      momentKind: "life_snippet",
      mood: "warm",
      title: "下午茶提醒",
      messagePreview: "下午记得喝口水。",
      diaryNote: "下午记得喝口水。",
      adapterMessageId: "qq_sched_3",
      nowMs: deliverMs + 10 * 60_000,
    });
    capStore.commitProactiveDelivery({
      intentId: "sched_pro_4",
      world: "qqbot",
      channelId,
      scope: channelId,
      activityId: "actor-session-idle-wakeup",
      momentKind: "life_snippet",
      mood: "warm",
      title: "傍晚散步",
      messagePreview: "傍晚风很舒服。",
      diaryNote: "傍晚风很舒服。",
      adapterMessageId: "qq_sched_4",
      nowMs: deliverMs + 20 * 60_000,
    });
    capStore.dispose();

    const blockedByCap = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: deliverMs + 120 * 60_000,
    });
    expect(blockedByCap.status).toBe("abstained");
    expect(blockedByCap.reason).toBe("SHARED_DAILY_CAP_REACHED");
    expect(postedMessages).toHaveLength(1);
  });

  it("blocks both triggerProactiveWorldShare and non-forced triggerDailyJournalShare with SHARED_UNANSWERED_SUPPRESSED when targetUnansweredStreak = 2 across categories", async () => {
    const { globalCfg, worldHub, host, app, postedMessages, capturedPrompts } = setupEnv();
    let t2iCalls = 0;
    setWorldAssetImageGenRunnerForTests(async () => {
      t2iCalls += 1;
      return {
        pngBytes: TINY_PNG,
        provider: "penguin-go",
        model: "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "跨类别连续未回复抑制测试角色",
    });

    const channelId = "qqbot:c2c:TEST_COMMIT_USER";
    globalCfg.activities = {
      personas: {
        atori: {
          world: "qqbot",
          channelId,
          scope: channelId,
          quietPolicy: { timeZone: "Asia/Shanghai" },
        },
      },
    };

    const personaDir = path.join(globalCfg.personasDir, "atori");
    const activitiesDbPath = path.join(personaDir, "activities.sqlite");
    const { dayStartMs, localTimeText } = getLocalTimeParts(Date.now(), "Asia/Shanghai");
    const dayDate = localTimeText.slice(0, 10);
    const eveningMs = dayStartMs + 21 * 3600_000;

    // Seed a committed world event so triggerProactiveWorldShare reaches the shared gate
    const kernelStore = getOrCreateKernelStore(globalCfg);
    const presence = kernelStore.ensurePresence("atori");
    kernelStore.submitIntent({
      personaId: "atori",
      actionId: "action:brew_tea",
      idempotencyKey: "unanswered-evt-1",
      expectedFactToken: presence.factToken,
      note: "泡了一杯热红茶",
    });

    // Seed 2 unanswered proactive deliveries across different activity categories (well past 180m cooldown)
    const actStore = new EmaActivityStore(activitiesDbPath);
    actStore.commitProactiveDelivery({
      intentId: "cross_cat_1",
      world: "qqbot",
      channelId,
      scope: channelId,
      activityId: "actor-session-idle-wakeup",
      momentKind: "life_snippet",
      mood: "warm",
      title: "早安问候",
      messagePreview: "早上好呀。",
      diaryNote: "早上好呀。",
      adapterMessageId: "qq_cross_1",
      nowMs: eveningMs - 240 * 60_000,
    });
    actStore.commitProactiveDelivery({
      intentId: "cross_cat_2",
      world: "qqbot",
      channelId,
      scope: channelId,
      activityId: "proactive_world_share",
      momentKind: "life_snippet",
      mood: "warm",
      title: "午后分享",
      messagePreview: "下午去书店逛了逛。",
      diaryNote: "下午去书店逛了逛。",
      adapterMessageId: "qq_cross_2",
      nowMs: eveningMs - 200 * 60_000,
    });
    actStore.dispose();

    const shareRes = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: eveningMs,
      isQuietHours: false,
    });
    expect(shareRes.status).toBe("abstained");
    expect(shareRes.reason).toBe("SHARED_UNANSWERED_SUPPRESSED");
    expect(capturedPrompts).toHaveLength(0);
    expect(postedMessages).toHaveLength(0);

    const journalRes = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: eveningMs,
    });
    expect(journalRes.status).toBe("abstained");
    expect(journalRes.reason).toBe("SHARED_UNANSWERED_SUPPRESSED");
    expect(capturedPrompts).toHaveLength(0);
    expect(t2iCalls).toBe(0);
    expect(postedMessages).toHaveLength(0);
    expect(kernelStore.getDailyJournal("atori", dayDate)).toBeNull();
  });

  it("enforces exponential backoff (90 * 2 = 180m) at 120m elapsed when targetUnansweredStreak = 1 for both triggerProactiveWorldShare and non-forced triggerDailyJournalShare", async () => {
    const { globalCfg, worldHub, host, app, postedMessages, capturedPrompts } = setupEnv();
    let t2iCalls = 0;
    setWorldAssetImageGenRunnerForTests(async () => {
      t2iCalls += 1;
      return {
        pngBytes: TINY_PNG,
        provider: "penguin-go",
        model: "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "指数退避冷却测试角色",
    });

    const channelId = "qqbot:c2c:TEST_COMMIT_USER";
    globalCfg.activities = {
      personas: {
        atori: {
          world: "qqbot",
          channelId,
          scope: channelId,
          quietPolicy: { timeZone: "Asia/Shanghai" },
        },
      },
    };

    const personaDir = path.join(globalCfg.personasDir, "atori");
    const activitiesDbPath = path.join(personaDir, "activities.sqlite");
    const { dayStartMs, localTimeText } = getLocalTimeParts(Date.now(), "Asia/Shanghai");
    const dayDate = localTimeText.slice(0, 10);
    const eveningMs = dayStartMs + 21 * 3600_000;

    const kernelStore = getOrCreateKernelStore(globalCfg);
    const presence = kernelStore.ensurePresence("atori");
    kernelStore.submitIntent({
      personaId: "atori",
      actionId: "action:brew_tea",
      idempotencyKey: "backoff-evt-1",
      expectedFactToken: presence.factToken,
      note: "在书桌前点亮了台灯",
    });

    // Seed 1 unanswered delivery 120 minutes before eveningMs (> 90m base cooldown, < 180m backoff)
    const actStore = new EmaActivityStore(activitiesDbPath);
    actStore.commitProactiveDelivery({
      intentId: "backoff_pro_1",
      world: "qqbot",
      channelId,
      scope: channelId,
      activityId: "actor-session-idle-wakeup",
      momentKind: "life_snippet",
      mood: "warm",
      title: "傍晚小记",
      messagePreview: "傍晚的晚霞很漂亮。",
      diaryNote: "傍晚的晚霞很漂亮。",
      adapterMessageId: "qq_backoff_1",
      nowMs: eveningMs - 120 * 60_000,
    });
    actStore.dispose();

    const shareRes = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: eveningMs,
      isQuietHours: false,
    });
    expect(shareRes.status).toBe("abstained");
    expect(shareRes.reason).toBe("SHARED_COOLDOWN_ACTIVE");
    expect(capturedPrompts).toHaveLength(0);
    expect(postedMessages).toHaveLength(0);

    const journalRes = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: eveningMs,
    });
    expect(journalRes.status).toBe("abstained");
    expect(journalRes.reason).toBe("SHARED_COOLDOWN_ACTIVE");
    expect(capturedPrompts).toHaveLength(0);
    expect(t2iCalls).toBe(0);
    expect(postedMessages).toHaveLength(0);
    expect(kernelStore.getDailyJournal("atori", dayDate)).toBeNull();
  });

  it("blocks non-forced triggerDailyJournalShare with SHARED_DAILY_CAP_REACHED (0 LLM / 0 t2i, unclaimed lock) when dailyProactiveCap=4 is reached, while force: true without respectSchedulerCooldown succeeds", async () => {
    const { globalCfg, worldHub, host, app, postedMessages, capturedPrompts } = setupEnv({
      hostTextFn: (prompt) => {
        if (prompt.includes("每日手账")) {
          return JSON.stringify({
            title: "夜晚手账小记",
            shareText: "今天虽然忙碌，但晚上画了张暖暖的小手账想发给你看看。",
            imagePrompt: "Warm Japanese watercolor journal illustration of a cozy desk lamp at night",
          });
        }
        return "ok";
      },
    });
    let t2iCalls = 0;
    setWorldAssetImageGenRunnerForTests(async () => {
      t2iCalls += 1;
      return {
        pngBytes: TINY_PNG,
        provider: "penguin-go",
        model: "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "每日上限与手工强制放行测试角色",
    });

    const channelId = "qqbot:c2c:TEST_COMMIT_USER";
    const route = { world: "qqbot", channelId, scope: channelId };
    globalCfg.activities = {
      personas: {
        atori: {
          world: "qqbot",
          channelId,
          scope: channelId,
          quietPolicy: { timeZone: "Asia/Shanghai" },
        },
      },
    };

    const personaDir = path.join(globalCfg.personasDir, "atori");
    const activitiesDbPath = path.join(personaDir, "activities.sqlite");
    const { dayStartMs, localTimeText } = getLocalTimeParts(Date.now(), "Asia/Shanghai");
    const dayDate = localTimeText.slice(0, 10);
    const eveningMs = dayStartMs + 21 * 3600_000;

    // Seed 4 deliveries today (dailyProactiveCap = 4) and a user reply so only daily cap triggers
    const actStore = new EmaActivityStore(activitiesDbPath);
    for (let i = 1; i <= 4; i += 1) {
      actStore.commitProactiveDelivery({
        intentId: `cap_pro_${i}`,
        world: "qqbot",
        channelId,
        scope: channelId,
        activityId: "actor-session-idle-wakeup",
        momentKind: "life_snippet",
        mood: "warm",
        title: `今日消息${i}`,
        messagePreview: `第${i}条消息`,
        diaryNote: `第${i}条消息`,
        adapterMessageId: `qq_cap_${i}`,
        nowMs: dayStartMs + (8 + i * 2) * 3600_000,
      });
    }
    actStore.recordUserInbound({ ...route, nowMs: dayStartMs + 17 * 3600_000 });
    actStore.dispose();

    const kernelStore = getOrCreateKernelStore(globalCfg);

    // 1) Non-forced triggerDailyJournalShare -> blocked by SHARED_DAILY_CAP_REACHED, 0 LLM / 0 t2i, lock unclaimed
    const blockedRes = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: eveningMs,
    });
    expect(blockedRes.status).toBe("abstained");
    expect(blockedRes.reason).toBe("SHARED_DAILY_CAP_REACHED");
    expect(capturedPrompts).toHaveLength(0);
    expect(t2iCalls).toBe(0);
    expect(postedMessages).toHaveLength(0);
    expect(kernelStore.getDailyJournal("atori", dayDate)).toBeNull();

    // 2) Manual trigger with force: true (without respectSchedulerCooldown) -> still allowed and delivers
    const forcedRes = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: eveningMs + 60_000,
      force: true,
      trigger: "manual_test",
    });
    expect(forcedRes.status).toBe("delivered");
    expect(forcedRes.journal?.status).toBe("delivered");
    expect(capturedPrompts).toHaveLength(1);
    expect(t2iCalls).toBe(1);
    expect(postedMessages).toHaveLength(1);
  });

  it("S5-A (F0/F1): rejects ungrounded salmon purchase admission, blocks stroll/note fake fulfillment, and handles incremental same-day admission with conflict windows", async () => {
    const { globalCfg, worldHub, host, app, postedMessages } = setupEnv();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "S5-A 准入与防伪履约测试",
    });

    const morningMs = Date.parse("2026-12-15T09:00:00+08:00");
    const dayDate = "2026-12-15";
    const kernelStore = getOrCreateKernelStore(globalCfg);
    const personaDir = path.join(globalCfg.personasDir, "atori");
    const activitiesDbPath = path.join(personaDir, "activities.sqlite");

    // Existing daily plan with 1 completed item at 08:30 and 1 pending item at 14:00
    const initialPlanRes = await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: morningMs,
      explicitItems: [
        { time: "08:30", placeId: "kitchen", actionId: "action:brew_tea", note: "早上泡茶" },
        { time: "14:00", placeId: "bookshop", actionId: "action:read_book", note: "下午去书店看书" },
      ],
    });
    expect(initialPlanRes.ok).toBe(true);
    const completedItemId = initialPlanRes.plan!.items[0]!.itemId;
    const finishTea = (tea: NonNullable<typeof initialPlanRes.plan>["items"][number]) => {
      if (kernelStore.ensurePresence("atori").currentLocationId !== "home-living-room") {
        expect(kernelStore.submitDailyPlanStep("atori", dayDate, tea, "home-living-room").accepted).toBe(true);
      }
      expect(kernelStore.submitDailyPlanStep("atori", dayDate, tea, "kitchen").accepted).toBe(true);
      const proof = kernelStore.submitDailyPlanStep("atori", dayDate, tea);
      expect(proof.accepted).toBe(true);
      kernelStore.markDailyPlanItemCompleted("atori", dayDate, tea.itemId, proof.factToken, 1);
      expect(kernelStore.submitIntent({ personaId: "atori", actionId: "move:home-living-room", expectedFactToken: proof.factToken,
        idempotencyKey: `after-tea:${tea.itemId}` }).accepted).toBe(true);
    };
    finishTea(initialPlanRes.plan!.items[0]!);
    kernelStore.tryConsumeTaskBudget({
      naturalKey: `daily-plan:atori:${dayDate}:v1`,
      taskType: "autonomous_life",
      personaId: "atori",
      dayDate,
      delta: { textAttempts: 1, inputTokens: 1000, outputTokens: 200 },
    });

    // F0/F1: Un-grounded salmon commitment -> MUST reject admission and NEVER fallback to lighthouse-square stroll
    const salmonSpec: CommitmentSpec = {
      commitmentId: "commit_salmon_f0",
      actorId: "atori",
      obligationKind: "acquire",
      requiredActionId: "acquire:item:salmon",
      targetLocationId: "market",
      targetItemId: "item:salmon",
      targetDayDate: dayDate,
      requiredEffects: [{ kind: "item_acquired", itemId: "item:salmon" }],
      verificationStatus: "verified_spec",
    };
    const actStore = new EmaActivityStore(activitiesDbPath);
    const salmonLoop = actStore.upsertOpenLoop({
      id: "commit_salmon_f0",
      title: "买三文鱼",
      summary: "去菜市场买三文鱼回来做晚饭",
      scope: "qqbot:c2c:TEST_COMMIT_USER",
      world: "qqbot",
      channelId: "qqbot:c2c:TEST_COMMIT_USER",
      sourceRef: "turn_salmon_1",
      sourceTurnId: "turn_salmon_1",
      loopKind: "action_commitment",
      targetDayDate: dayDate,
      placeHint: "菜市场",
      actionHint: "买三文鱼",
      notifyOnComplete: true,
      commitmentSpecJson: JSON.stringify(salmonSpec),
      verificationStatus: "verified_spec",
    });

    const salmonAdmit = admitSameDayActionCommitment("atori", salmonLoop, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: morningMs,
    });
    expect(salmonAdmit.admitted).toBe(false);
    expect(kernelStore.ensurePresence("atori").currentLocationId).toBe("home-living-room");
    expect(
      salmonAdmit.plan!.items.some((it) => it.commitmentId === salmonLoop.id),
    ).toBe(false);

    // Even if a stroll/interact item with note="买到了三文鱼" is manually injected into daily_plans,
    // executeScheduledDailyStepOrLifeStep MUST NOT fulfill the structured salmon commitment!
    kernelStore.adjudicateAndSaveDailyPlan(
      "atori",
      dayDate,
      [
        {
          scheduledMinute: 10 * 60,
          placeId: "lighthouse-square",
          actionId: "action:stroll_square",
          note: "买到了三文鱼",
          commitmentId: salmonLoop.id,
          notifyOnComplete: true,
        },
      ],
      { source: "fallback", replace: true },
    );
    const fakeStep = executeScheduledDailyStepOrLifeStep("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: Date.parse("2026-12-15T10:30:00+08:00"),
      ignoreQuietHours: true,
    });
    expect(fakeStep.ok).toBe(true);
    expect(fakeStep.commitmentSharePromise).toBeUndefined();
    expect(actStore.getOpenLoop(salmonLoop.id)?.status).toBe("open");
    expect(actStore.getOpenLoop(salmonLoop.id)?.fulfilledAtMs).toBeNull();
    expect(postedMessages).toHaveLength(0);

    // Restore valid plan and test same-day incremental admission + conflict detection
    const restoredPlan = kernelStore.adjudicateAndSaveDailyPlan(
      "atori",
      dayDate,
      [
        { scheduledMinute: 8 * 60 + 30, placeId: "kitchen", actionId: "action:brew_tea", note: "早上泡茶" },
        { scheduledMinute: 14 * 60, placeId: "bookshop", actionId: "action:read_book", note: "下午去书店看书" },
      ],
      { source: "fallback", replace: true },
    );
    finishTea(restoredPlan.items[0]!);

    const balconyLoop = actStore.upsertOpenLoop({
      id: "commit_balcony_same_day",
      title: "去阳台吹风",
      summary: "今天下午去阳台晒晒太阳吹吹风",
      scope: "qqbot:c2c:TEST_COMMIT_USER",
      world: "qqbot",
      channelId: "qqbot:c2c:TEST_COMMIT_USER",
      sourceRef: "turn_balcony_1",
      loopKind: "action_commitment",
      targetDayDate: dayDate,
      placeHint: "balcony",
      actionHint: "阳台散步吹风",
      notifyOnComplete: true,
    });
    actStore.dispose();

    const conflictRes = admitSameDayActionCommitment("atori", balconyLoop, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: morningMs,
      scheduledMinute: 14 * 60,
    });
    expect(conflictRes.admitted).toBe(false);
    expect(conflictRes.reasonCode).toBe("TIME_CONFLICT");
    expect(conflictRes.availableWindows!.length).toBeGreaterThan(0);

    const okAdmit = admitSameDayActionCommitment("atori", balconyLoop, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: morningMs,
      scheduledMinute: conflictRes.availableWindows![0]!.suggestedMinute,
    });
    expect(okAdmit.admitted).toBe(true);
    expect(okAdmit.plan!.items).toHaveLength(3);
    expect(
      okAdmit.plan!.items.find((it) => it.itemId === restoredPlan.items[0]!.itemId)?.status,
    ).toBe("completed");
    expect(
      kernelStore.getTaskBudgetLedger(`daily-plan:atori:${dayDate}:v1`)?.textAttempts,
    ).toBe(1);
  });

  it("S5-A (P1-1 & Outbound Guard): uses deterministic idempotency keys on replay and blocks ungrounded proactive/journal claims while preserving wishes", async () => {
    const { globalCfg, worldHub, host, app, postedMessages } = setupEnv();
    let t2iCalls = 0;
    setWorldAssetImageGenRunnerForTests(async () => {
      t2iCalls += 1;
      return {
        pngBytes: TINY_PNG,
        provider: "penguin-go",
        model: "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "幂等键与出口守卫测试角色",
    });

    const dayDate = "2026-12-15";
    const t1 = Date.parse("2026-12-15T10:00:00+08:00");
    const t2 = Date.parse("2026-12-15T10:05:00+08:00");
    const eveningMs = Date.parse("2026-12-15T21:00:00+08:00");
    const kernelStore = getOrCreateKernelStore(globalCfg);

    const planRes = await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t1,
      explicitItems: [
        { time: "09:30", placeId: "balcony", actionId: "interact:obj:rattan-chair", note: "在阳台藤椅休息" },
      ],
    });
    const itemId = planRes.plan!.items[0]!.itemId;

    // Step 1 executes at t1
    const step1 = executeScheduledDailyStepOrLifeStep("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: t1,
      ignoreQuietHours: true,
    });
    expect(step1.ok).toBe(true);
    expect(step1.receipt?.idempotencyKey).toBe(`plan-exec:${itemId}`);

    // Simulate crash before plan item was marked completed: reset item status to pending, replay at t2 -> MUST return replayed=true!
    const db = (kernelStore as unknown as { db: DatabaseSync }).db;
    const resetItems = kernelStore.getDailyPlan("atori", dayDate)!.items.map((it) => ({
      ...it,
      status: "pending" as const,
    }));
    db.prepare(`UPDATE daily_plans SET items_json = ? WHERE persona_id = ? AND day_date = ?`).run(
      JSON.stringify(resetItems),
      "atori",
      dayDate,
    );
    const eventsBeforeReplay = kernelStore.listTodayCommittedEvents("atori", t2, "Asia/Shanghai").length;

    const stepReplay = executeScheduledDailyStepOrLifeStep("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: t2,
      ignoreQuietHours: true,
    });
    expect(stepReplay.ok).toBe(true);
    expect(stepReplay.receipt?.replayed).toBe(true);
    expect(stepReplay.receipt?.idempotencyKey).toBe(`plan-exec:${itemId}`);
    expect(kernelStore.listTodayCommittedEvents("atori", t2, "Asia/Shanghai").length).toBe(
      eventsBeforeReplay,
    );

    // Outbound guard in triggerProactiveWorldShare: block hallucinated salmon market message
    const blockedShare = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: t2 + 60_000,
      force: true,
      explicitMessage: "刚刚出门去菜市场买到新鲜三文鱼啦！",
    });
    expect(blockedShare.status).toBe("abstained");
    expect(blockedShare.reason).toContain("outbound_claim_blocked");
    expect(postedMessages).toHaveLength(0);

    // Outbound guard in triggerDailyJournalShare: block hallucinated salmon claim before t2i or chat write
    const blockedJournal = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: eveningMs,
      force: true,
      ignoreQuietHours: true,
      explicitDraft: {
        title: "假装买鱼记",
        shareText: "今天去了海鲜市场买到三文鱼，厨房里还放着两条呢。",
        imagePrompt: "salmon on a kitchen counter",
      },
    });
    expect(blockedJournal.status).toBe("abstained");
    expect(blockedJournal.reason).toContain("outbound_claim_blocked");
    expect(t2iCalls).toBe(0);
    expect(postedMessages).toHaveLength(0);
    expect(kernelStore.getDailyJournal("atori", dayDate)?.storyText || "").not.toContain("三文鱼");

    const chat = getPersonaChatState("atori", globalCfg.personasDir);
    expect(chat.messages.some((m) => m.text.includes("三文鱼"))).toBe(false);

    // Subjective wish in proactive share MUST NOT be falsely blocked
    const wishShare = await triggerProactiveWorldShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: t2 + 120_000,
      force: true,
      explicitMessage: "好想吃三文鱼啊，可惜不知道哪里能买，刚才只在阳台吹了吹风。",
    });
    expect(wishShare.status).toBe("delivered");
    expect(postedMessages).toHaveLength(1);
  });
});
