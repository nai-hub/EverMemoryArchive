import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openUniverse} from '../src/universe.mjs';
import {acquireWriter} from '../src/town-maintenance.mjs';
import {card,world,sdk,create,tool,result} from './ab-fixture.mjs';
import {originalModel} from '../src/town-models.mjs';
import {orbitPack} from './r16-orbit-fixture.mjs';

async function fixture(t,{pack,options}={}) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-passage-')),folder=tmp.path;
  let api,time=Date.UTC(2026,1,1),calls=0;
  const config={folder,projectId:'test',automatic:false,clock:()=>time,options:{world,card,sdk,generate:async()=>{calls++;throw Error('unexpected');},...options}};
  const boot=async()=>{api=await openUniverse(config);};
  const close=()=>api.close();
  t.after(async()=>{await close();tmp.remove();});
  const path=w=>w?join(folder,'worlds',w.worldInstanceId,'town.sqlite'):join(folder,'universe.sqlite');
  const read=(w,q,...args)=>{const db=new DatabaseSync(path(w),{readOnly:true});try{return db.prepare(q).all(...args);}finally {db.close();}};
  async function edit(w,sql) {
    await close();const release=acquireWriter(folder),child=w && acquireWriter(join(folder,'worlds',w.worldInstanceId));
    try {const db=new DatabaseSync(path(w));try {db.exec(sql);} finally {db.close();}}finally {child?.();release();}
    await boot();
  }
  async function req(op,w,body,status=200,query) {
    const headers={'content-type':'application/json'};
    if (w) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
    const r=await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,body:body && (op==='growth'?body:{requestId:randomUUID(),...body}),query});
    assert.equal(r.status,status,`${op}: ${r.body.error}`);return r.body;
  }
  const list=async()=> (await req('worlds')).worlds;
  const state=w=>req('state',w);
  const add=async(w,id)=>req('create',w,{...create(id),version:(await state(w)).version});
  const preview=w=>req('world/transfer/preview',w);
  async function command(w,name) {
    const {candidates,target}=await preview(w);
    const c=candidates.find(p=>p.name===name);assert.ok(c);
    const {ref,generation,source}=c;return {requestId:randomUUID(),ref,generation,source,target};
  }
  await boot();
  for(let i=0;i<2;i++) {
    if (!i && pack) {
      const {summary}=await req('world-pack/validate',null,{worldPack:pack});
      await req('world/create',null,{worldPack:pack,summary,confirmed:true});
    } else await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
    time+=100000;
  }
  const [a,b]=await list();await add(a,'alice');await add(a,'bob');
  return {a,b,config,req,read,edit,list,state,add,preview,command,boot,close,calls:()=>calls,pulse:async(seconds=60)=>{time+=seconds*1000;return api.pulse();}};
}

test('R16-06 · idempotent round trip, distinct local names, one residence, original identity and no charge',async t=>{
  const f=await fixture(t);const {a,b,read,state,req}=f;
  const [old]=read(a,"SELECT * FROM people WHERE personaId='alice'");
  const [soul]=read(a,"SELECT soulId FROM town_presence WHERE personaId='alice'");
  const budget=await req('app/budget');await f.add(b,'alice');
  const preview=await f.preview(b);assert.equal(preview.candidates.length,2);assert.ok(preview.landings.length);
  const command=await f.command(b,'alice');
  await req('world/transfer',b,{...command,placeId:'invalid'},400);
  await req('world/transfer',b,{...command,generation:3},409);
  await req('world/transfer',a,command,409);
  const done=await req('world/transfer',b,command);
  assert.equal(done.stage,'DONE',JSON.stringify(done));assert.equal(done.issue,null);
  assert.deepEqual(await req('world/transfer',b,command),done);
  assert.deepEqual(await req('world/transfer/status',b,null,200,{transferId:done.transferId}),done);
  await req('world/transfer',b,{...command,placeId:preview.landings[0].id},409);
  const absent=await state(a);assert.deepEqual(absent.people.map(p=>p.id),['bob']);
  assert.equal(absent.world.actors.some(p=>p.id==='alice'),false);
  await req('session',a,{version:absent.version,id:'alice'},404);
  const [local]=read(b,'SELECT * FROM town_presence WHERE soulId=?',soul.soulId);
  assert.notEqual(local.personaId,'alice');assert.equal(local.state,'PRESENT');assert.equal(local.generation,2);
  const back=await f.preview(a);
  const traveler=back.candidates.find(p=>p.generation===2);
  assert.ok(traveler);
  const returned=await req('world/transfer',a,{source:traveler.source,target:back.target,ref:traveler.ref,generation:2});
  assert.equal(returned.stage,'DONE',JSON.stringify(returned));
  assert.equal(read(a,"SELECT profile FROM people WHERE personaId='alice'")[0].profile,old.profile);
  assert.equal(read(a,"SELECT count(*) n FROM town_sessions WHERE persona='alice'")[0].n,1);
  assert.equal(read(null,'SELECT count(*) n FROM soul_registry')[0].n,3);
  const [r]=read(null,'SELECT * FROM soul_residency WHERE soulId=?',soul.soulId);
  assert.equal(r.worldInstanceId,a.worldInstanceId);assert.equal(r.generation,3);assert.equal(r.transferId,null);
  assert.equal(read(a,"SELECT count(*) n FROM facts WHERE kind='resident.arrived'")[0].n,1);
  assert.equal(read(b,"SELECT count(*) n FROM facts WHERE kind='resident.arrived'")[0].n,1);
  assert.ok(read(a,'SELECT * FROM town_passages').every(p=>!p.privateState));
  await f.close();await f.boot();const [x,y]=await f.list();
  assert.equal((await state(x)).people.length,2);assert.equal((await state(y)).people.length,1);
  assert.deepEqual(await req('app/budget'),budget);assert.equal(f.calls(),0);
});

test('R16-06 · restart after target staging resumes from receipts exactly once',async t=>{
  const f=await fixture(t);
  await f.edit(null,`CREATE TRIGGER hold_stage BEFORE UPDATE OF stage ON soul_transfers WHEN NEW.stage='ASSIGNED'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  const [a,b]=await f.list();const command=await f.command(b,'alice');
  const r=await f.req('world/transfer',b,command);assert.equal(r.stage,'STAGED',JSON.stringify(r));
  assert.equal((await f.state(b)).people.length,0);assert.equal((await f.state(a)).people.length,1);
  const {worldInstanceId,revision,runGeneration,scope}=a;
  await f.req('world/mode',null,{worldInstanceId,revision,runGeneration,scope,mode:'paused'},409);
  await f.edit(null,'DROP TRIGGER hold_stage');
  const [x,y]=await f.list();
  const done=await f.req('world/transfer',y,command);assert.equal(done.stage,'DONE');assert.equal(done.transferId,r.transferId);
  assert.equal((await f.state(x)).people.length,1);assert.equal((await f.state(y)).people.length,1);
  for (const w of [x,y]) assert.equal(f.read(w,'SELECT count(*) n FROM town_passages')[0].n,1);
  assert.equal(f.calls(),0);
});

test('R16-06 · interrupted preparation fences a single resident and reserves their target ID',async t=>{
  const f=await fixture(t);
  await f.edit(null,`CREATE TRIGGER hold_prepare BEFORE UPDATE OF stage ON soul_transfers WHEN NEW.stage='IN_TRANSIT'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  const [a,b]=await f.list();const command=await f.command(b,'alice');
  const r=await f.req('world/transfer',b,command);assert.equal(r.stage,'PREPARED');
  assert.deepEqual((await f.state(a)).people.map(p=>p.id),['bob']);
  await f.req('create',b,{...create('alice'),version:(await f.state(b)).version},409);
  await f.add(b,'other');await f.pulse();
  await f.edit(null,'DROP TRIGGER hold_prepare');
  const [,y]=await f.list();const done=await f.req('world/transfer',y,command);
  assert.equal(done.stage,'DONE');assert.equal(done.transferId,r.transferId);
  assert.equal((await f.state(y)).people.length,2);
});

test('R16-06 · a closed landing requires a scoped re-selection on the same transfer',async t=>{
  const f=await fixture(t);
  await f.edit(null,`CREATE TRIGGER hold_stage BEFORE UPDATE OF stage ON soul_transfers WHEN NEW.stage='ASSIGNED'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  const [,b]=await f.list(),[spawn,other]=(await f.preview(b)).landings;
  const r=await f.req('world/transfer',b,{...await f.command(b,'alice'),placeId:other.id});
  assert.equal(r.stage,'STAGED');
  await f.edit(b,`UPDATE world_place_meta SET isPrivate=1 WHERE placeId='${other.id}'`);
  await f.edit(null,'DROP TRIGGER hold_stage');
  const [x,y]=await f.list(),{pending:[pending]}=await f.preview(y);
  assert.equal(pending.issue,'LANDING_REQUIRED');
  const resume={requestId:randomUUID(),transferId:r.transferId,version:pending.version,placeId:spawn.id};
  await f.req('world/transfer/resume',x,resume,409);
  await f.req('world/transfer/resume',y,{...resume,version:0},409);
  await f.req('world/transfer/resume',y,{...resume,placeId:other.id},400);
  const done=await f.req('world/transfer/resume',y,resume);
  assert.equal(done.stage,'DONE');assert.equal(done.transferId,r.transferId);
  assert.deepEqual(await f.req('world/transfer/resume',y,resume),done);
  assert.equal(f.read(y,"SELECT place FROM world_actors WHERE id='alice'")[0].place,spawn.id);
  assert.equal(f.read(x,"SELECT count(*) n FROM facts WHERE kind='resident.departed'")[0].n,1);
  assert.equal(f.read(y,"SELECT count(*) n FROM facts WHERE kind='resident.arrived'")[0].n,1);
});

test('R16-06 · native order, personal reflection, return, retrieve deposit and collect without duplicate materials',async t=>{
  const pack=orbitPack(),actions=[],events=[];
  pack.entities.push({id:'keepsake',defId:'part.chip',name:'备用芯片',placeId:'hub'});
  // Route concurrent SDK fixtures by a trusted local model selection, never
  // by parsing a prompt, display name or expected world scheduling order.
  const other={...originalModel,id:'test/other',provider:'test',modelId:'other'};let otherCalls=0;
  const options={models:[originalModel,other],idleRhythm:'legacy30m',sdk:{...sdk,toolCallOutput(args){
    const event=sdk.toolCallOutput(args);events.push(JSON.parse(event.payload.output));return event;
  }},generate:async({wire,permit,model})=>{
    assert.ok(permit(Buffer.byteLength(wire)));
    if (model.id===other.id) otherCalls++;
    const input=JSON.parse(wire),action=model.id===other.id?null:actions.shift();
    return {inputUnits:100,outputUnits:30,value:[action?action(input):sdk.assistantText('')]};
  }};
  const f=await fixture(t,{pack,options});const {a,b,req,state,read}=f;
  await req('settings',a,{id:'bob',version:(await state(a)).version,thinking:'high',sharing:false,chatModel:other.id,lifeModel:other.id});
  const one=(w,q,...params)=>read(w,q,...params)[0];
  const body=w=>one(w,"SELECT hunger,thirst,fatigue FROM mat_bodies WHERE personaId='alice'");
  const order=()=>one(a,"SELECT * FROM entity_craft_jobs WHERE entityId='bench'");
  const use=(view,action)=>{
    const bench=view.facilities.find(x=>x.template==='workbench');
    const option=bench.affordanceOptions.find(o=>o.affordance===action);
    return {targetRef:bench.facilityRef,affordanceRef:option.affordanceRef};
  };
  async function act(...steps) {
    const s=await state(a);const room=s.people.find(p=>p.id==='alice').session;
    await req('message',a,{version:s.version,room,text:'离线样本私信',mention:null});
    const offset=events.length;actions.push(...steps);
    await f.pulse(1);
    assert.equal(events.length-offset,steps.length,JSON.stringify(events.slice(offset)));
    return events.slice(offset);
  }
  const observe=()=>tool('observe');
  const [,taken,,started]=await act(observe,i=>tool('take',{itemRef:result(i).items.find(x=>x.name==='备用芯片').itemRef}),
    observe,i=>tool('use',{...use(result(i),'assemble'),inputRefs:[result(i).items.find(x=>x.name==='合金').itemRef]}));
  assert.equal(taken.status,'committed');assert.equal(started.stage,'processing');const job=order();
  const before=await req('app/budget');
  const info=(await f.preview(b)).candidates.find(p=>p.name==='alice');assert.ok(info.items.includes('备用芯片'));
  assert.equal((await req('world/transfer',b,await f.command(b,'alice'))).stage,'DONE');
  assert.deepEqual(await req('app/budget'),before);assert.deepEqual(body(a),body(b));
  assert.equal(one(a,"SELECT personaId FROM entity_deposits WHERE entityId='keepsake'").personaId,'alice');
  assert.equal(one(b,"SELECT 1 FROM world_entities WHERE name='备用芯片'"),undefined);
  assert.doesNotMatch(JSON.stringify(read(b,'SELECT body FROM cognition_soul')),/离线样本私信/);
  assert.equal(one(b,"SELECT count(*) n FROM outbox JOIN facts USING(eventId) WHERE kind='resident.arrived' AND state!='confirmed'").n,1);
  actions.push(()=>tool('remember',{operation:'store',kind:'preference',subject:'self',value:'喜欢海蓝色纸鹤'}));
  actions.push(...['owner','self'].map(audience=>()=>tool('notebook',{operation:'create',kind:'diary',audience,
    title:'颜色',text:audience==='owner'?'分享的纸鹤':'不公开的纸鹤'})));
  await f.pulse(1801);
  assert.ok(one(b,"SELECT 1 FROM persona_cognitions WHERE value='喜欢海蓝色纸鹤'"),JSON.stringify(events.at(-1)));
  assert.ok(otherCalls>0);
  const midway=await req('app/budget');
  assert.equal((await req('world/transfer',a,await f.command(a,'alice'))).stage,'DONE');
  assert.deepEqual(await req('app/budget'),midway);assert.deepEqual(body(a),body(b));
  assert.ok(one(a,"SELECT 1 FROM cognition_soul WHERE category='cognition' AND body LIKE '%海蓝色纸鹤%'"));
  assert.ok(one(a,"SELECT 1 FROM cognition_soul WHERE category='history' AND json_extract(body,'$.source')='resident.arrived'"));
  const diary=await req('growth',a,{id:'alice',tab:'diary',before:0,version:(await state(a)).growthVersion});
  assert.match(JSON.stringify(diary),/分享的纸鹤/);assert.doesNotMatch(JSON.stringify(diary),/不公开的纸鹤/);
  assert.equal(one(a,'SELECT count(*) n FROM town_soul_notes').n,2);
  assert.equal(order().startReceiptId,job.startReceiptId);
  const [,retrieved,,collected]=await act(observe,i=>tool('take',{itemRef:result(i).items.find(x=>x.name==='备用芯片').itemRef}),
    observe,i=>tool('use',use(result(i),'collect')));
  assert.equal(retrieved.status,'committed');assert.equal(collected.stage,'collected');assert.equal(collected.remaining,0);
  assert.equal(one(a,"SELECT count(*) n FROM entity_deposits WHERE entityId='keepsake'").n,0);
  assert.equal(order(),undefined);
  assert.equal(one(a,`SELECT count(*) n FROM world_effects WHERE json_extract(fact,'$.changes.craft.startReceiptId')=?`,job.startReceiptId).n,1);
  assert.equal(one(a,"SELECT count(*) n FROM world_entities WHERE defId='part.chip' AND holderId='alice'").n,2);
  const offset=events.length;
  actions.push(()=>tool('recall',{query:'海蓝色纸鹤'}),()=>tool('recall',{query:'主舱'}));
  await f.pulse(1801);
  assert.match(JSON.stringify(events[offset]??null),/喜欢海蓝色纸鹤/);
  assert.match(JSON.stringify(events[offset+1]??null),/主舱/);
});

test('R16-06 · stale model result after a round trip is billed once but cannot act',async t=>{
  const sent=Promise.withResolvers(),release=Promise.withResolvers();let calls=0;
  const f=await fixture(t,{options:{async generate({permit,wire}) {
    assert.ok(permit(Buffer.byteLength(wire)));calls++;sent.resolve();await release.promise;
    return {inputUnits:1000,outputUnits:15,value:[tool('remember',{operation:'store',kind:'preference',subject:'self',value:'过期回应'})]};
  }}});
  const {a,b,state,req,read}=f,s=await state(a);
  await req('message',a,{version:s.version,room:s.people[0].session,text:'合成来信',mention:null});
  const turn=f.pulse(1);
  try {
    await Promise.race([sent.promise,turn.then(()=>assert.fail('turn did not call provider'))]);
    for (const w of [b,a]) assert.equal((await req('world/transfer',w,await f.command(w,'alice'))).stage,'DONE');
  } finally {release.resolve();await turn;}
  assert.equal(calls,1);
  assert.equal(read(a,"SELECT count(*) n FROM native_calls")[0].n,0);
  assert.equal(read(a,"SELECT count(*) n FROM persona_cognitions WHERE value='过期回应'")[0].n,0);
  const rows=read(null,'SELECT * FROM universe_attempts');assert.equal(rows.length,1);
  assert.equal(rows[0].state,'settled');assert.ok(rows[0].actual>0);
  assert.equal((await req('app/budget')).spent,rows[0].actual/1e6);
  assert.equal(read(a,"SELECT count(*) n FROM town_messages WHERE sender IS NOT NULL")[0].n,0);
});

test('R16-06 · four personal settings follow the soul A→B→A→B, not a name or a stale local projection',async t=>{
  const other={...originalModel,id:'test/other',provider:'test',modelId:'other'};
  const f=await fixture(t,{options:{models:[originalModel,other]}}),{a,b,req,state,read}=f;
  await f.add(b,'alice');
  const [{soulId}]=read(a,"SELECT soulId FROM town_presence WHERE personaId='alice'");
  const local=w=>read(w,'SELECT personaId FROM town_presence WHERE soulId=?',soulId)[0].personaId;
  const settings=async(w,id=local(w))=>(await state(w)).people.find(p=>p.id===id).settings;
  const initial=await settings(b,'alice'),budget=await req('app/budget');
  assert.equal(initial.sharing,false);
  const first={chatModel:originalModel.id,lifeModel:other.id,thinking:'high',sharing:true};
  const second={chatModel:other.id,lifeModel:originalModel.id,thinking:'max',sharing:false};
  const third={chatModel:other.id,lifeModel:other.id,thinking:'low',sharing:true};
  const save=async(w,prefs)=>({requestId:randomUUID(),version:(await state(w)).version,id:local(w),...prefs});
  const go=async(w,g)=>{
    const {target,candidates}=await f.preview(w);
    const {ref,generation,source}=candidates.find(c=>c.name==='alice' && c.generation===g);
    const command={target,ref,generation,source,requestId:randomUUID()};
    assert.equal((await req('world/transfer',w,command)).stage,'DONE');return command;
  };
  const old=await save(a,first);await req('settings',a,old);
  const trip=await go(b,1);assert.notEqual(local(b),'alice');
  assert.deepEqual(await settings(b),first);
  await req('settings',a,await save(a,third),404);
  await req('settings',b,await save(b,second));
  await req('world/transfer',b,trip);assert.deepEqual(await settings(b),second);
  await f.close();await f.boot();const [x,y]=await f.list();
  await go(x,2);assert.deepEqual(await settings(x),second);
  await req('settings',x,old);assert.deepEqual(await settings(x),second);
  await req('settings',x,await save(x,third));
  await go(y,3);assert.deepEqual(await settings(y),third);
  assert.deepEqual(await settings(y,'alice'),initial);
  assert.equal(read(null,'SELECT generation FROM soul_residency WHERE soulId=?',soulId)[0].generation,4);
  for (const w of [x,y]) assert.deepEqual(read(w,'SELECT * FROM town_moments'),[]);
  assert.deepEqual(await req('app/budget'),budget);assert.equal(f.calls(),0);
});

test('R16-06 · a carried switch offers fresh local native sharing, never an old draft or a copied post',async t=>{
  const actions=[],requests=[];
  const f=await fixture(t,{options:{idleRhythm:'legacy30m',async generate({wire,permit}) {
    assert.ok(permit(Buffer.byteLength(wire)));
    const input=JSON.parse(wire);requests.push(input);
    return {inputUnits:100,outputUnits:30,value:[actions.shift()?.(input)??sdk.assistantText('')]};
  }}});
  const {a,b,req,state,read}=f;
  const set=async(w,sharing)=>req('settings',w,{id:'alice',version:(await state(w)).version,thinking:'high',sharing});
  const go=async w=>assert.equal((await req('world/transfer',w,await f.command(w,'alice'))).stage,'DONE');
  async function act(w,...steps) {
    await req('message',w,{version:(await state(w)).version,room:'public',text:'离线样本',mention:'alice'});
    const start=requests.length;actions.push(...steps);await f.pulse(16); // public mentions have a 15s cooldown
    assert.equal(actions.length,0);assert.ok(requests.length>start);return requests.slice(start);
  }
  let old;
  await set(a,true);
  await act(a,()=>tool('compose',{text:'原地草稿'}),input=>{
    const {contentRef,targets}=result(input);
    old={contentRef,purpose:'moments',audienceRef:targets[0].audienceRef};return sdk.assistantText('');
  });
  assert.ok(old?.contentRef);await go(b);
  assert.equal(read(b,'SELECT * FROM town_drafts').length,0);
  const attempt=await act(b,()=>tool('share',old));
  assert.notEqual(result(attempt.at(-1)).status,'confirmed');
  assert.deepEqual((await state(b)).moments,[]);
  await act(b,()=>tool('compose',{text:'仅在这里发布'}),input=>{
    const {contentRef,targets}=result(input);
    return tool('share',{purpose:'moments',contentRef,audienceRef:targets[0].audienceRef});
  });
  const posts=()=>read(b,`SELECT m.*,c.state FROM town_moments m JOIN native_calls c ON c.receiptId=m.receipt`);
  const published=posts();assert.equal(published.length,1);assert.equal(published[0].state,'returned');
  assert.deepEqual(JSON.parse(published[0].audience).map(p=>p.id),['alice']);
  await set(b,false);await go(a);
  const [closed]=await act(a,()=>sdk.assistantText('分享'));
  assert.ok(!closed.tools.some(t=>['compose','share'].includes(t.name)));
  assert.deepEqual((await state(a)).moments,[]);assert.deepEqual(posts(),published);
});

test('R16-06 · a pending finish cannot expose an editable projection or revive a previous sharing choice',async t=>{
  const f=await fixture(t),{req,state}=f;
  const set=async(w,sharing,status)=>req('settings',w,{id:'alice',version:(await state(w)).version,thinking:'high',sharing},status);
  await set(f.a,true);
  await req('world/transfer',f.b,await f.command(f.b,'alice'));await set(f.b,false);
  await f.edit(null,`CREATE TRIGGER hold_finish BEFORE UPDATE OF stage ON soul_transfers WHEN NEW.stage='DONE'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  const [a,b]=await f.list();
  const r=await req('world/transfer',a,await f.command(a,'alice'));
  assert.equal(r.stage,'ARRIVED');await set(a,true,404);await set(b,true,404);
  // Simulate an interrupted old arrival retaining A's earlier local value,
  // even after the old engine cleared the private handover packet.
  await f.edit(a,"UPDATE town_people SET sharing=1 WHERE id='alice'");
  await f.edit(null,'DROP TRIGGER hold_finish');
  const [x]=await f.list();
  assert.equal((await state(x)).people.find(p=>p.id==='alice').settings.sharing,false);
  assert.equal(f.read(x,"SELECT count(*) n FROM facts WHERE kind='resident.arrived'")[0].n,1);
  assert.equal(f.calls(),0);
});

test('R16-06 · 129 pending I08 receipts can be continued after reload without the original command',async t=>{
  const f=await fixture(t);
  // Seed an offline backlog of withdrawn permissions. The normal delivery
  // consumer must confirm the filter with each original commit key.
  await f.edit(f.a,`BEGIN;
    WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n<129)
    INSERT INTO facts SELECT NULL,'prior-'||n,'proof-'||n,'environment.applied',1,'','root-'||n,1,'view-'||n,'stream-'||n,1 FROM ids;
    INSERT INTO fact_scope SELECT eventId,'',0 FROM facts WHERE eventId LIKE 'prior-%';
    INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
      SELECT eventId,'personal','alice','memory',8,'{}' FROM facts WHERE eventId LIKE 'prior-%';
    COMMIT;`);
  const [a,b]=await f.list(),{req,read}=f;
  const first=await req('world/transfer',b,await f.command(b,'alice'));
  assert.equal(first.issue,'PENDING_DELIVERY');assert.equal(first.stage,'DEPARTED');
  assert.equal(read(a,"SELECT * FROM inbox WHERE eventId LIKE 'prior-%' AND filtered=1").length,128);
  const {pending:[{version,transferId}]}=await f.preview(b);
  const command={version,transferId,requestId:randomUUID()};
  await req('world/transfer/resume',a,command,409);
  await req('world/transfer/resume',b,{...command,version:version-1},409);
  await req('world/transfer/resume',b,{...command,placeId:'other'},409);
  const done=await req('world/transfer/resume',b,command);
  assert.equal(done.stage,'DONE');assert.equal(done.transferId,first.transferId);
  assert.deepEqual(await req('world/transfer/resume',b,command),done);
  assert.equal(read(a,"SELECT * FROM inbox WHERE eventId LIKE 'prior-%' AND filtered=1").length,129);
  assert.equal(read(b,"SELECT * FROM facts WHERE kind='resident.arrived'").length,1);
  assert.equal(f.calls(),0);
});

test('R16-06 · permanent interruption exhausts a persistent recovery budget, never duplicates arrival',async t=>{
  const f=await fixture(t);
  await f.edit(null,`CREATE TRIGGER hold_stage BEFORE UPDATE OF stage ON soul_transfers WHEN NEW.stage='ASSIGNED'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  const [,b]=await f.list(),command=await f.command(b,'alice');
  const held=await f.req('world/transfer',b,command);assert.equal(held.stage,'STAGED');
  for (let i=1;i<=4;i++) {
    await f.close();await f.boot();
    const [r]=f.read(null,'SELECT * FROM soul_transfers');
    assert.equal(r.autoAttempts,Math.min(i,3));assert.equal(r.issue,'NEEDS_ATTENTION');
    assert.equal(f.read(b,"SELECT * FROM facts WHERE kind='resident.arrived'").length,0);
  }
  await f.edit(null,'DROP TRIGGER hold_stage');
  const [,target]=await f.list();
  assert.equal((await f.preview(target)).pending[0].stage,'STAGED');
  // Only an explicit, scoped replay after the operator resolves the cause.
  assert.equal((await f.req('world/transfer',target,command)).stage,'DONE');
  assert.equal(f.read(b,"SELECT * FROM facts WHERE kind='resident.arrived'").length,1);
  assert.equal(f.calls(),0);
});
