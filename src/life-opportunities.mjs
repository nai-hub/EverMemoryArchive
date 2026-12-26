import {residentSQL} from './residents.mjs';
import {randomUUID as uid} from 'node:crypto';
import {guardedLocal} from './cleanup.mjs';
import {canDeriveTurn,digest,id} from './runtime.mjs';

const policy=Object.freeze({version:1,ttlMs:60000,batch:32,attach:3,sources:8});
const outcomes=new Set(['considered','refused','silent','resource_denied','call_failed']);
const terminal=new Set(['resolved','expired','revoked','withdrawn']);
const levels=new Set(['low','moderate','high']);
const blockedReasons=new Set(['NOISE','TOO_DARK','NOT_AVAILABLE']);
const supportedKinds=new Set(['body.changed','item.consumed','object.changed','activity.progressed','activity.paused',
  'activity.ended','plan.changed','invitation.changed']);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const text=(v,max=128)=>typeof v==='string'&&!!v.trim()&&v.length<=max&&v.isWellFormed()&&!v.includes('\0');
const canonicalScope=({sessionId,bindingVersion})=>({sessionId:sessionId||'',bindingVersion:bindingVersion||0});
const sameScope=(a,b)=>a.sessionId===b.sessionId&&a.bindingVersion===b.bindingVersion;

// A local clock hint, not a trait. Two recent, separate long sleeps with
// similar actual wake times can shift the quiet window. A nap or an
// interrupted sleep is not evidence; a contrary long sleep resets the hint.
export function personalWakeHour(db,personaId,tick) {
  const rows=db.prepare(`SELECT a.since FROM mat_activities a JOIN people p USING(personaId,permissionVersion,runtimeGeneration)
    JOIN mat_grants g USING(activityId,generation) JOIN native_calls n ON n.turnId=g.turnId AND n.receiptId=g.sourceReceipt
    WHERE a.personaId=? AND a.action='sleep' AND a.status='completed' AND a.stage='awake'
      AND a.progress=a.total AND a.progress>=4*3600 AND a.since BETWEEN ? AND ? AND n.state='returned'
    ORDER BY a.rowid DESC LIMIT 2`).all(personaId,tick-7*86400,tick);
  if (rows.length<2 || rows[0].since-rows[1].since<18*3600) return;
  const [latest,previous]=rows.map(r=>new Date(r.since*1000).getHours());
  const distance=Math.abs(latest-previous);
  if (Math.min(distance,24-distance)<=1) return latest;
}

// Only retime the existing idle slot. No new signal, plan, or derived
// task. A scheduled reminder is exclusively owned by its original root.
export function wakePoint(db,personaId,tick,personal) {
  return db.prepare(`SELECT i.* FROM intentions i JOIN people p USING(personaId,permissionVersion)
    JOIN intent_scope USING(intentId) JOIN world_calls w ON w.receipt_id=i.receiptId
    JOIN native_calls n ON n.turnId=json_extract(w.origin,'$.turnId') AND n.receiptId=i.receiptId
    JOIN turns t ON t.turnId=n.turnId AND t.personaId=i.personaId
    JOIN stimuli s ON s.wakeId=t.wakeId AND s.runtimeGeneration=p.runtimeGeneration AND s.permissionVersion=p.permissionVersion
    WHERE i.personaId=? AND i.active=1 AND i.scope='personal' AND n.state='returned'
      AND (i.expiresAt IS NULL OR i.expiresAt>?) AND i.reconsiderAt>=(
        SELECT f.occurredAt FROM mat_activities a JOIN mat_grants g USING(activityId,generation)
          JOIN facts f ON f.streamId=a.activityId AND f.streamSeq=1 AND f.receiptId=g.sourceReceipt AND f.turnId=g.turnId AND f.kind='activity.started'
        WHERE a.personaId=i.personaId
          AND a.permissionVersion=p.permissionVersion AND a.runtimeGeneration=p.runtimeGeneration
          AND a.action='sleep' AND a.status='completed' AND a.stage='awake' ORDER BY a.rowid DESC LIMIT 1)
      AND NOT EXISTS(SELECT 1 FROM calendars c JOIN appointments a USING(planId) WHERE c.personaId=i.personaId
        AND json_extract(a.goal,'$.intentId')=i.intentId AND json_extract(a.goal,'$.revision')=i.revision)
    ORDER BY i.reconsiderAt LIMIT 32`).all(personaId,tick).find(i=>!personal || personal.localIntent(i))?.reconsiderAt;
}

// G13 / I02. This module only projects already confirmed I08 facts into
// bounded opportunities. Only an explicit scheduler pass may request an I02
// child. The runtime owns stimuli and turns, and I04 owns every attempt.
export function lifeOpportunities({db,tx,now,clock,person,worldInstanceId,eligiblePlan}) {
  if (!db || ![tx,now,clock,person].every(v=>typeof v==='function') || !text(worldInstanceId)) {
    throw TypeError('life opportunity dependencies');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS life_opportunities(
    opportunityId TEXT PRIMARY KEY,
    groupKey TEXT UNIQUE NOT NULL,
    worldInstanceId TEXT NOT NULL,
    personaId TEXT NOT NULL,
    permissionVersion INTEGER NOT NULL,
    runtimeGeneration INTEGER NOT NULL,
    rootEventId TEXT NOT NULL,
    sourceTurnId TEXT NOT NULL,
    rootDeadline INTEGER NOT NULL,
    sessionId TEXT NOT NULL,
    bindingVersion INTEGER NOT NULL,
    createdAtMs INTEGER NOT NULL,
    deadlineMs INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','attached','resolved','expired','revoked','withdrawn')),
    attachedTurnId TEXT,
    terminalReason TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS life_opportunity_pending ON life_opportunities(state,deadlineMs,personaId);
  CREATE TABLE IF NOT EXISTS life_dispatch(
    opportunityId TEXT PRIMARY KEY REFERENCES life_opportunities, wakeId TEXT UNIQUE,
    turnId TEXT UNIQUE, result TEXT NOT NULL, sentAt INTEGER NOT NULL) STRICT;
  CREATE INDEX IF NOT EXISTS life_dispatch_time ON life_dispatch(sentAt);
  CREATE TABLE IF NOT EXISTS life_opportunity_sources(
    worldInstanceId TEXT NOT NULL,
    eventId TEXT NOT NULL,
    personaId TEXT NOT NULL,
    factSeq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    occurredAt INTEGER NOT NULL,
    reasonClass TEXT,
    disposition TEXT NOT NULL,
    opportunityId TEXT REFERENCES life_opportunities,
    detail TEXT NOT NULL,
    recordedAtMs INTEGER NOT NULL,
    replays INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(worldInstanceId,eventId,personaId)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS life_opportunity_source_opp ON life_opportunity_sources(opportunityId,factSeq);
  CREATE TABLE IF NOT EXISTS life_body_observations(
    worldInstanceId TEXT NOT NULL,
    personaId TEXT NOT NULL,
    permissionVersion INTEGER NOT NULL,
    sessionId TEXT NOT NULL,
    bindingVersion INTEGER NOT NULL,
    factSeq INTEGER NOT NULL,
    eventId TEXT NOT NULL,
    occurredAt INTEGER NOT NULL,
    levels TEXT NOT NULL,
    PRIMARY KEY(worldInstanceId,personaId,permissionVersion,sessionId,bindingVersion)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS life_opportunity_outcomes(
    opportunityId TEXT PRIMARY KEY REFERENCES life_opportunities,
    turnId TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('considered','refused','silent','resource_denied','call_failed')),
    recordedAtMs INTEGER NOT NULL
  ) STRICT;`);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const write=fn=>db.isTransaction?fn():tx(fn);

  function scopeProof(row) {
    const wake={wakeId:row.wakeId,sessionId:row.wakeSession,bindingVersion:row.wakeBinding,reminderId:row.reminderId};
    return row.scopeProof===digest(wake);
  }
  function source(eventId,personaId) {
    return get(`SELECT f.seq factSeq,f.eventId,f.receiptId,f.kind,f.occurredAt,f.turnId,f.rootEventId,f.schemaVersion,
      fs.sessionId factSession,fs.bindingVersion factBinding,o.payload,o.permissionVersion deliveryPermission,
      i.filtered,i.cursor,i.commitRef,x.permissionVersion experiencePermission,x.source experienceSource,x.description experiencePayload,
      t.personaId turnPersona,t.rootEventId turnRoot,t.rootDeadline,t.state turnState,t.wakeId,
      s.permissionVersion sourcePermission,s.runtimeGeneration sourceGeneration,
      w.sessionId wakeSession,w.bindingVersion wakeBinding,w.reminderId,pf.proof scopeProof
      FROM facts f JOIN fact_scope fs USING(eventId)
      JOIN outbox o ON o.eventId=f.eventId AND o.consumerId='personal' AND o.recipientRef=?
        AND o.purpose='memory' AND o.state='confirmed'
      JOIN inbox i ON i.eventId=o.eventId AND i.consumerId=o.consumerId AND i.recipientRef=o.recipientRef
        AND i.purpose=o.purpose AND i.filtered=0 AND i.cursor=f.seq
      JOIN experiences x ON x.commitRef=i.commitRef AND x.personaId=o.recipientRef
      JOIN turns t ON t.turnId=f.turnId JOIN stimuli s USING(wakeId)
      JOIN wake_scope w USING(wakeId) JOIN scope_proof pf USING(wakeId)
      WHERE f.eventId=?`,personaId,eventId);
  }
  function validSource(row,personaId) {
    if (!row || row.schemaVersion!==1 || row.rootEventId!==row.turnRoot ||
        row.experiencePermission!==row.deliveryPermission || row.experienceSource!==row.kind ||
        row.experiencePayload!==row.payload || !scopeProof(row)) return null;
    const factScope=canonicalScope({sessionId:row.factSession,bindingVersion:row.factBinding});
    const wakeScope=canonicalScope({sessionId:row.wakeSession,bindingVersion:row.wakeBinding});
    if (!sameScope(factScope,wakeScope)) {
      const worldShared=row.kind==='invitation.changed' && row.turnPersona!==personaId &&
        factScope.sessionId==='' && factScope.bindingVersion===0;
      if (!worldShared) return {row,scope:factScope,invalid:'scope_mismatch'};
    }
    return {row,scope:factScope};
  }
  function bodyChange(row,scope,payload,personaId,permissionVersion) {
    const body=payload.body;
    if (!object(body) || !['hunger','thirst','fatigue'].every(k=>levels.has(body[k]))) return null;
    const current=Object.fromEntries(['hunger','thirst','fatigue'].map(k=>[k,body[k]]));
    const old=get(`SELECT factSeq,levels FROM life_body_observations WHERE worldInstanceId=? AND personaId=?
      AND permissionVersion=? AND sessionId=? AND bindingVersion=?`,worldInstanceId,personaId,
      permissionVersion,scope.sessionId,scope.bindingVersion);
    if (old && row.factSeq<=old.factSeq) return {disposition:'stale_body',changes:[]};
    run(`INSERT INTO life_body_observations VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(
      worldInstanceId,personaId,permissionVersion,sessionId,bindingVersion) DO UPDATE SET
      factSeq=excluded.factSeq,eventId=excluded.eventId,occurredAt=excluded.occurredAt,levels=excluded.levels`,
    worldInstanceId,personaId,permissionVersion,scope.sessionId,scope.bindingVersion,row.factSeq,row.eventId,
    row.occurredAt,JSON.stringify(current));
    if (!old) return {disposition:'baseline',changes:[]};
    const previous=JSON.parse(old.levels), changes=[];
    for (const dimension of ['hunger','thirst','fatigue']) {
      if (previous[dimension]!==current[dimension] &&
          (previous[dimension]==='high' || current[dimension]==='high')) {
        changes.push({dimension,from:previous[dimension],to:current[dimension]});
      }
    }
    return {disposition:changes.length?'significant':'small_change',changes};
  }
  function classify(row,scope,personaId,permissionVersion) {
    let payload;
    try { payload=JSON.parse(row.payload); } catch { return {disposition:'invalid_payload',detail:{}}; }
    if (!object(payload)) return {disposition:'invalid_payload',detail:{}};
    const body=bodyChange(row,scope,payload,personaId,permissionVersion);
    if (row.kind==='plan.changed' && payload.status==='blocked' &&
        (!eligiblePlan || eligiblePlan(row.eventId,personaId))) return {reasonClass:'action_blocked',
      detail:{kind:row.kind,status:'blocked'}};
    if (['activity.paused','activity.ended'].includes(row.kind) && blockedReasons.has(payload.reasonCode)) {
      return {reasonClass:'action_blocked',detail:{kind:row.kind,action:payload.action,status:payload.status,reasonCode:payload.reasonCode}};
    }
    if (row.kind==='invitation.changed' &&
        (payload.decision==='reschedule' || ['withdrawn','superseded'].includes(payload.state) ||
          (['open','accepted'].includes(payload.state) && Number.isSafeInteger(payload.revision) && payload.revision>1))) {
      return {reasonClass:'appointment_changed',detail:{kind:row.kind,operation:payload.operation,state:payload.state,
        revision:payload.revision,...(payload.decision&&{decision:payload.decision})}};
    }
    if (body?.disposition==='significant') return {reasonClass:'body_need_changed',detail:{kind:row.kind,changes:body.changes}};
    return {disposition:body?.disposition??(supportedKinds.has(row.kind)?'not_significant':'unsupported'),
      detail:{kind:row.kind,...(body&&{changes:body.changes})}};
  }
  function saveSource(row,personaId,classification,opportunityId=null,disposition=classification.disposition??'eligible') {
    if (run(`INSERT INTO life_opportunity_sources(worldInstanceId,eventId,personaId,factSeq,kind,occurredAt,reasonClass,
      disposition,opportunityId,detail,recordedAtMs,replays) VALUES(?,?,?,?,?,?,?,?,?,?,?,0)`,worldInstanceId,row.eventId,
    personaId,row.factSeq,row.kind,row.occurredAt,classification.reasonClass??null,disposition,opportunityId,
    JSON.stringify(classification.detail??{}),now()).changes!==1) throw Error('SOURCE_FENCE');
    return {status:disposition,opportunityId};
  }
  function observe(input) {
    if (!object(input) || Reflect.ownKeys(input).length!==2 || !id(input.eventId) || !id(input.personaId)) {
      return {status:'invalid'};
    }
    return write(()=>{
      const prior=get(`SELECT opportunityId,replays,disposition FROM life_opportunity_sources
        WHERE worldInstanceId=? AND eventId=? AND personaId=?`,worldInstanceId,input.eventId,input.personaId);
      if (prior) {
        run(`UPDATE life_opportunity_sources SET replays=replays+1 WHERE worldInstanceId=? AND eventId=? AND personaId=?`,
          worldInstanceId,input.eventId,input.personaId);
        return {status:'duplicate',opportunityId:prior.opportunityId??null,disposition:prior.disposition,replays:prior.replays+1};
      }
      const checked=validSource(source(input.eventId,input.personaId),input.personaId);
      if (!checked) return {status:'not_ready'};
      const {row,scope,invalid}=checked, p=person(input.personaId), host=now(),world=clock();
      if (!integer(host)||!integer(world)||!integer(row.occurredAt)||row.occurredAt>world) return saveSource(row,input.personaId,
        {disposition:'invalid_time',detail:{}},null,'invalid_time');
      if (invalid) return saveSource(row,input.personaId,{disposition:invalid,detail:{}},null,invalid);
      if (!p?.enabled || p.permissionVersion!==row.deliveryPermission || (row.turnPersona===input.personaId &&
          (p.permissionVersion!==row.sourcePermission || p.runtimeGeneration!==row.sourceGeneration))) {
        return saveSource(row,input.personaId,{disposition:'revoked',detail:{}},null,'revoked');
      }
      const classification=classify(row,scope,input.personaId,row.deliveryPermission);
      if (!classification.reasonClass) return saveSource(row,input.personaId,classification);
      if (Math.min(row.rootDeadline,host+policy.ttlMs)<=host) return saveSource(row,input.personaId,classification,null,'expired');
      const groupKey=digest([worldInstanceId,input.personaId,row.deliveryPermission,p.runtimeGeneration,row.rootEventId,
        scope.sessionId,scope.bindingVersion,policy.version]);
      let opportunity=get('SELECT * FROM life_opportunities WHERE groupKey=?',groupKey);
      if (opportunity && terminal.has(opportunity.state)) return saveSource(row,input.personaId,classification,null,'closed');
      let disposition='merged';
      if (!opportunity) {
        const opportunityId=uid(),deadline=Math.min(row.rootDeadline,host+policy.ttlMs);
        run(`INSERT INTO life_opportunities VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',NULL,NULL)`,opportunityId,groupKey,
          worldInstanceId,input.personaId,row.deliveryPermission,p.runtimeGeneration,row.rootEventId,row.turnId,row.rootDeadline,
          scope.sessionId,scope.bindingVersion,host,deadline);
        opportunity=get('SELECT * FROM life_opportunities WHERE opportunityId=?',opportunityId);
        disposition='eligible';
      }
      return saveSource(row,input.personaId,classification,opportunity.opportunityId,disposition);
    });
  }
  function scan(limit=policy.batch) {
    if (!Number.isSafeInteger(limit)||limit<1||limit>policy.batch) throw Error('LIMIT');
    const at=now();
    const rows=all(`SELECT f.seq factSeq,f.eventId,f.kind,f.occurredAt,o.recipientRef personaId FROM facts f JOIN outbox o USING(eventId)
      JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
      WHERE o.consumerId='personal' AND o.purpose='memory' AND o.state='confirmed' AND i.filtered=0
      AND (f.kind IN ('body.changed','item.consumed','object.changed','activity.progressed','activity.paused',
        'activity.ended','plan.changed','invitation.changed') OR CASE WHEN json_valid(o.payload) THEN json_type(o.payload,'$.body')='object' END)
      AND NOT EXISTS(SELECT 1 FROM cleanup_failures k WHERE k.job='life-scan' AND k.source=f.seq||':'||o.recipientRef
        AND (k.state='NEEDS_ATTENTION' OR k.retryAt>?))
      AND NOT EXISTS(SELECT 1 FROM life_opportunity_sources s WHERE s.worldInstanceId=?
        AND s.eventId=f.eventId AND s.personaId=o.recipientRef)
      ORDER BY f.seq LIMIT ?`,at,worldInstanceId,limit);
    const counts={checked:rows.length,eligible:0,merged:0,ignored:0};
    for (const row of rows) {
      const {eventId,personaId}=row;
      const result=write(()=>guardedLocal(db,'life-scan',`${row.factSeq}:${personaId}`,at,()=>{
        const seen=observe({eventId,personaId});
        // The personal delivery is final. A broken provenance chain is never a wake.
        return seen.status==='not_ready'||seen.status==='invalid'
          ? saveSource(row,personaId,{disposition:'invalid_source'}) : seen;
      }));
      if (result?.status==='eligible') counts.eligible++;
      else if (result?.status==='merged') counts.merged++;
      else counts.ignored++;
    }
    return counts;
  }
  function turnContext(c) {
    if (!c || !id(c.turnId)||!id(c.personaId)||!id(c.rootEventId)||!id(c.leaseId)) return null;
    const row=get(`SELECT t.*,s.permissionVersion,s.runtimeGeneration,w.sessionId,w.bindingVersion,w.reminderId,pf.proof scopeProof
      FROM turns t JOIN stimuli s USING(wakeId) JOIN wake_scope w USING(wakeId) JOIN scope_proof pf USING(wakeId)
      WHERE t.turnId=? AND t.personaId=? AND t.rootEventId=? AND t.leaseId=? AND t.state='running'`,
      c.turnId,c.personaId,c.rootEventId,c.leaseId);
    if (!row || row.rootDeadline!==c.rootDeadline || row.expiresAt!==c.expiresAt || row.permissionVersion!==c.permissionVersion ||
        row.runtimeGeneration!==c.runtimeGeneration || row.expiresAt<=now() || !scopeProof({wakeId:row.wakeId,
          wakeSession:row.sessionId,wakeBinding:row.bindingVersion,reminderId:row.reminderId,scopeProof:row.scopeProof})) return null;
    const scope=canonicalScope(row),requested=canonicalScope(c);
    if (!sameScope(scope,requested)) return null;
    const p=person(c.personaId);
    return p?.enabled&&p.permissionVersion===c.permissionVersion&&p.runtimeGeneration===c.runtimeGeneration?{row,scope}:null;
  }
  const ref=(opportunity,c)=>digest(['life-opportunity',worldInstanceId,opportunity.opportunityId,c.personaId,
    c.permissionVersion,c.runtimeGeneration,c.rootEventId,c.turnId,c.leaseId,opportunity.sessionId,opportunity.bindingVersion]);
  function view(opportunity,c) {
    const sources=all(`SELECT kind,occurredAt,reasonClass,detail FROM life_opportunity_sources
      WHERE opportunityId=? ORDER BY factSeq DESC LIMIT ?`,opportunity.opportunityId,policy.sources)
      .map(row=>({kind:row.kind,occurredAt:row.occurredAt,reasonClass:row.reasonClass,detail:JSON.parse(row.detail)}));
    return {opportunityRef:ref(opportunity,c),policyVersion:policy.version,deadline:opportunity.deadlineMs,
      sourceCount:get('SELECT count(*) n FROM life_opportunity_sources WHERE opportunityId=?',opportunity.opportunityId).n,sources};
  }
  function attach(c) {
    return write(()=>{
      const current=turnContext(c);
      if (!current) return [];
      const {scope}=current, host=now();
      const candidates=all(`SELECT * FROM life_opportunities WHERE worldInstanceId=? AND personaId=?
        AND permissionVersion=? AND runtimeGeneration=? AND rootEventId=? AND rootDeadline=? AND sessionId=? AND bindingVersion=?
        AND deadlineMs>? AND (state='pending' OR state='attached' AND attachedTurnId=?)
        ORDER BY createdAtMs,opportunityId LIMIT ?`,worldInstanceId,c.personaId,c.permissionVersion,c.runtimeGeneration,
      c.rootEventId,c.rootDeadline,scope.sessionId,scope.bindingVersion,host,c.turnId,policy.attach);
      const result=[];
      for (const opportunity of candidates) {
        if (!sourceStillValid(opportunity)) continue;
        if (opportunity.state==='pending' && !run(`UPDATE life_opportunities SET state='attached',attachedTurnId=?
          WHERE opportunityId=? AND state='pending'`,c.turnId,opportunity.opportunityId).changes) continue;
        result.push(view({...opportunity,state:'attached',attachedTurnId:c.turnId},c));
      }
      return result;
    });
  }
  function attached(c,opportunityRef) {
    const current=turnContext(c);
    if (!current || !id(opportunityRef)) return null;
    const rows=all(`SELECT * FROM life_opportunities WHERE attachedTurnId=? AND state='attached'
      AND personaId=? AND rootEventId=? AND rootDeadline=? LIMIT ?`,c.turnId,c.personaId,c.rootEventId,c.rootDeadline,policy.attach);
    return rows.find(row=>ref(row,c)===opportunityRef)??null;
  }
  function settle(c,opportunityRef,outcome) {
    if (!outcomes.has(outcome)) return false;
    return write(()=>{
      const opportunity=attached(c,opportunityRef);
      if (!opportunity) {
        if (!c || !id(opportunityRef)) return false;
        const rows=all(`SELECT p.*,o.outcome FROM life_opportunities p JOIN life_opportunity_outcomes o USING(opportunityId)
          WHERE p.attachedTurnId=? AND p.personaId=? AND p.rootEventId=? LIMIT ?`,
          c.turnId,c.personaId,c.rootEventId,policy.attach);
        const old=rows.find(row=>ref(row,c)===opportunityRef);
        return old?.outcome===outcome;
      }
      const recordedAt=now();
      if (!run(`UPDATE life_opportunities SET state='resolved',terminalReason=? WHERE opportunityId=? AND state='attached'
        AND attachedTurnId=?`,outcome,opportunity.opportunityId,c.turnId).changes) return false;
      if (!run('INSERT INTO life_opportunity_outcomes VALUES(?,?,?,?)',opportunity.opportunityId,c.turnId,outcome,recordedAt).changes) throw Error('OUTCOME_FENCE');
      return true;
    });
  }
  function withdraw(c,opportunityRef,reason='withdrawn') {
    if (!['withdrawn','source_withdrawn'].includes(reason)) return false;
    return write(()=>{
      const current=turnContext(c);
      if (!current || !id(opportunityRef)) return false;
      const rows=all(`SELECT * FROM life_opportunities WHERE personaId=? AND rootEventId=? AND sessionId=?
        AND bindingVersion=? AND state IN ('pending','attached') LIMIT ?`,c.personaId,c.rootEventId,current.scope.sessionId,
      current.scope.bindingVersion,policy.attach);
      const opportunity=rows.find(row=>ref(row,c)===opportunityRef);
      return !!opportunity&&!!run(`UPDATE life_opportunities SET state='withdrawn',terminalReason=?
        WHERE opportunityId=? AND state IN ('pending','attached')`,reason,opportunity.opportunityId).changes;
    });
  }
  function sourceStillValid(opportunity) {
    const row=get(`SELECT t.rowid,t.personaId,t.rootEventId,t.rootDeadline,t.wakeId,w.sessionId,w.bindingVersion,w.reminderId,
      pf.proof scopeProof,EXISTS(SELECT 1 FROM turn_cutoff c WHERE c.personaId IN ('',t.personaId)
        AND c.lastTurn>=t.rowid) cutOff
      FROM turns t JOIN wake_scope w USING(wakeId) JOIN scope_proof pf USING(wakeId) WHERE t.turnId=?`,
      opportunity.sourceTurnId);
    if (!row || row.cutOff || row.rootEventId!==opportunity.rootEventId || row.rootDeadline!==opportunity.rootDeadline ||
        !scopeProof({wakeId:row.wakeId,wakeSession:row.sessionId,wakeBinding:row.bindingVersion,
          reminderId:row.reminderId,scopeProof:row.scopeProof})) return false;
    // Preserve all source links. Revalidate the original cause and every
    // source in the bounded prompt, regardless of how many were merged.
    const evidence=all(`SELECT eventId,kind,factSeq FROM life_opportunity_sources
      WHERE opportunityId=? ORDER BY factSeq DESC LIMIT ?`,opportunity.opportunityId,policy.sources);
    if (!evidence.length) return false;
    if (evidence.length===policy.sources) evidence.push(get(`SELECT eventId,kind,factSeq FROM life_opportunity_sources
      WHERE opportunityId=? ORDER BY factSeq LIMIT 1`,opportunity.opportunityId));
    for (const e of evidence) {
      const check=validSource(source(e.eventId,opportunity.personaId),opportunity.personaId);
      if (!check || check.invalid || !sameScope(check.scope,canonicalScope(opportunity))) return false;
      const f=check.row, author=person(f.turnPersona);
      if (f.factSeq!==e.factSeq || f.kind!==e.kind || f.rootEventId!==opportunity.rootEventId ||
          f.deliveryPermission!==opportunity.permissionVersion || !author?.enabled ||
          author.permissionVersion!==f.sourcePermission || author.runtimeGeneration!==f.sourceGeneration ||
          (e.kind==='plan.changed' && eligiblePlan && !eligiblePlan(e.eventId,opportunity.personaId))) return false;
    }
    const sourceScope=canonicalScope(row), opportunityScope=canonicalScope(opportunity);
    if (sameScope(sourceScope,opportunityScope)) return true;
    const shared=get(`SELECT 1 FROM life_opportunity_sources WHERE opportunityId=? AND kind='invitation.changed'
      AND personaId<>? LIMIT 1`,opportunity.opportunityId,row.personaId);
    return !!shared && opportunityScope.sessionId==='' && opportunityScope.bindingVersion===0;
  }

  // Appointment changes already have a recipient-specific I02 path. Only
  // self-owned, evidenced changes can request a new independent lease here.
  function dispatch(actors,allowed,rootAvailable,sleeping) {
    return write(()=>{
      const at=now();
      const candidates=all(`SELECT o.* FROM life_opportunities o JOIN turns t ON t.turnId=o.sourceTurnId
        WHERE o.state='pending' AND ${residentSQL(db,'o.personaId')} AND o.deadlineMs>? AND t.personaId=o.personaId AND t.state IN ('completed','silent')
        AND NOT EXISTS(SELECT 1 FROM life_dispatch d WHERE d.opportunityId=o.opportunityId)
        AND EXISTS(SELECT 1 FROM life_opportunity_sources s WHERE s.opportunityId=o.opportunityId
          AND s.reasonClass IN ('action_blocked','body_need_changed'))
        AND NOT EXISTS(SELECT 1 FROM cleanup_failures f WHERE f.source=o.opportunityId AND f.job='life-wake'
          AND (f.state='NEEDS_ATTENTION' OR f.retryAt>?))
        AND NOT EXISTS(SELECT 1 FROM turns q WHERE q.personaId=o.personaId AND q.state IN ('queued','running'))
        ORDER BY o.deadlineMs,o.rowid LIMIT 32`,at,at);
      for (const o of candidates) {
        const p=person(o.personaId),parent=actors.turn(o.sourceTurnId);
        const stop=reason=>run(`UPDATE life_opportunities SET state='revoked',terminalReason=? WHERE opportunityId=? AND state='pending'`,reason,o.opportunityId);
        if (!p?.enabled || p.permissionVersion!==o.permissionVersion || p.runtimeGeneration!==o.runtimeGeneration ||
            !sourceStillValid(o) || !allowed(p,o)) {stop('source_invalid');continue;}
        if (sleeping?.(p)) continue;
        if (!rootAvailable(o.rootEventId) || !canDeriveTurn(db,parent)) {
          // No child or attempt exists. Record denial on the opportunity itself.
          run(`UPDATE life_opportunities SET state='resolved',terminalReason='resource_denied'
            WHERE opportunityId=? AND state='pending'`,o.opportunityId);
          continue;
        }
        if (get(`SELECT 1 FROM life_dispatch d JOIN life_opportunities l USING(opportunityId)
              WHERE d.sentAt>? AND l.personaId=? LIMIT 1`,at-30000,o.personaId)) continue;
        const sent=guardedLocal(db,'life-wake',o.opportunityId,at,()=>{
          const key='life-change:'+o.opportunityId;
          const wakeId=actors.signal({personaId:o.personaId,sourceId:key,contentRef:key,
            parentTaskRef:o.sourceTurnId,deadline:o.deadlineMs});
          if (!wakeId) throw Error('INVALID_LIFE_SOURCE');
          const ack=actors.consume(wakeId);
          if (!actors.confirm(ack) || run('INSERT INTO life_dispatch VALUES(?,?,?,?,?)',o.opportunityId,
              wakeId,ack.turnId,ack.outcome,at).changes!==1) throw Error('UNCONFIRMED_LIFE_WAKE');
          if (ack.outcome!=='queued') stop(ack.outcome);
          return ack.turnId;
        });
        if (sent) return sent;
      }
    });
  }
  function authorized(c,eligible) {
    const o=get(`SELECT o.* FROM life_opportunities o JOIN life_dispatch d USING(opportunityId)
      WHERE d.turnId=? AND d.result='queued' AND o.deadlineMs>? AND o.personaId=? AND o.rootEventId=?
        AND (o.state='pending' OR (o.state='attached' AND o.attachedTurnId=d.turnId))`,c.turnId,now(),c.personaId,c.rootEventId);
    return !!o && eligible(o) && c.contentRef==='life-change:'+o.opportunityId && sameScope(canonicalScope(c),canonicalScope(o)) &&
      sourceStillValid(o) && o.runtimeGeneration===c.runtimeGeneration && o.permissionVersion===c.permissionVersion;
  }
  function expire(limit=policy.batch) {
    if (!Number.isSafeInteger(limit)||limit<1||limit>policy.batch) throw Error('LIMIT');
    return write(()=>{
      const host=now(),rows=all(`SELECT * FROM life_opportunities o WHERE state IN ('pending','attached')
        AND NOT EXISTS(SELECT 1 FROM cleanup_failures f WHERE f.job='life-expire' AND f.source=o.opportunityId
          AND (f.state='NEEDS_ATTENTION' OR f.retryAt>?))
        ORDER BY deadlineMs,opportunityId LIMIT ?`,host,limit);
      let changed=0;
      for (const opportunity of rows) guardedLocal(db,'life-expire',opportunity.opportunityId,host,()=>{
        const p=person(opportunity.personaId);
        let state,reason,outcome;
        if (!p?.enabled) {state='revoked';reason='disabled';}
        else if (p.permissionVersion!==opportunity.permissionVersion) {state='revoked';reason='permission_changed';}
        else if (p.runtimeGeneration!==opportunity.runtimeGeneration) {state='revoked';reason='runtime_changed';}
        else if (!sourceStillValid(opportunity)) {state='revoked';reason='source_invalid';}
        else if (host>=Math.min(opportunity.deadlineMs,opportunity.rootDeadline)) {state='expired';reason='deadline';}
        else if (opportunity.state==='attached') {
          const turn=get('SELECT state FROM turns WHERE turnId=?',opportunity.attachedTurnId);
          if (turn && turn.state!=='running'&&turn.state!=='queued') {
            state='resolved';
            if (turn.state==='silent') outcome='silent';
            else if (turn.state==='BUDGET_DENIED') outcome='resource_denied';
            else if (['CAPABILITY_UNAVAILABLE','NEEDS_ATTENTION','failed','STALE_VERSION'].includes(turn.state)) outcome='call_failed';
            else outcome='considered';
            reason=outcome;
          }
        }
        if (!state) return;
        if (!run(`UPDATE life_opportunities SET state=?,terminalReason=? WHERE opportunityId=?
          AND state IN ('pending','attached')`,state,reason,opportunity.opportunityId).changes) throw Error('OPPORTUNITY_FENCE');
        if (outcome && !run('INSERT INTO life_opportunity_outcomes VALUES(?,?,?,?)',opportunity.opportunityId,
          opportunity.attachedTurnId,outcome,host).changes) throw Error('OUTCOME_FENCE');
        changed++;
      });
      return changed;
    });
  }
  return Object.freeze({scan,observe,attach,settle,withdraw,expire,policy,dispatch,authorized,offered:attached});
}
