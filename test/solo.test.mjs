import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempSync,rmSync} from 'node:fs';
import {openSolo} from '../src/solo.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with {type:'json'};
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
const sdk=await import(join(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'),'node_modules/@prismshadow/penguin-core/dist/index.js'));
const settings={enabled:true,autonomy:false,thinking:'high'};
function setup(t,options={}) {
  const dir=mkdtempSync(join(tmpdir(),'friends-test-'));
  const pair=randomUUID(), headers={'x-ema-pair':pair};
  let time=Date.now();
  const requests=[];
  const replies=[];
  const args={file:join(dir,'world.sqlite'),pair,projectId:'demo',card,world,sdk,clock:()=>time,automatic:false,
    async generate({wire,permit}) {
      assert.ok(permit(Buffer.byteLength(wire)));
      assert.equal(permit(1),false);
      const input=JSON.parse(wire);
      requests.push(input);
      const fn=replies.shift();
      const record=fn?await fn(input):sdk.assistantText('收到啦。');
      return {value:[record],inputUnits:1000,outputUnits:52};
    },...options};
  let app=openSolo(args);
  const get=async()=>{const r=await app.handle({method:'GET',path:'/state',headers});assert.equal(r.status,200);return r.body;};
  const post=async(path,params,expect=200)=>{
    const res=await app.handle({method:'POST',headers,path,body:{requestId:randomUUID(),version:(await get()).version,...params}});
    assert.equal(res.status,expect,JSON.stringify(res.body));return res.body;
  };
  const pulse=()=>app.pulse();
  const close=()=>app.close();
  t.after(async()=>{await close();rmSync(dir,{recursive:true,force:true});});
  return {get,post,pulse,requests,replies,elapse:n=>time+=n*1000,args,headers,
    unpaired:()=>app.handle({method:'GET',path:'/state'}),restart:async()=>{await close();app=openSolo(args);}};
}
const data=i=>JSON.parse(i.systemPrompt.split('\n').at(-1));
const call=(name,args)=>sdk.toolCall({name,arguments:JSON.stringify(args),toolCallId:randomUUID()});

test('solo private message, native reading, durable timeline and no inference on read or reboot',async t=>{
  const f=setup(t);
  assert.equal((await f.unpaired()).status,401);
  const first=await f.post('/start',settings);
  assert.equal(first.scene.place,'海边小屋 · 书房');assert.equal(first.activity,null);
  assert.deepEqual(first.memories,[]);assert.deepEqual(first.plans,[]);
  const msg={requestId:randomUUID(),text:'想一起看看书吗？',version:1};
  await f.post('/message',{...msg,personaId:'other'},400);
  const accepted=await f.post('/message',msg);
  assert.equal(accepted.messages[0].outcome,'queued');
  assert.deepEqual(await f.post('/message',msg),accepted);
  await f.post('/message',{...msg,text:'go'},409);
  let ack;
  f.replies.push(i=>call('read',{itemRef:data(i).scene.items.find(x=>x.uses?.includes('read')).itemRef}),i=>{
    ack=i.messages.at(-1).payload;
    return sdk.assistantText('好呀。');
  });
  assert.equal(await f.pulse(),'completed');
  assert.equal(f.requests[0].messages.at(-1).payload.text,msg.text);
  assert.equal(f.requests[0].thinking,'high');assert.match(f.requests[0].systemPrompt,/亚托莉/);
  assert.equal(ack.type,'tool_call_output');assert.equal(JSON.parse(ack.output).status,'accepted');
  assert.equal(f.requests[1].messages.at(-2).payload.tool_call_id,ack.tool_call_id);
  const begun=await f.get();assert.equal(begun.messages[0].reply,'好呀。');assert.equal(begun.activity.progress,0);
  assert.equal(begun.usage.attempts,2);assert.equal(begun.usage.spent,0.000316);
  await f.restart();assert.deepEqual(await f.get(),begun);
  f.elapse(61);assert.deepEqual(await f.get(),begun);await f.pulse();
  const page=await f.get();assert.match(page.activity.text,/礁石/);assert.equal(page.memories.length,2);
  assert.equal(f.requests.length,2);
  await f.post('/message',{text:'现在呢？'});await f.pulse();
  assert.equal(data(f.requests.at(-1)).prior[0].reply,'好呀。');
  assert.doesNotMatch(JSON.stringify(page),/leaseId|turnId|intentRef|systemPrompt|scope_proof|itemRef|activityRef/);
});

test('solo native plan survives reopen and settles once, expression has no authority',async t=>{
  const f=setup(t);await f.post('/start',settings);
  await f.post('/message',{text:'换个房间吧'});
  f.replies.push(()=>sdk.assistantText('{"name":"move"}'));
  await f.pulse();assert.equal((await f.get()).memories.length,0);
  await f.post('/message',{text:'晚点呢'});
  f.replies.push(i=>{
    const {plan,scene}=data(i);
    return call('changePlan',{planRef:plan.planRef,operation:'add',goalRef:scene.destinations.find(d=>d.name==='海景露台').destinationRef,
      timeWindow:{startAt:scene.observedAt+60,endAt:scene.observedAt+300,timeZone:'UTC'}});
  });
  assert.equal(await f.pulse(),'completed');assert.equal((await f.get()).plans[0].state,'scheduled');
  await f.restart();f.elapse(65);await f.pulse();await f.pulse();
  const state=await f.get();assert.equal(state.scene.place,'海景露台');assert.equal(state.plans[0].state,'completed');
  assert.equal(state.memories.length,1);assert.equal(f.requests.length,3);
});

test('autonomous decision has independent scope, no mailbox access, no replay of downtime',async t=>{
  const f=setup(t);await f.post('/start',{...settings,autonomy:true});
  await f.post('/message',{text:'私密标记'});await f.pulse();
  f.elapse(7*86400);await f.restart();await f.pulse();assert.equal(f.requests.length,1);
  f.elapse(31);await f.pulse();await f.pulse();assert.equal(f.requests.length,2);
  assert.equal(f.requests[1].thinking,'low');assert.doesNotMatch(JSON.stringify(f.requests[1]),/私密标记/);
  const state=await f.get();assert.equal(state.messages.length,1);assert.equal(state.lastDecision.outcome,'completed');
  await f.post('/settings',{...settings,enabled:false});f.elapse(3600);await f.pulse();assert.equal(f.requests.length,2);
});

test('settings fence an in-flight reply without refunding its meter',async t=>{
  const f=setup(t);await f.post('/start',settings);await f.post('/message',{text:'看书'});
  const entered=Promise.withResolvers(), wait=Promise.withResolvers();
  f.replies.push(async i=>{entered.resolve();await wait.promise;return call('move',{destinationRef:data(i).scene.destinations[0].destinationRef});});
  const running=f.pulse();await entered.promise;await f.post('/settings',{...settings,enabled:false});
  wait.resolve();await running;
  const state=await f.get();assert.equal(state.messages[0].outcome,'STALE_VERSION');assert.equal(state.memories.length,0);
  assert.equal(state.usage.attempts,1);assert.ok(state.usage.spent>0);
});

test('a due reminder survives boot protection and yields to a new letter',async t=>{
  const f=setup(t);await f.post('/start',{...settings,autonomy:true});
  await f.post('/message',{text:'稍后想一下？'});
  f.replies.push(()=>call('rememberIntent',{operation:'create',text:'看看窗外'}),i=>{
    const {plan,scene}=data(i);
    return call('changePlan',{operation:'add',planRef:plan.planRef,
      goalRef:JSON.parse(i.messages.at(-1).payload.output).intentRef,
      timeWindow:{startAt:scene.observedAt+45,endAt:scene.observedAt+220,timeZone:'UTC'}});
  });
  await f.pulse();f.elapse(46);await f.restart();await f.pulse();await f.pulse();
  assert.equal((await f.get()).plans[0].state,'due');
  await f.post('/message',{text:'打招呼'});await f.pulse();
  assert.equal(f.requests.at(-1).messages[0].payload.text,'打招呼');
  f.elapse(31);await f.pulse();
  assert.match(f.requests.at(-1).messages[0].payload.text,/看看窗外/);
  assert.equal(f.requests.at(-1).thinking,'low');
  assert.equal((await f.get()).messages.length,2);
  await f.pulse();assert.equal(f.requests.length,5);
});

test('no new decision after an uncertain transmission, including after restart',async t=>{
  const f=setup(t);await f.post('/start',settings);
  f.replies.push(()=>{throw Error('lost');});
  await f.post('/message',{text:'问候'});await f.pulse();await f.restart();
  await f.post('/message',{text:'再聊聊'},503);await f.pulse();
  const state=await f.get();assert.equal(f.requests.length,1);
  assert.equal(state.usage.unknown,1);assert.equal(state.usage.reserved,0.143443);
  assert.equal(state.messages[0].outcome,'NEEDS_ATTENTION');
  assert.equal(state.messages.length,1);
});

test('a suspended turn cannot gain a final transport permit after SDK setup',async t=>{
  const entered=Promise.withResolvers(),wait=Promise.withResolvers();
  let sent=false;
  const f=setup(t,{generate:async ({permit})=>{
    entered.resolve();await wait.promise;sent=permit(40);throw Object.assign(Error('cancelled'),{unsent:true});
  }});
  await f.post('/start',settings);await f.post('/message',{text:'你好'});
  const running=f.pulse();await entered.promise;await f.post('/settings',{...settings,enabled:false});
  wait.resolve();await running;
  assert.equal(sent,false);const {usage}=await f.get();assert.equal(usage.attempts,0);assert.equal(usage.unknown,0);
});

test('a due reminder still executes during cooldown after an earlier autonomous decision',async t=>{
  const f=setup(t);await f.post('/start',{...settings,autonomy:true});
  f.elapse(1801);await f.pulse();
  assert.equal(f.requests.length,1);
  assert.equal((await f.get()).lastDecision.outcome,'completed');
  await f.post('/message',{text:'等会儿提醒我'});
  f.replies.push(()=>call('rememberIntent',{operation:'create',text:'看看潮汐'}),i=>{
    const {plan,scene}=data(i);
    return call('changePlan',{operation:'add',planRef:plan.planRef,
      goalRef:JSON.parse(i.messages.at(-1).payload.output).intentRef,
      timeWindow:{startAt:scene.observedAt+60,endAt:scene.observedAt+240,timeZone:'UTC'}});
  });
  await f.pulse();
  f.elapse(65);
  await f.pulse();
  await f.pulse();
  assert.match(f.requests.at(-1).messages[0].payload.text,/看看潮汐/);
  assert.equal((await f.get()).lastDecision.outcome,'completed');
});
