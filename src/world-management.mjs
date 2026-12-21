import { publishConstruction } from './delivery.mjs';
import { socialDirectory } from './social-directory.mjs';
import { randomUUID } from 'node:crypto';
import { digest, id as validId } from './runtime.mjs';
import { floorCount, buildFacility, buildObject, reviseReadableEntity } from './object-rules.mjs';
import { resolveDefId, isValidFixtureTemplate, defaultTagsFor, expandCulinaryTags } from './item-catalog.mjs';
import { worldLimit, worldText } from './world.mjs';
import { appendMaterial, validMaterialItem } from './material.mjs';
import { isEnvironmentEnabled, seedPlaceEnvironment, settleEntitySurface } from './environment-rules.mjs';

// P03/P05/P09 · I11. One store per world. The caller owns the authenticated
// manager, global config revision and transaction. No persona call or I10
// proposal is created. The construction receipt is also the map event source.
const actorLimit = 16;
const places = new Set(['place', 'house', 'facility']);
const items = new Set(['book', 'food', 'water', 'ingredient', 'item']);
const facilityTemplates = new Set(['seat', 'planter', 'bed', 'lamp', 'desk', 'cookware', 'shelf', 'noteboard']);
const isTemplate = t => isValidFixtureTemplate(t);
const fields = new Set(['requestId', 'version', 'kind', 'name', 'placeId', 'pages', 'portions', 'region', 'texture', 'template', 'capacity', 'sheltered', 'parentId', 'tags']);
const required = ['requestId', 'version', 'kind', 'name', 'placeId'];
const bookFields = new Set(['requestId', 'version', 'entityId', 'mode', 'pages']);
const bookRequired = ['requestId', 'version', 'entityId', 'mode', 'pages'];
const invalid = () => { throw Error('INVALID_ARGUMENT'); };
const pageText = v => typeof v === 'string' && v.length <= 1000 && v.trim().length > 0 && !v.includes('\0') && v.isWellFormed();

function validate(command) {
  if (!command || typeof command !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(command))) invalid();
  for (const key of Reflect.ownKeys(command)) {
    const d = Object.getOwnPropertyDescriptor(command, key);
    if (!fields.has(key) || !d.enumerable || !Object.hasOwn(d, 'value')) invalid();
  }
  const has = key => Object.hasOwn(command, key);
  const { requestId, version, kind, name, placeId, pages, region, texture, template, capacity, sheltered, parentId, tags } = command;
  const supply = kind === 'food' || kind === 'water' || kind === 'ingredient';
  const culinary = kind === 'food' || kind === 'ingredient';
  const portable = !places.has(kind) && (!has('template') || template === 'vessel');
  if (!required.every(has) || ![requestId, name, placeId].every(worldText) ||
      !Number.isSafeInteger(version) || version < 0 || !(places.has(kind) || items.has(kind)) ||
      (has('texture') && typeof texture !== 'boolean') ||
      (has('sheltered') && (!places.has(kind) || typeof sheltered !== 'boolean')) ||
      (has('region') && (!places.has(kind) || !worldText(region) || [...region].length > 20)) ||
      has('pages') !== (kind === 'book') || (has('portions') && !supply) ||
      (has('template') && (kind !== 'item' || !isTemplate(template))) ||
      (has('capacity') && (!has('template') || template === 'panel' || !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 16)) ||
      (has('parentId') && (!portable || !worldText(parentId))) ||
      (has('tags') && !culinary)) {
    invalid();
  }
  const portions = has('portions') ? command.portions : supply ? 1 : undefined;
  if (!validMaterialItem({ kind, pages, portions })) invalid();
  if (kind === 'book' && (Object.getPrototypeOf(pages) !== Array.prototype ||
      Reflect.ownKeys(pages).length !== pages.length + 1)) invalid();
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
    parentId: has('parentId') ? parentId : null,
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
      !Array.isArray(pages) || Object.getPrototypeOf(pages) !== Array.prototype ||
      Reflect.ownKeys(pages).length !== pages.length + 1 ||
      pages.length < 1 || pages.length > 50 || !pages.every(pageText)) {
    invalid();
  }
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
    CREATE VIEW IF NOT EXISTS town_public_places AS
      SELECT p.id,p.name,l.lit FROM world_places p JOIN world_place_meta m ON m.placeId=p.id
      JOIN mat_lights l ON l.place=p.id WHERE m.isPrivate=0 AND m.isolatedZone IS NULL;
  `);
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
    if (!validId(personaId) || !get('SELECT 1 FROM people WHERE personaId=? AND enabled=1', personaId)) {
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
        JOIN people u ON u.personaId=a.id AND u.enabled=1 WHERE a.id=?`, row.holderId)) {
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
          : resolveDefId({ kind, name });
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
      if (get('SELECT count(*) n FROM world_places').n >= worldLimit ||
          get('SELECT count(*) n FROM world_edges WHERE src=?', placeId).n >= worldLimit) throw Error('NOT_AVAILABLE');
      run('INSERT INTO world_places VALUES(?,?)', id, name);
      run('INSERT INTO world_edges VALUES(?,?),(?,?)', placeId, id, id, placeId);
      directory.addPlace(id);
      const environment = get('SELECT temperature FROM mat_place_temperatures WHERE place=?', placeId);
      appendMaterial(db, at, { places: [{ id, ...environment }] });
      seedPlaceEnvironment(db, [{ id, kind, ...(Object.hasOwn(command, 'sheltered') && { sheltered: command.sheltered }) }]);
    } else if (material.template) {
      if (!targetParentId && floorCount(db, placeId) >= worldLimit) throw Error('NOT_AVAILABLE');
      if (facilityTemplates.has(material.template)) {
        buildFacility(db, { id, name, placeId, template: material.template, capacity: material.capacity, source: 'I11', limit: worldLimit, at });
      } else {
        buildObject(db, { id, name, placeId: targetPlaceId, parentId: targetParentId, shape: material.template, capacity: material.capacity,
          transparent: material.template === 'panel', fixed: material.template !== 'vessel', at, source: 'I11', limit: worldLimit });
      }
      if (!targetParentId && isEnvironmentEnabled(db)) settleEntitySurface(db, id, at);
    } else {
      if (!targetParentId && floorCount(db, placeId) >= worldLimit) throw Error('NOT_AVAILABLE');
      const defId = resolveDefId({ kind, name });
      run("INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision) VALUES(?,?,?,1,0,NULL,'[]',?,NULL,?,'{}',1)",
        id, defId, name, targetPlaceId, targetParentId);
      appendMaterial(db, at, { items: [{ id, defId, ...material }] });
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
    const placeId = 'kitchen';
    site(placeId);
    const restocked = {};
    for (const [kind, name, goal] of [['food', '补给饭团', 72], ['water', '补给饮用水', 96]]) {
      const { stock } = get(`SELECT coalesce(sum(c.portions),0) stock FROM entity_consumables c
        JOIN world_entities e ON e.id=c.entityId
        LEFT JOIN entity_origins o ON o.entityId=e.id
        WHERE c.kind=? AND c.rule=1 AND o.entityId IS NULL AND e.placeId=? AND e.holderId IS NULL AND e.parentId IS NULL`, kind, placeId);
      const portions = Math.max(0, goal - stock);
      if (portions) build({ requestId: digest([worldInstanceId, 'restock', requestId, kind]), version, placeId, kind, name, portions });
      restocked[kind] = portions;
    }
    return restocked;
  }
  return { join, build, reviseBook, bookPages, restock, displayName: directory.displayName, tick, member };
}
