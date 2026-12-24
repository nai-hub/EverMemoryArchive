import assert from 'node:assert/strict';
import test from 'node:test';
import {sdk,tool} from './ab-fixture.mjs';
import {chatCatalogVersion} from '../src/tool-catalog.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';

const oldRows=(id,label,count=1)=>`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<${count})
  INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,createdAt,updatedAt,sourceSessionId)
  SELECT '${label}'||x,'${id}',CASE WHEN x=2 THEN 'relationship_note' ELSE 'preference' END,'self','${label}'||x,1,1,
    CASE WHEN x%2=0 THEN 'original-secret-room' END FROM n;`;
const pageValues=p=>Object.values(p.groupedCognitions).flat().map(x=>x.value);
const select=async(f,w,id)=>{
  const version=(await f.state(w)).growthVersion;
  const b={id,version,tab:'profile',before:0};
  const local=await f.req('growth',w,b);
  return {local,read:(opts={},status)=>f.req('world/growth',w,{...b,ref:local.origins?.[0]?.ref,mode:'archive',...opts},status)};
};
const change=(f,{worldInstanceId,scope,revision,runGeneration},mode)=>f.req('world/mode',null,{worldInstanceId,scope,revision,runGeneration,mode});

// Simulate the old certificates in an isolated installation. The old personal
// rows have no cross-world grant. Opening an archive must never mint one.
test('R16 · 已完成旧单在原域查档，跨页、同名、重启、来源停用与当前记录隔离',async t=>{
  const f=await universeFixture(t);
  for (let i=0;i<2;i++) await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  let [a,b]=await f.list();
  await f.add(a,'alice');await f.add(a,'bob');await f.add(b,'alice');
  await f.edit(a,oldRows('alice','海边',78)+oldRows('bob','旁人')+`
    INSERT INTO cognition_summaries(summaryId,worldInstanceId,personaId,permissionVersion,session,sleepActivityId,summaryText,semanticTags,sourceEventIds,createdAt)
    VALUES ('hidden-id','${a.worldInstanceId}','alice',1,'','sleep','港湾的记忆','["潮水"]','["legacy"]',1000),
           ('other-id','${a.worldInstanceId}','alice',1,'original-secret-room','sleep','私聊摘要','[]','[]',1000);`);
  [a,b]=await f.list();
  assert.equal((await f.req('world/transfer',b,await f.command(b,'alice'))).stage,'DONE');
  const [row]=f.read(null,'SELECT targetId FROM soul_transfers');const id=row.targetId;
  assert.notEqual(id,'alice');
  const first=await select(f,b,id);
  assert.equal(first.local.origins.length,1);assert.equal(first.local.origins[0].available,true);
  assert.deepEqual(pageValues(await first.read({mode:'carried'})),[]);
  const milestone=await first.read({mode:'carried',tab:'memory'});
  assert.equal(milestone.items.length,1);assert.equal(milestone.items[0].title,'离开原世界');
  await f.edit(b,oldRows(id,'新家'));
  [a,b]=await f.list();
  const baseline=()=>[a,b].map(w=>['persona_cognitions','cognition_summaries','cognition_history','cognition_soul','town_messages','soul_turn_inputs','town_passages','gate_attempt'].map(table=>f.read(w,`SELECT * FROM ${table} ORDER BY rowid`)));
  const previous=baseline(),{local,read}=await select(f,b,id);
  await read({ref:first.local.origins[0].ref},409);
  assert.deepEqual(pageValues(local),['新家1']);
  const all=[];
  for(let before=0;;) {
    const page=await read({before});
    assert.doesNotMatch(JSON.stringify(page),/original-secret-room|editTarget|cognitionId|sourceEventId|sourceSessionId|旁人|新家/);
    all.push(...pageValues(page));
    if(!page.more) break;
    assert.equal(typeof page.next,'string');assert.notEqual(page.next,before);
    await read({before:page.next,tab:'relations'},409);
    before=page.next;
  }
  assert.equal(all.length,78);assert.equal(new Set(all).size,78);
  assert.equal((await read({tab:'relations'})).items.length,1);
  assert.deepEqual((await read({tab:'memory'})).items,[]);
  const sleep=await read({tab:'growth'});
  assert.match(JSON.stringify(sleep),/港湾的记忆/);assert.doesNotMatch(JSON.stringify(sleep),/hidden-id|私聊摘要|editTarget/);
  assert.deepEqual((await read({mode:'carried',tab:'growth'})).items,[]);
  await read({id:'alice'},409);await read({ref:'fabricated'},409);await read({version:0},409);
  await read({tab:'diary'},400);await read({editSession:'forged'},400);
  await f.req('growth',a,{id:'alice',version:(await f.state(a)).growthVersion,tab:'profile',before:0},404);
  assert.deepEqual(baseline(),previous);assert.equal(f.calls(),0);
  await change(f,a,'paused');await read({},409);
  const paused=await select(f,b,id);assert.equal(paused.local.origins[0].available,false);
  await paused.read({},409);
  await change(f,(await f.list())[0],'normal');
  assert.equal(pageValues(await (await select(f,b,id)).read()).length,20);
  await f.edit(a,"UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='alice'");
  [a,b]=await f.list();
  const revoked=await select(f,b,id);assert.equal(revoked.local.origins[0].available,false);await revoked.read({},409);
  assert.deepEqual(pageValues(revoked.local),['新家1']);
});

test('R16 · 在原档查到同轮已读发送事实，重访后多跳不复活遗忘记录',async t=>{
  const actions=[];
  const f=await universeFixture(t,{catalogVersion:chatCatalogVersion,idleRhythm:'legacy30m',async generate({wire,permit}){
    assert.ok(permit(Buffer.byteLength(wire)));
    return {inputUnits:100,outputUnits:30,value:[actions.shift()??sdk.assistantText('')]};
  }});
  for(let i=0;i<3;i++) await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  let [a,b,c]=await f.list();await f.add(a,'alice');
  const move=async w=>assert.equal((await f.req('world/transfer',w,await f.command(w,'alice'))).stage,'DONE');
  const owner=async w=>select(f,w,(await f.state(w)).people[0].id);
  const initial=await f.state(a),room=initial.people[0].session;
  await f.req('message',a,{version:initial.version,room,text:'第一封私信',mention:null});
  actions.push(tool('readChat',{}),tool('sendChat',{room,text:'第一封回信'}));await f.pulse(1);
  const [sent]=f.read(a,"SELECT at FROM town_messages WHERE sender='alice'");assert.ok(sent);
  actions.push(tool('remember',{operation:'store',kind:'preference',subject:'self',value:'旧日偏好'}));
  await f.pulse(1801);
  await move(b);
  const visit=await owner(b),memory=await visit.read({tab:'memory'});
  assert.equal(memory.items.length,1);assert.equal(memory.items[0].at,sent.at);
  assert.doesNotMatch(JSON.stringify(memory),/私信|回信|room|seq|receipt|editTarget/);
  assert.match(JSON.stringify(await visit.read({mode:'carried'})),/旧日偏好/);
  await move(c);
  const latest=await owner(c);assert.equal(latest.local.origins.length,2);
  assert.equal(latest.local.origins[0].name,latest.local.origins[1].name);
  assert.doesNotMatch(JSON.stringify(await latest.read()),/旧日偏好/);
  assert.match(JSON.stringify(await latest.read({ref:latest.local.origins[1].ref})),/旧日偏好/);
  // Inject the exact non-content marker left by replaceCognition on a remote
  // forget. No grant, receipt or body is created by this fault fixture.
  await f.edit(c,"UPDATE cognition_soul SET status='forgotten',body=NULL WHERE category='cognition' AND json_extract(body,'$.value')='旧日偏好'");
  [a,b,c]=await f.list();const forgotten=await owner(c);
  for (const mode of ['archive','carried']) assert.doesNotMatch(JSON.stringify(await forgotten.read({mode,ref:forgotten.local.origins[1].ref})),/旧日偏好/);
  await move(a);assert.doesNotMatch(JSON.stringify((await owner(a)).local),/旧日偏好/);
  await move(b);const again=await owner(b);
  assert.equal(again.local.origins.length,2);assert.doesNotMatch(JSON.stringify(await again.read()),/旧日偏好/);
});
