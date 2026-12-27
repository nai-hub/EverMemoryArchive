// R17-07/08. Scoped management commands, local receipts, personal projections
// and model inputs are real. Only the provider is a deterministic stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import {universeFixture} from './r16-universe-fixture.mjs';
import {orbitPack} from './r16-orbit-fixture.mjs';
import {sdk,tool,data} from './ab-fixture.mjs';

async function setup(t) {
  const inputs=[],outputs=[],steps=[];
  const f=await universeFixture(t,{idleRhythm:'legacy30m',sdk:{...sdk,toolCallOutput(args){
    outputs.push(JSON.parse(args.output));return sdk.toolCallOutput(args);
  }},generate:async({wire,permit})=>{
    assert.ok(permit(Buffer.byteLength(wire)));inputs.push(data(JSON.parse(wire)));
    const step=steps.shift();return {inputUnits:100,outputUnits:30,value:[typeof step==='function'?step(inputs.at(-1)):step??sdk.assistantText('')]};
  }});
  const {req,read,state}=f;
  await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  f.advance(10);
  const worldPack=orbitPack();
  const {summary}=await req('world-pack/validate',null,{worldPack});
  await req('world/create',null,{worldPack,summary,confirmed:true});
  const [a,b]=await f.list();await f.add(a,'alice');
  const move=async target=>{
    const cmd=await f.command(target,'alice');
    const r=await req('world/transfer',target,cmd);assert.equal(r.stage,'DONE');
    assert.deepEqual(await req('world/transfer',target,cmd),r);return r;
  };
  const page=async w=>(await req('growth',w,{schemaVersion:2,id:'alice',tab:'growth',filter:'passage',cursor:null})).items;
  const ask=async(w,id,query,room)=>{
    const current=await state(w);
    await req('message',w,{version:current.version,room:room??current.people.find(p=>p.id===id).session,
      mention:room==='public'?id:null,text:id==='dave'?'欢迎 alice 回来':'近来怎么样？'});
    const n=inputs.length;
    steps.push(typeof query==='string'?tool('recall',{query,scope:'personal',depth:'deep'}):query);
    await f.pulse(1);
    assert.equal(steps.length,0);return {view:inputs[n].memoryCues,answer:outputs.at(-1)};
  };
  const attempts=()=>[a,b].reduce((sum,w)=>sum+read(w,'SELECT count(*) n FROM gate_attempt')[0].n,0);
  return {...f,a,b,inputs,outputs,steps,move,page,ask,attempts};
}

test('R17-07 · completed A→B→A→B, one receipt per direction, owner page and personal recall after restart',async t=>{
  const f=await setup(t),{move,page,ask,read,a,b,attempts}=f;
  await move(b);await f.pulse(1);
  const first=await page(b);
  assert.equal(first[0].title,'首次来到');assert.equal(first[0].text,'轨道站');
  assert.equal(attempts(),0);
  await move(a);await f.pulse(1);await move(b);await f.pulse(1);
  await f.close();await f.boot();const [,target]=await f.list();
  const rows=await page(target);
  assert.deepEqual(rows.map(x=>x.title),['再次回到','离开原世界','再次回到','离开原世界','首次来到','离开原世界']);
  assert.doesNotMatch(JSON.stringify(rows),/transferId|soulId|receipt|eventId|故乡|兴奋/);
  const counts=()=>read(null,'SELECT count(*) n FROM memory_reinforcement')[0].n;
  const before=counts();await page(target);await page(target);assert.equal(counts(),before);
  assert.equal(attempts(),0);
  const {view,answer}=await ask(target,'alice','归来','public');
  assert.match(JSON.stringify(view.workingMemory),/再次回到/);
  assert.ok(answer.memories.some(x=>x.description.worldName==='轨道站' && x.description.visit==='再次回到'));
  assert.doesNotMatch(JSON.stringify(answer),/transferId|soulId|receipt|eventId|重逢|兴奋/);
  const direct=await ask(target,'alice','重返轨道站');
  assert.deepEqual(direct.answer.memories.map(r=>r.description.visit),['再次回到']);
  assert.equal(direct.answer.memories[0].description.cause,'administrative');
  assert.doesNotMatch(JSON.stringify(answer),/administrative|voluntary/);
  assert.equal(read(b,"SELECT count(*) n FROM facts WHERE kind='resident.arrived'")[0].n,2);
  assert.equal(read(null,"SELECT count(*) n FROM memory_inbox WHERE consumerId='personal' AND purpose='memory' AND filtered=0")[0].n>=6,true);
  assert.equal(read(null,"SELECT count(*) n FROM memory_entries WHERE category='passage'")[0].n,6);
});

test('R17-07 · witnesses receive only their own sighting; prior contact and a later report are separate evidence',async t=>{
  const f=await setup(t),{a,b,add,read,ask,move}=f;
  await add(a,'bob');
  const spoken=await ask(a,'alice',({scene})=>tool('say',{targetRef:scene.actors.find(p=>p.name==='bob').actorRef,text:'下午好'}));
  assert.equal(spoken.answer.status,'committed');
  await f.pulse(1);
  await move(b);await f.pulse(1);
  await add(a,'carol');await add(a,'dave');
  await f.edit(a,"UPDATE social_actor_state SET occluded=1 WHERE personaId='dave'");
  const [home]=await f.list();
  await move(home);await f.pulse(1);
  const seen=read(home,`SELECT o.recipientRef id,o.payload,i.filtered FROM facts f JOIN outbox o USING(eventId)
    JOIN inbox i USING(eventId,consumerId,recipientRef,purpose) WHERE f.kind='resident.arrived' AND o.state='confirmed' ORDER BY id`);
  assert.deepEqual(seen.map(r=>r.id),['alice','bob','carol']);
  for(const row of seen) {
    assert.equal(row.filtered,0);
    assert.deepEqual(Object.keys(JSON.parse(row.payload)).sort(),['name','place','self']);
    assert.equal(JSON.parse(row.payload).self,row.id==='alice');
  }
  for (const who of ['bob','carol']) {
    const {answer}=await ask(home,who,'alice');
    const arrived=answer.memories.find(r=>r.source==='resident.arrived');
    assert.equal(arrived.description.self,false);
    assert.doesNotMatch(JSON.stringify(arrived),/visit|worldName|轨道站|重逢|回到/);
    assert.equal(answer.memories.some(r=>r.source==='social.spoken'),who==='bob');
    assert.equal(read(home,`SELECT count(*) n FROM social_event_peers p JOIN cognition_history h USING(eventId,personaId)
      WHERE p.peerId='alice' AND p.personaId=? AND h.source='social.spoken'`,who)[0].n,Number(who==='bob'));
  }
  const late=await ask(home,'dave',tool('readRoom',{limit:5}),'public');
  assert.ok(late.answer.entries.some(e=>e.text==='欢迎 alice 回来'));
  assert.ok(read(home,`SELECT projection FROM cognition_history WHERE personaId='dave' AND source='message.received'`)
    .some(r=>JSON.parse(r.projection).category==='reported'));
  assert.doesNotMatch(JSON.stringify(late.view),/重逢|轨道站|再次回到/);
  assert.equal(read(home,"SELECT count(*) n FROM cognition_history WHERE personaId='dave' AND source='resident.arrived'")[0].n,0);
});

test('R17-07 · local arrival without DONE is not a return; recovery neither republishes nor schedules a model call',async t=>{
  const f=await setup(t);await f.move(f.b);await f.pulse(1);
  await f.edit(null,`CREATE TRIGGER hold_done BEFORE UPDATE OF stage ON soul_transfers
    WHEN NEW.stage='DONE' BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  const [home]=await f.list();const command=await f.command(home,'alice');
  const interrupted=await f.req('world/transfer',home,command);
  assert.equal(interrupted.stage,'ARRIVED');
  const count=()=>f.read(home,"SELECT count(*) n FROM facts WHERE kind='resident.arrived'")[0].n;
  assert.equal(count(),1);
  assert.equal(f.read(null,"SELECT count(*) n FROM memory_entries WHERE category='passage' AND sourceId=?",interrupted.transferId)[0].n,0);
  assert.equal((await f.state(home)).people.length,0);
  await f.edit(null,'DROP TRIGGER hold_done');
  const [target]=await f.list();const done=await f.req('world/transfer',target,command);
  assert.equal(done.stage,'DONE');assert.equal(done.transferId,interrupted.transferId);
  assert.equal((await f.page(target))[0].title,'再次回到');assert.equal(count(),1);assert.equal(f.attempts(),0);
});

test('R17-07 · legacy label read through completed evidence only; insufficient proof stays neutral',async t=>{
  const f=await setup(t);await f.move(f.b);await f.pulse(1);await f.move(f.a);await f.pulse(1);
  // Simulate the pre-M3 owner rows in a closed, disposable registry only.
  await f.edit(null,`UPDATE memory_revisions SET body=json_set(json_remove(body,'$.eventId','$.receiptProof'),'$.title','来到新世界')
    WHERE memoryId IN (SELECT memoryId FROM memory_entries WHERE category='passage' AND causal=-1)`);
  const [a]=await f.list();
  assert.deepEqual((await f.page(a)).map(r=>r.title),['再次回到','离开原世界','首次来到','离开原世界']);
  assert.equal((await f.ask(a,'alice','归来')).answer.memories[0].description.visit,'再次回到');
  await f.edit(null,`UPDATE soul_transfers SET isReturn=0 WHERE generation=3`);
  const [home]=await f.list();
  assert.equal((await f.page(home))[0].title,'抵达');
  assert.equal((await f.ask(home,'alice','归来')).answer.memories.length,0);
  assert.equal(f.read(null,"SELECT count(*) n FROM memory_revisions WHERE json_extract(body,'$.title')='来到新世界'")[0].n,2);
});
