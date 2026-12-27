// I11, not a persona tool. Only trusted host ports can exchange these data.
// Registry rows contain opaque keys and proofs, never the private projection.
import {randomUUID} from 'node:crypto';
import {digest} from './runtime.mjs';
import {exact,requireThat as check} from './town-identity.mjs';
import {residentSQL} from './residents.mjs';

const maxRecoveries=3;
const open="stage!='DONE'";
const proof=r=>digest([r.transferId,r.soulId,r.fromWorld,r.toWorld,r.generation,r.sourceId,r.targetId]);
const header=r=>({schemaVersion:1,transferId:r.transferId,soulId:r.soulId,fromWorld:r.fromWorld,
  toWorld:r.toWorld,generation:r.generation,sourceTick:r.sourceTick,seq:r.seq});
function sql(db) {
  return {one:(s,...p)=>db.prepare(s).get(...p),all:(s,...p)=>db.prepare(s).all(...p),
    write:(s,...p)=>check(db.prepare(s).run(...p).changes===1,'CONFLICT')};
}

export function passagePort({db,tx,tick,version,bumpVersion,identity,presence,core,room,channels,geography,growth,personal,active}) {
  const {one,all,write}=sql(db),kernel=core.passage;
  db.exec(`CREATE TABLE IF NOT EXISTS town_passages(
    transferId TEXT PRIMARY KEY,proof TEXT NOT NULL,personaId TEXT NOT NULL,stage TEXT NOT NULL,
    tick INTEGER NOT NULL,receipt TEXT UNIQUE NOT NULL,eventId TEXT UNIQUE NOT NULL,rootEventId TEXT NOT NULL,
    kind TEXT NOT NULL,cutoff INTEGER,privateState TEXT,summary TEXT) STRICT`);
  const occupied=id=>!!one('SELECT 1 FROM town_people WHERE id=? UNION ALL SELECT 1 FROM town_training WHERE id=?',id,id);
  function candidates() {
    return all(`SELECT p.personaId,p.soulId,p.generation,t.name FROM town_presence p JOIN town_people t ON p.personaId=t.id
      WHERE ${residentSQL(db,'p.personaId')}`).map(p=>({...p,
      activities:all(`SELECT action FROM mat_activities WHERE personaId=? AND status IN ('active','paused')
        UNION SELECT 'joint' FROM joint_participants WHERE personaId=? AND state='active'`,p.personaId,p.personaId).map(a=>a.action),
      items:all('SELECT name FROM world_entities WHERE holderId=? ORDER BY rowid',p.personaId).map(i=>i.name)}));
  }
  const get=r=>{
    const row=one('SELECT * FROM town_passages WHERE transferId=?',r.transferId);
    check(!row || row.proof===proof(r),'CONFLICT');return row;
  };
  const ctx=(r,source)=>({...header(r),personaId:source?r.sourceId:r.targetId,placeId:r.placeId,
    returning:!!r.isReturn,tick:tick()});
  function begin(r,id,kind,privateState=null,summary=null) {
    write(`INSERT INTO town_passages VALUES(?,?,?,'STAGED',?,?,?,?,?,NULL,?,?)`,r.transferId,proof(r),id,tick(),
      randomUUID(),randomUUID(),digest(['I11',r.commandDigest,r.transferId,kind]),kind,privateState,summary);
  }
  function prepare(r) {
    return tx(()=>{
      if (!get(r)) {
        check(one(`SELECT 1 FROM town_presence WHERE personaId=? AND soulId=? AND generation=?
          AND state='PRESENT' AND transferId IS NULL`,r.sourceId,r.soulId,r.generation-1),'STALE_VERSION');
        const witnesses=geography.witnesses(ctx(r,true));
        begin(r,r.sourceId,'resident.departed',JSON.stringify({witnesses}));
      }
      const row=get(r);return {tick:row.tick,receipt:row.receipt};
    });
  }
  function publish(r,witnesses,stage) {
    const row=get(r),id=row.personaId;
    const {place}=one(`SELECT p.name AS place FROM world_places p JOIN world_actors a ON a.place=p.id WHERE a.id=?`,id);
    const name=identity.person(id).name;
    const views=[id,...witnesses].map(recipientRef=>({recipientRef,visible:{place,name,self:recipientRef===id}}));
    const seq=kernel.publish(row,views);
    write('UPDATE town_passages SET stage=?,cutoff=? WHERE transferId=?',stage,seq,r.transferId);
    bumpVersion();return seq;
  }
  function depart(r) {
    return tx(()=>{
      const prior=get(r);
      check(prior?.receipt===r.preparation && prior.tick===r.sourceTick,'NEEDS_ATTENTION');
      if (prior.stage==='DEPARTED') return prior.cutoff;
      const c=ctx(r,true),id=c.personaId;
      const identityData=identity.soulSnapshot(id);
      channels.depart(id);room.depart(id);
      const body=kernel.depart(c);
      geography.depart(c);presence.depart(c);
      write('UPDATE town_passages SET privateState=? WHERE transferId=?',JSON.stringify({identity:identityData,body,memoryHead:personal.proof(r.soulId)}),r.transferId);
      return publish(r,JSON.parse(prior.privateState).witnesses,'DEPARTED');
    });
  }
  function review(r) {
    // A source snapshot may have committed before the registry advanced.
    // Reuse that packet through snapshot(), never replay its effects.
    if (get(r)?.summary) return;
    verify(r,true);
    return kernel.review(r.sourceId,r.seq,r.transferId);
  }
  function snapshot(r,deliveryProof) {
    const row=get(r);
    check(row?.stage==='DEPARTED' && row.cutoff===r.seq,'NEEDS_ATTENTION');
    if (!kernel.cutoff(r.sourceId,r.seq,r.transferId,deliveryProof)) throw Error('PENDING_DELIVERY');
    return tx(()=>{
      if (row.summary) return JSON.parse(row.privateState);
      const c=ctx(r,true);
      const data={...header(r),...JSON.parse(row.privateState),memoryHead:personal.proof(r.soulId)};
      const sealed={...data,digest:digest(data)};
      write('UPDATE town_passages SET privateState=?,summary=? WHERE transferId=?',JSON.stringify(sealed),sealed.digest,r.transferId);
      return sealed;
    });
  }
  function stage(r,packet) {
    return tx(()=>{
      const {digest:hash,...data}=packet;
      check(digest(data)===hash && digest(header(data))===digest(header(r)) && data.schemaVersion===1,'CONFLICT');
      const prior=get(r);
      if (prior) {check(prior.summary===hash,'CONFLICT');return prior.receipt;}
      const c={...ctx(r,false),name:data.identity.name};
      identity.stageSoul(c,data.identity);presence.receive(c);
      geography.arrive(c);kernel.arrive(c,data.body);
      check(digest(personal.proof(r.soulId))===digest(data.memoryHead),'STALE_VERSION');
      begin(r,c.personaId,'resident.arrived',null,hash);
      return get(r).receipt;
    });
  }
  function arrive(r) {
    return tx(()=>{
      const prior=get(r);
      check(prior?.receipt===r.targetReceipt && prior.summary===r.summary,'NEEDS_ATTENTION');
      if (prior.stage==='ARRIVED') return;
      const c=ctx(r,false);
      geography.relocate(c);kernel.activate(c);presence.arrive(c);personal.sync(c.personaId);
      room.returnMember(c.personaId);
      write('UPDATE town_passages SET tick=? WHERE transferId=?',c.tick,r.transferId);
      publish(r,geography.witnesses(c),'ARRIVED');
    });
  }
  function frozenPreferences(r) {
    verify(r,true);
    const frozen=identity.preferences(identity.must(r.sourceId));
    const {privateState}=get(r);
    const sealed=privateState && JSON.parse(privateState).identity;
    const legacy=!sealed || !Object.hasOwn(sealed,'sharing');
    check(legacy || sealed.sharing===frozen.sharing,'NEEDS_ATTENTION');
    return {frozen,legacy};
  }
  function confirmPreferences(r,{frozen,legacy}) {
    tx(()=>{
      check(verify(r,false),'NEEDS_ATTENTION');
      identity.confirmPreferences(r.targetId,frozen,legacy);
    });
  }
  function clear(r) {
    tx(()=>{
      const prior=get(r);check(prior?.summary===r.summary,'CONFLICT');
      if (prior.privateState) write('UPDATE town_passages SET privateState=NULL WHERE transferId=?',r.transferId);
    });
  }
  function returning(id,soulId) {
    const row=one('SELECT * FROM town_presence WHERE personaId=?',id);
    return !!row && row.soulId===soulId && row.state==='AWAY' && !!one(`SELECT 1 FROM town_passages p
      JOIN world_crossings c USING(transferId,personaId) JOIN world_actors a ON a.id=p.personaId
      WHERE p.transferId=? AND c.direction='depart' AND p.personaId=? AND c.soulId=? AND p.stage='DEPARTED'`,row.transferId,id,soulId);
  }
  function verify(r,source) {
    const prior=get(r),id=source?r.sourceId:r.targetId;
    const state=one('SELECT * FROM town_presence WHERE personaId=?',id);
    const arrived=prior?.stage==='ARRIVED';
    check(prior && prior.summary===r.summary && prior.personaId===id && state?.soulId===r.soulId &&
      state.generation===r.generation-Number(source) && state.transferId===(arrived?null:r.transferId) &&
      one(`SELECT 1 FROM world_crossings WHERE transferId=? AND direction=? AND personaId=? AND soulId=? AND binding=?`,
        r.transferId,source?'depart':'arrive',id,r.soulId,digest([r.fromWorld,r.toWorld,r.generation,r.sourceTick])),'NEEDS_ATTENTION');
    if (source) check(state.state==='AWAY' && prior.stage==='DEPARTED' && prior.kind==='resident.departed' &&
      prior.tick===r.sourceTick && prior.receipt===r.preparation && prior.cutoff===r.seq,'NEEDS_ATTENTION');
    else check(prior.kind==='resident.arrived' && prior.receipt===r.targetReceipt &&
      (arrived?state.state==='PRESENT':prior.stage==='STAGED' && state.state==='STAGED'),'NEEDS_ATTENTION');
    if (source || arrived) check(one(`SELECT 1 FROM facts WHERE seq=? AND eventId=? AND receiptId=? AND kind=?
      AND occurredAt=? AND rootEventId=?`,prior.cutoff,prior.eventId,prior.receipt,prior.kind,prior.tick,prior.rootEventId),'NEEDS_ATTENTION');
    return arrived;
  }
  const authorized=c=>presence.present(c.personaId) && !!one(`SELECT 1 FROM people WHERE personaId=? AND enabled=1
    AND permissionVersion=? AND runtimeGeneration=?`,c.personaId,c.permissionVersion,c.runtimeGeneration);
  return {authorized,returning,verify,candidates,occupied,version,preflight:id=>personal.preflight(id) && kernel.preflight(id),
    growthValid:personal.validPage,crossing:r=>{const {eventId,tick}=get(r);return {eventId,tick};},landings:geography.landings,prepare,depart,review,snapshot,stage,arrive,frozenPreferences,confirmPreferences,clear,
    arrived:r=>get(r)?.stage==='ARRIVED'};
}

// All steps are synchronous, independently committed and resumable. No await
// or I/O to a provider is permitted inside a transfer transaction.
export function soulTransfers({store,handles,scope,registry}) {
  const {db,tx}=store,{one,all,write}=sql(db);
  tx(()=>{
    db.exec(`CREATE TABLE IF NOT EXISTS soul_transfers(
    transferId TEXT PRIMARY KEY,requestId TEXT UNIQUE NOT NULL,commandDigest TEXT NOT NULL,
    soulId TEXT NOT NULL REFERENCES soul_registry,fromWorld TEXT NOT NULL REFERENCES world_registry,
    toWorld TEXT NOT NULL REFERENCES world_registry,generation INTEGER NOT NULL,sourceId TEXT NOT NULL,
    targetId TEXT NOT NULL,isReturn INTEGER NOT NULL,placeId TEXT NOT NULL,stage TEXT NOT NULL,
    version INTEGER NOT NULL,issue TEXT,sourceTick INTEGER,preparation TEXT,seq INTEGER,summary TEXT,targetReceipt TEXT,
    CHECK(fromWorld<>toWorld)) STRICT;
    CREATE TABLE IF NOT EXISTS transfer_confirmations(
      transferId TEXT PRIMARY KEY REFERENCES soul_transfers,cause TEXT NOT NULL CHECK(cause IN ('voluntary','administrative')),
      proposalId TEXT UNIQUE,choiceVersion INTEGER,choiceReceipt TEXT UNIQUE,confirmedAt INTEGER NOT NULL,
      CHECK((cause='voluntary')=(choiceReceipt IS NOT NULL))) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS one_passage ON soul_transfers(soulId) WHERE stage!='DONE';`);
    if (!one("SELECT 1 FROM pragma_table_info('soul_transfers') WHERE name='autoAttempts'"))
      db.exec('ALTER TABLE soul_transfers ADD COLUMN autoAttempts INTEGER NOT NULL DEFAULT 0 CHECK(autoAttempts>=0)');
  });
  const get=id=>one('SELECT t.*,c.cause FROM soul_transfers t LEFT JOIN transfer_confirmations c USING(transferId) WHERE transferId=?',id);
  const active=id=>!!one(`SELECT 1 FROM soul_transfers WHERE ${open} AND (fromWorld=? OR toWorld=?)`,id,id);
  const reservations=id=>one(`SELECT count(*) n FROM soul_transfers WHERE ${open} AND toWorld=?`,id).n;
  const reserved=(world,id)=>!!one(`SELECT 1 FROM soul_transfers WHERE ${open} AND toWorld=? AND targetId=?`,world,id);
  const transferring=soul=>!!one(`SELECT 1 FROM soul_transfers WHERE ${open} AND soulId=?`,soul);
  const port=h=>h.api.passage;
  function running(h) {return h && !h.busy && ['normal','eco'].includes(h.row.mode);}
  function endpoint(h) {
    const {id,row}=h;
    return {worldInstanceId:id,scope:scope(id),runGeneration:row.runGeneration,revision:row.revision,version:port(h).version()};
  }
  function status(id,target) {
    const r=get(id);check(r && r.toWorld===target,'NOT_FOUND');
    const result={transferId:id,stage:r.stage,version:r.version,issue:r.issue,...(r.cause && {cause:r.cause})};
    const src=handles.get(r.fromWorld);
    if (r.stage==='DEPARTED' && r.issue==='PENDING_DELIVERY' && running(src)) {
      try {
        registry.validate(r);
        const review=port(src).review(r);
        if (review) result.review=review;
      } catch {return {...result,issue:'NEEDS_ATTENTION'};}
    }
    return result;
  }
  function preview(h) {
    check(running(h),'PAUSED');
    const target=endpoint(h),candidates=[];
    if (h.api.residents()+reservations(h.id)<16) for (const src of handles.values()) {
      if (src===h || !running(src)) continue;
      const source=endpoint(src);
      for (const p of port(src).candidates()) if (!transferring(p.soulId)) {
        const {name,generation,activities,items}=p;
        const ref=digest([source,target,p]);
        candidates.push({source,sourceName:src.row.name,localId:p.personaId,name,generation,ref,activities,items,choice:src.choices?.preview(p,h.row)??null});
      }
    }
    const pending=all(`SELECT transferId FROM soul_transfers WHERE toWorld=? AND ${open}`,h.id).map(r=>status(r.transferId,h.id));
    return {target,targetName:h.row.name,candidates,pending,landings:port(h).landings()};
  }
  function select(h,b) {
    check(b.source && b.target && typeof b.ref==='string' && Number.isSafeInteger(b.generation) &&
      (!Object.hasOwn(b,'placeId') || typeof b.placeId==='string'));
    const view=preview(h),selected=view.candidates.find(p=>p.ref===b.ref);
    check(selected && selected.generation===b.generation && digest(b.target)===digest(view.target) &&
      digest(b.source)===digest(selected.source),'STALE_VERSION');
    const from=b.source.worldInstanceId,src=handles.get(from),to=h.id;
    const p=port(src).candidates().find(p=>digest([b.source,b.target,p])===b.ref);
    check(p && !transferring(p.soulId),'STALE_VERSION');
    return {p,src,from,to,view};
  }
  function propose(h,b,key,reserve) {
    check(exact(b,['requestId','source','target','ref','generation','version','action']) &&
      Number.isSafeInteger(b.version) && ['introduce','invite','revoke'].includes(b.action));
    // A source commit may survive a lost coordinator acknowledgement.
    const prior=handles.get(b.source?.worldInstanceId)?.choices?.prior(b.requestId,key);
    if (prior) return prior;
    const {p,src}=select(h,b);
    check(src.choices,'CAPABILITY_UNAVAILABLE');
    return src.choices.propose(p,h.row,b,key,reserve);
  }
  function start(h,b,key) {
    const voluntary=b.confirmation==='voluntary';
    check((voluntary || b.confirmation==='administrative') && exact(b,['requestId','source','target','ref','generation',
      'confirmation',...(voluntary?['proposalRef']:[]),...('placeId' in b?['placeId']:[])]));
    const {p,src,from,to,view}=select(h,b);
    const placeId=b.placeId??view.landings[0]?.id;
    check(view.landings.some(p=>p.id===placeId),'INVALID_ARGUMENT');
    const old=registry.local(to,p.soulId);
    const id=old??(port(h).occupied(p.personaId) || reserved(to,p.personaId)?'s'+randomUUID().replaceAll('-','').slice(0,24):p.personaId);
    check(old?port(h).returning(id,p.soulId):!port(h).occupied(id),'CONFLICT');
    check(port(src).preflight(p.personaId),'DELIVERY_REVIEW_REQUIRED');
    // No await between choice validation and PREPARED. The registry writer
    // serializes confirmation; current() rejects new choices after this cut.
    const choice=voluntary?src.choices?.confirm(p,h.row,b.proposalRef):null;
    check(!voluntary || choice,'STALE_VERSION');
    const transferId=randomUUID();
    registry.reserve(to,p.soulId,id);
    write(`INSERT INTO soul_transfers(transferId,requestId,commandDigest,soulId,fromWorld,toWorld,generation,sourceId,targetId,
      isReturn,placeId,stage,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,'PREPARED',1)`,
      transferId,b.requestId,key,p.soulId,from,to,p.generation+1,p.personaId,id,+!!old,placeId);
    const at=store.now();
    check(!choice || at<choice.expiresAt,'STALE_VERSION');
    write('INSERT INTO transfer_confirmations VALUES(?,?,?,?,?,?)',transferId,b.confirmation,
      choice?.proposalId??null,choice?.version??null,choice?.receiptId??null,at);
    return transferId;
  }
  function resume(h,b) {
    const landing=Object.hasOwn(b,'placeId');
    const reviewed=Object.hasOwn(b,'deliveryProof');
    check(exact(b,['requestId','transferId','version',...(landing?['placeId']:reviewed?['deliveryProof']:[])]) && typeof b.transferId==='string');
    const r=get(b.transferId);
    check(r?.toWorld===h.id && r.version===b.version &&
      (landing?r.issue==='LANDING_REQUIRED':r.issue==='PENDING_DELIVERY' && r.stage==='DEPARTED'),'STALE_VERSION');
    registry.validate(r);
    check(running(handles.get(r.fromWorld)) && running(h) && ['DEPARTED','STAGED','ASSIGNED'].includes(r.stage),'STALE_VERSION');
    if (!landing) {
      const review=port(handles.get(r.fromWorld)).review(r);
      check(reviewed ? typeof b.deliveryProof==='string' && review?.proof===b.deliveryProof : !review,'STALE_VERSION');
    }
    if (landing) check(port(h).landings().some(p=>p.id===b.placeId),'INVALID_ARGUMENT');
    // Keep the pending action visible if the process stops between the
    // registry commit and the first source transaction, even after 3 boots.
    write(`UPDATE soul_transfers SET placeId=?,version=version+1 WHERE transferId=? AND version=?`,
      landing?b.placeId:r.placeId,r.transferId,r.version);
    return r.transferId;
  }
  function advance(id,deliveryProof) {
    let r=get(id);
    if (r.stage==='DONE') return status(id,r.toWorld);
    const src=handles.get(r.fromWorld),dest=handles.get(r.toWorld);
    const step=(stage,fields='',...args)=>{
      write(`UPDATE soul_transfers SET stage=?,version=version+1,issue=NULL ${fields} WHERE transferId=? AND stage=? AND version=?`,
        stage,...args,id,r.stage,r.version);
    };
    try {
      check(running(src) && running(dest),'PAUSED');
      registry.validate(r);
      const a=port(src),b=port(dest);
      if (r.stage==='PREPARED') {
        const {tick,receipt}=a.prepare(r);
        tx(()=>{registry.revoke(r);step('IN_TRANSIT',',sourceTick=?,preparation=?',tick,receipt);});
        r=get(id);
      }
      if (r.stage==='IN_TRANSIT') {
        const seq=a.depart(r);tx(()=>step('DEPARTED',',seq=?',seq));r=get(id);
      }
      if (r.stage==='DEPARTED') {
        const packet=a.snapshot(r,deliveryProof);
        check(b.landings().some(p=>p.id===r.placeId),'LANDING_REQUIRED');
        const receipt=b.stage(r,packet);
        tx(()=>step('STAGED',',summary=?,targetReceipt=?',packet.digest,receipt));r=get(id);
      }
      if (['STAGED','ASSIGNED','ARRIVED'].includes(r.stage)) {
        a.verify(r,true);
        const arrived=b.verify(r,false);
        check(!(r.stage==='STAGED' && arrived) && !(r.stage==='ARRIVED' && !arrived),'NEEDS_ATTENTION');
        if (!arrived) check(dest.api.residents()+reservations(dest.id)<=16,'CONFLICT');
      }
      if (r.stage==='STAGED') {
        check(b.landings().some(p=>p.id===r.placeId),'LANDING_REQUIRED');
        tx(()=>{registry.assign(r);step('ASSIGNED');});r=get(id);
      }
      if (r.stage==='ASSIGNED') {
        if (!b.arrived(r)) check(b.landings().some(p=>p.id===r.placeId),'LANDING_REQUIRED');
        b.arrive(r);tx(()=>step('ARRIVED'));r=get(id);
      }
      if (r.stage==='ARRIVED') {
        b.confirmPreferences(r,a.frozenPreferences(r));a.clear(r);
        tx(()=>{registry.finish(r,a.crossing(r),b.crossing(r));step('DONE');});
      }
    } catch(error) {
      const issue=['LANDING_REQUIRED','PENDING_DELIVERY'].includes(error.message)?error.message:'NEEDS_ATTENTION';
      tx(()=>write(`UPDATE soul_transfers SET issue=? WHERE transferId=? AND version=?`,issue,id,r.version));
    }
    return status(id,r.toWorld);
  }
  function recover() {
    // Persist the debit *before* attempting any local work. A crash or a
    // permanently blocked receipt cannot replenish this budget on startup.
    const pending=all(`SELECT transferId FROM soul_transfers WHERE ${open} AND autoAttempts<?
      AND issue IS NOT 'LANDING_REQUIRED' ORDER BY rowid`,maxRecoveries);
    for (const {transferId} of pending) {
      tx(()=>write(`UPDATE soul_transfers SET autoAttempts=autoAttempts+1,
        issue=coalesce(issue,'NEEDS_ATTENTION') WHERE transferId=? AND autoAttempts<?`,transferId,maxRecoveries));
      advance(transferId);
    }
  }
  return {start,propose,resume,preview,status,advance,active,reservations,reserved,transferring,recover};
}
