import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {digest} from '../src/runtime.mjs';
import {sdk,tool,result} from './ab-fixture.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';

// R17-17 / S-DET. Real I01–I06, personal projection and both I04 ledgers.
// Freeze the second attempt on either side of the final SDK permit. The first
// choice is already committed; a lost or stale continuation cannot undo it.
const cases=[
  {name:'current, replay stale reference',end:'silent',applied:true,sent:5},
  {name:'cap before permit',end:'BUDGET_DENIED',before:true,cut:true,sent:1},
  {name:'cap after permit',end:'BUDGET_DENIED',applied:true,cut:true},
  {name:'revoked',end:'STALE_VERSION',revoke:true},
  // Expired generation is a failed call, not a decision or a budget refusal.
  {name:'attempt deadline passed',end:'failed',delay:31},
  {name:'lease expired',end:'NEEDS_ATTENTION',delay:61},
  {name:'revoked and expired',end:'STALE_VERSION',revoke:true,delay:61},
  {name:'late native callback',end:'STALE_VERSION',callback:true,revoke:true,delay:61},
  {name:'lost after permit',end:'NEEDS_ATTENTION',lost:true},
];
for (const scenario of cases) test(`R17-17 · personal intent, concurrent delivery and reopens: ${scenario.name}`,async t=>{
  const {before,cut,revoke,delay,callback,lost,applied,end,sent=2}=scenario;
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const requests=[],received=[],outputs=[];
  // Hold I05 itself in one case: the second result was metered and eligible,
  // but the world must check the lease again when the SDK actually dispatches.
  class DelayedSession extends sdk.Session {
    constructor(options) {
      const {environment}=options;
      super({...options,environment:{...environment,async *executeTool(event){
        if (event.toolCall.payload.tool_call_id==='pause') {entered.resolve();await release.promise;}
        yield* environment.executeTool(event);
      }}});
    }
  }
  const f=await universeFixture(t,{sdk:{...sdk,Session:callback?DelayedSession:sdk.Session,toolCallOutput(args){
    const event=sdk.toolCallOutput(args);outputs.push(event.payload);return event;
  }},async generate({wire,permit,attemptId,maxRetries,fallback}) {
    const input=JSON.parse(wire),bytes=Buffer.byteLength(wire);
    const round=requests.push({attemptId,input,bytes,maxRetries,fallback});
    if (round===2 && before) {entered.resolve();await release.promise;}
    if (!permit(bytes)) throw Error('not submitted');
    received.push(attemptId);
    if (round===2 && !before && !callback) {entered.resolve();await release.promise;}
    if (round===2 && lost) throw Error('reply lost');
    const value=round===1 ? tool('rememberIntent',{operation:'create',scope:'personal',text:'练习画云'},'create')
      : round===2 ? tool('rememberIntent',{operation:'suspend',intentRef:result(input).intentRef},'pause')
      : round===3 || round===4 ? tool('rememberIntent',{operation:'withdraw',intentRef:result(requests[1].input).intentRef},'obsolete')
      : sdk.assistantText('');
    return {inputUnits:1000,outputUnits:52,value:[value]};
  }},Date.UTC(2026,1,1,23,58));
  await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  let [w]=await f.list();
  const {worldInstanceId}=w;
  const local=(q,...args)=>f.read(w,q,...args),global=q=>f.read(null,q);
  await f.add(w,'bob');await f.add(w,'alice');
  const side=()=>local(`SELECT p.*,t.session,t.version FROM people p JOIN town_people t ON t.id=p.personaId WHERE p.personaId='bob'`);
  const untouched=side();assert.equal(untouched.length,1);
  const state=await f.state(w);assert.equal(state.budgetMode,'observe');
  const letter={version:state.version,room:state.people.find(p=>p.id==='alice').session,requestId:randomUUID(),mention:null,text:'近来如何？'};
  const submit=()=>f.req('message',w,letter);
  const [first,again]=await Promise.all([submit(),submit()]);
  assert.ok(first.receiptId);assert.equal(again.receiptId,first.receiptId);
  const run=f.pulse(1);
  let race;
  try {
    await Promise.race([entered.promise,run.then(()=>assert.fail('missing second attempt'))]);
    race=f.pulse(0);
    assert.equal((await submit()).receiptId,first.receiptId);
    await f.req('message',w,{...letter,text:'不同内容'},409);
    assert.deepEqual(local('SELECT state FROM gate_attempt ORDER BY seq').map(a=>a.state),['settled',callback?'settled':'possible']);
    assert.equal(received.length,before?1:2);
    assert.equal(local('SELECT * FROM gate_handoff').length,received.length);
    const pending=global('SELECT * FROM universe_attempts').find(a=>a.attemptId===requests[1].attemptId);
    assert.equal(pending.state,callback?'settled':before?'reserved':'possible');
    assert.equal((await f.req('app/budget')).pending,callback?0:pending.worst/1e6);
    if (cut) await f.req('app/budget',null,{version:0,dayCap:0});
    if (revoke) {
      await f.req('settings',w,{version:(await f.state(w)).version,id:'alice',thinking:'high',sharing:false});
      assert.equal(local('SELECT state FROM turns')[0].state,'STALE_VERSION');
    }
    if (delay) f.advance(delay);
  } finally {release.resolve();await Promise.all([run,race]);}
  await f.pulse(1); // retire an expired writer, never resume its model session
  const turns=local('SELECT * FROM turns');
  assert.equal(turns.length,1);
  const [{turnId,rootEventId,wakeId,personaId,state:terminal}]=turns;
  assert.deepEqual([personaId,terminal],['alice',end]);
  const sources=local(`SELECT s.*,c.commitRef,c.turnId,m.seq FROM stimuli s JOIN consumption c USING(wakeId)
    JOIN town_inputs i USING(turnId) JOIN town_messages m USING(seq)`);
  assert.equal(sources.length,1);
  const [source]=sources;
  assert.ok(source.commitRef);
  assert.equal(rootEventId,digest(['town-message',local('SELECT database_id FROM ema_store')[0].database_id,source.seq]));
  assert.deepEqual([source.wakeId,source.confirmed,source.turnId],[wakeId,1,turnId]);
  assert.equal(source.sourceKey,digest(['inbox','ema-town','local',letter.room,digest([source.seq,personaId])]));
  const [{soulId}]=local('SELECT soulId FROM town_presence WHERE personaId=?',personaId);
  const attempts=local('SELECT * FROM gate_attempt ORDER BY seq');
  const registry=global('SELECT * FROM universe_attempts');
  assert.equal(received.length,sent);
  assert.equal(requests.length,sent+Number(!!before));
  assert.equal(attempts.length,sent+Number(!!cut));
  assert.equal(registry.length,requests.length); // post-permit cut blocks #3 before registry admission
  assert.deepEqual(local('SELECT id FROM gate_handoff ORDER BY rowid').map(r=>r.id),received);
  assert.equal(turns[0].expiresAt-attempts[0].opened,60000);
  const spending=local('SELECT * FROM town_spending ORDER BY rowid');
  assert.deepEqual(spending.map(s=>[s.attemptId,s.source,s.persona,s.kind]),attempts.map(a=>[a.id,rootEventId,personaId,'base']));
  const price=(input,output)=>Math.ceil(input*142857/1e6)+Math.ceil(output*285714/1e6);
  const fee=price(1000,52);
  for (const [i,a] of attempts.entries()) {
    const round=i+1;
    assert.deepEqual([a.task,a.root,a.persona,a.request_key,a.round,a.ordinal,a.kind],
      [digest([turnId]),digest([rootEventId]),digest([personaId]),digest([`decision:${round}`]),round,round,'text']);
    assert.equal(a.binding,digest([worldInstanceId,personaId,turnId,rootEventId,turns[0].leaseId,
      source.runtimeGeneration,source.permissionVersion,turns[0].expiresAt]));
    assert.equal(a.deadline,Math.min(turns[0].expiresAt,a.opened+30000));
    const expected=round>sent?['released',0,'unsent',null]:lost && round===2?['unknown',0,'NEEDS_ATTENTION',null]:
      (delay || revoke) && !callback && round===2?['settled',0,'stale',fee]:['settled',1,null,fee];
    assert.deepEqual([a.state,a.eligible,a.reason,a.actual],expected);
    if (i>=requests.length) continue;
    const r=requests[i],g=registry.find(x=>x.attemptId===a.id);
    assert.deepEqual([r.attemptId,r.input.sessionId,r.maxRetries,r.fallback],[a.id,turnId,0,false]);
    assert.equal(a.worst,price(r.bytes+1024,2048));
    assert.deepEqual([g.subjectKey,g.requestKey,g.state,g.worst,g.actual,g.bucket],
      [soulId,digest([worldInstanceId,a.task,a.request_key]),a.state,a.worst,a.actual,a.bucket]);
  }
  const budget=await f.req('app/budget');
  assert.equal(budget.spent,fee*(sent-Number(!!lost))/1e6);
  assert.equal(budget.pending,lost?attempts[1].worst/1e6:0);
  assert.equal(budget.dayCap,cut?0:null);
  t.diagnostic(`received=${sent}, settled=${budget.spent*1e6} µUSD, held=${budget.pending*1e6} µUSD`);

  const calls=local(`SELECT n.*,w.business_key,w.origin,w.response FROM native_calls n JOIN world_calls w
    ON w.receipt_id=n.receiptId AND w.payload_digest=n.digest ORDER BY n.rowid`);
  const names=applied?(cut?['create','pause']:['create','pause','obsolete']):['create'];
  assert.deepEqual(calls.map(c=>c.callId),names);
  assert.equal(local('SELECT count(*) n FROM native_calls')[0].n,names.length);
  for (const [i,c] of calls.entries()) {
    const {callId}=c,receipt=JSON.parse(c.response),origin=JSON.parse(c.origin);
    assert.equal(c.business_key,digest([worldInstanceId,personaId,turnId,callId]));
    assert.deepEqual([c.state,c.attemptId,origin.attemptId,origin.turnId,origin.callId,origin.personaId,origin.name],
      ['returned',received[i],received[i],turnId,callId,personaId,'rememberIntent']);
    assert.deepEqual([origin.runtimeGeneration,origin.permissionVersion,origin.rootEventId],
      [source.runtimeGeneration,source.permissionVersion,rootEventId]);
    assert.ok(requests[i].input.tools.some(d=>d.name===origin.name));
    assert.equal(receipt.outcome,i===2?'rejected':'committed');
    if (i===2) assert.deepEqual([receipt.reasonCode,receipt.eventIds,receipt.evidenceIds],['NOT_AVAILABLE',[],[]]);
    assert.equal(outputs[i].tool_call_id,callId);
    assert.deepEqual(JSON.parse(outputs[i].output),receipt.visible);
    if (requests[i+1]) assert.deepEqual(result(requests[i+1].input),receipt.visible);
  }
  if (applied && !cut) {
    // Same turn + call ID + old reference: return the identical negative result
    // to the SDK. The new inference is billable, the command is not repeated.
    assert.deepEqual(outputs[3],outputs[2]);
    assert.deepEqual(result(requests[4].input),JSON.parse(outputs[2].output));
  }
  assert.equal(outputs.length,calls.length+Number(!!callback)+Number(!!applied && !cut));
  if (callback) {
    assert.equal(outputs.at(-1).tool_call_id,'pause');
    assert.deepEqual(JSON.parse(outputs.at(-1).output),{status:'rejected',reasonCode:'FORBIDDEN'});
  }
  const revisions=applied?2:1;
  const intents=local('SELECT * FROM intentions');assert.equal(intents.length,1);
  const [intent]=intents;
  assert.deepEqual([intent.personaId,intent.revision,intent.active,intent.receiptId],[personaId,revisions,revisions,calls[revisions-1].receiptId]);
  const goals=global(`SELECT e.soulId,e.sourceId,r.revision,r.parent,r.body,g.owner,g.public FROM memory_entries e
    JOIN memory_revisions r USING(soulId,memoryId) JOIN memory_grants g ON g.soulId=r.soulId AND g.memoryId=r.memoryId AND g.revision=r.revision
    WHERE e.category='goal' ORDER BY r.revision`);
  assert.deepEqual(goals.map(g=>[g.soulId,g.sourceId,g.revision,g.parent,g.owner,g.public]),
    calls.slice(0,revisions).map((_,i)=>[soulId,intent.intentId,i+1,i||null,0,0]));
  const current=JSON.parse(goals.at(-1).body);
  assert.deepEqual([current.status,current.choice.receiptId],[applied?'suspended':'open',intent.receiptId]);
  const delivered=local(`SELECT f.streamSeq,f.receiptId,o.recipientRef,o.state,i.filtered FROM facts f LEFT JOIN outbox o USING(eventId)
    LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose) WHERE f.kind='intent.changed' ORDER BY f.streamSeq`);
  assert.deepEqual(delivered.map(d=>Object.values(d)),calls.slice(0,revisions).map((c,i)=>[i+1,c.receiptId,personaId,'confirmed',0]));

  // Only the current day's view rolls over. Earlier unknown charges stay held
  // in the original bucket. A host clock rollback cannot reopen that bucket.
  const snapshot=()=>digest([
    ...['stimuli','consumption','turns','native_calls','intentions','town_messages','town_inputs','gate_attempt','gate_handoff','town_spending']
      .map(table=>local(`SELECT * FROM ${table} ORDER BY rowid`)),
    local("SELECT * FROM facts WHERE kind='intent.changed' ORDER BY seq"),
    local("SELECT i.* FROM inbox i JOIN facts f USING(eventId) WHERE f.kind='intent.changed' ORDER BY f.seq"),
    local('SELECT * FROM world_calls WHERE receipt_id IN (SELECT receiptId FROM native_calls) ORDER BY rowid'),
    global('SELECT * FROM universe_attempts ORDER BY attemptId'),
    global("SELECT * FROM memory_entries WHERE category='goal' ORDER BY memoryId"),
    global("SELECT r.* FROM memory_revisions r JOIN memory_entries e USING(soulId,memoryId) WHERE category='goal' ORDER BY revision"),
  ]);
  assert.deepEqual(side(),untouched);
  const saved=snapshot();
  let reset;
  for (const seconds of [0,150,-180]) {
    await f.close();f.advance(seconds);await f.boot();[w]=await f.list();
    assert.equal((await submit()).receiptId,first.receiptId);
    await f.pulse(0);
    assert.equal(snapshot(),saved);
    assert.deepEqual(side(),untouched);
    assert.equal(local('SELECT * FROM town_messages').length,1);
    for (const table of ['town_channel_outbox','town_moments','appointments','commitment_effects']) assert.equal(local(`SELECT 1 FROM ${table}`).length,0,table);
    assert.equal(received.length,sent);assert.equal(requests.length,registry.length);
    const view=await f.req('app/budget');
    if (seconds===0) assert.deepEqual([view.spent,view.pending],[budget.spent,budget.pending]);
    else {
      reset??=view.resetAt;
      assert.ok(reset>budget.resetAt);
      assert.deepEqual([view.resetAt,view.spent,view.pending,view.priorPending?.amount??0],[reset,0,0,budget.pending]);
    }
  }
});

// A single response may contain multiple native calls. The final communication
// slot is not a thirteenth personal write or an unmetered inference.
test('R17-17 · a full intent batch leaves only communication, not another goal',async t=>{
  const offered=[],outputs=[];
  const f=await universeFixture(t,{sdk:{...sdk,toolCallOutput(args){
    outputs.push([args.toolCallId,JSON.parse(args.output)]);return sdk.toolCallOutput(args);
  }},async generate({wire,permit}) {
    if (!permit(Buffer.byteLength(wire))) throw Error('not submitted');
    const round=offered.push(JSON.parse(wire).tools.map(d=>d.name).sort());
    const value=round===1 ? Array.from({length:13},(_,i)=>tool('rememberIntent',
      {operation:'create',scope:'personal',text:`练习画云${i}`},`goal-${i}`)) : [tool('declineReply',{},'silent')];
    return {inputUnits:2000,outputUnits:1500,value};
  }});
  await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [w]=await f.list();await f.add(w,'alice');
  const {version,people}=await f.state(w);
  await f.req('message',w,{room:people[0].session,mention:null,version,text:'近来如何？'});
  await f.pulse(1);
  assert.equal(offered.length,2);assert.ok(offered[0].includes('rememberIntent'));
  assert.deepEqual(offered[1],['declineReply','sendChat']);
  assert.equal(outputs.length,14);
  assert.ok(outputs.slice(0,12).every(([,v])=>v.status==='committed'));
  assert.deepEqual(outputs[12],['goal-12',{status:'rejected',reasonCode:'TOOL_LIMIT',reasonHint:'本轮工具次数已用完。'}]);
  assert.deepEqual([outputs[13][0],outputs[13][1].status],['silent','silent']);
  assert.equal(f.read(w,"SELECT 1 FROM native_calls WHERE state='returned'").length,13);
  assert.equal(f.read(null,"SELECT 1 FROM memory_entries WHERE category='goal'").length,12);
  assert.equal(f.read(w,'SELECT 1 FROM town_messages WHERE sender IS NOT NULL').length,0);
  assert.equal(f.read(w,"SELECT 1 FROM gate_attempt JOIN gate_handoff USING(id) WHERE state='settled'").length,2);
});
