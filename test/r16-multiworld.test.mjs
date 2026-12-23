import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync,existsSync,renameSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {acquireWriter} from '../src/town-maintenance.mjs';
import {openTown} from '../src/town.mjs';
import {inspectInstallation} from '../src/town-archive.mjs';
import {openUniverse} from '../src/universe.mjs';
import {openStore} from '../src/store.mjs';
import {applicationBudget,createGate,fixturePolicy} from '../src/gate.mjs';
import {townPresence} from '../src/town-identity.mjs';
import {create,sdk} from './ab-fixture.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with {type:'json'};
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
const headers={'content-type':'application/json'};
const design={schema:'ema.world-pack/v1',id:'studio.ring',version:'1.0.0',meta:{name:'环带',loreSummary:'一座环形空间站'},
  environment:{enabled:true,cycleMode:'perpetual_day',weatherKinds:[]},
  regions:[{id:'ring',name:'外圈',allowedNeighbors:['ring'],availableSights:[]}],sights:[],
  places:[{id:'hub',name:'休息舱',regionId:'ring',sheltered:true,connectIds:[]}],
  catalog:{templates:[],tagGroups:{},defs:[],systemFixtures:[]},entities:[],recipes:[],ecology:{weatherWeights:{},spawnPool:[]}};
const scoped=w=>({...headers,'x-ema-world':w.worldInstanceId,'x-ema-generation':String(w.runGeneration),'x-ema-scope':w.scope});
const get=(api,path,w)=>api.handle({method:'GET',path:'/town/'+path,headers:w?scoped(w):headers});
const post=(api,path,body,w)=>api.handle({method:'POST',path:'/town/'+path,headers:w?scoped(w):headers,body:{requestId:randomUUID(),...body}});
async function ok(req) {const r=await req;assert.equal(r.status,200,r.body.error);return r.body;}
function read(file,q) {const db=new DatabaseSync(file,{readOnly:true});try{return db.prepare(q).all();} finally {db.close();}}
const preset={presetId:'preset.seaside',version:'1.0.0'};


test('R16-05 · legacy presence assigns a stable soul ID across repeated opens',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE town_people(id TEXT PRIMARY KEY); INSERT INTO town_people VALUES('old-person');");
    const residence={claim:()=>true,current:()=>true,now:()=>1234};
    townPresence(db,residence,{legacy:true}).sync();
    const first=db.prepare('SELECT soulId,state FROM town_presence WHERE personaId=?').get('old-person');
    townPresence(db,residence,{legacy:true}).sync();
    const second=db.prepare('SELECT soulId,state FROM town_presence WHERE personaId=?').get('old-person');
    assert.equal(first.soulId,'legacy:old-person');
    assert.deepEqual(second,first);
  } finally { db.close(); }
});

test('R16-05 · zero worlds, independent manual births, scoped requests, parallel clocks, pause and reopen',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-16m2-')),folder=tmp.path;
  let ms=Date.UTC(2026,0,2),api,calls=0;
  const config={projectId:'demo',folder,clock:()=>ms,automatic:false,options:{card,world,sdk,cards:[{name:'舟',profile:'喜欢读书'}],
    async generate({wire,permit}) {assert.ok(permit(Buffer.byteLength(wire)));calls++;return {inputUnits:1000,outputUnits:15,value:[sdk.assistantText('你好')]};}}};
  t.after(async()=>{await api?.close();tmp.remove();});
  api=await openUniverse(config);
  const list=async()=> (await ok(get(api,'worlds'))).worlds;
  const state=w=>ok(get(api,'state',w));
  assert.deepEqual(await list(),[]);assert.deepEqual((await state()).worlds,[]);
  await assert.rejects(openUniverse(config),/WRITER_BUSY/);
  await ok(post(api,'app/budget',{version:0,dayCap:1}));
  const validation=await ok(post(api,'world-pack/validate',{worldPack:design}));
  assert.deepEqual(validation.errors,[]);assert.deepEqual(await list(),[]);
  assert.ok(!existsSync(join(folder,'town.sqlite')) && !existsSync(join(folder,'worlds')));
  const request={requestId:randomUUID(),worldPack:design,summary:validation.summary,confirmed:true};
  const created=await ok(post(api,'world/create',request));
  assert.deepEqual(await ok(post(api,'world/create',request)),created);
  const [old]=await list();assert.equal(old.name,'环带');assert.equal(old.residents,0);
  await api.close();api=await openUniverse(config);
  const [a]=await list();assert.equal(a.worldInstanceId,created.worldInstanceId);
  assert.deepEqual((await state(a)).people,[]);
  assert.equal((await post(api,'create',{version:0,...create('manual')},old)).status,409);
  const birth=await ok(post(api,'create',{version:0,...create('manual')},a));
  assert.equal(birth.people[0].baseline.source,'owner');assert.equal(calls,0);
  await ok(post(api,'message',{version:birth.version,room:birth.people[0].session,text:'早上好',mention:null},a));
  await api.pulse();assert.equal(calls,1);
  const spent=(await ok(get(api,'app/budget'))).spent;assert.ok(spent>0);
  await ok(post(api,'world/create',preset));
  const [,b]=await list();assert.equal(b.residents,0);
  const body=await state(b);assert.equal(body.people.length,0);
  assert.equal((await post(api,'create',{version:0,...create('fake')},{...a,worldInstanceId:b.worldInstanceId})).status,409);
  for (const w of [a,b]) {
    const s=await state(w);await ok(post(api,'create',{...create('same'),templateRef:s.cards[0].templateRef,version:s.version},w));
  }
  const registry=join(folder,'universe.sqlite');
  const souls=read(registry,"SELECT soulId FROM soul_world_bindings WHERE personaId='same'");
  assert.equal(new Set(souls.map(r=>r.soulId)).size,2);
  ms+=12000;await api.pulse();const time=await list();assert.ok(time.every(w=>w.tick>=a.tick+12));
  async function mode(w,mode) {
    const {worldInstanceId,scope,revision,runGeneration}=w;
    await ok(post(api,'world/mode',{worldInstanceId,scope,revision,runGeneration,mode}));return (await list())[0];
  }
  const paused=await mode(a,'paused');ms+=180000;await api.pulse();
  assert.equal((await list())[0].tick,paused.tick);assert.equal((await list())[1].tick,time[1].tick+180);
  assert.equal((await post(api,'create',{version:0,...create('later')},paused)).status,409);
  const resumed=await mode(paused,'eco');ms+=2000;await api.pulse();assert.equal((await list())[0].tick,resumed.tick+2);
  const archived=await mode(resumed,'archived');assert.equal(archived.mode,'archived');
  await api.close();api=await openUniverse(config);
  const back=await mode((await list())[0],'paused');assert.equal((await state(back)).people.length,2);
  assert.equal((await ok(get(api,'app/budget'))).spent,spent);
  const cut=await ok(post(api,'app/budget',{version:1,dayCap:0}));assert.equal(cut.spent,spent);assert.equal(cut.remaining,0);
  assert.equal(existsSync(join(folder,'town.sqlite')),false);
  await api.close();renameSync(registry,registry+'.saved');await assert.rejects(openUniverse(config),/NEEDS_ATTENTION/);
  assert.equal(existsSync(registry),false);
});

test('R16-05 · application I04 reserves the last amount atomically and preserves unknown costs',async t=>{
  const open=worldInstanceId=>{const s=openStore({file:':memory:',projectId:'scope',worldInstanceId,clock:()=>1234});t.after(s.close);return s;};
  const registry=open('host'),budget=applicationBudget(registry);
  const gate=id=>createGate({...open(id),policy:fixturePolicy,authorize:()=>true,appGate:budget.forWorld(id,()=>id,()=>true)});
  const a=gate('alpha'),b=gate('beta');
  const lease=turnId=>({turnId,worldInstanceId:turnId,personaId:'alice',rootEventId:turnId,leaseId:turnId,permissionVersion:1,runtimeGeneration:1,expiresAt:99999});
  const q={kind:'text',wire:'a',round:1,key:'k'};
  registry.tx(()=>budget.configure({version:0,dayCap:0.001042}));
  let count=0;
  const send=async()=>{count++;return {outputUnits:10,value:'ok'};};
  const [r1,r2]=await Promise.all([a.run(lease('alpha'),q,send),b.run(lease('beta'),q,send)]);
  assert.equal(count,1);assert.ok(r1.ok);assert.equal(r2.reason,'shared-budget');
  assert.equal(budget.view().spent,0.000092);assert.equal(budget.view().pending,0);
  registry.tx(()=>budget.configure({version:1,dayCap:0.01}));
  assert.equal((await b.run(lease('beta2'),q,async()=>assert.fail('wrong world'))).ok,false);
  const unknown=await b.run({...lease('beta2'),worldInstanceId:'beta'},q,async()=>{throw Error('unknown');});
  assert.equal(unknown.reason,'unknown');
  assert.equal(budget.view().pending,0.001042);
});

test('R16-05 · failed mode receipt keeps the writer, replay after interrupted resume rebases wake once',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-modes-')),folder=tmp.path;
  let ms=Date.UTC(2026,2,1),api;
  const config={folder,projectId:'demo',automatic:false,clock:()=>ms,options:{card,world,sdk}};
  t.after(async()=>{await api?.close();tmp.remove();});
  api=await openUniverse(config);
  const {worldInstanceId}=await ok(post(api,'world/create',preset));
  const first=async()=> (await ok(get(api,'worlds'))).worlds[0];
  await ok(post(api,'create',{version:0,...create('sora')},await first()));
  const registry=join(folder,'universe.sqlite'),file=join(folder,'worlds',worldInstanceId,'town.sqlite');
  const next=()=>read(file,'SELECT nextAt FROM town_people')[0].nextAt;
  const wake=next();
  const change=async mode=>{
    const {scope,revision,runGeneration}=await first();
    return post(api,'world/mode',{scope,revision,runGeneration,mode,worldInstanceId});
  };
  async function inject(path,sql) {
    await api.close();
    const db=new DatabaseSync(path);
    try {db.exec(sql);} finally {db.close();}
  }
  await inject(registry,`CREATE TRIGGER fail_archive BEFORE INSERT ON universe_commands
    BEGIN SELECT RAISE(ABORT,'storage'); END`);
  api=await openUniverse(config);
  assert.equal((await change('archived')).status,503);
  assert.equal((await first()).mode,'normal');
  assert.equal((await ok(get(api,'state',await first()))).people.length,1);
  assert.deepEqual(read(file,'SELECT * FROM town_pause'),[]);
  await inject(registry,'DROP TRIGGER fail_archive');
  api=await openUniverse(config);
  await ok(change('paused'));ms+=120000;
  await inject(file,`CREATE TRIGGER fail_resume BEFORE DELETE ON town_pause BEGIN SELECT RAISE(ABORT,'storage'); END`);
  api=await openUniverse(config);
  assert.equal((await change('normal')).status,503);
  assert.equal((await first()).issue,'NEEDS_ATTENTION');
  await inject(file,'DROP TRIGGER fail_resume');
  ms+=30000;
  api=await openUniverse(config);
  assert.equal((await first()).mode,'normal');assert.equal(next(),wake+120000);
  await api.close();api=await openUniverse(config);assert.equal(next(),wake+120000);
});

test('R16-05 · cap rejection leaves chat undecided, manual creation and the clock stay available',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-denial-')),folder=tmp.path;
  let ms=Date.UTC(2026,3,1),calls=0;
  const api=await openUniverse({folder,projectId:'demo',automatic:false,clock:()=>ms,
    options:{card,world,sdk,generate:async()=>{calls++;throw Error('must not send');}}});
  t.after(async()=>{await api.close();tmp.remove();});
  const cap={requestId:randomUUID(),version:0,dayCap:0};
  await ok(post(api,'app/budget',cap));
  assert.equal((await post(api,'app/budget',{...cap,dayCap:2})).status,409);
  const preview=await ok(post(api,'world-pack/validate',{worldPack:design}));
  assert.ok(preview.warnings.every(w=>w.path && w.hint && w.requiresConfirmation));
  assert.equal((await post(api,'world/create',{worldPack:design,summary:preview.summary,confirmed:false})).status,400);
  assert.equal((await post(api,'world/create',{worldPack:design,summary:'outdated',confirmed:true})).status,400);
  assert.deepEqual((await ok(get(api,'worlds'))).worlds,[]);
  await ok(post(api,'world/create',preset));
  const [w]=(await ok(get(api,'worlds'))).worlds;
  const birth=await ok(post(api,'create',{...create('alone'),version:0},w));
  assert.equal((await post(api,'budget',{version:birth.version},w)).status,404);
  await ok(post(api,'message',{room:birth.people[0].session,text:'你好',mention:null,version:birth.version},w));
  ms+=12000;await api.pulse();
  const state=await ok(get(api,'state',w));
  assert.equal(calls,0);assert.equal(state.appBudget.denied,true);assert.equal(state.appBudget.pending,0);
  assert.equal(state.world.tick,w.tick+12);
  const file=join(folder,'worlds',w.worldInstanceId,'town.sqlite');
  assert.equal(read(file,'SELECT status FROM town_inputs')[0].status,'BUDGET_DENIED');
  assert.equal(read(file,'SELECT count(*) n FROM native_calls')[0].n,0);
  assert.equal(read(file,'SELECT count(*) n FROM gate_handoff')[0].n,0);
  assert.equal((await ok(post(api,'create',{...create('second'),version:state.version},w))).people.length,2);
});

for (const fault of ['rolled back registry','archived unknown','wrong settlement']) {
  test(`R16 I04 · ${fault} blocks paid calls across worlds, not manual operations`,async t=>{
    const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-r16-billing-')),folder=tmp.path;
    const registry=join(folder,'universe.sqlite'),scope={folder,projectId:'demo'};
    let api,calls=0,ms=Date.UTC(2026,0,2);
    const config={...scope,automatic:false,clock:()=>ms,options:{card,world,sdk,async generate({permit,wire}) {
      assert.ok(permit(Buffer.byteLength(wire)));calls++;
      if (fault==='archived unknown') throw Error('unknown');
      return {inputUnits:1000,outputUnits:15,value:[sdk.assistantText('你好')]};
    }}};
    t.after(async()=>{await api?.close();tmp.remove();});
    const list=async()=> (await ok(get(api,'worlds'))).worlds;
    const chat=async w=>{
      const state=await ok(get(api,'state',w));
      await ok(post(api,'message',{room:state.people[0].session,text:'早上好',mention:null,version:state.version},w));
      await api.pulse();
    };
    api=await openUniverse(config);
    await ok(post(api,'app/budget',{version:0,dayCap:1}));
    for (let i=0;i<2;i++) {
      await ok(post(api,'world/create',preset));
      await ok(post(api,'create',{...create('alice'),version:0},(await list())[i]));
    }
    await api.close();
    if (fault==='rolled back registry') copyFileSync(registry,registry+'.old');
    api=await openUniverse(config);
    const [a]=await list();await chat(a);assert.equal(calls,1);
    if (fault==='archived unknown') {
      const {worldInstanceId,revision,scope,runGeneration}=a;
      await ok(post(api,'world/mode',{worldInstanceId,revision,scope,runGeneration,mode:'archived'}));
      ms+=86400000;
    }
    await api.close();
    const release=acquireWriter(folder);
    try {
      if (fault==='rolled back registry') {
        renameSync(registry,registry+'.new');renameSync(registry+'.old',registry);
      } else {
        const db=new DatabaseSync(registry);
        try {
          const sql=fault==='archived unknown'?"DELETE FROM universe_attempts WHERE state='unknown'":"UPDATE universe_attempts SET actual=1 WHERE state='settled'";
          assert.equal(db.prepare(sql).run().changes,1);
        } finally {db.close();}
      }
    } finally {release();}
    assert.throws(()=>inspectInstallation(scope),/INCOMPLETE_LEDGER/);
    api=await openUniverse(config);
    const [,b]=await list(),budget=await ok(get(api,'app/budget'));
    assert.equal(budget.ledgerIssue,'INCOMPLETE_LEDGER');assert.ok(budget.denied);
    assert.equal((await post(api,'app/budget',{dayCap:2,version:budget.version,confirm:true})).status,503);
    await chat(b);assert.equal(calls,1);
    const state=await ok(get(api,'state',b));assert.equal(state.appBudget.ledgerIssue,budget.ledgerIssue);
    assert.equal((await ok(post(api,'create',{...create('manual'),version:state.version},b))).people.length,2);
    const file=join(folder,'worlds',b.worldInstanceId,'town.sqlite');
    assert.equal(read(file,'SELECT count(*) n FROM gate_handoff')[0].n,0);
  });
}

test('R16 I04 · legacy high water on an empty day survives migration under clock rollback',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-r16-clock-')),folder=tmp.path,day=86400000;
  const scope={folder,projectId:'demo'},start=Date.UTC(2026,0,2);
  let api,ms=start;
  const clock=()=>ms,options={card,world,sdk,async generate({permit,wire}) {
    assert.ok(permit(Buffer.byteLength(wire)));return {inputUnits:1000,outputUnits:15,value:[sdk.assistantText('你好')]};
  }};
  t.after(async()=>{await api?.close();tmp.remove();});
  const release=acquireWriter(folder),file=join(folder,'town.sqlite');
  const old=()=>openTown({...options,file,projectId:scope.projectId,clock,automatic:false,worldInstanceId:'seaside-town-1',authorized:()=>true});
  try {
    api=old();const born=await ok(post(api,'create',{...create('legacy'),version:0}));
    await ok(post(api,'message',{room:born.people[0].session,text:'早上好',mention:null,version:born.version}));
    await api.pulse();await api.close();
    assert.ok(read(file,"SELECT actual FROM gate_attempt WHERE state='settled'")[0].actual>0);
    ms+=day;api=old();await api.close();ms=start;
  } finally {release();}
  for (let i=0;i<2;i++) {
    api=await openUniverse({...scope,clock,options,automatic:false});
    const budget=await ok(get(api,'app/budget'));
    assert.equal(budget.resetAt,start+2*day);assert.equal(budget.spent,0);assert.ok(!budget.ledgerIssue);
    await api.close();assert.equal(inspectInstallation(scope).layout,'universe');
  }
});

test('R16-05 · resume a confirmed creation interrupted just after the empty store header',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-r16-creation-')),folder=tmp.path;
  const config={projectId:'demo',folder,automatic:false,options:{card,world,sdk}};
  let api=await openUniverse({...config,createTown:base=>{
    const store=openStore(base);store.close();throw Error('interrupted');
  }});
  t.after(async()=>{await api?.close();tmp.remove();});
  const request={requestId:randomUUID(),...preset};
  assert.equal((await post(api,'world/create',request)).status,503);
  assert.deepEqual((await ok(get(api,'worlds'))).worlds,[]);
  await api.close();api=await openUniverse(config);
  const created=await ok(post(api,'world/create',request));
  const {worlds}=await ok(get(api,'worlds'));
  assert.equal(worlds.length,1);assert.equal(worlds[0].worldInstanceId,created.worldInstanceId);
  assert.deepEqual((await ok(get(api,'state',worlds[0]))).people,[]);
});
