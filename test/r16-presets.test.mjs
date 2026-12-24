import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {WORLD_PRESETS,worldSeed} from '../src/world-pack.mjs';
import {bindWorldPack} from '../src/world-pack-context.mjs';
import {openStore} from '../src/store.mjs';
import {openCore} from '../src/core.mjs';
import {fixturePolicy} from '../src/gate.mjs';
import {packSources} from '../src/world-agent.mjs';
import {seedPlaceEnvironment,enableEnvironment,applyWeatherSpan,evaluateEntityWetness,evaluatePlaceEnvironment,sleepLightFactor} from '../src/environment-rules.mjs';
import {originalModel} from '../src/town-models.mjs';
import {sdk,tool,result} from './ab-fixture.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';

const [,loft,garden]=WORLD_PRESETS;
const select=({id,version})=>({presetId:id,version});

test('R16-07 · the catalog is inert, versioned and distinct from an owner design',async t=>{
  const f=await universeFixture(t),{req,read}=f;
  const {worlds,presets}=await req('worlds');
  assert.deepEqual(worlds,[]);
  assert.deepEqual(presets.map(p=>[p.id,p.name]),[
    ['preset.seaside','海边小镇'],['preset.cyber_loft','雨夜霓虹公寓'],['preset.arcane_courtyard','浮空魔法庭院']]);
  assert.ok(presets.every(p=>p.tagline && p.loreSummary && !p.entities && !p.recipes));
  await req('world/create',null,{...select(loft),version:'0.0.0'},409);
  const copy=structuredClone(garden);copy.meta.name='个人设计';
  assert.ok((await req('world-pack/validate',null,{worldPack:copy})).errors.length);
  copy.id='owner.personal';assert.deepEqual((await req('world-pack/validate',null,{worldPack:copy})).errors,[]);
  assert.deepEqual(await f.list(),[]);
  const cmd={...select(garden),requestId:randomUUID()};
  const created=await req('world/create',null,cmd);
  assert.deepEqual(await req('world/create',null,cmd),created);
  await f.close();await f.boot();
  const opened=await f.list();assert.equal(opened.length,1);
  const [w]=opened;assert.equal(w.worldInstanceId,created.worldInstanceId);assert.equal(w.residents,0);
  assert.deepEqual(JSON.parse(read(w,'SELECT packJson FROM world_pack_manifests')[0].packJson),garden);
  assert.equal(f.calls(),0);
});

// Use the ordinary environment integrator with a controlled weather interval.
// No wait for a random weather opportunity, and no extra model requests.
test('R16-07 · outdoor weather, shelter and alternating starlight change exposure and sleep',t=>{
  for (const [pack,label] of [[loft,'酸雨'],[garden,'星雾']]) {
    const scope={projectId:'test',worldInstanceId:pack.id};
    const store=openStore({...scope,file:':memory:',clock:()=>0});
    const {db,tx}=store;bindWorldPack(db,pack);
    const core=openCore({...scope,store,policy:fixturePolicy});t.after(()=>core.close());
    core.seed({...worldSeed(pack),actors:[],sources:packSources(pack)});
    tx(()=>{seedPlaceEnvironment(db,pack.places);enableEnvironment(db);});
    const indoor=pack.places[0].id,outdoor=pack.places.find(p=>!p.sheltered).id;
    const {kind}=pack.environment.weatherKinds.find(w=>w.label===label);
    assert.ok(pack.environment.enabled && pack.ecology.weatherWeights[kind]>0);
    assert.ok(tx(()=>applyWeatherSpan(db,{effectId:'front',kind,startAt:0,endAt:3600,active:true,at:0})));
    const wet=id=>evaluateEntityWetness(db,{id:'sample',placeId:id},3600).wetness;
    assert.ok(wet(outdoor)>0);assert.equal(wet(indoor),0);
    assert.equal(evaluatePlaceEnvironment(db,outdoor,1).weatherLabel,label);
    if (pack===loft) {
      assert.equal(evaluatePlaceEnvironment(db,outdoor,43200).naturalLit,false);
      assert.equal(evaluatePlaceEnvironment(db,indoor,1).rainAudible,false);
      assert.equal(evaluatePlaceEnvironment(db,outdoor,1).rainAudible,true);
    } else {
      const {lightCurve,cycleSeconds}=pack.environment;
      const bright=lightCurve.find(s=>s.naturalLit),dark=lightCurve.find(s=>!s.naturalLit);
      const light=s=>evaluatePlaceEnvironment(db,outdoor,s.startSec);
      const sleep=s=>sleepLightFactor(db,outdoor,s.startSec,s.endSec).factor;
      assert.equal(light(bright).lit,true);assert.equal(light(dark).lit,false);
      assert.ok(sleep(bright)<sleep(dark));
      assert.equal(light(bright).phase,light({startSec:bright.startSec+cycleSeconds}).phase);
    }
  }
});

// Route concurrent idle wakes by configured model, never by parsing the prompt.
async function scene(t) {
  const other={...originalModel,id:'test/other',provider:'test',modelId:'other'};
  const actions=[],events=[],inputs=[];
  let actorModel=originalModel.id;
  const f=await universeFixture(t,{
    models:[originalModel,other],idleRhythm:'legacy30m',sdk:{...sdk,toolCallOutput(args){
      const event=sdk.toolCallOutput(args);events.push(JSON.parse(event.payload.output));return event;
    }},async generate({wire,permit,model}) {
      assert.ok(permit(Buffer.byteLength(wire)));
      const step=model.id===actorModel && actions.shift();
      if (step) inputs.push({model:model.id,wire});
      return {inputUnits:100,outputUnits:30,value:[step?step(JSON.parse(wire)):sdk.assistantText('')]};
    },
  },Math.floor(new Date(2026,1,1,10).getTime()/3600000)*3600000+60000);
  for (const p of WORLD_PRESETS) await f.req('world/create',null,select(p));
  const [a,b,c]=await f.list();
  const one=(w,q,...args)=>f.read(w,q,...args)[0];
  async function act(w,id,...steps) {
    const {version,people}=await f.state(w);
    await f.req('message',w,{version,room:people.find(p=>p.id===id).session,text:'离线样本',mention:null});
    actorModel=id==='bob'?other.id:originalModel.id;
    try {return await run(1,...steps);} finally {actorModel=originalModel.id;}
  }
  async function run(seconds,...steps) {
    const offset=events.length;actions.push(...steps);
    const batch=await f.pulse(seconds);
    assert.ok(batch.every(r=>r.status==='fulfilled'));
    const returned=events.slice(offset);
    assert.equal(returned.length,steps.length,JSON.stringify(returned));return returned;
  }
  async function transfer(w) {
    const budget=await f.req('app/budget');
    assert.equal((await f.req('world/transfer',w,await f.command(w,'alice'))).stage,'DONE');
    assert.deepEqual(await f.req('app/budget'),budget);
  }
  return {...f,a,b,c,one,act,run,transfer,other,inputs};
}
const observe=()=>tool('observe');
const move=name=>i=>tool('move',{destinationRef:result(i).destinations.find(d=>d.name===name).destinationRef});
const take=name=>i=>tool('take',{itemRef:result(i).items.find(item=>item.name===name).itemRef});
const remember=value=>()=>tool('remember',{operation:'store',kind:'preference',subject:'self',value});
const recall=(query,scope='all')=>()=>tool('recall',{query,scope});

async function craft(f,w,id,pack,place,materials,product) {
  const [recipe]=pack.recipes;
  const use=(action,inputs=[])=>i=>{
    const visible=result(i),bench=visible.facilities.find(d=>recipe.applianceTemplates.includes(d.template));
    const choice=bench.affordanceOptions.find(o=>o.affordance===action);
    const inputRefs=inputs.map(name=>visible.inventory.find(item=>item.name===name).itemRef);
    assert.ok(i.tools.some(t=>t.name==='use'));
    return tool('use',{targetRef:bench.facilityRef,affordanceRef:choice.affordanceRef,...(inputs.length && {inputRefs})});
  };
  const [,moved]=await f.act(w,id,observe,move(place));assert.equal(moved.status,'committed');
  if (pack===loft) {
    const [,off]=await f.act(w,id,observe,i=>{
      const lamp=result(i).facilities.find(v=>v.affordance==='switch_off');
      return tool('use',{targetRef:lamp.facilityRef,affordanceRef:lamp.affordanceRef});
    });
    assert.equal(off.status,'committed');assert.equal(off.lit,false);
  }
  for(const material of materials) {
    const [site,taken]=await f.act(w,id,observe,take(material));
    assert.ok(site.sights?.length);assert.equal(taken.status,'committed');
  }
  const [,back]=await f.act(w,id,observe,move(pack.places[0].name));
  assert.equal(back.status,'committed');
  // Tool grants depend on the initial scene. Start a new turn at the station.
  const [,made]=await f.act(w,id,observe,use(recipe.affordance,materials));
  assert.equal(made.stage,'processing',JSON.stringify(made));
  const job=f.one(w,'SELECT * FROM entity_craft_jobs WHERE personaId=?',id);
  assert.equal(job.readyAt-job.startedAt,recipe.durationSec);assert.ok(recipe.durationSec>0);
  await f.pulse(recipe.durationSec);
  const held=()=>f.one(w,'SELECT 1 FROM world_entities WHERE holderId=? AND defId=?',id,recipe.outputDefId);
  assert.ok(!held());
  const [,collected]=await f.act(w,id,observe,use('collect'));
  assert.equal(collected.stage,'collected');assert.equal(collected.output.name,product);assert.ok(held());
  assert.equal(f.one(w,'SELECT count(*) n FROM entity_craft_jobs').n,0);
  assert.equal(f.one(w,`SELECT count(*) n FROM world_effects WHERE json_extract(fact,'$.changes.craft.startReceiptId')=?`,job.startReceiptId).n,1);
}

test('R16-07 · gather under the stars, brew, collect, and remember in the courtyard',async t=>{
  const f=await scene(t),{c,act,run}=f;
  await f.add(c,'iris');
  await craft(f,c,'iris',garden,'浮空花圃',['星辰草','月光露'],'星露饮剂');
  const [,drank]=await act(c,'iris',observe,i=>tool('drink',{
    itemRef:result(i).inventory.find(v=>v.name==='星露饮剂').itemRef,
  }));
  assert.equal(drank.status,'committed');assert.equal(drank.portions,0);assert.equal(drank.body.thirst,'low');
  const [saved]=await run(1801,remember('喜欢在浮空花圃采星辰草'));
  assert.equal(saved.status,'remembered');
  const [found]=await act(c,'iris',recall('星辰草'));
  assert.match(JSON.stringify(found),/喜欢在浮空花圃采星辰草/);
});

test('R16-07 · shared past, a working night in the loft and a changed home on return',async t=>{
  const f=await scene(t),{a,b,c,act,run,one,req,state,read}=f;
  await f.add(a,'alice');await f.add(a,'bob');
  await req('settings',a,{id:'bob',version:(await state(a)).version,thinking:'low',sharing:false,
    chatModel:f.other.id,lifeModel:f.other.id});
  const bindings=()=>read(a,'SELECT personaId,soulId FROM town_presence ORDER BY personaId');
  const original=bindings();
  const [spoken]=await act(a,'alice',()=>tool('say',{text:'窗边有一只白鸥'}));
  assert.equal(spoken.status,'committed');
  const shared=one(a,"SELECT eventId FROM facts WHERE kind='social.spoken'");
  await f.transfer(b);
  const change='蓝纹陶罐';
  await req('build',a,{version:(await state(a)).version,kind:'item',placeId:'study',name:change});
  const start=f.inputs.length;
  await craft(f,b,'alice',loft,'露天停机坪',['回收零件包'],'电路板');
  // Check the actual inputs before either test query can introduce its own terms.
  const [local]=await act(a,'bob',observe);
  assert.ok(local.items.some(p=>p.name===change));
  for (const {model,wire} of f.inputs.slice(start)) {
    assert.doesNotMatch(wire,model===f.other.id?/塔内公寓|露天停机坪|电路板装配/:/蓝纹陶罐/);
  }
  const [unseen]=await act(b,'alice',recall(change));
  assert.equal(unseen.status,'unknown');
  const [away]=await act(a,'bob',recall('塔内公寓'));
  assert.equal(away.status,'unknown');
  const [view,saved]=await run(1801,observe,remember('喜欢塔内公寓的电路板装配工作'));
  assert.ok(view.facilities.some(p=>p.template==='workbench'));assert.equal(saved.status,'remembered');
  const live=await f.list();
  assert.deepEqual(live.map(w=>w.residents),[1,1,0]);
  assert.ok(live.every((w,i)=>w.tick>[a,b,c][i].tick));
  assert.deepEqual(read(a,'SELECT personaId FROM cognition_history WHERE eventId=? ORDER BY personaId',shared.eventId)
    .map(row=>row.personaId),['alice','bob']);
  const history=(w,id)=>JSON.stringify(read(w,`SELECT projection FROM cognition_history WHERE personaId=?
    UNION ALL SELECT body FROM cognition_soul WHERE personaId=?`,id,id));
  assert.doesNotMatch(history(b,'alice'),/蓝纹陶罐/);
  await f.transfer(a);
  assert.deepEqual(bindings(),original);
  assert.doesNotMatch(history(a,'alice'),/蓝纹陶罐/);
  assert.doesNotMatch(history(a,'bob'),/塔内公寓|电路板装配|露天停机坪/);
  const [home]=await act(a,'alice',observe);
  assert.ok(home.items.some(p=>p.name===change));assert.ok(home.actors.some(p=>p.name==='bob'));
  const [past,place]=await run(1801,recall('电路板装配','cognitions'),recall('塔内公寓','personal'));
  assert.ok(past.memories.some(m=>m.pastWorld && m.kind==='preference' && m.value==='喜欢塔内公寓的电路板装配工作'),JSON.stringify(past));
  assert.ok(place.memories.some(m=>m.pastWorld && m.source==='perception.local' &&
    m.description.place==='塔内公寓' && m.description.inventory.includes('电路板')));
  assert.equal(one(a,"SELECT count(*) n FROM world_entities WHERE defId='item.circuit_board'").n,0);
});
