import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {delivery} from '../src/delivery.mjs';
import {planning} from '../src/planning.mjs';
import {createWorld} from '../src/world.mjs';
import {lifeCatalogVersion} from '../src/tool-catalog.mjs';
import {setup,tool,data,result,settings} from './ab-fixture.mjs';

const window=(startAt,endAt)=>({startAt,endAt,timeZone:'UTC'});
const privateRoute=n=>({channelPluginId:'fixture',accountRef:'account',externalConversationRef:`thread-${n}`,
  ownerId:'owner',audienceRef:'peer',scope:'private',senderRef:'peer',bindingVersion:n});

function fixture(t,{route=privateRoute(1)}={}) {
  const dir=mkdtempSync(join(tmpdir(),'ema-d-routes-')),file=join(dir,'world.sqlite');
  const f={host:10,tick:0,n:0};
  let plans;
  function open() {
    f.close?.();
    const store=openStore({file,projectId:'g12',worldInstanceId:'town',clock:()=>f.host});
    const people=runtime({...store,validReminder:(...args)=>plans.validReminder(...args)});
    const shared={...store,clock:()=>f.tick,person:people.person,scopeOf:people.scopeOf};
    const events=delivery(shared),publish=events.publish;
    plans=planning({...shared,publish});
    const world=createWorld({...shared,publish,plans,authorize:people.authorize});
    Object.assign(f,store,{people,events,plans,world});
  }
  open();
  f.people.register({personaId:'actor',profile:'Actor',tools:['observe','move','rememberIntent','viewPlan','changePlan'],
    catalogVersion:lifeCatalogVersion});
  f.world.seed({places:[
    {id:'a',name:'A',neighbors:['b']},{id:'b',name:'B',neighbors:['a','c']},{id:'c',name:'C',neighbors:['b']},
  ],actors:[{personaId:'actor',placeId:'a'}],items:[]});
  const wake=f.people.signal({personaId:'actor',sourceId:'input-1',contentRef:'fixture',deadline:100000,route});
  f.people.consume(wake);
  f.c={...f.people.claim('actor'),attemptId:'synthetic',lifeV2:true};
  f.call=(name,args={})=>f.world.dispatch(f.c,{callId:`call-${++f.n}`,name,args});
  f.move=name=>{
    const destination=f.world.snapshot(f.c).destinations.find(d=>d.name===name);
    assert.ok(destination,`visible exit ${name}`);
    return f.call('move',{destinationRef:destination.destinationRef});
  };
  f.prepareRoute=()=>{
    assert.equal(f.move('B').outcome,'committed');
    assert.equal(f.call('observe',{}).visible.status,'observed');
    assert.equal(f.move('A').outcome,'committed');
    const plan=f.world.context(f.c).plan;
    const routeGoal=plan.routes.find(r=>r.via==='B' && r.to==='C');
    assert.ok(routeGoal,'two-leg route from own observation');
    return {plan,routeGoal};
  };
  f.addRoute=(startAt=10,endAt=100)=>{
    const {plan,routeGoal}=f.prepareRoute();
    const out=f.call('changePlan',{operation:'add',planRef:plan.planRef,goalRef:routeGoal.goalRef,
      timeWindow:window(startAt,endAt)});
    assert.equal(out.visible.status,'scheduled');
    return out;
  };
  f.reopen=open;
  t.after(()=>{f.close();rmSync(dir,{recursive:true,force:true});});
  return f;
}

test('G12 formal route: two actor-known legs advance one per pulse and resume after restart',t=>{
  const f=fixture(t);
  f.addRoute();
  const stored=JSON.parse(f.db.prepare('SELECT goal FROM appointments').get().goal);
  assert.equal(stored.kind,'route');
  assert.deepEqual(stored.legs.map(({from,to})=>({from,to})),[{from:'a',to:'b'},{from:'b',to:'c'}]);

  f.tick=10;
  let grant=f.plans.acquire(f.plans.due()[0]);
  assert.equal(f.world.executePlan(grant),'progressed');
  assert.equal(f.db.prepare("SELECT place FROM world_actors WHERE id='actor'").get().place,'b');
  assert.equal(f.db.prepare('SELECT count(*) n FROM plan_route_legs').get().n,1);
  assert.equal(f.db.prepare('SELECT state FROM appointments').get().state,'scheduled');
  assert.deepEqual(f.world.context(f.c).plan.items[0].progress,{completedLegs:1,totalLegs:2});

  f.reopen();
  grant=f.plans.acquire(f.plans.due()[0]);
  assert.equal(f.world.executePlan(grant),'completed');
  assert.equal(f.db.prepare("SELECT place FROM world_actors WHERE id='actor'").get().place,'c');
  assert.deepEqual(f.db.prepare('SELECT step,fromPlace,toPlace FROM plan_route_legs ORDER BY step').all().map(r=>({...r})),[
    {step:1,fromPlace:'a',toPlace:'b'},{step:2,fromPlace:'b',toPlace:'c'},
  ]);
  assert.equal(f.db.prepare('SELECT count(*) n FROM plan_outcomes').get().n,1);
  assert.equal(f.plans.due().length,0);
});

test('G12 route reschedule keeps item identity, revision and completed first leg',t=>{
  const f=fixture(t);
  f.addRoute();f.tick=10;
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])),'progressed');
  const before=f.db.prepare('SELECT itemId,revision FROM appointments').get();
  assert.equal(f.people.finish(f.c,'completed'),true);
  const wake=f.people.signal({personaId:'actor',sourceId:'reschedule-input',contentRef:'fixture-2',deadline:100000,
    route:privateRoute(1)});
  f.people.consume(wake);
  f.c={...f.people.claim('actor'),attemptId:'reschedule',lifeV2:true};
  const plan=f.world.context(f.c).plan;
  const changed=f.call('changePlan',{operation:'reschedule',planRef:plan.planRef,itemRef:plan.items[0].itemRef,
    timeWindow:window(20,100)});
  assert.equal(changed.outcome,'committed',JSON.stringify(changed.visible));
  const after=f.db.prepare('SELECT itemId,revision FROM appointments').get();
  assert.equal(after.itemId,before.itemId);
  assert.equal(after.revision,before.revision+1);
  assert.deepEqual(f.world.context(f.c).plan.items[0].progress,{completedLegs:1,totalLegs:2});
  f.tick=20;
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])),'completed');
  assert.equal(f.db.prepare("SELECT place FROM world_actors WHERE id='actor'").get().place,'c');
  assert.deepEqual(f.db.prepare('SELECT revision,step FROM plan_route_legs ORDER BY step').all().map(r=>({...r})),[
    {revision:1,step:1},{revision:2,step:2},
  ]);
});

test('G12 route: a closed second edge preserves leg one and never auto-routes',t=>{
  const f=fixture(t);
  f.addRoute();f.tick=10;
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])),'progressed');
  f.db.prepare("DELETE FROM world_edges WHERE src='b' AND dst='c'").run();
  assert.equal(f.world.executePlan(f.plans.acquire(f.plans.due()[0])),'blocked');
  assert.equal(f.db.prepare("SELECT place FROM world_actors WHERE id='actor'").get().place,'b');
  assert.equal(f.db.prepare('SELECT count(*) n FROM plan_route_legs').get().n,1);
  assert.equal(f.db.prepare('SELECT state FROM appointments').get().state,'blocked');
  assert.equal(f.db.prepare("SELECT count(*) n FROM world_effects WHERE json_extract(fact,'$.type')='presence.moved'").get().n,3);
});

test('G12 route: failed leg transaction rolls back movement and retries by the same step only',t=>{
  const f=fixture(t);
  f.addRoute();f.tick=10;
  f.db.exec(`CREATE TEMP TRIGGER fail_route_leg BEFORE INSERT ON plan_route_legs
    BEGIN SELECT RAISE(ABORT,'injected route progress failure'); END`);
  const key=f.plans.due()[0],grant=f.plans.acquire(key);
  assert.throws(()=>f.world.executePlan(grant),/injected route progress failure/);
  assert.equal(f.db.prepare("SELECT place FROM world_actors WHERE id='actor'").get().place,'a');
  assert.equal(f.db.prepare('SELECT count(*) n FROM plan_route_legs').get().n,0);
  f.db.exec('DROP TRIGGER fail_route_leg');
  f.host=4000;
  assert.equal(f.world.executePlan(f.plans.acquire(key)),'progressed');
  assert.equal(f.db.prepare("SELECT place FROM world_actors WHERE id='actor'").get().place,'b');
  assert.equal(f.db.prepare('SELECT step FROM plan_route_legs').get().step,1);
});

test('G12 v2 intentions suspend/resume and v1 route view remains unchanged',t=>{
  const f=fixture(t);
  const created=f.call('rememberIntent',{operation:'create',text:'read later'}).visible;
  const suspended=f.call('rememberIntent',{operation:'suspend',intentRef:created.intentRef}).visible;
  assert.equal(suspended.state,'suspended');
  let plan=f.plans.view(f.c,window(0,1000));
  assert.deepEqual(plan.intentions.map(i=>({text:i.text,state:i.state})),[{text:'read later',state:'suspended'}]);
  assert.equal(f.call('changePlan',{operation:'add',planRef:plan.planRef,goalRef:suspended.intentRef,
    timeWindow:window(10,20)}).visible.reasonCode,'NOT_AVAILABLE');
  const resumed=f.call('rememberIntent',{operation:'resume',intentRef:suspended.intentRef}).visible;
  assert.equal(resumed.state,'active');
  plan=f.plans.view(f.c,window(0,1000));
  assert.equal(plan.intentions[0].state,'active');

  const legacy={...f.c,lifeV2:false};
  const legacyPlan=f.plans.view(legacy,window(0,1000));
  assert.equal(Object.hasOwn(legacyPlan,'routes'),false);
  assert.equal(Object.hasOwn(legacyPlan,'busy'),false);
  assert.equal(Object.hasOwn(legacyPlan.intentions[0],'state'),false);
});

test('G12 cross-session plan projection reveals only anonymous busy time',t=>{
  const f=fixture(t);
  const scene=f.world.snapshot(f.c),goalRef=scene.destinations.find(d=>d.name==='B').destinationRef;
  let plan=f.world.context(f.c).plan;
  assert.equal(f.call('changePlan',{operation:'add',planRef:plan.planRef,goalRef,timeWindow:window(100,200)}).outcome,'committed');
  assert.equal(f.people.finish(f.c,'completed'),true);
  const wake=f.people.signal({personaId:'actor',sourceId:'input-2',contentRef:'fixture-2',deadline:100000,route:privateRoute(2)});
  f.people.consume(wake);
  f.c={...f.people.claim('actor'),attemptId:'synthetic-2',lifeV2:true};
  plan=f.world.context(f.c).plan;
  assert.deepEqual(plan.items,[]);
  assert.deepEqual(plan.routes,[]);
  assert.deepEqual(plan.busy,[window(100,200)]);
  assert.deepEqual(Object.keys(plan.busy[0]).sort(),['endAt','startAt','timeZone']);
});


test('G12 formal openTown route uses observed exits and advances across a restart',async t=>{
  const f=setup(t);
  await f.add('route-person');
  await f.send('settings',settings('route-person',{budget:10,leisure:0}));
  const session=f.one("SELECT session FROM town_people WHERE id='route-person'").session;
  async function choose(name,args) {
    await f.say(session,`G12 ${name}`);
    f.reply.push(input=>tool(name,args(data(input))));
    assert.equal(await f.pulse(),'completed');
    return result(f.requests.at(-1));
  }
  const destination=name=>input=>({destinationRef:input.scene.destinations.find(d=>d.name===name).destinationRef});
  assert.equal((await choose('move',destination('海景露台'))).status,'committed');
  assert.equal((await choose('observe',()=>({}))).status,'observed');
  assert.equal((await choose('move',destination('海边小屋 · 书房'))).status,'committed');
  const scheduled=await choose('changePlan',input=>{
    const route=input.plan.routes.find(r=>r.via==='海景露台' && r.to==='潮池海岸');
    assert.ok(route);
    return {operation:'add',planRef:input.plan.planRef,goalRef:route.goalRef,
      timeWindow:window(input.plan.observedAt+1,input.plan.observedAt+120)};
  });
  assert.equal(scheduled.status,'scheduled');

  f.wait(2);
  await f.pulse();
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='route-person'").place,'terrace');
  assert.equal(f.one('SELECT count(*) n FROM plan_route_legs').n,1);
  await f.restart();
  await f.pulse();
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='route-person'").place,'beach');
  assert.equal(f.one('SELECT count(*) n FROM plan_route_legs').n,2);
  assert.equal(f.one("SELECT state FROM appointments").state,'completed');
});
