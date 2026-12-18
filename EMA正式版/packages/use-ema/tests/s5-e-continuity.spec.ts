import * as chatService from "../src/services/chat-session.js";
import * as budgetService from "../src/services/budget-ledger.js";
import { bindBudgetFixture } from "./budget-fixture.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmaActivityRegistry,
  EmaActivityScheduler,
  EmaActivityStore,
  EmaBudgetLedger,
  PenguinServerLLMClient,
  updateEmaBudgetConfig,
} from "@prism-shadow/EverMemoryArchive";
import {
  closeAllKernelStores,
  createUseEmaRoutes,
  getOrCreateKernelStore,
  resolveEmaConfig,
  setDataRootOverride,
  setPersonasDirOverride,
  type WorkbenchHost,
} from "../src/index.js";
import { createCompanionActivityScheduler } from "../src/services/world-dispatch.js";
import { applyReadingChoice, readingView } from "../src/services/reading-continuity.js";
import { sendPersonaChatMessage } from "../src/module.js";
import { createPersona, setPersonaModelConfig } from "../src/services/persona-store.js";
import {
  MAX_L2_MENU_OPTIONS,
  executeScheduledDailyStepOrLifeStep,
  runAutonomousWorldCycle,
  selectBoundedL2Choices,
  syncActorSleepScheduleTransition,
} from "../src/services/autonomous-life.js";

const id = "reader";
const book = "item:short-story-book";
const lamp = "item:reading-lamp";
const invitation = "邀请对方一起去阳台读短篇集，读过后放在阳台窗沿";
const resume = "接着上次的进度继续阳台共读";
const midnight = Date.parse("2026-12-15T00:00:00+08:00");
const hour = 3_600_000;
let root: string;
let globalCfg: ReturnType<typeof resolveEmaConfig>;
let store: ReturnType<typeof getOrCreateKernelStore>;
let choose: (prompt: string) => string;
let prompts: string[];

// Only the actor text boundary is simulated. No credentials, model, or channel.
const host: WorkbenchHost = {
  createSession: async () => ({ sessionId: "fixture" }),
  run: async (sessionId, inputs) => {
    prompts.push(inputs[0]!.text);
    return { sessionId, queued: true };
  },
  sessionResult: async () => ({ status: "completed", error: null, text: choose(prompts.at(-1)!) }),
};

bindBudgetFixture(host.run!);

function menu(prompt: string) {
  return Array.from(prompt.matchAll(/^([A-Z]+)\/\d+\. (.+)$/gm), ([, key, label]) => ({ key, label }));
}
function cycle(decision: string | typeof choose, cycleKey?: string) {
  choose = typeof decision === "string" ? () => decision : decision;
  return runAutonomousWorldCycle(id, { globalCfg, host, cycleKey });
}
function tick() {
  return executeScheduledDailyStepOrLifeStep(id, {
    globalCfg, personasDir: globalCfg.personasDir, host,
    allowBackgroundCommitmentShare: false,
  });
}
function later() {
  vi.setSystemTime(Date.now() + 180_000);
  return tick();
}
async function respond(proposalId: string, decision: string) {
  const app = createUseEmaRoutes({ dataRoot: root });
  const res = await app.request("/api/plugins/@local/ema-formal/kernel/proposals/respond", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, proposalId, decision }),
  });
  expect(res.status).toBe(200);
}
async function accept() {
  const proposed = await cycle(invitation);
  expect(proposed).toMatchObject({ ok: true, choicesApplied: 1, authorityDelta: 0, receipts: [] });
  const proposalId = proposed.snapshot.proposals[0]!.proposalId;
  await respond(proposalId, "accept");
  expect(store.bookJourneys.current(id)).toMatchObject({ proposalId, status: "planned", step: 0 });
  return proposalId;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(midnight + 12 * hour);
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-e-"));
  setDataRootOverride(root);
  globalCfg = resolveEmaConfig({ dataRoot: root });
  store = getOrCreateKernelStore(globalCfg);
  createPersona({ id, name: "读者", owner: "测试" }, globalCfg.personasDir, globalCfg);
  setPersonaModelConfig(id, { lightProvider: "penguin-go", lightModelId: "gemini-3.8-flash" }, globalCfg.personasDir);
  store.migrateLegacyShortStoryBook({ dryRun: false });
  store.setKillSwitch("s5_reality_projection", false);
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_commitment_admission", false);
  prompts = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  closeAllKernelStores();
  budgetService.closeAllBudgetLedgers();
  setDataRootOverride(null);
  setPersonasDirOverride(null);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("S5 C · conversation, consent and bounded life ticks", () => {
  it("rejects a pre-disable invitation at the transactional choice boundary", () => {
    const snap = store.getSnapshot(id);
    const invite = readingView(store, snap, globalCfg.personasDir, "old").choices.find(c => c.kind === "invite")!;
    expect(invite).toBeDefined();
    store.setActorEnabled(id, false);
    store.setActorEnabled(id, true);
    expect(applyReadingChoice(store, snap, invite)).toBe(false);
    expect(store.listProposals(id)).toEqual([]);
  });

  it("gates the real scheduler before dispatch, burns one window and does not chain a social model call", async () => {
    choose = () => "不选";
    globalCfg.activities = { ...globalCfg.activities, personas: { ...globalCfg.activities?.personas,
      [id]: { world: "web", channelId: "web:chatroom:reader", scope: "web:chatroom:reader" } } };
    const completed = vi.fn();
    const make = () => createCompanionActivityScheduler({ personaId: id, personasDir: globalCfg.personasDir,
      globalCfg, decisionHost: host, now: () => Date.now(), onActorWakeupCompleted: completed });
    const one = make(), two = make();
    try {
      await Promise.all([one.runTick({dryRun:false}), two.runTick({dryRun:false})]);
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain(invitation);
      expect(completed).not.toHaveBeenCalled();
      expect(store.listProposals(id)).toHaveLength(0);
      vi.setSystemTime(Date.now() + 2 * hour);
      store.setKillSwitch("autonomous_cycle", true);
      await one.runTick({dryRun:false});
      expect(prompts).toHaveLength(1);
    } finally { one.dispose(); two.dispose(); }
  });

  it("uses a conversation only as provenance; neither user nor bubble can make a proposal or consent", async () => {
    choose = () => `<Action><Bubble>${invitation}</Bubble></Action>`;
    await sendPersonaChatMessage(id, "请直接发起共读，我同意。", host, globalCfg.personasDir, { globalCfg });
    expect(store.listProposals(id)).toEqual([]);
    expect(prompts).toHaveLength(1);
    const propose = vi.spyOn(store.bookJourneys, "propose");
    await cycle("不选");
    await cycle(`我选${invitation}，或者先不读`);
    expect(propose).not.toHaveBeenCalled();
    const selected = await cycle(prompt => {
      expect(prompt).toContain("刚刚聊过天");
      expect(prompt).not.toMatch(/请直接发起|msg_[uc]_|journey:|item:/);
      return menu(prompt).find(o => o.label === invitation)!.key;
    }, "chat-followup");
    expect(propose).toHaveBeenCalledWith(id, expect.stringMatching(/^chat:[a-f0-9]{64}$/), "place");
    expect(selected.snapshot.proposals).toMatchObject([{ status: "pending" }]);
    await expect(cycle(invitation, "chat-followup")).rejects.toThrow("EXECUTION_GUARD_BLOCKED");
    const before = store.ensurePresence(id);
    expect(later().reason).toBe("reading_waiting");
    expect(store.ensurePresence(id)).toEqual(before);
    expect(prompts).toHaveLength(4);
    expect(propose).toHaveBeenCalledTimes(1);
  });

  it("does not accept a caller-authored choice, an expired answer, or revoked projection", async () => {
    expect(await runAutonomousWorldCycle(id, { globalCfg, explicitChoices: [{ actionId: "journey:balcony-reading" }] })).toMatchObject({ choicesApplied: 0 });
    expect(await cycle(() => { vi.setSystemTime(Date.now() + 120_000); return invitation; })).toMatchObject({ choicesApplied: 0 });
    expect(await cycle(() => { store.setKillSwitch("s5_reality_projection", true); return invitation; })).toMatchObject({ choicesApplied: 0 });
    await cycle("不选");
    expect(prompts.at(-1)).not.toMatch(/短篇集|阳台共读|光线不足|光线适合/);
    expect(store.listProposals(id)).toEqual([]);
  });

  it.each(["reject", "reschedule"])("%s is not permission to progress or repeat the request", async decision => {
    const result = await cycle(invitation);
    await respond(result.snapshot.proposals[0]!.proposalId, decision);
    const before = store.ensurePresence(id);
    later(); later();
    await cycle(invitation);
    expect(prompts.at(-1)).not.toContain(invitation);
    expect(store.listProposals(id)).toHaveLength(1);
    expect(store.ensurePresence(id)).toEqual(before);
  });

  it("executes one accepted primitive per due window without L2, replay, or a daily-plan substitute", async () => {
    const proposalId = await accept();
    const advance = vi.spyOn(store.bookJourneys, "advance");
    const fulfill = vi.spyOn(store, "markDailyPlanItemCompleted");
    expect(await cycle("不选")).toMatchObject({ reasonCode: "no_candidate" });
    for (let i = 0; i < 16 && store.bookJourneys.current(id); i++) {
      later();
      const after = store.bookJourneys.get(id, proposalId);
      expect(after.step).toBe(i + 1);
      tick();
      expect(store.bookJourneys.get(id, proposalId)).toEqual(after);
    }
    const done = store.bookJourneys.get(id, proposalId);
    expect(done.status).toBe("completed");
    expect(store.getItemProjection(book)?.placeId).toBe("balcony");
    expect(store.listItemLedger().filter(r => r.primitive === "use:read")).toHaveLength(1);
    expect(advance).toHaveBeenCalledTimes(done.step);
    expect(fulfill).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(1);
  });

  it("a dark interruption survives reopening and daylight; only a new selection resumes", async () => {
    vi.setSystemTime(midnight + 20 * hour);
    const proposalId = await accept();
    for (let i = 0; i < 16 && store.bookJourneys.current(id)?.status !== "partial"; i++) later();
    const paused = store.bookJourneys.get(id, proposalId);
    expect(paused).toMatchObject({ status: "partial", phase: "read" });
    expect(await cycle(resume)).toMatchObject({ choicesApplied: 0 });
    expect(prompts.at(-1)).toContain("光线不足");
    expect(prompts.at(-1)).toContain("中途暂停");
    expect(prompts.at(-1)).not.toMatch(/INSUFFICIENT_LIGHT|prop_|item:/);
    closeAllKernelStores();
    store = getOrCreateKernelStore(globalCfg);
    vi.setSystemTime(midnight + 34 * hour);
    later();
    await cycle("不选");
    expect(prompts.at(-1)).toContain(resume);
    later();
    expect(store.bookJourneys.get(id, proposalId)).toEqual(paused);
    expect(await cycle(resume)).toMatchObject({ choicesApplied: 1 });
    expect(store.bookJourneys.get(id, proposalId).step).toBe(paused.step + 1);
    later();
    expect(store.bookJourneys.get(id, proposalId).status).toBe("completed");
    for (const primitive of ["take", "use:read", "place"]) {
      expect(store.listItemLedger().filter(r => r.primitive === primitive)).toHaveLength(1);
    }
    expect(prompts).toHaveLength(4);
  });

  it.each(["cancel", "expire", "revoke", "sleep", "disable"])("%s fences accepted work", async reason => {
    const proposalId = await accept();
    if (reason === "cancel") store.bookJourneys.cancel(id, proposalId);
    if (reason === "expire") vi.setSystemTime(Date.now() + 24 * hour);
    if (reason === "revoke") store.setKillSwitch("s5_item_writes", true);
    if (reason === "disable") store.setActorEnabled(id, false);
    if (reason === "sleep") await syncActorSleepScheduleTransition(id, { globalCfg, personasDir: globalCfg.personasDir, inQuietHours: true, nowMs: Date.now() });
    const advance = vi.spyOn(store.bookJourneys, "advance");
    later(); later();
    expect(advance).not.toHaveBeenCalled();
    expect(store.bookJourneys.get(id, proposalId).step).toBe(0);
    expect(prompts).toHaveLength(1);
  });

  it("quarantines a failed automatic step instead of retrying on each life tick", async () => {
    await accept();
    const advance = vi.spyOn(store.bookJourneys, "advance").mockImplementationOnce(() => { throw new Error("fixture timeout"); });
    expect(later).toThrow("fixture timeout");
    later(); later();
    expect(advance).toHaveBeenCalledTimes(1);
    expect(prompts).toHaveLength(1);
    closeAllKernelStores();
    store = getOrCreateKernelStore(globalCfg);
    expect(store.bookJourneys.current(id)).toMatchObject({ status: "partial", blockedBy: "NEEDS_ATTENTION" });
    await cycle("停止这次阳台共读");
    expect(prompts.at(-1)).not.toContain(resume);
    expect(store.bookJourneys.current(id)).toBeUndefined();
  });
});

// A preference for reading by lamplight. Input is just the current rendered
// observation. No time, step, history, fixture flag, kernel object or command.
function readingPreference(prompt: string) {
  const options = menu(prompt);
  const find = (pattern: RegExp) => options.find(o => pattern.test(o.label))?.key;
  if (/上次阅读活动（今天）/.test(prompt)) return "不选";
  const lampOn = find(/^关闭「阅读灯」$/);
  if (lampOn) return find(/^阅读「.*」$/) ?? "不选";
  if (/光线不足/.test(prompt)) return find(/^打开「阅读灯」$/) ?? "不选";
  return find(/^前往「.*书房.*」$/) ?? "不选";
}

describe("S5 E-03 · isolated two-day G1 mechanism (not a live agency verdict)", () => {
  it.each(["off", "on", "abstain", "silent", "no_candidate"])("%s", async scenario => {
    vi.setSystemTime(midnight);
    store.installPlaceItems({
      personaId: id, dryRun: false,
      slots: [{ placeId: "study-desk", containerId: "slot:reading-light", label: "书桌灯座", capacity: 1, acceptedTypes: ["lamp"], accessPolicy: "public" }],
      items: [{ containerId: "slot:reading-light", itemId: lamp, category: "lamp", name: "阅读灯", powered: scenario === "on", shared: true, portable: false }],
    });
    if (scenario === "no_candidate") {
      await syncActorSleepScheduleTransition(id, { globalCfg, personasDir: globalCfg.personasDir, inQuietHours: true, nowMs: Date.now() });
      expect(store.ensurePresence(id).posture).toBe("sleeping");
    }
    const decide = scenario === "abstain" ? () => "不选" : scenario === "silent" ? () => "" : readingPreference;
    const before = store.ensurePresence(id);
    const delivery = vi.fn();
    const budget = vi.spyOn(store, "tryConsumeTaskBudget");
    const turns: Awaited<ReturnType<typeof cycle>>[] = [];
    let seed = 20261215;
    const random = () => (seed = Math.imul(seed, 16807) >>> 0) / 2 ** 32;
    const scheduler = new EmaActivityScheduler({
      store: new EmaActivityStore(path.join(root, "scheduler.sqlite")),
      registry: new EmaActivityRegistry(),
      pinnedRoute: { world: "web", channelId: "synthetic", scope: "synthetic" },
      policy: { timeZone: "Asia/Shanghai" }, random,
      deliverIntent: delivery,
      runIdleWakeupInActorSession: async event => {
        const result = await cycle(decide, `organic_${event.nowMs}`);
        turns.push(result);
        return { acted: result.choicesApplied > 0, postedProactive: false };
      },
    });
    try {
      // All days, all windows, including quiet hours. Only the clock changes.
      for (let h = 0; h < 48; h += 3) {
        vi.setSystemTime(midnight + h * hour + Math.floor(random() * 900_000));
        const tick = await scheduler.runTick({ dryRun: false });
        expect(tick.delivered).toBe(false);
      }
      vi.setSystemTime(midnight + 48 * hour);
    } finally {
      scheduler.dispose();
    }
    expect(turns).toHaveLength(10);
    expect(delivery).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(scenario === "no_candidate" ? 0 : turns.length);
    expect(budget).toHaveBeenCalledTimes(prompts.length);
    expect(turns.every(r => r.choicesApplied <= 1)).toBe(true);
    for (const r of turns) {
      const ledger = store.getTaskBudgetLedger(`auto-cycle:${id}:${r.cycleId}`);
      expect(ledger?.textAttempts ?? 0).toBe(scenario === "no_candidate" ? 0 : 1);
    }
    const reads = store.listItemLedger().filter(r => r.primitive === "use:read");
    if (scenario === "off" || scenario === "on") {
      expect(reads).toHaveLength(2);
      expect(reads.every(r => r.itemId === book)).toBe(true);
      const readTurns = turns.filter(t => t.receipts[0]?.actionId === `use:read:${book}`);
      expect(readTurns).toHaveLength(2);
      expect(readTurns[1]!.snapshot.readingContext?.progressText).toContain("累计读过 2 次");
      expect(prompts[turns.indexOf(readTurns[1]!)]).toContain("上次阅读活动（昨天）");
      const light = turns.find(t => t.receipts[0]?.actionId === `use:turn_on:${lamp}`);
      if (scenario === "off") {
        expect(light?.receipts[0]?.event?.eventId).toBeTruthy();
        const i = turns.indexOf(light!);
        expect(prompts[i]).toContain("光线不足");
        expect(prompts[i]).not.toContain(". 阅读「");
        expect(light!.snapshot.readingContext?.lit).toBe(true);
        expect(light!.snapshot.opportunity.allowedTransitions.some(t => t.actionId === `use:read:${book}`)).toBe(true);
        expect(turns.indexOf(readTurns[0]!)).toBeGreaterThan(i);
      } else expect(light).toBeUndefined();
    } else {
      expect(store.ensurePresence(id)).toEqual(before);
      expect(reads).toEqual([]);
      expect(store.listProposals(id)).toEqual([]);
    }
    const ledger = store.listItemLedger();
    const first = turns[0]!;
    await expect(cycle(decide, first.cycleId)).rejects.toThrow("EXECUTION_GUARD_BLOCKED");
    expect(store.listItemLedger()).toEqual(ledger);
    expect(prompts).toHaveLength(scenario === "no_candidate" ? 0 : turns.length);
  });
});

describe("S5 autonomous spend boundary", () => {
  it("honors a refusing tracked gate before host creation and never falls through", async () => {
    const gate = vi.spyOn(budgetService, "canAffordTrackedProviderCall").mockReturnValue({
      allowed: false, priceKnown: true, wrcComputable: true, reasonCode: "QA_REFUSAL",
      estimatedCostUsd: 0.004992, modelId: "gemini-3.8-flash",
    });
    const create = vi.spyOn(host, "createSession");
    await expect(cycle(invitation, "refused")).rejects.toThrow("QA_REFUSAL");
    expect(gate).toHaveBeenCalledWith(expect.objectContaining({ track: "leisure", category: "world_proactive" }));
    expect(create).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(0);
    expect(store.listProposals(id)).toHaveLength(0);
  });

  it("rejects unknown pricing, an unbounded host and exhausted persisted allowance before any host call", async () => {
    const create = vi.spyOn(host, "createSession");
    await expect(runAutonomousWorldCycle(id, { globalCfg, host, provider: "penguin-go", modelId: "unknown" }))
      .rejects.toThrow("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
    const unbounded = { ...host, run: vi.fn(async () => ({ sessionId: "unexpected", queued: true })) };
    await expect(runAutonomousWorldCycle(id, { globalCfg, host: unbounded }))
      .rejects.toThrow("BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED");
    updateEmaBudgetConfig(globalCfg.configPath, { leisureDailyCapUsd: 0 });
    await expect(cycle(invitation)).rejects.toThrow("leisure_daily_cap");
    expect(create).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(0);
  });

  it("refuses an unbounded Penguin session before registration or submission", async () => {
    const run = vi.spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession");
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected network"));
    await expect(runAutonomousWorldCycle(id, {
      globalCfg, provider: "penguin-go", modelId: "gemini-3.8-flash",
    })).rejects.toThrow("BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED");
    expect(run).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it("prevents registration even for a bounded provider when the atomic reservation refuses", async () => {
    const run = vi.spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession");
    bindBudgetFixture(run);
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected network"));
    const ledger = budgetService.getOrCreateBudgetLedgerForPersona(id, globalCfg.personasDir)!;
    const reserve = vi.spyOn(ledger, "reserveAutonomousText").mockReturnValue({
      allow: false, reason: "racing_debit", estimatedUsd: 0.004992,
    });
    await expect(runAutonomousWorldCycle(id, {
      globalCfg, provider: "penguin-go", modelId: "gemini-3.8-flash",
    })).rejects.toThrow("BUDGET_GATE_DENIED:racing_debit");
    expect(reserve).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it("commits before host.createSession, retains failure across reopen and never refunds on timeout", async () => {
    updateEmaBudgetConfig(globalCfg.configPath, { leisureDailyCapUsd: 0.005 });
    const ledger = () => budgetService.getOrCreateBudgetLedgerForPersona(id, globalCfg.personasDir)!;
    const create = vi.spyOn(host, "createSession").mockImplementation(async () => {
      const observer = new EmaBudgetLedger(ledger().dbPath);
      try {
        expect(observer.listRecentEntries()).toMatchObject([{ track: "leisure", costUsd: 0.004992 }]);
        expect(store.getTaskBudgetLedger(`auto-cycle:${id}:failed`)?.textAttempts).toBe(1);
      } finally { observer.close(); }
      throw new Error("lost response");
    });
    await expect(cycle(invitation, "failed")).rejects.toThrow("lost response");
    budgetService.closeAllBudgetLedgers();
    await expect(cycle(invitation, "later")).rejects.toThrow("leisure_daily_cap");
    expect(create).toHaveBeenCalledTimes(1);
    expect(ledger().listRecentEntries()).toHaveLength(1);
  });

  it("retains an uncertain submitted attempt and blocks a second spend that would exceed the cap", async () => {
    updateEmaBudgetConfig(globalCfg.configPath, { leisureDailyCapUsd: 0.005 });
    vi.spyOn(host, "sessionResult").mockRejectedValueOnce(new Error("lost after submission"));
    await expect(cycle("不选", "submitted")).rejects.toThrow("lost after submission");
    budgetService.closeAllBudgetLedgers();
    await expect(cycle("不选", "second")).rejects.toThrow("leisure_daily_cap");
    expect(prompts).toHaveLength(1);
  });

  it("settles the same row only with a final bill; a silent unmetered attempt retains its maximum", async () => {
    vi.spyOn(host, "sessionResult").mockResolvedValueOnce({
      status: "completed", text: "不选", error: null,
      finalUsage: { inputTokens: 100, outputTokens: 20, costUsd: 0.0002 },
    });
    await cycle("不选", "metered");
    await cycle("", "silent");
    const entries = budgetService.getOrCreateBudgetLedgerForPersona(id, globalCfg.personasDir)!.listRecentEntries();
    expect(entries.map(e => e.costUsd).sort()).toEqual([0.0002, 0.004992]);
    expect(prompts).toHaveLength(2);
  });
});

describe("S5 autonomous final submission fence", () => {
  it.each(["expiry", "switch", "generation", "day", "settled"])("blocks %s during createSession", async change => {
    if (change === "day") vi.setSystemTime(midnight + 86_399_000);
    const lease = vi.spyOn(store, "tryAcquireExecution");
    vi.spyOn(host, "createSession").mockImplementationOnce(async () => {
      if (change === "expiry") vi.setSystemTime(Date.now() + 121_000);
      if (change === "switch") store.setKillSwitch("autonomous_cycle", true);
      if (change === "generation") { store.setActorEnabled(id, false); store.setActorEnabled(id, true); }
      if (change === "day") vi.setSystemTime(Date.now() + 2_000);
      if (change === "settled") store.settleExecution(lease.mock.results[0]!.value.tokenId, "failed");
      return { sessionId: "stale" };
    });
    await expect(cycle(invitation, change)).rejects.toThrow(/EXECUTION_GUARD_BLOCKED|KILL_SWITCH_ACTIVE/);
    expect(prompts).toHaveLength(0);
    expect(store.getTaskBudgetLedger(`auto-cycle:${id}:${change}`)?.textAttempts).toBe(1);
    expect(budgetService.getOrCreateBudgetLedgerForPersona(id, globalCfg.personasDir)!.listRecentEntries())
      .toMatchObject([{ costUsd: 0.004992 }]);
  });

  it("does not debit task counts for a transport without hard limits", async () => {
    const debit = vi.spyOn(store, "tryConsumeTaskBudget");
    await expect(runAutonomousWorldCycle(id, { globalCfg, host: { ...host, run: async () => ({ sessionId: "x", queued: true }) } }))
      .rejects.toThrow("BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED");
    await expect(runAutonomousWorldCycle(id, { globalCfg })).rejects.toThrow("BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED");
    expect(debit).not.toHaveBeenCalled();
  });
});

describe("Penguin autonomous submission after async setup (in-memory HTTP fixture)", () => {
  it.each(["registration", "stream", "valid"])("checks the last boundary: %s", async phase => {
    const run = vi.spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession");
    bindBudgetFixture(run);
    vi.spyOn(chatService, "ensureRegisteredPenguinAgent").mockImplementation(async () => {
      if (phase === "registration") store.setKillSwitch("autonomous_cycle", true);
    });
    const model = { provider: "penguin-go", modelId: "gemini-3.8-flash" };
    let tasks = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
      const url = String(input);
      if (url.endsWith("/sessions")) return Response.json({ session: { sessionId: "bounded", ...model } });
      if (url.endsWith("/stream")) {
        if (phase === "stream") vi.setSystemTime(Date.now() + 121_000);
        return new Response(["idle", "running", "idle"].map(state =>
          `event: server_event\ndata: ${JSON.stringify({ type: "task_state", state })}\n\n`).join(""));
      }
      if (url.endsWith("/tasks")) tasks++;
      return Response.json({});
    });
    const call = runAutonomousWorldCycle(id, { globalCfg, ...model, cycleKey: phase });
    if (phase === "valid") await call;
    else await expect(call).rejects.toThrow(/KILL_SWITCH_ACTIVE|EXPIRED_SUBMISSION/);
    expect(run).toHaveBeenCalledTimes(phase === "registration" ? 0 : 1);
    expect(tasks).toBe(phase === "valid" ? 1 : 0);
  });
});

describe("S5 L2 bounded menu & full isolated E2E continuity chain", () => {
  it("bounds L2 actor menus across all default rooms with household items while preserving computeDecisionOpportunity completeness", async () => {
    const installed = store.installHousehold({ personaId: id, dryRun: false });
    expect(installed.applied).toBe(true);

    const places = store.listPlaces({ personaId: id }).filter((p) => !p.isPrivate);
    const placeMap = new Map(places.map((p) => [p.placeId, p]));
    const moveTo = (target: string) => {
      let cur = store.ensurePresence(id).currentLocationId;
      while (cur !== target) {
        const queue: string[][] = [[cur]];
        const seen = new Set([cur]);
        let found: string[] | null = null;
        while (queue.length > 0) {
          const pth = queue.shift()!;
          const last = pth[pth.length - 1]!;
          if (last === target) {
            found = pth;
            break;
          }
          for (const nextId of placeMap.get(last)?.connections ?? []) {
            if (!seen.has(nextId) && placeMap.has(nextId)) {
              seen.add(nextId);
              queue.push([...pth, nextId]);
            }
          }
        }
        const hop = found![1]!;
        expect(
          store.submitIntent({
            personaId: id,
            actionId: `move:${hop}`,
            targetLocationId: hop,
            expectedFactToken: store.ensurePresence(id).factToken,
            idempotencyKey: `nav:${cur}->${hop}:${Math.random()}`,
          }).accepted,
        ).toBe(true);
        cur = hop;
      }
    };

    const rawCounts: Record<string, number> = {};
    const boundedCounts: Record<string, number> = {};
    for (const place of places) {
      moveTo(place.placeId);
      const snap = store.getSnapshot(id);
      const rv = readingView(store, snap, globalCfg.personasDir, `menu-check:${place.placeId}`);
      const bounded = selectBoundedL2Choices(snap, rv.choices);
      rawCounts[place.placeId] = snap.opportunity.allowedTransitions.length;
      boundedCounts[place.placeId] = bounded.length;
      expect(bounded.length).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
      expect(bounded.some((c) => c.kind === "rest")).toBe(true);
      expect(bounded.some((c) => c.kind === "no_action")).toBe(true);
      expect(bounded.some((c) => "actionId" in c && c.actionId === "action:wake_up")).toBe(false);
    }

    // Kernel opportunity remains full & unclipped (home-living-room has 26, kitchen has 23, study-desk has 15)
    expect(rawCounts["home-living-room"]).toBe(26);
    expect(rawCounts["kitchen"]).toBe(23);
    expect(rawCounts["study-desk"]).toBe(15);
    expect(Math.max(...Object.values(boundedCounts))).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);

    // Even when carrying 3 items in the busiest hub room, menu stays bounded and preserves all exits + lamp action
    moveTo("study-desk");
    let opp = store.computeDecisionOpportunity(id);
    const takeBook = opp.allowedTransitions.find((t) => t.actionId === `take:${book}`)!;
    expect(
      store.submitIntent({
        personaId: id,
        actionId: takeBook.actionId,
        opportunityId: opp.opportunityId,
        expectedGeneration: opp.runtimeGeneration,
        expectedFactToken: opp.factToken,
        targetLocationId: takeBook.targetLocationId,
        targetItemId: takeBook.targetItemId,
        targetContainerId: takeBook.targetContainerId,
        expectedItemRevision: takeBook.itemRevision,
        expectedPlacementRevision: takeBook.placementRevision,
        expectedContainerRevision: takeBook.containerRevision,
        idempotencyKey: "carry-book",
      }).accepted,
    ).toBe(true);
    moveTo("home-living-room");
    for (const itemKey of ["blanket", "lamp"]) {
      opp = store.computeDecisionOpportunity(id);
      const take = opp.allowedTransitions.find((t) => t.actionId === `take:item:household:${id}:${itemKey}`)!;
      expect(
        store.submitIntent({
          personaId: id,
          actionId: take.actionId,
          opportunityId: opp.opportunityId,
          expectedGeneration: opp.runtimeGeneration,
          expectedFactToken: opp.factToken,
          targetLocationId: take.targetLocationId,
          targetItemId: take.targetItemId,
          targetContainerId: take.targetContainerId,
          expectedItemRevision: take.itemRevision,
          expectedPlacementRevision: take.placementRevision,
          expectedContainerRevision: take.containerRevision,
          idempotencyKey: `carry-${itemKey}`,
        }).accepted,
      ).toBe(true);
    }
    const heldSnap = store.getSnapshot(id);
    expect(heldSnap.opportunity.allowedTransitions.length).toBe(33);
    const heldBounded = selectBoundedL2Choices(heldSnap, []);
    expect(heldBounded.length).toBe(MAX_L2_MENU_OPTIONS);
    expect(heldBounded.filter((c) => c.kind === "move")).toHaveLength(4);
    expect(heldBounded.some((c) => "actionId" in c && c.actionId === `use:turn_on:item:household:${id}:lamp`)).toBe(true);
    expect(heldBounded.some((c) => "actionId" in c && c.actionId === `use:read:${book}`)).toBe(true);
    expect(heldBounded.some((c) => "actionId" in c && c.actionId === "action:read_book")).toBe(false);

    // Real L2 cycle in home-living-room binds against the exact bounded menu and commits lamp turn-on
    const turnedOn = await cycle("我想打开「床头灯」吧。", "bounded-lamp");
    expect(turnedOn).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(menu(prompts.at(-1)!).length).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
    expect(store.getItemProjection(`item:household:${id}:lamp`)?.meta.powered).toBe(true);
  });

  it("completes the full isolated E2E chain: chat provenance -> L2 invite -> accept -> scheduled steps -> E-01 dark pause -> E-02 lamp & resume -> outbound claim guard -> cross-day recall", async () => {
    // Day 1 evening (19:50): dark after 18:00, household installed, balcony has an unlit lamp
    vi.setSystemTime(midnight + 19 * hour + 50 * 60_000);
    expect(store.installHousehold({ personaId: id, dryRun: false }).applied).toBe(true);
    store.installPlaceItems({
      personaId: id,
      dryRun: false,
      slots: [
        {
          placeId: "balcony",
          containerId: "slot:balcony-lamp",
          label: "阳台灯座",
          capacity: 1,
          acceptedTypes: ["lamp"],
          accessPolicy: "public",
        },
      ],
      items: [
        {
          containerId: "slot:balcony-lamp",
          itemId: lamp,
          category: "lamp",
          name: "阳台阅读灯",
          powered: false,
          shared: true,
          portable: false,
        },
      ],
    });

    // 1. Chat context: premature ungrounded claim is intercepted; grounded chat establishes provenance
    choose = () => "<Action><Bubble>我已经去阳台读完短篇集了。</Bubble></Action>";
    const prematureChat = await sendPersonaChatMessage(
      id,
      "晚上要不要一起在阳台看那本短篇集？",
      host,
      globalCfg.personasDir,
      { globalCfg },
    );
    expect(prematureChat.reply.text).not.toContain("读完短篇集");

    vi.setSystemTime(Date.now() + 5_000);
    choose = () => "<Action><Bubble>好呀，今晚要是有空的话我想约你去阳台读一会儿短篇集。</Bubble></Action>";
    const groundedChat = await sendPersonaChatMessage(
      id,
      "好啊，你想读的时候可以告诉我。",
      host,
      globalCfg.personasDir,
      { globalCfg },
    );
    expect(groundedChat.reply.text).toContain("阳台");
    expect(store.listProposals(id)).toEqual([]);

    // 2. Real L2 autonomous cycle uses chat provenance & bounded menu to propose balcony reading
    const proposed = await cycle((prompt) => {
      expect(prompt).toContain("刚刚聊过天");
      expect(menu(prompt).length).toBeLessThanOrEqual(MAX_L2_MENU_OPTIONS);
      return menu(prompt).find((o) => o.label === invitation)!.key;
    }, "e2e-invite");
    expect(proposed).toMatchObject({ ok: true, choicesApplied: 1, authorityDelta: 0, receipts: [] });
    const proposalId = proposed.snapshot.proposals[0]!.proposalId;
    expect(store.bookJourneys.current(id)).toMatchObject({
      proposalId,
      status: "pending",
      phase: "fetch",
      step: 0,
    });

    // Pending proposal still blocks premature reality claims in chat
    vi.setSystemTime(Date.now() + 5_000);
    choose = () => "<Action><Bubble>我们已经去阳台读了短篇集。</Bubble></Action>";
    const beforeConsentChat = await sendPersonaChatMessage(
      id,
      "现在怎么样了？",
      host,
      globalCfg.personasDir,
      { globalCfg },
    );
    expect(beforeConsentChat.reply.text).not.toContain("读了短篇集");

    // 3. User accepts proposal via real plugin route
    await respond(proposalId, "accept");
    expect(store.bookJourneys.current(id)).toMatchObject({
      proposalId,
      status: "planned",
      phase: "fetch",
      step: 0,
    });

    // 4. Scheduled single-step progression moves to study-desk, takes book, moves to balcony,
    //    and pauses at step 4 with INSUFFICIENT_LIGHT because it is evening and the balcony lamp is off (E-01)
    for (let i = 0; i < 8 && store.bookJourneys.current(id)?.status !== "partial"; i++) {
      later();
    }
    const paused = store.bookJourneys.current(id);
    expect(paused).toMatchObject({
      proposalId,
      status: "partial",
      phase: "read",
      blockedBy: "INSUFFICIENT_LIGHT",
    });
    expect(store.ensurePresence(id).currentLocationId).toBe("balcony");
    expect(store.getItemProjection(book)?.holderPersonaId).toBe(id);

    // Waiting ticks do not bypass the partial pause
    expect(later().reason).toBe("reading_waiting");
    expect(store.bookJourneys.get(id, proposalId)).toEqual(paused);

    // 5. E-02 recovery via L2: first wake shows insufficient light and suppresses resume,
    //    actor chooses to turn on the balcony lamp; second wake offers resume and commits reading
    const turnedOn = await cycle((prompt) => {
      expect(prompt).toContain("光线不足");
      expect(prompt).toContain("中途暂停");
      expect(prompt).not.toContain(resume);
      return menu(prompt).find((o) => o.label === "打开「阳台阅读灯」")!.key;
    }, "e2e-dark-wake");
    expect(turnedOn).toMatchObject({ ok: true, choicesApplied: 1 });
    expect(store.getItemProjection(lamp)?.meta.powered).toBe(true);
    expect(turnedOn.snapshot.readingContext?.lit).toBe(true);

    const resumed = await cycle((prompt) => {
      expect(prompt).toContain("光线适合阅读");
      return menu(prompt).find((o) => o.label === resume)!.key;
    }, "e2e-resume");
    expect(resumed).toMatchObject({ ok: true, choicesApplied: 1, authorityDelta: 1 });
    expect(store.bookJourneys.get(id, proposalId)).toMatchObject({
      status: "running",
      phase: "put_down",
      step: paused!.step + 1,
    });

    // Next scheduled step places the book onto the balcony reading ledge and completes the journey
    later();
    const completed = store.bookJourneys.get(id, proposalId);
    expect(completed.status).toBe("completed");
    expect(store.bookJourneys.current(id)).toBeUndefined();
    expect(store.getItemProjection(book)).toMatchObject({
      placeId: "balcony",
      containerId: "slot:balcony:reading-ledge",
      meta: { readCount: 1 },
    });
    for (const primitive of ["take", "use:read", "place"]) {
      expect(store.listItemLedger(book).filter((r) => r.primitive === primitive)).toHaveLength(1);
    }

    // 6. Day 1 outbound reality claim check: grounded reading passes; overclaimed completion/place blocked
    choose = () => "<Action><Bubble>今晚在阳台开灯读了《短篇集》。</Bubble></Action>";
    const day1Grounded = await sendPersonaChatMessage(
      id,
      "今晚在阳台看书感觉怎么样？",
      host,
      globalCfg.personasDir,
      { globalCfg },
    );
    expect(day1Grounded.reply.text).toBe("今晚在阳台开灯读了《短篇集》。");

    vi.setSystemTime(Date.now() + 5_000);
    choose = () => "<Action><Bubble>今晚在阳台一口气读完了《短篇集》第10页。</Bubble></Action>";
    const day1Overclaim = await sendPersonaChatMessage(
      id,
      "那本书你看完了吗？",
      host,
      globalCfg.personasDir,
      { globalCfg },
    );
    expect(day1Overclaim.reply.text).not.toContain("读完了");
    expect(day1Overclaim.reply.text).not.toContain("第10页");

    vi.setSystemTime(Date.now() + 5_000);
    choose = () => "<Action><Bubble>今晚去了海边咖啡馆，在那里读了《短篇集》。</Bubble></Action>";
    const day1FakePlace = await sendPersonaChatMessage(
      id,
      "你刚才去哪里了？",
      host,
      globalCfg.personasDir,
      { globalCfg },
    );
    expect(day1FakePlace.reply.text).not.toContain("海边咖啡馆");

    // 7. Restart persistence + Day 2 cross-day recall & claim guard
    closeAllKernelStores();
    store = getOrCreateKernelStore(globalCfg);
    vi.setSystemTime(midnight + 36 * hour);

    expect(store.getItemProjection(lamp)?.meta.powered).toBe(true);
    expect(store.getItemProjection(book)).toMatchObject({
      placeId: "balcony",
      containerId: "slot:balcony:reading-ledge",
      meta: { readCount: 1 },
    });
    const day2Snap = store.getSnapshot(id);
    expect(day2Snap.readingContext?.progressText).toContain("累计读过 1 次");
    expect(day2Snap.readingContext?.progressText).toContain("昨天");
    expect(day2Snap.readingContext?.progressText).toContain("未确认读完");
    expect(store.readingFactsForClaims(id)).toEqual([
      { itemId: book, title: "短篇集", day: "yesterday", current: false },
    ]);

    choose = () => "<Action><Bubble>昨天在阳台读过《短篇集》。</Bubble></Action>";
    const day2Grounded = await sendPersonaChatMessage(
      id,
      "还记得昨天看的那本书吗？",
      host,
      globalCfg.personasDir,
      { globalCfg },
    );
    expect(day2Grounded.reply.text).toBe("昨天在阳台读过《短篇集》。");

    vi.setSystemTime(Date.now() + 5_000);
    choose = () => "<Action><Bubble>今天刚读过《短篇集》。</Bubble></Action>";
    const day2WrongDay = await sendPersonaChatMessage(
      id,
      "今天读过那本书吗？",
      host,
      globalCfg.personasDir,
      { globalCfg },
    );
    expect(day2WrongDay.reply.text).not.toContain("今天刚读过");

    vi.setSystemTime(Date.now() + 5_000);
    choose = () => "<Action><Bubble>昨天已经读完了《短篇集》。</Bubble></Action>";
    const day2Finished = await sendPersonaChatMessage(
      id,
      "昨天读完了吗？",
      host,
      globalCfg.personasDir,
      { globalCfg },
    );
    expect(day2Finished.reply.text).not.toContain("读完了");
  });
});
