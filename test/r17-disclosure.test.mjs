import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import * as qqPlugin from '../vendor/companion/qqbot.mjs';
import {focusedInbox} from '../src/soul-provenance.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';
import {perceptionCatalogVersion} from '../src/tool-catalog.mjs';
import {originalModel} from '../src/town-models.mjs';
import {sdk,tool,data,setup,result} from './ab-fixture.mjs';

// Synthetic generation; actual SDK calls, managed worlds, receipts and I08/I09 delivery.
async function fixture(t,options={}) {
  const other={...originalModel,id:'test/other',provider:'test',modelId:'other'};
  const calls=[],outputs=[],steps=[];
  const f=await universeFixture(t,{...options,models:[originalModel,other],idleRhythm:'legacy30m',sdk:{...sdk,toolCallOutput(args){
    outputs.push(JSON.parse(args.output));return sdk.toolCallOutput(args);
  }},generate:async({wire,permit,model})=>{
    assert.ok(permit(Buffer.byteLength(wire)));
    calls.push({model:model.id,input:JSON.parse(wire)});
    const step=steps.shift();
    const event=typeof step==='function'?step(data(calls.at(-1).input)):step??sdk.assistantText('');
    return {inputUnits:100,outputUnits:30,value:[event]};
  }});
  await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  let [w]=await f.list();await f.add(w,'alice');
  const restart=async()=>{await f.close();await f.boot();[w]=await f.list();};
  const command=async(op,args)=>f.req(op,w,{...args,version:(await f.state(w)).version});
  const read=(sql,...args)=>f.read(w,sql,...args);
  const room=(await f.state(w)).people.find(p=>p.id==='alice').session;
  const addPeer=async()=>{await f.add(w,'bob');return (await f.state(w)).people.find(p=>p.id==='bob').session;};
  const sent=()=>read("SELECT room,text FROM town_messages WHERE sender='alice' ORDER BY seq").map(r=>[r.room,r.text]);
  const message=async(target,text,...events)=>{
    const start=calls.length,index=outputs.length;
    await command('message',{room:target,text,mention:target==='public'?'alice':null});
    steps.push(...events);await f.pulse(16);
    assert.equal(steps.length,0);
    const turn=calls.slice(start).map(r=>r.input);
    assert.ok(turn.length && turn.every(r=>r.sessionId===turn[0].sessionId));
    return {turn,results:outputs.slice(index)};
  };
  return {room,message,sent,addPeer,steps,outputs,calls,other,restart,command,read,pulse:f.pulse,state:()=>f.state(w)};
}

test('R17-22 · private reading, unrelated speech, a written invitation and two selected conversations',async t=>{
  const {room,addPeer,message,read,sent}=await fixture(t);
  const bob=await addPeer();
  const {results,turn}=await message(room,'私信样本',tool('readChat'),
    ({scene})=>tool('say',{targetRef:scene.actors[0].actorRef,text:'今天有风'}),
    ({scene,plan})=>tool('invite',{targetRef:scene.actors[0].actorRef,goalRef:scene.place.destinationRef,text:'一起看书吗？',
      timeWindow:{startAt:plan.observedAt+12,endAt:plan.observedAt+100,timeZone:'UTC'}}),
    tool('sendChat',{room:'public',text:'有人捎来一封信'}),tool('sendChat',{room,text:'私下回信'}));
  assert.deepEqual(results.map(r=>r.status),['history','committed','committed','sent','sent']);
  assert.equal(results[0].entries[0].text,'私信样本');
  assert.deepEqual(sent(),[['public','有人捎来一封信'],[room,'私下回信']]);
  assert.equal(turn.length,6);
  for (const name of ['say','sendChat','invite','notebook']) assert.ok(turn[1].tools.some(d=>d.name===name));
  const delivered=read(`SELECT f.kind,e.description visible FROM native_calls n JOIN facts f ON f.receiptId=n.receiptId
    JOIN inbox i USING(eventId) JOIN experiences e USING(commitRef) WHERE n.turnId=? AND n.state='returned' AND i.consumerId='personal' AND i.filtered=0
    AND i.purpose='memory' AND i.recipientRef='bob' ORDER BY n.rowid`,turn[0].sessionId);
  assert.deepEqual(delivered.map(r=>[r.kind,JSON.parse(r.visible).status,JSON.parse(r.visible).text]),
    [['social.spoken','heard','今天有风'],['invitation.changed','received','一起看书吗？']]);
  assert.doesNotMatch(JSON.stringify(delivered),/私信样本|私下回信/);
  const peer=await message(bob,'看一眼',tool('readRoom'),tool('readChat',{room}),tool('sendChat',{room,text:'错投'}));
  assert.deepEqual(peer.results[0].entries.map(m=>[m.text,m.assertion]),[['有人捎来一封信','reportedOnly']]);
  assert.deepEqual(peer.results.slice(1).map(r=>r.reasonCode),['NOT_AVAILABLE','NOT_AVAILABLE']);
  assert.doesNotMatch(JSON.stringify(peer),/私信样本|私下回信/);
  assert.deepEqual(read("SELECT seq FROM town_messages WHERE sender='bob'"),[]);
});

const shareMoment=({contentRef,targets})=>tool('share',{purpose:'moments',contentRef,audienceRef:targets[0].audienceRef});

test('R17-22 · a private letter can prompt a separately authorized moment, not a forwarded letter',async t=>{
  const {room,message,command,read,outputs,sent,state}=await fixture(t);
  const closed=await message(room,'未选中的原文',tool('compose',{text:'关闭时不拟稿'}));
  assert.ok(!closed.turn[0].tools.some(t=>['compose','share'].includes(t.name)));
  assert.equal(closed.results[0].status,'rejected');assert.deepEqual(read('SELECT content FROM town_drafts'),[]);
  await command('settings',{id:'alice',thinking:'high',sharing:true});
  const text='海面有光';
  const {turn,results}=await message(room,text,tool('readChat'),tool('compose',{text}),()=>shareMoment(outputs.at(-1)));
  assert.deepEqual(results.map(r=>r.status),['history','draft','confirmed']);
  assert.deepEqual(results[0].entries.map(e=>e.text),['未选中的原文',text]);
  assert.deepEqual(results[1].targets.map(t=>t.purpose),['moments']);
  for (const name of ['compose','share']) assert.ok(turn[1].tools.some(d=>d.name===name));
  assert.equal(turn.length,4);assert.deepEqual(sent(),[]);
  const rows=read(`SELECT m.content,n.callId FROM town_moments m JOIN native_calls n ON m.receipt=n.receiptId
    JOIN town_inputs i USING(turnId) WHERE n.turnId=? AND n.state='returned' AND i.persona=m.sender`,turn[0].sessionId);
  assert.deepEqual(rows.map(r=>[r.content,r.callId]),[[results[1].contentRef,turn[3].messages.at(-1).payload.tool_call_id]]);
  assert.deepEqual((await state()).moments.map(m=>m.text),[text]);
  assert.deepEqual(read('SELECT deliveryKey FROM town_channel_outbox'),[]);
});

for (const source of ['plan-due','life-change']) test(`R17-22 · ${source} may publish by native choice, never by inherited chat authority`,async t=>{
  let tick=1000;
  const f=setup(t,{worldClock:()=>tick}),id='alice',room=(await f.add(id)).people[0].session;
  await f.send('settings',{id,thinking:'high',sharing:true});
  if (source==='plan-due') {
    await f.say(room,'安排');
    f.reply.push(()=>tool('rememberIntent',{operation:'create',text:'计划'}),i=>tool('changePlan',{
      operation:'add',planRef:data(i).plan.planRef,goalRef:result(i).intentRef,timeWindow:{startAt:tick+120,endAt:tick+300,timeZone:'UTC'}}));
    await f.pulse(false);assert.equal(result(f.requests.at(-1)).status,'scheduled');
    tick+=121;f.wait(121);
  } else {
    for (const [name,title] of [['drink','一壶凉水'],['eat','奶油面包']]) {
      await f.say(room,'问候');
      f.reply.push(i=>tool(name,{itemRef:data(i).scene.items.find(x=>x.name===title).itemRef}));
      assert.equal(await f.pulse(false),'completed');
      tick+=2500;f.wait(6);
    }
    f.wait(31);
  }
  const before=f.requests.length,messages=f.one('SELECT count(*) n FROM town_messages').n;
  let share;
  f.reply.push(()=>tool('compose',{text:'想分享的新动态'}),i=>share=shareMoment(result(i)),()=>share,()=>sdk.assistantText('不是原信答复'));
  await f.pulse();
  if (source==='plan-due' && f.requests.length===before) {f.wait(5);await f.pulse();}
  const turn=f.requests.slice(before);
  assert.ok(turn.length);
  assert.ok(f.one('SELECT contentRef FROM turns JOIN stimuli USING(wakeId) WHERE turnId=?',turn[0].sessionId).contentRef.startsWith(source));
  assert.deepEqual(turn[0].tools.map(t=>t.name).filter(n=>['compose','share'].includes(n)),['compose','share']);
  assert.equal(turn.length,4);assert.equal(result(turn[2]).status,'confirmed');
  assert.deepEqual(result(turn[3]),result(turn[2]));
  assert.equal(f.one('SELECT count(*) n FROM town_messages').n,messages);
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,f.requests.length);
  assert.deepEqual((await f.state()).moments.map(m=>m.text),['想分享的新动态']);
});

test('R17-22 · only the selected draft is shared; mixed reads permit a verbatim new message',async t=>{
  const {room,command,message,read,sent,outputs}=await fixture(t);
  await command('settings',{id:'alice',thinking:'high',sharing:true});
  const text='紫藤记号';
  await message(room,text);
  const draft=await message('public','拟稿',tool('readChat'),tool('compose',{text:'留在草稿'}));
  assert.equal(draft.results[1].status,'draft');
  assert.doesNotMatch(draft.turn[1].tools.find(t=>t.name==='compose').description,/不得披露私聊/);
  assert.deepEqual(read('SELECT seq FROM town_moments'),[]);assert.deepEqual(sent(),[]);
  const post=await message('public','另拟一份',tool('readChat'),tool('compose',{text:'新的动态'}),tool('readChat'),()=>{
    const {targets,contentRef}=outputs.at(-2);
    return tool('share',{purpose:'moments',contentRef,audienceRef:targets[0].audienceRef});
  });
  assert.deepEqual(post.results.map(r=>r.status),['history','draft','history','confirmed']);
  const moments=read(`SELECT d.body FROM town_moments m JOIN town_drafts d USING(content)
    JOIN native_calls n ON n.receiptId=m.receipt AND n.turnId=d.turnId WHERE n.state='returned'`);
  assert.deepEqual(moments.map(m=>m.body),['新的动态']);assert.deepEqual(sent(),[]);
  const {turn,results}=await message(room,'翻阅',tool('readChat'),tool('readMoments',{page:0}),
    tool('notebook',{operation:'create',kind:'diary',title:'夜记',text:'水色记号',audience:'self'}),
    tool('notebook',{operation:'review',kind:'diary',page:0}),tool('recall',{query:'水色记号',scope:'notes'}),
    tool('readRoom'),tool('sendChat',{room:'public',text}));
  assert.deepEqual(results.map(r=>r.status),['history','feed','saved','notes','recalled','history','sent']);
  assert.equal(results[0].entries[0].text,text);assert.equal(results[1].entries[0].text,'新的动态');
  assert.equal(results[3].entries[0].audience,'self');assert.match(JSON.stringify(results[4].memories),/水色记号/);
  assert.doesNotMatch(JSON.stringify(results[5]),/紫藤记号|水色记号|留在草稿/);
  assert.deepEqual(sent(),[['public',text]]);assert.equal(turn.length,8);
});

test('R17-22 · read-only, explicit decline and an unbound target never forward a private original',async t=>{
  const {room,message,sent,read}=await fixture(t);
  await message(room,'私下发送',tool('readChat'));
  const declined=await message(room,'继续聊吗',tool('readChat'),tool('declineReply'));
  assert.equal(declined.results.at(-1).status,'silent');
  assert.deepEqual(read('SELECT status FROM town_inputs ORDER BY seq').map(r=>r.status),['silent','silent']);
  const {turn,results}=await message('public','公开询问',tool('readChat'),
    tool('sendChat',{room:'public',text:'错引私聊',replyToSeq:1}),tool('sendChat',{room:'absent',text:'错投'}),sdk.assistantText('私下发送'));
  assert.equal(data(turn[0]).chatInbox.find(r=>r.room==='public').inFocusWindow,false);
  assert.deepEqual(results.map(r=>r.status),['history','rejected','rejected']);
  assert.deepEqual(sent(),[]);assert.deepEqual(read("SELECT eventId FROM facts WHERE kind='social.spoken'"),[]);
});

test('R17-22 · private reading does not close the already focused public reply window',async t=>{
  const {room,message,sent,read}=await fixture(t);
  await message(room,'私下发送');
  await message('public','打开公开窗',tool('readRoom'),sdk.assistantText('首次打开不代发'));
  assert.deepEqual(sent(),[]);
  const {turn,results}=await message('public','继续',tool('readChat'),sdk.assistantText('私下发送'));
  assert.ok(data(turn[0]).chatInbox.find(r=>r.room==='public').inFocusWindow);
  assert.equal(results[0].entries[0].text,'私下发送');
  assert.deepEqual(sent(),[['public','私下发送']]);
  assert.equal(read(`SELECT m.receipt FROM town_messages m JOIN town_inputs i ON m.replyTo=i.seq
    WHERE m.room='public' AND m.sender='alice' AND m.receipt=i.turnId`)[0].receipt,turn[0].sessionId);
});

test('R17-22 · explicit send selects a different room; no extra direct reply or duplicate on replay',async t=>{
  const {room,message,sent,read,restart,pulse,calls}=await fixture(t);
  await message(room,'打开私聊',tool('readChat'));
  const send=tool('sendChat',{room:'public',text:'改变听众'});
  const {turn,results}=await message(room,'原会话追问',send,send,sdk.assistantText('原会话回答'));
  assert.ok(data(turn[0]).chatInbox.find(r=>r.room===room).inFocusWindow);
  assert.equal(results[0].status,'sent');assert.deepEqual(results[1],results[0]);
  assert.deepEqual(sent(),[['public','改变听众']]);
  const [proof]=read(`SELECT m.seq,m.replyTo FROM town_messages m JOIN town_tools d ON d.receipt=m.receipt
    JOIN native_calls n USING(turnId,callId) WHERE n.state='returned' AND n.receiptId=d.receipt AND d.turnId=? AND d.callId=?`,
    turn[0].sessionId,send.payload.tool_call_id);
  assert.equal(proof.seq,results[0].seq);assert.equal(proof.replyTo,null);
  const before=calls.length;await restart();await pulse(1);
  assert.equal(calls.length,before);assert.deepEqual(sent(),[['public','改变听众']]);
});

test('R17-22 · sending only to another room leaves the original unanswered, not failed',async t=>{
  const f=setup(t,{catalogVersion:perceptionCatalogVersion,bodyRule:2});
  const room=(await f.add('alice')).people[0].session;
  await f.say(room,'本地提示');
  f.reply.push(()=>tool('readChat'),()=>tool('sendChat',{room:'public',text:'另选'}),()=>sdk.assistantText(''));
  assert.equal(await f.pulse(false),'completed');
  const original=await f.call('history',{room,before:0});
  assert.deepEqual(original.messages.map(m=>m.feedback),[{read:true,reply:'silent',actions:[]}]);
  assert.deepEqual((await f.call('history',{room:'public',before:0})).messages.map(m=>m.text),['另选']);
});

test('R17-03 · external sessions do not inherit a local focus window or original records',()=>{
  const c={sessionId:'external',permissionVersion:1,bindingVersion:1,chatV4:true};
  const chatInbox=focusedInbox(c,[{room:'local',inFocusWindow:true,recentMessages:[{text:'本地私信'}]}]);
  assert.deepEqual(chatInbox,[{room:'local',inFocusWindow:false}]);
});

test('R17-03 · public prompt excludes private focus; ordinary public speech remains possible',async t=>{
  const {room,message,sent}=await fixture(t);
  await message(room,'私聊焦点样本',tool('readChat'));
  const {turn}=await message('public','你好',tool('sendChat',{room:'public',text:'我叫阿晴'}));
  assert.ok(data(turn[0]).chatInbox.some(r=>r.room===room));
  assert.doesNotMatch(JSON.stringify(turn[0]),/私聊焦点样本/);
  assert.deepEqual(sent(),[['public','我叫阿晴']]);
});

test('R17-22 · mixed reads at the tool limit require the target window to remain open',async t=>{
  const {room,message,sent}=await fixture(t,{callLimits:{toolCalls:2}});
  await message(room,'原件');
  const {turn,results}=await message('public','公开询问',tool('readRoom'),tool('readChat'),sdk.assistantText('原件'));
  assert.equal(results[1].entries[0].text,'原件');
  assert.deepEqual(turn.at(-1).tools.map(t=>t.name).sort(),['declineReply','sendChat']);
  assert.deepEqual(sent(),[['public','原件']]);
  const moved=await message(room,'出门',tool('readChat'),({scene})=>tool('move',{
    destinationRef:scene.destinations.find(d=>d.name==='小厨房').destinationRef}),sdk.assistantText('已失效'));
  assert.equal(moved.results[1].status,'committed');
  assert.deepEqual(sent(),[['public','原件']]);
});

// Real channel control, binding, draft and outbox; only QQ identity and transport are local stand-ins.
for (const revoke of [false,true]) test(`R17-22 · bound QQ share after reading: ${revoke?'revoked before submission':'unknown delivery is not replayed'}`,async t=>{
  const host={worldInstanceId:'seaside-town-1',personaId:'alice',ownerId:'owner',accountRef:'robot'};
  const posts=[],auth={getAccessToken:async()=>'fixture',invalidate(){}};
  const fetchImpl=async(url,init)=>{posts.push(JSON.parse(init.body));throw Error('response lost');};
  const access={control(c){host.bindingVersion=c.bindingVersion;
    return c.action==='connect'?{...host,status:'CONNECTED'}:{status:'DISCONNECTED'};},
    binding:()=>({...host,exclusiveSender:true,sandbox:true,auth,fetchImpl}),authorize:()=>true,
    audience:c=>c.operation==='allow'?{scope:'private',externalConversationRef:'qqbot:c2c:peer',audienceRef:'peer'}:'peer'};
  const f=setup(t,{bodyRule:2,catalogVersion:perceptionCatalogVersion,companion:{plugin:qqPlugin,access}});
  const room=(await f.add('alice')).people[0].session;
  const change=action=>f.send('channel',{personaId:'alice',channel:'qq',action});
  await change('connect');await f.pulse(false);await change('allow');
  await f.say(room,'没有选中的另一句');
  if (!revoke) {
    f.reply.push(()=>sdk.assistantText(''));await f.pulse(false);
    await f.say('public','分享吗','alice');
  }
  f.reply.push(()=>tool('readChat'),()=>tool('compose',{text:'选定的短文'}),()=>{
    const {contentRef,targets}=JSON.parse(f.outputs.at(-1).payload.output);
    return tool('share',{purpose:'qq',contentRef,audienceRef:targets[0].audienceRef});
  },()=>sdk.assistantText(''));
  assert.equal(await f.pulse(false),'silent');
  const [history,draft,accepted]=f.outputs.map(o=>JSON.parse(o.payload.output));
  assert.equal(history.entries[0].text,'没有选中的另一句');assert.equal(accepted.status,'ACCEPTED');
  const outbox=()=>f.one("SELECT * FROM town_channel_outbox WHERE operation='share'");
  const {deliveryKey,bindingVersion,envelope}=outbox();
  assert.equal(bindingVersion,host.bindingVersion);
  const e=JSON.parse(envelope);
  assert.deepEqual([e.contentRef,e.callId,e.externalConversationRef,e.audienceRef],
    [draft.contentRef,f.outputs[2].payload.tool_call_id,'qqbot:c2c:peer','peer']);
  if (revoke) await change('disconnect');
  await f.pulse(false);await f.restart();f.wait(10);await f.pulse(false);
  assert.equal(outbox().status,revoke?'REJECTED':'DELIVERY_UNKNOWN');assert.equal(outbox().deliveryKey,deliveryKey);
  assert.deepEqual(posts.map(p=>p.content),revoke?[]:['选定的短文']);
  assert.equal(f.one('SELECT count(*) n FROM town_channel_outbox').n,1);
  assert.equal(f.one('SELECT count(*) n FROM town_messages WHERE sender IS NOT NULL').n,0);
});

test('R17-02 · 换模型重启后，误称不唤醒；自主读群聊前已能认出旧昵称',async t=>{
  const {steps,outputs,calls,other,restart,command,read,pulse,state}=await fixture(t);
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
  const {steps,outputs,calls,restart,sent,pulse}=await fixture(t);
  const alias=`远星${randomUUID().slice(0,5)}`;
  steps.push(tool('remember',{operation:'store',kind:'self_alias',subject:'self',value:alias}));await pulse(1801);
  assert.equal(outputs.at(-1).status,'remembered');
  steps.push(tool('notebook',{operation:'create',kind:'diary',title:'称呼',text:alias,audience:'owner'}));await pulse(1801);
  const saved=outputs.at(-1);assert.equal(saved.status,'saved');assert.equal(saved.audience,'owner');
  steps.push(tool('notebook',{operation:'review',kind:'diary',page:0}),
    tool('notebook',{operation:'withdraw',noteRef:saved.noteRef}),tool('sendChat',{room:'public',text:alias}));
  await pulse(1801);
  assert.equal(outputs.at(-3).entries[0].noteRef,saved.noteRef);
  assert.equal(outputs.at(-2).status,'withdrawn');
  assert.equal(outputs.at(-1).status,'sent');
  assert.deepEqual(sent(),[['public',alias]]);
  const before=calls.length;
  await restart();await pulse(1);
  assert.equal(calls.length,before);
  assert.deepEqual(sent(),[['public',alias]]);
  const next=calls.length;
  steps.push(tool('notebook',{operation:'review',kind:'diary',page:0}));await pulse(1801);
  assert.ok(data(calls[next].input).memoryCues.personaCognitions.aliases.some(r=>r.value===alias));
  assert.equal(outputs.at(-1).entries[0].audience,'self');
  assert.deepEqual(sent(),[['public',alias]]);
});
