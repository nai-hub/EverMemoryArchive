import {planInput} from './soul-provenance.mjs';
import {planSchedule} from './plan-schedule.mjs';
import {planRoutes} from './plan-routes.mjs';
import {jointBusy,jointWindows} from './social.mjs';
import {personalIntentions} from './cognition.mjs';
import {canDeriveTurn,digest} from './runtime.mjs';
import {createHmac,randomUUID as uid} from 'node:crypto';

// Plan entries are authority, not a projection of intent text. Only a current
// adjacent destination grants deterministic movement. Other goals are reminders.
export function planning({db,tx,clock,now,person,publish,worldInstanceId,scopeOf,rootAvailable,personal}) {
  const intentions=personalIntentions(db);
  intentions.migrate();
  db.exec(`CREATE TABLE IF NOT EXISTS plan_authority(receiptId TEXT PRIMARY KEY,binding TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plan_receipts(receiptId TEXT PRIMARY KEY,itemId TEXT NOT NULL,revision INTEGER NOT NULL,
      sourceReceipt TEXT NOT NULL,status TEXT NOT NULL,eventId TEXT UNIQUE,UNIQUE(itemId,revision));
    CREATE TABLE IF NOT EXISTS calendars(personaId TEXT PRIMARY KEY,planId TEXT UNIQUE NOT NULL,revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS appointments(itemId TEXT PRIMARY KEY, planId TEXT NOT NULL REFERENCES calendars(planId),
      revision INTEGER NOT NULL, startAt INTEGER NOT NULL,endAt INTEGER NOT NULL, state TEXT NOT NULL,
      goal TEXT NOT NULL,turnId TEXT NOT NULL,rootEventId TEXT NOT NULL,receiptId TEXT NOT NULL,
      permissionVersion INTEGER NOT NULL,runtimeGeneration INTEGER NOT NULL, CHECK(startAt<endAt));
    CREATE INDEX IF NOT EXISTS plan_due ON appointments(state,startAt);
    CREATE TABLE IF NOT EXISTS plan_outcomes(itemId TEXT REFERENCES appointments,revision INTEGER,
      activityId TEXT UNIQUE,actionReceipt TEXT UNIQUE,evidenceId TEXT UNIQUE,state TEXT NOT NULL,
      sourceReceipt TEXT NOT NULL,PRIMARY KEY(itemId,revision));`);
  const get=(sql,...a)=>db.prepare(sql).get(...a);
  function run(sql,...args) {
    // Every authoritative plan mutation below must affect exactly one row.
    if (db.prepare(sql).run(...args).changes!==1) throw Error('PLAN_WRITE_CONFLICT');
  }
  const rows=(sql,...a)=>db.prepare(sql).all(...a);
  const calendar=c=>get('SELECT * FROM calendars WHERE personaId=?',c.personaId);
  function ref(c,kind,key,revision) {
    const seed=get('SELECT ref_key FROM world_seed');
    return createHmac('sha256',seed.ref_key).update(JSON.stringify([kind,key,revision,c.worldInstanceId,c.personaId,
      c.turnId,c.permissionVersion,c.runtimeGeneration,c.leaseId])).digest('base64url');
  }
  function sameSession(c,turnId) {
    if (!scopeOf) return false;
    const source=scopeOf(turnId);
    return !!source && source.sessionId===(c.sessionId??null) && source.bindingVersion===(c.bindingVersion??null);
  }
  const canChoose=c=>personal && c.lifeV3 && c.subjectKind==='persona' && c.subjectId===c.personaId;
  function scopedIntentions(c,states,choices=false) {
    const localChoice=choices && canChoose(c) && !!c.sessionId;
    const marks=states.map(()=>'?').join(',');
    const nowTick=clock();
    const visible=rows(`SELECT i.*,s.sessionId AS scopeSessionId,w.origin FROM intentions i JOIN intent_scope s USING(intentId)
      JOIN world_calls w ON w.receipt_id=i.receiptId WHERE i.personaId=? AND i.permissionVersion=?
      AND active IN (${marks}) AND (i.expiresAt IS NULL OR i.expiresAt>?)
      AND (s.sessionId=? OR (i.scope='personal' AND ?))
      ORDER BY (? AND s.sessionId=?) DESC,i.rowid DESC LIMIT 64`,c.personaId,c.permissionVersion,...states,nowTick,
      c.sessionId??'',+(!c.sessionId || localChoice),+localChoice,c.sessionId??'')
      .filter(i=>{
        if (i.expiresAt!=null && i.expiresAt<=nowTick) return false;
        const origin=JSON.parse(i.origin);
        if (personal && origin.runtimeGeneration!==c.runtimeGeneration) return false;
        if (i.scope==='personal') {
          if (!scopeOf?.(origin.turnId) || origin.personaId!==c.personaId || origin.permissionVersion!==c.permissionVersion) return false;
          if (personal && !(i.source=personal.localIntent(i))) return false;
          if (!c.sessionId) return true;
          const source=i.sourceEventId && scopeOf(i.sourceEventId);
          // A personal intention may change state outside its original window. Never
          // import its target, reminder authority or the original session.
          if (localChoice && i.source.localChoice && i.scopeSessionId!==c.sessionId && source &&
              (source.sessionId??'')===i.scopeSessionId) {
            i.stateOnly=true;
            return true;
          }
          return i.scopeSessionId===c.sessionId && source?.sessionId===c.sessionId && source.bindingVersion===(c.bindingVersion??null);
        }
        return i.scopeSessionId===(c.sessionId??'') && sameSession(c,origin.turnId);
      });
    // The 32-entry local window and its creation cap predate cross-window
    // choices. Page the additional refs separately, never displace a local one.
    return localChoice ? visible : visible.slice(0,32);
  }
  const active=c=>scopedIntentions(c,[1]);
  const retained=c=>scopedIntentions(c,[1,2],true);
  const planRef=c=>ref(c,'plan',c.personaId,calendar(c)?.revision??0);
  const intentRef=(c,i)=>ref(c,'intent',i.intentId,i.revision);
  // This new, lease-bound handle permits only a state choice. It is not a
  // goalRef: no location, reminder, old clock or execution grant travels.
  const choiceRef=(c,r)=>ref(c,'personal-choice',r.memoryId,r.revision);
  function continuing(c) {
    if (!canChoose(c)) return [];
    return personal.list(c,'goal',{purpose:'context',continuing:true,limit:16});
  }
  const itemRef=(c,i)=>ref(c,'appointment',i.itemId,i.revision);
  const routes=planRoutes({db,scopeOf,routeRef:(c,key)=>ref(c,'route',key,1)});
  function entries(c) {
    return rows(`SELECT a.* FROM appointments a JOIN calendars p USING(planId) JOIN turns t ON t.turnId=a.turnId JOIN wake_scope w USING(wakeId)
      WHERE p.personaId=? AND a.permissionVersion=? AND w.sessionId IS ? AND w.bindingVersion IS ?
      AND a.runtimeGeneration=? AND a.state='scheduled' AND endAt>? ORDER BY startAt LIMIT 32`,c.personaId,c.permissionVersion,
      c.sessionId??null,c.bindingVersion??null,c.runtimeGeneration,clock()).filter(a=>sameSession(c,a.turnId) && authorized({...a,personaId:c.personaId}))
      .filter(a=>{
        const goal=JSON.parse(a.goal);
        if (!personal || goal.kind!=='reminder') return true;
        const i=get('SELECT * FROM intentions WHERE intentId=? AND revision=? AND active=1',goal.intentId,goal.revision);
        if (!i || i.personaId!==c.personaId) return false;
        if (i.scope==='personal') return !!(a.source=personal.localIntent(i));
        return true;
      });
  }
  function anonymousBusy(c,w) {
    if (c.lifeV2!==true) return [];
    const from=w?.startAt??clock(), until=w?.endAt??Number.MAX_SAFE_INTEGER;
    const privateWindows=rows(`SELECT a.*,s.sessionId,s.bindingVersion FROM appointments a JOIN calendars p USING(planId)
      JOIN turns t ON t.turnId=a.turnId JOIN wake_scope s USING(wakeId)
      WHERE p.personaId=? AND a.permissionVersion=? AND a.runtimeGeneration=?
        AND a.state IN ('scheduled','active') AND a.startAt<? AND a.endAt>? ORDER BY a.startAt LIMIT 64`,
      c.personaId,c.permissionVersion,c.runtimeGeneration,until,from)
      .filter(a=>(a.sessionId!==(c.sessionId??null) || a.bindingVersion!==(c.bindingVersion??null)) &&
        authorized({...a,personaId:c.personaId})).map(a=>({startAt:a.startAt,endAt:a.endAt,timeZone:'UTC'}));
    const all=[...privateWindows,...jointWindows(db,c.personaId,from,until)]
      .sort((a,b)=>a.startAt-b.startAt || a.endAt-b.endAt);
    const merged=[];
    for (const slot of all) {
      const last=merged.at(-1);
      if (last && slot.startAt<=last.endAt) last.endAt=Math.max(last.endAt,slot.endAt);
      else if (merged.length<32) merged.push({...slot});
    }
    return merged;
  }
  function stateChoice(intentRef,text,revision,suspended,source) {
    return planInput({intentRef,text,revision,state:suspended?'suspended':'active',scope:'personal',
      stateOnly:true,operations:[suspended?'resume':'suspend','withdraw']},source);
  }
  function view(c,w,s,permits) {
    const nowTick=clock();
    const local=c.lifeV2===true?retained(c):active(c);
    const intents=(w?local:local.slice(0,32)).map(i=>{
      if (i.stateOnly) return stateChoice(intentRef(c,i),i.text,i.revision,i.active===2,i.source);
      const row={intentRef:intentRef(c,i),goalRef:intentRef(c,i),text:i.text,
        ...(c.lifeV2===true && {state:i.active===2?'suspended':'active'})};
      if (c.lifeV3===true) {
        row.scope=i.scope??'session';
        row.readyForReconsider=i.active===1 && (i.reconsiderAt==null || i.reconsiderAt<=nowTick);
        if (i.reconsiderAt!=null) row.reconsiderAt=i.reconsiderAt;
        if (i.expiresAt!=null) row.expiresAt=i.expiresAt;
        if (i.targetKind) row.target={kind:i.targetKind,id:i.targetId,label:i.targetLabel};
      }
      return planInput(row,i.source);
    });
    for (const r of continuing(c)) intents.push(stateChoice(choiceRef(c,r),r.body.text,r.body.revision,r.body.status==='suspended',r));
    const result={status:'plan',observedAt:nowTick,planRef:planRef(c),intentions:intents,
      ...(!w && local.length>32 && {partial:true}),
      items:entries(c).filter(i=>!w || (i.startAt<w.endAt && i.endAt>w.startAt)).map(i=>{
        const goal=JSON.parse(i.goal),completed=c.lifeV2===true && goal.kind==='route'?routes.completed(i.itemId):0;
        return planInput({itemRef:itemRef(c,i),goal:goal.label,timeWindow:{startAt:i.startAt,endAt:i.endAt,timeZone:'UTC'},state:i.state,
          ...(goal.commitmentId && permits && !permits({...i,...c},i.startAt) && {commitmentInvalid:true}),
          ...(goal.kind==='route' && c.lifeV2===true && {progress:{completedLegs:completed,totalLegs:Array.isArray(goal.legs)?goal.legs.length:2}})},i.source);
      })};
    if (c.lifeV2===true) Object.assign(result,{routes:routes.view(c,s),busy:anonymousBusy(c,w)});
    return result;
  }
  // Bind each page to the same authorized visible projection, time window,
  // turn and lease. With two calls per turn any page must be selectable directly.
  function page(c,{timeWindow,pageRef},s,goals) {
    const full={...view(c,timeWindow,s,goals?.permits),...goals?.view(c)};
    if (c.originalPlan) return full;
    const groups=Object.keys(full).filter(key=>Array.isArray(full[key]));
    const empty=()=>({...full,...Object.fromEntries(groups.map(k=>[k,[]]))});
    const pages=[empty()];
    let bytes=0,nodes=0;
    for (const key of groups) for (const item of full[key]) {
      let count=0;
      const size=Buffer.byteLength(JSON.stringify(item,(_,v)=>{count++;return v;}))+1;
      if (size>12288 || count>900) return {status:'rejected',reasonCode:'NEEDS_ATTENTION'};
      if (pages.at(-1)[key].length>=16 || bytes+size>12288 || nodes+count>900) {
        pages.push(empty()); bytes=nodes=0;
      }
      pages.at(-1)[key].push(item);
      bytes+=size; nodes+=count;
    }
    const binding=digest([timeWindow,full]);
    const refs=pages.map((_,index)=>ref(c,'plan-page',binding,index));
    const index=pageRef===undefined?0:refs.indexOf(pageRef);
    if (index<0) return {status:'rejected',reasonCode:'STALE_VERSION'};
    if (pages.length===1) return full;
    return {...pages[index],partial:true,pageRef:refs[index],pages:refs.map(pageRef=>({pageRef})),
      ...(refs[index+1] && {nextPageRef:refs[index+1]})};
  }
  function resolveTarget(s,targetRef) {
    if (!s || !targetRef) return null;
    const dest=s.destinations?.find(d=>d.destinationRef===targetRef);
    if (dest) return {targetKind:'place',targetId:dest.id,targetLabel:dest.name};
    const item=[...(s.items??[]),...(s.inventory??[])].find(i=>i.itemRef===targetRef);
    if (item) return {targetKind:item.object?'object':'item',targetId:item.id,targetLabel:item.name};
    const sight=s.sights?.find(x=>x.sightRef===targetRef);
    if (sight) return {targetKind:'sight',targetId:sight.id,targetLabel:sight.name};
    const fac=s.facilities?.find(f=>f.facilityRef===targetRef);
    if (fac) return {targetKind:'facility',targetId:fac.id,targetLabel:fac.name};
    return null;
  }
  function resolve(c,call,s) {
    const a=call.args;
    if (call.name==='viewPlan') return {scene:s};
    if (call.name==='rememberIntent') {
      const nowTick=clock();
      if (a.operation==='create') {
        if (scopedIntentions(c,[1,2]).length>=32) return null;
        if (a.expiresAt!==undefined && a.expiresAt<=nowTick) return null;
        if (a.reconsiderAt!==undefined && a.expiresAt!==undefined && a.expiresAt<=a.reconsiderAt) return null;
        let resolvedTarget=null;
        if (a.targetRef!==undefined) {
          resolvedTarget=resolveTarget(s,a.targetRef);
          if (!resolvedTarget) return null;
        }
        return {...(resolvedTarget && {target:resolvedTarget})};
      }
      const intention=retained(c).find(i=>intentRef(c,i)===a.intentRef);
      if (!intention) {
        const prior=continuing(c).find(r=>choiceRef(c,r)===a.intentRef);
        if (!prior || !['withdraw',prior.body.status==='open'?'suspend':'resume'].includes(a.operation)) return null;
        return {prior};
      }
      if (a.operation==='suspend' && intention.active!==1 || a.operation==='resume' && intention.active!==2) return null;
      if (a.operation==='revise') {
        if (intention.stateOnly || a.scope==='session' && intention.scopeSessionId!==(c.sessionId??'')) return null;
        const effReconsider=a.reconsiderAt!==undefined?a.reconsiderAt:(intention.reconsiderAt??null);
        const effExpires=a.expiresAt!==undefined?a.expiresAt:(intention.expiresAt??null);
        if (effExpires!=null && effExpires<=nowTick) return null;
        if (effReconsider!=null && effExpires!=null && effExpires<=effReconsider) return null;
        let newTarget=null;
        if (a.targetRef!==undefined) {
          newTarget=resolveTarget(s,a.targetRef);
          if (!newTarget) return null;
        }
        return {...intention,...(newTarget && {newTarget})};
      }
      return intention;
    }
    if (a.planRef!==planRef(c)) return null;
    if (a.operation!=='add') return entries(c).find(i=>itemRef(c,i)===a.itemRef);
    if (entries(c).length>=32) return null;
    const intention=active(c).find(i=>intentRef(c,i)===a.goalRef);
    if (intention) {
      if (intention.reconsiderAt!=null && a.timeWindow.startAt<intention.reconsiderAt) return null;
      if (intention.expiresAt!=null && a.timeWindow.startAt>=intention.expiresAt) return null;
      return {goal:{kind:'reminder',intentId:intention.intentId,revision:intention.revision,label:intention.text}};
    }
    const canMove=JSON.parse(person(c.personaId).tools).includes('move');
    const route=c.lifeV2===true && canMove && routes.resolve(c,s,a.goalRef);
    if (route) return {goal:route};
    const exit=s.destinations.find(x=>x.destinationRef===a.goalRef);
    if (exit && canMove) return {goal:{kind:'move',from:s.actor.place,
      to:exit.id,label:exit.name,positionRevision:s.actor.revision}};
  }
  function emit(c,receiptId,type,visible,streamId,seq) {
    const eventId=uid(), source=scopeOf ? scopeOf(c.turnId) : c;
    if (!source) throw Error('MISSING_SCOPE');
    const result=publish({schemaVersion:1,eventId,receiptId,worldInstanceId,streamId,seq,
      sessionId:source.sessionId,bindingVersion:source.bindingVersion,personaId:c.personaId,turnId:c.turnId,
      rootEventId:c.rootEventId,type,visible,occurredAt:clock()});
    if (typeof result?.then==='function') Promise.resolve(result).catch(()=>{});
    if (result===false || typeof result?.then==='function') throw Error('PUBLICATION_FAILED');
    return {visible,eventIds:[eventId]};
  }
  // Each edit has its own I06 command and receipt. Only the initial committed
  // item can fund its I02 child, including for plans saved by older versions.
  function reminderParent(itemId) {
    return get(`SELECT t.* FROM facts f JOIN turns t USING(turnId,rootEventId)
      WHERE f.streamId=? AND f.streamSeq=1 AND f.kind='plan.changed' AND f.schemaVersion=1`,itemId);
  }
  function reminderLimit(c,goal,startAt,itemId) {
    const parent=itemId?reminderParent(itemId):get('SELECT * FROM turns WHERE turnId=? AND rootEventId=?',c.turnId,c.rootEventId);
    if (!parent || parent.personaId!==c.personaId || !sameSession(c,parent.turnId) ||
        !active(c).some(i=>i.intentId===goal.intentId && i.revision===goal.revision)) return 'STALE_VERSION';
    if (!intentReady(goal.intentId,goal.revision,startAt)) return 'STALE_VERSION';
    // Only compare durations. Host and world epochs need not coincide and a
    // frozen world never extends a host deadline. I02/I04 recheck at use.
    if ((startAt-clock())*1000>=parent.rootDeadline-now()) return 'ROOT_DEADLINE';
    if (!canDeriveTurn(db,parent) || (rootAvailable && !rootAvailable(parent.rootEventId))) return 'ROOT_LIMIT';
  }
  function intentReady(intentId,revision,at=clock()) {
    const row=get('SELECT * FROM intentions WHERE intentId=? AND active=1 AND revision=?',intentId,revision);
    if (!row || personal && row.scope==='personal' && !personal.localIntent(row)) return false;
    if (row.expiresAt!=null && row.expiresAt<=at) return false;
    if (row.reconsiderAt!=null && row.reconsiderAt>at) return false;
    return true;
  }
  function apply(c,call,target,receiptId) {
    const a=call.args;
    if (call.name==='viewPlan') return {visible:view(c,a.timeWindow,target.scene)};
    if (call.name==='rememberIntent') {
      if (target.prior) {
        const {prior}=target,operation=a.operation;
        const result=intentions.choose(c,prior,operation,receiptId);
        // The personal revision is global; I08 streams are world-local.
        return emit(c,receiptId,'intent.changed',{status:'committed',operation,...(operation!=='withdraw' && {
          scope:'personal',state:operation==='suspend'?'suspended':'active',stateOnly:true,intentRef:choiceRef(c,result)})},
          digest(['personal-choice',result.memoryId,result.revision]),1);
      }
      const intentId=target.intentId??uid();
      const revision=(target.revision??0)+1;
      const keep=a.operation!=='withdraw';
      const v3=c.lifeV3===true;
      const resolvedTarget=v3?(target.newTarget??target.target??(target.targetKind?{targetKind:target.targetKind,targetId:target.targetId,targetLabel:target.targetLabel}:undefined)):undefined;
      const scope=v3?(a.scope??target.scope):undefined;
      const reconsiderAt=v3?(a.reconsiderAt!==undefined?a.reconsiderAt:target.reconsiderAt):undefined;
      const expiresAt=v3?(a.expiresAt!==undefined?a.expiresAt:target.expiresAt):undefined;
      const sourceEventId=v3?(a.operation==='create'?(c.turnId):target.sourceEventId):undefined;
      intentions.save(c,{intentId,revision,keep,text:a.text,receiptId,operation:a.operation,
        reconsiderAt,expiresAt,target:resolvedTarget,sourceEventId,scope});
      return emit(c,receiptId,'intent.changed',{status:'committed',operation:a.operation,
        ...(keep?{...(a.text!==undefined && {text:a.text}),intentRef:intentRef(c,{intentId,revision}),
          ...(c.lifeV2===true && {state:a.operation==='suspend'||a.operation==='revise' && target.active===2?'suspended':'active'}),
          ...(target.stateOnly?{scope:'personal',stateOnly:true}:c.lifeV3===true && {scope:scope??'session',
            ...(reconsiderAt!=null && {reconsiderAt}),
            ...(expiresAt!=null && {expiresAt}),
            ...(resolvedTarget && {target:{kind:resolvedTarget.targetKind,id:resolvedTarget.targetId,label:resolvedTarget.targetLabel}})})}:{})},intentId,revision);
    }
    const old=calendar(c);
    const planId=old?.planId??uid(), itemId=target.itemId??uid();
    const w=a.timeWindow??target;
    const goal=target.itemId?JSON.parse(target.goal):target.goal;
    if (a.operation!=='cancel' && (w.startAt<clock() || get(`SELECT 1 FROM appointments WHERE planId=? AND itemId<>?
      AND state IN (${c.lifeV2===true?"'scheduled','active'":"'scheduled'"}) AND startAt<? AND endAt>? AND permissionVersion=? AND runtimeGeneration=?`,
      planId,itemId,w.endAt,w.startAt,c.permissionVersion,c.runtimeGeneration) ||
      jointBusy(db,c.personaId,w.startAt,w.endAt,['move','route'].includes(goal.kind)))) return {visible:{status:'rejected',reasonCode:'CONFLICT'}};
    if (a.operation!=='cancel') {
      if (goal.kind==='reminder') {
        const reasonCode=reminderLimit(c,goal,w.startAt,target.itemId);
        if (reasonCode) return {visible:{status:'rejected',reasonCode}};
      }
    }
    if (old) run('UPDATE calendars SET revision=revision+1 WHERE planId=?',planId);
    else run('INSERT INTO calendars VALUES(?,?,1)',c.personaId,planId);
    const revision=(target.revision??0)+1;
    const state=a.operation==='cancel'?'cancelled':'scheduled';
    if (a.operation==='add') run('INSERT INTO appointments VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',itemId,planId,revision,w.startAt,w.endAt,
      state,JSON.stringify(target.goal),c.turnId,c.rootEventId,receiptId,c.permissionVersion,c.runtimeGeneration);
    else run('UPDATE appointments SET revision=?,startAt=?,endAt=?,state=?,turnId=?,rootEventId=?,receiptId=? WHERE itemId=? AND revision=?',
      revision,w.startAt,w.endAt,state,c.turnId,c.rootEventId,receiptId,itemId,target.revision);
    run('INSERT INTO plan_authority VALUES(?,?)',receiptId,binding(get('SELECT * FROM appointments WHERE itemId=?',itemId),c.personaId));
    return emit(c,receiptId,'plan.changed',{status:state,operation:a.operation,planRef:planRef(c),itemRef:itemRef(c,{itemId,revision}),
      timeWindow:{startAt:w.startAt,endAt:w.endAt,timeZone:'UTC'}},itemId,revision);
  }
  function binding(a,personaId) {
    return digest([a.itemId,a.revision,a.planId,personaId,a.startAt,a.endAt,a.goal,a.turnId,a.rootEventId,
      a.receiptId,a.permissionVersion,a.runtimeGeneration]);
  }
  function authorized(a) {
    if (!scopeOf?.(a.turnId)) return false;
    const row=get(`SELECT w.origin,w.response FROM world_calls w JOIN plan_authority g ON w.receipt_id=g.receiptId
      WHERE g.receiptId=? AND g.binding=?`,a.receiptId,binding(a,a.personaId));
    if (!row) return false;
    const source=JSON.parse(row.origin),result=JSON.parse(row.response);
    return source.name==='changePlan' && source.personaId===a.personaId && source.turnId===a.turnId &&
      source.rootEventId===a.rootEventId && result.receiptId===a.receiptId && result.outcome==='committed' &&
      result.visible.status==='scheduled';
  }
  function blockedMovement(eventId,personaId) {
    const a=get(`SELECT a.*,c.personaId FROM plan_receipts r JOIN facts f USING(eventId,receiptId)
      JOIN appointments a ON a.itemId=r.itemId AND a.revision=r.revision+1 AND a.receiptId=r.sourceReceipt
      JOIN calendars c USING(planId) JOIN plan_outcomes o ON o.itemId=a.itemId AND o.revision=r.revision
      WHERE r.eventId=? AND c.personaId=? AND r.status='blocked' AND a.state='blocked' AND o.state='blocked'
        AND o.sourceReceipt=r.sourceReceipt AND f.streamId=a.itemId AND f.streamSeq=a.revision
        AND f.turnId=a.turnId AND f.rootEventId=a.rootEventId AND f.kind='plan.changed'`,eventId,personaId);
    if (!a || !['move','route'].includes(JSON.parse(a.goal).kind) || !authorized({...a,revision:a.revision-1})) return null;
    return {...a,...scopeOf(a.turnId)};
  }
  function settle(grant,move) {
    const {itemId,revision,lease}=grant;
    if (!schedule.start(grant)) return 'stale';
    return tx(()=>{
      const a=get(`SELECT a.*,p.personaId,d.untilMs FROM appointments a JOIN calendars p USING(planId)
        JOIN due_dispatch d USING(itemId,revision) WHERE a.itemId=? AND a.revision=? AND d.lease=? AND d.state='executing' AND a.state='scheduled'`,itemId,revision,lease);
      if (!a || a.untilMs<=now() || clock()<a.startAt) return 'stale';
      if (!authorized(a)) {
        schedule.finish(grant,'NEEDS_ATTENTION');
        return 'NEEDS_ATTENTION';
      }
      const p=person(a.personaId), goal=JSON.parse(a.goal);
      let status='blocked', execution, movementEvidence, parent;
      if (clock()>=a.endAt) status='expired';
      else if (p?.enabled && p.permissionVersion===a.permissionVersion && p.runtimeGeneration===a.runtimeGeneration) {
        if ((goal.kind==='move' || goal.kind==='route') && JSON.parse(p.tools).includes('move') &&
            !jointBusy(db,a.personaId,a.startAt,a.endAt,true)) {
          const routeStep=goal.kind==='route' && routes.next(a,goal);
          const step=routeStep?.step??1, leg=routeStep?.goal??goal;
          if (goal.kind!=='route' || routeStep) execution=move({...a,...scopeOf(a.turnId)},leg,step);
          if (execution?.outcome==='committed') {
            // A move may also end participation. Only the physical effect proves arrival.
            const row=get('SELECT evidence_id,fact FROM world_effects WHERE receipt_id=?',execution.receiptId);
            const fact=row && JSON.parse(row.fact);
            if (fact?.type!=='presence.moved' || fact.personaId!==a.personaId || fact.from.place!==leg.from ||
                fact.to.place!==leg.to || fact.afterRevision!==execution.afterRevision ||
                !execution.evidenceIds.includes(row.evidence_id)) throw Error('INVALID_MOVE_EVIDENCE');
            movementEvidence=row.evidence_id;
            if (goal.kind==='route') {
              routes.progress(a,step,leg,execution,{...row,afterRevision:fact.afterRevision});
              const totalLegs=Array.isArray(goal.legs)?goal.legs.length:2;
              status=step<totalLegs?'progressed':'completed';
            } else status='completed';
          }
        }
        if (goal.kind==='reminder' && intentReady(goal.intentId,goal.revision)) {
          parent=reminderParent(itemId);
          if (parent?.personaId===a.personaId && sameSession(scopeOf(a.turnId),parent.turnId)) {
            status=parent.rootDeadline>now()?'due':'expired';
          }
        }
      }
      if (now()>=a.untilMs) throw Error('EXPIRED_LEASE');
      if (status==='progressed') {
        schedule.finish(grant,status);
        return status;
      }
      run('INSERT INTO plan_outcomes VALUES(?,?,?,?,?,?,?)',itemId,revision,execution?.activityId??null,
        execution?.receiptId??null,movementEvidence??null,status,a.receiptId);
      schedule.finish(grant,status,parent,a);
      run('UPDATE appointments SET state=?,revision=revision+1 WHERE itemId=? AND revision=?',status,itemId,revision);
      run('UPDATE calendars SET revision=revision+1 WHERE planId=?',a.planId);
      const receipt=uid();
      let eventId=null;
      if (p?.enabled && p.permissionVersion===a.permissionVersion && p.runtimeGeneration===a.runtimeGeneration)
        [eventId]=emit(a,receipt,'plan.changed',{status,goal:goal.kind==='reminder' && status!=='due'?'提醒':goal.label},itemId,revision+1).eventIds;
      run('INSERT INTO plan_receipts VALUES(?,?,?,?,?,?)',receipt,itemId,revision,a.receiptId,status,eventId);
      if (now()>=a.untilMs) throw Error('EXPIRED_LEASE');
      return status;
    });
  }
  // Scheduler reuses a stable source and delegates consumption to the runtime.
  // A reminder is a chance to reconsider, never a decision or automatic inference.
  function reminderTarget(itemId,personaId,parentTaskRef) {
    const source=scopeOf?.(parentTaskRef);
    if (!source) return null;
    const r=get(`SELECT a.goal,pr.receiptId dueReceipt FROM reconsider r JOIN appointments a USING(itemId)
      JOIN facts f ON f.streamId=a.itemId AND f.streamSeq=1 AND f.kind='plan.changed' AND f.schemaVersion=1
      JOIN turns t ON t.turnId=r.parentTaskRef AND t.turnId=f.turnId AND t.rootEventId=f.rootEventId AND t.personaId=r.personaId
      JOIN plan_receipts pr ON pr.itemId=r.itemId AND pr.status='due'
      WHERE r.itemId=? AND r.personaId=? AND r.parentTaskRef=? AND r.untilTick>?
      AND a.state='due' AND r.outcome IN ('pending','queued') AND min(t.rootDeadline,r.deadline)>?`,
      itemId,personaId,parentTaskRef,clock(),now());
    if (!r) return null;
    const goal=JSON.parse(r.goal);
    if (!intentReady(goal.intentId,goal.revision)) return null;
    const actor=person(personaId);
    const intent=active({...source,personaId,permissionVersion:actor?.permissionVersion,runtimeGeneration:actor?.runtimeGeneration})
      .find(i=>i.intentId===goal.intentId && i.revision===goal.revision);
    return intent && {intentReceipt:intent.receiptId,dueReceipt:r.dueReceipt};
  }
  function reminderDelivery(target,personaId) {
    const permission=person(personaId)?.permissionVersion;
    const state=receiptId=>get(`SELECT CASE WHEN o.state='confirmed' AND
        (i.commitRef IS NULL OR i.filtered<>0 OR i.cursor<>f.seq OR o.permissionVersion IS NOT ?)
        THEN 'NEEDS_ATTENTION' ELSE o.state END AS state
      FROM facts f JOIN outbox o USING(eventId) LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
      WHERE f.receiptId=? AND o.consumerId='personal' AND o.recipientRef=? AND o.purpose='memory'`,
      permission??null,receiptId,personaId)?.state;
    const states=[state(target.intentReceipt),state(target.dueReceipt)];
    if (states.includes(undefined) || states.includes('NEEDS_ATTENTION')) return 'NEEDS_ATTENTION';
    return states.every(s=>s==='confirmed') ? 'confirmed' : 'pending';
  }
  function validReminder(itemId,personaId,parentTaskRef) {
    const target=reminderTarget(itemId,personaId,parentTaskRef);
    return !!target && reminderDelivery(target,personaId)==='confirmed';
  }
  const schedule=planSchedule({db,tx,clock,now,person,rootAvailable,reminderTarget,reminderDelivery,validReminder});
  const hasActiveRoute=personaId=>!!activeRouteOf(db,personaId,clock(),person?.(personaId));
  function depart({personaId}) {
    schedule.depart(personaId);
    const plan=calendar({personaId});
    if (!plan) return;
    const changed=db.prepare(`UPDATE appointments SET state='expired',revision=revision+1
      WHERE planId=? AND state IN ('scheduled','active')`).run(plan.planId);
    if (changed.changes) run('UPDATE calendars SET revision=revision+1 WHERE planId=?',plan.planId);
  }
  return {depart,view,page,resolve,apply,observeRoute:routes.observe,repairSchedule:schedule.repairSchedule,
    due:schedule.due,acquire:schedule.acquire,settle,blockedMovement,remind:schedule.remind,validReminder,hasActiveRoute};
}

export function activeRouteOf(db,personaId,at,personRow=null) {
  if (!personaId || !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='appointments'").get()) return null;
  const p=personRow??db.prepare('SELECT enabled,permissionVersion,runtimeGeneration FROM people WHERE personaId=?').get(personaId);
  if (!p?.enabled) return null;
  return db.prepare(`SELECT a.itemId,a.revision,a.startAt,a.endAt FROM appointments a JOIN calendars c USING(planId)
    WHERE c.personaId=? AND a.permissionVersion=? AND a.runtimeGeneration=?
      AND a.state='scheduled' AND a.endAt>? AND json_extract(a.goal,'$.kind')='route'
    ORDER BY a.startAt,a.itemId LIMIT 1`).get(personaId,p.permissionVersion,p.runtimeGeneration,at)??null;
}
