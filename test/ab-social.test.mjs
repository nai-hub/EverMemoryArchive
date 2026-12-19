import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {setup,tool,settings,data,result} from './ab-fixture.mjs';

// 08-A G06 · P05/07/09 · I02/05/07/08 · V-W14 · S-DET only.
// Each choice comes from that resident's SDK event and their own current scene.
async function choose(f,id,name,args,status=name==='startJoint'?'accepted':'committed') {
  const {session}=f.one('SELECT session FROM town_people WHERE id=?',id);
  await f.say(session,'合成来信');
  const before=f.requests.length;
  f.reply.push(input=>tool(name,args(data(input).scene)));
  assert.equal(await f.pulse(),'completed',name);
  assert.equal(f.requests.length-before,2,name);
  const reply=result(f.requests.at(-1));
  assert.equal(reply.status,status,name);
  return reply;
}

async function town(t,{pairs=[['aa','bb',1500]],onEnd,start=true}={}) {
  let tick=1000;
  // The local bind hook runs on the actual writer, including after every reopen.
  // Count outside SQLite so RAISE(ABORT) cannot erase the attempted publication.
  const connections=onEnd && {view:()=>({}),bind(db) {
    db.function('g06_fault',at=>Number(onEnd(at)));
    db.exec(`CREATE TEMP TRIGGER g06_end BEFORE INSERT ON facts
      WHEN NEW.kind='activity.ended' AND g06_fault(NEW.occurredAt)
      BEGIN SELECT RAISE(ABORT,'G06 injected write failure'); END`);
  }};
  const f=setup(t,{budgetMode:'enforced',clock:()=>tick*1000,connections});
  f.at=at=>{tick=at;};
  f.all=(q,...params)=>f.db.prepare(q).all(...params);
  for (const [a,b,endAt] of pairs) {
    for (const id of [a,b]) {
      await f.add(id);
      await f.send('settings',settings(id,{leisure:0}));
    }
    const invite=await choose(f,a,'invite',s=>({targetRef:s.actors.find(p=>p.name===b).actorRef,
      goalRef:s.place.destinationRef,timeWindow:{startAt:1100,endAt,timeZone:'UTC'}}));
    const accepted=await choose(f,b,'respond',s=>({invitationRef:s.invitations[0].invitationRef,decision:'accept'}));
    assert.deepEqual([invite.state,accepted.state,invite.revision,accepted.revision],['open','accepted',1,1]);
  }
  f.at(1100);
  // Drain the two optional social wakes per invitation at zero leisure budget.
  const before=f.requests.length;
  for (let i=0;i<pairs.length*2;i++) await f.pulse();
  assert.equal(f.requests.length,before);
  if (!start) return f;
  for (const [a,b] of pairs) {
    const started=await choose(f,a,'startJoint',s=>({invitationRef:s.invitations[0].invitationRef}));
    assert.equal(started.state,'active');
    const joined=f.all(`SELECT p.personaId,p.joinedAt,p.state,j.invitationRevision FROM joint_participants p
      JOIN joint_activities j USING(activityId) JOIN facts e ON e.receiptId=p.joinReceiptId
      WHERE e.kind='activity.started' AND p.personaId IN (?,?) ORDER BY p.personaId`,a,b);
    assert.deepEqual(joined.map(p=>Object.values(p)),[[a,1100,'active',1],[b,1100,'active',1]]);
  }
  return f;
}

function rotate(f,enabled) {
  const store=openStore({...f.args,worldInstanceId:'seaside-town-1'});
  try {
    const people=runtime(store);
    assert.ok(people.rotate('bb',1,{enabled,tools:enabled?['listen']:[]}));
    const {permissionVersion,runtimeGeneration}=people.person('bb');
    assert.deepEqual([permissionVersion,runtimeGeneration],[2,2]);
  } finally { store.close(); }
}

const person=(f,id)=>f.one('SELECT * FROM joint_participants WHERE personaId=?',id);
const activity=(f,id='aa')=>f.one(`SELECT a.* FROM joint_activities a JOIN joint_participants p USING(activityId)
  WHERE p.personaId=?`,id);
const sideEffects=f=>[f.requests.length,...Object.values(f.one(`SELECT
  (SELECT count(*) FROM gate_attempt) attempts,(SELECT count(*) FROM town_channel_outbox) sends,
  (SELECT count(*) FROM world_calls) calls,(SELECT count(*) FROM world_invitations) invitations`))];
function endings(f,id) {
  return f.all(`SELECT e.occurredAt,o.permissionVersion,o.state,i.filtered,x.personaId,x.permissionVersion AS version,
    json_extract(x.description,'$.status') status,json_extract(x.description,'$.joinedAt') joinedAt,
    coalesce(json_extract(x.description,'$.leftAt'),json_extract(x.description,'$.endedAt')) untilAt
    FROM facts e JOIN outbox o USING(eventId) LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
    LEFT JOIN experiences x USING(commitRef) WHERE e.kind='activity.ended' AND o.recipientRef=? ORDER BY e.seq`,id)
    .map(row=>Object.values(row));
}
const expectedEnd=(id,at=1500,status='completed')=>[[at,1,'confirmed',0,id,1,status,1100,at]];

for (const mode of ['unchanged','leaveJoint','disabled','listen-only']) {
  test(`G06 openTown / ${mode} preserves each actual interval and original audience`,async t=>{
    const f=await town(t);
    const original=person(f,'bb');
    f.at(1300);
    await f.pulse(); // advance the authoritative world clock before rotating the identity
    if (mode==='leaveJoint') {
      const left=await choose(f,'bb','leaveJoint',s=>({activityRef:s.jointActivities[0].activityRef}));
      assert.equal(left.leftAt,1300);
    } else if (mode!=='unchanged') rotate(f,mode==='listen-only');
    const before=sideEffects(f);
    f.at(1500);
    await f.pulse();
    await f.pulse();
    assert.deepEqual(sideEffects(f),before);
    assert.deepEqual(endings(f,'aa'),expectedEnd('aa'));
    const a=person(f,'aa'),b=person(f,'bb');
    assert.equal(a.state,'completed');
    assert.ok(a.endEvidenceId);
    assert.deepEqual([b.joinedAt,b.joinReceiptId],[1100,original.joinReceiptId]);
    if (mode==='disabled' || mode==='listen-only') {
      assert.deepEqual({state:b.state,leftAt:b.leftAt,deliveries:endings(f,'bb')},
        {state:'left',leftAt:1300,deliveries:[]});
    } else {
      const left=mode==='leaveJoint';
      assert.equal(b.state,left?'left':'completed');
      assert.equal(b.leftAt,left?1300:null);
      assert.ok(b.endEvidenceId && b.endEvidenceId!==a.endEvidenceId);
      assert.deepEqual(endings(f,'bb'),left?expectedEnd('bb',1300,'stopped'):expectedEnd('bb'));
    }
  });
}

function assertRolledBack(f) {
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='activity.ended'").n,0);
  assert.equal(f.one("SELECT count(*) n FROM experiences WHERE source='activity.ended'").n,0);
  assert.equal(f.one(`SELECT count(*) n FROM joint_participants WHERE endEvidenceId IS NOT NULL OR endReceiptId IS NOT NULL
    OR endEventId IS NOT NULL OR state='completed'`).n,0);
  assert.equal(f.one('SELECT count(*) n FROM social_event_peers LEFT JOIN facts USING(eventId) WHERE facts.eventId IS NULL').n,0);
  assert.equal(f.one('SELECT count(*) n FROM outbox LEFT JOIN facts USING(eventId) WHERE facts.eventId IS NULL').n,0);
  assert.notEqual(activity(f).state,'completed');
}

test('G06 openTown / persistent failure stops on attempt three across three reopens',async t=>{
  let writes=0,broken=true;
  const f=await town(t,{onEnd:()=>{writes++;return broken;}});
  const before=sideEffects(f),counts=[];
  for (let i=0;i<4;i++) {
    f.at(1500+120*i);
    if (i) await f.restart();
    await f.pulse();
    counts.push(writes);
    assertRolledBack(f);
  }
  broken=false;
  f.at(2100);
  await f.pulse();
  await f.pulse();
  const {stage,attempts}=activity(f);
  assert.deepEqual(sideEffects(f),before);
  assert.deepEqual({counts,afterRepair:writes,stage,attempts},
    {counts:[1,2,3,3],afterRepair:3,stage:'NEEDS_ATTENTION',attempts:3});
  assertRolledBack(f);
});

test('G06 openTown / failure on the second participant rolls back both, restart settles exactly once',async t=>{
  let writes=0;
  const f=await town(t,{onEnd:()=>++writes===2});
  const before=sideEffects(f);
  f.at(1500);
  await f.pulse();
  assert.equal(writes,2);
  assertRolledBack(f);
  await f.restart();
  f.at(1620);
  await f.pulse();
  await f.restart();
  await f.pulse();
  assert.equal(writes,4);
  assert.deepEqual(sideEffects(f),before);
  for (const id of ['aa','bb']) assert.deepEqual(endings(f,id),expectedEnd(id));
});

test('G06 openTown / a failing earlier activity cannot block another pair due in the same pulse',async t=>{
  let faults=0;
  const f=await town(t,{pairs:[['aa','bb',1500],['cc','dd',1501]],onEnd:at=>{
    if (at!==1500) return false;
    faults++;
    return true;
  }});
  const before=sideEffects(f);
  f.at(1501);
  await f.pulse();
  assert.equal(faults,1);
  assert.deepEqual(sideEffects(f),before);
  for (const id of ['aa','bb']) assert.deepEqual(endings(f,id),[]);
  for (const id of ['cc','dd']) assert.deepEqual(endings(f,id),expectedEnd(id,1501));
});

test('G06 openTown / a new identity generation cannot inherit consent before start',async t=>{
  const f=await town(t,{start:false});
  rotate(f,true);
  await f.restart();
  const reply=await choose(f,'aa','startJoint',s=>({invitationRef:s.invitations[0].invitationRef}),'rejected');
  assert.equal(reply.reasonCode,'NOT_AVAILABLE');
  assert.equal(f.one('SELECT count(*) n FROM joint_activities').n,0);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='activity.started'").n,0);
});

test('G06 openTown / start freezes consent and authority per person and reserves the end stage',async t=>{
  const f=await town(t);
  const {stage,attempts,lease}=activity(f);
  const grants=['aa','bb'].map(id=>{
    const p=person(f,id);
    return [p.invitationRevision,p.joinedAt,p.permissionVersion,p.runtimeGeneration];
  });
  assert.deepEqual({grants,reserved:!!stage,attempts,lease},
    {grants:[[1,1100,1,1],[1,1100,1,1]],reserved:true,attempts:0,lease:null});
});

test('G06 openTown / the end lease is durable and independent of the expired start turn',async t=>{
  const observed=[];
  const f=await town(t,{onEnd:()=>{
    // A separate reader sees only a claim committed before the publication transaction.
    const {lease,untilMs,attempts}=activity(f);
    observed.push({lease,untilMs,attempts});
    return false;
  }});
  const start=f.one('SELECT leaseId,expiresAt FROM turns WHERE turnId=?',activity(f).turnId);
  const before=sideEffects(f);
  f.at(1500);
  assert.ok(start.expiresAt<f.args.clock());
  await f.pulse();
  await f.pulse();
  assert.deepEqual(sideEffects(f),before);
  assert.equal(observed.length,2);
  assert.deepEqual(observed[0],observed[1]);
  const {lease,untilMs,attempts}=observed[0];
  assert.ok(lease && lease!==start.leaseId,'missing independent end lease');
  assert.ok(untilMs>f.args.clock());
  assert.equal(attempts,1);
  assert.equal(activity(f).lease,null);
});

test('G06 openTown / per-person end receipts link the effect to the original fact across restart',async t=>{
  const f=await town(t);
  f.at(1500);
  await f.pulse();
  const ends=()=>f.all(`SELECT e.eventId,e.receiptId,o.recipientRef FROM facts e JOIN outbox o USING(eventId)
    WHERE e.kind='activity.ended' ORDER BY o.recipientRef`);
  const first=ends();
  await f.restart();
  await f.pulse();
  assert.deepEqual(ends(),first);
  assert.deepEqual(first.map(e=>e.recipientRef),['aa','bb']);
  assert.notEqual(first[0].receiptId,first[1].receiptId);
  for (const e of first) {
    const p=person(f,e.recipientRef);
    assert.ok(p.endEvidenceId && p.joinReceiptId!==e.receiptId);
    assert.deepEqual([p.endReceiptId,p.endEventId],[e.receiptId,e.eventId]);
  }
});

// Two independent openTown writers, no SDK or provider port, same synthetic file.
// Wait for both to open before releasing the deadline through the IPC barrier.
test('G06 openTown / two processes racing one deadline settle each participant once',{timeout:15000},async t=>{
  const f=await town(t);
  const before=sideEffects(f);
  const source=`
    import {openTown} from ${JSON.stringify(new URL('../src/town.mjs',import.meta.url).href)};
    const api=openTown({file:process.argv[1],projectId:'demo',automatic:false,authorized:()=>true,clock:()=>1500000});
    process.once('message',async()=>{
      try { if (await api.pulse()==='NEEDS_ATTENTION') process.exitCode=1; }
      finally { await api.close(); process.disconnect(); }
    });
    process.send('ready');`;
  const workers=[0,1].map(()=>spawn(process.execPath,['--input-type=module','-e',source,f.args.file],
    {env:{},stdio:['ignore','ignore','inherit','ipc']}));
  const exits=workers.map(w=>once(w,'exit'));
  try {
    await Promise.all(workers.map((w,i)=>Promise.race([
      once(w,'message').then(([msg])=>assert.equal(msg,'ready')),
      exits[i].then(([code])=>assert.fail(`writer exited before barrier (${code})`)),
    ])));
    for (const w of workers) w.send('advance');
    assert.deepEqual(await Promise.all(exits),[[0,null],[0,null]]);
  } finally {
    for (const w of workers) if (w.exitCode===null && w.signalCode===null) w.kill();
    await Promise.allSettled(exits);
  }
  const {state,endedAt,revision,attempts}=activity(f);
  assert.deepEqual([state,endedAt,revision,attempts],['completed',1500,2,1]);
  assert.deepEqual(sideEffects(f),before);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='activity.ended'").n,2);
  for (const id of ['aa','bb']) assert.deepEqual(endings(f,id),expectedEnd(id));
});

test('G06 openTown / a lease expiring inside the final transaction rolls back every effect',async t=>{
  let writes=0;
  const f=await town(t,{onEnd:()=>{
    if (++writes===1) f.at(1510);
    return false;
  }});
  const before=sideEffects(f);
  f.at(1500);
  await f.pulse();
  assert.ok(writes>0);
  assertRolledBack(f);
  assert.equal(activity(f).attempts,1);
  await f.restart();
  f.at(1520);
  await f.pulse();
  assert.equal(activity(f).attempts,2);
  for (const id of ['aa','bb']) assert.deepEqual(endings(f,id),expectedEnd(id));
  assert.deepEqual(sideEffects(f),before);
});

test('G06 openTown / generation and permission cutoffs survive restart without transferring either grant',async t=>{
  const f=await town(t);
  const before=sideEffects(f);
  f.at(1200);
  await f.pulse();
  f.db.exec("UPDATE people SET runtimeGeneration=runtimeGeneration+1 WHERE personaId='aa'");
  f.at(1300);
  await f.pulse();
  f.db.exec("UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='bb'");
  await f.restart();
  f.at(1500);
  await f.pulse();
  assert.equal(activity(f).state,'cancelled');
  for (const [id,cut] of [['aa',1200],['bb',1300]]) {
    const p=person(f,id);
    assert.deepEqual([p.state,p.joinedAt,p.leftAt,p.endReason],['left',1100,cut,'authorization_changed']);
    assert.ok(p.endReceiptId);
    assert.equal(p.endEvidenceId,null);
    assert.equal(p.endEventId,null);
    assert.deepEqual(endings(f,id),[]);
  }
  assert.deepEqual(sideEffects(f),before);
});

test('G06 openTown / reopening pre-G06 tables never infers authority from current people',async t=>{
  const f=await town(t);
  const before=sideEffects(f),start=person(f,'aa').joinReceiptId;
  // Reproduce the old schema only in this disposable two-person SQLite fixture.
  f.db.exec(`DROP TRIGGER social_cut_grant;
    DROP INDEX joint_due; DROP INDEX joint_grants;
    DROP TABLE joint_consents; DROP TABLE joint_revocations;
    ALTER TABLE joint_activities DROP COLUMN stage;
    ALTER TABLE joint_activities DROP COLUMN attempts;
    ALTER TABLE joint_activities DROP COLUMN lease;
    ALTER TABLE joint_activities DROP COLUMN untilMs;
    ALTER TABLE joint_participants DROP COLUMN permissionVersion;
    ALTER TABLE joint_participants DROP COLUMN runtimeGeneration;
    ALTER TABLE joint_participants DROP COLUMN invitationRevision;
    ALTER TABLE joint_participants DROP COLUMN endReason;
    ALTER TABLE joint_participants DROP COLUMN endReceiptId;
    ALTER TABLE joint_participants DROP COLUMN endEventId;`);
  await f.restart();
  assert.equal(activity(f).stage,'legacy');
  f.at(1500);
  await f.pulse();
  assert.equal(activity(f).state,'cancelled');
  const closed=activity(f);
  await f.restart();
  await f.pulse();
  assert.deepEqual(activity(f),closed);
  for (const id of ['aa','bb']) {
    const p=person(f,id);
    assert.deepEqual([p.state,p.joinedAt,p.joinReceiptId,p.permissionVersion,p.runtimeGeneration],['left',1100,start,null,null]);
    assert.deepEqual([p.endReason,p.leftAt,p.endEvidenceId,p.endEventId],['missing_grant',null,null,null]);
    assert.ok(p.endReceiptId);
    assert.deepEqual(endings(f,id),[]);
  }
  assert.deepEqual(sideEffects(f),before);
  assert.equal(f.one('PRAGMA foreign_key_check'),undefined);
});

// Synthetic old backlog only. Expiry needs no new role choice or SDK event.
function backlog(f,n) {
  f.db.prepare(`WITH RECURSIVE series(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM series WHERE i<?)
    INSERT INTO world_invitations(invitationId,revision,proposerId,recipientId,placeId,goalKind,goalLabel,goalData,
      startAt,endAt,state,receiptId,eventId,createdAt,updatedAt)
    SELECT printf('pending-%03d',i),1,'aa','bb','study','place','fixture','{}',1100,1500,'open',
      'receipt-'||i,'event-'||i,1000,1000 FROM series`).run(n);
}
const expired=f=>f.one("SELECT count(*) n FROM world_invitations WHERE state='expired'").n;

test('G09 openTown / 120 due invitations drain in bounded pages alongside a reserved end stage',async t=>{
  const f=await town(t);
  backlog(f,120);
  const before=sideEffects(f);
  f.at(1499);
  await f.pulse();
  assert.equal(expired(f),0);
  f.at(1500);
  for (const [i,count] of [32,32,32,24,0].entries()) {
    if (i) await f.restart();
    const n=expired(f);
    await f.pulse();
    assert.equal(expired(f)-n,count);
    for (const id of ['aa','bb']) assert.deepEqual(endings(f,id),expectedEnd(id));
  }
  assert.deepEqual(sideEffects(f),before);
});

test('G09 openTown / expiry skips a failing first page, backs off and persists the third failure',async t=>{
  const f=await town(t);
  backlog(f,34);
  const before=sideEffects(f);
  f.db.exec(`CREATE TRIGGER g09_failure BEFORE UPDATE OF state ON world_invitations
    WHEN NEW.state='expired' AND NEW.invitationId<='pending-032'
    BEGIN SELECT RAISE(ABORT,'G09 failed expiry'); END`);
  f.at(1500);
  await f.pulse();
  assert.equal(expired(f),0);
  await f.restart();
  await f.pulse();
  assert.equal(expired(f),2);
  const attempts=()=>f.one('SELECT sum(attempts) n FROM social_expiry_failures').n;
  await f.pulse();
  assert.equal(attempts(),32);
  for (const [at,n] of [[1501,64],[1502,64],[1503,96]]) {
    f.at(at);
    await f.restart();
    await f.pulse();
    assert.equal(attempts(),n);
  }
  f.db.exec('DROP TRIGGER g09_failure');
  f.at(1600);
  await f.restart();
  await f.pulse();
  assert.equal(expired(f),2);
  assert.equal(f.one("SELECT count(*) n FROM social_expiry_failures WHERE attempts=3 AND state='NEEDS_ATTENTION'").n,32);
  assert.deepEqual(sideEffects(f),before);
});

test('G09 openTown / legacy closeouts use at most 32 slots and leave the next valid grant reachable',async t=>{
  const f=await town(t);
  backlog(f,33);
  f.db.exec(`UPDATE world_invitations SET state='accepted',acceptedByRecipient=1,endAt=1499 WHERE state='open';
    INSERT INTO joint_activities(activityId,invitationId,invitationRevision,placeId,goalLabel,startAt,endAt,state,
      turnId,rootEventId,createdAt)
    SELECT invitationId,invitationId,revision,placeId,goalLabel,startAt,endAt,'active','legacy','legacy',startAt
      FROM world_invitations WHERE endAt=1499;
    INSERT INTO joint_participants(activityId,personaId,joinedAt,state,joinReceiptId)
    SELECT activityId,personaId,startAt,'active','old-'||activityId FROM joint_activities CROSS JOIN people WHERE stage='legacy'`);
  const before=sideEffects(f);
  f.at(1500);
  await f.pulse();
  const released=()=>f.one("SELECT count(*) n FROM joint_activities WHERE state='cancelled'").n;
  assert.equal(released(),32);
  assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='activity.ended'").n,0);
  await f.restart();
  await f.pulse();
  assert.equal(released(),33);
  assert.equal(f.one("SELECT count(*) n FROM joint_participants WHERE endReason='missing_grant'").n,66);
  for (const id of ['aa','bb']) assert.deepEqual(endings(f,id),expectedEnd(id));
  assert.deepEqual(sideEffects(f),before);
});

for(const action of ['sleep','rest','read']) test(`G06 ${action} cannot overlap live joint participation`,async t=>{
  const f=await town(t);f.at(1200);
  const denied=await choose(f,'bb',action,s=>action==='read'?{itemRef:s.items.find(i=>i.pages===5).itemRef}:{duration:3600},'rejected');
  assert.equal(denied.reasonCode,'NOT_AVAILABLE');
  assert.equal(f.one('SELECT count(*) n FROM mat_activities').n,0);
  assert.equal(person(f,'bb').state,'active');
  await choose(f,'bb','leaveJoint',s=>({activityRef:s.jointActivities[0].activityRef}));
  await choose(f,'bb',action,s=>action==='read'?{itemRef:s.items.find(i=>i.pages===5).itemRef}:{duration:3600},'accepted');
  f.at(1250);await f.pulse();for(let n=0;n<3;n++)await f.restart();f.at(1500);await f.pulse();
  assert.equal(person(f,'bb').leftAt,1200);assert.equal(person(f,'bb').state,'left');
  assert.deepEqual(endings(f,'bb'),expectedEnd('bb',1200,'stopped'));
});

for(const mode of ['missing','mismatch','failure','wrong-version','wrong-person','wrong-cursor']) test(`G01/G09 social parent ${mode} never starts a replacement root`,async t=>{
  let writes=0;
  const f=setup(t,{connections:{view:()=>({}),bind(db){
    if(mode==='failure') {
      db.function('fail_wake',()=>++writes);
      db.exec(`CREATE TEMP TRIGGER fail_social BEFORE INSERT ON social_wakes WHEN NEW.recipientId='bb' AND fail_wake()>0
        BEGIN SELECT RAISE(ABORT,'local failure'); END`);
    }
  }}});
  await f.add('aa');await f.add('bb');await f.send('settings',settings('bb',{leisure:1}));
  const tick=f.one('SELECT tick FROM world_clock').tick;
  await choose(f,'aa','invite',s=>({targetRef:s.actors[0].actorRef,goalRef:s.place.destinationRef,
    timeWindow:{startAt:tick+1100,endAt:tick+1500,timeZone:'UTC'}}));
  const before=sideEffects(f);
  if(mode==='missing') f.db.exec("UPDATE facts SET turnId='missing' WHERE kind='invitation.changed'");
  if(mode==='mismatch') f.db.exec("UPDATE facts SET rootEventId='invalid' WHERE kind='invitation.changed'");
  if(mode==='wrong-version') f.db.exec("UPDATE outbox SET permissionVersion=2 WHERE recipientRef='bb'");
  if(mode==='wrong-person') f.db.exec("UPDATE experiences SET personaId='aa' WHERE personaId='bb'");
  if(mode==='wrong-cursor') f.db.exec("UPDATE inbox SET cursor=cursor+1 WHERE recipientRef='bb'");
  for(let i=0;i<5;i++){await f.restart();f.wait(i===0&&mode==='missing'?601:31);await f.pulse();}
  assert.deepEqual(sideEffects(f),before);
  assert.equal(f.one('SELECT count(*) n FROM turns').n,1);
  if(mode==='failure'){assert.equal(writes,3);assert.equal((await f.state()).attention,1);}
  else assert.equal(f.one("SELECT outcome FROM social_wakes WHERE recipientId='bb'").outcome,'FORBIDDEN');
});

test('G02/G06 a reading participant must pause before starting a joint activity',async t=>{
  const f=await town(t,{start:false});
  await choose(f,'bb','read',s=>({itemRef:s.items.find(i=>i.pages===5).itemRef}),'accepted');
  const start=s=>({invitationRef:s.invitations[0].invitationRef});
  await choose(f,'aa','startJoint',start,'rejected');
  assert.equal(f.one('SELECT count(*) n FROM joint_activities').n,0);
  f.at(1280);await f.pulse();
  assert.equal(f.one('SELECT status FROM mat_activities').status,'paused');
  await choose(f,'aa','startJoint',start,'accepted');
  assert.equal(person(f,'bb').state,'active');
  assert.equal(f.one('SELECT progress FROM mat_activities').progress,3);
});
