import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,tool,data,sdk,result,settings} from './ab-fixture.mjs';

const legacy=id=>({id,enabled:false,hardBudget:true,rate:7.25,budget:0,leisure:0,limit:0,monthlyLimit:0,monthlyBudget:0,
  monthlyLeisure:0,taskBudget:0,sharedBudget:0,sharedLimit:0});

test('G08 · production default observes past old daily/monthly, role and shared zero caps, retaining usage and history',async t=>{
  const f=setup(t,{budgetMode:'enforced'}),id='watch',session=(await f.add(id)).people[0].session;
  await f.send('budget',legacy(id));
  await f.say(session,'earlier');
  assert.equal(await f.pulse(),'BUDGET_DENIED');
  delete f.args.budgetMode;
  await f.restart();
  const snapshot=()=>['SELECT * FROM town_budget','SELECT * FROM town_budget_shared',
    'SELECT attempts,budget,leisure FROM town_people'].map(q=>f.one(q));
  const before=snapshot(),state=await f.state();
  assert.equal(state.budgetMode,'observe');
  const prefs=state.people[0].settings;
  assert.deepEqual(Object.keys(prefs).sort(),['chatModel','lifeModel','sharing','thinking']);
  await f.send('budget',legacy(id),404);
  await f.send('settings',{id,...prefs});
  await f.send('settings',settings(id,{budget:123,leisure:3,limit:20}));
  await f.send('settings',{id,...prefs,budgetMode:'enforced'},400);
  assert.deepEqual(snapshot(),before);
  for(let i=0;i<62;i++) {
    if (i===37) await f.restart();
    f.wait(6);await f.say(session,`测试 ${i}`);
    assert.equal(await f.pulse(),'completed');
  }
  f.wait(1800);assert.equal(await f.pulse(),'completed');
  assert.equal(f.requests.length,63);
  const after=await f.state();
  assert.equal(after.shared.attempts,63);
  assert.equal(after.people[0].usage.attempts,63);
  assert.equal(after.shared.spent,after.shared.month);
  assert.equal(after.shared.monthReserved,0);
  assert.equal(after.shared.spent,f.one('SELECT sum(actual)/1e6 total FROM gate_attempt').total);
  assert.equal(f.one("SELECT count(*) n FROM town_spending WHERE kind='leisure'").n,1);
  assert.equal(f.one("SELECT count(*) n FROM gate_handoff").n,63);
  assert.deepEqual(snapshot(),before);
  f.args.budgetMode='enforced';await f.restart();
  await f.say(session,'restore');assert.equal(await f.pulse(),'BUDGET_DENIED');
  assert.equal(f.requests.length,63);
});

test('G08 · unknown handoff remains reserved and distinct from settled fees after restart',async t=>{
  const f=setup(t),{session}=(await f.add('watch')).people[0];
  await f.say(session,'first');f.reply.push(()=>{throw Error('lost reply');});
  assert.equal(await f.pulse(),'NEEDS_ATTENTION');
  const before=await f.state();
  assert.equal(before.shared.spent,0);assert.ok(before.shared.pending>0);
  assert.equal(before.shared.monthReserved,before.shared.pending);
  await f.restart();f.wait(10);await f.say(session,'new input');
  assert.equal(await f.pulse(),'completed');
  assert.equal(f.requests.length,2);
  const after=await f.state();assert.ok(after.shared.spent>0);
  assert.equal(after.shared.pending,before.shared.pending);
  // Compare in the ledger's native micro-USD unit. Adding two decimal USD
  // projections in binary floating point can introduce a fraction of one unit.
  const raw=f.one(`SELECT sum(actual) settled,sum(worst) FILTER(WHERE state='unknown') pending FROM gate_attempt`);
  assert.equal(after.shared.spent,raw.settled/1e6);
  assert.equal(after.shared.pending,raw.pending/1e6);
  assert.equal(after.people[0].usage.base,(raw.settled+raw.pending)/1e6);
});

for (const outcome of ['refused','silent','considered','expired','revoked']) test(`G13 · actual blocked travel, bounded I02 child and I04 decision ${outcome}`,async t=>{
  const f=setup(t),{session}=(await f.add('walk')).people[0];
  await f.say(session,'你愿意出去走走吗？');
  f.reply.push(i=>{
    const {scene,plan}=data(i);
    return tool('changePlan',{operation:'add',planRef:plan.planRef,goalRef:scene.destinations[0].destinationRef,
      timeWindow:{startAt:scene.observedAt+40,endAt:scene.observedAt+800,timeZone:'UTC'}});
  });
  assert.equal(await f.pulse(),'completed');assert.equal(result(f.requests.at(-1)).status,'scheduled');
  const a=f.one('SELECT * FROM appointments');
  f.db.prepare('DELETE FROM world_edges WHERE src=? AND dst=?').run('study',JSON.parse(a.goal).to);
  f.wait(41);await f.pulse(false);
  assert.equal(f.requests.length,2);
  assert.equal(f.one('SELECT state FROM appointments').state,'blocked');
  assert.equal(f.one('SELECT state FROM life_opportunities').state,'pending');
  if (outcome==='expired') f.wait(60);
  if (outcome==='revoked') await f.send('session',{id:'walk'});
  if (['expired','revoked'].includes(outcome)) {
    await f.pulse();
    assert.equal(f.one('SELECT state FROM life_opportunities').state,outcome);
    assert.equal(f.one('SELECT count(*) n FROM life_dispatch').n,0);assert.equal(f.requests.length,2);return;
  }
  let change;
  f.reply.push(i=>{
    change=data(i).life.opportunities[0];
    if (outcome==='refused') return tool('rememberIntent',{operation:'declineOpportunity',opportunityRef:change.opportunityRef});
    return sdk.assistantText(outcome==='silent'?'':'我不去。');
  });
  const got=await f.pulse();
  assert.equal(got,outcome==='silent'?'silent':'completed');
  assert.equal(change.sources[0].reasonClass,'action_blocked');
  const child=f.one('SELECT t.*,d.result FROM turns t JOIN life_dispatch d USING(turnId)');
  assert.equal(child.parentTaskRef,a.turnId);assert.equal(child.rootEventId,a.rootEventId);
  assert.equal(child.depth,1);assert.equal(child.result,'queued');
  assert.equal(f.one('SELECT outcome FROM life_opportunity_outcomes').outcome,outcome);
  assert.equal(f.one('SELECT count(*) n FROM town_messages').n,2);
  const n=outcome==='refused'?4:3;
  assert.equal(f.requests.length,n);
  assert.equal(f.one("SELECT count(*) n FROM town_spending WHERE kind='leisure'").n,n-2);
  await f.restart();f.wait(31);
  for(let i=0;i<5;i++) await f.pulse();
  assert.equal(f.requests.length,n);assert.equal(f.one('SELECT count(*) n FROM life_dispatch').n,1);
});

test('G07 · 120 pending v1 turns lose authority before the first fresh v2 letter is offered',async t=>{
  const {openStore}=await import('../src/store.mjs');
  const {runtime}=await import('../src/runtime.mjs');
  const {townTools,toolCatalogVersion,toolCatalogDigest,lifeCatalogVersion}=await import('../src/tool-catalog.mjs');
  const f=setup(t),personaId='legacy',{session}=(await f.add(personaId)).people[0];
  // Reproduce a C catalog without touching the workshop identity or its settings.
  f.db.prepare('UPDATE people SET toolCatalogVersion=?,toolCatalogDigest=? WHERE personaId=?')
    .run(toolCatalogVersion,toolCatalogDigest(),personaId);
  const store=openStore({...f.args,worldInstanceId:'seaside-town-1'});
  try {
    const actor=runtime(store);
    for (let i=0;i<120;i++) {
      const wake=actor.signal({personaId,sourceId:`old-${i}`,contentRef:'initiative',deadline:f.args.clock()+200000});
      const ack=actor.consume(wake);assert.equal(ack.outcome,'queued');assert.ok(actor.confirm(ack));
    }
    const next={enabled:true,tools:townTools,catalogVersion:lifeCatalogVersion};
    const {previewDigest}=actor.previewToolMigration(personaId,1,next);
    assert.ok(actor.authorizeToolMigration(personaId,1,{...next,previewDigest}));
    assert.equal(f.one('SELECT count(*) n FROM turns t JOIN turn_cutoff k USING(personaId) WHERE t.rowid<=k.lastTurn').n,120);
    assert.equal(f.one("SELECT count(*) n FROM turns WHERE state='STALE_VERSION'").n,32);
    assert.equal(actor.claim(personaId),null);
  } finally {store.close();}
  await f.say(session,'新授权下的私信');
  assert.equal(await f.pulse(),'completed');
  assert.equal(f.one("SELECT count(*) n FROM turns WHERE state='queued'").n,56);
  for (let i=0;i<3;i++) await f.pulse();
  assert.equal(f.one("SELECT count(*) n FROM turns WHERE state='STALE_VERSION'").n,120);
  assert.equal(f.one("SELECT s.permissionVersion FROM turns t JOIN stimuli s USING(wakeId) WHERE t.state='completed'").permissionVersion,2);
  assert.equal(f.requests.length,1);assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,1);
});

test('G13 · a measured transition into high thirst reuses its root and remains optional after restart',async t=>{
  let tick=1000;
  const f=setup(t,{worldClock:()=>tick}),{session}=(await f.add('guest')).people[0];
  for (const [name,title] of [['drink','一壶凉水'],['eat','奶油面包']]) {
    await f.say(session,'有什么想做的吗？');
    f.reply.push(input=>tool(name,{itemRef:data(input).scene.items.find(i=>i.name===title).itemRef}));
    assert.equal(await f.pulse(false),'completed');assert.equal(result(f.requests.at(-1)).status,'committed');
    tick+=2500;f.wait(6);
  }
  assert.equal(f.one('SELECT count(*) n FROM life_opportunities').n,1);
  const origin=f.one('SELECT * FROM life_opportunities');
  await f.restart();await f.pulse();assert.equal(f.requests.length,4);
  f.wait(31);let view;
  f.reply.push(i=>{view=data(i).life.opportunities[0];return sdk.assistantText('');});
  assert.equal(await f.pulse(),'silent');
  assert.equal(view.sources[0].reasonClass,'body_need_changed');
  assert.ok(view.sources[0].detail.changes.some(c=>c.dimension==='thirst'&&c.to==='high'));
  assert.equal(f.one('SELECT t.rootEventId FROM turns t JOIN life_dispatch USING(turnId)').rootEventId,origin.rootEventId);
  await f.pulse();assert.equal(f.requests.length,5);
  assert.equal(f.one('SELECT count(*) n FROM appointments').n,0);
});

test('G13/G14 · replacing an invitation before delivery offers only the current revision on its existing social wake',async t=>{
  const f=setup(t,{worldClock:()=>1000});
  const {session}=(await f.add('alice')).people[0];await f.add('bob');
  for (const revision of [1,2]) {
    await f.say(session,'想约个时间吗？');
    f.reply.push(i=>{
      const {scene}=data(i);
      return tool('invite',{targetRef:scene.actors[0].actorRef,goalRef:scene.place.destinationRef,
        ...(revision===2&&{invitationRef:scene.invitations[0].invitationRef}),
        timeWindow:{startAt:1100+revision*100,endAt:1550,timeZone:'UTC'}});
    });
    assert.equal(await f.pulse(false),'completed');assert.equal(result(f.requests.at(-1)).revision,revision);
    f.wait(6);
  }
  f.wait(31);let offered;
  f.reply.push(i=>{offered=data(i).life.opportunities;return sdk.assistantText('');});
  assert.equal(await f.pulse(),'silent');
  assert.equal(offered.length,1);assert.equal(offered[0].sources[0].reasonClass,'appointment_changed');
  assert.equal(offered[0].sources[0].detail.revision,2);
  const sent=f.one(`SELECT t.rootEventId,t.personaId,i.revision FROM turns t JOIN social_wakes w USING(wakeId)
    JOIN world_invitations i USING(eventId) WHERE w.outcome='queued'`);
  assert.equal(sent.revision,2);assert.equal(sent.personaId,'bob');
  assert.equal(sent.rootEventId,f.one('SELECT rootEventId FROM life_opportunities WHERE personaId=?','bob').rootEventId);
  assert.equal(f.one("SELECT count(*) n FROM social_wakes WHERE outcome='STALE_VERSION'").n,1);
  assert.equal(f.one('SELECT count(*) n FROM life_dispatch').n,0);
  await f.restart();f.wait(31);await f.pulse();assert.equal(f.requests.length,5);
  assert.equal(f.one('SELECT count(*) n FROM joint_activities').n,0);
});

test('G13 · two openTown processes race one optional child and one handoff',{timeout:20000},async t=>{
  const {spawn}=await import('node:child_process'),{once}=await import('node:events');
  const f=setup(t),{session}=(await f.add('racer')).people[0];
  await f.say(session,'出去看看吗？');
  f.reply.push(i=>{
    const {scene,plan}=data(i);
    return tool('changePlan',{operation:'add',planRef:plan.planRef,goalRef:scene.destinations[0].destinationRef,
      timeWindow:{startAt:scene.observedAt+40,endAt:scene.observedAt+400,timeZone:'UTC'}});
  });
  assert.equal(await f.pulse(),'completed');
  f.db.prepare('DELETE FROM world_edges WHERE src=? AND dst=?').run('study',JSON.parse(f.one('SELECT goal FROM appointments').goal).to);
  f.wait(41);await f.pulse(false);
  assert.equal(f.one('SELECT state FROM life_opportunities').state,'pending');
  const source=`
    import {openTown} from ${JSON.stringify(new URL('../src/town.mjs',import.meta.url).href)};
    import {sdk} from ${JSON.stringify(new URL('./ab-fixture.mjs',import.meta.url).href)};
    let host=Number(process.argv[2]);
    const api=openTown({sdk,file:process.argv[1],projectId:'demo',automatic:false,authorized:()=>true,clock:()=>host,
      async generate({wire,permit}) {
        if (!permit(Buffer.byteLength(wire))) throw Error('DENIED');
        process.send('submission');
        return {inputUnits:1000,outputUnits:10,value:[sdk.assistantText('')]};
      }});
    process.once('message',async()=>{
      host+=31000;
      try {if (await api.pulse()==='NEEDS_ATTENTION') process.exitCode=1;}
      finally {await api.close();process.disconnect();}
    });
    process.send('ready');`;
  const workers=[0,1].map(()=>spawn(process.execPath,['--input-type=module','-e',source,f.args.file,String(f.args.clock())],
    {env:{PENGUIN_LIB:process.env.PENGUIN_LIB},stdio:['ignore','ignore','inherit','ipc']}));
  let submissions=0;
  const exits=workers.map(w=>once(w,'exit'));
  try {
    await Promise.all(workers.map((w,i)=>Promise.race([once(w,'message').then(([msg])=>assert.equal(msg,'ready')),
      exits[i].then(()=>assert.fail('writer exited before barrier'))])));
    for(const w of workers) {w.on('message',m=>{if (m==='submission') submissions++;});w.send('go');}
    assert.deepEqual(await Promise.all(exits),[[0,null],[0,null]]);
  } finally {
    for(const w of workers) if (w.exitCode===null && w.signalCode===null) w.kill();
    await Promise.allSettled(exits);
  }
  assert.equal(submissions,1);
  assert.equal(f.one('SELECT count(*) n FROM life_dispatch').n,1);
  assert.equal(f.one('SELECT count(*) n FROM turns WHERE parentTaskRef IS NOT NULL').n,1);
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,3);
  assert.equal(f.one('SELECT outcome FROM life_opportunity_outcomes').outcome,'silent');
});
