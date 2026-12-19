import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,settings,tool,sdk,data} from './ab-fixture.mjs';

function seed(f) {
  const run=(q,...a)=>f.db.prepare(q).run(...a);
  f.db.exec('BEGIN IMMEDIATE');
  for(let n=0;n<120;n++) {
    run('INSERT INTO town_training VALUES(?,?,?,?,1)',`p${n}`,`token${n}`,'fixture','fixture');
    run("INSERT INTO town_commands VALUES(?, 'syn',0,'train',?,?)",`train${n}`,`proof${n}`,JSON.stringify({training:`token${n}`}));
    for(const until of [1,Number.MAX_SAFE_INTEGER]) {
      const id=`test-${n}-${until}`;
      const row=run("INSERT INTO town_messages(room,at,text,receipt) VALUES('public',1,'test',?)",id);
      run("INSERT INTO town_inputs VALUES(?,'reader',1,1,1,?,NULL,NULL,'pending')",row.lastInsertRowid,until);
      run("INSERT INTO stimuli VALUES(?,'syn',?,'reader',1,1,NULL,?,'initiative',1)",id,id,until);
      run("INSERT INTO turns VALUES(?,?,?,NULL,0,?,?,'queued','reader',?,NULL,1)",id,id,id,until,id,until);
    }
  }
  f.db.exec('COMMIT');
}
const count=(f,table)=>f.one('SELECT count(*) n FROM '+table).n;
test('G04/G09 mixed 120 per queue, cutoff fences undisplayed turns, restart, midnight and rollback',async t=>{
  const f=setup(t);await f.add('reader');seed(f);
  await f.send('settings',settings('reader'));
  assert.equal(count(f,"turns WHERE state='STALE_VERSION'"),32);
  assert.equal(f.one('SELECT lastTurn FROM turn_cutoff').lastTurn,240);
  f.wait(86401);
  const groups=['town_training',"town_commands WHERE kind='train' AND result!='{}'",
    "town_inputs WHERE status='pending' AND deadline=1","town_inputs WHERE status='pending' AND deadline>1",
    "turns WHERE state='queued' AND expiresAt=1","turns WHERE state='queued' AND expiresAt>1"];
  for (const left of [88,56,24,0,0]) {
    if(left===56) f.wait(-86400);
    const before=groups.map(k=>count(f,k));
    await f.restart();assert.deepEqual(groups.map(k=>count(f,k)),before);
    await f.pulse();
    assert.deepEqual(groups.map(k=>count(f,k)),[left,left,left,left,left,Math.max(left-32,0)]);
    assert.equal(f.requests.length,0);assert.equal(count(f,'gate_attempt'),0);
    assert.equal(count(f,'town_channel_outbox'),0);assert.equal(count(f,'facts'),0);
  }
  assert.equal(count(f,'town_messages'),240);
  assert.equal(count(f,'town_commands'),122);
  assert.equal(count(f,'turns'),240);
});

test('G09 durable cleanup quarantine skips poisoned training rows and never replays after restart',async t=>{
  const f=setup(t);await f.add('reader');seed(f);await f.send('settings',settings('reader'));
  f.db.exec(`CREATE TRIGGER poisoned BEFORE DELETE ON town_training WHEN old.id='p0' BEGIN SELECT RAISE(ABORT,'broken');END`);
  for(const expected of [1,2,3]) {
    f.wait(3);await f.restart();await f.pulse();
    assert.equal(f.one('SELECT attempts FROM cleanup_failures').attempts,expected);
  }
  f.db.exec('DROP TRIGGER poisoned');
  for(let i=0;i<3;i++){f.wait(60);await f.restart();await f.pulse();}
  assert.equal((await f.state()).attention,1);
  assert.equal(count(f,'town_training'),1);assert.equal(f.one('SELECT id FROM town_training').id,'p0');
  assert.equal(count(f,"town_inputs WHERE status='pending'"),0);assert.equal(f.requests.length,0);
});

test('G09 real town material grant survives two failed page commits at each stage without a new root',async t=>{
  const f=setup(t);const {session}=(await f.add('reader')).people[0];
  await f.say(session,'fixture');
  f.reply.push(i=>tool('read',{itemRef:data(i).scene.items.find(x=>x.pages===5).itemRef}),()=>sdk.assistantText(''));
  await f.pulse();
  const root=f.one('SELECT rootEventId FROM turns').rootEventId;
  const prior=f.requests.length;
  assert.equal(f.one('SELECT rootEventId FROM mat_grants').rootEventId,root);
  for(let page=1;page<=3;page++) {
    f.wait(page===1?60:56);
    f.db.exec(`CREATE TRIGGER failpage BEFORE INSERT ON mat_effects BEGIN SELECT RAISE(ABORT,'failed'); END`);
    for(const expected of [1,2]) {
      assert.equal(await f.pulse(),'NEEDS_ATTENTION');
      assert.equal(f.one('SELECT attempts FROM mat_activities').attempts,expected);
      assert.equal(f.one('SELECT progress FROM mat_activities').progress,page-1);
      await f.restart();f.wait(2);
    }
    f.db.exec('DROP TRIGGER failpage');await f.pulse();
    assert.equal(f.one('SELECT progress FROM mat_activities').progress,page);
  }
  f.wait(86400);await f.pulse(false);
  assert.equal(f.one('SELECT status FROM mat_activities').status,'paused');
  assert.equal(count(f,'mat_grants'),1);assert.equal(count(f,'turns'),1);
  assert.equal(count(f,"mat_effects WHERE json_extract(fact,'$.effect.page') IS NOT NULL"),3);
  assert.equal(f.requests.length,prior);assert.equal(count(f,'town_channel_outbox'),0);
});

test('G09 R14/R15 five preauthorized turns on one root, town worker commits 15 stages in 45 attempts',async t=>{
  const {openStore}=await import('../src/store.mjs');
  const {runtime}=await import('../src/runtime.mjs');
  const {delivery}=await import('../src/delivery.mjs');
  const {material}=await import('../src/material.mjs');
  const {planning}=await import('../src/planning.mjs');
  const {createWorld}=await import('../src/world.mjs');
  let tick=1000;
  const f=setup(t,{worldClock:()=>tick});
  for(let i=0;i<5;i++) await f.add(`resident${i}`);
  const store=openStore({...f.args,worldInstanceId:'seaside-town-1'});
  try {
    const rt=runtime(store),deps={...store,clock:()=>tick,person:rt.person,scopeOf:rt.scopeOf};
    deps.publish=delivery(deps).publish;
    const plans=planning(deps),world=createWorld({...deps,body:material(deps),plans,authorize:rt.authorize});
    const parents=[];
    for(let i=0;i<=5;i++) {
      const personaId=`resident${i%5}`;
      const ack=rt.consume(rt.signal({personaId,sourceId:`op-${i}`,contentRef:'fixture',deadline:f.args.clock()+90000,
        parentTaskRef:i?parents[Math.floor((i-1)/2)]:null}));
      if(i===5) {assert.equal(ack.outcome,'ROOT_LIMIT');break;}
      assert.ok(rt.confirm(ack));parents.push(ack.turnId);
      const c={...rt.claim(personaId),attemptId:'fixture'};
      const scene=world.snapshot(c);
      const call={callId:'start',name:'read',args:{itemRef:scene.items.find(q=>q.pages===5).itemRef}};
      const r=world.dispatch(c,call);
      assert.equal(r.outcome,'accepted');assert.equal(world.dispatch(c,call).receiptId,r.receiptId);
      const extra=world.dispatch(c,{callId:'extra',name:'changePlan',args:{operation:'add',planRef:plans.view(c).planRef,
        goalRef:scene.destinations[0].destinationRef,timeWindow:{startAt:1100,endAt:1200,timeZone:'UTC'}}});
      assert.equal(extra.visible.reasonCode,'STAGE_LIMIT');
      rt.finish(c,'completed');
    }
  } finally {store.close();}
  assert.deepEqual(Object.values(f.one(`SELECT count(DISTINCT rootEventId),count(DISTINCT turnId),sum(stages),sum(stages*maxAttempts)
    FROM world_stage_grants`)),[1,5,15,45]);
  assert.equal(count(f,'appointments'),0);
  f.db.exec(`CREATE TABLE attempt_audit(id TEXT,progress INTEGER,attempt INTEGER,PRIMARY KEY(id,progress,attempt));
    CREATE TRIGGER attempts AFTER UPDATE OF attempts ON mat_activities WHEN new.attempts>old.attempts
      BEGIN INSERT INTO attempt_audit VALUES(new.activityId,new.progress,new.attempts); END;
    CREATE TRIGGER fail_two BEFORE INSERT ON mat_effects WHEN (SELECT max(attempt) FROM attempt_audit
      WHERE id=new.activityId AND progress=json_extract(new.fact,'$.effect.page')-1)<3
      BEGIN SELECT RAISE(ABORT,'fail twice'); END`);
  f.wait(86401);
  for(let page=1;page<=3;page++) {
    tick+=60;
    for(let n=0;n<16 && count(f,`mat_cursors WHERE progress=${page}`)<5;n++) {
      f.wait(2);await f.pulse();if(n===0) await f.restart();
    }
    assert.equal(count(f,`mat_cursors WHERE progress=${page}`),5);
    assert.equal(count(f,'attempt_audit'),page*15);
  }
  tick+=86400;await f.restart();await f.pulse();
  assert.equal(count(f,"mat_activities WHERE status='paused' AND reasonCode='GRANT_LIMIT' AND due IS NULL"),5);
  assert.equal(count(f,'attempt_audit'),45);
  assert.equal(count(f,"mat_effects WHERE json_extract(fact,'$.effect.page') IS NOT NULL"),15);
  assert.equal(count(f,'turns'),5);assert.equal(count(f,'gate_attempt'),0);
  assert.equal(f.requests.length,0);assert.equal(count(f,'town_channel_outbox'),0);
});

for (const mode of ['expired-turn','native']) test(`G05/G09 unwriteable ${mode} does not occupy another actor's slot`,async t=>{
  const f=setup(t);const a=(await f.add('aa')).people[0],b=(await f.add('bb')).people.find(x=>x.id==='bb');
  await f.say(a.session,'test');
  f.db.exec(`CREATE TRIGGER stop BEFORE UPDATE OF state ON turns WHEN OLD.state='running' AND OLD.personaId='aa'
    BEGIN SELECT RAISE(ABORT,'stop');END`);
  if(mode==='native') {
    f.db.exec("CREATE TRIGGER interrupt BEFORE UPDATE ON native_calls BEGIN SELECT RAISE(ABORT,'stop');END");
    f.reply.push(i=>tool('move',{destinationRef:data(i).scene.destinations[0].destinationRef},'cut'));
  }
  assert.equal(await f.pulse(),'NEEDS_ATTENTION');if(mode==='native')f.db.exec('DROP TRIGGER stop');
  f.wait(65);
  for(let i=0;i<3;i++){await f.restart();await f.pulse();f.wait(6);}
  await f.restart();await f.say(b.session,'test');
  for(let i=0;i<4;i++){await f.pulse();f.wait(6);}
  assert.equal(count(f,"turns WHERE personaId='bb' AND state='completed'"),1);
  assert.equal(count(f,'world_effects'),Number(mode==='native'));
  assert.equal((await f.state()).attention,1);
  assert.equal(count(f,"cleanup_failures WHERE state='NEEDS_ATTENTION'"),1);
  assert.equal(f.requests.length,2);
});

for(const mode of ['claim','ack','temporary','ignored']) test(`G09 I08 ${mode} write failure leaves other deliveries reachable`,async t=>{
  let failures=0;
  const f=setup(t,{connections:{view:()=>({}),bind(db){
    db.function('fail_delivery',()=>mode==='temporary' && failures ? 0 : ++failures);
    db.exec(`CREATE TEMP TRIGGER fail_delivery BEFORE ${mode==='ignored'?'INSERT ON delivery_claim':'UPDATE ON outbox'}
      WHEN NEW.eventId=(SELECT eventId FROM facts ORDER BY seq LIMIT 1)
        AND (${mode==='ack'?"NEW.state='confirmed' OR NEW.attempts>OLD.attempts":'1'})
      BEGIN SELECT CASE WHEN fail_delivery()>0 THEN RAISE(${mode==='ignored'?'IGNORE':"ABORT,'I08'"}) END; END`);
  }}});
  await f.add('person');
  for(const name of ['First','Second']) await f.send('build',{kind:'facility',name,placeId:'study'});
  for(let n=0;n<6;n++){await f.restart();f.wait(6);await f.pulse();}
  assert.equal(count(f,"outbox WHERE state='confirmed'"),mode==='temporary'?2:1);
  assert.equal(count(f,'inbox'),['claim','ignored'].includes(mode)?1:2);
  assert.equal((await f.state()).attention,mode==='temporary'?0:1);
  assert.equal(failures,['claim','ignored'].includes(mode)?3:mode==='ack'?2:1);assert.equal(f.requests.length,0);
});

for(const mode of ['live','expired','temporary']) test(`G09 queued turn ${mode} shares a single failure count across claim, expiry and restart`,async t=>{
  let attempts=0;
  const f=setup(t,{connections:{view:()=>({}),bind(db){
    db.function('reject_claim',()=>Number(++attempts<3 || mode!=='temporary'));
    db.exec(`CREATE TEMP TRIGGER stop BEFORE UPDATE OF state ON turns
      WHEN OLD.rowid=1 AND OLD.state='queued' AND NEW.state!='queued'
      BEGIN SELECT CASE WHEN reject_claim() THEN RAISE(ABORT,'blocked') END; END`);
  }}});
  const a=(await f.add('aa')).people[0],b=(await f.add('bb')).people.find(x=>x.id==='bb');
  await f.say(a.session,'first');
  assert.equal(await f.pulse(),'NEEDS_ATTENTION');assert.equal(attempts,1);
  if(mode==='expired') {
    f.wait(91);
    for(let i=0;i<3;i++){await f.restart();f.wait(6);await f.pulse();}
    await f.say(a.session,'second');
  }
  await f.say(b.session,'other');
  for(let i=0;i<6;i++){await f.restart();f.wait(6);await f.pulse();}
  f.wait(100);await f.pulse();
  assert.equal(attempts,3);
  assert.equal((await f.state()).attention,Number(mode!=='temporary'));
  assert.equal(count(f,"turns WHERE state='completed' AND personaId='bb'"),1);
  assert.equal(count(f,"turns WHERE state='completed' AND personaId='aa'"),Number(mode!=='live'));
  assert.equal(f.requests.length,mode==='live'?1:2);
  assert.equal(count(f,'world_effects'),0);assert.equal(count(f,'town_channel_outbox'),0);
});

for(const job of ['expired-turn','stale-turn']) test(`G18 retains prior ${job} isolation and retry budget without a startup rewrite`,async t=>{
  let hits=0;
  const f=setup(t,{connections:{view:()=>({}),bind(db){
    db.function('hits',()=>++hits);
    db.exec(`CREATE TEMP TRIGGER stop BEFORE UPDATE OF state ON turns WHEN OLD.rowid IN (1,2)
      BEGIN SELECT hits(); SELECT RAISE(ABORT,'stop'); END`);
  }}});
  await f.add('reader');seed(f);
  f.db.exec(`INSERT INTO cleanup_failures SELECT '${job}',turnId,3,0,'NEEDS_ATTENTION' FROM turns WHERE rowid=1;
    INSERT INTO cleanup_failures SELECT '${job}',turnId,2,0,'retry' FROM turns WHERE rowid=2;
    UPDATE turns SET expiresAt=1 WHERE rowid=2`);
  for(let i=0;i<6;i++) {await f.restart();f.wait(6);await f.pulse();}
  assert.equal(hits,1);assert.equal((await f.state()).attention,2);
  assert.equal(count(f,"cleanup_failures WHERE attempts=3 AND state='NEEDS_ATTENTION'"),2);
  assert.equal(count(f,'cleanup_failures'),2);assert.equal(f.requests.length,0);
});
