import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {createWorld} from '../src/world.mjs';
import {runtime} from '../src/runtime.mjs';
import {delivery} from '../src/delivery.mjs';
import {planning} from '../src/planning.mjs';
import {cognition} from '../src/cognition.mjs';
import {argumentsOf,validLife} from '../src/life-tools.mjs';
import {join} from 'node:path';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
const window=(startAt,endAt)=>({startAt,endAt,timeZone:'UTC'});
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'ema-life-'));
  let host=10,worldTime=0,n=0;
  const f={};
  function open() {
    f.close?.();
    const store=openStore({file:join(root,'w.sqlite'),projectId:'p',worldInstanceId:'w',clock:()=>host});
    const rt=runtime({...store,validReminder:(...args)=>plans.validReminder(...args)});
    const shared={...store,clock:()=>worldTime,person:rt.person,scopeOf:rt.scopeOf};
    const memory=cognition(shared);
    const events=delivery({...shared,ingest:memory.ingest});
    const publish=e=>{events.publish(e);f.hook?.(e);};
    const plans=planning({...shared,publish});
    const world=createWorld({...shared,publish,authorize:rt.authorize,plans,memory});
    Object.assign(f,store,{rt,memory,events,plans,world});
  }
  open();
  t.after(()=>{f.close();rmSync(root,{recursive:true});});
  f.open=open; f.tick=x=>{worldTime=x;}; f.host=x=>{host=x;};
  f.rt.register({personaId:'a',profile:'A',tools:['move','viewPlan','changePlan','rememberIntent']});
  f.world.seed({places:[{id:'r',name:'Room',neighbors:['g']},{id:'g',name:'Garden'}],
    actors:[{personaId:'a',placeId:'r'}],items:[]});
  f.rt.consume(f.rt.signal({personaId:'a',sourceId:'1',contentRef:'suggestion',deadline:100000}));
  f.c={...f.rt.claim('a'),attemptId:'synthetic'};
  f.act=(name,args,hook)=>f.world.dispatch(f.c,{name,args,callId:`c${++n}`},hook).visible;
  f.view=()=>f.act('viewPlan',{timeWindow:window(0,10000)});
  f.goal=f.world.snapshot(f.c).destinations[0].destinationRef;
  f.add=(start,end,goalRef=f.goal)=>f.act('changePlan',{operation:'add',planRef:f.view().planRef,goalRef,timeWindow:window(start,end)});
  f.query=sql=>f.db.prepare(sql).get();
  return f;
}

test('V-B06/07 V-W04: one concurrent reschedule wins; no action from superseded or cancelled plan',t=>{
  const f=fixture(t);
  assert.equal(f.add(2000,2600).status,'scheduled');
  assert.equal(f.add(2200,2500).reasonCode,'CONFLICT');
  assert.equal(f.query('SELECT revision FROM appointments').revision,1);
  const view=f.view();
  const move={operation:'reschedule',itemRef:view.items[0].itemRef,planRef:view.planRef};
  const loser=f.act('changePlan',{...move,timeWindow:window(3000,3600)},()=>{
    const winner=f.act('changePlan',{...move,timeWindow:window(4000,4600)});
    assert.equal(winner.status,'scheduled');
  });
  assert.equal(loser.reasonCode,'STALE_VERSION');
  const row=f.query('SELECT * FROM appointments');
  assert.equal(row.startAt,4000);assert.equal(row.revision,2);
  f.tick(2000);
  assert.equal(f.plans.acquire({...row,revision:1}),null);
  f.tick(4000);
  const grant=f.plans.acquire(row);
  const current=f.view();
  assert.equal(f.act('changePlan',{operation:'cancel',planRef:current.planRef,itemRef:current.items[0].itemRef}).status,'cancelled');
  assert.equal(f.world.executePlan(grant),'stale');
  assert.equal(f.query('SELECT place FROM world_actors').place,'r');
  assert.equal(f.events.drain(),6);
  assert.equal(f.query("SELECT count(*) n FROM inbox WHERE consumerId='personal'").n,3);
  assert.equal(f.events.batch().length,0);
});
test('V-W05/11: independent lease survives turn end, expired grant fenced, restart no duplicate move',t=>{
  const f=fixture(t);
  f.add(7000,7600);
  f.rt.finish(f.c,'completed');
  f.tick(6999); assert.equal(f.plans.due().length,0);
  f.tick(7000);
  const [entry]=f.plans.due();
  const g=f.plans.acquire(entry);
  assert.equal(f.plans.acquire(entry),null);
  f.host(3010);
  assert.equal(f.world.executePlan(g),'stale');
  const newGrant=f.plans.acquire(entry);
  assert.equal(f.world.executePlan(newGrant),'completed');
  for(let i=0;i<3;i++) {
    f.open();assert.equal(f.world.executePlan(newGrant),'stale');assert.equal(f.plans.due().length,0);
  }
  assert.equal(f.query('SELECT count(*) n FROM world_effects').n,1);
  assert.equal(f.query('SELECT place FROM world_actors').place,'g');
  assert.ok(f.query('SELECT activityId,evidenceId FROM plan_outcomes').evidenceId);
  assert.equal(f.events.drain(),5);
  assert.equal(f.query("SELECT count(*) n FROM inbox WHERE consumerId='personal'").n,3);
  assert.equal(f.events.drain(),0);
});
for (const mode of ['withdraw','reminder','expired','revoked']) test(`V-B06 V-W09/10: ${mode} cannot create an action`,t=>{
  const f=fixture(t);
  const wish=f.act('rememberIntent',{operation:'create',text:'consider a walk'});
  assert.equal(f.view().items.length,0);
  const goal=mode==='revoked'||mode==='expired'?f.goal:wish.intentRef;
  assert.equal(f.add(40,60,goal).status,'scheduled');
  if(mode==='withdraw') f.act('rememberIntent',{operation:'withdraw',intentRef:wish.intentRef});
  if(mode==='revoked') f.rt.rotate('a',1,{enabled:false,tools:[]});
  f.tick(mode==='expired'?60:41);
  const g=f.plans.acquire(f.plans.due()[0]);
  assert.equal(f.world.executePlan(g),mode==='expired'?'expired':mode==='reminder'?'due':'blocked');
  f.events.drain();
  assert.equal(f.plans.remind(f.rt),Number(mode==='reminder'));
  f.open();f.tick(604800);
  assert.equal(f.plans.remind(f.rt),0);
  assert.equal(f.plans.due().length,0);
  assert.equal(f.query('SELECT count(*) n FROM world_effects').n,0);
  assert.equal(f.query('SELECT count(*) n FROM turns').n,1+Number(mode==='reminder'));
});
test('I05: nested duplicate keys, unsupported operations and caller-supplied IDs fail closed',()=>{
  assert.equal(argumentsOf('{"timeWindow":{"endAt":10,"endAt":20}}'),null);
  assert.equal(argumentsOf('{"itemRef":"a","item\\u0052ef":"b"}'),null);
  assert.equal(validLife('changePlan',{operation:'add',planRef:'a',timeWindow:window(4,2),goalRef:'b'}),false);
  assert.equal(validLife('rememberIntent',{operation:'create',text:'go',personaId:'b'}),false);
  assert.equal(validLife('read',{itemId:'book'}),false);
});

test('V-W11: expiry during final publication rolls back both effects, consumes grant, binds new receipt',t=>{
  const f=fixture(t);
  f.add(10,20); f.tick(10);
  const [key]=f.plans.due(), grant=f.plans.acquire(key);
  f.hook=()=>f.host(3010);
  assert.throws(()=>f.world.executePlan(grant),/EXPIRED_LEASE/);
  assert.equal(f.query('SELECT place FROM world_actors').place,'r');
  assert.equal(f.query('SELECT count(*) n FROM plan_outcomes').n,0);
  assert.equal(f.world.executePlan(grant),'stale');
  assert.equal(f.world.executePlan(f.plans.acquire(key)),'completed');
  assert.equal(f.query(`SELECT count(*) n FROM plan_receipts JOIN facts USING(receiptId,eventId)
    JOIN plan_outcomes USING(itemId,revision,sourceReceipt) WHERE status='completed'`).n,1);
});
test('V-W05: missing plan command receipt denies execution',t=>{
  const f=fixture(t);
  f.add(10,20); f.tick(10);
  // Simulate loss of the command while retaining its stage reservation.
  assert.throws(()=>f.db.exec('DELETE FROM world_calls WHERE receipt_id IN (SELECT receiptId FROM appointments)'),/FOREIGN KEY/);
  f.db.exec('PRAGMA foreign_keys=OFF; DELETE FROM world_calls WHERE receipt_id IN (SELECT receiptId FROM appointments); PRAGMA foreign_keys=ON');
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])),'NEEDS_ATTENTION');
  assert.equal(f.query('SELECT place FROM world_actors').place,'r');
  assert.equal(f.plans.due().length,0);
});
test('I08: a cancellation cannot be consumed before its matching plan',t=>{
  const f=fixture(t);
  const r=f.add(10,20);
  f.act('changePlan',{operation:'cancel',planRef:r.planRef,itemRef:r.itemRef});
  const [first,last]=f.events.batch().filter(d=>d.consumerId==='personal');
  assert.equal(f.events.consume(last),null);
  assert.equal(f.events.confirm(f.events.consume(first)),true);
  assert.equal(f.events.confirm(f.events.consume(last)),true);
  assert.equal(f.memory.context(f.c)[0].description.status,'cancelled');
});
for(const mode of ['before','race','queued','claim','during']) test(`V-W11: reminder invalidation ${mode}`,t=>{
  const f=fixture(t);
  const wish=f.act('rememberIntent',{operation:'create',text:'a thought'});
  f.add(10,20,wish.intentRef); f.tick(10);
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])),'due');
  f.events.drain();
  const withdraw=()=>f.act('rememberIntent',{operation:'withdraw',intentRef:wish.intentRef});
  if(mode==='before') withdraw();
  f.plans.remind({...f.rt,signal:args=>{
    if(mode==='race') f.rt.rotate('a',1,{enabled:true,tools:['viewPlan']});
    return f.rt.signal(args);
  }});
  if (mode==='queued') withdraw();
  f.rt.finish(f.c,'completed');
  if (mode==='claim') f.tick(20);
  const c=f.rt.claim('a');
  if (mode==='during') {
    assert.ok(f.rt.authorize(c)); f.tick(20);
    assert.equal(f.rt.authorize(c),false);
    assert.equal(f.rt.finish(c,'completed'),false);
    assert.equal(f.rt.turn(c.turnId).state,'STALE_VERSION');
    f.rt.consume(f.rt.signal({personaId:'a',sourceId:'new',contentRef:'new',deadline:20000}));
    assert.equal(f.rt.claim('a').contentRef,'new');
  } else assert.equal(c,null);
  if (['before','race'].includes(mode)) assert.equal(f.query('SELECT count(*) n FROM turns').n,1);
});

test('V-W09: 17 earlier activities cannot permanently block an appointment in the second batch',async t=>{
  const {openCore}=await import('../src/core.mjs');
  const {material}=await import('../src/material.mjs');
  const root=mkdtempSync(join(tmpdir(),'ema-batch-'));
  const options={file:join(root,'w.sqlite'),projectId:'p',worldInstanceId:'w',clock:()=>10};
  const s=openStore(options);
  t.after(()=>{s.close();rmSync(root,{recursive:true});});
  const rt=runtime(s), shared={...s,person:rt.person,scopeOf:rt.scopeOf,clock:()=>0};
  const {publish}=delivery(shared), plans=planning({...shared,publish}), body=material({...shared,publish});
  const world=createWorld({...shared,body,plans,publish,authorize:rt.authorize});
  const actors=Array.from({length:17},(_,n)=>({personaId:`p${n}`,placeId:'r'}));
  for (const a of actors) rt.register({...a,profile:'A',tools:['rest','move','viewPlan','changePlan']});
  world.seed({actors,places:[{id:'r',name:'Room',neighbors:['g']},{id:'g',name:'Garden'}],items:[]});
  for(const {personaId} of actors) {
    rt.consume(rt.signal({personaId,sourceId:'1',contentRef:'test',deadline:5000}));
    const c={...rt.claim(personaId),attemptId:'fixture'},last=personaId==='p16';
    if(last) assert.equal(world.dispatch(c,{callId:'a',name:'changePlan',args:{operation:'add',planRef:plans.view(c).planRef,
      goalRef:world.snapshot(c).destinations[0].destinationRef,timeWindow:window(10,20)}}).visible.status,'scheduled');
    assert.equal(world.dispatch(c,{callId:'r',name:'rest',args:{duration:last?6:5}}).visible.status,'accepted');
  }
  const core=openCore(options);
  try {
    assert.equal(core.advance(10).pending,true);
    assert.deepEqual(core.advance(10).appointments,['completed']);
    assert.deepEqual(core.advance(10).appointments,[]);
  } finally {core.close();}
});

test('I08 precedes an intent-target reminder and failed delivery never opens a wake',t=>{
  const f=fixture(t);
  const wish=f.act('rememberIntent',{operation:'create',text:'read later'});
  f.add(10,20,wish.intentRef);f.tick(10);
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])),'due');
  f.rt.finish(f.c,'completed');
  assert.equal(f.plans.remind(f.rt),0);
  assert.equal(f.query('SELECT count(*) n FROM reminder_attempts').n,0);
  assert.equal(f.query("SELECT outcome FROM reconsider").outcome,'pending');
  f.events.drain();
  assert.equal(f.plans.remind(f.rt),1);
  assert.equal(f.query('SELECT attempts FROM reminder_attempts').attempts,1);
  assert.ok(f.rt.claim('a'));

  const g=fixture(t);
  const goal=g.act('rememberIntent',{operation:'create',text:'do not wake'});
  g.add(10,20,goal.intentRef);g.tick(10);
  assert.equal(g.world.executePlan(g.plans.acquire(g.plans.due()[0])),'due');
  g.db.exec("UPDATE outbox SET state='NEEDS_ATTENTION' WHERE eventId=(SELECT eventId FROM plan_receipts WHERE status='due')");
  assert.equal(g.plans.remind(g.rt),0);
  assert.equal(g.query('SELECT outcome FROM reconsider').outcome,'NEEDS_ATTENTION');
  assert.equal(g.query('SELECT count(*) n FROM reminder_attempts').n,0);
});

test('I02: lost confirmation stops after three persistent attempts and grants no writer',t=>{
  const f=fixture(t);
  const wish=f.act('rememberIntent',{operation:'create',text:'plan'});
  f.add(10,20,wish.intentRef);f.tick(10);
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])),'due');
  f.events.drain();
  f.rt.finish(f.c,'completed');
  f.db.exec(`CREATE TRIGGER lost BEFORE UPDATE ON stimuli WHEN NEW.confirmed=1 BEGIN SELECT RAISE(IGNORE); END`);
  for (let i=0;i<100;i++) {
    if(i<3) f.open();
    assert.equal(f.plans.remind(f.rt),+(i<3));
    assert.equal(f.rt.claim('a'),null);
  }
  assert.equal(f.query('SELECT attempts FROM reminder_attempts').attempts,3);
  assert.equal(f.query('SELECT outcome FROM reconsider').outcome,'NEEDS_ATTENTION');
  assert.equal(f.query('SELECT count(*) n FROM turns').n,2);
});
test('private reschedule and delayed move retain their exact session through I08',t=>{
  const f=fixture(t), personal=f.c;
  f.rt.finish(personal,'completed');
  const route={channelPluginId:'chat',accountRef:'account',externalConversationRef:'thread-a',ownerId:'owner',
    audienceRef:'peer',scope:'private',senderRef:'peer',bindingVersion:3};
  const ack=f.rt.consume(f.rt.signal({personaId:'a',sourceId:'private-1',route,contentRef:'private',deadline:30000}));
  assert.equal(f.rt.confirm(ack),true);
  f.c={...f.rt.claim('a'),attemptId:'test'};
  const published=[];f.hook=e=>published.push(e);
  f.goal=f.world.snapshot(f.c).destinations[0].destinationRef;
  const added=f.add(10,20);
  const changed=f.act('changePlan',{operation:'reschedule',planRef:added.planRef,itemRef:added.itemRef,timeWindow:window(30,40)});
  assert.equal(changed.status,'scheduled');
  assert.ok(f.events.batch().every(e=>f.query(`SELECT sessionId FROM fact_scope WHERE eventId='${e.eventId}'`).sessionId===f.c.sessionId));
  f.events.drain();
  assert.ok(f.memory.context(f.c).some(m=>m.description.operation==='reschedule'));
  assert.deepEqual(f.memory.context(personal),[]);
  assert.deepEqual(f.memory.context({...f.c,sessionId:'other-session'}),[]);

  f.tick(30);
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])),'completed');
  f.events.drain();
  assert.equal(f.query('SELECT place FROM world_actors').place,'g');
  const privateHistory=f.memory.context(f.c);
  assert.ok(published.every(e=>e.sessionId===f.c.sessionId && e.bindingVersion===f.c.bindingVersion));
  assert.ok(privateHistory.some(m=>m.source==='presence.moved'));
  assert.ok(privateHistory.some(m=>m.description.status==='completed'));
  assert.deepEqual(f.memory.context(personal),[]);
});

for(const table of ['wake_scope','fact_scope','sessionId','bindingVersion','both','intent_scope']) test(`I08: missing ${table} never promotes private history`,t=>{
  const f=fixture(t);
  f.rt.finish(f.c,'completed');
  const route={channelPluginId:'chat',accountRef:'account',externalConversationRef:'a',ownerId:'a',audienceRef:'a',scope:'private',senderRef:'a',bindingVersion:1};
  f.rt.consume(f.rt.signal({personaId:'a',sourceId:'2',route,contentRef:'private',deadline:30000}));
  f.c={...f.rt.claim('a'),attemptId:'test'};
  const wish=f.act('rememberIntent',{operation:'create',text:'secret'});
  f.add(10,20,wish.intentRef);f.tick(10);
  f.rt.finish(f.c,'completed');
  if (table==='both') f.db.exec('UPDATE wake_scope SET sessionId=NULL,bindingVersion=NULL');
  else if (table==='sessionId' || table==='bindingVersion') f.db.exec(`UPDATE wake_scope SET ${table}=NULL`);
  else if (table==='intent_scope') f.db.exec("UPDATE intent_scope SET sessionId=''");
  else f.db.exec(`DELETE FROM ${table}`);
  f.rt.consume(f.rt.signal({personaId:'a',sourceId:'personal',contentRef:'local',deadline:30000}));
  f.c={...f.rt.claim('a'),attemptId:'test'};
  assert.deepEqual(f.plans.view(f.c).items,[]);
  assert.deepEqual(f.view().items,[]);
  assert.deepEqual(f.view().intentions,[]);
  if (table==='intent_scope') return;
  const out=f.world.executePlan(f.plans.acquire(f.plans.due()[0]));
  assert.equal(out,table==='fact_scope'?'due':'NEEDS_ATTENTION');
  f.plans.remind(f.rt);f.events.drain();
  assert.equal(f.query("SELECT count(*) n FROM cognition_history WHERE session=''").n,0);
  assert.deepEqual(f.events.memories('a'),[]);
  assert.ok(f.query("SELECT 1 FROM outbox WHERE state='NEEDS_ATTENTION'"));
});

for(const operation of ['cancel','reschedule']) test(`I06: ${operation} rechecks the original scope proof at commit`,t=>{
  const f=fixture(t);
  f.add(10,20);
  const old=f.c.triggerRef;
  f.rt.finish(f.c,'completed');
  f.rt.consume(f.rt.signal({personaId:'a',sourceId:'next',contentRef:'local',deadline:30000}));
  f.c={...f.rt.claim('a'),attemptId:'test'};
  const view=f.view();
  const response=f.act('changePlan',{operation,planRef:view.planRef,itemRef:view.items[0].itemRef,
    ...(operation==='reschedule' && {timeWindow:window(30,40)})},()=>{
    f.db.prepare('DELETE FROM scope_proof WHERE wakeId=?').run(old);
  });
  assert.equal(response.status,'rejected');
  assert.equal(f.query('SELECT revision FROM appointments').revision,1);
  assert.deepEqual(f.view().items,[]);
});

test('G04 I08 schedule consumer rebuilds from authority without personal text or action replay',async t=>{
  const {scheduleIndex}=await import('../src/plan-schedule.mjs');
  const f=fixture(t);const added=f.add(10,20);
  const [notice]=f.events.batch().filter(d=>d.consumerId==='schedule');
  const payload=f.query("SELECT payload FROM outbox WHERE consumerId='schedule'");
  assert.deepEqual(Object.keys(JSON.parse(payload.payload)).sort(),['itemId','revision']);
  f.act('changePlan',{operation:'reschedule',planRef:added.planRef,itemRef:added.itemRef,timeWindow:window(30,40)});
  const ack=f.events.consume(notice);assert.equal(f.events.confirm(ack),true);
  const projection=()=>f.query('SELECT * FROM schedule_index');
  assert.equal(projection().startAt,30);assert.equal(projection().revision,2);
  assert.equal(f.query('SELECT count(*) n FROM experiences').n,0);
  f.events.drain();const before=projection();f.db.exec('DELETE FROM schedule_index');f.open();
  const schedule=scheduleIndex(f.db);
  f.tick(10);assert.equal(f.plans.due().length,0);
  f.tick(30);assert.equal(f.plans.due().length,1);
  assert.equal(f.tx(schedule.repair),1);assert.equal(f.tx(schedule.repair),0);
  assert.deepEqual(projection(),before);
  assert.equal(f.query('SELECT count(*) n FROM world_effects').n,0);
  assert.equal(f.query('SELECT count(*) n FROM experiences').n,2);
});

for (const decision of ['none','cancel','proceed']) test(`R17-22 D · V-W10 习惯不是散步授权：${decision}`,t=>{
  const f=fixture(t),topic='饭后散步';
  const evidence=[['河边',true,[]],['公园',true,[]],['催促',false,['pressure']],['不适',true,['fatigue']]];
  f.tx(()=>evidence.forEach(([context,voluntary,constraints],i)=>{
    const cancelled=i===3;
    f.memory.ingest({personaId:'a',permissionVersion:1,eventId:`walk-${i}`,commitRef:`end-${i}`,source:'activity.ended',occurredAt:i,
      description:{status:cancelled?'cancelled':'completed',action:'move',...(cancelled && {reasonCode:'REQUESTED'}),
        choice:{topic,context,voluntary,constraints,alternatives:2}}});
  }));
  f.tick(5);
  const [habit]=f.memory.habits(f.c);
  assert.equal(habit.automatic,false);
  assert.deepEqual(habit.evidence.support.map(e=>e.context).sort(),['公园','河边']);
  assert.deepEqual(habit.evidence.boundary.map(e=>e.context).sort(),['不适','催促']);
  assert.deepEqual(f.plans.due(),[]);
  if (decision!=='none') assert.equal(f.add(40,100).status,'scheduled');
  if (decision==='cancel') {
    const {items,planRef}=f.view();
    assert.equal(f.act('changePlan',{operation:'cancel',planRef,itemRef:items[0].itemRef}).status,'cancelled');
  }
  f.tick(40);
  const due=f.plans.due();
  assert.equal(due.length,Number(decision==='proceed'));
  for (const item of due) assert.equal(f.world.executePlan(f.plans.acquire(item)),'completed');
  assert.equal(f.query('SELECT count(*) n FROM world_effects').n,Number(decision==='proceed'));
  assert.equal(f.query('SELECT place FROM world_actors').place,decision==='proceed'?'g':'r');
  assert.equal(f.query('SELECT count(*) n FROM cognition_history').n,4);
});
