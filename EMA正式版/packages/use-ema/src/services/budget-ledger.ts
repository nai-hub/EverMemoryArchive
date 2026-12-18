import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  EmaBudgetLedger, loadEmaGlobalConfig, validateBudgetPolicyConfig, type EmaGlobalConfig,
  KNOWN_MODEL_PRICING,
  authorizeBudgetSpend,
  computeActualTokenCostUsd,
  type BudgetAuthorizationDecision,
  type DualTrackBudgetSummary,
  type EmaBudgetCategory,
  type EmaBudgetPolicyConfig,
  type EmaBudgetTrack,
  type ModelPricingEstimate,
} from "@prism-shadow/EverMemoryArchive";
import { asRecord, assertSafeId, warnNonFatal } from "../shared.js";
import { getPersonaModelConfig, needsPenguinModel, MODEL_RESELECT_MESSAGE } from "./persona-store.js";

const budgetLedgersByPath = new Map<string, EmaBudgetLedger>();
const syncedDreamTelemetryOffsetByPath = new Map<string, number>();

export function getOrCreateBudgetLedgerForPersona(
  personaId: string,
  personasDir: string,
): EmaBudgetLedger | null {
  const safeId = assertSafeId(personaId, "persona id");
  const personaDir = path.join(personasDir, safeId);
  if (!fs.existsSync(personaDir)) return null;
  const dbPath = path.resolve(path.join(personaDir, "budget.sqlite"));
  let ledger = budgetLedgersByPath.get(dbPath);
  if (!ledger) {
    ledger = new EmaBudgetLedger(dbPath);
    budgetLedgersByPath.set(dbPath, ledger);
  }
  return ledger;
}

export function getOrCreateSystemImageBudgetLedger(globalCfg: EmaGlobalConfig): EmaBudgetLedger {
  const dbPath = path.resolve(path.join(globalCfg.world.dataDir, "image-gen-budget.sqlite"));
  let ledger = budgetLedgersByPath.get(dbPath);
  if (!ledger) {
    ledger = new EmaBudgetLedger(dbPath);
    budgetLedgersByPath.set(dbPath, ledger);
  }
  return ledger;
}

export function listPersonaBudgetIds(personasDir: string): string[] {
  if (!fs.existsSync(personasDir)) return [];
  const entries = fs.readdirSync(personasDir, { withFileTypes: true });
  const ids: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      ids.push(assertSafeId(entry.name, "persona id"));
    } catch {
      // ignore invalid directory names
    }
  }
  return ids.sort();
}

export interface CrossPersonaBudgetAuditSummary {
  personas: Record<string, DualTrackBudgetSummary>;
  systemImageGen: DualTrackBudgetSummary | null;
  totals: {
    submissionsToday: number;
    submissionsMonth: number;
    essentialTodayUsd: number;
    essentialMonthUsd: number;
    leisureTodayUsd: number;
    leisureMonthUsd: number;
    imageGenTodayUsd: number;
    imageGenMonthUsd: number;
    imageGenCountToday: number;
  };
}

export function getBudgetAuditSummary(input: {
  globalCfg: EmaGlobalConfig;
  personasDir?: string;
  personaIds?: ReadonlyArray<string>;
  nowMs?: number;
}): CrossPersonaBudgetAuditSummary {
  const personasDir = input.personasDir ?? input.globalCfg.personasDir;
  const latestCfg = (() => {
    try {
      return loadEmaGlobalConfig(input.globalCfg.configPath);
    } catch {
      return input.globalCfg;
    }
  })();
  const policy = validateBudgetPolicyConfig(latestCfg.budget);
  const targetIds = input.personaIds
    ? [...new Set(input.personaIds.map((id) => assertSafeId(id, "persona id")))]
    : listPersonaBudgetIds(personasDir);

  const personas: Record<string, DualTrackBudgetSummary> = {};
  const totals = {
    submissionsToday: 0,
    submissionsMonth: 0,
    essentialTodayUsd: 0,
    essentialMonthUsd: 0,
    leisureTodayUsd: 0,
    leisureMonthUsd: 0,
    imageGenTodayUsd: 0,
    imageGenMonthUsd: 0,
    imageGenCountToday: 0,
  };

  const addSummary = (s: DualTrackBudgetSummary) => {
    totals.submissionsToday += s.submissions.today;
    totals.submissionsMonth += s.submissions.month;
    totals.essentialTodayUsd = Number((totals.essentialTodayUsd + s.essential.todayUsd).toFixed(6));
    totals.essentialMonthUsd = Number((totals.essentialMonthUsd + s.essential.monthUsd).toFixed(6));
    totals.leisureTodayUsd = Number((totals.leisureTodayUsd + s.leisure.todayUsd).toFixed(6));
    totals.leisureMonthUsd = Number((totals.leisureMonthUsd + s.leisure.monthUsd).toFixed(6));
    totals.imageGenTodayUsd = Number((totals.imageGenTodayUsd + s.imageGen.todayUsd).toFixed(6));
    totals.imageGenMonthUsd = Number((totals.imageGenMonthUsd + s.imageGen.monthUsd).toFixed(6));
    totals.imageGenCountToday += s.imageGen.countToday;
  };

  for (const pid of targetIds) {
    const ledger = getOrCreateBudgetLedgerForPersona(pid, personasDir);
    if (!ledger) continue;
    const summary = ledger.getSummary(policy, input.nowMs);
    personas[pid] = summary;
    addSummary(summary);
  }

  const sysPath = path.resolve(path.join(latestCfg.world.dataDir, "image-gen-budget.sqlite"));
  let systemImageGen: DualTrackBudgetSummary | null = null;
  if (budgetLedgersByPath.has(sysPath) || fs.existsSync(sysPath)) {
    const sysLedger = getOrCreateSystemImageBudgetLedger(latestCfg);
    systemImageGen = sysLedger.getSummary(policy, input.nowMs);
    addSummary(systemImageGen);
  }

  return { personas, systemImageGen, totals };
}

export function closeAllBudgetLedgers(): void {
  for (const ledger of budgetLedgersByPath.values()) {
    try {
      ledger.close();
    } catch (err) {
      warnNonFatal("budget-ledger:close", err);
    }
  }
  budgetLedgersByPath.clear();
  syncedDreamTelemetryOffsetByPath.clear();
}

export function syncDreamTelemetryIntoBudgetLedger(
  personaId: string,
  personasDir: string,
  ledger: EmaBudgetLedger,
): void {
  try {
    const safeId = assertSafeId(personaId, "persona id");
    const telemetryPath = path.join(personasDir, safeId, "dream-telemetry.jsonl");
    if (!fs.existsSync(telemetryPath)) return;
    const stat = fs.statSync(telemetryPath);
    const prevOffset = syncedDreamTelemetryOffsetByPath.get(telemetryPath) ?? 0;
    if (stat.size <= prevOffset) return;

    const raw = fs.readFileSync(telemetryPath, "utf8");
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const existingKeys = new Set(
      ledger
        .listRecentEntries(200)
        .filter((e) => e.category === "dream_d0" || e.category === "dream_d1")
        .map((e) => `${e.category}:${e.createdAtMs}`),
    );
    for (const line of lines.slice(-100)) {
      try {
        const rec = asRecord(JSON.parse(line));
        if (rec.budgetReserved === true) continue; // already charged before the transport POST
        const metrics = asRecord(rec.metrics);
        const ts =
          typeof rec.timestamp === "string"
            ? Date.parse(rec.timestamp)
            : typeof rec.atMs === "number"
              ? rec.atMs
              : Date.now();
        if (!Number.isFinite(ts)) continue;
        const kindRaw = String(rec.kind || rec.phase || rec.stage || "").toLowerCase();
        const category: EmaBudgetCategory = kindRaw.includes("d1") ? "dream_d1" : "dream_d0";
        const key = `${category}:${Math.floor(ts)}`;
        if (existingKeys.has(key)) continue;

        const promptTokens = Number(rec.promptTokens || metrics.promptTokens || 0);
        const cachedTokens = Number(rec.cachedTokens || metrics.cachedTokens || 0);
        const responseTokens = Number(rec.responseTokens || metrics.responseTokens || 0);
        const recCost = typeof rec.costUsd === "number" ? rec.costUsd : 0;
        const metricCost = typeof metrics.costUsd === "number" ? metrics.costUsd : 0;
        const costUsd =
          recCost > 0
            ? recCost
            : metricCost > 0
              ? metricCost
              : computeActualTokenCostUsd({
                  modelId: String(rec.modelId || rec.model || "deepseek-flash"),
                  promptTokens: promptTokens === 0 && cachedTokens === 0 ? 1200 : promptTokens,
                  cachedTokens,
                  responseTokens: responseTokens || 240,
                });

        ledger.recordSpend({
          track: "essential",
          category,
          createdAtMs: Math.floor(ts),
          provider: rec.provider ? String(rec.provider) : null,
          model: rec.modelId || rec.model ? String(rec.modelId || rec.model) : null,
          promptTokens,
          responseTokens,
          costUsd,
          summary: category === "dream_d1" ? "后台长期记忆压缩 (D1)" : "后台短期记忆归档 (D0)",
          trigger: "background_dream",
        });
        existingKeys.add(key);
      } catch (err) {
        warnNonFatal("budget-ledger:telemetry-line", err);
      }
    }
    syncedDreamTelemetryOffsetByPath.set(telemetryPath, stat.size);
  } catch (err) {
    warnNonFatal("budget-ledger:telemetry-sync", err);
  }
}

export function recordSessionBudgetSpend(input: {
  personaId: string;
  personasDir: string;
  track: EmaBudgetTrack;
  category: EmaBudgetCategory;
  world?: string;
  provider?: string;
  model?: string;
  metrics?: {
    promptTokens?: number;
    cachedTokens?: number;
    responseTokens?: number;
    costUsd?: number;
  };
  summary: string;
  trigger: "user_request" | "idle_wakeup" | "background_dream" | "manual_test";
}): void {
  try {
    const ledger = getOrCreateBudgetLedgerForPersona(input.personaId, input.personasDir);
    if (!ledger) return;
    const promptTokens = Number(input.metrics?.promptTokens || 0);
    const cachedTokens = Number(input.metrics?.cachedTokens || 0);
    const responseTokens = Number(input.metrics?.responseTokens || 0);
    const rawCost =
      typeof input.metrics?.costUsd === "number" && input.metrics.costUsd > 0
        ? input.metrics.costUsd
        : promptTokens > 0 || cachedTokens > 0 || responseTokens > 0
          ? computeActualTokenCostUsd({
              modelId: input.model,
              promptTokens,
              cachedTokens,
              responseTokens,
            })
          : computeActualTokenCostUsd({
              modelId: input.model,
              promptTokens: 1500,
              responseTokens: 180,
            });
    ledger.recordSpend({
      track: input.track,
      category: input.category,
      world: input.world ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      promptTokens,
      responseTokens,
      costUsd: rawCost,
      summary: input.summary,
      trigger: input.trigger,
    });
  } catch (err) {
    warnNonFatal("budget-ledger:record-spend", err);
  }
}

const SUPPLEMENTAL_KNOWN_MODEL_PRICING: Record<string, ModelPricingEstimate> = {
  "gemini-4-neon": {
    inputUsdPerMtok: 1.5,
    cacheReadUsdPerMtok: 0.15,
    outputUsdPerMtok: 8.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-4-carbon": {
    inputUsdPerMtok: 1.0,
    cacheReadUsdPerMtok: 0.1,
    outputUsdPerMtok: 5.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
};

export interface ResolvedTrackedModelPricing {
  priceKnown: boolean;
  modelId: string;
  pricing: ModelPricingEstimate | null;
}

export function resolveTrackedModelPricing(modelId?: string): ResolvedTrackedModelPricing {
  const clean = (modelId || "")
    .trim()
    .toLowerCase()
    .replace(/^(?:google|penguin-go)\//, "");
  if (!clean) {
    return { priceKnown: false, modelId: "", pricing: null };
  }
  const pricing = KNOWN_MODEL_PRICING[clean] ?? SUPPLEMENTAL_KNOWN_MODEL_PRICING[clean] ?? null;
  return {
    priceKnown: Boolean(pricing),
    modelId: clean,
    pricing,
  };
}

export interface TrackedProviderCallGateInput {
  personaId: string;
  personasDir: string;
  modelId?: string;
  provider?: string;
  track?: EmaBudgetTrack;
  category?: EmaBudgetCategory;
  estimatedPromptTokens?: number;
  estimatedCachedTokens?: number;
  estimatedResponseTokens?: number;
  priceKnown?: boolean;
  wrcComputable?: boolean;
  policy?: Partial<EmaBudgetPolicyConfig>;
  ledger?: EmaBudgetLedger;
  nowMs?: number;
}

export interface TrackedProviderCallGateResult {
  allowed: boolean;
  priceKnown: boolean;
  wrcComputable: boolean;
  reasonCode: string;
  estimatedCostUsd: number;
  modelId: string;
  authorization?: BudgetAuthorizationDecision;
}

/**
 * P1-4 pre-flight budget & pricing gate for tracked provider calls.
 * Fails closed whenever model pricing is unknown (`!priceKnown`) or controlled
 * budget / WRC cannot be computed (`!wrcComputable`).
 */
export function canAffordTrackedProviderCall(
  input: TrackedProviderCallGateInput,
): TrackedProviderCallGateResult {
  const resolved = resolveTrackedModelPricing(input.modelId);
  const providerKnown = input.provider === undefined || ["penguin-go", "google"].includes(input.provider);
  const priceKnown = input.priceKnown !== false && providerKnown && resolved.priceKnown;
  if (!priceKnown || !resolved.pricing) {
    return {
      allowed: false,
      priceKnown: false,
      wrcComputable: false,
      reasonCode: "BUDGET_PRICE_UNKNOWN_FAIL_CLOSED",
      estimatedCostUsd: 0,
      modelId: resolved.modelId || String(input.modelId || ""),
    };
  }

  const promptTokens = input.estimatedPromptTokens ?? 1500;
  const cachedTokens = input.estimatedCachedTokens ?? 0;
  const responseTokens = input.estimatedResponseTokens ?? 240;
  const tokensValid =
    Number.isFinite(promptTokens) &&
    promptTokens >= 0 &&
    Number.isFinite(cachedTokens) &&
    cachedTokens >= 0 &&
    Number.isFinite(responseTokens) &&
    responseTokens >= 0;

  if (input.wrcComputable === false || !tokensValid) {
    return {
      allowed: false,
      priceKnown: true,
      wrcComputable: false,
      reasonCode: "BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED",
      estimatedCostUsd: 0,
      modelId: resolved.modelId,
    };
  }

  const rawCost =
    (promptTokens / 1_000_000) * resolved.pricing.inputUsdPerMtok +
    (cachedTokens / 1_000_000) * resolved.pricing.cacheReadUsdPerMtok +
    (responseTokens / 1_000_000) * resolved.pricing.outputUsdPerMtok;
  const estimatedCostUsd = Number.isFinite(rawCost) && rawCost >= 0 ? Number(rawCost.toFixed(6)) : -1;
  if (estimatedCostUsd < 0) {
    return {
      allowed: false,
      priceKnown: true,
      wrcComputable: false,
      reasonCode: "BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED",
      estimatedCostUsd: 0,
      modelId: resolved.modelId,
    };
  }

  const ledger =
    input.ledger ?? getOrCreateBudgetLedgerForPersona(input.personaId, input.personasDir);
  if (!ledger) {
    return {
      allowed: false,
      priceKnown: true,
      wrcComputable: false,
      reasonCode: "BUDGET_LEDGER_UNAVAILABLE_FAIL_CLOSED",
      estimatedCostUsd: 0,
      modelId: resolved.modelId,
    };
  }

  const track: EmaBudgetTrack = input.track ?? "essential";
  const category: EmaBudgetCategory =
    input.category ?? (track === "leisure" ? "world_proactive" : "chat_reply");
  const authorization = authorizeBudgetSpend(
    {
      track,
      category,
      estimatedUsd: estimatedCostUsd,
      trigger: track === "leisure" ? "idle_wakeup" : "user_request",
      ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
    },
    input.policy,
    ledger,
  );

  return {
    allowed: authorization.allow,
    priceKnown: true,
    wrcComputable: true,
    reasonCode: authorization.allow ? authorization.reason : `BUDGET_GATE_DENIED:${authorization.reason}`,
    estimatedCostUsd,
    modelId: resolved.modelId,
    authorization,
  };
}

/** A capability of the exact transport function, never a setting supplied by a
 * request. The transport MUST enforce the pinned route and one billable attempt
 * (no fallback, retries or tool continuations), total input including hidden
 * context/cache, and total output including reasoning. A timeout, a prompt
 * estimate and deny-all are not such guarantees. Legacy runners have none. */
export interface AutonomousTextLimits {
  provider: string;
  modelId: string;
  maxAttempts: 1;
  maxInputTokens: number;
  maxOutputTokens: number;
}

// Also debit these ceilings against the kernel's independent task/day counters.
export const AUTONOMOUS_TEXT_DELTA = { textAttempts: 1, inputTokens: 8000, outputTokens: 1024 } as const;

function textLimits(run: unknown): readonly AutonomousTextLimits[] {
  if (typeof run !== "function" || !Object.hasOwn(run, "autonomousTextLimits")) return [];
  const limits = (run as { autonomousTextLimits?: readonly AutonomousTextLimits[] }).autonomousTextLimits;
  return Array.isArray(limits) ? limits : [];
}

export function assertBoundedTextRunner(run: unknown): void {
  if (!textLimits(run).length) throw new Error("BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED");
}

export function autonomousTextRoute(run: unknown, provider?: string, modelId?: string, host = false) {
  const routes = textLimits(run);
  // Only a host with a single, explicitly bound model can omit a selector.
  const pinned = routes.length === 1 ? routes[0] : undefined;
  if (host && provider === undefined && modelId === undefined && pinned) ({ provider, modelId } = pinned);
  const { pricing } = resolveTrackedModelPricing(modelId);
  if (!modelId || !provider || !pricing || !["penguin-go", "google"].includes(provider) ||
      ![pricing.inputUsdPerMtok, pricing.cacheReadUsdPerMtok, pricing.outputUsdPerMtok]
        .every(rate => Number.isFinite(rate) && rate >= 0) ||
      !pricing.inputUsdPerMtok || !pricing.outputUsdPerMtok) {
    throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
  }
  // WorkbenchHost.run does not accept a route selector, so a multiroute
  // host cannot commit to the priced route. Penguin takes an explicit selector.
  const matches = routes.filter(r => r.provider === provider && r.modelId === modelId);
  const limits = matches.length === 1 ? matches[0] : undefined;
  if ((host && !pinned) || !limits || limits.maxAttempts !== 1 || !Number.isSafeInteger(limits.maxInputTokens) ||
      !Number.isSafeInteger(limits.maxOutputTokens) || limits.maxInputTokens <= 0 ||
      limits.maxOutputTokens <= 0 || limits.maxInputTokens > AUTONOMOUS_TEXT_DELTA.inputTokens ||
      limits.maxOutputTokens > AUTONOMOUS_TEXT_DELTA.outputTokens) {
    throw new Error("BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED");
  }
  const { maxInputTokens, maxOutputTokens } = limits;
  const costMicros = (input: number, output: number) => Math.ceil(
    input * Math.max(pricing.inputUsdPerMtok, pricing.cacheReadUsdPerMtok) + output * pricing.outputUsdPerMtok,
  );
  return { provider, modelId, maxInputTokens, maxOutputTokens, costMicros };
}

export interface AutonomousTextResult {
  text: string;
  provider?: string;
  modelId?: string;
  // Only a transport-certified final bill may release money. In particular the
  // Penguin streaming metrics are estimates and can be absent, partial or zero.
  finalUsage?: { inputTokens: number; outputTokens: number; costUsd: number };
}

/** Read again at dispatch, not just at scheduler/session construction. A caller
 * may tighten the on-disk policy but never override its stop switch or limits. */
export function liveSubmissionPolicy(cfg: EmaGlobalConfig, personasDir: string): EmaBudgetPolicyConfig {
  if (path.resolve(personasDir) !== path.resolve(cfg.personasDir)) {
    throw new Error("BUDGET_LEDGER_MISMATCH_FAIL_CLOSED");
  }
  const fresh = loadEmaGlobalConfig(cfg.configPath);
  const policy = validateBudgetPolicyConfig(fresh.budget ?? cfg.budget);
  if (cfg.budget) {
    const supplied = validateBudgetPolicyConfig(cfg.budget);
    policy.modelCallsEnabled &&= supplied.modelCallsEnabled;
    for (const key of ["maxModelSubmissionsPerDay", "maxModelSubmissionsPerMonth",
      "leisureDailyCapUsd", "leisureMonthlyCapUsd"] as const) {
      if (cfg.budget[key] === undefined) continue;
      if (!Number.isFinite(cfg.budget[key]) || cfg.budget[key] < 0) throw new Error("BUDGET_INVALID_CAP_FAIL_CLOSED");
      policy[key] = Math.min(policy[key], supplied[key]);
    }
  }
  return policy;
}

/** The foreground account is soft-priced, unlike autonomous text. This limits
 * EMA submissions, not the number of upstream tool turns inside Penguin. Never
 * use a prompt estimate as an autonomous spending bound. */
export function createChatSubmission(input: {
  personaId: string; personasDir: string; cfg: EmaGlobalConfig;
  provider: string; modelId: string; promptLength: number; naturalKey: string; world: string;
}) {
  const { personaId, personasDir, cfg, provider, modelId, promptLength, world } = input;
  if (!provider.trim() || !input.naturalKey.trim() || !Number.isSafeInteger(promptLength) || promptLength < 1) {
    throw new Error("BUDGET_INVALID_SUBMISSION");
  }
  const ledger = getOrCreateBudgetLedgerForPersona(personaId, personasDir);
  if (!ledger) throw new Error("BUDGET_LEDGER_UNAVAILABLE_FAIL_CLOSED");
  const quote = canAffordTrackedProviderCall({ personaId, personasDir, provider, modelId, ledger,
    estimatedPromptTokens: Math.ceil(promptLength / 3), policy: cfg.budget });
  if (!quote.allowed) throw new Error(quote.reasonCode);
  const attemptKey = `chat:${createHash("sha256").update(input.naturalKey).digest("hex")}`;
  let reservationId: string | undefined;
  return {
    submit<T>(send: () => Promise<T>): Promise<T> {
      if (reservationId) throw new Error("BUDGET_SUBMISSION_ALREADY_USED");
      if (needsPenguinModel(provider) || needsPenguinModel(getPersonaModelConfig(personaId, personasDir)?.provider)) {
        throw new Error(MODEL_RESELECT_MESSAGE);
      }
      const policy = liveSubmissionPolicy(cfg, personasDir);
      const hold = ledger.reserveProviderSubmission({ attemptKey, provider, model: modelId, world,
        readPolicy: () => liveSubmissionPolicy(cfg, personasDir),
        track: "essential", category: "chat_reply", trigger: "user_request", policy,
        maxCostMicros: Math.max(1, Math.ceil(quote.estimatedCostUsd * 1e6)), summary: "对话回复（预估）" });
      if (!hold.allow || !hold.reservationId) throw new Error(`BUDGET_GATE_DENIED:${hold.reason}`);
      reservationId = hold.reservationId;
      return send();
    },
    finish(result: { provider?: string; modelId?: string; metrics?: {
      promptTokens?: number; cachedTokens?: number; responseTokens?: number; costUsd?: number;
    } }): void {
      if (!reservationId) throw new Error("BUDGET_MISSING_SUBMISSION_FENCE");
      if ((result.provider && result.provider !== provider) || (result.modelId && result.modelId !== modelId)) {
        throw new Error("BUDGET_MODEL_MISMATCH_FAIL_CLOSED");
      }
      const { promptTokens = 0, cachedTokens = 0, responseTokens = 0, costUsd = 0 } = result.metrics ?? {};
      if (![promptTokens, cachedTokens, responseTokens].every(n => Number.isSafeInteger(n) && n >= 0)) return;
      const price = resolveTrackedModelPricing(modelId).pricing!;
      const micros = Math.ceil(Math.max(Number.isFinite(costUsd) ? costUsd * 1e6 : 0,
        promptTokens * price.inputUsdPerMtok + cachedTokens * price.cacheReadUsdPerMtok +
        responseTokens * price.outputUsdPerMtok));
      if (micros > 0) ledger.settleProviderSubmission(reservationId, { costMicros: micros, promptTokens, responseTokens });
    },
  };
}

/** D0 single turn, D1 compression and each evaluator use the same account.
 * A completion has one submission; separate evaluation passes are not free. */
export function createDreamSubmissionGate(personaId: string, cfg: EmaGlobalConfig, personasDir: string) {
  return (call: { provider?: string; modelId?: string; promptLength: number; dreamStage?: "dream_d0" | "dream_d1" }) => {
    const selected = getPersonaModelConfig(personaId, personasDir);
    if (needsPenguinModel(call.provider) || needsPenguinModel(selected?.provider) || needsPenguinModel(selected?.lightProvider)) {
      throw new Error(MODEL_RESELECT_MESSAGE);
    }
    const policy = liveSubmissionPolicy(cfg, personasDir);
    const ledger = getOrCreateBudgetLedgerForPersona(personaId, personasDir);
    if (!ledger) throw new Error("BUDGET_LEDGER_UNAVAILABLE_FAIL_CLOSED");
    const provider = typeof call.provider === "string" ? call.provider.trim() : "";
    const modelId = typeof call.modelId === "string" ? call.modelId.trim() : "";
    const { promptLength } = call;
    if (!provider || !modelId) throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
    if (typeof promptLength !== "number" || !Number.isFinite(promptLength) || promptLength < 0) {
      throw new Error("BUDGET_WRC_NOT_COMPUTABLE_FAIL_CLOSED");
    }
    if (call.dreamStage !== undefined && call.dreamStage !== "dream_d0" && call.dreamStage !== "dream_d1") {
      throw new Error("BUDGET_INVALID_SUBMISSION");
    }
    const category = call.dreamStage ?? "dream_d1";
    const quote = canAffordTrackedProviderCall({ personaId, personasDir, ledger, provider, modelId, policy,
      track: "essential", category, estimatedPromptTokens: Math.ceil(promptLength / 3) });
    if (!quote.allowed) throw new Error(quote.reasonCode);
    const decision = ledger.reserveProviderSubmission({
      attemptKey: `dream:${randomUUID()}`, provider, model: modelId, policy,
      readPolicy: () => liveSubmissionPolicy(cfg, personasDir),
      track: "essential", category, trigger: "background_dream",
      summary: category === "dream_d0" ? "后台短期记忆归档（D0预估）" : "后台记忆整理（D1预估）",
      maxCostMicros: Math.max(1, Math.ceil(quote.estimatedCostUsd * 1e6)),
    });
    if (!decision.allow || !decision.reservationId) throw new Error(`BUDGET_GATE_DENIED:${decision.reason}`);
  };
}
