// Unified entity + traits rule engine (world_entities + entity_* capability tables).
import { randomUUID } from 'node:crypto';
import { digest, id } from './runtime.mjs';
import { isEnvironmentEnabled, evaluatePlaceEnvironment, evaluateEntityWetness, settleEntitySurface } from './environment-rules.mjs';
import { objectGrants } from './tool-catalog.mjs';
import {
  resolveDefId, getDef, isValidFixtureTemplate, defaultTagsFor,
} from './item-catalog.mjs';

const RULE = 1, MAX_DEPTH = 8;
export const OCCUPIABLE_TEMPLATES = new Set(['seat', 'bed', 'desk']);
const FACILITY_AFFORDANCES = {
  seat: ['sit'],
  planter: ['water'],
  bed: ['lie_down', 'get_up'],
  lamp: ['switch_on', 'switch_off'],
  desk: ['sit', 'stand'],
};
const defaultAffordances = t => FACILITY_AFFORDANCES[t] ?? [];
const defaultState = (t, s) => JSON.stringify(s ?? (t === 'lamp' ? { lit: true } : {}));
const valid = ok => { if (!ok) throw Error('INVALID_OBJECT_RULE'); };
const ensure = result => { if (result.changes !== 1) throw Error('OBJECT_FENCE'); };
const fields = new Set(['id', 'defId', 'name', 'shape', 'placeId', 'inside', 'holder', 'capacity', 'opened', 'fixed', 'owner', 'users', 'water', 'rule', 'transparent']);

const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const validOriginEvent = (db, entityId, sourceEvent) => {
  if (sourceEvent === digest(['seed', entityId, RULE]) || sourceEvent === digest(['I11', entityId, RULE])) return true;
  if (typeof sourceEvent === 'string' && sourceEvent.startsWith('env:')) return true;
  if (hasTable(db, 'facts')) {
    return !!db.prepare("SELECT 1 FROM facts WHERE eventId=? AND kind IN ('environment.applied','object.changed')").get(sourceEvent);
  }
  return false;
};

function createUnifiedSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS world_entities(
      id TEXT PRIMARY KEY,
      defId TEXT NOT NULL,
      name TEXT NOT NULL,
      rule INTEGER NOT NULL DEFAULT 1,
      fixed INTEGER NOT NULL DEFAULT 0 CHECK(fixed IN (0, 1)),
      owner TEXT REFERENCES world_actors,
      users TEXT NOT NULL DEFAULT '[]',
      placeId TEXT REFERENCES world_places,
      holderId TEXT REFERENCES world_actors,
      parentId TEXT REFERENCES world_entities DEFERRABLE INITIALLY DEFERRED,
      state TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
      CHECK((placeId IS NOT NULL) + (holderId IS NOT NULL) + (parentId IS NOT NULL) <= 1),
      CHECK(parentId IS NOT id),
      CHECK(fixed = 0 OR placeId IS NOT NULL)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS entities_place ON world_entities(placeId, id) WHERE placeId IS NOT NULL;
    CREATE INDEX IF NOT EXISTS entities_holder ON world_entities(holderId, id) WHERE holderId IS NOT NULL;
    CREATE INDEX IF NOT EXISTS entities_parent ON world_entities(parentId, id) WHERE parentId IS NOT NULL;

    CREATE TABLE IF NOT EXISTS entity_containers(
      entityId TEXT PRIMARY KEY REFERENCES world_entities,
      capacity INTEGER NOT NULL CHECK(capacity BETWEEN 0 AND 64),
      opened INTEGER NOT NULL DEFAULT 0 CHECK(opened IN (0, 1)),
      transparent INTEGER NOT NULL DEFAULT 0 CHECK(transparent IN (0, 1)),
      acceptTags TEXT
    ) STRICT;

    CREATE TABLE IF NOT EXISTS entity_fixtures(
      entityId TEXT PRIMARY KEY REFERENCES world_entities,
      template TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 16),
      affordances TEXT NOT NULL DEFAULT '[]',
      source TEXT NOT NULL DEFAULT 'seed'
    ) STRICT;

    CREATE TABLE IF NOT EXISTS entity_occupancy(
      entityId TEXT NOT NULL REFERENCES world_entities,
      personaId TEXT NOT NULL REFERENCES world_actors,
      receiptId TEXT NOT NULL,
      activityId TEXT,
      since INTEGER NOT NULL,
      PRIMARY KEY(entityId, personaId)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS entity_transient_occupancy(
      entityId TEXT PRIMARY KEY REFERENCES world_entities,
      personaId TEXT NOT NULL,
      receiptId TEXT NOT NULL,
      untilMs INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS entity_consumables(
      entityId TEXT PRIMARY KEY REFERENCES world_entities,
      kind TEXT NOT NULL,
      rule INTEGER NOT NULL DEFAULT 1,
      total INTEGER NOT NULL CHECK(total >= 0),
      portions INTEGER NOT NULL CHECK(portions BETWEEN 0 AND total),
      tags TEXT NOT NULL DEFAULT '[]',
      recovery INTEGER,
      quality TEXT,
      flavor TEXT,
      sensation TEXT,
      temperatureDelta INTEGER
    ) STRICT;

    CREATE TABLE IF NOT EXISTS entity_readables(
      entityId TEXT PRIMARY KEY REFERENCES world_entities,
      rule INTEGER NOT NULL DEFAULT 1,
      total INTEGER NOT NULL CHECK(total > 0),
      contentRevision INTEGER NOT NULL CHECK(contentRevision > 0)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS entity_origins(
      entityId TEXT PRIMARY KEY REFERENCES world_entities,
      sourceEvent TEXT UNIQUE NOT NULL,
      rule INTEGER NOT NULL,
      at INTEGER NOT NULL,
      definitionDigest TEXT NOT NULL,
      initialPortions INTEGER NOT NULL CHECK(initialPortions >= 0)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS entity_portions(
      batch TEXT NOT NULL REFERENCES entity_origins(entityId),
      ordinal INTEGER NOT NULL CHECK(ordinal >= 1),
      vesselId TEXT REFERENCES world_entities,
      consumedBy TEXT UNIQUE,
      revision INTEGER NOT NULL CHECK(revision > 0),
      CHECK((vesselId IS NULL) <> (consumedBy IS NULL)),
      PRIMARY KEY(batch, ordinal)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS entity_portions_in ON entity_portions(vesselId, batch, ordinal);

    CREATE TABLE IF NOT EXISTS world_plant_states(
      itemId TEXT PRIMARY KEY REFERENCES world_entities(id),
      hydrated INTEGER NOT NULL DEFAULT 0 CHECK(hydrated IN (0, 1)),
      waterUnits INTEGER NOT NULL DEFAULT 0 CHECK(waterUnits >= 0),
      lastWateredAt INTEGER,
      lastSourceId TEXT,
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
    ) STRICT;
  `);
  if (hasTable(db, 'people')) {
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS entity_revoke AFTER UPDATE OF enabled,permissionVersion,runtimeGeneration ON people
      WHEN NEW.enabled=0 OR NEW.permissionVersion<>OLD.permissionVersion OR NEW.runtimeGeneration<>OLD.runtimeGeneration
      BEGIN DELETE FROM entity_occupancy WHERE personaId=OLD.personaId; END;
    `);
  }
}

function migrateLegacyTablesToEntities(db) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  createUnifiedSchema(db);

  const hasItems = hasTable(db, 'world_items');
  const hasMatItems = hasTable(db, 'mat_items');
  const hasObjects = hasTable(db, 'world_objects');
  const hasFacilities = hasTable(db, 'world_facilities');
  const hasBuilds = hasTable(db, 'town_builds');

  if (hasItems) {
    const matMap = new Map();
    if (hasMatItems) {
      for (const m of db.prepare('SELECT * FROM mat_items').all()) matMap.set(m.itemId, m);
    }
    const seenIds = new Set();
    for (const w of db.prepare('SELECT * FROM world_items ORDER BY rowid ASC').all()) {
      seenIds.add(w.id);
      const m = matMap.get(w.id);
      const defId = resolveDefId({ id: w.id, kind: m?.kind, name: w.name });
      db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,?,?,?,0,NULL,'[]',?,?,NULL,'{}',?)`)
        .run(w.id, defId, w.name, m?.rule ?? RULE, w.place ?? null, w.holder ?? null, w.revision);
      if (m) {
        if (m.kind === 'book') {
          db.prepare('INSERT INTO entity_readables(entityId,rule,total,contentRevision) VALUES(?,?,?,?)')
            .run(w.id, m.rule, m.total, m.contentRevision ?? 1);
        } else {
          db.prepare('INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,?,?)')
            .run(w.id, m.kind, m.rule, m.total, m.portions, JSON.stringify(defaultTagsFor(defId)));
        }
      }
    }
    // Preserve depleted/archived mat_items rows so mat_activities / mat_pages / mat_cursors keep 100% FK integrity.
    for (const [itemId, m] of matMap.entries()) {
      if (seenIds.has(itemId)) continue;
      const buildRow = hasBuilds ? db.prepare('SELECT name FROM town_builds WHERE objectId=?').get(itemId) : null;
      const fallbackName = buildRow?.name ?? (m.kind === 'water' ? '已用完的水' : m.kind === 'food' ? '已吃完的食物' : '已耗尽物品');
      const defId = resolveDefId({ id: itemId, kind: m.kind, name: fallbackName });
      db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,?,?,?,0,NULL,'[]',NULL,NULL,NULL,'{}',1)`)
        .run(itemId, defId, fallbackName, m.rule);
      if (m.kind === 'book') {
        db.prepare('INSERT INTO entity_readables(entityId,rule,total,contentRevision) VALUES(?,?,?,?)')
          .run(itemId, m.rule, m.total, m.contentRevision ?? 1);
      } else {
        db.prepare('INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,?,?)')
          .run(itemId, m.kind, m.rule, m.total, m.portions, JSON.stringify(defaultTagsFor(defId)));
      }
    }
  }

  if (hasObjects) {
    const hasOrigins = hasTable(db, 'object_origins');
    const hasPortions = hasTable(db, 'object_portions');
    const hasOcc = hasTable(db, 'object_occupancy');
    for (const o of db.prepare('SELECT * FROM world_objects ORDER BY rowid ASC').all()) {
      const defId = resolveDefId({ id: o.id, shape: o.shape, name: o.name });
      db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,?,?,?,?,?,?,?,?,?,'{}',?)`)
        .run(o.id, defId, o.name, o.rule, o.fixed, o.owner ?? null, o.users, o.place ?? null, o.holder ?? null, o.inside ?? null, o.revision);
      if (o.shape === 'panel' || o.shape === 'storage') {
        db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,?,?,?)')
          .run(o.id, o.capacity, o.opened, o.transparent ?? 0, o.shape === 'panel' ? '[]' : null);
      } else if (o.shape === 'vessel') {
        const currentPortions = hasPortions
          ? db.prepare('SELECT count(*) n FROM object_portions WHERE vessel=?').get(o.id).n
          : 0;
        db.prepare('INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,?,?)')
          .run(o.id, 'water', o.rule, o.capacity, Math.min(o.capacity, currentPortions), JSON.stringify(defaultTagsFor(defId)));
      }
    }
    if (hasOrigins) {
      db.exec(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions)
        SELECT id,sourceEvent,rule,at,definitionDigest,initialWater FROM object_origins ORDER BY rowid ASC`);
    }
    if (hasPortions) {
      db.exec(`INSERT INTO entity_portions(batch,ordinal,vesselId,consumedBy,revision)
        SELECT batch,ordinal,vessel,consumedBy,revision FROM object_portions ORDER BY rowid ASC`);
    }
    if (hasOcc) {
      db.exec(`INSERT INTO entity_transient_occupancy(entityId,personaId,receiptId,untilMs)
        SELECT id,personaId,receiptId,untilMs FROM object_occupancy ORDER BY rowid ASC`);
    }
  }

  if (hasFacilities) {
    const wfCols = new Set(db.prepare('PRAGMA table_info(world_facilities)').all().map(r => r.name));
    const hasState = wfCols.has('state');
    for (const f of db.prepare('SELECT * FROM world_facilities ORDER BY rowid ASC').all()) {
      const defId = resolveDefId({ id: f.id, template: f.template, name: f.name });
      const stateVal = hasState && f.state ? f.state : defaultState(f.template);
      db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,?,?, ?,1,NULL,'[]',?,NULL,NULL,?,?)`)
        .run(f.id, defId, f.name, f.rule, f.placeId, stateVal, f.revision);
      db.prepare('INSERT INTO entity_fixtures(entityId,template,capacity,affordances,source) VALUES(?,?,?,?,?)')
        .run(f.id, f.template, f.capacity, f.affordances, f.source);
      if (f.template === 'shelf') {
        db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,1,0,?)')
          .run(f.id, f.capacity, '["book"]');
      }
    }
    if (hasTable(db, 'facility_occupancy')) {
      db.exec(`INSERT INTO entity_occupancy(entityId,personaId,receiptId,activityId,since)
        SELECT facilityId,personaId,receiptId,activityId,since FROM facility_occupancy ORDER BY rowid ASC`);
    }
  }

  // Rebuild world_plant_states so itemId references world_entities(id)
  if (hasTable(db, 'world_plant_states')) {
    const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='world_plant_states'").get()?.sql ?? '';
    if (!schema.includes('world_entities')) {
      db.exec(`DROP TABLE IF EXISTS temp.wps_bak;
        CREATE TEMP TABLE wps_bak AS SELECT itemId,hydrated,waterUnits,lastWateredAt,lastSourceId,revision FROM world_plant_states ORDER BY rowid ASC;
        DROP TABLE world_plant_states;
        CREATE TABLE world_plant_states(
          itemId TEXT PRIMARY KEY REFERENCES world_entities(id),
          hydrated INTEGER NOT NULL DEFAULT 0 CHECK(hydrated IN (0, 1)),
          waterUnits INTEGER NOT NULL DEFAULT 0 CHECK(waterUnits >= 0),
          lastWateredAt INTEGER,
          lastSourceId TEXT,
          revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
        ) STRICT;
        INSERT INTO world_plant_states(itemId,hydrated,waterUnits,lastWateredAt,lastSourceId,revision)
          SELECT itemId,hydrated,waterUnits,lastWateredAt,lastSourceId,revision FROM temp.wps_bak ORDER BY rowid ASC;
        DROP TABLE temp.wps_bak;`);
    }
  }

  // Rebuild world_sight_vias so objectId references world_entities(id)
  if (hasTable(db, 'world_sight_vias')) {
    const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='world_sight_vias'").get()?.sql ?? '';
    if (!schema.includes('world_entities')) {
      db.exec(`DROP TABLE IF EXISTS temp.wsv_bak;
        CREATE TEMP TABLE wsv_bak AS SELECT sightId,placeId,objectId FROM world_sight_vias ORDER BY rowid ASC;
        DROP TABLE world_sight_vias;
        CREATE TABLE world_sight_vias(
          sightId TEXT NOT NULL REFERENCES world_sights,
          placeId TEXT NOT NULL REFERENCES world_places,
          objectId TEXT NOT NULL REFERENCES world_entities(id),
          PRIMARY KEY(sightId, placeId, objectId)
        ) STRICT;
        INSERT INTO world_sight_vias(sightId,placeId,objectId)
          SELECT sightId,placeId,objectId FROM temp.wsv_bak ORDER BY rowid ASC;
        DROP TABLE temp.wsv_bak;`);
    }
  }

  // Rebuild mat_pages, mat_cursors, mat_activities to reference world_entities(id) instead of mat_items
  if (hasTable(db, 'mat_pages')) {
    const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='mat_pages'").get()?.sql ?? '';
    if (!schema.includes('world_entities')) {
      db.exec(`DROP TABLE IF EXISTS temp.mp_bak;
        CREATE TEMP TABLE mp_bak AS SELECT itemId,contentRevision,page,body,checksum FROM mat_pages ORDER BY rowid ASC;
        DROP TABLE mat_pages;
        CREATE TABLE mat_pages(itemId TEXT REFERENCES world_entities(id), contentRevision INTEGER,
          page INTEGER, body TEXT NOT NULL, checksum TEXT NOT NULL, PRIMARY KEY(itemId,contentRevision,page)) STRICT;
        INSERT INTO mat_pages SELECT itemId,contentRevision,page,body,checksum FROM temp.mp_bak ORDER BY rowid ASC;
        DROP TABLE temp.mp_bak;`);
    }
  }

  if (hasTable(db, 'mat_cursors')) {
    const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='mat_cursors'").get()?.sql ?? '';
    if (!schema.includes('world_entities')) {
      db.exec(`DROP TABLE IF EXISTS temp.mc_bak;
        CREATE TEMP TABLE mc_bak AS SELECT personaId,itemId,contentRevision,progress FROM mat_cursors ORDER BY rowid ASC;
        DROP TABLE mat_cursors;
        CREATE TABLE mat_cursors(personaId TEXT REFERENCES world_actors, itemId TEXT REFERENCES world_entities(id),
          contentRevision INTEGER NOT NULL, progress INTEGER NOT NULL, PRIMARY KEY(personaId,itemId)) STRICT;
        INSERT INTO mat_cursors SELECT personaId,itemId,contentRevision,progress FROM temp.mc_bak ORDER BY rowid ASC;
        DROP TABLE temp.mc_bak;`);
    }
  }

  if (hasTable(db, 'mat_activities')) {
    const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='mat_activities'").get()?.sql ?? '';
    if (!schema.includes('world_entities')) {
      const openIdx = db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND name='mat_open'").get()?.sql;
      const hasFocus = hasTable(db, 'mat_focus_targets');
      const hasChoices = hasTable(db, 'mat_choices');
      const hasGrants = hasTable(db, 'mat_grants');
      const hasCarries = hasTable(db, 'mat_activity_carries');
      if (hasFocus) db.exec('DROP TABLE IF EXISTS temp.mft_bak; CREATE TEMP TABLE mft_bak AS SELECT * FROM mat_focus_targets ORDER BY rowid ASC; DELETE FROM mat_focus_targets;');
      if (hasChoices) db.exec('DROP TABLE IF EXISTS temp.mch_bak; CREATE TEMP TABLE mch_bak AS SELECT * FROM mat_choices ORDER BY rowid ASC; DELETE FROM mat_choices;');
      if (hasGrants) db.exec('DROP TABLE IF EXISTS temp.mgr_bak; CREATE TEMP TABLE mgr_bak AS SELECT * FROM mat_grants ORDER BY rowid ASC; DELETE FROM mat_grants;');
      if (hasCarries) db.exec('DROP TABLE IF EXISTS temp.mca_bak; CREATE TEMP TABLE mca_bak AS SELECT * FROM mat_activity_carries ORDER BY rowid ASC; DELETE FROM mat_activity_carries;');
      db.exec(`DROP TABLE IF EXISTS temp.ma_bak;
        CREATE TEMP TABLE ma_bak AS SELECT * FROM mat_activities ORDER BY rowid ASC;
        DROP TABLE mat_activities;
        CREATE TABLE mat_activities(activityId TEXT PRIMARY KEY, personaId TEXT NOT NULL REFERENCES world_actors,
          action TEXT NOT NULL, itemId TEXT REFERENCES world_entities(id), contentRevision INTEGER, rule INTEGER NOT NULL,
          permissionVersion INTEGER NOT NULL, runtimeGeneration INTEGER NOT NULL,
          status TEXT NOT NULL, stage TEXT NOT NULL, reasonCode TEXT, revision INTEGER NOT NULL,
          generation INTEGER NOT NULL, progress INTEGER NOT NULL, total INTEGER NOT NULL,
          place TEXT NOT NULL, actorRevision INTEGER NOT NULL, lightRevision INTEGER NOT NULL, itemRevision INTEGER,
          since INTEGER NOT NULL, due INTEGER, attempts INTEGER NOT NULL DEFAULT 0, lease TEXT, untilMs INTEGER NOT NULL DEFAULT 0) STRICT;
        CREATE INDEX mat_due ON mat_activities(due,activityId) WHERE status='active';
        CREATE INDEX mat_here ON mat_activities(place,action,status);
        CREATE INDEX mat_person ON mat_activities(personaId);
        CREATE UNIQUE INDEX mat_reading ON mat_activities(personaId) WHERE action='read' AND status IN ('active','paused');
        INSERT INTO mat_activities SELECT * FROM temp.ma_bak ORDER BY rowid ASC;
        DROP TABLE temp.ma_bak;`);
      if (openIdx) db.exec(openIdx);
      if (hasFocus) db.exec('INSERT INTO mat_focus_targets SELECT * FROM temp.mft_bak ORDER BY rowid ASC; DROP TABLE temp.mft_bak;');
      if (hasChoices) db.exec('INSERT INTO mat_choices SELECT * FROM temp.mch_bak ORDER BY rowid ASC; DROP TABLE temp.mch_bak;');
      if (hasGrants) db.exec('INSERT INTO mat_grants SELECT * FROM temp.mgr_bak ORDER BY rowid ASC; DROP TABLE temp.mgr_bak;');
      if (hasCarries) db.exec('INSERT INTO mat_activity_carries SELECT * FROM temp.mca_bak ORDER BY rowid ASC; DROP TABLE temp.mca_bak;');
    }
  }

  db.exec(`
    DROP TRIGGER IF EXISTS facility_revoke;
    DROP TABLE IF EXISTS facility_occupancy;
    DROP TABLE IF EXISTS world_facilities;
    DROP TABLE IF EXISTS object_occupancy;
    DROP TABLE IF EXISTS object_portions;
    DROP TABLE IF EXISTS object_origins;
    DROP TABLE IF EXISTS world_objects;
    DROP TABLE IF EXISTS mat_items;
    DROP TABLE IF EXISTS world_items;
  `);

  if (db.prepare('PRAGMA foreign_key_check').get()) throw Error('OBJECT_FENCE');
}

export function ensureEntityTables(db) {
  const hasEntities = hasTable(db, 'world_entities');
  const hasLegacy = ['world_items', 'world_objects', 'world_facilities', 'mat_items']
    .some(name => hasTable(db, name));
  if (!hasEntities && hasLegacy) {
    migrateLegacyTablesToEntities(db);
    return;
  }
  createUnifiedSchema(db);
}

export const ensureObjectTables = ensureEntityTables;

// Only top-level direct placements on the floor count against per-place floor quota.
// Contained entities (parentId IS NOT NULL) do NOT occupy floor slots.
export function floorCount(db, place) {
  if (hasTable(db, 'world_entities')) {
    return db.prepare('SELECT count(*) n FROM world_entities WHERE placeId=?').get(place).n;
  }
  const hasFac = hasTable(db, 'world_facilities');
  const fac = hasFac ? db.prepare('SELECT count(*) n FROM world_facilities WHERE placeId=?').get(place).n : 0;
  return db.prepare('SELECT (SELECT count(*) FROM world_items WHERE place=?)+(SELECT count(*) FROM world_objects WHERE place=?) n')
    .get(place, place).n + fac;
}

export function handCount(db, personaId) {
  return db.prepare('SELECT count(*) n FROM world_entities WHERE holderId=?').get(personaId).n;
}

export function entityById(db, entityId) {
  if (!hasTable(db, 'world_entities')) return null;
  const e = db.prepare(`SELECT e.*, ef.template, ef.capacity AS facCapacity, ef.affordances, ef.source,
      ec.capacity AS containerCapacity, ec.opened, ec.transparent, ec.acceptTags
    FROM world_entities e
    LEFT JOIN entity_fixtures ef ON ef.entityId=e.id
    LEFT JOIN entity_containers ec ON ec.entityId=e.id
    WHERE e.id=?`).get(entityId);
  if (!e) return null;
  const occupied = e.template
    ? (e.template === 'shelf'
      ? db.prepare('SELECT count(*) n FROM world_entities WHERE parentId=?').get(entityId).n
      : db.prepare('SELECT count(*) n FROM entity_occupancy WHERE entityId=?').get(entityId).n)
    : (e.containerCapacity != null ? db.prepare('SELECT count(*) n FROM world_entities WHERE parentId=?').get(entityId).n : 0);
  return {
    ...e,
    capacity: e.facCapacity ?? e.containerCapacity ?? 0,
    occupied,
    affordances: e.affordances ? JSON.parse(e.affordances) : [],
    state: e.state ? JSON.parse(e.state) : {},
  };
}

export function facilityById(db, facilityId) {
  if (!hasTable(db, 'world_entities') || !hasTable(db, 'entity_fixtures')) return null;
  const f = db.prepare(`SELECT e.id,e.defId,e.name,e.placeId,e.rule,e.state,e.revision,
      ef.template,ef.capacity,ef.affordances,ef.source
    FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.id=?`).get(facilityId);
  if (!f) return null;
  const occupied = f.template === 'shelf'
    ? db.prepare('SELECT count(*) n FROM world_entities WHERE parentId=?').get(facilityId).n
    : db.prepare('SELECT count(*) n FROM entity_occupancy WHERE entityId=?').get(facilityId).n;
  return { ...f, occupied, affordances: JSON.parse(f.affordances), state: f.state ? JSON.parse(f.state) : {} };
}

export function acquireFacilityOccupancy(db, { facilityId, personaId, receiptId, activityId = null, since }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  const f = db.prepare(`SELECT e.id,ef.template,ef.capacity FROM world_entities e
    JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.id=?`).get(facilityId);
  if (!f || !OCCUPIABLE_TEMPLATES.has(f.template)) throw Error('NOT_AVAILABLE');
  if (db.prepare('SELECT 1 FROM entity_occupancy WHERE personaId=? AND entityId<>?').get(personaId, facilityId)) throw Error('NOT_AVAILABLE');
  const existing = db.prepare('SELECT * FROM entity_occupancy WHERE entityId=? AND personaId=?').get(facilityId, personaId);
  if (existing) {
    if (!activityId) throw Error('NOT_AVAILABLE');
    db.prepare('UPDATE entity_occupancy SET activityId=? WHERE entityId=? AND personaId=?').run(activityId, facilityId, personaId);
    return;
  }
  const occupied = db.prepare('SELECT count(*) n FROM entity_occupancy WHERE entityId=?').get(facilityId).n;
  if (occupied >= f.capacity) throw Error('NOT_AVAILABLE');
  ensure(db.prepare('INSERT INTO entity_occupancy(entityId,personaId,receiptId,activityId,since) VALUES(?,?,?,?,?)')
    .run(facilityId, personaId, receiptId, activityId, since));
}

export function bindFacilityActivity(db, { personaId, activityId }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if (!hasTable(db, 'entity_occupancy')) return 0;
  return db.prepare('UPDATE entity_occupancy SET activityId=? WHERE personaId=? AND activityId IS NULL').run(activityId, personaId).changes;
}

export function releaseFacilityOccupancy(db, { personaId, activityId, facilityId }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if (!hasTable(db, 'entity_occupancy')) return 0;
  if (activityId) return db.prepare('DELETE FROM entity_occupancy WHERE activityId=?').run(activityId).changes;
  if (facilityId && personaId) return db.prepare('DELETE FROM entity_occupancy WHERE entityId=? AND personaId=?').run(facilityId, personaId).changes;
  if (personaId) return db.prepare('DELETE FROM entity_occupancy WHERE personaId=?').run(personaId).changes;
  return 0;
}

export function spawnWorldEntity(db, { id: givenId, defId, name, placeId, sourceEvent, at, consumable, limit = 64 }) {
  valid(db.isTransaction && typeof defId === 'string' && typeof placeId === 'string' &&
    typeof sourceEvent === 'string' && sourceEvent.length > 0 && Number.isSafeInteger(at));
  ensureEntityTables(db);
  const def = getDef(defId);
  valid(!!def && !!db.prepare('SELECT 1 FROM world_places WHERE id=?').get(placeId));
  valid(floorCount(db, placeId) < limit);
  const entityId = givenId ?? randomUUID();
  valid(id(entityId) && !db.prepare('SELECT 1 FROM world_entities WHERE id=?').get(entityId));
  const entityName = name ?? def.defaultName;
  valid(typeof entityName === 'string' && !!entityName.trim() && entityName.length <= 64 && entityName.isWellFormed() && !entityName.includes('\0'));
  const tags = defaultTagsFor(defId);
  const consSpec = consumable !== undefined
    ? consumable
    : (def.consumable ? { kind: def.consumable.kind, total: 1, portions: 1 } : null);
  const initialPortions = consSpec ? consSpec.portions : 0;
  ensure(db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
    VALUES(?,?,?,1,?,NULL,'[]',?,NULL,NULL,'{}',1)`)
    .run(entityId, defId, entityName, +(def.fixed === true), placeId));
  if (consSpec) {
    ensure(db.prepare(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,?,?)`)
      .run(entityId, consSpec.kind, RULE, consSpec.total, consSpec.portions, JSON.stringify(tags)));
  }
  ensure(db.prepare(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,?,?,?,?)`)
    .run(entityId, sourceEvent, RULE, at, digest({ defId, name: entityName, placeId, sourceEvent, at }), initialPortions));
  if (isEnvironmentEnabled(db)) {
    settleEntitySurface(db, entityId, at);
  }
  return { id: entityId, defId, name: entityName, placeId, consumable: consSpec };
}

export function ensureTransparentObjects(db, objects = []) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  for (const o of objects) {
    if (o?.transparent === true) {
      db.prepare(`UPDATE entity_containers SET transparent=1 WHERE entityId=? AND capacity=0 AND acceptTags='[]' AND transparent=0`).run(o.id);
    }
  }
}

export function seedFacilities(db, facilities = [], idempotent = false, limit = 64) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  if (!Array.isArray(facilities)) throw Error('INVALID_OBJECT_RULE');
  for (const f of facilities) {
    valid(f && typeof f === 'object' && id(f.id) && typeof f.name === 'string' && !!f.name.trim() && f.name.length <= 64 &&
      isValidFixtureTemplate(f.template) && !!db.prepare('SELECT 1 FROM world_places WHERE id=?').get(f.placeId));
    const capacity = f.capacity ?? 1;
    valid(Number.isSafeInteger(capacity) && capacity >= 1 && capacity <= 16);
    const affordances = f.affordances ?? defaultAffordances(f.template);
    valid(Array.isArray(affordances) && affordances.length <= 8 && affordances.every(a => typeof a === 'string' && a.trim()));
    valid(f.state === undefined || (f.state && typeof f.state === 'object' && !Array.isArray(f.state) && JSON.stringify(f.state).length <= 1024));
    const state = defaultState(f.template, f.state);
    const defId = resolveDefId({ id: f.id, defId: f.defId, template: f.template, name: f.name });
    if (idempotent) {
      const prior = db.prepare(`SELECT e.*,ef.template,ef.capacity,ef.affordances,ef.source FROM world_entities e
        JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.id=?`).get(f.id);
      if (prior) {
        valid(prior.template === f.template && prior.placeId === f.placeId && prior.capacity === capacity && prior.name === f.name &&
          prior.affordances === JSON.stringify(affordances) && prior.source === 'seed' && prior.rule === 1);
        continue;
      }
    }
    valid(!db.prepare('SELECT 1 FROM world_entities WHERE id=?').get(f.id));
    valid(floorCount(db, f.placeId) < limit);
    ensure(db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES(?,?,?,1,1,NULL,'[]',?,NULL,NULL,?,1)`).run(f.id, defId, f.name, f.placeId, state));
    ensure(db.prepare("INSERT INTO entity_fixtures(entityId,template,capacity,affordances,source) VALUES(?,?,?,?,'seed')")
      .run(f.id, f.template, capacity, JSON.stringify(affordances)));
    if (f.template === 'shelf') {
      ensure(db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,1,0,?)')
        .run(f.id, capacity, '["book"]'));
    }
    if (f.template === 'planter') {
      db.prepare('INSERT OR IGNORE INTO world_plant_states VALUES(?,0,0,NULL,NULL,1)').run(f.id);
    }
  }
}

export function seedPlantStates(db, items = [], idempotent = false) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (item && (item.id === 'plant' || item.template === 'planter' || item.defId === 'herb.mint_plant' || item.defId === 'fixture.planter')) {
      if (idempotent) db.prepare('INSERT OR IGNORE INTO world_plant_states VALUES(?,0,0,NULL,NULL,1)').run(item.id);
      else ensure(db.prepare('INSERT INTO world_plant_states VALUES(?,0,0,NULL,NULL,1)').run(item.id));
    }
  }
}

export function buildFacility(db, { id: facId, defId: givenDefId, name, placeId, template, capacity = 1, source = 'I11', limit = 64 }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  valid(id(facId) && isValidFixtureTemplate(template) && Number.isSafeInteger(capacity) && capacity >= 1 && capacity <= 16);
  if (floorCount(db, placeId) >= limit) throw Error('NOT_AVAILABLE');
  const defId = resolveDefId({ defId: givenDefId, template, name });
  const affordances = defaultAffordances(template);
  const state = defaultState(template);
  ensure(db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
    VALUES(?,?,?,1,1,NULL,'[]',?,NULL,NULL,?,1)`).run(facId, defId, name, placeId, state));
  ensure(db.prepare('INSERT INTO entity_fixtures(entityId,template,capacity,affordances,source) VALUES(?,?,?,?,?)')
    .run(facId, template, capacity, JSON.stringify(affordances), source));
  if (template === 'shelf') {
    ensure(db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,1,0,?)')
      .run(facId, capacity, '["book"]'));
  }
  if (template === 'planter') ensure(db.prepare('INSERT INTO world_plant_states VALUES(?,0,0,NULL,NULL,1)').run(facId));
}

export function buildObject(db, { id: objId, defId: givenDefId, name, placeId, shape, capacity = 0, transparent = false, fixed = false, at, source = 'I11', limit = 64 }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  if (floorCount(db, placeId) >= limit) throw Error('NOT_AVAILABLE');
  const bin = shape === 'vessel' || shape === 'storage';
  valid(id(objId) && ['panel', 'storage', 'vessel', 'solid'].includes(shape) && (bin ? capacity > 0 && capacity <= 64 : capacity === 0));
  const defId = resolveDefId({ defId: givenDefId, shape, name });
  ensure(db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
    VALUES(?,?,?,1,?,NULL,'[]',?,NULL,NULL,'{}',1)`).run(objId, defId, name, +fixed, placeId));
  if (shape === 'panel' || shape === 'storage') {
    ensure(db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,0,?,?)')
      .run(objId, capacity, +!!(transparent && shape === 'panel'), shape === 'panel' ? '[]' : null));
  } else if (shape === 'vessel') {
    ensure(db.prepare('INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,0,?)')
      .run(objId, 'water', RULE, capacity, JSON.stringify(defaultTagsFor(defId))));
  }
  ensure(db.prepare('INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,?,?,?,0)')
    .run(objId, digest([source, objId, RULE]), RULE, at, digest({ id: objId, name, shape, placeId, capacity, transparent, source })));
}

function shapeOfEntity(row) {
  if (row.containerCapacity != null) {
    return (row.containerCapacity === 0 && row.acceptTags === '[]') ? 'panel' : 'storage';
  }
  if (row.originSourceEvent != null || getDef(row.defId)?.category === 'vessel') return 'vessel';
  return getDef(row.defId)?.category === 'solid' ? 'solid' : null;
}

function objectEvidence(db) {
  const stock = db.prepare('SELECT count(*) n FROM entity_portions WHERE vesselId=?');
  const originById = db.prepare('SELECT rule,sourceEvent,initialPortions FROM entity_origins WHERE entityId=?');
  const batchById = db.prepare('SELECT count(*) n,coalesce(max(ordinal),0) last FROM entity_portions WHERE batch=?');
  const units = key => stock.get(key).n;
  function supported(e) {
    if (e.rule !== RULE) return false;
    const origin = originById.get(e.id);
    const isVessel = e.consumableKind === 'water' && (origin != null || getDef(e.defId)?.category === 'vessel');
    if (!origin && !isVessel) return true;
    if (!origin || origin.rule !== RULE || !validOriginEvent(db, e.id, origin.sourceEvent)) return false;
    if (!isVessel) {
      if (e.consumableKind != null) return origin.initialPortions >= 0 && origin.initialPortions <= (e.consumableTotal ?? 0);
      return origin.initialPortions === 0;
    }
    const batch = batchById.get(e.id);
    const cap = e.consumableTotal ?? 0;
    return batch.n === origin.initialPortions && batch.last === origin.initialPortions &&
      units(e.id) <= cap && (e.consumablePortions ?? 0) === units(e.id);
  }
  return { units, supported };
}

function containerProjection(db, entityId) {
  const occupied = db.prepare('SELECT count(*) n FROM world_entities WHERE parentId=?').get(entityId).n;
  const contents = db.prepare(`SELECT id,defId,name FROM world_entities
    WHERE parentId=? AND owner IS NULL AND users='[]' ORDER BY id`).all(entityId)
    .map(c => ({ id: c.id, defId: c.defId, name: c.name }));
  return { occupied, contents };
}

export function publicFacilities(db) {
  if (!hasTable(db, 'world_entities') || !hasTable(db, 'entity_fixtures')) return [];
  const hasSocial = hasTable(db, 'social_actors') && hasTable(db, 'social_actor_state') && hasTable(db, 'people');
  const occByFac = new Map();
  if (hasSocial) {
    for (const row of db.prepare(`SELECT o.entityId,d.displayName FROM entity_occupancy o
      JOIN world_entities e ON e.id=o.entityId
      JOIN town_public_places p ON p.id=e.placeId AND p.lit=1
      JOIN world_actors a ON a.id=o.personaId AND a.place=e.placeId
      JOIN people u ON u.personaId=a.id AND u.enabled=1
      JOIN social_actors d ON d.personaId=a.id
      JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
      ORDER BY o.since,o.personaId`).all()) {
      let arr = occByFac.get(row.entityId);
      if (!arr) occByFac.set(row.entityId, arr = []);
      arr.push(row.displayName);
    }
  }
  return db.prepare(`SELECT e.id,e.defId,e.name,e.placeId,e.owner,e.users,e.state,
      ef.template,ef.capacity,ef.affordances,
      ec.capacity AS containerCapacity,ec.opened,ec.acceptTags,
      p.name AS placeName,b.texture,
      (SELECT count(*) FROM entity_occupancy o WHERE o.entityId=e.id) AS occCount,
      ps.hydrated,ps.waterUnits
    FROM world_entities e
    JOIN entity_fixtures ef ON ef.entityId=e.id
    JOIN town_public_places p ON p.id=e.placeId AND p.lit=1
    LEFT JOIN entity_containers ec ON ec.entityId=e.id
    LEFT JOIN town_builds b ON b.objectId=e.id
    LEFT JOIN world_plant_states ps ON ps.itemId=e.id
    WHERE e.owner IS NULL AND e.users='[]' AND e.holderId IS NULL AND e.parentId IS NULL
    ORDER BY e.placeId,e.id`).all()
    .map(r => {
      const isContainer = r.containerCapacity != null && !(r.containerCapacity === 0 && r.acceptTags === '[]');
      const proj = isContainer ? containerProjection(db, r.id) : null;
      return {
        id: r.id,
        defId: r.defId,
        name: r.name,
        placeId: r.placeId,
        kind: 'facility',
        template: r.template,
        capacity: r.capacity,
        occupied: proj ? proj.occupied : r.occCount,
        affordances: JSON.parse(r.affordances),
        state: r.state ? JSON.parse(r.state) : {},
        occupants: occByFac.get(r.id) ?? [],
        texture: !!r.texture,
        ...(proj && { contents: proj.contents }),
        ...(r.hydrated !== null && { hydrated: !!r.hydrated, waterUnits: r.waterUnits }),
      };
    });
}

// Public map has no actor privileges. Only direct unowned floor entities in public lit places are shown.
// Unowned public storage containers include `occupied` and unowned `contents` on the container itself,
// never flattened into the top-level floor list.
export function publicFloorEntities(db) {
  if (!hasTable(db, 'world_entities')) return [];
  const { units, supported } = objectEvidence(db);
  return db.prepare(`SELECT e.id,e.defId,e.name,e.placeId,e.rule,e.fixed,
      ec.capacity AS containerCapacity,ec.opened,ec.transparent,ec.acceptTags,
      cm.kind AS consumableKind,cm.total AS consumableTotal,cm.portions AS consumablePortions,
      rd.total AS readableTotal,
      orig.sourceEvent AS originSourceEvent,
      ps.hydrated,ps.waterUnits,
      b.texture
    FROM world_entities e
    JOIN town_public_places p ON p.id=e.placeId AND p.lit=1
    LEFT JOIN entity_fixtures ef ON ef.entityId=e.id
    LEFT JOIN entity_containers ec ON ec.entityId=e.id
    LEFT JOIN entity_consumables cm ON cm.entityId=e.id
    LEFT JOIN entity_readables rd ON rd.entityId=e.id
    LEFT JOIN entity_origins orig ON orig.entityId=e.id
    LEFT JOIN world_plant_states ps ON ps.itemId=e.id
    LEFT JOIN town_builds b ON b.objectId=e.id
    WHERE ef.entityId IS NULL
      AND e.owner IS NULL AND e.users='[]' AND e.holderId IS NULL AND e.parentId IS NULL
      AND (cm.entityId IS NULL OR orig.entityId IS NOT NULL OR cm.portions > 0)
    ORDER BY e.placeId,e.id`).all()
    .filter(supported)
    .map(r => {
      const shape = shapeOfEntity(r);
      if (shape === 'panel') {
        return {
          id: r.id, defId: r.defId, name: r.name, placeId: r.placeId, kind: 'panel', texture: !!r.texture,
          opened: !!r.opened, ...(r.transparent ? { transparent: true } : {}),
        };
      }
      if (shape === 'storage') {
        const proj = containerProjection(db, r.id);
        return {
          id: r.id, defId: r.defId, name: r.name, placeId: r.placeId, kind: 'storage', texture: !!r.texture,
          opened: !!r.opened, capacity: r.containerCapacity, occupied: proj.occupied, contents: proj.contents,
        };
      }
      if (shape === 'vessel') {
        return {
          id: r.id, defId: r.defId, name: r.name, placeId: r.placeId, kind: 'vessel', texture: !!r.texture,
          portions: units(r.id), capacity: r.consumableTotal ?? 0,
        };
      }
      if (shape === 'solid') {
        return { id: r.id, defId: r.defId, name: r.name, placeId: r.placeId, kind: 'solid', texture: !!r.texture };
      }
      const kind = r.readableTotal ? 'book' : (r.consumableKind ?? 'item');
      return {
        id: r.id, defId: r.defId, name: r.name, placeId: r.placeId, kind,
        ...(r.consumablePortions > 0 && { portions: r.consumablePortions }),
        ...(r.hydrated !== null && { template: 'planter', hydrated: !!r.hydrated, waterUnits: r.waterUnits, uses: ['water'] }),
        texture: !!r.texture,
      };
    });
}

export const publicFloorObjects = publicFloorEntities;

export function publicPlantStates(db) {
  if (!hasTable(db, 'world_plant_states')) return new Map();
  return new Map(db.prepare('SELECT itemId,hydrated,waterUnits FROM world_plant_states').all()
    .map(r => [r.itemId, { hydrated: !!r.hydrated, waterUnits: r.waterUnits }]));
}

export function objectRules(db, clock, body, limit) {
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  ensureEntityTables(db);
  const { units, supported } = objectEvidence(db);
  const slots = key => get('SELECT count(*) n FROM world_entities WHERE parentId=?', key).n;
  const grantsFor = personaId => {
    const raw = objectGrants(db, personaId);
    return raw instanceof Set ? raw : null;
  };

  function loadLocalTree(placeId, who) {
    const rows = db.prepare(`
      WITH RECURSIVE tree(id, depth) AS (
        SELECT id, 0 FROM world_entities WHERE placeId = ? OR holderId = ?
        UNION ALL
        SELECT c.id, t.depth + 1 FROM world_entities c JOIN tree t ON c.parentId = t.id WHERE t.depth < ?
      )
      SELECT DISTINCT e.*,
        ec.capacity AS containerCapacity, ec.opened, ec.transparent, ec.acceptTags,
        ef.template AS facTemplate, ef.capacity AS facCapacity, ef.affordances AS facAffordances, ef.source AS facSource,
        cm.kind AS consumableKind, cm.rule AS consumableRule, cm.total AS consumableTotal, cm.portions AS consumablePortions, cm.tags AS consumableTags,
        rd.rule AS readableRule, rd.total AS readableTotal, rd.contentRevision,
        ps.hydrated AS plantHydrated, ps.waterUnits AS plantWaterUnits, ps.revision AS plantRevision,
        orig.sourceEvent AS originSourceEvent, orig.rule AS originRule, orig.initialPortions AS originInitialPortions
      FROM world_entities e
      JOIN tree ON tree.id = e.id
      LEFT JOIN entity_containers ec ON ec.entityId = e.id
      LEFT JOIN entity_fixtures ef ON ef.entityId = e.id
      LEFT JOIN entity_consumables cm ON cm.entityId = e.id
      LEFT JOIN entity_readables rd ON rd.entityId = e.id
      LEFT JOIN world_plant_states ps ON ps.itemId = e.id
      LEFT JOIN entity_origins orig ON orig.entityId = e.id
      ORDER BY e.id`).all(placeId, who, MAX_DEPTH + 2);
    return new Map(rows.map(r => [r.id, r]));
  }

  function path(map, row) {
    const chain = [];
    while (row) {
      if (row.unsupported || row.rule !== RULE || chain.length === MAX_DEPTH || chain.includes(row)) return null;
      chain.push(row);
      if (!row.parentId) return chain;
      row = map.get(row.parentId);
      const parentShape = row && shapeOfEntity(row);
      if (parentShape !== 'storage') return null;
    }
    return null;
  }

  function seed(objects = [], actors) {
    valid(db.isTransaction && Array.isArray(objects));
    const known = who => actors.some(a => a.personaId === who);
    for (const o of objects) {
      const { shape, capacity = 0, opened = false, water = 0, fixed = false, owner = null, users = [], transparent = false } = o;
      const door = shape === 'panel' || shape === 'storage', bin = shape === 'vessel' || shape === 'storage';
      valid(Object.keys(o).every(k => fields.has(k)) && o.rule === RULE && id(o.id) &&
        !get('SELECT 1 FROM world_entities WHERE id=?', o.id) && typeof o.name === 'string' && o.name.trim() &&
        o.name.length <= 64 && o.name.isWellFormed() && !o.name.includes('\0') &&
        [o.placeId, o.holder, o.inside].filter(x => x !== undefined).length === 1 &&
        (o.placeId === undefined || get('SELECT 1 FROM world_places WHERE id=?', o.placeId)) &&
        (o.holder === undefined || known(o.holder)) && (o.inside === undefined || id(o.inside)) &&
        (owner === null || known(owner)) && Array.isArray(users) && users.length <= 16 && users.every(known) &&
        (!users.length || owner) && typeof fixed === 'boolean' && (!fixed || o.placeId) &&
        typeof opened === 'boolean' && (!opened || door) && typeof transparent === 'boolean' && (!transparent || shape === 'panel') &&
        Number.isSafeInteger(capacity) &&
        (bin ? capacity > 0 && capacity <= 64 : capacity === 0) && Number.isSafeInteger(water) && water >= 0 &&
        (water === 0 || (shape === 'vessel' && water <= capacity)));
      const defId = resolveDefId({ id: o.id, defId: o.defId, shape, name: o.name });
      ensure(run(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,?,?,?,?,?,?,?,?,?,'{}',1)`,
        o.id, defId, o.name, RULE, +fixed, owner, JSON.stringify(users), o.placeId ?? null, o.holder ?? null, o.inside ?? null));
      if (shape === 'panel' || shape === 'storage') {
        ensure(run('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,?,?,?)',
          o.id, capacity, +opened, +transparent, shape === 'panel' ? '[]' : null));
      } else if (shape === 'vessel') {
        ensure(run('INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,?,?)',
          o.id, 'water', RULE, capacity, water, JSON.stringify(defaultTagsFor(defId))));
      }
      ensure(run('INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,?,?,?,?)',
        o.id, digest(['seed', o.id, RULE]), RULE, clock(), digest(o), water));
      for (let i = 1; i <= water; i++) {
        ensure(run('INSERT INTO entity_portions(batch,ordinal,vesselId,consumedBy,revision) VALUES(?,?,?,NULL,1)', o.id, i, o.id));
      }
    }
    const allRows = db.prepare(`SELECT e.*,ec.capacity AS containerCapacity,ec.acceptTags,orig.sourceEvent AS originSourceEvent
      FROM world_entities e LEFT JOIN entity_containers ec ON ec.entityId=e.id
      LEFT JOIN entity_origins orig ON orig.entityId=e.id ORDER BY e.id`).all();
    const map = new Map(allRows.map(r => [r.id, r]));
    const placesSeen = new Set();
    for (const o of map.values()) {
      if (o.originSourceEvent == null) continue;
      valid(path(map, o) && slots(o.id) <= (shapeOfEntity(o) === 'storage' ? o.containerCapacity : 0));
      if (o.placeId) placesSeen.add(o.placeId);
    }
    for (const placeId of placesSeen) valid(floorCount(db, placeId) <= limit);
  }

  const permitted = (o, who) => !o.owner || o.owner === who || JSON.parse(o.users).includes(who);
  const usable = (o, who) => permitted(o, who) && !o.busy;
  const tagsOf = o => {
    const base = defaultTagsFor(o.defId);
    if (o.consumableTags) {
      try {
        for (const t of JSON.parse(o.consumableTags)) if (!base.includes(t)) base.push(t);
      } catch { /* ignore malformed */ }
    }
    return base;
  };
  const acceptsItem = (container, item) => {
    if (container.acceptTags === null || container.acceptTags === undefined) return true;
    let allowed;
    try { allowed = JSON.parse(container.acceptTags); } catch { return false; }
    if (!Array.isArray(allowed) || !allowed.length) return false;
    const itemTags = tagsOf(item);
    return allowed.some(t => itemTags.includes(t));
  };

  function extend(s, ms) {
    if (!s.lit) return;
    const envEnabled = isEnvironmentEnabled(db);
    const envAt = envEnabled ? clock() : null;
    const grants = grantsFor(s.viewer.personaId);
    const who = s.viewer.personaId;
    const map = loadLocalTree(s.actor.place, who);
    for (const o of map.values()) {
      o.unsupported = !supported(o);
      o.busy = !!get('SELECT 1 FROM entity_transient_occupancy WHERE entityId=? AND untilMs>?', o.id, ms);
      o.shape = shapeOfEntity(o);
      o.isObject = o.originSourceEvent != null || o.containerCapacity != null;
      o.isVessel = o.shape === 'vessel';
    }

    const peerById = new Map((s.actors ?? []).map(a => [a.personaId, a]));
    const hasFac = [...map.values()].some(e => e.facTemplate && e.placeId === s.actor.place);
    const otherSeat = hasFac ? !!get(`SELECT 1 FROM entity_occupancy o JOIN world_entities e ON e.id=o.entityId
      WHERE o.personaId=? AND (e.placeId IS NULL OR e.placeId<>?)`, who, s.actor.place) : false;
    const anySeated = hasFac ? (get('SELECT entityId FROM entity_occupancy WHERE personaId=?', who)?.entityId ?? null) : null;

    const facs = [], plainItems = [], plainInv = [], objItems = [], objInv = [];
    for (const o of map.values()) {
      if (o.facTemplate) {
        if (o.placeId !== s.actor.place) continue;
        const facPermitted = permitted(o, who);
        const isShelf = o.facTemplate === 'shelf';
        const occupied = isShelf ? slots(o.id) : get('SELECT count(*) n FROM entity_occupancy WHERE entityId=?', o.id).n;
        const selfSeated = anySeated === o.id;
        const affordances = JSON.parse(o.facAffordances);
        const parsedState = o.state ? JSON.parse(o.state) : {};
        const facilityRef = s.ref('facility', o.id, o.revision);
        const uses = [];
        let affordance, affordanceRef, hydrated, waterUnits, destinationRef;
        const occupants = [];
        if (!isShelf) {
          for (const occ of db.prepare('SELECT personaId FROM entity_occupancy WHERE entityId=? ORDER BY since,personaId').all(o.id)) {
            const peer = peerById.get(occ.personaId);
            if (peer) {
              occupants.push({ name: peer.name, actorRef: peer.actorRef });
              peer.using = o.name;
            }
          }
        }
        if (o.facTemplate === 'planter') {
          hydrated = !!o.plantHydrated;
          waterUnits = o.plantWaterUnits ?? 0;
          if (facPermitted && grants?.has('use')) {
            uses.push('use');
            affordance = 'water';
            affordanceRef = s.ref('water', facilityRef, o.plantRevision ?? 1);
          }
        } else if (facPermitted && OCCUPIABLE_TEMPLATES.has(o.facTemplate) && grants?.has('use')) {
          const enterOp = o.facTemplate === 'bed' ? 'lie_down' : 'sit';
          const leaveOp = o.facTemplate === 'bed' ? 'get_up' : 'stand';
          if (selfSeated) {
            uses.push('use'); affordance = leaveOp; affordanceRef = s.ref(leaveOp, facilityRef);
          } else if (!anySeated && !otherSeat && occupied < o.facCapacity) {
            uses.push('use'); affordance = enterOp; affordanceRef = s.ref(enterOp, facilityRef);
          }
        } else if (facPermitted && o.facTemplate === 'lamp' && grants?.has('use')) {
          const isLit = parsedState.lit !== false;
          uses.push('use');
          affordance = isLit ? 'switch_off' : 'switch_on';
          affordanceRef = s.ref(affordance, facilityRef);
        }
        if (o.containerCapacity != null && grants?.has('put') && o.opened && usable(o, who) && slots(o.id) < o.containerCapacity) {
          uses.push('put');
          destinationRef = s.ref('storage', facilityRef);
        }
        const surfaceState = envEnabled ? evaluateEntityWetness(db, o, envAt).surfaceState : 'dry';
        facs.push({
          ...o,
          template: o.facTemplate,
          capacity: o.facCapacity,
          facilityRef,
          occupied,
          selfSeated,
          anySeated: !!anySeated,
          otherSeat,
          affordances,
          uses,
          stateObj: parsedState,
          ...(destinationRef && { destinationRef }),
          ...(occupants.length && { occupants }),
          ...(affordance && { affordance, affordanceRef }),
          ...(hydrated !== undefined && { hydrated, waterUnits }),
          ...(surfaceState !== 'dry' && { surface: surfaceState }),
        });
        continue;
      }

      // Non-fixture entities -> s.items or s.inventory
      if (o.isObject && !grants) continue;
      const chain = path(map, o);
      if (!chain) continue;
      const root = chain.at(-1);
      if ((root.holderId !== who && root.placeId !== s.actor.place) || chain.slice(1).some(p => !p.opened || !usable(p, who))) continue;

      // Depleted non-vessel consumables are unavailable
      if (!o.isVessel && o.consumableKind && o.consumablePortions <= 0) continue;

      const itemRef = s.ref('entity', chain.map(p => [p.id, p.revision]), o.contentRevision ?? null);
      const allowed = usable(o, who);

      if (!o.isObject) {
        const plantInfo = o.plantRevision != null ? {
          uses: (allowed && grants?.has('use')) ? ['use'] : [],
          ...(allowed && grants?.has('use') && { affordance: 'water', affordanceRef: s.ref('water', itemRef, o.plantRevision) }),
          hydrated: !!o.plantHydrated,
          waterUnits: o.plantWaterUnits ?? 0,
        } : undefined;
        let info = plantInfo;
        if (o.parentId) {
          const baseInfo = info ?? body?.describe(s.viewer, o.id) ?? {};
          info = { ...baseInfo, inside: chain[1].name };
        } else if (!allowed) {
          info = { uses: [] };
        }
        const surfaceState = envEnabled ? evaluateEntityWetness(db, o, envAt).surfaceState : 'dry';
        if (surfaceState !== 'dry') {
          const baseInfo = info ?? body?.describe(s.viewer, o.id) ?? {};
          info = { ...baseInfo, surface: surfaceState };
        }
        const row = {
          ...o,
          place: o.placeId,
          holder: o.holderId,
          inside: o.parentId,
          itemRef,
          chain,
          object: false,
          ...(info && { info }),
        };
        (o.holderId ? plainInv : plainItems).push(row);
        continue;
      }

      // Objects (panel, storage, vessel, solid)
      const uses = [];
      const info = { uses };
      if (o.parentId) info.inside = chain[1].name;
      if (o.shape === 'storage' || o.shape === 'panel') {
        info.opened = !!o.opened;
        if (o.shape === 'panel' && o.transparent) info.transparent = true;
        if (allowed) uses.push(o.opened ? 'close' : 'open');
        if (allowed && grants.has('put') && o.opened && o.shape === 'storage' && slots(o.id) < o.containerCapacity) {
          uses.push('put');
          info.destinationRef = s.ref('storage', itemRef);
        }
      }
      if (o.shape === 'vessel' && allowed) {
        info.portions = units(o.id);
        info.capacity = o.consumableTotal ?? 0;
        if (info.portions) uses.push('drink');
        if (grants.has('use') && info.portions < info.capacity) {
          uses.push('use');
          info.affordance = 'fill one portion of water from input vessel';
          info.affordanceRef = s.ref('fill', itemRef);
        }
      }
      if (allowed && !o.fixed) uses.push(o.holderId ? 'put' : 'take');
      info.uses = [...new Set(uses.filter(u => grants.has(u)))];
      const surfaceState = envEnabled ? evaluateEntityWetness(db, o, envAt).surfaceState : 'dry';
      if (surfaceState !== 'dry') info.surface = surfaceState;
      const row = {
        ...o,
        place: o.placeId,
        holder: o.holderId,
        inside: o.parentId,
        capacity: o.containerCapacity ?? o.consumableTotal ?? 0,
        itemRef,
        info,
        chain,
        object: true,
      };
      (o.holderId ? objInv : objItems).push(row);
    }

    s.items.push(...plainItems, ...objItems);
    s.inventory.push(...plainInv, ...objInv);
    if (facs.length) s.facilities = facs;
    s.objects = map;
    s.entities = map;
    s.floorFull = floorCount(db, s.actor.place) >= limit;
    s.handFull = handCount(db, who) >= limit;
  }

  function resolveWaterSource(s, inputRef) {
    const list = [...s.items, ...s.inventory];
    const other = list.find(i => i.itemRef === inputRef);
    if (!other) return null;
    if (other.isVessel) {
      if (!other.info.portions) return { rejected: 'INSUFFICIENT_QUANTITY' };
      const unit = get('SELECT batch FROM entity_portions WHERE vesselId=? ORDER BY batch,ordinal LIMIT 1', other.id);
      const source = unit && get(`SELECT e.rule,o.sourceEvent,o.initialPortions FROM world_entities e
        JOIN entity_origins o ON o.entityId=e.id WHERE e.id=?`, unit.batch);
      if (!source || source.rule !== RULE || !validOriginEvent(db, unit.batch, source.sourceEvent)) return null;
      return other;
    }
    const c = get('SELECT portions,kind FROM entity_consumables WHERE entityId=? AND rule=1', other.id);
    if (!c || c.kind !== 'water') return { rejected: 'INCOMPATIBLE' };
    if (c.portions <= 0) return { rejected: 'INSUFFICIENT_QUANTITY' };
    return { ...other, matWater: true, portions: c.portions };
  }

  function resolve(s, { name, args }) {
    const list = [...s.items, ...s.inventory];
    const grants = grantsFor(s.viewer.personaId);
    const who = s.viewer.personaId;

    if (name === 'use') {
      let fac = s.facilities?.find(f => f.facilityRef === args.targetRef);
      if (!fac && s.facilities?.length) {
        const raced = s.facilities.find(f => OCCUPIABLE_TEMPLATES.has(f.template) && f.revision > 1 &&
          s.ref('facility', f.id, f.revision - 1) === args.targetRef);
        if (raced && !raced.selfSeated && raced.occupied >= raced.capacity &&
            (args.affordanceRef === s.ref('sit', args.targetRef) || args.affordanceRef === s.ref('lie_down', args.targetRef))) {
          return { rejected: 'TARGET_OCCUPIED' };
        }
      }
      if (fac) {
        const inputs = args.inputRefs ?? [];
        if (OCCUPIABLE_TEMPLATES.has(fac.template)) {
          if (inputs.length > 1 || (inputs.length === 1 && inputs[0] !== fac.facilityRef)) return { rejected: 'INCOMPATIBLE' };
          if (fac.uses.includes('use') && fac.affordanceRef === args.affordanceRef) {
            if ((fac.affordance === 'sit' || fac.affordance === 'lie_down') &&
                isEnvironmentEnabled(db) && evaluateEntityWetness(db, fac, clock()).surfaceState === 'wet') {
              return { rejected: 'SURFACE_WET' };
            }
            return { object: true, kind: 'seat', fac, op: fac.affordance };
          }
          const enterOp = fac.template === 'bed' ? 'lie_down' : 'sit';
          if (args.affordanceRef === s.ref(enterOp, fac.facilityRef)) {
            if ((fac.anySeated || fac.otherSeat) && !fac.selfSeated) return { rejected: 'ACTIVITY_CONFLICT' };
            if (!fac.selfSeated && fac.occupied >= fac.capacity) return { rejected: 'TARGET_OCCUPIED' };
          }
          return { rejected: 'INCOMPATIBLE' };
        }
        if (fac.template === 'lamp') {
          if (!fac.uses.includes('use') || fac.affordanceRef !== args.affordanceRef) return { rejected: 'INCOMPATIBLE' };
          if (inputs.length > 1 || (inputs.length === 1 && inputs[0] !== fac.facilityRef)) return { rejected: 'INCOMPATIBLE' };
          return { object: true, kind: 'lamp', fac, op: fac.affordance };
        }
        if (fac.template === 'planter') {
          if (!fac.uses.includes('use') || fac.affordanceRef !== args.affordanceRef) return { rejected: 'INCOMPATIBLE' };
          if (inputs.length !== 1) return { rejected: 'INCOMPATIBLE' };
          const other = resolveWaterSource(s, inputs[0]);
          if (other?.rejected) return { rejected: other.rejected };
          if (!other) return null;
          return { object: true, kind: 'plant', plant: fac, isFacility: true, other };
        }
        return { rejected: 'INCOMPATIBLE' };
      }
      const item = list.find(i => !i.isObject && i.itemRef === args.targetRef && i.info?.affordance === 'water');
      if (item) {
        if (!item.info.uses.includes('use') || item.info.affordanceRef !== args.affordanceRef) return { rejected: 'INCOMPATIBLE' };
        const inputs = args.inputRefs ?? [];
        if (inputs.length !== 1) return { rejected: 'INCOMPATIBLE' };
        const other = resolveWaterSource(s, inputs[0]);
        if (other?.rejected) return { rejected: other.rejected };
        if (!other) return null;
        return { object: true, kind: 'plant', plant: item, isFacility: false, other };
      }
      if (!args.inputRefs || args.inputRefs.length !== 1) return null;
    }

    const o = list.find(i => i.itemRef === (args.itemRef ?? args.targetRef));
    if (!o) return null;
    if (o.busy) return { rejected: 'TARGET_OCCUPIED' };

    if (['open', 'close', 'use', 'drink'].includes(name)) {
      if (!o.isObject) return null;
      if (!o.info.uses.includes(name)) {
        if (name === 'drink' && o.shape === 'vessel' && o.info.portions === 0) return { rejected: 'INSUFFICIENT_QUANTITY' };
        if (name === 'use' && o.shape === 'vessel' && o.info.portions >= o.capacity) return { rejected: 'CONTAINER_FULL' };
        return null;
      }
      if (name === 'drink' && !body?.canDrink(s.viewer)) return null;
      let other;
      if (name === 'use') {
        if (o.info.affordanceRef !== args.affordanceRef) return { rejected: 'INCOMPATIBLE' };
        const input = list.find(i => i.itemRef === args.inputRefs[0]);
        if (!input) return null;
        if (!input.isVessel || input.id === o.id) return { rejected: 'INCOMPATIBLE' };
        if (!input.info.portions) return { rejected: 'INSUFFICIENT_QUANTITY' };
        other = input;
      }
      if (name === 'use' || name === 'drink') {
        const src = other ?? o;
        const unit = get('SELECT batch FROM entity_portions WHERE vesselId=? ORDER BY batch,ordinal LIMIT 1', src.id);
        const source = unit && get(`SELECT e.rule,o.sourceEvent,o.initialPortions,e.defId FROM world_entities e
          JOIN entity_origins o ON o.entityId=e.id WHERE e.id=?`, unit.batch);
        if (!source || source.rule !== RULE || !validOriginEvent(db, unit.batch, source.sourceEvent)) return null;
      }
      return { object: true, o, other };
    }

    // Unified take & put for ALL portable entities (books, food, water, vessels, storage, solids, plants, items)
    if (name === 'take') {
      if (grants && !grants.has('take')) return null;
      if (o.fixed || o.holderId) return null;
      if (!usable(o, who)) return null;
      if (s.handFull) return grants ? { rejected: 'CONTAINER_FULL' } : null;
      if (o.shape === 'storage') {
        const moving = new Set([o.id]);
        for (const parent of moving) {
          if (!s.entities.get(parent).opened) return null;
          for (const child of s.entities.values()) if (child.parentId === parent) {
            if (child.unsupported || !usable(child, who)) return null;
            if (child.shape === 'storage') moving.add(child.id);
          }
        }
      }
      return { object: true, o };
    }

    if (name === 'put') {
      if (grants && !grants.has('put')) return null;
      if (o.fixed || o.holderId !== who) return null;
      if (!usable(o, who)) return null;
      if (o.shape === 'storage') {
        const moving = new Set([o.id]);
        for (const parent of moving) {
          if (!s.entities.get(parent).opened) return null;
          for (const child of s.entities.values()) if (child.parentId === parent) {
            if (child.unsupported || !usable(child, who)) return null;
            if (child.shape === 'storage') moving.add(child.id);
          }
        }
      }
      let other;
      if (args.destinationRef === s.here.destinationRef) {
        if (s.floorFull) return grants ? { rejected: 'CONTAINER_FULL' } : null;
      } else {
        if (!grants?.has('put')) return null;
        other = list.find(i => i.info?.destinationRef && i.info.destinationRef === args.destinationRef)
          ?? s.facilities?.find(f => f.destinationRef && f.destinationRef === args.destinationRef);
        if (!other) {
          const fullOrBad = list.find(i => i.itemRef === args.destinationRef || args.destinationRef === s.ref('storage', i.itemRef))
            ?? s.facilities?.find(f => f.facilityRef === args.destinationRef || args.destinationRef === s.ref('storage', f.facilityRef));
          if (fullOrBad) {
            const cap = fullOrBad.containerCapacity ?? fullOrBad.capacity ?? 0;
            if ((fullOrBad.shape === 'storage' || fullOrBad.facTemplate === 'shelf') && fullOrBad.opened && usable(fullOrBad, who)) {
              if (!acceptsItem(fullOrBad, o)) return { rejected: 'INCOMPATIBLE' };
              if (slots(fullOrBad.id) >= cap) return { rejected: 'CONTAINER_FULL' };
            }
            return { rejected: 'INCOMPATIBLE' };
          }
          return null;
        }
        if (!acceptsItem(other, o)) return { rejected: 'INCOMPATIBLE' };
        const destChain = other.chain ?? [other];
        if (destChain.some(p => p.id === o.id)) return { rejected: 'INCOMPATIBLE' };
        const next = new Map(s.entities);
        next.set(o.id, { ...o, parentId: other.id, holderId: null, placeId: null });
        for (const v of next.values()) if (!path(next, v)) return { rejected: 'INCOMPATIBLE' };
        other = { ...other, chain: destChain };
      }
      return { object: true, o, other };
    }

    return null;
  }

  function apply(c, name, target, s, receiptId, ms) {
    valid(db.isTransaction && ms < c.expiresAt);
    if (target.kind === 'seat') {
      const { fac, op } = target;
      if (op === 'sit' || op === 'lie_down') {
        acquireFacilityOccupancy(db, { facilityId: fac.id, personaId: c.personaId, receiptId, activityId: null, since: clock() });
      } else {
        if (releaseFacilityOccupancy(db, { facilityId: fac.id, personaId: c.personaId }) !== 1) throw Error('RESOURCE_FENCE');
        body?.reconcileFocus?.(s.actor.place, clock());
      }
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', fac.id, fac.revision));
      const occupied = get('SELECT count(*) n FROM entity_occupancy WHERE entityId=?', fac.id).n;
      return {
        type: 'object.changed',
        visible: { status: 'committed', action: 'use', affordance: op, item: fac.name, place: s.actor.name, occupied, capacity: fac.capacity },
        objectRef: fac.id,
        beforeRevision: fac.revision,
        afterRevision: fac.revision + 1,
        changes: { rule: RULE, facility: { id: fac.id, op, occupied } },
      };
    }
    if (target.kind === 'lamp') {
      const { fac, op } = target;
      const nextLit = op === 'switch_on';
      const nextState = JSON.stringify({ ...(fac.stateObj ?? {}), lit: nextLit });
      ensure(run('UPDATE world_entities SET state=?,revision=revision+1 WHERE id=? AND revision=?', nextState, fac.id, fac.revision));
      let roomLit;
      if (isEnvironmentEnabled(db)) {
        roomLit = evaluatePlaceEnvironment(db, fac.placeId, clock()).lit;
      } else {
        const anyOtherLit = !!get(`SELECT 1 FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id
          WHERE e.placeId=? AND ef.template='lamp' AND e.id<>? AND json_extract(e.state,'$.lit')=1`, fac.placeId, fac.id);
        roomLit = nextLit || anyOtherLit;
      }
      body?.light?.(fac.placeId, roomLit);
      return {
        type: 'object.changed',
        visible: { status: 'committed', action: 'use', affordance: op, item: fac.name, place: s.actor.name, lit: nextLit },
        objectRef: fac.id,
        beforeRevision: fac.revision,
        afterRevision: fac.revision + 1,
        changes: { rule: RULE, facility: { id: fac.id, op, lit: nextLit } },
      };
    }
    if (target.kind === 'plant') {
      const { plant, other } = target;
      const at = clock();
      let waterChange;
      if (other.matWater) {
        if (!body?.consumeWaterPortion) throw Error('NOT_AVAILABLE');
        waterChange = body.consumeWaterPortion(c, other.id, at);
      } else {
        for (const row of other.chain) {
          ensure(run(`INSERT INTO entity_transient_occupancy VALUES(?,?,?,?)
            ON CONFLICT(entityId) DO UPDATE SET personaId=excluded.personaId,receiptId=excluded.receiptId,untilMs=excluded.untilMs
            WHERE entity_transient_occupancy.untilMs<=?`, row.id, c.personaId, receiptId, c.expiresAt, ms));
        }
        const unit = get('SELECT batch,ordinal,revision FROM entity_portions WHERE vesselId=? ORDER BY batch,ordinal LIMIT 1', other.id);
        if (!unit) throw Error('RESOURCE_FENCE');
        ensure(run(`UPDATE entity_portions SET vesselId=NULL,consumedBy=?,revision=revision+1
          WHERE batch=? AND ordinal=? AND revision=? AND vesselId=? AND consumedBy IS NULL`,
          receiptId, unit.batch, unit.ordinal, unit.revision, other.id));
        ensure(run('UPDATE entity_consumables SET portions=portions-1 WHERE entityId=? AND portions>0', other.id));
        waterChange = { ...unit, from: other.id, to: plant.id, unit: 'portion' };
        for (const row of other.chain) {
          ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=? AND rule=?', row.id, row.revision, RULE));
          ensure(run('DELETE FROM entity_transient_occupancy WHERE entityId=? AND receiptId=?', row.id, receiptId));
        }
      }
      const ps = get('SELECT * FROM world_plant_states WHERE itemId=?', plant.id);
      if (!ps) throw Error('RESOURCE_FENCE');
      ensure(run(`UPDATE world_plant_states SET hydrated=1,waterUnits=waterUnits+1,lastWateredAt=?,lastSourceId=?,revision=revision+1
        WHERE itemId=? AND revision=?`, at, other.id, plant.id, ps.revision));
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', plant.id, plant.revision));
      const waterUnits = ps.waterUnits + 1;
      return {
        type: 'object.changed',
        visible: { status: 'committed', action: 'use', affordance: 'water', item: plant.name, place: s.actor.name, hydrated: true, waterUnits, source: other.name },
        objectRef: plant.id,
        beforeRevision: ps.revision,
        afterRevision: ps.revision + 1,
        changes: { rule: RULE, water: waterChange, plant: { id: plant.id, hydrated: true, waterUnits } },
      };
    }

    const { o, other } = target;
    const involved = new Map([...o.chain, ...(other?.chain ?? [])].map(v => [v.id, v]));
    const lockChain = o.isObject || other != null;
    if (lockChain) {
      for (const row of involved.values()) {
        ensure(run(`INSERT INTO entity_transient_occupancy VALUES(?,?,?,?)
          ON CONFLICT(entityId) DO UPDATE SET personaId=excluded.personaId,receiptId=excluded.receiptId,untilMs=excluded.untilMs
          WHERE entity_transient_occupancy.untilMs<=?`, row.id, c.personaId, receiptId, c.expiresAt, ms));
      }
    }
    const visible = { status: 'committed', action: name, item: o.name, place: s.actor.name };
    const changes = { rule: RULE, from: { place: o.placeId, holder: o.holderId, inside: o.parentId }, counterpart: other?.id };
    let eventType = 'object.changed';
    if (name === 'take' || name === 'put') {
      settleEntitySurface(db, o.id, clock());
      const simpleTransfer = !o.isObject && !o.parentId && !other;
      if (simpleTransfer) eventType = 'item.transferred';
      changes.to = {
        place: name === 'put' && !other ? s.actor.place : null,
        holder: name === 'take' ? c.personaId : null,
        inside: other?.id ?? null,
      };
      ensure(run(`UPDATE world_entities SET placeId=?,holderId=?,parentId=?
        WHERE id=? AND fixed=0 AND placeId IS ? AND holderId IS ? AND parentId IS ?`,
        changes.to.place, changes.to.holder, changes.to.inside, o.id, o.placeId, o.holderId, o.parentId));
    } else if (name === 'open' || name === 'close') {
      ensure(run('UPDATE entity_containers SET opened=? WHERE entityId=? AND opened=?', +(name === 'open'), o.id, o.opened));
      visible.opened = name === 'open';
    } else if (name === 'use' || name === 'drink') {
      const source = other ?? o;
      const unit = get('SELECT batch,ordinal,revision FROM entity_portions WHERE vesselId=? ORDER BY batch,ordinal LIMIT 1', source.id);
      if (!unit || (other && units(o.id) >= o.capacity)) throw Error('RESOURCE_FENCE');
      ensure(run(`UPDATE entity_portions SET vesselId=?,consumedBy=?,revision=revision+1
        WHERE batch=? AND ordinal=? AND revision=? AND vesselId=? AND consumedBy IS NULL`,
        other ? o.id : null, other ? null : receiptId, unit.batch, unit.ordinal, unit.revision, source.id));
      ensure(run('UPDATE entity_consumables SET portions=portions-1 WHERE entityId=? AND portions>0', source.id));
      if (other) ensure(run('UPDATE entity_consumables SET portions=portions+1 WHERE entityId=? AND portions<total', o.id));
      changes.water = { ...unit, from: source.id, to: other ? o.id : null, unit: 'portion' };
      visible.portion = 1;
      visible.portions = units(o.id);
      if (!other) {
        const result = body.drinkPortion(c, clock());
        visible.body = result.body;
        changes.body = result.effect;
      }
    } else throw Error('INVALID_OPERATION');

    changes.versions = [];
    for (const row of involved.values()) {
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=? AND rule=?', row.id, row.revision, RULE));
      changes.versions.push([row.id, row.revision, row.revision + 1]);
      if (lockChain) ensure(run('DELETE FROM entity_transient_occupancy WHERE entityId=? AND receiptId=?', row.id, receiptId));
    }
    if (name === 'take' || name === 'close') body?.reconcileFocus?.(s.actor.place, clock());
    return {
      type: eventType,
      visible,
      objectRef: o.id,
      beforeRevision: o.revision,
      afterRevision: o.revision + 1,
      ...(eventType === 'item.transferred' && { from: changes.from, to: changes.to }),
      changes,
    };
  }

  return {
    seed,
    extend,
    resolve,
    apply,
    seedFacilities: (f, idemp) => seedFacilities(db, f, idemp, limit),
    seedPlantStates: (items, idemp) => seedPlantStates(db, items, idemp),
  };
}
