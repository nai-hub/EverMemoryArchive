import assert from 'node:assert/strict';
import test from 'node:test';
import {universeFixture} from './r16-universe-fixture.mjs';
import {sdk,tool,data} from './ab-fixture.mjs';

// Real I02/I04/I06/I08 and transfer journals. Only the model is synthetic.
async function fixture(t,idleRhythm='legacy30m') {
  const steps=[],inputs=[],outputs=[];
  const f=await universeFixture(t,{idleRhythm,sdk:{...sdk,toolCallOutput(args){
    outputs.push(JSON.parse(args.output));return sdk.toolCallOutput(args);
  }},generate:async({wire,permit})=>{
    assert.ok(permit(Buffer.byteLength(wire)));
    const input=data(JSON.parse(wire));inputs.push(input);
    const step=steps.shift();
    return {inputUnits:100,outputUnits:30,value:[typeof step==='function'?step(input,outputs.at(-1)):step??sdk.assistantText('')]};
  }});
  for (let i=0;i<2;i++) {
    await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});f.advance(100);
  }
  const [a,b]=await f.list();await f.add(a,'alice');
  async function act(seconds,...calls) {
    const index=inputs.length,start=outputs.length;steps.push(...calls);
    await f.pulse(seconds);
    assert.equal(steps.length,0);assert.equal(outputs.length-start,calls.length);
    return {plan:inputs[index].plan,results:outputs.slice(start)};
  }
  function goal() {
    const rows=f.read(null,`SELECT e.memoryId,e.origin,e.sourceId,e.revision,g.independent,g.owner,g.public,r.body
      FROM memory_entries e JOIN memory_grants g USING(soulId,memoryId,revision)
      JOIN memory_revisions r USING(soulId,memoryId,revision) WHERE e.category='goal'`);
    assert.equal(rows.length,1);return {...rows[0],body:JSON.parse(rows[0].body)};
  }
  const transfer=async w=>assert.equal((await f.req('world/transfer',w,await f.command(w,'alice'))).stage,'DONE');
  return {...f,a,b,goal,transfer,act,inputs};
}
const edit=operation=>({plan})=>tool('rememberIntent',{operation,intentRef:plan.intentions[0].intentRef});
const text='不定期去看海，已完成只是我自己的说法';

test('R17-10 · one undated goal across days, a restart, a new world and a return; no inherited execution',async t=>{
  const f=await fixture(t);let {a,b}=f;
  const start=await f.act(1801,({scene})=>tool('rememberIntent',{operation:'create',scope:'personal',text,
    targetRef:scene.destinations[0].destinationRef}),({plan},created)=>tool('changePlan',{operation:'add',planRef:plan.planRef,
    goalRef:created.intentRef,timeWindow:{startAt:plan.observedAt+30,endAt:plan.observedAt+90,timeZone:'UTC'}}));
  assert.deepEqual(start.results.map(x=>x.status),['committed','scheduled']);
  const first=f.goal();assert.equal(first.body.status,'open');assert.equal(first.independent,1);
  const paused=await f.act(86401,edit('suspend'));
  assert.equal(paused.results[0].state,'suspended');assert.ok(paused.plan.intentions[0].target);
  assert.equal(f.goal().body.status,'suspended');assert.equal(f.goal().independent,1);
  await f.transfer(b);await f.close();await f.boot();[a,b]=await f.list();
  const there=await f.act(1801,tool('rememberIntent',{operation:'resume',intentRef:paused.results[0].intentRef}),edit('resume'));
  assert.deepEqual(there.results.map(r=>r.status),['rejected','committed']);
  assert.equal(there.plan.intentions[0].state,'suspended');
  assert.doesNotMatch(JSON.stringify(there.plan.intentions),/goalRef|target|itemRef|reconsiderAt|expiresAt/);
  assert.equal(there.plan.items.length,0);assert.equal(f.goal().body.status,'open');
  assert.equal(f.read(b,'SELECT * FROM intentions').length,0);
  assert.equal(f.read(b,'SELECT * FROM appointments').length,0);
  await f.transfer(a);
  const back=await f.act(1801,edit('withdraw'));
  assert.equal(back.plan.intentions.length,1);assert.equal(back.plan.intentions[0].state,'active');
  assert.ok(!back.plan.intentions[0].target && !back.plan.intentions[0].goalRef);
  assert.equal(back.results[0].status,'committed');
  const last=f.goal();assert.equal(last.memoryId,first.memoryId);assert.equal(last.origin,a.worldInstanceId);
  assert.equal(last.body.status,'withdrawn');assert.equal(last.body.revision,4);
  assert.equal(last.owner+last.public,0);assert.equal(last.independent,1);
  assert.deepEqual(f.read(null,`SELECT parent FROM memory_revisions WHERE memoryId=? ORDER BY revision`,first.memoryId).map(x=>x.parent),[null,1,2,3]);
  assert.equal((await f.act(1801)).plan.intentions.length,0);
  assert.equal(f.read(a,`SELECT * FROM appointments WHERE state IN ('scheduled','active','completed')`).length,0);
  for (const w of [a,b]) {
    assert.equal(f.read(w,`SELECT * FROM commitment_effects`).length,0);
    assert.equal(f.read(w,`SELECT * FROM memory_commands WHERE state='pending'`).length,0);
    const id=(await f.state(w)).people.find(p=>p.name==='alice')?.id;
    if (id) assert.ok(!JSON.stringify(await f.req('growth',w,{schemaVersion:2,id,tab:'growth',cursor:null})).includes(text));
  }
});

test('R17-10 · a foreign choice cannot schedule, rewrite or revive a stale revision',async t=>{
  const f=await fixture(t);
  await f.act(1801,tool('rememberIntent',{operation:'create',scope:'personal',text}));
  await f.transfer(f.b);
  const there=await f.act(1801,({plan})=>tool('changePlan',{operation:'add',planRef:plan.planRef,
    goalRef:plan.intentions[0].intentRef,timeWindow:{startAt:plan.observedAt+10,endAt:plan.observedAt+50,timeZone:'UTC'}}),
    ({plan})=>tool('rememberIntent',{operation:'revise',text:'新内容',intentRef:plan.intentions[0].intentRef}));
  assert.deepEqual(there.results.map(x=>x.status),['rejected','rejected']);
  const {results}=await f.act(1801,edit('suspend'),edit('withdraw'));
  assert.deepEqual(results.map(x=>x.status),['committed','rejected']);
  assert.equal(f.goal().body.status,'suspended');assert.equal(f.goal().body.text,text);
  assert.equal(f.goal().body.revision,2);assert.equal(f.read(f.b,'SELECT * FROM appointments').length,0);
  const [event]=f.read(f.b,`SELECT f.eventId,w.response FROM facts f JOIN world_calls w ON w.receipt_id=f.receiptId
    WHERE f.receiptId=? AND f.kind='intent.changed'`,f.goal().body.choice.receiptId);
  assert.deepEqual(JSON.parse(event.response).eventIds,[event.eventId]);
  assert.equal(f.read(f.b,'SELECT * FROM cognition_history WHERE eventId=?',event.eventId).length,1);
});

test('R17-10 · a local deadline is not transferable, nor is a new body from a restricted turn',async t=>{
  for (const timed of [true,false]) {
    const f=await fixture(t);
    await f.act(1801,({plan})=>tool('rememberIntent',{operation:'create',scope:'personal',text,
      ...(timed && {expiresAt:plan.observedAt+30000})}));
    if (!timed) {
      const {results}=await f.act(1801,tool('readChat'),({plan})=>tool('rememberIntent',{operation:'revise',text:'只在这里',intentRef:plan.intentions[0].intentRef}));
      assert.deepEqual(results.map(r=>r.status),['history','committed']);
      assert.equal(f.goal().independent,0);
    }
    await f.transfer(f.b);
    const {plan}=await f.act(1801);assert.equal(plan.intentions.length,0);
    assert.doesNotMatch(JSON.stringify(plan),/只在这里|expiresAt/);
  }
});

for (const depart of [false,true]) test(`R17-10 · reminder derives only at its original stay, departure=${depart}`,async t=>{
  const f=await fixture(t);
  const {results}=await f.act(1801,tool('rememberIntent',{operation:'create',scope:'personal',text}),
    ({plan},created)=>tool('changePlan',{operation:'add',planRef:plan.planRef,goalRef:created.intentRef,
      timeWindow:{startAt:plan.observedAt+15,endAt:plan.observedAt+100,timeZone:'UTC'}}));
  assert.equal(results[1].status,'scheduled');
  const attempts=()=>[f.a,f.b].reduce((n,w)=>n+f.read(w,'SELECT count(*) n FROM gate_attempt')[0].n,0);
  const before=attempts();
  if (depart) {await f.transfer(f.b);await f.transfer(f.a);}
  await f.pulse(20);await f.pulse(5);
  const reminders=f.read(f.a,`SELECT t.rootEventId FROM turns t JOIN stimuli s USING(wakeId) WHERE s.contentRef='plan-due'`);
  assert.equal(reminders.length,+!depart);assert.equal(attempts()-before,+!depart);
  const [item]=f.read(f.a,'SELECT * FROM appointments');
  assert.equal(item.state,depart?'expired':'due');
  if (!depart) assert.equal(reminders[0].rootEventId,item.rootEventId);
  assert.equal(f.goal().body.status,'open');
});

test('R17-10 · private goal inputs stay self-only, including a wish derived after transfer',async t=>{
  const f=await fixture(t);
  for (const value of [text,'另外一项愿望']) await f.act(1801,tool('rememberIntent',{operation:'create',scope:'personal',text:value}));
  await f.transfer(f.b);
  const {plan,results}=await f.act(1801,({plan})=>tool('remember',{operation:'store',kind:'wish',subject:'自己',value:plan.intentions[0].text}));
  assert.equal(results[0].status,'remembered');assert.equal(plan.intentions.length,2);
  const [grant]=f.read(null,`SELECT g.owner,g.public FROM memory_entries e JOIN memory_grants g USING(soulId,memoryId,revision)
    WHERE e.category='cognition' AND e.status='active'`);
  assert.equal(grant.owner+grant.public,0);
  assert.equal(f.read(f.b,"SELECT * FROM soul_turn_sources WHERE category='goal'").length,2);
  const id=(await f.state(f.b)).people.find(p=>p.name==='alice').id;
  const page=await f.req('growth',f.b,{schemaVersion:2,id,tab:'profile',cursor:null});
  assert.ok(!JSON.stringify(page).includes(plan.intentions[0].text));
});

test('R17-10 · forgetting the source invalidates a local goal and a pending reminder, including after restart',async t=>{
  const f=await fixture(t),query='练习小提琴';
  const recall=()=>tool('recall',{query,scope:'cognitions'});
  const {results}=await f.act(1801,tool('remember',{operation:'store',kind:'wish',subject:'自己',value:query}),recall(),
    tool('rememberIntent',{operation:'create',scope:'personal',text}),
    ({plan},created)=>tool('changePlan',{operation:'add',planRef:plan.planRef,goalRef:created.intentRef,
      timeWindow:{startAt:plan.observedAt+90,endAt:plan.observedAt+190,timeZone:'UTC'}}),recall(),
    (_,r)=>tool('remember',{operation:'forget',cognitionRef:r.memories[0].cognitionRef}));
  assert.deepEqual(results.map(x=>x.status),['remembered','recalled','committed','scheduled','recalled','forgotten']);
  assert.equal(f.read(null,"SELECT status FROM memory_entries WHERE category='goal'")[0].status,'revoked');
  const before=f.inputs.length;
  await f.close();await f.boot();await f.pulse(100);await f.pulse(30);
  assert.equal(f.inputs.length,before);assert.equal(f.read(f.a,"SELECT * FROM stimuli WHERE contentRef='plan-due'").length,0);
  const {plan}=await f.act(1801);assert.equal(plan.intentions.length,0);assert.equal(plan.items.length,0);
});

test('R17-10 · a status choice is not revocation of the source for another independent goal',async t=>{
  const f=await fixture(t);
  for (const value of [text,'另一项打算']) await f.act(1801,tool('rememberIntent',{operation:'create',scope:'personal',text:value}));
  await f.act(1801,({plan})=>tool('rememberIntent',{operation:'suspend',intentRef:plan.intentions.find(i=>i.text===text).intentRef}));
  await f.transfer(f.b);
  assert.deepEqual((await f.act(1801)).plan.intentions.map(r=>r.state).sort(),['active','suspended']);
});

test('R17-10 · an away withdrawal cannot shorten the next idle interval back home',async t=>{
  async function interval(away) {
    const f=await fixture(t,'smart');
    await f.act(6000,tool('rememberIntent',{operation:'create',scope:'personal',text}));
    await f.act(6000,...(away?[]:[edit('withdraw')]));
    await f.transfer(f.b);await f.act(6000,...(away?[edit('withdraw')]:[]));await f.transfer(f.a);
    const {plan}=await f.act(6000);assert.equal(plan.intentions.length,0);
    assert.equal(f.goal().body.status,'withdrawn');
    return f.read(f.a,'SELECT nextAt FROM town_people')[0].nextAt;
  }
  assert.equal(await interval(true),await interval(false));
});

test('R17-10 · direct use of the private receipt is also a protected source',async t=>{
  const f=await fixture(t);
  const {results}=await f.act(1801,tool('rememberIntent',{operation:'create',scope:'personal',text}),
    (_,receipt)=>tool('remember',{operation:'store',kind:'wish',subject:'自己',value:receipt.text}));
  assert.deepEqual(results.map(r=>r.status),['committed','remembered']);
  const [derived]=f.read(null,`SELECT g.owner,g.public,d.dependsOn FROM memory_entries e JOIN memory_grants g USING(soulId,memoryId,revision)
    JOIN memory_sources d USING(soulId,memoryId,revision) WHERE e.category='cognition' AND d.dependsOn=?`,f.goal().memoryId);
  assert.ok(derived);assert.equal(derived.owner+derived.public,0);
});

test('R17-10 · revoked private receipt cannot be read again by replaying the original call',async t=>{
  const f=await fixture(t),query='练习小提琴';
  const recall=()=>tool('recall',{query,scope:'cognitions'});
  const create=()=>tool('rememberIntent',{operation:'create',scope:'personal',text},'same-goal');
  const {results}=await f.act(1801,tool('remember',{operation:'store',kind:'wish',subject:'自己',value:query}),recall(),
    create(),recall(),(_,r)=>tool('remember',{operation:'forget',cognitionRef:r.memories[0].cognitionRef}),create());
  assert.deepEqual(results.map(r=>r.status),['remembered','recalled','committed','recalled','forgotten','rejected']);
  assert.equal(results.at(-1).text,undefined);
  assert.equal(f.read(f.a,"SELECT * FROM facts WHERE kind='intent.changed'").length,1);
});

for (const read of ['readChat','viewPlan']) test(`R17-10 · ${read} after two dependent choices narrows both without breaking the return`,async t=>{
  const f=await fixture(t);
  const create=text=>tool('rememberIntent',{operation:'create',scope:'personal',text});
  const {results}=await f.act(1801,create(text),create('另一项打算'),({plan})=>read==='readChat'?tool(read):
    tool(read,{timeWindow:{startAt:plan.observedAt,endAt:plan.observedAt+600,timeZone:'UTC'}}));
  assert.deepEqual(results.map(r=>r.status),['committed','committed',read==='readChat'?'history':'plan']);
  assert.equal(f.read(f.a,"SELECT * FROM native_calls WHERE state='pending'").length,0);
  const goals=f.read(null,`SELECT g.independent,g.self,g.owner FROM memory_entries e JOIN memory_grants g USING(soulId,memoryId,revision)
    WHERE e.category='goal' AND e.status='active'`);
  assert.equal(goals.length,2);assert.ok(goals.every(r=>!r.independent && r.self && !r.owner));
  await f.close();await f.boot();assert.equal((await f.act(1801)).plan.intentions.length,2);
  await f.transfer((await f.list())[1]);assert.equal((await f.act(1801)).plan.intentions.length,0);
});
