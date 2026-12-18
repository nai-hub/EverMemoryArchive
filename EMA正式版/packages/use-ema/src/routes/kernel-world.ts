import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_QUIET_POLICY,
  EmaBetaWorldKernelStore,
  KILL_SWITCH_KEYS,
  PRESET_UNLOCKABLE_PLACES,
  PROACTIVE_CATEGORIES,
  evaluateWorldWeather,
  getLocalTimeParts,
  inspectLegacyEjsonSnapshot,
  isMinuteInQuietHours,
  loadEmaGlobalConfig,
  validateBudgetPolicyConfig,
  validateQuietPolicyConfig,
  type EmaGlobalConfig,
  type GoalStatus,
  type KillSwitchKey,
  type ProactiveCategory,
  type SharedWorldHub,
  type WorldRegionId,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getAgentStateDir,
  toErrorMessage,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
  type WorkbenchRequest,
  type WorkbenchResponse,
} from "../shared.js";
import {
  ACTOR_DISABLED_BANNER,
  extractPersonaRegionHintKeywords,
  getPersona,
  listPersonas,
  resolveTargetPersonaId,
  stripActorDisabledBanner,
  createPersona,
  updatePersonaProfile,
} from "../services/persona-store.js";
import { getPersonaChatState, writeChatSessionAtomic } from "../services/chat-session.js";
import {
  executeScheduledDailyStepOrLifeStep,
  generateDailyWorldPlan,
  getLifeRhythmRescheduler,
  hasExplicitSleepOverride,
  readPersonaLifeRhythmConfig,
  resolveEffectivePersonaSleepPolicy,
  resolveOrPlanDailyJournalTime,
  runAutonomousWorldCycle,
  runToolAutonomousLifeCycle,
  runUnifiedEventDrivenLifeTick,
  savePersonaLifeRhythmConfig,
  syncActorSleepScheduleTransition,
  triggerDailyJournalShare,
  triggerProactiveWorldShare,
  type AutonomousToolCallInput,
  type AutonomousWorldChoiceInput,
} from "../services/autonomous-life.js";
import { getActiveActivityScheduler } from "../services/world-dispatch.js";
import { getOrCreateBudgetLedgerForPersona } from "../services/budget-ledger.js";
import { runWorldChanceCycle } from "../services/world-chance.js";
import {
  runBilibiliSensingTurn,
  type BilibiliSenseMode,
  type BilibiliSensingFixtureItem,
} from "../services/bilibili-sensing.js";
import {
  closeSystemImageBudgetLedgers,
  generateAndRegisterWorldAsset,
  generateOverworldBaseAsset,
  loadCustomWorldManifest,
  registerCustomPlaceInManifest,
  resolveCustomAssetsRoot,
  slugifyAssetId,
} from "../services/world-asset-gen.js";
const kernelStores = new Map<string, EmaBetaWorldKernelStore>();

const WORLD_SCENE_MAP_ID_RE = /^[a-z0-9-]+$/;
const WORLD_SCENE_FURNITURE_ID_RE = /^[a-zA-Z0-9_-]+$/;

const WORLD_SCENE_TEMPLATE_FALLBACKS: Record<
  string,
  {
    templateMapId: string;
    defaultName: string;
    icon: string;
    thumb: string;
    regionId: string;
    isOutdoor?: boolean;
  }
> = {
  "corner-market": {
    templateMapId: "midnight-bakery",
    defaultName: "街角小市集",
    icon: "🧺",
    thumb: "thumb-midnight-bakery.png",
    regionId: "town",
  },
  "town-park": {
    templateMapId: "garden",
    defaultName: "街角公园",
    icon: "🌳",
    thumb: "thumb-garden.png",
    regionId: "town",
    isOutdoor: true,
  },
  "seaside-cafe": {
    templateMapId: "cat-cafe",
    defaultName: "海边咖啡馆",
    icon: "☕",
    thumb: "thumb-cat-cafe.png",
    regionId: "coast",
  },
};

export function resolveWorldAssetsRoot(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    const pkgPath = path.join(dir, "package.json");
    const assetsDir = path.join(dir, "world-assets");
    if (fs.existsSync(pkgPath) && fs.existsSync(assetsDir)) {
      try {
        if (fs.statSync(assetsDir).isDirectory()) {
          return assetsDir;
        }
      } catch {
        // continue walking
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
function readJsonFile<T = unknown>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

export function syncActorDisabledMarkers(
  safePid: string,
  enabled: boolean,
  globalCfg: EmaGlobalConfig,
): void {
  const agentStateDir = getAgentStateDir(safePid, globalCfg);
  const disabledLockPath = path.join(agentStateDir, ".ema_disabled");
  const agentsMdPath = path.join(agentStateDir, "AGENTS.md");

  if (!enabled) {
    fs.mkdirSync(agentStateDir, { recursive: true });
    fs.writeFileSync(
      disabledLockPath,
      JSON.stringify(
        {
          personaId: safePid,
          disabled: true,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      "utf8",
    );
    const existing = fs.existsSync(agentsMdPath) ? fs.readFileSync(agentsMdPath, "utf8") : "";
    const cleaned = stripActorDisabledBanner(existing);
    const nextAgentsMd = cleaned
      ? `${ACTOR_DISABLED_BANNER}\n\n${cleaned}`
      : `${ACTOR_DISABLED_BANNER}\n`;
    fs.writeFileSync(agentsMdPath, nextAgentsMd, "utf8");
  } else {
    if (fs.existsSync(disabledLockPath)) {
      fs.rmSync(disabledLockPath, { force: true });
    }
    if (fs.existsSync(agentsMdPath)) {
      const existing = fs.readFileSync(agentsMdPath, "utf8");
      const cleaned = stripActorDisabledBanner(existing);
      if (cleaned !== existing) {
        fs.writeFileSync(agentsMdPath, cleaned, "utf8");
      }
    }
  }
}

export function getOrCreateKernelStore(globalCfg: EmaGlobalConfig): EmaBetaWorldKernelStore {
  const dbPath = path.resolve(path.join(globalCfg.world.dataDir, "world-kernel.sqlite"));
  const existing = kernelStores.get(dbPath);
  if (existing) return existing;
  const created = new EmaBetaWorldKernelStore(dbPath);
  kernelStores.set(dbPath, created);
  return created;
}

export function closeAllKernelStores(): void {
  closeSystemImageBudgetLedgers();
  for (const store of kernelStores.values()) {
    try {
      store.close();
    } catch {
      // ignore close failures on shutdown
    }
  }
  kernelStores.clear();
}

export interface KernelWorldRouteContext {
  req: WorkbenchRequest;
  routePath: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  host?: WorkbenchHost;
  runtime?: UseEmaRuntimeOptions;
  worldHub?: SharedWorldHub;
}


interface RawPresenceRow {
  persona_id: string;
  current_location_id: string;
  posture: string;
  enabled: number;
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

const PUBLIC_BUBBLE_WINDOW_MS = 30 * 60_000;

function getKernelDb(store: EmaBetaWorldKernelStore): DatabaseSync | undefined {
  return (store as unknown as { db?: DatabaseSync }).db;
}

function isPublicSocialPlaceForView(
  place:
    | {
        isPrivate: boolean;
        scope?: string | null;
        placeId: string;
        ownerPersonaId?: string | null;
      }
    | null
    | undefined,
): boolean {
  if (!place) return false;
  if (place.isPrivate) return false;
  if (place.scope === "residence") return false;
  if (place.placeId === "private-storage" || place.placeId.startsWith("residence-")) return false;
  if (place.ownerPersonaId) return false;
  return true;
}

function readRecentPublicSpeakBubble(
  db: DatabaseSync | undefined,
  placeId: string,
  actorId: string,
  nowMs: number,
): { text: string; createdAt: number } | null {
  if (!db) return null;
  try {
    const cutoff = nowMs - PUBLIC_BUBBLE_WINDOW_MS;
    const row = db
      .prepare(
        `SELECT text, created_at
         FROM world_social_events
         WHERE world_id = 'default_world'
           AND place_id = ?
           AND actor_id = ?
           AND kind = 'speak'
           AND created_at >= ?
           AND text IS NOT NULL
           AND text != ''
         ORDER BY created_at DESC, rowid DESC
         LIMIT 1`,
      )
      .get(placeId, actorId, cutoff) as { text?: unknown; created_at?: unknown } | undefined;
    if (!row || typeof row.text !== "string" || !row.text) return null;
    return {
      text: row.text,
      createdAt: Number(row.created_at),
    };
  } catch {
    return null;
  }
}

function readPublicSocialFeed(
  db: DatabaseSync | undefined,
  personaNameById: Map<string, string>,
  nowMs: number,
  limit = 20,
): PublicSocialFeedItem[] {
  if (!db) return [];
  const items: PublicSocialFeedItem[] = [];
  try {
    const eventRows = db
      .prepare(
        `SELECT
           e.event_id,
           e.kind,
           e.place_id,
           e.actor_id,
           e.target_id,
           e.summary,
           e.text,
           e.created_at,
           wp.name AS place_name
         FROM world_social_events e
         INNER JOIN world_places wp ON wp.place_id = e.place_id
         WHERE e.world_id = 'default_world'
           AND wp.is_private = 0
           AND wp.scope != 'residence'
           AND wp.place_id != 'private-storage'
           AND wp.place_id NOT LIKE 'residence-%'
           AND wp.owner_persona_id IS NULL
         ORDER BY e.created_at DESC, e.rowid DESC
         LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;

    for (const r of eventRows) {
      const actorId = String(r.actor_id);
      const targetId = r.target_id ? String(r.target_id) : undefined;
      const text = typeof r.text === "string" && r.text.length > 0 ? r.text : undefined;
      items.push({
        id: String(r.event_id),
        kind: String(r.kind),
        placeId: String(r.place_id),
        placeName: String(r.place_name),
        actorId,
        actorName: personaNameById.get(actorId) ?? actorId,
        ...(targetId ? { targetId, targetName: personaNameById.get(targetId) ?? targetId } : {}),
        summary: String(r.summary),
        ...(text !== undefined ? { text } : {}),
        createdAt: Number(r.created_at),
      });
    }
  } catch {
    // ignore read-only fallback
  }

  try {
    const invRows = db
      .prepare(
        `SELECT
           i.invitation_id,
           i.from_persona_id,
           i.to_persona_id,
           i.activity_kind,
           i.place_id,
           i.message,
           i.status,
           i.expires_at,
           i.created_at,
           wp.name AS place_name
         FROM world_social_invitations i
         INNER JOIN world_places wp ON wp.place_id = i.place_id
         WHERE i.world_id = 'default_world'
           AND wp.is_private = 0
           AND wp.scope != 'residence'
           AND wp.place_id != 'private-storage'
           AND wp.place_id NOT LIKE 'residence-%'
           AND wp.owner_persona_id IS NULL
         ORDER BY i.created_at DESC, i.rowid DESC
         LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;

    for (const r of invRows) {
      const actorId = String(r.from_persona_id);
      const targetId = String(r.to_persona_id);
      const actorName = personaNameById.get(actorId) ?? actorId;
      const targetName = personaNameById.get(targetId) ?? targetId;
      const placeId = String(r.place_id);
      const placeName = String(r.place_name);
      const rawStatus = String(r.status);
      const effectiveStatus =
        rawStatus === "pending" && nowMs >= Number(r.expires_at) ? "expired" : rawStatus;
      const activityKind = String(r.activity_kind || "相聚");
      const text = typeof r.message === "string" && r.message.length > 0 ? r.message : undefined;
      items.push({
        id: String(r.invitation_id),
        kind: "invitation",
        placeId,
        placeName,
        actorId,
        actorName,
        targetId,
        targetName,
        summary: `${actorName} 邀请 ${targetName} 去「${placeName}」${activityKind}`,
        ...(text !== undefined ? { text } : {}),
        status: effectiveStatus,
        createdAt: Number(r.created_at),
      });
    }
  } catch {
    // ignore read-only fallback
  }

  items.sort((a, b) => {
    if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
    return b.id.localeCompare(a.id);
  });
  return items.slice(0, limit);
}

function readAllPresenceRowsReadOnly(store: EmaBetaWorldKernelStore): Map<string, RawPresenceRow> {
  const result = new Map<string, RawPresenceRow>();
  const db = (store as unknown as {
    db?: { prepare: (sql: string) => { all: (...args: unknown[]) => unknown[] } };
  }).db;
  if (!db) return result;
  try {
    const rows = db
      .prepare("SELECT persona_id, current_location_id, posture, enabled FROM actor_presence")
      .all() as RawPresenceRow[];
    for (const r of rows) {
      if (r && typeof r.persona_id === "string") {
        result.set(r.persona_id, r);
      }
    }
  } catch {
    // ignore read-only fallback
  }
  return result;
}

function markExpansionProposalAccepted(
  store: EmaBetaWorldKernelStore,
  personaId: string,
  proposalId: string,
): boolean {
  const db = (store as unknown as {
    db?: { prepare: (sql: string) => { run: (...args: unknown[]) => unknown } };
  }).db;
  if (!db) return false;
  db.prepare("UPDATE s3_proposals SET status = 'accepted', updated_at = ? WHERE persona_id = ? AND proposal_id = ?").run(
    Date.now(),
    personaId,
    proposalId,
  );
  return true;
}

function checkWorldEvolutionGate(opts: {
  store: EmaBetaWorldKernelStore;
  globalCfg: EmaGlobalConfig;
  safePid?: string;
  checkDisabled?: boolean;
  checkSleeping?: boolean;
  killSwitches?: KillSwitchKey[];
}): WorkbenchResponse | null {
  const {
    store,
    globalCfg,
    safePid,
    checkDisabled = true,
    checkSleeping = true,
    killSwitches = [],
  } = opts;
  const preSnap = safePid ? store.getSnapshot(safePid) : undefined;
  if (safePid && preSnap) {
    if (checkDisabled) {
      const disabledMarker = fs.existsSync(
        path.join(getAgentStateDir(safePid, globalCfg), ".ema_disabled"),
      );
      if (!preSnap.presence.enabled || disabledMarker) {
        return {
          status: 409,
          body: {
            ok: false,
            error: "ACTOR_DISABLED_FAIL_CLOSED",
            reasonCode: "ACTOR_DISABLED_FAIL_CLOSED",
            snapshot: preSnap,
          },
        };
      }
    }
    if (checkSleeping && preSnap.presence.posture === "sleeping") {
      return {
        status: 409,
        body: {
          ok: false,
          error: "ACTOR_SLEEPING_LOCKED",
          reasonCode: "ACTOR_SLEEPING_LOCKED",
          snapshot: preSnap,
        },
      };
    }
  }
  for (const ks of killSwitches) {
    if (store.isKillSwitchDisabled(ks)) {
      const code = `KILL_SWITCH_ACTIVE:${ks}`;
      return {
        status: 409,
        body: {
          ok: false,
          error: code,
          reasonCode: code,
          ...(preSnap ? { snapshot: preSnap } : {}),
        },
      };
    }
  }
  return null;
}

function extractStringLeaves(value: unknown, out: string[], depth = 0): void {
  if (depth > 4 || out.length >= 80 || value == null) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) out.push(trimmed.slice(0, 300));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      extractStringLeaves(item, out, depth + 1);
      if (out.length >= 80) break;
    }
    return;
  }
  if (typeof value === "object") {
    for (const val of Object.values(value as Record<string, unknown>)) {
      extractStringLeaves(val, out, depth + 1);
      if (out.length >= 80) break;
    }
  }
}

function collectPersonaAffinityKeywords(
  persona: ReturnType<typeof getPersona>,
  extraKeywords?: unknown,
): string[] {
  const keywords: string[] = [];
  if (Array.isArray(extraKeywords)) {
    for (const item of extraKeywords) {
      if (typeof item === "string" && item.trim()) {
        keywords.push(item.trim());
      }
    }
  }
  if (!persona) return keywords;
  if (persona.profile.summary) keywords.push(persona.profile.summary);
  if (persona.profile.archetype) keywords.push(persona.profile.archetype);
  if (persona.profile.tone) keywords.push(persona.profile.tone);
  extractStringLeaves(persona.profile.traits, keywords);
  extractStringLeaves(persona.parsed?.persona, keywords);
  if (persona.personaToml) {
    keywords.push(persona.personaToml.slice(0, 2000));
  }
  const ckptPath = path.join(persona.path, "trained-checkpoint.json");
  if (fs.existsSync(ckptPath)) {
    try {
      const ckpt = JSON.parse(fs.readFileSync(ckptPath, "utf8")) as Record<string, unknown>;
      extractStringLeaves(ckpt.personality ?? ckpt.trainedPersonality, keywords);
      extractStringLeaves(ckpt.interests ?? ckpt.hobbies ?? ckpt.tags, keywords);
      if (typeof ckpt.overallSummary === "string") keywords.push(ckpt.overallSummary);
      if (Array.isArray(ckpt.retainedMemoryIndex)) {
        extractStringLeaves(ckpt.retainedMemoryIndex.slice(0, 12), keywords);
      }
    } catch {
      // ignore malformed checkpoint
    }
  }
  return keywords;
}

export async function handleKernelWorldRoute(
  ctx: KernelWorldRouteContext,
): Promise<WorkbenchResponse | null> {
  const { req, routePath, personasDir, globalCfg, host, runtime, worldHub } = ctx;
  if (!routePath.startsWith("/kernel")) return null;

  const store = getOrCreateKernelStore(globalCfg);

  if (req.method === "GET" && routePath === "/kernel/snapshot") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) {
      return {
        status: 200,
        body: {
          ok: true,
          personaId: null,
          places: store.listPlaces(),
          snapshot: null,
          revision: store.getRevision(),
          killSwitches: store.getKillSwitches(),
        },
      };
    }
    const safePid = assertSafeId(personaId, "personaId");
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        snapshot: store.getSnapshot(safePid),
        revision: store.getRevision(),
        killSwitches: store.getKillSwitches(),
        proactivePreferences: store.getProactivePreferences(safePid),
      },
    };
  }


  if (req.method === "GET" && routePath === "/kernel/world-events") {
    const nowMs = Date.now();
    store.expireDueWorldEvents(nowMs);
    const activeEvents = store.listWorldEvents({
      status: "active",
      activeAtMs: nowMs,
      limit: 50,
    });
    const recentEvents = store.listWorldEvents({ limit: 50 });
    return {
      status: 200,
      body: {
        ok: true,
        killSwitchDisabled: store.isKillSwitchDisabled("world_chance_events"),
        activeEvents,
        recentEvents,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/world-chance/tick") {
    const body = (req.body || {}) as {
      dryRun?: boolean;
      forceRollEligible?: boolean;
      ignoreActiveHours?: boolean;
      nowMs?: number;
      naturalKey?: string;
    };
    const dryRun = body.dryRun !== undefined ? Boolean(body.dryRun) : true;
    const nowMs =
      typeof body.nowMs === "number" && Number.isFinite(body.nowMs) ? body.nowMs : Date.now();
    const result = await runWorldChanceCycle({
      globalCfg,
      personasDir,
      runtime,
      host,
      nowMs,
      dryRun,
      forceRollEligible: body.forceRollEligible === true,
      ignoreActiveHours: body.ignoreActiveHours === true,
      ...(typeof body.naturalKey === "string" && body.naturalKey.trim()
        ? { naturalKey: body.naturalKey.trim() }
        : {}),
    });
    return {
      status: result.ok ? 200 : 400,
      body: result,
    };
  }

  if (req.method === "GET" && routePath === "/kernel/overworld") {
    const rawPid =
      typeof req.query?.id === "string" && req.query.id.trim()
        ? req.query.id
        : typeof req.query?.personaId === "string" && req.query.personaId.trim()
          ? req.query.personaId
          : undefined;
    const resolvedPid = resolveTargetPersonaId(rawPid, personasDir);
    const safePid = resolvedPid ? assertSafeId(resolvedPid, "personaId") : null;
    const nowMs = Date.now();
    const db = getKernelDb(store);
    const presenceRows = readAllPresenceRowsReadOnly(store);
    const allPlaces = store.listPlaces();
    const placeById = new Map(allPlaces.map((pl) => [pl.placeId, pl]));
    const personaList = listPersonas(personasDir);
    const personaNameById = new Map<string, string>(
      personaList.map((p) => [p.id, p.fullName || p.name || p.id]),
    );

    const residents = personaList.map((p) => {
      const row = presenceRows.get(p.id);
      const disabledMarker = fs.existsSync(path.join(getAgentStateDir(p.id, globalCfg), ".ema_disabled"));
      const ownedResidence = allPlaces.find(
        (pl) => pl.scope === "residence" && pl.ownerPersonaId === p.id,
      );
      const residencePlaceId =
        ownedResidence?.placeId ?? (p.id === "atori" ? "home-living-room" : null);
      const currentLocationId = row
        ? String(row.current_location_id)
        : residencePlaceId;
      const curPlace = currentLocationId ? placeById.get(currentLocationId) : undefined;
      const isMaskedPrivate =
        currentLocationId === "private-storage" || Boolean(curPlace?.isPrivate);
      const visibleLocationId = isMaskedPrivate ? null : (currentLocationId ?? null);
      const enabled = row ? Boolean(row.enabled) && !disabledMarker : !disabledMarker;
      const lastBubble =
        enabled && curPlace && isPublicSocialPlaceForView(curPlace)
          ? readRecentPublicSpeakBubble(db, curPlace.placeId, p.id, nowMs)
          : null;
      return {
        personaId: p.id,
        name: p.fullName || p.name || p.id,
        currentLocationId: visibleLocationId,
        regionId: isMaskedPrivate ? null : (curPlace?.regionId ?? (ownedResidence?.regionId ?? null)),
        posture: row ? String(row.posture) : null,
        enabled,
        initialized: Boolean(row),
        residencePlaceId,
        needs: store.getActorNeeds(p.id, nowMs),
        lastBubble,
      };
    });

    store.expireDueWorldEvents(nowMs);
    const worldWeather = evaluateWorldWeather(nowMs, { db });
    const publicSocialFeed = readPublicSocialFeed(db, personaNameById, nowMs, 20);
    const activeWorldEvents = store
      .listWorldEvents({ status: "active", activeAtMs: nowMs, limit: 50 })
      .filter((evt) => evt.scope === "public" || evt.scope === "shared_town");

    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        baseImageUrl: "/api/plugins/@local/ema-formal/assets/overworld/overworld-base.png",
        overworld: store.getOverworldSummary(safePid ?? undefined),
        residents,
        worldWeather,
        publicSocialFeed,
        activeWorldEvents,
        killSwitches: store.getKillSwitches(),
        ...(safePid
          ? {
              needs: store.getActorNeeds(safePid, nowMs),
              socialContext: store.getSocialSnapshot(safePid, nowMs),
            }
          : {
              needs: null,
              socialContext: null,
            }),
      },
    };
  }

  if (req.method === "GET" && routePath === "/kernel/places/catalog") {
    const rawPid =
      typeof req.query?.id === "string" && req.query.id.trim()
        ? req.query.id
        : typeof req.query?.personaId === "string" && req.query.personaId.trim()
          ? req.query.personaId
          : undefined;
    const resolvedPid = resolveTargetPersonaId(rawPid, personasDir);
    const safePid = resolvedPid ? assertSafeId(resolvedPid, "personaId") : null;
    const overworld = store.getOverworldSummary(safePid ?? undefined);
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        regions: overworld.regions,
        slots: overworld.slots,
        presetCatalog: overworld.presetCatalog,
        explorationProgress: overworld.explorationProgress,
        regionAffinities: overworld.regionAffinities,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/places/expand") {
    const body = (req.body || {}) as {
      personaId?: string;
      id?: string;
      slotId?: string;
      mode?: "preset" | "custom";
      placeId?: string;
      name?: string;
      kind?: string;
      description?: string;
      autoGenerateAsset?: boolean;
      idempotencyKey?: string;
    };
    const slotId = typeof body.slotId === "string" ? body.slotId.trim() : "";
    if (!slotId) {
      return { status: 400, body: { ok: false, error: "slotId is required." } };
    }
    if (slotId === "private-storage" || body.placeId?.trim() === "private-storage") {
      return {
        status: 403,
        body: { ok: false, error: "FORBIDDEN_PRIVATE_PLACE", reasonCode: "FORBIDDEN_PRIVATE_PLACE" },
      };
    }
    const personaId = resolveTargetPersonaId(body.personaId || body.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { ok: false, error: "personaId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    if (!getPersona(safePid, personasDir, globalCfg)) {
      return { status: 404, body: { ok: false, error: `Persona "${safePid}" not found.` } };
    }

    const gateBlocked = checkWorldEvolutionGate({
      store,
      globalCfg,
      safePid,
      checkDisabled: true,
      checkSleeping: true,
      killSwitches: ["world_evolution"],
    });
    if (gateBlocked) return gateBlocked;

    const targetSlot = store.listSlots().find((s) => s.slotId === slotId);
    const mode: "preset" | "custom" =
      body.mode === "preset" || body.mode === "custom"
        ? body.mode
        : targetSlot?.slotType === "preset" && targetSlot.presetPlaceId
          ? "preset"
          : "custom";

    const result = store.unlockOrExpandSlot({
      slotId,
      personaId: safePid,
      mode,
      placeId: body.placeId?.trim() || undefined,
      name: body.name?.trim() || undefined,
      kind: body.kind?.trim() || undefined,
      description: body.description?.trim() || undefined,
      source: "api",
      idempotencyKey: body.idempotencyKey?.trim() || undefined,
    });

    if (!result.accepted || !result.place) {
      return {
        status: 409,
        body: {
          ok: false,
          error: result.reasonCode,
          reasonCode: result.reasonCode,
          result,
          overworld: store.getOverworldSummary(safePid),
          snapshot: store.getSnapshot(safePid),
        },
      };
    }

    const place = result.place;
    const mapId = mode === "preset" ? place.placeId : slugifyAssetId(place.placeId, "place");
    const regionId = (place.regionId || targetSlot?.regionId || "town") as WorldRegionId;
    const region = store.listRegions().find((r) => r.regionId === regionId);

    let assetGen: Record<string, unknown> = {
      generated: false,
      skippedReason: mode === "preset" ? "preset_builtin_asset" : "auto_disabled_by_request",
    };

    if (mode === "custom") {
      if (body.autoGenerateAsset !== false && !result.replayed) {
        assetGen = (await generateAndRegisterWorldAsset({
          kind: "place",
          entityId: place.placeId,
          mapId,
          placeKind: place.kind,
          regionId,
          slotId: place.slotId || slotId,
          regionStylePrefix: region?.stylePromptPrefix,
          title: place.name,
          description: place.description,
          personaId: safePid,
          personasDir,
          globalCfg,
          runtime,
        })) as unknown as Record<string, unknown>;
      }
      if (!assetGen.generated) {
        await registerCustomPlaceInManifest({
          placeId: place.placeId,
          mapId,
          kind: place.kind,
          regionId,
          slotId: place.slotId || slotId,
          label: place.name,
          globalCfg,
        });
      }
    }

    return {
      status: 200,
      body: {
        ok: result.accepted,
        result,
        place,
        mapId,
        assetGen,
        overworld: store.getOverworldSummary(safePid),
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/places/propose-by-preference") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      regionId?: string;
      preferMode?: "preset" | "expansion" | "any";
      keywords?: string[];
    };
    const personaId = resolveTargetPersonaId(body.personaId || body.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { ok: false, error: "personaId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const persona = getPersona(safePid, personasDir, globalCfg);
    if (!persona) {
      return { status: 404, body: { ok: false, error: `Persona "${safePid}" not found.` } };
    }

    const gateBlocked = checkWorldEvolutionGate({
      store,
      globalCfg,
      safePid,
      checkDisabled: true,
      checkSleeping: true,
      killSwitches: ["world_evolution"],
    });
    if (gateBlocked) return gateBlocked;

    const keywords = Array.from(new Set([
      ...extractPersonaRegionHintKeywords(safePid, personasDir, globalCfg),
      ...collectPersonaAffinityKeywords(persona, body.keywords),
    ]));
    const affinities = store.computePersonaRegionAffinities(safePid, keywords);
    const allDiscoverable = store.listDiscoverableSlots(
      body.regionId ? (body.regionId.trim() as WorldRegionId) : undefined,
    );
    const filteredSlots = allDiscoverable.filter((s) => {
      if (body.preferMode === "preset") return s.slotType === "preset";
      if (body.preferMode === "expansion") return s.slotType === "expansion";
      return s.slotType === "preset" || s.slotType === "expansion";
    });
    const candidates = filteredSlots.length > 0 ? filteredSlots : allDiscoverable;
    if (candidates.length === 0) {
      return {
        status: 409,
        body: {
          ok: false,
          error: "NO_AVAILABLE_EXPANSION_SLOT",
          reasonCode: "NO_AVAILABLE_EXPANSION_SLOT",
          affinities,
          snapshot: store.getSnapshot(safePid),
        },
      };
    }

    const progressMap = new Map(
      store.listExplorationProgress(safePid).map((ep) => [ep.targetId, ep]),
    );
    const pendingByAction = new Map(
      store
        .listProposals(safePid)
        .filter((pr) => pr.status === "pending" && pr.suggestedActionId.startsWith("expand:"))
        .map((pr) => [pr.suggestedActionId, pr]),
    );

    const ranked = [...candidates].sort((a, b) => {
      const aHasPending = pendingByAction.has(`expand:${a.slotId}`) ? 1 : 0;
      const bHasPending = pendingByAction.has(`expand:${b.slotId}`) ? 1 : 0;
      if (aHasPending !== bHasPending) return aHasPending - bHasPending;
      const scoreA =
        (affinities[a.regionId] ?? 0) * 10 +
        (a.slotType === "preset" ? 2 : 0) +
        ((a.presetPlaceId ? progressMap.get(a.presetPlaceId)?.progressCount : 0) ?? 0);
      const scoreB =
        (affinities[b.regionId] ?? 0) * 10 +
        (b.slotType === "preset" ? 2 : 0) +
        ((b.presetPlaceId ? progressMap.get(b.presetPlaceId)?.progressCount : 0) ?? 0);
      return scoreB - scoreA;
    });

    const chosenSlot = ranked[0]!;
    const actionId = `expand:${chosenSlot.slotId}`;
    const region = store.listRegions().find((r) => r.regionId === chosenSlot.regionId);
    const presetEntry = chosenSlot.presetPlaceId
      ? PRESET_UNLOCKABLE_PLACES.find((pr) => pr.placeId === chosenSlot.presetPlaceId)
      : undefined;

    const existingPending = pendingByAction.get(actionId);
    const proposal =
      existingPending ??
      store.createProposal({
        personaId: safePid,
        title: presetEntry
          ? `探索并解锁「${presetEntry.name}」`
          : `在「${region?.name ?? chosenSlot.regionId}」开辟「${chosenSlot.label}」`,
        suggestedActionId: actionId,
        targetLocationId: chosenSlot.anchorPlaceId,
        reason: presetEntry
          ? `${presetEntry.teaser}（契合「${region?.name ?? chosenSlot.regionId}」偏好评分 ${affinities[chosenSlot.regionId] ?? 0}）`
          : `${chosenSlot.teaser}（契合「${region?.name ?? chosenSlot.regionId}」偏好评分 ${affinities[chosenSlot.regionId] ?? 0}）`,
      });

    return {
      status: 200,
      body: {
        ok: true,
        proposal,
        slot: chosenSlot,
        affinities,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/overworld/regenerate") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      styleHint?: string;
    };
    const rawPid =
      typeof body.personaId === "string" && body.personaId.trim()
        ? body.personaId
        : typeof body.id === "string" && body.id.trim()
          ? body.id
          : undefined;
    const resolvedPid = resolveTargetPersonaId(rawPid, personasDir);
    const safePid = resolvedPid ? assertSafeId(resolvedPid, "personaId") : undefined;
    const gateBlocked = checkWorldEvolutionGate({
      store,
      globalCfg,
      safePid,
      checkDisabled: Boolean(safePid),
      checkSleeping: Boolean(safePid),
      killSwitches: ["image_gen", "world_evolution"],
    });
    if (gateBlocked) return gateBlocked;

    const result = await generateOverworldBaseAsset({
      styleHint: typeof body.styleHint === "string" ? body.styleHint.trim() : undefined,
      personaId: safePid,
      personasDir,
      globalCfg,
      runtime,
    });
    return {
      status: result.generated ? 200 : 409,
      body: {
        ok: result.generated,
        ...result,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/intent") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      actionId?: string;
      opportunityId?: string;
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
      stepId?: string;
      reservationTtlMs?: number;
      goalId?: string;
      proposalId?: string;
      idempotencyKey?: string;
      expectedFactToken?: string;
      expectedGeneration?: number;
      note?: string;
      forgedOutcome?: unknown;
      forgedRetryAt?: unknown;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    if (!body.actionId || !body.expectedFactToken || !body.idempotencyKey) {
      return {
        status: 400,
        body: { error: "actionId, expectedFactToken, and idempotencyKey are required." },
      };
    }
    const safePid = assertSafeId(personaId, "personaId");
    if (body.activityId?.trim().startsWith("book:") || body.idempotencyKey.trim().startsWith("journey:") ||
        (body.proposalId && store.listProposals(safePid).some(p => p.proposalId === body.proposalId && p.suggestedActionId.startsWith("journey:")))) {
      return { status: 403, body: { ok: false, error: "RESERVED_JOURNEY_SCOPE" } };
    }
    const trimmedActionId = body.actionId.trim();
    if (/^(observe|reserve|release|take|place|use|acquire|wear|takeoff|craft|goal):/.test(trimmedActionId) &&
        (store.isKillSwitchDisabled("s5_reality_projection") || fs.existsSync(path.join(getAgentStateDir(safePid, globalCfg), ".ema_disabled")))) {
      return { status: 409, body: { ok: false, error: "ITEM_PROJECTION_DISABLED" } };
    }
    if (trimmedActionId.startsWith("goal:")) {
      if (store.isKillSwitchDisabled("s5_item_writes")) {
        return { status: 409, body: { ok: false, error: "KILL_SWITCH_ACTIVE:s5_item_writes" } };
      }
      const goalResult = store.executeGoalIntent({
        personaId: safePid,
        actionId: trimmedActionId,
        opportunityId: typeof body.opportunityId === "string" ? body.opportunityId.trim() : undefined,
        targetLocationId: body.targetLocationId?.trim() || undefined,
        goalId: body.goalId?.trim() || undefined,
        idempotencyKey: body.idempotencyKey.trim(),
        expectedFactToken: body.expectedFactToken.trim(),
        expectedGeneration: body.expectedGeneration,
        note: body.note?.trim() || undefined,
      });
      const goalStatus = goalResult.accepted
        ? 200
        : goalResult.reasonCode === "FORBIDDEN_PRIVATE_PLACE" ||
            goalResult.reasonCode === "FORBIDDEN_CONTAINER_ACCESS" ||
            goalResult.reasonCode === "FORBIDDEN_ITEM_ACCESS" ||
            goalResult.reasonCode === "FORBIDDEN_ITEM_OWNERSHIP"
          ? 403
          : 409;
      return {
        status: goalStatus,
        body: {
          ok: goalResult.accepted,
          ...(goalResult.accepted ? {} : { error: goalResult.reasonCode, reasonCode: goalResult.reasonCode }),
          goalResult,
          receipt: goalResult,
          snapshot: store.getSnapshot(safePid),
        },
      };
    }
    const receipt = store.submitIntent({
      personaId: safePid,
      actionId: body.actionId.trim(),
      opportunityId: typeof body.opportunityId === "string" ? body.opportunityId.trim() : undefined,
      targetLocationId: body.targetLocationId?.trim() || undefined,
      targetObjectId: body.targetObjectId?.trim() || undefined,
      targetItemId: body.targetItemId?.trim() || undefined,
      targetContainerId: body.targetContainerId?.trim() || undefined,
      targetSlotId: body.targetSlotId?.trim() || undefined,
      reservationId: body.reservationId?.trim() || undefined,
      expectedItemRevision: body.expectedItemRevision,
      expectedContainerRevision: body.expectedContainerRevision,
      expectedPlacementRevision: body.expectedPlacementRevision,
      quantity: body.quantity,
      activityId: body.activityId?.trim() || undefined,
      stepId: body.stepId?.trim() || undefined,
      reservationTtlMs: body.reservationTtlMs,
      goalId: body.goalId?.trim() || undefined,
      proposalId: body.proposalId?.trim() || undefined,
      idempotencyKey: body.idempotencyKey.trim(),
      expectedFactToken: body.expectedFactToken.trim(),
      expectedGeneration: body.expectedGeneration,
      note: body.note?.trim() || undefined,
      forgedOutcome: body.forgedOutcome,
      forgedRetryAt: body.forgedRetryAt,
    });
    const status = receipt.accepted
      ? 200
      : receipt.reasonCode === "FORBIDDEN_PRIVATE_PLACE" ||
          receipt.reasonCode === "FORBIDDEN_CONTAINER_ACCESS" ||
          receipt.reasonCode === "FORBIDDEN_ITEM_ACCESS" ||
          receipt.reasonCode === "FORBIDDEN_ITEM_OWNERSHIP"
        ? 403
        : 409;
    return {
      status,
      body: {
        ok: receipt.accepted,
        ...(receipt.accepted ? {} : { error: receipt.reasonCode, reasonCode: receipt.reasonCode }),
        receipt,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  if (req.method === "GET" && routePath === "/kernel/source") {
    const { id, placeId, definitionRef, objectId } = req.query ?? {};
    if (!id || !placeId || !listPersonas(personasDir).some(p => p.id === id)) {
      return { status: 400, body: { ok: false, error: "A registered persona and placeId are required." } };
    }
    const result = store.sources.querySource({ personaId: id, placeId, definitionRef, objectId, actionId: "inspect_source" });
    return { status: 200, body: { ok: true, ...result } };
  }

  // No route creates consent. The companion proposes through the host; only the
  // existing /proposals/respond flow can accept, decline or postpone it.
  if (req.method === "POST" && (routePath === "/kernel/reading/advance" || routePath === "/kernel/reading/cancel")) {
    const { id, proposalId, step, expectedFactToken } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || typeof proposalId !== "string" || !listPersonas(personasDir).some(p => p.id === id)) {
      return { status: 400, body: { ok: false, error: "INVALID_JOURNEY" } };
    }
    const cancel = routePath.endsWith("/cancel");
    if (!cancel && (typeof expectedFactToken !== "string" || !Number.isSafeInteger(step) || Number(step) < 0)) {
      return { status: 400, body: { ok: false, error: "STEP_AND_FACT_TOKEN_REQUIRED" } };
    }
    if (!cancel && (store.isKillSwitchDisabled("s5_reality_projection") || fs.existsSync(path.join(getAgentStateDir(id, globalCfg), ".ema_disabled")))) {
      return { status: 409, body: { ok: false, error: "JOURNEY_UNAVAILABLE" } };
    }
    try {
      const journey = cancel ? store.bookJourneys.cancel(id, proposalId)
        : store.bookJourneys.advance(id, proposalId, Number(step), String(expectedFactToken));
      return { status: 200, body: { ok: true, journey, snapshot: store.getSnapshot(id) } };
    } catch (error) {
      if (error instanceof Error && ["UNKNOWN_BOOK_JOURNEY", "STALE_FACT_TOKEN"].includes(error.message)) {
        return { status: 409, body: { ok: false, error: error.message } };
      }
      throw error;
    }
  }

  if (req.method === "GET" && routePath === "/kernel/items") {
    const rawPid =
      (typeof req.query?.personaId === "string" && req.query.personaId) ||
      (typeof req.query?.id === "string" && req.query.id) ||
      undefined;
    const personaId = resolveTargetPersonaId(rawPid, personasDir);
    if (!personaId) return { status: 400, body: { ok: false, error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    const placeId = typeof req.query?.placeId === "string" ? req.query.placeId.trim() || undefined : undefined;
    const limitRaw = typeof req.query?.limit === "string" ? Number(req.query.limit) : undefined;
    const offsetRaw = typeof req.query?.offset === "string" ? Number(req.query.offset) : undefined;
    const snap = store.getSnapshot(safePid);
    if (store.isKillSwitchDisabled("s5_reality_projection")) {
      return { status: 409, body: { ok: false, error: "ITEM_PROJECTION_DISABLED" } };
    }
    const local = placeId === snap.presence.currentLocationId;
    const visible = !placeId ? [...(snap.heldItems ?? []), ...(snap.placeItems ?? [])] : local ? snap.placeItems ?? [] : [];
    const limit = Number.isSafeInteger(limitRaw) ? Math.min(50, Math.max(0, limitRaw!)) : 50;
    const offset = Number.isSafeInteger(offsetRaw) ? Math.max(0, offsetRaw!) : 0;
    const items = visible.slice(offset, offset + limit);
    const containers = !placeId || local ? snap.authorizedContainers ?? [] : [];
    const privatePlaceIds = new Set(
      (snap.places ?? [])
        .filter(
          (pl) =>
            pl.isPrivate ||
            pl.placeId === "private-storage" ||
            (pl.scope === "residence" && Boolean(pl.ownerPersonaId) && pl.ownerPersonaId !== safePid),
        )
        .map((pl) => pl.placeId),
    );
    const recentExperiences = (snap.recentExperiences ?? [])
      .filter(
        (exp) =>
          (exp.kind === "setback" || exp.kind === "highlight") &&
          (!exp.placeId || (exp.placeId !== "private-storage" && !privatePlaceIds.has(exp.placeId))),
      )
      .map(({ subjectiveNote: _subjectiveNote, ...rest }) => rest);
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        factToken: snap.presence.factToken,
        heldItems: snap.heldItems ?? [],
        wornItems: snap.wornItems ?? [],
        placeItems: snap.placeItems ?? [],
        items,
        containers,
        observations: snap.itemObservations ?? [],
        worldWeather: snap.worldWeather,
        availableRecipes: snap.availableRecipes ?? [],
        recentExperiences,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/items/migrate-short-story-book") {
    // Migration is an offline operation. A workbench request cannot grant apply authority
    // or read the legacy object's private state, even when item commands are enabled.
    if ((req.body as { dryRun?: unknown } | undefined)?.dryRun !== undefined &&
        (req.body as { dryRun?: unknown }).dryRun !== true) {
      return { status: 403, body: { ok: false, error: "OFFLINE_MIGRATION_REQUIRED" } };
    }
    const { quarantined } = store.migrateLegacyShortStoryBook();
    return { status: 200, body: { ok: !quarantined, dryRun: true, quarantined } };
  }

  if (
    req.method === "POST" &&
    (routePath === "/kernel/items/observe" ||
      routePath === "/kernel/items/take" ||
      routePath === "/kernel/items/place" ||
      routePath === "/kernel/items/read" ||
      routePath === "/kernel/items/reserve" ||
      routePath === "/kernel/items/release")
  ) {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      targetRef?: string;
      itemId?: string;
      targetItemId?: string;
      containerId?: string;
      targetContainerId?: string;
      slotId?: string;
      targetSlotId?: string;
      reservationId?: string;
      expectedFactToken?: string;
      expectedGeneration?: number;
      opportunityId?: string;
      expectedItemRevision?: number;
      expectedContainerRevision?: number;
      expectedPlacementRevision?: number;
      quantity?: number;
      activityId?: string;
      stepId?: string;
      reservationTtlMs?: number;
      idempotencyKey?: string;
      note?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { ok: false, error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    if (store.isKillSwitchDisabled("s5_reality_projection") || fs.existsSync(path.join(getAgentStateDir(safePid, globalCfg), ".ema_disabled"))) {
      return { status: 409, body: { ok: false, error: "ITEM_PROJECTION_DISABLED" } };
    }
    if (!body.expectedFactToken?.trim() || !body.idempotencyKey?.trim() || body.idempotencyKey.trim().startsWith("journey:") || body.activityId?.trim().startsWith("book:")) {
      return { status: 400, body: { ok: false, error: "VALID_FACT_TOKEN_AND_KEY_REQUIRED" } };
    }
    const expectedFactToken = body.expectedFactToken.trim();

    let actionId = "";
    const resolvedItemId = (body.targetItemId || body.itemId || "").trim();
    if (routePath === "/kernel/items/observe") {
      const targetRef = (body.targetRef || body.targetContainerId || body.containerId || resolvedItemId || "").trim();
      if (!targetRef) return { status: 400, body: { ok: false, error: "targetRef is required." } };
      actionId = `observe:${targetRef}`;
    } else if (routePath === "/kernel/items/release") {
      const resvId = (body.reservationId || "").trim();
      if (!resvId) return { status: 400, body: { ok: false, error: "reservationId is required." } };
      actionId = `release:${resvId}`;
    } else {
      if (!resolvedItemId) return { status: 400, body: { ok: false, error: "itemId is required." } };
      if (routePath === "/kernel/items/take") actionId = `take:${resolvedItemId}`;
      else if (routePath === "/kernel/items/place") actionId = `place:${resolvedItemId}`;
      else if (routePath === "/kernel/items/read") actionId = `use:read:${resolvedItemId}`;
      else if (routePath === "/kernel/items/reserve") actionId = `reserve:${resolvedItemId}`;
    }

    const idempotencyKey = body.idempotencyKey.trim();
    const receipt = store.submitIntent({
      personaId: safePid,
      actionId,
      opportunityId: typeof body.opportunityId === "string" ? body.opportunityId.trim() : undefined,
      ...(resolvedItemId ? { targetItemId: resolvedItemId } : {}),
      ...(body.targetContainerId || body.containerId
        ? { targetContainerId: (body.targetContainerId || body.containerId)!.trim() }
        : {}),
      ...(body.targetSlotId || body.slotId
        ? { targetSlotId: (body.targetSlotId || body.slotId)!.trim() }
        : {}),
      ...(body.reservationId ? { reservationId: body.reservationId.trim() } : {}),
      expectedFactToken,
      expectedGeneration: body.expectedGeneration,
      expectedItemRevision: body.expectedItemRevision,
      expectedContainerRevision: body.expectedContainerRevision,
      expectedPlacementRevision: body.expectedPlacementRevision,
      quantity: body.quantity,
      activityId: body.activityId?.trim() || undefined,
      stepId: body.stepId?.trim() || undefined,
      reservationTtlMs: body.reservationTtlMs,
      idempotencyKey,
      note: body.note?.trim() || undefined,
    });
    const status = receipt.accepted
      ? 200
      : receipt.reasonCode === "FORBIDDEN_PRIVATE_PLACE" ||
          receipt.reasonCode === "FORBIDDEN_CONTAINER_ACCESS" ||
          receipt.reasonCode === "FORBIDDEN_ITEM_ACCESS" ||
          receipt.reasonCode === "FORBIDDEN_ITEM_OWNERSHIP"
        ? 403
        : 409;
    return {
      status,
      body: {
        ok: receipt.accepted,
        ...(receipt.accepted ? {} : { error: receipt.reasonCode, reasonCode: receipt.reasonCode }),
        receipt,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/actor-enabled") {
    const body = (req.body || {}) as { id?: string; personaId?: string; enabled?: boolean };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    if (typeof body.enabled !== "boolean") {
      return { status: 400, body: { error: "enabled boolean is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const presence = store.setActorEnabled(safePid, body.enabled);
    syncActorDisabledMarkers(safePid, body.enabled, globalCfg);
    return {
      status: 200,
      body: {
        ok: true,
        presence,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/autonomous-cycle") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      cycleKey?: string;
      explicitChoices?: AutonomousWorldChoiceInput[];
      provider?: string;
      modelId?: string;
      projectId?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    const preSnap = store.getSnapshot(safePid);
    if (preSnap.presence.posture === "sleeping") {
      return {
        status: 409,
        body: {
          ok: false,
          error: "ACTOR_SLEEPING_LOCKED",
          reasonCode: "ACTOR_SLEEPING_LOCKED",
          snapshot: preSnap,
        },
      };
    }
    try {
      const result = await runAutonomousWorldCycle(safePid, {
        personasDir,
        globalCfg,
        runtime,
        host,
        provider: body.provider,
        modelId: body.modelId,
        projectId: body.projectId,
        cycleKey: body.cycleKey,
        explicitChoices: body.explicitChoices,
      });
      return {
        status: result.ok ? 200 : 409,
        body: {
          ...result,
          ...(result.ok ? {} : { error: result.reasonCode || "invalid_model_choice" }),
        },
      };
    } catch (err) {
      const msg = toErrorMessage(err);
      const status = msg.includes("KILL_SWITCH_ACTIVE")
        ? 403
        : msg.includes("ACTOR_DISABLED_FAIL_CLOSED") || msg.includes("EXECUTION_GUARD_BLOCKED")
          ? 409
          : 500;
      return { status, body: { ok: false, error: msg } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/provision-world") {
    const body = (req.body || {}) as { dryRun?: boolean; nowMs?: number };
    const personas = listPersonas(personasDir).map((p) => ({
      personaId: p.id,
      displayName: p.name || p.id,
    }));
    try {
      const result = store.provisionFormalLivingWorld({
        personas,
        dryRun: Boolean(body?.dryRun),
        ...(typeof body?.nowMs === "number" && Number.isFinite(body.nowMs) ? { nowMs: body.nowMs } : {}),
      });
      const visiblePlaces = store
        .listPlaces()
        .filter((pl) => !pl.isPrivate && pl.placeId !== "private-storage");
      return {
        status: 200,
        body: {
          ok: true,
          ...result,
          places: visiblePlaces,
        },
      };
    } catch (err) {
      const msg = toErrorMessage(err);
      const status = msg.includes("KILL_SWITCH_ACTIVE")
        ? 403
        : msg.includes("CONFLICT") || msg.includes("INVALID_")
          ? 409
          : 500;
      return { status, body: { ok: false, error: msg } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/life/step") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      explicitToolCalls?: AutonomousToolCallInput[];
      provider?: string;
      modelId?: string;
      projectId?: string;
      cycleKey?: string;
      nowMs?: number;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { ok: false, error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    const preSnap = store.getSnapshot(safePid);
    if (preSnap.presence.posture === "sleeping") {
      return {
        status: 409,
        body: {
          ok: false,
          error: "ACTOR_SLEEPING_LOCKED",
          reasonCode: "ACTOR_SLEEPING_LOCKED",
          snapshot: preSnap,
        },
      };
    }
    try {
      const result = await runToolAutonomousLifeCycle(safePid, {
        personasDir,
        globalCfg,
        runtime,
        host,
        provider: body.provider,
        modelId: body.modelId,
        projectId: body.projectId,
        cycleKey: body.cycleKey,
        nowMs: body.nowMs,
        explicitToolCalls: body.explicitToolCalls,
      });
      return {
        status: result.ok ? 200 : 409,
        body: {
          ...result,
          ...(result.ok ? {} : { error: result.reasonCode || "invalid_model_tool_call" }),
        },
      };
    } catch (err) {
      const msg = toErrorMessage(err);
      const status = msg.includes("KILL_SWITCH_ACTIVE")
        ? 403
        : msg.includes("ACTOR_DISABLED_FAIL_CLOSED") || msg.includes("EXECUTION_GUARD_BLOCKED")
          ? 409
          : 500;
      return { status, body: { ok: false, error: msg } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/kill-switch") {
    const body = (req.body || {}) as { key?: string; disabled?: boolean };
    const key = typeof body.key === "string" ? body.key.trim() : "";
    if (!KILL_SWITCH_KEYS.includes(key as KillSwitchKey) || typeof body.disabled !== "boolean") {
      return {
        status: 400,
        body: { error: "Valid kill-switch key and boolean disabled are required." },
      };
    }
    const killSwitches = store.setKillSwitch(key as KillSwitchKey, body.disabled);
    return {
      status: 200,
      body: {
        ok: true,
        key,
        disabled: body.disabled,
        killSwitches,
        revision: store.getRevision(),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/bilibili-sense") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      keyword?: string;
      bvid?: string;
      mode?: BilibiliSenseMode;
      trigger?: "user_request" | "idle_wakeup" | "manual_test";
      idempotencyKey?: string;
      naturalKey?: string;
      fixtureItem?: BilibiliSensingFixtureItem;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    try {
      const result = await runBilibiliSensingTurn(safePid, {
        personasDir,
        globalCfg,
        runtime,
        worldHub: worldHub ?? runtime?.worldHub,
        keyword: body.keyword,
        bvid: body.bvid,
        mode: body.mode,
        trigger: body.trigger,
        idempotencyKey: body.idempotencyKey,
        naturalKey: body.naturalKey,
        fixtureItem: body.fixtureItem,
      });
      if (result.status === "actor_disabled") {
        return {
          status: 409,
          body: { error: "ACTOR_DISABLED_FAIL_CLOSED", ...result },
        };
      }
      if (result.status === "kill_switch_blocked") {
        return {
          status: 403,
          body: { error: result.reason || "KILL_SWITCH_ACTIVE:bilibili_sense", ...result },
        };
      }
      return {
        status: 200,
        body: { ...result },
      };
    } catch (err) {
      return { status: 500, body: { ok: false, error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/proactive-preferences") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      category?: ProactiveCategory;
      enabled?: boolean;
      pausedUntilMs?: number | null;
      pauseReason?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    if (!body.category || !PROACTIVE_CATEGORIES.includes(body.category)) {
      return { status: 400, body: { error: "Valid proactive category is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const preference = store.updateProactivePreference(safePid, body.category, {
      enabled: body.enabled,
      pausedUntilMs: body.pausedUntilMs,
      pauseReason: body.pauseReason,
    });
    return {
      status: 200,
      body: {
        ok: true,
        preference,
        proactivePreferences: store.getProactivePreferences(safePid),
      },
    };
  }

  if (req.method === "GET" && routePath === "/kernel/proactive-audit") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    const rawLimit = Number(req.query?.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 50;
    const audit = store.listProactiveAudit(safePid, limit);
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        ...audit,
        audit,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/proactive-share") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      channelId?: string;
      force?: boolean;
      naturalKey?: string;
      explicitMessage?: string;
      shadowOnly?: boolean;
      isQuietHours?: boolean;
      nowMs?: number;
      provider?: string;
      modelId?: string;
      projectId?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    try {
      const result = await triggerProactiveWorldShare(safePid, {
        personasDir,
        globalCfg,
        runtime,
        worldHub: worldHub ?? runtime?.worldHub,
        host,
        provider: body.provider,
        modelId: body.modelId,
        projectId: body.projectId,
        channelId: body.channelId,
        force: body.force,
        naturalKey: body.naturalKey,
        explicitMessage: body.explicitMessage,
        shadowOnly: body.shadowOnly,
        isQuietHours: body.isQuietHours,
        nowMs: body.nowMs,
      });
      if (result.status === "abstained" && result.reason === "actor_disabled") {
        return {
          status: 409,
          body: { ok: false, error: "ACTOR_DISABLED_FAIL_CLOSED", ...result },
        };
      }
      return {
        status: 200,
        body: {
          ok: result.status === "delivered" || result.status === "shadow",
          ...result,
        },
      };
    } catch (err) {
      return { status: 500, body: { ok: false, error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/goals") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      title?: string;
      category?: string;
      targetCount?: number;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { error: "personaId is required." } };
    if (!body.title?.trim()) return { status: 400, body: { error: "title is required." } };
    const safePid = assertSafeId(personaId, "personaId");
    const goal = store.createGoal({
      personaId: safePid,
      title: body.title,
      category: body.category,
      targetCount: body.targetCount,
    });
    return { status: 200, body: { ok: true, goal, snapshot: store.getSnapshot(safePid) } };
  }

  if (req.method === "POST" && routePath === "/kernel/goals/status") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      goalId?: string;
      status?: GoalStatus;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId || !body.goalId || !body.status) {
      return { status: 400, body: { error: "personaId, goalId, and status are required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const goal = store.setGoalStatus(safePid, body.goalId, body.status);
    if (!goal) return { status: 404, body: { error: "Goal not found." } };
    return { status: 200, body: { ok: true, goal, snapshot: store.getSnapshot(safePid) } };
  }

  if (req.method === "POST" && routePath === "/kernel/proposals") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      title?: string;
      suggestedActionId?: string;
      targetLocationId?: string;
      reason?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId || !body.title?.trim() || !body.suggestedActionId?.trim()) {
      return {
        status: 400,
        body: { error: "personaId, title, and suggestedActionId are required." },
      };
    }
    const safePid = assertSafeId(personaId, "personaId");
    // Only the trusted actor adapter may bind a consent request to a real journey.
    // A plain S3 proposal has neither a source turn nor a fenced book instance.
    if (body.suggestedActionId.trim().startsWith("journey:")) {
      return { status: 403, body: { ok: false, error: "HOST_JOURNEY_REQUIRED" } };
    }
    const proposal = store.createProposal({
      personaId: safePid,
      title: body.title,
      suggestedActionId: body.suggestedActionId,
      targetLocationId: body.targetLocationId,
      reason: body.reason,
    });
    return { status: 200, body: { ok: true, proposal, snapshot: store.getSnapshot(safePid) } };
  }

  if (req.method === "POST" && routePath === "/kernel/proposals/respond") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      proposalId?: string;
      decision?: "accept" | "reject" | "decline" | "reschedule" | "later";
      rescheduledNote?: string;
      idempotencyKey?: string;
      autoGenerateAsset?: boolean;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId || !body.proposalId || !body.decision) {
      return {
        status: 400,
        body: { error: "personaId, proposalId, and decision are required." },
      };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const disabledGate = checkWorldEvolutionGate({
      store,
      globalCfg,
      safePid,
      checkDisabled: true,
      checkSleeping: false,
    });
    if (disabledGate) return disabledGate;

    const existingProposal = store
      .listProposals(safePid)
      .find((pr) => pr.proposalId === body.proposalId);
    if (body.decision === "accept" && existingProposal?.suggestedActionId.startsWith("journey:")) {
      const current = store.bookJourneys.current(safePid);
      if (!current || current.proposalId !== body.proposalId ||
          !["pending", "rescheduled"].includes(current.status)) {
        return { status: 409, body: { ok: false, error: "JOURNEY_UNAVAILABLE" } };
      }
    }
    if (
      body.decision === "accept" &&
      existingProposal?.suggestedActionId.startsWith("expand:")
    ) {
      const expandGate = checkWorldEvolutionGate({
        store,
        globalCfg,
        safePid,
        checkDisabled: true,
        checkSleeping: true,
        killSwitches: ["world_evolution"],
      });
      if (expandGate) return expandGate;
    }

    try {
      const outcome = store.respondProposal({
        personaId: safePid,
        proposalId: body.proposalId,
        decision: body.decision,
        rescheduledNote: body.rescheduledNote,
        idempotencyKey: body.idempotencyKey,
      });

      if (
        body.decision === "accept" &&
        outcome.proposal.suggestedActionId.startsWith("expand:")
      ) {
        const slotId = outcome.proposal.suggestedActionId.slice(7).trim();
        const targetSlot = store.listSlots().find((s) => s.slotId === slotId);
        const mode: "preset" | "custom" =
          targetSlot?.slotType === "preset" && targetSlot.presetPlaceId ? "preset" : "custom";
        const expandIdemKey = body.idempotencyKey
          ? `${body.idempotencyKey}:expand`
          : `proposal:${outcome.proposal.proposalId}:expand`;
        const expandResult = store.unlockOrExpandSlot({
          slotId,
          personaId: safePid,
          mode,
          ...(mode === "custom"
            ? {
                name: targetSlot?.label || outcome.proposal.title,
                description: outcome.proposal.reason,
              }
            : {}),
          source: "proposal",
          idempotencyKey: expandIdemKey,
        });

        if (!expandResult.accepted) {
          return {
            status: 409,
            body: {
              ok: false,
              error: expandResult.reasonCode,
              reasonCode: expandResult.reasonCode,
              ...outcome,
              expandResult,
              snapshot: store.getSnapshot(safePid),
            },
          };
        }

        if (outcome.proposal.status !== "accepted") {
          markExpansionProposalAccepted(store, safePid, outcome.proposal.proposalId);
        }
        const updatedProposal =
          store.listProposals(safePid).find((pr) => pr.proposalId === outcome.proposal.proposalId) ??
          { ...outcome.proposal, status: "accepted" as const };

        let assetGen: Record<string, unknown> | undefined;
        if (mode === "custom" && expandResult.place && !expandResult.replayed) {
          const place = expandResult.place;
          const mapId = slugifyAssetId(place.placeId, "place");
          const regionId = (place.regionId || targetSlot?.regionId || "town") as WorldRegionId;
          const region = store.listRegions().find((r) => r.regionId === regionId);
          if (body.autoGenerateAsset !== false) {
            assetGen = (await generateAndRegisterWorldAsset({
              kind: "place",
              entityId: place.placeId,
              mapId,
              placeKind: place.kind,
              regionId,
              slotId,
              regionStylePrefix: region?.stylePromptPrefix,
              title: place.name,
              description: place.description,
              personaId: safePid,
              personasDir,
              globalCfg,
              runtime,
            })) as unknown as Record<string, unknown>;
          } else {
            assetGen = { generated: false, skippedReason: "auto_disabled_by_request" };
          }
          if (!assetGen.generated) {
            await registerCustomPlaceInManifest({
              placeId: place.placeId,
              mapId,
              kind: place.kind,
              regionId,
              slotId,
              label: place.name,
              globalCfg,
            });
          }
        }

        return {
          status: 200,
          body: {
            ok: true,
            ...outcome,
            proposal: updatedProposal,
            expandResult,
            ...(assetGen ? { assetGen } : {}),
            overworld: store.getOverworldSummary(safePid),
            snapshot: store.getSnapshot(safePid),
          },
        };
      }

      return {
        status: 200,
        body: { ok: true, ...outcome, snapshot: store.getSnapshot(safePid) },
      };
    } catch (err) {
      return { status: 409, body: { error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/import-legacy-preview") {
    const body = (req.body || {}) as { snapshotPath?: string; actorId?: number };
    if (!body.snapshotPath?.trim()) {
      return { status: 400, body: { error: "snapshotPath is required." } };
    }
    try {
      const summary = inspectLegacyEjsonSnapshot(body.snapshotPath.trim(), body.actorId ?? 1);
      return {
        status: 200,
        body: {
          ok: true,
          summary: {
            actorId: summary.actorId,
            name: summary.name,
            enabled: summary.enabled,
            messageCount: summary.messageCount,
            shortTermMemories: summary.shortTermMemories,
            longTermMemories: summary.longTermMemories,
          },
        },
      };
    } catch (err) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/import-legacy-apply") {
    const body = (req.body || {}) as {
      snapshotPath?: string;
      actorId?: number;
      targetPersonaId?: string;
    };
    if (!body.snapshotPath?.trim()) {
      return { status: 400, body: { error: "snapshotPath is required." } };
    }
    try {
      const summary = inspectLegacyEjsonSnapshot(body.snapshotPath.trim(), body.actorId ?? 1);
      const targetId = assertSafeId(
        (body.targetPersonaId || `legacy_${summary.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "_")}`).trim(),
        "personaId",
      );
      if (!getPersona(targetId, personasDir, globalCfg)) {
        createPersona(
          {
            id: targetId,
            name: summary.name,
            owner: "主人",
          },
          personasDir,
          globalCfg,
        );
      }
      if (summary.memories.length > 0) {
        updatePersonaProfile(
          {
            id: targetId,
            displayName: `${summary.name} (导入副本)`,
            summary: summary.memories.slice(0, 6).join("；"),
          },
          personasDir,
          globalCfg,
        );
      }
      const chat = getPersonaChatState(targetId, personasDir);
      if (summary.messages.length > 0) {
        chat.messages = summary.messages.map((m, i) => ({
          id: `legacy_msg_${i + 1}`,
          role: m.role === "user" ? "user" : "companion",
          speaker: m.role === "user" ? "player" : targetId,
          text: m.text,
          at: new Date(m.timestamp ?? Date.now()).toISOString(),
        }));
        chat.updatedAt = new Date().toISOString();
        writeChatSessionAtomic(path.join(personasDir, targetId), chat);
      }
      // Preserve source disabled boundary (`enabled=false` stays disabled).
      const presence = store.setActorEnabled(targetId, summary.enabled);
      syncActorDisabledMarkers(targetId, summary.enabled, globalCfg);
      for (let i = 0; i < Math.min(8, summary.memories.length); i++) {
        store.upsertKnowledge(
          targetId,
          `legacy:memory:${i + 1}`,
          summary.memories[i],
          "reported",
          `snapshot:actor:${summary.actorId}`,
        );
      }
      return {
        status: 200,
        body: {
          ok: true,
          personaId: targetId,
          importedMessages: summary.messages.length,
          importedMemories: summary.memories.length,
          presence,
          personas: listPersonas(personasDir),
        },
      };
    } catch (err) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  if (req.method === "GET" && routePath === "/kernel/world-scene") {
    const rawMap = typeof req.query?.map === "string" ? req.query.map.trim() : "";
    const mapId = rawMap || "living";
    if (!WORLD_SCENE_MAP_ID_RE.test(mapId)) {
      return { status: 400, body: { ok: false, error: "Invalid mapId." } };
    }
    const rawPid =
      typeof req.query?.id === "string" && req.query.id.trim()
        ? req.query.id.trim()
        : typeof req.query?.personaId === "string" && req.query.personaId.trim()
          ? req.query.personaId.trim()
          : undefined;
    const resolvedPid = resolveTargetPersonaId(rawPid, personasDir);
    const safePid = resolvedPid ? assertSafeId(resolvedPid, "personaId") : null;

    const assetsRoot = resolveWorldAssetsRoot();
    if (!assetsRoot) {
      return { status: 404, body: { ok: false, error: "World assets directory not found." } };
    }
    const realAssetsRoot = fs.realpathSync(assetsRoot);
    const mapsIndexPath = path.join(realAssetsRoot, "maps", "index.json");
    type RawMapEntry = {
      id?: string;
      kernelPlaceId?: string;
      label?: string;
      shortLabel?: string;
      icon?: string;
      regionId?: string;
      unlockable?: boolean;
      template?: boolean;
      unlocked?: boolean;
      scope?: string;
    };
    const rawMapsIndex = fs.existsSync(mapsIndexPath)
      ? readJsonFile<{ maps?: RawMapEntry[] } & Record<string, unknown>>(mapsIndexPath)
      : { maps: [] };
    const rawIndexMaps = Array.isArray(rawMapsIndex.maps) ? rawMapsIndex.maps : [];
    const customRoot = resolveCustomAssetsRoot(globalCfg);
    const manifest = loadCustomWorldManifest(customRoot);

    const visiblePlaces = safePid
      ? store.listPlaces({ personaId: safePid })
      : store
          .listPlaces()
          .filter((pl) => pl.scope !== "residence" && !pl.placeId.startsWith("residence-"));
    const visiblePlaceIds = new Set(visiblePlaces.map((pl) => pl.placeId));
    const slotsByPresetPlaceId = new Map(
      store
        .listSlots()
        .filter((s) => s.presetPlaceId)
        .map((s) => [s.presetPlaceId!, s]),
    );

    const requestedMapEntry = rawIndexMaps.find((m) => m.id === mapId);
    const targetPresetPlaceId = requestedMapEntry?.kernelPlaceId || mapId;
    const presetEntry = PRESET_UNLOCKABLE_PLACES.find((pr) => pr.placeId === targetPresetPlaceId);
    if (presetEntry) {
      const slot = slotsByPresetPlaceId.get(presetEntry.placeId);
      if (!slot || slot.status !== "occupied") {
        return {
          status: 403,
          body: {
            ok: false,
            error: "PLACE_LOCKED",
            reasonCode: "PLACE_LOCKED",
            slotId: slot?.slotId ?? presetEntry.slotId,
            placeId: presetEntry.placeId,
            teaser: slot?.teaser || presetEntry.teaser,
          },
        };
      }
    }
    const targetPlace = store.getPlace(targetPresetPlaceId);
    if (
      mapId.startsWith("residence-") ||
      (targetPlace && targetPlace.scope === "residence" && targetPlace.ownerPersonaId)
    ) {
      if (!safePid) {
        return {
          status: 403,
          body: { ok: false, error: "FORBIDDEN_PRIVATE_PLACE", reasonCode: "FORBIDDEN_PRIVATE_PLACE" },
        };
      }
      const resPlace = targetPlace ?? store.getPlace(mapId);
      if (
        resPlace &&
        resPlace.scope === "residence" &&
        resPlace.ownerPersonaId &&
        resPlace.ownerPersonaId !== safePid
      ) {
        return {
          status: 403,
          body: { ok: false, error: "FORBIDDEN_PRIVATE_PLACE", reasonCode: "FORBIDDEN_PRIVATE_PLACE" },
        };
      }
    }

    const baseMaps: RawMapEntry[] = [];
    for (const m of rawIndexMaps) {
      if (!m || !m.id || m.template === true || m.id === "cottage") continue;
      const kpId = m.kernelPlaceId || m.id;
      const kpPlace = store.getPlace(kpId);
      if (kpPlace && kpPlace.scope === "residence" && kpPlace.ownerPersonaId && (!safePid || kpPlace.ownerPersonaId !== safePid)) {
        continue;
      }
      const slot = slotsByPresetPlaceId.get(kpId);
      if (m.unlockable || slot) {
        const isUnlocked = slot ? slot.status === "occupied" : visiblePlaceIds.has(kpId);
        if (!isUnlocked || !visiblePlaceIds.has(kpId)) continue;
        baseMaps.push({ ...m, unlocked: true });
      } else {
        baseMaps.push({ ...m, unlocked: true });
      }
    }

    for (const cp of Object.values(manifest.places)) {
      if (!visiblePlaceIds.has(cp.placeId)) continue;
      if (!baseMaps.some((m) => m.id === cp.mapId)) {
        baseMaps.push({
          id: cp.mapId,
          kernelPlaceId: cp.placeId,
          label: cp.label,
          shortLabel: cp.shortLabel,
          icon: cp.icon || "🗺️",
          ...(cp.regionId ? { regionId: cp.regionId } : {}),
          unlocked: true,
        });
      }
    }

    for (const rp of visiblePlaces) {
      if (!safePid || !rp.placeId.startsWith("residence-")) continue;
      if (!baseMaps.some((m) => m.id === rp.placeId)) {
        baseMaps.push({
          id: rp.placeId,
          kernelPlaceId: rp.placeId,
          label: rp.name,
          shortLabel: rp.name.slice(0, 12),
          icon: "🏡",
          regionId: rp.regionId || "town",
          scope: "residence",
          unlocked: true,
        });
      }
    }

    for (const vp of visiblePlaces) {
      const fb = WORLD_SCENE_TEMPLATE_FALLBACKS[vp.placeId];
      if (!fb || baseMaps.some((m) => m.id === vp.placeId)) continue;
      baseMaps.push({
        id: vp.placeId,
        kernelPlaceId: vp.placeId,
        label: vp.name,
        shortLabel: vp.name.slice(0, 12),
        icon: fb.icon,
        regionId: vp.regionId || fb.regionId,
        unlocked: true,
      });
    }

    const matchedCustomPlace = Object.values(manifest.places).find((p) => p.mapId === mapId);
    const requestedFallback = !matchedCustomPlace ? WORLD_SCENE_TEMPLATE_FALLBACKS[mapId] : undefined;
    if (requestedFallback && !baseMaps.some((m) => m.id === mapId)) {
      const dbPlace = store.getPlace(mapId);
      const label = dbPlace?.name || requestedFallback.defaultName;
      baseMaps.push({
        id: mapId,
        kernelPlaceId: mapId,
        label,
        shortLabel: label.slice(0, 12),
        icon: requestedFallback.icon,
        regionId: dbPlace?.regionId || requestedFallback.regionId,
        unlocked: true,
      });
    }

    const mapsIndex = { ...rawMapsIndex, maps: baseMaps };
    const residencePlace = mapId.startsWith("residence-") ? store.getPlace(mapId) : null;

    const allowedBuiltinIds = new Set(
      rawIndexMaps
        .filter((m) => m && typeof m.id === "string" && !m.template && m.id !== "cottage")
        .map((m) => m.id!)
        .filter(Boolean),
    );

    let scene: Record<string, unknown>;
    let background: Record<string, unknown>;
    const furniture: unknown[] = [];

    if (residencePlace) {
      const cottageDir = path.join(realAssetsRoot, "maps", "cottage");
      const scenePath = path.join(cottageDir, "scene.json");
      const backgroundPath = path.join(cottageDir, "background.json");
      if (!fs.existsSync(scenePath) || !fs.existsSync(backgroundPath)) {
        return { status: 404, body: { ok: false, error: "Cottage template not found." } };
      }
      scene = readJsonFile<Record<string, unknown>>(scenePath);
      scene.id = mapId;
      scene.name = { zh: residencePlace.name };
      background = readJsonFile<Record<string, unknown>>(backgroundPath);
      const furnitureIds = Array.isArray(scene.furniture) ? scene.furniture : [];
      for (const fid of furnitureIds) {
        if (typeof fid !== "string" || !WORLD_SCENE_FURNITURE_ID_RE.test(fid)) continue;
        const fPath = path.join(cottageDir, "furniture", `${fid}.json`);
        if (fs.existsSync(fPath)) {
          furniture.push(readJsonFile(fPath));
        }
      }
    } else if (allowedBuiltinIds.has(mapId)) {
      const mapDir = path.join(realAssetsRoot, "maps", mapId);
      const scenePath = path.join(mapDir, "scene.json");
      const backgroundPath = path.join(mapDir, "background.json");
      if (!fs.existsSync(scenePath) || !fs.existsSync(backgroundPath)) {
        return { status: 404, body: { ok: false, error: `Map '${mapId}' not found.` } };
      }
      const realMapDir = fs.realpathSync(mapDir);
      if (!realMapDir.startsWith(realAssetsRoot + path.sep)) {
        return { status: 403, body: { ok: false, error: "Forbidden map directory." } };
      }
      scene = readJsonFile<Record<string, unknown>>(scenePath);
      background = readJsonFile<Record<string, unknown>>(backgroundPath);
      const furnitureIds = Array.isArray(scene.furniture) ? scene.furniture : [];
      for (const fid of furnitureIds) {
        if (typeof fid !== "string" || !WORLD_SCENE_FURNITURE_ID_RE.test(fid)) continue;
        const fPath = path.join(mapDir, "furniture", `${fid}.json`);
        if (fs.existsSync(fPath)) {
          furniture.push(readJsonFile(fPath));
        }
      }
    } else if (matchedCustomPlace) {
      const w = matchedCustomPlace.width || 1000;
      const h = matchedCustomPlace.height || 563;
      const hasBg = Boolean(matchedCustomPlace.bgFile);
      const placeKind = (matchedCustomPlace.kind || store.getPlace(matchedCustomPlace.placeId)?.kind || "outdoor").toLowerCase();
      const isOutdoor = !["room", "indoor", "home", "shop"].includes(placeKind);
      const fList: string[] = [];
      if (hasBg) fList.push(`custom_bg_${matchedCustomPlace.mapId}`);
      if (isOutdoor) fList.push(`custom_weather_${matchedCustomPlace.mapId}`);
      scene = {
        id: matchedCustomPlace.mapId,
        name: { zh: matchedCustomPlace.label },
        isOutdoor,
        ...(!isOutdoor ? { roomLight: { mode: "prop", prop: "customRoomLight" } } : {}),
        room: {
          cols: 12,
          rows: 10,
          wallHeight: 260,
          canvas: [w, h],
          margin: { x: 24, top: 4 },
          projection: 0.375,
          camera: { mode: "fixed" },
        },
        spots: {
          center: { fx: 6.0, fy: 5.8 },
        },
        furniture: fList,
        controls: [
          ...(!isOutdoor
            ? [
                {
                  kind: "toggle",
                  key: "customRoomLight",
                  label: { zh: "室内灯", en: "Room light" },
                  variants: {
                    on: { zh: "💡 室内灯：开", en: "Light on" },
                    off: { zh: "🌙 室内灯：已熄灯", en: "Lights off" },
                  },
                },
              ]
            : []),
          { kind: "reset", label: { zh: "回到中间", en: "Back to centre" } },
        ],
        characterHeight: 190,
      };
      background = hasBg ? { layers: [] } : { layers: [{ preset: "floor", z: -100 }] };
      if (hasBg) {
        furniture.push({
          id: `custom_bg_${matchedCustomPlace.mapId}`,
          name: { zh: matchedCustomPlace.label },
          type: "surface",
          parts: [
            {
              id: "backdrop",
              z: -100,
              sprite: { src: matchedCustomPlace.bgFile, rect: [0, 0, w, h] },
            },
          ],
        });
      }
      if (isOutdoor) {
        furniture.push({
          id: `custom_weather_${matchedCustomPlace.mapId}`,
          name: { zh: "四季天气", en: "Seasonal Weather" },
          type: "decor",
          parts: [{ id: "fx", z: 160, preset: "garden_weather" }],
          locked: true,
        });
      }
    } else if (requestedFallback) {
      const templateDir = path.join(realAssetsRoot, "maps", requestedFallback.templateMapId);
      const scenePath = path.join(templateDir, "scene.json");
      const backgroundPath = path.join(templateDir, "background.json");
      if (!fs.existsSync(scenePath) || !fs.existsSync(backgroundPath)) {
        return { status: 404, body: { ok: false, error: `Template '${requestedFallback.templateMapId}' not found.` } };
      }
      const realTemplateDir = fs.realpathSync(templateDir);
      if (!realTemplateDir.startsWith(realAssetsRoot + path.sep)) {
        return { status: 403, body: { ok: false, error: "Forbidden template directory." } };
      }
      const dbPlace = store.getPlace(mapId);
      scene = readJsonFile<Record<string, unknown>>(scenePath);
      scene.id = mapId;
      scene.name = { zh: dbPlace?.name || requestedFallback.defaultName };
      if (requestedFallback.isOutdoor !== undefined && scene.isOutdoor === undefined) {
        scene.isOutdoor = requestedFallback.isOutdoor;
      }
      const rawControls = Array.isArray(scene.controls) ? scene.controls : [];
      const cleanedControls = rawControls
        .filter((ctrl) => {
          if (!ctrl || typeof ctrl !== "object") return false;
          return (ctrl as { kind?: unknown }).kind !== "kernel_interact";
        })
        .map((ctrl) => {
          const c = ctrl as Record<string, unknown>;
          if (c.kind === "toggle" && c.key === "customRoomLight") {
            return {
              kind: "toggle",
              key: "customRoomLight",
              label: { zh: "室内灯", en: "Room light" },
              variants: {
                on: { zh: "💡 室内暖灯：开", en: "Light on" },
                off: { zh: "🌙 室内暖灯：熄灯", en: "Lights off" },
              },
            };
          }
          return ctrl;
        });
      const realObjects = store
        .listObjects(mapId, safePid ? { personaId: safePid } : undefined)
        .filter((obj) => !obj.projectionOnly);
      const dynamicObjectControls = realObjects.map((obj) => ({
        kind: "kernel_interact",
        objectId: obj.objectId,
        label: { zh: obj.name },
      }));
      const resetIdx = cleanedControls.findIndex(
        (ctrl) => ctrl && typeof ctrl === "object" && (ctrl as { kind?: unknown }).kind === "reset",
      );
      if (resetIdx >= 0) {
        cleanedControls.splice(resetIdx, 0, ...dynamicObjectControls);
      } else {
        cleanedControls.push(...dynamicObjectControls);
      }
      scene.controls = cleanedControls;
      background = readJsonFile<Record<string, unknown>>(backgroundPath);
      const furnitureIds = Array.isArray(scene.furniture) ? scene.furniture : [];
      for (const fid of furnitureIds) {
        if (typeof fid !== "string" || !WORLD_SCENE_FURNITURE_ID_RE.test(fid)) continue;
        const fPath = path.join(templateDir, "furniture", `${fid}.json`);
        if (fs.existsSync(fPath)) {
          furniture.push(readJsonFile(fPath));
        }
      }
    } else {
      return { status: 404, body: { ok: false, error: `Map '${mapId}' not in index.` } };
    }

    const targetKernelPlaceId =
      residencePlace?.placeId ||
      matchedCustomPlace?.placeId ||
      baseMaps.find((m) => m.id === mapId)?.kernelPlaceId ||
      (requestedFallback ? mapId : "");
    for (const co of Object.values(manifest.objects)) {
      if (co.mapId === mapId || (targetKernelPlaceId && co.placeId === targetKernelPlaceId)) {
        furniture.push({
          id: co.furnitureId,
          name: { zh: co.name },
          type: "furniture",
          parts: [
            {
              id: "body",
              z: co.z || 95,
              sprite: { src: co.spriteFile, rect: co.rect },
            },
          ],
          click: { type: "kernel_interact", objectId: co.objectId },
        });
      }
    }

    const packDir = path.join(realAssetsRoot, "packs", "bigfish-adult");
    const petPath = path.join(packDir, "pet.json");
    const animationsPath = path.join(packDir, "animations.json");
    const pet = (fs.existsSync(petPath) ? readJsonFile<Record<string, any>>(petPath) : null) || { assets: {} };
    const animations = fs.existsSync(animationsPath) ? readJsonFile(animationsPath) : [];

    const actionsDir = path.join(packDir, "actions");
    const actions: Record<string, unknown> = {};
    if (fs.existsSync(actionsDir)) {
      try {
        if (fs.statSync(actionsDir).isDirectory()) {
          for (const entry of fs.readdirSync(actionsDir).sort()) {
            if (!entry.endsWith(".json") || entry === "index.json") continue;
            const actionId = entry.slice(0, -".json".length);
            actions[actionId] = readJsonFile(path.join(actionsDir, entry));
          }
        }
      } catch {
        // ignore actions directory read errors
      }
    }

    pet.assets = pet.assets || {};
    for (const ca of Object.values(manifest.actions)) {
      pet.assets[ca.assetKey] = {
        path: ca.spriteFile,
        width: ca.width || 320,
        height: ca.height || 360,
      };
      actions[ca.animId] = {
        id: ca.animId,
        name: ca.title,
        tags: [ca.animId, ca.actionId],
        asset: ca.assetKey,
        cell: [ca.width || 320, ca.height || 360],
        frames: [{ asset: ca.assetKey, rect: [0, 0, ca.width || 320, ca.height || 360], durationMs: 4000 }],
        loop: true,
      };
    }

    const placeThumbs: Record<string, string> = {
      "home-living-room": "thumb-living.png",
      "study-desk": "thumb-bedroom.png",
      balcony: "thumb-garden.png",
      kitchen: "thumb-kitchen.png",
      "lighthouse-square": "thumb-lighthouse-square.png",
      bookshop: "thumb-bookshop.png",
      "seaside-pier": "thumb-seaside-pier.png",
      "snow-observatory": "thumb-snow-observatory.png",
      "meadow-greenhouse": "thumb-meadow-greenhouse.png",
      "forest-station": "thumb-forest-station.png",
      "cat-cafe": "thumb-cat-cafe.png",
      "midnight-bakery": "thumb-midnight-bakery.png",
      "corner-market": WORLD_SCENE_TEMPLATE_FALLBACKS["corner-market"].thumb,
      "town-park": WORLD_SCENE_TEMPLATE_FALLBACKS["town-park"].thumb,
      "seaside-cafe": WORLD_SCENE_TEMPLATE_FALLBACKS["seaside-cafe"].thumb,
      cottage: "thumb-cottage.png",
    };
    for (const vp of visiblePlaces) {
      if (vp.placeId.startsWith("residence-")) {
        placeThumbs[vp.placeId] = "thumb-cottage.png";
      }
    }
    if (residencePlace) {
      placeThumbs[residencePlace.placeId] = "thumb-cottage.png";
    }
    for (const cp of Object.values(manifest.places)) {
      const thumb = cp.thumbFile || cp.bgFile;
      if (thumb) {
        placeThumbs[cp.placeId] = thumb;
      }
    }

    const sceneNowMs = Date.now();
    const sceneDb = getKernelDb(store);
    const scenePresenceRows = readAllPresenceRowsReadOnly(store);
    const scenePersonas = listPersonas(personasDir);
    const sceneTargetPlaceId = targetKernelPlaceId || targetPresetPlaceId;
    const sceneTargetPlace = store.getPlace(sceneTargetPlaceId) ?? targetPlace;
    const actorsInPlace: WorldSceneActorInPlace[] = [];

    if (sceneTargetPlace && isPublicSocialPlaceForView(sceneTargetPlace)) {
      for (const p of scenePersonas) {
        const row = scenePresenceRows.get(p.id);
        if (!row) continue;
        const disabledMarker = fs.existsSync(
          path.join(getAgentStateDir(p.id, globalCfg), ".ema_disabled"),
        );
        const enabled = Boolean(row.enabled) && !disabledMarker;
        if (!enabled) continue;
        const locId = String(row.current_location_id);
        if (locId !== sceneTargetPlace.placeId) continue;
        const bubble = readRecentPublicSpeakBubble(sceneDb, sceneTargetPlace.placeId, p.id, sceneNowMs);
        actorsInPlace.push({
          personaId: p.id,
          name: p.fullName || p.name || p.id,
          posture: String(row.posture),
          currentLocationId: locId,
          ...(bubble ? { bubbleText: bubble.text, bubbleAt: bubble.createdAt } : {}),
        });
      }
    } else if (
      sceneTargetPlace &&
      !sceneTargetPlace.isPrivate &&
      sceneTargetPlace.scope === "residence" &&
      safePid
    ) {
      const residenceOwner =
        sceneTargetPlace.ownerPersonaId ||
        (sceneTargetPlace.placeId.startsWith("residence-")
          ? sceneTargetPlace.placeId.slice("residence-".length)
          : "atori");
      if (safePid === residenceOwner) {
        const ownerPersona = scenePersonas.find((p) => p.id === safePid);
        const row = scenePresenceRows.get(safePid);
        const disabledMarker = fs.existsSync(
          path.join(getAgentStateDir(safePid, globalCfg), ".ema_disabled"),
        );
        const enabled = row ? Boolean(row.enabled) && !disabledMarker : false;
        if (row && enabled) {
          const locId = String(row.current_location_id);
          const matchesPlace =
            sceneTargetPlace.placeId === "home-living-room"
              ? locId === "home-living-room" || locId === "kitchen"
              : locId === sceneTargetPlace.placeId;
          if (matchesPlace) {
            actorsInPlace.push({
              personaId: safePid,
              name: ownerPersona?.fullName || ownerPersona?.name || safePid,
              posture: String(row.posture),
              currentLocationId: locId,
            });
          }
        }
      }
    }

    store.expireDueWorldEvents(sceneNowMs);
    const sceneActiveWorldEvents = store
      .listWorldEvents({ status: "active", activeAtMs: sceneNowMs, limit: 50 })
      .filter(
        (evt) =>
          (evt.scope === "public" || evt.scope === "shared_town") &&
          (evt.eventKind === "weather_gust" ||
            (sceneTargetPlaceId && evt.placeId === sceneTargetPlaceId)),
      );

    return {
      status: 200,
      body: {
        ok: true,
        mapsIndex,
        mapId,
        scene,
        background,
        furniture,
        pet,
        animations,
        actions,
        placeThumbs,
        characterThumb: "thumb-atori-pin.png",
        customActions: store.listCustomActions(),
        actorsInPlace,
        activeWorldEvents: sceneActiveWorldEvents,
        ...(safePid
          ? {
              personaId: safePid,
              needs: store.getActorNeeds(safePid, sceneNowMs),
              socialContext: store.getSocialSnapshot(safePid, sceneNowMs),
            }
          : {
              personaId: null,
              needs: null,
              socialContext: null,
            }),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/move-to") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      targetLocationId?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) return { status: 400, body: { ok: false, error: "personaId is required." } };
    const targetLocationId =
      typeof body.targetLocationId === "string" ? body.targetLocationId.trim() : "";
    if (!targetLocationId) {
      return { status: 400, body: { ok: false, error: "targetLocationId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const initialSnapshot = store.getSnapshot(safePid);
    if (!initialSnapshot.presence.enabled) {
      return {
        status: 409,
        body: {
          ok: false,
          error: "ACTOR_DISABLED_FAIL_CLOSED",
          reasonCode: "ACTOR_DISABLED_FAIL_CLOSED",
          authorityDelta: 0,
          snapshot: initialSnapshot,
        },
      };
    }
    if (initialSnapshot.presence.posture === "sleeping") {
      return {
        status: 409,
        body: {
          ok: false,
          error: "ACTOR_SLEEPING_LOCKED",
          reasonCode: "ACTOR_SLEEPING_LOCKED",
          authorityDelta: 0,
          snapshot: initialSnapshot,
        },
      };
    }

    const publicPlaces = store.listPlaces({ personaId: safePid });
    const placeMap = new Map(publicPlaces.map((p) => [p.placeId, p]));
    if (!placeMap.has(targetLocationId)) {
      return {
        status: 403,
        body: {
          ok: false,
          error: "FORBIDDEN_OR_UNKNOWN_TARGET",
          reasonCode: "FORBIDDEN_OR_UNKNOWN_TARGET",
          authorityDelta: 0,
          snapshot: initialSnapshot,
        },
      };
    }

    const startLocationId = initialSnapshot.presence.currentLocationId;
    if (startLocationId === targetLocationId) {
      return {
        status: 200,
        body: {
          ok: true,
          alreadyThere: true,
          receipts: [],
          snapshot: initialSnapshot,
        },
      };
    }

    const visited = new Set<string>([startLocationId]);
    const parent = new Map<string, string>();
    const queue: string[] = [startLocationId];
    let found = false;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur === targetLocationId) {
        found = true;
        break;
      }
      const place = placeMap.get(cur);
      if (!place) continue;
      for (const nextId of place.connections) {
        if (!placeMap.has(nextId) || visited.has(nextId)) continue;
        visited.add(nextId);
        parent.set(nextId, cur);
        queue.push(nextId);
      }
    }

    if (!found) {
      return {
        status: 409,
        body: {
          ok: false,
          error: "NO_PATH_TO_TARGET",
          reasonCode: "NO_PATH_TO_TARGET",
          authorityDelta: 0,
          snapshot: initialSnapshot,
        },
      };
    }

    const hops: string[] = [];
    let curr: string | undefined = targetLocationId;
    while (curr && curr !== startLocationId) {
      hops.push(curr);
      curr = parent.get(curr);
    }
    hops.reverse();

    const batchId = crypto.randomUUID();
    let expectedFactToken = initialSnapshot.presence.factToken;
    const receipts = [];
    for (let i = 0; i < hops.length; i++) {
      const hop = hops[i]!;
      const receipt = store.submitIntent({
        personaId: safePid,
        actionId: `move:${hop}`,
        targetLocationId: hop,
        idempotencyKey: `move-to:${safePid}:${batchId}:${i}:${hop}`,
        expectedFactToken,
      });
      receipts.push(receipt);
      if (!receipt.accepted) {
        return {
          status: 409,
          body: {
            ok: false,
            error: receipt.reasonCode,
            reasonCode: receipt.reasonCode,
            authorityDelta: 0,
            path: hops,
            receipts,
            snapshot: store.getSnapshot(safePid),
          },
        };
      }
      expectedFactToken = receipt.factToken;
    }

    return {
      status: 200,
      body: {
        ok: true,
        path: hops,
        receipts,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  // ---- Dynamic World Expansion with Auto Penguin t2i Texture Generation ----
  if (req.method === "POST" && routePath === "/kernel/places") {
    const body = (req.body || {}) as {
      placeId?: string;
      name?: string;
      kind?: string;
      description?: string;
      connections?: string[];
      regionId?: string;
      slotId?: string;
      autoGenerateAsset?: boolean;
      personaId?: string;
      id?: string;
    };
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      return { status: 400, body: { ok: false, error: "name is required." } };
    }
    const rawPlaceId = typeof body.placeId === "string" && body.placeId.trim()
      ? body.placeId.trim()
      : slugifyAssetId(name, "place");
    if (!/^[a-z0-9-]+$/.test(rawPlaceId)) {
      return { status: 400, body: { ok: false, error: "Invalid placeId: must match /^[a-z0-9-]+$/." } };
    }
    const existingPlace = store.getPlace(rawPlaceId);
    if (existingPlace?.isPrivate || rawPlaceId === "private-storage") {
      return { status: 403, body: { ok: false, error: "FORBIDDEN_PRIVATE_PLACE" } };
    }
    const mapId = slugifyAssetId(rawPlaceId, "place");
    const placeId = rawPlaceId;
    const rawRegionId = typeof body.regionId === "string" ? body.regionId.trim() : "";
    const rawSlotId = typeof body.slotId === "string" ? body.slotId.trim() : "";
    const region = rawRegionId ? store.listRegions().find((r) => r.regionId === rawRegionId) : undefined;
    const effectiveRegionId = region?.regionId ?? (rawRegionId ? (rawRegionId as WorldRegionId) : undefined);
    const description = (typeof body.description === "string" && body.description.trim()) || `温柔舒适的新地点「${name}」。`;
    const place = store.upsertPlace({
      placeId,
      name,
      kind: typeof body.kind === "string" ? body.kind.trim() : "outdoor",
      description,
      connections: Array.isArray(body.connections) ? body.connections : ["home-living-room"],
      ...(effectiveRegionId ? { regionId: effectiveRegionId } : {}),
      ...(rawSlotId ? { slotId: rawSlotId } : {}),
    });
    const personaId = resolveTargetPersonaId(body.personaId || body.id, personasDir);

    let assetGen: Record<string, unknown> = { generated: false, skippedReason: "auto_disabled_by_request" };
    if (body.autoGenerateAsset !== false) {
      assetGen = await generateAndRegisterWorldAsset({
        kind: "place",
        entityId: place.placeId,
        mapId,
        placeKind: place.kind,
        ...(effectiveRegionId ? { regionId: effectiveRegionId } : {}),
        ...(rawSlotId ? { slotId: rawSlotId } : {}),
        ...(region?.stylePromptPrefix ? { regionStylePrefix: region.stylePromptPrefix } : {}),
        title: place.name,
        description: place.description,
        personaId: personaId || undefined,
        personasDir,
        globalCfg,
        runtime,
      }) as unknown as Record<string, unknown>;
    }
    if (!assetGen.generated) {
      await registerCustomPlaceInManifest({
        placeId: place.placeId,
        mapId,
        kind: place.kind,
        ...(effectiveRegionId ? { regionId: effectiveRegionId } : {}),
        ...(rawSlotId ? { slotId: rawSlotId } : {}),
        label: place.name,
        globalCfg,
      });
    }
    const snapshot = personaId ? store.getSnapshot(personaId) : null;
    return {
      status: 200,
      body: {
        ok: true,
        place,
        mapId,
        assetGen,
        snapshot,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/topology") {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return { status: 400, body: { ok: false, error: "Request body must be a JSON object." } };
    }
    const body = req.body as Record<string, unknown>;
    if (body.personaId !== undefined && typeof body.personaId !== "string") {
      return { status: 400, body: { ok: false, error: "personaId must be a string." } };
    }
    if (body.id !== undefined && typeof body.id !== "string") {
      return { status: 400, body: { ok: false, error: "id must be a string." } };
    }
    if (body.resetLayout !== undefined && typeof body.resetLayout !== "boolean") {
      return { status: 400, body: { ok: false, error: "resetLayout must be a boolean." } };
    }

    const parsePairParam = (val: unknown): [string, string] | null => {
      if (
        !Array.isArray(val) ||
        val.length !== 2 ||
        typeof val[0] !== "string" ||
        typeof val[1] !== "string" ||
        !val[0].trim() ||
        !val[1].trim()
      ) {
        return null;
      }
      return [val[0].trim(), val[1].trim()];
    };

    let connect: [string, string] | undefined;
    if (body.connect !== undefined) {
      const parsed = parsePairParam(body.connect);
      if (!parsed) {
        return {
          status: 400,
          body: { ok: false, error: "connect must be a 2-tuple of non-empty placeId strings." },
        };
      }
      connect = parsed;
    }

    let disconnect: [string, string] | undefined;
    if (body.disconnect !== undefined) {
      const parsed = parsePairParam(body.disconnect);
      if (!parsed) {
        return {
          status: 400,
          body: { ok: false, error: "disconnect must be a 2-tuple of non-empty placeId strings." },
        };
      }
      disconnect = parsed;
    }

    let positions: Record<string, [number, number]> | undefined;
    if (body.positions !== undefined) {
      if (!body.positions || typeof body.positions !== "object" || Array.isArray(body.positions)) {
        return {
          status: 400,
          body: { ok: false, error: "positions must be an object mapping placeId to [x, y]." },
        };
      }
      positions = Object.create(null) as Record<string, [number, number]>;
      for (const [rawPid, coords] of Object.entries(body.positions as Record<string, unknown>)) {
        const pid = rawPid.trim();
        if (
          !pid ||
          !Array.isArray(coords) ||
          coords.length !== 2 ||
          typeof coords[0] !== "number" ||
          !Number.isFinite(coords[0]) ||
          typeof coords[1] !== "number" ||
          !Number.isFinite(coords[1])
        ) {
          return {
            status: 400,
            body: {
              ok: false,
              error: `Invalid coordinates for place '${rawPid}'; expected finite [x, y].`,
            },
          };
        }
        Object.defineProperty(positions, pid, {
          value: [coords[0], coords[1]],
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }

    let safePid: string | null = null;
    try {
      const rawPid =
        (typeof body.personaId === "string" && body.personaId.trim()) ||
        (typeof body.id === "string" && body.id.trim()) ||
        "";
      const resolved = resolveTargetPersonaId(rawPid, personasDir);
      if (resolved) {
        safePid = assertSafeId(resolved, "personaId");
      }
    } catch (err) {
      return { status: 400, body: { ok: false, error: toErrorMessage(err) } };
    }

    try {
      const result = store.updateWorldTopology({
        connect,
        disconnect,
        positions,
        resetLayout: body.resetLayout === true,
      });
      const snapshot = safePid ? store.getSnapshot(safePid) : null;
      return {
        status: 200,
        body: {
          ok: true,
          places: result.places,
          minimapLayout: result.minimapLayout,
          snapshot,
        },
      };
    } catch (err) {
      const msg = toErrorMessage(err);
      if (msg === "FORBIDDEN_PRIVATE_PLACE") {
        return { status: 403, body: { ok: false, error: msg } };
      }
      if (msg === "UNKNOWN_PLACE") {
        return { status: 404, body: { ok: false, error: msg } };
      }
      return { status: 400, body: { ok: false, error: msg } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/objects") {
    const body = (req.body || {}) as {
      objectId?: string;
      placeId?: string;
      mapId?: string;
      name?: string;
      description?: string;
      stateText?: string;
      autoGenerateAsset?: boolean;
      personaId?: string;
      id?: string;
    };
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const placeId = typeof body.placeId === "string" ? body.placeId.trim() : "";
    if (!name || !placeId) {
      return { status: 400, body: { ok: false, error: "name and placeId are required." } };
    }
    const rawObjId = typeof body.objectId === "string" && body.objectId.trim()
      ? body.objectId.trim()
      : `obj:${slugifyAssetId(name, "obj")}`;
    const objectId = rawObjId.startsWith("obj:") ? rawObjId : `obj:${rawObjId}`;
    const description = (typeof body.description === "string" && body.description.trim()) || `放置在场景中的「${name}」。`;

    let obj;
    try {
      obj = store.upsertObject({
        objectId,
        placeId,
        name,
        description,
        stateText: typeof body.stateText === "string" ? body.stateText : undefined,
      });
    } catch (err) {
      return { status: 400, body: { ok: false, error: toErrorMessage(err) } };
    }

    const placeToMap: Record<string, string> = {
      "home-living-room": "living",
      "study-desk": "bedroom",
      "balcony": "garden",
      "lighthouse-square": "lighthouse-square",
      "bookshop": "bookshop",
      "corner-market": "corner-market",
      "town-park": "town-park",
      "seaside-cafe": "seaside-cafe",
    };
    const customManifest = loadCustomWorldManifest(resolveCustomAssetsRoot(globalCfg));
    const resolvedMapId =
      (typeof body.mapId === "string" && body.mapId.trim()) ||
      customManifest.places[placeId]?.mapId ||
      placeToMap[placeId] ||
      slugifyAssetId(placeId, "place");

    const personaId = resolveTargetPersonaId(body.personaId || body.id, personasDir);
    let assetGen: Record<string, unknown> = { generated: false, skippedReason: "auto_disabled_by_request" };
    if (body.autoGenerateAsset !== false) {
      assetGen = await generateAndRegisterWorldAsset({
        kind: "object",
        entityId: obj.objectId,
        placeId: obj.placeId,
        mapId: resolvedMapId,
        title: obj.name,
        description: obj.description,
        personaId: personaId || undefined,
        personasDir,
        globalCfg,
        runtime,
      }) as unknown as Record<string, unknown>;
    }
    const snapshot = personaId ? store.getSnapshot(personaId) : null;
    return {
      status: 200,
      body: {
        ok: true,
        object: obj,
        mapId: resolvedMapId,
        assetGen,
        snapshot,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/actions") {
    const body = (req.body || {}) as {
      actionId?: string;
      title?: string;
      posture?: "idle" | "reading" | "resting" | "walking" | "organizing";
      allowedLocations?: string[];
      description?: string;
      autoGenerateAsset?: boolean;
      personaId?: string;
      id?: string;
    };
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) {
      return { status: 400, body: { ok: false, error: "title is required." } };
    }
    const rawId = typeof body.actionId === "string" && body.actionId.trim()
      ? body.actionId.trim()
      : slugifyAssetId(title, "act");
    const actionId = rawId.startsWith("action:") ? rawId : `action:${rawId}`;
    const animId = slugifyAssetId(actionId.replace(/^action:/, ""), "act").replace(/-/g, "_");
    const action = store.upsertCustomAction({
      actionId,
      title,
      posture: body.posture || "idle",
      allowedLocations: Array.isArray(body.allowedLocations) ? body.allowedLocations : undefined,
      animId,
    });
    const personaId = resolveTargetPersonaId(body.personaId || body.id, personasDir);
    let assetGen: Record<string, unknown> = { generated: false, skippedReason: "auto_disabled_by_request" };
    if (body.autoGenerateAsset !== false) {
      assetGen = await generateAndRegisterWorldAsset({
        kind: "action",
        entityId: action.actionId,
        title: action.title,
        description: typeof body.description === "string" ? body.description : undefined,
        posture: action.posture,
        personaId: personaId || undefined,
        personasDir,
        globalCfg,
        runtime,
      }) as unknown as Record<string, unknown>;
    }
    const snapshot = personaId ? store.getSnapshot(personaId) : null;
    return {
      status: 200,
      body: {
        ok: true,
        action,
        assetGen,
        snapshot,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/assets/generate") {
    const body = (req.body || {}) as {
      kind?: "place" | "object" | "action";
      entityId?: string;
      title?: string;
      description?: string;
      placeId?: string;
      mapId?: string;
      posture?: string;
      personaId?: string;
      id?: string;
    };
    if (body.kind !== "place" && body.kind !== "object" && body.kind !== "action") {
      return { status: 400, body: { ok: false, error: "kind must be 'place', 'object', or 'action'." } };
    }
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const entityId = typeof body.entityId === "string" ? body.entityId.trim() : "";
    if (!title || !entityId) {
      return { status: 400, body: { ok: false, error: "entityId and title are required." } };
    }
    const personaId = resolveTargetPersonaId(body.personaId || body.id, personasDir);
    const assetGen = await generateAndRegisterWorldAsset({
      kind: body.kind,
      entityId,
      title,
      description: body.description,
      placeId: body.placeId,
      mapId: body.mapId,
      posture: body.posture,
      personaId: personaId || undefined,
      personasDir,
      globalCfg,
      runtime,
    });
    return {
      status: assetGen.generated ? 200 : 409,
      body: {
        ok: assetGen.generated,
        ...assetGen,
      },
    };
  }

  // ---- Sleep Schedule & Automatic Dream/Bedtime Sync ----
  if (req.method === "GET" && routePath === "/kernel/sleep-schedule") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { ok: false, error: "personaId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const policy = resolveEffectivePersonaSleepPolicy(safePid, globalCfg);
    const nowMs = Date.now();
    const { minuteOfDay } = getLocalTimeParts(nowMs, policy.timeZone);
    const isInQuietHours = isMinuteInQuietHours(
      minuteOfDay,
      policy.quietHoursStartMinute,
      policy.quietHoursEndMinute,
    );
    const presence = store.ensurePresence(safePid);
    const explicitOverride = hasExplicitSleepOverride(safePid, globalCfg);
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        quietHoursStartMinute: policy.quietHoursStartMinute,
        quietHoursEndMinute: policy.quietHoursEndMinute,
        timeZone: policy.timeZone,
        isInQuietHours,
        hasExplicitOverride: explicitOverride,
        autonomousSleep: !explicitOverride,
        posture: presence.posture,
        currentLocationId: presence.currentLocationId,
        needs: store.getActorNeeds(safePid, nowMs),
        lastSleepDreamDay: store.getMeta(`sleep_dream_day:${safePid}`),
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/sleep-schedule") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      quietHoursStartMinute?: number;
      quietHoursEndMinute?: number;
      timeZone?: string;
      applyNow?: boolean;
      clearOverride?: boolean;
      mode?: string;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) {
      return { status: 400, body: { ok: false, error: "personaId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const presenceBefore = store.ensurePresence(safePid);
    const disabledMarkerPath = path.join(getAgentStateDir(safePid, globalCfg), ".ema_disabled");
    if (!presenceBefore.enabled || fs.existsSync(disabledMarkerPath)) {
      return {
        status: 409,
        body: {
          ok: false,
          error: "ACTOR_DISABLED_FAIL_CLOSED",
          reasonCode: "ACTOR_DISABLED_FAIL_CLOSED",
          snapshot: store.getSnapshot(safePid),
        },
      };
    }
    if (body.clearOverride === true || body.mode === "autonomous") {
      store.setMeta(`sleep_schedule:${safePid}`, "");
      const activeSched = getActiveActivityScheduler(safePid);
      if (activeSched) {
        activeSched.updatePolicy(
          {
            quietHoursStartMinute: DEFAULT_QUIET_POLICY.quietHoursStartMinute,
            quietHoursEndMinute: DEFAULT_QUIET_POLICY.quietHoursEndMinute,
            timeZone: DEFAULT_QUIET_POLICY.timeZone,
          },
          { emitTransition: false },
        );
      }
      const explicitOverride = hasExplicitSleepOverride(safePid, globalCfg);
      return {
        status: 200,
        body: {
          ok: true,
          personaId: safePid,
          autonomousSleep: !explicitOverride,
          hasExplicitOverride: explicitOverride,
          snapshot: store.getSnapshot(safePid),
        },
      };
    }
    const prevPolicy = resolveEffectivePersonaSleepPolicy(safePid, globalCfg);
    const nextStart =
      typeof body.quietHoursStartMinute === "number"
        ? Math.round(body.quietHoursStartMinute)
        : prevPolicy.quietHoursStartMinute;
    const nextEnd =
      typeof body.quietHoursEndMinute === "number"
        ? Math.round(body.quietHoursEndMinute)
        : prevPolicy.quietHoursEndMinute;
    let validated;
    try {
      validated = validateQuietPolicyConfig({
        ...prevPolicy,
        quietHoursStartMinute: nextStart,
        quietHoursEndMinute: nextEnd,
        ...(typeof body.timeZone === "string" && body.timeZone.trim()
          ? { timeZone: body.timeZone.trim() }
          : {}),
      });
    } catch (err) {
      return { status: 400, body: { ok: false, error: toErrorMessage(err) } };
    }

    store.setMeta(
      `sleep_schedule:${safePid}`,
      JSON.stringify({
        quietHoursStartMinute: validated.quietHoursStartMinute,
        quietHoursEndMinute: validated.quietHoursEndMinute,
        timeZone: validated.timeZone,
      }),
    );

    const activeSched = getActiveActivityScheduler(safePid);
    if (activeSched) {
      activeSched.updatePolicy(
        {
          quietHoursStartMinute: validated.quietHoursStartMinute,
          quietHoursEndMinute: validated.quietHoursEndMinute,
          timeZone: validated.timeZone,
        },
        { emitTransition: false },
      );
    }

    const nowMs = Date.now();
    const { minuteOfDay } = getLocalTimeParts(nowMs, validated.timeZone);
    const isInQuietHours = isMinuteInQuietHours(
      minuteOfDay,
      validated.quietHoursStartMinute,
      validated.quietHoursEndMinute,
    );

    let sleepTransition: Record<string, unknown> | null = null;
    if (body.applyNow !== false) {
      sleepTransition = await syncActorSleepScheduleTransition(safePid, {
        inQuietHours: isInQuietHours,
        nowMs,
        globalCfg,
        personasDir,
      }) as unknown as Record<string, unknown>;
    }

    const explicitOverride = hasExplicitSleepOverride(safePid, globalCfg);
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        quietHoursStartMinute: validated.quietHoursStartMinute,
        quietHoursEndMinute: validated.quietHoursEndMinute,
        timeZone: validated.timeZone,
        isInQuietHours,
        hasExplicitOverride: explicitOverride,
        autonomousSleep: !explicitOverride,
        sleepTransition,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }


  // ---- Autonomous World Life Rhythm (Frequent 0-LLM world strolling & object care) ----
  if (req.method === "GET" && routePath === "/kernel/life-rhythm") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { ok: false, error: "personaId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const cfg = readPersonaLifeRhythmConfig(safePid, globalCfg);
    const nextStepAtRaw = store.getMeta(`life_rhythm_next:${safePid}`);
    const nextLifeStepAtMs = nextStepAtRaw ? Number(nextStepAtRaw) : null;
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        ...cfg,
        nextLifeStepAtMs: Number.isFinite(nextLifeStepAtMs) ? nextLifeStepAtMs : null,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/life-rhythm") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      enabled?: boolean;
      minIntervalMinutes?: number;
      maxIntervalMinutes?: number;
      triggerNow?: boolean;
    };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) {
      return { status: 400, body: { ok: false, error: "personaId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const saved = savePersonaLifeRhythmConfig(safePid, globalCfg, {
      enabled: body.enabled,
      minIntervalMinutes: body.minIntervalMinutes,
      maxIntervalMinutes: body.maxIntervalMinutes,
    });

    let stepResult: Record<string, unknown> | null = null;
    if (body.triggerNow) {
      const s5Enabled =
        !store.isKillSwitchDisabled("s5_reality_projection") &&
        !store.isKillSwitchDisabled("s5_item_writes");
      if (s5Enabled) {
        const tickRes = await runUnifiedEventDrivenLifeTick(safePid, {
          globalCfg,
          personasDir,
          runtime,
          host,
          worldHub: worldHub ?? runtime?.worldHub,
          nowMs: Date.now(),
        });
        stepResult = {
          ok: tickRes.ok,
          reason: tickRes.reason,
          tier: tickRes.tier,
          modelCalls: tickRes.modelCalls,
          ...(tickRes.scheduledResult?.planItemId
            ? { planItemId: tickRes.scheduledResult.planItemId }
            : {}),
          ...(tickRes.scheduledResult?.receipt ? { receipt: tickRes.scheduledResult.receipt } : {}),
        };
      } else {
        const res = executeScheduledDailyStepOrLifeStep(safePid, {
          globalCfg,
          personasDir,
          runtime,
          nowMs: Date.now(),
          ignoreQuietHours: true,
        });
        stepResult = { ok: res.ok, reason: res.reason, planItemId: res.planItemId, receipt: res.receipt };
      }
    }

    const resched = getLifeRhythmRescheduler(safePid);
    if (resched) {
      await Promise.resolve(resched(false));
    }

    const nextStepAtRaw = store.getMeta(`life_rhythm_next:${safePid}`);
    const nextLifeStepAtMs = nextStepAtRaw ? Number(nextStepAtRaw) : null;
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        ...saved,
        nextLifeStepAtMs: Number.isFinite(nextLifeStepAtMs) ? nextLifeStepAtMs : null,
        stepResult,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  // ---- Morning Daily LLM Plan + Kernel Adjudication ----
  if (req.method === "GET" && routePath === "/kernel/daily-plan") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { ok: false, error: "personaId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const policy = resolveEffectivePersonaSleepPolicy(safePid, globalCfg);
    const dayDate = getLocalTimeParts(Date.now(), policy.timeZone).localTimeText.slice(0, 10);
    const plan = store.getDailyPlan(safePid, dayDate);
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        dayDate,
        plan,
      },
    };
  }

  if (req.method === "POST" && routePath === "/kernel/daily-plan") {
    const body = (req.body || {}) as { id?: string; personaId?: string; force?: boolean };
    const personaId = resolveTargetPersonaId(body.id || body.personaId, personasDir);
    if (!personaId) {
      return { status: 400, body: { ok: false, error: "personaId is required." } };
    }
    const safePid = assertSafeId(personaId, "personaId");
    const res = await generateDailyWorldPlan(safePid, {
      globalCfg,
      personasDir,
      runtime,
      host,
      force: body.force === true,
    });
    if (!res.ok && res.reason === "ACTOR_DISABLED_FAIL_CLOSED") {
      return {
        status: 409,
        body: { ok: false, error: "ACTOR_DISABLED_FAIL_CLOSED", reasonCode: "ACTOR_DISABLED_FAIL_CLOSED" },
      };
    }
    return {
      status: 200,
      body: {
        ok: res.ok,
        reason: res.reason,
        usedModel: res.usedModel,
        plan: res.plan,
        snapshot: store.getSnapshot(safePid),
      },
    };
  }

  // ---- Daily AI-Illustrated Journal & Evening QQ Share ----
  if (req.method === "GET" && routePath === "/kernel/daily-journal") {
    const rawPid = (req.query?.personaId || req.query?.id || "").trim();
    let safePid: string;
    try {
      const resolved = resolveTargetPersonaId(rawPid, personasDir);
      if (!resolved) {
        return { status: 400, body: { ok: false, error: "personaId is required." } };
      }
      safePid = assertSafeId(resolved, "personaId");
    } catch (err) {
      return { status: 400, body: { ok: false, error: toErrorMessage(err) } };
    }
    const rawLimit = Number(req.query?.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(60, Math.floor(rawLimit)) : 14;
    const policy = resolveEffectivePersonaSleepPolicy(safePid, globalCfg);
    const todayDate = getLocalTimeParts(Date.now(), policy.timeZone).localTimeText.slice(0, 10);
    const todayJournal = store.getDailyJournal(safePid, todayDate);
    const journals = store.listDailyJournals(safePid, limit);

    const latestCfg = (() => {
      try {
        return loadEmaGlobalConfig(globalCfg.configPath);
      } catch {
        return globalCfg;
      }
    })();
    const budgetPolicy = validateBudgetPolicyConfig(latestCfg.budget);
    const ledger = getOrCreateBudgetLedgerForPersona(safePid, personasDir);
    const imageGenSummary = ledger
      ? ledger.getSummary(budgetPolicy).imageGen
      : {
          enabled: budgetPolicy.imageGenEnabled,
          todayUsd: 0,
          monthUsd: 0,
          countToday: 0,
          maxPerDay: budgetPolicy.maxImageGenPerDay,
          dailyCapUsd: budgetPolicy.imageGenDailyCapUsd,
          monthlyCapUsd: budgetPolicy.imageGenMonthlyCapUsd,
          dailyRemainingUsd: budgetPolicy.imageGenDailyCapUsd,
          monthlyRemainingUsd: budgetPolicy.imageGenMonthlyCapUsd,
          dailyPercent: 0,
          monthPercent: 0,
          dailyCapped: false,
          monthlyCapped: false,
          countCapped: false,
          unitCostUsd: budgetPolicy.imageGenUnitCostUsd,
          todayBreakdown: [],
          monthBreakdown: [],
        };

    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        todayDate,
        todayJournal,
        journals,
        imageGenSummary,
      },
    };
  }

  if (req.method === "GET" && routePath === "/kernel/journal/image") {
    const rawPid = (req.query?.personaId || req.query?.id || "").trim();
    let safePid: string;
    try {
      const resolved = rawPid || resolveTargetPersonaId("", personasDir) || "";
      if (!resolved) {
        return { status: 400, body: { ok: false, error: "personaId is required." } };
      }
      safePid = assertSafeId(resolved, "personaId");
    } catch (err) {
      return { status: 400, body: { ok: false, error: toErrorMessage(err) } };
    }

    const rawFile = (req.query?.file || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}(?:-[a-z0-9-]+)?\.png$/.test(rawFile)) {
      return { status: 400, body: { ok: false, error: "Invalid journal image file name." } };
    }

    const journalsDir = path.resolve(personasDir, safePid, "journals");
    if (!fs.existsSync(journalsDir)) {
      return { status: 404, body: { ok: false, error: "Journal image not found." } };
    }
    let realRoot: string;
    let realCandidate: string;
    try {
      realRoot = fs.realpathSync(journalsDir);
      const candidate = path.resolve(realRoot, rawFile);
      realCandidate = fs.realpathSync(candidate);
    } catch {
      return { status: 404, body: { ok: false, error: "Journal image not found." } };
    }
    if (!realCandidate.startsWith(realRoot + path.sep)) {
      return { status: 403, body: { ok: false, error: "Forbidden journal image path." } };
    }
    try {
      if (!fs.statSync(realCandidate).isFile()) {
        return { status: 404, body: { ok: false, error: "Journal image not found." } };
      }
      const bytes = fs.readFileSync(realCandidate);
      return {
        status: 200,
        headers: {
          "content-type": "image/png",
          "cache-control": "private, max-age=300",
        },
        bytes: new Uint8Array(bytes),
      };
    } catch (err) {
      return { status: 500, body: { ok: false, error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/daily-journal/trigger") {
    const body = (req.body || {}) as {
      id?: string;
      personaId?: string;
      force?: boolean;
      ignoreQuietHours?: boolean;
      channelId?: string;
      nowMs?: number;
      provider?: string;
      modelId?: string;
      projectId?: string;
      explicitDraft?: { title?: string; shareText?: string; imagePrompt?: string };
    };
    let safePid: string;
    try {
      const resolved = resolveTargetPersonaId(body.personaId || body.id, personasDir);
      if (!resolved) {
        return { status: 400, body: { ok: false, error: "personaId is required." } };
      }
      safePid = assertSafeId(resolved, "personaId");
    } catch (err) {
      return { status: 400, body: { ok: false, error: toErrorMessage(err) } };
    }

    try {
      const res = await triggerDailyJournalShare(safePid, {
        personasDir,
        globalCfg,
        runtime,
        worldHub: worldHub ?? runtime?.worldHub,
        host,
        provider: body.provider,
        modelId: body.modelId,
        projectId: body.projectId,
        channelId: body.channelId,
        force: body.force !== undefined ? Boolean(body.force) : true,
        ignoreQuietHours: body.ignoreQuietHours === true,
        nowMs: typeof body.nowMs === "number" && Number.isFinite(body.nowMs) ? body.nowMs : undefined,
        trigger: "manual_test",
        explicitDraft: body.explicitDraft,
      });
      if (res.status === "abstained" && res.reason === "actor_disabled") {
        return {
          status: 409,
          body: { ok: false, error: "ACTOR_DISABLED_FAIL_CLOSED", ...res },
        };
      }
      return {
        status: 200,
        body: {
          ok: res.status === "delivered",
          ...res,
        },
      };
    } catch (err) {
      return { status: 500, body: { ok: false, error: toErrorMessage(err) } };
    }
  }

  if (req.method === "POST" && routePath === "/kernel/daily-journal/schedule") {
    const body = (req.body || {}) as { id?: string; personaId?: string; time?: string };
    let safePid: string;
    try {
      const resolved = resolveTargetPersonaId(body.personaId || body.id, personasDir);
      if (!resolved) {
        return { status: 400, body: { ok: false, error: "personaId is required." } };
      }
      safePid = assertSafeId(resolved, "personaId");
    } catch (err) {
      return { status: 400, body: { ok: false, error: toErrorMessage(err) } };
    }

    if (body.time === undefined) {
      const planned = resolveOrPlanDailyJournalTime(safePid, { globalCfg });
      return {
        status: 200,
        body: {
          ok: true,
          personaId: safePid,
          journal: planned,
          timeLabel: planned.timeLabel,
        },
      };
    }

    if (typeof body.time !== "string") {
      return { status: 400, body: { ok: false, error: "time must be an HH:MM string." } };
    }
    const m = /^(\d{1,2}):(\d{2})$/.exec(body.time.trim());
    if (!m) {
      return { status: 400, body: { ok: false, error: "Invalid time format; expected HH:MM." } };
    }
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      return { status: 400, body: { ok: false, error: "Invalid HH:MM hour or minute." } };
    }
    const minute = hh * 60 + mm;
    if (minute < 1200) {
      return {
        status: 400,
        body: { ok: false, error: "Daily journal schedule time must be >= 20:00." },
      };
    }
    const policy = resolveEffectivePersonaSleepPolicy(safePid, globalCfg);
    if (isMinuteInQuietHours(minute, policy.quietHoursStartMinute, policy.quietHoursEndMinute)) {
      return {
        status: 400,
        body: { ok: false, error: "Daily journal schedule time cannot be inside quiet hours." },
      };
    }

    const updated = resolveOrPlanDailyJournalTime(safePid, {
      globalCfg,
      preferredMinute: minute,
      forceUpdate: true,
      reason: "user_schedule",
    });
    return {
      status: 200,
      body: {
        ok: true,
        personaId: safePid,
        journal: updated,
        timeLabel: updated.timeLabel,
      },
    };
  }

  return null;
}
