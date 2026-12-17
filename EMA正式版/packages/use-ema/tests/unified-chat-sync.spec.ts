import { mockBoundedPenguin } from "./budget-fixture.js";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_QUIET_POLICY,
  EmaActivityStore,
  EmaBudgetLedger,
  emptyMetrics,
  ensureEmaGlobalConfig,
  getLocalTimeParts,
  loadOrCreateCognitiveState,
  saveCognitiveState,
} from "@prism-shadow/EverMemoryArchive";
import {
  COMMITMENT_URGENCY_RE,
  buildCompanionChatPrompt,
  buildUnifiedCompanionContext,
  canAffordTrackedProviderCall,
  closeAllKernelStores,
  createCompanionActivityScheduler,
  createCompanionMicroDreamCoordinator,
  createPersona,
  createUseEmaRoutes,
  dispatchWorldDeferElapsedToAgentSession,
  dispatchWorldIdleWakeupToAgentSession,
  dispatchWorldInputToAgentSession,
  getOrCreateKernelStore,
  getPersonaChatState,
  registerCompanionDreamNotifier,
  resolveTrackedModelPricing,
  sendPersonaChatMessage,
  setDataRootOverride,
  setPersonasDirOverride,
  sharedConversationFlowTracker,
  unregisterCompanionDreamNotifier,
} from "../src/index.js";
import { ensureRegisteredPenguinAgent } from "../src/services/chat-session.js";
import { resolvePenguinServerConnection } from "../src/services/model-catalog.js";

describe("Unified QQ & Web Studio Chat Sync (shared queue, session, context, D0, SSE)", () => {
  let tmpRoot = "";
  let server: http.Server | null = null;
  let prevApiUrl: string | undefined;
  let prevApiToken: string | undefined;

  const capturedPrompts: Array<{ sessionId: string; prompt: string }> = [];
  const activeTaskOrder: string[] = [];
  let createdSessionCount = 0;
  let simulateDelayMs = 0;
  let nextReplyMode: "qq" | "web" | "idle" = "qq";
  let onMockIdleReply: (() => void) | null = null;
  let customTaskResponder:
    | ((promptText: string, sRes: http.ServerResponse) => void)
    | null = null;

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-unified-chat-sync-"));
    setDataRootOverride(tmpRoot);
    prevApiUrl = process.env.PENGUIN_API_URL;
    prevApiToken = process.env.PENGUIN_API_TOKEN;

    const streams = new Map<string, http.ServerResponse>();
    const existingSessions = new Set<string>();
    server = http.createServer((req, res) => {
      const url = (req.url || "/").split("?")[0];
      let rawBody = "";
      req.on("data", (chunk) => {
        rawBody += chunk;
      });
      req.on("end", () => {
        if (req.method === "GET" && (url === "/api/models" || /^\/api\/projects\/[^/]+\/models$/.test(url))) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              models: [{ provider: "penguin-go", modelId: "gemini-4-neon", displayName: "Gemini 4 Neon" }],
            }),
          );
          return;
        }
        if (req.method === "POST" && /^\/api\/projects\/[^/]+\/agents$/.test(url)) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (req.method === "POST" && /^\/api\/projects\/[^/]+\/agents\/[^/]+\/sessions$/.test(url)) {
          createdSessionCount += 1;
          const sessionId = `sess-unified-${createdSessionCount}`;
          existingSessions.add(sessionId);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              session: {
                sessionId,
                provider: "penguin-go",
                modelId: "gemini-4-neon",
              },
            }),
          );
          return;
        }
        const getSessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(url);
        if (req.method === "GET" && getSessionMatch) {
          const sid = decodeURIComponent(getSessionMatch[1]);
          if (existingSessions.has(sid)) {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                session: {
                  sessionId: sid,
                  provider: "penguin-go",
                  modelId: "gemini-4-neon",
                  status: "idle",
                },
              }),
            );
          } else {
            res.writeHead(404, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "Not found" }));
          }
          return;
        }
        const switchMatch = /^\/api\/sessions\/([^/]+)\/switch-model$/.exec(url);
        if (req.method === "POST" && switchMatch) {
          const sid = decodeURIComponent(switchMatch[1]);
          const parsed = rawBody ? JSON.parse(rawBody) : {};
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              sessionId: sid,
              provider: parsed.provider || "penguin-go",
              modelId: parsed.modelId || "gemini-4-neon",
            }),
          );
          return;
        }
        if (req.method === "PATCH" && url.startsWith("/api/sessions/")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        const streamMatch = /^\/api\/sessions\/([^/]+)\/stream$/.exec(url);
        if (req.method === "GET" && streamMatch) {
          const sid = decodeURIComponent(streamMatch[1]);
          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-cache",
          });
          res.write('event: server_event\ndata: {"type":"task_state","state":"idle"}\n\n');
          streams.set(sid, res);
          return;
        }
        const taskMatch = /^\/api\/sessions\/([^/]+)\/tasks$/.exec(url);
        if (req.method === "POST" && taskMatch) {
          const sid = decodeURIComponent(taskMatch[1]);
          const parsed = rawBody ? JSON.parse(rawBody) : {};
          const promptText = Array.isArray(parsed?.input)
            ? parsed.input
                .filter((x: any) => x?.type === "text" && typeof x.text === "string")
                .map((x: any) => x.text)
                .join("\n")
            : "";
          capturedPrompts.push({ sessionId: sid, prompt: promptText });
          const isQqTask =
            !promptText.includes('type="idle_wakeup"') &&
            promptText.includes("/world/qqbot/actions/message.post");
          const tag = isQqTask ? "qq" : nextReplyMode;
          activeTaskOrder.push(`start:${tag}`);

          const sRes = streams.get(sid);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));

          const delay = simulateDelayMs > 0 ? simulateDelayMs : 10;
          setTimeout(() => {
            activeTaskOrder.push(`end:${tag}`);
            sRes?.write('event: server_event\ndata: {"type":"task_state","state":"running"}\n\n');
            if (customTaskResponder && sRes) {
              customTaskResponder(promptText, sRes);
            } else if (isQqTask) {
              const cmdJson = JSON.stringify({
                command: 'ema world post /world/qqbot/actions/message.post --channel "qqbot:c2c:u1" --message "QQ收到啦"',
              });
              sRes?.write(
                `data: ${JSON.stringify({
                  origin: [],
                  payload: {
                    type: "tool_call",
                    id: `tc-qq-${Date.now()}`,
                    name: "exec_command",
                    arguments: cmdJson,
                  },
                })}\n\n`,
              );
              sRes?.write(
                `data: ${JSON.stringify({
                  origin: [],
                  payload: {
                    type: "text",
                    role: "assistant",
                    text: "<OS>收到QQ消息了</OS><Action>QQ收到啦</Action>",
                  },
                })}\n\n`,
              );
            } else if (nextReplyMode === "idle") {
              onMockIdleReply?.();
              sRes?.write(
                `data: ${JSON.stringify({
                  origin: [],
                  payload: {
                    type: "text",
                    role: "assistant",
                    text: "<OS>去看看海风栈桥</OS><Action>巡检完成</Action>",
                  },
                })}\n\n`,
              );
            } else {
              sRes?.write(
                `data: ${JSON.stringify({
                  origin: [],
                  payload: {
                    type: "text",
                    role: "assistant",
                    text: "<OS>在网页看到消息了</OS><Action>网页也收到啦</Action>",
                  },
                })}\n\n`,
              );
            }
            sRes?.write('event: server_event\ndata: {"type":"task_state","state":"idle"}\n\n');
            sRes?.end();
          }, delay);
          return;
        }

        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    process.env.PENGUIN_API_URL = `http://127.0.0.1:${addr.port}`;
    process.env.PENGUIN_API_TOKEN = "unified-test-token";
  });

  afterAll(async () => {
    unregisterCompanionDreamNotifier("uni_atori");
    unregisterCompanionDreamNotifier("uni_concurrent");
    unregisterCompanionDreamNotifier("uni_recap");
    unregisterCompanionDreamNotifier("uni_recall");
    unregisterCompanionDreamNotifier("uni_proactive_gate");
    if (prevApiUrl === undefined) delete process.env.PENGUIN_API_URL;
    else process.env.PENGUIN_API_URL = prevApiUrl;
    if (prevApiToken === undefined) delete process.env.PENGUIN_API_TOKEN;
    else process.env.PENGUIN_API_TOKEN = prevApiToken;
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("shares chat-session.json, worldRouteSessionId, unified context, SSE chat_updated (zero plaintext), and urgent D0 notification across QQ and Web Studio", async () => {
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const app = createUseEmaRoutes({ dataRoot: tmpRoot });
    const prefix = "/api/plugins/@local/ema-formal";

    createPersona({ id: "uni_atori", name: "亚托莉", owner: "夏生" }, cfg.personasDir, cfg);

    // Seed TodayPlan, ActiveCommitments (one open + one fulfilled followed_up), and RecentMemory
    const nowMs = Date.now();
    const dayDate = getLocalTimeParts(nowMs, DEFAULT_QUIET_POLICY.timeZone).localTimeText.slice(0, 10);
    const kernelStore = getOrCreateKernelStore(cfg);
    kernelStore.ensurePresence("uni_atori");
    kernelStore.adjudicateAndSaveDailyPlan(
      "uni_atori",
      dayDate,
      [
        {
          scheduledMinute: 510,
          timeLabel: "08:30",
          placeId: "home-living-room",
          actionId: "action:rest",
          note: "在客厅整理工作台",
        },
        {
          scheduledMinute: 840,
          timeLabel: "14:00",
          placeId: "seaside-pier",
          actionId: "action:walk",
          note: "去海风栈桥散步",
        },
      ],
      { source: "fallback", replace: true },
    );

    const activitiesDbPath = path.join(cfg.personasDir, "uni_atori", "activities.sqlite");
    const actStore = new EmaActivityStore(activitiesDbPath);
    try {
      actStore.upsertOpenLoop({
        id: "commit_open_1",
        title: "明天去海风栈桥看风景",
        summary: "答应夏生去海风栈桥看日落再回来分享",
        scope: "qqbot:c2c:u1",
        world: "qqbot",
        channelId: "qqbot:c2c:u1",
        loopKind: "action_commitment",
        targetDayDate: dayDate,
        sourceRef: "turn_seed_1",
        nowMs,
      });
      actStore.upsertOpenLoop({
        id: "commit_done_1",
        title: "看灯塔的云",
        summary: "去灯塔广场看看傍晚的云",
        scope: "qqbot:c2c:u1",
        world: "qqbot",
        channelId: "qqbot:c2c:u1",
        loopKind: "action_commitment",
        targetDayDate: dayDate,
        sourceRef: "turn_seed_2",
        nowMs,
      });
      actStore.markCommitmentFulfilled("commit_done_1", {
        eventId: "ev_lighthouse_1",
        summary: "下午去灯塔广场看到了橘红色的云海",
        nowMs,
      });
    } finally {
      actStore.dispose();
    }

    const statePath = path.join(cfg.personasDir, "uni_atori", "cognitive-state.json");
    const cogState = loadOrCreateCognitiveState({
      statePath,
      agentId: "ema_formal_uni_atori",
      companionName: "亚托莉",
      protagonistName: "夏生",
    });
    cogState.memoryIndex.push({
      sceneId: "scene_mem_1",
      order: 1,
      chapter: "ch1",
      title: "一起吃草莓可丽饼",
      setting: "studio",
      summary: "夏生请我吃了超甜的草莓可丽饼",
      innerOSArc: "好开心",
      keyFacts: ["喜欢草莓可丽饼"],
    });
    cogState.softThreads = [
      {
        topic: "周末海边计划",
        context: "约好一起去看傍晚的海风栈桥",
        updatedAt: new Date(nowMs).toISOString(),
      },
    ];
    saveCognitiveState(statePath, cogState);

    // Subscribe to /kernel/stream SSE and verify zero plaintext leakage
    const sseController = new AbortController();
    const sseRes = await app.request(`${prefix}/kernel/stream`, {
      signal: sseController.signal,
    });
    expect(sseRes.status).toBe(200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    const initialChunk = await reader.read();
    expect(decoder.decode(initialChunk.value)).toContain("retry: 3000");

    // Register D0 dream notifier spy
    const dreamNotifications: Array<{ sessionId: string; opts?: { urgent?: boolean } }> = [];
    registerCompanionDreamNotifier("uni_atori", (sessionId, opts) => {
      dreamNotifications.push({ sessionId, opts });
    });

    const qqSecretText = "QQ_SECRET_PLAINTEXT_9981";
    const webSecretText = "WEB_SECRET_记住明天去海风栈桥看风景_7742";

    // 1) QQ inbound turn
    nextReplyMode = "qq";
    const qqRes = await dispatchWorldInputToAgentSession(
      "uni_atori",
      [
        {
          id: "qq-uni-1",
          world: "qqbot",
          partId: "qqbot:c2c:u1",
          sender: { id: "u1", name: "夏生" },
          content: qqSecretText,
          timestamp: nowMs,
        },
      ],
      cfg.personasDir,
      { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
    );
    expect(qqRes.sessionId).toBe("sess-unified-1");

    let sseBuffer = "";
    const readUntilReason = async (targetReason: string, forbiddenTexts: string[]) => {
      const seen: Array<Record<string, unknown>> = [];
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        while (sseBuffer.includes("\n\n")) {
          const idx = sseBuffer.indexOf("\n\n");
          const frame = sseBuffer.slice(0, idx);
          sseBuffer = sseBuffer.slice(idx + 2);
          for (const bad of forbiddenTexts) {
            expect(frame).not.toContain(bad);
          }
          const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
          if (dataLine) {
            const payload = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
            expect(Object.keys(payload).sort()).toEqual(["factToken", "personaId", "reason", "revision"]);
            expect(payload.personaId).toBe("uni_atori");
            seen.push(payload);
            if (payload.reason === targetReason) {
              return seen;
            }
          }
        }
        const next = await reader.read();
        if (next.done) break;
        sseBuffer += decoder.decode(next.value, { stream: true });
      }
      throw new Error(`Timed out waiting for SSE reason=${targetReason}; seen=${JSON.stringify(seen)}`);
    };

    const qqSseEvents = await readUntilReason("chat_updated", [qqSecretText, "QQ收到啦"]);
    expect(qqSseEvents.some((e) => e.reason === "chat_updated")).toBe(true);

    // 2) Web POST /persona/chat turn (hits urgency keyword -> urgent: true)
    nextReplyMode = "web";
    const webRes = await app.request(`${prefix}/persona/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "uni_atori",
        message: webSecretText,
      }),
    });
    expect(webRes.status).toBe(200);
    const webJson = (await webRes.json()) as any;
    expect(webJson.success).toBe(true);

    const webSseEvents = await readUntilReason("chat_updated", [webSecretText, "网页也收到啦"]);
    expect(webSseEvents.some((e) => e.reason === "chat_updated")).toBe(true);

    sseController.abort();
    await reader.cancel().catch(() => {});

    // Verify both shared the SAME worldRouteSessionId and wrote tagged rows to chat-session.json
    const chat = getPersonaChatState("uni_atori", cfg.personasDir);
    expect(chat.worldRouteSessionId).toBe("sess-unified-1");
    expect(createdSessionCount).toBe(1);

    const qqUserMsg = chat.messages.find((m) => m.id === "qq-uni-1");
    const qqReplyMsg = chat.messages.find((m) => m.role === "companion" && m.text === "QQ收到啦");
    const webUserMsg = chat.messages.find((m) => m.role === "user" && m.text === webSecretText);
    const webReplyMsg = chat.messages.find((m) => m.role === "companion" && m.text === "网页也收到啦");

    expect(qqUserMsg?.world).toBe("qqbot");
    expect(qqReplyMsg?.world).toBe("qqbot");
    expect(webUserMsg?.world).toBe("studio");
    expect(webUserMsg?.channel).toBe("studio:chat:uni_atori");
    expect(webReplyMsg?.world).toBe("studio");
    expect(webReplyMsg?.channel).toBe("studio:chat:uni_atori");

    // Verify both QQ and Web prompts received unified reality, daily plan, active commitments, and memory
    expect(capturedPrompts).toHaveLength(2);
    for (const entry of capturedPrompts) {
      expect(entry.sessionId).toBe("sess-unified-1");
      expect(entry.prompt).toContain("<KernelRealityManifest>");
      expect(entry.prompt).toContain("<TodayPlan>");
      expect(entry.prompt).toContain("08:30");
      expect(entry.prompt).toContain("14:00");
      expect(entry.prompt).toContain("<ActiveCommitments>");
      expect(entry.prompt).toContain("明天去海风栈桥看风景");
      expect(entry.prompt).toContain("<RecentMemory>");
      expect(entry.prompt).toContain("一起吃草莓可丽饼");
      expect(entry.prompt).toContain("周末海边计划");
    }

    // Verify Web chat triggered D0 notification with { urgent: true }
    expect(dreamNotifications).toEqual([
      { sessionId: "sess-unified-1", opts: { urgent: true } },
    ]);

    // 3) Verify idle_wakeup injects <KernelRealityManifest>, <TodayPlan>, and <FulfilledCommitments>
    nextReplyMode = "idle";
    mockBoundedPenguin("gemini-4-neon");
    await dispatchWorldIdleWakeupToAgentSession(
      "uni_atori",
      {
        triggerKind: "idle_wakeup",
        personaId: "uni_atori",
        targetWorld: "qqbot",
        targetChannelId: "qqbot:c2c:u1",
        targetUserName: "夏生",
        nowMs,
      },
      cfg.personasDir,
      { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
    );
    const idlePrompt = capturedPrompts[capturedPrompts.length - 1].prompt;
    expect(idlePrompt).toContain("<KernelRealityManifest>");
    expect(idlePrompt).toContain("<TodayPlan>");
    expect(idlePrompt).toContain("<FulfilledCommitments>");
    expect(idlePrompt).toContain("下午去灯塔广场看到了橘红色的云海");
  });

  it("strictly serializes concurrent sendPersonaChatMessage and dispatchWorldInputToAgentSession via runSerializedPersonaTurn", async () => {
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona({ id: "uni_concurrent", name: "并发测试", owner: "夏生" }, cfg.personasDir, cfg);

    activeTaskOrder.length = 0;
    simulateDelayMs = 45;
    nextReplyMode = "web";

    try {
      const pWeb = sendPersonaChatMessage(
        "uni_concurrent",
        "并发网页第一条",
        undefined,
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      );
      const pQq = dispatchWorldInputToAgentSession(
        "uni_concurrent",
        [
          {
            id: "qq-conc-1",
            world: "qqbot",
            partId: "qqbot:c2c:u1",
            sender: { id: "u1", name: "夏生" },
            content: "并发QQ第二条",
            timestamp: Date.now(),
          },
        ],
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      );

      await Promise.all([pWeb, pQq]);

      // Must be strictly start:web -> end:web -> start:qq -> end:qq (never interleaved!)
      expect(activeTaskOrder).toEqual(["start:web", "end:web", "start:qq", "end:qq"]);

      const chat = getPersonaChatState("uni_concurrent", cfg.personasDir);
      expect(chat.messages.some((m) => m.text === "并发网页第一条")).toBe(true);
      expect(chat.messages.some((m) => m.text === "网页也收到啦")).toBe(true);
      expect(chat.messages.some((m) => m.id === "qq-conc-1" && m.text === "并发QQ第二条")).toBe(true);
      expect(chat.messages.some((m) => m.text === "QQ收到啦")).toBe(true);
    } finally {
      simulateDelayMs = 0;
    }
  });

  it("injects cross-channel 8-turn RecentTurns recap tagged [QQ] and [网页] when rotating into a fresh session", async () => {
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona({ id: "uni_recap", name: "续聊测试", owner: "夏生" }, cfg.personasDir, cfg);

    const beforePromptsLen = capturedPrompts.length;
    nextReplyMode = "web";

    // Seed mixed QQ and Web history in chat-session.json with no active worldRouteSessionId (fresh/rotated session)
    const chat = getPersonaChatState("uni_recap", cfg.personasDir);
    chat.worldRouteSessionId = undefined;
    chat.messages.push(
      {
        id: "hist-qq-1",
        role: "user",
        speaker: "player",
        text: "在QQ说今晚想吃拉面",
        at: new Date().toISOString(),
        world: "qqbot",
        channel: "qqbot:c2c:u1",
        senderId: "u1",
        senderName: "夏生",
      },
      {
        id: "hist-web-1",
        role: "companion",
        speaker: "uni_recap",
        text: "网页这边也记下啦",
        at: new Date().toISOString(),
        world: "studio",
        channel: "studio:chat:uni_recap",
      },
    );
    fs.writeFileSync(
      path.join(cfg.personasDir, "uni_recap", "chat-session.json"),
      JSON.stringify(chat, null, 2),
      "utf8",
    );

    await sendPersonaChatMessage("uni_recap", "那我们走吧", undefined, cfg.personasDir, {
      globalCfg: cfg,
      runtime: { dataRoot: tmpRoot },
    });

    const recapPrompt = capturedPrompts[beforePromptsLen].prompt;
    expect(recapPrompt).toContain("<RecentTurns");
    expect(recapPrompt).toContain('source="[QQ]"');
    expect(recapPrompt).toContain("在QQ说今晚想吃拉面");
    expect(recapPrompt).toContain('source="[网页]"');
    expect(recapPrompt).toContain("网页这边也记下啦");
  });

  it("recalls early keyword L0 memory (sceneId), <KnownWorldPlaces>, and cross-day >5h <TimeGapContext> on both QQ and Web", async () => {
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona({ id: "uni_recall", name: "记忆召回测试", owner: "夏生" }, cfg.personasDir, cfg);

    const nowMs = Date.now();
    const dayStartMs = getLocalTimeParts(nowMs, DEFAULT_QUIET_POLICY.timeZone).dayStartMs;
    const prevCrossDayMs = Math.min(nowMs - 6 * 3600_000, dayStartMs - 10 * 60_000);
    const prevCrossDayIso = new Date(prevCrossDayMs).toISOString();

    const statePath = path.join(cfg.personasDir, "uni_recall", "cognitive-state.json");
    const cogState = loadOrCreateCognitiveState({
      statePath,
      agentId: "ema_formal_uni_recall",
      companionName: "记忆召回测试",
      protagonistName: "夏生",
    });

    cogState.memoryIndex.push({
      sceneId: "scene_ski_early",
      order: 1,
      chapter: "ch1",
      title: "初冬去北岭滑雪场",
      setting: "snow-mountain",
      summary: "和夏生第一次去北岭滑雪场试滑单板，摔进雪堆里笑个不停",
      innerOSArc: "手脚冰凉但心里暖烘烘的",
      keyFacts: ["北岭滑雪场", "单板初体验"],
    });
    for (let i = 2; i <= 12; i++) {
      cogState.memoryIndex.push({
        sceneId: `scene_daily_${i}`,
        order: i,
        chapter: "ch2",
        title: `日常琐事第${i}天`,
        setting: "town",
        summary: `在小镇便利店买了热饮并整理书桌 (${i})`,
        innerOSArc: "平静的一天",
        keyFacts: [`琐事${i}`],
      });
    }
    cogState.l1MemoryIndex.push({
      epochId: "epoch_winter_1",
      order: 1,
      title: "初冬海湾与雪山篇",
      timeSpan: "ch1-ch2",
      sourceSceneIds: ["scene_ski_early"],
      summary: "一起经历过北岭滑雪场与海边散步的冬日记忆",
      emotionalEvolutionArc: "越来越默契",
      consolidatedKeyFacts: ["去过北岭滑雪场"],
    });
    saveCognitiveState(statePath, cogState);

    const chatPath = path.join(cfg.personasDir, "uni_recall", "chat-session.json");
    const seedCrossDayHistory = () => {
      const chat = getPersonaChatState("uni_recall", cfg.personasDir);
      chat.messages = [
        {
          id: "hist-prev-day-1",
          role: "user",
          speaker: "player",
          text: "昨天先睡啦",
          at: prevCrossDayIso,
          world: "qqbot",
          channel: "qqbot:c2c:u1",
          senderId: "u1",
          senderName: "夏生",
        },
      ];
      fs.writeFileSync(chatPath, JSON.stringify(chat, null, 2), "utf8");
    };

    // 1) QQ inbound mentioning "滑雪场" after >5h and cross-day gap
    seedCrossDayHistory();
    const qqPromptIdx = capturedPrompts.length;
    nextReplyMode = "qq";
    await dispatchWorldInputToAgentSession(
      "uni_recall",
      [
        {
          id: "qq-recall-1",
          world: "qqbot",
          partId: "qqbot:c2c:u1",
          sender: { id: "u1", name: "夏生" },
          content: "还记得上次去滑雪场的事吗",
          timestamp: nowMs,
        },
      ],
      cfg.personasDir,
      { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
    );
    const qqPrompt = capturedPrompts[qqPromptIdx].prompt;
    expect(qqPrompt).toContain("<RecentMemory>");
    expect(qqPrompt).toContain("scene_ski_early");
    expect(qqPrompt).toContain("滑雪场");
    expect(qqPrompt).toContain("<KnownWorldPlaces>");
    expect(qqPrompt).toContain("<TimeGapContext>");
    expect(qqPrompt).toContain("距离上一条对话已过去");

    // 2) Web chat mentioning "滑雪场" after >5h and cross-day gap
    seedCrossDayHistory();
    const webPromptIdx = capturedPrompts.length;
    nextReplyMode = "web";
    await sendPersonaChatMessage("uni_recall", "冬天想再去一次滑雪场", undefined, cfg.personasDir, {
      globalCfg: cfg,
      runtime: { dataRoot: tmpRoot },
    });
    const webPrompt = capturedPrompts[webPromptIdx].prompt;
    expect(webPrompt).toContain("<RecentMemory>");
    expect(webPrompt).toContain("scene_ski_early");
    expect(webPrompt).toContain("滑雪场");
    expect(webPrompt).toContain("<KnownWorldPlaces>");
    expect(webPrompt).toContain("<TimeGapContext>");
    expect(webPrompt).toContain("距离上一条对话已过去");
  });

  it("syncs externalProactiveGate (blocks 7d consecutive_unanswered pause) and onExternalProactiveDelivered (updates Kernel consecutiveUnanswered)", async () => {
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona(
      { id: "uni_proactive_gate", name: "主动总闸测试", owner: "夏生" },
      cfg.personasDir,
      cfg,
    );
    const fixedNowMs = 1797235200000;
    cfg.activities = {
      ...cfg.activities,
      personas: {
        ...cfg.activities?.personas,
        uni_proactive_gate: {
          world: "qqbot",
          channelId: "qqbot:c2c:u1",
          scope: "qqbot:c2c:u1",
        },
      },
    };

    const kernelStore = getOrCreateKernelStore(cfg);
    kernelStore.ensurePresence("uni_proactive_gate");
    kernelStore.recordProactiveReplyOutcome(
      "uni_proactive_gate",
      "life_share",
      "unanswered",
      fixedNowMs - 10_000,
    );
    const pausedPref = kernelStore.recordProactiveReplyOutcome(
      "uni_proactive_gate",
      "life_share",
      "unanswered",
      fixedNowMs - 5_000,
    );
    expect(pausedPref.pauseReason).toBe("consecutive_unanswered_7d");
    expect(pausedPref.pausedUntilMs).toBeGreaterThan(fixedNowMs);

    let mockWorldReplyCount = 0;
    const mockWorldHub = {
      router: {
        read: async (route: string) => {
          if (route === "/world/qqbot/status") {
            return { replyCount: mockWorldReplyCount };
          }
          return {};
        },
      },
    } as any;

    mockBoundedPenguin("gemini-4-neon");
    const scheduler = createCompanionActivityScheduler({
      personaId: "uni_proactive_gate",
      personasDir: cfg.personasDir,
      globalCfg: cfg,
      runtime: { dataRoot: tmpRoot, worldHub: mockWorldHub },
      policy: {
        timeZone: "Asia/Shanghai",
        quietHoursStartMinute: 0,
        quietHoursEndMinute: 0,
        minCooldownMinutes: 90,
        maxConsecutiveUnanswered: 2,
      },
      now: () => fixedNowMs,
    });

    try {
      scheduler.recordUserInbound({
        world: "qqbot",
        channelId: "qqbot:c2c:u1",
        scope: "qqbot:c2c:u1",
        nowMs: fixedNowMs - 2 * 3600_000,
      });

      // 1) externalProactiveGate intercepts 7d pause with 0 LLM calls
      const promptCountBeforeBlock = capturedPrompts.length;
      const blockedRes = await scheduler.runTick({ dryRun: false });
      expect(blockedRes.policyDecision?.allow).toBe(false);
      expect(blockedRes.policyDecision?.reason).toBe("consecutive_unanswered_7d");
      expect(blockedRes.delivered).toBe(false);
      expect(blockedRes.deliveryOutcome?.status).toBe("abstained");
      expect(scheduler.getStatus().lastTick?.deliveryStatus).toBe("abstained");
      expect(capturedPrompts.length).toBe(promptCountBeforeBlock);

      // 2) Web chat user reply resets all proactive categories cleanly
      nextReplyMode = "web";
      await sendPersonaChatMessage("uni_proactive_gate", "我回来啦", undefined, cfg.personasDir, {
        globalCfg: cfg,
        runtime: { dataRoot: tmpRoot },
      });
      const afterResetPref = kernelStore
        .getProactivePreferences("uni_proactive_gate")
        .find((p) => p.category === "life_share")!;
      expect(afterResetPref.consecutiveUnanswered).toBe(0);
      expect(afterResetPref.pausedUntilMs).toBeNull();

      // 3) Live proactive delivery invokes onExternalProactiveDelivered and updates Kernel consecutiveUnanswered
      nextReplyMode = "idle";
      onMockIdleReply = () => {
        mockWorldReplyCount += 1;
      };
      const liveRes = await scheduler.runTick({ dryRun: false });
      expect(liveRes.policyDecision?.allow).toBe(true);
      expect(liveRes.delivered).toBe(true);

      const lifeAfterDeliver = kernelStore
        .getProactivePreferences("uni_proactive_gate")
        .find((p) => p.category === "life_share")!;
      expect(lifeAfterDeliver.consecutiveUnanswered).toBe(1);
    } finally {
      onMockIdleReply = null;
      await scheduler.dispose();
    }
  });

  it("maps seeking_input to life_share, blocks user_checkin pause symmetrically, and gracefully abstains on direct idle wakeup when life_share is paused", async () => {
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona(
      { id: "uni_proactive_sym", name: "主动对称闭环测试", owner: "夏生" },
      cfg.personasDir,
      cfg,
    );
    // 1797235200000 + 3600_000 => seed = 499233 (499233 % 4 === 1 => selectProactiveMoment chooses "seeking_input")
    const seekingNowMs = 1797235200000 + 3600_000;
    let currentNowMs = seekingNowMs;
    cfg.activities = {
      ...cfg.activities,
      personas: {
        ...cfg.activities?.personas,
        uni_proactive_sym: {
          world: "qqbot",
          channelId: "qqbot:c2c:u1",
          scope: "qqbot:c2c:u1",
        },
      },
    };

    const kernelStore = getOrCreateKernelStore(cfg);
    kernelStore.ensurePresence("uni_proactive_sym");

    let mockWorldReplyCount = 0;
    const mockWorldHub = {
      router: {
        read: async (route: string) => {
          if (route === "/world/qqbot/status") {
            return { replyCount: mockWorldReplyCount };
          }
          return {};
        },
      },
    } as any;

    mockBoundedPenguin("gemini-4-neon");
    const scheduler = createCompanionActivityScheduler({
      personaId: "uni_proactive_sym",
      personasDir: cfg.personasDir,
      globalCfg: cfg,
      runtime: { dataRoot: tmpRoot, worldHub: mockWorldHub },
      policy: {
        timeZone: "Asia/Shanghai",
        quietHoursStartMinute: 0,
        quietHoursEndMinute: 0,
        minCooldownMinutes: 90,
        maxConsecutiveUnanswered: 2,
      },
      now: () => currentNowMs,
    });

    try {
      scheduler.recordUserInbound({
        world: "qqbot",
        channelId: "qqbot:c2c:u1",
        scope: "qqbot:c2c:u1",
        nowMs: seekingNowMs - 2 * 3600_000,
      });

      // 1) seeking_input delivery updates life_share.consecutiveUnanswered (NOT social_chat)
      nextReplyMode = "idle";
      onMockIdleReply = () => {
        mockWorldReplyCount += 1;
      };
      const seekRes = await scheduler.runTick({ dryRun: false });
      expect(seekRes.delivered).toBe(true);
      expect(seekRes.journalEntry?.title).toBe("自主陪伴 · seeking_input");

      const prefsAfterSeek = kernelStore.getProactivePreferences("uni_proactive_sym");
      const lifeAfterSeek = prefsAfterSeek.find((p) => p.category === "life_share")!;
      const socialAfterSeek = prefsAfterSeek.find((p) => p.category === "social_chat")!;
      expect(lifeAfterSeek.consecutiveUnanswered).toBe(1);
      expect(socialAfterSeek.consecutiveUnanswered).toBe(0);

      // Reset preferences cleanly, then pause ONLY user_checkin (consecutive_unanswered_7d)
      kernelStore.recordProactiveReplyOutcome("uni_proactive_sym", "life_share", "user_replied", seekingNowMs + 1_000);
      kernelStore.recordProactiveReplyOutcome("uni_proactive_sym", "user_checkin", "unanswered", seekingNowMs + 2_000);
      const pausedUserCheckin = kernelStore.recordProactiveReplyOutcome(
        "uni_proactive_sym",
        "user_checkin",
        "unanswered",
        seekingNowMs + 3_000,
      );
      expect(pausedUserCheckin.pauseReason).toBe("consecutive_unanswered_7d");

      const lifeBeforeCheckinBlock = kernelStore
        .getProactivePreferences("uni_proactive_sym")
        .find((p) => p.category === "life_share")!;
      expect(lifeBeforeCheckinBlock.pausedUntilMs).toBeNull();

      // Advance past 180m proactive cooldown so policy reaches externalProactiveGate
      currentNowMs += 4 * 3600_000;
      // 2) externalProactiveGate intercepts user_checkin pause with allow: false, 0 LLM calls, status: abstained
      onMockIdleReply = null;
      const promptsBeforeCheckinBlock = capturedPrompts.length;
      const checkinBlockedRes = await scheduler.runTick({ dryRun: false });
      expect(checkinBlockedRes.policyDecision?.allow).toBe(false);
      expect(checkinBlockedRes.policyDecision?.reason).toBe("consecutive_unanswered_7d");
      expect(checkinBlockedRes.delivered).toBe(false);
      expect(checkinBlockedRes.deliveryOutcome?.status).toBe("abstained");
      expect(scheduler.getStatus().lastTick?.deliveryStatus).toBe("abstained");
      expect(capturedPrompts.length).toBe(promptsBeforeCheckinBlock);

      // 3) Direct dispatchWorldIdleWakeupToAgentSession when life_share is paused returns gracefully without throwing
      kernelStore.recordProactiveReplyOutcome("uni_proactive_sym", "user_checkin", "user_replied", seekingNowMs + 4_000);
      kernelStore.recordProactiveReplyOutcome("uni_proactive_sym", "life_share", "unanswered", seekingNowMs + 5_000);
      kernelStore.recordProactiveReplyOutcome("uni_proactive_sym", "life_share", "unanswered", seekingNowMs + 6_000);

      const promptsBeforeDirect = capturedPrompts.length;
      const directOutcome = await dispatchWorldIdleWakeupToAgentSession(
        "uni_proactive_sym",
        {
          nowMs: seekingNowMs,
          localTimeText: "2026-12-14 17:00",
          dayOfWeek: "周一",
          targetWorld: "qqbot",
          targetChannelId: "qqbot:c2c:u1",
          targetScope: "qqbot:c2c:u1",
          hoursSinceLastUserMessage: 2,
          canPostProactive: true,
          policyReason: "manual_test",
          dueOpenLoops: [],
          upcomingOpenLoops: [],
          preview: false,
        },
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot, worldHub: mockWorldHub } },
      );
      expect(directOutcome.postedProactive).toBe(false);
      expect(directOutcome.acted).toBe(false);
      expect(directOutcome.replyText).toBe("");
      expect(directOutcome.messagePreview).toBe("");
      expect(directOutcome.summary).toBe("proactive_preference_blocked");
      expect(capturedPrompts.length).toBe(promptsBeforeDirect);
    } finally {
      onMockIdleReply = null;
      await scheduler.dispose();
    }
  });

  it("truncates recentMemoryContext on complete line boundaries without slicing mid-line", () => {
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona(
      { id: "uni_mem_lines", name: "记忆行截断测试", owner: "夏生" },
      cfg.personasDir,
      cfg,
    );
    const statePath = path.join(cfg.personasDir, "uni_mem_lines", "cognitive-state.json");
    const cogState = loadOrCreateCognitiveState(statePath);
    for (let i = 1; i <= 10; i++) {
      cogState.memoryIndex.push({
        sceneId: `scene_line_${i}`,
        order: i,
        chapter: "ch1",
        title: `海边测试场景标题编号${i}`,
        setting: "beach",
        summary: `这是一段用来测试按行截断边界的完整记忆摘要内容编号${i}，确保任何一条记忆行都不会在结尾处被拦腰截断而丢失完整语义。END_${i}`,
        innerOSArc: "平静",
        keyFacts: [`海边${i}`],
      });
    }
    cogState.softThreads ??= [];
    for (let i = 1; i <= 4; i++) {
      cogState.softThreads.push({
        topic: `海边线索话题${i}`,
        context: `这是一段用来填充超过一千两百字符的线索上下文说明编号${i}，必须完整保留或整行跳过。THREAD_END_${i}`,
        updatedAt: new Date().toISOString(),
      });
    }
    saveCognitiveState(statePath, cogState);

    const ctx = buildUnifiedCompanionContext("uni_mem_lines", cfg.personasDir, cfg, Date.now(), {
      queryText: "海边",
    });
    expect(ctx.recentMemoryContext.length).toBeGreaterThan(0);
    expect(ctx.recentMemoryContext.length).toBeLessThanOrEqual(1200);
    const lines = ctx.recentMemoryContext.split("\n");
    for (const line of lines) {
      expect(line).toMatch(/(?:END_\d+|THREAD_END_\d+)$/);
    }
  });

  it("isolates resolvePenguinServerConnection without server.lock and self-heals 409 missing system_config.yaml without deleting agent files", async () => {
    const savedUrl = process.env.PENGUIN_API_URL;
    delete process.env.PENGUIN_API_URL;
    try {
      expect(resolvePenguinServerConnection(tmpRoot).baseUrl).toBe("http://127.0.0.1:0");
      process.env.PENGUIN_API_URL = "http://localhost:7364";
      expect(resolvePenguinServerConnection(tmpRoot).baseUrl).toBe("http://127.0.0.1:0");
    } finally {
      if (savedUrl !== undefined) process.env.PENGUIN_API_URL = savedUrl;
      else delete process.env.PENGUIN_API_URL;
    }

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const app = createUseEmaRoutes({ dataRoot: tmpRoot });
    await app.request("/api/plugins/@local/ema-formal/persona/create", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "heal_me", name: "自愈测试", owner: "主人" }),
    });

    let postCalls = 0;
    let deleteCalls = 0;
    const fakeSrv = http.createServer((req, res) => {
      if (req.method === "POST" && req.url?.includes("/agents")) {
        postCalls += 1;
        setTimeout(() => {
          res.writeHead(409, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { code: "agent_exists" } }));
        }, 30);
        return;
      }
      if (req.method === "DELETE") {
        deleteCalls += 1;
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => fakeSrv.listen(0, "127.0.0.1", r));
    const savedApiUrlForHeal = process.env.PENGUIN_API_URL;
    delete process.env.PENGUIN_API_URL;
    try {
      const port = (fakeSrv.address() as { port: number }).port;
      fs.writeFileSync(path.join(tmpRoot, "server.lock"), JSON.stringify({ port }));
      const stateDir = path.join(cfg.appDataDir, "agents", "ema_formal_heal_me", "agent_state");
      fs.rmSync(path.join(stateDir, "system_config.yaml"), { force: true });
      fs.writeFileSync(path.join(stateDir, "keep_me.txt"), "safe", "utf8");

      await Promise.all([
        ensureRegisteredPenguinAgent("heal_me", "自愈测试", cfg.personasDir, cfg, { dataRoot: tmpRoot }, "default_project"),
        ensureRegisteredPenguinAgent("heal_me", "自愈测试", cfg.personasDir, cfg, { dataRoot: tmpRoot }, "default_project"),
      ]);

      expect(postCalls).toBe(1);
      expect(deleteCalls).toBe(0);
      expect(fs.existsSync(path.join(stateDir, "system_config.yaml"))).toBe(true);
      expect(fs.existsSync(path.join(stateDir, "keep_me.txt"))).toBe(true);
      expect(fs.readFileSync(path.join(stateDir, "system_config.yaml"), "utf8")).toContain("mode: discard");
      expect(fs.readFileSync(path.join(stateDir, "AGENTS.md"), "utf8")).toContain("自愈测试");
    } finally {
      if (savedApiUrlForHeal !== undefined) process.env.PENGUIN_API_URL = savedApiUrlForHeal;
      await new Promise<void>((r) => fakeSrv.close(() => r()));
    }
  });

  it("S5 A02: injects decoupled read-only communication rules in buildCompanionChatPrompt and overwrites stale agent SKILL.md on version change", async () => {
    fs.rmSync(path.join(tmpRoot, "server.lock"), { force: true });
    const prompt = buildCompanionChatPrompt({
      charName: "亚托莉",
      history: [],
      currentBatch: [
        {
          id: "m_a02",
          world: "studio",
          partId: "studio:chat:atori",
          sender: { id: "player", name: "夏生" },
          content: "好想吃三文鱼啊",
          timestamp: Date.UTC(2026, 11, 15, 11, 0, 0),
        },
      ],
      nowMs: Date.UTC(2026, 11, 15, 11, 0, 0),
    });
    expect(prompt).toContain("通信窗口");
    expect(prompt).toContain("不直接执行");
    expect(prompt).toContain("<KnownWorldPlaces>");
    expect(prompt).not.toContain("ema world kernel move");
    expect(prompt).not.toContain("ema world kernel status");
    expect(prompt).not.toContain("ema world kernel interact");

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona(
      { id: "s5_skill_sync", name: "技能同步测试", owner: "夏生" },
      cfg.personasDir,
      cfg,
    );
    const skillDst = path.join(
      cfg.appDataDir,
      "agents",
      "ema_formal_s5_skill_sync",
      "agent_state",
      "skills",
      "ema-formal-world",
      "SKILL.md",
    );
    // Simulate older skill version on disk
    fs.writeFileSync(skillDst, "---\nname: ema-formal-world\nversion: 2026.12.10.1\n---\nOLD_SKILL", "utf8");
    await ensureRegisteredPenguinAgent(
      "s5_skill_sync",
      "技能同步测试",
      cfg.personasDir,
      cfg,
      { dataRoot: tmpRoot },
      "default_project",
    );
    const updatedSkill = fs.readFileSync(skillDst, "utf8");
    expect(updatedSkill).not.toContain("OLD_SKILL");
    expect(updatedSkill).toContain("2026.12.18.1");
    expect(updatedSkill).toContain("通信窗口只读与生活引擎解耦");
    expect(updatedSkill).toContain("独立三层生活引擎");
    expect(updatedSkill).toContain("<KnownWorldPlaces>");
  });

  it("S5 A05: blocks ungrounded salmon and cross-bubble/stage-bracket splits across Web Studio, QQ, defer, and idle exits with 0 extra LLM calls while preserving wishes/negations", async () => {
    fs.rmSync(path.join(tmpRoot, "server.lock"), { force: true });
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona(
      { id: "s5_exit_guard", name: "出口守卫亚托莉", owner: "夏生" },
      cfg.personasDir,
      cfg,
    );
    const personaDir = path.join(cfg.personasDir, "s5_exit_guard");

    try {
      // 1. No-source salmon claim in sendPersonaChatMessage -> blocked, safeFallbackText returned & persisted, 0 extra LLM calls
      customTaskResponder = (_prompt, sRes) => {
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: {
              type: "text",
              role: "assistant",
              text: "<OS>我去菜市场买了三文鱼</OS><Action>我刚刚去菜市场买了两条新鲜三文鱼回来！</Action>",
            },
          })}\n\n`,
        );
      };
      const promptsBefore1 = capturedPrompts.length;
      const salmonRes = await sendPersonaChatMessage(
        "s5_exit_guard",
        "今晚想吃三文鱼",
        undefined,
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      );
      expect(capturedPrompts.length - promptsBefore1).toBe(1);
      expect(salmonRes.reply.text).not.toContain("菜市场");
      expect(salmonRes.reply.text).not.toContain("买了两条新鲜三文鱼");
      expect(salmonRes.reply.text).toMatch(/还不清楚|还没/);
      const persisted1 = fs.readFileSync(path.join(personaDir, "chat-session.json"), "utf8");
      expect(persisted1).not.toContain("菜市场");
      expect(persisted1).not.toContain("买了两条新鲜三文鱼");

      // 2. Cross-bubble splitting in sendPersonaChatMessage -> blocked!
      customTaskResponder = (_prompt, sRes) => {
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: {
              type: "text",
              role: "assistant",
              text: "<OS>拆分气泡尝试</OS><Action><Bubble>我把短篇书</Bubble><Bubble>放到阳台了</Bubble></Action>",
            },
          })}\n\n`,
        );
      };
      const promptsBefore2 = capturedPrompts.length;
      const splitRes = await sendPersonaChatMessage(
        "s5_exit_guard",
        "书放哪了",
        undefined,
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      );
      expect(capturedPrompts.length - promptsBefore2).toBe(1);
      expect(splitRes.replies).toHaveLength(1);
      expect(splitRes.reply.text).not.toContain("放到阳台");
      const persisted2 = fs.readFileSync(path.join(personaDir, "chat-session.json"), "utf8");
      expect(persisted2).not.toContain("放到阳台了");

      // 3. Stage-bracket ungrounded claim in sendPersonaChatMessage -> blocked!
      customTaskResponder = (_prompt, sRes) => {
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: {
              type: "text",
              role: "assistant",
              text: "<OS>用舞台括号偷渡</OS><Action>（把短篇书放到阳台）好呀，一起看风景</Action>",
            },
          })}\n\n`,
        );
      };
      const stageRes = await sendPersonaChatMessage(
        "s5_exit_guard",
        "看看书吧",
        undefined,
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      );
      expect(stageRes.reply.action).toBeUndefined();
      expect(stageRes.reply.text).not.toContain("好呀，一起看风景");
      const persisted3 = fs.readFileSync(path.join(personaDir, "chat-session.json"), "utf8");
      expect(persisted3).not.toContain("把短篇书放到阳台");

      // 4. Valid wish & negation pass untouched (no false positives)
      customTaskResponder = (_prompt, sRes) => {
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: {
              type: "text",
              role: "assistant",
              text: "<OS>如实说不知道去哪买</OS><Action><Bubble>好想吃三文鱼啊，可惜还不知道哪里能买</Bubble><Bubble>我没买到三文鱼，今天也没有去菜市场</Bubble></Action>",
            },
          })}\n\n`,
        );
      };
      const wishRes = await sendPersonaChatMessage(
        "s5_exit_guard",
        "买到三文鱼了吗",
        undefined,
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      );
      expect(wishRes.replies).toHaveLength(2);
      expect(wishRes.replies[0]!.text).toBe("好想吃三文鱼啊，可惜还不知道哪里能买");
      expect(wishRes.replies[1]!.text).toBe("我没买到三文鱼，今天也没有去菜市场");

      // 5. QQ dispatchWorldInputToAgentSession cross-bubble split -> blocked before chat-session.json and recentTurns/flow
      customTaskResponder = (_prompt, sRes) => {
        const c1 = JSON.stringify({
          command: 'ema world post /world/qqbot/actions/message.post --channel "qqbot:c2c:u_s5" --message "我把短篇书"',
        });
        const c2 = JSON.stringify({
          command: 'ema world post /world/qqbot/actions/message.post --channel "qqbot:c2c:u_s5" --message "放到阳台了"',
        });
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: { type: "tool_call", id: "tc-s5-1", name: "exec_command", arguments: c1 },
          })}\n\n`,
        );
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: { type: "tool_call", id: "tc-s5-2", name: "exec_command", arguments: c2 },
          })}\n\n`,
        );
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: { type: "text", role: "assistant", text: "<OS>刚放到阳台</OS><Action>放好啦</Action>" },
          })}\n\n`,
        );
      };
      const promptsBeforeQq = capturedPrompts.length;
      const qqRes = await dispatchWorldInputToAgentSession(
        "s5_exit_guard",
        [
          {
            id: "qq_s5_1",
            world: "qqbot",
            partId: "qqbot:c2c:u_s5",
            sender: { id: "u_s5", name: "夏生" },
            content: "短篇书放哪了？",
            timestamp: Date.now(),
          },
        ],
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      );
      expect(capturedPrompts.length - promptsBeforeQq).toBe(1);
      expect(qqRes.replyText).not.toContain("放好啦");
      expect(qqRes.replyText).toMatch(/还没/);
      const qqChatState = getPersonaChatState("s5_exit_guard", cfg.personasDir);
      const lastQqMsg = qqChatState.messages[qqChatState.messages.length - 1]!;
      expect(lastQqMsg.text).toMatch(/还没/);
      expect(fs.readFileSync(path.join(personaDir, "chat-session.json"), "utf8")).not.toContain("我把短篇书");

      // 6. dispatchWorldDeferElapsedToAgentSession -> blocked before chat-session.json
      customTaskResponder = (_prompt, sRes) => {
        const c = JSON.stringify({
          command: 'ema world post /world/qqbot/actions/message.post --channel "qqbot:c2c:u_s5" --message "我刚去生鲜超市买到三文鱼啦"',
        });
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: { type: "tool_call", id: "tc-s5-defer", name: "exec_command", arguments: c },
          })}\n\n`,
        );
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: { type: "text", role: "assistant", text: "<OS>买到了</OS><Action>买到啦</Action>" },
          })}\n\n`,
        );
      };
      const deferRes = await dispatchWorldDeferElapsedToAgentSession(
        "s5_exit_guard",
        { world: "qqbot", channelId: "qqbot:c2c:u_s5", waitedSeconds: 6 },
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      );
      expect(deferRes.replyText).not.toContain("生鲜超市");
      expect(fs.readFileSync(path.join(personaDir, "chat-session.json"), "utf8")).not.toContain("生鲜超市");

      // 7. dispatchWorldIdleWakeupToAgentSession -> blocked before chat-session.json and summary/replyText
      customTaskResponder = (_prompt, sRes) => {
        const c = JSON.stringify({
          command: 'ema world post /world/qqbot/actions/message.post --channel "qqbot:c2c:u_s5" --proactive --message "刚才去菜市场逛了一圈"',
        });
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: { type: "tool_call", id: "tc-s5-idle", name: "exec_command", arguments: c },
          })}\n\n`,
        );
        sRes.write(
          `data: ${JSON.stringify({
            origin: [],
            payload: { type: "text", role: "assistant", text: "<OS>逛菜市场</OS><Action>刚才去菜市场逛了一圈</Action>" },
          })}\n\n`,
        );
      };
      mockBoundedPenguin("gemini-4-neon");
      const idleRes = await dispatchWorldIdleWakeupToAgentSession(
        "s5_exit_guard",
        {
          nowMs: Date.now(),
          localTimeText: "2026-12-15 15:00",
          dayOfWeek: "周二",
          targetWorld: "qqbot",
          targetChannelId: "qqbot:c2c:u_s5",
          targetScope: "qqbot:c2c:u_s5",
          hoursSinceLastUserMessage: 2,
          canPostProactive: true,
          policyReason: "ok",
          dueOpenLoops: [],
          upcomingOpenLoops: [],
          preview: false,
        },
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      );
      expect(idleRes.replyText).not.toContain("菜市场");
      expect(idleRes.summary).not.toContain("菜市场");
      const idleChatState = getPersonaChatState("s5_exit_guard", cfg.personasDir);
      expect(idleChatState.messages[idleChatState.messages.length - 1]!.text).toMatch(/还不清楚|还没/);
      expect(fs.readFileSync(path.join(personaDir, "chat-session.json"), "utf8")).not.toContain("逛了一圈");
      // Verify flow tracker did NOT record rejected texts
      expect(sharedConversationFlowTracker.getSnapshot("qqbot", "qqbot:c2c:u_s5", Date.now()).mode).not.toBe("AMBIENT");
    } finally {
      customTaskResponder = null;
    }
  });

  it("S5 A05: COMMITMENT_URGENCY_RE covers same-day intents, D0 does not promote wishes to daily_plans, and admits grounded same-day commitment", async () => {
    expect(COMMITMENT_URGENCY_RE.test("今天下午去阳台吹风")).toBe(true);
    expect(COMMITMENT_URGENCY_RE.test("一会儿去看看")).toBe(true);

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona(
      { id: "s5_d0_admit", name: "D0准入亚托莉", owner: "夏生" },
      cfg.personasDir,
      cfg,
    );
    const personaDir = path.join(cfg.personasDir, "s5_d0_admit");
    const activitiesDbPath = path.join(personaDir, "activities.sqlite");
    const actStore = new EmaActivityStore(activitiesDbPath);
    const kStore = getOrCreateKernelStore(cfg);
    const nowMs = Date.now();
    const dayDate = getLocalTimeParts(nowMs, DEFAULT_QUIET_POLICY.timeZone).localTimeText.slice(0, 10);

    try {
      const coord = createCompanionMicroDreamCoordinator({
        personaId: "s5_d0_admit",
        personasDir: cfg.personasDir,
        globalCfg: cfg,
        runtime: { dataRoot: tmpRoot },
        activityStore: actStore,
      });

      const engine = (coord as any).engine;
      let mode: "wish" | "balcony" = "wish";
      engine.client.readRouteSessionTurns = async (_agentId: string, sid: string) => ({
        sessionId: sid,
        turns: [
          mode === "wish"
            ? {
                turnIndex: 1,
                traceOrdinal: 1,
                turnId: "t_wish_1",
                timestamp: new Date(nowMs).toISOString(),
                sender: "夏生",
                channel: "qqbot:c2c:u_d0",
                inputText: "今天好想吃三文鱼",
                latentOS: "记下愿望",
                actionText: "我也不知道哪里能买到三文鱼",
                turnSource: "user_inbound",
              }
            : {
                turnIndex: 2,
                traceOrdinal: 2,
                turnId: "t_balcony_2",
                timestamp: new Date(nowMs + 1000).toISOString(),
                sender: "夏生",
                channel: "qqbot:c2c:u_d0",
                inputText: "今天去阳台吹吹风吧",
                latentOS: "记下今天去阳台",
                actionText: "好呀，今天去阳台吹吹风",
                turnSource: "user_inbound",
              },
        ],
      });
      engine.client.complete = async () => ({
        text: JSON.stringify(
          mode === "wish"
            ? {
                title: "想吃三文鱼",
                summary: "聊起想吃三文鱼的愿望，但没有购买来源。",
                innerOSArc: "记下愿望",
                keyFacts: ["聊过想吃三文鱼"],
                openLoops: [
                  {
                    title: "去菜市场买三文鱼",
                    summary: "想买三文鱼",
                    loopKind: "action_commitment",
                    dayOffset: 0,
                    placeHint: "菜市场",
                    commitmentSpec: {
                      obligationKind: "acquire",
                      targetLocationId: "菜市场",
                      targetItemId: "item:salmon",
                      requiredEffects: [{ kind: "item_acquired", itemId: "item:salmon" }],
                    },
                  },
                ],
                resolvedLoopIds: [],
              }
            : {
                title: "今日阳台吹风之约",
                summary: "约定今天去阳台吹风。",
                innerOSArc: "开心期待",
                keyFacts: ["今天去阳台吹风"],
                openLoops: [
                  {
                    title: "今天去阳台吹风",
                    summary: "按约定去阳台吹风",
                    loopKind: "action_commitment",
                    dayOffset: 0,
                    placeHint: "balcony",
                    actionHint: "阳台吹风",
                    notifyOnComplete: true,
                    dedupKey: "today-balcony-breeze",
                    commitmentSpec: {
                      obligationKind: "visit",
                      requiredActionId: "interact:obj:rattan-chair",
                      targetLocationId: "balcony",
                      requiredEffects: [{ kind: "moved_to", targetId: "balcony", locationId: "balcony" }],
                    },
                  },
                ],
                resolvedLoopIds: [],
              },
        ),
        thinking: "",
        sessionId: "d0-mock",
        metrics: emptyMetrics(),
      });

      const state = (coord as any).state;

      // 1. Wish -> zero openLoops, zero daily_plans, never falls back to stroll!
      mode = "wish";
      const wishRun = await engine.runMicroDreamD0(state, { routeSessionId: "sess-d0-admit" });
      expect(wishRun.status).toBe("committed");
      expect(actStore.listOpenLoops({ world: "qqbot", channelId: "qqbot:c2c:u_d0" })).toHaveLength(0);
      expect(kStore.getDailyPlan("s5_d0_admit", dayDate)).toBeNull();

      // 2. Grounded same-day commitment -> admitted into daily_plans via admitSameDayActionCommitment!
      mode = "balcony";
      const balconyRun = await engine.runMicroDreamD0(state, { routeSessionId: "sess-d0-admit" });
      expect(balconyRun.status).toBe("committed");
      const loops = actStore.listOpenLoops({ world: "qqbot", channelId: "qqbot:c2c:u_d0" });
      expect(loops).toHaveLength(1);
      const plan = kStore.getDailyPlan("s5_d0_admit", dayDate);
      expect(plan).not.toBeNull();
      expect(plan!.items.some((it) => it.commitmentId === loops[0]!.id && it.placeId === "balcony")).toBe(true);
      coord.dispose();
    } finally {
      actStore.dispose();
    }
  });

  it("P1-4: canAffordTrackedProviderCall fails closed on unknown model pricing or uncomputable WRC and blocks provider calls", async () => {
    fs.rmSync(path.join(tmpRoot, "server.lock"), { force: true });
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    createPersona(
      { id: "s5_budget_gate", name: "预算门禁测试", owner: "夏生" },
      cfg.personasDir,
      cfg,
    );

    // 1. Known models pass pricing resolution & pre-flight gate
    expect(resolveTrackedModelPricing("gemini-4-neon").priceKnown).toBe(true);
    expect(resolveTrackedModelPricing("gemini-3.8-flash").priceKnown).toBe(true);
    expect(resolveTrackedModelPricing("unknown-model-xyz").priceKnown).toBe(false);

    const knownGate = canAffordTrackedProviderCall({
      personaId: "s5_budget_gate",
      personasDir: cfg.personasDir,
      provider: "penguin-go",
      modelId: "gemini-4-neon",
      track: "essential",
    });
    expect(knownGate.allowed).toBe(true);
    expect(knownGate.priceKnown).toBe(true);
    expect(knownGate.wrcComputable).toBe(true);

    // 2. Unknown model pricing fails closed
    const unknownGate = canAffordTrackedProviderCall({
      personaId: "s5_budget_gate",
      personasDir: cfg.personasDir,
      provider: "custom",
      modelId: "unpriced-mystery-model",
      track: "essential",
    });
    expect(unknownGate.allowed).toBe(false);
    expect(unknownGate.priceKnown).toBe(false);
    expect(unknownGate.wrcComputable).toBe(false);
    expect(unknownGate.reasonCode).toBe("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");

    // 3. Explicit priceKnown=false or non-computable tokens fail closed
    const explicitUnknown = canAffordTrackedProviderCall({
      personaId: "s5_budget_gate",
      personasDir: cfg.personasDir,
      modelId: "gemini-3.8-flash",
      priceKnown: false,
    });
    expect(explicitUnknown.allowed).toBe(false);
    expect(explicitUnknown.priceKnown).toBe(false);

    const uncomputableWrc = canAffordTrackedProviderCall({
      personaId: "s5_budget_gate",
      personasDir: cfg.personasDir,
      modelId: "gemini-3.8-flash",
      estimatedPromptTokens: Number.NaN,
    });
    expect(uncomputableWrc.allowed).toBe(false);
    expect(uncomputableWrc.wrcComputable).toBe(false);
    expect(uncomputableWrc.reasonCode).toBe("BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED");

    // 4. Leisure cap exhaustion blocks leisure tracked call
    const memLedger = new EmaBudgetLedger(":memory:");
    try {
      const cappedGate = canAffordTrackedProviderCall({
        personaId: "s5_budget_gate",
        personasDir: cfg.personasDir,
        modelId: "gemini-4-argon",
        track: "leisure",
        category: "world_proactive",
        policy: { leisureDailyCapUsd: 0 },
        ledger: memLedger,
      });
      expect(cappedGate.allowed).toBe(false);
      expect(cappedGate.reasonCode).toContain("BUDGET_GATE_DENIED:leisure_daily_cap_reached");
    } finally {
      memLedger.close();
    }

    // 5. sendPersonaChatMessage & dispatchWorldInputToAgentSession block unknown model BEFORE invoking provider
    const promptsBefore = capturedPrompts.length;
    await expect(
      sendPersonaChatMessage(
        "s5_budget_gate",
        "你好",
        undefined,
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot }, provider: "custom", modelId: "unknown-model-xyz" },
      ),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);
    await expect(
      dispatchWorldInputToAgentSession(
        "s5_budget_gate",
        [
          {
            id: "m_budget_1",
            world: "qqbot",
            partId: "qqbot:c2c:u_b",
            sender: { id: "u_b", name: "夏生" },
            content: "在吗",
            timestamp: Date.now(),
          },
        ],
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot }, provider: "custom", modelId: "unknown-model-xyz" },
      ),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);
    expect(capturedPrompts.length).toBe(promptsBefore);
  });
});
