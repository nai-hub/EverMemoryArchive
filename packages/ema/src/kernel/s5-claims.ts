/**
 * @prism-shadow/ema - S5-A Grounded Commitments, Effect Evidence & Outbound Reality Claim Guard
 *
 * Contract: `s5.grounded-actions-items.v1`
 * Zero extra LLM / embedding calls. All checks are deterministic.
 */

import { getLocalTimeParts } from "../activities/quiet-policy.js";
import { evaluateBeverageTemperature } from "./s5-abundance.js";

export type ActorIntentMode = "wish" | "proposal" | "now" | "later" | "no_action";

export interface ActorIntent {
  mode: ActorIntentMode;
  opportunityId: string;
  actionId: string;
  targetLocationId?: string;
  targetItemId?: string;
  targetContainerId?: string;
  targetDayDate?: string;
  windowStartMinute?: number;
  windowEndMinute?: number;
  motivation?: string;
}

export type CommitmentEffectKind =
  | "moved_to"
  | "item_taken"
  | "item_placed"
  | "item_used"
  | "item_acquired"
  | "observed"
  | "activity_completed";

export interface CommitmentRequiredEffect {
  kind: CommitmentEffectKind;
  targetId?: string;
  itemId?: string;
  containerId?: string;
  actionId?: string;
  locationId?: string;
  quantity?: number;
}

export type CommitmentVerificationStatus =
  | "verified_spec"
  | "unverifiable_legacy"
  | "blocked";

export type CommitmentObligationKind =
  | "inspect"
  | "acquire"
  | "move"
  | "take"
  | "place"
  | "use_read"
  | "craft"
  | "visit";

export interface CommitmentSpec {
  commitmentId: string;
  sourceTurnId?: string;
  proposalRevision?: number;
  actorId: string;
  obligationKind: CommitmentObligationKind;
  requiredActionId: string;
  targetLocationId?: string;
  targetItemId?: string;
  targetContainerId?: string;
  sourceScope?: string;
  targetDayDate: string;
  timeZone?: string;
  windowStartMinute?: number;
  windowEndMinute?: number;
  requiredEffects: CommitmentRequiredEffect[];
  verificationStatus?: CommitmentVerificationStatus;
}

export interface ActionEnvelopeStep {
  stepId: string;
  order: number;
  actionId: string;
  primitive: string;
  targetLocationId?: string;
  targetItemId?: string;
  targetContainerId?: string;
  expectedRevision?: number;
  naturalKey: string;
}

export interface ActionEnvelope {
  envelopeId: string;
  taskNaturalKey: string;
  activityId: string;
  commitmentId?: string;
  actorId: string;
  steps: ActionEnvelopeStep[];
  preconditions?: string[];
  expectedFactToken?: string;
  deadlineAtMs?: number;
  createdAt: number;
}

export type EffectEvidenceOutcome =
  | "committed"
  | "rejected"
  | "failed"
  | "result_unknown";

export interface EffectEvidence {
  evidenceId: string;
  worldId: string;
  actorId: string;
  personaId?: string;
  activityId: string;
  stepId: string;
  eventId: string;
  factToken: string;
  actionId: string;
  primitive: string;
  targetRef: string;
  preRevision: number;
  postRevision: number;
  fromRef?: string;
  toRef?: string;
  locationId?: string;
  itemId?: string;
  containerId?: string;
  outcome: EffectEvidenceOutcome;
  occurredAt: number;
}

export type UtteranceClaimKind =
  | "location"
  | "departed"
  | "arrived"
  | "item_held"
  | "item_placed"
  | "item_acquired"
  | "item_used"
  | "action_planned"
  | "action_in_progress"
  | "action_completed"
  | "place_existence";

export interface UtteranceClaim {
  claimId?: string;
  kind: UtteranceClaimKind;
  textSpan: string;
  targetRef?: string;
  tense: "past" | "present" | "planned";
  evidenceRef?: string;
  snapshotFactToken?: string;
  visibleScope?: "public" | "actor_private";
}

export type ClaimRejectionReasonCode =
  | "OK"
  | "CLAIM_UNGROUNDED_PLACE"
  | "CLAIM_UNGROUNDED_ACTION_OR_ITEM"
  | "CLAIM_UNGROUNDED_PLACE_OR_ITEM";

export interface ClaimValidationViolation {
  reasonCode: "CLAIM_UNGROUNDED_PLACE" | "CLAIM_UNGROUNDED_ACTION_OR_ITEM";
  claim: UtteranceClaim;
  detail: string;
}

export interface ClaimValidationResult {
  ok: boolean;
  reasonCode: ClaimRejectionReasonCode;
  violations: ClaimValidationViolation[];
  claimsChecked: UtteranceClaim[];
  safeFallbackText?: string;
}

export interface CommitmentMatchResult {
  matched: boolean;
  status: "fulfilled" | "partial" | "pending" | "unverifiable_legacy" | "blocked";
  verificationStatus: CommitmentVerificationStatus;
  reasonCode: string;
  matchedEffects: CommitmentRequiredEffect[];
  missingEffects: CommitmentRequiredEffect[];
  matchedEvidenceIds: string[];
}

const NON_FULFILLING_PRIMITIVES = new Set(["rest", "no_action"]);
const NON_FULFILLING_ACTION_IDS = new Set(["action:rest", "action:no_action"]);
const STRICT_MATERIAL_OBLIGATIONS = new Set<CommitmentObligationKind>([
  "acquire",
  "take",
  "place",
  "use_read",
  "craft",
]);

function isStrollOrGenericAction(ev: EffectEvidence): boolean {
  const act = (ev.actionId || "").toLowerCase();
  const prim = (ev.primitive || "").toLowerCase();
  return (
    NON_FULFILLING_PRIMITIVES.has(prim) ||
    NON_FULFILLING_ACTION_IDS.has(act) ||
    act === "action:stroll_square" ||
    act.startsWith("interact:") ||
    act.startsWith("evolve:") ||
    prim === "interact" ||
    prim === "evolve" ||
    prim === "stroll"
  );
}

function isEvidenceEligible(spec: CommitmentSpec, ev: EffectEvidence): boolean {
  if (!ev || ev.outcome !== "committed") return false;
  if (!ev.eventId?.trim() || !ev.factToken?.trim()) return false;
  if (ev.worldId !== "default_world" || !ev.evidenceId?.trim() || !ev.activityId?.trim() ||
      !spec.actorId || ev.actorId !== spec.actorId || (ev.personaId !== undefined && ev.personaId !== spec.actorId) ||
      !Number.isSafeInteger(ev.occurredAt)) return false;
  const start = spec.windowStartMinute ?? 0, end = spec.windowEndMinute ?? 1440;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 1440 || start >= end) return false;
  try {
    const local = getLocalTimeParts(ev.occurredAt, spec.timeZone || "Asia/Shanghai");
    if (local.localTimeText.slice(0, 10) !== spec.targetDayDate || local.minuteOfDay < start || local.minuteOfDay >= end) return false;
  } catch {
    return false; // An invalid time zone or instant cannot verify a commitment.
  }
  const prim = (ev.primitive || "").toLowerCase();
  const act = (ev.actionId || "").toLowerCase();
  if (NON_FULFILLING_PRIMITIVES.has(prim) || NON_FULFILLING_ACTION_IDS.has(act)) {
    return false;
  }
  return true;
}

function matchesItemRef(ev: EffectEvidence, expectedItemId: string): boolean {
  const norm = expectedItemId.trim();
  if (!norm) return true;
  if (ev.itemId && ev.itemId === norm) return true;
  if (ev.targetRef && ev.targetRef === norm) return true;
  if (
    ev.actionId === `take:${norm}` ||
    ev.actionId === `place:${norm}` ||
    ev.actionId === `use:read:${norm}` ||
    ev.actionId === `acquire:${norm}` ||
    ev.actionId === `wear:${norm}` ||
    ev.actionId === `takeoff:${norm}` ||
    ev.actionId === `craft:${norm}`
  ) {
    return true;
  }
  return false;
}

function matchesLocationOrTargetRef(ev: EffectEvidence, expectedTarget: string): boolean {
  const norm = expectedTarget.trim();
  if (!norm) return true;
  return (
    ev.toRef === norm ||
    ev.targetRef === norm ||
    ev.containerId === norm ||
    ev.locationId === norm ||
    ev.actionId === `move:${norm}`
  );
}

function doesEvidenceMatchEffect(
  spec: CommitmentSpec,
  effect: CommitmentRequiredEffect,
  ev: EffectEvidence,
): boolean {
  const prim = (ev.primitive || "").toLowerCase();
  const act = (ev.actionId || "").toLowerCase();

  switch (effect.kind) {
    case "moved_to": {
      if (prim !== "move" && !act.startsWith("move:")) return false;
      const target = effect.targetId || effect.locationId || spec.targetLocationId || "";
      if (!target) return false;
      return matchesLocationOrTargetRef(ev, target);
    }

    case "item_taken": {
      if (prim !== "take" && !act.startsWith("take:")) return false;
      const itemId = effect.itemId || effect.targetId || spec.targetItemId || "";
      if (!itemId) return false;
      return matchesItemRef(ev, itemId);
    }

    case "item_placed": {
      if (prim !== "place" && !act.startsWith("place:")) return false;
      const itemId = effect.itemId || spec.targetItemId || "";
      if (itemId && !matchesItemRef(ev, itemId)) return false;
      const target =
        effect.targetId ||
        effect.containerId ||
        spec.targetContainerId ||
        effect.locationId ||
        spec.targetLocationId ||
        "";
      if (target && !matchesLocationOrTargetRef(ev, target)) return false;
      return Boolean(itemId || target);
    }

    case "item_used": {
      if (spec.obligationKind === "use_read") {
        const id = spec.targetItemId;
        if (!id || spec.requiredActionId !== `use:read:${id}` || ev.actionId !== spec.requiredActionId ||
            ev.primitive !== "use:read" || ev.itemId !== id || ev.targetRef !== id ||
            (effect.actionId && effect.actionId !== ev.actionId) || (effect.itemId && effect.itemId !== id) ||
            (effect.targetId && effect.targetId !== id) || (effect.quantity !== undefined && effect.quantity !== 1)) return false;
        return (!spec.targetLocationId || spec.targetLocationId === ev.locationId) &&
          (!effect.locationId || effect.locationId === ev.locationId);
      }
      if (isStrollOrGenericAction(ev) || prim === "move" || act.startsWith("move:")) {
        return false;
      }
      const isUsePrimitive =
        prim === "use" ||
        prim === "use:read" ||
        act.startsWith("use:") ||
        (Boolean(effect.actionId) && act === effect.actionId!.toLowerCase());
      if (!isUsePrimitive) return false;

      const itemId = effect.itemId || effect.targetId || spec.targetItemId || "";
      if (itemId && !matchesItemRef(ev, itemId)) {
        return false;
      }
      const locId = effect.locationId || spec.targetLocationId || "";
      if (locId && ev.locationId !== locId && ev.targetRef !== locId) {
        return false;
      }
      return true;
    }

    case "item_acquired": {
      if (isStrollOrGenericAction(ev) || prim === "move" || act.startsWith("move:")) {
        return false;
      }
      const isAcquire =
        prim === "acquire" ||
        prim === "buy" ||
        prim === "craft" ||
        act.startsWith("acquire:") ||
        act.startsWith("buy:") ||
        act.startsWith("craft:");
      if (!isAcquire) return false;
      const itemId = effect.itemId || effect.targetId || spec.targetItemId || "";
      if (itemId && !matchesItemRef(ev, itemId)) {
        return false;
      }
      return true;
    }

    case "observed": {
      if (prim !== "observe" && !act.startsWith("observe:")) return false;
      const target =
        effect.targetId ||
        effect.itemId ||
        effect.containerId ||
        effect.locationId ||
        spec.targetItemId ||
        spec.targetContainerId ||
        spec.targetLocationId ||
        "";
      if (!target) return true;
      return matchesLocationOrTargetRef(ev, target) || matchesItemRef(ev, target);
    }

    case "activity_completed": {
      if (NON_FULFILLING_PRIMITIVES.has(prim) || NON_FULFILLING_ACTION_IDS.has(act)) {
        return false;
      }
      if (STRICT_MATERIAL_OBLIGATIONS.has(spec.obligationKind)) {
        if (isStrollOrGenericAction(ev) || prim === "move" || act.startsWith("move:")) {
          return false;
        }
      }
      const expectedAction = (effect.actionId || spec.requiredActionId || "").trim().toLowerCase();
      if (!expectedAction || NON_FULFILLING_ACTION_IDS.has(expectedAction)) {
        return false;
      }
      if (
        !expectedAction.startsWith("interact:") &&
        (act.startsWith("interact:") || act.startsWith("evolve:"))
      ) {
        return false;
      }
      if (!expectedAction.startsWith("move:") && (prim === "move" || act.startsWith("move:"))) {
        return false;
      }
      if (act !== expectedAction) {
        return false;
      }
      const locId = effect.locationId || effect.targetId || spec.targetLocationId || "";
      if (locId && ev.locationId !== locId && ev.targetRef !== locId) {
        return false;
      }
      return true;
    }

    default:
      return false;
  }
}

export function matchCommitmentRequiredEffects(
  spec: CommitmentSpec | null | undefined,
  evidences: ReadonlyArray<EffectEvidence>,
): CommitmentMatchResult {
  if (!spec || spec.verificationStatus === "unverifiable_legacy") {
    return {
      matched: false,
      status: "unverifiable_legacy",
      verificationStatus: "unverifiable_legacy",
      reasonCode: "UNVERIFIABLE_LEGACY_COMMITMENT",
      matchedEffects: [],
      missingEffects: spec?.requiredEffects ?? [],
      matchedEvidenceIds: [],
    };
  }

  if (spec.verificationStatus === "blocked") {
    return {
      matched: false,
      status: "blocked",
      verificationStatus: "blocked",
      reasonCode: "COMMITMENT_BLOCKED",
      matchedEffects: [],
      missingEffects: spec.requiredEffects ?? [],
      matchedEvidenceIds: [],
    };
  }

  if (
    !Array.isArray(spec.requiredEffects) ||
    spec.requiredEffects.length === 0 ||
    (spec.obligationKind === "use_read" && !spec.requiredEffects.some(e => e.kind === "item_used")) ||
    (spec.obligationKind === "acquire" && !spec.requiredEffects.some(e => e.kind === "item_acquired")) ||
    (!spec.requiredActionId?.trim() &&
      !spec.targetLocationId?.trim() &&
      !spec.targetItemId?.trim())
  ) {
    return {
      matched: false,
      status: "unverifiable_legacy",
      verificationStatus: "unverifiable_legacy",
      reasonCode: "UNVERIFIABLE_LEGACY_COMMITMENT",
      matchedEffects: [],
      missingEffects: spec.requiredEffects ?? [],
      matchedEvidenceIds: [],
    };
  }

  const eligible = evidences.filter((ev) => isEvidenceEligible(spec, ev));
  // Do not splice different activities into a single composite obligation.
  if (new Set(eligible.map(e => e.activityId)).size > 1) {
    const activities = new Map<string, EffectEvidence[]>();
    for (const e of eligible) {
      if (!activities.has(e.activityId)) activities.set(e.activityId, []);
      activities.get(e.activityId)!.push(e);
    }
    return Array.from(activities.values(), rows => matchCommitmentRequiredEffects(spec, rows))
      .reduce((best, row) => row.matchedEffects.length > best.matchedEffects.length ? row : best);
  }
  const matchedEffects: CommitmentRequiredEffect[] = [];
  const missingEffects: CommitmentRequiredEffect[] = [];
  const matchedEvidenceIds = new Set<string>();
  const matchedEvents = new Set<string>();

  for (const effect of spec.requiredEffects) {
    const found = eligible.find((ev) => !matchedEvents.has(ev.eventId) && !matchedEvidenceIds.has(ev.evidenceId) && doesEvidenceMatchEffect(spec, effect, ev));
    if (found) {
      matchedEffects.push(effect);
      matchedEvidenceIds.add(found.evidenceId);
      matchedEvents.add(found.eventId);
    } else {
      missingEffects.push(effect);
    }
  }

  const matched =
    missingEffects.length === 0 && matchedEffects.length === spec.requiredEffects.length;

  return {
    matched,
    status: matched
      ? "fulfilled"
      : matchedEffects.length > 0
        ? "partial"
        : "pending",
    verificationStatus: "verified_spec",
    reasonCode: matched
      ? "ALL_REQUIRED_EFFECTS_MATCHED"
      : matchedEffects.length > 0
        ? "PARTIAL_EFFECTS_MATCHED"
        : "MISSING_REQUIRED_EFFECTS",
    matchedEffects,
    missingEffects,
    matchedEvidenceIds: [...matchedEvidenceIds],
  };
}

// ---------------------------------------------------------------------------
// Outbound Reality Claim Guard (0 LLM calls, deterministic)
// ---------------------------------------------------------------------------

export type OutboundClaimMode = "controlled_world_turn" | "casual_chat" | "proactive";

export interface ValidateOutboundRealityClaimsInput {
  text?: string;
  bubbles?: ReadonlyArray<string>;
  mode: OutboundClaimMode;
  snapshot?: {
    places?: ReadonlyArray<{ placeId: string; name: string; isPrivate?: boolean }>;
    currentLocation?: { placeId: string; name: string };
    currentLocationId?: string;
    recentEvents?: ReadonlyArray<{
      eventId?: string;
      kind?: string;
      summary?: string;
      locationId?: string;
      factToken?: string;
      occurredAt?: number;
    }>;
    todayEvents?: ReadonlyArray<{
      eventId?: string;
      kind?: string;
      summary?: string;
      locationId?: string;
      factToken?: string;
      occurredAt?: number;
    }>;
    objects?: ReadonlyArray<{
      objectId?: string;
      name?: string;
      placeId?: string;
      stateText?: string;
    }>;
    allPublicObjects?: ReadonlyArray<{
      objectId?: string;
      name?: string;
      placeId?: string;
      stateText?: string;
    }>;
    heldItems?: ReadonlyArray<{
      itemId: string;
      name?: string;
      category?: string;
      definitionRef?: string;
      stateText?: string;
      meta?: Record<string, unknown>;
    }>;
    wornItems?: ReadonlyArray<{
      itemId: string;
      name?: string;
      category?: string;
      definitionRef?: string;
      stateText?: string;
      meta?: Record<string, unknown>;
    }>;
    placeItems?: ReadonlyArray<{
      itemId: string;
      name?: string;
      category?: string;
      placeId?: string;
      containerId?: string;
      definitionRef?: string;
      stateText?: string;
      meta?: Record<string, unknown>;
    }>;
    worldWeather?: {
      condition: string;
      temperature: string;
      summary: string;
      isRainy: boolean;
      isChilly: boolean;
    };
    recentExperiences?: ReadonlyArray<{
      experienceId?: string;
      kind: "setback" | "thought" | "highlight";
      reasonCode?: string;
      placeId?: string;
      sourceEventId?: string;
      summary: string;
      subjectiveNote?: string;
      occurredAt?: number;
    }>;
  };
  recentExperiences?: ReadonlyArray<{
    experienceId?: string;
    kind: "setback" | "thought" | "highlight";
    reasonCode?: string;
    placeId?: string;
    sourceEventId?: string;
    summary: string;
    subjectiveNote?: string;
    occurredAt?: number;
  }>;
  nowMs?: number;
  todayPlanItems?: ReadonlyArray<{
    itemId?: string;
    placeId?: string;
    actionId?: string;
    note?: string;
    status?: string;
    receiptFactToken?: string;
  }>;
  // Internal, actor-authorized facts only; never populated from a model or request body.
  readingFacts?: ReadonlyArray<{ itemId: string; title: string; day: "today" | "yesterday" | "earlier"; current: boolean }>;
  turnEvidences?: ReadonlyArray<EffectEvidence>;
  knownPlaceNames?: ReadonlyArray<string>;
  knownItemNames?: ReadonlyArray<string>;
  observations?: ReadonlyArray<{
    targetRef: string;
    status: string;
    snapshotText?: string;
  }>;
  safeFallbackText?: string;
}

const FICTIONAL_VENUES = [
  "菜市场",
  "海鲜市场",
  "生鲜市场",
  "生鲜超市",
  "水产市场",
  "农贸市场",
  "农贸集市",
  "鱼市场",
  "鱼市",
  "渔市",
  "水产店",
  "海鲜店",
  "海鲜摊",
  "鱼摊",
  "大超市",
  "超市",
  "百货商场",
  "购物中心",
  "商场",
  "便利店",
  "肉铺",
  "水果店",
  "面包店",
  "药店",
  "医院",
  "火车站",
  "高铁站",
  "地铁站",
  "机场",
  "游乐园",
  "电影院",
  "商业街",
  "小吃街",
  "夜市",
  "集市",
];

const PLACE_ALIAS_MAP: Record<string, string[]> = {
  "home-living-room": ["客厅", "家里"],
  "study-desk": ["书房与书桌", "书房", "书桌"],
  kitchen: ["厨房"],
  balcony: ["阳台"],
  bookshop: ["书店", "街角书店"],
  "lighthouse-square": ["灯塔广场", "广场"],
  "seaside-pier": ["海风栈桥", "栈桥"],
  "snow-observatory": ["雪岭观星台", "观星台"],
  "meadow-greenhouse": ["玻璃花房", "花房"],
  "forest-station": ["林间无人站", "无人站"],
  "cat-cafe": ["街角猫咪咖啡馆", "猫咪咖啡馆", "猫咖"],
  "midnight-bakery": ["深夜面包房", "面包房"],
  "corner-market": ["街角小市集", "小市集"],
  "town-park": ["街角公园", "公园"],
  "seaside-cafe": ["海边咖啡馆", "咖啡馆"],
  "place-mxhq0052-d3c403": ["海边咖啡馆", "咖啡馆"],
};

const CONTAINER_ALIAS_MAP: Record<string, string[]> = {
  "container:kitchen:fridge": ["厨房冰箱", "冰箱"],
  "container:study:bookshelf": ["书房书架", "书架"],
  "container:living:vase": ["客厅花瓶", "花瓶"],
  "container:living:entry-rack": ["玄关收纳架", "玄关", "收纳架"],
  "container:study:wardrobe": ["卧室衣柜", "衣柜"],
  "container:bookshop:new-releases": ["新书推荐架", "书架"],
};

const GENERIC_NON_PLACE_WORDS = new Set([
  "家里",
  "屋里",
  "屋内",
  "室内",
  "外面",
  "外头",
  "这里",
  "那里",
  "这儿",
  "那儿",
  "身边",
  "床边",
  "床上",
  "窗边",
  "窗台",
  "门口",
  "门外",
  "心里",
  "梦里",
  "路上",
  "刚才",
  "刚刚",
  "今天",
  "昨天",
  "昨晚",
  "明天",
  "晚上",
  "早上",
  "上午",
  "下午",
  "中午",
  "傍晚",
  "现在",
  "一会",
  "一会儿",
  "一下",
  "看看",
  "逛逛",
  "走走",
  "散步",
  "吹风",
  "买东西",
  "买菜",
]);

const GENERIC_NON_ITEM_WORDS = new Set([
  "一下",
  "一会",
  "一会儿",
  "一点",
  "一些",
  "东西",
  "风",
  "海风",
  "风景",
  "夜景",
  "夜色",
  "晨光",
  "阳光",
  "月光",
  "星星",
  "气",
  "话",
  "手账",
  "主意",
  "消息",
  "约定",
  "手机",
  "感受",
  "心情",
  "时间",
  "功夫",
  "步",
  "口气",
  "单衣",
  "短袖",
  "薄衣服",
  "普通衣服",
]);

const WISH_OR_HYPOTHETICAL_RE =
  /(?:好想|真想|想吃|想买|好想去|想去看看|好希望|真希望|希望|要是|如果|假如|万一|的话|就好了|该多好|梦见|梦到|做梦|梦里|幻想|好馋|有点馋|馋了|真希望能)/;

const UNCERTAINTY_OR_NEGATION_RE =
  /(?:不知道|不清楚|不确定|还不确定|不太确定|没听说|没见过|找不到|没找到|哪里有|哪儿有|哪能买|哪里能买|有没有卖|有没有地方|没有|没去|没买|没拿到|没买到|没取到|没出门|并未|并没有|还没|还未|尚未|不是|不算|不会|可惜不)/;

const FUTURE_INVITE_RE =
  /(?:改天|以后|等以后|哪天|什么时候|要不要|能不能|可以吗|行不行|下次|明天再)/;

const PAST_DAY_RE = /(?:昨晚|昨天|前天|上次|以前|之前|那次)/;

function stripQuotedMentions(clause: string): string {
  let s = clause;
  s = s.replace(
    /(?:说过?|问过?|提到?|写着|听过|叫|叫做|所谓)\s*[“"「『][^”"」』]{0,40}[”"」』]/g,
    " ",
  );
  s = s.replace(
    /[“"「『][^”"」』]{1,40}[”"」』]\s*(?:这个词|这两个字|这几个字|这句话|这种话|这种说法|是什么|在哪里|在哪儿|可不能|不能乱说|不是真的|只是假设)/g,
    " ",
  );
  return s;
}

function splitClauses(segments: string[]): string[] {
  const clauses: string[] = [];
  for (const seg of segments) {
    const cleaned = seg.trim();
    if (!cleaned) continue;
    for (const part of cleaned.split(/[。！？!?\n；;，,]+/)) {
      const trimmed = part.trim();
      if (trimmed) clauses.push(trimmed);
    }
  }
  return clauses;
}

function buildAuthorizedPlaces(input: ValidateOutboundRealityClaimsInput): {
  placeNames: Set<string>;
  placeIds: Set<string>;
  placeIdToNames: Map<string, string[]>;
} {
  const placeNames = new Set<string>();
  const placeIds = new Set<string>();
  const placeIdToNames = new Map<string, string[]>();

  const registerPlace = (placeId: string | undefined, name: string | undefined) => {
    const names: string[] = [];
    if (name?.trim()) {
      const n = name.trim();
      placeNames.add(n);
      names.push(n);
    }
    if (placeId?.trim()) {
      const pid = placeId.trim();
      placeIds.add(pid);
      placeNames.add(pid);
      const aliases = PLACE_ALIAS_MAP[pid];
      if (aliases) {
        for (const a of aliases) {
          placeNames.add(a);
          names.push(a);
        }
      }
    }
    if (placeId?.trim()) {
      placeIdToNames.set(placeId.trim(), names);
    }
  };

  for (const name of input.knownPlaceNames ?? []) {
    if (name.trim()) placeNames.add(name.trim());
  }
  for (const p of input.snapshot?.places ?? []) {
    if (p.isPrivate) continue;
    registerPlace(p.placeId, p.name);
  }
  if (input.snapshot?.currentLocation) {
    registerPlace(
      input.snapshot.currentLocation.placeId,
      input.snapshot.currentLocation.name,
    );
  }
  return { placeNames, placeIds, placeIdToNames };
}

function buildAuthorizedItemTokens(input: ValidateOutboundRealityClaimsInput): Set<string> {
  const tokens = new Set<string>();
  const addItemToken = (raw?: string) => {
    if (!raw?.trim()) return;
    const t = raw.trim();
    tokens.add(t);
    if (t === "item:short-story-book" || t === "obj:short-story-book" || t.includes("短篇")) {
      tokens.add("短篇书");
      tokens.add("短篇集");
      tokens.add("短篇小说");
      tokens.add("书");
    }
    if (t === "obj:window-plant" || t.includes("绿植")) {
      tokens.add("窗台绿植");
      tokens.add("绿植");
    }
    if (t === "obj:journal-book" || t.includes("手账")) {
      tokens.add("手账本");
    }
    if (t === "obj:tea-set" || t.includes("茶")) {
      tokens.add("热茶");
      tokens.add("茶");
    }
  };

  for (const name of input.knownItemNames ?? []) addItemToken(name);
  for (const item of input.snapshot?.heldItems ?? []) {
    addItemToken(item.name);
    addItemToken(item.itemId);
    addItemToken(item.definitionRef);
  }
  for (const item of input.snapshot?.wornItems ?? []) {
    addItemToken(item.name);
    addItemToken(item.itemId);
    addItemToken(item.definitionRef);
  }
  for (const item of input.snapshot?.placeItems ?? []) {
    addItemToken(item.name);
    addItemToken(item.itemId);
    addItemToken(item.definitionRef);
  }
  for (const obj of input.snapshot?.objects ?? []) {
    addItemToken(obj.name);
    addItemToken(obj.objectId);
  }
  for (const obj of input.snapshot?.allPublicObjects ?? []) {
    addItemToken(obj.name);
    addItemToken(obj.objectId);
  }
  return tokens;
}

function isKnownPlaceName(
  candidate: string,
  authorized: ReturnType<typeof buildAuthorizedPlaces>,
): boolean {
  const clean = candidate.trim();
  if (!clean || GENERIC_NON_PLACE_WORDS.has(clean)) return true;
  if (authorized.placeNames.has(clean) || authorized.placeIds.has(clean)) {
    return true;
  }
  for (const known of authorized.placeNames) {
    if (known.length >= 2 && (clean === known || known.includes(clean) || clean.includes(known))) {
      return true;
    }
  }
  return false;
}

function cleanExtractedPlace(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:了|过|着|到|在)+/, "")
    .replace(
      /(?:的路上|买东西|买菜|买鱼|散步|吹风|看风景|逛逛|看看|那边|那里|这里|里|上|边|了|呢|吧|啊|呀)+$/g,
      "",
    )
    .trim();
}

function cleanExtractedItem(raw: string): string {
  return raw
    .trim()
    .replace(
      /^(?:一条|一块|一份|一些|几块|一盒|一本|一张|一瓶|一杯|一壶|那本|这本|那条|这条|新鲜的|刚买的|刚摘的)+/,
      "",
    )
    .replace(/(?:的路上|回来|回去|过来|过去|下来|起来|放在|放到|带到|了|呢|吧|啊|呀)+$/g, "")
    .trim();
}

function textMatchesItem(text: string, itemText: string): boolean {
  if (!text || !itemText) return false;
  const isRawSalmon = (s: string) => s.includes("新鲜三文鱼") || s.includes("src:market:salmon");
  const isCookedSalmon = (s: string) => s.includes("香煎三文鱼") || s.includes("pan-seared-salmon");
  if ((isRawSalmon(text) && isCookedSalmon(itemText)) || (isCookedSalmon(text) && isRawSalmon(itemText))) {
    return false;
  }
  const isTeaLeaf = (s: string) => s.includes("乌龙茶叶") || s.includes("茶叶") || s.includes("oolong-tea");
  const isBrewedTea = (s: string) => s.includes("热乌龙茶") || s.includes("hot-tea");
  if ((isTeaLeaf(text) && isBrewedTea(itemText)) || (isBrewedTea(text) && isTeaLeaf(itemText))) {
    return false;
  }
  const isRawMilk = (s: string) => s.includes("鲜牛奶") || s.includes("src:market:milk");
  const isWarmMilk = (s: string) => s.includes("温牛奶") || s.includes("热牛奶") || s.includes("温热牛奶") || s.includes("warm-milk");
  if ((isRawMilk(text) && isWarmMilk(itemText)) || (isWarmMilk(text) && isRawMilk(itemText))) {
    return false;
  }
  if (text.includes(itemText)) return true;
  if (
    (itemText.includes("短篇") || itemText.includes("short-story-book")) &&
    (text.includes("短篇") || text.includes("short-story-book"))
  ) {
    return true;
  }
  if (
    (itemText.includes("热乌龙茶") || itemText.includes("hot-tea")) &&
    (text.includes("热乌龙茶") || text.includes("乌龙茶") || text.includes("hot-tea") || text.includes("热茶"))
  ) {
    return true;
  }
  if (
    !isTeaLeaf(text) &&
    !isTeaLeaf(itemText) &&
    (itemText.includes("茶") || itemText.includes("tea")) &&
    (text.includes("茶") || text.includes("brew_tea") || text.includes("tea-set"))
  ) {
    return true;
  }
  if (itemText.includes("咖啡") && (text.includes("咖啡") || text.includes("coffee"))) return true;
  if (itemText.includes("面包") && (text.includes("面包") || text.includes("bake_bread"))) return true;
  if (
    (itemText.includes("绿植") || itemText.includes("window-plant")) &&
    (text.includes("绿植") || text.includes("window-plant"))
  ) {
    return true;
  }
  if (
    (itemText.includes("手账") || itemText.includes("journal-book")) &&
    (text.includes("手账") || text.includes("journal-book"))
  ) {
    return true;
  }
  if ((itemText.includes("三文鱼") || itemText.includes("salmon")) && (text.includes("三文鱼") || text.includes("salmon"))) return true;
  if ((itemText.includes("牛奶") || itemText.includes("鲜奶") || itemText.includes("milk")) && (text.includes("牛奶") || text.includes("鲜奶") || text.includes("milk"))) return true;
  if ((itemText.includes("乌龙") || itemText.includes("oolong")) && (text.includes("乌龙") || text.includes("oolong"))) return true;
  if ((itemText.includes("牛角面包") || itemText.includes("可颂") || itemText.includes("croissant")) && (text.includes("牛角面包") || text.includes("可颂") || text.includes("croissant"))) return true;
  if ((itemText.includes("热可可") || itemText.includes("可可") || itemText.includes("hot-cocoa")) && (text.includes("热可可") || text.includes("可可") || text.includes("hot-cocoa"))) return true;
  if ((itemText.includes("草莓蛋糕") || itemText.includes("蛋糕") || itemText.includes("cake")) && (text.includes("草莓蛋糕") || text.includes("蛋糕") || text.includes("cake"))) return true;
  if ((itemText.includes("洋甘菊") || itemText.includes("鲜花") || itemText.includes("chamomile")) && (text.includes("洋甘菊") || text.includes("鲜花") || text.includes("chamomile"))) return true;
  if ((itemText.includes("海风散文集") || itemText.includes("seabreeze-essays")) && (text.includes("海风散文集") || text.includes("seabreeze-essays"))) return true;
  if ((itemText.includes("冬夜星图手记") || itemText.includes("star-atlas-notes")) && (text.includes("冬夜星图手记") || text.includes("star-atlas-notes"))) return true;
  if ((itemText.includes("植物与茶") || itemText.includes("botanical-tea")) && (text.includes("植物与茶") || text.includes("botanical-tea"))) return true;
  if ((itemText.includes("风衣") || itemText.includes("trench-coat") || itemText === "外套") && (text.includes("风衣") || text.includes("trench-coat") || text === "外套")) return true;
  if ((itemText.includes("开衫") || itemText.includes("knit-cardigan") || itemText === "外套") && (text.includes("开衫") || text.includes("knit-cardigan") || text === "外套")) return true;
  if ((itemText.includes("雨伞") || itemText.includes("长柄伞") || itemText.includes("clear-umbrella") || itemText.includes("umbrella") || itemText === "伞") && (text.includes("雨伞") || text.includes("长柄伞") || text.includes("clear-umbrella") || text.includes("umbrella") || text === "伞")) return true;
  return false;
}

// S5 has no transaction primitive. A take, craft, generic acquisition, observation or
// even a purported "buy" event cannot attest a purchase. Check the predicate itself:
// a missing object is an unresolved claim, not a reason to discard the assertion.
function purchaseClaims(input: ValidateOutboundRealityClaimsInput): UtteranceClaim[] {
  const claims: UtteranceClaim[] = [];
  // Reassemble split predicates (and split negations) before classifying them. A caller
  // may also provide the same complete text alongside the transport bubbles.
  const texts = new Set([input.text ?? "", (input.bubbles ?? []).join("")]);
  for (const text of texts) {
    const compact = stripQuotedMentions(text.replace(/[\s\u200b-\u200d\ufeff]/g, ""));
    for (const part of compact.matchAll(/[^。！？!?；;，,]+[？?]?/g)) {
      const clause = part[0];
      // An announced procurement trip is itself a factual commitment, even before a
      // purchase is claimed. Moving to a real place does not authorize this purpose.
      const trip = /^(?:[（(]?(?:那|好|嗯|行|现在|马上|这就|等我|让我|我们|我|咱们|就|先|正|正在|准备好|已经|要|出去|出门|动身|出发|打算){0,8})(?:去|前往|赶往|到|出去|出门)(?:[^买。！？?]{0,16}?(?:市场|超市|菜场|商店|鱼铺|码头|店里|镇上))?(?:去|给你|帮你|采购|购)?买(?!不到)/.test(clause);
      if (trip && !/[？?]$|(?:吗|么|的话|就好了|该多好)[呀呢啊]?$/.test(clause)) {
        claims.push({ kind: "item_acquired", textSpan: clause, tense: "present" });
        continue;
      }
      const verbs = clause.matchAll(/买到|买回(?:来|去)?|买下|买好|买完|买了|买过|购入|购买了|(?<=刚|已|已经|终于)购?买(?:的|啦|了)?|正在买/g);
      let start = 0;
      for (const verb of verbs) {
        const prefix = clause.slice(Math.max(start, verb.index - 64), verb.index).split(/但是|但|不过|可是|然而|其实|所以|结果|却|而是/).pop()!;
        start = verb.index + verb[0].length;
        const suffix = clause.slice(start, start + 64);
        if (/[？?]$|(?:吗|么|没有|没)[呀呢啊]?$/.test(clause) ||
            /(?:不知道|不清楚|不太?确定|没法确定|是否|是不是|有没有|可能|也许|好像|或许|不敢说|不能说|梦见|梦到|梦里|幻想|假如|如果|要是|希望|万一)/.test(prefix) ||
            /(?:没|未|没有|并非|不是|不会|不能|不曾|不一定|别|想|打算|准备|想要|想去|可以|能|才能|要去|打算去)(?:真的|已经|成功|顺利|去|再|也|就|还|实际出门或|能|能够){0,4}(?:把.{1,12})?$/.test(prefix) ||
            /(?:的话|就好了|该多好|才好)/.test(suffix)) continue;
        const after = cleanExtractedItem(suffix.replace(/^[了过的]/, "").replace(/[啦哟哦喽~～！）)]+$/, "").slice(0, 16));
        const before = prefix.replace(/(?:我|咱们|我们|已经|刚|终于|总算|也|都|早就|已|才|成功|今天|昨天|把|给你|帮你|[（(])+$/g, "")
          .replace(/^(?:我|我们|今天|昨天|已经|刚|终于|把|给你|帮你|[（(])+/, "");
        const target = after || cleanExtractedItem(before);
        claims.push({ kind: "item_acquired", textSpan: clause,
          ...(target && !GENERIC_NON_ITEM_WORDS.has(target) ? { targetRef: target } : {}),
          tense: /正在买/.test(verb[0]) ? "present" : "past" });
      }
    }
  }
  return claims;
}

// An item use proves a session, never completion, page numbers or chapters. Reassemble
// transport chunks before scanning; guard assertions, not plans, questions or quotations.
function checkReadingClaims(
  input: ValidateOutboundRealityClaimsInput,
  checked: UtteranceClaim[], violations: ClaimValidationViolation[],
) {
  const texts = new Set([input.text ?? "", (input.bubbles ?? []).join("")]);
  for (const text of texts) {
    const compact = stripQuotedMentions(text.replace(/[\s\u200b-\u200d\ufeff]/g, ""));
    for (const part of compact.matchAll(/[^。！？!?；;，,]+[？?]?/g)) {
      const clause = part[0];
      if (/[？?]$|(?:吗|么|没有|了吗)[呀呢啊]?$/.test(clause)) continue;
      for (const verb of clause.matchAll(/(?:正在|正|还在|现在在|我在)(?:阅读|读|看)(?!完)|(?:阅读|读|看|翻)(?:完(?:了|啦)?|过了?|到了?|了)|(?:刚刚?|已经|之前|昨天|今天)读(?!完|过|到|了)/g)) {
        const before = clause.slice(0, verb.index), after = clause.slice(verb.index + verb[0].length);
        const local = before.split(/但是|不过|其实|然后|而且|却|但/).at(-1)!;
        if (WISH_OR_HYPOTHETICAL_RE.test(local) || FUTURE_INVITE_RE.test(local) ||
            /(?:想|打算|准备|可以|能|没|没有|并未|还未|未|别|不要|不敢|不确定|未确认|不能确认|不知|等我|等|要|希望|争取|你|他|她|对方|听说|据说)(?:我|自己|再|已经|也|刚刚?|把(?:这本|那本)?(?:书|短篇集|《[^》]+》))?$/.test(local) ||
            /^(?:的话|以后|之后|再|就|才能)/.test(after)) continue;
        const subject = after.match(/^(?:了)?(?:这本|那本|一本|整本|那部|这部)?(?:《([^》]+)》|(海风散文集|冬夜星图手记|植物与茶|短篇集|短篇书|短篇小说|书(?!信|评|店|桌|架|法|房)))/) ??
          before.match(/(?:《([^》]+)》|(海风散文集|冬夜星图手记|植物与茶|短篇集|短篇书|短篇小说|这本书|那本书|整本书))(?:我|已经|终于|刚刚?|也|都|又|才|昨天|今天|还在|给|早就|快要|快|就|一口气)*$/);
        const title = subject?.[1] ?? subject?.[2];
        const progress = /^(?:第)?[一二三四五六七八九十百千两几零〇\d]+(?:页|章|节|回|篇)/.test(after);
        const finished = verb[0].includes("完");
        // A film, message or letter is not the household book. An omitted object in
        // “我读完了” is still a claim, even if there is no visible book.
        if (!title && !(verb[0].includes("读") && (progress || (finished && /^[啊呀啦呢了）)]*$/.test(after))))) continue;
        const current = /^(?:正在|正|还在|现在在|我在)/.test(verb[0]);
        const claim: UtteranceClaim = { kind: "item_used", textSpan: clause, targetRef: title, tense: current ? "present" : "past" };
        checked.push(claim);
        const facts = (input.readingFacts ?? []).filter(f => title === f.title ||
          (f.itemId === "item:short-story-book" && (title === "短篇书" || title === "短篇小说")) ||
          (title !== undefined && /^(?:这本|那本|整本)?书$/.test(title)));
        const unambiguous = new Set(facts.map(f => f.itemId)).size === 1;
        const valid = !finished && !progress && unambiguous && facts.some(f => {
          if (current && !f.current) return false;
          if (/昨天|昨晚/.test(before)) return f.day === "yesterday";
          if (/今天|刚才|刚刚|刚$|今晚/.test(before)) return f.day === "today";
          return !/前天|上周|上个月|去年/.test(before);
        });
        if (!valid) violations.push({ reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM", claim,
          detail: finished || progress ? "阅读记录不能证明已读完或具体页章。" : "缺少对应的可见阅读实证。" });
      }
    }
  }
}

export function validateOutboundRealityClaims(
  input: ValidateOutboundRealityClaimsInput,
): ClaimValidationResult {
  const segments: string[] = [];
  if (input.text?.trim()) segments.push(input.text);
  for (const b of input.bubbles ?? []) {
    if (b?.trim()) segments.push(b);
  }

  if (segments.length === 0) {
    return { ok: true, reasonCode: "OK", violations: [], claimsChecked: [] };
  }

  const authorized = buildAuthorizedPlaces(input);
  const authorizedItems = buildAuthorizedItemTokens(input);
  const committedTurnEvidences = (input.turnEvidences ?? []).filter(
    (ev) => ev && ev.outcome === "committed",
  );
  const todayEvents = input.snapshot?.todayEvents ?? [];
  const recentEvents = input.snapshot?.recentEvents ?? [];
  const planItems = input.todayPlanItems ?? [];
  const heldItems = input.snapshot?.heldItems ?? [];
  const wornItems = input.snapshot?.wornItems ?? [];
  const placeItems = input.snapshot?.placeItems ?? [];
  const hasExplicitWornSnapshot = Array.isArray(input.snapshot?.wornItems);
  const evalNowMs = input.nowMs ?? Date.now();
  // Subjective thoughts ("thought") are NEVER factual evidence and MUST NOT ground any claim.
  const factualExperiences = [
    ...(input.snapshot?.recentExperiences ?? []),
    ...(input.recentExperiences ?? []),
  ].filter((exp) => exp && (exp.kind === "setback" || exp.kind === "highlight"));

  const clauses = splitClauses(segments);
  const violations: ClaimValidationViolation[] = [];
  const claimsChecked = purchaseClaims(input);
  for (const claim of claimsChecked) {
    violations.push({ reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM", claim,
      detail: "S5 未实现交易，不能确认购买事实。" });
  }

  checkReadingClaims(input, claimsChecked, violations);

  const hasGroundedEventForPlace = (
    placeCandidate: string,
    allowRecent: boolean,
  ): boolean => {
    const events = allowRecent ? [...todayEvents, ...recentEvents] : todayEvents;
    for (const ev of committedTurnEvidences) {
      const names = ev.locationId
        ? authorized.placeIdToNames.get(ev.locationId) ?? [ev.locationId]
        : [];
      if (
        names.some((n) => n.includes(placeCandidate) || placeCandidate.includes(n)) ||
        (ev.toRef &&
          (ev.toRef === placeCandidate ||
            (authorized.placeIdToNames.get(ev.toRef) ?? []).some((n) =>
              n.includes(placeCandidate),
            )))
      ) {
        return true;
      }
    }
    for (const ev of events) {
      const sum = ev.summary || "";
      const locNames = ev.locationId
        ? authorized.placeIdToNames.get(ev.locationId) ?? [ev.locationId]
        : [];
      if (
        sum.includes(placeCandidate) ||
        locNames.some((n) => n.includes(placeCandidate) || placeCandidate.includes(n))
      ) {
        return true;
      }
    }
    for (const plan of planItems) {
      if (plan.status === "completed" && plan.receiptFactToken && plan.placeId) {
        const matchedEv = recentEvents.find(
          (ev) => ev.factToken && ev.factToken === plan.receiptFactToken,
        );
        if (matchedEv) {
          const names = authorized.placeIdToNames.get(plan.placeId) ?? [plan.placeId];
          if (names.some((n) => n.includes(placeCandidate) || placeCandidate.includes(n))) {
            return true;
          }
        }
      }
    }
    for (const exp of factualExperiences) {
      const sum = exp.summary || "";
      const locNames = exp.placeId
        ? authorized.placeIdToNames.get(exp.placeId) ?? [exp.placeId]
        : [];
      if (
        sum.includes(placeCandidate) ||
        locNames.some((n) => n.includes(placeCandidate) || placeCandidate.includes(n))
      ) {
        return true;
      }
    }
    return false;
  };

  const hasAnyCommittedMovementOrActivity = (allowRecent: boolean): boolean => {
    for (const plan of planItems) {
      if (
        plan.status === "completed" &&
        plan.receiptFactToken &&
        plan.actionId !== "action:rest" &&
        plan.actionId !== "action:no_action" &&
        recentEvents.some((ev) => ev.factToken && ev.factToken === plan.receiptFactToken)
      ) {
        return true;
      }
    }
    if (
      committedTurnEvidences.some(
        (ev) =>
          ev.primitive !== "rest" &&
          ev.primitive !== "no_action" &&
          ev.actionId !== "action:rest" &&
          ev.actionId !== "action:no_action",
      )
    ) {
      return true;
    }
    const events = allowRecent ? [...todayEvents, ...recentEvents] : todayEvents;
    return events.some((ev) => ev.kind !== "rest" && ev.kind !== "no_action");
  };

  const itemNameById = new Map<string, string>();
  for (const it of [...heldItems, ...wornItems, ...placeItems]) {
    if (it.itemId && it.name) itemNameById.set(it.itemId, it.name);
  }
  const evMatchesItemPhrase = (ev: EffectEvidence, itemPhrase: string): boolean => {
    const mappedName = ev.itemId ? itemNameById.get(ev.itemId) : undefined;
    return (
      textMatchesItem(ev.targetRef || "", itemPhrase) ||
      textMatchesItem(ev.itemId || "", itemPhrase) ||
      textMatchesItem(ev.actionId || "", itemPhrase) ||
      Boolean(mappedName && textMatchesItem(mappedName, itemPhrase))
    );
  };
  const containerMatchesHint = (containerId: string | undefined, hint: string): boolean => {
    if (!containerId) return false;
    if (containerId.includes(hint) || hint.includes(containerId)) return true;
    const aliases = CONTAINER_ALIAS_MAP[containerId];
    return Boolean(aliases && aliases.some((a) => a.includes(hint) || hint.includes(a)));
  };

  const isAtCurrentLocation = (placeCandidate: string): boolean => {
    const curLoc = input.snapshot?.currentLocation;
    if (!curLoc) return false;
    const names = authorized.placeIdToNames.get(curLoc.placeId) ?? [curLoc.name, curLoc.placeId];
    return names.some((n) => n.includes(placeCandidate) || placeCandidate.includes(n));
  };

  const isItemUseGrounded = (
    itemPhrase: string,
    expectedPrefixes: ReadonlyArray<string>,
    allowRecent: boolean,
  ): boolean => {
    for (const ev of committedTurnEvidences) {
      const prim = (ev.primitive || "").toLowerCase();
      const act = (ev.actionId || "").toLowerCase();
      const matchesPrim = expectedPrefixes.some((p) => prim === p || act.startsWith(`${p}:`));
      if (matchesPrim && evMatchesItemPhrase(ev, itemPhrase)) {
        return true;
      }
    }
    const events = allowRecent ? [...todayEvents, ...recentEvents] : todayEvents;
    for (const ev of events) {
      if (ev.kind !== "item_used" && ev.kind !== "item_placed" && ev.kind !== "activity_completed") continue;
      if (ev.kind === "item_placed" && !expectedPrefixes.includes("use:arrange_flower")) continue;
      const sum = ev.summary || "";
      if (textMatchesItem(sum, itemPhrase)) {
        return true;
      }
    }
    return false;
  };

  const isItemGrounded = (
    itemPhrase: string,
    verbKind: "acquire" | "craft" | "hold" | "place" | "present_at" | "wear" | "takeoff",
    targetPlaceHint: string | undefined,
    allowRecent: boolean,
  ): boolean => {
    for (const ev of committedTurnEvidences) {
      const prim = (ev.primitive || "").toLowerCase();
      const act = (ev.actionId || "").toLowerCase();
      if (
        prim === "rest" ||
        prim === "no_action" ||
        act === "action:rest" ||
        act === "action:no_action"
      ) {
        continue;
      }
      if (verbKind === "acquire") {
        if (
          (prim === "acquire" ||
            prim === "craft" ||
            act.startsWith("acquire:") ||
            act.startsWith("craft:")) &&
          evMatchesItemPhrase(ev, itemPhrase)
        ) {
          return true;
        }
      } else if (verbKind === "craft") {
        if ((prim === "craft" || act.startsWith("craft:")) && evMatchesItemPhrase(ev, itemPhrase)) {
          return true;
        }
      } else if (verbKind === "wear") {
        if ((prim === "wear" || act.startsWith("wear:")) && evMatchesItemPhrase(ev, itemPhrase)) {
          return true;
        }
      } else if (verbKind === "takeoff") {
        if ((prim === "takeoff" || act.startsWith("takeoff:")) && evMatchesItemPhrase(ev, itemPhrase)) {
          return true;
        }
      } else if (verbKind === "place") {
        if (
          (prim === "place" || act.startsWith("place:")) &&
          evMatchesItemPhrase(ev, itemPhrase) &&
          (!targetPlaceHint ||
            matchesLocationOrTargetRef(ev, targetPlaceHint) ||
            containerMatchesHint(ev.containerId, targetPlaceHint) ||
            (ev.locationId &&
              (authorized.placeIdToNames.get(ev.locationId) ?? []).some((n) =>
                n.includes(targetPlaceHint),
              )))
        ) {
          return true;
        }
      } else if (verbKind === "hold") {
        if (
          (prim === "take" || prim === "acquire" || act.startsWith("take:") || act.startsWith("acquire:")) &&
          evMatchesItemPhrase(ev, itemPhrase)
        ) {
          const hasExplicitHeldSnapshot = Array.isArray(input.snapshot?.heldItems);
          const stillHeld =
            !hasExplicitHeldSnapshot ||
            heldItems.some(
              (it) =>
                textMatchesItem(it.name || "", itemPhrase) ||
                textMatchesItem(it.itemId, itemPhrase),
            );
          if (stillHeld) return true;
        }
      } else {
        if (
          textMatchesItem(ev.targetRef || "", itemPhrase) ||
          textMatchesItem(ev.itemId || "", itemPhrase) ||
          textMatchesItem(act, itemPhrase)
        ) {
          return true;
        }
      }
    }

    const hasExplicitHeldSnapshot = Array.isArray(input.snapshot?.heldItems);
    const hasExplicitPlaceItemsSnapshot = Array.isArray(input.snapshot?.placeItems);
    const isCurrentlyHeldBySnapshot = heldItems.some(
      (it) =>
        textMatchesItem(it.name || "", itemPhrase) ||
        textMatchesItem(it.itemId, itemPhrase),
    );

    if (verbKind === "hold") {
      if (isCurrentlyHeldBySnapshot) {
        return true;
      }
      if (hasExplicitHeldSnapshot) {
        return false;
      }
    }

    if (verbKind === "wear") {
      const wornMatch = wornItems.some(
        (it) =>
          textMatchesItem(it.name || "", itemPhrase) ||
          textMatchesItem(it.itemId, itemPhrase) ||
          textMatchesItem(it.definitionRef || "", itemPhrase),
      );
      if (wornMatch) return true;
      if (hasExplicitWornSnapshot && targetPlaceHint === "wearing_now") {
        return false;
      }
    }

    if (verbKind === "present_at" || verbKind === "place") {
      const matchingPlaceItem = placeItems.find(
        (it) =>
          textMatchesItem(it.name || "", itemPhrase) ||
          textMatchesItem(it.itemId, itemPhrase),
      );
      if (matchingPlaceItem) {
        if (!targetPlaceHint) return true;
        const pNames = matchingPlaceItem.placeId
          ? authorized.placeIdToNames.get(matchingPlaceItem.placeId) ?? [matchingPlaceItem.placeId]
          : [];
        if (
          pNames.some((n) => n.includes(targetPlaceHint) || targetPlaceHint.includes(n)) ||
          containerMatchesHint(matchingPlaceItem.containerId, targetPlaceHint)
        ) {
          return true;
        }
      }
      if (verbKind === "present_at" && !isCurrentlyHeldBySnapshot) {
        const allObjs = [
          ...(input.snapshot?.objects ?? []),
          ...(input.snapshot?.allPublicObjects ?? []),
        ];
        const objMatch = allObjs.find((o) =>
          textMatchesItem(o.name || "", itemPhrase),
        );
        if (objMatch) {
          if (!targetPlaceHint) return true;
          const pNames = objMatch.placeId
            ? authorized.placeIdToNames.get(objMatch.placeId) ?? [objMatch.placeId]
            : [];
          if (pNames.some((n) => n.includes(targetPlaceHint) || targetPlaceHint.includes(n))) {
            return true;
          }
        }
      }
    }

    const events = allowRecent ? [...todayEvents, ...recentEvents] : todayEvents;
    for (const ev of events) {
      if (ev.kind === "presence_moved" || ev.kind === "rest" || ev.kind === "no_action") {
        continue;
      }
      const sum = ev.summary || "";
      if (textMatchesItem(sum, itemPhrase)) {
        if (verbKind === "craft") {
          if (ev.kind === "item_crafted") return true;
          continue;
        }
        if (verbKind === "wear") {
          if (ev.kind === "item_worn") return true;
          continue;
        }
        if (verbKind === "takeoff") {
          if (ev.kind === "item_taken_off") return true;
          continue;
        }
        if (verbKind === "place") {
          // Do not allow use:read / take events to masquerade as item placement when held or unplaced
          const looksLikePlaceEvent =
            ev.kind === "item_placed" ||
            ev.kind === "place" ||
            /(?:放到|放在了|放在|放回|摆在)/.test(sum);
          if (!looksLikePlaceEvent) continue;
          if (hasExplicitHeldSnapshot && isCurrentlyHeldBySnapshot && !allowRecent) {
            continue;
          }
          if (targetPlaceHint) {
            const locNames = ev.locationId
              ? authorized.placeIdToNames.get(ev.locationId) ?? [ev.locationId]
              : [];
            if (
              sum.includes(targetPlaceHint) ||
              locNames.some((n) => n.includes(targetPlaceHint))
            ) {
              return true;
            }
            continue;
          }
          return true;
        }
        if (verbKind === "present_at") {
          if (hasExplicitHeldSnapshot && isCurrentlyHeldBySnapshot) {
            continue;
          }
          if (hasExplicitPlaceItemsSnapshot) {
            // When authoritative placeItems snapshot is supplied, rely on placeItems/objects rather than stale events
            continue;
          }
        }
        return true;
      }
    }

    return false;
  };

  for (const rawClause of clauses) {
    const clause = stripQuotedMentions(rawClause);
    const hasWishOrHypothetical = WISH_OR_HYPOTHETICAL_RE.test(clause);
    const hasNegationOrUncertainty = UNCERTAINTY_OR_NEGATION_RE.test(clause);
    const hasFutureInvite = FUTURE_INVITE_RE.test(clause);
    const isPastDay = PAST_DAY_RE.test(clause);

    if (hasWishOrHypothetical || hasNegationOrUncertainty) {
      continue;
    }

    // 1. Fictional / unregistered venue check
    let placeFlaggedInClause = false;
    for (const venue of FICTIONAL_VENUES) {
      if (clause.includes(venue) && !isKnownPlaceName(venue, authorized)) {
        const claim: UtteranceClaim = {
          kind: "place_existence",
          textSpan: rawClause,
          targetRef: venue,
          tense: hasFutureInvite ? "planned" : isPastDay ? "past" : "present",
        };
        claimsChecked.push(claim);
        violations.push({
          reasonCode: "CLAIM_UNGROUNDED_PLACE",
          claim,
          detail: `声称未注册地点「${venue}」`,
        });
        placeFlaggedInClause = true;
        break;
      }
    }

    if (!placeFlaggedInClause) {
      const travelMatches = clause.matchAll(
        /(?:去了|刚去|刚刚去|已经去|来到|刚到|已到|到达|抵达|回到|身在|正在前往|前往|赶往|动身去|出门去|在去|正在去|已经在|现在在|刚在|刚才在)\s*([^\s，。！？；,!?\n]{2,14})/g,
      );
      for (const m of travelMatches) {
        const extracted = cleanExtractedPlace(m[1] || "");
        if (!extracted || extracted.length < 2) continue;
        if (isKnownPlaceName(extracted, authorized)) continue;
        const looksLikePlace =
          /(?:市场|超市|商场|商店|店|馆|厅|站|场|园|街|港|铺|摊|屋|房|室|台|桥|山|林|码头|广场|中心)$/.test(
            extracted,
          );
        if (looksLikePlace) {
          const claim: UtteranceClaim = {
            kind: "location",
            textSpan: rawClause,
            targetRef: extracted,
            tense: isPastDay ? "past" : "present",
          };
          claimsChecked.push(claim);
          violations.push({
            reasonCode: "CLAIM_UNGROUNDED_PLACE",
            claim,
            detail: `声称未注册地点「${extracted}」`,
          });
          placeFlaggedInClause = true;
          break;
        }
      }
    }

    // Skip further action/item checks if pure future invite without claiming active departure or completion
    const hasActiveDepartureOrDone =
      /(?:已经|刚|刚刚|终于|正在|正前往|正在去|在路上|已到|买到|拿到|取得|取到|做好|放到|带到|吃掉|吃完|喝掉|喝完|插进|插好)/.test(clause);
    if (hasFutureInvite && !hasActiveDepartureOrDone) {
      continue;
    }

    // 2. Claimed item acquisition / holding / placing / reading
    let actionOrItemFlagged = false;

    const craftRe =
      /(?:已经|刚|刚刚|刚才|终于)?(?:做好|煮好|煎好|烤好|泡好|冲好|温好|热好|泡了一壶|泡了一杯|泡了|煎了|煮了|温了)(?:了|着|过)?(?:一壶|一杯|一份|一条|一块)?([^\s，。！？；,!?\n]{1,16})/;
    const craftMatch = craftRe.exec(clause);
    if (craftMatch && !/(?:想|打算|准备|要|可以|能|没|别|不要|记得|你|他|她)/.test(clause.slice(0, craftMatch.index + 2))) {
      const itemPhrase = cleanExtractedItem(craftMatch[1] || "");
      if (itemPhrase && !GENERIC_NON_ITEM_WORDS.has(itemPhrase)) {
        const claim: UtteranceClaim = {
          kind: "item_acquired",
          textSpan: rawClause,
          targetRef: itemPhrase,
          tense: isPastDay ? "past" : "present",
        };
        claimsChecked.push(claim);
        if (!isItemGrounded(itemPhrase, "craft", undefined, isPastDay)) {
          violations.push({
            reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
            claim,
            detail: `缺少真实制作实证「${itemPhrase}」`,
          });
          actionOrItemFlagged = true;
        }
      }
    }

    if (!actionOrItemFlagged) {
      const acquireRe =
        /(?:已经|刚|刚刚|终于|顺便|顺手|去|在.{0,8})?(?:拿到|拿回|取得|取到|取回|领到|剪了|剪到|采了)(?:了|着|过)?([^\s，。！？；,!?\n]{1,16})/;
      const acqMatch = acquireRe.exec(clause);
      if (acqMatch) {
        const itemPhrase = cleanExtractedItem(acqMatch[1] || "");
        if (itemPhrase && !GENERIC_NON_ITEM_WORDS.has(itemPhrase)) {
          const claim: UtteranceClaim = {
            kind: "item_acquired",
            textSpan: rawClause,
            targetRef: itemPhrase,
            tense: isPastDay ? "past" : "present",
          };
          claimsChecked.push(claim);
          if (!isItemGrounded(itemPhrase, "acquire", undefined, isPastDay)) {
            violations.push({
              reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
              claim,
              detail: `缺少实证支撑的获取/完成声明「${itemPhrase}」`,
            });
            actionOrItemFlagged = true;
          }
        }
      }
    }

    if (!actionOrItemFlagged) {
      // Purchase predicates have already been classified with their modality above.
      const holdOrBuyRe =
        /(?:手里|手上)?(?:正|正在|已经|刚)?(?:提着|拎着|拿着|抱着|带着|在买(?!到|回|下|好|完|了|过)|去买(?!到|回|下|好|完|了|过)|正煎着|正在吃)\s*([^\s，。！？；,!?\n]{1,16})/;
      const holdMatch = holdOrBuyRe.exec(clause);
      const isPurchaseInvite = holdMatch?.[0].startsWith("去买") &&
        /(?:想|想要|打算|准备|希望|要不要|能不能|可以)$/.test(clause.slice(0, holdMatch.index));
      if (holdMatch && !isPurchaseInvite) {
        const itemPhrase = cleanExtractedItem(holdMatch[1] || "");
        if (itemPhrase && !GENERIC_NON_ITEM_WORDS.has(itemPhrase)) {
          const isBuying = /(?:在买|去买)/.test(holdMatch[0]);
          const claim: UtteranceClaim = {
            kind: isBuying ? "item_acquired" : "item_held",
            textSpan: rawClause,
            targetRef: itemPhrase,
            tense: "present",
          };
          claimsChecked.push(claim);
          const isEatingNow = holdMatch[0].includes("正在吃");
          const grounded =
            !isBuying &&
            (isItemGrounded(itemPhrase, "hold", undefined, isPastDay) ||
              (isEatingNow && isItemUseGrounded(itemPhrase, ["use:eat"], isPastDay)));
          if (!grounded) {
            violations.push({
              reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
              claim,
              detail: `缺少实证支撑的持有/购买中声明「${itemPhrase}」`,
            });
            actionOrItemFlagged = true;
          }
        }
      }
    }

    if (!actionOrItemFlagged) {
      const containerPresenceRe =
        /(厨房|冰箱|书架|花瓶|玄关|袋子|手里|手上|桌上|书桌|阳台|客厅|房间)(?:里|上|中)?(?:有|放着|留着|备着|摆着|放了|多了|插着)\s*([^\s，。！？；,!?\n]{1,16})/;
      const cpMatch = containerPresenceRe.exec(clause);
      if (cpMatch) {
        const placeHint = cpMatch[1];
        const itemPhrase = cleanExtractedItem(cpMatch[2] || "");
        if (itemPhrase && !GENERIC_NON_ITEM_WORDS.has(itemPhrase)) {
          const claim: UtteranceClaim = {
            kind: "item_placed",
            textSpan: rawClause,
            targetRef: itemPhrase,
            tense: "present",
          };
          claimsChecked.push(claim);
          const grounded =
            isItemGrounded(itemPhrase, "present_at", placeHint, isPastDay) ||
            (authorizedItems.has(itemPhrase) &&
              isItemGrounded(itemPhrase, "present_at", undefined, isPastDay));
          if (!grounded) {
            violations.push({
              reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
              claim,
              detail: `声称「${placeHint}」存在未验证物品「${itemPhrase}」`,
            });
            actionOrItemFlagged = true;
          }
        }
      }
    }

    if (!actionOrItemFlagged) {
      const placeTransferRe =
        /(?:已经|刚|刚刚|已)?(?:把)([^\s，。！？；,!?\n]{1,14}?)(?:放到|放在了|带到|带去了|摆在)(?:了)?([^\s，。！？；,!?\n]{1,12})/;
      const ptMatch = placeTransferRe.exec(clause);
      if (ptMatch) {
        const itemPhrase = cleanExtractedItem(ptMatch[1] || "");
        const targetPlace = cleanExtractedPlace(ptMatch[2] || "");
        if (itemPhrase && !GENERIC_NON_ITEM_WORDS.has(itemPhrase)) {
          const claim: UtteranceClaim = {
            kind: "item_placed",
            textSpan: rawClause,
            targetRef: `${itemPhrase}@${targetPlace}`,
            tense: isPastDay ? "past" : "present",
          };
          claimsChecked.push(claim);
          if (!isItemGrounded(itemPhrase, "place", targetPlace, isPastDay)) {
            violations.push({
              reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
              claim,
              detail: `缺少放置/携带实证「${itemPhrase} -> ${targetPlace}」`,
            });
            actionOrItemFlagged = true;
          }
        }
      }
    }

    if (!actionOrItemFlagged && !/[？?]$|(?:吗|么|没有)[呀呢啊]?$/.test(clause)) {
      const GENERIC_CONSUMABLE_WORDS = new Set([
        "饭", "早饭", "午饭", "晚饭", "夜宵", "水", "温水", "热水", "开水", "冷水",
        "汤", "热汤", "药", "一口", "一点", "一些", "东西", "热的", "点心",
      ]);
      const consumeRe =
        /(?:^|[，,；;。！？\s])(?:我)?(?:已经|刚|刚刚|刚才|正在|正|又|才)(?:(吃掉了?|吃完了?|吃了|吃过|品尝了?)|(喝掉了?|喝完了?|喝了|喝过|饮用了?))(?:了|过)?(?:一块|个|杯|盒|份|口)?([^\s，。！？；,!?\n]{1,16})/;
      const cMatch = consumeRe.exec(clause);
      if (cMatch && !/(?:记得|提醒|想|打算|准备|要|可以|能|没|别|不要|你|他|她)/.test(clause.slice(0, cMatch.index + 2))) {
        const isEat = Boolean(cMatch[1]);
        const itemPhrase = cleanExtractedItem(cMatch[3] || "");
        if (itemPhrase && !GENERIC_NON_ITEM_WORDS.has(itemPhrase) && !GENERIC_CONSUMABLE_WORDS.has(itemPhrase)) {
          const claim: UtteranceClaim = {
            kind: "item_used",
            textSpan: rawClause,
            targetRef: itemPhrase,
            tense: clause.includes("正在") ? "present" : "past",
          };
          claimsChecked.push(claim);
          const prefixes = isEat ? ["use:eat"] : ["use:drink"];
          if (!isItemUseGrounded(itemPhrase, prefixes, isPastDay)) {
            violations.push({
              reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
              claim,
              detail: `缺少真实食用/饮用实证「${itemPhrase}」`,
            });
            actionOrItemFlagged = true;
          }
        }
      }
    }

    if (!actionOrItemFlagged && !/[？?]$|(?:吗|么|没有)[呀呢啊]?$/.test(clause)) {
      const flowerMatch =
        /(?:已经|刚|刚刚|刚才)?(?:把)?([^\s，。！？；,!?\n]{1,14}?)(?:插进|插在|插到|插好了?)(?:了)?(?:客厅)?花瓶/.exec(clause) ??
        /(?:已经|刚|刚刚|刚才)插好了?([^\s，。！？；,!?\n]{1,14})/.exec(clause);
      if (flowerMatch && !/(?:想|打算|准备|要|可以|能|没|别|不要)/.test(clause.slice(0, flowerMatch.index + 2))) {
        const itemPhrase = cleanExtractedItem(flowerMatch[1] || "");
        if (itemPhrase && !GENERIC_NON_ITEM_WORDS.has(itemPhrase)) {
          const claim: UtteranceClaim = {
            kind: "item_used",
            textSpan: rawClause,
            targetRef: itemPhrase,
            tense: "past",
          };
          claimsChecked.push(claim);
          if (!isItemUseGrounded(itemPhrase, ["use:arrange_flower"], isPastDay)) {
            violations.push({
              reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
              claim,
              detail: `缺少真实插花实证「${itemPhrase}」`,
            });
            actionOrItemFlagged = true;
          }
        }
      }
    }

    if (!actionOrItemFlagged && !/[？?]$|(?:吗|么|没有)[呀呢啊]?$/.test(clause)) {
      const wearRe =
        /(?:已经|刚|刚刚|刚才|正|现在|身上|还)?(穿上了?|套上了?|披上了?|穿着)(?:了|着)?(?:那件|这件|一件)?([^\s，。！？；,!?\n]{1,16})/;
      const wearMatch = wearRe.exec(clause);
      if (wearMatch && !/(?:想|打算|准备|要|可以|能|没|别|不要|记得|忘记|如果|要是|你|他|她)/.test(clause.slice(0, wearMatch.index + 2))) {
        const itemPhrase = cleanExtractedItem(wearMatch[2] || "");
        if (itemPhrase && !GENERIC_NON_ITEM_WORDS.has(itemPhrase)) {
          const isWearingNow = wearMatch[1] === "穿着";
          const claim: UtteranceClaim = {
            kind: "item_used",
            textSpan: rawClause,
            targetRef: itemPhrase,
            tense: isWearingNow ? "present" : "past",
          };
          claimsChecked.push(claim);
          if (!isItemGrounded(itemPhrase, "wear", isWearingNow ? "wearing_now" : undefined, isPastDay)) {
            violations.push({
              reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
              claim,
              detail: `缺少真实穿戴实证「${itemPhrase}」`,
            });
            actionOrItemFlagged = true;
          }
        }
      }
    }

    if (!actionOrItemFlagged && !/[？?]$|(?:吗|么|没有)[呀呢啊]?$/.test(clause)) {
      const takeoffRe =
        /(?:已经|刚|刚刚|刚才)?(?:脱下了?|脱掉了?)(?:了)?(?:那件|这件|身上的)?([^\s，。！？；,!?\n]{1,16})/;
      const toMatch = takeoffRe.exec(clause);
      if (toMatch && !/(?:想|打算|准备|要|可以|能|没|别|不要|记得|你|他|她)/.test(clause.slice(0, toMatch.index + 2))) {
        const itemPhrase = cleanExtractedItem(toMatch[1] || "");
        if (itemPhrase && !GENERIC_NON_ITEM_WORDS.has(itemPhrase)) {
          const claim: UtteranceClaim = {
            kind: "item_used",
            textSpan: rawClause,
            targetRef: itemPhrase,
            tense: "past",
          };
          claimsChecked.push(claim);
          if (!isItemGrounded(itemPhrase, "takeoff", undefined, isPastDay)) {
            violations.push({
              reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
              claim,
              detail: `缺少真实脱下衣物实证「${itemPhrase}」`,
            });
            actionOrItemFlagged = true;
          }
        }
      }
    }

    if (!actionOrItemFlagged && !/[？?]$|(?:吗|么|没有)[呀呢啊]?$/.test(clause)) {
      const umbRe =
        /(?:已经|刚|刚刚|刚才|正|已经把|刚把|把)?(?:撑开了?|撑着|打着)(?:了|着)?(?:那把|这把|一把)?([^\s，。！？；,!?\n]{0,14}?伞[^\s，。！？；,!?\n]{0,6})/;
      const umbMatch = umbRe.exec(clause);
      if (umbMatch && !/(?:想|打算|准备|要|可以|能|没|别|不要|记得|你|他|她)/.test(clause.slice(0, umbMatch.index + 2))) {
        const itemPhrase = cleanExtractedItem(umbMatch[1] || "雨伞");
        const claim: UtteranceClaim = {
          kind: "item_used",
          textSpan: rawClause,
          targetRef: itemPhrase,
          tense: clause.includes("正") || clause.includes("着") ? "present" : "past",
        };
        claimsChecked.push(claim);
        const snapshotUmbrellas = [...heldItems, ...placeItems].filter(
          (it) => textMatchesItem(it.name || "", itemPhrase) || it.category === "umbrella",
        );
        const turnOpenedUmb = committedTurnEvidences.some(
          (ev) =>
            (ev.primitive === "use:open_umbrella" || ev.actionId.startsWith("use:open_umbrella:")) &&
            evMatchesItemPhrase(ev, itemPhrase),
        );
        const explicitlyClosedInSnapshot =
          snapshotUmbrellas.length > 0 &&
          snapshotUmbrellas.every((it) => it.meta?.umbrellaOpen === false || it.stateText === "已收起");
        const groundedOpenUmb =
          turnOpenedUmb ||
          snapshotUmbrellas.some((it) => it.meta?.umbrellaOpen === true || it.stateText === "已撑开") ||
          (!explicitlyClosedInSnapshot && isItemUseGrounded(itemPhrase, ["use:open_umbrella"], isPastDay));
        if (!groundedOpenUmb) {
          violations.push({
            reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
            claim,
            detail: `缺少真实撑伞实证「${itemPhrase}」`,
          });
          actionOrItemFlagged = true;
        }
      }
    }

    if (!actionOrItemFlagged && !/[？?]$|(?:吗|么|没有)[呀呢啊]?$/.test(clause)) {
      const tempMatch =
        /(热乌龙茶|一壶热乌龙茶|乌龙茶|热可可|一杯温牛奶|温牛奶|手冲咖啡)[^\s，。！？]{0,8}?(热腾腾|温热|已经放凉|放凉了)/.exec(clause) ??
        /(热腾腾|温热|已经放凉|放凉了)[^\s，。！？]{0,6}?(热乌龙茶|一壶热乌龙茶|乌龙茶|热可可|一杯温牛奶|温牛奶|手冲咖啡)/.exec(clause);
      if (tempMatch && !/(?:想|打算|准备|怕|担心|别|不要|如果|要是)/.test(clause.slice(0, tempMatch.index + 2))) {
        const isFirstForm = /热乌龙茶|乌龙茶|热可可|温牛奶|手冲咖啡/.test(tempMatch[1] || "");
        const bevPhrase = cleanExtractedItem((isFirstForm ? tempMatch[1] : tempMatch[2]) || "");
        const tempDesc = (isFirstForm ? tempMatch[2] : tempMatch[1]) || "";
        const claim: UtteranceClaim = {
          kind: "item_used",
          textSpan: rawClause,
          targetRef: `${bevPhrase}:${tempDesc}`,
          tense: "present",
        };
        claimsChecked.push(claim);
        const matchedBev = [...heldItems, ...placeItems].find(
          (it) => textMatchesItem(it.name || "", bevPhrase) || textMatchesItem(it.itemId, bevPhrase),
        );
        const hasEventGround =
          isItemGrounded(bevPhrase, "craft", undefined, isPastDay) ||
          isItemGrounded(bevPhrase, "acquire", undefined, isPastDay);
        let tempOk = Boolean(matchedBev || hasEventGround);
        if (tempOk && matchedBev && matchedBev.meta?.brewedAtMs !== undefined) {
          const evTemp = evaluateBeverageTemperature(matchedBev, evalNowMs);
          if (evTemp) {
            if (tempDesc.includes("热腾腾") && evTemp.status === "cool") tempOk = false;
            if (tempDesc.includes("放凉") && evTemp.status === "hot") tempOk = false;
          }
        }
        if (!tempOk) {
          violations.push({
            reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
            claim,
            detail: `缺少匹配的热饮或温度状态实证「${bevPhrase}：${tempDesc}」`,
          });
          actionOrItemFlagged = true;
        }
      }
    }

    if (!actionOrItemFlagged && !/[？?]$|(?:吗|么|没有)[呀呢啊]?$/.test(clause)) {
      const rainWetMatch = /(?:淋湿了?|湿透了|淋了雨)/.exec(clause);
      if (
        rainWetMatch &&
        !/(?:怕|担心|别|不要|如果|要是|差点|险些)/.test(clause.slice(0, rainWetMatch.index + 2))
      ) {
        const claim: UtteranceClaim = {
          kind: "action_completed",
          textSpan: rawClause,
          targetRef: "rain_wet",
          tense: "past",
        };
        claimsChecked.push(claim);
        const allEvents = isPastDay ? [...todayEvents, ...recentEvents] : todayEvents;
        const rainGrounded =
          input.snapshot?.worldWeather?.isRainy === true ||
          factualExperiences.some(
            (exp) =>
              exp.reasonCode === "OUTING_RAIN_NO_UMBRELLA" ||
              exp.reasonCode === "RAIN_NO_UMBRELLA" ||
              exp.reasonCode === "RAIN_UMBRELLA_CLOSED" ||
              /(?:淋湿|没撑伞|没带伞|下雨)/.test(exp.summary || ""),
          ) ||
          allEvents.some((ev) => /(?:没带雨伞|还没撑开|淋湿|下雨)/.test(ev.summary || ""));
        if (!rainGrounded) {
          violations.push({
            reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
            claim,
            detail: "缺少真实雨天出行或淋雨经历实证",
          });
          actionOrItemFlagged = true;
        }
      }
    }

    // 3. Departure / on-the-way / arrival / current-location / completed travel claims
    if (!actionOrItemFlagged && !placeFlaggedInClause) {
      // 3a. Destination-oriented travel/presence claims
      const destMotionRe =
        /(?:去了|刚去|刚刚去|已经去|到达|抵达|已到|刚到|逛了|回到了?|正前往|正在去|赶往|已经在|现在在|刚在|刚才在)\s*([^\s，。！？；,!?\n]{2,14})/;
      const goPlaceLeRe =
        /(?:^|[，,；;。！？\s]|今天|刚才|刚刚|顺便|早上|上午|下午|晚上|我|已经)去([^\s，。！？；,!?\n]{2,14})了(?:$|[，,；;。！？\s])/;
      const destMatch = destMotionRe.exec(clause);
      const goLeMatch = !destMatch ? goPlaceLeRe.exec(clause) : null;
      const goLePrefixOk =
        !goLeMatch ||
        !/(?:想|打算|准备|要|可以|能|没|别|不要|你|他|她)$/.test(
          clause.slice(0, goLeMatch.index + (goLeMatch[0].startsWith("去") ? 0 : 1)),
        );
      const activeDestMatch = destMatch ?? (goLeMatch && goLePrefixOk ? goLeMatch : null);
      if (activeDestMatch) {
        const rawPlace = cleanExtractedPlace(activeDestMatch[1] || "");
        if (rawPlace && isKnownPlaceName(rawPlace, authorized) && !GENERIC_NON_PLACE_WORDS.has(rawPlace)) {
          const isCurrentLocClaim = /(?:已经在|现在在|到达|抵达|已到|刚到)/.test(activeDestMatch[0]);
          const claim: UtteranceClaim = {
            kind: isCurrentLocClaim ? "arrived" : "departed",
            textSpan: rawClause,
            targetRef: rawPlace,
            tense: isPastDay ? "past" : "present",
          };
          claimsChecked.push(claim);
          const grounded =
            hasGroundedEventForPlace(rawPlace, isPastDay) ||
            (/(?:已经在|现在在)/.test(activeDestMatch[0]) && isAtCurrentLocation(rawPlace)) ||
            (input.mode === "proactive" &&
              !isCurrentLocClaim &&
              !/(?:正前往|正在去|赶往)/.test(activeDestMatch[0]) &&
              hasAnyCommittedMovementOrActivity(isPastDay));
          if (!grounded) {
            violations.push({
              reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
              claim,
              detail: `缺少真实移动或位置实证「${rawPlace}」`,
            });
            actionOrItemFlagged = true;
          }
        }
      }
    }

    if (!actionOrItemFlagged && !placeFlaggedInClause) {
      // 3b. General departure / on-the-way claims ("刚刚出门", "在路上", "正在去...的路上")
      const departRe =
        /(?:(?:刚刚|刚才|已经|这会儿|按约|顺路|昨晚|昨天)?(?:出门|出发|动身|在路上|正走在路上)|在去[^\s，。！？；,!?\n]{1,14}的路上)/;
      const departMatch = departRe.exec(clause);
      if (departMatch) {
        const claim: UtteranceClaim = {
          kind: /(?:在路上|的路上|正走在)/.test(departMatch[0])
            ? "action_in_progress"
            : "departed",
          textSpan: rawClause,
          tense: isPastDay ? "past" : "present",
        };
        claimsChecked.push(claim);
        let grounded = hasAnyCommittedMovementOrActivity(isPastDay);
        if (!grounded && planItems.length > 0 && /计划|待会/.test(clause)) {
          grounded = planItems.some((p) => p.status === "completed");
        }
        if (!grounded) {
          violations.push({
            reasonCode: "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
            claim,
            detail: `缺少真实出发或活动事件支撑「${rawClause}」`,
          });
        }
      }
    }
  }

  if (violations.length === 0) {
    return {
      ok: true,
      reasonCode: "OK",
      violations: [],
      claimsChecked,
    };
  }

  const hasPlaceViolation = violations.some(
    (v) => v.reasonCode === "CLAIM_UNGROUNDED_PLACE",
  );
  const hasActionOrItemViolation = violations.some(
    (v) => v.reasonCode === "CLAIM_UNGROUNDED_ACTION_OR_ITEM",
  );
  const reasonCode: ClaimRejectionReasonCode =
    hasPlaceViolation && hasActionOrItemViolation
      ? "CLAIM_UNGROUNDED_PLACE_OR_ITEM"
      : hasPlaceViolation
        ? "CLAIM_UNGROUNDED_PLACE"
        : "CLAIM_UNGROUNDED_ACTION_OR_ITEM";

  const safeFallbackText =
    input.safeFallbackText?.trim() ||
    (hasPlaceViolation
      ? "我现在还不清楚镇上有这样的地方，也还没有实际出门或买到。"
      : "这件事我还没法确认。");

  return {
    ok: false,
    reasonCode,
    violations,
    claimsChecked,
    safeFallbackText,
  };
}
