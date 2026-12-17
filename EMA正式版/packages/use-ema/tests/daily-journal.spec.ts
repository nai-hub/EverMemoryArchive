import { bindBudgetFixture } from "./budget-fixture.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  SimpleEmaRouter,
  ensureEmaGlobalConfig,
  getLocalTimeParts,
  type EmaAttachment,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import { createEmaFormalRoutes } from "../src/routes.js";
import {
  closeAllBudgetLedgers,
  getOrCreateBudgetLedgerForPersona,
} from "../src/services/budget-ledger.js";
import { closeAllKernelStores, getOrCreateKernelStore } from "../src/routes/kernel-world.js";
import {
  executeScheduledDailyStepOrLifeStep,
  resolveOrPlanDailyJournalTime,
  triggerDailyJournalShare,
} from "../src/services/autonomous-life.js";
import {
  generateJournalIllustration,
  setWorldAssetImageGenRunnerForTests,
  type ImageGenRunInput,
} from "../src/services/world-asset-gen.js";
import { getPersonaChatState } from "../src/services/chat-session.js";
import type { WorkbenchHost } from "../src/shared.js";

// Valid 1x1 PNG bytes
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("Daily AI-Illustrated Journal & Evening QQ Auto-Share", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    setWorldAssetImageGenRunnerForTests(null);
    closeAllKernelStores();
    closeAllBudgetLedgers();
    for (const dir of tempRoots.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function getTodayCstAnchors() {
    const { localTimeText, dayStartMs } = getLocalTimeParts(Date.now(), "Asia/Shanghai");
    const todayDate = localTimeText.slice(0, 10);
    return {
      todayDate,
      dayStartMs,
      time1500Cst: dayStartMs + 15 * 3600_000,
      time1930Cst: dayStartMs + 19.5 * 3600_000,
      time2200Cst: dayStartMs + 22 * 3600_000,
    };
  }

  function setupTestEnv(options?: { hostReplyText?: string }) {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-daily-journal-"));
    tempRoots.push(dataRoot);
    const globalCfg = ensureEmaGlobalConfig({ dataRoot });

    // Seed qqbot-world.sqlite with a C2C channel
    fs.mkdirSync(path.dirname(globalCfg.world.qqbot!.dbPath), { recursive: true });
    const qdb = new DatabaseSync(globalCfg.world.qqbot!.dbPath);
    qdb.exec(`
      CREATE TABLE IF NOT EXISTS channels (
        channel_id TEXT PRIMARY KEY,
        updated_at INTEGER NOT NULL
      );
    `);
    qdb.prepare(`INSERT INTO channels (channel_id, updated_at) VALUES (?, ?)`).run(
      "qqbot:c2c:JOURNAL_USER_01",
      Date.now(),
    );
    qdb.close();

    const postedMessages: Array<{
      channelId: string;
      message: string;
      proactive?: boolean;
      attachment?: EmaAttachment;
    }> = [];

    const router = new SimpleEmaRouter();
    router.serve("/world/qqbot/actions/message.post", async (ctx) => {
      const body = (ctx.body || {}) as {
        channelId?: string;
        message?: string;
        proactive?: boolean;
        attachment?: EmaAttachment;
      };
      postedMessages.push({
        channelId: String(body.channelId || ""),
        message: String(body.message || ""),
        proactive: body.proactive,
        attachment: body.attachment,
      });
      return {
        ok: true,
        id: `qq_msg_${postedMessages.length}`,
      };
    });

    const worldHub = {
      router,
      dispose: () => {},
    } as unknown as SharedWorldHub;

    const hostCalls: string[] = [];
    const host: WorkbenchHost = {
      createSession: async () => ({ sessionId: "sess_journal_1" }),
      run: async (_sid, inputs) => {
        hostCalls.push(inputs[0]?.text || "");
        return { sessionId: "sess_journal_1", queued: true };
      },
      sessionResult: async () => ({
        status: "completed",
        text:
          options?.hostReplyText ??
          JSON.stringify({
            title: "阳台绿植小记",
            shareText:
              "晚上整理今天的生活记录时，想起下午给窗台绿植浇水还看见了嫩绿新芽，就顺手画了一张手账配图发给你。",
            imagePrompt:
              "Atori looking at fresh green sprouts on a cozy sunny windowsill plant, warm Japanese watercolor journal illustration",
          }),
        error: null,
      }),
    };
    bindBudgetFixture(host.run!);

    const app = createEmaFormalRoutes({ dataRoot, worldHub, host });
    return { dataRoot, globalCfg, worldHub, host, hostCalls, postedMessages, app };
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

  it("does NOT trigger before 20:00, auto-triggers after planned evening time, charges image_gen_journal budget, sends QQ image+text, and stays idempotent", async () => {
    const { todayDate, time1930Cst, time2200Cst } = getTodayCstAnchors();
    const { globalCfg, worldHub, host, hostCalls, postedMessages, app } = setupTestEnv();
    const t2iCalls: ImageGenRunInput[] = [];
    setWorldAssetImageGenRunnerForTests(async (input) => {
      t2iCalls.push(input);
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
      summary: "测试角色",
    });

    // Record a real committed event for today
    const store = getOrCreateKernelStore(globalCfg);
    const opp = store.computeDecisionOpportunity("atori");
    const act = store.submitIntent({
      personaId: "atori",
      actionId: "interact:obj:window-plant",
      idempotencyKey: "journal-evt-1",
      expectedFactToken: opp.factToken,
      note: "给窗台绿植浇水时发现新芽",
    });
    expect(act.accepted).toBe(true);

    // 1. Before 20:00 (19:30 CST):
    // executeScheduledDailyStepOrLifeStep plans evening time (0 LLM) and does NOT trigger share
    const stepBefore20 = executeScheduledDailyStepOrLifeStep("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: time1930Cst,
      ignoreQuietHours: true,
    });
    expect(stepBefore20.dailyJournalPromise).toBeUndefined();

    const directBefore20 = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: time1930Cst,
    });
    expect(directBefore20.status).toBe("abstained");
    expect(directBefore20.reason).toBe("BEFORE_20_00");
    expect(t2iCalls).toHaveLength(0);
    expect(hostCalls).toHaveLength(0);
    expect(postedMessages).toHaveLength(0);

    // Schedule is planned deterministically between 20:05 and 21:45
    const planned = resolveOrPlanDailyJournalTime("atori", {
      globalCfg,
      nowMs: time1930Cst,
    });
    expect(planned.status).toBe("planned");
    expect(planned.dayDate).toBe(todayDate);
    expect(planned.scheduledMinute).toBeGreaterThanOrEqual(1205);
    expect(planned.scheduledMinute).toBeLessThanOrEqual(1305);

    // 2. After 20:00 & past scheduledMinute (22:00 CST):
    // executeScheduledDailyStepOrLifeStep asynchronously triggers daily journal share
    const stepAfter20 = executeScheduledDailyStepOrLifeStep("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: time2200Cst,
    });
    expect(stepAfter20.dailyJournalPromise).toBeDefined();
    const journalOutcome = await stepAfter20.dailyJournalPromise;
    expect(journalOutcome && journalOutcome.status).toBe("delivered");

    // Verify 1 LLM call, 1 t2i call, 1 QQ message with Base64 PNG attachment + proactive=true
    expect(hostCalls).toHaveLength(1);
    // A journal may cite the committed interaction, never promote its free-text note to an observation.
    expect(hostCalls[0]).toContain("与「窗台绿植」互动");
    expect(hostCalls[0]).not.toContain("给窗台绿植浇水时发现新芽");
    expect(t2iCalls).toHaveLength(1);
    expect(t2iCalls[0]?.aspectRatio).toBe("1:1");
    expect(postedMessages).toHaveLength(1);
    expect(postedMessages[0]?.proactive).toBe(true);
    expect(postedMessages[0]?.channelId).toBe("qqbot:c2c:JOURNAL_USER_01");
    expect(postedMessages[0]?.message).toContain("嫩绿新芽");
    expect(postedMessages[0]?.attachment?.kind).toBe("image");
    expect(postedMessages[0]?.attachment?.mimeType).toBe("image/png");
    expect(postedMessages[0]?.attachment?.fileName).toBe(`${todayDate}.png`);
    expect(postedMessages[0]?.attachment?.fileDataBase64).toBeTruthy();
    const decodedPng = Buffer.from(postedMessages[0]!.attachment!.fileDataBase64!, "base64");
    expect(decodedPng.subarray(0, 4).toString("hex")).toBe("89504e47");

    // Verify PNG saved on disk under personas/atori/journals/<todayDate>.png with no leftover tmp files
    const journalsDir = path.join(globalCfg.personasDir, "atori", "journals");
    const savedPngPath = path.join(journalsDir, `${todayDate}.png`);
    expect(fs.existsSync(savedPngPath)).toBe(true);
    expect(fs.readdirSync(journalsDir)).toEqual([`${todayDate}.png`]);

    // Verify image_gen budget ledger charged with image_gen_journal using matching nowMs
    const ledger = getOrCreateBudgetLedgerForPersona("atori", globalCfg.personasDir)!;
    const summary = ledger.getSummary(globalCfg.budget, time2200Cst);
    expect(summary.imageGen.countToday).toBe(1);
    expect(summary.imageGen.todayUsd).toBeCloseTo(0.02, 4);
    expect(summary.imageGen.todayBreakdown.some((b) => b.category === "image_gen_journal")).toBe(true);

    // Verify chat-session.json recorded [手账配图] message
    const chat = getPersonaChatState("atori", globalCfg.personasDir);
    expect(chat.messages.filter((m) => m.text.startsWith("[手账配图]")).length).toBe(1);

    // 3. Same-day idempotency: second execution or manual trigger MUST NOT re-generate or re-send
    const secondStep = executeScheduledDailyStepOrLifeStep("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      nowMs: time2200Cst + 60_000,
    });
    expect(secondStep.dailyJournalPromise).toBeUndefined();

    const secondTrigger = await reqJson(app, "POST", "/kernel/daily-journal/trigger", {
      personaId: "atori",
      force: true,
      nowMs: time2200Cst + 120_000,
    });
    expect(secondTrigger.status).toBe(200);
    expect(secondTrigger.data.ok).toBe(false);
    expect(secondTrigger.data.status).toBe("abstained");
    expect(secondTrigger.data.reason).toBe("already_delivered_today");
    expect(t2iCalls).toHaveLength(1);
    expect(postedMessages).toHaveLength(1);

    // 4. HTTP GET /kernel/daily-journal & GET /kernel/journal/image (binary PNG + traversal block)
    const getListRes = await reqJson(app, "GET", "/kernel/daily-journal?personaId=atori");
    expect(getListRes.status).toBe(200);
    expect(getListRes.data.ok).toBe(true);
    expect(getListRes.data.todayDate).toBe(todayDate);
    expect(getListRes.data.journals.length).toBeGreaterThanOrEqual(1);
    expect(getListRes.data.imageGenSummary.countToday).toBe(1);

    const imgHttpRes = await app.request(
      `http://localhost/api/plugins/@local/ema-formal/kernel/journal/image?personaId=atori&file=${todayDate}.png`,
    );
    expect(imgHttpRes.status).toBe(200);
    expect(imgHttpRes.headers.get("content-type")).toBe("image/png");
    const imgBytes = Buffer.from(await imgHttpRes.arrayBuffer());
    expect(imgBytes.subarray(0, 4).toString("hex")).toBe("89504e47");

    // Traversal & invalid filename blocked with 400
    const traversalRes = await app.request(
      "http://localhost/api/plugins/@local/ema-formal/kernel/journal/image?personaId=atori&file=../persona.toml",
    );
    expect(traversalRes.status).toBe(400);

    const traversalPidRes = await app.request(
      `http://localhost/api/plugins/@local/ema-formal/kernel/journal/image?personaId=../etc&file=${todayDate}.png`,
    );
    expect(traversalPidRes.status).toBe(400);
  });

  it("fails closed when image_gen budget is exceeded or kill_switch is active, never calling t2i or sending fake QQ messages", async () => {
    const { time2200Cst } = getTodayCstAnchors();
    const { globalCfg, worldHub, host, postedMessages, app } = setupTestEnv();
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
      summary: "测试角色",
    });

    // Set imageGenDailyCapUsd to $0.01 (below unit cost $0.02)
    await reqJson(app, "PUT", "/budget", {
      personaId: "atori",
      policy: { imageGenDailyCapUsd: 0.01 },
    });

    const cappedRes = await reqJson(app, "POST", "/kernel/daily-journal/trigger", {
      personaId: "atori",
      force: true,
      ignoreQuietHours: true,
      nowMs: time2200Cst,
    });
    expect(cappedRes.status).toBe(200);
    expect(cappedRes.data.ok).toBe(false);
    expect(cappedRes.data.status).toBe("skipped");
    expect(cappedRes.data.reason).toContain("image_gen_daily_cap_reached");
    expect(cappedRes.data.journal.status).toBe("skipped");
    expect(t2iCalls).toBe(0);
    expect(postedMessages).toHaveLength(0);

    // Restore budget, test kill_switch image_gen
    await reqJson(app, "PUT", "/budget", {
      personaId: "atori",
      policy: { imageGenDailyCapUsd: 0.5 },
    });
    const store = getOrCreateKernelStore(globalCfg);
    store.setKillSwitch("image_gen", true);

    const killedRes = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      force: true,
      ignoreQuietHours: true,
      nowMs: time2200Cst,
    });
    expect(killedRes.status).toBe("abstained");
    expect(killedRes.reason).toBe("kill_switch_blocked");
    expect(t2iCalls).toBe(0);
    expect(postedMessages).toHaveLength(0);
  });

  it("allows same-day retry after delivery abstained (ExecutionGuard settles as failed, not completed) and validates non-PNG payloads cleanly", async () => {
    const { todayDate, time2200Cst } = getTodayCstAnchors();
    const { globalCfg, worldHub, host, postedMessages, app } = setupTestEnv();
    const store = getOrCreateKernelStore(globalCfg);

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试角色",
    });

    // 1. Trigger a delivery-time abstention: toggle qq_proactive ON right as t2i finishes
    // (simulating an in-flight preference pause or kill switch during image generation)
    setWorldAssetImageGenRunnerForTests(async () => {
      store.setKillSwitch("qq_proactive", true);
      return {
        pngBytes: TINY_PNG,
        provider: "penguin-go",
        model: "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    const abstainedRes = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      force: true,
      ignoreQuietHours: true,
      nowMs: time2200Cst,
    });
    expect(abstainedRes.status).toBe("abstained");
    expect(abstainedRes.reason).toBe("kill_switch_blocked");
    expect(abstainedRes.journal?.status).toBe("skipped");
    expect(postedMessages).toHaveLength(0);

    // 2. Lift the kill switch and retry same day -> ExecutionGuard MUST NOT block with ALREADY_COMPLETED!
    store.setKillSwitch("qq_proactive", false);
    setWorldAssetImageGenRunnerForTests(async () => ({
      pngBytes: TINY_PNG,
      provider: "penguin-go",
      model: "gemini-nano-banana-2.1",
      costUsd: 0.02,
    }));

    const retriedRes = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      force: true,
      ignoreQuietHours: true,
      nowMs: time2200Cst + 60_000,
    });
    expect(retriedRes.status).toBe("delivered");
    expect(retriedRes.journal?.status).toBe("delivered");
    expect(postedMessages).toHaveLength(1);

    // 3. Invalid non-PNG payload in generateJournalIllustration fails cleanly without writing corrupt .png
    setWorldAssetImageGenRunnerForTests(async () => ({
      pngBytes: Buffer.from("NOT_A_PNG_PAYLOAD"),
      provider: "penguin-go",
      model: "gemini-nano-banana-2.1",
      costUsd: 0.02,
    }));
    const badImgDate = "2099-01-02";
    const badImgRes = await generateJournalIllustration({
      personaId: "atori",
      dayDate: badImgDate,
      title: "无效图片测试",
      imagePrompt: "test",
      personasDir: globalCfg.personasDir,
      globalCfg,
      nowMs: time2200Cst + 120_000,
    });
    expect(badImgRes.generated).toBe(false);
    if (!badImgRes.generated) {
      expect(badImgRes.skippedReason).toContain("image_postprocess_error");
    }
    expect(
      fs.existsSync(path.join(globalCfg.personasDir, "atori", "journals", `${badImgDate}.png`)),
    ).toBe(false);
  });

  it("validates POST /kernel/daily-journal/schedule (>= 20:00 and outside quiet hours) and supports forced trigger before 20:00", async () => {
    const { time1500Cst } = getTodayCstAnchors();
    const { postedMessages, app } = setupTestEnv();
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
      summary: "测试角色",
    });

    // Reject < 20:00
    const earlySched = await reqJson(app, "POST", "/kernel/daily-journal/schedule", {
      personaId: "atori",
      time: "19:59",
    });
    expect(earlySched.status).toBe(400);

    // Reject inside default quiet hours (23:30 - 08:30)
    const quietSched = await reqJson(app, "POST", "/kernel/daily-journal/schedule", {
      personaId: "atori",
      time: "23:45",
    });
    expect(quietSched.status).toBe(400);

    // Accept valid 21:15
    const validSched = await reqJson(app, "POST", "/kernel/daily-journal/schedule", {
      personaId: "atori",
      time: "21:15",
    });
    expect(validSched.status).toBe(200);
    expect(validSched.data.journal.scheduledMinute).toBe(21 * 60 + 15);
    expect(validSched.data.timeLabel).toBe("21:15");

    // Manual forced trigger before 20:00 (15:00 CST) succeeds once
    const forcedBefore20 = await reqJson(app, "POST", "/kernel/daily-journal/trigger", {
      personaId: "atori",
      force: true,
      nowMs: time1500Cst,
    });
    expect(forcedBefore20.status).toBe(200);
    expect(forcedBefore20.data.ok).toBe(true);
    expect(forcedBefore20.data.status).toBe("delivered");
    expect(t2iCalls).toBe(1);
    expect(postedMessages).toHaveLength(1);
  });

  it("refuses a forced journal before text, image or delivery after 6 daytime textAttempts", async () => {
    const { todayDate, time2200Cst } = getTodayCstAnchors();
    const { globalCfg, worldHub, host, postedMessages, app } = setupTestEnv();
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
      summary: "测试角色",
    });

    const store = getOrCreateKernelStore(globalCfg);
    // Simulate 6 daytime textAttempts already consumed today
    const daytime1 = store.tryConsumeTaskBudget({
      naturalKey: `daytime:auto:${todayDate}`,
      taskType: "autonomous_life",
      personaId: "atori",
      dayDate: todayDate,
      delta: { textAttempts: 6, inputTokens: 6000, outputTokens: 1200 },
    });
    expect(daytime1.allowed).toBe(true);
    expect(daytime1.actorDaily?.textAttempts).toBe(6);

    // Confirm a daytime proactive_candidate is blocked by ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts
    const daytimePro = store.tryConsumeTaskBudget({
      naturalKey: `daytime:pro:${todayDate}`,
      taskType: "proactive_candidate",
      personaId: "atori",
      dayDate: todayDate,
      delta: { textAttempts: 1, inputTokens: 1000, outputTokens: 200 },
    });
    expect(daytimePro.allowed).toBe(false);
    expect(daytimePro.reasonCode).toBe("ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts");

    // Force only overrides the schedule, never the shared budget.
    const res = await triggerDailyJournalShare("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host,
      force: true,
      ignoreQuietHours: true,
      nowMs: time2200Cst,
      trigger: "manual_test",
    });
    expect(res.status).toBe("abstained");
    expect(res.reason).toContain("ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts");
    expect(res.journal?.status).toBe("skipped");
    expect(store.getDailyBudgetTotal(todayDate, "actor:atori")?.textAttempts).toBe(6);
    expect(t2iCalls).toBe(0);
    expect(postedMessages).toHaveLength(0);
  });

  it("supports POST /kernel/topology connect, disconnect, positions clamping, resetLayout, move verification, and strict 400/403/404 validation", async () => {
    const { app } = setupTestEnv();

    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试角色",
    });

    // Invalid payloads -> 400 / 403 / 404
    const nonObjRes = await app.request("http://localhost/api/plugins/@local/ema-formal/kernel/topology", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(["study-desk", "balcony"]),
    });
    expect(nonObjRes.status).toBe(400);

    const badTupleRes = await reqJson(app, "POST", "/kernel/topology", {
      personaId: "atori",
      connect: ["study-desk"],
    });
    expect(badTupleRes.status).toBe(400);

    const badCoordRes = await reqJson(app, "POST", "/kernel/topology", {
      personaId: "atori",
      positions: { "study-desk": [null, 40] },
    });
    expect(badCoordRes.status).toBe(400);

    const selfLoopRes = await reqJson(app, "POST", "/kernel/topology", {
      personaId: "atori",
      connect: ["study-desk", "study-desk"],
    });
    expect(selfLoopRes.status).toBe(400);

    const privateRes = await reqJson(app, "POST", "/kernel/topology", {
      personaId: "atori",
      connect: ["home-living-room", "private-storage"],
    });
    expect(privateRes.status).toBe(403);

    const unknownRes = await reqJson(app, "POST", "/kernel/topology", {
      personaId: "atori",
      connect: ["home-living-room", "does-not-exist"],
    });
    expect(unknownRes.status).toBe(404);

    // Connect study-desk <-> balcony + save clamped positions
    const connectRes = await reqJson(app, "POST", "/kernel/topology", {
      personaId: "atori",
      connect: ["study-desk", "balcony"],
      positions: {
        "study-desk": [110, 2],
        balcony: [-4, 98],
      },
    });
    expect(connectRes.status).toBe(200);
    expect(connectRes.data.ok).toBe(true);
    expect(connectRes.data.minimapLayout).toEqual({
      "study-desk": [95, 8],
      balcony: [5, 92],
    });
    expect(connectRes.data.snapshot.minimapLayout).toEqual({
      "study-desk": [95, 8],
      balcony: [5, 92],
    });

    // Verify move from home-living-room -> study-desk -> balcony uses direct 1-hop path from study-desk to balcony
    const moveToStudy = await reqJson(app, "POST", "/kernel/move-to", {
      personaId: "atori",
      targetLocationId: "study-desk",
    });
    expect(moveToStudy.status).toBe(200);
    expect(moveToStudy.data.path).toEqual(["study-desk"]);

    const moveToBalconyDirect = await reqJson(app, "POST", "/kernel/move-to", {
      personaId: "atori",
      targetLocationId: "balcony",
    });
    expect(moveToBalconyDirect.status).toBe(200);
    expect(moveToBalconyDirect.data.path).toEqual(["balcony"]);

    // Disconnect study-desk <-> balcony -> move back to study-desk now routes via home-living-room (2 hops)
    const disconnectRes = await reqJson(app, "POST", "/kernel/topology", {
      personaId: "atori",
      disconnect: ["study-desk", "balcony"],
    });
    expect(disconnectRes.status).toBe(200);
    expect(
      disconnectRes.data.places.find((p: { placeId: string }) => p.placeId === "study-desk").connections,
    ).not.toContain("balcony");

    const moveBackViaLivingRoom = await reqJson(app, "POST", "/kernel/move-to", {
      personaId: "atori",
      targetLocationId: "study-desk",
    });
    expect(moveBackViaLivingRoom.status).toBe(200);
    expect(moveBackViaLivingRoom.data.path).toEqual(["home-living-room", "study-desk"]);

    // Verify GET /kernel/snapshot preserves minimapLayout, then resetLayout clears it
    const snapBeforeReset = await reqJson(app, "GET", "/kernel/snapshot?id=atori");
    expect(snapBeforeReset.status).toBe(200);
    expect(snapBeforeReset.data.snapshot.minimapLayout).toEqual({
      "study-desk": [95, 8],
      balcony: [5, 92],
    });

    const resetRes = await reqJson(app, "POST", "/kernel/topology", {
      personaId: "atori",
      resetLayout: true,
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.data.minimapLayout).toEqual({});
    expect(resetRes.data.snapshot.minimapLayout).toEqual({});
  });
});
