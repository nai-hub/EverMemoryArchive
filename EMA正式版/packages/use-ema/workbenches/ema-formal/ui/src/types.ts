export type StudioStep = "settings" | "posting" | "moments" | "use" | "world-view" | "kernel" | "world" | "budget" | "persona" | "create" | "train";
export type PersonaSubTab = "create" | "train";
export type IdentityMode = "edit" | "create";
export type ArchiveTab = "memory" | "loops" | "journal" | "memos";
export type SessionFilter = "all" | "playscript" | "training";
export type PersonaModelSource = "override" | "configured" | "recommended" | "fallback";
export type PersonaLightModelSource = "configured" | "auto_light" | "recommended" | "fallback";

export interface PersonaModelConfig {
  provider: string;
  modelId: string;
}

export interface PersonaEffectiveModel extends PersonaModelConfig {
  source: PersonaModelSource;
}

export interface PersonaEffectiveLightModel extends PersonaModelConfig {
  source: PersonaLightModelSource;
}

export interface ChatModelOption {
  provider: string;
  modelId: string;
  displayName?: string;
  configured?: boolean;
}

export interface PersonaCardItem {
  id: string;
  name?: string;
  displayName?: string;
  description?: string;
  packageName?: string;
  avatarUrl?: string;
  avatarDataUrl?: string;
  installed?: boolean;
  tags?: string[];
  [key: string]: unknown;
}

export interface PersonaListItem {
  id: string;
  name: string;
  displayName?: string;
  avatarUrl?: string;
  avatarDataUrl?: string;
  summary?: string;
  trained?: boolean;
  model?: PersonaModelConfig;
  lightModel?: PersonaModelConfig;
  [key: string]: unknown;
}

export interface TrainingSessionItem {
  sessionId: string;
  type?: string;
  label?: string;
  title?: string;
  summary?: string;
  createdAt?: string;
  status?: string;
  scoreSummary?: string;
}

export interface BenchCurvePoint {
  label?: string;
  score: number;
  isCheckpoint?: boolean;
}

export interface TrainingArtifactItem {
  file: string;
  label: string;
  highlightInCurve?: boolean;
  exists?: boolean;
}

export interface PersonaTrainingInfo {
  sessions?: TrainingSessionItem[];
  scores?: {
    version?:string;
    overall?: {
      finalMeanScore?: number;
      initialMeanScore?: number;
    };
    benchCurve?: BenchCurvePoint[];
  };
  artifacts?: TrainingArtifactItem[];
}

export interface PersonaDetail extends PersonaListItem {
  identity?: Record<string, unknown>;
  profile?: {
    displayName?: string;
    name?: string;
    summary?: string;
    role?: string;
    protagonist?: string;
    speakingStyle?: string;
    [key: string]: unknown;
  };
  trainedSummary?: {
    syncedAgentExists?: boolean;
    [key: string]: unknown;
  };
  stats?: {
    chapterCount?: number;
    [key: string]: unknown;
  };
  skills?: unknown[];
  sessions?: TrainingSessionItem[];
  training?: PersonaTrainingInfo;
  artifacts?: TrainingArtifactItem[];
  memories?: Array<{ id?: string; title?: string; content?: string; at?: string; [key: string]: unknown }>;
  workspace?: {
    enabled?: boolean;
    path?: string;
    mode?: string;
    [key: string]: unknown;
  };
}

export interface ChatMessageItem {
  id?: string;
  role: "user" | "assistant" | "companion" | string;
  speaker?: string;
  text: string;
  os?: string;
  action?: string;
  at?: string;
  timestamp?: string;
  model?: string;
  world?: string;
  channel?: string;
  senderId?: string;
  senderName?: string;
}

export interface ChatSessionState {
  messages: ChatMessageItem[];
  sessionId?: string | null;
  model?: ChatModelOption | null;
  readonly archivedCount?: number;
  readonly hasMoreHistory?: boolean;
  readonly loadedArchivedOffset?: number;
}

export interface ArchiveSceneEntry {
  sceneId: string;
  title?: string;
  summary?: string;
  timestamp?: string;
  scope?: string;
  setting?: string;
  chapter?: string;
  salience?: number;
  keyFacts?: string[];
  rolledUpIntoEpochId?: string | null;
  forgotten?: boolean;
  archived?: boolean;
  [key: string]: unknown;
}

export interface ArchiveL1EpochEntry {
  epochId?: string;
  title?: string;
  timeSpan?: string;
  summary?: string;
  [key: string]: unknown;
}

export interface ArchiveOpenLoopItem {
  id: string;
  scope?: string;
  channelId?: string;
  status?: string;
  title?: string;
  summary?: string;
  dueAtMs?: number | null;
  createdAtMs?: number | null;
  updatedAtMs?: number | null;
  [key: string]: unknown;
}

export interface ArchiveJournalItem {
  id?: string;
  title?: string;
  kind?: string;
  note?: string;
  summary?: string;
  content?: string;
  mood?: string;
  activityId?: string;
  createdAt?: string;
  createdAtMs?: number | null;
  scope?: string;
  [key: string]: unknown;
}

export interface ArchiveMemoItem {
  id?: string;
  title?: string;
  content?: string;
  kind?: string;
  status?: string;
  priority?: string;
  scope?: string;
  category?: string;
  dueAtMs?: number | null;
  createdAtMs?: number | null;
  updatedAtMs?: number | null;
  [key: string]: unknown;
}

export interface ArchivePayload {
  ok?: boolean;
  personaId?: string;
  memory?: {
    state?: string;
    scenes?: ArchiveSceneEntry[];
    l1Epochs?: ArchiveL1EpochEntry[];
    indexBytes?: number;
    maxIndexBytes?: number;
    targetIndexBytes?: number;
    overBudget?: boolean;
    coldArchiveCount?: number;
    [key: string]: unknown;
  };
  activities?: {
    state?: string;
    openLoops?: ArchiveOpenLoopItem[];
    dreamJournal?: ArchiveJournalItem[];
    status?: Record<string, unknown>;
    [key: string]: unknown;
  };
  personalMemos?: {
    state?: string;
    items?: ArchiveMemoItem[];
    count?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface BudgetBreakdownItem {
  category: string;
  count: number;
  costUsd: number;
}

export interface BudgetApprovalItem {
  id: string;
  title?: string;
  itemId?: string;
  modality?: string;
  estimatedUsd?: number;
  reason?: string;
}

export interface BudgetLedgerEntry {
  track: string;
  category: string;
  summary?: string;
  createdAtMs?: number;
  model?: string;
  audioSeconds?: number;
  frameCount?: number;
  costUsd?: number;
}

export interface BudgetSummaryData {
  submissions?: {
    today: number;
    month: number;
    todayRemaining: number;
    monthRemaining: number;
  };
  essential: {
    todayUsd: number;
    monthUsd: number;
    dailyWarnUsd: number;
    monthlyWarnUsd: number;
    todayPercent: number;
    monthPercent: number;
    dailyWarnTriggered?: boolean;
    monthlyWarnTriggered?: boolean;
    todayBreakdown?: BudgetBreakdownItem[];
  };
  leisure: {
    todayUsd: number;
    monthUsd: number;
    dailyCapUsd: number;
    monthlyCapUsd: number;
    dailyRemainingUsd: number;
    dailyPercent: number;
    monthPercent: number;
    dailyCapped?: boolean;
    monthlyCapped?: boolean;
    watchFramesToday: number;
    maxWatchFramesPerDay: number;
    listenClipsToday: number;
    maxListenClipsPerDay: number;
    listenSecondsToday: number;
    todayBreakdown?: BudgetBreakdownItem[];
  };
  imageGen?: {
    enabled: boolean;
    todayUsd: number;
    monthUsd: number;
    countToday: number;
    maxPerDay: number;
    dailyCapUsd: number;
    monthlyCapUsd: number;
    dailyRemainingUsd: number;
    monthlyRemainingUsd: number;
    dailyPercent: number;
    monthPercent: number;
    dailyCapped?: boolean;
    monthlyCapped?: boolean;
    countCapped?: boolean;
    unitCostUsd?: number;
    todayBreakdown?: BudgetBreakdownItem[];
  };
  policy: {
    mode: string;
    modelCallsEnabled?: boolean;
    maxModelSubmissionsPerDay?: number;
    maxModelSubmissionsPerMonth?: number;
    leisureDailyCapUsd: number;
    leisureMonthlyCapUsd: number;
    essentialDailyWarnUsd: number;
    essentialMonthlyWarnUsd: number;
    maxWatchFramesPerDay: number;
    maxListenClipsPerDay: number;
    maxListenClipSeconds: number;
    confirmThresholdUsd: number;
    audioProvider: string;
    audioModel: string;
    visionProvider: string;
    visionModel: string;
    imageGenEnabled?: boolean;
    imageGenDailyCapUsd?: number;
    imageGenMonthlyCapUsd?: number;
    maxImageGenPerDay?: number;
    imageGenUnitCostUsd?: number;
    imageGenProvider?: string;
    imageGenModel?: string;
  };
  estimatedUnitCosts?: {
    watchFramesUsd?: number;
    listenClip45sUsd?: number;
    listenFull240sUsd?: number;
  };
  cacheCount?: number;
  pendingApprovals?: BudgetApprovalItem[];
  recentEntries?: BudgetLedgerEntry[];
}

export interface BudgetSummaryPayload {
  ok?: boolean;
  personaId?: string;
  summary?: BudgetSummaryData;
  recommendedSenseModels?: Record<string, unknown>;
  message?: string;
  error?: string;
}

export interface WorldCatalogEntry {
  key: string;
  name: string;
  desc: string;
  hasTest: boolean;
}

export interface WorldSummaryStatus {
  active: boolean;
  isError?: boolean;
  statusText: string;
  summary: string;
}

export interface WorldAlertItem {
  code?: string;
  severity?: string;
  message?: string;
  title?: string;
  hint?: string;
  action?: string;
}

export interface BilibiliAuthState {
  authenticated?: boolean;
  uname?: string;
  uid?: string;
  userDataDir?: string;
  message?: string;
  qr?: {
    active?: boolean;
    state?: string;
    qrDataUrl?: string | null;
    message?: string;
  } | null;
}

export interface WorldState {
  installed: string[];
  connectors: Record<string, Record<string, unknown>>;
  bindings: Record<string, string>;
  personas: PersonaListItem[];
  live: Record<string, Record<string, unknown> | null>;
  expandedKey: string | null;
  inlineErrorByKey: Record<string, string>;
  draftByKey: Record<string, Record<string, unknown>>;
  savingKey: string | null;
  pollTimer: ReturnType<typeof setTimeout> | null;
  biliAuth: BilibiliAuthState | null;
  biliAuthBusy: boolean;
  biliBrowseBusy: boolean;
  biliQrPollTimer: ReturnType<typeof setTimeout> | null;
}

export interface CropperState {
  img: HTMLImageElement | null;
  zoom: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
  flipX: boolean;
  dragging: boolean;
  startX: number;
  startY: number;
  cropBoxSize: number;
  stageSize: number;
}

export interface AppState {
  step: StudioStep;
  personaSubTab: PersonaSubTab;
  identityMode: IdentityMode;
  createTemplate: string;
  personas: PersonaListItem[];
  personasLoaded: boolean;
  personaCards: PersonaCardItem[];
  currentId: string;
  persona: PersonaDetail | null;
  sessionFilter: SessionFilter;
  selectedEpochs: number;
  chat: ChatSessionState | null;
  chatSending: boolean;
  models: ChatModelOption[];
  loadingPersonaId: string | null;
  personaRequestSeq: number;
  personaAbortController: AbortController | null;
  chatRequestSeq: number;
  chatAbortController: AbortController | null;
  personaModelRequestSeq: number;
  personaModelAbortController: AbortController | null;
  recommendedModel: ChatModelOption | null;
  recommendedLight: ChatModelOption | null;
  selectedModel: ChatModelOption | null;
  selectedLightModel: PersonaModelConfig | null;
  personaModelSource: PersonaModelSource | null;
  personaLightModelSource: PersonaLightModelSource | null;
  savingModelPersonaIds: Set<string>;
  createModel: ChatModelOption | null;
  createModelPreset: boolean;
  showOsByDefault: boolean;
  expandedOsIds: Set<string>;
  pendingCreateAvatarDataUrl: string | null;
  archive: ArchivePayload | null;
  archivePersonaId: string;
  archiveTab: ArchiveTab;
  archiveRequestSeq: number;
  archiveAbortController: AbortController | null;
  editingSceneId: string | null;
  budget: BudgetSummaryPayload | null;
  budgetMode: string;
  activitySummary: Record<string, unknown> | null;
}

export type DailyJournalStatus = "planned" | "generating" | "delivered" | "skipped" | "failed";

export interface DailyJournalEntry {
  personaId: string;
  dayDate: string;
  scheduledMinute: number;
  status: DailyJournalStatus | string;
  title?: string | null;
  storyText?: string | null;
  imageFile?: string | null;
  costUsd?: number | null;
  channelId?: string | null;
  reason?: string | null;
  deliveredAtMs?: number | null;
  updatedAtMs?: number | null;
}

export interface DailyJournalImageGenSummary {
  enabled: boolean;
  todayUsd: number;
  countToday: number;
  maxPerDay: number;
  dailyCapUsd: number;
  unitCostUsd: number;
  monthUsd?: number;
  monthlyCapUsd?: number;
  dailyRemainingUsd?: number;
  monthlyRemainingUsd?: number;
  dailyPercent?: number;
  monthPercent?: number;
  dailyCapped?: boolean;
  monthlyCapped?: boolean;
  countCapped?: boolean;
}

export interface DailyJournalPayload {
  ok: boolean;
  personaId: string;
  todayDate: string;
  todayJournal: DailyJournalEntry | null;
  journals: DailyJournalEntry[];
  imageGenSummary: DailyJournalImageGenSummary;
}

export interface TopologyUpdatePatch {
  connect?: [string, string];
  disconnect?: [string, string];
  positions?: Record<string, [number, number]>;
  resetLayout?: boolean;
}

export interface WorldRegionSummary {
  regionId: string;
  name: string;
  description: string;
  stylePromptPrefix?: string;
  weatherBias?: string;
  overworldX: number;
  overworldY: number;
  sortOrder: number;
  places?: KernelPlaceSummary[];
  slots?: WorldSlotItem[];
  discoverableSlots?: WorldSlotItem[];
  affinityScore?: number;
}

export interface WorldSlotItem {
  slotId: string;
  regionId: string;
  label: string;
  slotType: "preset" | "expansion" | "town_lot" | string;
  overworldX: number;
  overworldY: number;
  anchorPlaceId: string;
  presetPlaceId: string | null;
  occupiedPlaceId: string | null;
  occupiedByPersonaId: string | null;
  status: "locked" | "available" | "occupied" | string;
  teaser: string;
}

export interface PresetPlaceCatalogItem {
  placeId: string;
  slotId: string;
  regionId: string;
  scope: string;
  name: string;
  kind: string;
  description: string;
  teaser: string;
  unlockStoryHint: string;
  tags: string[];
  presetObjects?: Array<{
    objectId: string;
    name: string;
    description: string;
    stateText: string;
  }>;
  presetActions?: Array<{
    actionId: string;
    title: string;
    posture: string;
    animId?: string;
  }>;
  unlockRule: {
    matchActionIds?: string[];
    matchLocationIds?: string[];
    bilibiliKeywords?: string[];
    journalKeywords?: string[];
    targetCount: number;
  };
}

export interface ExplorationProgressItem {
  personaId: string;
  targetId: string;
  regionId: string;
  progressCount: number;
  targetCount: number;
  affinityScore: number;
  lastSignalSource: string;
  evidenceSummary: string;
  unlockedAt: number | null;
  updatedAt: number;
}

export interface OverworldResidentNeeds {
  hunger: number;
  fatigue: number;
  mood: number;
  updatedAt?: number;
}

export interface OverworldResidentBubble {
  text: string;
  createdAt: number;
}

export interface OverworldResidentItem {
  personaId: string;
  name: string;
  currentLocationId: string | null;
  regionId: string | null;
  posture: string | null;
  enabled: boolean;
  initialized: boolean;
  residencePlaceId: string | null;
  needs?: OverworldResidentNeeds | null;
  lastBubble?: OverworldResidentBubble | null;
}

export interface PublicSocialFeedItem {
  id: string;
  kind: string;
  placeId: string;
  placeName: string;
  actorId: string;
  actorName: string;
  targetId?: string;
  targetName?: string;
  summary: string;
  text?: string;
  status?: string;
  createdAt: number;
}

export interface WorldSceneActorInPlace {
  personaId: string;
  name: string;
  posture: string;
  currentLocationId: string;
  bubbleText?: string;
  bubbleAt?: number;
}

export type WorldEventKind =
  | "supply_shift"
  | "facility_pause"
  | "weather_gust"
  | "town_board_notice"
  | "lost_or_washed_ashore"
  | (string & {});

export interface WorldEventItem {
  eventId: string;
  eventKind: WorldEventKind;
  scope: "public" | "shared_town" | (string & {});
  placeId: string;
  targetRef: string | null;
  title: string;
  description: string;
  provenanceKind: string;
  provenanceRef: string;
  status: "active" | "expired" | "resolved" | "rejected" | (string & {});
  startsAt: number;
  expiresAt: number;
  createdAt: number;
  resolvedAt: number | null;
}

export interface OverworldPayload {
  ok?: boolean;
  personaId: string | null;
  baseImageUrl: string;
  worldWeather?: WorldWeatherProjection | null;
  publicSocialFeed?: PublicSocialFeedItem[];
  activeWorldEvents?: WorldEventItem[];
  needs?: KernelNeeds | null;
  socialContext?: KernelSocialContext | null;
  overworld: {
    regions: WorldRegionSummary[];
    places: KernelPlaceSummary[];
    slots: WorldSlotItem[];
    discoverableSlots: WorldSlotItem[];
    explorationProgress: ExplorationProgressItem[];
    regionAffinities: Record<string, number>;
    presetCatalog: PresetPlaceCatalogItem[];
  };
  residents: OverworldResidentItem[];
  killSwitches?: Record<string, boolean>;
}

export interface PlacesCatalogPayload {
  ok?: boolean;
  personaId: string | null;
  regions: WorldRegionSummary[];
  slots: WorldSlotItem[];
  presetCatalog: PresetPlaceCatalogItem[];
  explorationProgress: ExplorationProgressItem[];
  regionAffinities: Record<string, number>;
}

export interface KernelPlaceSummary {
  placeId: string;
  name: string;
  kind?: string;
  description?: string;
  isPrivate?: boolean;
  connections?: string[];
  regionId?: string;
  slotId?: string | null;
  scope?: string;
  ownerPersonaId?: string | null;
  discoveredBy?: string | null;
  sourceType?: string;
}

// Only the fields used by the read-only view. Never render item metadata,
// observation snapshots, evidence references or raw placement IDs.
export type ItemPlacementType =
  | "actor_held"
  | "actor_worn"
  | "place_surface"
  | "container_object"
  | "consumed";

export interface WorldItemProjection {
  revision: number;
  worldId: string;
  itemId: string;
  name: string;
  quantity: number;
  category?: string;
  lifecycle: "active" | "archived" | "consumed";
  placementType: ItemPlacementType;
  holderPersonaId: string | null;
  ownerPersonaId: string | null;
  placeId: string | null;
  containerId: string | null;
  legacyObjectId: string | null;
  placementRevision?: number;
  allowedUses?: string[];
  meta?: {
    powered?: unknown;
    umbrellaOpen?: unknown;
    brewedAtMs?: unknown;
    warmth?: unknown;
    windproof?: unknown;
    rainproof?: unknown;
  };
}

export interface WorldWeatherProjection {
  condition: "sunny" | "cloudy" | "rainy" | "windy" | (string & {});
  temperature?: "mild" | "cool" | "cold" | "warm" | (string & {});
  temperatureC?: number;
  summary: string;
  isRainy?: boolean;
  isChilly?: boolean;
}

export interface RecipeStatusProjection {
  recipeId: string;
  actionId: string;
  displayName: string;
  outputName: string;
  outputCategory: string;
  outputServings: number;
  placeId: string;
  available: boolean;
  craftable: boolean;
  atRequiredPlace: boolean;
  missingIngredients: string[];
  requiredIngredients: Array<{
    name: string;
    requiredQuantity: number;
    availableQuantity: number;
  }>;
}

export interface PlaceSourceStatus {
  sourceId: string;
  placeId: string;
  displayName: string;
  itemName: string;
  category: string;
  unit: string;
  servings: number;
  dailyQuota: number;
  remainingStock: number;
  opensHour: number;
  closesHour: number;
  isOpen: boolean;
  reasonCode: "OK" | "SOURCE_CLOSED" | "SOURCE_SOLD_OUT" | "SOURCE_DISABLED";
  dayDate: string;
  description: string;
}

export interface KernelGoal {
  goalId: string;
  title: string;
  status: string;
  progressCount: number;
  targetCount: number;
  targetPlaceId?: string;
  targetActionId?: string;
  targetItemId?: string;
  lastFeedback?: string;
}

export type ActorExperienceKind = "setback" | "thought" | "highlight";

export interface ActorExperienceRecord {
  experienceId: string;
  personaId: string;
  kind: ActorExperienceKind | (string & {});
  reasonCode?: string;
  placeId?: string;
  sourceEventId?: string;
  summary: string;
  subjectiveNote?: string;
  occurredAt: number;
  sharedInChat?: boolean;
  sharedProactively?: boolean;
}

export type AllowedTransitionKind =
  | "move"
  | "interact"
  | "activity"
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
  | "goal"
  | (string & {});

export interface AllowedTransition {
  actionId: string;
  kind: AllowedTransitionKind;
  label: string;
  goalId?: string;
  targetLocationId?: string;
  targetObjectId?: string;
  targetItemId?: string;
  targetContainerId?: string;
  sourceId?: string;
  remainingStock?: number;
  itemRevision?: number;
  placementRevision?: number;
  containerRevision?: number;
}

export interface KernelNeeds {
  hunger: number;
  fatigue: number;
  mood: number;
  updatedAt: number;
}

export interface KernelSocialContext {
  peersHere: Array<{
    personaId: string;
    posture: string;
    currentLocationId: string;
    updatedAt: number;
  }>;
  knownPeers: Array<{
    personaId: string;
    enabled: boolean;
    posture: "sleeping" | "awake" | (string & {});
    isHere: boolean;
    currentLocationId: string | null;
    currentLocationName: string | null;
  }>;
  pendingInvitations: Array<{
    invitationId: string;
    fromPersonaId: string;
    toPersonaId: string;
    activityKind: string;
    placeId: string;
    message: string;
    status: string;
    version: number;
    expiresAt: number;
  }>;
  recentPublicRoomEvents: Array<{
    eventId: string;
    placeId: string;
    actorId: string;
    targetId: string | null;
    kind: string;
    summary: string;
    text: string | null;
    createdAt: number;
  }>;
  bonds: Array<{
    personaId: string;
    peerId: string;
    warmth: number;
    familiarity: number;
    lastSummary: string | null;
  }>;
}

export interface KernelLifeStepToolCall {
  tool: string;
  target?: string;
  extra?: string;
  text?: string;
  thought?: string;
}

export interface KernelLifeStepRecord {
  stepIndex?: number;
  tool: string;
  target?: string;
  extra?: string;
  text?: string;
  thought?: string;
  accepted?: boolean;
  reasonCode?: string;
  feedback?: string;
  usedModel?: boolean;
}

export interface KernelLifeStepResponse {
  ok?: boolean;
  personaId?: string;
  cycleId?: string;
  thoughtText?: string;
  toolCalls?: KernelLifeStepToolCall[];
  steps?: KernelLifeStepRecord[];
  receipts?: Array<Record<string, unknown>>;
  recalledMemory?: string;
  recallQuery?: string;
  needs?: KernelNeeds;
  socialContext?: KernelSocialContext;
  snapshot?: KernelSnapshot | null;
  reasonCode?: string;
  error?: string;
}

export interface KernelProvisionWorldResponse {
  ok?: boolean;
  dryRun?: boolean;
  applied?: boolean;
  status?: string;
  personas?: Array<{
    personaId: string;
    residencePlaceId?: string;
    kitchenPlaceId?: string;
    [key: string]: unknown;
  }>;
  places?: KernelPlaceSummary[];
  error?: string;
}

export interface KernelSnapshot {
  needs?: KernelNeeds;
  socialContext?: KernelSocialContext;
  readingContext?: { lit: boolean; progressText?: string };
  heldItems?: WorldItemProjection[];
  wornItems?: WorldItemProjection[];
  placeItems?: WorldItemProjection[];
  placeSources?: PlaceSourceStatus[];
  worldWeather?: WorldWeatherProjection;
  activeWorldEvents?: WorldEventItem[];
  availableRecipes?: RecipeStatusProjection[];
  authorizedContainers?: Array<{
    worldId: string;
    containerId: string;
    placeId: string;
    containerKind: "place_surface" | "container_object";
    label: string;
    accessPolicy: "public" | "owner_only" | "shared_residence";
    ownerPersonaId: string | null;
    isOpen: boolean;
    revision: number;
  }>;
  itemObservations?: Array<{
    personaId: string;
    targetRef: string;
    observedRevision: number;
    status: "unknown" | "observed" | "stale";
  }>;
  places?: KernelPlaceSummary[];
  minimapLayout?: Record<string, [number, number]>;
  presence: {
    personaId: string;
    currentLocationId: string;
    posture: string;
    factToken: string;
    authorityEpoch: number;
    runtimeGeneration: number;
    enabled: boolean;
  };
  opportunity: {
    currentLocation: { placeId: string; name: string; description: string; isPrivate?: boolean };
    allowedTransitions: AllowedTransition[];
  };
  objects?: Array<{
    projectionOnly?: boolean;
    migratedItemId?: string | null;
    objectId: string;
    placeId: string;
    name: string;
    description: string;
    stateText: string;
    interactionCount: number;
    lastInteractedBy?: string;
    lastInteractedAt?: number;
  }>;
  goals: KernelGoal[];
  proposals: Array<{
    proposalId: string;
    personaId?: string;
    title: string;
    suggestedActionId: string;
    status: string;
    rescheduledNote?: string;
  }>;
  recentExperiences?: ActorExperienceRecord[];
  recentEvents: Array<{
    eventId: string;
    summary: string;
    factToken: string;
    locationId: string;
  }>;
  episodes: Array<{
    episodeId: string;
    dayDate: string;
    title: string;
    summary: string;
    surfaces: string[];
  }>;
  guardSummary: {
    totalRecords: number;
    completed: number;
    deliveryUnknown: number;
    leased: number;
    needsAttentionActivities: number;
  };
  regions?: WorldRegionSummary[];
  slots?: WorldSlotItem[];
  discoverableSlots?: WorldSlotItem[];
  explorationProgress?: ExplorationProgressItem[];
  regionAffinities?: Record<string, number>;
}
