import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {inspectInstallation,protectUniverse,verifyUniverse,recoverUniverse} from '../src/town-archive.mjs';
import {digest} from '../src/runtime.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';

// Synthetic old producer receipts in a disposable, closed universe. No edits to
// runtime state during recovery. A watering event uses the second portion.
function prior(world,pv) {
  const json=JSON.stringify, stream=digest([world,'item.transferred','water']);
  const scope={wakeId:'wake',sessionId:null,bindingVersion:null,reminderId:null};
  const origin={worldInstanceId:world,personaId:'alice',turnId:'turn',rootEventId:'root',attemptId:'attempt',permissionVersion:pv};
  let sql=`BEGIN;
    INSERT INTO stimuli VALUES('source','digest','wake','alice',${pv},1,NULL,10,'ref',1);
    INSERT INTO wake_scope VALUES('wake',NULL,NULL,NULL);
    INSERT INTO scope_proof VALUES('wake','${digest(scope)}');
    INSERT INTO turns VALUES('turn','wake','root',NULL,0,10,'trace','completed','alice',10,'lease',1);
    INSERT INTO facts VALUES(NULL,'first','first','item.consumed',1,'turn','root',1,'v0','${stream}',1);
    INSERT INTO fact_scope VALUES('first','',0);
    INSERT INTO mat_effects VALUES('first','first','effect0',NULL,2,'${json({streamId:stream,seq:1})}');
    INSERT INTO outbox VALUES('first','personal','alice','memory',${pv},'{}',1,'confirmed',0);
    INSERT INTO inbox SELECT 'first','personal','alice','memory','done',seq,1 FROM facts WHERE eventId='first';`;
  function call(id,name,visible,extra={}) {
    const response={receiptId:id,callId:id,visible,...extra};
    return `INSERT INTO native_calls VALUES('turn','${id}','payload','attempt','returned','${id}');
      INSERT INTO world_calls VALUES('${id}','scope','payload','${id}','${json({...origin,callId:id,name})}','${json(response)}');`;
  }
  const water={...origin,type:'object.changed',effectKind:'use',eventId:'use',receiptId:'use',evidenceId:'watered',changes:{water:{itemId:'water'}}};
  sql+=call('use','use',{}, {eventIds:['use'],evidenceIds:['watered']})+`
    INSERT INTO facts VALUES(NULL,'use','use','object.changed',2,'turn','root',1,'v1','objects',1);
    INSERT INTO fact_scope VALUES('use','',0);
    INSERT INTO world_effects VALUES('use','use','watered','objects',1,'${json(water)}');`;
  const visible={status:'committed',action:'drink',item:'water',portions:1};
  const a={...origin,schemaVersion:1,eventId:'drink',receiptId:'drink',type:'item.consumed',streamId:stream,seq:3,
    occurredAt:3,beforeRevision:3,afterRevision:4,effect:{itemId:'water'},visible};
  sql+=call('drink','drink',visible,{eventIds:['drink']})+`
    INSERT INTO facts VALUES(NULL,'drink','drink','item.consumed',3,'turn','root',1,'v2','${stream}',3);
    INSERT INTO fact_scope VALUES('drink','',0);
    INSERT INTO mat_effects VALUES('drink','drink','effect2',NULL,4,'${json(a)}');
    INSERT INTO outbox VALUES('drink','personal','alice','memory',${pv},'${json(visible)}',1,'pending',0);`;
  const view={source:'world',scope:'local',status:'inspected',kind:'facility',name:'书架',version:'version',observedAt:4};
  sql+=call('inspect','inspect',view)+`
    INSERT INTO world_observations VALUES('inspect','alice','view',0,0,4);
    INSERT INTO facts VALUES(NULL,'inspect','inspect','perception.local',4,'turn','root',1,'v3','inspect',1);
    INSERT INTO fact_scope VALUES('inspect','',0);
    INSERT INTO outbox VALUES('inspect','personal','alice','memory',${pv},'${json(view)}',4,'NEEDS_ATTENTION',3);
    COMMIT;`;
  return sql;
}

for (const mode of ['confirmed','passage archive','filtered','no proof','lost ack','stopped after receipt','mixed backlog']) test(`R16-06 · historical crossover ${mode}`,async t=>{
  const f=await universeFixture(t);
  for (let n=0;n<2;n++) {await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});f.advance(1);}
  const [world]=await f.list();await f.add(world,'alice');await f.add(world,'bob');
  const [{permissionVersion}]=f.read(world,"SELECT permissionVersion FROM people WHERE personaId='alice'");
  const fault=mode==='mixed backlog'?`BEGIN;
    WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n<129)
    INSERT INTO facts SELECT NULL,'old-'||n,'proof-'||n,'environment.applied',1,'','root-'||n,1,'view-'||n,'stream-'||n,1 FROM ids;
    INSERT INTO fact_scope SELECT eventId,'',0 FROM facts WHERE eventId LIKE 'old-%';
    INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
      SELECT eventId,'personal','alice','memory',99,'{}' FROM facts WHERE eventId LIKE 'old-%';COMMIT;`:
    mode==='no proof'?"UPDATE world_effects SET fact='{}' WHERE event_id='use';":mode==='lost ack'?
    "CREATE TRIGGER fail BEFORE UPDATE OF state ON outbox WHEN NEW.eventId='inspect' AND NEW.state='confirmed' BEGIN SELECT RAISE(IGNORE); END;":'';
  await f.edit(world,prior(world.worldInstanceId,mode==='filtered'?permissionVersion+1:permissionVersion)+fault);
  const [a,b]=await f.list();const {read,req}=f;
  const scope={projectId:'test',folder:f.config.folder},passage={...scope,passage:true};
  const sample=()=>read(a,`SELECT o.state,o.attempts,o.deliveryVersion,i.filtered,h.source FROM outbox o
    LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose) LEFT JOIN cognition_history h ON h.eventId=o.eventId
    WHERE o.eventId IN ('drink','inspect') ORDER BY o.eventId`);
  const before=sample();const budget=await req('app/budget');
  if (mode==='no proof') {
    const result=await req('world/transfer',b,await f.command(b,'alice'),409);
    assert.equal(result.error,'DELIVERY_REVIEW_REQUIRED');
    assert.deepEqual(sample(),before);
    assert.equal(read(null,'SELECT count(*) n FROM soul_transfers')[0].n,0);
    assert.equal(read(a,"SELECT state FROM town_presence WHERE personaId='alice'")[0].state,'PRESENT');
    assert.equal(read(null,"SELECT count(*) n FROM soul_world_bindings WHERE worldInstanceId=?",b.worldInstanceId)[0].n,0);
    await f.close();await assert.rejects(protectUniverse(passage));return;
  }
  let order=await req('world/transfer',b,await f.command(b,'alice'));
  if (mode==='mixed backlog') {
    assert.equal(order.issue,'PENDING_DELIVERY');assert.equal(order.review,undefined);
    assert.equal(read(a,"SELECT count(*) n FROM inbox WHERE eventId LIKE 'old-%'")[0].n,128);
    order=await req('world/transfer/resume',b,{transferId:order.transferId,version:order.version});
    assert.equal(read(a,"SELECT count(*) n FROM inbox WHERE eventId LIKE 'old-%' AND filtered=1")[0].n,129);
  }
  assert.equal(order.issue,'PENDING_DELIVERY');const {transferId,version,review}=order;
  assert.deepEqual((await f.preview(b)).pending,[order]);
  assert.deepEqual(await req('world/transfer/status',b,null,200,Object.assign(Object.create(null),{transferId})),order);
  assert.deepEqual(sample(),before);
  let target=b;
  if (mode==='passage archive') {
    assert.equal(order.stage,'DEPARTED');
    await assert.rejects(protectUniverse(passage),/WRITER_BUSY/);
    await f.close();
    await assert.rejects(protectUniverse(scope),/INCOMPLETE_(TRANSFER|RESIDENCE)/);
    assert.equal(inspectInstallation(passage).layout,'universe');
    const batch=await protectUniverse(passage);
    assert.equal(batch.status,'verified');assert.equal(batch.passage,true);assert.equal(batch.dispatch,'blocked');
    assert.match(batch.name,/^.+\.passage\.ema$/);
    assert.deepEqual(batch.members.map(m=>m.worldInstanceId).sort(),[a.worldInstanceId,b.worldInstanceId].sort());
    const spec={...scope,name:batch.name},copy=join(scope.folder,'refused');
    assert.deepEqual(verifyUniverse(spec),batch);
    for (const apply of [false,true]) {
      assert.throws(()=>recoverUniverse({...spec,target:copy,apply}));
      assert.equal(existsSync(copy),false);
    }
    await f.boot();
    target=(await f.list()).find(w=>w.worldInstanceId===b.worldInstanceId);
    assert.deepEqual((await f.preview(target)).pending,[order]);
    assert.deepEqual(sample(),before);
  }
  await req('world/transfer/resume',target,{transferId,version,deliveryProof:'bad'},409);
  await req('world/transfer/resume',target,{transferId,version},409);
  assert.equal(review?.count,2);assert.equal(review.filtered,mode==='filtered'?2:0);
  const resume={requestId:randomUUID(),transferId,version,deliveryProof:review.proof};
  if (mode==='stopped after receipt') {
    // Reopen with exactly the persisted state at the command boundary.
    await f.edit(null,`UPDATE soul_transfers SET autoAttempts=3,version=version+1 WHERE transferId='${transferId}';
      INSERT INTO universe_commands VALUES('${resume.requestId}','${digest(['world/transfer/resume',resume])}','${JSON.stringify({transferId})}');`);
    const [,target]=await f.list();
    assert.deepEqual((await f.preview(target)).pending,[{...order,version:version+1}]);
    assert.deepEqual(sample(),before);
    assert.equal((await req('world/transfer/resume',target,resume)).stage,'DONE');
    assert.equal(read(null,'SELECT autoAttempts FROM soul_transfers')[0].autoAttempts,3);
    return;
  }
  const done=await req('world/transfer/resume',target,resume);
  if (mode==='lost ack') {
    // Both effects must already be durable. An interrupted source ack must
    // not roll back or re-ingest an independently committed personal inbox.
    const effects=()=>read(null,`SELECT eventId,commitRef FROM memory_inbox WHERE eventId IN ('drink','inspect') ORDER BY eventId`);
    const committed=effects();assert.equal(committed.length,2);
    assert.deepEqual(sample().map(r=>r.state),['pending','pending']);assert.equal(done.stage,'DEPARTED');
    assert.equal(done.issue,'PENDING_DELIVERY');assert.deepEqual(done.review,review);
    await f.edit(null,'UPDATE soul_transfers SET autoAttempts=3');
    await f.edit(a,'DROP TRIGGER fail');
    const [,dest]=await f.list();
    const retry=await req('world/transfer/resume',dest,{transferId,version:done.version,deliveryProof:review.proof});
    assert.deepEqual(effects(),committed);assert.ok(sample().every(r=>r.state==='confirmed'));
    assert.equal(retry.stage,'DONE');assert.equal(read(null,'SELECT autoAttempts FROM soul_transfers')[0].autoAttempts,3);
    assert.equal(read(b,"SELECT count(*) n FROM facts WHERE kind='resident.arrived'")[0].n,1);return;
  }
  assert.equal(done.stage,'DONE');assert.deepEqual(await req('world/transfer/resume',target,resume),done);
  const rows=sample();assert.equal(rows.length,2);assert.ok(rows.every(x=>x.state==='confirmed' && x.filtered===Number(mode==='filtered')));
  assert.equal(rows[1].attempts,3);assert.deepEqual(rows.map(x=>x.source),mode==='filtered'?[null,null]:['item.consumed','perception.local']);
  assert.equal(read(b,"SELECT count(*) n FROM facts WHERE kind='resident.arrived'")[0].n,1);
  assert.equal(read(a,"SELECT count(*) n FROM facts WHERE kind='resident.departed'")[0].n,1);
  assert.deepEqual(await req('app/budget'),budget);assert.equal(f.calls(),0);
  await f.close();
  if (mode==='passage archive') {
    assert.equal((await protectUniverse(scope)).status,'verified');
    await assert.rejects(protectUniverse(passage));
  }
  await f.boot();assert.deepEqual(sample(),rows);
  const [x,y]=await f.list();assert.deepEqual((await f.state(x)).people.map(p=>p.id),['bob']);assert.deepEqual((await f.state(y)).people.map(p=>p.id),['alice']);
});

// Different recipients and permission versions must not share an inbox or
// move another resident's history into the traveller's packet.
function observations(world,personaId,pv,count) {
  const key=`obs-${personaId}-${pv}`,scope={wakeId:key,sessionId:null,bindingVersion:null,reminderId:null};
  let sql=`BEGIN;
    INSERT INTO stimuli VALUES('${key}','digest','${key}','${personaId}',${pv},1,NULL,10,'${key}',1);
    INSERT INTO wake_scope VALUES('${key}',NULL,NULL,NULL);
    INSERT INTO scope_proof VALUES('${key}','${digest(scope)}');
    INSERT INTO turns VALUES('${key}','${key}','${key}',NULL,0,10,'${key}','completed','${personaId}',10,'${key}',1);`;
  for (let i=0;i<count;i++) {
    const id=key+'-'+i,visible={source:'world',scope:'local',status:'inspected',kind:'place',version:id,observedAt:4};
    const origin={worldInstanceId:world,personaId,turnId:key,rootEventId:key,attemptId:key,permissionVersion:pv,callId:id,name:'inspect'};
    sql+=`INSERT INTO native_calls VALUES('${key}','${id}','payload','${key}','returned','${id}');
      INSERT INTO world_calls VALUES('${id}','scope','payload','${id}','${JSON.stringify(origin)}','${JSON.stringify({receiptId:id,callId:id,visible})}');
      INSERT INTO world_observations VALUES('${id}','${personaId}','view',0,0,4);
      INSERT INTO facts VALUES(NULL,'${id}','${id}','perception.local',4,'${key}','${key}',1,'${id}','${id}',1);
      INSERT INTO fact_scope VALUES('${id}','',0);
      INSERT INTO outbox VALUES('${id}','personal','${personaId}','memory',${pv},'${JSON.stringify(visible)}',4,'NEEDS_ATTENTION',3);`;
  }
  return sql+'COMMIT;';
}

test('R16-06 · three friends recover separately, 178 receipts in two fenced approvals',async t=>{
  const f=await universeFixture(t),{req,read}=f;
  for (let n=0;n<2;n++) {await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});f.advance(1);}
  const [w]=await f.list(),id=w.worldInstanceId;
  let sql='';
  for (const [person,n,filtered] of [['alice',63,37],['bob',33,23],['carol',82,26]]) {
    await f.add(w,person);
    const [{permissionVersion:pv}]=read(w,'SELECT permissionVersion FROM people WHERE personaId=?',person);
    sql+=observations(id,person,pv,n-filtered)+observations(id,person,pv+1,filtered);
  }
  await f.edit(w,sql);
  const [a,b]=await f.list();
  const history=()=>read(a,`SELECT o.recipientRef,count(*) n,sum(i.filtered) filtered,count(h.eventId) accepted
    FROM outbox o JOIN inbox i USING(eventId,consumerId,recipientRef,purpose) LEFT JOIN cognition_history h
    ON h.commitRef=i.commitRef AND h.personaId=o.recipientRef AND h.eventId=o.eventId
    WHERE o.eventId LIKE 'obs-%' AND o.state='confirmed' AND o.attempts=3 GROUP BY 1 ORDER BY 1`).map(Object.values);
  const first=await req('world/transfer',b,await f.command(b,'alice'));
  assert.deepEqual(history(),[]);assert.equal(first.review.residents,2);
  assert.equal(first.review.count,115);assert.equal(first.review.filtered,49);
  const confirm=r=>({requestId:randomUUID(),transferId:r.transferId,version:r.version,deliveryProof:r.review.proof});
  const command=confirm(first);
  const second=await req('world/transfer/resume',b,command);
  assert.equal(second.stage,'DEPARTED');assert.equal(second.review.count,63);assert.equal(second.review.filtered,37);
  assert.deepEqual(history(),[['bob',33,23,10],['carol',82,26,56]]);
  assert.deepEqual(await req('world/transfer/resume',b,command),second);
  await f.close();await f.boot();const [,dest]=await f.list();
  await req('world/transfer/resume',dest,{...confirm(second),deliveryProof:first.review.proof},409);
  const last=confirm(second),done=await req('world/transfer/resume',dest,last);
  assert.equal(done.stage,'DONE');assert.deepEqual(await req('world/transfer/resume',dest,last),done);
  assert.deepEqual(history(),[['alice',63,37,26],['bob',33,23,10],['carol',82,26,56]]);
  assert.deepEqual(read(a,'SELECT personaId FROM town_presence WHERE state=\'PRESENT\' ORDER BY 1').map(x=>x.personaId),['bob','carol']);
  assert.deepEqual(read(b,'SELECT personaId FROM town_presence').map(x=>x.personaId),['alice']);
  assert.equal(f.calls(),0);
});

test('R16-06 · a shared stream extends only new publications after a reviewed gap',async t=>{
  const f=await universeFixture(t),{req,read}=f;
  for (let n=0;n<2;n++) {await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});f.advance(1);}
  const [w]=await f.list(),world=w.worldInstanceId;
  for (const id of ['alice','bob','carol']) await f.add(w,id);
  const [{permissionVersion:pv}]=read(w,"SELECT permissionVersion FROM people WHERE personaId='alice'");
  const stream=digest([world,'item.transferred','water']),key=`obs-alice-${pv}`;
  const visible={status:'committed',action:'drink',item:'water',portions:1};
  const origin={worldInstanceId:world,personaId:'alice',turnId:key,rootEventId:key,attemptId:key,permissionVersion:pv,callId:'next',name:'drink'};
  const response={callId:'next',receiptId:'next',eventIds:['next'],visible};
  const fact={...origin,eventId:'next',receiptId:'next',type:'item.consumed',schemaVersion:1,occurredAt:5,
    streamId:stream,seq:4,beforeRevision:4,afterRevision:5,effect:{itemId:'water'},visible};
  await f.edit(w,prior(world,pv).replaceAll('alice','bob')+observations(world,'alice',pv,0)+observations(world,'carol',pv,1)+`
    UPDATE world_calls SET response='null' WHERE receipt_id LIKE 'obs-carol-%';
    INSERT INTO native_calls VALUES('${key}','next','payload','${key}','returned','next');
    INSERT INTO world_calls VALUES('next','scope','payload','next','${JSON.stringify(origin)}','${JSON.stringify(response)}');
    INSERT INTO facts VALUES(NULL,'next','next','item.consumed',5,'${key}','${key}',1,'v4','${stream}',4);
    INSERT INTO fact_scope VALUES('next','',0);
    INSERT INTO mat_effects VALUES('next','next','effect4',NULL,5,'${JSON.stringify(fact)}');
    INSERT INTO outbox VALUES('next','personal','alice','memory',${pv},'${JSON.stringify(visible)}',1,'pending',0);`);
  const [a,b]=await f.list();
  const first=await req('world/transfer',b,await f.command(b,'alice'));
  assert.equal(first.review.residents,1);assert.equal(first.review.unavailable,1);
  const confirm=({transferId,version,review})=>({transferId,version,deliveryProof:review.proof});
  const second=await req('world/transfer/resume',b,confirm(first));
  assert.equal(second.review.count,1);assert.equal(second.review.residents,undefined);
  const publish=seq=>{
    const eventId=`future${seq}`,a={...fact,personaId:'bob',turnId:'turn',rootEventId:'root',seq,sequenceBasis:'published',
      eventId,receiptId:eventId,beforeRevision:seq+1,afterRevision:seq+2};
    return `INSERT INTO facts VALUES(NULL,'${eventId}','${eventId}','item.consumed',6,'turn','root',1,'v${seq}','${stream}',${seq});
      INSERT INTO fact_scope VALUES('${eventId}','',0);
      INSERT INTO mat_effects VALUES('${eventId}','${eventId}','effect${seq}',NULL,${seq+2},'${JSON.stringify(a)}');
      INSERT INTO outbox VALUES('${eventId}','personal','bob','memory',${pv},'${JSON.stringify(visible)}',1,'pending',0);`;
  };
  await f.edit(a,publish(5)+publish(7));await f.pulse(1);
  const [,target]=await f.list();
  assert.deepEqual((await f.preview(target)).pending,[{...second,review:{...second.review,unavailable:2}}]);
  assert.deepEqual(read(a,`SELECT eventId,state FROM outbox WHERE eventId IN ('next','future5','future7') ORDER BY eventId`).map(Object.values),
    [['future5','confirmed'],['future7','pending'],['next','pending']]);
  assert.equal((await req('world/transfer/resume',target,confirm(second))).stage,'DONE');
  assert.equal(read(a,"SELECT state FROM outbox WHERE eventId LIKE 'obs-carol-%'")[0].state,'NEEDS_ATTENTION');
  assert.equal(f.calls(),0);
});
