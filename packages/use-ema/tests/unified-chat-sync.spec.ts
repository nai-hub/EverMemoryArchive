import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_QUIET_POLICY,
  EmaActivityStore,
  ensureEmaGlobalConfig,
  getLocalTimeParts,
  loadOrCreateCognitiveState,
  saveCognitiveState,
} from "@prism-shadow/EverMemoryArchive";
import {
  closeAllKernelStores,
  createPersona,
  createUseEmaRoutes,
  dispatchWorldIdleWakeupToAgentSession,
  dispatchWorldInputToAgentSession,
  getOrCreateKernelStore,
  getPersonaChatState,
  registerCompanionDreamNotifier,
  sendPersonaChatMessage,
  setDataRootOverride,
  setPersonasDirOverride,
  unregisterCompanionDreamNotifier,
} from "../src/index.js";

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
              providers: [
                {
                  id: "penguin-go",
                  models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon" }],
                },
              ],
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
          const isQqTask = promptText.includes("/world/qqbot/actions/message.post");
          const tag = isQqTask ? "qq" : nextReplyMode;
          activeTaskOrder.push(`start:${tag}`);

          const sRes = streams.get(sid);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));

          const delay = simulateDelayMs > 0 ? simulateDelayMs : 10;
          setTimeout(() => {
            activeTaskOrder.push(`end:${tag}`);
            sRes?.write('event: server_event\ndata: {"type":"task_state","state":"running"}\n\n');
            if (isQqTask) {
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
    const prefix = "/api/plugins/@local/ema-beta";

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
      agentId: "ema_beta_uni_atori",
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
});
