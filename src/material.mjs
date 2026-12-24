import { isResident, residentSQL } from './residents.mjs';
import { createHmac, randomUUID as uid } from 'node:crypto';
import { digest } from './runtime.mjs';
import { currentPolicy, sceneCatalogVersion, chatCatalogVersion, bionicCatalogVersion, ecologyCatalogVersion, culinaryCatalogVersion, perceptionCatalogVersion } from './tool-catalog.mjs';
import {
  applyTemperature, temperatureRange, temperatureRule, temperatureSignal, validTemperature, visibleDimensions,
  applyBodyElapsed, validBodyRule, bodyLevel, bodyRules, BODY_MAX, BODY_SCALE,
} from './body-dimensions.mjs';
import {
  ensureEntityTables, depositInventory, acquireFacilityOccupancy, bindFacilityActivity, releaseFacilityOccupancy, facilityById, OCCUPIABLE_TEMPLATES,
} from './object-rules.mjs';
import { resolveDefId, defaultTagsFor, getDef } from './item-catalog.mjs';
import { isEnvironmentEnabled, evaluatePlaceEnvironment, sleepLightFactor } from './environment-rules.mjs';

// I08 shares one publication order across both effect ledgers. Bare kernel
// adapters without delivery have no facts ledger and retain their old order.
export function publicationOrder(db, streamId, fallback) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='facts'").get()) return { seq: fallback };
  const { seq } = db.prepare('SELECT coalesce(max(streamSeq),0)+1 seq FROM facts WHERE streamId=?').get(streamId);
  if (!Number.isSafeInteger(seq) || seq < 1) throw Error('INVALID_SEQUENCE');
  return { seq, sequenceBasis: 'published' };
}

// SQL aliases f (facts) and b (mat_effects). A silent upgrade advances
// physical revision without issuing an event or changing the stream.
export const activityFactMatch = `b.activityId=f.streamId AND b.eventId=f.eventId AND b.receiptId=f.receiptId
  AND CASE WHEN json_valid(b.fact) THEN
    json_extract(b.fact,'$.eventId')=f.eventId AND json_extract(b.fact,'$.receiptId')=f.receiptId
    AND json_extract(b.fact,'$.seq')=f.streamSeq AND json_extract(b.fact,'$.afterRevision')=b.revision
    AND json_extract(b.fact,'$.beforeRevision')=b.revision-1
    AND (json_extract(b.fact,'$.sequenceBasis')='published'
      OR (json_type(b.fact,'$.sequenceBasis') IS NULL AND b.revision=f.streamSeq))
  ELSE 0 END`;

export { bodyRules };
export const YIELDABLE_ACTIVITIES = new Set(['focus', 'rest']);
const ACTIVITY_LABELS = Object.freeze({ read: '阅读', sleep: '睡眠', rest: '休息', focus: '专注' });

const RULE = 1, BATCH = 16, STAGES = 3, MAX_ATTEMPTS = 3, PAGE = 60, PREPARE = 30, LEASE_MS = 1000;
const actions = new Map([['book', 'read'], ['food', 'eat'], ['water', 'drink']]);
const bounded = (n, max) => Number.isSafeInteger(n) && n > 0 && n <= max;
const text = s => typeof s === 'string' && s.length <= 1024 && !!s.trim() && !s.includes('\0') && s.isWellFormed();
const open = a => a?.status === 'active' || a?.status === 'paused';

function ensureBodyRuleStateTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS mat_body_rule_state(
    personaId TEXT PRIMARY KEY REFERENCES world_actors,
    rule INTEGER NOT NULL CHECK(rule IN (1, 2)),
    hungerSub INTEGER NOT NULL DEFAULT 0 CHECK(hungerSub BETWEEN 0 AND 359),
    thirstSub INTEGER NOT NULL DEFAULT 0 CHECK(thirstSub BETWEEN 0 AND 359),
    fatigueSub INTEGER NOT NULL DEFAULT 0 CHECK(fatigueSub BETWEEN 0 AND 359)
  ) STRICT;`);
}

function defaultBodyRule(db) {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mat_body_rule_state'").get() &&
      db.prepare('SELECT 1 FROM mat_body_rule_state WHERE rule=2 LIMIT 1').get()) return 2;
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_feature_upgrades'").get() &&
      db.prepare("SELECT 1 FROM town_feature_upgrades WHERE feature IN ('seaside-m2-m3','seaside-m2-m3-body')").get()) return 2;
  return 1;
}

// Same rule and initial state for seed and later I11 additions. This only
// inserts new rows in the caller's world transaction, never replaces a body.
export function syncEnvironmentLights(db, tick, onDarken) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if (!isEnvironmentEnabled(db)) return 0;
  const rows = db.prepare('SELECT place, lit, revision FROM mat_lights ORDER BY place').all();
  let changed = 0;
  for (const row of rows) {
    const env = evaluatePlaceEnvironment(db, row.place, tick);
    const nextLit = env.lit ? 1 : 0;
    if (row.lit !== nextLit) {
      if (nextLit === 0 && onDarken) onDarken(row.place, tick);
      db.prepare('UPDATE mat_lights SET lit=?, revision=revision+1 WHERE place=?').run(nextLit, row.place);
      changed++;
    }
  }
  return changed;
}

export function validMaterialItem({ kind, portions, pages, contentRevision = 1 }) {
  if (!actions.has(kind) && kind !== 'ingredient') return true;
  if (kind !== 'book') return bounded(portions, 1000);
  if (!Array.isArray(pages) || !bounded(pages.length, 256) || !bounded(contentRevision, Number.MAX_SAFE_INTEGER)) return false;
  for (let i = 0; i < pages.length; i++) {
    if (!text(Object.getOwnPropertyDescriptor(pages, i)?.value)) return false;
  }
  return true;
}

// Explicit adoption of a pre-temperature world. No historical intervals are
// reconstructed and no legacy hunger/thirst/fatigue values are overwritten.
export function enableTemperature(db,at,places) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  const write=(sql,...args)=>{
    if (db.prepare(sql).run(...args).changes!==1) throw Error('TEMPERATURE_FENCE');
  };
  for (const {id,temperature} of places) {
    if (!validTemperature(temperature)) throw Error('INVALID_ENVIRONMENT');
    write('INSERT INTO mat_place_temperatures VALUES(?,?,?,?)',id,temperatureRule,temperature,at);
  }
  for (const actor of db.prepare('SELECT id,place,revision FROM world_actors').all()) {
    write(`INSERT INTO mat_body_dimension_registry VALUES(?,'temperature',?,?,0,'ready')`,actor.id,temperatureRule,at);
    write(`INSERT INTO mat_body_dimensions VALUES(?,'temperature',?,1,?,?,?,?,0,'ready')`,
      actor.id,temperatureRule,at,temperatureRange.initial,actor.place,actor.revision);
  }
}

// Carry only the paused bookmark to the approved generation. There is no
// active lease or due work. Resume requires a new native call and grant.
export function carryBookmark(db,row) {
  if (!db.isTransaction || db.prepare(`UPDATE mat_activities SET permissionVersion=permissionVersion+1,
    runtimeGeneration=runtimeGeneration+1,revision=revision+1 WHERE activityId=? AND personaId=?
    AND permissionVersion=? AND runtimeGeneration=? AND revision=? AND action='read' AND status='paused'
    AND lease IS NULL AND due IS NULL AND EXISTS(SELECT 1 FROM mat_cursors c WHERE c.personaId=mat_activities.personaId
      AND c.itemId=mat_activities.itemId AND c.contentRevision=mat_activities.contentRevision AND c.progress=mat_activities.progress)`)
    .run(row.activityId,row.personaId,row.permissionVersion,row.runtimeGeneration,row.revision).changes!==1)
    throw Error('BOOKMARK_CONFLICT');
}

// I08: bind the exact pre-cut activity to its native grant and current event.
// No matching by nearest tick/previous revision; neither the private payload
// nor the original permission is copied into a new delivery.
export function activitySource(db, a) {
  const { activityId, personaId, generation, revision, action, stage, progress, total, since } = a;
  const interval = stage === 'preparing' ? PREPARE : action === 'read' ? PAGE : total - progress;
  if (a.status !== 'active' || !validBodyRule(a.rule) || progress < 0 || progress >= total || a.due !== since + interval ||
      !(action === 'sleep' && ['preparing','asleep'].includes(stage) || action === 'rest' && stage === 'resting' ||
        action === 'read' && stage === 'reading')) return null;
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const grant = get('SELECT * FROM mat_grants WHERE activityId=? AND generation=?', activityId, generation);
  if (!grant) return null;
  const { turnId, rootEventId, sourceReceipt } = grant;
  const call = get('SELECT * FROM world_calls WHERE receipt_id=?', sourceReceipt);
  let origin, response;
  try { origin = JSON.parse(call.origin); response = JSON.parse(call.response); } catch { return null; }
  const name = generation === 1 ? action : 'controlActivity';
  if (origin?.name !== name || origin.worldInstanceId !== get('SELECT world_instance_id FROM ema_store WHERE singleton=1')?.world_instance_id || origin.personaId !== personaId ||
      origin.turnId !== turnId || origin.rootEventId !== rootEventId || origin.permissionVersion !== a.permissionVersion ||
      origin.runtimeGeneration !== a.runtimeGeneration || typeof origin.callId !== 'string' ||
      response?.receiptId !== sourceReceipt || response.callId !== origin.callId || response.activityId !== activityId ||
      response.generation !== generation || response.visible?.activity?.action !== action ||
      response.visible.activity.total !== total || response.visible.activity.progress !== grant.startProgress ||
      response.outcome !== (generation === 1 ? 'accepted' : 'committed')) return null;
  const native = get(`SELECT * FROM native_calls WHERE turnId=? AND callId=? AND state='returned' AND receiptId=?`,
    turnId, origin.callId, sourceReceipt);
  if (!native || native.attemptId !== origin.attemptId || native.digest !== call.payload_digest ||
      response.payloadDigest !== native.digest) return null;
  const event = physicalRevision => get(`SELECT f.*, b.fact, b.evidenceId, s.sessionId, s.bindingVersion, o.payload, i.commitRef
    FROM facts f JOIN mat_effects b ON ${activityFactMatch}
    JOIN fact_scope s USING(eventId) JOIN outbox o USING(eventId)
    JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
    WHERE f.streamId=? AND b.revision=? AND f.schemaVersion=1 AND f.turnId=? AND f.rootEventId=?
      AND f.kind IN ('activity.started','activity.progressed') AND o.consumerId='personal' AND o.purpose='memory'
      AND o.recipientRef=? AND o.permissionVersion=? AND o.state='confirmed' AND i.filtered=0 AND i.cursor=f.seq`,
    activityId, physicalRevision, turnId, rootEventId, personaId, a.permissionVersion);
  if (!Number.isSafeInteger(response.afterRevision) || response.beforeRevision !== response.afterRevision - 1 || response.afterRevision > revision) return null;
  const start = event(response.afterRevision), current = response.afterRevision === revision ? start : event(revision);
  if (!start || !current || start.receiptId !== sourceReceipt || start.eventId !== response.eventIds?.[0] ||
      start.kind !== (generation === 1 ? 'activity.started' : 'activity.progressed') || current.occurredAt !== since ||
      ((stage === 'asleep' || current !== start) && current.kind !== 'activity.progressed')) return null;
  let fact;
  try { fact = JSON.parse(current.fact); } catch { return null; }
  const v = fact?.visible;
  if (fact?.schemaVersion !== 1 || fact.worldInstanceId !== origin.worldInstanceId || fact.personaId !== personaId ||
      fact.activityId !== activityId || fact.streamId !== activityId || fact.seq !== current.streamSeq || fact.afterRevision !== revision ||
      fact.turnId !== turnId || fact.rootEventId !== rootEventId || fact.generation !== generation || fact.rule !== a.rule ||
      fact.eventId !== current.eventId || fact.receiptId !== current.receiptId || fact.type !== current.kind ||
      fact.occurredAt !== since || fact.stage !== stage || (fact.sessionId ?? '') !== current.sessionId ||
      (fact.bindingVersion ?? 0) !== current.bindingVersion || (current !== start && fact.sourceReceipt !== sourceReceipt) ||
      v?.action !== action || v.status !== 'active' || v.stage !== stage || v.progress !== progress || v.total !== total ||
      JSON.stringify(v) !== current.payload) return null;
  return digest({ a, grant, call, native, start, current });
}

// A feature approval alone cannot prove which revision was carried. Persist
// only the changed coordinates and a commitment to both sides of the cut.
function carryProof(db, row, source, upgrade) {
  const p = db.prepare('SELECT * FROM people WHERE personaId=?').get(row.personaId);
  if (!source || ![sceneCatalogVersion, chatCatalogVersion, bionicCatalogVersion, ecologyCatalogVersion, culinaryCatalogVersion, perceptionCatalogVersion].includes(currentPolicy(p)?.catalogVersion) || p.enabled !== 1 ||
      p.permissionVersion !== row.permissionVersion || p.runtimeGeneration !== row.runtimeGeneration) return null;
  const migration = db.prepare(`SELECT * FROM tool_migrations WHERE personaId=? AND permissionVersion=? AND source='host'`)
    .get(row.personaId, row.permissionVersion);
  if (!migration || migration.runtimeGeneration !== p.runtimeGeneration || migration.approvedTools !== p.tools ||
      migration.catalogVersion !== p.toolCatalogVersion || migration.catalogDigest !== p.toolCatalogDigest) return null;
  return digest({ row, source, upgrade, migration });
}

export function recordActivityCarry(db, a, source, upgrade) {
  const row = db.prepare('SELECT * FROM mat_activities WHERE activityId=?').get(a.activityId);
  const expected = { ...a, permissionVersion: a.permissionVersion + 1, runtimeGeneration: a.runtimeGeneration + 1, rule: 2 };
  if (a.rule === 1 && ['resting','asleep'].includes(a.stage)) {
    expected.since = upgrade.at;
    expected.progress += upgrade.at - a.since;
  }
  if (!db.isTransaction || !row || digest(row) !== digest(expected) || activitySource(db, a) !== source) throw Error('ACTIVITY_FENCE');
  const proof = carryProof(db, row, source, upgrade);
  if (!proof) throw Error('ACTIVITY_FENCE');
  db.exec(`CREATE TABLE IF NOT EXISTS mat_activity_carries(
    activityId TEXT PRIMARY KEY REFERENCES mat_activities, revision INTEGER NOT NULL,
    since INTEGER NOT NULL, progress INTEGER NOT NULL, rule INTEGER NOT NULL, proof TEXT NOT NULL) STRICT`);
  if (db.prepare('INSERT INTO mat_activity_carries VALUES(?,?,?,?,?,?)')
    .run(a.activityId, a.revision, a.since, a.progress, a.rule, proof).changes !== 1) throw Error('ACTIVITY_FENCE');
}

export function activityCarries(db, at) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mat_activity_carries'").get()) return {};
  const upgrade = db.prepare("SELECT * FROM town_feature_upgrades WHERE feature='seaside-m2-m3'").get();
  const result = Object.create(null);
  for (const c of db.prepare(`SELECT c.* FROM mat_activity_carries c JOIN mat_activities m USING(activityId,revision)
    WHERE m.status='active' AND m.since<=? AND m.due>? AND ${residentSQL(db, 'm.personaId')}`).all(at, at)) {
    const row = db.prepare('SELECT * FROM mat_activities WHERE activityId=?').get(c.activityId);
    const prior = { ...row, since: c.since, progress: c.progress, rule: c.rule,
      permissionVersion: row.permissionVersion - 1, runtimeGeneration: row.runtimeGeneration - 1 };
    result[c.activityId] = !!upgrade && upgrade.at <= at && upgrade.at >= c.since &&
      carryProof(db, row, activitySource(db, prior), upgrade) === c.proof;
  }
  return result;
}

// An explicit catalog migration may preserve only a live grant. Do not
// replace its receipt, reset attempts, or assign a new duration.
export function carryActivity(db,a) {
  if (!db.isTransaction || db.prepare(`UPDATE mat_activities SET permissionVersion=permissionVersion+1,runtimeGeneration=runtimeGeneration+1
    WHERE activityId=? AND permissionVersion=? AND runtimeGeneration=? AND status=? AND lease IS NULL AND rule=2
    AND EXISTS (SELECT 1 FROM mat_grants g WHERE g.activityId=mat_activities.activityId AND g.generation=mat_activities.generation)`)
    .run(a.activityId,a.permissionVersion,a.runtimeGeneration,a.status).changes!==1) throw Error('ACTIVITY_FENCE');
}

// Idempotent migration from body rule 1 to rule 2 at cutoff tick `at`.
// Segments any active rest/sleep/focus activity at `at` (settling [since, at]
// under rule 1 and advancing since=at, rule=2; sleep preparing keeps its
// prepare window without premature recovery), preserves paused read bookmarks.
export function upgradeBodyRule(db, at, { toRule = 2, carries = new Set() } = {}) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if (toRule !== 2 || !Number.isSafeInteger(at) || at < 0) throw Error('INVALID_BODY_RULE');
  ensureBodyRuleStateTable(db);
  const bodies = db.prepare('SELECT * FROM mat_bodies ORDER BY personaId').all();
  let upgraded = 0;
  for (const b of bodies) {
    if (b.rule === 2) {
      const sub = db.prepare('SELECT rule FROM mat_body_rule_state WHERE personaId=?').get(b.personaId);
      if (sub?.rule !== 2) throw Error('BODY_RULE_FENCE');
      continue;
    }
    if (b.rule !== 1) throw Error('INVALID_BODY_RULE');
    if (at < b.at) throw Error('INVALID_BODY_BOUNDARY');
    const a = db.prepare(`SELECT * FROM mat_activities WHERE personaId=? AND action IN ('rest','sleep','focus')
      AND status IN ('active','paused') ORDER BY rowid DESC LIMIT 1`).get(b.personaId);
    // An approved live carry is fenced by the new permission and runtime
    // generation. Keep its event sequence contiguous: this is not a step.
    const bump = carries.has(a?.activityId) ? 0 : 1;
    let nextBody;
    if (a && a.status === 'active' && (a.stage === 'resting' || a.stage === 'asleep' || a.stage === 'focusing')) {
      if (at < a.since || (a.due !== null && at > a.due)) throw Error('UPGRADE_NOT_SETTLED');
      let cur = b;
      if (a.since > cur.at) cur = applyBodyElapsed(cur, null, a.since).body;
      cur = applyBodyElapsed(cur, null, at, a.action === 'focus' ? undefined : a.action).body;
      nextBody = cur;
      const dt = at - a.since;
      if (db.prepare(`UPDATE mat_activities SET rule=2,since=?,progress=?,revision=revision+?
        WHERE activityId=? AND revision=?`).run(at, a.progress + dt, bump, a.activityId, a.revision).changes !== 1) {
        throw Error('ACTIVITY_FENCE');
      }
    } else {
      nextBody = applyBodyElapsed(b, null, at).body;
      if (a) {
        if (a.status === 'active' && a.stage === 'preparing' && (at < a.since || (a.due !== null && at > a.due))) {
          throw Error('UPGRADE_NOT_SETTLED');
        }
        if (db.prepare(`UPDATE mat_activities SET rule=2,revision=revision+?
          WHERE activityId=? AND revision=?`).run(bump, a.activityId, a.revision).changes !== 1) {
          throw Error('ACTIVITY_FENCE');
        }
      }
    }
    if (db.prepare(`UPDATE mat_bodies SET rule=2,at=?,hunger=?,thirst=?,fatigue=?,revision=revision+1
      WHERE personaId=? AND revision=? AND rule=1`)
      .run(at, nextBody.hunger, nextBody.thirst, nextBody.fatigue, b.personaId, b.revision).changes !== 1) {
      throw Error('BODY_FENCE');
    }
    if (db.prepare('INSERT INTO mat_body_rule_state VALUES(?,2,0,0,0)').run(b.personaId).changes !== 1) {
      throw Error('BODY_RULE_FENCE');
    }
    db.prepare("UPDATE mat_activities SET rule=2 WHERE personaId=? AND action='read' AND status IN ('active','paused') AND rule=1").run(b.personaId);
    upgraded++;
  }
  return { upgraded, at, toRule };
}

export function appendMaterial(db, at, { places = [], actors = [], items = [], bodyRule }) {
  if (!db.isTransaction) throw Error('material requires a transaction');
  const rule = bodyRule ?? defaultBodyRule(db);
  if (!validBodyRule(rule)) throw TypeError('invalid body rule');
  if (rule === 2) ensureBodyRuleStateTable(db);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  for (const place of places) {
    const { id, lit = true } = place;
    if (typeof lit !== 'boolean' || (Object.hasOwn(place, 'temperature') && !validTemperature(place.temperature))) {
      throw TypeError('invalid environment');
    }
    run('INSERT INTO mat_lights VALUES(?,?,1)', id, +lit);
    if (Object.hasOwn(place, 'temperature')) {
      if (run('INSERT INTO mat_place_temperatures VALUES(?,?,?,?)', id, temperatureRule, place.temperature, at).changes!==1)
        throw Error('TEMPERATURE_FENCE');
    }
  }
  for (const { personaId } of actors) {
    run('INSERT INTO mat_bodies VALUES(?,?,1,?,1800,1800,1800)', personaId, rule, at);
    if (rule === 2) run('INSERT INTO mat_body_rule_state VALUES(?,2,0,0,0)', personaId);
    const position = db.prepare(`SELECT a.place,a.revision,t.temperature FROM world_actors a
      LEFT JOIN mat_place_temperatures t ON t.place=a.place WHERE a.id=?`).get(personaId);
    if (position?.temperature) {
      run(`INSERT INTO mat_body_dimension_registry(personaId,kind,rule,enrolledAt,expectedHistory,status)
        VALUES(?,'temperature',?,?,0,'ready')`, personaId, temperatureRule, at);
      run(`INSERT INTO mat_body_dimensions(personaId,kind,rule,revision,at,value,place,actorRevision,pending,status)
        VALUES(?,'temperature',?,1,?,?,?,?,0,'ready')`, personaId, temperatureRule, at, temperatureRange.initial,
      position.place, position.revision);
    }
  }
  for (const item of items) {
    const { id, defId: givenDefId, kind, pages, portions, contentRevision = 1, tags: rawTags } = item;
    if (!actions.has(kind) && kind !== 'ingredient') continue; // Ordinary objects have no inferred use.
    if (!validMaterialItem(item)) throw TypeError('invalid material item');
    const defId = resolveDefId({ id, defId: givenDefId, kind, name: item.name }, db);
    if (kind !== 'book') {
      const mergedTags = [...defaultTagsFor(defId, db)];
      if (Array.isArray(rawTags)) {
        for (const t of rawTags) {
          if (typeof t === 'string' && t && !mergedTags.includes(t)) mergedTags.push(t);
        }
      }
      run('INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,?,?)',
        id, kind, RULE, portions, portions, JSON.stringify(mergedTags));
      continue;
    }
    run('INSERT INTO entity_readables(entityId,rule,total,contentRevision) VALUES(?,?,?,?)',
      id, RULE, pages.length, contentRevision);
    const insert = db.prepare('INSERT INTO mat_pages VALUES(?,?,?,?,?)');
    for (let i = 0; i < pages.length; i++) insert.run(id, contentRevision, i + 1, pages[i], digest(pages[i]));
  }
}

// No movement is simulated between worlds or during staging. Keep the
// target's history and use only its location/revision and thermal regime.
export function anchorArrival(db, personaId, at, thermalLoad) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  const p = db.prepare(`SELECT a.place,a.revision,t.temperature,d.value,d.status,r.expectedHistory,r.status registryStatus
    FROM world_actors a LEFT JOIN mat_place_temperatures t ON t.place=a.place AND t.definedAt<=?
    LEFT JOIN mat_body_dimensions d ON d.personaId=a.id
    LEFT JOIN mat_body_dimension_registry r ON r.personaId=a.id WHERE a.id=?`).get(at, personaId);
  if (!p || p.status !== p.registryStatus || p.status === 'needs_attention' || (p.status && p.expectedHistory !==
      db.prepare('SELECT coalesce(max(ordinal),0) n FROM mat_body_place_history WHERE personaId=?').get(personaId).n)) {
    throw Error('BODY_DIMENSION_FENCE');
  }
  if (db.prepare(`UPDATE mat_bodies SET at=?,revision=revision+(at<>?) WHERE personaId=? AND at<=?`)
    .run(at, at, personaId, at).changes !== 1) throw Error('BODY_FENCE');
  if (!p.temperature && !p.status && !db.prepare('SELECT 1 FROM mat_place_temperatures LIMIT 1').get()) return;
  const status = p.temperature ? 'ready' : 'inactive';
  const value = thermalLoad ?? p.value ?? temperatureRange.initial;
  db.prepare(`INSERT INTO mat_body_dimension_registry VALUES(?,'temperature',?,?,0,?)
    ON CONFLICT(personaId) DO UPDATE SET status=excluded.status`).run(personaId, temperatureRule, at, status);
  db.prepare(`INSERT INTO mat_body_dimensions VALUES(?,'temperature',?,1,?,?,?,?,0,?)
    ON CONFLICT(personaId) DO UPDATE SET revision=revision+1,at=excluded.at,value=excluded.value,
      place=excluded.place,actorRevision=excluded.actorRevision,pending=0,status=excluded.status`)
    .run(personaId, temperatureRule, at, value, p.place, p.revision, status);
}

export function material({ db, tx, now, worldInstanceId, person, publish, clock, scopeOf, endReading, bodyRule = 1 }) {
  if (!worldInstanceId || ![tx, now, person, publish, clock].every(f => typeof f === 'function')) {
    throw TypeError('material dependencies');
  }
  if (!validBodyRule(bodyRule)) throw TypeError('invalid body rule');
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  function writing() {
    if (!db.isTransaction) throw Error('material requires a transaction');
  }
  const write = fn => db.isTransaction ? fn() : tx(() => { writing(); return fn(); });
  function time() {
    const n = clock();
    if (!Number.isSafeInteger(n) || n < 0) throw Error('INVALID_WORLD_TIME');
    return n;
  }
  const foreground = "status='active' OR (status='paused' AND action='sleep')";
  write(() => {
    ensureEntityTables(db);
    db.exec(`
    CREATE TABLE IF NOT EXISTS mat_lights(place TEXT PRIMARY KEY REFERENCES world_places,
      lit INTEGER NOT NULL CHECK(lit IN (0,1)), revision INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS mat_blackouts(place TEXT PRIMARY KEY REFERENCES mat_lights,
      effectId TEXT UNIQUE NOT NULL, requestedLit INTEGER NOT NULL CHECK(requestedLit IN (0,1))) STRICT;
    CREATE TABLE IF NOT EXISTS mat_environment(sourceId TEXT PRIMARY KEY, eventId TEXT UNIQUE NOT NULL,
      place TEXT NOT NULL, change TEXT NOT NULL, at INTEGER NOT NULL, revision INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS mat_bodies(personaId TEXT PRIMARY KEY REFERENCES world_actors,
      rule INTEGER NOT NULL, revision INTEGER NOT NULL, at INTEGER NOT NULL,
      hunger INTEGER NOT NULL CHECK(hunger BETWEEN 0 AND 3600), thirst INTEGER NOT NULL CHECK(thirst BETWEEN 0 AND 3600),
      fatigue INTEGER NOT NULL CHECK(fatigue BETWEEN 0 AND 3600)) STRICT;
    CREATE TABLE IF NOT EXISTS mat_place_temperatures(place TEXT PRIMARY KEY REFERENCES world_places,
      rule INTEGER NOT NULL CHECK(rule=1), temperature TEXT NOT NULL CHECK(temperature IN ('cold','mild','hot')),
      definedAt INTEGER NOT NULL CHECK(definedAt>=0)) STRICT;
    CREATE TABLE IF NOT EXISTS mat_body_dimension_registry(personaId TEXT PRIMARY KEY REFERENCES world_actors,
      kind TEXT NOT NULL CHECK(kind='temperature'), rule INTEGER NOT NULL CHECK(rule=1),
      enrolledAt INTEGER NOT NULL CHECK(enrolledAt>=0), expectedHistory INTEGER NOT NULL CHECK(expectedHistory>=0),
      status TEXT NOT NULL CHECK(status IN ('inactive','ready','needs_attention'))) STRICT;
    CREATE TABLE IF NOT EXISTS mat_body_dimensions(personaId TEXT PRIMARY KEY REFERENCES world_actors,
      kind TEXT NOT NULL CHECK(kind='temperature'), rule INTEGER NOT NULL CHECK(rule=1), revision INTEGER NOT NULL CHECK(revision>0),
      at INTEGER NOT NULL CHECK(at>=0), value INTEGER NOT NULL CHECK(value BETWEEN -3600 AND 3600),
      place TEXT NOT NULL REFERENCES world_places, actorRevision INTEGER NOT NULL CHECK(actorRevision>0),
      pending INTEGER NOT NULL CHECK(pending IN (0,1)),
      status TEXT NOT NULL CHECK(status IN ('inactive','ready','needs_attention'))) STRICT;
    CREATE TABLE IF NOT EXISTS mat_body_place_history(personaId TEXT NOT NULL REFERENCES world_actors,
      actorRevision INTEGER NOT NULL CHECK(actorRevision>0), place TEXT NOT NULL REFERENCES world_places,
      fromAt INTEGER NOT NULL CHECK(fromAt>=0), untilAt INTEGER NOT NULL CHECK(untilAt>=fromAt),
      temperature TEXT CHECK(temperature IN ('cold','mild','hot')), rule INTEGER CHECK(rule=1),
      ordinal INTEGER NOT NULL CHECK(ordinal>0),UNIQUE(personaId,ordinal),
      PRIMARY KEY(personaId,actorRevision,fromAt)) STRICT;
    CREATE TRIGGER IF NOT EXISTS mat_history_lost AFTER DELETE ON mat_body_place_history BEGIN
      UPDATE mat_body_dimension_registry SET status='needs_attention' WHERE personaId=OLD.personaId;
    END;
    CREATE TRIGGER IF NOT EXISTS mat_history_changed AFTER UPDATE OF personaId,actorRevision,place,fromAt,untilAt,temperature,rule,ordinal
      ON mat_body_place_history BEGIN
      UPDATE mat_body_dimension_registry SET status='needs_attention' WHERE personaId IN (OLD.personaId,NEW.personaId);
    END;
    CREATE TABLE IF NOT EXISTS mat_pages(itemId TEXT REFERENCES world_entities(id), contentRevision INTEGER,
      page INTEGER, body TEXT NOT NULL, checksum TEXT NOT NULL, PRIMARY KEY(itemId,contentRevision,page)) STRICT;
    CREATE TABLE IF NOT EXISTS mat_cursors(personaId TEXT REFERENCES world_actors, itemId TEXT REFERENCES world_entities(id),
      contentRevision INTEGER NOT NULL, progress INTEGER NOT NULL, PRIMARY KEY(personaId,itemId)) STRICT;
    CREATE TABLE IF NOT EXISTS mat_activities(activityId TEXT PRIMARY KEY, personaId TEXT NOT NULL REFERENCES world_actors,
      action TEXT NOT NULL, itemId TEXT REFERENCES world_entities(id), contentRevision INTEGER, rule INTEGER NOT NULL,
      permissionVersion INTEGER NOT NULL, runtimeGeneration INTEGER NOT NULL,
      status TEXT NOT NULL, stage TEXT NOT NULL, reasonCode TEXT, revision INTEGER NOT NULL,
      generation INTEGER NOT NULL, progress INTEGER NOT NULL, total INTEGER NOT NULL,
      place TEXT NOT NULL, actorRevision INTEGER NOT NULL, lightRevision INTEGER NOT NULL, itemRevision INTEGER,
      since INTEGER NOT NULL, due INTEGER, attempts INTEGER NOT NULL DEFAULT 0, lease TEXT, untilMs INTEGER NOT NULL DEFAULT 0) STRICT;
    CREATE INDEX IF NOT EXISTS mat_due ON mat_activities(due,activityId) WHERE status='active';
    CREATE INDEX IF NOT EXISTS mat_here ON mat_activities(place,action,status);
    CREATE INDEX IF NOT EXISTS mat_person ON mat_activities(personaId);
    CREATE UNIQUE INDEX IF NOT EXISTS mat_reading ON mat_activities(personaId)
      WHERE action='read' AND status IN ('active','paused');
    CREATE TABLE IF NOT EXISTS mat_focus_targets(
      activityId TEXT PRIMARY KEY REFERENCES mat_activities,
      targetKind TEXT NOT NULL CHECK(targetKind IN ('sight','item','object','facility','actor')),
      targetId TEXT NOT NULL, targetLabel TEXT NOT NULL, targetRevision INTEGER,
      viaObjectId TEXT, viaObjectRevision INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS mat_choices(activityId TEXT PRIMARY KEY REFERENCES mat_activities,
      sourceReceipt TEXT UNIQUE NOT NULL, choiceJSON TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS mat_grants(activityId TEXT REFERENCES mat_activities, generation INTEGER,
      sourceReceipt TEXT UNIQUE NOT NULL REFERENCES mat_effects(receiptId) DEFERRABLE INITIALLY DEFERRED,
      turnId TEXT UNIQUE NOT NULL, rootEventId TEXT NOT NULL,
      startProgress INTEGER NOT NULL, PRIMARY KEY(activityId,generation)) STRICT;
    CREATE TABLE IF NOT EXISTS mat_effects(eventId TEXT PRIMARY KEY, receiptId TEXT UNIQUE NOT NULL,
      evidenceId TEXT UNIQUE, activityId TEXT, revision INTEGER NOT NULL, fact TEXT NOT NULL,
      UNIQUE(activityId,revision)) STRICT;
    `);
    ensureBodyRuleStateTable(db);

    // Only the foreground activity occupies the body. Keep one resumable
    // reading per person. Replace exactly the legacy index, never any data.
    const legacy = "CREATE UNIQUE INDEX mat_open ON mat_activities(personaId) WHERE status IN ('active','paused')";
    const prevForeground = "CREATE UNIQUE INDEX mat_open ON mat_activities(personaId) WHERE status='active' OR (status='paused' AND action!='read')";
    const currentIndex = `CREATE UNIQUE INDEX mat_open ON mat_activities(personaId) WHERE ${foreground}`;
    const old = get("SELECT sql FROM sqlite_schema WHERE type='index' AND name='mat_open'")?.sql;
    if (old === currentIndex) return;
    if (old && old !== legacy && old !== prevForeground) throw Error('UNKNOWN_ACTIVITY_INDEX');
    if (old) db.exec('DROP INDEX mat_open');
    db.exec(currentIndex);
  });

  function seed(data) {
    writing();
    appendMaterial(db, time(), { bodyRule, ...data });
  }

  const actor = id => get(`SELECT a.*,l.lit,l.revision lightRevision FROM world_actors a
    JOIN mat_lights l ON a.place=l.place WHERE a.id=?`, id);
  const body = id => get('SELECT * FROM mat_bodies WHERE personaId=?', id);
  const ruleState = id => get('SELECT * FROM mat_body_rule_state WHERE personaId=?', id);
  const focusTarget = activityId => get('SELECT * FROM mat_focus_targets WHERE activityId=?', activityId);
  const registry = id => get(`SELECT * FROM mat_body_dimension_registry WHERE personaId=? AND kind='temperature'`, id);
  const dimension = id => get(`SELECT * FROM mat_body_dimensions WHERE personaId=? AND kind='temperature'`, id);
  const placeTemperature = place => get('SELECT rule,temperature,definedAt FROM mat_place_temperatures WHERE place=?', place);
  const lastInterval = id => get('SELECT ordinal FROM mat_body_place_history WHERE personaId=? ORDER BY ordinal DESC LIMIT 1', id)?.ordinal ?? 0;

  function elapsed(b, at, effect) {
    const sub = b?.rule === 2 ? ruleState(b.personaId) : null;
    if (b?.rule === 2 && sub?.rule !== 2) throw Error('BODY_RULE_FENCE');
    return applyBodyElapsed(b, sub, at, effect).body;
  }

  function temperatureState(personaId, at) {
    const p = get('SELECT id,place,revision FROM world_actors WHERE id=?', personaId);
    const r = registry(personaId), d = dimension(personaId);
    if (!p || !r || !d || r.rule !== temperatureRule || d.rule !== temperatureRule ||
        r.status === 'needs_attention' || d.status === 'needs_attention' || r.status !== d.status ||
        lastInterval(personaId) !== r.expectedHistory || at < d.at) return null;
    const same = p.place === d.place && p.revision === d.actorRevision;
    const moved = !!d.pending && p.place !== d.place && p.revision === d.actorRevision + 1 &&
      !!get('SELECT 1 FROM world_edges WHERE src=? AND dst=?', d.place, p.place);
    if (!same && !moved) return null;
    const environment = placeTemperature(p.place);
    if (!environment || environment.rule !== temperatureRule || environment.definedAt>d.at || !validTemperature(environment.temperature))
      return { p, r, d, environment: null, moved };
    if (d.status === 'inactive' && !moved) return { p, r, d, environment: null, moved };
    const initial = d.status === 'inactive' ? temperatureRange.initial : d.value;
    return { p, r, d, environment, moved, value: applyTemperature(initial, d.at, at, environment.temperature) };
  }

  function temperatureView(personaId, at) {
    const state = temperatureState(personaId, at);
    if (!state?.environment || state.value === undefined) return {};
    return visibleDimensions({ temperature: temperatureSignal(state.value) });
  }

  function bodySignals(personaId, b) {
    return { observedAt: b.at, hunger: bodyLevel(b.hunger), thirst: bodyLevel(b.thirst), fatigue: bodyLevel(b.fatigue),
      ...temperatureView(personaId, b.at) };
  }

  function stopTemperature(personaId, revision) {
    run(`UPDATE mat_body_dimension_registry SET status='needs_attention' WHERE personaId=?`, personaId);
    if (revision !== undefined) run(`UPDATE mat_body_dimensions SET status='needs_attention',revision=revision+1
      WHERE personaId=? AND revision=?`, personaId, revision);
  }

  // Called by the world command in the same transaction immediately before
  // its location update. Cuts any open focus with LEFT_PLACE, releases any
  // occupied facility seat, and closes temperature interval.
  function beforeMove(personaId, at) {
    writing();
    if (!text(personaId) || !isResident(db, personaId) || !Number.isSafeInteger(at) || at < 0 || at !== time() || !body(personaId)) {
      throw Error('NOT_AVAILABLE');
    }
    const p = get('SELECT id,place,revision FROM world_actors WHERE id=?', personaId);
    if (!p) throw Error('NOT_AVAILABLE');
    const openFocus = get(`SELECT * FROM mat_activities WHERE personaId=? AND action='focus'
      AND status IN ('active','paused') ORDER BY rowid DESC LIMIT 1`, personaId);
    if (openFocus && valid(openFocus)) {
      settle(openFocus, Math.max(openFocus.since, at), { reason: 'LEFT_PLACE', cancel: true, force: true });
    }
    releaseFacilityOccupancy(db, { personaId });
    const openRead = get(`SELECT * FROM mat_activities WHERE personaId=? AND action='read'
      AND status='active' ORDER BY rowid DESC LIMIT 1`, personaId);
    if (openRead && valid(openRead)) {
      settle(openRead, Math.max(openRead.since, at), { reason: 'LEFT_PLACE', force: true });
    }
    return closeTemperature(p, at, true);
  }
  function closeTemperature(p, at, moving) {
    const personaId = p.id;
    let r = registry(personaId), d = dimension(personaId);
    if (!d) {
      if (r) {
        stopTemperature(personaId);
        return false;
      }
      if (!get('SELECT 1 FROM mat_place_temperatures LIMIT 1')) return true;
      const environment = placeTemperature(p.place);
      const status = environment?.rule === temperatureRule ? 'ready' : 'inactive';
      run(`INSERT INTO mat_body_dimension_registry(personaId,kind,rule,enrolledAt,expectedHistory,status)
        VALUES(?,'temperature',?,?,0,?)`, personaId, temperatureRule, at, status);
      run(`INSERT INTO mat_body_dimensions(personaId,kind,rule,revision,at,value,place,actorRevision,pending,status)
        VALUES(?,'temperature',?,1,?,?,?,?,?,?)`, personaId, temperatureRule, at, temperatureRange.initial,
      p.place, p.revision, +moving, status);
      return true;
    }
    const state = temperatureState(personaId, at);
    if (!state) {
      stopTemperature(personaId, d.revision);
      return false;
    }
    const { environment } = state;
    if (at > d.at && (d.status === 'ready' || environment)) {
      if (run(`INSERT INTO mat_body_place_history(personaId,actorRevision,place,fromAt,untilAt,temperature,rule,ordinal)
        VALUES(?,?,?,?,?,?,?,?)`, personaId, p.revision, p.place, d.at, at,
        environment?.temperature ?? null, environment?.rule ?? null, state.r.expectedHistory+1).changes!==1) throw Error('BODY_HISTORY_FENCE');
      if (run(`UPDATE mat_body_dimension_registry SET expectedHistory=expectedHistory+1 WHERE personaId=?
        AND expectedHistory=?`, personaId, state.r.expectedHistory).changes !== 1) throw Error('BODY_HISTORY_FENCE');
      r = registry(personaId);
    }
    if (d.status === 'ready' && !environment) {
      stopTemperature(personaId, d.revision);
      return false;
    }
    const status = environment ? 'ready' : 'inactive';
    const value = environment ? state.value : temperatureRange.initial;
    if (run(`UPDATE mat_body_dimensions SET revision=revision+1,at=?,value=?,place=?,actorRevision=?,pending=?,status=?
      WHERE personaId=? AND revision=? AND rule=?`, at, value, p.place, p.revision, +moving, status, personaId, d.revision,
    temperatureRule).changes !== 1) throw Error('BODY_DIMENSION_FENCE');
    if (r.status !== status && run(`UPDATE mat_body_dimension_registry SET status=? WHERE personaId=? AND status=?`,
      status, personaId, r.status).changes !== 1) throw Error('BODY_REGISTRY_FENCE');
    return true;
  }
  const reading = id => get(`SELECT * FROM mat_activities WHERE personaId=? AND action='read'
    AND status IN ('active','paused')`,id);
  const latest = id => get(`SELECT * FROM mat_activities WHERE personaId=? AND (${foreground})`,id)
    ?? reading(id) ?? get('SELECT * FROM mat_activities WHERE personaId=? ORDER BY since DESC,rowid DESC LIMIT 1',id);
  function vision(personaId) {
    const p=isResident(db, personaId) && actor(personaId);
    return {lit:!!p?.lit,revision:p?.lightRevision};
  }
  const grant = a => get('SELECT * FROM mat_grants WHERE activityId=? AND generation=?', a.activityId, a.generation);
  function valid(c) {
    const p = person(c.personaId);
    return !!p?.enabled && p.personaId === c.personaId && p.permissionVersion === c.permissionVersion &&
      p.runtimeGeneration === c.runtimeGeneration && Number.isSafeInteger(p.permissionVersion) && Number.isSafeInteger(p.runtimeGeneration);
  }
  const authorized = c => c.worldInstanceId === worldInstanceId && isResident(db, c.personaId) && valid(c);
  function reachableEntity(p, itemId) {
    if (!p || !text(itemId)) return null;
    let cur = get('SELECT * FROM world_entities WHERE id=? AND rule=?', itemId, RULE);
    if (!cur) return null;
    let depth = 0;
    while (cur) {
      if (cur.owner && cur.owner !== p.id && !JSON.parse(cur.users).includes(p.id)) return null;
      if (get('SELECT 1 FROM entity_transient_occupancy WHERE entityId=? AND untilMs>?', cur.id, now())) return null;
      if (!cur.parentId) {
        return (cur.holderId === p.id || cur.placeId === p.place) ? get('SELECT * FROM world_entities WHERE id=?', itemId) : null;
      }
      if (++depth >= 8) return null;
      const parent = get(`SELECT e.*,ec.opened,ec.capacity,ec.acceptTags FROM world_entities e
        LEFT JOIN entity_containers ec ON ec.entityId=e.id WHERE e.id=? AND e.rule=?`, cur.parentId, RULE);
      if (!parent || !parent.opened || (parent.capacity === 0 && parent.acceptTags === '[]')) return null;
      cur = parent;
    }
    return null;
  }
  const isVesselDef = defId => getDef(defId, db)?.category === 'vessel';
  function available(itemId) {
    const row = get(`SELECT e.defId,e.placeId,e.holderId,e.parentId,c.entityId AS hasCons,c.portions
      FROM world_entities e LEFT JOIN entity_consumables c ON c.entityId=e.id WHERE e.id=?`, itemId);
    if (!row || (row.placeId == null && row.holderId == null && row.parentId == null)) return false;
    if (row.hasCons != null && !isVesselDef(row.defId) && row.portions <= 0) return false;
    return true;
  }
  function local(p, itemId) {
    const e = reachableEntity(p, itemId);
    if (!e) return;
    const rd = get('SELECT * FROM entity_readables WHERE entityId=? AND rule=?', itemId, RULE);
    if (rd) {
      const cur = get('SELECT progress,contentRevision FROM mat_cursors WHERE itemId=? AND personaId=?', itemId, p.id);
      if (cur && cur.contentRevision !== rd.contentRevision) return;
      return {
        itemId: e.id, defId: e.defId, kind: 'book', rule: rd.rule, total: rd.total, portions: 0, contentRevision: rd.contentRevision,
        name: e.name, revision: e.revision, place: e.placeId, holder: e.holderId, parentId: e.parentId,
        progress: cur?.progress ?? 0,
      };
    }
    const cm = get('SELECT * FROM entity_consumables WHERE entityId=? AND rule=? AND portions>0', itemId, RULE);
    if (cm && !isVesselDef(e.defId)) {
      return {
        itemId: e.id, defId: e.defId, kind: cm.kind, rule: cm.rule, total: cm.total, portions: cm.portions, contentRevision: null,
        name: e.name, revision: e.revision, place: e.placeId, holder: e.holderId, parentId: e.parentId,
        progress: 0,
        recovery: cm.recovery ?? null,
        quality: cm.quality ?? null,
        flavor: cm.flavor ?? null,
        sensation: cm.sensation ?? null,
        temperatureDelta: cm.temperatureDelta ?? null,
      };
    }
  }
  function describe(c, itemId) {
    const item = authorized(c) && local(actor(c.personaId), itemId);
    if (!item || !vision(c.personaId).lit || !actions.has(item.kind)) return {};
    return { uses: [actions.get(item.kind)], ...(item.kind === 'book'
      ? { pages: item.total, progress: item.progress } : { portions: item.portions }) };
  }
  function page(a, n) {
    const row = get('SELECT body,checksum FROM mat_pages WHERE itemId=? AND contentRevision=? AND page=?',
      a.itemId, a.contentRevision, n);
    return row && text(row.body) && digest(row.body) === row.checksum ? row.body : null;
  }
  function reference(c, a) {
    return createHmac('sha256', get('SELECT ref_key FROM world_seed WHERE singleton=1').ref_key)
      .update(JSON.stringify(['activity', worldInstanceId, c.personaId, c.turnId, c.leaseId, c.rootEventId,
        c.runtimeGeneration, c.permissionVersion, c.expiresAt, a.activityId, a.generation, a.revision])).digest('base64url');
  }
  function activeBedFor(activityId) {
    if (!activityId || !get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='entity_occupancy'")) return null;
    return get(`SELECT e.id,e.name FROM entity_occupancy o JOIN world_entities e ON e.id=o.entityId
      JOIN entity_fixtures ef ON ef.entityId=e.id
      WHERE o.activityId=? AND ef.template='bed'`, activityId) ?? null;
  }
  function view(a) {
    const ft = a.action === 'focus' ? focusTarget(a.activityId) : null;
    const bed = a.action === 'sleep' ? activeBedFor(a.activityId) : null;
    return { action: a.action, status: a.status, stage: a.stage, progress: a.progress, total: a.total,
      ...(a.reasonCode && { reasonCode: a.reasonCode }),
      ...(bed && { onBed: true }),
      ...(ft && { target: { kind: ft.targetKind, name: ft.targetLabel } }) };
  }
  function snapshot(c) {
    if (!authorized(c)) return {};
    const p = actor(c.personaId), b = body(c.personaId), at = time();
    if (!p || !validBodyRule(b?.rule) || at < b.at) return {};
    const latestRow = latest(p.id);
    const a = latestRow && valid(latestRow) ? latestRow : null;
    // Don't extrapolate a recovery across an uncommitted interval.
    const asOf = a?.status === 'active' && a.action !== 'read' && a.action !== 'focus' ? Math.min(at, a.since) : at;
    const result = { lit: !!p.lit, body: bodySignals(c.personaId, elapsed(b, asOf)), activity: null };
    if (a) {
      result.activity = view(a);
      if (open(a)) result.activity.activityRef = reference(c, a);
      if (a.action === 'read' && a.progress > grant(a)?.startProgress && p.lit && validBodyRule(a.rule)) {
        const book = local(p, a.itemId);
        if (book?.contentRevision === a.contentRevision && book.progress === a.progress) {
          const last = page(a, a.progress);
          const origin=scopeOf?.(grant(a).turnId);
          const same=origin && (origin.sessionId??null)===(c.sessionId??null) && (origin.bindingVersion??null)===(c.bindingVersion??null);
          if (last && (!scopeOf || same || (origin && !origin.sessionId && c.privateLifeRecall))) result.activity.text = last;
        }
      }
    }
    return result;
  }

  function canRead(p, item) {
    return !!p.lit && item?.kind === 'book' && item.progress < item.total && !!page(item, item.progress + 1);
  }

  function checkFocusTarget(a, ft, p) {
    if (!p || p.place !== a.place || p.revision !== a.actorRevision) return { ok: false, reason: 'LEFT_PLACE' };
    if (!p.lit || p.lightRevision !== a.lightRevision) return { ok: false, reason: 'TOO_DARK' };
    const hasSocial = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='social_actor_state'");
    const viewerState = hasSocial ? get('SELECT occluded,isolatedZone FROM social_actor_state WHERE personaId=?', a.personaId) : null;
    if (viewerState && (viewerState.occluded || viewerState.isolatedZone != null)) return { ok: false, reason: 'OCCLUDED' };
    if (!ft) return { ok: false, reason: 'TARGET_REMOVED' };
    if (ft.targetKind === 'sight') {
      const sightRow = get('SELECT placeId, direct FROM world_sights WHERE id=?', ft.targetId);
      if (!sightRow) return { ok: false, reason: 'TARGET_REMOVED' };
      if (ft.viaObjectId) {
        if (!get('SELECT 1 FROM world_sight_vias WHERE sightId=? AND placeId=? AND objectId=?', ft.targetId, a.place, ft.viaObjectId)) {
          return { ok: false, reason: 'TARGET_REMOVED' };
        }
        const o = get(`SELECT e.*,ec.opened,ec.transparent FROM world_entities e
          LEFT JOIN entity_containers ec ON ec.entityId=e.id WHERE e.id=?`, ft.viaObjectId);
        if (!o || o.placeId !== a.place || o.rule !== RULE) return { ok: false, reason: 'TARGET_REMOVED' };
        if (!o.transparent && !o.opened) return { ok: false, reason: 'OCCLUDED' };
        if (o.owner && o.owner !== a.personaId && !JSON.parse(o.users).includes(a.personaId)) return { ok: false, reason: 'OCCLUDED' };
        if (get('SELECT 1 FROM entity_transient_occupancy WHERE entityId=? AND untilMs>?', o.id, now())) return { ok: false, reason: 'OCCLUDED' };
      } else if (!(sightRow.placeId === a.place && sightRow.direct === 1)) {
        const hasPlaceSights = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_place_sights'");
        if (!hasPlaceSights || !get('SELECT 1 FROM world_place_sights WHERE sightId=? AND placeId=?', ft.targetId, a.place)) {
          return { ok: false, reason: 'TARGET_REMOVED' };
        }
      }
      return { ok: true };
    }
    if (ft.targetKind === 'facility') {
      const site = get(`SELECT ef.template FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id
        WHERE e.id=? AND e.placeId=?`, ft.targetId, a.place);
      if (!site) return { ok: false, reason: 'TARGET_REMOVED' };
      if (OCCUPIABLE_TEMPLATES.has(site.template) && a.status === 'active' && !get(`SELECT 1 FROM entity_occupancy
        WHERE entityId=? AND personaId=? AND activityId=?`, ft.targetId, a.personaId, a.activityId)) return { ok: false, reason: 'SEAT_RELEASED' };
      return { ok: true };
    }
    if (ft.targetKind === 'item' || ft.targetKind === 'object') {
      let cur = get('SELECT * FROM world_entities WHERE id=? AND rule=?', ft.targetId, RULE);
      if (!cur) return { ok: false, reason: 'TARGET_REMOVED' };
      let depth = 0;
      while (cur) {
        if (cur.owner && cur.owner !== a.personaId && !JSON.parse(cur.users).includes(a.personaId)) return { ok: false, reason: 'OCCLUDED' };
        if (!cur.parentId) {
          return (cur.placeId === a.place || cur.holderId === a.personaId) ? { ok: true } : { ok: false, reason: 'TARGET_REMOVED' };
        }
        if (++depth >= 8) return { ok: false, reason: 'TARGET_REMOVED' };
        cur = get(`SELECT e.*,ec.opened FROM world_entities e
          LEFT JOIN entity_containers ec ON ec.entityId=e.id WHERE e.id=? AND e.rule=?`, cur.parentId, RULE);
        if (!cur) return { ok: false, reason: 'TARGET_REMOVED' };
        if (!cur.opened) return { ok: false, reason: 'OCCLUDED' };
      }
      return { ok: false, reason: 'TARGET_REMOVED' };
    }
    if (ft.targetKind === 'actor') {
      const targetActor = get('SELECT * FROM world_actors WHERE id=? AND place=?', ft.targetId, a.place);
      const targetPerson = person(ft.targetId);
      if (!targetActor || !targetPerson?.enabled || !isResident(db, ft.targetId)) return { ok: false, reason: 'TARGET_REMOVED' };
      const st = hasSocial ? get('SELECT occluded,isolatedZone FROM social_actor_state WHERE personaId=?', ft.targetId) : null;
      if (st && (st.occluded || st.isolatedZone != null)) return { ok: false, reason: 'OCCLUDED' };
      return { ok: true };
    }
    return { ok: false, reason: 'TARGET_REMOVED' };
  }

  function seatAvailableFor(personaId, facilityId, excludeActivityId = null) {
    const f = facilityById(db, facilityId);
    if (!f || !OCCUPIABLE_TEMPLATES.has(f.template)) return false;
    if (get('SELECT 1 FROM entity_occupancy WHERE personaId=? AND entityId<>? AND (? IS NULL OR activityId IS NULL OR activityId<>?)',
      personaId, facilityId, excludeActivityId, excludeActivityId)) return false;
    if (get('SELECT 1 FROM entity_occupancy WHERE personaId=? AND entityId=?', personaId, facilityId)) return true;
    return f.occupied < f.capacity;
  }

  function pendingEnd(a, at) {
    if (a.status !== 'active' || at < a.due) return false;
    if (a.action === 'read') {
      const g = grant(a);
      const left = g && Math.min(a.total, g.startProgress + STAGES) - a.progress;
      return !left || at - a.since >= left * PAGE;
    }
    return a.stage !== 'preparing' || at - a.due >= a.total - a.progress;
  }
  function check(c, { name, args }) {
    if (!authorized(c) || !args || typeof args !== 'object') return false;
    const p = actor(c.personaId), b = body(c.personaId), at = time();
    if (!p || !validBodyRule(b?.rule) || at < b.at) return false;
    const last = latest(p.id);
    const a = last && valid(last) ? last : null;
    const keys = (...fields) => Reflect.ownKeys(args).length === fields.length && fields.every(k => Object.hasOwn(args, k));
    const room = seconds => Number.isSafeInteger(at + seconds);
    const newGrant = () => !get('SELECT 1 FROM mat_grants WHERE turnId=?', c.turnId);
    if (name === 'controlActivity') {
      if (!keys('activityRef','operation') || !open(a) || a.rule !== b.rule || at < a.since || pendingEnd(a, at) ||
          args.activityRef !== reference(c, a)) return false;
      if (args.operation === 'cancel') return true;
      if (args.operation === 'pause') return a.status === 'active';
      if (args.operation !== 'resume' || a.status !== 'paused' || !newGrant()) return false;
      if (a.action === 'focus') {
        if (!room(a.total - a.progress)) return false;
        const ft = focusTarget(a.activityId);
        if (!checkFocusTarget({ ...a, actorRevision: p.revision, lightRevision: p.lightRevision }, ft, p).ok) return false;
        if (ft?.targetKind === 'facility' && OCCUPIABLE_TEMPLATES.has(facilityById(db, ft.targetId)?.template) && !seatAvailableFor(p.id, ft.targetId)) return false;
        return true;
      }
      if (a.action !== 'read') return room(a.total - a.progress + (a.action === 'sleep' ? PREPARE : 0));
      const item = local(p, a.itemId);
      return canRead(p, item) && item.contentRevision === a.contentRevision && item.progress === a.progress &&
        item.total === a.total && room(PAGE * STAGES);
    }
    const yieldableActive = c.perceptionV8 === true && a?.status === 'active' && YIELDABLE_ACTIVITIES.has(a.action);
    const pausedYieldable = c.perceptionV8 === true && a?.status === 'paused' && YIELDABLE_ACTIVITIES.has(a.action);
    if (name === 'eat' || name === 'drink') {
      if (a?.status === 'active' && !(c.perceptionV8 === true && a.action === 'focus' && !pendingEnd(a, at))) return false;
      return keys('itemId') && actions.get(local(p, args.itemId)?.kind) === name;
    }
    if (a?.status === 'active' && !yieldableActive) return false;
    if (!newGrant()) return false;
    const pausedBook = name === 'read' ? reading(p.id) : null;
    if (pausedBook && valid(pausedBook)) return false;
    if (open(a) && !yieldableActive && !pausedYieldable && (a.action !== 'read' || name === 'read')) return false;
    if (name === 'read') return keys('itemId') && room(PAGE * STAGES) && canRead(p, local(p, args.itemId));
    if (name === 'focus') {
      if (!keys('duration', 'target') || !bounded(args.duration, 86400) || !room(args.duration) || !p.lit || !args.target) return false;
      const excl = yieldableActive ? a.activityId : null;
      if (args.target.kind === 'facility' && OCCUPIABLE_TEMPLATES.has(facilityById(db, args.target.id)?.template) && !seatAvailableFor(p.id, args.target.id, excl)) return false;
      return true;
    }
    return (name === 'rest' || name === 'sleep') && keys('duration') && bounded(args.duration, 86400) &&
      room(args.duration + (name === 'sleep' ? PREPARE : 0));
  }

  function emit(c, receiptId, type, at, visible, meta, effect) {
    const { personaId, turnId, rootEventId } = c;
    const source = scopeOf ? scopeOf(turnId) : c;
    if (!source) throw Error('MISSING_SCOPE');
    const { activityId, beforeRevision, afterRevision } = meta;
    const eventId = uid(), evidenceId = effect ? uid() : null;
    const streamId = activityId ?? digest([worldInstanceId, 'item.transferred', effect.itemId]);
    const event = { schemaVersion: 1, eventId, receiptId, worldInstanceId, personaId, turnId, rootEventId,
      sessionId: source.sessionId, bindingVersion: source.bindingVersion,
      type, occurredAt: at, visible, streamId,
      ...publicationOrder(db, streamId, activityId ? afterRevision : beforeRevision) };
    const bRule = body(personaId)?.rule ?? bodyRule;
    if (!run('INSERT INTO mat_effects VALUES(?,?,?,?,?,?)', eventId, receiptId, evidenceId, activityId ?? null,
      afterRevision, JSON.stringify({ ...event, ...meta, rule: bRule, evidenceId, effect,
        sourceReceipt: c.sourceReceipt, environmentEventId: c.environmentEventId })).changes) throw Error('MISSING_EFFECT');
    const result = publish(event);
    if (type==='activity.ended' && visible.action==='read' && visible.status==='completed' && effect && endReading) {
      endReading(get('SELECT * FROM mat_activities WHERE activityId=?',activityId),{...event,evidenceId,effect});
    }
    if (typeof result?.then === 'function') Promise.resolve(result).catch(() => {});
    if (result === false || typeof result?.then === 'function') throw Error('PUBLICATION_FAILED');
    return { visible, ...meta, eventIds: [eventId], evidenceIds: evidenceId ? [evidenceId] : [] };
  }
  function changeBody(id, start, end, action, { onBed = false, recoveryOverride = null, place = null } = {}) {
    const b = body(id);
    if (!validBodyRule(b?.rule)) throw Error('BODY_RULE_FENCE');
    const sub = b.rule === 2 ? ruleState(id) : null;
    if (b.rule === 2 && sub?.rule !== 2) throw Error('BODY_RULE_FENCE');
    const bodyAction = action === 'focus' ? undefined : action;
    const effectiveStart = action === 'focus' ? Math.max(start, b.at) : start;
    const first = applyBodyElapsed(b, sub, effectiveStart);
    const useOverride = Number.isSafeInteger(recoveryOverride) && recoveryOverride >= 0 && (bodyAction === 'eat' || bodyAction === 'drink');
    const sleepLight = (bodyAction === 'sleep' && end > start && isEnvironmentEnabled(db) && place)
      ? sleepLightFactor(db, place, start, end)
      : null;
    const sleepFactor = sleepLight ? sleepLight.factor : 1;
    const second = (action === 'focus' && end <= effectiveStart)
      ? first
      : applyBodyElapsed(first.body, first.sub, end, (useOverride || sleepFactor < 1) ? undefined : bodyAction);
    if (useOverride) {
      const dim = bodyAction === 'eat' ? 'hunger' : 'thirst';
      if (b.rule === 1) {
        second.body[dim] = Math.max(0, Math.min(BODY_MAX, second.body[dim] - recoveryOverride));
      } else {
        const subKey = bodyAction === 'eat' ? 'hungerSub' : 'thirstSub';
        const total = Math.max(0, Math.min(BODY_MAX * BODY_SCALE,
          second.body[dim] * BODY_SCALE + second.sub[subKey] - recoveryOverride * BODY_SCALE));
        second.body[dim] = Math.floor(total / BODY_SCALE);
        second.sub[subKey] = total % BODY_SCALE;
      }
    }
    if (bodyAction === 'sleep' && end > start) {
      if (sleepFactor < 1) {
        if (b.rule === 1) {
          const dt = Math.min(BODY_MAX, Math.max(0, end - start));
          const mult = onBed ? 5 : 4;
          const recovery = Math.round(dt * mult * sleepFactor);
          second.body.fatigue = Math.max(0, first.body.fatigue - recovery);
        } else {
          const dt = end - start;
          const baseSub = dt * (-bodyRules[2].sleepSubRate);
          const bedSub = onBed ? Math.floor(baseSub / 4) : 0;
          const scaledSub = Math.round((baseSub + bedSub) * sleepFactor);
          const total = Math.max(0, first.body.fatigue * BODY_SCALE + first.sub.fatigueSub - scaledSub);
          second.body.fatigue = Math.floor(total / BODY_SCALE);
          second.sub.fatigueSub = total % BODY_SCALE;
        }
      } else if (onBed) {
        if (b.rule === 1) {
          const dt = Math.min(BODY_MAX, Math.max(0, end - start));
          second.body.fatigue = Math.max(0, second.body.fatigue - dt);
        } else {
          const dt = end - start;
          const extraSub = Math.floor((dt * (-bodyRules[2].sleepSubRate)) / 4);
          const total = Math.max(0, second.body.fatigue * BODY_SCALE + second.sub.fatigueSub - extraSub);
          second.body.fatigue = Math.floor(total / BODY_SCALE);
          second.sub.fatigueSub = total % BODY_SCALE;
        }
      }
    }
    const nextAt = action === 'focus' ? Math.max(end, b.at) : end;
    if (run(`UPDATE mat_bodies SET at=?,hunger=?,thirst=?,fatigue=?,revision=revision+1
      WHERE personaId=? AND revision=? AND rule=?`, nextAt, second.body.hunger, second.body.thirst, second.body.fatigue, id, b.revision, b.rule).changes !== 1) {
      throw Error('BODY_FENCE');
    }
    if (b.rule === 2) {
      if (run(`UPDATE mat_body_rule_state SET hungerSub=?,thirstSub=?,fatigueSub=?
        WHERE personaId=? AND rule=2`, second.sub.hungerSub, second.sub.thirstSub, second.sub.fatigueSub, id).changes !== 1) {
        throw Error('BODY_RULE_FENCE');
      }
    }
    return { beforeBodyRevision: b.revision, afterBodyRevision: b.revision + 1, from: start, until: end };
  }
  function canDrinkAt(c, at) {
    if (!c || typeof c !== 'object' || (c.subjectKind !== undefined && c.subjectKind !== 'persona') ||
        (c.subjectId !== undefined && c.subjectId !== c.personaId) || !authorized(c)) return false;
    const p = actor(c.personaId), b = body(c.personaId);
    if (!p || !validBodyRule(b?.rule) || !Number.isSafeInteger(at) || at < b.at) return false;
    const last = latest(c.personaId);
    const a = last && valid(last) ? last : null;
    return a?.status !== 'active' || (c.perceptionV8 === true && a.action === 'focus' && !pendingEnd(a, at));
  }
  function canDrink(c) {
    return canDrinkAt(c, time());
  }
  function drinkPortion(c, at) {
    writing();
    if (!Number.isSafeInteger(at) || at < 0 || at !== time() || !canDrinkAt(c, at)) throw Error('NOT_AVAILABLE');
    const effect = changeBody(c.personaId, at, at, 'drink');
    return { body: bodySignals(c.personaId, body(c.personaId)), effect };
  }

  function consumeWaterPortion(c, itemId, at) {
    writing();
    if (!authorized(c) || !Number.isSafeInteger(at) || at < 0 || at !== time()) throw Error('NOT_AVAILABLE');
    const item = local(actor(c.personaId), itemId);
    if (!item || item.kind !== 'water' || item.portions <= 0) throw Error('NOT_AVAILABLE');
    const { revision, portions } = item;
    if (!Number.isSafeInteger(revision + 1) ||
        !run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', itemId, revision).changes ||
        !run('UPDATE entity_consumables SET portions=portions-1 WHERE entityId=? AND portions=? AND portions>0', itemId, portions).changes) {
      throw Error('RESOURCE_FENCE');
    }
    if (portions === 1 && !run(`UPDATE world_entities SET placeId=NULL,holderId=NULL,parentId=NULL
        WHERE id=? AND revision=? AND fixed=0 AND EXISTS(SELECT 1 FROM entity_consumables WHERE entityId=? AND portions=0)`,
      itemId, revision + 1, itemId).changes) throw Error('DEPLETION_FENCE');
    if (portions===1) reconcileFocus(actor(c.personaId).place,at);
    return { itemId, from: itemId, amount: 1, unit: 'portion', place: item.place, holder: item.holder };
  }

  function consume(c, call, receiptId, at) {
    const item = local(actor(c.personaId), call.args.itemId);
    const { itemId, revision, portions } = item;
    if (!Number.isSafeInteger(revision + 1) ||
        !run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', itemId, revision).changes ||
        !run('UPDATE entity_consumables SET portions=portions-1 WHERE entityId=? AND portions=? AND portions>0', itemId, portions).changes) {
      throw Error('RESOURCE_FENCE');
    }
    if (portions === 1 && !run(`UPDATE world_entities SET placeId=NULL,holderId=NULL,parentId=NULL
        WHERE id=? AND revision=? AND fixed=0 AND EXISTS(SELECT 1 FROM entity_consumables WHERE entityId=? AND portions=0)`,
      itemId, revision + 1, itemId).changes) throw Error('DEPLETION_FENCE');
    if (portions===1) reconcileFocus(actor(c.personaId).place,at);
    const effect = changeBody(c.personaId, at, at, call.name, { recoveryOverride: item.recovery });

    const hasSensory = item.flavor != null || item.sensation != null || item.quality != null;
    const extraVisible = {};
    if (hasSensory) {
      let parsedFlavor;
      if (typeof item.flavor === 'string') {
        try { parsedFlavor = JSON.parse(item.flavor); } catch { parsedFlavor = [item.flavor]; }
      }
      if (Array.isArray(parsedFlavor) && parsedFlavor.length) extraVisible.flavor = parsedFlavor;
      if (item.sensation) extraVisible.sensation = item.sensation;
      if (item.quality) extraVisible.quality = item.quality;

      const recent = db.prepare(`SELECT json_extract(fact, '$.visible.item') AS itemName,
          json_extract(fact, '$.effect.defId') AS defId
        FROM mat_effects
        WHERE json_extract(fact, '$.personaId')=? AND json_extract(fact, '$.type')='item.consumed'
        ORDER BY rowid DESC LIMIT 3`).all(c.personaId);
      if (recent.length >= 2 && recent.slice(0, 2).every(r => (item.defId && r.defId === item.defId) || r.itemName === item.name)) {
        extraVisible.monotonous = true;
        extraVisible.tasteNote = '连续几顿都是相似的味道，嘴里略有些发腻';
      } else if (recent.length >= 1 && recent[0].itemName !== item.name && (!item.defId || recent[0].defId !== item.defId)) {
        extraVisible.tasteNote = '换了不同风味的吃食，口感新鲜了许多';
      }

      if (item.temperatureDelta > 0) {
        const pActor = get('SELECT id,place,revision FROM world_actors WHERE id=?', c.personaId);
        const envInfo = isEnvironmentEnabled(db) && pActor ? evaluatePlaceEnvironment(db, pActor.place, at) : null;
        const tState = temperatureState(c.personaId, at);
        const pTemp = tState?.environment?.temperature ?? (pActor ? placeTemperature(pActor.place)?.temperature : null);
        const isColdOrRain = (tState?.value ?? 0) < 0 || pTemp === 'cold' || envInfo?.weather === 'rain';
        if (isColdOrRain) {
          if (tState?.environment && tState.d?.status === 'ready') {
            if (at > tState.d.at) {
              if (run(`INSERT INTO mat_body_place_history(personaId,actorRevision,place,fromAt,untilAt,temperature,rule,ordinal)
                VALUES(?,?,?,?,?,?,?,?)`, c.personaId, tState.p.revision, tState.p.place, tState.d.at, at,
                tState.environment.temperature, tState.environment.rule, tState.r.expectedHistory + 1).changes !== 1) {
                throw Error('BODY_HISTORY_FENCE');
              }
              if (run(`UPDATE mat_body_dimension_registry SET expectedHistory=expectedHistory+1 WHERE personaId=? AND expectedHistory=?`,
                c.personaId, tState.r.expectedHistory).changes !== 1) {
                throw Error('BODY_HISTORY_FENCE');
              }
            }
            const nextTemp = tState.value < 600
              ? Math.min(600, Math.min(temperatureRange.max, Math.max(temperatureRange.min, tState.value + item.temperatureDelta)))
              : tState.value;
            if (run(`UPDATE mat_body_dimensions SET revision=revision+1,at=?,value=?,place=?,actorRevision=?,pending=0,status='ready'
              WHERE personaId=? AND revision=? AND rule=? AND status='ready'`,
              at, nextTemp, tState.p.place, tState.p.revision, c.personaId, tState.d.revision, temperatureRule).changes !== 1) {
              throw Error('BODY_DIMENSION_FENCE');
            }
          }
          extraVisible.warmth = 'warming';
        }
      }
    }

    const visible = { status: 'committed', action: call.name, item: item.name, portions: portions - 1, body: bodySignals(c.personaId, body(c.personaId)), ...extraVisible };
    return emit(c, receiptId, 'item.consumed', at, visible,
      { beforeRevision: revision, afterRevision: revision + 1 }, { ...effect, itemId, ...(item.defId && { defId: item.defId }), amount: 1, unit: 'portion',
        place: item.place, holder: item.holder });
  }

  function save(a, c, receiptId, type, at, effect, extra = {}) {
    const beforeRevision = a.revision++;
    if (a.status !== 'active') a.due = null;
    if (!Number.isSafeInteger(a.revision) || !run(`UPDATE mat_activities SET status=?,stage=?,reasonCode=?,revision=?,
        generation=?,progress=?,place=?,actorRevision=?,lightRevision=?,itemRevision=?,since=?,due=?,attempts=0,lease=NULL,untilMs=0
        WHERE activityId=? AND revision=?`, a.status, a.stage, a.reasonCode, a.revision, a.generation, a.progress,
      a.place, a.actorRevision, a.lightRevision, a.itemRevision, a.since, a.due, a.activityId, beforeRevision).changes) {
      throw Error('ACTIVITY_FENCE');
    }
    const visible = { ...view(a), ...extra };
    if (type==='activity.ended' && a.action==='read') {
      const choice=get(`SELECT m.choiceJSON,g.turnId FROM mat_choices m JOIN mat_grants g USING(activityId,sourceReceipt)
        WHERE m.activityId=? AND g.generation=1`,a.activityId);
      const origin=choice && scopeOf?.(choice.turnId), here=choice && scopeOf?.(c.turnId);
      const sameScope=origin && here && origin.sessionId===here.sessionId && origin.bindingVersion===here.bindingVersion;
      const ownerLife=origin && !origin.sessionId && here?.sessionId && c.privateLifeRecall===true;
      if (choice && (!scopeOf || sameScope || ownerLife)) {
        visible.choice=JSON.parse(choice.choiceJSON);
        const forced=get(`SELECT 1 FROM mat_effects WHERE activityId=? AND json_extract(fact,'$.visible.reasonCode')
          IN ('NOISE','TOO_DARK','NOT_AVAILABLE','LEFT_PLACE') LIMIT 1`,a.activityId);
        if (forced) visible.choice.constraints.push('interrupted');
      }
    }
    if (effect?.afterBodyRevision) visible.body = bodySignals(a.personaId, body(a.personaId));
    return emit(c, receiptId, type, at, visible, { beforeRevision, afterRevision: a.revision,
      activityId: a.activityId, generation: a.generation, stage: a.stage }, effect);
  }
  function begin(c, call, receiptId, at) {
    const p = actor(c.personaId), resume = call.name === 'controlActivity';
    const b = body(c.personaId);
    let a = resume && latest(c.personaId);
    const action = resume ? a.action : call.name;
    const item = action === 'read' ? local(p, resume ? a.itemId : call.args.itemId) : null;
    if (!resume) {
      const old = latest(p.id);
      if (open(old) && !valid(old)) attention(old);
      const book = reading(p.id);
      if (book && !valid(book)) attention(book);
      const id = uid();
      run(`INSERT INTO mat_activities(activityId,personaId,action,itemId,contentRevision,rule,permissionVersion,
        runtimeGeneration,status,stage,revision,generation,progress,total,place,actorRevision,lightRevision,since)
        VALUES(?,?,?,?,?,?,?,?,'active','accepted',0,0,?,?,?,?,?,?)`, id, p.id, action, item?.itemId ?? null,
      item?.contentRevision ?? null, b.rule, c.permissionVersion, c.runtimeGeneration, item?.progress ?? 0,
      item?.total ?? call.args.duration, p.place, p.revision, p.lightRevision, at);
      a = latest(p.id);
      if (action === 'focus') {
        const t = call.args.target;
        run(`INSERT INTO mat_focus_targets(activityId,targetKind,targetId,targetLabel,targetRevision,viaObjectId,viaObjectRevision)
          VALUES(?,?,?,?,?,?,?)`, id, t.kind, t.id, t.name, t.revision ?? null, t.viaObjectId ?? null, t.viaObjectRevision ?? null);
        if (t.kind === 'facility' && OCCUPIABLE_TEMPLATES.has(facilityById(db, t.id)?.template)) {
          acquireFacilityOccupancy(db, { facilityId: t.id, personaId: p.id, receiptId, activityId: id, since: at });
        } else {
          bindFacilityActivity(db, { personaId: p.id, activityId: id });
        }
      } else if (action === 'rest') {
        bindFacilityActivity(db, { personaId: p.id, activityId: id });
      } else if (action === 'sleep') {
        const bed = get(`SELECT o.entityId FROM entity_occupancy o JOIN world_entities e ON e.id=o.entityId
          JOIN entity_fixtures ef ON ef.entityId=e.id WHERE o.personaId=? AND e.placeId=? AND ef.template='bed'`, p.id, p.place);
        if (bed) bindFacilityActivity(db, { personaId: p.id, activityId: id });
        else releaseFacilityOccupancy(db, { personaId: p.id });
      }
      if (call.choice && !run('INSERT INTO mat_choices VALUES(?,?,?)',id,receiptId,JSON.stringify(call.choice)).changes) throw Error('CHOICE_FENCE');
    } else if (action === 'focus') {
      const ft = focusTarget(a.activityId);
      if (ft?.targetKind === 'facility' && OCCUPIABLE_TEMPLATES.has(facilityById(db, ft.targetId)?.template)) {
        acquireFacilityOccupancy(db, { facilityId: ft.targetId, personaId: p.id, receiptId, activityId: a.activityId, since: at });
      } else {
        bindFacilityActivity(db, { personaId: p.id, activityId: a.activityId });
      }
    } else if (action === 'rest') {
      bindFacilityActivity(db, { personaId: p.id, activityId: a.activityId });
    } else if (action === 'sleep') {
      const bed = get(`SELECT o.entityId FROM entity_occupancy o JOIN world_entities e ON e.id=o.entityId
        JOIN entity_fixtures ef ON ef.entityId=e.id WHERE o.personaId=? AND e.placeId=? AND ef.template='bed'`, p.id, p.place);
      if (bed) bindFacilityActivity(db, { personaId: p.id, activityId: a.activityId });
      else releaseFacilityOccupancy(db, { personaId: p.id });
    }
    Object.assign(a, { generation: a.generation + 1, status: 'active', reasonCode: null, place: p.place,
      actorRevision: p.revision, lightRevision: p.lightRevision, itemRevision: item?.revision ?? null, since: at,
      stage: action === 'sleep' ? 'preparing' : action === 'rest' ? 'resting' : action === 'focus' ? 'focusing' : 'reading',
      due: at + (action === 'sleep' ? PREPARE : action === 'read' ? PAGE : a.total - a.progress) });
    run('INSERT INTO mat_grants VALUES(?,?,?,?,?,?)', a.activityId, a.generation, receiptId, c.turnId, c.rootEventId, a.progress);
    const extra = {};
    if (action === 'sleep' && isEnvironmentEnabled(db)) {
      const env = evaluatePlaceEnvironment(db, p.place, at);
      if (env.lit) {
        extra.sleepNotice = env.anyLampLit
          ? '屋里还亮着灯，亮光会影响睡眠恢复（可先关灯再睡）。'
          : env.lightLevel === 'bright'
            ? '现在光线较亮，睡眠恢复会受影响。'
            : '窗外还有些微光，睡眠恢复会略受影响。';
      }
    }
    return save(a, c, receiptId, resume ? 'activity.progressed' : 'activity.started', at, undefined, extra);
  }
  function stop(a, c, receiptId, at, reason, cancel = false) {
    let effect;
    const hadBed = a.action === 'sleep' && !!activeBedFor(a.activityId);
    if ((a.stage === 'asleep' || a.stage === 'resting' || a.stage === 'focusing') && a.status === 'active' && at > a.since && reason !== 'NOT_AVAILABLE') {
      const end = Math.min(at, a.since + (a.total - a.progress));
      if (end > a.since) effect = recover(a, end);
    }
    const released = releaseFacilityOccupancy(db, { activityId: a.activityId });
    if (released > 0) effect = { ...(effect ?? {}), seatReleased: true };
    a.status = cancel ? 'cancelled' : 'paused';
    a.stage = a.action === 'sleep' ? 'awake' : a.status;
    a.reasonCode = reason;
    a.since = at;
    const extra = {
      ...(hadBed && { onBed: true }),
      ...(a.action === 'sleep' && effect?.afterBodyRevision && isEnvironmentEnabled(db) && sleepResultNotes(a.place, effect.from, effect.until)),
    };
    return save(a, c, receiptId, cancel ? 'activity.ended' : 'activity.paused', at, effect, extra);
  }
  function sleepResultNotes(placeId, from, until) {
    const light = sleepLightFactor(db, placeId, from, until);
    const disturbed = light.factor < 1;
    return {
      sleepQuality: disturbed ? 'disturbed_by_light' : 'restful',
      lightEffect: disturbed
        ? (light.factor <= 0.55 ? '光线较亮，睡眠恢复效率减半。' : '部分时段受光线影响，睡眠恢复略有折扣。')
        : '黑暗安静，睡眠恢复充分。',
    };
  }
  function recover(a, end) {
    const amount = end - a.since;
    if (amount <= 0 || amount > a.total - a.progress) throw Error('INVALID_INTERVAL');
    const onBed = a.action === 'sleep' && !!activeBedFor(a.activityId);
    a.progress += amount;
    return { ...changeBody(a.personaId, a.since, end, a.action, { onBed, place: a.place }), amount, unit: 'second', ...(onBed && { onBed: true }) };
  }
  function intactResult(a) {
    const p = actor(a.personaId);
    if (a.action === 'focus') return checkFocusTarget(a, focusTarget(a.activityId), p);
    if (!p || p.place !== a.place || p.revision !== a.actorRevision) return { ok: false, reason: 'NOT_AVAILABLE' };
    if (a.action !== 'read') return { ok: true };
    const item = local(p, a.itemId);
    const ok = !!p.lit && p.lightRevision === a.lightRevision && item?.revision === a.itemRevision &&
      item.contentRevision === a.contentRevision && item.progress === a.progress && item.total === a.total;
    return { ok, reason: 'NOT_AVAILABLE' };
  }
  function attention(a) {
    releaseFacilityOccupancy(db, { activityId: a.activityId });
    run(`UPDATE mat_activities SET status='NEEDS_ATTENTION',reasonCode='NEEDS_ATTENTION',
      stage='NEEDS_ATTENTION',due=NULL,lease=NULL,revision=revision+1 WHERE activityId=? AND revision=?`, a.activityId, a.revision);
    a.status = 'NEEDS_ATTENTION';
  }
  function step(a, g, cut) {
    const end = a.due;
    let effect, extra;
    if (a.action === 'read') {
      const n = a.progress + 1, content = page(a, n);
      if (!content || end - a.since !== PAGE || n > a.total || n - g.startProgress > STAGES) return attention(a);
      if (!run(`INSERT INTO mat_cursors VALUES(?,?,?,?) ON CONFLICT(personaId,itemId) DO UPDATE SET progress=excluded.progress
        WHERE contentRevision=excluded.contentRevision AND progress=excluded.progress-1`,
      a.personaId, a.itemId, a.contentRevision, n).changes) throw Error('CURSOR_FENCE');
      a.progress = n;
      effect = { itemId: a.itemId, contentRevision: a.contentRevision, page: n, from: a.since, until: end };
      extra = { text: content };
      if (n < a.total && n - g.startProgress === STAGES) {
        a.status = a.stage = 'paused';
        a.reasonCode = cut?.reason ?? 'GRANT_LIMIT';
      } else if (n < a.total) a.due = end + PAGE;
    } else if (a.stage === 'preparing') {
      if (end - a.since !== PREPARE) return attention(a);
      effect = { kind: 'sleep.onset', from: a.since, until: end };
      a.stage = 'asleep';
      a.due = end + (a.total - a.progress);
    } else {
      if (end - a.since !== a.total - a.progress) return attention(a);
      effect = recover(a, end);
    }
    a.since = end;
    if (a.progress === a.total) {
      a.status = 'completed';
      a.stage = a.action === 'sleep' ? 'awake' : 'completed';
      if (effect?.onBed) extra = { ...(extra ?? {}), onBed: true };
      const released = releaseFacilityOccupancy(db, { activityId: a.activityId });
      if (released > 0) effect = { ...(effect ?? {}), seatReleased: true };
    }
    if (a.action === 'sleep' && effect?.afterBodyRevision && isEnvironmentEnabled(db)) {
      extra = { ...(extra ?? {}), ...sleepResultNotes(a.place, effect.from, effect.until) };
    }
    const source = { ...g, personaId: a.personaId, environmentEventId: cut?.environmentEventId };
    return save(a, source, uid(), a.status === 'completed' ? 'activity.ended'
      : a.status === 'paused' ? 'activity.paused' : 'activity.progressed', end, effect, extra);
  }

  function settle(a, at, interruption) {
    const g = grant(a);
    const b = body(a.personaId);
    if (!g || !valid(a) || !validBodyRule(b?.rule) || a.rule !== b.rule ||
        at < a.since || (interruption && a.attempts >= MAX_ATTEMPTS)) return attention(a);
    const source = { ...g, personaId: a.personaId, environmentEventId: interruption?.environmentEventId };
    if (a.status === 'active') {
      const checkRes = intactResult(a);
      if (!checkRes.ok) {
        const reason = a.action === 'focus' ? (interruption?.reason ?? checkRes.reason) : 'NOT_AVAILABLE';
        return stop(a, interruption?.c ?? source, interruption?.receiptId ?? uid(), at,
          reason, interruption?.cancel ?? (a.action === 'focus'));
      }
      for (let i = 0; i < STAGES && a.status === 'active' && a.due <= at; i++) {
        step(a, g, a.due === at ? interruption : null);
      }
    }
    if (interruption && open(a)) {
      if (a.status === 'paused' && !interruption.c && !interruption.force) return;
      return stop(a, interruption.c ?? source, interruption.receiptId ?? uid(), at, interruption.reason, interruption.cancel);
    }
  }

  // I11 closes a pre-existing grant under the coordinator's transaction.
  // The person may no longer be RESIDENT. Verify the original local grant,
  // body rule and activity generation; never resume or issue a new grant.
  function depart(ctx) {
    writing();
    const { personaId, sourceTick: at } = ctx;
    const p = actor(personaId);
    if (!p || ctx.fromWorld !== worldInstanceId || ctx.toWorld === worldInstanceId || !text(ctx.transferId) ||
        !Number.isSafeInteger(at) || at < 0 || at > time() || at < body(personaId)?.at) throw Error('BODY_FENCE');
    // mat_open permits only one live grant. Paused activities have already
    // produced their last effect. Retire their controls in bulk rather than
    // emitting one fresh event per historical yielded focus/rest on recovery.
    const active = get("SELECT * FROM mat_activities WHERE personaId=? AND status='active'", personaId);
    if (active) settle(active, at, { reason: 'LEFT_PLACE', cancel: true, force: true });
    run(`UPDATE mat_activities SET status='cancelled',stage=CASE WHEN action='sleep' THEN 'awake' ELSE 'cancelled' END,
      reasonCode='LEFT_PLACE',revision=revision+1,due=NULL,lease=NULL,untilMs=0
      WHERE personaId=? AND status='paused'`, personaId);
    // A focus on the departing actor must not survive a quick round trip.
    const observers = db.prepare(`SELECT m.* FROM mat_activities m JOIN mat_focus_targets t USING(activityId)
      WHERE m.action='focus' AND m.status='active' AND t.targetKind='actor' AND t.targetId=?
        AND ${residentSQL(db, 'm.personaId')} LIMIT ?`).all(personaId, BATCH);
    for (const a of observers) settle(a, Math.max(at, a.since), { reason: 'TARGET_REMOVED', cancel: true });
    releaseFacilityOccupancy(db, { personaId });
    depositInventory(db, ctx);
    if (!closeTemperature(p, at, false)) throw Error('BODY_DIMENSION_FENCE');
    if (body(personaId).at < at) changeBody(personaId, at, at);
    const b = body(personaId), d = dimension(personaId);
    const sub = b.rule === 2 ? ruleState(personaId) : null;
    if (!validBodyRule(b.rule) || (b.rule === 2 && sub?.rule !== 2)) throw Error('BODY_RULE_FENCE');
    return { schemaVersion: 1, hunger: b.hunger, thirst: b.thirst, fatigue: b.fatigue,
      hungerSub: sub?.hungerSub ?? 0, thirstSub: sub?.thirstSub ?? 0, fatigueSub: sub?.fatigueSub ?? 0,
      thermalLoad: d?.status === 'ready' ? d.value : temperatureRange.initial };
  }
  function arrive(ctx, data) {
    writing();
    const { personaId, tick: at } = ctx;
    const b = body(personaId);
    if (ctx.toWorld !== worldInstanceId || ctx.fromWorld === worldInstanceId || !text(ctx.transferId) || at !== time() ||
        actor(personaId)?.place !== ctx.placeId || !validBodyRule(b?.rule) || data?.schemaVersion !== 1 ||
        !['hunger','thirst','fatigue'].every(k => Number.isSafeInteger(data[k]) && data[k] >= 0 && data[k] <= BODY_MAX &&
          Number.isSafeInteger(data[k+'Sub']) && data[k+'Sub'] >= 0 && data[k+'Sub'] < BODY_SCALE &&
          (data[k] < BODY_MAX || data[k+'Sub'] === 0)) || !Number.isSafeInteger(data.thermalLoad) ||
        data.thermalLoad < temperatureRange.min || data.thermalLoad > temperatureRange.max) throw Error('BODY_FENCE');
    // The target rule determines future rates. Legacy rule 1 stores integral
    // units only; v2 targets preserve the fractional accumulator as well.
    if (!run(`UPDATE mat_bodies SET hunger=?,thirst=?,fatigue=?,revision=revision+1 WHERE personaId=? AND revision=?`,
      data.hunger, data.thirst, data.fatigue, personaId, b.revision).changes) throw Error('BODY_FENCE');
    if (b.rule === 2 && !run(`UPDATE mat_body_rule_state SET hungerSub=?,thirstSub=?,fatigueSub=?
      WHERE personaId=? AND rule=2`, data.hungerSub, data.thirstSub, data.fatigueSub, personaId).changes) {
      throw Error('BODY_RULE_FENCE');
    }
    anchorArrival(db, personaId, at, data.thermalLoad);
  }

  function reconcileFocus(place, at = time()) {
    writing();
    const rows = db.prepare(`SELECT * FROM mat_activities WHERE place=? AND action='focus' AND status='active' AND ${residentSQL(db, 'personaId')}
      ORDER BY rowid LIMIT ?`).all(place, BATCH);
    for (const a of rows) {
      const res = checkFocusTarget(a, focusTarget(a.activityId), actor(a.personaId));
      if (!res.ok) settle(a, Math.max(a.since, at), { reason: res.reason, cancel: true });
    }
  }

  function apply(c, call, receiptId) {
    writing();
    if (!text(receiptId) || !check(c, call)) throw Error('NOT_AVAILABLE');
    const at = time();
    if (call.name === 'eat' || call.name === 'drink') return consume(c, call, receiptId, at);
    const control = call.name === 'controlActivity';
    const operation = control && call.args.operation;
    let result;
    let yielded = null;
    let yieldedPrevious = null;
    if (control && operation !== 'resume') {
      result = settle(latest(c.personaId), at, { c, receiptId, reason: 'REQUESTED', cancel: operation === 'cancel' });
      if (!result) return { visible: { status: 'rejected', reasonCode: 'NOT_AVAILABLE' }, eventIds: [], evidenceIds: [] };
    } else {
      if (!control && c.perceptionV8 === true && ['read', 'sleep', 'rest', 'focus'].includes(call.name)) {
        const prev = latest(c.personaId);
        if (prev?.status === 'active' && YIELDABLE_ACTIVITIES.has(prev.action)) {
          yieldedPrevious = prev.action;
          yielded = stop(prev, c, uid(), at, 'YIELDED', false);
        }
      }
      result = begin(c, call, receiptId, at);
      if (yielded) {
        result.eventIds = [...(yielded.eventIds ?? []), ...(result.eventIds ?? [])];
        result.evidenceIds = [...(yielded.evidenceIds ?? []), ...(result.evidenceIds ?? [])];
      }
    }
    const a = get('SELECT * FROM mat_activities WHERE activityId=?',result.activityId);
    const activity = { ...result.visible };
    if (open(a)) activity.activityRef = reference(c, a);
    result.visible = { status: control ? 'committed' : 'accepted', action: call.name, activity,
      ...(yieldedPrevious && { yieldedPrevious }),
      ...(control && { operation }), ...(activity.activityRef && { activityRef: activity.activityRef }) };
    return result;
  }

  function advance(at = time(), environmentPending = () => false) {
    const ready = () => time() === at && !environmentPending();
    if (isEnvironmentEnabled(db)) {
      write(() => {
        if (ready()) syncLights(at);
      });
    }
    // First settle any active focus activities whose target/occlusion/authority broke before `due`.
    const brokenFocus = db.prepare(`SELECT * FROM mat_activities WHERE action='focus' AND status='active' AND due>? AND ${residentSQL(db, 'personaId')}
      ORDER BY rowid LIMIT ?`).all(at, BATCH);
    for (const row of brokenFocus) {
      if (!valid(row) || !checkFocusTarget(row, focusTarget(row.activityId), actor(row.personaId)).ok) {
        const token = write(() => {
          if (!ready()) return;
          const a = get("SELECT * FROM mat_activities WHERE activityId=? AND status='active' AND revision=? AND generation=?",
            row.activityId, row.revision, row.generation);
          const host = now();
          if (!a || !isResident(db, a.personaId) || a.untilMs > host) return;
          if (a.attempts >= MAX_ATTEMPTS || !valid(a)) return attention(a);
          const lease = uid();
          run('UPDATE mat_activities SET lease=?,untilMs=?,attempts=attempts+1 WHERE activityId=?', lease, host + LEASE_MS, a.activityId);
          return lease;
        });
        if (!token) continue;
        write(() => {
          const a = get("SELECT * FROM mat_activities WHERE activityId=? AND status='active' AND revision=? AND generation=?",
            row.activityId, row.revision, row.generation);
          if (!a || !isResident(db, a.personaId) || a.lease !== token || now() >= a.untilMs) return;
          if (!ready()) {
            run(`UPDATE mat_activities SET lease=NULL,untilMs=0,attempts=attempts-1
              WHERE activityId=? AND revision=? AND generation=? AND lease=?`, a.activityId, a.revision, a.generation, token);
            return;
          }
          settle(a, at);
        });
      }
    }

    const due = db.prepare(`SELECT activityId,revision,generation,permissionVersion,runtimeGeneration
      FROM mat_activities WHERE status='active' AND due<=? AND ${residentSQL(db, 'personaId')}
      ORDER BY due,activityId LIMIT ?`).all(at, BATCH);
    let count = 0;
    for (const key of due) {
      const current = () => get(`SELECT * FROM mat_activities WHERE activityId=? AND status='active'
        AND revision=? AND generation=? AND permissionVersion=? AND runtimeGeneration=? AND due<=?`,
        key.activityId, key.revision, key.generation, key.permissionVersion, key.runtimeGeneration, at);
      const token = write(() => {
        if (!ready()) return;
        const a = current(), host = now();
        if (!a || !isResident(db, a.personaId) || a.untilMs > host) return;
        if (a.attempts >= MAX_ATTEMPTS || !valid(a)) return attention(a);
        const lease = uid();
        run('UPDATE mat_activities SET lease=?,untilMs=?,attempts=attempts+1 WHERE activityId=?', lease, host + LEASE_MS, a.activityId);
        return lease;
      });
      if (!token) continue;
      count += write(() => {
        const a = current();
        if (!a || !isResident(db, a.personaId) || a.lease !== token || now() >= a.untilMs) return 0;
        if (!ready()) {
          run(`UPDATE mat_activities SET lease=NULL,untilMs=0,attempts=attempts-1
            WHERE activityId=? AND revision=? AND generation=? AND lease=?`, a.activityId, a.revision, a.generation, token);
          return 0;
        }
        settle(a, at);
        if (now() >= a.untilMs) throw Error('EXPIRED_STAGE_LEASE');
        return +(a.status !== 'NEEDS_ATTENTION');
      });
    }
    return count;
  }

  function environment(place, change, sourceId, atTick) {
    return write(() => {
      const currentTick = time();
      if (!text(place) || (sourceId !== undefined && !text(sourceId)) ||
          (atTick !== undefined && (!Number.isSafeInteger(atTick) || atTick < 0 || atTick > currentTick))) {
        throw TypeError('invalid environment');
      }
      const old = sourceId && get('SELECT * FROM mat_environment WHERE sourceId=?', sourceId);
      if (old) {
        if (old.place !== place || old.change !== change) throw Error('CONFLICT');
        return false;
      }
      const l = get('SELECT * FROM mat_lights WHERE place=?', place);
      if (!l) throw Error('NOT_AVAILABLE');
      const at = atTick ?? currentTick, deadline = now() + LEASE_MS, environmentEventId = uid();
      const noise = change === 'noise';
      const covered = !noise && get('SELECT requestedLit FROM mat_blackouts WHERE place=?', place);
      const requested = change === 'on';
      const lit = requested && !covered;
      const changed = noise || !!l.lit !== lit;
      const switchChanged = covered && !!covered.requestedLit !== requested;
      if (switchChanged) run('UPDATE mat_blackouts SET requestedLit=? WHERE place=?', +requested, place);
      if (!changed && !switchChanged && !sourceId) return false;
      if (changed && !lit) {
        const rows = noise
          ? db.prepare(`SELECT * FROM mat_activities WHERE place=? AND action='sleep' AND status='active' AND ${residentSQL(db, 'personaId')}
              ORDER BY rowid LIMIT ?`).all(place, BATCH + 1)
          : db.prepare(`SELECT * FROM mat_activities WHERE place=? AND action IN ('read','focus') AND status='active' AND ${residentSQL(db, 'personaId')}
              ORDER BY rowid LIMIT ?`).all(place, BATCH + 1);
        if (rows.length > BATCH) throw Error('ENVIRONMENT_LIMIT');
        for (const a of rows) settle(a, Math.max(a.since, at), {
          reason: noise ? 'NOISE' : 'TOO_DARK',
          environmentEventId,
          ...(a.action === 'focus' && { cancel: true }),
        });
      }
      if (!noise && changed) run('UPDATE mat_lights SET lit=?,revision=revision+1 WHERE place=?', +lit, place);
      run('INSERT INTO mat_environment VALUES(?,?,?,?,?,?)', sourceId ?? uid(), environmentEventId, place, change, at,
        !noise && changed ? l.revision + 1 : l.revision);
      if (now() >= deadline) throw Error('EXPIRED_STAGE_LEASE');
      return changed || !!switchChanged;
    });
  }
  function blackout(place, effectId, active, at) {
    writing();
    const sourceId = `env:apply:${effectId}`;
    if (active) {
      const prior = get('SELECT lit FROM mat_lights WHERE place=?', place);
      if (!prior) throw Error('NOT_AVAILABLE');
      environment(place, 'off', sourceId, at);
      run('INSERT INTO mat_blackouts VALUES(?,?,?)', place, effectId, prior.lit);
      return;
    }
    const saved = get('SELECT * FROM mat_blackouts WHERE place=?', place);
    if (saved && saved.effectId !== effectId) throw Error('CONFLICT');
    let restore = saved?.requestedLit;
    if (saved) {
      run('DELETE FROM mat_blackouts WHERE place=? AND effectId=?', place, effectId);
    } else {
      const cut = get(`SELECT rowid,revision FROM mat_environment WHERE place=? AND sourceId=? AND change='off'`, place, sourceId);
      if (!cut) throw Error('NEEDS_ATTENTION');
      const previous = get('SELECT revision FROM mat_environment WHERE place=? AND rowid<? ORDER BY rowid DESC LIMIT 1', place, cut.rowid);
      const later = get("SELECT 1 FROM mat_environment WHERE place=? AND rowid>? AND change!='noise' LIMIT 1", place, cut.rowid);
      if (later) return;
      restore = cut.revision === (previous?.revision ?? 1) + 1;
    }
    if (isEnvironmentEnabled(db)) {
      restore = evaluatePlaceEnvironment(db, place, at).lit;
    }
    environment(place, restore ? 'on' : 'off', `env:expire:${effectId}`, at);
  }
  function syncLights(atTick = time()) {
    return write(() => syncEnvironmentLights(db, atTick, (place, at) => {
      const environmentEventId = uid();
      const rows = db.prepare(`SELECT * FROM mat_activities WHERE place=? AND action IN ('read','focus') AND status='active' AND ${residentSQL(db, 'personaId')}
        ORDER BY rowid LIMIT ?`).all(place, BATCH + 1);
      if (rows.length > BATCH) throw Error('ENVIRONMENT_LIMIT');
      for (const a of rows) settle(a, Math.max(a.since, at), {
        reason: 'TOO_DARK',
        environmentEventId,
        ...(a.action === 'focus' && { cancel: true }),
      });
    }));
  }
  function light(place, lit, sourceId, atTick) {
    if (typeof lit !== 'boolean') throw TypeError('invalid light');
    return environment(place, lit ? 'on' : 'off', sourceId, atTick);
  }
  const backlogged = () => !!get(`SELECT 1 FROM mat_activities WHERE status='active' AND due<=? AND ${residentSQL(db, 'personaId')} LIMIT 1`,time());
  const contentVersion = id => get('SELECT contentRevision FROM entity_readables WHERE entityId=?',id)?.contentRevision ?? null;
  function sleeping(c) {
    if (!isResident(db, c.personaId)) return false;
    const a=latest(c.personaId);
    return a?.status==='active' && a.action==='sleep';
  }
  function wakeBySpeech(personaId, c, receiptId, at = time()) {
    writing();
    if (!text(personaId) || !isResident(db, personaId) || !Number.isSafeInteger(at) || at < 0) return false;
    const a = get(`SELECT * FROM mat_activities WHERE personaId=? AND action='sleep'
      AND status='active' ORDER BY rowid DESC LIMIT 1`, personaId);
    if (!a || !['preparing', 'asleep'].includes(a.stage)) return false;
    const g = grant(a);
    const b = body(a.personaId);
    if (!g || !valid(a) || !validBodyRule(b?.rule) || a.rule !== b.rule || at < a.since) return false;
    const source = { ...g, personaId: a.personaId };
    stop(a, source, text(receiptId) ? receiptId : uid(), at, 'WOKEN', false);
    return true;
  }
  function diagnose(c, { name, args }) {
    if (!c?.perceptionV8 || !authorized(c)) return null;
    const p = actor(c.personaId);
    if (!p) return null;
    const last = latest(p.id);
    const a = last && valid(last) ? last : null;
    if (['read', 'rest', 'sleep', 'focus'].includes(name)) {
      if (a?.status === 'active' && !YIELDABLE_ACTIVITIES.has(a.action)) {
        const label = ACTIVITY_LABELS[a.action] ?? a.action;
        return {
          rejected: (name === 'sleep' && a.action === 'read') ? 'ACTIVITY_CONFLICT' : 'NOT_AVAILABLE',
          reasonHint: `当前正在进行「${label}」，请先暂停或结束该活动。`,
        };
      }
      if (name === 'read' && args?.itemId && p.lit) {
        const item = local(p, args.itemId);
        if (item?.kind === 'book' && item.total > 0 && item.progress >= item.total) {
          return {
            rejected: 'NOT_AVAILABLE',
            reasonHint: `本书共 ${item.total} 页已全部读完，无需继续阅读。`,
          };
        }
      }
    }
    return null;
  }
  return { depart, arrive, backlogged, contentVersion, vision, sleeping, wakeBySpeech, seed, snapshot, describe, available, check, diagnose, apply, advance, light, blackout, syncEnvironmentLights: syncLights,
    beforeMove, canDrink, drinkPortion, consumeWaterPortion, reconcileFocus,
    noise: (place, sourceId, atTick) => environment(place, 'noise', sourceId, atTick) };
}
