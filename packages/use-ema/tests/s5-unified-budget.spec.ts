import { existsSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BlindReaderForgettingTeacher,
  EmaBudgetLedger,
  EmaMicroDreamEngine,
  PenguinServerLLMClient,
  appendColdArchiveRecord,
  emptyMetrics,
  ensureEmaGlobalConfig,
  loadEmaGlobalConfig,
  loadOrCreateCognitiveState,
  updateEmaBudgetConfig,
} from "@prism-shadow/EverMemoryArchive";
import {
  createDreamSubmissionGate,
  getBudgetAuditSummary,
  syncDreamTelemetryIntoBudgetLedger,
  closeAllBudgetLedgers,
  createChatSubmission,
  getOrCreateBudgetLedgerForPersona,
} from "../src/services/budget-ledger.js";
import {
  generateAndRegisterWorldAsset,
  generateOverworldBaseAsset,
  setWorldAssetImageGenRunnerForTests,
  type ImageGenRunInput,
} from "../src/services/world-asset-gen.js";
import { createCompanionMicroDreamCoordinator } from "../src/services/world-dispatch.js";

const roots: string[] = [];
function setup() {
  const root = mkdtempSync(join(tmpdir(), "ema-quotas-"));
  roots.push(root);
  const cfg = ensureEmaGlobalConfig({ dataRoot: root });
  const { personasDir } = cfg;
  mkdirSync(join(personasDir, "subject"), { recursive: true });
  const ledger = () => getOrCreateBudgetLedgerForPersona("subject", personasDir)!;
  const chat = (naturalKey: string, modelId = "gemini-3.8-flash") => createChatSubmission({
    cfg, personasDir, personaId: "subject", naturalKey, promptLength: 200, world: "web", provider: "penguin-go", modelId,
  });
  return { cfg, ledger, chat };
}
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setWorldAssetImageGenRunnerForTests(null);
  closeAllBudgetLedgers();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("one configurable submission budget across tracks", () => {
  it("rechecks the disk switch and a zero limit after asynchronous preparation, before dispatch", () => {
    const { cfg, chat, ledger } = setup();
    const ready = chat("ready");
    const send = vi.fn(async () => true);
    updateEmaBudgetConfig(cfg.configPath, { modelCallsEnabled: false });
    expect(() => ready.submit(send)).toThrow(/model_calls_disabled/);
    updateEmaBudgetConfig(cfg.configPath, { modelCallsEnabled: true, maxModelSubmissionsPerDay: 0 });
    expect(() => ready.submit(send)).toThrow(/daily_submission/);
    expect(loadEmaGlobalConfig(cfg.configPath).budget?.maxModelSubmissionsPerDay).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(ledger().listRecentEntries()).toEqual([]);
  });
  it("rejects invalid limits without replacing the last saved policy or permitting an unknown model", () => {
    const { cfg, chat } = setup();
    updateEmaBudgetConfig(cfg.configPath, { maxModelSubmissionsPerMonth: 1 });
    for (const n of [-1, 0.2, NaN, Infinity, 1000001]) {
      expect(() => updateEmaBudgetConfig(cfg.configPath, { maxModelSubmissionsPerMonth: n })).toThrow();
    }
    expect(loadEmaGlobalConfig(cfg.configPath).budget?.maxModelSubmissionsPerMonth).toBe(1);
    expect(() => chat("x", "no-such-model")).toThrow(/PRICE_UNKNOWN/);
  });
  it("charges one failed submission across restarts and deduplicates natural keys", async () => {
    const { cfg, chat, ledger } = setup();
    const send = vi.fn(async () => { throw new Error("lost response"); });
    updateEmaBudgetConfig(cfg.configPath, { maxModelSubmissionsPerMonth: 1 });
    await expect(chat("msg").submit(send)).rejects.toThrow("lost response");
    closeAllBudgetLedgers();
    expect(() => chat("msg").submit(send)).toThrow(/already_reserved/);
    expect(() => chat("msg2").submit(send)).toThrow(/monthly_submission/);
    expect(send).toHaveBeenCalledTimes(1);
    expect(ledger().getSummary().submissions).toMatchObject({ today: 1, month: 1 });
    expect(ledger().getSummary().essential.todayUsd).toBeGreaterThan(0);
  });
  it("updates the same row and blocks a second send even when a legacy cost was imported", async () => {
    const { chat, ledger } = setup();
    ledger().recordSpend({ track: "essential", category: "dream_d1", costUsd: 0.01 });
    const gate = chat("reply");
    const send = vi.fn(async () => true);
    await gate.submit(send);
    gate.finish({ metrics: { costUsd: 0.02, promptTokens: 23, responseTokens: 22 } });
    gate.finish({ metrics: { costUsd: 0.03, promptTokens: 25, responseTokens: 25 } });
    expect(() => gate.submit(send)).toThrow(/ALREADY_USED/);
    expect(ledger().getSummary().submissions.today).toBe(1);
    expect(ledger().getSummary().essential.todayUsd).toBeCloseTo(0.03);
    expect(ledger().listRecentEntries()).toHaveLength(2);
  });
  it("debits dream passes individually without re-importing telemetry; no fallback at the shared cap", () => {
    const { cfg, ledger, chat } = setup();
    updateEmaBudgetConfig(cfg.configPath, { maxModelSubmissionsPerDay: 2 });
    const charge = createDreamSubmissionGate("subject", cfg, cfg.personasDir);
    const route = { provider: "penguin-go", modelId: "gemini-3.8-flash", promptLength: 1024 };
    expect(() => charge({ ...route, provider: "unknown" })).toThrow(/PRICE_UNKNOWN/);
    charge({ ...route, dreamStage: "dream_d0" });
    charge(route);
    writeFileSync(join(cfg.personasDir, "subject", "dream-telemetry.jsonl"),
      JSON.stringify({ kind: "D0", budgetReserved: true, costUsd: 1 }) + "\n");
    syncDreamTelemetryIntoBudgetLedger("subject", cfg.personasDir, ledger());
    expect(ledger().listRecentEntries().map(e => e.category).sort()).toEqual(["dream_d0", "dream_d1"]);
    expect(() => charge(route)).toThrow(/daily_submission/);
    expect(() => chat("msg").submit(async () => true)).toThrow(/daily_submission/);
  });
  it("rechecks policy after waiting for the SQLite writer", () => {
    const { cfg, ledger, chat } = setup();
    const gate = chat("pending");
    const db = ledger();
    const reserve = db.reserveProviderSubmission.bind(db);
    vi.spyOn(db, "reserveProviderSubmission").mockImplementationOnce(request => {
      updateEmaBudgetConfig(cfg.configPath, { modelCallsEnabled: false });
      return reserve(request);
    });
    const send = vi.fn(async () => true);
    expect(() => gate.submit(send)).toThrow(/policy_changed/);
    expect(send).not.toHaveBeenCalled();
    expect(db.listRecentEntries()).toEqual([]);
  });
  it("shares the last slot between image, foreground and S5, without resetting monthly at Shanghai midnight", () => {
    let now = Date.parse("2026-03-30T23:59:59+08:00");
    const db = new EmaBudgetLedger(":memory:", { now: () => now });
    const policy = { maxModelSubmissionsPerDay: 1, maxModelSubmissionsPerMonth: 2 };
    const base = { policy, provider: "penguin-go", model: "gemini-3.8-flash", maxCostMicros: 1000, summary: "fixture", world: "web" };
    try {
      expect(db.reserveAutonomousText({ ...base, attemptKey: "auto" }).allow).toBe(true);
      const image = { ...base, track: "image_gen" as const, category: "image_gen_place" as const, attemptKey: "image" };
      expect(db.reserveProviderSubmission(image).reason).toBe("model_daily_submission_cap");
      now += 2000;
      expect(db.reserveProviderSubmission(image).allow).toBe(true);
      expect(db.getSummary(policy).submissions).toEqual({ today: 1, month: 2, todayRemaining: 0, monthRemaining: 0 });
      now += 86400000;
      expect(db.getSummary(policy).submissions.month).toBe(0);
    } finally { db.close(); }
  });
});

describe("S5 closure regressions: cross-persona attribution, image route/price guard, and dream route", () => {
  it("prevents omitting personaId from bypassing persona submission caps and audits multi-persona + system ledgers independently", async () => {
    const { cfg, ledger, chat } = setup();
    const { personasDir } = cfg;
    updateEmaBudgetConfig(cfg.configPath, { maxModelSubmissionsPerDay: 1 });
    let runnerCalls = 0;
    setWorldAssetImageGenRunnerForTests(async (input) => {
      runnerCalls += 1;
      return {
        pngBytes: TINY_PNG,
        provider: input.provider || "penguin-go",
        model: input.model || "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    // Exhaust subject daily submission cap via chat
    await chat("chat-1").submit(async () => "ok");

    // Omitting personaId when single default persona (subject) exists MUST resolve to subject and be denied
    const omittedAsset = await generateAndRegisterWorldAsset({
      kind: "object",
      entityId: "obj-escape",
      title: "尝试绕过台灯",
      personasDir,
      globalCfg: cfg,
    });
    expect(omittedAsset.generated).toBe(false);
    expect(omittedAsset.skippedReason).toBe("model_daily_submission_cap");
    expect(omittedAsset.budgetAttribution).toMatchObject({ scope: "persona", personaId: "subject" });

    const omittedOverworld = await generateOverworldBaseAsset({
      personasDir,
      globalCfg: cfg,
    });
    expect(omittedOverworld.generated).toBe(false);
    expect(omittedOverworld.skippedReason).toBe("model_daily_submission_cap");
    expect(runnerCalls).toBe(0);
    expect(existsSync(join(cfg.world.dataDir, "image-gen-budget.sqlite"))).toBe(false);

    // Add second persona "bob": omitting personaId without defaultPersona MUST fail closed (ambiguous)
    mkdirSync(join(personasDir, "bob"), { recursive: true });
    await expect(
      generateAndRegisterWorldAsset({
        kind: "object",
        entityId: "obj-ambiguous",
        title: "无归属物品",
        personasDir,
        globalCfg: cfg,
      }),
    ).rejects.toThrow(/BUDGET_PERSONA_AMBIGUOUS_FAIL_CLOSED/);
    expect(runnerCalls).toBe(0);

    // Concurrent calls for subject (exhausted) and bob (fresh) stay strictly isolated in each budget.sqlite
    const [resSubject, resBob] = await Promise.all([
      generateAndRegisterWorldAsset({
        kind: "object",
        entityId: "obj-subj",
        title: "subject物品",
        personaId: "subject",
        personasDir,
        globalCfg: cfg,
      }),
      generateAndRegisterWorldAsset({
        kind: "object",
        entityId: "obj-bob",
        title: "bob物品",
        personaId: "bob",
        personasDir,
        globalCfg: cfg,
      }),
    ]);
    expect(resSubject.generated).toBe(false);
    expect(resSubject.skippedReason).toBe("model_daily_submission_cap");
    expect(resBob.generated).toBe(true);
    expect(resBob.budgetAttribution).toMatchObject({ scope: "persona", personaId: "bob" });
    expect(runnerCalls).toBe(1);

    const bobLedger = getOrCreateBudgetLedgerForPersona("bob", personasDir)!;
    expect(ledger().getSummary().imageGen.countToday).toBe(0);
    expect(bobLedger.getSummary().imageGen.countToday).toBe(1);
    expect(bobLedger.listRecentEntries()[0]?.summary).toContain("persona:bob");

    const audit = getBudgetAuditSummary({ globalCfg: cfg });
    expect(audit.systemImageGen).toBeNull();
    expect(audit.personas.subject.submissions.today).toBe(1);
    expect(audit.personas.bob.submissions.today).toBe(1);
    expect(audit.totals.submissionsToday).toBe(2);
    expect(audit.totals.imageGenCountToday).toBe(1);
  });

  it("uses system image-gen-budget.sqlite only when no personas exist and audits it separately", async () => {
    const root = mkdtempSync(join(tmpdir(), "ema-sys-img-"));
    roots.push(root);
    const cfg = ensureEmaGlobalConfig({ dataRoot: root });
    updateEmaBudgetConfig(cfg.configPath, { maxModelSubmissionsPerDay: 1 });
    let runnerCalls = 0;
    setWorldAssetImageGenRunnerForTests(async (input) => {
      runnerCalls += 1;
      return {
        pngBytes: TINY_PNG,
        provider: input.provider || "penguin-go",
        model: input.model || "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    const first = await generateOverworldBaseAsset({ personasDir: cfg.personasDir, globalCfg: cfg });
    expect(first.generated).toBe(true);
    expect(first.budgetAttribution?.scope).toBe("system");

    const second = await generateAndRegisterWorldAsset({
      kind: "place",
      entityId: "sys-place",
      title: "系统广场",
      personasDir: cfg.personasDir,
      globalCfg: cfg,
    });
    expect(second.generated).toBe(false);
    expect(second.skippedReason).toBe("model_daily_submission_cap");
    expect(runnerCalls).toBe(1);

    const audit = getBudgetAuditSummary({ globalCfg: cfg });
    expect(Object.keys(audit.personas)).toEqual([]);
    expect(audit.systemImageGen?.submissions.today).toBe(1);
    expect(audit.systemImageGen?.imageGen.countToday).toBe(1);
    expect(audit.totals.imageGenCountToday).toBe(1);
  });

  it("fails closed on missing/unknown image route or unit cost, reserves conservatively, and settles real overrun/mismatch costs", async () => {
    const { cfg, ledger } = setup();
    const { personasDir } = cfg;
    const seenRunnerInputs: ImageGenRunInput[] = [];
    let nextResult: {
      provider: string;
      model: string;
      costUsd?: number;
    } = {
      provider: "penguin-go",
      model: "gemini-nano-banana-2.1",
      costUsd: 0.02,
    };
    setWorldAssetImageGenRunnerForTests(async (input) => {
      seenRunnerInputs.push(input);
      return {
        pngBytes: TINY_PNG,
        provider: nextResult.provider,
        model: nextResult.model,
        ...(nextResult.costUsd !== undefined ? { costUsd: nextResult.costUsd } : {}),
      };
    });

    // 1. Unknown provider/model/zero unit cost must fail closed before calling runner
    updateEmaBudgetConfig(cfg.configPath, { imageGenProvider: "unknown-img-provider" });
    await expect(
      generateAndRegisterWorldAsset({
        kind: "object",
        entityId: "bad-prov",
        title: "未知渠道",
        personaId: "subject",
        personasDir,
        globalCfg: cfg,
      }),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);

    updateEmaBudgetConfig(cfg.configPath, {
      imageGenProvider: "penguin-go",
      imageGenModel: "unknown-image-model",
    });
    await expect(
      generateAndRegisterWorldAsset({
        kind: "object",
        entityId: "bad-model",
        title: "未知模型",
        personaId: "subject",
        personasDir,
        globalCfg: cfg,
      }),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);

    updateEmaBudgetConfig(cfg.configPath, {
      imageGenModel: "gemini-nano-banana-2.1",
      imageGenUnitCostUsd: 0,
    });
    await expect(
      generateAndRegisterWorldAsset({
        kind: "object",
        entityId: "bad-cost",
        title: "零单价",
        personaId: "subject",
        personasDir,
        globalCfg: cfg,
      }),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);
    expect(seenRunnerInputs).toHaveLength(0);

    // 2. Under-priced config (0.005 for gemini-nano-banana-2.1 whose real cost is 0.02) reserves at conservative 0.02
    updateEmaBudgetConfig(cfg.configPath, {
      imageGenUnitCostUsd: 0.005,
      imageGenDailyCapUsd: 0.015,
    });
    const underCap = await generateAndRegisterWorldAsset({
      kind: "object",
      entityId: "under-priced",
      title: "保守上限拦截",
      personaId: "subject",
      personasDir,
      globalCfg: cfg,
    });
    expect(underCap.generated).toBe(false);
    expect(underCap.skippedReason).toContain("image_gen_daily_cap_reached");
    expect(seenRunnerInputs).toHaveLength(0);

    // 3. Overrun actual costUsd (> reserved 0.02) settles the real cost without clamping down
    updateEmaBudgetConfig(cfg.configPath, {
      imageGenUnitCostUsd: 0.02,
      imageGenDailyCapUsd: 1.0,
    });
    nextResult = { provider: "penguin-go", model: "gemini-nano-banana-2.1", costUsd: 0.055 };
    const overrun = await generateAndRegisterWorldAsset({
      kind: "object",
      entityId: "overrun-cost",
      title: "超额实际费用",
      personaId: "subject",
      personasDir,
      globalCfg: cfg,
    });
    expect(overrun.generated).toBe(true);
    expect(overrun.costUsd).toBeCloseTo(0.055, 6);
    expect(seenRunnerInputs[0]).toMatchObject({
      provider: "penguin-go",
      model: "gemini-nano-banana-2.1",
    });
    expect(ledger().getSummary().imageGen.todayUsd).toBeCloseTo(0.055, 6);

    // 4. Model mismatch without returned costUsd settles at actual model price (gemini-nano-banana-pro = 0.04), never silently underestimated as 0.02
    nextResult = { provider: "google", model: "gemini-nano-banana-pro" };
    const mismatch = await generateAndRegisterWorldAsset({
      kind: "object",
      entityId: "mismatch-model",
      title: "模型不一致升级计费",
      personaId: "subject",
      personasDir,
      globalCfg: cfg,
    });
    expect(mismatch.generated).toBe(true);
    expect(mismatch.provider).toBe("google");
    expect(mismatch.model).toBe("gemini-nano-banana-pro");
    expect(mismatch.costUsd).toBeCloseTo(0.04, 6);
    expect(ledger().getSummary().imageGen.todayUsd).toBeCloseTo(0.095, 6);
  });

  it("enforces explicit route/dreamStage and pre-network fail-closed budget checks across PenguinServerLLMClient, D0, D1, and BlindReaderForgettingTeacher", async () => {
    const { cfg, ledger } = setup();
    const { personasDir } = cfg;
    const gate = createDreamSubmissionGate("subject", cfg, personasDir);
    const gateCalls: Array<{
      provider?: string;
      modelId?: string;
      promptLength: number;
      dreamStage?: "dream_d0" | "dream_d1";
    }> = [];
    const fetchSpy = vi.fn(async () => {
      throw new Error("unexpected network fetch");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const budgetedClient = new PenguinServerLLMClient({
      baseUrl: "http://127.0.0.1:19999",
      beforeCompletion: (call) => {
        gateCalls.push(call);
        gate(call);
      },
    });

    // 1. Direct complete / completeInFork without provider/modelId fails closed BEFORE any fetch
    await expect(budgetedClient.complete("hello", { agentId: "a" })).rejects.toThrow(
      /BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/,
    );
    await expect(
      budgetedClient.completeInFork("sess-1", "hello", {
        agentId: "a",
        forkPosition: { fileIndex: 1, ordinal: 1 },
      }),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);
    await expect(
      budgetedClient.complete("hello", {
        agentId: "a",
        provider: "penguin-go",
        modelId: "unknown-dream-model",
        dreamStage: "dream_d0",
      }),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. MicroDreamEngine without model/d0Model fails closed before D0, D1, and BlindReader calls
    const workRoot = mkdtempSync(join(tmpdir(), "ema-dream-route-"));
    roots.push(workRoot);
    const statePath = join(workRoot, "cognitive-state.json");
    const archiveDbPath = join(workRoot, "cold-archive.sqlite");
    const telemetryPath = join(workRoot, "dream-telemetry.jsonl");
    const tracePath = join(workRoot, "sess-d0_001.jsonl");
    writeFileSync(
      tracePath,
      [
        JSON.stringify({
          type: "model_msg",
          timestamp: "2026-12-16T01:00:00Z",
          payload: { type: "text", role: "user", text: "<Input><Channel>web</Channel><Name>主人</Name><Message>测试</Message></Input>" },
        }),
        JSON.stringify({
          type: "model_msg",
          timestamp: "2026-12-16T01:00:01Z",
          payload: { type: "text", role: "assistant", text: "<OS>记下</OS><Action>好的</Action>" },
        }),
      ].join("\n") + "\n",
      "utf8",
    );
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "subject",
      companionName: "小鱼",
      protagonistName: "主人",
    });

    budgetedClient.resolveRouteSession = async (_a, sid) => ({
      sessionId: sid,
      agentId: "subject",
      projectId: "default_project",
      status: "idle",
      tracePath,
    });

    const unconfiguredEngine = new EmaMicroDreamEngine(
      {
        targetCharacter: "小鱼",
        companionAgentId: "subject",
        archiveDbPath,
        statePath,
        telemetryPath,
        d0ExecutionMode: "incremental",
        syncAgentOnDisk: false,
      },
      { client: budgetedClient },
    );
    await expect(
      unconfiguredEngine.runMicroDreamD0(state, { routeSessionId: "sess-d0" }),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);
    await expect(
      unconfiguredEngine.runCompressionDreamD1(state, { force: true }),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);

    const unconfiguredTeacher = new BlindReaderForgettingTeacher({
      client: budgetedClient,
      evaluatorAgentId: "ema_d0_summarizer",
    });
    const archiveItem = {
      turnId: "t1",
      sceneId: "sc-1",
      turnIndexInScene: 1,
      inputText: "我喜欢红茶",
      committedOS: "记下红茶",
      gtActionText: "记住了",
    };
    appendColdArchiveRecord(archiveDbPath, {
      archiveId: "archive://L0/sc-1",
      sceneId: "sc-1",
      title: "红茶闲聊",
      setting: "客厅",
      items: [archiveItem],
    });
    await expect(
      unconfiguredTeacher.evaluateForgetting({
        candidateIndexMarkdown: "idx",
        sampledTrajectories: [
          {
            archiveId: "archive://L0/sc-1",
            sceneId: "sc-1",
            title: "红茶闲聊",
            setting: "客厅",
            archivedAt: "2026-12-16T01:00:00Z",
            items: [archiveItem],
          },
        ],
        targetCharacter: "小鱼",
      }),
    ).rejects.toThrow(/BUDGET_PRICE_UNKNOWN_FAIL_CLOSED/);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 3. Explicit D0 + D1 + BlindReaderForgettingTeacher calls pass provider, modelId, and dreamStage to beforeCompletion
    gateCalls.length = 0;
    const configuredClient = new PenguinServerLLMClient({
      baseUrl: "http://127.0.0.1:19999",
      beforeCompletion: (call) => {
        gateCalls.push(call);
        gate(call);
      },
    });
    configuredClient.resolveRouteSession = budgetedClient.resolveRouteSession;
    const completeOnceSpy = vi
      .spyOn(configuredClient as unknown as { completeOnce: (p: string, o: Record<string, unknown>, prechecked?: boolean) => Promise<unknown> }, "completeOnce")
      .mockImplementation(async (prompt: string, opts: Record<string, unknown>, prechecked = false) => {
        // Call real precheckCompletionBudget via private method to verify actual gate path
        (configuredClient as unknown as { precheckCompletionBudget: (p: string, o: Record<string, unknown>, b: boolean) => void })
          .precheckCompletionBudget(prompt, opts, prechecked);
        if (prompt.includes("EMA 后台微做梦 D_0")) {
          return {
            text: JSON.stringify({
              title: "红茶偏好",
              summary: "主人说喜欢红茶。",
              innerOSArc: "温柔记住",
              keyFacts: ["喜欢红茶"],
            }),
            thinking: "",
            sessionId: "d0-s",
            provider: opts.provider,
            modelId: opts.modelId,
            metrics: emptyMetrics(),
          };
        }
        if (prompt.startsWith("[EMA_D1_COMPRESS]")) {
          return {
            text: JSON.stringify({
              l1MemoryIndex: [
                {
                  epochId: "L1_01",
                  title: "日常",
                  timeSpan: "今天",
                  sourceSceneIds: ["sc-a", "sc-b"],
                  summary: "主人喜欢红茶与散步。",
                  emotionalEvolutionArc: "亲近",
                  consolidatedKeyFacts: ["喜欢红茶"],
                },
              ],
              activeL0: [],
            }),
            thinking: "",
            sessionId: "d1-c",
            provider: opts.provider,
            modelId: opts.modelId,
            metrics: emptyMetrics(),
          };
        }
        if (prompt.startsWith("[EMA_FACT_TEACHER_PROBES]")) {
          const m = prompt.match(/### Scene ([^\s(]+)/);
          const sid = m ? m[1] : "sc-1";
          return {
            text: JSON.stringify({ probes: [{ sceneId: sid, probeQuestion: "主人喜欢喝什么？" }] }),
            thinking: "",
            sessionId: "d1-p",
            metrics: emptyMetrics(),
          };
        }
        if (prompt.startsWith("[EMA_BLIND_READER_RECALL]")) {
          const m = prompt.match(/\[([^\]]+)\]\s+主人喜欢喝什么/);
          const sid = m ? m[1] : "sc-1";
          return {
            text: JSON.stringify({ answers: [{ sceneId: sid, recall: "红茶" }] }),
            thinking: "",
            sessionId: "d1-b",
            metrics: emptyMetrics(),
          };
        }
        if (prompt.startsWith("[EMA_FACT_TEACHER_JUDGE]")) {
          const m = prompt.match(/sceneId=([^\s\n]+)/);
          const sid = m ? m[1] : "sc-1";
          return {
            text: JSON.stringify({
              verdicts: [{ sceneId: sid, forgotten: false, score: 95, missingFact: "", reason: "保留完整" }],
            }),
            thinking: "",
            sessionId: "d1-j",
            metrics: emptyMetrics(),
          };
        }
        throw new Error(`Unexpected prompt: ${prompt.slice(0, 60)}`);
      });

    const configuredEngine = new EmaMicroDreamEngine(
      {
        targetCharacter: "小鱼",
        companionAgentId: "subject",
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        d0ExecutionMode: "incremental",
        syncAgentOnDisk: false,
        model: { provider: "penguin-go", modelId: "gemini-3.8-flash", thinkingLevel: "low" },
        d0ModelResolver: () => ({ provider: "penguin-go", modelId: "deepseek-flash", thinkingLevel: "low" }),
        maxIndexBytes: 900,
        targetIndexBytes: 700,
        d1SampleCount: 1,
        d1MaxAttempts: 1,
      },
      { client: configuredClient },
    );

    const d0Res = await configuredEngine.runMicroDreamD0(state, { routeSessionId: "sess-d0" });
    expect(d0Res.status).toBe("committed");

    // Seed two L0 scenes > maxIndexBytes to trigger D1 compression + 3 BlindReader teacher passes
    state.memoryIndex = [
      {
        sceneId: "sc-a",
        order: 1,
        chapter: 1,
        title: "场景A",
        setting: "客厅",
        summary: "A".repeat(400),
        innerOSArc: "开心",
        keyFacts: ["喜欢红茶"],
        archiveRef: "archive://L0/sc-1",
      },
      {
        sceneId: "sc-b",
        order: 2,
        chapter: 1,
        title: "场景B",
        setting: "海边",
        summary: "B".repeat(400),
        innerOSArc: "放松",
        keyFacts: ["喜欢散步"],
        archiveRef: "archive://L0/sc-1",
      },
    ];
    const d1Res = await configuredEngine.runCompressionDreamD1(state, { force: true });
    expect(d1Res.rejectReason).toBeUndefined();
    expect(d1Res.accepted).toBe(true);
    expect(completeOnceSpy).toHaveBeenCalledTimes(5);

    // 1 D0 (deepseek-flash, dream_d0) + 1 D1 compress + 3 BlindReader passes (gemini-3.8-flash, dream_d1)
    expect(gateCalls.map((c) => ({ provider: c.provider, modelId: c.modelId, dreamStage: c.dreamStage }))).toEqual([
      { provider: "penguin-go", modelId: "deepseek-flash", dreamStage: "dream_d0" },
      { provider: "penguin-go", modelId: "gemini-3.8-flash", dreamStage: "dream_d1" },
      { provider: "penguin-go", modelId: "gemini-3.8-flash", dreamStage: "dream_d1" },
      { provider: "penguin-go", modelId: "gemini-3.8-flash", dreamStage: "dream_d1" },
      { provider: "penguin-go", modelId: "gemini-3.8-flash", dreamStage: "dream_d1" },
    ]);
    expect(ledger().getSummary().submissions.today).toBe(5);
    expect(ledger().listRecentEntries().map((e) => e.category).sort()).toEqual([
      "dream_d0",
      "dream_d1",
      "dream_d1",
      "dream_d1",
      "dream_d1",
    ]);

    // 4. completeInFork fallback on missing fork position charges ONCE (not twice)
    gateCalls.length = 0;
    const forkFallbackClient = new PenguinServerLLMClient({
      baseUrl: "http://127.0.0.1:19999",
      beforeCompletion: (call) => {
        gateCalls.push(call);
        gate(call);
      },
    });
    forkFallbackClient.findLatestForkPosition = async () => null;
    vi.spyOn(forkFallbackClient as unknown as { completeOnce: (p: string, o: Record<string, unknown>, prechecked?: boolean) => Promise<unknown> }, "completeOnce")
      .mockImplementation(async (prompt: string, opts: Record<string, unknown>, prechecked = false) => {
        (forkFallbackClient as unknown as { precheckCompletionBudget: (p: string, o: Record<string, unknown>, b: boolean) => void })
          .precheckCompletionBudget(prompt, opts, prechecked);
        return {
          text: "ok",
          thinking: "",
          sessionId: "fallback-s",
          metrics: emptyMetrics(),
        };
      });
    const forkRes = await forkFallbackClient.completeInFork("missing-sess", "prompt", {
      provider: "penguin-go",
      modelId: "gemini-3.8-flash",
      dreamStage: "dream_d0",
    });
    expect(forkRes.usedFork).toBe(false);
    expect(gateCalls).toHaveLength(1);
    expect(gateCalls[0]).toMatchObject({
      provider: "penguin-go",
      modelId: "gemini-3.8-flash",
      dreamStage: "dream_d0",
    });

    // 5. Server silent model mismatch on POST /sessions deletes session and fails closed before POST /tasks
    const mismatchRequests: Array<{ method: string; url: string }> = [];
    const mismatchFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const method = init?.method || "GET";
      mismatchRequests.push({ method, url: String(url) });
      if (method === "POST" && String(url).endsWith("/sessions")) {
        return new Response(
          JSON.stringify({
            session: { sessionId: "sess-mismatch", provider: "google", modelId: "gemini-3.1-pro-preview" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${method} ${String(url)}`);
    });
    vi.stubGlobal("fetch", mismatchFetch);
    const mismatchClient = new PenguinServerLLMClient({
      baseUrl: "http://127.0.0.1:19999",
      beforeCompletion: (call) => gate(call),
    });
    await expect(
      mismatchClient.complete("hello", {
        provider: "penguin-go",
        modelId: "gemini-3.8-flash",
        dreamStage: "dream_d0",
      }),
    ).rejects.toThrow(/BUDGET_MODEL_MISMATCH_FAIL_CLOSED/);
    expect(mismatchRequests.some((r) => r.method === "DELETE")).toBe(true);
    expect(mismatchRequests.some((r) => r.url.includes("/tasks"))).toBe(false);

    // 6. createCompanionMicroDreamCoordinator binds createDreamSubmissionGate on its client and enforces budget caps
    const coordCfg = ensureEmaGlobalConfig({ dataRoot: workRoot });
    mkdirSync(join(coordCfg.personasDir, "subject"), { recursive: true });
    writeFileSync(
      join(coordCfg.personasDir, "subject", "persona.toml"),
      "[persona]\nname = \"subject\"\ndisplay_name = \"小鱼\"\n",
      "utf8",
    );
    updateEmaBudgetConfig(coordCfg.configPath, { maxModelSubmissionsPerDay: 0 });
    const coordinator = createCompanionMicroDreamCoordinator({
      personaId: "subject",
      personasDir: coordCfg.personasDir,
      globalCfg: coordCfg,
    });
    expect(coordinator.engine.client.hasCompletionBudget).toBe(true);
    await expect(
      coordinator.engine.client.complete("hello", {
        provider: "penguin-go",
        modelId: "gemini-3.8-flash",
        dreamStage: "dream_d0",
      }),
    ).rejects.toThrow(/model_daily_submission_cap/);
    coordinator.dispose();
  });

  it("attributes omitted personaId to configured world.qqbot.defaultPersona when multiple personas exist", async () => {
    const { cfg, ledger } = setup();
    const { personasDir } = cfg;
    mkdirSync(join(personasDir, "bob"), { recursive: true });
    // Configure world.qqbot.default_persona = "subject" in global.toml
    const prevToml = (await import("node:fs")).readFileSync(cfg.configPath, "utf8");
    writeFileSync(
      cfg.configPath,
      prevToml.replace(
        "[world.qqbot]",
        "[world.qqbot]\ndefault_persona = \"subject\"",
      ),
      "utf8",
    );
    updateEmaBudgetConfig(cfg.configPath, { maxModelSubmissionsPerDay: 1 });
    let runnerCalls = 0;
    setWorldAssetImageGenRunnerForTests(async (input) => {
      runnerCalls += 1;
      return {
        pngBytes: TINY_PNG,
        provider: input.provider || "penguin-go",
        model: input.model || "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    const first = await generateAndRegisterWorldAsset({
      kind: "object",
      entityId: "default-p-1",
      title: "主角色归属物品",
      personasDir,
      globalCfg: cfg,
    });
    expect(first.generated).toBe(true);
    expect(first.budgetAttribution).toMatchObject({ scope: "persona", personaId: "subject" });

    const second = await generateOverworldBaseAsset({
      personasDir,
      globalCfg: cfg,
    });
    expect(second.generated).toBe(false);
    expect(second.skippedReason).toBe("model_daily_submission_cap");
    expect(runnerCalls).toBe(1);
    expect(ledger().getSummary().submissions.today).toBe(1);
    expect(getOrCreateBudgetLedgerForPersona("bob", personasDir)!.getSummary().submissions.today).toBe(0);
  });
});

