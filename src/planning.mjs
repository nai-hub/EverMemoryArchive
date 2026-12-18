import {digest} from './runtime.mjs';
import {createHmac,randomUUID as uid} from 'node:crypto';

// Plan entries are authority, not a projection of intent text. Only a current
// adjacent destination grants deterministic movement. Other goals are reminders.
export function planning({db,tx,clock,now,person,publish,worldInstanceId,scopeOf}) {
  db.exec(`CREATE TABLE IF NOT EXISTS intentions(
    intentId TEXT PRIMARY KEY, personaId TEXT NOT NULL, permissionVersion INTEGER NOT NULL,
    text TEXT NOT NULL, revision INTEGER NOT NULL, active INTEGER NOT NULL, receiptId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS intent_scope(intentId TEXT PRIMARY KEY REFERENCES intentions,sessionId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plan_authority(receiptId TEXT PRIMARY KEY,binding TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plan_receipts(receiptId TEXT PRIMARY KEY,itemId TEXT NOT NULL,revision INTEGER NOT NULL,
      sourceReceipt TEXT NOT NULL,status TEXT NOT NULL,eventId TEXT UNIQUE,UNIQUE(itemId,revision));
    CREATE INDEX IF NOT EXISTS intent_owner ON intentions(personaId,active);
    CREATE TABLE IF NOT EXISTS calendars(personaId TEXT PRIMARY KEY,planId TEXT UNIQUE NOT NULL,revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS appointments(itemId TEXT PRIMARY KEY, planId TEXT NOT NULL REFERENCES calendars(planId),
      revision INTEGER NOT NULL, startAt INTEGER NOT NULL,endAt INTEGER NOT NULL, state TEXT NOT NULL,
      goal TEXT NOT NULL,turnId TEXT NOT NULL,rootEventId TEXT NOT NULL,receiptId TEXT NOT NULL,
      permissionVersion INTEGER NOT NULL,runtimeGeneration INTEGER NOT NULL, CHECK(startAt<endAt));
    CREATE INDEX IF NOT EXISTS plan_due ON appointments(state,startAt);
    CREATE TABLE IF NOT EXISTS plan_outcomes(itemId TEXT REFERENCES appointments,revision INTEGER,
      activityId TEXT UNIQUE,actionReceipt TEXT UNIQUE,evidenceId TEXT UNIQUE,state TEXT NOT NULL,
      sourceReceipt TEXT NOT NULL,PRIMARY KEY(itemId,revision));
    CREATE TABLE IF NOT EXISTS reconsider(itemId TEXT PRIMARY KEY REFERENCES appointments,personaId TEXT NOT NULL,
      parentTaskRef TEXT NOT NULL,deadline INTEGER NOT NULL,permissionVersion INTEGER NOT NULL,
      runtimeGeneration INTEGER NOT NULL,untilTick INTEGER NOT NULL,outcome TEXT NOT NULL DEFAULT 'pending');
    CREATE TABLE IF NOT EXISTS reminder_attempts(itemId TEXT PRIMARY KEY REFERENCES reconsider,attempts INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS due_dispatch(itemId TEXT REFERENCES appointments,revision INTEGER,
      lease TEXT NOT NULL,untilMs INTEGER NOT NULL,attempts INTEGER NOT NULL,state TEXT NOT NULL,
      PRIMARY KEY(itemId,revision));`);
  const get=(sql,...a)=>db.prepare(sql).get(...a);
  const run=(sql,...a)=>db.prepare(sql).run(...a);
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
  function active(c) {
    return rows(`SELECT i.*,w.origin FROM intentions i JOIN intent_scope s USING(intentId)
      JOIN world_calls w ON w.receipt_id=i.receiptId WHERE i.personaId=? AND i.permissionVersion=?
      AND s.sessionId=? AND active=1 ORDER BY i.rowid DESC LIMIT 32`,c.personaId,c.permissionVersion,c.sessionId??'')
      .filter(i=>sameSession(c,JSON.parse(i.origin).turnId));
  }
  const planRef=c=>ref(c,'plan',c.personaId,calendar(c)?.revision??0);
  const intentRef=(c,i)=>ref(c,'intent',i.intentId,i.revision);
  const itemRef=(c,i)=>ref(c,'appointment',i.itemId,i.revision);
  function entries(c) {
    return rows(`SELECT a.* FROM appointments a JOIN calendars p USING(planId) JOIN turns t ON t.turnId=a.turnId JOIN wake_scope w USING(wakeId)
      WHERE p.personaId=? AND a.permissionVersion=? AND w.sessionId IS ? AND w.bindingVersion IS ?
      AND a.runtimeGeneration=? AND a.state='scheduled' AND endAt>? ORDER BY startAt LIMIT 32`,c.personaId,c.permissionVersion,
      c.sessionId??null,c.bindingVersion??null,c.runtimeGeneration,clock()).filter(a=>sameSession(c,a.turnId) && authorized({...a,personaId:c.personaId}));
  }
  function view(c,w) {
    return {status:'plan',observedAt:clock(),planRef:planRef(c),
      intentions:active(c).map(i=>({intentRef:intentRef(c,i),goalRef:intentRef(c,i),text:i.text})),
      items:entries(c).filter(i=>!w || (i.startAt<w.endAt && i.endAt>w.startAt)).map(i=>({
        itemRef:itemRef(c,i),goal:JSON.parse(i.goal).label,timeWindow:{startAt:i.startAt,endAt:i.endAt,timeZone:'UTC'},state:i.state}))};
  }
  function resolve(c,call,s) {
    const a=call.args;
    if (call.name==='viewPlan') return {};
    if (call.name==='rememberIntent') {
      if (a.operation==='create') return active(c).length<32 ? {} : null;
      return active(c).find(i=>intentRef(c,i)===a.intentRef);
    }
    if (a.planRef!==planRef(c)) return null;
    if (a.operation!=='add') return entries(c).find(i=>itemRef(c,i)===a.itemRef);
    if (entries(c).length>=32) return null;
    const intention=active(c).find(i=>intentRef(c,i)===a.goalRef);
    if (intention) return {goal:{kind:'reminder',intentId:intention.intentId,revision:intention.revision,label:intention.text}};
    const exit=s.destinations.find(x=>x.destinationRef===a.goalRef);
    if (exit && JSON.parse(person(c.personaId).tools).includes('move')) return {goal:{kind:'move',from:s.actor.place,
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
  function apply(c,call,target,receiptId) {
    const a=call.args;
    if (call.name==='viewPlan') return {visible:view(c,a.timeWindow)};
    if (call.name==='rememberIntent') {
      const intentId=target.intentId??uid();
      const revision=(target.revision??0)+1;
      const keep=a.operation!=='withdraw';
      if (a.operation==='create') run('INSERT INTO intentions VALUES(?,?,?,?,1,1,?)',intentId,c.personaId,c.permissionVersion,a.text,receiptId);
      else run('UPDATE intentions SET text=?,active=?,revision=?,receiptId=? WHERE intentId=?',a.text??target.text,+keep,revision,receiptId,intentId);
      if (a.operation==='create') run('INSERT INTO intent_scope VALUES(?,?)',intentId,c.sessionId??'');
      return emit(c,receiptId,'intent.changed',{status:'committed',operation:a.operation,
        ...(keep?{text:a.text,intentRef:intentRef(c,{intentId,revision})}:{})},intentId,revision);
    }
    const old=calendar(c);
    const planId=old?.planId??uid(), itemId=target.itemId??uid();
    const w=a.timeWindow??target;
    if (a.operation!=='cancel' && (w.startAt<clock() || get(`SELECT 1 FROM appointments WHERE planId=? AND itemId<>?
      AND state='scheduled' AND startAt<? AND endAt>? AND permissionVersion=? AND runtimeGeneration=?`,
      planId,itemId,w.endAt,w.startAt,c.permissionVersion,c.runtimeGeneration))) return {visible:{status:'rejected',reasonCode:'CONFLICT'}};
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
  function due() {
    return rows(`SELECT a.itemId,a.revision FROM appointments a LEFT JOIN due_dispatch d USING(itemId,revision)
      WHERE a.state='scheduled' AND a.startAt<=? AND (d.state IS NULL OR (d.state IN ('leased','executing') AND d.untilMs<=?))
      ORDER BY a.startAt,a.itemId LIMIT 32`,clock(),now());
  }
  function acquire({itemId,revision}) {
    return tx(()=>{
      const item=get("SELECT * FROM appointments WHERE itemId=? AND revision=? AND state='scheduled'",itemId,revision);
      if (!item || item.startAt>clock()) return null;
      const prev=get('SELECT * FROM due_dispatch WHERE itemId=? AND revision=?',itemId,revision);
      const t=now();
      if (prev && (!['leased','executing'].includes(prev.state)||prev.untilMs>t)) return null;
      if (prev?.attempts>=3) {run("UPDATE due_dispatch SET state='NEEDS_ATTENTION' WHERE itemId=? AND revision=?",itemId,revision);return null;}
      const lease=uid();
      run(`INSERT INTO due_dispatch VALUES(?,?,?,?,1,'leased') ON CONFLICT(itemId,revision) DO UPDATE SET
        state='leased',lease=excluded.lease,untilMs=excluded.untilMs,attempts=attempts+1`,itemId,revision,lease,t+3000);
      return {itemId,revision,lease};
    });
  }
  function settle(grant,move) {
    const {itemId,revision,lease}=grant;
    // Consume the grant even if publication later rolls back.
    if (!tx(()=>run(`UPDATE due_dispatch SET state='executing' WHERE itemId=? AND revision=? AND lease=?
      AND state='leased' AND untilMs>?`,itemId,revision,lease,now()).changes)) return 'stale';
    return tx(()=>{
      const a=get(`SELECT a.*,p.personaId,d.untilMs FROM appointments a JOIN calendars p USING(planId)
        JOIN due_dispatch d USING(itemId,revision) WHERE a.itemId=? AND a.revision=? AND d.lease=? AND d.state='executing' AND a.state='scheduled'`,itemId,revision,lease);
      if (!a || a.untilMs<=now() || clock()<a.startAt) return 'stale';
      if (!authorized(a)) {
        run("UPDATE due_dispatch SET state='NEEDS_ATTENTION' WHERE itemId=? AND revision=?",itemId,revision);
        return 'NEEDS_ATTENTION';
      }
      const p=person(a.personaId), goal=JSON.parse(a.goal);
      let status='blocked', execution, movementEvidence;
      if (clock()>=a.endAt) status='expired';
      else if (p?.enabled && p.permissionVersion===a.permissionVersion && p.runtimeGeneration===a.runtimeGeneration) {
        if (goal.kind==='move' && JSON.parse(p.tools).includes('move')) {
          execution=move({...a,...scopeOf(a.turnId)},goal);
          if (execution?.outcome==='committed') {
            // A move may also end participation. Only the physical effect proves arrival.
            const row=get('SELECT evidence_id,fact FROM world_effects WHERE receipt_id=?',execution.receiptId);
            const fact=row && JSON.parse(row.fact);
            if (fact?.type!=='presence.moved' || fact.personaId!==a.personaId || fact.to.place!==goal.to ||
                !execution.evidenceIds.includes(row.evidence_id)) throw Error('INVALID_MOVE_EVIDENCE');
            movementEvidence=row.evidence_id;
            status='completed';
          }
        }
        if (goal.kind==='reminder' && get('SELECT 1 FROM intentions WHERE intentId=? AND active=1 AND revision=?',goal.intentId,goal.revision)) status='due';
      }
      if (now()>=a.untilMs) throw Error('EXPIRED_LEASE');
      run('INSERT INTO plan_outcomes VALUES(?,?,?,?,?,?,?)',itemId,revision,execution?.activityId??null,
        execution?.receiptId??null,movementEvidence??null,status,a.receiptId);
      if (status==='due') run(`INSERT INTO reconsider(itemId,personaId,parentTaskRef,deadline,permissionVersion,runtimeGeneration,untilTick)
        VALUES(?,?,?,?,?,?,?)`,itemId,a.personaId,a.turnId,now()+60000,a.permissionVersion,a.runtimeGeneration,a.endAt);
      run("UPDATE due_dispatch SET state='acknowledged' WHERE itemId=? AND revision=?",itemId,revision);
      run('UPDATE appointments SET state=?,revision=revision+1 WHERE itemId=?',status,itemId);
      run('UPDATE calendars SET revision=revision+1 WHERE planId=?',a.planId);
      const receipt=uid();
      let eventId=null;
      if (p?.enabled && p.permissionVersion===a.permissionVersion && p.runtimeGeneration===a.runtimeGeneration)
        [eventId]=emit(a,receipt,'plan.changed',{status,goal:goal.label},itemId,revision+1).eventIds;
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
      JOIN plan_receipts pr ON pr.itemId=r.itemId AND pr.status='due'
      WHERE r.itemId=? AND r.personaId=? AND r.parentTaskRef=? AND r.untilTick>?
      AND a.state='due' AND r.outcome IN ('pending','queued')`,itemId,personaId,parentTaskRef,clock());
    if (!r) return null;
    const goal=JSON.parse(r.goal);
    const intent=active({...source,personaId,permissionVersion:person(personaId)?.permissionVersion})
      .find(i=>i.intentId===goal.intentId && i.revision===goal.revision);
    return intent && {intentReceipt:intent.receiptId,dueReceipt:r.dueReceipt};
  }
  function reminderDelivery(target,personaId) {
    const state=receiptId=>get(`SELECT o.state FROM facts f JOIN outbox o USING(eventId)
      WHERE f.receiptId=? AND o.consumerId='personal' AND o.recipientRef=? AND o.purpose='memory'`,receiptId,personaId)?.state;
    const states=[state(target.intentReceipt),state(target.dueReceipt)];
    if (states.includes(undefined) || states.includes('NEEDS_ATTENTION')) return 'NEEDS_ATTENTION';
    return states.every(s=>s==='confirmed') ? 'confirmed' : 'pending';
  }
  function validReminder(itemId,personaId,parentTaskRef) {
    const target=reminderTarget(itemId,personaId,parentTaskRef);
    return !!target && reminderDelivery(target,personaId)==='confirmed';
  }
  function remind(runtime) {
    const pending=rows("SELECT * FROM reconsider WHERE outcome='pending' ORDER BY rowid LIMIT 32");
    let attempted=0;
    for (const r of pending) {
      const target=reminderTarget(r.itemId,r.personaId,r.parentTaskRef);
      if (target) {
        const delivery=reminderDelivery(target,r.personaId);
        if (delivery==='pending') continue;
        if (delivery==='NEEDS_ATTENTION') {
          tx(()=>run("UPDATE reconsider SET outcome='NEEDS_ATTENTION' WHERE itemId=? AND outcome='pending'",r.itemId));
          continue;
        }
      }
      // Persist the attempt before offering a wake. A lost ACK reuses the same source.
      const attempt=tx(()=>{
        if (!get("SELECT 1 FROM reconsider WHERE itemId=? AND outcome='pending'",r.itemId)) return;
        const n=get('SELECT attempts FROM reminder_attempts WHERE itemId=?',r.itemId)?.attempts??0;
        if (n>=3) {
          run("UPDATE reconsider SET outcome='NEEDS_ATTENTION' WHERE itemId=?",r.itemId);
          return;
        }
        run(`INSERT INTO reminder_attempts VALUES(?,1) ON CONFLICT(itemId) DO UPDATE SET attempts=attempts+1`,r.itemId);
        return n+1;
      });
      if (!attempt) continue;
      attempted++;
      let outcome='expired';
      try {
        const p=person(r.personaId);
        if (p?.enabled && p.permissionVersion===r.permissionVersion && p.runtimeGeneration===r.runtimeGeneration &&
            now()<r.deadline && validReminder(r.itemId,r.personaId,r.parentTaskRef)) {
          const wakeId=runtime.signal({personaId:r.personaId,sourceId:`reminder:${r.itemId}`,contentRef:'plan-due',
            deadline:r.deadline,parentTaskRef:r.parentTaskRef,reminder:{itemId:r.itemId,permissionVersion:r.permissionVersion,
              runtimeGeneration:r.runtimeGeneration}});
          if (wakeId) {
            const ack=runtime.consume(wakeId);
            if (!runtime.confirm(ack)) throw Error('UNCONFIRMED_WAKE');
            outcome=ack.outcome;
          }
        }
      } catch { outcome=attempt===3?'NEEDS_ATTENTION':'pending'; }
      tx(()=>run("UPDATE reconsider SET outcome=? WHERE itemId=? AND outcome='pending'",outcome,r.itemId));
    }
    return attempted;
  }
  return {view,resolve,apply,due,acquire,settle,remind,validReminder};
}
