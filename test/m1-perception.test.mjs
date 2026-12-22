import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {material} from '../src/material.mjs';
import {cognition} from '../src/cognition.mjs';
import {delivery} from '../src/delivery.mjs';
import {createWorld} from '../src/world.mjs';
import {createSocial} from '../src/social.mjs';
import {setup,tool,data,result,sdk} from './ab-fixture.mjs';

// UX03 · S-DET. Synthetic SDK calls through openTown, with a separate session
// for each observer. No inference provider, real messages or persisted town.
test('UX03 · native observe and inspect distinguish preparation, sleep and a confirmed awakening across restart',async t=>{
  const f=setup(t);
  for (const id of ['observer','sleeper','isolated']) await f.add(id);
  f.db.exec("UPDATE social_actor_state SET isolatedZone='booth' WHERE personaId='isolated'");
  async function native(id,choose) {
    const {session}=f.one('SELECT session FROM town_people WHERE id=?',id);
    await f.say(session,'合成输入');
    let output;
    f.reply.push(i=>choose(data(i)),i=>{ output=result(i);return sdk.assistantText('收到'); });
    assert.equal(await f.pulse(),'completed');
    assert.ok(output);
    return output;
  }
  const observe=()=>tool('observe');
  const start=await native('sleeper',()=>tool('sleep',{duration:60}));
  assert.equal(start.activity.stage,'preparing');
  const first=await native('observer',observe);
  assert.deepEqual(first.actors.map(a=>[a.posture,a.wakefulness]),[['present','preparing']]);
  assert.equal((await native('isolated',observe)).actors,undefined);
  f.wait(31);
  await f.pulse(false);
  const second=await native('observer',({scene})=>{
    assert.equal(scene.actors[0].wakefulness,'asleep');
    return tool('inspect',{targetRef:scene.actors[0].actorRef});
  });
  assert.deepEqual([second.kind,second.place,second.posture,second.wakefulness],['actor',first.place.name,'sleeping','asleep']);
  await f.restart();
  f.wait(61);
  await f.pulse(false);
  const third=await native('observer',observe);
  assert.deepEqual(third.actors.map(a=>[a.posture,a.wakefulness]),[['present','awake']]);
  for (const v of [first,second,third]) {
    assert.equal(v.source,'world');assert.equal(v.scope,'local');assert.ok(v.version);
  }
  assert.ok(first.observedAt<second.observedAt && second.observedAt<third.observedAt);
  assert.equal((await native('isolated',observe)).actors,undefined);
  const query=()=>tool('recall',{query:'sleeper'});
  assert.equal((await native('isolated',query)).status,'unknown');
  const {memories}=await native('observer',query);
  assert.deepEqual(memories.map(m=>[m.source,m.category,m.observedAt,m.description.actors?.[0].wakefulness??m.description.wakefulness]),[
    ['perception.local','direct',third.observedAt,'awake'],['perception.local','direct',second.observedAt,'asleep'],
    ['perception.local','direct',first.observedAt,'preparing'],
  ]);
  assert.equal(memories[0].description.actors[0].assertion.state,'asObserved');
  for (const a of [memories[1].assertion,memories[2].description.actors[0].assertion]) {
    assert.equal(a.state,'outdated');assert.equal(a.revisedAt,third.observedAt);
  }
  assert.doesNotMatch(JSON.stringify(memories),/actorRef|actorScopes|personaId|scopeKey|activityId|fatigue|progress|leaseId/);
});

// The in-memory fixture also permits controlled light, occlusion and page sizes.
function fixture(t,extra=[],pageSize=64) {
  const worldInstanceId='ux03',store=openStore({file:':memory:',worldInstanceId,projectId:'ux03',clock:()=>1000});
  t.after(store.close);
  const people=runtime(store);
  let at=100,n=0;
  const shared={...store,clock:()=>at,person:people.person};
  const memory=cognition(shared),events=delivery({...shared,ingest:memory.ingest});
  const services={...shared,publish:events.publish};
  const body=material(services),social=createSocial({...services,body});
  const world=createWorld({...services,body,social,memory,pageSize,authorize:c=>people.person(c.personaId)?.enabled===1});
  const actors=[{personaId:'a',name:'观察者'},{personaId:'b',name:'青禾'},...extra].map(p=>({...p,placeId:'room'}));
  for (const {personaId,name} of actors) people.register({personaId,profile:name,tools:['observe','inspect','sleep','say','listen','recall']});
  world.seed({places:[{id:'room',name:'灯下'}],actors,items:[]});
  const context=(personaId,sessionId)=>({personaId,worldInstanceId,turnId:`turn-${personaId}-${sessionId??'life'}`,
    rootEventId:`root-${personaId}`,leaseId:'lease',attemptId:'attempt',expiresAt:5000,runtimeGeneration:1,permissionVersion:1,
    ...(sessionId && {sessionId,bindingVersion:1})});
  function act(c,name,args={},hook) {
    const {receiptId,visible}=world.dispatch(c,{name,args,callId:`c${++n}`},hook);
    if (['observed','inspected'].includes(visible.status)) store.tx(()=>events.publish({...c,schemaVersion:1,receiptId,eventId:receiptId,
      type:'perception.local',occurredAt:visible.observedAt,visible}));
    events.drain();
    assert.equal(store.db.prepare("SELECT count(*) n FROM outbox WHERE state!='confirmed'").get().n,0);
    return visible;
  }
  const recall=(c,query='青禾')=>memory.recall(c,{query}).memories;
  return {...store,body,social,world,people,memory,act,recall,context,a:context('a'),b:context('b'),tick:value=>{at=value;}};
}

test('UX03 · presence is inconclusive, preparation still blocks hearing and speech never certifies a visual state',t=>{
  const {a,b,act,recall,tick,body,social,world,db}=fixture(t);
  const peer=world.snapshot(a).actors[0];
  assert.equal(peer.posture,'present');assert.ok(!Object.hasOwn(peer,'wakefulness'));
  assert.equal(act(b,'sleep',{duration:90}).status,'accepted');
  assert.equal(act(a,'say',{text:'准备期暗号'}).status,'committed');
  assert.equal(db.prepare("SELECT count(*) n FROM social_hearing WHERE listenerId='b'").get().n,0);
  assert.equal(act(b,'observe').reasonCode,'NOT_AVAILABLE');
  tick(130);
  assert.equal(world.snapshot(a).actors[0].wakefulness,undefined);
  assert.equal(body.advance(),1);
  const asleep=act(a,'observe');
  assert.equal(asleep.actors[0].wakefulness,'asleep');
  tick(150);body.noise('room','synthetic-noise');
  assert.deepEqual(act(b,'listen').sounds,[]);
  assert.equal(world.snapshot(a).actors[0].wakefulness,'awake');
  social.setActorState('b',{occluded:true});
  assert.equal(act(b,'say',{text:'我已经醒了'}).status,'committed');
  const [report,old]=recall(a);
  assert.deepEqual([report.category,report.source,report.description.speaker,report.occurredAt,report.assertion.state],
    ['reported','social.spoken','青禾',150,'reportedOnly']);
  assert.equal(report.description.wakefulness,undefined);
  assert.equal(old.description.actors[0].assertion.state,'asObserved');
});

test('UX03 · darkness, occlusion at commit and empty scenes never assert a departure or disclose a target',t=>{
  const {a,b,act,recall,tick,body,social,world}=fixture(t);
  act(b,'sleep',{duration:60});
  const view=act(a,'observe'),targetRef=view.actors[0].actorRef;
  const missing=act(a,'inspect',{targetRef:'unknown'});
  assert.deepEqual(missing,{status:'rejected',reasonCode:'NOT_AVAILABLE'});
  tick(101);
  assert.deepEqual(act(a,'inspect',{targetRef},()=>social.setActorState('b',{occluded:true})),missing);
  assert.equal(act(a,'observe').actors,undefined);
  social.setActorState('b',{occluded:false});
  body.light('room',false);
  assert.equal(world.snapshot(a).actors,undefined);
  assert.deepEqual(act(a,'inspect',{targetRef}),missing);
  const dark=act(a,'observe');
  assert.equal(dark.visibility,'limited');assert.equal(dark.actors,undefined);
  assert.equal(recall(a,'灯下')[0].assertion.state,'historical');
  assert.deepEqual(recall(a).map(m=>m.description.actors[0].assertion.state),['asObserved']);
});

test('UX03 · same-name peers, including a hidden namesake and partial pages, cannot revise each other',t=>{
  const {a,b,act,recall,tick,social,db}=fixture(t,[{personaId:'c',name:'青禾',asleep:true,occluded:true}],1);
  act(b,'sleep',{duration:60});
  const initial=act(a,'observe');
  assert.equal(initial.actors[0].ambiguous,undefined);
  tick(101);social.setActorState('c',{occluded:false});
  const page=act(a,'observe');
  assert.equal(page.partial,true);assert.equal(page.actors.length,1);
  assert.equal(page.actors[0].ambiguous,true);
  assert.equal(recall(a,'asleep').length,0);
  const page2=act(a,'observe',{areaRef:page.nextAreaRef});
  assert.equal(page2.actors[0].wakefulness,'asleep');
  assert.notEqual(page2.actors[0].actorRef,page.actors[0].actorRef);
  const inspected=act(a,'inspect',{targetRef:page2.actors[0].actorRef});
  assert.equal(inspected.ambiguous,true);
  assert.equal(db.prepare('SELECT ambiguous FROM world_observations ORDER BY rowid DESC LIMIT 1').get().ambiguous,1);
  tick(102);social.setActorState('b',{occluded:true});
  act(a,'observe');
  const rows=recall(a);
  assert.deepEqual(rows.map(m=>m.description.actors?.[0].assertion.state??m.assertion.state),
    ['asObserved','historical','historical','historical','asObserved']);
  assert.doesNotMatch(JSON.stringify(rows),/actorRef|actorScopes|personaId|scopeKey|areaRef|[a-f0-9]{64}/);
});

test('UX03 · actor recall keeps a clipped name hit, with no disclosure across sessions, bindings or generations',t=>{
  const f=fixture(t,Array.from({length:5},(_,i)=>({personaId:`c${i}`,name:`来客${i}`,asleep:true})));
  const owner=f.context('a','private'),room=f.context('a','public');
  const view=f.act(owner,'observe');
  assert.equal(view.actors.length,6);
  const [hit]=f.recall(owner,'来客4');
  assert.equal(hit.description.partial,true);assert.equal(hit.description.actors.length,4);
  assert.equal(hit.description.actors.at(-1).name,'来客4');
  for (const c of [room,f.a,f.b,{...owner,bindingVersion:2}]) assert.deepEqual(f.recall(c,'来客4'),[]);
  f.act(f.a,'observe');
  assert.deepEqual(f.act({...room,privateLifeRecall:true},'recall',{query:'来客4'}).memories,[]);
  f.people.rotate('a',1,{enabled:false,tools:[]});
  assert.deepEqual(f.memory.context(owner),[]);
});

test('UX03 · conflicting stages at one observation time stay disputed until a later observation',t=>{
  const {a,b,act,recall,body,tick,people,world}=fixture(t);
  act(b,'sleep',{duration:60});
  const {actorRef}=act(a,'observe').actors[0];
  const inspect=()=>act(a,'inspect',{targetRef:actorRef});
  const before=inspect();
  body.noise('room','interrupted');
  const after=inspect();
  assert.notEqual(before.version,after.version);
  assert.deepEqual([before.wakefulness,after.wakefulness],['preparing','awake']);
  const states=()=>recall(a).map(m=>m.description.actors?.[0].assertion.state??m.assertion.state);
  assert.deepEqual(states(),['disputed','disputed','disputed']);
  tick(101);act(a,'observe');
  assert.deepEqual(states(),['asObserved','outdated','outdated','outdated']);
  people.rotate('b',1,{enabled:true,tools:['observe']});
  assert.equal(world.snapshot(a).actors[0].wakefulness,undefined);
});

test('UX03 · a mismatched actor page cannot be credited to a real observation receipt',t=>{
  const f=fixture(t,[{personaId:'c',name:'其他人',asleep:true}],1);
  const {visible,receiptId}=f.world.dispatch(f.a,{name:'observe',callId:'first',args:{}});
  const next=f.world.dispatch(f.a,{name:'observe',callId:'next',args:{areaRef:visible.nextAreaRef}}).visible;
  assert.throws(()=>f.tx(()=>f.memory.ingest({...f.a,source:'perception.local',occurredAt:visible.observedAt,
    eventId:receiptId,commitRef:'wrong-page',description:{...visible,actors:next.actors}})),/NEEDS_ATTENTION/);
  assert.deepEqual(f.memory.context(f.a),[]);
});

test('0.6.5 · bodyRule=2 observe() and inspect(actorRef) distinguish read, rest, preparing, sleeping (asleep) and awake', t => {
  const worldInstanceId = 'ux03-r2';
  const store = openStore({ file: ':memory:', worldInstanceId, projectId: 'ux03-r2', clock: () => 1000 });
  t.after(store.close);
  const people = runtime(store);
  let at = 100, n = 0;
  const shared = { ...store, clock: () => at, person: people.person };
  const memory = cognition(shared), events = delivery({ ...shared, ingest: memory.ingest });
  const services = { ...shared, publish: events.publish };
  const body = material({ ...services, bodyRule: 2 }), social = createSocial({ ...services, body });
  const world = createWorld({ ...services, body, social, memory, authorize: c => people.person(c.personaId)?.enabled === 1 });
  const actors = [
    { personaId: 'a', name: '观察者', placeId: 'room' },
    { personaId: 'b', name: '青禾', placeId: 'room' },
  ];
  for (const { personaId, name } of actors) {
    people.register({ personaId, profile: name, tools: ['observe', 'inspect', 'sleep', 'rest', 'read', 'controlActivity'] });
  }
  world.seed({
    places: [{ id: 'room', name: '灯下' }],
    actors,
    items: [{ id: 'book-r2', name: '《海边笔记》', kind: 'book', pages: ['第一页', '第二页'], placeId: 'room' }],
    bodyRule: 2,
  });
  assert.equal(store.db.prepare("SELECT rule FROM mat_bodies WHERE personaId='b'").get().rule, 2);
  const ctx = (personaId, seq = 1) => ({
    personaId, worldInstanceId, turnId: `turn-${personaId}-${seq}`, rootEventId: `root-${personaId}`,
    leaseId: 'lease', attemptId: 'attempt', expiresAt: 5000, runtimeGeneration: 1, permissionVersion: 1,
  });
  const a = ctx('a', 1), b = ctx('b', 1), b2 = ctx('b', 2), b3 = ctx('b', 3);
  const act = (c, name, args = {}) => {
    const { visible } = world.dispatch(c, { name, args, callId: `c${++n}` });
    events.drain();
    return visible;
  };
  const observeB = () => act(a, 'observe').actors[0];
  const inspectB = () => act(a, 'inspect', { targetRef: observeB().actorRef });

  assert.deepEqual([observeB().posture, observeB().wakefulness], ['present', undefined]);

  // 1) read
  const bookRef = world.snapshot(b).items.find(i => i.name === '《海边笔记》').itemRef;
  const readStart = act(b, 'read', { itemRef: bookRef });
  assert.equal(readStart.status, 'accepted');
  assert.equal(store.db.prepare("SELECT rule FROM mat_activities WHERE personaId='b' ORDER BY rowid DESC LIMIT 1").get().rule, 2);
  assert.deepEqual([observeB().posture, observeB().wakefulness], ['read', undefined]);
  assert.deepEqual([inspectB().posture, inspectB().wakefulness], ['read', undefined]);
  assert.equal(act(b, 'controlActivity', { activityRef: readStart.activityRef, operation: 'cancel' }).status, 'committed');

  // 2) rest
  const restStart = act(b2, 'rest', { duration: 40 });
  assert.equal(restStart.status, 'accepted');
  assert.deepEqual([observeB().posture, observeB().wakefulness], ['rest', undefined]);
  assert.deepEqual([inspectB().posture, inspectB().wakefulness], ['rest', undefined]);
  assert.equal(act(b2, 'controlActivity', { activityRef: restStart.activityRef, operation: 'cancel' }).status, 'committed');

  // 3) sleep: preparing -> sleeping (asleep) -> awake
  const sleepStart = act(b3, 'sleep', { duration: 60 });
  assert.equal(sleepStart.activity.stage, 'preparing');
  assert.deepEqual([observeB().posture, observeB().wakefulness], ['present', 'preparing']);
  assert.deepEqual([inspectB().posture, inspectB().wakefulness], ['present', 'preparing']);

  at = 130;
  assert.equal(body.advance(), 1);
  events.drain();
  assert.deepEqual([observeB().posture, observeB().wakefulness], ['sleeping', 'asleep']);
  assert.deepEqual([inspectB().posture, inspectB().wakefulness], ['sleeping', 'asleep']);

  at = 190;
  assert.equal(body.advance(), 1);
  events.drain();
  assert.deepEqual([observeB().posture, observeB().wakefulness], ['present', 'awake']);
  assert.deepEqual([inspectB().posture, inspectB().wakefulness], ['present', 'awake']);
});
