import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PenguinServerLLMClient,
  SimpleEmaRouter,
  loadOrCreateCognitiveState,
  type CompanionCognitiveState,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  closeAllKernelStores,
  getOrCreateKernelStore,
  resolveEmaConfig,
  setDataRootOverride,
  setPersonasDirOverride,
  type WorkbenchHost,
} from "../src/index.js";
import { toAgentId } from "../src/shared.js";
import {
  MAX_L2_MENU_OPTIONS,
  generateDailyWorldPlan,
  runAutonomousWorldCycle,
  selectBoundedL2Choices,
  triggerProactiveWorldShare,
} from "../src/services/autonomous-life.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { createPersona, setPersonaModelConfig } from "../src/services/persona-store.js";
import {
  buildUnifiedCompanionContext,
  dispatchWorldInputToAgentSession,
  validateCompanionOutboundClaims,
} from "../src/services/world-dispatch.js";
import { bindBudgetFixture, mockBoundedPenguin } from "./budget-fixture.js";

const ID = "goal_actor";
let root: string;
let globalCfg: ReturnType<typeof resolveEmaConfig>;
let store: ReturnType<typeof getOrCreateKernelStore>;
let reply: (prompt: string) => string;
let prompts: string[];
let postedMessages: Array<{ channelId: string; message: string; proactive?: boolean }>;
let worldHub: SharedWorldHub;

const host: WorkbenchHost = {
  createSession: async () => ({ sessionId: `isolated-goal-${prompts.length + 1}` }),
  run: async (sessionId, inputs) => {
    prompts.push(inputs[0]!.text);
    return { sessionId, queued: true };
  },
  sessionResult: async () => ({
    status: "completed",
    text: reply(prompts.at(-1)!),
    error: null,
  }),
};

bindBudgetFixture(host.run!);

function cycle(answer: string | typeof reply, cycleKey?: string) {
  reply = typeof answer === "string" ? () => answer : answer;
  return runAutonomousWorldCycle(ID, { globalCfg, host, cycleKey });
}

function option(prompt: string, label: string) {
  const entry = prompt.split("\n").find((line) => line.endsWith(`. ${label}`));
  const match = entry?.match(/^([A-Z]+)\/(\d+)\. /);
  expect(match, `Option "${label}" not found in prompt:\n${prompt}`).toBeTruthy();
  return { letter: match![1]!, number: match![2]! };
}

function menuLines(prompt: string): string[] {
  return prompt.split("\n").filter((line) => /^[A-Z]+\/\d+\. /.test(line));
}

function moveTo(targetPlaceId: string) {
  const places = new Map(
    store
      .listPlaces({ personaId: ID })
      .filter((p) => !p.isPrivate)
      .map((p) => [p.placeId, p]),
  );
  let cur = store.ensurePresence(ID).currentLocationId;
  while (cur !== targetPlaceId) {
    const queue: string[][] = [[cur]];
    const seen = new Set([cur]);
    let found: string[] | null = null;
    while (queue.length > 0) {
      const pth = queue.shift()!;
      const tail = pth[pth.length - 1]!;
      if (tail === targetPlaceId) {
        found = pth;
        break;
      }
      for (const nextId of places.get(tail)?.connections ?? []) {
        if (!seen.has(nextId) && places.has(nextId)) {
          seen.add(nextId);
          queue.push([...pth, nextId]);
        }
      }
    }
    expect(found, `No public path from ${cur} to ${targetPlaceId}`).toBeTruthy();
    const hop = found![1]!;
    expect(
      store.submitIntent({
        personaId: ID,
        actionId: `move:${hop}`,
        targetLocationId: hop,
        expectedFactToken: store.ensurePresence(ID).factToken,
        idempotencyKey: `nav:${cur}->${hop}:${Math.random()}`,
      }).accepted,
    ).toBe(true);
    cur = hop;
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 10:00 Asia/Shanghai (daytime, all public daytime shops open)
  vi.setSystemTime(Date.parse("2026-12-16T10:00:00+08:00"));
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-intent-goals-l2-"));
  setDataRootOverride(root);
  prompts = [];
  postedMessages = [];
  globalCfg = resolveEmaConfig({ dataRoot: root });
  store = getOrCreateKernelStore(globalCfg);
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_reality_projection", false);
  store.setKillSwitch("s5_commitment_admission", false);
  store.setKillSwitch("autonomous_cycle", false);
  store.setKillSwitch("proactive_outbound", false);
  store.setKillSwitch("qq_proactive", false);
  store.setKillSwitch("proactive_candidate", false);
  store.migrateLegacyShortStoryBook({ dryRun: false });
  expect(store.installHousehold({ personaId: ID, dryRun: false }).applied).toBe(true);
  expect(store.installAbundanceBatch1({ personaId: ID, dryRun: false }).applied).toBe(true);
  expect(store.installAbundanceBatch2({ personaId: ID, dryRun: false }).applied).toBe(true);

  createPersona({ id: ID, name: "小满", owner: "测试" }, globalCfg.personasDir, globalCfg);
  setPersonaModelConfig(
    ID,
    { lightProvider: "penguin-go", lightModelId: "gemini-3.8-flash" },
    globalCfg.personasDir,
  );

  // Set up QQ C2C channel and mock router
  fs.mkdirSync(path.dirname(globalCfg.world.qqbot!.dbPath), { recursive: true });
  const qdb = new DatabaseSync(globalCfg.world.qqbot!.dbPath);
  qdb.exec(`
    CREATE TABLE IF NOT EXISTS channels (
      channel_id TEXT PRIMARY KEY,
      updated_at INTEGER NOT NULL
    );
  `);
  qdb.prepare(`INSERT INTO channels (channel_id, updated_at) VALUES (?, ?)`).run(
    "qqbot:c2c:TEST_GOAL_USER",
    Date.now(),
  );
  qdb.close();

  const router = new SimpleEmaRouter();
  router.serve("/world/qqbot/actions/message.post", async (ctx) => {
    const body = (ctx.body || {}) as { channelId?: string; message?: string; proactive?: boolean };
    postedMessages.push({
      channelId: String(body.channelId || ""),
      message: String(body.message || ""),
      proactive: body.proactive,
    });
    return { ok: true, id: `qq_goal_msg_${postedMessages.length}` };
  });
  worldHub = { router, dispose: () => {} } as unknown as SharedWorldHub;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  closeAllKernelStores();
  closeAllBudgetLedgers();
  setDataRootOverride(null);
  setPersonasDirOverride(null);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("S5 Intent Goals & L2 Free-Thought Runtime Integration", () => {
  it("injects memories/experiences/goals without internal IDs, binds multi-line thought+choice, records thoughts without elevating to facts, and rejects ambiguous/wish replies", async () => {
    const personaDir = path.join(globalCfg.personasDir, ID);
    const cog = loadOrCreateCognitiveState(path.join(personaDir, "cognitive-state.json"), {
      agentId: toAgentId(ID),
      protagonistName: "测试",
    });
    const seededCog: CompanionCognitiveState = {
      ...cog,
      memoryIndex: [
        {
          sceneId: "sc_1",
          order: 1,
          chapter: "日常",
          title: "海鲜晚餐约定",
          setting: "客厅",
          summary: "昨晚聊起今晚可以做香煎三文鱼",
          innerOSArc: "期待",
          keyFacts: ["想吃三文鱼"],
        },
      ],
      softThreads: [
        {
          topic: "雨天防寒",
          context: "出门记得穿风衣或拿雨伞",
          updatedAt: new Date(Date.now()).toISOString(),
        },
      ],
    };
    fs.writeFileSync(path.join(personaDir, "cognitive-state.json"), JSON.stringify(seededCog, null, 2));

    store.recordActorExperience({
      personaId: ID,
      kind: "setback",
      reasonCode: "MISSING_INGREDIENTS",
      placeId: "kitchen",
      summary: "想做香煎三文鱼时发现厨房里还缺新鲜三文鱼",
      occurredAt: Date.now() - 20_000,
    });
    store.createGoal({
      personaId: ID,
      title: "去街角小市集买新鲜三文鱼",
      targetPlaceId: "corner-market",
      targetActionId: "acquire:src:market:salmon",
      nowMs: Date.now() - 10_000,
    });

    // 1. Multi-line "想法：...\n选择：..." binds accurately even when thought mentions "A 或 B", and records thought
    const moveRes = await cycle((prompt) => {
      expect(prompt).not.toMatch(
        /actionId|targetItemId|JSON|goal:|item:|slot:|container:|src:|action:|move:|FactToken/,
      );
      expect(prompt).toContain("海鲜晚餐约定");
      expect(prompt).toContain("雨天防寒");
      expect(prompt).toContain("想做香煎三文鱼时发现厨房里还缺新鲜三文鱼");
      expect(prompt).toContain("去街角小市集买新鲜三文鱼");
      expect(menuLines(prompt).length).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
      const opt = option(prompt, "前往「厨房与餐台」");
      return `想法：先别纠结选 A 或 B 了，去厨房看看还差什么材料。\n选择：${opt.letter}`;
    }, "thought-move-kitchen");

    expect(moveRes).toMatchObject({ ok: true, choicesApplied: 1, authorityDelta: 1 });
    expect(moveRes.snapshot.presence.currentLocationId).toBe("kitchen");
    const thoughtsAfter1 = store.listRecentActorExperiences(ID, { kind: "thought" });
    expect(thoughtsAfter1).toHaveLength(1);
    expect(thoughtsAfter1[0]!.summary).toContain("先别纠结选 A 或 B 了，去厨房看看还差什么材料");

    // 2. Multi-line "<OS>...</OS>\n我选 ..." and explicit abstention with thought both record thought
    const abstainRes = await cycle(
      "<OS>这里光线挺柔和的，先歇一会再决定吧。</OS>\n不选",
      "thought-abstain",
    );
    expect(abstainRes).toMatchObject({ ok: true, choicesApplied: 0, authorityDelta: 0 });
    const thoughtsAfter2 = store.listRecentActorExperiences(ID, { kind: "thought" });
    expect(thoughtsAfter2).toHaveLength(2);
    expect(thoughtsAfter2[0]!.summary).toBe("这里光线挺柔和的，先歇一会再决定吧。");

    // 3. Invalid multi-line replies (pure wish, ambiguous choice line, two bare choices, raw actionId) are rejected without recording thought
    const beforeInvalidLoc = store.ensurePresence(ID).currentLocationId;
    const beforeThoughtCount = store.listRecentActorExperiences(ID, { kind: "thought" }).length;

    for (const bad of [
      "想法：好想吃三文鱼啊。\n希望以后能去海边逛逛",
      "想法：外面有点凉。\n选择：A 或 B",
      "A\nB",
      "想法：想休息一下。\naction:rest",
    ]) {
      const badRes = await cycle(bad, `bad-${Math.random()}`);
      expect(badRes, bad).toMatchObject({
        ok: false,
        reasonCode: "invalid_model_choice",
        choicesApplied: 0,
        authorityDelta: 0,
      });
    }
    expect(store.ensurePresence(ID).currentLocationId).toBe(beforeInvalidLoc);
    expect(store.listRecentActorExperiences(ID, { kind: "thought" })).toHaveLength(beforeThoughtCount);

    // 4. Thought text MUST NOT elevate into grounded factual claims
    store.recordActorExperience({
      personaId: ID,
      kind: "thought",
      placeId: "corner-market",
      summary: "去街角小市集买到新鲜三文鱼，在街角书店读了《海风散文集》，做好了香煎三文鱼",
      occurredAt: Date.now(),
    });
    for (const ungroundedThoughtClaim of [
      "我今天去街角小市集了。",
      "我今天在街角书店读了《海风散文集》。",
      "我已经买到新鲜三文鱼了。",
      "我已经做好香煎三文鱼了。",
    ]) {
      expect(
        validateCompanionOutboundClaims({
          personaId: ID,
          globalCfg,
          mode: "controlled_world_turn",
          bubbles: [ungroundedThoughtClaim],
        }).ok,
        ungroundedThoughtClaim,
      ).toBe(false);
    }
  });

  it("derives Goal from missing ingredients -> multi-hop L2 goal execution completes acquisition & goal, and sold-out stops safely with setback + goal feedback", async () => {
    // Step 1: From home-living-room, attempt a cooking goal at kitchen without salmon -> MISSING_INGREDIENTS -> setback + derived salmon acquire goal
    expect(store.ensurePresence(ID).currentLocationId).toBe("home-living-room");
    expect(store.listGoals(ID)).toEqual([]);
    const cookGoal = store.createGoal({
      personaId: ID,
      title: "在厨房做香煎三文鱼",
      targetPlaceId: "kitchen",
      targetActionId: "craft:recipe:pan-seared-salmon",
      nowMs: Date.now(),
    });

    const missingRes = await cycle((prompt) => {
      const opt = option(prompt, "去「厨房与餐台」完成：在厨房做香煎三文鱼");
      return `想法：先去厨房试试看食材够不够做香煎三文鱼。\n选择：${opt.letter}`;
    }, "missing-salmon-craft");
    expect(missingRes.ok).toBe(false);
    expect(missingRes.reasonCode).toBe("MISSING_INGREDIENTS");

    const setbacksAfterMissing = store.listRecentActorExperiences(ID, { kind: "setback" });
    expect(setbacksAfterMissing.some((e) => e.reasonCode === "MISSING_INGREDIENTS")).toBe(true);

    const activeGoals1 = store.listGoals(ID).filter((g) => g.status === "active");
    const buySalmonGoal = activeGoals1.find((g) => g.targetActionId === "acquire:src:market:salmon");
    expect(buySalmonGoal).toMatchObject({
      title: "去街角小市集买新鲜三文鱼",
      targetPlaceId: "corner-market",
      targetActionId: "acquire:src:market:salmon",
      status: "active",
    });
    expect(
      store.listGoals(ID).find((g) => g.goalId === cookGoal.goalId)?.lastFeedback,
    ).toContain("缺新鲜三文鱼");

    // Step 2: Move back to home-living-room; L2 menu prioritizes the goal, and a single L2 selection
    // executes multi-hop (home-living-room -> lighthouse-square -> corner-market) + acquire salmon!
    moveTo("home-living-room");
    const executeSpy = vi.spyOn(store, "executeGoalIntent");
    const bounded = selectBoundedL2Choices(store.getSnapshot(ID), []);
    expect(bounded.length).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
    expect(bounded.some((c) => c.kind === "goal")).toBe(true);

    const goalCycleRes = await cycle((prompt) => {
      expect(prompt).not.toMatch(/goal:|item:|slot:|container:|action:|move:|FactToken|JSON/);
      const opt = option(prompt, "去「街角小市集」完成：去街角小市集买新鲜三文鱼");
      return `想法：既然家里缺食材，干脆直接走一趟街角小市集买新鲜三文鱼回来。\n选择：${opt.letter}`;
    }, "l2-execute-salmon-goal");

    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(goalCycleRes.ok).toBe(true);
    expect(goalCycleRes.authorityDelta).toBeGreaterThanOrEqual(2);
    expect(goalCycleRes.choicesApplied).toBe(3); // 2 hops + 1 acquire
    expect(goalCycleRes.receipts).toHaveLength(3);
    expect(goalCycleRes.snapshot.presence.currentLocationId).toBe("corner-market");
    expect(goalCycleRes.snapshot.heldItems?.some((it) => it.name === "新鲜三文鱼")).toBe(true);

    const completedGoal = store.listGoals(ID).find((g) => g.goalId === buySalmonGoal!.goalId)!;
    expect(completedGoal.status).toBe("completed");
    expect(completedGoal.progressCount).toBe(1);

    // Step 3: Exhaust the remaining 1 stock of salmon at corner-market so stock becomes 0 (SOURCE_SOLD_OUT)
    const oppBeforeDrain = store.computeDecisionOpportunity(ID);
    const drainRcpt = store.submitIntent({
      personaId: ID,
      opportunityId: oppBeforeDrain.opportunityId,
      actionId: "acquire:src:market:salmon",
      targetLocationId: "corner-market",
      expectedFactToken: oppBeforeDrain.factToken,
      expectedGeneration: oppBeforeDrain.runtimeGeneration,
      idempotencyKey: "drain-last-salmon",
    });
    expect(drainRcpt.accepted).toBe(true);

    // Create a new active salmon goal while at home-living-room, then pick it via L2 when market is sold out
    moveTo("home-living-room");
    const soldOutGoal = store.createGoal({
      personaId: ID,
      title: "再去街角小市集买新鲜三文鱼",
      targetPlaceId: "corner-market",
      targetActionId: "acquire:src:market:salmon",
      nowMs: Date.now(),
    });

    const soldOutRes = await cycle((prompt) => {
      const opt = option(prompt, "去「街角小市集」完成：再去街角小市集买新鲜三文鱼");
      return `想法：再去看一眼市集还有没有三文鱼。\n选择：${opt.number}`;
    }, "l2-goal-sold-out");

    expect(soldOutRes.ok).toBe(false);
    expect(soldOutRes.reasonCode).toBe("SOURCE_SOLD_OUT");
    // 2 hops succeeded (authorityDelta >= 2) before stopping safely at acquire
    expect(soldOutRes.authorityDelta).toBe(2);
    expect(soldOutRes.snapshot.presence.currentLocationId).toBe("corner-market");

    const updatedSoldOutGoal = store.listGoals(ID).find((g) => g.goalId === soldOutGoal.goalId)!;
    expect(updatedSoldOutGoal.status).toBe("active");
    expect(updatedSoldOutGoal.lastFeedback).toContain("卖完了");

    const soldOutSetbacks = store.listRecentActorExperiences(ID, { kind: "setback" });
    expect(
      soldOutSetbacks.some(
        (e) => e.reasonCode === "SOURCE_SOLD_OUT" && e.summary.includes("卖完了"),
      ),
    ).toBe(true);

    // Step 4: Technical errors must NEVER be recorded as actor_experiences
    const countBeforeTech = store.listRecentActorExperiences(ID, { limit: 50 }).length;
    for (const tech of ["TIMEOUT", "EXECUTION_GUARD_BLOCKED", "BUDGET_EXCEEDED"]) {
      expect(
        store.recordActorExperience({
          personaId: ID,
          kind: "setback",
          reasonCode: tech,
          summary: "不应被记录的技术错误",
        }),
      ).toBeNull();
    }
    expect(store.listRecentActorExperiences(ID, { limit: 50 })).toHaveLength(countBeforeTech);
  });

  it("wires setback into <RecentExperiences>, triggers proactive share & marks shared, syncs chat/plan goals, and enforces outbound reality claims", async () => {
    // 1. Seed a fictional wish + real public-place interest in cognitive-state.json -> generateDailyWorldPlan derives only the real goal
    const personaDir = path.join(globalCfg.personasDir, ID);
    const cog = loadOrCreateCognitiveState(path.join(personaDir, "cognitive-state.json"), {
      agentId: toAgentId(ID),
      protagonistName: "测试",
    });
    fs.writeFileSync(
      path.join(personaDir, "cognitive-state.json"),
      JSON.stringify(
        {
          ...cog,
          softThreads: [
            {
              topic: "火星旅行",
              context: "好想去火星吃不存在的龙虾",
              updatedAt: new Date(Date.now()).toISOString(),
            },
            {
              topic: "面包房可颂",
              context: "想买深夜面包房刚出炉的牛角面包",
              updatedAt: new Date(Date.now()).toISOString(),
            },
          ],
        } satisfies CompanionCognitiveState,
        null,
        2,
      ),
    );

    const planRes = await generateDailyWorldPlan(ID, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      host,
      nowMs: Date.now(),
      explicitItems: [
        {
          time: "11:00",
          placeId: "kitchen",
          actionId: "action:brew_tea",
          note: "在厨房泡热茶",
        },
      ],
    });
    expect(planRes.ok).toBe(true);
    expect(prompts).toHaveLength(0);
    const planGoals = store.listGoals(ID);
    expect(planGoals).toHaveLength(1);
    expect(planGoals[0]).toMatchObject({
      targetPlaceId: "midnight-bakery",
      targetActionId: "acquire:src:bakery:croissant",
    });

    // 2. Non-silent dispatchWorldInputToAgentSession lightly syncs chat interest into Goal (0 extra model calls)
    const agentStateDir = path.join(globalCfg.appDataDir, "agents", toAgentId(ID), "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    fs.writeFileSync(path.join(agentStateDir, "system_config.yaml"), "name: test\n", "utf8");
    mockBoundedPenguin("gemini-3.8-flash");
    const chatRunSpy = vi.spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession");
    chatRunSpy.mockImplementation(async (_prompt, opts) => {
      const invoke = async () => ({
        sessionId: "chat-sess-1",
        text: "<Action><Bubble>好呀，有空一起去街角公园吹吹风。</Bubble></Action>",
        toolCallsCount: 0,
        toolCalls: [],
        provider: "penguin-go",
        modelId: "gemini-3.8-flash",
        finalUsage: { inputTokens: 100, outputTokens: 30, costUsd: 0.0001 },
      });
      return opts?.submitTask ? opts.submitTask(invoke) : invoke();
    });

    const chatOutcome = await dispatchWorldInputToAgentSession(
      ID,
      [
        {
          id: "msg-chat-park",
          world: "qqbot",
          partId: "qqbot:c2c:TEST_GOAL_USER",
          sender: { id: "user_1", name: "测试" },
          content: "下午要不要去街角公园散步？",
          timestamp: Date.now(),
        },
      ],
      globalCfg.personasDir,
      { globalCfg, provider: "penguin-go", modelId: "gemini-3.8-flash" },
    );
    expect(chatOutcome.handledByAgent).toBe(true);
    expect(chatRunSpy).toHaveBeenCalledTimes(1);
    expect(store.listGoals(ID).some((g) => g.targetPlaceId === "town-park")).toBe(true);

    // 3. Advance to next day (no todayEvents on 2026-12-17) and record a real setback + a pure thought
    const nextDayNoon = Date.parse("2026-12-17T12:00:00+08:00");
    vi.setSystemTime(nextDayNoon);
    const realSetback = store.recordActorExperience({
      personaId: ID,
      kind: "setback",
      reasonCode: "SOURCE_SOLD_OUT",
      placeId: "corner-market",
      summary: "去了街角小市集，但今天的新鲜三文鱼已经卖完了",
      occurredAt: nextDayNoon - 60_000,
    })!;
    const pureThought = store.recordActorExperience({
      personaId: ID,
      kind: "thought",
      placeId: "seaside-pier",
      summary: "好想去海边栈桥吹海风顺便买草莓蛋糕",
      occurredAt: nextDayNoon - 30_000,
    })!;

    // Context exposes both under <RecentExperiences> with clear factual vs subjective markers
    const ctx = buildUnifiedCompanionContext(ID, globalCfg.personasDir, globalCfg, nextDayNoon);
    expect(ctx.kernelManifestXml).toContain("<RecentExperiences>");
    expect(ctx.kernelManifestXml).toContain("[真实经历] @街角小市集 去了街角小市集，但今天的新鲜三文鱼已经卖完了");
    expect(ctx.kernelManifestXml).toContain("[主观念头/未执行] @seaside-pier 好想去海边栈桥吹海风顺便买草莓蛋糕");

    // 4. Outbound validation via world-dispatch: allows grounded setback, blocks fake success & thought claims
    expect(
      validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: ["我今天去街角小市集了，但今天的三文鱼已经卖完了。"],
        nowMs: nextDayNoon,
      }).ok,
    ).toBe(true);
    expect(
      validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: ["我已经买到新鲜三文鱼了！"],
        nowMs: nextDayNoon,
      }).ok,
    ).toBe(false);
    expect(
      validateCompanionOutboundClaims({
        personaId: ID,
        globalCfg,
        mode: "controlled_world_turn",
        bubbles: ["我刚才去海边栈桥还买了草莓蛋糕。"],
        nowMs: nextDayNoon,
      }).ok,
    ).toBe(false);

    // 5. triggerProactiveWorldShare shares the unshared setback even with zero todayEvents,
    // injects setback into prompt, passes outbound claim guard, delivers, and marks sharedProactively = true
    const shareRes = await triggerProactiveWorldShare(ID, {
      globalCfg,
      personasDir: globalCfg.personasDir,
      worldHub,
      host: {
        ...host,
        sessionResult: async () => ({
          status: "completed",
          text: "刚才去了街角小市集，可惜今天的新鲜三文鱼已经卖完了，只好先空手回来。",
          error: null,
        }),
      },
      nowMs: nextDayNoon,
      isQuietHours: false,
    });

    expect(shareRes.status).toBe("delivered");
    expect(postedMessages).toHaveLength(1);
    expect(postedMessages[0]!.message).toContain("三文鱼已经卖完了");
    expect(prompts.at(-1)!).toContain("近期真实小遗憾与生活经历");
    expect(prompts.at(-1)!).toContain("去了街角小市集，但今天的新鲜三文鱼已经卖完了");

    const stillUnsharedProactive = store.listRecentActorExperiences(ID, {
      unsharedProactivelyOnly: true,
    });
    expect(stillUnsharedProactive.some((e) => e.experienceId === realSetback.experienceId)).toBe(false);
    // Pure thought was not proactively shared and stays unshared
    expect(stillUnsharedProactive.some((e) => e.experienceId === pureThought.experienceId)).toBe(true);
  });
});
