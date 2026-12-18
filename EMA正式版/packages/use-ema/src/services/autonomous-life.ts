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
  findShortestPublicPath as findKernelShortestPublicPath,
  resolveAbundanceRecipe,
  validateOutboundRealityClaims,
  type SocialInvitationRecord,
  type WorldSocialEventRecord,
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
  toErrorMessage,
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
import { recallPersona } from "./cognition.js";
import { getPersona, getPersonaModelConfig, listPersonas } from "./persona-store.js";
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
  runSerializedPersonaTurn,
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

function readL2MemoryAndSoftThreadHints(personaDir?: string, personaId?: string): string[] {
  if (!personaDir) return [];
  const statePath = path.join(personaDir, "cognitive-state.json");
  if (!fs.existsSync(statePath)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as Partial<CompanionCognitiveState>;
    const hints: string[] = [];
    const safeActor = personaId || path.basename(personaDir);
    const livingScope = `living:${safeActor}`;
    if (Array.isArray(raw.memoryIndex)) {
      const scoped = raw.memoryIndex.filter((item) => {
        if (!item) return false;
        const sc = (item as { scope?: string }).scope;
        return !sc || sc === livingScope;
      });
      for (const item of scoped.slice(-3).reverse()) {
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
  personaId?: string,
): boolean {
  const place = placesById.get(placeId);
  if (!place || place.isPrivate) return false;
  if (!actionId || actionId === "action:wake_up" || actionId === "action:no_action") {
    return false;
  }
  if (actionId === "action:sleep") {
    return (
      placeId === "study-desk" ||
      (place.scope === "residence" && (!personaId || place.ownerPersonaId === personaId))
    );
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
      if (!isPlanItemPairValid(targetPlaceId, actionId, placesById, objectsById, customActionsById, store, options.personaId)) {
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
  if (!isPlanItemPairValid(chosenPlace.placeId, actionId, placesById, objectsById, customActionsById, store, options.personaId)) {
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
        options.personaId,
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
        isPlanItemPairValid(it.placeId, it.actionId, placesById, objectsById, customActionsById, options.store, options.personaId) &&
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

const inFlightDailyPlans = new Map<string, Promise<{ ok: boolean; reason: string; usedModel: boolean; plan: DailyPlanRecord | null }>>();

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
    const inFlightRes = await inFlightDailyPlans.get(flightKey)!;
    return { ok: Boolean(inFlightRes.plan), reason: "joined_in_flight", usedModel: false, plan: inFlightRes.plan };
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

    const sleepLocId = store.resolveSleepLocationId(safeId);
    const planNeeds = snap.needs ?? store.getActorNeeds(safeId, nowMs);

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

    const pendingChatIntentRaw = store.getMeta(`pending_chat_intent:${safeId}`);
    let pendingChatIntentSummary = "";
    if (pendingChatIntentRaw) {
      try {
        const parsedIntent = JSON.parse(pendingChatIntentRaw) as { summary?: unknown; userText?: unknown };
        pendingChatIntentSummary = String(parsedIntent?.summary || parsedIntent?.userText || "").trim();
      } catch {
        pendingChatIntentSummary = pendingChatIntentRaw.trim();
      }
    }
    const recentExperienceCues = store
      .listRecentActorExperiences(safeId, { limit: 6 })
      .map((e) => {
        const tag = e.kind === "thought" ? "[心头想法]" : e.kind === "setback" ? "[近期受阻]" : "[难忘瞬间]";
        return `- ${tag} ${e.summary}`;
      });
    const peerNamesForPlan = buildPeerNameMap(options.personasDir);
    const homeInventoryLines: string[] = [];
    if (!store.isKillSwitchDisabled("s5_reality_projection")) {
      const allAuthItems = store.listAuthorizedItems(safeId, { includeUnobservedContainers: true });
      const containersById = new Map(
        store.listAuthorizedContainers(safeId).map((c) => [c.containerId, c]),
      );
      const supplies = allAuthItems.filter(
        (it) =>
          it.quantity > 0 &&
          (it.category === "food" ||
            it.category === "drink" ||
            it.category === "ingredient" ||
            (it.containerId && it.containerId.includes("fridge"))),
      );
      for (const it of supplies.slice(0, 12)) {
        const cLabel = it.containerId ? containersById.get(it.containerId)?.label : undefined;
        const qtyText = it.stateText || `剩余 ${it.quantity} 份`;
        homeInventoryLines.push(`- ${it.name}（${qtyText}${cLabel ? `，在${cLabel}` : ""}）`);
      }
    }
    const socialBondLines = (snap.socialContext?.bonds ?? []).slice(0, 6).map((b) => {
      const peerLabel = resolvePeerLabel(b.peerId, peerNamesForPlan);
      return `- ${peerLabel}（亲近度 ${b.warmth}，熟悉度 ${b.familiarity}${b.lastSummary ? `，最近互动：${b.lastSummary}` : ""}）`;
    });

    const recentMemoryLines = [
      ...(pendingChatIntentSummary ? [`- [待回应聊天意愿] ${pendingChatIntentSummary}`] : []),
      ...recentExperienceCues,
      ...memoryContext.memoryIndexNotes.map((m) => `- [近期回忆] ${m}`),
      ...memoryContext.softThreadNotes.map((t) => `- [软线索] ${t}`),
      ...memoryContext.memoNotes.map((n) => `- [备忘录] ${n}`),
    ];

    const prompt = [
      `你是「${charName}」。今天是 ${dayDate}，作息与睡眠完全由你自己的节律、疲劳感与心情决定（可早睡，也可因兴致高熬夜）。你正在规划今天的日常世界安排。`,
      `当前身心状态：${describeNeeds(planNeeds)}`,
      `为了体现你的真实性格与从容的生活节奏，请从下方世界系统提供的地点、物品与动作白名单中挑选当天 2~4 件重要锚点事（其余时间留白，留给自由生活与临场决定，不要塞满日程），给出具体时间（HH:MM）和简短生动的中文心情/做法。`,
      `你选择后将由世界内核裁决合法性并按时间自动执行。`,
      `### 今日待履约的约定（来自近期聊天记忆，请务必优先安排到今日日程并在对应 item 中保留 "commitmentId" 与 "notifyOnComplete": true）`,
      commitmentPromptLines.join("\n"),
      `### 近期聊天记忆与软线索`,
      recentMemoryLines.join("\n") || "- 暂无近期聊天记忆与软线索",
      `### 冰箱与居家余量`,
      homeInventoryLines.length > 0 ? homeInventoryLines.join("\n") : "- 暂无可消耗居家余量",
      `### 同伴关系印象`,
      socialBondLines.length > 0 ? socialBondLines.join("\n") : "- 暂无特别同伴互动记录",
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
        `- action:sleep（地点: ${sleepLocId} — 自己决定今晚想睡觉的时间，不强制）`,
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

  const p = run();
  if (!options.force) {
    inFlightDailyPlans.set(flightKey, p);
  }
  try {
    const runRes = await p;
    const finalPlan = runRes.plan ?? store.getDailyPlan(safeId, dayDate);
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
      reason: runRes.reason,
      usedModel: runRes.usedModel,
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
    skipDeterministicFallback?: boolean;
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
      } else {
        store.markDailyPlanItemRejected(
          safeId,
          dayDate,
          dueItem.itemId,
          "UNREACHABLE_PLACE",
        );
        return {
          ok: false,
          reason: "UNREACHABLE_PLACE",
          planItemId: dueItem.itemId,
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

  if (options.skipDeterministicFallback) {
    return {
      ok: false,
      reason: "no_due_plan_item",
      snapshot: store.getSnapshot(safeId),
      ...(dailyJournalPromise ? { dailyJournalPromise } : {}),
    };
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

export function hasExplicitSleepOverride(personaId: string, globalCfg: EmaGlobalConfig): boolean {
  const safeId = assertSafeId(personaId, "personaId");
  if (globalCfg.activities?.personas?.[safeId]?.quietPolicy) {
    return true;
  }
  const stored = readStoredSleepScheduleOverride(safeId, globalCfg);
  return Object.keys(stored).length > 0;
}

export async function triggerSleepMicroDreamIfNeeded(
  personaId: string,
  options: {
    nowMs?: number;
    globalCfg: EmaGlobalConfig;
    personasDir: string;
    coordinator?: EmaMicroDreamCoordinator | null;
    forceSleepDream?: boolean;
  },
): Promise<boolean> {
  if (!options.coordinator) return false;
  const safeId = assertSafeId(personaId, "personaId");
  const nowMs = options.nowMs ?? Date.now();
  const store = getOrCreateKernelStore(options.globalCfg);
  const policy = resolveEffectivePersonaSleepPolicy(safeId, options.globalCfg);
  const { minuteOfDay } = getLocalTimeParts(nowMs, policy.timeZone);
  const wrapsMidnight = policy.quietHoursStartMinute > policy.quietHoursEndMinute;
  const anchorMs =
    wrapsMidnight && minuteOfDay < policy.quietHoursEndMinute ? nowMs - 24 * 3600_000 : nowMs;
  const sleepCycleAnchorDay = getLocalTimeParts(anchorMs, policy.timeZone).localTimeText.slice(0, 10);
  const dreamKey = `sleep_dream_day:${safeId}`;
  const lastDreamDay = store.getMeta(dreamKey);
  if (!options.forceSleepDream && lastDreamDay === sleepCycleAnchorDay) {
    return false;
  }
  try {
    const chat = getPersonaChatState(safeId, options.personasDir);
    if (chat.worldRouteSessionId) {
      await options.coordinator.triggerD0(chat.worldRouteSessionId, { forceSyncAgentsMd: true });
    }
    await options.coordinator.triggerD1({ force: false });
    store.setMeta(dreamKey, sleepCycleAnchorDay);
    return true;
  } catch (err) {
    warnNonFatal("sleep-transition:micro-dream", err);
    return false;
  }
}

export interface SyncActorSleepScheduleOptions {
  inQuietHours: boolean;
  nowMs?: number;
  globalCfg: EmaGlobalConfig;
  personasDir: string;
  coordinator?: EmaMicroDreamCoordinator | null;
  forceSleepDream?: boolean;
  runtime?: UseEmaRuntimeOptions;
}

export async function syncActorSleepScheduleTransition(
  personaId: string,
  options: SyncActorSleepScheduleOptions,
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

    const dreamTriggered = await triggerSleepMicroDreamIfNeeded(safeId, {
      nowMs,
      globalCfg: options.globalCfg,
      personasDir: options.personasDir,
      coordinator: options.coordinator,
      forceSleepDream: options.forceSleepDream,
    });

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
      void runSerializedPersonaTurn(safeId, () =>
        generateDailyWorldPlan(safeId, {
          globalCfg: options.globalCfg,
          personasDir: options.personasDir,
          runtime: options.runtime,
          nowMs,
        }),
      ).catch((err) => warnNonFatal("wake-up:daily-plan", err));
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

  const manager = options.runtime?.personaWorlds;
  const qqRoute = manager?.qqRoute(safeId);
  const channelId = manager && !qqRoute ? "" :
    options.channelId?.trim() || resolveMostRecentQQC2CChannel(qqRoute?.cfg ?? effectiveCfg) || "";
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

    // A new binding must not receive output prepared for the previous account.
    if (manager && (!qqRoute || manager.qqRoute(safeId)?.hub !== qqRoute.hub))
      throw new Error("QQ_BINDING_CHANGED");
    const worldHub =
      qqRoute?.hub ??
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
  const manager = options.runtime?.personaWorlds;
  const qqRoute = manager?.qqRoute(safeId);
  const channelId = manager && !qqRoute ? "" :
    options.channelId?.trim() || resolveMostRecentQQC2CChannel(qqRoute?.cfg ?? effectiveCfg) || "";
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
    // A new binding must not receive output prepared for the previous account.
    if (manager && (!qqRoute || manager.qqRoute(safeId)?.hub !== qqRoute.hub))
      throw new Error("QQ_BINDING_CHANGED");
    const worldHub =
      qqRoute?.hub ??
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


// ============================================================================
// Rich Local Environment Context + Parameterized Tool-Use Autonomous Life Engine
// ============================================================================

export const AUTONOMOUS_TOOL_NAMES = [
  "move",
  "inspect",
  "take",
  "place",
  "use",
  "acquire",
  "craft",
  "recall",
  "say",
  "invite",
  "accept",
  "decline",
  "reschedule",
  "rest",
  "sleep",
] as const;

export type AutonomousToolName = (typeof AUTONOMOUS_TOOL_NAMES)[number];

export interface AutonomousToolCallInput {
  thought?: string;
  tool: AutonomousToolName;
  target?: string;
  extra?: string;
  text?: string;
}

export type ParsedModelToolCall = AutonomousToolCallInput;

export interface RichToolStepFeedback {
  stepIndex?: number;
  tool: AutonomousToolName;
  target?: string;
  extra?: string;
  text?: string;
  accepted: boolean;
  reasonCode: string;
  feedback: string;
}

export interface BuildRichToolEnvironmentPromptOptions {
  charName: string;
  personaId: string;
  snapshot: KernelSnapshot;
  personaDir?: string;
  personasDir?: string;
  nowMs?: number;
  timeZone?: string;
  inQuietHours?: boolean;
  localTimeText?: string;
  recentSteps?: ReadonlyArray<RichToolStepFeedback>;
  recalledMemory?: string;
  allowRecall?: boolean;
  readingLines?: ReadonlyArray<string>;
  readingChoices?: ReadonlyArray<string>;
  peerNamesById?: ReadonlyMap<string, string>;
}

export interface RunToolAutonomousLifeCycleOptions {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  host?: WorkbenchHost;
  provider?: string;
  modelId?: string;
  projectId?: string;
  cycleKey?: string;
  nowMs?: number;
  explicitToolCalls?: ReadonlyArray<AutonomousToolCallInput>;
  recentFeedback?: ReadonlyArray<RichToolStepFeedback>;
}

export interface ToolAutonomousLifeStepResult {
  stepIndex: number;
  tool: AutonomousToolName;
  target?: string;
  extra?: string;
  text?: string;
  thought?: string;
  accepted: boolean;
  reasonCode: string;
  feedback: string;
  usedModel: boolean;
  receipts?: CommitReceipt[];
  socialEvent?: WorldSocialEventRecord;
  invitation?: SocialInvitationRecord;
}

export interface RunToolAutonomousLifeCycleResult {
  ok: boolean;
  personaId: string;
  cycleId: string;
  choicesApplied: number;
  authorityDelta: number;
  usedRecall: boolean;
  recallQuery?: string;
  recalledMemory?: string;
  reasonCode?: string;
  steps: ToolAutonomousLifeStepResult[];
  receipts: CommitReceipt[];
  snapshot: KernelSnapshot;
}

const AUTONOMOUS_TOOL_SET = new Set<string>(AUTONOMOUS_TOOL_NAMES);

function normalizeToolMatchText(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/[「」『』《》【】"'“”‘’]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function sanitizeToolPromptText(raw: unknown): string {
  return sanitizeL2PromptText(raw);
}

function describeNeeds(needs?: KernelSnapshot["needs"]): string {
  if (!needs) return "状态平稳";
  const hungerDesc =
    needs.hunger >= 75
      ? `很饿（饥饿度 ${needs.hunger}/100）`
      : needs.hunger >= 45
        ? `有点饿（饥饿度 ${needs.hunger}/100）`
        : `不怎么饿（饥饿度 ${needs.hunger}/100）`;
  const fatigueDesc =
    needs.fatigue >= 75
      ? `很累想休息（疲劳度 ${needs.fatigue}/100）`
      : needs.fatigue >= 45
        ? `有些疲惫（疲劳度 ${needs.fatigue}/100）`
        : `精力不错（疲劳度 ${needs.fatigue}/100）`;
  const moodDesc =
    needs.mood >= 75
      ? `心情愉快（心情值 ${needs.mood}/100）`
      : needs.mood >= 45
        ? `心情平和（心情值 ${needs.mood}/100）`
        : `心情有些低落（心情值 ${needs.mood}/100）`;
  return `${hungerDesc}；${fatigueDesc}；${moodDesc}`;
}

function describePostureZh(posture: string): string {
  switch (posture) {
    case "sleeping":
      return "正在睡觉";
    case "resting":
      return "正在小憩";
    case "reading":
      return "正在安静看书";
    case "organizing":
      return "正在整理东西";
    case "idle":
    default:
      return "醒着、神态放松";
  }
}

function describeItemStatusBrief(
  item: NonNullable<KernelSnapshot["placeItems"]>[number],
  nowMs = Date.now(),
): string {
  const details: string[] = [];
  const itemUnit = typeof item.meta?.unit === "string" ? item.meta.unit : "";
  if (item.quantity > 1 || itemUnit) {
    if (item.stateText && /剩余\s*\d+/.test(item.stateText)) {
      details.push(sanitizeToolPromptText(item.stateText));
    } else if (item.quantity > 1) {
      details.push(`${item.quantity}${itemUnit || "份"}`);
    }
  }
  if (item.meta && typeof item.meta.powered === "boolean") {
    details.push(item.meta.powered ? "已开启" : "已关闭");
  }
  if (item.meta && typeof item.meta.umbrellaOpen === "boolean") {
    details.push(item.meta.umbrellaOpen ? "已撑开" : "已收起");
  }
  if (item.meta && typeof item.meta.brewedAt === "number") {
    const ageMin = Math.max(0, Math.round((nowMs - Number(item.meta.brewedAt)) / 60_000));
    details.push(ageMin <= 30 ? "温热" : "已放凉");
  }
  if (item.meta && typeof item.meta.warmth === "string" && item.meta.warmth) {
    details.push(item.meta.warmth === "warm" ? "保暖" : String(item.meta.warmth));
  }
  if (item.category === "book" && typeof item.meta?.readCount === "number" && Number(item.meta.readCount) > 0) {
    details.push(`已读过 ${Number(item.meta.readCount)} 次`);
  }
  if (
    item.stateText &&
    !details.some((d) => d === item.stateText) &&
    !/剩余\s*\d+/.test(item.stateText)
  ) {
    details.push(sanitizeToolPromptText(item.stateText));
  }
  const suffix = details.filter(Boolean).join("，");
  return suffix ? `${item.name}（${suffix}）` : item.name;
}

function buildPeerNameMap(
  personasDir: string | undefined,
  explicit?: ReadonlyMap<string, string>,
): Map<string, string> {
  const map = new Map<string, string>();
  if (personasDir) {
    try {
      for (const p of listPersonas(personasDir)) {
        const display = sanitizeToolPromptText(p.fullName || p.name || p.id) || p.id;
        map.set(p.id, display);
      }
    } catch {
      // ignore roster errors
    }
  }
  if (explicit) {
    for (const [k, v] of explicit.entries()) {
      map.set(k, v);
    }
  }
  return map;
}

function resolvePeerLabel(peerId: string, peerNamesById: ReadonlyMap<string, string>): string {
  const name = peerNamesById.get(peerId);
  return name && name !== peerId ? `${name}(${peerId})` : peerId;
}

/**
 * Strict single-line JSON Tool-Use parser.
 * Accepts `{ thought?, tool, target?, extra?, text? }` and NEVER guesses an action from plain prose.
 */
export function parseModelToolCall(rawText: string): ParsedModelToolCall | null {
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
  if (typeof obj.tool !== "string") return null;
  const tool = obj.tool.trim();
  if (!AUTONOMOUS_TOOL_SET.has(tool)) return null;

  const readOptionalString = (val: unknown): { ok: boolean; value?: string } => {
    if (val === undefined || val === null) return { ok: true };
    if (typeof val !== "string") return { ok: false };
    const clean = val.trim();
    return { ok: true, ...(clean ? { value: clean } : {}) };
  };

  const thought = readOptionalString(obj.thought);
  const target = readOptionalString(obj.target);
  const extra = readOptionalString(obj.extra);
  const text = readOptionalString(obj.text);
  if (!thought.ok || !target.ok || !extra.ok || !text.ok) {
    return null;
  }

  return {
    tool: tool as AutonomousToolName,
    ...(thought.value !== undefined ? { thought: thought.value } : {}),
    ...(target.value !== undefined ? { target: target.value } : {}),
    ...(extra.value !== undefined ? { extra: extra.value } : {}),
    ...(text.value !== undefined ? { text: text.value } : {}),
  };
}

/**
 * Builds the 5-section Rich Local Environment Context prompt (zero A/B/C numbered menus).
 */
export function buildRichToolEnvironmentPrompt(options: BuildRichToolEnvironmentPromptOptions): string {
  const { charName, personaId, snapshot } = options;
  const nowMs = options.nowMs ?? Date.now();
  const timeZone = options.timeZone || "Asia/Shanghai";
  const { minuteOfDay, localTimeText } = getLocalTimeParts(nowMs, timeZone);
  const displayTime = options.localTimeText || localTimeText;
  const isDaylight = minuteOfDay >= 360 && minuteOfDay < 1080;
  const peerNames = buildPeerNameMap(options.personasDir, options.peerNamesById);

  const currentPlace = snapshot.opportunity.currentLocation;
  const placeNameById = new Map<string, string>();
  const publicPlaces = snapshot.places.filter((pl) => {
    if (pl.isPrivate || pl.placeId === "private-storage") return false;
    if (pl.scope === "residence" && pl.ownerPersonaId && pl.ownerPersonaId !== personaId) return false;
    return true;
  });
  for (const pl of publicPlaces) {
    placeNameById.set(pl.placeId, pl.name);
  }

  const neighborPlaces = snapshot.opportunity.allowedTransitions
    .filter((t) => t.kind === "move" && t.targetLocationId)
    .map((t) => placeNameById.get(t.targetLocationId!) || t.targetLocationId!)
    .filter(Boolean);

  const neighborNameSet = new Set(neighborPlaces);
  const otherPublicPlaces = publicPlaces
    .filter((pl) => pl.placeId !== currentPlace.placeId && !neighborNameSet.has(pl.name))
    .map((pl) => pl.name);

  const weatherText = snapshot.worldWeather
    ? `${snapshot.worldWeather.summary}（${snapshot.worldWeather.condition}，约 ${snapshot.worldWeather.temperature}°C${snapshot.worldWeather.isRainy ? "，有雨" : ""}${snapshot.worldWeather.isChilly ? "，偏凉" : ""}）`
    : "天气温和安静";

  const visibleLamps = [...(snapshot.heldItems ?? []), ...(snapshot.placeItems ?? [])].filter(
    (it) => it.category === "lamp",
  );
  const litLamp = visibleLamps.find((it) => it.meta?.powered === true);
  const lightingText =
    snapshot.readingContext !== undefined
      ? snapshot.readingContext.lit
        ? isDaylight
          ? "白天自然光充足，适合看书活动"
          : `室内灯光亮着（${litLamp?.name || "灯具"}已开启），光线充足`
        : "天色暗下来了且灯还没开，光线昏暗，看书前需要先开灯"
      : isDaylight
        ? "自然光线柔和充足"
        : litLamp
          ? `室内灯光亮着（${litLamp.name}已开启）`
          : "夜色微暗";

  const peersHere = snapshot.socialContext?.peersHere ?? [];
  const peersHereText =
    peersHere.length > 0
      ? peersHere
          .map((p) => `${resolvePeerLabel(p.personaId, peerNames)}（${describePostureZh(p.posture)}）`)
          .join("；")
      : "此刻身边没有其他同伴";

  const knownPeersPublic = (snapshot.socialContext?.knownPeers ?? [])
    .filter((p) => !p.isHere)
    .map((p) => {
      const name = resolvePeerLabel(p.personaId, peerNames);
      const loc = p.currentLocationName ? `可能在「${p.currentLocationName}」` : "在自己的私人空间或别处";
      return `${name}（${p.posture === "sleeping" ? "休息中" : "醒着"}，${loc}）`;
    });

  const roomEvents = (snapshot.socialContext?.recentPublicRoomEvents ?? [])
    .slice(0, 4)
    .map((ev) => sanitizeToolPromptText(ev.summary))
    .filter(Boolean);

  // Section 2: 眼前事物与自身
  const wornText =
    snapshot.wornItems && snapshot.wornItems.length > 0
      ? snapshot.wornItems.map((it) => describeItemStatusBrief(it, nowMs)).join("、")
      : "日常便服";
  const heldText =
    snapshot.heldItems && snapshot.heldItems.length > 0
      ? snapshot.heldItems.map((it) => describeItemStatusBrief(it, nowMs)).join("、")
      : "双手空着";

  const containersHere = (snapshot.authorizedContainers ?? []).filter(
    (c) => c.placeId === currentPlace.placeId,
  );
  const obsByTarget = new Map(
    (snapshot.itemObservations ?? []).map((o) => [o.targetRef, o]),
  );
  const containerDescriptions: string[] = [];
  const placeItems = snapshot.placeItems ?? [];

  for (const c of containersHere) {
    const itemsInC = placeItems.filter((it) => it.containerId === c.containerId);
    const obs = obsByTarget.get(c.containerId);
    if (!c.isOpen) {
      containerDescriptions.push(`${c.label}（当前关闭）`);
    } else if (obs && obs.status === "observed") {
      const inner = itemsInC.length > 0 ? itemsInC.map((it) => describeItemStatusBrief(it, nowMs)).join("、") : "空";
      containerDescriptions.push(`${c.label}（已查看：${inner}）`);
    } else if (itemsInC.length > 0) {
      const inner = itemsInC.map((it) => describeItemStatusBrief(it, nowMs)).join("、");
      containerDescriptions.push(`${c.label}（内有：${inner}）`);
    } else {
      containerDescriptions.push(`${c.label}（可 inspect 查看）`);
    }
  }

  const loosePlaceItems = placeItems
    .filter((it) => !it.containerId)
    .map((it) => describeItemStatusBrief(it, nowMs));
  const objectLines = snapshot.objects
    .filter((o) => !o.projectionOnly)
    .map((o) => (o.stateText ? `${o.name}（${sanitizeToolPromptText(o.stateText)}）` : o.name));

  const placeSourcesLines = (snapshot.placeSources ?? []).map((s) => {
    if (!s.isOpen) {
      const openWin = `${String(s.opensHour).padStart(2, "0")}:00-${String(s.closesHour).padStart(2, "0")}:00`;
      return `${s.displayName}（当前未营业，营业时段 ${openWin}）`;
    }
    return s.remainingStock > 0
      ? `${s.displayName}（营业中，余 ${s.remainingStock}/${s.dailyQuota}${s.unit}）`
      : `${s.displayName}（今日已售罄）`;
  });

  const recipeLines = (snapshot.availableRecipes ?? [])
    .filter((r) => r.atRequiredPlace || r.craftable)
    .map((r) =>
      r.craftable
        ? `${r.displayName} → 产出「${r.outputName}」（${r.atRequiredPlace ? "材料齐全，现在可做" : "材料齐全，需回厨房做"}）`
        : `${r.displayName}（缺：${r.missingIngredients.join("、")}）`,
    );

  // Section 3: 心中念想与近期经历
  const goalLines = snapshot.opportunity.activeGoals
    .slice(0, 4)
    .map((g) => {
      const title = sanitizeToolPromptText(g.title);
      const fb = g.lastFeedback ? `（近期感受：${sanitizeToolPromptText(g.lastFeedback)}）` : "";
      return `${title}（进度 ${g.progressCount}/${g.targetCount}）${fb}`;
    })
    .filter(Boolean);

  const expLines = (snapshot.recentExperiences ?? [])
    .slice(0, 5)
    .map((e) => {
      const prefix =
        e.kind === "setback" ? "[受阻感受]" : e.kind === "highlight" ? "[难忘瞬间]" : "[心头念想]";
      return `${prefix} ${sanitizeToolPromptText(e.summary)}`;
    })
    .filter(Boolean);

  const memoryClues = readL2MemoryAndSoftThreadHints(options.personaDir, snapshot.presence.personaId);

  const bondLines = (snapshot.socialContext?.bonds ?? [])
    .slice(0, 4)
    .map((b) => {
      const peer = resolvePeerLabel(b.peerId, peerNames);
      const sum = b.lastSummary ? `：${sanitizeToolPromptText(b.lastSummary)}` : "";
      return `${peer}（亲近度 ${b.warmth}，熟悉度 ${b.familiarity}${sum}）`;
    });

  // Section 4: 近期局部行动回执
  const recentSteps = (options.recentSteps ?? []).slice(-3);
  const recentStepLines = recentSteps.map(
    (s, idx) =>
      `第${idx + 1}步：${s.tool}${s.target ? `(${s.target})` : ""} → ${s.accepted ? "成功" : "受阻"}：${sanitizeToolPromptText(s.feedback)}`,
  );

  // Section 5: 待处理社交邀约 + recall 提示
  const pendingInvitations = snapshot.socialContext?.pendingInvitations ?? [];
  const incomingInvs = pendingInvitations.filter((inv) => inv.toPersonaId === personaId);
  const outgoingInvs = pendingInvitations.filter((inv) => inv.fromPersonaId === personaId);
  const invLines: string[] = [];
  for (const inv of incomingInvs) {
    const fromLabel = resolvePeerLabel(inv.fromPersonaId, peerNames);
    const placeLabel = placeNameById.get(inv.placeId) || inv.placeId;
    invLines.push(
      `[收到邀约] ${fromLabel} 邀你去「${placeLabel}」${inv.activityKind}：「${sanitizeToolPromptText(inv.message)}」（可用 accept / decline / reschedule 回复，target 填 ${inv.fromPersonaId}）`,
    );
  }
  for (const inv of outgoingInvs) {
    const toLabel = resolvePeerLabel(inv.toPersonaId, peerNames);
    const placeLabel = placeNameById.get(inv.placeId) || inv.placeId;
    invLines.push(`[我发出的邀约] 已邀请 ${toLabel} 去「${placeLabel}」${inv.activityKind}，正在等待对方答复`);
  }

  const allowRecall = options.allowRecall !== false && !options.recalledMemory;

  const lines: string[] = [
    `你是「${charName}」，正在星湾小镇按自己的真实感受与步调自由生活。`,
    ``,
    `### 1. 此时此地感官现场`,
    `- 当前时间：${displayTime}${options.inQuietHours ? "（夜已深，若困了可选 sleep 睡觉；若特别兴奋或有想做的事也可以熬夜）" : ""}`,
    `- 天气与气温：${weatherText}`,
    `- 光照环境：${lightingText}`,
    ...(snapshot.readingContext?.progressText
      ? [`- 阅读进度：${sanitizeToolPromptText(snapshot.readingContext.progressText)}`]
      : []),
    `- 所在地点：「${currentPlace.name}」— ${sanitizeToolPromptText(currentPlace.description || "")}`,
    `- 直接连通去处：${neighborPlaces.length > 0 ? neighborPlaces.join("、") : "暂无"}`,
    ...(otherPublicPlaces.length > 0
      ? [`- 公共大世界已知去处（可多跳前往）：${otherPublicPlaces.join("、")}`]
      : []),
    `- 同处同伴：${peersHereText}`,
    ...(knownPeersPublic.length > 0 ? [`- 其他已知同伴动向：${knownPeersPublic.join("；")}`] : []),
    ...(roomEvents.length > 0 ? [`- 现场公开动态：${roomEvents.join("；")}`] : []),
    ...((snapshot.activeWorldEvents ?? []).length > 0
      ? [
          `- 眼前突发状况：${(snapshot.activeWorldEvents ?? [])
            .slice(0, 4)
            .map((ev) => sanitizeToolPromptText(`${ev.title}：${ev.description}`))
            .filter(Boolean)
            .join("；")}`,
        ]
      : []),
    ``,
    `### 2. 眼前事物与自身`,
    `- 自身状态：${describeNeeds(snapshot.needs)}${(snapshot.needs?.mood ?? 0) >= 85 && (snapshot.needs?.fatigue ?? 0) < 90 ? "（此刻心情高涨很兴奋，即使夜深想熬夜继续做事或聊天也完全可以）" : (snapshot.needs?.fatigue ?? 0) >= 75 ? "（身体有些累了，若想早点休息可选 sleep 回住处睡觉）" : ""}`,
    `- 当前穿戴：${wornText}`,
    `- 手中拿着：${heldText}`,
    ...(containerDescriptions.length > 0
      ? [`- 现场容器与台面：${containerDescriptions.join("；")}`]
      : []),
    ...(loosePlaceItems.length > 0 ? [`- 现场可见物品：${loosePlaceItems.join("、")}`] : []),
    ...(objectLines.length > 0 ? [`- 可互动设施与物件：${objectLines.join("、")}`] : []),
    ...(placeSourcesLines.length > 0 ? [`- 本店货源与营业状态：${placeSourcesLines.join("；")}`] : []),
    ...(recipeLines.length > 0 ? [`- 可做料理与配方：${recipeLines.join("；")}`] : []),
    ...((options.readingLines?.length || options.readingChoices?.length)
      ? [
          `- 阳台共读线索：${[...(options.readingLines ?? []), ...(options.readingChoices ?? [])].map(sanitizeToolPromptText).filter(Boolean).join("；")}`,
        ]
      : []),
    ``,
    `### 3. 心中念想与近期经历`,
    `- 长期目标：${goalLines.length > 0 ? goalLines.join("；") : "眼下没有急切目标，可随心生活"}`,
    `- 近期经历与感受：${expLines.length > 0 ? expLines.join("；") : "今天刚展开新的生活"}`,
    ...(memoryClues.length > 0 ? [`- 个人记忆线索：${memoryClues.join("；")}`] : []),
    ...(bondLines.length > 0 ? [`- 对同伴的印象：${bondLines.join("；")}`] : []),
    ``,
    `### 4. 近期局部行动回执`,
    ...(recentStepLines.length > 0
      ? recentStepLines.map((l) => `- ${l}`)
      : ["- 这是本轮第一步决策，暂无前置步骤回执"]),
    ``,
    `### 5. 待处理社交邀约与记忆检索`,
    ...(invLines.length > 0 ? invLines.map((l) => `- ${l}`) : ["- 当前暂无待处理的社交邀约"]),
    ...(options.recalledMemory
      ? [`- 刚才回忆检索到的个人记忆：${sanitizeToolPromptText(options.recalledMemory)}`]
      : allowRecall
        ? [
            `- 按需记忆检索：如果你需要确认过去的经历、习惯或个人记忆再决定怎么做，本步可先调用一次 recall（target 写关键词），随后再做出最终行动。`,
          ]
        : ["- 本轮已完成记忆检索或无需再次检索，请直接决定一个具体的世界行动。"]),
    ``,
    `### 行动输出格式（必须严格遵守）`,
    `请仅输出**一行单行 JSON**（不要输出编号选项、不要附加散文解释或多余换行），格式为：`,
    `{"thought":"简短内心想法","tool":"工具名","target":"目标名称或对象","extra":"补充参数(可选)","text":"说话/邀请/备注文本(可选)"}`,
    `可用 tool：`,
    `- move：前往地点（target 填连通去处或公共大世界已知去处名称）`,
    `- inspect：查看容器或物品详情（target 填容器或物品名，如“冰箱”“书架”）`,
    `- take：拿起现场物品（target 填物品名，可选 extra 填容器名）`,
    `- place：把手里的物品放到某处（target 填物品名，extra 填容器或台面名）`,
    `- use：使用物品、设施或开关灯/阅读/饮食/穿脱（target 填物品或物件名，可选 extra 填具体动作如“打开”“关闭”“吃”“喝”“读”）`,
    `- acquire：在营业店铺购买/获取物品（target 填商品名）`,
    `- craft：在厨房制作料理/饮品（target 填配方名或成品名）`,
    ...(allowRecall ? [`- recall：按需检索自己过往记忆与经历（仅限第一步，target 填关键词）`] : []),
    `- say：在当前公共地点开口说话（text 填要说的话，可选 target 填同地同伴名）`,
    `- invite：向同伴发出外出或活动邀请（target 填同伴名，extra 可填地点或活动，text 填邀约的话）`,
    `- accept / decline / reschedule：回应收到的社交邀约（target 填邀请人名，reschedule 时 extra 填新公共地点名，text 可填回复）`,
    `- rest：在当前位置安静休息片刻`,
    `- sleep：觉得困了或想早点休息时，回自己住处上床睡觉（可填 thought 说明心情；若想熬夜也可不选 sleep）`,
  ];

  return lines.join("\n");
}

function safeRecallPersonaMemory(
  kernelStore: ReturnType<typeof getOrCreateKernelStore>,
  effectiveCfg: EmaGlobalConfig,
  safeId: string,
  personasDir: string,
  query: string,
): string {
  const cleanQuery = (query || "").trim();
  const tokens = cleanQuery
    .toLowerCase()
    .split(/[\s,，。；;、]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  const matchesQuery = (text: string): boolean => {
    if (tokens.length === 0) return true;
    const low = text.toLowerCase();
    return tokens.some((tok) => low.includes(tok));
  };

  const parts: string[] = [];

  // 1. Strictly self-scoped actor_experiences
  const exps = kernelStore.listRecentActorExperiences(safeId, { limit: 30 });
  const matchedExps = exps.filter((e) =>
    matchesQuery(`${e.summary} ${e.subjectiveNote || ""} ${e.reasonCode || ""}`),
  );
  const chosenExps = (matchedExps.length > 0 ? matchedExps : exps).slice(0, 4);
  for (const e of chosenExps) {
    const line = sanitizeToolPromptText(e.subjectiveNote ? `${e.summary}（${e.subjectiveNote}）` : e.summary);
    if (line) parts.push(`[经历] ${line}`);
  }

  // 2. Strictly self-scoped persona memoryIndex / softThreads (never reading other personas)
  const personaDir = path.join(personasDir, safeId);
  const statePath = path.join(personaDir, "cognitive-state.json");
  if (fs.existsSync(statePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as Partial<CompanionCognitiveState>;
      const ownMemories = (Array.isArray(raw.memoryIndex) ? raw.memoryIndex : []).filter(
        (m) => m && (!m.scope || m.scope === `living:${safeId}`),
      );
      const scoredMem = ownMemories
        .map((m) => {
          const text = `${m.title || ""} ${m.summary || ""}`;
          return { m, hit: matchesQuery(text) };
        })
        .filter((x) => x.hit || tokens.length === 0)
        .slice(-3)
        .reverse();
      for (const { m } of scoredMem) {
        const t = sanitizeToolPromptText(m.title);
        const s = sanitizeToolPromptText(m.summary).slice(0, 80);
        const combo = t && s ? `${t}：${s}` : t || s;
        if (combo) parts.push(`[记忆] ${combo}`);
      }
      if (Array.isArray(raw.softThreads)) {
        for (const th of raw.softThreads.slice(-3).reverse()) {
          const text = `${th?.topic || ""} ${th?.context || ""}`;
          if (text.trim() && matchesQuery(text)) {
            parts.push(`[念想] ${sanitizeToolPromptText(text).slice(0, 80)}`);
          }
        }
      }
    } catch (err) {
      warnNonFatal("tool-life:recall-cognitive-state", err);
    }
  }

  // 3. Strictly self-scoped life recallPersona
  try {
    const recalled = recallPersona(effectiveCfg, safeId, cleanQuery || "日常", "life");
    if (recalled) {
      parts.push(sanitizeToolPromptText(recalled).slice(0, 220));
    }
  } catch (err) {
    warnNonFatal("tool-life:recallPersona", err);
  }

  // 4. Strictly self-scoped kernel knowledge
  const knowledge = kernelStore.listKnowledge(safeId).filter((k) => matchesQuery(k.statement)).slice(0, 3);
  for (const k of knowledge) {
    parts.push(`[见闻] ${sanitizeToolPromptText(k.statement)}`);
  }

  const unique = [...new Set(parts.filter(Boolean))];
  return unique.length > 0
    ? unique.join("；").slice(0, 500)
    : "暂未回想起更具体的相关片段，可以根据眼前所见自由行动。";
}

function pickBestMatch<T>(
  candidates: ReadonlyArray<T>,
  query: string | undefined,
  getNames: (c: T) => ReadonlyArray<string | undefined>,
): T | null {
  const q = normalizeToolMatchText(query);
  if (!q) return candidates.length === 1 ? candidates[0]! : null;

  for (const c of candidates) {
    for (const raw of getNames(c)) {
      if (normalizeToolMatchText(raw) === q) return c;
    }
  }
  const containing: Array<{ c: T; len: number }> = [];
  for (const c of candidates) {
    for (const raw of getNames(c)) {
      const n = normalizeToolMatchText(raw);
      if (n && n.includes(q)) {
        containing.push({ c, len: n.length });
        break;
      }
    }
  }
  if (containing.length > 0) {
    containing.sort((a, b) => a.len - b.len);
    return containing[0]!.c;
  }
  const reverseMatches: Array<{ c: T; len: number }> = [];
  for (const c of candidates) {
    for (const raw of getNames(c)) {
      const n = normalizeToolMatchText(raw);
      if (n && n.length >= 2 && q.includes(n)) {
        reverseMatches.push({ c, len: n.length });
        break;
      }
    }
  }
  if (reverseMatches.length > 0) {
    reverseMatches.sort((a, b) => b.len - a.len);
    return reverseMatches[0]!.c;
  }
  return null;
}

function recordToolSetback(
  kernelStore: ReturnType<typeof getOrCreateKernelStore>,
  safeId: string,
  reasonCode: string,
  context: {
    placeId?: string;
    placeName?: string;
    itemName?: string;
    goalTitle?: string;
    recipeId?: string;
    sourceId?: string;
  },
  nowMs: number,
): string {
  const fb = buildLifeSetbackFeedback(reasonCode, {
    placeId: context.placeId,
    placeName: context.placeName,
    itemName: context.itemName,
    goalTitle: context.goalTitle,
  });
  if (fb) {
    kernelStore.recordActorExperience({
      personaId: safeId,
      kind: "setback",
      reasonCode: fb.reasonCode,
      placeId: context.placeId,
      summary: fb.summary,
      occurredAt: nowMs,
    });
    try {
      kernelStore.syncDerivedGoals(
        safeId,
        {
          setbackReasonCode: fb.reasonCode,
          setbackMeta: {
            placeId: context.placeId,
            ...(context.itemName ? { itemName: context.itemName } : {}),
            ...(context.recipeId ? { recipeId: context.recipeId } : {}),
            ...(context.sourceId ? { sourceId: context.sourceId } : {}),
          },
        },
        nowMs,
      );
    } catch (err) {
      warnNonFatal("tool-life:sync-setback-goals", err);
    }
    return fb.summary;
  }
  return `行动未完成（${reasonCode}）`;
}

function recordWeatherSetbackIfAny(
  kernelStore: ReturnType<typeof getOrCreateKernelStore>,
  safeId: string,
  receipt: CommitReceipt,
  fallbackPlaceId: string,
  nowMs: number,
): boolean {
  if (receipt.replayed || !receipt.event?.summary) return false;
  const sum = receipt.event.summary;
  const eventPlaceId = receipt.event.locationId || fallbackPlaceId;
  if (sum.includes("没带雨伞") || sum.includes("还没撑开")) {
    const fb = buildLifeSetbackFeedback("OUTING_RAIN_NO_UMBRELLA", { placeId: eventPlaceId });
    if (fb) {
      kernelStore.recordActorExperience({
        personaId: safeId,
        kind: "setback",
        reasonCode: fb.reasonCode,
        placeId: eventPlaceId,
        sourceEventId: receipt.event.eventId,
        summary: fb.summary,
        occurredAt: receipt.createdAt || nowMs,
      });
      return true;
    }
  } else if (sum.includes("只穿单衣")) {
    const fb = buildLifeSetbackFeedback("OUTING_CHILLY_NO_COAT", { placeId: eventPlaceId });
    if (fb) {
      kernelStore.recordActorExperience({
        personaId: safeId,
        kind: "setback",
        reasonCode: fb.reasonCode,
        placeId: eventPlaceId,
        sourceEventId: receipt.event.eventId,
        summary: fb.summary,
        occurredAt: receipt.createdAt || nowMs,
      });
      return true;
    }
  }
  return false;
}

function executeSingleWorldToolStep(params: {
  kernelStore: ReturnType<typeof getOrCreateKernelStore>;
  safeId: string;
  personasDir: string;
  naturalKey: string;
  stepIndex: number;
  call: AutonomousToolCallInput;
  nowMs: number;
  peerNames: ReadonlyMap<string, string>;
}): Omit<ToolAutonomousLifeStepResult, "usedModel"> {
  const { kernelStore, safeId, naturalKey, stepIndex, call, nowMs, peerNames } = params;
  const snapshot = kernelStore.getSnapshot(safeId, { nowMs });
  const opp = snapshot.opportunity;
  const currentPlace = opp.currentLocation;
  const stepKey = `${naturalKey}:act:${stepIndex}`;

  if (call.thought) {
    kernelStore.recordActorExperience({
      personaId: safeId,
      kind: "thought",
      summary: call.thought,
      placeId: currentPlace.placeId,
      occurredAt: nowMs,
    });
  }

  const makeFail = (reasonCode: string, feedback: string): Omit<ToolAutonomousLifeStepResult, "usedModel"> => ({
    stepIndex,
    tool: call.tool,
    ...(call.target ? { target: call.target } : {}),
    ...(call.extra ? { extra: call.extra } : {}),
    ...(call.text ? { text: call.text } : {}),
    ...(call.thought ? { thought: call.thought } : {}),
    accepted: false,
    reasonCode,
    feedback,
  });

  if (call.tool === "rest") {
    const receipt = kernelStore.submitIntent({
      personaId: safeId,
      opportunityId: opp.opportunityId,
      actionId: "action:rest",
      idempotencyKey: stepKey,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      nowMs,
      ...(call.text ? { note: call.text } : {}),
    });
    return {
      stepIndex,
      tool: "rest",
      ...(call.text ? { text: call.text } : {}),
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: receipt.accepted,
      reasonCode: receipt.reasonCode,
      feedback: receipt.accepted
        ? receipt.event?.summary || `在「${currentPlace.name}」安静休息了一会儿。`
        : `当前无法休息（${receipt.reasonCode}）。`,
      receipts: [receipt],
    };
  }

  if (call.tool === "sleep") {
    const sleepLocId = kernelStore.resolveSleepLocationId(safeId);
    if (currentPlace.placeId === sleepLocId) {
      const receipt = kernelStore.submitIntent({
        personaId: safeId,
        opportunityId: opp.opportunityId,
        actionId: "action:sleep",
        idempotencyKey: stepKey,
        expectedFactToken: opp.factToken,
        expectedGeneration: opp.runtimeGeneration,
        nowMs,
        note: call.thought || call.text || "觉得困了，回屋上床睡觉",
      });
      return {
        stepIndex,
        tool: "sleep",
        ...(call.thought ? { thought: call.thought } : {}),
        accepted: receipt.accepted,
        reasonCode: receipt.reasonCode,
        feedback: receipt.accepted
          ? receipt.event?.summary || `回到「${currentPlace.name}」上床安心入睡了。`
          : `现在还睡不了（${receipt.reasonCode}）。`,
        receipts: [receipt],
      };
    }
    const hops = findShortestPublicPath(snapshot.places, currentPlace.placeId, sleepLocId);
    if (hops.length === 0) {
      return makeFail("UNREACHABLE_PLACE", `暂时找不到回到住处「${sleepLocId}」的路。`);
    }
    const nextHop = hops[0]!;
    const moveOpt = opp.allowedTransitions.find(
      (t) => t.kind === "move" && t.targetLocationId === nextHop,
    );
    if (!moveOpt) {
      return makeFail("FORBIDDEN_OR_UNKNOWN_PLACE", `现在无法前往「${nextHop}」。`);
    }
    const moveRcpt = kernelStore.submitIntent({
      personaId: safeId,
      opportunityId: opp.opportunityId,
      actionId: moveOpt.actionId,
      targetLocationId: moveOpt.targetLocationId,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      idempotencyKey: stepKey,
      nowMs,
      note: call.thought || "准备回家睡觉",
    });
    return {
      stepIndex,
      tool: "sleep",
      target: sleepLocId,
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: moveRcpt.accepted,
      reasonCode: moveRcpt.reasonCode,
      feedback: moveRcpt.accepted
        ? `动身往住处走去，准备休息（经过「${moveOpt.label}」）。`
        : `回家途中受阻（${moveRcpt.reasonCode}）。`,
      receipts: [moveRcpt],
    };
  }

  if (call.tool === "move") {
    const targetRaw = call.target?.trim() || "";
    if (!targetRaw) return makeFail("MISSING_TARGET", "需要指明想去的地点名称。");

    // Reject private or other-persona residences without disclosing their private existence
    const authorizedPlaces = snapshot.places.filter(
      (p) =>
        !p.isPrivate &&
        p.placeId !== "private-storage" &&
        !(p.scope === "residence" && p.ownerPersonaId && p.ownerPersonaId !== safeId),
    );
    const dest = pickBestMatch(authorizedPlaces, targetRaw, (p) => [p.name, p.placeId]);
    if (!dest) {
      return makeFail("FORBIDDEN_OR_UNKNOWN_PLACE", `没有找到可以前往的公共地点或自家住处「${targetRaw}」。`);
    }
    if (dest.placeId === currentPlace.placeId) {
      return makeFail("ALREADY_AT_LOCATION", `你现在就已经在「${dest.name}」了。`);
    }

    const directMove = opp.allowedTransitions.find(
      (t) => t.kind === "move" && t.targetLocationId === dest.placeId,
    );
    if (directMove) {
      const receipt = kernelStore.submitIntent({
        personaId: safeId,
        opportunityId: opp.opportunityId,
        actionId: directMove.actionId,
        targetLocationId: directMove.targetLocationId,
        expectedFactToken: opp.factToken,
        expectedGeneration: opp.runtimeGeneration,
        idempotencyKey: stepKey,
        nowMs,
        ...(call.text ? { note: call.text } : {}),
      });
      if (receipt.accepted) {
        recordWeatherSetbackIfAny(kernelStore, safeId, receipt, dest.placeId, nowMs);
        try {
          kernelStore.syncDerivedGoals(safeId, undefined, nowMs);
        } catch (err) {
          warnNonFatal("tool-life:move-sync-goals", err);
        }
      }
      return {
        stepIndex,
        tool: "move",
        target: call.target,
        ...(call.thought ? { thought: call.thought } : {}),
        accepted: receipt.accepted,
        reasonCode: receipt.reasonCode,
        feedback: receipt.accepted
          ? receipt.event?.summary || `来到了「${dest.name}」。`
          : recordToolSetback(kernelStore, safeId, receipt.reasonCode, {
              placeId: dest.placeId,
              placeName: dest.name,
            }, nowMs),
        receipts: [receipt],
      };
    }

    const publicPath = findKernelShortestPublicPath(authorizedPlaces, currentPlace.placeId, dest.placeId);
    if (!publicPath || publicPath.length < 2) {
      return makeFail("NO_PUBLIC_PATH", `暂时找不到从这里通往「${dest.name}」的公共路径。`);
    }

    let travelGoalTransition = opp.allowedTransitions.find((t) => {
      if (t.kind !== "goal" || t.targetLocationId !== dest.placeId) return false;
      const g = opp.activeGoals.find((ag) => ag.goalId === t.goalId);
      return !g?.targetActionId;
    });
    let goalOpp = opp;
    if (!travelGoalTransition && opp.activeGoals.length < 3) {
      const navGoal = kernelStore.createGoal({
        personaId: safeId,
        title: `前往「${dest.name}」`,
        category: "navigation",
        targetCount: 1,
        sourceRef: `tool-nav:${dest.placeId}:${stepKey}`,
        targetPlaceId: dest.placeId,
        nowMs,
      });
      goalOpp = kernelStore.computeDecisionOpportunity(safeId);
      travelGoalTransition = goalOpp.allowedTransitions.find(
        (t) => t.kind === "goal" && t.goalId === navGoal.goalId,
      );
    }

    if (travelGoalTransition) {
      const goalRes = kernelStore.executeGoalIntent({
        personaId: safeId,
        opportunityId: goalOpp.opportunityId,
        actionId: travelGoalTransition.actionId,
        goalId: travelGoalTransition.goalId,
        targetLocationId: dest.placeId,
        expectedFactToken: goalOpp.factToken,
        expectedGeneration: goalOpp.runtimeGeneration,
        idempotencyKey: stepKey,
        nowMs,
        ...(call.text ? { note: call.text } : {}),
      });
      const hopReceipts = [...goalRes.hopReceipts, ...(goalRes.finalActionReceipt ? [goalRes.finalActionReceipt] : [])];
      return {
        stepIndex,
        tool: "move",
        target: call.target,
        ...(call.thought ? { thought: call.thought } : {}),
        accepted: goalRes.accepted,
        reasonCode: goalRes.reasonCode,
        feedback: goalRes.accepted
          ? `一路走过沿途街区，来到了「${dest.name}」。`
          : goalRes.setbackExperience?.summary || `前往「${dest.name}」途中受阻（${goalRes.reasonCode}）。`,
        receipts: hopReceipts,
      };
    }

    // Hop-by-hop fallback if 3 active goals already occupy all goal slots
    const hopReceipts: CommitReceipt[] = [];
    let curToken = opp.factToken;
    let curGen = opp.runtimeGeneration;
    for (let i = 1; i < publicPath.length; i++) {
      const hopId = publicPath[i]!;
      const hopOpp = kernelStore.computeDecisionOpportunity(safeId);
      const rcpt = kernelStore.submitIntent({
        personaId: safeId,
        opportunityId: hopOpp.opportunityId,
        actionId: `move:${hopId}`,
        targetLocationId: hopId,
        expectedFactToken: curToken,
        expectedGeneration: curGen,
        idempotencyKey: `${stepKey}:hop:${i}`,
        nowMs,
        ...(call.text ? { note: call.text } : {}),
      });
      hopReceipts.push(rcpt);
      if (!rcpt.accepted) {
        return {
          stepIndex,
          tool: "move",
          target: call.target,
          ...(call.thought ? { thought: call.thought } : {}),
          accepted: false,
          reasonCode: rcpt.reasonCode,
          feedback: `前往「${dest.name}」途中受阻（${rcpt.reasonCode}）。`,
          receipts: hopReceipts,
        };
      }
      recordWeatherSetbackIfAny(kernelStore, safeId, rcpt, hopId, nowMs);
      curToken = rcpt.factToken;
      curGen = rcpt.runtimeGeneration;
    }
    try {
      kernelStore.syncDerivedGoals(safeId, undefined, nowMs);
    } catch (err) {
      warnNonFatal("tool-life:multihop-sync-goals", err);
    }
    return {
      stepIndex,
      tool: "move",
      target: call.target,
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: true,
      reasonCode: "GOAL_INTENT_EXECUTED",
      feedback: `一路走过沿途街区，来到了「${dest.name}」。`,
      receipts: hopReceipts,
    };
  }

  if (call.tool === "inspect") {
    const targetRaw = call.target?.trim() || "";
    const containersHere = (snapshot.authorizedContainers ?? []).filter(
      (c) => c.placeId === currentPlace.placeId,
    );
    const matchedContainer = targetRaw
      ? pickBestMatch(containersHere, targetRaw, (c) => [c.label, c.containerId])
      : containersHere[0] ?? null;
    if (matchedContainer) {
      const opt = opp.allowedTransitions.find(
        (t) => t.kind === "observe" && t.targetContainerId === matchedContainer.containerId,
      );
      if (!opt) {
        return makeFail("FORBIDDEN_OR_UNKNOWN_TRANSITION", `暂时无法查看「${matchedContainer.label}」。`);
      }
      const receipt = kernelStore.submitIntent({
        personaId: safeId,
        opportunityId: opp.opportunityId,
        actionId: opt.actionId,
        targetLocationId: opt.targetLocationId,
        targetContainerId: opt.targetContainerId,
        expectedContainerRevision: opt.containerRevision,
        expectedFactToken: opp.factToken,
        expectedGeneration: opp.runtimeGeneration,
        idempotencyKey: stepKey,
        nowMs,
      });
      if (!receipt.accepted) {
        return {
          stepIndex,
          tool: "inspect",
          target: call.target,
          ...(call.thought ? { thought: call.thought } : {}),
          accepted: false,
          reasonCode: receipt.reasonCode,
          feedback: `没能打开查看「${matchedContainer.label}」（${receipt.reasonCode}）。`,
          receipts: [receipt],
        };
      }
      const afterSnap = kernelStore.getSnapshot(safeId, { nowMs });
      const inside = (afterSnap.placeItems ?? []).filter(
        (it) => it.containerId === matchedContainer.containerId,
      );
      const innerText =
        inside.length > 0
          ? inside.map((it) => describeItemStatusBrief(it, nowMs)).join("、")
          : "里面空空的";
      return {
        stepIndex,
        tool: "inspect",
        target: call.target,
        ...(call.thought ? { thought: call.thought } : {}),
        accepted: true,
        reasonCode: receipt.reasonCode,
        feedback: `查看了「${matchedContainer.label}」，里面有：${innerText}。`,
        receipts: [receipt],
      };
    }

    const visibleItems = [...(snapshot.heldItems ?? []), ...(snapshot.placeItems ?? [])];
    const matchedItem = targetRaw
      ? pickBestMatch(visibleItems, targetRaw, (it) => [it.name, it.itemId])
      : null;
    if (matchedItem) {
      const opt = opp.allowedTransitions.find(
        (t) => t.kind === "observe" && t.targetItemId === matchedItem.itemId,
      );
      if (!opt) {
        return makeFail("FORBIDDEN_OR_UNKNOWN_TRANSITION", `暂时无法查看「${matchedItem.name}」。`);
      }
      const receipt = kernelStore.submitIntent({
        personaId: safeId,
        opportunityId: opp.opportunityId,
        actionId: opt.actionId,
        targetLocationId: opt.targetLocationId,
        targetItemId: opt.targetItemId,
        targetContainerId: opt.targetContainerId,
        expectedItemRevision: opt.itemRevision,
        expectedPlacementRevision: opt.placementRevision,
        expectedContainerRevision: opt.containerRevision,
        expectedFactToken: opp.factToken,
        expectedGeneration: opp.runtimeGeneration,
        idempotencyKey: stepKey,
        nowMs,
      });
      return {
        stepIndex,
        tool: "inspect",
        target: call.target,
        ...(call.thought ? { thought: call.thought } : {}),
        accepted: receipt.accepted,
        reasonCode: receipt.reasonCode,
        feedback: receipt.accepted
          ? `仔细看了看「${describeItemStatusBrief(matchedItem, nowMs)}」。`
          : `查看「${matchedItem.name}」失败（${receipt.reasonCode}）。`,
        receipts: [receipt],
      };
    }

    return makeFail("UNKNOWN_TARGET", `周围没有找到名为「${targetRaw}」的容器或物品。`);
  }

  if (call.tool === "take") {
    const targetRaw = call.target?.trim() || "";
    if (!targetRaw) return makeFail("MISSING_TARGET", "需要指明想拿起的物品名称。");
    const placeItems = snapshot.placeItems ?? [];
    const containersById = new Map((snapshot.authorizedContainers ?? []).map((c) => [c.containerId, c]));
    let pool = placeItems;
    if (call.extra?.trim()) {
      const extraNorm = normalizeToolMatchText(call.extra);
      const filtered = placeItems.filter((it) => {
        const cLabel = it.containerId ? containersById.get(it.containerId)?.label : "";
        return normalizeToolMatchText(cLabel).includes(extraNorm);
      });
      if (filtered.length > 0) pool = filtered;
    }
    const item = pickBestMatch(pool, targetRaw, (it) => [it.name, it.itemId]);
    if (!item) return makeFail("UNKNOWN_ITEM", `这里没有看到可以拿起的「${targetRaw}」。`);
    const opt = opp.allowedTransitions.find(
      (t) => t.kind === "take" && t.targetItemId === item.itemId,
    );
    if (!opt) {
      const code = kernelStore.isKillSwitchDisabled("s5_item_writes")
        ? "KILL_SWITCH_ACTIVE:s5_item_writes"
        : (snapshot.heldItems?.length ?? 0) >= 3
          ? "CARRY_CAPACITY_EXCEEDED"
          : "ACTION_FORBIDDEN_FOR_ITEM";
      return makeFail(
        code,
        code === "CARRY_CAPACITY_EXCEEDED"
          ? recordToolSetback(kernelStore, safeId, code, {
              placeId: currentPlace.placeId,
              placeName: currentPlace.name,
              itemName: item.name,
            }, nowMs)
          : `「${item.name}」现在拿不起来。`,
      );
    }
    const receipt = kernelStore.submitIntent({
      personaId: safeId,
      opportunityId: opp.opportunityId,
      actionId: opt.actionId,
      targetLocationId: opt.targetLocationId,
      targetItemId: opt.targetItemId,
      targetContainerId: opt.targetContainerId,
      expectedItemRevision: opt.itemRevision,
      expectedPlacementRevision: opt.placementRevision,
      expectedContainerRevision: opt.containerRevision,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      idempotencyKey: stepKey,
      nowMs,
    });
    return {
      stepIndex,
      tool: "take",
      target: call.target,
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: receipt.accepted,
      reasonCode: receipt.reasonCode,
      feedback: receipt.accepted
        ? receipt.event?.summary || `拿起了「${item.name}」。`
        : recordToolSetback(kernelStore, safeId, receipt.reasonCode, {
            placeId: currentPlace.placeId,
            placeName: currentPlace.name,
            itemName: item.name,
          }, nowMs),
      receipts: [receipt],
    };
  }

  if (call.tool === "place") {
    const targetRaw = call.target?.trim() || "";
    if (!targetRaw) return makeFail("MISSING_TARGET", "需要指明想放下的物品名称。");
    const heldItem = pickBestMatch(snapshot.heldItems ?? [], targetRaw, (it) => [it.name, it.itemId]);
    if (!heldItem) {
      return makeFail("ITEM_NOT_HELD", `手里并没有拿着「${targetRaw}」。`);
    }
    const placeOpts = opp.allowedTransitions.filter(
      (t) => t.kind === "place" && t.targetItemId === heldItem.itemId,
    );
    if (placeOpts.length === 0) {
      return makeFail("FORBIDDEN_OR_UNKNOWN_TRANSITION", `这里暂时没有适合放置「${heldItem.name}」的台面或容器。`);
    }
    const containersById = new Map((snapshot.authorizedContainers ?? []).map((c) => [c.containerId, c]));
    let chosenOpt = placeOpts.length === 1 ? placeOpts[0]! : null;
    if (call.extra?.trim()) {
      chosenOpt = pickBestMatch(placeOpts, call.extra, (opt) => [
        containersById.get(opt.targetContainerId || "")?.label,
        opt.targetContainerId,
        opt.label,
      ]);
    }
    if (!chosenOpt) {
      return makeFail("AMBIGUOUS_DESTINATION", `请用 extra 指明要把「${heldItem.name}」放到哪个容器或台面上。`);
    }
    const receipt = kernelStore.submitIntent({
      personaId: safeId,
      opportunityId: opp.opportunityId,
      actionId: chosenOpt.actionId,
      targetLocationId: chosenOpt.targetLocationId,
      targetItemId: chosenOpt.targetItemId,
      targetContainerId: chosenOpt.targetContainerId,
      expectedItemRevision: chosenOpt.itemRevision,
      expectedPlacementRevision: chosenOpt.placementRevision,
      expectedContainerRevision: chosenOpt.containerRevision,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      idempotencyKey: stepKey,
      nowMs,
    });
    return {
      stepIndex,
      tool: "place",
      target: call.target,
      ...(call.extra ? { extra: call.extra } : {}),
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: receipt.accepted,
      reasonCode: receipt.reasonCode,
      feedback: receipt.accepted
        ? receipt.event?.summary || `放好了「${heldItem.name}」。`
        : `放置「${heldItem.name}」失败（${receipt.reasonCode}）。`,
      receipts: [receipt],
    };
  }

  if (call.tool === "acquire") {
    const targetRaw = call.target?.trim() || "";
    if (!targetRaw) return makeFail("MISSING_TARGET", "需要指明想获取或购买的物品名称。");
    const sources = snapshot.placeSources ?? [];
    const src = pickBestMatch(sources, targetRaw, (s) => [s.itemName, s.displayName, s.sourceId]);
    if (!src) {
      return makeFail("UNKNOWN_SOURCE", `当前地点没有「${targetRaw}」可以购买或获取。`);
    }
    if (!src.isOpen) {
      const msg = recordToolSetback(kernelStore, safeId, "SOURCE_CLOSED", {
        placeId: currentPlace.placeId,
        placeName: currentPlace.name,
        itemName: src.itemName,
        sourceId: src.sourceId,
      }, nowMs);
      return makeFail("SOURCE_CLOSED", msg);
    }
    if (src.remainingStock <= 0) {
      const msg = recordToolSetback(kernelStore, safeId, "SOURCE_SOLD_OUT", {
        placeId: currentPlace.placeId,
        placeName: currentPlace.name,
        itemName: src.itemName,
        sourceId: src.sourceId,
      }, nowMs);
      return makeFail("SOURCE_SOLD_OUT", msg);
    }
    const opt = opp.allowedTransitions.find(
      (t) => t.kind === "acquire" && (t.sourceId === src.sourceId || t.actionId === `acquire:${src.sourceId}`),
    );
    if (!opt) {
      const code = (snapshot.heldItems?.length ?? 0) >= 3 ? "CARRY_CAPACITY_EXCEEDED" : "FORBIDDEN_OR_UNKNOWN_TRANSITION";
      return makeFail(
        code,
        recordToolSetback(kernelStore, safeId, code, {
          placeId: currentPlace.placeId,
          placeName: currentPlace.name,
          itemName: src.itemName,
          sourceId: src.sourceId,
        }, nowMs),
      );
    }
    const receipt = kernelStore.submitIntent({
      personaId: safeId,
      opportunityId: opp.opportunityId,
      actionId: opt.actionId,
      targetLocationId: opt.targetLocationId,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      idempotencyKey: stepKey,
      nowMs,
    });
    if (receipt.accepted) {
      try {
        kernelStore.syncDerivedGoals(safeId, undefined, nowMs);
      } catch (err) {
        warnNonFatal("tool-life:acquire-sync-goals", err);
      }
    }
    return {
      stepIndex,
      tool: "acquire",
      target: call.target,
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: receipt.accepted,
      reasonCode: receipt.reasonCode,
      feedback: receipt.accepted
        ? receipt.event?.summary || `拿到了「${src.itemName}」。`
        : recordToolSetback(kernelStore, safeId, receipt.reasonCode, {
            placeId: currentPlace.placeId,
            placeName: currentPlace.name,
            itemName: src.itemName,
            sourceId: src.sourceId,
          }, nowMs),
      receipts: [receipt],
    };
  }

  if (call.tool === "craft") {
    const targetRaw = call.target?.trim() || "";
    if (!targetRaw) return makeFail("MISSING_TARGET", "需要指明想制作的料理或饮品名称。");
    const recipe = pickBestMatch(ABUNDANCE_RECIPES, targetRaw, (r) => [
      r.outputName,
      r.displayName,
      r.shortId,
      r.recipeId,
    ]);
    if (!recipe) {
      return makeFail("UNKNOWN_RECIPE", `没有找到名为「${targetRaw}」的配方。`);
    }
    const kitchenId =
      recipe.placeId === "kitchen" ? kernelStore.resolveKitchenPlaceId(safeId) : recipe.placeId;
    if (currentPlace.placeId !== kitchenId) {
      const kitchenName = kernelStore.getPlace(kitchenId)?.name || "厨房";
      return makeFail("ACTION_FORBIDDEN_AT_LOCATION", `需要回到「${kitchenName}」才能制作「${recipe.displayName}」。`);
    }
    const recipeStatus = (snapshot.availableRecipes ?? []).find((r) => r.recipeId === recipe.recipeId);
    if (recipeStatus && !recipeStatus.craftable) {
      const msg = recordToolSetback(kernelStore, safeId, "MISSING_INGREDIENTS", {
        placeId: currentPlace.placeId,
        placeName: currentPlace.name,
        itemName: recipeStatus.missingIngredients.join("、") || recipe.ingredient.label,
        goalTitle: recipe.displayName,
        recipeId: recipe.recipeId,
      }, nowMs);
      return makeFail("MISSING_INGREDIENTS", msg);
    }
    const opt = opp.allowedTransitions.find(
      (t) =>
        t.kind === "craft" &&
        (t.actionId === `craft:${recipe.recipeId}` || t.actionId === `craft:${recipe.shortId}`),
    );
    const receipt = kernelStore.submitIntent({
      personaId: safeId,
      ...(opt ? { opportunityId: opp.opportunityId } : {}),
      actionId: opt?.actionId ?? `craft:${recipe.recipeId}`,
      targetLocationId: currentPlace.placeId,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      idempotencyKey: stepKey,
      nowMs,
    });
    if (receipt.accepted) {
      try {
        kernelStore.syncDerivedGoals(safeId, undefined, nowMs);
      } catch (err) {
        warnNonFatal("tool-life:craft-sync-goals", err);
      }
    }
    return {
      stepIndex,
      tool: "craft",
      target: call.target,
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: receipt.accepted,
      reasonCode: receipt.reasonCode,
      feedback: receipt.accepted
        ? receipt.event?.summary || `做好了「${recipe.outputName}」。`
        : recordToolSetback(kernelStore, safeId, receipt.reasonCode, {
            placeId: currentPlace.placeId,
            placeName: currentPlace.name,
            itemName: recipe.ingredient.label,
            goalTitle: recipe.displayName,
            recipeId: recipe.recipeId,
          }, nowMs),
      receipts: [receipt],
    };
  }

  if (call.tool === "use") {
    const targetRaw = call.target?.trim() || "";
    const extraRaw = call.extra?.trim() || "";
    if (!targetRaw) return makeFail("MISSING_TARGET", "需要指明要使用的物品或设施名称。");

    const visibleItems = [
      ...(snapshot.heldItems ?? []),
      ...(snapshot.wornItems ?? []),
      ...(snapshot.placeItems ?? []),
    ];
    const matchedItem = pickBestMatch(visibleItems, targetRaw, (it) => [it.name, it.itemId]);
    if (matchedItem) {
      const itemUses = opp.allowedTransitions.filter(
        (t) =>
          t.targetItemId === matchedItem.itemId &&
          (t.kind === "use" || t.kind === "wear" || t.kind === "takeoff"),
      );

      let chosenOpt: AllowedTransition | null = null;
      if (itemUses.length === 1 && !extraRaw) {
        chosenOpt = itemUses[0]!;
      } else if (itemUses.length > 0 && extraRaw) {
        const extraNorm = normalizeToolMatchText(extraRaw);
        const verbHints: Array<[RegExp, string]> = [
          [/开|点亮|打开/, "use:turn_on"],
          [/关|熄灭/, "use:turn_off"],
          [/撑开|打开伞/, "use:open_umbrella"],
          [/收起|合上/, "use:close_umbrella"],
          [/读|看书|阅读/, "use:read"],
          [/吃/, "use:eat"],
          [/喝/, "use:drink"],
          [/穿/, "wear:"],
          [/脱/, "takeoff:"],
        ];
        const hintPrefix = verbHints.find(([re]) => re.test(extraNorm))?.[1];
        if (hintPrefix) {
          chosenOpt = itemUses.find((t) => t.actionId.startsWith(hintPrefix)) ?? null;
        }
        if (!chosenOpt) {
          chosenOpt = pickBestMatch(itemUses, extraRaw, (t) => [t.label, t.actionId]);
        }
      } else if (itemUses.length > 1) {
        chosenOpt = itemUses[0]!;
      }

      if (chosenOpt) {
        const receipt = kernelStore.submitIntent({
          personaId: safeId,
          opportunityId: opp.opportunityId,
          actionId: chosenOpt.actionId,
          targetLocationId: chosenOpt.targetLocationId,
          targetItemId: chosenOpt.targetItemId,
          targetContainerId: chosenOpt.targetContainerId,
          expectedItemRevision: chosenOpt.itemRevision,
          expectedPlacementRevision: chosenOpt.placementRevision,
          expectedContainerRevision: chosenOpt.containerRevision,
          expectedFactToken: opp.factToken,
          expectedGeneration: opp.runtimeGeneration,
          idempotencyKey: stepKey,
          nowMs,
        });
        if (receipt.accepted) {
          try {
            kernelStore.syncDerivedGoals(safeId, undefined, nowMs);
          } catch (err) {
            warnNonFatal("tool-life:use-sync-goals", err);
          }
        }
        return {
          stepIndex,
          tool: "use",
          target: call.target,
          ...(extraRaw ? { extra: extraRaw } : {}),
          ...(call.thought ? { thought: call.thought } : {}),
          accepted: receipt.accepted,
          reasonCode: receipt.reasonCode,
          feedback: receipt.accepted
            ? receipt.event?.summary || `完成了「${chosenOpt.label}」。`
            : recordToolSetback(kernelStore, safeId, receipt.reasonCode, {
                placeId: currentPlace.placeId,
                placeName: currentPlace.name,
                itemName: matchedItem.name,
              }, nowMs),
          receipts: [receipt],
        };
      }

      if (
        matchedItem.allowedUses.includes("use:read") &&
        (!extraRaw || /读|看/.test(extraRaw))
      ) {
        if (snapshot.readingContext && !snapshot.readingContext.lit) {
          const msg = recordToolSetback(kernelStore, safeId, "INSUFFICIENT_LIGHT", {
            placeId: currentPlace.placeId,
            placeName: currentPlace.name,
            itemName: matchedItem.name,
          }, nowMs);
          return makeFail("INSUFFICIENT_LIGHT", msg);
        }
        if (!snapshot.readingContext) {
          return makeFail(
            "ACTION_FORBIDDEN_AT_LOCATION",
            `「${currentPlace.name}」现在不太方便安静看书，回住处或去书店试试吧。`,
          );
        }
      }

      return makeFail("ACTION_FORBIDDEN_FOR_ITEM", `现在还不能这样使用「${matchedItem.name}」。`);
    }

    const matchedObj = pickBestMatch(
      snapshot.objects.filter((o) => !o.projectionOnly),
      targetRaw,
      (o) => [o.name, o.objectId],
    );
    if (matchedObj) {
      const opt = opp.allowedTransitions.find(
        (t) => t.kind === "interact" && t.targetObjectId === matchedObj.objectId,
      );
      if (opt) {
        const receipt = kernelStore.submitIntent({
          personaId: safeId,
          opportunityId: opp.opportunityId,
          actionId: opt.actionId,
          targetLocationId: opt.targetLocationId,
          targetObjectId: opt.targetObjectId,
          expectedFactToken: opp.factToken,
          expectedGeneration: opp.runtimeGeneration,
          idempotencyKey: stepKey,
          nowMs,
          ...(call.text ? { note: call.text } : {}),
        });
        return {
          stepIndex,
          tool: "use",
          target: call.target,
          ...(call.thought ? { thought: call.thought } : {}),
          accepted: receipt.accepted,
          reasonCode: receipt.reasonCode,
          feedback: receipt.accepted
            ? receipt.event?.summary || `使用了「${matchedObj.name}」。`
            : `没能使用「${matchedObj.name}」（${receipt.reasonCode}）。`,
          receipts: [receipt],
        };
      }
    }

    const actOpt = pickBestMatch(
      opp.allowedTransitions.filter((t) => t.kind === "activity"),
      targetRaw,
      (t) => [t.label, t.actionId],
    );
    if (actOpt) {
      const receipt = kernelStore.submitIntent({
        personaId: safeId,
        opportunityId: opp.opportunityId,
        actionId: actOpt.actionId,
        targetLocationId: actOpt.targetLocationId,
        expectedFactToken: opp.factToken,
        expectedGeneration: opp.runtimeGeneration,
        idempotencyKey: stepKey,
        nowMs,
        ...(call.text ? { note: call.text } : {}),
      });
      return {
        stepIndex,
        tool: "use",
        target: call.target,
        ...(call.thought ? { thought: call.thought } : {}),
        accepted: receipt.accepted,
        reasonCode: receipt.reasonCode,
        feedback: receipt.accepted
          ? receipt.event?.summary || `完成了「${actOpt.label}」。`
          : `未能执行「${actOpt.label}」（${receipt.reasonCode}）。`,
        receipts: [receipt],
      };
    }

    return makeFail("UNKNOWN_ITEM", `眼前没有找到名为「${targetRaw}」的物品或设施。`);
  }

  if (call.tool === "say") {
    const speakText = (call.text || "").trim();
    if (!speakText) return makeFail("EMPTY_TEXT", "需要填好想说的话（text）。");
    let targetPersonaId: string | undefined;
    if (call.target?.trim()) {
      const knownPeers = snapshot.socialContext?.knownPeers ?? [];
      const matchedPeer = pickBestMatch(knownPeers, call.target, (p) => [
        p.personaId,
        peerNames.get(p.personaId),
      ]);
      if (!matchedPeer) {
        return makeFail("UNKNOWN_TARGET", `没有找到名为「${call.target}」的同伴。`);
      }
      targetPersonaId = matchedPeer.personaId;
    }
    const res = kernelStore.speakInWorld({
      personaId: safeId,
      text: speakText,
      ...(targetPersonaId ? { targetPersonaId } : {}),
      expectedFactToken: opp.factToken,
      nowMs,
    });
    return {
      stepIndex,
      tool: "say",
      ...(call.target ? { target: call.target } : {}),
      text: speakText,
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: res.accepted,
      reasonCode: res.reasonCode,
      feedback: res.accepted
        ? res.event?.summary || `在「${currentPlace.name}」说了：「${speakText}」。`
        : res.reasonCode === "FORBIDDEN_PRIVATE_PLACE"
          ? `这里不是公共场所，需要走到公共广场或街区才能开口搭话。`
          : res.reasonCode === "TARGET_NOT_AT_LOCATION"
            ? `对方现在不在这里，没法当面说话。`
            : `没能开口说话（${res.reasonCode}）。`,
      ...(res.event ? { socialEvent: res.event } : {}),
    };
  }

  if (call.tool === "invite") {
    const targetRaw = call.target?.trim() || "";
    if (!targetRaw) return makeFail("INVALID_TARGET", "需要指明想邀请的同伴。");
    const knownPeers = snapshot.socialContext?.knownPeers ?? [];
    const matchedPeer = pickBestMatch(knownPeers, targetRaw, (p) => [
      p.personaId,
      peerNames.get(p.personaId),
    ]);
    if (!matchedPeer) {
      return makeFail("UNKNOWN_TARGET", `没有找到名为「${targetRaw}」的同伴。`);
    }

    const extraRaw = call.extra?.trim() || "";
    const msgText = (call.text || extraRaw || "要不要待会儿一起去走走？").trim();
    const publicSocialPlaces = kernelStore
      .listPlaces({ personaId: safeId })
      .filter((p) => !p.isPrivate && p.scope !== "residence" && !p.placeId.startsWith("residence-"));
    let matchedPlace = extraRaw
      ? pickBestMatch(publicSocialPlaces, extraRaw, (p) => [p.name, p.placeId])
      : null;
    if (!matchedPlace && msgText) {
      matchedPlace = pickBestMatch(
        publicSocialPlaces,
        msgText,
        (p) => [p.name, p.placeId],
      );
    }
    const activityKind =
      extraRaw &&
      (!matchedPlace ||
        (normalizeToolMatchText(extraRaw) !== normalizeToolMatchText(matchedPlace.name) &&
          normalizeToolMatchText(extraRaw) !== normalizeToolMatchText(matchedPlace.placeId)))
        ? extraRaw
        : "结伴小聚";

    const res = kernelStore.sendSocialInvitation({
      fromPersonaId: safeId,
      toPersonaId: matchedPeer.personaId,
      activityKind,
      ...(matchedPlace ? { placeId: matchedPlace.placeId } : {}),
      message: msgText,
      expectedFactToken: opp.factToken,
      nowMs,
    });
    const peerLabel = peerNames.get(matchedPeer.personaId) || matchedPeer.personaId;
    const placeLabel = res.invitation
      ? kernelStore.getPlace(res.invitation.placeId)?.name || res.invitation.placeId
      : matchedPlace?.name || "公共地点";
    return {
      stepIndex,
      tool: "invite",
      target: call.target,
      ...(extraRaw ? { extra: extraRaw } : {}),
      text: msgText,
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: res.accepted,
      reasonCode: res.reasonCode,
      feedback: res.accepted
        ? `向 ${peerLabel} 发出了去「${placeLabel}」的邀约。`
        : `邀约未能发出（${res.reasonCode}）。`,
      ...(res.event ? { socialEvent: res.event } : {}),
      ...(res.invitation ? { invitation: res.invitation } : {}),
    };
  }

  if (call.tool === "accept" || call.tool === "decline" || call.tool === "reschedule") {
    const incoming = (snapshot.socialContext?.pendingInvitations ?? []).filter(
      (inv) => inv.toPersonaId === safeId && inv.status === "pending",
    );
    const targetRaw = call.target?.trim() || "";
    const matchedInv = targetRaw
      ? pickBestMatch(incoming, targetRaw, (inv) => [
          inv.invitationId,
          inv.fromPersonaId,
          peerNames.get(inv.fromPersonaId),
        ])
      : incoming.length === 1
        ? incoming[0]!
        : null;
    if (!matchedInv) {
      return makeFail("INVITATION_NOT_FOUND", "当前没有找到匹配的待处理社交邀约。");
    }

    let newPlaceId: string | undefined;
    if (call.tool === "reschedule" && call.extra?.trim()) {
      const publicSocialPlaces = kernelStore
        .listPlaces({ personaId: safeId })
        .filter((p) => !p.isPrivate && p.scope !== "residence" && !p.placeId.startsWith("residence-"));
      const matchedPlace = pickBestMatch(publicSocialPlaces, call.extra, (p) => [p.name, p.placeId]);
      if (!matchedPlace) {
        return makeFail("UNKNOWN_PLACE", `没有找到想改约去的地点「${call.extra}」。`);
      }
      newPlaceId = matchedPlace.placeId;
    }

    const res = kernelStore.respondSocialInvitation({
      personaId: safeId,
      invitationId: matchedInv.invitationId,
      expectedVersion: matchedInv.version,
      decision: call.tool,
      ...(call.text ? { message: call.text } : {}),
      ...(newPlaceId ? { newPlaceId } : {}),
      nowMs,
    });
    const inviterLabel = peerNames.get(matchedInv.fromPersonaId) || matchedInv.fromPersonaId;
    const destName = kernelStore.getPlace(res.invitation?.placeId || matchedInv.placeId)?.name || "约定地点";
    const actionZh =
      call.tool === "accept"
        ? `接受了 ${inviterLabel} 去「${destName}」的邀约`
        : call.tool === "decline"
          ? `礼貌婉拒了 ${inviterLabel} 去「${destName}」的邀约`
          : `向 ${inviterLabel} 提议改约到「${destName}」`;
    return {
      stepIndex,
      tool: call.tool,
      ...(call.target ? { target: call.target } : {}),
      ...(call.extra ? { extra: call.extra } : {}),
      ...(call.text ? { text: call.text } : {}),
      ...(call.thought ? { thought: call.thought } : {}),
      accepted: res.accepted,
      reasonCode: res.reasonCode,
      feedback: res.accepted ? `${actionZh}。` : `处理邀约失败（${res.reasonCode}）。`,
      ...(res.event ? { socialEvent: res.event } : {}),
      ...(res.invitation ? { invitation: res.invitation } : {}),
    };
  }

  return makeFail("UNSUPPORTED_TOOL", `暂不支持的工具：${String(call.tool)}`);
}

/**
 * Rich Local Environment Context + Parameterized Tool-Use Autonomous Life Engine.
 * Supports `explicitToolCalls` (offline deterministic testing) and live model calls gated
 * step-by-step through `prepareActorText` + `invokeActorSessionText` + `ExecutionGuard` + `EmaBudgetLedger`.
 */
export async function runToolAutonomousLifeCycle(
  personaId: string,
  options: RunToolAutonomousLifeCycleOptions = {},
): Promise<RunToolAutonomousLifeCycleResult> {
  const safeId = assertSafeId(personaId, "personaId");
  const { effectiveCfg, personasDir } = resolveEffectiveConfig(options);
  const kernelStore = getOrCreateKernelStore(effectiveCfg);
  const presence = kernelStore.ensurePresence(safeId);
  const disabledMarker = path.join(getAgentStateDir(safeId, effectiveCfg), ".ema_disabled");
  if (!presence.enabled || fs.existsSync(disabledMarker)) {
    throw new Error(
      `ACTOR_DISABLED_FAIL_CLOSED: 角色 "${safeId}" 当前处于禁用状态，拒绝执行自主生活循环。`,
    );
  }
  if (kernelStore.isKillSwitchDisabled("autonomous_cycle")) {
    throw new Error("KILL_SWITCH_ACTIVE:autonomous_cycle");
  }

  const nowMs = options.nowMs ?? Date.now();
  const cycleId =
    options.cycleKey?.trim() || `tool_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
  const baseNaturalKey = `tool-life:${safeId}:${cycleId}`;

  if (presence.posture === "sleeping") {
    return {
      ok: false,
      personaId: safeId,
      cycleId,
      choicesApplied: 0,
      authorityDelta: 0,
      usedRecall: false,
      reasonCode: "ACTOR_SLEEPING_LOCKED",
      steps: [],
      receipts: [],
      snapshot: kernelStore.getSnapshot(safeId, { nowMs }),
    };
  }

  const peerNames = buildPeerNameMap(personasDir);
  const steps: ToolAutonomousLifeStepResult[] = [];
  const receipts: CommitReceipt[] = [];
  const recentFeedback: RichToolStepFeedback[] = [...(options.recentFeedback ?? [])];
  let usedRecall = false;
  let recallQuery: string | undefined;
  let recalledMemory: string | undefined;
  let choicesApplied = 0;
  let authorityDelta = 0;
  let finalOk = true;
  let finalReasonCode: string | undefined;

  if (options.explicitToolCalls !== undefined) {
    const lease = kernelStore.tryAcquireExecution(baseNaturalKey, 1, 120_000, Date.now());
    if (!lease.admitted || !lease.tokenId) {
      throw new Error(`EXECUTION_GUARD_BLOCKED: ${lease.reasonCode}`);
    }
    const tokenId = lease.tokenId;
    try {
      const taskBudget = kernelStore.tryConsumeTaskBudget({
        naturalKey: baseNaturalKey,
        taskType: "autonomous_life",
        personaId: safeId,
        delta: { contextItems: 1 },
      });
      if (!taskBudget.allowed) {
        kernelStore.settleExecution(tokenId, "completed", Date.now());
        return {
          ok: false,
          personaId: safeId,
          cycleId,
          choicesApplied: 0,
          authorityDelta: 0,
          usedRecall: false,
          reasonCode: taskBudget.reasonCode,
          steps: [],
          receipts: [],
          snapshot: kernelStore.getSnapshot(safeId, { nowMs }),
        };
      }

      for (let i = 0; i < options.explicitToolCalls.length; i++) {
        const call = options.explicitToolCalls[i]!;
        if (call.tool === "recall") {
          if (i !== 0 || usedRecall) {
            finalOk = false;
            finalReasonCode = "RECALL_LIMIT_EXCEEDED";
            steps.push({
              stepIndex: i,
              tool: "recall",
              ...(call.target ? { target: call.target } : {}),
              ...(call.thought ? { thought: call.thought } : {}),
              accepted: false,
              reasonCode: "RECALL_LIMIT_EXCEEDED",
              feedback: "单轮最多只能在第一步按需检索一次个人记忆。",
              usedModel: false,
            });
            break;
          }
          usedRecall = true;
          recallQuery = call.target || "";
          recalledMemory = safeRecallPersonaMemory(
            kernelStore,
            effectiveCfg,
            safeId,
            personasDir,
            recallQuery,
          );
          const stepRes: ToolAutonomousLifeStepResult = {
            stepIndex: i,
            tool: "recall",
            ...(call.target ? { target: call.target } : {}),
            ...(call.thought ? { thought: call.thought } : {}),
            accepted: true,
            reasonCode: "RECALL_COMPLETED",
            feedback: recalledMemory,
            usedModel: false,
          };
          steps.push(stepRes);
          recentFeedback.push(stepRes);
          continue;
        }

        const stepOutcome = executeSingleWorldToolStep({
          kernelStore,
          safeId,
          personasDir,
          naturalKey: baseNaturalKey,
          stepIndex: i,
          call,
          nowMs,
          peerNames,
        });
        const stepRes: ToolAutonomousLifeStepResult = { ...stepOutcome, usedModel: false };
        steps.push(stepRes);
        recentFeedback.push(stepRes);
        if (stepRes.receipts) {
          receipts.push(...stepRes.receipts);
          authorityDelta += stepRes.receipts.reduce((acc, r) => acc + r.authorityDelta, 0);
        }
        if (stepRes.accepted) {
          choicesApplied += 1;
        } else {
          finalOk = false;
          finalReasonCode = stepRes.reasonCode;
          break;
        }
      }

      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        ok: finalOk,
        personaId: safeId,
        cycleId,
        choicesApplied,
        authorityDelta,
        usedRecall,
        ...(recallQuery !== undefined ? { recallQuery } : {}),
        ...(recalledMemory !== undefined ? { recalledMemory } : {}),
        ...(finalReasonCode ? { reasonCode: finalReasonCode } : {}),
        steps,
        receipts,
        snapshot: kernelStore.getSnapshot(safeId, { nowMs }),
      };
    } catch (err) {
      kernelStore.settleExecution(tokenId, "delivery_unknown", Date.now());
      throw err;
    }
  }

  // Model-driven path: max 1 recall (step 0) + 1 world action (step 0 or step 1).
  // Every model step individually acquires ExecutionGuard, consumes TaskBudget, prepares text route,
  // and passes through invokeActorSessionText + EmaBudgetLedger.
  const persona = getPersona(safeId, personasDir, effectiveCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, effectiveCfg);
  const { minuteOfDay, localTimeText } = getLocalTimeParts(nowMs, sleepPolicy.timeZone);
  const inQuietNow = isMinuteInQuietHours(
    minuteOfDay,
    sleepPolicy.quietHoursStartMinute,
    sleepPolicy.quietHoursEndMinute,
  );
  const personaDir = path.join(personasDir, safeId);

  for (let stepIdx = 0; stepIdx < 2; stepIdx++) {
    const stepNaturalKey = `${baseNaturalKey}:step:${stepIdx}`;
    const stepSnap = kernelStore.getSnapshot(safeId, { nowMs });
    if (!stepSnap.presence.enabled || stepSnap.presence.posture === "sleeping") {
      finalOk = false;
      finalReasonCode =
        stepSnap.presence.posture === "sleeping"
          ? "ACTOR_SLEEPING_LOCKED"
          : "ACTOR_DISABLED_FAIL_CLOSED";
      break;
    }

    const stepLease = kernelStore.tryAcquireExecution(stepNaturalKey, 1, 120_000, Date.now());
    if (!stepLease.admitted || !stepLease.tokenId) {
      throw new Error(`EXECUTION_GUARD_BLOCKED: ${stepLease.reasonCode}`);
    }
    const tokenId = stepLease.tokenId;

    try {
      const prepared = await prepareActorText(safeId, personasDir, options);
      const taskBudget = kernelStore.tryConsumeTaskBudget({
        naturalKey: stepNaturalKey,
        taskType: "autonomous_life",
        personaId: safeId,
        delta: { ...AUTONOMOUS_TEXT_DELTA, contextItems: 1 },
      });
      if (!taskBudget.allowed) {
        kernelStore.settleExecution(tokenId, "completed", Date.now());
        return {
          ok: false,
          personaId: safeId,
          cycleId,
          choicesApplied,
          authorityDelta,
          usedRecall,
          ...(recallQuery !== undefined ? { recallQuery } : {}),
          ...(recalledMemory !== undefined ? { recalledMemory } : {}),
          reasonCode: taskBudget.reasonCode,
          steps,
          receipts,
          snapshot: kernelStore.getSnapshot(safeId, { nowMs }),
        };
      }

      const reading = readingView(kernelStore, stepSnap, personasDir, stepNaturalKey);
      const prompt = buildRichToolEnvironmentPrompt({
        charName,
        personaId: safeId,
        snapshot: stepSnap,
        personaDir,
        personasDir,
        nowMs,
        timeZone: sleepPolicy.timeZone,
        inQuietHours: inQuietNow,
        localTimeText,
        recentSteps: recentFeedback,
        recalledMemory,
        allowRecall: stepIdx === 0 && !usedRecall,
        readingLines: reading.lines,
        readingChoices: reading.choices.map((c) => c.label),
        peerNamesById: peerNames,
      });

      const llmRes = await invokeActorSessionText({
        safeId,
        charName,
        personasDir,
        effectiveCfg,
        runtime: options.runtime,
        projectId: options.projectId,
        prepared,
        fence: {
          actor: stepSnap.presence,
          naturalKey: stepNaturalKey,
          tokenId,
          attemptNumber: stepLease.attemptNumber,
          budget: taskBudget,
          switches: [],
        },
        prompt,
        sessionTitle: `${charName} · 自主生活决策${stepIdx > 0 ? " (回忆后)" : ""}`,
        naturalKey: stepNaturalKey,
        budgetSummary: `自主生活 Tool-Use 决策 (${cycleId}#${stepIdx})`,
      });

      const parsed = parseModelToolCall(llmRes.text);
      if (!parsed) {
        kernelStore.settleExecution(tokenId, "completed", Date.now());
        finalOk = false;
        finalReasonCode = "invalid_model_tool_call";
        break;
      }

      if (parsed.tool === "recall") {
        if (stepIdx !== 0 || usedRecall) {
          kernelStore.settleExecution(tokenId, "completed", Date.now());
          finalOk = false;
          finalReasonCode = "RECALL_LIMIT_EXCEEDED";
          steps.push({
            stepIndex: stepIdx,
            tool: "recall",
            ...(parsed.target ? { target: parsed.target } : {}),
            ...(parsed.thought ? { thought: parsed.thought } : {}),
            accepted: false,
            reasonCode: "RECALL_LIMIT_EXCEEDED",
            feedback: "本轮已完成过一次回忆，不能再次调用 recall。",
            usedModel: true,
          });
          break;
        }
        usedRecall = true;
        recallQuery = parsed.target || "";
        recalledMemory = safeRecallPersonaMemory(
          kernelStore,
          effectiveCfg,
          safeId,
          personasDir,
          recallQuery,
        );
        const stepRes: ToolAutonomousLifeStepResult = {
          stepIndex: stepIdx,
          tool: "recall",
          ...(parsed.target ? { target: parsed.target } : {}),
          ...(parsed.thought ? { thought: parsed.thought } : {}),
          accepted: true,
          reasonCode: "RECALL_COMPLETED",
          feedback: recalledMemory,
          usedModel: true,
        };
        steps.push(stepRes);
        recentFeedback.push(stepRes);
        kernelStore.settleExecution(tokenId, "completed", Date.now());
        continue;
      }

      // Re-verify presence/factToken freshness after async model call
      const freshSnap = kernelStore.getSnapshot(safeId, { nowMs });
      if (
        !freshSnap.presence.enabled ||
        freshSnap.presence.posture === "sleeping" ||
        freshSnap.presence.factToken !== stepSnap.presence.factToken ||
        freshSnap.presence.runtimeGeneration !== stepSnap.presence.runtimeGeneration ||
        freshSnap.presence.authorityEpoch !== stepSnap.presence.authorityEpoch ||
        kernelStore.isKillSwitchDisabled("autonomous_cycle")
      ) {
        kernelStore.settleExecution(tokenId, "completed", Date.now());
        finalOk = false;
        finalReasonCode = "STALE_FACT_TOKEN";
        break;
      }

      const stepOutcome = executeSingleWorldToolStep({
        kernelStore,
        safeId,
        personasDir,
        naturalKey: baseNaturalKey,
        stepIndex: stepIdx,
        call: parsed,
        nowMs,
        peerNames,
      });
      const stepRes: ToolAutonomousLifeStepResult = { ...stepOutcome, usedModel: true };
      steps.push(stepRes);
      recentFeedback.push(stepRes);
      if (stepRes.receipts) {
        receipts.push(...stepRes.receipts);
        authorityDelta += stepRes.receipts.reduce((acc, r) => acc + r.authorityDelta, 0);
      }
      if (stepRes.accepted) {
        choicesApplied += 1;
      } else {
        finalOk = false;
        finalReasonCode = stepRes.reasonCode;
      }
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      break;
    } catch (err) {
      kernelStore.settleExecution(tokenId, "delivery_unknown", Date.now());
      throw err;
    }
  }

  return {
    ok: finalOk,
    personaId: safeId,
    cycleId,
    choicesApplied,
    authorityDelta,
    usedRecall,
    ...(recallQuery !== undefined ? { recallQuery } : {}),
    ...(recalledMemory !== undefined ? { recalledMemory } : {}),
    ...(finalReasonCode ? { reasonCode: finalReasonCode } : {}),
    steps,
    receipts,
    snapshot: kernelStore.getSnapshot(safeId, { nowMs }),
  };
}


// ============================================================================
// Three-Tier Low-Cost Event-Driven Living Engine
// ============================================================================

const HABIT_STEP_COOLDOWN_MS = 15 * 60_000;
const CHAT_INTENT_COOLDOWN_MS = 2 * 60_000;
const SOCIAL_INVITE_COOLDOWN_MS = 10 * 60_000;
const SOCIAL_ENCOUNTER_COOLDOWN_MS = 30 * 60_000;
const SETBACK_REPLAN_COOLDOWN_MS = 15 * 60_000;

export interface ZeroCostHabitStepResult {
  acted: boolean;
  reason: string;
  actionId?: string;
  enteredSleep?: boolean;
  receipt?: CommitReceipt;
  needReplanReason?: string;
  snapshot: KernelSnapshot;
}

export type UnifiedLifeEventKind =
  | "chat_intent"
  | "social_encounter_or_invite"
  | "world_event"
  | "setback_or_need";

export interface UnifiedEventDrivenLifeTickOptions {
  globalCfg?: EmaGlobalConfig;
  personasDir?: string;
  runtime?: UseEmaRuntimeOptions;
  host?: WorkbenchHost;
  worldHub?: SharedWorldHub;
  projectId?: string;
  nowMs?: number;
  ignoreQuietHours?: boolean;
  enforceQuietHoursGate?: boolean;
  allowAutonomousSleepWake?: boolean;
  coordinator?: EmaMicroDreamCoordinator | null;
  hasAvailableModel?: boolean;
}

export interface UnifiedEventDrivenLifeTickResult {
  ok: boolean;
  personaId: string;
  modelCalls: number;
  tier: "gate" | "tier1_plan" | "tier2_scheduled" | "tier2_habit" | "tier3_tool" | "idle";
  reason: string;
  triggeredEvent?: UnifiedLifeEventKind;
  planResult?: Awaited<ReturnType<typeof generateDailyWorldPlan>>;
  scheduledResult?: ReturnType<typeof executeScheduledDailyStepOrLifeStep>;
  habitResult?: ZeroCostHabitStepResult;
  toolResult?: RunToolAutonomousLifeCycleResult;
  snapshot: KernelSnapshot;
}

function isSetbackFailureReason(reasonCode: string): boolean {
  return (
    reasonCode === "hungry_no_food" ||
    reasonCode === "INSUFFICIENT_LIGHT" ||
    reasonCode === "UNREACHABLE_PLACE" ||
    reasonCode === "BLOCKED" ||
    reasonCode === "EXECUTION_REJECTED" ||
    reasonCode === "MISSING_INGREDIENTS" ||
    reasonCode === "SOURCE_CLOSED" ||
    reasonCode === "SOURCE_SOLD_OUT" ||
    reasonCode === "CARRY_CAPACITY_EXCEEDED" ||
    reasonCode.includes("REJECTED") ||
    reasonCode.includes("BLOCKED")
  );
}

/**
 * Layer 2: 0-LLM deterministic habit & needs progression.
 * Respects a 15-minute cooldown (habit_last_at:<personaId>) and avoids consecutive repeats.
 */
export function runZeroCostHabitStep(
  store: ReturnType<typeof getOrCreateKernelStore>,
  personaId: string,
  nowMs: number = Date.now(),
): ZeroCostHabitStepResult {
  const safeId = assertSafeId(personaId, "personaId");
  const presence = store.ensurePresence(safeId);
  if (!presence.enabled) {
    return {
      acted: false,
      reason: "ACTOR_DISABLED_FAIL_CLOSED",
      snapshot: store.getSnapshot(safeId, { nowMs }),
    };
  }
  if (presence.posture === "sleeping") {
    return {
      acted: false,
      reason: "ACTOR_SLEEPING_LOCKED",
      snapshot: store.getSnapshot(safeId, { nowMs }),
    };
  }
  if (store.isKillSwitchDisabled("autonomous_cycle")) {
    return {
      acted: false,
      reason: "KILL_SWITCH_ACTIVE:autonomous_cycle",
      snapshot: store.getSnapshot(safeId, { nowMs }),
    };
  }

  const lastHabitAt = Number(store.getMeta(`habit_last_at:${safeId}`) || "0");
  if (
    Number.isFinite(lastHabitAt) &&
    lastHabitAt > 0 &&
    nowMs >= lastHabitAt &&
    nowMs - lastHabitAt < HABIT_STEP_COOLDOWN_MS
  ) {
    return {
      acted: false,
      reason: "HABIT_COOLDOWN_ACTIVE",
      snapshot: store.getSnapshot(safeId, { nowMs }),
    };
  }

  const snap = store.getSnapshot(safeId, { nowMs });
  const opp = snap.opportunity;
  const hunger = snap.needs?.hunger ?? 20;
  const fatigue = snap.needs?.fatigue ?? 20;
  const mood = snap.needs?.mood ?? 75;
  const s5Writable =
    !store.isKillSwitchDisabled("s5_reality_projection") &&
    !store.isKillSwitchDisabled("s5_item_writes");

  let habitTimeZone = DEFAULT_QUIET_POLICY.timeZone;
  try {
    const rawSleepMeta = store.getMeta(`sleep_schedule:${safeId}`);
    if (rawSleepMeta) {
      const parsedSleepMeta = JSON.parse(rawSleepMeta) as { timeZone?: unknown };
      if (typeof parsedSleepMeta.timeZone === "string" && parsedSleepMeta.timeZone.trim()) {
        habitTimeZone = parsedSleepMeta.timeZone.trim();
      }
    }
  } catch {
    // ignore
  }
  const { minuteOfDay: habitMinuteOfDay } = getLocalTimeParts(nowMs, habitTimeZone);

  const commitTransition = (
    opt: Pick<
      AllowedTransition,
      | "actionId"
      | "targetLocationId"
      | "targetObjectId"
      | "targetItemId"
      | "targetContainerId"
      | "itemRevision"
      | "placementRevision"
      | "containerRevision"
    >,
    reason: string,
    extra?: { note?: string; enteredSleep?: boolean },
  ): ZeroCostHabitStepResult => {
    const receipt = store.submitIntent({
      personaId: safeId,
      opportunityId: opp.opportunityId,
      actionId: opt.actionId,
      targetLocationId: opt.targetLocationId,
      targetObjectId: opt.targetObjectId,
      targetItemId: opt.targetItemId,
      targetContainerId: opt.targetContainerId,
      expectedItemRevision: opt.itemRevision,
      expectedPlacementRevision: opt.placementRevision,
      expectedContainerRevision: opt.containerRevision,
      expectedFactToken: opp.factToken,
      expectedGeneration: opp.runtimeGeneration,
      idempotencyKey: `habit:${safeId}:${nowMs}:${crypto.randomBytes(2).toString("hex")}`,
      ...(extra?.note ? { note: extra.note } : {}),
      nowMs,
    });
    if (receipt.accepted) {
      store.setMeta(`habit_last_at:${safeId}`, String(nowMs));
      store.setMeta(`habit_last_action:${safeId}`, opt.actionId);
      return {
        acted: true,
        reason,
        actionId: opt.actionId,
        ...(extra?.enteredSleep ? { enteredSleep: true } : {}),
        receipt,
        snapshot: store.getSnapshot(safeId, { nowMs }),
      };
    }
    return {
      acted: false,
      reason: receipt.reasonCode,
      actionId: opt.actionId,
      receipt,
      ...(isSetbackFailureReason(receipt.reasonCode)
        ? { needReplanReason: receipt.reasonCode }
        : {}),
      snapshot: store.getSnapshot(safeId, { nowMs }),
    };
  };

  // 1. Hunger priority (>= 60): eat/drink locally, walk 1 hop toward accessible food, or escalate if >= 65 with no food
  if (hunger >= 60) {
    if (s5Writable) {
      const eatOpt = opp.allowedTransitions.find((t) => t.actionId.startsWith("use:eat:"));
      const drinkOpt = opp.allowedTransitions.find((t) => t.actionId.startsWith("use:drink:"));
      const consumeOpt = eatOpt ?? drinkOpt;
      if (consumeOpt) {
        return commitTransition(consumeOpt, eatOpt ? "habit_eat_food" : "habit_drink");
      }

      const accessibleFood = store
        .listAuthorizedItems(safeId, { includeUnobservedContainers: true })
        .filter(
          (it) =>
            it.quantity > 0 &&
            (it.allowedUses.includes("use:eat") || it.allowedUses.includes("use:drink")),
        )
        .sort((a, b) => {
          const aEat = a.allowedUses.includes("use:eat") ? 0 : 1;
          const bEat = b.allowedUses.includes("use:eat") ? 0 : 1;
          return aEat - bEat;
        });

      for (const foodItem of accessibleFood) {
        if (
          foodItem.placeId === snap.presence.currentLocationId &&
          foodItem.containerId
        ) {
          const observeOpt = opp.allowedTransitions.find(
            (t) => t.kind === "observe" && t.targetContainerId === foodItem.containerId,
          );
          if (observeOpt) {
            return commitTransition(observeOpt, "habit_observe_food_container");
          }
        }
        if (foodItem.placeId && foodItem.placeId !== snap.presence.currentLocationId) {
          const hops = findShortestPublicPath(
            snap.places,
            snap.presence.currentLocationId,
            foodItem.placeId,
          );
          if (hops.length > 0) {
            const nextHop = hops[0]!;
            const moveOpt = opp.allowedTransitions.find(
              (t) => t.kind === "move" && t.targetLocationId === nextHop,
            ) ?? { actionId: `move:${nextHop}`, targetLocationId: nextHop };
            return commitTransition(moveOpt, "habit_move_to_food");
          }
        }
      }
    }

    if (hunger >= 65) {
      return {
        acted: false,
        reason: "hungry_no_food",
        needReplanReason: "hungry_no_food",
        snapshot: snap,
      };
    }
  }

  // 1b. Autonomous Sleep Rhythm: early sleep on extreme fatigue / night drowsiness, or stay up when excited
  const hasPendingChatIntent = Boolean((store.getMeta(`pending_chat_intent:${safeId}`) || "").trim());
  const isNightSleepWindow = habitMinuteOfDay >= 22 * 60 + 30 || habitMinuteOfDay < 5 * 60;
  const isDeepNightWindow = habitMinuteOfDay >= 1 * 60 + 30 && habitMinuteOfDay < 5 * 60;
  const isExcitedStayUpWindow = habitMinuteOfDay >= 21 * 60 || habitMinuteOfDay < 2 * 60;
  const isExcitedStayingUp = (mood >= 85 || hasPendingChatIntent) && fatigue < 90 && isExcitedStayUpWindow;
  const extremeFatigue = fatigue >= 90 || (fatigue >= 88 && !isExcitedStayingUp);
  const nightDrowsy =
    !isExcitedStayingUp &&
    ((isNightSleepWindow && fatigue >= 70 && mood < 85) ||
      (isDeepNightWindow && fatigue >= 60));
  if (extremeFatigue || nightDrowsy) {
    const sleepLocId = store.resolveSleepLocationId(safeId);
    if (snap.presence.currentLocationId === sleepLocId) {
      const sleepOpt = opp.allowedTransitions.find((t) => t.actionId === "action:sleep") ?? {
        actionId: "action:sleep",
      };
      const sleepNote =
        fatigue >= 88
          ? "今天累坏了，早点回屋躺下睡一觉"
          : isDeepNightWindow
            ? "夜已经很深了，困意袭来，安心上床睡觉"
            : "夜深有些困了，回屋上床休息";
      return commitTransition(sleepOpt, "habit_autonomous_sleep", {
        note: sleepNote,
        enteredSleep: true,
      });
    }
    const hops = findShortestPublicPath(snap.places, snap.presence.currentLocationId, sleepLocId);
    if (hops.length > 0) {
      const nextHop = hops[0]!;
      const moveOpt = opp.allowedTransitions.find(
        (t) => t.kind === "move" && t.targetLocationId === nextHop,
      ) ?? { actionId: `move:${nextHop}`, targetLocationId: nextHop };
      return commitTransition(moveOpt, "habit_head_home_for_sleep", {
        note: fatigue >= 88 ? "太困太累了，先回家准备睡觉" : "夜深有点困了，动身回家睡觉",
      });
    }
  }

  // 2. Fatigue priority (>= 75): rest on home sofa/bed, head home 1 hop, or rest in place
  if (fatigue >= 75) {
    const restFurniture = opp.allowedTransitions.find(
      (t) => t.actionId.startsWith("use:lie_down:") || t.actionId.startsWith("use:sit:"),
    );
    if (restFurniture) {
      return commitTransition(restFurniture, "habit_rest_furniture");
    }

    const ownResidence =
      snap.places.find((pl) => pl.scope === "residence" && pl.ownerPersonaId === safeId) ??
      snap.places.find((pl) => pl.placeId === "home-living-room");
    if (ownResidence && snap.presence.currentLocationId !== ownResidence.placeId) {
      const hops = findShortestPublicPath(
        snap.places,
        snap.presence.currentLocationId,
        ownResidence.placeId,
      );
      if (hops.length > 0) {
        const nextHop = hops[0]!;
        const moveOpt = opp.allowedTransitions.find(
          (t) => t.kind === "move" && t.targetLocationId === nextHop,
        ) ?? { actionId: `move:${nextHop}`, targetLocationId: nextHop };
        return commitTransition(moveOpt, "habit_move_home_rest");
      }
    }

    const restOpt = opp.allowedTransitions.find((t) => t.actionId === "action:rest") ?? {
      actionId: "action:rest",
    };
    return commitTransition(restOpt, "habit_rest");
  }

  // 3. Idle deterministic rotation (0 LLM): reading, strolling public spots, light indoor habits
  const lastActionId = store.getMeta(`habit_last_action:${safeId}`) || "";
  const isRainy = Boolean(snap.worldWeather?.isRainy);
  const hasSocialBonds = (snap.socialContext?.bonds?.length ?? 0) > 0;
  const candidates: AllowedTransition[] = [];

  if (s5Writable && snap.readingContext?.lit !== false) {
    const readOpts = opp.allowedTransitions.filter((t) => t.actionId.startsWith("use:read:"));
    candidates.push(...readOpts);
  }

  const strollTargets = isRainy
    ? ["bookshop", "lighthouse-square"]
    : hasSocialBonds
      ? ["lighthouse-square", "town-park", "bookshop"]
      : ["town-park", "lighthouse-square", "bookshop"];

  const availablePlaceIds = new Set(snap.places.map((pl) => pl.placeId));
  for (const destId of strollTargets) {
    if (!availablePlaceIds.has(destId) || destId === snap.presence.currentLocationId) continue;
    const hops = findShortestPublicPath(snap.places, snap.presence.currentLocationId, destId);
    if (hops.length > 0) {
      const nextHop = hops[0]!;
      const moveOpt = opp.allowedTransitions.find(
        (t) => t.kind === "move" && t.targetLocationId === nextHop,
      );
      if (moveOpt && !candidates.some((c) => c.actionId === moveOpt.actionId)) {
        candidates.push(moveOpt);
      }
    }
  }

  for (const t of opp.allowedTransitions) {
    if (t.actionId === "action:read_book" && snap.readingContext?.lit === false) {
      continue;
    }
    if (
      t.kind === "interact" ||
      t.actionId.startsWith("use:sit:") ||
      t.actionId === "action:stroll_square" ||
      t.actionId === "action:tidy_room" ||
      t.actionId === "action:read_book" ||
      t.actionId === "action:rest"
    ) {
      if (!candidates.some((c) => c.actionId === t.actionId)) {
        candidates.push(t);
      }
    }
  }

  if (candidates.length === 0) {
    const fallbackMoves = opp.allowedTransitions.filter((t) => t.kind === "move");
    candidates.push(...fallbackMoves);
  }
  if (candidates.length === 0) {
    return {
      acted: false,
      reason: "NO_HABIT_TRANSITION",
      snapshot: snap,
    };
  }

  const nonRepeatPool = candidates.filter((c) => c.actionId !== lastActionId);
  const pool = nonRepeatPool.length > 0 ? nonRepeatPool : candidates;
  const slot = Math.floor(nowMs / HABIT_STEP_COOLDOWN_MS);
  const chosen = pool[(slot + safeId.length) % pool.length]!;
  return commitTransition(chosen, "habit_leisure_rotation");
}

function isModelExecutionAvailable(
  options: UnifiedEventDrivenLifeTickOptions,
  effectiveCfg: EmaGlobalConfig,
  personasDir: string,
): boolean {
  if (options.hasAvailableModel === false) return false;
  try {
    const policy = liveSubmissionPolicy(effectiveCfg, personasDir);
    if (!policy.modelCallsEnabled) return false;
  } catch {
    return false;
  }
  if (options.hasAvailableModel === true) return true;
  if (options.host?.createSession && options.host?.run && options.host?.sessionResult) {
    return true;
  }
  if (options.runtime?.boundedText?.enabled) {
    return true;
  }
  if (options.runtime) {
    const conn = resolvePenguinServerConnection(options.runtime.dataRoot ?? effectiveCfg.appDataDir);
    return Boolean(conn.baseUrl && !conn.baseUrl.endsWith(":0"));
  }
  return false;
}

interface DetectedTier3Event {
  event: UnifiedLifeEventKind;
  cooldownKey: string;
  consumeMetaKey?: string;
  feedback?: RichToolStepFeedback;
}

function detectReadyTier3Event(
  store: ReturnType<typeof getOrCreateKernelStore>,
  safeId: string,
  nowMs: number,
  setbackHint?: { code: string; feedback: string },
): DetectedTier3Event | null {
  // Event A: chat_intent (debounce cooldown >= 2 min)
  const rawPendingIntent = store.getMeta(`pending_chat_intent:${safeId}`);
  if (rawPendingIntent && rawPendingIntent.trim()) {
    const lastIntentAt = Number(store.getMeta(`chat_intent_last_at:${safeId}`) || "0");
    if (
      !Number.isFinite(lastIntentAt) ||
      lastIntentAt <= 0 ||
      nowMs < lastIntentAt ||
      nowMs - lastIntentAt >= CHAT_INTENT_COOLDOWN_MS
    ) {
      let summary = rawPendingIntent.trim();
      try {
        const parsed = JSON.parse(rawPendingIntent) as { summary?: unknown; userText?: unknown };
        summary = String(parsed?.summary || parsed?.userText || summary).trim();
      } catch {
        // use raw text
      }
      return {
        event: "chat_intent",
        cooldownKey: `chat_intent_last_at:${safeId}`,
        consumeMetaKey: `pending_chat_intent:${safeId}`,
        feedback: {
          stepIndex: 0,
          tool: "recall",
          target: "聊天意愿",
          accepted: true,
          reasonCode: "CHAT_WORLD_INTENT",
          feedback: `刚才在聊天里提到：${summary}。请自主判断是否现在就去做这件事。`,
        },
      };
    }
  }

  // Event B: social_encounter_or_invite
  const snap = store.getSnapshot(safeId, { nowMs });
  const incomingInvites = (snap.socialContext?.pendingInvitations ?? []).filter(
    (inv) => inv.toPersonaId === safeId && inv.status === "pending" && inv.expiresAt > nowMs,
  );
  for (const inv of incomingInvites) {
    const invCooldownKey = `social_invite_last_at:${safeId}:${inv.invitationId}`;
    const lastInvAt = Number(store.getMeta(invCooldownKey) || "0");
    if (
      !Number.isFinite(lastInvAt) ||
      lastInvAt <= 0 ||
      nowMs < lastInvAt ||
      nowMs - lastInvAt >= SOCIAL_INVITE_COOLDOWN_MS
    ) {
      return {
        event: "social_encounter_or_invite",
        cooldownKey: invCooldownKey,
      };
    }
  }

  const curLoc = snap.opportunity.currentLocation;
  const peersHere = snap.socialContext?.peersHere ?? [];
  if (!curLoc.isPrivate && curLoc.scope !== "residence" && peersHere.length > 0) {
    for (const peer of peersHere) {
      const encCooldownKey = `social_encounter_last_at:${safeId}:${peer.personaId}`;
      const lastEncAt = Number(store.getMeta(encCooldownKey) || "0");
      if (
        !Number.isFinite(lastEncAt) ||
        lastEncAt <= 0 ||
        nowMs < lastEncAt ||
        nowMs - lastEncAt >= SOCIAL_ENCOUNTER_COOLDOWN_MS
      ) {
        return {
          event: "social_encounter_or_invite",
          cooldownKey: encCooldownKey,
        };
      }
    }
  }

  // Event W: world_event (trigger at most once per persona per event)
  const activeWorldEvents = snap.activeWorldEvents ?? [];
  for (const ev of activeWorldEvents) {
    const worldEventKey = `world_event_react_last_at:${safeId}:${ev.eventId}`;
    if (!store.getMeta(worldEventKey)) {
      return {
        event: "world_event",
        cooldownKey: worldEventKey,
        feedback: {
          stepIndex: 0,
          tool: "use",
          target: ev.title,
          accepted: true,
          reasonCode: "WORLD_EVENT_OBSERVED",
          feedback: `眼前注意到一个新状况「${ev.title}」：${ev.description}。请自主决定是否留意或调整自己的行动。`,
        },
      };
    }
  }

  // Event C: setback_or_need (cooldown >= 15 min)
  if (setbackHint) {
    const setbackKey = `setback_replan_last_at:${safeId}`;
    const lastSetbackAt = Number(store.getMeta(setbackKey) || "0");
    if (
      !Number.isFinite(lastSetbackAt) ||
      lastSetbackAt <= 0 ||
      nowMs < lastSetbackAt ||
      nowMs - lastSetbackAt >= SETBACK_REPLAN_COOLDOWN_MS
    ) {
      return {
        event: "setback_or_need",
        cooldownKey: setbackKey,
        feedback: {
          stepIndex: 0,
          tool: "use",
          target: setbackHint.code,
          accepted: false,
          reasonCode: setbackHint.code,
          feedback: setbackHint.feedback,
        },
      };
    }
  }

  return null;
}

function countToolModelCalls(res: RunToolAutonomousLifeCycleResult): number {
  const stepCalls = res.steps.filter((s) => s.usedModel).length;
  if (stepCalls > 0) return stepCalls;
  if (res.reasonCode === "invalid_model_tool_call") return 1;
  return 0;
}

/**
 * Three-Tier Event-Driven Life Loop Tick:
 * 1) Gate & sleep/quiet checks
 * 2) Tier 1: Morning coarse DailyPlan (max 1 light model call/day)
 * 3) Tier 2: 0-LLM scheduled step or zero-cost habit progression
 * 4) Tier 3: Wake Tool-Use decision ONLY on real events (chat_intent, social_encounter_or_invite, setback_or_need) with cooldowns
 */
export async function runUnifiedEventDrivenLifeTick(
  personaId: string,
  options: UnifiedEventDrivenLifeTickOptions = {},
): Promise<UnifiedEventDrivenLifeTickResult> {
  const safeId = assertSafeId(personaId, "personaId");
  return runSerializedPersonaTurn(safeId, async () => {
    const { effectiveCfg, personasDir } = resolveEffectiveConfig(options);
    const store = getOrCreateKernelStore(effectiveCfg);
    const nowMs = options.nowMs ?? Date.now();
    store.expireDueWorldEvents(nowMs);
    let presence = store.ensurePresence(safeId);
    const disabledMarker = path.join(getAgentStateDir(safeId, effectiveCfg), ".ema_disabled");

    if (!presence.enabled || fs.existsSync(disabledMarker)) {
      return {
        ok: false,
        personaId: safeId,
        modelCalls: 0,
        tier: "gate",
        reason: "ACTOR_DISABLED_FAIL_CLOSED",
        snapshot: store.getSnapshot(safeId, { nowMs }),
      };
    }
    for (const sw of ["autonomous_cycle", "s5_reality_projection", "s5_item_writes"] as const) {
      if (store.isKillSwitchDisabled(sw)) {
        return {
          ok: false,
          personaId: safeId,
          modelCalls: 0,
          tier: "gate",
          reason: `KILL_SWITCH_ACTIVE:${sw}`,
          snapshot: store.getSnapshot(safeId, { nowMs }),
        };
      }
    }

    const sleepPolicy = resolveEffectivePersonaSleepPolicy(safeId, effectiveCfg);
    const { minuteOfDay, localTimeText } = getLocalTimeParts(nowMs, sleepPolicy.timeZone);
    const inQuiet = isMinuteInQuietHours(
      minuteOfDay,
      sleepPolicy.quietHoursStartMinute,
      sleepPolicy.quietHoursEndMinute,
    );
    const dayDate = localTimeText.slice(0, 10);

    if (presence.posture === "sleeping") {
      let wokeUp = false;
      if (options.allowAutonomousSleepWake !== false) {
        const needs = store.getActorNeeds(safeId, nowMs);
        const elapsedSleepMs = Math.max(0, nowMs - presence.updatedAt);
        const restedEnough =
          (elapsedSleepMs >= 5 * 3600_000 && needs.fatigue <= 18) ||
          (elapsedSleepMs >= 4 * 3600_000 && minuteOfDay >= 7 * 60 && minuteOfDay < 12 * 60 && needs.fatigue <= 30) ||
          elapsedSleepMs >= 9 * 3600_000;
        if (restedEnough) {
          const wakeRcpt = store.submitIntent({
            personaId: safeId,
            actionId: "action:wake_up",
            idempotencyKey: `auto-wake:${safeId}:${dayDate}:${nowMs}`,
            expectedFactToken: presence.factToken,
            note: "睡饱了，自然醒来伸了个懒腰",
            nowMs,
          });
          if (wakeRcpt.accepted) {
            presence = store.ensurePresence(safeId);
            wokeUp = presence.posture !== "sleeping";
          }
        }
      }
      if (!wokeUp) {
        return {
          ok: false,
          personaId: safeId,
          modelCalls: 0,
          tier: "gate",
          reason: "ACTOR_SLEEPING_LOCKED",
          snapshot: store.getSnapshot(safeId, { nowMs }),
        };
      }
    }

    if (options.enforceQuietHoursGate === true && !options.ignoreQuietHours && inQuiet) {
      return {
        ok: false,
        personaId: safeId,
        modelCalls: 0,
        tier: "gate",
        reason: "QUIET_HOURS_ACTIVE",
        snapshot: store.getSnapshot(safeId, { nowMs }),
      };
    }

    const canCallModel = isModelExecutionAvailable(options, effectiveCfg, personasDir);
    const existingPlan = store.getDailyPlan(safeId, dayDate);

    // Tier 1: Morning coarse DailyPlan (at most once per day when model/host is available)
    if (!existingPlan && canCallModel) {
      const planResult = await generateDailyWorldPlan(safeId, {
        globalCfg: effectiveCfg,
        personasDir,
        runtime: options.runtime,
        host: options.host,
        nowMs,
      });
      return {
        ok: planResult.ok,
        personaId: safeId,
        modelCalls: planResult.usedModel ? 1 : 0,
        tier: "tier1_plan",
        reason: planResult.reason,
        planResult,
        snapshot: store.getSnapshot(safeId, { nowMs }),
      };
    }

    // Tier 2a: Scheduled DailyPlan / Commitment step (0 LLM)
    const scheduledResult = executeScheduledDailyStepOrLifeStep(safeId, {
      globalCfg: effectiveCfg,
      personasDir,
      runtime: options.runtime,
      host: options.host,
      worldHub: options.worldHub ?? options.runtime?.worldHub,
      nowMs,
      ignoreQuietHours: options.ignoreQuietHours ?? true,
      allowBackgroundDailyPlan: false,
      allowBackgroundDailyJournal: canCallModel ? undefined : false,
      skipDeterministicFallback: true,
    });

    if (scheduledResult.ok) {
      if (scheduledResult.snapshot.presence.posture === "sleeping" && options.coordinator) {
        void triggerSleepMicroDreamIfNeeded(safeId, {
          nowMs,
          globalCfg: effectiveCfg,
          personasDir,
          coordinator: options.coordinator,
        }).catch((err) => warnNonFatal("life-tick:tier2a-sleep-dream", err));
      }
      return {
        ok: true,
        personaId: safeId,
        modelCalls: 0,
        tier: "tier2_scheduled",
        reason: scheduledResult.reason,
        scheduledResult,
        snapshot: scheduledResult.snapshot,
      };
    }

    let tier2Setback: { code: string; feedback: string } | undefined;
    if (scheduledResult.reason !== "no_due_plan_item") {
      tier2Setback = {
        code: scheduledResult.reason,
        feedback: `今日日程项执行受阻（${scheduledResult.reason}），需要换个方式或调整。`,
      };
    }

    // Check high-priority Event A / Event B before running Tier 2b habit step so actor does not wander away
    const preTier3Event =
      canCallModel && !tier2Setback ? detectReadyTier3Event(store, safeId, nowMs) : null;

    let habitResult: ZeroCostHabitStepResult | undefined;
    if (!preTier3Event && scheduledResult.reason === "no_due_plan_item") {
      habitResult = runZeroCostHabitStep(store, safeId, nowMs);
      if (habitResult.needReplanReason) {
        tier2Setback = {
          code: habitResult.needReplanReason,
          feedback:
            habitResult.needReplanReason === "hungry_no_food"
              ? "肚子饿了，但家里和身上没有可直接吃的食物，需要去外面买点吃的或补货。"
              : `日常行动受阻（${habitResult.needReplanReason}），需要调整绕行。`,
        };
      } else if (habitResult.acted) {
        if (
          (habitResult.enteredSleep || habitResult.snapshot.presence.posture === "sleeping") &&
          options.coordinator
        ) {
          void triggerSleepMicroDreamIfNeeded(safeId, {
            nowMs,
            globalCfg: effectiveCfg,
            personasDir,
            coordinator: options.coordinator,
          }).catch((err) => warnNonFatal("life-tick:tier2b-sleep-dream", err));
        }
        return {
          ok: true,
          personaId: safeId,
          modelCalls: 0,
          tier: "tier2_habit",
          reason: habitResult.reason,
          scheduledResult,
          habitResult,
          snapshot: habitResult.snapshot,
        };
      }
    }

    // Tier 3: Event-driven Tool-Use decision (only if model/host is available AND a real event passed cooldown)
    const readyEvent = canCallModel
      ? preTier3Event ?? detectReadyTier3Event(store, safeId, nowMs, tier2Setback)
      : null;

    if (!readyEvent) {
      return {
        ok: true,
        personaId: safeId,
        modelCalls: 0,
        tier: "idle",
        reason: habitResult?.reason || scheduledResult.reason || "no_event_0_llm",
        scheduledResult,
        ...(habitResult ? { habitResult } : {}),
        snapshot: store.getSnapshot(safeId, { nowMs }),
      };
    }

    // Atomically consume pending intent & record cooldown BEFORE calling the model to prevent retry storms
    if (readyEvent.consumeMetaKey) {
      store.setMeta(readyEvent.consumeMetaKey, "");
    }
    store.setMeta(readyEvent.cooldownKey, String(nowMs));

    try {
      const toolResult = await runToolAutonomousLifeCycle(safeId, {
        globalCfg: effectiveCfg,
        personasDir,
        runtime: options.runtime,
        host: options.host,
        projectId: options.projectId,
        nowMs,
        cycleKey: `evt_${readyEvent.event}_${nowMs}`,
        ...(readyEvent.feedback ? { recentFeedback: [readyEvent.feedback] } : {}),
      });
      if (toolResult.ok && toolResult.snapshot.presence.posture === "sleeping" && options.coordinator) {
        void triggerSleepMicroDreamIfNeeded(safeId, {
          nowMs,
          globalCfg: effectiveCfg,
          personasDir,
          coordinator: options.coordinator,
        }).catch((err) => warnNonFatal("life-tick:tier3-sleep-dream", err));
      }
      return {
        ok: toolResult.ok,
        personaId: safeId,
        modelCalls: countToolModelCalls(toolResult),
        tier: "tier3_tool",
        reason: `event_${readyEvent.event}`,
        triggeredEvent: readyEvent.event,
        scheduledResult,
        ...(habitResult ? { habitResult } : {}),
        toolResult,
        snapshot: toolResult.snapshot,
      };
    } catch (err) {
      warnNonFatal(`life-tick:tier3:${readyEvent.event}`, err);
      return {
        ok: false,
        personaId: safeId,
        modelCalls: 0,
        tier: "tier3_tool",
        reason: `tier3_error:${toErrorMessage(err)}`,
        triggeredEvent: readyEvent.event,
        scheduledResult,
        ...(habitResult ? { habitResult } : {}),
        snapshot: store.getSnapshot(safeId, { nowMs }),
      };
    }
  });
}
