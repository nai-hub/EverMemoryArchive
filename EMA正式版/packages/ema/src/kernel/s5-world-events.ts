import crypto from "node:crypto";
import type {
  PlaceSourceStatus,
  WeatherCondition,
  WeatherTemperature,
  WorldWeatherOverride,
  WorldWeatherProjection,
} from "./s5-abundance.js";
import type { WorldPlace, WorldPlaceScope } from "./world-kernel.js";

export const WORLD_EVENT_KINDS = [
  "supply_shift",
  "facility_pause",
  "weather_gust",
  "town_board_notice",
  "lost_or_washed_ashore",
] as const;

export type WorldEventKind = (typeof WORLD_EVENT_KINDS)[number];
export type WorldEventProposalKind = WorldEventKind | "none";

export const WORLD_EVENT_SCOPES = ["public", "shared_town"] as const;
export type WorldEventScope = (typeof WORLD_EVENT_SCOPES)[number];

export const WORLD_EVENT_PROVENANCE_KINDS = [
  "weather_shift",
  "supply_delay",
  "facility_maintenance",
  "town_notice",
  "public_drift",
] as const;

export type WorldEventProvenanceKind = (typeof WORLD_EVENT_PROVENANCE_KINDS)[number];

export const WORLD_EVENT_STATUSES = ["active", "expired", "resolved", "rejected"] as const;
export type WorldEventStatus = (typeof WORLD_EVENT_STATUSES)[number];

export const WEATHER_GUST_CONDITIONS = ["rainy", "chilly", "breezy"] as const;
export type WeatherGustCondition = (typeof WEATHER_GUST_CONDITIONS)[number];

export const DRIFT_ALLOWED_PLACE_IDS = new Set([
  "lighthouse-square",
  "seaside-cafe",
  "town-park",
]);

export const MAX_WORLD_EVENT_DURATION_MS = 6 * 3600_000;
export const DAILY_WORLD_EVENT_CAP = 2;
export const WORLD_EVENT_GLOBAL_COOLDOWN_MS = 4 * 3600_000;
export const WORLD_EVENT_PLACE_COOLDOWN_MS = 12 * 3600_000;
export const WORLD_EVENT_DRIFT_COOLDOWN_MS = 48 * 3600_000;
export const WORLD_CHANCE_ACTIVE_START_HOUR = 8;
export const WORLD_CHANCE_ACTIVE_END_HOUR = 22;
export const WORLD_CHANCE_QUIET_SKIP_RATE = 0.45;

export interface WorldEventRecord {
  eventId: string;
  naturalKey: string;
  worldId: string;
  eventKind: WorldEventKind;
  scope: WorldEventScope;
  placeId: string;
  targetRef: string | null;
  title: string;
  description: string;
  provenanceKind: WorldEventProvenanceKind;
  provenanceRef: string;
  payload: Record<string, unknown>;
  status: WorldEventStatus;
  startsAt: number;
  expiresAt: number;
  createdAt: number;
  resolvedAt: number | null;
}

export interface ProposeWorldEventInput {
  naturalKey?: string;
  worldId?: string;
  eventKind: WorldEventProposalKind;
  scope?: WorldEventScope | string;
  placeId?: string;
  targetRef?: string | null;
  title?: string;
  description?: string;
  provenanceKind?: WorldEventProvenanceKind | string;
  provenanceRef?: string;
  payload?: Record<string, unknown>;
  delayHours?: number;
  weatherCondition?: WeatherGustCondition | string;
  weatherTemperature?: WeatherTemperature | string;
  weatherSummary?: string;
  itemName?: string;
  startsAt?: number;
  expiresAt?: number;
  nowMs?: number;
  bypassCooldown?: boolean;
}

export interface ProposeWorldEventResult {
  accepted: boolean;
  replayed?: boolean;
  skippedNone?: boolean;
  reasonCode: string;
  event?: WorldEventRecord;
}

export interface ExpireWorldEventsResult {
  expiredCount: number;
  resolvedCount: number;
  eventIds: string[];
}

export interface ListWorldEventsOptions {
  worldId?: string;
  status?: WorldEventStatus;
  placeId?: string;
  eventKind?: WorldEventKind;
  activeAtMs?: number;
  limit?: number;
}

export interface WorldChanceSourceCandidate {
  sourceId: string;
  placeId: string;
  displayName: string;
  itemName: string;
  category: string;
  opensHour: number;
  closesHour: number;
  dailyQuota: number;
  remainingStock: number;
  isOpen: boolean;
}

export interface WorldChanceObjectCandidate {
  objectId: string;
  placeId: string;
  name: string;
  description: string;
  stateText: string;
}

export interface WorldChancePlaceCandidate {
  placeId: string;
  name: string;
  kind: string;
  description: string;
  regionId: string;
  scope: WorldPlaceScope;
  isOutdoor: boolean;
  isDriftAllowed: boolean;
}

export interface WorldChanceCandidates {
  sources: WorldChanceSourceCandidate[];
  objects: WorldChanceObjectCandidate[];
  places: WorldChancePlaceCandidate[];
  worldWeather: WorldWeatherProjection;
  weatherGustEligible: boolean;
  weatherGustPlaceIds: string[];
  driftEligible: boolean;
  driftPlaceIds: string[];
}

export interface WorldAgentPublicContext {
  nowMs: number;
  dayDate: string;
  localTimeText: string;
  worldWeather: WorldWeatherProjection;
  awakeResidentCount: number;
  publicPlaces: Array<{
    placeId: string;
    name: string;
    kind: string;
    description: string;
    regionId: string;
    scope: WorldPlaceScope;
  }>;
  publicSources: PlaceSourceStatus[];
  publicFacilities: WorldChanceObjectCandidate[];
  recentPublicSocialEvents: Array<{
    eventId: string;
    placeId: string;
    kind: string;
    summary: string;
    createdAt: number;
  }>;
  recentWorldEvents: Array<{
    eventId: string;
    eventKind: WorldEventKind;
    scope: WorldEventScope;
    placeId: string;
    targetRef: string | null;
    title: string;
    description: string;
    status: WorldEventStatus;
    startsAt: number;
    expiresAt: number;
  }>;
  candidates: WorldChanceCandidates;
}

export interface EvaluateWorldChanceOptions {
  worldId?: string;
  ignoreActiveHours?: boolean;
  forceRollEligible?: boolean;
}

export interface EvaluateWorldChanceResult {
  eligible: boolean;
  reason?: string;
  slotKey?: string;
  dayDate?: string;
  candidates?: WorldChanceCandidates;
  publicContext?: WorldAgentPublicContext;
}

export function isValidWorldEventKind(value: unknown): value is WorldEventKind {
  return typeof value === "string" && (WORLD_EVENT_KINDS as readonly string[]).includes(value);
}

export function isValidWorldEventScope(value: unknown): value is WorldEventScope {
  return typeof value === "string" && (WORLD_EVENT_SCOPES as readonly string[]).includes(value);
}

export function isValidWeatherGustCondition(value: unknown): value is WeatherGustCondition {
  return (
    typeof value === "string" && (WEATHER_GUST_CONDITIONS as readonly string[]).includes(value)
  );
}

export function expectedProvenanceKindForEventKind(
  eventKind: WorldEventKind,
): WorldEventProvenanceKind {
  switch (eventKind) {
    case "supply_shift":
      return "supply_delay";
    case "facility_pause":
      return "facility_maintenance";
    case "weather_gust":
      return "weather_shift";
    case "town_board_notice":
      return "town_notice";
    case "lost_or_washed_ashore":
      return "public_drift";
  }
}

export function isPublicWorldEventPlace(
  place: Pick<WorldPlace, "placeId" | "isPrivate" | "scope" | "ownerPersonaId"> | null | undefined,
): place is Pick<WorldPlace, "placeId" | "isPrivate" | "scope" | "ownerPersonaId"> {
  if (!place) return false;
  if (place.isPrivate) return false;
  if (place.placeId === "private-storage") return false;
  if (place.scope === "residence") return false;
  if (place.ownerPersonaId) return false;
  if (place.placeId.startsWith("residence-")) return false;
  return true;
}

export function isDriftAllowedPlace(placeId: string): boolean {
  return DRIFT_ALLOWED_PLACE_IDS.has(placeId);
}

export function hasCleanText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !/[\x00-\x1f]/.test(value)
  );
}

const VALID_OVERRIDE_TEMPS = new Set<WeatherTemperature>(["mild", "cool", "cold", "warm"]);

export function mapWeatherGustToOverride(params: {
  condition: WeatherGustCondition;
  temperature?: string;
  summary?: string;
  fallbackSummary: string;
}): WorldWeatherOverride {
  let mappedCondition: WeatherCondition;
  let defaultTemp: WeatherTemperature;

  if (params.condition === "rainy") {
    mappedCondition = "rainy";
    defaultTemp = "cool";
  } else if (params.condition === "chilly") {
    mappedCondition = "cloudy";
    defaultTemp = "cool";
  } else {
    mappedCondition = "windy";
    defaultTemp = "mild";
  }

  let mappedTemp: WeatherTemperature = defaultTemp;
  if (
    typeof params.temperature === "string" &&
    VALID_OVERRIDE_TEMPS.has(params.temperature as WeatherTemperature)
  ) {
    mappedTemp = params.temperature as WeatherTemperature;
    if (params.condition === "chilly" && mappedTemp !== "cool" && mappedTemp !== "cold") {
      mappedTemp = "cool";
    }
  }

  const summary = hasCleanText(params.summary)
    ? params.summary.trim()
    : params.fallbackSummary;

  return {
    condition: mappedCondition,
    temperature: mappedTemp,
    summary,
  };
}

function stableCanonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(stableCanonicalize);
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (obj[key] !== undefined) {
      sorted[key] = stableCanonicalize(obj[key]);
    }
  }
  return sorted;
}

export function computeWorldEventRequestDigest(input: ProposeWorldEventInput): string {
  const canonical = stableCanonicalize({
    worldId: input.worldId ?? "default_world",
    eventKind: input.eventKind,
    scope: input.scope ?? "public",
    placeId: input.placeId ?? null,
    targetRef: input.targetRef ?? null,
    title: input.title?.trim() ?? null,
    description: input.description?.trim() ?? null,
    provenanceKind: input.provenanceKind ?? null,
    provenanceRef: input.provenanceRef?.trim() ?? null,
    delayHours: input.delayHours ?? null,
    weatherCondition: input.weatherCondition ?? null,
    weatherTemperature: input.weatherTemperature ?? null,
    weatherSummary: input.weatherSummary ?? null,
    itemName: input.itemName ?? null,
    startsAt: input.startsAt ?? null,
    expiresAt: input.expiresAt ?? null,
    payload: input.payload ?? null,
  });
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function computeChanceWindowRoll(dayDate: string, hour: number): {
  slotKey: string;
  roll: number;
} {
  const slotBucket = Math.floor(hour / 4);
  const slotKey = `${dayDate}:slot-${slotBucket}`;
  const hash = crypto.createHash("sha256").update(`ema-world-chance:${dayDate}:${slotBucket}`).digest();
  const roll = (hash.readUInt32BE(0) % 100) / 100;
  return { slotKey, roll };
}

export function mapWorldEventRow(row: Record<string, unknown>): WorldEventRecord {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row.payload_json || "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = { ...(parsed as Record<string, unknown>) };
      delete payload._requestDigest;
    }
  } catch {
    payload = {};
  }
  return {
    eventId: String(row.event_id),
    naturalKey: String(row.natural_key),
    worldId: String(row.world_id || "default_world"),
    eventKind: String(row.event_kind) as WorldEventKind,
    scope: String(row.scope) as WorldEventScope,
    placeId: String(row.place_id),
    targetRef: row.target_ref !== null && row.target_ref !== undefined ? String(row.target_ref) : null,
    title: String(row.title),
    description: String(row.description),
    provenanceKind: String(row.provenance_kind) as WorldEventProvenanceKind,
    provenanceRef: String(row.provenance_ref),
    payload,
    status: String(row.status) as WorldEventStatus,
    startsAt: Number(row.starts_at),
    expiresAt: Number(row.expires_at),
    createdAt: Number(row.created_at),
    resolvedAt:
      row.resolved_at !== null && row.resolved_at !== undefined ? Number(row.resolved_at) : null,
  };
}
