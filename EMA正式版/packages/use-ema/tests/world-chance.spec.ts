import { scriptedLifeText } from "./budget-fixture.js";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PenguinServerLLMClient,
  ensureEmaGlobalConfig,
  evaluateWorldWeather,
  getOfferingBySourceId,
} from "@prism-shadow/EverMemoryArchive";
import {
  buildRichToolEnvironmentPrompt,
  buildWorldAgentPrompt,
  closeAllBudgetLedgers,
  closeAllKernelStores,
  createEmaFormalRoutes,
  createPersona,
  getOrCreateKernelStore,
  getPersonaChatState,
  generateDailyWorldPlan,
  livingPerception,
  parseWorldAgentProposal,
  resolveWorldAgentProposalToInput,
  runUnifiedEventDrivenLifeTick,
  runWorldChanceCycle,
  setDataRootOverride,
  setPersonaModelConfig,
  setPersonasDirOverride,
  writeChatSessionAtomic,
  type WorkbenchHost,
} from "../src/index.js";
import { getOrCreateSystemImageBudgetLedger } from "../src/services/budget-ledger.js";
import { bindBudgetFixture } from "./budget-fixture.js";

const T_ACTIVE = Date.parse("2026-12-18T10:00:00+08:00");
const HOUR = 3600_000;

describe("World Agent Phase B-1: WorldChance Runner, Three-Tier Integration & Kernel Routes", () => {
  let root: string;
  let globalCfg: ReturnType<typeof ensureEmaGlobalConfig>;
  let store: ReturnType<typeof getOrCreateKernelStore>;
  let hostCalls: Array<{ agentId?: string; prompt: string }>;
  let hostResponder: (prompt: string) => string;
  let host: WorkbenchHost;
  let server: http.Server | null = null;
  let prevApiUrl: string | undefined;
  let prevApiToken: string | undefined;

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

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T_ACTIVE);
    root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-world-chance-"));
    setDataRootOverride(root);
    prevApiUrl = process.env.PENGUIN_API_URL;
    prevApiToken = process.env.PENGUIN_API_TOKEN;

    hostCalls = [];
    hostResponder = () => '{"kind":"none","reason":"今天适合保持风平浪静"}';
    host = {
      createSession: async (opts) => {
        hostCalls.push({ agentId: opts?.agentId, prompt: "" });
        return { sessionId: `wc-sess-${hostCalls.length}` };
      },
      run: async (sessionId, inputs) => {
        const last = hostCalls.at(-1);
        if (last) last.prompt = inputs[0]!.text;
        return { sessionId, queued: true };
      },
      sessionResult: async () => ({
        status: "completed",
        text: hostResponder(hostCalls.at(-1)?.prompt || ""),
        error: null,
      }),
    };
    bindBudgetFixture(host.run!);

    globalCfg = ensureEmaGlobalConfig({ dataRoot: root });
    store = getOrCreateKernelStore(globalCfg);
    store.setKillSwitch("s5_reality_projection", false);
    store.setKillSwitch("s5_item_writes", false);
    store.setKillSwitch("world_chance_events", false);

    createPersona(
      { id: "atori", name: "亚托莉", displayName: "亚托莉", owner: "夏生", summary: "喜欢逛街和看书" },
      globalCfg.personasDir,
      globalCfg,
    );
    setPersonaModelConfig(
      "atori",
      {
        provider: "penguin-go",
        modelId: "gemini-4-neon",
        lightProvider: "penguin-go",
        lightModelId: "gemini-3.8-flash",
      },
      globalCfg.personasDir,
    );
    store.installAbundanceBatch1({ personaId: "atori", dryRun: false, nowMs: T_ACTIVE });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    if (prevApiUrl === undefined) delete process.env.PENGUIN_API_URL;
    else process.env.PENGUIN_API_URL = prevApiUrl;
    if (prevApiToken === undefined) delete process.env.PENGUIN_API_TOKEN;
    else process.env.PENGUIN_API_TOKEN = prevApiToken;

    closeAllBudgetLedgers();
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    if (root && fs.existsSync(root)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns skippedNone: true with 0 world mutations when WorldAgent returns none, and expires due events first", async () => {
    // Seed an already-due event to verify Step 1 expires it before evaluating chance gate
    const dueRes = store.proposeWorldEvent({
      naturalKey: "pre-due-notice",
      eventKind: "town_board_notice",
      placeId: "bookshop",
      title: "昨日过期告示",
      description: "应该在周期开头被自动清理。",
      provenanceKind: "town_notice",
      provenanceRef: "board:bookshop:old",
      startsAt: T_ACTIVE - 14 * HOUR,
      expiresAt: T_ACTIVE - 12 * HOUR,
      nowMs: T_ACTIVE - 14 * HOUR,
      bypassCooldown: true,
    });
    expect(dueRes.accepted).toBe(true);

    // Without host/model available -> 0 LLM NO_MODEL_AVAILABLE (still expires due events)
    const noModelRes = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: T_ACTIVE,
      forceRollEligible: true,
    });
    expect(noModelRes.ok).toBe(true);
    expect(noModelRes.usedModel).toBe(false);
    expect(noModelRes.expiredCount).toBe(1);
    expect(noModelRes.reason).toBe("NO_MODEL_AVAILABLE");
    expect(store.listWorldEvents({ status: "active", activeAtMs: T_ACTIVE })).toHaveLength(0);

    // Dry-run returns eligible publicContext & candidates with 0 model calls
    const dryRes = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      nowMs: T_ACTIVE,
      dryRun: true,
      forceRollEligible: true,
    });
    expect(dryRes.ok).toBe(true);
    expect(dryRes.usedModel).toBe(false);
    expect(dryRes.reason).toBe("dry_run_eligible");
    expect(dryRes.candidates?.places.length).toBeGreaterThan(0);
    expect(hostCalls).toHaveLength(0);

    // Live mock host returns "none"
    hostResponder = () => '```json\n{"kind":"none","reason":"海风轻柔，小镇今日风平浪静"}\n```';
    const res = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      nowMs: T_ACTIVE,
      forceRollEligible: true,
    });
    expect(res.ok).toBe(true);
    expect(res.usedModel).toBe(true);
    expect(res.skippedNone).toBe(true);
    expect(res.proposedEvent).toBeUndefined();
    expect(res.activeEvents).toEqual([]);
    expect(store.listWorldEvents()).toHaveLength(1); // only the expired pre-due-notice
    expect(hostCalls).toHaveLength(1);
    expect(hostCalls[0]?.agentId).toBe("ema_world_agent");

    // Execution guard prevents a duplicate run in the same slotKey
    const replayBlocked = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      nowMs: T_ACTIVE + 60_000,
      forceRollEligible: true,
    });
    expect(replayBlocked.usedModel).toBe(false);
    expect(replayBlocked.reason).toBe("EXECUTION_GUARD_BLOCKED:ALREADY_COMPLETED");

    // Task budget & system ledger tracked under __world_agent__ / world_agent
    const taskLedger = store.getTaskBudgetLedger(`world-chance:${dryRes.slotKey}`);
    expect(taskLedger?.personaId).toBe("__world_agent__");
    expect(taskLedger?.taskType).toBe("world_event");
    expect(taskLedger?.textAttempts).toBe(1);

    const sysLedger = getOrCreateSystemImageBudgetLedger(globalCfg);
    const entries = sysLedger.listRecentEntries(10);
    expect(entries.some((e) => e.world === "world_agent" && e.summary === "世界偶然事件检查")).toBe(true);
  });

  it("accepts all 5 valid whitelisted proposals and fail-closed rejects hallucinated/private targets", async () => {
    const db = new DatabaseSync(store.dbPath);
    try {
      // 1) weather_gust (with fenced JSON and clamped durationMinutes)
      hostResponder = () =>
        '```json\n{"kind":"weather_gust","placeId":"lighthouse-square","title":"阵阵海风骤雨","description":"灯塔广场飘起一阵清爽海雨。","durationMinutes":999,"weatherCondition":"rainy"}\n```';
      const weatherRes = await runWorldChanceCycle({
        globalCfg,
        personasDir: globalCfg.personasDir,
        host,
        nowMs: T_ACTIVE,
        forceRollEligible: true,
        naturalKey: "wc-test-weather",
      });
      expect(weatherRes.ok).toBe(true);
      expect(weatherRes.usedModel).toBe(true);
      expect(weatherRes.skippedNone).toBe(false);
      expect(weatherRes.proposedEvent?.eventKind).toBe("weather_gust");
      // Duration clamped to <= 240 min
      expect(weatherRes.proposedEvent!.expiresAt - weatherRes.proposedEvent!.startsAt).toBe(
        240 * 60_000,
      );
      expect(evaluateWorldWeather(T_ACTIVE, { db }).isRainy).toBe(true);

      // 2) supply_shift (+5h later, delayHours clamped to [1,2])
      const tSupply = T_ACTIVE + 5 * HOUR;
      vi.setSystemTime(tSupply);
      hostResponder = () =>
        JSON.stringify({
          kind: "supply_shift",
          placeId: "midnight-bakery",
          targetRef: "src:bakery:croissant",
          title: "黄油配送稍晚",
          description: "牛角包今天晚些出炉。",
          durationMinutes: 10,
          delayHours: 5,
        });
      const supplyRes = await runWorldChanceCycle({
        globalCfg,
        personasDir: globalCfg.personasDir,
        host,
        nowMs: tSupply,
        forceRollEligible: true,
        naturalKey: "wc-test-supply",
      });
      expect(supplyRes.ok).toBe(true);
      expect(supplyRes.proposedEvent?.eventKind).toBe("supply_shift");
      expect(supplyRes.proposedEvent!.expiresAt - supplyRes.proposedEvent!.startsAt).toBe(
        30 * 60_000,
      );
      expect(getOfferingBySourceId(db, "src:bakery:croissant")!.opensHour).toBe(20); // 18 + clamped 2

      // 3) facility_pause (+10h, using another day active hour)
      const tFacility = Date.parse("2026-12-19T10:00:00+08:00");
      vi.setSystemTime(tFacility);
      hostResponder = () =>
        JSON.stringify({
          kind: "facility_pause",
          placeId: "bookshop",
          targetRef: "obj:new-books-shelf",
          title: "书架整理盘点",
          description: "书店正在整理新到的旧书架，暂不可翻看。",
          durationMinutes: 90,
        });
      const facRes = await runWorldChanceCycle({
        globalCfg,
        personasDir: globalCfg.personasDir,
        host,
        nowMs: tFacility,
        forceRollEligible: true,
        naturalKey: "wc-test-facility",
      });
      expect(facRes.ok).toBe(true);
      expect(facRes.proposedEvent?.eventKind).toBe("facility_pause");

      // 4) town_board_notice (+5h)
      const tNotice = Date.parse("2026-12-19T15:00:00+08:00");
      vi.setSystemTime(tNotice);
      hostResponder = () =>
        JSON.stringify({
          kind: "town_board_notice",
          placeId: "seaside-cafe",
          title: "手冲分享角",
          description: "海边咖啡馆门口贴了今日咖啡豆风味小黑板。",
          durationMinutes: 120,
        });
      const noticeRes = await runWorldChanceCycle({
        globalCfg,
        personasDir: globalCfg.personasDir,
        host,
        nowMs: tNotice,
        forceRollEligible: true,
        naturalKey: "wc-test-notice",
      });
      expect(noticeRes.ok).toBe(true);
      expect(noticeRes.proposedEvent?.eventKind).toBe("town_board_notice");

      // 5) lost_or_washed_ashore (+1 day)
      const tDrift = Date.parse("2026-12-20T10:00:00+08:00");
      vi.setSystemTime(tDrift);
      hostResponder = () =>
        JSON.stringify({
          kind: "lost_or_washed_ashore",
          placeId: "town-park",
          title: "贝壳风铃",
          description: "公园草坪边留着一串海风吹来的小贝壳风铃。",
          durationMinutes: 180,
        });
      const driftRes = await runWorldChanceCycle({
        globalCfg,
        personasDir: globalCfg.personasDir,
        host,
        nowMs: tDrift,
        forceRollEligible: true,
        naturalKey: "wc-test-drift",
      });
      expect(driftRes.ok).toBe(true);
      expect(driftRes.proposedEvent?.eventKind).toBe("lost_or_washed_ashore");
      expect(store.getItemProjection(String(driftRes.proposedEvent!.payload.driftItemId))).not.toBeNull();

      // Fail-closed hallucinated & private targets (direct resolver + cycle check)
      const tFail = Date.parse("2026-12-21T10:00:00+08:00");
      vi.setSystemTime(tFail);
      const dryOpp = await runWorldChanceCycle({
        globalCfg,
        personasDir: globalCfg.personasDir,
        host,
        nowMs: tFail,
        dryRun: true,
        forceRollEligible: true,
      });
      const cands = dryOpp.candidates!;

      // Hallucinated source
      expect(
        resolveWorldAgentProposalToInput(
          parseWorldAgentProposal(
            JSON.stringify({
              kind: "supply_shift",
              placeId: "midnight-bakery",
              targetRef: "src:fake:cake",
              title: "幻觉货源",
              description: "不存在",
            }),
          ),
          cands,
          "nk-bad-1",
          tFail,
        ),
      ).toEqual({
        ok: false,
        reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
        detail: expect.any(String),
      });

      // Private place / residence
      for (const badPlace of ["private-storage", "home-living-room", "residence-atori"]) {
        expect(
          resolveWorldAgentProposalToInput(
            parseWorldAgentProposal(
              JSON.stringify({
                kind: "town_board_notice",
                placeId: badPlace,
                title: "私密入侵",
                description: "不应通过",
              }),
            ),
            cands,
            `nk-bad-${badPlace}`,
            tFail,
          ).ok,
        ).toBe(false);
      }

      // Prose cannot be guessed as JSON
      expect(
        parseWorldAgentProposal('我觉得今天不错：{"kind":"none","reason":"安静"}'),
      ).toBeNull();

      // Cycle rejects hallucinated target via mock host with 0 new world_events rows
      const countBefore = store.listWorldEvents().length;
      hostResponder = () =>
        JSON.stringify({
          kind: "facility_pause",
          placeId: "private-storage",
          targetRef: "obj:hallucinated",
          title: "非法",
          description: "幻觉设施",
        });
      const badCycle = await runWorldChanceCycle({
        globalCfg,
        personasDir: globalCfg.personasDir,
        host,
        nowMs: tFail,
        forceRollEligible: true,
        naturalKey: "wc-test-hallucination",
      });
      expect(badCycle.ok).toBe(false);
      expect(badCycle.usedModel).toBe(true);
      expect(badCycle.reason).toBe("INVALID_WORLD_AGENT_PROPOSAL");
      expect(store.listWorldEvents()).toHaveLength(countBefore);
    } finally {
      db.close();
    }
  });

  it("isolates WorldAgent PenguinServerLLMClient session (ema_world_agent, deny-all, low, no chat-session pollution)", async () => {
    // Seed a persistent chat session for atori to prove it is never touched
    const beforeChat = getPersonaChatState("atori", globalCfg.personasDir);
    writeChatSessionAtomic(path.join(globalCfg.personasDir, "atori"), {
      ...beforeChat,
      worldRouteSessionId: "atori-persistent-route-sess-1",
      messages: [
        {
          id: "msg-1",
          role: "user",
          text: "秘密私聊消息",
          createdAt: "2026-12-18T09:00:00+08:00",
        },
      ],
    });

    server = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/api/projects/default_project/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            providers: { "penguin-go": { apiKeyMasked: "sk-***" } },
            models: [
              {
                provider: "penguin-go",
                modelId: "gemini-3.8-flash",
                displayName: "Gemini 3.8 Flash",
              },
            ],
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url === "/api/projects/default_project/agents") {
        res.writeHead(201, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, agent: { agentId: "ema_world_agent" } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as { port: number };
    process.env.PENGUIN_API_URL = `http://127.0.0.1:${addr.port}`;
    process.env.PENGUIN_API_TOKEN = "test-token";

    const spy = vi
      .spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession")
      .mockImplementation(async (_prompt, opts) => {
        const invoke = async () => ({
          text: '{"kind":"town_board_notice","placeId":"lighthouse-square","title":"灯塔风铃展","description":"广场长椅旁挂起了海风贝壳风铃。","durationMinutes":90}',
          thinking: "",
          sessionId: "ephemeral-world-agent-sess",
          provider: "penguin-go",
          modelId: "gemini-3.8-flash",
          metrics: {
            latencyMs: 50,
            promptTokens: 300,
            cachedTokens: 0,
            thoughtsTokens: 0,
            responseTokens: 40,
            totalTokens: 340,
            costUsd: 0.0004,
          },
        });
        return opts?.submitTask ? opts.submitTask(invoke) : invoke();
      });

    const res = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      runtime: { dataRoot: root },
      nowMs: T_ACTIVE,
      forceRollEligible: true,
    });

    expect(res.ok).toBe(true);
    expect(res.usedModel).toBe(true);
    expect(res.proposedEvent?.eventKind).toBe("town_board_notice");
    expect(spy).toHaveBeenCalledTimes(1);
    const callOpts = spy.mock.calls[0]![1]!;
    expect(callOpts.sessionId).toBeUndefined();
    expect(callOpts.agentId).toBe("ema_world_agent");
    expect(callOpts.approvalMode).toBe("deny-all");
    expect(callOpts.thinkingLevel).toBe("low");
    expect(callOpts.timeoutMs).toBe(15_000);

    // Atori's persistent chat-session.json is completely untouched
    const afterChat = getPersonaChatState("atori", globalCfg.personasDir);
    expect(afterChat.worldRouteSessionId).toBe("atori-persistent-route-sess-1");
    expect(afterChat.messages).toHaveLength(1);
    expect(afterChat.messages[0]?.text).toBe("秘密私聊消息");

    // Failed / timed-out call settles execution guard as delivery_unknown
    const tFail = Date.parse("2026-12-19T10:00:00+08:00");
    vi.setSystemTime(tFail);
    spy.mockRejectedValueOnce(new Error("timeout 15000ms"));
    const failRes = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      runtime: { dataRoot: root },
      nowMs: tFail,
      forceRollEligible: true,
      naturalKey: "wc-timeout-case",
    });
    expect(failRes.ok).toBe(false);
    expect(failRes.usedModel).toBe(true);
    expect(failRes.reason).toContain("WORLD_AGENT_CALL_FAILED");
    const guardDb = new DatabaseSync(store.dbPath);
    try {
      const row = guardDb
        .prepare(`SELECT status FROM execution_guard WHERE natural_key = 'wc-timeout-case'`)
        .get() as { status: string };
      expect(row.status).toBe("delivery_unknown");
    } finally {
      guardDb.close();
    }
  });

  it("perceives activeWorldEvents in livingPerception & Tier 3 prompt and wakes each persona at most once per event", async () => {
    // Seed daily plan so Tier 1 doesn't consume the tick
    await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: T_ACTIVE,
      explicitItems: [
        {
          scheduledMinute: 22 * 60,
          actionId: "action:rest",
          placeId: "home-living-room",
          note: "晚上休息",
        },
      ],
    });

    // Move atori to lighthouse-square
    const p0 = store.ensurePresence("atori");
    expect(
      store.submitIntent({
        personaId: "atori",
        actionId: "move:lighthouse-square",
        targetLocationId: "lighthouse-square",
        idempotencyKey: "move-atori-sq",
        expectedFactToken: p0.factToken,
        nowMs: T_ACTIVE - 60_000,
      }).accepted,
    ).toBe(true);

    // Propose an active notice at lighthouse-square and an active notice at bookshop (other place)
    const sqNotice = store.proposeWorldEvent({
      naturalKey: "sq-notice-1",
      eventKind: "town_board_notice",
      placeId: "lighthouse-square",
      title: "海湾灯塔画展",
      description: "广场公告栏贴出了周末水彩小展的海报。",
      provenanceKind: "town_notice",
      provenanceRef: "board:lighthouse-square:1",
      startsAt: T_ACTIVE - 10_000,
      expiresAt: T_ACTIVE + 2 * HOUR,
      nowMs: T_ACTIVE - 10_000,
      bypassCooldown: true,
    });
    const bookshopNotice = store.proposeWorldEvent({
      naturalKey: "bs-notice-1",
      eventKind: "town_board_notice",
      placeId: "bookshop",
      title: "书店内部签售",
      description: "不应出现在灯塔广场的感知中。",
      provenanceKind: "town_notice",
      provenanceRef: "board:bookshop:1",
      startsAt: T_ACTIVE - 10_000,
      expiresAt: T_ACTIVE + 2 * HOUR,
      nowMs: T_ACTIVE - 10_000,
      bypassCooldown: true,
    });
    expect(sqNotice.accepted && bookshopNotice.accepted).toBe(true);

    // 1. livingPerception shows local event only
    const perception = livingPerception(globalCfg, "atori");
    expect(perception).toContain("眼前环境变化：");
    expect(perception).toContain("海湾灯塔画展");
    expect(perception).not.toContain("书店内部签售");

    // 2. buildRichToolEnvironmentPrompt section 1 shows "- 眼前突发状况："
    const snap = store.getSnapshot("atori", { nowMs: T_ACTIVE });
    const toolPrompt = buildRichToolEnvironmentPrompt({
      charName: "亚托莉",
      personaId: "atori",
      snapshot: snap,
      personasDir: globalCfg.personasDir,
      nowMs: T_ACTIVE,
    });
    expect(toolPrompt).toContain("### 1. 此时此地感官现场");
    expect(toolPrompt).toContain("- 眼前突发状况：海湾灯塔画展");
    expect(toolPrompt).not.toContain("书店内部签售");

    // 3. First Tier 3 tick reacts ONCE to world_event
    hostResponder = () => '{"thought":"看到灯塔画展海报了，停下看看风景","tool":"rest"}';
    const tick1 = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: T_ACTIVE,
      hasAvailableModel: true,
    });
    expect(tick1.ok).toBe(true);
    expect(tick1.tier).toBe("tier3_tool");
    expect(tick1.triggeredEvent).toBe("world_event");
    expect(tick1.modelCalls).toBe(1);
    expect(
      store.getMeta(`world_event_react_last_at:atori:${sqNotice.event!.eventId}`),
    ).toBe(String(T_ACTIVE));

    // 4. Subsequent ticks do NOT re-wake Tier 3 for the same event (cooldown prevents storm)
    const tick2 = await runUnifiedEventDrivenLifeTick("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      runtime: { boundedText: scriptedLifeText(host) },
      nowMs: T_ACTIVE + 10 * 60_000,
      hasAvailableModel: true,
    });
    expect(tick2.modelCalls).toBe(0);
    expect(tick2.tier).not.toBe("tier3_tool");
  });

  it("leaks zero persona private chat, cognitive-state, memories, or private rooms into WorldAgent prompt", async () => {
    const SECRET_CHAT_KW = "SECRET_PRIVATE_CHAT_TOKEN_ALPHA_771";
    const SECRET_COG_KW = "SECRET_COGNITIVE_THOUGHT_BETA_882";
    const SECRET_EXP_KW = "SECRET_ACTOR_EXPERIENCE_GAMMA_993";
    const SECRET_PLAN_KW = "SECRET_DAILY_PLAN_DELTA_445";

    const baseChat = getPersonaChatState("atori", globalCfg.personasDir);
    writeChatSessionAtomic(path.join(globalCfg.personasDir, "atori"), {
      ...baseChat,
      messages: [
        {
          id: "u1",
          role: "user",
          text: SECRET_CHAT_KW,
          createdAt: "2026-12-18T08:00:00+08:00",
        },
        {
          id: "a1",
          role: "assistant",
          text: `收到 ${SECRET_CHAT_KW}`,
          createdAt: "2026-12-18T08:00:05+08:00",
        },
      ],
    });
    fs.writeFileSync(
      path.join(globalCfg.personasDir, "atori", "cognitive-state.json"),
      JSON.stringify({ secretThought: SECRET_COG_KW }),
    );
    store.recordActorExperience({
      personaId: "atori",
      kind: "thought",
      summary: SECRET_EXP_KW,
      subjectiveNote: SECRET_CHAT_KW,
      occurredAt: T_ACTIVE - 1000,
    });
    await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: T_ACTIVE,
      explicitItems: [
        {
          scheduledMinute: 12 * 60,
          actionId: "action:rest",
          placeId: "home-living-room",
          note: SECRET_PLAN_KW,
        },
      ],
    });

    const dry = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      nowMs: T_ACTIVE,
      dryRun: true,
      forceRollEligible: true,
    });
    expect(dry.ok).toBe(true);
    const prompt = buildWorldAgentPrompt(dry.publicContext!, dry.candidates!);

    // "none" option appears FIRST
    const noneIdx = prompt.indexOf('{"kind":"none"');
    const supplyIdx = prompt.indexOf("supply_shift");
    expect(noneIdx).toBeGreaterThan(-1);
    expect(supplyIdx).toBeGreaterThan(noneIdx);

    // Zero private leaks
    expect(prompt).not.toContain(SECRET_CHAT_KW);
    expect(prompt).not.toContain(SECRET_COG_KW);
    expect(prompt).not.toContain(SECRET_EXP_KW);
    expect(prompt).not.toContain(SECRET_PLAN_KW);
    expect(prompt).not.toContain("private-storage");
    expect(prompt).not.toContain("home-living-room");
    expect(prompt).not.toContain("residence-atori");
  });

  it("exposes GET /kernel/world-events, POST /kernel/world-chance/tick, and activeWorldEvents on overworld & world-scene", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root, host });

    // 1. Dry-run tick via route (default dryRun: true)
    const dryRoute = await reqJson(app, "POST", "/kernel/world-chance/tick", {
      forceRollEligible: true,
      ignoreActiveHours: true,
      nowMs: T_ACTIVE,
    });
    expect(dryRoute.status).toBe(200);
    expect(dryRoute.data.ok).toBe(true);
    expect(dryRoute.data.usedModel).toBe(false);
    expect(dryRoute.data.reason).toBe("dry_run_eligible");

    // 2. Live tick via route creates weather_gust
    hostResponder = () =>
      JSON.stringify({
        kind: "weather_gust",
        placeId: "lighthouse-square",
        title: "海风转凉",
        description: "一阵凉爽海风吹过小镇。",
        durationMinutes: 90,
        weatherCondition: "breezy",
      });
    const tickRoute = await reqJson(app, "POST", "/kernel/world-chance/tick", {
      dryRun: false,
      forceRollEligible: true,
      ignoreActiveHours: true,
      nowMs: T_ACTIVE,
      naturalKey: "route-tick-weather",
    });
    expect(tickRoute.status).toBe(200);
    expect(tickRoute.data.ok).toBe(true);
    expect(tickRoute.data.usedModel).toBe(true);
    expect(tickRoute.data.proposedEvent?.eventKind).toBe("weather_gust");

    // Also add a place-specific notice at bookshop so we can verify world-scene scoping
    const bookNotice = store.proposeWorldEvent({
      naturalKey: "route-bookshop-notice",
      eventKind: "town_board_notice",
      placeId: "bookshop",
      title: "旧书新上架",
      description: "书店今天摆出了新整理的旧诗集。",
      provenanceKind: "town_notice",
      provenanceRef: "board:bookshop:route",
      startsAt: T_ACTIVE,
      expiresAt: T_ACTIVE + 2 * HOUR,
      nowMs: T_ACTIVE,
      bypassCooldown: true,
    });
    expect(bookNotice.accepted).toBe(true);

    // 3. GET /kernel/world-events
    const eventsRoute = await reqJson(app, "GET", "/kernel/world-events");
    expect(eventsRoute.status).toBe(200);
    expect(eventsRoute.data.ok).toBe(true);
    expect(eventsRoute.data.killSwitchDisabled).toBe(false);
    expect(eventsRoute.data.activeEvents).toHaveLength(2);
    expect(eventsRoute.data.recentEvents.length).toBeGreaterThanOrEqual(2);

    // 4. GET /kernel/overworld includes activeWorldEvents
    const overworldRoute = await reqJson(app, "GET", "/kernel/overworld?id=atori");
    expect(overworldRoute.status).toBe(200);
    expect(overworldRoute.data.ok).toBe(true);
    expect(Array.isArray(overworldRoute.data.activeWorldEvents)).toBe(true);
    expect(overworldRoute.data.activeWorldEvents).toHaveLength(2);

    // 5. GET /kernel/world-scene returns place active events + weather_gust only
    const squareScene = await reqJson(app, "GET", "/kernel/world-scene?map=lighthouse-square&id=atori");
    expect(squareScene.status).toBe(200);
    const sqKinds = (squareScene.data.activeWorldEvents as Array<{ eventKind: string; placeId: string }>).map(
      (e) => `${e.eventKind}:${e.placeId}`,
    );
    expect(sqKinds).toContain("weather_gust:lighthouse-square");
    expect(sqKinds).not.toContain("town_board_notice:bookshop");

    const bookshopScene = await reqJson(app, "GET", "/kernel/world-scene?map=bookshop&id=atori");
    expect(bookshopScene.status).toBe(200);
    const bsKinds = (bookshopScene.data.activeWorldEvents as Array<{ eventKind: string; placeId: string }>).map(
      (e) => `${e.eventKind}:${e.placeId}`,
    );
    expect(bsKinds).toContain("town_board_notice:bookshop");
    expect(bsKinds).toContain("weather_gust:lighthouse-square");
  });

  it("auto-registers ema_world_agent and writes minimal system_config.yaml before creating isolated session on real HTTP PenguinServer (no runInPersistentSession mock)", async () => {
    const registeredAgents = new Set<string>();
    const agentRegisterCalls: Array<{ agentId: string; name?: string; defaultPlugins?: boolean }> = [];
    const sessionRequests: Array<{ agentId: string; body: Record<string, unknown> }> = [];
    const streams = new Map<string, http.ServerResponse>();
    const sessions = new Map<string, { provider: string; modelId: string }>();
    let seq = 0;

    const readJsonBody = (req: http.IncomingMessage): Promise<Record<string, unknown>> =>
      new Promise((resolve) => {
        const chunks: Buffer[] = [];
        req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8").trim();
          resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
        });
      });

    server = http.createServer(async (req, res) => {
      const urlPath = (req.url || "").split("?")[0]!;

      if (req.method === "GET" && urlPath === "/api/projects/default_project/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            providers: { "penguin-go": { apiKeyMasked: "sk-***" } },
            models: [
              {
                provider: "penguin-go",
                modelId: "gemini-3.8-flash",
                displayName: "Gemini 3.8 Flash",
              },
            ],
          }),
        );
        return;
      }

      if (req.method === "POST" && urlPath === "/api/projects/default_project/agents") {
        const body = await readJsonBody(req);
        const agentId = String(body.agentId || "");
        agentRegisterCalls.push({
          agentId,
          name: typeof body.name === "string" ? body.name : undefined,
          defaultPlugins: typeof body.defaultPlugins === "boolean" ? body.defaultPlugins : undefined,
        });
        const status = registeredAgents.has(agentId) ? 409 : 201;
        registeredAgents.add(agentId);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, agent: { agentId } }));
        return;
      }

      const sessCreateMatch = urlPath.match(/^\/api\/projects\/([^/]+)\/agents\/([^/]+)\/sessions$/);
      if (req.method === "POST" && sessCreateMatch) {
        const agentId = decodeURIComponent(sessCreateMatch[2]!);
        const body = await readJsonBody(req);
        sessionRequests.push({ agentId, body });
        const sysCfgPath = path.join(
          globalCfg.appDataDir,
          "agents",
          agentId,
          "agent_state",
          "system_config.yaml",
        );
        if (!registeredAgents.has(agentId) || !fs.existsSync(sysCfgPath)) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "agent_not_found", message: `Agent '${agentId}' not found` }));
          return;
        }
        seq += 1;
        const sessionId = `real-http-wc-sess-${seq}`;
        const provider = String(body.provider || "penguin-go");
        const modelId = String(body.modelId || "gemini-3.8-flash");
        sessions.set(sessionId, { provider, modelId });
        res.writeHead(201, { "content-type": "application/json" });
        res.end(JSON.stringify({ session: { sessionId, provider, modelId } }));
        return;
      }

      const patchMatch = urlPath.match(/^\/api\/sessions\/([^/]+)$/);
      if (req.method === "PATCH" && patchMatch) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      const streamMatch = urlPath.match(/^\/api\/sessions\/([^/]+)\/stream$/);
      if (req.method === "GET" && streamMatch) {
        const sessionId = decodeURIComponent(streamMatch[1]!);
        if (!sessions.has(sessionId)) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        streams.set(sessionId, res);
        res.write(`event: server_event\ndata: ${JSON.stringify({ type: "task_state", state: "idle" })}\n\n`);
        return;
      }

      const tasksMatch = urlPath.match(/^\/api\/sessions\/([^/]+)\/tasks$/);
      if (req.method === "POST" && tasksMatch) {
        const sessionId = decodeURIComponent(tasksMatch[1]!);
        await readJsonBody(req);
        const sse = streams.get(sessionId);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, taskId: `task-${seq}` }));

        if (sse) {
          sse.write(`event: server_event\ndata: ${JSON.stringify({ type: "task_state", state: "running" })}\n\n`);
          const replyText =
            seq === 1
              ? '{"kind":"town_board_notice","placeId":"lighthouse-square","title":"真实HTTP海风诗会","description":"由真实Penguin HTTP会话触发并落库的公开公告。","durationMinutes":90}'
              : '{"kind":"none","reason":"第二轮保持风平浪静"}';
          sse.write(
            `data: ${JSON.stringify({ origin: [], payload: { type: "text", role: "assistant", text: replyText } })}\n\n`,
          );
          sse.write(
            `data: ${JSON.stringify({
              origin: [],
              payload: {
                type: "token_usage",
                request: { prompt_tokens: 420, cached_tokens: 0, response_tokens: 45, total_tokens: 465 },
              },
            })}\n\n`,
          );
          sse.write(`event: server_event\ndata: ${JSON.stringify({ type: "task_state", state: "idle" })}\n\n`);
          sse.end();
          streams.delete(sessionId);
        }
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as { port: number };
    process.env.PENGUIN_API_URL = `http://127.0.0.1:${addr.port}`;
    process.env.PENGUIN_API_TOKEN = "real-http-test-token";

    const agentDir = path.join(globalCfg.appDataDir, "agents", "ema_world_agent", "agent_state");
    const sysCfgPath = path.join(agentDir, "system_config.yaml");
    const agentsMdPath = path.join(agentDir, "AGENTS.md");
    expect(fs.existsSync(sysCfgPath)).toBe(false);

    // 1. First real HTTP cycle: auto-registers ema_world_agent, writes minimal config, creates session, persists event
    const res1 = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      runtime: { dataRoot: root },
      nowMs: T_ACTIVE,
      forceRollEligible: true,
      naturalKey: "real-http-cycle-1",
    });

    expect(res1.ok).toBe(true);
    expect(res1.usedModel).toBe(true);
    expect(res1.skippedNone).toBe(false);
    expect(res1.proposedEvent?.eventKind).toBe("town_board_notice");
    expect(res1.proposedEvent?.title).toBe("真实HTTP海风诗会");

    expect(agentRegisterCalls).toEqual([
      { agentId: "ema_world_agent", name: "EMA World Chance Agent", defaultPlugins: false },
    ]);
    expect(sessionRequests).toHaveLength(1);
    expect(sessionRequests[0]!.agentId).toBe("ema_world_agent");

    // Verify isolated minimal disk config
    expect(fs.existsSync(sysCfgPath)).toBe(true);
    const yamlText = fs.readFileSync(sysCfgPath, "utf8");
    expect(yamlText).toContain("max_turns: 1");
    expect(yamlText).toContain("mode: discard");
    expect(yamlText).toContain("builtin: []");
    expect(yamlText).toContain("memory:\n  enabled: false");
    expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("");
    expect(fs.existsSync(path.join(agentDir, "skills"))).toBe(false);

    // Verify event persisted in DB and budget settled in system ledger
    const persisted = store.listWorldEvents({ status: "active", activeAtMs: T_ACTIVE });
    expect(persisted.some((e) => e.title === "真实HTTP海风诗会")).toBe(true);
    const sysLedger = getOrCreateSystemImageBudgetLedger(globalCfg);
    const settledEntries = sysLedger
      .listRecentEntries(10)
      .filter((e) => e.world === "world_agent");
    expect(settledEntries.length).toBeGreaterThanOrEqual(1);
    expect(settledEntries[0]!.promptTokens).toBe(420);
    expect(settledEntries[0]!.responseTokens).toBe(45);

    // 2. Second cycle on the same server/project/appDataDir hits registration cache (no extra POST /agents)
    const t2 = T_ACTIVE + 5 * HOUR;
    vi.setSystemTime(t2);
    const res2 = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      runtime: { dataRoot: root },
      nowMs: t2,
      forceRollEligible: true,
      naturalKey: "real-http-cycle-2",
    });
    expect(res2.ok).toBe(true);
    expect(res2.usedModel).toBe(true);
    expect(res2.skippedNone).toBe(true);
    expect(agentRegisterCalls).toHaveLength(1);
    expect(sessionRequests).toHaveLength(2);
  });

  it("fails closed BEFORE consuming execution guard or budget ledger if ema_world_agent registration fails, and settles mismatched actual model without skipping ledger", async () => {
    server = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/api/projects/default_project/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            providers: { "penguin-go": { apiKeyMasked: "sk-***" } },
            models: [{ provider: "penguin-go", modelId: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash" }],
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url === "/api/projects/default_project/agents") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "registry_unavailable" }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as { port: number };
    process.env.PENGUIN_API_URL = `http://127.0.0.1:${addr.port}`;
    process.env.PENGUIN_API_TOKEN = "fail-test-token";

    const failReg = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      runtime: { dataRoot: root },
      nowMs: T_ACTIVE,
      forceRollEligible: true,
      naturalKey: "wc-reg-fail-no-waste",
    });
    expect(failReg.ok).toBe(false);
    expect(failReg.usedModel).toBe(false);
    expect(failReg.reason).toContain("WORLD_AGENT_REGISTRATION_FAILED");

    // Neither execution_guard, task_budget_ledger, nor sysLedger was touched
    const guardDb = new DatabaseSync(store.dbPath);
    try {
      const row = guardDb
        .prepare(`SELECT * FROM execution_guard WHERE natural_key = 'wc-reg-fail-no-waste'`)
        .get();
      expect(row).toBeUndefined();
    } finally {
      guardDb.close();
    }
    expect(store.getTaskBudgetLedger("wc-reg-fail-no-waste")).toBeNull();
    const sysLedger = getOrCreateSystemImageBudgetLedger(globalCfg);
    expect(sysLedger.listRecentEntries(10).filter((e) => e.world === "world_agent")).toHaveLength(0);

    // Now simulate server succeeding registration + submitTask fence + model mismatch settlement
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/api/projects/default_project/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            providers: { "penguin-go": { apiKeyMasked: "sk-***" } },
            models: [{ provider: "penguin-go", modelId: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash" }],
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url === "/api/projects/default_project/agents") {
        res.writeHead(201, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    const addr2 = server.address() as { port: number };
    process.env.PENGUIN_API_URL = `http://127.0.0.1:${addr2.port}`;

    // Verify submitTask blocks if liveSubmissionPolicy changes before submitTask fires
    const spy = vi
      .spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession")
      .mockImplementationOnce(async (_prompt, opts) => {
        expect(typeof opts?.submitTask).toBe("function");
        // Return a different actual modelId (gemini-4-neon) and verify settlement still records
        return opts!.submitTask!(async () => ({
          text: '{"kind":"none","reason":"保持安静"}',
          thinking: "",
          sessionId: "sess-mismatch",
          provider: "penguin-go",
          modelId: "gemini-4-neon",
          metrics: {
            latencyMs: 30,
            promptTokens: 500,
            cachedTokens: 0,
            thoughtsTokens: 0,
            responseTokens: 20,
            totalTokens: 520,
            costUsd: 0.0009,
          },
        }));
      });

    const mismatchRes = await runWorldChanceCycle({
      globalCfg,
      personasDir: globalCfg.personasDir,
      runtime: { dataRoot: root },
      nowMs: T_ACTIVE,
      forceRollEligible: true,
      naturalKey: "wc-mismatch-settle",
    });
    expect(mismatchRes.ok).toBe(true);
    expect(mismatchRes.skippedNone).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    const settled = sysLedger.listRecentEntries(10).filter((e) => e.world === "world_agent");
    expect(settled.length).toBe(1);
    expect(settled[0]!.promptTokens).toBe(500);
    expect(settled[0]!.responseTokens).toBe(20);
    expect(settled[0]!.costUsd).toBeGreaterThan(0);
  });
});
