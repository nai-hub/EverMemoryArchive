import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { ensureEmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parse as parseToml } from "smol-toml";
import {
  DEFAULT_D1_MAX_INDEX_BYTES,
  DEFAULT_D1_TARGET_INDEX_BYTES,
  DEFAULT_QUIET_POLICY,
  EmaActivityRegistry,
  EmaActivityScheduler,
  EmaActivityStore,
  EmaConversationFlowTracker,
  EmaDreamEngine,
  EmaMediaScratchpad,
  EmaMicroDreamCoordinator,
  EmaMicroDreamEngine,
  OpenLoopAmbientActivity,
  PenguinServerLLMClient,
  appendColdArchiveRecord,
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
  buildWorldIdleWakeupPrompt,
  escapeXml,
  formatFlowStateXml,
  formatMemoryIndexMarkdown,
  getLocalTimeParts,
  loadEmaGlobalConfig,
  loadOrCreateCognitiveState,
  measureMemoryIndexBytes,
  mutateCognitiveStateAtomic,
  readActivityCommitmentsSnapshot,
  readActivityStoreSnapshot,
  readColdArchiveRecords,
  resolveEffectiveWakeBand,
  saveCognitiveState,
  selectRelevantMemories,
  startParallelRouteSessionConsolidator,
  syncCompanionAgentState,
  validateOutboundRealityClaims,
  type ClaimValidationResult,
  type OutboundClaimMode,
  type ActivitySchedulerStatus,
  type CommonGroundMap,
  type CompanionCognitiveState,
  type ConversationFlowSnapshot,
  type DeliverIntentOutcome,
  type EmaGlobalConfig,
  type EmaInput,
  type EpochMemoryIndexItem,
  type IdleWakeupActorSessionInput,
  type IdleWakeupActorSessionOutcome,
  type MicroDreamCoordinatorStatus,
  type ParallelRouteSessionConsolidatorHandle,
  type ProactiveCategory,
  type ProactiveIntent,
  type QuietPolicyConfig,
  type RouteKey,
  type SceneMemoryIndexItem,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getDataRootOverride,
  getPersonasDir,
  toAgentId,
  toErrorMessage,
  warnNonFatal,
  withCommunicationWindowLock,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import {
  AUTONOMOUS_TEXT_DELTA, assertBoundedTextRunner, autonomousTextRoute,
  createChatSubmission, createDreamSubmissionGate,
} from "./budget-ledger.js";
import {
  admitSameDayActionCommitment, runBudgetedAutonomousText, runToolAutonomousLifeCycle,
  runUnifiedEventDrivenLifeTick,
  type RunAutonomousWorldCycleOptions,
} from "./autonomous-life.js";
import {
  resolveEffectivePersonaLightModel,
  resolveEffectivePersonaModel,
  resolvePenguinServerConnection,
} from "./model-catalog.js";
import {
  EMA_D0_SUMMARIZER_AGENT_ID,
  ensureMinimalD0EvaluatorAgentSync,
  getPersona,
  foregroundThinkingOptions,
  getPersonaModelConfig,
  needsPenguinModel,
  MODEL_RESELECT_MESSAGE,
  resolveMinimalD0EvaluatorAppDataDir,
  writeMinimalD0EvaluatorDiskFiles,
} from "./persona-store.js";
import { livingPerception } from "./living.js";
import { getOrCreateKernelStore } from "../routes/kernel-world.js";
import {
  ensureRegisteredPenguinAgent,
  getPersonaChatState,
  parseCompanionChatReply,
  recordChatWorldIntentCue,
  writeChatSessionAtomic,
  type PersonaChatMessage,
} from "./chat-session.js";

export const sharedConversationFlowTracker = new EmaConversationFlowTracker();

export const COMMITMENT_URGENCY_RE =
  /(?:今天|今晚|待会|待会儿|一会儿|等下|等会儿|下午|傍晚|晚上|现在去|一会儿去|等下去|待会去|去买|去拿|去读|去看看|带去|明天|后天|周[一二三四五六日天]|周末|下周|记得|答应|约定|别忘|看风景|出去玩|回来.*说|分享给我)/;

export function validateCompanionOutboundClaims(params: {
  personaId: string;
  globalCfg: EmaGlobalConfig;
  mode: OutboundClaimMode;
  bubbles: ReadonlyArray<string>;
  actionText?: string;
  nowMs?: number;
}): ClaimValidationResult {
  const safeId = assertSafeId(params.personaId, "persona id");
  const nowMs = params.nowMs ?? Date.now();
  const kernelStore = getOrCreateKernelStore(params.globalCfg);
  const snap = kernelStore.getSnapshot(safeId, { nowMs });
  const storedSleep = readStoredSleepScheduleOverride(safeId, params.globalCfg);
  const personaActivityCfg = params.globalCfg.activities?.personas?.[safeId];
  const timeZone =
    storedSleep.timeZone ||
    personaActivityCfg?.quietPolicy?.timeZone ||
    DEFAULT_QUIET_POLICY.timeZone;
  const dayDate = getLocalTimeParts(nowMs, timeZone).localTimeText.slice(0, 10);
  const todayEvents = kernelStore.listTodayCommittedEvents(safeId, nowMs, timeZone);
  const todayPlan = kernelStore.getDailyPlan(safeId, dayDate);
  const turnEvidences = kernelStore.listEffectEvidences(safeId, {
    dayDate,
    timeZone,
  });

  const cleanBubbles = params.bubbles.map((b) => b.trim()).filter(Boolean);
  const stageSegment = params.actionText?.trim() ? `（${params.actionText.trim()}）` : "";
  const allSegments = [...(stageSegment ? [stageSegment] : []), ...cleanBubbles];
  const contiguousBubbles = cleanBubbles.join("");
  const combinedText = [stageSegment, contiguousBubbles].filter(Boolean).join("。");

  return validateOutboundRealityClaims({
    readingFacts: kernelStore.readingFactsForClaims(safeId),
    text: combinedText,
    bubbles: allSegments,
    mode: params.mode,
    nowMs,
    snapshot: {
      places: snap.places,
      currentLocation: snap.opportunity.currentLocation,
      currentLocationId: snap.presence.currentLocationId,
      recentEvents: snap.recentEvents,
      todayEvents,
      objects: snap.objects,
      allPublicObjects: snap.allPublicObjects,
      heldItems: snap.heldItems,
      wornItems: snap.wornItems,
      placeItems: snap.placeItems?.map((it) => ({
        itemId: it.itemId,
        name: it.name,
        category: it.category,
        placeId: it.placeId ?? undefined,
        containerId: it.containerId ?? undefined,
        definitionRef: it.definitionRef,
        stateText: it.stateText,
        meta: it.meta,
      })),
      worldWeather: snap.worldWeather,
      recentExperiences: snap.recentExperiences,
    },
    todayPlanItems: todayPlan?.items ?? [],
    turnEvidences,
  });
}

const companionTurnChains = new Map<string, Promise<unknown>>();
const activeTurnPersonas = new AsyncLocalStorage<Set<string>>();

/**
 * Serializes foreground turns (QQ inbound, Web Studio chat, defer wakeups, idle wakeups)
 * per persona so concurrent turns never race on `chat-session.json` or `worldRouteSessionId`.
 * Reentrant within the same async execution chain via `AsyncLocalStorage`.
 */
export function runSerializedPersonaTurn<T>(
  personaId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const safeId = assertSafeId(personaId, "persona id");
  const currentSet = activeTurnPersonas.getStore();
  if (currentSet?.has(safeId)) {
    return fn();
  }
  const prev = companionTurnChains.get(safeId) ?? Promise.resolve();
  const runWithStore = () => {
    const nextSet = new Set(currentSet);
    nextSet.add(safeId);
    return activeTurnPersonas.run(nextSet, fn);
  };
  const task = prev.catch(() => {}).then(runWithStore);
  const settled = task.then(
    () => undefined,
    () => undefined,
  );
  companionTurnChains.set(safeId, settled);
  void settled.then(() => {
    if (companionTurnChains.get(safeId) === settled) {
      companionTurnChains.delete(safeId);
    }
  });
  return task;
}

export type CompanionDreamNotifier = (sessionId: string, opts?: { urgent?: boolean }) => void;

const companionDreamNotifiers = new Map<string, CompanionDreamNotifier>();
export type CompanionDreamNotifierFactory = (personaId: string, sessionId: string, opts?: { urgent?: boolean }) => void;
let defaultDreamNotifierFactory: CompanionDreamNotifierFactory | null = null;

export function registerDefaultDreamNotifierFactory(fn: CompanionDreamNotifierFactory | null): void {
  defaultDreamNotifierFactory = fn;
}

export function registerCompanionDreamNotifier(
  personaId: string,
  fn: CompanionDreamNotifier,
): void {
  const safeId = assertSafeId(personaId, "persona id");
  companionDreamNotifiers.set(safeId, fn);
}

export function unregisterCompanionDreamNotifier(personaId: string): void {
  try {
    const safeId = assertSafeId(personaId, "persona id");
    companionDreamNotifiers.delete(safeId);
  } catch {
    // ignore invalid id on cleanup
  }
}

export function notifyCompanionTurnForDreaming(
  personaId: string,
  sessionId: string,
  opts?: { urgent?: boolean },
): void {
  if (!sessionId || !sessionId.trim()) return;
  try {
    const safeId = assertSafeId(personaId, "persona id");
    const notifier = companionDreamNotifiers.get(safeId);
    if (notifier) {
      notifier(sessionId, opts);
    } else if (defaultDreamNotifierFactory) {
      defaultDreamNotifierFactory(safeId, sessionId, opts);
    }
  } catch (err) {
    warnNonFatal("world-dispatch:notifyCompanionTurnForDreaming", err);
  }
}

export function emitChatUpdatedInvalidation(
  personaId: string,
  globalCfg: EmaGlobalConfig,
): number | undefined {
  const safeId = assertSafeId(personaId, "persona id");
  try {
    const kernelStore = getOrCreateKernelStore(globalCfg);
    const presence = kernelStore.ensurePresence(safeId);
    const queueFn = (
      kernelStore as unknown as {
        queueInvalidation?: (p: string, factToken: string, reason: string) => number;
      }
    ).queueInvalidation;
    if (typeof queueFn === "function") {
      return queueFn.call(kernelStore, safeId, presence.factToken, "chat_updated");
    }
  } catch (err) {
    warnNonFatal("world-dispatch:emitChatUpdatedInvalidation", err);
  }
  return undefined;
}

export interface UnifiedCompanionContext {
  kernelManifestXml: string;
  todayPlanSummary: string;
  activeCommitmentsSummary: string;
  fulfilledCommitmentsSummary: string;
  recentMemoryContext: string;
  timeGapContext: string;
}

export interface BuildUnifiedCompanionContextOptions {
  queryText?: string;
  lastMessageAtIso?: string;
}

/**
 * Pure local read-only context builder shared by QQ inbound, Web Studio chat, and idle wakeups.
 * Zero model calls and never modifies `AGENTS.md` (preserving prompt KV Cache).
 */
export function buildUnifiedCompanionContext(
  personaId: string,
  personasDir: string,
  globalCfg: EmaGlobalConfig,
  nowMs: number = Date.now(),
  options?: BuildUnifiedCompanionContextOptions,
): UnifiedCompanionContext {
  const safeId = assertSafeId(personaId, "persona id");
  const kernelStore = getOrCreateKernelStore(globalCfg);
  const s5ProjectionActive =
    !kernelStore.isKillSwitchDisabled("s5_reality_projection") &&
    !kernelStore.isKillSwitchDisabled("s5_item_writes");
  const living = livingPerception(globalCfg, safeId);
  const kernelManifestXml = s5ProjectionActive
    ? kernelStore.buildContextManifestXml(safeId) +
      (living
        ? "\n<LivingPerception>" +
          living.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") +
          "</LivingPerception>"
        : "")
    : living
      ? "<living>" +
        living.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") +
        "</living>"
      : kernelStore.buildContextManifestXml(safeId);

  const storedSleep = readStoredSleepScheduleOverride(safeId, globalCfg);
  const personaActivityCfg = globalCfg.activities?.personas?.[safeId];
  const timeZone =
    storedSleep.timeZone ||
    personaActivityCfg?.quietPolicy?.timeZone ||
    DEFAULT_QUIET_POLICY.timeZone;
  const nowLocalTime = getLocalTimeParts(nowMs, timeZone).localTimeText;
  const dayDate = nowLocalTime.slice(0, 10);

  const placeMap = new Map<string, string>();
  try {
    for (const pl of kernelStore.listPlaces({ personaId: safeId })) {
      placeMap.set(pl.placeId, pl.name);
    }
  } catch {
    // ignore place lookup failure
  }

  let currentLocationName = "";
  try {
    const presence = kernelStore.ensurePresence(safeId);
    currentLocationName = placeMap.get(presence.currentLocationId) || "";
  } catch {
    // ignore presence lookup failure
  }

  let todayPlanSummary = "";
  try {
    const plan = kernelStore.getDailyPlan(safeId, dayDate);
    if (plan && Array.isArray(plan.items) && plan.items.length > 0) {
      todayPlanSummary = plan.items
        .slice(0, 8)
        .map((item) => {
          const placeLabel = placeMap.get(item.placeId) || item.placeId;
          const timeLabel = (item.timeLabel || "").trim();
          const base = timeLabel ? `${timeLabel} ${placeLabel}` : placeLabel;
          return `${base}(${item.status})`;
        })
        .join("; ");
    }
  } catch (err) {
    warnNonFatal("world-dispatch:todayPlanSummary", err);
  }

  let activeCommitmentsSummary = "";
  let fulfilledCommitmentsSummary = "";
  try {
    const activitiesDbPath = path.join(personasDir, safeId, "activities.sqlite");
    const commitments = readActivityCommitmentsSnapshot(activitiesDbPath, { limit: 12 });
    if (commitments.length > 0) {
      activeCommitmentsSummary = commitments
        .slice(0, 8)
        .map((c) => {
          const tag = c.status === "followed_up" ? "已履约待分享" : "待履约";
          const dayTag = c.targetDayDate ? ` [${c.targetDayDate}]` : "";
          const detail = (c.fulfilledSummary || c.summary || "").replace(/\s+/g, " ").trim().slice(0, 80);
          return `[${tag}]${dayTag} ${c.title}: ${detail}`;
        })
        .join("\n");
      const fulfilled = commitments.filter(
        (c) => c.fulfilledAtMs != null && c.status === "followed_up",
      );
      if (fulfilled.length > 0) {
        fulfilledCommitmentsSummary = fulfilled
          .slice(0, 6)
          .map((c) => {
            const detail = (c.fulfilledSummary || c.summary || "").replace(/\s+/g, " ").trim().slice(0, 100);
            return `${c.title}: ${detail}`;
          })
          .join("\n");
      }
    }
  } catch (err) {
    warnNonFatal("world-dispatch:commitmentsSummary", err);
  }

  let recentMemoryContext = "";
  try {
    const statePath = path.join(personasDir, safeId, "cognitive-state.json");
    if (fs.existsSync(statePath)) {
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as {
        memoryIndex?: SceneMemoryIndexItem[];
        l1MemoryIndex?: EpochMemoryIndexItem[];
        softThreads?: Array<{ topic: string; context: string }>;
        commonGround?: CommonGroundMap;
      };
      const queryText = [options?.queryText, currentLocationName]
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter(Boolean)
        .join(" ");
      const selected = selectRelevantMemories({
        memoryIndex: Array.isArray(raw.memoryIndex) ? raw.memoryIndex.filter(m=>!m.scope?.startsWith("private:studio:")) : [],
        l1MemoryIndex: Array.isArray(raw.l1MemoryIndex) ? raw.l1MemoryIndex.filter(ep=>!ep.sourceSceneIds?.some(s=>s.startsWith("studio_dm_"))) : [],
        softThreads: Array.isArray(raw.softThreads) ? raw.softThreads : [],
        commonGround:
          raw.commonGround && typeof raw.commonGround === "object" ? raw.commonGround : undefined,
        queryText,
        maxMemories: 6,
      });
      const lines: string[] = [];
      for (const m of selected.memories) {
        const title = String(m.title || "").replace(/\s+/g, " ").trim().slice(0, 48);
        const summary = String(m.summary || "").replace(/\s+/g, " ").trim().slice(0, 140);
        if (title || summary) {
          lines.push(`[${m.level} ${m.id}] ${title}${title && summary ? ": " : ""}${summary}`);
        }
      }
      for (const t of selected.threads) {
        const topic = String(t?.topic || "").replace(/\s+/g, " ").trim().slice(0, 36);
        const ctx = String(t?.context || "").replace(/\s+/g, " ").trim().slice(0, 90);
        if (topic || ctx) {
          lines.push(`[线索] ${topic}${topic && ctx ? ": " : ""}${ctx}`);
        }
      }
      for (const g of selected.commonGround) {
        const dim = String(g?.dimension || "").replace(/\s+/g, " ").trim().slice(0, 36);
        const summary = String(g?.summary || "").replace(/\s+/g, " ").trim().slice(0, 90);
        if (dim || summary) {
          lines.push(`[默契] ${dim}${dim && summary ? ": " : ""}${summary}`);
        }
      }
      const maxMemoryContextChars = 1200;
      const keptLines: string[] = [];
      let totalLen = 0;
      for (const line of lines) {
        if (keptLines.length === 0) {
          const firstLine = line.length > maxMemoryContextChars ? line.slice(0, maxMemoryContextChars) : line;
          keptLines.push(firstLine);
          totalLen = firstLine.length;
        } else {
          const nextLen = totalLen + 1 + line.length;
          if (nextLen > maxMemoryContextChars) break;
          keptLines.push(line);
          totalLen = nextLen;
        }
      }
      recentMemoryContext = keptLines.join("\n");
    }
  } catch (err) {
    warnNonFatal("world-dispatch:recentMemoryContext", err);
  }

  let timeGapContext = "";
  try {
    if (options?.lastMessageAtIso) {
      const prevMs = Date.parse(options.lastMessageAtIso);
      if (Number.isFinite(prevMs) && nowMs > prevMs) {
        const prevLocalTime = getLocalTimeParts(prevMs, timeZone).localTimeText;
        const prevDayDate = prevLocalTime.slice(0, 10);
        const diffMs = nowMs - prevMs;
        if (diffMs >= 2 * 3600_000 || prevDayDate !== dayDate) {
          const totalMinutes = Math.max(1, Math.round(diffMs / 60_000));
          let gapLabel: string;
          if (diffMs >= 86_400_000) {
            const days = Math.floor(diffMs / 86_400_000);
            const remHours = Math.floor((diffMs % 86_400_000) / 3600_000);
            gapLabel = remHours > 0 ? `${days}天${remHours}小时` : `${days}天`;
          } else if (diffMs >= 3600_000) {
            const hours = Math.floor(diffMs / 3600_000);
            const remMins = Math.floor((diffMs % 3600_000) / 60_000);
            gapLabel = remMins > 0 ? `${hours}小时${remMins}分钟` : `${hours}小时`;
          } else {
            gapLabel = `${totalMinutes}分钟`;
          }
          timeGapContext = `距离上一条对话已过去 ${gapLabel}（上次：${prevLocalTime}，现在：${nowLocalTime}）`;
        }
      }
    }
  } catch (err) {
    warnNonFatal("world-dispatch:timeGapContext", err);
  }

  return {
    kernelManifestXml,
    todayPlanSummary,
    activeCommitmentsSummary,
    fulfilledCommitmentsSummary,
    recentMemoryContext,
    timeGapContext,
  };
}

function formatMessageSourceTag(m: PersonaChatMessage): string {
  const w = (m.world || "").trim().toLowerCase();
  if (w === "qqbot" || m.channel?.startsWith("qqbot:")) return "[QQ]";
  if (!w || w === "studio" || w === "web") return "[网页]";
  return `[${m.world}]`;
}

export function buildRecentTurnsRecapXml(
  messages: ReadonlyArray<PersonaChatMessage>,
  charName: string,
  protagonistName: string,
  limit = 8,
): string | undefined {
  if (!Array.isArray(messages) || messages.length === 0) return undefined;
  const recent = messages.slice(-Math.max(1, limit));
  if (recent.length === 0) return undefined;
  return [
    `<RecentTurns note="刚完成会话衔接或上下文瘦身，以下为最近几轮跨渠道双边衔接记忆">`,
    ...recent.map((m) => {
      const sourceTag = formatMessageSourceTag(m);
      const speakerLabel =
        m.role === "companion"
          ? charName
          : normalizeFriendlySpeakerName(m.senderName, m.senderId, protagonistName);
      return `  <Turn source="${escapeXml(sourceTag)}" speaker="${escapeXml(speakerLabel)}">${escapeXml((m.text || "").slice(0, 140))}</Turn>`;
    }),
    `</RecentTurns>`,
  ].join("\n");
}

const OPAQUE_HEX_OPENID_RE = /^[0-9a-fA-F]{24,}$/;

function normalizeFriendlySpeakerName(
  rawName: string | undefined,
  rawId: string | undefined,
  protagonistName: string,
): string {
  const trimmed = (rawName || "").trim();
  if (!trimmed || OPAQUE_HEX_OPENID_RE.test(trimmed) || (rawId && trimmed === rawId && OPAQUE_HEX_OPENID_RE.test(rawId))) {
    return protagonistName;
  }
  return trimmed;
}

function extractOutboundMessageTextsFromToolCalls(
  toolCalls: ReadonlyArray<{ toolName?: string; command?: string; decision?: string }> | undefined,
): string[] {
  if (!toolCalls || toolCalls.length === 0) return [];
  const out: string[] = [];
  for (const tc of toolCalls) {
    if (tc.decision === "deny") continue;
    const cmd = (tc.command || "").trim();
    if (!cmd || !cmd.includes("ema world post") || !cmd.includes("/actions/message.post")) continue;
    const mDouble = cmd.match(/(?:--message|--voice|--text|-m)\s+"((?:\\.|[^"\\])*)"/);
    if (mDouble?.[1]) {
      const val = mDouble[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
      if (val) out.push(val);
      continue;
    }
    const mSingle = cmd.match(/(?:--message|--voice|--text|-m)\s+'([^']*)'/);
    if (mSingle?.[1]) {
      const val = mSingle[1].trim();
      if (val) out.push(val);
    }
  }
  return out;
}

export function computeAgentsStylePrefixHash(agentsMdPath: string): string | undefined {
  if (!agentsMdPath || !fs.existsSync(agentsMdPath)) return undefined;
  try {
    const raw = fs.readFileSync(agentsMdPath, "utf8");
    const memIdx = raw.indexOf("## 7.");
    const stylePrefix = (memIdx >= 0 ? raw.slice(0, memIdx) : raw).trim();
    if (!stylePrefix) return undefined;
    return crypto.createHash("sha256").update(stylePrefix, "utf8").digest("hex").slice(0, 16);
  } catch {
    return undefined;
  }
}

// Re-export canonical World-Agent turn & idle-wakeup prompt builders from `@prism-shadow/EverMemoryArchive`
// so live `use-ema` runtime and the EMA behavioral test harness always share one source of truth.
export { buildWorldAgentTurnPrompt, buildWorldDeferElapsedPrompt, buildWorldIdleWakeupPrompt };

/**
 * Dispatches a lightweight `defer_elapsed` wakeup turn into the companion's persistent
 * Penguin Agent Session without polluting `chat-session.json` with a synthetic user message.
 */

export const NATURAL_PROACTIVE_UNSUBSCRIBE_RE = /(?:别再发这类|不要再发|少发点这类|停止主动分享|别主动发了)/;

function resolveKernelStoreForDispatch(
  personasDir: string,
  globalCfg?: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
) {
  const effectiveCfg =
    globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: runtime?.dataRoot ?? getDataRootOverride() ?? undefined,
      configPath: runtime?.configPath,
      personasDir,
    });
  return getOrCreateKernelStore(effectiveCfg);
}

function assertKernelActorEnabled(
  safeId: string,
  personasDir: string,
  globalCfg?: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
): void {
  const presence = resolveKernelStoreForDispatch(personasDir, globalCfg, runtime).ensurePresence(safeId);
  if (!presence.enabled) {
    throw new Error(`ACTOR_DISABLED_FAIL_CLOSED: 角色 "${safeId}" 当前处于禁用状态，拒绝世界调度与模型调用。`);
  }
}

function acquireWorldExecutionGate(
  safeId: string,
  naturalKey: string,
  personasDir: string,
  globalCfg?: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
): { tokenId: string; attemptNumber: number; settle: (status: "completed" | "delivery_unknown") => void } {
  const effectiveCfg =
    globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: runtime?.dataRoot ?? getDataRootOverride() ?? undefined,
      configPath: runtime?.configPath,
      personasDir,
    });
  const kernelStore = getOrCreateKernelStore(effectiveCfg);
  const presence = kernelStore.ensurePresence(safeId);
  if (!presence.enabled) {
    throw new Error(`ACTOR_DISABLED_FAIL_CLOSED: 角色 "${safeId}" 当前处于禁用状态，拒绝世界调度与模型调用。`);
  }
  const lease = kernelStore.tryAcquireExecution(naturalKey, 1, 120_000, Date.now());
  if (!lease.admitted || !lease.tokenId) {
    throw new Error(`EXECUTION_GUARD_BLOCKED: ${lease.reasonCode}`);
  }
  const tokenId = lease.tokenId;
  return {
    tokenId, attemptNumber: lease.attemptNumber,
    settle: (status) => {
      kernelStore.settleExecution(tokenId, status, Date.now());
    },
  };
}

export async function dispatchWorldDeferElapsedToAgentSession(
  personaId: string,
  event: {
    world: string;
    channelId: string;
    waitedSeconds: number;
    reason?: string;
  },
  personasDir = getPersonasDir(),
  options?: {
    provider?: string;
    modelId?: string;
    projectId?: string;
    runtime?: UseEmaRuntimeOptions;
    globalCfg?: EmaGlobalConfig;
  },
): Promise<{
  personaId: string;
  sessionId: string;
  replyText: string;
  toolCallsCount: number;
  handledByAgent: true;
  postedProactive: boolean;
}> {
  const safeId = assertSafeId(personaId, "persona id");
  return runSerializedPersonaTurn(safeId, async () => {
  assertKernelActorEnabled(safeId, personasDir, options?.globalCfg, options?.runtime);
  const chat = getPersonaChatState(safeId, personasDir);
  const persona = getPersona(safeId, personasDir, options?.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName =
    persona?.profile?.owner ||
    (persona?.parsed?.persona as any)?.dataset?.protagonist_character ||
    "主人";
  const projectId = options?.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options?.runtime?.dataRoot);

  await ensureRegisteredPenguinAgent(
    safeId,
    charName,
    personasDir,
    options?.globalCfg,
    options?.runtime,
    projectId,
  );

  const resolvedModel = await resolveEffectivePersonaModel(
    safeId,
    personasDir,
    options?.runtime,
    projectId,
    { provider: options?.provider, modelId: options?.modelId },
  );
  let provider = resolvedModel.provider;
  let modelId = resolvedModel.modelId;

  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;
  const prompt = buildWorldDeferElapsedPrompt(event, nowMs, explicitWorldUrl);
  const effectiveAppDataDir =
    options?.globalCfg?.appDataDir ||
    (options?.runtime?.dataRoot
      ? path.join(options.runtime.dataRoot, "projects", projectId)
      : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = path.join(effectiveAppDataDir, "agents", chat.agentId, "agent_state", "AGENTS.md");
  const currentStyleHash = computeAgentsStylePrefixHash(agentsMdPath);

  // Unified single-stream foreground route session (`actor.session`) per companion.
  const targetSessionId =
    chat.worldRouteSessionId &&
    currentStyleHash &&
    chat.worldRouteStyleHash &&
    chat.worldRouteStyleHash !== currentStyleHash
      ? undefined
      : chat.worldRouteSessionId;

  const effectiveDeferCfg =
    options?.globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: options?.runtime?.dataRoot ?? getDataRootOverride() ?? undefined,
      configPath: options?.runtime?.configPath,
      personasDir,
    });
  const submissionKey = `world-defer:${safeId}:${event.world}:${event.channelId}:${nowMs}`;
  const budget = createChatSubmission({ personaId: safeId, personasDir, cfg: effectiveDeferCfg,
    naturalKey: submissionKey, provider, modelId, world: event.world, promptLength: prompt.length });
  const deferGate = acquireWorldExecutionGate(safeId, submissionKey, personasDir, effectiveDeferCfg, options?.runtime);
  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  let res;
  try {
    res = await withCommunicationWindowLock(safeId, () =>
      client.runInPersistentSession(prompt, {
        submitTask: budget.submit,
        sessionId: targetSessionId,
        agentId: chat.agentId,
        projectId,
        provider,
        modelId,
        approvalMode: "allow-all",
        ...foregroundThinkingOptions(safeId, personasDir),
        title: `${charName} · ${event.world || "world"} 常驻会话`,
      }),
    );
    budget.finish(res);
    deferGate.settle("completed");
  } catch (err) {
    deferGate.settle("delivery_unknown");
    throw err;
  }

  const postedBubbles = extractOutboundMessageTextsFromToolCalls(res.toolCalls);
  const parsedReply = parseCompanionChatReply(res.text || "", { allowSilent: true });
  let effectivePostedBubbles = postedBubbles;
  let safeReplyText = res.text;
  let safeOs = parsedReply.os;

  if (postedBubbles.length > 0) {
    const validation = validateCompanionOutboundClaims({
      personaId: safeId,
      globalCfg: effectiveDeferCfg,
      mode: "controlled_world_turn",
      bubbles: postedBubbles,
      actionText: parsedReply.action,
      nowMs: Date.now(),
    });
    if (!validation.ok) {
      const fallback = validation.safeFallbackText || "我现在还不清楚哪里能办到这件事，也还没有实际出门或拿到对应的东西。";
      effectivePostedBubbles = [fallback];
      safeReplyText = fallback;
      safeOs = "";
    }
  } else if (parsedReply.bubbles.length > 0 || parsedReply.action) {
    const validation = validateCompanionOutboundClaims({
      personaId: safeId,
      globalCfg: effectiveDeferCfg,
      mode: "controlled_world_turn",
      bubbles: parsedReply.bubbles,
      actionText: parsedReply.action,
      nowMs: Date.now(),
    });
    if (!validation.ok) {
      safeReplyText = validation.safeFallbackText || "我现在还不清楚哪里能办到这件事，也还没有实际出门或拿到对应的东西。";
      safeOs = "";
    }
  }

  if (
    effectivePostedBubbles.length > 0 ||
    (res.sessionId && (res.sessionId !== chat.worldRouteSessionId || currentStyleHash !== chat.worldRouteStyleHash))
  ) {
    const latestChat = getPersonaChatState(safeId, personasDir);
    const sentIso = new Date().toISOString();
    for (let idx = 0; idx < effectivePostedBubbles.length; idx++) {
      latestChat.messages.push({
        id: `msg_c_defer_${nowMs}_${idx}`,
        role: "companion",
        speaker: safeId,
        ...(idx === 0 && safeOs ? { os: safeOs } : {}),
        text: effectivePostedBubbles[idx],
        at: sentIso,
        world: event.world || "qqbot",
        channel: event.channelId,
      });
    }
    if (res.sessionId) {
      latestChat.worldRouteSessionId = res.sessionId;
    }
    if (currentStyleHash) {
      latestChat.worldRouteStyleHash = currentStyleHash;
    }
    latestChat.updatedAt = sentIso;
    writeChatSessionAtomic(path.join(personasDir, safeId), latestChat);
    if (effectivePostedBubbles.length > 0) {
      emitChatUpdatedInvalidation(safeId, effectiveDeferCfg);
      sharedConversationFlowTracker.recordCompanionTurn({
        world: event.world || "qqbot",
        channelId: event.channelId,
        texts: effectivePostedBubbles,
        nowMs: Date.now(),
      });
    }
  }

  return {
    personaId: safeId,
    sessionId: res.sessionId,
    replyText: safeReplyText,
    toolCallsCount: res.toolCallsCount,
    handledByAgent: true,
    postedProactive: effectivePostedBubbles.length > 0,
  };
  });
}

/**
 * Dispatches an autonomous `<Event type="idle_wakeup">` turn directly into the companion's
 * ONE persistent `actor.session` (`worldRouteSessionId`), upholding the Single-Actor Execution Invariant.
 */
export async function dispatchWorldIdleWakeupToAgentSession(
  personaId: string,
  event: IdleWakeupActorSessionInput & { interestsTopics?: ReadonlyArray<string> },
  personasDir = getPersonasDir(),
  options?: {
    provider?: string;
    modelId?: string;
    projectId?: string;
    runtime?: UseEmaRuntimeOptions;
    globalCfg?: EmaGlobalConfig;
  },
): Promise<IdleWakeupActorSessionOutcome & { sessionId: string; replyText: string }> {
  const safeId = assertSafeId(personaId, "persona id");
  return runSerializedPersonaTurn(safeId, async () => {
  assertKernelActorEnabled(safeId, personasDir, options?.globalCfg, options?.runtime);
  const chat = getPersonaChatState(safeId, personasDir);
  const persona = getPersona(safeId, personasDir, options?.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName =
    persona?.profile?.owner ||
    (persona?.parsed?.persona as any)?.dataset?.protagonist_character ||
    "主人";
  const projectId = options?.projectId || "default_project";
  const nowMs = Date.now();
  const prefCheckNowMs =
    typeof event.nowMs === "number" && Number.isFinite(event.nowMs) ? event.nowMs : nowMs;
  const effectiveIdleCfg =
    options?.globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: options?.runtime?.dataRoot ?? getDataRootOverride() ?? undefined,
      configPath: options?.runtime?.configPath,
      personasDir,
    });
  const effectiveAppDataDir =
    options?.globalCfg?.appDataDir ||
    (options?.runtime?.dataRoot
      ? path.join(options.runtime.dataRoot, "projects", projectId)
      : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = path.join(effectiveAppDataDir, "agents", chat.agentId, "agent_state", "AGENTS.md");
  const currentStyleHash = computeAgentsStylePrefixHash(agentsMdPath);

  const targetSessionId =
    chat.worldRouteSessionId &&
    currentStyleHash &&
    chat.worldRouteStyleHash &&
    chat.worldRouteStyleHash !== currentStyleHash
      ? undefined
      : chat.worldRouteSessionId;
  const idleKernel = getOrCreateKernelStore(effectiveIdleCfg);
  const idleActor = idleKernel.ensurePresence(safeId);
  if (
    idleKernel.isKillSwitchDisabled("autonomous_cycle") ||
    idleKernel.isKillSwitchDisabled("proactive_outbound") ||
    ((event.targetWorld === "qqbot" || event.targetWorld.startsWith("qq")) &&
      idleKernel.isKillSwitchDisabled("qq_proactive"))
  ) {
    throw new Error("KILL_SWITCH_ACTIVE: idle wakeup blocked.");
  }
  const idlePrefs = idleKernel.getProactivePreferences(safeId);
  const blockedPref = idlePrefs.find(
    (p) =>
      (p.category === "life_share" || p.category === "user_checkin") &&
      (!p.enabled || (p.pausedUntilMs !== null && p.pausedUntilMs > prefCheckNowMs)),
  );
  if (blockedPref) {
    return {
      sessionId: targetSessionId || "",
      replyText: "",
      acted: false,
      postedProactive: false,
      messagePreview: "",
      summary: "proactive_preference_blocked",
    };
  }

  const { baseUrl, token } = resolvePenguinServerConnection(options?.runtime?.dataRoot);

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  const run = client.runInPersistentSession;
  if (needsPenguinModel(options?.provider) || needsPenguinModel(getPersonaModelConfig(safeId, personasDir)?.provider)) {
    throw new Error(MODEL_RESELECT_MESSAGE);
  }
  const override = options?.provider !== undefined || options?.modelId !== undefined;
  if (!override) assertBoundedTextRunner(run);
  const { provider, modelId } = override ? options : await resolveEffectivePersonaModel(
    safeId, personasDir, options?.runtime, projectId,
  );

  const readLatestOutboundCount = async (): Promise<{ replyCount: number; lastMsgId?: string; lastText?: string }> => {
    const hub = options?.runtime?.worldHub;
    if (!hub) return { replyCount: 0 };
    try {
      const status = (await hub.router.read(`/world/${encodeURIComponent(event.targetWorld)}/status`, {
        method: "GET",
      })) as Record<string, unknown>;
      const replyCount = typeof status?.replyCount === "number" ? status.replyCount : 0;
      return { replyCount };
    } catch {
      return { replyCount: 0 };
    }
  };

  const beforeOut = await readLatestOutboundCount();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;
  const idleUnifiedCtx = buildUnifiedCompanionContext(safeId, personasDir, effectiveIdleCfg, nowMs);
  const eventWithContext = event as IdleWakeupActorSessionInput & {
    interestsTopics?: ReadonlyArray<string>;
    kernelManifestXml?: string;
    todayPlanSummary?: string;
    fulfilledCommitmentsSummary?: string;
  };
  const prompt = buildWorldIdleWakeupPrompt(
    {
      ...eventWithContext,
      kernelManifestXml: eventWithContext.kernelManifestXml ?? idleUnifiedCtx.kernelManifestXml,
      todayPlanSummary: eventWithContext.todayPlanSummary ?? idleUnifiedCtx.todayPlanSummary,
      fulfilledCommitmentsSummary:
        eventWithContext.fulfilledCommitmentsSummary ?? idleUnifiedCtx.fulfilledCommitmentsSummary,
    },
    nowMs,
    explicitWorldUrl,
    safeId,
  );
  const idleKey = `world-idle:${safeId}:${event.targetWorld}:${event.targetChannelId}:${(event as { trigger?: string; wakeupKey?: string }).wakeupKey || nowMs}`;
  const idleGate = acquireWorldExecutionGate(safeId, idleKey, personasDir, effectiveIdleCfg, options?.runtime);
  let res: Awaited<ReturnType<PenguinServerLLMClient["runInPersistentSession"]>>;
  try {
    const route = autonomousTextRoute(run, provider, modelId);
    const idleBudget = idleKernel.tryConsumeTaskBudget({
      naturalKey: idleKey,
      taskType: "autonomous_life",
      personaId: safeId,
      delta: AUTONOMOUS_TEXT_DELTA,
    });
    if (!idleBudget.allowed) {
      throw new Error(`TASK_BUDGET_EXHAUSTED: ${idleBudget.reasonCode}`);
    }
    res = await runBudgetedAutonomousText({
      safeId, personasDir, effectiveCfg: effectiveIdleCfg, naturalKey: idleKey,
      summary: "自主巡检活动", world: event.targetWorld || "qqbot", route,
      fence: {
        actor: idleActor, naturalKey: idleKey, tokenId: idleGate.tokenId, attemptNumber: idleGate.attemptNumber,
        budget: idleBudget, switches: event.targetWorld.startsWith("qq")
          ? ["proactive_outbound", "qq_proactive"] : ["proactive_outbound"],
      },
    }, async gate => {
      await ensureRegisteredPenguinAgent(safeId, charName, personasDir, effectiveIdleCfg, options?.runtime, projectId);
      gate.check();
      return run.call(client, prompt, {
        submitTask: gate.submit,
        sessionId: targetSessionId, agentId: chat.agentId, projectId, provider: route.provider, modelId: route.modelId,
        approvalMode: "allow-all", thinkingLevel: "low",
        title: `${charName} · ${event.targetWorld || "world"} 常驻会话`,
      });
    });
    idleGate.settle("completed");
  } catch (err) {
    idleGate.settle("delivery_unknown");
    throw err;
  }

  const postedBubbles = extractOutboundMessageTextsFromToolCalls(res.toolCalls);
  const parsedReply = parseCompanionChatReply(res.text || "", { allowSilent: true });
  let effectivePostedBubbles = postedBubbles;
  let safeReplyText = res.text;
  let safeOs = parsedReply.os;

  if (postedBubbles.length > 0) {
    const validation = validateCompanionOutboundClaims({
      personaId: safeId,
      globalCfg: effectiveIdleCfg,
      mode: "proactive",
      bubbles: postedBubbles,
      actionText: parsedReply.action,
      nowMs: Date.now(),
    });
    if (!validation.ok) {
      const fallback = validation.safeFallbackText || "我现在还不清楚哪里能办到这件事，也还没有实际出门或拿到对应的东西。";
      effectivePostedBubbles = [fallback];
      safeReplyText = fallback;
      safeOs = "";
    }
  }

  let cleanSummary = (parsedReply.text || parsedReply.action || safeOs || safeReplyText || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  if (postedBubbles.length === 0 && (parsedReply.bubbles.length > 0 || parsedReply.action)) {
    const summaryValidation = validateCompanionOutboundClaims({
      personaId: safeId,
      globalCfg: effectiveIdleCfg,
      mode: "proactive",
      bubbles: parsedReply.bubbles,
      actionText: parsedReply.action,
      nowMs: Date.now(),
    });
    if (!summaryValidation.ok) {
      const fallback = summaryValidation.safeFallbackText || "我现在还不清楚哪里能办到这件事，也还没有实际出门或拿到对应的东西。";
      safeReplyText = fallback;
      safeOs = "";
      cleanSummary = fallback;
    }
  } else if (effectivePostedBubbles !== postedBubbles) {
    cleanSummary = effectivePostedBubbles[0];
  }

  if (
    effectivePostedBubbles.length > 0 ||
    (res.sessionId && (res.sessionId !== chat.worldRouteSessionId || currentStyleHash !== chat.worldRouteStyleHash))
  ) {
    const latestChat = getPersonaChatState(safeId, personasDir);
    const sentIso = new Date().toISOString();
    for (let idx = 0; idx < effectivePostedBubbles.length; idx++) {
      latestChat.messages.push({
        id: `msg_c_idle_${nowMs}_${idx}`,
        role: "companion",
        speaker: safeId,
        ...(idx === 0 && safeOs ? { os: safeOs } : {}),
        text: effectivePostedBubbles[idx],
        at: sentIso,
        world: event.targetWorld || "qqbot",
        channel: event.targetChannelId,
      });
    }
    if (res.sessionId) {
      latestChat.worldRouteSessionId = res.sessionId;
    }
    if (currentStyleHash) {
      latestChat.worldRouteStyleHash = currentStyleHash;
    }
    latestChat.updatedAt = sentIso;
    writeChatSessionAtomic(path.join(personasDir, safeId), latestChat);
    if (effectivePostedBubbles.length > 0) {
      emitChatUpdatedInvalidation(safeId, effectiveIdleCfg);
      if (event.targetWorld && event.targetChannelId) {
        sharedConversationFlowTracker.recordCompanionTurn({
          world: event.targetWorld,
          channelId: event.targetChannelId,
          texts: effectivePostedBubbles,
          nowMs: Date.now(),
        });
      }
    }
  }

  const afterOut = await readLatestOutboundCount();
  const postedProactive = afterOut.replyCount > beforeOut.replyCount;

  return {
    sessionId: res.sessionId,
    replyText: safeReplyText,
    acted: (res.toolCallsCount ?? 0) > 0 || Boolean(cleanSummary),
    postedProactive,
    messagePreview: postedProactive ? cleanSummary : "",
    summary: cleanSummary,
    toolCallsCount: res.toolCallsCount,
  };
  });
}

/**
 * Attaches EMA's non-blocking RFC-0006/RFC-0007 parallel prefix compactor & dreaming engine
 * to a companion's live persistent Penguin Route Session so that `short_prefix + remaining_tail < threshold`.
 */
function loadTrainedCheckpointPersonality(personaDir: string) {
  const checkpointPath = path.join(personaDir, "trained-checkpoint.json");
  if (!fs.existsSync(checkpointPath)) return undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(checkpointPath, "utf8")) as {
      personality?: any;
    };
    if (raw?.personality && typeof raw.personality === "object") {
      return raw.personality;
    }
  } catch (err) {
    warnNonFatal("world-dispatch", err);
  }
  return undefined;
}

export function attachCompanionParallelConsolidator(options: {
  personaId: string;
  routeSessionId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  pollIntervalMs?: number;
  contextBudgetThresholdTokens?: number;
}): ParallelRouteSessionConsolidatorHandle {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName = persona?.profile?.owner || "主人";
  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const statePath = path.join(personaDir, "cognitive-state.json");
  const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");
  const projectId = options.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options.runtime?.dataRoot);

  const trainedPersonality = loadTrainedCheckpointPersonality(personaDir);
  const state = loadOrCreateCognitiveState({
    statePath,
    agentId,
    companionName: charName,
    protagonistName,
    ...(trainedPersonality ? { initialPersonality: trainedPersonality } : {}),
  });
  if (
    trainedPersonality?.goldenExemplars?.length &&
    (!state.personality.goldenExemplars || state.personality.goldenExemplars.length === 0)
  ) {
    state.personality.goldenExemplars = [...trainedPersonality.goldenExemplars];
  }

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId,
    beforeCompletion: createDreamSubmissionGate(safeId, options.globalCfg, options.personasDir),
  });
  const dreamer = new EmaDreamEngine(
    {
      targetCharacter: charName,
      protagonistCharacter: protagonistName,
      companionAgentId: agentId,
      evaluatorAgentId: agentId,
      archiveDbPath,
      statePath,
      syncAgentOnDisk: true,
    },
    { client },
  );

  return startParallelRouteSessionConsolidator({
    dreamer,
    state,
    routeSessionId: options.routeSessionId,
    pollIntervalMs: options.pollIntervalMs ?? 60_000,
    minNewTurnsForCompact: 4,
    dreamEveryNScenes: 3,
    contextBudgetThresholdTokens: options.contextBudgetThresholdTokens ?? 48_000,
    refreshContextOnThreshold: true,
    appDataDir: options.globalCfg.appDataDir,
  });
}

/**
 * Creates a non-blocking Step-1 Micro-Dream (D_0) & Continuous Compression Dream (D_1)
 * coordinator for a live companion persona:
 * - D_0 forks the live Route Session after each processed message batch, archives raw turns
 *   losslessly into `cold-archive.sqlite`, and appends structured Memory Index entries.
 * - D_1 triggers automatically when the rendered Memory Index exceeds 32 KB, compressing down
 *   to <= 24 KB across multiple attempts verified by a Random Trajectory Selector + Blind Reader
 *   + Fact Teacher forgetting check.
 */
export function readCompanionDreamStatusSnapshot(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  maxIndexBytes?: number;
  targetIndexBytes?: number;
}): MicroDreamCoordinatorStatus | null {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) return null;

  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const statePath = path.join(personaDir, "cognitive-state.json");
  const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");

  let memoryIndex: any[] = [];
  let l1MemoryIndex: any[] = [];
  if (fs.existsSync(statePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (Array.isArray(raw?.memoryIndex)) memoryIndex = raw.memoryIndex;
      if (Array.isArray(raw?.l1MemoryIndex)) l1MemoryIndex = raw.l1MemoryIndex;
    } catch (err) {
    warnNonFatal("world-dispatch", err);
  }
  }
  const activeL0Count = memoryIndex.filter((m) => !m?.rolledUpIntoEpochId).length;
  const archiveSceneCount = fs.existsSync(archiveDbPath)
    ? readColdArchiveRecords(archiveDbPath).length
    : 0;

  return {
    agentId,
    routeSessionId: null,
    running: false,
    pendingD0: false,
    indexBytes: measureMemoryIndexBytes(memoryIndex, l1MemoryIndex),
    maxIndexBytes: options.maxIndexBytes ?? DEFAULT_D1_MAX_INDEX_BYTES,
    targetIndexBytes: options.targetIndexBytes ?? DEFAULT_D1_TARGET_INDEX_BYTES,
    activeL0Count,
    l1Count: l1MemoryIndex.length,
    archiveSceneCount,
    stateRevision: 0,
    syncedRevision: 0,
    agentsSyncPending: false,
    d0Runs: 0,
    d1Runs: 0,
    selectorId: "random-trajectory-selector",
    teacherId: "blind-reader-fact-teacher",
    lastD0: null,
    lastD1: null,
  };
}

const registeredMinimalD0Agents = new Set<string>();

export async function ensureMinimalD0EvaluatorAgent(
  globalCfg?: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
  projectId = "default_project",
): Promise<string> {
  const appDataDir = resolveMinimalD0EvaluatorAppDataDir(globalCfg, runtime, projectId);
  if (!appDataDir) {
    return "default_agent";
  }

  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot);
  const regKey = `${baseUrl}::${projectId}::${appDataDir}`;
  if (!registeredMinimalD0Agents.has(regKey)) {
    try {
      const createRes = await fetch(
        `${baseUrl}/api/projects/${encodeURIComponent(projectId)}/agents`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            agentId: EMA_D0_SUMMARIZER_AGENT_ID,
            name: "EMA D0 Summarizer",
            defaultPlugins: false,
          }),
          signal: AbortSignal.timeout(4000),
        },
      );
      if (createRes.ok || createRes.status === 409) {
        registeredMinimalD0Agents.add(regKey);
      }
    } catch (err) {
      warnNonFatal("world-dispatch:ensureMinimalD0EvaluatorAgent", err);
    }
  }

  return writeMinimalD0EvaluatorDiskFiles(appDataDir)
    ? EMA_D0_SUMMARIZER_AGENT_ID
    : "default_agent";
}

export function createCompanionMicroDreamCoordinator(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  maxIndexBytes?: number;
  targetIndexBytes?: number;
  d1MaxAttempts?: number;
  d1SampleCount?: number;
  maxSection7L0Count?: number;
  d0MinBatchTurns?: number;
  d0BatchDelayMs?: number;
  idleFlushMs?: number;
  tailRefreshThresholdTokens?: number;
  syncAgentsPolicy?: "immediate" | "on_idle_or_d1";
  activityStore?: EmaActivityStore;
  onOpenLoopsUpdated?: () => void;
}): EmaMicroDreamCoordinator {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) {
    throw new Error(`Persona "${safeId}" not found in ${options.personasDir}.`);
  }
  const charName =
    persona.parsed?.persona?.persona?.display_name ||
    persona.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName = persona.profile?.owner || "主人";
  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const personaTomlPath = path.join(personaDir, "persona.toml");
  const statePath = path.join(personaDir, "cognitive-state.json");
  const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");
  const telemetryPath = path.join(personaDir, "dream-telemetry.jsonl");
  const projectId = options.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options.runtime?.dataRoot);

  const evaluatorAgentId = ensureMinimalD0EvaluatorAgentSync(
    options.globalCfg,
    options.runtime,
    projectId,
  );
  const ensureEvaluatorPromise =
    evaluatorAgentId === EMA_D0_SUMMARIZER_AGENT_ID
      ? ensureMinimalD0EvaluatorAgent(options.globalCfg, options.runtime, projectId).catch(
          () => evaluatorAgentId,
        )
      : Promise.resolve(evaluatorAgentId);

  const trainedPersonality = loadTrainedCheckpointPersonality(personaDir);
  const state = loadOrCreateCognitiveState({
    statePath,
    agentId,
    companionName: charName,
    protagonistName,
    ...(trainedPersonality ? { initialPersonality: trainedPersonality } : {}),
  });
  if (
    trainedPersonality?.goldenExemplars?.length &&
    (!state.personality.goldenExemplars || state.personality.goldenExemplars.length === 0)
  ) {
    state.personality.goldenExemplars = [...trainedPersonality.goldenExemplars];
  }

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId,
    beforeCompletion: createDreamSubmissionGate(safeId, options.globalCfg, options.personasDir),
  });
  const activityStore = options.activityStore;
  const maxSection7L0Count =
    typeof options.maxSection7L0Count === "number" &&
    Number.isFinite(options.maxSection7L0Count) &&
    options.maxSection7L0Count >= 0
      ? Math.floor(options.maxSection7L0Count)
      : 12;
  const engine = new EmaMicroDreamEngine(
    {
      targetCharacter: charName,
      protagonistCharacter: protagonistName,
      companionAgentId: agentId,
      // Minimal zero-skill/zero-tool stateless agent for D0 & Blind Reader / Fact Teacher
      evaluatorAgentId,
      archiveDbPath,
      statePath,
      telemetryPath,
      appDataDir: options.globalCfg.appDataDir,
      personaTomlPath,
      syncAgentOnDisk: true,
      syncAgentsPolicy: options.syncAgentsPolicy ?? "on_idle_or_d1",
      model: {
        provider: "penguin-go",
        modelId: "gemini-3.8-flash",
        thinkingLevel: "low",
      },
      d0ExecutionMode: "incremental",
      d0Model: {
        provider: "penguin-go",
        modelId: "gemini-3.8-flash",
        thinkingLevel: "low",
      },
      d0ModelResolver: async () => {
        await ensureEvaluatorPromise;
        if (evaluatorAgentId === EMA_D0_SUMMARIZER_AGENT_ID) {
          const appDataDir = resolveMinimalD0EvaluatorAppDataDir(
            options.globalCfg,
            options.runtime,
            projectId,
          );
          if (appDataDir) {
            const { baseUrl: currentBaseUrl } = resolvePenguinServerConnection(
              options.runtime?.dataRoot,
            );
            const regKey = `${currentBaseUrl}::${projectId}::${appDataDir}`;
            if (!registeredMinimalD0Agents.has(regKey)) {
              await ensureMinimalD0EvaluatorAgent(
                options.globalCfg,
                options.runtime,
                projectId,
              ).catch(() => evaluatorAgentId);
            }
          }
        }
        if (needsPenguinModel(getPersonaModelConfig(safeId, options.personasDir)?.provider)) {
          throw new Error(MODEL_RESELECT_MESSAGE);
        }
        const light = await resolveEffectivePersonaLightModel(
          safeId,
          options.personasDir,
          options.runtime,
          projectId,
        );
        const provider = typeof light.provider === "string" ? light.provider.trim() : "";
        const modelId = typeof light.modelId === "string" ? light.modelId.trim() : "";
        if (!provider || !modelId) {
          throw new Error("BUDGET_PRICE_UNKNOWN_FAIL_CLOSED");
        }
        return {
          provider,
          modelId,
          thinkingLevel: "low",
        };
      },
      maxIndexBytes: options.maxIndexBytes,
      targetIndexBytes: options.targetIndexBytes,
      d1MaxAttempts: options.d1MaxAttempts,
      d1SampleCount: options.d1SampleCount,
      maxSection7L0Count,
      ...(activityStore
        ? {
            getOpenLoopsForScope: (route) =>
              activityStore
                .listOpenLoops({
                  statuses: ["open", "followed_up"],
                  world: route.world,
                  channelId: route.channelId,
                  scope: route.scope,
                  limit: 8,
                })
                .map((l) => ({ id: l.id, title: l.title, summary: l.summary })),
            onOpenLoopsExtracted: (payload) => {
              const deltaRes = activityStore.applyD0OpenLoopDelta(payload);
              if (
                deltaRes.applied &&
                payload.extracted.some((d) => d.loopKind === "action_commitment")
              ) {
                try {
                  const storedSleep = readStoredSleepScheduleOverride(safeId, options.globalCfg);
                  const personaActCfg = options.globalCfg.activities?.personas?.[safeId];
                  const tz =
                    storedSleep.timeZone ||
                    personaActCfg?.quietPolicy?.timeZone ||
                    DEFAULT_QUIET_POLICY.timeZone;
                  const nowMs = payload.eventTimestampMs || Date.now();
                  const dayDate = getLocalTimeParts(nowMs, tz).localTimeText.slice(0, 10);
                  const kStore = getOrCreateKernelStore(options.globalCfg);
                  const existingPlan = kStore.getDailyPlan(safeId, dayDate);
                  const admittedCommitmentIds = new Set(
                    (existingPlan?.items ?? [])
                      .map((it) => it.commitmentId)
                      .filter((id): id is string => Boolean(id)),
                  );
                  const openCommitments = activityStore.listOpenLoops({
                    statuses: ["open"],
                    world: payload.world,
                    channelId: payload.channelId,
                    scope: payload.scope,
                    limit: 12,
                  });
                  for (const loop of openCommitments) {
                    if (loop.loopKind !== "action_commitment") continue;
                    if (loop.targetDayDate && loop.targetDayDate !== dayDate) continue;
                    if (admittedCommitmentIds.has(loop.id)) continue;
                    if (
                      loop.verificationStatus === "unverifiable_legacy" ||
                      loop.verificationStatus === "blocked"
                    ) {
                      continue;
                    }
                    admitSameDayActionCommitment(safeId, loop, {
                      globalCfg: options.globalCfg,
                      personasDir: options.personasDir,
                      nowMs,
                      sourceTurnId: loop.sourceTurnId ?? payload.sourceRef,
                    });
                  }
                } catch (err) {
                  warnNonFatal("world-dispatch:admitSameDayActionCommitment", err);
                }
              }
              if (payload.extracted.length > 0 || (payload.updates?.length ?? 0) > 0) {
                options.onOpenLoopsUpdated?.();
              }
            },
          }
        : {}),
    },
    { client },
  );

  return new EmaMicroDreamCoordinator({
    engine,
    state,
    d0MinBatchTurns: options.d0MinBatchTurns ?? 4,
    d0BatchDelayMs: options.d0BatchDelayMs ?? 150_000,
    isActorEnabled: () => {
      const ks = getOrCreateKernelStore(options.globalCfg);
      return ks.ensurePresence(safeId).enabled && !ks.isKillSwitchDisabled("dreaming");
    },
    idleFlushMs: options.idleFlushMs ?? 10 * 60_000,
    tailRefreshThresholdTokens: options.tailRefreshThresholdTokens ?? 18_000,
    refreshSessionOnIdle: true,
    onIdleSessionRotate: (oldSessionId) => {
      try {
        const latestChat = getPersonaChatState(safeId, options.personasDir);
        if (latestChat.worldRouteSessionId === oldSessionId) {
          latestChat.worldRouteSessionId = undefined;
          latestChat.updatedAt = new Date().toISOString();
          writeChatSessionAtomic(personaDir, latestChat);
        }
      } catch (err) {
    warnNonFatal("world-dispatch", err);
  }
    },
  });
}

/**
 * Strictly read-only status snapshot for a persona's Open Loops, Dream Journal & Quiet Policy.
 */
function resolveFallbackPinnedQQRoute(
  personaId: string,
  globalCfg: EmaGlobalConfig,
): RouteKey | undefined {
  const qqDefault = globalCfg.world.qqbot?.defaultPersona?.trim();
  const qqBinding = globalCfg.world.bindings?.qqbot?.trim();
  const primaryBoundPersona = qqBinding || qqDefault;
  const isBoundToQQ = primaryBoundPersona === personaId;
  if (!isBoundToQQ) return undefined;
  const qqDbPath = globalCfg.world.qqbot?.dbPath;
  if (!qqDbPath || !fs.existsSync(qqDbPath)) return undefined;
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
    const ch = typeof row?.channel_id === "string" ? row.channel_id.trim() : "";
    if (!ch) return undefined;
    return { world: "qqbot", channelId: ch, scope: ch };
  } catch {
    return undefined;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

export function readCompanionActivityStatusSnapshot(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  policy?: Partial<QuietPolicyConfig>;
}): {
  status: ActivitySchedulerStatus;
  openLoops: Array<{ id: string; title: string; status: string; scope: string; dueAtMs: number | null }>;
  recentJournal: Array<{ id: string; kind: string; mood: string; title: string; content: string; delivered: boolean; createdAtMs: number }>;
} | null {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) return null;

  const dbPath = path.join(options.personasDir, safeId, "activities.sqlite");
  const personaActivityCfg = options.globalCfg.activities?.personas?.[safeId];
  const storedSleep = readStoredSleepScheduleOverride(safeId, options.globalCfg);
  const policy: QuietPolicyConfig = {
    ...DEFAULT_QUIET_POLICY,
    ...(personaActivityCfg?.quietPolicy || {}),
    ...storedSleep,
    ...(options.policy || {}),
  };
  const { dayStartMs, dayEndMs } = getLocalTimeParts(Date.now(), policy.timeZone);
  const pinnedRoute = personaActivityCfg
    ? {
        world: personaActivityCfg.world,
        channelId: personaActivityCfg.channelId,
        scope: personaActivityCfg.scope,
      }
    : resolveFallbackPinnedQQRoute(safeId, options.globalCfg);
  const snap = readActivityStoreSnapshot(dbPath, dayStartMs, dayEndMs, pinnedRoute);
  const wakeBand = resolveEffectiveWakeBand({
    minWakeMinutes: personaActivityCfg?.minWakeMinutes ?? (personaActivityCfg?.heartbeatIntervalMinutes ? undefined : 20),
    maxWakeMinutes: personaActivityCfg?.maxWakeMinutes ?? (personaActivityCfg?.heartbeatIntervalMinutes ? undefined : 45),
    heartbeatIntervalMinutes: personaActivityCfg?.heartbeatIntervalMinutes,
  });
  const registeredActivities = ["actor-session-idle-wakeup"];

  return {
    status: {
      running: false,
      timerActive: false,
      rhythmMode: "organic",
      nextWakeAtMs: null,
      nextWakeReason: null,
      minWakeMinutes: wakeBand.minWakeMinutes,
      maxWakeMinutes: wakeBand.maxWakeMinutes,
      tickCount: 0,
      openLoopsCount: snap.openLoopsCount,
      journalCount: snap.journalCount,
      personaSentTodayCount: snap.deliveryStats.personaSentTodayCount,
      targetUnansweredStreak: snap.deliveryStats.targetUnansweredStreak,
      targetLastInboundAtMs: snap.deliveryStats.targetLastInboundAtMs,
      pinnedRoute: pinnedRoute
        ? {
            ...pinnedRoute,
            ...(personaActivityCfg?.label ? { label: personaActivityCfg.label } : {}),
          }
        : null,
      allowRouteDrift: false,
      lastActiveRoute: snap.deliveryStats.lastActiveRoute,
      quietPolicy: policy,
      registeredActivities,
      lastTick: null,
      recentTicks: [],
    },
    openLoops: snap.openLoops.map((l) => ({
      id: l.id,
      title: l.title,
      status: l.status,
      scope: l.scope,
      dueAtMs: l.dueAtMs,
    })),
    recentJournal: snap.recentJournal.map((j) => ({
      id: j.id,
      kind: j.kind,
      mood: j.mood,
      title: j.title,
      content: j.content,
      delivered: j.delivered,
      createdAtMs: j.createdAtMs,
    })),
  };
}

/**
 * Delivers an approved `ProactiveIntent` directly through the bound World adapter's controlled
 * `message.post` endpoint (strictly 1 message, strictly bound to `intent.world` + `intent.channelId`,
 * returning real adapter ACK). Never lets an unbounded `allow-all` session redirect the target.
 */
export async function deliverProactiveIntentToWorld(
  personaId: string,
  intent: ProactiveIntent,
  worldHub: SharedWorldHub,
  personasDir = getPersonasDir(),
  globalCfg?: EmaGlobalConfig,
  nowMs = Date.now(),
): Promise<DeliverIntentOutcome> {
  let safeId: string;
  let safeWorld: string;
  try {
    safeId = assertSafeId(personaId, "persona id");
    safeWorld = assertSafeId(intent.world, "world id");
  } catch {
    return { status: "failed", reason: "invalid_route_identifier" };
  }

  const effectiveCfg =
    globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: getDataRootOverride() ?? undefined,
      personasDir,
    });
  const deliverKernel = getOrCreateKernelStore(effectiveCfg);
  const presence = deliverKernel.ensurePresence(safeId);
  if (!presence.enabled) {
    return { status: "abstained", reason: "actor_disabled" };
  }
  if (
    deliverKernel.isKillSwitchDisabled("proactive_outbound") ||
    ((safeWorld === "qqbot" || safeWorld.startsWith("qq")) &&
      deliverKernel.isKillSwitchDisabled("qq_proactive"))
  ) {
    return { status: "abstained", reason: "kill_switch_blocked" };
  }
  const prefCat =
    intent.reason === "thought_share"
      ? "thought_share"
      : intent.reason === "commitment_followup"
        ? "commitment_followup"
        : intent.reason === "user_checkin"
          ? "user_checkin"
          : "life_share";
  const deliverPref = deliverKernel.getProactivePreferences(safeId).find((p) => p.category === prefCat);
  if (
    deliverPref &&
    (!deliverPref.enabled || (deliverPref.pausedUntilMs !== null && deliverPref.pausedUntilMs > nowMs))
  ) {
    return { status: "abstained", reason: deliverPref.pauseReason || "proactive_preference_blocked" };
  }
  let charName = safeId;
  try {
    const persona = getPersona(safeId, personasDir, globalCfg);
    charName =
      persona?.parsed?.persona?.persona?.display_name ||
      persona?.parsed?.persona?.persona?.name ||
      safeId;
  } catch {
    return { status: "failed", reason: "persona_lookup_failed" };
  }

  const text = intent.message.trim();
  if (!text && !intent.attachment) {
    return { status: "abstained", reason: "empty_proactive_message" };
  }
  if (text) {
    const claimCheck = validateCompanionOutboundClaims({
      personaId: safeId,
      globalCfg: effectiveCfg,
      mode: "proactive",
      bubbles: [text],
      nowMs,
    });
    if (!claimCheck.ok) {
      return { status: "abstained", reason: `outbound_claim_blocked:${claimCheck.reasonCode}` };
    }
  }

  const routePath = `/world/${encodeURIComponent(safeWorld)}/actions/message.post`;
  const mountedRoutes = worldHub.router.listRoutes();
  const hasPostRoute = mountedRoutes.some((r) => r.prefix === routePath);
  if (!hasPostRoute) {
    return { status: "failed", reason: `world_route_unavailable:${safeWorld}` };
  }

  try {
    const raw = await worldHub.router.read<unknown>(routePath, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: intent.channelId,
        message: text,
        content: text,
        sender: safeId,
        senderName: charName,
        actorId: `actor:${safeId}`,
        actorName: charName,
        proactive: true,
        ...(intent.attachment ? { attachment: intent.attachment } : {}),
      }),
    });

    let payload: Record<string, unknown> | undefined;
    if (raw instanceof Response) {
      if (!raw.ok) {
        const errBody = (await raw.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 260);
        return {
          status: "failed",
          reason: errBody ? `world_adapter_http_${raw.status}:${errBody}` : `world_adapter_http_${raw.status}`,
        };
      }
      const bodyText = await raw.text().catch(() => "");
      if (bodyText.trim()) {
        try {
          payload = JSON.parse(bodyText) as Record<string, unknown>;
        } catch {
          return { status: "failed", reason: "world_adapter_invalid_ack" };
        }
      }
    } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      payload = raw as Record<string, unknown>;
    }

    if (!payload) {
      return { status: "failed", reason: "world_adapter_missing_ack" };
    }
    if (payload.ok !== true) {
      return { status: "failed", reason: "world_adapter_rejected_post" };
    }

    const nestedResult =
      payload.result && typeof payload.result === "object" && !Array.isArray(payload.result)
        ? (payload.result as Record<string, unknown>)
        : undefined;
    const nestedItem =
      payload.item && typeof payload.item === "object" && !Array.isArray(payload.item)
        ? (payload.item as Record<string, unknown>)
        : undefined;
    const adapterMessageId =
      typeof nestedResult?.id === "string" && nestedResult.id.trim()
        ? nestedResult.id.trim()
        : typeof nestedItem?.id === "string" && nestedItem.id.trim()
          ? nestedItem.id.trim()
          : typeof payload.id === "string" && payload.id.trim()
            ? payload.id.trim()
            : typeof payload.messageId === "string" && payload.messageId.trim()
              ? payload.messageId.trim()
              : undefined;

    if (!adapterMessageId) {
      return { status: "failed", reason: "world_adapter_missing_message_id" };
    }

    return { status: "delivered", adapterMessageId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    const statusMatch = msg.match(/Route error \((\d{3})\)/);
    if (statusMatch) {
      return { status: "failed", reason: `world_adapter_http_${statusMatch[1]}` };
    }
    return { status: "failed", reason: "world_adapter_dispatch_error" };
  }
}

/**
 * Creates a per-persona `EmaActivityScheduler` with Open Loops, Dream Journal, Quiet Policy,
 * and strictly scope-filtered memory excerpts.
 */
const activeActivitySchedulers = new Map<string, EmaActivityScheduler>();

export function registerActiveActivityScheduler(personaId: string, scheduler: EmaActivityScheduler): void {
  activeActivitySchedulers.set(personaId, scheduler);
}

export function getActiveActivityScheduler(personaId: string): EmaActivityScheduler | undefined {
  return activeActivitySchedulers.get(personaId);
}

export function unregisterActiveActivityScheduler(personaId: string): void {
  activeActivitySchedulers.delete(personaId);
}

export function readStoredSleepScheduleOverride(
  personaId: string,
  globalCfg: EmaGlobalConfig,
): Partial<QuietPolicyConfig> {
  try {
    const store = getOrCreateKernelStore(globalCfg);
    const raw = store.getMeta(`sleep_schedule:${personaId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<QuietPolicyConfig>;
    const out: Partial<QuietPolicyConfig> = {};
    if (typeof parsed.quietHoursStartMinute === "number") {
      out.quietHoursStartMinute = parsed.quietHoursStartMinute;
    }
    if (typeof parsed.quietHoursEndMinute === "number") {
      out.quietHoursEndMinute = parsed.quietHoursEndMinute;
    }
    if (typeof parsed.timeZone === "string" && parsed.timeZone.trim()) {
      out.timeZone = parsed.timeZone.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export interface CreateCompanionActivitySchedulerOptions {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  policy?: Partial<QuietPolicyConfig>;
  heartbeatIntervalMs?: number;
  deliverIntent?: (intent: ProactiveIntent) => Promise<DeliverIntentOutcome>;
  decisionHost?: RunAutonomousWorldCycleOptions["host"];
  onActorWakeupCompleted?: (sessionId: string, outcome?: IdleWakeupActorSessionOutcome) => void;
  onQuietHoursTransition?: (event: { inQuietHours: boolean; nowMs: number; isInitialStart: boolean }) => void | Promise<void>;
  now?: () => number;
  useUnifiedLifeEngine?: boolean;
}

export function createCompanionActivityScheduler(options: CreateCompanionActivitySchedulerOptions): EmaActivityScheduler {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) {
    throw new Error(`Persona "${safeId}" not found in ${options.personasDir}.`);
  }
  const personaDir = path.join(options.personasDir, safeId);
  const statePath = path.join(personaDir, "cognitive-state.json");
  const activitiesDbPath = path.join(personaDir, "activities.sqlite");
  const projectId = options.projectId || "default_project";

  const store = new EmaActivityStore(activitiesDbPath);
  const registry = new EmaActivityRegistry();

  const personaActivityCfg = options.globalCfg.activities?.personas?.[safeId];
  const pinnedRoute = personaActivityCfg
    ? {
        world: personaActivityCfg.world,
        channelId: personaActivityCfg.channelId,
        scope: personaActivityCfg.scope,
      }
    : resolveFallbackPinnedQQRoute(safeId, options.globalCfg);
  const storedSleep = readStoredSleepScheduleOverride(safeId, options.globalCfg);
  const effectivePolicy: Partial<QuietPolicyConfig> = {
    ...(personaActivityCfg?.quietPolicy || {}),
    ...storedSleep,
    ...(options.policy || {}),
  };
  const hasExplicitHeartbeat =
    (options.heartbeatIntervalMs && Number.isFinite(options.heartbeatIntervalMs) && options.heartbeatIntervalMs > 0) ||
    Boolean(personaActivityCfg?.heartbeatIntervalMinutes);
  const wakeBand = resolveEffectiveWakeBand({
    minWakeMinutes: personaActivityCfg?.minWakeMinutes ?? (hasExplicitHeartbeat ? undefined : 20),
    maxWakeMinutes: personaActivityCfg?.maxWakeMinutes ?? (hasExplicitHeartbeat ? undefined : 45),
    heartbeatIntervalMinutes:
      options.heartbeatIntervalMs && Number.isFinite(options.heartbeatIntervalMs) && options.heartbeatIntervalMs > 0
        ? Math.round(options.heartbeatIntervalMs / 60_000)
        : personaActivityCfg?.heartbeatIntervalMinutes,
  });

  // Single-Actor Execution Invariant: route ALL idle wakeups directly into the companion's ONE
  // persistent `actor.session` (zero `default_agent` split-brain surrogates).
  return new EmaActivityScheduler({
    store,
    registry,
    policy: effectivePolicy,
    pinnedRoute,
    pinnedLabel: personaActivityCfg?.label,
    // Production never drifts silently: requires explicit [activities.personas.<id>] pinned route!
    allowRouteDrift: false,
    minWakeMinutes: wakeBand.minWakeMinutes,
    maxWakeMinutes: wakeBand.maxWakeMinutes,
    getCognitiveSocialContext: () => {
      try {
        const stateFile = path.join(personaDir, "cognitive-state.json");
        if (!fs.existsSync(stateFile)) return {};
        const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8")) as {
          softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
          commonGround?: any;
        };
        return {
          ...(Array.isArray(parsed.softThreads) ? { softThreads: parsed.softThreads } : {}),
          ...(parsed.commonGround && typeof parsed.commonGround === "object"
            ? { commonGround: parsed.commonGround }
            : {}),
        };
      } catch {
        return {};
      }
    },
    runIdleWakeupInActorSession: async (input) => {
      // One scheduler window owns one decision, not a social session followed
      // by a second model request. A deferred or invalid choice never falls through.
      const kernel = getOrCreateKernelStore(options.globalCfg);
      if (
        !input.preview &&
        !kernel.isKillSwitchDisabled("s5_reality_projection") &&
        !kernel.isKillSwitchDisabled("s5_item_writes")
      ) {
        const skip = { acted: false, postedProactive: false };
        if (kernel.isKillSwitchDisabled("autonomous_cycle")) return skip;
        assertKernelActorEnabled(safeId, options.personasDir, options.globalCfg, options.runtime);
        const snap = kernel.getSnapshot(safeId, { nowMs: input.nowMs });
        if (!snap.presence.enabled || snap.presence.posture === "sleeping") return skip;
        const socialDue = input.canPostProactive && input.dueOpenLoops.length > 0;
        if (!socialDue) {
          if (options.useUnifiedLifeEngine) {
            const tick = await runUnifiedEventDrivenLifeTick(safeId, {
              globalCfg: options.globalCfg,
              personasDir: options.personasDir,
              runtime: options.runtime,
              host: options.decisionHost,
              nowMs: input.nowMs,
            });
            const acted =
              tick.tier === "tier2_scheduled" ||
              tick.tier === "tier2_habit" ||
              (tick.tier === "tier3_tool" && (tick.toolResult?.choicesApplied ?? 0) > 0) ||
              (tick.tier === "tier1_plan" && Boolean(tick.planResult?.plan));
            return { acted, postedProactive: false };
          }
          const window = Math.floor(input.nowMs / 60_000);
          const gate = kernel.tryAcquireExecution(`household-wake:${safeId}:${window}`, 1);
          if (!gate.tokenId) return skip;
          // Burn once, including across crashes or an uncertain provider result.
          if (!kernel.settleExecution(gate.tokenId, "completed")) return skip;
          const result = await runSerializedPersonaTurn(safeId, () =>
            runToolAutonomousLifeCycle(safeId, {
              globalCfg: options.globalCfg,
              personasDir: options.personasDir,
              runtime: options.runtime,
              host: options.decisionHost,
              projectId,
              cycleKey: `organic_${window}`,
              nowMs: input.nowMs,
            }),
          );
          return { acted: result.choicesApplied > 0, postedProactive: false };
        }
      }
      const outcome = await dispatchWorldIdleWakeupToAgentSession(
        safeId,
        {
          ...input,
          interestsTopics: personaActivityCfg?.interests?.topics,
        },
        options.personasDir,
        {
          projectId,
          runtime: options.runtime,
          globalCfg: options.globalCfg,
        },
      );
      if (outcome.sessionId) {
        options.onActorWakeupCompleted?.(outcome.sessionId, outcome);
      }
      return outcome;
    },
    // Strictly filter to L0 items tagged with the exact target scope (never leak DM items to groups!)
    getScopedMemoryExcerpt: (scope: string) => {
      if (!scope || !fs.existsSync(statePath)) return "";
      try {
        const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
        const allL0 = Array.isArray(raw?.memoryIndex) ? raw.memoryIndex : [];
        const scopedL0 = allL0
          .filter(
            (m: any) =>
              typeof m?.setting === "string" &&
              m.setting.includes(scope) &&
              !m.rolledUpIntoEpochId,
          )
          .slice(-4);
        if (scopedL0.length === 0) return "";
        return formatMemoryIndexMarkdown(scopedL0, []);
      } catch {
        return "";
      }
    },
    onQuietHoursTransition: options.onQuietHoursTransition,
    deliverIntent: options.deliverIntent,
    ...(options.now ? { now: options.now } : {}),
    externalProactiveGate: (nowMs: number) => {
      try {
        const kernelStore = getOrCreateKernelStore(options.globalCfg);
        const presence = kernelStore.ensurePresence(safeId);
        if (!presence.enabled) {
          return { allow: false, reason: "actor_disabled" };
        }
        const killSwitches = kernelStore.getKillSwitches();
        if (killSwitches.proactive_outbound) {
          return { allow: false, reason: "kill_switch:proactive_outbound" };
        }
        const isQqRoute =
          pinnedRoute?.world === "qqbot" ||
          (typeof pinnedRoute?.world === "string" && pinnedRoute.world.startsWith("qq"));
        if (isQqRoute && killSwitches.qq_proactive) {
          return { allow: false, reason: "kill_switch:qq_proactive" };
        }
        const prefs = kernelStore.getProactivePreferences(safeId);
        for (const cat of ["life_share", "user_checkin"] as const) {
          const pref = prefs.find((p) => p.category === cat);
          if (
            pref &&
            (!pref.enabled || (pref.pausedUntilMs !== null && pref.pausedUntilMs > nowMs))
          ) {
            return {
              allow: false,
              reason: pref.pauseReason || "proactive_preference_blocked",
            };
          }
        }
        return { allow: true };
      } catch (err) {
        warnNonFatal("world-dispatch:externalProactiveGate", err);
        return { allow: false, reason: "external_proactive_gate_error" };
      }
    },
    onExternalProactiveDelivered: ({ momentKind, nowMs }) => {
      const mappedCat: ProactiveCategory =
        momentKind === "care_checkin" ? "user_checkin" : "life_share";
      const kernelStore = getOrCreateKernelStore(options.globalCfg);
      kernelStore.recordProactiveReplyOutcome(safeId, mappedCat, "sent", nowMs);
    },
  });
}

/**
 * Delivers an RFC-0001 `<Input>` XML batch into the companion's persistent Penguin Agent Session.
 * Unlike stateless `sendPersonaChatMessage`, the Agent keeps full session memory/KV cache,
 * executes `ema world post` directly to reply (or send multiple bubbles / schedule delayed
 * messages via background commands), and never scrapes plain text to auto-send.
 */
export async function dispatchWorldInputToAgentSession(
  personaId: string,
  batch: ReadonlyArray<EmaInput>,
  personasDir = getPersonasDir(),
  options?: {
    provider?: string;
    modelId?: string;
    projectId?: string;
    runtime?: UseEmaRuntimeOptions;
    globalCfg?: EmaGlobalConfig;
    mediaScratchpad?: EmaMediaScratchpad;
  },
): Promise<{
  personaId: string;
  sessionId: string;
  replyText: string;
  toolCallsCount: number;
  handledByAgent: true;
}> {
  const safeId = assertSafeId(personaId, "persona id");
  if (batch.length === 0) {
    assertKernelActorEnabled(safeId, personasDir, options?.globalCfg, options?.runtime);
    return {
      personaId: safeId,
      sessionId: "",
      replyText: "",
      toolCallsCount: 0,
      handledByAgent: true,
    };
  }
  const rawPrimaryWorld = batch[0]?.world?.trim() || "";
  const rawPrimaryChannel = batch[0]?.partId?.trim() || "";
  if (!rawPrimaryWorld || !rawPrimaryChannel) {
    throw new Error("[EMA Route Isolation] Cannot dispatch batch without world and channelId.");
  }
  for (const item of batch) {
    if (item.world !== rawPrimaryWorld || item.partId !== rawPrimaryChannel) {
      throw new Error(
        "[EMA Route Isolation] Refusing mixed-route batch dispatch across multiple worlds or channels.",
      );
    }
  }
  return runSerializedPersonaTurn(safeId, async () => {
  assertKernelActorEnabled(safeId, personasDir, options?.globalCfg, options?.runtime);
  const inboundNowMs = Date.now();
  const rawJoinedText = batch.map((m) => m.content || "").join(" ").trim();
  try {
    const kStore = resolveKernelStoreForDispatch(personasDir, options?.globalCfg, options?.runtime);
    const activePrefs = kStore.getProactivePreferences(safeId);
    for (const pref of activePrefs) {
      if (
        pref.enabled ||
        pref.pauseReason === "consecutive_unanswered_7d" ||
        pref.consecutiveUnanswered > 0
      ) {
        kStore.recordProactiveReplyOutcome(safeId, pref.category, "user_replied", inboundNowMs);
      }
    }
    if (NATURAL_PROACTIVE_UNSUBSCRIBE_RE.test(rawJoinedText)) {
      kStore.recordProactiveReplyOutcome(safeId, "life_share", "natural_unsubscribe", inboundNowMs);
      kStore.recordProactiveReplyOutcome(safeId, "thought_share", "natural_unsubscribe", inboundNowMs);
    }
  } catch (err) {
    warnNonFatal("world-dispatch:proactive-outcome", err);
  }
  const chat = getPersonaChatState(safeId, personasDir);
  const persona = getPersona(safeId, personasDir, options?.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName =
    persona?.profile?.owner ||
    (persona?.parsed?.persona as any)?.dataset?.protagonist_character ||
    "主人";
  const projectId = options?.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options?.runtime?.dataRoot);

  await ensureRegisteredPenguinAgent(
    safeId,
    charName,
    personasDir,
    options?.globalCfg,
    options?.runtime,
    projectId,
  );

  const resolvedModel = await resolveEffectivePersonaModel(
    safeId,
    personasDir,
    options?.runtime,
    projectId,
    { provider: options?.provider, modelId: options?.modelId },
  );
  let provider = resolvedModel.provider;
  let modelId = resolvedModel.modelId;

  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;

  let effectiveBatch: ReadonlyArray<EmaInput> = batch;
  let inlineImageUrls: string[] = [];
  const hasAttachments = batch.some((item) => item.attachments && item.attachments.length > 0);
  if (hasAttachments) {
    let tempScratchpad: EmaMediaScratchpad | null = null;
    const scratchpad =
      options?.mediaScratchpad ??
      (options?.globalCfg?.world?.dataDir
        ? (tempScratchpad = new EmaMediaScratchpad({
            dir: path.join(options.globalCfg.world.dataDir, "media-scratchpad"),
          }))
        : null);
    if (scratchpad) {
      try {
        const prepared = await scratchpad.prepareBatch(batch);
        effectiveBatch = prepared.batch;
        inlineImageUrls = prepared.inlineImages.map((img) => img.imageUrl);
      } finally {
        tempScratchpad?.dispose();
      }
    }
  }

  const primaryWorld = effectiveBatch[0]?.world?.trim() || "";
  const primaryChannel = effectiveBatch[0]?.partId?.trim() || "";
  if (!primaryWorld || !primaryChannel) {
    throw new Error("[EMA Route Isolation] Cannot dispatch batch without world and channelId.");
  }
  for (const item of effectiveBatch) {
    if (item.world !== primaryWorld || item.partId !== primaryChannel) {
      throw new Error(
        "[EMA Route Isolation] Refusing mixed-route batch dispatch across multiple worlds or channels.",
      );
    }
  }

  const joinedUserText = effectiveBatch.map((m) => m.content || "").join(" ").trim();
  const flowState = sharedConversationFlowTracker.recordUserTurn({
    world: primaryWorld,
    channelId: primaryChannel,
    text: joinedUserText,
    nowMs,
  });

  const effectiveAppDataDir =
    options?.globalCfg?.appDataDir ||
    (options?.runtime?.dataRoot
      ? path.join(options.runtime.dataRoot, "projects", projectId)
      : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = path.join(effectiveAppDataDir, "agents", chat.agentId, "agent_state", "AGENTS.md");
  const currentStyleHash = computeAgentsStylePrefixHash(agentsMdPath);

  // Unified single-stream foreground route session (`actor.session`) per companion (RFC-0001 / RFC-0007).
  // Automatically rotates when AGENTS.md style/persona sections change or after idle context slimming.
  const targetSessionId =
    chat.worldRouteSessionId &&
    currentStyleHash &&
    chat.worldRouteStyleHash &&
    chat.worldRouteStyleHash !== currentStyleHash
      ? undefined
      : chat.worldRouteSessionId;

  // Normalize opaque hex QQ OpenIDs (e.g. 4B2092CD...) to the friendly protagonist name when no
  // human nickname is available, so the companion doesn't slip into distant stranger/third-person tone.
  const normalizedBatch: ReadonlyArray<EmaInput> = effectiveBatch.map((item) => {
    const friendlyName = normalizeFriendlySpeakerName(
      item.sender?.name,
      item.sender?.id,
      protagonistName,
    );
    if (friendlyName === item.sender?.name) return item;
    return {
      ...item,
      sender: {
        ...item.sender,
        name: friendlyName,
      },
    };
  });

  const effectiveInputCfg =
    options?.globalCfg ??
    ensureEmaGlobalConfig({
      dataRoot: options?.runtime?.dataRoot ?? getDataRootOverride() ?? undefined,
      configPath: options?.runtime?.configPath,
      personasDir,
    });
  const lastMessageAtIso = chat.messages[chat.messages.length - 1]?.at;
  const unifiedCtx = buildUnifiedCompanionContext(safeId, personasDir, effectiveInputCfg, nowMs, {
    queryText: joinedUserText,
    lastMessageAtIso,
  });

  // When booting a freshly rotated slim session, pass a compact 8-turn cross-channel recap
  // (tagged [QQ] / [网页]) so continuity across channels and persona tone stay 100% intact.
  const recentTurnsRecap = !targetSessionId
    ? buildRecentTurnsRecapXml(chat.messages.filter(m=>m.world===primaryWorld&&m.channel===primaryChannel), charName, protagonistName, 8)
    : undefined;

  const prompt = buildWorldAgentTurnPrompt(normalizedBatch, nowMs, explicitWorldUrl, {
    inlineImagesCount: inlineImageUrls.length,
    personaId: safeId,
    flowState,
    recentTurnsRecap,
    kernelManifestXml: unifiedCtx.kernelManifestXml,
    todayPlanSummary: unifiedCtx.todayPlanSummary,
    activeCommitmentsSummary: unifiedCtx.activeCommitmentsSummary,
    recentMemoryContext: unifiedCtx.recentMemoryContext,
    timeGapContext: unifiedCtx.timeGapContext,
    decoupleEmbodiedActions: true,
  });

  const batchKey = normalizedBatch.map((m) => m.id || String(m.timestamp || nowMs)).join(",");
  const submissionKey = `world-input:${safeId}:${primaryWorld}:${primaryChannel}:${batchKey}`;
  const budget = createChatSubmission({ personaId: safeId, personasDir, cfg: effectiveInputCfg,
    naturalKey: submissionKey, provider, modelId, world: primaryWorld, promptLength: prompt.length });
  const inputGate = acquireWorldExecutionGate(safeId, submissionKey, personasDir, effectiveInputCfg, options?.runtime);
  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  let res;
  try {
    res = await withCommunicationWindowLock(safeId, () =>
      client.runInPersistentSession(prompt, {
        submitTask: budget.submit,
        sessionId: targetSessionId,
        agentId: chat.agentId,
        projectId,
        provider,
        modelId,
        approvalMode: "allow-all",
        ...foregroundThinkingOptions(safeId, personasDir),
        title: `${charName} · ${primaryWorld} 常驻会话`,
        ...(inlineImageUrls.length > 0 ? { images: inlineImageUrls } : {}),
      }),
    );
    budget.finish(res);
    if (res.provider && res.modelId) {
      provider = res.provider;
      modelId = res.modelId;
    }
    inputGate.settle("completed");
  } catch (err) {
    inputGate.settle("delivery_unknown");
    throw err;
  }

  // Re-read latest chat-session.json right before appending visibility rows so Studio turns are not clobbered.
  const nowIso = new Date(nowMs).toISOString();
  const latestChat = getPersonaChatState(safeId, personasDir);
  for (const item of normalizedBatch) {
    const attLabels = (item.attachments ?? []).map((att) =>
      att.kind === "image" || att.kind === "sticker" ? "[图片]" : `[${att.kind}]`,
    );
    const displayText = [item.content, ...attLabels].filter(Boolean).join(" ").trim();
    latestChat.messages.push({
      id: item.id || `msg_u_${nowMs}`,
      role: "user",
      speaker: "player",
      text: displayText || "[附件]",
      at: new Date(item.timestamp || nowMs).toISOString(),
      world: item.world,
      channel: item.partId,
      senderId: item.sender.id,
      senderName: item.sender.name,
    });
  }
  const postedReplyBubbles = extractOutboundMessageTextsFromToolCalls(res.toolCalls);
  const parsedCompanionReply = parseCompanionChatReply(res.text || "", { allowSilent: true });
  let effectivePostedBubbles = postedReplyBubbles;
  let safeReplyText = res.text;
  let safeOs = parsedCompanionReply.os;

  if (postedReplyBubbles.length > 0) {
    const validation = validateCompanionOutboundClaims({
      personaId: safeId,
      globalCfg: effectiveInputCfg,
      mode: "controlled_world_turn",
      bubbles: postedReplyBubbles,
      actionText: parsedCompanionReply.action,
      nowMs: Date.now(),
    });
    if (!validation.ok) {
      const fallback = validation.safeFallbackText || "我现在还不清楚哪里能办到这件事，也还没有实际出门或拿到对应的东西。";
      effectivePostedBubbles = [fallback];
      safeReplyText = fallback;
      safeOs = "";
    }
  } else if (parsedCompanionReply.bubbles.length > 0 || parsedCompanionReply.action) {
    const validation = validateCompanionOutboundClaims({
      personaId: safeId,
      globalCfg: effectiveInputCfg,
      mode: "controlled_world_turn",
      bubbles: parsedCompanionReply.bubbles,
      actionText: parsedCompanionReply.action,
      nowMs: Date.now(),
    });
    if (!validation.ok) {
      safeReplyText = validation.safeFallbackText || "我现在还不清楚哪里能办到这件事，也还没有实际出门或拿到对应的东西。";
      safeOs = "";
    }
  }

  const replySentIso = new Date().toISOString();
  const createdMsgsForIntent: PersonaChatMessage[] = [];
  for (let idx = 0; idx < effectivePostedBubbles.length; idx++) {
    const companionMsg: PersonaChatMessage = {
      id: `msg_c_${nowMs}_${idx}`,
      role: "companion",
      speaker: safeId,
      ...(idx === 0 && safeOs ? { os: safeOs } : {}),
      text: effectivePostedBubbles[idx],
      at: replySentIso,
      world: primaryWorld,
      channel: primaryChannel,
    };
    latestChat.messages.push(companionMsg);
    createdMsgsForIntent.push(companionMsg);
  }
  latestChat.worldRouteSessionId = res.sessionId;
  if (currentStyleHash) {
    latestChat.worldRouteStyleHash = currentStyleHash;
  }
  latestChat.updatedAt = nowIso;
  writeChatSessionAtomic(path.join(personasDir, safeId), latestChat);
  try {
    const intentStore = getOrCreateKernelStore(effectiveInputCfg);
    recordChatWorldIntentCue(intentStore, safeId, joinedUserText, createdMsgsForIntent, nowMs);
  } catch (err) {
    warnNonFatal("world-dispatch:record-world-intent", err);
  }
  emitChatUpdatedInvalidation(safeId, effectiveInputCfg);
  if (effectivePostedBubbles.length > 0) {
    sharedConversationFlowTracker.recordCompanionTurn({
      world: primaryWorld,
      channelId: primaryChannel,
      texts: effectivePostedBubbles,
      nowMs: Date.now(),
    });
  }

  if (
    (effectivePostedBubbles.length > 0 || parsedCompanionReply.bubbles.length > 0) &&
    joinedUserText.trim().length > 0
  ) {
    try {
      const kStore = getOrCreateKernelStore(effectiveInputCfg);
      const memoryHints: string[] = [joinedUserText];
      const statePath = path.join(personasDir, safeId, "cognitive-state.json");
      if (fs.existsSync(statePath)) {
        const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as Partial<CompanionCognitiveState>;
        if (Array.isArray(raw.softThreads)) {
          for (const th of raw.softThreads.slice(-3).reverse()) {
            if (th?.topic) memoryHints.push(`${th.topic} ${th.context || ""}`.trim());
          }
        }
        if (Array.isArray(raw.memoryIndex)) {
          for (const item of raw.memoryIndex.filter(m=>!m.scope?.startsWith("private:studio:")).slice(-3).reverse()) {
            if (item?.title || item?.summary) {
              memoryHints.push(`${item.title || ""} ${item.summary || ""}`.trim());
            }
          }
        }
      }
      kStore.syncDerivedGoals(safeId, { memoryHints }, Date.now());
    } catch (err) {
      warnNonFatal("world-dispatch:sync-derived-goals-after-chat", err);
    }
  }

  return {
    personaId: safeId,
    sessionId: res.sessionId,
    replyText: safeReplyText,
    toolCallsCount: res.toolCallsCount,
    handledByAgent: true,
  };
  });
}

