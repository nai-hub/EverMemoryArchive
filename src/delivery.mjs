import {cleanupLedger,guardedLocal} from './cleanup.mjs';
import {digest,sessionKey} from './runtime.mjs';
import {isResident} from './residents.mjs';
import {worldLimit} from './world.mjs';
import {scheduleIndex} from './plan-schedule.mjs';
import { randomUUID as uid } from 'node:crypto';

function construction(db,world,eventId) {
  let b=db.prepare(`SELECT requestId,payloadDigest,version,receiptId,at FROM town_builds JOIN ema_store
    WHERE singleton=1 AND world_instance_id=? AND source='I11' AND eventId=?`).get(world,eventId);
  if (!b && db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_place_connections'").get()) {
    b=db.prepare(`SELECT requestId,payloadDigest,version,receiptId,at FROM town_place_connections JOIN ema_store
      WHERE singleton=1 AND world_instance_id=? AND eventId=?`).get(world,eventId);
  }
  if (!b && db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='town_entity_removals'").get()) {
    b=db.prepare(`SELECT requestId,payloadDigest,version,receiptId,at FROM town_entity_removals JOIN ema_store
      WHERE singleton=1 AND world_instance_id=? AND eventId=?`).get(world,eventId);
  }
  if (!b) throw Error('INVALID_MANAGEMENT_SOURCE');
  return {...b,root:digest(['I11',world,b.requestId,b.version,b.payloadDigest])};
}

// Only the management ledger supplies the source. There is no persona turn.
export function publishConstruction(db,world,eventId) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  const b=construction(db,world,eventId);
  db.prepare(`INSERT INTO facts VALUES(NULL,?,?,'construction.created',?,'',?,1,?,?,1)`)
    .run(eventId,b.receiptId,b.at,b.root,uid(),eventId);
  db.prepare("INSERT INTO fact_scope VALUES(?,'',0)").run(eventId);
  db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
    VALUES(?,'world-map',?,'view',0,'{}')`).run(eventId,world);
}

// Only an explicit owner resume may reconcile these two historical producer
// formats. Ordinary delivery, startup, and progress queries never retry them.
const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const frozenView=value=>JSON.stringify(value,(k,v)=>/Ref$/.test(k)?undefined:v);
function supportedObservation(d) {
  return d?.source==='world' && ((d.status==='inspected' && d.scope==='local' && (['facility','sight'].includes(d.kind) || d.kind==='place' && !Object.hasOwn(d,'name'))) ||
    (d.status==='observed' && d.scope==='container'));
}

// Activity revisions include approved migrations. Water revisions also count
// portions spent on other objects. Check the adjacent published effects and
// account for every intervening revision without inventing missing events.
function materialStream(db,world,row,item,streams) {
  const stream=row.streamId;
  if (streams.has(stream)) return streams.get(stream).has(row.seq);
  const events=db.prepare(`SELECT f.seq,f.streamSeq,f.schemaVersion,f.kind,f.occurredAt,json_extract(m.fact,'$.visible.action') action,o.permissionVersion,o.recipientRef,
      m.eventId material,w.event_id movement
    FROM facts f LEFT JOIN mat_effects m ON m.eventId=f.eventId AND m.receiptId=f.receiptId
      AND m.revision=f.streamSeq+? AND json_extract(m.fact,'$.streamId')=f.streamId
    LEFT JOIN world_effects w ON w.event_id=f.eventId AND w.receipt_id=f.receiptId AND w.stream_id=f.streamId AND w.seq=f.streamSeq
    LEFT JOIN outbox o ON o.eventId=f.eventId AND o.consumerId='personal' AND o.purpose='memory'
    WHERE f.streamId=? AND f.streamSeq<=? ORDER BY f.streamSeq LIMIT 513`).all(+!!item,stream,row.streamSeq);
  if (!events.length || events.length>512 || (!item && events[0].streamSeq!==1) || events.at(-1).seq!==row.seq) return false;
  let prev=item?{seq:0,streamSeq:0}:null,gaps=0;
  const covered=new Set();
  for (const e of events) {
    if (e.schemaVersion!==1 || !e.recipientRef || !(item ? (e.kind==='item.consumed' && e.material || e.kind==='item.transferred' && e.movement) :
        e.recipientRef===row.recipientRef && e.material && ['activity.started','activity.paused','activity.progressed','activity.ended'].includes(e.kind))) return false;
    if (prev) {
      const missing=e.streamSeq-prev.streamSeq-1;
      if (e.seq<=prev.seq || missing<0) return false;
      if (missing) {
        gaps+=missing;
        if (gaps>128 || db.prepare(`SELECT 1 FROM mat_effects WHERE json_extract(fact,'$.streamId')=?
            AND revision BETWEEN ? AND ? UNION ALL SELECT 1 FROM world_effects WHERE stream_id=? AND seq BETWEEN ? AND ? LIMIT 1`)
          .get(stream,prev.streamSeq+1+Number(!!item),e.streamSeq-1+Number(!!item),stream,prev.streamSeq+1,e.streamSeq-1)) return false;
        if (!item) {
          const bodyUpgrade=prev.kind==='activity.progressed' && prev.action==='rest' && e.action==='rest' &&
            e.kind==='activity.paused' && missing===1 && db.prepare(`SELECT 1 FROM town_feature_upgrades WHERE at BETWEEN ? AND ?`)
              .get(prev.occurredAt,e.occurredAt);
          if (!(prev.kind==='activity.paused' || bodyUpgrade) || e.permissionVersion-prev.permissionVersion!==missing ||
              db.prepare(`SELECT count(*) n FROM tool_migrations WHERE source='host' AND personaId=? AND permissionVersion>? AND permissionVersion<=?`)
              .get(row.recipientRef,prev.permissionVersion,e.permissionVersion).n!==missing) return false;
        } else {
          const receipts=db.prepare(`SELECT f.schemaVersion,w.fact,c.response,w.event_id,w.receipt_id,w.evidence_id FROM facts f JOIN world_effects w
            ON f.eventId=w.event_id AND f.receiptId=w.receipt_id AND f.streamId=w.stream_id AND f.streamSeq=w.seq
            JOIN world_calls c ON c.receipt_id=w.receipt_id WHERE f.seq>? AND f.seq<? AND f.kind IN ('object.changed','item.transferred')
            AND (json_extract(w.fact,'$.changes.splitFrom')=? OR json_extract(w.fact,'$.changes.water.itemId')=? OR EXISTS(SELECT 1 FROM json_each(w.fact,'$.changes.craft.consumed') j
              WHERE json_extract(j.value,'$.id')=?)) ORDER BY f.seq LIMIT 129`).all(prev.seq,e.seq,item,item,item);
          if (receipts.length!==missing || !receipts.every(({schemaVersion,fact,response,event_id,receipt_id,evidence_id},i)=>{
            const a=JSON.parse(fact),b=JSON.parse(response);
            if (!record(a?.changes) || !Array.isArray(b?.eventIds) || !Array.isArray(b.evidenceIds)) return false;
            const versions=a.changes.versions;
            if (versions!==undefined && (!Array.isArray(versions) || !versions.every(Array.isArray))) return false;
            const v=versions?.find(([id])=>id===item);
            const split=a.type==='item.transferred' && a.effectKind==='take' && a.changes.splitFrom===item && v && a.objectRef!==item;
            return schemaVersion===1 && a.worldInstanceId===world && (split || (a.type==='object.changed' && a.effectKind==='use')) &&
              a.eventId===event_id && a.receiptId===receipt_id && a.evidenceId===evidence_id &&
              b.receiptId===a.receiptId && b.eventIds[0]===a.eventId && b.evidenceIds[0]===a.evidenceId &&
              (!v || (v[1]===prev.streamSeq+1+i && v[2]===v[1]+1));
          })) return false;
        }
      }
    }
    if (gaps) covered.add(e.seq);
    prev=e;
  }
  streams.set(stream,covered);
  return covered.has(row.seq);
}

function passageEvidence(db,world,r,streams) {
  const get=(s,...args)=>db.prepare(s).get(...args);
  if (r.schemaVersion!==1 || r.purpose!=='memory' || r.known || r.busy || r.failed || r.recorded) return false;
  const observation=r.kind==='perception.local';
  const movement=r.kind==='item.transferred';
  const m=movement?get(`SELECT fact,evidence_id FROM world_effects WHERE event_id=? AND receipt_id=? AND stream_id=? AND seq=?`,
    r.eventId,r.receiptId,r.streamId,r.streamSeq):observation?null:get('SELECT * FROM mat_effects WHERE eventId=? AND receiptId=?',r.eventId,r.receiptId);
  const a=m && JSON.parse(m.fact);
  if (!observation && (!record(a?.visible) || (a.sourceReceipt!==undefined && typeof a.sourceReceipt!=='string'))) return false;
  const receipt=a?.sourceReceipt??r.receiptId;
  const call=get(`SELECT c.origin,c.response,n.callId,n.attemptId,s.permissionVersion FROM world_calls c JOIN native_calls n ON n.receiptId=c.receipt_id
    JOIN turns t ON t.turnId=n.turnId JOIN stimuli s USING(wakeId)
    WHERE n.state='returned' AND n.digest=c.payload_digest AND n.turnId=? AND c.receipt_id=? AND t.rootEventId=?
    AND t.personaId=? AND s.personaId=t.personaId`,r.turnId,receipt,r.rootEventId,r.recipientRef);
  if (!call) return false;
  const o=JSON.parse(call.origin),b=JSON.parse(call.response);
  if (!record(o) || !record(b) || o.worldInstanceId!==world || o.personaId!==r.recipientRef || o.permissionVersion!==call.permissionVersion ||
      o.turnId!==r.turnId || o.rootEventId!==r.rootEventId || o.callId!==call.callId || o.attemptId!==call.attemptId ||
      b.receiptId!==receipt || b.callId!==o.callId) return false;
  // A legacy rest grant may pause immediately after a host migration.
  // Never promote its former authority to the current generation.
  if (call.permissionVersion!==r.permissionVersion && !(a?.sourceReceipt && r.kind==='activity.paused' &&
      a.visible?.action==='rest' && a.visible.reasonCode==='NOT_AVAILABLE' && call.permissionVersion+1===r.permissionVersion &&
      get(`SELECT 1 FROM people p JOIN tool_migrations t USING(personaId) WHERE p.personaId=? AND p.permissionVersion>?
        AND t.permissionVersion=? AND t.source='host'`,r.recipientRef,r.permissionVersion,r.permissionVersion))) return false;
  if (observation) {
    const d=b.visible;
    if (d?.kind==='place' && (Object.keys(d).length!==6 || !d.version)) return false;
    return r.state==='NEEDS_ATTENTION' && r.attempts===3 && r.streamSeq===1 && r.streamId===r.eventId && r.eventId===receipt &&
      supportedObservation(d) && o.name===(d.scope==='container'?'observe':'inspect') && d.observedAt===r.occurredAt &&
      frozenView(d)===r.payload && !!get(`SELECT 1 FROM world_observations WHERE receiptId=? AND personaId=? AND observedAt=?
        AND ambiguous=0 AND partial=? AND length(scopeKey)>0`,receipt,r.recipientRef,r.occurredAt,+!!d.partial);
  }
  if (r.state!=='pending' || r.attempts!==0 || !a || a.schemaVersion!==1 || a.worldInstanceId!==world || a.type!==r.kind ||
      a.turnId!==r.turnId || a.rootEventId!==r.rootEventId || a.personaId!==r.recipientRef || a.occurredAt!==r.occurredAt ||
      a.eventId!==r.eventId || a.receiptId!==r.receiptId || a.streamId!==r.streamId || a.seq!==r.streamSeq ||
      a.afterRevision!==a.beforeRevision+1 || a.afterRevision!==(movement?a.revision:m.revision) || frozenView(a.visible)!==r.payload ||
      (a.sourceReceipt ? !get(`SELECT 1 FROM mat_grants WHERE activityId=? AND generation=? AND sourceReceipt=? AND turnId=? AND rootEventId=?`,
        a.activityId,a.generation,receipt,r.turnId,r.rootEventId) : b.eventIds?.[0]!==r.eventId)) return false;
  if (movement) {
    return !a.sourceReceipt && a.objectRef && a.subjectRef===r.recipientRef && a.targetRef===a.objectRef &&
      a.permissionVersion===r.permissionVersion && a.evidenceId===m.evidence_id && b.evidenceIds?.[0]===a.evidenceId &&
      a.effectKind==='take' && o.name==='take' && a.visible.action==='take' && a.visible.status==='committed' &&
      a.beforeRevision===r.streamSeq && r.streamId===digest([world,r.kind,a.objectRef]) && materialStream(db,world,r,a.objectRef,streams);
  }
  if (r.kind==='item.consumed') {
    const item=a.effect?.itemId;
    return !!item && !m.activityId && !a.sourceReceipt && o.name==='drink' && a.visible.action==='drink' &&
      r.streamSeq===a.beforeRevision && r.streamId===digest([world,'item.transferred',item]) && materialStream(db,world,r,item,streams);
  }
  return ['activity.progressed','activity.paused','activity.ended'].includes(r.kind) && m.activityId===r.streamId &&
    a.activityId===r.streamId && r.streamSeq===a.afterRevision && materialStream(db,world,r,null,streams);
}

// Only a new-format publication may extend an explicitly reviewed sparse
// prefix. Other recipients' legacy rows on the same stream still need proof.
function publishedOffset(db) {
  if (db.prepare(`SELECT count(*) n FROM sqlite_schema WHERE type='table' AND
      name IN ('delivery_continuity','mat_effects','world_effects')`).get().n!==3) return '0';
  return `coalesce((SELECT skipped FROM delivery_continuity k WHERE k.streamId=f.streamId AND k.throughSeq<f.streamSeq
    AND (EXISTS(SELECT 1 FROM mat_effects m WHERE m.eventId=f.eventId AND m.receiptId=f.receiptId
      AND json_extract(m.fact,'$.sequenceBasis')='published' AND json_extract(m.fact,'$.streamId')=f.streamId
      AND json_extract(m.fact,'$.seq')=f.streamSeq)
      OR EXISTS(SELECT 1 FROM world_effects w WHERE w.event_id=f.eventId AND w.receipt_id=f.receiptId
        AND w.stream_id=f.streamId AND w.seq=f.streamSeq AND json_extract(w.fact,'$.sequenceBasis')='published'))),0)`;
}

// Read-only preview. No payload, actor identifier or receipt leaves the source.
function reviewPassage(db,world,id,seq,transferId,scopeOf,blockedOnly=false) {
  const offset=publishedOffset(db);
  const ordinary=`o.state='pending' AND f.schemaVersion=1 AND x.source IS NULL AND f.streamSeq-1=
    (SELECT count(*) FROM facts p WHERE p.streamId=f.streamId AND p.streamSeq<f.streamSeq)+${offset}`;
  // Select blockers before pagination, so an ordinary backlog cannot hide a
  // terminal failure from the preflight. A new publication behind a legacy
  // gap stays with the normal consumer until the older page is confirmed.
  let rows=db.prepare(`SELECT o.*,f.seq,f.streamId,f.streamSeq,f.kind,f.schemaVersion,f.turnId,f.rootEventId,f.receiptId,f.occurredAt,
    i.commitRef IS NOT NULL known,c.token IS NOT NULL busy,x.source IS NOT NULL failed,h.eventId IS NOT NULL recorded,
    (${ordinary}) ordinary
    FROM outbox o JOIN facts f USING(eventId) LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
    LEFT JOIN delivery_claim c USING(eventId,consumerId,recipientRef,purpose)
    LEFT JOIN cleanup_failures x ON x.job='delivery' AND x.source=json_array(o.eventId,o.consumerId,o.recipientRef,o.purpose)
    LEFT JOIN cognition_history h ON h.personaId=o.recipientRef AND h.eventId=f.eventId
    WHERE o.consumerId='personal' AND o.recipientRef=? AND f.seq<=? AND (o.state!='confirmed' OR i.commitRef IS NULL OR i.cursor!=f.seq)
      ${blockedOnly?`AND NOT (${ordinary})`:''} ORDER BY f.seq LIMIT ?`).all(id,seq,transferId===null?129:128);
  if (rows.length>128) throw Error('NEEDS_ATTENTION');
  if (!rows.length || rows.some(r=>r.ordinary)) return null;
  const streams=new Map(),prefixes=new Map();
  const published=db.prepare(`SELECT 1 FROM mat_effects WHERE eventId=? AND receiptId=? AND json_extract(fact,'$.sequenceBasis')='published'
    UNION ALL SELECT 1 FROM world_effects WHERE event_id=? AND receipt_id=? AND json_extract(fact,'$.sequenceBasis')='published'`);
  rows=rows.filter(r=>{
    const prev=prefixes.get(r.streamId);
    prefixes.set(r.streamId,r.streamSeq);
    return !(r.state==='pending' && r.schemaVersion===1 && !r.failed && prev+1===r.streamSeq &&
      published.get(r.eventId,r.receiptId,r.eventId,r.receiptId));
  });
  const binding=db.prepare('SELECT sessionId,bindingVersion FROM fact_scope WHERE eventId=?');
  for (const r of rows.slice().reverse()) {
    const source=scopeOf?.(r.turnId),frozen=binding.get(r.eventId);
    if (!source || !frozen || frozen.sessionId!==(source.sessionId??'') || frozen.bindingVersion!==(source.bindingVersion??0) ||
        !passageEvidence(db,world,r,streams)) throw Error('NEEDS_ATTENTION');
  }
  const p=db.prepare('SELECT permissionVersion,enabled FROM people WHERE personaId=?').get(id);
  return {rows,review:{count:rows.length,filtered:rows.filter(r=>!p.enabled || r.permissionVersion!==p.permissionVersion).length,
    proof:digest([world,transferId,id,blockedOnly?rows.at(-1).seq:seq,p,rows])}};
}

// Review residents separately. A page stays within the same four batches as
// the ordinary cutoff. Do not advance the traveller until the last page.
function sourcePlan(db,world,id,seq,transferId,scopeOf) {
  const traveller=reviewPassage(db,world,id,seq,transferId,scopeOf);
  if (!traveller) return;
  const residents=db.prepare(`SELECT personaId,generation FROM town_presence WHERE state='PRESENT'
    AND transferId IS NULL AND personaId<>? ORDER BY personaId LIMIT 16`).all(id);
  const pages=[];
  let unavailable=0;
  for (const {personaId,generation} of residents) {
    // Bind each resident to the last reviewed receipt, including events
    // after departure. An unrelated broken queue cannot veto this passage.
    try {
      const page=reviewPassage(db,world,personaId,Number.MAX_SAFE_INTEGER,transferId,scopeOf,true);
      if (page) pages.push({...page,generation});
    } catch (error) {
      if (error.message!=='NEEDS_ATTENTION' && !(error instanceof SyntaxError) &&
          !(error.code==='ERR_SQLITE_ERROR' && error.message==='malformed JSON')) throw error;
      unavailable++;
    }
  }
  if (!pages.length) {
    if (unavailable) traveller.review.unavailable=unavailable;
    return traveller;
  }
  const rows=[],proofs=[];
  let filtered=0;
  for (const p of pages) {
    if (rows.length+p.rows.length>128) break;
    rows.push(...p.rows);filtered+=p.review.filtered;proofs.push([p.generation,p.review.proof]);
  }
  return {rows,review:{count:rows.length,filtered,residents:proofs.length,...(unavailable && {unavailable}),
    proof:digest([world,transferId,id,seq,traveller.review.proof,proofs])}};
}

// The offline archive verifier cannot open a runtime or migrate the source.
export function reviewMaintenance(db,world,id,seq,transferId) {
  const scopeOf=turn=>{
    const row=db.prepare('SELECT w.* FROM wake_scope w JOIN turns t USING(wakeId) WHERE t.turnId=?').get(turn);
    if (row && db.prepare('SELECT proof FROM scope_proof WHERE wakeId=?').get(row.wakeId)?.proof===digest(row)) return row;
  };
  return sourcePlan(db,world,id,seq,transferId,scopeOf)?.review;
}

// World and personal storage share a consistency domain, not an authority.
export function delivery({db,tx,now,person,worldInstanceId,ingest,scopeOf,personal,residentLab}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS facts(seq INTEGER PRIMARY KEY AUTOINCREMENT,eventId TEXT UNIQUE NOT NULL,
      receiptId TEXT NOT NULL,kind TEXT NOT NULL,occurredAt INTEGER NOT NULL,turnId TEXT NOT NULL,
      rootEventId TEXT NOT NULL,schemaVersion INTEGER NOT NULL,visibilityRef TEXT UNIQUE NOT NULL,
      streamId TEXT NOT NULL, streamSeq INTEGER NOT NULL, UNIQUE(streamId,streamSeq));
    CREATE TABLE IF NOT EXISTS fact_scope(eventId TEXT PRIMARY KEY REFERENCES facts(eventId),sessionId TEXT NOT NULL,bindingVersion INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox(eventId TEXT REFERENCES facts(eventId), consumerId TEXT,
      recipientRef TEXT,purpose TEXT,permissionVersion INTEGER NOT NULL,payload TEXT NOT NULL,
      deliveryVersion INTEGER NOT NULL DEFAULT 1,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER DEFAULT 0,
      PRIMARY KEY(eventId,consumerId,recipientRef,purpose));
    CREATE INDEX IF NOT EXISTS outbox_state ON outbox(state);
    CREATE TABLE IF NOT EXISTS inbox(eventId TEXT, consumerId TEXT, recipientRef TEXT, purpose TEXT,
      commitRef TEXT UNIQUE NOT NULL, cursor INTEGER NOT NULL, filtered INTEGER NOT NULL,
      PRIMARY KEY(eventId,consumerId,recipientRef,purpose),
      FOREIGN KEY(eventId,consumerId,recipientRef,purpose) REFERENCES outbox);
    CREATE TABLE IF NOT EXISTS experiences(commitRef TEXT PRIMARY KEY REFERENCES inbox(commitRef),
      personaId TEXT NOT NULL,permissionVersion INTEGER NOT NULL,source TEXT NOT NULL,description TEXT NOT NULL);
  `);
  cleanupLedger(db);
  const schedule=scheduleIndex(db);
  db.exec(`CREATE TABLE IF NOT EXISTS delivery_claim(eventId TEXT,consumerId TEXT,recipientRef TEXT,purpose TEXT,
      version INTEGER NOT NULL,token TEXT NOT NULL,untilMs INTEGER NOT NULL,
      PRIMARY KEY(eventId,consumerId,recipientRef,purpose),
      FOREIGN KEY(eventId,consumerId,recipientRef,purpose) REFERENCES outbox) STRICT;
    CREATE TABLE IF NOT EXISTS delivery_filter(commitRef TEXT PRIMARY KEY REFERENCES inbox(commitRef),reason TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS delivery_review_ack(transferId TEXT PRIMARY KEY,personaId TEXT NOT NULL,cutoff INTEGER NOT NULL,
      review TEXT NOT NULL,receipts TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS delivery_continuity(streamId TEXT PRIMARY KEY,throughSeq INTEGER NOT NULL,
      eventId TEXT UNIQUE NOT NULL REFERENCES facts(eventId),skipped INTEGER NOT NULL CHECK(skipped>0 AND skipped<throughSeq),
      proof TEXT NOT NULL) STRICT`);
  const key = d => [d.eventId,d.consumerId,d.recipientRef,d.purpose];
  const where = 'eventId=? AND consumerId=? AND recipientRef=? AND purpose=?';
  const isPublicEnv = e => ['environment.applied', 'environment.expired', 'object.changed'].includes(e.type) &&
    e.visibilityRef === 'public' && e.personaId == null;
  const isPublicRoomSession = (sessionId, bindingVersion) =>
    typeof sessionId === 'string' && sessionId.length > 0 &&
    Number.isSafeInteger(bindingVersion) && bindingVersion > 0 &&
    sessionId === sessionKey({
      channelPluginId: 'ema-town', accountRef: 'local', ownerId: 'owner',
      scope: 'public', senderRef: 'owner', externalConversationRef: 'public',
      audienceRef: 'members', bindingVersion,
    });
  const isPublicRoomEvent = e => e.publicRoom === true && e.type === 'message.received' &&
    e.turnId === '' && isPublicRoomSession(e.sessionId, e.bindingVersion);
  const isWorldShared = e => e.worldShared === true &&
    (['social.spoken', 'invitation.changed'].includes(e.type) ||
      (['activity.started', 'activity.ended'].includes(e.type) && e.visible?.action === 'joint'));
  function publish(e,views=[{recipientRef:e.personaId,purpose:'memory',visible:e.visible}]) {
    if (!db.isTransaction || e.worldInstanceId !== worldInstanceId || !Array.isArray(views) ||
        (!views.length && !isPublicEnv(e))) throw Error('INVALID_FACT');
    const stream = e.streamId ?? e.eventId;
    const sequence = e.seq ?? 1;
    if (!Number.isSafeInteger(sequence) || sequence<1) throw Error('INVALID_SEQUENCE');
    if(db.prepare('INSERT INTO facts VALUES(NULL,?,?,?,?,?,?,?,?,?,?)').run(e.eventId,e.receiptId,e.type,e.occurredAt,
      e.turnId,e.rootEventId,e.schemaVersion ?? 0,uid(),stream,sequence).changes!==1) throw Error('MISSING_FACT');
    const scoped = scopeOf ? scopeOf(e.turnId) : e;
    const binding = isWorldShared(e)
      ? (scoped ? { sessionId: '', bindingVersion: 0 } : null)
      : (scoped ?? (isPublicEnv(e) && e.sessionId == null && e.bindingVersion == null
        ? { sessionId: '', bindingVersion: 0 }
        : (isPublicRoomEvent(e) ? { sessionId: e.sessionId, bindingVersion: e.bindingVersion } : null)));
    if (!binding) throw Error('MISSING_SCOPE');
    if(db.prepare('INSERT INTO fact_scope VALUES(?,?,?)').run(e.eventId,binding.sessionId??'',binding.bindingVersion??0).changes!==1) throw Error('MISSING_SCOPE');
    for (const v of views) {
      const p = person(v.recipientRef);
      if (!p?.enabled || !['memory','view'].includes(v.purpose)) throw Error('INVALID_AUDIENCE');
      const visible = frozenView(v.visible);
      personal?.freeze(e.eventId,v.recipientRef,v.purpose);
      if(db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
        VALUES(?,'personal',?,?,?,?)`).run(e.eventId,v.recipientRef,v.purpose,p.permissionVersion,visible).changes!==1) throw Error('MISSING_DELIVERY');
    }
    if (e.type==='plan.changed' && e.streamId && e.seq) {
      db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
        VALUES(?,'schedule',?,'due',0,?)`).run(e.eventId,worldInstanceId,JSON.stringify({itemId:stream,revision:sequence}));
    }
  }
  // R20-04: only the isolated command ledger can attest a turn-less speech.
  // Bind the receipt and frozen audience to the fact, not to today's scene.
  function residentSpeech(eventId) {
    if (residentLab!==true || !eventId) return null;
    const s=db.prepare(`SELECT s.*,r.subject,r.requestId,r.fingerprint,r.result,r.evidence
      FROM social_speeches s JOIN player_receipts r USING(eventId,receiptId) JOIN ema_store w
      WHERE s.eventId=? AND w.singleton=1 AND w.project_id='ema-resident-lab' AND w.world_instance_id=?
        AND r.kind='say' AND r.tick=s.occurredAt AND s.isolatedZone IS NULL AND s.soundproofed=0`).get(eventId,worldInstanceId);
    if (!s) return null;
    let e;
    try {
      if (JSON.parse(s.result)?.status!=='committed') return null;
      e=JSON.parse(s.evidence);
    } catch {return null;}
    const {speakerId,placeId,targetId,text,receiptId,occurredAt}=s;
    if (!targetId || !text.trim() || e?.actorId!==speakerId || e.origin!==placeId || e.action?.kind!=='say' ||
        e.action.id!==targetId || !e.action.revision || !e.placeName || !e.lease || !Number.isSafeInteger(e.atMs) || e.atMs<0 ||
        ![e.generation,e.position].every(n=>Number.isSafeInteger(n) && n>0) ||
        e.speechHash!==digest([speakerId,targetId,placeId,text,eventId,receiptId,occurredAt])) return null;
    const listeners=db.prepare(`SELECT h.*,p.runtimeGeneration,p.listenerRevision FROM social_hearing h
      LEFT JOIN player_hearing_pending p USING(eventId,listenerId) WHERE h.eventId=? ORDER BY listenerId LIMIT ?`)
      .all(eventId,worldLimit+1);
    if (listeners.length>worldLimit || !listeners.some(l=>l.listenerId===targetId) ||
        listeners.some(l=>l.listenerPlace!==placeId || !l.runtimeGeneration || !l.listenerRevision)) return null;
    return {...s,e,listeners,visibilityRef:'resident:'+digest([worldInstanceId,s,listeners])};
  }
  const heard=(s,l)=>JSON.stringify({status:'heard',speaker:'居民',place:s.e.placeName,
    text:l.muffled?'（没听清）':s.text,muffled:!!l.muffled,directed:l.listenerId===s.targetId});
  const eligible=(l,p)=>p?.enabled===1 && p.permissionVersion===l.permissionVersion &&
    p.runtimeGeneration===l.runtimeGeneration && isResident(db,l.listenerId);
  // A resident gift is not a role utterance or a memory. Publish the one
  // recipient's view only from the joined command + transfer evidence.
  function giftSource(eventId){
    if(residentLab!==true)return null;
    const row=db.prepare(`SELECT x.*,r.evidence,r.subject FROM coast_exchange x
      JOIN player_receipts r USING(eventId,receiptId) JOIN player_binding b ON b.actorId=x.actorId AND b.subject=r.subject
      JOIN ema_store w ON w.project_id='ema-resident-lab' AND w.world_instance_id=?
      WHERE x.eventId=? AND x.peerId IS NOT NULL AND x.tick=r.tick AND r.kind='gift'
      AND json_extract(r.result,'$.status')='committed' AND json_extract(r.evidence,'$.actorId')=x.actorId
      AND json_extract(r.evidence,'$.origin')=x.place`).get(worldInstanceId,eventId);
    if(!row)return null;
    const message={offer:'居民向你提议赠送贝壳风铃。',accept:'居民已收下你的贝壳风铃。',
      decline:'居民谢绝了你的贝壳风铃。',withdraw:'居民已撤回赠送贝壳风铃的提议。'}[row.kind];
    if(!message)return null;
    return {...row,payload:JSON.stringify({action:'handoff',message}),visibility:'gift:'+digest([worldInstanceId,row])};
  }
  function publishGift(eventId){
    const gift=giftSource(eventId),p=gift && person(gift.peerId);
    if(!gift || !p?.enabled || !isResident(db,gift.peerId))throw Error('INVALID_RESIDENT_SOURCE');
    if(!db.prepare(`INSERT INTO facts VALUES(NULL,?,?,'resident.handoff',?,'',?,1,?,?,1)`)
      .run(eventId,gift.receiptId,gift.tick,eventId,gift.visibility,eventId).changes)throw Error('MISSING_FACT');
    if(!db.prepare("INSERT INTO fact_scope VALUES(?,'',0)").run(eventId).changes)throw Error('MISSING_SCOPE');
    personal?.freeze(eventId,gift.peerId,'view');
    if(!db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
      VALUES(?,'personal',?,'view',?,?)`).run(eventId,gift.peerId,p.permissionVersion,gift.payload).changes)throw Error('MISSING_DELIVERY');
  }
  function publishResident(eventId,kind) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if(kind==='gift')return publishGift(eventId);
    const s=residentSpeech(eventId);
    const at=now();
    if (!s || s.e.atMs>at || !db.prepare(`SELECT 1 FROM player_binding b JOIN world_actors a ON a.id=b.actorId
        JOIN world_places p ON p.id=a.place JOIN world_clock c
        WHERE b.subject=? AND b.actorId=? AND b.generation=? AND b.lease=? AND b.expires>?
          AND a.revision=? AND a.place=? AND p.name=? AND c.singleton=1 AND c.tick=?
          AND NOT EXISTS(SELECT 1 FROM player_travel WHERE actorId=b.actorId)
          AND NOT EXISTS(SELECT 1 FROM people WHERE personaId=b.actorId)`)
      .get(s.subject,s.speakerId,s.e.generation,s.e.lease,at,s.e.position,s.placeId,s.e.placeName,s.occurredAt))
      throw Error('INVALID_RESIDENT_SOURCE');
    if (!db.prepare(`INSERT INTO facts VALUES(NULL,?,?,'social.spoken',?,'',?,1,?,?,1)`)
      .run(eventId,s.receiptId,s.occurredAt,eventId,s.visibilityRef,eventId).changes) throw Error('MISSING_FACT');
    if (!db.prepare("INSERT INTO fact_scope VALUES(?,'',0)").run(eventId).changes) throw Error('MISSING_SCOPE');
    for (const l of s.listeners) {
      if (!eligible(l,person(l.listenerId)) || !db.prepare(`SELECT 1 FROM world_actors a JOIN world_place_meta m ON m.placeId=a.place
        WHERE a.id=? AND a.place=? AND a.revision=? AND m.acoustic=? AND m.isPrivate=0 AND m.isolatedZone IS NULL`)
        .get(l.listenerId,l.listenerPlace,l.listenerRevision,l.muffled?'muffled':'open')) throw Error('INVALID_AUDIENCE');
      personal?.freeze(eventId,l.listenerId,'memory');
      if (!db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
        VALUES(?,'personal',?,'memory',?,?)`).run(eventId,l.listenerId,l.permissionVersion,heard(s,l)).changes) throw Error('MISSING_DELIVERY');
    }
  }
  function residentView(row,binding) {
    if (row.kind!=='social.spoken' || row.turnId!=='' || row.schemaVersion!==1 || row.rootEventId!==row.eventId ||
        row.streamId!==row.eventId || row.streamSeq!==1 || row.consumerId!=='personal' || row.purpose!=='memory' ||
        binding?.sessionId!=='' || binding.bindingVersion!==0) return null;
    const s=residentSpeech(row.eventId),l=s?.listeners.find(l=>l.listenerId===row.recipientRef);
    if (!l || s.visibilityRef!==row.visibilityRef || s.receiptId!==row.receiptId || s.occurredAt!==row.occurredAt ||
        l.permissionVersion!==row.permissionVersion || heard(s,l)!==row.payload) return null;
    return {s,l};
  }
  function confirmedResident(eventId,listenerId) {
    if (residentLab!==true || typeof eventId!=='string' || typeof listenerId!=='string') return null;
    const row=db.prepare(`SELECT o.*,f.*,b.sessionId,b.bindingVersion FROM outbox o JOIN facts f USING(eventId)
      JOIN fact_scope b USING(eventId) JOIN inbox i USING(eventId,consumerId,recipientRef,purpose) JOIN experiences x USING(commitRef)
      WHERE o.eventId=? AND o.recipientRef=? AND o.consumerId='personal' AND o.purpose='memory' AND o.state='confirmed'
        AND i.filtered=0 AND i.cursor=f.seq AND x.personaId=o.recipientRef AND x.permissionVersion=o.permissionVersion
        AND x.source=f.kind AND x.description=o.payload`).get(eventId,listenerId);
    const view=row && residentView(row,row);
    if (!view || !eligible(view.l,person(listenerId))) return null;
    const {speakerId,placeId,targetId,e:{atMs,generation,position,lease}}=view.s;
    return {speakerId,placeId,targetId,atMs,generation,position,listenerRevision:view.l.listenerRevision,lease};
  }
  const failureKey=alias=>`json_array(${alias}.eventId,${alias}.consumerId,${alias}.recipientRef,${alias}.purpose)`;
  function batch(personaId=null,through=null) {
    // A gap is a durable wait for evidence. It consumes no attempt and
    // cannot fill a page with descendants of the same missing predecessor.
    const t=now();
    return db.prepare(`SELECT o.eventId,o.consumerId,o.recipientRef,o.purpose,o.deliveryVersion
      FROM outbox o JOIN facts f USING(eventId) LEFT JOIN delivery_claim c USING(eventId,consumerId,recipientRef,purpose)
      LEFT JOIN cleanup_failures b ON b.job='delivery' AND b.source=${failureKey('o')}
      WHERE o.state='pending' AND (? IS NULL OR (o.consumerId='personal' AND o.recipientRef=? AND f.seq<=?)) AND (c.untilMs IS NULL OR c.untilMs<=?) AND
        (b.source IS NULL OR (b.state='retry' AND b.retryAt<=?)) AND
        NOT EXISTS(SELECT 1 FROM facts p JOIN outbox prev USING(eventId)
          LEFT JOIN delivery_claim l USING(eventId,consumerId,recipientRef,purpose)
          LEFT JOIN cleanup_failures x ON x.job='delivery' AND x.source=${failureKey('prev')}
          WHERE p.streamId=f.streamId AND p.streamSeq<f.streamSeq AND prev.state='pending'
            AND prev.consumerId=o.consumerId AND prev.recipientRef=o.recipientRef AND prev.purpose=o.purpose
            AND (l.untilMs>? OR x.state='NEEDS_ATTENTION' OR x.retryAt>?)) AND
        (f.streamSeq=1 OR f.streamSeq-1=(SELECT count(*) FROM facts p WHERE p.streamId=f.streamId AND p.streamSeq<f.streamSeq)
          +${publishedOffset(db)})
      ORDER BY (SELECT min(k.seq) FROM facts k WHERE k.streamId=f.streamId),f.streamSeq,o.rowid LIMIT 32`).all(personaId,personaId,through,t,t,t,t);
  }
  const lease=d=>db.prepare(`SELECT * FROM delivery_claim WHERE ${where}`).get(...key(d));
  const validLease=(c,d)=>c ? c.token===d.token && c.version===d.deliveryVersion && c.untilMs>now() : !d.token;
  function claim(d) {
    return tx(()=>guardedLocal(db,'delivery',JSON.stringify(key(d)),now(),()=>{
      const t=now(),prior=lease(d);
      if (prior && prior.untilMs>t) return null;
      const token=uid(),v=d.deliveryVersion;
      const row=db.prepare(`UPDATE outbox SET deliveryVersion=deliveryVersion+1,attempts=attempts+?,
        state=CASE WHEN attempts+?>=3 THEN 'NEEDS_ATTENTION' ELSE state END
        WHERE ${where} AND deliveryVersion=? AND state='pending' RETURNING state`)
        .get(+!!prior,+!!prior,...key(d),v);
      if (!row && db.prepare(`SELECT 1 FROM outbox WHERE ${where} AND deliveryVersion=? AND state='pending'`)
          .get(...key(d),v)) throw Error('CLAIM_NOT_COMMITTED');
      if (row?.state!=='pending') {
        if (row && prior) release({...d,token:prior.token});
        return null;
      }
      if (!db.prepare(`INSERT INTO delivery_claim VALUES(?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET
        version=excluded.version,token=excluded.token,untilMs=excluded.untilMs`).run(...key(d),v+1,token,t+3000).changes)
        throw Error('CLAIM_NOT_COMMITTED');
      return {...d,deliveryVersion:v+1,token};
    }));
  }
  function release(d) {
    return db.prepare(`DELETE FROM delivery_claim WHERE ${where} AND token=? AND version=?`)
      .run(...key(d),d.token,d.deliveryVersion).changes;
  }
  const consume=d=>tx(()=>consumeInTransaction(d));
  function consumeInTransaction(d,reviewed=false) {
      const row = db.prepare(`SELECT * FROM outbox JOIN facts USING(eventId) WHERE ${where}`).get(...key(d));
      if (!row || !validLease(lease(d),d) || row.deliveryVersion !== d.deliveryVersion || row.state === 'NEEDS_ATTENTION') return null;
      const ack = {eventId:d.eventId,consumerId:d.consumerId,recipientRef:d.recipientRef,purpose:d.purpose,
        deliveryVersion:d.deliveryVersion,cursor:row.seq,...(d.token && {token:d.token})};
      const binding=db.prepare('SELECT sessionId,bindingVersion FROM fact_scope WHERE eventId=?').get(d.eventId);
      const resident=row.visibilityRef.startsWith('resident:') || (row.kind==='social.spoken' && row.turnId==='');
      const gift=row.kind==='resident.handoff' && giftSource(row.eventId);
      if((row.kind==='resident.handoff' || row.visibilityRef.startsWith('gift:')) && (!gift || row.turnId!=='' ||
          row.purpose!=='view' || row.consumerId!=='personal' || row.schemaVersion!==1 || row.receiptId!==gift.receiptId ||
          row.rootEventId!==gift.eventId || row.streamId!==gift.eventId || row.streamSeq!==1 || row.occurredAt!==gift.tick ||
          binding?.sessionId!=='' || binding.bindingVersion!==0 || row.recipientRef!==gift.peerId ||
          row.payload!==gift.payload || row.visibilityRef!==gift.visibility))throw Error('INVALID_RESIDENT_SOURCE');
      const hearing=resident && residentView(row,binding);
      if (resident && !hearing) {
        db.prepare(`UPDATE outbox SET state='NEEDS_ATTENTION' WHERE ${where}`).run(...key(d));
        return null;
      }
      const known = db.prepare(`SELECT commitRef FROM inbox WHERE ${where}`).get(...key(d));
      if (known) return {...ack,commitRef:known.commitRef};
      const prior = db.prepare(`SELECT count(*) n FROM facts WHERE streamId=? AND streamSeq<? AND schemaVersion=1`)
        .get(row.streamId,row.streamSeq);
      // A verified legacy prefix accounts only for its own physical revisions.
      // Later gaps, unknown schemas and outstanding recipients still block.
      const offset=prior.n===row.streamSeq-1?0:db.prepare(`SELECT ${publishedOffset(db)} skipped FROM facts f WHERE f.eventId=?`).get(d.eventId).skipped;
      const complete=prior.n+offset===row.streamSeq-1;
      const gap = db.prepare(`SELECT o.state FROM facts f JOIN outbox o USING(eventId) WHERE f.streamId=? AND f.streamSeq<?
        AND consumerId=? AND recipientRef=? AND purpose=? AND state!='confirmed' ORDER BY f.streamSeq LIMIT 1`)
        .get(row.streamId,row.streamSeq,d.consumerId,d.recipientRef,d.purpose);
      if (gap?.state === 'pending' && row.schemaVersion === 1 && complete) return null;
      if (!reviewed && !complete && !db.prepare(`SELECT 1 FROM facts WHERE streamId=? AND streamSeq<? AND schemaVersion<>1`)
          .get(row.streamId,row.streamSeq)) return null;
      if (row.schemaVersion !== 1 || (!reviewed && !complete) || gap) {
        db.prepare(`UPDATE outbox SET state='NEEDS_ATTENTION' WHERE ${where}`).run(...key(d));
        return null;
      }
      if (row.consumerId==='world-map') {
        const b=construction(db,worldInstanceId,row.eventId);
        if (row.kind!=='construction.created' || row.purpose!=='view' || row.recipientRef!==worldInstanceId ||
            row.turnId!=='' || row.permissionVersion!==0 || row.rootEventId!==b.root || row.receiptId!==b.receiptId ||
            row.occurredAt!==b.at || binding?.sessionId!=='' || binding.bindingVersion!==0) throw Error('INVALID_MANAGEMENT_SOURCE');
        const commitRef=uid();
        db.prepare('INSERT INTO inbox VALUES(?,?,?,?,?,?,0)').run(...key(d),commitRef,row.seq);
        return {...ack,commitRef};
      }
      const source=scopeOf?.(row.turnId);
      const passage=!source && row.turnId==='' && ['resident.departed','resident.arrived'].includes(row.kind) &&
        binding?.sessionId==='' && binding.bindingVersion===0 &&
        db.prepare(`SELECT 1 FROM town_passages WHERE receipt=? AND eventId=? AND tick=? AND kind=? AND rootEventId=?`)
          .get(row.receiptId,row.eventId,row.occurredAt,row.kind,row.rootEventId);
      const envPublic=!source && ['environment.applied','environment.expired','object.changed'].includes(row.kind) &&
        binding?.sessionId==='' && binding?.bindingVersion===0;
      const roomPublic=!source && row.kind==='message.received' && row.turnId==='' &&
        isPublicRoomSession(binding?.sessionId, binding?.bindingVersion);
      const worldShared = !!source && binding?.sessionId === '' && binding?.bindingVersion === 0 &&
        (['social.spoken', 'invitation.changed'].includes(row.kind) ||
          (['activity.started', 'activity.ended'].includes(row.kind) && JSON.parse(row.payload)?.action === 'joint'));
      if (!binding || (scopeOf && !gift && !hearing && !passage && !envPublic && !roomPublic && !worldShared && (!source || (source.sessionId??'')!==binding.sessionId ||
          (source.bindingVersion??0)!==binding.bindingVersion))) {
        db.prepare(`UPDATE outbox SET state='NEEDS_ATTENTION' WHERE ${where}`).run(...key(d));
        return null;
      }
      if (row.consumerId==='schedule') {
        const {itemId,revision}=JSON.parse(row.payload);
        if (row.kind!=='plan.changed' || row.recipientRef!==worldInstanceId || row.permissionVersion!==0 ||
            row.purpose!=='due' || row.streamId!==itemId || row.streamSeq!==revision) throw Error('INVALID_SCHEDULE');
        schedule.project(itemId,revision);
        const commitRef=uid();
        db.prepare('INSERT INTO inbox VALUES(?,?,?,?,?,?,0)').run(...key(d),commitRef,row.seq);
        return {...ack,commitRef};
      }
      if (row.consumerId!=='personal' || !['view','memory'].includes(row.purpose)) throw Error('INVALID_AUDIENCE');
      const p = person(d.recipientRef);
      const filtered = hearing ? !eligible(hearing.l,p) : !p?.enabled || p.permissionVersion !== row.permissionVersion;
      const commitRef = uid();
      db.prepare('INSERT INTO inbox VALUES(?,?,?,?,?,?,?)').run(...key(d),commitRef,row.seq,+filtered);
      if (filtered) db.prepare('INSERT INTO delivery_filter VALUES(?,?)').run(commitRef,!p?.enabled?'DISABLED':'STALE_PERMISSION');
      if (!filtered && d.purpose === 'memory') db.prepare('INSERT INTO experiences VALUES(?,?,?,?,?)')
        .run(commitRef,d.recipientRef,p.permissionVersion,row.kind,row.payload);
      const delivery=personal?.delivery({...row,commitRef},filtered);
      if (!filtered && d.purpose==='memory' && ingest) {
        ingest({...(binding.sessionId && binding),personaId:d.recipientRef,permissionVersion:p.permissionVersion,eventId:d.eventId,
          commitRef,source:row.kind,occurredAt:row.occurredAt,description:JSON.parse(row.payload),...(delivery && {delivery})});
      }
      return {...ack,commitRef};
  }
  const confirm=d=>tx(()=>!personal || d.consumerId!=='personal' || personal.acknowledged(d)?confirmInTransaction(d):false);
  function confirmInTransaction(d) {
      if (!validLease(lease(d),d)) return false;
      const ok=!!db.prepare(`UPDATE outbox SET state='confirmed' WHERE ${where} AND state<>'NEEDS_ATTENTION' AND deliveryVersion=?
      AND EXISTS (SELECT 1 FROM inbox WHERE ${where} AND commitRef=? AND cursor=?)`)
      .run(...key(d),d.deliveryVersion,...key(d),d.commitRef,d.cursor).changes;
      if (ok && d.token) release(d);
      return ok;
  }
  function renew(d) {
    return tx(() => !lease(d) && !!db.prepare(`UPDATE outbox SET deliveryVersion=deliveryVersion+1 WHERE ${where}
      AND state='pending' AND deliveryVersion=?`).run(...key(d),d.deliveryVersion).changes);
  }
  function drain(personaId=null,through=null) {
    const pending = batch(personaId,through);
    for (const item of pending) {
      const d=claim(item);
      if (!d) continue;
      try {
        const ack = consume(d);
        if (!ack) tx(()=>release(d));
        if (ack && !confirm(ack)) throw Error('ACK_NOT_COMMITTED');
      } catch {
        tx(()=>guardedLocal(db,'delivery',JSON.stringify(key(d)),now(),()=>{
          if (!release(d)) return;
          if (!db.prepare(`UPDATE outbox SET attempts=attempts+1,
          state=CASE WHEN attempts>=2 THEN 'NEEDS_ATTENTION' ELSE state END
          WHERE ${where} AND state='pending' AND deliveryVersion=?`).run(...key(d),d.deliveryVersion).changes)
            throw Error('UNRECORDED_ATTEMPT');
        },1));
      }
    }
    return pending.length;
  }
  // D11/W17. Only already committed personal effects are recoverable here.
  // Keep their original keys and permissions. Never re-run ingest or a wake.
  function repairExperiences(personaId) {
    return tx(()=>{
      const p=person(personaId);
      if (!p?.enabled) return 0;
      const rows=db.prepare(`SELECT i.commitRef,o.permissionVersion,f.kind,o.payload FROM inbox i
        JOIN outbox o USING(eventId,consumerId,recipientRef,purpose) JOIN facts f USING(eventId)
        JOIN fact_scope s USING(eventId) LEFT JOIN experiences x ON x.commitRef=i.commitRef
        WHERE i.recipientRef=? AND i.consumerId='personal' AND i.purpose='memory' AND i.filtered=0
          AND o.permissionVersion=? AND o.state='confirmed' AND s.sessionId='' AND s.bindingVersion=0
          AND x.commitRef IS NULL AND f.schemaVersion=1 ORDER BY f.streamId,f.streamSeq LIMIT 32`)
        .all(personaId,p.permissionVersion);
      for(const r of rows) db.prepare('INSERT INTO experiences VALUES(?,?,?,?,?)')
        .run(r.commitRef,personaId,r.permissionVersion,r.kind,r.payload);
      return rows.length;
    });
  }
  function memories(personaId) {
    const p = person(personaId);
    if (!p?.enabled) return [];
    return db.prepare(`SELECT e.source,e.description,f.occurredAt,f.eventId FROM experiences e JOIN inbox i USING(commitRef)
      JOIN outbox o USING(eventId,consumerId,recipientRef,purpose) JOIN facts f USING(eventId) JOIN fact_scope s USING(eventId)
      WHERE s.sessionId='' AND s.bindingVersion=0 AND i.filtered=0 AND i.cursor=f.seq
        AND o.consumerId='personal' AND o.purpose='memory' AND o.recipientRef=e.personaId AND o.permissionVersion=e.permissionVersion
        AND e.personaId=? AND e.permissionVersion=? AND e.source=f.kind AND e.description=o.payload
      ORDER BY f.occurredAt DESC,f.streamSeq DESC,f.seq DESC LIMIT 8`)
      .all(personaId,p.permissionVersion).map(r => ({...r,description:JSON.parse(r.description)}));
  }
  function residentFact({receipt,eventId,kind,tick,rootEventId},views) {
    if (!db.isTransaction || !['resident.departed','resident.arrived'].includes(kind)) throw Error('INVALID_MANAGEMENT_SOURCE');
    db.prepare(`INSERT INTO facts VALUES(NULL,?,?,?,?,'',?,1,?,?,1)`).run(eventId,receipt,kind,tick,rootEventId,uid(),eventId);
    db.prepare("INSERT INTO fact_scope VALUES(?,'',0)").run(eventId);
    for (const {recipientRef,visible} of views) {
      const p=person(recipientRef);
      if (p?.enabled) personal?.freeze(eventId,recipientRef,'memory');
      if (p?.enabled) db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
        VALUES(?,'personal',?,'memory',?,?)`).run(eventId,recipientRef,p.permissionVersion,JSON.stringify(visible));
    }
    return db.prepare('SELECT seq FROM facts WHERE eventId=?').get(eventId).seq;
  }
  function preflight(id) {
    // Check terminal receipts even if there is a page of ordinary work ahead
    // of them. No authority or target binding has changed at this point.
    try {
      const unsafe=db.prepare(`SELECT 1 FROM outbox o JOIN facts f USING(eventId)
        LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
        LEFT JOIN fact_scope s USING(eventId) LEFT JOIN cleanup_failures x ON x.job='delivery' AND x.source=${failureKey('o')}
        WHERE o.consumerId='personal' AND o.recipientRef=? AND
        ((o.state='confirmed' AND (i.commitRef IS NULL OR i.cursor!=f.seq)) OR
         (o.state!='confirmed' AND (s.eventId IS NULL OR f.schemaVersion!=1 OR x.state='NEEDS_ATTENTION' OR
           EXISTS(SELECT 1 FROM facts z WHERE z.streamId=f.streamId AND z.streamSeq<f.streamSeq AND z.schemaVersion!=1)))) LIMIT 1`).get(id);
      if (unsafe) return false;
      reviewPassage(db,worldInstanceId,id,Number.MAX_SAFE_INTEGER,null,scopeOf,true);
      return true;
    } catch {return false;}
  }
  const pendingReview=(id,seq,transferId)=>personal && db.prepare('SELECT * FROM delivery_review_ack WHERE transferId=? AND personaId=? AND cutoff=?').get(transferId,id,seq);
  function review(id,seq,transferId) {
    const known=pendingReview(id,seq,transferId);
    if (known) return JSON.parse(known.review);
    return sourcePlan(db,worldInstanceId,id,seq,transferId,scopeOf)?.review;
  }
  function cutoff(id,seq,transferId,proof) {
    const left=db.prepare(`SELECT 1 FROM outbox o JOIN facts f USING(eventId)
      LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
      WHERE o.consumerId='personal' AND o.recipientRef=? AND f.seq<=?
        AND (o.state!='confirmed' OR i.commitRef IS NULL OR i.cursor!=f.seq) LIMIT 1`);
    const saved=pendingReview(id,seq,transferId);
    if (saved && proof===undefined) return false;
    if (proof!==undefined) {
      // Recheck inside the sole writer transaction. Bump the delivery fence,
      // keep the old attempt count, and roll back the full page on any failure.
      let validated=false;const pending=[];
      try {tx(()=>{
        if (saved) {
          if (JSON.parse(saved.review).proof!==proof) throw Error('STALE_VERSION');
          pending.push(...JSON.parse(saved.receipts));validated=true;return;
        }
        const plan=sourcePlan(db,worldInstanceId,id,seq,transferId,scopeOf);
        if (!plan || plan.review.proof!==proof || !ingest || !scopeOf) throw Error('NEEDS_ATTENTION');
        validated=true;
        for (let offset=0;offset<plan.rows.length;offset+=32) for (const d of plan.rows.slice(offset,offset+32)) {
          const changed=db.prepare(`UPDATE outbox SET state='pending',deliveryVersion=deliveryVersion+1
            WHERE ${where} AND state=? AND deliveryVersion=? AND attempts=?`)
            .run(...key(d),d.state,d.deliveryVersion,d.attempts);
          if (changed.changes!==1) throw Error('STALE_VERSION');
          const ack=consumeInTransaction({...d,deliveryVersion:d.deliveryVersion+1},true);
          if (!ack) throw Error('NEEDS_ATTENTION');
          if (personal) pending.push(ack);
          else if (!confirmInTransaction(ack)) throw Error('NEEDS_ATTENTION');
          if (d.kind!=='perception.local') {
            const n=db.prepare('SELECT count(*) n FROM facts WHERE streamId=? AND streamSeq<=?').get(d.streamId,d.streamSeq).n;
            if (n>=d.streamSeq) throw Error('NEEDS_ATTENTION');
            db.prepare(`INSERT INTO delivery_continuity VALUES(?,?,?,?,?) ON CONFLICT(streamId) DO UPDATE SET
              throughSeq=excluded.throughSeq,eventId=excluded.eventId,skipped=excluded.skipped,proof=excluded.proof
              WHERE throughSeq<excluded.throughSeq`).run(d.streamId,d.streamSeq,d.eventId,d.streamSeq-n,proof);
          }
        }
        if (pending.length) db.prepare('INSERT INTO delivery_review_ack VALUES(?,?,?,?,?)')
          .run(transferId,id,seq,JSON.stringify(plan.review),JSON.stringify(pending));
      });
      if (pending.length) tx(()=>{
        for (const ack of pending) if (!personal.acknowledged(ack) || !confirmInTransaction(ack)) throw Error('NEEDS_ATTENTION');
        db.prepare('DELETE FROM delivery_review_ack WHERE transferId=?').run(transferId);
      });
      } catch (error) {
        // A stored page retries only its exact receipts, never its effects.
        if (validated && !db.isTransaction && review(id,seq,transferId)?.proof===proof) throw Error('PENDING_DELIVERY');
        throw error;
      }
    } else for (let n=0;n<4 && left.get(id,seq);n++) if (!drain(id,seq)) break;
    return !left.get(id,seq);
  }
  return {residentFact,publishResident,confirmedResident,cutoff,review,preflight,publish,batch,claim,consume,confirm,renew,drain,memories,repairExperiences};
}
