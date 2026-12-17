/**
 * @prism-shadow/ema - S5 Intent Goals, Deterministic Multi-Hop Execution & Life Experiences
 *
 * Implements:
 * 1) Long-term/derived personal goals (`s3_goals` extensions) with deterministic completion & cap (MAX_ACTIVE_GOALS = 3)
 * 2) Deterministic BFS shortest public path (`findShortestPublicPath`) & multi-hop goal execution (`executeGoalIntent`)
 * 3) Real life outcomes / setback feedback (`actor_experiences`, `buildLifeSetbackFeedback`) with strict technical-error & thought filtering
 *
 * Zero extra LLM / embedding calls.
 */

import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  ABUNDANCE_RECIPES,
  getOfferingBySourceId,
  resolveAbundanceRecipe,
} from "./s5-abundance.js";
import { readingLight } from "./s5-reading.js";
import type {
  CommitReceipt,
  EmaBetaWorldKernelStore,
  GoalStatus,
  KernelGoal,
  SubmitIntentInput,
  WorldPlace,
} from "./world-kernel.js";

export const MAX_ACTIVE_GOALS = 3;
export const MAX_EXPOSED_GOAL_OPTIONS = 3;

export type ActorExperienceKind = "setback" | "thought" | "highlight";
export type ExperienceShareChannel = "chat" | "proactive";

export interface ActorExperienceRecord {
  experienceId: string;
  personaId: string;
  kind: ActorExperienceKind;
  reasonCode?: string;
  placeId?: string;
  sourceEventId?: string;
  summary: string;
  subjectiveNote?: string;
  occurredAt: number;
  sharedInChat: boolean;
  sharedProactively: boolean;
}

export interface RecordActorExperienceInput {
  personaId: string;
  kind: ActorExperienceKind;
  reasonCode?: string;
  placeId?: string;
  sourceEventId?: string;
  summary: string;
  subjectiveNote?: string;
  occurredAt?: number;
}

export interface ListActorExperiencesOptions {
  limit?: number;
  kind?: ActorExperienceKind;
  unsharedInChatOnly?: boolean;
  unsharedProactivelyOnly?: boolean;
}

export interface LifeSetbackContext {
  placeId?: string;
  placeName?: string;
  itemName?: string;
  goalTitle?: string;
  beverageName?: string;
  weatherSummary?: string;
}

export interface LifeSetbackFeedback {
  reasonCode: string;
  summary: string;
}

export interface SyncDerivedGoalsInput {
  memoryHints?: string[];
  bilibiliHints?: string[];
  setbackReasonCode?: string;
  setbackMeta?: {
    placeId?: string;
    itemName?: string;
    recipeId?: string;
    sourceId?: string;
  };
}

export interface SyncDerivedGoalsResult {
  completedGoalIds: string[];
  progressedGoalIds: string[];
  createdGoals: KernelGoal[];
  activeGoals: KernelGoal[];
}

export interface ExecuteGoalIntentInput extends SubmitIntentInput {
  goalId?: string;
}

export interface ExecuteGoalIntentResult {
  accepted: boolean;
  replayed: boolean;
  reasonCode: string;
  goalId: string;
  finalLocationId: string;
  factToken: string;
  authorityDelta: number;
  hopReceipts: CommitReceipt[];
  finalActionReceipt?: CommitReceipt;
  stoppedAtActionId?: string;
  setbackExperience?: ActorExperienceRecord;
  goal?: KernelGoal | null;
}

const TECHNICAL_ERROR_PATTERNS: ReadonlyArray<RegExp> = [
  /^EXECUTION_GUARD_/i,
  /^ALREADY_COMPLETED$/i,
  /^QUARANTINED_DELIVERY_UNKNOWN$/i,
  /^LEASE_ACTIVE$/i,
  /^ATTEMPT_BUDGET_EXHAUSTED$/i,
  /TIMEOUT/i,
  /BUDGET/i,
  /^KILL_SWITCH_/i,
  /^STALE_/i,
  /^IDEMPOTENCY_/i,
  /^CAS_/i,
  /^RESERVED_/i,
  /^ACTOR_NOT_INITIALIZED$/i,
  /^ACTOR_DISABLED_FAIL_CLOSED$/i,
  /^ACTOR_SLEEPING_LOCKED$/i,
  /^FORBIDDEN_/i,
  /^TARGET_REF_MISMATCH$/i,
  /^INVALID_QUANTITY$/i,
  /^ACTIVITY_SCOPE_MISMATCH$/i,
  /^UNKNOWN_ITEM$/i,
  /^ACTION_FORBIDDEN/i,
  /^NETWORK_/i,
  /^PROVIDER_/i,
  /^HTTP_/i,
  /^RATE_LIMIT/i,
  /^INTERNAL_/i,
];

export function isTechnicalErrorReasonCode(reasonCode: string | undefined): boolean {
  if (!reasonCode || !reasonCode.trim()) return false;
  const code = reasonCode.trim();
  return TECHNICAL_ERROR_PATTERNS.some((re) => re.test(code));
}

function sanitizeText(raw: string | undefined, maxLen = 200): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen)
    .trim();
}

export function buildLifeSetbackFeedback(
  reasonCode: string,
  context: LifeSetbackContext = {},
): LifeSetbackFeedback | null {
  const code = (reasonCode || "").trim();
  if (!code || isTechnicalErrorReasonCode(code)) {
    return null;
  }

  const placeLabel = sanitizeText(context.placeName || context.placeId, 40) || "那里";
  const itemLabel = sanitizeText(context.itemName, 40);
  const goalLabel = sanitizeText(context.goalTitle, 60);
  const bevLabel = sanitizeText(context.beverageName, 40) || "热饮";

  switch (code) {
    case "SOURCE_SOLD_OUT": {
      const summary = itemLabel
        ? `去了${placeLabel}，但今天的${itemLabel}已经卖完了`
        : `去了${placeLabel}，但今天想买的东西已经卖完了`;
      return { reasonCode: code, summary };
    }
    case "SOURCE_CLOSED": {
      const summary = itemLabel
        ? `${placeLabel}现在还没开门（或已经打烊了），暂时买不到${itemLabel}`
        : `${placeLabel}现在还没开门，只能先空手而归`;
      return { reasonCode: code, summary };
    }
    case "INSUFFICIENT_LIGHT": {
      const summary = itemLabel
        ? `在${placeLabel}想继续读《${itemLabel}》，但现在光线太暗了，看不太清书页`
        : `在${placeLabel}时光线太暗了，看不太清书页`;
      return { reasonCode: code, summary };
    }
    case "MISSING_INGREDIENTS": {
      const summary = itemLabel
        ? `想做${goalLabel || "料理"}时发现冰箱和厨房里还缺${itemLabel}`
        : `想准备${goalLabel || "料理"}时发现还缺食材`;
      return { reasonCode: code, summary };
    }
    case "OUTING_RAIN_NO_UMBRELLA":
    case "RAIN_NO_UMBRELLA":
    case "RAIN_UMBRELLA_CLOSED": {
      return {
        reasonCode: code,
        summary: "外面正在下雨，没撑伞出门淋湿了袖口",
      };
    }
    case "OUTING_CHILLY_NO_COAT":
    case "CHILLY_NO_COAT": {
      return {
        reasonCode: code,
        summary: "冷风吹得有些凉，只穿单衣出门觉得袖口和肩膀都在发冷",
      };
    }
    case "BEVERAGE_COOLED":
    case "DRINK_COOLED": {
      return {
        reasonCode: code,
        summary: `${bevLabel}放了一会儿，已经逐渐放凉了`,
      };
    }
    case "CARRY_CAPACITY_EXCEEDED": {
      const summary = itemLabel
        ? `手里拿的东西已经满了，暂时腾不出手再带${itemLabel}`
        : "手里拿的东西已经满了，暂时拿不下更多东西";
      return { reasonCode: code, summary };
    }
    case "ITEM_NOT_ACCESSIBLE": {
      const summary = itemLabel
        ? `到了${placeLabel}，但没在手边找到「${itemLabel}」`
        : `到了${placeLabel}，但想找的东西不在手边`;
      return { reasonCode: code, summary };
    }
    case "NO_PUBLIC_PATH":
    case "PATH_BLOCKED": {
      return {
        reasonCode: code,
        summary: `暂时找不到通往${placeLabel}的公开通路`,
      };
    }
    default:
      return null;
  }
}

export function mapActorExperienceRow(r: Record<string, unknown>): ActorExperienceRecord {
  return {
    experienceId: String(r.experience_id),
    personaId: String(r.persona_id),
    kind: String(r.kind) as ActorExperienceKind,
    ...(r.reason_code ? { reasonCode: String(r.reason_code) } : {}),
    ...(r.place_id ? { placeId: String(r.place_id) } : {}),
    ...(r.source_event_id ? { sourceEventId: String(r.source_event_id) } : {}),
    summary: String(r.summary),
    ...(r.subjective_note ? { subjectiveNote: String(r.subjective_note) } : {}),
    occurredAt: Number(r.occurred_at),
    sharedInChat: Number(r.shared_in_chat ?? 0) === 1,
    sharedProactively: Number(r.shared_proactively ?? 0) === 1,
  };
}

export function recordActorExperienceInDb(
  db: DatabaseSync,
  input: RecordActorExperienceInput,
): ActorExperienceRecord | null {
  if (!input.personaId?.trim()) return null;
  if (input.kind !== "setback" && input.kind !== "thought" && input.kind !== "highlight") {
    return null;
  }
  if (input.reasonCode && isTechnicalErrorReasonCode(input.reasonCode)) {
    return null;
  }
  const summary = sanitizeText(input.summary, 240);
  if (!summary) return null;

  const subjectiveNote = sanitizeText(input.subjectiveNote, 240) || undefined;
  const occurredAt = input.occurredAt ?? Date.now();
  const experienceId = `exp_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

  db.prepare(
    `INSERT INTO actor_experiences (
       experience_id, persona_id, kind, reason_code, place_id, source_event_id,
       summary, subjective_note, occurred_at, shared_in_chat, shared_proactively
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
  ).run(
    experienceId,
    input.personaId.trim(),
    input.kind,
    input.reasonCode?.trim() || null,
    input.placeId?.trim() || null,
    input.sourceEventId?.trim() || null,
    summary,
    subjectiveNote ?? null,
    occurredAt,
  );

  return {
    experienceId,
    personaId: input.personaId.trim(),
    kind: input.kind,
    ...(input.reasonCode?.trim() ? { reasonCode: input.reasonCode.trim() } : {}),
    ...(input.placeId?.trim() ? { placeId: input.placeId.trim() } : {}),
    ...(input.sourceEventId?.trim() ? { sourceEventId: input.sourceEventId.trim() } : {}),
    summary,
    ...(subjectiveNote ? { subjectiveNote } : {}),
    occurredAt,
    sharedInChat: false,
    sharedProactively: false,
  };
}

export function listRecentActorExperiencesInDb(
  db: DatabaseSync,
  personaId: string,
  options: ListActorExperiencesOptions = {},
): ActorExperienceRecord[] {
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 20)));
  const clauses: string[] = ["persona_id = ?"];
  const params: Array<string | number> = [personaId];
  if (options.kind) {
    clauses.push("kind = ?");
    params.push(options.kind);
  }
  if (options.unsharedInChatOnly) {
    clauses.push("shared_in_chat = 0");
  }
  if (options.unsharedProactivelyOnly) {
    clauses.push("shared_proactively = 0");
  }
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT * FROM actor_experiences
       WHERE ${clauses.join(" AND ")}
       ORDER BY occurred_at DESC, rowid DESC
       LIMIT ?`,
    )
    .all(...params) as Array<Record<string, unknown>>;

  return rows.map(mapActorExperienceRow);
}

export function markExperiencesSharedInDb(
  db: DatabaseSync,
  personaId: string,
  ids: ReadonlyArray<string>,
  channel: ExperienceShareChannel,
): number {
  const cleanIds = ids.map((id) => id.trim()).filter(Boolean);
  if (cleanIds.length === 0) return 0;
  const col = channel === "proactive" ? "shared_proactively" : "shared_in_chat";
  const placeholders = cleanIds.map(() => "?").join(",");
  const res = db
    .prepare(
      `UPDATE actor_experiences SET ${col} = 1
       WHERE persona_id = ? AND experience_id IN (${placeholders})`,
    )
    .run(personaId, ...cleanIds);
  return Number(res.changes ?? 0);
}

/**
 * Deterministic BFS shortest public path across non-private, authorized places
 * following only bidirectionally connected edges.
 */
export function findShortestPublicPath(
  places: ReadonlyArray<WorldPlace>,
  fromPlaceId: string,
  toPlaceId: string,
): string[] | null {
  if (!fromPlaceId || !toPlaceId) return null;
  const placeMap = new Map<string, WorldPlace>();
  for (const p of places) {
    if (!p.isPrivate && p.placeId !== "private-storage") {
      placeMap.set(p.placeId, p);
    }
  }
  const start = placeMap.get(fromPlaceId);
  const dest = placeMap.get(toPlaceId);
  if (!start || !dest) return null;
  if (fromPlaceId === toPlaceId) return [fromPlaceId];

  const queue: string[][] = [[fromPlaceId]];
  const visited = new Set<string>([fromPlaceId]);

  while (queue.length > 0) {
    const path = queue.shift()!;
    const tailId = path[path.length - 1]!;
    const tail = placeMap.get(tailId);
    if (!tail) continue;
    for (const nextId of tail.connections) {
      if (visited.has(nextId)) continue;
      const nextPlace = placeMap.get(nextId);
      if (!nextPlace) continue;
      // Enforce bidirectional connectivity on public edges
      if (!nextPlace.connections.includes(tailId)) continue;
      const nextPath = [...path, nextId];
      if (nextId === toPlaceId) {
        return nextPath;
      }
      visited.add(nextId);
      queue.push(nextPath);
    }
  }
  return null;
}

interface GoalCandidateSpec {
  title: string;
  category: string;
  sourceRef: string;
  targetPlaceId: string;
  targetActionId?: string;
  targetItemId?: string;
  lastFeedback?: string;
  targetCount?: number;
}

function parseContinueReadBaseline(sourceRef?: string): {
  itemId?: string;
  baselineCount: number;
  baselineAt: number;
} | null {
  if (!sourceRef) return null;
  const m = /^continue-read:([^:]+(?::[^:]+)*?):from:(\d+):(\d+)$/.exec(sourceRef);
  if (!m) return null;
  return {
    itemId: m[1],
    baselineCount: Number(m[2]),
    baselineAt: Number(m[3]),
  };
}

function countCommittedEvidenceForGoal(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  personaId: string,
  goal: KernelGoal,
): number {
  const actionId = goal.targetActionId?.trim();
  const minTime = goal.createdAt;

  if (actionId?.startsWith("acquire:")) {
    const sourceId = actionId.slice("acquire:".length);
    const offering = getOfferingBySourceId(db, sourceId);
    const evMatches = db
      .prepare(
        `SELECT COUNT(DISTINCT event_id) AS cnt FROM effect_evidence
         WHERE world_id = 'default_world' AND persona_id = ? AND action_id = ?
           AND outcome = 'committed' AND occurred_at >= ?`,
      )
      .get(personaId, actionId, minTime) as { cnt?: number } | undefined;
    let count = Number(evMatches?.cnt ?? 0);
    if (count === 0 && offering) {
      const evtMatches = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM committed_events
           WHERE persona_id = ? AND kind = 'item_acquired' AND occurred_at >= ?
             AND summary LIKE ?`,
        )
        .get(personaId, minTime, `%${offering.itemName}%`) as { cnt?: number } | undefined;
      count = Number(evtMatches?.cnt ?? 0);
    }
    if (count === 0) {
      const itemMatches = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM world_items
           WHERE world_id = 'default_world' AND owner_persona_id = ? AND lifecycle = 'active'
             AND definition_ref = ? AND created_at >= ?`,
        )
        .get(personaId, `def:acq:${sourceId}`, minTime) as { cnt?: number } | undefined;
      count = Number(itemMatches?.cnt ?? 0);
    }
    return count;
  }

  if (actionId?.startsWith("craft:")) {
    const recipe = resolveAbundanceRecipe(actionId.slice("craft:".length));
    const evMatches = db
      .prepare(
        `SELECT COUNT(DISTINCT event_id) AS cnt FROM effect_evidence
         WHERE world_id = 'default_world' AND persona_id = ? AND action_id = ?
           AND outcome = 'committed' AND occurred_at >= ?`,
      )
      .get(personaId, actionId, minTime) as { cnt?: number } | undefined;
    let count = Number(evMatches?.cnt ?? 0);
    if (count === 0 && recipe) {
      const evtMatches = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM committed_events
           WHERE persona_id = ? AND kind = 'item_crafted' AND occurred_at >= ?
             AND (summary LIKE ? OR summary LIKE ?)`,
        )
        .get(personaId, minTime, `%${recipe.outputName}%`, `%${recipe.displayName}%`) as
        | { cnt?: number }
        | undefined;
      count = Number(evtMatches?.cnt ?? 0);
    }
    if (count === 0 && recipe) {
      const itemMatches = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM world_items
           WHERE world_id = 'default_world' AND owner_persona_id = ? AND lifecycle = 'active'
             AND definition_ref = ? AND created_at >= ?`,
        )
        .get(personaId, recipe.outputDefRef, minTime) as { cnt?: number } | undefined;
      count = Number(itemMatches?.cnt ?? 0);
    }
    return count;
  }

  if (actionId?.startsWith("use:read:")) {
    const bookId = goal.targetItemId || actionId.slice("use:read:".length);
    const baseline = parseContinueReadBaseline(goal.sourceRef);
    const totalRow = db
      .prepare(
        `SELECT COUNT(DISTINCT event_id) AS cnt FROM effect_evidence
         WHERE world_id = 'default_world' AND persona_id = ? AND primitive = 'use:read'
           AND item_id = ? AND outcome = 'committed'`,
      )
      .get(personaId, bookId) as { cnt?: number } | undefined;
    const totalReads = Number(totalRow?.cnt ?? 0);

    if (baseline) {
      const newerRow = db
        .prepare(
          `SELECT COUNT(DISTINCT event_id) AS cnt FROM effect_evidence
           WHERE world_id = 'default_world' AND persona_id = ? AND primitive = 'use:read'
             AND item_id = ? AND outcome = 'committed' AND occurred_at > ?`,
        )
        .get(personaId, bookId, baseline.baselineAt) as { cnt?: number } | undefined;
      const newerByTime = Number(newerRow?.cnt ?? 0);
      const newerByDelta = Math.max(0, totalReads - baseline.baselineCount);
      return Math.max(newerByTime, newerByDelta);
    }

    const sinceCreateRow = db
      .prepare(
        `SELECT COUNT(DISTINCT event_id) AS cnt FROM effect_evidence
         WHERE world_id = 'default_world' AND persona_id = ? AND primitive = 'use:read'
           AND item_id = ? AND outcome = 'committed' AND occurred_at >= ?`,
      )
      .get(personaId, bookId, minTime) as { cnt?: number } | undefined;
    return Number(sinceCreateRow?.cnt ?? 0);
  }

  if (actionId) {
    const evMatches = db
      .prepare(
        `SELECT COUNT(DISTINCT event_id) AS cnt FROM effect_evidence
         WHERE world_id = 'default_world' AND persona_id = ? AND action_id = ?
           AND outcome = 'committed' AND occurred_at >= ?`,
      )
      .get(personaId, actionId, minTime) as { cnt?: number } | undefined;
    return Number(evMatches?.cnt ?? 0);
  }

  if (goal.targetPlaceId) {
    const movedMatches = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM committed_events
         WHERE persona_id = ? AND kind = 'presence_moved' AND location_id = ?
           AND occurred_at >= ?`,
      )
      .get(personaId, goal.targetPlaceId, minTime) as { cnt?: number } | undefined;
    if (Number(movedMatches?.cnt ?? 0) > 0) {
      return Number(movedMatches?.cnt ?? 0);
    }
    const presenceRow = db
      .prepare(`SELECT current_location_id FROM actor_presence WHERE persona_id = ?`)
      .get(personaId) as { current_location_id?: string } | undefined;
    if (presenceRow?.current_location_id === goal.targetPlaceId) {
      return 1;
    }
    void store;
  }

  return 0;
}

function resolveSetbackGoalCandidate(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  input: SyncDerivedGoalsInput,
): GoalCandidateSpec | null {
  const code = input.setbackReasonCode?.trim();
  if (!code || isTechnicalErrorReasonCode(code)) return null;
  const meta = input.setbackMeta ?? {};

  const buildOfferingGoal = (sourceId: string, feedbackText?: string): GoalCandidateSpec | null => {
    const offering = getOfferingBySourceId(db, sourceId);
    if (!offering || !offering.enabled) return null;
    const place = store.getPlace(offering.placeId);
    if (!place || place.isPrivate) return null;
    const title =
      offering.sourceId === "src:market:salmon"
        ? "去街角小市集买新鲜三文鱼"
        : `去${place.name}买${offering.itemName}`;
    return {
      title,
      category: "daily-life",
      sourceRef: `setback:acquire:${offering.sourceId}`,
      targetPlaceId: place.placeId,
      targetActionId: `acquire:${offering.sourceId}`,
      lastFeedback: feedbackText,
      targetCount: 1,
    };
  };

  if (code === "MISSING_INGREDIENTS") {
    const recipe = meta.recipeId ? resolveAbundanceRecipe(meta.recipeId) : null;
    const itemHint = (meta.itemName || recipe?.ingredient.label || "").trim();
    if (itemHint.includes("三文鱼") || recipe?.recipeId === "recipe:pan-seared-salmon") {
      return buildOfferingGoal(
        "src:market:salmon",
        buildLifeSetbackFeedback(code, { itemName: "新鲜三文鱼", goalTitle: recipe?.displayName })?.summary,
      );
    }
    if (itemHint.includes("牛奶") || recipe?.recipeId === "recipe:warm-milk") {
      return buildOfferingGoal(
        "src:market:milk",
        buildLifeSetbackFeedback(code, { itemName: "鲜牛奶", goalTitle: recipe?.displayName })?.summary,
      );
    }
    if (itemHint.includes("乌龙") || itemHint.includes("茶叶") || recipe?.recipeId === "recipe:hot-tea") {
      return buildOfferingGoal(
        "src:market:oolong-tea",
        buildLifeSetbackFeedback(code, { itemName: "乌龙茶叶", goalTitle: recipe?.displayName })?.summary,
      );
    }
    return null;
  }

  if (code === "SOURCE_SOLD_OUT" || code === "SOURCE_CLOSED") {
    if (meta.sourceId) {
      const offering = getOfferingBySourceId(db, meta.sourceId);
      const place = offering ? store.getPlace(offering.placeId) : null;
      return buildOfferingGoal(
        meta.sourceId,
        buildLifeSetbackFeedback(code, {
          placeId: offering?.placeId,
          placeName: place?.name,
          itemName: offering?.itemName ?? meta.itemName,
        })?.summary,
      );
    }
    if (meta.itemName) {
      const rows = db
        .prepare(`SELECT * FROM world_source_offerings WHERE world_id = 'default_world' AND enabled = 1`)
        .all() as Array<Record<string, unknown>>;
      for (const r of rows) {
        const name = String(r.item_name || "");
        const displayName = String(r.display_name || "");
        if (name.includes(meta.itemName) || meta.itemName.includes(name) || displayName.includes(meta.itemName)) {
          const sourceId = String(r.source_id);
          const place = store.getPlace(String(r.place_id));
          return buildOfferingGoal(
            sourceId,
            buildLifeSetbackFeedback(code, {
              placeId: place?.placeId,
              placeName: place?.name,
              itemName: name,
            })?.summary,
          );
        }
      }
    }
  }

  return null;
}

function resolveContinueReadingCandidate(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  personaId: string,
  completedGoalBookIds: ReadonlySet<string>,
): GoalCandidateSpec | null {
  const authorized = store.listAuthorizedItems(personaId, { includeUnobservedContainers: true });
  const books = authorized.filter(
    (it) =>
      it.lifecycle === "active" &&
      it.allowedUses.includes("use:read") &&
      it.meta.finished !== true &&
      it.meta.completed !== true,
  );
  if (books.length === 0) return null;

  const readStats = db
    .prepare(
      `SELECT item_id, COUNT(DISTINCT event_id) AS cnt, MAX(occurred_at) AS latest_at
       FROM effect_evidence
       WHERE world_id = 'default_world' AND persona_id = ? AND primitive = 'use:read'
         AND outcome = 'committed' AND item_id IS NOT NULL
       GROUP BY item_id
       ORDER BY latest_at DESC`,
    )
    .all(personaId) as Array<{ item_id: string; cnt: number; latest_at: number }>;

  const allGoals = store.listGoals(personaId);
  const presence = store.ensurePresence(personaId);

  for (const stat of readStats) {
    const book = books.find((b) => b.itemId === stat.item_id);
    if (!book) continue;
    if (completedGoalBookIds.has(book.itemId)) continue;

    // If a prior continue-read goal for this book was already completed at/after the latest read, don't re-spawn
    const alreadyDoneForLatestRead = allGoals.some(
      (g) =>
        (g.status === "completed" || g.status === "achieved") &&
        g.sourceRef?.startsWith(`continue-read:${book.itemId}:`) &&
        g.updatedAt >= Number(stat.latest_at),
    );
    if (alreadyDoneForLatestRead) continue;

    const targetPlaceId =
      book.placeId && store.getPlace(book.placeId) && !store.getPlace(book.placeId)!.isPrivate
        ? book.placeId
        : presence.currentLocationId;

    return {
      title: `继续读《${book.name}》`,
      category: "reading",
      sourceRef: `continue-read:${book.itemId}:from:${Number(stat.cnt)}:${Number(stat.latest_at)}`,
      targetPlaceId,
      targetActionId: `use:read:${book.itemId}`,
      targetItemId: book.itemId,
      targetCount: 1,
    };
  }

  return null;
}

function resolveHintGoalCandidate(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  personaId: string,
  hints: ReadonlyArray<string>,
  existingGoals: ReadonlyArray<KernelGoal>,
): GoalCandidateSpec | null {
  if (hints.length === 0) return null;
  const publicPlaces = store
    .listPlaces({ personaId })
    .filter((p) => !p.isPrivate && p.placeId !== "private-storage");
  const placeById = new Map(publicPlaces.map((p) => [p.placeId, p]));

  const cafePlace =
    placeById.get("seaside-cafe") ??
    publicPlaces.find((p) => p.name.includes("咖啡馆"));

  const canAddCandidate = (cand: GoalCandidateSpec): boolean => {
    if (!placeById.has(cand.targetPlaceId)) return false;
    // Never duplicate an active or same-sourceRef hint goal
    const dup = existingGoals.some(
      (g) =>
        (g.status === "active" || g.status === "completed" || g.status === "achieved") &&
        (g.sourceRef === cand.sourceRef ||
          (g.status === "active" &&
            g.targetPlaceId === cand.targetPlaceId &&
            (g.targetActionId ?? "") === (cand.targetActionId ?? ""))),
    );
    return !dup;
  };

  for (const rawHint of hints) {
    const hint = sanitizeText(rawHint, 200);
    if (!hint) continue;

    // 1. 市集 / 三文鱼 / 牛奶 / 乌龙茶
    if (/(?:三文鱼|鲜牛奶|牛奶|乌龙茶|茶叶|小市集|市集)/.test(hint) && placeById.has("corner-market")) {
      if (hint.includes("三文鱼") && getOfferingBySourceId(db, "src:market:salmon")?.enabled) {
        const cand: GoalCandidateSpec = {
          title: "去街角小市集买新鲜三文鱼",
          category: "daily-life",
          sourceRef: "hint:corner-market:salmon",
          targetPlaceId: "corner-market",
          targetActionId: "acquire:src:market:salmon",
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
      if (hint.includes("牛奶") && getOfferingBySourceId(db, "src:market:milk")?.enabled) {
        const cand: GoalCandidateSpec = {
          title: "去街角小市集买鲜牛奶",
          category: "daily-life",
          sourceRef: "hint:corner-market:milk",
          targetPlaceId: "corner-market",
          targetActionId: "acquire:src:market:milk",
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
      if (/(?:乌龙|茶叶)/.test(hint) && getOfferingBySourceId(db, "src:market:oolong-tea")?.enabled) {
        const cand: GoalCandidateSpec = {
          title: "去街角小市集买乌龙茶叶",
          category: "daily-life",
          sourceRef: "hint:corner-market:oolong-tea",
          targetPlaceId: "corner-market",
          targetActionId: "acquire:src:market:oolong-tea",
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
      if (/(?:市集)/.test(hint)) {
        const cand: GoalCandidateSpec = {
          title: "去街角小市集逛逛",
          category: "daily-life",
          sourceRef: "hint:corner-market:visit",
          targetPlaceId: "corner-market",
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
    }

    // 2. 面包房 / 可颂 / 热可可
    if (/(?:面包房|牛角面包|可颂|热可可|面包)/.test(hint) && placeById.has("midnight-bakery")) {
      if (hint.includes("热可可") && getOfferingBySourceId(db, "src:bakery:hot-cocoa")?.enabled) {
        const cand: GoalCandidateSpec = {
          title: "去深夜面包房买热可可",
          category: "daily-life",
          sourceRef: "hint:midnight-bakery:hot-cocoa",
          targetPlaceId: "midnight-bakery",
          targetActionId: "acquire:src:bakery:hot-cocoa",
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
      if (getOfferingBySourceId(db, "src:bakery:croissant")?.enabled) {
        const cand: GoalCandidateSpec = {
          title: "去深夜面包房买牛角面包",
          category: "daily-life",
          sourceRef: "hint:midnight-bakery:croissant",
          targetPlaceId: "midnight-bakery",
          targetActionId: "acquire:src:bakery:croissant",
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
      const cand: GoalCandidateSpec = {
        title: "去深夜面包房逛逛",
        category: "daily-life",
        sourceRef: "hint:midnight-bakery:visit",
        targetPlaceId: "midnight-bakery",
        targetCount: 1,
      };
      if (canAddCandidate(cand)) return cand;
    }

    // 3. 咖啡 / 咖啡馆 / 蛋糕
    if (/(?:猫咖|猫咪咖啡馆)/.test(hint) && placeById.has("cat-cafe")) {
      const cand: GoalCandidateSpec = {
        title: "去街角猫咪咖啡馆坐坐",
        category: "daily-life",
        sourceRef: "hint:cat-cafe:visit",
        targetPlaceId: "cat-cafe",
        targetCount: 1,
      };
      if (canAddCandidate(cand)) return cand;
    }
    if (/(?:咖啡|草莓蛋糕|蛋糕)/.test(hint) && cafePlace) {
      if (hint.includes("蛋糕") && getOfferingBySourceId(db, "src:cafe:cake")?.enabled) {
        const cand: GoalCandidateSpec = {
          title: `去${cafePlace.name}买草莓蛋糕`,
          category: "daily-life",
          sourceRef: `hint:${cafePlace.placeId}:cake`,
          targetPlaceId: cafePlace.placeId,
          targetActionId: "acquire:src:cafe:cake",
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
      if (getOfferingBySourceId(db, "src:cafe:coffee")?.enabled) {
        const cand: GoalCandidateSpec = {
          title: `去${cafePlace.name}买手冲咖啡`,
          category: "daily-life",
          sourceRef: `hint:${cafePlace.placeId}:coffee`,
          targetPlaceId: cafePlace.placeId,
          targetActionId: "acquire:src:cafe:coffee",
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
      const cand: GoalCandidateSpec = {
        title: `去${cafePlace.name}坐坐`,
        category: "daily-life",
        sourceRef: `hint:${cafePlace.placeId}:visit`,
        targetPlaceId: cafePlace.placeId,
        targetCount: 1,
      };
      if (canAddCandidate(cand)) return cand;
    }

    // 4. 花房 / 洋甘菊 / 鲜花
    if (/(?:花房|洋甘菊|鲜花)/.test(hint) && placeById.has("meadow-greenhouse")) {
      if (getOfferingBySourceId(db, "src:greenhouse:chamomile")?.enabled) {
        const cand: GoalCandidateSpec = {
          title: "去玻璃花房带枝洋甘菊鲜花",
          category: "daily-life",
          sourceRef: "hint:meadow-greenhouse:chamomile",
          targetPlaceId: "meadow-greenhouse",
          targetActionId: "acquire:src:greenhouse:chamomile",
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
      const cand: GoalCandidateSpec = {
        title: "去玻璃花房逛逛",
        category: "daily-life",
        sourceRef: "hint:meadow-greenhouse:visit",
        targetPlaceId: "meadow-greenhouse",
        targetCount: 1,
      };
      if (canAddCandidate(cand)) return cand;
    }

    // 5. 公园
    if (/(?:公园)/.test(hint) && placeById.has("town-park")) {
      const cand: GoalCandidateSpec = {
        title: "去街角公园散步透透气",
        category: "daily-life",
        sourceRef: "hint:town-park:visit",
        targetPlaceId: "town-park",
        targetCount: 1,
      };
      if (canAddCandidate(cand)) return cand;
    }

    // 6. 海风 / 栈桥 / 灯塔
    if (/(?:海风|栈桥|海边|灯塔)/.test(hint)) {
      const target = placeById.get("seaside-pier") ?? placeById.get("lighthouse-square");
      if (target) {
        const cand: GoalCandidateSpec = {
          title: `去${target.name}吹吹海风`,
          category: "daily-life",
          sourceRef: `hint:${target.placeId}:visit`,
          targetPlaceId: target.placeId,
          targetCount: 1,
        };
        if (canAddCandidate(cand)) return cand;
      }
    }

    // 7. 书店
    if (/(?:书店)/.test(hint) && placeById.has("bookshop")) {
      const cand: GoalCandidateSpec = {
        title: "去街角书店翻翻新书",
        category: "reading",
        sourceRef: "hint:bookshop:visit",
        targetPlaceId: "bookshop",
        targetCount: 1,
      };
      if (canAddCandidate(cand)) return cand;
    }
  }

  return null;
}

export function syncDerivedGoals(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  personaId: string,
  input?: SyncDerivedGoalsInput,
  nowMs?: number,
): SyncDerivedGoalsResult {
  const now = nowMs ?? Date.now();
  const completedGoalIds: string[] = [];
  const progressedGoalIds: string[] = [];
  const completedBookIdsInCall = new Set<string>();
  const completedSourceRefsInCall = new Set<string>();

  // Rule 1: Auto-progress & auto-complete active goals from committed evidence / real items
  const currentGoals = store.listGoals(personaId);
  for (const goal of currentGoals) {
    if (goal.status !== "active") continue;
    // Only auto-verify goals bound to a concrete targetPlaceId or targetActionId
    if (!goal.targetActionId && !goal.targetPlaceId) continue;

    const evidenceCount = countCommittedEvidenceForGoal(db, store, personaId, goal);
    if (evidenceCount <= 0) continue;

    const nextProgress = Math.min(goal.targetCount, Math.max(goal.progressCount, evidenceCount));
    if (nextProgress >= goal.targetCount) {
      db.prepare(
        `UPDATE s3_goals SET progress_count = ?, status = 'completed', updated_at = ? WHERE persona_id = ? AND goal_id = ?`,
      ).run(goal.targetCount, now, personaId, goal.goalId);
      completedGoalIds.push(goal.goalId);
      if (goal.sourceRef) completedSourceRefsInCall.add(goal.sourceRef);
      if (goal.targetItemId && goal.targetActionId?.startsWith("use:read:")) {
        completedBookIdsInCall.add(goal.targetItemId);
      }
    } else if (nextProgress > goal.progressCount) {
      db.prepare(
        `UPDATE s3_goals SET progress_count = ?, updated_at = ? WHERE persona_id = ? AND goal_id = ?`,
      ).run(nextProgress, now, personaId, goal.goalId);
      progressedGoalIds.push(goal.goalId);
    }
  }

  // Rule 2: Derive new goals from real sources up to MAX_ACTIVE_GOALS = 3
  const afterRule1Goals = store.listGoals(personaId);
  const activeGoals = afterRule1Goals.filter((g) => g.status === "active");
  const createdGoals: KernelGoal[] = [];

  const isDuplicateActiveGoal = (cand: GoalCandidateSpec): boolean => {
    if (cand.sourceRef && completedSourceRefsInCall.has(cand.sourceRef)) return true;
    return activeGoals.some(
      (g) =>
        (cand.sourceRef && g.sourceRef === cand.sourceRef) ||
        (g.title === cand.title) ||
        (cand.targetActionId &&
          g.targetActionId === cand.targetActionId &&
          g.targetPlaceId === cand.targetPlaceId),
    );
  };

  const tryCreateGoal = (cand: GoalCandidateSpec | null): boolean => {
    if (!cand) return false;
    if (activeGoals.length >= MAX_ACTIVE_GOALS) return false;
    if (isDuplicateActiveGoal(cand)) return false;

    const created = store.createGoal({
      personaId,
      title: cand.title,
      category: cand.category,
      targetCount: cand.targetCount ?? 1,
      sourceRef: cand.sourceRef,
      targetPlaceId: cand.targetPlaceId,
      targetActionId: cand.targetActionId,
      targetItemId: cand.targetItemId,
      lastFeedback: cand.lastFeedback,
      nowMs: now,
    });
    activeGoals.push(created);
    createdGoals.push(created);
    return true;
  };

  // 2a: Life setback derivation
  if (input?.setbackReasonCode && activeGoals.length < MAX_ACTIVE_GOALS) {
    const setbackCandidate = resolveSetbackGoalCandidate(db, store, input);
    tryCreateGoal(setbackCandidate);
  }

  // 2b: Reading continuation derivation
  if (activeGoals.length < MAX_ACTIVE_GOALS) {
    const readCandidate = resolveContinueReadingCandidate(
      db,
      store,
      personaId,
      completedBookIdsInCall,
    );
    tryCreateGoal(readCandidate);
  }

  // 2c: Bilibili / memory hints (at most 1 lightweight goal per call)
  if (activeGoals.length < MAX_ACTIVE_GOALS) {
    const combinedHints = [
      ...(input?.bilibiliHints ?? []),
      ...(input?.memoryHints ?? []),
    ];
    const hintCandidate = resolveHintGoalCandidate(
      db,
      store,
      personaId,
      combinedHints,
      [...afterRule1Goals, ...createdGoals],
    );
    tryCreateGoal(hintCandidate);
  }

  return {
    completedGoalIds,
    progressedGoalIds,
    createdGoals,
    activeGoals: store.listGoals(personaId).filter((g) => g.status === "active"),
  };
}

export function executeGoalIntentInStore(
  db: DatabaseSync,
  store: EmaBetaWorldKernelStore,
  input: ExecuteGoalIntentInput,
  helpers: {
    stableDigest: (v: unknown) => string;
  },
): ExecuteGoalIntentResult {
  const goalIdFromAction = input.actionId.startsWith("goal:")
    ? input.actionId.slice("goal:".length)
    : "";
  const resolvedGoalId = (input.goalId?.trim() || goalIdFromAction.trim());

  const actorRow = db
    .prepare("SELECT * FROM actor_presence WHERE persona_id = ?")
    .get(input.personaId) as Record<string, unknown> | undefined;
  if (!actorRow) {
    return {
      accepted: false,
      replayed: false,
      reasonCode: "ACTOR_NOT_INITIALIZED",
      goalId: resolvedGoalId,
      finalLocationId: "",
      factToken: "",
      authorityDelta: 0,
      hopReceipts: [],
    };
  }

  const presence = store.ensurePresence(input.personaId);
  const payloadDigest = helpers.stableDigest({
    kind: "goal_intent_execution",
    personaId: input.personaId,
    actionId: input.actionId,
    goalId: resolvedGoalId,
    opportunityId: input.opportunityId ?? null,
    expectedFactToken: input.expectedFactToken,
    expectedGeneration: input.expectedGeneration ?? null,
    targetLocationId: input.targetLocationId ?? null,
    note: input.note ?? null,
  });

  const existingReceiptRow = db
    .prepare(`SELECT * FROM commit_receipts WHERE idempotency_key = ?`)
    .get(input.idempotencyKey) as Record<string, unknown> | undefined;
  if (existingReceiptRow) {
    if (String(existingReceiptRow.payload_digest) !== payloadDigest) {
      return {
        accepted: false,
        replayed: false,
        reasonCode: "IDEMPOTENCY_PAYLOAD_CONFLICT",
        goalId: resolvedGoalId,
        finalLocationId: presence.currentLocationId,
        factToken: presence.factToken,
        authorityDelta: 0,
        hopReceipts: [],
      };
    }
    const stored = JSON.parse(String(existingReceiptRow.receipt_json)) as ExecuteGoalIntentResult;
    return { ...stored, replayed: true };
  }

  const failPreGate = (reasonCode: string): ExecuteGoalIntentResult => ({
    accepted: false,
    replayed: false,
    reasonCode,
    goalId: resolvedGoalId,
    finalLocationId: presence.currentLocationId,
    factToken: presence.factToken,
    authorityDelta: 0,
    hopReceipts: [],
  });

  if (!presence.enabled) {
    return failPreGate("ACTOR_DISABLED_FAIL_CLOSED");
  }
  if (presence.posture === "sleeping") {
    return failPreGate("ACTOR_SLEEPING_LOCKED");
  }
  if (
    input.expectedGeneration === undefined ||
    input.expectedGeneration !== presence.runtimeGeneration
  ) {
    return failPreGate("STALE_GENERATION");
  }
  if (input.expectedFactToken !== presence.factToken) {
    return failPreGate("STALE_FACT_TOKEN");
  }
  if (
    input.goalId &&
    input.actionId.startsWith("goal:") &&
    input.actionId !== `goal:${input.goalId}`
  ) {
    return failPreGate("TARGET_REF_MISMATCH");
  }

  const opportunity = store.computeDecisionOpportunity(input.personaId);
  if (!input.opportunityId || input.opportunityId !== opportunity.opportunityId) {
    return failPreGate("STALE_OPPORTUNITY");
  }

  const matchedTransition = opportunity.allowedTransitions.find(
    (t) =>
      t.kind === "goal" &&
      t.actionId === `goal:${resolvedGoalId}` &&
      (!input.targetLocationId || t.targetLocationId === input.targetLocationId),
  );
  if (!matchedTransition) {
    return failPreGate("FORBIDDEN_OR_UNKNOWN_TRANSITION");
  }

  const goal = store.listGoals(input.personaId).find((g) => g.goalId === resolvedGoalId);
  if (!goal || goal.status !== "active" || !goal.targetPlaceId) {
    return failPreGate("FORBIDDEN_OR_UNKNOWN_TRANSITION");
  }

  const places = store.listPlaces({ personaId: input.personaId });
  const path = findShortestPublicPath(places, presence.currentLocationId, goal.targetPlaceId);
  if (!path) {
    return failPreGate("NO_PUBLIC_PATH");
  }

  const baseKey = input.idempotencyKey;
  const hopReceipts: CommitReceipt[] = [];
  let currentFactToken = presence.factToken;
  let currentGeneration = presence.runtimeGeneration;
  let authorityDelta = 0;

  const recordSetbackAndUpdateGoal = (
    reasonCode: string,
    placeId: string,
    occurredAt: number,
  ): ActorExperienceRecord | undefined => {
    const place = store.getPlace(placeId);
    const offering = goal.targetActionId?.startsWith("acquire:")
      ? getOfferingBySourceId(db, goal.targetActionId.slice("acquire:".length))
      : null;
    const targetItem = goal.targetItemId ? store.getItemProjection(goal.targetItemId) : null;
    const recipe = goal.targetActionId?.startsWith("craft:")
      ? resolveAbundanceRecipe(goal.targetActionId.slice("craft:".length))
      : null;

    const feedback = buildLifeSetbackFeedback(reasonCode, {
      placeId,
      placeName: place?.name,
      itemName: offering?.itemName ?? targetItem?.name ?? recipe?.ingredient.label,
      goalTitle: goal.title,
    });
    if (!feedback) return undefined;

    const exp = recordActorExperienceInDb(db, {
      personaId: input.personaId,
      kind: "setback",
      reasonCode: feedback.reasonCode,
      placeId,
      summary: feedback.summary,
      occurredAt,
    });
    db.prepare(
      `UPDATE s3_goals SET last_feedback = ?, updated_at = ? WHERE persona_id = ? AND goal_id = ?`,
    ).run(feedback.summary, occurredAt, input.personaId, goal.goalId);

    return exp ?? undefined;
  };

  // Step 1: Execute every hop via real store.submitIntent
  for (let i = 1; i < path.length; i++) {
    const hopPlaceId = path[i]!;
    const hopOpp = store.computeDecisionOpportunity(input.personaId);
    const hopReceipt = store.submitIntent({
      personaId: input.personaId,
      opportunityId: hopOpp.opportunityId,
      actionId: `move:${hopPlaceId}`,
      targetLocationId: hopPlaceId,
      expectedFactToken: currentFactToken,
      expectedGeneration: currentGeneration,
      idempotencyKey: `${baseKey}:hop:${i}`,
      nowMs: input.nowMs,
      note: input.note,
    });
    hopReceipts.push(hopReceipt);
    if (!hopReceipt.accepted) {
      const latestPresence = store.ensurePresence(input.personaId);
      const setbackExperience = recordSetbackAndUpdateGoal(
        hopReceipt.reasonCode,
        latestPresence.currentLocationId,
        input.nowMs ?? Date.now(),
      );
      const failedResult: ExecuteGoalIntentResult = {
        accepted: false,
        replayed: false,
        reasonCode: hopReceipt.reasonCode,
        goalId: goal.goalId,
        finalLocationId: latestPresence.currentLocationId,
        factToken: latestPresence.factToken,
        authorityDelta,
        hopReceipts,
        stoppedAtActionId: `move:${hopPlaceId}`,
        ...(setbackExperience ? { setbackExperience } : {}),
        goal: store.listGoals(input.personaId).find((g) => g.goalId === goal.goalId) ?? null,
      };
      saveGoalExecutionReceipt(db, baseKey, input.personaId, payloadDigest, failedResult);
      return failedResult;
    }

    authorityDelta += hopReceipt.authorityDelta;
    currentFactToken = hopReceipt.factToken;
    currentGeneration = hopReceipt.runtimeGeneration;

    // Record real weather setback experienced during outdoor walk (without aborting the walk)
    if (!hopReceipt.replayed && hopReceipt.event?.summary) {
      const sum = hopReceipt.event.summary;
      if (sum.includes("没带雨伞") || sum.includes("还没撑开")) {
        const fb = buildLifeSetbackFeedback("OUTING_RAIN_NO_UMBRELLA", { placeId: hopPlaceId });
        if (fb) {
          recordActorExperienceInDb(db, {
            personaId: input.personaId,
            kind: "setback",
            reasonCode: fb.reasonCode,
            placeId: hopPlaceId,
            sourceEventId: hopReceipt.event.eventId,
            summary: fb.summary,
            occurredAt: hopReceipt.createdAt,
          });
        }
      } else if (sum.includes("只穿单衣")) {
        const fb = buildLifeSetbackFeedback("OUTING_CHILLY_NO_COAT", { placeId: hopPlaceId });
        if (fb) {
          recordActorExperienceInDb(db, {
            personaId: input.personaId,
            kind: "setback",
            reasonCode: fb.reasonCode,
            placeId: hopPlaceId,
            sourceEventId: hopReceipt.event.eventId,
            summary: fb.summary,
            occurredAt: hopReceipt.createdAt,
          });
        }
      }
    }
  }

  // Step 2: At targetPlaceId — execute targetActionId if present
  let finalActionReceipt: CommitReceipt | undefined;
  const arrivedAt = store.ensurePresence(input.personaId).currentLocationId;

  if (goal.targetActionId) {
    const actionId = goal.targetActionId;
    const finalOpp = store.computeDecisionOpportunity(input.personaId);
    const matchingOpt = finalOpp.allowedTransitions.find((t) => t.actionId === actionId);

    if (actionId.startsWith("use:read:") && !matchingOpt) {
      const itemId = goal.targetItemId || actionId.slice("use:read:".length);
      const visible = [
        ...store.listAuthorizedItems(input.personaId, { placeId: arrivedAt }),
        ...store.listAuthorizedItems(input.personaId, { placementType: "actor_held" }),
      ];
      const bookVisible = visible.some((it) => it.itemId === itemId);
      const checkTime = input.nowMs ?? Date.now();
      const reasonCode =
        bookVisible && (!readingLight(db, Date.now(), visible) || !readingLight(db, checkTime, visible))
          ? "INSUFFICIENT_LIGHT"
          : "ITEM_NOT_ACCESSIBLE";
      const setbackExperience = recordSetbackAndUpdateGoal(reasonCode, arrivedAt, checkTime);
      const latestPresence = store.ensurePresence(input.personaId);
      const failedResult: ExecuteGoalIntentResult = {
        accepted: false,
        replayed: false,
        reasonCode,
        goalId: goal.goalId,
        finalLocationId: latestPresence.currentLocationId,
        factToken: latestPresence.factToken,
        authorityDelta,
        hopReceipts,
        stoppedAtActionId: actionId,
        ...(setbackExperience ? { setbackExperience } : {}),
        goal: store.listGoals(input.personaId).find((g) => g.goalId === goal.goalId) ?? null,
      };
      saveGoalExecutionReceipt(db, baseKey, input.personaId, payloadDigest, failedResult);
      return failedResult;
    }

    let finalInput: SubmitIntentInput;
    if (actionId.startsWith("acquire:") || actionId.startsWith("craft:")) {
      finalInput = {
        personaId: input.personaId,
        actionId,
        targetLocationId: arrivedAt,
        expectedFactToken: currentFactToken,
        expectedGeneration: currentGeneration,
        idempotencyKey: `${baseKey}:final`,
        goalId: goal.goalId,
        nowMs: input.nowMs,
        ...(input.nowMs === undefined ? { opportunityId: finalOpp.opportunityId } : {}),
      };
    } else if (matchingOpt) {
      finalInput = {
        personaId: input.personaId,
        opportunityId: finalOpp.opportunityId,
        actionId: matchingOpt.actionId,
        targetLocationId: matchingOpt.targetLocationId,
        targetObjectId: matchingOpt.targetObjectId,
        targetItemId: matchingOpt.targetItemId,
        targetContainerId: matchingOpt.targetContainerId,
        expectedItemRevision: matchingOpt.itemRevision,
        expectedPlacementRevision: matchingOpt.placementRevision,
        expectedContainerRevision: matchingOpt.containerRevision,
        expectedFactToken: currentFactToken,
        expectedGeneration: currentGeneration,
        idempotencyKey: `${baseKey}:final`,
        goalId: goal.goalId,
        ...(actionId.startsWith("use:read:") ? {} : { nowMs: input.nowMs }),
      };
    } else {
      const latestPresence = store.ensurePresence(input.personaId);
      const setbackExperience = recordSetbackAndUpdateGoal(
        "FORBIDDEN_OR_UNKNOWN_TRANSITION",
        arrivedAt,
        input.nowMs ?? Date.now(),
      );
      const failedResult: ExecuteGoalIntentResult = {
        accepted: false,
        replayed: false,
        reasonCode: "FORBIDDEN_OR_UNKNOWN_TRANSITION",
        goalId: goal.goalId,
        finalLocationId: latestPresence.currentLocationId,
        factToken: latestPresence.factToken,
        authorityDelta,
        hopReceipts,
        stoppedAtActionId: actionId,
        ...(setbackExperience ? { setbackExperience } : {}),
        goal: store.listGoals(input.personaId).find((g) => g.goalId === goal.goalId) ?? null,
      };
      saveGoalExecutionReceipt(db, baseKey, input.personaId, payloadDigest, failedResult);
      return failedResult;
    }

    finalActionReceipt = store.submitIntent(finalInput);
    if (!finalActionReceipt.accepted) {
      const latestPresence = store.ensurePresence(input.personaId);
      const setbackExperience = recordSetbackAndUpdateGoal(
        finalActionReceipt.reasonCode,
        latestPresence.currentLocationId,
        input.nowMs ?? Date.now(),
      );
      const failedResult: ExecuteGoalIntentResult = {
        accepted: false,
        replayed: false,
        reasonCode: finalActionReceipt.reasonCode,
        goalId: goal.goalId,
        finalLocationId: latestPresence.currentLocationId,
        factToken: latestPresence.factToken,
        authorityDelta,
        hopReceipts,
        finalActionReceipt,
        stoppedAtActionId: actionId,
        ...(setbackExperience ? { setbackExperience } : {}),
        goal: store.listGoals(input.personaId).find((g) => g.goalId === goal.goalId) ?? null,
      };
      saveGoalExecutionReceipt(db, baseKey, input.personaId, payloadDigest, failedResult);
      return failedResult;
    }

    authorityDelta += finalActionReceipt.authorityDelta;
    currentFactToken = finalActionReceipt.factToken;
  }

  // Reconcile goal completion deterministically from committed evidence
  const reconcileNow = finalActionReceipt?.createdAt ?? input.nowMs ?? Date.now();
  syncDerivedGoals(db, store, input.personaId, undefined, reconcileNow);

  const latestPresence = store.ensurePresence(input.personaId);
  const updatedGoal = store.listGoals(input.personaId).find((g) => g.goalId === goal.goalId) ?? null;

  const successResult: ExecuteGoalIntentResult = {
    accepted: true,
    replayed: false,
    reasonCode: "GOAL_INTENT_EXECUTED",
    goalId: goal.goalId,
    finalLocationId: latestPresence.currentLocationId,
    factToken: latestPresence.factToken,
    authorityDelta,
    hopReceipts,
    ...(finalActionReceipt ? { finalActionReceipt } : {}),
    goal: updatedGoal,
  };
  saveGoalExecutionReceipt(db, baseKey, input.personaId, payloadDigest, successResult);
  return successResult;
}

function saveGoalExecutionReceipt(
  db: DatabaseSync,
  idempotencyKey: string,
  personaId: string,
  payloadDigest: string,
  result: ExecuteGoalIntentResult,
): void {
  db.prepare(
    `INSERT OR IGNORE INTO commit_receipts (idempotency_key, persona_id, payload_digest, receipt_json, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(idempotencyKey, personaId, payloadDigest, JSON.stringify(result), Date.now());
}
