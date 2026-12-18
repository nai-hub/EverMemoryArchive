import { digest, id } from './runtime.mjs';

// P03/P08, I08 -> I03/I06. Only the trusted memory consumer may ingest.
// eventId links to the producer's receipt/effect; commitRef to the frozen
// recipient. Neither a tool argument nor prose supplies an evidence record.
const policy = Object.freeze({ version: 1, window: 64, context: 3, recall: 5, examples: 2 });
const time = n => Number.isSafeInteger(n) && n >= 0;
const text = (s, max = 256) => typeof s === 'string' && s.length <= max && s.trim() &&
  s.isWellFormed() && !s.includes('\0');
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const normalize = s => s.normalize('NFKC').toLowerCase();
function requireEvidence(valid) {
  if (!valid) throw Error('NEEDS_ATTENTION');
}

// sessionId is an opaque host scope bound to the channel, account, owner,
// conversation, audience and binding version. Absence means personal life,
// never a wildcard. A channel message may not fall back to personal life.
function session(c, d = {}) {
  if (c.sessionId !== undefined && d.sessionId !== undefined && c.sessionId !== d.sessionId) return null;
  const key = c.sessionId === undefined ? d.sessionId : c.sessionId;
  const binding = c.bindingVersion === undefined ? d.bindingVersion : c.bindingVersion;
  if (d.bindingVersion !== undefined && binding !== d.bindingVersion) return null;
  if (key === undefined) return c.route || d.route || binding !== undefined ? null : '';
  if (binding !== undefined && (!time(binding) || !binding)) return null;
  return id(key) ? digest([key,binding]) : null;
}

function names(list) {
  requireEvidence(Array.isArray(list) && list.length <= 64 && list.every(o => text(o?.name)));
  return list.map(o => o.name);
}

// Assertions concern the local view (including an empty view), never a
// global object identity, destination or cause inferred from a missing item.
function perception(d, at) {
  requireEvidence(d.source === 'world' && d.scope === 'local' && d.observedAt === at && text(d.version));
  const base = {status:d.status, observedAt:at, scope:'local'};
  if (d.status === 'observed') {
    requireEvidence(text(d.place?.name));
    const items = names(d.items);
    return {category:'direct', description:{...base, place:d.place.name, items,
      inventory:names(d.inventory), destinations:names(d.destinations)},
      claim:{subject:d.place.name, attribute:'visibleItems', value:items.toSorted()}};
  }
  requireEvidence(d.status === 'inspected' && ['item','place'].includes(d.kind) && text(d.name));
  const description = {...base, kind:d.kind, name:d.name};
  if (d.kind === 'place') return {category:'direct', description};
  requireEvidence(typeof d.held === 'boolean');
  return {category:'direct', description:{...description, held:d.held},
    claim:{subject:d.name, attribute:'observedHeld', value:d.held}};
}

function bodyView(b) {
  const {observedAt,hunger,thirst,fatigue} = b;
  requireEvidence(time(observedAt) && [hunger,thirst,fatigue].every(v => ['low','moderate','high'].includes(v)));
  return {observedAt,hunger,thirst,fatigue};
}

const stages = new Map([
  ['activity.started',['active']], ['activity.progressed',['active','progressed']],
  ['activity.paused',['paused']], ['activity.ended',['completed','cancelled','stopped','declined']],
]);

// Only the terminal event producer can attest a voluntary choice. A page,
// an acceptance, a pause or a plan never constitutes an independent vote.
function activity(source, d) {
  const {status,action,stage,progress,total,reasonCode,choice:c} = d;
  requireEvidence(stages.get(source).includes(status));
  const description = {status};
  if (text(action)) description.action = action;
  if (time(stage) || text(stage)) description.stage = stage;
  if (progress !== undefined || total !== undefined) {
    requireEvidence(time(progress) && time(total) && progress <= total && (status !== 'completed' || progress === total));
    Object.assign(description,{progress,total});
  }
  if (['NOISE','TOO_DARK','REQUESTED','GRANT_LIMIT','NOT_AVAILABLE'].includes(reasonCode)) description.reasonCode = reasonCode;
  if (action === 'read' && progress > 0 && source !== 'activity.started' && text(d.text,1024)) description.text = d.text;
  if (d.body) description.body = bodyView(d.body);
  const result = {category:'activity',description};
  if (source !== 'activity.ended' || !object(c) || !text(c.topic,80) || !text(c.context,80)) return result;
  // alternatives counts feasible *other* options; constraints include need,
  // pressure, obligation and choice by someone else. Missing means limited.
  description.topic = c.topic.trim();
  description.context = c.context.trim();
  const free = c.voluntary === true && time(c.alternatives) && c.alternatives > 0 &&
    Array.isArray(c.constraints) && !c.constraints.length && (reasonCode === undefined || reasonCode === 'REQUESTED');
  description.conditions = {
    voluntary:typeof c.voluntary === 'boolean' ? c.voluntary : null,
    alternatives:time(c.alternatives) ? c.alternatives : null,
    constrained:Array.isArray(c.constraints) ? c.constraints.length > 0 : null,
  };
  description.choice = free ? (status === 'completed' ? 'support' : 'counter') : 'limited';
  return result;
}

// Explicit allowlist, including nested fields: no temporary handles, raw
// scene hashes, private explanations, identities or audit metadata in recall.
function project(source, d, at) {
  if (stages.has(source)) return activity(source,d);
  switch (source) {
    case 'perception.local': return perception(d,at);
    case 'presence.moved': {
      requireEvidence(text(d.to));
      if (d.status === 'committed' && d.action === 'move' && text(d.from)) {
        return {category:'action',description:{status:d.status,action:'move',from:d.from,to:d.to}};
      }
      return {category:'notice',description:{to:d.to}};
    }
    case 'item.transferred':
      requireEvidence(d.status === 'committed' && ['take','put'].includes(d.action) && text(d.item) && text(d.place));
      return {category:'action',description:{status:d.status,action:d.action,item:d.item,place:d.place}};
    case 'item.consumed':
      requireEvidence(d.status === 'committed' && ['eat','drink'].includes(d.action) && text(d.item) && time(d.portions));
      return {category:'action',description:{status:d.status,action:d.action,item:d.item,portions:d.portions,
        ...(d.body && {body:bodyView(d.body)})}};
    case 'message.received':
    case 'speech.heard':
      requireEvidence(text(d.speaker) && text(d.text,1024));
      return {category:'reported',description:{speaker:d.speaker,text:d.text}};
    case 'speech.self':
      requireEvidence(text(d.text,1024));
      return {category:'expression',description:{text:d.text, hypothesis:d.hypothesis === true}};
    case 'intent.changed': {
      requireEvidence(d.status === 'committed' && ['create','revise','withdraw'].includes(d.operation));
      const description = {operation:d.operation};
      if (d.operation !== 'withdraw') {
        requireEvidence(text(d.text));
        description.text = d.text;
      }
      return {category:'intent',description};
    }
    case 'plan.changed': {
      const {status,operation,timeWindow:w,goal} = d;
      if (['due','completed','blocked','expired'].includes(status)) {
        requireEvidence(text(goal));
        return {category:'plan',description:{status,goal}};
      }
      requireEvidence((status === 'scheduled' ? ['add','reschedule'].includes(operation) :
        status === 'cancelled' && operation === 'cancel') && time(w?.startAt) && time(w.endAt) &&
        w.startAt < w.endAt && w.timeZone === 'UTC');
      return {category:'plan',description:{status,operation,startAt:w.startAt,endAt:w.endAt,timeZone:'UTC'}};
    }
    default: throw Error('NEEDS_ATTENTION');
  }
}

function assertion(row, latest) {
  if (row.category === 'reported') return {state:'reportedOnly'};
  if (row.category === 'expression') return {state:row.description.hypothesis ? 'hypothesis' : 'expressed'};
  if (!row.claim) return {state:'historical'};
  const {subject,attribute} = row.claim;
  const result = {subject,attribute,state:'asObserved'};
  if (latest.occurredAt > row.occurredAt) {
    return {...result,state:'outdated',reason:'laterObservation',revisedAt:latest.occurredAt};
  }
  return latest.disputed ? {...result,state:'disputed'} : result;
}

// Restrict a returned view without implying the omitted part was empty.
function fragment(row,query) {
  const {source,category,occurredAt,learnedAt,version} = row;
  const description = {...row.description};
  for (const k of ['items','inventory','destinations']) {
    if (description[k]?.length > 4) {
      const values = description[k];
      const index = query ? values.findIndex(s => normalize(s).includes(query)) : -1;
      description[k] = index < 4 ? values.slice(0,4) : [...values.slice(0,3),values[index]];
      description.partial = true;
    }
  }
  return {source,category,occurredAt,learnedAt,version,scope:row.session ? 'session' : 'personal',
    description,assertion:row.assertion};
}

export function cognition({db,tx,person,worldInstanceId,now}) {
  if (!text(worldInstanceId) || ![tx,person,now].every(fn => typeof fn === 'function')) throw Error('INVALID_SCOPE');
  const setup = () => db.exec(`CREATE TABLE IF NOT EXISTS cognition_history(
    worldInstanceId TEXT NOT NULL, personaId TEXT NOT NULL, permissionVersion INTEGER NOT NULL,
    session TEXT NOT NULL, version INTEGER NOT NULL, eventId TEXT NOT NULL, commitRef TEXT NOT NULL,
    fingerprint TEXT NOT NULL, source TEXT NOT NULL, occurredAt INTEGER NOT NULL, learnedAt INTEGER NOT NULL,
    observationVersion TEXT, projection TEXT NOT NULL, topic TEXT, choice TEXT, setting TEXT,
    opposesVersion INTEGER, claimKey TEXT, claimValue TEXT,
    PRIMARY KEY(worldInstanceId,personaId,eventId), UNIQUE(worldInstanceId,commitRef),
    UNIQUE(worldInstanceId,personaId,permissionVersion,session,version));
    CREATE INDEX IF NOT EXISTS cognition_claims ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,claimKey,occurredAt,claimValue);
    CREATE INDEX IF NOT EXISTS cognition_choices ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,choice,version) WHERE topic IS NOT NULL;
    CREATE INDEX IF NOT EXISTS cognition_disputes ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,version) WHERE opposesVersion IS NOT NULL;
    CREATE INDEX IF NOT EXISTS cognition_settings ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,choice,setting,version) WHERE topic IS NOT NULL;`);
  if (db.isTransaction) setup();
  else tx(setup);
  const scope = 'worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=?';
  const binding = (c,key) => [worldInstanceId,c.personaId,c.permissionVersion,key];
  function authorized(c) {
    if (!c || !id(c.personaId) || !time(c.permissionVersion) || !c.permissionVersion ||
        (c.subjectId !== undefined && c.subjectId !== c.personaId) ||
        (c.subjectKind !== undefined && c.subjectKind !== 'persona')) return false;
    const p = person(c.personaId);
    return !!p?.enabled && (p.personaId === undefined || p.personaId === c.personaId) && p.permissionVersion === c.permissionVersion &&
      (c.runtimeGeneration === undefined || p.runtimeGeneration === c.runtimeGeneration);
  }

  function ingest(e) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!authorized(e) || (e.worldInstanceId !== undefined && e.worldInstanceId !== worldInstanceId) ||
        (e.purpose !== undefined && e.purpose !== 'memory')) throw Error('FORBIDDEN');
    const {eventId,commitRef,source,occurredAt,description:d} = e;
    requireEvidence(id(eventId) && id(commitRef) && time(occurredAt) && object(d));
    const key = session(e,d);
    requireEvidence(key !== null && (source !== 'message.received' || key));
    const params = binding(e,key);
    const fingerprint = digest([...params,eventId,commitRef,source,occurredAt,d]);
    const old = db.prepare(`SELECT fingerprint FROM cognition_history WHERE worldInstanceId=? AND
      personaId=? AND eventId=?`).get(worldInstanceId,e.personaId,eventId) ??
      db.prepare(`SELECT fingerprint FROM cognition_history WHERE worldInstanceId=? AND commitRef=?`).get(worldInstanceId,commitRef);
    if (old) {
      if (old.fingerprint !== fingerprint) throw Error('CONFLICT');
      return;
    }
    const projection = project(source,d,occurredAt);
    const {topic,choice,context} = projection.description;
    const learnedAt = now();
    requireEvidence(time(learnedAt));
    const {version} = db.prepare(`SELECT coalesce(max(version),0)+1 version FROM cognition_history WHERE ${scope}`).get(...params);
    const setting = context ? normalize(context) : null;
    // Pin an opposing example at ingestion. Later sample selection cannot
    // erase a contradiction in a third, less recently visited setting.
    const opposite = choice === 'support' ? 'counter' : choice === 'counter' ? 'support' : null;
    const opposed = opposite && db.prepare(`SELECT version FROM cognition_history
      WHERE ${scope} AND topic=? AND choice=? AND setting=? ORDER BY version DESC LIMIT 1`)
      .get(...params,topic,opposite,setting);
    const {claim} = projection;
    const claimValue = claim ? digest(claim.value) : null;
    if (claim) delete claim.value; // already present in the visible description
    db.prepare(`INSERT INTO cognition_history(worldInstanceId,personaId,permissionVersion,session,version,eventId,
      commitRef,fingerprint,source,occurredAt,learnedAt,observationVersion,projection,topic,choice,setting,
      opposesVersion,claimKey,claimValue) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...params,version,eventId,
      commitRef,fingerprint,source,occurredAt,learnedAt,projection.category === 'direct' ? d.version : null,
      JSON.stringify(projection),topic ?? null,choice ?? null,setting,opposed?.version ?? null,
      claim ? digest([claim.subject,claim.attribute]) : null,claimValue);
  }

  // A long run of choices in one setting cannot create or erase support
  // from a different setting. Both lookups have a fixed bound.
  function preference(params, topic) {
    const query = `SELECT version,source,occurredAt,setting,projection FROM cognition_history
      WHERE ${scope} AND topic=? AND choice=?`;
    const latest = (choice,setting) => db.prepare(`${query} AND setting=? ORDER BY version DESC LIMIT 1`)
      .get(...params,topic,choice,setting);
    const first = db.prepare(`${query} ORDER BY version DESC LIMIT 1`).get(...params,topic,'support');
    if (!first) return null;
    const disputed = db.prepare(`SELECT setting FROM cognition_history WHERE ${scope} AND topic=?
      AND opposesVersion IS NOT NULL ORDER BY version DESC LIMIT 1`).get(...params,topic);
    const other = disputed && disputed.setting !== first.setting ? disputed :
      db.prepare(`${query} AND setting>? ORDER BY setting LIMIT 1`).get(...params,topic,'support',first.setting)
      ?? db.prepare(`${query} AND setting<? ORDER BY setting DESC LIMIT 1`).get(...params,topic,'support',first.setting);
    if (!other) return null;
    const support = [first,latest('support',other.setting)];
    const counter = db.prepare(`${query} ORDER BY version DESC LIMIT ?`).all(...params,topic,'counter',policy.examples);
    // Keep a directly conflicting sample in view even after other refusals.
    const conflict = disputed && latest('counter',disputed.setting);
    if (conflict && !counter.some(c => c.version === conflict.version)) counter[counter.length-1] = conflict;
    function example({version,source,occurredAt,projection}) {
      const {context,status,conditions} = JSON.parse(projection).description;
      return {version,source,occurredAt,context,status,conditions};
    }
    return {topic,policyVersion:policy.version,version:Math.max(first.version,counter[0]?.version ?? 0),
      state:conflict ? 'disputed' : 'candidate',support:support.map(example),counter:counter.map(example)};
  }

  // Compare two indexed endpoints. A delayed observation must still be
  // corrected even if a newer snapshot has left the lexical search window.
  // At equal observation times different values are disputed, never ordered
  // by ingestion time or by the opaque observation version.
  function latestView(params, key) {
    if (!key) return null;
    const last = db.prepare(`SELECT occurredAt,claimValue FROM cognition_history
      WHERE ${scope} AND claimKey=? ORDER BY occurredAt DESC,claimValue DESC LIMIT 1`).get(...params,key);
    const first = db.prepare(`SELECT claimValue FROM cognition_history
      WHERE ${scope} AND claimKey=? AND occurredAt=? ORDER BY claimValue LIMIT 1`).get(...params,key,last.occurredAt);
    return {occurredAt:last.occurredAt,disputed:first.claimValue !== last.claimValue};
  }

  function read(c, query, purpose) {
    if (c?.worldInstanceId !== worldInstanceId || !id(c.turnId) || !authorized(c) ||
        (c.purpose !== undefined && c.purpose !== 'memory' && c.purpose !== purpose)) return [];
    const limit = policy[purpose];
    const key = session(c);
    if (key === null) return [];
    const params = binding(c,key);
    const rows = db.prepare(`SELECT session,version,source,occurredAt,learnedAt,claimKey,projection FROM cognition_history
      WHERE ${scope} ORDER BY version DESC LIMIT ?`).all(...params,query ? policy.window : limit)
      .map(({projection,...row}) => ({...row,...JSON.parse(projection)}));
    const results = [], topics = new Set();
    for (const row of rows) {
      if (query && !Object.values(row.description).flat().some(s => typeof s === 'string' && normalize(s).includes(query))) continue;
      row.assertion = assertion(row,latestView(params,row.claimKey));
      const item = fragment(row,query);
      const {topic} = row.description;
      if (topic && !topics.has(topic)) {
        topics.add(topic);
        const candidate = preference(params,topic);
        if (candidate) item.preference = candidate;
      }
      results.push(item);
      if (results.length === limit) break;
    }
    return results;
  }
  // I05 lease, call and tool checks belong to the host. Keep identity checks
  // and reads in one snapshot, including when called within I03's transaction.
  function history(...args) {
    if (db.isTransaction) return read(...args);
    db.exec('BEGIN DEFERRED');
    try {
      const result = read(...args);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }
  const context = c => history(c,'','context');
  function recall(c,args) {
    const valid = object(args) && Object.keys(args).length === 1 && Object.hasOwn(args,'query') && text(args.query,128);
    const memories = valid ? history(c,normalize(args.query.trim()),'recall') : [];
    return {status:memories.length ? 'recalled' : 'unknown',mode:'lexical',memories};
  }
  const microDream = () => ({status:'disabled'});
  return Object.freeze({ingest,context,recall,microDream});
}
