import { isResident, residentSQL } from './residents.mjs';
// Unified entity + traits rule engine (world_entities + entity_* capability tables).
import { randomUUID } from 'node:crypto';
import { digest, id } from './runtime.mjs';
import { isEnvironmentEnabled, isPlaceSheltered, solarCycle, evaluatePlaceEnvironment, evaluateEntityWetness, settleEntitySurface } from './environment-rules.mjs';
import { createCraftEvaluator } from './craft-recipes.mjs';
import { customPack, worldPackOf, catalogPack, inactiveDefinition } from './world-pack-context.mjs';
import { objectGrants } from './tool-catalog.mjs';
import {
  ENTITY_DEFAULTS, resolveDefId, getDef, isValidFixtureTemplate, isSystemFixtureTemplate, defaultTagsFor,
  salienceTierOf, visualCategoryOf, CONTAINER_CATEGORY_VALUES, VISUAL_CATEGORY_LABELS,
} from './item-catalog.mjs';

const RULE = 1, MAX_DEPTH = 8;
export const FOLD_THRESHOLD = 5;

function buildContentsSummary(items, db) {
  const sorted = [...items].sort((a, b) => {
    const ta = salienceTierOf(a.defId, db);
    const tb = salienceTierOf(b.defId, db);
    if (ta !== tb) return ta - tb;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return 0;
  });
  const counts = new Map();
  for (const item of sorted) {
    const cat = visualCategoryOf(item.defId, item.facTemplate, db);
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  const categories = [...counts.entries()]
    .sort((a, b) => (b[1] - a[1]) || (CONTAINER_CATEGORY_VALUES.indexOf(a[0]) - CONTAINER_CATEGORY_VALUES.indexOf(b[0])))
    .map(([category, count]) => ({
      category,
      label: VISUAL_CATEGORY_LABELS[category] ?? category,
      count,
    }));
  const previewNames = sorted.slice(0, 3).map(x => x.name);
  return {
    totalItems: sorted.length,
    categories,
    previewNames,
  };
}
export const OCCUPIABLE_TEMPLATES = new Set(['seat', 'bed', 'desk']);
export const SYSTEM_PROTECTED_ENTITY_IDS = new Set([
  'town-bulletin', 'square-lamp', 'square-board',
  'attic-bed-1', 'attic-bed-2', 'attic-bed-3', 'bedside-lamp',
  'study-desk', 'study-shelf', 'kitchen-stove', 'tea-kettle', 'cupboard',
]);
const COOKWARE_TEMPLATES = new Set(['cookware', 'cookware_pan', 'cookware_pot']);
const LEGACY_POT_NAME_RE = /茶|壶|汤|煲|炖|水锅/;
const FACILITY_AFFORDANCES = {
  seat: ['sit'],
  planter: ['water'],
  bed: ['lie_down', 'get_up'],
  lamp: ['switch_on', 'switch_off'],
  desk: ['sit', 'stand'],
  cookware: ['cook', 'discard'],
  cookware_pan: ['cook', 'discard'],
  cookware_pot: ['brew', 'discard'],
  shelf: ['leave_note'],
  noteboard: ['post_note'],
};
export const nativeTemplate = t => Object.hasOwn(FACILITY_AFFORDANCES, t) || ['storage', 'panel', 'vessel', 'bulletin'].includes(t);
const defaultAffordances = t => Object.hasOwn(FACILITY_AFFORDANCES, t) ? FACILITY_AFFORDANCES[t] : [];
export function nativeAction(template, action) {
  // In author v1 catalogs these names are ordinary stations. The built-in
  // cookware handler belongs only to the pinned seaside world.
  if (COOKWARE_TEMPLATES.has(template)) return false;
  return defaultAffordances(template).includes(action) || (template === 'seat' && action === 'stand');
}
export function supportedFacilityAction({template, affordances}, action, evaluator) {
  if (nativeAction(template, action)) {
    if (action === 'get_up') return affordances.includes('lie_down');
    if (action === 'stand') return affordances.includes('sit');
    return true;
  }
  return action !== 'collect' && !!evaluator.inputBounds(template, action);
}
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

    CREATE TABLE IF NOT EXISTS entity_deposits(
      entityId TEXT PRIMARY KEY REFERENCES world_entities,
      personaId TEXT NOT NULL REFERENCES world_actors,
      placeId TEXT NOT NULL REFERENCES world_places,
      transferId TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS deposits_here ON entity_deposits(personaId,placeId,entityId);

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
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
      stage TEXT NOT NULL DEFAULT 'seedling' CHECK(stage IN ('seedling','growing','lush','harvestable')),
      moisture INTEGER NOT NULL DEFAULT 300 CHECK(moisture BETWEEN 0 AND 1000),
      growthPoints INTEGER NOT NULL DEFAULT 0 CHECK(growthPoints >= 0),
      lastEvaluatedAt INTEGER,
      harvestedCount INTEGER NOT NULL DEFAULT 0
    ) STRICT;

    CREATE TABLE IF NOT EXISTS world_notes(
      noteId TEXT PRIMARY KEY,
      targetType TEXT NOT NULL CHECK(targetType IN ('place','entity')),
      targetId TEXT NOT NULL,
      authorId TEXT NOT NULL REFERENCES world_actors,
      text TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      receiptId TEXT UNIQUE NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS world_notes_target ON world_notes(targetType, targetId, createdAt);
  `);
  if (customPack(db)) ensureCraftJobs(db);
  if (hasTable(db, 'people')) {
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS entity_revoke AFTER UPDATE OF enabled,permissionVersion,runtimeGeneration ON people
      WHEN NEW.enabled=0 OR NEW.permissionVersion<>OLD.permissionVersion OR NEW.runtimeGeneration<>OLD.runtimeGeneration
      BEGIN DELETE FROM entity_occupancy WHERE personaId=OLD.personaId; END;
    `);
  }
}

export function ensureCraftJobs(db) {
  // Private work in progress, never serialized into world_entities.state.
  // The receipt is written by world.record later in this same transaction.
  db.exec(`
    CREATE TABLE IF NOT EXISTS entity_craft_jobs(
      entityId TEXT PRIMARY KEY REFERENCES entity_fixtures(entityId),
      placeId TEXT NOT NULL REFERENCES world_places,
      personaId TEXT NOT NULL REFERENCES world_actors,
      startReceiptId TEXT UNIQUE NOT NULL REFERENCES world_calls(receipt_id) DEFERRABLE INITIALLY DEFERRED,
      recipeId TEXT NOT NULL,
      startedAt INTEGER NOT NULL,
      readyAt INTEGER NOT NULL CHECK(readyAt > startedAt),
      remaining INTEGER NOT NULL CHECK(remaining BETWEEN 1 AND 1000)
    ) STRICT;
  `);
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

function ensurePlantLifecycleColumns(db) {
  if (!hasTable(db, 'world_plant_states')) return;
  const cols = new Set(db.prepare('PRAGMA table_info(world_plant_states)').all().map(r => r.name));
  if (!cols.has('stage')) db.exec("ALTER TABLE world_plant_states ADD COLUMN stage TEXT NOT NULL DEFAULT 'seedling' CHECK(stage IN ('seedling','growing','lush','harvestable'))");
  if (!cols.has('moisture')) db.exec('ALTER TABLE world_plant_states ADD COLUMN moisture INTEGER NOT NULL DEFAULT 300 CHECK(moisture BETWEEN 0 AND 1000)');
  if (!cols.has('growthPoints')) db.exec('ALTER TABLE world_plant_states ADD COLUMN growthPoints INTEGER NOT NULL DEFAULT 0 CHECK(growthPoints >= 0)');
  if (!cols.has('lastEvaluatedAt')) db.exec('ALTER TABLE world_plant_states ADD COLUMN lastEvaluatedAt INTEGER');
  if (!cols.has('harvestedCount')) db.exec('ALTER TABLE world_plant_states ADD COLUMN harvestedCount INTEGER NOT NULL DEFAULT 0');
}

export function stageForGrowth(growthPoints) {
  if (growthPoints >= 1800) return 'harvestable';
  if (growthPoints >= 900) return 'lush';
  if (growthPoints >= 300) return 'growing';
  return 'seedling';
}

export function evaluatePlantState(db, itemId, at) {
  if (!hasTable(db, 'world_plant_states') || !hasTable(db, 'world_entities')) return null;
  const ps = db.prepare('SELECT * FROM world_plant_states WHERE itemId=?').get(itemId);
  if (!ps) return null;
  const e = db.prepare('SELECT id, placeId, holderId, parentId FROM world_entities WHERE id=?').get(itemId);
  if (!e) return null;

  let moisture = ps.moisture ?? 300;
  let growthPoints = ps.growthPoints ?? 0;
  let t0 = ps.lastEvaluatedAt;
  const envEnabled = isEnvironmentEnabled(db);
  const hasSpans = hasTable(db, 'world_weather_spans');
  let rained = false;

  if (t0 == null) {
    if (ps.lastWateredAt != null && ps.lastWateredAt < at) {
      t0 = ps.lastWateredAt;
      if (ps.hydrated && moisture < 500) moisture = Math.min(1000, moisture + 300);
    } else if (envEnabled && hasSpans) {
      const minStart = db.prepare('SELECT min(startAt) m FROM world_weather_spans WHERE startAt < ?').get(at)?.m;
      t0 = minStart ?? at;
    } else {
      t0 = at;
    }
  }

  if (t0 < at) {
    const exposed = e.placeId != null && e.holderId == null && e.parentId == null && !isPlaceSheltered(db, e.placeId);
    const spans = envEnabled && hasSpans
      ? db.prepare('SELECT kind, startAt, endAt FROM world_weather_spans WHERE endAt > ? AND startAt < ?').all(t0, at)
      : [];
    const staticLit = e.placeId && hasTable(db, 'mat_lights')
      ? Boolean(db.prepare('SELECT lit FROM mat_lights WHERE place=?').get(e.placeId)?.lit ?? 1)
      : false;
    let anyLampLit = false;
    if (envEnabled && e.placeId && hasTable(db, 'entity_fixtures')) {
      for (const lamp of db.prepare("SELECT e.state FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.placeId=? AND ef.template='lamp' AND e.rule=1").all(e.placeId)) {
        try {
          const parsed = lamp.state ? JSON.parse(lamp.state) : {};
          if (parsed.lit !== false) { anyLampLit = true; break; }
        } catch { /* ignore */ }
      }
    }
    const blackout = e.placeId && hasTable(db, 'mat_blackouts')
      ? !!db.prepare('SELECT 1 FROM mat_blackouts WHERE place=?').get(e.placeId)
      : false;

    const cuts = new Set([t0, at]);
    for (const sp of spans) {
      if (sp.startAt > t0 && sp.startAt < at) cuts.add(sp.startAt);
      if (sp.endAt > t0 && sp.endAt < at) cuts.add(sp.endAt);
    }
    const startDate = new Date(t0 * 1000);
    startDate.setHours(0, 0, 0, 0);
    const endMs = at * 1000;
    for (let cursor = new Date(startDate); cursor.getTime() < endMs; cursor.setDate(cursor.getDate() + 1)) {
      for (const [hh, mm] of [[5, 30], [19, 30]]) {
        const bd = new Date(cursor);
        bd.setHours(hh, mm, 0, 0);
        const ts = Math.floor(bd.getTime() / 1000);
        if (ts > t0 && ts < at) cuts.add(ts);
      }
    }
    const sortedCuts = [...cuts].sort((a, b) => a - b);

    for (let i = 0; i < sortedCuts.length - 1; i++) {
      const a = sortedCuts[i];
      const b = sortedCuts[i + 1];
      if (a >= b) continue;
      const hours = (b - a) / 3600;
      const isRain = envEnabled && exposed && spans.some(s => s.kind === 'rain' && s.startAt <= a && s.endAt >= b);
      if (isRain) rained = true;
      const netRate = (isRain ? 250 : 0) - 25;
      let m1;
      let hoursAbove200 = 0;
      if (netRate >= 0) {
        m1 = Math.min(1000, moisture + netRate * hours);
        if (moisture >= 200) hoursAbove200 = hours;
        else if (m1 >= 200) hoursAbove200 = Math.max(0, hours - (200 - moisture) / netRate);
      } else {
        m1 = Math.max(0, moisture + netRate * hours);
        if (moisture >= 200) hoursAbove200 = Math.min(hours, (moisture - 200) / (-netRate));
      }

      const lit = e.placeId != null && e.holderId == null && e.parentId == null && (
        !envEnabled
          ? staticLit
          : ((solarCycle(a, customPack(db)?.environment).naturalLit || anyLampLit) && !blackout)
      );

      if (lit && hoursAbove200 > 0) {
        growthPoints += 180 * hoursAbove200;
      }
      moisture = m1;
    }
  }

  const finalMoisture = Math.min(1000, Math.max(0, Math.round(moisture)));
  const finalGrowth = Math.max(0, Math.round(growthPoints));
  const stage = stageForGrowth(finalGrowth);
  const hydrated = Boolean(ps.hydrated || rained) && finalMoisture >= 200;
  return {
    stage,
    moisture: finalMoisture,
    growthPoints: finalGrowth,
    hydrated,
    waterUnits: ps.waterUnits ?? 0,
    harvestedCount: ps.harvestedCount ?? 0,
    lastEvaluatedAt: at,
    revision: ps.revision,
  };
}

export function readEntityNotes(db, targetId, { includeAuthorId = false, limit = 16 } = {}) {
  if (!hasTable(db, 'world_notes')) return [];
  const hasSocial = hasTable(db, 'social_actors');
  const rows = hasSocial
    ? db.prepare(`SELECT n.noteId, n.authorId, coalesce(d.displayName, n.authorId) AS authorName, n.text, n.createdAt
        FROM world_notes n LEFT JOIN social_actors d ON d.personaId=n.authorId
        WHERE n.targetType='entity' AND n.targetId=?
        ORDER BY n.createdAt ASC, n.rowid ASC LIMIT ?`).all(targetId, limit)
    : db.prepare(`SELECT n.noteId, n.authorId, n.authorId AS authorName, n.text, n.createdAt
        FROM world_notes n
        WHERE n.targetType='entity' AND n.targetId=?
        ORDER BY n.createdAt ASC, n.rowid ASC LIMIT ?`).all(targetId, limit);
  return rows.map(r => includeAuthorId
    ? { noteId: r.noteId, authorId: r.authorId, authorName: r.authorName, text: r.text, createdAt: r.createdAt }
    : { noteId: r.noteId, authorName: r.authorName, text: r.text, createdAt: r.createdAt });
}

export function readBulletinNotices(db, entityId, { limit = 12 } = {}) {
  if (!hasTable(db, 'world_bulletin_notices')) return [];
  return db.prepare(`SELECT noticeId, title, body, revision, createdAt, updatedAt
    FROM world_bulletin_notices
    WHERE entityId=?
    ORDER BY createdAt ASC, rowid ASC LIMIT ?`).all(entityId, limit)
    .map(r => ({
      noticeId: r.noticeId,
      title: r.title,
      text: r.body,
      revision: r.revision,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
}

// Historical low-level callers do not install a manifest. Derive only their
// original square fixtures from the legacy catalog, not a second descriptor.
function legacySystemFixtures() {
  const fixtures = [];
  for (const [id, defId] of Object.entries(ENTITY_DEFAULTS)) {
    const def = getDef(defId);
    if (def?.fixture?.systemOnly) fixtures.push({ id, defId, name: def.defaultName, placeId: 'square',
      role: def.fixture.template === 'bulletin' ? 'bulletin' : 'eternal_lamp' });
  }
  return fixtures;
}

export function isProtectedEntity(db, entityId) {
  const pack = customPack(db);
  if (!pack) return SYSTEM_PROTECTED_ENTITY_IDS.has(entityId);
  return !!(pack.catalog.systemFixtures?.some(f => f.id === entityId) ||
    pack.catalog.protectedEntityIds?.includes(entityId) || pack.protectedEntityIds?.includes(entityId));
}

export function ensureSystemFixtures(db, pack, at = null) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  pack = worldPackOf(db) ?? pack;
  const custom = pack != null && pack.id !== 'preset.seaside';
  if (!custom && (!hasTable(db, 'world_places') || !db.prepare("SELECT 1 FROM world_places WHERE id='square'").get())) {
    return { ensured: [] };
  }
  const ensured = [];
  for (const f of pack ? pack.catalog.systemFixtures ?? [] : legacySystemFixtures()) {
    const bulletin = f.role === 'bulletin';
    valid(bulletin || f.role === 'eternal_lamp');
    const template = bulletin ? 'bulletin' : 'lamp';
    const capacity = bulletin ? 12 : 1;
    const old = entityById(db, f.id);
    if (old) {
      if (custom) valid(old.defId === f.defId && old.placeId === f.placeId && old.fixed === 1 && old.rule === RULE &&
        old.template === template && old.source === 'built_in' && !old.affordances.length && (bulletin || old.state.lit === true));
      continue;
    }
    if (custom) valid(floorCount(db, f.placeId) < 64 && !!db.prepare('SELECT 1 FROM world_places WHERE id=?').get(f.placeId));
    ensure(db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES(?,?,?,1,1,NULL,'[]',?,NULL,NULL,?,1)`).run(f.id, f.defId, f.name, f.placeId, defaultState(template)));
    ensure(db.prepare(`INSERT INTO entity_fixtures(entityId,template,capacity,affordances,source)
      VALUES(?,?,?,'[]','built_in')`).run(f.id, template, capacity));
    ensured.push(f.id);
  }
  return { ensured };
}

export function ensureSquareSystemFixtures(db, at = null) {
  return ensureSystemFixtures(db, worldPackOf(db), at);
}

export function checkEntityRemovable(db, entityId, { nowMs = null } = {}) {
  if (typeof entityId !== 'string' || !entityId.trim() || !hasTable(db, 'world_entities')) {
    return { removable: false, reasonCode: 'NOT_AVAILABLE', reason: '对象不存在或已离场' };
  }
  const row = db.prepare(`SELECT e.id, e.defId, e.name, e.rule, e.fixed, e.owner, e.users, e.placeId, e.holderId, e.parentId, e.revision,
      ef.template AS facTemplate, ef.source AS facSource,
      ec.capacity AS containerCapacity, ec.acceptTags,
      cm.kind AS consumableKind,
      rd.rule AS readableRule
    FROM world_entities e
    LEFT JOIN entity_fixtures ef ON ef.entityId=e.id
    LEFT JOIN entity_containers ec ON ec.entityId=e.id
    LEFT JOIN entity_consumables cm ON cm.entityId=e.id
    LEFT JOIN entity_readables rd ON rd.entityId=e.id
    WHERE e.id=?`).get(entityId);
  if (!row || row.rule !== RULE || (row.placeId === null && row.holderId === null && row.parentId === null)) {
    return { removable: false, reasonCode: 'NOT_AVAILABLE', reason: '对象不存在或已离场' };
  }
  if (isProtectedEntity(db, row.id) || row.facSource === 'built_in' || (!customPack(db) && row.facSource === 'seed')) {
    return { removable: false, reasonCode: 'PROTECTED_ENTITY', reason: '系统固有核心设施不可移除' };
  }
  if (row.owner !== null || row.users !== '[]') {
    return { removable: false, reasonCode: 'NOT_AVAILABLE', reason: '私有对象不可移除' };
  }
  if (row.holderId !== null) {
    return { removable: false, reasonCode: 'HELD_BY_ACTOR', reason: '该物品当前由角色随身携带，不可直接移除' };
  }
  let root = row;
  let depth = 0;
  while (!root.placeId && root.parentId) {
    if (++depth > MAX_DEPTH) {
      return { removable: false, reasonCode: 'NOT_AVAILABLE', reason: '非公开地点对象不可移除' };
    }
    root = db.prepare('SELECT id, rule, owner, users, placeId, holderId, parentId FROM world_entities WHERE id=?').get(root.parentId);
    if (!root || root.rule !== RULE || root.owner !== null || root.users !== '[]' || root.holderId !== null) {
      return { removable: false, reasonCode: 'NOT_AVAILABLE', reason: '非公开地点对象不可移除' };
    }
  }
  if (!root.placeId) {
    return { removable: false, reasonCode: 'NOT_AVAILABLE', reason: '非公开地点对象不可移除' };
  }
  const isPublicPlace = hasTable(db, 'town_public_places')
    ? !!db.prepare('SELECT 1 FROM town_public_places WHERE id=?').get(root.placeId)
    : (hasTable(db, 'world_place_meta')
      ? !!db.prepare('SELECT 1 FROM world_places p JOIN world_place_meta m ON m.placeId=p.id WHERE p.id=? AND m.isPrivate=0 AND m.isolatedZone IS NULL').get(root.placeId)
      : !!db.prepare('SELECT 1 FROM world_places WHERE id=?').get(root.placeId));
  if (!isPublicPlace) {
    return { removable: false, reasonCode: 'NOT_AVAILABLE', reason: '非公开地点对象不可移除' };
  }
  if (db.prepare('SELECT 1 FROM world_entities WHERE parentId=? AND rule=1 LIMIT 1').get(row.id)) {
    return { removable: false, reasonCode: 'CONTAINER_NOT_EMPTY', reason: '请先移除容器内的物品后再删除空容器' };
  }
  if (row.facTemplate && hasTable(db, 'entity_craft_jobs') && db.prepare('SELECT 1 FROM entity_craft_jobs WHERE entityId=?').get(row.id)) {
    return { removable: false, reasonCode: 'TARGET_OCCUPIED', reason: '工位正在加工或尚有成品未取回' };
  }
  if (hasTable(db, 'entity_occupancy') && db.prepare('SELECT 1 FROM entity_occupancy WHERE entityId=? LIMIT 1').get(row.id)) {
    return { removable: false, reasonCode: 'TARGET_OCCUPIED', reason: '该物品/设施当前正在被角色使用，请稍后再试' };
  }
  const ms = nowMs ?? (hasTable(db, 'ema_store') ? (db.prepare('SELECT host_ms FROM ema_store WHERE singleton=1').get()?.host_ms ?? 0) : 0);
  if (hasTable(db, 'entity_transient_occupancy') &&
      db.prepare('SELECT 1 FROM entity_transient_occupancy WHERE entityId=? AND untilMs>? LIMIT 1').get(row.id, ms)) {
    return { removable: false, reasonCode: 'TARGET_OCCUPIED', reason: '该物品/设施当前正在被角色使用，请稍后再试' };
  }
  if (hasTable(db, 'mat_activities') &&
      db.prepare("SELECT 1 FROM mat_activities WHERE itemId=? AND status='active' LIMIT 1").get(row.id)) {
    return { removable: false, reasonCode: 'TARGET_OCCUPIED', reason: '该物品/设施当前正在被角色使用，请稍后再试' };
  }
  const shape = shapeOfEntity(row, db);
  const kind = row.facTemplate ? 'facility'
    : shape ? shape
    : row.readableRule === 1 ? 'book'
    : row.consumableKind ?? 'item';
  return { removable: true, entity: { ...row, shape, kind, rootPlaceId: root.placeId } };
}

export function detachPublicEntity(db, { entityId, receiptId, at, nowMs = null }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  const check = checkEntityRemovable(db, entityId, { nowMs });
  if (!check.removable) {
    throw Error(check.reasonCode === 'NOT_AVAILABLE' ? 'NOT_AVAILABLE' : 'CONFLICT');
  }
  const ent = check.entity;
  if (ent.shape === 'vessel') {
    const portionRows = db.prepare('SELECT batch, ordinal, revision FROM entity_portions WHERE vesselId=? ORDER BY batch, ordinal').all(entityId);
    for (let idx = 0; idx < portionRows.length; idx++) {
      const unit = portionRows[idx];
      ensure(db.prepare(`UPDATE entity_portions SET vesselId=NULL, consumedBy=?, revision=revision+1
        WHERE batch=? AND ordinal=? AND revision=? AND vesselId=? AND consumedBy IS NULL`)
        .run(idx === 0 ? receiptId : `${receiptId}:${idx}`, unit.batch, unit.ordinal, unit.revision, entityId));
    }
  }
  if (hasTable(db, 'entity_consumables')) {
    db.prepare('UPDATE entity_consumables SET portions=0 WHERE entityId=? AND portions>0').run(entityId);
  }
  if (hasTable(db, 'entity_transient_occupancy')) {
    db.prepare('DELETE FROM entity_transient_occupancy WHERE entityId=?').run(entityId);
  }
  if (hasTable(db, 'mat_activities')) {
    db.prepare(`UPDATE mat_activities SET status='cancelled', stage='cancelled', reasonCode='REMOVED',
        due=NULL, lease=NULL, untilMs=0, revision=revision+1
      WHERE itemId=? AND action='read' AND status='paused'`).run(entityId);
  }
  ensure(db.prepare(`UPDATE world_entities SET fixed=0, placeId=NULL, holderId=NULL, parentId=NULL, revision=revision+1
    WHERE id=? AND revision=? AND rule=1`).run(entityId, ent.revision));
  if (ent.parentId) {
    ensure(db.prepare('UPDATE world_entities SET revision=revision+1 WHERE id=? AND rule=1').run(ent.parentId));
  }
  return {
    entityId: ent.id,
    name: ent.name,
    kind: ent.kind,
    placeId: ent.rootPlaceId,
    directPlaceId: ent.placeId,
    parentId: ent.parentId,
    beforeRevision: ent.revision,
    afterRevision: ent.revision + 1,
  };
}

export function ensureEntityTables(db) {
  const hasEntities = hasTable(db, 'world_entities');
  const hasLegacy = ['world_items', 'world_objects', 'world_facilities', 'mat_items']
    .some(name => hasTable(db, name));
  if (!hasEntities && hasLegacy) {
    migrateLegacyTablesToEntities(db);
    ensurePlantLifecycleColumns(db);
    return;
  }
  createUnifiedSchema(db);
  ensurePlantLifecycleColumns(db);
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

// Transfer only each top-level location into private custody. A descendant
// keeps its one parent, ownership, contents and version. No floor slot, fixture,
// work order or material is created, consumed or transferred to another world.
export function depositInventory(db, { personaId, transferId }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  db.prepare('DELETE FROM entity_transient_occupancy WHERE personaId=?').run(personaId);
  const roots = db.prepare(`INSERT INTO entity_deposits(entityId,personaId,placeId,transferId)
    SELECT e.id,a.id,a.place,? FROM world_entities e JOIN world_actors a ON a.id=e.holderId
    WHERE e.holderId=?`).run(transferId, personaId).changes;
  if (db.prepare(`UPDATE world_entities SET holderId=NULL,revision=revision+1 WHERE holderId=?`)
    .run(personaId).changes !== roots) throw Error('RESOURCE_FENCE');
}

export function handCount(db, personaId) {
  return db.prepare('SELECT count(*) n FROM world_entities WHERE holderId=?').get(personaId).n;
}

function presentOccupants(db, entityId) {
  return db.prepare(`SELECT count(*) n FROM entity_occupancy o WHERE o.entityId=? AND ${residentSQL(db, 'o.personaId')}`)
    .get(entityId).n;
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
      : presentOccupants(db, entityId))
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
    : presentOccupants(db, facilityId);
  return { ...f, occupied, affordances: JSON.parse(f.affordances), state: f.state ? JSON.parse(f.state) : {} };
}

export function acquireFacilityOccupancy(db, { facilityId, personaId, receiptId, activityId = null, since }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  const f = db.prepare(`SELECT e.id,ef.template,ef.capacity FROM world_entities e
    JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.id=?`).get(facilityId);
  if (!f || !OCCUPIABLE_TEMPLATES.has(f.template) || !isResident(db, personaId)) throw Error('NOT_AVAILABLE');
  if (db.prepare('SELECT 1 FROM entity_occupancy WHERE personaId=? AND entityId<>?').get(personaId, facilityId)) throw Error('NOT_AVAILABLE');
  const existing = db.prepare('SELECT * FROM entity_occupancy WHERE entityId=? AND personaId=?').get(facilityId, personaId);
  if (existing) {
    if (!activityId) throw Error('NOT_AVAILABLE');
    db.prepare('UPDATE entity_occupancy SET activityId=? WHERE entityId=? AND personaId=?').run(activityId, facilityId, personaId);
    return;
  }
  const occupied = presentOccupants(db, facilityId);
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
  const def = getDef(defId, db);
  valid(!!def && !!db.prepare('SELECT 1 FROM world_places WHERE id=?').get(placeId));
  valid(floorCount(db, placeId) < limit);
  const entityId = givenId ?? randomUUID();
  valid(id(entityId) && !db.prepare('SELECT 1 FROM world_entities WHERE id=?').get(entityId));
  const entityName = name ?? def.defaultName;
  valid(typeof entityName === 'string' && !!entityName.trim() && entityName.length <= 64 && entityName.isWellFormed() && !entityName.includes('\0'));
  const tags = defaultTagsFor(defId, db);
  const consSpec = consumable !== undefined
    ? consumable
    : (def.consumable ? { kind: def.consumable.kind, total: def.consumable.total ?? 1, portions: def.consumable.portions ?? 1 } : null);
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
  const pack = customPack(db);
  for (const f of facilities) {
    valid(f && typeof f === 'object' && id(f.id) && typeof f.name === 'string' && !!f.name.trim() && f.name.length <= 64 &&
      !!db.prepare('SELECT 1 FROM world_places WHERE id=?').get(f.placeId));
    const defId = resolveDefId(f, db);
    const fixture = getDef(defId, db)?.fixture;
    const template = f.template ?? (pack ? fixture?.template : null);
    valid(isSystemFixtureTemplate(template, db));
    if (pack) valid((!f.defId || defId === f.defId) && fixture?.template === template && template !== 'bulletin');
    const capacity = f.capacity ?? 1;
    valid(Number.isSafeInteger(capacity) && capacity >= 1 && capacity <= 16);
    const affordances = pack ? fixture.affordances : f.affordances ?? defaultAffordances(template);
    valid(Array.isArray(affordances) && affordances.length <= 8 && affordances.every(a => typeof a === 'string' && a.trim()));
    valid(f.state === undefined || (f.state && typeof f.state === 'object' && !Array.isArray(f.state) && JSON.stringify(f.state).length <= 1024));
    const state = defaultState(template, f.state);
    if (idempotent) {
      const prior = db.prepare(`SELECT e.*,ef.template,ef.capacity,ef.affordances,ef.source FROM world_entities e
        JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.id=?`).get(f.id);
      if (prior) {
        valid((!pack || prior.defId === defId) && prior.template === template && prior.placeId === f.placeId && prior.capacity === capacity && prior.name === f.name &&
          prior.affordances === JSON.stringify(affordances) && prior.source === 'seed' && prior.rule === 1);
        continue;
      }
    }
    valid(!db.prepare('SELECT 1 FROM world_entities WHERE id=?').get(f.id));
    valid(floorCount(db, f.placeId) < limit);
    ensure(db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES(?,?,?,1,1,NULL,'[]',?,NULL,NULL,?,1)`).run(f.id, defId, f.name, f.placeId, state));
    ensure(db.prepare("INSERT INTO entity_fixtures(entityId,template,capacity,affordances,source) VALUES(?,?,?,?,'seed')")
      .run(f.id, template, capacity, JSON.stringify(affordances)));
    if (template === 'shelf') {
      ensure(db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,1,0,?)')
        .run(f.id, capacity, '["book"]'));
    }
    if (template === 'planter') {
      db.prepare('INSERT OR IGNORE INTO world_plant_states(itemId,hydrated,waterUnits,lastWateredAt,lastSourceId,revision) VALUES(?,0,0,NULL,NULL,1)').run(f.id);
    }
  }
}

export function seedPlantStates(db, items = [], idempotent = false, at = null) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (item && (item.template === 'planter' || (!customPack(db) && (item.id === 'plant' || item.defId === 'herb.mint_plant' || item.defId === 'fixture.planter')))) {
      if (idempotent) {
        db.prepare('INSERT OR IGNORE INTO world_plant_states(itemId,hydrated,waterUnits,lastWateredAt,lastSourceId,revision,lastEvaluatedAt) VALUES(?,0,0,NULL,NULL,1,?)').run(item.id, at);
      } else {
        ensure(db.prepare('INSERT INTO world_plant_states(itemId,hydrated,waterUnits,lastWateredAt,lastSourceId,revision,lastEvaluatedAt) VALUES(?,0,0,NULL,NULL,1,?)').run(item.id, at));
      }
    }
  }
}

export function buildFacility(db, { id: facId, defId: givenDefId, name, placeId, template, capacity = 1, source = 'I11', limit = 64, at = null }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  valid(id(facId) && isValidFixtureTemplate(template, db) && Number.isSafeInteger(capacity) && capacity >= 1 && capacity <= 16);
  if (floorCount(db, placeId) >= limit) throw Error('NOT_AVAILABLE');
  const defId = resolveDefId({ defId: givenDefId, template, name }, db);
  const def = getDef(defId, db);
  if (customPack(db)) valid((!givenDefId || givenDefId === defId) && def?.fixture?.template === template);
  const affordances = def?.fixture?.affordances ? [...def.fixture.affordances] : defaultAffordances(template);
  const state = defaultState(template);
  ensure(db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
    VALUES(?,?,?,1,1,NULL,'[]',?,NULL,NULL,?,1)`).run(facId, defId, name, placeId, state));
  ensure(db.prepare('INSERT INTO entity_fixtures(entityId,template,capacity,affordances,source) VALUES(?,?,?,?,?)')
    .run(facId, template, capacity, JSON.stringify(affordances), source));
  if (template === 'shelf') {
    ensure(db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,1,0,?)')
      .run(facId, capacity, '["book"]'));
  }
  if (template === 'planter') {
    ensure(db.prepare('INSERT INTO world_plant_states(itemId,hydrated,waterUnits,lastWateredAt,lastSourceId,revision,lastEvaluatedAt) VALUES(?,0,0,NULL,NULL,1,?)').run(facId, at));
  }
}

export function upgradeLegacyCookware(db) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if (customPack(db)) return 0;
  if (!hasTable(db, 'world_entities') || !hasTable(db, 'entity_fixtures')) return 0;
  const rows = db.prepare(`SELECT e.id, e.name, e.defId, e.revision, ef.template, ef.affordances
    FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id
    WHERE e.defId='fixture.cookware' ORDER BY e.id`).all();
  let upgraded = 0;
  for (const row of rows) {
    if (!LEGACY_POT_NAME_RE.test(row.name)) continue;
    ensure(db.prepare("UPDATE world_entities SET defId='fixture.cookware.pot', revision=revision+1 WHERE id=? AND revision=?")
      .run(row.id, row.revision));
    ensure(db.prepare("UPDATE entity_fixtures SET template='cookware_pot', affordances='[\"brew\",\"discard\"]' WHERE entityId=?")
      .run(row.id));
    upgraded++;
  }
  return upgraded;
}

export function seedCraftResources(db, { facilities = [], items = [], at, limit = 64 } = {}) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  if (hasTable(db, 'world_plant_states')) {
    db.prepare('UPDATE world_plant_states SET lastEvaluatedAt=coalesce(lastWateredAt,?) WHERE lastEvaluatedAt IS NULL').run(at);
  }
  for (const f of facilities) {
    const row = db.prepare('SELECT e.revision, ef.affordances FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.id=?').get(f.id);
    const nextAff = JSON.stringify(f.affordances);
    if (row && row.affordances !== nextAff) {
      ensure(db.prepare('UPDATE entity_fixtures SET affordances=? WHERE entityId=?').run(nextAff, f.id));
      ensure(db.prepare('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?').run(f.id, row.revision));
    }
  }
  for (const item of items) {
    if (db.prepare('SELECT 1 FROM world_entities WHERE id=?').get(item.id)) continue;
    let parentId = item.parentId ?? null;
    let placeId = parentId ? null : (item.placeId ?? null);
    if (parentId) {
      const cap = db.prepare('SELECT capacity FROM entity_containers WHERE entityId=?').get(parentId)?.capacity ?? 0;
      const used = db.prepare('SELECT count(*) n FROM world_entities WHERE parentId=?').get(parentId).n;
      if (used >= cap) {
        parentId = null;
        placeId = item.placeId ?? 'kitchen';
      }
    }
    if (placeId) valid(floorCount(db, placeId) < limit);
    ensure(db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES(?,?,?,1,0,NULL,'[]',?,NULL,?,'{}',1)`).run(item.id, item.defId, item.name, placeId, parentId));
    if (item.kind === 'book') {
      const pages = item.pages ?? [];
      ensure(db.prepare('INSERT INTO entity_readables(entityId,rule,total,contentRevision) VALUES(?,?,?,1)').run(item.id, RULE, pages.length));
      const ins = db.prepare('INSERT INTO mat_pages VALUES(?,?,?,?,?)');
      for (let i = 0; i < pages.length; i++) ins.run(item.id, 1, i + 1, pages[i], digest(pages[i]));
    } else {
      const portions = item.portions ?? 1;
      const tags = JSON.stringify(defaultTagsFor(item.defId));
      ensure(db.prepare('INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,?,?)')
        .run(item.id, item.kind, RULE, portions, portions, tags));
      ensure(db.prepare('INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,?,?,?,?)')
        .run(item.id, `env:craft_seed:${item.id}`, RULE, at, digest({ id: item.id, defId: item.defId, at }), portions));
    }
    if (placeId && isEnvironmentEnabled(db)) settleEntitySurface(db, item.id, at);
  }
}

export function buildObject(db, { id: objId, defId: givenDefId, name, placeId, parentId = null, shape, capacity = 0, transparent = false, fixed = false, at, source = 'I11', limit = 64 }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  if (parentId != null) {
    valid(!fixed && placeId == null);
    const parent = db.prepare(`SELECT e.id,e.rule,e.owner,e.users,ec.capacity,ec.acceptTags
      FROM world_entities e JOIN entity_containers ec ON ec.entityId=e.id WHERE e.id=?`).get(parentId);
    valid(!!parent && parent.rule === 1 && parent.owner === null && parent.users === '[]' &&
      !(parent.capacity === 0 && parent.acceptTags === '[]') && parent.capacity > 0);
    if (db.prepare('SELECT count(*) n FROM world_entities WHERE parentId=?').get(parentId).n >= parent.capacity) {
      throw Error('CONTAINER_FULL');
    }
  } else {
    if (floorCount(db, placeId) >= limit) throw Error('NOT_AVAILABLE');
  }
  const bin = shape === 'vessel' || shape === 'storage';
  valid(id(objId) && ['panel', 'storage', 'vessel', 'solid'].includes(shape) && (bin ? capacity > 0 && capacity <= 64 : capacity === 0));
  const defId = resolveDefId({ defId: givenDefId, shape, name }, db);
  ensure(db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
    VALUES(?,?,?,1,?,NULL,'[]',?,NULL,?,'{}',1)`).run(objId, defId, name, +fixed, placeId ?? null, parentId ?? null));
  if (shape === 'panel' || shape === 'storage') {
    ensure(db.prepare('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,0,?,?)')
      .run(objId, capacity, +!!(transparent && shape === 'panel'), shape === 'panel' ? '[]' : null));
  } else if (shape === 'vessel') {
    ensure(db.prepare('INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,0,?)')
      .run(objId, 'water', RULE, capacity, JSON.stringify(defaultTagsFor(defId, db))));
  }
  ensure(db.prepare('INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,?,?,?,0)')
    .run(objId, digest([source, objId, RULE]), RULE, at, digest({ id: objId, name, shape, placeId, capacity, transparent, source })));
}


export function reviseReadableEntity(db, { entityId, mode, pages }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEntityTables(db);
  const book = db.prepare(`SELECT e.id,e.defId,e.name,e.rule,e.owner,e.users,e.placeId,e.holderId,e.parentId,e.revision,
      rd.rule AS readableRule,rd.total,rd.contentRevision
    FROM world_entities e JOIN entity_readables rd ON rd.entityId=e.id
    WHERE e.id=?`).get(entityId);
  if (!book || book.rule !== 1 || book.readableRule !== 1 || book.owner !== null || book.users !== '[]') {
    throw Error('NOT_AVAILABLE');
  }
  const oldRev = book.contentRevision;
  const oldPages = db.prepare('SELECT body FROM mat_pages WHERE itemId=? AND contentRevision=? ORDER BY page ASC')
    .all(entityId, oldRev).map(r => r.body);
  if (oldPages.length !== book.total) throw Error('NEEDS_ATTENTION');
  const finalPages = mode === 'append' ? [...oldPages, ...pages] : [...pages];
  if (finalPages.length < 1 || finalPages.length > 50) throw Error('INVALID_ARGUMENT');
  const newRev = oldRev + 1;
  const newEntityRevision = book.revision + 1;

  ensure(db.prepare('UPDATE world_entities SET revision=? WHERE id=? AND revision=? AND rule=1')
    .run(newEntityRevision, entityId, book.revision));
  ensure(db.prepare('UPDATE entity_readables SET total=?,contentRevision=? WHERE entityId=? AND contentRevision=? AND rule=1')
    .run(finalPages.length, newRev, entityId, oldRev));
  const insertPage = db.prepare('INSERT INTO mat_pages(itemId,contentRevision,page,body,checksum) VALUES(?,?,?,?,?)');
  for (let i = 0; i < finalPages.length; i++) {
    insertPage.run(entityId, newRev, i + 1, finalPages[i], digest(finalPages[i]));
  }

  const openReads = db.prepare(`SELECT activityId,status FROM mat_activities
    WHERE itemId=? AND action='read' AND status IN ('active','paused')`).all(entityId);
  for (const act of openReads) {
    if (act.status === 'active') {
      db.prepare('DELETE FROM entity_occupancy WHERE activityId=?').run(act.activityId);
    }
  }
  if (mode === 'append') {
    db.prepare(`UPDATE mat_activities SET status='paused',stage='paused',
        reasonCode=coalesce(reasonCode,'REVISED'),contentRevision=?,total=?,itemRevision=?,
        due=NULL,lease=NULL,untilMs=0,revision=revision+1
      WHERE itemId=? AND action='read' AND status IN ('active','paused')`)
      .run(newRev, finalPages.length, newEntityRevision, entityId);
    db.prepare('UPDATE mat_cursors SET contentRevision=? WHERE itemId=?').run(newRev, entityId);
  } else {
    db.prepare(`UPDATE mat_activities SET status='cancelled',stage='cancelled',
        reasonCode='REVISED',due=NULL,lease=NULL,untilMs=0,revision=revision+1
      WHERE itemId=? AND action='read' AND status IN ('active','paused')`)
      .run(entityId);
    db.prepare('UPDATE mat_cursors SET contentRevision=?,progress=0 WHERE itemId=?').run(newRev, entityId);
  }

  return {
    id: entityId,
    name: book.name,
    fromContentRevision: oldRev,
    toContentRevision: newRev,
    pageCount: finalPages.length,
    pages: finalPages,
  };
}

function shapeOfEntity(row, db) {
  if (row.containerCapacity != null) {
    return (row.containerCapacity === 0 && row.acceptTags === '[]') ? 'panel' : 'storage';
  }
  const cat = getDef(row.defId, db)?.category;
  if (cat === 'vessel') return 'vessel';
  if (cat === 'solid') return 'solid';
  return null;
}

function objectEvidence(db) {
  const stock = db.prepare('SELECT count(*) n FROM entity_portions WHERE vesselId=?');
  const originById = db.prepare('SELECT rule,sourceEvent,initialPortions FROM entity_origins WHERE entityId=?');
  const batchById = db.prepare('SELECT count(*) n,coalesce(max(ordinal),0) last FROM entity_portions WHERE batch=?');
  const units = key => stock.get(key).n;
  function supported(e) {
    if (e.rule !== RULE) return false;
    const origin = originById.get(e.id);
    const isVessel = e.consumableKind === 'water' && getDef(e.defId, db)?.category === 'vessel';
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

// Readiness is a projection of the world clock. No poller, automatic transfer
// or write on observation. Neither a map nor a bystander sees the private job.
function fixtureState(state, readyAt, at) {
  const result = state ? JSON.parse(state) : {};
  if (readyAt != null) result.craftStage = at != null && at >= readyAt ? 'ready' : 'processing';
  return result;
}

export function publicFacilities(db) {
  if (!hasTable(db, 'world_entities') || !hasTable(db, 'entity_fixtures')) return [];
  const work = hasTable(db, 'entity_craft_jobs') ? db.prepare('SELECT readyAt FROM entity_craft_jobs WHERE entityId=?') : null;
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
      WHERE ${residentSQL(db, 'a.id')} ORDER BY o.since,o.personaId`).all()) {
      let arr = occByFac.get(row.entityId);
      if (!arr) occByFac.set(row.entityId, arr = []);
      arr.push(row.displayName);
    }
  }
  const atTick = hasTable(db, 'world_clock') ? (db.prepare('SELECT tick FROM world_clock').get()?.tick ?? null) : null;
  return db.prepare(`SELECT e.id,e.defId,e.name,e.placeId,e.owner,e.users,e.state,
      ef.template,ef.capacity,ef.affordances,
      ec.capacity AS containerCapacity,ec.opened,ec.acceptTags,
      p.name AS placeName,b.texture,
      (SELECT count(*) FROM entity_occupancy o WHERE o.entityId=e.id AND ${residentSQL(db, 'o.personaId')}) AS occCount,
      ps.hydrated,ps.waterUnits,ps.lastEvaluatedAt,ps.lastWateredAt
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
      const notes = r.template === 'noteboard' ? readEntityNotes(db, r.id, { limit: r.capacity }) : null;
      const bulletins = r.template === 'bulletin' ? readBulletinNotices(db, r.id, { limit: r.capacity }) : null;
      const plantEval = r.hydrated !== null ? evaluatePlantState(db, r.id, atTick ?? r.lastEvaluatedAt ?? r.lastWateredAt ?? 0) : null;
      const affordances = inactiveDefinition(db, r.defId) ? [] : JSON.parse(r.affordances);
      if (!inactiveDefinition(db, r.defId) && !customPack(db) && plantEval?.stage === 'harvestable' && !affordances.includes('harvest')) affordances.push('harvest');
      return {
        id: r.id,
        defId: r.defId,
        name: r.name,
        placeId: r.placeId,
        kind: 'facility',
        template: r.template,
        capacity: r.capacity,
        occupied: bulletins ? bulletins.length : notes ? notes.length : proj ? proj.occupied : r.occCount,
        affordances,
        state: fixtureState(r.state, work?.get(r.id)?.readyAt, atTick),
        occupants: occByFac.get(r.id) ?? [],
        texture: !!r.texture,
        ...(proj && { contents: proj.contents }),
        ...(notes && { notes }),
        ...(bulletins && { bulletins, readOnlyForActors: true }),
        ...(plantEval && { hydrated: plantEval.hydrated, waterUnits: plantEval.waterUnits, stage: plantEval.stage, moisture: plantEval.moisture }),
      };
    });
}

// Public map has no actor privileges. Only direct unowned floor entities in public lit places are shown.
// Unowned public storage containers include `occupied` and unowned `contents` on the container itself,
// never flattened into the top-level floor list.
export function publicFloorEntities(db) {
  if (!hasTable(db, 'world_entities')) return [];
  const { units, supported } = objectEvidence(db);
  const atTick = hasTable(db, 'world_clock') ? (db.prepare('SELECT tick FROM world_clock').get()?.tick ?? null) : null;
  return db.prepare(`SELECT e.id,e.defId,e.name,e.placeId,e.rule,e.fixed,
      ec.capacity AS containerCapacity,ec.opened,ec.transparent,ec.acceptTags,
      cm.kind AS consumableKind,cm.total AS consumableTotal,cm.portions AS consumablePortions,
      rd.total AS readableTotal,
      orig.sourceEvent AS originSourceEvent,
      ps.hydrated,ps.waterUnits,ps.lastEvaluatedAt,ps.lastWateredAt,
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
      const shape = shapeOfEntity(r, db);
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
      const plantEval = r.hydrated !== null ? evaluatePlantState(db, r.id, atTick ?? r.lastEvaluatedAt ?? r.lastWateredAt ?? 0) : null;
      return {
        id: r.id, defId: r.defId, name: r.name, placeId: r.placeId, kind,
        ...(r.consumablePortions > 0 && { portions: r.consumablePortions }),
        ...(plantEval && {
          template: 'planter',
          hydrated: plantEval.hydrated,
          waterUnits: plantEval.waterUnits,
          stage: plantEval.stage,
          moisture: plantEval.moisture,
          uses: plantEval.stage === 'harvestable' ? ['water', 'harvest'] : ['water'],
        }),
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

// A plain output needs one slot per unit. V8 consumables stack on the floor
// only. Use the same placement rule before deduction and against committed slots.
function craftPlacement({ kind, portions }, v8, hands, floor) {
  if (hands < 0 || floor < 0) return null;
  if (kind === 'item' || kind === 'material') {
    return portions <= hands + floor ? { count: portions, held: Math.min(hands, portions), units: 0 } : null;
  }
  if (v8 && portions > 1) {
    if (floor > 0) return { count: 1, held: 0, units: portions };
    return portions <= hands ? { count: portions, held: portions, units: 1 } : null;
  }
  return hands || floor ? { count: 1, held: hands ? 1 : 0, units: portions } : null;
}

export function objectRules(db, clock, body, limit) {
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  ensureEntityTables(db);
  const { units, supported } = objectEvidence(db);
  let jobAt;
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
        cm.recovery AS consumableRecovery, cm.quality AS consumableQuality, cm.flavor AS consumableFlavor, cm.sensation AS consumableSensation, cm.temperatureDelta AS consumableTemperatureDelta,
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
      const parentShape = row && shapeOfEntity(row, db);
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
      const defId = resolveDefId({ id: o.id, defId: o.defId, shape, name: o.name }, db);
      ensure(run(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,?,?,?,?,?,?,?,?,?,'{}',1)`,
        o.id, defId, o.name, RULE, +fixed, owner, JSON.stringify(users), o.placeId ?? null, o.holder ?? null, o.inside ?? null));
      if (shape === 'panel' || shape === 'storage') {
        ensure(run('INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,?,?,?,?)',
          o.id, capacity, +opened, +transparent, shape === 'panel' ? '[]' : null));
      } else if (shape === 'vessel') {
        ensure(run('INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,?,?,?,?,?)',
          o.id, 'water', RULE, capacity, water, JSON.stringify(defaultTagsFor(defId, db))));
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
      valid(path(map, o) && slots(o.id) <= (shapeOfEntity(o, db) === 'storage' ? o.containerCapacity : 0));
      if (o.placeId) placesSeen.add(o.placeId);
    }
    for (const placeId of placesSeen) valid(floorCount(db, placeId) <= limit);
  }

  const permitted = (o, who) => !o.owner || o.owner === who || JSON.parse(o.users).includes(who);
  const usable = (o, who) => permitted(o, who) && !o.busy;
  const tagsOf = o => {
    const base = defaultTagsFor(o.defId, db);
    if (o.consumableTags) {
      try {
        for (const t of JSON.parse(o.consumableTags)) if (!base.includes(t)) base.push(t);
      } catch { /* ignore malformed */ }
    }
    return base;
  };
  const craftTagsOf = o => {
    const tags = tagsOf(o);
    if ((o.defId === 'ingredient.custom' || o.defId === 'food.custom') &&
        tags.some(t => !['edible', 'ingredient', 'food'].includes(t))) {
      return tags.filter(t => t !== 'ingredient' && t !== 'food');
    }
    return tags;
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
    if (!s.lit || !isResident(db, s.viewer.personaId)) return;
    const envEnabled = isEnvironmentEnabled(db);
    const envAt = envEnabled ? clock() : null;
    const pack = customPack(db);
    const grants = grantsFor(s.viewer.personaId);
    const who = s.viewer.personaId;
    // A fresh turn may collect across restarts. Never extend the original
    // turn's authority: both the observation and commit use current grants.
    const recipes = catalogPack(db);
    if (recipes && !jobAt && hasTable(db, 'entity_craft_jobs')) jobAt = db.prepare('SELECT * FROM entity_craft_jobs WHERE entityId=?');
    const evaluator = recipes && createCraftEvaluator(recipes);
    const craftGrant = recipes && grants?.has('use') && s.viewer.ecologyV6 && get(`SELECT 1 FROM people
      WHERE personaId=? AND enabled=1 AND permissionVersion=? AND runtimeGeneration=?`,
    who, s.viewer.permissionVersion, s.viewer.runtimeGeneration);
    const map = loadLocalTree(s.actor.place, who);
    for (const o of map.values()) {
      o.unsupported = !supported(o);
      o.busy = !!get('SELECT 1 FROM entity_transient_occupancy WHERE entityId=? AND untilMs>?', o.id, ms);
      o.shape = shapeOfEntity(o, db);
      o.isObject = o.shape !== null;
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
        const inactive = inactiveDefinition(db, o.defId);
        const facPermitted = !inactive && permitted(o, who);
        const isShelf = o.facTemplate === 'shelf';
        const isNoteboard = o.facTemplate === 'noteboard';
        const isBulletin = o.facTemplate === 'bulletin';
        const boardNotes = isNoteboard ? readEntityNotes(db, o.id, { limit: o.facCapacity }).map(({ authorName, text, createdAt }) => ({ authorName, text, createdAt })) : null;
        const bulletins = (isBulletin && (pack ? facPermitted : s.actor.place === 'square') && s.lit === true) ? readBulletinNotices(db, o.id, { limit: o.facCapacity }).map(({ title, text, updatedAt }) => ({ title, text, updatedAt })) : null;
        const shelfNotes = isShelf && hasTable(db, 'world_notes')
          ? (hasTable(db, 'social_actors')
            ? db.prepare(`SELECT e.name AS book, coalesce(d.displayName, n.authorId) AS authorName, n.text, n.createdAt
                FROM world_notes n JOIN world_entities e ON e.id=n.targetId
                LEFT JOIN social_actors d ON d.personaId=n.authorId
                WHERE n.targetType='entity' AND e.parentId=?
                ORDER BY n.createdAt ASC, n.rowid ASC LIMIT 16`).all(o.id)
            : db.prepare(`SELECT e.name AS book, n.authorId AS authorName, n.text, n.createdAt
                FROM world_notes n JOIN world_entities e ON e.id=n.targetId
                WHERE n.targetType='entity' AND e.parentId=?
                ORDER BY n.createdAt ASC, n.rowid ASC LIMIT 16`).all(o.id))
          : null;
        const occupied = bulletins
          ? bulletins.length
          : isNoteboard
            ? boardNotes.length
            : isShelf ? slots(o.id) : presentOccupants(db, o.id);
        const selfSeated = anySeated === o.id;
        const affordances = inactive ? [] : JSON.parse(o.facAffordances);
        const job = jobAt?.get(o.id);
        const parsedState = fixtureState(o.state, job?.readyAt, job && clock());
        const facilityRef = s.ref('facility', o.id, o.revision);
        const uses = [];
        let affordance, affordanceRef, affordanceOptions, hydrated, waterUnits, stage, moisture, destinationRef;
        const occupants = [];
        if (!isShelf && !isNoteboard && !isBulletin) {
          for (const occ of db.prepare('SELECT personaId FROM entity_occupancy WHERE entityId=? ORDER BY since,personaId').all(o.id)) {
            const peer = peerById.get(occ.personaId);
            if (peer) {
              occupants.push({ name: peer.name, actorRef: peer.actorRef });
              peer.using = o.name;
            }
          }
        }
        if (o.facTemplate === 'planter') {
          const pe = evaluatePlantState(db, o.id, clock());
          hydrated = pe ? pe.hydrated : !!o.plantHydrated;
          waterUnits = pe ? pe.waterUnits : (o.plantWaterUnits ?? 0);
          stage = pe?.stage ?? 'seedling';
          moisture = pe?.moisture;
          if (!inactive && !pack && stage === 'harvestable' && !affordances.includes('harvest')) affordances.push('harvest');
          if (facPermitted && grants?.has('use') && (!pack || affordances.includes('water'))) {
            uses.push('use');
            affordance = 'water';
            affordanceRef = s.ref('water', facilityRef, o.plantRevision ?? 1);
            affordanceOptions = [
              { affordance: 'water', affordanceRef, minInputs: 1, maxInputs: 1 },
              ...(!pack && stage === 'harvestable'
                ? [{ affordance: 'harvest', affordanceRef: s.ref('harvest', facilityRef, o.plantRevision ?? 1), minInputs: 0, maxInputs: 0 }]
                : []),
            ];
          }
        } else if (facPermitted && OCCUPIABLE_TEMPLATES.has(o.facTemplate) && grants?.has('use')) {
          const enterOp = o.facTemplate === 'bed' ? 'lie_down' : 'sit';
          const leaveOp = o.facTemplate === 'bed' ? 'get_up' : 'stand';
          if (selfSeated) {
            uses.push('use'); affordance = leaveOp; affordanceRef = s.ref(leaveOp, facilityRef);
          } else if (!anySeated && !otherSeat && occupied < o.facCapacity && (!pack || affordances.includes(enterOp))) {
            uses.push('use'); affordance = enterOp; affordanceRef = s.ref(enterOp, facilityRef);
          }
        } else if (facPermitted && o.facTemplate === 'lamp' && grants?.has('use')) {
          const isLit = parsedState.lit !== false;
          const nextAff = isLit ? 'switch_off' : 'switch_on';
          if (affordances.includes(nextAff)) {
            uses.push('use');
            affordance = nextAff;
            affordanceRef = s.ref(nextAff, facilityRef);
          }
        } else if (!pack && facPermitted && grants?.has('use') && s.viewer.ecologyV6 && COOKWARE_TEMPLATES.has(o.facTemplate) && affordances.length) {
          const maxCraftInputs = s.viewer.culinaryV7 ? 5 : 3;
          uses.push('use');
          affordanceOptions = affordances.map(aff => ({
            affordance: aff,
            affordanceRef: s.ref(aff, facilityRef),
            ...((aff === 'cook' || aff === 'brew') ? { minInputs: 1, maxInputs: maxCraftInputs } : { minInputs: 1, maxInputs: 1 }),
          }));
          affordance = affordanceOptions[0].affordance;
          affordanceRef = affordanceOptions[0].affordanceRef;
        } else if (facPermitted && grants?.has('use') && s.viewer.ecologyV6 && isShelf && affordances.includes('leave_note')) {
          uses.push('use');
          affordance = 'leave_note';
          affordanceRef = s.ref('leave_note', facilityRef);
          affordanceOptions = [{ affordance: 'leave_note', affordanceRef, acceptsText: true, minInputs: 1, maxInputs: 1 }];
        } else if (facPermitted && grants?.has('use') && s.viewer.ecologyV6 && isNoteboard && affordances.includes('post_note')) {
          if (occupied < o.facCapacity) {
            uses.push('use');
            affordance = 'post_note';
            affordanceRef = s.ref('post_note', facilityRef);
            affordanceOptions = [{ affordance: 'post_note', affordanceRef, acceptsText: true, minInputs: 0, maxInputs: 0 }];
          }
        }
        // Only expose an opaque use reference for a recipe supported by both
        // the manifest and this visible fixture. Never grant a new tool by name.
        const craftOptions = [];
        let collectRef;
        const canCraft = craftGrant && facPermitted && !o.unsupported && !o.busy && o.facSource !== 'built_in' && o.fixed &&
          (isShelf || isNoteboard || occupied < o.facCapacity);
        if (canCraft && job && job.placeId === o.placeId && job.personaId === who && parsedState.craftStage === 'ready') {
          collectRef = s.ref('craft-collect', facilityRef, job.startReceiptId, job.remaining);
          if (!uses.includes('use')) uses.push('use');
          if (!affordances.includes('collect')) affordances.push('collect');
          affordanceOptions = [{ affordance: 'collect', affordanceRef: collectRef, minInputs: 0, maxInputs: 0 }, ...(affordanceOptions ?? [])];
          affordance ??= 'collect';
          affordanceRef ??= collectRef;
        } else if (canCraft && !job && occupied < o.facCapacity) {
          const fixture = getDef(o.defId, db)?.fixture;
          for (const aff of affordances) {
            if (fixture?.template !== o.facTemplate || !fixture.affordances.includes(aff)) continue;
            const bounds = evaluator.inputBounds(o.facTemplate, aff, s.viewer.culinaryV7 ? 5 : 3);
            if (bounds) craftOptions.push({ affordance: aff, affordanceRef: s.ref('craft', facilityRef, aff), ...bounds });
          }
          if (craftOptions.length) {
            if (!uses.includes('use')) uses.push('use');
            affordanceOptions = [...(affordanceOptions ?? []), ...craftOptions];
            affordance ??= craftOptions[0].affordance;
            affordanceRef ??= craftOptions[0].affordanceRef;
          }
        }
        if (!inactive && o.containerCapacity != null && grants?.has('put') && o.opened && usable(o, who) && slots(o.id) < o.containerCapacity) {
          uses.push('put');
          destinationRef = s.ref('storage', facilityRef);
        }
        const surfaceState = envEnabled ? evaluateEntityWetness(db, o, envAt).surfaceState : 'dry';
        const facNotes = boardNotes?.length ? boardNotes : (shelfNotes?.length ? shelfNotes : undefined);
        facs.push({
          ...o,
          template: o.facTemplate,
          capacity: o.containerCapacity ?? o.facCapacity,
          facilityRef,
          occupied,
          selfSeated,
          anySeated: !!anySeated,
          otherSeat,
          affordances,
          uses,
          stateObj: parsedState,
          ...(craftOptions.length && { craftOptions }),
          ...(collectRef && { collectRef }),
          ...(destinationRef && { destinationRef }),
          ...(occupants.length && { occupants }),
          ...(affordance && { affordance, affordanceRef }),
          ...(affordanceOptions?.length && { affordanceOptions }),
          ...(hydrated !== undefined && { hydrated, waterUnits }),
          ...(stage && { stage }),
          ...(moisture !== undefined && { moisture }),
          ...(facNotes && { notes: facNotes }),
          ...(bulletins !== null && { bulletins }),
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
        let plantInfo;
        if (o.plantRevision != null) {
          const pe = evaluatePlantState(db, o.id, clock());
          const plantHydrated = pe ? pe.hydrated : !!o.plantHydrated;
          const plantWaterUnits = pe ? pe.waterUnits : (o.plantWaterUnits ?? 0);
          const plantStage = pe?.stage ?? 'seedling';
          const canUsePlant = allowed && grants?.has('use');
          const waterRef = s.ref('water', itemRef, o.plantRevision);
          const harvestRef = s.ref('harvest', itemRef, o.plantRevision);
          plantInfo = {
            uses: canUsePlant ? ['use'] : [],
            ...(canUsePlant && {
              affordance: 'water',
              affordanceRef: waterRef,
              affordances: !pack && plantStage === 'harvestable' ? ['water', 'harvest'] : ['water'],
              affordanceOptions: [
                { affordance: 'water', affordanceRef: waterRef, minInputs: 1, maxInputs: 1 },
                ...(!pack && plantStage === 'harvestable' ? [{ affordance: 'harvest', affordanceRef: harvestRef, minInputs: 0, maxInputs: 0 }] : []),
              ],
            }),
            hydrated: plantHydrated,
            waterUnits: plantWaterUnits,
            stage: plantStage,
          };
        }
        let info = plantInfo;
        const itemNotes = o.readableTotal != null
          ? readEntityNotes(db, o.id).map(({ authorName, text, createdAt }) => ({ authorName, text, createdAt }))
          : [];
        if (o.parentId) {
          const baseInfo = info ?? body?.describe(s.viewer, o.id) ?? {};
          info = { ...baseInfo, inside: chain[1].name };
        } else if (!allowed) {
          info = { uses: [] };
        }
        if (itemNotes.length && allowed) {
          const baseInfo = info ?? body?.describe(s.viewer, o.id) ?? {};
          info = { ...baseInfo, notes: itemNotes };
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
          info.affordance = 'fill one portion of water from input water source or vessel';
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

    // A deposit is not a public floor object or an open container. Expose
    // only the local holder's sealed root and a fresh, take-only reference.
    if (!grants || grants.has('take')) {
      for (const o of db.prepare(`SELECT e.*,rd.contentRevision,cm.kind consumableKind,cm.total consumableTotal,
        cm.portions consumablePortions FROM entity_deposits d JOIN world_entities e ON e.id=d.entityId
        LEFT JOIN entity_readables rd ON rd.entityId=e.id LEFT JOIN entity_consumables cm ON cm.entityId=e.id
        WHERE d.personaId=? AND d.placeId=? AND e.placeId IS NULL AND e.holderId IS NULL AND e.parentId IS NULL
          AND NOT EXISTS (SELECT 1 FROM entity_transient_occupancy t WHERE t.entityId=e.id AND t.untilMs>?)
        ORDER BY e.id LIMIT ?`).all(who, s.actor.place, ms, limit)) {
        if (!supported(o) || !usable(o, who)) continue;
        const itemRef = s.ref('deposit', o.id, o.revision);
        s.items.push({ ...o, itemRef, chain: [o], deposit: true, info: { inside: '个人寄存', uses: ['take'] } });
      }
    }
    s.items.push(...plainItems, ...objItems);
    s.inventory.push(...plainInv, ...objInv);
    if (facs.length) s.facilities = facs;
    if (s.viewer.perceptionV8 === true && s.lit === true) {
      const foldedContainers = new Map();
      const childrenByParent = new Map();
      for (const item of s.items) {
        if (item.parentId) {
          let list = childrenByParent.get(item.parentId);
          if (!list) {
            list = [];
            childrenByParent.set(item.parentId, list);
          }
          list.push(item);
        }
      }
      const considerContainer = cont => {
        if (!cont || !cont.opened || !usable(cont, who)) return;
        const direct = childrenByParent.get(cont.id);
        if (!direct || direct.length < FOLD_THRESHOLD) return;
        foldedContainers.set(cont.id, {
          containerId: cont.id,
          items: direct,
          contentsSummary: buildContentsSummary(direct, db),
        });
      };
      for (const f of facs) {
        if (f.template === 'shelf') considerContainer(f);
      }
      for (const item of [...objItems, ...objInv]) {
        if (item.shape === 'storage') considerContainer(item);
      }
      if (foldedContainers.size) s.foldedContainers = foldedContainers;
    }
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

  function findMergeTarget(s, o, other) {
    if (s.viewer.perceptionV8 !== true || o.isObject || o.consumableKind == null || !(o.consumablePortions >= 1)) return null;
    if ((o.owner ?? null) !== null || (o.users ?? '[]') !== '[]' || o.plantRevision != null || o.readableTotal != null) return null;
    const matches = [];
    for (const m of s.entities.values()) {
      if (m.isObject || m.id === o.id || m.busy || m.rule !== RULE) continue;
      if (other) {
        if (m.parentId !== other.id || m.holderId != null || m.placeId != null) continue;
      } else {
        if (m.placeId !== s.actor.place || m.parentId != null || m.holderId != null) continue;
      }
      if (m.consumableKind == null || !(m.consumablePortions >= 1)) continue;
      if (m.defId !== o.defId || m.name !== o.name || m.consumableKind !== o.consumableKind) continue;
      if ((m.owner ?? null) !== null || (m.users ?? '[]') !== '[]') continue;
      if (Boolean(o.originSourceEvent) !== Boolean(m.originSourceEvent)) continue;
      if (m.plantRevision != null || m.readableTotal != null) continue;
      if ((m.consumableTags ?? null) !== (o.consumableTags ?? null) ||
          (m.consumableRecovery ?? null) !== (o.consumableRecovery ?? null) ||
          (m.consumableQuality ?? null) !== (o.consumableQuality ?? null) ||
          (m.consumableFlavor ?? null) !== (o.consumableFlavor ?? null) ||
          (m.consumableSensation ?? null) !== (o.consumableSensation ?? null) ||
          (m.consumableTemperatureDelta ?? 0) !== (o.consumableTemperatureDelta ?? 0)) continue;
      if (m.consumablePortions + o.consumablePortions > 1000) continue;
      matches.push(m);
    }
    if (!matches.length) return null;
    matches.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const chosen = matches[0];
    const chain = path(s.entities, chosen);
    return chain ? { ...chosen, chain } : null;
  }

  function resolveCraft(s, fac, opt, inputs, list, pack) {
    const who = s.viewer.personaId;
    const maxCraftInputs = s.viewer.culinaryV7 ? 5 : 3;
    if (inputs.length === 0 || inputs.length > maxCraftInputs) return { rejected: 'INVALID_ARGUMENT' };
    const resolvedInputs = [];
    for (const ref of inputs) {
      const targetItem = list.find(i => i.itemRef === ref);
      if (!targetItem || inactiveDefinition(db, targetItem.defId)) return null;
      if (pack && !permitted(targetItem, who)) return null;
      if (pack && (targetItem.fixed || targetItem.containerCapacity != null || targetItem.readableTotal != null ||
          targetItem.plantRevision != null || isProtectedEntity(db, targetItem.id) ||
          (targetItem.consumableKind != null && targetItem.consumableRule !== RULE))) return { rejected: 'INCOMPATIBLE' };
      if (targetItem.busy) return { rejected: 'TARGET_OCCUPIED' };
      let availablePortions = 1;
      if (targetItem.isVessel) {
        availablePortions = targetItem.info?.portions ?? 0;
        if (availablePortions > 0) {
          const unit = get('SELECT batch FROM entity_portions WHERE vesselId=? ORDER BY batch,ordinal LIMIT 1', targetItem.id);
          const source = unit && get(`SELECT e.rule,o.sourceEvent FROM world_entities e
            JOIN entity_origins o ON o.entityId=e.id WHERE e.id=?`, unit.batch);
          if (!source || source.rule !== RULE || !validOriginEvent(db, unit.batch, source.sourceEvent)) return null;
        }
      } else if (targetItem.consumableKind != null) {
        availablePortions = targetItem.consumablePortions ?? 0;
      }
      resolvedInputs.push({
        ...targetItem,
        tags: pack ? tagsOf(targetItem) : craftTagsOf(targetItem),
        availablePortions,
      });
    }
    const craftResult = createCraftEvaluator(pack)({
      applianceId: fac.id,
      applianceDefId: fac.defId,
      applianceTemplate: fac.template,
      affordance: opt.affordance,
      items: resolvedInputs,
      maxInputs: maxCraftInputs,
    });
    if (!craftResult.ok) return { rejected: craftResult.reasonCode };
    const target = { object: true, kind: 'craft', fac, op: opt.affordance, inputItems: resolvedInputs, craftResult };
    if (craftResult.durationSec > 0) {
      return Number.isSafeInteger(clock() + craftResult.durationSec) ? target : { rejected: 'INVALID_ARGUMENT' };
    }
    const countsById = new Map();
    for (const it of resolvedInputs) countsById.set(it.id, (countsById.get(it.id) ?? 0) + 1);
    let hands = limit - handCount(db, who);
    let floor = limit - floorCount(db, s.actor.place);
    for (const item of new Map(resolvedInputs.map(i => [i.id, i])).values()) {
      if (item.isVessel || item.availablePortions !== countsById.get(item.id)) continue;
      if (item.holderId === who) hands++;
      if (pack && item.placeId === s.actor.place) floor++;
    }
    if (!craftPlacement(craftResult.output, s.viewer.perceptionV8, hands, floor)) return { rejected: 'CONTAINER_FULL' };
    return target;
  }

  function resolveCollection(s, fac) {
    const job = jobAt.get(fac.id);
    const who = s.viewer.personaId;
    if (!job || job.personaId !== who || job.placeId !== s.actor.place || job.readyAt > clock() || !usable(fac, who)) return null;
    // The immutable, store-bound recipe is the authority, not an output supplied
    // by the actor. Check the fixture and recipe again on the commit pass.
    const recipe = catalogPack(db).recipes.find(r => r.id === job.recipeId);
    const fixture = getDef(fac.defId, db)?.fixture;
    if (!recipe || !recipe.applianceTemplates.includes(fac.template) || fixture?.template !== fac.template ||
        !fixture.affordances.includes(recipe.affordance) || !JSON.parse(fac.facAffordances).includes(recipe.affordance) ||
        job.readyAt - job.startedAt !== recipe.durationSec || job.remaining > recipe.outputPortions) return null;
    const def = getDef(recipe.outputDefId, db);
    if (!def || !['item', 'material', 'consumable'].includes(def.kind)) return null;
    // Large consumable batches can exceed the whole inventory. Each explicit
    // collection takes at most one inventory's worth; never spill onto the floor.
    const portions = Math.min(job.remaining, limit);
    if (handCount(db, who) + portions > limit) return { rejected: 'CONTAINER_FULL' };
    const output = { defId: def.defId, name: def.name, kind: def.consumable?.kind ?? def.kind, portions,
      flavorTags: recipe.flavorTags ?? [], feedback: `取回了${def.name}。` };
    return { object: true, kind: 'craft', fac, op: 'collect', inputItems: [], job,
      craftResult: { recipeId: job.recipeId, durationSec: recipe.durationSec, output } };
  }

  function resolve(s, { name, args }) {
    const list = [...s.items, ...s.inventory];
    const grants = grantsFor(s.viewer.personaId);
    const who = s.viewer.personaId;
    if (!isResident(db, who)) return null;
    if (name !== 'take' && list.some(i => i.deposit && (i.itemRef === args.targetRef || i.itemRef === args.itemRef ||
        args.inputRefs?.includes(i.itemRef)))) return null;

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
      const validNoteText = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 160 && !v.includes('\0') && v.isWellFormed();
      if (fac) {
        if (inactiveDefinition(db, fac.defId)) return null;
        const inputs = args.inputRefs ?? [];
        if (fac.collectRef && args.affordanceRef === fac.collectRef) {
          if (args.text !== undefined || inputs.length) return { rejected: 'INVALID_ARGUMENT' };
          return resolveCollection(s, fac);
        }
        const craft = fac.craftOptions?.find(o => o.affordanceRef === args.affordanceRef);
        if (craft) {
          if (args.text !== undefined) return { rejected: 'INVALID_ARGUMENT' };
          return resolveCraft(s, fac, craft, inputs, list, catalogPack(db));
        }
        if (fac.template === 'noteboard') {
          if (!s.viewer.ecologyV6 || !fac.uses.includes('use') || fac.affordanceRef !== args.affordanceRef) {
            if (args.text !== undefined && (!s.viewer.ecologyV6 || args.affordanceRef !== s.ref('post_note', fac.facilityRef) || !JSON.parse(fac.facAffordances).includes('post_note'))) {
              return { rejected: 'INVALID_ARGUMENT' };
            }
            if (fac.occupied >= fac.capacity && args.affordanceRef === s.ref('post_note', fac.facilityRef) && s.viewer.ecologyV6) {
              if (!validNoteText(args.text) || inputs.length !== 0) return { rejected: 'INVALID_ARGUMENT' };
              return { rejected: 'CONTAINER_FULL' };
            }
            return { rejected: 'INCOMPATIBLE' };
          }
          if (inputs.length !== 0 || !validNoteText(args.text)) return { rejected: 'INVALID_ARGUMENT' };
          if (fac.occupied >= fac.capacity) return { rejected: 'CONTAINER_FULL' };
          return { object: true, kind: 'post_note', fac, text: args.text.trim() };
        }
        if (fac.template === 'shelf') {
          if (!s.viewer.ecologyV6 || !fac.uses.includes('use') || fac.affordanceRef !== args.affordanceRef) {
            if (args.text !== undefined) return { rejected: 'INVALID_ARGUMENT' };
            return { rejected: 'INCOMPATIBLE' };
          }
          if (inputs.length !== 1 || !validNoteText(args.text)) return { rejected: 'INVALID_ARGUMENT' };
          const book = list.find(i => i.itemRef === inputs[0]);
          if (!book) return null;
          if (book.busy) return { rejected: 'TARGET_OCCUPIED' };
          if (book.readableTotal == null) return { rejected: 'INCOMPATIBLE' };
          return { object: true, kind: 'leave_note', fac, book, text: args.text.trim() };
        }
        if (fac.template === 'bulletin') return { rejected: 'INCOMPATIBLE' };
        if (args.text !== undefined) return { rejected: 'INVALID_ARGUMENT' };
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
          if (!fac.uses.includes('use')) return { rejected: 'INCOMPATIBLE' };
          const opt = fac.affordanceOptions?.find(o => o.affordanceRef === args.affordanceRef);
          if (!opt && fac.affordanceRef !== args.affordanceRef) return { rejected: 'INCOMPATIBLE' };
          const op = opt?.affordance ?? 'water';
          if (op === 'harvest') {
            if (inputs.length !== 0) return { rejected: 'INCOMPATIBLE' };
            if (evaluatePlantState(db, fac.id, clock())?.stage !== 'harvestable') return { rejected: 'INCOMPATIBLE' };
            if (s.viewer.perceptionV8 === true) {
              if (s.floorFull && handCount(db, who) + 2 > limit) return { rejected: 'CONTAINER_FULL' };
            } else if (s.handFull && s.floorFull) return { rejected: 'CONTAINER_FULL' };
            return { object: true, kind: 'harvest', plant: fac, isFacility: true };
          }
          if (inputs.length !== 1) return { rejected: 'INCOMPATIBLE' };
          const other = resolveWaterSource(s, inputs[0]);
          if (other?.rejected) return { rejected: other.rejected };
          if (!other) return null;
          return { object: true, kind: 'plant', plant: fac, isFacility: true, other };
        }
        if (!customPack(db) && COOKWARE_TEMPLATES.has(fac.template)) {
          if (!s.viewer.ecologyV6 || !fac.uses.includes('use')) return { rejected: 'INCOMPATIBLE' };
          const opt = fac.affordanceOptions?.find(o => o.affordanceRef === args.affordanceRef);
          if (!opt) return { rejected: 'INCOMPATIBLE' };
          if (opt.affordance === 'discard') {
            if (inputs.length !== 1) return { rejected: 'INVALID_ARGUMENT' };
            const targetItem = list.find(i => i.itemRef === inputs[0]);
            if (!targetItem) return null;
            if (targetItem.busy) return { rejected: 'TARGET_OCCUPIED' };
            if (targetItem.fixed || targetItem.readableTotal != null || targetItem.containerCapacity != null) {
              return { rejected: 'INCOMPATIBLE' };
            }
            if (targetItem.holderId !== who && targetItem.owner && targetItem.owner !== who) {
              return { rejected: 'INCOMPATIBLE' };
            }
            if (targetItem.isVessel) {
              if (!targetItem.info?.portions) return { rejected: 'INSUFFICIENT_QUANTITY' };
              return { object: true, kind: 'discard', fac, targetItem };
            }
            if (!['food', 'water', 'ingredient'].includes(targetItem.consumableKind) || !(targetItem.consumablePortions > 0)) {
              return { rejected: 'INCOMPATIBLE' };
            }
            return { object: true, kind: 'discard', fac, targetItem };
          }
          return resolveCraft(s, fac, opt, inputs, list);
        }
        return { rejected: 'INCOMPATIBLE' };
      }
      const item = list.find(i => !i.isObject && i.itemRef === args.targetRef && i.info?.affordance === 'water');
      if (item) {
        if (args.text !== undefined) return { rejected: 'INVALID_ARGUMENT' };
        if (!item.info.uses.includes('use')) return { rejected: 'INCOMPATIBLE' };
        const opt = item.info.affordanceOptions?.find(o => o.affordanceRef === args.affordanceRef);
        if (!opt && item.info.affordanceRef !== args.affordanceRef) return { rejected: 'INCOMPATIBLE' };
        const inputs = args.inputRefs ?? [];
        const op = opt?.affordance ?? 'water';
        if (op === 'harvest') {
          if (inputs.length !== 0) return { rejected: 'INCOMPATIBLE' };
          if (evaluatePlantState(db, item.id, clock())?.stage !== 'harvestable') return { rejected: 'INCOMPATIBLE' };
          if (s.viewer.perceptionV8 === true) {
            if (s.floorFull && handCount(db, who) + 2 > limit) return { rejected: 'CONTAINER_FULL' };
          } else if (s.handFull && s.floorFull) return { rejected: 'CONTAINER_FULL' };
          return { object: true, kind: 'harvest', plant: item, isFacility: false };
        }
        if (inputs.length !== 1) return { rejected: 'INCOMPATIBLE' };
        const other = resolveWaterSource(s, inputs[0]);
        if (other?.rejected) return { rejected: other.rejected };
        if (!other) return null;
        return { object: true, kind: 'plant', plant: item, isFacility: false, other };
      }
      if (args.text !== undefined) {
        const anyItem = list.find(i => i.itemRef === args.targetRef);
        if (anyItem) return { rejected: 'INVALID_ARGUMENT' };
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
        if (input.busy) return { rejected: 'TARGET_OCCUPIED' };
        if (!usable(input, who)) return null;
        if (input.isVessel) {
          if (input.id === o.id) return { rejected: 'INCOMPATIBLE' };
          if (!input.info.portions) return { rejected: 'INSUFFICIENT_QUANTITY' };
          other = input;
        } else {
          const c = get('SELECT portions,kind,quality FROM entity_consumables WHERE entityId=? AND rule=1', input.id);
          if (!c || c.kind !== 'water' || c.quality != null) return { rejected: 'INCOMPATIBLE' };
          if (c.portions <= 0) return { rejected: 'INSUFFICIENT_QUANTITY' };
          other = { ...input, matWater: true, portions: c.portions };
        }
      }
      if ((name === 'use' && !other?.matWater) || name === 'drink') {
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
      const splitOne = !o.deposit && s.viewer.perceptionV8 === true && !o.isObject && o.consumableKind != null && o.consumablePortions > 1;
      return { object: true, o, ...(splitOne && { splitOne: true }) };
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
      let mergeTarget = null;
      if (args.destinationRef === s.here.destinationRef) {
        mergeTarget = findMergeTarget(s, o, null);
        if (s.floorFull && !mergeTarget) return grants ? { rejected: 'CONTAINER_FULL' } : null;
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
              if (slots(fullOrBad.id) >= cap) {
                mergeTarget = findMergeTarget(s, o, fullOrBad);
                if (!mergeTarget) return { rejected: 'CONTAINER_FULL' };
                other = fullOrBad;
              } else {
                return { rejected: 'INCOMPATIBLE' };
              }
            } else {
              return { rejected: 'INCOMPATIBLE' };
            }
          } else {
            return null;
          }
        } else {
          if (!acceptsItem(other, o)) return { rejected: 'INCOMPATIBLE' };
          mergeTarget = findMergeTarget(s, o, other);
        }
        const destChain = other.chain ?? [other];
        if (destChain.some(p => p.id === o.id)) return { rejected: 'INCOMPATIBLE' };
        const next = new Map(s.entities);
        next.set(o.id, { ...o, parentId: other.id, holderId: null, placeId: null });
        for (const v of next.values()) if (!path(next, v)) return { rejected: 'INCOMPATIBLE' };
        other = { ...other, chain: destChain };
      }
      return { object: true, o, other, ...(mergeTarget && { mergeTarget }) };
    }

    return null;
  }

  function apply(c, name, target, s, receiptId, ms) {
    valid(db.isTransaction && ms < c.expiresAt && isResident(db, c.personaId));
    if (target.kind === 'seat') {
      const { fac, op } = target;
      if (op === 'sit' || op === 'lie_down') {
        acquireFacilityOccupancy(db, { facilityId: fac.id, personaId: c.personaId, receiptId, activityId: null, since: clock() });
      } else {
        if (releaseFacilityOccupancy(db, { facilityId: fac.id, personaId: c.personaId }) !== 1) throw Error('RESOURCE_FENCE');
        body?.reconcileFocus?.(s.actor.place, clock());
      }
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', fac.id, fac.revision));
      const occupied = presentOccupants(db, fac.id);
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
      const evaluated = evaluatePlantState(db, plant.id, at);
      const nextMoisture = Math.min(1000, (evaluated?.moisture ?? ps.moisture ?? 300) + 300);
      const nextGrowth = evaluated?.growthPoints ?? ps.growthPoints ?? 0;
      const nextStage = stageForGrowth(nextGrowth);
      ensure(run(`UPDATE world_plant_states SET hydrated=1,waterUnits=waterUnits+1,moisture=?,growthPoints=?,stage=?,lastWateredAt=?,lastEvaluatedAt=?,lastSourceId=?,revision=revision+1
        WHERE itemId=? AND revision=?`, nextMoisture, nextGrowth, nextStage, at, at, other.id, plant.id, ps.revision));
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', plant.id, plant.revision));
      const waterUnits = ps.waterUnits + 1;
      return {
        type: 'object.changed',
        visible: { status: 'committed', action: 'use', affordance: 'water', item: plant.name, place: s.actor.name, hydrated: true, waterUnits, stage: nextStage, source: other.name },
        objectRef: plant.id,
        beforeRevision: ps.revision,
        afterRevision: ps.revision + 1,
        changes: { rule: RULE, water: waterChange, plant: { id: plant.id, hydrated: true, waterUnits, stage: nextStage, moisture: nextMoisture } },
      };
    }
    if (target.kind === 'harvest') {
      const { plant } = target;
      const at = clock();
      const ps = get('SELECT * FROM world_plant_states WHERE itemId=?', plant.id);
      if (!ps) throw Error('RESOURCE_FENCE');
      const evaluated = evaluatePlantState(db, plant.id, at);
      if (!evaluated || evaluated.stage !== 'harvestable') throw Error('RESOURCE_FENCE');
      const nextGrowth = Math.max(300, evaluated.growthPoints - 1500);
      const nextStage = stageForGrowth(nextGrowth);
      const nextMoisture = evaluated.moisture;
      const nextHydrated = nextMoisture >= 200 ? 1 : 0;
      ensure(run(`UPDATE world_plant_states SET hydrated=?,moisture=?,growthPoints=?,stage=?,lastEvaluatedAt=?,harvestedCount=harvestedCount+1,revision=revision+1
        WHERE itemId=? AND revision=?`, nextHydrated, nextMoisture, nextGrowth, nextStage, at, plant.id, ps.revision));
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', plant.id, plant.revision));
      const leafTags = JSON.stringify(defaultTagsFor('herb.fresh_mint_leaf'));
      let leafId;
      if (s.viewer.perceptionV8 === true) {
        const useFloor = floorCount(db, s.actor.place) < limit;
        if (!useFloor && handCount(db, c.personaId) + 2 > limit) throw Error('RESOURCE_FENCE');
        if (useFloor) {
          leafId = randomUUID();
          ensure(run(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
            VALUES(?, 'herb.fresh_mint_leaf', '新鲜薄荷叶', 1, 0, NULL, '[]', ?, NULL, NULL, '{}', 1)`,
            leafId, s.actor.place));
          ensure(run(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,'ingredient',1,2,2,?)`, leafId, leafTags));
          ensure(run(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,1,?,?,2)`,
            leafId, `env:harvest:${leafId}`, at, digest({ defId: 'herb.fresh_mint_leaf', leafId, plantId: plant.id, at })));
          if (isEnvironmentEnabled(db)) settleEntitySurface(db, leafId, at);
        } else {
          for (let idx = 0; idx < 2; idx++) {
            const unitId = randomUUID();
            if (idx === 0) leafId = unitId;
            ensure(run(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
              VALUES(?, 'herb.fresh_mint_leaf', '新鲜薄荷叶', 1, 0, NULL, '[]', NULL, ?, NULL, '{}', 1)`,
              unitId, c.personaId));
            ensure(run(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,'ingredient',1,1,1,?)`, unitId, leafTags));
            ensure(run(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,1,?,?,1)`,
              unitId, `env:harvest:${unitId}`, at, digest({ defId: 'herb.fresh_mint_leaf', leafId: unitId, plantId: plant.id, at })));
            if (isEnvironmentEnabled(db)) settleEntitySurface(db, unitId, at);
          }
        }
      } else {
        const useHand = handCount(db, c.personaId) < limit;
        if (!useHand && floorCount(db, s.actor.place) >= limit) throw Error('RESOURCE_FENCE');
        leafId = randomUUID();
        ensure(run(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
          VALUES(?, 'herb.fresh_mint_leaf', '新鲜薄荷叶', 1, 0, NULL, '[]', ?, ?, NULL, '{}', 1)`,
          leafId, useHand ? null : s.actor.place, useHand ? c.personaId : null));
        ensure(run(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,'ingredient',1,2,2,?)`, leafId, leafTags));
        ensure(run(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,1,?,?,2)`,
          leafId, `env:harvest:${leafId}`, at, digest({ defId: 'herb.fresh_mint_leaf', leafId, plantId: plant.id, at })));
        if (isEnvironmentEnabled(db)) settleEntitySurface(db, leafId, at);
      }
      const itemRef = s.ref('entity', [[leafId, 1]], null);
      return {
        type: 'object.changed',
        visible: {
          status: 'committed',
          action: 'use',
          affordance: 'harvest',
          item: plant.name,
          place: s.actor.name,
          stage: nextStage,
          harvested: { name: '新鲜薄荷叶', portions: 2, itemRef },
        },
        objectRef: plant.id,
        beforeRevision: ps.revision,
        afterRevision: ps.revision + 1,
        changes: { rule: RULE, plant: { id: plant.id, stage: nextStage, harvestedId: leafId, portions: 2 } },
      };
    }
    if (target.kind === 'post_note') {
      const { fac, text: noteText } = target;
      const at = clock();
      const noteCount = get("SELECT count(*) n FROM world_notes WHERE targetType='entity' AND targetId=?", fac.id).n;
      if (noteCount >= fac.capacity) throw Error('RESOURCE_FENCE');
      const noteId = randomUUID();
      ensure(run(`INSERT INTO world_notes(noteId,targetType,targetId,authorId,text,createdAt,receiptId)
        VALUES(?, 'entity', ?, ?, ?, ?, ?)`, noteId, fac.id, c.personaId, noteText, at, receiptId));
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', fac.id, fac.revision));
      return {
        type: 'object.changed',
        visible: { status: 'committed', action: 'use', affordance: 'post_note', item: fac.name, place: s.actor.name, text: noteText, occupied: noteCount + 1, capacity: fac.capacity },
        objectRef: fac.id,
        beforeRevision: fac.revision,
        afterRevision: fac.revision + 1,
        changes: { rule: RULE, note: { noteId, targetType: 'entity', targetId: fac.id } },
      };
    }
    if (target.kind === 'leave_note') {
      const { fac, book, text: noteText } = target;
      const at = clock();
      const noteId = randomUUID();
      ensure(run(`INSERT INTO world_notes(noteId,targetType,targetId,authorId,text,createdAt,receiptId)
        VALUES(?, 'entity', ?, ?, ?, ?, ?)`, noteId, book.id, c.personaId, noteText, at, receiptId));
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', fac.id, fac.revision));
      return {
        type: 'object.changed',
        visible: { status: 'committed', action: 'use', affordance: 'leave_note', item: fac.name, book: book.name, place: s.actor.name, text: noteText },
        objectRef: fac.id,
        beforeRevision: fac.revision,
        afterRevision: fac.revision + 1,
        changes: { rule: RULE, note: { noteId, targetType: 'entity', targetId: book.id, shelfId: fac.id } },
      };
    }
    if (target.kind === 'discard') {
      const { fac, targetItem } = target;
      const at = clock();
      for (const row of targetItem.chain) {
        ensure(run(`INSERT INTO entity_transient_occupancy VALUES(?,?,?,?)
          ON CONFLICT(entityId) DO UPDATE SET personaId=excluded.personaId,receiptId=excluded.receiptId,untilMs=excluded.untilMs
          WHERE entity_transient_occupancy.untilMs<=?`, row.id, c.personaId, receiptId, c.expiresAt, ms));
      }
      if (targetItem.isVessel) {
        const portionRows = db.prepare('SELECT batch,ordinal,revision FROM entity_portions WHERE vesselId=? ORDER BY batch,ordinal').all(targetItem.id);
        for (let idx = 0; idx < portionRows.length; idx++) {
          const unit = portionRows[idx];
          ensure(run(`UPDATE entity_portions SET vesselId=NULL,consumedBy=?,revision=revision+1
            WHERE batch=? AND ordinal=? AND revision=? AND vesselId=? AND consumedBy IS NULL`,
            idx === 0 ? receiptId : `${receiptId}:${idx}`, unit.batch, unit.ordinal, unit.revision, targetItem.id));
        }
        ensure(run('UPDATE entity_consumables SET portions=0 WHERE entityId=?', targetItem.id));
      } else {
        ensure(run('UPDATE entity_consumables SET portions=0 WHERE entityId=? AND portions>0', targetItem.id));
        ensure(run('UPDATE world_entities SET placeId=NULL,holderId=NULL,parentId=NULL WHERE id=? AND revision=? AND fixed=0',
          targetItem.id, targetItem.revision));
      }
      for (const row of targetItem.chain) {
        ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=? AND rule=?', row.id, row.revision, RULE));
        ensure(run('DELETE FROM entity_transient_occupancy WHERE entityId=? AND receiptId=?', row.id, receiptId));
      }
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', fac.id, fac.revision));
      body?.reconcileFocus?.(s.actor.place, at);
      return {
        type: 'object.changed',
        visible: { status: 'committed', action: 'use', affordance: 'discard', item: fac.name, discarded: targetItem.name, place: s.actor.name },
        objectRef: fac.id,
        beforeRevision: fac.revision,
        afterRevision: fac.revision + 1,
        changes: { rule: RULE, discarded: { id: targetItem.id, name: targetItem.name } },
      };
    }
    if (target.kind === 'craft') {
      const { fac, op, inputItems, craftResult } = target;
      const at = clock();
      const involved = new Map();
      const countsById = new Map();
      const uniqueItems = new Map();
      for (const item of inputItems) {
        countsById.set(item.id, (countsById.get(item.id) ?? 0) + 1);
        uniqueItems.set(item.id, item);
        for (const row of item.chain) if (row.id !== fac.id) involved.set(row.id, row);
      }
      for (const row of involved.values()) {
        ensure(run(`INSERT INTO entity_transient_occupancy VALUES(?,?,?,?)
          ON CONFLICT(entityId) DO UPDATE SET personaId=excluded.personaId,receiptId=excluded.receiptId,untilMs=excluded.untilMs
          WHERE entity_transient_occupancy.untilMs<=?`, row.id, c.personaId, receiptId, c.expiresAt, ms));
      }
      const consumed = [];
      let vesselUnits = 0;
      for (const [itemId, item] of uniqueItems.entries()) {
        const count = countsById.get(itemId);
        if (item.isVessel) {
          const portionRows = db.prepare('SELECT batch,ordinal,revision FROM entity_portions WHERE vesselId=? ORDER BY batch,ordinal LIMIT ?')
            .all(itemId, count);
          if (portionRows.length < count) throw Error('RESOURCE_FENCE');
          for (let idx = 0; idx < portionRows.length; idx++) {
            const unit = portionRows[idx];
            ensure(run(`UPDATE entity_portions SET vesselId=NULL,consumedBy=?,revision=revision+1
              WHERE batch=? AND ordinal=? AND revision=? AND vesselId=? AND consumedBy IS NULL`,
              vesselUnits === 0 ? receiptId : `${receiptId}:${vesselUnits}`, unit.batch, unit.ordinal, unit.revision, itemId));
            vesselUnits++;
          }
          ensure(run('UPDATE entity_consumables SET portions=portions-? WHERE entityId=? AND portions>=?', count, itemId, count));
        } else if (item.consumableKind != null) {
          ensure(run('UPDATE entity_consumables SET portions=portions-? WHERE entityId=? AND portions=? AND portions>=?',
            count, itemId, item.consumablePortions, count));
          if (item.consumablePortions === count) {
            ensure(run('UPDATE world_entities SET placeId=NULL,holderId=NULL,parentId=NULL WHERE id=? AND revision=? AND fixed=0',
              itemId, item.revision));
          }
        } else {
          if (count !== 1) throw Error('RESOURCE_FENCE');
          ensure(run('UPDATE world_entities SET placeId=NULL,holderId=NULL,parentId=NULL WHERE id=? AND revision=? AND fixed=0',
            itemId, item.revision));
        }
        consumed.push({ id: itemId, name: item.name, count });
      }
      for (const row of involved.values()) {
        ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=? AND rule=?', row.id, row.revision, RULE));
        ensure(run('DELETE FROM entity_transient_occupancy WHERE entityId=? AND receiptId=?', row.id, receiptId));
      }
      const { durationSec, output: out } = craftResult;
      const consumedPortions = consumed.map(({ name: itemName, count }) => ({ name: itemName, count }));
      const { job } = target;
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=? AND rule=?', fac.id, fac.revision, RULE));
      if (!job && durationSec > 0) {
        const readyAt = at + durationSec;
        ensure(run(`INSERT INTO entity_craft_jobs(entityId,placeId,personaId,startReceiptId,recipeId,startedAt,readyAt,remaining)
          VALUES(?,?,?,?,?,?,?,?)`, fac.id, s.actor.place, c.personaId, receiptId, craftResult.recipeId, at, readyAt, out.portions));
        body?.reconcileFocus?.(s.actor.place, at);
        return {
          type: 'object.changed', objectRef: fac.id, beforeRevision: fac.revision, afterRevision: fac.revision + 1,
          visible: { status: 'committed', action: 'use', affordance: op, item: fac.name, place: s.actor.name,
            stage: 'processing', durationSec, readyAt, consumedPortions, feedback: `已开始加工，${durationSec} 秒后可在此取回。` },
          changes: { rule: RULE, craft: { stage: 'processing', recipeId: craftResult.recipeId, durationSec, readyAt, consumed } },
        };
      }
      if (job) {
        const fence = [fac.id, s.actor.place, c.personaId, job.startReceiptId, job.remaining, at];
        const match = 'entityId=? AND placeId=? AND personaId=? AND startReceiptId=? AND remaining=? AND readyAt<=?';
        if (job.remaining === out.portions) ensure(run(`DELETE FROM entity_craft_jobs WHERE ${match}`, ...fence));
        else ensure(run(`UPDATE entity_craft_jobs SET remaining=remaining-? WHERE ${match}`, out.portions, ...fence));
      }
      const placement = craftPlacement(out, !!job || s.viewer.perceptionV8, limit - handCount(db, c.personaId),
        job ? 0 : limit - floorCount(db, s.actor.place));
      if (!placement) throw Error('RESOURCE_FENCE');
      const { count, held, units: portions } = placement;
      const outTags = JSON.stringify(defaultTagsFor(out.defId, db));
      const outputIds = [];
      for (let i = 0; i < count; i++) {
        const outId = randomUUID();
        outputIds.push(outId);
        ensure(run(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
          VALUES(?,?,?,1,0,NULL,'[]',?,?,NULL,'{}',1)`,
          outId, out.defId, out.name, i < held ? null : s.actor.place, i < held ? c.personaId : null));
        if (portions > 0) {
          ensure(run(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags,recovery,quality,flavor,sensation,temperatureDelta)
            VALUES(?,?,1,?,?,?,?,?,?,?,?)`,
            outId, out.kind, portions, portions, outTags, out.recovery ?? null, out.quality ?? null,
            out.flavor ?? out.flavorTags?.join('、') ?? null, out.sensation ?? null, out.temperatureDelta ?? 0));
        }
        ensure(run(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,1,?,?,?)`,
          outId, `env:craft:${outId}`, at, digest({ defId: out.defId, outId, facId: fac.id, at }), portions));
        if (isEnvironmentEnabled(db)) settleEntitySurface(db, outId, at);
      }
      const [outId] = outputIds;
      body?.reconcileFocus?.(s.actor.place, at);
      const outRef = s.ref('entity', [[outId, 1]], null);
      const wasteHint = craftResult.wasteHint ?? craftResult.consumedSummary?.wasteHint ?? null;
      const feedback = craftResult.duplicateWaste && wasteHint
        ? `${out.feedback}（${wasteHint}）`
        : out.feedback;
      return {
        type: 'object.changed',
        visible: {
          status: 'committed',
          action: 'use',
          affordance: op,
          item: fac.name,
          place: s.actor.name,
          output: { name: out.name, kind: out.kind, portions: out.portions, ...(out.quality != null && { quality: out.quality }), itemRef: outRef },
          ...(durationSec != null && { durationSec }),
          feedback,
          ...(job ? { stage: 'collected', remaining: job.remaining - out.portions } : { consumedPortions }),
          ...(craftResult.duplicateWaste && { duplicateWaste: true }),
        },
        objectRef: fac.id,
        beforeRevision: fac.revision,
        afterRevision: fac.revision + 1,
        changes: {
          rule: RULE,
          craft: {
            recipeId: craftResult.recipeId,
            ...(durationSec == null ? { tier: craftResult.tier } : { durationSec, outputIds }),
            ...(job && { stage: 'collected', startReceiptId: job.startReceiptId, remaining: job.remaining - out.portions }),
            duplicateWaste: !!craftResult.duplicateWaste,
            outputId: outId,
            consumed,
          },
        },
      };
    }

    const { o, other, splitOne, mergeTarget } = target;
    const involved = new Map([
      ...o.chain,
      ...(other ? (other.matWater ? other.chain.slice(1) : other.chain) : []),
      ...(mergeTarget ? mergeTarget.chain : []),
    ].map(v => [v.id, v]));
    // Consume matWater before locking involved ancestor containers so body.reachableEntity()
    // does not self-block on entity_transient_occupancy; any subsequent lockChain failure rolls back atomically.
    let matWaterChange;
    if (name === 'use' && other?.matWater) {
      if (!body?.consumeWaterPortion) throw Error('NOT_AVAILABLE');
      if (units(o.id) >= o.capacity) throw Error('RESOURCE_FENCE');
      matWaterChange = body.consumeWaterPortion(c, other.id, clock());
    }
    const lockChain = o.isObject || other != null || mergeTarget != null;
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
    let splitHeldId = null;
    if (name === 'take' && splitOne) {
      if (handCount(db, c.personaId) >= limit) throw Error('RESOURCE_FENCE');
      const cm = get(`SELECT kind,tags,recovery,quality,flavor,sensation,temperatureDelta,portions
        FROM entity_consumables WHERE entityId=? AND rule=?`, o.id, RULE);
      if (!cm || cm.portions !== o.consumablePortions || cm.portions <= 1) throw Error('RESOURCE_FENCE');
      ensure(run(`UPDATE entity_consumables SET portions=portions-1 WHERE entityId=? AND rule=? AND portions=? AND portions>1`,
        o.id, RULE, o.consumablePortions));
      splitHeldId = randomUUID();
      ensure(run(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,?,?,1,0,NULL,'[]',NULL,?,NULL,'{}',2)`,
        splitHeldId, o.defId, o.name, c.personaId));
      ensure(run(`INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags,recovery,quality,flavor,sensation,temperatureDelta)
        VALUES(?,?,1,1,1,?,?,?,?,?,?)`,
        splitHeldId, cm.kind, cm.tags, cm.recovery, cm.quality, cm.flavor, cm.sensation, cm.temperatureDelta ?? 0));
      const hasOrig = get('SELECT 1 FROM entity_origins WHERE entityId=?', o.id);
      if (hasOrig) {
        const atNow = clock();
        ensure(run(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,1,?,?,1)`,
          splitHeldId, `env:split:${splitHeldId}`, atNow, digest({ sourceId: o.id, heldId: splitHeldId, at: atNow })));
      }
      if (isEnvironmentEnabled(db)) settleEntitySurface(db, splitHeldId, clock());
      const simpleTransfer = !o.isObject && !o.parentId && !other;
      if (simpleTransfer) eventType = 'item.transferred';
      changes.to = { place: null, holder: c.personaId, inside: null };
      changes.splitFrom = o.id;
      visible.portions = 1;
      visible.remainingPortions = cm.portions - 1;
    } else if (name === 'put' && mergeTarget) {
      const oCm = get(`SELECT portions,total FROM entity_consumables WHERE entityId=? AND rule=?`, o.id, RULE);
      const mCm = get(`SELECT portions,total FROM entity_consumables WHERE entityId=? AND rule=?`, mergeTarget.id, RULE);
      if (!oCm || !mCm || oCm.portions !== o.consumablePortions || mCm.portions !== mergeTarget.consumablePortions ||
          oCm.portions < 1 || mCm.portions < 1 || mCm.portions + oCm.portions > 1000) throw Error('RESOURCE_FENCE');
      const newPortions = mCm.portions + oCm.portions;
      const newTotal = Math.max(mCm.total, newPortions);
      ensure(run(`UPDATE entity_consumables SET portions=?,total=? WHERE entityId=? AND rule=? AND portions=?`,
        newPortions, newTotal, mergeTarget.id, RULE, mCm.portions));
      ensure(run(`UPDATE entity_consumables SET portions=0 WHERE entityId=? AND rule=? AND portions=?`,
        o.id, RULE, oCm.portions));
      ensure(run(`UPDATE world_entities SET placeId=NULL,holderId=NULL,parentId=NULL
        WHERE id=? AND fixed=0 AND placeId IS ? AND holderId IS ? AND parentId IS ?`,
        o.id, o.placeId, o.holderId, o.parentId));
      if (isEnvironmentEnabled(db)) settleEntitySurface(db, mergeTarget.id, clock());
      const simpleTransfer = !o.isObject && !o.parentId && !other;
      if (simpleTransfer) eventType = 'item.transferred';
      changes.to = {
        place: !other ? s.actor.place : null,
        holder: null,
        inside: other?.id ?? null,
        mergedInto: mergeTarget.id,
      };
      visible.merged = true;
      visible.portions = newPortions;
    } else if (name === 'take' || name === 'put') {
      settleEntitySurface(db, o.id, clock());
      if (o.deposit) {
        ensure(run('DELETE FROM entity_deposits WHERE entityId=? AND personaId=? AND placeId=?', o.id, c.personaId, s.actor.place));
        changes.from.deposit = true;
      }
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
      if (other?.matWater) {
        const waterChange = matWaterChange;
        ensure(run('UPDATE entity_origins SET initialPortions=initialPortions+1 WHERE entityId=? AND rule=?', o.id, RULE));
        const origin = get('SELECT initialPortions FROM entity_origins WHERE entityId=? AND rule=?', o.id, RULE);
        if (!origin) throw Error('RESOURCE_FENCE');
        const newOrdinal = origin.initialPortions;
        ensure(run('INSERT INTO entity_portions(batch,ordinal,vesselId,consumedBy,revision) VALUES(?,?,?,NULL,1)', o.id, newOrdinal, o.id));
        ensure(run('UPDATE entity_consumables SET portions=portions+1 WHERE entityId=? AND portions<total', o.id));
        changes.water = { ...waterChange, batch: o.id, ordinal: newOrdinal, to: o.id, unit: 'portion' };
        visible.portion = 1;
        visible.portions = units(o.id);
      } else {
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
      }
    } else throw Error('INVALID_OPERATION');

    changes.versions = other?.matWater ? [[other.id, other.revision, other.revision + 1]] : [];
    for (const row of involved.values()) {
      ensure(run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=? AND rule=?', row.id, row.revision, RULE));
      changes.versions.push([row.id, row.revision, row.revision + 1]);
      if (lockChain) ensure(run('DELETE FROM entity_transient_occupancy WHERE entityId=? AND receiptId=?', row.id, receiptId));
    }
    if (name === 'take' || name === 'close') body?.reconcileFocus?.(s.actor.place, clock());
    if (s.viewer.perceptionV8 === true && (name === 'put' || name === 'take')) {
      const grants = grantsFor(s.viewer.personaId);
      const canPut = !grants || grants.has('put');
      const cont = name === 'put' ? other : (o.parentId ? o.chain[1] : null);
      if (cont && (cont.shape === 'storage' || cont.facTemplate === 'shelf')) {
        const occupied = slots(cont.id);
        const capacity = cont.containerCapacity ?? cont.facCapacity ?? cont.capacity ?? 0;
        const isFull = occupied >= capacity;
        const isOpen = !!cont.opened;
        const canPutMore = canPut && isOpen && usable(cont, s.viewer.personaId) && !isFull;
        const contChain = cont.chain ?? o.chain.slice(1);
        const refreshedTargetRef = cont.facTemplate === 'shelf'
          ? s.ref('facility', cont.id, cont.revision + 1)
          : s.ref('entity', contChain.map(p => [p.id, p.revision + 1]), cont.contentRevision ?? null);
        const refreshedDestRef = canPutMore ? s.ref('storage', refreshedTargetRef) : null;
        visible.container = {
          name: cont.name,
          targetRef: refreshedTargetRef,
          occupied,
          capacity,
          ...(refreshedDestRef && { destinationRef: refreshedDestRef }),
          ...(isFull && { full: true }),
        };
        if (refreshedDestRef) visible.destinationRef = refreshedDestRef;
      } else if (name === 'put' && !other && floorCount(db, s.actor.place) < limit) {
        visible.hereDestinationRef = s.here.destinationRef;
      }
    }
    return {
      type: eventType,
      visible,
      objectRef: splitHeldId ?? o.id,
      beforeRevision: splitHeldId ? 1 : o.revision,
      afterRevision: splitHeldId ? 2 : o.revision + 1,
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
