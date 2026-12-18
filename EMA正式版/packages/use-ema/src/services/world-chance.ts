import {
  PenguinServerLLMClient,
  ensureEmaGlobalConfig,
  expectedProvenanceKindForEventKind,
  hasCleanText,
  isValidWeatherGustCondition,
  isValidWorldEventKind,
  validateBudgetPolicyConfig,
  type EmaBudgetPolicyConfig,
  type EmaGlobalConfig,
  type ProposeWorldEventInput,
  type WeatherGustCondition,
  type WorldAgentPublicContext,
  type WorldChanceCandidates,
  type WorldEventKind,
  type WorldEventRecord,
} from "@prism-shadow/EverMemoryArchive";
import {
  getDataRootOverride,
  resolveEmaConfig,
  toErrorMessage,
  warnNonFatal,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
} from "../shared.js";
import { getOrCreateKernelStore } from "../routes/kernel-world.js";
import { createBoundedTextHost } from "./bounded-text-transport.js";
import {
  getOrCreateSystemImageBudgetLedger,
  liveSubmissionPolicy,
  resolveTrackedModelPricing,
  type AutonomousTextLimits,
} from "./budget-ledger.js";
import {
  listAvailableChatModels,
  pickRecommendedLightModel,
  resolvePenguinServerConnection,
} from "./model-catalog.js";
import {
  EMA_WORLD_AGENT_ID,
  ensureMinimalWorldAgentDiskFiles,
  resolveMinimalWorldAgentAppDataDir,
} from "./persona-store.js";

export { EMA_WORLD_AGENT_ID };
const WORLD_AGENT_ID = EMA_WORLD_AGENT_ID;
const registeredWorldAgents = new Set<string>();
const WORLD_AGENT_PERSONA_SCOPE = "__world_agent__";
const WORLD_AGENT_TIMEOUT_MS = 15_000;
const WORLD_CHANCE_DEFAULT_INPUT_TOKENS = 4000;
const WORLD_CHANCE_DEFAULT_OUTPUT_TOKENS = 512;

export interface ParsedWorldAgentProposal {
  kind: WorldEventKind | "none";
  reason?: string;
  placeId?: string;
  targetRef?: string;
  title?: string;
  description?: string;
  durationMinutes?: number;
  delayHours?: number;
  weatherCondition?: string;
  weatherTemperature?: string;
  weatherSummary?: string;
  itemName?: string;
}

export type ResolveWorldAgentProposalResult =
  | { ok: true; input: ProposeWorldEventInput }
  | { ok: false; reasonCode: "INVALID_WORLD_AGENT_PROPOSAL"; detail?: string };

export interface RunWorldChanceCycleOptions {
  globalCfg?: EmaGlobalConfig;
  personasDir?: string;
  runtime?: UseEmaRuntimeOptions;
  host?: WorkbenchHost;
  projectId?: string;
  worldId?: string;
  nowMs?: number;
  dryRun?: boolean;
  ignoreActiveHours?: boolean;
  forceRollEligible?: boolean;
  naturalKey?: string;
  provider?: string;
  modelId?: string;
  hasAvailableModel?: boolean;
}

export interface RunWorldChanceCycleResult {
  ok: boolean;
  usedModel: boolean;
  expiredCount: number;
  resolvedCount?: number;
  skippedNone?: boolean;
  proposedEvent?: WorldEventRecord;
  reason: string;
  slotKey?: string;
  publicContext?: WorldAgentPublicContext;
  candidates?: WorldChanceCandidates;
  activeEvents: WorldEventRecord[];
}

function resolveEffectiveChanceConfig(options?: RunWorldChanceCycleOptions): {
  effectiveCfg: EmaGlobalConfig;
  personasDir: string;
} {
  if (options?.globalCfg) {
    return {
      effectiveCfg: options.globalCfg,
      personasDir: options.personasDir ?? options.globalCfg.personasDir,
    };
  }
  const effectiveCfg = options?.runtime
    ? resolveEmaConfig({
        ...options.runtime,
        personasDir: options.personasDir ?? options.runtime.personasDir,
      })
    : ensureEmaGlobalConfig({
        dataRoot: getDataRootOverride() ?? undefined,
        personasDir: options?.personasDir,
      });
  return {
    effectiveCfg,
    personasDir: options?.personasDir ?? effectiveCfg.personasDir,
  };
}

function sanitizePromptLine(text: string): string {
  return String(text || "").replace(/[\r\n\x00-\x1f\x7f]+/g, " ").trim();
}

/**
 * Builds a strictly public-only prompt for WorldAgent.
 * Never reads cognitive-state, chat-session, actor_experiences, daily_plans, or private places.
 */
export function buildWorldAgentPrompt(
  publicContext: WorldAgentPublicContext,
  candidates: WorldChanceCandidates,
): string {
  const weather = publicContext.worldWeather;
  const recentWorldLines =
    publicContext.recentWorldEvents.length > 0
      ? publicContext.recentWorldEvents
          .slice(0, 6)
          .map(
            (ev) =>
              `- [${ev.status}] ${ev.eventKind} @ ${ev.placeId}：${sanitizePromptLine(ev.title)}（${sanitizePromptLine(ev.description)}）`,
          )
      : ["- 暂无近期世界事件"];

  const recentSocialLines =
    publicContext.recentPublicSocialEvents.length > 0
      ? publicContext.recentPublicSocialEvents
          .slice(0, 5)
          .map(
            (ev) =>
              `- [${ev.placeId}] ${sanitizePromptLine(ev.summary)}`,
          )
      : ["- 暂无近期公开城镇动态"];

  const sourceLines =
    candidates.sources.length > 0
      ? candidates.sources.map(
          (s) =>
            `- placeId="${s.placeId}", targetRef="${s.sourceId}" | ${sanitizePromptLine(s.displayName)}（${sanitizePromptLine(s.itemName)}，营业 ${s.opensHour}:00-${s.closesHour}:00，余量 ${s.remainingStock}/${s.dailyQuota}）`,
        )
      : ["- （当前无可用商铺货源候选）"];

  const objectLines =
    candidates.objects.length > 0
      ? candidates.objects.map(
          (o) =>
            `- placeId="${o.placeId}", targetRef="${o.objectId}" | ${sanitizePromptLine(o.name)}（当前状态：${sanitizePromptLine(o.stateText || "正常")}）`,
        )
      : ["- （当前无可用公共设施候选）"];

  const placeLines =
    candidates.places.length > 0
      ? candidates.places.map(
          (p) =>
            `- placeId="${p.placeId}" | ${sanitizePromptLine(p.name)}（${sanitizePromptLine(p.kind)}${p.isOutdoor ? "，户外" : "，室内"}）`,
        )
      : ["- （当前无可用公开场所候选）"];

  const weatherLines =
    candidates.weatherGustEligible && candidates.weatherGustPlaceIds.length > 0
      ? [
          `- 可选 placeId：${candidates.weatherGustPlaceIds.map((id) => `"${id}"`).join("、")}`,
          `- 可选 weatherCondition："rainy" | "chilly" | "breezy"`,
        ]
      : ["- （当前不可触发阵风天气）"];

  const driftLines =
    candidates.driftEligible && candidates.driftPlaceIds.length > 0
      ? [
          `- 可选 placeId（仅限户外沿岸/广场/公园）：${candidates.driftPlaceIds.map((id) => `"${id}"`).join("、")}`,
        ]
      : ["- （当前不可触发漂流物/遗落物事件）"];

  return [
    `你是星湾小镇的「世界偶然事件观察者（WorldAgent）」。`,
    `你只能依据下方公开城镇环境信息，判断此刻是否出现一件温和、自然、短暂的公开环境微变化。`,
    ``,
    `### 首选方案（留白：保持风平浪静）`,
    `- 绝大多数时刻，让小镇保持风平浪静是最自然的选择。若没有特别合适的微变化，请优先输出：`,
    `{"kind":"none","reason":"今天适合保持风平浪静"}`,
    ``,
    `### 公开城镇现场概况`,
    `- 当前时间：${sanitizePromptLine(publicContext.localTimeText)}（${sanitizePromptLine(publicContext.dayDate)}）`,
    `- 当前天气：${sanitizePromptLine(weather.summary)}（${weather.condition}，约 ${weather.temperature}°C）`,
    `- 当前醒着的城镇居民数：${publicContext.awakeResidentCount}`,
    `- 今日公开世界事件记录：`,
    ...recentWorldLines,
    `- 近期公开城镇动态：`,
    ...recentSocialLines,
    ``,
    `### 合法候选目标白名单（严禁编造列表之外的任何 placeId 或 targetRef）`,
    `1) supply_shift（商铺出炉/补货推迟，delayHours 取 1 或 2）：`,
    ...sourceLines,
    `2) facility_pause（公共设施短时维护暂停使用）：`,
    ...objectLines,
    `3) weather_gust（短时阵风/骤雨/转凉天气变化）：`,
    ...weatherLines,
    `4) town_board_notice（公共场所告示/小公告）：`,
    ...placeLines,
    `5) lost_or_washed_ashore（公共户外漂流物/偶遇小物）：`,
    ...driftLines,
    ``,
    `### 严格单条 JSON 输出契约`,
    `请仅输出**一行单条 JSON**（不要输出任何散文解释或多余文字），格式如下：`,
    `{"kind":"none"|"supply_shift"|"facility_pause"|"weather_gust"|"town_board_notice"|"lost_or_washed_ashore","placeId":"...","targetRef":"...","title":"...","description":"...","durationMinutes":90,"delayHours":1,"weatherCondition":"rainy|chilly|breezy"}`,
    `规则：`,
    `- 若选择留白，直接输出 {"kind":"none","reason":"..."}；`,
    `- durationMinutes 须在 30 到 240 之间；`,
    `- supply_shift 必须同时填匹配的 placeId 与 targetRef，且 delayHours 为 1 或 2；`,
    `- facility_pause 必须同时填匹配的 placeId 与 targetRef；`,
    `- weather_gust 的 placeId 须在天气候选列表中，weatherCondition 只能为 rainy / chilly / breezy；`,
    `- town_board_notice 的 placeId 须在公开场所候选列表中；`,
    `- lost_or_washed_ashore 的 placeId 须在漂流物候选列表中。`,
  ].join("\n");
}

function readOptionalCleanString(val: unknown): { ok: boolean; value?: string } {
  if (val === undefined || val === null) return { ok: true };
  if (typeof val !== "string") return { ok: false };
  const trimmed = val.trim();
  if (!trimmed) return { ok: true };
  if (!hasCleanText(trimmed)) return { ok: false };
  return { ok: true, value: trimmed };
}

function readOptionalFiniteNumber(val: unknown): { ok: boolean; value?: number } {
  if (val === undefined || val === null) return { ok: true };
  if (typeof val !== "number" || !Number.isFinite(val)) return { ok: false };
  return { ok: true, value: val };
}

/**
 * Parses a single JSON proposal (supports optional fenced markdown codeblock, rejects prose).
 */
export function parseWorldAgentProposal(rawText: string): ParsedWorldAgentProposal | null {
  if (typeof rawText !== "string") return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  let jsonCandidate = trimmed;
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenced) {
    jsonCandidate = fenced[1]!.trim();
  }
  if (!jsonCandidate.startsWith("{") || !jsonCandidate.endsWith("}")) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonCandidate);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  if (typeof obj.kind !== "string") return null;
  const kind = obj.kind.trim();
  if (kind !== "none" && !isValidWorldEventKind(kind)) {
    return null;
  }

  const reason = readOptionalCleanString(obj.reason);
  const placeId = readOptionalCleanString(obj.placeId);
  const targetRef = readOptionalCleanString(obj.targetRef);
  const title = readOptionalCleanString(obj.title);
  const description = readOptionalCleanString(obj.description);
  const weatherCondition = readOptionalCleanString(obj.weatherCondition);
  const weatherTemperature = readOptionalCleanString(obj.weatherTemperature);
  const weatherSummary = readOptionalCleanString(obj.weatherSummary);
  const itemName = readOptionalCleanString(obj.itemName);
  const durationMinutes = readOptionalFiniteNumber(obj.durationMinutes);
  const delayHours = readOptionalFiniteNumber(obj.delayHours);

  if (
    !reason.ok ||
    !placeId.ok ||
    !targetRef.ok ||
    !title.ok ||
    !description.ok ||
    !weatherCondition.ok ||
    !weatherTemperature.ok ||
    !weatherSummary.ok ||
    !itemName.ok ||
    !durationMinutes.ok ||
    !delayHours.ok
  ) {
    return null;
  }

  return {
    kind: kind as WorldEventKind | "none",
    ...(reason.value !== undefined ? { reason: reason.value } : {}),
    ...(placeId.value !== undefined ? { placeId: placeId.value } : {}),
    ...(targetRef.value !== undefined ? { targetRef: targetRef.value } : {}),
    ...(title.value !== undefined ? { title: title.value } : {}),
    ...(description.value !== undefined ? { description: description.value } : {}),
    ...(durationMinutes.value !== undefined ? { durationMinutes: durationMinutes.value } : {}),
    ...(delayHours.value !== undefined ? { delayHours: delayHours.value } : {}),
    ...(weatherCondition.value !== undefined ? { weatherCondition: weatherCondition.value } : {}),
    ...(weatherTemperature.value !== undefined ? { weatherTemperature: weatherTemperature.value } : {}),
    ...(weatherSummary.value !== undefined ? { weatherSummary: weatherSummary.value } : {}),
    ...(itemName.value !== undefined ? { itemName: itemName.value } : {}),
  };
}

/**
 * Validates parsed proposal strictly against candidates whitelist and normalizes
 * authoritative provenance, startsAt/expiresAt, durationMinutes [30, 240], and delayHours [1, 2].
 */
export function resolveWorldAgentProposalToInput(
  parsed: ParsedWorldAgentProposal | null,
  candidates: WorldChanceCandidates,
  naturalKey: string,
  nowMs = Date.now(),
): ResolveWorldAgentProposalResult {
  if (!parsed) {
    return {
      ok: false,
      reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
      detail: "Malformed or missing WorldAgent proposal JSON.",
    };
  }

  if (parsed.kind === "none") {
    return {
      ok: true,
      input: {
        naturalKey,
        eventKind: "none",
        nowMs,
      },
    };
  }

  const placeId = parsed.placeId?.trim() || "";
  const targetRef = parsed.targetRef?.trim() || "";
  if (!placeId || !hasCleanText(parsed.title) || !hasCleanText(parsed.description)) {
    return {
      ok: false,
      reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
      detail: "Missing placeId, title, or description.",
    };
  }

  const rawDuration = parsed.durationMinutes ?? 90;
  const durationMinutes = Math.max(30, Math.min(240, Math.round(rawDuration)));
  const startsAt = nowMs;
  const expiresAt = nowMs + durationMinutes * 60_000;
  const title = parsed.title.trim();
  const description = parsed.description.trim();
  const provenanceKind = expectedProvenanceKindForEventKind(parsed.kind);

  switch (parsed.kind) {
    case "supply_shift": {
      if (!targetRef) {
        return {
          ok: false,
          reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
          detail: "supply_shift requires targetRef.",
        };
      }
      const matchedSource = candidates.sources.find(
        (s) => s.sourceId === targetRef && s.placeId === placeId,
      );
      if (!matchedSource) {
        return {
          ok: false,
          reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
          detail: `Target source '${targetRef}' at '${placeId}' not in candidates.`,
        };
      }
      const rawDelay = parsed.delayHours ?? 1;
      const delayHours = Math.max(1, Math.min(2, Math.round(rawDelay)));
      return {
        ok: true,
        input: {
          naturalKey,
          eventKind: "supply_shift",
          scope: "shared_town",
          placeId: matchedSource.placeId,
          targetRef: matchedSource.sourceId,
          title,
          description,
          provenanceKind,
          provenanceRef: `source:${matchedSource.sourceId}`,
          delayHours,
          startsAt,
          expiresAt,
          nowMs,
        },
      };
    }

    case "facility_pause": {
      if (!targetRef) {
        return {
          ok: false,
          reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
          detail: "facility_pause requires targetRef.",
        };
      }
      const matchedObject = candidates.objects.find(
        (o) => o.objectId === targetRef && o.placeId === placeId,
      );
      if (!matchedObject) {
        return {
          ok: false,
          reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
          detail: `Target object '${targetRef}' at '${placeId}' not in candidates.`,
        };
      }
      return {
        ok: true,
        input: {
          naturalKey,
          eventKind: "facility_pause",
          scope: "public",
          placeId: matchedObject.placeId,
          targetRef: matchedObject.objectId,
          title,
          description,
          provenanceKind,
          provenanceRef: `facility:${matchedObject.objectId}`,
          startsAt,
          expiresAt,
          nowMs,
        },
      };
    }

    case "weather_gust": {
      if (
        !candidates.weatherGustEligible ||
        !candidates.weatherGustPlaceIds.includes(placeId)
      ) {
        return {
          ok: false,
          reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
          detail: `Weather gust place '${placeId}' not eligible in candidates.`,
        };
      }
      const conditionRaw = parsed.weatherCondition?.trim();
      if (!isValidWeatherGustCondition(conditionRaw)) {
        return {
          ok: false,
          reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
          detail: `Invalid weatherCondition '${String(conditionRaw ?? "")}'.`,
        };
      }
      const weatherCondition: WeatherGustCondition = conditionRaw;
      return {
        ok: true,
        input: {
          naturalKey,
          eventKind: "weather_gust",
          scope: "public",
          placeId,
          targetRef: null,
          title,
          description,
          provenanceKind,
          provenanceRef: `weather:${weatherCondition}:${placeId}`,
          weatherCondition,
          ...(parsed.weatherTemperature ? { weatherTemperature: parsed.weatherTemperature } : {}),
          ...(parsed.weatherSummary ? { weatherSummary: parsed.weatherSummary } : {}),
          startsAt,
          expiresAt,
          nowMs,
        },
      };
    }

    case "town_board_notice": {
      const matchedPlace = candidates.places.find((p) => p.placeId === placeId);
      if (!matchedPlace) {
        return {
          ok: false,
          reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
          detail: `Place '${placeId}' not in candidates.`,
        };
      }
      return {
        ok: true,
        input: {
          naturalKey,
          eventKind: "town_board_notice",
          scope: "shared_town",
          placeId: matchedPlace.placeId,
          targetRef: null,
          title,
          description,
          provenanceKind,
          provenanceRef: `board:${matchedPlace.placeId}:${naturalKey}`,
          startsAt,
          expiresAt,
          nowMs,
        },
      };
    }

    case "lost_or_washed_ashore": {
      if (!candidates.driftEligible || !candidates.driftPlaceIds.includes(placeId)) {
        return {
          ok: false,
          reasonCode: "INVALID_WORLD_AGENT_PROPOSAL",
          detail: `Drift place '${placeId}' not eligible in candidates.`,
        };
      }
      const itemName = hasCleanText(parsed.itemName) ? parsed.itemName.trim() : title;
      return {
        ok: true,
        input: {
          naturalKey,
          eventKind: "lost_or_washed_ashore",
          scope: "public",
          placeId,
          targetRef: null,
          title,
          description,
          provenanceKind,
          provenanceRef: `drift:${placeId}:${naturalKey}`,
          itemName,
          startsAt,
          expiresAt,
          nowMs,
        },
      };
    }
  }
}

interface ResolvedChanceModelRunner {
  kind: "bounded" | "host" | "penguin";
  provider: string;
  modelId: string;
  maxInputTokens: number;
  maxOutputTokens: number;
  maxCostMicros: number;
  host?: WorkbenchHost;
  agentId: string;
  baseUrl?: string;
  token?: string;
  projectId: string;
}

function readHostLimits(run: unknown): AutonomousTextLimits | undefined {
  if (typeof run !== "function" || !Object.hasOwn(run, "autonomousTextLimits")) return undefined;
  const limits = (run as { autonomousTextLimits?: readonly AutonomousTextLimits[] }).autonomousTextLimits;
  return Array.isArray(limits) && limits.length === 1 ? limits[0] : undefined;
}

function computeConservativeCostMicros(
  modelId: string,
  maxInputTokens: number,
  maxOutputTokens: number,
): number | null {
  const { priceKnown, pricing } = resolveTrackedModelPricing(modelId);
  if (!priceKnown || !pricing) return null;
  if (
    !Number.isFinite(pricing.inputUsdPerMtok) ||
    !Number.isFinite(pricing.cacheReadUsdPerMtok) ||
    !Number.isFinite(pricing.outputUsdPerMtok) ||
    pricing.inputUsdPerMtok <= 0 ||
    pricing.outputUsdPerMtok <= 0
  ) {
    return null;
  }
  return Math.max(
    1,
    Math.ceil(
      maxInputTokens * Math.max(pricing.inputUsdPerMtok, pricing.cacheReadUsdPerMtok) +
        maxOutputTokens * pricing.outputUsdPerMtok,
    ),
  );
}

async function resolveChanceModelRunner(
  options: RunWorldChanceCycleOptions,
  effectiveCfg: EmaGlobalConfig,
  personasDir: string,
): Promise<{ available: boolean; policy?: EmaBudgetPolicyConfig; runner?: ResolvedChanceModelRunner }> {
  if (options.hasAvailableModel === false) {
    return { available: false };
  }

  let policy: EmaBudgetPolicyConfig;
  try {
    policy = liveSubmissionPolicy(effectiveCfg, personasDir);
  } catch {
    try {
      policy = validateBudgetPolicyConfig(effectiveCfg.budget);
    } catch {
      return { available: false };
    }
  }
  if (!policy.modelCallsEnabled) {
    return { available: false };
  }

  const projectId = options.projectId || "default_project";

  if (options.runtime?.boundedText?.enabled) {
    try {
      const boundedHost = createBoundedTextHost({
        enabled: true,
        personaId: "world_agent",
        endpoint: options.runtime.boundedText.endpoint,
      });
      if (!boundedHost) return { available: false };
      const ep = options.runtime.boundedText.endpoint;
      const maxCostMicros = computeConservativeCostMicros(
        ep.modelId,
        ep.maxInputTokens,
        ep.maxOutputTokens,
      );
      if (!maxCostMicros) return { available: false };
      return {
        available: true,
        policy,
        runner: {
          kind: "bounded",
          provider: ep.provider,
          modelId: ep.modelId,
          maxInputTokens: ep.maxInputTokens,
          maxOutputTokens: ep.maxOutputTokens,
          maxCostMicros,
          host: boundedHost,
          agentId: WORLD_AGENT_ID,
          projectId,
        },
      };
    } catch (err) {
      warnNonFatal("world-chance:bounded-host", err);
      return { available: false };
    }
  }

  if (options.host) {
    if (!options.host.createSession || !options.host.run || !options.host.sessionResult) {
      return { available: false };
    }
    const limits = readHostLimits(options.host.run);
    const provider = options.provider?.trim() || limits?.provider || "penguin-go";
    const modelId = options.modelId?.trim() || limits?.modelId || "gemini-3.8-flash";
    const maxInputTokens = limits?.maxInputTokens ?? WORLD_CHANCE_DEFAULT_INPUT_TOKENS;
    const maxOutputTokens = limits?.maxOutputTokens ?? WORLD_CHANCE_DEFAULT_OUTPUT_TOKENS;
    const maxCostMicros = computeConservativeCostMicros(modelId, maxInputTokens, maxOutputTokens);
    if (!maxCostMicros || !["penguin-go", "google"].includes(provider)) {
      return { available: false };
    }
    return {
      available: true,
      policy,
      runner: {
        kind: "host",
        provider,
        modelId,
        maxInputTokens,
        maxOutputTokens,
        maxCostMicros,
        host: options.host,
        agentId: WORLD_AGENT_ID,
        projectId,
      },
    };
  }

  const { baseUrl, token } = resolvePenguinServerConnection(
    options.runtime?.dataRoot ?? getDataRootOverride() ?? undefined,
  );
  if (!baseUrl || baseUrl.endsWith(":0")) {
    return { available: false };
  }

  let provider = options.provider?.trim() || "";
  let modelId = options.modelId?.trim() || "";
  if (!provider || !modelId) {
    const catalog = await listAvailableChatModels(options.runtime, projectId);
    const picked =
      catalog.recommendedLight ??
      pickRecommendedLightModel(catalog.models) ??
      catalog.recommended;
    if (!picked?.provider || !picked?.modelId) {
      return { available: false };
    }
    provider = picked.provider;
    modelId = picked.modelId;
  }

  const maxCostMicros = computeConservativeCostMicros(
    modelId,
    WORLD_CHANCE_DEFAULT_INPUT_TOKENS,
    WORLD_CHANCE_DEFAULT_OUTPUT_TOKENS,
  );
  if (!maxCostMicros || !["penguin-go", "google"].includes(provider)) {
    return { available: false };
  }

  return {
    available: true,
    policy,
    runner: {
      kind: "penguin",
      provider,
      modelId,
      maxInputTokens: WORLD_CHANCE_DEFAULT_INPUT_TOKENS,
      maxOutputTokens: WORLD_CHANCE_DEFAULT_OUTPUT_TOKENS,
      maxCostMicros,
      agentId: WORLD_AGENT_ID,
      baseUrl,
      token,
      projectId,
    },
  };
}

async function runHostWithTimeout(
  host: WorkbenchHost,
  agentId: string,
  prompt: string,
  timeoutMs: number,
): Promise<{ text: string }> {
  const deadline = Date.now() + timeoutMs;
  const runPromise = (async () => {
    const created = await host.createSession!({ agentId });
    await host.run!(created.sessionId, [{ text: prompt }]);
    while (Date.now() < deadline) {
      const res = await host.sessionResult!(created.sessionId);
      if (res.status === "completed") {
        return { text: res.text || "" };
      }
      if (res.status === "failed") {
        throw new Error(res.error || "Host session failed.");
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("Host session timed out waiting for completion.");
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`WorldAgent host timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
  });

  try {
    return await Promise.race([runPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function ensureWorldAgentRegistered(
  globalCfg?: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
  projectId = "default_project",
): Promise<string> {
  const safeProjectId = projectId.trim() || "default_project";
  const appDataDir = resolveMinimalWorldAgentAppDataDir(globalCfg, runtime, safeProjectId);
  if (!appDataDir) {
    throw new Error(`WORLD_AGENT_APP_DATA_DIR_UNAVAILABLE:${safeProjectId}`);
  }
  const { baseUrl, token } = resolvePenguinServerConnection(
    runtime?.dataRoot ?? getDataRootOverride() ?? undefined,
  );
  if (!baseUrl || baseUrl.endsWith(":0")) {
    throw new Error("WORLD_AGENT_PENGUIN_URL_UNAVAILABLE");
  }

  const regKey = `${baseUrl}::${safeProjectId}::${appDataDir}`;
  if (!registeredWorldAgents.has(regKey)) {
    const createRes = await fetch(
      `${baseUrl}/api/projects/${encodeURIComponent(safeProjectId)}/agents`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          agentId: WORLD_AGENT_ID,
          name: "EMA World Chance Agent",
          defaultPlugins: false,
        }),
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!createRes.ok && createRes.status !== 409) {
      const detail = await createRes.text().catch(() => "");
      throw new Error(
        `WORLD_AGENT_REGISTER_HTTP_${createRes.status}${detail ? `:${detail.slice(0, 120)}` : ""}`,
      );
    }
    if (!ensureMinimalWorldAgentDiskFiles(appDataDir, safeProjectId)) {
      throw new Error(`WORLD_AGENT_DISK_CONFIG_FAILED:${appDataDir}`);
    }
    registeredWorldAgents.add(regKey);
  } else if (!ensureMinimalWorldAgentDiskFiles(appDataDir, safeProjectId)) {
    registeredWorldAgents.delete(regKey);
    throw new Error(`WORLD_AGENT_DISK_CONFIG_FAILED:${appDataDir}`);
  }

  return WORLD_AGENT_ID;
}

/**
 * Bounded WorldAgent chance cycle runner:
 * 1. expireDueWorldEvents (0 LLM)
 * 2. evaluateWorldChanceOpportunity (0 LLM)
 * 3. dryRun short-circuit (0 LLM)
 * 4. model availability check
 * 5. execution guard + task budget + system ledger isolation
 * 6. isolated WorldAgent session call (15s timeout, fail-closed delivery_unknown)
 * 7. parse + whitelist validation + proposeWorldEvent
 */
export async function runWorldChanceCycle(
  options: RunWorldChanceCycleOptions = {},
): Promise<RunWorldChanceCycleResult> {
  const { effectiveCfg, personasDir } = resolveEffectiveChanceConfig(options);
  const store = getOrCreateKernelStore(effectiveCfg);
  const nowMs = options.nowMs ?? Date.now();
  const worldId = options.worldId?.trim() || "default_world";

  // Step 1: Always expire due world events first (0 LLM)
  const expireRes = store.expireDueWorldEvents(nowMs);
  const activeBefore = () =>
    store.listWorldEvents({ worldId, status: "active", activeAtMs: nowMs });

  // Step 2: Evaluate chance gate (0 LLM)
  const opp = store.evaluateWorldChanceOpportunity(nowMs, {
    worldId,
    ignoreActiveHours: options.ignoreActiveHours,
    forceRollEligible: options.forceRollEligible,
  });
  if (!opp.eligible || !opp.candidates || !opp.publicContext || !opp.slotKey) {
    return {
      ok: true,
      usedModel: false,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      reason: opp.reason || "NOT_ELIGIBLE",
      ...(opp.slotKey ? { slotKey: opp.slotKey } : {}),
      activeEvents: activeBefore(),
    };
  }

  // Step 3: Dry-run short-circuit (0 LLM)
  if (options.dryRun) {
    return {
      ok: true,
      usedModel: false,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      reason: "dry_run_eligible",
      slotKey: opp.slotKey,
      publicContext: opp.publicContext,
      candidates: opp.candidates,
      activeEvents: activeBefore(),
    };
  }

  // Step 4: Check model availability
  const modelCheck = await resolveChanceModelRunner(options, effectiveCfg, personasDir);
  if (!modelCheck.available || !modelCheck.runner || !modelCheck.policy) {
    return {
      ok: true,
      usedModel: false,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      reason: "NO_MODEL_AVAILABLE",
      slotKey: opp.slotKey,
      activeEvents: activeBefore(),
    };
  }

  const { runner, policy } = modelCheck;
  const naturalKey = options.naturalKey?.trim() || `world-chance:${opp.slotKey}`;

  // Fail closed BEFORE consuming execution guard, task budget, or ledger if WorldAgent cannot be registered/persisted
  if (runner.kind === "penguin") {
    try {
      await ensureWorldAgentRegistered(effectiveCfg, options.runtime, runner.projectId);
    } catch (err) {
      warnNonFatal("world-chance:register-world-agent", err);
      return {
        ok: false,
        usedModel: false,
        expiredCount: expireRes.expiredCount,
        resolvedCount: expireRes.resolvedCount,
        reason: `WORLD_AGENT_REGISTRATION_FAILED:${toErrorMessage(err)}`,
        slotKey: opp.slotKey,
        activeEvents: activeBefore(),
      };
    }
  }

  const prompt = buildWorldAgentPrompt(opp.publicContext, opp.candidates);
  const estimatedInputTokens = Math.max(
    WORLD_CHANCE_DEFAULT_INPUT_TOKENS,
    Math.ceil(prompt.length / 3),
  );
  const effectiveMaxInputTokens =
    runner.kind === "bounded"
      ? runner.maxInputTokens
      : Math.max(runner.maxInputTokens, estimatedInputTokens);
  const reservedMaxCostMicros = computeConservativeCostMicros(
    runner.modelId,
    effectiveMaxInputTokens,
    runner.maxOutputTokens,
  );
  if (!reservedMaxCostMicros) {
    return {
      ok: false,
      usedModel: false,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      reason: "BUDGET_PRICE_UNKNOWN_FAIL_CLOSED",
      slotKey: opp.slotKey,
      activeEvents: activeBefore(),
    };
  }

  // Step 5: Execution Guard + Task Budget + System Ledger
  const cycleStartRealMs = Date.now();
  const lease = store.tryAcquireExecution(naturalKey, 1, 60_000, nowMs);
  if (!lease.admitted || !lease.tokenId) {
    return {
      ok: true,
      usedModel: false,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      reason: `EXECUTION_GUARD_BLOCKED:${lease.reasonCode}`,
      slotKey: opp.slotKey,
      activeEvents: activeBefore(),
    };
  }

  const tokenId = lease.tokenId;
  const taskBudget = store.tryConsumeTaskBudget({
    naturalKey,
    taskType: "world_event",
    personaId: WORLD_AGENT_PERSONA_SCOPE,
    dayDate: opp.dayDate,
    delta: { textAttempts: 1, contextItems: 8 },
  });
  if (!taskBudget.allowed) {
    store.settleExecution(tokenId, "failed", Date.now());
    return {
      ok: false,
      usedModel: false,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      reason: taskBudget.reasonCode,
      slotKey: opp.slotKey,
      activeEvents: activeBefore(),
    };
  }

  const sysLedger = getOrCreateSystemImageBudgetLedger(effectiveCfg);
  const hold = sysLedger.reserveAutonomousText({
    attemptKey: naturalKey,
    provider: runner.provider,
    model: runner.modelId,
    world: "world_agent",
    summary: "世界偶然事件检查",
    maxCostMicros: reservedMaxCostMicros,
    policy,
    readPolicy: () => liveSubmissionPolicy(effectiveCfg, personasDir),
  });
  if (!hold.allow || !hold.reservationId) {
    store.settleExecution(tokenId, "failed", Date.now());
    return {
      ok: false,
      usedModel: false,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      reason: `BUDGET_GATE_DENIED:${hold.reason}`,
      slotKey: opp.slotKey,
      activeEvents: activeBefore(),
    };
  }

  // Step 6: Isolated WorldAgent invocation (never reuses any persona session or chat-session.json)
  let rawText = "";
  let promptTokens = 0;
  let cachedTokens = 0;
  let responseTokens = 0;
  let costUsd = 0;
  let actualModelId = runner.modelId;

  try {
    if (runner.kind === "bounded" || runner.kind === "host") {
      const hostRes = await runHostWithTimeout(
        runner.host!,
        runner.agentId,
        prompt,
        WORLD_AGENT_TIMEOUT_MS,
      );
      rawText = hostRes.text;
    } else {
      let submitted = false;
      const client = new PenguinServerLLMClient({
        baseUrl: runner.baseUrl,
        token: runner.token,
        projectId: runner.projectId,
      });
      const res = await client.runInPersistentSession(prompt, {
        sessionId: undefined,
        agentId: WORLD_AGENT_ID,
        projectId: runner.projectId,
        provider: runner.provider,
        modelId: runner.modelId,
        approvalMode: "deny-all",
        thinkingLevel: "low",
        timeoutMs: WORLD_AGENT_TIMEOUT_MS,
        title: "星湾小镇 · 世界偶然事件检查",
        submitTask: (send) =>
          store.withExecutionLeaseSubmission(
            {
              naturalKey,
              tokenId,
              attemptNumber: lease.attemptNumber ?? 1,
              switches: ["world_chance_events"],
              nowMs: nowMs + Math.max(0, Date.now() - cycleStartRealMs),
            },
            () => {
              if (submitted) {
                throw new Error("EXECUTION_GUARD_BLOCKED: INVALID_SUBMISSION");
              }
              const live = liveSubmissionPolicy(effectiveCfg, personasDir);
              if (JSON.stringify(live) !== JSON.stringify(policy) || !live.modelCallsEnabled) {
                throw new Error("BUDGET_POLICY_CHANGED_FAIL_CLOSED");
              }
              submitted = true;
              return send();
            },
          ),
      });
      if (!submitted) {
        throw new Error("EXECUTION_GUARD_BLOCKED: MISSING_SUBMISSION_FENCE");
      }
      if (res.provider && res.modelId) {
        if (res.provider !== runner.provider || res.modelId !== runner.modelId) {
          warnNonFatal(
            "world-chance:model-mismatch",
            new Error(
              `Expected ${runner.provider}/${runner.modelId}, got ${res.provider}/${res.modelId}`,
            ),
          );
        }
        actualModelId = res.modelId.trim() || runner.modelId;
      } else if (res.modelId) {
        if (res.modelId !== runner.modelId) {
          warnNonFatal(
            "world-chance:model-mismatch",
            new Error(`Expected ${runner.modelId}, got ${res.modelId}`),
          );
        }
        actualModelId = res.modelId.trim() || runner.modelId;
      }
      rawText = res.text || "";
      promptTokens = Number(res.metrics?.promptTokens ?? 0);
      cachedTokens = Number(res.metrics?.cachedTokens ?? 0);
      responseTokens = Number(res.metrics?.responseTokens ?? 0);
      costUsd = Number(res.metrics?.costUsd ?? 0);
    }
  } catch (err) {
    store.settleExecution(tokenId, "delivery_unknown", Date.now());
    warnNonFatal("world-chance:session-call", err);
    return {
      ok: false,
      usedModel: true,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      reason: `WORLD_AGENT_CALL_FAILED:${toErrorMessage(err)}`,
      slotKey: opp.slotKey,
      activeEvents: activeBefore(),
    };
  }

  store.settleExecution(tokenId, "completed", Date.now());

  if (
    promptTokens > 0 &&
    Number.isSafeInteger(promptTokens) &&
    Number.isSafeInteger(responseTokens) &&
    responseTokens >= 0
  ) {
    const pricing =
      resolveTrackedModelPricing(actualModelId).pricing ??
      resolveTrackedModelPricing(runner.modelId).pricing;
    const computedMicros = pricing
      ? Math.ceil(
          promptTokens * pricing.inputUsdPerMtok +
            cachedTokens * pricing.cacheReadUsdPerMtok +
            responseTokens * pricing.outputUsdPerMtok,
        )
      : 0;
    const costMicros = Math.max(
      Number.isFinite(costUsd) && costUsd > 0 ? Math.ceil(costUsd * 1_000_000) : 0,
      computedMicros,
    );
    if (costMicros > 0) {
      sysLedger.settleAutonomousText(hold.reservationId, {
        costMicros,
        promptTokens,
        responseTokens,
      });
    }
  }

  // Step 7: Parse + whitelist resolution + proposeWorldEvent
  const parsed = parseWorldAgentProposal(rawText);
  const resolved = resolveWorldAgentProposalToInput(parsed, opp.candidates, naturalKey, nowMs);
  if (!resolved.ok) {
    return {
      ok: false,
      usedModel: true,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      skippedNone: false,
      reason: resolved.reasonCode,
      slotKey: opp.slotKey,
      activeEvents: activeBefore(),
    };
  }

  const proposeRes = store.proposeWorldEvent({
    ...resolved.input,
    worldId,
  });
  const activeAfter = store.listWorldEvents({ worldId, status: "active", activeAtMs: nowMs });

  if (proposeRes.skippedNone) {
    return {
      ok: true,
      usedModel: true,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      skippedNone: true,
      reason: proposeRes.reasonCode,
      slotKey: opp.slotKey,
      activeEvents: activeAfter,
    };
  }

  if (!proposeRes.accepted) {
    return {
      ok: false,
      usedModel: true,
      expiredCount: expireRes.expiredCount,
      resolvedCount: expireRes.resolvedCount,
      skippedNone: false,
      reason: proposeRes.reasonCode,
      slotKey: opp.slotKey,
      activeEvents: activeAfter,
    };
  }

  return {
    ok: true,
    usedModel: true,
    expiredCount: expireRes.expiredCount,
    resolvedCount: expireRes.resolvedCount,
    skippedNone: false,
    ...(proposeRes.event ? { proposedEvent: proposeRes.event } : {}),
    reason: proposeRes.reasonCode,
    slotKey: opp.slotKey,
    activeEvents: activeAfter,
  };
}
