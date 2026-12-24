import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {originalModel} from '../src/town-models.mjs';
import {sdk,tool,result} from './ab-fixture.mjs';
import {orbitPack} from './r16-orbit-fixture.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';

const owner=({worldInstanceId,scope,runGeneration})=>({worldInstanceId,scope,runGeneration});
const preset=({id,version})=>({presetId:id,version});
const preview=(f,worldPack)=>f.req('world-pack/validate',null,{worldPack});
const confirm=(f,{worldPack,summary},confirmed=true,status=200)=>f.req('world/create',null,{worldPack,summary,confirmed},status);
function blank() {
  const p=orbitPack();
  p.meta.theme={accent:'#437473',surface:'mist'};
  Object.assign(p.environment,{cycleMode:'custom_cycle',cycleSeconds:600,lightCurve:[
    {startSec:0,endSec:360,phase:'dawn',naturalLit:true,sleepFactor:0.5},
    {startSec:360,endSec:600,phase:'night',naturalLit:false,sleepFactor:1},
  ]});
  return p;
}

test('R16-08 · locate faults, preserve deliberate darkness and recheck the approved draft',async t=>{
  const f=await universeFixture(t);
  for (const [path,change] of [
    ['places[1].id',p=>p.places[1].id='hub'],
    ['places[1].connectIds',p=>p.places.forEach(site=>site.connectIds=[])],
    ['environment.lightCurve[1].startSec',p=>p.environment.lightCurve[1].startSec++],
    ['entities[0].defId',p=>p.entities[0].defId='unknown'],
    ['catalog.tagGroups[0].tag',p=>p.catalog.tagGroups={'bad tag':['alloy']}],
    ['catalog.cookbook.pages[0]',p=>p.catalog.cookbook={entityId:'cookbook',placeId:'deck',name:'餐单',pages:['','第二页']}],
    ['ecology.spawnPool[0].placeIds',p=>p.ecology.spawnPool[0].placeIds=['unknown']],
  ]) {
    const p=blank();change(p);
    const {errors:[error],summary}=await preview(f,p);
    assert.equal(error.path,path);assert.ok(error.message && error.hint);assert.equal(summary,undefined);
    await confirm(f,{worldPack:p,summary:'fake'},true,400);
  }
  const p=orbitPack();p.catalog.systemFixtures=[];p.environment.cycleMode='perpetual_night';
  const {warnings,summary}=await preview(f,p);
  assert.ok(warnings.some(w=>w.path==='environment.cycleMode' && w.requiresConfirmation));
  await confirm(f,{worldPack:p,summary},false,400);
  p.meta.name='新的名字';await confirm(f,{worldPack:p,summary},true,400);
  assert.deepEqual(await f.list(),[]);
  await confirm(f,{worldPack:p,...await preview(f,p)});
  const [w]=await f.list();assert.equal(w.residents,0);
  assert.equal(f.read(w,"SELECT count(*) n FROM world_entities WHERE defId='fixture.glow'")[0].n,0);
  assert.equal(f.calls(),0);
});

test('R16-08 · resource hints follow expanded tags, active pools, placed stations and chained recipes',async t=>{
  const f=await universeFixture(t),p=blank();
  p.catalog.tagGroups={alloy:['metal']};p.recipes[0].requiredTags=['metal'];
  p.entities=p.entities.filter(e=>e.id!=='bar');
  p.catalog.defs.find(d=>d.defId==='part.chip').tags=['filter'];
  p.catalog.defs.push({defId:'drink',name:'淡水',kind:'consumable',tags:['water'],salienceTier:2,affordances:[],consumable:{kind:'water',total:1,portions:1}});
  p.recipes.unshift({...p.recipes[0],name:'制水',id:'distill',requiredTags:['filter'],outputDefId:'drink'});
  const valid=await preview(f,p);
  assert.deepEqual(valid.errors,[]);assert.ok(!valid.warnings.some(w=>/饮水|工位|材料/.test(w.message)));
  assert.ok(valid.info.some(i=>i.message.includes('淡水')));
  p.ecology.spawnPool[0].limit=0;
  const missing=await preview(f,p);
  assert.ok(missing.warnings.some(w=>w.requiresConfirmation && /饮水/.test(w.message)));
  assert.equal(missing.warnings.filter(w=>!w.requiresConfirmation && /材料/.test(w.message)).length,2);
  p.entities=[];assert.ok((await preview(f,p)).warnings.some(w=>!w.requiresConfirmation && /工位/.test(w.message)));
  assert.deepEqual(await f.list(),[]);
});

test('R16-08 · all-dark cycles need confirmation, while a system lamp lights the world without providing a station',async t=>{
  const f=await universeFixture(t),p=blank();
  p.environment.lightCurve[0].naturalLit=false;
  p.catalog.templates.push('bed');
  p.catalog.defs.push({defId:'cot',kind:'fixture',name:'床',tags:[],salienceTier:2,template:'bed',affordances:['lie_down','get_up']},
    {defId:'jug',kind:'consumable',name:'水',tags:[],salienceTier:2,affordances:[],consumable:{kind:'water',total:1,portions:1}});
  p.entities.push({id:'cot',defId:'cot',placeId:'hub'},{id:'jug',defId:'jug',placeId:'hub'});
  p.catalog.defs.find(d=>d.defId==='fixture.glow').affordances=['assemble'];
  p.recipes[0].applianceTemplates=['lamp'];
  const darkness=w=>w.path==='environment.lightCurve' && w.requiresConfirmation;
  const lit=await preview(f,p);
  assert.deepEqual(lit.errors,[]);assert.ok(!lit.warnings.some(w=>w.requiresConfirmation));
  assert.ok(lit.warnings.some(w=>w.path==='recipes[0]' && /工位/.test(w.message) && !w.requiresConfirmation));
  assert.ok(!lit.info.some(i=>i.path==='recipes[0]'));
  // Keeping the beacon in a rules-only share cannot create a supply of drinking water.
  const water=structuredClone(p);
  water.entities=water.entities.filter(e=>e.id!=='jug');water.recipes[0].outputDefId='jug';
  for (const mode of ['rules','initial']) {
    const {archive}=await f.req('world/export',null,{mode,worldPack:water});
    const imported=await f.req('world/import',null,{archive});
    assert.ok(imported.warnings.some(w=>w.path==='recipes[0]' && /工位/.test(w.message)));
    assert.ok(imported.warnings.some(w=>w.requiresConfirmation && /饮水/.test(w.message)));
    assert.ok(!imported.warnings.some(darkness));
    await confirm(f,imported,false,400);
  }
  p.catalog.systemFixtures=[];
  const dark=await preview(f,p);assert.ok(dark.warnings.some(darkness));
  assert.equal(dark.warnings.filter(w=>w.requiresConfirmation).length,1);
  await confirm(f,{worldPack:p,summary:dark.summary},false,400);
  p.environment.lightCurve[0].naturalLit=true;
  assert.ok(!(await preview(f,p)).warnings.some(darkness));
  p.environment.lightCurve[0].naturalLit=false;p.environment.enabled=false;
  assert.ok(!(await preview(f,p)).warnings.some(darkness));
  assert.deepEqual(await f.list(),[]);
});

test('R16-08/11 · a separately created resident talks and moves via native references, then reopens in place',async t=>{
  const actions=[()=>tool('observe'),i=>tool('move',{destinationRef:result(i).destinations[0].destinationRef}),()=>tool('sendChat',{room:born.people[0].session,text:'我到了。'})];
  const f=await universeFixture(t,{models:[originalModel],async generate({wire,permit}) {
    assert.ok(permit(Buffer.byteLength(wire)));
    return {inputUnits:100,outputUnits:40,value:[actions.shift()?.(JSON.parse(wire))??sdk.assistantText('')]};
  }});
  const worldPack=blank();await confirm(f,{worldPack,...await preview(f,worldPack)});
  const [w]=await f.list();assert.equal(w.residents,0);
  const born=await f.add(w,'nova');
  await f.req('message',w,{room:born.people[0].session,text:'观测台在哪里？',mention:null,version:born.version});
  await f.pulse(1);
  assert.equal(actions.length,0);
  await f.close();await f.boot();
  const [opened]=await f.list();assert.equal(opened.worldInstanceId,w.worldInstanceId);
  const state=await f.state(opened);assert.equal(state.people[0].id,'nova');
  assert.ok(state.messages.some(m=>m.text==='我到了。'));
  assert.equal(f.read(opened,'SELECT place FROM world_actors')[0].place,'deck');
  const effects=f.read(opened,`SELECT n.state,f.kind FROM native_calls n JOIN world_calls w ON w.receipt_id=n.receiptId
    JOIN facts f ON f.receiptId=n.receiptId WHERE n.callId=json_extract(w.origin,'$.callId') AND json_extract(w.origin,'$.name')='move'`);
  assert.equal(effects.length,1);assert.equal(effects[0].state,'returned');
});

test('R16-09 · scoped creation snapshots exclude later objects, residents and chat in both share modes',async t=>{
  const f=await universeFixture(t),{req}=f;
  const [sea,loft]=(await req('worlds')).presets;
  assert.equal((await req('world/template',null,preset(sea),400)).error,'UNSUPPORTED_TEMPLATE');
  const copy=await req('world/template',null,preset(loft));
  assert.match(copy.worldPack.id,/^owner\./);
  assert.deepEqual(await f.list(),[]);
  await req('world/create',null,preset(loft));
  const [w]=await f.list();const person=await f.add(w,'privateResident');
  await req('message',w,{room:person.people[0].session,version:person.version,text:'私信标记',mention:null});
  await req('build',w,{version:(await f.state(w)).version,kind:'item',placeId:'loft',name:'后来摆放的书签'});
  await req('world/template',null,{...owner(w),scope:'stale'},409);
  await req('world/export',null,{...owner(w),mode:'initial',runGeneration:w.runGeneration-1},409);
  const initial=await req('world/template',null,owner(w));
  assert.deepEqual({...initial.worldPack,id:copy.worldPack.id},copy.worldPack);
  for (const mode of ['rules','initial']) {
    const {archive}=await req('world/export',null,{...owner(w),mode});
    const draft=await req('world/import',null,{archive});
    assert.equal(draft.mode,mode);assert.deepEqual(draft.errors,[]);
    assert.doesNotMatch(JSON.stringify(draft),/privateResident|私信标记|后来摆放的书签/);
    assert.deepEqual(draft.worldPack.catalog.systemFixtures,copy.worldPack.catalog.systemFixtures);
    assert.deepEqual(draft.worldPack.entities,mode==='rules'?undefined:copy.worldPack.entities);
    assert.equal((await f.list()).length,mode==='rules'?1:2);
    await confirm(f,draft);
  }
  await req('world/import',null,{archive:Buffer.from('backup.ema').toString('base64')},400);
  await f.close();await f.boot();
  assert.deepEqual((await f.list()).map(w=>w.residents),[1,0,0]);assert.equal(f.calls(),0);
});

test('R16-10 · one owner request at zero worlds uses I04 and the shared budget, never auto-creates or retries',async t=>{
  const calls=[];
  const f=await universeFixture(t,{draftRoute:async()=>({model:originalModel,sdk,generate:async ({wire,permit})=>{
    assert.ok(permit(Buffer.byteLength(wire)));calls.push(JSON.parse(wire));
    return {inputUnits:300,outputUnits:600,value:[sdk.assistantText(JSON.stringify(blank()))]};
  }})});
  const cmd={requestId:randomUUID(),idea:'试做一座观测站'};
  const draft=await f.req('world/ai-draft',null,cmd);
  assert.deepEqual(draft.worldPack,blank());assert.deepEqual(draft.errors,[]);
  assert.deepEqual(calls[0].tools,[]);assert.equal(calls[0].messages.length,1);assert.equal(calls[0].messages[0].payload.text,cmd.idea);
  const budget=await f.req('app/budget');assert.ok(budget.spent>0);assert.equal(budget.pending,0);
  await f.close();await f.boot();
  await f.req('world/ai-draft',null,cmd,409);
  await f.req('world/ai-draft',null,{...cmd,idea:'别的构想'},409);
  assert.equal(calls.length,1);assert.deepEqual(await f.req('app/budget'),budget);
  assert.deepEqual(await f.list(),[]);assert.equal(existsSync(join(f.config.folder,'worlds')),false);
  const [row]=f.read(null,'SELECT * FROM universe_attempts');
  assert.equal(f.read(null,'SELECT count(*) n FROM universe_attempts')[0].n,1);
  assert.equal(row.subjectKey,'host:owner');assert.equal(row.worldInstanceId,null);assert.equal(row.state,'settled');
  await confirm(f,draft);const [w]=await f.list();assert.equal(w.residents,0);
  assert.equal((await f.state(w)).appBudget.spent,budget.spent);
});

test('R16-10 · no configured route leaves the owner free to design and create manually',async t=>{
  const f=await universeFixture(t);
  await f.req('world/ai-draft',null,{idea:'光塔'},503);
  assert.deepEqual(await f.list(),[]);assert.equal(f.read(null,'SELECT * FROM gate_attempt').length,0);
  const worldPack=blank();await confirm(f,{worldPack,...await preview(f,worldPack)});
  assert.equal((await f.list()).length,1);assert.equal(f.calls(),0);
});


test('R16-09/10 · a non-owner cannot copy, export, import, validate or generate a design',async t=>{
  let routed=false;
  const f=await universeFixture(t,{viewer:'member',draftRoute:async()=>{routed=true;}});
  for (const op of ['world/template','world/export','world/import','world-pack/validate','world/ai-draft']) {
    await f.req(op,null,{idea:'浮岛'},403);
  }
  assert.equal(routed,false);
  assert.equal(f.read(null,'SELECT count(*) n FROM world_draft_tasks')[0].n,0);
  assert.equal(f.read(null,'SELECT count(*) n FROM world_registry')[0].n,0);
});
