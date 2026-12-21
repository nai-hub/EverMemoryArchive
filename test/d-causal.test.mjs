import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,tool,world,data,result,sdk,settings} from './ab-fixture.mjs';
import {digest} from '../src/runtime.mjs';

const window=(startAt,endAt)=>({startAt,endAt,timeZone:'UTC'});
const json=value=>JSON.parse(JSON.stringify(value));
const count=(f,sql,...args)=>f.one(sql,...args).n;

function twoPageWorld() {
  const seed=structuredClone(world);
  const book=seed.items.find(item=>item.kind==='book' && item.placeId==='study');
  book.name='《潮声两页》';
  book.pages=['潮线在礁石间缓缓退去。','第二页写着：月白贝壳留在潮池边。'];
  return {seed,book};
}

async function resident(f,id,budget=30) {
  await f.add(id);
  await f.send('settings',settings(id,{budget,leisure:0,limit:200}));
  return f.one('SELECT session FROM town_people WHERE id=?',id).session;
}

function causalFixture(t) {
  const {seed,book}=twoPageWorld();
  let tick=1000;
  const f=setup(t,{world:seed,worldClock:()=>tick,budgetMode:'observe'});
  f.tick=()=>tick;
  f.advance=async seconds=>{
    tick+=seconds;
    f.wait(6);
    return f.pulse(false);
  };
  f.choose=async (personaId,text,name,args,expected=name==='read'?'accepted':'committed')=>{
    const session=f.one('SELECT session FROM town_people WHERE id=?',personaId).session;
    f.wait(6);
    await f.say(session,text);
    let input,answer,error;
    f.reply.push(i=>{
      input=data(i);
      try { return tool(name,args(input)); }
      catch (e) { error=e;throw e; }
    },i=>{answer=result(i);return sdk.assistantText('收到。');});
    const outcome=await f.pulse(false);
    if(error) throw error;
    assert.equal(outcome,'completed',`${personaId}/${name}`);
    assert.equal(answer?.status,expected,JSON.stringify(answer));
    const ingress=f.one(`SELECT m.seq,m.text,i.turnId,i.status,t.wakeId,t.rootEventId,t.traceId,t.state,t.personaId,
      s.sourceKey,s.contentRef,s.confirmed,c.outcome consumptionOutcome
      FROM town_messages m JOIN town_inputs i USING(seq) JOIN turns t USING(turnId)
      JOIN stimuli s USING(wakeId) JOIN consumption c USING(wakeId)
      WHERE i.persona=? ORDER BY m.seq DESC LIMIT 1`,personaId);
    assert.equal(ingress.text,text);
    assert.equal(ingress.personaId,personaId);
    assert.equal(ingress.confirmed,1);
    assert.equal(ingress.consumptionOutcome,'queued');
    assert.equal(ingress.state,'completed');
    return {input,answer,ingress};
  };
  f.modelCounts=()=>({requests:f.requests.length,
    attempts:count(f,'SELECT count(*) n FROM gate_attempt'),
    handoffs:count(f,'SELECT count(*) n FROM gate_handoff'),
    spending:count(f,'SELECT count(*) n FROM town_spending'),
    native:count(f,'SELECT count(*) n FROM native_calls')});
  f.assertTurn=({turnId,rootEventId},name)=>{
    const calls=f.db.prepare(`SELECT n.*,json_extract(w.origin,'$.name') name,json_extract(w.origin,'$.turnId') originTurn,
      json_extract(w.origin,'$.rootEventId') originRoot,w.receipt_id worldReceipt
      FROM native_calls n JOIN world_calls w ON w.receipt_id=n.receiptId WHERE n.turnId=?`).all(turnId);
    assert.ok(calls.some(call=>call.name===name && call.originTurn===turnId && call.originRoot===rootEventId));
    for(const call of calls) {
      assert.equal(call.state,'returned');
      assert.equal(call.receiptId,call.worldReceipt);
      const gate=f.one('SELECT id,root,task,persona FROM gate_attempt WHERE id=?',call.attemptId);
      assert.equal(gate?.root,digest([rootEventId]),JSON.stringify({call,gate,expectedRoot:rootEventId}));
    }
    const attempts=f.db.prepare(`SELECT g.id,h.id handoff,s.attemptId spending,s.persona,s.source
      FROM gate_attempt g JOIN gate_handoff h USING(id) JOIN town_spending s ON s.attemptId=g.id
      WHERE g.root=? ORDER BY g.seq`).all(digest([rootEventId]));
    assert.ok(attempts.length>=2);
    assert.ok(attempts.every(row=>row.handoff===row.id && row.spending===row.id && row.source===rootEventId));
    return calls;
  };
  return {f,book};
}

function assertDelivered(f,eventIds,recipient) {
  for(const eventId of eventIds) {
    const row=f.one(`SELECT f.kind,o.state,i.filtered,i.cursor,f.seq,h.source
      FROM facts f JOIN outbox o USING(eventId)
      JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
      JOIN cognition_history h ON h.eventId=f.eventId AND h.commitRef=i.commitRef AND h.personaId=i.recipientRef
      WHERE f.eventId=? AND o.consumerId='personal' AND o.recipientRef=? AND o.purpose='memory'`,eventId,recipient);
    assert.ok(row,`missing confirmed personal projection for ${eventId}`);
    assert.equal(row.state,'confirmed');
    assert.equal(row.filtered,0);
    assert.equal(row.cursor,row.seq);
    assert.equal(row.source,row.kind);
  }
}

test('G12/V-B06 formal causal chain: private commitment → known route → independent read → recall',async t=>{
  const {f,book}=causalFixture(t);
  await resident(f,'reader');
  await resident(f,'non-audience');

  // The chosen book is physically held before the promise is made.
  const taken=await f.choose('reader','我先把这本两页书带上。','take',({scene})=>({
    itemRef:scene.items.find(item=>item.name===book.name && item.pages===2).itemRef,
  }));
  assert.equal(taken.answer.item,book.name);
  assert.equal(f.one('SELECT holderId FROM world_entities WHERE id=?',book.id).holderId,'reader');

  // Learn the second edge by the actor's own active observation, then return.
  const move=name=>({scene})=>({destinationRef:scene.destinations.find(place=>place.name===name).destinationRef});
  await f.choose('reader','我去露台亲自看看出口。','move',move('海景露台'));
  const observed=await f.choose('reader','我亲自观察露台周围。','observe',()=>({}),'observed');
  assert.ok(observed.answer.destinations.some(place=>place.name==='潮池海岸'));
  await f.choose('reader','我先回书房再安排。','move',move('海边小屋 · 书房'));

  const promiseText='如果你愿意，可以去海岸读完你手里的两页书。';
  const committed=await f.choose('reader',promiseText,'rememberIntent',({scene,plan})=>({
    operation:'commit',sourceRef:plan.sources.find(source=>source.source==='currentLetter').sourceRef,
    text:'去海岸读完《潮声两页》',deadline:1400,action:'read',
    itemRef:scene.inventory.find(item=>item.name===book.name && item.pages===2).itemRef,
  }));
  assert.ok(committed.answer.commitmentRef);
  f.assertTurn(committed.ingress,'rememberIntent');
  assert.equal(count(f,'SELECT count(*) n FROM appointments'),0,'commitment is not a schedule');

  const scheduled=await f.choose('reader','请按你已经亲见的路线安排，但仍由你决定执行。','changePlan',({plan})=>{
    const route=plan.routes.find(candidate=>candidate.via==='海景露台' && candidate.to==='潮池海岸');
    const commitment=plan.commitments.find(entry=>entry.status==='open');
    assert.ok(route && commitment);
    return {operation:'add',planRef:plan.planRef,goalRef:route.goalRef,commitmentRef:commitment.commitmentRef,
      timeWindow:window(1010,1300)};
  },'scheduled');
  const scheduleCalls=f.assertTurn(scheduled.ingress,'changePlan');
  const appointment=f.one('SELECT * FROM appointments');
  const goal=JSON.parse(appointment.goal);
  const commitment=f.one('SELECT commitmentId,revision FROM commitments WHERE withdrawn=0');
  assert.equal(goal.kind,'route');
  assert.equal(goal.commitmentId,commitment.commitmentId);
  assert.equal(goal.commitmentRevision,commitment.revision);
  assert.equal(appointment.turnId,scheduled.ingress.turnId);
  assert.equal(appointment.rootEventId,scheduled.ingress.rootEventId);
  assert.equal(appointment.receiptId,scheduleCalls.find(call=>call.name==='changePlan').receiptId);

  const outsiderBefore={
    outbox:count(f,"SELECT count(*) n FROM outbox WHERE recipientRef='non-audience'"),
    inbox:count(f,"SELECT count(*) n FROM inbox WHERE recipientRef='non-audience'"),
    history:count(f,"SELECT count(*) n FROM cognition_history WHERE personaId='non-audience'"),
  };
  const deterministicRoute=f.modelCounts();
  await f.advance(10);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='reader'").place,'terrace');
  assert.equal(count(f,'SELECT count(*) n FROM plan_route_legs'),1);
  assert.deepEqual(f.modelCounts(),deterministicRoute,'route leg one must not enter I04');
  await f.restart();
  assert.deepEqual(f.modelCounts(),deterministicRoute,'restart must not enter I04');
  await f.advance(0);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='reader'").place,'beach');
  assert.equal(f.one('SELECT state FROM appointments').state,'completed');
  assert.deepEqual(f.modelCounts(),deterministicRoute,'route leg two must not enter I04');

  const legs=f.db.prepare(`SELECT l.*,json_extract(w.origin,'$.scheduled.itemId') scheduledItem,
    json_extract(w.origin,'$.scheduled.revision') scheduledRevision,json_extract(w.origin,'$.turnId') turnId,
    json_extract(w.origin,'$.rootEventId') rootEventId,e.event_id eventId,e.evidence_id effectEvidence
    FROM plan_route_legs l JOIN world_calls w ON w.receipt_id=l.actionReceipt
    JOIN world_effects e ON e.receipt_id=l.actionReceipt ORDER BY l.step`).all();
  assert.deepEqual(legs.map(leg=>leg.step),[1,2]);
  for(const leg of legs) {
    assert.equal(leg.itemId,appointment.itemId);
    assert.equal(leg.scheduledItem,appointment.itemId);
    assert.equal(leg.scheduledRevision,appointment.revision);
    assert.equal(leg.turnId,scheduled.ingress.turnId);
    assert.equal(leg.rootEventId,scheduled.ingress.rootEventId);
    assert.equal(leg.evidenceId,leg.effectEvidence);
  }
  assertDelivered(f,legs.map(leg=>leg.eventId),'reader');
  assert.equal(count(f,'SELECT count(*) n FROM commitment_effects'),0,'arrival is not fulfillment');

  // A new I01/root and a new native call make the subjective choice to read.
  const reading=await f.choose('reader','你已经到海岸；是否现在读，由你自己决定。','read',({scene,plan})=>({
    itemRef:scene.inventory.find(item=>item.name===book.name && item.pages===2).itemRef,
    commitmentRef:plan.commitments.find(entry=>entry.status==='open').commitmentRef,
  }),'accepted');
  assert.notEqual(reading.ingress.rootEventId,scheduled.ingress.rootEventId);
  const readCalls=f.assertTurn(reading.ingress,'read');
  const readReceipt=readCalls.find(call=>call.name==='read').receiptId;
  const activity=f.one('SELECT * FROM mat_activities WHERE personaId=?','reader');
  const grant=f.one(`SELECT g.*,e.eventId startEvent,e.evidenceId startEvidence
    FROM mat_grants g JOIN mat_effects e ON e.receiptId=g.sourceReceipt WHERE g.activityId=?`,activity.activityId);
  assert.equal(grant.turnId,reading.ingress.turnId);
  assert.equal(grant.rootEventId,reading.ingress.rootEventId);
  assert.equal(grant.sourceReceipt,readReceipt);
  assert.equal(count(f,'SELECT count(*) n FROM commitment_actions WHERE receipt=? AND activityId=?',readReceipt,activity.activityId),1);

  const deterministicRead=f.modelCounts();
  await f.advance(60);
  assert.equal(f.one('SELECT progress FROM mat_cursors WHERE personaId=? AND itemId=?','reader',book.id).progress,1);
  assert.deepEqual(f.modelCounts(),deterministicRead,'page one must not enter I04');
  await f.advance(60);
  assert.deepEqual(json(f.one('SELECT status,progress,total FROM mat_activities WHERE activityId=?',activity.activityId)),
    {status:'completed',progress:2,total:2});
  assert.deepEqual(f.modelCounts(),deterministicRead,'terminal page must not enter I04');

  const fulfillment=f.one(`SELECT c.*,m.receiptId terminalReceipt,m.fact,f.kind,o.state,i.commitRef,h.source
    FROM commitment_effects c JOIN mat_effects m USING(eventId,evidenceId) JOIN facts f USING(eventId)
    JOIN outbox o ON o.eventId=f.eventId AND o.consumerId='personal' AND o.recipientRef='reader' AND o.purpose='memory'
    JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
    JOIN cognition_history h ON h.eventId=f.eventId AND h.commitRef=i.commitRef AND h.personaId=i.recipientRef`);
  assert.ok(fulfillment);
  assert.equal(fulfillment.kind,'activity.ended');
  assert.equal(fulfillment.state,'confirmed');
  assert.equal(fulfillment.source,'activity.ended');
  assert.equal(JSON.parse(fulfillment.fact).effect.page,2);
  assert.equal(fulfillment.receipt,readReceipt);
  assertDelivered(f,[grant.startEvent,fulfillment.eventId],'reader');

  const allCausalEvents=[...legs.map(leg=>leg.eventId),grant.startEvent,fulfillment.eventId];
  const marks=allCausalEvents.map(()=>'?').join(',');
  assert.equal(count(f,`SELECT count(*) n FROM outbox WHERE recipientRef='non-audience' AND eventId IN (${marks})`,...allCausalEvents),0);
  assert.equal(count(f,`SELECT count(*) n FROM inbox WHERE recipientRef='non-audience' AND eventId IN (${marks})`,...allCausalEvents),0);
  assert.equal(count(f,`SELECT count(*) n FROM cognition_history WHERE personaId='non-audience' AND eventId IN (${marks})`,...allCausalEvents),0);
  assert.deepEqual({
    outbox:count(f,"SELECT count(*) n FROM outbox WHERE recipientRef='non-audience'"),
    inbox:count(f,"SELECT count(*) n FROM inbox WHERE recipientRef='non-audience'"),
    history:count(f,"SELECT count(*) n FROM cognition_history WHERE personaId='non-audience'"),
  },outsiderBefore,'non-audience projections must not grow');

  const recalled=await f.choose('reader','请回想月白贝壳那一页。','recall',()=>({query:'月白贝壳'}),'recalled');
  assert.equal(recalled.answer.mode,'lexical');
  assert.equal(recalled.answer.memories.length,1);
  assert.match(JSON.stringify(recalled.answer.memories),/月白贝壳/);
});

test('V-B06 same private suggestion has independent text / remember / schedule / immediate / withdraw outcomes',async t=>{
  const {seed}=twoPageWorld();
  let tick=1000;
  const f=setup(t,{world:seed,worldClock:()=>tick,budgetMode:'observe'});
  const suggestion='如果你愿意，可以去露台走走；不做也没关系。';
  const ids=['text-only','remember','schedule','immediate','withdraw'];
  for(const id of ids) await resident(f,id,20);

  async function send(id,responders) {
    const session=f.one('SELECT session FROM town_people WHERE id=?',id).session;
    f.wait(6);await f.say(session,suggestion);
    f.reply.push(...responders);
    assert.equal(await f.pulse(false),'completed');
  }
  const terrace=input=>data(input).scene.destinations.find(place=>place.name==='海景露台').destinationRef;

  await send('text-only',[()=>sdk.assistantText('我暂时不行动。')]);
  await send('remember',[input=>tool('rememberIntent',{operation:'create',text:'以后也许去露台'}),()=>sdk.assistantText('我先记下。')]);
  await send('schedule',[input=>{
    const {plan}=data(input);
    return tool('changePlan',{operation:'add',planRef:plan.planRef,goalRef:terrace(input),timeWindow:window(2000,2100)});
  },()=>sdk.assistantText('我安排在以后。')]);
  await send('immediate',[input=>tool('move',{destinationRef:terrace(input)}),()=>sdk.assistantText('我现在过去。')]);
  await send('withdraw',[input=>tool('rememberIntent',{operation:'create',text:'以后也许去露台'}),input=>{
    const saved=result(input);
    return tool('rememberIntent',{operation:'withdraw',intentRef:saved.intentRef});
  },()=>sdk.assistantText('我改主意，不保留了。')]);

  assert.equal(count(f,"SELECT count(*) n FROM town_messages WHERE sender IS NULL AND text=?",suggestion),5);
  assert.equal(count(f,"SELECT count(*) n FROM native_calls n JOIN turns t USING(turnId) WHERE t.personaId='text-only'"),0);
  assert.equal(count(f,"SELECT count(*) n FROM intentions WHERE personaId='text-only'"),0);
  assert.equal(count(f,"SELECT count(*) n FROM calendars WHERE personaId='text-only'"),0);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='text-only'").place,'study');

  assert.deepEqual(json(f.one("SELECT text,active FROM intentions WHERE personaId='remember'")),
    {text:'以后也许去露台',active:1});
  assert.equal(count(f,"SELECT count(*) n FROM calendars WHERE personaId='remember'"),0);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='remember'").place,'study');

  assert.equal(f.one(`SELECT a.state FROM appointments a JOIN calendars c USING(planId)
    WHERE c.personaId='schedule'`).state,'scheduled');
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='schedule'").place,'study');
  assert.equal(count(f,`SELECT count(*) n FROM world_effects WHERE json_extract(fact,'$.personaId')='schedule'`),0);

  assert.equal(count(f,"SELECT count(*) n FROM calendars WHERE personaId='immediate'"),0);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='immediate'").place,'terrace');
  assert.equal(count(f,`SELECT count(*) n FROM world_effects WHERE json_extract(fact,'$.personaId')='immediate'
    AND json_extract(fact,'$.type')='presence.moved'`),1);

  assert.deepEqual(json(f.one("SELECT active,revision FROM intentions WHERE personaId='withdraw'")),{active:0,revision:2});
  assert.equal(count(f,"SELECT count(*) n FROM calendars WHERE personaId='withdraw'"),0);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='withdraw'").place,'study');

  const roots=f.db.prepare(`SELECT t.personaId,t.rootEventId,count(DISTINCT t.turnId) turns
    FROM town_messages m JOIN town_inputs i USING(seq) JOIN turns t USING(turnId)
    WHERE m.sender IS NULL AND m.text=? GROUP BY t.personaId,t.rootEventId ORDER BY t.personaId`).all(suggestion);
  assert.equal(roots.length,5);
  assert.equal(new Set(roots.map(row=>row.rootEventId)).size,5);
  assert.ok(roots.every(row=>row.turns===1));
});
