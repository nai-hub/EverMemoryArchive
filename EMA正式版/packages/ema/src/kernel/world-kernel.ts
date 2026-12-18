import {
  acceptsType, household, installPlaceItems, itemFunction, occupancy,
  type InstallHouseholdInput, type InstallPlaceItemsInput, type InstallPlaceItemsResult,
} from "./s5-household.js";
export type {
  InstallHouseholdInput, InstallPlaceItemsInput, InstallPlaceItemsResult, InstallItem, InstallSlot, ItemFunction,
} from "./s5-household.js";
import { authorizedReads, readingLight, readingProgress } from "./s5-reading.js";
import {
  MAX_ACQUIRE_HELD_ITEMS,
  MAX_TAKE_HELD_ITEMS,
  evaluateAvailableRecipes,
  evaluateBeverageTemperature,
  evaluateOutingWeatherEffect,
  evaluateWorldWeather,
  findCraftIngredientCandidates,
  getOfferingBySourceId,
  hasMatchingSourceOffering,
  installAbundanceBatch1InTx,
  installAbundanceBatch2InTx,
  isAbundanceBatch2Installed,
  isOfferingOpen,
  isOutdoorOrTownOpenPlace,
  listPlaceSourceStatuses,
  parseWeatherOverride,
  provisionFormalLivingWorldInTx,
  resolveAbundanceRecipe,
  shanghaiDayDate,
  type InstallAbundanceBatch1Input,
  type ProvisionFormalLivingWorldInput,
  type ProvisionFormalLivingWorldResult,
  type InstallAbundanceBatch1Result,
  type InstallAbundanceBatch2Input,
  type InstallAbundanceBatch2Result,
  type PlaceSourceStatus,
  type RecipeStatusProjection,
  type WeatherOverrideInput,
  type WorldWeatherOverride,
  type WorldWeatherProjection,
} from "./s5-abundance.js";
import { S5BookJourneys } from "./s5-book-journey.js";
import { S5WorldSources } from "./s5-sources.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "../activities/quiet-policy.js";
import type { CommitmentSpec, EffectEvidence } from "./s5-claims.js";
import {
  MAX_EXPOSED_GOAL_OPTIONS,
  executeGoalIntentInStore,
  findShortestPublicPath,
  listRecentActorExperiencesInDb,
  markExperiencesSharedInDb,
  recordActorExperienceInDb,
  syncDerivedGoals,
  type ActorExperienceKind,
  type ActorExperienceRecord,
  type ExecuteGoalIntentInput,
  type ExecuteGoalIntentResult,
  type ExperienceShareChannel,
  type ListActorExperiencesOptions,
  type RecordActorExperienceInput,
  type SyncDerivedGoalsInput,
  type SyncDerivedGoalsResult,
} from "./s5-intent-goals.js";
import {
  DAILY_WORLD_EVENT_CAP,
  MAX_WORLD_EVENT_DURATION_MS,
  WORLD_CHANCE_ACTIVE_END_HOUR,
  WORLD_CHANCE_ACTIVE_START_HOUR,
  WORLD_CHANCE_QUIET_SKIP_RATE,
  WORLD_EVENT_DRIFT_COOLDOWN_MS,
  WORLD_EVENT_GLOBAL_COOLDOWN_MS,
  WORLD_EVENT_PLACE_COOLDOWN_MS,
  computeChanceWindowRoll,
  computeWorldEventRequestDigest,
  expectedProvenanceKindForEventKind,
  hasCleanText,
  isDriftAllowedPlace,
  isPublicWorldEventPlace,
  isValidWeatherGustCondition,
  isValidWorldEventKind,
  isValidWorldEventScope,
  mapWeatherGustToOverride,
  mapWorldEventRow,
  type EvaluateWorldChanceOptions,
  type EvaluateWorldChanceResult,
  type ExpireWorldEventsResult,
  type ListWorldEventsOptions,
  type ProposeWorldEventInput,
  type ProposeWorldEventResult,
  type WorldAgentPublicContext,
  type WorldChanceCandidates,
  type WorldChanceObjectCandidate,
  type WorldChancePlaceCandidate,
  type WorldChanceSourceCandidate,
  type WorldEventKind,
  type WorldEventProposalKind,
  type WorldEventProvenanceKind,
  type WorldEventRecord,
  type WorldEventScope,
  type WorldEventStatus,
} from "./s5-world-events.js";
export type {
  ActorExperienceKind,
  ActorExperienceRecord,
  ExecuteGoalIntentInput,
  ExecuteGoalIntentResult,
  ExperienceShareChannel,
  ListActorExperiencesOptions,
  RecordActorExperienceInput,
  SyncDerivedGoalsInput,
  SyncDerivedGoalsResult,
} from "./s5-intent-goals.js";
export * from "./s5-world-events.js";

export type EpistemicStatus = "observed" | "reported" | "unknown";
export type ActorPosture = "idle" | "reading" | "resting" | "walking" | "organizing" | "sleeping";
export type GoalStatus = "active" | "paused" | "achieved" | "completed" | "abandoned";
export type ProposalStatus = "pending" | "accepted" | "rejected" | "rescheduled";
export type ActivityStatus = "planned" | "completed" | "partial" | "cancelled" | "needs_attention";
export type GuardAttemptStatus = "leased" | "completed" | "failed" | "delivery_unknown";

export interface KernelInvalidationHint {
  personaId: string;
  revision: number;
  factToken: string;
  reason: string;
}

export const KILL_SWITCH_KEYS = [
  "autonomous_cycle",
  "proactive_outbound",
  "proactive_candidate",
  "bilibili_sense",
  "bilibili_write",
  "qq_proactive",
  "qq_group_observer",
  "world_evolution",
  "dreaming",
  "image_gen",
  "sse",
  "s5_commitment_admission",
  "s5_item_writes",
  "s5_world_evolution",
  "s5_reality_projection",
  "s5_outbound_claim_guard",
  "world_chance_events",
] as const;

export type KillSwitchKey = (typeof KILL_SWITCH_KEYS)[number];

export type TaskBudgetType =
  | "subjective_review"
  | "proactive_candidate"
  | "autonomous_life"
  | "daily_journal"
  | "world_event"
  | "recovery";

export interface TaskBudgetCaps {
  textAttempts: number;
  embeddingAttempts: number;
  inputTokens: number;
  outputTokens: number;
  retrievalTokens: number;
  contextItems: number;
}

export const TASK_BUDGET_CAPS: Record<TaskBudgetType, TaskBudgetCaps> = {
  subjective_review: {
    textAttempts: 2,
    embeddingAttempts: 2,
    inputTokens: 64000,
    outputTokens: 8000,
    retrievalTokens: 16000,
    contextItems: 64,
  },
  proactive_candidate: {
    textAttempts: 2,
    embeddingAttempts: 0,
    inputTokens: 32000,
    outputTokens: 4000,
    retrievalTokens: 8000,
    contextItems: 48,
  },
  autonomous_life: {
    textAttempts: 6,
    embeddingAttempts: 4,
    inputTokens: 64000,
    outputTokens: 8000,
    retrievalTokens: 16000,
    contextItems: 192,
  },
  daily_journal: {
    textAttempts: 2,
    embeddingAttempts: 0,
    inputTokens: 16000,
    outputTokens: 4000,
    retrievalTokens: 0,
    contextItems: 4,
  },
  world_event: {
    textAttempts: 2,
    embeddingAttempts: 0,
    inputTokens: 16000,
    outputTokens: 2000,
    retrievalTokens: 0,
    contextItems: 32,
  },
  recovery: {
    textAttempts: 0,
    embeddingAttempts: 0,
    inputTokens: 0,
    outputTokens: 0,
    retrievalTokens: 0,
    contextItems: 0,
  },
};

export interface TaskBudgetDelta {
  textAttempts?: number;
  embeddingAttempts?: number;
  inputTokens?: number;
  outputTokens?: number;
  retrievalTokens?: number;
  contextItems?: number;
  costUsd?: number;
}

export interface TaskBudgetLedgerEntry {
  naturalKey: string;
  taskType: TaskBudgetType;
  personaId: string;
  textAttempts: number;
  embeddingAttempts: number;
  inputTokens: number;
  outputTokens: number;
  retrievalTokens: number;
  contextItems: number;
  costUsd: number;
  exhausted: boolean;
  updatedAt: number;
}

export interface DailyBudgetTotalEntry {
  dayDate: string;
  scopeKey: string;
  textAttempts: number;
  embeddingAttempts: number;
  inputTokens: number;
  outputTokens: number;
  retrievalTokens: number;
  contextItems: number;
  costUsd: number;
  updatedAt: number;
}

export interface ConsumeTaskBudgetInput {
  naturalKey: string;
  taskType: TaskBudgetType;
  personaId: string;
  delta: TaskBudgetDelta;
  dayDate?: string;
  activeActorsCount?: number;
}

export interface ConsumeTaskBudgetResult {
  allowed: boolean;
  reasonCode: string;
  ledger?: TaskBudgetLedgerEntry;
  actorDaily?: DailyBudgetTotalEntry;
  worldDaily?: DailyBudgetTotalEntry;
}

export type BilibiliEvidenceTier = "title_only" | "metadata_only" | "frames" | "audio_clip";

export interface RecordBilibiliObservationInput {
  personaId: string;
  bvid: string;
  title: string;
  author: string;
  evidenceTier: BilibiliEvidenceTier;
  summary: string;
  idempotencyKey: string;
  expectedFactToken?: string;
}

export const PROACTIVE_CATEGORIES = [
  "commitment_followup",
  "life_share",
  "thought_share",
  "user_checkin",
  "social_chat",
] as const;

export type ProactiveCategory = (typeof PROACTIVE_CATEGORIES)[number];

export interface ProactivePreference {
  personaId: string;
  category: ProactiveCategory;
  enabled: boolean;
  pausedUntilMs: number | null;
  consecutiveUnanswered: number;
  pauseReason: string | null;
  updatedAt: number;
}

export type ProactiveReplyOutcome =
  | "sent"
  | "user_replied"
  | "unanswered"
  | "natural_unsubscribe";

export interface ProactiveCandidateRecord {
  candidateId: string;
  personaId: string;
  category: ProactiveCategory;
  dayDate: string;
  sourceType: "proposal" | "goal" | "committed_event";
  sourceId: string;
  sourceDigest: string;
  businessNaturalKey: string;
  title: string;
  reason: string;
  status: "admitted" | "suppressed" | "shadow" | "deduplicated";
  createdAt: number;
}

export interface NotificationDecisionRecord {
  decisionId: string;
  candidateId: string;
  personaId: string;
  category: ProactiveCategory;
  channelId: string;
  businessNaturalKey: string;
  decision: "admit" | "suppress" | "shadow" | "deduplicate";
  reasonCode: string;
  requiresModelCall: boolean;
  shadowOnly: boolean;
  createdAt: number;
}

export interface EvaluateProactiveCandidatesOptions {
  nowMs?: number;
  shadowOnly?: boolean;
  channelId?: string;
  isQuietHours?: boolean;
  categoryOrder?: ProactiveCategory[];
}

export interface EvaluateProactiveCandidatesResult {
  candidates: ProactiveCandidateRecord[];
  decisions: NotificationDecisionRecord[];
  admittedCandidate: ProactiveCandidateRecord | null;
  modelCallsRequired: number;
}

export interface ProactiveAuditSnapshot {
  preferences: ProactivePreference[];
  candidates: ProactiveCandidateRecord[];
  decisions: NotificationDecisionRecord[];
}

export interface MultiParticipantJointActivityInput {
  participantPersonaIds: string[];
  actionId: string;
  locationId?: string;
  idempotencyKey?: string;
  w8Approved?: boolean;
  providerCall?: () => unknown;
}

export interface MultiParticipantJointActivityResult {
  accepted: boolean;
  reasonCode: string;
  authorityDelta: 0;
  providerCalls: number;
}


export const WORLD_REGION_IDS = [
  "town",
  "snow-mountain",
  "meadow",
  "coast",
  "forest",
] as const;

export type WorldRegionId = (typeof WORLD_REGION_IDS)[number];
export type WorldPlaceScope = "residence" | "town_public" | "region_spot";
export type WorldPlaceSourceType = "builtin" | "preset_unlockable" | "custom";
export type WorldSlotType = "preset" | "expansion" | "town_lot";
export type WorldSlotStatus = "locked" | "available" | "occupied";

export interface WorldRegion {
  regionId: WorldRegionId;
  name: string;
  description: string;
  stylePromptPrefix: string;
  weatherBias: string;
  overworldX: number;
  overworldY: number;
  sortOrder: number;
}

export interface WorldSlot {
  slotId: string;
  regionId: WorldRegionId;
  label: string;
  slotType: WorldSlotType;
  overworldX: number;
  overworldY: number;
  anchorPlaceId: string;
  presetPlaceId: string | null;
  occupiedPlaceId: string | null;
  occupiedByPersonaId: string | null;
  status: WorldSlotStatus;
  teaser: string;
}

export interface PresetUnlockRule {
  matchActionIds?: string[];
  matchLocationIds?: string[];
  bilibiliKeywords?: string[];
  journalKeywords?: string[];
  targetCount: number;
}

export interface PresetPlaceObjectSeed {
  objectId: string;
  name: string;
  description: string;
  stateText: string;
}

export interface PresetPlaceActionSeed {
  actionId: string;
  title: string;
  posture: ActorPosture;
  animId?: string;
}

export interface PresetPlaceCatalogEntry {
  placeId: string;
  slotId: string;
  regionId: WorldRegionId;
  scope: WorldPlaceScope;
  name: string;
  kind: string;
  description: string;
  teaser: string;
  unlockStoryHint: string;
  tags: string[];
  presetObjects: PresetPlaceObjectSeed[];
  presetActions?: PresetPlaceActionSeed[];
  unlockRule: PresetUnlockRule;
}

export interface PersonaExplorationProgressEntry {
  personaId: string;
  targetId: string;
  regionId: WorldRegionId;
  progressCount: number;
  targetCount: number;
  affinityScore: number;
  lastSignalSource: string;
  evidenceSummary: string;
  unlockedAt: number | null;
  updatedAt: number;
}

export interface OverworldRegionSummary extends WorldRegion {
  places: WorldPlace[];
  slots: WorldSlot[];
  discoverableSlots: WorldSlot[];
  affinityScore: number;
}

export interface OverworldSummary {
  regions: OverworldRegionSummary[];
  places: WorldPlace[];
  slots: WorldSlot[];
  discoverableSlots: WorldSlot[];
  explorationProgress: PersonaExplorationProgressEntry[];
  regionAffinities: Record<WorldRegionId, number>;
  presetCatalog: PresetPlaceCatalogEntry[];
}

export interface UnlockOrExpandSlotResult {
  accepted: boolean;
  replayed: boolean;
  reasonCode: string;
  slot?: WorldSlot;
  place?: WorldPlace;
  event?: KernelCommittedEvent;
  episode?: KernelSharedEpisode;
  knowledge?: KernelKnowledgeEntry;
}

export interface AdvanceExplorationResult {
  skipped: boolean;
  skipReason?: string;
  updated: PersonaExplorationProgressEntry[];
  unlocked: Array<{ slot: WorldSlot; place: WorldPlace }>;
}

export interface WorldPlace {
  placeId: string;
  name: string;
  kind: string;
  description: string;
  isPrivate: boolean;
  connections: string[];
  regionId?: string;
  slotId?: string | null;
  scope?: WorldPlaceScope;
  ownerPersonaId?: string | null;
  discoveredBy?: string | null;
  sourceType?: WorldPlaceSourceType;
}

export interface DailyPlanItem {
  itemId: string;
  scheduledMinute: number;
  timeLabel: string;
  placeId: string;
  actionId: string;
  note: string;
  status: "pending" | "completed" | "rejected";
  rejectReason?: string;
  executedAt?: number;
  receiptFactToken?: string;
  commitmentId?: string;
  notifyOnComplete?: boolean;
  partialStatus?: "none" | "partial";
  completedSteps?: number;
  totalSteps?: number;
  rescheduledFromMinute?: number;
  targetItemId?: string;
  targetContainerId?: string;
  commitmentSpecJson?: string;
  revision?: number;
  activityId?: string;
  lastPartialReason?: string;
}

export interface DailyPlanRecord {
  planId: string;
  personaId: string;
  dayDate: string;
  items: DailyPlanItem[];
  model?: string;
  source: "llm" | "fallback";
  revision?: number;
  createdAt: number;
  updatedAt: number;
}

export interface AppendOrRescheduleDailyPlanItemInput {
  itemId?: string;
  scheduledMinute?: number;
  timeLabel?: string;
  placeId: string;
  actionId: string;
  note?: string;
  commitmentId?: string;
  notifyOnComplete?: boolean;
  targetItemId?: string;
  targetContainerId?: string;
  commitmentSpecJson?: string;
  windowStartMinute?: number;
  windowEndMinute?: number;
  minGapMinutes?: number;
  conflictPolicy?: "reject" | "auto_pick_free_window";
  completedSteps?: number;
  totalSteps?: number;
  partialStatus?: "none" | "partial";
}

export interface AvailablePlanWindow {
  startMinute: number;
  endMinute: number;
  suggestedMinute: number;
  timeLabel: string;
}

export interface AppendOrRescheduleDailyPlanItemResult {
  accepted: boolean;
  mode: "appended" | "rescheduled" | "created_plan" | "rejected";
  reasonCode: string;
  plan: DailyPlanRecord | null;
  item?: DailyPlanItem;
  availableWindows: AvailablePlanWindow[];
}

export interface ListEffectEvidencesOptions {
  sinceMs?: number;
  untilMs?: number;
  actionId?: string;
  primitive?: string;
  dayDate?: string;
  timeZone?: string;
  limit?: number;
}

export type DailyJournalStatus = "planned" | "generating" | "delivered" | "skipped" | "failed";

export interface DailyJournalRecord {
  personaId: string;
  dayDate: string;
  scheduledMinute: number;
  status: DailyJournalStatus;
  title: string;
  storyText: string;
  imagePrompt: string;
  imageFile: string;
  costUsd: number;
  channelId: string;
  messageId: string;
  sourceSummary: string;
  reason: string;
  createdAtMs: number;
  updatedAtMs: number;
  deliveredAtMs: number | null;
}

export interface CustomWorldAction {
  actionId: string;
  title: string;
  posture: ActorPosture;
  allowedLocations?: string[];
  animId?: string;
  createdAt: number;
}

export interface WorldObject {
  objectId: string;
  placeId: string;
  name: string;
  description: string;
  stateText: string;
  interactionCount: number;
  lastInteractedBy?: string;
  lastInteractedAt?: number;
  migratedItemId?: string;
  projectionOnly?: boolean;
}

export type ItemLifecycle = "active" | "consumed" | "archived";
export type ContainerKind = "place_surface" | "container_object";
export type ContainerAccessPolicy = "public" | "owner_only" | "shared_residence";
export type ItemPlacementType = "actor_held" | "actor_worn" | "place_surface" | "container_object" | "consumed";
export type ItemObservationStatus = "unknown" | "observed" | "stale";
export type ItemReservationStatus = "active" | "released" | "consumed" | "expired";
export type LegacyMappingStatus = "migrated" | "quarantined";

export interface ItemDefinitionRecord {
  typeId: string;
  revision: number;
  displayName: string;
  category: string;
  unit: string;
  stackPolicy: string;
  allowedUses: string[];
  defaultMeta: Record<string, unknown>;
}

export interface WorldItemRecord {
  itemId: string;
  worldId: string;
  definitionRef: string;
  ownerPersonaId: string | null;
  quantity: number;
  lifecycle: ItemLifecycle;
  originEventId: string | null;
  legacyObjectId: string | null;
  revision: number;
  stateText: string;
  meta: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface WorldContainerRecord {
  containerId: string;
  worldId: string;
  placeId: string;
  anchorObjectId: string | null;
  containerKind: ContainerKind;
  label: string;
  accessPolicy: ContainerAccessPolicy;
  ownerPersonaId: string | null;
  capacity: number;
  acceptedTypes: string[];
  isOpen: boolean;
  parentContainerId: string | null;
  revision: number;
}

export interface ItemPlacementRecord {
  worldId: string;
  itemId: string;
  placementType: ItemPlacementType;
  holderPersonaId: string | null;
  placeId: string | null;
  containerId: string | null;
  slotId: string | null;
  revision: number;
  updatedAt: number;
}

export interface WorldItemProjection {
  itemId: string;
  worldId: string;
  definitionRef: string;
  name: string;
  category: string;
  allowedUses: string[];
  ownerPersonaId: string | null;
  quantity: number;
  lifecycle: ItemLifecycle;
  legacyObjectId: string | null;
  revision: number;
  placementType: ItemPlacementType;
  holderPersonaId: string | null;
  placeId: string | null;
  containerId: string | null;
  slotId: string | null;
  placementRevision: number;
  stateText: string;
  meta: Record<string, unknown>;
  updatedAt: number;
}

export interface ItemObservationRecord {
  personaId: string;
  targetRef: string;
  observedRevision: number;
  status: ItemObservationStatus;
  snapshot: Record<string, unknown>;
  evidenceId: string | null;
  observedAt: number;
}

export interface ItemReservationRecord {
  reservationId: string;
  worldId: string;
  itemId: string;
  holderActivityId: string;
  personaId: string;
  quantity: number;
  expiresAt: number;
  fenceToken: string;
  status: ItemReservationStatus;
}

export interface ItemLedgerEntry {
  ledgerId: string;
  effectKey: string;
  worldId: string;
  itemId: string;
  actorId: string;
  primitive: string;
  fromRef: string;
  toRef: string;
  quantityDelta: number;
  reason: string;
  eventId: string;
  preRevision: number;
  postRevision: number;
  createdAt: number;
}

export interface ItemLegacyMappingRecord {
  worldId: string;
  legacyObjectId: string;
  itemId: string | null;
  status: LegacyMappingStatus;
  metadata: Record<string, unknown>;
  migratedAt: number;
}

export interface MigrateShortStoryBookResult {
  dryRun: boolean;
  worldId: string;
  status:
    | "would_migrate"
    | "migrated"
    | "already_migrated"
    | "quarantined"
    | "already_quarantined";
  reasonCode: string;
  applied: boolean;
  quarantined: boolean;
  idempotentReplay: boolean;
  writesExecuted: number;
  effectKey: string;
  diff: {
    legacyObjectId: string;
    targetItemId: string;
    sourcePlaceId: string | null;
    targetSlotId: string | null;
    resolvedOwnerPersonaId: string | null;
    preservedStateText: string | null;
    preservedInteractionCount: number;
    otherWorldObjectsUntouchedCount: number;
  };
  mapping?: ItemLegacyMappingRecord | null;
  item?: WorldItemProjection | null;
}

export interface ActorPresence {
  personaId: string;
  currentLocationId: string;
  posture: ActorPosture;
  factToken: string;
  authorityEpoch: number;
  runtimeGeneration: number;
  enabled: boolean;
  updatedAt: number;
}

export interface AllowedTransition {
  actionId: string;
  kind:
    | "move"
    | "activity"
    | "interact"
    | "evolve"
    | "rest"
    | "no_action"
    | "observe"
    | "reserve"
    | "release"
    | "take"
    | "place"
    | "use"
    | "acquire"
    | "wear"
    | "takeoff"
    | "craft"
    | "goal";
  label: string;
  goalId?: string;
  targetLocationId?: string;
  targetObjectId?: string;
  targetItemId?: string;
  targetContainerId?: string;
  sourceId?: string;
  remainingStock?: number;
  /** Server-authored versions. Copy into the corresponding expected* fields on submission. */
  itemRevision?: number;
  placementRevision?: number;
  containerRevision?: number;
}

export interface DecisionOpportunity {
  opportunityId: string;
  personaId: string;
  factToken: string;
  authorityEpoch: number;
  runtimeGeneration: number;
  enabled: boolean;
  currentLocation: WorldPlace;
  posture: ActorPosture;
  allowedTransitions: AllowedTransition[];
  activeGoals: KernelGoal[];
  pendingProposals: KernelProposal[];
  createdAt: number;
}

export interface KernelGoal {
  goalId: string;
  personaId: string;
  title: string;
  category: string;
  status: GoalStatus;
  progressCount: number;
  targetCount: number;
  sourceRef?: string;
  targetPlaceId?: string;
  targetActionId?: string;
  targetItemId?: string;
  lastFeedback?: string;
  createdAt: number;
  updatedAt: number;
}

export interface KernelProposal {
  proposalId: string;
  personaId: string;
  title: string;
  suggestedActionId: string;
  targetLocationId?: string;
  reason: string;
  status: ProposalStatus;
  rescheduledNote?: string;
  createdAt: number;
  updatedAt: number;
}

export interface KernelActivity {
  activityId: string;
  personaId: string;
  actionId: string;
  title: string;
  locationId: string;
  status: ActivityStatus;
  attemptCount: number;
  lastError?: string;
  goalId?: string;
  proposalId?: string;
  factToken: string;
  createdAt: number;
  updatedAt: number;
}

export interface KernelCommittedEvent {
  eventId: string;
  personaId: string;
  kind: string;
  summary: string;
  locationId: string;
  factToken: string;
  authorityEpoch: number;
  activityId?: string;
  goalId?: string;
  occurredAt: number;
}

export interface KernelSharedEpisode {
  episodeId: string;
  naturalKey: string;
  personaId: string;
  dayDate: string;
  title: string;
  summary: string;
  surfaces: string[];
  factToken: string;
  createdAt: number;
  updatedAt: number;
}

export interface KernelKnowledgeEntry {
  personaId: string;
  topicKey: string;
  statement: string;
  epistemicStatus: EpistemicStatus;
  evidenceId?: string;
  updatedAt: number;
}

export interface SubmitIntentInput {
  personaId: string;
  opportunityId?: string;
  actionId: string;
  targetLocationId?: string;
  targetObjectId?: string;
  targetItemId?: string;
  targetContainerId?: string;
  targetSlotId?: string;
  reservationId?: string;
  expectedItemRevision?: number;
  expectedContainerRevision?: number;
  expectedPlacementRevision?: number;
  quantity?: number;
  activityId?: string;
  reservationTtlMs?: number;
  nowMs?: number;
  goalId?: string;
  proposalId?: string;
  stepId?: string;
  idempotencyKey: string;
  expectedFactToken: string;
  expectedGeneration?: number;
  note?: string;
  /** Untrusted model hints that MUST be ignored by the deterministic reducer. */
  forgedOutcome?: unknown;
  forgedRetryAt?: unknown;
}

export interface CommitReceipt {
  receiptId: string;
  personaId: string;
  idempotencyKey: string;
  actionId: string;
  accepted: boolean;
  replayed: boolean;
  reasonCode: string;
  authorityDelta: 0 | 1;
  factToken: string;
  authorityEpoch: number;
  runtimeGeneration: number;
  forgedAttemptIgnored: boolean;
  activity?: KernelActivity;
  event?: KernelCommittedEvent;
  episode?: KernelSharedEpisode;
  updatedObject?: WorldObject;
  updatedPlace?: WorldPlace;
  item?: WorldItemProjection;
  container?: WorldContainerRecord;
  reservation?: ItemReservationRecord;
  observation?: ItemObservationRecord;
  knowledge?: KernelKnowledgeEntry;
  evidences?: EffectEvidence[];
  createdAt: number;
}

export interface ExecutionLeaseResult {
  admitted: boolean;
  reasonCode: string;
  tokenId?: string;
  attemptNumber: number;
  maximumAttempts: number;
  status?: GuardAttemptStatus;
}

export interface ActorNeedsRecord {
  hunger: number;
  fatigue: number;
  mood: number;
  updatedAt: number;
}

export interface WorldSocialEventRecord {
  eventId: string;
  worldId: string;
  placeId: string;
  actorId: string;
  targetId: string | null;
  kind: string;
  summary: string;
  text: string | null;
  createdAt: number;
}

export type SocialInvitationStatus = "pending" | "accepted" | "declined" | "expired";

export interface SocialInvitationRecord {
  invitationId: string;
  worldId: string;
  fromPersonaId: string;
  toPersonaId: string;
  activityKind: string;
  placeId: string;
  message: string;
  status: SocialInvitationStatus;
  version: number;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface ActorSocialBondRecord {
  personaId: string;
  peerId: string;
  warmth: number;
  familiarity: number;
  lastSummary: string | null;
  updatedAt: number;
}

export interface SocialPeerHere {
  personaId: string;
  posture: ActorPosture;
  currentLocationId: string;
  updatedAt: number;
}

export interface SocialKnownPeer {
  personaId: string;
  enabled: boolean;
  posture: "sleeping" | "awake";
  isHere: boolean;
  currentLocationId: string | null;
  currentLocationName: string | null;
}

export interface SocialSnapshot {
  peersHere: SocialPeerHere[];
  knownPeers: SocialKnownPeer[];
  pendingInvitations: SocialInvitationRecord[];
  recentPublicRoomEvents: WorldSocialEventRecord[];
  bonds: ActorSocialBondRecord[];
}

export interface SpeakInWorldInput {
  personaId: string;
  text: string;
  targetPersonaId?: string;
  expectedFactToken?: string;
  nowMs?: number;
}

export interface SpeakInWorldResult {
  accepted: boolean;
  reasonCode: string;
  event?: WorldSocialEventRecord;
  factToken?: string;
  notifiedPersonaIds?: string[];
}

export interface SendSocialInvitationInput {
  fromPersonaId: string;
  toPersonaId: string;
  activityKind: string;
  placeId?: string;
  message: string;
  ttlMs?: number;
  expectedFactToken?: string;
  nowMs?: number;
}

export interface SendSocialInvitationResult {
  accepted: boolean;
  reasonCode: string;
  invitation?: SocialInvitationRecord;
  event?: WorldSocialEventRecord;
  factToken?: string;
}

export interface RespondSocialInvitationInput {
  personaId: string;
  invitationId: string;
  expectedVersion: number;
  decision: "accept" | "decline" | "reschedule";
  message?: string;
  newPlaceId?: string;
  nowMs?: number;
}

export interface RespondSocialInvitationResult {
  accepted: boolean;
  reasonCode: string;
  invitation?: SocialInvitationRecord;
  event?: WorldSocialEventRecord;
}

export interface KernelSnapshot {
  readingContext?: { lit: boolean; progressText?: string };
  places: WorldPlace[];
  minimapLayout?: Record<string, [number, number]>;
  presence: ActorPresence;
  opportunity: DecisionOpportunity;
  objects: WorldObject[];
  allPublicObjects: WorldObject[];
  goals: KernelGoal[];
  proposals: KernelProposal[];
  recentActivities: KernelActivity[];
  recentEvents: KernelCommittedEvent[];
  episodes: KernelSharedEpisode[];
  knowledge: KernelKnowledgeEntry[];
  guardSummary: {
    totalRecords: number;
    completed: number;
    deliveryUnknown: number;
    leased: number;
    needsAttentionActivities: number;
  };
  regions?: WorldRegion[];
  slots?: WorldSlot[];
  discoverableSlots?: WorldSlot[];
  explorationProgress?: PersonaExplorationProgressEntry[];
  regionAffinities?: Record<string, number>;
  heldItems?: WorldItemProjection[];
  placeItems?: WorldItemProjection[];
  authorizedContainers?: WorldContainerRecord[];
  itemObservations?: ItemObservationRecord[];
  placeSources?: PlaceSourceStatus[];
  worldWeather?: WorldWeatherProjection;
  wornItems?: WorldItemProjection[];
  availableRecipes?: RecipeStatusProjection[];
  recentExperiences?: ActorExperienceRecord[];
  needs?: ActorNeedsRecord;
  socialContext?: SocialSnapshot;
  activeWorldEvents?: WorldEventRecord[];
}

export const DEFAULT_WORLD_REGIONS: WorldRegion[] = [
  {
    regionId: "town",
    name: "星湾小镇",
    description: "温暖安静的海湾小镇中心，起居小屋、书店与街角店铺彼此相邻。",
    stylePromptPrefix: "warm coastal-adjacent small town architecture, cozy lantern-lit streets, wooden bookshops and brick houses",
    weatherBias: "mild",
    overworldX: 50,
    overworldY: 52,
    sortOrder: 0,
  },
  {
    regionId: "snow-mountain",
    name: "北境雪山",
    description: "澄澈冷冽的北方雪岭，松林覆雪，夜空格外通透。",
    stylePromptPrefix: "crisp alpine snow ridge, frosted pine trees, warm cedar cabin lights against clear twilight snow",
    weatherBias: "snowy",
    overworldX: 50,
    overworldY: 16,
    sortOrder: 1,
  },
  {
    regionId: "meadow",
    name: "向阳平原",
    description: "阳光充沛的东侧草坡与花田，微风里带着青草与花香。",
    stylePromptPrefix: "sunlit rolling wildflower meadow, gentle breeze, pastoral glasshouse and warm golden daylight",
    weatherBias: "sunny",
    overworldX: 82,
    overworldY: 48,
    sortOrder: 2,
  },
  {
    regionId: "coast",
    name: "南岸海滨",
    description: "海风吹拂的南方港湾与灯塔堤岸，日夜都能听见温和的浪声。",
    stylePromptPrefix: "breezy southern harbor boardwalk, gentle sea mist, weathered wooden pier and lighthouse beacon",
    weatherBias: "breezy",
    overworldX: 50,
    overworldY: 84,
    sortOrder: 3,
  },
  {
    regionId: "forest",
    name: "静谧林谷",
    description: "被高大杉树与苔藓覆盖的西侧林谷，林间隐约延伸着旧电车轨道。",
    stylePromptPrefix: "quiet moss-carpeted woodland valley, dappled sunlight through tall cedars, vintage forest tram stop",
    weatherBias: "misty",
    overworldX: 18,
    overworldY: 48,
    sortOrder: 4,
  },
];

export const DEFAULT_WORLD_SLOTS: WorldSlot[] = [
  {
    slotId: "slot:town-cat-cafe",
    regionId: "town",
    label: "街角猫咪咖啡馆",
    slotType: "preset",
    overworldX: 44,
    overworldY: 56,
    anchorPlaceId: "bookshop",
    presetPlaceId: "cat-cafe",
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "书店转角飘着烘豆与猫薄荷的气息，似乎快要开张一家小咖啡馆。",
  },
  {
    slotId: "slot:town-bakery",
    regionId: "town",
    label: "深夜面包房",
    slotType: "preset",
    overworldX: 56,
    overworldY: 56,
    anchorPlaceId: "lighthouse-square",
    presetPlaceId: "midnight-bakery",
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "靠近广场的小巷夜晚常有暖黄灯光和麦香隐约透出。",
  },
  {
    slotId: "slot:town-exp-1",
    regionId: "town",
    label: "小镇自由拓展空地",
    slotType: "expansion",
    overworldX: 43,
    overworldY: 47,
    anchorPlaceId: "home-living-room",
    presetPlaceId: null,
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "小镇边缘一处安静的空屋，等待随心意布置成新的去处。",
  },
  {
    slotId: "slot:town-lot-1",
    regionId: "town",
    label: "星湾街1号宅基地",
    slotType: "town_lot",
    overworldX: 46,
    overworldY: 49,
    anchorPlaceId: "lighthouse-square",
    presetPlaceId: null,
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "面向广场的小巧单间小屋空位。",
  },
  {
    slotId: "slot:town-lot-2",
    regionId: "town",
    label: "星湾街2号宅基地",
    slotType: "town_lot",
    overworldX: 54,
    overworldY: 49,
    anchorPlaceId: "lighthouse-square",
    presetPlaceId: null,
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "紧邻书店与灯塔广场的安静小屋空位。",
  },
  {
    slotId: "slot:town-lot-3",
    regionId: "town",
    label: "星湾街3号宅基地",
    slotType: "town_lot",
    overworldX: 47,
    overworldY: 54,
    anchorPlaceId: "lighthouse-square",
    presetPlaceId: null,
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "带有小窗台的街角小屋空位。",
  },
  {
    slotId: "slot:town-lot-4",
    regionId: "town",
    label: "星湾街4号宅基地",
    slotType: "town_lot",
    overworldX: 53,
    overworldY: 54,
    anchorPlaceId: "lighthouse-square",
    presetPlaceId: null,
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "背靠微风小巷的温馨小屋空位。",
  },
  {
    slotId: "slot:coast-pier",
    regionId: "coast",
    label: "南岸海风栈桥",
    slotType: "preset",
    overworldX: 55,
    overworldY: 88,
    anchorPlaceId: "lighthouse-square",
    presetPlaceId: "seaside-pier",
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "顺着灯塔广场向南走，木栈桥正伸向温柔拍岸的海浪。",
  },
  {
    slotId: "slot:coast-exp-1",
    regionId: "coast",
    label: "海岸拓展空地",
    slotType: "expansion",
    overworldX: 44,
    overworldY: 86,
    anchorPlaceId: "lighthouse-square",
    presetPlaceId: null,
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "礁石滩旁一块平坦的木台，适合开辟新的海边角落。",
  },
  {
    slotId: "slot:snow-observatory",
    regionId: "snow-mountain",
    label: "雪岭观星台",
    slotType: "preset",
    overworldX: 50,
    overworldY: 12,
    anchorPlaceId: "home-living-room",
    presetPlaceId: "snow-observatory",
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "听说北境雪山高处有一座能看清银河与初雪的小木屋观星台。",
  },
  {
    slotId: "slot:snow-exp-1",
    regionId: "snow-mountain",
    label: "雪山拓展空地",
    slotType: "expansion",
    overworldX: 57,
    overworldY: 19,
    anchorPlaceId: "snow-observatory",
    presetPlaceId: null,
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "松林雪坡上的避风平台，可搭建热饮驿站或雪景小筑。",
  },
  {
    slotId: "slot:meadow-greenhouse",
    regionId: "meadow",
    label: "向阳玻璃花房",
    slotType: "preset",
    overworldX: 85,
    overworldY: 44,
    anchorPlaceId: "balcony",
    presetPlaceId: "meadow-greenhouse",
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "东边平原的风常带着青草与花香，阳光下好像反光着一座玻璃屋顶。",
  },
  {
    slotId: "slot:meadow-exp-1",
    regionId: "meadow",
    label: "平原拓展空地",
    slotType: "expansion",
    overworldX: 84,
    overworldY: 54,
    anchorPlaceId: "meadow-greenhouse",
    presetPlaceId: null,
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "开满野花的缓坡草坪，很适合搭起野餐亭或画架角。",
  },
  {
    slotId: "slot:forest-station",
    regionId: "forest",
    label: "林间无人站",
    slotType: "preset",
    overworldX: 15,
    overworldY: 45,
    anchorPlaceId: "bookshop",
    presetPlaceId: "forest-station",
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "西侧密林深处偶尔传来旧电车的铃铛声，似乎藏着一座无人小站。",
  },
  {
    slotId: "slot:forest-exp-1",
    regionId: "forest",
    label: "林谷拓展空地",
    slotType: "expansion",
    overworldX: 20,
    overworldY: 55,
    anchorPlaceId: "forest-station",
    presetPlaceId: null,
    occupiedPlaceId: null,
    occupiedByPersonaId: null,
    status: "available",
    teaser: "杉树林旁覆着青苔的林间空地，可以开辟成木屋茶亭。",
  },
];

export const PRESET_UNLOCKABLE_PLACES: PresetPlaceCatalogEntry[] = [
  {
    placeId: "seaside-pier",
    slotId: "slot:coast-pier",
    regionId: "coast",
    scope: "region_spot",
    name: "海风栈桥",
    kind: "outdoor",
    description: "伸向南岸海湾的木质长栈桥，海风带着咸味掠过栏杆，尽头可以望见远处的潮汐线。",
    teaser: "顺着灯塔广场向南走，木栈桥正伸向温柔拍岸的海浪。",
    unlockStoryHint: "多次在广场漫步看海或留意海边风物时，会自然走上这条栈桥。",
    tags: ["海风", "散步", "看海", "黄昏"],
    presetObjects: [
      {
        objectId: "obj:pier-telescope",
        name: "栈桥望远镜",
        description: "架在栈桥尽头的黄铜投币望远镜，镜片擦得十分明亮。",
        stateText: "镜头朝向南方海平线",
      },
      {
        objectId: "obj:pier-lantern",
        name: "防风渔灯",
        description: "挂在木桩顶端的铁艺防风玻璃灯，傍晚会亮起暖橘色微光。",
        stateText: "灯芯安静守候在玻璃罩里",
      },
    ],
    presetActions: [
      {
        actionId: "action:watch_tide",
        title: "在栈桥边听潮看海",
        posture: "resting",
        animId: "watch_tide",
      },
    ],
    unlockRule: {
      matchActionIds: ["action:stroll_square"],
      matchLocationIds: ["lighthouse-square", "balcony"],
      bilibiliKeywords: ["海", "浪", "海边", "码头", "渔港", "栈桥", "沙滩"],
      journalKeywords: ["海", "浪", "灯塔", "海风"],
      targetCount: 2,
    },
  },
  {
    placeId: "snow-observatory",
    slotId: "slot:snow-observatory",
    regionId: "snow-mountain",
    scope: "region_spot",
    name: "雪岭观星台",
    kind: "outdoor",
    description: "北境雪山半山腰的木构观星台，屋檐挂着冰晶，屋里生着小火炉，推窗就能看到整片雪夜星空。",
    teaser: "听说北境雪山高处有一座能看清银河与初雪的小木屋观星台。",
    unlockStoryHint: "反复记下夜色感想或关注雪景与星空题材时，就会发现通往雪岭的小径。",
    tags: ["雪景", "星空", "壁炉", "安静"],
    presetObjects: [
      {
        objectId: "obj:snow-fireplace",
        name: "松木小壁炉",
        description: "观星台木屋内砌着石砖的小壁炉，散发着干燥温暖的松木香。",
        stateText: "余烬微暖，炉台干净整洁",
      },
      {
        objectId: "obj:star-chart",
        name: "铜框星图仪",
        description: "标注着四季星座轨迹的旋转黄铜星盘。",
        stateText: "指针正停在冬夜猎户座方向",
      },
    ],
    presetActions: [
      {
        actionId: "action:stargaze_snow",
        title: "在雪岭木屋夜观星象",
        posture: "resting",
        animId: "stargaze_snow",
      },
    ],
    unlockRule: {
      matchActionIds: ["action:journal"],
      matchLocationIds: ["balcony"],
      bilibiliKeywords: ["雪", "冰", "滑雪", "冬", "星空", "极光", "观星", "雪山"],
      journalKeywords: ["雪", "星空", "冰", "冬夜"],
      targetCount: 2,
    },
  },
  {
    placeId: "meadow-greenhouse",
    slotId: "slot:meadow-greenhouse",
    regionId: "meadow",
    scope: "region_spot",
    name: "玻璃花房",
    kind: "garden",
    description: "向阳平原边缘通透的拱顶玻璃花房，里面种满了香草、蕨类与四季常开的小花。",
    teaser: "东边平原的风常带着青草与花香，阳光下好像反光着一座玻璃屋顶。",
    unlockStoryHint: "经常打理日常角落、照料绿植或关注园艺花草时，便会循着花香找到这座花房。",
    tags: ["花草", "阳光", "园艺", "治愈"],
    presetObjects: [
      {
        objectId: "obj:watering-can",
        name: "铜嘴洒水壶",
        description: "放在花架旁的细长嘴红铜洒水壶。",
        stateText: "壶身映着玻璃顶棚洒下的阳光",
      },
      {
        objectId: "obj:herb-shelf",
        name: "香草培育架",
        description: "摆着迷迭香、薄荷与洋甘菊的三层木架。",
        stateText: "叶片翠绿饱满，飘着淡淡清香",
      },
    ],
    presetActions: [
      {
        actionId: "action:tend_flowers",
        title: "在玻璃花房修剪浇花",
        posture: "organizing",
        animId: "tend_flowers",
      },
    ],
    unlockRule: {
      matchActionIds: ["action:tidy_room"],
      matchLocationIds: ["balcony"],
      bilibiliKeywords: ["花", "草", "园艺", "多肉", "野餐", "草原", "植物", "花房"],
      journalKeywords: ["花", "绿植", "阳光", "青草"],
      targetCount: 2,
    },
  },
  {
    placeId: "forest-station",
    slotId: "slot:forest-station",
    regionId: "forest",
    scope: "region_spot",
    name: "林间无人站",
    kind: "outdoor",
    description: "静谧林谷深处的木质旧电车站台，站牌有些褪色，林风穿过杉树梢时像在低声哼歌。",
    teaser: "西侧密林深处偶尔传来旧电车的铃铛声，似乎藏着一座无人小站。",
    unlockStoryHint: "流连书店旅行随笔或对森林铁道产生兴趣时，会在小径尽头遇见这座无人站。",
    tags: ["森林", "电车", "铁道", "怀旧"],
    presetObjects: [
      {
        objectId: "obj:station-clock",
        name: "复古站台挂钟",
        description: "悬在木质雨棚下的双面白色圆盘老挂钟。",
        stateText: "秒针缓慢而平稳地走动着",
      },
      {
        objectId: "obj:wooden-timetable",
        name: "木质时刻牌",
        description: "用粉笔手写着林谷电车班次与沿途站点的小木牌。",
        stateText: "字迹略微褪色但依然清晰可辨",
      },
    ],
    presetActions: [
      {
        actionId: "action:listen_forest",
        title: "在无人站台静听林风",
        posture: "resting",
        animId: "listen_forest",
      },
    ],
    unlockRule: {
      matchActionIds: ["action:stroll_square"],
      matchLocationIds: ["bookshop"],
      bilibiliKeywords: ["森林", "电车", "铁道", "树林", "散步", "火车", "无人站"],
      journalKeywords: ["森林", "树", "电车", "车站"],
      targetCount: 2,
    },
  },
  {
    placeId: "cat-cafe",
    slotId: "slot:town-cat-cafe",
    regionId: "town",
    scope: "town_public",
    name: "街角猫咪咖啡馆",
    kind: "shop",
    description: "书店旁暖融融的小咖啡馆，木地板上卧着几只不怕生的花猫，空气里飘着手冲咖啡香。",
    teaser: "书店转角飘着烘豆与猫薄荷的气息，似乎快要开张一家小咖啡馆。",
    unlockStoryHint: "常在书店附近散步泡茶，或关注猫咪与咖啡生活时，会顺路推开这扇木门。",
    tags: ["猫咪", "咖啡", "治愈", "小镇"],
    presetObjects: [
      {
        objectId: "obj:cat-cushion",
        name: "窗边猫窝软垫",
        description: "铺在采光最好的飘窗上的厚实针织猫窝。",
        stateText: "一只橘白花猫正蜷在上面打盹",
      },
      {
        objectId: "obj:coffee-bar",
        name: "手冲咖啡吧台",
        description: "摆着铜壶、磨豆机与手绘菜单的原木吧台。",
        stateText: "温水壶冒着淡淡白雾，豆香柔和",
      },
    ],
    presetActions: [
      {
        actionId: "action:pet_cats",
        title: "在猫咖喝咖啡撸猫",
        posture: "resting",
        animId: "pet_cats",
      },
    ],
    unlockRule: {
      matchActionIds: ["action:brew_tea"],
      matchLocationIds: ["bookshop"],
      bilibiliKeywords: ["猫", "猫咪", "咖啡", "甜点", "下午茶", "猫咖"],
      journalKeywords: ["猫", "咖啡", "下午茶", "甜点"],
      targetCount: 2,
    },
  },
  {
    placeId: "midnight-bakery",
    slotId: "slot:town-bakery",
    regionId: "town",
    scope: "town_public",
    name: "深夜面包房",
    kind: "shop",
    description: "只在暮色后点亮暖黄招牌的小面包房，橱窗里常摆着刚出炉的可颂、贝果和黄油餐包。",
    teaser: "靠近广场的小巷夜晚常有暖黄灯光和麦香隐约透出。",
    unlockStoryHint: "喜欢在厨房准备茶点或在夜晚留意烘焙美味时，会被麦香引到这里。",
    tags: ["面包", "烘焙", "夜宵", "麦香"],
    presetObjects: [
      {
        objectId: "obj:bread-oven",
        name: "石窑烤炉",
        description: "砖砌的小型面包窑炉，余温让整间屋子都暖洋洋的。",
        stateText: "炉门半掩，透出柔和麦香与余温",
      },
      {
        objectId: "obj:pastry-counter",
        name: "玻璃面包橱窗",
        description: "垫着牛皮纸的木质分层陈列柜。",
        stateText: "摆着几盘金黄酥脆的新鲜可颂",
      },
    ],
    presetActions: [
      {
        actionId: "action:bake_bread",
        title: "在面包房闻香挑选面包",
        posture: "organizing",
        animId: "bake_bread",
      },
    ],
    unlockRule: {
      matchActionIds: ["action:brew_tea"],
      matchLocationIds: ["kitchen", "lighthouse-square"],
      bilibiliKeywords: ["面包", "烘焙", "蛋糕", "美食", "夜宵", "烤", "甜品"],
      journalKeywords: ["面包", "点心", "烘焙", "可颂"],
      targetCount: 2,
    },
  },
];

const DEFAULT_BUILTIN_PLACE_IDS = new Set([
  "home-living-room",
  "study-desk",
  "kitchen",
  "balcony",
  "bookshop",
  "lighthouse-square",
  "private-storage",
]);

const DEFAULT_PLACES: WorldPlace[] = [
  {
    placeId: "home-living-room",
    name: "客厅",
    kind: "home",
    description: "日常共同生活的客厅，光线柔和，书桌和沙发都在视野内。",
    isPrivate: false,
    connections: ["study-desk", "kitchen", "balcony", "lighthouse-square"],
    regionId: "town",
    slotId: null,
    scope: "residence",
    ownerPersonaId: null,
    discoveredBy: null,
    sourceType: "builtin",
  },
  {
    placeId: "study-desk",
    name: "书房与书桌",
    kind: "room",
    description: "摆着台灯、笔记本和未读完的短篇书。",
    isPrivate: false,
    connections: ["home-living-room"],
    regionId: "town",
    slotId: null,
    scope: "residence",
    ownerPersonaId: null,
    discoveredBy: null,
    sourceType: "builtin",
  },
  {
    placeId: "kitchen",
    name: "厨房与餐台",
    kind: "room",
    description: "可以泡茶或准备简单点心的小厨房。",
    isPrivate: false,
    connections: ["home-living-room"],
    regionId: "town",
    slotId: null,
    scope: "residence",
    ownerPersonaId: null,
    discoveredBy: null,
    sourceType: "builtin",
  },
  {
    placeId: "balcony",
    name: "阳台",
    kind: "outdoor_home",
    description: "通风安静的阳台，能看到街区灯光和天气变化。",
    isPrivate: false,
    connections: ["home-living-room"],
    regionId: "town",
    slotId: null,
    scope: "residence",
    ownerPersonaId: null,
    discoveredBy: null,
    sourceType: "builtin",
  },
  {
    placeId: "lighthouse-square",
    name: "不打烊的灯塔广场",
    kind: "square",
    description: "街区中心的开放广场，可以散步和观察天气。",
    isPrivate: false,
    connections: ["home-living-room", "bookshop"],
    regionId: "coast",
    slotId: null,
    scope: "town_public",
    ownerPersonaId: null,
    discoveredBy: null,
    sourceType: "builtin",
  },
  {
    placeId: "bookshop",
    name: "街角书店",
    kind: "shop",
    description: "安静的独立书店，适合挑选下一本想读的书。",
    isPrivate: false,
    connections: ["lighthouse-square"],
    regionId: "town",
    slotId: null,
    scope: "town_public",
    ownerPersonaId: null,
    discoveredBy: null,
    sourceType: "builtin",
  },
  {
    placeId: "private-storage",
    name: "未授权私密储藏室",
    kind: "private",
    description: "受权限隔离的私密空间，不可由模型随意到达或枚举。",
    isPrivate: true,
    connections: ["home-living-room"],
    regionId: "town",
    slotId: null,
    scope: "residence",
    ownerPersonaId: null,
    discoveredBy: null,
    sourceType: "builtin",
  },
];

interface DefaultObjectSeed {
  objectId: string;
  placeId: string;
  name: string;
  description: string;
  stateText: string;
}

const DEFAULT_OBJECTS: DefaultObjectSeed[] = [
  {
    objectId: "obj:window-plant",
    placeId: "home-living-room",
    name: "窗台绿植",
    description: "摆在客厅窗台的一盆常绿小盆栽，阳光照过来时叶片很精神。",
    stateText: "叶片舒展，泥土微微湿润",
  },
  {
    objectId: "obj:floor-lamp",
    placeId: "home-living-room",
    name: "暖黄落地灯",
    description: "沙发旁的米白色布艺灯罩落地灯。",
    stateText: "灯开关合着，静静立在沙发一侧",
  },
  {
    objectId: "obj:piano",
    placeId: "home-living-room",
    name: "旧钢琴",
    description: "客厅角落里陪伴多年的立式旧钢琴，琴盖擦得很干净。",
    stateText: "琴盖合着，谱架上放着翻旧的乐谱",
  },
  {
    objectId: "obj:desk-lamp",
    placeId: "study-desk",
    name: "台灯",
    description: "书桌左上角的金属折叠台灯。",
    stateText: "灯头朝向桌面，处于待用状态",
  },
  {
    objectId: "obj:short-story-book",
    placeId: "study-desk",
    name: "短篇集",
    description: "摊在书桌上的日常短篇小说集。",
    stateText: "夹着一枚纸质书签，停在第三章",
  },
  {
    objectId: "obj:journal-book",
    placeId: "study-desk",
    name: "牛皮纸手账本",
    description: "用来记录每日零碎念头与发现的厚实手账本。",
    stateText: "摊开在空白新页旁，钢笔压在折痕上",
  },
  {
    objectId: "obj:tea-set",
    placeId: "kitchen",
    name: "陶瓷茶具",
    description: "一套素雅的米色陶瓷茶壶与两个小茶杯。",
    stateText: "洗净晾干，整齐摆在木质茶盘上",
  },
  {
    objectId: "obj:dessert-plate",
    placeId: "kitchen",
    name: "点心盘",
    description: "餐台中央的小白瓷盘，常用来放小饼干或水果。",
    stateText: "盘面干净，放在餐台一角",
  },
  {
    objectId: "obj:rattan-chair",
    placeId: "balcony",
    name: "藤椅",
    description: "阳台角落一把编织细密的休闲藤椅。",
    stateText: "椅垫蓬松，面向街区灯光的方向",
  },
  {
    objectId: "obj:wind-chime",
    placeId: "balcony",
    name: "玻璃风铃",
    description: "挂在阳台屋檐下的透明玻璃风铃。",
    stateText: "随微风轻轻晃动，偶尔发出清脆声响",
  },
  {
    objectId: "obj:lighthouse-vane",
    placeId: "lighthouse-square",
    name: "夜光风向标",
    description: "灯塔广场边缘带有淡青夜光涂层的铁艺风向标。",
    stateText: "指针平稳地朝向东南方",
  },
  {
    objectId: "obj:square-bench",
    placeId: "lighthouse-square",
    name: "广场长椅",
    description: "面对广场中央灯塔的木质长椅。",
    stateText: "木面干净，上面落着几片树叶",
  },
  {
    objectId: "obj:new-books-shelf",
    placeId: "bookshop",
    name: "新书展示台",
    description: "书店入口处陈列近期推荐书目的木质展示台。",
    stateText: "新书按主题码放得整整齐齐",
  },
  {
    objectId: "obj:bookstore-board",
    placeId: "bookshop",
    name: "店长留言板",
    description: "贴着手写书评与近期读书会预告的小黑板。",
    stateText: "写着本周推荐的几句手写随笔",
  },
  {
    objectId: "obj:private-box",
    placeId: "private-storage",
    name: "私密收纳盒",
    description: "受权限隔离的私密收纳盒，禁止对外暴露或交互。",
    stateText: "上锁封存中",
  },
];

const ACTIVITY_META: Record<
  string,
  { title: string; posture: ActorPosture; allowedLocations?: string[] }
> = {
  "action:read_book": {
    title: "阅读短篇书籍",
    posture: "reading",
    allowedLocations: ["home-living-room", "study-desk", "bookshop", "balcony"],
  },
  "action:journal": {
    title: "整理今日随笔与思考",
    posture: "reading",
    allowedLocations: ["home-living-room", "study-desk"],
  },
  "action:tidy_room": {
    title: "整理客厅与桌面",
    posture: "organizing",
    allowedLocations: ["home-living-room", "study-desk", "kitchen"],
  },
  "action:brew_tea": {
    title: "泡一杯热茶休息片刻",
    posture: "resting",
    allowedLocations: ["kitchen", "home-living-room", "balcony"],
  },
  "action:stroll_square": {
    title: "在广场散步观察周边",
    posture: "walking",
    allowedLocations: ["lighthouse-square", "balcony"],
  },
  "action:sleep": {
    title: "回卧室上床安心入睡",
    posture: "sleeping",
    allowedLocations: ["study-desk"],
  },
  "action:wake_up": {
    title: "清晨醒来整理精神",
    posture: "idle",
    allowedLocations: ["study-desk", "home-living-room"],
  },
};

function stableDigest(value: unknown): string {
  const canonical = (v: unknown): string => {
    if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
    if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
    return `{${Object.entries(v as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, item]) => `${JSON.stringify(k)}:${canonical(item)}`)
      .join(",")}}`;
  };
  return crypto.createHash("sha256").update(canonical(value)).digest("hex");
}

// All three history views share the fact token of the committing event. Filter before
// LIMIT so unrelated activity stays visible even after a burst of item actions.
const ITEM_EVENT_KINDS_SQL = `('item_taken','item_placed','item_used','item_acquired','item_worn','item_taken_off','item_crafted','item_reserved','item_reservation_released','target_observed')`;

// A reproducible version of the issued menu, not a bearer token. The reducer still
// checks actor authority and matches the exact target tuple and revisions under lock.
function decisionVersion(presence: ActorPresence, allowed: AllowedTransition[]): string {
  const { personaId, factToken, runtimeGeneration, authorityEpoch, currentLocationId, enabled, posture } = presence;
  return `opp_${stableDigest({ personaId, factToken, runtimeGeneration, authorityEpoch, currentLocationId, enabled, posture, allowed })}`;
}

function newToken(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

function dayString(ms: number, timeZone = "Asia/Shanghai"): string {
  return getLocalTimeParts(ms, timeZone).localTimeText.slice(0, 10);
}

function sanitizeBoundedNote(raw: string | undefined, maxLen = 120): string {
  if (typeof raw !== "string") return "";
  const normalized = raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return "";
  return normalized.slice(0, maxLen).trim();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const MAX_PUBLIC_WORLD_PLACES = 30;
const MAX_TOTAL_WORLD_PLACES = 50;

const REGION_AFFINITY_KEYWORDS: Record<WorldRegionId, string[]> = {
  "snow-mountain": ["雪", "冰", "滑", "冬", "寒", "星空", "极光", "观星", "snow", "ski", "ice"],
  coast: ["海", "湾", "滩", "港", "浪", "灯塔", "栈桥", "潮", "码头", "coast", "sea", "beach", "pier"],
  forest: ["林", "森", "木", "电车", "树", "铁道", "无人站", "forest", "wood", "tram"],
  meadow: ["花", "草", "原", "田", "绿植", "花房", "园艺", "阳光", "meadow", "flower", "greenhouse"],
  town: ["镇", "书店", "咖啡", "面包", "猫", "客厅", "书房", "广场", "town", "bookshop", "cafe", "bakery"],
};

function normalizeRegionId(raw: unknown): WorldRegionId {
  if (typeof raw === "string" && (WORLD_REGION_IDS as readonly string[]).includes(raw)) {
    return raw as WorldRegionId;
  }
  return "town";
}

function inferRegionIdFromText(name: string, fallbackId = ""): WorldRegionId {
  const match = (text: string): WorldRegionId | null => {
    if (!text) return null;
    if (/(雪|冰|滑|snow|ski|ice)/i.test(text)) return "snow-mountain";
    if (/(海|湾|滩|港|coast|sea|beach|pier|harbor)/i.test(text)) return "coast";
    if (/(林|森|木|电车|forest|wood|tram|station)/i.test(text)) return "forest";
    if (/(花|草|原|田|meadow|flower|field|greenhouse)/i.test(text)) return "meadow";
    return null;
  };
  return match(name) ?? match(fallbackId) ?? "town";
}

export class EmaBetaWorldKernelStore {
  readonly sources: S5WorldSources;
  readonly bookJourneys: S5BookJourneys;
  private readonly db: DatabaseSync;
  private readonly invalidationListeners = new Set<(hint: KernelInvalidationHint) => void>();
  private txDepth = 0;
  private pendingHints: KernelInvalidationHint[] = [];

  constructor(readonly dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.initSchema();
    this.seedKernelMeta();
    this.seedDefaultKillSwitches();
    for (const ddl of [
      "ALTER TABLE proactive_preferences ADD COLUMN awaiting_reply INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE proactive_preferences ADD COLUMN last_sent_at_ms INTEGER",
      "ALTER TABLE world_places ADD COLUMN region_id TEXT NOT NULL DEFAULT 'town'",
      "ALTER TABLE world_places ADD COLUMN slot_id TEXT",
      "ALTER TABLE world_places ADD COLUMN scope TEXT NOT NULL DEFAULT 'town_public'",
      "ALTER TABLE world_places ADD COLUMN owner_persona_id TEXT",
      "ALTER TABLE world_places ADD COLUMN discovered_by TEXT",
      "ALTER TABLE world_places ADD COLUMN source_type TEXT NOT NULL DEFAULT 'builtin'",
      "ALTER TABLE daily_plans ADD COLUMN revision INTEGER NOT NULL DEFAULT 1",
    ]) {
      try { this.db.exec(ddl); } catch {}
    }
    this.ensureColumnExists("world_objects", "migrated_item_id", "TEXT");
    this.ensureColumnExists("world_objects", "projection_only", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumnExists("s3_goals", "source_ref", "TEXT");
    this.ensureColumnExists("s3_goals", "target_place_id", "TEXT");
    this.ensureColumnExists("s3_goals", "target_action_id", "TEXT");
    this.ensureColumnExists("s3_goals", "target_item_id", "TEXT");
    this.ensureColumnExists("s3_goals", "last_feedback", "TEXT");
    this.seedDefaultRegions();
    this.seedDefaultSlots();
    this.seedDefaultPlaces();
    this.backfillWorldModel();
    this.seedDefaultContainers();
    this.seedDefaultObjects();
    this.sources = new S5WorldSources(this.db, this, (fn) => this.runInTx(fn));
    this.bookJourneys = new S5BookJourneys(this.db, this, (fn) => this.runInTx(fn), (intent) => this.commitIntent(intent));
  }

  private ensureColumnExists(tableName: string, columnName: string, columnDef: string): void {
    const cols = this.db
      .prepare(`PRAGMA table_info(${tableName})`)
      .all() as Array<Record<string, unknown>>;
    if (!cols.some((c) => String(c.name) === columnName)) {
      this.db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`);
    }
  }

  close(): void {
    this.db.close();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS world_regions (
        region_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        style_prompt_prefix TEXT NOT NULL,
        weather_bias TEXT NOT NULL,
        overworld_x REAL NOT NULL,
        overworld_y REAL NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS world_slots (
        slot_id TEXT PRIMARY KEY,
        region_id TEXT NOT NULL,
        label TEXT NOT NULL,
        slot_type TEXT NOT NULL,
        overworld_x REAL NOT NULL,
        overworld_y REAL NOT NULL,
        anchor_place_id TEXT NOT NULL,
        preset_place_id TEXT,
        occupied_place_id TEXT,
        occupied_by_persona_id TEXT,
        status TEXT NOT NULL,
        teaser TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS persona_exploration_progress (
        persona_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        region_id TEXT NOT NULL,
        progress_count INTEGER NOT NULL DEFAULT 0,
        target_count INTEGER NOT NULL DEFAULT 1,
        affinity_score REAL NOT NULL DEFAULT 0,
        last_signal_source TEXT NOT NULL DEFAULT '',
        evidence_summary TEXT NOT NULL DEFAULT '',
        unlocked_at INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (persona_id, target_id)
      );

      CREATE TABLE IF NOT EXISTS world_places (
        place_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        description TEXT NOT NULL,
        is_private INTEGER NOT NULL DEFAULT 0,
        connections_json TEXT NOT NULL,
        region_id TEXT NOT NULL DEFAULT 'town',
        slot_id TEXT,
        scope TEXT NOT NULL DEFAULT 'town_public',
        owner_persona_id TEXT,
        discovered_by TEXT,
        source_type TEXT NOT NULL DEFAULT 'builtin'
      );

      CREATE TABLE IF NOT EXISTS world_objects (
        object_id TEXT PRIMARY KEY,
        place_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        state_text TEXT NOT NULL,
        interaction_count INTEGER NOT NULL DEFAULT 0,
        last_interacted_by TEXT,
        last_interacted_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS actor_presence (
        persona_id TEXT PRIMARY KEY,
        current_location_id TEXT NOT NULL,
        posture TEXT NOT NULL,
        fact_token TEXT NOT NULL,
        authority_epoch INTEGER NOT NULL DEFAULT 1,
        runtime_generation INTEGER NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS actor_knowledge (
        persona_id TEXT NOT NULL,
        topic_key TEXT NOT NULL,
        statement TEXT NOT NULL,
        epistemic_status TEXT NOT NULL,
        evidence_id TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (persona_id, topic_key)
      );

      CREATE TABLE IF NOT EXISTS s3_goals (
        goal_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        status TEXT NOT NULL,
        progress_count INTEGER NOT NULL DEFAULT 0,
        target_count INTEGER NOT NULL DEFAULT 3,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS actor_experiences (
        experience_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('setback','thought','highlight')),
        reason_code TEXT,
        place_id TEXT,
        source_event_id TEXT,
        summary TEXT NOT NULL,
        subjective_note TEXT,
        occurred_at INTEGER NOT NULL,
        shared_in_chat INTEGER NOT NULL DEFAULT 0,
        shared_proactively INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_actor_experiences_persona_time
        ON actor_experiences(persona_id, occurred_at DESC);

      CREATE TABLE IF NOT EXISTS s3_proposals (
        proposal_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        title TEXT NOT NULL,
        suggested_action_id TEXT NOT NULL,
        target_location_id TEXT,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        rescheduled_note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS life_activities (
        activity_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        action_id TEXT NOT NULL,
        title TEXT NOT NULL,
        location_id TEXT NOT NULL,
        status TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 1,
        last_error TEXT,
        goal_id TEXT,
        proposal_id TEXT,
        fact_token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS committed_events (
        event_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        location_id TEXT NOT NULL,
        fact_token TEXT NOT NULL,
        authority_epoch INTEGER NOT NULL,
        activity_id TEXT,
        goal_id TEXT,
        occurred_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS shared_episodes (
        episode_id TEXT PRIMARY KEY,
        natural_key TEXT NOT NULL UNIQUE,
        persona_id TEXT NOT NULL,
        day_date TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        surfaces_json TEXT NOT NULL,
        fact_token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS commit_receipts (
        receipt_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        payload_digest TEXT NOT NULL,
        receipt_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS execution_guard (
        token_id TEXT PRIMARY KEY,
        natural_key TEXT NOT NULL,
        attempt_number INTEGER NOT NULL,
        maximum_attempts INTEGER NOT NULL,
        status TEXT NOT NULL,
        lease_expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        settled_at INTEGER,
        UNIQUE (natural_key, attempt_number)
      );

      CREATE TABLE IF NOT EXISTS kernel_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_plans (
        plan_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        day_date TEXT NOT NULL,
        items_json TEXT NOT NULL,
        model TEXT,
        source TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (persona_id, day_date)
      );

      CREATE TABLE IF NOT EXISTS effect_evidence (
        evidence_id TEXT PRIMARY KEY,
        world_id TEXT NOT NULL DEFAULT 'default_world',
        persona_id TEXT NOT NULL,
        activity_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        fact_token TEXT NOT NULL,
        action_id TEXT NOT NULL,
        primitive TEXT NOT NULL,
        target_ref TEXT NOT NULL,
        pre_revision INTEGER NOT NULL,
        post_revision INTEGER NOT NULL,
        from_ref TEXT,
        to_ref TEXT,
        location_id TEXT,
        item_id TEXT,
        container_id TEXT,
        outcome TEXT NOT NULL,
        occurred_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_effect_evidence_persona_time
        ON effect_evidence(persona_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_effect_evidence_event
        ON effect_evidence(event_id);

      CREATE TABLE IF NOT EXISTS custom_world_actions (
        action_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        posture TEXT NOT NULL,
        allowed_locations_json TEXT,
        anim_id TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS kill_switches (
        switch_key TEXT PRIMARY KEY,
        disabled INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_budget_ledger (
        natural_key TEXT PRIMARY KEY,
        task_type TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        text_attempts INTEGER NOT NULL DEFAULT 0,
        embedding_attempts INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        retrieval_tokens INTEGER NOT NULL DEFAULT 0,
        context_items INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        exhausted INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_budget_totals (
        day_date TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        text_attempts INTEGER NOT NULL DEFAULT 0,
        embedding_attempts INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        retrieval_tokens INTEGER NOT NULL DEFAULT 0,
        context_items INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (day_date, scope_key)
      );

      CREATE TABLE IF NOT EXISTS proactive_preferences (
        persona_id TEXT NOT NULL,
        category TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        paused_until_ms INTEGER,
        consecutive_unanswered INTEGER NOT NULL DEFAULT 0,
        pause_reason TEXT,
        awaiting_reply INTEGER NOT NULL DEFAULT 0,
        last_sent_at_ms INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (persona_id, category)
      );

      CREATE TABLE IF NOT EXISTS proactive_candidates (
        candidate_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        category TEXT NOT NULL,
        day_date TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        source_digest TEXT NOT NULL,
        business_natural_key TEXT NOT NULL,
        title TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notification_decisions (
        decision_id TEXT PRIMARY KEY,
        candidate_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        category TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        business_natural_key TEXT NOT NULL UNIQUE,
        decision TEXT NOT NULL,
        reason_code TEXT NOT NULL,
        requires_model_call INTEGER NOT NULL DEFAULT 0,
        shadow_only INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_journals (
        persona_id TEXT NOT NULL,
        day_date TEXT NOT NULL,
        scheduled_minute INTEGER NOT NULL,
        status TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        story_text TEXT NOT NULL DEFAULT '',
        image_prompt TEXT NOT NULL DEFAULT '',
        image_file TEXT NOT NULL DEFAULT '',
        cost_usd REAL NOT NULL DEFAULT 0,
        channel_id TEXT NOT NULL DEFAULT '',
        message_id TEXT NOT NULL DEFAULT '',
        source_summary TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        delivered_at_ms INTEGER,
        PRIMARY KEY (persona_id, day_date)
      );

      CREATE TABLE IF NOT EXISTS item_definitions (
        type_id TEXT PRIMARY KEY,
        revision INTEGER NOT NULL DEFAULT 1,
        display_name TEXT NOT NULL,
        category TEXT NOT NULL,
        unit TEXT NOT NULL DEFAULT 'copy',
        stack_policy TEXT NOT NULL DEFAULT 'singleton',
        allowed_uses_json TEXT NOT NULL DEFAULT '[]',
        default_meta_json TEXT NOT NULL DEFAULT '{}'
      );

      CREATE TABLE IF NOT EXISTS world_items (
        item_id TEXT PRIMARY KEY,
        world_id TEXT NOT NULL DEFAULT 'default_world',
        definition_ref TEXT NOT NULL,
        owner_persona_id TEXT,
        quantity INTEGER NOT NULL DEFAULT 1,
        lifecycle TEXT NOT NULL DEFAULT 'active',
        origin_event_id TEXT,
        legacy_object_id TEXT UNIQUE,
        revision INTEGER NOT NULL DEFAULT 1,
        state_text TEXT NOT NULL DEFAULT '',
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS world_containers (
        container_id TEXT PRIMARY KEY,
        world_id TEXT NOT NULL DEFAULT 'default_world',
        place_id TEXT NOT NULL,
        anchor_object_id TEXT,
        container_kind TEXT NOT NULL,
        label TEXT NOT NULL,
        access_policy TEXT NOT NULL DEFAULT 'public',
        owner_persona_id TEXT,
        capacity INTEGER NOT NULL DEFAULT 8,
        accepted_types_json TEXT NOT NULL DEFAULT '["*"]',
        is_open INTEGER NOT NULL DEFAULT 1,
        parent_container_id TEXT,
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS item_placements (
        world_id TEXT NOT NULL DEFAULT 'default_world',
        item_id TEXT NOT NULL,
        placement_type TEXT NOT NULL,
        holder_persona_id TEXT,
        place_id TEXT,
        container_id TEXT,
        slot_id TEXT,
        revision INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (world_id, item_id)
      );

      CREATE INDEX IF NOT EXISTS idx_item_placements_place
        ON item_placements(world_id, place_id);
      CREATE INDEX IF NOT EXISTS idx_item_placements_holder
        ON item_placements(world_id, holder_persona_id);

      CREATE TABLE IF NOT EXISTS item_observations (
        persona_id TEXT NOT NULL,
        target_ref TEXT NOT NULL,
        observed_revision INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'unknown',
        snapshot_json TEXT NOT NULL DEFAULT '{}',
        evidence_id TEXT,
        observed_at INTEGER NOT NULL,
        PRIMARY KEY (persona_id, target_ref)
      );

      CREATE TABLE IF NOT EXISTS item_reservations (
        reservation_id TEXT PRIMARY KEY,
        world_id TEXT NOT NULL DEFAULT 'default_world',
        item_id TEXT NOT NULL,
        holder_activity_id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        expires_at INTEGER NOT NULL,
        fence_token TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
      );

      CREATE INDEX IF NOT EXISTS idx_item_reservations_item
        ON item_reservations(world_id, item_id, status);

      CREATE TABLE IF NOT EXISTS item_ledger (
        ledger_id TEXT PRIMARY KEY,
        effect_key TEXT NOT NULL UNIQUE,
        world_id TEXT NOT NULL DEFAULT 'default_world',
        item_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        primitive TEXT NOT NULL,
        from_ref TEXT NOT NULL,
        to_ref TEXT NOT NULL,
        quantity_delta INTEGER NOT NULL DEFAULT 0,
        reason TEXT NOT NULL,
        event_id TEXT NOT NULL,
        pre_revision INTEGER NOT NULL,
        post_revision INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_item_ledger_item
        ON item_ledger(world_id, item_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS item_legacy_mappings (
        world_id TEXT NOT NULL DEFAULT 'default_world',
        legacy_object_id TEXT NOT NULL,
        item_id TEXT UNIQUE,
        status TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        migrated_at INTEGER NOT NULL,
        PRIMARY KEY (world_id, legacy_object_id)
      );

      CREATE TABLE IF NOT EXISTS source_stock_ledger (
        world_id TEXT NOT NULL DEFAULT 'default_world',
        source_id TEXT NOT NULL,
        day_date TEXT NOT NULL,
        remaining INTEGER NOT NULL,
        max_daily INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (world_id, source_id, day_date)
      );

      CREATE TABLE IF NOT EXISTS world_source_offerings (
        source_id TEXT PRIMARY KEY,
        world_id TEXT NOT NULL DEFAULT 'default_world',
        place_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        item_name TEXT NOT NULL,
        category TEXT NOT NULL,
        unit TEXT NOT NULL,
        servings INTEGER NOT NULL DEFAULT 1,
        daily_quota INTEGER NOT NULL,
        opens_hour INTEGER NOT NULL,
        closes_hour INTEGER NOT NULL,
        allowed_uses_json TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS actor_needs (
        persona_id TEXT PRIMARY KEY,
        hunger INTEGER NOT NULL DEFAULT 25,
        fatigue INTEGER NOT NULL DEFAULT 20,
        mood INTEGER NOT NULL DEFAULT 75,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS world_social_events (
        event_id TEXT PRIMARY KEY,
        world_id TEXT NOT NULL,
        place_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        target_id TEXT,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        text TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_world_social_events_place_time
        ON world_social_events(world_id, place_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS world_social_invitations (
        invitation_id TEXT PRIMARY KEY,
        world_id TEXT NOT NULL,
        from_persona_id TEXT NOT NULL,
        to_persona_id TEXT NOT NULL,
        activity_kind TEXT NOT NULL,
        place_id TEXT NOT NULL,
        message TEXT NOT NULL,
        status TEXT NOT NULL,
        version INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_world_social_invitations_actors
        ON world_social_invitations(world_id, from_persona_id, to_persona_id, status);

      CREATE TABLE IF NOT EXISTS actor_social_bonds (
        persona_id TEXT NOT NULL,
        peer_id TEXT NOT NULL,
        warmth INTEGER NOT NULL DEFAULT 50,
        familiarity INTEGER NOT NULL DEFAULT 0,
        last_summary TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (persona_id, peer_id)
      );

      CREATE TABLE IF NOT EXISTS world_events (
        event_id TEXT PRIMARY KEY,
        natural_key TEXT NOT NULL UNIQUE,
        world_id TEXT NOT NULL DEFAULT 'default_world',
        event_kind TEXT NOT NULL,
        scope TEXT NOT NULL,
        place_id TEXT NOT NULL,
        target_ref TEXT,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        provenance_kind TEXT NOT NULL,
        provenance_ref TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        starts_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        resolved_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_world_events_status_expires
        ON world_events(status, expires_at);
      CREATE INDEX IF NOT EXISTS idx_world_events_place_status
        ON world_events(place_id, status);
    `);
  }

  private seedDefaultRegions(): void {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO world_regions (
        region_id, name, description, style_prompt_prefix, weather_bias, overworld_x, overworld_y, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of DEFAULT_WORLD_REGIONS) {
      stmt.run(
        r.regionId,
        r.name,
        r.description,
        r.stylePromptPrefix,
        r.weatherBias,
        r.overworldX,
        r.overworldY,
        r.sortOrder,
      );
    }
  }

  private seedDefaultSlots(): void {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO world_slots (
        slot_id, region_id, label, slot_type, overworld_x, overworld_y,
        anchor_place_id, preset_place_id, occupied_place_id, occupied_by_persona_id, status, teaser
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const s of DEFAULT_WORLD_SLOTS) {
      stmt.run(
        s.slotId,
        s.regionId,
        s.label,
        s.slotType,
        s.overworldX,
        s.overworldY,
        s.anchorPlaceId,
        s.presetPlaceId,
        s.occupiedPlaceId,
        s.occupiedByPersonaId,
        s.status,
        s.teaser,
      );
    }
  }

  private seedDefaultPlaces(): void {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO world_places (
        place_id, name, kind, description, is_private, connections_json,
        region_id, slot_id, scope, owner_persona_id, discovered_by, source_type
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of DEFAULT_PLACES) {
      stmt.run(
        p.placeId,
        p.name,
        p.kind,
        p.description,
        p.isPrivate ? 1 : 0,
        JSON.stringify(p.connections),
        p.regionId ?? "town",
        p.slotId ?? null,
        p.scope ?? "town_public",
        p.ownerPersonaId ?? null,
        p.discoveredBy ?? null,
        p.sourceType ?? "builtin",
      );
    }
  }

  private backfillWorldModel(): void {
    this.runInTx(() => {
      // Backfill 7 default places cleanly without touching connections_json or owner_persona_id.
      this.db
        .prepare(
          `UPDATE world_places
           SET region_id = 'town', scope = 'residence', source_type = 'builtin'
           WHERE place_id IN ('home-living-room', 'study-desk', 'kitchen', 'balcony')`,
        )
        .run();
      this.db
        .prepare(
          `UPDATE world_places
           SET region_id = 'town', scope = 'town_public', source_type = 'builtin'
           WHERE place_id = 'bookshop'`,
        )
        .run();
      this.db
        .prepare(
          `UPDATE world_places
           SET region_id = 'coast', scope = 'town_public', source_type = 'builtin'
           WHERE place_id = 'lighthouse-square'`,
        )
        .run();
      this.db
        .prepare(
          `UPDATE world_places
           SET region_id = 'town', scope = 'residence', source_type = 'builtin', is_private = 1
           WHERE place_id = 'private-storage'`,
        )
        .run();

      // Migrate legacy user custom places idempotently while preserving connections_json and minimap_layout.
      const legacyCustomRows = this.db
        .prepare(
          `SELECT place_id, name FROM world_places
           WHERE place_id NOT IN (
             'home-living-room', 'study-desk', 'kitchen', 'balcony',
             'bookshop', 'lighthouse-square', 'private-storage'
           )
             AND source_type = 'builtin'
             AND slot_id IS NULL`,
        )
        .all() as Array<Record<string, unknown>>;

      const updateLegacyStmt = this.db.prepare(
        `UPDATE world_places
         SET source_type = 'custom', scope = 'region_spot', region_id = ?
         WHERE place_id = ?`,
      );
      for (const row of legacyCustomRows) {
        const placeId = String(row.place_id);
        const name = String(row.name || "");
        const inferredRegion = inferRegionIdFromText(name, placeId);
        updateLegacyStmt.run(inferredRegion, placeId);
      }
    });
  }

  private seedDefaultContainers(): void {
    const defaults: Array<{
      containerId: string;
      placeId: string;
      anchorObjectId: string | null;
      containerKind: ContainerKind;
      label: string;
      accessPolicy: ContainerAccessPolicy;
      ownerPersonaId: string | null;
      capacity: number;
      acceptedTypes: string[];
      isOpen: boolean;
    }> = [
      {
        containerId: "slot:home-living-room:surface",
        placeId: "home-living-room",
        anchorObjectId: null,
        containerKind: "place_surface",
        label: "客厅茶几台面",
        accessPolicy: "public",
        ownerPersonaId: null,
        capacity: 8,
        acceptedTypes: ["*"],
        isOpen: true,
      },
      {
        containerId: "slot:study-desk:surface",
        placeId: "study-desk",
        anchorObjectId: null,
        containerKind: "place_surface",
        label: "书房书桌台面",
        accessPolicy: "public",
        ownerPersonaId: null,
        capacity: 8,
        acceptedTypes: ["*"],
        isOpen: true,
      },
      {
        containerId: "slot:kitchen:surface",
        placeId: "kitchen",
        anchorObjectId: null,
        containerKind: "place_surface",
        label: "厨房餐台表面",
        accessPolicy: "public",
        ownerPersonaId: null,
        capacity: 8,
        acceptedTypes: ["*"],
        isOpen: true,
      },
      {
        containerId: "slot:balcony:surface",
        placeId: "balcony",
        anchorObjectId: null,
        containerKind: "place_surface",
        label: "阳台台面",
        accessPolicy: "public",
        ownerPersonaId: null,
        capacity: 8,
        acceptedTypes: ["*"],
        isOpen: true,
      },
      {
        containerId: "slot:balcony:reading-ledge",
        placeId: "balcony",
        anchorObjectId: null,
        containerKind: "place_surface",
        label: "阳台窗边阅读搁板",
        accessPolicy: "public",
        ownerPersonaId: null,
        capacity: 4,
        acceptedTypes: ["*"],
        isOpen: true,
      },
      {
        containerId: "slot:bookshop:surface",
        placeId: "bookshop",
        anchorObjectId: null,
        containerKind: "place_surface",
        label: "书店阅览桌台面",
        accessPolicy: "public",
        ownerPersonaId: null,
        capacity: 8,
        acceptedTypes: ["*"],
        isOpen: true,
      },
      {
        containerId: "slot:lighthouse-square:surface",
        placeId: "lighthouse-square",
        anchorObjectId: "obj:square-bench",
        containerKind: "place_surface",
        label: "广场长椅旁台面",
        accessPolicy: "public",
        ownerPersonaId: null,
        capacity: 8,
        acceptedTypes: ["*"],
        isOpen: true,
      },
      {
        containerId: "slot:private-storage:box",
        placeId: "private-storage",
        anchorObjectId: "obj:private-box",
        containerKind: "container_object",
        label: "私密收纳盒",
        accessPolicy: "owner_only",
        ownerPersonaId: null,
        capacity: 4,
        acceptedTypes: ["*"],
        isOpen: false,
      },
    ];
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO world_containers (
        container_id, world_id, place_id, anchor_object_id, container_kind,
        label, access_policy, owner_persona_id, capacity, accepted_types_json,
        is_open, parent_container_id, revision
      ) VALUES (?, 'default_world', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1)
    `);
    for (const c of defaults) {
      stmt.run(
        c.containerId,
        c.placeId,
        c.anchorObjectId,
        c.containerKind,
        c.label,
        c.accessPolicy,
        c.ownerPersonaId,
        c.capacity,
        JSON.stringify(c.acceptedTypes),
        c.isOpen ? 1 : 0,
      );
    }
  }

  private seedDefaultObjects(): void {
    const legacyBookMapped = Boolean(
      this.db
        .prepare(
          `SELECT 1 FROM item_legacy_mappings WHERE legacy_object_id = 'obj:short-story-book' LIMIT 1`,
        )
        .get() ||
        this.db
          .prepare(
            `SELECT 1 FROM world_items WHERE legacy_object_id = 'obj:short-story-book' LIMIT 1`,
          )
          .get(),
    );
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO world_objects (object_id, place_id, name, description, state_text, interaction_count, last_interacted_by, last_interacted_at)
      VALUES (?, ?, ?, ?, ?, 0, NULL, NULL)
    `);
    for (const o of DEFAULT_OBJECTS) {
      if (o.objectId === "obj:short-story-book" && legacyBookMapped) {
        continue;
      }
      stmt.run(o.objectId, o.placeId, o.name, o.description, o.stateText);
    }
  }

  private seedKernelMeta(): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO kernel_meta (key, value) VALUES ('revision', '0')`)
      .run();
  }

  private seedDefaultKillSwitches(): void {
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO kill_switches (switch_key, disabled, updated_at)
      VALUES (?, ?, ?)
    `);
    for (const key of KILL_SWITCH_KEYS) {
      const defaultDisabled =
        key === "bilibili_write" ||
        key === "qq_group_observer" ||
        key === "s5_world_evolution" ||
        key === "s5_item_writes" ||
        key === "s5_reality_projection"
          ? 1
          : 0;
      stmt.run(key, defaultDisabled, now);
    }
  }

  private runInTx<T>(fn: () => T): T {
    const isOuter = this.txDepth === 0;
    if (isOuter) {
      this.db.exec("BEGIN IMMEDIATE;");
    }
    this.txDepth += 1;
    let result: T;
    try {
      result = fn();
      if (isOuter) this.db.exec("COMMIT;");
    } catch (err) {
      if (isOuter) {
        this.pendingHints.length = 0;
        try { this.db.exec("ROLLBACK;"); } catch { /* Preserve the original error. */ }
      }
      throw err;
    } finally {
      this.txDepth -= 1;
    }
    if (isOuter) {
      for (const hint of this.pendingHints.splice(0)) this.notifyInvalidationListeners(hint);
    }
    return result;
  }

  private notifyInvalidationListeners(hint: KernelInvalidationHint): void {
    for (const listener of this.invalidationListeners) {
      try {
        listener(hint);
      } catch {
        // Isolate listener failures so kernel commits stay safe.
      }
    }
  }

  getRevision(): number {
    const row = this.db
      .prepare(`SELECT value FROM kernel_meta WHERE key = 'revision'`)
      .get() as Record<string, unknown> | undefined;
    return row ? Number(row.value) || 0 : 0;
  }

  onInvalidate(listener: (hint: KernelInvalidationHint) => void): () => void {
    this.invalidationListeners.add(listener);
    return () => {
      this.invalidationListeners.delete(listener);
    };
  }

  private queueInvalidation(personaId: string, factToken: string, reason: string): number {
    const nextRevision = this.getRevision() + 1;
    this.db
      .prepare(
        `INSERT INTO kernel_meta (key, value) VALUES ('revision', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(String(nextRevision));
    const hint: KernelInvalidationHint = {
      personaId,
      revision: nextRevision,
      factToken,
      reason,
    };
    if (this.txDepth > 0) {
      this.pendingHints.push(hint);
    } else {
      this.notifyInvalidationListeners(hint);
    }
    return nextRevision;
  }

  private mapPlace(r: Record<string, unknown>): WorldPlace {
    return {
      placeId: String(r.place_id),
      name: String(r.name),
      kind: String(r.kind),
      description: String(r.description),
      isPrivate: Number(r.is_private) === 1,
      connections: JSON.parse(String(r.connections_json || "[]")) as string[],
      regionId: normalizeRegionId(r.region_id),
      slotId: r.slot_id !== null && r.slot_id !== undefined ? String(r.slot_id) : null,
      scope: (r.scope ? String(r.scope) : "town_public") as WorldPlaceScope,
      ownerPersonaId:
        r.owner_persona_id !== null && r.owner_persona_id !== undefined
          ? String(r.owner_persona_id)
          : null,
      discoveredBy:
        r.discovered_by !== null && r.discovered_by !== undefined
          ? String(r.discovered_by)
          : null,
      sourceType: (r.source_type ? String(r.source_type) : "builtin") as WorldPlaceSourceType,
    };
  }

  private mapRegion(r: Record<string, unknown>): WorldRegion {
    return {
      regionId: normalizeRegionId(r.region_id),
      name: String(r.name),
      description: String(r.description),
      stylePromptPrefix: String(r.style_prompt_prefix),
      weatherBias: String(r.weather_bias),
      overworldX: Number(r.overworld_x),
      overworldY: Number(r.overworld_y),
      sortOrder: Number(r.sort_order ?? 0),
    };
  }

  private mapSlot(r: Record<string, unknown>): WorldSlot {
    return {
      slotId: String(r.slot_id),
      regionId: normalizeRegionId(r.region_id),
      label: String(r.label),
      slotType: String(r.slot_type) as WorldSlotType,
      overworldX: Number(r.overworld_x),
      overworldY: Number(r.overworld_y),
      anchorPlaceId: String(r.anchor_place_id),
      presetPlaceId:
        r.preset_place_id !== null && r.preset_place_id !== undefined
          ? String(r.preset_place_id)
          : null,
      occupiedPlaceId:
        r.occupied_place_id !== null && r.occupied_place_id !== undefined
          ? String(r.occupied_place_id)
          : null,
      occupiedByPersonaId:
        r.occupied_by_persona_id !== null && r.occupied_by_persona_id !== undefined
          ? String(r.occupied_by_persona_id)
          : null,
      status: String(r.status) as WorldSlotStatus,
      teaser: String(r.teaser ?? ""),
    };
  }

  private mapExplorationProgress(r: Record<string, unknown>): PersonaExplorationProgressEntry {
    return {
      personaId: String(r.persona_id),
      targetId: String(r.target_id),
      regionId: normalizeRegionId(r.region_id),
      progressCount: Number(r.progress_count ?? 0),
      targetCount: Number(r.target_count ?? 1),
      affinityScore: Number(r.affinity_score ?? 0),
      lastSignalSource: String(r.last_signal_source ?? ""),
      evidenceSummary: String(r.evidence_summary ?? ""),
      unlockedAt:
        r.unlocked_at !== null && r.unlocked_at !== undefined ? Number(r.unlocked_at) : null,
      updatedAt: Number(r.updated_at ?? 0),
    };
  }

  listRegions(): WorldRegion[] {
    const rows = this.db
      .prepare(`SELECT * FROM world_regions ORDER BY sort_order ASC, region_id ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRegion(r));
  }

  listSlots(options?: { regionId?: WorldRegionId; slotType?: WorldSlotType; status?: WorldSlotStatus }): WorldSlot[] {
    const rows = this.db
      .prepare(`SELECT * FROM world_slots ORDER BY region_id ASC, slot_id ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows
      .map((r) => this.mapSlot(r))
      .filter((s) => (!options?.regionId || s.regionId === options.regionId))
      .filter((s) => (!options?.slotType || s.slotType === options.slotType))
      .filter((s) => (!options?.status || s.status === options.status));
  }

  listDiscoverableSlots(regionId?: WorldRegionId): WorldSlot[] {
    return this.listSlots({ regionId, status: "available" }).filter(
      (s) => s.slotType !== "town_lot",
    );
  }

  listExplorationProgress(personaId: string): PersonaExplorationProgressEntry[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM persona_exploration_progress
         WHERE persona_id = ?
         ORDER BY updated_at DESC, target_id ASC`,
      )
      .all(personaId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapExplorationProgress(r));
  }

  listPlaces(options?: { includePrivate?: boolean; personaId?: string; regionId?: WorldRegionId }): WorldPlace[] {
    const includePrivate = options?.includePrivate ?? false;
    const personaId = options?.personaId;
    const regionId = options?.regionId;
    const rows = this.db
      .prepare(`SELECT * FROM world_places ORDER BY place_id`)
      .all() as Array<Record<string, unknown>>;
    const allPlaces = rows.map((r) => this.mapPlace(r));
    const isVisibleToViewer = (p: WorldPlace): boolean => {
      if (!includePrivate && p.isPrivate) return false;
      if (personaId !== undefined) {
        if (p.scope === "residence" && p.ownerPersonaId && p.ownerPersonaId !== personaId) {
          return false;
        }
      }
      return true;
    };
    const visibleIds = new Set(allPlaces.filter(isVisibleToViewer).map((p) => p.placeId));
    return allPlaces
      .filter((p) => visibleIds.has(p.placeId))
      .filter((p) => !regionId || p.regionId === regionId)
      .map((p) =>
        personaId !== undefined
          ? { ...p, connections: p.connections.filter((cid) => visibleIds.has(cid)) }
          : p,
      );
  }

  resolvePlaceHintToCandidatePlaces(personaId: string, placeHint: string): WorldPlace[] {
    const cleanHint = sanitizeBoundedNote(placeHint, 120);
    const hint = cleanHint.toLowerCase();
    if (!hint) return [];

    const safePlaces = this.listPlaces({ personaId }).filter((p) => {
      if (p.isPrivate || p.placeId === "private-storage") return false;
      if (p.scope === "residence" && p.ownerPersonaId && p.ownerPersonaId !== personaId) {
        return false;
      }
      if (p.placeId.startsWith("residence-")) {
        if (p.ownerPersonaId && p.ownerPersonaId !== personaId) return false;
        if (!p.ownerPersonaId && p.placeId !== `residence-${personaId}`) return false;
      }
      return true;
    });

    if (/^(?:private-storage|residence-[a-z0-9-]+)$/i.test(hint)) {
      const exactOnly = safePlaces.filter((p) => p.placeId.toLowerCase() === hint);
      return exactOnly;
    }

    const isSnowHint = /(雪|冰|冬|寒|观星|极光|snow|ice|winter|ski)/i.test(hint);
    const isCoastHint = /(海|湾|滩|港|浪|潮|码头|栈桥|灯塔|coast|sea|beach|pier|harbor|lighthouse)/i.test(hint);
    const isMeadowHint = /(花|草|原|田|园艺|花房|meadow|flower|greenhouse|garden)/i.test(hint);
    const isForestHint = /(林|森|树|电车|铁道|无人站|forest|wood|tram)/i.test(hint);
    const isBookHint = /(书|书店|阅读|book|bookshop|read)/i.test(hint);
    const isOutdoorSceneryHint =
      /(outdoor_scenery|outdoor|scenery|风景|看海|散步|户外|出门|逛逛|兜风|吹风|walk|stroll|view)/i.test(hint);
    const isKitchenHint = /(厨房|茶|点心|喝茶|做饭|咖啡|面包|kitchen|tea|cafe|bakery)/i.test(hint);
    const isBalconyHint = /(阳台|风铃|藤椅|balcony)/i.test(hint);
    const isHomeHint = /(客厅|家里|回家|小屋|living|home|residence)/i.test(hint);
    const isStudyHint = /(书房|书桌|手账|study|desk)/i.test(hint);

    const scopeOrder = (p: WorldPlace): number => {
      if (p.scope === "region_spot") return 0;
      if (p.scope === "town_public") return 1;
      return 2;
    };

    const scored: Array<{ place: WorldPlace; score: number }> = [];
    for (const p of safePlaces) {
      let score = 0;
      const pidLower = p.placeId.toLowerCase();
      const nameLower = p.name.toLowerCase();
      const descLower = p.description.toLowerCase();
      const regionLower = (p.regionId || "").toLowerCase();
      const combined = `${p.placeId} ${p.name} ${p.description}`;

      if (pidLower === hint) score += 1000;
      if (nameLower === hint) score += 500;
      if (regionLower && regionLower === hint) score += 260;
      if (pidLower.includes(hint)) score += 120;
      if (nameLower.includes(hint)) score += 100;
      if (descLower.includes(hint)) score += 40;

      if (isSnowHint) {
        if (p.regionId === "snow-mountain") score += 220;
      }
      if (isCoastHint) {
        if (p.regionId === "coast") score += 220;
        if (p.scope === "region_spot" && p.regionId === "coast") score += 30;
      }
      if (isMeadowHint) {
        if (p.regionId === "meadow") score += 220;
      }
      if (isForestHint) {
        if (p.regionId === "forest") score += 220;
      }
      if (isBookHint) {
        if (p.placeId === "bookshop") score += 260;
        else if (p.placeId === "study-desk") score += 120;
        else if (/(书|读|book|read)/i.test(combined)) score += 80;
      }
      if (isOutdoorSceneryHint) {
        if (p.scope === "region_spot") score += 200;
        else if (p.placeId === "lighthouse-square") score += 180;
        else if (p.placeId === "balcony" || p.kind === "outdoor_home" || p.kind === "outdoor") score += 150;
      }
      if (isKitchenHint) {
        if (p.placeId === "kitchen") score += 220;
        if (/(厨房|茶|点心|咖啡|面包|kitchen|tea|cafe|bakery)/i.test(combined)) score += 80;
      }
      if (isBalconyHint && p.placeId === "balcony") {
        score += 220;
      }
      if (isHomeHint) {
        if (p.placeId === `residence-${personaId}`) score += 240;
        else if (p.placeId === "home-living-room") score += 200;
      }
      if (isStudyHint && p.placeId === "study-desk") {
        score += 220;
      }

      if (score > 0) {
        scored.push({ place: p, score });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const sa = scopeOrder(a.place);
      const sb = scopeOrder(b.place);
      if (sa !== sb) return sa - sb;
      return a.place.placeId.localeCompare(b.place.placeId);
    });

    return scored.map((entry) => entry.place);
  }

  getMeta(key: string): string | null {
    const row = this.db
      .prepare(`SELECT value FROM kernel_meta WHERE key = ?`)
      .get(key) as { value?: string } | undefined;
    return row && typeof row.value === "string" ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO kernel_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  setWeatherOverride(weather?: WeatherOverrideInput | null): WorldWeatherOverride | null {
    if (weather === undefined || weather === null || weather === "") {
      this.db.prepare(`DELETE FROM kernel_meta WHERE key = 'weather_override'`).run();
      return null;
    }
    const parsed = parseWeatherOverride(weather);
    if (!parsed) {
      throw new Error("INVALID_WEATHER_OVERRIDE");
    }
    this.setMeta("weather_override", JSON.stringify(parsed));
    return parsed;
  }

  getWeatherOverride(): WorldWeatherOverride | null {
    return parseWeatherOverride(this.getMeta("weather_override"));
  }

  getPlace(placeId: string): WorldPlace | null {
    const row = this.db
      .prepare(`SELECT * FROM world_places WHERE place_id = ?`)
      .get(placeId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.mapPlace(row);
  }

  private mapObject(row: Record<string, unknown>): WorldObject {
    const migratedItemId =
      row.migrated_item_id !== null && row.migrated_item_id !== undefined
        ? String(row.migrated_item_id)
        : undefined;
    const projectionOnly = Number(row.projection_only ?? 0) === 1;
    return {
      objectId: String(row.object_id),
      placeId: String(row.place_id),
      name: String(row.name),
      description: String(row.description),
      stateText: String(row.state_text),
      interactionCount: Number(row.interaction_count),
      lastInteractedBy: row.last_interacted_by ? String(row.last_interacted_by) : undefined,
      lastInteractedAt:
        row.last_interacted_at !== null && row.last_interacted_at !== undefined
          ? Number(row.last_interacted_at)
          : undefined,
      ...(migratedItemId ? { migratedItemId } : {}),
      ...(projectionOnly ? { projectionOnly } : {}),
    };
  }

  private getObjectRaw(objectId: string): WorldObject | null {
    const row = this.db
      .prepare(`SELECT * FROM world_objects WHERE object_id = ?`)
      .get(objectId) as Record<string, unknown> | undefined;
    return row ? this.mapObject(row) : null;
  }

  getDailyPlan(personaId: string, dayDate: string): DailyPlanRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM daily_plans WHERE persona_id = ? AND day_date = ?`)
      .get(personaId, dayDate) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      planId: String(row.plan_id),
      personaId: String(row.persona_id),
      dayDate: String(row.day_date),
      items: JSON.parse(String(row.items_json || "[]")) as DailyPlanItem[],
      model: row.model ? String(row.model) : undefined,
      source: (String(row.source) === "llm" ? "llm" : "fallback"),
      revision:
        row.revision !== null && row.revision !== undefined
          ? Number(row.revision)
          : 1,
      createdAt: Number(row.created_at || 0),
      updatedAt: Number(row.updated_at || 0),
    };
  }

  adjudicateAndSaveDailyPlan(
    personaId: string,
    dayDate: string,
    rawItems: Array<{
      scheduledMinute?: number;
      timeLabel?: string;
      placeId?: string;
      actionId?: string;
      note?: string;
      commitmentId?: string;
      notifyOnComplete?: boolean;
    }>,
    metadata?: { model?: string; source?: "llm" | "fallback"; replace?: boolean },
  ): DailyPlanRecord {
    return this.runInTx(() => {
      const existing = this.getDailyPlan(personaId, dayDate);
      if (existing && !metadata?.replace) {
        return existing;
      }

      const publicPlaces = new Map(
        this.listPlaces({ personaId }).map((pl) => [pl.placeId, pl]),
      );
      const customActions = new Map(
        this.listCustomActions().map((ca) => [ca.actionId, ca]),
      );

      const adjudicated: DailyPlanItem[] = [];
      for (let i = 0; i < Math.min(12, rawItems.length); i++) {
        const raw = rawItems[i] || {};
        const placeId = String(raw.placeId || "").trim();
        const actionId = String(raw.actionId || "").trim();
        const rawMin =
          typeof raw.scheduledMinute === "number" && Number.isFinite(raw.scheduledMinute)
            ? Math.max(0, Math.min(1439, Math.round(raw.scheduledMinute)))
            : 8 * 60 + i * 90;
        const hh = String(Math.floor(rawMin / 60)).padStart(2, "0");
        const mm = String(rawMin % 60).padStart(2, "0");
        const timeLabel = hh + ":" + mm;
        const note = sanitizeBoundedNote(raw.note, 100) || actionId;
        const commitmentId = sanitizeBoundedNote(raw.commitmentId, 120);
        const notifyOnComplete =
          typeof raw.notifyOnComplete === "boolean" ? raw.notifyOnComplete : undefined;

        let status: DailyPlanItem["status"] = "pending";
        let rejectReason: string | undefined;

        const place = publicPlaces.get(placeId);
        if (!place || place.isPrivate) {
          status = "rejected";
          rejectReason = "FORBIDDEN_OR_UNKNOWN_PLACE";
        } else if (actionId.startsWith("interact:")) {
          const objId = actionId.slice("interact:".length);
          const obj = this.getObjectRaw(objId);
          if (!obj || obj.projectionOnly || obj.migratedItemId || obj.placeId !== placeId) {
            status = "rejected";
            rejectReason = "OBJECT_NOT_IN_PLACE";
          }
        } else if (actionId === "action:wake_up" || actionId === "action:no_action") {
          status = "rejected";
          rejectReason = "RESERVED_SYSTEM_ACTION";
        } else if (actionId === "action:sleep") {
          const isOwnSleepPlace =
            placeId === "study-desk" ||
            (place.scope === "residence" && place.ownerPersonaId === personaId);
          if (!isOwnSleepPlace) {
            status = "rejected";
            rejectReason = "ACTION_LOCATION_MISMATCH";
          }
        } else if (actionId in ACTIVITY_META) {
          const meta = ACTIVITY_META[actionId]!;
          if (meta.allowedLocations && !meta.allowedLocations.includes(placeId)) {
            status = "rejected";
            rejectReason = "ACTION_LOCATION_MISMATCH";
          }
        } else if (customActions.has(actionId)) {
          const ca = customActions.get(actionId)!;
          if (ca.allowedLocations && !ca.allowedLocations.includes(placeId)) {
            status = "rejected";
            rejectReason = "CUSTOM_ACTION_LOCATION_MISMATCH";
          }
        } else if (actionId === "action:rest") {
          // allowed everywhere
        } else {
          status = "rejected";
          rejectReason = "UNKNOWN_ACTION_ID";
        }

        adjudicated.push({
          itemId: "dplan_" + (i + 1) + "_" + newToken("it"),
          scheduledMinute: rawMin,
          timeLabel,
          placeId,
          actionId,
          note,
          status,
          ...(rejectReason ? { rejectReason } : {}),
          ...(commitmentId ? { commitmentId } : {}),
          ...(notifyOnComplete !== undefined ? { notifyOnComplete } : {}),
        });
      }

      adjudicated.sort((a, b) => a.scheduledMinute - b.scheduledMinute);

      const now = Date.now();
      const planId = existing?.planId || newToken("plan");
      const source = metadata?.source === "llm" ? "llm" : "fallback";
      const nextRevision = (existing?.revision ?? 0) + 1;
      this.db
        .prepare(
          `INSERT INTO daily_plans (plan_id, persona_id, day_date, items_json, model, source, revision, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(persona_id, day_date) DO UPDATE SET
             items_json = excluded.items_json,
             model = excluded.model,
             source = excluded.source,
             revision = excluded.revision,
             updated_at = excluded.updated_at`,
        )
        .run(
          planId,
          personaId,
          dayDate,
          JSON.stringify(adjudicated),
          metadata?.model ?? null,
          source,
          nextRevision,
          existing?.createdAt ?? now,
          now,
        );
      return this.getDailyPlan(personaId, dayDate)!;
    });
  }

  private validatePlanPairWhitelist(
    personaId: string,
    placeId: string,
    actionId: string,
  ): { valid: boolean; reasonCode: string } {
    const publicPlaces = new Map(
      this.listPlaces({ personaId }).map((pl) => [pl.placeId, pl]),
    );
    const customActions = new Map(
      this.listCustomActions().map((ca) => [ca.actionId, ca]),
    );
    const place = publicPlaces.get(placeId);
    if (!place || place.isPrivate || place.placeId === "private-storage") {
      return { valid: false, reasonCode: "FORBIDDEN_OR_UNKNOWN_PLACE" };
    }
    if (
      place.scope === "residence" &&
      place.ownerPersonaId &&
      place.ownerPersonaId !== personaId
    ) {
      return { valid: false, reasonCode: "FORBIDDEN_OR_UNKNOWN_PLACE" };
    }
    if (actionId.startsWith("interact:")) {
      const objId = actionId.slice("interact:".length);
      const obj = this.getObjectRaw(objId);
      if (!obj) {
        return { valid: false, reasonCode: "OBJECT_NOT_IN_PLACE" };
      }
      if (obj.migratedItemId || obj.projectionOnly) {
        return { valid: false, reasonCode: "LEGACY_OBJECT_MIGRATED_USE_ITEM_PRIMITIVE" };
      }
      if (obj.placeId !== placeId) {
        return { valid: false, reasonCode: "OBJECT_NOT_IN_PLACE" };
      }
      return { valid: true, reasonCode: "OK" };
    }
    if (
      actionId.startsWith("use:read:") ||
      actionId.startsWith("take:") ||
      actionId.startsWith("place:") ||
      actionId.startsWith("observe:")
    ) {
      if (actionId.startsWith("observe:")) {
        const ref = actionId.slice("observe:".length).trim();
        if (!ref || ref === "private-storage" || ref.startsWith("slot:private-storage")) {
          return { valid: false, reasonCode: "FORBIDDEN_PRIVATE_PLACE" };
        }
        return { valid: true, reasonCode: "OK" };
      }
      const itemId = actionId.replace(/^(?:use:read|take|place):/, "").trim();
      const itemRow = this.db
        .prepare("SELECT wi.*, idf.allowed_uses_json FROM world_items wi LEFT JOIN item_definitions idf ON idf.type_id = wi.definition_ref WHERE wi.item_id = ? AND wi.world_id = 'default_world'")
        .get(itemId) as Record<string, unknown> | undefined;
      if (!itemRow || String(itemRow.lifecycle) !== "active") {
        return { valid: false, reasonCode: "UNKNOWN_ITEM" };
      }
      if (itemRow.owner_persona_id && String(itemRow.owner_persona_id) !== personaId) {
        return { valid: false, reasonCode: "FORBIDDEN_ITEM_OWNERSHIP" };
      }
      if (actionId.startsWith("use:read:")) {
        if (!this.isReadingPlaceAllowed(place, personaId)) {
          return { valid: false, reasonCode: "ACTION_FORBIDDEN_AT_LOCATION" };
        }
      }
      return { valid: true, reasonCode: "OK" };
    }
    if (actionId.startsWith("acquire:")) {
      if (hasMatchingSourceOffering(this.db, { actionId, placeId })) {
        return { valid: true, reasonCode: "OK" };
      }
      return { valid: false, reasonCode: "UNKNOWN_ACTION_ID" };
    }
    if (actionId.startsWith("craft:")) {
      const recipeRef = actionId.slice("craft:".length).trim();
      const recipe = resolveAbundanceRecipe(recipeRef);
      if (!recipe || recipe.placeId !== placeId) {
        return { valid: false, reasonCode: "UNKNOWN_ACTION_ID" };
      }
      return { valid: true, reasonCode: "OK" };
    }
    if (
      actionId.startsWith("use:eat:") ||
      actionId.startsWith("use:drink:") ||
      actionId.startsWith("use:arrange_flower:") ||
      actionId.startsWith("use:open_umbrella:") ||
      actionId.startsWith("use:close_umbrella:")
    ) {
      const colonIdx = actionId.indexOf(":", 4);
      const usePrefix = actionId.slice(0, colonIdx);
      const itemId = actionId.slice(colonIdx + 1).trim();
      const itemRow = this.db
        .prepare("SELECT wi.*, idf.allowed_uses_json FROM world_items wi LEFT JOIN item_definitions idf ON idf.type_id = wi.definition_ref WHERE wi.item_id = ? AND wi.world_id = 'default_world'")
        .get(itemId) as Record<string, unknown> | undefined;
      if (!itemRow || String(itemRow.lifecycle) !== "active") {
        return { valid: false, reasonCode: "UNKNOWN_ITEM" };
      }
      if (itemRow.owner_persona_id && String(itemRow.owner_persona_id) !== personaId) {
        return { valid: false, reasonCode: "FORBIDDEN_ITEM_OWNERSHIP" };
      }
      const allowedUses = JSON.parse(String(itemRow.allowed_uses_json || "[]")) as string[];
      if (!allowedUses.includes(usePrefix)) {
        return { valid: false, reasonCode: "UNKNOWN_ACTION_ID" };
      }
      return { valid: true, reasonCode: "OK" };
    }
    if (actionId === "action:wake_up" || actionId === "action:no_action") {
      return { valid: false, reasonCode: "RESERVED_SYSTEM_ACTION" };
    }
    if (actionId === "action:sleep") {
      const isOwnSleepPlace =
        placeId === "study-desk" ||
        (place.scope === "residence" && place.ownerPersonaId === personaId);
      if (!isOwnSleepPlace) {
        return { valid: false, reasonCode: "ACTION_LOCATION_MISMATCH" };
      }
      return { valid: true, reasonCode: "OK" };
    }
    if (actionId in ACTIVITY_META) {
      const meta = ACTIVITY_META[actionId]!;
      if (meta.allowedLocations && !meta.allowedLocations.includes(placeId)) {
        return { valid: false, reasonCode: "ACTION_LOCATION_MISMATCH" };
      }
      return { valid: true, reasonCode: "OK" };
    }
    if (customActions.has(actionId)) {
      const ca = customActions.get(actionId)!;
      if (ca.allowedLocations && !ca.allowedLocations.includes(placeId)) {
        return { valid: false, reasonCode: "CUSTOM_ACTION_LOCATION_MISMATCH" };
      }
      return { valid: true, reasonCode: "OK" };
    }
    if (actionId === "action:rest") {
      return { valid: true, reasonCode: "OK" };
    }
    return { valid: false, reasonCode: "UNKNOWN_ACTION_ID" };
  }

  private computeAvailablePlanWindows(
    existingItems: ReadonlyArray<DailyPlanItem>,
    excludeItemId: string | undefined,
    windowStart: number,
    windowEnd: number,
    minGapMinutes: number,
  ): AvailablePlanWindow[] {
    const startMin = Math.max(0, Math.min(1439, Math.round(windowStart)));
    const endMin = Math.max(startMin, Math.min(1439, Math.round(windowEnd)));
    const gap = Math.max(1, Math.min(120, Math.round(minGapMinutes)));
    const busyMinutes = existingItems
      .filter(
        (it) =>
          it.itemId !== excludeItemId &&
          (it.status === "pending" || it.status === "completed"),
      )
      .map((it) => it.scheduledMinute);

    const windows: AvailablePlanWindow[] = [];
    for (let m = startMin; m <= endMin; m += 30) {
      if (busyMinutes.every((b) => Math.abs(b - m) >= gap)) {
        const hh = String(Math.floor(m / 60)).padStart(2, "0");
        const mm = String(m % 60).padStart(2, "0");
        windows.push({
          startMinute: Math.max(startMin, m - Math.floor(gap / 2)),
          endMinute: Math.min(endMin, m + Math.floor(gap / 2)),
          suggestedMinute: m,
          timeLabel: `${hh}:${mm}`,
        });
        if (windows.length >= 5) break;
      }
    }
    if (windows.length === 0) {
      for (let m = startMin; m <= endMin; m += 15) {
        if (busyMinutes.every((b) => Math.abs(b - m) >= gap)) {
          const hh = String(Math.floor(m / 60)).padStart(2, "0");
          const mm = String(m % 60).padStart(2, "0");
          windows.push({
            startMinute: m,
            endMinute: Math.min(endMin, m + 14),
            suggestedMinute: m,
            timeLabel: `${hh}:${mm}`,
          });
          if (windows.length >= 5) break;
        }
      }
    }
    return windows;
  }

  /**
   * Incrementally appends or reschedules a single daily plan item without overwriting completed
   * items, resetting task budgets, or silently substituting invalid actions/places.
   */
  appendOrRescheduleDailyPlanItem(
    personaId: string,
    dayDate: string,
    input: AppendOrRescheduleDailyPlanItemInput,
  ): AppendOrRescheduleDailyPlanItemResult {
    return this.runInTx(() => {
      const existing = this.getDailyPlan(personaId, dayDate);
      const presence = this.ensurePresence(personaId);
      if (!presence.enabled) {
        return {
          accepted: false,
          mode: "rejected",
          reasonCode: "ACTOR_DISABLED_FAIL_CLOSED",
          plan: existing,
          availableWindows: [],
        };
      }
      if (this.isKillSwitchDisabled("s5_commitment_admission")) {
        return {
          accepted: false,
          mode: "rejected",
          reasonCode: "KILL_SWITCH_ACTIVE:s5_commitment_admission",
          plan: existing,
          availableWindows: [],
        };
      }
      if (this.isKillSwitchDisabled("autonomous_cycle")) {
        return {
          accepted: false,
          mode: "rejected",
          reasonCode: "KILL_SWITCH_ACTIVE:autonomous_cycle",
          plan: existing,
          availableWindows: [],
        };
      }

      const placeId = String(input.placeId || "").trim();
      const actionId = String(input.actionId || "").trim();
      const pairCheck = this.validatePlanPairWhitelist(personaId, placeId, actionId);
      if (!pairCheck.valid) {
        return {
          accepted: false,
          mode: "rejected",
          reasonCode: pairCheck.reasonCode,
          plan: existing,
          availableWindows: [],
        };
      }

      const currentItems = existing ? [...existing.items] : [];
      const minGap = input.minGapMinutes ?? 15;
      const winStart = input.windowStartMinute ?? 8 * 60;
      const winEnd = input.windowEndMinute ?? 22 * 60;

      const existingIdx = currentItems.findIndex(
        (it) =>
          (input.itemId && it.itemId === input.itemId) ||
          (input.commitmentId && it.commitmentId === input.commitmentId),
      );
      const existingTarget = existingIdx >= 0 ? currentItems[existingIdx]! : undefined;
      const rejectSpec = (reasonCode: string): AppendOrRescheduleDailyPlanItemResult => ({
        accepted: false, mode: "rejected", reasonCode, plan: existing, availableWindows: [],
      });
      if (existingTarget && ((input.itemId && existingTarget.itemId !== input.itemId) ||
          (input.commitmentId && existingTarget.commitmentId !== input.commitmentId) ||
          (existingTarget.commitmentId && (existingTarget.placeId !== placeId || existingTarget.actionId !== actionId)) ||
          (existingTarget.commitmentSpecJson && input.commitmentSpecJson && existingTarget.commitmentSpecJson !== input.commitmentSpecJson))) {
        return rejectSpec("COMMITMENT_IDENTITY_CONFLICT");
      }
      const rawSpec = input.commitmentSpecJson ?? existingTarget?.commitmentSpecJson;
      if (rawSpec !== undefined) {
        let spec: CommitmentSpec;
        try { spec = JSON.parse(rawSpec) as CommitmentSpec; } catch { return rejectSpec("INVALID_COMMITMENT_SPEC"); }
        if (!spec || spec.actorId !== personaId || !spec.commitmentId || spec.commitmentId !== (input.commitmentId ?? existingTarget?.commitmentId) ||
            spec.targetDayDate !== dayDate || spec.verificationStatus === "blocked" || spec.verificationStatus === "unverifiable_legacy" ||
            !Array.isArray(spec.requiredEffects) || !spec.requiredEffects.length || spec.requiredEffects.some(e => !e?.kind)) {
          return rejectSpec("INVALID_COMMITMENT_SPEC");
        }
        // Craft must correspond to a registered ABUNDANCE_RECIPES entry at its allowed place (kitchen).
        if (spec.obligationKind === "craft") {
          const recipeRef = spec.requiredActionId.startsWith("craft:")
            ? spec.requiredActionId.slice("craft:".length).trim()
            : "";
          const recipe = resolveAbundanceRecipe(recipeRef);
          const expectedCraftPlace = recipe
            ? (recipe.placeId === "kitchen" ? this.resolveKitchenPlaceId(personaId) : recipe.placeId)
            : "";
          const targetLoc = spec.targetLocationId || placeId;
          if (!recipe || targetLoc !== expectedCraftPlace || placeId !== expectedCraftPlace) {
            return rejectSpec("UNSUPPORTED_RESOURCE_EFFECT");
          }
        } else if (spec.obligationKind === "acquire" || spec.requiredEffects.some(e => e.kind === "item_acquired")) {
          const hasOffering = hasMatchingSourceOffering(this.db, {
            actionId: spec.requiredActionId,
            placeId: spec.targetLocationId || placeId,
            sourceScope: spec.sourceScope,
          });
          if (!hasOffering) {
            return rejectSpec("UNSUPPORTED_RESOURCE_EFFECT");
          }
        }
        if (spec.requiredActionId !== actionId || (spec.targetLocationId && spec.targetLocationId !== placeId) ||
            (spec.targetItemId && spec.targetItemId !== (input.targetItemId ?? existingTarget?.targetItemId)) ||
            (spec.targetContainerId && spec.targetContainerId !== (input.targetContainerId ?? existingTarget?.targetContainerId))) {
          return rejectSpec("COMMITMENT_TARGET_MISMATCH");
        }
      }
      if (existingTarget && existingTarget.status === "completed") {
        return {
          accepted: false,
          mode: "rejected",
          reasonCode: "ITEM_ALREADY_COMPLETED",
          plan: existing,
          item: existingTarget,
          availableWindows: this.computeAvailablePlanWindows(
            currentItems,
            undefined,
            winStart,
            winEnd,
            minGap,
          ),
        };
      }

      const availableWindows = this.computeAvailablePlanWindows(
        currentItems,
        existingTarget?.itemId,
        winStart,
        winEnd,
        minGap,
      );

      let explicitMinute: number | undefined;
      if (
        typeof input.scheduledMinute === "number" &&
        Number.isFinite(input.scheduledMinute)
      ) {
        explicitMinute = Math.max(0, Math.min(1439, Math.round(input.scheduledMinute)));
      } else if (typeof input.timeLabel === "string") {
        const tm = /^(\d{1,2}):(\d{2})$/.exec(input.timeLabel.trim());
        if (tm) {
          const hh = Number(tm[1]);
          const mm = Number(tm[2]);
          if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
            explicitMinute = hh * 60 + mm;
          }
        }
      }

      let targetMinute: number;
      const conflictPolicy =
        input.conflictPolicy ??
        (explicitMinute !== undefined ? "reject" : "auto_pick_free_window");
      if (explicitMinute !== undefined) {
        const hasConflict = currentItems.some(
          (it) =>
            it.itemId !== existingTarget?.itemId &&
            (it.status === "pending" || it.status === "completed") &&
            Math.abs(it.scheduledMinute - explicitMinute!) < minGap,
        );
        if (hasConflict) {
          if (conflictPolicy === "reject" || availableWindows.length === 0) {
            return {
              accepted: false,
              mode: "rejected",
              reasonCode: "TIME_CONFLICT",
              plan: existing,
              availableWindows,
            };
          }
          targetMinute = availableWindows[0]!.suggestedMinute;
        } else {
          targetMinute = explicitMinute;
        }
      } else {
        if (availableWindows.length === 0) {
          return {
            accepted: false,
            mode: "rejected",
            reasonCode: "TIME_CONFLICT",
            plan: existing,
            availableWindows: [],
          };
        }
        targetMinute = availableWindows[0]!.suggestedMinute;
      }

      if (!existingTarget) {
        const activeCount = currentItems.filter(
          (it) => it.status === "pending" || it.status === "completed",
        ).length;
        if (activeCount >= 12) {
          return {
            accepted: false,
            mode: "rejected",
            reasonCode: "DAILY_PLAN_FULL",
            plan: existing,
            availableWindows,
          };
        }
      }

      const hh = String(Math.floor(targetMinute / 60)).padStart(2, "0");
      const mm = String(targetMinute % 60).padStart(2, "0");
      const timeLabel = `${hh}:${mm}`;
      const note = sanitizeBoundedNote(input.note, 100) || actionId;
      const commitmentId = sanitizeBoundedNote(input.commitmentId, 120);

      let nextItem: DailyPlanItem;
      let mode: AppendOrRescheduleDailyPlanItemResult["mode"];
      if (existingTarget) {
        nextItem = {
          ...existingTarget,
          scheduledMinute: targetMinute,
          timeLabel,
          placeId,
          actionId,
          note,
          status: "pending",
          rejectReason: undefined,
          rescheduledFromMinute: existingTarget.scheduledMinute,
          revision: (existingTarget.revision ?? 1) + 1,
          ...(typeof input.notifyOnComplete === "boolean"
            ? { notifyOnComplete: input.notifyOnComplete }
            : {}),
          ...(input.targetItemId ? { targetItemId: input.targetItemId } : {}),
          ...(input.targetContainerId
            ? { targetContainerId: input.targetContainerId }
            : {}),
          ...(input.commitmentSpecJson
            ? { commitmentSpecJson: input.commitmentSpecJson }
            : {}),
          ...(input.completedSteps !== undefined
            ? { completedSteps: input.completedSteps }
            : {}),
          ...(input.totalSteps !== undefined
            ? { totalSteps: input.totalSteps }
            : {}),
          ...(input.partialStatus ? { partialStatus: input.partialStatus } : {}),
        };
        currentItems[existingIdx] = nextItem;
        mode = "rescheduled";
      } else {
        nextItem = {
          itemId: `dplan_inc_${newToken("it")}`,
          scheduledMinute: targetMinute,
          timeLabel,
          placeId,
          actionId,
          note,
          status: "pending",
          revision: 1,
          ...(commitmentId ? { commitmentId } : {}),
          ...(typeof input.notifyOnComplete === "boolean"
            ? { notifyOnComplete: input.notifyOnComplete }
            : {}),
          ...(input.targetItemId ? { targetItemId: input.targetItemId } : {}),
          ...(input.targetContainerId
            ? { targetContainerId: input.targetContainerId }
            : {}),
          ...(input.commitmentSpecJson
            ? { commitmentSpecJson: input.commitmentSpecJson }
            : {}),
          ...(input.completedSteps !== undefined
            ? { completedSteps: input.completedSteps }
            : {}),
          ...(input.totalSteps !== undefined
            ? { totalSteps: input.totalSteps }
            : {}),
          ...(input.partialStatus ? { partialStatus: input.partialStatus } : {}),
        };
        currentItems.push(nextItem);
        mode = existing ? "appended" : "created_plan";
      }

      const trimmedItems =
        currentItems.length > 12
          ? [
              ...currentItems.filter(
                (it) => it.status === "completed" || it.status === "pending",
              ),
              ...currentItems
                .filter((it) => it.status === "rejected")
                .slice(-(12 - currentItems.filter((it) => it.status !== "rejected").length)),
            ]
          : currentItems;
      trimmedItems.sort((a, b) => a.scheduledMinute - b.scheduledMinute);

      const now = Date.now();
      const planId = existing?.planId || newToken("plan");
      const source = existing?.source ?? "fallback";
      const nextRevision = (existing?.revision ?? 0) + 1;
      this.db
        .prepare(
          `INSERT INTO daily_plans (plan_id, persona_id, day_date, items_json, model, source, revision, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(persona_id, day_date) DO UPDATE SET
             items_json = excluded.items_json,
             revision = excluded.revision,
             updated_at = excluded.updated_at`,
        )
        .run(
          planId,
          personaId,
          dayDate,
          JSON.stringify(trimmedItems),
          existing?.model ?? null,
          source,
          nextRevision,
          existing?.createdAt ?? now,
          now,
        );

      const updatedPlan = this.getDailyPlan(personaId, dayDate)!;
      return {
        accepted: true,
        mode,
        reasonCode: mode === "rescheduled" ? "RESCHEDULED" : "ADMITTED",
        plan: updatedPlan,
        item: nextItem,
        availableWindows,
      };
    });
  }

  markDailyPlanItemRejected(
    personaId: string,
    dayDate: string,
    itemId: string,
    rejectReason: string,
  ): DailyPlanRecord | null {
    return this.runInTx(() => {
      const plan = this.getDailyPlan(personaId, dayDate);
      if (!plan) return null;
      const now = Date.now();
      const nextItems = plan.items.map((it) =>
        it.itemId === itemId && it.status === "pending"
          ? { ...it, status: "rejected" as const, rejectReason }
          : it,
      );
      this.db
        .prepare(`UPDATE daily_plans SET items_json = ?, updated_at = ? WHERE plan_id = ?`)
        .run(JSON.stringify(nextItems), now, plan.planId);
      return this.getDailyPlan(personaId, dayDate);
    });
  }

  markDailyPlanItemPartial(
    personaId: string,
    dayDate: string,
    itemId: string,
    partialInfo: {
      completedSteps: number;
      totalSteps: number;
      reasonCode: string;
      activityId?: string;
    },
  ): DailyPlanRecord | null {
    return this.runInTx(() => {
      const plan = this.getDailyPlan(personaId, dayDate);
      if (!plan) return null;
      const now = Date.now();
      let changed = false;
      const nextItems = plan.items.map((it) => {
        if (it.itemId === itemId && it.status === "pending") {
          changed = true;
          return {
            ...it,
            partialStatus: "partial" as const,
            completedSteps: partialInfo.completedSteps,
            totalSteps: partialInfo.totalSteps,
            lastPartialReason: partialInfo.reasonCode,
            ...(partialInfo.activityId ? { activityId: partialInfo.activityId } : {}),
          };
        }
        return it;
      });
      if (!changed) return plan;
      this.db
        .prepare(`UPDATE daily_plans SET items_json = ?, updated_at = ? WHERE plan_id = ?`)
        .run(JSON.stringify(nextItems), now, plan.planId);
      return this.getDailyPlan(personaId, dayDate);
    });
  }

  /** Bind every hop and final action to the selected schedule revision while holding the writer lock. */
  submitDailyPlanStep(personaId: string, dayDate: string, selected: DailyPlanItem, hop?: string): CommitReceipt {
    return this.runInTx(() => {
      const presence = this.ensurePresence(personaId);
      const item = this.getDailyPlan(personaId, dayDate)?.items.find(it => it.itemId === selected.itemId);
      const revision = selected.revision ?? 1;
      const suffix = revision > 1 ? `:v${revision}` : "";
      const key = hop ? `plan-move:${selected.itemId}:${hop}${suffix}` : `plan-exec:${selected.itemId}${suffix}`;
      const actionId = hop ? `move:${hop}` : selected.actionId;
      if (!item || item.status !== "pending" || (item.revision ?? 1) !== revision || item.actionId !== selected.actionId ||
          item.placeId !== selected.placeId || item.commitmentId !== selected.commitmentId ||
          (!hop && presence.currentLocationId !== item.placeId)) {
        return this.failReceipt(presence, key, actionId, "STALE_PLAN_REVISION", false);
      }
      const itemRef = !hop && item.targetItemId ? this.listAuthorizedItems(personaId).find(it => it.itemId === item.targetItemId) : undefined;
      const containerId = !hop ? item.targetContainerId ?? itemRef?.containerId ?? undefined : undefined;
      return this.commitIntent({
        personaId, actionId, idempotencyKey: key, activityId: `plan:${item.itemId}:v${revision}`, stepId: key,
        expectedFactToken: presence.factToken, expectedGeneration: presence.runtimeGeneration,
        ...(hop ? { targetLocationId: hop } : { targetItemId: item.targetItemId, targetContainerId: containerId,
          expectedItemRevision: itemRef?.revision, expectedPlacementRevision: itemRef?.placementRevision,
          expectedContainerRevision: containerId ? this.getContainer(containerId)?.revision : undefined }),
      });
    });
  }

  markDailyPlanItemCompleted(
    personaId: string, dayDate: string, itemId: string, factToken: string, expectedRevision?: number,
  ): DailyPlanRecord | null {
    return this.runInTx(() => {
      const plan = this.getDailyPlan(personaId, dayDate);
      if (!plan) return null;
      const item = plan.items.find(it => it.itemId === itemId);
      if (!item || item.status !== "pending") return plan;
      // An old item without a revision is executable as v1, never by an unverified token.
      {
        const revision = item.revision ?? 1;
        if (revision !== expectedRevision) return plan;
        const key = `plan-exec:${itemId}${revision > 1 ? `:v${revision}` : ""}`;
        const row = this.db.prepare("SELECT receipt_json FROM commit_receipts WHERE idempotency_key = ?").get(key);
        if (!row) return plan;
        const receipt = JSON.parse(String(row.receipt_json)) as CommitReceipt;
        const activityId = `plan:${itemId}:v${revision}`;
        if (!receipt.accepted || receipt.personaId !== personaId || receipt.actionId !== item.actionId ||
            receipt.factToken !== factToken || receipt.activity?.activityId !== activityId || !receipt.event ||
            !this.db.prepare(`SELECT 1 FROM effect_evidence WHERE persona_id = ? AND activity_id = ? AND step_id = ?
              AND event_id = ? AND fact_token = ? AND action_id = ? AND location_id = ? AND outcome = 'committed'`)
              .get(personaId, activityId, key, receipt.event.eventId, factToken, item.actionId, item.placeId)) return plan;
      }
      const now = Date.now();
      const nextItems = plan.items.map(it => it === item ? { ...it, status: "completed", executedAt: now, receiptFactToken: factToken } : it);
      this.db.prepare(`UPDATE daily_plans SET items_json = ?, updated_at = ?, revision = revision + 1 WHERE plan_id = ?`)
        .run(JSON.stringify(nextItems), now, plan.planId);
      return this.getDailyPlan(personaId, dayDate);
    });
  }

  private mapDailyJournal(r: Record<string, unknown>): DailyJournalRecord {
    return {
      personaId: String(r.persona_id),
      dayDate: String(r.day_date),
      scheduledMinute: Number(r.scheduled_minute),
      status: String(r.status) as DailyJournalStatus,
      title: String(r.title || ""),
      storyText: String(r.story_text || ""),
      imagePrompt: String(r.image_prompt || ""),
      imageFile: String(r.image_file || ""),
      costUsd: Number(r.cost_usd || 0),
      channelId: String(r.channel_id || ""),
      messageId: String(r.message_id || ""),
      sourceSummary: String(r.source_summary || ""),
      reason: String(r.reason || ""),
      createdAtMs: Number(r.created_at_ms),
      updatedAtMs: Number(r.updated_at_ms),
      deliveredAtMs:
        r.delivered_at_ms !== null && r.delivered_at_ms !== undefined
          ? Number(r.delivered_at_ms)
          : null,
    };
  }

  getDailyJournal(personaId: string, dayDate: string): DailyJournalRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM daily_journals WHERE persona_id = ? AND day_date = ?`)
      .get(personaId, dayDate) as Record<string, unknown> | undefined;
    return row ? this.mapDailyJournal(row) : null;
  }

  listDailyJournals(personaId: string, limit = 14): DailyJournalRecord[] {
    const boundedLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM daily_journals WHERE persona_id = ? ORDER BY day_date DESC LIMIT ?`,
      )
      .all(personaId, boundedLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapDailyJournal(r));
  }

  upsertDailyJournalSchedule(
    personaId: string,
    dayDate: string,
    scheduledMinute: number,
    reason = "",
    nowMs = Date.now(),
  ): DailyJournalRecord {
    const clampedMin = Math.max(0, Math.min(1439, Math.round(scheduledMinute)));
    return this.runInTx(() => {
      const existing = this.getDailyJournal(personaId, dayDate);
      if (existing) {
        if (existing.status === "generating" || existing.status === "delivered") {
          return existing;
        }
        const nextReason = reason.trim() || existing.reason;
        this.db
          .prepare(
            `UPDATE daily_journals
             SET scheduled_minute = ?, reason = ?, updated_at_ms = ?
             WHERE persona_id = ? AND day_date = ?`,
          )
          .run(clampedMin, nextReason, nowMs, personaId, dayDate);
        return this.getDailyJournal(personaId, dayDate)!;
      }

      this.db
        .prepare(
          `INSERT INTO daily_journals (
             persona_id, day_date, scheduled_minute, status, reason, created_at_ms, updated_at_ms
           ) VALUES (?, ?, ?, 'planned', ?, ?, ?)`,
        )
        .run(personaId, dayDate, clampedMin, reason.trim(), nowMs, nowMs);
      return this.getDailyJournal(personaId, dayDate)!;
    });
  }

  claimDailyJournalExecution(
    personaId: string,
    dayDate: string,
    nowMs = Date.now(),
  ): { claimed: boolean; record: DailyJournalRecord | null; reason?: string } {
    return this.runInTx(() => {
      const existing = this.getDailyJournal(personaId, dayDate);
      if (existing) {
        if (existing.status === "delivered") {
          return { claimed: false, record: existing, reason: "already_delivered_today" };
        }
        if (
          existing.status === "generating" &&
          nowMs - existing.updatedAtMs < 10 * 60_000
        ) {
          return { claimed: false, record: existing, reason: "already_generating" };
        }
        this.db
          .prepare(
            `UPDATE daily_journals
             SET status = 'generating', reason = '', updated_at_ms = ?
             WHERE persona_id = ? AND day_date = ?`,
          )
          .run(nowMs, personaId, dayDate);
        return { claimed: true, record: this.getDailyJournal(personaId, dayDate) };
      }

      this.db
        .prepare(
          `INSERT INTO daily_journals (
             persona_id, day_date, scheduled_minute, status, created_at_ms, updated_at_ms
           ) VALUES (?, ?, 1200, 'generating', ?, ?)`,
        )
        .run(personaId, dayDate, nowMs, nowMs);
      return { claimed: true, record: this.getDailyJournal(personaId, dayDate) };
    });
  }

  completeDailyJournal(
    personaId: string,
    dayDate: string,
    patch: {
      title: string;
      storyText: string;
      imagePrompt: string;
      imageFile: string;
      costUsd: number;
      channelId: string;
      messageId: string;
      sourceSummary: string;
      deliveredAtMs: number;
    },
  ): DailyJournalRecord | null {
    return this.runInTx(() => {
      const existing = this.getDailyJournal(personaId, dayDate);
      if (!existing) return null;
      const deliveredAtMs = Math.floor(patch.deliveredAtMs);
      this.db
        .prepare(
          `UPDATE daily_journals
           SET status = 'delivered',
               title = ?,
               story_text = ?,
               image_prompt = ?,
               image_file = ?,
               cost_usd = ?,
               channel_id = ?,
               message_id = ?,
               source_summary = ?,
               reason = '',
               updated_at_ms = ?,
               delivered_at_ms = ?
           WHERE persona_id = ? AND day_date = ?`,
        )
        .run(
          patch.title,
          patch.storyText,
          patch.imagePrompt,
          patch.imageFile,
          Number.isFinite(patch.costUsd) ? Math.max(0, patch.costUsd) : 0,
          patch.channelId,
          patch.messageId,
          patch.sourceSummary,
          deliveredAtMs,
          deliveredAtMs,
          personaId,
          dayDate,
        );
      const presence = this.ensurePresence(personaId);
      this.queueInvalidation(personaId, presence.factToken, "daily_journal_delivered");
      return this.getDailyJournal(personaId, dayDate);
    });
  }

  failDailyJournal(
    personaId: string,
    dayDate: string,
    status: "failed" | "skipped",
    reason: string,
    extra?: {
      title?: string;
      storyText?: string;
      imagePrompt?: string;
      imageFile?: string;
      costUsd?: number;
    },
  ): DailyJournalRecord | null {
    return this.runInTx(() => {
      const existing = this.getDailyJournal(personaId, dayDate);
      if (!existing) return null;
      if (existing.status === "delivered") {
        return existing;
      }
      const now = Date.now();
      this.db
        .prepare(
          `UPDATE daily_journals
           SET status = ?,
               reason = ?,
               title = COALESCE(?, title),
               story_text = COALESCE(?, story_text),
               image_prompt = COALESCE(?, image_prompt),
               image_file = COALESCE(?, image_file),
               cost_usd = COALESCE(?, cost_usd),
               updated_at_ms = ?
           WHERE persona_id = ? AND day_date = ? AND status != 'delivered'`,
        )
        .run(
          status,
          reason,
          extra?.title ?? null,
          extra?.storyText ?? null,
          extra?.imagePrompt ?? null,
          extra?.imageFile ?? null,
          extra?.costUsd !== undefined && Number.isFinite(extra.costUsd)
            ? Math.max(0, extra.costUsd)
            : null,
          now,
          personaId,
          dayDate,
        );
      return this.getDailyJournal(personaId, dayDate);
    });
  }

  listCustomActions(): CustomWorldAction[] {
    const rows = this.db
      .prepare(`SELECT * FROM custom_world_actions ORDER BY created_at ASC, action_id ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      actionId: String(r.action_id),
      title: String(r.title),
      posture: (String(r.posture || "idle") as ActorPosture),
      allowedLocations: r.allowed_locations_json ? (JSON.parse(String(r.allowed_locations_json)) as string[]) : undefined,
      animId: r.anim_id ? String(r.anim_id) : undefined,
      createdAt: Number(r.created_at || 0),
    }));
  }

  upsertPlace(input: {
    placeId: string;
    name: string;
    kind?: string;
    description: string;
    connections?: string[];
    isPrivate?: boolean;
    regionId?: WorldRegionId | string;
    slotId?: string | null;
    scope?: WorldPlaceScope;
    ownerPersonaId?: string | null;
    discoveredBy?: string | null;
    sourceType?: WorldPlaceSourceType;
  }): WorldPlace {
    const placeId = input.placeId.trim();
    if (!placeId || !/^[a-z0-9-]+$/.test(placeId)) {
      throw new Error("Invalid placeId: must match /^[a-z0-9-]+$/");
    }
    const existing = this.getPlace(placeId);
    if (existing?.isPrivate || placeId === "private-storage" || input.isPrivate) {
      throw new Error("FORBIDDEN_PRIVATE_PLACE");
    }
    const connections = Array.from(
      new Set(
        (input.connections && input.connections.length ? input.connections : ["home-living-room"])
          .map((c) => c.trim())
          .filter((c) => Boolean(c) && c !== placeId),
      ),
    );
    for (const cid of connections) {
      const target = this.getPlace(cid);
      if (cid === "private-storage" || target?.isPrivate) {
        throw new Error("FORBIDDEN_PRIVATE_PLACE");
      }
    }
    const cleanName = input.name.trim().slice(0, 60);
    const regionId: WorldRegionId =
      input.regionId !== undefined
        ? normalizeRegionId(input.regionId)
        : existing?.regionId !== undefined
          ? normalizeRegionId(existing.regionId)
          : inferRegionIdFromText(cleanName, placeId);
    const slotId = input.slotId !== undefined ? input.slotId : (existing?.slotId ?? null);
    const scope: WorldPlaceScope =
      input.scope ??
      existing?.scope ??
      (DEFAULT_BUILTIN_PLACE_IDS.has(placeId)
        ? placeId === "bookshop" || placeId === "lighthouse-square"
          ? "town_public"
          : "residence"
        : "region_spot");
    const ownerPersonaId =
      input.ownerPersonaId !== undefined
        ? input.ownerPersonaId
        : (existing?.ownerPersonaId ?? null);
    const discoveredBy =
      input.discoveredBy !== undefined ? input.discoveredBy : (existing?.discoveredBy ?? null);
    const sourceType: WorldPlaceSourceType =
      input.sourceType ??
      existing?.sourceType ??
      (DEFAULT_BUILTIN_PLACE_IDS.has(placeId) ? "builtin" : "custom");

    this.runInTx(() => {
      this.db
        .prepare(
          `INSERT INTO world_places (
             place_id, name, kind, description, is_private, connections_json,
             region_id, slot_id, scope, owner_persona_id, discovered_by, source_type
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(place_id) DO UPDATE SET
             name = excluded.name,
             kind = excluded.kind,
             description = excluded.description,
             connections_json = excluded.connections_json,
             region_id = excluded.region_id,
             slot_id = excluded.slot_id,
             scope = excluded.scope,
             owner_persona_id = excluded.owner_persona_id,
             discovered_by = excluded.discovered_by,
             source_type = excluded.source_type`,
        )
        .run(
          placeId,
          cleanName,
          (input.kind || "outdoor").trim().slice(0, 40),
          input.description.trim().slice(0, 220),
          0,
          JSON.stringify(connections),
          regionId,
          slotId,
          scope,
          ownerPersonaId,
          discoveredBy,
          sourceType,
        );
      for (const neighborId of connections) {
        const neighbor = this.getPlace(neighborId);
        if (neighbor && !neighbor.isPrivate && !neighbor.connections.includes(placeId)) {
          const nextConns = [...neighbor.connections, placeId];
          this.db
            .prepare(`UPDATE world_places SET connections_json = ? WHERE place_id = ?`)
            .run(JSON.stringify(nextConns), neighborId);
        }
      }
    });
    return this.getPlace(placeId)!;
  }

  getMinimapLayout(): Record<string, [number, number]> {
    const raw = this.getMeta("minimap_layout");
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out: Record<string, [number, number]> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (
          typeof k === "string" &&
          k.trim() &&
          Array.isArray(v) &&
          v.length === 2 &&
          typeof v[0] === "number" &&
          Number.isFinite(v[0]) &&
          typeof v[1] === "number" &&
          Number.isFinite(v[1])
        ) {
          out[k] = [v[0], v[1]];
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  updateWorldTopology(input: {
    connect?: [string, string];
    disconnect?: [string, string];
    positions?: Record<string, [number, number]>;
    resetLayout?: boolean;
  }): { ok: true; places: WorldPlace[]; minimapLayout: Record<string, [number, number]> } {
    const assertPublicPlace = (rawId: unknown): WorldPlace => {
      if (typeof rawId !== "string") {
        throw new Error("UNKNOWN_PLACE");
      }
      const id = rawId.trim();
      if (id === "private-storage") {
        throw new Error("FORBIDDEN_PRIVATE_PLACE");
      }
      if (!id) {
        throw new Error("UNKNOWN_PLACE");
      }
      const place = this.getPlace(id);
      if (!place) {
        throw new Error("UNKNOWN_PLACE");
      }
      if (place.isPrivate) {
        throw new Error("FORBIDDEN_PRIVATE_PLACE");
      }
      return place;
    };

    const parsePair = (pair: unknown): [string, string] => {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== "string" ||
        typeof pair[1] !== "string"
      ) {
        throw new Error("INVALID_TOPOLOGY_INPUT");
      }
      const a = pair[0].trim();
      const b = pair[1].trim();
      assertPublicPlace(a);
      assertPublicPlace(b);
      if (a === b) {
        throw new Error("SELF_LOOP_NOT_ALLOWED");
      }
      return [a, b];
    };

    const validatedPositions: Record<string, [number, number]> | undefined =
      input.positions !== undefined ? {} : undefined;
    if (input.positions !== undefined) {
      if (
        !input.positions ||
        typeof input.positions !== "object" ||
        Array.isArray(input.positions)
      ) {
        throw new Error("INVALID_TOPOLOGY_INPUT");
      }
      for (const [rawPid, coords] of Object.entries(input.positions)) {
        const pid = rawPid.trim();
        assertPublicPlace(pid);
        if (
          !Array.isArray(coords) ||
          coords.length !== 2 ||
          typeof coords[0] !== "number" ||
          !Number.isFinite(coords[0]) ||
          typeof coords[1] !== "number" ||
          !Number.isFinite(coords[1])
        ) {
          throw new Error("INVALID_POSITION_COORDS");
        }
        const x = Math.min(95, Math.max(5, coords[0]));
        const y = Math.min(92, Math.max(8, coords[1]));
        validatedPositions![pid] = [x, y];
      }
    }

    const connectPair = input.connect !== undefined ? parsePair(input.connect) : undefined;
    const disconnectPair =
      input.disconnect !== undefined ? parsePair(input.disconnect) : undefined;

    return this.runInTx(() => {
      const keepPublicConnections = (conns: string[]): string[] =>
        conns.filter((id) => {
          if (id === "private-storage") return false;
          const p = this.getPlace(id);
          return Boolean(p && !p.isPrivate);
        });

      if (connectPair) {
        const [aId, bId] = connectPair;
        const placeA = assertPublicPlace(aId);
        const placeB = assertPublicPlace(bId);
        const nextA = Array.from(new Set([...keepPublicConnections(placeA.connections), bId]));
        const nextB = Array.from(new Set([...keepPublicConnections(placeB.connections), aId]));
        this.db
          .prepare("UPDATE world_places SET connections_json = ? WHERE place_id = ?")
          .run(JSON.stringify(nextA), aId);
        this.db
          .prepare("UPDATE world_places SET connections_json = ? WHERE place_id = ?")
          .run(JSON.stringify(nextB), bId);
      }

      if (disconnectPair) {
        const [aId, bId] = disconnectPair;
        const placeA = assertPublicPlace(aId);
        const placeB = assertPublicPlace(bId);
        const nextA = Array.from(
          new Set(keepPublicConnections(placeA.connections).filter((id) => id !== bId)),
        );
        const nextB = Array.from(
          new Set(keepPublicConnections(placeB.connections).filter((id) => id !== aId)),
        );
        this.db
          .prepare("UPDATE world_places SET connections_json = ? WHERE place_id = ?")
          .run(JSON.stringify(nextA), aId);
        this.db
          .prepare("UPDATE world_places SET connections_json = ? WHERE place_id = ?")
          .run(JSON.stringify(nextB), bId);
      }

      if (input.resetLayout === true || validatedPositions !== undefined) {
        const nextLayout: Record<string, [number, number]> =
          input.resetLayout === true ? {} : this.getMinimapLayout();
        if (validatedPositions) {
          for (const [pid, coords] of Object.entries(validatedPositions)) {
            nextLayout[pid] = coords;
          }
        }
        this.setMeta("minimap_layout", JSON.stringify(nextLayout));
      }

      this.queueInvalidation("*", "global", "topology_updated");

      return {
        ok: true as const,
        places: this.listPlaces(),
        minimapLayout: this.getMinimapLayout(),
      };
    });
  }

  private resolveSafeAnchorPlaceId(anchorPlaceId: string, regionId: WorldRegionId): string {
    const candidate = this.getPlace(anchorPlaceId);
    if (candidate && !candidate.isPrivate && !candidate.ownerPersonaId) {
      return candidate.placeId;
    }
    const sameRegionRow = this.db
      .prepare(
        `SELECT place_id FROM world_places
         WHERE region_id = ? AND is_private = 0 AND owner_persona_id IS NULL
         ORDER BY place_id ASC LIMIT 1`,
      )
      .get(regionId) as Record<string, unknown> | undefined;
    if (sameRegionRow?.place_id) {
      return String(sameRegionRow.place_id);
    }
    const lighthouse = this.getPlace("lighthouse-square");
    if (lighthouse && !lighthouse.isPrivate) {
      return "lighthouse-square";
    }
    return "home-living-room";
  }

  private countPublicPlaces(): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM world_places
         WHERE is_private = 0 AND scope != 'residence'`,
      )
      .get() as Record<string, unknown>;
    return Number(row?.cnt ?? 0);
  }

  private countTotalNonPrivatePlaces(): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) as cnt FROM world_places WHERE is_private = 0`)
      .get() as Record<string, unknown>;
    return Number(row?.cnt ?? 0);
  }

  assignTownResidence(input: {
    personaId: string;
    displayName?: string;
    preferredRegionId?: WorldRegionId;
    nowMs?: number;
  }): WorldPlace {
    const personaId = input.personaId.trim();
    if (!personaId) {
      throw new Error("personaId is required");
    }

    return this.runInTx(() => {
      const existingRow = this.db
        .prepare(
          `SELECT * FROM world_places
           WHERE scope = 'residence' AND owner_persona_id = ? AND is_private = 0
           LIMIT 1`,
        )
        .get(personaId) as Record<string, unknown> | undefined;
      if (existingRow) {
        return this.mapPlace(existingRow);
      }

      if (this.countTotalNonPrivatePlaces() >= MAX_TOTAL_WORLD_PLACES) {
        throw new Error("WORLD_TOTAL_PLACE_CAP_REACHED");
      }

      const rawSlug = personaId
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const hash8 = crypto.createHash("sha256").update(personaId).digest("hex").slice(0, 8);
      const baseSlug = rawSlug || hash8;
      let placeId = `residence-${baseSlug}`;
      const clash = this.getPlace(placeId);
      if (clash && clash.ownerPersonaId !== personaId) {
        placeId = `residence-${baseSlug}-${hash8.slice(0, 4)}`;
      }

      let slotRow = this.db
        .prepare(
          `SELECT * FROM world_slots
           WHERE slot_type = 'town_lot' AND status = 'available'
           ORDER BY slot_id ASC LIMIT 1`,
        )
        .get() as Record<string, unknown> | undefined;

      let slotId: string;
      if (slotRow) {
        slotId = String(slotRow.slot_id);
      } else {
        const lotRows = this.db
          .prepare(`SELECT slot_id FROM world_slots WHERE slot_type = 'town_lot'`)
          .all() as Array<Record<string, unknown>>;
        let maxNum = 4;
        for (const lr of lotRows) {
          const m = /^slot:town-lot-(\d+)$/.exec(String(lr.slot_id));
          if (m) {
            maxNum = Math.max(maxNum, Number(m[1]));
          }
        }
        const nextNum = maxNum + 1;
        slotId = `slot:town-lot-${nextNum}`;
        const ox = 42 + ((nextNum * 5) % 16);
        const oy = 46 + ((nextNum * 3) % 12);
        this.db
          .prepare(
            `INSERT INTO world_slots (
               slot_id, region_id, label, slot_type, overworld_x, overworld_y,
               anchor_place_id, preset_place_id, occupied_place_id, occupied_by_persona_id, status, teaser
             ) VALUES (?, 'town', ?, 'town_lot', ?, ?, 'lighthouse-square', NULL, NULL, NULL, 'available', ?)`,
          )
          .run(
            slotId,
            `星湾街${nextNum}号宅基地`,
            ox,
            oy,
            "新划出的小镇单间小屋空位。",
          );
      }

      const displayLabel = sanitizeBoundedNote(input.displayName, 24) || personaId;
      const connections: string[] = [];
      for (const candidate of ["lighthouse-square", "bookshop"]) {
        const p = this.getPlace(candidate);
        if (p && !p.isPrivate) {
          connections.push(candidate);
        }
      }
      if (connections.length === 0) {
        connections.push("home-living-room");
      }

      const residence = this.upsertPlace({
        placeId,
        name: `${displayLabel}的小屋`,
        kind: "room",
        description: `属于${displayLabel}的星湾小镇轻量单间小屋，窗边摆着暖灯与小书桌。`,
        connections,
        regionId: "town",
        slotId,
        scope: "residence",
        ownerPersonaId: personaId,
        discoveredBy: personaId,
        sourceType: "builtin",
      });

      this.db
        .prepare(
          `UPDATE world_slots
           SET status = 'occupied', occupied_place_id = ?, occupied_by_persona_id = ?
           WHERE slot_id = ?`,
        )
        .run(residence.placeId, personaId, slotId);

      this.upsertObject({
        objectId: `obj:${residence.placeId}-lamp`,
        placeId: residence.placeId,
        name: "暖光小台灯",
        description: `${displayLabel}床头旁柔和的暖黄小台灯。`,
        stateText: "散发着温柔的暖光",
      });
      this.upsertObject({
        objectId: `obj:${residence.placeId}-desk`,
        placeId: residence.placeId,
        name: "靠窗小书桌",
        description: "摆着水杯和笔记本的木质小书桌。",
        stateText: "桌面收拾得整整齐齐",
      });

      const now = input.nowMs ?? Date.now();
      const presenceRow = this.db
        .prepare(`SELECT * FROM actor_presence WHERE persona_id = ?`)
        .get(personaId) as Record<string, unknown> | undefined;
      const eventCountRow = this.db
        .prepare(`SELECT COUNT(*) as cnt FROM committed_events WHERE persona_id = ?`)
        .get(personaId) as Record<string, unknown>;
      const eventCount = Number(eventCountRow?.cnt ?? 0);

      let notifyToken: string;
      if (!presenceRow) {
        notifyToken = newToken("fact");
        this.db
          .prepare(
            `INSERT INTO actor_presence (
               persona_id, current_location_id, posture, fact_token, authority_epoch, runtime_generation, enabled, updated_at
             ) VALUES (?, ?, 'idle', ?, 1, 1, 1, ?)`,
          )
          .run(personaId, residence.placeId, notifyToken, now);
        this.db
          .prepare(
            `INSERT OR IGNORE INTO actor_needs (persona_id, hunger, fatigue, mood, updated_at)
             VALUES (?, 25, 20, 75, ?)`,
          )
          .run(personaId, now);
        this.upsertKnowledge(
          personaId,
          `place:${residence.placeId}`,
          `入住了属于自己的「${residence.name}」：${residence.description}`,
          "observed",
          notifyToken,
        );
      } else if (
        String(presenceRow.current_location_id) === "home-living-room" &&
        eventCount === 0
      ) {
        notifyToken = newToken("fact");
        this.db
          .prepare(
            `UPDATE actor_presence
             SET current_location_id = ?, fact_token = ?, updated_at = ?
             WHERE persona_id = ?`,
          )
          .run(residence.placeId, notifyToken, now, personaId);
        this.upsertKnowledge(
          personaId,
          `place:${residence.placeId}`,
          `入住了属于自己的「${residence.name}」：${residence.description}`,
          "observed",
          notifyToken,
        );
      } else {
        notifyToken = String(presenceRow.fact_token);
        this.upsertKnowledge(
          personaId,
          `place:${residence.placeId}`,
          `在星湾小镇分得了一间「${residence.name}」：${residence.description}`,
          "reported",
          notifyToken,
        );
      }

      this.queueInvalidation(personaId, notifyToken, "residence_assigned");
      return residence;
    });
  }

  resolveSleepLocationId(personaId: string): string {
    const row = this.db
      .prepare(
        `SELECT place_id FROM world_places
         WHERE scope = 'residence' AND owner_persona_id = ? AND is_private = 0
         ORDER BY CASE
           WHEN place_id LIKE 'residence-%' THEN 0
           WHEN place_id = 'study-desk' THEN 1
           ELSE 2
         END
         LIMIT 1`,
      )
      .get(personaId) as Record<string, unknown> | undefined;
    return row?.place_id ? String(row.place_id) : "study-desk";
  }

  resolveKitchenPlaceId(personaId: string): string {
    const residenceRow = this.db
      .prepare(
        `SELECT place_id FROM world_places
         WHERE scope = 'residence' AND owner_persona_id = ? AND is_private = 0
           AND place_id LIKE 'residence-%'
         LIMIT 1`,
      )
      .get(personaId) as { place_id?: string } | undefined;
    if (!residenceRow?.place_id) {
      return "kitchen";
    }
    const separateKitchen = this.db
      .prepare(
        `SELECT 1 FROM world_places
         WHERE owner_persona_id = ? AND is_private = 0
           AND (place_id = 'kitchen' OR kind = 'kitchen')
         LIMIT 1`,
      )
      .get(personaId);
    return separateKitchen ? "kitchen" : String(residenceRow.place_id);
  }

  computePersonaRegionAffinities(
    personaId: string,
    hintKeywords?: string[],
  ): Record<WorldRegionId, number> {
    const scores: Record<WorldRegionId, number> = {
      town: 0,
      "snow-mountain": 0,
      meadow: 0,
      coast: 0,
      forest: 0,
    };

    const scoreText = (text: string, weight = 1): void => {
      if (!text) return;
      const lower = text.toLowerCase();
      for (const regionId of WORLD_REGION_IDS) {
        const keywords = REGION_AFFINITY_KEYWORDS[regionId];
        for (const kw of keywords) {
          if (lower.includes(kw.toLowerCase())) {
            scores[regionId] += weight;
          }
        }
      }
    };

    const placeRegionMap = new Map<string, WorldRegionId>();
    for (const p of this.listPlaces({ personaId })) {
      if (p.regionId) {
        placeRegionMap.set(p.placeId, normalizeRegionId(p.regionId));
      }
    }

    const eventRows = this.db
      .prepare(
        `SELECT summary, location_id FROM committed_events
         WHERE persona_id = ?
         ORDER BY occurred_at DESC, rowid DESC
         LIMIT 100`,
      )
      .all(personaId) as Array<Record<string, unknown>>;
    for (const row of eventRows) {
      const locId = String(row.location_id || "");
      const locRegion = placeRegionMap.get(locId);
      if (locRegion) {
        scores[locRegion] += 1;
      }
      scoreText(String(row.summary || ""), 1);
    }

    const knowledgeRows = this.db
      .prepare(`SELECT topic_key, statement FROM actor_knowledge WHERE persona_id = ?`)
      .all(personaId) as Array<Record<string, unknown>>;
    for (const row of knowledgeRows) {
      scoreText(`${String(row.topic_key || "")} ${String(row.statement || "")}`, 1);
    }

    if (hintKeywords && hintKeywords.length > 0) {
      for (const kw of hintKeywords) {
        scoreText(String(kw || ""), 2);
      }
    }

    return scores;
  }

  advanceExplorationProgress(
    personaId: string,
    signal: {
      source: "intent" | "bilibili" | "journal";
      actionId?: string;
      locationId?: string;
      text?: string;
      nowMs?: number;
    },
  ): AdvanceExplorationResult {
    return this.runInTx(() => {
      const presence = this.ensurePresence(personaId);
      if (!presence.enabled) {
        return { skipped: true, skipReason: "ACTOR_DISABLED_FAIL_CLOSED", updated: [], unlocked: [] };
      }
      if (presence.posture === "sleeping") {
        return { skipped: true, skipReason: "ACTOR_SLEEPING_LOCKED", updated: [], unlocked: [] };
      }

      const nowMs = signal.nowMs ?? Date.now();
      const dayDate = dayString(nowMs);
      const signalText = sanitizeBoundedNote(signal.text, 240);
      const lowerText = signalText.toLowerCase();
      const affinities = this.computePersonaRegionAffinities(
        personaId,
        signalText ? [signalText] : undefined,
      );

      const slotsById = new Map(this.listSlots().map((s) => [s.slotId, s]));
      const autoUnlockMetaKey = `auto_unlock_count:${personaId}:${dayDate}`;
      let todayAutoUnlockCount = Number(this.getMeta(autoUnlockMetaKey) || "0") || 0;

      const updated: PersonaExplorationProgressEntry[] = [];
      const unlocked: Array<{ slot: WorldSlot; place: WorldPlace }> = [];

      for (const preset of PRESET_UNLOCKABLE_PLACES) {
        const slot = slotsById.get(preset.slotId);
        if (!slot || slot.status === "occupied") {
          continue;
        }
        if (this.getPlace(preset.placeId)) {
          continue;
        }

        const rule = preset.unlockRule;
        let matched = false;
        if (signal.source === "intent") {
          if (signal.actionId && rule.matchActionIds?.includes(signal.actionId)) {
            matched = true;
          }
          if (signal.locationId && rule.matchLocationIds?.includes(signal.locationId)) {
            matched = true;
          }
          if (
            !matched &&
            lowerText &&
            [...(rule.bilibiliKeywords ?? []), ...(rule.journalKeywords ?? []), ...preset.tags].some(
              (kw) => lowerText.includes(kw.toLowerCase()),
            )
          ) {
            matched = true;
          }
        } else if (signal.source === "bilibili") {
          if (
            lowerText &&
            [...(rule.bilibiliKeywords ?? []), ...preset.tags].some((kw) =>
              lowerText.includes(kw.toLowerCase()),
            )
          ) {
            matched = true;
          }
        } else if (signal.source === "journal") {
          if (
            lowerText &&
            [...(rule.journalKeywords ?? []), ...(rule.bilibiliKeywords ?? []), ...preset.tags].some(
              (kw) => lowerText.includes(kw.toLowerCase()),
            )
          ) {
            matched = true;
          }
        }

        if (!matched) {
          continue;
        }

        const existingRow = this.db
          .prepare(
            `SELECT * FROM persona_exploration_progress WHERE persona_id = ? AND target_id = ?`,
          )
          .get(personaId, preset.placeId) as Record<string, unknown> | undefined;

        const prevProgress = existingRow ? Number(existingRow.progress_count ?? 0) : 0;
        const targetCount = Math.max(1, rule.targetCount);
        const nextProgress = Math.min(targetCount, prevProgress + 1);
        const affinityScore = affinities[preset.regionId] ?? 0;
        const evidenceSummary =
          signalText ||
          [signal.actionId, signal.locationId].filter(Boolean).join(" @ ") ||
          signal.source;

        let unlockedAt: number | null =
          existingRow && existingRow.unlocked_at !== null && existingRow.unlocked_at !== undefined
            ? Number(existingRow.unlocked_at)
            : null;

        this.db
          .prepare(
            `INSERT INTO persona_exploration_progress (
               persona_id, target_id, region_id, progress_count, target_count, affinity_score,
               last_signal_source, evidence_summary, unlocked_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(persona_id, target_id) DO UPDATE SET
               progress_count = excluded.progress_count,
               target_count = excluded.target_count,
               affinity_score = excluded.affinity_score,
               last_signal_source = excluded.last_signal_source,
               evidence_summary = excluded.evidence_summary,
               unlocked_at = COALESCE(persona_exploration_progress.unlocked_at, excluded.unlocked_at),
               updated_at = excluded.updated_at`,
          )
          .run(
            personaId,
            preset.placeId,
            preset.regionId,
            nextProgress,
            targetCount,
            affinityScore,
            signal.source,
            evidenceSummary.slice(0, 120),
            unlockedAt,
            nowMs,
          );

        if (
          unlockedAt === null &&
          nextProgress >= targetCount &&
          !this.isKillSwitchDisabled("world_evolution") &&
          todayAutoUnlockCount < 1 &&
          this.countPublicPlaces() < MAX_PUBLIC_WORLD_PLACES
        ) {
          const res = this.unlockOrExpandSlot({
            slotId: preset.slotId,
            personaId,
            mode: "preset",
            placeId: preset.placeId,
            source: signal.source,
            nowMs,
          });
          if (res.accepted && res.slot && res.place) {
            unlockedAt = nowMs;
            todayAutoUnlockCount += 1;
            this.setMeta(autoUnlockMetaKey, String(todayAutoUnlockCount));
            this.db
              .prepare(
                `UPDATE persona_exploration_progress
                 SET unlocked_at = ?, updated_at = ?
                 WHERE persona_id = ? AND target_id = ?`,
              )
              .run(nowMs, nowMs, personaId, preset.placeId);
            unlocked.push({ slot: res.slot, place: res.place });
          }
        }

        const savedRow = this.db
          .prepare(
            `SELECT * FROM persona_exploration_progress WHERE persona_id = ? AND target_id = ?`,
          )
          .get(personaId, preset.placeId) as Record<string, unknown>;
        updated.push(this.mapExplorationProgress(savedRow));
      }

      return {
        skipped: false,
        updated,
        unlocked,
      };
    });
  }

  unlockOrExpandSlot(input: {
    slotId: string;
    personaId: string;
    mode: "preset" | "custom";
    placeId?: string;
    name?: string;
    kind?: string;
    description?: string;
    source?: string;
    idempotencyKey?: string;
    nowMs?: number;
  }): UnlockOrExpandSlotResult {
    return this.runInTx(() => {
      const slotId = input.slotId.trim();
      const personaId = input.personaId.trim();
      const nowMs = input.nowMs ?? Date.now();
      const presence = this.ensurePresence(personaId);

      const payloadDigest = stableDigest({
        kind: "unlock_slot",
        slotId,
        personaId,
        mode: input.mode,
        placeId: input.placeId?.trim() ?? null,
        name: input.name?.trim() ?? null,
        placeKind: input.kind?.trim() ?? null,
        description: input.description?.trim() ?? null,
        source: input.source?.trim() ?? null,
      });

      if (input.idempotencyKey) {
        const existingReceipt = this.db
          .prepare(`SELECT * FROM commit_receipts WHERE idempotency_key = ?`)
          .get(input.idempotencyKey) as Record<string, unknown> | undefined;
        if (existingReceipt) {
          if (String(existingReceipt.payload_digest) !== payloadDigest) {
            return {
              accepted: false,
              replayed: false,
              reasonCode: "IDEMPOTENCY_PAYLOAD_CONFLICT",
            };
          }
          const stored = JSON.parse(
            String(existingReceipt.receipt_json),
          ) as UnlockOrExpandSlotResult;
          return { ...stored, replayed: true };
        }
      }

      if (slotId === "private-storage" || input.placeId?.trim() === "private-storage") {
        return { accepted: false, replayed: false, reasonCode: "FORBIDDEN_PRIVATE_PLACE" };
      }
      if (!presence.enabled) {
        return { accepted: false, replayed: false, reasonCode: "ACTOR_DISABLED_FAIL_CLOSED" };
      }
      if (presence.posture === "sleeping") {
        return { accepted: false, replayed: false, reasonCode: "ACTOR_SLEEPING_LOCKED" };
      }
      if (this.isKillSwitchDisabled("world_evolution")) {
        return {
          accepted: false,
          replayed: false,
          reasonCode: "KILL_SWITCH_ACTIVE:world_evolution",
        };
      }

      const slotRow = this.db
        .prepare(`SELECT * FROM world_slots WHERE slot_id = ?`)
        .get(slotId) as Record<string, unknown> | undefined;
      if (!slotRow) {
        return { accepted: false, replayed: false, reasonCode: "UNKNOWN_SLOT" };
      }
      const slot = this.mapSlot(slotRow);
      if (slot.slotType === "town_lot") {
        return {
          accepted: false,
          replayed: false,
          reasonCode: "INVALID_SLOT_TYPE_FOR_UNLOCK",
          slot,
        };
      }
      if (slot.status === "locked") {
        return { accepted: false, replayed: false, reasonCode: "SLOT_LOCKED", slot };
      }
      if (slot.status === "occupied") {
        return {
          accepted: false,
          replayed: false,
          reasonCode: "SLOT_ALREADY_OCCUPIED",
          slot,
        };
      }

      if (this.countPublicPlaces() >= MAX_PUBLIC_WORLD_PLACES) {
        return {
          accepted: false,
          replayed: false,
          reasonCode: "WORLD_PUBLIC_PLACE_CAP_REACHED",
          slot,
        };
      }

      const region = this.listRegions().find((r) => r.regionId === slot.regionId);
      const regionName = region?.name ?? slot.regionId;
      const safeAnchorId = this.resolveSafeAnchorPlaceId(slot.anchorPlaceId, slot.regionId);

      let targetPlaceId: string;
      let placeName: string;
      let placeKind: string;
      let placeDescription: string;
      let placeScope: WorldPlaceScope;
      let sourceType: WorldPlaceSourceType;
      let presetEntry: PresetPlaceCatalogEntry | undefined;

      if (input.mode === "preset") {
        presetEntry = PRESET_UNLOCKABLE_PLACES.find((p) => p.placeId === slot.presetPlaceId);
        if (!presetEntry) {
          return {
            accepted: false,
            replayed: false,
            reasonCode: "PRESET_NOT_FOUND_FOR_SLOT",
            slot,
          };
        }
        if (input.placeId && input.placeId.trim() !== presetEntry.placeId) {
          return {
            accepted: false,
            replayed: false,
            reasonCode: "PRESET_PLACE_MISMATCH",
            slot,
          };
        }
        targetPlaceId = presetEntry.placeId;
        placeName = presetEntry.name;
        placeKind = presetEntry.kind;
        placeDescription = presetEntry.description;
        placeScope = presetEntry.scope;
        sourceType = "preset_unlockable";
      } else {
        const cleanName = sanitizeBoundedNote(input.name, 60);
        if (!cleanName) {
          return {
            accepted: false,
            replayed: false,
            reasonCode: "INVALID_CUSTOM_PLACE_NAME",
            slot,
          };
        }
        const rawPlaceId = input.placeId?.trim();
        if (rawPlaceId) {
          if (!/^[a-z0-9-]+$/.test(rawPlaceId)) {
            return {
              accepted: false,
              replayed: false,
              reasonCode: "INVALID_PLACE_ID",
              slot,
            };
          }
          targetPlaceId = rawPlaceId;
        } else {
          const derived = slot.slotId
            .replace(/^slot:/, "")
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .replace(/^-+|-+$/g, "");
          targetPlaceId = derived || `custom-${newToken("pl").slice(3)}`;
        }
        if (this.getPlace(targetPlaceId)) {
          return {
            accepted: false,
            replayed: false,
            reasonCode: "PLACE_ID_ALREADY_EXISTS",
            slot,
          };
        }
        placeName = cleanName;
        placeKind = sanitizeBoundedNote(input.kind, 40) || "outdoor";
        placeDescription =
          sanitizeBoundedNote(input.description, 220) ||
          `${cleanName}，位于${regionName}的新发现去处。`;
        placeScope = slot.regionId === "town" ? "town_public" : "region_spot";
        sourceType = "custom";
      }

      const place = this.upsertPlace({
        placeId: targetPlaceId,
        name: placeName,
        kind: placeKind,
        description: placeDescription,
        connections: [safeAnchorId],
        regionId: slot.regionId,
        slotId: slot.slotId,
        scope: placeScope,
        ownerPersonaId: null,
        discoveredBy: personaId,
        sourceType,
      });

      if (presetEntry) {
        for (const obj of presetEntry.presetObjects) {
          this.upsertObject({
            objectId: obj.objectId,
            placeId: place.placeId,
            name: obj.name,
            description: obj.description,
            stateText: obj.stateText,
          });
        }
        for (const act of presetEntry.presetActions ?? []) {
          this.upsertCustomAction({
            actionId: act.actionId,
            title: act.title,
            posture: act.posture,
            allowedLocations: [place.placeId],
            animId: act.animId,
          });
        }
      }

      this.db
        .prepare(
          `UPDATE world_slots
           SET status = 'occupied', occupied_place_id = ?, occupied_by_persona_id = ?
           WHERE slot_id = ?`,
        )
        .run(place.placeId, personaId, slot.slotId);
      const updatedSlot = this.mapSlot(
        this.db
          .prepare(`SELECT * FROM world_slots WHERE slot_id = ?`)
          .get(slot.slotId) as Record<string, unknown>,
      );

      const knowledge = this.upsertKnowledge(
        personaId,
        `place:${place.placeId}`,
        `在「${regionName}」解锁并知道了新地点「${place.name}」：${place.description}`,
        "reported",
        presence.factToken,
      );

      const summary = `在「${regionName}」解锁了新地点「${place.name}」`;
      const event: KernelCommittedEvent = {
        eventId: newToken("evt"),
        personaId,
        kind: "place_unlocked",
        summary,
        locationId: place.placeId,
        factToken: presence.factToken,
        authorityEpoch: presence.authorityEpoch,
        occurredAt: nowMs,
      };
      this.db
        .prepare(
          `INSERT INTO committed_events (
             event_id, persona_id, kind, summary, location_id, fact_token, authority_epoch, activity_id, goal_id, occurred_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        )
        .run(
          event.eventId,
          event.personaId,
          event.kind,
          event.summary,
          event.locationId,
          event.factToken,
          event.authorityEpoch,
          event.occurredAt,
        );

      const dayDate = dayString(nowMs);
      const naturalKey = `episode:${personaId}:${dayDate}:place_unlocked:${place.placeId}`;
      const surfaces = ["chat", "scene", "life_moment"];
      const existingEp = this.db
        .prepare(`SELECT * FROM shared_episodes WHERE natural_key = ?`)
        .get(naturalKey) as Record<string, unknown> | undefined;
      let episode: KernelSharedEpisode;
      if (existingEp) {
        this.db
          .prepare(
            `UPDATE shared_episodes SET summary = ?, fact_token = ?, updated_at = ? WHERE natural_key = ?`,
          )
          .run(summary, presence.factToken, nowMs, naturalKey);
        episode = {
          episodeId: String(existingEp.episode_id),
          naturalKey,
          personaId,
          dayDate,
          title: String(existingEp.title),
          summary,
          surfaces: JSON.parse(String(existingEp.surfaces_json)) as string[],
          factToken: presence.factToken,
          createdAt: Number(existingEp.created_at),
          updatedAt: nowMs,
        };
      } else {
        episode = {
          episodeId: newToken("ep"),
          naturalKey,
          personaId,
          dayDate,
          title: `发现新地点：${place.name}`,
          summary,
          surfaces,
          factToken: presence.factToken,
          createdAt: nowMs,
          updatedAt: nowMs,
        };
        this.db
          .prepare(
            `INSERT INTO shared_episodes (
               episode_id, natural_key, persona_id, day_date, title, summary, surfaces_json, fact_token, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            episode.episodeId,
            episode.naturalKey,
            episode.personaId,
            episode.dayDate,
            episode.title,
            episode.summary,
            JSON.stringify(episode.surfaces),
            episode.factToken,
            episode.createdAt,
            episode.updatedAt,
          );
      }

      const result: UnlockOrExpandSlotResult = {
        accepted: true,
        replayed: false,
        reasonCode: "PLACE_UNLOCKED",
        slot: updatedSlot,
        place,
        event,
        episode,
        knowledge,
      };

      if (input.idempotencyKey) {
        this.db
          .prepare(
            `INSERT INTO commit_receipts (
               receipt_id, persona_id, idempotency_key, payload_digest, receipt_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            newToken("rcpt"),
            personaId,
            input.idempotencyKey,
            payloadDigest,
            JSON.stringify(result),
            nowMs,
          );
      }

      this.queueInvalidation(personaId, presence.factToken, "place_unlocked");
      return result;
    });
  }

  getOverworldSummary(personaId?: string): OverworldSummary {
    const regions = this.listRegions();
    const places = this.listPlaces(personaId ? { personaId } : undefined);
    const slots = this.listSlots();
    const discoverableSlots = this.listDiscoverableSlots();
    const explorationProgress = personaId ? this.listExplorationProgress(personaId) : [];
    const regionAffinities: Record<WorldRegionId, number> = personaId
      ? this.computePersonaRegionAffinities(personaId)
      : {
          town: 0,
          "snow-mountain": 0,
          meadow: 0,
          coast: 0,
          forest: 0,
        };

    const regionSummaries: OverworldRegionSummary[] = regions.map((r) => ({
      ...r,
      places: places.filter((p) => (p.regionId ?? "town") === r.regionId),
      slots: slots.filter((s) => s.regionId === r.regionId),
      discoverableSlots: discoverableSlots.filter((s) => s.regionId === r.regionId),
      affinityScore: regionAffinities[r.regionId] ?? 0,
    }));

    return {
      regions: regionSummaries,
      places,
      slots,
      discoverableSlots,
      explorationProgress,
      regionAffinities,
      presetCatalog: PRESET_UNLOCKABLE_PLACES,
    };
  }

  upsertObject(input: {
    objectId: string;
    placeId: string;
    name: string;
    description: string;
    stateText?: string;
  }): WorldObject {
    if (!this.txDepth) return this.runInTx(() => this.upsertObject(input));
    const objectId = input.objectId.trim();
    if (this.db.prepare(`SELECT 1 FROM item_legacy_mappings WHERE legacy_object_id = ?
        UNION ALL SELECT 1 FROM world_objects WHERE object_id = ? AND (projection_only = 1 OR migrated_item_id IS NOT NULL)
        UNION ALL SELECT 1 FROM world_items WHERE legacy_object_id = ? LIMIT 1`).get(objectId,objectId,objectId)) {
      throw new Error("LEGACY_OBJECT_MIGRATED_USE_ITEM_PRIMITIVE");
    }
    const placeId = input.placeId.trim();
    if (!objectId || objectId === "obj:") throw new Error("objectId is required");
    if (!input.name || !input.name.trim()) throw new Error("object name is required");
    const place = this.getPlace(placeId);
    if (!place || place.isPrivate) {
      throw new Error(`Unknown or private place: ${placeId}`);
    }
    this.db
      .prepare(
        `INSERT INTO world_objects (object_id, place_id, name, description, state_text, interaction_count)
         VALUES (?, ?, ?, ?, ?, 0)
         ON CONFLICT(object_id) DO UPDATE SET
           place_id = excluded.place_id,
           name = excluded.name,
           description = excluded.description,
           state_text = excluded.state_text`,
      )
      .run(
        objectId,
        placeId,
        input.name.trim().slice(0, 60),
        input.description.trim().slice(0, 220),
        (input.stateText || "安静摆放着，等待互动").trim().slice(0, 120),
      );
    return this.getObjectRaw(objectId)!;
  }

  upsertCustomAction(input: {
    actionId: string;
    title: string;
    posture?: ActorPosture;
    allowedLocations?: string[];
    animId?: string;
  }): CustomWorldAction {
    const rawId = input.actionId.trim();
    if (!rawId || rawId === "action:") throw new Error("actionId is required");
    if (!input.title || !input.title.trim()) throw new Error("action title is required");
    const actionId = rawId.startsWith("action:") ? rawId : `action:${rawId}`;
    const posture: ActorPosture = input.posture || "idle";
    const allowed = input.allowedLocations && input.allowedLocations.length ? input.allowedLocations : null;
    const animId = (input.animId || actionId.replace(/^action:/, "")).trim();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO custom_world_actions (action_id, title, posture, allowed_locations_json, anim_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(action_id) DO UPDATE SET
           title = excluded.title,
           posture = excluded.posture,
           allowed_locations_json = excluded.allowed_locations_json,
           anim_id = excluded.anim_id`,
      )
      .run(
        actionId,
        input.title.trim().slice(0, 80),
        posture,
        allowed ? JSON.stringify(allowed) : null,
        animId,
        now,
      );
    return this.listCustomActions().find((a) => a.actionId === actionId)!;
  }

  listObjects(placeId?: string, options?: { includePrivate?: boolean; personaId?: string }): WorldObject[] {
    const includePrivate = options?.includePrivate ?? false;
    const personaId = options?.personaId;

    const unmigratedRows = (
      placeId
        ? this.db
            .prepare(
              `SELECT o.* FROM world_objects o
               JOIN world_places p ON p.place_id = o.place_id
               WHERE o.migrated_item_id IS NULL
                 AND o.place_id = ?
                 AND (? = 1 OR p.is_private = 0)
                 AND (? IS NULL OR p.scope != 'residence' OR p.owner_persona_id IS NULL OR p.owner_persona_id = ?)
               ORDER BY o.object_id`,
            )
            .all(placeId, includePrivate ? 1 : 0, personaId ?? null, personaId ?? null)
        : this.db
            .prepare(
              `SELECT o.* FROM world_objects o
               JOIN world_places p ON p.place_id = o.place_id
               WHERE o.migrated_item_id IS NULL
                 AND (? = 1 OR p.is_private = 0)
                 AND (? IS NULL OR p.scope != 'residence' OR p.owner_persona_id IS NULL OR p.owner_persona_id = ?)
               ORDER BY o.object_id`,
            )
            .all(includePrivate ? 1 : 0, personaId ?? null, personaId ?? null)
    ) as Array<Record<string, unknown>>;

    const migratedRows = this.db
      .prepare(
        `SELECT o.*, wi.state_text AS item_state_text, wi.owner_persona_id AS item_owner_persona_id,
                wi.lifecycle AS item_lifecycle, ip.placement_type AS ip_placement_type,
                ip.place_id AS ip_place_id, ip.container_id AS ip_container_id,
                p.is_private AS ip_place_private, p.scope AS ip_place_scope, p.owner_persona_id AS ip_place_owner,
                c.access_policy AS c_access_policy, c.owner_persona_id AS c_owner_persona_id, c.is_open AS c_is_open
         FROM world_objects o
         JOIN world_items wi ON wi.item_id = o.migrated_item_id AND wi.world_id = 'default_world'
         JOIN item_placements ip ON ip.item_id = wi.item_id AND ip.world_id = wi.world_id
         LEFT JOIN world_places p ON p.place_id = ip.place_id
         LEFT JOIN world_containers c ON c.container_id = ip.container_id
         WHERE o.migrated_item_id IS NOT NULL
           AND wi.lifecycle = 'active'
         ORDER BY o.object_id`,
      )
      .all() as Array<Record<string, unknown>>;

    const projected: WorldObject[] = [];
    for (const r of migratedRows) {
      const placementType = String(r.ip_placement_type || "");
      if (placementType !== "place_surface") {
        continue;
      }
      const actualPlaceId = r.ip_place_id ? String(r.ip_place_id) : "";
      if (!actualPlaceId) continue;
      if (placeId && actualPlaceId !== placeId) continue;
      const isPriv = Number(r.ip_place_private ?? 0) === 1;
      if (!includePrivate && isPriv) continue;
      const scope = String(r.ip_place_scope || "town_public");
      const placeOwner = r.ip_place_owner ? String(r.ip_place_owner) : null;
      if (personaId !== undefined && scope === "residence" && placeOwner && placeOwner !== personaId) {
        continue;
      }
      const itemOwner = r.item_owner_persona_id ? String(r.item_owner_persona_id) : null;
      if (personaId !== undefined && itemOwner && itemOwner !== personaId) {
        continue;
      }
      if (
        personaId !== undefined &&
        r.c_access_policy === "owner_only" &&
        r.c_owner_persona_id &&
        String(r.c_owner_persona_id) !== personaId
      ) {
        continue;
      }
      if (r.ip_container_id && Number(r.c_is_open) !== 1) continue;
      if (r.c_access_policy === "owner_only" && (!personaId || r.c_owner_persona_id !== personaId)) continue;
      if (itemOwner && itemOwner !== personaId) continue;
      const base = this.mapObject(r);
      projected.push({
        ...base,
        placeId: actualPlaceId,
        stateText: r.item_state_text ? String(r.item_state_text) : base.stateText,
        projectionOnly: true,
      });
    }

    return [...unmigratedRows.map((r) => this.mapObject(r)), ...projected].sort((a, b) =>
      a.objectId.localeCompare(b.objectId),
    );
  }

  // ---------------------------------------------------------------------------
  // S5-B / S5-C Physical Items, Containers, Observations, Reservations & Migration
  // ---------------------------------------------------------------------------

  /** Trusted development entry points only. Neither boot nor submitIntent invokes these. */
  installHousehold(input: InstallHouseholdInput): InstallPlaceItemsResult {
    return this.runInTx(() => this.installPlaceItems(household(this.db, input, this.resolveSleepLocationId(input.personaId))));
  }

  installAbundanceBatch1(input: InstallAbundanceBatch1Input): InstallAbundanceBatch1Result {
    return this.runInTx(() => {
      const result = installAbundanceBatch1InTx(this.db, this, input);
      if (result.applied) {
        const actor = this.db.prepare("SELECT fact_token FROM actor_presence WHERE persona_id = ?").get(input.personaId);
        this.queueInvalidation(input.personaId, String(actor?.fact_token ?? ""), "abundance_batch1_installed");
      }
      return result;
    });
  }

  installAbundanceBatch2(input: InstallAbundanceBatch2Input): InstallAbundanceBatch2Result {
    return this.runInTx(() => {
      const result = installAbundanceBatch2InTx(this.db, this, input);
      if (result.applied) {
        const actor = this.db.prepare("SELECT fact_token FROM actor_presence WHERE persona_id = ?").get(input.personaId);
        this.queueInvalidation(input.personaId, String(actor?.fact_token ?? ""), "abundance_batch2_installed");
      }
      return result;
    });
  }

  provisionFormalLivingWorld(input: ProvisionFormalLivingWorldInput): ProvisionFormalLivingWorldResult {
    return this.runInTx(() => {
      const result = provisionFormalLivingWorldInTx(this.db, this, input);
      if (result.applied) {
        for (const p of result.personas) {
          const actor = this.db.prepare("SELECT fact_token FROM actor_presence WHERE persona_id = ?").get(p.personaId) as { fact_token?: string } | undefined;
          this.queueInvalidation(p.personaId, String(actor?.fact_token ?? ""), "formal_living_world_provisioned");
        }
      }
      return result;
    });
  }

  installPlaceItems(input: InstallPlaceItemsInput): InstallPlaceItemsResult {
    return this.runInTx(() => {
      const result = installPlaceItems(this.db, this, input);
      if (result.applied) {
        const actor = this.db.prepare("SELECT fact_token FROM actor_presence WHERE persona_id = ?").get(input.personaId);
        this.queueInvalidation(input.personaId, String(actor?.fact_token ?? ""), "items_installed");
      }
      return result;
    });
  }

  private mapContainerRow(r: Record<string, unknown>): WorldContainerRecord {
    let acceptedTypes: string[] = ["*"];
    try {
      const parsed = JSON.parse(String(r.accepted_types_json || '["*"]'));
      if (Array.isArray(parsed)) acceptedTypes = parsed.map(String);
    } catch {
      acceptedTypes = ["*"];
    }
    return {
      containerId: String(r.container_id),
      worldId: String(r.world_id || "default_world"),
      placeId: String(r.place_id),
      anchorObjectId: r.anchor_object_id ? String(r.anchor_object_id) : null,
      containerKind: String(r.container_kind) as ContainerKind,
      label: String(r.label),
      accessPolicy: String(r.access_policy || "public") as ContainerAccessPolicy,
      ownerPersonaId: r.owner_persona_id ? String(r.owner_persona_id) : null,
      capacity: Number(r.capacity ?? 8),
      acceptedTypes,
      isOpen: Number(r.is_open ?? 1) === 1,
      parentContainerId: r.parent_container_id ? String(r.parent_container_id) : null,
      revision: Number(r.revision ?? 1),
    };
  }

  private mapItemProjectionRow(r: Record<string, unknown>): WorldItemProjection {
    let allowedUses: string[] = [];
    try {
      const parsed = JSON.parse(String(r.allowed_uses_json || "[]"));
      if (Array.isArray(parsed)) allowedUses = parsed.map(String);
    } catch {
      allowedUses = [];
    }
    let meta: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(String(r.meta_json || "{}"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        meta = parsed as Record<string, unknown>;
      }
    } catch {
      meta = {};
    }
    return {
      itemId: String(r.item_id),
      worldId: String(r.world_id || "default_world"),
      definitionRef: String(r.definition_ref),
      name: String(r.display_name || r.definition_ref || r.item_id),
      category: String(r.category || "misc"),
      allowedUses,
      ownerPersonaId: r.owner_persona_id ? String(r.owner_persona_id) : null,
      quantity: Number(r.quantity ?? 1),
      lifecycle: String(r.lifecycle || "active") as ItemLifecycle,
      legacyObjectId: r.legacy_object_id ? String(r.legacy_object_id) : null,
      revision: Number(r.revision ?? 1),
      placementType: String(r.placement_type) as ItemPlacementType,
      holderPersonaId: r.holder_persona_id ? String(r.holder_persona_id) : null,
      placeId: r.place_id ? String(r.place_id) : null,
      containerId: r.container_id ? String(r.container_id) : null,
      slotId: r.slot_id ? String(r.slot_id) : null,
      placementRevision: Number(r.placement_revision ?? 1),
      stateText: String(r.state_text || ""),
      meta,
      updatedAt: Math.max(Number(r.ip_updated_at ?? 0), Number(r.updated_at ?? 0)),
    };
  }

  private isPlaceAuthorizedForActor(place: WorldPlace | null, personaId: string): boolean {
    if (!place) return false;
    if (place.isPrivate || place.placeId === "private-storage") {
      return Boolean(place.ownerPersonaId && place.ownerPersonaId === personaId);
    }
    if (place.scope === "residence" && place.ownerPersonaId && place.ownerPersonaId !== personaId) {
      return false;
    }
    if (place.placeId.startsWith("residence-")) {
      if (place.ownerPersonaId && place.ownerPersonaId !== personaId) return false;
      if (!place.ownerPersonaId && place.placeId !== `residence-${personaId}`) return false;
    }
    return true;
  }

  private isContainerAuthorizedForActor(
    container: WorldContainerRecord,
    personaId: string,
  ): boolean {
    if (!this.isPlaceAuthorizedForActor(this.getPlace(container.placeId), personaId)) return false;
    const visited = new Set<string>();
    let current: WorldContainerRecord | null = container;
    while (current) {
      if (visited.size >= 32 || visited.has(current.containerId) || current.placeId !== container.placeId) return false;
      visited.add(current.containerId);
      if (current.accessPolicy === "owner_only" && current.ownerPersonaId !== personaId) return false;
      if (!["public", "shared_residence", "owner_only"].includes(current.accessPolicy)) return false;
      if (!current.parentContainerId) return true;
      current = this.getContainer(current.parentContainerId, container.worldId);
      if (!current?.isOpen) return false;
    }
    return false;
  }

  private detectContainerCycle(
    containerId: string,
    candidateParentId: string | null,
    worldId = "default_world",
  ): boolean {
    if (!candidateParentId) return false;
    if (candidateParentId === containerId) return true;
    const visited = new Set<string>([containerId]);
    let cur: string | null = candidateParentId;
    for (let depth = 0; depth < 32 && cur; depth++) {
      if (visited.has(cur)) return true;
      visited.add(cur);
      const row = this.db
        .prepare("SELECT parent_container_id FROM world_containers WHERE container_id = ? AND world_id = ?")
        .get(cur, worldId) as Record<string, unknown> | undefined;
      cur = row?.parent_container_id ? String(row.parent_container_id) : null;
    }
    return Boolean(cur);
  }

  upsertItemDefinition(input: {
    typeId: string;
    displayName: string;
    category: string;
    unit?: string;
    stackPolicy?: string;
    allowedUses?: string[];
    defaultMeta?: Record<string, unknown>;
  }): ItemDefinitionRecord {
    const typeId = input.typeId.trim();
    if (!typeId) throw new Error("typeId is required");
    const allowedUses = input.allowedUses ?? ["observe", "take", "place"];
    const defaultMeta = input.defaultMeta ?? {};
    this.db
      .prepare(
        `INSERT INTO item_definitions (
           type_id, revision, display_name, category, unit, stack_policy, allowed_uses_json, default_meta_json
         ) VALUES (?, 1, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(type_id) DO UPDATE SET
           display_name = excluded.display_name,
           category = excluded.category,
           unit = excluded.unit,
           stack_policy = excluded.stack_policy,
           allowed_uses_json = excluded.allowed_uses_json,
           default_meta_json = excluded.default_meta_json`,
      )
      .run(
        typeId,
        input.displayName.trim(),
        input.category.trim(),
        (input.unit || "unit").trim(),
        (input.stackPolicy || "singleton").trim(),
        JSON.stringify(allowedUses),
        JSON.stringify(defaultMeta),
      );
    const row = this.db
      .prepare("SELECT * FROM item_definitions WHERE type_id = ?")
      .get(typeId) as Record<string, unknown>;
    return {
      typeId: String(row.type_id),
      revision: Number(row.revision),
      displayName: String(row.display_name),
      category: String(row.category),
      unit: String(row.unit),
      stackPolicy: String(row.stack_policy),
      allowedUses: JSON.parse(String(row.allowed_uses_json || "[]")) as string[],
      defaultMeta: JSON.parse(String(row.default_meta_json || "{}")) as Record<string, unknown>,
    };
  }

  upsertContainer(input: {
    containerId: string;
    worldId?: string;
    placeId: string;
    anchorObjectId?: string | null;
    containerKind: ContainerKind;
    label: string;
    accessPolicy?: ContainerAccessPolicy;
    ownerPersonaId?: string | null;
    capacity?: number;
    acceptedTypes?: string[];
    isOpen?: boolean;
    parentContainerId?: string | null;
  }): WorldContainerRecord {
    const containerId = input.containerId.trim();
    const worldId = input.worldId?.trim() || "default_world";
    const placeId = input.placeId.trim();
    if (!containerId) throw new Error("containerId is required");
    const place = this.getPlace(placeId);
    if (!place) throw new Error(`Unknown place: ${placeId}`);
    const capacity = input.capacity ?? 8;
    if (!Number.isSafeInteger(capacity) || capacity < 0) throw new Error("INVALID_CAPACITY");
    const existing = this.getContainer(containerId, worldId);
    if (!existing && this.db.prepare("SELECT 1 FROM world_containers WHERE container_id=?").get(containerId)) {
      throw new Error("CONTAINER_WORLD_CONFLICT");
    }
    if (existing) {
      const used = occupancy(this.db, containerId, worldId);
      if (used > capacity) throw new Error("CONTAINER_FULL");
      if (used && (existing.placeId !== placeId || existing.containerKind !== input.containerKind)) {
        throw new Error("OCCUPIED_CONTAINER");
      }
    }
    const parentId = input.parentContainerId?.trim() || null;
    if (parentId && this.getContainer(parentId, worldId)?.placeId !== placeId) throw new Error("INVALID_PARENT_CONTAINER");
    if (this.detectContainerCycle(containerId, parentId, worldId)) {
      throw new Error("CONTAINER_CYCLE_FORBIDDEN");
    }
    this.db
      .prepare(
        `INSERT INTO world_containers (
           container_id, world_id, place_id, anchor_object_id, container_kind,
           label, access_policy, owner_persona_id, capacity, accepted_types_json,
           is_open, parent_container_id, revision
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(container_id) DO UPDATE SET
           place_id = excluded.place_id,
           anchor_object_id = excluded.anchor_object_id,
           container_kind = excluded.container_kind,
           label = excluded.label,
           access_policy = excluded.access_policy,
           owner_persona_id = excluded.owner_persona_id,
           capacity = excluded.capacity,
           accepted_types_json = excluded.accepted_types_json,
           is_open = excluded.is_open,
           parent_container_id = excluded.parent_container_id,
           revision = world_containers.revision + 1`,
      )
      .run(
        containerId,
        worldId,
        placeId,
        input.anchorObjectId ?? null,
        input.containerKind,
        input.label.trim(),
        input.accessPolicy ?? "public",
        input.ownerPersonaId ?? null,
        capacity,
        JSON.stringify(input.acceptedTypes ?? ["*"]),
        input.isOpen === false ? 0 : 1,
        parentId,
      );
    const row = this.db
      .prepare("SELECT * FROM world_containers WHERE container_id = ?")
      .get(containerId) as Record<string, unknown>;
    return this.mapContainerRow(row);
  }

  upsertWorldItem(input: {
    itemId: string;
    worldId?: string;
    definitionRef: string;
    ownerPersonaId?: string | null;
    quantity?: number;
    placementType: ItemPlacementType;
    holderPersonaId?: string | null;
    placeId?: string | null;
    containerId?: string | null;
    slotId?: string | null;
    stateText?: string;
    meta?: Record<string, unknown>;
    originEventId?: string | null;
  }): WorldItemProjection {
    const worldId = input.worldId?.trim() || "default_world";
    const itemId = input.itemId.trim();
    const quantity = input.quantity ?? 1;
    if (!itemId) throw new Error("itemId is required");
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error("INVALID_QUANTITY");
    }
    return this.runInTx(() => {
      const now = Date.now();
      const existing = this.getItemProjection(itemId, worldId);
      if (existing?.legacyObjectId || this.db.prepare("SELECT 1 FROM item_ledger WHERE item_id=? AND primitive='install'").get(itemId)) {
        throw new Error("MANAGED_ITEM_REQUIRES_INTENT");
      }
      if (!existing && this.db.prepare("SELECT 1 FROM world_items WHERE item_id=?").get(itemId)) throw new Error("ITEM_CONFLICT");
      const def = this.db.prepare("SELECT category, allowed_uses_json FROM item_definitions WHERE type_id=?").get(input.definitionRef.trim());
      if (!def) throw new Error("UNKNOWN_DEFINITION");
      const slotId = input.containerId ?? input.slotId ?? null;
      if (input.containerId && input.slotId && input.containerId !== input.slotId) throw new Error("TARGET_REF_MISMATCH");
      if (input.placementType === "actor_held") {
        if (!input.holderPersonaId?.trim() || input.placeId || slotId || (input.ownerPersonaId && input.ownerPersonaId !== input.holderPersonaId)) {
          throw new Error("INVALID_PLACEMENT");
        }
        if (!JSON.parse(String(def.allowed_uses_json)).includes("take")) throw new Error("ITEM_FIXED");
        if (existing?.holderPersonaId !== input.holderPersonaId && this.listAuthorizedItems(input.holderPersonaId, {placementType: "actor_held", worldId}).length >= 3) {
          throw new Error("CARRY_CAPACITY_EXCEEDED");
        }
      } else {
        if (input.holderPersonaId || !input.placeId || !this.getPlace(input.placeId) ||
            !(input.placementType === "place_surface" || input.placementType === "container_object")) throw new Error("INVALID_PLACEMENT");
        if (!slotId && input.placementType !== "place_surface") throw new Error("INVALID_PLACEMENT");
        if (slotId) {
          const slot = this.getContainer(slotId, worldId);
          if (!slot || slot.placeId !== input.placeId || slot.containerKind !== input.placementType ||
              slot.anchorObjectId === itemId || slot.containerId === itemId) throw new Error("INVALID_PLACEMENT");
          if (input.ownerPersonaId && !this.isContainerAuthorizedForActor(slot, input.ownerPersonaId)) throw new Error("FORBIDDEN_CONTAINER_ACCESS");
          if (!slot.isOpen) throw new Error("CONTAINER_CLOSED");
          if (!acceptsType(slot, String(def.category), input.definitionRef)) throw new Error("INVALID_CONTAINER_TYPE");
          if (existing?.containerId !== slotId && occupancy(this.db, slotId, worldId) >= slot.capacity) throw new Error("CONTAINER_FULL");
        }
      }
      this.db
        .prepare(
          `INSERT INTO world_items (
             item_id, world_id, definition_ref, owner_persona_id, quantity,
             lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'active', ?, NULL, 1, ?, ?, ?, ?)
           ON CONFLICT(item_id) DO UPDATE SET
             definition_ref = excluded.definition_ref,
             owner_persona_id = excluded.owner_persona_id,
             quantity = excluded.quantity,
             state_text = excluded.state_text,
             meta_json = excluded.meta_json,
             revision = world_items.revision + 1,
             updated_at = excluded.updated_at`,
        )
        .run(
          itemId,
          worldId,
          input.definitionRef.trim(),
          input.ownerPersonaId ?? null,
          quantity,
          input.originEventId ?? "evt:seed",
          input.stateText ?? "",
          JSON.stringify(input.meta ?? {}),
          now,
          now,
        );
      this.db
        .prepare(
          `INSERT INTO item_placements (
             world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(world_id, item_id) DO UPDATE SET
             placement_type = excluded.placement_type,
             holder_persona_id = excluded.holder_persona_id,
             place_id = excluded.place_id,
             container_id = excluded.container_id,
             slot_id = excluded.slot_id,
             revision = item_placements.revision + 1,
             updated_at = excluded.updated_at`,
        )
        .run(
          worldId,
          itemId,
          input.placementType,
          input.holderPersonaId ?? null,
          input.placeId ?? null,
          slotId,
          slotId,
          now,
        );
      for (const id of new Set([existing?.containerId, slotId])) {
        if (id) this.db.prepare("UPDATE world_containers SET revision=revision+1 WHERE world_id=? AND container_id=?").run(worldId, id);
      }
      return this.getItemProjection(itemId, worldId)!;
    });
  }

  getItemProjection(itemId: string, worldId = "default_world"): WorldItemProjection | null {
    const row = this.db
      .prepare(
        `SELECT wi.*, idf.display_name, idf.category, idf.allowed_uses_json,
                ip.placement_type, ip.holder_persona_id, ip.place_id, ip.container_id, ip.slot_id,
                ip.revision AS placement_revision, ip.updated_at AS ip_updated_at
         FROM world_items wi
         JOIN item_placements ip ON ip.world_id = wi.world_id AND ip.item_id = wi.item_id
         LEFT JOIN item_definitions idf ON idf.type_id = wi.definition_ref
         WHERE wi.world_id = ? AND wi.item_id = ?`,
      )
      .get(worldId, itemId) as Record<string, unknown> | undefined;
    return row ? this.mapItemProjectionRow(row) : null;
  }

  getContainer(containerId: string, worldId = "default_world"): WorldContainerRecord | null {
    const row = this.db
      .prepare("SELECT * FROM world_containers WHERE world_id = ? AND container_id = ?")
      .get(worldId, containerId) as Record<string, unknown> | undefined;
    return row ? this.mapContainerRow(row) : null;
  }

  listAuthorizedContainers(
    personaId: string,
    options?: { placeId?: string; limit?: number; offset?: number; worldId?: string },
  ): WorldContainerRecord[] {
    const worldId = options?.worldId?.trim() || "default_world";
    const placeId = options?.placeId?.trim();
    if (placeId) {
      const place = this.getPlace(placeId);
      if (!this.isPlaceAuthorizedForActor(place, personaId)) {
        return [];
      }
    }
    const rows = (
      placeId
        ? this.db
            .prepare(
              `SELECT c.* FROM world_containers c
               JOIN world_places p ON p.place_id = c.place_id
               WHERE c.world_id = ?
                 AND c.place_id = ?
                 AND ((p.is_private = 0 AND (p.scope != 'residence' OR p.owner_persona_id IS NULL OR p.owner_persona_id = ?))
                      OR p.owner_persona_id = ?)
                 AND (c.access_policy != 'owner_only' OR c.owner_persona_id = ?)
               ORDER BY c.container_id`,
            )
            .all(worldId, placeId, personaId, personaId, personaId)
        : this.db
            .prepare(
              `SELECT c.* FROM world_containers c
               JOIN world_places p ON p.place_id = c.place_id
               WHERE c.world_id = ?
                 AND ((p.is_private = 0 AND (p.scope != 'residence' OR p.owner_persona_id IS NULL OR p.owner_persona_id = ?))
                      OR p.owner_persona_id = ?)
                 AND (c.access_policy != 'owner_only' OR c.owner_persona_id = ?)
               ORDER BY c.container_id`,
            )
            .all(worldId, personaId, personaId, personaId)
    ) as Array<Record<string, unknown>>;

    const mapped = rows.map((r) => this.mapContainerRow(r)).filter(c => this.isContainerAuthorizedForActor(c, personaId));
    const offset = Math.max(0, Math.floor(options?.offset ?? 0));
    const limit =
      options?.limit !== undefined ? Math.max(0, Math.floor(options.limit)) : mapped.length;
    return mapped.slice(offset, offset + limit);
  }

  listAuthorizedItems(
    personaId: string,
    options?: {
      placeId?: string;
      placementType?: ItemPlacementType;
      includeUnobservedContainers?: boolean;
      limit?: number;
      offset?: number;
      worldId?: string;
    },
  ): WorldItemProjection[] {
    const worldId = options?.worldId?.trim() || "default_world";
    const placeId = options?.placeId?.trim();
    if (placeId) {
      const place = this.getPlace(placeId);
      if (!this.isPlaceAuthorizedForActor(place, personaId)) {
        return [];
      }
    }

    const rows = this.db
      .prepare(
        `SELECT wi.*, idf.display_name, idf.category, idf.allowed_uses_json,
                ip.placement_type, ip.holder_persona_id, ip.place_id, ip.container_id, ip.slot_id,
                ip.revision AS placement_revision, ip.updated_at AS ip_updated_at,
                p.is_private AS p_is_private, p.scope AS p_scope, p.owner_persona_id AS p_owner_persona_id,
                c.container_kind AS c_kind, c.access_policy AS c_access_policy,
                c.owner_persona_id AS c_owner_persona_id, c.is_open AS c_is_open, c.revision AS c_revision
         FROM world_items wi
         JOIN item_placements ip ON ip.world_id = wi.world_id AND ip.item_id = wi.item_id
         LEFT JOIN item_definitions idf ON idf.type_id = wi.definition_ref
         LEFT JOIN world_places p ON p.place_id = ip.place_id
         LEFT JOIN world_containers c ON c.container_id = ip.container_id AND c.world_id = wi.world_id
         WHERE wi.world_id = ?
           AND wi.lifecycle = 'active'
           AND (
             (ip.placement_type IN ('actor_held', 'actor_worn') AND ip.holder_persona_id = ?)
             OR (
               ip.placement_type IN ('place_surface', 'container_object')
               AND p.place_id IS NOT NULL
               AND ((p.is_private = 0 AND (p.scope != 'residence' OR p.owner_persona_id IS NULL OR p.owner_persona_id = ?))
                    OR p.owner_persona_id = ?)
               AND (c.container_id IS NULL OR c.access_policy != 'owner_only' OR c.owner_persona_id = ?)
               AND (wi.owner_persona_id IS NULL OR wi.owner_persona_id = ?)
             )
           )
         ORDER BY wi.item_id`,
      )
      .all(worldId, personaId, personaId, personaId, personaId, personaId) as Array<
      Record<string, unknown>
    >;

    const includeUnobserved = options?.includeUnobservedContainers ?? false;
    const filtered: WorldItemProjection[] = [];
    for (const r of rows) {
      const pType = String(r.placement_type) as ItemPlacementType;
      if (options?.placementType && pType !== options.placementType) continue;
      if (placeId) {
        if (pType === "actor_held" || pType === "actor_worn") continue;
        if (String(r.place_id || "") !== placeId) continue;
      }
      if (r.owner_persona_id && r.owner_persona_id !== personaId) continue;
      if (r.container_id) {
        const slot = this.getContainer(String(r.container_id), worldId);
        if (!slot?.isOpen || slot.placeId !== r.place_id || slot.containerKind !== pType ||
            !this.isContainerAuthorizedForActor(slot, personaId)) continue;
      }
      if (pType === "container_object" && !includeUnobserved) {
        const containerId = r.container_id ? String(r.container_id) : "";
        const isOpen = Number(r.c_is_open ?? 0) === 1;
        const cRev = Number(r.c_revision ?? 1);
        if (!isOpen || !containerId) continue;
        const obs = this.getItemObservation(personaId, containerId);
        if (obs.status !== "observed" || obs.observedRevision !== cRev) {
          continue;
        }
      }
      const item = this.mapItemProjectionRow(r);
      // Shared book metadata belongs to the physical item, not to the next reader.
      if (item.allowedUses.includes("use:read") && item.meta.lastReadBy !== personaId) {
        for (const key of ["readCount", "lastReadAt", "lastReadBy", "lastReadLocationId"]) delete item.meta[key];
      }
      filtered.push(item);
    }

    const offset = Math.max(0, Math.floor(options?.offset ?? 0));
    const limit =
      options?.limit !== undefined ? Math.max(0, Math.floor(options.limit)) : filtered.length;
    return filtered.slice(offset, offset + limit);
  }

  getItemObservation(personaId: string, targetRef: string): ItemObservationRecord {
    if (targetRef === "private-storage" || targetRef.startsWith("slot:private-storage")) {
      return {
        personaId,
        targetRef,
        observedRevision: 0,
        status: "unknown",
        snapshot: {},
        evidenceId: null,
        observedAt: 0,
      };
    }
    const container = this.getContainer(targetRef);
    if (container && !this.isContainerAuthorizedForActor(container, personaId)) {
      return {
        personaId,
        targetRef,
        observedRevision: 0,
        status: "unknown",
        snapshot: {},
        evidenceId: null,
        observedAt: 0,
      };
    }
    const row = this.db
      .prepare("SELECT * FROM item_observations WHERE persona_id = ? AND target_ref = ?")
      .get(personaId, targetRef) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        personaId,
        targetRef,
        observedRevision: 0,
        status: "unknown",
        snapshot: {},
        evidenceId: null,
        observedAt: 0,
      };
    }
    let snapshot: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(String(row.snapshot_json || "{}"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        snapshot = parsed as Record<string, unknown>;
      }
    } catch {
      snapshot = {};
    }
    const sourceId = typeof snapshot.containerId === "string" ? snapshot.containerId : null;
    const source = sourceId ? this.getContainer(sourceId) : null;
    const observedItem = snapshot.kind === "item" ? this.getItemProjection(targetRef) : null;
    if ((sourceId && (!source || !this.isContainerAuthorizedForActor(source, personaId))) ||
        (observedItem?.ownerPersonaId && observedItem.ownerPersonaId !== personaId) ||
        (typeof snapshot.placeId === "string" && !this.isPlaceAuthorizedForActor(this.getPlace(snapshot.placeId), personaId))) {
      return { personaId, targetRef, observedRevision: 0, status: "unknown", snapshot: {}, evidenceId: null, observedAt: 0 };
    }
    const currentRevision = container?.revision ?? observedItem?.revision;
    // Old container snapshots are not an alternative authority for moved or revoked children.
    const childrenChanged = Array.isArray(snapshot.items) && snapshot.items.some(child => {
      if (typeof child?.itemId !== "string") return true;
      const current = this.getItemProjection(child.itemId);
      return !current || current.lifecycle !== "active" || current.revision !== child.revision ||
        (current.ownerPersonaId && current.ownerPersonaId !== personaId) ||
        (snapshot.kind === "container" && current.containerId !== targetRef) ||
        (snapshot.kind === "place" && current.placeId !== targetRef) ||
        !this.canRecallAt(personaId, current.placeId ?? "", current.containerId);
    });
    const stale = row.status === "stale" || childrenChanged || (container && !container.isOpen) ||
      (source && !source.isOpen) || (currentRevision !== undefined && currentRevision !== Number(row.observed_revision));
    return {
      personaId: String(row.persona_id),
      targetRef: String(row.target_ref),
      observedRevision: Number(row.observed_revision ?? 0),
      status: stale ? "stale" : String(row.status || "unknown") as ItemObservationStatus,
      snapshot: stale ? {} : snapshot,
      evidenceId: row.evidence_id ? String(row.evidence_id) : null,
      observedAt: Number(row.observed_at ?? 0),
    };
  }

  listItemObservations(personaId: string): ItemObservationRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM item_observations WHERE persona_id = ? ORDER BY observed_at DESC")
      .all(personaId) as Array<Record<string, unknown>>;
    const out: ItemObservationRecord[] = [];
    for (const r of rows) {
      const targetRef = String(r.target_ref);
      const container = this.getContainer(targetRef);
      if (container && !this.isContainerAuthorizedForActor(container, personaId)) {
        continue;
      }
      const place = this.getPlace(targetRef);
      if (place && !this.isPlaceAuthorizedForActor(place, personaId)) {
        continue;
      }
      const observation = this.getItemObservation(personaId, targetRef);
      if (observation.status !== "unknown") out.push(observation);
    }
    return out;
  }

  listItemLedger(itemId?: string, worldId = "default_world"): ItemLedgerEntry[] {
    const rows = (
      itemId
        ? this.db
            .prepare(
              "SELECT * FROM item_ledger WHERE world_id = ? AND item_id = ? ORDER BY created_at DESC, rowid DESC",
            )
            .all(worldId, itemId)
        : this.db
            .prepare("SELECT * FROM item_ledger WHERE world_id = ? ORDER BY created_at DESC, rowid DESC")
            .all(worldId)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ledgerId: String(r.ledger_id),
      effectKey: String(r.effect_key),
      worldId: String(r.world_id),
      itemId: String(r.item_id),
      actorId: String(r.actor_id),
      primitive: String(r.primitive),
      fromRef: String(r.from_ref),
      toRef: String(r.to_ref),
      quantityDelta: Number(r.quantity_delta ?? 0),
      reason: String(r.reason),
      eventId: String(r.event_id),
      preRevision: Number(r.pre_revision ?? 0),
      postRevision: Number(r.post_revision ?? 0),
      createdAt: Number(r.created_at ?? 0),
    }));
  }

  listItemReservations(itemId?: string, worldId = "default_world"): ItemReservationRecord[] {
    const rows = (
      itemId
        ? this.db
            .prepare("SELECT * FROM item_reservations WHERE world_id = ? AND item_id = ? ORDER BY expires_at DESC")
            .all(worldId, itemId)
        : this.db
            .prepare("SELECT * FROM item_reservations WHERE world_id = ? ORDER BY expires_at DESC")
            .all(worldId)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      reservationId: String(r.reservation_id),
      worldId: String(r.world_id),
      itemId: String(r.item_id),
      holderActivityId: String(r.holder_activity_id),
      personaId: String(r.persona_id),
      quantity: Number(r.quantity ?? 1),
      expiresAt: Number(r.expires_at),
      fenceToken: String(r.fence_token),
      status: String(r.status) as ItemReservationStatus,
    }));
  }

  migrateLegacyShortStoryBook(options?: {
    dryRun?: boolean;
    worldId?: string;
  }): MigrateShortStoryBookResult {
    // Take the writer lock before scanning legacy rows so a competing apply can only replay.
    if (options?.dryRun === false) return this.runInTx(() => this.migrateBookInSnapshot(false, options.worldId));
    return this.migrateBookInSnapshot(true, options?.worldId);
  }

  private migrateBookInSnapshot(dryRun: boolean, requestedWorld?: string): MigrateShortStoryBookResult {
    const worldId = requestedWorld?.trim() || "default_world";
    if (worldId !== "default_world") throw new Error("UNSUPPORTED_MIGRATION_WORLD");
    const legacyObjectId = "obj:short-story-book";
    const targetItemId = "item:short-story-book";
    const definitionRef = "def:short-story-book";
    const effectKey = `migrate:s5:v1:${worldId}:${legacyObjectId}`;

    const mapMappingRow = (r: Record<string, unknown>): ItemLegacyMappingRecord => ({
      worldId: String(r.world_id),
      legacyObjectId: String(r.legacy_object_id),
      itemId: r.item_id ? String(r.item_id) : null,
      status: String(r.status) as LegacyMappingStatus,
      metadata: JSON.parse(String(r.metadata_json || "{}")) as Record<string, unknown>,
      migratedAt: Number(r.migrated_at),
    });

    const otherObjectsRow = this.db
      .prepare("SELECT COUNT(*) as cnt FROM world_objects WHERE object_id != ?")
      .get(legacyObjectId) as Record<string, unknown>;
    const otherWorldObjectsUntouchedCount = Number(otherObjectsRow?.cnt ?? 0);

    const existingMappingRow = this.db
      .prepare(
        "SELECT * FROM item_legacy_mappings WHERE world_id = ? AND legacy_object_id = ?",
      )
      .get(worldId, legacyObjectId) as Record<string, unknown> | undefined;

    if (existingMappingRow) {
      const mapping = mapMappingRow(existingMappingRow);
      if (mapping.status === "migrated") {
        const item = this.getItemProjection(targetItemId, worldId);
        return {
          dryRun,
          worldId,
          status: "already_migrated",
          reasonCode: "ALREADY_MIGRATED",
          applied: false,
          quarantined: false,
          idempotentReplay: true,
          writesExecuted: 0,
          effectKey,
          diff: {
            legacyObjectId,
            targetItemId,
            sourcePlaceId: item?.placeId ?? null,
            targetSlotId: item?.slotId ?? null,
            resolvedOwnerPersonaId: item?.ownerPersonaId ?? null,
            preservedStateText: item?.stateText ?? null,
            preservedInteractionCount: Number(item?.meta?.interactionCount ?? 0),
            otherWorldObjectsUntouchedCount,
          },
          mapping,
          item,
        };
      }
      return {
        dryRun,
        worldId,
        status: "already_quarantined",
        reasonCode: String(mapping.metadata.reasonCode || "ALREADY_QUARANTINED"),
        applied: false,
        quarantined: true,
        idempotentReplay: true,
        writesExecuted: 0,
        effectKey,
        diff: {
          legacyObjectId,
          targetItemId,
          sourcePlaceId: null,
          targetSlotId: null,
          resolvedOwnerPersonaId: null,
          preservedStateText: null,
          preservedInteractionCount: 0,
          otherWorldObjectsUntouchedCount,
        },
        mapping,
        item: null,
      };
    }

    const objRow = this.db
      .prepare("SELECT * FROM world_objects WHERE object_id = ?")
      .get(legacyObjectId) as Record<string, unknown> | undefined;

    let validationError: string | null = null;
    let sourcePlaceId: string | null = null;
    let targetSlotId: string | null = null;
    let resolvedOwnerPersonaId: string | null = null;
    let preservedStateText: string | null = null;
    let preservedInteractionCount = 0;
    let lastInteractedBy: string | null = null;
    let lastInteractedAt: number | null = null;

    if (!objRow) {
      validationError = "LEGACY_OBJECT_MISSING";
    } else {
      sourcePlaceId = objRow.place_id ? String(objRow.place_id).trim() : "";
      preservedStateText = objRow.state_text ? String(objRow.state_text) : "";
      preservedInteractionCount = Number(objRow.interaction_count ?? 0);
      lastInteractedBy = objRow.last_interacted_by
        ? String(objRow.last_interacted_by).trim()
        : null;
      lastInteractedAt =
        objRow.last_interacted_at !== null && objRow.last_interacted_at !== undefined
          ? Number(objRow.last_interacted_at)
          : null;

      const place = sourcePlaceId ? this.getPlace(sourcePlaceId) : null;
      if (!sourcePlaceId || !place) {
        validationError = "INVALID_OR_MISSING_PLACE";
      } else {
        targetSlotId = `slot:${sourcePlaceId}:surface`;
        if (place.isPrivate && !place.ownerPersonaId) {
          validationError = "AMBIGUOUS_PRIVATE_OWNERSHIP";
        } else if (lastInteractedBy && /[,;/|]/.test(lastInteractedBy)) {
          validationError = "AMBIGUOUS_MULTI_ACTOR_OWNERSHIP";
        } else if (place.ownerPersonaId) {
          if (lastInteractedBy && lastInteractedBy !== place.ownerPersonaId) {
            validationError = "MULTI_ACTOR_OWNERSHIP_CONFLICT";
          } else {
            resolvedOwnerPersonaId = place.ownerPersonaId;
          }
        } else {
          resolvedOwnerPersonaId = null;
        }
      }
    }

    if (!validationError) {
      const conflictItem = this.db
        .prepare("SELECT * FROM world_items WHERE item_id = ? OR legacy_object_id = ?")
        .get(targetItemId, legacyObjectId) as Record<string, unknown> | undefined;
      if (conflictItem) {
        validationError = "TARGET_ITEM_CONFLICT";
      }
    }
    if (!validationError) {
      const conflictPlacement = this.db
        .prepare("SELECT * FROM item_placements WHERE world_id = ? AND item_id = ?")
        .get(worldId, targetItemId) as Record<string, unknown> | undefined;
      if (conflictPlacement) {
        validationError = "TARGET_PLACEMENT_CONFLICT";
      }
    }
    if (!validationError) {
      const conflictDef = this.db
        .prepare("SELECT * FROM item_definitions WHERE type_id = ?")
        .get(definitionRef) as Record<string, unknown> | undefined;
      if (conflictDef && String(conflictDef.category) !== "book") {
        validationError = "TARGET_DEFINITION_CONFLICT";
      }
    }

    const diff = {
      legacyObjectId,
      targetItemId,
      sourcePlaceId,
      targetSlotId,
      resolvedOwnerPersonaId,
      preservedStateText,
      preservedInteractionCount,
      otherWorldObjectsUntouchedCount,
    };

    if (dryRun) {
      return {
        dryRun: true,
        worldId,
        status: validationError ? "quarantined" : "would_migrate",
        reasonCode: validationError ?? "DRY_RUN_READY",
        applied: false,
        quarantined: Boolean(validationError),
        idempotentReplay: false,
        writesExecuted: 0,
        effectKey,
        diff,
        mapping: null,
        item: null,
      };
    }

    return this.runInTx(() => {
      const now = Date.now();
      const recordQuarantine = (reasonCode: string): MigrateShortStoryBookResult => {
        const meta = {
          reasonCode,
          sourcePlaceId,
          targetItemId,
          preservedStateText,
          preservedInteractionCount,
        };
        this.db
          .prepare(
            `INSERT INTO item_legacy_mappings (world_id, legacy_object_id, item_id, status, metadata_json, migrated_at)
             VALUES (?, ?, NULL, 'quarantined', ?, ?)
             ON CONFLICT(world_id, legacy_object_id) DO UPDATE SET
               status = 'quarantined',
               metadata_json = excluded.metadata_json,
               migrated_at = excluded.migrated_at`,
          )
          .run(worldId, legacyObjectId, JSON.stringify(meta), now);
        const mRow = this.db
          .prepare(
            "SELECT * FROM item_legacy_mappings WHERE world_id = ? AND legacy_object_id = ?",
          )
          .get(worldId, legacyObjectId) as Record<string, unknown>;
        return {
          dryRun: false,
          worldId,
          status: "quarantined",
          reasonCode,
          applied: false,
          quarantined: true,
          idempotentReplay: false,
          writesExecuted: 1,
          effectKey,
          diff,
          mapping: mapMappingRow(mRow),
          item: null,
        };
      };

      if (validationError) {
        return recordQuarantine(validationError);
      }

      this.db.exec("SAVEPOINT sp_migrate_short_story_book;");
      try {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO item_definitions (
               type_id, revision, display_name, category, unit, stack_policy, allowed_uses_json, default_meta_json
             ) VALUES (?, 1, '短篇集', 'book', 'copy', 'singleton', ?, ?)`,
          )
          .run(
            definitionRef,
            JSON.stringify(["observe", "take", "place", "use:read"]),
            JSON.stringify({ description: String(objRow!.description || "日常短篇小说集") }),
          );

        const place = this.getPlace(sourcePlaceId!)!;
        this.db
          .prepare(
            `INSERT OR IGNORE INTO world_containers (
               container_id, world_id, place_id, anchor_object_id, container_kind,
               label, access_policy, owner_persona_id, capacity, accepted_types_json,
               is_open, parent_container_id, revision
             ) VALUES (?, ?, ?, NULL, 'place_surface', ?, 'public', ?, 8, '["*"]', 1, NULL, 1)`,
          )
          .run(
            targetSlotId!,
            worldId,
            sourcePlaceId!,
            `${place.name}台面`,
            place.ownerPersonaId ?? null,
          );

        const bookmarkMatch = preservedStateText
          ? /(?:夹着[^，。；]+|停在[^，。；]+)/.exec(preservedStateText)
          : null;
        const itemMeta = {
          bookmark: bookmarkMatch ? bookmarkMatch[0] : preservedStateText || "",
          interactionCount: preservedInteractionCount,
          lastInteractedBy,
          lastInteractedAt,
          readCount: 0,
        };

        this.db
          .prepare(
            `INSERT INTO world_items (
               item_id, world_id, definition_ref, owner_persona_id, quantity,
               lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, 1, 'active', 'evt:migrate:s5:short-story-book', ?, 1, ?, ?, ?, ?)`,
          )
          .run(
            targetItemId,
            worldId,
            definitionRef,
            resolvedOwnerPersonaId,
            legacyObjectId,
            preservedStateText ?? "",
            JSON.stringify(itemMeta),
            now,
            now,
          );

        this.db
          .prepare(
            `INSERT INTO item_placements (
               world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
             ) VALUES (?, ?, 'place_surface', NULL, ?, ?, ?, 1, ?)`,
          )
          .run(worldId, targetItemId, sourcePlaceId!, targetSlotId!, targetSlotId!, now);

        this.db
          .prepare(
            `INSERT INTO item_ledger (
               ledger_id, effect_key, world_id, item_id, actor_id, primitive,
               from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
             ) VALUES (?, ?, ?, ?, 'system_migration', 'migrate', ?, ?, 1, 's5_legacy_object_migration', 'evt:migrate:s5:short-story-book', 0, 1, ?)`,
          )
          .run(
            newToken("led"),
            effectKey,
            worldId,
            targetItemId,
            `legacy:world_objects:${legacyObjectId}`,
            `place_surface:${sourcePlaceId}`,
            now,
          );

        this.db
          .prepare(
            "UPDATE world_objects SET migrated_item_id = ?, projection_only = 1 WHERE object_id = ?",
          )
          .run(targetItemId, legacyObjectId);

        const mappingMeta = {
          sourcePlaceId,
          targetSlotId,
          resolvedOwnerPersonaId,
          preservedStateText,
          preservedInteractionCount,
          effectKey,
        };
        this.db
          .prepare(
            `INSERT INTO item_legacy_mappings (world_id, legacy_object_id, item_id, status, metadata_json, migrated_at)
             VALUES (?, ?, ?, 'migrated', ?, ?)`,
          )
          .run(worldId, legacyObjectId, targetItemId, JSON.stringify(mappingMeta), now);

        this.db.exec("RELEASE SAVEPOINT sp_migrate_short_story_book;");
      } catch (err) {
        try {
          this.db.exec("ROLLBACK TO SAVEPOINT sp_migrate_short_story_book;");
          this.db.exec("RELEASE SAVEPOINT sp_migrate_short_story_book;");
        } catch {
          // ignore savepoint cleanup error
        }
        const reason = err instanceof Error ? err.message : "MIGRATION_TX_FAILED";
        return recordQuarantine(`MIGRATION_ROLLBACK:${reason}`);
      }

      const mRow = this.db
        .prepare(
          "SELECT * FROM item_legacy_mappings WHERE world_id = ? AND legacy_object_id = ?",
        )
        .get(worldId, legacyObjectId) as Record<string, unknown>;
      const item = this.getItemProjection(targetItemId, worldId);
      this.queueInvalidation("*", "global", "legacy_book_migrated");
      return {
        dryRun: false,
        worldId,
        status: "migrated",
        reasonCode: "MIGRATED",
        applied: true,
        quarantined: false,
        idempotentReplay: false,
        writesExecuted: 7,
        effectKey,
        diff,
        mapping: mapMappingRow(mRow),
        item,
      };
    });
  }

  private mapCommittedEvent(r: Record<string, unknown>): KernelCommittedEvent {
    return {
      eventId: String(r.event_id),
      personaId: String(r.persona_id),
      kind: String(r.kind),
      summary: String(r.summary),
      locationId: String(r.location_id),
      factToken: String(r.fact_token),
      authorityEpoch: Number(r.authority_epoch),
      activityId: r.activity_id ? String(r.activity_id) : undefined,
      goalId: r.goal_id ? String(r.goal_id) : undefined,
      occurredAt: Number(r.occurred_at),
    };
  }

  // All actor-facing history surfaces must make the same decision, even for old summaries.
  private historyFilter(personaId: string): (row: Record<string, unknown>) => boolean {
    const find = this.db.prepare(`SELECT item_id, location_id, container_id, primitive, target_ref
      FROM effect_evidence WHERE persona_id=? AND fact_token=? AND world_id='default_world'`);
    let visible: Set<string> | undefined;
    return row => {
      const effect = find.get(personaId, String(row.fact_token));
      if (!effect) return true;
      if (effect.item_id || effect.container_id || effect.primitive === "observe") {
        if (!this.canRecallAt(personaId, String(effect.location_id), effect.container_id ? String(effect.container_id) : null)) return false;
        if (effect.item_id) {
          visible ??= new Set(this.listAuthorizedItems(personaId).map(it => it.itemId));
          if (!visible.has(String(effect.item_id))) return false;
        }
        if (effect.primitive === "observe" && this.getItemObservation(personaId, String(effect.target_ref)).status !== "observed") return false;
      }
      return true;
    };
  }

  listTodayCommittedEvents(
    personaId: string,
    nowMs = Date.now(),
    timeZone = "Asia/Shanghai",
  ): KernelCommittedEvent[] {
    const { dayStartMs: startMs, dayEndMs: endMs } = getLocalTimeParts(nowMs, timeZone);
    const rows = this.db
      .prepare(
        `SELECT * FROM committed_events
         WHERE persona_id = ? AND occurred_at >= ? AND occurred_at < ?
         ${this.isKillSwitchDisabled("s5_reality_projection") ? `AND kind NOT IN ${ITEM_EVENT_KINDS_SQL}` : ""}
         ORDER BY occurred_at DESC, rowid DESC`,
      )
      .all(personaId, startMs, endMs) as Array<Record<string, unknown>>;
    return rows.filter(this.historyFilter(personaId)).map((r) => this.mapCommittedEvent(r));
  }

  ensurePresence(personaId: string, defaults?: { enabled?: boolean; nowMs?: number }): ActorPresence {
    const row = this.db
      .prepare(`SELECT * FROM actor_presence WHERE persona_id = ?`)
      .get(personaId) as Record<string, unknown> | undefined;
    if (row) {
      return this.mapPresence(row);
    }
    const now = defaults?.nowMs ?? Date.now();
    const initial: ActorPresence = {
      personaId,
      currentLocationId: "home-living-room",
      posture: "idle",
      factToken: newToken("fact"),
      authorityEpoch: 1,
      runtimeGeneration: 1,
      enabled: defaults?.enabled ?? true,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO actor_presence (persona_id, current_location_id, posture, fact_token, authority_epoch, runtime_generation, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        initial.personaId,
        initial.currentLocationId,
        initial.posture,
        initial.factToken,
        initial.authorityEpoch,
        initial.runtimeGeneration,
        initial.enabled ? 1 : 0,
        initial.updatedAt,
      );
    this.db
      .prepare(
        `INSERT OR IGNORE INTO actor_needs (persona_id, hunger, fatigue, mood, updated_at)
         VALUES (?, 25, 20, 75, ?)`,
      )
      .run(initial.personaId, initial.updatedAt);
    this.upsertKnowledge(personaId, "place:home-living-room", "客厅是日常起居的起点。", "observed", initial.factToken);
    return initial;
  }

  private mapPresence(row: Record<string, unknown>): ActorPresence {
    return {
      personaId: String(row.persona_id),
      currentLocationId: String(row.current_location_id),
      posture: String(row.posture) as ActorPosture,
      factToken: String(row.fact_token),
      authorityEpoch: Number(row.authority_epoch),
      runtimeGeneration: Number(row.runtime_generation),
      enabled: Number(row.enabled) === 1,
      updatedAt: Number(row.updated_at),
    };
  }

  setActorEnabled(personaId: string, enabled: boolean): ActorPresence {
    return this.runInTx(() => {
      const current = this.ensurePresence(personaId);
      const nextGen = current.runtimeGeneration + 1;
      const nextToken = newToken("fact");
      const now = Date.now();
      this.db
        .prepare(
          `UPDATE actor_presence
           SET enabled = ?, runtime_generation = ?, fact_token = ?, updated_at = ?
           WHERE persona_id = ?`,
        )
        .run(enabled ? 1 : 0, nextGen, nextToken, now, personaId);
      this.queueInvalidation(personaId, nextToken, "actor_enabled_changed");
      return this.ensurePresence(personaId);
    });
  }

  upsertKnowledge(
    personaId: string,
    topicKey: string,
    statement: string,
    epistemicStatus: EpistemicStatus,
    evidenceId?: string,
  ): KernelKnowledgeEntry {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO actor_knowledge (persona_id, topic_key, statement, epistemic_status, evidence_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(persona_id, topic_key) DO UPDATE SET
           statement = excluded.statement,
           epistemic_status = excluded.epistemic_status,
           evidence_id = excluded.evidence_id,
           updated_at = excluded.updated_at`,
      )
      .run(personaId, topicKey, statement, epistemicStatus, evidenceId ?? null, now);
    return {
      personaId,
      topicKey,
      statement,
      epistemicStatus,
      evidenceId,
      updatedAt: now,
    };
  }

  listKnowledge(personaId: string): KernelKnowledgeEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM actor_knowledge WHERE persona_id = ? ORDER BY updated_at DESC`)
      .all(personaId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      personaId: String(r.persona_id),
      topicKey: String(r.topic_key),
      statement: String(r.statement),
      epistemicStatus: String(r.epistemic_status) as EpistemicStatus,
      evidenceId: r.evidence_id ? String(r.evidence_id) : undefined,
      updatedAt: Number(r.updated_at),
    }));
  }

  createGoal(input: {
    personaId: string;
    title: string;
    category?: string;
    targetCount?: number;
    sourceRef?: string;
    targetPlaceId?: string;
    targetActionId?: string;
    targetItemId?: string;
    lastFeedback?: string;
    nowMs?: number;
  }): KernelGoal {
    const title = input.title.trim();
    if (!title) throw new Error("Goal title is required.");
    return this.runInTx(() => {
      const presence = this.ensurePresence(input.personaId);
      const now = input.nowMs ?? Date.now();
      const sourceRef = input.sourceRef?.trim() || undefined;
      const targetPlaceId = input.targetPlaceId?.trim() || undefined;
      const targetActionId = input.targetActionId?.trim() || undefined;
      const targetItemId = input.targetItemId?.trim() || undefined;
      const lastFeedback = input.lastFeedback?.trim() || undefined;
      const goal: KernelGoal = {
        goalId: newToken("goal"),
        personaId: input.personaId,
        title,
        category: (input.category || "daily-life").trim(),
        status: "active",
        progressCount: 0,
        targetCount: Math.max(1, Math.min(30, input.targetCount ?? 3)),
        ...(sourceRef ? { sourceRef } : {}),
        ...(targetPlaceId ? { targetPlaceId } : {}),
        ...(targetActionId ? { targetActionId } : {}),
        ...(targetItemId ? { targetItemId } : {}),
        ...(lastFeedback ? { lastFeedback } : {}),
        createdAt: now,
        updatedAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO s3_goals (
             goal_id, persona_id, title, category, status, progress_count, target_count,
             source_ref, target_place_id, target_action_id, target_item_id, last_feedback,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          goal.goalId,
          goal.personaId,
          goal.title,
          goal.category,
          goal.status,
          goal.progressCount,
          goal.targetCount,
          sourceRef ?? null,
          targetPlaceId ?? null,
          targetActionId ?? null,
          targetItemId ?? null,
          lastFeedback ?? null,
          goal.createdAt,
          goal.updatedAt,
        );
      this.queueInvalidation(input.personaId, presence.factToken, "goal_created");
      return goal;
    });
  }

  setGoalStatus(personaId: string, goalId: string, status: GoalStatus): KernelGoal | null {
    return this.runInTx(() => {
      const now = Date.now();
      const res = this.db
        .prepare(`UPDATE s3_goals SET status = ?, updated_at = ? WHERE persona_id = ? AND goal_id = ?`)
        .run(status, now, personaId, goalId);
      const row = this.db
        .prepare(`SELECT * FROM s3_goals WHERE persona_id = ? AND goal_id = ?`)
        .get(personaId, goalId) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (Number(res.changes) > 0) {
        const presence = this.ensurePresence(personaId);
        this.queueInvalidation(personaId, presence.factToken, "goal_status_updated");
      }
      return this.mapGoal(row);
    });
  }

  listGoals(personaId: string): KernelGoal[] {
    const rows = this.db
      .prepare(`SELECT * FROM s3_goals WHERE persona_id = ? ORDER BY updated_at DESC`)
      .all(personaId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGoal(r));
  }

  private mapGoal(r: Record<string, unknown>): KernelGoal {
    return {
      goalId: String(r.goal_id),
      personaId: String(r.persona_id),
      title: String(r.title),
      category: String(r.category),
      status: String(r.status) as GoalStatus,
      progressCount: Number(r.progress_count),
      targetCount: Number(r.target_count),
      ...(r.source_ref ? { sourceRef: String(r.source_ref) } : {}),
      ...(r.target_place_id ? { targetPlaceId: String(r.target_place_id) } : {}),
      ...(r.target_action_id ? { targetActionId: String(r.target_action_id) } : {}),
      ...(r.target_item_id ? { targetItemId: String(r.target_item_id) } : {}),
      ...(r.last_feedback ? { lastFeedback: String(r.last_feedback) } : {}),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  recordActorExperience(input: RecordActorExperienceInput): ActorExperienceRecord | null {
    return this.runInTx(() => recordActorExperienceInDb(this.db, input));
  }

  listRecentActorExperiences(
    personaId: string,
    options?: ListActorExperiencesOptions,
  ): ActorExperienceRecord[] {
    return listRecentActorExperiencesInDb(this.db, personaId, options);
  }

  markExperiencesShared(
    personaId: string,
    ids: ReadonlyArray<string>,
    channel: ExperienceShareChannel,
  ): number {
    return this.runInTx(() => markExperiencesSharedInDb(this.db, personaId, ids, channel));
  }

  syncDerivedGoals(
    personaId: string,
    input?: SyncDerivedGoalsInput,
    nowMs?: number,
  ): SyncDerivedGoalsResult {
    return this.runInTx(() => syncDerivedGoals(this.db, this, personaId, input, nowMs));
  }

  executeGoalIntent(input: ExecuteGoalIntentInput): ExecuteGoalIntentResult {
    return executeGoalIntentInStore(this.db, this, input, { stableDigest });
  }

  createProposal(input: {
    personaId: string;
    title: string;
    suggestedActionId: string;
    targetLocationId?: string;
    reason?: string;
  }): KernelProposal {
    const title = input.title.trim();
    if (!title) throw new Error("Proposal title is required.");
    return this.runInTx(() => {
      const presence = this.ensurePresence(input.personaId);
      const now = Date.now();
      const proposal: KernelProposal = {
        proposalId: newToken("prop"),
        personaId: input.personaId,
        title,
        suggestedActionId: input.suggestedActionId.trim(),
        targetLocationId: input.targetLocationId?.trim() || undefined,
        reason: (input.reason || "角色主动提出的共同生活建议").trim(),
        status: "pending",
        createdAt: now,
        updatedAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO s3_proposals (proposal_id, persona_id, title, suggested_action_id, target_location_id, reason, status, rescheduled_note, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          proposal.proposalId,
          proposal.personaId,
          proposal.title,
          proposal.suggestedActionId,
          proposal.targetLocationId ?? null,
          proposal.reason,
          proposal.status,
          null,
          proposal.createdAt,
          proposal.updatedAt,
        );
      this.queueInvalidation(input.personaId, presence.factToken, "proposal_created");
      return proposal;
    });
  }

  listProposals(personaId: string): KernelProposal[] {
    const rows = this.db
      .prepare(`SELECT * FROM s3_proposals WHERE persona_id = ? ORDER BY updated_at DESC`)
      .all(personaId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProposal(r));
  }

  private visibleProposals(personaId: string): KernelProposal[] {
    const proposals = this.listProposals(personaId);
    if (!proposals.some(p => p.suggestedActionId === "journey:balcony-reading")) return proposals;
    const current = this.bookJourneys.current(personaId);
    return proposals.filter(p => p.suggestedActionId !== "journey:balcony-reading" || p.proposalId === current?.proposalId);
  }

  private mapProposal(r: Record<string, unknown>): KernelProposal {
    return {
      proposalId: String(r.proposal_id),
      personaId: String(r.persona_id),
      title: String(r.title),
      suggestedActionId: String(r.suggested_action_id),
      targetLocationId: r.target_location_id ? String(r.target_location_id) : undefined,
      reason: String(r.reason),
      status: String(r.status) as ProposalStatus,
      rescheduledNote: r.rescheduled_note ? String(r.rescheduled_note) : undefined,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  respondProposal(input: {
    personaId: string;
    proposalId: string;
    decision: "accept" | "reject" | "decline" | "reschedule" | "later";
    rescheduledNote?: string;
    idempotencyKey?: string;
  }): { proposal: KernelProposal; receipt?: CommitReceipt } {
    return this.runInTx(() => {
      const presence = this.ensurePresence(input.personaId);
      const row = this.db
        .prepare("SELECT * FROM s3_proposals WHERE persona_id = ? AND proposal_id = ?")
        .get(input.personaId, input.proposalId) as Record<string, unknown> | undefined;
      if (!row) {
        throw new Error(`Proposal "${input.proposalId}" not found.`);
      }
      const existing = this.mapProposal(row);
      if (existing.suggestedActionId === "journey:balcony-reading" &&
          this.bookJourneys.current(input.personaId)?.proposalId !== existing.proposalId) {
        throw new Error("JOURNEY_UNAVAILABLE");
      }
      if (existing.status === "accepted" || existing.status === "rejected") {
        throw new Error(`PROPOSAL_TERMINAL_STATE: proposal "${existing.proposalId}" is already ${existing.status}.`);
      }
      const now = Date.now();
      if (!["accept", "decline", "reject", "reschedule", "later"].includes(input.decision)) throw new Error("INVALID_PROPOSAL_DECISION");
      const decision =
        input.decision === "decline"
          ? "reject"
          : input.decision === "later"
            ? "reschedule"
            : input.decision;

      if (decision === "reject") {
        this.db
          .prepare("UPDATE s3_proposals SET status = 'rejected', updated_at = ? WHERE proposal_id = ?")
          .run(now, existing.proposalId);
        this.queueInvalidation(input.personaId, presence.factToken, "proposal_rejected");
        return { proposal: { ...existing, status: "rejected", updatedAt: now } };
      }
      if (decision === "reschedule") {
        const note = input.rescheduledNote?.trim() || "稍后再约时间";
        this.db
          .prepare(
            "UPDATE s3_proposals SET status = 'rescheduled', rescheduled_note = ?, updated_at = ? WHERE proposal_id = ?",
          )
          .run(note, now, existing.proposalId);
        this.queueInvalidation(input.personaId, presence.factToken, "proposal_rescheduled");
        return {
          proposal: { ...existing, status: "rescheduled", rescheduledNote: note, updatedAt: now },
        };
      }

      if (!presence.enabled) {
        throw new Error("ACTOR_DISABLED_FAIL_CLOSED: disabled actor cannot materialize accepted proposal.");
      }

      if (
        existing.suggestedActionId.startsWith("journey:") ||
        existing.suggestedActionId.startsWith("plan:")
      ) {
        this.db
          .prepare("UPDATE s3_proposals SET status = 'accepted', updated_at = ? WHERE proposal_id = ?")
          .run(now, existing.proposalId);
        this.queueInvalidation(input.personaId, presence.factToken, "proposal_accepted");
        const updatedRow = this.db
          .prepare("SELECT * FROM s3_proposals WHERE proposal_id = ?")
          .get(existing.proposalId) as Record<string, unknown>;
        return { proposal: this.mapProposal(updatedRow) };
      }

      const receipt = this.submitIntent({
        personaId: input.personaId,
        actionId: existing.suggestedActionId,
        targetLocationId: existing.targetLocationId,
        proposalId: existing.proposalId,
        idempotencyKey: input.idempotencyKey || `proposal:${existing.proposalId}:accept`,
        expectedFactToken: presence.factToken,
        expectedGeneration: presence.runtimeGeneration,
        note: existing.title,
      });

      if (receipt.accepted) {
        this.db
          .prepare(`UPDATE s3_proposals SET status = 'accepted', updated_at = ? WHERE proposal_id = ?`)
          .run(Date.now(), existing.proposalId);
        if (receipt.replayed) {
          this.queueInvalidation(input.personaId, receipt.factToken, "proposal_accepted");
        }
      }
      const updatedRow = this.db
        .prepare(`SELECT * FROM s3_proposals WHERE proposal_id = ?`)
        .get(existing.proposalId) as Record<string, unknown>;
      return { proposal: this.mapProposal(updatedRow), receipt };
    });
  }

  // Do not silently restore legacy, unbound reading when an installed world's switches close.
  private usesReadingRules(): boolean {
    return !!this.db.prepare(`SELECT 1 FROM world_objects WHERE migrated_item_id IS NOT NULL
      UNION ALL SELECT 1 FROM item_ledger WHERE primitive='install'
      UNION ALL SELECT 1 FROM item_definitions WHERE allowed_uses_json LIKE '%"use:read"%' LIMIT 1`).get();
  }

  private isReadingPlaceAllowed(place: WorldPlace, personaId: string): boolean {
    return (
      !!ACTIVITY_META["action:read_book"]?.allowedLocations?.includes(place.placeId) ||
      place.placeId === "town-park" ||
      place.placeId === "seaside-cafe" ||
      place.placeId === "place-mxhq0052-d3c403" ||
      place.name === "海边咖啡馆" ||
      (place.scope === "residence" && place.ownerPersonaId === personaId)
    );
  }

  private readingPlace(place: WorldPlace, personaId: string): boolean {
    return !place.isPrivate && this.isPlaceAuthorizedForActor(place, personaId) &&
      this.isReadingPlaceAllowed(place, personaId);
  }

  /** Reused inside BEGIN IMMEDIATE on submission. An option is a full target tuple,
   * not just an actionId (in particular the same held item can have many destinations). */
  private itemTransitions(presence: ActorPresence, place: WorldPlace, now: number, reservationId?: string): AllowedTransition[] {
    const { personaId } = presence;
    if (!presence.enabled || presence.posture === "sleeping" || place.isPrivate ||
        !this.isPlaceAuthorizedForActor(place, personaId)) return [];
    const targetLocationId = place.placeId;
    const containers = this.listAuthorizedContainers(personaId, { placeId: targetLocationId }).filter(c => c.isOpen);
    const local = this.listAuthorizedItems(personaId, { placeId: targetLocationId });
    const held = this.listAuthorizedItems(personaId, { placementType: "actor_held" });
    const worn = this.listAuthorizedItems(personaId, { placementType: "actor_worn" });
    const canWrite = !this.isKillSwitchDisabled("s5_item_writes");
    const visible = [...local, ...held];
    const canRead = canWrite && this.readingPlace(place, personaId) && readingLight(this.db, now, visible);
    const destinations = (held.length || worn.length) && canWrite
      ? containers.filter(c => occupancy(this.db, c.containerId) < c.capacity) : [];
    const options: AllowedTransition[] = containers.map(c => ({
      kind: "observe", actionId: `observe:${c.containerId}`, label: `观察「${c.label}」`,
      targetLocationId, targetContainerId: c.containerId, containerRevision: c.revision,
    }));
    const reservation = this.db.prepare(`SELECT reservation_id FROM item_reservations
      WHERE world_id='default_world' AND item_id=? AND status='active' AND expires_at>? LIMIT 1`);
    for (const it of visible) {
      const source = containers.find(c => c.containerId === it.containerId);
      if (it.containerId && !source) continue;
      const target = {
        targetLocationId, targetItemId: it.itemId, itemRevision: it.revision, placementRevision: it.placementRevision,
        ...(source ? {targetContainerId: source.containerId, containerRevision: source.revision} : {}),
      };
      if (it.allowedUses.includes("observe")) options.push({
        ...target, kind: "observe", actionId: `observe:${it.itemId}`, label: `查看「${it.name}」`,
      });
      if (!canWrite) continue;
      const active = reservation.get(it.itemId, now);
      if (active && active.reservation_id !== reservationId) continue;
      if (it.placementType === "actor_held") {
        if (it.allowedUses.includes("place")) {
          for (const c of destinations) {
            if (c.containerId === it.itemId || c.anchorObjectId === it.itemId || !acceptsType(c, it.category, it.definitionRef)) continue;
            options.push({
              ...target, kind: "place", actionId: `place:${it.itemId}`, label: `将「${it.name}」放到「${c.label}」`,
              targetContainerId: c.containerId, containerRevision: c.revision,
            });
          }
        }
      } else if (held.length < MAX_TAKE_HELD_ITEMS && it.allowedUses.includes("take") && it.allowedUses.includes("place")) {
        options.push({...target, kind: "take", actionId: `take:${it.itemId}`, label: `拿起「${it.name}」`});
      }
      if (active) continue;
      if (it.category === "wearable" && it.allowedUses.includes("wear") && worn.length === 0) {
        options.push({
          ...target,
          kind: "wear",
          actionId: `wear:${it.itemId}`,
          label: `穿上「${it.name}」`,
        });
      }
      for (const use of new Set(it.allowedUses)) {
        const label = use === "use:read" && canRead ? `阅读「${it.name}」` : itemFunction(it, use)?.label;
        if (label) options.push({...target, kind: "use", actionId: `${use}:${it.itemId}`, label});
      }
    }
    for (const it of worn) {
      const target = {
        targetLocationId,
        targetItemId: it.itemId,
        itemRevision: it.revision,
        placementRevision: it.placementRevision,
      };
      if (it.allowedUses.includes("observe")) {
        options.push({ ...target, kind: "observe", actionId: `observe:${it.itemId}`, label: `查看「${it.name}」` });
      }
      if (!canWrite) continue;
      const active = reservation.get(it.itemId, now);
      if (active && active.reservation_id !== reservationId) continue;
      if (it.allowedUses.includes("takeoff")) {
        for (const c of destinations) {
          if (c.containerId === it.itemId || c.anchorObjectId === it.itemId || !acceptsType(c, it.category, it.definitionRef)) continue;
          options.push({
            ...target,
            kind: "takeoff",
            actionId: `takeoff:${it.itemId}`,
            label: `脱下「${it.name}」放到「${c.label}」`,
            targetContainerId: c.containerId,
            containerRevision: c.revision,
          });
        }
        if (held.length < MAX_TAKE_HELD_ITEMS) {
          options.push({
            ...target,
            kind: "takeoff",
            actionId: `takeoff:${it.itemId}`,
            label: `脱下「${it.name}」`,
          });
        }
      }
    }
    if (canWrite && targetLocationId === this.resolveKitchenPlaceId(personaId)) {
      const recipes = evaluateAvailableRecipes(this.db, this, personaId, now, targetLocationId);
      for (const r of recipes) {
        if (!r.craftable) continue;
        options.push({
          kind: "craft",
          actionId: r.actionId,
          label: r.displayName === r.outputName ? `制作「${r.displayName}」` : `${r.displayName}（产出「${r.outputName}」）`,
          targetLocationId,
        });
      }
    }
    if (canWrite && held.length < MAX_ACQUIRE_HELD_ITEMS) {
      const placeSources = listPlaceSourceStatuses(this.db, targetLocationId, now);
      for (const src of placeSources) {
        if (!src.isOpen || src.remainingStock <= 0) continue;
        options.push({
          kind: "acquire",
          actionId: `acquire:${src.sourceId}`,
          label: `取得「${src.displayName}」（今日余 ${src.remainingStock} 份）`,
          targetLocationId,
          sourceId: src.sourceId,
          remainingStock: src.remainingStock,
        });
      }
    }
    return options;
  }

  computeDecisionOpportunity(personaId: string): DecisionOpportunity {
    const presence = this.ensurePresence(personaId);
    const currentLocation =
      this.getPlace(presence.currentLocationId) ?? this.listPlaces()[0]!;
    const allowed: AllowedTransition[] = [];

    if (presence.posture === "sleeping") {
      allowed.push({
        actionId: "action:wake_up",
        kind: "activity",
        label: "清晨醒来整理精神",
      });
      return {
        opportunityId: decisionVersion(presence, allowed),
        personaId,
        factToken: presence.factToken,
        authorityEpoch: presence.authorityEpoch,
        runtimeGeneration: presence.runtimeGeneration,
        enabled: presence.enabled,
        currentLocation,
        posture: presence.posture,
        allowedTransitions: allowed,
        activeGoals: this.listGoals(personaId).filter((g) => g.status === "active"),
        pendingProposals: this.visibleProposals(personaId).filter((p) => p.status === "pending"),
        createdAt: Date.now(),
      };
    }

    for (const neighborId of currentLocation.connections) {
      const neighbor = this.getPlace(neighborId);
      if (
        neighbor &&
        !neighbor.isPrivate &&
        !(
          neighbor.scope === "residence" &&
          neighbor.ownerPersonaId &&
          neighbor.ownerPersonaId !== personaId
        )
      ) {
        allowed.push({
          actionId: `move:${neighbor.placeId}`,
          kind: "move",
          label: `前往「${neighbor.name}」`,
          targetLocationId: neighbor.placeId,
        });
      }
    }

    const isOwnResidence =
      currentLocation.scope === "residence" && currentLocation.ownerPersonaId === personaId;

    const items = this.isKillSwitchDisabled("s5_reality_projection") ? []
      : this.itemTransitions(presence, currentLocation, Date.now());
    const boundReading = this.usesReadingRules();
    for (const [actionId, meta] of Object.entries(ACTIVITY_META)) {
      if (actionId === "action:read_book" && boundReading) {
        // Generic reading is an alias for one unambiguous authorized instance, not a second effect.
        const readable = items.filter(t => t.actionId.startsWith("use:read:"));
        if (readable.length === 1) allowed.push({ ...readable[0], kind: "activity", actionId, label: meta.title });
        continue;
      }
      const allowSleepOrWakeInResidence =
        isOwnResidence && (actionId === "action:sleep" || actionId === "action:wake_up");
      if (
        !meta.allowedLocations ||
        meta.allowedLocations.includes(currentLocation.placeId) ||
        allowSleepOrWakeInResidence
      ) {
        allowed.push({
          actionId,
          kind: "activity",
          label: meta.title,
        });
      }
    }
    for (const customAct of this.listCustomActions()) {
      if (customAct.actionId === "action:read_book") continue;
      if (/^(?:observe|take|place|use|reserve|release|wear|takeoff|craft):/.test(customAct.actionId)) continue;
      if (!customAct.allowedLocations || customAct.allowedLocations.includes(currentLocation.placeId)) {
        if (!allowed.some((a) => a.actionId === customAct.actionId)) {
          allowed.push({
            actionId: customAct.actionId,
            kind: "activity",
            label: customAct.title,
          });
        }
      }
    }

    if (!currentLocation.isPrivate) {
      const locationObjects = this.listObjects(currentLocation.placeId, { personaId });
      for (const obj of locationObjects) {
        if (obj.migratedItemId || obj.projectionOnly) {
          continue;
        }
        allowed.push({
          actionId: `interact:${obj.objectId}`,
          kind: "interact",
          label: `与「${obj.name}」互动`,
          targetObjectId: obj.objectId,
        });
      }

      allowed.push(...items);
      allowed.push({
        actionId: `evolve:${currentLocation.placeId}`,
        kind: "evolve",
        label: `按自己的想法布置/改变「${currentLocation.name}」的角落状态`,
      });
    }

    const goals = this.listGoals(personaId).filter((g) => g.status === "active");
    const boundGoals = goals.filter((g) => Boolean(g.targetPlaceId));
    if (boundGoals.length > 0) {
      const authorizedPlaces = this.listPlaces({ personaId });
      const placeMap = new Map(authorizedPlaces.map((p) => [p.placeId, p]));
      let exposedGoalCount = 0;
      for (const g of boundGoals) {
        if (exposedGoalCount >= MAX_EXPOSED_GOAL_OPTIONS) break;
        const targetPlaceId = g.targetPlaceId!;
        const targetPlace = placeMap.get(targetPlaceId);
        if (!targetPlace || targetPlace.isPrivate) continue;
        const atTarget = presence.currentLocationId === targetPlaceId;
        if (atTarget) {
          if (!g.targetActionId) continue;
          if (!allowed.some((t) => t.actionId === g.targetActionId)) continue;
        } else {
          const path = findShortestPublicPath(
            authorizedPlaces,
            presence.currentLocationId,
            targetPlaceId,
          );
          if (!path) continue;
        }
        allowed.push({
          actionId: `goal:${g.goalId}`,
          kind: "goal",
          label: `去「${targetPlace.name}」完成：${g.title}`,
          targetLocationId: targetPlace.placeId,
          goalId: g.goalId,
          ...(g.targetItemId ? { targetItemId: g.targetItemId } : {}),
        });
        exposedGoalCount += 1;
      }
    }

    allowed.push(
      { actionId: "action:rest", kind: "rest", label: "保持当前位置小憩" },
      { actionId: "action:no_action", kind: "no_action", label: "暂不行动（无替代活动）" },
    );
    const proposals = this.visibleProposals(personaId).filter((p) => p.status === "pending");

    return {
      opportunityId: decisionVersion(presence, allowed),
      personaId,
      factToken: presence.factToken,
      authorityEpoch: presence.authorityEpoch,
      runtimeGeneration: presence.runtimeGeneration,
      enabled: presence.enabled,
      currentLocation,
      posture: presence.posture,
      allowedTransitions: allowed,
      activeGoals: goals,
      pendingProposals: proposals,
      createdAt: Date.now(),
    };
  }

  submitIntent(input: SubmitIntentInput): CommitReceipt {
    return this.commitIntent(input, true);
  }

  private commitIntent(input: SubmitIntentInput, direct = false): CommitReceipt {
    return this.runInTx(() => {
      // An untrusted submission must never initialize its own actor, even on a
      // rejection path. Explicit actor initialization belongs to the opportunity issuer.
      const actor = this.db.prepare("SELECT * FROM actor_presence WHERE persona_id = ?").get(input.personaId);
      if (!actor && direct) {
        return this.failReceipt(
          { personaId: input.personaId, factToken: "", authorityEpoch: 0, runtimeGeneration: 0 },
          input.idempotencyKey, input.actionId, "ACTOR_NOT_INITIALIZED", false,
        );
      }
      const presence = actor ? this.mapPresence(actor) : this.ensurePresence(input.personaId);
      if (direct && (/^(plan-move:|plan-exec:|journey:)/.test(input.idempotencyKey) || /^(plan:|book:)/.test(input.activityId?.trim() ?? ""))) {
        return this.failReceipt(presence, input.idempotencyKey, input.actionId, "RESERVED_ACTIVITY_SCOPE", false);
      }
      const writeTarget = /^(?:take|place|use:[a-z_]+|acquire|wear|takeoff|craft):(.+)$/.exec(input.actionId)?.[1];
      const requiresChoice = !!writeTarget && !(writeTarget === "item:short-story-book" &&
        this.getItemProjection(writeTarget)?.legacyObjectId === "obj:short-story-book");
      const forgedAttemptIgnored =
        input.forgedOutcome !== undefined || input.forgedRetryAt !== undefined;
      const payloadDigest = stableDigest({
        personaId: input.personaId,
        actionId: input.actionId,
        ...(requiresChoice ? {
          opportunityId: input.opportunityId,
          expectedGeneration: input.expectedGeneration,
          expectedFactToken: input.expectedFactToken,
        } : {}),
        targetLocationId: input.targetLocationId ?? null,
        ...(input.targetObjectId !== undefined ? { targetObjectId: input.targetObjectId } : {}),
        ...(input.targetItemId !== undefined ? { targetItemId: input.targetItemId } : {}),
        ...(input.targetContainerId !== undefined ? { targetContainerId: input.targetContainerId } : {}),
        ...(input.targetSlotId !== undefined ? { targetSlotId: input.targetSlotId } : {}),
        ...(input.reservationId !== undefined ? { reservationId: input.reservationId } : {}),
        ...(input.expectedItemRevision !== undefined ? { expectedItemRevision: input.expectedItemRevision } : {}),
        ...(input.expectedContainerRevision !== undefined ? { expectedContainerRevision: input.expectedContainerRevision } : {}),
        ...(input.expectedPlacementRevision !== undefined ? { expectedPlacementRevision: input.expectedPlacementRevision } : {}),
        ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        ...(input.stepId !== undefined ? { stepId: input.stepId } : {}),
        ...(input.activityId !== undefined ? { activityId: input.activityId } : {}),
        ...(input.reservationTtlMs !== undefined ? { reservationTtlMs: input.reservationTtlMs } : {}),
        goalId: input.goalId ?? null,
        proposalId: input.proposalId ?? null,
        note: input.note ?? null,
      });

      const existingRow = this.db
        .prepare(`SELECT * FROM commit_receipts WHERE idempotency_key = ?`)
        .get(input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existingRow) {
        if (String(existingRow.payload_digest) !== payloadDigest) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "IDEMPOTENCY_PAYLOAD_CONFLICT",
            forgedAttemptIgnored,
          );
        }
        const stored = JSON.parse(String(existingRow.receipt_json)) as CommitReceipt;
        // A replay is also a projection. Do not return a cached item, observation,
        // event or episode when its current surface is disabled. Keep legacy book replay.
        if ((requiresChoice || stored.observation || stored.evidences?.some(e => e.primitive === "use:read")) &&
            this.isKillSwitchDisabled("s5_reality_projection")) {
          return this.failReceipt(presence, input.idempotencyKey, input.actionId,
            "KILL_SWITCH_ACTIVE:s5_reality_projection", forgedAttemptIgnored);
        }
        if (stored.item && stored.item.lifecycle !== "consumed" && !this.isKillSwitchDisabled("s5_reality_projection") &&
            !this.listAuthorizedItems(input.personaId).some(it => it.itemId === stored.item?.itemId)) {
          return this.failReceipt(presence, input.idempotencyKey, input.actionId, "ITEM_NOT_ACCESSIBLE", forgedAttemptIgnored);
        }
        if (stored.observation && this.getItemObservation(input.personaId, stored.observation.targetRef).status !== "observed") {
          return this.failReceipt(presence, input.idempotencyKey, input.actionId, "STALE_OBSERVATION", forgedAttemptIgnored);
        }
        return { ...stored, replayed: true };
      }

      if (!presence.enabled) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "ACTOR_DISABLED_FAIL_CLOSED",
          forgedAttemptIgnored,
        );
      }

      if (presence.posture === "sleeping" && input.actionId !== "action:wake_up") {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "ACTOR_SLEEPING_LOCKED",
          forgedAttemptIgnored,
        );
      }

      if (
        input.expectedGeneration !== undefined &&
        input.expectedGeneration !== presence.runtimeGeneration
      ) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "STALE_GENERATION",
          forgedAttemptIgnored,
        );
      }

      if (input.expectedFactToken !== presence.factToken) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "STALE_FACT_TOKEN",
          forgedAttemptIgnored,
        );
      }

      if (input.activityId?.trim()) {
        const prior = this.db.prepare("SELECT persona_id, proposal_id FROM life_activities WHERE activity_id=?").get(input.activityId.trim());
        if (prior && (prior.persona_id !== input.personaId || prior.proposal_id !== (input.proposalId ?? null))) {
          return this.failReceipt(presence, input.idempotencyKey, input.actionId, "ACTIVITY_SCOPE_MISMATCH", forgedAttemptIgnored);
        }
      }
      const genericRead = input.actionId === "action:read_book" && this.usesReadingRules();
      const isItemWriteAction = genericRead ||
        input.actionId.startsWith("take:") ||
        input.actionId.startsWith("place:") ||
        input.actionId.startsWith("reserve:") ||
        input.actionId.startsWith("release:") ||
        input.actionId.startsWith("use:") ||
        input.actionId.startsWith("acquire:") ||
        input.actionId.startsWith("wear:") ||
        input.actionId.startsWith("takeoff:") ||
        input.actionId.startsWith("craft:");
      if (isItemWriteAction && this.isKillSwitchDisabled("s5_item_writes")) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "KILL_SWITCH_ACTIVE:s5_item_writes",
          forgedAttemptIgnored,
        );
      }

      // Preserve the write kill switch's precedence for legacy callers with no generation.
      if (requiresChoice && input.expectedGeneration === undefined) {
        return this.failReceipt(presence, input.idempotencyKey, input.actionId, "STALE_GENERATION", forgedAttemptIgnored);
      }
      const isS5ItemPrimitive = genericRead ||
        input.actionId.startsWith("observe:") ||
        input.actionId.startsWith("reserve:") ||
        input.actionId.startsWith("release:") ||
        input.actionId.startsWith("take:") ||
        input.actionId.startsWith("place:") ||
        input.actionId.startsWith("use:") ||
        input.actionId.startsWith("acquire:") ||
        input.actionId.startsWith("wear:") ||
        input.actionId.startsWith("takeoff:") ||
        input.actionId.startsWith("craft:");

      if (input.actionId.startsWith("interact:")) {
        const checkObjId = input.targetObjectId ?? input.actionId.slice("interact:".length);
        const rawObjRow = this.db
          .prepare("SELECT migrated_item_id, projection_only, place_id FROM world_objects WHERE object_id = ?")
          .get(checkObjId) as Record<string, unknown> | undefined;
        if (
          rawObjRow &&
          (rawObjRow.migrated_item_id !== null && rawObjRow.migrated_item_id !== undefined ||
            Number(rawObjRow.projection_only ?? 0) === 1)
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "LEGACY_OBJECT_MIGRATED_USE_ITEM_PRIMITIVE",
            forgedAttemptIgnored,
          );
        }
        if (
          rawObjRow &&
          input.targetLocationId &&
          input.targetLocationId !== String(rawObjRow.place_id)
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_OR_UNKNOWN_TRANSITION",
            forgedAttemptIgnored,
          );
        }
      }

      const rejectChoice = (code: string) => this.failReceipt(presence, input.idempotencyKey, input.actionId, code, forgedAttemptIgnored);
      let matched: AllowedTransition | undefined;
      if (genericRead) {
        const opportunity = this.computeDecisionOpportunity(input.personaId);
        const option = opportunity.allowedTransitions.find(t => t.actionId === input.actionId);
        if (!option?.targetItemId) return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
        if (input.opportunityId !== undefined && input.opportunityId !== opportunity.opportunityId) return rejectChoice("STALE_OPPORTUNITY");
        if (input.targetObjectId !== undefined || input.reservationId !== undefined ||
            (input.targetLocationId !== undefined && input.targetLocationId !== option.targetLocationId) ||
            (input.targetItemId !== undefined && input.targetItemId !== option.targetItemId) ||
            (input.targetContainerId !== undefined && input.targetContainerId !== option.targetContainerId) ||
            (input.targetSlotId !== undefined && input.targetSlotId !== option.targetContainerId)) return rejectChoice("TARGET_REF_MISMATCH");
        if (input.expectedItemRevision !== undefined && input.expectedItemRevision !== option.itemRevision) return rejectChoice("STALE_ITEM_REVISION");
        if (input.expectedPlacementRevision !== undefined && input.expectedPlacementRevision !== option.placementRevision) return rejectChoice("STALE_PLACEMENT_REVISION");
        if (input.expectedContainerRevision !== undefined && input.expectedContainerRevision !== option.containerRevision) return rejectChoice("STALE_CONTAINER_REVISION");
        matched = { ...option, kind: "use" };
        input = { ...input, targetItemId: option.targetItemId, expectedItemRevision: option.itemRevision,
          expectedPlacementRevision: option.placementRevision, expectedContainerRevision: option.containerRevision };
      } else if (isS5ItemPrimitive && input.actionId.startsWith("acquire:")) {
        const sourceId = input.actionId.slice("acquire:".length);
        if (
          !sourceId ||
          sourceId.trim() !== sourceId ||
          input.targetObjectId !== undefined ||
          input.targetItemId !== undefined ||
          input.targetContainerId !== undefined ||
          input.targetSlotId !== undefined ||
          input.reservationId !== undefined ||
          (input.targetLocationId !== undefined && input.targetLocationId !== presence.currentLocationId)
        ) {
          return rejectChoice("TARGET_REF_MISMATCH");
        }
        if (this.isKillSwitchDisabled("s5_reality_projection")) {
          return rejectChoice("KILL_SWITCH_ACTIVE:s5_reality_projection");
        }
        const offering = getOfferingBySourceId(this.db, sourceId);
        if (!offering || !offering.enabled || offering.placeId !== presence.currentLocationId) {
          return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
        }
        const place = this.getPlace(presence.currentLocationId);
        if (!place || place.isPrivate || !this.isPlaceAuthorizedForActor(place, input.personaId)) {
          return rejectChoice("FORBIDDEN_PRIVATE_PLACE");
        }
        const checkNow = input.nowMs ?? Date.now();
        if (!isOfferingOpen(offering, checkNow)) {
          return rejectChoice("SOURCE_CLOSED");
        }
        const checkDay = shanghaiDayDate(checkNow);
        this.db
          .prepare(
            `INSERT OR IGNORE INTO source_stock_ledger (world_id, source_id, day_date, remaining, max_daily, updated_at)
             VALUES ('default_world', ?, ?, ?, ?, ?)`,
          )
          .run(offering.sourceId, checkDay, offering.dailyQuota, offering.dailyQuota, checkNow);
        const stockRow = this.db
          .prepare(
            `SELECT remaining FROM source_stock_ledger WHERE world_id = 'default_world' AND source_id = ? AND day_date = ?`,
          )
          .get(offering.sourceId, checkDay) as { remaining?: number } | undefined;
        const remaining = Number(stockRow?.remaining ?? 0);
        if (remaining <= 0) {
          return rejectChoice("SOURCE_SOLD_OUT");
        }
        const heldCountRow = this.db
          .prepare(
            "SELECT COUNT(*) as cnt FROM item_placements WHERE world_id = 'default_world' AND placement_type = 'actor_held' AND holder_persona_id = ?",
          )
          .get(input.personaId) as { cnt?: number } | undefined;
        if (Number(heldCountRow?.cnt ?? 0) >= MAX_ACQUIRE_HELD_ITEMS) {
          return rejectChoice("CARRY_CAPACITY_EXCEEDED");
        }
        if (input.opportunityId !== undefined && input.nowMs === undefined) {
          const opportunity = this.computeDecisionOpportunity(input.personaId);
          if (opportunity.opportunityId !== input.opportunityId) {
            return rejectChoice("STALE_OPPORTUNITY");
          }
        }
        matched = {
          actionId: input.actionId,
          kind: "acquire",
          label: `取得「${offering.displayName}」（今日余 ${remaining} 份）`,
          targetLocationId: place.placeId,
          sourceId: offering.sourceId,
          remainingStock: remaining,
        };
      } else if (isS5ItemPrimitive && input.actionId.startsWith("wear:")) {
        const itemId = input.actionId.slice("wear:".length);
        if (
          !itemId ||
          itemId.trim() !== itemId ||
          input.targetObjectId !== undefined ||
          input.reservationId !== undefined ||
          (input.targetItemId !== undefined && input.targetItemId !== itemId) ||
          (input.targetLocationId !== undefined && input.targetLocationId !== presence.currentLocationId) ||
          (input.targetSlotId !== undefined && input.targetContainerId !== undefined && input.targetSlotId !== input.targetContainerId)
        ) {
          return rejectChoice("TARGET_REF_MISMATCH");
        }
        if (this.isKillSwitchDisabled("s5_reality_projection")) {
          return rejectChoice("KILL_SWITCH_ACTIVE:s5_reality_projection");
        }
        const item = this.getItemProjection(itemId);
        if (!item || item.lifecycle !== "active") {
          return rejectChoice("UNKNOWN_ITEM");
        }
        if (item.ownerPersonaId && item.ownerPersonaId !== input.personaId) {
          return rejectChoice("FORBIDDEN_ITEM_OWNERSHIP");
        }
        if (item.category !== "wearable" || !item.allowedUses.includes("wear")) {
          return rejectChoice("ACTION_FORBIDDEN_FOR_ITEM");
        }
        const currentlyWorn = this.listAuthorizedItems(input.personaId, { placementType: "actor_worn" });
        if (currentlyWorn.length > 0 || item.placementType === "actor_worn") {
          return rejectChoice("WORN_SLOT_OCCUPIED");
        }
        const suppliedContainerId = input.targetContainerId ?? input.targetSlotId;
        let sourceContainer: WorldContainerRecord | null = null;
        if (item.placementType === "actor_held") {
          if (item.holderPersonaId !== input.personaId) {
            return rejectChoice("FORBIDDEN_ITEM_ACCESS");
          }
          if (suppliedContainerId !== undefined) {
            return rejectChoice("TARGET_REF_MISMATCH");
          }
        } else if (item.placementType === "place_surface" || item.placementType === "container_object") {
          const sourcePlace = item.placeId ? this.getPlace(item.placeId) : null;
          if (!this.isPlaceAuthorizedForActor(sourcePlace, input.personaId)) {
            return rejectChoice("FORBIDDEN_PRIVATE_PLACE");
          }
          if (item.placeId !== presence.currentLocationId) {
            return rejectChoice("ITEM_NOT_AT_LOCATION");
          }
          if (suppliedContainerId !== undefined && suppliedContainerId !== item.containerId) {
            return rejectChoice("TARGET_REF_MISMATCH");
          }
          sourceContainer = item.containerId ? this.getContainer(item.containerId) : null;
          if (sourceContainer) {
            if (!this.isContainerAuthorizedForActor(sourceContainer, input.personaId)) {
              return rejectChoice("FORBIDDEN_CONTAINER_ACCESS");
            }
            if (!sourceContainer.isOpen) {
              return rejectChoice("CONTAINER_CLOSED");
            }
          }
        } else {
          return rejectChoice("ITEM_CONSUMED");
        }
        const checkNow = input.nowMs ?? Date.now();
        this.db
          .prepare(
            "UPDATE item_reservations SET status = 'expired' WHERE world_id = 'default_world' AND item_id = ? AND status = 'active' AND expires_at <= ?",
          )
          .run(itemId, checkNow);
        const activeResv = this.db
          .prepare(
            "SELECT reservation_id FROM item_reservations WHERE world_id = 'default_world' AND item_id = ? AND status = 'active' AND expires_at > ? LIMIT 1",
          )
          .get(itemId, checkNow);
        if (activeResv) {
          return rejectChoice("ITEM_ALREADY_RESERVED");
        }
        if (input.expectedItemRevision !== undefined && item.revision !== input.expectedItemRevision) {
          return rejectChoice("STALE_ITEM_REVISION");
        }
        if (input.expectedPlacementRevision !== undefined && item.placementRevision !== input.expectedPlacementRevision) {
          return rejectChoice("STALE_PLACEMENT_REVISION");
        }
        if (sourceContainer && input.expectedContainerRevision !== undefined && sourceContainer.revision !== input.expectedContainerRevision) {
          return rejectChoice("STALE_CONTAINER_REVISION");
        }
        if (input.opportunityId !== undefined && input.nowMs === undefined) {
          const opportunity = this.computeDecisionOpportunity(input.personaId);
          if (opportunity.opportunityId !== input.opportunityId) {
            return rejectChoice("STALE_OPPORTUNITY");
          }
          const opt = opportunity.allowedTransitions.find(
            (t) =>
              t.actionId === input.actionId &&
              t.kind === "wear" &&
              t.targetItemId === itemId &&
              t.targetContainerId === suppliedContainerId,
          );
          if (!opt) {
            return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
          }
        }
        matched = {
          actionId: input.actionId,
          kind: "wear",
          label: `穿上「${item.name}」`,
          targetLocationId: presence.currentLocationId,
          targetItemId: item.itemId,
          ...(sourceContainer ? { targetContainerId: sourceContainer.containerId, containerRevision: sourceContainer.revision } : {}),
          itemRevision: item.revision,
          placementRevision: item.placementRevision,
        };
      } else if (isS5ItemPrimitive && input.actionId.startsWith("takeoff:")) {
        const itemId = input.actionId.slice("takeoff:".length);
        const targetContainerId = input.targetContainerId?.trim() || input.targetSlotId?.trim();
        if (
          !itemId ||
          itemId.trim() !== itemId ||
          input.targetObjectId !== undefined ||
          input.reservationId !== undefined ||
          (input.targetItemId !== undefined && input.targetItemId !== itemId) ||
          (input.targetLocationId !== undefined && input.targetLocationId !== presence.currentLocationId) ||
          (input.targetSlotId !== undefined && input.targetContainerId !== undefined && input.targetSlotId !== input.targetContainerId)
        ) {
          return rejectChoice("TARGET_REF_MISMATCH");
        }
        if (this.isKillSwitchDisabled("s5_reality_projection")) {
          return rejectChoice("KILL_SWITCH_ACTIVE:s5_reality_projection");
        }
        const item = this.getItemProjection(itemId);
        if (!item || item.lifecycle !== "active") {
          return rejectChoice("UNKNOWN_ITEM");
        }
        if (item.ownerPersonaId && item.ownerPersonaId !== input.personaId) {
          return rejectChoice("FORBIDDEN_ITEM_OWNERSHIP");
        }
        if (!item.allowedUses.includes("takeoff")) {
          return rejectChoice("ACTION_FORBIDDEN_FOR_ITEM");
        }
        if (item.placementType !== "actor_worn" || item.holderPersonaId !== input.personaId) {
          return rejectChoice("ITEM_NOT_WORN");
        }
        if (input.expectedItemRevision !== undefined && item.revision !== input.expectedItemRevision) {
          return rejectChoice("STALE_ITEM_REVISION");
        }
        if (input.expectedPlacementRevision !== undefined && item.placementRevision !== input.expectedPlacementRevision) {
          return rejectChoice("STALE_PLACEMENT_REVISION");
        }
        let targetContainer: WorldContainerRecord | null = null;
        if (targetContainerId) {
          targetContainer = this.getContainer(targetContainerId);
          if (!targetContainer) {
            return rejectChoice("CONTAINER_NOT_FOUND");
          }
          if (targetContainer.placeId !== presence.currentLocationId) {
            return rejectChoice("CONTAINER_NOT_AT_LOCATION");
          }
          if (!this.isContainerAuthorizedForActor(targetContainer, input.personaId)) {
            return rejectChoice("FORBIDDEN_CONTAINER_ACCESS");
          }
          if (!targetContainer.isOpen) {
            return rejectChoice("CONTAINER_CLOSED");
          }
          if (!acceptsType(targetContainer, item.category, item.definitionRef)) {
            return rejectChoice("INVALID_CONTAINER_TYPE");
          }
          if (occupancy(this.db, targetContainer.containerId) >= targetContainer.capacity) {
            return rejectChoice("CONTAINER_FULL");
          }
          if (input.expectedContainerRevision !== undefined && targetContainer.revision !== input.expectedContainerRevision) {
            return rejectChoice("STALE_CONTAINER_REVISION");
          }
        } else {
          const heldCount = this.listAuthorizedItems(input.personaId, { placementType: "actor_held" }).length;
          if (heldCount >= MAX_TAKE_HELD_ITEMS) {
            return rejectChoice("CARRY_CAPACITY_EXCEEDED");
          }
        }
        if (input.opportunityId !== undefined && input.nowMs === undefined) {
          const opportunity = this.computeDecisionOpportunity(input.personaId);
          if (opportunity.opportunityId !== input.opportunityId) {
            return rejectChoice("STALE_OPPORTUNITY");
          }
          const opt = opportunity.allowedTransitions.find(
            (t) =>
              t.actionId === input.actionId &&
              t.kind === "takeoff" &&
              t.targetItemId === itemId &&
              t.targetContainerId === targetContainerId,
          );
          if (!opt) {
            return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
          }
        }
        matched = {
          actionId: input.actionId,
          kind: "takeoff",
          label: targetContainer ? `脱下「${item.name}」放到「${targetContainer.label}」` : `脱下「${item.name}」`,
          targetLocationId: presence.currentLocationId,
          targetItemId: item.itemId,
          ...(targetContainer ? { targetContainerId: targetContainer.containerId, containerRevision: targetContainer.revision } : {}),
          itemRevision: item.revision,
          placementRevision: item.placementRevision,
        };
      } else if (isS5ItemPrimitive && input.actionId.startsWith("craft:")) {
        const recipeRef = input.actionId.slice("craft:".length);
        if (
          !recipeRef ||
          recipeRef.trim() !== recipeRef ||
          input.targetObjectId !== undefined ||
          input.targetItemId !== undefined ||
          input.targetContainerId !== undefined ||
          input.targetSlotId !== undefined ||
          input.reservationId !== undefined ||
          (input.targetLocationId !== undefined && input.targetLocationId !== presence.currentLocationId)
        ) {
          return rejectChoice("TARGET_REF_MISMATCH");
        }
        if (this.isKillSwitchDisabled("s5_reality_projection")) {
          return rejectChoice("KILL_SWITCH_ACTIVE:s5_reality_projection");
        }
        const recipe = resolveAbundanceRecipe(recipeRef);
        if (!recipe) {
          return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
        }
        const kitchenPlaceId =
          recipe.placeId === "kitchen" ? this.resolveKitchenPlaceId(input.personaId) : recipe.placeId;
        if (presence.currentLocationId !== kitchenPlaceId) {
          return rejectChoice("ACTION_FORBIDDEN_AT_LOCATION");
        }
        const place = this.getPlace(presence.currentLocationId);
        if (!place || place.isPrivate || !this.isPlaceAuthorizedForActor(place, input.personaId)) {
          return rejectChoice("FORBIDDEN_PRIVATE_PLACE");
        }
        const checkNow = input.nowMs ?? Date.now();
        const candidates = findCraftIngredientCandidates(this.db, this, input.personaId, recipe, checkNow);
        if (candidates.length === 0) {
          return rejectChoice("MISSING_INGREDIENTS");
        }
        const ingItem = candidates[0]!;
        const heldCountRow = this.db
          .prepare(
            "SELECT COUNT(*) as cnt FROM item_placements WHERE world_id = 'default_world' AND placement_type = 'actor_held' AND holder_persona_id = ?",
          )
          .get(input.personaId) as { cnt?: number } | undefined;
        const postDeductHeld =
          Number(heldCountRow?.cnt ?? 0) -
          (ingItem.placementType === "actor_held" && ingItem.quantity <= 1 ? 1 : 0);
        if (postDeductHeld >= MAX_ACQUIRE_HELD_ITEMS) {
          const counterCandidates = this.listAuthorizedContainers(input.personaId, { placeId: kitchenPlaceId })
            .filter(
              (c) =>
                c.isOpen &&
                c.containerKind === "place_surface" &&
                !c.containerId.endsWith(":washing") &&
                acceptsType(c, recipe.outputCategory, recipe.outputDefRef) &&
                occupancy(this.db, c.containerId) < c.capacity,
            )
            .sort((a, b) => {
              const aPref = a.containerId.endsWith(":kitchen") ? 0 : 1;
              const bPref = b.containerId.endsWith(":kitchen") ? 0 : 1;
              if (aPref !== bPref) return aPref - bPref;
              return a.containerId.localeCompare(b.containerId);
            });
          if (counterCandidates.length === 0) {
            return rejectChoice("CARRY_CAPACITY_EXCEEDED");
          }
        }
        if (input.opportunityId !== undefined && input.nowMs === undefined) {
          const opportunity = this.computeDecisionOpportunity(input.personaId);
          if (opportunity.opportunityId !== input.opportunityId) {
            return rejectChoice("STALE_OPPORTUNITY");
          }
          const opt = opportunity.allowedTransitions.find(
            (t) =>
              t.kind === "craft" &&
              (t.actionId === input.actionId || t.actionId === `craft:${recipe.recipeId}`),
          );
          if (!opt) {
            return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
          }
        }
        matched = {
          actionId: input.actionId,
          kind: "craft",
          label: recipe.displayName === recipe.outputName ? `制作「${recipe.displayName}」` : `${recipe.displayName}（产出「${recipe.outputName}」）`,
          targetLocationId: kitchenPlaceId,
        };
      } else if (isS5ItemPrimitive) {
        const parsed = /^(observe|reserve|release|take|place|use:[a-z_]+):(.+)$/.exec(input.actionId);
        if (!parsed || parsed[2].trim() !== parsed[2]) return rejectChoice("TARGET_REF_MISMATCH");
        const [, primitive, suffix] = parsed;
        const kind = (primitive.startsWith("use:") ? "use" : primitive) as AllowedTransition["kind"];
        const supplied = kind === "release" ? input.reservationId : kind === "observe" ? input.targetItemId ?? input.targetContainerId : input.targetItemId;
        const containerId = input.targetContainerId ?? input.targetSlotId;
        if ((supplied !== undefined && supplied !== suffix) || input.targetObjectId !== undefined ||
            (input.targetLocationId !== undefined && input.targetLocationId !== presence.currentLocationId) ||
            (input.targetSlotId !== undefined && input.targetContainerId !== undefined && input.targetSlotId !== input.targetContainerId)) {
          return rejectChoice("TARGET_REF_MISMATCH");
        }
        const projected = !this.isKillSwitchDisabled("s5_reality_projection");
        const item = this.getItemProjection(suffix);
        const legacy = item?.legacyObjectId === "obj:short-story-book" && item.itemId === "item:short-story-book";
        // The legacy migration and fenced reservation APIs predate actor projection. Keep
        // their detailed rejection codes, but never synthesize a new household choice.
        const reservation = kind === "reserve" || kind === "release";
        // A legacy container/place observation must not expose an installed item after
        // projection is switched off. Include both the original slot and current placement.
        if (!projected && !legacy && kind !== "release") {
          const legacyObservation = kind === "observe" && !item && !this.db.prepare(`
            SELECT 1 FROM item_ledger l JOIN item_placements p
              ON p.world_id = l.world_id AND p.item_id = l.item_id
            WHERE l.world_id = 'default_world' AND l.primitive = 'install'
              AND (l.to_ref = ? OR p.container_id = ? OR p.place_id = ?) LIMIT 1
          `).get(suffix, suffix, suffix);
          if (!legacyObservation) return rejectChoice("KILL_SWITCH_ACTIVE:s5_reality_projection");
        }
        if (kind === "reserve" && !legacy) return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
        if (kind === "reserve" && item && !item.allowedUses.includes("take")) return rejectChoice("ITEM_FIXED");
        if (item && kind !== "place" && containerId !== undefined && containerId !== item.containerId) return rejectChoice("TARGET_REF_MISMATCH");
        if (item && (kind === "place" || kind === "take" || kind === "use") && input.quantity !== undefined && input.quantity !== item.quantity) {
          return rejectChoice("INVALID_QUANTITY");
        }
        if (projected && !reservation) {
          const place = this.getPlace(presence.currentLocationId);
          if (!place) return rejectChoice("FORBIDDEN_PRIVATE_PLACE");
          const opportunity = requiresChoice ? this.computeDecisionOpportunity(input.personaId) : undefined;
          const options = opportunity?.allowedTransitions ??
            this.itemTransitions(presence, place, Date.now(), kind === "take" ? input.reservationId : undefined);
          matched = options.find(t =>
            t.actionId === input.actionId && t.kind === kind && t.targetItemId === input.targetItemId &&
            t.targetContainerId === containerId && (!requiresChoice || t.targetLocationId === input.targetLocationId));
          if (!matched) return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
          if (matched.itemRevision !== input.expectedItemRevision) return rejectChoice("STALE_ITEM_REVISION");
          if (matched.placementRevision !== input.expectedPlacementRevision) return rejectChoice("STALE_PLACEMENT_REVISION");
          if (matched.containerRevision !== input.expectedContainerRevision) return rejectChoice("STALE_CONTAINER_REVISION");
          if (opportunity && opportunity.opportunityId !== input.opportunityId) return rejectChoice("STALE_OPPORTUNITY");
        } else {
          matched = {actionId: input.actionId, kind, label: input.actionId, targetItemId: input.targetItemId, targetContainerId: containerId};
        }
      } else {
        if (input.targetItemId !== undefined || input.targetContainerId !== undefined || input.targetSlotId !== undefined) {
          return rejectChoice("TARGET_REF_MISMATCH");
        }
        const opportunity = this.computeDecisionOpportunity(input.personaId);
        matched = opportunity.allowedTransitions.find(
          (t) =>
            t.actionId === input.actionId &&
            (!input.targetLocationId || t.targetLocationId === input.targetLocationId) &&
            (!input.targetObjectId || t.targetObjectId === input.targetObjectId),
        );
      }
      if (!matched) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          input.actionId,
          "FORBIDDEN_OR_UNKNOWN_TRANSITION",
          forgedAttemptIgnored,
        );
      }

      // Neither a caller-supplied timestamp nor a previously issued option can grant daylight.
      const now = genericRead || input.actionId.startsWith("use:read:") ? Date.now() : input.nowMs ?? Date.now();
      const nextToken = newToken("fact");
      const preRevision = this.getRevision();
      const postRevision = preRevision + 1;

      // Zero kernel substitution: rest / no_action never fabricates an activity.
      if (matched.kind === "no_action" || matched.kind === "rest") {
        const nextPosture: ActorPosture =
          matched.kind === "rest" ? "resting" : presence.posture;
        if (matched.kind === "rest") {
          this.applyActorNeedsDeltaInTx(input.personaId, now, { fatigueDelta: -25, moodDelta: 5 });
        }
        this.db
          .prepare(
            `UPDATE actor_presence SET posture = ?, fact_token = ?, updated_at = ? WHERE persona_id = ?`,
          )
          .run(nextPosture, nextToken, now, input.personaId);
        const receipt: CommitReceipt = {
          receiptId: newToken("rcpt"),
          personaId: input.personaId,
          idempotencyKey: input.idempotencyKey,
          actionId: matched.actionId,
          accepted: true,
          replayed: false,
          reasonCode: matched.kind === "rest" ? "REST_COMMITTED" : "NO_ACTION_COMMITTED",
          authorityDelta: 1,
          factToken: nextToken,
          authorityEpoch: presence.authorityEpoch,
          runtimeGeneration: presence.runtimeGeneration,
          forgedAttemptIgnored,
          createdAt: now,
        };
        this.saveReceipt(receipt, payloadDigest);
        this.queueInvalidation(
          input.personaId,
          nextToken,
          matched.kind === "rest" ? "rest_committed" : "no_action_committed",
        );
        return receipt;
      }

      let nextLocationId = presence.currentLocationId;
      let nextPosture: ActorPosture = presence.posture;
      let eventKind = "activity_completed";
      let summary = matched.label;
      let updatedObject: WorldObject | undefined;
      let updatedPlace: WorldPlace | undefined;
      let acquiredItemId: string | undefined;
      let acquiredFromSourceId: string | undefined;
      let acquiredServings = 0;
      let craftedItemId: string | undefined;
      let craftedFromRef: string | undefined;
      let craftedToRef: string | undefined;
      let craftedContainerId: string | undefined;
      let craftedServings = 0;
      let woreItemId: string | undefined;
      let woreFromRef: string | undefined;
      let woreContainerId: string | undefined;
      let tookOffItemId: string | undefined;
      let tookOffToRef: string | undefined;
      let tookOffContainerId: string | undefined;
      let consumedItemProj: WorldItemProjection | undefined;
      let ledgerQuantityDelta = 0;
      const resolvedEventId = newToken("evt");

      if (matched.kind === "move" && matched.targetLocationId) {
        const dest = this.getPlace(matched.targetLocationId);
        if (
          !dest ||
          dest.isPrivate ||
          (dest.scope === "residence" &&
            dest.ownerPersonaId &&
            dest.ownerPersonaId !== input.personaId)
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_OR_UNKNOWN_TARGET",
            forgedAttemptIgnored,
          );
        }
        const originPlace = this.getPlace(presence.currentLocationId);
        nextLocationId = dest.placeId;
        nextPosture = "walking";
        eventKind = "presence_moved";
        summary = `移动至「${dest.name}」`;
        if (
          !this.isKillSwitchDisabled("s5_reality_projection") &&
          originPlace &&
          !isOutdoorOrTownOpenPlace(originPlace) &&
          isOutdoorOrTownOpenPlace(dest)
        ) {
          const weather = evaluateWorldWeather(now, { db: this.db });
          const wornItems = this.listAuthorizedItems(input.personaId, { placementType: "actor_worn" });
          const heldItems = this.listAuthorizedItems(input.personaId, { placementType: "actor_held" });
          const outingEffects = evaluateOutingWeatherEffect(weather, wornItems, heldItems);
          if (outingEffects.length > 0) {
            summary = `移动至「${dest.name}」（${outingEffects.join("；")}）`;
          }
        }
        this.upsertKnowledge(
          input.personaId,
          `place:${dest.placeId}`,
          `已亲自到达「${dest.name}」`,
          "observed",
          nextToken,
        );
      } else if (matched.kind === "interact") {
        const targetObjectId =
          matched.targetObjectId ?? matched.actionId.replace(/^interact:/, "");
        const obj = this.getObjectRaw(targetObjectId);
        const objPlace = obj ? this.getPlace(obj.placeId) : null;
        if (
          !obj ||
          !objPlace ||
          objPlace.isPrivate ||
          obj.placeId !== presence.currentLocationId
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_OR_UNKNOWN_TRANSITION",
            forgedAttemptIgnored,
          );
        }
        const activeFacilityPause = this.db
          .prepare(
            `SELECT event_id FROM world_events
             WHERE world_id = 'default_world'
               AND event_kind = 'facility_pause'
               AND target_ref = ?
               AND status = 'active'
               AND starts_at <= ?
               AND expires_at > ?
             LIMIT 1`,
          )
          .get(obj.objectId, now, now) as { event_id?: string } | undefined;
        if (activeFacilityPause) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FACILITY_PAUSED",
            forgedAttemptIgnored,
          );
        }
        const sanitizedNote = sanitizeBoundedNote(input.note, 120);
        const nextStateText =
          sanitizedNote || `刚刚被${input.personaId}照料/互动过`.slice(0, 120);
        this.db
          .prepare(
            `UPDATE world_objects
             SET state_text = ?, interaction_count = interaction_count + 1, last_interacted_by = ?, last_interacted_at = ?
             WHERE object_id = ?`,
          )
          .run(nextStateText, input.personaId, now, obj.objectId);
        updatedObject = this.getObjectRaw(obj.objectId) ?? undefined;
        nextPosture = "organizing";
        eventKind = "object_interacted";
        summary = `在「${objPlace.name}」与「${obj.name}」互动`;
        this.upsertKnowledge(
          input.personaId,
          `object:${obj.objectId}`,
          `在「${objPlace.name}」与「${obj.name}」互动`,
          "observed",
          nextToken,
        );
      } else if (matched.kind === "evolve") {
        if (this.isKillSwitchDisabled("world_evolution")) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "KILL_SWITCH_ACTIVE:world_evolution",
            forgedAttemptIgnored,
          );
        }
        const targetPlaceId = matched.actionId.replace(/^evolve:/, "");
        const place = this.getPlace(targetPlaceId);
        if (!place || place.isPrivate || place.placeId !== presence.currentLocationId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_OR_UNKNOWN_TRANSITION",
            forgedAttemptIgnored,
          );
        }
        const sanitizedNote = sanitizeBoundedNote(input.note, 120);
        if (!sanitizedNote) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "INVALID_EVOLVE_NOTE",
            forgedAttemptIgnored,
          );
        }
        const cleanedBase = place.description
          .replace(/\s*\[近期变化:[^\]]*\]/g, "")
          .trim();
        const boundedNote = sanitizedNote.replace(/[\[\]]/g, (ch) =>
          ch === "[" ? "【" : "】",
        );
        const wrapperOverhead = " [近期变化: ]".length;
        const maxBaseLen = 220 - wrapperOverhead - 1;
        const safeBase = cleanedBase.slice(0, maxBaseLen).trim();
        const remainingForNote = Math.min(
          120,
          Math.max(1, 220 - safeBase.length - wrapperOverhead),
        );
        const finalNote = boundedNote.slice(0, remainingForNote).trim();
        const nextDescription = `${safeBase} [近期变化: ${finalNote}]`;

        this.db
          .prepare(`UPDATE world_places SET description = ? WHERE place_id = ?`)
          .run(nextDescription, place.placeId);
        updatedPlace = this.getPlace(place.placeId) ?? undefined;
        nextPosture = "organizing";
        eventKind = "place_evolved";
        summary = `在「${place.name}」布置了角落`;
        this.upsertKnowledge(
          input.personaId,
          `place:${place.placeId}`,
          `亲自布置了「${place.name}」`,
          "observed",
          nextToken,
        );
      } else if (matched.kind === "observe") {
        const targetRef = input.actionId.slice("observe:".length).trim();
        if (!targetRef || targetRef === "private-storage" || targetRef.startsWith("slot:private-storage")) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_PRIVATE_PLACE",
            forgedAttemptIgnored,
          );
        }
        const placeTarget = this.getPlace(targetRef);
        const containerTarget = this.getContainer(targetRef);
        const itemTarget = this.getItemProjection(targetRef);

        if (placeTarget) {
          if (!this.isPlaceAuthorizedForActor(placeTarget, input.personaId)) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "FORBIDDEN_PRIVATE_PLACE",
              forgedAttemptIgnored,
            );
          }
          if (placeTarget.placeId !== presence.currentLocationId) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "TARGET_NOT_AT_LOCATION",
              forgedAttemptIgnored,
            );
          }
          const itemsHere = this.listAuthorizedItems(input.personaId, {
            placeId: placeTarget.placeId,
          });
          const obsSnap = {
            kind: "place",
            placeId: placeTarget.placeId,
            items: itemsHere.map((it) => ({
              itemId: it.itemId,
              name: it.name,
              quantity: it.quantity,
              revision: it.revision,
            })),
          };
          this.db
            .prepare(
              `INSERT INTO item_observations (
                 persona_id, target_ref, observed_revision, status, snapshot_json, evidence_id, observed_at
               ) VALUES (?, ?, ?, 'observed', ?, NULL, ?)
               ON CONFLICT(persona_id, target_ref) DO UPDATE SET
                 observed_revision = excluded.observed_revision,
                 status = 'observed',
                 snapshot_json = excluded.snapshot_json,
                 observed_at = excluded.observed_at`,
            )
            .run(input.personaId, targetRef, postRevision, JSON.stringify(obsSnap), now);
          eventKind = "target_observed";
          summary = `观察了「${placeTarget.name}」`;
        } else if (containerTarget) {
          const cPlace = this.getPlace(containerTarget.placeId);
          if (!this.isPlaceAuthorizedForActor(cPlace, input.personaId)) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "FORBIDDEN_PRIVATE_PLACE",
              forgedAttemptIgnored,
            );
          }
          if (
            containerTarget.accessPolicy === "owner_only" &&
            containerTarget.ownerPersonaId !== input.personaId
          ) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "FORBIDDEN_CONTAINER_ACCESS",
              forgedAttemptIgnored,
            );
          }
          if (containerTarget.placeId !== presence.currentLocationId) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "CONTAINER_NOT_AT_LOCATION",
              forgedAttemptIgnored,
            );
          }
          if (!this.isContainerAuthorizedForActor(containerTarget, input.personaId)) return rejectChoice("FORBIDDEN_CONTAINER_ACCESS");
          if (!containerTarget.isOpen) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "CONTAINER_CLOSED",
              forgedAttemptIgnored,
            );
          }
          if (
            input.expectedContainerRevision !== undefined &&
            containerTarget.revision !== input.expectedContainerRevision
          ) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "STALE_CONTAINER_REVISION",
              forgedAttemptIgnored,
            );
          }
          const rawItemsInContainer = this.db
            .prepare(
              `SELECT wi.*, idf.display_name, idf.category, idf.allowed_uses_json,
                      ip.placement_type, ip.holder_persona_id, ip.place_id, ip.container_id, ip.slot_id,
                      ip.revision AS placement_revision, ip.updated_at AS ip_updated_at
               FROM world_items wi
               JOIN item_placements ip ON ip.world_id = wi.world_id AND ip.item_id = wi.item_id
               LEFT JOIN item_definitions idf ON idf.type_id = wi.definition_ref
               WHERE wi.world_id = 'default_world'
                 AND wi.lifecycle = 'active'
                 AND (ip.container_id = ? OR ip.slot_id = ?)
                 AND ip.placement_type IN ('place_surface', 'container_object')
                 AND (wi.owner_persona_id IS NULL OR wi.owner_persona_id = ?)
               ORDER BY wi.item_id`,
            )
            .all(containerTarget.containerId, containerTarget.containerId, input.personaId) as Array<
            Record<string, unknown>
          >;
          const mappedItems = rawItemsInContainer.map((r) => this.mapItemProjectionRow(r));
          const obsSnap = {
            kind: "container",
            containerId: containerTarget.containerId,
            placeId: containerTarget.placeId,
            isEmpty: mappedItems.length === 0,
            items: mappedItems.map((it) => ({
              itemId: it.itemId,
              name: it.name,
              quantity: it.quantity,
              revision: it.revision,
            })),
          };
          this.db
            .prepare(
              `INSERT INTO item_observations (
                 persona_id, target_ref, observed_revision, status, snapshot_json, evidence_id, observed_at
               ) VALUES (?, ?, ?, 'observed', ?, NULL, ?)
               ON CONFLICT(persona_id, target_ref) DO UPDATE SET
                 observed_revision = excluded.observed_revision,
                 status = 'observed',
                 snapshot_json = excluded.snapshot_json,
                 observed_at = excluded.observed_at`,
            )
            .run(
              input.personaId,
              containerTarget.containerId,
              containerTarget.revision,
              JSON.stringify(obsSnap),
              now,
            );
          for (const it of mappedItems) {
            this.db
              .prepare(
                `INSERT INTO item_observations (
                   persona_id, target_ref, observed_revision, status, snapshot_json, evidence_id, observed_at
                 ) VALUES (?, ?, ?, 'observed', ?, NULL, ?)
                 ON CONFLICT(persona_id, target_ref) DO UPDATE SET
                   observed_revision = excluded.observed_revision,
                   status = 'observed',
                   snapshot_json = excluded.snapshot_json,
                   observed_at = excluded.observed_at`,
              )
              .run(
                input.personaId,
                it.itemId,
                it.revision,
                JSON.stringify({
                  kind: "item",
                  itemId: it.itemId,
                  name: it.name,
                  containerId: containerTarget.containerId,
                  placeId: containerTarget.placeId,
                  stateText: it.stateText,
                }),
                now,
              );
          }
          eventKind = "target_observed";
          summary =
            mappedItems.length === 0
              ? `查看了「${containerTarget.label}」，里面是空的`
              : `查看了「${containerTarget.label}」，看到了${mappedItems.map((i) => i.name).join("、")}`;
        } else if (itemTarget) {
          if (itemTarget.ownerPersonaId && itemTarget.ownerPersonaId !== input.personaId) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "FORBIDDEN_ITEM_ACCESS",
              forgedAttemptIgnored,
            );
          }
          if (itemTarget.placementType === "actor_held" || itemTarget.placementType === "actor_worn") {
            if (itemTarget.holderPersonaId !== input.personaId) {
              return this.failReceipt(
                presence,
                input.idempotencyKey,
                input.actionId,
                "FORBIDDEN_ITEM_ACCESS",
                forgedAttemptIgnored,
              );
            }
          } else {
            const iPlace = itemTarget.placeId ? this.getPlace(itemTarget.placeId) : null;
            if (!this.isPlaceAuthorizedForActor(iPlace, input.personaId)) {
              return this.failReceipt(
                presence,
                input.idempotencyKey,
                input.actionId,
                "FORBIDDEN_PRIVATE_PLACE",
                forgedAttemptIgnored,
              );
            }
            if (itemTarget.containerId) {
              const iCont = this.getContainer(itemTarget.containerId);
              if (iCont && !this.isContainerAuthorizedForActor(iCont, input.personaId)) {
                return this.failReceipt(
                  presence,
                  input.idempotencyKey,
                  input.actionId,
                  "FORBIDDEN_CONTAINER_ACCESS",
                  forgedAttemptIgnored,
                );
              }
              if (iCont && iCont.containerKind === "container_object" && !iCont.isOpen) {
                return this.failReceipt(
                  presence,
                  input.idempotencyKey,
                  input.actionId,
                  "CONTAINER_CLOSED",
                  forgedAttemptIgnored,
                );
              }
            }
            if (itemTarget.placeId !== presence.currentLocationId) {
              return this.failReceipt(
                presence,
                input.idempotencyKey,
                input.actionId,
                "ITEM_NOT_AT_LOCATION",
                forgedAttemptIgnored,
              );
            }
          }
          if (
            input.expectedItemRevision !== undefined &&
            itemTarget.revision !== input.expectedItemRevision
          ) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "STALE_ITEM_REVISION",
              forgedAttemptIgnored,
            );
          }
          const obsSnap = {
            kind: "item",
            itemId: itemTarget.itemId,
            name: itemTarget.name,
            placementType: itemTarget.placementType,
            placeId: itemTarget.placeId,
            containerId: itemTarget.containerId,
            stateText: itemTarget.stateText,
          };
          this.db
            .prepare(
              `INSERT INTO item_observations (
                 persona_id, target_ref, observed_revision, status, snapshot_json, evidence_id, observed_at
               ) VALUES (?, ?, ?, 'observed', ?, NULL, ?)
               ON CONFLICT(persona_id, target_ref) DO UPDATE SET
                 observed_revision = excluded.observed_revision,
                 status = 'observed',
                 snapshot_json = excluded.snapshot_json,
                 observed_at = excluded.observed_at`,
            )
            .run(input.personaId, itemTarget.itemId, itemTarget.revision, JSON.stringify(obsSnap), now);
          eventKind = "target_observed";
          summary = `观察了「${itemTarget.name}」`;
        } else {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "UNKNOWN_TARGET",
            forgedAttemptIgnored,
          );
        }
      } else if (matched.kind === "reserve") {
        const itemId = (input.targetItemId || input.actionId.slice("reserve:".length)).trim();
        if (
          input.quantity !== undefined &&
          (!Number.isInteger(input.quantity) || input.quantity <= 0)
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "INVALID_QUANTITY",
            forgedAttemptIgnored,
          );
        }
        const item = this.getItemProjection(itemId);
        if (!item || item.lifecycle !== "active") {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "UNKNOWN_TARGET",
            forgedAttemptIgnored,
          );
        }
        if (item.revision !== input.expectedItemRevision) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_ITEM_REVISION",
            forgedAttemptIgnored,
          );
        }
        if (
          item.placementRevision !== input.expectedPlacementRevision
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_PLACEMENT_REVISION",
            forgedAttemptIgnored,
          );
        }
        if (item.ownerPersonaId && item.ownerPersonaId !== input.personaId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_ITEM_ACCESS",
            forgedAttemptIgnored,
          );
        }
        if (item.placementType === "actor_held" && item.holderPersonaId !== input.personaId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ITEM_ALREADY_HELD",
            forgedAttemptIgnored,
          );
        }
        if (item.placeId) {
          const iPlace = this.getPlace(item.placeId);
          if (!this.isPlaceAuthorizedForActor(iPlace, input.personaId)) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "FORBIDDEN_PRIVATE_PLACE",
              forgedAttemptIgnored,
            );
          }
        }
        if (item.containerId) {
          const cont = this.getContainer(item.containerId);
          if (cont && !this.isContainerAuthorizedForActor(cont, input.personaId)) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "FORBIDDEN_CONTAINER_ACCESS",
              forgedAttemptIgnored,
            );
          }
        }
        const rejectReservation = (reason: string) =>
          this.failReceipt(presence, input.idempotencyKey, input.actionId, reason, forgedAttemptIgnored);
        if (item.placeId !== presence.currentLocationId) return rejectReservation("ITEM_NOT_AT_LOCATION");
        if (!input.activityId?.trim()) return rejectReservation("RESERVATION_ACTIVITY_REQUIRED");
        if (item.containerId) {
          const source = this.getContainer(item.containerId);
          if (!source || source.placeId !== item.placeId ||
              (input.targetContainerId && source.containerId !== input.targetContainerId)) {
            return rejectReservation("CONTAINER_NOT_AT_LOCATION");
          }
          if (!source.isOpen) return rejectReservation("CONTAINER_CLOSED");
          if (source.revision !== input.expectedContainerRevision) return rejectReservation("STALE_CONTAINER_REVISION");
        }
        if (input.reservationTtlMs !== undefined && (!Number.isSafeInteger(input.reservationTtlMs) || input.reservationTtlMs <= 0)) {
          return rejectReservation("INVALID_RESERVATION_TTL");
        }
        const reqQty = input.quantity ?? 1;
        if (reqQty > item.quantity) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "INSUFFICIENT_ITEM_QUANTITY",
            forgedAttemptIgnored,
          );
        }
        // Expire any stale active reservations on this item
        this.db
          .prepare(
            "UPDATE item_reservations SET status = 'expired' WHERE world_id = 'default_world' AND item_id = ? AND status = 'active' AND expires_at <= ?",
          )
          .run(itemId, now);
        const activeConflict = this.db
          .prepare(
            "SELECT * FROM item_reservations WHERE world_id = 'default_world' AND item_id = ? AND status = 'active' AND expires_at > ? LIMIT 1",
          )
          .get(itemId, now) as Record<string, unknown> | undefined;
        if (activeConflict) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ITEM_ALREADY_RESERVED",
            forgedAttemptIgnored,
          );
        }
        const ttlMs = Math.max(
          1,
          Math.min(30 * 60 * 1000, Math.floor(input.reservationTtlMs ?? 15 * 60 * 1000)),
        );
        const resvId = input.reservationId?.trim() || newToken("resv");
        const fenceToken = newToken("fence");
        const holderActId = input.activityId.trim();
        this.db
          .prepare(
            `INSERT INTO item_reservations (
               reservation_id, world_id, item_id, holder_activity_id, persona_id, quantity, expires_at, fence_token, status
             ) VALUES (?, 'default_world', ?, ?, ?, ?, ?, ?, 'active')`,
          )
          .run(resvId, itemId, holderActId, input.personaId, reqQty, now + ttlMs, fenceToken);
        eventKind = "item_reserved";
        summary = `预留了「${item.name}」`;
      } else if (matched.kind === "release") {
        const resvId = (input.reservationId || input.actionId.slice("release:".length)).trim();
        const resvRow = this.db
          .prepare("SELECT * FROM item_reservations WHERE reservation_id = ?")
          .get(resvId) as Record<string, unknown> | undefined;
        if (!resvRow) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "RESERVATION_NOT_FOUND",
            forgedAttemptIgnored,
          );
        }
        if (String(resvRow.persona_id) !== input.personaId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "RESERVATION_FENCE_MISMATCH",
            forgedAttemptIgnored,
          );
        }
        if (String(resvRow.status) === "active" && Number(resvRow.expires_at) <= now) {
          this.db
            .prepare("UPDATE item_reservations SET status = 'expired' WHERE reservation_id = ?")
            .run(resvId);
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "RESERVATION_EXPIRED",
            forgedAttemptIgnored,
          );
        }
        if (String(resvRow.status) !== "active") {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            String(resvRow.status) === "expired" ? "RESERVATION_EXPIRED" : "RESERVATION_NOT_ACTIVE",
            forgedAttemptIgnored,
          );
        }
        if (resvRow.holder_activity_id !== input.activityId?.trim()) {
          return this.failReceipt(presence, input.idempotencyKey, input.actionId, "RESERVATION_FENCE_MISMATCH", forgedAttemptIgnored);
        }
        const relRes = this.db
          .prepare("UPDATE item_reservations SET status = 'released' WHERE reservation_id = ? AND status = 'active'")
          .run(resvId);
        if (Number(relRes.changes) !== 1) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "RESERVATION_FENCE_MISMATCH",
            forgedAttemptIgnored,
          );
        }
        eventKind = "item_reservation_released";
        summary = `释放了物品预留 ${resvId}`;
      } else if (matched.kind === "take") {
        const itemId = (input.targetItemId || input.actionId.slice("take:".length)).trim();
        if (
          input.quantity !== undefined &&
          (!Number.isInteger(input.quantity) || input.quantity <= 0)
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "INVALID_QUANTITY",
            forgedAttemptIgnored,
          );
        }
        const item = this.getItemProjection(itemId);
        if (!item || item.lifecycle !== "active") {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "UNKNOWN_ITEM",
            forgedAttemptIgnored,
          );
        }
        if (item.revision !== input.expectedItemRevision) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_ITEM_REVISION",
            forgedAttemptIgnored,
          );
        }
        if (
          item.placementRevision !== input.expectedPlacementRevision
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_PLACEMENT_REVISION",
            forgedAttemptIgnored,
          );
        }
        if (item.placementType === "actor_held") {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ITEM_ALREADY_HELD",
            forgedAttemptIgnored,
          );
        }
        if (item.placementType === "consumed") {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ITEM_CONSUMED",
            forgedAttemptIgnored,
          );
        }
        if (item.ownerPersonaId && item.ownerPersonaId !== input.personaId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_ITEM_OWNERSHIP",
            forgedAttemptIgnored,
          );
        }
        const sourcePlace = item.placeId ? this.getPlace(item.placeId) : null;
        if (!this.isPlaceAuthorizedForActor(sourcePlace, input.personaId)) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_PRIVATE_PLACE",
            forgedAttemptIgnored,
          );
        }
        if (item.placeId !== presence.currentLocationId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ITEM_NOT_AT_LOCATION",
            forgedAttemptIgnored,
          );
        }
        const sourceContainerId = item.containerId || item.slotId;
        const sourceContainer = sourceContainerId ? this.getContainer(sourceContainerId) : null;
        if (sourceContainer) {
          if (!this.isContainerAuthorizedForActor(sourceContainer, input.personaId)) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "FORBIDDEN_CONTAINER_ACCESS",
              forgedAttemptIgnored,
            );
          }
          if (!sourceContainer.isOpen) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "CONTAINER_CLOSED",
              forgedAttemptIgnored,
            );
          }
          if (
            sourceContainer.revision !== input.expectedContainerRevision
          ) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "STALE_CONTAINER_REVISION",
              forgedAttemptIgnored,
            );
          }
        }
        if (!item.allowedUses.includes("take") || !item.allowedUses.includes("place")) return rejectChoice("ITEM_FIXED");
        if (sourceContainerId && (!sourceContainer || sourceContainer.placeId !== item.placeId)) return rejectChoice("INVALID_PLACEMENT");
        // Expire stale reservations first, then validate active/requested reservation
        this.db
          .prepare(
            "UPDATE item_reservations SET status = 'expired' WHERE world_id = 'default_world' AND item_id = ? AND status = 'active' AND expires_at <= ?",
          )
          .run(itemId, now);
        if (input.reservationId) {
          const reqResv = this.db
            .prepare("SELECT * FROM item_reservations WHERE reservation_id = ?")
            .get(input.reservationId) as Record<string, unknown> | undefined;
          if (
            !reqResv ||
            String(reqResv.item_id) !== itemId ||
            String(reqResv.persona_id) !== input.personaId ||
            reqResv.holder_activity_id !== input.activityId?.trim()
          ) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "RESERVATION_FENCE_MISMATCH",
              forgedAttemptIgnored,
            );
          }
          if (String(reqResv.status) === "expired" || Number(reqResv.expires_at) <= now) {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "RESERVATION_EXPIRED",
              forgedAttemptIgnored,
            );
          }
          if (String(reqResv.status) !== "active") {
            return this.failReceipt(
              presence,
              input.idempotencyKey,
              input.actionId,
              "RESERVATION_FENCE_MISMATCH",
              forgedAttemptIgnored,
            );
          }
        }
        const activeResv = this.db
          .prepare(
            "SELECT * FROM item_reservations WHERE world_id = 'default_world' AND item_id = ? AND status = 'active' AND expires_at > ? LIMIT 1",
          )
          .get(itemId, now) as Record<string, unknown> | undefined;
        if (activeResv && activeResv.reservation_id !== input.reservationId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ITEM_ALREADY_RESERVED",
            forgedAttemptIgnored,
          );
        }
        const heldCountRow = this.db
          .prepare(
            "SELECT COUNT(*) as cnt FROM item_placements WHERE world_id = 'default_world' AND placement_type = 'actor_held' AND holder_persona_id = ?",
          )
          .get(input.personaId) as Record<string, unknown>;
        if (Number(heldCountRow?.cnt ?? 0) >= 3) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "CARRY_CAPACITY_EXCEEDED",
            forgedAttemptIgnored,
          );
        }

        // CAS updates
        const placeUpd = this.db
          .prepare(
            `UPDATE item_placements
             SET placement_type = 'actor_held', holder_persona_id = ?, place_id = NULL, container_id = NULL, slot_id = NULL,
                 revision = revision + 1, updated_at = ?
             WHERE world_id = 'default_world' AND item_id = ? AND revision = ? AND placement_type != 'actor_held'`,
          )
          .run(input.personaId, now, itemId, item.placementRevision);
        if (Number(placeUpd.changes) !== 1) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_PLACEMENT_REVISION",
            forgedAttemptIgnored,
          );
        }
        const itemUpd = this.db
          .prepare(
            "UPDATE world_items SET revision = revision + 1, updated_at = ? WHERE item_id = ? AND world_id = 'default_world' AND revision = ?",
          )
          .run(now, itemId, item.revision);
        if (Number(itemUpd.changes) !== 1) {
          throw new Error("CAS_ITEM_CONFLICT");
        }
        if (sourceContainer) {
          const contUpd = this.db
            .prepare(
              "UPDATE world_containers SET revision = revision + 1 WHERE container_id = ? AND world_id = 'default_world' AND revision = ?",
            )
            .run(sourceContainer.containerId, sourceContainer.revision);
          if (Number(contUpd.changes) !== 1) {
            throw new Error("CAS_CONTAINER_CONFLICT");
          }
          this.db
            .prepare(
              "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed' AND observed_revision < ?",
            )
            .run(sourceContainer.containerId, sourceContainer.revision + 1);
        }
        this.db
          .prepare(
            "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed' AND observed_revision < ?",
          )
          .run(itemId, item.revision + 1);
        if (activeResv) {
          this.db
            .prepare("UPDATE item_reservations SET status = 'consumed' WHERE reservation_id = ?")
            .run(String(activeResv.reservation_id));
        }

        nextPosture = "organizing";
        eventKind = "item_taken";
        summary = `在「${sourcePlace!.name}」拿起了「${item.name}」`;
      } else if (matched.kind === "place") {
        const itemId = (input.targetItemId || input.actionId.slice("place:".length)).trim();
        if (
          input.quantity !== undefined &&
          (!Number.isInteger(input.quantity) || input.quantity <= 0)
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "INVALID_QUANTITY",
            forgedAttemptIgnored,
          );
        }
        const item = this.getItemProjection(itemId);
        if (!item || item.lifecycle !== "active") {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "UNKNOWN_ITEM",
            forgedAttemptIgnored,
          );
        }
        if (item.placementType !== "actor_held" || item.holderPersonaId !== input.personaId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ITEM_NOT_HELD",
            forgedAttemptIgnored,
          );
        }
        if (item.revision !== input.expectedItemRevision) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_ITEM_REVISION",
            forgedAttemptIgnored,
          );
        }
        if (
          item.placementRevision !== input.expectedPlacementRevision
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_PLACEMENT_REVISION",
            forgedAttemptIgnored,
          );
        }
        const targetContainerId =
          input.targetContainerId?.trim() ||
          input.targetSlotId?.trim() ||
          `slot:${presence.currentLocationId}:surface`;
        const targetContainer = this.getContainer(targetContainerId);
        if (!targetContainer) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "CONTAINER_NOT_FOUND",
            forgedAttemptIgnored,
          );
        }
        if (
          targetContainer.revision !== input.expectedContainerRevision
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_CONTAINER_REVISION",
            forgedAttemptIgnored,
          );
        }
        const destPlace = this.getPlace(targetContainer.placeId);
        if (!this.isPlaceAuthorizedForActor(destPlace, input.personaId)) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_PRIVATE_PLACE",
            forgedAttemptIgnored,
          );
        }
        if (
          targetContainer.accessPolicy === "owner_only" &&
          targetContainer.ownerPersonaId !== input.personaId
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "FORBIDDEN_CONTAINER_ACCESS",
            forgedAttemptIgnored,
          );
        }
        if (targetContainer.placeId !== presence.currentLocationId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "CONTAINER_NOT_AT_LOCATION",
            forgedAttemptIgnored,
          );
        }
        if (!targetContainer.isOpen) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "CONTAINER_CLOSED",
            forgedAttemptIgnored,
          );
        }
        if (
          targetContainer.containerId === itemId ||
          targetContainer.anchorObjectId === itemId ||
          this.detectContainerCycle(targetContainer.containerId, targetContainer.parentContainerId)
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "CONTAINER_CYCLE_FORBIDDEN",
            forgedAttemptIgnored,
          );
        }
        if (!item.allowedUses.includes("place")) return rejectChoice("ACTION_FORBIDDEN_FOR_ITEM");
        if (!this.isContainerAuthorizedForActor(targetContainer, input.personaId)) return rejectChoice("FORBIDDEN_CONTAINER_ACCESS");
        if (!acceptsType(targetContainer, item.category, item.definitionRef)) return rejectChoice("INVALID_CONTAINER_TYPE");
        if (occupancy(this.db, targetContainerId) >= targetContainer.capacity) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "CONTAINER_FULL",
            forgedAttemptIgnored,
          );
        }

        const nextPlacementType: ItemPlacementType =
          targetContainer.containerKind === "container_object"
            ? "container_object"
            : "place_surface";
        const placeUpd = this.db
          .prepare(
            `UPDATE item_placements
             SET placement_type = ?, holder_persona_id = NULL, place_id = ?, container_id = ?, slot_id = ?,
                 revision = revision + 1, updated_at = ?
             WHERE world_id = 'default_world' AND item_id = ? AND revision = ? AND placement_type = 'actor_held' AND holder_persona_id = ?`,
          )
          .run(
            nextPlacementType,
            targetContainer.placeId,
            targetContainer.containerId,
            targetContainer.containerId,
            now,
            itemId,
            item.placementRevision,
            input.personaId,
          );
        if (Number(placeUpd.changes) !== 1) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_PLACEMENT_REVISION",
            forgedAttemptIgnored,
          );
        }
        const itemUpd = this.db
          .prepare(
            "UPDATE world_items SET revision = revision + 1, updated_at = ? WHERE item_id = ? AND world_id = 'default_world' AND revision = ?",
          )
          .run(now, itemId, item.revision);
        if (Number(itemUpd.changes) !== 1) {
          throw new Error("CAS_ITEM_CONFLICT");
        }
        const contUpd = this.db
          .prepare(
            "UPDATE world_containers SET revision = revision + 1 WHERE container_id = ? AND world_id = 'default_world' AND revision = ?",
          )
          .run(targetContainer.containerId, targetContainer.revision);
        if (Number(contUpd.changes) !== 1) {
          throw new Error("CAS_CONTAINER_CONFLICT");
        }
        this.db
          .prepare(
            "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed' AND observed_revision < ?",
          )
          .run(targetContainer.containerId, targetContainer.revision + 1);
        this.db
          .prepare(
            "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed' AND observed_revision < ?",
          )
          .run(itemId, item.revision + 1);

        nextPosture = "organizing";
        eventKind = "item_placed";
        summary = `在「${destPlace!.name}」把「${item.name}」放到了「${targetContainer.label}」`;
      } else if (matched.kind === "use" && (genericRead || input.actionId.startsWith("use:read:"))) {
        const itemId = (input.targetItemId || input.actionId.slice("use:read:".length)).trim();
        const item = this.getItemProjection(itemId);
        if (!item || item.lifecycle !== "active") {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "UNKNOWN_ITEM",
            forgedAttemptIgnored,
          );
        }
        if (!item.allowedUses.includes("use:read")) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ACTION_FORBIDDEN_FOR_ITEM",
            forgedAttemptIgnored,
          );
        }
        const curPlace = this.getPlace(presence.currentLocationId);
        if (!curPlace || !this.readingPlace(curPlace, input.personaId)) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ACTION_FORBIDDEN_AT_LOCATION",
            forgedAttemptIgnored,
          );
        }
        if (item.ownerPersonaId && item.ownerPersonaId !== input.personaId) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ITEM_NOT_ACCESSIBLE",
            forgedAttemptIgnored,
          );
        }
        const isHeldByMe =
          item.placementType === "actor_held" && item.holderPersonaId === input.personaId;
        let isAccessibleAtPlace = false;
        if (!isHeldByMe && item.placeId === presence.currentLocationId) {
          const source = item.containerId ? this.getContainer(item.containerId) : null;
          if (item.containerId && (!source || !source.isOpen || source.placeId !== item.placeId ||
              !this.isContainerAuthorizedForActor(source, input.personaId))) {
            return this.failReceipt(presence, input.idempotencyKey, input.actionId, "ITEM_NOT_ACCESSIBLE", forgedAttemptIgnored);
          }
          if (source && source.revision !== input.expectedContainerRevision) {
            return this.failReceipt(presence, input.idempotencyKey, input.actionId, "STALE_CONTAINER_REVISION", forgedAttemptIgnored);
          }
          if (item.placementType === "place_surface") {
            isAccessibleAtPlace = true;
          } else if (item.placementType === "container_object" && item.containerId) {
            const c = this.getContainer(item.containerId);
            if (c && c.isOpen && this.isContainerAuthorizedForActor(c, input.personaId)) {
              isAccessibleAtPlace = true;
            }
          }
        }
        if (!isHeldByMe && !isAccessibleAtPlace) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "ITEM_NOT_ACCESSIBLE",
            forgedAttemptIgnored,
          );
        }
        if (item.revision !== input.expectedItemRevision) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_ITEM_REVISION",
            forgedAttemptIgnored,
          );
        }
        if (
          item.placementRevision !== input.expectedPlacementRevision
        ) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            input.actionId,
            "STALE_PLACEMENT_REVISION",
            forgedAttemptIgnored,
          );
        }

        if (this.isKillSwitchDisabled("s5_reality_projection")) return rejectChoice("KILL_SWITCH_ACTIVE:s5_reality_projection");
        if (input.quantity !== undefined && input.quantity !== item.quantity) return rejectChoice("INVALID_QUANTITY");
        const visible = [...this.listAuthorizedItems(input.personaId, { placeId: curPlace.placeId }),
          ...this.listAuthorizedItems(input.personaId, { placementType: "actor_held" })];
        if (!visible.some(it => it.itemId === itemId)) return rejectChoice("ITEM_NOT_ACCESSIBLE");
        if (!readingLight(this.db, now, visible)) return rejectChoice("INSUFFICIENT_LIGHT");
        const nextReadCount = Number(item.meta.readCount ?? 0) + 1;
        const nextMeta = {
          ...item.meta,
          readCount: nextReadCount,
          lastReadBy: input.personaId,
          lastReadAt: now,
          lastReadLocationId: curPlace.placeId,
        };
        // A read receipt records one use, not an arbitrary model-supplied book state.
        const nextStateText = item.stateText;
        const itemUpd = this.db
          .prepare(
            "UPDATE world_items SET revision = revision + 1, state_text = ?, meta_json = ?, updated_at = ? WHERE item_id = ? AND world_id = 'default_world' AND revision = ?",
          )
          .run(nextStateText, JSON.stringify(nextMeta), now, itemId, item.revision);
        if (Number(itemUpd.changes) !== 1) {
          throw new Error("CAS_ITEM_CONFLICT");
        }
        this.db.prepare("UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed'").run(itemId);
        nextPosture = "reading";
        eventKind = "item_used";
        summary = `在「${curPlace.name}」阅读了《${item.name}》`;
      } else if (matched.kind === "acquire") {
        const sourceId = matched.sourceId ?? matched.actionId.slice("acquire:".length);
        const offering = getOfferingBySourceId(this.db, sourceId);
        const place = this.getPlace(presence.currentLocationId);
        if (!offering || !offering.enabled || !place || offering.placeId !== place.placeId) {
          return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
        }
        if (!isOfferingOpen(offering, now)) {
          return rejectChoice("SOURCE_CLOSED");
        }
        const acqDay = shanghaiDayDate(now);
        this.db
          .prepare(
            `INSERT OR IGNORE INTO source_stock_ledger (world_id, source_id, day_date, remaining, max_daily, updated_at)
             VALUES ('default_world', ?, ?, ?, ?, ?)`,
          )
          .run(offering.sourceId, acqDay, offering.dailyQuota, offering.dailyQuota, now);
        const stockUpd = this.db
          .prepare(
            `UPDATE source_stock_ledger
             SET remaining = remaining - 1, updated_at = ?
             WHERE world_id = 'default_world' AND source_id = ? AND day_date = ? AND remaining > 0`,
          )
          .run(now, offering.sourceId, acqDay);
        if (Number(stockUpd.changes) !== 1) {
          return rejectChoice("SOURCE_SOLD_OUT");
        }
        const heldCountRow = this.db
          .prepare(
            "SELECT COUNT(*) as cnt FROM item_placements WHERE world_id = 'default_world' AND placement_type = 'actor_held' AND holder_persona_id = ?",
          )
          .get(input.personaId) as { cnt?: number } | undefined;
        if (Number(heldCountRow?.cnt ?? 0) >= MAX_ACQUIRE_HELD_ITEMS) {
          throw new Error("CARRY_CAPACITY_EXCEEDED");
        }
        const existingSeqRow = this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM world_items WHERE world_id = 'default_world' AND item_id LIKE ?`,
          )
          .get(`item:acq:${offering.sourceId}:${acqDay}:%`) as { cnt?: number } | undefined;
        let seq = Number(existingSeqRow?.cnt ?? 0) + 1;
        let newItemId = `item:acq:${offering.sourceId}:${acqDay}:${seq}`;
        while (this.db.prepare("SELECT 1 FROM world_items WHERE item_id = ?").get(newItemId)) {
          seq += 1;
          newItemId = `item:acq:${offering.sourceId}:${acqDay}:${seq}`;
        }
        const defRef = `def:acq:${offering.sourceId}`;
        this.db
          .prepare(
            `INSERT OR IGNORE INTO item_definitions (
               type_id, revision, display_name, category, unit, stack_policy, allowed_uses_json, default_meta_json
             ) VALUES (?, 1, ?, ?, ?, 'singleton', ?, ?)`,
          )
          .run(
            defRef,
            offering.itemName,
            offering.category,
            offering.unit,
            JSON.stringify(offering.allowedUses),
            JSON.stringify({
              sourceId: offering.sourceId,
              unit: offering.unit,
              servings: offering.servings,
              description: offering.description,
            }),
          );
        const initialStateText = offering.servings > 1 ? `剩余 ${offering.servings} 份` : "";
        this.db
          .prepare(
            `INSERT INTO world_items (
               item_id, world_id, definition_ref, owner_persona_id, quantity,
               lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
             ) VALUES (?, 'default_world', ?, ?, ?, 'active', ?, NULL, 1, ?, ?, ?, ?)`,
          )
          .run(
            newItemId,
            defRef,
            input.personaId,
            offering.servings,
            resolvedEventId,
            initialStateText,
            JSON.stringify({
              sourceId: offering.sourceId,
              unit: offering.unit,
              initialServings: offering.servings,
              acquiredAt: now,
              acquiredPlaceId: place.placeId,
              ...(offering.sourceId === "src:bakery:hot-cocoa" || offering.sourceId === "src:cafe:coffee"
                ? { brewedAtMs: now }
                : {}),
            }),
            now,
            now,
          );
        this.db
          .prepare(
            `INSERT INTO item_placements (
               world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
             ) VALUES ('default_world', ?, 'actor_held', ?, NULL, NULL, NULL, 1, ?)`,
          )
          .run(newItemId, input.personaId, now);
        acquiredItemId = newItemId;
        acquiredFromSourceId = offering.sourceId;
        acquiredServings = offering.servings;
        ledgerQuantityDelta = offering.servings;
        nextPosture = "organizing";
        eventKind = "item_acquired";
        summary = `在「${place.name}」取得了「${offering.itemName}」`;
      } else if (matched.kind === "wear") {
        const itemId = matched.targetItemId ?? matched.actionId.slice("wear:".length);
        const item = this.getItemProjection(itemId);
        if (!item || item.lifecycle !== "active") return rejectChoice("UNKNOWN_ITEM");
        const sourceContainerId = item.containerId;
        const sourceContainer = sourceContainerId ? this.getContainer(sourceContainerId) : null;
        const placeUpd = this.db
          .prepare(
            `UPDATE item_placements
             SET placement_type = 'actor_worn', holder_persona_id = ?, place_id = NULL, container_id = NULL, slot_id = NULL,
                 revision = revision + 1, updated_at = ?
             WHERE world_id = 'default_world' AND item_id = ? AND revision = ? AND placement_type != 'actor_worn'`,
          )
          .run(input.personaId, now, item.itemId, item.placementRevision);
        if (Number(placeUpd.changes) !== 1) throw new Error("CAS_PLACEMENT_CONFLICT");
        const itemUpd = this.db
          .prepare(
            "UPDATE world_items SET revision = revision + 1, state_text = '穿戴中', updated_at = ? WHERE item_id = ? AND world_id = 'default_world' AND revision = ?",
          )
          .run(now, item.itemId, item.revision);
        if (Number(itemUpd.changes) !== 1) throw new Error("CAS_ITEM_CONFLICT");
        if (sourceContainer) {
          const contUpd = this.db
            .prepare(
              "UPDATE world_containers SET revision = revision + 1 WHERE container_id = ? AND world_id = 'default_world' AND revision = ?",
            )
            .run(sourceContainer.containerId, sourceContainer.revision);
          if (Number(contUpd.changes) !== 1) throw new Error("CAS_CONTAINER_CONFLICT");
          this.db
            .prepare(
              "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed' AND observed_revision < ?",
            )
            .run(sourceContainer.containerId, sourceContainer.revision + 1);
        }
        this.db
          .prepare(
            "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed' AND observed_revision < ?",
          )
          .run(item.itemId, item.revision + 1);
        woreItemId = item.itemId;
        woreFromRef = sourceContainer ? sourceContainer.containerId : `actor_held:${input.personaId}`;
        woreContainerId = sourceContainer?.containerId;
        nextPosture = "organizing";
        eventKind = "item_worn";
        summary = `穿上了「${item.name}」`;
      } else if (matched.kind === "takeoff") {
        const itemId = matched.targetItemId ?? matched.actionId.slice("takeoff:".length);
        const item = this.getItemProjection(itemId);
        if (!item || item.lifecycle !== "active") return rejectChoice("UNKNOWN_ITEM");
        const targetContainerId = input.targetContainerId?.trim() || input.targetSlotId?.trim();
        const targetContainer = targetContainerId ? this.getContainer(targetContainerId) : null;
        const curPlaceName = this.getPlace(presence.currentLocationId)?.name ?? presence.currentLocationId;
        if (targetContainer) {
          const nextPlacementType: ItemPlacementType =
            targetContainer.containerKind === "container_object" ? "container_object" : "place_surface";
          const placeUpd = this.db
            .prepare(
              `UPDATE item_placements
               SET placement_type = ?, holder_persona_id = NULL, place_id = ?, container_id = ?, slot_id = ?,
                   revision = revision + 1, updated_at = ?
               WHERE world_id = 'default_world' AND item_id = ? AND revision = ? AND placement_type = 'actor_worn' AND holder_persona_id = ?`,
            )
            .run(
              nextPlacementType,
              targetContainer.placeId,
              targetContainer.containerId,
              targetContainer.containerId,
              now,
              item.itemId,
              item.placementRevision,
              input.personaId,
            );
          if (Number(placeUpd.changes) !== 1) throw new Error("CAS_PLACEMENT_CONFLICT");
          const contUpd = this.db
            .prepare(
              "UPDATE world_containers SET revision = revision + 1 WHERE container_id = ? AND world_id = 'default_world' AND revision = ?",
            )
            .run(targetContainer.containerId, targetContainer.revision);
          if (Number(contUpd.changes) !== 1) throw new Error("CAS_CONTAINER_CONFLICT");
          this.db
            .prepare(
              "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed' AND observed_revision < ?",
            )
            .run(targetContainer.containerId, targetContainer.revision + 1);
          tookOffToRef = targetContainer.containerId;
          tookOffContainerId = targetContainer.containerId;
          summary = `在「${curPlaceName}」脱下「${item.name}」放到「${targetContainer.label}」`;
        } else {
          const placeUpd = this.db
            .prepare(
              `UPDATE item_placements
               SET placement_type = 'actor_held', holder_persona_id = ?, place_id = NULL, container_id = NULL, slot_id = NULL,
                   revision = revision + 1, updated_at = ?
               WHERE world_id = 'default_world' AND item_id = ? AND revision = ? AND placement_type = 'actor_worn' AND holder_persona_id = ?`,
            )
            .run(input.personaId, now, item.itemId, item.placementRevision, input.personaId);
          if (Number(placeUpd.changes) !== 1) throw new Error("CAS_PLACEMENT_CONFLICT");
          tookOffToRef = `actor_held:${input.personaId}`;
          summary = `脱下了「${item.name}」拿在手里`;
        }
        const itemUpd = this.db
          .prepare(
            "UPDATE world_items SET revision = revision + 1, state_text = '', updated_at = ? WHERE item_id = ? AND world_id = 'default_world' AND revision = ?",
          )
          .run(now, item.itemId, item.revision);
        if (Number(itemUpd.changes) !== 1) throw new Error("CAS_ITEM_CONFLICT");
        this.db
          .prepare(
            "UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed' AND observed_revision < ?",
          )
          .run(item.itemId, item.revision + 1);
        tookOffItemId = item.itemId;
        nextPosture = "organizing";
        eventKind = "item_taken_off";
      } else if (matched.kind === "craft") {
        const recipeRef = matched.actionId.slice("craft:".length);
        const recipe = resolveAbundanceRecipe(recipeRef);
        const kitchenPlaceId = recipe
          ? (recipe.placeId === "kitchen" ? this.resolveKitchenPlaceId(input.personaId) : recipe.placeId)
          : "";
        if (!recipe || presence.currentLocationId !== kitchenPlaceId) {
          return rejectChoice("FORBIDDEN_OR_UNKNOWN_TRANSITION");
        }
        const candidates = findCraftIngredientCandidates(this.db, this, input.personaId, recipe, now);
        if (candidates.length === 0) {
          return rejectChoice("MISSING_INGREDIENTS");
        }
        const ingItem = candidates[0]!;
        const heldCountRow = this.db
          .prepare(
            "SELECT COUNT(*) as cnt FROM item_placements WHERE world_id = 'default_world' AND placement_type = 'actor_held' AND holder_persona_id = ?",
          )
          .get(input.personaId) as { cnt?: number } | undefined;
        const postDeductHeld =
          Number(heldCountRow?.cnt ?? 0) -
          (ingItem.placementType === "actor_held" && ingItem.quantity <= 1 ? 1 : 0);
        let outputContainer: WorldContainerRecord | undefined;
        if (postDeductHeld >= MAX_ACQUIRE_HELD_ITEMS) {
          const counterCandidates = this.listAuthorizedContainers(input.personaId, { placeId: kitchenPlaceId })
            .filter(
              (c) =>
                c.isOpen &&
                c.containerKind === "place_surface" &&
                !c.containerId.endsWith(":washing") &&
                acceptsType(c, recipe.outputCategory, recipe.outputDefRef) &&
                occupancy(this.db, c.containerId) < c.capacity,
            )
            .sort((a, b) => {
              const aPref = a.containerId.endsWith(":kitchen") ? 0 : 1;
              const bPref = b.containerId.endsWith(":kitchen") ? 0 : 1;
              if (aPref !== bPref) return aPref - bPref;
              return a.containerId.localeCompare(b.containerId);
            });
          outputContainer = counterCandidates[0];
          if (!outputContainer) {
            return rejectChoice("CARRY_CAPACITY_EXCEEDED");
          }
        }

        // Atomically deduct 1 unit of the ingredient
        const nextIngQty = ingItem.quantity - 1;
        if (nextIngQty <= 0) {
          const ingUpd = this.db
            .prepare(
              `UPDATE world_items SET quantity = 0, lifecycle = 'consumed', revision = revision + 1, state_text = '已用完', updated_at = ?
               WHERE world_id = 'default_world' AND item_id = ? AND lifecycle = 'active' AND revision = ?`,
            )
            .run(now, ingItem.itemId, ingItem.revision);
          if (Number(ingUpd.changes) !== 1) throw new Error("CAS_ITEM_CONFLICT");
          this.db
            .prepare("DELETE FROM item_placements WHERE world_id = 'default_world' AND item_id = ?")
            .run(ingItem.itemId);
        } else {
          const ingState = `剩余 ${nextIngQty} 份`;
          const ingUpd = this.db
            .prepare(
              `UPDATE world_items SET quantity = ?, revision = revision + 1, state_text = ?, updated_at = ?
               WHERE world_id = 'default_world' AND item_id = ? AND lifecycle = 'active' AND revision = ?`,
            )
            .run(nextIngQty, ingState, now, ingItem.itemId, ingItem.revision);
          if (Number(ingUpd.changes) !== 1) throw new Error("CAS_ITEM_CONFLICT");
        }
        this.db.prepare("UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed'").run(ingItem.itemId);
        if (ingItem.containerId) {
          this.db.prepare("UPDATE world_containers SET revision = revision + 1 WHERE world_id = 'default_world' AND container_id = ?").run(ingItem.containerId);
          this.db.prepare("UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed'").run(ingItem.containerId);
        }
        this.db
          .prepare(
            `INSERT OR IGNORE INTO item_ledger (
               ledger_id, effect_key, world_id, item_id, actor_id, primitive,
               from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
             ) VALUES (?, ?, 'default_world', ?, ?, 'craft', ?, 'consumed', -1, ?, ?, ?, ?, ?)`,
          )
          .run(
            newToken("led"),
            `ledger:${input.idempotencyKey}:consume:${ingItem.itemId}`,
            ingItem.itemId,
            input.personaId,
            ingItem.containerId ?? `actor_held:${input.personaId}`,
            `制作「${recipe.outputName}」消耗「${ingItem.name}」`,
            resolvedEventId,
            ingItem.revision,
            ingItem.revision + 1,
            now,
          );

        // Create unique crafted item
        const seqRow = this.db
          .prepare("SELECT COUNT(*) AS cnt FROM world_items WHERE world_id = 'default_world' AND item_id LIKE ?")
          .get(`item:crafted:${recipe.shortId}:%`) as { cnt?: number } | undefined;
        let seq = Number(seqRow?.cnt ?? 0) + 1;
        let newItemId = `item:crafted:${recipe.shortId}:${seq}`;
        while (this.db.prepare("SELECT 1 FROM world_items WHERE item_id = ?").get(newItemId)) {
          seq += 1;
          newItemId = `item:crafted:${recipe.shortId}:${seq}`;
        }
        this.db
          .prepare(
            `INSERT OR IGNORE INTO item_definitions (
               type_id, revision, display_name, category, unit, stack_policy, allowed_uses_json, default_meta_json
             ) VALUES (?, 1, ?, ?, ?, 'singleton', ?, ?)`,
          )
          .run(
            recipe.outputDefRef,
            recipe.outputName,
            recipe.outputCategory,
            recipe.outputUnit,
            JSON.stringify(recipe.outputAllowedUses),
            JSON.stringify({
              recipeId: recipe.recipeId,
              unit: recipe.outputUnit,
              servings: recipe.outputQuantity,
              description: recipe.description,
            }),
          );
        const craftedMeta = {
          recipeId: recipe.recipeId,
          unit: recipe.outputUnit,
          initialServings: recipe.outputQuantity,
          craftedAt: now,
          ...(recipe.hasBrewedTimestamp ? { brewedAtMs: now } : { cookedAtMs: now }),
        };
        const craftedState = recipe.outputQuantity > 1 ? `剩余 ${recipe.outputQuantity} 份` : "";
        this.db
          .prepare(
            `INSERT INTO world_items (
               item_id, world_id, definition_ref, owner_persona_id, quantity,
               lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
             ) VALUES (?, 'default_world', ?, ?, ?, 'active', ?, NULL, 1, ?, ?, ?, ?)`,
          )
          .run(
            newItemId,
            recipe.outputDefRef,
            input.personaId,
            recipe.outputQuantity,
            resolvedEventId,
            craftedState,
            JSON.stringify(craftedMeta),
            now,
            now,
          );
        if (outputContainer) {
          this.db
            .prepare(
              `INSERT INTO item_placements (
                 world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
               ) VALUES ('default_world', ?, 'place_surface', NULL, ?, ?, ?, 1, ?)`,
            )
            .run(newItemId, outputContainer.placeId, outputContainer.containerId, outputContainer.containerId, now);
          this.db
            .prepare("UPDATE world_containers SET revision = revision + 1 WHERE world_id = 'default_world' AND container_id = ?")
            .run(outputContainer.containerId);
          this.db
            .prepare("UPDATE item_observations SET status = 'stale' WHERE target_ref = ? AND status = 'observed'")
            .run(outputContainer.containerId);
        } else {
          this.db
            .prepare(
              `INSERT INTO item_placements (
                 world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
               ) VALUES ('default_world', ?, 'actor_held', ?, NULL, NULL, NULL, 1, ?)`,
            )
            .run(newItemId, input.personaId, now);
        }
        const curPlaceName = this.getPlace(kitchenPlaceId)?.name ?? kitchenPlaceId;
        craftedItemId = newItemId;
        craftedFromRef = ingItem.containerId ?? `actor_held:${input.personaId}`;
        craftedToRef = outputContainer ? outputContainer.containerId : `actor_held:${input.personaId}`;
        craftedContainerId = outputContainer?.containerId;
        craftedServings = recipe.outputQuantity;
        ledgerQuantityDelta = recipe.outputQuantity;
        nextPosture = "organizing";
        eventKind = "item_crafted";
        summary = outputContainer
          ? `在「${curPlaceName}」制作了「${recipe.outputName}」，放在「${outputContainer.label}」`
          : `在「${curPlaceName}」制作了「${recipe.outputName}」`;
      } else if (matched.kind === "use") {
        if (!matched.targetItemId) return rejectChoice("UNKNOWN_ITEM");
        const item = this.getItemProjection(matched.targetItemId);
        const effect = item && itemFunction(item, matched.actionId.slice(0, -item.itemId.length - 1));
        if (!item || !effect) return rejectChoice("ACTION_FORBIDDEN_FOR_ITEM");
        if (effect.consumable) {
          const nextQuantity = item.quantity - 1;
          const curPlaceName = this.getPlace(presence.currentLocationId)?.name ?? presence.currentLocationId;
          const verbText = effect.key === "eat" ? "品尝" : "饮用";
          if (nextQuantity <= 0) {
            const change = this.db
              .prepare(
                `UPDATE world_items SET quantity = 0, lifecycle = 'consumed', revision = revision + 1, state_text = '已用完', meta_json = ?, updated_at = ?
                 WHERE world_id = 'default_world' AND item_id = ? AND lifecycle = 'active' AND revision = ?`,
              )
              .run(JSON.stringify(effect.meta), now, item.itemId, item.revision);
            if (Number(change.changes) !== 1) throw new Error("CAS_ITEM_CONFLICT");
            this.db
              .prepare("DELETE FROM item_placements WHERE world_id = 'default_world' AND item_id = ?")
              .run(item.itemId);
            consumedItemProj = {
              ...item,
              quantity: 0,
              lifecycle: "consumed",
              revision: item.revision + 1,
              stateText: "已用完",
              updatedAt: now,
            };
          } else {
            const nextStateText = `剩余 ${nextQuantity} 份`;
            const change = this.db
              .prepare(
                `UPDATE world_items SET quantity = ?, revision = revision + 1, state_text = ?, meta_json = ?, updated_at = ?
                 WHERE world_id = 'default_world' AND item_id = ? AND lifecycle = 'active' AND revision = ?`,
              )
              .run(nextQuantity, nextStateText, JSON.stringify(effect.meta), now, item.itemId, item.revision);
            if (Number(change.changes) !== 1) throw new Error("CAS_ITEM_CONFLICT");
          }
          this.db.prepare("UPDATE item_observations SET status='stale' WHERE target_ref=? AND status='observed'").run(item.itemId);
          if (item.containerId) {
            this.db.prepare("UPDATE world_containers SET revision=revision+1 WHERE world_id='default_world' AND container_id=?").run(item.containerId);
            this.db.prepare("UPDATE item_observations SET status='stale' WHERE target_ref=? AND status='observed'").run(item.containerId);
          }
          ledgerQuantityDelta = -1;
          nextPosture = effect.posture;
          eventKind = "item_used";
          summary =
            nextQuantity <= 0
              ? `在「${curPlaceName}」${verbText}完了「${item.name}」`
              : `在「${curPlaceName}」${verbText}了「${item.name}」（剩余 ${nextQuantity} 份）`;
        } else if (effect.key === "arrange_flower") {
          const curPlaceName = this.getPlace(presence.currentLocationId)?.name ?? presence.currentLocationId;
          const nextMeta = {
            ...effect.meta,
            arranged: true,
            arrangedCount: Number(effect.meta.arrangedCount ?? 0) + 1,
            lastArrangedAt: now,
          };
          let movedContainerId: string | undefined;
          if (item.placementType === "actor_held") {
            const vase =
              this.listAuthorizedContainers(input.personaId, { placeId: presence.currentLocationId })
                .find((c) => c.containerId === "container:living:vase" || c.containerId.endsWith(":vase")) ??
              this.getContainer("container:living:vase");
            if (
              vase &&
              vase.placeId === presence.currentLocationId &&
              vase.isOpen &&
              this.isContainerAuthorizedForActor(vase, input.personaId) &&
              acceptsType(vase, item.category, item.definitionRef) &&
              occupancy(this.db, vase.containerId) < vase.capacity
            ) {
              const placeUpd = this.db
                .prepare(
                  `UPDATE item_placements
                   SET placement_type = 'container_object', holder_persona_id = NULL, place_id = ?, container_id = ?, slot_id = ?,
                       revision = revision + 1, updated_at = ?
                   WHERE world_id = 'default_world' AND item_id = ? AND revision = ? AND placement_type = 'actor_held' AND holder_persona_id = ?`,
                )
                .run(vase.placeId, vase.containerId, vase.containerId, now, item.itemId, item.placementRevision, input.personaId);
              if (Number(placeUpd.changes) === 1) {
                movedContainerId = vase.containerId;
              }
            }
          }
          const change = this.db
            .prepare(
              `UPDATE world_items SET revision = revision + 1, state_text = ?, meta_json = ?, updated_at = ?
               WHERE world_id = 'default_world' AND item_id = ? AND lifecycle = 'active' AND revision = ?`,
            )
            .run("已插瓶赏花", JSON.stringify(nextMeta), now, item.itemId, item.revision);
          if (Number(change.changes) !== 1) throw new Error("CAS_ITEM_CONFLICT");
          this.db.prepare("UPDATE item_observations SET status='stale' WHERE target_ref=? AND status='observed'").run(item.itemId);
          const contToBump = movedContainerId ?? item.containerId;
          if (contToBump) {
            this.db.prepare("UPDATE world_containers SET revision=revision+1 WHERE world_id='default_world' AND container_id=?").run(contToBump);
            this.db.prepare("UPDATE item_observations SET status='stale' WHERE target_ref=? AND status='observed'").run(contToBump);
          }
          nextPosture = effect.posture;
          eventKind = "item_used";
          summary =
            movedContainerId || item.containerId === "container:living:vase" || item.containerId?.endsWith(":vase")
              ? `在「${curPlaceName}」把「${item.name}」插进花瓶赏花`
              : `在「${curPlaceName}」照料了「${item.name}」`;
        } else {
          const change = this.db.prepare(`UPDATE world_items SET revision=revision+1, state_text=?, meta_json=?, updated_at=?
            WHERE world_id='default_world' AND item_id=? AND lifecycle='active' AND revision=?`)
            .run(effect.stateText, JSON.stringify(effect.meta), now, item.itemId, item.revision);
          if (Number(change.changes) !== 1) throw new Error("CAS_ITEM_CONFLICT");
          this.db.prepare("UPDATE item_observations SET status='stale' WHERE target_ref=? AND status='observed'").run(item.itemId);
          if (item.containerId) {
            this.db.prepare("UPDATE world_containers SET revision=revision+1 WHERE world_id='default_world' AND container_id=?").run(item.containerId);
          }
          nextPosture = effect.posture;
          eventKind = "item_used";
          summary = effect.label;
        }
      } else {
        const meta = ACTIVITY_META[matched.actionId];
        const customMeta = meta ? undefined : this.listCustomActions().find((a) => a.actionId === matched.actionId);
        nextPosture = meta?.posture ?? customMeta?.posture ?? "idle";
      }

      if (matched.actionId === "action:wake_up") {
        this.applyActorNeedsDeltaInTx(input.personaId, now, { fatigueSet: 10, hungerDelta: 20 });
      } else if (matched.actionId === "action:sleep") {
        this.applyActorNeedsDeltaInTx(input.personaId, now, {});
      } else if (matched.actionId.startsWith("use:eat:")) {
        this.applyActorNeedsDeltaInTx(input.personaId, now, { hungerDelta: -45, moodDelta: 10 });
      } else if (matched.actionId.startsWith("use:drink:")) {
        this.applyActorNeedsDeltaInTx(input.personaId, now, { hungerDelta: -15, moodDelta: 12 });
      } else if (
        matched.actionId.startsWith("use:sit:") ||
        matched.actionId.startsWith("use:lie_down:") ||
        matched.actionId.startsWith("use:cover:")
      ) {
        this.applyActorNeedsDeltaInTx(input.personaId, now, { fatigueDelta: -25, moodDelta: 5 });
      } else if (
        genericRead ||
        matched.actionId.startsWith("use:read:") ||
        matched.actionId.startsWith("use:arrange_flower:")
      ) {
        this.applyActorNeedsDeltaInTx(input.personaId, now, { moodDelta: 8, fatigueDelta: 4 });
      } else if (matched.kind === "move") {
        this.applyActorNeedsDeltaInTx(input.personaId, now, { fatigueDelta: 3, hungerDelta: 3 });
      } else {
        this.applyActorNeedsDeltaInTx(input.personaId, now, {});
      }

      this.db
        .prepare(
          `UPDATE actor_presence
           SET current_location_id = ?, posture = ?, fact_token = ?, updated_at = ?
           WHERE persona_id = ?`,
        )
        .run(nextLocationId, nextPosture, nextToken, now, input.personaId);

      const resolvedActivityId = input.activityId?.trim() || newToken("act");
      const activity: KernelActivity = {
        activityId: resolvedActivityId,
        personaId: input.personaId,
        actionId: matched.actionId,
        title: summary,
        locationId: nextLocationId,
        status: "completed",
        attemptCount: 1,
        goalId: input.goalId,
        proposalId: input.proposalId,
        factToken: nextToken,
        createdAt: now,
        updatedAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO life_activities (activity_id, persona_id, action_id, title, location_id, status, attempt_count, last_error, goal_id, proposal_id, fact_token, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(activity_id) DO UPDATE SET
             action_id = excluded.action_id,
             title = excluded.title,
             location_id = excluded.location_id,
             status = excluded.status,
             last_error = NULL,
             fact_token = excluded.fact_token,
             updated_at = excluded.updated_at`,
        )
        .run(
          activity.activityId,
          activity.personaId,
          activity.actionId,
          activity.title,
          activity.locationId,
          activity.status,
          activity.attemptCount,
          null,
          activity.goalId ?? null,
          activity.proposalId ?? null,
          activity.factToken,
          activity.createdAt,
          activity.updatedAt,
        );

      const event: KernelCommittedEvent = {
        eventId: resolvedEventId,
        personaId: input.personaId,
        kind: eventKind,
        summary,
        locationId: nextLocationId,
        factToken: nextToken,
        authorityEpoch: presence.authorityEpoch,
        activityId: activity.activityId,
        goalId: input.goalId,
        occurredAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO committed_events (event_id, persona_id, kind, summary, location_id, fact_token, authority_epoch, activity_id, goal_id, occurred_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          event.eventId,
          event.personaId,
          event.kind,
          event.summary,
          event.locationId,
          event.factToken,
          event.authorityEpoch,
          event.activityId ?? null,
          event.goalId ?? null,
          event.occurredAt,
        );

      // Goal progress advances ONLY from committed events.
      if (input.goalId && !isS5ItemPrimitive && matched.kind !== "evolve") {
        const goalRow = this.db
          .prepare(`SELECT * FROM s3_goals WHERE persona_id = ? AND goal_id = ?`)
          .get(input.personaId, input.goalId) as Record<string, unknown> | undefined;
        if (goalRow && String(goalRow.status) === "active") {
          const nextProg = Number(goalRow.progress_count) + 1;
          const target = Number(goalRow.target_count);
          const nextStatus: GoalStatus = nextProg >= target ? "achieved" : "active";
          this.db
            .prepare(
              `UPDATE s3_goals SET progress_count = ?, status = ?, updated_at = ? WHERE goal_id = ?`,
            )
            .run(nextProg, nextStatus, now, input.goalId);
        }
      }

      // Shared episode deduplicated by natural key across Chat / Scene / Life Moment.
      const dayDate = dayString(now);
      const naturalKey = `episode:${input.personaId}:${dayDate}:${matched.actionId}`;
      const surfaces = ["chat", "scene", "life_moment"];
      const existingEp = this.db
        .prepare(`SELECT * FROM shared_episodes WHERE natural_key = ?`)
        .get(naturalKey) as Record<string, unknown> | undefined;
      let episode: KernelSharedEpisode;
      if (existingEp) {
        this.db
          .prepare(
            `UPDATE shared_episodes SET summary = ?, fact_token = ?, updated_at = ? WHERE natural_key = ?`,
          )
          .run(summary, nextToken, now, naturalKey);
        episode = {
          episodeId: String(existingEp.episode_id),
          naturalKey,
          personaId: input.personaId,
          dayDate,
          title: String(existingEp.title),
          summary,
          surfaces: JSON.parse(String(existingEp.surfaces_json)) as string[],
          factToken: nextToken,
          createdAt: Number(existingEp.created_at),
          updatedAt: now,
        };
      } else {
        episode = {
          episodeId: newToken("ep"),
          naturalKey,
          personaId: input.personaId,
          dayDate,
          title: matched.label,
          summary,
          surfaces,
          factToken: nextToken,
          createdAt: now,
          updatedAt: now,
        };
        this.db
          .prepare(
            `INSERT INTO shared_episodes (episode_id, natural_key, persona_id, day_date, title, summary, surfaces_json, fact_token, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            episode.episodeId,
            episode.naturalKey,
            episode.personaId,
            episode.dayDate,
            episode.title,
            episode.summary,
            JSON.stringify(episode.surfaces),
            episode.factToken,
            episode.createdAt,
            episode.updatedAt,
          );
      }

      const evidencePrimitive = genericRead ? "use:read" :
        matched.kind === "move"
          ? "move"
          : matched.kind === "interact"
            ? "interact"
            : matched.kind === "evolve"
              ? "evolve"
              : matched.actionId.startsWith("observe:")
                ? "observe"
                : matched.actionId.startsWith("reserve:")
                  ? "reserve"
                  : matched.actionId.startsWith("release:")
                    ? "release"
                    : matched.actionId.startsWith("take:")
                      ? "take"
                      : matched.actionId.startsWith("place:")
                        ? "place"
                        : matched.kind === "use"
                          ? matched.actionId.split(":", 2).join(":")
                          : matched.actionId.startsWith("acquire:")
                            ? "acquire"
                            : matched.kind === "wear"
                              ? "wear"
                              : matched.kind === "takeoff"
                                ? "takeoff"
                                : matched.kind === "craft"
                                  ? "craft"
                                  : "activity";
      let evItemId: string | undefined;
      let evContainerId: string | undefined;
      let evFromRef: string | undefined =
        matched.kind === "move" ? presence.currentLocationId : undefined;
      let evToRef: string | undefined =
        matched.kind === "move" ? nextLocationId : undefined;
      let updatedItemProj: WorldItemProjection | undefined;
      let updatedContainerRec: WorldContainerRecord | undefined;
      let updatedObservationRec: ItemObservationRecord | undefined;
      let updatedReservationRec: ItemReservationRecord | undefined;

      if (matched.kind === "wear" && woreItemId) {
        evItemId = woreItemId;
        evFromRef = woreFromRef ?? `place:${nextLocationId}`;
        evToRef = `actor_worn:${input.personaId}`;
        evContainerId = woreContainerId;
        updatedItemProj = this.getItemProjection(evItemId) ?? undefined;
        if (updatedItemProj) {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO item_ledger (
                 ledger_id, effect_key, world_id, item_id, actor_id, primitive,
                 from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
               ) VALUES (?, ?, 'default_world', ?, ?, 'wear', ?, ?, 0, ?, ?, ?, ?, ?)`,
            )
            .run(
              newToken("led"),
              `ledger:${input.idempotencyKey}`,
              evItemId,
              input.personaId,
              evFromRef,
              evToRef,
              summary,
              event.eventId,
              Math.max(0, updatedItemProj.revision - 1),
              updatedItemProj.revision,
              now,
            );
        }
      } else if (matched.kind === "takeoff" && tookOffItemId) {
        evItemId = tookOffItemId;
        evFromRef = `actor_worn:${input.personaId}`;
        evToRef = tookOffToRef ?? `actor_held:${input.personaId}`;
        evContainerId = tookOffContainerId;
        updatedItemProj = this.getItemProjection(evItemId) ?? undefined;
        if (tookOffContainerId) {
          updatedContainerRec = this.getContainer(tookOffContainerId) ?? undefined;
        }
        if (updatedItemProj) {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO item_ledger (
                 ledger_id, effect_key, world_id, item_id, actor_id, primitive,
                 from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
               ) VALUES (?, ?, 'default_world', ?, ?, 'takeoff', ?, ?, 0, ?, ?, ?, ?, ?)`,
            )
            .run(
              newToken("led"),
              `ledger:${input.idempotencyKey}`,
              evItemId,
              input.personaId,
              evFromRef,
              evToRef,
              summary,
              event.eventId,
              Math.max(0, updatedItemProj.revision - 1),
              updatedItemProj.revision,
              now,
            );
        }
      } else if (matched.kind === "craft" && craftedItemId) {
        evItemId = craftedItemId;
        evFromRef = craftedFromRef ?? `place:${nextLocationId}`;
        evToRef = craftedToRef ?? `actor_held:${input.personaId}`;
        evContainerId = craftedContainerId;
        updatedItemProj = this.getItemProjection(evItemId) ?? undefined;
        if (craftedContainerId) {
          updatedContainerRec = this.getContainer(craftedContainerId) ?? undefined;
        }
        if (updatedItemProj) {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO item_ledger (
                 ledger_id, effect_key, world_id, item_id, actor_id, primitive,
                 from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
               ) VALUES (?, ?, 'default_world', ?, ?, 'craft', ?, ?, ?, ?, ?, 0, 1, ?)`,
            )
            .run(
              newToken("led"),
              `ledger:${input.idempotencyKey}`,
              evItemId,
              input.personaId,
              evFromRef,
              evToRef,
              craftedServings,
              summary,
              event.eventId,
              now,
            );
        }
      } else if (matched.kind === "acquire" && acquiredItemId) {
        evItemId = acquiredItemId;
        evFromRef = acquiredFromSourceId ?? nextLocationId;
        evToRef = `actor_held:${input.personaId}`;
        updatedItemProj = this.getItemProjection(evItemId) ?? undefined;
        if (updatedItemProj) {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO item_ledger (
                 ledger_id, effect_key, world_id, item_id, actor_id, primitive,
                 from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
               ) VALUES (?, ?, 'default_world', ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)`,
            )
            .run(
              newToken("led"),
              `ledger:${input.idempotencyKey}`,
              evItemId,
              input.personaId,
              "acquire",
              evFromRef,
              evToRef,
              acquiredServings,
              summary,
              event.eventId,
              now,
            );
        }
      } else if (matched.kind === "take" || matched.kind === "place" || matched.kind === "use") {
        evItemId = input.targetItemId ?? input.actionId.slice(evidencePrimitive.length + 1);
        evContainerId = matched.targetContainerId;
        updatedItemProj = consumedItemProj ?? (this.getItemProjection(evItemId) ?? undefined);
        if (matched.kind === "take") {
          evFromRef = `place:${nextLocationId}`;
          evToRef = `actor_held:${input.personaId}`;
        } else if (matched.kind === "place") {
          evContainerId =
            input.targetContainerId?.trim() ||
            input.targetSlotId?.trim() ||
            `slot:${nextLocationId}:surface`;
          updatedContainerRec = this.getContainer(evContainerId) ?? undefined;
          evFromRef = `actor_held:${input.personaId}`;
          evToRef = evContainerId;
        } else {
          if (updatedItemProj?.containerId && !evContainerId) {
            evContainerId = updatedItemProj.containerId;
          }
          evFromRef = updatedItemProj?.placementType === "actor_held" ? `actor_held:${input.personaId}` : `place:${nextLocationId}`;
          evToRef = evFromRef;
        }
        if (updatedItemProj) {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO item_ledger (
                 ledger_id, effect_key, world_id, item_id, actor_id, primitive,
                 from_ref, to_ref, quantity_delta, reason, event_id, pre_revision, post_revision, created_at
               ) VALUES (?, ?, 'default_world', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              newToken("led"),
              `ledger:${input.idempotencyKey}`,
              evItemId,
              input.personaId,
              evidencePrimitive,
              evFromRef || nextLocationId,
              evToRef || nextLocationId,
              ledgerQuantityDelta,
              summary,
              event.eventId,
              Math.max(0, updatedItemProj.revision - 1),
              updatedItemProj.revision,
              now,
            );
        }
      } else if (matched.kind === "observe") {
        const obsTarget = input.actionId.slice("observe:".length).trim();
        if (this.getContainer(obsTarget)) evContainerId = obsTarget;
        if (this.getItemProjection(obsTarget)) evItemId = obsTarget;
        updatedObservationRec = this.getItemObservation(input.personaId, obsTarget);
      } else if (matched.kind === "reserve") {
        evItemId = (input.targetItemId || input.actionId.slice("reserve:".length)).trim();
        const resvRows = this.listItemReservations(evItemId);
        updatedReservationRec = resvRows.find((r) => r.personaId === input.personaId && r.status === "active");
      } else if (matched.kind === "release") {
        const resvId = (input.reservationId || input.actionId.slice("release:".length)).trim();
        const row = this.db
          .prepare("SELECT * FROM item_reservations WHERE reservation_id = ?")
          .get(resvId) as Record<string, unknown> | undefined;
        if (row) {
          evItemId = String(row.item_id);
          updatedReservationRec = {
            reservationId: String(row.reservation_id),
            worldId: String(row.world_id),
            itemId: String(row.item_id),
            holderActivityId: String(row.holder_activity_id),
            personaId: String(row.persona_id),
            quantity: Number(row.quantity),
            expiresAt: Number(row.expires_at),
            fenceToken: String(row.fence_token),
            status: String(row.status) as ItemReservationStatus,
          };
        }
      }

      const evidenceTargetRef =
        matched.kind === "move"
          ? nextLocationId
          : matched.kind === "interact"
            ? matched.targetObjectId ?? matched.actionId.replace(/^interact:/, "")
            : matched.kind === "place"
              ? evContainerId ?? evItemId ?? nextLocationId
              : matched.kind === "observe"
                ? input.actionId.slice("observe:".length).trim()
                : evItemId ?? nextLocationId;
      const evidence: EffectEvidence = {
        evidenceId: newToken("evid"),
        worldId: "default_world",
        actorId: input.personaId,
        personaId: input.personaId,
        activityId: activity.activityId,
        stepId: input.stepId?.trim() || activity.activityId,
        eventId: event.eventId,
        factToken: nextToken,
        actionId: matched.actionId,
        primitive: evidencePrimitive,
        targetRef: evidenceTargetRef,
        preRevision,
        postRevision,
        ...(evFromRef ? { fromRef: evFromRef } : {}),
        ...(evToRef ? { toRef: evToRef } : {}),
        locationId: nextLocationId,
        ...(evItemId ? { itemId: evItemId } : {}),
        ...(evContainerId ? { containerId: evContainerId } : {}),
        outcome: "committed",
        occurredAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO effect_evidence (
            evidence_id, world_id, persona_id, activity_id, step_id, event_id,
            fact_token, action_id, primitive, target_ref, pre_revision, post_revision,
            from_ref, to_ref, location_id, item_id, container_id, outcome, occurred_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          evidence.evidenceId,
          evidence.worldId,
          evidence.actorId,
          evidence.activityId,
          evidence.stepId,
          evidence.eventId,
          evidence.factToken,
          evidence.actionId,
          evidence.primitive,
          evidence.targetRef,
          evidence.preRevision,
          evidence.postRevision,
          evidence.fromRef ?? null,
          evidence.toRef ?? null,
          evidence.locationId ?? null,
          evidence.itemId ?? null,
          evidence.containerId ?? null,
          evidence.outcome,
          evidence.occurredAt,
        );

      if (matched.kind === "observe" && updatedObservationRec) {
        this.db
          .prepare("UPDATE item_observations SET evidence_id = ? WHERE persona_id = ? AND target_ref = ?")
          .run(evidence.evidenceId, input.personaId, updatedObservationRec.targetRef);
        updatedObservationRec = { ...updatedObservationRec, evidenceId: evidence.evidenceId };
      }

      const receipt: CommitReceipt = {
        receiptId: newToken("rcpt"),
        personaId: input.personaId,
        idempotencyKey: input.idempotencyKey,
        actionId: matched.actionId,
        accepted: true,
        replayed: false,
        reasonCode: "COMMITTED",
        authorityDelta: 1,
        factToken: nextToken,
        authorityEpoch: presence.authorityEpoch,
        runtimeGeneration: presence.runtimeGeneration,
        forgedAttemptIgnored,
        activity,
        event,
        episode,
        evidences: [evidence],
        ...(updatedObject ? { updatedObject } : {}),
        ...(updatedPlace ? { updatedPlace } : {}),
        ...(updatedItemProj ? { item: updatedItemProj } : {}),
        ...(updatedContainerRec ? { container: updatedContainerRec } : {}),
        ...(updatedReservationRec ? { reservation: updatedReservationRec } : {}),
        ...(updatedObservationRec ? { observation: updatedObservationRec } : {}),
        createdAt: now,
      };
      this.advanceExplorationProgress(input.personaId, {
        source: "intent",
        actionId: matched.actionId,
        locationId: nextLocationId,
        text: sanitizeBoundedNote(input.note, 120) || summary,
        nowMs: now,
      });
      this.saveReceipt(receipt, payloadDigest);
      this.queueInvalidation(input.personaId, nextToken, eventKind);
      return receipt;
    });
  }

  private saveReceipt(receipt: CommitReceipt, payloadDigest: string): void {
    this.db
      .prepare(
        `INSERT INTO commit_receipts (receipt_id, persona_id, idempotency_key, payload_digest, receipt_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        receipt.receiptId,
        receipt.personaId,
        receipt.idempotencyKey,
        payloadDigest,
        JSON.stringify(receipt),
        receipt.createdAt,
      );
  }

  listEffectEvidences(
    personaId: string,
    options?: ListEffectEvidencesOptions,
  ): EffectEvidence[] {
    const clauses: string[] = ["persona_id = ?"];
    const params: Array<string | number> = [personaId];

    if (options?.dayDate) {
      const tz = options.timeZone || "Asia/Shanghai";
      const anchor = Date.parse(`${options.dayDate}T12:00:00Z`);
      if (Number.isFinite(anchor)) {
        const { dayStartMs, dayEndMs } = getLocalTimeParts(anchor, tz);
        clauses.push("occurred_at >= ? AND occurred_at < ?");
        params.push(dayStartMs, dayEndMs);
      }
    }
    if (options?.sinceMs !== undefined) {
      clauses.push("occurred_at >= ?");
      params.push(options.sinceMs);
    }
    if (options?.untilMs !== undefined) {
      clauses.push("occurred_at <= ?");
      params.push(options.untilMs);
    }
    if (options?.actionId) {
      clauses.push("action_id = ?");
      params.push(options.actionId);
    }
    if (options?.primitive) {
      clauses.push("primitive = ?");
      params.push(options.primitive);
    }
    const limit = Math.max(1, Math.min(500, Math.floor(options?.limit ?? 100)));
    const rows = this.db
      .prepare(
        `SELECT * FROM effect_evidence
         WHERE ${clauses.join(" AND ")}
         ORDER BY occurred_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(...params, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      evidenceId: String(r.evidence_id),
      worldId: String(r.world_id || "default_world"),
      actorId: String(r.persona_id),
      personaId: String(r.persona_id),
      activityId: String(r.activity_id),
      stepId: String(r.step_id),
      eventId: String(r.event_id),
      factToken: String(r.fact_token),
      actionId: String(r.action_id),
      primitive: String(r.primitive),
      targetRef: String(r.target_ref),
      preRevision: Number(r.pre_revision || 0),
      postRevision: Number(r.post_revision || 0),
      ...(r.from_ref ? { fromRef: String(r.from_ref) } : {}),
      ...(r.to_ref ? { toRef: String(r.to_ref) } : {}),
      ...(r.location_id ? { locationId: String(r.location_id) } : {}),
      ...(r.item_id ? { itemId: String(r.item_id) } : {}),
      ...(r.container_id ? { containerId: String(r.container_id) } : {}),
      outcome: String(r.outcome) as EffectEvidence["outcome"],
      occurredAt: Number(r.occurred_at || 0),
    }));
  }

  private failReceipt(
    presence: Pick<ActorPresence, "personaId" | "factToken" | "authorityEpoch" | "runtimeGeneration">,
    idempotencyKey: string,
    actionId: string,
    reasonCode: string,
    forgedAttemptIgnored: boolean,
  ): CommitReceipt {
    return {
      receiptId: newToken("rcpt"),
      personaId: presence.personaId,
      idempotencyKey,
      actionId,
      accepted: false,
      replayed: false,
      reasonCode,
      authorityDelta: 0,
      factToken: presence.factToken,
      authorityEpoch: presence.authorityEpoch,
      runtimeGeneration: presence.runtimeGeneration,
      forgedAttemptIgnored,
      createdAt: Date.now(),
    };
  }

  /** Atomic cross-call anti-storm execution gate (bounded attempts + lease + delivery_unknown fence). */
  tryAcquireExecution(
    naturalKey: string,
    maximumAttempts = 3,
    leaseMs = 30_000,
    nowMs = Date.now(),
  ): ExecutionLeaseResult {
    return this.runInTx(() => {
      const rows = this.db
        .prepare(`SELECT * FROM execution_guard WHERE natural_key = ? ORDER BY attempt_number DESC`)
        .all(naturalKey) as Array<Record<string, unknown>>;

      const latest = rows[0];
      if (latest) {
        const status = String(latest.status) as GuardAttemptStatus;
        if (status === "completed") {
          return {
            admitted: false,
            reasonCode: "ALREADY_COMPLETED",
            attemptNumber: Number(latest.attempt_number),
            maximumAttempts,
            status,
          };
        }
        if (status === "delivery_unknown") {
          return {
            admitted: false,
            reasonCode: "QUARANTINED_DELIVERY_UNKNOWN",
            attemptNumber: Number(latest.attempt_number),
            maximumAttempts,
            status,
          };
        }
        if (status === "leased" && Number(latest.lease_expires_at) > nowMs) {
          return {
            admitted: false,
            reasonCode: "LEASE_ACTIVE",
            attemptNumber: Number(latest.attempt_number),
            maximumAttempts,
            status,
          };
        }
      }

      const nextAttempt = rows.length + 1;
      if (nextAttempt > maximumAttempts) {
        return {
          admitted: false,
          reasonCode: "ATTEMPT_BUDGET_EXHAUSTED",
          attemptNumber: rows.length,
          maximumAttempts,
        };
      }

      const tokenId = newToken("exec");
      this.db
        .prepare(
          `INSERT INTO execution_guard (token_id, natural_key, attempt_number, maximum_attempts, status, lease_expires_at, created_at, settled_at)
           VALUES (?, ?, ?, ?, 'leased', ?, ?, NULL)`,
        )
        .run(tokenId, naturalKey, nextAttempt, maximumAttempts, nowMs + leaseMs, nowMs);

      return {
        admitted: true,
        reasonCode: "ADMITTED",
        tokenId,
        attemptNumber: nextAttempt,
        maximumAttempts,
        status: "leased",
      };
    });
  }

  /** Linearize the last check and synchronous dispatch against other kernel
   * writers. runInTx commits before the returned promise is awaited. */
  withAutonomousTextSubmission<T>(input: {
    naturalKey: string;
    tokenId: string;
    attemptNumber: number;
    actor: Pick<ActorPresence, "personaId" | "runtimeGeneration" | "authorityEpoch" | "factToken">;
    switches: readonly KillSwitchKey[];
    budget: ConsumeTaskBudgetResult;
    spendDayStartMs: number;
    spendDayEndMs: number;
  }, submit: () => T): T {
    return this.runInTx(() => {
      const { actor, budget, naturalKey, tokenId, attemptNumber } = input;
      const lease = this.db.prepare(`SELECT * FROM execution_guard WHERE natural_key = ?
        ORDER BY attempt_number DESC LIMIT 1`).get(naturalKey);
      if (!lease || lease.token_id !== tokenId || lease.attempt_number !== attemptNumber ||
          lease.status !== "leased" || lease.settled_at !== null || attemptNumber < 1 ||
          attemptNumber > Number(lease.maximum_attempts)) {
        throw new Error("EXECUTION_GUARD_BLOCKED: STALE_ATTEMPT");
      }
      const current = this.db.prepare(`SELECT * FROM actor_presence WHERE persona_id = ?`).get(actor.personaId);
      if (!current || current.enabled !== 1 || current.posture === "sleeping" ||
          current.runtime_generation !== actor.runtimeGeneration || current.authority_epoch !== actor.authorityEpoch ||
          current.fact_token !== actor.factToken) {
        throw new Error("EXECUTION_GUARD_BLOCKED: STALE_ACTOR");
      }
      for (const key of ["autonomous_cycle" as const, ...input.switches]) {
        if (this.isKillSwitchDisabled(key)) throw new Error(`KILL_SWITCH_ACTIVE:${key}`);
      }
      const task = this.getTaskBudgetLedger(naturalKey);
      const day = budget.actorDaily?.dayDate;
      if (!budget.allowed || !task || !day || !budget.ledger || task.personaId !== actor.personaId ||
          budget.ledger.naturalKey !== naturalKey || task.taskType !== budget.ledger.taskType ||
          task.exhausted || task.textAttempts < 1 || task.textAttempts !== budget.ledger.textAttempts ||
          task.updatedAt !== budget.ledger.updatedAt || budget.worldDaily?.dayDate !== day ||
          (this.getDailyBudgetTotal(day, `actor:${actor.personaId}`)?.textAttempts ?? 0) < budget.actorDaily!.textAttempts ||
          (this.getDailyBudgetTotal(day, "world")?.textAttempts ?? 0) < budget.worldDaily.textAttempts) {
        throw new Error("EXECUTION_GUARD_BLOCKED: STALE_TASK_BUDGET");
      }
      const now = Date.now();
      if (!(Number(lease.created_at) <= now && now < Number(lease.lease_expires_at) &&
            task.updatedAt <= now && dayString(now) === day &&
            input.spendDayStartMs <= now && now < input.spendDayEndMs)) {
        throw new Error("EXECUTION_GUARD_BLOCKED: EXPIRED_SUBMISSION");
      }
      return submit();
    });
  }

  /** Linearize execution-lease verification and synchronous submission for non-persona scopes (e.g. WorldAgent). */
  withExecutionLeaseSubmission<T>(input: {
    naturalKey: string;
    tokenId: string;
    attemptNumber: number;
    switches?: readonly KillSwitchKey[];
    nowMs?: number;
  }, submit: () => T): T {
    return this.runInTx(() => {
      const { naturalKey, tokenId, attemptNumber } = input;
      const lease = this.db
        .prepare(
          `SELECT * FROM execution_guard WHERE natural_key = ?
           ORDER BY attempt_number DESC LIMIT 1`,
        )
        .get(naturalKey) as Record<string, unknown> | undefined;
      if (
        !lease ||
        lease.token_id !== tokenId ||
        Number(lease.attempt_number) !== attemptNumber ||
        lease.status !== "leased" ||
        lease.settled_at !== null ||
        attemptNumber < 1 ||
        attemptNumber > Number(lease.maximum_attempts)
      ) {
        throw new Error("EXECUTION_GUARD_BLOCKED: STALE_ATTEMPT");
      }
      for (const key of input.switches ?? []) {
        if (this.isKillSwitchDisabled(key)) {
          throw new Error(`KILL_SWITCH_ACTIVE:${key}`);
        }
      }
      const now = input.nowMs ?? Date.now();
      if (!(Number(lease.created_at) <= now && now < Number(lease.lease_expires_at))) {
        throw new Error("EXECUTION_GUARD_BLOCKED: EXPIRED_SUBMISSION");
      }
      return submit();
    });
  }

  settleExecution(
    tokenId: string,
    status: "completed" | "failed" | "delivery_unknown",
    nowMs = Date.now(),
  ): boolean {
    const res = this.db
      .prepare(
        `UPDATE execution_guard SET status = ?, settled_at = ? WHERE token_id = ? AND status = 'leased'`,
      )
      .run(status, nowMs, tokenId);
    return Number(res.changes) === 1;
  }

  recordPartialActivityState(input: {
    personaId: string;
    activityId: string;
    actionId: string;
    title: string;
    locationId: string;
    reasonCode: string;
    factToken: string;
  }): KernelActivity {
    return this.runInTx(() => {
      const now = Date.now();
      this.db
        .prepare(
          `INSERT INTO life_activities (
             activity_id, persona_id, action_id, title, location_id, status,
             attempt_count, last_error, goal_id, proposal_id, fact_token, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'partial', 1, ?, NULL, NULL, ?, ?, ?)
           ON CONFLICT(activity_id) DO UPDATE SET
             action_id = excluded.action_id,
             title = excluded.title,
             location_id = excluded.location_id,
             status = 'partial',
             last_error = excluded.last_error,
             fact_token = excluded.fact_token,
             updated_at = excluded.updated_at`,
        )
        .run(
          input.activityId,
          input.personaId,
          input.actionId,
          input.title,
          input.locationId,
          input.reasonCode,
          input.factToken,
          now,
          now,
        );
      const row = this.db
        .prepare("SELECT * FROM life_activities WHERE activity_id = ?")
        .get(input.activityId) as Record<string, unknown>;
      return this.mapActivity(row);
    });
  }

  /** Bounded retry (max 5 attempts) transitioning to terminal `needs_attention`. */
  recordBoundedActivityFailure(
    personaId: string,
    activityId: string,
    errorReason: string,
    maxAttempts = 5,
  ): KernelActivity | null {
    return this.runInTx(() => {
      const row = this.db
        .prepare(`SELECT * FROM life_activities WHERE persona_id = ? AND activity_id = ?`)
        .get(personaId, activityId) as Record<string, unknown> | undefined;
      if (!row) return null;
      const nextCount = Number(row.attempt_count) + 1;
      const nextStatus: ActivityStatus =
        nextCount >= maxAttempts ? "needs_attention" : "planned";
      const now = Date.now();
      this.db
        .prepare(
          `UPDATE life_activities
           SET attempt_count = ?, status = ?, last_error = ?, updated_at = ?
           WHERE activity_id = ?`,
        )
        .run(nextCount, nextStatus, errorReason, now, activityId);
      const updated = this.db
        .prepare(`SELECT * FROM life_activities WHERE activity_id = ?`)
        .get(activityId) as Record<string, unknown>;
      return this.mapActivity(updated);
    });
  }

  private mapActivity(r: Record<string, unknown>): KernelActivity {
    return {
      activityId: String(r.activity_id),
      personaId: String(r.persona_id),
      actionId: String(r.action_id),
      title: String(r.title),
      locationId: String(r.location_id),
      status: String(r.status) as ActivityStatus,
      attemptCount: Number(r.attempt_count),
      lastError: r.last_error ? String(r.last_error) : undefined,
      goalId: r.goal_id ? String(r.goal_id) : undefined,
      proposalId: r.proposal_id ? String(r.proposal_id) : undefined,
      factToken: String(r.fact_token),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  private canRecallAt(personaId: string, placeId: string, containerId?: string | null): boolean {
    const place = this.getPlace(placeId);
    if (!place || place.isPrivate || !this.isPlaceAuthorizedForActor(place, personaId)) return false;
    if (!containerId) return true;
    const slot = this.getContainer(containerId);
    return !!slot?.isOpen && slot.placeId === placeId && this.isContainerAuthorizedForActor(slot, personaId);
  }

  // The outlet obtains facts from the same actor/permission/evidence join as progress.
  // Do not expose the internal proof list as part of the public world snapshot.
  readingFactsForClaims(personaId: string) {
    if (this.isKillSwitchDisabled("s5_reality_projection") || !this.usesReadingRules()) return [];
    const actor = this.ensurePresence(personaId);
    if (!actor.enabled || actor.posture === "sleeping" || !this.canRecallAt(personaId, actor.currentLocationId)) return [];
    const now = Date.now();
    const visible = [...this.listAuthorizedItems(personaId, { placementType: "actor_held" }),
      ...this.listAuthorizedItems(personaId, {placeId: actor.currentLocationId})];
    const reads = authorizedReads(this.db, personaId, visible, now,
      (place, container) => this.canRecallAt(personaId, place, container));
    if (!reads.length) return [];
    const { dayStartMs } = getLocalTimeParts(now, "Asia/Shanghai");
    const lit = readingLight(this.db, now, visible);
    const seen = new Set<string>();
    return reads.flatMap(r => {
      const day: "today" | "yesterday" | "earlier" = Number(r.occurred_at) >= dayStartMs ? "today" :
        Number(r.occurred_at) >= dayStartMs - 86400000 ? "yesterday" : "earlier";
      const key = `${day}:${r.item_id}`;
      if (seen.has(key)) return [];
      seen.add(key);
      const item = visible.find(it => it.itemId === r.item_id)!;
      return [{ itemId: item.itemId, title: item.name, day,
        current: lit && actor.posture === "reading" && r.fact_token === actor.factToken &&
          r.location_id === actor.currentLocationId && day === "today" }];
    });
  }

  getSnapshot(personaId: string, options?: { nowMs?: number }): KernelSnapshot {
    const snapshotNow = options?.nowMs ?? Date.now();
    const places = this.listPlaces({ personaId });
    const presence = this.ensurePresence(personaId);
    const opportunity = this.computeDecisionOpportunity(personaId);
    const goals = this.listGoals(personaId);
    const proposals = this.visibleProposals(personaId);
    const projectItems = !this.isKillSwitchDisabled("s5_reality_projection");
    const visibleFacts = projectItems ? "" : `AND fact_token NOT IN (
      SELECT fact_token FROM committed_events WHERE persona_id = ? AND kind IN ${ITEM_EVENT_KINDS_SQL}
    )`;
    const historyParams = projectItems ? [personaId] : [personaId, personaId];
    const visibleHistory = this.historyFilter(personaId);
    const recentActivities = (
      this.db
        .prepare(
          `SELECT * FROM life_activities WHERE persona_id = ? ${visibleFacts} ORDER BY updated_at DESC LIMIT 20`,
        )
        .all(...historyParams) as Array<Record<string, unknown>>
    ).filter(visibleHistory).map((r) => this.mapActivity(r));
    const objects = opportunity.currentLocation.isPrivate
      ? []
      : this.listObjects(opportunity.currentLocation.placeId, { personaId });
    const allPublicObjects = this.listObjects(undefined, { personaId }).filter(obj =>
      !obj.projectionOnly || (projectItems && obj.placeId === presence.currentLocationId));
    const recentEvents = (
      this.db
        .prepare(
          `SELECT * FROM committed_events WHERE persona_id = ?
           ${projectItems ? "" : `AND kind NOT IN ${ITEM_EVENT_KINDS_SQL}`}
           ORDER BY occurred_at DESC, rowid DESC LIMIT 20`,
        )
        .all(personaId) as Array<Record<string, unknown>>
    ).filter(visibleHistory).map((r) => this.mapCommittedEvent(r));
    const episodes = (
      this.db
        .prepare(
          `SELECT * FROM shared_episodes WHERE persona_id = ? ${visibleFacts} ORDER BY updated_at DESC LIMIT 20`,
        )
        .all(...historyParams) as Array<Record<string, unknown>>
    ).filter(visibleHistory).map((r) => ({
      episodeId: String(r.episode_id),
      naturalKey: String(r.natural_key),
      personaId: String(r.persona_id),
      dayDate: String(r.day_date),
      title: String(r.title),
      summary: String(r.summary),
      surfaces: JSON.parse(String(r.surfaces_json)) as string[],
      factToken: String(r.fact_token),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }));
    const knowledge = this.listKnowledge(personaId);

    const guardRows = this.db
      .prepare(`SELECT status, COUNT(*) as cnt FROM execution_guard GROUP BY status`)
      .all() as Array<Record<string, unknown>>;
    const byStatus = new Map<string, number>();
    let totalRecords = 0;
    for (const r of guardRows) {
      const cnt = Number(r.cnt);
      byStatus.set(String(r.status), cnt);
      totalRecords += cnt;
    }
    const needsRow = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM life_activities WHERE persona_id = ? AND status = 'needs_attention'`,
      )
      .get(personaId) as Record<string, unknown>;

    const minimapLayout = this.getMinimapLayout();
    const regions = this.listRegions();
    const slots = this.listSlots();
    const discoverableSlots = this.listDiscoverableSlots();
    const explorationProgress = this.listExplorationProgress(personaId);
    const regionAffinities = this.computePersonaRegionAffinities(personaId);

    const worldWeather = evaluateWorldWeather(snapshotNow, { db: this.db });
    const heldItems = projectItems ? this.listAuthorizedItems(personaId, { placementType: "actor_held" }) : [];
    const wornItems = projectItems ? this.listAuthorizedItems(personaId, { placementType: "actor_worn" }) : [];
    const placeItems = !projectItems || opportunity.currentLocation.isPrivate
      ? []
      : this.listAuthorizedItems(personaId, {
          placeId: opportunity.currentLocation.placeId,
        });
    const authorizedContainers = projectItems ? this.listAuthorizedContainers(personaId, {placeId: presence.currentLocationId}) : [];
    const itemObservations = projectItems ? this.listItemObservations(personaId) : [];
    const placeSources =
      projectItems &&
      !opportunity.currentLocation.isPrivate &&
      this.isPlaceAuthorizedForActor(opportunity.currentLocation, personaId)
        ? listPlaceSourceStatuses(this.db, opportunity.currentLocation.placeId, snapshotNow)
        : undefined;
    const availableRecipes = projectItems
      ? evaluateAvailableRecipes(this.db, this, personaId, snapshotNow, presence.currentLocationId)
      : undefined;
    let readingContext: KernelSnapshot["readingContext"];
    if (projectItems && presence.enabled && presence.posture !== "sleeping" && this.usesReadingRules() &&
        !opportunity.currentLocation.isPrivate && this.isPlaceAuthorizedForActor(opportunity.currentLocation, personaId)) {
      const now = snapshotNow;
      const visible = [...heldItems, ...placeItems];
      const lit = readingLight(this.db, now, visible);
      const progressText = readingProgress(this.db, personaId, visible, lit, now,
        (placeId, containerId) => this.canRecallAt(personaId, placeId, containerId));
      readingContext = { lit, ...(progressText ? { progressText } : {}) };
    }

    const recentExperiences = this.listRecentActorExperiences(personaId, { limit: 15 });
    const needs = this.getActorNeeds(personaId, snapshotNow);
    const socialContext = this.getSocialSnapshot(personaId, snapshotNow);
    const activeWorldEvents = this.listWorldEvents({
      status: "active",
      activeAtMs: snapshotNow,
    }).filter(
      (evt) => evt.eventKind === "weather_gust" || evt.placeId === presence.currentLocationId,
    );

    return {
      places,
      minimapLayout,
      presence,
      opportunity,
      objects: projectItems ? objects : objects.filter(obj => !obj.projectionOnly),
      allPublicObjects,
      goals,
      proposals,
      recentActivities,
      recentEvents,
      episodes,
      knowledge,
      guardSummary: {
        totalRecords,
        completed: byStatus.get("completed") ?? 0,
        deliveryUnknown: byStatus.get("delivery_unknown") ?? 0,
        leased: byStatus.get("leased") ?? 0,
        needsAttentionActivities: Number(needsRow?.cnt ?? 0),
      },
      regions,
      slots,
      discoverableSlots,
      explorationProgress,
      regionAffinities,
      worldWeather,
      recentExperiences,
      needs,
      socialContext,
      activeWorldEvents,
      ...(readingContext ? { readingContext } : {}),
      ...(projectItems ? { heldItems, wornItems, placeItems, authorizedContainers, itemObservations, placeSources, availableRecipes } : {}),
    };
  }

  private clampNeed(value: number): number {
    return Math.max(0, Math.min(100, Math.round(value)));
  }

  getActorNeeds(personaId: string, nowMs = Date.now()): ActorNeedsRecord {
    const needsRow = this.db
      .prepare("SELECT hunger, fatigue, mood, updated_at FROM actor_needs WHERE persona_id = ?")
      .get(personaId) as { hunger?: number; fatigue?: number; mood?: number; updated_at?: number } | undefined;
    const presenceRow = this.db
      .prepare("SELECT posture, updated_at FROM actor_presence WHERE persona_id = ?")
      .get(personaId) as { posture?: string; updated_at?: number } | undefined;

    const baseHunger = needsRow ? Number(needsRow.hunger ?? 25) : 25;
    const baseFatigue = needsRow ? Number(needsRow.fatigue ?? 20) : 20;
    const baseMood = needsRow ? Number(needsRow.mood ?? 75) : 75;
    const updatedAt = needsRow
      ? Number(needsRow.updated_at ?? nowMs)
      : presenceRow
        ? Number(presenceRow.updated_at ?? nowMs)
        : nowMs;

    const elapsedMs = Math.max(0, nowMs - updatedAt);
    const elapsedMinutes = elapsedMs / 60_000;
    const isSleeping = presenceRow?.posture === "sleeping";
    const hungerDrift = isSleeping
      ? Math.floor((elapsedMinutes * 2) / 60)
      : Math.floor((elapsedMinutes * 4) / 60);
    const fatigueDrift = isSleeping
      ? -Math.floor((elapsedMinutes * 5) / 60)
      : Math.floor((elapsedMinutes * 3) / 60);

    return {
      hunger: this.clampNeed(baseHunger + hungerDrift),
      fatigue: this.clampNeed(baseFatigue + fatigueDrift),
      mood: this.clampNeed(baseMood),
      updatedAt,
    };
  }

  private applyActorNeedsDeltaInTx(
    personaId: string,
    now: number,
    delta: { hungerDelta?: number; fatigueDelta?: number; moodDelta?: number; fatigueSet?: number },
  ): ActorNeedsRecord {
    const base = this.getActorNeeds(personaId, now);
    const nextHunger = this.clampNeed(base.hunger + (delta.hungerDelta ?? 0));
    const nextFatigue =
      delta.fatigueSet !== undefined
        ? this.clampNeed(delta.fatigueSet)
        : this.clampNeed(base.fatigue + (delta.fatigueDelta ?? 0));
    const nextMood = this.clampNeed(base.mood + (delta.moodDelta ?? 0));
    this.db
      .prepare(
        `INSERT INTO actor_needs (persona_id, hunger, fatigue, mood, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(persona_id) DO UPDATE SET
           hunger = excluded.hunger,
           fatigue = excluded.fatigue,
           mood = excluded.mood,
           updated_at = excluded.updated_at`,
      )
      .run(personaId, nextHunger, nextFatigue, nextMood, now);
    return {
      hunger: nextHunger,
      fatigue: nextFatigue,
      mood: nextMood,
      updatedAt: now,
    };
  }

  private isPublicSocialPlace(place: WorldPlace | null | undefined): place is WorldPlace {
    if (!place) return false;
    if (place.isPrivate || place.placeId === "private-storage") return false;
    if (place.scope === "residence" || place.placeId.startsWith("residence-") || place.ownerPersonaId) {
      return false;
    }
    return true;
  }

  private mapSocialEvent(r: Record<string, unknown>): WorldSocialEventRecord {
    return {
      eventId: String(r.event_id),
      worldId: String(r.world_id || "default_world"),
      placeId: String(r.place_id),
      actorId: String(r.actor_id),
      targetId: r.target_id ? String(r.target_id) : null,
      kind: String(r.kind),
      summary: String(r.summary),
      text: r.text ? String(r.text) : null,
      createdAt: Number(r.created_at),
    };
  }

  private mapSocialInvitation(r: Record<string, unknown>, nowMs?: number): SocialInvitationRecord {
    const rawStatus = String(r.status) as SocialInvitationStatus;
    const expiresAt = Number(r.expires_at);
    const effectiveStatus: SocialInvitationStatus =
      rawStatus === "pending" && nowMs !== undefined && nowMs >= expiresAt ? "expired" : rawStatus;
    return {
      invitationId: String(r.invitation_id),
      worldId: String(r.world_id || "default_world"),
      fromPersonaId: String(r.from_persona_id),
      toPersonaId: String(r.to_persona_id),
      activityKind: String(r.activity_kind),
      placeId: String(r.place_id),
      message: String(r.message),
      status: effectiveStatus,
      version: Number(r.version),
      expiresAt,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  private mapSocialBond(r: Record<string, unknown>): ActorSocialBondRecord {
    return {
      personaId: String(r.persona_id),
      peerId: String(r.peer_id),
      warmth: Number(r.warmth ?? 50),
      familiarity: Number(r.familiarity ?? 0),
      lastSummary: r.last_summary ? String(r.last_summary) : null,
      updatedAt: Number(r.updated_at),
    };
  }

  private insertSocialEventInTx(input: {
    placeId: string;
    actorId: string;
    targetId?: string | null;
    kind: string;
    summary: string;
    text?: string | null;
    createdAt: number;
  }): WorldSocialEventRecord {
    const eventId = newToken("soc");
    this.db
      .prepare(
        `INSERT INTO world_social_events (
           event_id, world_id, place_id, actor_id, target_id, kind, summary, text, created_at
         ) VALUES (?, 'default_world', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        eventId,
        input.placeId,
        input.actorId,
        input.targetId ?? null,
        input.kind,
        input.summary,
        input.text ?? null,
        input.createdAt,
      );
    return {
      eventId,
      worldId: "default_world",
      placeId: input.placeId,
      actorId: input.actorId,
      targetId: input.targetId ?? null,
      kind: input.kind,
      summary: input.summary,
      text: input.text ?? null,
      createdAt: input.createdAt,
    };
  }

  speakInWorld(input: SpeakInWorldInput): SpeakInWorldResult {
    return this.runInTx(() => {
      const personaId = typeof input.personaId === "string" ? input.personaId.trim() : "";
      const actorRow = this.db
        .prepare("SELECT * FROM actor_presence WHERE persona_id = ?")
        .get(personaId) as Record<string, unknown> | undefined;
      if (!actorRow) {
        return { accepted: false, reasonCode: "ACTOR_NOT_INITIALIZED" };
      }
      const presence = this.mapPresence(actorRow);
      if (!presence.enabled) {
        return { accepted: false, reasonCode: "ACTOR_DISABLED_FAIL_CLOSED" };
      }
      if (presence.posture === "sleeping") {
        return { accepted: false, reasonCode: "ACTOR_SLEEPING_LOCKED" };
      }
      if (input.expectedFactToken !== undefined && input.expectedFactToken !== presence.factToken) {
        return { accepted: false, reasonCode: "STALE_FACT_TOKEN" };
      }

      const rawText = typeof input.text === "string"
        ? input.text.replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
        : "";
      if (!rawText) {
        return { accepted: false, reasonCode: "EMPTY_TEXT" };
      }
      if (rawText.length > 120) {
        return { accepted: false, reasonCode: "TEXT_TOO_LONG" };
      }

      const place = this.getPlace(presence.currentLocationId);
      if (!place || place.isPrivate || !this.isPlaceAuthorizedForActor(place, personaId)) {
        return { accepted: false, reasonCode: "FORBIDDEN_PRIVATE_PLACE" };
      }

      let targetPersonaId: string | null = null;
      if (input.targetPersonaId !== undefined) {
        const cleanTarget = input.targetPersonaId.trim();
        if (!cleanTarget || cleanTarget === personaId) {
          return { accepted: false, reasonCode: "INVALID_TARGET" };
        }
        const targetRow = this.db
          .prepare("SELECT * FROM actor_presence WHERE persona_id = ?")
          .get(cleanTarget) as Record<string, unknown> | undefined;
        if (!targetRow) {
          return { accepted: false, reasonCode: "UNKNOWN_TARGET" };
        }
        const targetPresence = this.mapPresence(targetRow);
        if (!targetPresence.enabled) {
          return { accepted: false, reasonCode: "TARGET_DISABLED" };
        }
        if (targetPresence.currentLocationId !== presence.currentLocationId) {
          return { accepted: false, reasonCode: "TARGET_NOT_AT_LOCATION" };
        }
        targetPersonaId = cleanTarget;
      }

      const now = input.nowMs ?? Date.now();
      const summary = targetPersonaId
        ? `在「${place.name}」对 ${targetPersonaId} 说：${rawText}`.slice(0, 240)
        : `在「${place.name}」说道：${rawText}`.slice(0, 240);
      const event = this.insertSocialEventInTx({
        placeId: place.placeId,
        actorId: personaId,
        targetId: targetPersonaId,
        kind: "speak",
        summary,
        text: rawText,
        createdAt: now,
      });

      const nextToken = newToken("fact");
      this.db
        .prepare("UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?")
        .run(nextToken, now, personaId);
      this.queueInvalidation(personaId, nextToken, "social_spoken");

      const peerRows = this.db
        .prepare(
          `SELECT persona_id FROM actor_presence
           WHERE current_location_id = ? AND persona_id != ? AND enabled = 1`,
        )
        .all(place.placeId, personaId) as Array<{ persona_id?: string }>;
      const notifiedPersonaIds: string[] = [];
      for (const peerRow of peerRows) {
        const peerId = String(peerRow.persona_id || "");
        if (!peerId) continue;
        const peerPlaceAuth = this.isPlaceAuthorizedForActor(place, peerId);
        if (!peerPlaceAuth) continue;
        const peerToken = newToken("fact");
        this.db
          .prepare("UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?")
          .run(peerToken, now, peerId);
        this.upsertKnowledge(
          peerId,
          `social:heard:${personaId}`,
          `在「${place.name}」听到 ${personaId} 说：${rawText}`.slice(0, 220),
          "observed",
          peerToken,
        );
        this.queueInvalidation(peerId, peerToken, "social_peer_spoke");
        notifiedPersonaIds.push(peerId);
      }

      return {
        accepted: true,
        reasonCode: "SPOKEN",
        event,
        factToken: nextToken,
        notifiedPersonaIds,
      };
    });
  }

  sendSocialInvitation(input: SendSocialInvitationInput): SendSocialInvitationResult {
    return this.runInTx(() => {
      const fromPersonaId = typeof input.fromPersonaId === "string" ? input.fromPersonaId.trim() : "";
      const toPersonaId = typeof input.toPersonaId === "string" ? input.toPersonaId.trim() : "";
      if (!fromPersonaId || !toPersonaId || fromPersonaId === toPersonaId) {
        return { accepted: false, reasonCode: "INVALID_TARGET" };
      }

      const fromRow = this.db
        .prepare("SELECT * FROM actor_presence WHERE persona_id = ?")
        .get(fromPersonaId) as Record<string, unknown> | undefined;
      if (!fromRow) {
        return { accepted: false, reasonCode: "ACTOR_NOT_INITIALIZED" };
      }
      const fromPresence = this.mapPresence(fromRow);
      if (!fromPresence.enabled) {
        return { accepted: false, reasonCode: "ACTOR_DISABLED_FAIL_CLOSED" };
      }
      if (fromPresence.posture === "sleeping") {
        return { accepted: false, reasonCode: "ACTOR_SLEEPING_LOCKED" };
      }
      if (input.expectedFactToken !== undefined && input.expectedFactToken !== fromPresence.factToken) {
        return { accepted: false, reasonCode: "STALE_FACT_TOKEN" };
      }

      const toRow = this.db
        .prepare("SELECT * FROM actor_presence WHERE persona_id = ?")
        .get(toPersonaId) as Record<string, unknown> | undefined;
      if (!toRow) {
        return { accepted: false, reasonCode: "UNKNOWN_TARGET" };
      }
      const toPresence = this.mapPresence(toRow);
      if (!toPresence.enabled) {
        return { accepted: false, reasonCode: "TARGET_DISABLED" };
      }

      const activityKind = sanitizeBoundedNote(input.activityKind, 60);
      if (!activityKind) {
        return { accepted: false, reasonCode: "INVALID_ACTIVITY_KIND" };
      }
      const rawMsg = typeof input.message === "string"
        ? input.message.replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
        : "";
      if (!rawMsg) {
        return { accepted: false, reasonCode: "EMPTY_MESSAGE" };
      }
      if (rawMsg.length > 120) {
        return { accepted: false, reasonCode: "MESSAGE_TOO_LONG" };
      }

      const fromPlaces = this.listPlaces({ personaId: fromPersonaId });
      const toPlaces = this.listPlaces({ personaId: toPersonaId });
      const isReachableByBoth = (pid: string): WorldPlace | null => {
        const place = this.getPlace(pid);
        if (!this.isPublicSocialPlace(place)) return null;
        const pFrom = findShortestPublicPath(fromPlaces, fromPresence.currentLocationId, place.placeId);
        const pTo = findShortestPublicPath(toPlaces, toPresence.currentLocationId, place.placeId);
        if (!pFrom || !pTo) return null;
        return place;
      };

      let targetPlace: WorldPlace | null = null;
      if (input.placeId !== undefined) {
        const reqPlace = this.getPlace(input.placeId.trim());
        if (!this.isPublicSocialPlace(reqPlace)) {
          return { accepted: false, reasonCode: "FORBIDDEN_PRIVATE_PLACE" };
        }
        targetPlace = isReachableByBoth(reqPlace.placeId);
        if (!targetPlace) {
          return { accepted: false, reasonCode: "PLACE_UNREACHABLE" };
        }
      } else {
        const candidates = [
          fromPresence.currentLocationId,
          "seaside-cafe",
          "place-mxhq0052-d3c403",
          "lighthouse-square",
          ...fromPlaces.filter((p) => this.isPublicSocialPlace(p)).map((p) => p.placeId),
        ];
        for (const cid of candidates) {
          const matched = isReachableByBoth(cid);
          if (matched) {
            targetPlace = matched;
            break;
          }
        }
        if (!targetPlace) {
          return { accepted: false, reasonCode: "PLACE_UNREACHABLE" };
        }
      }

      const now = input.nowMs ?? Date.now();
      const ttlMs = input.ttlMs !== undefined ? Math.floor(input.ttlMs) : 30 * 60_000;
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
        return { accepted: false, reasonCode: "INVALID_TTL" };
      }

      const existingPendingRow = this.db
        .prepare(
          `SELECT * FROM world_social_invitations
           WHERE world_id = 'default_world' AND status = 'pending' AND expires_at > ?
             AND ((from_persona_id = ? AND to_persona_id = ?) OR (from_persona_id = ? AND to_persona_id = ?))
           LIMIT 1`,
        )
        .get(now, fromPersonaId, toPersonaId, toPersonaId, fromPersonaId) as Record<string, unknown> | undefined;
      if (existingPendingRow) {
        return {
          accepted: false,
          reasonCode: "PENDING_INVITATION_EXISTS",
          invitation: this.mapSocialInvitation(existingPendingRow, now),
        };
      }

      const invitationId = newToken("inv");
      const expiresAt = now + ttlMs;
      this.db
        .prepare(
          `INSERT INTO world_social_invitations (
             invitation_id, world_id, from_persona_id, to_persona_id, activity_kind,
             place_id, message, status, version, expires_at, created_at, updated_at
           ) VALUES (?, 'default_world', ?, ?, ?, ?, ?, 'pending', 1, ?, ?, ?)`,
        )
        .run(
          invitationId,
          fromPersonaId,
          toPersonaId,
          activityKind,
          targetPlace.placeId,
          rawMsg,
          expiresAt,
          now,
          now,
        );

      const invitation: SocialInvitationRecord = {
        invitationId,
        worldId: "default_world",
        fromPersonaId,
        toPersonaId,
        activityKind,
        placeId: targetPlace.placeId,
        message: rawMsg,
        status: "pending",
        version: 1,
        expiresAt,
        createdAt: now,
        updatedAt: now,
      };

      const event = this.insertSocialEventInTx({
        placeId: targetPlace.placeId,
        actorId: fromPersonaId,
        targetId: toPersonaId,
        kind: "invitation_sent",
        summary: `${fromPersonaId} 邀请 ${toPersonaId} 去「${targetPlace.name}」${activityKind}`.slice(0, 240),
        text: rawMsg,
        createdAt: now,
      });

      const nextFromToken = newToken("fact");
      const nextToToken = newToken("fact");
      this.db
        .prepare("UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?")
        .run(nextFromToken, now, fromPersonaId);
      this.db
        .prepare("UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?")
        .run(nextToToken, now, toPersonaId);
      this.queueInvalidation(fromPersonaId, nextFromToken, "social_invitation_sent");
      this.queueInvalidation(toPersonaId, nextToToken, "social_invitation_received");

      return {
        accepted: true,
        reasonCode: "INVITATION_SENT",
        invitation,
        event,
        factToken: nextFromToken,
      };
    });
  }

  respondSocialInvitation(input: RespondSocialInvitationInput): RespondSocialInvitationResult {
    return this.runInTx(() => {
      const personaId = typeof input.personaId === "string" ? input.personaId.trim() : "";
      const invitationId = typeof input.invitationId === "string" ? input.invitationId.trim() : "";
      const now = input.nowMs ?? Date.now();

      const invRow = this.db
        .prepare("SELECT * FROM world_social_invitations WHERE invitation_id = ?")
        .get(invitationId) as Record<string, unknown> | undefined;
      if (!invRow) {
        return { accepted: false, reasonCode: "INVITATION_NOT_FOUND" };
      }
      const inv = this.mapSocialInvitation(invRow);
      if (inv.toPersonaId !== personaId) {
        return { accepted: false, reasonCode: "FORBIDDEN_INVITATION_ACTOR" };
      }
      if (inv.status !== "pending") {
        return { accepted: false, reasonCode: "INVITATION_NOT_PENDING", invitation: inv };
      }
      if (inv.version !== input.expectedVersion) {
        return { accepted: false, reasonCode: "STALE_INVITATION_VERSION", invitation: inv };
      }
      if (now >= inv.expiresAt) {
        this.db
          .prepare(
            `UPDATE world_social_invitations
             SET status = 'expired', updated_at = ?
             WHERE invitation_id = ? AND status = 'pending' AND version = ?`,
          )
          .run(now, inv.invitationId, inv.version);
        return {
          accepted: false,
          reasonCode: "INVITATION_EXPIRED",
          invitation: { ...inv, status: "expired", updatedAt: now },
        };
      }

      const fromRow = this.db
        .prepare("SELECT * FROM actor_presence WHERE persona_id = ?")
        .get(inv.fromPersonaId) as Record<string, unknown> | undefined;
      const toRow = this.db
        .prepare("SELECT * FROM actor_presence WHERE persona_id = ?")
        .get(inv.toPersonaId) as Record<string, unknown> | undefined;
      if (!fromRow || !toRow) {
        return { accepted: false, reasonCode: "ACTOR_NOT_INITIALIZED" };
      }
      const fromPresence = this.mapPresence(fromRow);
      const toPresence = this.mapPresence(toRow);

      if (!toPresence.enabled) {
        return { accepted: false, reasonCode: "ACTOR_DISABLED_FAIL_CLOSED" };
      }
      if (toPresence.posture === "sleeping") {
        return { accepted: false, reasonCode: "ACTOR_SLEEPING_LOCKED" };
      }

      const cleanMessage = typeof input.message === "string"
        ? input.message.replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
        : "";
      if (cleanMessage.length > 120) {
        return { accepted: false, reasonCode: "MESSAGE_TOO_LONG" };
      }

      if (input.decision === "accept") {
        if (!fromPresence.enabled) {
          return { accepted: false, reasonCode: "PEER_DISABLED_FAIL_CLOSED" };
        }
        if (fromPresence.posture === "sleeping") {
          return { accepted: false, reasonCode: "PEER_SLEEPING_LOCKED" };
        }
        const targetPlace = this.getPlace(inv.placeId);
        if (!this.isPublicSocialPlace(targetPlace)) {
          return { accepted: false, reasonCode: "FORBIDDEN_PRIVATE_PLACE" };
        }

        const casRes = this.db
          .prepare(
            `UPDATE world_social_invitations
             SET status = 'accepted', version = version + 1, updated_at = ?
             WHERE invitation_id = ? AND status = 'pending' AND version = ?`,
          )
          .run(now, inv.invitationId, input.expectedVersion);
        if (Number(casRes.changes) !== 1) {
          return { accepted: false, reasonCode: "STALE_INVITATION_VERSION" };
        }

        const nextFromToken = newToken("fact");
        const nextToToken = newToken("fact");

        for (const [pid, tok, prevPres] of [
          [inv.fromPersonaId, nextFromToken, fromPresence],
          [inv.toPersonaId, nextToToken, toPresence],
        ] as const) {
          const nextPosture: ActorPosture =
            prevPres.currentLocationId === targetPlace.placeId ? prevPres.posture : "idle";
          this.db
            .prepare(
              `UPDATE actor_presence
               SET current_location_id = ?, posture = ?, fact_token = ?, updated_at = ?
               WHERE persona_id = ?`,
            )
            .run(targetPlace.placeId, nextPosture, tok, now, pid);
          this.upsertKnowledge(
            pid,
            `place:${targetPlace.placeId}`,
            `在「${targetPlace.name}」与同伴相聚`,
            "observed",
            tok,
          );
          this.applyActorNeedsDeltaInTx(pid, now, { moodDelta: 12 });
        }

        const eventSummary = `${inv.toPersonaId} 接受了 ${inv.fromPersonaId} 的邀请，两人相聚在「${targetPlace.name}」${inv.activityKind}`.slice(0, 240);
        const socialEvent = this.insertSocialEventInTx({
          placeId: targetPlace.placeId,
          actorId: personaId,
          targetId: inv.fromPersonaId,
          kind: "invitation_accepted",
          summary: eventSummary,
          text: cleanMessage || null,
          createdAt: now,
        });

        for (const [pid, peerId] of [
          [inv.fromPersonaId, inv.toPersonaId],
          [inv.toPersonaId, inv.fromPersonaId],
        ] as const) {
          recordActorExperienceInDb(this.db, {
            personaId: pid,
            kind: "highlight",
            reasonCode: "SOCIAL_MEETUP",
            placeId: targetPlace.placeId,
            sourceEventId: socialEvent.eventId,
            summary: `在「${targetPlace.name}」和 ${peerId} 一起${inv.activityKind}`,
            ...(cleanMessage ? { subjectiveNote: cleanMessage } : {}),
            occurredAt: now,
          });
          const bondRow = this.db
            .prepare("SELECT warmth, familiarity FROM actor_social_bonds WHERE persona_id = ? AND peer_id = ?")
            .get(pid, peerId) as { warmth?: number; familiarity?: number } | undefined;
          const nextWarmth = Math.max(0, Math.min(100, Number(bondRow?.warmth ?? 50) + 6));
          const nextFam = Number(bondRow?.familiarity ?? 0) + 1;
          this.db
            .prepare(
              `INSERT INTO actor_social_bonds (persona_id, peer_id, warmth, familiarity, last_summary, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(persona_id, peer_id) DO UPDATE SET
                 warmth = excluded.warmth,
                 familiarity = excluded.familiarity,
                 last_summary = excluded.last_summary,
                 updated_at = excluded.updated_at`,
            )
            .run(pid, peerId, nextWarmth, nextFam, eventSummary, now);
        }

        this.queueInvalidation(inv.fromPersonaId, nextFromToken, "social_invitation_accepted");
        this.queueInvalidation(inv.toPersonaId, nextToToken, "social_invitation_accepted");

        return {
          accepted: true,
          reasonCode: "INVITATION_ACCEPTED",
          invitation: {
            ...inv,
            status: "accepted",
            version: inv.version + 1,
            updatedAt: now,
          },
          event: socialEvent,
        };
      }

      if (input.decision === "decline") {
        const casRes = this.db
          .prepare(
            `UPDATE world_social_invitations
             SET status = 'declined', version = version + 1, updated_at = ?
             WHERE invitation_id = ? AND status = 'pending' AND version = ?`,
          )
          .run(now, inv.invitationId, input.expectedVersion);
        if (Number(casRes.changes) !== 1) {
          return { accepted: false, reasonCode: "STALE_INVITATION_VERSION" };
        }

        const placeName = this.getPlace(inv.placeId)?.name ?? inv.placeId;
        const summary = `${inv.toPersonaId} 礼貌婉拒了 ${inv.fromPersonaId} 去「${placeName}」${inv.activityKind}的邀请`.slice(0, 240);
        const socialEvent = this.insertSocialEventInTx({
          placeId: inv.placeId,
          actorId: personaId,
          targetId: inv.fromPersonaId,
          kind: "invitation_declined",
          summary,
          text: cleanMessage || null,
          createdAt: now,
        });

        recordActorExperienceInDb(this.db, {
          personaId: inv.toPersonaId,
          kind: "thought",
          reasonCode: "INVITATION_DECLINED",
          placeId: inv.placeId,
          sourceEventId: socialEvent.eventId,
          summary: `礼貌婉拒了 ${inv.fromPersonaId} 去「${placeName}」的邀请`,
          ...(cleanMessage ? { subjectiveNote: cleanMessage } : {}),
          occurredAt: now,
        });
        recordActorExperienceInDb(this.db, {
          personaId: inv.fromPersonaId,
          kind: "thought",
          reasonCode: "INVITATION_DECLINED",
          placeId: inv.placeId,
          sourceEventId: socialEvent.eventId,
          summary: `${inv.toPersonaId} 礼貌婉拒了这次去「${placeName}」的邀约`,
          ...(cleanMessage ? { subjectiveNote: cleanMessage } : {}),
          occurredAt: now,
        });

        const nextFromToken = newToken("fact");
        const nextToToken = newToken("fact");
        this.db
          .prepare("UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?")
          .run(nextFromToken, now, inv.fromPersonaId);
        this.db
          .prepare("UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?")
          .run(nextToToken, now, inv.toPersonaId);
        this.queueInvalidation(inv.fromPersonaId, nextFromToken, "social_invitation_declined");
        this.queueInvalidation(inv.toPersonaId, nextToToken, "social_invitation_declined");

        return {
          accepted: true,
          reasonCode: "INVITATION_DECLINED",
          invitation: {
            ...inv,
            status: "declined",
            version: inv.version + 1,
            updatedAt: now,
          },
          event: socialEvent,
        };
      }

      if (input.decision === "reschedule") {
        let nextPlaceId = inv.placeId;
        if (input.newPlaceId !== undefined) {
          const candidatePlace = this.getPlace(input.newPlaceId.trim());
          if (!this.isPublicSocialPlace(candidatePlace)) {
            return { accepted: false, reasonCode: "FORBIDDEN_PRIVATE_PLACE" };
          }
          const fromPlaces = this.listPlaces({ personaId: inv.fromPersonaId });
          const toPlaces = this.listPlaces({ personaId: inv.toPersonaId });
          const pFrom = findShortestPublicPath(fromPlaces, fromPresence.currentLocationId, candidatePlace.placeId);
          const pTo = findShortestPublicPath(toPlaces, toPresence.currentLocationId, candidatePlace.placeId);
          if (!pFrom || !pTo) {
            return { accepted: false, reasonCode: "PLACE_UNREACHABLE" };
          }
          nextPlaceId = candidatePlace.placeId;
        }
        const nextMessage = cleanMessage || inv.message;
        const nextFrom = inv.toPersonaId;
        const nextTo = inv.fromPersonaId;

        const casRes = this.db
          .prepare(
            `UPDATE world_social_invitations
             SET from_persona_id = ?, to_persona_id = ?, place_id = ?, message = ?,
                 version = version + 1, updated_at = ?
             WHERE invitation_id = ? AND status = 'pending' AND version = ?`,
          )
          .run(nextFrom, nextTo, nextPlaceId, nextMessage, now, inv.invitationId, input.expectedVersion);
        if (Number(casRes.changes) !== 1) {
          return { accepted: false, reasonCode: "STALE_INVITATION_VERSION" };
        }

        const placeName = this.getPlace(nextPlaceId)?.name ?? nextPlaceId;
        const socialEvent = this.insertSocialEventInTx({
          placeId: nextPlaceId,
          actorId: personaId,
          targetId: inv.fromPersonaId,
          kind: "invitation_rescheduled",
          summary: `${personaId} 提议把与 ${inv.fromPersonaId} 的邀约改约到「${placeName}」`.slice(0, 240),
          text: nextMessage,
          createdAt: now,
        });

        const nextFromToken = newToken("fact");
        const nextToToken = newToken("fact");
        this.db
          .prepare("UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?")
          .run(nextFromToken, now, nextFrom);
        this.db
          .prepare("UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?")
          .run(nextToToken, now, nextTo);
        this.queueInvalidation(nextFrom, nextFromToken, "social_invitation_rescheduled");
        this.queueInvalidation(nextTo, nextToToken, "social_invitation_rescheduled");

        return {
          accepted: true,
          reasonCode: "INVITATION_RESCHEDULED",
          invitation: {
            ...inv,
            fromPersonaId: nextFrom,
            toPersonaId: nextTo,
            placeId: nextPlaceId,
            message: nextMessage,
            status: "pending",
            version: inv.version + 1,
            updatedAt: now,
          },
          event: socialEvent,
        };
      }

      return { accepted: false, reasonCode: "INVALID_DECISION" };
    });
  }

  getSocialSnapshot(personaId: string, nowMs = Date.now()): SocialSnapshot {
    const actorRow = this.db
      .prepare("SELECT * FROM actor_presence WHERE persona_id = ?")
      .get(personaId) as Record<string, unknown> | undefined;
    const allEnabledPeers = this.db
      .prepare("SELECT * FROM actor_presence WHERE persona_id != ? AND enabled = 1 ORDER BY persona_id ASC")
      .all(personaId) as Array<Record<string, unknown>>;

    const selfPresence = actorRow ? this.mapPresence(actorRow) : null;
    const selfPlace = selfPresence ? this.getPlace(selfPresence.currentLocationId) : null;
    const selfPlaceAccessible = Boolean(
      selfPlace && !selfPlace.isPrivate && this.isPlaceAuthorizedForActor(selfPlace, personaId),
    );

    const peersHere: SocialPeerHere[] = [];
    const knownPeers: SocialKnownPeer[] = [];

    for (const row of allEnabledPeers) {
      const peer = this.mapPresence(row);
      const peerPlace = this.getPlace(peer.currentLocationId);
      const isHere = Boolean(
        selfPresence &&
          selfPlaceAccessible &&
          peer.currentLocationId === selfPresence.currentLocationId &&
          this.isPlaceAuthorizedForActor(peerPlace, personaId),
      );
      if (isHere) {
        peersHere.push({
          personaId: peer.personaId,
          posture: peer.posture,
          currentLocationId: peer.currentLocationId,
          updatedAt: peer.updatedAt,
        });
      }
      const peerInPublic = this.isPublicSocialPlace(peerPlace);
      knownPeers.push({
        personaId: peer.personaId,
        enabled: peer.enabled,
        posture: peer.posture === "sleeping" ? "sleeping" : "awake",
        isHere,
        currentLocationId: peerInPublic ? peerPlace.placeId : null,
        currentLocationName: peerInPublic ? peerPlace.name : null,
      });
    }

    const pendingInvRows = this.db
      .prepare(
        `SELECT * FROM world_social_invitations
         WHERE world_id = 'default_world' AND status = 'pending' AND expires_at > ?
           AND (from_persona_id = ? OR to_persona_id = ?)
         ORDER BY updated_at DESC`,
      )
      .all(nowMs, personaId, personaId) as Array<Record<string, unknown>>;
    const pendingInvitations = pendingInvRows.map((r) => this.mapSocialInvitation(r, nowMs));

    let recentPublicRoomEvents: WorldSocialEventRecord[] = [];
    if (selfPresence && selfPlace && this.isPublicSocialPlace(selfPlace)) {
      const eventRows = this.db
        .prepare(
          `SELECT * FROM world_social_events
           WHERE world_id = 'default_world' AND place_id = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT 20`,
        )
        .all(selfPlace.placeId) as Array<Record<string, unknown>>;
      recentPublicRoomEvents = eventRows.map((r) => this.mapSocialEvent(r));
    }

    const bondRows = this.db
      .prepare(
        `SELECT * FROM actor_social_bonds
         WHERE persona_id = ?
         ORDER BY updated_at DESC, peer_id ASC`,
      )
      .all(personaId) as Array<Record<string, unknown>>;
    const bonds = bondRows.map((r) => this.mapSocialBond(r));

    return {
      peersHere,
      knownPeers,
      pendingInvitations,
      recentPublicRoomEvents,
      bonds,
    };
  }

  buildContextManifestXml(personaId: string, options?: { nowMs?: number }): string {
    const manifestNow = options?.nowMs ?? Date.now();
    const snap = this.getSnapshot(personaId, { nowMs: manifestNow });
    const regions = snap.regions ?? DEFAULT_WORLD_REGIONS;
    const regionNameMap = new Map<string, string>(regions.map((r) => [r.regionId, r.name]));
    const regionOrder: string[] = regions.map((r) => r.regionId);
    const visiblePlaces = snap.places.filter((p) => {
      if (p.isPrivate || p.placeId === "private-storage") return false;
      if (p.scope === "residence" && p.ownerPersonaId && p.ownerPersonaId !== personaId) {
        return false;
      }
      if (p.placeId.startsWith("residence-")) {
        if (p.ownerPersonaId && p.ownerPersonaId !== personaId) return false;
        if (!p.ownerPersonaId && p.placeId !== `residence-${personaId}`) return false;
      }
      return true;
    });
    const placesByRegion = new Map<string, string[]>();
    for (const place of visiblePlaces) {
      const regionId = place.regionId || "town";
      const list = placesByRegion.get(regionId) ?? [];
      list.push(place.name);
      placesByRegion.set(regionId, list);
    }
    const orderedRegionIds = [
      ...regionOrder,
      ...[...placesByRegion.keys()].filter((rid) => !regionOrder.includes(rid)),
    ];
    const knownWorldPlaces = orderedRegionIds
      .map((rid) => {
        const names = placesByRegion.get(rid);
        if (!names || names.length === 0) return "";
        const regionLabel = regionNameMap.get(rid) ?? rid;
        return `${regionLabel}：${names.join("、")}`;
      })
      .filter(Boolean)
      .join("｜");
    const activeGoals = snap.goals
      .filter((g) => g.status === "active")
      .slice(0, 5)
      .map((g) => `${g.title} (${g.progressCount}/${g.targetCount})`)
      .join("；");
    const activePersonalGoalsText = snap.goals
      .filter((g) => g.status === "active")
      .slice(0, 5)
      .map((g) => {
        const targetPlaceName = g.targetPlaceId
          ? (this.getPlace(g.targetPlaceId)?.name ?? g.targetPlaceId)
          : "";
        return [
          `${g.title}（${g.progressCount}/${g.targetCount}）`,
          targetPlaceName ? `目标地点：${targetPlaceName}` : "",
          g.lastFeedback ? `最近反馈：${g.lastFeedback}` : "",
        ]
          .filter(Boolean)
          .join("，");
      })
      .join("；");
    const recentExperiencesText = (snap.recentExperiences ?? [])
      .slice(0, 8)
      .map((exp) => {
        const tag = exp.kind === "thought" ? "主观念头/未执行" : "真实经历";
        const placeName = exp.placeId ? (this.getPlace(exp.placeId)?.name ?? exp.placeId) : "";
        const locPrefix = placeName ? `@${placeName} ` : "";
        const noteSuffix = exp.subjectiveNote ? `（想法：${exp.subjectiveNote}）` : "";
        return `[${tag}] ${locPrefix}${exp.summary}${noteSuffix}`;
      })
      .join("；");
    const currentLocationObjects = snap.objects
      .filter((o) => !o.projectionOnly)
      .map((o) => o.name)
      .join("；");
    const formatTempSuffix = (it: WorldItemProjection): string => {
      const temp = evaluateBeverageTemperature(it, manifestNow);
      return temp ? `，${temp.label}（${temp.status}）` : "";
    };
    const wornItemsText = (snap.wornItems ?? [])
      .map((it) => `${it.name}（${it.itemId}）：穿戴中`)
      .join("；");
    const heldItemsText = (snap.heldItems ?? [])
      .map((it) => `${it.name}（${it.itemId}）：携带中${it.quantity > 1 ? `，余 ${it.quantity} 份` : ""}${it.stateText && !it.stateText.includes("剩余") ? `，${it.stateText}` : ""}${formatTempSuffix(it)}`)
      .join("；");
    const currentPlaceItemsText = (snap.placeItems ?? [])
      .map((it) => `${it.name}（${it.itemId} @ ${it.containerId || it.placeId}）：摆放中${it.quantity > 1 ? `，余 ${it.quantity} 份` : ""}${it.stateText && !it.stateText.includes("剩余") ? `，${it.stateText}` : ""}${formatTempSuffix(it)}`)
      .join("；");
    const showRecipes =
      Boolean(snap.availableRecipes) &&
      (snap.opportunity.currentLocation.placeId === this.resolveKitchenPlaceId(personaId) ||
        isAbundanceBatch2Installed(this.db) ||
        snap.availableRecipes!.some((r) => r.craftable));
    const kitchenRecipesText = showRecipes
      ? (snap.availableRecipes ?? [])
          .map((r) =>
            r.craftable
              ? `${r.displayName}（材料齐全，${r.atRequiredPlace ? "可制作" : "需在厨房制作"}）`
              : `${r.displayName}（缺：${r.missingIngredients.join("、")}）`,
          )
          .join("；")
      : "";
    const authorizedContainersText = (snap.authorizedContainers ?? [])
      .slice(0, 8)
      .map((c) => `${c.label}（${c.containerId}，容量 ${c.capacity}）`)
      .join("；");
    const placeSourcesText = (snap.placeSources ?? [])
      .map((s) => {
        if (!s.isOpen) {
          const openStr = `${String(s.opensHour).padStart(2, "0")}:00-${String(s.closesHour).padStart(2, "0")}:00`;
          return `${s.displayName}（当前未营业，营业时段 ${openStr}）`;
        }
        return s.remainingStock > 0
          ? `${s.displayName}（营业中，今日余 ${s.remainingStock}/${s.dailyQuota} ${s.unit}）`
          : `${s.displayName}（今日已售罄）`;
      })
      .join("；");
    const observedContainersText = (snap.itemObservations ?? [])
      .filter((obs) => obs.status === "observed" && obs.snapshot.kind === "container")
      .slice(0, 8)
      .map((obs) => {
        const items = Array.isArray((obs.snapshot as { items?: unknown[] }).items)
          ? ((obs.snapshot as { items: Array<{ name?: string }> }).items)
              .map((i) => i.name || "")
              .filter(Boolean)
          : [];
        return `${obs.targetRef}=observed(${items.length === 0 ? "空" : items.join("、")})`;
      })
      .join("；");
    const { dayStartMs } = getLocalTimeParts(Date.now(), "Asia/Shanghai");
    const visibleBooks = [...(snap.heldItems ?? []), ...(snap.placeItems ?? [])];
    const yesterdayReads = !snap.readingContext?.progressText ? "" : authorizedReads(this.db, personaId,
      visibleBooks, Date.now(),
      (place, container) => this.canRecallAt(personaId, place, container))
      .filter(e => Number(e.occurred_at) >= dayStartMs - 86400000 && Number(e.occurred_at) < dayStartMs)
      .slice(0, 3).map(e => {
        const book = visibleBooks.find(b => b.itemId === e.item_id);
        const label = e.item_id === "item:short-story-book" ? "短篇集" : (book?.name ? `《${book.name}》` : "这本书");
        return `[${e.event_id}] 昨天在${this.getPlace(String(e.location_id))?.name}读过${label}（不证明现在的位置）`;
      }).join("；");
    const recentEvents = snap.recentEvents
      .slice(0, 5)
      .map((e) => `[${e.factToken}] ${e.summary}`)
      .join("；");
    const todayEvents = this.listTodayCommittedEvents(personaId)
      .slice(0, 10)
      .map((e) => `[${e.factToken}] ${e.summary}`)
      .join("；");
    const pendingProposals = snap.proposals
      .filter((p) => p.status === "pending")
      .slice(0, 3)
      .map((p) => `${p.title} (未接受)`)
      .join("；");
    const activeWorldEventsText = (snap.activeWorldEvents ?? [])
      .map((evt) => {
        const placeName = this.getPlace(evt.placeId)?.name ?? evt.placeId;
        return `[${evt.eventKind}@${placeName}] ${evt.title}：${evt.description}`;
      })
      .join("；");

    return [
      "<KernelRealityManifest>",
      `  <FactToken>${snap.presence.factToken}</FactToken>`,
      `  <Location id="${snap.opportunity.currentLocation.placeId}">${escapeXml(snap.opportunity.currentLocation.name)}</Location>`,
      `  <Posture>${snap.presence.posture}</Posture>`,
      ...(snap.needs ? [`  <Needs hunger="${snap.needs.hunger}" fatigue="${snap.needs.fatigue}" mood="${snap.needs.mood}" />`] : []),
      `  <ActorEnabled>${snap.presence.enabled ? "true" : "false"}</ActorEnabled>`,
      `  <KnownWorldPlaces>${escapeXml(knownWorldPlaces) || "无"}</KnownWorldPlaces>`,
      ...(snap.worldWeather ? [`  <WorldWeather condition="${snap.worldWeather.condition}" temperature="${snap.worldWeather.temperature}" rainy="${snap.worldWeather.isRainy}" chilly="${snap.worldWeather.isChilly}">${escapeXml(snap.worldWeather.summary)}</WorldWeather>`] : []),
      ...(activeWorldEventsText ? [`  <ActiveWorldEvents>${escapeXml(activeWorldEventsText)}</ActiveWorldEvents>`] : []),
      `  <CurrentLocationObjects>${escapeXml(currentLocationObjects) || "无"}</CurrentLocationObjects>`,
      ...(snap.wornItems !== undefined ? [`  <WornItems>${escapeXml(wornItemsText) || "无"}</WornItems>`] : []),
      `  <HeldItems>${escapeXml(heldItemsText) || (snap.heldItems ? "无" : "未知")}</HeldItems>`,
      `  <CurrentPlaceItems>${escapeXml(currentPlaceItemsText) || "未观察到"}</CurrentPlaceItems>`,
      ...(authorizedContainersText ? [`  <AuthorizedContainers>${escapeXml(authorizedContainersText)}</AuthorizedContainers>`] : []),
      ...(placeSourcesText ? [`  <PlaceSources>${escapeXml(placeSourcesText)}</PlaceSources>`] : []),
      ...(kitchenRecipesText ? [`  <KitchenRecipes>${escapeXml(kitchenRecipesText)}</KitchenRecipes>`] : []),
      `  <ObservedContainers>${escapeXml(observedContainersText) || "无"}</ObservedContainers>`,
      ...(snap.readingContext ? [
        `  <ReadingContext lit="${snap.readingContext.lit}">${escapeXml(snap.readingContext.progressText ?? (snap.readingContext.lit ? "当前光线充足。" : "当前光线不足。"))}</ReadingContext>`,
      ] : []),
      `  <ActiveGoals>${escapeXml(activeGoals) || "无"}</ActiveGoals>`,
      `  <ActivePersonalGoals>${escapeXml(activePersonalGoalsText) || "无"}</ActivePersonalGoals>`,
      `  <RecentExperiences>${escapeXml(recentExperiencesText) || "无"}</RecentExperiences>`,
      `  <TodayEvents>${escapeXml(todayEvents) || "今日暂无已提交事件"}</TodayEvents>`,
      ...(yesterdayReads ? [`  <YesterdayReading>${escapeXml(yesterdayReads)}</YesterdayReading>`] : []),
      `  <RecentCommittedEvents>${escapeXml(recentEvents) || "暂无已提交事件"}</RecentCommittedEvents>`,
      `  <PendingProposals>${escapeXml(pendingProposals) || "无"}</PendingProposals>`,
      "  <EpistemicBoundary>禁止声称前往、经过或存在 &lt;KnownWorldPlaces&gt; 之外的地点，禁止声称持有、买到、拿到、使用或放置未实际持有或未观察到的物品，也禁止把未观察到的地点、未接受的 Proposal、他人私密住所、主观想法或未在 TodayEvents 中记录的出行表述为已经发生过的现实事实。</EpistemicBoundary>",
      "</KernelRealityManifest>",
    ].join("\n");
  }

  // ---------------------------------------------------------------------------
  // §11.1 Independent Kill Switches
  // ---------------------------------------------------------------------------

  getKillSwitches(): Record<KillSwitchKey, boolean> {
    const rows = this.db
      .prepare(`SELECT switch_key, disabled FROM kill_switches`)
      .all() as Array<Record<string, unknown>>;
    const map = new Map<string, boolean>();
    for (const r of rows) {
      map.set(String(r.switch_key), Number(r.disabled) === 1);
    }
    const result = {} as Record<KillSwitchKey, boolean>;
    for (const key of KILL_SWITCH_KEYS) {
      if (map.has(key)) {
        result[key] = map.get(key)!;
      } else {
        result[key] =
          key === "bilibili_write" ||
          key === "qq_group_observer" ||
          key === "s5_world_evolution" ||
          key === "s5_item_writes" ||
          key === "s5_reality_projection";
      }
    }
    return result;
  }

  isOutboundClaimGuardEnforced(): boolean {
    // Safety guardrail: even if s5_outbound_claim_guard switch is flipped, never bypass outbound reality validation.
    return true;
  }

  isKillSwitchDisabled(key: KillSwitchKey): boolean {
    if (!KILL_SWITCH_KEYS.includes(key)) return true;
    const row = this.db
      .prepare(`SELECT disabled FROM kill_switches WHERE switch_key = ?`)
      .get(key) as Record<string, unknown> | undefined;
    if (!row) return true;
    return Number(row.disabled) === 1;
  }

  setKillSwitch(key: KillSwitchKey, disabled: boolean): Record<KillSwitchKey, boolean> {
    if (!KILL_SWITCH_KEYS.includes(key)) {
      throw new Error(`Unknown kill switch key: ${String(key)}`);
    }
    return this.runInTx(() => {
      const now = Date.now();
      this.db
        .prepare(
          `INSERT INTO kill_switches (switch_key, disabled, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(switch_key) DO UPDATE SET
             disabled = excluded.disabled,
             updated_at = excluded.updated_at`,
        )
        .run(key, disabled ? 1 : 0, now);
      this.queueInvalidation("*", "global", "kill_switch_updated");
      return this.getKillSwitches();
    });
  }

  // ---------------------------------------------------------------------------
  // §6.4 7-Dimension Task Lifetime Budget Ledger
  // ---------------------------------------------------------------------------

  private mapTaskBudgetRow(r: Record<string, unknown>): TaskBudgetLedgerEntry {
    return {
      naturalKey: String(r.natural_key),
      taskType: String(r.task_type) as TaskBudgetType,
      personaId: String(r.persona_id),
      textAttempts: Number(r.text_attempts),
      embeddingAttempts: Number(r.embedding_attempts),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      retrievalTokens: Number(r.retrieval_tokens),
      contextItems: Number(r.context_items),
      costUsd: Number(r.cost_usd),
      exhausted: Number(r.exhausted) === 1,
      updatedAt: Number(r.updated_at),
    };
  }

  private mapDailyBudgetRow(r: Record<string, unknown>): DailyBudgetTotalEntry {
    return {
      dayDate: String(r.day_date),
      scopeKey: String(r.scope_key),
      textAttempts: Number(r.text_attempts),
      embeddingAttempts: Number(r.embedding_attempts),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      retrievalTokens: Number(r.retrieval_tokens),
      contextItems: Number(r.context_items),
      costUsd: Number(r.cost_usd),
      updatedAt: Number(r.updated_at),
    };
  }

  getTaskBudgetLedger(naturalKey: string): TaskBudgetLedgerEntry | null {
    const row = this.db
      .prepare(`SELECT * FROM task_budget_ledger WHERE natural_key = ?`)
      .get(naturalKey) as Record<string, unknown> | undefined;
    return row ? this.mapTaskBudgetRow(row) : null;
  }

  getDailyBudgetTotal(dayDate: string, scopeKey: string): DailyBudgetTotalEntry | null {
    const row = this.db
      .prepare(`SELECT * FROM daily_budget_totals WHERE day_date = ? AND scope_key = ?`)
      .get(dayDate, scopeKey) as Record<string, unknown> | undefined;
    return row ? this.mapDailyBudgetRow(row) : null;
  }

  tryConsumeTaskBudget(input: ConsumeTaskBudgetInput): ConsumeTaskBudgetResult {
    return this.runInTx(() => {
      const now = Date.now();
      const day = input.dayDate || dayString(now);
      const caps = TASK_BUDGET_CAPS[input.taskType];
      if (!caps) {
        return { allowed: false, reasonCode: "UNKNOWN_TASK_TYPE" };
      }

      if (!input.naturalKey?.trim() || !input.personaId?.trim() ||
          (input.activeActorsCount !== undefined && (!Number.isSafeInteger(input.activeActorsCount) || input.activeActorsCount < 0))) {
        return { allowed: false, reasonCode: "INVALID_BUDGET_SCOPE" };
      }
      const dText = input.delta.textAttempts ?? 0;
      const dEmb = input.delta.embeddingAttempts ?? 0;
      const dIn = input.delta.inputTokens ?? 0;
      const dOut = input.delta.outputTokens ?? 0;
      const dRet = input.delta.retrievalTokens ?? 0;
      const dCtx = input.delta.contextItems ?? 0;
      const dCost = input.delta.costUsd ?? 0;

      if (
        ![dText, dEmb, dIn, dOut, dRet, dCtx].every(Number.isSafeInteger) ||
        [dText, dEmb, dIn, dOut, dRet, dCtx, dCost].some(
          (v) => typeof v !== "number" || !Number.isFinite(v) || v < 0,
        )
      ) {
        return { allowed: false, reasonCode: "INVALID_BUDGET_DELTA" };
      }

      const existingRow = this.db
        .prepare(`SELECT * FROM task_budget_ledger WHERE natural_key = ?`)
        .get(input.naturalKey) as Record<string, unknown> | undefined;

      const current: TaskBudgetLedgerEntry = existingRow
        ? this.mapTaskBudgetRow(existingRow)
        : {
            naturalKey: input.naturalKey,
            taskType: input.taskType,
            personaId: input.personaId,
            textAttempts: 0,
            embeddingAttempts: 0,
            inputTokens: 0,
            outputTokens: 0,
            retrievalTokens: 0,
            contextItems: 0,
            costUsd: 0,
            exhausted: false,
            updatedAt: now,
          };

      if (current.personaId !== input.personaId || current.taskType !== input.taskType) {
        return { allowed: false, reasonCode: "TASK_BUDGET_SCOPE_MISMATCH" };
      }
      if (current.exhausted) {
        return {
          allowed: false,
          reasonCode: "TASK_BUDGET_EXHAUSTED",
          ledger: current,
        };
      }

      const nextTask: TaskBudgetLedgerEntry = {
        ...current,
        textAttempts: current.textAttempts + dText,
        embeddingAttempts: current.embeddingAttempts + dEmb,
        inputTokens: current.inputTokens + dIn,
        outputTokens: current.outputTokens + dOut,
        retrievalTokens: current.retrievalTokens + dRet,
        contextItems: current.contextItems + dCtx,
        costUsd: current.costUsd + dCost,
        updatedAt: now,
      };

      const markTaskExhausted = (): TaskBudgetLedgerEntry => {
        this.db
          .prepare(
            `INSERT INTO task_budget_ledger (
              natural_key, task_type, persona_id, text_attempts, embedding_attempts,
              input_tokens, output_tokens, retrieval_tokens, context_items, cost_usd, exhausted, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            ON CONFLICT(natural_key) DO UPDATE SET
              exhausted = 1,
              updated_at = excluded.updated_at`,
          )
          .run(
            current.naturalKey,
            current.taskType,
            current.personaId,
            current.textAttempts,
            current.embeddingAttempts,
            current.inputTokens,
            current.outputTokens,
            current.retrievalTokens,
            current.contextItems,
            current.costUsd,
            now,
          );
        return { ...current, exhausted: true, updatedAt: now };
      };

      // 1. Task lifetime caps (never reset across day boundaries)
      const taskDims: Array<[keyof TaskBudgetCaps, number, number]> = [
        ["textAttempts", nextTask.textAttempts, caps.textAttempts],
        ["embeddingAttempts", nextTask.embeddingAttempts, caps.embeddingAttempts],
        ["inputTokens", nextTask.inputTokens, caps.inputTokens],
        ["outputTokens", nextTask.outputTokens, caps.outputTokens],
        ["retrievalTokens", nextTask.retrievalTokens, caps.retrievalTokens],
        ["contextItems", nextTask.contextItems, caps.contextItems],
      ];
      for (const [dim, value, cap] of taskDims) {
        if (value > cap) {
          const exhaustedLedger = markTaskExhausted();
          return {
            allowed: false,
            reasonCode: `TASK_BUDGET_EXCEEDED:${dim}`,
            ledger: exhaustedLedger,
          };
        }
      }
      if (input.taskType === "recovery" && dCost > 0) {
        const exhaustedLedger = markTaskExhausted();
        return {
          allowed: false,
          reasonCode: "TASK_BUDGET_EXCEEDED:costUsd",
          ledger: exhaustedLedger,
        };
      }

      // 2. Actor/day caps (text <= 6, input <= 64000, output <= 8000)
      const actorScope = `actor:${input.personaId}`;
      const actorRow = this.db
        .prepare(`SELECT * FROM daily_budget_totals WHERE day_date = ? AND scope_key = ?`)
        .get(day, actorScope) as Record<string, unknown> | undefined;
      const actorCur: DailyBudgetTotalEntry = actorRow
        ? this.mapDailyBudgetRow(actorRow)
        : {
            dayDate: day,
            scopeKey: actorScope,
            textAttempts: 0,
            embeddingAttempts: 0,
            inputTokens: 0,
            outputTokens: 0,
            retrievalTokens: 0,
            contextItems: 0,
            costUsd: 0,
            updatedAt: now,
          };
      // The journal has its own task cap, not an exemption from shared daily limits.
      if (actorCur.textAttempts + dText > 6) {
        return {
          allowed: false,
          reasonCode: "ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts",
          ledger: current,
          actorDaily: actorCur,
        };
      }
      if (actorCur.inputTokens + dIn > 64000) {
        return {
          allowed: false,
          reasonCode: "ACTOR_DAILY_BUDGET_EXCEEDED:inputTokens",
          ledger: current,
          actorDaily: actorCur,
        };
      }
      if (actorCur.outputTokens + dOut > 8000) {
        return {
          allowed: false,
          reasonCode: "ACTOR_DAILY_BUDGET_EXCEEDED:outputTokens",
          ledger: current,
          actorDaily: actorCur,
        };
      }
      if (dEmb > 0 && actorCur.embeddingAttempts + dEmb > 12) {
        return {
          allowed: false,
          reasonCode: "ACTOR_DAILY_BUDGET_EXCEEDED:embeddingAttempts",
          ledger: current,
          actorDaily: actorCur,
        };
      }

      // 3. World/day cap (text <= min(6 * activeActors, 20))
      let activeActors = input.activeActorsCount;
      if (activeActors === undefined) {
        const cntRow = this.db
          .prepare(`SELECT COUNT(*) AS cnt FROM actor_presence WHERE enabled = 1`)
          .get() as Record<string, unknown> | undefined;
        activeActors = Math.max(1, Number(cntRow?.cnt ?? 1));
      } else {
        activeActors = Math.max(0, Math.floor(activeActors));
      }
      const worldTextCap = Math.min(6 * activeActors, 20);
      const worldRow = this.db
        .prepare(`SELECT * FROM daily_budget_totals WHERE day_date = ? AND scope_key = 'world'`)
        .get(day) as Record<string, unknown> | undefined;
      const worldCur: DailyBudgetTotalEntry = worldRow
        ? this.mapDailyBudgetRow(worldRow)
        : {
            dayDate: day,
            scopeKey: "world",
            textAttempts: 0,
            embeddingAttempts: 0,
            inputTokens: 0,
            outputTokens: 0,
            retrievalTokens: 0,
            contextItems: 0,
            costUsd: 0,
            updatedAt: now,
          };
      const worldEmbeddingCap = Math.min(12 * activeActors, 40);
      if (worldCur.textAttempts + dText > worldTextCap) {
        return {
          allowed: false,
          reasonCode: "WORLD_DAILY_BUDGET_EXCEEDED:textAttempts",
          ledger: current,
          actorDaily: actorCur,
          worldDaily: worldCur,
        };
      }
      if (dEmb > 0 && worldCur.embeddingAttempts + dEmb > worldEmbeddingCap) {
        return {
          allowed: false,
          reasonCode: "WORLD_DAILY_BUDGET_EXCEEDED:embeddingAttempts",
          ledger: current,
          actorDaily: actorCur,
          worldDaily: worldCur,
        };
      }

      // Commit all three ledger rows atomically
      this.db
        .prepare(
          `INSERT INTO task_budget_ledger (
            natural_key, task_type, persona_id, text_attempts, embedding_attempts,
            input_tokens, output_tokens, retrieval_tokens, context_items, cost_usd, exhausted, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
          ON CONFLICT(natural_key) DO UPDATE SET
            text_attempts = excluded.text_attempts,
            embedding_attempts = excluded.embedding_attempts,
            input_tokens = excluded.input_tokens,
            output_tokens = excluded.output_tokens,
            retrieval_tokens = excluded.retrieval_tokens,
            context_items = excluded.context_items,
            cost_usd = excluded.cost_usd,
            updated_at = excluded.updated_at`,
        )
        .run(
          nextTask.naturalKey,
          nextTask.taskType,
          nextTask.personaId,
          nextTask.textAttempts,
          nextTask.embeddingAttempts,
          nextTask.inputTokens,
          nextTask.outputTokens,
          nextTask.retrievalTokens,
          nextTask.contextItems,
          nextTask.costUsd,
          now,
        );

      const upsertDaily = (cur: DailyBudgetTotalEntry): DailyBudgetTotalEntry => {
        const next: DailyBudgetTotalEntry = {
          dayDate: day,
          scopeKey: cur.scopeKey,
          textAttempts: cur.textAttempts + dText,
          embeddingAttempts: cur.embeddingAttempts + dEmb,
          inputTokens: cur.inputTokens + dIn,
          outputTokens: cur.outputTokens + dOut,
          retrievalTokens: cur.retrievalTokens + dRet,
          contextItems: cur.contextItems + dCtx,
          costUsd: cur.costUsd + dCost,
          updatedAt: now,
        };
        this.db
          .prepare(
            `INSERT INTO daily_budget_totals (
              day_date, scope_key, text_attempts, embedding_attempts,
              input_tokens, output_tokens, retrieval_tokens, context_items, cost_usd, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(day_date, scope_key) DO UPDATE SET
              text_attempts = excluded.text_attempts,
              embedding_attempts = excluded.embedding_attempts,
              input_tokens = excluded.input_tokens,
              output_tokens = excluded.output_tokens,
              retrieval_tokens = excluded.retrieval_tokens,
              context_items = excluded.context_items,
              cost_usd = excluded.cost_usd,
              updated_at = excluded.updated_at`,
          )
          .run(
            next.dayDate,
            next.scopeKey,
            next.textAttempts,
            next.embeddingAttempts,
            next.inputTokens,
            next.outputTokens,
            next.retrievalTokens,
            next.contextItems,
            next.costUsd,
            next.updatedAt,
          );
        return next;
      };

      const actorDaily = upsertDaily(actorCur);
      const worldDaily = upsertDaily(worldCur);

      return {
        allowed: true,
        reasonCode: "ADMITTED",
        ledger: nextTask,
        actorDaily,
        worldDaily,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // S4-A Bilibili Observation Recording
  // ---------------------------------------------------------------------------

  recordBilibiliObservation(input: RecordBilibiliObservationInput): CommitReceipt {
    return this.runInTx(() => {
      const presence = this.ensurePresence(input.personaId);
      const actionId = `bilibili:${input.bvid}`;
      const payloadDigest = stableDigest({
        kind: "bilibili_observation",
        personaId: input.personaId,
        bvid: input.bvid,
        title: input.title,
        author: input.author,
        evidenceTier: input.evidenceTier,
        summary: input.summary,
      });

      const existingRow = this.db
        .prepare(`SELECT * FROM commit_receipts WHERE idempotency_key = ?`)
        .get(input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existingRow) {
        if (String(existingRow.payload_digest) !== payloadDigest) {
          return this.failReceipt(
            presence,
            input.idempotencyKey,
            actionId,
            "IDEMPOTENCY_PAYLOAD_CONFLICT",
            false,
          );
        }
        const stored = JSON.parse(String(existingRow.receipt_json)) as CommitReceipt;
        return { ...stored, replayed: true };
      }

      if (!presence.enabled) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          actionId,
          "ACTOR_DISABLED_FAIL_CLOSED",
          false,
        );
      }

      if (this.isKillSwitchDisabled("bilibili_sense")) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          actionId,
          "KILL_SWITCH_ACTIVE:bilibili_sense",
          false,
        );
      }

      if (
        input.expectedFactToken !== undefined &&
        input.expectedFactToken !== presence.factToken
      ) {
        return this.failReceipt(
          presence,
          input.idempotencyKey,
          actionId,
          "STALE_FACT_TOKEN",
          false,
        );
      }

      const now = Date.now();
      const nextToken = newToken("fact");
      const epistemicStatus: EpistemicStatus =
        input.evidenceTier === "frames" || input.evidenceTier === "audio_clip"
          ? "observed"
          : "reported";

      const cleanTitle = sanitizeBoundedNote(input.title, 120) || input.bvid;
      const cleanAuthor = sanitizeBoundedNote(input.author, 80) || "未知UP主";
      const cleanSummary = sanitizeBoundedNote(input.summary, 240) || cleanTitle;
      const statement = `[证据级别:${input.evidenceTier}] 《${cleanTitle}》（UP主：${cleanAuthor}）：${cleanSummary}`;
      const knowledge = this.upsertKnowledge(
        input.personaId,
        `bilibili:${input.bvid}`,
        statement,
        epistemicStatus,
        nextToken,
      );

      this.db
        .prepare(
          `UPDATE actor_presence SET fact_token = ?, updated_at = ? WHERE persona_id = ?`,
        )
        .run(nextToken, now, input.personaId);

      const eventSummary = `在 B站浏览《${cleanTitle}》（${input.bvid}，[证据级别:${input.evidenceTier}]）：${cleanSummary}`;
      const event: KernelCommittedEvent = {
        eventId: newToken("evt"),
        personaId: input.personaId,
        kind: "bilibili_sensed",
        summary: eventSummary,
        locationId: presence.currentLocationId,
        factToken: nextToken,
        authorityEpoch: presence.authorityEpoch,
        occurredAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO committed_events (event_id, persona_id, kind, summary, location_id, fact_token, authority_epoch, activity_id, goal_id, occurred_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        )
        .run(
          event.eventId,
          event.personaId,
          event.kind,
          event.summary,
          event.locationId,
          event.factToken,
          event.authorityEpoch,
          event.occurredAt,
        );

      const dayDate = dayString(now);
      const naturalKey = `episode:${input.personaId}:${dayDate}:bilibili:${input.bvid}`;
      const surfaces = ["chat", "scene", "life_moment"];
      const existingEp = this.db
        .prepare(`SELECT * FROM shared_episodes WHERE natural_key = ?`)
        .get(naturalKey) as Record<string, unknown> | undefined;
      let episode: KernelSharedEpisode;
      if (existingEp) {
        this.db
          .prepare(
            `UPDATE shared_episodes SET summary = ?, fact_token = ?, updated_at = ? WHERE natural_key = ?`,
          )
          .run(eventSummary, nextToken, now, naturalKey);
        episode = {
          episodeId: String(existingEp.episode_id),
          naturalKey,
          personaId: input.personaId,
          dayDate,
          title: String(existingEp.title),
          summary: eventSummary,
          surfaces: JSON.parse(String(existingEp.surfaces_json)) as string[],
          factToken: nextToken,
          createdAt: Number(existingEp.created_at),
          updatedAt: now,
        };
      } else {
        episode = {
          episodeId: newToken("ep"),
          naturalKey,
          personaId: input.personaId,
          dayDate,
          title: `B站观察：${cleanTitle}`,
          summary: eventSummary,
          surfaces,
          factToken: nextToken,
          createdAt: now,
          updatedAt: now,
        };
        this.db
          .prepare(
            `INSERT INTO shared_episodes (episode_id, natural_key, persona_id, day_date, title, summary, surfaces_json, fact_token, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            episode.episodeId,
            episode.naturalKey,
            episode.personaId,
            episode.dayDate,
            episode.title,
            episode.summary,
            JSON.stringify(episode.surfaces),
            episode.factToken,
            episode.createdAt,
            episode.updatedAt,
          );
      }

      const receipt: CommitReceipt = {
        receiptId: newToken("rcpt"),
        personaId: input.personaId,
        idempotencyKey: input.idempotencyKey,
        actionId,
        accepted: true,
        replayed: false,
        reasonCode: "BILIBILI_OBSERVATION_COMMITTED",
        authorityDelta: 1,
        factToken: nextToken,
        authorityEpoch: presence.authorityEpoch,
        runtimeGeneration: presence.runtimeGeneration,
        forgedAttemptIgnored: false,
        event,
        episode,
        knowledge,
        createdAt: now,
      };
      this.advanceExplorationProgress(input.personaId, {
        source: "bilibili",
        text: `${cleanTitle} ${cleanSummary}`,
        nowMs: now,
      });
      this.saveReceipt(receipt, payloadDigest);
      this.queueInvalidation(input.personaId, nextToken, "recordBilibiliSensing");
      return receipt;
    });
  }

  // ---------------------------------------------------------------------------
  // S4-B Proactive Decision Plane
  // ---------------------------------------------------------------------------

  private mapProactivePreference(r: Record<string, unknown>): ProactivePreference {
    return {
      personaId: String(r.persona_id),
      category: String(r.category) as ProactiveCategory,
      enabled: Number(r.enabled) === 1,
      pausedUntilMs:
        r.paused_until_ms !== null && r.paused_until_ms !== undefined
          ? Number(r.paused_until_ms)
          : null,
      consecutiveUnanswered: Number(r.consecutive_unanswered),
      pauseReason: r.pause_reason ? String(r.pause_reason) : null,
      updatedAt: Number(r.updated_at),
    };
  }

  private ensureProactivePreferences(personaId: string): void {
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO proactive_preferences (
        persona_id, category, enabled, paused_until_ms, consecutive_unanswered, pause_reason, updated_at
      ) VALUES (?, ?, ?, NULL, 0, NULL, ?)
    `);
    for (const cat of PROACTIVE_CATEGORIES) {
      const defaultEnabled = cat === "social_chat" ? 0 : 1;
      stmt.run(personaId, cat, defaultEnabled, now);
    }
  }

  getProactivePreferences(personaId: string): ProactivePreference[] {
    this.ensureProactivePreferences(personaId);
    const rows = this.db
      .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ?`)
      .all(personaId) as Array<Record<string, unknown>>;
    const byCat = new Map<ProactiveCategory, ProactivePreference>();
    for (const r of rows) {
      const pref = this.mapProactivePreference(r);
      byCat.set(pref.category, pref);
    }
    return PROACTIVE_CATEGORIES.map((cat) => byCat.get(cat)!);
  }

  updateProactivePreference(
    personaId: string,
    category: ProactiveCategory,
    patch: { enabled?: boolean; pausedUntilMs?: number | null; pauseReason?: string },
  ): ProactivePreference {
    if (!PROACTIVE_CATEGORIES.includes(category)) {
      throw new Error(`Unknown proactive category: ${String(category)}`);
    }
    return this.runInTx(() => {
      const presence = this.ensurePresence(personaId);
      this.ensureProactivePreferences(personaId);
      const row = this.db
        .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ? AND category = ?`)
        .get(personaId, category) as Record<string, unknown>;
      const cur = this.mapProactivePreference(row);
      const now = Date.now();
      const nextEnabled = patch.enabled !== undefined ? patch.enabled : cur.enabled;
      const nextPausedUntil =
        patch.pausedUntilMs !== undefined ? patch.pausedUntilMs : cur.pausedUntilMs;
      const nextPauseReason =
        patch.pauseReason !== undefined
          ? patch.pauseReason
          : patch.enabled === true && (patch.pausedUntilMs === undefined || patch.pausedUntilMs === null)
            ? null
            : cur.pauseReason;

      this.db
        .prepare(
          `UPDATE proactive_preferences
           SET enabled = ?, paused_until_ms = ?, pause_reason = ?, updated_at = ?
           WHERE persona_id = ? AND category = ?`,
        )
        .run(
          nextEnabled ? 1 : 0,
          nextPausedUntil,
          nextPauseReason,
          now,
          personaId,
          category,
        );
      this.queueInvalidation(personaId, presence.factToken, "proactive_preference_updated");
      const updated = this.db
        .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ? AND category = ?`)
        .get(personaId, category) as Record<string, unknown>;
      return this.mapProactivePreference(updated);
    });
  }

  recordProactiveReplyOutcome(
    personaId: string,
    category: ProactiveCategory,
    outcome: ProactiveReplyOutcome,
    nowMs = Date.now(),
  ): ProactivePreference {
    if (!PROACTIVE_CATEGORIES.includes(category)) {
      throw new Error(`Unknown proactive category: ${String(category)}`);
    }
    return this.runInTx(() => {
      const presence = this.ensurePresence(personaId);
      this.ensureProactivePreferences(personaId);
      const row = this.db
        .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ? AND category = ?`)
        .get(personaId, category) as Record<string, unknown>;
      const cur = this.mapProactivePreference(row);

      let nextEnabled = cur.enabled;
      let nextConsecutive = cur.consecutiveUnanswered;
      let nextPausedUntil = cur.pausedUntilMs;
      let nextPauseReason = cur.pauseReason;

      if (outcome === "user_replied") {
        nextConsecutive = 0;
        if (cur.pauseReason === "consecutive_unanswered_7d") {
          nextPausedUntil = null;
          nextPauseReason = null;
        }
      } else if (outcome === "sent" || outcome === "unanswered") {
        nextConsecutive = cur.consecutiveUnanswered + 1;
        if (nextConsecutive >= 2) {
          nextPausedUntil = nowMs + 7 * 86_400_000;
          nextPauseReason = "consecutive_unanswered_7d";
        }
      } else if (outcome === "natural_unsubscribe") {
        nextEnabled = false;
        nextPauseReason = "user_natural_unsubscribe";
      }

      this.db
        .prepare(
          `UPDATE proactive_preferences
           SET enabled = ?, paused_until_ms = ?, consecutive_unanswered = ?, pause_reason = ?, updated_at = ?
           WHERE persona_id = ? AND category = ?`,
        )
        .run(
          nextEnabled ? 1 : 0,
          nextPausedUntil,
          nextConsecutive,
          nextPauseReason,
          nowMs,
          personaId,
          category,
        );
      this.queueInvalidation(personaId, presence.factToken, "proactive_outcome_recorded");
      const updated = this.db
        .prepare(`SELECT * FROM proactive_preferences WHERE persona_id = ? AND category = ?`)
        .get(personaId, category) as Record<string, unknown>;
      return this.mapProactivePreference(updated);
    });
  }

  evaluateAndRecordProactiveCandidates(
    personaId: string,
    options: EvaluateProactiveCandidatesOptions = {},
  ): EvaluateProactiveCandidatesResult {
    return this.runInTx(() => {
      const nowMs = options.nowMs ?? Date.now();
      const dayDate = dayString(nowMs);
      const shadowOnly = options.shadowOnly ?? false;
      const channelId = options.channelId ?? "qq";
      const isQuietHours = options.isQuietHours ?? false;
      const order = options.categoryOrder ?? [...PROACTIVE_CATEGORIES];

      const presence = this.ensurePresence(personaId);
      const prefs = this.getProactivePreferences(personaId);
      const prefByCat = new Map<ProactiveCategory, ProactivePreference>(
        prefs.map((p) => [p.category, p]),
      );

      const pendingProposals = this.listProposals(personaId)
        .filter((p) => p.status === "pending" || p.status === "rescheduled")
        .slice(0, 5);
      const todayEvents = this.listTodayCommittedEvents(personaId, nowMs).slice(0, 10);
      const activeGoals = this.listGoals(personaId)
        .filter((g) => g.status === "active")
        .slice(0, 5);

      interface RawCandidate {
        category: ProactiveCategory;
        sourceType: "proposal" | "goal" | "committed_event";
        sourceId: string;
        title: string;
        reason: string;
      }

      const rawCandidates: RawCandidate[] = [];
      for (const p of pendingProposals) {
        rawCandidates.push({
          category: "commitment_followup",
          sourceType: "proposal",
          sourceId: p.proposalId,
          title: p.title,
          reason: p.reason,
        });
      }
      for (const ev of todayEvents) {
        rawCandidates.push({
          category: "life_share",
          sourceType: "committed_event",
          sourceId: ev.eventId,
          title: ev.summary,
          reason: `今日事件(${ev.kind})`,
        });
      }
      for (const g of activeGoals) {
        rawCandidates.push({
          category: "thought_share",
          sourceType: "goal",
          sourceId: g.goalId,
          title: g.title,
          reason: `进行中目标(${g.progressCount}/${g.targetCount})`,
        });
      }

      if (rawCandidates.length === 0) {
        return {
          candidates: [],
          decisions: [],
          admittedCandidate: null,
          modelCallsRequired: 0,
        };
      }

      rawCandidates.sort((a, b) => {
        const ia = order.indexOf(a.category);
        const ib = order.indexOf(b.category);
        const rankA = ia === -1 ? order.length : ia;
        const rankB = ib === -1 ? order.length : ib;
        return rankA - rankB;
      });

      const candidates: ProactiveCandidateRecord[] = [];
      const decisions: NotificationDecisionRecord[] = [];
      let admittedCandidate: ProactiveCandidateRecord | null = null;
      let modelCallsRequired = 0;
      let persistedCount = 0;

      for (const raw of rawCandidates) {
        const sourceDigest = stableDigest({
          sourceType: raw.sourceType,
          sourceId: raw.sourceId,
          category: raw.category,
        }).slice(0, 16);
        const baseNaturalKey = `default|owner1|${personaId}|${raw.category}|${dayDate}|${sourceDigest}`;
        const businessNaturalKey = shadowOnly ? `shadow|${baseNaturalKey}` : baseNaturalKey;

        const existingDecision = this.db
          .prepare(`SELECT * FROM notification_decisions WHERE business_natural_key = ?`)
          .get(businessNaturalKey) as Record<string, unknown> | undefined;

        if (existingDecision) {
          const dedupCandidate: ProactiveCandidateRecord = {
            candidateId: String(existingDecision.candidate_id),
            personaId,
            category: raw.category,
            dayDate,
            sourceType: raw.sourceType,
            sourceId: raw.sourceId,
            sourceDigest,
            businessNaturalKey,
            title: raw.title,
            reason: raw.reason,
            status: "deduplicated",
            createdAt: nowMs,
          };
          candidates.push(dedupCandidate);
          decisions.push({
            decisionId: String(existingDecision.decision_id),
            candidateId: dedupCandidate.candidateId,
            personaId,
            category: raw.category,
            channelId,
            businessNaturalKey,
            decision: "deduplicate",
            reasonCode: "BUSINESS_NATURAL_KEY_DUPLICATE",
            requiresModelCall: false,
            shadowOnly: Number(existingDecision.shadow_only) === 1,
            createdAt: Number(existingDecision.created_at),
          });
          continue;
        }

        let decisionType: NotificationDecisionRecord["decision"] = "admit";
        let reasonCode = "ADMITTED";
        let candidateStatus: ProactiveCandidateRecord["status"] = "admitted";
        let requiresModelCall = true;

        const pref = prefByCat.get(raw.category);
        const isQqChannel = channelId === "qq" || channelId.startsWith("qq");

        if (!presence.enabled) {
          decisionType = "suppress";
          reasonCode = "ACTOR_DISABLED_FAIL_CLOSED";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (this.isKillSwitchDisabled("proactive_candidate")) {
          decisionType = "suppress";
          reasonCode = "KILL_SWITCH_ACTIVE:proactive_candidate";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (this.isKillSwitchDisabled("proactive_outbound")) {
          decisionType = "suppress";
          reasonCode = "KILL_SWITCH_ACTIVE:proactive_outbound";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (isQqChannel && this.isKillSwitchDisabled("qq_proactive")) {
          decisionType = "suppress";
          reasonCode = "KILL_SWITCH_ACTIVE:qq_proactive";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (isQuietHours) {
          decisionType = "suppress";
          reasonCode = "QUIET_HOURS_ACTIVE";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (!pref || !pref.enabled) {
          decisionType = "suppress";
          reasonCode = pref?.pauseReason || "CATEGORY_DISABLED";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (pref.pausedUntilMs !== null && pref.pausedUntilMs > nowMs) {
          decisionType = "suppress";
          reasonCode = pref.pauseReason || "CATEGORY_PAUSED";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        } else if (shadowOnly) {
          decisionType = "shadow";
          reasonCode = "SHADOW_ONLY";
          candidateStatus = "shadow";
          requiresModelCall = false;
        } else if (admittedCandidate !== null) {
          decisionType = "suppress";
          reasonCode = "SINGLE_ADMISSION_CAP";
          candidateStatus = "suppressed";
          requiresModelCall = false;
        }

        const candidate: ProactiveCandidateRecord = {
          candidateId: newToken("cand"),
          personaId,
          category: raw.category,
          dayDate,
          sourceType: raw.sourceType,
          sourceId: raw.sourceId,
          sourceDigest,
          businessNaturalKey,
          title: raw.title,
          reason: raw.reason,
          status: candidateStatus,
          createdAt: nowMs,
        };
        const decision: NotificationDecisionRecord = {
          decisionId: newToken("ndec"),
          candidateId: candidate.candidateId,
          personaId,
          category: raw.category,
          channelId,
          businessNaturalKey,
          decision: decisionType,
          reasonCode,
          requiresModelCall,
          shadowOnly,
          createdAt: nowMs,
        };

        this.db
          .prepare(
            `INSERT INTO proactive_candidates (
              candidate_id, persona_id, category, day_date, source_type, source_id,
              source_digest, business_natural_key, title, reason, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            candidate.candidateId,
            candidate.personaId,
            candidate.category,
            candidate.dayDate,
            candidate.sourceType,
            candidate.sourceId,
            candidate.sourceDigest,
            candidate.businessNaturalKey,
            candidate.title,
            candidate.reason,
            candidate.status,
            candidate.createdAt,
          );

        this.db
          .prepare(
            `INSERT INTO notification_decisions (
              decision_id, candidate_id, persona_id, category, channel_id, business_natural_key,
              decision, reason_code, requires_model_call, shadow_only, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            decision.decisionId,
            decision.candidateId,
            decision.personaId,
            decision.category,
            decision.channelId,
            decision.businessNaturalKey,
            decision.decision,
            decision.reasonCode,
            decision.requiresModelCall ? 1 : 0,
            decision.shadowOnly ? 1 : 0,
            decision.createdAt,
          );

        persistedCount += 1;
        candidates.push(candidate);
        decisions.push(decision);
        if (decisionType === "admit") {
          admittedCandidate = candidate;
          modelCallsRequired += 1;
        }
      }

      if (persistedCount > 0) {
        this.queueInvalidation(personaId, presence.factToken, "evaluateProactiveCandidates");
      }

      return {
        candidates,
        decisions,
        admittedCandidate,
        modelCallsRequired,
      };
    });
  }

  listProactiveAudit(personaId: string, limit = 50): ProactiveAuditSnapshot {
    const preferences = this.getProactivePreferences(personaId);
    const boundedLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const candidateRows = this.db
      .prepare(
        `SELECT * FROM proactive_candidates WHERE persona_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(personaId, boundedLimit) as Array<Record<string, unknown>>;
    const decisionRows = this.db
      .prepare(
        `SELECT * FROM notification_decisions WHERE persona_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(personaId, boundedLimit) as Array<Record<string, unknown>>;

    return {
      preferences,
      candidates: candidateRows.map((r) => ({
        candidateId: String(r.candidate_id),
        personaId: String(r.persona_id),
        category: String(r.category) as ProactiveCategory,
        dayDate: String(r.day_date),
        sourceType: String(r.source_type) as ProactiveCandidateRecord["sourceType"],
        sourceId: String(r.source_id),
        sourceDigest: String(r.source_digest),
        businessNaturalKey: String(r.business_natural_key),
        title: String(r.title),
        reason: String(r.reason),
        status: String(r.status) as ProactiveCandidateRecord["status"],
        createdAt: Number(r.created_at),
      })),
      decisions: decisionRows.map((r) => ({
        decisionId: String(r.decision_id),
        candidateId: String(r.candidate_id),
        personaId: String(r.persona_id),
        category: String(r.category) as ProactiveCategory,
        channelId: String(r.channel_id),
        businessNaturalKey: String(r.business_natural_key),
        decision: String(r.decision) as NotificationDecisionRecord["decision"],
        reasonCode: String(r.reason_code),
        requiresModelCall: Number(r.requires_model_call) === 1,
        shadowOnly: Number(r.shadow_only) === 1,
        createdAt: Number(r.created_at),
      })),
    };
  }


  // ---------------------------------------------------------------------------
  // World Agent Chance Events (Phase A)
  // ---------------------------------------------------------------------------

  listWorldEvents(options?: ListWorldEventsOptions): WorldEventRecord[] {
    const worldId = options?.worldId?.trim() || "default_world";
    const limit = Math.max(1, Math.min(500, Math.floor(options?.limit ?? 100)));
    const clauses = ["world_id = ?"];
    const params: Array<string | number> = [worldId];

    if (options?.status) {
      clauses.push("status = ?");
      params.push(options.status);
    }
    if (options?.placeId?.trim()) {
      clauses.push("place_id = ?");
      params.push(options.placeId.trim());
    }
    if (options?.eventKind) {
      clauses.push("event_kind = ?");
      params.push(options.eventKind);
    }
    if (options?.activeAtMs !== undefined && Number.isFinite(options.activeAtMs)) {
      clauses.push("starts_at <= ? AND expires_at > ?");
      params.push(options.activeAtMs, options.activeAtMs);
    }
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT * FROM world_events
         WHERE ${clauses.join(" AND ")}
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => mapWorldEventRow(r));
  }

  proposeWorldEvent(input: ProposeWorldEventInput): ProposeWorldEventResult {
    if (input.eventKind === "none") {
      return {
        accepted: true,
        skippedNone: true,
        reasonCode: "WORLD_EVENT_QUIET_NONE",
      };
    }

    if (this.isKillSwitchDisabled("world_chance_events")) {
      return {
        accepted: false,
        reasonCode: "KILL_SWITCH_ACTIVE:world_chance_events",
      };
    }

    if (!isValidWorldEventKind(input.eventKind)) {
      return {
        accepted: false,
        reasonCode: "INVALID_EVENT_KIND",
      };
    }

    if (input.naturalKey !== undefined && !hasCleanText(input.naturalKey)) {
      return {
        accepted: false,
        reasonCode: "INVALID_NATURAL_KEY",
      };
    }

    const eventKind: WorldEventKind = input.eventKind;
    const worldId = input.worldId?.trim() || "default_world";
    const naturalKey = input.naturalKey ? input.naturalKey.trim() : newToken("wevt_nk");
    const requestDigest = computeWorldEventRequestDigest(input);

    return this.runInTx(() => {
      const existingRow = this.db
        .prepare(`SELECT * FROM world_events WHERE natural_key = ?`)
        .get(naturalKey) as Record<string, unknown> | undefined;
      if (existingRow) {
        let storedDigest: string | null = null;
        try {
          const parsed = JSON.parse(String(existingRow.payload_json || "{}")) as Record<string, unknown>;
          if (typeof parsed._requestDigest === "string") {
            storedDigest = parsed._requestDigest;
          }
        } catch {
          storedDigest = null;
        }
        if (storedDigest && storedDigest === requestDigest) {
          return {
            accepted: true,
            replayed: true,
            reasonCode: "WORLD_EVENT_REPLAYED",
            event: mapWorldEventRow(existingRow),
          };
        }
        return {
          accepted: false,
          reasonCode: "IDEMPOTENCY_CONFLICT",
        };
      }

      const scopeRaw = input.scope ?? "public";
      if (!isValidWorldEventScope(scopeRaw)) {
        return {
          accepted: false,
          reasonCode: "FORBIDDEN_PRIVATE_PLACE",
        };
      }
      const scope: WorldEventScope = scopeRaw;

      const placeId = typeof input.placeId === "string" ? input.placeId.trim() : "";
      const place = placeId ? this.getPlace(placeId) : null;
      if (!isPublicWorldEventPlace(place)) {
        return {
          accepted: false,
          reasonCode: "FORBIDDEN_PRIVATE_PLACE",
        };
      }

      const nowMs = input.nowMs ?? Date.now();
      const startsAt = input.startsAt ?? nowMs;
      const expiresAt = input.expiresAt;
      if (
        typeof startsAt !== "number" ||
        !Number.isFinite(startsAt) ||
        typeof expiresAt !== "number" ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= startsAt ||
        expiresAt - startsAt > MAX_WORLD_EVENT_DURATION_MS ||
        (input.nowMs !== undefined && expiresAt <= nowMs)
      ) {
        return {
          accepted: false,
          reasonCode: "INVALID_EVENT_DURATION",
        };
      }

      const expectedProvKind = expectedProvenanceKindForEventKind(eventKind);
      if (input.provenanceKind !== expectedProvKind || !hasCleanText(input.provenanceRef)) {
        return {
          accepted: false,
          reasonCode: "MISSING_PROVENANCE",
        };
      }
      const provenanceKind: WorldEventProvenanceKind = expectedProvKind;
      const provenanceRef = input.provenanceRef.trim();

      if (!hasCleanText(input.title) || !hasCleanText(input.description)) {
        return {
          accepted: false,
          reasonCode: "INVALID_EVENT_PAYLOAD",
        };
      }
      const title = input.title.trim();
      const description = input.description.trim();

      if (!input.bypassCooldown) {
        const { dayStartMs, dayEndMs } = getLocalTimeParts(nowMs, "Asia/Shanghai");
        const dailyRow = this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM world_events
             WHERE world_id = ? AND status != 'rejected' AND created_at >= ? AND created_at < ?`,
          )
          .get(worldId, dayStartMs, dayEndMs) as { cnt?: number } | undefined;
        if (Number(dailyRow?.cnt ?? 0) >= DAILY_WORLD_EVENT_CAP) {
          return {
            accepted: false,
            reasonCode: "DAILY_WORLD_EVENT_CAP_REACHED",
          };
        }

        const lastGlobalRow = this.db
          .prepare(
            `SELECT created_at FROM world_events
             WHERE world_id = ? AND status != 'rejected'
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(worldId) as { created_at?: number } | undefined;
        if (
          lastGlobalRow &&
          nowMs - Number(lastGlobalRow.created_at) < WORLD_EVENT_GLOBAL_COOLDOWN_MS
        ) {
          return {
            accepted: false,
            reasonCode: "WORLD_EVENT_COOLDOWN_ACTIVE",
          };
        }

        const lastPlaceRow = this.db
          .prepare(
            `SELECT created_at FROM world_events
             WHERE world_id = ? AND place_id = ? AND status != 'rejected'
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(worldId, placeId) as { created_at?: number } | undefined;
        if (
          lastPlaceRow &&
          nowMs - Number(lastPlaceRow.created_at) < WORLD_EVENT_PLACE_COOLDOWN_MS
        ) {
          return {
            accepted: false,
            reasonCode: "PLACE_EVENT_COOLDOWN_ACTIVE",
          };
        }

        if (eventKind === "lost_or_washed_ashore") {
          const lastDriftRow = this.db
            .prepare(
              `SELECT created_at FROM world_events
               WHERE world_id = ? AND event_kind = 'lost_or_washed_ashore' AND status != 'rejected'
               ORDER BY created_at DESC LIMIT 1`,
            )
            .get(worldId) as { created_at?: number } | undefined;
          if (
            lastDriftRow &&
            nowMs - Number(lastDriftRow.created_at) < WORLD_EVENT_DRIFT_COOLDOWN_MS
          ) {
            return {
              accepted: false,
              reasonCode: "DRIFT_EVENT_COOLDOWN_ACTIVE",
            };
          }
        }
      }

      const eventId = newToken("wevt");
      const targetRef = hasCleanText(input.targetRef) ? input.targetRef.trim() : null;
      const basePayload: Record<string, unknown> =
        input.payload && typeof input.payload === "object" && !Array.isArray(input.payload)
          ? { ...input.payload }
          : {};
      let payloadToStore: Record<string, unknown> = {
        ...basePayload,
        _requestDigest: requestDigest,
      };

      if (eventKind === "supply_shift") {
        if (!targetRef) {
          return { accepted: false, reasonCode: "INVALID_EVENT_TARGET" };
        }
        const offering = getOfferingBySourceId(this.db, targetRef, worldId);
        if (!offering || !offering.enabled || offering.placeId !== placeId) {
          return { accepted: false, reasonCode: "INVALID_EVENT_TARGET" };
        }
        if (provenanceRef !== `source:${targetRef}`) {
          return { accepted: false, reasonCode: "MISSING_PROVENANCE" };
        }
        const rawDelay = input.delayHours ?? basePayload.delayHours;
        if (rawDelay !== 1 && rawDelay !== 2) {
          return { accepted: false, reasonCode: "INVALID_EVENT_PAYLOAD" };
        }
        const originalOpensHour = offering.opensHour;
        const nextOpensHour = Math.min(22, originalOpensHour + rawDelay);
        this.db
          .prepare(
            `UPDATE world_source_offerings
             SET opens_hour = ?
             WHERE world_id = ? AND source_id = ?`,
          )
          .run(nextOpensHour, worldId, targetRef);
        this.db
          .prepare(
            `INSERT INTO world_social_events (
               event_id, world_id, place_id, actor_id, target_id, kind, summary, text, created_at
             ) VALUES (?, ?, ?, 'world_agent', ?, 'world_event', ?, ?, ?)`,
          )
          .run(newToken("soc"), worldId, placeId, targetRef, title, description, nowMs);
        payloadToStore = {
          ...payloadToStore,
          originalOpensHour,
          nextOpensHour,
          delayHours: rawDelay,
        };
      } else if (eventKind === "facility_pause") {
        if (!targetRef) {
          return { accepted: false, reasonCode: "INVALID_EVENT_TARGET" };
        }
        const obj = this.getObjectRaw(targetRef);
        if (!obj || obj.projectionOnly || obj.migratedItemId || obj.placeId !== placeId) {
          return { accepted: false, reasonCode: "INVALID_EVENT_TARGET" };
        }
        const originalStateText = obj.stateText;
        const pausedStateText = `暂停使用（${title}）`;
        this.db
          .prepare(`UPDATE world_objects SET state_text = ? WHERE object_id = ?`)
          .run(pausedStateText, obj.objectId);
        payloadToStore = {
          ...payloadToStore,
          originalStateText,
          pausedStateText,
        };
      } else if (eventKind === "weather_gust") {
        if (!isOutdoorOrTownOpenPlace(place)) {
          return { accepted: false, reasonCode: "INVALID_EVENT_TARGET" };
        }
        const activeWeatherGust = this.db
          .prepare(
            `SELECT 1 FROM world_events
             WHERE world_id = ? AND event_kind = 'weather_gust' AND status = 'active' AND expires_at > ?
             LIMIT 1`,
          )
          .get(worldId, startsAt);
        if (activeWeatherGust) {
          return { accepted: false, reasonCode: "WEATHER_GUST_ALREADY_ACTIVE" };
        }
        const rawCondition = input.weatherCondition ?? basePayload.condition;
        if (!isValidWeatherGustCondition(rawCondition)) {
          return { accepted: false, reasonCode: "INVALID_EVENT_PAYLOAD" };
        }
        const previousWeatherOverride = this.getMeta("weather_override");
        const mappedOverride = mapWeatherGustToOverride({
          condition: rawCondition,
          temperature:
            typeof (input.weatherTemperature ?? basePayload.temperature) === "string"
              ? String(input.weatherTemperature ?? basePayload.temperature)
              : undefined,
          summary:
            typeof (input.weatherSummary ?? basePayload.summary) === "string"
              ? String(input.weatherSummary ?? basePayload.summary)
              : undefined,
          fallbackSummary: title,
        });
        this.setMeta("weather_override", JSON.stringify(mappedOverride));
        payloadToStore = {
          ...payloadToStore,
          condition: rawCondition,
          mappedCondition: mappedOverride.condition,
          temperature: mappedOverride.temperature,
          summary: mappedOverride.summary,
          previousWeatherOverride,
        };
      } else if (eventKind === "town_board_notice") {
        payloadToStore = {
          ...payloadToStore,
          noticeTitle: title,
          noticeBody: description,
        };
      } else if (eventKind === "lost_or_washed_ashore") {
        if (!isDriftAllowedPlace(placeId)) {
          return { accepted: false, reasonCode: "INVALID_EVENT_TARGET" };
        }
        const driftItemId = `drift:${eventId}`;
        const defRef = `def:drift:${eventId}`;
        const itemName = hasCleanText(input.itemName)
          ? input.itemName.trim()
          : hasCleanText(basePayload.itemName)
            ? String(basePayload.itemName).trim()
            : title;
        const itemMeta = {
          portable: true,
          description,
          driftEventId: eventId,
        };
        this.db
          .prepare(
            `INSERT INTO item_definitions (
               type_id, revision, display_name, category, unit, stack_policy, allowed_uses_json, default_meta_json
             ) VALUES (?, 1, ?, 'drift', 'piece', 'singleton', ?, ?)`,
          )
          .run(
            defRef,
            itemName,
            JSON.stringify(["observe", "take", "place", "use:inspect"]),
            JSON.stringify(itemMeta),
          );
        this.db
          .prepare(
            `INSERT INTO world_items (
               item_id, world_id, definition_ref, owner_persona_id, quantity,
               lifecycle, origin_event_id, legacy_object_id, revision, state_text, meta_json, created_at, updated_at
             ) VALUES (?, ?, ?, NULL, 1, 'active', ?, NULL, 1, ?, ?, ?, ?)`,
          )
          .run(
            driftItemId,
            worldId,
            defRef,
            eventId,
            description.slice(0, 120),
            JSON.stringify(itemMeta),
            nowMs,
            nowMs,
          );
        this.db
          .prepare(
            `INSERT INTO item_placements (
               world_id, item_id, placement_type, holder_persona_id, place_id, container_id, slot_id, revision, updated_at
             ) VALUES (?, ?, 'place_surface', NULL, ?, NULL, NULL, 1, ?)`,
          )
          .run(worldId, driftItemId, placeId, nowMs);
        payloadToStore = {
          ...payloadToStore,
          driftItemId,
          itemName,
          placementType: "place_surface",
          portable: true,
        };
      }

      this.db
        .prepare(
          `INSERT INTO world_events (
             event_id, natural_key, world_id, event_kind, scope, place_id, target_ref,
             title, description, provenance_kind, provenance_ref, payload_json,
             status, starts_at, expires_at, created_at, resolved_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, NULL)`,
        )
        .run(
          eventId,
          naturalKey,
          worldId,
          eventKind,
          scope,
          placeId,
          targetRef,
          title,
          description,
          provenanceKind,
          provenanceRef,
          JSON.stringify(payloadToStore),
          startsAt,
          expiresAt,
          nowMs,
        );

      this.queueInvalidation("*", "global", "world_event_proposed");
      const createdRow = this.db
        .prepare(`SELECT * FROM world_events WHERE event_id = ?`)
        .get(eventId) as Record<string, unknown>;
      return {
        accepted: true,
        replayed: false,
        reasonCode: "WORLD_EVENT_ACCEPTED",
        event: mapWorldEventRow(createdRow),
      };
    });
  }

  expireDueWorldEvents(nowMs = Date.now()): ExpireWorldEventsResult {
    return this.runInTx(() => {
      const dueRows = this.db
        .prepare(
          `SELECT * FROM world_events
           WHERE status = 'active' AND expires_at <= ?
           ORDER BY expires_at ASC, created_at ASC`,
        )
        .all(nowMs) as Array<Record<string, unknown>>;

      if (dueRows.length === 0) {
        return { expiredCount: 0, resolvedCount: 0, eventIds: [] };
      }

      let expiredCount = 0;
      let resolvedCount = 0;
      const eventIds: string[] = [];

      for (const row of dueRows) {
        const eventId = String(row.event_id);
        const worldId = String(row.world_id || "default_world");
        const eventKind = String(row.event_kind) as WorldEventKind;
        const targetRef =
          row.target_ref !== null && row.target_ref !== undefined ? String(row.target_ref) : null;
        let payload: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(String(row.payload_json || "{}"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            payload = parsed as Record<string, unknown>;
          }
        } catch {
          payload = {};
        }

        let nextStatus: "expired" | "resolved" = "expired";

        if (eventKind === "supply_shift") {
          if (targetRef && typeof payload.originalOpensHour === "number") {
            this.db
              .prepare(
                `UPDATE world_source_offerings
                 SET opens_hour = ?
                 WHERE world_id = ? AND source_id = ?`,
              )
              .run(payload.originalOpensHour, worldId, targetRef);
          }
        } else if (eventKind === "facility_pause") {
          if (targetRef && typeof payload.originalStateText === "string") {
            this.db
              .prepare(`UPDATE world_objects SET state_text = ? WHERE object_id = ?`)
              .run(payload.originalStateText, targetRef);
          }
        } else if (eventKind === "weather_gust") {
          const otherActiveWeatherGust = this.db
            .prepare(
              `SELECT 1 FROM world_events
               WHERE world_id = ? AND event_kind = 'weather_gust' AND status = 'active'
                 AND event_id != ? AND expires_at > ?
               LIMIT 1`,
            )
            .get(worldId, eventId, nowMs);
          if (!otherActiveWeatherGust) {
            if (typeof payload.previousWeatherOverride === "string") {
              this.setMeta("weather_override", payload.previousWeatherOverride);
            } else {
              this.db.prepare(`DELETE FROM kernel_meta WHERE key = 'weather_override'`).run();
            }
          }
        } else if (eventKind === "lost_or_washed_ashore") {
          const driftItemId =
            typeof payload.driftItemId === "string" ? payload.driftItemId : `drift:${eventId}`;
          const placement = this.db
            .prepare(
              `SELECT placement_type, holder_persona_id, place_id, container_id
               FROM item_placements
               WHERE world_id = ? AND item_id = ?`,
            )
            .get(worldId, driftItemId) as
            | {
                placement_type?: string;
                holder_persona_id?: string | null;
                place_id?: string | null;
                container_id?: string | null;
              }
            | undefined;
          const ledgerMoved = this.db
            .prepare(
              `SELECT 1 FROM item_ledger
               WHERE world_id = ? AND item_id = ? AND primitive IN ('take', 'place', 'wear')
               LIMIT 1`,
            )
            .get(worldId, driftItemId);

          const stillAtOriginalPlace =
            Boolean(placement) &&
            (placement!.placement_type === "place_surface" || placement!.placement_type === "place") &&
            placement!.place_id === String(row.place_id) &&
            !placement!.holder_persona_id &&
            !ledgerMoved;

          if (stillAtOriginalPlace) {
            this.db
              .prepare(
                `UPDATE world_items
                 SET lifecycle = 'archived', revision = revision + 1, state_text = '已被清理', updated_at = ?
                 WHERE world_id = ? AND item_id = ?`,
              )
              .run(nowMs, worldId, driftItemId);
            this.db
              .prepare(`DELETE FROM item_placements WHERE world_id = ? AND item_id = ?`)
              .run(worldId, driftItemId);
            nextStatus = "expired";
          } else {
            nextStatus = "resolved";
          }
        }

        this.db
          .prepare(
            `UPDATE world_events
             SET status = ?, resolved_at = ?
             WHERE event_id = ? AND status = 'active'`,
          )
          .run(nextStatus, nowMs, eventId);

        if (nextStatus === "resolved") resolvedCount += 1;
        else expiredCount += 1;
        eventIds.push(eventId);
      }

      this.queueInvalidation("*", "global", "world_event_expired");
      return { expiredCount, resolvedCount, eventIds };
    });
  }

  private collectPublicChanceCandidates(nowMs: number, worldId = "default_world"): WorldChanceCandidates {
    const allPlaceRows = this.db
      .prepare(`SELECT * FROM world_places ORDER BY place_id`)
      .all() as Array<Record<string, unknown>>;
    const publicPlaces = allPlaceRows
      .map((r) => this.mapPlace(r))
      .filter((p) => isPublicWorldEventPlace(p));

    const placeLastEventRows = this.db
      .prepare(
        `SELECT place_id, MAX(created_at) AS last_created_at
         FROM world_events
         WHERE world_id = ? AND status != 'rejected'
         GROUP BY place_id`,
      )
      .all(worldId) as Array<{ place_id: string; last_created_at: number }>;
    const lastPlaceEventMap = new Map<string, number>(
      placeLastEventRows.map((r) => [String(r.place_id), Number(r.last_created_at)]),
    );

    const eligiblePlaces: WorldChancePlaceCandidate[] = [];
    const eligiblePlaceIds = new Set<string>();
    for (const p of publicPlaces) {
      const lastAt = lastPlaceEventMap.get(p.placeId);
      if (lastAt !== undefined && nowMs - lastAt < WORLD_EVENT_PLACE_COOLDOWN_MS) {
        continue;
      }
      eligiblePlaceIds.add(p.placeId);
      eligiblePlaces.push({
        placeId: p.placeId,
        name: p.name,
        kind: p.kind,
        description: p.description,
        regionId: p.regionId || "town",
        scope: p.scope ?? "town_public",
        isOutdoor: isOutdoorOrTownOpenPlace(p),
        isDriftAllowed: isDriftAllowedPlace(p.placeId),
      });
    }

    const sources: WorldChanceSourceCandidate[] = [];
    for (const p of eligiblePlaces) {
      for (const st of listPlaceSourceStatuses(this.db, p.placeId, nowMs, worldId)) {
        const rawOffering = getOfferingBySourceId(this.db, st.sourceId, worldId);
        if (!rawOffering || !rawOffering.enabled) continue;
        sources.push({
          sourceId: st.sourceId,
          placeId: st.placeId,
          displayName: st.displayName,
          itemName: st.itemName,
          category: st.category,
          opensHour: st.opensHour,
          closesHour: st.closesHour,
          dailyQuota: st.dailyQuota,
          remainingStock: st.remainingStock,
          isOpen: st.isOpen,
        });
      }
    }

    const activePausedObjects = new Set(
      (
        this.db
          .prepare(
            `SELECT target_ref FROM world_events
             WHERE world_id = ? AND event_kind = 'facility_pause' AND status = 'active'
               AND starts_at <= ? AND expires_at > ? AND target_ref IS NOT NULL`,
          )
          .all(worldId, nowMs, nowMs) as Array<{ target_ref: string }>
      ).map((r) => String(r.target_ref)),
    );

    const objectRows = this.db
      .prepare(
        `SELECT o.* FROM world_objects o
         JOIN world_places p ON p.place_id = o.place_id
         WHERE COALESCE(o.projection_only, 0) = 0
           AND o.migrated_item_id IS NULL
           AND p.is_private = 0
           AND p.place_id != 'private-storage'
           AND p.scope != 'residence'
           AND p.owner_persona_id IS NULL
           AND p.place_id NOT LIKE 'residence-%'
         ORDER BY o.object_id`,
      )
      .all() as Array<Record<string, unknown>>;

    const objects: WorldChanceObjectCandidate[] = [];
    for (const r of objectRows) {
      const obj = this.mapObject(r);
      if (!eligiblePlaceIds.has(obj.placeId)) continue;
      if (activePausedObjects.has(obj.objectId)) continue;
      objects.push({
        objectId: obj.objectId,
        placeId: obj.placeId,
        name: obj.name,
        description: obj.description,
        stateText: obj.stateText,
      });
    }

    const activeWeatherGustRow = this.db
      .prepare(
        `SELECT 1 FROM world_events
         WHERE world_id = ? AND event_kind = 'weather_gust' AND status = 'active' AND expires_at > ?
         LIMIT 1`,
      )
      .get(worldId, nowMs);
    const weatherGustPlaceIds = activeWeatherGustRow
      ? []
      : eligiblePlaces
          .filter((p) => p.isOutdoor)
          .map((p) => p.placeId);
    const weatherGustEligible = !activeWeatherGustRow && weatherGustPlaceIds.length > 0;

    const lastDriftRow = this.db
      .prepare(
        `SELECT created_at FROM world_events
         WHERE world_id = ? AND event_kind = 'lost_or_washed_ashore' AND status != 'rejected'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(worldId) as { created_at?: number } | undefined;
    const driftOnCooldown =
      lastDriftRow !== undefined &&
      nowMs - Number(lastDriftRow.created_at) < WORLD_EVENT_DRIFT_COOLDOWN_MS;
    const driftPlaceIds = driftOnCooldown
      ? []
      : eligiblePlaces.filter((p) => p.isDriftAllowed).map((p) => p.placeId);
    const driftEligible = driftPlaceIds.length > 0;

    return {
      sources,
      objects,
      places: eligiblePlaces,
      worldWeather: evaluateWorldWeather(nowMs, { db: this.db }),
      weatherGustEligible,
      weatherGustPlaceIds,
      driftEligible,
      driftPlaceIds,
    };
  }

  buildWorldAgentPublicContext(
    nowMs = Date.now(),
    candidates?: WorldChanceCandidates,
    worldId = "default_world",
  ): WorldAgentPublicContext {
    const resolvedCandidates = candidates ?? this.collectPublicChanceCandidates(nowMs, worldId);
    const local = getLocalTimeParts(nowMs, "Asia/Shanghai");
    const dayDate = local.localTimeText.slice(0, 10);

    const allPlaceRows = this.db
      .prepare(`SELECT * FROM world_places ORDER BY place_id`)
      .all() as Array<Record<string, unknown>>;
    const publicPlaceRecords = allPlaceRows
      .map((r) => this.mapPlace(r))
      .filter((p) => isPublicWorldEventPlace(p));

    const publicPlaces = publicPlaceRecords.map((p) => ({
      placeId: p.placeId,
      name: p.name,
      kind: p.kind,
      description: p.description,
      regionId: p.regionId || "town",
      scope: p.scope ?? "town_public",
    }));

    const publicSources: PlaceSourceStatus[] = [];
    for (const p of publicPlaceRecords) {
      publicSources.push(...listPlaceSourceStatuses(this.db, p.placeId, nowMs, worldId));
    }

    const facilityRows = this.db
      .prepare(
        `SELECT o.* FROM world_objects o
         JOIN world_places p ON p.place_id = o.place_id
         WHERE COALESCE(o.projection_only, 0) = 0
           AND o.migrated_item_id IS NULL
           AND p.is_private = 0
           AND p.place_id != 'private-storage'
           AND p.scope != 'residence'
           AND p.owner_persona_id IS NULL
           AND p.place_id NOT LIKE 'residence-%'
         ORDER BY o.object_id`,
      )
      .all() as Array<Record<string, unknown>>;
    const publicFacilities: WorldChanceObjectCandidate[] = facilityRows.map((r) => {
      const obj = this.mapObject(r);
      return {
        objectId: obj.objectId,
        placeId: obj.placeId,
        name: obj.name,
        description: obj.description,
        stateText: obj.stateText,
      };
    });

    const socialRows = this.db
      .prepare(
        `SELECT e.event_id, e.place_id, e.kind, e.summary, e.created_at
         FROM world_social_events e
         JOIN world_places p ON p.place_id = e.place_id
         WHERE e.world_id = ?
           AND p.is_private = 0
           AND p.place_id != 'private-storage'
           AND p.scope != 'residence'
           AND p.owner_persona_id IS NULL
           AND p.place_id NOT LIKE 'residence-%'
         ORDER BY e.created_at DESC, e.rowid DESC
         LIMIT 5`,
      )
      .all(worldId) as Array<Record<string, unknown>>;
    const recentPublicSocialEvents = socialRows.map((r) => ({
      eventId: String(r.event_id),
      placeId: String(r.place_id),
      kind: String(r.kind),
      summary: String(r.summary),
      createdAt: Number(r.created_at),
    }));

    const worldEventRows = this.db
      .prepare(
        `SELECT * FROM world_events
         WHERE world_id = ?
           AND (status = 'active' OR (created_at >= ? AND created_at < ?))
         ORDER BY created_at DESC, rowid DESC
         LIMIT 20`,
      )
      .all(worldId, local.dayStartMs, local.dayEndMs) as Array<Record<string, unknown>>;
    const recentWorldEvents = worldEventRows.map((r) => {
      const evt = mapWorldEventRow(r);
      return {
        eventId: evt.eventId,
        eventKind: evt.eventKind,
        scope: evt.scope,
        placeId: evt.placeId,
        targetRef: evt.targetRef,
        title: evt.title,
        description: evt.description,
        status: evt.status,
        startsAt: evt.startsAt,
        expiresAt: evt.expiresAt,
      };
    });

    const awakeRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM actor_presence
         WHERE enabled = 1 AND posture != 'sleeping'`,
      )
      .get() as { cnt?: number } | undefined;

    return {
      nowMs,
      dayDate,
      localTimeText: local.localTimeText,
      worldWeather: evaluateWorldWeather(nowMs, { db: this.db }),
      awakeResidentCount: Number(awakeRow?.cnt ?? 0),
      publicPlaces,
      publicSources,
      publicFacilities,
      recentPublicSocialEvents,
      recentWorldEvents,
      candidates: resolvedCandidates,
    };
  }

  evaluateWorldChanceOpportunity(
    nowMs = Date.now(),
    options?: EvaluateWorldChanceOptions,
  ): EvaluateWorldChanceResult {
    const worldId = options?.worldId?.trim() || "default_world";
    if (this.isKillSwitchDisabled("world_chance_events")) {
      return {
        eligible: false,
        reason: "KILL_SWITCH_ACTIVE:world_chance_events",
      };
    }

    const local = getLocalTimeParts(nowMs, "Asia/Shanghai");
    const dayDate = local.localTimeText.slice(0, 10);
    const hour = Math.floor(local.minuteOfDay / 60);
    const { slotKey, roll } = computeChanceWindowRoll(dayDate, hour);

    if (
      !options?.ignoreActiveHours &&
      (hour < WORLD_CHANCE_ACTIVE_START_HOUR || hour >= WORLD_CHANCE_ACTIVE_END_HOUR)
    ) {
      return {
        eligible: false,
        reason: "OUTSIDE_ACTIVE_HOURS",
        slotKey,
        dayDate,
      };
    }

    const dailyRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM world_events
         WHERE world_id = ? AND status != 'rejected' AND created_at >= ? AND created_at < ?`,
      )
      .get(worldId, local.dayStartMs, local.dayEndMs) as { cnt?: number } | undefined;
    if (Number(dailyRow?.cnt ?? 0) >= DAILY_WORLD_EVENT_CAP) {
      return {
        eligible: false,
        reason: "DAILY_WORLD_EVENT_CAP_REACHED",
        slotKey,
        dayDate,
      };
    }

    const lastGlobalRow = this.db
      .prepare(
        `SELECT created_at FROM world_events
         WHERE world_id = ? AND status != 'rejected'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(worldId) as { created_at?: number } | undefined;
    if (
      lastGlobalRow &&
      nowMs - Number(lastGlobalRow.created_at) < WORLD_EVENT_GLOBAL_COOLDOWN_MS
    ) {
      return {
        eligible: false,
        reason: "WORLD_EVENT_COOLDOWN_ACTIVE",
        slotKey,
        dayDate,
      };
    }

    if (!options?.forceRollEligible && roll < WORLD_CHANCE_QUIET_SKIP_RATE) {
      return {
        eligible: false,
        reason: "QUIET_WINDOW_SKIP",
        slotKey,
        dayDate,
      };
    }

    const candidates = this.collectPublicChanceCandidates(nowMs, worldId);
    const hasAnyCandidate =
      candidates.places.length > 0 ||
      candidates.sources.length > 0 ||
      candidates.objects.length > 0 ||
      candidates.weatherGustEligible ||
      candidates.driftEligible;
    if (!hasAnyCandidate) {
      return {
        eligible: false,
        reason: "NO_ELIGIBLE_CANDIDATES",
        slotKey,
        dayDate,
      };
    }

    const publicContext = this.buildWorldAgentPublicContext(nowMs, candidates, worldId);
    return {
      eligible: true,
      slotKey,
      dayDate,
      candidates,
      publicContext,
    };
  }

  // ---------------------------------------------------------------------------
  // W8 Multi-Participant Fail-Closed Gate
  // ---------------------------------------------------------------------------

  requestMultiParticipantJointActivity(
    input: MultiParticipantJointActivityInput,
  ): MultiParticipantJointActivityResult {
    return requestMultiParticipantJointActivity(this, input);
  }
}

export function requestMultiParticipantJointActivity(
  _store: EmaBetaWorldKernelStore,
  input: MultiParticipantJointActivityInput,
): MultiParticipantJointActivityResult {
  if (input.w8Approved !== true) {
    return {
      accepted: false,
      reasonCode: "W8_MULTI_ACTOR_NOT_APPROVED",
      authorityDelta: 0,
      providerCalls: 0,
    };
  }
  return {
    accepted: false,
    reasonCode: "W8_NOT_IMPLEMENTED",
    authorityDelta: 0,
    providerCalls: 0,
  };
}
