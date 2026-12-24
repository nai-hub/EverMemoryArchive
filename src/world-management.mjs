import { isResident, residentSQL } from './residents.mjs';
import {customPack} from './world-pack-context.mjs';
import { publishConstruction } from './delivery.mjs';
import { socialDirectory } from './social-directory.mjs';
import { randomUUID } from 'node:crypto';
import { digest, id as validId, containsToolProtocol } from './runtime.mjs';
import { floorCount, buildFacility, buildObject, reviseReadableEntity, detachPublicEntity } from './object-rules.mjs';
import { createCatalogRegistry } from './item-catalog.mjs';
import { worldLimit, worldText, ensureSightTables, ensureDefaultPlaceRegions, ensureCatalogSight } from './world.mjs';
import { appendMaterial, validMaterialItem, anchorArrival } from './material.mjs';
import { isEnvironmentEnabled, isPlaceSheltered, seedPlaceEnvironment, settleEntitySurface } from './environment-rules.mjs';
import { createRegionRegistry, isCoastalRegionHint, isHillsideRegionHint } from './world-regions.mjs';

// P03/P05/P09 · I11. One store per world. The caller owns the authenticated
// manager, global config revision and transaction. No persona call or I10
// proposal is created. The construction receipt is also the map event source.
const actorLimit = 16;
const places = new Set(['place', 'house', 'facility']);
const items = new Set(['book', 'food', 'water', 'ingredient', 'item']);
const facilityTemplates = new Set(['seat', 'planter', 'bed', 'lamp', 'desk', 'cookware', 'cookware_pan', 'cookware_pot', 'shelf', 'noteboard']);
const fields = new Set(['requestId', 'version', 'kind', 'name', 'placeId', 'pages', 'portions', 'region', 'texture', 'template', 'capacity', 'sheltered', 'parentId', 'tags', 'defId', 'connectIds', 'regionId', 'sightId']);
const required = ['requestId', 'version', 'kind', 'name', 'placeId'];
const bookFields = new Set(['requestId', 'version', 'entityId', 'mode', 'pages']);
const bookRequired = ['requestId', 'version', 'entityId', 'mode', 'pages'];
const connectFields = new Set(['requestId', 'version', 'fromPlaceId', 'toPlaceId']);
const connectRequired = ['requestId', 'version', 'fromPlaceId', 'toPlaceId'];
const placeSightFields = new Set(['requestId', 'version', 'placeId', 'regionId', 'objectId', 'sightId']);
const placeSightRequired = ['requestId', 'version', 'placeId'];
const removeFields = new Set(['requestId', 'version', 'entityId']);
const removeRequired = ['requestId', 'version', 'entityId'];
const bulletinFields = new Set(['requestId', 'version', 'mode', 'noticeId', 'title', 'body']);
const validBulletinTitle = v => typeof v === 'string' && [...v].length <= 40 && !v.includes('\0') && v.isWellFormed() && !containsToolProtocol(v);
const validBulletinBody = v => typeof v === 'string' && v.trim().length > 0 && [...v].length <= 240 && !v.includes('\0') && v.isWellFormed() && !containsToolProtocol(v);
const invalid = () => { throw Error('INVALID_ARGUMENT'); };
const pageText = v => typeof v === 'string' && v.length <= 1000 && v.trim().length > 0 && !v.includes('\0') && v.isWellFormed();
const pureArray = v => Array.isArray(v) && Object.getPrototypeOf(v) === Array.prototype && Reflect.ownKeys(v).length === v.length + 1;

function validate(command, regions, catalog, pack) {
  const {regionInfo, sightInfo} = regions;
  const {isValidFixtureTemplate: isTemplate, isStandardIngredientDef, expandCulinaryTags} = catalog;
  if (!command || typeof command !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(command))) invalid();
  for (const key of Reflect.ownKeys(command)) {
    const d = Object.getOwnPropertyDescriptor(command, key);
    if (!fields.has(key) || !d.enumerable || !Object.hasOwn(d, 'value')) invalid();
  }
  const has = key => Object.hasOwn(command, key);
  const { requestId, version, kind, name, placeId, pages, region, texture, template, capacity, sheltered, parentId, tags, defId, connectIds, regionId, sightId } = command;
  const supply = kind === 'food' || kind === 'water' || kind === 'ingredient';
  const culinary = kind === 'food' || kind === 'ingredient';
  const portable = !places.has(kind) && (!has('template') || template === 'vessel');
  const isPlaceBuild = places.has(kind);
  const isPanelBuild = kind === 'item' && template === 'panel';
  const placeSheltered = has('sheltered') ? sheltered : (kind !== 'place');
  if (!required.every(has) || ![requestId, name, placeId].every(worldText) ||
      !Number.isSafeInteger(version) || version < 0 || !(isPlaceBuild || items.has(kind)) ||
      (has('texture') && typeof texture !== 'boolean') ||
      (has('sheltered') && (!isPlaceBuild || typeof sheltered !== 'boolean')) ||
      (has('region') && (!isPlaceBuild || !worldText(region) || [...region].length > 20)) ||
      (has('connectIds') && (!isPlaceBuild || !pureArray(connectIds) || connectIds.length > 16 || !connectIds.every(worldText))) ||
      (has('regionId') && (!isPlaceBuild || !regionInfo(regionId))) ||
      (has('sightId') && (!(isPlaceBuild || isPanelBuild) || !sightInfo(sightId) || (isPlaceBuild && placeSheltered))) ||
      has('pages') !== (kind === 'book') || (has('portions') && !supply) ||
      (has('template') && (kind !== 'item' || template === 'bulletin' || !isTemplate(template))) ||
      (has('defId') && pack?.catalog.systemFixtures.some(f => f.defId === defId)) ||
      (has('capacity') && (!has('template') || template === 'panel' || !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 16)) ||
      (has('parentId') && (!portable || !worldText(parentId))) ||
      (has('defId') && (kind !== 'ingredient' || !isStandardIngredientDef(defId))) ||
      (has('tags') && (!culinary || has('defId')))) {
    invalid();
  }
  const portions = has('portions') ? command.portions : supply ? 1 : undefined;
  if (!validMaterialItem({ kind, pages, portions })) invalid();
  if (kind === 'book' && !pureArray(pages)) invalid();
  const expandedTags = has('tags') ? expandCulinaryTags(tags) : undefined;
  const resolvedCapacity = has('template')
    ? (has('capacity') ? capacity : template === 'storage' ? 4 : template === 'panel' ? 0 : 1)
    : undefined;
  return {
    kind,
    pages,
    portions,
    template: has('template') ? template : null,
    capacity: resolvedCapacity,
    ...(expandedTags && { tags: expandedTags }),
    ...(has('defId') && { defId }),
    parentId: has('parentId') ? parentId : null,
    connectIds: has('connectIds') ? connectIds : null,
    regionId: has('regionId') ? regionId : null,
    sightId: has('sightId') ? sightId : null,
  };
}

function validateBookRevision(command) {
  if (!command || typeof command !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(command))) invalid();
  for (const key of Reflect.ownKeys(command)) {
    const d = Object.getOwnPropertyDescriptor(command, key);
    if (!bookFields.has(key) || !d.enumerable || !Object.hasOwn(d, 'value')) invalid();
  }
  const has = key => Object.hasOwn(command, key);
  const { requestId, version, entityId, mode, pages } = command;
  if (!bookRequired.every(has) || ![requestId, entityId].every(worldText) ||
      !Number.isSafeInteger(version) || version < 0 || !['append', 'replace'].includes(mode) ||
      !pureArray(pages) || pages.length < 1 || pages.length > 50 || !pages.every(pageText)) {
    invalid();
  }
}

function validateConnect(command) {
  if (!command || typeof command !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(command))) invalid();
  for (const key of Reflect.ownKeys(command)) {
    const d = Object.getOwnPropertyDescriptor(command, key);
    if (!connectFields.has(key) || !d.enumerable || !Object.hasOwn(d, 'value')) invalid();
  }
  const has = key => Object.hasOwn(command, key);
  const { requestId, version, fromPlaceId, toPlaceId } = command;
  if (!connectRequired.every(has) || ![requestId, fromPlaceId, toPlaceId].every(worldText) ||
      !Number.isSafeInteger(version) || version < 0 || fromPlaceId === toPlaceId) {
    invalid();
  }
}

function validatePlaceSight(command, {regionInfo,sightInfo}) {
  if (!command || typeof command !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(command))) invalid();
  for (const key of Reflect.ownKeys(command)) {
    const d = Object.getOwnPropertyDescriptor(command, key);
    if (!placeSightFields.has(key) || !d.enumerable || !Object.hasOwn(d, 'value')) invalid();
  }
  const has = key => Object.hasOwn(command, key);
  const { requestId, version, placeId, regionId, objectId, sightId } = command;
  if (!placeSightRequired.every(has) || ![requestId, placeId].every(worldText) ||
      !Number.isSafeInteger(version) || version < 0) {
    invalid();
  }
  if (!has('regionId') && !has('sightId')) invalid();
  if (has('regionId') && !regionInfo(regionId)) invalid();
  if (has('objectId') && (!worldText(objectId) || !has('sightId'))) invalid();
  if (has('sightId') && sightId !== null && !sightInfo(sightId)) invalid();
}

function validateRemoveEntity(command) {
  if (!command || typeof command !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(command))) invalid();
  for (const key of Reflect.ownKeys(command)) {
    const d = Object.getOwnPropertyDescriptor(command, key);
    if (!removeFields.has(key) || !d.enumerable || !Object.hasOwn(d, 'value')) invalid();
  }
  const has = key => Object.hasOwn(command, key);
  const { requestId, version, entityId } = command;
  if (!removeRequired.every(has) || ![requestId, entityId].every(worldText) ||
      !Number.isSafeInteger(version) || version < 0) {
    invalid();
  }
}

function validateBulletinCommand(command) {
  if (!command || typeof command !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(command))) invalid();
  for (const key of Reflect.ownKeys(command)) {
    const d = Object.getOwnPropertyDescriptor(command, key);
    if (!bulletinFields.has(key) || !d.enumerable || !Object.hasOwn(d, 'value')) invalid();
  }
  const has = key => Object.hasOwn(command, key);
  const { requestId, version, mode, noticeId, title, body } = command;
  if (!['requestId', 'version', 'mode'].every(has) || !worldText(requestId) ||
      !Number.isSafeInteger(version) || version < 0 || !['add', 'edit', 'erase'].includes(mode)) {
    invalid();
  }
  if (mode === 'add') {
    if (has('noticeId') || !has('body') || !validBulletinBody(body) || (has('title') && !validBulletinTitle(title))) invalid();
  } else if (mode === 'edit') {
    if (!has('noticeId') || !worldText(noticeId) || !has('body') || !validBulletinBody(body) || (has('title') && !validBulletinTitle(title))) invalid();
  } else {
    if (!has('noticeId') || !worldText(noticeId) || has('title') || has('body')) invalid();
  }
}

export function worldManagement({ db, worldInstanceId, bodyRule }) {
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const pack = customPack(db);
  const regions = createRegionRegistry(pack);
  const {canPlaceUseRegion, canObserveSightInRegion} = regions;
  const catalog = createCatalogRegistry(pack);
  const {resolveDefId, getDef, defaultTagsFor} = catalog;
  const directory = socialDirectory(db);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  if (get('SELECT world_instance_id FROM ema_store WHERE singleton=1')?.world_instance_id !== worldInstanceId) {
    throw Error('FORBIDDEN');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS town_arrivals(
      personaId TEXT PRIMARY KEY REFERENCES world_actors, receiptId TEXT NOT NULL UNIQUE,
      placeId TEXT NOT NULL REFERENCES world_places, at INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS world_crossings(
      transferId TEXT NOT NULL, direction TEXT NOT NULL CHECK(direction IN ('depart','arrive')),
      personaId TEXT NOT NULL REFERENCES world_actors, soulId TEXT NOT NULL, binding TEXT NOT NULL,
      receiptId TEXT NOT NULL UNIQUE, placeId TEXT NOT NULL REFERENCES world_places,
      at INTEGER NOT NULL, actorRevision INTEGER NOT NULL, final INTEGER NOT NULL CHECK(final IN (0,1)),
      PRIMARY KEY(transferId,direction)) STRICT;
    CREATE TABLE IF NOT EXISTS town_builds(
      requestId TEXT PRIMARY KEY, payloadDigest TEXT NOT NULL, version INTEGER NOT NULL,
      receiptId TEXT NOT NULL UNIQUE, eventId TEXT NOT NULL UNIQUE, at INTEGER NOT NULL,
      source TEXT NOT NULL CHECK(source='I11'), objectId TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL, name TEXT NOT NULL, placeId TEXT NOT NULL REFERENCES world_places,
      region TEXT, texture INTEGER NOT NULL CHECK(texture IN (0,1)), portions INTEGER,
      template TEXT, capacity INTEGER, ruleVersion INTEGER NOT NULL DEFAULT 1,
      parentId TEXT, tags TEXT, sheltered INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS town_book_revisions(
      requestId TEXT PRIMARY KEY,
      payloadDigest TEXT NOT NULL,
      version INTEGER NOT NULL,
      receiptId TEXT UNIQUE NOT NULL,
      entityId TEXT NOT NULL REFERENCES world_entities(id),
      mode TEXT NOT NULL CHECK(mode IN ('append','replace')),
      fromContentRevision INTEGER NOT NULL,
      toContentRevision INTEGER NOT NULL,
      pageCount INTEGER NOT NULL,
      at INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS town_place_connections(
      requestId TEXT PRIMARY KEY,
      payloadDigest TEXT NOT NULL,
      version INTEGER NOT NULL,
      receiptId TEXT UNIQUE NOT NULL,
      eventId TEXT UNIQUE NOT NULL,
      fromPlaceId TEXT NOT NULL REFERENCES world_places,
      toPlaceId TEXT NOT NULL REFERENCES world_places,
      at INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS town_place_sight_configs(
      requestId TEXT PRIMARY KEY,
      payloadDigest TEXT NOT NULL,
      version INTEGER NOT NULL,
      receiptId TEXT UNIQUE NOT NULL,
      placeId TEXT NOT NULL REFERENCES world_places,
      regionId TEXT NOT NULL,
      objectId TEXT,
      sightId TEXT,
      at INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS world_bulletin_notices(
      noticeId TEXT PRIMARY KEY,
      entityId TEXT NOT NULL REFERENCES world_entities(id),
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS world_bulletin_entity ON world_bulletin_notices(entityId, createdAt);
    CREATE TABLE IF NOT EXISTS town_entity_removals(
      requestId TEXT PRIMARY KEY,
      payloadDigest TEXT NOT NULL,
      version INTEGER NOT NULL,
      receiptId TEXT UNIQUE NOT NULL,
      eventId TEXT UNIQUE NOT NULL,
      at INTEGER NOT NULL,
      entityId TEXT NOT NULL REFERENCES world_entities(id),
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      placeId TEXT REFERENCES world_places,
      parentId TEXT REFERENCES world_entities(id)) STRICT;
    CREATE VIEW IF NOT EXISTS town_public_places AS
      SELECT p.id,p.name,l.lit FROM world_places p JOIN world_place_meta m ON m.placeId=p.id
      JOIN mat_lights l ON l.place=p.id WHERE m.isPrivate=0 AND m.isolatedZone IS NULL;
  `);
  ensureSightTables(db);
  if (db.isTransaction && get('SELECT 1 FROM world_places LIMIT 1')) {
    ensureDefaultPlaceRegions(db);
  }
  const buildCols = new Set(db.prepare('PRAGMA table_info(town_builds)').all().map(r => r.name));
  if (!buildCols.has('template')) db.exec('ALTER TABLE town_builds ADD COLUMN template TEXT');
  if (!buildCols.has('capacity')) db.exec('ALTER TABLE town_builds ADD COLUMN capacity INTEGER');
  if (!buildCols.has('ruleVersion')) db.exec('ALTER TABLE town_builds ADD COLUMN ruleVersion INTEGER NOT NULL DEFAULT 1');
  if (!buildCols.has('parentId')) db.exec('ALTER TABLE town_builds ADD COLUMN parentId TEXT');
  if (!buildCols.has('tags')) db.exec('ALTER TABLE town_builds ADD COLUMN tags TEXT');
  if (!buildCols.has('sheltered')) db.exec('ALTER TABLE town_builds ADD COLUMN sheltered INTEGER');

  function tick() {
    if (!db.isTransaction) throw Error('FORBIDDEN');
    const at = get(`SELECT tick FROM world_clock JOIN world_seed USING(singleton)
      JOIN ema_store USING(singleton) WHERE singleton=1 AND world_instance_id=?`, worldInstanceId)?.tick;
    if (!Number.isSafeInteger(at) || at < 0) throw Error('NOT_AVAILABLE');
    return at;
  }
  function member(personaId) {
    if (!validId(personaId) || !isResident(db, personaId) || !get('SELECT 1 FROM people WHERE personaId=? AND enabled=1', personaId)) {
      throw Error('FORBIDDEN');
    }
  }
  function site(placeId) {
    if (!get('SELECT 1 FROM town_public_places WHERE id=?', placeId)) throw Error('NOT_AVAILABLE');
  }
  function assertPublicEntityLocation(row) {
    if (!row || row.rule !== 1 || row.owner !== null || row.users !== '[]') throw Error('NOT_AVAILABLE');
    if (row.placeId) {
      site(row.placeId);
      return;
    }
    if (row.holderId) {
      if (!get(`SELECT 1 FROM world_actors a JOIN town_public_places p ON p.id=a.place
        JOIN people u ON u.personaId=a.id AND u.enabled=1 WHERE a.id=? AND ${residentSQL(db, 'a.id')}`, row.holderId)) {
        throw Error('NOT_AVAILABLE');
      }
      return;
    }
    let cur = row;
    let depth = 0;
    while (cur.parentId) {
      if (++depth > 8) throw Error('NOT_AVAILABLE');
      cur = get('SELECT id,rule,owner,users,placeId,holderId,parentId FROM world_entities WHERE id=?', cur.parentId);
      if (!cur || cur.rule !== 1 || cur.owner !== null || cur.users !== '[]' || cur.holderId !== null) {
        throw Error('NOT_AVAILABLE');
      }
      if (cur.placeId) {
        site(cur.placeId);
        return;
      }
    }
    throw Error('NOT_AVAILABLE');
  }
  const spawn = pack ? pack.places[0].id : 'study';
  // Only paths through public sites count. UNION also bounds cyclic maps.
  function landings() {
    return all(`WITH RECURSIVE reachable(id) AS (
      SELECT id FROM town_public_places WHERE id=?
      UNION SELECT p.id FROM reachable r JOIN world_edges e ON e.src=r.id
        JOIN town_public_places p ON p.id=e.dst)
      SELECT p.id,p.name FROM reachable r JOIN town_public_places p ON p.id=r.id
      ORDER BY p.id<>?,p.id`, spawn, spawn).map(({ id, name }) => ({ id, name }));
  }
  function join(personaId) {
    const at = tick();
    // New local identities have no residence proof until after this insert.
    if (!validId(personaId) || !get('SELECT 1 FROM people WHERE personaId=? AND enabled=1', personaId)) throw Error('FORBIDDEN');
    const prior = get('SELECT receiptId FROM town_arrivals WHERE personaId=?', personaId);
    if (prior) {
      member(personaId);
      return { receiptId: prior.receiptId };
    }
    const arrival = spawn;
    site(arrival);
    if (get('SELECT 1 FROM world_actors WHERE id=?', personaId)) throw Error('CONFLICT');
    if (get(`SELECT count(*) n FROM world_actors a WHERE ${residentSQL(db, 'a.id')}`).n >= actorLimit) throw Error('NOT_AVAILABLE');
    const receiptId = randomUUID();
    run("INSERT INTO world_actors(id,place) VALUES(?,?)", personaId, arrival);
    appendMaterial(db, at, { actors: [{ personaId }], bodyRule });
    const alias = `同伴-${digest([worldInstanceId, 'alias', personaId]).slice(0, 6)}`;
    directory.joinActor(personaId, alias);
    run("INSERT INTO town_arrivals VALUES(?,?,?,?)", personaId, receiptId, arrival, at);
    return { receiptId };
  }

  // I11 only. The coordinator owns the reservation, identity and PRESENT
  // transition. Historical actor rows and the original join receipt survive.
  const binding = ({ fromWorld, toWorld, generation, sourceTick }) => digest([fromWorld, toWorld, generation, sourceTick]);
  function crossing(ctx, direction) {
    const { personaId, soulId, transferId, fromWorld, toWorld } = ctx;
    if (!db.isTransaction || !validId(personaId) || !soulId || !transferId || !fromWorld || !toWorld ||
        fromWorld === toWorld || !Number.isSafeInteger(ctx.generation) || !Number.isSafeInteger(ctx.sourceTick) ||
        (direction === 'depart' ? fromWorld : toWorld) !== worldInstanceId) throw Error('FORBIDDEN');
    const old = get('SELECT * FROM world_crossings WHERE transferId=? AND direction=?', transferId, direction);
    if (old && (old.personaId !== personaId || old.soulId !== soulId || old.binding !== binding(ctx))) throw Error('CONFLICT');
    return old;
  }
  function recordCrossing(ctx, direction, at) {
    const { transferId, personaId, soulId } = ctx;
    const receiptId = randomUUID();
    if (!run(`INSERT INTO world_crossings SELECT ?,?,id,?,?,?,place,?,revision,? FROM world_actors WHERE id=?`,
      transferId, direction, soulId, binding(ctx), receiptId, at, +(direction === 'depart'), personaId).changes) throw Error('CONFLICT');
    return { receiptId };
  }
  function depart(ctx) {
    const prior = crossing(ctx, 'depart');
    if (prior) return { receiptId: prior.receiptId };
    if (ctx.sourceTick > tick() || !run(`UPDATE world_actors SET revision=revision+1 WHERE id=?`, ctx.personaId).changes) {
      throw Error('CONFLICT');
    }
    return recordCrossing(ctx, 'depart', ctx.sourceTick);
  }
  function checkLanding({ personaId, placeId, tick: at }) {
    if (at !== tick() || !landings().some(p => p.id === placeId) ||
        get(`SELECT count(*) n FROM world_actors a WHERE a.id<>? AND ${residentSQL(db, 'a.id')}`, personaId).n >= actorLimit) {
      throw Error('NOT_AVAILABLE');
    }
  }
  function arrive(ctx) {
    const prior = crossing(ctx, 'arrive');
    if (prior) {
      if (prior.placeId !== ctx.placeId) throw Error('CONFLICT');
      return { receiptId: prior.receiptId };
    }
    checkLanding(ctx);
    const { personaId, name, placeId, returning } = ctx;
    if (!get('SELECT 1 FROM people WHERE personaId=?', personaId) ||
        !!get('SELECT 1 FROM world_actors WHERE id=?', personaId) !== !!returning) throw Error('CONFLICT');
    if (returning) {
      if (!run(`UPDATE world_actors SET place=?,revision=revision+1 WHERE id=? AND EXISTS (
        SELECT 1 FROM world_crossings c WHERE c.personaId=world_actors.id AND c.soulId=?
          AND c.direction='depart' AND c.actorRevision=world_actors.revision)`, placeId, personaId, ctx.soulId).changes) {
        throw Error('CONFLICT');
      }
      directory.displayName(personaId, name);
    } else {
      run('INSERT INTO world_actors(id,place) VALUES(?,?)', personaId, placeId);
      appendMaterial(db, ctx.tick, { actors: [{ personaId }], bodyRule });
      directory.joinActor(personaId, name);
    }
    return recordCrossing(ctx, 'arrive', ctx.tick);
  }
  // Called even for an unchanged landing: time spent STAGED is not life time.
  function relocate(ctx) {
    const prior = crossing(ctx, 'arrive');
    if (!prior) throw Error('CONFLICT');
    if (prior.final) {
      if (ctx.placeId !== prior.placeId) throw Error('CONFLICT');
      return { receiptId: prior.receiptId };
    }
    checkLanding(ctx);
    const { personaId, placeId, transferId, tick: at } = ctx;
    if (at < prior.at || !run(`UPDATE world_actors SET place=?,revision=revision+(place<>?)
      WHERE id=? AND place=? AND revision=?`, placeId, placeId, personaId, prior.placeId, prior.actorRevision).changes) {
      throw Error('CONFLICT');
    }
    anchorArrival(db, personaId, at);
    run(`UPDATE world_crossings SET final=1,placeId=?,at=?,actorRevision=(SELECT revision FROM world_actors WHERE id=?)
      WHERE transferId=? AND direction='arrive'`, placeId, at, personaId, transferId);
    return { receiptId: prior.receiptId };
  }
  function build(command) {
    const at = tick();
    const material = validate(command, regions, catalog, pack);
    ensureDefaultPlaceRegions(db);
    const { requestId, version, kind, name, placeId, region, texture } = command;
    const payload = digest(command);
    const prior = get('SELECT payloadDigest,receiptId,objectId FROM town_builds WHERE requestId=?', requestId);
    site(placeId);
    if (prior) {
      if (prior.payloadDigest !== payload) throw Error('CONFLICT');
      if (places.has(kind)) site(prior.objectId);
      return { receiptId: prior.receiptId, id: prior.objectId };
    }
    let targetPlaceId = placeId;
    let targetParentId = null;
    if (material.parentId !== null) {
      const parent = get(`SELECT e.id,e.rule,e.owner,e.users,e.placeId,ec.capacity,ec.acceptTags
        FROM world_entities e LEFT JOIN entity_containers ec ON ec.entityId=e.id
        WHERE e.id=?`, material.parentId);
      if (!parent || parent.rule !== 1 || parent.placeId !== placeId || parent.owner !== null || parent.users !== '[]') {
        throw Error('NOT_AVAILABLE');
      }
      if (parent.capacity == null || (parent.capacity === 0 && parent.acceptTags === '[]') || parent.capacity <= 0) {
        invalid();
      }
      const used = get('SELECT count(*) n FROM world_entities WHERE parentId=?', parent.id).n;
      if (used >= parent.capacity) throw Error('CONTAINER_FULL');
      if (parent.acceptTags !== null) {
        let allowed;
        try { allowed = JSON.parse(parent.acceptTags); } catch { allowed = []; }
        if (!Array.isArray(allowed) || !allowed.length) invalid();
        const itemDefId = material.template
          ? resolveDefId({ template: material.template, name })
          : resolveDefId({ defId: material.defId, kind, name });
        const itemTags = new Set(defaultTagsFor(itemDefId));
        if (Array.isArray(material.tags)) {
          for (const t of material.tags) itemTags.add(t);
        }
        if (!allowed.some(t => itemTags.has(t))) invalid();
      }
      targetPlaceId = null;
      targetParentId = parent.id;
    }

    const id = randomUUID(), receiptId = randomUUID(), eventId = randomUUID();
    if (places.has(kind)) {
      const extraIds = material.connectIds ?? [];
      const targets = [placeId, ...new Set(extraIds.filter(x => x !== placeId))];
      if (!targets.every(t => get('SELECT 1 FROM town_public_places WHERE id=?', t))) throw Error('NOT_AVAILABLE');
      if (get('SELECT count(*) n FROM world_places').n >= worldLimit || targets.length > worldLimit ||
          targets.some(t => get('SELECT count(*) n FROM world_edges WHERE src=?', t).n >= worldLimit)) {
        throw Error('NOT_AVAILABLE');
      }
      const neighborRegionIds = targets.map(t => get('SELECT regionId FROM world_place_regions WHERE placeId=?', t)?.regionId ?? 'town');
      let resolvedRegionId;
      if (material.regionId !== null) {
        if (!canPlaceUseRegion(material.regionId, neighborRegionIds)) invalid();
        resolvedRegionId = material.regionId;
      } else if (pack) {
        resolvedRegionId = neighborRegionIds[0];
        if (!canPlaceUseRegion(resolvedRegionId, neighborRegionIds)) invalid();
      } else if (neighborRegionIds.includes('coastal') && (isCoastalRegionHint(region) || isCoastalRegionHint(name))) {
        resolvedRegionId = 'coastal';
      } else if (isHillsideRegionHint(region) || isHillsideRegionHint(name)) {
        resolvedRegionId = 'hillside';
      } else {
        resolvedRegionId = 'town';
      }
      if (material.sightId !== null && !canObserveSightInRegion(material.sightId, resolvedRegionId)) invalid();

      run('INSERT INTO world_places VALUES(?,?)', id, name);
      for (const t of targets) {
        run('INSERT INTO world_edges VALUES(?,?),(?,?)', t, id, id, t);
      }
      for (const t of targets) {
        if (t === placeId) continue;
        run(`INSERT INTO town_place_connections(requestId,payloadDigest,version,receiptId,eventId,fromPlaceId,toPlaceId,at)
          VALUES(?,?,?,?,?,?,?,?)`,
          digest(['build-connect', requestId, id, t]), payload, version, randomUUID(), randomUUID(), id, t, at);
      }
      run('INSERT INTO world_place_regions(placeId, regionId, source) VALUES(?,?,?)',
        id, resolvedRegionId, material.regionId !== null ? 'I11' : 'I11-default');
      if (material.sightId !== null) {
        ensureCatalogSight(db, material.sightId, id);
        run('INSERT OR IGNORE INTO world_place_sights(sightId, placeId) VALUES(?,?)', material.sightId, id);
      }
      directory.addPlace(id);
      const environment = get('SELECT temperature FROM mat_place_temperatures WHERE place=?', placeId);
      appendMaterial(db, at, { places: [{ id, ...environment }] });
      seedPlaceEnvironment(db, [{ id, kind, ...(Object.hasOwn(command, 'sheltered') && { sheltered: command.sheltered }) }]);
    } else if (material.template) {
      if (!targetParentId && floorCount(db, placeId) >= worldLimit) throw Error('NOT_AVAILABLE');
      if (material.template === 'panel' && material.sightId !== null) {
        const placeRegionId = get('SELECT regionId FROM world_place_regions WHERE placeId=?', placeId)?.regionId ?? 'town';
        if (!canObserveSightInRegion(material.sightId, placeRegionId)) invalid();
      }
      if (pack ? !['storage','vessel','panel'].includes(material.template) : facilityTemplates.has(material.template)) {
        buildFacility(db, { id, name, placeId, template: material.template, capacity: material.capacity, source: 'I11', limit: worldLimit, at });
      } else {
        buildObject(db, { id, name, placeId: targetPlaceId, parentId: targetParentId, shape: material.template, capacity: material.capacity,
          transparent: material.template === 'panel', fixed: material.template !== 'vessel', at, source: 'I11', limit: worldLimit });
      }
      if (material.template === 'panel' && material.sightId !== null) {
        ensureCatalogSight(db, material.sightId, placeId);
        run('INSERT OR IGNORE INTO world_sight_vias(sightId, placeId, objectId) VALUES(?,?,?)', material.sightId, placeId, id);
      }
      if (!targetParentId && isEnvironmentEnabled(db)) settleEntitySurface(db, id, at);
    } else {
      if (!targetParentId && floorCount(db, placeId) >= worldLimit) throw Error('NOT_AVAILABLE');
      const defId = resolveDefId({ defId: material.defId, kind, name });
      run("INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision) VALUES(?,?,?,1,0,NULL,'[]',?,NULL,?,'{}',1)",
        id, defId, name, targetPlaceId, targetParentId);
      appendMaterial(db, at, { items: [{ id, name, ...material, defId }] });
      if (!targetParentId && isEnvironmentEnabled(db)) settleEntitySurface(db, id, at);
    }
    run(`INSERT INTO town_builds(requestId,payloadDigest,version,receiptId,eventId,at,source,
      objectId,kind,name,placeId,region,texture,portions,template,capacity,ruleVersion,parentId,tags,sheltered)
      VALUES(?,?,?,?,?,?,'I11',?,?,?,?,?,?,?,?,?,1,?,?,?)`,
      requestId, payload, version, receiptId, eventId, at, id, kind, name, placeId,
      region ?? null, +(texture ?? false), material.portions ?? null, material.template, material.capacity ?? null,
      targetParentId, Object.hasOwn(command, 'tags') ? JSON.stringify(command.tags) : null,
      Object.hasOwn(command, 'sheltered') ? +command.sheltered : null);
    publishConstruction(db, worldInstanceId, eventId);
    return { receiptId, id };
  }

  function connectPlaces(command) {
    const at = tick();
    validateConnect(command);
    ensureDefaultPlaceRegions(db);
    const { requestId, version, fromPlaceId, toPlaceId } = command;
    const payload = digest(command);
    const prior = get('SELECT payloadDigest,receiptId,fromPlaceId,toPlaceId FROM town_place_connections WHERE requestId=?', requestId);
    if (prior) {
      if (prior.payloadDigest !== payload) throw Error('CONFLICT');
      site(prior.fromPlaceId);
      site(prior.toPlaceId);
      return { receiptId: prior.receiptId, fromPlaceId: prior.fromPlaceId, toPlaceId: prior.toPlaceId };
    }
    site(fromPlaceId);
    site(toPlaceId);
    if (pack) {
      const region = id => get('SELECT regionId FROM world_place_regions WHERE placeId=?',id)?.regionId;
      if (!canPlaceUseRegion(region(fromPlaceId), [region(toPlaceId)])) invalid();
    }
    const needForward = !get('SELECT 1 FROM world_edges WHERE src=? AND dst=?', fromPlaceId, toPlaceId);
    const needBackward = !get('SELECT 1 FROM world_edges WHERE src=? AND dst=?', toPlaceId, fromPlaceId);
    if (!needForward && !needBackward) throw Error('CONFLICT');
    if (needForward && get('SELECT count(*) n FROM world_edges WHERE src=?', fromPlaceId).n >= worldLimit) {
      throw Error('NOT_AVAILABLE');
    }
    if (needBackward && get('SELECT count(*) n FROM world_edges WHERE src=?', toPlaceId).n >= worldLimit) {
      throw Error('NOT_AVAILABLE');
    }
    run('INSERT OR IGNORE INTO world_edges VALUES(?,?),(?,?)', fromPlaceId, toPlaceId, toPlaceId, fromPlaceId);
    const receiptId = randomUUID(), eventId = randomUUID();
    run(`INSERT INTO town_place_connections(requestId,payloadDigest,version,receiptId,eventId,fromPlaceId,toPlaceId,at)
      VALUES(?,?,?,?,?,?,?,?)`,
      requestId, payload, version, receiptId, eventId, fromPlaceId, toPlaceId, at);
    publishConstruction(db, worldInstanceId, eventId);
    return { receiptId, fromPlaceId, toPlaceId };
  }

  function configurePlaceSight(command) {
    const at = tick();
    validatePlaceSight(command, regions);
    ensureDefaultPlaceRegions(db);
    const has = key => Object.hasOwn(command, key);
    const { requestId, version, placeId } = command;
    const payload = digest(command);
    const prior = get('SELECT payloadDigest,receiptId,placeId,regionId,objectId,sightId FROM town_place_sight_configs WHERE requestId=?', requestId);
    if (prior) {
      if (prior.payloadDigest !== payload) throw Error('CONFLICT');
      site(prior.placeId);
      return {
        receiptId: prior.receiptId,
        placeId: prior.placeId,
        regionId: prior.regionId,
        ...(prior.objectId !== null && { objectId: prior.objectId }),
        ...((prior.sightId !== null || has('sightId')) && { sightId: prior.sightId }),
      };
    }
    site(placeId);
    let obj = null;
    if (has('objectId')) {
      obj = get(`SELECT e.id,e.defId,e.rule,e.owner,e.users,e.placeId,e.parentId,e.holderId,
          ec.opened,ec.transparent,ec.capacity,ec.acceptTags
        FROM world_entities e LEFT JOIN entity_containers ec ON ec.entityId=e.id
        WHERE e.id=?`, command.objectId);
      if (!obj || obj.rule !== 1 || obj.owner !== null || obj.users !== '[]' || obj.holderId !== null || obj.parentId !== null || obj.placeId !== placeId) {
        throw Error('NOT_AVAILABLE');
      }
      if ((obj.defId !== 'object.panel' && !(obj.acceptTags === '[]' && obj.capacity === 0)) || obj.transparent !== 1) {
        invalid();
      }
    }
    if (has('sightId') && command.sightId === null) {
      if (obj) {
        run('DELETE FROM world_sight_vias WHERE placeId=? AND objectId=?', placeId, obj.id);
      } else {
        run('DELETE FROM world_place_sights WHERE placeId=?', placeId);
        run('UPDATE world_sights SET direct=0 WHERE placeId=? AND direct=1', placeId);
      }
    }
    const currentRegionId = get('SELECT regionId FROM world_place_regions WHERE placeId=?', placeId)?.regionId ?? 'town';
    let effectiveRegionId = currentRegionId;
    if (has('regionId')) {
      const neighborRegionIds = all(`SELECT coalesce(r.regionId, 'town') AS regionId
        FROM world_edges e JOIN town_public_places p ON p.id=e.dst
        LEFT JOIN world_place_regions r ON r.placeId=e.dst WHERE e.src=?`, placeId).map(r => r.regionId);
      if (!canPlaceUseRegion(command.regionId, neighborRegionIds)) invalid();
      for (const row of all('SELECT sightId FROM world_place_sights WHERE placeId=?', placeId)) {
        if (!canObserveSightInRegion(row.sightId, command.regionId)) invalid();
      }
      for (const row of all('SELECT id AS sightId FROM world_sights WHERE placeId=? AND direct=1', placeId)) {
        if (!canObserveSightInRegion(row.sightId, command.regionId)) invalid();
      }
      for (const row of all('SELECT sightId FROM world_sight_vias WHERE placeId=?', placeId)) {
        if (!canObserveSightInRegion(row.sightId, command.regionId)) invalid();
      }
      effectiveRegionId = command.regionId;
    }
    if (has('sightId') && command.sightId !== null) {
      if (!obj && isPlaceSheltered(db, placeId)) invalid();
      if (!canObserveSightInRegion(command.sightId, effectiveRegionId)) invalid();
      ensureCatalogSight(db, command.sightId, placeId);
      if (obj) {
        run('DELETE FROM world_sight_vias WHERE placeId=? AND objectId=? AND sightId<>?', placeId, obj.id, command.sightId);
        run('INSERT OR IGNORE INTO world_sight_vias(sightId, placeId, objectId) VALUES(?,?,?)', command.sightId, placeId, obj.id);
      } else {
        run('INSERT OR IGNORE INTO world_place_sights(sightId, placeId) VALUES(?,?)', command.sightId, placeId);
      }
    }
    if (has('regionId')) {
      run(`INSERT INTO world_place_regions(placeId, regionId, source) VALUES(?,?,?)
        ON CONFLICT(placeId) DO UPDATE SET regionId=excluded.regionId, source=excluded.source`,
        placeId, effectiveRegionId, 'I11');
    }
    const receiptId = randomUUID();
    run(`INSERT INTO town_place_sight_configs(requestId,payloadDigest,version,receiptId,placeId,regionId,objectId,sightId,at)
      VALUES(?,?,?,?,?,?,?,?,?)`,
      requestId, payload, version, receiptId, placeId, effectiveRegionId, obj ? obj.id : null,
      has('sightId') ? command.sightId : null, at);
    return {
      receiptId,
      placeId,
      regionId: effectiveRegionId,
      ...(obj && { objectId: obj.id }),
      ...(has('sightId') && { sightId: command.sightId }),
    };
  }

  function reviseBook(command) {
    const at = tick();
    validateBookRevision(command);
    const { requestId, version, entityId, mode, pages } = command;
    const payload = digest(command);
    const prior = get('SELECT payloadDigest,receiptId,entityId,toContentRevision,pageCount FROM town_book_revisions WHERE requestId=?', requestId);
    if (prior) {
      if (prior.payloadDigest !== payload) throw Error('CONFLICT');
      return { receiptId: prior.receiptId, id: prior.entityId, contentRevision: prior.toContentRevision, pageCount: prior.pageCount };
    }
    const row = get(`SELECT e.id,e.rule,e.owner,e.users,e.placeId,e.holderId,e.parentId,rd.rule AS readableRule
      FROM world_entities e JOIN entity_readables rd ON rd.entityId=e.id WHERE e.id=?`, entityId);
    if (!row || row.readableRule !== 1) throw Error('NOT_AVAILABLE');
    assertPublicEntityLocation(row);
    const revised = reviseReadableEntity(db, { entityId, mode, pages });
    const receiptId = randomUUID();
    run(`INSERT INTO town_book_revisions(requestId,payloadDigest,version,receiptId,entityId,mode,fromContentRevision,toContentRevision,pageCount,at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
      requestId, payload, version, receiptId, entityId, mode, revised.fromContentRevision, revised.toContentRevision, revised.pageCount, at);
    return { receiptId, id: entityId, contentRevision: revised.toContentRevision, pageCount: revised.pageCount };
  }

  function bookPages(entityId) {
    tick();
    if (!worldText(entityId)) invalid();
    const row = get(`SELECT e.id,e.name,e.rule,e.owner,e.users,e.placeId,e.holderId,e.parentId,
        rd.rule AS readableRule,rd.contentRevision
      FROM world_entities e JOIN entity_readables rd ON rd.entityId=e.id WHERE e.id=?`, entityId);
    if (!row || row.readableRule !== 1) throw Error('NOT_AVAILABLE');
    assertPublicEntityLocation(row);
    const pages = db.prepare('SELECT body FROM mat_pages WHERE itemId=? AND contentRevision=? ORDER BY page ASC')
      .all(entityId, row.contentRevision).map(r => r.body);
    return { entityId: row.id, name: row.name, contentRevision: row.contentRevision, pages };
  }

  // I11 only. Both additions and their construction facts share the outer
  // command transaction. Do not refill held items, revive deleted IDs, or feed
  // a character. A second explicit click can only replace a fresh shortfall.
  function restock({ requestId, version }) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (pack) throw Error('NOT_AVAILABLE'); // no implicit supplies in a custom world
    const placeId = 'kitchen';
    site(placeId);
    const hasContainers = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='entity_containers'");
    const hasFixtures = !!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='entity_fixtures'");
    const storageContainers = hasContainers
      ? all(`SELECT e.id, e.defId, ec.opened, ec.capacity, ec.acceptTags
          FROM world_entities e
          JOIN entity_containers ec ON ec.entityId=e.id
          ${hasFixtures ? 'LEFT JOIN entity_fixtures ef ON ef.entityId=e.id' : ''}
          WHERE e.placeId=? AND e.rule=1 AND e.owner IS NULL AND e.users='[]'
            AND e.holderId IS NULL AND e.parentId IS NULL
            AND ec.capacity>0 ${hasFixtures ? 'AND ef.entityId IS NULL' : ''}
          ORDER BY (e.id='cupboard') DESC, e.id ASC`, placeId)
          .filter(c => getDef(c.defId)?.container?.shape === 'storage' || getDef(c.defId)?.category === 'storage')
      : [];
    const openContainers = storageContainers.filter(c => c.opened === 1);
    const allContainerIds = storageContainers.map(c => c.id);
    const findTargetContainer = (kind, name) => {
      if (!openContainers.length) return null;
      const itemDefId = resolveDefId({ kind, name });
      const itemTags = new Set(defaultTagsFor(itemDefId));
      for (const c of openContainers) {
        const used = get('SELECT count(*) n FROM world_entities WHERE parentId=?', c.id).n;
        if (used >= c.capacity) continue;
        if (c.acceptTags !== null) {
          let allowed;
          try { allowed = JSON.parse(c.acceptTags); } catch { allowed = []; }
          if (!Array.isArray(allowed) || !allowed.length || !allowed.some(t => itemTags.has(t))) continue;
        }
        return c.id;
      }
      return null;
    };
    const restocked = {};
    for (const [kind, name, goal] of [['food', '补给饭团', 72], ['water', '补给饮用水', 96]]) {
      const parentPlaceholders = allContainerIds.length ? allContainerIds.map(() => '?').join(',') : null;
      const whereLoc = parentPlaceholders
        ? `((e.placeId=? AND e.holderId IS NULL AND e.parentId IS NULL) OR (e.holderId IS NULL AND e.parentId IN (${parentPlaceholders})))`
        : `(e.placeId=? AND e.holderId IS NULL AND e.parentId IS NULL)`;
      const { stock } = get(`SELECT coalesce(sum(c.portions),0) stock FROM entity_consumables c
        JOIN world_entities e ON e.id=c.entityId
        LEFT JOIN entity_origins o ON o.entityId=e.id
        WHERE c.kind=? AND c.rule=1 AND o.entityId IS NULL AND ${whereLoc}`, kind, placeId, ...allContainerIds);
      const portions = Math.max(0, goal - stock);
      if (portions) {
        const targetParentId = findTargetContainer(kind, name);
        build({
          requestId: digest([worldInstanceId, 'restock', requestId, kind]),
          version,
          placeId,
          kind,
          name,
          portions,
          ...(targetParentId && { parentId: targetParentId }),
        });
      }
      restocked[kind] = portions;
    }
    return restocked;
  }
  function bulletin(command) {
    const at = tick();
    validateBulletinCommand(command);
    const has = key => Object.hasOwn(command, key);
    const { mode } = command;
    const fac = get(`SELECT e.id, e.rule, e.placeId, e.revision, ef.template, ef.capacity
      FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id
      WHERE e.id=?`, pack ? pack.catalog.systemFixtures.find(f => f.role === 'bulletin')?.id ?? null : 'town-bulletin');
    if (!fac || fac.rule !== 1 || fac.template !== 'bulletin') throw Error('NOT_AVAILABLE');
    site(fac.placeId);
    if (mode === 'add') {
      const count = get('SELECT count(*) n FROM world_bulletin_notices WHERE entityId=?', fac.id).n;
      if (count >= fac.capacity) throw Error('CONTAINER_FULL');
      const noticeId = randomUUID();
      const title = has('title') ? command.title.trim() : '';
      const body = command.body.trim();
      run(`INSERT INTO world_bulletin_notices(noticeId, entityId, title, body, revision, createdAt, updatedAt)
        VALUES(?,?,?,?,1,?,?)`, noticeId, fac.id, title, body, at, at);
      run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', fac.id, fac.revision);
      return { mode: 'add', noticeId, entityId: fac.id, revision: 1 };
    }
    if (mode === 'edit') {
      const row = get('SELECT noticeId, title, revision FROM world_bulletin_notices WHERE noticeId=? AND entityId=?',
        command.noticeId, fac.id);
      if (!row) throw Error('NOT_AVAILABLE');
      const nextTitle = has('title') ? command.title.trim() : row.title;
      const nextBody = command.body.trim();
      const nextRev = row.revision + 1;
      run(`UPDATE world_bulletin_notices SET title=?, body=?, revision=?, updatedAt=?
        WHERE noticeId=? AND entityId=? AND revision=?`,
        nextTitle, nextBody, nextRev, at, row.noticeId, fac.id, row.revision);
      run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', fac.id, fac.revision);
      return { mode: 'edit', noticeId: row.noticeId, entityId: fac.id, revision: nextRev };
    }
    const row = get('SELECT noticeId FROM world_bulletin_notices WHERE noticeId=? AND entityId=?',
      command.noticeId, fac.id);
    if (!row) throw Error('NOT_AVAILABLE');
    run('DELETE FROM world_bulletin_notices WHERE noticeId=? AND entityId=?', row.noticeId, fac.id);
    run('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?', fac.id, fac.revision);
    return { mode: 'erase', noticeId: row.noticeId, entityId: fac.id };
  }

  function removeEntity(command) {
    const at = tick();
    validateRemoveEntity(command);
    const { requestId, version, entityId } = command;
    const payload = digest(command);
    const prior = get(`SELECT payloadDigest, receiptId, entityId, name, kind, placeId, parentId
      FROM town_entity_removals WHERE requestId=?`, requestId);
    if (prior) {
      if (prior.payloadDigest !== payload) throw Error('CONFLICT');
      site(prior.placeId);
      return {
        receiptId: prior.receiptId,
        entityId: prior.entityId,
        name: prior.name,
        kind: prior.kind,
        placeId: prior.placeId,
        ...(prior.parentId && { parentId: prior.parentId }),
      };
    }
    const receiptId = randomUUID(), eventId = randomUUID();
    const detached = detachPublicEntity(db, { entityId, receiptId, at });
    run('DELETE FROM world_sight_vias WHERE objectId=?', entityId);
    run('DELETE FROM town_place_sight_configs WHERE objectId=?', entityId);
    run(`INSERT INTO town_entity_removals(requestId, payloadDigest, version, receiptId, eventId, at, entityId, name, kind, placeId, parentId)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      requestId, payload, version, receiptId, eventId, at,
      detached.entityId, detached.name, detached.kind, detached.placeId, detached.parentId);
    publishConstruction(db, worldInstanceId, eventId);
    return {
      receiptId,
      entityId: detached.entityId,
      name: detached.name,
      kind: detached.kind,
      placeId: detached.placeId,
      ...(detached.parentId && { parentId: detached.parentId }),
    };
  }

  return { join, landings, depart, arrive, relocate, build, connectPlaces, configurePlaceSight, reviseBook, bookPages, restock, bulletin, removeEntity, displayName: directory.displayName, tick, member };
}
