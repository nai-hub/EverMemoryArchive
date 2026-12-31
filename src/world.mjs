import { publicationOrder } from './material.mjs';
import { isResident, roleExitSQL, residentSurvey } from './residents.mjs';
import {customPack, bindWorldPack, modRevision} from './world-pack-context.mjs';
import {objectRules, ensureEntityTables, OCCUPIABLE_TEMPLATES} from './object-rules.mjs';
import {resolveDefId, salienceTierOf, getDef, visualCategoryOf, CONTAINER_CATEGORY_VALUES, VISUAL_CATEGORY_LABELS} from './item-catalog.mjs';
import {ensureEnvironmentTables, isEnvironmentEnabled, evaluatePlaceEnvironment} from './environment-rules.mjs';
import {createRegionRegistry, isCoastalRegionHint, isHillsideRegionHint} from './world-regions.mjs';
import {toolHandler,toolPolicy,currentPolicy,allowsChoices,lifeCatalogVersion,sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion} from './tool-catalog.mjs';
import {validHandoff,toolDefinition,lifeV5Definition,lifeV6Definition,lifeV7Definition,lifeV8Definition,validArgs,validV2,validV3,validV5,validV6,validV7,validV8,validV10,isChoiceCall} from './life-tools.mjs';
import {digest as canonicalDigest} from './runtime.mjs';
import { createHash, createHmac, randomUUID } from 'node:crypto';

// P03/P05/P09: I03 reads local state; only I05-originated I06/I07 calls
// enter the call ledger. I08 receives the actor's projection, not the scene.
const LIMIT = 64; // per floor, inventory and set of outgoing edges (rules v1)
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const text = value => typeof value === 'string' && value.length <= 256 &&
  value.trim().length > 0 && !value.includes('\0') && value.isWellFormed();
export { LIMIT as worldLimit, text as worldText };
const version = n => Number.isSafeInteger(n) && n >= 0;
const rejected = (reasonCode, reasonHint) => ({ receiptId: null, visible: { status: 'rejected', reasonCode, ...(typeof reasonHint === 'string' && reasonHint ? { reasonHint } : {}) } });

export function ensureSightTables(db) {
  const has = name => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  const hasDirect = () => db.prepare('PRAGMA table_info(world_sights)').all().some(r => r.name === 'direct');
  if (has('world_sights') && has('world_sight_vias') && has('world_place_regions') && has('world_place_sights') && hasDirect()) {
    return;
  }
  ensureEntityTables(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS world_sights (
      id TEXT PRIMARY KEY, name TEXT NOT NULL,
      placeId TEXT NOT NULL REFERENCES world_places,
      focusable INTEGER NOT NULL DEFAULT 1 CHECK(focusable IN (0, 1)),
      direct INTEGER NOT NULL DEFAULT 1 CHECK(direct IN (0, 1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_sight_vias (
      sightId TEXT NOT NULL REFERENCES world_sights,
      placeId TEXT NOT NULL REFERENCES world_places,
      objectId TEXT NOT NULL REFERENCES world_entities(id),
      PRIMARY KEY(sightId, placeId, objectId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_place_regions (
      placeId TEXT PRIMARY KEY REFERENCES world_places,
      regionId TEXT NOT NULL ${customPack(db) ? 'CHECK(length(regionId)>0)' : "CHECK(regionId IN ('coastal','town','hillside'))"},
      source TEXT NOT NULL DEFAULT 'seed'
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_place_sights (
      sightId TEXT NOT NULL REFERENCES world_sights,
      placeId TEXT NOT NULL REFERENCES world_places,
      PRIMARY KEY(sightId, placeId)
    ) STRICT;
  `);
  if (!hasDirect()) {
    db.exec('ALTER TABLE world_sights ADD COLUMN direct INTEGER NOT NULL DEFAULT 1 CHECK(direct IN (0, 1))');
  }
}

export function ensureDefaultPlaceRegions(db) {
  if (!db.isTransaction) throw new Error('world requires a transaction');
  ensureSightTables(db);
  const hasMeta = !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_place_meta'").get();
  const hasBuilds = !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_builds'").get();
  const places = db.prepare(hasMeta
    ? `SELECT p.id, p.name FROM world_places p
       LEFT JOIN world_place_meta m ON m.placeId=p.id
       WHERE m.placeId IS NULL OR (m.isPrivate=0 AND m.isolatedZone IS NULL)
       ORDER BY p.rowid ASC`
    : 'SELECT id, name FROM world_places ORDER BY rowid ASC').all();
  if (!places.length) return;
  const ins = db.prepare('INSERT OR IGNORE INTO world_place_regions(placeId, regionId, source) VALUES(?,?,?)');
  const pack = customPack(db);
  const {defaultRegionForPlace} = createRegionRegistry(pack);
  for (const p of places) {
    const seedRegion = defaultRegionForPlace(p.id);
    if (seedRegion) ins.run(p.id, seedRegion, 'seed');
  }
  if (pack) return;
  const existing = new Map(db.prepare('SELECT placeId, regionId FROM world_place_regions').all().map(r => [r.placeId, r.regionId]));
  const pending = places.filter(p => !existing.has(p.id));
  if (!pending.length) return;
  const buildStmt = hasBuilds
    ? db.prepare("SELECT region FROM town_builds WHERE objectId=? AND kind IN ('place','house','facility') LIMIT 1")
    : null;
  const edgeStmt = db.prepare('SELECT dst FROM world_edges WHERE src=?');
  const remaining = [...pending];
  let progressed = true;
  while (remaining.length && progressed) {
    progressed = false;
    for (let i = 0; i < remaining.length; ) {
      const p = remaining[i];
      const buildRow = buildStmt?.get(p.id);
      const neighborRegions = edgeStmt.all(p.id).map(r => existing.get(r.dst)).filter(Boolean);
      const coastalNeighbor = neighborRegions.includes('coastal');
      const coastalHint = isCoastalRegionHint(buildRow?.region) || isCoastalRegionHint(p.name);
      if (coastalNeighbor && coastalHint) {
        ins.run(p.id, 'coastal', 'migration');
        existing.set(p.id, 'coastal');
        remaining.splice(i, 1);
        progressed = true;
        continue;
      }
      i++;
    }
  }
  for (const p of remaining) {
    const buildRow = buildStmt?.get(p.id);
    const inferred = isHillsideRegionHint(buildRow?.region) || isHillsideRegionHint(p.name) ? 'hillside' : 'town';
    ins.run(p.id, inferred, 'migration');
    existing.set(p.id, inferred);
  }
}

export function ensureCatalogSight(db, sightId, fallbackPlaceId = null) {
  if (!db.isTransaction) throw new Error('world requires a transaction');
  ensureSightTables(db);
  const existing = db.prepare('SELECT id, name, placeId, focusable, direct FROM world_sights WHERE id=?').get(sightId);
  if (existing) return existing;
  const {sightInfo, defaultAnchorPlaceForSight} = createRegionRegistry(customPack(db));
  const def = sightInfo(sightId);
  if (!def) throw Error('INVALID_ARGUMENT');
  const preferred = defaultAnchorPlaceForSight(sightId);
  const placeExists = id => !!id && !!db.prepare('SELECT 1 FROM world_places WHERE id=?').get(id);
  const anchor = placeExists(preferred) ? preferred : (placeExists(fallbackPlaceId) ? fallbackPlaceId : null);
  if (!anchor) throw Error('NOT_AVAILABLE');
  db.prepare('INSERT OR IGNORE INTO world_sights(id, name, placeId, focusable, direct) VALUES(?,?,?,?,0)')
    .run(def.id, def.name, anchor, +def.focusable);
  return db.prepare('SELECT id, name, placeId, focusable, direct FROM world_sights WHERE id=?').get(sightId);
}

export function seedSights(db, sights = [], idempotent = false) {
  if (!db.isTransaction) throw new Error('world requires a transaction');
  ensureSightTables(db);
  if (!Array.isArray(sights)) throw new TypeError('invalid sights');
  for (const sight of sights) {
    if (!sight || typeof sight !== 'object' || !text(sight.id) || !text(sight.name) ||
        !db.prepare('SELECT 1 FROM world_places WHERE id=?').get(sight.placeId)) {
      throw new TypeError('invalid sight');
    }
    const focusable = sight.focusable ?? true;
    if (typeof focusable !== 'boolean') throw new TypeError('invalid sight focusable');
    if (idempotent) {
      db.prepare('INSERT OR IGNORE INTO world_sights(id, name, placeId, focusable, direct) VALUES(?,?,?,?,1)')
        .run(sight.id, sight.name, sight.placeId, +focusable);
      if (!db.prepare('SELECT 1 FROM world_sights WHERE id=? AND name=? AND placeId=? AND focusable=?')
        .get(sight.id, sight.name, sight.placeId, +focusable)) throw Error('SIGHT_CONFLICT');
    } else {
      db.prepare('INSERT INTO world_sights(id, name, placeId, focusable, direct) VALUES(?,?,?,?,1)')
        .run(sight.id, sight.name, sight.placeId, +focusable);
    }
    for (const via of sight.via ?? []) {
      if (!via || typeof via !== 'object' ||
          !db.prepare('SELECT 1 FROM world_places WHERE id=?').get(via.placeId)) {
        throw new TypeError('invalid sight via');
      }
      if (!db.prepare('SELECT 1 FROM world_entities WHERE id=? AND placeId=?').get(via.objectId, via.placeId)) {
        continue;
      }
      if (idempotent) {
        db.prepare('INSERT OR IGNORE INTO world_sight_vias VALUES(?,?,?)').run(sight.id, via.placeId, via.objectId);
      } else {
        db.prepare('INSERT INTO world_sight_vias VALUES(?,?,?)').run(sight.id, via.placeId, via.objectId);
      }
    }
  }
}

function exact(obj, keys) {
  if (!obj || typeof obj !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(obj))) return false;
  return Reflect.ownKeys(obj).length === keys.length && keys.every(k => {
    const d = Object.getOwnPropertyDescriptor(obj, k);
    return d?.enumerable && Object.hasOwn(d, 'value');
  });
}

function parseCall(call, subjectKind = 'persona', v2 = false, v3 = false, v5 = false, v6 = false, v7 = false, v8 = false, v10 = false, handoff = false) {
  if (!exact(call, ['callId', 'name', 'args']) || !text(call.callId) || !text(call.name)) return null;
  const { callId, name, args } = call;
  const ok = handoff && name==='handoff' ? validHandoff(args) : v10 ? validV10(name,args) : v8 ? validV8(name, args) : v7 ? validV7(name, args) : v6 ? validV6(name, args) : v5 ? validV5(name, args) : v3 ? validV3(name, args) : v2 ? validV2(name, args) : validArgs(name, args, subjectKind);
  return ok ? structuredClone({callId,name,args}) : null;
}

// References survive a continuation attempt, not a different turn, lease or
// authority. The persisted random key keeps I03 read-only, including on restart.
function scope(c) {
  return c.subjectKind === 'world_agent'
    ? digest([c.worldInstanceId, 'world_agent', c.subjectId ?? 'world_agent', c.turnId, c.runtimeGeneration,
      c.permissionVersion, c.leaseId, c.rootEventId, c.expiresAt])
    : digest([c.worldInstanceId, c.personaId, c.turnId, c.runtimeGeneration,
      c.permissionVersion, c.leaseId, c.rootEventId, c.expiresAt]);
}
const businessKey = (c, callId) => c.subjectKind === 'world_agent'
  ? digest([c.worldInstanceId, 'world_agent', c.turnId, callId])
  : digest([c.worldInstanceId, c.personaId, c.turnId, callId]);

export function createWorld({ db, tx, now, authorize, publish, clock=now, person, privateLetter, plans, body, memory, goals, choices, handoff, social, worldAgent, worldInstanceId, pageSize=LIMIT }) {
  if (![tx, now, authorize, publish].every(fn => typeof fn === 'function')) throw new TypeError('world dependencies');
  function write(fn) {
    return tx(() => {
      if (!db.isTransaction) throw new Error('world requires a transaction');
      return fn();
    });
  }
  // A consistent read without acquiring a writer reservation for I03.
  function read(fn) {
    if (db.isTransaction) return fn();
    db.exec('BEGIN DEFERRED');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw err;
    }
  }
  write(() => {
    db.exec(`
    CREATE TABLE IF NOT EXISTS world_seed (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), ref_key BLOB NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_places (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS world_edges (
      src TEXT REFERENCES world_places NOT NULL, dst TEXT REFERENCES world_places NOT NULL,
      PRIMARY KEY(src,dst), CHECK(src<>dst)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_actors (
      id TEXT PRIMARY KEY, place TEXT NOT NULL REFERENCES world_places,
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS world_calls (
      business_key TEXT PRIMARY KEY, scope TEXT NOT NULL, payload_digest TEXT NOT NULL,
      receipt_id TEXT NOT NULL UNIQUE, origin TEXT NOT NULL, response TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS world_observations(
      receiptId TEXT PRIMARY KEY REFERENCES world_calls(receipt_id),personaId TEXT NOT NULL REFERENCES world_actors,
      scopeKey TEXT NOT NULL,ambiguous INTEGER NOT NULL,partial INTEGER NOT NULL,observedAt INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS world_stage_grants(
      receiptId TEXT PRIMARY KEY REFERENCES world_calls(receipt_id),rootEventId TEXT NOT NULL,turnId TEXT NOT NULL,
      policy INTEGER NOT NULL CHECK(policy=1),stages INTEGER NOT NULL CHECK(stages BETWEEN 1 AND 3),
      maxAttempts INTEGER NOT NULL CHECK(maxAttempts=3)) STRICT;
    CREATE INDEX IF NOT EXISTS world_grant_root ON world_stage_grants(rootEventId,turnId);
    CREATE TABLE IF NOT EXISTS world_effects (
      event_id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL UNIQUE REFERENCES world_calls(receipt_id),
      evidence_id TEXT NOT NULL UNIQUE, stream_id TEXT NOT NULL, seq INTEGER NOT NULL,
      fact TEXT NOT NULL, UNIQUE(stream_id,seq)
    ) STRICT;
  `);
    ensureSightTables(db);
    ensureEnvironmentTables(db);
  });

  const objects=write(()=>objectRules(db,clock,body,LIMIT));
  const lastVisibleByPersona = new Map();
  const INSPECT_CONTAINER_PAGE_SIZE = 8;

  function seed({ places, actors, items, sources, objects:instances, sights, facilities }) {
    return write(() => {
      if (db.prepare('SELECT 1 FROM world_seed').get()) throw new Error('world already seeded');
      if (!Array.isArray(places) || !places.length || !Array.isArray(actors) || !Array.isArray(items)) {
        throw new TypeError('invalid world seed');
      }
      db.exec('INSERT INTO world_seed VALUES(1,randomblob(32))');
      const counts = new Map();
      for (const { id, name } of places) {
        if (!text(id) || !text(name)) throw new TypeError('invalid place');
        db.prepare('INSERT INTO world_places VALUES(?,?)').run(id, name);
        counts.set(id, 0);
      }
      for (const { id, neighbors = [] } of places) {
        if (!Array.isArray(neighbors) || neighbors.length > LIMIT) throw new TypeError('invalid neighbors');
        for (const dst of neighbors) {
          if (!counts.has(dst)) throw new TypeError('invalid destination');
          db.prepare('INSERT INTO world_edges VALUES(?,?)').run(id, dst);
        }
      }
      for (const { personaId, placeId } of actors) {
        if (!text(personaId) || !counts.has(placeId)) throw new TypeError('invalid actor');
        db.prepare('INSERT INTO world_actors(id,place) VALUES(?,?)').run(personaId, placeId);
      }
      for (const item of items) {
        const { id, name, placeId, defId: givenDefId, kind } = item;
        if (!text(id) || !text(name) || !counts.has(placeId) || counts.get(placeId) >= LIMIT) {
          throw new TypeError('invalid item or full floor');
        }
        counts.set(placeId, counts.get(placeId) + 1);
        const defId = resolveDefId({ id, defId: givenDefId, kind, name }, db);
        db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
          VALUES(?,?,?,1,0,NULL,'[]',?,NULL,NULL,'{}',1)`).run(id, defId, name, placeId);
      }
      body?.seed({places,actors,items});
      objects.seed(instances,actors);
      if (facilities?.length) objects.seedFacilities(facilities, false);
      objects.seedPlantStates(items, false, clock());
      if (sights?.length) seedSights(db, sights, false);
      social?.seed({places,actors});
      ensureDefaultPlaceRegions(db);
      if (customPack(db)) {
        for (const place of places) for (const sightId of place.sightIds ?? []) {
          ensureCatalogSight(db, sightId, place.id);
          db.prepare('INSERT INTO world_place_sights(sightId,placeId) VALUES(?,?)').run(sightId,place.id);
        }
      }
      worldAgent?.seed({places,sources});
      return true;
    });
  }

  function allowed(c, snapshot = false) {
    if (c.subjectKind === 'world_agent') {
      return c.personaId == null && (c.subjectId == null || text(c.subjectId)) &&
        [c.worldInstanceId, c.turnId, c.leaseId, c.rootEventId].every(text) &&
        (snapshot && c.attemptId == null || text(c.attemptId)) &&
        version(c.permissionVersion) && version(c.runtimeGeneration) && Number.isFinite(c.expiresAt) &&
        now() < c.expiresAt && authorize(c) === true;
    }
    if (c.subjectKind && c.subjectKind !== 'persona') return false;
    return [c.worldInstanceId, c.personaId, c.turnId, c.leaseId, c.rootEventId].every(text) && isResident(db, c.personaId) &&
      (snapshot && c.attemptId == null || text(c.attemptId)) &&
      version(c.permissionVersion) && version(c.runtimeGeneration) && Number.isFinite(c.expiresAt) &&
      now() < c.expiresAt && authorize(c) === true;
  }

  function scene(c) {
    if (!isResident(db, c.personaId)) return null;
    const actor = db.prepare(`SELECT a.place,a.revision,p.name,s.ref_key FROM world_actors a
      JOIN world_places p ON p.id=a.place CROSS JOIN world_seed s WHERE a.id=?`).get(c.personaId);
    if (!actor) return null;
    const vision = body ? body.vision(c.personaId) : {lit:true};
    const binding = [scope(c), actor.place, actor.revision, vision.revision];
    const revision = modRevision(db);
    if (revision) binding.push(revision);
    const ref = (...parts) => createHmac('sha256', actor.ref_key).update(JSON.stringify([binding, ...parts])).digest('base64url');
    const exits = db.prepare(`SELECT p.id,p.name FROM world_edges e JOIN world_places p ON p.id=e.dst
      WHERE e.src=? AND ${roleExitSQL(db)} ORDER BY e.dst LIMIT ?`).all(actor.place, LIMIT + 1);
    if (exits.length > LIMIT) throw new Error('world scene exceeds rules v1');
    const survey = residentSurvey(db);
    const routes = survey?.exits(c.personaId, actor.place, exits);
    const itemRef = (kind, id, revision) => ref('entity', [[id, revision]], body?.contentVersion(id) ?? null);
    const s = {
      actor, ref, itemRef, viewer:c, lit:vision.lit, here: { name: actor.name, destinationRef: ref('floor') },
      items: [],
      inventory: [],
      destinations: routes
        ? routes.exits.map(row => ({ ...row, destinationRef: ref('exit', row.id, routes.version) }))
        : exits.map(row => ({ ...row, destinationRef: ref('exit', row.id) })),
      floorFull: false,
      handFull: false,
    };
    if (social) {
      s.actors = vision.lit ? social.visibleActors(c, s) : [];
      if (vision.lit) s.resident = social.visibleResident?.(c, s);
      const names = new Set(), duplicates = new Set();
      for (const {name} of s.actors) {
        if (names.has(name)) duplicates.add(name);
        names.add(name);
      }
      for (const peer of s.actors) if (duplicates.has(peer.name)) peer.ambiguous = true;
      s.invitations = social.visibleInvitations(c, s);
      s.jointActivities = social.visibleJointActivities(c, s);
    }
    if (isEnvironmentEnabled(db)) s.env = evaluatePlaceEnvironment(db, actor.place, clock());
    objects.extend(s,now());
    s.canFocus=vision.lit && !(social && db.prepare(`SELECT 1 FROM social_actor_state WHERE personaId=? AND (occluded<>0 OR isolatedZone IS NOT NULL)`).get(c.personaId));
    if (s.canFocus) {
      const directMap = new Map();
      for (const row of db.prepare('SELECT id,name,focusable FROM world_sights WHERE placeId=? AND direct=1 ORDER BY id LIMIT ?')
        .all(actor.place, LIMIT)) {
        directMap.set(row.id, row);
      }
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_place_sights'").get()) {
        for (const row of db.prepare(`SELECT s.id,s.name,s.focusable FROM world_place_sights ps
          JOIN world_sights s ON s.id=ps.sightId WHERE ps.placeId=? ORDER BY s.id LIMIT ?`).all(actor.place, LIMIT)) {
          if (!directMap.has(row.id)) directMap.set(row.id, row);
        }
      }
      const directSights = [...directMap.values()]
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, LIMIT)
        .map(({ id, name, focusable }) => ({
          id, name, focusable: !!focusable, sound: 'clear', sightRef: ref('sight', id, 'direct'),
        }));
      const viaSights = db.prepare(`SELECT s.id,s.name,s.focusable,v.objectId,o.name AS viaName,
          ec.opened,ec.transparent,o.revision AS objectRevision,o.owner,o.users
        FROM world_sight_vias v JOIN world_sights s ON s.id=v.sightId
        JOIN world_entities o ON o.id=v.objectId
        JOIN entity_containers ec ON ec.entityId=o.id
        WHERE v.placeId=? AND o.placeId=? AND o.rule=1 ORDER BY s.id,o.id LIMIT ?`)
        .all(actor.place, actor.place, LIMIT)
        .filter(r => (!r.owner || r.owner === c.personaId || JSON.parse(r.users).includes(c.personaId)) &&
          (r.transparent === 1 || r.opened === 1))
        .map(r => ({
          id: r.id, name: r.name, focusable: !!r.focusable, via: r.viaName,
          viaObjectId: r.objectId, viaObjectRevision: r.objectRevision,
          sound: r.opened ? 'clear' : 'muffled',
          sightRef: ref('sight', r.id, 'via', r.objectId, r.objectRevision),
        }));
      const sights = [...directSights, ...viaSights];
      if (sights.length) s.sights = sights;
    }
    return s;
  }

  function appearance({name,posture,wakefulness,using,ambiguous}) {
    return {name,posture,...(wakefulness && {wakefulness}),...(using && {using}),...(ambiguous && {ambiguous:true})};
  }

  const CATEGORY_LABELS = Object.freeze({
    book: '书籍',
    food: '食物',
    water: '饮水',
    storage: '容器',
    vessel: '器皿',
    plant: '植物',
    ingredient: '原料',
    panel: '建筑设施',
    solid: '物件',
    item: '杂物',
  });

  function pageItemCategories(items, itemDefs) {
    const labels = [];
    const seen = new Set();
    for (const entry of items) {
      const defId = itemDefs.get(entry.itemRef);
      const cat = getDef(defId, db)?.category ?? 'item';
      const label = CATEGORY_LABELS[cat] ?? '物件';
      if (!seen.has(label)) {
        seen.add(label);
        labels.push(label);
      }
      if (labels.length >= 3) break;
    }
    return labels;
  }

  function pageSummary(page, index, itemDefs) {
    const itemCount = page.items?.length ?? 0;
    const skeletonCount =
      (page.destinations?.length ?? 0) +
      (page.actors?.length ?? 0) +
      (page.residents?.length ?? 0) +
      (page.inventory?.length ?? 0) +
      (page.facilities?.length ?? 0) +
      (page.sights?.length ?? 0) +
      (page.invitations?.length ?? 0) +
      (page.jointActivities?.length ?? 0);
    if (index === 0) {
      if (itemCount > 0) return `空间骨架与主要物品（${skeletonCount + itemCount}项）`;
      return `空间骨架与环境（${skeletonCount}项）`;
    }
    if (skeletonCount === 0 && itemCount > 0) {
      const cats = pageItemCategories(page.items, itemDefs).join('/');
      return `其余散落物品（${itemCount}件：${cats || '物件'}）`;
    }
    const parts = [];
    if (page.destinations?.length) parts.push(`${page.destinations.length}个出口`);
    if (page.actors?.length) parts.push(`${page.actors.length}位同伴`);
    if (page.residents?.length) parts.push(`${page.residents.length}位居民`);
    if (page.inventory?.length) parts.push(`${page.inventory.length}件手持物`);
    if (page.facilities?.length) parts.push(`${page.facilities.length}项设施`);
    if (itemCount > 0) {
      const cats = pageItemCategories(page.items, itemDefs).join('/');
      parts.push(`${itemCount}件物品（${cats || '物件'}）`);
    }
    return `其余分页内容（${parts.join('、') || '空'}）`;
  }

  function resolveContainerTarget(s, ref) {
    if (!s.lit) return null;
    const who = s.viewer.personaId;
    const fac = s.facilities?.find(f => f.template === 'shelf' && (f.facilityRef === ref || f.destinationRef === ref));
    if (fac) {
      const permitted = !fac.owner || fac.owner === who || JSON.parse(fac.users).includes(who);
      if (!fac.opened || !permitted || fac.busy) return null;
      return fac;
    }
    const item = [...s.items, ...s.inventory].find(i => i.shape === 'storage' && (i.itemRef === ref || i.info?.destinationRef === ref));
    if (item) {
      const permitted = !item.owner || item.owner === who || JSON.parse(item.users).includes(who);
      if (!item.opened || !permitted || item.busy) return null;
      return item;
    }
    return null;
  }

  function buildEnvFields(s) {
    const envFields = {};
    if (s.env?.enabled) {
      if (s.env.weather !== 'clear') envFields.weather = s.env.weather;
      if (s.env.lightLevel === 'dim') envFields.lightLevel = s.env.lightLevel;
      if (s.env.rainAudible) envFields.rainAudible = true;
    }
    return envFields;
  }

  function observe(s, observedAt, areaRefOrArgs) {
    const args = typeof areaRefOrArgs === 'string' ? { areaRef: areaRefOrArgs } : (areaRefOrArgs ?? {});
    const { areaRef, focus, containerRef } = args;
    const visibleItem = ({ name, itemRef, id, info }) => ({ name, itemRef, ...(info??body?.describe(s.viewer,id)) });
    const sortItems = arr => [...arr].sort((a, b) => {
      const ta = salienceTierOf(a.defId, db);
      const tb = salienceTierOf(b.defId, db);
      if (ta !== tb) return ta - tb;
      if (a.name !== b.name) return a.name < b.name ? -1 : 1;
      if (a.id !== b.id) return a.id < b.id ? -1 : 1;
      return 0;
    });
    const sortedItems = sortItems(s.items);
    const envFields = buildEnvFields(s);

    if (containerRef !== undefined) {
      if (!s.lit) {
        const area = s.ref('area');
        if (areaRef !== undefined && areaRef !== area) return null;
        const limitedView = {
          visibility: 'limited',
          ...envFields,
          ...(focus && { focus }),
          place: s.here,
          areaRef: area,
          items: [],
          inventory: [],
          destinations: s.destinations.map(({ name, destinationRef }) => ({ name, destinationRef })),
        };
        return { status: 'observed', source: 'world', scope: 'container', observedAt, version: digest(limitedView), ...limitedView };
      }
      const cont = resolveContainerTarget(s, containerRef);
      if (!cont) return null;
      const allInside = sortedItems.filter(x => x.parentId === cont.id);
      let filtered = allInside;
      if (focus && focus !== 'all') {
        filtered = CONTAINER_CATEGORY_VALUES.includes(focus)
          ? allInside.filter(x => visualCategoryOf(x.defId, x.facTemplate, db) === focus)
          : [];
      }
      const entries = filtered.map(visibleItem);
      const pages = [{ items: [] }];
      let bytes = 0;
      const countLimit = pageSize;
      for (const entry of entries) {
        const size = Buffer.byteLength(JSON.stringify(entry)) + 1;
        if (bytes + size > 12288 || pages.at(-1).items.length === countLimit) {
          pages.push({ items: [] });
          bytes = 0;
        }
        pages.at(-1).items.push(entry);
        bytes += size;
      }
      const binding = digest([cont.id, cont.revision, focus ?? null, entries]);
      const cursor = i => s.ref('container-page', binding, cont.id, i);
      const n = areaRef === undefined ? 0 : pages.findIndex((_, i) => cursor(i) === areaRef);
      if (n < 0) return null;
      const targetRef = cont.facilityRef ?? cont.itemRef;
      const destRef = cont.destinationRef ?? cont.info?.destinationRef;
      const view = {
        ...envFields,
        ...(focus && { focus }),
        place: s.here,
        container: {
          name: cont.name,
          targetRef,
          ...(destRef && { destinationRef: destRef }),
          totalItems: allInside.length,
        },
        areaRef: cursor(n),
        items: pages[n].items,
        ...(pages.length > 1 && {
          partial: true,
          pages: pages.map((p, i) => ({
            areaRef: cursor(i),
            summary: `${cont.name}第${i + 1}/${pages.length}页（${p.items.length}件物品）`,
          })),
        }),
        ...(n + 1 < pages.length && { nextAreaRef: cursor(n + 1) }),
      };
      return { status: 'observed', source: 'world', scope: 'container', observedAt, version: digest(view), ...view };
    }

    const isV8 = s.viewer.perceptionV8 === true;
    const defaultFullMode = !focus || focus === 'all';
    const foldMap = (isV8 && s.lit && defaultFullMode) ? s.foldedContainers : null;
    const formatFacility = ({ id, name, facilityRef, template, capacity, occupied, affordances, uses, affordance, affordanceRef, affordanceOptions, hydrated, waterUnits, stage, notes, bulletins, occupants, stateObj, destinationRef, surface }) => {
      const folded = foldMap?.get(id);
      return {
        name, facilityRef, template, capacity, occupied, affordances,
        ...(destinationRef && { destinationRef }),
        ...(uses?.length && { uses }), ...(affordance && { affordance, affordanceRef }),
        ...(affordanceOptions?.length && { affordanceOptions }),
        ...(occupants?.length && { occupants }),
        ...(stateObj && Object.keys(stateObj).length && { state: stateObj }),
        ...(hydrated !== undefined && { hydrated, waterUnits }),
        ...(stage && { stage }),
        ...(notes?.length && { notes }),
        ...(bulletins !== undefined && { bulletins }),
        ...(surface && { surface }),
        ...(folded && { contentsSummary: folded.contentsSummary }),
      };
    };
    const formatVisibleItem = item => {
      const out = visibleItem(item);
      const folded = foldMap?.get(item.id);
      if (folded) out.contentsSummary = folded.contentsSummary;
      return out;
    };

    let lists = {};
    let itemDefs = new Map();
    if (!defaultFullMode) {
      if (focus === 'exits') {
        lists.destinations = s.destinations.map(({ name, destinationRef }) => ({ name, destinationRef }));
      } else if (focus === 'people') {
        if (s.actors?.length) lists.actors = s.actors.map(peer => ({...appearance(peer),actorRef:peer.actorRef}));
      } else if (focus === 'facilities') {
        if (s.facilities?.length) lists.facilities = s.facilities.map(formatFacility);
      } else if (focus === 'sights') {
        if (s.sights?.length) lists.sights = s.sights.map(({ name, sightRef, focusable, sound, via }) => ({
          name, sightRef, focusable, sound, ...(via && { via }),
        }));
      } else if (CONTAINER_CATEGORY_VALUES.includes(focus)) {
        const matched = sortedItems.filter(i => visualCategoryOf(i.defId, i.facTemplate, db) === focus);
        itemDefs = new Map(matched.map(i => [i.itemRef, i.defId]));
        lists.items = matched.map(visibleItem);
      }
    } else {
      const destList = s.destinations.map(({ name, destinationRef }) => ({ name, destinationRef }));
      const actorList = s.actors?.length ? s.actors.map(peer => ({...appearance(peer),actorRef:peer.actorRef})) : null;
      const invList = s.inventory.map(formatVisibleItem);
      const facList = s.facilities?.length ? s.facilities.map(formatFacility) : null;
      const sightList = s.sights?.length ? s.sights.map(({ name, sightRef, focusable, sound, via }) => ({
        name, sightRef, focusable, sound, ...(via && { via }),
      })) : null;
      const invtList = s.invitations?.length ? s.invitations.map(({ invitationId, proposerId, recipientId, ...pub }) => pub) : null;
      const jointList = s.jointActivities?.length ? s.jointActivities.map(({ activityId, ...pub }) => pub) : null;
      const shownFloorItems = foldMap
        ? sortedItems.filter(i => !i.chain.slice(1).some(p => foldMap.has(p.id)))
        : sortedItems;
      itemDefs = new Map(shownFloorItems.map(i => [i.itemRef, i.defId]));
      const itemList = shownFloorItems.map(formatVisibleItem);

      lists.destinations = destList;
      if (actorList) lists.actors = actorList;
      if (isV8) {
        if (facList) lists.facilities = facList;
        if (sightList) lists.sights = sightList;
        if (invtList) lists.invitations = invtList;
        if (jointList) lists.jointActivities = jointList;
        lists.inventory = invList;
      } else {
        lists.inventory = invList;
        if (facList) lists.facilities = facList;
        if (sightList) lists.sights = sightList;
        if (invtList) lists.invitations = invtList;
        if (jointList) lists.jointActivities = jointList;
      }
      lists.items = itemList;
    }

    if (s.resident && (defaultFullMode || focus === 'people')) {
      const {name,targetRef} = s.resident;
      lists.residents = [{name,targetRef,tool:'say'}];
    }
    const empty=()=>({items:[],inventory:[],destinations:[]});
    const pages=[empty()];
    let bytes=0;
    const countLimit=pageSize;
    for(const [group,entries] of Object.entries(lists)) for(const entry of entries) {
      const size=Buffer.byteLength(JSON.stringify(entry))+1;
      if(bytes+size>12288 || pages.at(-1)[group]?.length===countLimit) { pages.push(empty()); bytes=0; }
      (pages.at(-1)[group]??=[]).push(entry);bytes+=size;
    }
    const binding=digest(focus ? [focus, lists] : lists);
    const cursor=i=>pages.length>1?s.ref('page',binding,i):s.ref('area');
    const n=areaRef===undefined?0:pages.findIndex((_,i)=>cursor(i)===areaRef);
    if(n<0) return null;
    const view={...(!s.lit && {visibility:'limited'}),...envFields,...(focus && {focus}),place:s.here,areaRef:cursor(n),...pages[n],
      ...(pages.length>1 && {partial:true,pages:pages.map((p,i)=>({areaRef:cursor(i),summary:pageSummary(p,i,itemDefs)}))}),...(n+1<pages.length && {nextAreaRef:cursor(n+1)})};
    return { status:'observed',source:'world',scope:'local',observedAt,version:digest(view),...view };
  }

  function observation(c,s,receiptId,view,extra=null) {
    const inspected=view.kind==='item';
    const candidates=[...s.items,...s.inventory].filter(o=>o.name===view.name);
    const ambiguous=view.kind==='actor' ? !!view.ambiguous : inspected && candidates.length!==1;
    const baseAnchor=['local-v1',c.worldInstanceId,c.personaId,c.permissionVersion,c.sessionId??'',c.bindingVersion??0,
      s.actor.place,view.kind??'area',inspected && !ambiguous ? [view.name,candidates[0].id] : null];
    const useExtended = !!(extra?.hasFocusOrContainer || view.focus || view.scope === 'container');
    const anchor = useExtended
      ? [...baseAnchor, view.scope ?? 'local', view.focus ?? null, extra?.containerId ?? null]
      : baseAnchor;
    const scopeKey=createHmac('sha256',s.actor.ref_key).update(JSON.stringify(anchor)).digest('hex');
    const saved=db.prepare('INSERT INTO world_observations VALUES(?,?,?,?,?,?)')
      .run(receiptId,c.personaId,scopeKey,+ambiguous,+!!view.partial,view.observedAt);
    if(saved.changes!==1) throw Error('MISSING_OBSERVATION');
    if (c.lifeV2 && view.status==='observed' && view.visibility!=='limited' && Array.isArray(view.destinations)) {
      const shown=new Set(view.destinations.map(d=>d.destinationRef));
      plans?.observeRoute?.(c,{...s,destinations:s.destinations.filter(d=>shown.has(d.destinationRef))},receiptId);
    }
  }

  function actorScopes(c,s,call,view) {
    const peers = new Map(s.actors.map(peer => [peer.actorRef,peer]));
    const refs = view.kind === 'actor' ? [call.args.targetRef] : view.actors.map(a => a.actorRef);
    return refs.map(ref => {
      const peer = peers.get(ref);
      if (!peer || peer.ambiguous || !peer.wakefulness) return null;
      return createHmac('sha256',s.actor.ref_key).update(JSON.stringify(['local-actor-v1',c.worldInstanceId,
        c.personaId,c.permissionVersion,c.sessionId??'',c.bindingVersion??0,s.actor.place,peer.personaId])).digest('hex');
    });
  }

  function trustedContext(ctx) {
    const hasPolicyFlag=ctx.lifeV2===true || ctx.lifeV3===true || ctx.bionicMemory===true || ctx.ecologyV6===true || ctx.culinaryV7===true || ctx.perceptionV8===true;
    const policy=hasPolicyFlag && currentPolicy(person?.(ctx.personaId));
    const perceptionV8=policy ? policy.catalogVersion===perceptionCatalogVersion : (ctx.perceptionV8===true && !person);
    const culinaryV7=policy ? ([culinaryCatalogVersion, perceptionCatalogVersion].includes(policy.catalogVersion)) : ((ctx.culinaryV7===true || perceptionV8) && !person);
    const ecologyV6=policy ? ([ecologyCatalogVersion, culinaryCatalogVersion, perceptionCatalogVersion].includes(policy.catalogVersion)) : ((ctx.ecologyV6===true || culinaryV7) && !person);
    const bionicMemory=policy ? ([bionicCatalogVersion, ecologyCatalogVersion, culinaryCatalogVersion, perceptionCatalogVersion].includes(policy.catalogVersion)) : ((ctx.bionicMemory===true || ecologyV6) && !person);
    const lifeV3=policy ? ([sceneCatalogVersion, chatCatalogVersion, bionicCatalogVersion, ecologyCatalogVersion, culinaryCatalogVersion, perceptionCatalogVersion].includes(policy.catalogVersion)) : ((ctx.lifeV3===true || bionicMemory) && !person);
    const lifeV2=policy ? (policy.catalogVersion===lifeCatalogVersion || lifeV3) : ((ctx.lifeV2===true && !person) || lifeV3);
    const privateLifeRecall=lifeV2 && ctx.privateLifeRecall===true && privateLetter?.(ctx)===true;
    return Object.freeze({...ctx,lifeV2,lifeV3,bionicMemory,ecologyV6,culinaryV7,perceptionV8,originalPlan:!!policy?.original,privateLifeRecall});
  }
  function computeSceneChanges(c, s) {
    if (!c.perceptionV8) return undefined;
    if (!s.lit) {
      lastVisibleByPersona.delete(c.personaId);
      return [];
    }
    const prev = lastVisibleByPersona.get(c.personaId);
    if (prev && prev.turnId === c.turnId) return prev.sceneChanges;
    const curr = {
      turnId: c.turnId,
      placeId: s.actor.place,
      permissionVersion: c.permissionVersion,
      runtimeGeneration: c.runtimeGeneration,
      lit: true,
      actors: new Map((s.actors ?? []).map(a => [a.personaId, a.name])),
      items: new Map(s.items.map(i => [i.id, { name: i.name, parentId: i.parentId ?? null, inside: i.info?.inside ?? null }])),
      containers: new Map([
        ...s.items.filter(i => i.shape === 'storage').map(i => [i.id, { name: i.name, opened: !!i.opened }]),
        ...(s.facilities ?? []).filter(f => f.template === 'shelf').map(f => [f.id, { name: f.name, opened: !!f.opened }]),
      ]),
      lamps: new Map((s.facilities ?? []).filter(f => f.template === 'lamp').map(f => [f.id, { name: f.name, lit: f.stateObj?.lit !== false }])),
      sceneChanges: [],
    };
    if (!prev || !prev.lit || prev.placeId !== curr.placeId || prev.permissionVersion !== curr.permissionVersion || prev.runtimeGeneration !== curr.runtimeGeneration) {
      lastVisibleByPersona.set(c.personaId, curr);
      return [];
    }
    const changes = [];
    for (const [pid, name] of curr.actors) {
      if (!prev.actors.has(pid)) changes.push(`同伴${name}来到了${s.actor.name}`);
    }
    for (const [pid, name] of prev.actors) {
      if (!curr.actors.has(pid)) changes.push(`同伴${name}离开了${s.actor.name}`);
    }
    const toggledContainers = new Set();
    for (const [cid, cInfo] of curr.containers) {
      const pInfo = prev.containers.get(cid);
      if (pInfo && pInfo.opened !== cInfo.opened) {
        toggledContainers.add(cid);
        changes.push(`${cInfo.name}${cInfo.opened ? '已打开' : '已关上'}`);
      }
    }
    for (const [lid, lInfo] of curr.lamps) {
      const pInfo = prev.lamps.get(lid);
      if (pInfo && pInfo.lit !== lInfo.lit) {
        changes.push(`${lInfo.name}${lInfo.lit ? '已开启' : '已关闭'}`);
      }
    }
    for (const [iid, iInfo] of curr.items) {
      if (!prev.items.has(iid) && !(iInfo.parentId && toggledContainers.has(iInfo.parentId))) {
        changes.push(iInfo.inside ? `${iInfo.inside}里多了${iInfo.name}` : `这里多了${iInfo.name}`);
      }
    }
    for (const [iid, pInfo] of prev.items) {
      if (!curr.items.has(iid) && !(pInfo.parentId && toggledContainers.has(pInfo.parentId))) {
        changes.push(pInfo.inside ? `${pInfo.inside}里的${pInfo.name}不在了` : `${pInfo.name}已不在原地`);
      }
    }
    curr.sceneChanges = changes.slice(0, 3);
    lastVisibleByPersona.set(c.personaId, curr);
    return curr.sceneChanges;
  }
  function context(ctx, { trackChanges = true } = {}) {
    const c=trustedContext(ctx);
    return read(()=>{
      const unavailable=reason=>({scene:rejected(reason).visible,visibleUses:new Set()});
      if (!allowed(c,true) || c.subjectKind==='world_agent') return unavailable('FORBIDDEN');
      if (body?.sleeping(c) || worldAgent?.backlogged()) return unavailable('NOT_AVAILABLE');
      const s=scene(c);
      if (!s || now()>=c.expiresAt) return unavailable('NOT_AVAILABLE');
      const visibleUses=new Set([...s.items,...s.inventory,...(s.facilities??[])].flatMap(o=>o.info?.uses??o.uses??[]));
      const sceneChanges = (trackChanges && c.perceptionV8) ? computeSceneChanges(c, s) : undefined;
      return {
        scene: observe(s, clock()),
        visibleUses,
        plan: plans && {...plans.view(c,undefined,s,goals?.permits),...goals?.view(c)},
        ...(sceneChanges !== undefined && { sceneChanges }),
      };
    });
  }
  const snapshot=ctx=>context(ctx, { trackChanges: false }).scene;

  function resolveFocusTarget(s, targetRef) {
    if (!s.canFocus) return null;
    const sight = s.sights?.find(x => x.sightRef === targetRef && x.focusable);
    if (sight) return { kind: 'sight', id: sight.id, name: sight.name, viaObjectId: sight.viaObjectId ?? null, viaObjectRevision: sight.viaObjectRevision ?? null };
    const fac = s.facilities?.find(f => f.facilityRef === targetRef);
    if (fac) return { kind: 'facility', id: fac.id, name: fac.name, revision: fac.revision };
    const item = [...s.items, ...s.inventory].find(i => i.itemRef === targetRef);
    if (item && !item.deposit) return { kind: item.object ? 'object' : 'item', id: item.id, name: item.name, revision: item.revision };
    const peer = s.actors?.find(a => a.actorRef === targetRef && !a.ambiguous);
    if (peer) return { kind: 'actor', id: peer.personaId, name: peer.name };
    return null;
  }

  function hasPriorTurnMutation(c) {
    return !!db.prepare(`SELECT 1 FROM world_calls
      WHERE json_extract(origin,'$.turnId')=? AND json_extract(origin,'$.personaId')=?
        AND json_extract(origin,'$.name') IN ('put','take','open','close','use')
        AND json_extract(response,'$.outcome') IN ('committed','accepted')
      LIMIT 1`).get(c.turnId, c.personaId);
  }

  function isStaleVisibleRef(s, call) {
    const c = s.viewer;
    if (!c.perceptionV8 || !s.lit || !hasPriorTurnMutation(c)) return false;
    const args = call.args ?? {};
    const destRef = args.destinationRef;
    const otherRefs = [args.targetRef, args.itemRef, args.containerRef, ...(Array.isArray(args.inputRefs) ? args.inputRefs : [])].filter(Boolean);
    if (!destRef && !otherRefs.length) return false;
    const who = c.personaId;
    const isPermitted = row => !row.owner || row.owner === who || JSON.parse(row.users).includes(who);

    for (const fac of s.facilities ?? []) {
      if (!isPermitted(fac) || fac.busy) continue;
      const minRev = Math.max(1, fac.revision - 12);
      for (let rev = fac.revision - 1; rev >= minRev; rev--) {
        const fRef = s.ref('facility', fac.id, rev);
        if (destRef && fac.template === 'shelf' && fac.opened && s.ref('storage', fRef) === destRef) return true;
        if (otherRefs.includes(fRef) || (fac.template === 'shelf' && fac.opened && otherRefs.includes(s.ref('storage', fRef)))) return true;
      }
    }
    for (const item of [...s.items, ...s.inventory]) {
      if (!isPermitted(item) || item.busy) continue;
      const chain = item.chain ?? [item];
      if (chain.length === 1) {
        const minRev = Math.max(1, item.revision - 12);
        for (let rev = item.revision - 1; rev >= minRev; rev--) {
          const iRef = s.ref('entity', [[item.id, rev]], item.contentRevision ?? null);
          if (destRef && item.shape === 'storage' && item.opened && s.ref('storage', iRef) === destRef) return true;
          if (otherRefs.includes(iRef) || (item.shape === 'storage' && item.opened && otherRefs.includes(s.ref('storage', iRef)))) return true;
        }
      } else {
        for (let idx = 0; idx < chain.length; idx++) {
          const curRev = chain[idx].revision;
          const minRev = Math.max(1, curRev - 12);
          for (let rev = curRev - 1; rev >= minRev; rev--) {
            const pairs = chain.map((p, k) => [p.id, k === idx ? rev : p.revision]);
            const iRef = s.ref('entity', pairs, item.contentRevision ?? null);
            if (destRef && item.shape === 'storage' && item.opened && s.ref('storage', iRef) === destRef) return true;
            if (otherRefs.includes(iRef) || (item.shape === 'storage' && item.opened && otherRefs.includes(s.ref('storage', iRef)))) return true;
          }
        }
        const r0 = chain[0].revision, r1 = chain[1].revision;
        for (let rev0 = r0; rev0 >= Math.max(1, r0 - 4); rev0--) {
          for (let rev1 = r1; rev1 >= Math.max(1, r1 - 4); rev1--) {
            if (rev0 === r0 && rev1 === r1) continue;
            const pairs = chain.map((p, k) => [p.id, k === 0 ? rev0 : k === 1 ? rev1 : p.revision]);
            const iRef = s.ref('entity', pairs, item.contentRevision ?? null);
            if (destRef && item.shape === 'storage' && item.opened && s.ref('storage', iRef) === destRef) return true;
            if (otherRefs.includes(iRef) || (item.shape === 'storage' && item.opened && otherRefs.includes(s.ref('storage', iRef)))) return true;
          }
        }
      }
    }
    return false;
  }

  function resolve(s, call) {
    const out = resolveInner(s, call);
    if (out === null && isStaleVisibleRef(s, call)) {
      return {
        rejected: 'NOT_AVAILABLE',
        reasonHint: 'STALE_REF: 目标状态因本轮先前操作已更新，请使用最新回执中的引用或先 observe 后重试。',
      };
    }
    return out;
  }

  function resolveInner(s, call) {
    const {name,args}=call;
    const c=s.viewer;
    if (body?.sleeping(c) && name!=='controlActivity') {
      if (c.perceptionV8 && ['read','rest','sleep','focus'].includes(name)) {
        return body.diagnose?.(c, { name, args: {} }) ?? { rejected: 'NOT_AVAILABLE', reasonHint: '当前正在进行「睡眠」，与本次请求冲突。' };
      }
      return null;
    }
    if (name==='handoff') return handoff?.resolve(c,args.ref,s.actor) ?? null;
    const handler=toolHandler(name);
    if(['take','put','use','eat','drink','open','close'].includes(name) &&
      s.sights?.some(x=>x.sightRef===(args.targetRef??args.itemRef))) return {rejected:'OUT_OF_REACH'};
    if(handler==='object' || ['take','put'].includes(name) ||
      (name==='drink' && [...s.items,...s.inventory].some(v=>v.isVessel && v.itemRef===args.itemRef))) return objects.resolve(s,call);
    if (name==='rememberIntent' && !['create','revise','withdraw','suspend','resume'].includes(args.operation)) {
      return goals?.resolve(c,args,s);
    }
    if (handler==='plan') {
      const target=plans?.resolve(c,call,s);
      if (name==='changePlan' && args.operation==='reschedule' && target && goals &&
          !goals.permits({...target,...c},args.timeWindow.startAt)) return null;
      return target;
    }
    if (handler==='social') return social?.resolve(c,call,s);
    if (name==='recall' || name==='remember') return memory && {};
    if (handler==='body') {
      if (!body) return null;
      if ((['sleep','rest','read','focus'].includes(name) || (name==='controlActivity' && args.operation==='resume')) &&
          social?.participating(c.personaId)) return null;
      let internal=call;
      if (name==='focus') {
        const target = resolveFocusTarget(s, args.targetRef);
        if (!target) return null;
        internal = { ...call, args: { duration: args.duration, target } };
      } else if (args.itemRef) {
        const item=[...s.items,...s.inventory].find(i=>i.itemRef===args.itemRef);
        if (!item) return null;
        internal={...call,args:{itemId:item.id}};
        if (name==='read' && args.choice==='voluntary') {
          const shown=c.shownItems??new Set();
          const alternatives=[...s.items,...s.inventory].filter(i=>shown.has(item.itemRef) && shown.has(i.itemRef) &&
            i.id!==item.id && !i.isObject &&
            body.check(c,{name:'read',args:{itemId:i.id}}));
          const signals=body.snapshot(c).body;
          const constraints=['hunger','thirst','fatigue'].filter(k=>signals[k]==='high');
          if (c.contentRef==='plan-due') constraints.push('scheduled');
          internal.choice={topic:item.name,context:s.actor.name,voluntary:true,alternatives:alternatives.length,constraints};
        }
      }
      if (!body.check(c,internal)) {
        if (c.perceptionV8) {
          const diag = body.diagnose?.(c, internal);
          if (diag) return diag;
        }
        if (name === 'focus' && internal.args.target?.kind === 'facility') {
          const fac = s.facilities?.find(f => f.id === internal.args.target.id);
          if (fac && OCCUPIABLE_TEMPLATES.has(fac.template)) {
            if (!fac.selfSeated && fac.occupied >= fac.capacity) return { rejected: 'TARGET_OCCUPIED' };
            if ((fac.anySeated || fac.otherSeat) && !fac.selfSeated) return { rejected: 'ACTIVITY_CONFLICT' };
          }
        }
        if (name === 'sleep') {
          const act = body.snapshot(c).activity;
          if (act?.status === 'active' && act.action === 'read') return { rejected: 'ACTIVITY_CONFLICT' };
        }
        return null;
      }
      return internal;
    }
    const floorItem = ref => s.items.find(i => i.itemRef === ref);
    const heldItem = ref => s.inventory.find(i => i.itemRef === ref);
    const exit = ref => s.destinations.find(p => p.destinationRef === ref);
    switch (name) {
      case 'observe': return observe(s, clock(), c.perceptionV8 ? args : args.areaRef);
      case 'inspect': {
        const ref = args.targetRef;
        const hasBrowseArgs = args.category !== undefined || args.pageRef !== undefined;
        const item = floorItem(ref) || heldItem(ref);
        const fac = !item ? s.facilities?.find(f => f.facilityRef === ref) : null;
        const inspectContainer = (cont, isFacility) => {
          const who = c.personaId;
          const permitted = !cont.owner || cont.owner === who || JSON.parse(cont.users).includes(who);
          const isOpened = !!cont.opened;
          const cap = cont.containerCapacity ?? cont.capacity ?? 0;
          if (!s.lit || !isOpened || !permitted || cont.busy) {
            if (hasBrowseArgs) return null;
            if (isFacility) {
              return {
                kind: 'facility', name: cont.name, template: cont.template, opened: false,
                capacity: cap, occupied: cont.occupied, affordances: cont.affordances,
              };
            }
            return {
              kind: 'item', name: cont.name, held: !!heldItem(ref), opened: false,
              capacity: cap, ...(cont.info ?? body?.describe(c, cont.id)),
            };
          }
          if (!c.perceptionV8) {
            if (isFacility) {
              return {
                kind: 'facility', name: cont.name, template: cont.template, capacity: cont.capacity, occupied: cont.occupied, affordances: cont.affordances,
                ...(cont.destinationRef && { destinationRef: cont.destinationRef }),
                ...(cont.uses?.length && { uses: cont.uses }), ...(cont.affordance && { affordance: cont.affordance, affordanceRef: cont.affordanceRef }),
                ...(cont.affordanceOptions?.length && { affordanceOptions: cont.affordanceOptions }),
                ...(cont.notes?.length && { notes: cont.notes }),
                ...(cont.surface && { surface: cont.surface }),
              };
            }
            return { kind: 'item', name: cont.name, held: !!heldItem(ref), ...(cont.info ?? body?.describe(c, cont.id)) };
          }
          const insideAll = s.items.filter(x => x.parentId === cont.id).sort((a, b) => {
            const ta = salienceTierOf(a.defId, db);
            const tb = salienceTierOf(b.defId, db);
            if (ta !== tb) return ta - tb;
            if (a.name !== b.name) return a.name < b.name ? -1 : 1;
            if (a.id !== b.id) return a.id < b.id ? -1 : 1;
            return 0;
          });
          const catCounts = new Map();
          for (const x of insideAll) {
            const cat = visualCategoryOf(x.defId, x.facTemplate, db);
            catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1);
          }
          const categories = [...catCounts.entries()]
            .sort((a, b) => (b[1] - a[1]) || (CONTAINER_CATEGORY_VALUES.indexOf(a[0]) - CONTAINER_CATEGORY_VALUES.indexOf(b[0])))
            .map(([category, count]) => ({ category, label: VISUAL_CATEGORY_LABELS[category] ?? category, count }));
          const filtered = args.category
            ? insideAll.filter(x => visualCategoryOf(x.defId, x.facTemplate, db) === args.category)
            : insideAll;
          const chunks = [];
          for (let i = 0; i < filtered.length; i += INSPECT_CONTAINER_PAGE_SIZE) {
            chunks.push(filtered.slice(i, i + INSPECT_CONTAINER_PAGE_SIZE));
          }
          if (!chunks.length) chunks.push([]);
          const catKey = args.category ?? 'all';
          const pageCursor = idx => s.ref('inspect-page', cont.id, cont.revision, catKey, idx);
          const pageIdx = args.pageRef === undefined ? 0 : chunks.findIndex((_, idx) => pageCursor(idx) === args.pageRef);
          if (pageIdx < 0) return null;
          const pageItems = chunks[pageIdx].map(x => ({
            name: x.name,
            itemRef: x.itemRef,
            category: visualCategoryOf(x.defId, x.facTemplate, db),
            ...(x.info ?? body?.describe(c, x.id)),
          }));
          if (isFacility) {
            return {
              kind: 'facility', name: cont.name, template: cont.template, opened: true,
              capacity: cap, occupied: insideAll.length, totalItems: insideAll.length,
              ...(args.category && { category: args.category, filteredItems: filtered.length }),
              categories, items: pageItems,
              pageRef: pageCursor(pageIdx),
              ...(pageIdx + 1 < chunks.length && { nextPageRef: pageCursor(pageIdx + 1) }),
              totalPages: chunks.length,
              affordances: cont.affordances,
              ...(cont.destinationRef && { destinationRef: cont.destinationRef }),
              ...(cont.uses?.length && { uses: cont.uses }),
              ...(cont.affordance && { affordance: cont.affordance, affordanceRef: cont.affordanceRef }),
              ...(cont.affordanceOptions?.length && { affordanceOptions: cont.affordanceOptions }),
              ...(cont.notes?.length && { notes: cont.notes }),
              ...(cont.surface && { surface: cont.surface }),
            };
          }
          return {
            kind: 'item', name: cont.name, held: !!heldItem(ref), opened: true,
            capacity: cap, occupied: insideAll.length, totalItems: insideAll.length,
            ...(args.category && { category: args.category, filteredItems: filtered.length }),
            categories, items: pageItems,
            pageRef: pageCursor(pageIdx),
            ...(pageIdx + 1 < chunks.length && { nextPageRef: pageCursor(pageIdx + 1) }),
            totalPages: chunks.length,
            ...(cont.info ?? body?.describe(c, cont.id)),
          };
        };
        if (item) {
          if (item.shape === 'storage') return inspectContainer(item, false);
          if (hasBrowseArgs) return { rejected: 'INVALID_ARGUMENT' };
          return { kind: 'item', name: item.name, held: !!heldItem(ref), ...(item.info??body?.describe(c,item.id)) };
        }
        if (fac) {
          if (fac.template === 'shelf') return inspectContainer(fac, true);
          if (hasBrowseArgs) return { rejected: 'INVALID_ARGUMENT' };
          return { kind: 'facility', name: fac.name, template: fac.template, capacity: fac.capacity, occupied: fac.occupied, affordances: fac.affordances,
            ...(fac.destinationRef && { destinationRef: fac.destinationRef }),
            ...(fac.uses?.length && { uses: fac.uses }), ...(fac.affordance && { affordance: fac.affordance, affordanceRef: fac.affordanceRef }),
            ...(fac.affordanceOptions?.length && { affordanceOptions: fac.affordanceOptions }),
            ...(fac.occupants?.length && { occupants: fac.occupants }),
            ...(fac.stateObj && Object.keys(fac.stateObj).length && { state: fac.stateObj }),
            ...(fac.hydrated !== undefined && { hydrated: fac.hydrated, waterUnits: fac.waterUnits }),
            ...(fac.stage && { stage: fac.stage }),
            ...(fac.moisture !== undefined && { moisture: fac.moisture }),
            ...(fac.notes?.length && { notes: fac.notes }),
            ...(fac.bulletins !== undefined && { bulletins: fac.bulletins }),
            ...(fac.surface && { surface: fac.surface }) };
        }
        const sight = s.sights?.find(x => x.sightRef === ref);
        if (sight) {
          if (hasBrowseArgs) return { rejected: 'INVALID_ARGUMENT' };
          return { kind: 'sight', name: sight.name, focusable: sight.focusable, sound: sight.sound, ...(sight.via && { via: sight.via }) };
        }
        const place = ref === s.here.destinationRef ? s.here : exit(ref);
        if (place) {
          if (hasBrowseArgs) return { rejected: 'INVALID_ARGUMENT' };
          return { kind:'place', name:place.name };
        }
        const local=observe(s,clock());
        if (ref===local.areaRef || local.pages?.some(p=>p.areaRef===ref)) {
          if (hasBrowseArgs) return { rejected: 'INVALID_ARGUMENT' };
          return {kind:'place',name:s.here.name};
        }
        const peer = s.actors?.find(a => a.actorRef === ref);
        if (peer) {
          if (hasBrowseArgs) return { rejected: 'INVALID_ARGUMENT' };
          return { kind:'actor', place:s.here.name, ...appearance(peer) };
        }
        return null;
      }
      case 'move': return exit(args.destinationRef);
      case 'take': return !s.handFull && floorItem(args.itemRef);
      case 'put': return args.destinationRef === s.here.destinationRef && !s.floorFull && heldItem(args.itemRef);
    }
  }

  function replay(c, key, payload) {
    const row = db.prepare('SELECT scope,payload_digest,response,origin FROM world_calls WHERE business_key=?').get(key);
    if (!row) return null;
    if (row.scope !== scope(c) || !(now() < c.expiresAt)) return rejected('FORBIDDEN');
    if (payload && row.payload_digest !== payload) return rejected('CONFLICT');
    const origin=JSON.parse(row.origin);
    if (origin.objectRule!==undefined && origin.objectRule!==1) return rejected('NEEDS_ATTENTION');
    return { ...JSON.parse(row.response), replayed: true };
  }

  function lookup(ctx, callId) {
    const c = Object.freeze({ ...ctx });
    return read(() => {
      if (!allowed(c)) return rejected('FORBIDDEN');
      if (!text(callId)) return rejected('INVALID_ARGUMENT');
      return replay(c, businessKey(c, callId));
    });
  }

  function apply(c, name, s, target) {
    const { actor } = s;
    const moving = name === 'move';
    const taking = name === 'take';
    const beforeRevision = moving ? actor.revision : target.revision;
    const afterRevision = beforeRevision + 1;
    if (!version(afterRevision)) throw new Error('world revision exhausted');
    let change;
    if (!moving) throw new Error('INVALID_OPERATION');
    body?.beforeMove?.(c.personaId,clock());
    lastVisibleByPersona.delete(c.personaId);
    change = db.prepare(`UPDATE world_actors SET place=?,revision=revision+1
      WHERE id=? AND place=? AND revision=? AND EXISTS(SELECT 1 FROM world_edges e WHERE e.src=? AND e.dst=? AND ${roleExitSQL(db)})`)
      .run(target.id, c.personaId, actor.place, beforeRevision, actor.place, target.id);
    if (change.changes !== 1) throw new Error('world version fence');
    if (moving || taking) body?.reconcileFocus?.(actor.place, clock());
    const visible = moving
      ? { status: 'committed', action: name, from: actor.name, to: target.name }
      : { status: 'committed', action: name, item: target.name, place: actor.name };
    const here = { place: actor.place };
    const hand = { holder: c.personaId };
    return {
      visible, type: moving ? 'presence.moved' : 'item.transferred', beforeRevision, afterRevision,
      objectRef: moving ? c.personaId : target.id, from: moving || taking ? here : hand,
      to: moving ? { place: target.id } : taking ? hand : here,
    };
  }

  function stages({name,args}) {
    if (name==='read' || (name==='controlActivity' && args.operation==='resume')) return 3;
    if (name==='sleep' || name==='proposeEvent') return 2;
    if (name==='rest' || name==='focus' || name==='startJoint' || (name==='changePlan' && args.operation!=='cancel')) return 1;
    return 0;
  }
  function fits(root,turn,n) {
    const used=db.prepare(`SELECT coalesce(sum(stages),0) total,
      coalesce(sum(stages) FILTER (WHERE turnId=?),0) task FROM world_stage_grants WHERE rootEventId=?`).get(turn,root);
    return used.total+n<=15 && used.task+n<=3;
  }
  function record(c, call, key, payload, s, target, at) {
    const { worldInstanceId, personaId, turnId, rootEventId } = c;
    const { name, callId } = call;
    const origin = c.subjectKind === 'world_agent'
      ? { worldInstanceId, subjectKind: 'world_agent', subjectId: c.subjectId ?? 'world_agent', turnId, rootEventId,
        callId, name, runtimeGeneration: c.runtimeGeneration, permissionVersion: c.permissionVersion, attemptId: c.attemptId }
      : { worldInstanceId, personaId, turnId, rootEventId, callId, name,
        runtimeGeneration: c.runtimeGeneration, permissionVersion: c.permissionVersion, attemptId: c.attemptId };
    const receiptId = randomUUID();
    let visible, effect, domain;
    const customRejected = !!target?.rejected && toolHandler(name) !== 'social' && c.subjectKind !== 'world_agent';
    const slots=(!target || customRejected) ? 0 : (name==='changePlan' && call.args.operation!=='cancel' && (target?.goal?.kind==='route' || (target?.itemId && JSON.parse(target.goal).kind==='route'))?2:stages(call));
    if (!target || customRejected) visible = rejected(target?.rejected ?? (name==='changePlan' && call.args.planRef!==plans?.view(c).planRef ? 'STALE_VERSION' : 'NOT_AVAILABLE'), target?.reasonHint).visible;
    else if (slots && !fits(rootEventId,turnId,slots)) visible=rejected('STAGE_LIMIT').visible;
    else if (c.subjectKind === 'world_agent') {
      domain = worldAgent.apply(c, call, target, receiptId, key, payload);
      visible = domain.visible;
    }
    else if (name==='handoff') {
      const eventId=randomUUID();
      db.exec('SAVEPOINT native_handoff');
      try {
        const message=handoff.execute(personaId,target.token,{eventId,receiptId,tick:clock()});
        if (!text(message)) throw Error('INVALID_HANDOFF_RESULT');
        visible={status:'committed',action:name,message};
        // An offer or refusal is a committed choice, not proof of transfer.
        effect={type:'handoff.changed',eventId,visible};
        db.exec('RELEASE native_handoff');
      } catch (err) {
        db.exec('ROLLBACK TO native_handoff; RELEASE native_handoff');
        if (err.message!=='BLOCKED') throw err;
        visible=rejected('NOT_AVAILABLE','交接条件已变化，未执行。').visible;
      }
    }
    else if (target.proposalTarget) {
      // Only the choice receipt belongs here, never an I07 effect or social event.
      visible=choices.apply(c,call,target.proposalTarget,receiptId).visible;
    }
    else if (name === 'observe') visible = target;
    else if (target.object) {
      effect=objects.apply(c,name,target,s,receiptId,at);
      visible={...effect.visible};
      if(name==='take') visible.itemRef=s.ref('entity',[[effect.objectRef,effect.afterRevision]],target.o.contentRevision??null);
      origin.objectRule=effect.changes.rule;
    }
    else if (name === 'recall') visible=memory.recall(c,call.args);
    else if (name === 'remember') visible=memory.remember(c,call.args);
    else if (toolHandler(name)!=='scene') {
      domain = target.personal ? goals.apply(c,call.args,target,receiptId)
        : name==='viewPlan' && c.lifeV2 ? {visible:plans.page(c,call.args,s,goals)}
        : toolHandler(name)==='plan'
        ? plans.apply(c,call,target,receiptId)
        : toolHandler(name)==='social'
          ? social.apply(c,call,target,receiptId,s)
          : body.apply(c,target,receiptId);
      visible=domain.visible;
      if ((name === 'sleep' || (name === 'controlActivity' && call.args.operation === 'resume')) && visible?.activity?.onBed) {
        const fac = s.facilities?.find(f => f.template === 'bed' && f.selfSeated);
        if (fac) {
          visible = domain.visible = { ...visible, facilityRef: fac.facilityRef, activity: { ...visible.activity, facilityRef: fac.facilityRef } };
        }
      }
    }
    else if (name === 'inspect') {
      visible = { status: 'inspected', source: 'world', scope: 'local', observedAt: clock(),
        version: digest(target.kind === 'actor' ? [call.args.targetRef,target] : call.args.targetRef), ...target };
    } else {
      effect = apply(c, name, s, target);
      visible = { ...effect.visible };
      if (name === 'take') visible.itemRef = s.itemRef('held-item', target.id, effect.afterRevision);
      if (name === 'move' && visible.status === 'committed') {
        const afterS = scene(c);
        visible.scene = observe(afterS, clock());
        if (!visible.scene.partial && visible.scene.actors?.length) {
          origin.actorScopes = actorScopes(c, afterS, call, visible.scene);
        }
      }
    }
    if ((name === 'inspect' && visible.kind === 'actor') || (name === 'observe' && !visible.partial && visible.actors?.length)) {
      origin.actorScopes = actorScopes(c,s,call,visible);
    }
    const response = { receiptId, callId, visible, committedAt: at };
    if (toolPolicy(name,c.subjectKind)?.permission!=='r') {
      Object.assign(response, { commandId: randomUUID(), businessKey: key, payloadDigest: payload,
        outcome: ['scheduled','cancelled'].includes(visible.status)?'committed':visible.status,
        reasonCode: visible.reasonCode ?? null, eventIds: [], evidenceIds: [],...domain });
    }
    if (c.activityId && c.itemId) {
      response.activityId=c.activityId;
      origin.scheduled={itemId:c.itemId,revision:c.revision,sourceReceipt:c.receiptId,activityId:c.activityId};
    }
    let event;
    if (effect) {
      const { type, beforeRevision, afterRevision, objectRef } = effect;
      const eventId = name==='handoff' ? effect.eventId : randomUUID();
      const evidenceId = randomUUID();
      Object.assign(response, { beforeRevision, afterRevision, eventIds: [eventId], evidenceIds: [evidenceId] });
      if (name === 'move' && social) {
        for (const exit of social.leaveOnMove(c, s.actor.place, receiptId, clock())) {
          response.eventIds.push(...exit.eventIds);
          response.evidenceIds.push(...exit.evidenceIds);
        }
      }
      const streamId = digest(type === 'object.changed' ? [worldInstanceId, type] : [worldInstanceId, type, name==='handoff' ? personaId : objectRef]);
      event = { eventId, receiptId, worldInstanceId, personaId, turnId, rootEventId, type,
        sessionId: c.sessionId, bindingVersion: c.bindingVersion,
        occurredAt: clock(), visible: effect.visible, permissionVersion: c.permissionVersion,
        streamId,
        ...(type === 'object.changed'
          ? db.prepare('SELECT coalesce(max(seq),0)+1 seq FROM world_effects WHERE stream_id=?').get(streamId)
          : publicationOrder(db, streamId, beforeRevision)),
        revision: afterRevision, visibilityRef: 'self', evidenceId, schemaVersion: 1 };
    }
    if(db.prepare('INSERT INTO world_calls VALUES(?,?,?,?,?,?)')
      .run(key, scope(c), payload, receiptId, JSON.stringify(origin), JSON.stringify(response)).changes!==1) throw Error('MISSING_RECEIPT');
    if (['observed','inspected'].includes(visible.status)) {
      const obsExtra = name === 'observe' && (call.args?.focus || call.args?.containerRef)
        ? { hasFocusOrContainer: true, containerId: call.args.containerRef ? resolveContainerTarget(s, call.args.containerRef)?.id ?? null : null }
        : null;
      observation(c, s, receiptId, visible, obsExtra);
    }
    if (slots && ['accepted','committed','scheduled'].includes(visible.status)) {
      db.prepare('INSERT INTO world_stage_grants VALUES(?,?,?,1,?,3)').run(receiptId,rootEventId,turnId,slots);
    }
    if (event) {
      const fact = { ...event, ...effect, effectKind: name, subjectRef: personaId, targetRef: effect.objectRef };
      if(db.prepare('INSERT INTO world_effects VALUES(?,?,?,?,?,?)').run(event.eventId, receiptId,
        event.evidenceId, event.streamId, event.seq, JSON.stringify(fact)).changes!==1) throw Error('MISSING_EFFECT');
      // I08: role-only view. Do not fabricate a take/put experience or a peer.
      const result = name==='handoff' ? publish(event,[{recipientRef:personaId,purpose:'view',visible}]) : publish(event);
      if (typeof result?.then === 'function') Promise.resolve(result).catch(() => {});
      if (result === false || typeof result?.then === 'function') throw new Error('world requires synchronous publication');
    }
    if (target?.commitment) goals.record(c,target.commitment,response,effect);
    return { ...response, replayed: false };
  }

  function dispatch(ctx, raw, beforeCommit) {
    const c = trustedContext(ctx);
    const subjectKind = c.subjectKind ?? 'persona';
    if (raw && typeof raw === 'object' && text(raw.name)) {
      if (subjectKind === 'world_agent') {
        if (raw.name !== 'proposeEvent') {
          return rejected(toolDefinition(raw.name, 'persona') ? 'FORBIDDEN' : 'CAPABILITY_UNAVAILABLE');
        }
        if (!worldAgent || !worldAgent.isEnabled()) return rejected('CAPABILITY_UNAVAILABLE');
      } else {
        if (raw.name === 'proposeEvent') return rejected('FORBIDDEN');
        const handler=toolHandler(raw.name);
        if ((handler==='body' && !body) || (handler==='plan' && !plans) || (handler==='object' && !body) ||
            (handler==='social' && !social) || ((raw.name === 'recall' || raw.name === 'remember') && !memory)) {
          return rejected('CAPABILITY_UNAVAILABLE');
        }
      }
    }
    const v8=subjectKind==='persona' && c.perceptionV8;
    const v7=subjectKind==='persona' && (c.culinaryV7 || v8);
    const v6=subjectKind==='persona' && (c.ecologyV6 || v7);
    const v5=subjectKind==='persona' && c.bionicMemory;
    const v3=subjectKind==='persona' && c.lifeV3;
    const v2=subjectKind==='persona' && c.lifeV2;
    const v10=v8 && !!choices && allowsChoices(currentPolicy(person?.(c.personaId)),c,choices);
    const canHandoff=subjectKind==='persona' && !!handoff;
    const call = parseCall(raw, subjectKind, v2, v3, v5, v6, v7, v8, v10, canHandoff);
    if (!call || (c.originalPlan && call.name==='viewPlan' && call.args.pageRef)) {
      const knownDef = v8 ? lifeV8Definition(raw?.name) : v7 ? lifeV7Definition(raw?.name) : v6 ? lifeV6Definition(raw?.name) : v5 ? lifeV5Definition(raw?.name) : toolDefinition(raw?.name, subjectKind);
      return rejected(text(raw?.name) && !knownDef
        ? 'CAPABILITY_UNAVAILABLE' : 'INVALID_ARGUMENT');
    }
    const choice=v10 && isChoiceCall(call.name,call.args);
    const payload = canonicalDigest([call.name, call.args]);
    function check() {
      if (!allowed(c) || (choice && !allowsChoices(currentPolicy(person(c.personaId)),c,choices)))
        return { result: rejected('FORBIDDEN') };
      const key = businessKey(c, call.callId);
      const result = replay(c, key, payload);
      if (result) return { result };
      if (worldAgent?.backlogged()) return { result: rejected('NOT_AVAILABLE') };
      if (subjectKind === 'world_agent') {
        return { key, s: null, target: worldAgent.resolve(c, call) };
      }
      const s = scene(c);
      if (choice) {
        const resolved=s && !body?.sleeping(c) && choices.resolve(c,call);
        return {key,s,target:resolved ? {proposalTarget:resolved} : null};
      }
      const target=s && resolve(s,call);
      const linked=call.args.commitmentRef && call.name!=='rememberIntent';
      return {key,s,target:linked && !target?.rejected?goals?.associate(c,call,target):target};
    }
    const first = read(check);
    if (first.result) return first.result;
    if (first.target && !first.target.rejected) beforeCommit?.();
    return write(() => {
      if (!parseCall(call, subjectKind, v2, v3, v5, v6, v7, v8, v10, canHandoff)) return rejected('INVALID_ARGUMENT');
      const second = check();
      if (second.result) return second.result;
      const at = now();
      if (!(at < c.expiresAt)) return rejected('FORBIDDEN');
      const finalTarget = first.target?.rejected ? first.target : (first.target && second.target);
      return record(c, call, second.key, payload, second.s, finalTarget, at);
    });
  }

  function executePlan(grant) {
    return plans.settle(grant,(entry,goal,step=1)=>{
      if (worldAgent?.backlogged()) throw Error('ENVIRONMENT_PENDING');
      const c={...entry,worldInstanceId,leaseId:grant.lease,activityId:randomUUID(),
        attemptId:`due:${entry.revision}`,expiresAt:entry.untilMs};
      if (goals && !goals.permits(entry)) return false;
      const s=scene(c);
      if (!s || s.actor.place!==goal.from || s.actor.revision!==goal.positionRevision) return false;
      if (body?.snapshot(c).activity?.status==='active') return false;
      const target=s.destinations.find(p=>p.id===goal.to);
      if (!target) return false;
      const key=digest(['plan',entry.itemId,entry.revision,...(step===1?[]:[step])]);
      const out=record(c,{name:'move',callId:key},key,canonicalDigest(goal),s,target,now());
      return out;
    });
  }
  return { seed, context, snapshot, dispatch, lookup, executePlan };
}

// Called inside openTown's single writer transaction, before any pack-dependent DDL.
export function installWorldPack(db, worldInstanceId, requested, at, {SEASIDE_INSTANCE, SEASIDE_PACK, SEASIDE_DIGEST, validateWorldPack}) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  const exists = name => db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  const seeded = exists('world_seed') && db.prepare('SELECT 1 FROM world_seed').get();
  const prior = exists('world_pack_manifests');
  db.exec(`CREATE TABLE IF NOT EXISTS world_pack_manifests(
    worldInstanceId TEXT PRIMARY KEY, packId TEXT NOT NULL, packVersion TEXT NOT NULL,
    schemaVersion TEXT NOT NULL, digest TEXT NOT NULL, packJson TEXT NOT NULL, updatedAt INTEGER NOT NULL
  ) STRICT`);
  const rows = db.prepare('SELECT * FROM world_pack_manifests LIMIT 2').all();
  const record = rows[0];
  let pack = requested ?? SEASIDE_PACK;
  if (record) {
    if (!seeded || rows.length !== 1 || record.worldInstanceId !== worldInstanceId) throw Error('WORLD_PACK_CONFLICT');
    // Check bounded, validated data before canonicalizing. Only the expanded
    // snapshot may be persisted (not the bundled descriptor shorthand).
    let saved;
    try {
      saved = JSON.parse(record.packJson);
      pack = validateWorldPack(saved);
    } catch { throw Error('WORLD_PACK_CORRUPT'); }
    if (record.digest !== canonicalDigest(saved) || (pack === SEASIDE_PACK && record.digest !== SEASIDE_DIGEST)) throw Error('WORLD_PACK_CORRUPT');
    if (record.packId !== pack.id || record.schemaVersion !== pack.schema || record.packVersion !== pack.version ||
        (requested && record.digest !== canonicalDigest(requested))) throw Error('WORLD_PACK_CONFLICT');
  } else {
    if (prior || (seeded && pack !== SEASIDE_PACK)) throw Error('WORLD_PACK_CONFLICT');
    db.prepare(`INSERT INTO world_pack_manifests(worldInstanceId,packId,packVersion,schemaVersion,digest,packJson,updatedAt)
      VALUES(?,?,?,?,?,?,?)`).run(worldInstanceId,pack.id,pack.version,pack.schema,
      pack===SEASIDE_PACK ? SEASIDE_DIGEST : canonicalDigest(pack),JSON.stringify(pack),at);
  }
  if (worldInstanceId===SEASIDE_INSTANCE && pack!==SEASIDE_PACK) throw Error('WORLD_PACK_CONFLICT');
  bindWorldPack(db,pack);
  return pack;
}
