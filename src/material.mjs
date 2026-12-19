import { createHmac, randomUUID as uid } from 'node:crypto';
import { digest } from './runtime.mjs';
import { applyTemperature, temperatureRange, temperatureRule, temperatureSignal, validTemperature, visibleDimensions } from './body-dimensions.mjs';

// Phase 5, P02–06/P08–10, I03/I05/I07/I02/I08. Internal world domain, one
// project/world per SQLite store. world owns call authorization, itemRef
// resolution, idempotency and the enclosing seed/apply write transactions.
// snapshot(c) => {lit, body, activity: {action,status,stage,progress,total,
//   activityRef?,text?} | null}. describe(c,id) => {uses,...} | {}.
// check(c,{name,args}) => boolean. apply(c,{callId,name,args},receiptId) =>
// {visible,eventIds,evidenceIds,beforeRevision,afterRevision,...} and publishes.
// read/eat/drink take {itemId}. rest/sleep take {duration} (1..86400 world
// seconds, excluding 30s sleep preparation). controlActivity takes
// {activityRef,operation} (pause/resume/cancel). One grant per turn including
// resume. One page per uninterrupted 60s, at most three pages per grant.
// advance() => count of activities advanced, at most 16 per call.
// Trusted synthetic environment only: light(placeId,lit,sourceId?),
// noise(placeId,sourceId?). Neither is a persona tool. No model or scheduler.

const RULE = 1, BATCH = 16, STAGES = 3, MAX_ATTEMPTS = 3, PAGE = 60, PREPARE = 30, LEASE_MS = 1000;
const actions = new Map([['book', 'read'], ['food', 'eat'], ['water', 'drink']]);
const bounded = (n, max) => Number.isSafeInteger(n) && n > 0 && n <= max;
const text = s => typeof s === 'string' && s.length <= 1024 && !!s.trim() && !s.includes('\0') && s.isWellFormed();
const clamp = n => Math.min(3600, Math.max(0, n));
const level = n => n < 1200 ? 'low' : n < 2400 ? 'moderate' : 'high';
const open = a => a?.status === 'active' || a?.status === 'paused';

// Synthetic rule v1: integer need units, closed-form baseline, no tick jobs.
// Only an earned interval can replace baseline fatigue with recovery.
function elapsed(b, at, effect) {
  if (b.rule !== RULE || at < b.at) throw Error('INVALID_BODY_BOUNDARY');
  const dt = clamp(at - b.at);
  const rate = effect === 'rest' ? -2 : effect === 'sleep' ? -4 : 1;
  return { ...b, at, hunger: clamp(b.hunger + dt - (effect === 'eat' ? 1500 : 0)),
    thirst: clamp(b.thirst + dt - (effect === 'drink' ? 1500 : 0)), fatigue: clamp(b.fatigue + dt * rate) };
}

// Same rule and initial state for seed and later I11 additions. This only
// inserts new rows in the caller's world transaction, never replaces a body.
export function validMaterialItem({ kind, portions, pages, contentRevision = 1 }) {
  if (!actions.has(kind)) return true;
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

export function appendMaterial(db, at, { places = [], actors = [], items = [] }) {
  if (!db.isTransaction) throw Error('material requires a transaction');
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
    run('INSERT INTO mat_bodies VALUES(?,?,1,?,1800,1800,1800)', personaId, RULE, at);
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
    const { id, kind, pages, portions, contentRevision = 1 } = item;
    if (!actions.has(kind)) continue; // Ordinary objects have no inferred use.
    if (!validMaterialItem(item)) throw TypeError('invalid material item');
    if (kind !== 'book') {
      run('INSERT INTO mat_items VALUES(?,?,?,?,?,NULL)', id, kind, RULE, portions, portions);
      continue;
    }
    run('INSERT INTO mat_items VALUES(?,?,?,?,0,?)', id, kind, RULE, pages.length, contentRevision);
    const insert = db.prepare('INSERT INTO mat_pages VALUES(?,?,?,?,?)');
    for (let i = 0; i < pages.length; i++) insert.run(id, contentRevision, i + 1, pages[i], digest(pages[i]));
  }
}

export function material({ db, tx, now, worldInstanceId, person, publish, clock, scopeOf, endReading }) {
  if (!worldInstanceId || ![tx, now, person, publish, clock].every(f => typeof f === 'function')) {
    throw TypeError('material dependencies');
  }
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
  const foreground = "status='active' OR (status='paused' AND action!='read')";
  write(() => {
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
    CREATE TABLE IF NOT EXISTS mat_items(itemId TEXT PRIMARY KEY, kind TEXT NOT NULL,
      rule INTEGER NOT NULL, total INTEGER NOT NULL, portions INTEGER NOT NULL CHECK(portions BETWEEN 0 AND total),
      contentRevision INTEGER,
      liveItemId TEXT AS (CASE WHEN kind='book' OR portions>0 THEN itemId END) REFERENCES world_items(id)) STRICT;
    CREATE INDEX IF NOT EXISTS mat_live ON mat_items(liveItemId);
    CREATE TABLE IF NOT EXISTS mat_pages(itemId TEXT REFERENCES mat_items, contentRevision INTEGER,
      page INTEGER, body TEXT NOT NULL, checksum TEXT NOT NULL, PRIMARY KEY(itemId,contentRevision,page)) STRICT;
    CREATE TABLE IF NOT EXISTS mat_cursors(personaId TEXT REFERENCES world_actors, itemId TEXT REFERENCES mat_items,
      contentRevision INTEGER NOT NULL, progress INTEGER NOT NULL, PRIMARY KEY(personaId,itemId)) STRICT;
    CREATE TABLE IF NOT EXISTS mat_activities(activityId TEXT PRIMARY KEY, personaId TEXT NOT NULL REFERENCES world_actors,
      action TEXT NOT NULL, itemId TEXT REFERENCES mat_items, contentRevision INTEGER, rule INTEGER NOT NULL,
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

    // Only the foreground activity occupies the body. Keep one resumable
    // reading per person. Replace exactly the legacy index, never any data.
    const legacy = "CREATE UNIQUE INDEX mat_open ON mat_activities(personaId) WHERE status IN ('active','paused')";
    const currentIndex = `CREATE UNIQUE INDEX mat_open ON mat_activities(personaId) WHERE ${foreground}`;
    const old = get("SELECT sql FROM sqlite_schema WHERE type='index' AND name='mat_open'")?.sql;
    if (old === currentIndex) return;
    if (old && old !== legacy) throw Error('UNKNOWN_ACTIVITY_INDEX');
    if (old) db.exec('DROP INDEX mat_open');
    db.exec(currentIndex);
  });

  function seed(data) {
    writing();
    appendMaterial(db, time(), data);
  }

  const actor = id => get(`SELECT a.*,l.lit,l.revision lightRevision FROM world_actors a
    JOIN mat_lights l ON a.place=l.place WHERE a.id=?`, id);
  const body = id => get('SELECT * FROM mat_bodies WHERE personaId=?', id);
  const registry = id => get(`SELECT * FROM mat_body_dimension_registry WHERE personaId=? AND kind='temperature'`, id);
  const dimension = id => get(`SELECT * FROM mat_body_dimensions WHERE personaId=? AND kind='temperature'`, id);
  const placeTemperature = place => get('SELECT rule,temperature,definedAt FROM mat_place_temperatures WHERE place=?', place);
  // Use the indexed high-water mark, never count the entire movement history.
  // A lost or changed interior interval independently invalidates the registry.
  const lastInterval = id => get('SELECT ordinal FROM mat_body_place_history WHERE personaId=? ORDER BY ordinal DESC LIMIT 1', id)?.ordinal ?? 0;

  // A dimension row is synchronized either with the exact actor revision, or
  // with the one move whose pre-boundary was recorded by beforeMove(). A
  // durable registry prevents a lost row from being mistaken for a legacy
  // persona, while expectedHistory prevents continuation across a lost interval.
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
    return { observedAt: b.at, hunger: level(b.hunger), thirst: level(b.thirst), fatigue: level(b.fatigue),
      ...temperatureView(personaId, b.at) };
  }

  function stopTemperature(personaId, revision) {
    run(`UPDATE mat_body_dimension_registry SET status='needs_attention' WHERE personaId=?`, personaId);
    if (revision !== undefined) run(`UPDATE mat_body_dimensions SET status='needs_attention',revision=revision+1
      WHERE personaId=? AND revision=?`, personaId, revision);
  }

  // Called by the world command in the same transaction immediately before
  // its location update. It closes only a certified interval; the following
  // actor revision is the proof that the new interval began at this boundary.
  function beforeMove(personaId, at) {
    writing();
    if (!text(personaId) || !Number.isSafeInteger(at) || at < 0 || at !== time() || !body(personaId)) {
      throw Error('NOT_AVAILABLE');
    }
    const p = get('SELECT id,place,revision FROM world_actors WHERE id=?', personaId);
    if (!p) throw Error('NOT_AVAILABLE');
    let r = registry(personaId), d = dimension(personaId);
    if (!d) {
      // A prior enrollment is durable evidence that this is loss, not an old
      // persona. Never recreate the authoritative value from its location.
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
        VALUES(?,'temperature',?,1,?,?,?,?,1,?)`, personaId, temperatureRule, at, temperatureRange.initial,
      p.place, p.revision, status);
      return true;
    }
    const state = temperatureState(personaId, at);
    if (!state) {
      stopTemperature(personaId, d.revision);
      return false;
    }
    const { environment } = state;
    // Inactive legacy movement is not temperature history. Enrollment starts
    // only at a certified transition into a defined pilot place.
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
    if (run(`UPDATE mat_body_dimensions SET revision=revision+1,at=?,value=?,place=?,actorRevision=?,pending=1,status=?
      WHERE personaId=? AND revision=? AND rule=?`, at, value, p.place, p.revision, status, personaId, d.revision,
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
    const p=actor(personaId);
    return {lit:!!p?.lit,revision:p?.lightRevision};
  }
  const grant = a => get('SELECT * FROM mat_grants WHERE activityId=? AND generation=?', a.activityId, a.generation);
  function valid(c) {
    const p = person(c.personaId);
    return !!p?.enabled && p.personaId === c.personaId && p.permissionVersion === c.permissionVersion &&
      p.runtimeGeneration === c.runtimeGeneration && Number.isSafeInteger(p.permissionVersion) && Number.isSafeInteger(p.runtimeGeneration);
  }
  const authorized = c => c.worldInstanceId === worldInstanceId && valid(c);
  function available(itemId) {
    return !!get(`SELECT 1 FROM world_items w LEFT JOIN mat_items m ON m.itemId=w.id
      WHERE w.id=? AND (m.itemId IS NULL OR m.kind='book' OR m.portions>0)`, itemId);
  }
  function local(p, itemId) {
    if (!p || !text(itemId)) return;
    return get(`SELECT m.*,w.name,w.revision,w.place,w.holder,coalesce(c.progress,0) progress FROM world_items w
      JOIN mat_items m ON m.itemId=w.id LEFT JOIN mat_cursors c ON c.itemId=w.id AND c.personaId=?
      WHERE w.id=? AND (w.holder=? OR w.place=?) AND m.rule=? AND (m.kind='book' OR m.portions>0)
      AND (c.contentRevision IS NULL OR c.contentRevision=m.contentRevision)`, p.id, itemId, p.id, p.place, RULE);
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
  function view(a) {
    return { action: a.action, status: a.status, stage: a.stage, progress: a.progress, total: a.total,
      ...(a.reasonCode && { reasonCode: a.reasonCode }) };
  }
  function snapshot(c) {
    if (!authorized(c)) return {};
    const p = actor(c.personaId), b = body(c.personaId), at = time();
    if (!p || b?.rule !== RULE || at < b.at) return {};
    const latestRow = latest(p.id);
    const a = latestRow && valid(latestRow) ? latestRow : null;
    // Don't extrapolate a recovery across an uncommitted interval.
    const asOf = a?.status === 'active' && a.action !== 'read' ? Math.min(at, a.since) : at;
    const result = { lit: !!p.lit, body: bodySignals(c.personaId, elapsed(b, asOf)), activity: null };
    if (a) {
      result.activity = view(a);
      if (open(a)) result.activity.activityRef = reference(c, a);
      if (a.action === 'read' && a.progress > grant(a)?.startProgress && p.lit && a.rule === RULE) {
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
  // A late pause/cancel may not consume an already finished interval while
  // reporting rejection. Leave completion to its independent due command.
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
    if (!p || b?.rule !== RULE || at < b.at) return false;
    const last = latest(p.id);
    const a = last && valid(last) ? last : null;
    const keys = (...fields) => Reflect.ownKeys(args).length === fields.length && fields.every(k => Object.hasOwn(args, k));
    const room = seconds => Number.isSafeInteger(at + seconds);
    const newGrant = () => !get('SELECT 1 FROM mat_grants WHERE turnId=?', c.turnId);
    if (name === 'controlActivity') {
      if (!keys('activityRef','operation') || !open(a) || a.rule !== RULE || at < a.since || pendingEnd(a, at) ||
          args.activityRef !== reference(c, a)) return false;
      if (args.operation === 'cancel') return true;
      if (args.operation === 'pause') return a.status === 'active';
      if (args.operation !== 'resume' || a.status !== 'paused' || !newGrant()) return false;
      if (a.action !== 'read') return room(a.total - a.progress + (a.action === 'sleep' ? PREPARE : 0));
      const item = local(p, a.itemId);
      return canRead(p, item) && item.contentRevision === a.contentRevision && item.progress === a.progress &&
        item.total === a.total && room(PAGE * STAGES);
    }
    if (a?.status === 'active') return false;
    if (name === 'eat' || name === 'drink') {
      return keys('itemId') && actions.get(local(p, args.itemId)?.kind) === name;
    }
    if (!newGrant() || (open(a) && (a.action !== 'read' || name === 'read'))) return false;
    if (name === 'read') return keys('itemId') && room(PAGE * STAGES) && canRead(p, local(p, args.itemId));
    return (name === 'rest' || name === 'sleep') && keys('duration') && bounded(args.duration, 86400) &&
      room(args.duration + (name === 'sleep' ? PREPARE : 0));
  }

  // Facts retain exact evidence here, not in the private I08 projection. One
  // item revision stream covers transfers *and* consumption, without gaps.
  function emit(c, receiptId, type, at, visible, meta, effect) {
    const { personaId, turnId, rootEventId } = c;
    const source = scopeOf ? scopeOf(turnId) : c;
    if (!source) throw Error('MISSING_SCOPE');
    const { activityId, beforeRevision, afterRevision } = meta;
    const eventId = uid(), evidenceId = effect ? uid() : null;
    const event = { schemaVersion: 1, eventId, receiptId, worldInstanceId, personaId, turnId, rootEventId,
      sessionId: source.sessionId, bindingVersion: source.bindingVersion,
      type, occurredAt: at, visible, streamId: activityId ?? digest([worldInstanceId, 'item.transferred', effect.itemId]),
      seq: activityId ? afterRevision : beforeRevision };
    if (!run('INSERT INTO mat_effects VALUES(?,?,?,?,?,?)', eventId, receiptId, evidenceId, activityId ?? null,
      afterRevision, JSON.stringify({ ...event, ...meta, rule: RULE, evidenceId, effect,
        sourceReceipt: c.sourceReceipt, environmentEventId: c.environmentEventId })).changes) throw Error('MISSING_EFFECT');
    const result = publish(event);
    if (type==='activity.ended' && visible.action==='read' && visible.status==='completed' && effect && endReading) {
      endReading(get('SELECT * FROM mat_activities WHERE activityId=?',activityId),{...event,evidenceId,effect});
    }
    if (typeof result?.then === 'function') Promise.resolve(result).catch(() => {});
    if (result === false || typeof result?.then === 'function') throw Error('PUBLICATION_FAILED');
    return { visible, ...meta, eventIds: [eventId], evidenceIds: evidenceId ? [evidenceId] : [] };
  }
  function changeBody(id, start, end, action) {
    const b = body(id), next = elapsed(elapsed(b, start), end, action);
    if (run(`UPDATE mat_bodies SET at=?,hunger=?,thirst=?,fatigue=?,revision=revision+1
      WHERE personaId=? AND revision=? AND rule=?`, end, next.hunger, next.thirst, next.fatigue, id, b.revision, RULE).changes !== 1) {
      throw Error('BODY_FENCE');
    }
    return { beforeBodyRevision: b.revision, afterBodyRevision: b.revision + 1, from: start, until: end };
  }
  function canDrinkAt(c, at) {
    if (!c || typeof c !== 'object' || (c.subjectKind !== undefined && c.subjectKind !== 'persona') ||
        (c.subjectId !== undefined && c.subjectId !== c.personaId) || !authorized(c)) return false;
    const p = actor(c.personaId), b = body(c.personaId);
    if (!p || b?.rule !== RULE || !Number.isSafeInteger(at) || at < b.at) return false;
    const last = latest(c.personaId);
    const a = last && valid(last) ? last : null;
    return a?.status !== 'active';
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

  function consume(c, call, receiptId, at) {
    const item = local(actor(c.personaId), call.args.itemId);
    const { itemId, revision, portions } = item;
    if (!Number.isSafeInteger(revision + 1) ||
        !run('UPDATE world_items SET revision=revision+1 WHERE id=? AND revision=?', itemId, revision).changes ||
        !run('UPDATE mat_items SET portions=portions-1 WHERE itemId=? AND portions=? AND portions>0', itemId, portions).changes) {
      throw Error('RESOURCE_FENCE');
    }
    // Only live objects occupy a floor/inventory slot (the world applies
    // LIMIT before filtering). Preserve the spent batch and its last physical
    // location in the ledger. A stale object row still fails available().
    if (portions === 1 && !run(`DELETE FROM world_items WHERE id=? AND revision=? AND
        EXISTS(SELECT 1 FROM mat_items WHERE itemId=? AND portions=0 AND liveItemId IS NULL)`,
      itemId, revision + 1, itemId).changes) throw Error('DEPLETION_FENCE');
    const effect = changeBody(c.personaId, at, at, call.name);
    const visible = { status: 'committed', action: call.name, item: item.name, portions: portions - 1, body: bodySignals(c.personaId, body(c.personaId)) };
    return emit(c, receiptId, 'item.consumed', at, visible,
      { beforeRevision: revision, afterRevision: revision + 1 }, { ...effect, itemId, amount: 1, unit: 'portion',
        place: item.place, holder: item.holder });
  }

  // Mutation of the local row object is private to one synchronous write.
  // Every transition invalidates prior refs/leases, including an ABA resume.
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
          IN ('NOISE','TOO_DARK','NOT_AVAILABLE') LIMIT 1`,a.activityId);
        if (forced) visible.choice.constraints.push('interrupted');
      }
    }
    if (effect?.afterBodyRevision) visible.body = bodySignals(a.personaId, body(a.personaId));
    return emit(c, receiptId, type, at, visible, { beforeRevision, afterRevision: a.revision,
      activityId: a.activityId, generation: a.generation, stage: a.stage }, effect);
  }
  function begin(c, call, receiptId, at) {
    const p = actor(c.personaId), resume = call.name === 'controlActivity';
    let a = resume && latest(c.personaId);
    const action = resume ? a.action : call.name;
    const item = action === 'read' ? local(p, resume ? a.itemId : call.args.itemId) : null;
    if (!resume) {
      // A revoked paused grant has no due row. Retire it on the next
      // authorized start rather than permanently occupying the body.
      const old = latest(p.id);
      if (open(old) && !valid(old)) attention(old);
      const book = reading(p.id);
      if (book && !valid(book)) attention(book);
      const id = uid();
      run(`INSERT INTO mat_activities(activityId,personaId,action,itemId,contentRevision,rule,permissionVersion,
        runtimeGeneration,status,stage,revision,generation,progress,total,place,actorRevision,lightRevision,since)
        VALUES(?,?,?,?,?,?,?,?,'active','accepted',0,0,?,?,?,?,?,?)`, id, p.id, action, item?.itemId ?? null,
      item?.contentRevision ?? null, RULE, c.permissionVersion, c.runtimeGeneration, item?.progress ?? 0,
      item?.total ?? call.args.duration, p.place, p.revision, p.lightRevision, at);
      a = latest(p.id);
      if (call.choice && !run('INSERT INTO mat_choices VALUES(?,?,?)',id,receiptId,JSON.stringify(call.choice)).changes) throw Error('CHOICE_FENCE');
    }
    Object.assign(a, { generation: a.generation + 1, status: 'active', reasonCode: null, place: p.place,
      actorRevision: p.revision, lightRevision: p.lightRevision, itemRevision: item?.revision ?? null, since: at,
      stage: action === 'sleep' ? 'preparing' : action === 'rest' ? 'resting' : 'reading',
      due: at + (action === 'sleep' ? PREPARE : action === 'read' ? PAGE : a.total - a.progress) });
    run('INSERT INTO mat_grants VALUES(?,?,?,?,?,?)', a.activityId, a.generation, receiptId, c.turnId, c.rootEventId, a.progress);
    return save(a, c, receiptId, resume ? 'activity.progressed' : 'activity.started', at);
  }
  function stop(a, c, receiptId, at, reason, cancel = false) {
    let effect;
    if ((a.stage === 'asleep' || a.stage === 'resting') && a.status === 'active' && at > a.since && reason !== 'NOT_AVAILABLE') {
      effect = recover(a, at);
    }
    a.status = cancel ? 'cancelled' : 'paused';
    a.stage = a.action === 'sleep' ? 'awake' : a.status;
    a.reasonCode = reason;
    a.since = at;
    return save(a, c, receiptId, cancel ? 'activity.ended' : 'activity.paused', at, effect);
  }
  function recover(a, end) {
    const amount = end - a.since;
    if (amount <= 0 || amount > a.total - a.progress) throw Error('INVALID_INTERVAL');
    a.progress += amount;
    return { ...changeBody(a.personaId, a.since, end, a.action), amount, unit: 'second' };
  }
  function intact(a) {
    const p = actor(a.personaId);
    if (!p || p.place !== a.place || p.revision !== a.actorRevision) return false;
    if (a.action !== 'read') return true;
    const item = local(p, a.itemId);
    return !!p.lit && p.lightRevision === a.lightRevision && item?.revision === a.itemRevision &&
      item.contentRevision === a.contentRevision && item.progress === a.progress && item.total === a.total;
  }
  function attention(a) {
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
    }
    const source = { ...g, personaId: a.personaId, environmentEventId: cut?.environmentEventId };
    return save(a, source, uid(), a.status === 'completed' ? 'activity.ended'
      : a.status === 'paused' ? 'activity.paused' : 'activity.progressed', end, effect, extra);
  }

  // Reconcile only committed grants. Never extrapolate past a broken actor,
  // item or light revision. Full pages ending exactly at a cut are earned.
  function settle(a, at, interruption) {
    const g = grant(a);
    if (!g || !valid(a) || a.rule !== RULE || body(a.personaId)?.rule !== RULE || at < a.since ||
        (interruption && a.attempts >= MAX_ATTEMPTS)) return attention(a);
    const source = { ...g, personaId: a.personaId, environmentEventId: interruption?.environmentEventId };
    if (a.status === 'active') {
      if (!intact(a)) {
        return stop(a, interruption?.c ?? source, interruption?.receiptId ?? uid(), at, 'NOT_AVAILABLE', interruption?.cancel);
      }
      for (let i = 0; i < STAGES && a.status === 'active' && a.due <= at; i++) {
        step(a, g, a.due === at ? interruption : null);
      }
    }
    if (interruption && open(a)) {
      if (a.status === 'paused' && !interruption.c) return;
      return stop(a, interruption.c ?? source, interruption.receiptId ?? uid(), at, interruption.reason, interruption.cancel);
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
    if (control && operation !== 'resume') {
      result = settle(latest(c.personaId), at, { c, receiptId, reason: 'REQUESTED', cancel: operation === 'cancel' });
      if (!result) return { visible: { status: 'rejected', reasonCode: 'NOT_AVAILABLE' }, eventIds: [], evidenceIds: [] };
    } else result = begin(c, call, receiptId, at);
    const a = get('SELECT * FROM mat_activities WHERE activityId=?',result.activityId);
    const activity = { ...result.visible };
    if (open(a)) activity.activityRef = reference(c, a);
    result.visible = { status: control ? 'committed' : 'accepted', action: call.name, activity,
      ...(control && { operation }), ...(activity.activityRef && { activityRef: activity.activityRef }) };
    return result;
  }

  // Reserve in a separate durable transaction. A crash/publication failure
  // consumes an attempt; the due index and activity revision are the cursor.
  function advance(at = time(), environmentPending = () => false) {
    // Pin the time certified by this advance. Another writer may move the
    // clock between discovery, lease reservation and the final transaction.
    const ready = () => time() === at && !environmentPending();
    const due = db.prepare(`SELECT activityId,revision,generation FROM mat_activities WHERE status='active' AND due<=?
      ORDER BY due,activityId LIMIT ?`).all(at, BATCH);
    let count = 0;
    for (const key of due) {
      const current = () => get(`SELECT * FROM mat_activities WHERE activityId=? AND status='active'
        AND revision=? AND generation=? AND due<=?`, key.activityId, key.revision, key.generation, at);
      const token = write(() => {
        if (!ready()) return;
        const a = current(), host = now();
        if (!a || a.untilMs > host) return;
        if (a.attempts >= MAX_ATTEMPTS || !valid(a)) return attention(a);
        const lease = uid();
        run('UPDATE mat_activities SET lease=?,untilMs=?,attempts=attempts+1 WHERE activityId=?', lease, host + LEASE_MS, a.activityId);
        return lease;
      });
      if (!token) continue;
      count += write(() => {
        const a = current();
        if (!a || a.lease !== token || now() >= a.untilMs) return 0;
        if (!ready()) {
          // Yield only our unused lease. No progress or evidence was written.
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

  // Trusted fixture changes are audited locally, not invented persona calls.
  // Bound the affected set *before* changing anything, then cut affected
  // intervals and change the fixture in the same transaction. No auto-resume.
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
        const rows = db.prepare(`SELECT * FROM mat_activities WHERE place=? AND action=? AND status='active'
          ORDER BY rowid LIMIT ?`).all(place, noise ? 'sleep' : 'read', BATCH + 1);
        if (rows.length > BATCH) throw Error('ENVIRONMENT_LIMIT');
        for (const a of rows) settle(a, Math.max(a.since, at), { reason: noise ? 'NOISE' : 'TOO_DARK', environmentEventId });
      }
      if (!noise && changed) run('UPDATE mat_lights SET lit=?,revision=revision+1 WHERE place=?', +lit, place);
      run('INSERT INTO mat_environment VALUES(?,?,?,?,?,?)', sourceId ?? uid(), environmentEventId, place, change, at,
        !noise && changed ? l.revision + 1 : l.revision);
      if (now() >= deadline) throw Error('EXPIRED_STAGE_LEASE');
      return changed || !!switchChanged;
    });
  }
  // The switch and the effective illumination can differ during an outage.
  // The kernel serializes non-overlapping outages for each place.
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
      // Pre-upgrade outages have only the material log. Restore only a proven
      // on -> off transition with no later switch operation.
      const cut = get(`SELECT rowid,revision FROM mat_environment WHERE place=? AND sourceId=? AND change='off'`, place, sourceId);
      if (!cut) throw Error('NEEDS_ATTENTION');
      const previous = get('SELECT revision FROM mat_environment WHERE place=? AND rowid<? ORDER BY rowid DESC LIMIT 1', place, cut.rowid);
      const later = get("SELECT 1 FROM mat_environment WHERE place=? AND rowid>? AND change!='noise' LIMIT 1", place, cut.rowid);
      if (later) return;
      restore = cut.revision === (previous?.revision ?? 1) + 1;
    }
    environment(place, restore ? 'on' : 'off', `env:expire:${effectId}`, at);
  }
  function light(place, lit, sourceId, atTick) {
    if (typeof lit !== 'boolean') throw TypeError('invalid light');
    return environment(place, lit ? 'on' : 'off', sourceId, atTick);
  }
  const backlogged = () => !!get("SELECT 1 FROM mat_activities WHERE status='active' AND due<=? LIMIT 1",time());
  const contentVersion = id => get('SELECT contentRevision FROM mat_items WHERE itemId=?',id)?.contentRevision ?? null;
  function sleeping(c) {
    const a=latest(c.personaId);
    return a?.status==='active' && a.action==='sleep';
  }
  return { backlogged, contentVersion, vision, sleeping, seed, snapshot, describe, available, check, apply, advance, light, blackout,
    beforeMove, canDrink, drinkPortion,
    noise: (place, sourceId, atTick) => environment(place, 'noise', sourceId, atTick) };
}
