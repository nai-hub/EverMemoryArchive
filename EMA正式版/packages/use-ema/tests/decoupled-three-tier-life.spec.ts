import { scriptedLifeText } from "./budget-fixture.js";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmaActivityRegistry,
  EmaActivityScheduler,
  EmaActivityStore,
  ensureEmaGlobalConfig,
  getLocalTimeParts,
} from "@prism-shadow/EverMemoryArchive";
import {
  EmaFormalPlugin,
  buildCompanionChatPrompt,
  closeAllBudgetLedgers,
  closeAllKernelStores,
  createCompanionActivityScheduler,
  createEmaFormalRoutes,
  createPersona,
  dispatchWorldInputToAgentSession,
  executeScheduledDailyStepOrLifeStep,
  generateDailyWorldPlan,
  getOrCreateKernelStore,
  isPersonaInCommunicationWindow,
  livingPerception,
  runSerializedPersonaTurn,
  runUnifiedEventDrivenLifeTick,
  runZeroCostHabitStep,
  sendPersonaChatMessage,
  setDataRootOverride,
  setPersonaModelConfig,
  setPersonasDirOverride,
  syncActorSleepScheduleTransition,
  withCommunicationWindowLock,
  type WorkbenchHost,
} from "../src/index.js";
import { bindBudgetFixture } from "./budget-fixture.js";

describe("Decoupled Communication Window & Three-Tier Event-Driven Living Engine", () => {
  let root: string;
  let globalCfg: ReturnType<typeof ensureEmaGlobalConfig>;
  let store: ReturnType<typeof getOrCreateKernelStore>;
  let server: http.Server | null = null;
  let prevApiUrl: string | undefined;
  let prevApiToken: string | undefined;

  let hostCalls: Array<{ prompt: string }> = [];
  let hostResponder: (prompt: string) => string;
  let capturedHttpTaskPayloads: Array<{
    sessionId: string;
    approvalMode?: string;
    prompt: string;
  }> = [];
  let sessionApprovalModes = new Map<string, string>();
  let mockChatReplyText = "<OS>我想等会儿去厨房泡壶热乌龙茶</OS><Action>好呀，等会儿我去厨房看看乌龙茶叶，给你泡一壶试试</Action>";

  const host: WorkbenchHost = {
    createSession: async () => ({ sessionId: `three-tier-sess-${hostCalls.length + 1}` }),
    run: async (sessionId, inputs) => {
      hostCalls.push({ prompt: inputs[0]!.text });
      return { sessionId, queued: true };
    },
    sessionResult: async () => ({
      status: "completed",
      text: hostResponder(hostCalls.at(-1)!.prompt),
      error: null,
    }),
  };

  bindBudgetFixture(host.run!);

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

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-18T08:30:00+08:00"));
    root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-decoupled-3tier-"));
    setDataRootOverride(root);
    prevApiUrl = process.env.PENGUIN_API_URL;
    prevApiToken = process.env.PENGUIN_API_TOKEN;

    hostCalls = [];
    capturedHttpTaskPayloads = [];
    sessionApprovalModes = new Map<string, string>();
    hostResponder = () => '{"thought":"顺其自然","tool":"rest"}';

    globalCfg = ensureEmaGlobalConfig({ dataRoot: root });
    store = getOrCreateKernelStore(globalCfg);
    store.setKillSwitch("s5_reality_projection", false);
    store.setKillSwitch("s5_item_writes", false);

    createPersona(
      { id: "atori", name: "亚托莉", displayName: "亚托莉", owner: "夏生", summary: "喜欢泡茶与散步" },
      globalCfg.personasDir,
      globalCfg,
    );
    createPersona(
      { id: "sakana-kawaii", name: "小鱼", displayName: "小鱼", owner: "主人", summary: "喜欢逛广场与看书" },
      globalCfg.personasDir,
      globalCfg,
    );
    setPersonaModelConfig(
      "atori",
      { provider: "penguin-go", modelId: "gemini-4-neon", lightProvider: "penguin-go", lightModelId: "gemini-3.8-flash" },
      globalCfg.personasDir,
    );
    setPersonaModelConfig(
      "sakana-kawaii",
      { provider: "penguin-go", modelId: "gemini-4-neon", lightProvider: "penguin-go", lightModelId: "gemini-3.8-flash" },
      globalCfg.personasDir,
    );

    const app = createEmaFormalRoutes({ dataRoot: root, host });
    await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });

    // Start lightweight mock HTTP server for sendPersonaChatMessage
    const streams = new Map<string, http.ServerResponse>();
    const existingSessions = new Set<string>();
    let sessSeq = 0;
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
          sessSeq += 1;
          const sid = `sess-decoupled-${sessSeq}`;
          existingSessions.add(sid);
          const createBody = rawBody ? JSON.parse(rawBody) : {};
          if (typeof createBody?.approvalMode === "string") {
            sessionApprovalModes.set(sid, createBody.approvalMode);
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ session: { sessionId: sid, provider: "penguin-go", modelId: "gemini-4-neon" } }));
          return;
        }
        const getSessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(url);
        if (req.method === "GET" && getSessionMatch) {
          const sid = decodeURIComponent(getSessionMatch[1]);
          if (existingSessions.has(sid)) {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ session: { sessionId: sid, provider: "penguin-go", modelId: "gemini-4-neon", status: "idle" } }));
          } else {
            res.writeHead(404, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "Not found" }));
          }
          return;
        }
        if (req.method === "PATCH" && url.startsWith("/api/sessions/")) {
          const sid = decodeURIComponent(url.slice("/api/sessions/".length));
          const patchBody = rawBody ? JSON.parse(rawBody) : {};
          if (typeof patchBody?.approvalMode === "string") {
            sessionApprovalModes.set(sid, patchBody.approvalMode);
          }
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
          capturedHttpTaskPayloads.push({
            sessionId: sid,
            approvalMode: sessionApprovalModes.get(sid),
            prompt: promptText,
          });
          const sRes = streams.get(sid);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));

          sRes?.write('event: server_event\ndata: {"type":"task_state","state":"running"}\n\n');
          sRes?.write(
            `data: ${JSON.stringify({
              origin: [],
              payload: { type: "text", role: "assistant", text: mockChatReplyText },
            })}\n\n`,
          );
          sRes?.write('event: server_event\ndata: {"type":"task_state","state":"idle"}\n\n');
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as { port: number };
    fs.writeFileSync(path.join(root, "server.lock"), JSON.stringify({ port: addr.port, host: "127.0.0.1" }), "utf8");
    fs.writeFileSync(path.join(root, "api-token"), "test-token", "utf8");
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    if (prevApiUrl !== undefined) process.env.PENGUIN_API_URL = prevApiUrl;
    else delete process.env.PENGUIN_API_URL;
    if (prevApiToken !== undefined) process.env.PENGUIN_API_TOKEN = prevApiToken;
    else delete process.env.PENGUIN_API_TOKEN;
    closeAllKernelStores();
    closeAllBudgetLedgers();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("1) decouples chat window (deny-all, container/plan perception, pending_chat_intent) from delayed embodied tool execution", async () => {
    // Move atori to kitchen so fridge contents are in current open container
    const app = createEmaFormalRoutes({ dataRoot: root, host });
    const mvRes = await reqJson(app, "POST", "/kernel/move-to", { personaId: "atori", targetLocationId: "kitchen" });
    expect(mvRes.status).toBe(200);

    // Seed today's plan so livingPerception also projects pending plan summary
    const tMorning = Date.parse("2026-12-18T08:30:00+08:00");
    await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: tMorning,
      explicitItems: [
        { time: "15:00", placeId: "lighthouse-square", actionId: "action:stroll_square", note: "下午去灯塔广场散散步" },
      ],
    });

    const perception = livingPerception(globalCfg, "atori");
    expect(perception).toContain("厨房冰箱里有：");
    expect(perception).toContain("乌龙茶叶（剩余 2 份）");
    expect(perception).toContain("全麦吐司（剩余 3 份）");
    expect(perception).toContain("今日尚未完成日程：");
    expect(perception).toContain("下午去灯塔广场散散步");

    // Verify decoupled prompt text directly
    const chatPrompt = buildCompanionChatPrompt({
      charName: "亚托莉",
      history: [],
      currentBatch: [
        {
          id: "u-tea",
          world: "studio",
          partId: "studio:chat:atori",
          sender: { id: "player", name: "夏生" },
          content: "要不去泡壶乌龙茶尝尝",
          timestamp: tMorning,
        },
      ],
      nowMs: tMorning,
    });
    expect(chatPrompt).toContain("通信窗口");
    expect(chatPrompt).toContain("不直接执行");
    expect(chatPrompt).toContain("<KnownWorldPlaces>");
    expect(chatPrompt).not.toContain("ema world kernel move");

    // Send user chat message suggesting brewing oolong tea
    const chatRes = await sendPersonaChatMessage(
      "atori",
      "要不去泡壶乌龙茶尝尝",
      undefined,
      globalCfg.personasDir,
      { globalCfg, runtime: { dataRoot: root } },
    );
    expect(chatRes.reply.text).toContain("乌龙茶");
    expect(capturedHttpTaskPayloads).toHaveLength(1);
    expect(capturedHttpTaskPayloads[0]!.approvalMode).toBe("deny-all");
    expect(capturedHttpTaskPayloads[0]!.prompt).not.toContain("ema world kernel move");
    expect(capturedHttpTaskPayloads[0]!.prompt).toContain("乌龙茶叶（剩余 2 份）");

    // Chat turn must NOT mutate world state directly
    const itemsBeforeTick = store.listAuthorizedItems("atori", { includeUnobservedContainers: true });
    const teaBefore = itemsBeforeTick.find((it) => it.name === "乌龙茶叶")!;
    expect(teaBefore.quantity).toBe(2);
    expect(itemsBeforeTick.some((it) => it.name === "热乌龙茶")).toBe(false);

    // Chat turn recorded thought + pending_chat_intent cue
    const pendingMeta = store.getMeta("pending_chat_intent:atori");
    expect(pendingMeta).toBeTruthy();
    expect(pendingMeta).toContain("乌龙茶");
    const exps = store.listRecentActorExperiences("atori", { kind: "thought", limit: 10 });
    expect(exps.some((e) => e.reasonCode === "CHAT_WORLD_INTENT" && e.summary.includes("乌龙茶"))).toBe(true);

    // Now the independent life tick runs and consumes pending_chat_intent to brew hot oolong tea
    hostResponder = (prompt) => {
      expect(prompt).toContain("乌龙茶");
      return JSON.stringify({
        thought: "刚才说好要泡乌龙茶，现在就在厨房泡一壶",
        tool: "craft",
        target: "热乌龙茶",
      });
    };

    const tickRes = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: tMorning + 5_000,
    });
    expect(tickRes.ok).toBe(true);
    expect(tickRes.tier).toBe("tier3_tool");
    expect(tickRes.triggeredEvent).toBe("chat_intent");
    expect(tickRes.modelCalls).toBe(1);
    expect(store.getMeta("pending_chat_intent:atori")).toBe("");

    const itemsAfterTick = store.listAuthorizedItems("atori", { includeUnobservedContainers: true });
    const teaAfter = itemsAfterTick.find((it) => it.name === "乌龙茶叶")!;
    const hotTea = itemsAfterTick.find((it) => it.name.includes("热乌龙茶"));
    expect(teaAfter.quantity).toBe(1);
    expect(hotTea).toBeTruthy();
  });

  it("2) enforces 3-tier scheduling & 0-LLM throttling across morning plan, idle habit, social encounter/invite, and hungry_no_food setback", async () => {
    const t0830 = Date.parse("2026-12-18T08:30:00+08:00");
    const dayDate = getLocalTimeParts(t0830, "Asia/Shanghai").localTimeText.slice(0, 10);

    // Tick 1 (Morning): generates DailyPlan (modelCalls = 1)
    hostResponder = (prompt) => {
      // Verify morning plan prompt carries home inventory & 2-4 anchor guidance
      expect(prompt).toContain("2~4 件重要锚点事");
      expect(prompt).toContain("全麦吐司");
      return JSON.stringify({
        plan: [
          { time: "16:00", placeId: "lighthouse-square", actionId: "action:stroll_square", note: "傍晚去灯塔广场吹吹海风" },
          { time: "19:30", placeId: "home-living-room", actionId: "action:journal", note: "晚上写随笔" },
        ],
      });
    };

    const tick1 = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: t0830,
    });
    expect(tick1.ok).toBe(true);
    expect(tick1.tier).toBe("tier1_plan");
    expect(tick1.modelCalls).toBe(1);
    expect(store.getDailyPlan("atori", dayDate)?.items.length).toBeGreaterThanOrEqual(2);

    // Tick 2 (Idle, nothing due): Layer 2 runZeroCostHabitStep advances life with 0 LLM calls
    const t0900 = Date.parse("2026-12-18T09:00:00+08:00");
    const callsBeforeTick2 = hostCalls.length;
    const tick2 = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: t0900,
    });
    expect(tick2.ok).toBe(true);
    expect(tick2.tier).toBe("tier2_habit");
    expect(tick2.modelCalls).toBe(0);
    expect(tick2.habitResult?.acted).toBe(true);
    expect(hostCalls.length).toBe(callsBeforeTick2);

    // Calling runZeroCostHabitStep within 15 min cooldown skips deterministically (0 LLM)
    const cooldownHabit = runZeroCostHabitStep(store, "atori", t0900 + 5 * 60_000);
    expect(cooldownHabit.acted).toBe(false);
    expect(cooldownHabit.reason).toBe("HABIT_COOLDOWN_ACTIVE");

    // Degradation without available model runs 0-LLM safely without throwing
    const noModelTick = await runUnifiedEventDrivenLifeTick("sakana-kawaii", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      hasAvailableModel: false,
      nowMs: t0900,
    });
    expect(noModelTick.ok).toBe(true);
    expect(noModelTick.modelCalls).toBe(0);

    // Tick 3 (Encounter at lighthouse-square): wakes Tier 3 once, then throttles in 30-min cooldown
    // Ensure sakana-kawaii has a plan today so her tick goes straight to Tier 2/3
    await generateDailyWorldPlan("sakana-kawaii", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t0830,
      explicitItems: [
        { time: "17:00", placeId: "bookshop", actionId: "action:read_book", note: "下午去书店看会儿书" },
      ],
    });

    const app = createEmaFormalRoutes({ dataRoot: root, host });
    const mvAtori = await reqJson(app, "POST", "/kernel/move-to", { personaId: "atori", targetLocationId: "lighthouse-square" });
    expect(mvAtori.status).toBe(200);
    const mvSakana = await reqJson(app, "POST", "/kernel/move-to", { personaId: "sakana-kawaii", targetLocationId: "lighthouse-square" });
    expect(mvSakana.status).toBe(200);

    const t1000 = Date.parse("2026-12-18T10:00:00+08:00");
    hostResponder = () =>
      JSON.stringify({
        thought: "在这里遇见小鱼了，约她一起去咖啡馆坐坐",
        tool: "invite",
        target: "sakana-kawaii",
        extra: "seaside-cafe",
        text: "要一起去海边咖啡馆喝点东西吗？",
      });

    const tick3 = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: t1000,
    });
    expect(tick3.ok).toBe(true);
    expect(tick3.tier).toBe("tier3_tool");
    expect(tick3.triggeredEvent).toBe("social_encounter_or_invite");
    expect(tick3.modelCalls).toBe(1);

    // Immediately next tick within 30-min encounter cooldown & 15-min habit cooldown -> 0 model calls
    const callsBeforeCooldownTick = hostCalls.length;
    const tick3Cooldown = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: t1000 + 5 * 60_000,
    });
    expect(tick3Cooldown.modelCalls).toBe(0);
    expect(hostCalls.length).toBe(callsBeforeCooldownTick);

    // Peer sakana-kawaii handles incoming invitation once, then cools down
    hostResponder = () =>
      JSON.stringify({
        thought: "好呀，一起去咖啡馆很不错",
        tool: "accept",
        target: "atori",
        text: "好呀，现在过去吧！",
      });
    const peerTick = await runUnifiedEventDrivenLifeTick("sakana-kawaii", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: t1000 + 6 * 60_000,
    });
    expect(peerTick.ok).toBe(true);
    expect(peerTick.tier).toBe("tier3_tool");
    expect(peerTick.triggeredEvent).toBe("social_encounter_or_invite");
    expect(peerTick.modelCalls).toBe(1);

    // Tick 4 (Setback: hungry >= 65 with no food at home/hand): triggers 1 Tier 3 workaround, then cools down
    // Consume/archive all edible/drinkable items authorized for sakana-kawaii
    store.db
      .prepare(
        `UPDATE world_items
         SET lifecycle = 'consumed'
         WHERE owner_persona_id = 'sakana-kawaii'
            OR item_id IN (
              SELECT wi.item_id FROM world_items wi
              JOIN item_definitions idf ON idf.type_id = wi.definition_ref
              WHERE idf.category IN ('food', 'drink')
            )`,
      )
      .run();
    store.db
      .prepare("UPDATE actor_needs SET hunger = 72, fatigue = 20 WHERE persona_id = ?")
      .run("sakana-kawaii");

    const t1100 = Date.parse("2026-12-18T11:00:00+08:00");
    // Ensure sakana-kawaii is at her residence alone
    const mvHome = await reqJson(app, "POST", "/kernel/move-to", {
      personaId: "sakana-kawaii",
      targetLocationId: "residence-sakana-kawaii",
    });
    expect(mvHome.status).toBe(200);

    // Clear any residual encounter/invite cooldown noise and verify Layer 2 directly detects hungry_no_food
    const directHungryStep = runZeroCostHabitStep(store, "sakana-kawaii", t1100);
    expect(directHungryStep.acted).toBe(false);
    expect(directHungryStep.needReplanReason).toBe("hungry_no_food");

    hostResponder = (prompt) => {
      expect(prompt).toContain("没有可直接吃的食物");
      return JSON.stringify({
        thought: "家里没有吃的了，先出门去灯塔广场看看",
        tool: "move",
        target: "不打烊的灯塔广场",
      });
    };

    const tick4 = await runUnifiedEventDrivenLifeTick("sakana-kawaii", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: t1100,
    });
    expect(tick4.ok).toBe(true);
    expect(tick4.tier).toBe("tier3_tool");
    expect(tick4.triggeredEvent).toBe("setback_or_need");
    expect(tick4.modelCalls).toBe(1);

    // Within 15-min setback cooldown, next tick must NOT burn another model call
    const callsBeforeTick4Cooldown = hostCalls.length;
    const tick4Cooldown = await runUnifiedEventDrivenLifeTick("sakana-kawaii", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: t1100 + 5 * 60_000,
    });
    expect(tick4Cooldown.modelCalls).toBe(0);
    expect(hostCalls.length).toBe(callsBeforeTick4Cooldown);
  });

  it("3) runZeroCostHabitStep handles hunger >= 60 (observe/eat with 0 LLM) and fatigue >= 75 (home sofa/bed rest with 0 LLM)", async () => {
    const t0900 = Date.parse("2026-12-18T09:00:00+08:00");
    // Move sakana-kawaii to her residence, set hunger = 65 (fridge has fresh-milk, toast, honey-cake)
    const app = createEmaFormalRoutes({ dataRoot: root, host });
    await reqJson(app, "POST", "/kernel/move-to", {
      personaId: "sakana-kawaii",
      targetLocationId: "residence-sakana-kawaii",
    });
    store.db
      .prepare("UPDATE actor_needs SET hunger = 65, fatigue = 20 WHERE persona_id = ?")
      .run("sakana-kawaii");

    // Step 1 (0 LLM): observes open fridge if unobserved, then Step 2 (after 15m) eats food directly
    const step1 = runZeroCostHabitStep(store, "sakana-kawaii", t0900);
    expect(step1.acted).toBe(true);
    expect(["habit_observe_food_container", "habit_eat_food"]).toContain(step1.reason);

    const step2 = runZeroCostHabitStep(store, "sakana-kawaii", t0900 + 16 * 60_000);
    expect(step2.acted).toBe(true);
    expect(step2.reason).toBe("habit_eat_food");
    expect((step2.snapshot.needs?.hunger ?? 100)).toBeLessThan(60);

    // Now test fatigue >= 75 -> rests on home sofa/bed with 0 LLM
    store.db
      .prepare("UPDATE actor_needs SET hunger = 20, fatigue = 80 WHERE persona_id = ?")
      .run("sakana-kawaii");
    const step3 = runZeroCostHabitStep(store, "sakana-kawaii", t0900 + 32 * 60_000);
    expect(step3.acted).toBe(true);
    expect(step3.reason).toBe("habit_rest_furniture");
    expect((step3.snapshot.needs?.fatigue ?? 100)).toBeLessThan(80);
    expect(hostCalls).toHaveLength(0);
  });

  it("4) useUnifiedLifeEngine routes runIdleWakeupInActorSession through runUnifiedEventDrivenLifeTick with 0 model calls when no Tier 3 event exists, and EmaFormalPlugin keeps scheduler timer off under S5", async () => {
    const t1000 = Date.parse("2026-12-18T10:00:00+08:00");
    vi.setSystemTime(t1000);
    await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t1000,
      explicitItems: [
        { time: "16:00", placeId: "lighthouse-square", actionId: "action:stroll_square", note: "下午散步" },
      ],
    });

    globalCfg.activities = {
      ...globalCfg.activities,
      personas: {
        ...globalCfg.activities?.personas,
        atori: { world: "web", channelId: "web:chatroom:atori", scope: "web:chatroom:atori" },
      },
    };
    const scheduler = createCompanionActivityScheduler({
      personaId: "atori",
      personasDir: globalCfg.personasDir,
      globalCfg,
      decisionHost: host,
      useUnifiedLifeEngine: true,
      now: () => Date.now(),
    });
    try {
      const tick = await scheduler.runTick({ dryRun: false });
      expect(tick.skipped).toBe(false);
      // Without any Tier 3 event, unified engine executes Tier 2 habit/idle without calling runToolAutonomousLifeCycle LLM
      expect(hostCalls).toHaveLength(0);
    } finally {
      scheduler.dispose();
    }

    // Verify EmaFormalPlugin with S5 enabled keeps activity scheduler timer stopped even after /activity/tick live call
    const plugin = new EmaFormalPlugin();
    (plugin as any).paths = { root };
    (plugin as any).appData = {
      dataPaths: async (projectId: string, appId: string) => {
        const dataDir = path.join(root, "projects", projectId, "agents", "system_agent", "app", "data", appId);
        fs.mkdirSync(dataDir, { recursive: true });
        return { dataDir, cacheDir: path.join(root, "cache"), stateDir: path.join(root, "state") };
      },
    };
    const disposers: Array<() => void | Promise<void>> = [];
    await plugin.setup({
      contributions: { personas: [], worlds: [] },
      effect: (fn: () => void | Promise<void>) => {
        disposers.push(fn);
      },
    } as any);
    try {
      const tickRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/activity/tick", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "atori", dryRun: false }),
        }),
      );
      expect(tickRes.status).toBe(200);
      const tickJson = (await tickRes.json()) as any;
      expect(tickJson.ok).toBe(true);
      expect(tickJson.status?.running).toBe(false);
    } finally {
      for (const dispose of disposers) {
        await dispose();
      }
    }
  });

  it("5) dispatchWorldInputToAgentSession passes decoupleEmbodiedActions=true, records pending_chat_intent, and /world/kernel write routes return 403 CHAT_WINDOW_READ_ONLY during communication window", async () => {
    const t0930 = Date.parse("2026-12-18T09:30:00+08:00");
    vi.setSystemTime(t0930);

    // Boot plugin to verify physical /world/kernel/* route gating
    const plugin = new EmaFormalPlugin();
    (plugin as any).paths = { root };
    (plugin as any).appData = {
      dataPaths: async (projectId: string, appId: string) => {
        const dataDir = path.join(root, "projects", projectId, "agents", "system_agent", "app", "data", appId);
        fs.mkdirSync(dataDir, { recursive: true });
        return { dataDir, cacheDir: path.join(root, "cache"), stateDir: path.join(root, "state") };
      },
    };
    const disposers: Array<() => void | Promise<void>> = [];
    await plugin.setup({
      contributions: { personas: [], worlds: [] },
      effect: (fn: () => void | Promise<void>) => {
        disposers.push(fn);
      },
    } as any);

    try {
      expect(isPersonaInCommunicationWindow("atori")).toBe(false);
      await withCommunicationWindowLock("atori", async () => {
        expect(isPersonaInCommunicationWindow("atori")).toBe(true);
        for (const [subPath, body] of [
          ["/world/kernel/move", { personaId: "atori", placeId: "kitchen" }],
          ["/world/kernel/interact", { personaId: "atori", objectId: "tea-table" }],
          ["/world/kernel/take", { personaId: "atori", itemId: "item-1" }],
          ["/world/kernel/place", { personaId: "atori", itemId: "item-1", containerId: "table" }],
        ] as const) {
          const res = await plugin.worldHub.router.app.fetch(
            new Request(`http://localhost${subPath}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            }),
          );
          expect(res.status).toBe(403);
          const json = (await res.json()) as any;
          expect(json.ok).toBe(false);
          expect(json.error).toBe("CHAT_WINDOW_READ_ONLY");
          expect(json.reasonCode).toBe("CHAT_WINDOW_READ_ONLY");
        }

        // Read-only routes remain available during communication window
        const statusRes = await plugin.worldHub.router.app.fetch(
          new Request("http://localhost/world/kernel/status?persona=atori"),
        );
        expect(statusRes.status).toBe(200);
        const observeRes = await plugin.worldHub.router.app.fetch(
          new Request("http://localhost/world/kernel/observe", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ personaId: "atori", targetRef: "home-living-room" }),
          }),
        );
        expect(observeRes.status).not.toBe(403);
      });
      expect(isPersonaInCommunicationWindow("atori")).toBe(false);

      // Dispatch QQ input via dispatchWorldInputToAgentSession
      mockChatReplyText = "好呀，待会儿我去厨房泡壶热乌龙茶尝尝";
      const dispatchRes = await dispatchWorldInputToAgentSession(
        "atori",
        [
          {
            id: "qq-msg-tea-1",
            world: "qqbot",
            partId: "qqbot:c2c:user-1",
            sender: { id: "user-1", name: "夏生" },
            content: "等会儿去厨房泡壶乌龙茶尝尝吧",
            timestamp: t0930,
          },
        ],
        globalCfg.personasDir,
        { globalCfg, runtime: { dataRoot: root } },
      );
      expect(dispatchRes.handledByAgent).toBe(true);
      expect(capturedHttpTaskPayloads).toHaveLength(1);
      expect(capturedHttpTaskPayloads[0]!.approvalMode).toBe("allow-all");
      expect(capturedHttpTaskPayloads[0]!.prompt).toContain("通信窗口只读与意愿表达规则");
      expect(capturedHttpTaskPayloads[0]!.prompt).toContain("<KnownWorldPlaces>");
      expect(capturedHttpTaskPayloads[0]!.prompt).not.toContain("ema world kernel move");
      expect(capturedHttpTaskPayloads[0]!.prompt).not.toContain("ema world kernel interact");
      expect(capturedHttpTaskPayloads[0]!.prompt).not.toContain("ema world kernel status");

      const pendingMeta = store.getMeta("pending_chat_intent:atori");
      expect(pendingMeta).toBeTruthy();
      expect(pendingMeta).toContain("乌龙茶");
      const exps = store.listRecentActorExperiences("atori", { kind: "thought", limit: 10 });
      expect(exps.some((e) => e.reasonCode === "CHAT_WORLD_INTENT")).toBe(true);
    } finally {
      for (const dispose of disposers) {
        await dispose();
      }
    }
  });

  it("uses each residence without a template or unbounded transport, and never rewrites a finished activity", async () => {
    const untrustedRun = vi.fn(async () => { throw new Error("unbounded"); });
    bindBudgetFixture(untrustedRun); // Metadata alone cannot opt into the autonomous transport.
    const app = createEmaFormalRoutes({ dataRoot: root });
    for (const id of ["atori", "sakana-kawaii"]) {
      expect(store.listPlaces({ personaId: id }).some(p => p.placeId === "kitchen")).toBe(id === "atori");
      const result = await runUnifiedEventDrivenLifeTick(id, {
        globalCfg, personasDir: globalCfg.personasDir, hasAvailableModel: true,
        host: { ...host, run: untrustedRun },
      });
      expect(result.modelCalls).toBe(0);
      expect(["tier2_habit", "idle"]).toContain(result.tier);
      const plan = store.getDailyPlan(id, "2026-12-18");
      expect(plan).toMatchObject({ source: "fallback", items: [] });
      expect(store.getTaskBudgetLedger(`daily-plan:${id}:2026-12-18:v0`)).toBeFalsy();
      const state = await reqJson(app, "GET", `/kernel/life-rhythm?id=${id}`);
      expect(state.data).toMatchObject({ personaId: id, modelAvailable: false, engineActive: true,
        lastTick: { atMs: Date.now(), tier: result.tier } });
    }
    expect(untrustedRun).not.toHaveBeenCalled();
    const id = "atori", day = "2026-12-18";
    const addItem = store.appendOrRescheduleDailyPlanItem(id, day, {
      actionId: "action:rest", placeId: store.getSnapshot(id).opportunity.currentLocation.placeId, note: "休息", scheduledMinute: 410,
    });
    expect(addItem).toMatchObject({ accepted: true });
    const item = addItem.item!;
    const receipt = store.submitDailyPlanStep(id, day, item);
    expect(receipt.accepted).toBe(true);
    expect(receipt.activity).toBeUndefined();
    expect(receipt.event).toBeUndefined();
    expect(store.submitDailyPlanStep(id, day, item).accepted).toBe(false);
    const original = store.getDailyPlan(id, day);
    expect(original?.items[0]?.status).toBe("completed");
    expect((await reqJson(app, "POST", "/kernel/daily-plan", { id, force: true })).data.reason).toBe("already_planned");
    expect(store.getDailyPlan(id, day)).toEqual(original);
  });

  it("never substitutes paid text for a retired main or light route, even with an authorized endpoint", async () => {
    for (const id of ["atori", "sakana-kawaii"]) {
      const modelPath = path.join(globalCfg.personasDir, id, "model-config.json");
      const bytes = JSON.stringify(id === "atori"
        ? { provider: "local", modelId: "legacy" }
        : { lightProvider: "local", lightModelId: "legacy" });
      fs.writeFileSync(modelPath, bytes);
      const options = { globalCfg, personasDir: globalCfg.personasDir, runtime: { boundedText: scriptedLifeText(host) } };
      const result = await runUnifiedEventDrivenLifeTick(id, options);
      expect(result.modelCalls).toBe(0);
      expect(store.getDailyPlan(id, "2026-12-18")).toMatchObject({ source: "fallback", items: [] });
      expect(fs.readFileSync(modelPath, "utf8")).toBe(bytes);
    }
    expect(hostCalls).toHaveLength(0);
    expect(capturedHttpTaskPayloads).toHaveLength(0);
  });

  it("starts staggered unified timers, uses only the injected endpoint, preserves per-actor pause and cleans up", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(Date.parse("2026-12-18T08:30:00+08:00"));
    for (const [id, minutes] of [["atori", 3], ["sakana-kawaii", 8]] as const) {
      store.setMeta(`life_rhythm:${id}`, JSON.stringify({ enabled: true, minIntervalMinutes: minutes, maxIntervalMinutes: minutes }));
    }
    const submissions: string[] = [];
    const plugin = new EmaFormalPlugin();
    (plugin as any).paths = { root };
    (plugin as any).appData = {
      dataPaths: async (projectId: string, appId: string) => {
        const dataDir = path.join(root, "projects", projectId, "agents", "system_agent", "app", "data", appId);
        fs.mkdirSync(dataDir, { recursive: true });
        return { dataDir, cacheDir: path.join(root, "cache"), stateDir: path.join(root, "state") };
      },
    };
    const disposers: Array<() => void | Promise<void>> = [];
    plugin.lifeTextEndpointFor = id => ({
      protocol: "ema.bounded-text/v1", provider: "penguin-go", modelId: "gemini-3.8-flash",
      maxAttempts: 1, maxInputTokens: 8000, maxOutputTokens: 1024,
      authorize: () => true, countTotalInputTokens: () => 8000,
      submitOnce: async request => {
        submissions.push(id);
        return { requestId: request.requestId, provider: request.provider, modelId: request.modelId,
          attempts: 1, inputTokens: request.inputTokens, outputTokens: 42,
          text: JSON.stringify({ plan: [{ time: "16:00", actionId: "action:stroll_square", placeId: "lighthouse-square" }] }) };
      },
    });
    await plugin.setup({
      contributions: { personas: [], worlds: [] },
      effect: (fn: () => void | Promise<void>) => {
        disposers.push(fn);
      },
    } as any);
    try {
      const next = (id: string) => Number(store.getMeta(`life_rhythm_next:${id}`));
      expect(next("atori") - Date.now()).toBe(3 * 60_000);
      expect(next("sakana-kawaii") - Date.now()).toBe(8 * 60_000);
      expect(submissions).toEqual([]);
      await vi.advanceTimersByTimeAsync(3 * 60_000 + 5);
      await runSerializedPersonaTurn("atori", async () => {});
      expect(submissions).toEqual(["atori"]);
      expect(store.getDailyPlan("atori", "2026-12-18")?.source).toBe("llm");
      const app = createEmaFormalRoutes({ dataRoot: root });
      const pause = await reqJson(app, "POST", "/kernel/life-rhythm", { id: "sakana-kawaii", enabled: false });
      expect(pause.data).toMatchObject({ enabled: false, minIntervalMinutes: 8, maxIntervalMinutes: 8 });
      expect(next("sakana-kawaii")).toBe(0);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(store.getDailyPlan("sakana-kawaii", "2026-12-18")).toBeNull();
      expect(submissions).toEqual(["atori"]);
    } finally {
      for (const dispose of disposers) await dispose();
    }
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(submissions).toEqual(["atori"]);
  });

  it("recovers an abandoned day locally and never calls a provider on behalf of a stale lease", async () => {
    const id = "atori", day = "2026-12-18";
    const key = `daily-plan:${id}:${day}:v0`;
    const lease = store.tryAcquireExecution(key, 1, 120_000);
    expect(lease.admitted).toBe(true);
    const plan = () => generateDailyWorldPlan(id, {
      globalCfg, personasDir: globalCfg.personasDir, runtime: { boundedText: scriptedLifeText(host) },
    });
    expect((await plan()).reason).toBe("LEASE_ACTIVE");
    vi.setSystemTime(Date.now() + 121_000);
    expect(await plan()).toMatchObject({ usedModel: false, plan: { source: "fallback" } });
    expect((await plan()).reason).toBe("already_planned");
    expect(hostCalls).toHaveLength(0);
    expect(store.getTaskBudgetLedger(key)).toBeFalsy();
  });

  it("counts only dispatched calls when the final tokenizer rejects a morning or tool request", async () => {
    const id = "atori";
    const boundedText = scriptedLifeText(host);
    boundedText.endpoint.countTotalInputTokens = () => 9000;
    const opts = { globalCfg, personasDir: globalCfg.personasDir, runtime: { boundedText } };
    const morning = await runUnifiedEventDrivenLifeTick(id, opts);
    expect(morning.modelCalls).toBe(0);
    expect(morning.planResult?.usedModel).toBe(false);
    store.setMeta(`pending_chat_intent:${id}`, "fixture");
    const event = await runUnifiedEventDrivenLifeTick(id, opts);
    expect(event).toMatchObject({ tier: "tier3_tool", modelCalls: 0 });
    expect(hostCalls).toHaveLength(0);
    const states = (store as any).db.prepare("SELECT status FROM execution_guard WHERE status='delivery_unknown'").all();
    expect(states).toEqual([]);
  });

  it("recovers insert failure and an interrupted local lease across restarts without resubmitting", async () => {
    const id = "atori", day = "2026-12-18";
    const opts = { globalCfg, personasDir: globalCfg.personasDir, runtime: { boundedText: scriptedLifeText(host) } };
    (store as any).db.exec(`CREATE TEMP TRIGGER fail_plan BEFORE INSERT ON daily_plans
      BEGIN SELECT RAISE(ABORT, 'fixture insertion blocked'); END;`);
    hostResponder = () => JSON.stringify({ plan: [{ time: "15:30", actionId: "action:stroll_square", placeId: "lighthouse-square" }] });
    expect(await generateDailyWorldPlan(id, opts)).toMatchObject({ usedModel: true, plan: null });
    expect(store.tryAcquireExecution(`daily-plan:${id}:${day}:local`, 3, 120_000).admitted).toBe(true);
    closeAllKernelStores();
    expect((await generateDailyWorldPlan(id, opts)).reason).toBe("LEASE_ACTIVE");
    vi.setSystemTime(Date.now() + 121_000);
    for (let i = 0; i < 3; i++) {
      closeAllKernelStores();
      expect(await generateDailyWorldPlan(id, opts)).toMatchObject({ usedModel: false, plan: { source: "fallback" } });
    }
    expect(hostCalls).toHaveLength(1);
  });

  it("recovers missing rows after an old completed attempt and limits failed local recovery to three leases", async () => {
    const day = "2026-12-18";
    const opts = { globalCfg, personasDir: globalCfg.personasDir, runtime: { boundedText: scriptedLifeText(host) } };
    for (const id of ["atori", "sakana-kawaii"]) {
      const lease = store.tryAcquireExecution(`daily-plan:${id}:${day}:v0`, 1, 120_000);
      store.settleExecution(lease.tokenId!, "completed");
    }
    expect(await generateDailyWorldPlan("atori", opts)).toMatchObject({ usedModel: false, plan: { source: "fallback" } });
    (store as any).db.exec(`CREATE TEMP TRIGGER fail_local BEFORE INSERT ON daily_plans
      BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END;`);
    for (let i = 0; i < 3; i++) expect((await generateDailyWorldPlan("sakana-kawaii", opts)).reason).toBe("stale_plan");
    expect((await generateDailyWorldPlan("sakana-kawaii", opts)).reason).toBe("LOCAL_RECOVERY_EXHAUSTED");
    expect(hostCalls).toHaveLength(0);
  });

  it.each(["pause", "s5", "recall-invalid"])("rechecks long response fences and counts submitted calls: %s", async mode => {
    const id = "atori";
    const opts = { globalCfg, personasDir: globalCfg.personasDir, runtime: { boundedText: scriptedLifeText(host) } };
    const pause = () => store.setMeta(`life_rhythm:${id}`, JSON.stringify({ enabled: false }));
    hostResponder = () => {
      if (mode === "pause") pause();
      return JSON.stringify({ plan: [{ time: "16:00", actionId: "action:stroll_square", placeId: "lighthouse-square" }] });
    };
    const result = await runUnifiedEventDrivenLifeTick(id, opts);
    expect(result.modelCalls).toBe(1);
    if (mode === "pause") {
      expect(store.getDailyPlan(id, "2026-12-18")).toBeNull();
      store.setMeta(`life_rhythm:${id}`, JSON.stringify({ enabled: true }));
      closeAllKernelStores();
      expect(await generateDailyWorldPlan(id, opts)).toMatchObject({ usedModel: false, plan: { source: "fallback" } });
      expect(hostCalls).toHaveLength(1);
      return;
    }
    const original = store.ensurePresence(id).factToken;
    store.setMeta(`pending_chat_intent:${id}`, "fixture");
    hostResponder = () => {
      if (mode === "s5") {
        store.setKillSwitch("s5_item_writes", true);
        return JSON.stringify({ tool: "rest" });
      }
      return hostCalls.length === 2 ? JSON.stringify({ tool: "recall", target: "fixture" }) : "not valid";
    };
    const tick = await runUnifiedEventDrivenLifeTick(id, opts);
    expect(tick.tier).toBe("tier3_tool");
    expect(tick.modelCalls).toBe(mode === "s5" ? 1 : 2);
    expect(hostCalls.length).toBe(1 + tick.modelCalls);
    expect(store.ensurePresence(id).factToken).toBe(original);
  });

  it("6) syncActorSleepScheduleTransition passes runtime and serializes wake-up generateDailyWorldPlan", async () => {
    const t2330 = Date.parse("2026-12-18T23:30:00+08:00");
    await syncActorSleepScheduleTransition("atori", {
      inQuietHours: true,
      nowMs: t2330,
      globalCfg,
      personasDir: globalCfg.personasDir,
    });
    expect(store.ensurePresence("atori").posture).toBe("sleeping");

    const t0730 = Date.parse("2026-12-19T07:30:00+08:00");
    const day0730 = getLocalTimeParts(t0730, "Asia/Shanghai").localTimeText.slice(0, 10);
    let wakePlanSawHost = false;
    hostResponder = () => {
      wakePlanSawHost = true;
      return JSON.stringify({
        plan: [
          { time: "15:00", placeId: "lighthouse-square", actionId: "action:stroll_square", note: "散步" },
        ],
      });
    };
    const fakeCoordinator = {
      triggerD0: vi.fn(async () => {}),
      triggerD1: vi.fn(async () => {}),
    } as any;

    const wakeRes = await syncActorSleepScheduleTransition("atori", {
      inQuietHours: false,
      nowMs: t0730,
      globalCfg,
      personasDir: globalCfg.personasDir,
      coordinator: fakeCoordinator,
      runtime: { dataRoot: root },
    });
    expect(wakeRes.action).toBe("woke_up");

    // Wait for serialized background plan generation via runSerializedPersonaTurn
    await runSerializedPersonaTurn("atori", async () => {});
    const plan = store.getDailyPlan("atori", day0730);
    expect(plan).toBeTruthy();
    expect(wakePlanSawHost).toBe(false); // runtime has no host passed; fallback plan created safely with runtime without throwing
  });

  it("7) generateDailyWorldPlan({ explicitItems }) returns usedModel=false and reason=planned_explicit", async () => {
    const t0830 = Date.parse("2026-12-18T08:30:00+08:00");
    const res = await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t0830,
      explicitItems: [
        { time: "14:00", placeId: "lighthouse-square", actionId: "action:stroll_square", note: "去灯塔广场" },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.usedModel).toBe(false);
    expect(res.reason).toBe("planned_explicit");
    expect(res.plan?.items.length).toBeGreaterThanOrEqual(1);
  });

  it("8) executeScheduledDailyStepOrLifeStep marks unreachable placeId as UNREACHABLE_PLACE and returns ok=false", async () => {
    const t1500 = Date.parse("2026-12-18T15:00:00+08:00");
    const dayDate = getLocalTimeParts(t1500, "Asia/Shanghai").localTimeText.slice(0, 10);
    store.db
      .prepare(
        `INSERT OR REPLACE INTO world_places (
          place_id, name, kind, description, is_private, connections_json, region_id, scope, source_type
        ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      )
      .run(
        "isolated-island",
        "孤立小岛",
        "outdoor",
        "没有连通道路的小岛",
        "[]",
        "town",
        "town_public",
        "builtin",
      );
    await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t1500,
      explicitItems: [
        { time: "14:30", placeId: "isolated-island", actionId: "action:rest", note: "去孤立小岛休息" },
      ],
    });
    const planBefore = store.getDailyPlan("atori", dayDate)!;
    const item = planBefore.items[0]!;
    expect(item.status).toBe("pending");

    const stepRes = executeScheduledDailyStepOrLifeStep("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t1500,
      skipDeterministicFallback: true,
    });
    expect(stepRes.ok).toBe(false);
    expect(stepRes.reason).toBe("UNREACHABLE_PLACE");
    expect(stepRes.planItemId).toBe(item.itemId);

    const planAfter = store.getDailyPlan("atori", dayDate)!;
    const updatedItem = planAfter.items.find((it) => it.itemId === item.itemId)!;
    expect(updatedItem.status).toBe("rejected");
  });

  it("9) runZeroCostHabitStep excludes both use:read: and action:read_book when readingContext.lit is false", async () => {
    const t1900 = Date.parse("2026-12-18T19:00:00+08:00");
    const snap = store.getSnapshot("atori", { nowMs: t1900 });
    const fakeStore = Object.create(store) as typeof store;
    fakeStore.getSnapshot = ((personaId: string, opts?: any) => {
      const realSnap = store.getSnapshot(personaId, opts);
      return {
        ...realSnap,
        readingContext: { lit: false, progressText: "天黑了还没开灯" },
        opportunity: {
          ...realSnap.opportunity,
          allowedTransitions: [
            { actionId: "use:read:book-1", kind: "use", label: "阅读短篇集" },
            { actionId: "action:read_book", kind: "activity", label: "看书" },
            ...realSnap.opportunity.allowedTransitions.filter(
              (t) => !t.actionId.startsWith("use:read:") && t.actionId !== "action:read_book",
            ),
            { actionId: "action:rest", kind: "activity", label: "小憩" },
          ],
        },
      };
    }) as typeof store.getSnapshot;

    const habitRes = runZeroCostHabitStep(fakeStore, "atori", t1900);
    expect(habitRes.acted).toBe(true);
    expect(habitRes.actionId).toBeTruthy();
    expect(habitRes.actionId?.startsWith("use:read:")).toBe(false);
    expect(habitRes.actionId).not.toBe("action:read_book");
    expect(habitRes.reason).not.toBe("INSUFFICIENT_LIGHT");
    expect(snap.presence.personaId).toBe("atori");
  });

  it("10) EmaActivityScheduler.startQuietBoundaryOnly triggers quiet transitions (enter & exit) without ever calling runIdleWakeupInActorSession", async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    // 22:59 CST (1 minute before 23:00 quiet start)
    vi.setSystemTime(Date.parse("2026-12-18T22:59:00+08:00"));

    const transitions: Array<{ inQuietHours: boolean; isInitialStart: boolean }> = [];
    const idleWakeups: unknown[] = [];
    const actStore = new EmaActivityStore(path.join(root, "quiet-only-activities.sqlite"));
    const scheduler = new EmaActivityScheduler({
      store: actStore,
      registry: new EmaActivityRegistry(),
      pinnedRoute: { world: "web", channelId: "web:chatroom:atori", scope: "web:chatroom:atori" },
      policy: {
        quietHoursStartMinute: 23 * 60,
        quietHoursEndMinute: 7 * 60,
        timeZone: "Asia/Shanghai",
      },
      now: () => Date.now(),
      onQuietHoursTransition: async ({ inQuietHours, isInitialStart }) => {
        transitions.push({ inQuietHours, isInitialStart });
      },
      runIdleWakeupInActorSession: async (input) => {
        idleWakeups.push(input);
        return { acted: false, postedProactive: false };
      },
    });

    try {
      scheduler.startQuietBoundaryOnly();
      expect(scheduler.getStatus().running).toBe(false);
      expect(scheduler.getStatus().nextWakeAtMs).toBeNull();
      expect(transitions).toHaveLength(0);

      // Advance 2 minutes across 23:00 quiet start
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(transitions).toEqual([{ inQuietHours: true, isInitialStart: false }]);
      expect(idleWakeups).toHaveLength(0);
      expect(scheduler.getStatus().running).toBe(false);
      expect(scheduler.getStatus().nextWakeAtMs).toBeNull();

      // Advance 8 hours across 07:00 quiet exit
      await vi.advanceTimersByTimeAsync(8 * 3600_000);
      expect(transitions).toEqual([
        { inQuietHours: true, isInitialStart: false },
        { inQuietHours: false, isInitialStart: false },
      ]);
      expect(idleWakeups).toHaveLength(0);
      expect(scheduler.getStatus().running).toBe(false);
      expect(scheduler.getStatus().nextWakeAtMs).toBeNull();
    } finally {
      await scheduler.disposeAsync();
    }
  });

  it("11) autonomous early sleep on high fatigue (>= 88) executes action:sleep at 0 LLM and triggers sleep micro-dream once", async () => {
    const t1400 = Date.parse("2026-12-18T14:00:00+08:00");
    vi.setSystemTime(t1400);

    // Seed today plan so tick proceeds directly to Tier 2b habit step
    await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t1400,
      explicitItems: [
        { time: "19:00", placeId: "lighthouse-square", actionId: "action:stroll_square", note: "傍晚去散步" },
      ],
    });

    const app = createEmaFormalRoutes({ dataRoot: root, host });
    const mv = await reqJson(app, "POST", "/kernel/move-to", {
      personaId: "atori",
      targetLocationId: store.resolveSleepLocationId("atori"),
    });
    expect(mv.status).toBe(200);

    store.db
      .prepare(
        `INSERT INTO actor_needs (persona_id, hunger, fatigue, mood, updated_at)
         VALUES (?, 20, 90, 65, ?)
         ON CONFLICT(persona_id) DO UPDATE SET hunger = 20, fatigue = 90, mood = 65, updated_at = excluded.updated_at`,
      )
      .run("atori", t1400);

    // Seed a worldRouteSessionId so triggerD0 is also verified
    const chatPath = path.join(globalCfg.personasDir, "atori", "chat-session.json");
    const chatData = fs.existsSync(chatPath)
      ? JSON.parse(fs.readFileSync(chatPath, "utf8"))
      : {
          personaId: "atori",
          agentId: "ema_formal_atori",
          title: "亚托莉",
          updatedAt: new Date(t1400).toISOString(),
          messages: [],
        };
    chatData.worldRouteSessionId = "sess-sleep-dream-1";
    fs.writeFileSync(chatPath, JSON.stringify(chatData, null, 2), "utf8");

    const triggerD0 = vi.fn(async () => null);
    const triggerD1 = vi.fn(async () => null);
    const coordinator = { triggerD0, triggerD1 } as any;

    const tickRes = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      coordinator,
      nowMs: t1400,
    });
    expect(tickRes.ok).toBe(true);
    expect(tickRes.tier).toBe("tier2_habit");
    expect(tickRes.reason).toBe("habit_autonomous_sleep");
    expect(tickRes.modelCalls).toBe(0);
    expect(tickRes.habitResult?.enteredSleep).toBe(true);
    expect(tickRes.snapshot.presence.posture).toBe("sleeping");
    expect(hostCalls).toHaveLength(0);

    await vi.waitFor(() => {
      expect(triggerD0).toHaveBeenCalledTimes(1);
      expect(triggerD1).toHaveBeenCalledTimes(1);
    });
  });

  it("12) excited actor (mood >= 88, fatigue < 90) stays awake at 23:45 without QUIET_HOURS_ACTIVE or forced sleep", async () => {
    const t2345 = Date.parse("2026-12-18T23:45:00+08:00");
    vi.setSystemTime(t2345);

    await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t2345,
      explicitItems: [
        { time: "09:00", placeId: "lighthouse-square", actionId: "action:stroll_square", note: "上午散步" },
      ],
    });
    // Mark morning item as already completed so 23:45 proceeds cleanly to Tier 2b habit
    const dayDate = getLocalTimeParts(t2345, "Asia/Shanghai").localTimeText.slice(0, 10);
    const plan = store.getDailyPlan("atori", dayDate)!;
    store.markDailyPlanItemRejected("atori", dayDate, plan.items[0]!.itemId, "ALREADY_DONE");

    store.db
      .prepare(
        `INSERT INTO actor_needs (persona_id, hunger, fatigue, mood, updated_at)
         VALUES (?, 20, 65, 90, ?)
         ON CONFLICT(persona_id) DO UPDATE SET hunger = 20, fatigue = 65, mood = 90, updated_at = excluded.updated_at`,
      )
      .run("atori", t2345);

    const tickRes = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t2345,
    });
    expect(tickRes.ok).toBe(true);
    expect(tickRes.reason).not.toBe("QUIET_HOURS_ACTIVE");
    expect(tickRes.reason).not.toBe("habit_autonomous_sleep");
    expect(tickRes.snapshot.presence.posture).not.toBe("sleeping");
    expect(tickRes.modelCalls).toBe(0);
  });

  it("13) natural wake-up unlocks sleeping actor at 0 LLM once rested (>= 5h & fatigue <= 18), while keeping short sleep locked", async () => {
    const t0100 = Date.parse("2026-12-18T01:00:00+08:00");
    vi.setSystemTime(t0100);

    const app = createEmaFormalRoutes({ dataRoot: root, host });
    await reqJson(app, "POST", "/kernel/move-to", {
      personaId: "atori",
      targetLocationId: store.resolveSleepLocationId("atori"),
    });
    store.db
      .prepare(
        `INSERT INTO actor_needs (persona_id, hunger, fatigue, mood, updated_at)
         VALUES (?, 20, 42, 70, ?)
         ON CONFLICT(persona_id) DO UPDATE SET hunger = 20, fatigue = 42, mood = 70, updated_at = excluded.updated_at`,
      )
      .run("atori", t0100);

    const sleepRcpt = store.submitIntent({
      personaId: "atori",
      actionId: "action:sleep",
      idempotencyKey: "sleep-natural-wake-test",
      expectedFactToken: store.ensurePresence("atori").factToken,
      nowMs: t0100,
    });
    expect(sleepRcpt.accepted).toBe(true);
    expect(store.ensurePresence("atori").posture).toBe("sleeping");

    // After 1 hour (02:00): still sleeping (fatigue = 42 - 5 = 37, elapsed = 1h < 5h)
    const t0200 = t0100 + 3600_000;
    vi.setSystemTime(t0200);
    const earlyTick = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t0200,
    });
    expect(earlyTick.ok).toBe(false);
    expect(earlyTick.reason).toBe("ACTOR_SLEEPING_LOCKED");
    expect(earlyTick.snapshot.presence.posture).toBe("sleeping");

    // Seed plan so after waking up at 07:00 the tick runs Tier 2 cleanly with 0 LLM
    await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t0100 + 6 * 3600_000,
      explicitItems: [
        { time: "10:00", placeId: "lighthouse-square", actionId: "action:stroll_square", note: "上午散步" },
      ],
    });

    // After 6 hours (07:00): fatigue = 42 - 30 = 12 <= 18 -> naturally wakes up at 0 LLM!
    const t0700 = t0100 + 6 * 3600_000;
    vi.setSystemTime(t0700);
    const wakeTick = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t0700,
    });
    expect(wakeTick.ok).toBe(true);
    expect(wakeTick.modelCalls).toBe(0);
    expect(wakeTick.snapshot.presence.posture).not.toBe("sleeping");
  });

  it("14) GET /kernel/sleep-schedule reports autonomousSleep: true & needs, and POST { clearOverride: true } / { mode: 'autonomous' } clears overrides", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root, host });

    const initialGet = await reqJson(app, "GET", "/kernel/sleep-schedule?id=atori");
    expect(initialGet.status).toBe(200);
    expect(initialGet.data.ok).toBe(true);
    expect(initialGet.data.hasExplicitOverride).toBe(false);
    expect(initialGet.data.autonomousSleep).toBe(true);
    expect(initialGet.data.needs).toBeDefined();
    expect(typeof initialGet.data.needs.fatigue).toBe("number");

    const setRes = await reqJson(app, "POST", "/kernel/sleep-schedule", {
      id: "atori",
      quietHoursStartMinute: 23 * 60,
      quietHoursEndMinute: 7 * 60,
      applyNow: false,
    });
    expect(setRes.status).toBe(200);
    expect(setRes.data.hasExplicitOverride).toBe(true);
    expect(setRes.data.autonomousSleep).toBe(false);

    const overriddenGet = await reqJson(app, "GET", "/kernel/sleep-schedule?id=atori");
    expect(overriddenGet.status).toBe(200);
    expect(overriddenGet.data.hasExplicitOverride).toBe(true);
    expect(overriddenGet.data.autonomousSleep).toBe(false);

    const clearedRes = await reqJson(app, "POST", "/kernel/sleep-schedule", {
      id: "atori",
      clearOverride: true,
    });
    expect(clearedRes.status).toBe(200);
    expect(clearedRes.data.ok).toBe(true);
    expect(clearedRes.data.hasExplicitOverride).toBe(false);
    expect(clearedRes.data.autonomousSleep).toBe(true);
    expect(clearedRes.data.snapshot).toBeDefined();

    const afterClearGet = await reqJson(app, "GET", "/kernel/sleep-schedule?id=atori");
    expect(afterClearGet.status).toBe(200);
    expect(afterClearGet.data.hasExplicitOverride).toBe(false);
    expect(afterClearGet.data.autonomousSleep).toBe(true);

    // Also verify { mode: "autonomous" } clears an explicit override
    await reqJson(app, "POST", "/kernel/sleep-schedule", {
      id: "atori",
      quietHoursStartMinute: 22 * 60,
      quietHoursEndMinute: 6 * 60,
      applyNow: false,
    });
    const modeRes = await reqJson(app, "POST", "/kernel/sleep-schedule", {
      id: "atori",
      mode: "autonomous",
    });
    expect(modeRes.status).toBe(200);
    expect(modeRes.data.hasExplicitOverride).toBe(false);
    expect(modeRes.data.autonomousSleep).toBe(true);
  });

  it("15) POST /kernel/life-rhythm { triggerNow: true } delegates to runUnifiedEventDrivenLifeTick when S5 is enabled", async () => {
    const t0900 = Date.parse("2026-12-18T09:00:00+08:00");
    vi.setSystemTime(t0900);
    await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: t0900,
      explicitItems: [
        { time: "19:00", placeId: "lighthouse-square", actionId: "action:stroll_square", note: "傍晚散步" },
      ],
    });

    const app = createEmaFormalRoutes({ dataRoot: root, host });
    const res = await reqJson(app, "POST", "/kernel/life-rhythm", {
      id: "atori",
      triggerNow: true,
    });
    expect(res.status).toBe(200);
    expect(res.data.ok).toBe(true);
    expect(res.data.stepResult).toBeDefined();
    expect(res.data.stepResult.ok).toBe(true);
    expect(res.data.stepResult.tier).toBe("tier2_habit");
    expect(res.data.stepResult.modelCalls).toBe(0);
    expect(res.data.snapshot.recentEvents.length).toBeGreaterThanOrEqual(1);
  });
});
