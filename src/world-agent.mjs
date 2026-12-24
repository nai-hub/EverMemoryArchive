import { residentSQL } from './residents.mjs';
import { createHmac, randomUUID as uid } from 'node:crypto';
import { digest } from './runtime.mjs';
import { getDef, spawnPoolList } from './item-catalog.mjs';
import { customPack } from './world-pack-context.mjs';
import { isEnvironmentEnabled, isPlaceSheltered, weatherAt, applyWeatherSpan } from './environment-rules.mjs';
import { spawnWorldEntity } from './object-rules.mjs';

const LIMIT = 64;
const BATCH = 32;
const MAX_ATTEMPTS = 3;
const LEASE_MS = 30_000;
const FORBIDDEN_KINDS = new Set(['plan', 'intent', 'relationship', 'force_meet', 'appointment', 'persona_action']);
const RECOVERY_KINDS = new Set(['restore_light', 'revert_effect', 'natural_decay']);
const WEATHER_KINDS = new Set(['clear', 'cloudy', 'rain']);
const SPAWN_KINDS = new Set(['tide_drop', 'spawn_item']);
const DAILY_SPAWN_LIMIT = 2;
const text = v => typeof v === 'string' && v.length <= 256 && v.trim().length > 0 && !v.includes('\0') && v.isWellFormed();

function weightedChoice(pool, unit) {
  let roll = unit * pool.reduce((sum, item) => sum + item.weight, 0);
  for (const item of pool) {
    roll -= item.weight;
    if (roll < 0) return item;
  }
  return pool.at(-1);
}

function weatherOptions(pack) {
  if (!pack) return [...WEATHER_KINDS].map(kind => ({ kind, weight: 1 }));
  const weights = pack.ecology.weatherWeights ?? {};
  return pack.environment.weatherKinds
    .filter(({ kind }) => !FORBIDDEN_KINDS.has(kind) && !SPAWN_KINDS.has(kind) && kind !== 'blackout' && kind !== 'noise')
    .map(rule => ({ ...rule, weight: weights[rule.kind] }))
    .filter(rule => rule.weight > 0);
}

function enabledSpawn(item) {
  return item.weight > 0 && item.limit !== 0 && (!item.placeIds || item.placeIds.length > 0);
}

// Seed only capabilities backed by the validated pack. A global source never
// bypasses public-place checks or the per-definition place/stock limits.
export function packSources(pack) {
  if (!pack || pack.environment.enabled === false) return [];
  const window = { scopePlaceId: null, validFrom: 0, validUntil: Number.MAX_SAFE_INTEGER };
  const sources = [];
  const kinds = weatherOptions(pack).map(w => w.kind);
  if (kinds.length) sources.push({ ...window, sourceId: 'pack-weather', kind: 'weather_front', allowedKinds: kinds, allowSpawn: false });
  if (pack.ecology.spawnPool.some(enabledSpawn)) {
    sources.push({ ...window, sourceId: 'pack-spawn', kind: 'spawn_pool', allowedKinds: ['spawn_item'], allowSpawn: true });
  }
  return sources;
}

export function ensureWorldSources(db, sources = []) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  db.exec(`CREATE TABLE IF NOT EXISTS world_sources (
    sourceId TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    allowedKinds TEXT NOT NULL,
    scopePlaceId TEXT REFERENCES world_places,
    validFrom INTEGER NOT NULL,
    validUntil INTEGER NOT NULL,
    allowSpawn INTEGER NOT NULL DEFAULT 0 CHECK(allowSpawn IN (0,1)),
    CHECK(validFrom < validUntil)
  ) STRICT;`);
  for (const src of sources) {
    const { sourceId, kind, allowedKinds, scopePlaceId = null, validFrom, validUntil, allowSpawn = false } = src ?? {};
    if (!text(sourceId) || !text(kind) || !Array.isArray(allowedKinds) || !allowedKinds.length || !allowedKinds.every(text) ||
        (scopePlaceId !== null && !text(scopePlaceId)) || !Number.isSafeInteger(validFrom) || !Number.isSafeInteger(validUntil) ||
        validFrom >= validUntil || typeof allowSpawn !== 'boolean') {
      throw new TypeError('invalid world source');
    }
    db.prepare('INSERT OR IGNORE INTO world_sources VALUES(?,?,?,?,?,?,?)').run(
      sourceId, kind, JSON.stringify([...new Set(allowedKinds)]), scopePlaceId, validFrom, validUntil, +allowSpawn
    );
  }
}

export function createWorldAgent({ db, tx, clock, now, worldInstanceId, publish, body, spawnEntity, enabled = false, person, scopeOf }) {
  if (!text(worldInstanceId) || ![tx, clock, now, publish].every(fn => typeof fn === 'function')) {
    throw new TypeError('world-agent dependencies');
  }
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  function writing() {
    if (!db.isTransaction) throw new Error('world-agent requires a transaction');
  }
  const write = fn => db.isTransaction ? (writing(), fn()) : tx(() => { writing(); return fn(); });
  const read = fn => {
    if (db.isTransaction) return fn();
    db.exec('BEGIN DEFERRED');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw err;
    }
  };

  write(() => db.exec(`
    CREATE TABLE IF NOT EXISTS world_agent_seed (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      ref_key BLOB NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO world_agent_seed VALUES(1, randomblob(32));
    CREATE TABLE IF NOT EXISTS world_sources (
      sourceId TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      allowedKinds TEXT NOT NULL,
      scopePlaceId TEXT REFERENCES world_places,
      validFrom INTEGER NOT NULL,
      validUntil INTEGER NOT NULL,
      allowSpawn INTEGER NOT NULL DEFAULT 0 CHECK(allowSpawn IN (0,1)),
      CHECK(validFrom < validUntil)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_opportunities (
      opportunityId TEXT PRIMARY KEY,
      naturalKey TEXT UNIQUE NOT NULL,
      reasonClass TEXT NOT NULL,
      scopePlaceId TEXT NOT NULL REFERENCES world_places,
      allowedKinds TEXT NOT NULL,
      submitStart INTEGER NOT NULL,
      submitEnd INTEGER NOT NULL,
      effectiveStart INTEGER NOT NULL,
      effectiveEnd INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('pending','leased','resolved')),
      resolution TEXT CHECK(resolution IN ('no_proposal','proposed','failed','expired')),
      leaseId TEXT,
      leaseUntilMs INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      resolvedAt INTEGER,
      CHECK(submitStart < submitEnd),
      CHECK(effectiveStart < effectiveEnd)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS world_opportunity_expiry ON world_opportunities(submitEnd,opportunityId)
      WHERE state IN ('pending','leased');
    CREATE TABLE IF NOT EXISTS world_expiry_cursor (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), submitEnd INTEGER NOT NULL, opportunityId TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_expiry_failures (
      opportunityId TEXT PRIMARY KEY REFERENCES world_opportunities,
      attempts INTEGER NOT NULL, retryAtMs INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('retry','NEEDS_ATTENTION'))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS environment_advance (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), tick INTEGER NOT NULL,
      lease TEXT NOT NULL, untilMs INTEGER NOT NULL, attempts INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('running','retry','expiry_failed','NEEDS_ATTENTION'))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_proposals (
      proposalId TEXT PRIMARY KEY,
      businessKey TEXT UNIQUE NOT NULL,
      payloadDigest TEXT NOT NULL,
      opportunityId TEXT NOT NULL REFERENCES world_opportunities(opportunityId),
      kind TEXT NOT NULL,
      sourceId TEXT NOT NULL REFERENCES world_sources(sourceId),
      scopePlaceId TEXT NOT NULL REFERENCES world_places,
      startAt INTEGER NOT NULL,
      endAt INTEGER NOT NULL,
      recoveryKind TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('accepted','rejected','expired')),
      reasonCode TEXT,
      receiptId TEXT NOT NULL UNIQUE,
      eventId TEXT,
      evidenceId TEXT,
      turnId TEXT NOT NULL,
      rootEventId TEXT NOT NULL,
      committedAt INTEGER NOT NULL,
      CHECK(startAt < endAt)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS environment_effects (
      effectId TEXT PRIMARY KEY,
      proposalId TEXT NOT NULL UNIQUE REFERENCES world_proposals(proposalId),
      kind TEXT NOT NULL,
      sourceId TEXT NOT NULL REFERENCES world_sources(sourceId),
      scopePlaceId TEXT NOT NULL REFERENCES world_places,
      startAt INTEGER NOT NULL,
      endAt INTEGER NOT NULL,
      recoveryKind TEXT NOT NULL,
      ruleVersion INTEGER NOT NULL DEFAULT 1,
      state TEXT NOT NULL CHECK(state IN ('scheduled','active','ended','cancelled')),
      appliedEventId TEXT,
      expiredEventId TEXT,
      appliedEvidenceId TEXT,
      expiredEvidenceId TEXT,
      CHECK(startAt < endAt)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS env_due ON environment_effects(state, startAt, endAt);
    CREATE INDEX IF NOT EXISTS env_start ON environment_effects(state, startAt, effectId);
    CREATE INDEX IF NOT EXISTS env_end ON environment_effects(state, endAt, effectId);
    CREATE TABLE IF NOT EXISTS world_agent_streams (
      streamId TEXT PRIMARY KEY,
      seq INTEGER NOT NULL CHECK(seq >= 0)
    ) STRICT;
  `));

  const isEnabled = () => Boolean(enabled) || isEnvironmentEnabled(db);
  const hasTable = name => !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", name);

  function insertSource(src) {
    const { sourceId, kind, allowedKinds, scopePlaceId = null, validFrom, validUntil, allowSpawn = false } = src ?? {};
    if (!text(sourceId) || !text(kind) || !Array.isArray(allowedKinds) || !allowedKinds.length || !allowedKinds.every(text) ||
        (scopePlaceId !== null && !text(scopePlaceId)) || !Number.isSafeInteger(validFrom) || !Number.isSafeInteger(validUntil) ||
        validFrom >= validUntil || typeof allowSpawn !== 'boolean') {
      throw new TypeError('invalid world source');
    }
    run('INSERT INTO world_sources VALUES(?,?,?,?,?,?,?)',
      sourceId, kind, JSON.stringify([...new Set(allowedKinds)]), scopePlaceId, validFrom, validUntil, +allowSpawn);
  }

  function seed({ sources = [] } = {}) {
    writing();
    if (!Array.isArray(sources)) throw new TypeError('invalid sources');
    for (const src of sources) insertSource(src);
  }

  function registerSource(src) {
    return write(() => {
      insertSource(src);
      return true;
    });
  }

  function createOpportunity({ opportunityId = uid(), naturalKey, reasonClass, scopePlaceId, allowedKinds, submitWindow, effectiveWindow }) {
    if (!text(opportunityId) || !text(naturalKey) || !text(reasonClass) || !text(scopePlaceId) ||
        !Array.isArray(allowedKinds) || !allowedKinds.length || !allowedKinds.every(text) ||
        !Number.isSafeInteger(submitWindow?.startAt) || !Number.isSafeInteger(submitWindow?.endAt) || submitWindow.startAt >= submitWindow.endAt ||
        !Number.isSafeInteger(effectiveWindow?.startAt) || !Number.isSafeInteger(effectiveWindow?.endAt) || effectiveWindow.startAt >= effectiveWindow.endAt) {
      throw new TypeError('invalid opportunity');
    }
    const kinds = [...new Set(allowedKinds)];
    const payload = digest({ reasonClass, scopePlaceId, allowedKinds: kinds, submitWindow, effectiveWindow });
    return write(() => {
      const prior = get('SELECT * FROM world_opportunities WHERE naturalKey=?', naturalKey);
      if (prior) {
        const priorPayload = digest({
          reasonClass: prior.reasonClass,
          scopePlaceId: prior.scopePlaceId,
          allowedKinds: JSON.parse(prior.allowedKinds),
          submitWindow: { startAt: prior.submitStart, endAt: prior.submitEnd, timeZone: 'UTC' },
          effectiveWindow: { startAt: prior.effectiveStart, endAt: prior.effectiveEnd, timeZone: 'UTC' },
        });
        if (priorPayload !== payload) throw new Error('CONFLICT');
        return prior;
      }
      if (!get('SELECT 1 FROM world_places WHERE id=?', scopePlaceId)) throw new Error('NOT_AVAILABLE');
      run(`INSERT INTO world_opportunities VALUES(?,?,?,?,?,?,?,?,?,'pending',NULL,NULL,0,0,?,NULL)`,
        opportunityId, naturalKey, reasonClass, scopePlaceId, JSON.stringify(kinds),
        submitWindow.startAt, submitWindow.endAt, effectiveWindow.startAt, effectiveWindow.endAt, clock());
      return get('SELECT * FROM world_opportunities WHERE opportunityId=?', opportunityId);
    });
  }

  function leaseOpportunity(opportunityId, { leaseId, leaseUntilMs } = {}) {
    if (!isEnabled()) return null;
    return write(() => {
      const opp = get('SELECT * FROM world_opportunities WHERE opportunityId=?', opportunityId);
      if (!opp || opp.state === 'resolved') return null;
      const at = clock();
      if (at < opp.submitStart) return null;
      // Only the bounded expiry pass writes expired rows, including retries.
      if (at >= opp.submitEnd) return null;
      const host = now();
      if (opp.state === 'leased' && opp.leaseUntilMs > host) return null;
      if (opp.attempts >= MAX_ATTEMPTS) {
        run("UPDATE world_opportunities SET state='resolved',resolution='failed',resolvedAt=? WHERE opportunityId=?", at, opportunityId);
        return null;
      }
      const nextLease = leaseId ?? uid();
      const until = leaseUntilMs ?? (host + LEASE_MS);
      run("UPDATE world_opportunities SET state='leased',leaseId=?,leaseUntilMs=?,attempts=attempts+1 WHERE opportunityId=?",
        nextLease, until, opportunityId);
      return get('SELECT * FROM world_opportunities WHERE opportunityId=?', opportunityId);
    });
  }

  function resolveNoProposal(opportunityId, leaseId) {
    return write(() => {
      const opp = get('SELECT * FROM world_opportunities WHERE opportunityId=?', opportunityId);
      if (!opp || opp.state === 'resolved' || clock() >= opp.submitEnd) return false;
      if (opp.state === 'leased' && leaseId && opp.leaseId !== leaseId) return false;
      run("UPDATE world_opportunities SET state='resolved',resolution='no_proposal',resolvedAt=? WHERE opportunityId=?",
        clock(), opportunityId);
      return true;
    });
  }

  function refMaker(binding) {
    const keyRow = get('SELECT ref_key FROM world_agent_seed WHERE singleton=1');
    if (!keyRow) throw new Error('NOT_AVAILABLE');
    return (...parts) => createHmac('sha256', keyRow.ref_key).update(JSON.stringify([binding, ...parts])).digest('base64url');
  }

  function ctxBinding(c) {
    return [worldInstanceId, 'world_agent', c.turnId, c.leaseId, c.permissionVersion, c.runtimeGeneration];
  }

  function oppBinding(opportunityId) {
    return [worldInstanceId, 'world_agent', opportunityId];
  }

  function isPrivatePlace(placeId) {
    if (!hasTable('world_place_meta')) return false;
    return !!get('SELECT isPrivate FROM world_place_meta WHERE placeId=?', placeId)?.isPrivate;
  }

  function defaultRecoveryFor(allowedKinds) {
    return allowedKinds.includes('blackout') ? 'restore_light' : 'revert_effect';
  }

  // Strict allowlist: physically queries ONLY public place/light/capacity/effect/source/opportunity tables.
  // Never queries letters, intentions, appointments, cognition_history, experiences, mat_bodies or channel creds.
  function publicContext(opportunityId, ctx) {
    return read(() => {
      const opp = get('SELECT * FROM world_opportunities WHERE opportunityId=?', opportunityId);
      if (!opp || isPrivatePlace(opp.scopePlaceId) || backlogged()) return null;
      const at = clock();
      const ref = refMaker(ctx ? ctxBinding(ctx) : oppBinding(opportunityId));
      const hasMeta = hasTable('world_place_meta');
      const hasLights = hasTable('mat_lights');
      const placeRows = all(hasMeta
        ? `SELECT p.id, p.name FROM world_places p LEFT JOIN world_place_meta m ON m.placeId=p.id
           WHERE coalesce(m.isPrivate, 0)=0 ORDER BY p.id LIMIT ?`
        : `SELECT id, name FROM world_places ORDER BY id LIMIT ?`, LIMIT);
      const countRows = all('SELECT placeId AS place, count(*) n FROM world_entities WHERE placeId IS NOT NULL GROUP BY placeId');
      const countMap = new Map(countRows.map(r => [r.place, r.n]));
      const lightMap = hasLights
        ? new Map(all('SELECT place, lit FROM mat_lights').map(r => [r.place, Boolean(r.lit)]))
        : new Map();
      const places = placeRows.map(p => ({
        name: p.name,
        scopeRef: ref('scope', p.id),
        lit: lightMap.get(p.id) ?? true,
        capacity: LIMIT,
        itemCount: countMap.get(p.id) ?? 0,
      }));
      const sourceRows = all(hasMeta
        ? `SELECT s.* FROM world_sources s LEFT JOIN world_place_meta m ON m.placeId=s.scopePlaceId
           WHERE s.validUntil>? AND (s.scopePlaceId IS NULL OR coalesce(m.isPrivate,0)=0)
           ORDER BY s.sourceId LIMIT ?`
        : `SELECT * FROM world_sources WHERE validUntil>? ORDER BY sourceId LIMIT ?`, at, LIMIT);
      const sources = sourceRows.map(s => ({
        sourceRef: ref('source', s.sourceId),
        kind: s.kind,
        allowedKinds: JSON.parse(s.allowedKinds),
        ...(s.scopePlaceId && { scopeRef: ref('scope', s.scopePlaceId) }),
        allowedEffectiveWindow: { startAt: s.validFrom, endAt: s.validUntil, timeZone: 'UTC' },
        allowSpawn: Boolean(s.allowSpawn),
      }));
      const effectRows = all(hasMeta
        ? `SELECT e.kind, p.name placeName, e.state, e.startAt, e.endAt, e.ruleVersion
           FROM environment_effects e JOIN world_places p ON p.id=e.scopePlaceId
           LEFT JOIN world_place_meta m ON m.placeId=e.scopePlaceId
           WHERE coalesce(m.isPrivate,0)=0 ORDER BY e.rowid DESC LIMIT 16`
        : `SELECT e.kind, p.name placeName, e.state, e.startAt, e.endAt, e.ruleVersion
           FROM environment_effects e JOIN world_places p ON p.id=e.scopePlaceId
           ORDER BY e.rowid DESC LIMIT 16`);
      const recentEvents = effectRows.map(e => ({
        kind: e.kind,
        place: e.placeName,
        state: e.state,
        effectiveWindow: { startAt: e.startAt, endAt: e.endAt, timeZone: 'UTC' },
        ruleVersion: e.ruleVersion,
      }));
      const allowedKinds = JSON.parse(opp.allowedKinds);
      const recoveryKind = defaultRecoveryFor(allowedKinds);
      return {
        worldTime: at,
        places,
        recentEvents,
        sources,
        opportunity: {
          opportunityRef: ref('opportunity', opp.opportunityId),
          reasonClass: opp.reasonClass,
          allowedKinds,
          scopeRef: ref('scope', opp.scopePlaceId),
          recoveryRef: ref('recovery', recoveryKind),
          recoveryOptions: [...RECOVERY_KINDS].map(k => ({ kind: k, recoveryRef: ref('recovery', k) })),
          submitWindow: { startAt: opp.submitStart, endAt: opp.submitEnd, timeZone: 'UTC' },
          allowedEffectiveWindow: { startAt: opp.effectiveStart, endAt: opp.effectiveEnd, timeZone: 'UTC' },
        },
      };
    });
  }

  function matchOppRef(c, targetRef) {
    const opps = all('SELECT * FROM world_opportunities ORDER BY rowid DESC LIMIT 128');
    const cMaker = refMaker(ctxBinding(c));
    for (const opp of opps) {
      if (cMaker('opportunity', opp.opportunityId) === targetRef) return { opp, ref: cMaker };
      const oMaker = refMaker(oppBinding(opp.opportunityId));
      if (oMaker('opportunity', opp.opportunityId) === targetRef) return { opp, ref: oMaker };
    }
    return null;
  }

  function weatherConflict(kinds, start, end) {
    // A span may also have been committed directly by an authorized rule.
    if (customPack(db) && hasTable('world_weather_spans') &&
        get('SELECT 1 FROM world_weather_spans WHERE startAt<? AND endAt>? LIMIT 1', end, start)) return true;
    return get(`SELECT 1 FROM environment_effects WHERE kind IN (SELECT value FROM json_each(?))
      AND state IN ('scheduled','active') AND startAt<? AND endAt>? LIMIT 1`, JSON.stringify(kinds), end, start);
  }

  function spawnPool(placeId) {
    const candidates = spawnPoolList(db);
    if (!customPack(db)) return candidates;
    const items = candidates.filter(item => enabledSpawn(item) && (!item.placeIds || item.placeIds.includes(placeId)));
    if (!items.length) return [];
    // Stock is public floor stock at this location, never private inventories.
    const counts = new Map(all(`SELECT defId, count(*) n FROM world_entities WHERE placeId=? GROUP BY defId`, placeId)
      .map(row => [row.defId, row.n]));
    const pool = [];
    for (const { defId, weight, limit } of items) {
      if (limit != null && (counts.get(defId) ?? 0) >= limit) continue;
      const def = getDef(defId, db);
      if (def && def.kind !== 'fixture') pool.push({ defId, weight, name: def.name, consumable: def.consumable });
    }
    return pool;
  }

  function resolve(c, call) {
    if (!isEnabled()) return { rejected: 'CAPABILITY_UNAVAILABLE' };
    if (c.subjectKind !== 'world_agent') return { rejected: 'FORBIDDEN' };
    const { args } = call;
    const matched = matchOppRef(c, args.opportunityRef);
    if (!matched) return { rejected: 'NOT_AVAILABLE' };
    const { opp, ref } = matched;
    if (opp.state === 'resolved') {
      return { rejected: opp.resolution === 'expired' ? 'STALE_VERSION' : 'NOT_AVAILABLE' };
    }
    if (opp.state === 'leased') {
      if (opp.leaseUntilMs <= now()) return { rejected: 'STALE_VERSION' };
      if (opp.leaseId && opp.leaseId !== c.leaseId) return { rejected: 'FORBIDDEN' };
    }
    const at = clock();
    if (at < opp.submitStart || at >= opp.submitEnd) return { rejected: 'NOT_AVAILABLE' };
    if (FORBIDDEN_KINDS.has(args.kind)) return { rejected: 'FORBIDDEN' };

    const places = all('SELECT id, name FROM world_places LIMIT ?', LIMIT);
    const scopePlace = places.find(p => ref('scope', p.id) === args.scopeRef);
    if (!scopePlace) return { rejected: 'NOT_AVAILABLE' };
    if (scopePlace.id !== opp.scopePlaceId || isPrivatePlace(scopePlace.id)) return { rejected: 'FORBIDDEN' };

    const sources = all('SELECT * FROM world_sources LIMIT ?', LIMIT);
    const source = sources.find(s => ref('source', s.sourceId) === args.sourceRef);
    if (!source) return { rejected: 'NOT_AVAILABLE' };

    const recoveryKind = [...RECOVERY_KINDS].find(k => ref('recovery', k) === args.recoveryRef);
    if (!recoveryKind) return { rejected: 'INVALID_ARGUMENT' };
    if (args.kind !== 'blackout' && recoveryKind === 'restore_light') return { rejected: 'NOT_AVAILABLE' };

    if (source.scopePlaceId && source.scopePlaceId !== opp.scopePlaceId) return { rejected: 'FORBIDDEN' };

    const oppKinds = JSON.parse(opp.allowedKinds);
    const srcKinds = JSON.parse(source.allowedKinds);
    if (!oppKinds.includes(args.kind) || !srcKinds.includes(args.kind)) return { rejected: 'INVALID_ARGUMENT' };

    const pack = customPack(db);
    const weather = weatherOptions(pack);
    const rule = weather.find(w => w.kind === args.kind);
    if (pack && !rule && !['spawn_item', 'blackout', 'noise'].includes(args.kind)) return { rejected: 'INVALID_ARGUMENT' };
    if (rule?.shelteredOnly && !isPlaceSheltered(db, scopePlace.id)) return { rejected: 'NOT_AVAILABLE' };
    if (!rule && (args.kind === 'tide_drop' || args.kind.startsWith('spawn_') || args.kind.includes('item') || args.kind.includes('place')) && !source.allowSpawn) {
      return { rejected: 'CAPABILITY_UNAVAILABLE' };
    }

    const w = args.effectiveWindow;
    if (w.startAt < at || w.startAt < opp.effectiveStart || w.endAt > opp.effectiveEnd ||
        w.startAt < source.validFrom || w.endAt > source.validUntil) {
      return { rejected: 'INVALID_ARGUMENT' };
    }

    const overlap = get(`SELECT 1 FROM environment_effects
      WHERE scopePlaceId=? AND kind=? AND state IN ('scheduled','active') AND startAt<? AND endAt>?`,
      scopePlace.id, args.kind, w.endAt, w.startAt);
    if (overlap) return { rejected: 'CONFLICT' };

    if (rule && weatherConflict(weather.map(w => w.kind), w.startAt, w.endAt)) return { rejected: 'CONFLICT' };

    if (SPAWN_KINDS.has(args.kind)) {
      if (pack && !spawnPool(scopePlace.id).length) return { rejected: 'NOT_AVAILABLE' };
      const currentFloor = get('SELECT count(*) n FROM world_entities WHERE placeId=?', scopePlace.id).n;
      if (currentFloor >= LIMIT) return { rejected: 'CONFLICT' };
      const dayStart = Math.floor(at / 86400) * 86400;
      const dayEnd = dayStart + 86400;
      const dailySpawns = get(`SELECT count(*) n FROM world_proposals
        WHERE scopePlaceId=? AND kind IN ('tide_drop','spawn_item') AND status='accepted' AND committedAt>=? AND committedAt<?`,
        scopePlace.id, dayStart, dayEnd).n;
      if (dailySpawns >= DAILY_SPAWN_LIMIT) return { rejected: 'CONFLICT' };
    }

    return { opp, source, scopePlace, recoveryKind };
  }

  function nextSeq(streamId) {
    return get(`INSERT INTO world_agent_streams(streamId, seq) VALUES(?,1)
      ON CONFLICT(streamId) DO UPDATE SET seq=seq+1 RETURNING seq`, streamId).seq;
  }

  function audienceViews(placeId, visible, purpose = 'memory') {
    const actors = all(`SELECT a.id FROM world_actors a WHERE a.place=? AND ${residentSQL(db, 'a.id')} ORDER BY a.id LIMIT ?`, placeId, LIMIT);
    const views = [];
    for (const a of actors) {
      if (person && !person(a.id)?.enabled) continue;
      views.push({ recipientRef: a.id, purpose, visible });
    }
    return views;
  }

  function emitEnv(c, receiptId, type, effectId, placeId, visible, occurredAt, evidenceId = uid()) {
    const eventId = uid();
    const streamId = digest([worldInstanceId, 'environment', effectId]);
    const seq = nextSeq(streamId);
    const event = {
      schemaVersion: 1,
      eventId,
      receiptId,
      worldInstanceId,
      turnId: c.turnId,
      rootEventId: c.rootEventId,
      type,
      occurredAt,
      visible,
      permissionVersion: c.permissionVersion,
      streamId,
      seq,
      revision: seq,
      visibilityRef: 'public',
      evidenceId,
    };
    const views = audienceViews(placeId, visible);
    const result = publish(event, views);
    if (typeof result?.then === 'function') Promise.resolve(result).catch(() => {});
    if (result === false || typeof result?.then === 'function') throw new Error('world requires synchronous publication');
    return { eventId, evidenceId };
  }

  function apply(c, call, target, receiptId, key, payloadDigest) {
    writing();
    if (!isEnabled()) return { visible: { status: 'rejected', reasonCode: 'CAPABILITY_UNAVAILABLE' }, eventIds: [], evidenceIds: [] };
    if (target?.rejected) {
      return { visible: { status: 'rejected', reasonCode: target.rejected }, eventIds: [], evidenceIds: [] };
    }
    const { opp, source, scopePlace, recoveryKind } = target;
    const { args } = call;
    const w = args.effectiveWindow;
    const at = clock();
    const proposalId = uid();
    const effectId = uid();
    const bKey = key ?? digest([worldInstanceId, 'world_agent', c.turnId, call.callId]);
    const pDigest = payloadDigest ?? digest([call.name, call.args]);

    const updated = run(`UPDATE world_opportunities SET state='resolved',resolution='proposed',resolvedAt=?
      WHERE opportunityId=? AND state IN ('pending','leased')`, at, opp.opportunityId).changes;
    if (updated !== 1) return { visible: { status: 'rejected', reasonCode: 'STALE_VERSION' }, eventIds: [], evidenceIds: [] };

    const visible = {
      status: 'committed',
      action: 'proposeEvent',
      stage: 'scheduled',
      kind: args.kind,
      place: scopePlace.name,
      source: source.kind,
      recovery: recoveryKind,
      effectiveWindow: w,
      ruleVersion: 1,
    };
    const emitted = emitEnv(c, receiptId, 'environment.applied', effectId, scopePlace.id, visible, at);
    run(`INSERT INTO world_proposals VALUES(?,?,?,?,?,?,?,?,?,?,'accepted',NULL,?,?,?,?,?,?)`,
      proposalId, bKey, pDigest, opp.opportunityId, args.kind, source.sourceId, scopePlace.id,
      w.startAt, w.endAt, recoveryKind, receiptId, emitted.eventId, emitted.evidenceId,
      c.turnId, c.rootEventId, at);
    run(`INSERT INTO environment_effects VALUES(?,?,?,?,?,?,?,?,1,'scheduled',?,NULL,?,NULL)`,
      effectId, proposalId, args.kind, source.sourceId, scopePlace.id, w.startAt, w.endAt,
      recoveryKind, emitted.eventId, emitted.evidenceId);
    return { visible, proposalId, effectId, eventIds: [emitted.eventId], evidenceIds: [emitted.evidenceId] };
  }

  function pickSpawnPoolItem(eff) {
    const pack = customPack(db);
    const pool = spawnPool(eff.scopePlaceId);
    if (!pool.length) return null;
    const keyRow = get('SELECT ref_key FROM world_agent_seed WHERE singleton=1');
    if (!keyRow && !pack) return pool[0];
    if (!keyRow) throw Error('NOT_AVAILABLE');
    // Proposal/effect UUIDs are receipts, not replayable random inputs. Keep
    // the historical sequence for seaside, but anchor pack draws to the opportunity.
    const key = pack ? [worldInstanceId, 'spawn', eff.naturalKey] : [worldInstanceId, 'spawn', eff.proposalId, eff.effectId];
    const buf = createHmac('sha256', keyRow.ref_key).update(JSON.stringify(key)).digest();
    return weightedChoice(pool, buf.readUInt32BE(0) / 0x100000000);
  }

  function applyPhysical(eff, active, atTick, appliedEventId = null, chosen = null) {
    if (eff.kind === 'blackout') {
      body?.blackout(eff.scopePlaceId, eff.effectId, active, atTick);
    } else if (active && eff.kind === 'noise') {
      body?.noise(eff.scopePlaceId, `env:apply:${eff.effectId}`, atTick);
    } else if (weatherOptions(customPack(db)).some(w => w.kind === eff.kind)) {
      if (!applyWeatherSpan(db, {
        effectId: eff.effectId,
        kind: eff.kind,
        startAt: eff.startAt,
        endAt: eff.endAt,
        active,
        at: atTick,
      })) throw Error('NEEDS_ATTENTION');
    } else if (active && chosen) {
      const spawnFn = spawnEntity ?? (opts => spawnWorldEntity(db, { ...opts, limit: LIMIT }));
      const spawned = spawnFn({
        defId: chosen.defId,
        name: chosen.name,
        placeId: eff.scopePlaceId,
        sourceEvent: appliedEventId ?? `env:apply:${eff.effectId}`,
        at: atTick,
        consumable: chosen.consumable,
      });
      if (spawned?.id) {
        const objEventId = uid();
        const objReceiptId = uid();
        const objStreamId = digest([worldInstanceId, 'object.changed', spawned.id]);
        const objSeq = nextSeq(objStreamId);
        const objVisible = {
          status: 'committed',
          action: eff.kind,
          item: spawned.name,
          defId: spawned.defId,
          place: eff.placeName,
          ...(appliedEventId && { sourceEvent: appliedEventId }),
        };
        const objViews = audienceViews(eff.scopePlaceId, objVisible, 'view');
        const res = publish({
          schemaVersion: 1,
          eventId: objEventId,
          receiptId: objReceiptId,
          worldInstanceId,
          turnId: eff.turnId,
          rootEventId: eff.rootEventId,
          type: 'object.changed',
          occurredAt: atTick,
          visible: objVisible,
          permissionVersion: 1,
          streamId: objStreamId,
          seq: objSeq,
          revision: 1,
          visibilityRef: 'public',
          evidenceId: uid(),
        }, objViews);
        if (typeof res?.then === 'function') Promise.resolve(res).catch(() => {});
        if (res === false || typeof res?.then === 'function') throw new Error('world requires synchronous publication');
      }
    }
  }

  function effectsDue(at) {
    return !!get(`SELECT 1 FROM environment_effects WHERE state='scheduled' AND startAt<=?
      UNION ALL SELECT 1 FROM environment_effects WHERE state='active' AND endAt<=? LIMIT 1`, at, at);
  }

  // A failed clock transaction still has its OLD tick. Keep the barrier even
  // when that tick alone would make a failed blackout look like future work.
  const guard = () => get('SELECT * FROM environment_advance WHERE singleton=1');
  const backlogged = () => !!guard() || effectsDue(clock());
  const due = tick => effectsDue(tick) || !!get(`SELECT 1 FROM world_opportunities
    WHERE state IN ('pending','leased') AND submitEnd<=? LIMIT 1`, tick);
  const pending = state => ({ activated: 0, expired: 0, pending: true,
    ...(state === 'NEEDS_ATTENTION' && { reasonCode: state }) });

  function cursor(row) {
    run('INSERT OR REPLACE INTO world_expiry_cursor VALUES(1,?,?)', row.submitEnd, row.opportunityId);
  }

  // Expiry is housekeeping, never a reason to postpone a physical edge.
  // Seek past quarantined keys even if a full page consists of broken rows.
  function expireOpportunities(tick, claim) {
    const page = after => all(`SELECT submitEnd,opportunityId FROM world_opportunities
      WHERE state IN ('pending','leased') AND submitEnd<=? AND (submitEnd,opportunityId)>(?,?)
      ORDER BY submitEnd,opportunityId LIMIT ?`, tick, after?.submitEnd ?? Number.MIN_SAFE_INTEGER,
      after?.opportunityId ?? '', BATCH);
    const after = get('SELECT * FROM world_expiry_cursor WHERE singleton=1');
    let rows = page(after);
    if (!rows.length && after) rows = page();
    for (const row of rows) {
      const failure = get('SELECT * FROM world_expiry_failures WHERE opportunityId=?', row.opportunityId);
      if (failure && (failure.state === 'NEEDS_ATTENTION' || failure.retryAtMs > now())) continue;
      claim.expiring = row;
      const result = run(`UPDATE world_opportunities SET state='resolved',resolution='expired',resolvedAt=?
        WHERE opportunityId=? AND state IN ('pending','leased') AND submitEnd<=?`, tick, row.opportunityId, tick);
      if (result.changes !== 1) throw Error('NEEDS_ATTENTION');
      if (failure) run('DELETE FROM world_expiry_failures WHERE opportunityId=?', row.opportunityId);
      claim.expiring = null;
    }
    if (rows.length) cursor(rows.at(-1));
  }

  function reserve(tick) {
    const prior = guard();
    if (!prior && !due(tick)) return {};
    if (tick < clock()) throw Error('WORLD_TIME_ROLLBACK');
    const host = now();
    if (prior) {
      if (prior.state === 'NEEDS_ATTENTION' || host < prior.untilMs || tick < prior.tick) return pending(prior.state);
      if (prior.attempts >= MAX_ATTEMPTS) {
        run("UPDATE environment_advance SET state='NEEDS_ATTENTION' WHERE singleton=1");
        return pending('NEEDS_ATTENTION');
      }
    }
    const lease = uid(), attempts = (prior?.attempts ?? 0) + 1;
    run("INSERT OR REPLACE INTO environment_advance VALUES(1,?,?,?,?,'running')", tick, lease, host + LEASE_MS, attempts);
    return { lease, attempts, skipExpiry: prior?.state === 'expiry_failed' && effectsDue(tick) };
  }

  function failed(claim) {
    if (guard()?.lease !== claim.lease) return;
    const host = now();
    if (claim.expiring) {
      const { opportunityId } = claim.expiring;
      const attempts = (get('SELECT attempts FROM world_expiry_failures WHERE opportunityId=?', opportunityId)?.attempts ?? 0) + 1;
      run('INSERT OR REPLACE INTO world_expiry_failures VALUES(?,?,?,?)', opportunityId, attempts,
        host + 1000 * 2 ** (attempts - 1), attempts >= MAX_ATTEMPTS ? 'NEEDS_ATTENTION' : 'retry');
      cursor(claim.expiring);
      // The physical pass did not run. Keep its barrier and give it priority.
      run("UPDATE environment_advance SET state='expiry_failed',attempts=attempts-1,untilMs=0 WHERE lease=?", claim.lease);
      return;
    }
    // Allow one immediate recovery, then back off on the monotonic host clock.
    run('UPDATE environment_advance SET state=?,untilMs=? WHERE lease=?',
      claim.attempts >= MAX_ATTEMPTS ? 'NEEDS_ATTENTION' : 'retry',
      claim.attempts === 2 ? host + 2000 : 0, claim.lease);
  }

  // Wrap the caller's synchronous clock transaction. The reservation survives
  // rollback or process loss. Only the same lease can release it, atomically
  // with the clock, physical changes, facts and projections.
  let activeClaim;
  function withAdvance(tick, fn) {
    if (!Number.isSafeInteger(tick) || tick < 0) throw Error('INVALID_WORLD_TIME');
    if (activeClaim) throw Error('Nested advance');
    // Fresh town seeding already owns a transaction and has no due work.
    let claim = {};
    if (guard() || due(tick)) {
      if (db.isTransaction) throw Error('OUTSIDE_TRANSACTION_REQUIRED');
      claim = write(() => reserve(tick));
    }
    if (claim.pending) return claim;
    activeClaim = claim;
    try {
      return fn();
    } catch (error) {
      if (claim.lease) write(() => failed(claim));
      throw error;
    } finally {
      activeClaim = undefined;
    }
  }

  function advance(tick = clock()) {
    if (!Number.isSafeInteger(tick) || tick < 0) throw Error('INVALID_WORLD_TIME');
    if (!db.isTransaction) return withAdvance(tick, () => write(() => advance(tick)));
    const claim = activeClaim ?? {};
    const current = guard();
    if (current?.lease !== claim.lease || (current && (current.tick !== tick || current.untilMs <= now()))) {
      throw Error('EXPIRED_STAGE_LEASE');
    }
    if (activeClaim && !current) {
      // A concurrent proposal between discovery and the clock write requires
      // a fresh reservation. Roll the tick back without touching the new edge.
      if (due(tick)) throw Error('ENVIRONMENT_PENDING');
      return { activated: 0, expired: 0 };
    }
    if (!claim.skipExpiry) expireOpportunities(tick, claim);
    const result = settleEffects(tick);
    if (current && (now() >= current.untilMs ||
        run('DELETE FROM environment_advance WHERE lease=?', claim.lease).changes !== 1)) {
      throw Error('EXPIRED_STAGE_LEASE');
    }
    return result;
  }

  function settleEffects(tick) {
    // Include both edges when recovering across a whole window. At equal
    // times [start,end) requires removing the previous effect first.
    // Limit each ordered index scan before the merge, including large sets
    // of simultaneous edges. SQLite otherwise sorts the entire due range.
    const edges = all(`SELECT * FROM (SELECT effectId, startAt AS at, 1 AS activating FROM environment_effects
        WHERE state='scheduled' AND startAt<=? ORDER BY startAt,effectId LIMIT ?)
      UNION ALL SELECT * FROM (SELECT effectId, endAt AS at, 0 AS activating FROM environment_effects
        WHERE state='scheduled' AND endAt<=? ORDER BY endAt,effectId LIMIT ?)
      UNION ALL SELECT * FROM (SELECT effectId, endAt AS at, 0 AS activating FROM environment_effects
        WHERE state='active' AND endAt<=? ORDER BY endAt,effectId LIMIT ?)
      ORDER BY at, activating, effectId LIMIT ?`, tick, BATCH + 1, tick, BATCH + 1, tick, BATCH + 1, BATCH + 1);
    let activated = 0, expired = 0;
    const cancelled = new Set();
    for (const edge of edges.slice(0, BATCH)) {
      if (cancelled.has(edge.effectId)) continue;
      const active = !!edge.activating;
      const eff = get(`SELECT e.*, p.turnId, p.rootEventId, o.naturalKey, pl.name placeName
        FROM environment_effects e JOIN world_proposals p USING(proposalId) JOIN world_opportunities o USING(opportunityId)
        JOIN world_places pl ON pl.id=e.scopePlaceId
        WHERE e.effectId=? AND e.state=?`, edge.effectId, active ? 'scheduled' : 'active');
      if (!eff) throw Error('NEEDS_ATTENTION');
      const visible = {
        status: active ? 'active' : 'ended',
        kind: eff.kind,
        place: eff.placeName,
        effectiveWindow: { startAt: eff.startAt, endAt: eff.endAt, timeZone: 'UTC' },
        recovery: eff.recoveryKind,
        ruleVersion: eff.ruleVersion,
      };
      const ctx = { turnId: eff.turnId, rootEventId: eff.rootEventId, permissionVersion: 1 };
      let emitted;
      if (active && SPAWN_KINDS.has(eff.kind)) {
        const floor = get('SELECT count(*) n FROM world_entities WHERE placeId=?', eff.scopePlaceId).n;
        const chosen = floor < LIMIT && (!customPack(db) || !isPrivatePlace(eff.scopePlaceId)) ? pickSpawnPoolItem(eff) : null;
        if (!chosen && customPack(db)) {
          // Stock or permissions may change between scheduling and activation.
          const end = emitEnv(ctx, uid(), 'environment.expired', eff.effectId, eff.scopePlaceId,
            { ...visible, status: 'cancelled' }, edge.at);
          if (run(`UPDATE environment_effects SET state='cancelled',expiredEventId=?,expiredEvidenceId=?
            WHERE effectId=? AND state='scheduled'`, end.eventId, end.evidenceId, eff.effectId).changes !== 1) throw Error('NEEDS_ATTENTION');
          cancelled.add(eff.effectId);
          continue;
        }
        emitted = emitEnv(ctx, uid(), 'environment.applied', eff.effectId, eff.scopePlaceId, visible, edge.at);
        applyPhysical(eff, active, edge.at, emitted.eventId, chosen);
      } else {
        applyPhysical(eff, active, edge.at);
        emitted = emitEnv(ctx, uid(), active ? 'environment.applied' : 'environment.expired',
          eff.effectId, eff.scopePlaceId, visible, edge.at);
      }
      const result = run(active
        ? "UPDATE environment_effects SET state='active',appliedEventId=?,appliedEvidenceId=? WHERE effectId=? AND state='scheduled'"
        : "UPDATE environment_effects SET state='ended',expiredEventId=?,expiredEvidenceId=? WHERE effectId=? AND state='active'",
        emitted.eventId, emitted.evidenceId, eff.effectId);
      if (result.changes !== 1) throw Error('NEEDS_ATTENTION');
      if (active) activated++;
      else expired++;
    }
    return { activated, expired, ...(edges.length > BATCH && { pending: true }) };
  }

  function runDeterministic(opportunityId, opts = {}) {
    if (!isEnabled()) return { outcome: 'CAPABILITY_UNAVAILABLE', proposed: false };
    if (backlogged()) return { outcome: 'idle', pending: true, proposed: false };
    const {
      turnId = uid(),
      rootEventId = opportunityId,
      leaseId,
      permissionVersion = 1,
      runtimeGeneration = 1,
      expiresAt,
    } = opts;
    let opp = get('SELECT * FROM world_opportunities WHERE opportunityId=?', opportunityId);
    if (!opp || opp.state === 'resolved') return { outcome: 'idle', proposed: false };
    if (opp.state === 'pending' || (opp.state === 'leased' && opp.leaseUntilMs <= now())) {
      opp = leaseOpportunity(opportunityId, { leaseId: leaseId ?? uid() });
      if (!opp) return { outcome: 'idle', proposed: false };
    } else if (leaseId && opp.leaseId !== leaseId) {
      return { outcome: 'FORBIDDEN', proposed: false };
    }
    const c = Object.freeze({
      schemaVersion: 1,
      worldInstanceId,
      subjectKind: 'world_agent',
      subjectId: 'world_agent',
      runtimeGeneration,
      permissionVersion,
      leaseId: opp.leaseId,
      expiresAt: expiresAt ?? opp.leaseUntilMs,
      turnId,
      rootEventId,
    });
    const pub = publicContext(opportunityId, c);
    if (!pub) {
      resolveNoProposal(opp.opportunityId, opp.leaseId);
      return { outcome: 'no_proposal', proposed: false, turnId, choice: 'no_proposal' };
    }

    return write(() => {
      const currentOpp = get('SELECT * FROM world_opportunities WHERE opportunityId=?', opportunityId);
      if (!currentOpp || currentOpp.state === 'resolved') return { outcome: 'idle', proposed: false };
      const keyRow = get('SELECT ref_key FROM world_agent_seed WHERE singleton=1');
      if (!keyRow) throw new Error('NOT_AVAILABLE');
      const pack = customPack(db);
      const prngBuf = createHmac('sha256', keyRow.ref_key)
        .update(JSON.stringify([worldInstanceId, pack ? 'pack' : currentOpp.opportunityId, currentOpp.naturalKey, currentOpp.attempts]))
        .digest();
      const rand = idx => prngBuf.readUInt32BE((idx % 8) * 4) / 0x100000000;

      const at = clock();
      const oppKinds = JSON.parse(currentOpp.allowedKinds);
      const sources = all('SELECT * FROM world_sources WHERE validUntil>? ORDER BY sourceId LIMIT ?', at, LIMIT);

      const sheltered = isPlaceSheltered(db, currentOpp.scopePlaceId);
      const curWeather = pack ? null : weatherAt(db, at);
      const weather = weatherOptions(pack);
      const weatherKinds = weather.map(w => w.kind);
      const weatherPool = [];
      for (const { kind: k, weight, shelteredOnly } of weather) {
        if (k === curWeather || !oppKinds.includes(k) || (shelteredOnly && !sheltered)) continue;
        for (const src of sources) {
          if (src.scopePlaceId && src.scopePlaceId !== currentOpp.scopePlaceId) continue;
          const srcKinds = JSON.parse(src.allowedKinds);
          if (!srcKinds.includes(k)) continue;
          const wStart = Math.max(at, currentOpp.effectiveStart, src.validFrom);
          const wMaxEnd = Math.min(currentOpp.effectiveEnd, src.validUntil);
          if (wStart >= wMaxEnd) continue;
          const maxDur = wMaxEnd - wStart;
          const maxSteps = Math.min(16, Math.floor(maxDur / 900));
          const dur = maxSteps >= 2
            ? (2 + Math.floor(rand(2) * (maxSteps - 1))) * 900
            : maxDur;
          const wEnd = wStart + dur;
          if (!weatherConflict(weatherKinds, wStart, wEnd)) {
            weatherPool.push({ kind: k, weight, source: src, startAt: wStart, endAt: wEnd });
            break;
          }
        }
      }

      const spawnOptions = [];
      const spawnKinds = pack ? ['spawn_item'] : [...SPAWN_KINDS];
      if (!isPrivatePlace(currentOpp.scopePlaceId) && spawnKinds.some(kind => oppKinds.includes(kind)) &&
          (pack ? spawnPool(currentOpp.scopePlaceId).length > 0 : !sheltered)) {
        const floor = get('SELECT count(*) n FROM world_entities WHERE placeId=?', currentOpp.scopePlaceId).n;
        const dayStart = Math.floor(at / 86400) * 86400;
        const dayEnd = dayStart + 86400;
        const dailySpawns = get(`SELECT count(*) n FROM world_proposals
          WHERE scopePlaceId=? AND kind IN ('tide_drop','spawn_item') AND status='accepted' AND committedAt>=? AND committedAt<?`,
          currentOpp.scopePlaceId, dayStart, dayEnd).n;
        if (floor < LIMIT && dailySpawns < DAILY_SPAWN_LIMIT) {
          for (const k of spawnKinds) {
            if (!oppKinds.includes(k)) continue;
            for (const src of sources) {
              if (!src.allowSpawn || (src.scopePlaceId && src.scopePlaceId !== currentOpp.scopePlaceId)) continue;
              const srcKinds = JSON.parse(src.allowedKinds);
              if (!srcKinds.includes(k)) continue;
              const wStart = Math.max(at, currentOpp.effectiveStart, src.validFrom);
              const wEnd = Math.min(currentOpp.effectiveEnd, src.validUntil);
              if (wStart >= wEnd) continue;
              const conflict = get(`SELECT 1 FROM environment_effects
                WHERE scopePlaceId=? AND kind=? AND state IN ('scheduled','active') AND startAt<? AND endAt>?`,
                currentOpp.scopePlaceId, k, wEnd, wStart);
              if (!conflict) {
                spawnOptions.push({ kind: k, source: src, startAt: wStart, endAt: wEnd });
                break;
              }
            }
          }
        }
      }

      const candidates = [{ type: 'no_proposal', weight: 45 }];
      if (weatherPool.length) candidates.push({ type: 'weather', weight: 35 });
      if (spawnOptions.length) candidates.push({ type: pack ? 'spawn_item' : 'tide_drop', weight: 20 });
      const selected = weightedChoice(candidates, rand(0));

      if (selected.type === 'no_proposal') {
        resolveNoProposal(currentOpp.opportunityId, currentOpp.leaseId);
        return { outcome: 'no_proposal', proposed: false, turnId, choice: 'no_proposal' };
      }

      const chosen = selected.type === 'weather' ? weightedChoice(weatherPool, rand(1))
        : spawnOptions[Math.floor(rand(1) * spawnOptions.length)];
      const ref = refMaker(ctxBinding(c));
      const callObj = {
        callId: `det:${currentOpp.opportunityId}:${currentOpp.attempts}`,
        name: 'proposeEvent',
        args: {
          opportunityRef: ref('opportunity', currentOpp.opportunityId),
          kind: chosen.kind,
          sourceRef: ref('source', chosen.source.sourceId),
          scopeRef: ref('scope', currentOpp.scopePlaceId),
          effectiveWindow: { startAt: chosen.startAt, endAt: chosen.endAt, timeZone: 'UTC' },
          recoveryRef: ref('recovery', 'revert_effect'),
        },
      };
      const target = resolve(c, callObj);
      if (target?.rejected) {
        resolveNoProposal(currentOpp.opportunityId, currentOpp.leaseId);
        return { outcome: 'no_proposal', proposed: false, rejected: target.rejected, turnId, choice: 'no_proposal' };
      }
      const receiptId = uid();
      const domain = apply(c, callObj, target, receiptId);
      return { outcome: 'proposed', proposed: true, turnId, choice: selected.type, kind: chosen.kind, ...domain };
    });
  }

  return {
    isEnabled,
    seed,
    registerSource,
    createOpportunity,
    leaseOpportunity,
    resolveNoProposal,
    publicContext,
    resolve,
    apply,
    runDeterministic,
    advance,
    withAdvance,
    backlogged,
    opportunityOf: opportunityId => get('SELECT * FROM world_opportunities WHERE opportunityId=?', opportunityId),
    effectOf: effectId => get('SELECT * FROM environment_effects WHERE effectId=?', effectId),
  };
}
