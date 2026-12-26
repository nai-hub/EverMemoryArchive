import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {turnDisclosure,focusedInbox} from '../src/soul-provenance.mjs';
import {openUniverse} from '../src/universe.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';
import {originalModel} from '../src/town-models.mjs';
import {card,world,sdk,create,tool,data} from './ab-fixture.mjs';

// Synthetic provider; real town input, tool receipts, focus and outgoing rows.
async function fixture(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-disclosure-'));
  let time=Date.UTC(2026,1,1);
  const steps=[],requests=[],outputs=[];
  const api=await openUniverse({folder:tmp.path,projectId:'test',automatic:false,clock:()=>time,
    options:{world,card,idleRhythm:'legacy30m',sdk:{...sdk,toolCallOutput(args){
      outputs.push(JSON.parse(args.output));return sdk.toolCallOutput(args);
    }},generate:async({wire,permit})=>{
      assert.ok(permit(Buffer.byteLength(wire)));
      requests.push(JSON.parse(wire));
      return {inputUnits:100,outputUnits:30,value:[steps.shift()??sdk.assistantText('')]};
    }}});
  t.after(async()=>{await api.close();tmp.remove();});
  const headers={'content-type':'application/json'};
  async function req(op,body) {
    const res=await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,body:body && {requestId:randomUUID(),...body}});
    assert.equal(res.status,200,`${op}: ${res.body.error}`);return res.body;
  }
  await req('world/create',{presetId:'preset.seaside',version:'1.0.0'});
  const [w]=(await req('worlds')).worlds;
  Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
  await req('create',{...create('alice'),version:(await req('state')).version});
  const room=(await req('state')).people.find(p=>p.id==='alice').session;
  const message=async(target,text,...events)=>{
    await req('message',{room:target,version:(await req('state')).version,text,mention:target==='public'?'alice':null});
    steps.push(...events);time+=1000;await api.pulse();
    assert.equal(steps.length,0);
  };
  const sent=()=>{
    const db=new DatabaseSync(join(tmp.path,'worlds',w.worldInstanceId,'town.sqlite'),{readOnly:true});
    try {return db.prepare("SELECT text FROM town_messages WHERE sender='alice' ORDER BY seq").all().map(r=>r.text);}
    finally {db.close();}
  };
  return {room,message,sent,requests,outputs};
}

test('R17-03 · private tool history blocks public chat and speech but permits the same conversation',async t=>{
  const {room,message,sent,outputs}=await fixture(t);
  await message(room,'私信样本',tool('readChat'),tool('say',{text:'现场转述'}),
    tool('sendChat',{room:'public',text:'公开转述'}),tool('sendChat',{room,text:'私下回信'}));
  assert.deepEqual(outputs.map(r=>r.status),['history','rejected','rejected','sent']);
  assert.deepEqual(sent(),['私下回信']);
});

test('R17-03 · public prompt excludes private focus; ordinary public speech remains possible',async t=>{
  const {room,message,sent,requests}=await fixture(t);
  await message(room,'私聊焦点样本',tool('readChat'));
  const next=requests.length;
  await message('public','你好',tool('sendChat',{room:'public',text:'我叫阿晴'}));
  assert.ok(data(requests[next]).chatInbox.some(r=>r.room===room));
  assert.doesNotMatch(JSON.stringify(data(requests[next])),/私聊焦点样本/);
  assert.deepEqual(sent(),['我叫阿晴']);
});

test('R17-03 · focused private originals permit direct reply but not a new public send',async t=>{
  const {room,message,sent,outputs}=await fixture(t);
  await message(room,'打开私聊',tool('readChat'));
  await message(room,'原会话追问',tool('sendChat',{room:'public',text:'改变听众'}),sdk.assistantText('原会话回答'));
  assert.equal(outputs.at(-1).status,'rejected');
  assert.deepEqual(sent(),['原会话回答']);
});

test('R17-03 · readChat in a public final-only turn cannot become an implicit reply',async t=>{
  const {room,message,sent,outputs}=await fixture(t);
  await message(room,'私下发送');
  await message('public','公开询问',tool('readRoom'),tool('readChat'),tool('observe'),sdk.assistantText('受限草稿'));
  assert.equal(outputs[1].entries[0].text,'私下发送');
  assert.deepEqual(sent(),[]);
});

test('R17-03 · same external session may reply; a different original or self-only note closes that path',()=>{
  const c={sessionId:'external',permissionVersion:1,bindingVersion:1,chatV4:true};
  const chatInbox=focusedInbox(c,[{room:'local',inFocusWindow:true,recentMessages:[{text:'本地私信'}]}]);
  assert.deepEqual(chatInbox,[{room:'local',inFocusWindow:false}]);
  for (const scope of ['group','private']) {
    const guard=turnDisclosure(c,{scope,prior:[{}]},{chatInbox});
    assert.equal(guard.canReply(),true);
    guard.returned('readChat',{status:'history',room:'local',entries:[{}]});
    assert.equal(guard.canReply(),false);
    assert.equal(guard.allows({name:'sendChat',args:{room:'local'}}),false);
  }
  const guard=turnDisclosure(c,{scope:'private'},{});
  guard.returned('recall',{status:'recalled',memories:[{category:'note',audience:'self'}]});
  assert.equal(guard.canReply(),false);
});

test('R17-03 · a belief is not an original; draft and publication both recheck subsequent private inputs',()=>{
  const guard=turnDisclosure({permissionVersion:1},{background:true},{});
  guard.returned('recall',{status:'recalled',memories:[{category:'cognition',kind:'self_alias',shareable:false}]});
  const writes=['compose','share','say'].map(name=>({name,args:{}}));
  for (const call of writes) assert.ok(guard.allows(call));
  guard.returned('readChat',{status:'history',room:'owner',entries:[{}]});
  guard.returned('readRoom',{status:'history',room:'public',entries:[{}]});
  for (const call of writes) assert.equal(guard.allows(call),false);
  assert.ok(guard.allows({name:'sendChat',args:{room:'owner'}}));
});

async function restartable(t) {
  const other={...originalModel,id:'test/other',provider:'test',modelId:'other'};
  const calls=[],outputs=[],steps=[];
  const f=await universeFixture(t,{models:[originalModel,other],idleRhythm:'legacy30m',sdk:{...sdk,toolCallOutput(args){
    outputs.push(JSON.parse(args.output));return sdk.toolCallOutput(args);
  }},generate:async({wire,permit,model})=>{
    assert.ok(permit(Buffer.byteLength(wire)));
    calls.push({model:model.id,input:JSON.parse(wire)});
    const step=steps.shift();
    const event=step??sdk.assistantText('');
    return {inputUnits:100,outputUnits:30,value:[event]};
  }});
  await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  let [w]=await f.list();await f.add(w,'alice');
  const restart=async()=>{await f.close();await f.boot();[w]=await f.list();};
  const command=async(op,args)=>f.req(op,w,{...args,version:(await f.state(w)).version});
  const read=(sql,...args)=>f.read(w,sql,...args);
  return {steps,outputs,calls,other,restart,command,read,pulse:f.pulse,state:()=>f.state(w)};
}

test('R17-02 · 换模型重启后，误称不唤醒；自主读群聊前已能认出旧昵称',async t=>{
  const {steps,outputs,calls,other,restart,command,read,pulse,state}=await restartable(t);
  const alias=`雨${randomUUID().slice(0,6)}`;
  steps.push(tool('remember',{operation:'store',kind:'self_alias',subject:'self',value:alias}));
  await pulse(1801);
  assert.equal(outputs[0].status,'remembered');assert.equal(calls[0].model,originalModel.id);
  await command('settings',{id:'alice',thinking:'high',sharing:false,chatModel:other.id,lifeModel:other.id});
  await restart();
  assert.equal((await state()).people.find(p=>p.id==='alice').name,'alice');
  const start=calls.length,text=`${alias}，你是不是认错人了？`;
  await command('message',{room:'public',text,mention:null});await pulse(1);
  assert.equal(calls.length,start);assert.deepEqual(read('SELECT * FROM town_inputs'),[]);
  const [thread]=read("SELECT unreadCount,hasPendingMention FROM chat_thread_state WHERE personaId='alice' AND room='public'");
  assert.equal(thread.unreadCount,1);assert.equal(thread.hasPendingMention,0);
  steps.push(tool('readRoom',{limit:5}));await pulse(1801);
  assert.equal(outputs.at(-1).entries[0].text,text);
  assert.ok(calls.length>=start+2);
  for (const {model,input} of calls.slice(start,start+2)) {
    assert.equal(model,other.id);
    assert.deepEqual(data(input).memoryCues.personaCognitions.aliases.map(r=>r.value),[alias]);
  }
  assert.ok(!JSON.stringify(calls[start].input).includes(text));
  assert.deepEqual(read("SELECT seq FROM town_messages WHERE sender='alice'"),[]);
});

test('R17-03 · 撤回同文笔记分享后，独立自称仍有效；重启不重发',async t=>{
  const {steps,outputs,calls,restart,read,pulse}=await restartable(t);
  const alias=`远星${randomUUID().slice(0,5)}`;
  steps.push(tool('remember',{operation:'store',kind:'self_alias',subject:'self',value:alias}));await pulse(1801);
  assert.equal(outputs.at(-1).status,'remembered');
  steps.push(tool('notebook',{operation:'create',kind:'diary',title:'称呼',text:alias,audience:'owner'}));await pulse(1801);
  const saved=outputs.at(-1);assert.equal(saved.status,'saved');assert.equal(saved.audience,'owner');
  steps.push(tool('notebook',{operation:'review',kind:'diary',page:0}),
    tool('notebook',{operation:'withdraw',noteRef:saved.noteRef}),tool('sendChat',{room:'public',text:'受限草稿'}));
  await pulse(1801);
  assert.equal(outputs.at(-3).entries[0].noteRef,saved.noteRef);
  assert.equal(outputs.at(-2).status,'withdrawn');
  assert.equal(outputs.at(-1).status,'rejected');
  assert.deepEqual(read("SELECT seq FROM town_messages WHERE sender='alice'"),[]);
  const before=calls.length;
  await restart();await pulse(1);
  assert.equal(calls.length,before);
  assert.deepEqual(read("SELECT seq FROM town_messages WHERE sender='alice'"),[]);
  const next=calls.length;
  steps.push(tool('notebook',{operation:'review',kind:'diary',page:0}));await pulse(1801);
  assert.ok(data(calls[next].input).memoryCues.personaCognitions.aliases.some(r=>r.value===alias));
  assert.equal(outputs.at(-1).entries[0].audience,'self');
  assert.deepEqual(read("SELECT seq FROM town_messages WHERE sender='alice'"),[]);
});
