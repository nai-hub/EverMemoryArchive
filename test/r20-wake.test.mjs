import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {labWorld} from '../scripts/resident-lab.mjs';
import {openCore} from '../src/core.mjs';
import {fixturePolicy} from '../src/gate.mjs';
import {socialDirectory} from '../src/social-directory.mjs';

function fixture(t,file) {
  let ms=1000;
  const lab=labWorld({clock:()=>ms,file});
  const {core,player,store:{db,tx}}=lab;
  t.after(()=>core.close());
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const write=sql=>tx(()=>db.exec(sql));
  const count=table=>one(`SELECT count(*) n FROM ${table}`).n;
  const act=(ref,text)=>player.act({ref,text,requestId:randomUUID()});
  act(player.state().join);
  if (player.state().place.id==='home') {
    act(player.state().exits[0].ref);
    core.advance(102);player.settle();
  }
  function speak(text='我们在露台。') {
    assert.equal(act(player.state().listeners.find(p=>p.name==='缪缪').ref,text).status,'committed');
    return one('SELECT eventId FROM social_speeches ORDER BY rowid DESC LIMIT 1').eventId;
  }
  return {...lab,one,write,count,act,speak,elapse:n=>{ms+=n;}};
}

test('R20-04 · both host opt-in and the isolated project are required',t=>{
  for (const [projectId,residentLab] of [['ordinary',true],['ema-resident-lab',false]]) {
    const core=openCore({file:':memory:',projectId,residentLab,worldInstanceId:'isolated',policy:fixturePolicy});
    t.after(()=>core.close());
    for (const method of ['publishResident','dispatchResidentWakes']) assert.equal(method in core,false);
  }
});

test('R20-04 · only confirmed directed hearing gets an independent, non-renewable root',t=>{
  const {store,core,one,count,speak,elapse}=fixture(t);
  core.register({personaId:'peer',profile:'旁听者',tools:['observe']});
  store.tx(db=>{
    db.exec("INSERT INTO world_actors(id,place) VALUES('peer','terrace')");
    socialDirectory(db).joinActor('peer','旁听者');
  });
  const first=speak();
  assert.equal(core.dispatchResidentWakes().checked,0);
  assert.throws(()=>store.tx(()=>core.dispatchResidentWakes()),/OUTSIDE_TRANSACTION_REQUIRED/);
  elapse(3000);const second=speak('另一句');elapse(10000);
  assert.equal(core.drain(),4);
  assert.equal(core.dispatchSocialWakes().checked,0);
  assert.equal(count('turns'),0);
  const {checked,signaled,wakes}=core.dispatchResidentWakes();
  assert.deepEqual([checked,signaled],[2,1]);
  assert.deepEqual(wakes.map(w=>[w.eventId,w.recipientId,w.outcome]),[[first,'sage','queued'],[second,'sage','merged']]);
  assert.equal(wakes[0].turnId,wakes[1].turnId);
  const row=one(`SELECT t.*,s.confirmed,s.deadline,w.sessionId,w.bindingVersion FROM turns t
    JOIN stimuli s USING(wakeId) JOIN wake_scope w USING(wakeId)`);
  assert.deepEqual([row.rootEventId,row.depth,row.parentTaskRef,row.rootDeadline,row.expiresAt,row.deadline],
    [first,0,null,61000,61000,61000]);
  assert.deepEqual([row.confirmed,row.sessionId,row.bindingVersion],[1,null,null]);
  assert.equal(one("SELECT count(*) n FROM social_wakes WHERE parentTurnId='' AND rootEventId=?",first).n,2);
  assert.equal(core.memories('peer').length,2);
  assert.equal(count('cognition_history'),4);
  assert.equal(count('people'),2);
  assert.equal(count('stimuli'),1);
  assert.equal(core.dispatchResidentWakes().checked,0);
  assert.equal(core.dispatchSocialWakes().checked,0);
  assert.equal(count('gate_attempt'),0);
});

test('R20-04 · delayed burst expires at the first command, never when the last delivery arrived',t=>{
  const {core,count,speak,elapse}=fixture(t);
  speak();elapse(4000);speak();elapse(56000);core.drain();
  assert.deepEqual(core.dispatchResidentWakes().wakes.map(w=>w.outcome),['EXPIRED','EXPIRED']);
  assert.equal(count('turns'),0);
  assert.equal(count('cognition_history'),2);
});

test('R20-04 · a current decision absorbs hearing without a second stimulus or an extended lease',t=>{
  const {core,one,count,speak}=fixture(t);
  const wakeId=core.signal({personaId:'sage',sourceId:'other',contentRef:'initiative',deadline:2000});
  const turnId=core.incoming(wakeId);
  const original=one('SELECT * FROM turns');
  speak();core.drain();
  const [wake]=core.dispatchResidentWakes().wakes;
  assert.deepEqual([wake.outcome,wake.turnId],['merged',turnId]);
  assert.deepEqual(one('SELECT * FROM turns'),original);
  assert.equal(count('stimuli'),1);
  assert.equal(count('gate_attempt'),0);
});

for (const [name,change] of [
  ['speaker in transit',({player,act})=>act(player.state().exits[0].ref)],
  ['leave and rejoin',({player,act})=>{act(player.state().leave);act(player.state().join);}],
  ['paused',({authority})=>{authority.mode='paused';}],
  ['revoked',({authority})=>{authority.permissionVersion++;}],
  ['listener moved and returned',({write})=>write(`UPDATE world_actors SET place='beach',revision=revision+1 WHERE id='sage';
    UPDATE world_actors SET place='terrace',revision=revision+1 WHERE id='sage'`)],
  ['listener generation',({write})=>write("UPDATE people SET runtimeGeneration=runtimeGeneration+1 WHERE personaId='sage'")],
  ['listener asleep',({core})=>core.setActorState('sage',{asleep:true})],
  ['no longer audible',({core})=>core.setPlaceMeta('terrace',{acoustic:'silent'})],
  ['lost receipt proof',({write})=>write("UPDATE player_receipts SET evidence='{}' WHERE kind='say'")],
  ['detached experience',({write})=>write("UPDATE experiences SET description='{}'")],
]) test(`R20-04 · ${name} after confirmation cannot create a decision`,t=>{
  const f=fixture(t);
  f.speak();f.core.drain();change(f);
  const result=f.core.dispatchResidentWakes();
  assert.equal(result.wakes[0]?.outcome,'FORBIDDEN');
  assert.equal(f.core.dispatchResidentWakes().checked,0);
  for (const table of ['stimuli','turns','gate_attempt']) assert.equal(f.count(table),0);
  assert.equal(f.count('cognition_history'),1);
});

test('R20-04 · host restart revokes both unclaimed and undelivered opportunities without a catch-up',async t=>{
  const file=join(mkdtempSync(join(tmpdir(),'ema-wake-')),'fixture.sqlite');
  const a=fixture(t,file);
  a.speak();a.core.drain();assert.equal(a.core.dispatchResidentWakes().signaled,1);
  a.speak();a.core.close();
  const b=fixture(t,file);
  b.core.drain();assert.equal(b.core.dispatchResidentWakes().signaled,0);
  assert.equal((await b.core.run('sage')).outcome,'idle'); // stale before any SDK or I04 work
  assert.equal(b.one('SELECT state FROM turns').state,'STALE_VERSION');
  assert.equal(b.count('turns'),1);
  assert.equal(b.count('cognition_history'),2);
  assert.equal(b.count('gate_attempt'),0);
});

test('R20-04 · gate denial is durable, not a retry when capacity returns',t=>{
  const {core,write,speak,count}=fixture(t);
  speak();core.drain();write('UPDATE gate_control SET quarantined=1');
  assert.equal(core.dispatchResidentWakes().wakes[0].outcome,'BUDGET_DENIED');
  write('UPDATE gate_control SET quarantined=0');
  assert.equal(core.dispatchResidentWakes().checked,0);
  assert.equal(count('turns'),0);assert.equal(count('gate_attempt'),0);
});

test('R20-04 · failed wake receipt rolls back I02 atomically and stops after bounded retries',t=>{
  const {core,speak,write,count,one,elapse}=fixture(t);
  speak();core.drain();
  write(`CREATE TEMP TRIGGER fail_record BEFORE INSERT ON social_wakes BEGIN SELECT RAISE(ABORT,'fail'); END`);
  for (const delay of [1000,2000,4000]) {
    assert.equal(core.dispatchResidentWakes().checked,1);
    assert.equal(core.dispatchResidentWakes().checked,0);
    elapse(delay);
  }
  const failure=one("SELECT * FROM cleanup_failures WHERE job='social-wake'");
  assert.deepEqual([failure.attempts,failure.state],[3,'NEEDS_ATTENTION']);
  assert.equal(core.dispatchResidentWakes().checked,0);
  for (const table of ['turns','stimuli','consumption','social_wakes','social_cooldown','gate_attempt']) assert.equal(count(table),0);
});

test('R20-04 · 100+ short sentences retain every source in bounded pages without renewing the first wake',t=>{
  const {core,count,speak,one,elapse}=fixture(t);
  const root=speak();
  for (let i=1;i<101;i++) speak(`第${i+1}句`);
  for (const n of [32,32,32,5]) assert.equal(core.drain(),n);
  for (const n of [32,32,32,5]) {
    const page=core.dispatchResidentWakes();
    assert.equal(page.checked,n);
    assert.equal(count('turns'),1);
    elapse(1000);
  }
  assert.equal(one('SELECT count(*) n FROM social_wakes WHERE rootEventId=?',root).n,101);
  assert.equal(count('cognition_history'),101);
  elapse(56000);assert.equal(core.dispatchResidentWakes().checked,0);
  assert.equal(one('SELECT state FROM turns').state,'EXPIRED');
  assert.equal(count('gate_attempt'),0);
});

test('R20-04 · a fresh presence cannot bypass pair cooldown from a previous queue',t=>{
  const {core,act,player,count,speak,elapse}=fixture(t);
  speak();core.drain();assert.equal(core.dispatchResidentWakes().signaled,1);
  act(player.state().leave);act(player.state().join);elapse(1000);
  speak();core.drain();assert.equal(core.dispatchResidentWakes().wakes[0].outcome,'COOLDOWN');
  elapse(5000);assert.equal(core.dispatchResidentWakes().checked,0);
  assert.equal(count('turns'),1);assert.equal(count('gate_attempt'),0);
});
