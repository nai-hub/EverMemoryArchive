// R16-06: trusted I03/I05 inputs, not a model claim or a sessionless wake.
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openUniverse} from '../src/universe.mjs';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {cognition} from '../src/cognition.mjs';
import {delivery} from '../src/delivery.mjs';
import {portableTurn,soulProvenance} from '../src/soul-provenance.mjs';
import {card,world,sdk,create,tool,data} from './ab-fixture.mjs';

async function fixture(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-provenance-'));
  let time=Date.UTC(2026,1,1);
  const steps=[],requests=[],outputs=[];
  const api=await openUniverse({folder:tmp.path,projectId:'test',automatic:false,clock:()=>time,
    options:{world,card,idleRhythm:'legacy30m',sdk:{...sdk,toolCallOutput(args){
      const event=sdk.toolCallOutput(args);outputs.push(JSON.parse(event.payload.output));return event;
    }},generate:async({wire,permit})=>{
      assert.ok(permit(Buffer.byteLength(wire)));
      requests.push(JSON.parse(wire));
      return {inputUnits:100,outputUnits:30,value:[steps.shift()??sdk.assistantText('')]};
    }}});
  t.after(async()=>{await api.close();tmp.remove();});
  async function req(op,w,body) {
    const headers={'content-type':'application/json'};
    if (w) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
    const res=await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,body:body && (op==='growth'?body:{requestId:randomUUID(),...body})});
    assert.equal(res.status,200,`${op}: ${res.body.error}`);return res.body;
  }
  function read(w,fn) {
    const db=new DatabaseSync(w ? join(tmp.path,'worlds',w.worldInstanceId,'town.sqlite') : join(tmp.path,'universe.sqlite'),{readOnly:true});
    try {return fn(db);} finally {db.close();}
  }
  for (let i=0;i<2;i++) {
    await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
    time+=100000;
  }
  const [a,b]=(await req('worlds')).worlds;
  await req('create',a,{...create('alice'),version:(await req('state',a)).version});
  const pulse=async(seconds=1)=>{time+=seconds*1000;await api.pulse();};
  const message=async text=>{
    const {version,people}=await req('state',a),room=people.find(p=>p.id==='alice').session;
    await req('message',a,{room,version,text,mention:null});return room;
  };
  const transfer=async(w,name)=>{
    const {candidates,target}=await req('world/transfer/preview',w);
    const {ref,generation,source}=candidates.find(p=>p.name===name);
    assert.equal((await req('world/transfer',w,{confirmation:'administrative',ref,generation,source,target})).stage,'DONE');
  };
  const grant=(category,value)=>read(null,db=>db.prepare(`SELECT e.origin,e.revision,g.independent,g.self,g.owner,g.public,g.session
    FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision)
    JOIN memory_grants g USING(soulId,memoryId,revision) WHERE e.status='active' AND e.category=?
    AND coalesce(json_extract(r.body,'$.value'),json_extract(r.body,'$.text'))=?`).get(category,value));
  return {a,b,req,read,pulse,message,transfer,steps,requests,outputs,grant};
}

test('R16-06 · R17-01 · readChat 原文留在原地，独立形成的偏好和本人无会话笔记可跨地使用',async t=>{
  const {a,b,read,req,grant,pulse,message:send,transfer,steps,requests,outputs}=await fixture(t);
  const message='私信样本紫藤花',preference='合成偏好紫色花束',diary='合成日记花架';
  const room=await send(message);
  await pulse(); // close the original notification without opening chat
  assert.equal(outputs.length,0);
  const first=requests.length;
  steps.push(tool('readChat'),tool('remember',{operation:'store',kind:'preference',subject:'self',value:preference}),
    tool('notebook',{operation:'create',kind:'diary',title:'花园',text:diary,audience:'owner'}));
  await pulse(1801);
  assert.deepEqual(outputs.map(o=>o.status),['history','remembered','saved']);
  assert.equal(outputs[0].room,room);
  assert.ok(outputs[0].entries.some(m=>m.text===message));
  assert.equal(data(requests[first]).chatInbox.find(r=>r.room===room).inFocusWindow,false);
  const turnId=requests[first].sessionId;
  assert.ok(requests.slice(first,first+3).every(r=>r.sessionId===turnId));
  read(a,db=>{
    const source=db.prepare(`SELECT t.wakeId,w.sessionId,s.contentRef,i.restrictedBy FROM turns t
      JOIN stimuli s USING(wakeId) JOIN wake_scope w USING(wakeId) JOIN soul_turn_inputs i USING(turnId)
      WHERE t.turnId=?`).get(turnId);
    assert.equal(source.contentRef,'initiative');assert.equal(source.sessionId,null);
    assert.equal(source.restrictedBy,'readChat');assert.equal(portableTurn(db,turnId),false);
    assert.equal(db.prepare('SELECT count(*) n FROM persona_cognitions').get().n,0);
    assert.ok(db.prepare(`SELECT 1 FROM town_tools r JOIN native_calls n USING(turnId,callId)
      WHERE r.turnId=? AND n.state='returned' AND n.receiptId=r.receipt AND json_extract(r.result,'$.status')='saved'`).get(turnId));
  });
  const note=grant('note',diary);
  assert.equal(note.owner,1);assert.equal(note.independent,1);assert.equal(note.public,0);
  const restricted=grant('cognition',preference);
  assert.equal(restricted.origin,a.worldInstanceId);
  assert.equal(restricted.self,1);assert.equal(restricted.owner,1);
  assert.equal(restricted.public,0);assert.equal(restricted.independent,0);
  // A later wake admits the preference, not the original chat.
  const later=requests.length,derived='再加工的花园札记';
  steps.push(tool('notebook',{operation:'create',kind:'diary',title:'另一天',text:derived,audience:'self'}));
  await pulse(1801);
  assert.equal(outputs.at(-1).status,'saved');
  const next=data(requests[later]);
  assert.ok(next.memoryCues.personaCognitions.preferencesAndTraits.some(p=>p.value===preference));
  assert.equal(next.chatInbox.find(r=>r.room===room).inFocusWindow,false);
  read(a,db=>{
    assert.equal(db.prepare('SELECT restrictedBy FROM soul_turn_inputs WHERE turnId=?').get(requests[later].sessionId).restrictedBy,'memory');
  });
  assert.equal(grant('note',derived).independent,1);
  assert.equal(grant('note',derived).owner,0);
  await transfer(b,'alice');
  read(b,db=>{
    const carried=db.prepare('SELECT body FROM cognition_soul UNION ALL SELECT body FROM goal_soul UNION ALL SELECT body FROM town_soul_notes').all();
    assert.equal(carried.length,0);
    for (const value of [message,preference,diary,derived]) assert.equal(JSON.stringify(carried).includes(value),false);
  });
  const start=requests.length;
  for (const query of [message,preference,diary,derived]) steps.push(tool('recall',{query}));
  await pulse(1801);
  assert.equal(steps.length,0);
  assert.deepEqual(outputs.slice(-4).map(r=>r.status),['unknown','recalled','recalled','recalled']);
  const [item]=outputs.at(-3).memories;
  assert.equal(item.value,preference);assert.equal(item.shareable,false);assert.equal(item.pastWorld,true);
  assert.ok(data(requests[start]).memoryCues.personaCognitions.preferencesAndTraits.some(r=>r.value===preference));
  assert.ok(!JSON.stringify(requests.slice(start).map(data)).includes(message));
  for (const [i,value] of [[-2,diary],[-1,derived]]) {
    const note=outputs.at(i).memories.find(m=>m.category==='note' && m.text===value);
    assert.equal(note.shareable,false);
  }
  const id=(await req('state',b)).people.find(p=>p.name==='alice').id;
  const page=await req('growth',b,{schemaVersion:2,id,tab:'diary',cursor:null});
  assert.ok(JSON.stringify(page).includes(diary));assert.ok(!JSON.stringify(page).includes(derived));
  assert.deepEqual(grant('cognition',preference),restricted);
});

test('R16-06 · missing proof, focused inbox, nested notes, memory and unknown tool results fail closed',t=>{
  const store=openStore({file:':memory:',projectId:'test',worldInstanceId:'A',clock:()=>100000});
  t.after(store.close);
  const {db,tx}=store,actors=runtime(store),inputs=soulProvenance(db),personaId='alice';
  actors.register({personaId,profile:'test',tools:['recall']});
  const claim=()=>{
    const wakeId=actors.signal({personaId,sourceId:randomUUID(),contentRef:'initiative',deadline:160000});
    actors.confirm(actors.consume(wakeId));return actors.claim(personaId);
  };
  const channel={background:true,portableBackground:true};
  const view={scene:{},plan:{},chatInbox:[{unreadCount:1,inFocusWindow:false}],memoryCues:{}};
  for (const [patch,toolName,output,memory=false] of [
    [{chatInbox:[{inFocusWindow:true,recentMessages:[{text:'hidden'}]}]}],
    [{scene:{items:[{info:{notes:[{text:'hidden'}]}}]}}],
    [{},null,null,true],
    [{},'inspect',{status:'inspected',info:{notes:[{text:'hidden'}]}}],
    [{},'notebook',{status:'notes'}],
    [{},'recall',{status:'recalled'}],
    [{},'remember',{status:'batch',results:[{status:'deduplicated',value:'hidden'}]}],
    [{},'futureRead',{status:'ok'}],
  ]) {
    const c=claim();assert.equal(portableTurn(db,c.turnId),false);
    tx(()=>{
      inputs.begin(c,{...view,...patch},channel,memory);
      if (toolName) {
        assert.equal(portableTurn(db,c.turnId),true);
        inputs.returned(c,toolName,output);
      }
      inputs.returned(c,'remember',{status:'remembered'});
    });
    assert.equal(portableTurn(db,c.turnId),false);
    assert.ok(actors.finish(c,'completed'));
  }
  const c=claim();
  tx(()=>{
    inputs.begin(c,view,channel);
    inputs.returned(c,'observe',{status:'observed',name:'readChat 私聊 notes'});
    inputs.returned(c,'notebook',{status:'saved'});
  });
  assert.equal(portableTurn(db,c.turnId),true);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM soul_turn_inputs').all()),/hidden|私聊/);
  tx(()=>db.prepare('UPDATE scope_proof SET proof=? WHERE wakeId=?').run('wrong',c.triggerRef));
  assert.equal(portableTurn(db,c.turnId),false);
});


test('R16-06 · a quick round trip cannot revive an unprocessed social wake; new speech still wakes',async t=>{
  const {a,b,req,read,pulse,message,transfer,steps,outputs}=await fixture(t);
  await req('create',a,{...create('bob'),version:(await req('state',a)).version});
  async function say(text) {
    await message('问候');steps.push(tool('say',{text}));await pulse();
    assert.equal(outputs.at(-1)?.status,'committed');
    return read(a,db=>db.prepare(`SELECT seq,eventId FROM facts WHERE kind='social.spoken' ORDER BY seq DESC LIMIT 1`).get());
  }
  const wake=evt=>read(a,db=>db.prepare("SELECT outcome FROM social_wakes WHERE recipientId='bob' AND eventId=?").get(evt.eventId));
  const old=await say('离开之前');assert.ok(old);assert.equal(wake(old),undefined);
  await transfer(b,'bob');await transfer(a,'bob');await pulse(31);
  assert.equal(wake(old),undefined);
  const recent=await say('回来之后');assert.ok(recent.seq>old.seq);await pulse();
  assert.equal(wake(recent)?.outcome,'queued');assert.equal(wake(old),undefined);
});

test('R16-06 · ambiguous public mention is rejected instead of selecting the first resident',async t=>{
  const {a,req,read,pulse,message,steps,outputs}=await fixture(t);
  const alias=`同名${randomUUID().slice(0,5)}`;
  for (const id of ['bob','eve']) await req('create',a,{...create(id),name:alias,version:(await req('state',a)).version});
  await message('问候');
  for (const target of [{mention:alias},{mentions:[alias]},{mention:'bob'}]) {
    steps.push(tool('sendChat',{room:'public',text:'合成问候',...target}));
  }
  await pulse();
  assert.deepEqual(outputs.map(o=>o.status),['rejected','rejected','sent']);
  read(a,db=>assert.deepEqual(db.prepare("SELECT mention FROM town_messages WHERE room='public'").all().map(m=>m.mention),['bob']));
});

test('R16-06 · later reading neither rewrites an earlier grant nor strands a self-only personal intention',async t=>{
  const {a,b,read,grant,pulse,message,transfer,steps,outputs,requests}=await fixture(t);
  await message('仅供本地的问候');await pulse();
  const index=requests.length,preference='预先记录的茶盏',intention='稍后擦拭茶盏';
  steps.push(tool('remember',{operation:'store',kind:'preference',subject:'self',value:preference}),
    tool('readChat'),tool('rememberIntent',{operation:'create',scope:'personal',text:intention}));
  await pulse(1801);
  assert.deepEqual(outputs.map(o=>o.status),['remembered','history','committed']);
  read(a,db=>{
    const {sessionId:turnId}=requests[index];
    assert.ok(db.prepare(`SELECT 1 FROM native_calls WHERE turnId=? AND state='returned'`).get(turnId));
    assert.ok(db.prepare('SELECT 1 FROM intentions WHERE sourceEventId=? AND text=?').get(turnId,intention));
    assert.equal(portableTurn(db,turnId),false);
  });
  const restricted=grant('cognition',preference);
  assert.equal(restricted.independent,1);assert.equal(restricted.owner,1);assert.equal(restricted.revision,1);
  const goal=grant('goal',intention);
  assert.equal(goal.self,1);assert.equal(goal.owner,0);assert.equal(goal.public,0);assert.equal(goal.independent,1);
  await transfer(b,'alice');
  const start=requests.length;
  steps.push(tool('recall',{query:preference}));await pulse(1801);
  assert.equal(outputs.at(-1).status,'recalled');
  assert.equal(outputs.at(-1).memories[0].value,preference);
  assert.equal(outputs.at(-1).memories[0].shareable,false);
  const [choice]=data(requests[start]).plan.intentions;
  assert.equal(choice.text,intention);assert.equal(choice.stateOnly,true);assert.ok(!choice.goalRef);
  assert.doesNotMatch(JSON.stringify(data(requests[start])),/仅供本地的问候/);
  read(b,db=>{
    const packet=JSON.stringify(db.prepare('SELECT body FROM cognition_soul UNION ALL SELECT body FROM goal_soul').all());
    assert.equal(packet.includes(preference),false);assert.equal(packet.includes(intention),false);
  });
});

test('R16-06 · sleep cannot reclassify a private input by citing a clean personal event',t=>{
  const store=openStore({file:':memory:',projectId:'test',worldInstanceId:'A',clock:()=>100000});
  t.after(store.close);
  const {db,tx}=store,actors=runtime(store),personaId='alice',permissionVersion=1;
  actors.register({personaId,profile:'test',tools:['recall']});
  const shared={...store,clock:()=>100,person:actors.person,soulFor:()=> 'traveller',localFor:()=>personaId};
  const memory=cognition(shared),events=delivery({...shared,ingest:memory.ingest});
  const eventId='event',sleepActivityId='sleep';
  tx(()=>events.publish({worldInstanceId:'A',personaId,permissionVersion,runtimeGeneration:1,turnId:'turn',
    eventId,receiptId:'receipt',type:'presence.moved',visible:{status:'committed',action:'move',from:'码头',to:'小屋'},
    schemaVersion:1,rootEventId:eventId,occurredAt:100}));
  assert.ok(events.cutoff(personaId,db.prepare('SELECT max(seq) n FROM facts').get().n));
  const allowed=(category,sourceId)=>memory.permitsSoul(personaId,1,{category,sourceId,purpose:'transfer'});
  assert.equal(allowed('history',eventId),true);
  memory.recordCognition({personaId,kind:'preference',subject:'来信',value:'私聊偏好',sourceSessionId:'private'});
  const scope=memory.sleepConsolidationPlan(personaId,sleepActivityId).scopes.find(r=>r.session==='');
  assert.equal(scope.portableInputs,false);assert.ok(scope.existingCognitions.length);
  const {summaryId}=memory.commitSleepConsolidation({...scope,summaryText:'本地总结',semanticTags:[],sourceEventIds:[eventId],
    crystallizedCognitions:[{kind:'trait',subject:'自己',value:'本地结晶',salience:8}]});
  const row=db.prepare("SELECT cognitionId FROM persona_cognitions WHERE value='本地结晶'").get();
  assert.ok(row);assert.equal(allowed('summary',summaryId),false);assert.equal(allowed('cognition',row.cognitionId),false);
});


test('R17-02 · 私聊形成自称后异地公开点名，首轮与 readRoom 续轮仅保留本人认知',async t=>{
  const {a,b,read,grant,pulse,message,req,transfer,steps,requests,outputs}=await fixture(t);
  const alias=`小雨${randomUUID().slice(0,5)}`,secret='不公开的原始来信';
  await message(secret);
  steps.push(tool('readChat'),tool('remember',{operation:'store',kind:'self_alias',subject:'self',value:alias}));
  await pulse();
  assert.equal(outputs.at(-1).status,'remembered');
  const before=grant('cognition',alias);
  assert.equal(before.public,0);assert.ok(before.session);
  await transfer(b,'alice');
  const {version,people}=await req('state',b),actor=people.find(p=>p.name==='alice');
  const start=requests.length;
  await req('message',b,{room:'public',version,text:'你希望大家怎样称呼你？',mention:actor.id});
  steps.push(tool('readRoom',{limit:5}),tool('sendChat',{room:'public',text:`可以叫我${alias}`}));
  await pulse(31);
  assert.equal(outputs.at(-2)?.status,'history');
  assert.equal(outputs.at(-1)?.status,'sent');
  assert.ok(requests.length>=start+2);
  for(const req of requests.slice(start,start+2)) {
    assert.ok(data(req).memoryCues.personaCognitions.aliases.some(r=>r.kind==='self_alias' && r.value===alias));
    assert.ok(!JSON.stringify(req).includes(secret));
  }
  assert.deepEqual(grant('cognition',alias),before);
  read(b,db=>assert.deepEqual(db.prepare("SELECT text FROM town_messages WHERE room='public' AND sender IS NOT NULL").all().map(r=>r.text),[`可以叫我${alias}`]));
});
