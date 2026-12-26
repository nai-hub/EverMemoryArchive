import assert from 'node:assert/strict';
import test from 'node:test';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {cognition} from '../src/cognition.mjs';

function fixture(t) {
  const store=openStore({file:':memory:',worldInstanceId:'B',projectId:'test',clock:()=>100000});
  t.after(store.close);
  const actors=runtime(store),personaId='atori';
  actors.register({personaId,profile:'test',tools:['recall']});
  const wake=actors.signal({personaId,sourceId:'life',contentRef:'initiative',deadline:160000});
  actors.confirm(actors.consume(wake));
  return {shared:{...store,clock:()=>100,person:actors.person},c:actors.claim(personaId)};
}

test('R17-02 · 第129条本人称呼与另一自称并存，不被主人称呼挤掉',t=>{
  const {shared,c}=fixture(t);
  const rows=[];
  function add(kind,value) {
    rows.push({memoryId:`id-${rows.length}`,revision:1,pastWorld:true,independent:true,
      body:{kind,value,subject:kind==='owner_alias'?'owner':'self',salience:1,updatedAt:1000-rows.length,visibility:'public'}});
  }
  for(let i=0;i<8;i++) add('owner_alias',`主人称呼${i}`);
  for(let i=0;i<120;i++) add('fact',`近况${i}`);
  add('self_alias','有人叫我小雨，我不这样自称');
  add('self_alias','阿晴');
  // Simulate only the personal list port; run the actual turn and I03 projection.
  const personal={list(ctx,category,{kind,limit,purpose}) {
    if(category!=='cognition') return [];
    assert.equal(ctx.personaId,c.personaId);
    assert.ok(['context','recall'].includes(purpose));
    return rows.filter(r=>!kind || r.body.kind===kind).slice(0,limit);
  }};
  const memory=cognition({...shared,personal});
  for(const room of ['public','private']) {
    const {aliases}=memory.emerge({...c,room},'',{bionicMemory:true,promptCompact:true}).personaCognitions;
    assert.deepEqual(aliases.filter(a=>a.kind==='self_alias').map(a=>a.value),['有人叫我小雨，我不这样自称','阿晴']);
    assert.ok(aliases.some(a=>a.kind==='owner_alias'));
    assert.ok(aliases.length<=6);
    assert.ok(aliases.every(a=>!a.vis));
    const recalled=memory.recall({...c,room},{query:'阿晴',scope:'cognitions'});
    assert.deepEqual(recalled.memories.map(r=>r.value),['阿晴']);
    assert.equal(recalled.memories[0].visibility,'personal');
  }
});

test('R17-03 · 初始化不得替本人解释旧昵称或补写喜好',t=>{
  const {shared,c}=fixture(t);
  cognition(shared).recordCognition({personaId:c.personaId,kind:'self_alias',subject:'self',value:'莉莉好不好',at:100});
  const read=()=>shared.db.prepare('SELECT value,updatedAt FROM persona_cognitions WHERE personaId=?').get(c.personaId);
  const before=read();
  assert.equal(before.value,'莉莉好不好');
  cognition(shared);
  assert.deepEqual(read(),before);
});
