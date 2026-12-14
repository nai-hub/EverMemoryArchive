import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  PenguinServerLLMClient,
  DEFAULT_QUIET_POLICY,
  EmaActivityStore,
  ensureEmaGlobalConfig,
  evaluateQuietPolicy,
  getLocalTimeParts,
  getOrCreateSharedWorldHub,
  isMinuteInQuietHours,
  authorizeBudgetSpend,
  loadEmaGlobalConfig,
  readActivityCommitmentsSnapshot,
  readActivityStoreSnapshot,
  readPersonalMemoSnapshot,
  validateBudgetPolicyConfig,
  validateQuietPolicyConfig,
  type BudgetAuthorizationDecision,
  type CompanionCognitiveState,
  type DailyJournalRecord,
  type EmaMicroDreamCoordinator,
  type QuietPolicyConfig,
  type AllowedTransition,
  type CommitReceipt,
  type DailyPlanRecord,
  type DeliverIntentOutcome,
  type EmaGlobalConfig,
  type EvaluateProactiveCandidatesResult,
  type KernelCommittedEvent,
  type KernelKnowledgeEntry,
  type KernelSnapshot,
  type ProactiveCandidateRecord,
  type ProactiveIntent,
  type SharedWorldHub,
  type OpenLoopRecord,
  type WorldObject,
  type WorldPlace,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getAgentStateDir,
  getDataRootOverride,
  getPersonasDir,
  resolveEmaConfig,
  warnNonFatal,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
} from "../shared.js";
import { getOrCreateKernelStore } from "../routes/kernel-world.js";
import { recordSessionBudgetSpend } from "./budget-ledger.js";
import {
  ensureRegisteredPenguinAgent,
  getPersonaChatState,
  parseCompanionChatReply,
  writeChatSessionAtomic,
} from "./chat-session.js";
import { resolveEffectivePersonaLightModel, resolvePenguinServerConnection } from "./model-catalog.js";
import { getPersona } from "./persona-store.js";
import {
  deliverProactiveIntentToWorld,
  getActiveActivityScheduler,
  readStoredSleepScheduleOverride,
} from "./world-dispatch.js";
import { generateJournalIllustration } from "./world-asset-gen.js";

export interface AutonomousWorldChoiceInput {
  actionId: string;
  targetLocationId?: string;
  targetObjectId?: string;
  goalId?: string;
  note?: string;
}

export interface RunAutonomousWorldCycleOptions {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  host?: WorkbenchHost;
  provider?: string;
  modelId?: string;
  projectId?: string;
  cycleKey?: string;
  explicitChoices?: ReadonlyArray<AutonomousWorldChoiceInput>;
}

export interface RunAutonomousWorldCycleResult {
  ok: boolean;
  personaId: string;
  cycleId: string;
  choicesApplied: number;
  authorityDelta: number;
  reasonCode?: string;
  receipts: CommitReceipt[];
  snapshot: KernelSnapshot;
}

export interface TriggerProactiveWorldShareOptions {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  worldHub?: SharedWorldHub;
  host?: WorkbenchHost;
  provider?: string;
  modelId?: string;
  projectId?: string;
  channelId?: string;
  force?: boolean;
  respectSchedulerCooldown?: boolean;
  naturalKey?: string;
  explicitMessage?: string;
  shadowOnly?: boolean;
  isQuietHours?: boolean;
  nowMs?: number;
  commitmentContext?: {
    loopId: string;
    title: string;
    fulfilledSummary: string;
  };
}

export interface TriggerProactiveWorldShareResult {
  status: "delivered" | "abstained" | "no_candidate" | "no_channel" | "shadow" | "failed";
  reason?: string;
  channelId?: string;
  message?: string;
  delivery?: DeliverIntentOutcome;
  eventsUsed?: KernelCommittedEvent[];
  evaluation?: EvaluateProactiveCandidatesResult;
  admittedCandidate?: ProactiveCandidateRecord | null;
}

function resolveEffectiveConfig(options?: {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
}): { effectiveCfg: EmaGlobalConfig; personasDir: string } {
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

function buildL2ActorPolicyPrompt(options: {
  charName: string;
  manifestXml: string;
  allowedTransitions: ReadonlyArray<AllowedTransition>;
}): string {
  const transitionsText = options.allowedTransitions
    .map((t) => {
      const targetPart = t.targetLocationId
        ? ` targetLocationId="${t.targetLocationId}"`
        : t.targetObjectId
          ? ` targetObjectId="${t.targetObjectId}"`
          : "";
      return `- actionId="${t.actionId}" (${t.kind}${targetPart}): ${t.label}`;
    })
    .join("\n");

  return [
    `## L2 自主世界决策（仅限白名单动作）`,
    `你是「${options.charName}」。现在处于无人对话的空闲自主时间，你可以决定自己在当前真实世界中的下一步行动，或选择休息/暂不行动。`,
    ``,
    options.manifestXml,
    ``,
    `### 允许执行的候选动作白名单（AllowedTransitions）`,
    transitionsText,
    ``,
    `### 严格约束`,
    `1. 只能从上方 AllowedTransitions 白名单中选择 1 至 2 个连续动作，严禁自造白名单之外的 actionId 或地点 ID。`,
    `2. 若决定休息或暂不行动，请选择 "action:rest" 或 "action:no_action"。`,
    `3. 若选择 interact:* 或 evolve:*，请在 note 中用简短自然中文描述你对该物件/角落的具体操作或变化（<= 60 字，勿包含内部 ID）。`,
    `4. 严格只输出如下 JSON（不要输出解释文字或多余字段）：`,
    `{"choices":[{"actionId":"...","targetLocationId":"...","note":"..."}]}`,
  ].join("\n");
}

function parseModelAutonomousChoices(rawText: string): AutonomousWorldChoiceInput[] | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const candidates: string[] = [trimmed];
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    candidates.push(fenceMatch[1].trim());
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const rawChoices = (parsed as { choices?: unknown }).choices;
      if (!Array.isArray(rawChoices) || rawChoices.length === 0) continue;

      const out: AutonomousWorldChoiceInput[] = [];
      let valid = true;
      for (const item of rawChoices.slice(0, 2)) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          valid = false;
          break;
        }
        const rec = item as Record<string, unknown>;
        if (typeof rec.actionId !== "string" || !rec.actionId.trim()) {
          valid = false;
          break;
        }
        out.push({
          actionId: rec.actionId.trim(),
          ...(typeof rec.targetLocationId === "string" && rec.targetLocationId.trim()
            ? { targetLocationId: rec.targetLocationId.trim() }
            : {}),
          ...(typeof rec.targetObjectId === "string" && rec.targetObjectId.trim()
            ? { targetObjectId: rec.targetObjectId.trim() }
            : {}),
          ...(typeof rec.goalId === "string" && rec.goalId.trim()
            ? { goalId: rec.goalId.trim() }
            : {}),
          ...(typeof rec.note === "string" && rec.note.trim() ? { note: rec.note.trim() } : {}),
        });
      }
      if (valid && out.length > 0) {
        return out;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function runHostPrompt(
  host: WorkbenchHost,
  agentId: string,
  prompt: string,
): Promise<string> {
  if (!host.createSession || !host.run || !host.sessionResult) {
    throw new Error("WorkbenchHost does not support session execution.");
  }
  const created = await host.createSession({ agentId });
  await host.run(created.sessionId, [{ text: prompt }]);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const res = await host.sessionResult(created.sessionId);
    if (res.status === "completed") {
      return res.text || "";
    }
    if (res.status === "failed") {
      throw new Error(res.error || "Host session failed.");
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Host session timed out waiting for completion.");
}

async function invokeActorSessionText(options: {
  safeId: string;
  charName: string;
  personasDir: string;
  effectiveCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  host?: WorkbenchHost;
  provider?: string;
  modelId?: string;
  projectId?: string;
  prompt: string;
  sessionTitle: string;
  budgetTrack: "essential" | "leisure";
  budgetSummary: string;
}): Promise<{ text: string; provider?: string; modelId?: string }> {
  const {
    safeId,
    charName,
    personasDir,
    effectiveCfg,
    runtime,
    host,
    projectId = "default_project",
    prompt,
    sessionTitle,
    budgetTrack,
    budgetSummary,
  } = options;
  const chat = getPersonaChatState(safeId, personasDir);

  if (host?.createSession && host?.run && host?.sessionResult) {
    const text = await runHostPrompt(host, chat.agentId, prompt);
    recordSessionBudgetSpend({
      personaId: safeId,
      personasDir,
      track: budgetTrack,
      category: "world_proactive",
      world: "qqbot",
      provider: options.provider,
      model: options.modelId,
      summary: budgetSummary,
      trigger: "idle_wakeup",
    });
    return { text, provider: options.provider, modelId: options.modelId };
  }

  await ensureRegisteredPenguinAgent(
    safeId,
    charName,
    personasDir,
    effectiveCfg,
    runtime,
    projectId,
  );
  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot ?? getDataRootOverride() ?? undefined);

  const resolvedModel = await resolveEffectivePersonaLightModel(
    safeId,
    personasDir,
    runtime,
    projectId,
    { provider: options.provider, modelId: options.modelId },
  );
  let provider = resolvedModel.provider;
  let modelId = resolvedModel.modelId;

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  const res = await client.runInPersistentSession(prompt, {
    sessionId: undefined,
    agentId: chat.agentId,
    projectId,
    provider,
    modelId,
    approvalMode: "deny-all",
    thinkingLevel: "low",
    title: sessionTitle,
  });

  if (res.provider && res.modelId) {
    provider = res.provider;
    modelId = res.modelId;
  }

  // Keep autonomous/proactive task sessions isolated from chat.worldRouteSessionId so live QQ/Studio turns never collide (409) or inherit deny-all.

  recordSessionBudgetSpend({
    personaId: safeId,
    personasDir,
    track: budgetTrack,
    category: "world_proactive",
    world: "qqbot",
    provider,
    model: modelId,
    metrics: {
      promptTokens: res.metrics?.promptTokens,
      cachedTokens: res.metrics?.cachedTokens,
      responseTokens: res.metrics?.responseTokens,
      costUsd: res.metrics?.costUsd,
    },
    summary: budgetSummary,
    trigger: "idle_wakeup",
  });

  return { text: res.text || "", provider, modelId };
}

/**
 * L2 Autonomous World Cycle:
 * Computes a deterministic DecisionOpportunity, optionally asks the persona's Penguin Agent
 * Session to choose 1–2 allowed transitions (or executes `explicitChoices` in deterministic tests),
 * validates every choice against `AllowedTransitionSet`, and applies them sequentially via
 * `kernelStore.submitIntent`.
 */


export interface LifeRhythmConfig {
  enabled: boolean;
  minIntervalMinutes: number;
  maxIntervalMinutes: number;
}

export const DEFAULT_LIFE_RHYTHM: LifeRhythmConfig = {
  enabled: true,
  minIntervalMinutes: 3,
  maxIntervalMinutes: 5,
};

const lifeReschedulers = new Map<string, (triggerNow?: boolean) => Promise<void> | void>();

export function registerLifeRhythmRescheduler(
  personaId: string,
  fn: (triggerNow?: boolean) => Promise<void> | void,
): void {
  lifeReschedulers.set(personaId, fn);
}

export function unregisterLifeRhythmRescheduler(personaId: string): void {
  lifeReschedulers.delete(personaId);
}

export function getLifeRhythmRescheduler(personaId: string) {
  return lifeReschedulers.get(personaId);
}

export function readPersonaLifeRhythmConfig(
  personaId: string,
  globalCfg: EmaGlobalConfig,
): LifeRhythmConfig {
  const safeId = assertSafeId(personaId, "personaId");
  try {
    const store = getOrCreateKernelStore(globalCfg);
    const raw = store.getMeta(`life_rhythm:${safeId}`);
    if (!raw) return { ...DEFAULT_LIFE_RHYTHM };
    const parsed = JSON.parse(raw) as Partial<LifeRhythmConfig>;
    const min =
      typeof parsed.minIntervalMinutes === "number" && Number.isFinite(parsed.minIntervalMinutes)
        ? Math.max(1, Math.min(120, Math.round(parsed.minIntervalMinutes)))
        : DEFAULT_LIFE_RHYTHM.minIntervalMinutes;
    const max =
      typeof parsed.maxIntervalMinutes === "number" && Number.isFinite(parsed.maxIntervalMinutes)
        ? Math.max(min, Math.min(180, Math.round(parsed.maxIntervalMinutes)))
        : Math.max(min, DEFAULT_LIFE_RHYTHM.maxIntervalMinutes);
    return {
      enabled: parsed.enabled !== false,
      minIntervalMinutes: min,
      maxIntervalMinutes: max,
    };
  } catch {
    return { ...DEFAULT_LIFE_RHYTHM };
  }
}

export function savePersonaLifeRhythmConfig(
  personaId: string,
  globalCfg: EmaGlobalConfig,
  patch: Partial<LifeRhythmConfig>,
): LifeRhythmConfig {
  const safeId = assertSafeId(personaId, "personaId");
  const prev = readPersonaLifeRhythmConfig(safeId, globalCfg);
  const min =
    typeof patch.minIntervalMinutes === "number" && Number.isFinite(patch.minIntervalMinutes)
      ? Math.max(1, Math.min(120, Math.round(patch.minIntervalMinutes)))
      : prev.minIntervalMinutes;
  const max =
    typeof patch.maxIntervalMinutes === "number" && Number.isFinite(patch.maxIntervalMinutes)
      ? Math.max(min, Math.min(180, Math.round(patch.maxIntervalMinutes)))
      : Math.max(min, prev.maxIntervalMinutes);
  const next: LifeRhythmConfig = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
    minIntervalMinutes: min,
    maxIntervalMinutes: max,
  };
  const store = getOrCreateKernelStore(globalCfg);
  store.setMeta(`life_rhythm:${safeId}`, JSON.stringify(next));
  return next;
}

const OBJECT_NATURAL_NOTES: Record<string, string[]> = {
  "obj:window-plant": ["给窗台绿植浇了一点清水，叶片显得很精神。", "轻轻擦拭了窗台绿植的叶子，查看了一下土壤湿度。"],
  "obj:piano": ["打开琴盖轻轻弹了一小段温柔的旋律。", "仔细擦了擦旧钢琴的黑白琴键。"],
  "obj:short-story-book": ["翻开书桌上的短篇小说集读了新的一章。", "给短篇集换了个舒服的书签位置。"],
  "obj:journal-book": ["翻开牛皮纸手账本记下了一句随想。", "整理了一下手账本里的零碎便签。"],
  "obj:desk-lamp": ["调节了一下台灯角度，让桌面光线更柔和。"],
  "obj:tea-set": ["把陶瓷茶具烫洗温热，泡了一壶清香的热茶。"],
  "obj:dessert-plate": ["往小点心盘里摆了几块小饼干。"],
  "obj:rattan-chair": ["坐在阳台藤椅上吹了会儿微风，看看街区景色。"],
  "obj:wind-chime": ["听着屋檐下的玻璃风铃随风清脆作响。"],
  "obj:lighthouse-vane": ["仰头看了看夜光风向标今天指向的方向。"],
  "obj:square-bench": ["拂去广场长椅上的几片落叶，坐下小憩片刻。"],
  "obj:new-books-shelf": ["在街角书店新书展示台前挑选感兴趣的新书目录。"],
  "obj:bookstore-board": ["认真读了读店长手写留言板上的本周推荐语。"],
};

export function performDeterministicLifeStep(
  personaId: string,
  options: {
    globalCfg: EmaGlobalConfig;
    personasDir: string;
    nowMs?: number;
    ignoreQuietHours?: boolean;
    random?: () => number;
  },
): {
  ok: boolean;
  reason: string;
  receipt?: CommitReceipt;
  snapshot: KernelSnapshot;
} {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const presence = store.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, options.globalCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarker)) {
    return { ok: false, reason: "ACTOR_DISABLED_FAIL_CLOSED", snapshot: store.getSnapshot(safeId) };
  }
  if (presence.posture === "sleeping") {
    return { ok: false, reason: "ACTOR_SLEEPING_LOCKED", snapshot: store.getSnapshot(safeId) };
  }
  if (store.isKillSwitchDisabled("autonomous_cycle")) {
    return { ok: false, reason: "KILL_SWITCH_ACTIVE:autonomous_cycle", snapshot: store.getSnapshot(safeId) };
  }
  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const { minuteOfDay } = getLocalTimeParts(nowMs, sleepPolicy.timeZone);
  if (
    !options.ignoreQuietHours &&
    isMinuteInQuietHours(minuteOfDay, sleepPolicy.quietHoursStartMinute, sleepPolicy.quietHoursEndMinute)
  ) {
    return { ok: false, reason: "QUIET_HOURS_ACTIVE", snapshot: store.getSnapshot(safeId) };
  }

  const opp = store.computeDecisionOpportunity(safeId);
  const recentSummaries = new Set(
    store
      .getSnapshot(safeId)
      .recentEvents.slice(0, 3)
      .map((e) => e.summary),
  );
  const rand = options.random ?? Math.random;

  const moveChoices = opp.allowedTransitions.filter((t) => t.kind === "move" && t.targetLocationId);
  const interactChoices = opp.allowedTransitions.filter((t) => t.kind === "interact" && t.targetObjectId);
  const activityChoices = opp.allowedTransitions.filter(
    (t) =>
      t.kind === "activity" &&
      t.actionId !== "action:sleep" &&
      t.actionId !== "action:wake_up" &&
      t.actionId !== "action:no_action",
  );

  const observedPlaceIds = new Set(
    store
      .listKnowledge(safeId)
      .filter((k) => k.topicKey.startsWith("place:") && k.epistemicStatus === "observed")
      .map((k) => k.topicKey.slice("place:".length)),
  );
  const unvisitedMoves = moveChoices.filter(
    (c) => c.targetLocationId && !observedPlaceIds.has(c.targetLocationId),
  );

  // Bias toward varied exploration: prefer newly unlocked places not yet observed
  let picked: AllowedTransition | undefined;
  const roll = rand();
  const localPool = [...interactChoices, ...activityChoices];
  const localThreshold = unvisitedMoves.length > 0 ? 0.45 : 0.6;
  if (localPool.length > 0 && (roll < localThreshold || moveChoices.length === 0)) {
    const freshLocal = localPool.filter((c) => !recentSummaries.has(c.label));
    const pool = freshLocal.length > 0 ? freshLocal : localPool;
    picked = pool[Math.floor(rand() * pool.length) % pool.length];
  } else if (moveChoices.length > 0) {
    const placeNameById = new Map(
      store.listPlaces({ personaId: safeId }).map((pl) => [pl.placeId, pl.name]),
    );
    const freshMoves = moveChoices.filter(
      (c) => !recentSummaries.has(`移动至「${placeNameById.get(c.targetLocationId!) || c.targetLocationId}」`),
    );
    const pool =
      unvisitedMoves.length > 0 && rand() < 0.75
        ? unvisitedMoves
        : freshMoves.length > 0
          ? freshMoves
          : moveChoices;
    picked = pool[Math.floor(rand() * pool.length) % pool.length];
  }
  if (!picked) {
    return { ok: false, reason: "NO_TRANSITION_AVAILABLE", snapshot: store.getSnapshot(safeId) };
  }

  let note: string | undefined;
  if (picked.kind === "interact" && picked.targetObjectId) {
    const notes = OBJECT_NATURAL_NOTES[picked.targetObjectId];
    if (notes && notes.length > 0) {
      note = notes[Math.floor(rand() * notes.length) % notes.length];
    } else {
      note = `随手照料了一下「${picked.label.replace(/^与「|」互动.*$/g, "")}」。`;
    }
  }

  const receipt = store.submitIntent({
    personaId: safeId,
    actionId: picked.actionId,
    targetLocationId: picked.targetLocationId,
    idempotencyKey: `life-step:${safeId}:${nowMs}:${crypto.randomBytes(2).toString("hex")}`,
    expectedFactToken: opp.factToken,
    ...(note ? { note } : {}),
  });

  return {
    ok: receipt.accepted,
    reason: receipt.reasonCode,
    receipt,
    snapshot: store.getSnapshot(safeId),
  };
}



type RawPlanDraftItem = {
  scheduledMinute: number;
  placeId: string;
  actionId: string;
  note: string;
  commitmentId?: string;
  notifyOnComplete?: boolean;
};

function emitKernelInvalidation(
  kernelStore: ReturnType<typeof getOrCreateKernelStore>,
  personaId: string,
  reason: string,
): void {
  const queueFn = (
    kernelStore as unknown as {
      queueInvalidation?: (personaId: string, factToken: string, reason: string) => number;
    }
  ).queueInvalidation;
  if (typeof queueFn === "function") {
    queueFn.call(kernelStore, personaId, kernelStore.ensurePresence(personaId).factToken, reason);
  }
}

function withPersonaActivityStore<T>(
  personaId: string,
  personasDir: string,
  fn: (actStore: EmaActivityStore) => T,
): T {
  const activeStore = getActiveActivityScheduler(personaId)?.store;
  if (activeStore) {
    try {
      return fn(activeStore);
    } catch (err) {
      if (!(err instanceof Error && /closed/i.test(err.message))) {
        throw err;
      }
    }
  }
  const dbPath = path.join(personasDir, personaId, "activities.sqlite");
  const actStore = new EmaActivityStore(dbPath);
  try {
    return fn(actStore);
  } finally {
    actStore.dispose();
  }
}

function syncDeliveredShareToActivityStore(
  safeId: string,
  personasDir: string,
  params: {
    world: string;
    channelId: string;
    intentId: string;
    activityId: string;
    loopId?: string | null;
    title: string;
    messagePreview: string;
    adapterMessageId?: string | null;
    nowMs: number;
  },
): void {
  const activitiesDbPath = path.join(personasDir, safeId, "activities.sqlite");
  const activeStore = getActiveActivityScheduler(safeId)?.store;
  const payload = {
    intentId: params.intentId,
    world: params.world,
    channelId: params.channelId,
    scope: params.channelId,
    activityId: params.activityId,
    loopId: params.loopId ?? null,
    momentKind: "life_snippet" as const,
    mood: "warm",
    title: params.title,
    messagePreview: params.messagePreview,
    diaryNote: params.messagePreview,
    adapterMessageId: params.adapterMessageId ?? null,
    nowMs: params.nowMs,
  };
  try {
    if (activeStore) {
      try {
        activeStore.commitProactiveDelivery(payload);
        return;
      } catch (err) {
        if (!(err instanceof Error && /closed/i.test(err.message))) {
          throw err;
        }
      }
    }
    if (!fs.existsSync(activitiesDbPath)) {
      return;
    }
    const actStore = new EmaActivityStore(activitiesDbPath);
    try {
      actStore.commitProactiveDelivery(payload);
    } finally {
      actStore.dispose();
    }
  } catch (err) {
    warnNonFatal("proactive-share:sync-activity-store", err);
  }
}

function safeReadPendingActionCommitments(
  personaId: string,
  personasDir: string,
  dayDate: string,
): OpenLoopRecord[] {
  const dbPath = path.join(personasDir, personaId, "activities.sqlite");
  try {
    const activeStore = getActiveActivityScheduler(personaId)?.store;
    const rows = activeStore
      ? activeStore.listActionCommitments({ limit: 100 })
      : readActivityCommitmentsSnapshot(dbPath, { limit: 100 });
    return rows.filter(
      (c) =>
        c.fulfilledAtMs === null &&
        (c.targetDayDate === dayDate || c.targetDayDate === null || c.targetDayDate === undefined),
    );
  } catch (err) {
    warnNonFatal("daily-plan:read-commitments", err);
    return [];
  }
}

function safeReadFulfilledActionCommitments(
  personaId: string,
  personasDir: string,
): OpenLoopRecord[] {
  const dbPath = path.join(personasDir, personaId, "activities.sqlite");
  try {
    const activeStore = getActiveActivityScheduler(personaId)?.store;
    if (activeStore) {
      return activeStore.listActionCommitments({
        onlyFulfilled: true,
        statuses: ["open", "followed_up"],
        limit: 10,
      });
    }
    return readActivityCommitmentsSnapshot(dbPath, { limit: 100 })
      .filter((c) => c.fulfilledAtMs !== null)
      .slice(0, 10);
  } catch (err) {
    warnNonFatal("proactive-share:read-fulfilled-commitments", err);
    return [];
  }
}

function readMorningPlanMemoryContext(personaDir: string): {
  memoryIndexNotes: string[];
  softThreadNotes: string[];
  memoNotes: string[];
} {
  const memoryIndexNotes: string[] = [];
  const softThreadNotes: string[] = [];
  const statePath = path.join(personaDir, "cognitive-state.json");
  if (fs.existsSync(statePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as Partial<CompanionCognitiveState>;
      if (Array.isArray(raw.memoryIndex)) {
        for (const item of raw.memoryIndex.slice(-5)) {
          if (item && (item.title || item.summary)) {
            const titlePart = item.title ? `${String(item.title).trim()}：` : "";
            const sumPart = item.summary ? String(item.summary).trim().slice(0, 140) : "";
            memoryIndexNotes.push(`${titlePart}${sumPart}`);
          }
        }
      }
      if (Array.isArray(raw.softThreads)) {
        for (const th of raw.softThreads.slice(-4)) {
          if (th && th.topic) {
            const ctxPart = th.context ? `（${String(th.context).trim().slice(0, 80)}）` : "";
            softThreadNotes.push(`${String(th.topic).trim()}${ctxPart}`);
          }
        }
      }
    } catch (err) {
      warnNonFatal("daily-plan:read-cognitive-state", err);
    }
  }

  const memoNotes: string[] = [];
  const memoDbPath = path.join(personaDir, "personal-memo.sqlite");
  if (fs.existsSync(memoDbPath)) {
    try {
      const snap = readPersonalMemoSnapshot(memoDbPath, { limit: 6 });
      for (const item of snap.items.slice(0, 6)) {
        const contentPart = item.content ? `：${item.content.trim().slice(0, 80)}` : "";
        memoNotes.push(`[${item.kind}/${item.status}] ${item.title}${contentPart}`);
      }
    } catch (err) {
      warnNonFatal("daily-plan:read-personal-memo", err);
    }
  }

  return { memoryIndexNotes, softThreadNotes, memoNotes };
}

const PLAN_ACTIVITY_ALLOWED_LOCATIONS: Record<string, string[] | undefined> = {
  "action:read_book": ["home-living-room", "study-desk", "bookshop", "balcony"],
  "action:journal": ["home-living-room", "study-desk"],
  "action:tidy_room": ["home-living-room", "study-desk", "kitchen"],
  "action:brew_tea": ["kitchen", "home-living-room", "balcony"],
  "action:stroll_square": ["lighthouse-square", "balcony"],
};

function isPlanItemPairValid(
  placeId: string,
  actionId: string,
  placesById: ReadonlyMap<string, WorldPlace>,
  objectsById: ReadonlyMap<string, WorldObject>,
  customActionsById: ReadonlyMap<string, { actionId: string; allowedLocations?: string[] }>,
): boolean {
  const place = placesById.get(placeId);
  if (!place || place.isPrivate) return false;
  if (!actionId || actionId === "action:sleep" || actionId === "action:wake_up" || actionId === "action:no_action") {
    return false;
  }
  if (actionId === "action:rest") return true;
  if (actionId.startsWith("interact:")) {
    const objId = actionId.slice("interact:".length);
    const obj = objectsById.get(objId);
    return Boolean(obj && obj.placeId === placeId);
  }
  if (actionId in PLAN_ACTIVITY_ALLOWED_LOCATIONS) {
    const allowed = PLAN_ACTIVITY_ALLOWED_LOCATIONS[actionId];
    return !allowed || allowed.includes(placeId);
  }
  const ca = customActionsById.get(actionId);
  if (ca) {
    return !ca.allowedLocations || ca.allowedLocations.includes(placeId);
  }
  return false;
}

function resolveCommitmentPlanAction(options: {
  store: ReturnType<typeof getOrCreateKernelStore>;
  personaId: string;
  commitment: OpenLoopRecord;
  places: ReadonlyArray<WorldPlace>;
  objects: ReadonlyArray<WorldObject>;
  customActions: ReadonlyArray<{ actionId: string; title: string; allowedLocations?: string[] }>;
}): { placeId: string; actionId: string; candidatePlaces: WorldPlace[] } | null {
  const { store, personaId, commitment, places, objects, customActions } = options;
  let candidatePlaces = store.resolvePlaceHintToCandidatePlaces(
    personaId,
    commitment.placeHint || commitment.summary,
  );
  if (candidatePlaces.length === 0 && commitment.placeHint && commitment.summary) {
    candidatePlaces = store.resolvePlaceHintToCandidatePlaces(personaId, commitment.summary);
  }
  const safePlaces = places.filter((p) => !p.isPrivate && p.placeId !== "private-storage");
  const orderedPlaces =
    candidatePlaces.length > 0
      ? candidatePlaces
      : [
          ...safePlaces.filter((p) => p.placeId === "lighthouse-square" || p.placeId === "balcony"),
          ...safePlaces,
        ];
  const chosenPlace = orderedPlaces[0];
  if (!chosenPlace) return null;

  const hintText = `${commitment.actionHint || ""} ${commitment.title} ${commitment.summary}`;
  const placeCustom = customActions.find(
    (ca) => Array.isArray(ca.allowedLocations) && ca.allowedLocations.includes(chosenPlace.placeId),
  );
  const placeObj = objects.find((o) => o.placeId === chosenPlace.placeId);

  let actionId = "action:rest";
  if (placeCustom) {
    actionId = placeCustom.actionId;
  } else if (
    /(读|书|看书|book|read)/i.test(hintText) &&
    PLAN_ACTIVITY_ALLOWED_LOCATIONS["action:read_book"]?.includes(chosenPlace.placeId)
  ) {
    actionId = "action:read_book";
  } else if (
    /(茶|咖啡|点心|喝|tea|brew)/i.test(hintText) &&
    PLAN_ACTIVITY_ALLOWED_LOCATIONS["action:brew_tea"]?.includes(chosenPlace.placeId)
  ) {
    actionId = "action:brew_tea";
  } else if (
    /(手账|日记|笔记|写|journal)/i.test(hintText) &&
    PLAN_ACTIVITY_ALLOWED_LOCATIONS["action:journal"]?.includes(chosenPlace.placeId)
  ) {
    actionId = "action:journal";
  } else if (
    /(整理|打扫|收拾|tidy)/i.test(hintText) &&
    PLAN_ACTIVITY_ALLOWED_LOCATIONS["action:tidy_room"]?.includes(chosenPlace.placeId)
  ) {
    actionId = "action:tidy_room";
  } else if (PLAN_ACTIVITY_ALLOWED_LOCATIONS["action:stroll_square"]?.includes(chosenPlace.placeId)) {
    actionId = "action:stroll_square";
  } else if (placeObj) {
    actionId = `interact:${placeObj.objectId}`;
  } else {
    for (const [actId, allowed] of Object.entries(PLAN_ACTIVITY_ALLOWED_LOCATIONS)) {
      if (!allowed || allowed.includes(chosenPlace.placeId)) {
        actionId = actId;
        break;
      }
    }
  }

  return { placeId: chosenPlace.placeId, actionId, candidatePlaces };
}

function pickFreePlanMinute(
  existingItems: ReadonlyArray<{ scheduledMinute: number }>,
  quietEndMin: number,
  quietStartMin: number,
): number {
  const startBase = Math.max(quietEndMin + 30, 8 * 60);
  const endBound = quietStartMin > startBase ? quietStartMin - 30 : 22 * 60;
  const preferredCandidates = [
    startBase + 30,
    startBase + 60,
    startBase + 120,
    startBase + 210,
    startBase + 330,
    startBase + 450,
    startBase,
  ];
  for (const cand of preferredCandidates) {
    const clamped = Math.max(startBase, Math.min(endBound, cand));
    if (existingItems.every((it) => Math.abs(it.scheduledMinute - clamped) >= 15)) {
      return clamped;
    }
  }
  for (let m = startBase; m <= endBound; m += 15) {
    if (existingItems.every((it) => Math.abs(it.scheduledMinute - m) >= 10)) {
      return m;
    }
  }
  for (let m = startBase; m <= endBound; m += 1) {
    if (existingItems.every((it) => it.scheduledMinute !== m)) {
      return m;
    }
  }
  return Math.min(endBound, startBase + 30);
}

function ensurePendingCommitmentsInPlanItems(options: {
  store: ReturnType<typeof getOrCreateKernelStore>;
  personaId: string;
  items: ReadonlyArray<RawPlanDraftItem>;
  pendingCommitments: ReadonlyArray<OpenLoopRecord>;
  quietEndMin: number;
  quietStartMin: number;
  places: ReadonlyArray<WorldPlace>;
  objects: ReadonlyArray<WorldObject>;
  customActions: ReadonlyArray<{ actionId: string; title: string; allowedLocations?: string[] }>;
}): RawPlanDraftItem[] {
  const result: RawPlanDraftItem[] = options.items.map((it) => ({ ...it }));
  if (options.pendingCommitments.length === 0) return result;

  const placesById = new Map(options.places.map((p) => [p.placeId, p]));
  const objectsById = new Map(options.objects.map((o) => [o.objectId, o]));
  const customActionsById = new Map(options.customActions.map((ca) => [ca.actionId, ca]));

  for (const commitment of options.pendingCommitments) {
    const existingIdx = result.findIndex((it) => it.commitmentId === commitment.id);
    if (existingIdx >= 0) {
      const existing = result[existingIdx]!;
      const valid = isPlanItemPairValid(
        existing.placeId,
        existing.actionId,
        placesById,
        objectsById,
        customActionsById,
      );
      if (valid) {
        if (existing.notifyOnComplete === undefined) {
          existing.notifyOnComplete = true;
        }
        continue;
      }
      const resolved = resolveCommitmentPlanAction({
        store: options.store,
        personaId: options.personaId,
        commitment,
        places: options.places,
        objects: options.objects,
        customActions: options.customActions,
      });
      if (resolved) {
        existing.placeId = resolved.placeId;
        existing.actionId = resolved.actionId;
        existing.notifyOnComplete = true;
        if (!existing.note) {
          existing.note = (commitment.actionHint ? `${commitment.title}：${commitment.actionHint}` : commitment.title).slice(0, 95);
        }
      }
      continue;
    }

    const resolved = resolveCommitmentPlanAction({
      store: options.store,
      personaId: options.personaId,
      commitment,
      places: options.places,
      objects: options.objects,
      customActions: options.customActions,
    });
    if (!resolved) continue;

    const noteText = (
      commitment.actionHint
        ? `${commitment.title}（${commitment.actionHint}）`
        : commitment.title
    ).slice(0, 95);

    const candidatePlaceIds = new Set(resolved.candidatePlaces.map((p) => p.placeId));
    const matchUnboundIdx = result.findIndex(
      (it) =>
        !it.commitmentId &&
        candidatePlaceIds.has(it.placeId) &&
        isPlanItemPairValid(it.placeId, it.actionId, placesById, objectsById, customActionsById) &&
        (it.note.includes(commitment.title) ||
          (commitment.actionHint ? it.note.includes(commitment.actionHint) : false)),
    );
    if (matchUnboundIdx >= 0) {
      result[matchUnboundIdx] = {
        ...result[matchUnboundIdx]!,
        commitmentId: commitment.id,
        notifyOnComplete: true,
      };
      continue;
    }

    const scheduledMinute = pickFreePlanMinute(result, options.quietEndMin, options.quietStartMin);
    const newItem: RawPlanDraftItem = {
      scheduledMinute,
      placeId: resolved.placeId,
      actionId: resolved.actionId,
      note: noteText,
      commitmentId: commitment.id,
      notifyOnComplete: true,
    };

    if (result.length >= 12) {
      let replaceableIdx = -1;
      for (let idx = result.length - 1; idx >= 0; idx -= 1) {
        if (!result[idx]?.commitmentId) {
          replaceableIdx = idx;
          break;
        }
      }
      if (replaceableIdx >= 0) {
        result.splice(replaceableIdx, 1, newItem);
      } else {
        result[result.length - 1] = newItem;
      }
    } else {
      result.push(newItem);
    }
  }

  return result;
}

const inFlightDailyPlans = new Map<string, Promise<DailyPlanRecord | null>>();

function parseTimeToMinute(raw: unknown, fallbackMinute: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.min(1439, Math.round(raw)));
  }
  if (typeof raw === "string") {
    const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
    if (m) {
      const hh = Number(m[1]);
      const mm = Number(m[2]);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) return hh * 60 + mm;
    }
  }
  return fallbackMinute;
}

function buildFallbackDailyPlanItems(
  store: ReturnType<typeof getOrCreateKernelStore>,
  quietEndMin: number,
  quietStartMin: number,
  personaId?: string,
  pendingCommitments: ReadonlyArray<OpenLoopRecord> = [],
): RawPlanDraftItem[] {
  const startBase = Math.max(quietEndMin + 30, 8 * 60);
  const endBound = quietStartMin > startBase ? quietStartMin - 30 : 22 * 60;
  const slots = [
    { offset: 0, placeId: "kitchen", actionId: "action:brew_tea", note: "清晨起床先泡一杯暖胃热茶，开启美好一天" },
    { offset: 90, placeId: "study-desk", actionId: "action:journal", note: "坐在书桌前在牛皮纸手账本上记录今日想法" },
    { offset: 180, placeId: "home-living-room", actionId: "interact:obj:window-plant", note: "给客厅窗台的绿植浇水松土" },
    { offset: 300, placeId: "lighthouse-square", actionId: "interact:obj:lighthouse-vane", note: "下午去灯塔广场散散步，抬头看看夜光风向标" },
    { offset: 420, placeId: "bookshop", actionId: "interact:obj:new-books-shelf", note: "逛逛街角书店的新书展示台，挑几本想读的短篇" },
    { offset: 570, placeId: "home-living-room", actionId: "interact:obj:piano", note: "傍晚回家在客厅弹一会旧钢琴放松" },
    { offset: 720, placeId: "balcony", actionId: "interact:obj:rattan-chair", note: "晚风微凉，坐在阳台藤椅上歇息片刻" },
  ];
  const places = store.listPlaces(personaId ? { personaId } : undefined);
  const publicIds = new Set(places.map((pl) => pl.placeId));
  const baseItems: RawPlanDraftItem[] = slots
    .filter((it) => publicIds.has(it.placeId))
    .map((it) => ({
      scheduledMinute: Math.min(endBound, startBase + it.offset),
      placeId: it.placeId,
      actionId: it.actionId,
      note: it.note,
    }));
  if (!personaId || pendingCommitments.length === 0) {
    return baseItems;
  }
  return ensurePendingCommitmentsInPlanItems({
    store,
    personaId,
    items: baseItems,
    pendingCommitments,
    quietEndMin,
    quietStartMin,
    places,
    objects: store.listObjects(undefined, { personaId }),
    customActions: store.listCustomActions(),
  });
}

export async function generateDailyWorldPlan(
  personaId: string,
  options: {
    globalCfg: EmaGlobalConfig;
    personasDir: string;
    runtime?: UseEmaRuntimeOptions;
    host?: WorkbenchHost;
    nowMs?: number;
    force?: boolean;
    explicitItems?: Array<{
      scheduledMinute?: number;
      time?: string;
      placeId: string;
      actionId: string;
      note?: string;
      commitmentId?: string;
      notifyOnComplete?: boolean;
    }>;
  },
): Promise<{
  ok: boolean;
  reason: string;
  usedModel: boolean;
  plan: DailyPlanRecord | null;
}> {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const presence = store.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, options.globalCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarker)) {
    return { ok: false, reason: "ACTOR_DISABLED_FAIL_CLOSED", usedModel: false, plan: null };
  }
  if (store.isKillSwitchDisabled("autonomous_cycle")) {
    return { ok: false, reason: "KILL_SWITCH_ACTIVE:autonomous_cycle", usedModel: false, plan: null };
  }

  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const dayDate = getLocalTimeParts(nowMs, sleepPolicy.timeZone).localTimeText.slice(0, 10);
  if (!options.force) {
    const existing = store.getDailyPlan(safeId, dayDate);
    if (existing) {
      return { ok: true, reason: "already_planned", usedModel: false, plan: existing };
    }
  }

  const flightKey = `${options.globalCfg.world.dataDir}:${safeId}:${dayDate}`;
  if (!options.force && inFlightDailyPlans.has(flightKey)) {
    const plan = await inFlightDailyPlans.get(flightKey)!;
    return { ok: Boolean(plan), reason: "joined_in_flight", usedModel: false, plan };
  }

  const run = async (): Promise<{ ok: boolean; reason: string; usedModel: boolean; plan: DailyPlanRecord | null }> => {
    if (options.explicitItems) {
      const normalized = options.explicitItems.map((it, idx) => ({
        scheduledMinute: parseTimeToMinute(it.scheduledMinute ?? it.time, 8 * 60 + idx * 90),
        placeId: it.placeId,
        actionId: it.actionId,
        note: it.note || "",
        ...(typeof it.commitmentId === "string" && it.commitmentId.trim()
          ? { commitmentId: it.commitmentId.trim() }
          : {}),
        ...(typeof it.notifyOnComplete === "boolean"
          ? { notifyOnComplete: it.notifyOnComplete }
          : {}),
      }));
      const plan = store.adjudicateAndSaveDailyPlan(safeId, dayDate, normalized, {
        source: "llm",
        model: "explicit-test",
        replace: options.force,
      });
      resolveOrPlanDailyJournalTime(safeId, { globalCfg: options.globalCfg, nowMs });
      return { ok: true, reason: "planned_explicit", usedModel: false, plan };
    }

    const personaDir = path.join(options.personasDir, safeId);
    const pendingCommitments = safeReadPendingActionCommitments(safeId, options.personasDir, dayDate);
    const memoryContext = readMorningPlanMemoryContext(personaDir);

    const naturalKey = `daily-plan:${safeId}:${dayDate}${options.force ? ":" + nowMs : ""}`;
    const budget = store.tryConsumeTaskBudget({
      naturalKey,
      taskType: "autonomous_life",
      personaId: safeId,
      delta: { textAttempts: 1, inputTokens: 1400, outputTokens: 450, contextItems: 1 },
    });
    if (!budget.allowed) {
      const fb = store.adjudicateAndSaveDailyPlan(
        safeId,
        dayDate,
        buildFallbackDailyPlanItems(
          store,
          sleepPolicy.quietHoursEndMinute,
          sleepPolicy.quietHoursStartMinute,
          safeId,
          pendingCommitments,
        ),
        { source: "fallback", replace: options.force },
      );
      resolveOrPlanDailyJournalTime(safeId, { globalCfg: options.globalCfg, nowMs });
      return { ok: true, reason: `fallback_budget:${budget.reasonCode}`, usedModel: false, plan: fb };
    }

    const places = store.listPlaces({ personaId: safeId });
    const objects = store.listObjects(undefined, { personaId: safeId });
    const customActions = store.listCustomActions();
    const persona = getPersona(safeId, options.personasDir, options.globalCfg);
    const charName =
      persona?.parsed?.persona?.persona?.display_name ||
      persona?.parsed?.persona?.persona?.name ||
      safeId;
    const snap = store.getSnapshot(safeId);

    const recentWindowMs = 48 * 3600_000;
    const recentlyUnlockedPlaceIds = new Set<string>();
    const olderUnlockedPlaceIds = new Set<string>();
    for (const evt of snap.recentEvents) {
      if (evt.kind === "place_unlocked") {
        if (nowMs - evt.occurredAt <= recentWindowMs) {
          recentlyUnlockedPlaceIds.add(evt.locationId);
        } else {
          olderUnlockedPlaceIds.add(evt.locationId);
        }
      }
    }
    for (const ep of snap.explorationProgress ?? []) {
      if (ep.unlockedAt !== null) {
        if (nowMs - ep.unlockedAt <= recentWindowMs) {
          recentlyUnlockedPlaceIds.add(ep.targetId);
        } else {
          olderUnlockedPlaceIds.add(ep.targetId);
        }
      }
    }
    const isRecentlyUnlockedPlace = (pl: (typeof places)[number]): boolean => {
      if (recentlyUnlockedPlaceIds.has(pl.placeId)) return true;
      if (
        pl.discoveredBy === safeId &&
        pl.scope !== "residence" &&
        !olderUnlockedPlaceIds.has(pl.placeId)
      ) {
        return true;
      }
      return false;
    };

    const pendingExpandSlotIds = new Set(
      snap.proposals
        .filter((pr) => pr.status === "pending" && pr.suggestedActionId.startsWith("expand:"))
        .map((pr) => pr.suggestedActionId.slice(7)),
    );
    const publicNonResidenceCount = store
      .listPlaces()
      .filter((pl) => pl.scope !== "residence").length;
    const candidateExpandSlots =
      !store.isKillSwitchDisabled("world_evolution") && publicNonResidenceCount < 30
        ? store
            .listDiscoverableSlots()
            .filter((s) => !pendingExpandSlotIds.has(s.slotId))
        : [];

    const wakeStr = `${String(Math.floor(sleepPolicy.quietHoursEndMinute / 60)).padStart(2, "0")}:${String(sleepPolicy.quietHoursEndMinute % 60).padStart(2, "0")}`;
    const sleepStr = `${String(Math.floor(sleepPolicy.quietHoursStartMinute / 60)).padStart(2, "0")}:${String(sleepPolicy.quietHoursStartMinute % 60).padStart(2, "0")}`;

    const commitmentPromptLines =
      pendingCommitments.length > 0
        ? pendingCommitments.map((c) => {
            let candidates = store.resolvePlaceHintToCandidatePlaces(
              safeId,
              c.placeHint || c.summary,
            );
            if (candidates.length === 0 && c.placeHint && c.summary) {
              candidates = store.resolvePlaceHintToCandidatePlaces(safeId, c.summary);
            }
            const candidateLabel =
              candidates.length > 0
                ? candidates
                    .slice(0, 5)
                    .map((p) => `${p.placeId}（${p.name}）`)
                    .join("、")
                : "可从可用地点中选择合适去处";
            const actionPart = c.actionHint ? `｜动作线索：${c.actionHint}` : "";
            return `- commitmentId="${c.id}"｜约定：${c.title}（${c.summary}）${actionPart}｜推荐候选 placeId：${candidateLabel}｜"notifyOnComplete": true`;
          })
        : ["- 暂无今日待履约的特别约定"];

    const recentMemoryLines = [
      ...memoryContext.memoryIndexNotes.map((m) => `- [近期回忆] ${m}`),
      ...memoryContext.softThreadNotes.map((t) => `- [软线索] ${t}`),
      ...memoryContext.memoNotes.map((n) => `- [备忘录] ${n}`),
    ];

    const prompt = [
      `你是「${charName}」。今天是 ${dayDate}，你刚在清醒时段（${wakeStr}–${sleepStr}）规划今天的日常世界安排。`,
      `为了体现你的真实性格与生活感，请一次性从下方世界系统提供的地点、物品与动作白名单中挑选 6~7 件今天想做的小事（涵盖室内起居与户外散步/书店），给出具体时间（HH:MM）和简短生动的中文心情/做法。`,
      `你选择后将由世界内核裁决合法性并按时间自动执行。`,
      `### 今日待履约的约定（来自近期聊天记忆，请务必优先安排到今日日程并在对应 item 中保留 "commitmentId" 与 "notifyOnComplete": true）`,
      commitmentPromptLines.join("\n"),
      `### 近期聊天记忆与软线索`,
      recentMemoryLines.join("\n") || "- 暂无近期聊天记忆与软线索",
      `### 可用地点（placeId）`,
      places
        .map(
          (pl) =>
            `- ${pl.placeId}: ${pl.name}（${pl.description}）${isRecentlyUnlockedPlace(pl) ? " [新发现·可以去逛逛]" : ""}`,
        )
        .join("\n"),
      `### 可交互物品（actionId = interact:<objectId>，必须在对应 placeId 使用）`,
      objects.map((o) => `- interact:${o.objectId} @ ${o.placeId} — ${o.name}（${o.stateText}）`).join("\n"),
      `### 可选通用/自定义活动（actionId）`,
      [
        `- action:read_book（地点: home-living-room, study-desk, bookshop, balcony）`,
        `- action:journal（地点: home-living-room, study-desk）`,
        `- action:tidy_room（地点: home-living-room, study-desk, kitchen）`,
        `- action:brew_tea（地点: kitchen, home-living-room, balcony）`,
        `- action:stroll_square（地点: lighthouse-square, balcony）`,
        ...customActions.map((ca) => `- ${ca.actionId}: ${ca.title}`),
      ].join("\n"),
      `### 当前目标`,
      snap.goals.filter((g) => g.status === "active").map((g) => `- ${g.title}`).join("\n") || "- 暂无特殊目标",
      ...(candidateExpandSlots.length > 0
        ? [
            `### 可选大世界探索/拓建插槽（如今天有兴趣前往或开辟新地点，可在 JSON 可选字段 "expansionProposal" 中提出 1 条提案，不选则省略）`,
            candidateExpandSlots
              .slice(0, 8)
              .map((s) => `- ${s.slotId}: ${s.label}（${s.teaser}）`)
              .join("\n"),
          ]
        : []),
      `同时可在 "journalTime" 字段可选规划今晚 20:00 后（睡前）发送每日配图手账的时间（HH:MM），不填则按默认晚间作息安排。`,
      `### 严格输出 JSON（不要额外解释）`,
      candidateExpandSlots.length > 0
        ? `{"plan":[{"time":"08:30","placeId":"kitchen","actionId":"action:brew_tea","note":"泡一壶暖茶开启今天"}],"journalTime":"20:45","expansionProposal":{"slotId":"可选slotId","title":"提案标题","reason":"简短理由"}}`
        : `{"plan":[{"time":"08:30","placeId":"kitchen","actionId":"action:brew_tea","note":"泡一壶暖茶开启今天"}],"journalTime":"20:45"}`,
    ].join("\n\n");

    try {
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir: options.personasDir,
        effectiveCfg: options.globalCfg,
        runtime: options.runtime,
        host: options.host,
        prompt,
        sessionTitle: `${charName} · 晨间今日日程规划`,
        budgetTrack: "essential",
        budgetSummary: `晨间每日日程规划 (${dayDate})`,
      });
      const text = llmRes.text.trim();
      const candidates: string[] = [text];
      const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (fence?.[1]) candidates.push(fence[1].trim());
      const fbIdx = text.indexOf("{");
      const lbIdx = text.lastIndexOf("}");
      if (fbIdx >= 0 && lbIdx > fbIdx) candidates.push(text.slice(fbIdx, lbIdx + 1));

      let parsedPlan: Array<{
        time?: string;
        scheduledMinute?: number;
        placeId?: string;
        actionId?: string;
        note?: string;
        commitmentId?: string;
        notifyOnComplete?: boolean;
      }> | null = null;
      let parsedJournalTime: string | undefined;
      let parsedExpansionProposal: { slotId?: string; title?: string; reason?: string } | null = null;
      for (const c of candidates) {
        try {
          const obj = JSON.parse(c) as {
            plan?: unknown;
            journalTime?: unknown;
            expansionProposal?: unknown;
          };
          if (Array.isArray(obj?.plan) && obj.plan.length > 0) {
            parsedPlan = obj.plan as Array<{
              time?: string;
              scheduledMinute?: number;
              placeId?: string;
              actionId?: string;
              note?: string;
              commitmentId?: string;
              notifyOnComplete?: boolean;
            }>;
            if (typeof obj.journalTime === "string" && obj.journalTime.trim()) {
              parsedJournalTime = obj.journalTime.trim();
            }
            if (obj.expansionProposal && typeof obj.expansionProposal === "object" && !Array.isArray(obj.expansionProposal)) {
              const ep = obj.expansionProposal as { slotId?: unknown; title?: unknown; reason?: unknown };
              if (typeof ep.slotId === "string" && ep.slotId.trim()) {
                parsedExpansionProposal = {
                  slotId: ep.slotId.trim(),
                  title: typeof ep.title === "string" ? ep.title.trim() : undefined,
                  reason: typeof ep.reason === "string" ? ep.reason.trim() : undefined,
                };
              }
            }
            break;
          }
        } catch {
          // try next
        }
      }

      if (parsedPlan && parsedPlan.length > 0) {
        const normalizedRaw: RawPlanDraftItem[] = parsedPlan.map((it, idx) => {
          const commitmentId =
            typeof it.commitmentId === "string" && it.commitmentId.trim()
              ? it.commitmentId.trim()
              : undefined;
          const notifyOnComplete =
            typeof it.notifyOnComplete === "boolean"
              ? it.notifyOnComplete
              : commitmentId
                ? true
                : undefined;
          return {
            scheduledMinute: parseTimeToMinute(it.scheduledMinute ?? it.time, 8 * 60 + idx * 90),
            placeId: String(it.placeId || ""),
            actionId: String(it.actionId || ""),
            note: String(it.note || ""),
            ...(commitmentId ? { commitmentId } : {}),
            ...(notifyOnComplete !== undefined ? { notifyOnComplete } : {}),
          };
        });
        const normalized = ensurePendingCommitmentsInPlanItems({
          store,
          personaId: safeId,
          items: normalizedRaw,
          pendingCommitments,
          quietEndMin: sleepPolicy.quietHoursEndMinute,
          quietStartMin: sleepPolicy.quietHoursStartMinute,
          places,
          objects,
          customActions,
        });
        const plan = store.adjudicateAndSaveDailyPlan(safeId, dayDate, normalized, {
          source: "llm",
          model: llmRes.modelId || "penguin-go",
          replace: options.force,
        });
        if (plan.items.some((it) => it.status === "pending")) {
          if (parsedExpansionProposal?.slotId) {
            const matchedSlot = candidateExpandSlots.find(
              (s) => s.slotId === parsedExpansionProposal!.slotId,
            );
            if (matchedSlot && !pendingExpandSlotIds.has(matchedSlot.slotId)) {
              store.createProposal({
                personaId: safeId,
                title: parsedExpansionProposal.title || `探索「${matchedSlot.label}」`,
                suggestedActionId: `expand:${matchedSlot.slotId}`,
                targetLocationId: matchedSlot.anchorPlaceId,
                reason: parsedExpansionProposal.reason || matchedSlot.teaser,
              });
            }
          }
          const parsedMin = parsedJournalTime ? parseTimeToMinute(parsedJournalTime, -1) : -1;
          const win = resolveEveningJournalWindow(sleepPolicy);
          resolveOrPlanDailyJournalTime(safeId, {
            globalCfg: options.globalCfg,
            nowMs,
            ...(parsedMin >= win.minMinute && parsedMin <= win.maxMinute
              ? { preferredMinute: parsedMin, forceUpdate: true, reason: "morning_llm_plan" }
              : {}),
          });
          return { ok: true, reason: "planned_by_llm", usedModel: true, plan };
        }
      }
    } catch (err) {
      warnNonFatal("daily-plan:llm-fallback", err);
    }

    const fb = store.adjudicateAndSaveDailyPlan(
      safeId,
      dayDate,
      buildFallbackDailyPlanItems(
        store,
        sleepPolicy.quietHoursEndMinute,
        sleepPolicy.quietHoursStartMinute,
        safeId,
        pendingCommitments,
      ),
      { source: "fallback", replace: options.force },
    );
    resolveOrPlanDailyJournalTime(safeId, { globalCfg: options.globalCfg, nowMs });
    return { ok: true, reason: "planned_fallback", usedModel: false, plan: fb };
  };

  const p = run().then((r) => r.plan);
  if (!options.force) {
    inFlightDailyPlans.set(flightKey, p);
  }
  try {
    const plan = await p;
    const finalPlan = plan ?? store.getDailyPlan(safeId, dayDate);
    return {
      ok: Boolean(finalPlan),
      reason: finalPlan?.source === "llm" ? "planned_by_llm" : "planned_fallback",
      usedModel: finalPlan?.source === "llm",
      plan: finalPlan,
    };
  } finally {
    if (inFlightDailyPlans.get(flightKey) === p) {
      inFlightDailyPlans.delete(flightKey);
    }
  }
}

const inFlightDailyJournals = new Map<string, Promise<TriggerDailyJournalShareResult | void>>();
const inFlightCommitmentShares = new Map<string, Promise<TriggerProactiveWorldShareResult | void>>();

export function executeScheduledDailyStepOrLifeStep(
  personaId: string,
  options: {
    globalCfg: EmaGlobalConfig;
    personasDir: string;
    runtime?: UseEmaRuntimeOptions;
    host?: WorkbenchHost;
    worldHub?: SharedWorldHub;
    nowMs?: number;
    ignoreQuietHours?: boolean;
    allowBackgroundDailyPlan?: boolean;
    allowBackgroundDailyJournal?: boolean;
  },
): {
  ok: boolean;
  reason: string;
  planItemId?: string;
  receipt?: CommitReceipt;
  snapshot: KernelSnapshot;
  dailyJournalPromise?: Promise<TriggerDailyJournalShareResult | void>;
  commitmentSharePromise?: Promise<TriggerProactiveWorldShareResult | void>;
} {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const presence = store.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, options.globalCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarker)) {
    return { ok: false, reason: "ACTOR_DISABLED_FAIL_CLOSED", snapshot: store.getSnapshot(safeId) };
  }
  if (presence.posture === "sleeping") {
    return { ok: false, reason: "ACTOR_SLEEPING_LOCKED", snapshot: store.getSnapshot(safeId) };
  }
  if (store.isKillSwitchDisabled("autonomous_cycle")) {
    return { ok: false, reason: "KILL_SWITCH_ACTIVE:autonomous_cycle", snapshot: store.getSnapshot(safeId) };
  }
  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const { minuteOfDay, localTimeText } = getLocalTimeParts(nowMs, sleepPolicy.timeZone);
  const inQuiet = isMinuteInQuietHours(
    minuteOfDay,
    sleepPolicy.quietHoursStartMinute,
    sleepPolicy.quietHoursEndMinute,
  );
  if (!options.ignoreQuietHours && inQuiet) {
    return { ok: false, reason: "QUIET_HOURS_ACTIVE", snapshot: store.getSnapshot(safeId) };
  }

  const dayDate = localTimeText.slice(0, 10);
  const dailyJournal = resolveOrPlanDailyJournalTime(safeId, {
    globalCfg: options.globalCfg,
    nowMs,
  });
  let dailyJournalPromise: Promise<TriggerDailyJournalShareResult | void> | undefined;
  const journalFlightKey = `${options.globalCfg.world.dataDir}:${safeId}:${dayDate}`;
  if (
    options.allowBackgroundDailyJournal !== false &&
    minuteOfDay >= 1200 &&
    minuteOfDay >= dailyJournal.scheduledMinute &&
    dailyJournal.status === "planned" &&
    !inQuiet
  ) {
    if (!inFlightDailyJournals.has(journalFlightKey)) {
      const jp = triggerDailyJournalShare(safeId, {
        globalCfg: options.globalCfg,
        personasDir: options.personasDir,
        runtime: options.runtime,
        host: options.host,
        worldHub: options.worldHub ?? options.runtime?.worldHub,
        nowMs,
        trigger: "idle_wakeup",
      })
        .catch((err) => warnNonFatal("life-loop:daily-journal", err))
        .finally(() => {
          if (inFlightDailyJournals.get(journalFlightKey) === jp) {
            inFlightDailyJournals.delete(journalFlightKey);
          }
        });
      inFlightDailyJournals.set(journalFlightKey, jp);
    }
    dailyJournalPromise = inFlightDailyJournals.get(journalFlightKey);
  }

  const plan = store.getDailyPlan(safeId, dayDate);
  if (!plan && options.allowBackgroundDailyPlan && !inQuiet) {
    void generateDailyWorldPlan(safeId, {
      globalCfg: options.globalCfg,
      personasDir: options.personasDir,
      runtime: options.runtime,
      nowMs,
    }).catch((err) => warnNonFatal("life-loop:bg-daily-plan", err));
  }

  const completeAcceptedPlanItem = (
    item: NonNullable<typeof plan>["items"][number],
    actRcpt: CommitReceipt,
  ): Promise<TriggerProactiveWorldShareResult | void> | undefined => {
    store.markDailyPlanItemCompleted(safeId, dayDate, item.itemId, actRcpt.factToken);
    if (!item.commitmentId) return undefined;

    const commitmentId = item.commitmentId;
    const fulfilledSummary = actRcpt.event?.summary || item.note;
    try {
      withPersonaActivityStore(safeId, options.personasDir, (actStore) => {
        actStore.markCommitmentFulfilled(commitmentId, {
          eventId: actRcpt.event?.eventId,
          summary: fulfilledSummary,
          nowMs,
        });
      });
    } catch (err) {
      warnNonFatal("life-loop:mark-commitment-fulfilled", err);
    }

    if (item.notifyOnComplete === false || options.allowBackgroundDailyJournal === false) {
      return undefined;
    }

    const shareFlightKey = `${options.globalCfg.world.dataDir}:${safeId}:${commitmentId}`;
    if (!inFlightCommitmentShares.has(shareFlightKey)) {
      const sp = triggerProactiveWorldShare(safeId, {
        globalCfg: options.globalCfg,
        personasDir: options.personasDir,
        runtime: options.runtime,
        host: options.host,
        worldHub: options.worldHub ?? options.runtime?.worldHub,
        nowMs,
        force: true,
        naturalKey: `commitment-fulfill:${commitmentId}`,
        commitmentContext: {
          loopId: commitmentId,
          title: item.note,
          fulfilledSummary,
        },
      })
        .then((res) => {
          if (res.status === "delivered") {
            try {
              withPersonaActivityStore(safeId, options.personasDir, (actStore) => {
                actStore.resolveCommitmentById(commitmentId, Date.now());
              });
            } catch (err) {
              warnNonFatal("life-loop:resolve-commitment", err);
            }
          }
          return res;
        })
        .catch((err) => warnNonFatal("life-loop:commitment-share", err))
        .finally(() => {
          if (inFlightCommitmentShares.get(shareFlightKey) === sp) {
            inFlightCommitmentShares.delete(shareFlightKey);
          }
        });
      inFlightCommitmentShares.set(shareFlightKey, sp);
    }
    return inFlightCommitmentShares.get(shareFlightKey);
  };

  const dueItem = plan?.items.find(
    (it) => it.status === "pending" && it.scheduledMinute <= minuteOfDay,
  );
  if (dueItem) {
    if (presence.currentLocationId !== dueItem.placeId) {
      const hops = findShortestPublicPath(
        store.listPlaces({ personaId: safeId }),
        presence.currentLocationId,
        dueItem.placeId,
      );
      if (hops.length > 0) {
        let cur = store.ensurePresence(safeId);
        let lastRcpt: CommitReceipt | undefined;
        for (const hop of hops) {
          lastRcpt = store.submitIntent({
            personaId: safeId,
            actionId: `move:${hop}`,
            targetLocationId: hop,
            idempotencyKey: `plan-move:${dueItem.itemId}:${hop}:${nowMs}`,
            expectedFactToken: cur.factToken,
            note: `按今日日程前往，准备：${dueItem.note}`.slice(0, 120),
          });
          if (!lastRcpt.accepted) break;
          cur = store.ensurePresence(safeId);
        }
        cur = store.ensurePresence(safeId);
        if (cur.currentLocationId === dueItem.placeId) {
          const actRcpt = store.submitIntent({
            personaId: safeId,
            actionId: dueItem.actionId,
            idempotencyKey: `plan-exec:${dueItem.itemId}:${nowMs}`,
            expectedFactToken: cur.factToken,
            note: dueItem.note,
          });
          let commitmentSharePromise: Promise<TriggerProactiveWorldShareResult | void> | undefined;
          if (actRcpt.accepted) {
            commitmentSharePromise = completeAcceptedPlanItem(dueItem, actRcpt);
          } else if (actRcpt.reasonCode !== "ACTOR_SLEEPING_LOCKED" && actRcpt.reasonCode !== "ACTOR_DISABLED_FAIL_CLOSED") {
            store.markDailyPlanItemRejected(safeId, dayDate, dueItem.itemId, actRcpt.reasonCode || "EXECUTION_REJECTED");
          }
          return {
            ok: actRcpt.accepted,
            reason: actRcpt.accepted ? "daily_plan_executed" : actRcpt.reasonCode,
            planItemId: dueItem.itemId,
            receipt: actRcpt,
            snapshot: store.getSnapshot(safeId),
            ...(dailyJournalPromise ? { dailyJournalPromise } : {}),
            ...(commitmentSharePromise ? { commitmentSharePromise } : {}),
          };
        }
        return {
          ok: Boolean(lastRcpt?.accepted),
          reason: "daily_plan_moving",
          planItemId: dueItem.itemId,
          receipt: lastRcpt,
          snapshot: store.getSnapshot(safeId),
          ...(dailyJournalPromise ? { dailyJournalPromise } : {}),
        };
      }
    } else {
      const actRcpt = store.submitIntent({
        personaId: safeId,
        actionId: dueItem.actionId,
        idempotencyKey: `plan-exec:${dueItem.itemId}:${nowMs}`,
        expectedFactToken: presence.factToken,
        note: dueItem.note,
      });
      let commitmentSharePromise: Promise<TriggerProactiveWorldShareResult | void> | undefined;
      if (actRcpt.accepted) {
        commitmentSharePromise = completeAcceptedPlanItem(dueItem, actRcpt);
      } else if (actRcpt.reasonCode !== "ACTOR_SLEEPING_LOCKED" && actRcpt.reasonCode !== "ACTOR_DISABLED_FAIL_CLOSED") {
        store.markDailyPlanItemRejected(safeId, dayDate, dueItem.itemId, actRcpt.reasonCode || "EXECUTION_REJECTED");
      }
      return {
        ok: actRcpt.accepted,
        reason: actRcpt.accepted ? "daily_plan_executed" : actRcpt.reasonCode,
        planItemId: dueItem.itemId,
        receipt: actRcpt,
        snapshot: store.getSnapshot(safeId),
        ...(dailyJournalPromise ? { dailyJournalPromise } : {}),
        ...(commitmentSharePromise ? { commitmentSharePromise } : {}),
      };
    }
  }

  const lifeRes = performDeterministicLifeStep(safeId, options);
  return {
    ...lifeRes,
    ...(dailyJournalPromise ? { dailyJournalPromise } : {}),
  };
}

export function resolveEffectivePersonaSleepPolicy(
  personaId: string,
  globalCfg: EmaGlobalConfig,
): QuietPolicyConfig {
  const safeId = assertSafeId(personaId, "personaId");
  const cfgPolicy = globalCfg.activities?.personas?.[safeId]?.quietPolicy || {};
  const stored = readStoredSleepScheduleOverride(safeId, globalCfg);
  return validateQuietPolicyConfig({
    ...DEFAULT_QUIET_POLICY,
    ...cfgPolicy,
    ...stored,
  });
}

function findShortestPublicPath(
  places: Array<{ placeId: string; isPrivate: boolean; connections: string[] }>,
  fromId: string,
  targetId: string,
): string[] {
  if (fromId === targetId) return [];
  const placeMap = new Map(places.map((p) => [p.placeId, p]));
  const visited = new Set<string>([fromId]);
  const parent = new Map<string, string>();
  const queue: string[] = [fromId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === targetId) {
      const hops: string[] = [];
      let curr: string | undefined = targetId;
      while (curr && curr !== fromId) {
        hops.push(curr);
        curr = parent.get(curr);
      }
      return hops.reverse();
    }
    const p = placeMap.get(cur);
    if (!p) continue;
    for (const next of p.connections) {
      const nextPlace = placeMap.get(next);
      if (nextPlace && !nextPlace.isPrivate && !visited.has(next)) {
        visited.add(next);
        parent.set(next, cur);
        queue.push(next);
      }
    }
  }
  return [];
}

export async function syncActorSleepScheduleTransition(
  personaId: string,
  options: {
    inQuietHours: boolean;
    nowMs?: number;
    globalCfg: EmaGlobalConfig;
    personasDir: string;
    coordinator?: EmaMicroDreamCoordinator | null;
    forceSleepDream?: boolean;
  },
): Promise<{
  ok: boolean;
  action: "entered_sleep" | "already_sleeping" | "woke_up" | "awake_noop" | "skipped_disabled";
  dreamTriggered: boolean;
  snapshot: KernelSnapshot;
}> {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const presence = store.ensurePresence(safeId);
  const disabledMarkerPath = path.join(getAgentStateDir(safeId, options.globalCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarkerPath)) {
    return {
      ok: false,
      action: "skipped_disabled",
      dreamTriggered: false,
      snapshot: store.getSnapshot(safeId),
    };
  }

  const policy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const { minuteOfDay, localTimeText } = getLocalTimeParts(nowMs, policy.timeZone);
  const localDay = localTimeText.slice(0, 10);
  const wrapsMidnight = policy.quietHoursStartMinute > policy.quietHoursEndMinute;
  const anchorMs =
    wrapsMidnight && minuteOfDay < policy.quietHoursEndMinute ? nowMs - 24 * 3600_000 : nowMs;
  const sleepCycleAnchorDay = getLocalTimeParts(anchorMs, policy.timeZone).localTimeText.slice(0, 10);

  if (options.inQuietHours) {
    let changed = false;
    let cur = store.ensurePresence(safeId);
    const sleepLocId = store.resolveSleepLocationId(safeId);
    if (cur.currentLocationId !== sleepLocId) {
      const hops = findShortestPublicPath(store.listPlaces({ personaId: safeId }), cur.currentLocationId, sleepLocId);
      for (const hop of hops) {
        const moveRcpt = store.submitIntent({
          personaId: safeId,
          actionId: `move:${hop}`,
          targetLocationId: hop,
          idempotencyKey: `sleep-move:${safeId}:${localDay}:${nowMs}:${hop}`,
          expectedFactToken: cur.factToken,
        });
        if (!moveRcpt.accepted) break;
        cur = store.ensurePresence(safeId);
        changed = true;
      }
    }

    if (cur.currentLocationId === sleepLocId && cur.posture !== "sleeping") {
      const sleepRcpt = store.submitIntent({
        personaId: safeId,
        actionId: "action:sleep",
        idempotencyKey: `sleep-enter:${safeId}:${localDay}:${nowMs}`,
        expectedFactToken: cur.factToken,
        note: "夜深了，回卧室上床安心入睡并整理今日记忆",
      });
      if (sleepRcpt.accepted) {
        changed = true;
      }
    }

    let dreamTriggered = false;
    const dreamKey = `sleep_dream_day:${safeId}`;
    const lastDreamDay = store.getMeta(dreamKey);
    if (options.coordinator && (options.forceSleepDream || lastDreamDay !== sleepCycleAnchorDay)) {
      try {
        const chat = getPersonaChatState(safeId, options.personasDir);
        if (chat.worldRouteSessionId) {
          await options.coordinator.triggerD0(chat.worldRouteSessionId, { forceSyncAgentsMd: true });
        }
        await options.coordinator.triggerD1({ force: false });
        store.setMeta(dreamKey, sleepCycleAnchorDay);
        dreamTriggered = true;
      } catch (err) {
        warnNonFatal("sleep-transition:micro-dream", err);
      }
    }

    return {
      ok: true,
      action: changed ? "entered_sleep" : "already_sleeping",
      dreamTriggered,
      snapshot: store.getSnapshot(safeId),
    };
  }

  // Daytime / wake transition
  if (presence.posture === "sleeping") {
    store.submitIntent({
      personaId: safeId,
      actionId: "action:wake_up",
      idempotencyKey: `sleep-wake:${safeId}:${localDay}:${nowMs}`,
      expectedFactToken: presence.factToken,
      note: "清晨醒来，准备开启新的一天",
    });
    if (options.coordinator) {
      void generateDailyWorldPlan(safeId, {
        globalCfg: options.globalCfg,
        personasDir: options.personasDir,
        nowMs,
      }).catch((err) => warnNonFatal("wake-up:daily-plan", err));
    }
    return {
      ok: true,
      action: "woke_up",
      dreamTriggered: false,
      snapshot: store.getSnapshot(safeId),
    };
  }

  return {
    ok: true,
    action: "awake_noop",
    dreamTriggered: false,
    snapshot: store.getSnapshot(safeId),
  };
}

export async function runAutonomousWorldCycle(
  personaId: string,
  options: RunAutonomousWorldCycleOptions = {},
): Promise<RunAutonomousWorldCycleResult> {
  const safeId = assertSafeId(personaId, "personaId");
  const { effectiveCfg, personasDir } = resolveEffectiveConfig(options);
  const kernelStore = getOrCreateKernelStore(effectiveCfg);
  const presence = kernelStore.ensurePresence(safeId);
  if (!presence.enabled) {
    throw new Error(
      `ACTOR_DISABLED_FAIL_CLOSED: 角色 "${safeId}" 当前处于禁用状态，拒绝执行自主世界循环。`,
    );
  }
  if (kernelStore.isKillSwitchDisabled("autonomous_cycle")) {
    throw new Error("KILL_SWITCH_ACTIVE:autonomous_cycle");
  }

  const cycleId =
    options.cycleKey?.trim() ||
    `cycle_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
  const naturalKey = `auto-cycle:${safeId}:${cycleId}`;
  const lease = kernelStore.tryAcquireExecution(naturalKey, 1, 120_000, Date.now());
  if (!lease.admitted || !lease.tokenId) {
    throw new Error(`EXECUTION_GUARD_BLOCKED: ${lease.reasonCode}`);
  }
  const tokenId = lease.tokenId;

  try {
    const needsModelCall = options.explicitChoices === undefined;
    const taskBudget = kernelStore.tryConsumeTaskBudget({
      naturalKey,
      taskType: "autonomous_life",
      personaId: safeId,
      delta: {
        textAttempts: needsModelCall ? 1 : 0,
        inputTokens: needsModelCall ? 1200 : 0,
        outputTokens: needsModelCall ? 250 : 0,
        contextItems: 1,
      },
    });
    if (!taskBudget.allowed) {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        ok: false,
        personaId: safeId,
        cycleId,
        choicesApplied: 0,
        authorityDelta: 0,
        reasonCode: taskBudget.reasonCode,
        receipts: [],
        snapshot: kernelStore.getSnapshot(safeId),
      };
    }
    const initialOpportunity = kernelStore.computeDecisionOpportunity(safeId);
    const persona = getPersona(safeId, personasDir, effectiveCfg);
    const charName =
      persona?.parsed?.persona?.persona?.display_name ||
      persona?.parsed?.persona?.persona?.name ||
      safeId;

    let choices: AutonomousWorldChoiceInput[] | null = null;
    if (options.explicitChoices !== undefined) {
      choices = [...options.explicitChoices];
    } else {
      const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, effectiveCfg);
      const { minuteOfDay, localTimeText } = getLocalTimeParts(Date.now(), sleepPolicy.timeZone);
      const inQuietNow = isMinuteInQuietHours(
        minuteOfDay,
        sleepPolicy.quietHoursStartMinute,
        sleepPolicy.quietHoursEndMinute,
      );
      const prompt = buildL2ActorPolicyPrompt({
        charName,
        manifestXml: kernelStore.buildContextManifestXml(safeId),
        allowedTransitions: initialOpportunity.allowedTransitions,
      }) + (inQuietNow ? `\n\n[作息提示] 当前本地时间为 ${localTimeText}，已进入夜间睡眠时段，如白名单中有前往「书房与书桌」或 "action:sleep"，请优先回卧室入睡休息。` : "");
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir,
        effectiveCfg,
        runtime: options.runtime,
        host: options.host,
        provider: options.provider,
        modelId: options.modelId,
        projectId: options.projectId,
        prompt,
        sessionTitle: `${charName} · L2 自主世界决策`,
        budgetTrack: "essential",
        budgetSummary: `L2 自主世界决策 (${cycleId})`,
      });
      choices = parseModelAutonomousChoices(llmRes.text);
    }

    if (!choices || choices.length === 0) {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        ok: false,
        personaId: safeId,
        cycleId,
        choicesApplied: 0,
        authorityDelta: 0,
        reasonCode: "invalid_model_choice",
        receipts: [],
        snapshot: kernelStore.getSnapshot(safeId),
      };
    }

    const receipts: CommitReceipt[] = [];
    let currentFactToken = initialOpportunity.factToken;
    let currentGeneration = initialOpportunity.runtimeGeneration;
    let totalAuthorityDelta = 0;
    let failedInvalidChoice = false;

    for (let i = 0; i < choices.length; i++) {
      const choice = choices[i];
      if (!choice || typeof choice.actionId !== "string" || !choice.actionId.trim()) {
        failedInvalidChoice = true;
        break;
      }

      const stepOpportunity = kernelStore.computeDecisionOpportunity(safeId);
      const matched = stepOpportunity.allowedTransitions.find(
        (t) =>
          t.actionId === choice.actionId.trim() &&
          (!choice.targetLocationId || t.targetLocationId === choice.targetLocationId.trim()) &&
          (!choice.targetObjectId || t.targetObjectId === choice.targetObjectId.trim()),
      );
      if (!matched) {
        failedInvalidChoice = true;
        break;
      }

      const receipt = kernelStore.submitIntent({
        personaId: safeId,
        opportunityId: stepOpportunity.opportunityId,
        actionId: matched.actionId,
        targetLocationId: choice.targetLocationId?.trim() || matched.targetLocationId,
        targetObjectId: choice.targetObjectId?.trim() || matched.targetObjectId,
        goalId: choice.goalId?.trim(),
        idempotencyKey: `${naturalKey}:step:${i + 1}`,
        expectedFactToken: currentFactToken,
        expectedGeneration: currentGeneration,
        note: choice.note?.trim(),
      });
      receipts.push(receipt);

      if (!receipt.accepted) {
        failedInvalidChoice = true;
        break;
      }

      currentFactToken = receipt.factToken;
      currentGeneration = receipt.runtimeGeneration;
      totalAuthorityDelta += receipt.authorityDelta;
    }

    kernelStore.settleExecution(tokenId, "completed", Date.now());
    const choicesApplied = receipts.filter((r) => r.accepted).length;

    return {
      ok: !failedInvalidChoice,
      personaId: safeId,
      cycleId,
      choicesApplied,
      authorityDelta: failedInvalidChoice && choicesApplied === 0 ? 0 : totalAuthorityDelta,
      ...(failedInvalidChoice ? { reasonCode: "invalid_model_choice" } : {}),
      receipts,
      snapshot: kernelStore.getSnapshot(safeId),
    };
  } catch (err) {
    kernelStore.settleExecution(tokenId, "delivery_unknown", Date.now());
    throw err;
  }
}

function resolveMostRecentQQC2CChannel(effectiveCfg: EmaGlobalConfig): string | null {
  const qqDbPath = effectiveCfg.world.qqbot?.dbPath;
  if (!qqDbPath || !fs.existsSync(qqDbPath)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(qqDbPath, { readOnly: true });
    const row = db
      .prepare(
        `SELECT channel_id FROM channels
         WHERE channel_id LIKE 'qqbot:c2c:%'
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .get() as { channel_id?: string } | undefined;
    return typeof row?.channel_id === "string" && row.channel_id.trim()
      ? row.channel_id.trim()
      : null;
  } catch (err) {
    warnNonFatal("autonomous-life:qqbot-channel-lookup", err);
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

function stripInternalIdsAndFormatting(raw: string): string {
  const parsed = parseCompanionChatReply(raw, { allowSilent: true });
  const base = (parsed.text || parsed.action || raw || "").trim();
  return base
    .replace(/\b(?:fact|evt|act|goal|prop|rcpt|opp|exec)_[a-zA-Z0-9_-]+\b/g, "")
    .replace(/\bobj:[a-zA-Z0-9_-]+\b/g, "")
    .replace(/<\/?(?:OS|Action|KernelRealityManifest|[^>\s]+)[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildProactiveLifeSharePrompt(options: {
  charName: string;
  protagonistName: string;
  manifestXml: string;
  events: ReadonlyArray<KernelCommittedEvent>;
  interactedObjects: ReadonlyArray<WorldObject>;
  bilibiliKnowledge: ReadonlyArray<KernelKnowledgeEntry>;
  placeNamesById: ReadonlyMap<string, string>;
  fulfilledCommitments?: ReadonlyArray<{ loopId: string; title: string; fulfilledSummary: string }>;
}): string {
  const eventsLines =
    options.events.length > 0
      ? options.events
          .map((e) => {
            const placeName = options.placeNamesById.get(e.locationId) || "当前房间";
            return `- 在「${placeName}」：${e.summary}`;
          })
          .join("\n")
      : "- 今日暂未记录具体新事件（请自然打个简短招呼，不编造未做过的事）";

  const objectsLines =
    options.interactedObjects.length > 0
      ? options.interactedObjects
          .map((o) => `- ${o.name}：${o.stateText}`)
          .join("\n")
      : "- 无特定互动物件";

  const bilibiliLines =
    options.bilibiliKnowledge.length > 0
      ? options.bilibiliKnowledge
          .map((k) => `- [${k.epistemicStatus}] ${k.statement}`)
          .join("\n")
      : "- 暂无 B站 感知记录";

  const fulfilledLines =
    options.fulfilledCommitments && options.fulfilledCommitments.length > 0
      ? options.fulfilledCommitments
          .map((c) => `- 约定「${c.title}」：${c.fulfilledSummary}`)
          .join("\n")
      : "";

  return [
    `## 主动 QQ 日常分享`,
    `你是「${options.charName}」，想在 QQ 私聊里自然地跟「${options.protagonistName}」分享你今天在生活世界里做过的事、去过的地方、照料过的小物件或刷到的 B站 见闻。`,
    ``,
    options.manifestXml,
    ``,
    ...(fulfilledLines
      ? [
          `### 今日刚刚兑现的约定（请在消息中自然顺口提起已做完的事与感受）`,
          fulfilledLines,
          ``,
        ]
      : []),
    `### 今日真实已提交事件（仅可提及以下真实经历）`,
    eventsLines,
    ``,
    `### 今日互动或观察到的物件状态`,
    objectsLines,
    ``,
    `<BilibiliHonestyBoundary>`,
    `以下是角色在 B站 感知到的真实条目及其 [证据级别: ...]（title_only=仅看标题，metadata_only=仅看元信息/简介，frames=看过关键帧画面，audio_clip=听过音频片段）。`,
    `若证据级别为 title_only 或 metadata_only，严禁声称「看完了视频」「画面很精彩」或「听过里面的声音/配音」，只能诚实提及「刷到过标题」或「看了简介」。`,
    bilibiliLines,
    `</BilibiliHonestyBoundary>`,
    ``,
    `### 写作要求`,
    `1. 语气温暖、像真人在 QQ 里随口聊起今天的小事，不用括号动作描写；分享日常或 B站见闻时，先抛一个最有趣的钩子或一句真情实感（15～45 字），把细节留给对方接话后再聊，避免一次把背景、简介、道理和提问全部倾倒完。`,
    `2. 只能描述上方列出的真实事件、物件状态与 B站 见闻，严禁编造没去过的地方或没做过的事。`,
    `3. 严禁泄露任何内部 ID、token、XML 标签或系统术语（如 fact_、evt_、obj: 等）。`,
    `4. 直接输出要发送给对方的中文消息文本。`,
  ].join("\n");
}

export interface SharedActivitySchedulerGateResult {
  allow: boolean;
  reason?: string;
}

export function checkSharedActivitySchedulerGate(params: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  channelId: string;
  nowMs: number;
  activityId: string;
  reason: string;
  ignoreQuietHours?: boolean;
}): SharedActivitySchedulerGateResult {
  const safeId = assertSafeId(params.personaId, "personaId");
  const channelId = params.channelId.trim();
  if (!channelId) {
    return { allow: true };
  }

  const activeStore = getActiveActivityScheduler(safeId)?.store;
  const activitiesDbPath = path.join(params.personasDir, safeId, "activities.sqlite");
  if (!activeStore && !fs.existsSync(activitiesDbPath)) {
    return { allow: true };
  }

  const basePolicy: QuietPolicyConfig = validateQuietPolicyConfig({
    ...DEFAULT_QUIET_POLICY,
    ...(params.globalCfg.activities?.personas?.[safeId]?.quietPolicy || {}),
    ...readStoredSleepScheduleOverride(safeId, params.globalCfg),
  });
  const effectivePolicy: QuietPolicyConfig = params.ignoreQuietHours
    ? {
        ...basePolicy,
        quietHoursStartMinute: 0,
        quietHoursEndMinute: 0,
      }
    : basePolicy;

  const { dayStartMs, dayEndMs } = getLocalTimeParts(params.nowMs, effectivePolicy.timeZone);
  const route = { world: "qqbot", channelId, scope: channelId };

  let stats: ReturnType<EmaActivityStore["getDeliveryStats"]> | null = null;
  try {
    if (activeStore) {
      try {
        stats = activeStore.getDeliveryStats(dayStartMs, dayEndMs, route);
      } catch (err) {
        if (!(err instanceof Error && /closed/i.test(err.message))) {
          throw err;
        }
      }
    }
    if (!stats && fs.existsSync(activitiesDbPath)) {
      stats = readActivityStoreSnapshot(
        activitiesDbPath,
        dayStartMs,
        dayEndMs,
        route,
      ).deliveryStats;
    }
  } catch (err) {
    warnNonFatal("shared-activity-gate:read-delivery-stats", err);
  }

  if (!stats) {
    return { allow: true };
  }

  const decision = evaluateQuietPolicy({
    intent: {
      id: "shared_gate",
      activityId: params.activityId,
      kind: "proactive_message",
      world: "qqbot",
      channelId,
      scope: channelId,
      mood: "warm",
      title: "",
      message: "",
      diaryNote: "",
      reason: params.reason,
    },
    nowMs: params.nowMs,
    sentTodayCount: stats.personaSentTodayCount,
    lastSentAtMs: stats.targetLastSentAtMs,
    consecutiveUnansweredCount: stats.targetUnansweredStreak,
    lastUserInboundAtMs: stats.targetLastInboundAtMs,
    policy: effectivePolicy,
  });

  if (!decision.allow) {
    let reasonCode = decision.reason;
    if (decision.reason.startsWith("daily_cap_reached")) {
      reasonCode = "SHARED_DAILY_CAP_REACHED";
    } else if (decision.reason.startsWith("cooldown_active")) {
      reasonCode = "SHARED_COOLDOWN_ACTIVE";
    } else if (
      decision.reason.startsWith("unanswered_suppressed") ||
      decision.reason.startsWith("max_consecutive_unanswered")
    ) {
      reasonCode = "SHARED_UNANSWERED_SUPPRESSED";
    } else if (decision.reason === "quiet_hours") {
      reasonCode = "QUIET_HOURS_ACTIVE";
    }
    return { allow: false, reason: reasonCode };
  }

  return { allow: true };
}

/**
 * Proactive QQ Life-Share Engine:
 * Evaluates proactive candidates via the S4-B Decision Plane (preferences, 7d pause, quiet hours,
 * businessNaturalKey dedup, shadow mode), guards against duplicate spam via `ExecutionGuard` &
 * 7-dim task budget, drafts a grounded QQ message with `<BilibiliHonestyBoundary>`, delivers via
 * `deliverProactiveIntentToWorld`, and records reply outcome + `chat-session.json`.
 */
export async function triggerProactiveWorldShare(
  personaId: string,
  options: TriggerProactiveWorldShareOptions = {},
): Promise<TriggerProactiveWorldShareResult> {
  const safeId = assertSafeId(personaId, "personaId");
  const { effectiveCfg, personasDir } = resolveEffectiveConfig(options);
  const kernelStore = getOrCreateKernelStore(effectiveCfg);

  const sharePresence = kernelStore.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, effectiveCfg), ".ema_disabled");
  if (!sharePresence.enabled || fs.existsSync(disabledMarker)) {
    return { status: "abstained", reason: "actor_disabled" };
  }
  if (sharePresence.posture === "sleeping") {
    return { status: "abstained", reason: "ACTOR_SLEEPING_LOCKED" };
  }

  if (
    !options.shadowOnly &&
    (kernelStore.isKillSwitchDisabled("proactive_outbound") ||
      kernelStore.isKillSwitchDisabled("qq_proactive") ||
      kernelStore.isKillSwitchDisabled("proactive_candidate"))
  ) {
    return { status: "abstained", reason: "kill_switch_blocked" };
  }

  const nowMs = options.nowMs ?? Date.now();
  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, effectiveCfg);
  const lifeSharePref = kernelStore
    .getProactivePreferences(safeId)
    .find((p) => p.category === "life_share");
  if (
    !options.shadowOnly &&
    lifeSharePref &&
    (!lifeSharePref.enabled || (lifeSharePref.pausedUntilMs !== null && lifeSharePref.pausedUntilMs > nowMs))
  ) {
    return {
      status: "abstained",
      reason: lifeSharePref.pauseReason || "CATEGORY_DISABLED",
    };
  }
  const { minuteOfDay: shareMinuteOfDay } = getLocalTimeParts(nowMs, sleepPolicy.timeZone);
  const computedInQuiet = isMinuteInQuietHours(
    shareMinuteOfDay,
    sleepPolicy.quietHoursStartMinute,
    sleepPolicy.quietHoursEndMinute,
  );
  const effectiveQuietHours =
    options.isQuietHours === true ||
    ((options.commitmentContext !== undefined || options.isQuietHours === undefined) &&
      computedInQuiet);
  if (!options.shadowOnly && effectiveQuietHours) {
    return { status: "abstained", reason: "QUIET_HOURS_ACTIVE" };
  }

  const dbFulfilledCommitments = safeReadFulfilledActionCommitments(safeId, personasDir);
  const fulfilledItemsForPrompt: Array<{ loopId: string; title: string; fulfilledSummary: string }> = [];
  const seenCommitmentIds = new Set<string>();
  if (options.commitmentContext?.loopId) {
    seenCommitmentIds.add(options.commitmentContext.loopId);
    fulfilledItemsForPrompt.push(options.commitmentContext);
  }
  for (const c of dbFulfilledCommitments) {
    if (!seenCommitmentIds.has(c.id)) {
      seenCommitmentIds.add(c.id);
      fulfilledItemsForPrompt.push({
        loopId: c.id,
        title: c.title,
        fulfilledSummary: c.fulfilledSummary || c.summary,
      });
    }
  }

  let todayEvents = kernelStore.listTodayCommittedEvents(safeId, nowMs, sleepPolicy.timeZone);
  if (
    options.force &&
    !options.shadowOnly &&
    todayEvents.length === 0 &&
    fulfilledItemsForPrompt.length === 0
  ) {
    performDeterministicLifeStep(safeId, {
      globalCfg: effectiveCfg,
      personasDir,
      nowMs,
      ignoreQuietHours: true,
    });
    todayEvents = kernelStore.listTodayCommittedEvents(safeId, nowMs, sleepPolicy.timeZone);
  }
  const pendingProposals = kernelStore
    .listProposals(safeId)
    .filter((p) => p.status === "pending" || p.status === "rescheduled");
  const activeGoals = kernelStore.listGoals(safeId).filter((g) => g.status === "active");

  if (
    !options.shadowOnly &&
    todayEvents.length === 0 &&
    pendingProposals.length === 0 &&
    activeGoals.length === 0 &&
    fulfilledItemsForPrompt.length === 0 &&
    !options.force
  ) {
    return { status: "no_candidate", reason: "no_committed_events_today" };
  }

  const channelId =
    options.channelId?.trim() || resolveMostRecentQQC2CChannel(effectiveCfg) || "";
  if (!options.shadowOnly && !channelId) {
    return { status: "no_channel", reason: "NO_QQBOT_C2C_CHANNEL" };
  }

  const shouldCheckSharedCooldown =
    !options.shadowOnly &&
    Boolean(channelId) &&
    (!options.force || options.respectSchedulerCooldown === true);
  if (shouldCheckSharedCooldown) {
    const gate = checkSharedActivitySchedulerGate({
      personaId: safeId,
      personasDir,
      globalCfg: effectiveCfg,
      channelId,
      nowMs,
      activityId: "proactive_world_share",
      reason: "life_share",
      ignoreQuietHours: options.isQuietHours === false,
    });
    if (!gate.allow) {
      return {
        status: "abstained",
        reason: gate.reason,
        channelId,
        eventsUsed: todayEvents,
      };
    }
  }

  const evaluation = kernelStore.evaluateAndRecordProactiveCandidates(safeId, {
    nowMs,
    shadowOnly: options.shadowOnly,
    channelId: channelId || "qq",
    isQuietHours: options.isQuietHours ?? (options.commitmentContext !== undefined ? computedInQuiet : undefined),
  });

  if (options.shadowOnly && evaluation.admittedCandidate === null) {
    return {
      status: "shadow",
      evaluation,
      channelId: channelId || "qq",
      eventsUsed: todayEvents,
    };
  }

  let admittedCandidate = evaluation.admittedCandidate;
  let isManualForceShare = false;
  if (!admittedCandidate) {
    const suppressDecision = evaluation.decisions.find((d) => d.decision === "suppress");
    if (suppressDecision) {
      return {
        status: "abstained",
        reason: suppressDecision.reasonCode,
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    }
    if ((options.force || fulfilledItemsForPrompt.length > 0) && !options.shadowOnly) {
      isManualForceShare = Boolean(options.force);
      const firstFulfilled = fulfilledItemsForPrompt[0];
      const fallbackEv = todayEvents[0] || kernelStore.getSnapshot(safeId).recentEvents[0];
      const fallbackTitle =
        firstFulfilled?.title ||
        fallbackEv?.summary ||
        `当前在「${kernelStore.getSnapshot(safeId).opportunity.currentLocation.name}」轻声陪伴`;
      admittedCandidate = evaluation.candidates[0] || {
        candidateId: `cand_${firstFulfilled ? "commit" : "manual"}_${nowMs.toString(36)}`,
        personaId: safeId,
        category: "life_share",
        dayDate: getLocalTimeParts(nowMs, sleepPolicy.timeZone).localTimeText.slice(0, 10),
        sourceType: "committed_event",
        sourceId: firstFulfilled?.loopId || fallbackEv?.eventId || "manual_share",
        sourceDigest: firstFulfilled ? `commit:${firstFulfilled.loopId}` : "manual",
        businessNaturalKey: firstFulfilled
          ? `commitment_fulfill|${safeId}|${firstFulfilled.loopId}`
          : `manual|${safeId}|${nowMs}`,
        title: fallbackTitle,
        reason: firstFulfilled ? "约定完成主动分享" : "用户手动触发主动分享",
        status: "admitted",
        createdAt: nowMs,
      };
    } else if (evaluation.candidates.length === 0) {
      return {
        status: "no_candidate",
        reason: "no_committed_events_today",
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    } else if (evaluation.decisions.some((d) => d.decision === "deduplicate")) {
      return {
        status: "abstained",
        reason: "execution_guard_blocked:BUSINESS_NATURAL_KEY_DUPLICATE",
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    } else {
      return {
        status: "abstained",
        reason: evaluation.decisions[0]?.reasonCode || "PROACTIVE_SUPPRESSED",
        evaluation,
        channelId: channelId || undefined,
        eventsUsed: todayEvents,
      };
    }
  }

  const naturalKey =
    options.naturalKey?.trim() ||
    (isManualForceShare
      ? `proactive-qq-manual:${safeId}:${nowMs}:${crypto.randomBytes(2).toString("hex")}`
      : `proactive-qq-share:${safeId}:${admittedCandidate.businessNaturalKey}`);

  const lease = kernelStore.tryAcquireExecution(naturalKey, 1, 120_000, nowMs);
  if (!lease.admitted || !lease.tokenId) {
    return {
      status: "abstained",
      reason: `execution_guard_blocked:${lease.reasonCode}`,
      channelId,
      eventsUsed: todayEvents,
      evaluation,
      admittedCandidate,
    };
  }
  const tokenId = lease.tokenId;

  try {
    const needsModelCall = !options.explicitMessage?.trim();
    const taskBudget = kernelStore.tryConsumeTaskBudget({
      naturalKey,
      taskType: "proactive_candidate",
      personaId: safeId,
      delta: {
        textAttempts: needsModelCall ? 1 : 0,
        inputTokens: needsModelCall ? 1000 : 0,
        outputTokens: needsModelCall ? 200 : 0,
        contextItems: 1,
      },
    });
    if (!taskBudget.allowed) {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        status: "abstained",
        reason: `task_budget_blocked:${taskBudget.reasonCode}`,
        channelId,
        eventsUsed: todayEvents,
        evaluation,
        admittedCandidate,
      };
    }

    const snap = kernelStore.getSnapshot(safeId);
    const placeNamesById = new Map<string, string>(
      snap.places.map((p) => [p.placeId, p.name]),
    );
    const eventLocations = new Set(todayEvents.map((e) => e.locationId));
    const interactedObjects = snap.allPublicObjects.filter(
      (obj) =>
        obj.lastInteractedBy === safeId ||
        (obj.interactionCount > 0 && eventLocations.has(obj.placeId)),
    );
    const bilibiliKnowledge = kernelStore
      .listKnowledge(safeId)
      .filter((k) => k.topicKey.startsWith("bilibili:"));

    const persona = getPersona(safeId, personasDir, effectiveCfg);
    const charName =
      persona?.parsed?.persona?.persona?.display_name ||
      persona?.parsed?.persona?.persona?.name ||
      safeId;
    const protagonistName = persona?.profile?.owner || "主人";

    let message = "";
    if (options.explicitMessage?.trim()) {
      message = stripInternalIdsAndFormatting(options.explicitMessage);
    } else {
      const prompt = buildProactiveLifeSharePrompt({
        charName,
        protagonistName,
        manifestXml: kernelStore.buildContextManifestXml(safeId),
        events: todayEvents,
        interactedObjects,
        bilibiliKnowledge,
        placeNamesById,
        fulfilledCommitments: fulfilledItemsForPrompt,
      });
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir,
        effectiveCfg,
        runtime: options.runtime,
        host: options.host,
        provider: options.provider,
        modelId: options.modelId,
        projectId: options.projectId,
        prompt,
        sessionTitle: `${charName} · 主动 QQ 生活分享`,
        budgetTrack: "leisure",
        budgetSummary: `主动 QQ 生活分享 (${channelId})`,
      });
      message = stripInternalIdsAndFormatting(llmRes.text);
    }

    if (!message) {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        status: "abstained",
        reason: "empty_share_message",
        channelId,
        eventsUsed: todayEvents,
        evaluation,
        admittedCandidate,
      };
    }

    const worldHub =
      options.worldHub ??
      options.runtime?.worldHub ??
      getOrCreateSharedWorldHub({ configPath: effectiveCfg.configPath });

    const intent: ProactiveIntent = {
      id: `share_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`,
      activityId: "proactive_world_share",
      kind: "proactive_message",
      scope: channelId,
      world: "qqbot",
      channelId,
      mood: "warm",
      title: admittedCandidate.title || "今日生活分享",
      message,
      diaryNote: message,
      reason: admittedCandidate.category,
    };

    const delivery = await deliverProactiveIntentToWorld(
      safeId,
      intent,
      worldHub,
      personasDir,
      effectiveCfg,
      nowMs,
    );

    if (delivery.status === "delivered") {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      kernelStore.recordProactiveReplyOutcome(
        safeId,
        admittedCandidate.category,
        "sent",
        nowMs,
      );
      const latestChat = getPersonaChatState(safeId, personasDir);
      const nowIso = new Date().toISOString();
      latestChat.messages.push({
        id: delivery.adapterMessageId || `msg_share_${Date.now()}`,
        role: "companion",
        speaker: safeId,
        text: message,
        at: nowIso,
        world: "qqbot",
        channel: channelId,
      });
      latestChat.updatedAt = nowIso;
      writeChatSessionAtomic(path.join(personasDir, safeId), latestChat);
      emitKernelInvalidation(kernelStore, safeId, "chat_updated");

      syncDeliveredShareToActivityStore(safeId, personasDir, {
        world: "qqbot",
        channelId,
        intentId: intent.id,
        activityId: intent.activityId,
        loopId: fulfilledItemsForPrompt[0]?.loopId ?? null,
        title: intent.title,
        messagePreview: message,
        adapterMessageId: delivery.adapterMessageId ?? null,
        nowMs,
      });

      if (fulfilledItemsForPrompt.length > 0) {
        try {
          withPersonaActivityStore(safeId, personasDir, (actStore) => {
            const resolvedAtMs = Date.now();
            for (const item of fulfilledItemsForPrompt) {
              actStore.resolveCommitmentById(item.loopId, resolvedAtMs);
            }
          });
        } catch (err) {
          warnNonFatal("proactive-share:resolve-commitments", err);
        }
      }

      return {
        status: "delivered",
        channelId,
        message,
        delivery,
        eventsUsed: todayEvents,
        evaluation,
        admittedCandidate,
      };
    }

    if (delivery.status === "abstained") {
      kernelStore.settleExecution(tokenId, "failed", Date.now());
      return {
        status: "abstained",
        reason: delivery.reason,
        channelId,
        message,
        delivery,
        eventsUsed: todayEvents,
        evaluation,
        admittedCandidate,
      };
    }

    kernelStore.settleExecution(tokenId, "delivery_unknown", Date.now());
    return {
      status: "failed",
      reason: delivery.reason,
      channelId,
      message,
      delivery,
      eventsUsed: todayEvents,
      evaluation,
      admittedCandidate,
    };
  } catch (err) {
    kernelStore.settleExecution(tokenId, "delivery_unknown", Date.now());
    throw err;
  }
}


function formatMinuteLabel(minute: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(minute)));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

export function resolveEveningJournalWindow(sleepPolicy: QuietPolicyConfig): {
  minMinute: number;
  maxMinute: number;
} {
  const minMinute = 1200; // 20:00
  const quietStart = sleepPolicy.quietHoursStartMinute;
  if (quietStart < 1200) {
    return { minMinute, maxMinute: 1365 };
  }
  const maxMinute =
    quietStart <= 1215
      ? Math.max(1200, quietStart - 5)
      : Math.min(quietStart - 15, 1365);
  return { minMinute, maxMinute };
}

export interface ResolveDailyJournalTimeOptions {
  globalCfg: EmaGlobalConfig;
  nowMs?: number;
  preferredMinute?: number;
  forceUpdate?: boolean;
  reason?: string;
}

export interface ResolveDailyJournalTimeResult extends DailyJournalRecord {
  timeLabel: string;
  minMinute: number;
  maxMinute: number;
}

export function resolveOrPlanDailyJournalTime(
  personaId: string,
  options: ResolveDailyJournalTimeOptions,
): ResolveDailyJournalTimeResult {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const dayDate = getLocalTimeParts(nowMs, sleepPolicy.timeZone).localTimeText.slice(0, 10);
  const { minMinute, maxMinute } = resolveEveningJournalWindow(sleepPolicy);

  const existing = store.getDailyJournal(safeId, dayDate);
  if (existing && !options.forceUpdate) {
    return {
      ...existing,
      timeLabel: formatMinuteLabel(existing.scheduledMinute),
      minMinute,
      maxMinute,
    };
  }

  let scheduledMinute: number;
  if (typeof options.preferredMinute === "number" && Number.isFinite(options.preferredMinute)) {
    const upper =
      options.forceUpdate && sleepPolicy.quietHoursStartMinute >= 1200
        ? Math.max(minMinute, sleepPolicy.quietHoursStartMinute - 1)
        : options.forceUpdate
          ? 1439
          : maxMinute;
    scheduledMinute = Math.max(minMinute, Math.min(upper, Math.round(options.preferredMinute)));
  } else {
    const low = Math.min(maxMinute, Math.max(1200, 1205));
    const high = Math.max(low, Math.min(maxMinute, 1305));
    const hash = crypto
      .createHash("sha256")
      .update(`${safeId}:${dayDate}`)
      .digest()
      .readUInt32BE(0);
    scheduledMinute = low + (hash % (high - low + 1));
  }

  const record = store.upsertDailyJournalSchedule(
    safeId,
    dayDate,
    scheduledMinute,
    options.reason || "evening_auto",
    nowMs,
  );
  return {
    ...record,
    timeLabel: formatMinuteLabel(record.scheduledMinute),
    minMinute,
    maxMinute,
  };
}

export interface TriggerDailyJournalShareOptions {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  worldHub?: SharedWorldHub;
  host?: WorkbenchHost;
  provider?: string;
  modelId?: string;
  projectId?: string;
  channelId?: string;
  force?: boolean;
  respectSchedulerCooldown?: boolean;
  ignoreQuietHours?: boolean;
  nowMs?: number;
  trigger?: "idle_wakeup" | "manual_test";
  explicitDraft?: {
    title?: string;
    shareText?: string;
    imagePrompt?: string;
  };
}

export interface TriggerDailyJournalShareResult {
  status: "delivered" | "abstained" | "skipped" | "no_channel" | "failed";
  reason?: string;
  dayDate: string;
  channelId?: string;
  journal: DailyJournalRecord | null;
  delivery?: DeliverIntentOutcome;
  budgetDecision?: BudgetAuthorizationDecision;
}

function readTodayCognitiveInsights(
  personaDir: string,
  dayDate: string,
  timeZone: string,
): { memoryNotes: string[]; threadNotes: string[] } {
  const statePath = path.join(personaDir, "cognitive-state.json");
  if (!fs.existsSync(statePath)) {
    return { memoryNotes: [], threadNotes: [] };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as Partial<CompanionCognitiveState>;
    const isTodayIso = (iso?: string): boolean => {
      if (!iso) return false;
      const ts = Date.parse(iso);
      if (!Number.isFinite(ts)) return false;
      return getLocalTimeParts(ts, timeZone).localTimeText.slice(0, 10) === dayDate;
    };

    const threadNotes: string[] = [];
    if (Array.isArray(raw.softThreads)) {
      for (const th of raw.softThreads) {
        if (th && isTodayIso(th.updatedAt) && th.topic) {
          threadNotes.push(`${th.topic}（${String(th.context || "").slice(0, 60)}）`);
        }
      }
    }
    if (Array.isArray(raw.commonGround?.explored)) {
      for (const cg of raw.commonGround.explored) {
        if (cg && isTodayIso(cg.updatedAt) && cg.summary) {
          threadNotes.push(`${cg.dimension}：${cg.summary.slice(0, 60)}`);
        }
      }
    }

    const memoryNotes: string[] = [];
    if (Array.isArray(raw.memoryIndex) && raw.memoryIndex.length > 0 && isTodayIso(raw.updatedAt)) {
      for (const item of raw.memoryIndex.slice(-3)) {
        if (item?.summary) {
          memoryNotes.push(`${item.title ? item.title + "：" : ""}${item.summary.slice(0, 100)}`);
        }
      }
    }

    return {
      memoryNotes: memoryNotes.slice(0, 4),
      threadNotes: threadNotes.slice(0, 4),
    };
  } catch {
    return { memoryNotes: [], threadNotes: [] };
  }
}

function sanitizeJournalShareText(raw: string): string {
  const cleaned = stripInternalIdsAndFormatting(raw)
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= 95) return cleaned;
  return cleaned.slice(0, 92).replace(/[，、；,;\s]+$/, "") + "。";
}

function parseJournalDraftJson(
  rawText: string,
  fallbackTitle: string,
  isAtori: boolean,
): { title: string; shareText: string; imagePrompt: string } | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const candidates: string[] = [trimmed];
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) candidates.push(fenceMatch[1].trim());
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  const defaultAppearance = isAtori
    ? "Atori, a cute anime girl with chestnut-brown shoulder-length hair, small red side ribbon, warm reddish-amber eyes, white sailor-collar blouse with red bow tie, navy pleated skirt"
    : "a warm anime companion in cozy casual indoor attire";

  for (const cand of candidates) {
    try {
      const obj = JSON.parse(cand) as Record<string, unknown>;
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
      const rawShare = typeof obj.shareText === "string" ? obj.shareText : "";
      const shareText = sanitizeJournalShareText(rawShare);
      if (!shareText) continue;
      const title =
        (typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : fallbackTitle)
          .replace(/[\r\n]+/g, " ")
          .slice(0, 28);
      const rawPrompt =
        typeof obj.imagePrompt === "string" && obj.imagePrompt.trim()
          ? obj.imagePrompt.trim()
          : `Warm Japanese slice-of-life watercolor journal illustration of ${defaultAppearance} enjoying a quiet cozy evening moment`;
      const imagePrompt =
        isAtori && !/atori|chestnut|sailor/i.test(rawPrompt)
          ? `${defaultAppearance}, ${rawPrompt}`
          : rawPrompt;
      return { title, shareText, imagePrompt };
    } catch {
      // try next candidate
    }
  }
  return null;
}

function buildDailyJournalSelectionPrompt(options: {
  safeId: string;
  charName: string;
  protagonistName: string;
  dayDate: string;
  manifestXml: string;
  events: ReadonlyArray<KernelCommittedEvent>;
  completedPlanNotes: ReadonlyArray<string>;
  chatExcerpts: ReadonlyArray<string>;
  memoryNotes: ReadonlyArray<string>;
  threadNotes: ReadonlyArray<string>;
  bilibiliKnowledge: ReadonlyArray<KernelKnowledgeEntry>;
  placeNamesById: ReadonlyMap<string, string>;
}): string {
  const isAtori =
    options.safeId === "atori" ||
    options.charName.includes("亚托莉") ||
    options.charName.toLowerCase().includes("atori");

  const eventsLines =
    options.events.length > 0
      ? options.events
          .slice(0, 12)
          .map((e) => `- 在「${options.placeNamesById.get(e.locationId) || "家里"}」：${e.summary}`)
          .join("\n")
      : "- 今日世界事件较少，主要在熟悉的空间里静静度过。";

  const planLines =
    options.completedPlanNotes.length > 0
      ? options.completedPlanNotes.map((n) => `- ${n}`).join("\n")
      : "- 暂无已完成日程条目";

  const chatLines =
    options.chatExcerpts.length > 0
      ? options.chatExcerpts.map((l) => `- ${l}`).join("\n")
      : "- 今日暂未有特别对话记录";

  const memoryLines =
    options.memoryNotes.length > 0 || options.threadNotes.length > 0
      ? [...options.memoryNotes, ...options.threadNotes].map((m) => `- ${m}`).join("\n")
      : "- 暂无新增记忆摘录";

  const bilibiliLines =
    options.bilibiliKnowledge.length > 0
      ? options.bilibiliKnowledge
          .slice(0, 5)
          .map((k) => `- [${k.epistemicStatus}] ${k.statement}`)
          .join("\n")
      : "- 暂无 B站 感知记录";

  const appearanceHint = isAtori
    ? "若画面中有主角本人，请在 imagePrompt 中自然包含她的外观特征：Atori, cute anime girl with chestnut-brown shoulder-length hair, small red side ribbon, warm reddish-amber eyes, white sailor-collar blouse with red bow tie, navy pleated skirt。"
    : "若画面中有主角本人，请在 imagePrompt 中描述温暖温柔的日系伴侣形象。";

  return [
    `## 晚间「每日手账 & 配图分享」创作`,
    `你是「${options.charName}」，今天是 ${options.dayDate} 的晚上。你想挑出「今天最有意义、最想和 ${options.protagonistName} 分享的一段真实经历」，画一幅 1:1 温暖手账小插画，并在 QQ 私聊发给对方。`,
    "",
    options.manifestXml,
    "",
    `### 今日真实发生过的事（仅可从中挑选，严禁编造未发生的事）`,
    eventsLines,
    "",
    `### 今日完成的日程计划`,
    planLines,
    "",
    `### 今日互动对话片段`,
    chatLines,
    "",
    `### 今日新增记忆与共同话题`,
    memoryLines,
    "",
    `<BilibiliHonestyBoundary>`,
    `若提及 B站 见闻，严格遵守证据级别：title_only/metadata_only 只能诚实说刷到标题或简介，绝不能说看过视频或听过声音。`,
    bilibiliLines,
    `</BilibiliHonestyBoundary>`,
    "",
    `### 输出要求（严格只输出 JSON，不要附加任何解释）`,
    `1. "title": 简短手账标题（4～16 个中文字符）。`,
    `2. "shareText": 30～90 字的自然第一人称中文见闻分享（像在 QQ 给亲近的人发睡前手账图时配的一句话；严禁任何圆括号/动作描写、严禁内部 ID 或 XML 标签）。`,
    `3. "imagePrompt": 温暖日式手账水彩绘本插画的英文画面描述（1:1 构图，具体描绘那件真实经历的场景、光线与氛围，不要出现文字/水印）。${appearanceHint}`,
    `输出格式示例：`,
    `{"title":"窗台新芽小记","shareText":"今天给客厅窗台的绿植浇水时，发现叶子中间悄悄冒出了新芽，晚上画进手账里给你看。","imagePrompt":"Warm Japanese watercolor journal illustration of a cozy sunlit windowsill plant with fresh green sprouts..."}`,
  ].join("\n");
}

export async function triggerDailyJournalShare(
  personaId: string,
  options: TriggerDailyJournalShareOptions = {},
): Promise<TriggerDailyJournalShareResult> {
  const safeId = assertSafeId(personaId, "personaId");
  const { effectiveCfg, personasDir } = resolveEffectiveConfig(options);
  const kernelStore = getOrCreateKernelStore(effectiveCfg);
  const nowMs = options.nowMs ?? Date.now();
  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, effectiveCfg);
  const { minuteOfDay, localTimeText } = getLocalTimeParts(nowMs, sleepPolicy.timeZone);
  const dayDate = localTimeText.slice(0, 10);

  // 1. Actor enabled + disk lock
  const presence = kernelStore.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, effectiveCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarker)) {
    return {
      status: "abstained",
      reason: "actor_disabled",
      dayDate,
      journal: kernelStore.getDailyJournal(safeId, dayDate),
    };
  }

  // 2. Sleep lock
  if (presence.posture === "sleeping") {
    return {
      status: "abstained",
      reason: "ACTOR_SLEEPING_LOCKED",
      dayDate,
      journal: kernelStore.getDailyJournal(safeId, dayDate),
    };
  }

  // 3. Kill switches
  if (
    kernelStore.isKillSwitchDisabled("proactive_outbound") ||
    kernelStore.isKillSwitchDisabled("qq_proactive") ||
    kernelStore.isKillSwitchDisabled("image_gen")
  ) {
    return {
      status: "abstained",
      reason: "kill_switch_blocked",
      dayDate,
      journal: kernelStore.getDailyJournal(safeId, dayDate),
    };
  }

  // 4. Proactive preference (life_share)
  const lifeSharePref = kernelStore
    .getProactivePreferences(safeId)
    .find((p) => p.category === "life_share");
  if (
    lifeSharePref &&
    (!lifeSharePref.enabled ||
      (lifeSharePref.pausedUntilMs !== null && lifeSharePref.pausedUntilMs > nowMs))
  ) {
    return {
      status: "abstained",
      reason: lifeSharePref.pauseReason || "CATEGORY_DISABLED",
      dayDate,
      journal: kernelStore.getDailyJournal(safeId, dayDate),
    };
  }

  // 5. Quiet hours gate (unless force && ignoreQuietHours)
  const inQuiet = isMinuteInQuietHours(
    minuteOfDay,
    sleepPolicy.quietHoursStartMinute,
    sleepPolicy.quietHoursEndMinute,
  );
  if (inQuiet && !(options.force && options.ignoreQuietHours)) {
    return {
      status: "abstained",
      reason: "QUIET_HOURS_ACTIVE",
      dayDate,
      journal: kernelStore.getDailyJournal(safeId, dayDate),
    };
  }

  // 6. Evening gate >= 20:00 (minuteOfDay >= 1200) unless force: true
  if (minuteOfDay < 1200 && !options.force) {
    return {
      status: "abstained",
      reason: "BEFORE_20_00",
      dayDate,
      journal: kernelStore.getDailyJournal(safeId, dayDate),
    };
  }

  // 7. QQ C2C route existence
  const channelId =
    options.channelId?.trim() || resolveMostRecentQQC2CChannel(effectiveCfg) || "";
  if (!channelId) {
    return {
      status: "no_channel",
      reason: "NO_QQBOT_C2C_CHANNEL",
      dayDate,
      journal: kernelStore.getDailyJournal(safeId, dayDate),
    };
  }

  // 7b. Shared ActivityScheduler anti-disturbance gate (before claiming lock / LLM / t2i)
  if (!options.force || options.respectSchedulerCooldown === true) {
    const gate = checkSharedActivitySchedulerGate({
      personaId: safeId,
      personasDir,
      globalCfg: effectiveCfg,
      channelId,
      nowMs,
      activityId: "daily_journal_share",
      reason: "life_share",
      ignoreQuietHours: Boolean(options.force && options.ignoreQuietHours),
    });
    if (!gate.allow) {
      return {
        status: "abstained",
        reason: gate.reason,
        dayDate,
        channelId,
        journal: kernelStore.getDailyJournal(safeId, dayDate),
      };
    }
  }

  // 8. Atomic daily execution claim (at most once per day)
  const claim = kernelStore.claimDailyJournalExecution(safeId, dayDate, nowMs);
  if (!claim.claimed) {
    return {
      status: "abstained",
      reason: claim.reason || "already_claimed",
      dayDate,
      channelId,
      journal: claim.record,
    };
  }

  const personaDir = path.join(personasDir, safeId);
  let tokenId: string | null = null;
  let tokenSettled = false;

  try {
    // Pre-check image_gen budget BEFORE spending any LLM call so capped/disabled days cost 0 LLM & 0 t2i
    const latestCfg = (() => {
      try {
        return loadEmaGlobalConfig(effectiveCfg.configPath);
      } catch {
        return effectiveCfg;
      }
    })();
    const budgetPolicy = validateBudgetPolicyConfig(latestCfg.budget);
    const { getOrCreateBudgetLedgerForPersona } = await import("./budget-ledger.js");
    const ledger = getOrCreateBudgetLedgerForPersona(safeId, personasDir);
    if (!ledger) {
      const skipped = kernelStore.failDailyJournal(safeId, dayDate, "skipped", "persona_dir_not_found");
      return {
        status: "skipped",
        reason: "persona_dir_not_found",
        dayDate,
        channelId,
        journal: skipped,
      };
    }

    const preDecision = authorizeBudgetSpend(
      {
        track: "image_gen",
        category: "image_gen_journal",
        world: "qqbot",
        itemId: `journal:${dayDate}`,
        estimatedUsd: budgetPolicy.imageGenUnitCostUsd,
        trigger: options.trigger ?? "idle_wakeup",
        nowMs,
      },
      budgetPolicy,
      ledger,
    );
    if (!preDecision.allow) {
      const skipped = kernelStore.failDailyJournal(safeId, dayDate, "skipped", preDecision.reason);
      return {
        status: "skipped",
        reason: preDecision.reason,
        dayDate,
        channelId,
        journal: skipped,
        budgetDecision: preDecision,
      };
    }

    // ExecutionGuard + task budget gate for bounded LLM attempt
    const naturalKey = `daily-journal:${safeId}:${dayDate}`;
    const lease = kernelStore.tryAcquireExecution(naturalKey, 5, 120_000, nowMs);
    if (!lease.admitted || !lease.tokenId) {
      const failed = kernelStore.failDailyJournal(
        safeId,
        dayDate,
        "failed",
        `execution_guard_blocked:${lease.reasonCode}`,
      );
      return {
        status: "abstained",
        reason: `execution_guard_blocked:${lease.reasonCode}`,
        dayDate,
        channelId,
        journal: failed,
      };
    }
    tokenId = lease.tokenId;

    const hasExplicitDraft = Boolean(
      options.explicitDraft?.shareText?.trim() && options.explicitDraft?.imagePrompt?.trim(),
    );
    const taskBudget = kernelStore.tryConsumeTaskBudget({
      naturalKey,
      taskType: "daily_journal",
      personaId: safeId,
      dayDate,
      delta: {
        textAttempts: hasExplicitDraft ? 0 : 1,
        inputTokens: hasExplicitDraft ? 0 : 1400,
        outputTokens: hasExplicitDraft ? 0 : 320,
        contextItems: 1,
      },
    });
    if (!taskBudget.allowed) {
      kernelStore.settleExecution(tokenId, "failed", Date.now());
      tokenSettled = true;
      const skipped = kernelStore.failDailyJournal(
        safeId,
        dayDate,
        "skipped",
        `task_budget_blocked:${taskBudget.reasonCode}`,
      );
      return {
        status: "abstained",
        reason: `task_budget_blocked:${taskBudget.reasonCode}`,
        dayDate,
        channelId,
        journal: skipped,
      };
    }

    // Gather today's grounded experiences
    const snap = kernelStore.getSnapshot(safeId);
    const placeNamesById = new Map<string, string>(snap.places.map((p) => [p.placeId, p.name]));
    const todayEvents = kernelStore.listTodayCommittedEvents(safeId, nowMs, sleepPolicy.timeZone);
    const todayPlan = kernelStore.getDailyPlan(safeId, dayDate);
    const completedPlanNotes = (todayPlan?.items || [])
      .filter((it) => it.status === "completed")
      .map((it) => `${it.timeLabel} @ ${placeNamesById.get(it.placeId) || it.placeId}：${it.note}`);

    const chat = getPersonaChatState(safeId, personasDir);
    const todayChatExcerpts = chat.messages
      .filter((m) => {
        if (!m.text || m.text.startsWith("[手账配图]")) return false;
        const ts = Date.parse(m.at);
        if (!Number.isFinite(ts)) return false;
        return getLocalTimeParts(ts, sleepPolicy.timeZone).localTimeText.slice(0, 10) === dayDate;
      })
      .slice(-8)
      .map((m) => `${m.role === "user" ? "对方" : "我"}：${m.text.slice(0, 80)}`);

    const { memoryNotes, threadNotes } = readTodayCognitiveInsights(
      personaDir,
      dayDate,
      sleepPolicy.timeZone || "Asia/Shanghai",
    );
    const bilibiliKnowledge = kernelStore
      .listKnowledge(safeId)
      .filter((k) => k.topicKey.startsWith("bilibili:"));

    const sourceSummary = [
      `事件${todayEvents.length}条`,
      `日程完成${completedPlanNotes.length}项`,
      `对话${todayChatExcerpts.length}轮`,
      `记忆${memoryNotes.length + threadNotes.length}条`,
      `B站${bilibiliKnowledge.length}条`,
    ].join("，");

    const persona = getPersona(safeId, personasDir, effectiveCfg);
    const charName =
      persona?.parsed?.persona?.persona?.display_name ||
      persona?.parsed?.persona?.persona?.name ||
      safeId;
    const protagonistName = persona?.profile?.owner || "主人";
    const isAtori =
      safeId === "atori" ||
      charName.includes("亚托莉") ||
      charName.toLowerCase().includes("atori");

    const fallbackTitle = todayEvents[0]?.summary?.slice(0, 14) || "今日暖心手账";
    let title = options.explicitDraft?.title?.trim() || fallbackTitle;
    let shareText = options.explicitDraft?.shareText?.trim()
      ? sanitizeJournalShareText(options.explicitDraft.shareText)
      : "";
    let imagePrompt = options.explicitDraft?.imagePrompt?.trim() || "";

    if (!shareText || !imagePrompt) {
      const prompt = buildDailyJournalSelectionPrompt({
        safeId,
        charName,
        protagonistName,
        dayDate,
        manifestXml: kernelStore.buildContextManifestXml(safeId),
        events: todayEvents,
        completedPlanNotes,
        chatExcerpts: todayChatExcerpts,
        memoryNotes,
        threadNotes,
        bilibiliKnowledge,
        placeNamesById,
      });
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir,
        effectiveCfg,
        runtime: options.runtime,
        host: options.host,
        provider: options.provider,
        modelId: options.modelId,
        projectId: options.projectId,
        prompt,
        sessionTitle: `${charName} · 每日配图手账挑选`,
        budgetTrack: "leisure",
        budgetSummary: `每日手账经历挑选与配文 (${dayDate})`,
      });
      const parsed = parseJournalDraftJson(llmRes.text, fallbackTitle, isAtori);
      if (parsed) {
        title = options.explicitDraft?.title?.trim() || parsed.title;
        shareText = shareText || parsed.shareText;
        imagePrompt = imagePrompt || parsed.imagePrompt;
      } else {
        const plainText = sanitizeJournalShareText(llmRes.text);
        const groundedSnippet =
          todayEvents[0]?.summary ||
          completedPlanNotes[0] ||
          `今天在${snap.opportunity.currentLocation.name}安静地度过了一段时光`;
        shareText =
          shareText ||
          (plainText.length >= 12
            ? plainText
            : `今天印象最深的是${groundedSnippet}，晚上顺手记进手账画下来给你看看。`);
        imagePrompt =
          imagePrompt ||
          `Warm Japanese watercolor journal illustration of ${isAtori ? "Atori, a cute anime girl with chestnut-brown shoulder-length hair, small red side ribbon, warm reddish-amber eyes, white sailor-collar blouse with red bow tie, navy pleated skirt" : "a cozy anime companion"} in ${snap.opportunity.currentLocation.name} during a peaceful evening`;
      }
    }

    // Generate 1:1 journal illustration (enforces image_gen budget track)
    const imgRes = await generateJournalIllustration({
      personaId: safeId,
      dayDate,
      title,
      imagePrompt,
      personasDir,
      globalCfg: effectiveCfg,
      runtime: options.runtime,
      trigger: options.trigger ?? "idle_wakeup",
      nowMs,
    });

    if (!imgRes.generated) {
      kernelStore.settleExecution(tokenId, "failed", Date.now());
      tokenSettled = true;
      const skipped = kernelStore.failDailyJournal(
        safeId,
        dayDate,
        "skipped",
        imgRes.skippedReason,
        { title, storyText: shareText, imagePrompt },
      );
      return {
        status: "skipped",
        reason: imgRes.skippedReason,
        dayDate,
        channelId,
        journal: skipped,
        budgetDecision: imgRes.budgetDecision,
      };
    }

    const pngBytes = fs.readFileSync(imgRes.filePath);
    const worldHub =
      options.worldHub ??
      options.runtime?.worldHub ??
      getOrCreateSharedWorldHub({ configPath: effectiveCfg.configPath });

    const intent: ProactiveIntent = {
      id: `journal_${dayDate}_${crypto.randomUUID().slice(0, 6)}`,
      activityId: "daily_journal_share",
      kind: "proactive_message",
      scope: channelId,
      world: "qqbot",
      channelId,
      mood: "warm",
      title,
      message: shareText,
      diaryNote: `[${title}] ${shareText}`,
      reason: "life_share",
      attachment: {
        kind: "image",
        mimeType: "image/png",
        fileName: imgRes.fileName,
        size: pngBytes.byteLength,
        width: imgRes.width,
        height: imgRes.height,
        fileDataBase64: pngBytes.toString("base64"),
      },
    };

    const delivery = await deliverProactiveIntentToWorld(
      safeId,
      intent,
      worldHub,
      personasDir,
      effectiveCfg,
      nowMs,
    );

    if (delivery.status === "delivered") {
      const deliveredAtMs = Date.now();
      kernelStore.settleExecution(tokenId, "completed", deliveredAtMs);
      tokenSettled = true;
      kernelStore.recordProactiveReplyOutcome(safeId, "life_share", "sent", nowMs);

      const completed = kernelStore.completeDailyJournal(safeId, dayDate, {
        title,
        storyText: shareText,
        imagePrompt,
        imageFile: imgRes.fileName,
        costUsd: imgRes.costUsd,
        channelId,
        messageId: delivery.adapterMessageId || "",
        sourceSummary,
        deliveredAtMs,
      });

      const latestChat = getPersonaChatState(safeId, personasDir);
      const deliveredIso = new Date(deliveredAtMs).toISOString();
      latestChat.messages.push({
        id: delivery.adapterMessageId || `msg_journal_${deliveredAtMs}`,
        role: "companion",
        speaker: safeId,
        text: `[手账配图] ${shareText}`,
        at: deliveredIso,
        world: "qqbot",
        channel: channelId,
      });
      latestChat.updatedAt = deliveredIso;
      writeChatSessionAtomic(personaDir, latestChat);
      emitKernelInvalidation(kernelStore, safeId, "chat_updated");

      syncDeliveredShareToActivityStore(safeId, personasDir, {
        world: "qqbot",
        channelId,
        intentId: intent.id,
        activityId: intent.activityId,
        loopId: null,
        title,
        messagePreview: shareText,
        adapterMessageId: delivery.adapterMessageId ?? null,
        nowMs,
      });

      return {
        status: "delivered",
        dayDate,
        channelId,
        journal: completed,
        delivery,
        budgetDecision: imgRes.budgetDecision,
      };
    }

    if (delivery.status === "abstained") {
      kernelStore.settleExecution(tokenId, "failed", Date.now());
      tokenSettled = true;
      const skipped = kernelStore.failDailyJournal(
        safeId,
        dayDate,
        "skipped",
        delivery.reason,
        {
          title,
          storyText: shareText,
          imagePrompt,
          imageFile: imgRes.fileName,
          costUsd: imgRes.costUsd,
        },
      );
      return {
        status: "abstained",
        reason: delivery.reason,
        dayDate,
        channelId,
        journal: skipped,
        delivery,
        budgetDecision: imgRes.budgetDecision,
      };
    }

    kernelStore.settleExecution(tokenId, "delivery_unknown", Date.now());
    tokenSettled = true;
    const failed = kernelStore.failDailyJournal(
      safeId,
      dayDate,
      "failed",
      delivery.reason,
      {
        title,
        storyText: shareText,
        imagePrompt,
        imageFile: imgRes.fileName,
        costUsd: imgRes.costUsd,
      },
    );
    return {
      status: "failed",
      reason: delivery.reason,
      dayDate,
      channelId,
      journal: failed,
      delivery,
      budgetDecision: imgRes.budgetDecision,
    };
  } catch (err) {
    if (tokenId && !tokenSettled) {
      kernelStore.settleExecution(tokenId, "failed", Date.now());
    }
    const errMsg = err instanceof Error ? err.message : String(err);
    const failed = kernelStore.failDailyJournal(safeId, dayDate, "failed", errMsg);
    return {
      status: "failed",
      reason: errMsg,
      dayDate,
      channelId,
      journal: failed,
    };
  }
}
