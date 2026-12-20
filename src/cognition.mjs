import { digest, id, previewPolicy } from './runtime.mjs';
import { currentPolicy, lifeCatalogVersion, sceneCatalogVersion, sceneTownTools } from './tool-catalog.mjs';
import { visibleDimensions } from './body-dimensions.mjs';

// P03/P08, I08 -> I03/I06. Only the trusted memory consumer may ingest.
// eventId links to the producer's receipt/effect; commitRef to the frozen
// recipient. Neither a tool argument nor prose supplies an evidence record.
const policy = Object.freeze({ version: 1, window: 64, context: 3, recall: 5, examples: 2 });
const habitPolicy = Object.freeze({ version: 1, topics: 8, contexts: 8, examples: 2,
  decayAfterSec: 7 * 86400, stopAfterSec: 30 * 86400 });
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

function appearance(d) {
  requireEvidence(object(d) && text(d.name) && text(d.posture) &&
    (d.wakefulness === undefined || ['preparing','asleep','awake'].includes(d.wakefulness)));
  return {name:d.name,posture:d.posture,...(d.wakefulness && {wakefulness:d.wakefulness}),
    ...(d.ambiguous === true && {ambiguous:true})};
}

// Assertions concern the local view (including an empty view), never a
// global object identity, destination or cause inferred from a missing item.
function perception(d, at, evidence) {
  requireEvidence(d.source === 'world' && d.scope === 'local' && time(d.observedAt) && text(d.version) &&
    object(evidence) && evidence.observedAt === d.observedAt && text(evidence.scopeKey, 512) &&
    typeof evidence.ambiguous === 'boolean' && typeof evidence.partial === 'boolean');
  const base = {status:d.status, observedAt:d.observedAt, scope:'local',
    ...(evidence.ambiguous && {ambiguous:true}), ...(evidence.partial && {partial:true})};
  if (d.status === 'observed') {
    requireEvidence(text(d.place?.name));
    // Darkness does not establish a new empty-room claim.
    if (d.visibility === 'limited') return {category:'direct',
      description:{...base,place:d.place.name,visibility:'limited'}};
    const items = names(d.items);
    const result = {category:'direct', description:{...base, place:d.place.name, items,
      inventory:names(d.inventory), destinations:names(d.destinations)}};
    if (d.actors !== undefined) {
      requireEvidence(Array.isArray(d.actors) && d.actors.length <= 64);
      result.description.actors = d.actors.map(appearance);
    }
    if (!evidence.ambiguous && !evidence.partial) result.claim = {subject:d.place.name,
      attribute:'visibleItems', value:items.toSorted(), scopeKey:evidence.scopeKey};
    return result;
  }
  requireEvidence(d.status === 'inspected' && ['item','place','actor'].includes(d.kind) && text(d.name));
  const description = {...base, kind:d.kind, name:d.name};
  if (d.kind === 'place') return {category:'direct', description};
  if (d.kind === 'actor') {
    return {category:'direct', description:{...description,...appearance(d),...(text(d.place) && {place:d.place})}};
  }
  requireEvidence(typeof d.held === 'boolean');
  const result = {category:'direct', description:{...description, held:d.held}};
  if (!evidence.ambiguous && !evidence.partial) result.claim = {subject:d.name,
    attribute:'observedHeld', value:d.held, scopeKey:evidence.scopeKey};
  return result;
}

function bodyView(b) {
  const {observedAt,hunger,thirst,fatigue} = b;
  requireEvidence(time(observedAt) && [hunger,thirst,fatigue].every(v => ['low','moderate','high'].includes(v)));
  return {observedAt,hunger,thirst,fatigue,...visibleDimensions(b)};
}

const stages = new Map([
  ['activity.started',['active']], ['activity.progressed',['active','progressed']],
  ['activity.paused',['paused']], ['activity.ended',['completed','cancelled','stopped','declined']],
]);

// Only the terminal event producer can attest a voluntary choice. A page,
// an acceptance, a pause or a plan never constitutes an independent vote.
function jointActivity(source, d, at) {
  const { status, goal, place, startAt, endAt, joinedAt, endedAt, leftAt } = d;
  if (source === 'activity.started') {
    requireEvidence(status === 'active');
    const joined = joinedAt ?? at;
    requireEvidence(time(joined));
    const description = { status, action: 'joint', joinedAt: joined };
    if (text(goal)) description.goal = goal;
    if (text(place)) description.place = place;
    if (startAt !== undefined) { requireEvidence(time(startAt)); description.startAt = startAt; }
    if (endAt !== undefined) { requireEvidence(time(endAt)); description.endAt = endAt; }
    return { category: 'activity', description };
  }
  requireEvidence(source === 'activity.ended' && stages.get(source).includes(status));
  const joined = joinedAt ?? startAt;
  requireEvidence(time(joined) && (endedAt !== undefined || leftAt !== undefined));
  const description = { status, action: 'joint', joinedAt: joined };
  if (endedAt !== undefined) { requireEvidence(time(endedAt) && endedAt >= joined); description.endedAt = endedAt; }
  if (leftAt !== undefined) { requireEvidence(time(leftAt) && leftAt >= joined); description.leftAt = leftAt; }
  if (text(goal)) description.goal = goal;
  if (text(place)) description.place = place;
  if (startAt !== undefined) { requireEvidence(time(startAt)); description.startAt = startAt; }
  if (endAt !== undefined) { requireEvidence(time(endAt)); description.endAt = endAt; }
  return { category: 'activity', description };
}

function activity(source, d, at) {
  if (d.action === 'joint' && (source === 'activity.started' || source === 'activity.ended')) {
    return jointActivity(source, d, at);
  }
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
  const constraints=Array.isArray(c.constraints) && c.constraints.length<=8 && c.constraints.every(v=>text(v,40))
    ? c.constraints.map(v=>v.trim()) : null;
  const free = c.voluntary === true && time(c.alternatives) && c.alternatives > 0 &&
    constraints?.length === 0 && (reasonCode === undefined || reasonCode === 'REQUESTED');
  description.conditions = {
    voluntary:typeof c.voluntary === 'boolean' ? c.voluntary : null,
    alternatives:time(c.alternatives) ? c.alternatives : null,
    constrained:constraints ? constraints.length > 0 : null,
    ...(constraints && {constraints}),
  };
  description.choice = free ? (status === 'completed' ? 'support' : 'counter') : 'limited';
  return result;
}

// Explicit allowlist, including nested fields: no temporary handles, raw
// scene hashes, private explanations, identities or audit metadata in recall.
function project(source, d, at, observation) {
  if (stages.has(source)) return activity(source,d,at);
  switch (source) {
    case 'perception.local': return perception(d,at,observation);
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
    case 'object.changed': {
      requireEvidence(d.status === 'committed' && ['open','close','use','take','put','drink'].includes(d.action) &&
        text(d.item) && text(d.place) && (d.body === undefined || object(d.body)) &&
        (d.portion === undefined || d.portion === 1));
      return {category:'action',description:{status:d.status,action:d.action,item:d.item,place:d.place,
        ...(d.body !== undefined && {body:bodyView(d.body)}), ...(d.portion !== undefined && {portion:1})}};
    }
    case 'message.received':
    case 'speech.heard':
      requireEvidence(text(d.speaker) && text(d.text,1024));
      return {category:'reported',description:{speaker:d.speaker,text:d.text}};
    case 'speech.self':
      requireEvidence(text(d.text,1024));
      return {category:'expression',description:{text:d.text, hypothesis:d.hypothesis === true}};
    case 'intent.changed': {
      requireEvidence(d.status === 'committed' && ['create','revise','suspend','resume','withdraw'].includes(d.operation));
      const description = {operation:d.operation};
      if (['create','revise'].includes(d.operation)) {
        requireEvidence(text(d.text));
        description.text = d.text;
      }
      return {category:'intent',description};
    }
    case 'plan.changed': {
      const {status,operation,timeWindow:w,goal} = d;
      if (['active','due','completed','blocked','expired'].includes(status)) {
        requireEvidence(text(goal));
        return {category:'plan',description:{status,goal}};
      }
      requireEvidence((status === 'scheduled' ? ['add','reschedule'].includes(operation) :
        status === 'cancelled' && operation === 'cancel') && time(w?.startAt) && time(w.endAt) &&
        w.startAt < w.endAt && w.timeZone === 'UTC');
      return {category:'plan',description:{status,operation,startAt:w.startAt,endAt:w.endAt,timeZone:'UTC'}};
    }
    case 'social.spoken': {
      if (d.status === 'committed' && d.action === 'say') {
        requireEvidence(text(d.place) && text(d.text, 1024));
        if (d.target !== undefined) requireEvidence(text(d.target));
        return {
          category: 'expression',
          description: {
            status: 'committed',
            action: 'say',
            place: d.place,
            text: d.text,
            ...(d.target !== undefined && { target: d.target }),
          },
        };
      }
      requireEvidence(d.status === 'heard' && text(d.speaker) && text(d.place) && text(d.text, 1024) &&
        typeof d.muffled === 'boolean' && typeof d.directed === 'boolean');
      return {
        category: 'reported',
        description: {
          status: 'heard',
          speaker: d.speaker,
          place: d.place,
          text: d.text,
          muffled: d.muffled,
          directed: d.directed,
          ...(d.muffled === true && { uncertain: true }),
        },
      };
    }
    case 'invitation.changed': {
      const w = d.timeWindow;
      requireEvidence(['committed', 'received'].includes(d.status) && ['invite', 'respond'].includes(d.operation) &&
        ['open', 'accepted', 'declined', 'expired', 'withdrawn', 'superseded'].includes(d.state) &&
        time(d.revision) && d.revision >= 1 && text(d.goal) &&
        time(w?.startAt) && time(w?.endAt) && w.startAt < w.endAt && w.timeZone === 'UTC');
      if (d.decision !== undefined) requireEvidence(['accept', 'decline', 'reschedule'].includes(d.decision));
      if (d.from !== undefined) requireEvidence(text(d.from));
      if (d.to !== undefined) requireEvidence(text(d.to));
      if (d.text !== undefined) requireEvidence(text(d.text));
      return {
        category: 'social',
        description: {
          status: d.status,
          operation: d.operation,
          state: d.state,
          revision: d.revision,
          goal: d.goal,
          timeWindow: { startAt: w.startAt, endAt: w.endAt, timeZone: 'UTC' },
          ...(d.decision !== undefined && { decision: d.decision }),
          ...(d.from !== undefined && { from: d.from }),
          ...(d.to !== undefined && { to: d.to }),
          ...(d.text !== undefined && { text: d.text }),
        },
      };
    }
    case 'environment.applied':
    case 'environment.expired': {
      const expected = source === 'environment.applied' ? ['committed', 'scheduled', 'active'] : ['ended', 'expired', 'cancelled'];
      const w = d.effectiveWindow;
      requireEvidence(expected.includes(d.status) && text(d.kind) && text(d.place) &&
        time(w?.startAt) && time(w?.endAt) && w.startAt < w.endAt && w.timeZone === 'UTC');
      return {
        category: 'environment',
        description: {
          kind: d.kind,
          place: d.place,
          status: d.status,
          effectiveWindow: { startAt: w.startAt, endAt: w.endAt, timeZone: 'UTC' },
          ...(text(d.stage) && { stage: d.stage }),
        },
      };
    }
    default: throw Error('NEEDS_ATTENTION');
  }
}

function assertion(row, latest) {
  if (row.category === 'reported') return {state:'reportedOnly'};
  if (row.category === 'expression') return {state:row.description.hypothesis ? 'hypothesis' : 'expressed'};
  if (!row.claim || row.observedAt === null) return {state:'historical'};
  const {subject,attribute} = row.claim;
  const result = {subject,attribute,state:'asObserved'};
  if (latest?.observedAt > row.observedAt) {
    return {...result,state:'outdated',reason:'laterObservation',revisedAt:latest.observedAt};
  }
  return latest?.disputed ? {...result,state:'disputed'} : result;
}

function actorMatches(actor,query) {
  return [actor.name,actor.posture,actor.wakefulness].some(s => s && normalize(s).includes(query));
}

// Restrict a returned view without implying the omitted part was empty.
function fragment(row,query) {
  const {source,category,occurredAt,observedAt,learnedAt,version} = row;
  const description = {...row.description};
  for (const k of ['items','inventory','destinations','actors']) {
    if (description[k]?.length > 4) {
      const values = description[k];
      const index = query ? values.findIndex(s => k === 'actors' ? actorMatches(s,query) : normalize(s).includes(query)) : -1;
      description[k] = index < 4 ? values.slice(0,4) : [...values.slice(0,3),values[index]];
      description.partial = true;
    }
  }
  return {source,category,occurredAt,...(observedAt !== null && {observedAt}),learnedAt,version,scope:row.session ? 'session' : 'personal',
    description,assertion:row.assertion};
}

const REL_DIMENSIONS = ['trust', 'familiarity', 'warmth', 'caution'];
const REL_POLARITIES = ['positive', 'neutral', 'negative', 'uncertain'];
const DEFAULT_DECAY = Object.freeze({ version: 1, halfLifeSec: 7 * 86400, minWeight: 0.05 });

// Only the local operator's one-time upgrade grants a read-through. No
// historical row is relabelled, duplicated, or used to authorize an action.
export function carryMemories(db,{personaId,permissionVersion,runtimeGeneration,previewDigest},previous,current,previousPublic,currentPublic) {
  // Keep the first approved link intact. Older engines key that table by actor.
  const sql=db.prepare('SELECT 1 FROM cognition_continuity WHERE personaId=?').get(personaId)
    ? 'INSERT INTO cognition_successors VALUES(?,?,?,?,?,?,?,?,?)'
    : 'INSERT INTO cognition_continuity VALUES(?,?,?,?,?,?,?,?,?)';
  if (!db.isTransaction || db.prepare(sql)
    .run(personaId,permissionVersion+1,runtimeGeneration+1,permissionVersion,previous,current,previousPublic,currentPublic,previewDigest).changes!==1)
    throw Error('CONTINUITY_CONFLICT');
}

export function cognition({db,tx,person,worldInstanceId,now,clock,relationPeer}) {
  if (!text(worldInstanceId) || ![tx,person,now].every(fn => typeof fn === 'function')) throw Error('INVALID_SCOPE');
  const setup = () => {
    db.exec(`CREATE TABLE IF NOT EXISTS cognition_history(
    worldInstanceId TEXT NOT NULL, personaId TEXT NOT NULL, permissionVersion INTEGER NOT NULL,
    session TEXT NOT NULL, version INTEGER NOT NULL, eventId TEXT NOT NULL, commitRef TEXT NOT NULL,
    fingerprint TEXT NOT NULL, source TEXT NOT NULL, occurredAt INTEGER NOT NULL, observedAt INTEGER, learnedAt INTEGER NOT NULL,
    observationVersion TEXT, projection TEXT NOT NULL, topic TEXT, choice TEXT, setting TEXT,
    opposesVersion INTEGER, claimKey TEXT, claimValue TEXT,
    PRIMARY KEY(worldInstanceId,personaId,eventId), UNIQUE(worldInstanceId,commitRef),
    UNIQUE(worldInstanceId,personaId,permissionVersion,session,version));
    CREATE TABLE IF NOT EXISTS cognition_continuity(personaId TEXT PRIMARY KEY,permissionVersion INTEGER NOT NULL,
      runtimeGeneration INTEGER NOT NULL,previousPermission INTEGER NOT NULL,previousSession TEXT NOT NULL,
      currentSession TEXT NOT NULL,previousPublic TEXT NOT NULL,currentPublic TEXT NOT NULL,approvedDigest TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS cognition_successors(personaId TEXT NOT NULL,permissionVersion INTEGER NOT NULL,
      runtimeGeneration INTEGER NOT NULL,previousPermission INTEGER NOT NULL,previousSession TEXT NOT NULL,
      currentSession TEXT NOT NULL,previousPublic TEXT NOT NULL,currentPublic TEXT NOT NULL,approvedDigest TEXT NOT NULL,
      PRIMARY KEY(personaId,permissionVersion)) STRICT;
    CREATE INDEX IF NOT EXISTS cognition_read_pages ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,version DESC)
      WHERE source IN ('activity.progressed','activity.paused','activity.ended')
        AND json_extract(projection,'$.description.action')='read'
        AND json_extract(projection,'$.description.text') IS NOT NULL;
    CREATE INDEX IF NOT EXISTS cognition_claims ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,claimKey,occurredAt,claimValue);
    CREATE INDEX IF NOT EXISTS cognition_choices ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,choice,version) WHERE topic IS NOT NULL;
    CREATE INDEX IF NOT EXISTS cognition_support_time ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,occurredAt) WHERE choice='support';
    CREATE INDEX IF NOT EXISTS cognition_disputes ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,version) WHERE opposesVersion IS NOT NULL;
    CREATE INDEX IF NOT EXISTS cognition_settings ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,topic,choice,setting,version) WHERE topic IS NOT NULL;
    CREATE TABLE IF NOT EXISTS relationship_evidence(
      worldInstanceId TEXT NOT NULL,
      ownerPersonaId TEXT NOT NULL,
      permissionVersion INTEGER NOT NULL,
      targetSubjectId TEXT NOT NULL,
      version INTEGER NOT NULL,
      eventId TEXT NOT NULL,
      evidenceId TEXT NOT NULL,
      source TEXT NOT NULL,
      polarity TEXT NOT NULL CHECK(polarity IN ('positive','neutral','negative','uncertain')),
      dimension TEXT NOT NULL CHECK(dimension IN ('trust','familiarity','warmth','caution')),
      uncertain INTEGER NOT NULL CHECK(uncertain IN (0,1)),
      occurredAt INTEGER NOT NULL,
      recordedAt INTEGER NOT NULL,
      interpretation TEXT NOT NULL,
      clarifiedByVersion INTEGER,
      clarifiesVersion INTEGER,
      PRIMARY KEY(worldInstanceId,ownerPersonaId,permissionVersion,targetSubjectId,version),
      UNIQUE(worldInstanceId,ownerPersonaId,permissionVersion,targetSubjectId,eventId,evidenceId)
    );
    CREATE INDEX IF NOT EXISTS rel_subject_time ON relationship_evidence(
      worldInstanceId,ownerPersonaId,permissionVersion,targetSubjectId,occurredAt DESC,version DESC
    );
    CREATE TABLE IF NOT EXISTS life_habit_controls(
      worldInstanceId TEXT NOT NULL,
      personaId TEXT NOT NULL,
      permissionVersion INTEGER NOT NULL,
      session TEXT NOT NULL,
      habitKey TEXT NOT NULL,
      revision INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state='stopped'),
      receiptId TEXT NOT NULL,
      stoppedAt INTEGER NOT NULL,
      recordedAt INTEGER NOT NULL,
      PRIMARY KEY(worldInstanceId,personaId,permissionVersion,session,habitKey),
      UNIQUE(worldInstanceId,receiptId)
    );`);
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('cognition_history') WHERE name='observedAt'`).get()) {
      db.exec('ALTER TABLE cognition_history ADD COLUMN observedAt INTEGER');
    }
    db.exec(`CREATE INDEX IF NOT EXISTS cognition_observed ON cognition_history(
      worldInstanceId,personaId,permissionVersion,session,claimKey,observedAt,claimValue) WHERE observedAt IS NOT NULL`);
  };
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

  function observationEvidence(e, d) {
    if (e.source !== 'perception.local') return null;
    const table = db.prepare(`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_observations'`).get();
    requireEvidence(!!table);
    const row = db.prepare(`SELECT scopeKey,ambiguous,partial,observedAt FROM world_observations
      WHERE receiptId=? AND personaId=?`).get(e.eventId, e.personaId);
    requireEvidence(!!row && text(row.scopeKey, 512) && [0,1].includes(row.ambiguous) &&
      [0,1].includes(row.partial) && time(row.observedAt) && row.observedAt === d.observedAt);
    return {scopeKey:row.scopeKey, ambiguous:Boolean(row.ambiguous), partial:Boolean(row.partial), observedAt:row.observedAt};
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
    const observation = observationEvidence(e,d);
    const projection = project(source,d,occurredAt,observation);
    // The positional comparison keys must describe the exact actors and order
    // actually returned. Compare allowlisted projections, since I08 drops refs.
    if (observation && (d.actors || d.kind === 'actor') &&
        db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_calls'").get()) {
      const receipt = db.prepare('SELECT response FROM world_calls WHERE receipt_id=?').get(eventId);
      const original = receipt && JSON.parse(receipt.response).visible;
      requireEvidence(original?.version === d.version && digest(perception(original,occurredAt,observation)) === digest(projection));
    }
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
    const claimKey = claim ? digest([claim.scopeKey,claim.attribute]) : null;
    if (claim) {
      delete claim.value; // already present in the visible description
      delete claim.scopeKey; // private comparison scope never enters a projection/model input
    }
    db.prepare(`INSERT INTO cognition_history(worldInstanceId,personaId,permissionVersion,session,version,eventId,
      commitRef,fingerprint,source,occurredAt,observedAt,learnedAt,observationVersion,projection,topic,choice,setting,
      opposesVersion,claimKey,claimValue) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...params,version,eventId,
      commitRef,fingerprint,source,occurredAt,observation?.observedAt ?? null,learnedAt,projection.category === 'direct' ? d.version : null,
      JSON.stringify(projection),topic ?? null,choice ?? null,setting,opposed?.version ?? null,
      claimKey,claimValue);
  }

  // A long run of choices in one setting cannot create or erase support
  // from a different setting. Both lookups have a fixed bound.
  function directConflict(params,topic,before=Number.MAX_SAFE_INTEGER) {
    return db.prepare(`SELECT setting FROM cognition_history WHERE ${scope} AND topic=? AND version<?
      AND opposesVersion IS NOT NULL ORDER BY version DESC LIMIT 1`).get(...params,topic,before);
  }
  function habitControl(params,topic) {
    const habitKey=digest(['life-habit',habitPolicy.version,...params,normalize(topic)]);
    const control=db.prepare(`SELECT revision,stoppedAt FROM life_habit_controls WHERE
      worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=? AND habitKey=?`)
      .get(...params,habitKey);
    return {habitKey,control};
  }
  function habitDecision(params,topic,control,conflict,latestAt) {
    // Only positive evidence can refresh support. Neither display truncation
    // nor the time of a cancellation may erase an earlier conflict.
    const lastSupportAt=db.prepare(`SELECT max(occurredAt) at FROM cognition_history
      WHERE ${scope} AND topic=? AND choice='support' AND version<?`)
      .get(...params,topic,control?.revision??Number.MAX_SAFE_INTEGER).at;
    const reference=clock?.();
    const asOf=Math.max(time(reference)?reference:0,latestAt,lastSupportAt),age=asOf-lastSupportAt;
    const freshness=age>=habitPolicy.stopAfterSec?'inactive':age>=habitPolicy.decayAfterSec?'decaying':'current';
    const state=control?'stopped':freshness!=='current'?freshness:conflict?'disputed':'candidate';
    return {state,decay:{asOf,lastEvidenceAt:latestAt,lastSupportAt,state:freshness}};
  }
  function preference(params, topic) {
    const query = `SELECT version,source,occurredAt,setting,projection FROM cognition_history
      WHERE ${scope} AND topic=? AND choice=?`;
    const latest = (choice,setting) => db.prepare(`${query} AND setting=? ORDER BY version DESC LIMIT 1`)
      .get(...params,topic,choice,setting);
    const first = db.prepare(`${query} ORDER BY version DESC LIMIT 1`).get(...params,topic,'support');
    if (!first) return null;
    const disputed = directConflict(params,topic);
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
    const {control}=habitControl(params,topic);
    const {state}=habitDecision(params,topic,control,conflict,Math.max(...[...support,...counter].map(e=>e.occurredAt)));
    return {topic,policyVersion:policy.version,version:Math.max(first.version,counter[0]?.version ?? 0),
      state,support:support.map(example),counter:counter.map(example)};
  }

  // Compare two indexed endpoints. A delayed observation must still be
  // corrected even if a newer snapshot has left the lexical search window.
  // At equal observation times different values are disputed, never ordered
  // by ingestion time or by the opaque observation version.
  function latestView(params, key) {
    if (!key) return null;
    const last = db.prepare(`SELECT observedAt,claimValue FROM cognition_history
      WHERE ${scope} AND claimKey=? AND observedAt IS NOT NULL ORDER BY observedAt DESC,claimValue DESC LIMIT 1`).get(...params,key);
    if (!last) return null;
    const first = db.prepare(`SELECT claimValue FROM cognition_history
      WHERE ${scope} AND claimKey=? AND observedAt=? ORDER BY claimValue LIMIT 1`).get(...params,key,last.observedAt);
    return {observedAt:last.observedAt,disputed:first.claimValue !== last.claimValue};
  }

  // One scene may contain several independent observations. Its item claim
  // cannot revise a person, and an omitted person supplies no contrary evidence.
  // Compare only the same bounded, authorized history as lexical recall.
  function actorViews(params) {
    const keys = new Map(), latest = new Map();
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_calls'").get()) {
      const rows = db.prepare(`SELECT h.version,h.observedAt,h.projection,json_extract(w.origin,'$.actorScopes') scopes
        FROM (SELECT version,eventId,source,observedAt,projection FROM cognition_history
          WHERE ${scope} ORDER BY version DESC LIMIT ?) h JOIN world_calls w ON w.receipt_id=h.eventId
        WHERE h.source='perception.local' AND h.observedAt IS NOT NULL AND scopes IS NOT NULL`).all(...params,policy.window);
      for (const row of rows) {
        const {description:d} = JSON.parse(row.projection);
        const actors = d.kind === 'actor' ? [d] : d.actors;
        const scopes = JSON.parse(row.scopes);
        if (d.partial || d.visibility === 'limited' || !actors || actors.length !== scopes.length) continue;
        keys.set(row.version,scopes);
        actors.forEach(({wakefulness,ambiguous},i) => {
          const key = scopes[i], prior = latest.get(key);
          if (!key || ambiguous || !wakefulness) return;
          if (!prior || row.observedAt > prior.observedAt) latest.set(key,{observedAt:row.observedAt,wakefulness});
          else if (row.observedAt === prior.observedAt && wakefulness !== prior.wakefulness) prior.disputed = true;
        });
      }
    }
    return (row,actor,i) => {
      const view = latest.get(keys.get(row.version)?.[i]);
      if (!view || !actor.wakefulness || actor.ambiguous) return {state:'historical'};
      return assertion({observedAt:row.observedAt,claim:{subject:actor.name,attribute:'wakefulness'}},view);
    };
  }

  function readable(c, purpose) {
    return c?.worldInstanceId === worldInstanceId && id(c.turnId) && authorized(c) &&
      (c.purpose === undefined || c.purpose === 'memory' || c.purpose === purpose);
  }

  // The host may authorize one private owner conversation to consult the
  // actor's sessionless life. This creates a second, bounded query; it never
  // turns a session key into a wildcard or searches another private session.
  function readScopes(c) {
    const key = session(c);
    if (key === null) return [];
    return c.privateLifeRecall === true && key !== '' && c.sessionId !== undefined
      ? [{key,lifeOnly:false},{key:'',lifeOnly:true}] : [{key,lifeOnly:false}];
  }
  const readKeys = c => readScopes(c).map(s=>s.key);

  function readScope(c, key, query, purpose, lifeOnly = false) {
    const limit = policy[purpose], params = binding(c,key);
    const category = lifeOnly ? "AND json_extract(projection,'$.category') IN ('activity','action','direct')" : '';
    const rows = db.prepare(`SELECT session,version,source,occurredAt,observedAt,learnedAt,claimKey,projection FROM cognition_history
      WHERE ${scope} ${category} ORDER BY version DESC LIMIT ?`).all(...params,query ? policy.window : limit)
      .map(({projection,...row}) => ({...row,...JSON.parse(projection)}));
    // A stream of local observations must not evict the last earned reading
    // fragments. Search a second bounded index in exactly the same scope.
    if (query && !key && rows.length===policy.window) {
      const pages=db.prepare(`SELECT session,version,source,occurredAt,observedAt,learnedAt,claimKey,projection
        FROM cognition_history WHERE ${scope} AND version<?
        AND source IN ('activity.progressed','activity.paused','activity.ended')
        AND json_extract(projection,'$.description.action')='read'
        AND json_extract(projection,'$.description.text') IS NOT NULL
        ORDER BY version DESC LIMIT ?`).all(...params,rows.at(-1).version,policy.window);
      for (const {projection,...row} of pages) {
        const page=JSON.parse(projection);
        if (page.category==='activity') rows.push({...row,...page});
      }
    }
    const results = [], topics = new Set();
    let actorAssertion;
    for (const row of rows) {
      const d = row.description;
      if (query && !Object.values(d).flat().some(s => typeof s === 'string' && normalize(s).includes(query)) &&
          !d.actors?.some(a => actorMatches(a,query))) continue;
      row.assertion = assertion(row,latestView(params,row.claimKey));
      if (row.source === 'perception.local' && (d.kind === 'actor' || d.actors?.length)) {
        actorAssertion ??= actorViews(params);
        if (d.kind === 'actor') row.assertion = actorAssertion(row,d,0);
        else d.actors.forEach((a,i) => { a.assertion = actorAssertion(row,a,i); });
      }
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

  function read(c, query, purpose) {
    if (!readable(c,purpose)) return [];
    const scopes=readScopes(c);
    const link=db.prepare(`SELECT * FROM cognition_successors WHERE personaId=? AND permissionVersion=? AND runtimeGeneration=?
      UNION ALL SELECT * FROM cognition_continuity WHERE personaId=? AND permissionVersion=? AND runtimeGeneration=?`);
    return scopes.flatMap(({key,lifeOnly})=>{
      const current=readScope(c,key,query,purpose,lifeOnly);
      // At most the two reviewed transitions (v1→v2→v3). A gap or a room
      // change stops the chain. Platform and unrelated room keys never match.
      let version=c.permissionVersion, generation=c.runtimeGeneration;
      for(let hop=0;c.lifeV2 && hop<2 && current.length<policy[purpose];hop++) {
        const args=[c.personaId,version,generation], prior=link.get(...args,...args);
        if (!prior || prior.previousPermission!==version-1) break;
        key=!key ? '' : c.privateLifeRecall && key===prior.currentSession ? prior.previousSession
          : !c.privateLifeRecall && key===prior.currentPublic ? prior.previousPublic : null;
        if (key===null) break;
        version--;generation--;
        const previous=readScope({...c,permissionVersion:version,runtimeGeneration:generation},key,query,purpose,lifeOnly);
        current.push(...previous.slice(0,policy[purpose]-current.length));
      }
      return current;
    });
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
  function habitExample(row) {
    const {context,status,conditions} = JSON.parse(row.projection).description;
    return {source:row.source,occurredAt:row.occurredAt,context,status,conditions};
  }

  function habitCandidates(c, includeStopped = true) {
    if (!readable(c,'context')) return [];
    const result = [];
    for (const key of readKeys(c)) {
      const params = binding(c,key);
      const topics = db.prepare(`SELECT topic,max(version) evidenceVersion FROM cognition_history
        WHERE ${scope} AND topic IS NOT NULL AND choice IS NOT NULL GROUP BY topic
        ORDER BY evidenceVersion DESC LIMIT ?`).all(...params,habitPolicy.topics);
      for (const {topic,evidenceVersion:latestEvidenceVersion} of topics) {
        const {habitKey,control}=habitControl(params,topic);
        if (control && !includeStopped) continue;
        const byChoice = kind => {
          const cutoff=control ? 'AND version<?' : '';
          return db.prepare(`SELECT version,source,occurredAt,topic,choice,setting,projection FROM (
            SELECT version,source,occurredAt,topic,choice,setting,projection,
              row_number() OVER (PARTITION BY setting ORDER BY version DESC) rank
            FROM cognition_history WHERE ${scope} AND topic=? AND choice=? ${cutoff}
          ) WHERE rank=1 ORDER BY version DESC LIMIT ?`).all(...params,topic,kind,
            ...(control?[control.revision]:[]),habitPolicy.contexts);
        };
        // One latest row per context prevents repetition in a single setting
        // from erasing independent support or a contextual counterexample.
        const supportRows=byChoice('support'), counterRows=byChoice('counter'), boundaryRows=byChoice('limited');
        if (supportRows.length < 2) continue;
        const supportSettings = new Set(supportRows.map(e=>e.setting));
        const evidence=[...supportRows,...counterRows,...boundaryRows];
        const supports=supportRows.slice(0,habitPolicy.examples).map(habitExample);
        const conflict=directConflict(params,topic,control?.revision);
        const counter=counterRows.slice(0,habitPolicy.examples);
        if (conflict && !counter.some(row=>row.setting===conflict.setting)) {
          const row=db.prepare(`SELECT version,source,occurredAt,setting,projection FROM cognition_history
            WHERE ${scope} AND topic=? AND choice='counter' AND setting=? AND version<? ORDER BY version DESC LIMIT 1`)
            .get(...params,topic,conflict.setting,control?.revision??Number.MAX_SAFE_INTEGER);
          if (row) counter[Math.max(0,counter.length-1)]=row;
        }
        const boundaries=boundaryRows.slice(0,habitPolicy.examples).map(habitExample);
        const evidenceVersion=control ? control.revision-1 : latestEvidenceVersion;
        const latestAt=Math.max(...evidence.map(e=>e.occurredAt));
        const {state,decay}=habitDecision(params,topic,control,conflict,latestAt);
        result.push({habitRef:habitKey,topic,policyVersion:habitPolicy.version,
          revision:control?.revision ?? evidenceVersion,state,scope:key?'session':'personal',
          applicability:{contexts:[...supportSettings],boundaries:boundaries.map(e=>e.context)},
          decay,
          stopConditions:['explicit-withdrawal','context-mismatch','constraint-present','safety-limit','evidence-decayed'],
          evidence:{support:supports,counter:counter.map(habitExample),boundary:boundaries},automatic:false,
          ...(control && {stoppedAt:control.stoppedAt}),
          _session:key,_evidenceVersion:evidenceVersion});
      }
    }
    return result;
  }

  function habits(c) {
    return habitCandidates(c).map(({_session,_evidenceVersion,...habit})=>habit);
  }

  // Called by the world-owned rememberIntent transaction. The withdrawal is
  // a control record only: source experiences and preference evidence remain.
  function stopHabit(c,habitRef,receiptId) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!id(habitRef) || !id(receiptId) || !readable(c,'context')) return false;
    const candidate=habitCandidates(c).find(h=>h.habitRef===habitRef);
    if (!candidate) return false;
    const params=binding(c,candidate._session);
    const priorReceipt=db.prepare(`SELECT habitKey FROM life_habit_controls WHERE worldInstanceId=? AND receiptId=?`)
      .get(worldInstanceId,receiptId);
    if (priorReceipt) return priorReceipt.habitKey===habitRef;
    const old=db.prepare(`SELECT receiptId FROM life_habit_controls WHERE
      worldInstanceId=? AND personaId=? AND permissionVersion=? AND session=? AND habitKey=?`)
      .get(...params,habitRef);
    if (old) return old.receiptId===receiptId;
    const clockValue=clock?.();
    const stoppedAt=time(clockValue) ? clockValue : Math.max(0,...candidate.evidence.support.map(e=>e.occurredAt));
    const recordedAt=now();
    if (!time(stoppedAt) || !time(recordedAt)) return false;
    const inserted=db.prepare(`INSERT INTO life_habit_controls(worldInstanceId,personaId,permissionVersion,session,
      habitKey,revision,state,receiptId,stoppedAt,recordedAt) VALUES(?,?,?,?,?,?,'stopped',?,?,?)`)
      .run(...params,habitRef,candidate._evidenceVersion+1,receiptId,stoppedAt,recordedAt);
    return inserted.changes===1;
  }

  function requireIngestedEvent(c, eventId, source, targetSubjectId) {
    const key = session(c);
    requireEvidence(key !== null);
    const row = db.prepare(`SELECT source,projection,occurredAt FROM cognition_history
      WHERE worldInstanceId=? AND personaId=? AND permissionVersion=? AND (session='' OR session=?) AND eventId=?`)
      .get(worldInstanceId, c.personaId, c.permissionVersion, key, eventId);
    requireEvidence(!!row && row.source === source);
    if (relationPeer?.(eventId, c.personaId) !== targetSubjectId) throw Error('FORBIDDEN');
    return { ...row, projection: JSON.parse(row.projection) };
  }

  function recordRelation(c, input) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!authorized(c) || (c.worldInstanceId !== undefined && c.worldInstanceId !== worldInstanceId) ||
        (c.purpose !== undefined && c.purpose !== 'memory')) throw Error('FORBIDDEN');
    requireEvidence(object(input));
    const targetSubjectId = input.targetSubjectId ?? input.subjectId;
    const { eventId, evidenceId, source, polarity, dimension, uncertain, occurredAt, interpretation } = input;
    requireEvidence(id(targetSubjectId) && targetSubjectId !== c.personaId && id(eventId) && id(evidenceId) &&
      text(source) && REL_POLARITIES.includes(polarity) && REL_DIMENSIONS.includes(dimension) &&
      typeof uncertain === 'boolean' && time(occurredAt) && text(interpretation, 512));

    const ingested = requireIngestedEvent(c, eventId, source, targetSubjectId);
    const desc = ingested.projection.description;
    if (polarity === 'negative' && (input.automatic === true ||
        ['declined', 'silence', 'delivery_failed', 'fatigue'].includes(input.reason) ||
        (source === 'invitation.changed' && (desc.state === 'declined' || desc.decision === 'decline')) ||
        (source === 'activity.ended' && desc.status === 'declined'))) {
      throw Error('FORBIDDEN');
    }
    requireEvidence(occurredAt === ingested.occurredAt);
    if (source === 'social.spoken' && desc.status === 'heard' && desc.muffled === true) {
      requireEvidence(uncertain === true);
    }

    const old = db.prepare(`SELECT * FROM relationship_evidence
      WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=? AND eventId=? AND evidenceId=?`)
      .get(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId, eventId, evidenceId);
    if (old) {
      const same = old.source === source && old.polarity === polarity && old.dimension === dimension &&
        Boolean(old.uncertain) === uncertain && old.occurredAt === occurredAt && old.interpretation === interpretation &&
        old.clarifiesVersion == null;
      if (!same) throw Error('CONFLICT');
      return { version: old.version, targetSubjectId, replayed: true };
    }

    const recordedAt = now();
    requireEvidence(time(recordedAt));
    const { version } = db.prepare(`SELECT coalesce(max(version),0)+1 version FROM relationship_evidence
      WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=?`)
      .get(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId);
    db.prepare(`INSERT INTO relationship_evidence(worldInstanceId,ownerPersonaId,permissionVersion,targetSubjectId,
      version,eventId,evidenceId,source,polarity,dimension,uncertain,occurredAt,recordedAt,interpretation,
      clarifiedByVersion,clarifiesVersion) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL)`)
      .run(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId, version, eventId, evidenceId,
        source, polarity, dimension, +uncertain, occurredAt, recordedAt, interpretation);
    return { version, targetSubjectId, replayed: false };
  }

  function clarifyRelation(c, input) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!authorized(c) || (c.worldInstanceId !== undefined && c.worldInstanceId !== worldInstanceId) ||
        (c.purpose !== undefined && c.purpose !== 'memory')) throw Error('FORBIDDEN');
    requireEvidence(object(input));
    const targetSubjectId = input.targetSubjectId ?? input.subjectId;
    const { targetVersion, eventId, evidenceId, source, polarity, dimension, occurredAt, interpretation } = input;
    requireEvidence(id(targetSubjectId) && targetSubjectId !== c.personaId && id(eventId) && id(evidenceId) &&
      text(source) && ['positive', 'neutral', 'negative'].includes(polarity) &&
      REL_DIMENSIONS.includes(dimension) && time(occurredAt) && text(interpretation, 512));

    const ingested = requireIngestedEvent(c, eventId, source, targetSubjectId);
    const desc = ingested.projection.description;
    if (desc.muffled || (polarity === 'negative' && (desc.state === 'declined' || desc.decision === 'decline'))) {
      throw Error('FORBIDDEN');
    }
    let prior;
    if (time(targetVersion) && targetVersion >= 1) {
      prior = db.prepare(`SELECT * FROM relationship_evidence
        WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=? AND version=?`)
        .get(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId, targetVersion);
    } else if (id(input.priorEventId)) {
      prior = db.prepare(`SELECT * FROM relationship_evidence
        WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=? AND eventId=?
        ORDER BY version DESC LIMIT 1`)
        .get(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId, input.priorEventId);
    }
    requireEvidence(!!prior && Boolean(prior.uncertain));

    const existing = db.prepare(`SELECT * FROM relationship_evidence
      WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=? AND eventId=? AND evidenceId=?`)
      .get(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId, eventId, evidenceId);
    if (existing) {
      const same = existing.clarifiesVersion === prior.version && existing.source === source &&
        existing.polarity === polarity && existing.dimension === dimension && existing.occurredAt === occurredAt &&
        existing.interpretation === interpretation;
      if (!same) throw Error('CONFLICT');
      return { version: existing.version, clarifiedVersion: prior.version, targetSubjectId, replayed: true };
    }
    if (prior.clarifiedByVersion != null) throw Error('CONFLICT');
    requireEvidence(occurredAt === ingested.occurredAt && occurredAt >= prior.occurredAt && eventId !== prior.eventId);

    const recordedAt = now();
    requireEvidence(time(recordedAt));
    const { version } = db.prepare(`SELECT coalesce(max(version),0)+1 version FROM relationship_evidence
      WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=?`)
      .get(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId);
    db.prepare(`INSERT INTO relationship_evidence(worldInstanceId,ownerPersonaId,permissionVersion,targetSubjectId,
      version,eventId,evidenceId,source,polarity,dimension,uncertain,occurredAt,recordedAt,interpretation,
      clarifiedByVersion,clarifiesVersion) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?,NULL,?)`)
      .run(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId, version, eventId, evidenceId,
        source, polarity, dimension, occurredAt, recordedAt, interpretation, prior.version);
    const updated = db.prepare(`UPDATE relationship_evidence SET clarifiedByVersion=?
      WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=? AND version=? AND clarifiedByVersion IS NULL`)
      .run(version, worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId, prior.version);
    if (updated.changes !== 1) throw Error('CONFLICT');
    return { version, clarifiedVersion: prior.version, targetSubjectId, replayed: false };
  }

  function emptyRelationView(policyVersion = DEFAULT_DECAY.version, referenceTime = 0) {
    const dimensions = Object.fromEntries(REL_DIMENSIONS.map(d => [d, {
      polarity: 'neutral', positiveWeight: 0, negativeWeight: 0, neutralWeight: 0, uncertainWeight: 0, net: 0, count: 0,
    }]));
    return { status: 'unknown', policyVersion, referenceTime, clarified: false, uncertainCount: 0, dimensions, evidence: [] };
  }

  function readRelationView(c, targetSubjectId, decayPolicy = {}) {
    const pVersion = time(decayPolicy?.version) && decayPolicy.version >= 1 ? decayPolicy.version : DEFAULT_DECAY.version;
    const halfLifeSec = typeof decayPolicy?.halfLifeSec === 'number' && Number.isFinite(decayPolicy.halfLifeSec) && decayPolicy.halfLifeSec > 0
      ? decayPolicy.halfLifeSec : DEFAULT_DECAY.halfLifeSec;
    const minWeight = typeof decayPolicy?.minWeight === 'number' && Number.isFinite(decayPolicy.minWeight) &&
      decayPolicy.minWeight >= 0 && decayPolicy.minWeight <= 1 ? decayPolicy.minWeight : DEFAULT_DECAY.minWeight;

    if (c?.worldInstanceId !== worldInstanceId || !id(c?.turnId) || !id(targetSubjectId) ||
        !authorized(c) || session(c) === null || (c.purpose !== undefined && c.purpose !== 'memory')) {
      return emptyRelationView(pVersion, time(decayPolicy?.referenceTime) ? decayPolicy.referenceTime : 0);
    }

    const rows = db.prepare(`SELECT * FROM relationship_evidence
      WHERE worldInstanceId=? AND ownerPersonaId=? AND permissionVersion=? AND targetSubjectId=?
      ORDER BY version DESC`).all(worldInstanceId, c.personaId, c.permissionVersion, targetSubjectId);
    if (!rows.length) {
      const refT = time(decayPolicy?.referenceTime) ? decayPolicy.referenceTime : (clock?.() ?? 0);
      return emptyRelationView(pVersion, time(refT) ? refT : 0);
    }

    const latestOccurredAt = rows.reduce((m, r) => Math.max(m, r.occurredAt), 0);
    const referenceTime = time(decayPolicy?.referenceTime)
      ? decayPolicy.referenceTime
      : Math.max(latestOccurredAt, time(clock?.()) ? clock() : 0);

    const dims = Object.fromEntries(REL_DIMENSIONS.map(d => [d, {
      positiveWeight: 0, negativeWeight: 0, neutralWeight: 0, uncertainWeight: 0, count: 0,
    }]));
    let hasClarified = false;
    let uncertainCount = 0;

    const evidence = rows.map(row => {
      const age = Math.max(0, referenceTime - row.occurredAt);
      const weight = Number((minWeight + (1 - minWeight) * Math.pow(0.5, age / halfLifeSec)).toFixed(6));
      const isSuperseded = row.clarifiedByVersion != null;
      if (isSuperseded || row.clarifiesVersion != null) hasClarified = true;
      if (!isSuperseded) {
        if (row.uncertain) uncertainCount++;
        const bucket = dims[row.dimension];
        bucket.count++;
        bucket[`${row.polarity}Weight`] = Number((bucket[`${row.polarity}Weight`] + weight).toFixed(6));
      }
      return {
        version: row.version,
        eventId: row.eventId,
        evidenceId: row.evidenceId,
        source: row.source,
        subjectId: row.targetSubjectId,
        polarity: row.polarity,
        dimension: row.dimension,
        uncertain: Boolean(row.uncertain),
        occurredAt: row.occurredAt,
        recordedAt: row.recordedAt,
        interpretation: row.interpretation,
        weight,
        ...(row.clarifiedByVersion != null && { clarifiedByVersion: row.clarifiedByVersion }),
        ...(row.clarifiesVersion != null && { clarifiesVersion: row.clarifiesVersion }),
      };
    });

    const dimensions = Object.fromEntries(REL_DIMENSIONS.map(d => {
      const b = dims[d];
      const net = Number((b.positiveWeight - b.negativeWeight).toFixed(6));
      let polarity = 'neutral';
      if (b.positiveWeight > b.negativeWeight) polarity = 'positive';
      else if (b.negativeWeight > b.positiveWeight) polarity = 'negative';
      else if ((b.positiveWeight > 0 && b.negativeWeight > 0) || (b.uncertainWeight > 0 && b.positiveWeight === 0 && b.negativeWeight === 0)) polarity = 'uncertain';
      return [d, { ...b, net, polarity }];
    }));

    return {
      status: hasClarified && uncertainCount === 0 ? 'clarified' : 'known',
      policyVersion: pVersion,
      referenceTime,
      clarified: hasClarified,
      uncertainCount,
      dimensions,
      evidence,
    };
  }

  function relationView(...args) {
    if (db.isTransaction) return readRelationView(...args);
    db.exec('BEGIN DEFERRED');
    try {
      const result = readRelationView(...args);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  const microDream = () => ({status:'disabled'});
  return Object.freeze({ingest,context,recall,habits,stopHabit,microDream,recordRelation,clarifyRelation,relationView});
}

// I05/I06: only a v2 create in solitude may cross this specific host grant.
// Neither the original receipt nor its audiences acquire the new authority.
function checkSolo(ok) {
  if (!ok) throw Error('UPGRADE_CONFLICT');
}

function soloProof(db, intent, {runtimeGeneration,previewDigest,previousTools}) {
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const {intentId,personaId,permissionVersion,revision,receiptId}=intent;
  const scope=get('SELECT * FROM intent_scope WHERE intentId=?',intentId);
  checkSolo(id(intentId) && id(personaId) && id(receiptId) && text(intent.text) &&
    intent.active===1 && revision===1 && intent.scope==='session' && scope?.sessionId==='' &&
    intent.reconsiderAt===null && intent.expiresAt===null && intent.targetKind===null &&
    intent.targetId===null && intent.targetLabel===null && intent.sourceEventId===null);

  const fact=get('SELECT * FROM facts WHERE streamId=? AND streamSeq=1',intentId);
  checkSolo(fact?.kind==='intent.changed' && fact.schemaVersion===1 && fact.receiptId===receiptId &&
    time(fact.occurredAt) && !get('SELECT 1 FROM facts WHERE streamId=? AND streamSeq<>1 LIMIT 1',intentId));
  const {eventId,turnId,rootEventId}=fact;
  const audience=get('SELECT * FROM fact_scope WHERE eventId=?',eventId);
  const turn=get('SELECT * FROM turns WHERE turnId=?',turnId);
  checkSolo(audience?.sessionId==='' && audience.bindingVersion===0 && turn?.personaId===personaId &&
    turn.rootEventId===rootEventId && ['completed','silent'].includes(turn.state));
  const wake=get('SELECT * FROM wake_scope WHERE wakeId=?',turn.wakeId);
  const seal=get('SELECT proof FROM scope_proof WHERE wakeId=?',turn.wakeId);
  const stimulus=get('SELECT * FROM stimuli WHERE wakeId=?',turn.wakeId);
  checkSolo(wake?.sessionId===null && wake.bindingVersion===null && wake.reminderId===null &&
    seal?.proof===digest(wake) && stimulus?.personaId===personaId && stimulus.confirmed===1 &&
    stimulus.parentTaskRef===turn.parentTaskRef && stimulus.permissionVersion===permissionVersion &&
    stimulus.runtimeGeneration===runtimeGeneration);
  // A private ingress cannot become a solo wake by clearing just its scope.
  const signal={personaId,contentRef:stimulus.contentRef,deadline:stimulus.deadline,
    parentTaskRef:stimulus.parentTaskRef,route:null};
  checkSolo(stimulus.payloadDigest===digest(signal) || stimulus.payloadDigest===digest({...signal,worldCausal:true}));

  const call=get('SELECT * FROM world_calls WHERE receipt_id=?',receiptId);
  let origin,response;
  try { origin=JSON.parse(call.origin); response=JSON.parse(call.response); }
  catch { throw Error('UPGRADE_CONFLICT'); }
  const {callId,attemptId}=origin??{};
  const worldInstanceId='seaside-town-1', name='rememberIntent';
  const payload=digest([name,{operation:'create',text:intent.text}]);
  checkSolo(id(callId) && id(attemptId) && digest(origin)===digest({worldInstanceId,personaId,turnId,
    rootEventId,callId,name,runtimeGeneration,permissionVersion,attemptId}) &&
    call.business_key===digest([worldInstanceId,personaId,turnId,callId]) && call.payload_digest===payload &&
    call.scope===digest([worldInstanceId,personaId,turnId,runtimeGeneration,permissionVersion,
      turn.leaseId,rootEventId,turn.expiresAt]));
  const native=get('SELECT * FROM native_calls WHERE turnId=? AND callId=?',turnId,callId);
  const visible=response?.visible;
  checkSolo(native?.state==='returned' && native.receiptId===receiptId && native.attemptId===attemptId &&
    native.digest===payload && response?.receiptId===receiptId && response.callId===callId &&
    response.businessKey===call.business_key && response.payloadDigest===payload && response.outcome==='committed' &&
    digest(response.eventIds??null)===digest([eventId]) && visible?.status==='committed' &&
    visible.operation==='create' && visible.state==='active' && visible.text===intent.text);
  return digest({intent,scope,fact,audience,turn,wake,seal,stimulus,call,native,previewDigest,previousTools});
}

export function previewSoloIntentions(db,actors) {
  checkSolo(db.isTransaction && Array.isArray(actors) && actors.length<=16);
  // Match the I03 retained window per actor. SELECT * also permits an empty
  // old table before personalIntentions.migrate() has added the v3 columns.
  const rows=db.prepare('SELECT * FROM intentions WHERE active<>0 ORDER BY intentId LIMIT ?').all(actors.length*32+1);
  checkSolo(rows.length<=actors.length*32);
  if (!rows.length) return [];
  const store=db.prepare('SELECT project_id projectId,world_instance_id worldInstanceId FROM ema_store').get();
  checkSolo(store?.worldInstanceId==='seaside-town-1');
  const grants=new Map();
  for (const a of actors) {
    if (!a.previewDigest) continue;
    const p=db.prepare('SELECT * FROM people WHERE personaId=?').get(a.personaId);
    checkSolo(!grants.has(a.personaId) && a.enabled===1 && currentPolicy(p)?.catalogVersion===lifeCatalogVersion &&
      p.toolCatalogDigest===a.catalog && p.permissionVersion===a.permissionVersion && p.runtimeGeneration===a.runtimeGeneration);
    const plan=previewPolicy(store,p,p.permissionVersion,{tools:sceneTownTools,catalogVersion:sceneCatalogVersion});
    checkSolo(plan.previewDigest===a.previewDigest && !plan.removed.length && plan.added.join(',')==='focus');
    grants.set(a.personaId,{...a,previousTools:JSON.stringify(plan.currentTools),count:0});
  }
  return rows.map(intent=>{
    const {intentId,personaId,permissionVersion,revision}=intent;
    const grant=grants.get(personaId);
    checkSolo(grant?.permissionVersion===permissionVersion && ++grant.count<=32);
    return {intentId,personaId,permissionVersion,revision,proof:soloProof(db,intent,grant)};
  });
}

export function carrySoloIntention(db,{intentId,personaId,permissionVersion,revision,proof}) {
  checkSolo(db.isTransaction);
  const p=db.prepare('SELECT * FROM people WHERE personaId=?').get(personaId);
  const migration=db.prepare(`SELECT * FROM tool_migrations WHERE personaId=? AND permissionVersion=?
    AND source='host'`).get(personaId,permissionVersion+1);
  checkSolo(currentPolicy(p)?.catalogVersion===sceneCatalogVersion && migration &&
    p.permissionVersion===migration.permissionVersion && p.runtimeGeneration===migration.runtimeGeneration &&
    p.tools===migration.approvedTools && p.tools===JSON.stringify(sceneTownTools) &&
    p.toolCatalogVersion===migration.catalogVersion &&
    p.toolCatalogDigest===migration.catalogDigest);
  const intent=db.prepare('SELECT * FROM intentions WHERE intentId=?').get(intentId);
  checkSolo(intent?.personaId===personaId && intent.permissionVersion===permissionVersion && intent.revision===revision &&
    proof===soloProof(db,intent,{...migration,runtimeGeneration:p.runtimeGeneration-1}));
  checkSolo(db.prepare(`UPDATE intentions SET permissionVersion=permissionVersion+1
    WHERE intentId=? AND personaId=? AND permissionVersion=? AND revision=? AND active=1 AND receiptId=?`)
    .run(intentId,personaId,permissionVersion,revision,intent.receiptId).changes===1);
}

// I06. The caller supplies the current, already resolved temporary reference.
// Save in the command transaction so a failed publication also rolls this back.
export function personalIntentions(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS intentions(
    intentId TEXT PRIMARY KEY, personaId TEXT NOT NULL, permissionVersion INTEGER NOT NULL,
    text TEXT NOT NULL, revision INTEGER NOT NULL, active INTEGER NOT NULL, receiptId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS intent_scope(intentId TEXT PRIMARY KEY REFERENCES intentions,sessionId TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS intent_owner ON intentions(personaId,active)`);
  const extraColumns = [
    ["reconsiderAt", "INTEGER"],
    ["expiresAt", "INTEGER"],
    ["targetKind", "TEXT"],
    ["targetId", "TEXT"],
    ["targetLabel", "TEXT"],
    ["sourceEventId", "TEXT"],
    ["scope", "TEXT NOT NULL DEFAULT 'session'"],
  ];
  const cols = () => new Set(db.prepare("PRAGMA table_info(intentions)").all().map(r => r.name));
  const hasExtended = () => cols().has("scope");
  function migrate() {
    const present = cols();
    for (const [name, type] of extraColumns) {
      if (!present.has(name)) db.exec(`ALTER TABLE intentions ADD COLUMN ${name} ${type}`);
    }
  }
  function save(c,{intentId,revision,keep,text,receiptId,operation,reconsiderAt,expiresAt,target,sourceEventId,scope}) {
    if (!db.isTransaction) throw Error("TRANSACTION_REQUIRED");
    const needsV3 = c?.lifeV3 === true || reconsiderAt !== undefined || expiresAt !== undefined ||
      target !== undefined || sourceEventId !== undefined || scope !== undefined;
    if (needsV3) migrate();
    const extended = hasExtended();
    if (operation==="create" && revision===1 && keep) {
      if (extended) {
        db.prepare(`INSERT INTO intentions(intentId,personaId,permissionVersion,text,revision,active,receiptId,
          reconsiderAt,expiresAt,targetKind,targetId,targetLabel,sourceEventId,scope)
          VALUES(?,?,?,?,1,1,?,?,?,?,?,?,?,?)`)
          .run(intentId,c.personaId,c.permissionVersion,text,receiptId,
            reconsiderAt??null,expiresAt??null,target?.targetKind??null,target?.targetId??null,target?.targetLabel??null,
            sourceEventId??null,scope??"session");
      } else {
        db.prepare("INSERT INTO intentions VALUES(?,?,?,?,1,1,?)").run(intentId,c.personaId,c.permissionVersion,text,receiptId);
      }
      db.prepare("INSERT INTO intent_scope VALUES(?,?)").run(intentId,c.sessionId??"");
      return;
    }
    const prior=db.prepare("SELECT * FROM intentions WHERE intentId=?").get(intentId);
    const current=prior?.active;
    const allowed=keep ? ["revise",current===2?"resume":"suspend"] : ["withdraw"];
    const next=!keep?0:operation==="revise"?current:operation==="suspend"?2:1;
    const isPersonal = extended && prior?.scope === "personal";
    const scopeCheck = isPersonal
      ? "EXISTS(SELECT 1 FROM intent_scope WHERE intentId=?)"
      : "EXISTS(SELECT 1 FROM intent_scope WHERE intentId=? AND sessionId=?)";
    const scopeArgs = isPersonal ? [intentId] : [intentId, c.sessionId??""];
    if (![1,2].includes(current) || !allowed.includes(operation)) throw Error("STALE_VERSION");
    const changed = extended && operation === "revise"
      ? db.prepare(`UPDATE intentions SET text=coalesce(?,text),active=?,revision=?,receiptId=?,
          reconsiderAt=?,expiresAt=?,targetKind=?,targetId=?,targetLabel=?,scope=?
          WHERE intentId=? AND revision=? AND active=? AND personaId=? AND permissionVersion=? AND ${scopeCheck}`)
          .run(text??null,next,revision,receiptId,
            reconsiderAt!==undefined?reconsiderAt:(prior.reconsiderAt??null),
            expiresAt!==undefined?expiresAt:(prior.expiresAt??null),
            target?target.targetKind:(prior.targetKind??null),
            target?target.targetId:(prior.targetId??null),
            target?target.targetLabel:(prior.targetLabel??null),
            scope??prior.scope??"session",
            intentId,revision-1,current,c.personaId,c.permissionVersion,...scopeArgs).changes
      : db.prepare(`UPDATE intentions SET text=coalesce(?,text),active=?,revision=?,receiptId=?
          WHERE intentId=? AND revision=? AND active=? AND personaId=? AND permissionVersion=? AND ${scopeCheck}`)
          .run(text??null,next,revision,receiptId,intentId,revision-1,current,c.personaId,c.permissionVersion,...scopeArgs).changes;
    if (!changed) throw Error("STALE_VERSION");
  }
  return Object.freeze({save,migrate});
}
