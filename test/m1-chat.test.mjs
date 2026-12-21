import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,tool,data,result,sdk} from './ab-fixture.mjs';
import {legacyCallLimits,m11CallLimits,penguinCallLimits} from '../src/gate.mjs';

const count=(f,from)=>f.one(`SELECT count(*) n FROM ${from}`).n;
const ask=async(f,name='试试窗户')=>{
  await f.say(f.room,name);
  return f.pulse(false);
};
const letter=async f=>(await f.state()).messages.filter(m=>!m.sender && m.room===f.room).at(-1);
const windowRef=i=>data(i).scene.items.find(x=>x.name==='朝海的窗').itemRef;
const cabinetRef=i=>data(i).scene.items.find(x=>x.name==='木柜').itemRef;
const waterRef=i=>data(i).scene.items.find(x=>x.name==='饮水桶').itemRef;
async function kitchen(t,options={}) {
  const f=setup(t,options);
  f.room=(await f.add('reader')).people[0].session;
  f.reply.push(i=>tool('move',{destinationRef:data(i).scene.destinations.find(x=>x.name==='小厨房').destinationRef}));
  assert.equal(await ask(f,'去厨房'),'completed');
  assert.equal(result(f.requests.at(-1)).status,'committed');
  f.requests.length=0;
  return f;
}

const sixthTool=()=>tool('observe',{},'sixth');
for(const [kind,end,outcome,reply] of [
  ['text',()=>sdk.assistantText('有风。'),'completed','delivered'],
  ['tool',sixthTool,'failed','failed'],
  ['mixed',()=>[sdk.assistantText('不应投递'),sixthTool()],'failed','failed'],
  ['loss',()=>{throw Error('lost');},'NEEDS_ATTENTION','unknown'],
]) test(`UX01/02 S-DET · five tool calls, stale reference rejection, final ${kind}`,async t=>{
  const f=await kitchen(t,{callLimits:m11CallLimits});
  let ref,freshWindow,freshCabinet;
  f.reply.push(
    i=>tool('open',{targetRef:ref=windowRef(i)},'first'),
    ()=>tool('inspect',{targetRef:ref},'second'),
    ()=>tool('observe',{},'third'),
    i=>{
      const items=result(i).items;
      freshWindow=items.find(x=>x.name==='朝海的窗').itemRef;
      freshCabinet=items.find(x=>x.name==='木柜').itemRef;
      return tool('inspect',{targetRef:freshWindow},'fourth');
    },
    ()=>tool('open',{targetRef:freshCabinet},'fifth'),
    end,
  );
  const start=performance.now();
  const status=await ask(f),m=await letter(f),final=f.requests.at(-1);
  const elapsedMs=Math.round(performance.now()-start);
  const billing=f.one(`SELECT sum(actual) microUSD,sum(state='unknown') unconfirmed
    FROM gate_attempt WHERE seq>2`);
  assert.deepEqual({...billing},{microUSD:kind==='loss'?790:948,unconfirmed:Number(kind==='loss')});
  assert.equal(result(f.requests[1]).opened,true);
  assert.equal(result(f.requests[2]).status,'rejected');
  assert.equal(result(f.requests[3]).status,'observed');
  assert.equal(result(f.requests[4]).status,'inspected');
  assert.equal(result(f.requests[5]).opened,true);
  const totals=()=>[count(f,'gate_handoff')-2,count(f,'native_calls')-1,count(f,"facts WHERE kind='object.changed'"),count(f,`town_messages WHERE replyTo=${m.seq}`)];
  t.diagnostic(JSON.stringify({kind,tools:f.requests.map(i=>i.tools.length),inspect:result(final).status,status,totals:totals(),elapsedMs,billing}));
  assert.equal(status,outcome);
  assert.deepEqual(f.requests.map(i=>i.tools.length),[27,27,27,27,27,0]);
  assert.deepEqual(totals(),[6,5,2,kind==='text'?1:0]);
  assert.equal(f.requests.length,6);
  assert.deepEqual(final.tools,[]);
  assert.equal(sdk.buildUniConfig({...final,maxTokens:2048}).tools,undefined);
  assert.equal(sdk.groupHistoryToUniMessages(final.messages).length>1,true);
  assert.deepEqual(final.messages.filter(x=>x.payload.type==='tool_call_output').map(x=>x.payload.tool_call_id),['first','second','third','fourth','fifth']);
  assert.equal(m.feedback.read,true);
  assert.equal(m.feedback.reply,reply);
  assert.deepEqual(m.feedback.actions,[
    {status:'committed',label:'朝海的窗已打开'},
    {status:'committed',label:'木柜已打开'},
  ]);
  await f.restart();await f.pulse(false);
  assert.deepEqual((await letter(f)).feedback,m.feedback);
  assert.deepEqual(totals(),[6,5,2,kind==='text'?1:0]);
});

test('UX01/02 · M1 legacyCallLimits (2 tool calls / 3 turnAttempts) baseline reproduction',async t=>{
  const f=await kitchen(t,{callLimits:legacyCallLimits});
  let ref;
  f.reply.push(
    i=>tool('open',{targetRef:ref=windowRef(i)},'first'),
    ()=>tool('inspect',{targetRef:ref},'second'),
    ()=>sdk.assistantText('有风。'),
  );
  const status=await ask(f),m=await letter(f),final=f.requests.at(-1);
  assert.equal(status,'completed');
  assert.deepEqual(f.requests.map(i=>i.tools.length),[27,27,0]);
  assert.deepEqual(final.tools,[]);
  assert.deepEqual(final.messages.filter(x=>x.payload.type==='tool_call_output').map(x=>x.payload.tool_call_id),['first','second']);
  const billing=f.one(`SELECT sum(actual) microUSD FROM gate_attempt WHERE seq>2`);
  assert.equal(billing.microUSD,474);
  assert.deepEqual(m.feedback,{read:true,reply:'delivered',actions:[{status:'committed',label:'朝海的窗已打开'}]});
});

test('M1.1 vs M1 controlled comparison · 5-step embodied kitchen chain under identical persona, world and body state',async t=>{
  // 5-step embodied goal in kitchen:
  // 1) open window (朝海的窗)
  // 2) observe updated scene
  // 3) inspect window (verify opened=true)
  // 4) open cabinet (木柜)
  // 5) drink water (饮水桶)
  // + final reply

  // Case A: M1.1 (5 tool calls / 6 turnAttempts) completes all 5 steps in 1 turn.
  const f5=await kitchen(t,{callLimits:m11CallLimits});
  let freshWin5,freshCab5,freshWater5;
  f5.reply.push(
    i=>tool('open',{targetRef:windowRef(i)},'s1-open-win'),
    ()=>tool('observe',{},'s2-observe'),
    i=>{
      const items=result(i).items;
      freshWin5=items.find(x=>x.name==='朝海的窗').itemRef;
      freshCab5=items.find(x=>x.name==='木柜').itemRef;
      freshWater5=items.find(x=>x.name==='饮水桶').itemRef;
      return tool('inspect',{targetRef:freshWin5},'s3-inspect-win');
    },
    ()=>tool('open',{targetRef:freshCab5},'s4-open-cab'),
    ()=>tool('drink',{itemRef:freshWater5},'s5-drink'),
    ()=>sdk.assistantText('窗和木柜都打开了，水也喝过了。'),
  );
  assert.equal(await ask(f5,'打开窗和木柜并喝水'),'completed');
  const m5=await letter(f5);
  const singleTurn5={
    completedSteps:5,
    completionRate:5/5,
    userTurns:1,
    waitSeconds:0,
    attempts:f5.requests.length,
    microUSD:f5.one('SELECT sum(actual) n FROM gate_attempt WHERE seq>2').n,
    windowOpened:f5.one("SELECT opened FROM entity_containers WHERE entityId='casement'").opened,
    cabinetOpened:f5.one("SELECT opened FROM entity_containers WHERE entityId='cupboard'").opened,
    thirst:f5.one("SELECT thirst FROM mat_bodies WHERE personaId='reader'").thirst,
  };
  assert.deepEqual(singleTurn5,{
    completedSteps:5,
    completionRate:1,
    userTurns:1,
    waitSeconds:0,
    attempts:6,
    microUSD:948,
    windowOpened:1,
    cabinetOpened:1,
    thirst:300,
  });
  assert.deepEqual(m5.feedback.actions,[
    {status:'committed',label:'朝海的窗已打开'},
    {status:'committed',label:'木柜已打开'},
  ]);

  // Case B1: M1 legacy (2 tool calls / 3 turnAttempts) in a single turn only completes 2/5 steps (40%),
  // and requires 3 separate user chat turns (8 LLM attempts, 1264 microUSD) to finish all 5 steps.
  const f2Chat=await kitchen(t,{callLimits:legacyCallLimits});
  let freshWin2;
  f2Chat.reply.push(
    i=>tool('open',{targetRef:windowRef(i)},'s1-open-win'),
    ()=>tool('observe',{},'s2-observe'),
    i=>{
      freshWin2=result(i).items.find(x=>x.name==='朝海的窗').itemRef;
      return sdk.assistantText('先开了窗。');
    },
  );
  assert.equal(await ask(f2Chat,'打开窗和木柜并喝水'),'completed');
  const singleTurn2={
    completedSteps:2,
    completionRate:2/5,
    attemptsAfterTurn1:f2Chat.requests.length,
    microUSDAfterTurn1:f2Chat.one('SELECT sum(actual) n FROM gate_attempt WHERE seq>2').n,
    windowOpened:f2Chat.one("SELECT opened FROM entity_containers WHERE entityId='casement'").opened,
    cabinetOpened:f2Chat.one("SELECT opened FROM entity_containers WHERE entityId='cupboard'").opened,
    thirst:f2Chat.one("SELECT thirst FROM mat_bodies WHERE personaId='reader'").thirst,
  };
  assert.deepEqual(singleTurn2,{
    completedSteps:2,
    completionRate:0.4,
    attemptsAfterTurn1:3,
    microUSDAfterTurn1:474,
    windowOpened:1,
    cabinetOpened:0,
    thirst:1800,
  });
  // Turn 2: steps 3 & 4 (inspect window + open cabinet)
  f2Chat.reply.push(
    i=>tool('inspect',{targetRef:windowRef(i)},'s3-inspect-win'),
    i=>tool('open',{targetRef:cabinetRef(i)},'s4-open-cab'),
    ()=>sdk.assistantText('检查了窗户并打开了木柜。'),
  );
  assert.equal(await ask(f2Chat,'继续检查窗户并开木柜'),'completed');
  // Turn 3: step 5 (drink water)
  f2Chat.reply.push(
    i=>tool('drink',{itemRef:waterRef(i)},'s5-drink'),
    ()=>sdk.assistantText('喝完水了。'),
  );
  assert.equal(await ask(f2Chat,'再喝口水'),'completed');
  const multiTurn2Chat={
    completedSteps:5,
    userTurns:3,
    extraUserPrompts:2,
    attempts:f2Chat.requests.length,
    microUSD:f2Chat.one('SELECT sum(actual) n FROM gate_attempt WHERE seq>2').n,
  };
  assert.deepEqual(multiTurn2Chat,{
    completedSteps:5,
    userTurns:3,
    extraUserPrompts:2,
    attempts:8,
    microUSD:1264,
  });

  // Case B2: M1 legacy (2 tool calls) completing the remaining 3 steps via autonomous idle cycles
  // requires 2 idle intervals (3600s = 60 min wait) and 7 LLM attempts (1106 microUSD).
  const f2Idle=await kitchen(t,{callLimits:legacyCallLimits});
  await f2Idle.send('settings',{id:'reader',budget:1,leisure:1,limit:60,sharing:false,thinking:'high'});
  f2Idle.reply.push(
    i=>tool('open',{targetRef:windowRef(i)},'s1-open-win'),
    ()=>tool('observe',{},'s2-observe'),
    ()=>sdk.assistantText('先开了窗。'),
  );
  assert.equal(await ask(f2Idle,'打开窗和木柜并喝水'),'completed');
  f2Idle.wait(1801);
  f2Idle.reply.push(
    i=>tool('inspect',{targetRef:windowRef(i)},'s3-inspect-win'),
    i=>tool('open',{targetRef:cabinetRef(i)},'s4-open-cab'),
  );
  assert.equal(await f2Idle.pulse(),'completed');
  f2Idle.wait(1801);
  f2Idle.reply.push(
    i=>tool('drink',{itemRef:waterRef(i)},'s5-drink'),
    ()=>sdk.assistantText('喝完水。'),
  );
  assert.equal(await f2Idle.pulse(),'completed');
  const multiTurn2Idle={
    completedSteps:5,
    userTurns:1,
    idleCycles:2,
    waitSeconds:3602,
    attempts:f2Idle.requests.length,
    microUSD:f2Idle.one('SELECT sum(actual) n FROM gate_attempt WHERE seq>2').n,
  };
  assert.deepEqual(multiTurn2Idle,{
    completedSteps:5,
    userTurns:1,
    idleCycles:2,
    waitSeconds:3602,
    attempts:7,
    microUSD:1106,
  });
  t.diagnostic(JSON.stringify({singleTurn5,singleTurn2,multiTurn2Chat,multiTurn2Idle}));
});

test('M1.1 rootAttempts 6 vs 12 isolation · two public recipients and due reminder under 5-tool turns',async t=>{
  // Isolation Experiment 1: Public broadcast with 2 recipients, each using 5 tool calls + 1 reply (6 attempts).
  const runPublic=async rootAttempts=>{
    const f=setup(t,{callLimits:{...m11CallLimits,rootAttempts}});
    await f.add('reader');
    await f.add('peer');
    f.db.prepare("UPDATE chat_thread_state SET focusUntilMs=? WHERE room='public'").run(f.args.clock()+120000);
    await f.say('public','大家看看周围');
    f.reply.push(...Array.from({length:5},(_,k)=>()=>tool('observe',{},`r1-${k+1}`)),()=>sdk.assistantText('我是第一位。'));
    const firstOutcome=await f.pulse(false);
    f.wait(5);
    f.reply.push(...Array.from({length:5},(_,k)=>()=>tool('observe',{},`r2-${k+1}`)),()=>sdk.assistantText('我是第二位。'));
    const secondOutcome=await f.pulse(false);
    const publicReplies=count(f,"town_messages WHERE room='public' AND sender IS NOT NULL");
    const handoffs=count(f,'gate_handoff');
    const microUSD=f.one('SELECT coalesce(sum(actual),0) n FROM gate_attempt').n;
    return {f,firstOutcome,secondOutcome,publicReplies,handoffs,microUSD};
  };

  const pub6=await runPublic(6);
  assert.equal(pub6.firstOutcome,'completed');
  assert.equal(pub6.secondOutcome,'BUDGET_DENIED');
  assert.equal(pub6.publicReplies,1);
  assert.equal(pub6.handoffs,6);
  assert.equal(pub6.microUSD,948);

  const pub12=await runPublic(12);
  assert.equal(pub12.firstOutcome,'completed');
  assert.equal(pub12.secondOutcome,'completed');
  assert.equal(pub12.publicReplies,2);
  assert.equal(pub12.handoffs,12);
  assert.equal(pub12.microUSD,1896);

  // Isolation Experiment 2: Single chat turn using 5 tools (including scheduling a +120s reminder) + 1 reply,
  // then advancing to +120s when the reminder falls due under the same rootEventId.
  const runReminder=async rootAttempts=>{
    const f=setup(t,{callLimits:{...m11CallLimits,rootAttempts}});
    const {session}=(await f.add('reader')).people[0];
    await f.send('settings',{id:'reader',budget:2,leisure:2,limit:60,sharing:false,thinking:'high'});
    await f.say(session,'安排两分钟后的提醒并观察周围');
    f.reply.push(
      ()=>tool('rememberIntent',{operation:'create',text:'喝水提醒'},'t1'),
      i=>tool('changePlan',{
        operation:'add',
        planRef:data(i).plan.planRef,
        goalRef:result(i).intentRef,
        timeWindow:{startAt:data(i).scene.observedAt+120,endAt:data(i).scene.observedAt+300,timeZone:'UTC'},
      },'t2'),
      ()=>tool('observe',{},'t3'),
      ()=>tool('observe',{},'t4'),
      ()=>tool('observe',{},'t5'),
      ()=>sdk.assistantText('已安排提醒。'),
    );
    assert.equal(await f.pulse(false),'completed');
    assert.equal(count(f,'gate_handoff'),6);
    f.wait(120);
    // Due reminder turn uses 5 tool calls in background (5 attempts, no 6th narration) + 1 more text if chat
    f.reply.push(...Array.from({length:5},(_,k)=>()=>tool('observe',{},`due-${k+1}`)));
    await f.pulse();
    await f.pulse();
    const reconsiderOutcome=f.one('SELECT outcome FROM reconsider').outcome;
    const dueTurns=count(f,"turns JOIN stimuli USING(wakeId) WHERE contentRef='plan-due'");
    const handoffs=count(f,'gate_handoff');
    return {reconsiderOutcome,dueTurns,handoffs};
  };

  const rem6=await runReminder(6);
  assert.deepEqual(rem6,{reconsiderOutcome:'ROOT_LIMIT',dueTurns:0,handoffs:6});

  const rem12=await runReminder(12);
  assert.deepEqual(rem12,{reconsiderOutcome:'queued',dueTurns:1,handoffs:11});
  t.diagnostic(JSON.stringify({
    pub6:{firstOutcome:pub6.firstOutcome,secondOutcome:pub6.secondOutcome,publicReplies:pub6.publicReplies,handoffs:pub6.handoffs,microUSD:pub6.microUSD},
    pub12:{firstOutcome:pub12.firstOutcome,secondOutcome:pub12.secondOutcome,publicReplies:pub12.publicReplies,handoffs:pub12.handoffs,microUSD:pub12.microUSD},
    rem6,
    rem12,
  }));
});

test('UX01 · multi-call SDK batch counts reads and denials up to five, sixth returns TOOL_LIMIT with no orphaned call',async t=>{
  const f=await kitchen(t,{callLimits:m11CallLimits});
  f.reply.push(i=>[
    tool('inspect',{targetRef:windowRef(i)},'inspect-1'),
    tool('open',{targetRef:'missing-1'},'deny-2'),
    tool('observe',{},'observe-3'),
    tool('open',{targetRef:'missing-2'},'deny-4'),
    tool('inspect',{targetRef:cabinetRef(i)},'inspect-5'),
    tool('open',{targetRef:windowRef(i)},'overflow-6'),
  ]);
  assert.equal(await ask(f),'completed');
  assert.equal(f.requests.length,2);
  assert.deepEqual(f.requests[1].tools,[]);
  const outputs=f.requests[1].messages.filter(m=>m.payload.type==='tool_call_output');
  assert.deepEqual(outputs.map(m=>m.payload.tool_call_id),['inspect-1','deny-2','observe-3','deny-4','inspect-5','overflow-6']);
  assert.deepEqual(outputs.map(m=>JSON.parse(m.payload.output).status),['inspected','rejected','observed','rejected','inspected','rejected']);
  assert.equal(result(f.requests[1]).reasonCode,'TOOL_LIMIT');
  assert.equal(count(f,'native_calls'),6); // 1 from kitchen move + 5 from this turn
  assert.equal(count(f,"facts WHERE kind='object.changed'"),0);
  assert.deepEqual((await letter(f)).feedback.actions,[{status:'rejected'},{status:'rejected'}]);
});

test('UX01 · repeated call id returns the original receipt. Reusing an id in a malformed batch executes nothing',async t=>{
  const f=await kitchen(t,{callLimits:m11CallLimits});
  let first;
  f.reply.push(
    i=>first=tool('open',{targetRef:windowRef(i)},'repeat'),
    ()=>first,
    ()=>first,
    ()=>first,
    ()=>first,
  );
  assert.equal(await ask(f),'completed');
  assert.equal(f.requests.length,6);
  assert.deepEqual(result(f.requests[1]),result(f.requests[5]));
  assert.deepEqual(f.requests[5].tools,[]);
  assert.equal(count(f,"native_calls WHERE callId='repeat'"),1);
  assert.equal((await letter(f)).feedback.actions.length,1);
  f.reply.push(i=>[tool('close',{targetRef:windowRef(i)},'x'),tool('observe',{},'x')]);
  assert.equal(await ask(f),'failed');
  assert.equal(count(f,"native_calls WHERE callId='x'"),0);
  assert.equal(count(f,"facts WHERE kind='object.changed'"),1);
});

test('UX01 · an idle actor can use five calls without a paid narration or a letter',async t=>{
  const f=await kitchen(t,{callLimits:m11CallLimits});
  f.wait(1801);
  f.reply.push(
    i=>tool('open',{targetRef:windowRef(i)}),
    ()=>tool('observe'),
    i=>tool('inspect',{targetRef:result(i).items.find(x=>x.name==='朝海的窗').itemRef}),
    i=>tool('open',{targetRef:cabinetRef(i)}),
    ()=>tool('observe'),
  );
  assert.equal(await f.pulse(),'completed');
  assert.equal(f.requests.length,5);
  assert.equal(count(f,'gate_handoff'),7);
  assert.equal(count(f,'town_messages'),2);
  assert.equal(count(f,"facts WHERE kind='object.changed'"),2);
  assert.equal(result({messages:f.outputs}).status,'observed');
  assert.equal(count(f,'town_channel_outbox'),0);
});

test('UX02 · text, explicit decline, whitespace, rejection and accepted activity have distinct proof',async t=>{
  const f=await kitchen(t);
  for(const [end,reply] of [[()=>sdk.assistantText('窗开了'),'delivered'],[()=>tool('declineReply'),'declined'],
    [()=>sdk.assistantText('   '),'silent'],[()=>sdk.assistantText('x'.repeat(8193)),'failed']]) {
    f.reply.push(end);await ask(f);
    assert.deepEqual((await letter(f)).feedback,{read:true,reply,actions:[]});
  }
  assert.equal(count(f,"facts WHERE kind='object.changed'"),0);
  assert.equal(count(f,'town_messages WHERE sender IS NOT NULL'),2);
  f.reply.push(()=>tool('rest',{duration:60}));
  assert.equal(await ask(f),'completed');
  assert.deepEqual((await letter(f)).feedback.actions,[{status:'accepted',label:'持续活动已受理'}]);
  f.wait(70);await f.pulse(false);
  assert.equal((await letter(f)).feedback.actions[0].status,'accepted');
});

test('UX02 · the public floor at commit and at read, original scope and generation all bound disclosure',async t=>{
  const f=await kitchen(t);
  const open=()=>f.reply.push(i=>tool('open',{targetRef:windowRef(i)}));
  const actions=async()=> (await letter(f)).feedback.actions;
  const exec=sql=>f.db.exec(sql);
  open();await ask(f);
  assert.equal((await actions()).length,1);
  const before=count(f,'gate_attempt');
  const check=async(sql,restore)=>{
    exec(sql);
    assert.deepEqual(await actions(),[],sql);
    exec(restore);
    assert.equal((await actions()).length,1,restore);
  };
  await check("UPDATE world_entities SET owner='reader' WHERE id='casement'","UPDATE world_entities SET owner=NULL WHERE id='casement'");
  await check('UPDATE mat_lights SET lit=0','UPDATE mat_lights SET lit=1');
  await check('UPDATE social_actor_state SET occluded=1','UPDATE social_actor_state SET occluded=0');
  for (const key of ['permissionVersion','runtimeGeneration']) {
    await check(`UPDATE people SET ${key}=${key}+1`,`UPDATE people SET ${key}=${key}-1`);
  }
  for(const table of ['scope_proof','town_action_views','world_effects']) {
    const col=table==='world_effects'?'evidence_id':'proof';
    await check(`UPDATE ${table} SET ${col}='x'||${col}`,`UPDATE ${table} SET ${col}=substr(${col},2)`);
  }
  assert.equal(count(f,'gate_attempt'),before);
  f.reply.push(i=>tool('close',{targetRef:windowRef(i)}));await ask(f);
  exec("UPDATE world_entities SET owner='reader' WHERE id='casement'");
  open();await ask(f);
  assert.equal(result(f.requests.at(-1)).opened,true);
  exec("UPDATE world_entities SET owner=NULL WHERE id='casement'");
  await f.restart();assert.deepEqual(await actions(),[]);
  await f.send('session',{id:'reader'});
  const archive=(await f.call('history',{room:f.room,before:0})).messages;
  assert.ok(archive.filter(m=>!m.sender).every(m=>!m.feedback.actions.length));
});

test('UX02 · interruption between world commit and native completion leaves a separately verifiable action',async t=>{
  const f=await kitchen(t);
  f.db.exec(`CREATE TRIGGER cut_after_commit BEFORE UPDATE OF state ON native_calls WHEN NEW.state='returned'
    BEGIN SELECT RAISE(ABORT,'synthetic interruption'); END`);
  f.reply.push(i=>tool('open',{targetRef:windowRef(i)},'original'));
  assert.equal(await ask(f),'NEEDS_ATTENTION');
  f.db.exec('DROP TRIGGER cut_after_commit');
  const feedback={read:true,reply:'unknown',actions:[{status:'committed',label:'朝海的窗已打开'}]};
  assert.deepEqual((await letter(f)).feedback,feedback);
  for(let i=0;i<3;i++) {
    await f.restart();await f.pulse(false);
    assert.deepEqual((await letter(f)).feedback,feedback);
    assert.equal(count(f,"facts WHERE kind='object.changed'"),1);
    assert.equal(count(f,'gate_handoff'),3);
    assert.equal(count(f,'town_messages'),3);
  }
  const n=f.one("SELECT state,receiptId FROM native_calls WHERE callId='original'");
  assert.equal(n.state,'NEEDS_ATTENTION');assert.equal(n.receiptId,null);
  f.db.exec("UPDATE native_calls SET receiptId='conflicting' WHERE callId='original'");
  assert.deepEqual((await letter(f)).feedback.actions,[]);
});

for(const cap of ['limit','monthlyLimit','sharedLimit']) test(`UX01 · a known final ${cap} allows only expression after restart`,async t=>{
  const f=setup(t,{budgetMode:'enforced'});
  f.room=(await f.add('reader')).people[0].session;
  await f.send('budget',{id:'reader',limit:30,budget:1,leisure:1,monthlyLimit:60,monthlyBudget:10,monthlyLeisure:10,
    enabled:true,hardBudget:true,rate:7.25,taskBudget:null,sharedBudget:null,sharedLimit:null,[cap]:3});
  f.reply.push(i=>tool('move',{destinationRef:data(i).scene.destinations.find(x=>x.name==='小厨房').destinationRef}));
  assert.equal(await ask(f),'completed');
  await f.restart();
  f.reply.push(i=>tool('open',{targetRef:windowRef(i)}));
  assert.equal(await ask(f),'failed');
  assert.deepEqual(f.requests[2].tools,[]);
  assert.equal(await ask(f),'BUDGET_DENIED');
  assert.equal(count(f,'gate_handoff'),3);
  assert.equal(count(f,"facts WHERE kind='object.changed'"),0);
  assert.deepEqual((await letter(f)).feedback,{read:false,reply:'limited',actions:[]});
});
