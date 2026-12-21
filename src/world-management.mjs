import { publishConstruction } from './delivery.mjs';
import { socialDirectory } from './social-directory.mjs';
import { randomUUID } from 'node:crypto';
import { digest, id as validId } from './runtime.mjs';
import { floorCount, buildFacility, buildObject } from './object-rules.mjs';
import { resolveDefId, isValidFixtureTemplate, getDef } from './item-catalog.mjs';
import { worldLimit, worldText } from './world.mjs';
import { appendMaterial, validMaterialItem } from './material.mjs';
import { isEnvironmentEnabled, seedPlaceEnvironment, settleEntitySurface } from './environment-rules.mjs';

// P03/P05/P09 · I11. One store per world. The caller owns the authenticated
// manager, global config revision and transaction. No persona call or I10
// proposal is created. The construction receipt is also the map event source.
const actorLimit = 16;
const places = new Set(['place', 'house', 'facility']);
const items = new Set(['book', 'food', 'water', 'item']);
const facilityTemplates = new Set(['seat', 'planter', 'bed', 'lamp', 'desk', 'cookware', 'shelf', 'noteboard']);
const isTemplate = t => isValidFixtureTemplate(t);
const fields = new Set(['requestId', 'version', 'kind', 'name', 'placeId', 'pages', 'portions', 'region', 'texture', 'template', 'capacity', 'sheltered']);
const required = ['requestId', 'version', 'kind', 'name', 'placeId'];
const invalid = () => { throw Error('INVALID_ARGUMENT'); };

function validate(command) {
  if (!command || typeof command !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(command))) invalid();
  for (const key of Reflect.ownKeys(command)) {
    const d = Object.getOwnPropertyDescriptor(command, key);
    if (!fields.has(key) || !d.enumerable || !Object.hasOwn(d, 'value')) invalid();
  }
  const has = key => Object.hasOwn(command, key);
  const { requestId, version, kind, name, placeId, pages, region, texture, template, capacity, sheltered } = command;
  const supply = kind === 'food' || kind === 'water';
  if (!required.every(has) || ![requestId, name, placeId].every(worldText) ||
      !Number.isSafeInteger(version) || version < 0 || !(places.has(kind) || items.has(kind)) ||
      (has('texture') && typeof texture !== 'boolean') ||
      (has('sheltered') && (!places.has(kind) || typeof sheltered !== 'boolean')) ||
      (has('region') && (!places.has(kind) || !worldText(region) || [...region].length > 20)) ||
      has('pages') !== (kind === 'book') || (has('portions') && !supply) ||
      (has('template') && (kind !== 'item' || !isTemplate(template))) ||
      (has('capacity') && (!has('template') || template === 'panel' || !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 16))) {
    invalid();
  }
  const portions = has('portions') ? command.portions : supply ? 1 : undefined;
  if (!validMaterialItem({ kind, pages, portions })) invalid();
  if (kind === 'book' && (Object.getPrototypeOf(pages) !== Array.prototype ||
      Reflect.ownKeys(pages).length !== pages.length + 1)) invalid();
  const resolvedCapacity = has('template')
    ? (has('capacity') ? capacity : template === 'storage' ? 4 : template === 'panel' ? 0 : 1)
    : undefined;
  return { kind, pages, portions, template: has('template') ? template : null, capacity: resolvedCapacity };
}

export function worldManagement({ db, worldInstanceId, bodyRule }) {
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const directory = socialDirectory(db);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  if (get('SELECT world_instance_id FROM ema_store WHERE singleton=1')?.world_instance_id !== worldInstanceId) {
    throw Error('FORBIDDEN');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS town_arrivals(
      personaId TEXT PRIMARY KEY REFERENCES world_actors, receiptId TEXT NOT NULL UNIQUE,
      placeId TEXT NOT NULL REFERENCES world_places, at INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS town_builds(
      requestId TEXT PRIMARY KEY, payloadDigest TEXT NOT NULL, version INTEGER NOT NULL,
      receiptId TEXT NOT NULL UNIQUE, eventId TEXT NOT NULL UNIQUE, at INTEGER NOT NULL,
      source TEXT NOT NULL CHECK(source='I11'), objectId TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL, name TEXT NOT NULL, placeId TEXT NOT NULL REFERENCES world_places,
      region TEXT, texture INTEGER NOT NULL CHECK(texture IN (0,1)), portions INTEGER,
      template TEXT, capacity INTEGER, ruleVersion INTEGER NOT NULL DEFAULT 1) STRICT;
    CREATE VIEW IF NOT EXISTS town_public_places AS
      SELECT p.id,p.name,l.lit FROM world_places p JOIN world_place_meta m ON m.placeId=p.id
      JOIN mat_lights l ON l.place=p.id WHERE m.isPrivate=0 AND m.isolatedZone IS NULL;
  `);
  const buildCols = new Set(db.prepare('PRAGMA table_info(town_builds)').all().map(r => r.name));
  if (!buildCols.has('template')) db.exec('ALTER TABLE town_builds ADD COLUMN template TEXT');
  if (!buildCols.has('capacity')) db.exec('ALTER TABLE town_builds ADD COLUMN capacity INTEGER');
  if (!buildCols.has('ruleVersion')) db.exec('ALTER TABLE town_builds ADD COLUMN ruleVersion INTEGER NOT NULL DEFAULT 1');

  function tick() {
    if (!db.isTransaction) throw Error('FORBIDDEN');
    const at = get(`SELECT tick FROM world_clock JOIN world_seed USING(singleton)
      JOIN ema_store USING(singleton) WHERE singleton=1 AND world_instance_id=?`, worldInstanceId)?.tick;
    if (!Number.isSafeInteger(at) || at < 0) throw Error('NOT_AVAILABLE');
    return at;
  }
  function member(personaId) {
    if (!validId(personaId) || !get('SELECT 1 FROM people WHERE personaId=? AND enabled=1', personaId)) {
      throw Error('FORBIDDEN');
    }
  }
  function site(placeId) {
    if (!get('SELECT 1 FROM town_public_places WHERE id=?', placeId)) throw Error('NOT_AVAILABLE');
  }
  function join(personaId) {
    const at = tick();
    member(personaId);
    const prior = get('SELECT receiptId FROM town_arrivals WHERE personaId=?', personaId);
    if (prior) return { receiptId: prior.receiptId };
    site('study');
    if (get('SELECT 1 FROM world_actors WHERE id=?', personaId)) throw Error('CONFLICT');
    if (get('SELECT count(*) n FROM world_actors').n >= actorLimit) throw Error('NOT_AVAILABLE');
    const receiptId = randomUUID();
    run("INSERT INTO world_actors(id,place) VALUES(?,'study')", personaId);
    appendMaterial(db, at, { actors: [{ personaId }], bodyRule });
    const alias = `同伴-${digest([worldInstanceId, 'alias', personaId]).slice(0, 6)}`;
    directory.joinActor(personaId, alias);
    run("INSERT INTO town_arrivals VALUES(?,?,'study',?)", personaId, receiptId, at);
    return { receiptId };
  }

  function build(command) {
    const at = tick();
    const material = validate(command);
    const { requestId, version, kind, name, placeId, region, texture } = command;
    const payload = digest(command);
    const prior = get('SELECT payloadDigest,receiptId,objectId FROM town_builds WHERE requestId=?', requestId);
    site(placeId);
    if (prior) {
      if (prior.payloadDigest !== payload) throw Error('CONFLICT');
      if (places.has(kind)) site(prior.objectId);
      return { receiptId: prior.receiptId, id: prior.objectId };
    }
    const id = randomUUID(), receiptId = randomUUID(), eventId = randomUUID();
    if (places.has(kind)) {
      if (get('SELECT count(*) n FROM world_places').n >= worldLimit ||
          get('SELECT count(*) n FROM world_edges WHERE src=?', placeId).n >= worldLimit) throw Error('NOT_AVAILABLE');
      run('INSERT INTO world_places VALUES(?,?)', id, name);
      run('INSERT INTO world_edges VALUES(?,?),(?,?)', placeId, id, id, placeId);
      directory.addPlace(id);
      const environment=get('SELECT temperature FROM mat_place_temperatures WHERE place=?',placeId);
      appendMaterial(db, at, { places: [{ id,...environment }] });
      seedPlaceEnvironment(db, [{ id, kind, ...(Object.hasOwn(command, 'sheltered') && { sheltered: command.sheltered }) }]);
    } else if (material.template) {
      if (floorCount(db, placeId) >= worldLimit) throw Error('NOT_AVAILABLE');
      if (facilityTemplates.has(material.template)) {
        buildFacility(db, { id, name, placeId, template: material.template, capacity: material.capacity, source: 'I11', limit: worldLimit });
      } else {
        buildObject(db, { id, name, placeId, shape: material.template, capacity: material.capacity,
          transparent: material.template === 'panel', fixed: material.template !== 'vessel', at, source: 'I11', limit: worldLimit });
      }
      if (isEnvironmentEnabled(db)) settleEntitySurface(db, id, at);
    } else {
      if (floorCount(db,placeId) >= worldLimit) throw Error('NOT_AVAILABLE');
      const defId = resolveDefId({ kind, name });
      run("INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision) VALUES(?,?,?,1,0,NULL,'[]',?,NULL,NULL,'{}',1)", id, defId, name, placeId);
      appendMaterial(db, at, { items: [{ id, defId, ...material }] });
      if (isEnvironmentEnabled(db)) settleEntitySurface(db, id, at);
    }
    run(`INSERT INTO town_builds(requestId,payloadDigest,version,receiptId,eventId,at,source,
      objectId,kind,name,placeId,region,texture,portions,template,capacity,ruleVersion) VALUES(?,?,?,?,?,?,'I11',?,?,?,?,?,?,?,?,?,1)`,
      requestId, payload, version, receiptId, eventId, at, id, kind, name, placeId,
      region ?? null, +(texture ?? false), material.portions ?? null, material.template, material.capacity ?? null);
    publishConstruction(db, worldInstanceId, eventId);
    return { receiptId, id };
  }

  // I11 only. Both additions and their construction facts share the outer
  // command transaction. Do not refill held items, revive deleted IDs, or feed
  // a character. A second explicit click can only replace a fresh shortfall.
  function restock({requestId,version}) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    const placeId='kitchen';
    site(placeId);
    const restocked={};
    for(const [kind,name,goal] of [['food','补给饭团',72],['water','补给饮用水',96]]) {
      const {stock}=get(`SELECT coalesce(sum(c.portions),0) stock FROM entity_consumables c
        JOIN world_entities e ON e.id=c.entityId
        LEFT JOIN entity_origins o ON o.entityId=e.id
        WHERE c.kind=? AND c.rule=1 AND o.entityId IS NULL AND e.placeId=? AND e.holderId IS NULL AND e.parentId IS NULL`,kind,placeId);
      const portions=Math.max(0,goal-stock);
      if (portions) build({requestId:digest([worldInstanceId,'restock',requestId,kind]),version,placeId,kind,name,portions});
      restocked[kind]=portions;
    }
    return restocked;
  }
  return { join, build, restock, displayName: directory.displayName, tick, member };
}
