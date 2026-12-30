import assert from 'node:assert/strict';
import test from 'node:test';
import {universeFixture} from './r16-universe-fixture.mjs';
import {sdk,tool,data,result} from './ab-fixture.mjs';

// S-DET: native choices in a temporary installation, with real I06/I08 and transfer receipts.
const text='想继续画潮汐线',localOnly='只有这一段会话的想法';
const windowOf=plan=>({startAt:plan.observedAt+15,endAt:plan.observedAt+60,timeZone:'UTC'});
const goalOf=plan=>plan.intentions.find(i=>i.text===text);
const edit=(operation,callId)=>({plan})=>tool('rememberIntent',{operation,intentRef:goalOf(plan).intentRef},callId);

async function fixture(t,away) {
  const requests=[],steps=[];
  let error;
  const f=await universeFixture(t,{idleRhythm:'legacy30m',async generate({wire,permit}) {
    assert.ok(permit(Buffer.byteLength(wire)));
    const request=JSON.parse(wire),step=steps.shift();requests.push(request);
    try {
      const event=step?step(data(request),request):sdk.assistantText('');
      if (step) assert.ok(request.tools.some(d=>d.name===event.payload.name));
      return {inputUnits:100,outputUnits:30,value:[event]};
    } catch (e) {error=e;throw e;}
  }});
  for (let i=0;i<2;i++) {
    await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});f.advance(100);
  }
  const [a,b]=await f.list(),w=away?b:a;
  await f.add(a,'alice');
  const read=(sql,...args)=>f.read(w,sql,...args);
  const goal=()=>{
    const rows=f.read(null,`SELECT e.memoryId,e.origin,e.revision,g.independent,g.session,g.self,g.owner,g.public,r.body
      FROM memory_entries e JOIN memory_grants g USING(soulId,memoryId,revision)
      JOIN memory_revisions r USING(soulId,memoryId,revision) WHERE e.category='goal' AND e.status='active'`);
    assert.equal(rows.length,1);
    const [row]=rows,body=JSON.parse(row.body);
    assert.deepEqual([row.independent,row.session,row.self,row.owner,row.public],[1,'',1,0,0]);
    assert.deepEqual([row.origin,body.text,body.revision],[a.worldInstanceId,text,row.revision]);
    return {id:row.memoryId,...body};
  };
  steps.push(({scene})=>tool('rememberIntent',{operation:'create',scope:'personal',text,targetRef:scene.destinations[0].destinationRef}));
  await f.pulse(1801);
  assert.equal(result(requests.at(-1)).status,'committed');
  const first=goal();assert.equal(first.status,'open');
  if (away) assert.equal((await f.req('world/transfer',b,await f.command(b,'alice'))).stage,'DONE');
  await f.add(w,'bob');
  async function act(channel,...choices) {
    const {people,version}=await f.state(w),who=channel==='peer'?'bob':'alice';
    const actor=people.find(p=>p.name===who),room=channel==='public'?'public':actor.session;
    await f.req('message',w,{version,room,text:'近来如何？',mention:room==='public'?actor.id:null});
    const start=requests.length;steps.push(...choices);await f.pulse(16);
    if (error) throw error;
    const rounds=requests.slice(start);
    assert.equal(rounds.length,choices.length+1);
    const {sessionId:turnId}=rounds[0];
    assert.ok(rounds.every(r=>r.sessionId===turnId));
    assert.equal(read('SELECT personaId FROM turns WHERE turnId=?',turnId)[0].personaId,actor.id);
    return {turnId,plan:data(rounds[0]).plan,outputs:rounds.slice(1).map(result),rounds};
  }
  async function check(revision,status) {
    const current=goal();
    assert.deepEqual([current.id,current.revision,current.status],[first.id,revision,status]);
    const receipts=read(`SELECT t.personaId,o.recipientRef,o.state,i.filtered,w.response,o.payload FROM facts f
      JOIN native_calls n USING(turnId,receiptId) JOIN turns t USING(turnId) JOIN world_calls w ON w.receipt_id=f.receiptId
      JOIN outbox o USING(eventId) JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
      WHERE f.receiptId=? AND f.kind='intent.changed' AND n.state='returned' AND o.consumerId='personal'`,current.choice.receiptId);
    const id=(await f.state(w)).people.find(p=>p.name==='alice').id;
    assert.deepEqual(receipts.map(r=>[r.personaId,r.recipientRef,r.state,r.filtered]),[[id,id,'confirmed',0]]);
    const receipt=JSON.parse(receipts[0].response);
    assert.deepEqual([receipt.receiptId,receipt.visible.operation],[current.choice.receiptId,current.choice.operation]);
    assert.doesNotMatch(JSON.stringify(receipt.visible),/goalRef|target|itemRef|reconsiderAt|expiresAt/);
    assert.ok(!receipts[0].payload.includes(text));
    if (!away) assert.equal(read("SELECT revision FROM intentions WHERE scope='personal'")[0].revision,revision);
    else assert.deepEqual(read("SELECT 1 FROM intentions WHERE scope='personal'"),[]);
    for (const table of ['appointments','schedule_index','commitment_effects','town_moments','town_messages WHERE sender IS NOT NULL'])
      assert.deepEqual(read(`SELECT 1 FROM ${table}`),[],table);
    assert.ok(!JSON.stringify(await f.req('growth',w,{schemaVersion:2,id,tab:'plans',cursor:null})).includes(text));
  }
  return {act,check,goal,first,read};
}

for (const away of [false,true]) for (const channel of ['private','public']) {
  test(`R17-22 B · ${away?'异地':'本地'}独处产生的个人目标，${channel} 可不改、搁置、重拾和撤回；不转授权`,async t=>{
    const {act,goal,first,check,read}=await fixture(t,away);
    const initial=await act(channel);
    const choice=goalOf(initial.plan);
    assert.ok(choice?.intentRef,'missing personal state choice');
    assert.ok(choice.stateOnly);
    assert.doesNotMatch(JSON.stringify(choice),/goalRef|target|itemRef|reconsiderAt|expiresAt/);
    assert.deepEqual(goal(),first);
    const peer=await act('peer',()=>tool('rememberIntent',{operation:'withdraw',intentRef:choice.intentRef}));
    assert.equal(peer.outputs[0].status,'rejected');assert.ok(!JSON.stringify(peer.rounds).includes(text));
    const deny=await act(channel,({plan})=>tool('changePlan',{operation:'add',planRef:plan.planRef,
      goalRef:goalOf(plan).intentRef,timeWindow:windowOf(plan)}),
      ({plan})=>tool('rememberIntent',{operation:'revise',intentRef:goalOf(plan).intentRef,text:'改写'}),
      ()=>tool('rememberIntent',{operation:'withdraw',intentRef:choice.intentRef}));
    assert.deepEqual(deny.outputs.map(o=>o.status),['rejected','rejected','rejected']);assert.deepEqual(goal(),first);
    const pause=await act(channel,edit('suspend','pause'),edit('suspend','pause'),edit('withdraw'));
    assert.deepEqual(pause.outputs.map(o=>o.status),['committed','committed','rejected']);
    assert.deepEqual(pause.outputs[0],pause.outputs[1]);
    assert.equal(read("SELECT 1 FROM facts WHERE turnId=? AND kind='intent.changed'",pause.turnId).length,1);
    await check(2,'suspended');
    const resume=await act(channel,({plan})=>tool('viewPlan',{timeWindow:windowOf(plan)}),edit('resume'));
    assert.equal(goalOf(resume.outputs[0]).state,'suspended');assert.equal(resume.outputs[1].status,'committed');
    await check(3,'open');
    assert.equal((await act(channel,edit('withdraw'))).outputs[0].status,'committed');
    await check(4,'withdrawn');
    assert.equal(goalOf((await act(channel)).plan),undefined);
  });
}

test('R17-22 B · 原会话意愿只在原窗可用，不随独立个人目标出现',async t=>{
  const {act,check}=await fixture(t,false);
  const {outputs}=await act('private',()=>tool('rememberIntent',{operation:'create',scope:'session',text:localOnly}));
  assert.equal(outputs[0].status,'committed');
  assert.ok((await act('private')).plan.intentions.some(i=>i.text===localOnly && i.scope==='session'));
  const pub=await act('public',({plan})=>tool('viewPlan',{timeWindow:windowOf(plan)}),edit('suspend'));
  assert.ok(!JSON.stringify(pub.rounds).includes(localOnly));
  assert.ok(goalOf(pub.outputs[0])?.stateOnly);
  await check(2,'suspended');
  const back=await act('private',edit('resume'));
  assert.ok(back.plan.intentions.some(i=>i.text===localOnly));
  await check(3,'open');
});

for (const timed of [false,true]) for (const first of ['private','public']) test(`R17-22 B/C · ${first} ${timed?'有期限':'无期限'} 明确个人意愿可在另一会话改状态，不开放原会话`,async t=>{
  const {act,read}=await fixture(t,false);
  const other=first==='public'?'private':'public';
  const intention='想学手语';
  const created=await act(first,({plan})=>tool('rememberIntent',{operation:'create',scope:'personal',text:intention,
    ...(timed && {expiresAt:plan.observedAt+56})}),
    ()=>tool('rememberIntent',{operation:'create',scope:'session',text:localOnly}));
  assert.ok(created.outputs.every(o=>o.status==='committed'));
  const find=plan=>plan.intentions.find(i=>i.text===intention);
  const cross=await act(other);
  assert.ok(find(cross.plan)?.stateOnly);
  assert.ok(!JSON.stringify(cross.rounds).includes(localOnly));
  const edit=operation=>({plan})=>tool('rememberIntent',{operation,intentRef:find(plan).intentRef});
  assert.equal((await act(other,edit('suspend'))).outputs[0].state,'suspended');
  const back=await act(first,edit('resume'));
  assert.equal(back.outputs[0].state,'active');assert.ok(find(back.plan).goalRef);
  assert.deepEqual(read(`SELECT 1 FROM appointments`),[]);
  if (timed) assert.equal(find((await act(other)).plan),undefined);
});


for (const channel of ['public','private']) test(`R17-22 B · 32 项跨窗个人意愿不挤掉 ${channel} 原会话意愿，分页引用仍可用`,async t=>{
  const {act,read}=await fixture(t,false);
  const create=(scope,text)=>()=>tool('rememberIntent',{operation:'create',scope,text});
  await act(channel,create('session',localOnly));
  for (let i=0;i<4;i++) {
    const batch=await act(channel==='public'?'private':'public',...Array.from({length:8},(_,j)=>create('personal',`想法${8*i+j}`)));
    assert.ok(batch.outputs.every(r=>r.status==='committed'));
  }
  let timeWindow;
  const page=({plan},req)=>{
    if (timeWindow) return tool('viewPlan',{timeWindow,pageRef:result(req).nextPageRef});
    timeWindow=windowOf(plan);return tool('viewPlan',{timeWindow});
  };
  const {plan,outputs}=await act(channel,page,page,page);
  assert.ok(plan.partial);assert.ok(plan.intentions.some(i=>i.text===localOnly && i.goalRef));
  const all=outputs.flatMap(p=>p.intentions);
  assert.equal(new Set(all.map(i=>i.text)).size,34);
  assert.equal(all.filter(i=>i.stateOnly && !i.goalRef).length,33);
  const {outputs:edits}=await act(channel,({plan})=>tool('rememberIntent',{operation:'suspend',
    intentRef:plan.intentions.find(i=>i.text===localOnly).intentRef}));
  assert.equal(edits[0].state,'suspended');
  assert.deepEqual(read('SELECT 1 FROM appointments'),[]);
});
