import { createBoundedTextHost } from "./bounded-text-transport.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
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
  ABUNDANCE_RECIPES,
  buildLifeSetbackFeedback,
  hasMatchingSourceOffering,
  listPlaceSourceStatuses,
  matchCommitmentRequiredEffects,
  resolveAbundanceRecipe,
  validateOutboundRealityClaims,
  type ActorExperienceRecord,
  type SyncDerivedGoalsInput,
  type AvailablePlanWindow,
  type CommitmentSpec,
  type DailyPlanItem,
  type EffectEvidence,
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
import {
  AUTONOMOUS_TEXT_DELTA,
  assertBoundedTextRunner,
  autonomousTextRoute,
  liveSubmissionPolicy, canAffordTrackedProviderCall,
  getOrCreateBudgetLedgerForPersona,
  type AutonomousTextResult,
} from "./budget-ledger.js";
import {
  ensureRegisteredPenguinAgent,
  getPersonaChatState,
  parseCompanionChatReply,
  writeChatSessionAtomic,
} from "./chat-session.js";
import { resolveEffectivePersonaLightModel, resolvePenguinServerConnection } from "./model-catalog.js";
import { getPersona, getPersonaModelConfig } from "./persona-store.js";
import {
  applyReadingChoice,
  readingView,
  scheduledReadingStep,
  type ReadingChoice,
} from "./reading-continuity.js";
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
  targetItemId?: string;
  targetContainerId?: string;
  sourceId?: string;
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

type L2Choice = AllowedTransition | ReadingChoice;

type L2Option = {
  letter: string;
  number: string;
  label: string;
  transition: L2Choice;
};

function optionLetter(position: number): string {
  let letter = "";
  for (let n = position; n > 0; n = Math.floor((n - 1) / 26)) {
    letter = String.fromCharCode(65 + ((n - 1) % 26)) + letter;
  }
  return letter;
}

// The short names are local to this one kernel opportunity. Keep the entire server
// option, including its targets and versions, even if several options share an actionId.
export const MAX_L2_MENU_OPTIONS = 16;

function isCoreLifeUse(t: AllowedTransition): boolean {
  return (
    t.actionId.startsWith("use:read:") ||
    t.actionId.startsWith("use:turn_on:") ||
    t.actionId.startsWith("use:turn_off:") ||
    t.actionId.startsWith("use:eat:") ||
    t.actionId.startsWith("use:drink:") ||
    t.actionId.startsWith("use:arrange_flower:") ||
    t.actionId.startsWith("use:open_umbrella:") ||
    t.actionId.startsWith("use:close_umbrella:")
  );
}

/**
 * Derive the bounded, non-redundant L2 actor menu from a full kernel snapshot.
 * Preserves the exact server-authored transition/reading objects so selection
 * revalidation and submitIntent verification stay 100% consistent.
 */
export function selectBoundedL2Choices(
  snapshot: KernelSnapshot,
  readingChoices: readonly ReadingChoice[],
  maxOptions = MAX_L2_MENU_OPTIONS,
): L2Choice[] {
  const transitions = snapshot.opportunity.allowedTransitions;
  const boundLimit = Math.max(1, maxOptions);
  const rest = transitions.filter((t) => t.kind === "rest");
  const noAction = transitions.filter((t) => t.kind === "no_action");
  const reserved: L2Choice[] = [...rest, ...noAction];

  const hasConcreteRead = transitions.some((t) => t.actionId.startsWith("use:read:"));
  const itemsWithAction = new Set(
    transitions
      .filter(
        (t) =>
          (t.kind === "use" ||
            t.kind === "take" ||
            t.kind === "place" ||
            t.kind === "wear" ||
            t.kind === "takeoff") &&
          t.targetItemId,
      )
      .map((t) => t.targetItemId!),
  );
  const containerKindById = new Map(
    (snapshot.authorizedContainers ?? []).map((c) => [c.containerId, c.containerKind]),
  );

  const goals: AllowedTransition[] = [];
  const primaryUses: AllowedTransition[] = [];
  const crafts: AllowedTransition[] = [];
  const wears: AllowedTransition[] = [];
  const takeoffs: AllowedTransition[] = [];
  const acquires: AllowedTransition[] = [];
  const otherUses: AllowedTransition[] = [];
  const moves: AllowedTransition[] = [];
  const hiddenContainerObserves: AllowedTransition[] = [];
  const surfaceObserves: AllowedTransition[] = [];
  const itemObserves: AllowedTransition[] = [];
  const places: AllowedTransition[] = [];
  const takes: AllowedTransition[] = [];
  const activities: AllowedTransition[] = [];
  const interacts: AllowedTransition[] = [];
  const evolves: AllowedTransition[] = [];

  for (const t of transitions) {
    if (t.kind === "rest" || t.kind === "no_action") continue;
    if (t.actionId === "action:wake_up" && snapshot.presence.posture !== "sleeping") continue;
    if (t.actionId === "action:read_book" && hasConcreteRead) continue;
    if (t.kind === "observe") {
      if (t.targetItemId) {
        if (!itemsWithAction.has(t.targetItemId)) itemObserves.push(t);
        continue;
      }
      if (t.targetContainerId) {
        if (containerKindById.get(t.targetContainerId) === "container_object") {
          hiddenContainerObserves.push(t);
        } else {
          surfaceObserves.push(t);
        }
        continue;
      }
    }
    if (t.kind === "goal") {
      goals.push(t);
    } else if (t.kind === "use") {
      if (isCoreLifeUse(t)) primaryUses.push(t);
      else otherUses.push(t);
    } else if (t.kind === "craft") {
      crafts.push(t);
    } else if (t.kind === "wear") {
      wears.push(t);
    } else if (t.kind === "takeoff") {
      takeoffs.push(t);
    } else if (t.kind === "acquire") {
      acquires.push(t);
    } else if (t.kind === "move") {
      moves.push(t);
    } else if (t.kind === "place") {
      places.push(t);
    } else if (t.kind === "take") {
      takes.push(t);
    } else if (t.kind === "activity") {
      activities.push(t);
    } else if (t.kind === "interact") {
      interacts.push(t);
    } else if (t.kind === "evolve") {
      evolves.push(t);
    }
  }

  // Round-robin placement options across held items so every held item keeps at least
  // one placement target when carrying multiple items in multi-slot rooms.
  const interleavedPlaces: AllowedTransition[] = [];
  if (places.length > 0) {
    const byItem = new Map<string, AllowedTransition[]>();
    for (const p of places) {
      const key = p.targetItemId ?? p.actionId;
      const group = byItem.get(key);
      if (group) group.push(p);
      else byItem.set(key, [p]);
    }
    const groups = [...byItem.values()];
    for (let depth = 0; interleavedPlaces.length < places.length; depth++) {
      let pushed = false;
      for (const group of groups) {
        if (depth < group.length) {
          interleavedPlaces.push(group[depth]!);
          pushed = true;
        }
      }
      if (!pushed) break;
    }
  }

  // Keep at most 1 container takeoff + 1 held takeoff before takes/primaryUses so multiple
  // surface destinations never crowd out picking up umbrella/items in multi-slot rooms.
  const primaryTakeoffs: AllowedTransition[] = [];
  const extraTakeoffs: AllowedTransition[] = [];
  let sawContainerTakeoff = false;
  let sawHeldTakeoff = false;
  for (const t of takeoffs) {
    if (t.targetContainerId) {
      if (!sawContainerTakeoff) {
        primaryTakeoffs.push(t);
        sawContainerTakeoff = true;
      } else {
        extraTakeoffs.push(t);
      }
    } else if (!sawHeldTakeoff) {
      primaryTakeoffs.push(t);
      sawHeldTakeoff = true;
    } else {
      extraTakeoffs.push(t);
    }
  }

  const prioritized: L2Choice[] = [
    ...readingChoices,
    ...goals,
    ...moves,
    ...crafts,
    ...wears,
    ...primaryTakeoffs,
    ...acquires,
    ...primaryUses,
    ...hiddenContainerObserves,
    ...interleavedPlaces,
    ...takes,
    ...extraTakeoffs,
    ...otherUses,
    ...itemObserves,
    ...activities,
    ...interacts,
    ...evolves,
    ...surfaceObserves,
  ];

  const keptReserved = reserved.slice(0, boundLimit);
  const bodyCap = Math.max(0, boundLimit - keptReserved.length);
  const seen = new Set<L2Choice>();
  const body: L2Choice[] = [];
  for (const choice of prioritized) {
    if (body.length >= bodyCap) break;
    if (seen.has(choice)) continue;
    seen.add(choice);
    body.push(choice);
  }
  return [...body, ...keptReserved];
}

function bindL2Options(transitions: readonly L2Choice[]): L2Option[] {
  return transitions.map((transition, index) => ({
    letter: optionLetter(index + 1),
    number: String(index + 1),
    label: transition.label.replace(/\s+/gu, " ").trim(),
    transition,
  }));
}

function sanitizeL2PromptText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/(?:goal|item|slot|container|src|action|move|interact|use|acquire|craft|wear|takeoff|observe|place|take):[a-zA-Z0-9_:-]*/gi, "")
    .replace(/\b(?:fact|evt|act|goal|prop|rcpt|opp|exec)_[a-zA-Z0-9_-]+\b/gi, "")
    .replace(/\b(?:actionId|targetItemId|FactToken|JSON)\b/gi, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function readL2MemoryAndSoftThreadHints(personaDir?: string): string[] {
  if (!personaDir) return [];
  const statePath = path.join(personaDir, "cognitive-state.json");
  if (!fs.existsSync(statePath)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as Partial<CompanionCognitiveState>;
    const hints: string[] = [];
    if (Array.isArray(raw.memoryIndex)) {
      for (const item of raw.memoryIndex.slice(-3).reverse()) {
        if (!item) continue;
        const title = sanitizeL2PromptText(item.title);
        const sum = sanitizeL2PromptText(item.summary).slice(0, 80);
        const combined = title && sum ? `${title}：${sum}` : title || sum;
        if (combined) hints.push(combined);
        if (hints.length >= 3) break;
      }
    }
    if (hints.length < 3 && Array.isArray(raw.softThreads)) {
      for (const th of raw.softThreads.slice(-3).reverse()) {
        if (!th?.topic) continue;
        const topic = sanitizeL2PromptText(th.topic);
        const ctx = sanitizeL2PromptText(th.context).slice(0, 60);
        const combined = topic && ctx ? `${topic}（${ctx}）` : topic;
        if (combined) hints.push(combined);
        if (hints.length >= 3) break;
      }
    }
    return hints.slice(0, 3);
  } catch (err) {
    warnNonFatal("l2-policy:read-cognitive-state", err);
    return [];
  }
}

function buildL2ActorPolicyPrompt(
  charName: string,
  snapshot: KernelSnapshot,
  options: readonly L2Option[],
  readingLines: string[],
  personaDir?: string,
): string {
  const { currentLocation, activeGoals } = snapshot.opportunity;
  const memoryHints = readL2MemoryAndSoftThreadHints(personaDir);
  const experienceHints = (snapshot.recentExperiences ?? [])
    .filter((e) => e.kind === "setback" || e.kind === "highlight")
    .slice(0, 2)
    .map((e) => sanitizeL2PromptText(e.summary))
    .filter(Boolean);
  const goalHints = activeGoals
    .slice(0, 5)
    .map((g) => {
      const title = sanitizeL2PromptText(g.title);
      const fb = g.lastFeedback ? sanitizeL2PromptText(g.lastFeedback) : "";
      return fb ? `${title}（上次遇到：${fb}）` : title;
    })
    .filter(Boolean);

  return [
    `你是「${charName}」，现在独自在「${currentLocation.name}」度过空闲时间。`,
    ...(snapshot.worldWeather ? [`当前天气：${sanitizeL2PromptText(snapshot.worldWeather.summary)}`] : []),
    `身上穿着：${snapshot.wornItems?.map((it) => sanitizeL2PromptText(it.name)).join("、") || "无"}`,
    `随身带着：${snapshot.heldItems?.map((it) => sanitizeL2PromptText(it.name)).join("、") || "无"}`,
    `在意的事：${goalHints.join("；") || "无"}`,
    ...(memoryHints.length > 0 ? [`近期记忆与线索：${memoryHints.join("；")}`] : []),
    ...(experienceHints.length > 0 ? [`近期经历与小遗憾：${experienceHints.join("；")}`] : []),
    `最近的经历：${
      snapshot.recentEvents
        .slice(0, 3)
        .map((e) => sanitizeL2PromptText(e.summary))
        .filter(Boolean)
        .join("；") || "无"
    }`,
    ...readingLines,
    `想法可以自由写一句，最后一步只从此刻能做的事里选一件：`,
    ...options.map((o) => `${o.letter}/${o.number}. ${o.label}`),
    `可以先自由写一句内心想法，再在最后一行写明选择（例如“想法：……\n选择：B”或“我选 A”）。也可以说“不选”。`,
  ].join("\n");
}

function matchSingleAutonomousChoiceLine(
  lineText: string,
  options: readonly L2Option[],
): L2Choice | "abstain" | null {
  const raw = lineText.trim();
  const text = raw.replace(/[。.!！]$/u, "").trim();
  if (!text || /[\r\n]/u.test(text)) return null;
  if (
    /^(?:我)?(?:这次)?(?:暂时|先|暂)?(?:不选(?:择)?|不行动|跳过|什么也不做)(?:了|吧)?$/u.test(text) ||
    /^(?:选择|选项)\s*[:：]\s*(?:暂时|先|暂)?(?:不选(?:择)?|不行动|跳过|什么也不做)(?:了|吧)?$/u.test(text)
  ) {
    return "abstain";
  }
  const choice = text
    .replace(/^(?:我想选|我选择|我选|我想|就选|选择|选项|选)\s*[:：]?\s*/u, "")
    .replace(/吧$/u, "")
    .trim();
  if (!choice) return null;
  const letter = /^[a-z]+$/i.test(choice) ? choice.toUpperCase() : null;
  const matches = options.filter(
    (o) =>
      raw === o.label ||
      text === o.label ||
      choice === o.label ||
      choice === `「${o.label}」` ||
      choice === `“${o.label}”` ||
      letter === o.letter ||
      choice === o.number ||
      choice === `${o.letter}/${o.number}` ||
      choice === `第${o.number}个`,
  );
  return matches.length === 1 ? matches[0]!.transition : null;
}

export function parseModelAutonomousReply(
  rawText: string,
  options: readonly L2Option[],
): { choice: L2Choice | "abstain" | null; thoughtText: string | null } {
  const raw = rawText.trim();
  if (!raw) return { choice: null, thoughtText: null };

  const lines = raw
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return { choice: null, thoughtText: null };

  if (lines.length === 1) {
    const osInline = /^<OS>([\s\S]*?)<\/OS>\s+(.+)$/i.exec(lines[0]!);
    if (osInline) {
      const thought = osInline[1]!.replace(/\s+/gu, " ").trim();
      return {
        choice: matchSingleAutonomousChoiceLine(osInline[2]!, options),
        thoughtText: thought ? thought.slice(0, 240) : null,
      };
    }
    return {
      choice: matchSingleAutonomousChoiceLine(lines[0]!, options),
      thoughtText: null,
    };
  }

  const lastLine = lines[lines.length - 1]!;
  const priorLines = lines.slice(0, -1);

  for (const prev of priorLines) {
    if (
      /^(?:选择|选项|我选择|我选|我想选|就选)\s*[:：]/u.test(prev) ||
      (!/<\/?OS>/i.test(prev) &&
        !/^(?:想法|内心想法|内心|思考|OS)\s*[:：]/u.test(prev) &&
        matchSingleAutonomousChoiceLine(prev, options) !== null)
    ) {
      return { choice: null, thoughtText: null };
    }
  }

  const cleanedThought = priorLines
    .map((l) =>
      l
        .replace(/<\/?OS>/gi, " ")
        .replace(/^(?:想法|内心想法|内心|思考|OS)\s*[:：]\s*/u, "")
        .trim(),
    )
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/gu, " ")
    .trim();

  return {
    choice: matchSingleAutonomousChoiceLine(lastLine, options),
    thoughtText: cleanedThought ? cleanedThought.slice(0, 240) : null,
  };
}

// Whole replies only. No extraction of commands, targets, notes or partial labels from prose.
function parseModelAutonomousChoices(
  rawText: string,
  options: readonly L2Option[],
): L2Choice | "abstain" | null {
  return parseModelAutonomousReply(rawText, options).choice;
}

function matchExplicitChoice(
  choice: AutonomousWorldChoiceInput,
  options: readonly AllowedTransition[],
): AllowedTransition | null {
  if (!choice || typeof choice.actionId !== "string") return null;
  const keys = ["targetLocationId", "targetObjectId", "targetItemId", "targetContainerId", "sourceId"] as const;
  const matches = options.filter(
    (intent) =>
      intent.actionId === choice.actionId.trim() &&
      keys.every(
        (key) =>
          choice[key] === undefined ||
          (typeof choice[key] === "string" && choice[key].trim() === intent[key]),
      ),
  );
  return matches.length === 1 ? matches[0]! : null;
}

/** All autonomous text, including social idle wakeups, passes this boundary.
 * The task counter is charged first. There is no await between the monetary
 * decision and the commit. The final kernel check starts dispatch synchronously
 * under its write lock, without holding a transaction across an await. */
export async function runBudgetedAutonomousText<T extends AutonomousTextResult>(options: {
  safeId: string;
  personasDir: string;
  effectiveCfg: EmaGlobalConfig;
  naturalKey: string;
  summary: string;
  world: string;
  route: ReturnType<typeof autonomousTextRoute>;
  fence: TextFence;
}, execute: (gate: TextSubmission) => Promise<T>): Promise<T> {
  const { safeId, personasDir, effectiveCfg, naturalKey, summary, world, route } = options;
  const { provider, modelId, maxInputTokens, maxOutputTokens, costMicros } = route;
  const policy = liveSubmissionPolicy(effectiveCfg, personasDir);
  const ledger = getOrCreateBudgetLedgerForPersona(safeId, personasDir);
  if (!ledger) throw new Error("BUDGET_LEDGER_UNAVAILABLE_FAIL_CLOSED");
  const preflight = canAffordTrackedProviderCall({
    personaId: safeId, personasDir, ledger, policy, provider, modelId,
    track: "leisure", category: "world_proactive",
    estimatedPromptTokens: maxInputTokens, estimatedResponseTokens: maxOutputTokens,
  });
  if (!preflight.allowed) throw new Error(preflight.reasonCode);
  // The preflight is NOT authority to execute. Recheck under BEGIN IMMEDIATE.
  const maxCostMicros = costMicros(maxInputTokens, maxOutputTokens);
  const { dayStartMs, dayEndMs } = getLocalTimeParts(ledger.now(), policy.timeZone);
  const hold = ledger.reserveAutonomousText({
    attemptKey: naturalKey, provider, model: modelId, world, summary, policy,
    maxCostMicros, readPolicy: () => liveSubmissionPolicy(effectiveCfg, personasDir),
  });
  if (!hold.allow || !hold.reservationId) throw new Error(`BUDGET_GATE_DENIED:${hold.reason}`);
  const store = getOrCreateKernelStore(effectiveCfg);
  const fence = { ...options.fence, spendDayStartMs: dayStartMs, spendDayEndMs: dayEndMs };
  const marker = path.join(getAgentStateDir(safeId, effectiveCfg), ".ema_disabled");
  let submitted = false;
  const gate: TextSubmission = {
    check: () => store.withAutonomousTextSubmission(fence, () => {
      if (fs.existsSync(marker)) throw new Error("ACTOR_DISABLED_FAIL_CLOSED");
    }),
    submit: send => store.withAutonomousTextSubmission(fence, () => {
      if (submitted || fs.existsSync(marker)) throw new Error("EXECUTION_GUARD_BLOCKED: INVALID_SUBMISSION");
      // A switch/cap edit during session setup must take effect before POST.
      const live = liveSubmissionPolicy(effectiveCfg, personasDir);
      if (JSON.stringify(live) !== JSON.stringify(policy) || !live.modelCallsEnabled) {
        throw new Error("BUDGET_POLICY_CHANGED_FAIL_CLOSED");
      }
      submitted = true;
      return send();
    }),
  };
  gate.check();
  const result = await execute(gate);
  if (!submitted) throw new Error("EXECUTION_GUARD_BLOCKED: MISSING_SUBMISSION_FENCE");
  if ((result.provider && result.provider !== provider) || (result.modelId && result.modelId !== modelId)) {
    throw new Error("BUDGET_MODEL_MISMATCH_FAIL_CLOSED");
  }
  if (result.finalUsage) {
    const { inputTokens, outputTokens, costUsd } = result.finalUsage;
    if (!Number.isSafeInteger(inputTokens) || inputTokens <= 0 || !Number.isSafeInteger(outputTokens) ||
        outputTokens < 0 || !Number.isFinite(costUsd) || costUsd <= 0) {
      throw new Error("BUDGET_INVALID_USAGE_FAIL_CLOSED");
    }
    const actualMicros = Math.max(Math.ceil(costUsd * 1_000_000), costMicros(inputTokens, outputTokens));
    const breach = inputTokens > maxInputTokens || outputTokens > maxOutputTokens || actualMicros > maxCostMicros;
    // Never refund a contract breach. Record a larger confirmed charge in full.
    ledger.settleAutonomousText(hold.reservationId, {
      costMicros: breach ? Math.max(maxCostMicros, actualMicros) : actualMicros,
      promptTokens: inputTokens, responseTokens: outputTokens,
    });
    if (breach) throw new Error("BUDGET_BOUND_VIOLATION");
  }
  return result;
}

async function runHostPrompt(
  run: NonNullable<WorkbenchHost["run"]>,
  host: WorkbenchHost,
  agentId: string,
  prompt: string,
  gate: TextSubmission,
): Promise<AutonomousTextResult> {
  if (!host.createSession || !host.sessionResult) {
    throw new Error("WorkbenchHost does not support session execution.");
  }
  const created = await host.createSession({ agentId });
  await gate.submit(() => run.call(host, created.sessionId, [{ text: prompt }]));
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const res = await host.sessionResult(created.sessionId);
    if (res.status === "completed") {
      return res;
    }
    if (res.status === "failed") {
      throw new Error(res.error || "Host session failed.");
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Host session timed out waiting for completion.");
}

/** Resolve the exact bounded function before debiting any task counters. Keep
 * the same function through admission, registration and final dispatch. */
async function prepareActorText(safeId: string, personasDir: string, options: {
  host?: WorkbenchHost; runtime?: UseEmaRuntimeOptions;
  provider?: string; modelId?: string; projectId?: string;
}) {
  const { runtime, projectId = "default_project" } = options;
  const host = createBoundedTextHost(runtime?.boundedText && {
    enabled: runtime.boundedText.enabled, personaId: safeId, endpoint: runtime.boundedText.endpoint,
  }) ?? options.host;
  const override = options.provider !== undefined || options.modelId !== undefined;
  if (host) {
    const run = host.run;
    if (!host.createSession || !run || !host.sessionResult) throw new Error("BUDGET_UNSUPPORTED_HOST_FAIL_CLOSED");
    const configured = getPersonaModelConfig(safeId, personasDir);
    const route = autonomousTextRoute(run,
      override ? options.provider : configured?.lightProvider,
      override ? options.modelId : configured?.lightModelId,
      true,
    );
    return { kind: "host" as const, route, host, run };
  }
  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot ?? getDataRootOverride() ?? undefined);
  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  const run = client.runInPersistentSession;
  if (!override) assertBoundedTextRunner(run);
  const resolved = override ? options : await resolveEffectivePersonaLightModel(safeId, personasDir, runtime, projectId);
  const route = autonomousTextRoute(run, resolved.provider, resolved.modelId);
  return { kind: "penguin" as const, route, run, client };
}

type PreparedText = Awaited<ReturnType<typeof prepareActorText>>;
type TextFence = Omit<Parameters<ReturnType<typeof getOrCreateKernelStore>["withAutonomousTextSubmission"]>[0],
  "spendDayStartMs" | "spendDayEndMs">;
type TextSubmission = {
  check: () => void;
  submit: <T>(send: () => Promise<T>) => Promise<T>;
};

async function invokeActorSessionText(options: {
  safeId: string;
  charName: string;
  personasDir: string;
  effectiveCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  prompt: string;
  sessionTitle: string;
  naturalKey: string;
  budgetSummary: string;
  prepared: PreparedText;
  fence: TextFence;
}): Promise<{ text: string; provider?: string; modelId?: string }> {
  const { safeId, charName, personasDir, effectiveCfg, runtime, projectId = "default_project",
    prompt, sessionTitle, naturalKey, budgetSummary, prepared, fence } = options;
  const chat = getPersonaChatState(safeId, personasDir);
  const { route } = prepared;
  const budget = { safeId, personasDir, effectiveCfg, naturalKey, summary: budgetSummary, world: "qqbot", route, fence };
  if (prepared.kind === "host") {
    const result = await runBudgetedAutonomousText(budget, gate =>
      runHostPrompt(prepared.run, prepared.host, chat.agentId, prompt, gate));
    return { text: result.text || "", provider: route.provider, modelId: route.modelId };
  }
  return runBudgetedAutonomousText(budget, async gate => {
    await ensureRegisteredPenguinAgent(safeId, charName, personasDir, effectiveCfg, runtime, projectId);
    gate.check();
    // Autonomous tasks never inherit a live chat session or its permissions.
    return prepared.run.call(prepared.client, prompt, {
      sessionId: undefined, agentId: chat.agentId, projectId, provider: route.provider, modelId: route.modelId,
      approvalMode: "deny-all", thinkingLevel: "low", title: sessionTitle, submitTask: gate.submit,
    });
  });
}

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

  // Household activity is selected by the actor, never backfilled by a random
  // action after an abstention, a pause, or a disabled/revoked invitation.
  const snapshot = store.getSnapshot(safeId);
  if (snapshot.readingContext || snapshot.proposals.some(p =>
    p.suggestedActionId === "journey:balcony-reading" && nowMs - p.updatedAt < 86_400_000)) {
    return { ok: false, reason: "awaiting_actor_choice", snapshot };
  }
  const opp = snapshot.opportunity;
  const recentSummaries = new Set(snapshot.recentEvents.slice(0, 3).map((e) => e.summary));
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

function isRegisteredAcquireAction(
  store: ReturnType<typeof getOrCreateKernelStore>,
  params: { actionId: string; placeId?: string; sourceScope?: string },
): boolean {
  if (!params.actionId.startsWith("acquire:")) return false;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(store.dbPath, { readOnly: true });
    return hasMatchingSourceOffering(db, params);
  } catch {
    return false;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

function findMatchingPlaceAcquireAction(
  store: ReturnType<typeof getOrCreateKernelStore>,
  placeId: string,
  hintText: string,
  nowMs = Date.now(),
): string | null {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(store.dbPath, { readOnly: true });
    const statuses = listPlaceSourceStatuses(db, placeId, nowMs);
    for (const src of statuses) {
      if (src.reasonCode === "SOURCE_DISABLED") continue;
      if (hintText.includes(src.displayName) || hintText.includes(src.itemName)) {
        return `acquire:${src.sourceId}`;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

function isRegisteredCraftAction(params: { actionId: string; placeId?: string }): boolean {
  if (!params.actionId.startsWith("craft:")) return false;
  const recipeRef = params.actionId.slice("craft:".length).trim();
  const recipe = resolveAbundanceRecipe(recipeRef);
  if (!recipe) return false;
  if (params.placeId && recipe.placeId !== params.placeId) return false;
  return true;
}

function findMatchingPlaceCraftAction(placeId: string, hintText: string): string | null {
  for (const recipe of ABUNDANCE_RECIPES) {
    if (recipe.placeId !== placeId) continue;
    if (
      hintText.includes(recipe.displayName) ||
      hintText.includes(recipe.outputName) ||
      hintText.includes(recipe.recipeId)
    ) {
      return `craft:${recipe.recipeId}`;
    }
  }
  return null;
}

function isPlanItemPairValid(
  placeId: string,
  actionId: string,
  placesById: ReadonlyMap<string, WorldPlace>,
  objectsById: ReadonlyMap<string, WorldObject>,
  customActionsById: ReadonlyMap<string, { actionId: string; allowedLocations?: string[] }>,
  store?: ReturnType<typeof getOrCreateKernelStore>,
): boolean {
  const place = placesById.get(placeId);
  if (!place || place.isPrivate) return false;
  if (!actionId || actionId === "action:sleep" || actionId === "action:wake_up" || actionId === "action:no_action") {
    return false;
  }
  if (actionId === "action:rest") return true;
  if (actionId.startsWith("acquire:")) {
    return store ? isRegisteredAcquireAction(store, { actionId, placeId }) : false;
  }
  if (actionId.startsWith("craft:")) {
    return isRegisteredCraftAction({ actionId, placeId });
  }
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

const UNGROUNDED_PURCHASE_OR_VENUE_RE =
  /(买|购|菜市场|海鲜市场|生鲜市场|生鲜超市|水产|农贸|鱼摊|海鲜摊|鲜鱼|大超市|超市|商场|便利店)/;
const UNGROUNDED_ACQUIRE_HINT_RE =
  /(买|购|菜市场|海鲜市场|生鲜市场|生鲜超市|水产|农贸|鱼摊|海鲜摊|三文鱼|鲜鱼|食材|大超市|超市|商场|便利店)/;

function resolveCommitmentPlanAction(options: {
  store: ReturnType<typeof getOrCreateKernelStore>;
  personaId: string;
  commitment: Pick<
    OpenLoopRecord,
    "id" | "title" | "summary" | "placeHint" | "actionHint" | "commitmentSpecJson" | "verificationStatus"
  >;
  places: ReadonlyArray<WorldPlace>;
  objects: ReadonlyArray<WorldObject>;
  customActions: ReadonlyArray<{ actionId: string; title: string; allowedLocations?: string[] }>;
}): { placeId: string; actionId: string; candidatePlaces: WorldPlace[] } | null {
  const { store, personaId, commitment, places, objects, customActions } = options;
  if (
    commitment.verificationStatus === "unverifiable_legacy" ||
    commitment.verificationStatus === "blocked"
  ) {
    return null;
  }

  const safePlaces = places.filter(
    (p) =>
      !p.isPrivate &&
      p.placeId !== "private-storage" &&
      !(p.scope === "residence" && p.ownerPersonaId && p.ownerPersonaId !== personaId),
  );
  const placesById = new Map(safePlaces.map((p) => [p.placeId, p]));
  const objectsById = new Map(objects.map((o) => [o.objectId, o]));
  const customActionsById = new Map(customActions.map((ca) => [ca.actionId, ca]));

  if (commitment.commitmentSpecJson) {
    try {
      const spec = JSON.parse(commitment.commitmentSpecJson) as CommitmentSpec;
      if (
        !spec ||
        spec.verificationStatus === "unverifiable_legacy" ||
        spec.verificationStatus === "blocked"
      ) {
        return null;
      }
      const targetPlaceId = spec.targetLocationId?.trim() || "";
      const actionId = spec.requiredActionId?.trim() || "";
      if (!targetPlaceId || !actionId) return null;
      if (spec.obligationKind === "craft") {
        if (!isRegisteredCraftAction({ actionId, placeId: targetPlaceId })) {
          return null;
        }
      } else if (
        (spec.obligationKind === "acquire" || spec.requiredEffects?.some((e) => e.kind === "item_acquired")) &&
        !isRegisteredAcquireAction(store, {
          actionId,
          placeId: targetPlaceId,
          sourceScope: spec.sourceScope,
        })
      ) {
        return null;
      }
      if (!isPlanItemPairValid(targetPlaceId, actionId, placesById, objectsById, customActionsById, store)) {
        return null;
      }
      const pl = placesById.get(targetPlaceId);
      return pl ? { placeId: targetPlaceId, actionId, candidatePlaces: [pl] } : null;
    } catch {
      return null;
    }
  }

  const hintText = `${commitment.placeHint || ""} ${commitment.actionHint || ""} ${commitment.title} ${commitment.summary}`;
  let candidatePlaces = store.resolvePlaceHintToCandidatePlaces(
    personaId,
    commitment.placeHint || commitment.summary,
  );
  if (candidatePlaces.length === 0 && commitment.placeHint && commitment.summary) {
    candidatePlaces = store.resolvePlaceHintToCandidatePlaces(personaId, commitment.summary);
  }
  if (candidatePlaces.length === 0) {
    // Do NOT fall back to lighthouse-square / stroll_square when no valid place matches!
    return null;
  }

  // Neither a shop-like name nor a custom animation grants transaction authority.
  if (UNGROUNDED_PURCHASE_OR_VENUE_RE.test(hintText)) return null;

  const chosenPlace = candidatePlaces[0]!;
  const placeCraftAction = findMatchingPlaceCraftAction(chosenPlace.placeId, hintText);
  const placeAcquireAction = findMatchingPlaceAcquireAction(store, chosenPlace.placeId, hintText);
  if (!placeCraftAction && !placeAcquireAction && UNGROUNDED_ACQUIRE_HINT_RE.test(hintText)) return null;

  const placeCustom = customActions.find(
    (ca) => Array.isArray(ca.allowedLocations) && ca.allowedLocations.includes(chosenPlace.placeId),
  );
  const placeObj = objects.find((o) => o.placeId === chosenPlace.placeId);

  let actionId: string | null = null;
  if (placeCraftAction) {
    actionId = placeCraftAction;
  } else if (placeAcquireAction) {
    actionId = placeAcquireAction;
  } else if (placeCustom) {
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
  } else if (
    /(散步|逛|看风景|吹风|看海|广场|夜景|夜色|stroll|walk|scenery)/i.test(hintText) &&
    PLAN_ACTIVITY_ALLOWED_LOCATIONS["action:stroll_square"]?.includes(chosenPlace.placeId)
  ) {
    actionId = "action:stroll_square";
  } else if (placeObj) {
    actionId = `interact:${placeObj.objectId}`;
  } else if (
    /(散步|逛|看风景|吹风|看海|广场|夜景|夜色|stroll|walk|scenery)/i.test(hintText)
  ) {
    for (const [actId, allowed] of Object.entries(PLAN_ACTIVITY_ALLOWED_LOCATIONS)) {
      if (!allowed || allowed.includes(chosenPlace.placeId)) {
        actionId = actId;
        break;
      }
    }
  }

  if (!actionId) return null;
  if (!isPlanItemPairValid(chosenPlace.placeId, actionId, placesById, objectsById, customActionsById, store)) {
    return null;
  }
  return { placeId: chosenPlace.placeId, actionId, candidatePlaces };
}

export interface AdmitSameDayActionCommitmentOptions {
  globalCfg: EmaGlobalConfig;
  personasDir: string;
  nowMs?: number;
  scheduledMinute?: number;
  conflictPolicy?: "reject" | "auto_pick_free_window";
  windowStartMinute?: number;
  windowEndMinute?: number;
  sourceTurnId?: string;
}

export interface AdmitSameDayActionCommitmentResult {
  admitted: boolean;
  reasonCode: string;
  plan: DailyPlanRecord | null;
  item?: DailyPlanItem;
  availableWindows?: AvailablePlanWindow[];
}

export function admitSameDayActionCommitment(
  personaId: string,
  commitment: Pick<
    OpenLoopRecord,
    | "id"
    | "title"
    | "summary"
    | "placeHint"
    | "actionHint"
    | "targetDayDate"
    | "notifyOnComplete"
    | "commitmentSpecJson"
    | "verificationStatus"
    | "sourceTurnId"
  >,
  options: AdmitSameDayActionCommitmentOptions,
): AdmitSameDayActionCommitmentResult {
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const presence = store.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, options.globalCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarker)) {
    return { admitted: false, reasonCode: "ACTOR_DISABLED_FAIL_CLOSED", plan: null };
  }
  if (store.isKillSwitchDisabled("s5_commitment_admission")) {
    return {
      admitted: false,
      reasonCode: "KILL_SWITCH_ACTIVE:s5_commitment_admission",
      plan: null,
    };
  }
  if (store.isKillSwitchDisabled("autonomous_cycle")) {
    return {
      admitted: false,
      reasonCode: "KILL_SWITCH_ACTIVE:autonomous_cycle",
      plan: null,
    };
  }

  if (commitment.verificationStatus === "unverifiable_legacy") {
    return { admitted: false, reasonCode: "UNVERIFIABLE_LEGACY_COMMITMENT", plan: null };
  }
  if (commitment.verificationStatus === "blocked") {
    return { admitted: false, reasonCode: "COMMITMENT_BLOCKED", plan: null };
  }

  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const dayDate = getLocalTimeParts(nowMs, sleepPolicy.timeZone).localTimeText.slice(0, 10);
  if (commitment.targetDayDate && commitment.targetDayDate !== dayDate) {
    return {
      admitted: false,
      reasonCode: "WRONG_TARGET_DAY",
      plan: store.getDailyPlan(safeId, dayDate),
    };
  }

  const places = store.listPlaces({ personaId: safeId });
  const objects = store.listObjects(undefined, { personaId: safeId });
  const customActions = store.listCustomActions();

  let parsedSpec: CommitmentSpec | null = null;
  if (commitment.commitmentSpecJson) {
    try {
      parsedSpec = JSON.parse(commitment.commitmentSpecJson) as CommitmentSpec;
    } catch {
      return {
        admitted: false,
        reasonCode: "INVALID_COMMITMENT_SPEC",
        plan: store.getDailyPlan(safeId, dayDate),
      };
    }
    if (
      !parsedSpec ||
      !Array.isArray(parsedSpec.requiredEffects) ||
      parsedSpec.requiredEffects.length === 0
    ) {
      return {
        admitted: false,
        reasonCode: "UNVERIFIABLE_LEGACY_COMMITMENT",
        plan: store.getDailyPlan(safeId, dayDate),
      };
    }
    if (parsedSpec.obligationKind === "craft") {
      const targetPlaceId = parsedSpec.targetLocationId?.trim() || undefined;
      const actionId = parsedSpec.requiredActionId?.trim() || "";
      if (!isRegisteredCraftAction({ actionId, placeId: targetPlaceId })) {
        return {
          admitted: false,
          reasonCode: "UNKNOWN_SOURCE_OR_ACTION",
          plan: store.getDailyPlan(safeId, dayDate),
        };
      }
    } else if (
      parsedSpec.obligationKind === "acquire" ||
      parsedSpec.requiredEffects.some((e) => e.kind === "item_acquired")
    ) {
      const targetPlaceId = parsedSpec.targetLocationId?.trim() || undefined;
      const actionId = parsedSpec.requiredActionId?.trim() || "";
      if (
        !isRegisteredAcquireAction(store, {
          actionId,
          placeId: targetPlaceId,
          sourceScope: parsedSpec.sourceScope,
        })
      ) {
        return {
          admitted: false,
          reasonCode: "UNKNOWN_SOURCE_OR_ACTION",
          plan: store.getDailyPlan(safeId, dayDate),
        };
      }
    }
  }

  const resolved = resolveCommitmentPlanAction({
    store,
    personaId: safeId,
    commitment,
    places,
    objects,
    customActions,
  });
  if (!resolved) {
    return {
      admitted: false,
      reasonCode: "NO_GROUNDED_PLACE_OR_ACTION",
      plan: store.getDailyPlan(safeId, dayDate),
    };
  }

  const noteText = (
    commitment.actionHint
      ? `${commitment.title}（${commitment.actionHint}）`
      : commitment.title
  ).slice(0, 95);

  const appendRes = store.appendOrRescheduleDailyPlanItem(safeId, dayDate, {
    placeId: resolved.placeId,
    actionId: resolved.actionId,
    note: noteText,
    commitmentId: commitment.id,
    notifyOnComplete: commitment.notifyOnComplete ?? true,
    ...(parsedSpec?.targetItemId ? { targetItemId: parsedSpec.targetItemId } : {}),
    ...(parsedSpec?.targetContainerId
      ? { targetContainerId: parsedSpec.targetContainerId }
      : {}),
    ...(commitment.commitmentSpecJson
      ? { commitmentSpecJson: commitment.commitmentSpecJson }
      : {}),
    ...(options.scheduledMinute !== undefined
      ? { scheduledMinute: options.scheduledMinute }
      : {}),
    conflictPolicy:
      options.conflictPolicy ??
      (options.scheduledMinute !== undefined ? "reject" : "auto_pick_free_window"),
    windowStartMinute:
      options.windowStartMinute ?? Math.max(sleepPolicy.quietHoursEndMinute + 15, 8 * 60),
    windowEndMinute:
      options.windowEndMinute ??
      (sleepPolicy.quietHoursStartMinute > sleepPolicy.quietHoursEndMinute
        ? sleepPolicy.quietHoursStartMinute - 15
        : 22 * 60),
  });

  return {
    admitted: appendRes.accepted,
    reasonCode: appendRes.reasonCode,
    plan: appendRes.plan,
    ...(appendRes.item ? { item: appendRes.item } : {}),
    availableWindows: appendRes.availableWindows,
  };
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
        options.store,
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
        isPlanItemPairValid(it.placeId, it.actionId, placesById, objectsById, customActionsById, options.store) &&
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

    const existingPlanRevision = store.getDailyPlan(safeId, dayDate)?.revision ?? 0;
    const naturalKey = `daily-plan:${safeId}:${dayDate}:v${existingPlanRevision}`;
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

    let planToken: string | undefined;
    let planStatus: "failed" | "completed" | "delivery_unknown" = "failed";
    try {
      const prepared = await prepareActorText(safeId, options.personasDir, options);
      const lease = store.tryAcquireExecution(naturalKey, 1, 120_000);
      if (!lease.admitted || !lease.tokenId) throw new Error(`EXECUTION_GUARD_BLOCKED: ${lease.reasonCode}`);
      planToken = lease.tokenId;
      const budget = store.tryConsumeTaskBudget({
        naturalKey, taskType: "autonomous_life", personaId: safeId,
        delta: { ...AUTONOMOUS_TEXT_DELTA, contextItems: 1 },
      });
      if (!budget.allowed) throw new Error(`TASK_BUDGET_EXHAUSTED: ${budget.reasonCode}`);
      planStatus = "delivery_unknown";
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir: options.personasDir,
        effectiveCfg: options.globalCfg,
        runtime: options.runtime,
        prepared,
        fence: { actor: presence, naturalKey, tokenId: lease.tokenId, attemptNumber: lease.attemptNumber,
          budget, switches: [] },
        prompt,
        sessionTitle: `${charName} · 晨间今日日程规划`,
        naturalKey,
        budgetSummary: `晨间每日日程规划 (${dayDate})`,
      });
      planStatus = "completed";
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
    } finally {
      if (planToken) store.settleExecution(planToken, planStatus);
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
    if (finalPlan) {
      try {
        const memCtx = readMorningPlanMemoryContext(path.join(options.personasDir, safeId));
        const bilibiliHints = store
          .listKnowledge(safeId)
          .filter((k) => k.topicKey.startsWith("bilibili:"))
          .slice(0, 5)
          .map((k) => k.statement);
        store.syncDerivedGoals(
          safeId,
          {
            memoryHints: [...memCtx.memoryIndexNotes, ...memCtx.softThreadNotes],
            bilibiliHints,
          },
          nowMs,
        );
      } catch (err) {
        warnNonFatal("daily-plan:sync-derived-goals", err);
      }
    }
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
  const plan = store.getDailyPlan(safeId, dayDate);
  const dueItem = plan?.items.find(
    (it) => it.status === "pending" && it.scheduledMinute <= minuteOfDay,
  );
  if (!dueItem && !inQuiet) {
    const reading = scheduledReadingStep(store, safeId, nowMs);
    if (reading) return reading;
  }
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
    stepEvidences: EffectEvidence[],
  ): Promise<TriggerProactiveWorldShareResult | void> | undefined => {
    const settled = store.markDailyPlanItemCompleted(safeId, dayDate, item.itemId, actRcpt.factToken, item.revision ?? 1);
    if (!settled?.items.some(it => it.itemId === item.itemId && it.status === "completed" &&
        it.receiptFactToken === actRcpt.factToken && (it.revision ?? 1) === (item.revision ?? 1))) return undefined;
    if (!item.commitmentId) return undefined;

    const commitmentId = item.commitmentId;
    const fulfilledSummary = actRcpt.event?.summary || item.note;
    let commitmentFulfilled = false;
    try {
      withPersonaActivityStore(safeId, options.personasDir, (actStore) => {
        const loop = actStore.getOpenLoop(commitmentId);
        const dayEvidences = store.listEffectEvidences(safeId, {
          dayDate,
          timeZone: sleepPolicy.timeZone,
        });
        const mergedMap = new Map<string, EffectEvidence>();
        for (const ev of [...stepEvidences, ...dayEvidences]) {
          if (ev.activityId !== actRcpt.activity?.activityId) continue;
          if (ev?.evidenceId && !mergedMap.has(ev.evidenceId)) {
            mergedMap.set(ev.evidenceId, ev);
          }
        }
        const combinedEvidences = [...mergedMap.values()];

        const rawSpecJson = loop?.commitmentSpecJson || item.commitmentSpecJson;
        if (rawSpecJson) {
          let parsedSpec: CommitmentSpec | null = null;
          try {
            parsedSpec = JSON.parse(rawSpecJson) as CommitmentSpec;
          } catch {
            parsedSpec = null;
          }
          if (parsedSpec) {
            const match = matchCommitmentRequiredEffects(parsedSpec, combinedEvidences);
            if (!match.matched) {
              if (match.status === "partial") {
                actStore.recordCommitmentPartialState(
                  commitmentId,
                  {
                    matchedEffects: match.matchedEffects,
                    missingEffects: match.missingEffects,
                    matchedEvidenceIds: match.matchedEvidenceIds,
                    lastActionId: actRcpt.actionId,
                    updatedAtMs: nowMs,
                  },
                  nowMs,
                );
              }
              return;
            }
            commitmentFulfilled = actStore.markCommitmentFulfilled(commitmentId, {
              eventId: actRcpt.event?.eventId,
              summary: fulfilledSummary,
              nowMs,
              evidences: combinedEvidences,
              spec: parsedSpec,
            });
            return;
          }
        }

        if (
          loop?.verificationStatus === "unverifiable_legacy" ||
          loop?.verificationStatus === "blocked"
        ) {
          return;
        }

        commitmentFulfilled = actStore.markCommitmentFulfilled(commitmentId, {
          eventId: actRcpt.event?.eventId,
          summary: fulfilledSummary,
          nowMs,
          evidences: stepEvidences,
        });
      });
    } catch (err) {
      warnNonFatal("life-loop:mark-commitment-fulfilled", err);
    }

    if (
      !commitmentFulfilled ||
      item.notifyOnComplete === false ||
      options.allowBackgroundDailyJournal === false
    ) {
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

  if (dueItem) {
    const stepEvidences: EffectEvidence[] = [];

    if (presence.currentLocationId !== dueItem.placeId) {
      const hops = findShortestPublicPath(
        store.listPlaces({ personaId: safeId }),
        presence.currentLocationId,
        dueItem.placeId,
      );
      if (hops.length > 0) {

        let lastRcpt: CommitReceipt | undefined;
        for (const hop of hops) {
          lastRcpt = store.submitDailyPlanStep(safeId, dayDate, dueItem, hop);
          if (lastRcpt.evidences) {
            stepEvidences.push(...lastRcpt.evidences);
          }
          if (!lastRcpt.accepted) break;
        }
        const cur = store.ensurePresence(safeId);
        if (cur.currentLocationId === dueItem.placeId) {
          const actRcpt = store.submitDailyPlanStep(safeId, dayDate, dueItem);
          if (actRcpt.evidences) {
            stepEvidences.push(...actRcpt.evidences);
          }
          let commitmentSharePromise: Promise<TriggerProactiveWorldShareResult | void> | undefined;
          if (actRcpt.accepted) {
            commitmentSharePromise = completeAcceptedPlanItem(dueItem, actRcpt, stepEvidences);
          } else if (
            actRcpt.reasonCode !== "ACTOR_SLEEPING_LOCKED" &&
            actRcpt.reasonCode !== "ACTOR_DISABLED_FAIL_CLOSED" && actRcpt.reasonCode !== "STALE_PLAN_REVISION"
          ) {
            store.markDailyPlanItemRejected(
              safeId,
              dayDate,
              dueItem.itemId,
              actRcpt.reasonCode || "EXECUTION_REJECTED",
            );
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
        if (dueItem.commitmentId && stepEvidences.length > 0) {
          try {
            withPersonaActivityStore(safeId, options.personasDir, (actStore) => {
              actStore.recordCommitmentPartialState(
                dueItem.commitmentId!,
                {
                  lastLocationId: cur.currentLocationId,
                  matchedEvidenceIds: stepEvidences.map((e) => e.evidenceId),
                  updatedAtMs: nowMs,
                },
                nowMs,
              );
            });
          } catch (err) {
            warnNonFatal("life-loop:partial-move-state", err);
          }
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
      const actRcpt = store.submitDailyPlanStep(safeId, dayDate, dueItem);
      if (actRcpt.evidences) {
        stepEvidences.push(...actRcpt.evidences);
      }
      let commitmentSharePromise: Promise<TriggerProactiveWorldShareResult | void> | undefined;
      if (actRcpt.accepted) {
        commitmentSharePromise = completeAcceptedPlanItem(dueItem, actRcpt, stepEvidences);
      } else if (
        actRcpt.reasonCode !== "ACTOR_SLEEPING_LOCKED" &&
        actRcpt.reasonCode !== "ACTOR_DISABLED_FAIL_CLOSED" && actRcpt.reasonCode !== "STALE_PLAN_REVISION"
      ) {
        store.markDailyPlanItemRejected(
          safeId,
          dayDate,
          dueItem.itemId,
          actRcpt.reasonCode || "EXECUTION_REJECTED",
        );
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

/** One model selection per opportunity. Explicit callers may provide a sequence instead. */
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
    options.cycleKey?.trim() || `cycle_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
  const naturalKey = `auto-cycle:${safeId}:${cycleId}`;
  const lease = kernelStore.tryAcquireExecution(naturalKey, 1, 120_000, Date.now());
  if (!lease.admitted || !lease.tokenId) {
    throw new Error(`EXECUTION_GUARD_BLOCKED: ${lease.reasonCode}`);
  }
  const tokenId = lease.tokenId;

  try {
    const needsModelCall = options.explicitChoices === undefined;
    const initial = needsModelCall ? kernelStore.getSnapshot(safeId) : null;
    const initialOpportunity = initial?.opportunity ?? kernelStore.computeDecisionOpportunity(safeId);
    const reading = initial ? readingView(kernelStore, initial, personasDir, naturalKey) : null;
    const menu = bindL2Options(
      initial
        ? selectBoundedL2Choices(initial, reading?.choices ?? [])
        : [...initialOpportunity.allowedTransitions, ...(reading?.choices ?? [])],
    );
    if (initial && (!initialOpportunity.enabled || initialOpportunity.posture === "sleeping" ||
        reading?.scheduled || !menu.some(o => o.transition.kind !== "no_action"))) {
      kernelStore.settleExecution(tokenId, "completed");
      return { ok: false, personaId: safeId, cycleId, choicesApplied: 0, authorityDelta: 0,
        reasonCode: "no_candidate", receipts: [], snapshot: initial };
    }
    const prepared = needsModelCall ? await prepareActorText(safeId, personasDir, options) : null;
    const taskBudget = kernelStore.tryConsumeTaskBudget({
      naturalKey,
      taskType: "autonomous_life",
      personaId: safeId,
      delta: {
        ...(needsModelCall ? AUTONOMOUS_TEXT_DELTA : {}),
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
    let selected: L2Choice | "abstain" | null = null;
    if (initial && reading) {
      const persona = getPersona(safeId, personasDir, effectiveCfg);
      const charName =
        persona?.parsed?.persona?.persona?.display_name ||
        persona?.parsed?.persona?.persona?.name ||
        safeId;
      const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, effectiveCfg);
      const { minuteOfDay, localTimeText } = getLocalTimeParts(Date.now(), sleepPolicy.timeZone);
      const inQuietNow = isMinuteInQuietHours(
        minuteOfDay,
        sleepPolicy.quietHoursStartMinute,
        sleepPolicy.quietHoursEndMinute,
      );
      const prompt =
        buildL2ActorPolicyPrompt(
          charName,
          initial,
          menu,
          reading.lines,
          path.join(personasDir, safeId),
        ) +
        (inQuietNow ? `\n现在是 ${localTimeText}，到了平常的睡眠时间，可以优先考虑休息。` : "");
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir,
        effectiveCfg,
        runtime: options.runtime,
        projectId: options.projectId,
        prepared: prepared!,
        fence: { actor: presence, naturalKey, tokenId: lease.tokenId, attemptNumber: lease.attemptNumber,
          budget: taskBudget, switches: [] },
        prompt,
        sessionTitle: `${charName} · L2 自主世界决策`,
        naturalKey,
        budgetSummary: `L2 自主世界决策 (${cycleId})`,
      });
      const parsedReply = parseModelAutonomousReply(llmRes.text, menu);
      selected = parsedReply.choice;
      const thoughtText = parsedReply.thoughtText;
      let freshSnapshot: KernelSnapshot | null = null;
      if (selected && selected !== "abstain") {
        // Revalidate the
        // original menu and fences; never resolve a response against new ordinals/revisions.
        const fresh = kernelStore.getSnapshot(safeId);
        const now = fresh.opportunity;
        if (
          !now.enabled || now.posture === "sleeping" ||
          Date.now() - initialOpportunity.createdAt >= 120_000 ||
          !isDeepStrictEqual(reading, readingView(kernelStore, fresh, personasDir, naturalKey)) ||
          kernelStore.isKillSwitchDisabled("autonomous_cycle") ||
          now.factToken !== initialOpportunity.factToken ||
          now.runtimeGeneration !== initialOpportunity.runtimeGeneration ||
          now.authorityEpoch !== initialOpportunity.authorityEpoch ||
          now.currentLocation.placeId !== initialOpportunity.currentLocation.placeId ||
          !isDeepStrictEqual(initialOpportunity.allowedTransitions, now.allowedTransitions)
        ) {
          selected = null;
        } else {
          freshSnapshot = fresh;
        }
      }
      if (thoughtText && selected !== null) {
        const freshPlaceId =
          freshSnapshot?.opportunity.currentLocation.placeId ??
          initialOpportunity.currentLocation.placeId;
        kernelStore.recordActorExperience({
          personaId: safeId,
          kind: "thought",
          summary: thoughtText,
          placeId: freshPlaceId,
          occurredAt: Date.now(),
        });
      }
      if (
        selected &&
        selected !== "abstain" &&
        (selected.kind === "invite" || selected.kind === "resume" || selected.kind === "stop")
      ) {
        const applied = applyReadingChoice(kernelStore, freshSnapshot!, selected);
        kernelStore.settleExecution(tokenId, "completed");
        return {
          ok: applied, personaId: safeId, cycleId, choicesApplied: applied ? 1 : 0,
          authorityDelta: applied && selected.kind === "resume" ? 1 : 0,
          ...(applied ? {} : { reasonCode: "invalid_model_choice" }),
          receipts: [], snapshot: kernelStore.getSnapshot(safeId),
        };
      }
    }

    const receipts: CommitReceipt[] = [];
    let currentFactToken = initialOpportunity.factToken;
    let currentGeneration = initialOpportunity.runtimeGeneration;
    let totalAuthorityDelta = 0;
    const abstained = selected === "abstain" || selected?.kind === "no_action";
    const stepCount = options.explicitChoices?.length ?? (selected && !abstained ? 1 : 0);
    let failedInvalidChoice = stepCount === 0 && !abstained;
    let failureReasonCode: string | undefined;
    let hasSetbackInCycle = false;
    let cycleSetbackInput: SyncDerivedGoalsInput | undefined;

    // Only legacy explicit sequences can advance to a second opportunity. Even then,
    // the caller may disambiguate a target but cannot supply the submitted intent.
    for (let i = 0; i < stepCount; i++) {
      const step = i === 0 ? initialOpportunity : kernelStore.computeDecisionOpportunity(safeId);
      const explicit = options.explicitChoices?.[i];
      const matched = explicit ? matchExplicitChoice(explicit, step.allowedTransitions) : selected;
      if (!matched || matched === "abstain" || !("actionId" in matched)) {
        failedInvalidChoice = true;
        break;
      }

      if (matched.kind === "goal") {
        const resolvedGoalId =
          explicit?.goalId?.trim() ||
          matched.goalId ||
          (matched.actionId.startsWith("goal:") ? matched.actionId.slice("goal:".length) : "");
        const goalRes = kernelStore.executeGoalIntent({
          personaId: safeId,
          opportunityId: step.opportunityId,
          actionId: matched.actionId,
          targetLocationId: matched.targetLocationId,
          expectedFactToken: currentFactToken,
          expectedGeneration: currentGeneration,
          goalId: resolvedGoalId,
          idempotencyKey: `${naturalKey}:step:${i + 1}`,
          note: explicit?.note?.trim(),
        });
        receipts.push(...goalRes.hopReceipts);
        if (goalRes.finalActionReceipt) {
          receipts.push(goalRes.finalActionReceipt);
        }
        totalAuthorityDelta += goalRes.authorityDelta;
        const postPresence = kernelStore.ensurePresence(safeId);
        currentFactToken = goalRes.factToken || postPresence.factToken;
        currentGeneration = postPresence.runtimeGeneration;
        if (!goalRes.accepted) {
          failedInvalidChoice = true;
          failureReasonCode = goalRes.reasonCode || "invalid_model_choice";
          if (goalRes.setbackExperience) {
            hasSetbackInCycle = true;
          }
          if (
            goalRes.reasonCode === "MISSING_INGREDIENTS" &&
            goalRes.stoppedAtActionId?.startsWith("craft:")
          ) {
            const recipeId = goalRes.stoppedAtActionId.slice("craft:".length);
            const recipe = resolveAbundanceRecipe(recipeId);
            cycleSetbackInput = {
              setbackReasonCode: "MISSING_INGREDIENTS",
              setbackMeta: {
                placeId: goalRes.finalLocationId,
                recipeId,
                ...(recipe?.ingredient.label ? { itemName: recipe.ingredient.label } : {}),
              },
            };
          }
          break;
        }
        continue;
      }

      const receipt = kernelStore.submitIntent({
        personaId: safeId,
        opportunityId: step.opportunityId,
        actionId: matched.actionId,
        targetLocationId: matched.targetLocationId,
        targetObjectId: matched.targetObjectId,
        targetItemId: matched.targetItemId,
        targetContainerId: matched.targetContainerId,
        expectedItemRevision: matched.itemRevision,
        expectedPlacementRevision: matched.placementRevision,
        expectedContainerRevision: matched.containerRevision,
        goalId: explicit?.goalId?.trim(),
        idempotencyKey: `${naturalKey}:step:${i + 1}`,
        expectedFactToken: currentFactToken,
        expectedGeneration: currentGeneration,
        note: explicit?.note?.trim(),
      });
      receipts.push(receipt);

      if (!receipt.accepted) {
        failedInvalidChoice = true;
        const placeId = matched.targetLocationId || step.currentLocation.placeId;
        const placeName = kernelStore.getPlace(placeId)?.name || step.currentLocation.name;
        let itemName: string | undefined;
        let goalTitle: string | undefined;
        let recipeId: string | undefined;
        let sourceId: string | undefined;
        if (matched.actionId.startsWith("craft:")) {
          recipeId = matched.actionId.slice("craft:".length);
          const recipe = resolveAbundanceRecipe(recipeId);
          itemName = recipe?.ingredient.label;
          goalTitle = recipe?.displayName;
        } else if (matched.actionId.startsWith("acquire:")) {
          sourceId = matched.sourceId || matched.actionId.slice("acquire:".length);
          itemName =
            initial?.placeSources?.find((s) => s.sourceId === sourceId)?.itemName ||
            matched.label.match(/^取得「([^」]+)」/)?.[1];
        } else if (matched.targetItemId) {
          itemName = kernelStore.getItemProjection(matched.targetItemId)?.name;
        } else if (matched.actionId.startsWith("use:read:")) {
          const itemId = matched.actionId.slice("use:read:".length);
          itemName = kernelStore.getItemProjection(itemId)?.name;
        }
        const fb = buildLifeSetbackFeedback(receipt.reasonCode, {
          placeId,
          placeName,
          itemName,
          goalTitle,
        });
        if (fb) {
          failureReasonCode = receipt.reasonCode;
          hasSetbackInCycle = true;
          cycleSetbackInput = {
            setbackReasonCode: fb.reasonCode,
            setbackMeta: {
              placeId,
              ...(itemName ? { itemName } : {}),
              ...(recipeId ? { recipeId } : {}),
              ...(sourceId ? { sourceId } : {}),
            },
          };
          kernelStore.recordActorExperience({
            personaId: safeId,
            kind: "setback",
            reasonCode: fb.reasonCode,
            placeId,
            summary: fb.summary,
            occurredAt: receipt.createdAt || Date.now(),
          });
        }
        break;
      }

      currentFactToken = receipt.factToken;
      currentGeneration = receipt.runtimeGeneration;
      totalAuthorityDelta += receipt.authorityDelta;

      if (!receipt.replayed && receipt.event?.summary) {
        const sum = receipt.event.summary;
        const eventPlaceId =
          receipt.event.locationId || matched.targetLocationId || step.currentLocation.placeId;
        if (sum.includes("没带雨伞") || sum.includes("还没撑开")) {
          const fb = buildLifeSetbackFeedback("OUTING_RAIN_NO_UMBRELLA", { placeId: eventPlaceId });
          if (fb) {
            hasSetbackInCycle = true;
            kernelStore.recordActorExperience({
              personaId: safeId,
              kind: "setback",
              reasonCode: fb.reasonCode,
              placeId: eventPlaceId,
              sourceEventId: receipt.event.eventId,
              summary: fb.summary,
              occurredAt: receipt.createdAt || Date.now(),
            });
          }
        } else if (sum.includes("只穿单衣")) {
          const fb = buildLifeSetbackFeedback("OUTING_CHILLY_NO_COAT", { placeId: eventPlaceId });
          if (fb) {
            hasSetbackInCycle = true;
            kernelStore.recordActorExperience({
              personaId: safeId,
              kind: "setback",
              reasonCode: fb.reasonCode,
              placeId: eventPlaceId,
              sourceEventId: receipt.event.eventId,
              summary: fb.summary,
              occurredAt: receipt.createdAt || Date.now(),
            });
          }
        }
      }
    }

    kernelStore.settleExecution(tokenId, "completed", Date.now());
    const choicesApplied = receipts.filter((r) => r.accepted).length;
    if (choicesApplied > 0 || hasSetbackInCycle || cycleSetbackInput) {
      try {
        kernelStore.syncDerivedGoals(safeId, cycleSetbackInput, Date.now());
      } catch (err) {
        warnNonFatal("autonomous-life:sync-derived-goals", err);
      }
    }

    return {
      ok: !failedInvalidChoice,
      personaId: safeId,
      cycleId,
      choicesApplied,
      authorityDelta: failedInvalidChoice && choicesApplied === 0 ? 0 : totalAuthorityDelta,
      ...(failedInvalidChoice ? { reasonCode: failureReasonCode || "invalid_model_choice" } : {}),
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
  recentExperiences?: ReadonlyArray<ActorExperienceRecord>;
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

  const experienceLines = (options.recentExperiences ?? [])
    .filter((e) => e.kind === "setback" || e.kind === "highlight")
    .slice(0, 4)
    .map((e) => `- [${e.kind === "setback" ? "小遗憾" : "真实经历"}] ${e.summary}`)
    .join("\n");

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
    ...(experienceLines
      ? [
          `### 近期真实小遗憾与生活经历（可自然提起，严禁把未做过的念头说成已经发生）`,
          experienceLines,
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
  const shareDayDate = getLocalTimeParts(nowMs, sleepPolicy.timeZone).localTimeText.slice(0, 10);
  const unsharedExperiences = kernelStore
    .listRecentActorExperiences(safeId, {
      unsharedProactivelyOnly: true,
      limit: 15,
    })
    .filter(
      (e) =>
        (e.kind === "setback" || e.kind === "highlight") &&
        getLocalTimeParts(e.occurredAt, sleepPolicy.timeZone).localTimeText.slice(0, 10) ===
          shareDayDate,
    );

  if (
    !options.shadowOnly &&
    todayEvents.length === 0 &&
    pendingProposals.length === 0 &&
    activeGoals.length === 0 &&
    fulfilledItemsForPrompt.length === 0 &&
    unsharedExperiences.length === 0 &&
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
    if (
      (options.force || fulfilledItemsForPrompt.length > 0 || unsharedExperiences.length > 0) &&
      !options.shadowOnly
    ) {
      isManualForceShare = Boolean(options.force);
      const firstFulfilled = fulfilledItemsForPrompt[0];
      const firstExp = unsharedExperiences[0];
      const fallbackEv = todayEvents[0] || kernelStore.getSnapshot(safeId).recentEvents[0];
      if (
        firstExp &&
        !firstFulfilled &&
        (evaluation.candidates.length === 0 ||
          evaluation.decisions.some((d) => d.decision === "deduplicate"))
      ) {
        admittedCandidate = {
          candidateId: `cand_exp_${firstExp.experienceId}`,
          personaId: safeId,
          category: "life_share",
          dayDate: shareDayDate,
          sourceType: "committed_event",
          sourceId: firstExp.experienceId,
          sourceDigest: `exp:${firstExp.experienceId}`,
          businessNaturalKey: `experience_share|${safeId}|${firstExp.experienceId}`,
          title: firstExp.summary.slice(0, 60),
          reason: firstExp.kind === "setback" ? "今日遇到的小波折" : "今日真实生活片段",
          status: "admitted",
          createdAt: nowMs,
        };
      } else {
        const fallbackTitle =
          firstFulfilled?.title ||
          firstExp?.summary.slice(0, 60) ||
          fallbackEv?.summary ||
          `当前在「${kernelStore.getSnapshot(safeId).opportunity.currentLocation.name}」轻声陪伴`;
        admittedCandidate = evaluation.candidates[0] || {
          candidateId: `cand_${firstFulfilled ? "commit" : "manual"}_${nowMs.toString(36)}`,
          personaId: safeId,
          category: "life_share",
          dayDate: shareDayDate,
          sourceType: "committed_event",
          sourceId: firstFulfilled?.loopId || firstExp?.experienceId || fallbackEv?.eventId || "manual_share",
          sourceDigest: firstFulfilled ? `commit:${firstFulfilled.loopId}` : "manual",
          businessNaturalKey: firstFulfilled
            ? `commitment_fulfill|${safeId}|${firstFulfilled.loopId}`
            : `manual|${safeId}|${nowMs}`,
          title: fallbackTitle,
          reason: firstFulfilled ? "约定完成主动分享" : "用户手动触发主动分享",
          status: "admitted",
          createdAt: nowMs,
        };
      }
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

  const lease = kernelStore.tryAcquireExecution(naturalKey, 1, 120_000);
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
    const prepared = needsModelCall ? await prepareActorText(safeId, personasDir, options) : null;
    const taskBudget = kernelStore.tryConsumeTaskBudget({
      naturalKey,
      taskType: "proactive_candidate",
      personaId: safeId,
      delta: {
        ...(needsModelCall ? AUTONOMOUS_TEXT_DELTA : {}),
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

    const snap = kernelStore.getSnapshot(safeId, { nowMs });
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
        manifestXml: kernelStore.buildContextManifestXml(safeId, { nowMs }),
        events: todayEvents,
        interactedObjects,
        bilibiliKnowledge,
        placeNamesById,
        fulfilledCommitments: fulfilledItemsForPrompt,
        recentExperiences:
          unsharedExperiences.length > 0
            ? unsharedExperiences
            : (snap.recentExperiences ?? []).filter(
                (e) => e.kind === "setback" || e.kind === "highlight",
              ),
      });
      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir,
        effectiveCfg,
        runtime: options.runtime,
        projectId: options.projectId,
        prepared: prepared!,
        fence: { actor: sharePresence, naturalKey, tokenId: lease.tokenId, attemptNumber: lease.attemptNumber,
          budget: taskBudget, switches: ["proactive_outbound", "qq_proactive", "proactive_candidate"] },
        prompt,
        sessionTitle: `${charName} · 主动 QQ 生活分享`,
        naturalKey,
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

    const shareDayPlan = kernelStore.getDailyPlan(safeId, shareDayDate);
    const shareTurnEvidences = kernelStore.listEffectEvidences(safeId, {
      dayDate: shareDayDate,
      timeZone: sleepPolicy.timeZone,
    });
    const claimCheck = validateOutboundRealityClaims({
      readingFacts: kernelStore.readingFactsForClaims(safeId),
      text: message,
      mode: "proactive",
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
      todayPlanItems: shareDayPlan?.items ?? [],
      turnEvidences: shareTurnEvidences,
    });
    if (!claimCheck.ok) {
      kernelStore.settleExecution(tokenId, "failed", Date.now());
      return {
        status: "abstained",
        reason: `outbound_claim_blocked:${claimCheck.reasonCode}`,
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

      if (unsharedExperiences.length > 0) {
        try {
          kernelStore.markExperiencesShared(
            safeId,
            unsharedExperiences.map((e) => e.experienceId),
            "proactive",
          );
        } catch (err) {
          warnNonFatal("proactive-share:mark-experiences-shared", err);
        }
      }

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
    const lease = kernelStore.tryAcquireExecution(naturalKey, 5, 120_000);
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
    const prepared = hasExplicitDraft ? null : await prepareActorText(safeId, personasDir, options);
    const taskBudget = kernelStore.tryConsumeTaskBudget({
      naturalKey,
      taskType: "daily_journal",
      personaId: safeId,
      delta: {
        ...(!hasExplicitDraft ? AUTONOMOUS_TEXT_DELTA : {}),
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
    const snap = kernelStore.getSnapshot(safeId, { nowMs });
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
        manifestXml: kernelStore.buildContextManifestXml(safeId, { nowMs }),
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
        projectId: options.projectId,
        prepared: prepared!,
        fence: { actor: { ...snap.presence, runtimeGeneration: presence.runtimeGeneration },
          naturalKey, tokenId: lease.tokenId, attemptNumber: lease.attemptNumber,
          budget: taskBudget, switches: ["proactive_outbound", "qq_proactive", "image_gen"] },
        prompt,
        sessionTitle: `${charName} · 每日配图手账挑选`,
        // A skipped delivery may be retried within the journal's two-attempt cap.
        naturalKey: `${naturalKey}:text:${taskBudget.ledger?.textAttempts ?? 1}`,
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

    const journalTurnEvidences = kernelStore.listEffectEvidences(safeId, {
      dayDate,
      timeZone: sleepPolicy.timeZone,
    });
    const journalClaimCheck = validateOutboundRealityClaims({
      readingFacts: kernelStore.readingFactsForClaims(safeId),
      text: shareText,
      mode: "proactive",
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
      turnEvidences: journalTurnEvidences,
    });
    if (!journalClaimCheck.ok) {
      kernelStore.settleExecution(tokenId, "failed", Date.now());
      tokenSettled = true;
      const skipped = kernelStore.failDailyJournal(
        safeId,
        dayDate,
        "skipped",
        `outbound_claim_blocked:${journalClaimCheck.reasonCode}`,
      );
      return {
        status: "abstained",
        reason: `outbound_claim_blocked:${journalClaimCheck.reasonCode}`,
        dayDate,
        channelId,
        journal: skipped,
      };
    }

    // Generate 1:1 journal illustration (enforces image_gen budget track)
    const imgRes = await generateJournalIllustration({
      executionAttempt: lease.attemptNumber,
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
