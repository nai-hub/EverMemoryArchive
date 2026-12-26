import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {sdk,tool} from './ab-fixture.mjs';
import {chatCatalogVersion} from '../src/tool-catalog.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';
import {acquireWriter} from '../src/town-maintenance.mjs';
import {openStore} from '../src/store.mjs';
import {personalMemory} from '../src/soul-memory.mjs';

const page=(f,w,id,tab,options={},status=200)=>f.req('growth',w,{schemaVersion:2,id,tab,cursor:null,...options},status);
const change=(f,{worldInstanceId,scope,revision,runGeneration},mode)=>f.req('world/mode',null,{worldInstanceId,scope,revision,runGeneration,mode});

test('R16-18 · three stays share one newest-first authorized timeline, snapshots survive unrelated messages',async t=>{
  const f=await universeFixture(t);
  for (let i=0;i<2;i++) await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  let [a,b]=await f.list();
  await f.add(a,'alice');await f.add(a,'bob');
  for (const target of [b,a]) assert.equal((await f.req('world/transfer',target,await f.command(target,'alice'))).stage,'DONE');
  const {folder,projectId,clock}=f.config;
  await f.close();const unlock=acquireWriter(folder),expected=[];
  const store=openStore({file:join(folder,'universe.sqlite'),worldInstanceId:'ema-universe-v1',projectId,clock});
  try {
    const memory=personalMemory({store,folder});
    const segments=store.db.prepare("SELECT * FROM life_segments WHERE personaId='alice' ORDER BY generation").all();
    assert.equal(segments.length,3);
    store.tx(()=>{
      for (let i=0;i<44;i++) {
        const {soulId,generation,worldInstanceId:origin,startTick}=segments[Math.floor(i/15)];
        const known=i%15!==0,owner=i%15!==7,title=owner?`海边${i}`:'隐藏干扰';
        const {memoryId}=memory.commit({soulId,generation,origin,category:'note',sourceId:`diary-${i}`,owner,self:true,
          permissionVersion:1,tick:known?startTick:null,body:{kind:'diary',title,text:'合成日记'}},randomUUID());
        if (owner) expected.push({generation,known,title,memoryId});
      }
    });
  } finally {store.close();unlock();}
  expected.sort((a,b)=>b.generation-a.generation || Number(b.known)-Number(a.known) || (b.memoryId>a.memoryId?1:-1));
  await f.boot();[a,b]=await f.list();
  const read=(opts,status)=>page(f,a,'alice','diary',opts,status);
  const first=await read(),second=await read({cursor:first.nextCursor});
  const state=await f.state(a);
  await f.req('message',a,{version:state.version,room:'public',text:'问候',mention:null});
  const third=await read({cursor:second.nextCursor});
  assert.deepEqual([first,second,third].map(r=>r.items.length),[20,20,1]);
  assert.equal(first.prevCursor,null);assert.equal(third.nextCursor,null);
  const items=[...first.items,...second.items,...third.items];
  assert.deepEqual(items.map(x=>x.title),expected.map(x=>x.title));
  assert.equal(items.filter(x=>x.precision==='segment' && x.at===null).length,3);
  assert.doesNotMatch(JSON.stringify(items),/soulId|worldInstanceId|memoryId|origins|editTarget|隐藏干扰/);
  const mid=await read({anchorRef:items[18].anchorRef});
  const newer=await read({cursor:mid.prevCursor}),older=await read({cursor:mid.nextCursor});
  assert.deepEqual([...newer.items,...mid.items,...older.items],items);
  await page(f,a,'bob','diary',{cursor:first.nextCursor},409);
  assert.equal((await page(f,a,'bob','diary')).state,'empty');
  await read({filter:'diary',cursor:first.nextCursor},409);await read({origin:'fabricated'},400);
  await f.req('world/growth',a,{id:'alice',mode:'archive'},409);
  await f.req('growth',a,{id:'alice',version:1,tab:'profile',before:0},409);
  await page(f,b,'alice','diary',{},403);
  await change(f,b,'paused');
  assert.deepEqual((await read()).items,first.items);
  assert.match(f.read(null,`EXPLAIN QUERY PLAN SELECT * FROM memory_timeline WHERE soulId=? AND tab=? AND watermark<=?
    ORDER BY generation DESC,elapsed DESC,causal DESC,memoryId DESC LIMIT 20`,'alice','diary',99).map(r=>r.detail).join(' '),/memory_page/);
  await f.edit(b,"UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='alice'");
  [a,b]=await f.list();await read({cursor:first.nextCursor},409);
  const after=await read();assert.doesNotMatch(JSON.stringify(after),/隐藏干扰/);
  assert.equal(f.read(null,"SELECT count(*) n FROM memory_timeline WHERE tab='diary'")[0].n,27);
  assert.equal(f.calls(),0);
});

test('R16 · 同轮已读发送事实和本人认知跨多次穿越可查，原文仅留会话',async t=>{
  const actions=[];
  const f=await universeFixture(t,{catalogVersion:chatCatalogVersion,idleRhythm:'legacy30m',async generate({wire,permit}){
    assert.ok(permit(Buffer.byteLength(wire)));
    return {inputUnits:100,outputUnits:30,value:[actions.shift()??sdk.assistantText('')]};
  }});
  for(let i=0;i<3;i++) await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  let [a,b,c]=await f.list();await f.add(a,'alice');
  const move=async w=>assert.equal((await f.req('world/transfer',w,await f.command(w,'alice'))).stage,'DONE');
  const owner=async (w,tab='profile')=>page(f,w,(await f.state(w)).people[0].id,tab);
  const initial=await f.state(a),room=initial.people[0].session;
  await f.req('message',a,{version:initial.version,room,text:'第一封私信',mention:null});
  actions.push(tool('readChat',{}),tool('sendChat',{room,text:'第一封回信'}));await f.pulse(1);
  const [sent]=f.read(a,"SELECT at FROM town_messages WHERE sender='alice'");assert.ok(sent);
  actions.push(tool('remember',{operation:'store',kind:'preference',subject:'self',value:'旧日偏好'}));
  await f.pulse(1801);
  await move(b);
  const memory=await owner(b,'memory');
  assert.equal(memory.items.length,1);assert.equal(memory.items[0].category,'exchange');
  assert.match(memory.items[0].source,/已读与发送回执/);
  assert.doesNotMatch(JSON.stringify(memory),/私信|回信|room|seq|receipt|editTarget/);
  for (const target of [b,c,a,b]) {
    if (target!==b || (await f.state(b)).people.length===0) await move(target);
    assert.equal((await owner(target)).items.filter(r=>r.text.includes('旧日偏好')).length,1);
    assert.equal((await owner(target,'memory')).items.filter(r=>r.category==='exchange').length,1);
  }
  assert.equal(f.read(null,"SELECT count(*) n FROM memory_entries WHERE category='exchange'")[0].n,1);
});
