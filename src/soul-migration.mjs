// Operator-only M6 migration. A preview opens SQLite strictly read-only; it
// never scans the installation directory, reads keys or wakes a world.
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {digest,sessionKey} from './runtime.mjs';
import {cognition,personalDescription,soulMemoryPolicy} from './cognition.mjs';
import {legacyGoalProof} from './personal-goals.mjs';
import {portableTurn} from './soul-provenance.mjs';
import {inspectInstallation,maintenanceProof} from './town-archive.mjs';
import {databaseExists,privateDir} from './town-maintenance.mjs';
import {openStore} from './store.mjs';
import {personalMemory} from './soul-memory.mjs';
import {requireThat as check} from './town-identity.mjs';

const registry='ema-universe-v1';
const publicKey=pv=>digest([sessionKey({channelPluginId:'ema-town',accountRef:'local',ownerId:'owner',scope:'public',
  senderRef:'owner',externalConversationRef:'public',audienceRef:'members',bindingVersion:pv}),pv]);
const references=(s,w,k,id)=>digest([s,w,k,id]);
const sql=db=>({db,one:(q,...p)=>db.prepare(q).get(...p),all:(q,...p)=>db.prepare(q).all(...p),
  has:t=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(t)});
function reader(file,projectId,world,expected) {
  check(databaseExists(file),'MISSING_DATABASE');
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    const q=sql(db),header=q.one('SELECT * FROM ema_store WHERE singleton=1');
    check(header?.project_id===projectId && header.world_instance_id===world && (!expected || expected===header.database_id) &&
      header.recovery_generation===1 && q.one('PRAGMA integrity_check').integrity_check==='ok' && !q.one('PRAGMA foreign_key_check'),'INVALID_ARCHIVE');
    return {...q,header};
  } catch(e) {db.close();throw e;}
}
// 0.6.13 reinforceSoul updated only the active projection. Its atTick,
// personal version and elapsed reset are the receipt, not host-time ordering.
// A frozen source and a single proven onward path exclude competing branches.
function continuation(member,r,record,body,paths,trips) {
  const prior=record.body,p=member.person(r.personaId);
  const path=paths.filter(v=>v.soulId===r.soulId && v.generation>=record.generation);
  const stage=member.one('SELECT * FROM cognition_soul_stages WHERE soulId=? AND personaId=?',r.soulId,r.personaId);
  const trip=trips.find(t=>t.transferId===stage?.transferId && t.soulId===r.soulId && t.generation===p.generation);
  if (!trip || path.length<2 || path[0].worldInstanceId!==r.origin || path.at(-1).generation!==stage.generation ||
      path.at(-1).worldInstanceId!==trip.toWorld || p.state!=='PRESENT' || !p.enabled || p.permissionVersion!==r.localPermission ||
      stage.activatedTick!==path.at(-1).start || r.atTick<stage.activatedTick || r.atTick>member.clock ||
      r.permissionVersion!==record.permissionVersion || JSON.parse(r.authority??'null')?.proof!==member.policy.evidence('history',prior).proof ||
      !member.one("SELECT 1 FROM town_passages WHERE transferId=? AND stage='ARRIVED' AND receipt=?",trip.transferId,trip.targetReceipt)) return false;
  const age=path.reduce((sum,v)=>sum+(v.end??r.atTick)-v.start,0)+path[0].start-record.tick;
  if (body.ageSeconds!==age || body.elapsedSeconds!==0 || body.importance!==prior.importance || body.consolidatedAt!==prior.consolidatedAt ||
      !Number.isSafeInteger(body.recallCount) || !Number.isSafeInteger(body.lastRecalledAt) || body.lastRecalledAt>member.header.host_ms ||
      !(body.stabilityDays>=1 && body.stabilityDays<=365) || !['vivid','faded','archived'].includes(body.reachability) ||
      r.atVersion>member.one(`SELECT coalesce(max(version),0) n FROM cognition_history WHERE personaId=? AND permissionVersion=? AND session=''`,p.personaId,p.permissionVersion).n) return false;
  // At 0.6.13 I03 can adopt just before I04 opens the first attempt. Require
  // one matching claimed lease (runtime.claim: at most 60 s), not any later turn.
  const turns=member.all(`SELECT t.turnId,t.rootEventId,t.leaseId,t.expiresAt FROM turns t JOIN stimuli s USING(wakeId)
    JOIN wake_scope w USING(wakeId) WHERE t.personaId=? AND s.personaId=t.personaId AND s.permissionVersion=? AND s.runtimeGeneration=?
    AND w.sessionId IS NULL AND t.leaseId IS NOT NULL AND t.expiresAt BETWEEN ? AND ?`,
    p.personaId,p.permissionVersion,p.runtimeGeneration,body.lastRecalledAt,body.lastRecalledAt+60000);
  const matching=turns.filter(t=>member.one(`SELECT 1 FROM gate_attempt WHERE task=? AND root=? AND persona=? AND kind='text'
    AND binding=? AND opened BETWEEN ? AND ? AND state IN ('settled','unknown')`,digest([t.turnId]),digest([t.rootEventId]),digest([p.personaId]),
    digest([trip.toWorld,p.personaId,t.turnId,t.rootEventId,t.leaseId,p.runtimeGeneration,p.permissionVersion,t.expiresAt]),t.expiresAt-60000,t.expiresAt));
  if (matching.length!==1) return false;
  const {recallCount,lastRecalledAt,reachability,stabilityDays,versionGap}=body;
  record.reinforcement={recallCount,lastRecalledAt,reachability,stabilityDays,versionGap};
  record.recalledAfter=age;
  return true;
}
export function legacyPolicy(bind) {
  const {db,worldInstanceId,memory}=bind;
  const one=(q,...args)=>db.prepare(q).get(...args);
  function scopeOf(turnId) {
    const w=one('SELECT w.* FROM turns t JOIN wake_scope w USING(wakeId) WHERE t.turnId=?',turnId);
    return w && one('SELECT proof FROM scope_proof WHERE wakeId=?',w.wakeId)?.proof===digest(w)?w:null;
  }
  const prove=legacyGoalProof({...bind,scopeOf});
  function receipt(pid,pv,name,id,turnId) {
    const row=one(`SELECT w.*,k.turnId,k.callId,k.attemptId,t.rootEventId,s.runtimeGeneration
      FROM world_calls w JOIN native_calls k ON k.receiptId=w.receipt_id AND k.digest=w.payload_digest
      JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId) WHERE w.receipt_id=? AND k.state='returned'
      AND t.personaId=? AND s.personaId=t.personaId AND s.permissionVersion=?`,id,pid,pv);
    if (!row || turnId && turnId!==row.turnId || !portableTurn(db,row.turnId)) return null;
    const a=JSON.parse(row.origin),r=JSON.parse(row.response);
    if (a.name!==name || a.worldInstanceId!==worldInstanceId || a.personaId!==pid || a.permissionVersion!==pv ||
        ['turnId','callId','attemptId','rootEventId','runtimeGeneration'].some(k=>a[k]!==row[k]) ||
        r.receiptId!==id || r.callId!==row.callId || (name==='rememberIntent' &&
        (!r.commandId || r.payloadDigest!==row.payload_digest || r.businessKey!==row.business_key ||
        r.outcome!=='committed' || r.visible?.status!=='committed'))) return null;
    return r.visible;
  }
  function goal(pid,pv,category,r,tick,seq) {
    return prove(pid,pv,category,r,tick,seq,(id,turn,revision)=>{
      const visible=receipt(pid,pv,'rememberIntent',id,turn);
      return !!visible && (category==='intention' || visible.revision===revision);
    });
  }
  function cognitionProof(pid,pv,r,body) {
    const g=one('SELECT * FROM cognition_soul_grants WHERE cognitionId=? AND permissionVersion=?',r.cognitionId,pv);
    const granted=g?.fingerprint===digest([pid,r.kind,r.subject,r.value,r.targetHint,r.visibility,r.sourceEventId,r.sourceSessionId]);
    const sourceEventId=granted?null:r.sourceEventId;
    const proof=bind.policy.evidence('cognition',{...body,sourceEventId}).proof;
    if (!memory.permitsSoul(pid,pv,{category:'cognition',sourceId:r.cognitionId,purpose:'transfer',proof})) return null;
    if (granted) {
      const calls=db.prepare("SELECT receiptId FROM native_calls WHERE turnId=? AND state='returned'").all(g.turnId);
      if (!calls.some(c=>{
        const result=receipt(pid,pv,'remember',c.receiptId,g.turnId);
        const entries=result?.status==='batch'?result.results:[result];
        return entries.some(v=>['remembered','revised'].includes(v?.status) && v.kind===r.kind &&
          v.subject===r.subject && v.value===r.value && v.visibility===r.visibility && (v.targetHint??null)===r.targetHint);
      })) return null;
    }
    return {sourceEventId};
  }
  function note(p,r,owner) {
    const {noteRef,kind,title,text,progress,dueAt,at,audience}=r;
    const row=one(`SELECT u.turnId,u.result FROM town_tools u JOIN native_calls k USING(turnId,callId)
      JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId) WHERE u.receipt=? AND k.receiptId=u.receipt
      AND k.state='returned' AND t.personaId=? AND s.personaId=t.personaId AND s.permissionVersion=? AND s.runtimeGeneration=?`,
      r.receipt,p.personaId,r.permissionVersion,r.runtimeGeneration);
    const v=JSON.parse(row?.result??'null');
    if (!p.enabled || p.permissionVersion!==r.permissionVersion || r.persona!==p.personaId || !v || v.noteRef!==noteRef ||
        v.kind!==kind || v.audience!==audience || !(v.status==='saved' || audience==='self' && v.status==='withdrawn')) return {body:null};
    const local=p.runtimeGeneration-Number(p.state==='AWAY')===r.runtimeGeneration;
    const view=owner && local && audience==='owner';
    const independent=portableTurn(db,row.turnId),scope=scopeOf(row.turnId);
    const self=independent || !!scope && local && p.state==='PRESENT';
    return {self,independent,session:scope?.sessionId??'',owner:view,ownerProof:view,
      tick:Number.isSafeInteger(at) && at>=0?at:null,
      body:self || view?{noteRef,kind,title,text,progress,dueAt,at,audience}:null};
  }
  return {goal,cognitionProof,note};
}

function collect({folder,projectId}) {
  check(inspectInstallation({folder,projectId}).layout==='universe','REGISTERED_INSTALL_REQUIRED');
  const root=reader(join(folder,'universe.sqlite'),projectId,registry),members=new Map();
  const rows=[],canonical=new Map(),copies=[],paths=[],evidence=[];
  const ledger={unknown:0,expiredInputs:0,obsoleteInputs:0,pending:0};
  try {
    const install=root.has('memory_install') && root.one('SELECT * FROM memory_install');
    if (install?.status==='ACTIVE') return {plan:{status:'ACTIVE',digest:install.inputWatermark,records:0,remaining:0}};
    const worlds=root.all('SELECT * FROM world_registry ORDER BY worldInstanceId');
    const souls=root.all('SELECT * FROM soul_registry JOIN soul_residency USING(soulId) ORDER BY soulId');
    const bindings=root.all('SELECT * FROM soul_world_bindings ORDER BY soulId,worldInstanceId');
    const trips=root.all('SELECT * FROM soul_transfers ORDER BY soulId,generation');
    check(trips.every(t=>t.stage==='DONE'),'INCOMPLETE_TRANSFER');
    const budget=root.all('SELECT * FROM app_budget');
    const attempts=root.all('SELECT * FROM universe_attempts ORDER BY attemptId');
    ledger.unknown=attempts.filter(a=>a.state==='unknown').length;
    ledger.pending+=attempts.filter(a=>['reserved','possible'].includes(a.state)).length;
    evidence.push(root.header.database_id,worlds,bindings,souls,trips,budget,attempts);
    for (const w of worlds) {
      const id=w.worldInstanceId,dir=id==='seaside-town-1'?folder:join(folder,'worlds',id);
      privateDir(dir);const m=reader(join(dir,'town.sqlite'),projectId,id,w.databaseId);members.set(id,m);
      const people=m.all('SELECT * FROM people JOIN town_presence USING(personaId) ORDER BY personaId');
      const inputs=m.all(`SELECT i.*,t.state turnState,p.permissionVersion pv,p.runtimeGeneration rg FROM town_inputs i
        LEFT JOIN turns t USING(turnId) LEFT JOIN people p ON i.persona=p.personaId WHERE i.status='queued' ORDER BY i.seq,i.persona`);
      for (const i of inputs) {
        if (i.deadline<=m.header.host_ms && ['NEEDS_ATTENTION','EXPIRED','STALE_VERSION'].includes(i.turnState)) {
          ledger.expiredInputs++;if (i.pv!==i.permissionVersion || i.rg!==i.runtimeGeneration) ledger.obsoleteInputs++;
        } else ledger.pending++;
      }
      ledger.pending+=m.one(`SELECT (SELECT count(*) FROM native_calls WHERE state='pending')+
        (SELECT count(*) FROM turns WHERE state='running')+(SELECT count(*) FROM outbox WHERE state!='confirmed')+
        (SELECT count(*) FROM town_channel_outbox WHERE status IN ('SENDING','QUEUED','PENDING')) n`).n;
      const clock=m.one('SELECT tick FROM world_clock').tick;
      const person=persona=>people.find(p=>p.personaId===persona);
      const bind={db:m.db,worldInstanceId:id,person,soulFor:persona=>person(persona)?.soulId,
        localFor:s=>people.find(p=>p.soulId===s)?.personaId,now:()=>m.header.host_ms,clock:()=>clock,
        tx:()=>{throw Error('READ_ONLY');},relationPeer:(event,persona)=>m.one('SELECT peerId FROM social_event_peers WHERE eventId=? AND personaId=?',event,persona)?.peerId};
      Object.assign(m,{person,clock,policy:soulMemoryPolicy(bind,'cognition'),memory:cognition(bind)});
      m.legacy=legacyPolicy({...bind,memory:m.memory,policy:m.policy});
      evidence.push([id,clock,inputs,people,m.all('SELECT * FROM town_people ORDER BY id'),m.all('SELECT * FROM town_model_preferences ORDER BY rowid'),
        m.all('SELECT * FROM gate_attempt ORDER BY id'),m.all('SELECT * FROM outbox ORDER BY rowid').map(digest)]);
    }
    // Bind history to proven arrivals and departures, never to host write time.
    for (const s of souls) {
      const journey=trips.filter(t=>t.soulId===s.soulId);
      check(s.generation===journey.length+1 && s.state==='RESIDENT','INCOMPLETE_RESIDENCE');
      let world=s.birthWorldId,start=null;
      for (let i=0;i<=journey.length;i++) {
        const next=journey[i],member=members.get(world);
        const binding=bindings.find(b=>b.soulId===s.soulId && b.worldInstanceId===world);
        check(binding && member.person(binding.personaId)?.soulId===s.soulId,'INCOMPLETE_RESIDENCE');
        if (i===0) start=member.one('SELECT min(occurredAt) at FROM cognition_history WHERE personaId=?',binding.personaId).at??next?.sourceTick??member.clock;
        const path={...binding,generation:i+1,start,end:next?.sourceTick??null,cutoff:next?.seq??null};paths.push(path);
        if (!next) break;
        const arrive=members.get(next.toWorld).one("SELECT tick FROM town_passages WHERE transferId=? AND stage='ARRIVED'",next.transferId);
        check(arrive && next.fromWorld===world && next.sourceTick>=start,'INCOMPLETE_TRANSFER');
        world=next.toWorld;start=arrive.tick;
      }
    }
    for (const binding of bindings) {
      const {worldInstanceId:origin,personaId:pid,soulId}=binding,m=members.get(origin),p=m.person(pid);
      const pv=p.permissionVersion,enabled=!!p.enabled;
      const segments=paths.filter(v=>v.soulId===soulId && v.worldInstanceId===origin);
      const current=segments.at(-1);
      check(current?.generation===p.generation && (p.state==='PRESENT')===(current.end===null),'INCOMPLETE_RESIDENCE');
      const departure=current.end!==null && m.one(`SELECT o.permissionVersion pv FROM town_passages t JOIN outbox o USING(eventId)
        WHERE t.transferId=? AND o.consumerId='personal' AND o.recipientRef=? AND o.purpose='memory' AND json_extract(o.payload,'$.self')=1`,p.transferId,pid);
      const owner=enabled && (current.end===null || departure?.pv===pv);
      function add(category,sourceId,raw,record) {
        const key=references(soulId,origin,category,sourceId);
        check(!canonical.has(key),'AMBIGUOUS_MEMORY');
        const matches=segments.filter(v=>record.tick!=null && record.tick>=v.start && (v.end===null || record.tick<=v.end));
        const generation=record.generation??(matches.length===1?matches[0].generation:segments.length===1?current.generation:0);
        const item={key,input:digest([key,raw]),category,disposition:record.status && record.status!=='active'?'inactive':
          record.self || record.owner?'admitted':'restricted',record:{...record,category,soulId,origin,sourceId,generation,
            tick:generation?record.tick??null:null,permissionVersion:pv,author:'migration',proof:digest([key,raw])}};
        canonical.set(key,item);rows.push(item);
      }
      if (current.end===null) {
        const person=m.one('SELECT name,address FROM town_people WHERE id=?',pid);
        add('identity','identity',person,{owner,body:person,generation:current.generation,tick:current.start});
      }
      for (const r of m.all(`SELECT h.*,m.importance,m.recallCount,m.lastRecalledAt,m.lastRecalledWorldAt,m.reachability,m.stabilityDays,m.consolidatedAt
        FROM cognition_history h LEFT JOIN cognition_memory_meta m USING(worldInstanceId,personaId,eventId)
        WHERE h.personaId=? ORDER BY h.rowid`,pid)) {
        const accepted=enabled && r.permissionVersion===pv && !r.session && m.memory.permitsSoul(pid,pv,{category:'history',sourceId:r.eventId,purpose:'transfer'});
        const {source,version,occurredAt,observedAt,learnedAt,importance,recallCount,lastRecalledAt,reachability,stabilityDays,consolidatedAt}=r;
        const projection=accepted && JSON.parse(r.projection);
        const body=accepted?{source,version,occurredAt,observedAt,learnedAt,importance,recallCount,lastRecalledAt,reachability,stabilityDays,consolidatedAt,
          category:projection.category,description:personalDescription(projection.description,source),ageSeconds:0,elapsedSeconds:0,versionGap:0}:null;
        add('history',r.eventId,r,{self:accepted,independent:accepted,body,tick:r.occurredAt,
          recalledAfter:r.lastRecalledWorldAt==null?null:Math.max(0,r.lastRecalledWorldAt-r.occurredAt)});
      }
      // A stopped habit is a restriction, never an invitation to relearn the
      // same pattern when its supporting events are admitted in another world.
      if (m.has('life_habit_controls')) for (const r of m.all('SELECT * FROM life_habit_controls WHERE personaId=? ORDER BY rowid',pid)) {
        const topics=m.all(`SELECT DISTINCT topic FROM cognition_history WHERE personaId=? AND permissionVersion=? AND session=?
          AND topic IS NOT NULL AND version<?`,pid,r.permissionVersion,r.session,r.revision);
        const match=topics.map(v=>v.topic.normalize('NFKC').toLowerCase()).find(topic=>
          digest(['life-habit',1,origin,pid,r.permissionVersion,r.session,topic])===r.habitKey);
        const applicable=enabled && pv===r.permissionVersion && !r.session;
        check(!applicable || match && r.state==='stopped' && r.worldInstanceId===origin,'INVALID_HABIT_CONTROL');
        add('cognition',digest(['habit-control',r.receiptId]),r,{self:applicable,independent:applicable,tick:r.stoppedAt,
          body:applicable?{kind:'habit',habitControl:digest([1,'',match]),revision:r.revision,stoppedAt:r.stoppedAt}:null});
      }
      for (const r of m.all('SELECT * FROM persona_cognitions WHERE personaId=? ORDER BY rowid',pid)) {
        const {kind,subject,value,confidence,visibility,salience,evidenceCount,lastReinforcedAt,targetHint,staleHint,contradictedAt,createdAt,updatedAt,supersedesId}=r;
        const source=canonical.get(references(soulId,origin,'history',r.sourceEventId));
        const body={kind,subject,value,confidence,visibility,salience,evidenceCount,lastReinforcedAt,targetHint,staleHint,contradictedAt,createdAt,updatedAt,supersedesId};
        const grant=m.legacy.cognitionProof(pid,pv,r,body),self=!!grant;
        body.sourceEventId=grant?.sourceEventId??null;
        const rawMs=updatedAt??createdAt;
        const tick=Number.isSafeInteger(rawMs) && rawMs>=0?Math.floor(rawMs/1000):null;
        if (supersedesId!=null) {
          let minMs=Number.isSafeInteger(createdAt) && createdAt>=0?createdAt:Infinity;
          const seen=new Set([r.cognitionId]);
          let cur=supersedesId;
          while (cur!=null && !seen.has(cur)) {
            seen.add(cur);
            const prev=m.one('SELECT createdAt,supersedesId FROM persona_cognitions WHERE cognitionId=?',cur);
            if (!prev) break;
            if (Number.isSafeInteger(prev.createdAt) && prev.createdAt>=0 && prev.createdAt<minMs) minMs=prev.createdAt;
            cur=prev.supersedesId;
          }
          if (Number.isFinite(minMs)) body.formedTick=Math.floor(minMs/1000);
        }
        add('cognition',r.cognitionId,r,{self,owner,ownerProof:owner,independent:self,status:r.status,tick,
          body:owner || self?body:null,sources:source && body.sourceEventId?[r.sourceEventId]:[]});
      }
      for (const r of m.all('SELECT * FROM cognition_summaries WHERE personaId=? ORDER BY rowid',pid)) {
        const self=m.memory.permitsSoul(pid,pv,{category:'summary',sourceId:r.summaryId,purpose:'transfer'});
        const view=owner && r.permissionVersion===pv && ['',publicKey(pv)].includes(r.session);
        const sources=JSON.parse(r.sourceEventIds);
        check(Array.isArray(sources),'INVALID_SOURCE');
        const tick=Number.isSafeInteger(r.createdAt) && r.createdAt>=0?Math.floor(r.createdAt/1000):null;
        add('summary',r.summaryId,r,{self,owner:view,ownerProof:view,independent:self,sources,tick,body:view || self?
          {summaryText:r.summaryText,semanticTags:JSON.parse(r.semanticTags),sourceEventIds:sources,createdAt:r.createdAt}:null});
      }
      for (const r of m.all('SELECT * FROM relationship_evidence WHERE ownerPersonaId=? ORDER BY rowid',pid)) {
        const peerSoul=m.person(r.targetSubjectId)?.soulId,sourceId=digest([peerSoul??r.targetSubjectId,r.version]);
        const self=!!peerSoul && m.memory.permitsSoul(pid,pv,{category:'relation',sourceId,peerSoul,version:r.version,purpose:'transfer'});
        const {version,eventId,evidenceId,source,polarity,dimension,uncertain,occurredAt,recordedAt,interpretation,clarifiedByVersion,clarifiesVersion}=r;
        add('relation',sourceId,r,{self,independent:self,sources:[r.eventId],tick:occurredAt,body:self?
          {peerSoul,version,eventId,evidenceId,source,polarity,dimension,uncertain,occurredAt,recordedAt,interpretation,clarifiedByVersion,clarifiesVersion}:null});
      }
      for (const r of m.all('SELECT * FROM town_notes WHERE persona=? ORDER BY rowid',pid)) {
        add('note',r.noteId,r,m.legacy.note(p,r,owner));
      }
      for (const r of m.all(`SELECT DISTINCT m.seq,m.at,m.room,m.receipt,i.turnId FROM town_inputs i JOIN town_messages x ON x.seq=i.seq AND x.sender IS NULL
        JOIN town_messages m ON m.sender=i.persona AND m.room=x.room AND m.seq>x.seq JOIN turns t ON t.turnId=i.turnId AND t.personaId=i.persona
        LEFT JOIN town_tools u ON u.receipt=m.receipt AND u.turnId=i.turnId LEFT JOIN native_calls k ON k.turnId=u.turnId AND k.callId=u.callId AND k.state='returned' AND k.receiptId=u.receipt
        WHERE i.persona=? AND i.seenAt IS NOT NULL AND i.status='completed' AND t.state='completed' AND i.permissionVersion=? AND i.runtimeGeneration=?
        AND (m.room='public' OR EXISTS (SELECT 1 FROM town_sessions s WHERE s.persona=i.persona AND s.id=m.room))
        AND (m.receipt=i.turnId AND m.replyTo=x.seq OR k.receiptId IS NOT NULL AND json_extract(u.result,'$.status')='sent'
        AND json_extract(u.result,'$.seq')=m.seq AND json_extract(u.result,'$.room')=m.room AND json_extract(u.result,'$.at')=m.at
        AND EXISTS (SELECT 1 FROM town_readings r WHERE r.turnId=i.turnId AND r.seq=i.seq AND r.at/1000<=m.at)) ORDER BY m.seq`,pid,pv,p.runtimeGeneration-Number(p.state==='AWAY'))) {
        add('exchange',String(r.seq),r,{owner,tick:Number.isSafeInteger(r.at) && r.at>=0?r.at:null,body:{title:r.room==='public'?'公开聊天室交流':'私聊交流',text:'读过主人的来信，并在同一会话中发了消息。',source:'已读与发送回执'}});
      }
      for (const r of m.all(`SELECT x.seq,x.at,x.receipt,d.body FROM town_moments x JOIN town_drafts d ON x.content=d.content AND d.author=x.sender
        JOIN town_tools u ON u.receipt=x.receipt AND u.turnId=d.turnId
        JOIN native_calls k ON k.receiptId=x.receipt AND k.turnId=d.turnId AND k.callId=u.callId AND k.state='returned'
        JOIN turns t ON t.turnId=d.turnId AND t.personaId=x.sender JOIN stimuli s USING(wakeId)
        WHERE x.sender=? AND s.permissionVersion=? AND s.runtimeGeneration=? AND json_extract(u.result,'$.status')='confirmed'
        AND json_extract(u.result,'$.purpose')='moments' ORDER BY x.seq`,pid,pv,p.runtimeGeneration-Number(p.state==='AWAY'))) {
        add('moment',String(r.seq),r,{owner,tick:Number.isSafeInteger(r.at) && r.at>=0?r.at:null,body:{title:'发布朋友圈动态',text:r.body,source:'本人发布 · 朋友圈'}});
      }
      for (const [category,query] of [['commitment','SELECT * FROM commitments WHERE owner=? ORDER BY rowid'],
        ['intention','SELECT * FROM intentions WHERE personaId=? ORDER BY rowid']]) {
        for (const r of m.all(query,pid)) {
          const sourceId=category==='commitment'?digest([r.commitmentId,r.revision]):r.intentId;
          const proof=enabled && (category==='commitment' || r.scope==='personal' && r.permissionVersion===pv) &&
            m.legacy.goal(pid,pv,category,r,current.end??m.clock,current.cutoff??Number.MAX_SAFE_INTEGER);
          add('goal',sourceId,r,proof?{...proof,self:true,independent:true}:{self:false,body:null});
        }
      }
      for (const table of ['cognition_soul','goal_soul','town_soul_notes']) if (m.has(table)) {
        for (const r of m.all(`SELECT * FROM ${table} WHERE soulId=? ORDER BY rowid`,soulId)) {
          check((r.personaId??r.persona)===pid,'INVALID_PROJECTION');
          const category=table==='goal_soul'?'goal':table==='town_soul_notes'?'note':r.category;
          copies.push({r,category,table,soulId,member:m,input:digest([origin,table,r]),key:references(soulId,r.origin,category,r.sourceId)});
        }
      }
    }
    const reviewReasons={};
    for (const {r,key,input,category,table,member} of copies) {
      const base=canonical.get(key),body=r.body && JSON.parse(r.body);
      let disposition=base?'duplicate':'needs_review',reason='missingOrigin';
      if (base && (table==='cognition_soul' && r.status!=='active' || !body)) {
        base.record.status=r.status??'revoked';base.record.body=null;base.disposition='inactive';disposition='inactive';
      } else if (base && table==='cognition_soul' && category==='cognition' && base.disposition!=='inactive' &&
          (!base.record.self || r.permissionVersion!==base.record.permissionVersion)) {
        disposition='needs_review';reason='cognitionGrant';
      } else if (base?.disposition==='admitted' && body && table==='cognition_soul') {
        const prior=base.record.body;
        if (prior && member.policy.evidence(category,prior).proof!==member.policy.evidence(category,body).proof) {
          disposition='needs_review';reason='evidenceMismatch';
          if (category==='history') for (const field of ['source','version','occurredAt','observedAt','learnedAt','category','description'])
            if (digest([prior[field]])!==digest([body[field]])) reason+=':'+field;
        }
        if (disposition==='duplicate' && category==='history' && body.recallCount>prior.recallCount &&
            !continuation(member,r,base.record,body,paths,trips)) {disposition='needs_review';reason='reinforcement';}
      } else if (base && table==='town_soul_notes' && body) {
        const basis=JSON.parse(r.basis??'null'),{noteRef,dueAt,...original}=base.record.body??{};
        const withdrawal=r.revision===2 && basis?.audience==='owner' && body.audience==='self';
        if ((!withdrawal && r.revision!==1) || !basis || basis.writer || r.permissionVersion!==base.record.permissionVersion ||
            basis.root!==digest({noteId:r.sourceId,...original}) || basis.root!==digest({noteId:r.sourceId,...body,audience:basis.audience}) ||
            !['self',basis.audience].includes(body.audience)) {disposition='needs_review';reason='noteRevision';}
        if (body.audience!=='owner') {
          base.record.owner=false; base.record.ownerProof=false;
          if (!base.record.self && base.disposition==='admitted') base.disposition='restricted';
        }
      } else if (base && table==='goal_soul' && body) {
        const {category:kind,...prior}=base.record.body??{};
        if (!base.record.self || kind!==r.category || r.permissionVersion!==base.record.permissionVersion ||
            member.policy.evidence(kind,prior).proof!==member.policy.evidence(kind,body).proof) {
          disposition='needs_review';reason='goalGrant';
        }
      }
      if (disposition==='needs_review') reviewReasons[reason]=(reviewReasons[reason]??0)+1;
      rows.push({key,input,category,disposition});
    }
    // Apply audience narrowing after comparing all copies to the original root.
    for (const {category,record} of canonical.values()) {
      if (category==='note' && record.body && !record.owner) record.body.audience='self';
    }
    for (const r of trips) for (const [origin,generation,title,tick] of [[r.fromWorld,r.generation-1,'离开原世界',r.sourceTick],
      [r.toWorld,r.generation,'来到新世界',members.get(r.toWorld).one('SELECT tick FROM town_passages WHERE transferId=?',r.transferId).tick]]) {
      const key=references(r.soulId,origin,'passage',r.transferId);
      rows.push({key,input:digest([key,r.summary]),category:'passage',disposition:'admitted',record:{soulId:r.soulId,origin,generation,tick,
        category:'passage',sourceId:r.transferId,causal:origin===r.fromWorld?Number.MAX_SAFE_INTEGER:-1,permissionVersion:1,owner:true,author:'migration',
        body:{title,text:worlds.find(w=>w.worldInstanceId===origin).name,source:'穿越记录'}}});
    }
    rows.sort((a,b)=>Number(b.category==='history')-Number(a.category==='history') || a.key.localeCompare(b.key) || a.input.localeCompare(b.input));
    const counts={admitted:0,duplicate:0,restricted:0,inactive:0,needs_review:0};
    for (const row of rows) counts[row.disposition]++;
    const hash=digest([evidence,paths,rows.map(({input,disposition,record})=>[input,disposition,record && digest(record)])]);
    check(!install || install.inputWatermark===hash,'STALE_MEMORY_PLAN');
    return {rows,paths,plan:{status:install?.status??'PREVIEW',digest:hash,records:rows.length,counts,reviewReasons,reinforced:rows.filter(v=>v.record?.reinforcement).length,ledger,
      worlds:worlds.length,souls:souls.length,ready:!counts.needs_review && !ledger.pending}};
  } finally {for (const m of members.values()) m.db.close();root.db.close();}
}
export function previewMemory(scope) {return collect(scope).plan;}

// A single operator invocation advances at most four batches. An interrupted
// invocation must bring a new verified cut under the same input watermark.
export function applyMemory(scope) {return advance(scope,false);}
export async function migrateMemory(scope) {return advance(scope,true);}
function advance({folder,projectId,expectedDigest,backup,locksHeld=false},continuous) {
  check(locksHeld && maintenanceProof(backup,folder,projectId) && backup.status==='verified' &&
    backup.name.endsWith('.universe.ema'),'BACKUP_PROOF_REQUIRED');
  const scope={folder,projectId};
  const {plan,paths,rows}=collect(scope);
  check(plan.digest===expectedDigest,'STALE_MEMORY_PLAN');
  if (plan.status==='ACTIVE') return plan;
  check(plan.ready && backup.members.length===plan.worlds,'NEEDS_ATTENTION');
  const store=openStore({file:join(folder,'universe.sqlite'),projectId,worldInstanceId:registry});
  function start() {
    check(store.databaseId===backup.databaseId,'STALE_BATCH');
    return personalMemory({store,folder,create:true,migrating:true,watermark:expectedDigest,batchId:backup.name.split('.')[0]});
  }
  function step(memory) {
    check(maintenanceProof(backup,folder,projectId),'BACKUP_PROOF_REQUIRED');
    const staged=memory.stage({paths,rows,backup});
    if (staged.remaining) return staged;
    const verify=previewMemory(scope);
    check(verify.ready && verify.digest===expectedDigest && verify.status==='VERIFIED','STALE_MEMORY_PLAN');
    return memory.activate();
  }
  // A new event-loop turn between rounds, never an unbounded retry loop.
  if (continuous) return (async()=>{
    try {
      const memory=start();
      for (let n=0;n<=Math.ceil(rows.length/128);n++) {
        const result=step(memory);
        if (!result.remaining) return result;
        await new Promise(resolve=>setImmediate(resolve));
      }
      throw Error('NEEDS_ATTENTION');
    } finally {store.close();}
  })();
  try {return step(start());} finally {store.close();}
}
