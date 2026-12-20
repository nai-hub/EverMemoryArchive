import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,tool,settings,data,result} from './ab-fixture.mjs';
import {openCore} from '../src/core.mjs';
import {penguinPolicy,legacyCallLimits,penguinCallLimits} from '../src/gate.mjs';
import {digest} from '../src/runtime.mjs';

// 08-A / S-DET. All choices are SDK events supplied to the isolated town.
const windowAt=(startAt,endAt=startAt+180)=>({startAt,endAt,timeZone:'UTC'});
const count=(f,from,...params)=>f.one(`SELECT count(*) n FROM ${from}`,...params).n;
const submitted=(f,root)=>count(f,`gate_handoff h JOIN town_spending s ON s.attemptId=h.id WHERE s.source=?`,root);
const dueTurns=f=>count(f,"turns JOIN stimuli USING(wakeId) WHERE contentRef='plan-due'");
const appointment=f=>f.one('SELECT * FROM appointments');
const position=f=>f.one("SELECT place,revision FROM world_actors WHERE id='fixture'");
async function resident(f,more={}) {
  const {session}=(await f.add('fixture')).people[0];
  await f.send('settings',settings('fixture',{leisure:5,...more}));
  return session;
}
async function plan(f,{entry='chat',kind='reminder',delay=120,lag=0,window}={}) {
  const session=await resident(f);
  if (entry==='idle') f.wait(1801);
  else await f.say(session,'test');
  const origin=f.args.clock();
  f.wait(lag);
  const timeWindow=window??windowAt(Math.floor(f.args.clock()/1000)+delay);
  if (kind==='reminder') f.reply.push(()=>tool('rememberIntent',{operation:'create',text:'test'}));
  f.reply.push(i=>tool('changePlan',{operation:'add',planRef:data(i).plan.planRef,
    goalRef:kind==='reminder'?result(i).intentRef:data(i).scene.destinations[0].destinationRef,timeWindow},'add'));
  assert.equal(await f.pulse(),'completed');
  const parent=f.one('SELECT * FROM turns');
  assert.equal(parent.rootDeadline,origin+600000);
  const output={messages:f.outputs};
  assert.equal(output.messages.at(-1).payload.tool_call_id,'add');
  const attempts=kind==='reminder'?3:2;
  assert.equal(submitted(f,parent.rootEventId),attempts);
  assert.equal(f.requests.length,attempts);
  return {session,parent,answer:result(output),timeWindow};
}
function limited(answer,reasonCode='ROOT_DEADLINE') {
  assert.equal(answer.status,'rejected','the caller must learn that an active reminder cannot be scheduled');
  assert.equal(answer.reasonCode,reasonCode);
}
function oneReminder(f,parent) {
  const a=appointment(f);
  assert.equal(a.state,'due');
  assert.equal(f.one('SELECT outcome FROM reconsider').outcome,'queued');
  assert.equal(count(f,"stimuli WHERE contentRef='plan-due'"),1);
  assert.equal(dueTurns(f),1);
  const child=f.one(`SELECT t.*,w.reminderId,w.sessionId,s.confirmed,c.outcome FROM turns t
    JOIN stimuli s USING(wakeId) JOIN wake_scope w USING(wakeId) JOIN consumption c USING(wakeId,turnId)
    WHERE s.contentRef='plan-due'`);
  assert.equal(child.reminderId,a.itemId);
  assert.equal(child.sessionId,f.one('SELECT sessionId FROM wake_scope WHERE wakeId=?',parent.wakeId).sessionId);
  assert.equal(child.confirmed,1);
  assert.equal(child.outcome,'queued');
  assert.equal(child.state,'completed');
  assert.equal(child.parentTaskRef,parent.turnId);
  assert.equal(child.rootEventId,parent.rootEventId);
  assert.equal(child.rootDeadline,parent.rootDeadline);
  assert.ok(child.expiresAt<=parent.rootDeadline);
  assert.notEqual(child.leaseId,parent.leaseId);
  assert.equal(f.requests.filter(r=>r.sessionId===child.turnId).length,1);
  assert.equal(count(f,`outbox o JOIN facts f USING(eventId) WHERE o.consumerId='personal' AND o.purpose='memory'
    AND o.state='confirmed' AND f.receiptId IN (SELECT receiptId FROM intentions UNION SELECT receiptId FROM plan_receipts WHERE status='due')`),2);
}
function oneMove(f,before) {
  const a=appointment(f);
  assert.equal(a.state,'completed');
  assert.equal(count(f,'world_effects'),1);
  assert.equal(count(f,`plan_outcomes o JOIN world_effects e ON e.receipt_id=o.actionReceipt AND e.evidence_id=o.evidenceId
    JOIN facts f ON f.eventId=e.event_id WHERE f.kind='presence.moved' AND o.sourceReceipt=? AND o.itemId=?
    AND o.activityId IS NOT NULL AND o.state='completed'`,a.receiptId,a.itemId),1);
  assert.equal(position(f).revision,before.revision+1);
  assert.equal(position(f).place,JSON.parse(a.goal).to);
  assert.equal(count(f,'reconsider'),0);
  assert.equal(dueTurns(f),0);
}

// 2 × 2 × 2 × 5 = 40. Keep independent idle roots out of the reminder counts.
for (const restarts of [0,3]) for (const entry of ['chat','idle'])
for (const kind of ['reminder','move']) for (const delay of [120,540,600,1800,86400]) {
  test(`G01 I02/04/06/08 ${entry} ${kind} +${delay}s reopen=${restarts}`,async t=>{
    const f=setup(t);
    const {parent,answer,timeWindow}=await plan(f,{entry,kind,delay});
    const before=position(f),item=appointment(f),calls=f.requests.length;
    const short=kind==='reminder' && delay<600;
    const unavailable=kind==='reminder' && !short;
    for (let i=0;i<restarts;i++) await f.restart();
    assert.equal(f.requests.length,calls);
    f.wait(delay);
    for (let i=0;i<3;i++) {await f.pulse();f.wait(5);}
    const idle=count(f,`turns JOIN stimuli USING(wakeId) WHERE contentRef='initiative' AND rootEventId<>?`,parent.rootEventId);
    assert.equal(idle,Number(delay>=1800));
    assert.equal(f.requests.length-calls,idle+Number(short));
    assert.equal(count(f,'gate_handoff'),f.requests.length);
    assert.equal(submitted(f,parent.rootEventId)-calls,Number(short));
    assert.equal(count(f,'town_channel_outbox'),0);
    if (kind==='reminder') {
      assert.deepEqual(position(f),before);
      assert.equal(count(f,'world_effects'),0);
      assert.equal(count(f,'plan_outcomes WHERE evidenceId IS NOT NULL'),0);
      assert.equal(count(f,'intentions WHERE active=1'),1);
    }
    if (unavailable) {
      assert.equal(dueTurns(f),0);
      limited(answer);
      assert.equal(item,undefined);
      assert.equal(count(f,"facts WHERE kind='plan.changed'"),0);
      assert.equal(count(f,'reconsider'),0);
      return;
    }
    assert.equal(answer.status,'scheduled');
    assert.deepEqual(answer.timeWindow,timeWindow);
    assert.equal(item.state,'scheduled');
    assert.equal(item.rootEventId,parent.rootEventId);
    assert.equal(item.turnId,parent.turnId);
    assert.equal(appointment(f).itemId,item.itemId);
    assert.equal(count(f,'plan_outcomes'),1);
    if (short) oneReminder(f,parent);
    else oneMove(f,before);
  });
}

// Use the same synthetic SQLite file for trusted clock, I02 replay and I08
// barriers. No model port is supplied to this second, synchronous core.
function withCore(f,fn,clock=f.args.clock) {
  const core=openCore({file:f.args.file,projectId:f.args.projectId,worldInstanceId:'seaside-town-1',clock,policy:penguinPolicy});
  try {return fn(core);} finally {core.close();}
}
const disable=f=>withCore(f,core=>assert.ok(core.rotate('fixture',1,{enabled:false,tools:[]})));

for (const [lag,delay] of [[0,599],[0,600],[0,601],[60,539],[60,540]]) {
  test(`G01 original host deadline, input waited ${lag}s, reminder +${delay}s`,async t=>{
    const f=setup(t);
    const {parent,answer}=await plan(f,{lag,delay});
    f.wait(delay);
    // Hold H fixed for the due fact, I08 confirmation and claim at H=599.
    await f.pulse();await f.pulse();
    if (lag+delay<600) {
      oneReminder(f,parent);
      const wake=f.one("SELECT wakeId FROM stimuli WHERE contentRef='plan-due'");
      const ack=f.one('SELECT * FROM consumption WHERE wakeId=?',wake.wakeId);
      f.wait(2);await f.restart();
      withCore(f,core=>{
        assert.deepEqual(core.consume(wake.wakeId),{...ack});
        assert.ok(core.confirm(ack));
      });
      await f.pulse();
      oneReminder(f,parent);
      assert.equal(f.requests.length,4);
    } else {
      assert.equal(dueTurns(f),0);
      assert.equal(f.requests.length,3);
      limited(answer);
    }
  });
}

for (const h of [599,600,601]) test(`G01 world due +540s, I08 withheld until host +${h}s`,async t=>{
  const f=setup(t);
  const {parent,timeWindow}=await plan(f,{delay:540});
  f.wait(540);
  withCore(f,core=>{
    core.advance(timeWindow.startAt);
    core.advance(timeWindow.startAt);
    assert.equal(appointment(f).state,'due');
    assert.equal(count(f,`plan_receipts JOIN outbox USING(eventId) WHERE status='due' AND state='pending'
      AND consumerId='personal' AND purpose='memory'`),1);
    assert.equal(count(f,'reminder_attempts'),0);
    assert.equal(dueTurns(f),0);
    f.wait(h-540);
    core.drain();
    core.advance(timeWindow.startAt);
  });
  await f.pulse();await f.pulse();
  if (h<600) oneReminder(f,parent);
  else {
    assert.equal(dueTurns(f),0);
    assert.equal(f.one('SELECT outcome FROM reconsider').outcome.toUpperCase(),'EXPIRED');
    assert.equal(f.requests.length,3);
  }
});

test('G01 delayed claim at the root deadline cannot revive a queued wake across midnight',async t=>{
  const f=setup(t);
  f.wait(86400-300);
  const {parent,timeWindow}=await plan(f,{delay:540});
  f.wait(540);
  withCore(f,core=>{
    core.advance(timeWindow.startAt);
    core.drain();
    core.advance(timeWindow.startAt);
  });
  assert.equal(dueTurns(f),1);
  const child=f.one('SELECT * FROM turns WHERE parentTaskRef=?',parent.turnId);
  assert.equal(child.state,'queued');
  assert.equal(child.rootDeadline,parent.rootDeadline);
  f.wait(60);await f.restart();await f.pulse();
  assert.equal(f.one('SELECT state FROM turns WHERE turnId=?',child.turnId).state,'EXPIRED');
  assert.equal(f.requests.length,3);
  assert.equal(count(f,'gate_handoff'),3);
});

for (const op of ['reschedule','too late','withdraw','disable']) test(`G01 before due: ${op}`,async t=>{
  const f=setup(t);
  const {session}=await plan(f);
  const old=appointment(f);
  if (op==='disable') disable(f);
  else {
    f.wait(30); // The editing turn has 30s more than the original root.
    await f.say(session,'edit');
    f.reply.push(i=>{
      const {plan}=data(i);
      return op==='withdraw'?tool('rememberIntent',{operation:'withdraw',intentRef:plan.intentions[0].intentRef}):
        tool('changePlan',{operation:'reschedule',planRef:plan.planRef,itemRef:plan.items[0].itemRef,
          timeWindow:windowAt(old.startAt+(op==='too late'?480:120))});
    });
    assert.equal(await f.pulse(),'completed');
  }
  const calls=f.requests.length;
  if (op==='too late') {
    limited(result(f.requests.at(-1)));
    assert.deepEqual(appointment(f),old);
  }
  if (op==='reschedule') {
    assert.equal(appointment(f).itemId,old.itemId);
    assert.equal(appointment(f).revision,old.revision+1);
    assert.equal(appointment(f).startAt,old.startAt+120);
  }
  await f.restart();f.wait(op==='disable'?120:90);await f.pulse();await f.pulse();
  if (op==='reschedule') {
    assert.equal(count(f,'due_dispatch'),0);
    assert.equal(f.requests.length,calls);
    f.wait(120);await f.pulse();await f.pulse();
  }
  if (op==='withdraw'||op==='disable') {
    assert.equal(appointment(f).state,'blocked');
    assert.equal(count(f,'reconsider'),0);
    assert.equal(dueTurns(f),0);
    assert.equal(f.requests.length,calls);
  } else {
    oneReminder(f,f.one('SELECT * FROM turns WHERE turnId=?',old.turnId));
    assert.equal(f.requests.length,calls+1);
  }
  assert.equal(count(f,'world_effects'),0);
});

test('G01 exhausted parent fan-out is visible at add, no replacement root',async t=>{
  const f=setup(t);
  const session=await resident(f);
  await f.say(session,'test');
  f.reply.push(()=>tool('rememberIntent',{operation:'create',text:'test'}),i=>{
    withCore(f,core=>{
      for (const sourceId of ['child1','child2']) {
        const id=core.signal({personaId:'fixture',parentTaskRef:i.sessionId,sourceId,contentRef:'test',deadline:f.args.clock()+1000});
        const ack=core.consume(id);
        assert.equal(ack.outcome,'queued');
        assert.ok(core.confirm(ack));
      }
    });
    return tool('changePlan',{operation:'add',planRef:data(i).plan.planRef,goalRef:result(i).intentRef,
      timeWindow:windowAt(data(i).scene.observedAt+120)});
  });
  assert.equal(await f.pulse(),'completed');
  const answer=result(f.requests.at(-1));
  f.wait(120);await f.pulse();await f.pulse();
  assert.equal(count(f,'turns'),3);
  assert.equal(f.one('SELECT count(DISTINCT rootEventId) n FROM turns').n,1);
  assert.equal(f.requests.length,3);
  limited(answer,'ROOT_LIMIT');
  assert.equal(appointment(f),undefined);
});

test('G01 public recipients use all I04 root attempts before due (6 legacy / 12 default), no extra submission',async t=>{
  for (const limits of [legacyCallLimits, penguinCallLimits]) {
    const f=setup(t,{callLimits:limits});
    await resident(f);const otherRoom=(await f.add('other')).people.find(p=>p.id==='other').session;
    await f.say(otherRoom,'先看下群');f.reply.push(()=>tool('readRoom',{page:0}));await f.pulse();
    f.requests.length=0;
    await f.say('public','test','fixture');
    f.reply.push(
      ()=>tool('rememberIntent',{operation:'create',text:'test'}),
      i=>tool('changePlan',{operation:'add',goalRef:result(i).intentRef,planRef:data(i).plan.planRef,timeWindow:windowAt(data(i).scene.observedAt+120)}),
      ...Array.from({length:limits.toolCalls-2},()=>()=>tool('observe')),
    );
    assert.equal(await f.pulse(),'completed');
    const {rootEventId}=appointment(f);
    f.wait(5);
    f.reply.push(...Array.from({length:limits.toolCalls},()=>()=>tool('observe')));
    assert.equal(await f.pulse(),'completed');
    assert.equal(submitted(f,rootEventId),limits.rootAttempts);
    f.wait(115);await f.pulse();await f.pulse();await f.restart();await f.pulse();
    assert.equal(f.requests.length,limits.rootAttempts);
    assert.equal(count(f,'gate_handoff')-2,limits.rootAttempts);
    assert.equal(dueTurns(f),0);
    assert.equal(f.one('SELECT outcome FROM reconsider').outcome,'ROOT_LIMIT');
    assert.equal(count(f,'world_effects'),0);
  }
});

for (const hostDelay of [599,600]) test(`G01 W11 town pulse, independent world clock and H+${hostDelay}s`,async t=>{
  let tick=7000;
  const f=setup(t,{worldClock:()=>tick});
  const {parent}=await plan(f,{window:windowAt(7120)});
  assert.equal(f.one("SELECT occurredAt FROM facts WHERE kind='message.received'").occurredAt,7000);
  f.wait(hostDelay);
  await f.restart();await f.pulse();
  assert.equal(f.one('SELECT tick FROM world_clock').tick,7000);
  assert.equal(appointment(f).state,'scheduled');
  assert.equal(count(f,'due_dispatch'),0);
  tick=7120;
  await f.pulse();await f.pulse();
  assert.equal(f.one('SELECT tick FROM world_clock').tick,7120);
  if (hostDelay<600) oneReminder(f,parent);
  else {
    assert.equal(appointment(f).state,'expired');
    assert.equal(dueTurns(f),0);
    assert.equal(f.requests.length,3);
  }
});

for (const kind of ['intent.changed','plan.changed']) test(`G01/G09 pending I08 ${kind} retires at host deadline`,async t=>{
  const f=setup(t);
  const {timeWindow}=await plan(f);
  f.wait(120);
  withCore(f,core=>{
    core.advance(timeWindow.startAt);
    core.drain();
    // Simulate lost delivery confirmation while the world clock stays still.
    const lost=f.db.prepare(`UPDATE outbox SET state='pending' WHERE purpose='memory' AND consumerId='personal'
      AND eventId=(SELECT eventId FROM facts WHERE kind=? ORDER BY seq DESC LIMIT 1)`).run(kind);
    assert.equal(lost.changes,1);
    core.advance(timeWindow.startAt);
    assert.equal(f.one('SELECT outcome FROM reconsider').outcome,'pending');
    f.wait(60);
    core.advance(timeWindow.startAt);
    assert.equal(f.one('SELECT outcome FROM reconsider').outcome,'expired');
    core.drain();
  });
  await f.restart();await f.pulse();
  assert.equal(count(f,'reminder_attempts'),0);
  assert.equal(dueTurns(f),0);
  assert.equal(f.requests.length,3);
});

test('G01/G09 a full page waiting on I08 cannot hide the next confirmed reminder',async t=>{
  const f=setup(t);
  const {timeWindow}=await plan(f);
  f.wait(120);
  withCore(f,core=>{core.advance(timeWindow.startAt);core.drain();});
  const {itemId}=appointment(f);
  // Only the tail has real authorization. The preceding synthetic notices
  // reproduce a delivery backlog and must never be offered to I02.
  f.db.exec('UPDATE reconsider SET rowid=33; UPDATE reminder_cursor SET pos=0');
  for (let n=1;n<=32;n++) {
    const id=`waiting-${n}-`;
    f.db.prepare(`INSERT INTO appointments SELECT ?,planId,revision,startAt,endAt,state,goal,turnId,
      rootEventId,receiptId,permissionVersion,runtimeGeneration FROM appointments WHERE itemId=?`).run(id,itemId);
    f.db.prepare(`INSERT INTO facts SELECT NULL,?||streamSeq,?||streamSeq,kind,occurredAt,turnId,rootEventId,
      schemaVersion,?||streamSeq,?,streamSeq FROM facts WHERE streamId=?`).run(id,id,id,id,itemId);
    f.db.prepare(`INSERT INTO plan_receipts SELECT ?||2,?,revision,sourceReceipt,status,?||2
      FROM plan_receipts WHERE itemId=? AND status='due'`).run(id,id,id,itemId);
    f.db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
      VALUES(?||2,'personal','fixture','memory',1,'{}')`).run(id);
    f.db.prepare(`INSERT INTO reconsider(rowid,itemId,personaId,parentTaskRef,deadline,permissionVersion,runtimeGeneration,untilTick)
      SELECT ?,?,personaId,parentTaskRef,deadline,permissionVersion,runtimeGeneration,untilTick FROM reconsider WHERE itemId=?`).run(n,id,itemId);
  }
  withCore(f,core=>{
    assert.equal(core.advance(timeWindow.startAt).reminders,0);
    assert.equal(count(f,"reconsider WHERE outcome='pending'"),33);
  });
  await f.restart();
  withCore(f,core=>{
    assert.equal(core.advance(timeWindow.startAt).reminders,1);
    assert.equal(f.one("SELECT itemId FROM reconsider WHERE outcome='queued'").itemId,itemId);
    assert.equal(count(f,'reminder_attempts'),1);
    f.wait(60);
    core.advance(timeWindow.startAt);
    assert.equal(count(f,"reconsider WHERE outcome='expired'"),32);
  });
  assert.equal(f.requests.length,3);
});

// W11. Host milliseconds change only after the independent 3s lease commits.
for (const [tick,h,expected] of [[7000,199,'completed'],[7000,201,'stale'],[7600,199,'expired']]) {
  test(`G01 W11 [7000,7600) tick=${tick}, H=${h}, lease ends at 200`,async t=>{
    const f=setup(t,{clock:()=>100000});
    await plan(f,{kind:'move',window:windowAt(7000,7600)});
    const before=position(f);
    const clock=()=>f.one('SELECT 1 FROM due_dispatch')?h*1000:197000;
    withCore(f,core=>{
      assert.deepEqual(core.advance(6999).appointments,[]);
      assert.equal(count(f,'due_dispatch'),0);
      assert.deepEqual(core.advance(tick).appointments,[expected]);
    },clock);
    assert.equal(f.one('SELECT untilMs FROM due_dispatch').untilMs,200000);
    assert.equal(f.one('SELECT tick FROM world_clock').tick,tick);
    if (expected==='completed') oneMove(f,before);
    else {
      assert.equal(appointment(f).state,expected==='expired'?'expired':'scheduled');
      assert.equal(count(f,'world_effects'),0);
      assert.deepEqual(position(f),before);
    }
    assert.equal(f.requests.length,2);
  });
}

test('G01 W11 one I04 attempt keeps the observation after continuation denial',async t=>{
  const f=setup(t,{budgetMode:'enforced'});
  await f.say(await resident(f),'test');
  f.reply.push(()=>{
    // Fault injection after admission. A cap known in advance would leave
    // this last expression tool-free and would not exercise W11.
    f.db.exec('UPDATE town_budget_shared SET dayCalls=1');
    return tool('observe');
  });
  assert.equal(await f.pulse(),'BUDGET_DENIED');
  await f.restart();await f.pulse();
  assert.equal(count(f,"experiences WHERE source='perception.local'"),1);
  assert.equal(count(f,'gate_handoff'),1);
  assert.equal(f.requests.length,1);
  assert.equal(count(f,'world_effects'),0);
});

// G05. Cut between SQLite transactions. The host cannot finish the old turn,
// and an injected storage error must not invite another SDK continuation.
function cut(f,point) {
  f.db.exec(`CREATE TRIGGER interrupt_finish BEFORE UPDATE OF state ON turns WHEN OLD.state='running'
    BEGIN SELECT RAISE(ABORT,'interrupt before final reply'); END`);
  if (point==='world') f.db.exec(`CREATE TRIGGER interrupt_tool BEFORE INSERT ON world_calls
    BEGIN SELECT RAISE(ABORT,'interrupt before world commit'); END`);
  if (point==='complete') f.db.exec(`CREATE TRIGGER interrupt_tool BEFORE UPDATE OF state ON native_calls WHEN NEW.state='returned'
    BEGIN SELECT RAISE(ABORT,'interrupt before completion'); END`);
}
async function interrupt(f,point) {
  cut(f,point);
  try {assert.equal(await f.pulse(),'NEEDS_ATTENTION');}
  finally {f.db.exec('DROP TRIGGER interrupt_finish; DROP TRIGGER IF EXISTS interrupt_tool');}
  assert.equal(f.one('SELECT state FROM turns').state,'running');
  assert.equal(f.requests.length,1);
  assert.equal(count(f,'gate_handoff'),1);
}
function recoveryFixture(t,adapters={},budgetMode='observe') {
  let sent=0;
  const qq={worldId:'fixture-qq',exclusiveSender:true,authorize:()=>true,verify:event=>event,
    control:()=>({status:'DISCONNECTED'}),send:()=>{sent++;}};
  const f=setup(t,{budgetMode,adapters:{...adapters,qq}});
  const snapshot=()=>({calls:f.requests.length,handoffs:count(f,'gate_handoff'),attempts:count(f,'gate_attempt'),
    sent,outbox:count(f,'town_channel_outbox'),messages:count(f,'town_messages'),turns:count(f,'turns'),
    receipts:count(f,'world_calls'),effects:count(f,'world_effects'),facts:count(f,'facts'),position:position(f),
    tools:count(f,'town_tools'),notes:count(f,'town_notes'),reads:count(f,'town_channel_reads')});
  f.recover=async()=>{
    const before=snapshot();
    assert.equal(before.sent,0);
    assert.equal(before.outbox,0);
    for (let i=0;i<3;i++) {
      await f.restart();await f.pulse();
      assert.deepEqual(snapshot(),before);
    }
  };
  return f;
}
const native=f=>f.one("SELECT * FROM native_calls WHERE callId='cut'");
for (const mode of ['valid','revoked','expired','missing','digest mismatch','receipt mismatch','recovery write fault']) {
  test(`G05 I05/07/08 interrupted town move, ${mode}, three reopens`,async t=>{
    const f=recoveryFixture(t);
    await f.say(await resident(f),'test');
    const before=position(f);
    f.reply.push(i=>tool('move',{destinationRef:data(i).scene.destinations[0].destinationRef},'cut'));
    await interrupt(f,mode==='missing'?'world':'complete');
    const pending=native(f);
    assert.equal(pending.state,'pending');
    assert.equal(pending.receiptId,null);
    const receipt=f.one(`SELECT receipt_id,payload_digest FROM world_calls WHERE json_extract(origin,'$.turnId')=?
      AND json_extract(origin,'$.callId')=? AND json_extract(origin,'$.attemptId')=?`,pending.turnId,pending.callId,pending.attemptId);
    if (mode==='missing') {
      assert.equal(receipt,undefined);
      assert.deepEqual(position(f),before);
      assert.equal(count(f,'world_effects'),0);
    } else {
      assert.equal(receipt.payload_digest,pending.digest);
      assert.equal(position(f).revision,before.revision+1);
      assert.equal(count(f,'world_effects WHERE receipt_id=?',receipt.receipt_id),1);
      assert.equal(count(f,"facts WHERE kind='presence.moved' AND receiptId=?",receipt.receipt_id),1);
    }
    if (mode==='revoked') disable(f);
    if (mode==='expired') f.wait(61);
    if (mode==='digest mismatch') f.db.prepare('UPDATE native_calls SET digest=? WHERE turnId=? AND callId=?')
      .run(digest(['move',{destinationRef:'different'}]),pending.turnId,pending.callId);
    if (mode==='receipt mismatch') f.db.exec(`UPDATE world_calls SET response=json_set(response,'$.payloadDigest','wrong')`);
    // Keep failing the local receipt link across restarts, while allowing
    // quarantine and normal I08 recovery to commit independently.
    if (mode==='recovery write fault') f.db.exec(`CREATE TRIGGER fail_link BEFORE UPDATE ON native_calls
      WHEN NEW.state='returned' BEGIN SELECT RAISE(ABORT,'fixture'); END`);
    await f.recover();
    if (mode==='recovery write fault') {
      f.db.exec('DROP TRIGGER fail_link');
      await f.pulse();
      assert.equal(f.requests.length,1);
      assert.equal(count(f,'world_effects'),1);
    }
    const after=native(f);
    assert.equal(after.turnId,pending.turnId);
    assert.equal(after.attemptId,pending.attemptId);
    if (mode==='valid') {
      assert.equal(after.state,'returned');
      assert.equal(after.receiptId,receipt.receipt_id);
      assert.equal(count(f,"experiences WHERE source='presence.moved'"),1);
    } else if (mode==='revoked'||mode==='expired') {
      assert.ok(['committed_stale','NEEDS_ATTENTION'].includes(after.state),`unexpected state ${after.state}`);
      if (after.receiptId!==null) assert.equal(after.receiptId,receipt.receipt_id);
      if (mode==='revoked') assert.equal(count(f,"experiences WHERE source='presence.moved'"),0);
    } else {
      assert.equal(after.state,'NEEDS_ATTENTION');
      assert.equal(after.receiptId,null);
    }
  });
}

const note={operation:'create',kind:'diary',title:'test',text:'synthetic',audience:'self'};
for (const committed of [false,true]) test(`G05 I05 conversation transaction, commit=${committed}`,async t=>{
  const f=recoveryFixture(t,{},'enforced');
  // The committed case stops at finish, after the tool succeeded. Keep its
  // separate, ordinary continuation out of this interruption fixture.
  await f.say(await resident(f),'test');
  f.reply.push(()=>{
    if (committed) f.db.exec('UPDATE town_budget_shared SET dayCalls=1');
    return tool('notebook',note,'cut');
  });
  await interrupt(f,committed?'finish':'complete');
  const expected=Number(committed);
  assert.equal(count(f,'town_notes'),expected);
  assert.equal(count(f,'town_tools'),expected);
  assert.equal(count(f,'native_calls'),expected);
  assert.equal(count(f,'world_calls'),0);
  const saved=native(f);
  if (committed) {
    assert.equal(saved.state,'returned');
    assert.equal(saved.digest,digest(['notebook',note]));
    assert.equal(count(f,`town_tools t JOIN town_notes n USING(receipt)
      WHERE t.turnId=? AND t.callId=? AND t.receipt=?`,saved.turnId,saved.callId,saved.receiptId),1);
  }
  await f.recover();
  assert.deepEqual(native(f),saved);
});

for (const different of [false,true]) test(`G05 conversation replay by turn and call, changed payload=${different}`,async t=>{
  const f=recoveryFixture(t);
  await f.say(await resident(f),'test');
  f.reply.push(()=>tool('notebook',note,'cut'),()=>tool('notebook',different?{...note,text:'changed'}:note,'cut'));
  assert.equal(await f.pulse(),'completed');
  const first=result(f.requests[1]),second=result(f.requests[2]);
  assert.equal(first.status,'saved');
  if (different) assert.equal(second.reasonCode,'CONFLICT');
  else assert.deepEqual(second,first);
  assert.equal(count(f,'town_notes'),1);
  assert.equal(count(f,'town_tools'),1);
  assert.equal(count(f,'world_calls'),0);
  assert.equal(native(f).receiptId,f.one('SELECT receipt FROM town_tools').receipt);
  await f.recover();
});

test('G05 interrupted notebook with no receipt cannot borrow a world receipt from another turn',async t=>{
  const f=recoveryFixture(t);
  const session=await resident(f);
  await f.say(session,'one');
  f.reply.push(()=>tool('observe',{},'cut'));
  assert.equal(await f.pulse(),'completed');
  const other=native(f);
  assert.equal(count(f,'world_calls WHERE receipt_id=?',other.receiptId),1);
  await f.say(session,'two');
  f.db.exec(`CREATE TRIGGER interrupt_note BEFORE INSERT ON town_tools BEGIN SELECT RAISE(ABORT,'fixture'); END`);
  f.reply.push(()=>tool('notebook',note,'cut'));
  assert.equal(await f.pulse(),'NEEDS_ATTENTION');
  f.db.exec('DROP TRIGGER interrupt_note');
  const current=()=>f.one("SELECT * FROM native_calls WHERE turnId<>? AND callId='cut'",other.turnId);
  assert.equal(current().state,'pending');
  assert.equal(count(f,'town_tools'),0);
  assert.equal(count(f,'town_notes'),0);
  await f.recover();
  assert.deepEqual(f.one('SELECT * FROM native_calls WHERE turnId=? AND callId=?',other.turnId,other.callId),other);
  assert.equal(current().receiptId,null);
  assert.equal(current().state,'NEEDS_ATTENTION');
});

for (const revoke of [false,true]) test(`G05 async browseFeed, revoke during wait=${revoke}`,async t=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let browsed=0;
  const bilibili={worldId:'fixture-feed',authorize:()=>true,
    control:({action})=>action==='disconnect'?{status:'DISCONNECTED'}:{status:'CONNECTED',accountRef:'test',ownerId:'owner'},
    async browse({targetRef}) {
      browsed++;entered.resolve();await release.promise;
      return {targetRef,sourceRef:'post',authorRef:'writer',fetchedAt:f.args.clock(),cached:false,boundary:'excerpt',text:'synthetic-title'};
    }};
  const f=recoveryFixture(t,{bilibili});
  await resident(f);
  const command=action=>f.send('channel',{personaId:'fixture',channel:'bilibili',action});
  await command('connect');await f.pulse();f.wait(1801);
  f.reply.push(()=>tool('browseFeed',{},'cut'));
  const pulse=f.pulse();
  try {
    assert.equal(await Promise.race([entered.promise.then(()=>true),pulse.then(()=>false)]),true);
    assert.equal(native(f).state,'pending');
    assert.equal(count(f,'town_tools'),0);
    // The second connection must leave this live async callback in charge.
    withCore(f,core=>assert.equal(core.reconcile(),0));
    assert.equal(native(f).state,'pending');
    if (revoke) await command('disconnect');
  } finally {release.resolve();}
  assert.equal(await pulse,revoke?'STALE_VERSION':'completed');
  assert.equal(count(f,'town_channel_reads'),1);
  assert.equal(count(f,'town_channel_reads WHERE evidence IS NOT NULL'),Number(!revoke));
  assert.equal(count(f,'town_tools'),Number(!revoke));
  assert.equal(count(f,'world_calls'),0);
  assert.equal(f.requests.length,revoke?1:2);
  if (revoke) assert.doesNotMatch(JSON.stringify(f.requests),/synthetic-title/);
  else assert.equal(result(f.requests.at(-1)).untrusted,true);
  await f.recover();
  assert.equal(browsed,1);
  assert.equal(native(f).state,revoke?'NEEDS_ATTENTION':'returned');
  assert.equal(native(f).receiptId,revoke?null:f.one('SELECT receipt FROM town_tools').receipt);
});

test('G05/G09 expired world turns and interrupted calls are processed in batches of 32',async t=>{
  const f=setup(t);
  const turn=f.db.prepare(`INSERT INTO world_agent_turns VALUES(?,?,?,?,'running',1,1,1,0)`);
  const call=f.db.prepare(`INSERT INTO world_agent_calls VALUES(?,?,?,?,'pending',NULL)`);
  for (let n=0;n<35;n++) {
    turn.run(`turn-${n}`,`op-${n}`,`root-${n}`,`lease-${n}`);
    call.run(`turn-${n}`,'test',digest(['proposeEvent',{}]),`attempt-${n}`);
  }
  for (const left of [3,0,0]) {
    await f.restart();await f.pulse();
    assert.equal(count(f,"world_agent_turns WHERE state='running'"),left);
    assert.equal(count(f,"world_agent_calls WHERE state='NEEDS_ATTENTION'"),35-left);
  }
  assert.equal(f.requests.length,0);
  assert.equal(count(f,'world_effects'),0);
});

for(const mode of ['filtered','wrong-version','missing']) test(`G01 confirmed flag alone cannot authorize a ${mode} I08 receipt`,async t=>{
  const f=setup(t);
  const {timeWindow}=await plan(f);
  f.wait(120);
  withCore(f,core=>{
    core.advance(timeWindow.startAt);core.drain();
    const {eventId}=f.one("SELECT eventId FROM plan_receipts WHERE status='due'");
    const predicate=" WHERE eventId=? AND consumerId='personal' AND purpose='memory'";
    if(mode==='missing') f.db.prepare(`DELETE FROM experiences WHERE commitRef IN (SELECT commitRef FROM inbox${predicate})`).run(eventId);
    const change=mode==='missing'?'DELETE FROM inbox':mode==='filtered'?'UPDATE inbox SET filtered=1':'UPDATE outbox SET permissionVersion=2';
    assert.equal(f.db.prepare(change+predicate).run(eventId).changes,1);
    core.advance(timeWindow.startAt);
    assert.equal(f.one('SELECT outcome FROM reconsider').outcome,'NEEDS_ATTENTION');
  });
  await f.restart();await f.pulse();
  assert.equal(count(f,'reminder_attempts'),0);assert.equal(dueTurns(f),0);assert.equal(f.requests.length,3);
});
