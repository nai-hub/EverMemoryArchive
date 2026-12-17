import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeAllBudgetLedgers,
  getOrCreateBudgetLedgerForPersona,
} from "../src/services/budget-ledger.js";
import {
  buildRichToolEnvironmentPrompt,
  closeAllKernelStores,
  createCompanionActivityScheduler,
  createEmaFormalRoutes,
  createPersona,
  getOrCreateKernelStore,
  livingPerception,
  parseModelToolCall,
  resolveEmaConfig,
  runToolAutonomousLifeCycle,
  setDataRootOverride,
  setPersonaModelConfig,
  setPersonasDirOverride,
  type WorkbenchHost,
} from "../src/index.js";
import { bindBudgetFixture } from "./budget-fixture.js";

describe("Formal Living World: Rich Local Context + Parameterized Tool-Use Engine", () => {
  let root: string;
  let globalCfg: ReturnType<typeof resolveEmaConfig>;
  let store: ReturnType<typeof getOrCreateKernelStore>;
  let prompts: string[];
  let modelReply: (prompt: string) => string;

  const host: WorkbenchHost = {
    createSession: async () => ({ sessionId: `tool-sess-${prompts.length + 1}` }),
    run: async (sessionId, inputs) => {
      prompts.push(inputs[0]!.text);
      return { sessionId, queued: true };
    },
    sessionResult: async () => ({
      status: "completed",
      text: modelReply(prompts.at(-1)!),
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

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 2026-12-17 21:00 Asia/Shanghai (dark evening for indoor lamp/reading tests)
    vi.setSystemTime(Date.parse("2026-12-17T21:00:00+08:00"));
    root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-formal-tool-life-"));
    setDataRootOverride(root);
    prompts = [];
    modelReply = () => '{"tool":"rest"}';
    globalCfg = resolveEmaConfig({ dataRoot: root });
    store = getOrCreateKernelStore(globalCfg);
    store.setKillSwitch("s5_reality_projection", false);
    store.setKillSwitch("s5_item_writes", false);

    createPersona(
      { id: "atori", name: "亚托莉", displayName: "亚托莉", owner: "夏生", summary: "喜欢海边与手账" },
      globalCfg.personasDir,
      globalCfg,
    );
    createPersona(
      { id: "sakana-kawaii", name: "小鱼", displayName: "小鱼", owner: "主人", summary: "喜欢温牛奶与睡前阅读" },
      globalCfg.personasDir,
      globalCfg,
    );
    setPersonaModelConfig(
      "atori",
      { lightProvider: "penguin-go", lightModelId: "gemini-3.8-flash" },
      globalCfg.personasDir,
    );
    setPersonaModelConfig(
      "sakana-kawaii",
      { lightProvider: "penguin-go", lightModelId: "gemini-3.8-flash" },
      globalCfg.personasDir,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    closeAllKernelStores();
    closeAllBudgetLedgers();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("1) provisions formal living world for atori & sakana-kawaii and isolates overworld/world-scene needs & socialContext", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root, host });

    // Dry-run preview first
    const dryRes = await reqJson(app, "POST", "/kernel/provision-world", { dryRun: true });
    expect(dryRes.status).toBe(200);
    expect(dryRes.data.ok).toBe(true);
    expect(dryRes.data.dryRun).toBe(true);
    expect(dryRes.data.personas).toHaveLength(2);

    // Apply idempotently
    const applyRes = await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });
    expect(applyRes.status).toBe(200);
    expect(applyRes.data.ok).toBe(true);
    expect(applyRes.data.status).toBe("installed");

    const atoriProv = (applyRes.data.personas as any[]).find((p) => p.personaId === "atori");
    const sakanaProv = (applyRes.data.personas as any[]).find((p) => p.personaId === "sakana-kawaii");
    expect(atoriProv.residencePlaceId).toBe("home-living-room");
    expect(atoriProv.kitchenPlaceId).toBe("kitchen");
    expect(sakanaProv.residencePlaceId).toBe("residence-sakana-kawaii");
    expect(sakanaProv.kitchenPlaceId).toBe("residence-sakana-kawaii");

    // Second apply is idempotent (unchanged)
    const secondRes = await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });
    expect(secondRes.status).toBe(200);
    expect(secondRes.data.applied).toBe(false);
    expect(secondRes.data.status).toBe("unchanged");

    // Verify sakana-kawaii household items & fridge food supplies
    const sakanaSnap = store.getSnapshot("sakana-kawaii");
    expect(sakanaSnap.opportunity.currentLocation.placeId).toBe("residence-sakana-kawaii");
    const itemNames = store
      .listAuthorizedItems("sakana-kawaii", { includeUnobservedContainers: true })
      .map((it) => it.name);
    expect(itemNames).toEqual(
      expect.arrayContaining(["床头灯", "沙发", "床", "鲜牛奶", "全麦吐司", "蜂蜜小蛋糕"]),
    );
    expect(sakanaSnap.needs).toMatchObject({
      hunger: expect.any(Number),
      fatigue: expect.any(Number),
      mood: expect.any(Number),
    });

    // Verify GET /kernel/overworld & GET /kernel/world-scene attach safePid-scoped needs & socialContext
    const ovSakana = await reqJson(app, "GET", "/kernel/overworld?id=sakana-kawaii");
    expect(ovSakana.status).toBe(200);
    expect(ovSakana.data.personaId).toBe("sakana-kawaii");
    expect(ovSakana.data.needs).toMatchObject({ hunger: expect.any(Number), fatigue: expect.any(Number) });
    expect(ovSakana.data.socialContext).toBeTruthy();
    expect(ovSakana.data.socialContext.knownPeers.some((p: any) => p.personaId === "atori")).toBe(true);
    // Strict private isolation: atori's home-living-room/residence is never leaked as a public location name of peer
    const atoriKnown = ovSakana.data.socialContext.knownPeers.find((p: any) => p.personaId === "atori");
    expect(atoriKnown.currentLocationId).toBeNull();

    const sceneSakana = await reqJson(
      app,
      "GET",
      "/kernel/world-scene?id=sakana-kawaii&map=residence-sakana-kawaii",
    );
    expect(sceneSakana.status).toBe(200);
    expect(sceneSakana.data.personaId).toBe("sakana-kawaii");
    expect(sceneSakana.data.needs).toBeTruthy();
    expect(sceneSakana.data.socialContext).toBeTruthy();

    // atori cannot access sakana-kawaii's private residence scene
    const forbiddenScene = await reqJson(
      app,
      "GET",
      "/kernel/world-scene?id=atori&map=residence-sakana-kawaii",
    );
    expect(forbiddenScene.status).toBe(403);
    expect(forbiddenScene.data.reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");
  });

  it("2) executes sakana-kawaii parameterized Tool-Use chain (inspect -> craft -> eat -> dark read blocked -> turn_on lamp -> read success) and rejects prose", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root, host });
    await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });

    // Strict parser check: never guess from plain prose or A/B/C menus
    expect(parseModelToolCall("我想去厨房打开冰箱看看")).toBeNull();
    expect(parseModelToolCall("A. 观察「冰箱」")).toBeNull();
    expect(parseModelToolCall('{"choices":[{"actionId":"action:rest"}]}')).toBeNull();
    expect(parseModelToolCall('{"thought":"看看冰箱","tool":"inspect","target":"冰箱"}')).toEqual({
      thought: "看看冰箱",
      tool: "inspect",
      target: "冰箱",
    });

    // Verify 5-section rich prompt has zero A/B/C numbered menus
    const preSnap = store.getSnapshot("sakana-kawaii");
    const richPrompt = buildRichToolEnvironmentPrompt({
      charName: "小鱼",
      personaId: "sakana-kawaii",
      snapshot: preSnap,
      personaDir: path.join(globalCfg.personasDir, "sakana-kawaii"),
      personasDir: globalCfg.personasDir,
      nowMs: Date.now(),
    });
    expect(richPrompt).toContain("### 1. 此时此地感官现场");
    expect(richPrompt).toContain("### 2. 眼前事物与自身");
    expect(richPrompt).toContain("### 3. 心中念想与近期经历");
    expect(richPrompt).toContain("### 4. 近期局部行动回执");
    expect(richPrompt).toContain("### 5. 待处理社交邀约与记忆检索");
    expect(richPrompt).not.toMatch(/^[A-Z]\/\d+\./m);

    // Step A: inspect 冰箱 (via mock model JSON path)
    modelReply = () => '{"thought":"先看看冰箱里有什么","tool":"inspect","target":"冰箱"}';
    const inspectRes = await runToolAutonomousLifeCycle("sakana-kawaii", {
      globalCfg,
      host,
      cycleKey: "step-inspect-fridge",
    });
    expect(inspectRes.ok).toBe(true);
    expect(inspectRes.choicesApplied).toBe(1);
    expect(inspectRes.steps[0]!.feedback).toContain("鲜牛奶");
    expect(inspectRes.steps[0]!.feedback).toContain("全麦吐司");

    // Step B: craft 温牛奶
    modelReply = () => '{"thought":"天气微凉，热一杯牛奶","tool":"craft","target":"温牛奶"}';
    const craftRes = await runToolAutonomousLifeCycle("sakana-kawaii", {
      globalCfg,
      host,
      cycleKey: "step-craft-milk",
      recentFeedback: inspectRes.steps,
    });
    expect(craftRes.ok).toBe(true);
    expect(craftRes.choicesApplied).toBe(1);
    expect(prompts.at(-1)).toContain("查看了「冰箱」");
    const afterMilkSnap = store.getSnapshot("sakana-kawaii");
    expect(
      [...(afterMilkSnap.heldItems ?? []), ...(afterMilkSnap.placeItems ?? [])].some((i) =>
        i.name.includes("温牛奶"),
      ),
    ).toBe(true);

    // Step B2: craft invalidated fridge observation, so re-inspect fridge (offline explicit step)
    const reInspectRes = await runToolAutonomousLifeCycle("sakana-kawaii", {
      globalCfg,
      cycleKey: "step-reinspect-fridge",
      explicitToolCalls: [{ tool: "inspect", target: "冰箱" }],
      recentFeedback: craftRes.steps,
    });
    expect(reInspectRes.ok).toBe(true);

    // Step C: use 吃全麦吐司
    modelReply = () => '{"thought":"肚子有点饿了，吃一片吐司","tool":"use","target":"全麦吐司","extra":"吃"}';
    const eatRes = await runToolAutonomousLifeCycle("sakana-kawaii", {
      globalCfg,
      host,
      cycleKey: "step-eat-toast",
      recentFeedback: reInspectRes.steps,
    });
    expect(eatRes.ok).toBe(true);
    expect(eatRes.choicesApplied).toBe(1);
    const toastAfter = store
      .listAuthorizedItems("sakana-kawaii", { includeUnobservedContainers: true })
      .find((i) => i.name === "全麦吐司");
    expect(toastAfter?.quantity).toBe(2);

    // Step C2: inspect 书架 so the book inside bookshelf becomes visible (offline explicit step)
    const inspectShelfRes = await runToolAutonomousLifeCycle("sakana-kawaii", {
      globalCfg,
      cycleKey: "step-inspect-bookshelf",
      explicitToolCalls: [{ tool: "inspect", target: "书架" }],
      recentFeedback: eatRes.steps,
    });
    expect(inspectShelfRes.ok).toBe(true);

    // Step D: dark read blocked (21:00, bedside lamp is off)
    const sakanaBook = (inspectShelfRes.snapshot.placeItems ?? []).find((i) => i.category === "book")!;
    expect(sakanaBook).toBeTruthy();
    modelReply = () =>
      JSON.stringify({ thought: "想看会儿书", tool: "use", target: sakanaBook.name, extra: "读" });
    const darkReadRes = await runToolAutonomousLifeCycle("sakana-kawaii", {
      globalCfg,
      host,
      cycleKey: "step-dark-read",
    });
    expect(darkReadRes.ok).toBe(false);
    expect(darkReadRes.reasonCode).toBe("INSUFFICIENT_LIGHT");
    expect(
      darkReadRes.snapshot.recentExperiences?.some(
        (e) => e.kind === "setback" && e.reasonCode === "INSUFFICIENT_LIGHT",
      ),
    ).toBe(true);

    // Step E: use 开床头灯
    modelReply = () => '{"thought":"先把床头灯打开吧","tool":"use","target":"床头灯","extra":"打开"}';
    const lampRes = await runToolAutonomousLifeCycle("sakana-kawaii", {
      globalCfg,
      host,
      cycleKey: "step-lamp-on",
      recentFeedback: darkReadRes.steps,
    });
    expect(lampRes.ok).toBe(true);
    const lampItem = (lampRes.snapshot.placeItems ?? []).find((i) => i.name === "床头灯");
    expect(lampItem?.meta.powered).toBe(true);
    expect(lampRes.snapshot.readingContext?.lit).toBe(true);

    // Step F: use 读书成功
    modelReply = () =>
      JSON.stringify({ thought: "现在灯亮了，继续看书", tool: "use", target: sakanaBook.name, extra: "读" });
    const litReadRes = await runToolAutonomousLifeCycle("sakana-kawaii", {
      globalCfg,
      host,
      cycleKey: "step-lit-read",
      recentFeedback: lampRes.steps,
    });
    expect(litReadRes.ok).toBe(true);
    expect(litReadRes.choicesApplied).toBe(1);
    const readBookAfter = store.getItemProjection(sakanaBook.itemId);
    expect(Number(readBookAfter?.meta.readCount ?? 0)).toBe(1);
    expect(litReadRes.steps[0]!.feedback).toContain("海风漂流日记");
    expect(litReadRes.steps[0]!.receipts?.[0]?.event?.summary).toContain("阅读了《海风漂流日记》");
  });

  it("3) supports on-demand recall at step 0 followed by multi-hop move at step 1, with strict persona isolation and budget accounting", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root, host });
    await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });

    // Seed self memory for atori and distinct secret memory for sakana-kawaii
    store.recordActorExperience({
      personaId: "atori",
      kind: "thought",
      summary: "上次路过海边咖啡馆时闻到了很香的焦糖拿铁",
      placeId: "home-living-room",
      occurredAt: Date.now() - 3600_000,
    });
    store.recordActorExperience({
      personaId: "sakana-kawaii",
      kind: "thought",
      summary: "SAKANA_SECRET_DIARY_NOTE_DO_NOT_LEAK",
      placeId: "residence-sakana-kawaii",
      occurredAt: Date.now() - 3600_000,
    });

    const ledger = getOrCreateBudgetLedgerForPersona("atori", globalCfg.personasDir);
    const summaryBefore = ledger.getSummary(globalCfg.budget, Date.now());

    let turnCount = 0;
    modelReply = (prompt) => {
      turnCount += 1;
      if (turnCount === 1) {
        expect(prompt).toContain("recall");
        return '{"thought":"先回想一下之前和咖啡有关的记忆","tool":"recall","target":"咖啡"}';
      }
      expect(prompt).toContain("焦糖拿铁");
      expect(prompt).not.toContain("SAKANA_SECRET_DIARY_NOTE_DO_NOT_LEAK");
      return '{"thought":"想去海边咖啡馆坐坐","tool":"move","target":"海边咖啡馆"}';
    };

    const res = await runToolAutonomousLifeCycle("atori", {
      globalCfg,
      host,
      cycleKey: "recall-and-move",
    });
    expect(res.ok).toBe(true);
    expect(res.usedRecall).toBe(true);
    expect(res.recallQuery).toBe("咖啡");
    expect(res.recalledMemory).toContain("焦糖拿铁");
    expect(res.recalledMemory).not.toContain("SAKANA_SECRET_DIARY_NOTE_DO_NOT_LEAK");
    expect(res.steps).toHaveLength(2);
    expect(res.steps[0]!.tool).toBe("recall");
    expect(res.steps[1]!.tool).toBe("move");
    expect(res.snapshot.opportunity.currentLocation.placeId).toBe("seaside-cafe");

    // Both model calls passed through EmaBudgetLedger and ExecutionGuard
    expect(prompts).toHaveLength(2);
    const summaryAfter = ledger.getSummary(globalCfg.budget, Date.now());
    expect(summaryAfter.submissions.today).toBe(summaryBefore.submissions.today + 2);
    expect(summaryAfter.leisure.todayUsd).toBeGreaterThan(summaryBefore.leisure.todayUsd);

    // Private other-persona residence move is rejected without disclosing private details
    const privateMove = await runToolAutonomousLifeCycle("atori", {
      globalCfg,
      cycleKey: "private-move-denied",
      explicitToolCalls: [{ tool: "move", target: "residence-sakana-kawaii" }],
    });
    expect(privateMove.ok).toBe(false);
    expect(privateMove.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_PLACE");
  });

  it("4) completes public encounter social loop at lighthouse-square (say -> invite to seaside-cafe -> accept / decline)", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root, host });
    await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });

    // Both move to lighthouse-square via POST /kernel/life/step
    const moveAtori = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "atori",
      cycleKey: "atori-to-square",
      explicitToolCalls: [{ tool: "move", target: "灯塔广场" }],
    });
    expect(moveAtori.status).toBe(200);
    expect(moveAtori.data.snapshot.opportunity.currentLocation.placeId).toBe("lighthouse-square");

    const moveSakana = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "sakana-kawaii",
      cycleKey: "sakana-to-square",
      explicitToolCalls: [{ tool: "move", target: "灯塔广场" }],
    });
    expect(moveSakana.status).toBe(200);
    expect(moveSakana.data.snapshot.opportunity.currentLocation.placeId).toBe("lighthouse-square");

    // atori says hello to sakana-kawaii at lighthouse-square
    const sayRes = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "atori",
      cycleKey: "atori-say",
      explicitToolCalls: [
        { tool: "say", target: "sakana-kawaii", text: "小鱼，晚上在灯塔广场遇到你啦！" },
      ],
    });
    expect(sayRes.status).toBe(200);
    expect(sayRes.data.steps[0].accepted).toBe(true);

    // sakana-kawaii perceives atori and public room event
    const sakanaOv = await reqJson(app, "GET", "/kernel/overworld?id=sakana-kawaii");
    expect(sakanaOv.data.socialContext.peersHere.some((p: any) => p.personaId === "atori")).toBe(true);
    expect(
      sakanaOv.data.socialContext.recentPublicRoomEvents.some((e: any) =>
        String(e.text || e.summary).includes("灯塔广场遇到你啦"),
      ),
    ).toBe(true);

    // atori invites sakana-kawaii to seaside-cafe for coffee
    const inviteRes = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "atori",
      cycleKey: "atori-invite-cafe",
      explicitToolCalls: [
        {
          tool: "invite",
          target: "sakana-kawaii",
          extra: "seaside-cafe",
          text: "要不要一起去海边咖啡馆喝杯热咖啡？",
        },
      ],
    });
    expect(inviteRes.status).toBe(200);
    expect(inviteRes.data.steps[0].invitation).toMatchObject({
      fromPersonaId: "atori",
      toPersonaId: "sakana-kawaii",
      placeId: "seaside-cafe",
      status: "pending",
    });

    // sakana-kawaii accepts the invitation
    const acceptRes = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "sakana-kawaii",
      cycleKey: "sakana-accept-cafe",
      explicitToolCalls: [{ tool: "accept", target: "atori", text: "好呀，现在就一起去！" }],
    });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.data.steps[0].invitation).toMatchObject({
      status: "accepted",
      placeId: "seaside-cafe",
    });
    expect(acceptRes.data.snapshot.opportunity.currentLocation.placeId).toBe("seaside-cafe");
    expect(store.ensurePresence("atori").currentLocationId).toBe("seaside-cafe");

    // Second invitation -> decline loop
    const invite2 = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "sakana-kawaii",
      cycleKey: "sakana-invite-bookshop",
      explicitToolCalls: [
        { tool: "invite", target: "atori", extra: "bookshop", text: "等会儿还要不要顺路去书店？" },
      ],
    });
    expect(invite2.status).toBe(200);
    const declineRes = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "atori",
      cycleKey: "atori-decline-bookshop",
      explicitToolCalls: [{ tool: "decline", target: "sakana-kawaii", text: "今天先回屋休息啦。" }],
    });
    expect(declineRes.status).toBe(200);
    expect(declineRes.data.steps[0].invitation).toMatchObject({
      status: "declined",
    });
  });

  it("5) livingPerception returns unified S5 perception from world-kernel.sqlite when S5 is enabled", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root, host });
    await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });

    await runToolAutonomousLifeCycle("atori", {
      globalCfg,
      cycleKey: "atori-meet",
      explicitToolCalls: [{ tool: "move", target: "lighthouse-square" }],
    });
    await runToolAutonomousLifeCycle("sakana-kawaii", {
      globalCfg,
      cycleKey: "sakana-meet",
      explicitToolCalls: [{ tool: "move", target: "lighthouse-square" }],
    });
    await runToolAutonomousLifeCycle("atori", {
      globalCfg,
      cycleKey: "atori-inv",
      explicitToolCalls: [
        { tool: "invite", target: "sakana-kawaii", extra: "seaside-cafe", text: "喝咖啡去吗？" },
      ],
    });

    const perception = livingPerception(globalCfg, "sakana-kawaii");
    expect(perception).toContain("所在地点：不打烊的灯塔广场");
    expect(perception).toContain("饥饿");
    expect(perception).toContain("疲劳");
    expect(perception).toContain("心情");
    expect(perception).toContain("同处同伴：亚托莉");
    expect(perception).toContain("待处理邀请");
    expect(perception).toContain("海边咖啡馆");
  });

  it("6) routes idle wakeup in world-dispatch to runToolAutonomousLifeCycle when S5 is enabled", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root, host });
    await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });

    // Daytime 10:00 so not in quiet hours and no readingContext is required
    vi.setSystemTime(Date.parse("2026-12-18T10:00:00+08:00"));
    globalCfg.activities = {
      ...globalCfg.activities,
      personas: {
        ...globalCfg.activities?.personas,
        atori: { world: "web", channelId: "web:chatroom:atori", scope: "web:chatroom:atori" },
      },
    };
    modelReply = () => '{"thought":"去灯塔广场散散步","tool":"move","target":"灯塔广场"}';

    const scheduler = createCompanionActivityScheduler({
      personaId: "atori",
      personasDir: globalCfg.personasDir,
      globalCfg,
      decisionHost: host,
      now: () => Date.now(),
    });
    try {
      await scheduler.runTick({ dryRun: false });
      expect(prompts.length).toBeGreaterThanOrEqual(1);
      expect(prompts.at(-1)).toContain("### 1. 此时此地感官现场");
      expect(store.ensurePresence("atori").currentLocationId).toBe("lighthouse-square");
    } finally {
      await scheduler.dispose();
    }
  });

  it("enforces cross-residence isolation in GET /kernel/world-scene and avoids phantom actor_presence in livingPerception", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root });
    await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });

    const forbidden = await reqJson(app, "GET", "/kernel/world-scene?id=sakana-kawaii&map=living");
    expect(forbidden.status).toBe(403);
    expect(forbidden.data.reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");

    const sakanaScene = await reqJson(app, "GET", "/kernel/world-scene?id=sakana-kawaii&map=residence-sakana-kawaii");
    expect(sakanaScene.status).toBe(200);
    const mapIds = (sakanaScene.data.mapsIndex?.maps ?? []).map((m: { id: string }) => m.id);
    expect(mapIds).not.toContain("living");
    expect(mapIds).not.toContain("bedroom");
    expect(mapIds).not.toContain("garden");
    expect(mapIds).toContain("residence-sakana-kawaii");

    expect(livingPerception(globalCfg, "unregistered_ghost_actor")).toBe("");
    const phantom = store.db.prepare("SELECT 1 FROM actor_presence WHERE persona_id = ?").get("unregistered_ghost_actor");
    expect(phantom).toBeUndefined();
  });

  it("7) enriches GET /kernel/overworld and GET /kernel/world-scene with public social bubbles/feed/weather/actorsInPlace while strictly isolating private residences", async () => {
    const app = createEmaFormalRoutes({ dataRoot: root, host });
    await reqJson(app, "POST", "/kernel/provision-world", { dryRun: false });

    // Create an uninitialized persona on disk to verify read-only endpoints never insert actor_presence
    const ghostDir = path.join(globalCfg.personasDir, "uninit-observer");
    fs.mkdirSync(ghostDir, { recursive: true });
    fs.writeFileSync(
      path.join(ghostDir, "package.json"),
      JSON.stringify({ name: "uninit-observer", fullName: "未启用旅人" }),
      "utf8",
    );

    // Move both atori and sakana-kawaii to lighthouse-square
    const moveAtori = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "atori",
      cycleKey: "step2-atori-square",
      explicitToolCalls: [{ tool: "move", target: "灯塔广场" }],
    });
    expect(moveAtori.status).toBe(200);

    const moveSakana = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "sakana-kawaii",
      cycleKey: "step2-sakana-square",
      explicitToolCalls: [{ tool: "move", target: "灯塔广场" }],
    });
    expect(moveSakana.status).toBe(200);

    // Advance timestamps slightly so ordering in publicSocialFeed is deterministic
    vi.advanceTimersByTime(1000);
    const sayAtori = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "atori",
      cycleKey: "step2-atori-say",
      explicitToolCalls: [
        { tool: "say", target: "sakana-kawaii", text: "今晚灯塔广场的海风真舒服。" },
      ],
    });
    expect(sayAtori.status).toBe(200);
    expect(sayAtori.data.steps[0].accepted).toBe(true);

    vi.advanceTimersByTime(1000);
    const saySakana = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "sakana-kawaii",
      cycleKey: "step2-sakana-say",
      explicitToolCalls: [
        { tool: "say", target: "atori", text: "是呀，灯塔的灯光也很温柔呢！" },
      ],
    });
    expect(saySakana.status).toBe(200);
    expect(saySakana.data.steps[0].accepted).toBe(true);

    vi.advanceTimersByTime(1000);
    const inviteRes = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "atori",
      cycleKey: "step2-atori-invite",
      explicitToolCalls: [
        {
          tool: "invite",
          target: "sakana-kawaii",
          extra: "seaside-cafe",
          text: "待会儿要不要一起去海边咖啡馆？",
        },
      ],
    });
    expect(inviteRes.status).toBe(200);
    expect(inviteRes.data.steps[0].accepted).toBe(true);

    // 1. Verify GET /kernel/overworld includes worldWeather, residents[].needs, residents[].lastBubble, publicSocialFeed
    const ovRes = await reqJson(app, "GET", "/kernel/overworld?id=atori");
    expect(ovRes.status).toBe(200);
    expect(ovRes.data.worldWeather).toMatchObject({
      condition: expect.any(String),
      temperature: expect.any(String),
      summary: expect.any(String),
      isRainy: expect.any(Boolean),
      isChilly: expect.any(Boolean),
    });

    const residents = ovRes.data.residents as Array<Record<string, any>>;
    const atoriRes = residents.find((r) => r.personaId === "atori");
    const sakanaRes = residents.find((r) => r.personaId === "sakana-kawaii");
    const uninitRes = residents.find((r) => r.personaId === "uninit-observer");
    expect(atoriRes?.needs).toMatchObject({
      hunger: expect.any(Number),
      fatigue: expect.any(Number),
      mood: expect.any(Number),
    });
    expect(sakanaRes?.needs).toMatchObject({
      hunger: expect.any(Number),
      fatigue: expect.any(Number),
      mood: expect.any(Number),
    });
    expect(atoriRes?.lastBubble).toMatchObject({
      text: "今晚灯塔广场的海风真舒服。",
      createdAt: expect.any(Number),
    });
    expect(sakanaRes?.lastBubble).toMatchObject({
      text: "是呀，灯塔的灯光也很温柔呢！",
      createdAt: expect.any(Number),
    });
    expect(uninitRes).toMatchObject({
      personaId: "uninit-observer",
      initialized: false,
      lastBubble: null,
    });

    const feed = ovRes.data.publicSocialFeed as Array<Record<string, any>>;
    expect(Array.isArray(feed)).toBe(true);
    expect(feed.length).toBeGreaterThanOrEqual(3);
    expect(feed.length).toBeLessThanOrEqual(20);
    for (let i = 1; i < feed.length; i++) {
      expect(feed[i - 1]!.createdAt).toBeGreaterThanOrEqual(feed[i]!.createdAt);
    }
    expect(
      feed.some(
        (item) =>
          item.kind === "speak" &&
          item.placeId === "lighthouse-square" &&
          item.actorId === "atori" &&
          item.actorName === "亚托莉" &&
          item.text === "今晚灯塔广场的海风真舒服。",
      ),
    ).toBe(true);
    expect(
      feed.some(
        (item) =>
          item.kind === "invitation" &&
          item.placeId === "seaside-cafe" &&
          item.actorId === "atori" &&
          item.targetId === "sakana-kawaii" &&
          item.status === "pending" &&
          item.text === "待会儿要不要一起去海边咖啡馆？",
      ),
    ).toBe(true);

    // 2. Verify GET /kernel/world-scene?map=lighthouse-square returns both actorsInPlace with bubbleText
    const squareScene = await reqJson(app, "GET", "/kernel/world-scene?map=lighthouse-square");
    expect(squareScene.status).toBe(200);
    const actors = squareScene.data.actorsInPlace as Array<Record<string, any>>;
    expect(actors).toHaveLength(2);
    expect(actors.find((a) => a.personaId === "atori")).toMatchObject({
      personaId: "atori",
      name: "亚托莉",
      posture: "walking",
      currentLocationId: "lighthouse-square",
      bubbleText: "今晚灯塔广场的海风真舒服。",
      bubbleAt: expect.any(Number),
    });
    expect(actors.find((a) => a.personaId === "sakana-kawaii")).toMatchObject({
      personaId: "sakana-kawaii",
      name: "小鱼",
      posture: "walking",
      currentLocationId: "lighthouse-square",
      bubbleText: "是呀，灯塔的灯光也很温柔呢！",
      bubbleAt: expect.any(Number),
    });

    // 3. Both actors return to their private residences and act/speak privately
    const atoriHome = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "atori",
      cycleKey: "step2-atori-home",
      explicitToolCalls: [{ tool: "move", target: "客厅" }],
    });
    expect(atoriHome.status).toBe(200);
    expect(atoriHome.data.snapshot.opportunity.currentLocation.placeId).toBe("home-living-room");

    const sakanaHome = await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "sakana-kawaii",
      cycleKey: "step2-sakana-home",
      explicitToolCalls: [{ tool: "move", target: "residence-sakana-kawaii" }],
    });
    expect(sakanaHome.status).toBe(200);
    expect(sakanaHome.data.snapshot.opportunity.currentLocation.placeId).toBe("residence-sakana-kawaii");

    // Attempt private speech via life/step & also insert synthetic private-place social records to verify strict view filtering
    await reqJson(app, "POST", "/kernel/life/step", {
      personaId: "atori",
      cycleKey: "step2-atori-home-say",
      explicitToolCalls: [{ tool: "say", text: "回到客厅自言自语的秘密" }],
    });
    const privateNow = Date.now() + 5000;
    (store as any).db
      .prepare(
        `INSERT INTO world_social_events (event_id, world_id, place_id, actor_id, target_id, kind, summary, text, created_at)
         VALUES (?, 'default_world', ?, ?, NULL, 'speak', ?, ?, ?)`,
      )
      .run(
        "soc-private-leak-test-1",
        "home-living-room",
        "atori",
        "客厅私密发言",
        "绝不可泄漏的客厅私密话",
        privateNow,
      );
    (store as any).db
      .prepare(
        `INSERT INTO world_social_events (event_id, world_id, place_id, actor_id, target_id, kind, summary, text, created_at)
         VALUES (?, 'default_world', ?, ?, NULL, 'speak', ?, ?, ?)`,
      )
      .run(
        "soc-private-leak-test-2",
        "residence-sakana-kawaii",
        "sakana-kawaii",
        "小鱼小屋私密发言",
        "绝不可泄漏的小屋私密话",
        privateNow + 1,
      );
    (store as any).db
      .prepare(
        `INSERT INTO world_social_invitations (invitation_id, world_id, from_persona_id, to_persona_id, activity_kind, place_id, message, status, version, expires_at, created_at, updated_at)
         VALUES (?, 'default_world', ?, ?, '茶会', ?, ?, 'pending', 1, ?, ?, ?)`,
      )
      .run(
        "inv-private-leak-test-1",
        "sakana-kawaii",
        "atori",
        "residence-sakana-kawaii",
        "绝不可泄漏的住宅邀约",
        privateNow + 600_000,
        privateNow + 2,
        privateNow + 2,
      );

    // Check overworld from both perspectives: private lastBubble must be null and publicSocialFeed must not leak residence events
    for (const viewerId of ["sakana-kawaii", "atori"]) {
      const ovAfterHome = await reqJson(app, "GET", `/kernel/overworld?id=${viewerId}`);
      expect(ovAfterHome.status).toBe(200);
      const resList = ovAfterHome.data.residents as Array<Record<string, any>>;
      expect(resList.find((r) => r.personaId === "atori")?.lastBubble).toBeNull();
      expect(resList.find((r) => r.personaId === "sakana-kawaii")?.lastBubble).toBeNull();

      const afterFeed = ovAfterHome.data.publicSocialFeed as Array<Record<string, any>>;
      expect(
        afterFeed.some((item) =>
          ["home-living-room", "kitchen", "residence-sakana-kawaii", "private-storage"].includes(
            String(item.placeId),
          ),
        ),
      ).toBe(false);
      const serialized = JSON.stringify(afterFeed);
      expect(serialized).not.toContain("绝不可泄漏");
      expect(serialized).not.toContain("回到客厅自言自语的秘密");
    }

    // Residence world-scene: owner sees self in living (and kitchen compatible), cross-residence still 403
    const atoriLiving = await reqJson(app, "GET", "/kernel/world-scene?id=atori&map=living");
    expect(atoriLiving.status).toBe(200);
    expect(atoriLiving.data.actorsInPlace).toEqual([
      {
        personaId: "atori",
        name: "亚托莉",
        posture: "walking",
        currentLocationId: "home-living-room",
      },
    ]);

    await reqJson(app, "POST", "/kernel/move-to", { id: "atori", targetLocationId: "kitchen" });
    const atoriLivingFromKitchen = await reqJson(app, "GET", "/kernel/world-scene?id=atori&map=living");
    expect(atoriLivingFromKitchen.status).toBe(200);
    expect(atoriLivingFromKitchen.data.actorsInPlace).toEqual([
      {
        personaId: "atori",
        name: "亚托莉",
        posture: "walking",
        currentLocationId: "kitchen",
      },
    ]);

    const sakanaInAtoriHome = await reqJson(app, "GET", "/kernel/world-scene?id=sakana-kawaii&map=living");
    expect(sakanaInAtoriHome.status).toBe(403);
    expect(sakanaInAtoriHome.data.reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");

    const atoriInSakanaHome = await reqJson(
      app,
      "GET",
      "/kernel/world-scene?id=atori&map=residence-sakana-kawaii",
    );
    expect(atoriInSakanaHome.status).toBe(403);
    expect(atoriInSakanaHome.data.reasonCode).toBe("FORBIDDEN_PRIVATE_PLACE");

    // Verify uninit-observer was never written into actor_presence
    const phantomObserver = (store as any).db
      .prepare("SELECT 1 FROM actor_presence WHERE persona_id = ?")
      .get("uninit-observer");
    expect(phantomObserver).toBeUndefined();
  });
});
