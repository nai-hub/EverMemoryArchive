import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdirSync,statSync,existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {tmpdir,homedir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {Socket} from 'node:net';
let outbound=0;
Socket.prototype.connect=globalThis.fetch=()=>{outbound++;throw Error('Network disabled');};
// The SDK installs both packages in a disposable home. The compile status
// and historical inputs are synthetic. Workers inherit the network block.
if (!process.argv[2]) {
  for(const mode of ['manual','online','genesis','hot-0614','hot-0615','hot-0616','hot-0617','hot-0618','hot-0619']) {
    const home=mkdtempSync(join(tmpdir(),'ema-hot-'));
    const offline='data:text/javascript,'+encodeURIComponent(`import {Socket} from 'node:net';
      Socket.prototype.connect=globalThis.fetch=()=>{process.exitCode=1;throw Error('Network disabled');};`);
    try {
      execFileSync(process.execPath,['--import',offline,import.meta.filename,'isolated',mode],{
        cwd:resolve(import.meta.dirname,'..'),stdio:'inherit',timeout:60000,env:{HOME:home,TMPDIR:home,
          PENGUIN_HOME:join(home,'host'),PENGUIN_MACHINE_HOME:join(home,'machine'),
          PENGUIN_LIB:resolve(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'))}});
    } finally {rmSync(home,{recursive:true,force:true});}
  }
} else {
  const predecessor={
    'hot-0614':{version:'0.6.14',lib:'lib-v0614',bundle:'ema-friends-LmgycI'},
    'hot-0615':{version:'0.6.15',lib:'lib-v0615',bundle:'ema-friends-D2anZT'},
    'hot-0616':{version:'0.6.16',lib:'lib-v0616',bundle:'ema-friends-Txkcb4'},
    'hot-0617':{version:'0.6.17',lib:'lib-v0617',bundle:'ema-friends-x4xNxU'},
    'hot-0618':{version:'0.6.18',lib:'lib-v0618',bundle:'ema-friends-zKZsE6'},
    'hot-0619':{version:'0.6.19',lib:'lib-v0619',bundle:'ema-friends-Bgitns'}
  }[process.argv[3]];
  const genesis=process.argv[3]==='genesis',online=genesis || process.argv[3]==='online';
  assert.equal(process.argv[2],'isolated');
  const {root,projectId,agentId,folder,sdkPath}=await import(resolve('plugin/workbenches/ema-friends/lib/local.mjs'));
  assert.match(process.env.HOME,/\/ema-hot-[a-zA-Z0-9]{6}$/);
  assert.ok(root.startsWith(process.env.HOME+'/')&&folder.startsWith(process.env.HOME+'/'));
  assert(!existsSync(root)&&!existsSync(folder));
  const sdk=await import(sdkPath),{readBundle,release,holdMemory}=await import(resolve('scripts/friends-release.mjs'));
  const base=sdk.workbenchesDir(root,projectId,agentId),target=join(base,'ema-friends'),bundle=readBundle(resolve('dist'));
  const {hotRelease}=await import(resolve('scripts/hot-friends.mjs'));
  const {pendingUpdate}=await import(resolve('src/hot-update.mjs'));
  const run=(apply,timeout=10000)=>hotRelease({sdk,root,projectId,agentId,folder,bundle,apply},{timeout});
  mkdirSync(dirname(base),{recursive:true});
  if (predecessor) {
    await sdk.installPluginWorkbenches(root,projectId,agentId,sdk.readLibraryPackage(resolve('dist',predecessor.bundle,'package')));
  } else {
    await sdk.installPluginWorkbenches(root,projectId,agentId,sdk.readLibraryPackage(resolve('dist/ema-friends-kTc7a2/package')));
  }

  const {world,card,create}=await import(resolve('test/ab-fixture.mjs'));
  const {acquireWriter}=await import(resolve('src/town-maintenance.mjs'));

  if (predecessor) {
    const {world,card,create}=await import(resolve('test/ab-fixture.mjs'));
    const {acquireWriter}=await import(resolve('src/town-maintenance.mjs'));
    const {checkMemoryStartup,verifyUniverse}=await import(resolve('src/town-archive.mjs'));
    const {openStore}=await import(resolve('src/store.mjs'));
    const {personalMemory}=await import(join(target,predecessor.lib,'engine/soul-memory.mjs'));
    const {openUniverse}=await import(join(target,predecessor.lib,'engine/universe.mjs'));
    let now=Date.now(),calls=0;
    let api=await openUniverse({folder,projectId,automatic:false,clock:()=>now,options:{world,card,sdk,generate:async()=>{calls++;throw Error('unexpected');}}});
    const req=async(op,w,body)=>{
      const headers={'content-type':'application/json'};
      if (w) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
      const r=await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,body:op.endsWith('growth')?body:body && {requestId:randomUUID(),...body}});
      assert.equal(r.status,200,r.body?.error);return r.body;
    };
    await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});now+=1000;
    await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
    const [wA,wB]=(await req('worlds')).worlds;
    await req('create',wA,{...create('alice'),version:(await req('state',wA)).version});
    const prev=await req('world/transfer/preview',wB);
    const cand=prev.candidates.find(x=>x.name==='alice');
    const transfer={generation:cand.generation,ref:cand.ref,source:cand.source,target:prev.target};
    if (['0.6.17','0.6.18','0.6.19'].includes(predecessor.version)) transfer.confirmation='administrative';
    assert.equal((await req('world/transfer',wB,transfer)).stage,'DONE');
    const registryFile=join(folder,'universe.sqlite');
    const soulId=new DatabaseSync(registryFile,{readOnly:true}).prepare("SELECT soulId FROM soul_world_bindings WHERE personaId='alice' LIMIT 1").get().soulId;
    await api.close();
    const unlock=acquireWriter(folder);
    let cog1Tick,cog2Tick;
    try {
      const store=openStore({file:registryFile,projectId,worldInstanceId:'ema-universe-v1',clock:()=>now});
      try {
        const mem=personalMemory({store,folder});
        const seg1=store.db.prepare('SELECT * FROM life_segments WHERE soulId=? AND generation=1').get(soulId);
        cog1Tick=seg1.startTick+10; cog2Tick=seg1.startTick+25;
        store.tx(()=>{
          mem.commit({soulId,generation:1,origin:wA.worldInstanceId,category:'cognition',sourceId:'c1',owner:true,self:true,
            permissionVersion:1,tick:cog1Tick,body:{kind:'preference',subject:'tea',value:'green',createdAt:cog1Tick*1000,updatedAt:cog1Tick*1000}},randomUUID());
          mem.commit({soulId,generation:1,origin:wA.worldInstanceId,category:'cognition',sourceId:'c2',owner:true,self:true,
            permissionVersion:1,tick:cog2Tick,body:{kind:'preference',subject:'tea',value:'oolong',supersedesId:'c1',createdAt:cog2Tick*1000,updatedAt:cog2Tick*1000}},randomUUID());
          mem.commit({soulId,generation:1,origin:wA.worldInstanceId,category:'cognition',sourceId:'ctrl_self',owner:true,self:true,
            permissionVersion:1,tick:null,body:{kind:'preference',subject:'snack',value:'cake',createdAt:(seg1.startTick+5)*1000,updatedAt:(seg1.startTick+5)*1000}},randomUUID());
        });
      } finally {store.close();}
    } finally {unlock();}
    const udb=new DatabaseSync(registryFile);
    try {
      udb.exec('BEGIN IMMEDIATE');
      udb.prepare("UPDATE memory_entries SET origin=?, generation=1, tick=NULL, elapsed=-1, ageAnchor=0 WHERE soulId=? AND category='identity'").run(wB.worldInstanceId,soulId);
      udb.prepare("UPDATE memory_timeline SET generation=1, elapsed=-1 WHERE soulId=? AND category='identity'").run(soulId);
      udb.prepare("UPDATE memory_entries SET tick=NULL, elapsed=-1, ageAnchor=0 WHERE soulId=? AND sourceId IN ('c1','c2')").run(soulId);
      udb.prepare("UPDATE memory_timeline SET elapsed=-1 WHERE soulId=? AND memoryId IN (SELECT memoryId FROM memory_entries WHERE soulId=? AND sourceId IN ('c1','c2'))").run(soulId,soulId);
      udb.prepare("UPDATE memory_revisions SET author='migration' WHERE soulId=? AND memoryId IN (SELECT memoryId FROM memory_entries WHERE soulId=? AND (category='identity' OR sourceId IN ('c1','c2')))").run(soulId,soulId);
      udb.exec('COMMIT');
    } finally {udb.close();}

    const host={dataPaths:()=>({dataDir:sdk.workbenchDataDir(root,projectId,agentId,'ema-friends')})};
    const {service:oldService}=await import(join(target,predecessor.lib,'service.mjs'));
    api=await oldService(host);
    const mixedModes=['0.6.16','0.6.17','0.6.18','0.6.19'].includes(predecessor.version);
    if (mixedModes) {
      const {worldInstanceId,scope,revision,runGeneration}=(await req('worlds')).worlds[0];
      await req('world/mode',null,{worldInstanceId,scope,revision,runGeneration,mode:'paused'});
    }
    const worldsBefore=(await req('worlds')).worlds;
    if (mixedModes) assert.deepEqual(worldsBefore.map(x=>x.mode),['paused','normal']);
    mkdirSync(join(target,'.build'));
    writeFileSync(join(target,'.build/status.json'),JSON.stringify({ok:true,revision:'aaaaaaaaaaaa'}),{flag:'wx'});
    const preview=await run(false);
    assert.deepEqual([preview.action,preview.from,preview.to,preview.phase],['upgrade',predecessor.version,'0.6.20','preview']);
    await assert.rejects(run(true,100),/HOT_BUILD_TIMEOUT/);
    assert.equal(pendingUpdate(folder)?.phase,'hold');
    mkdirSync(join(target,'.build'),{recursive:true});
    writeFileSync(join(target,'.build/status.json'),JSON.stringify({ok:true,revision:'bbbbbbbbbbbb'}));
    const {service:newService}=await import(join(target,'lib-v0620/service.mjs'));
    const replacement=newService(host,{signal:new AbortController().signal});
    await assert.rejects(run(true,200),/HOT_DRAIN_TIMEOUT/);
    const [report,next]=await Promise.all([run(true),replacement,delay(100).then(()=>api.close())]);
    api=next;
    assert.equal(report.phase,'ready');
    assert.equal((await run(false)).phase,'current');
    assert.equal(api.healthy(),true);
    for (const {name,sha256} of report.backups) {
      const b=verifyUniverse({folder,projectId,name});
      assert.equal(b.status,'verified');assert.equal(b.sha256,sha256);
    }
    const worldsAfter=(await req('worlds')).worlds;
    assert.equal(report.backups.length,2);
    assert.deepEqual(worldsAfter.map(x=>[x.worldInstanceId,x.mode,x.runGeneration]),worldsBefore.map(x=>[x.worldInstanceId,x.mode,x.runGeneration+1]));
    if (mixedModes) assert.deepEqual(worldsAfter.map(x=>x.mode),['paused','normal']);
    const dst=worldsAfter.find(x=>x.worldInstanceId===wB.worldInstanceId);
    const prof=await req('growth',dst,{schemaVersion:2,id:'alice',tab:'profile',cursor:null});
    const idItem=prof.items.find(x=>x.title==='小镇角色档案');
    const c1Item=prof.items.find(x=>x.text.includes('green'));
    const c2Item=prof.items.find(x=>x.text.includes('oolong'));
    const ctrlItem=prof.items.find(x=>x.text.includes('cake'));
    assert.equal(idItem?.precision,'exact');
    assert.equal(c1Item?.precision,'exact');
    assert.equal(c2Item?.precision,'exact');
    assert.doesNotMatch(c2Item.source,/不详/);
    assert.equal(ctrlItem?.precision,'segment');
    assert.equal(ctrlItem?.at,null);
    await api.close();
    checkMemoryStartup({folder,projectId});
    assert.equal(calls,0);assert.equal(outbound,0);
    console.log(predecessor.version,'→ 0.6.20 hot-update ready, generation +1, migrated ticks/formedTick/identity backfilled, self control untouched');
  } else {
  // The legacy seaside light cycle uses local civil time. At night only Alice
  // sees her departure; daylight adds two independent witness histories.
  let now=new Date(2026,11,25,1).getTime(),calls=0,api;
  async function boot(version='0613') {
    const {openUniverse}=await import(join(target,`lib-v${version}/engine/universe.mjs`));
    api=await openUniverse({folder,projectId,automatic:false,clock:()=>now,
      options:{world,card,sdk,generate:async()=>{calls++;throw Error('unexpected');}}});
  }
  async function req(op,w,body) {
    const headers={'content-type':'application/json'};
    if(w) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,
      'x-ema-generation':String(w.runGeneration)});
    const r=await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,
      body:op.endsWith('growth')?body:body && {requestId:randomUUID(),...body}});
    assert.equal(r.status,200,r.body.error);return r.body;
  }
  const list=async()=> (await req('worlds')).worlds;
  await boot();
  for(let i=0;i<3;i++) {
    await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});now+=1000;
  }
  const [w]=await list();
  for(const id of ['alice','bob','carol']) await req('create',w,{...create(id),version:(await req('state',w)).version});
  await api.close();
  const oldEngine=join(target,'lib-v0613/engine');
  const {cognition}=await import(join(oldEngine,'cognition.mjs'));
  const {delivery}=await import(join(oldEngine,'delivery.mjs'));
  const moves=new Set(),expectedProfile=new Set(),originals=new Set();
  const wSource=w.worldInstanceId;
  const townFile=id=>join(folder,'worlds',id,'town.sqlite');
  const registryFile=join(folder,'universe.sqlite');
  function inspect(file,read) {
    const db=new DatabaseSync(file,{readOnly:true});
    try {return read(db);} finally {db.close();}
  }
  function sample(w,person,n,origin) {
    const file=townFile(w.worldInstanceId),rootUnlock=acquireWriter(folder);
    let unlock,db;
    try {
      unlock=acquireWriter(dirname(file));
      db=new DatabaseSync(file);
      // The entire fixture transaction encloses the legacy delivery callbacks.
      db.exec('BEGIN IMMEDIATE');
      const opts={db,worldInstanceId:w.worldInstanceId,tx:fn=>fn(),now:()=>now,
        clock:()=>db.prepare('SELECT tick FROM world_clock').get().tick,
        person:id=>db.prepare('SELECT * FROM people WHERE personaId=?').get(id)};
      const {ingest}=cognition(opts),queue=delivery({...opts,ingest});
      const pv=opts.person(person).permissionVersion,tick=opts.clock();
      const stmt=db.prepare(`insert into persona_cognitions(cognitionId,personaId,kind,subject,value,createdAt,updatedAt) values(?,?,'preference','self',?,1,1)`);
      for(let i=0;i<n;i++) {
        stmt.run(randomUUID(),person,origin+i);
        expectedProfile.add(origin+i);
      }
      if(n===78) {
        for(let i=0;i<253;i++) {
          const eventId=randomUUID(),payload=JSON.stringify({status:'committed',action:'move',from:'pier',to:'beach'});
          moves.add(eventId);
          db.prepare(`INSERT INTO facts VALUES(NULL,?,?,'presence.moved',?,'',?,1,?,?,1)`)
            .run(eventId,randomUUID(),tick,eventId,randomUUID(),eventId);
          db.prepare("INSERT INTO fact_scope VALUES(?,'',0)").run(eventId);
          db.prepare(`INSERT INTO outbox(eventId,consumerId,recipientRef,purpose,permissionVersion,payload)
            VALUES(?,'personal',?,'memory',?,?)`).run(eventId,person,pv,payload);
          const ack=queue.consume({eventId,consumerId:'personal',recipientRef:person,purpose:'memory',deliveryVersion:1});
          assert.ok(ack && queue.confirm(ack));
        }
        db.prepare(`INSERT INTO cognition_summaries VALUES(?,?,?,?,'','sleep','sample sleep','[]',?,1000,0)`)
          .run(randomUUID(),w.worldInstanceId,person,pv,JSON.stringify([moves.values().next().value,randomUUID()]));
      } else if(n===0) {
        queue.drain();
        const history=db.prepare('SELECT eventId,source FROM cognition_history WHERE personaId=?').all(person);
        assert.equal(history.filter(x=>x.source==='resident.departed').length,1);
        assert.equal(db.prepare("SELECT count(*) n FROM cognition_history WHERE source='resident.departed'").get().n,1);
        for(const row of history) originals.add(row.eventId);
        assert.equal(originals.size,254);
      } else {
        queue.drain();
        const copies=db.prepare(`SELECT sourceId FROM cognition_soul WHERE personaId=? AND origin=? AND category='history' AND status='active'`).all(person,wSource);
        assert.equal(copies.length,254); // The transfer adds resident.departed.
        assert.equal(copies.filter(r=>moves.has(r.sourceId)).length,253);
        assert.deepEqual(new Set(copies.map(x=>x.sourceId)),originals);
      }
      db.exec('COMMIT');
    } finally {db?.close();unlock?.();rootUnlock();}
  }
  sample(w,'alice',78,'old');
  await boot();
  const [,dst]=await list();
  const view=await req('world/transfer/preview',dst);
  const {generation,ref,source}=view.candidates.find(x=>x.name==='alice');
  const {stage}=await req('world/transfer',dst,{generation,ref,source,target:view.target});
  assert.equal(stage,'DONE');await api.close();
  sample(w,'alice',0);
  sample(dst,'alice',2,'new');
  await boot();
  const [,again]=await list();
  const {worldInstanceId,scope,revision,runGeneration}=(await list())[0];
  await req('world/mode',null,{worldInstanceId,scope,revision,runGeneration,mode:'paused'});
  const worldsBefore=await list();
  function compile(revision) {
    mkdirSync(join(target,'.build'));
    writeFileSync(join(target,'.build/status.json'),JSON.stringify({ok:true,revision}),{flag:'wx'});
  }
  compile('aaaaaaaaaaaa');
  for (const apply of [false,true]) {
    await assert.rejects(run(apply),/MEMORY_MIGRATION_REQUIRED|HOT_INCOMPATIBLE/);
    await assert.rejects(release({sdk,root,projectId,agentId,folder,bundle,apply}),/MEMORY_MIGRATION_REQUIRED/);
    assert.equal(pendingUpdate(folder),null);
  }
  assert.deepEqual(await list(),worldsBefore);
  assert.equal((await req('state',again)).fault,false);
  assert.throws(()=>acquireWriter(folder),/WRITER_BUSY/);
  const host={dataPaths:()=>({dataDir:sdk.workbenchDataDir(root,projectId,agentId,'ema-friends')})};
  if(!online) {
    await api.close();assert.equal(calls,0);
    const {service}=await import(join(bundle,'workbenches/ema-friends/lib-v0620/service.mjs'));
    await assert.rejects(service(host),/MEMORY_MIGRATION_REQUIRED/);
  }
  function accounts() {
    for(const x of worldsBefore) inspect(townFile(x.worldInstanceId),db=>{
      for(const table of ['gate_attempt','town_channel_outbox','native_calls'])
        assert.equal(db.prepare(`SELECT count(*) n FROM ${table}`).get().n,0,table);
      assert.equal(db.prepare("SELECT count(*) n FROM outbox WHERE state!='confirmed'").get().n,0);
    });
    return inspect(registryFile,db=>{
      assert.equal(db.prepare('SELECT count(*) n FROM universe_attempts').get().n,0);
      return db.prepare('SELECT * FROM app_budget').get();
    });
  }
  const budget=accounts();assert.ok(budget);
  inspect(registryFile,db=>assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='memory_install'").get(),undefined));
  assert(!existsSync(join(folder,'memory-protection')));
  assert(existsSync(join(target,'lib-v0613/service.mjs')));
  const {previewMemory,applyMemory}=await import(resolve('src/soul-migration.mjs'));
  const {protectUniverse,verifyUniverse}=await import(resolve('src/town-archive.mjs'));
  const {withMaintenance}=await import(resolve('src/town-maintenance.mjs'));
  const installation={folder,projectId},plan=previewMemory(installation),expectedDigest=plan.digest;
  assert.equal(plan.records,595);
  assert.equal(plan.status,'PREVIEW');assert.ok(plan.ready);
  assert.equal(plan.worlds,3);assert.equal(plan.souls,3);
  assert.equal(plan.counts.duplicate,254);assert.equal(plan.counts.needs_review,0);
  assert.equal(Object.values(plan.counts).reduce((a,b)=>a+b,0),plan.records);
  assert.equal(plan.ledger.pending,0);assert.equal(plan.ledger.unknown,0);
  // Check transfer eligibility independently of the aggregate preview counts.
  const {cognition:reader}=await import(resolve('src/cognition.mjs'));
  inspect(townFile(wSource),db=>{
    const person=id=>db.prepare('SELECT * FROM people JOIN town_presence USING(personaId) WHERE personaId=?').get(id);
    db.exec('PRAGMA query_only=ON; BEGIN');
    const memory=reader({db,worldInstanceId:wSource,person,now:()=>now,tx:()=>assert.fail('read only'),soulFor:id=>person(id)?.soulId,
      localFor:s=>db.prepare('SELECT personaId FROM town_presence WHERE soulId=?').get(s)?.personaId});
    const permits=(category,sourceId)=>memory.permitsSoul('alice',person('alice').permissionVersion,{category,sourceId,purpose:'transfer'});
    for(const id of originals) assert.ok(permits('history',id));
    const mixed=db.prepare("SELECT summaryId,sourceEventIds FROM cognition_summaries WHERE personaId='alice'").get();
    assert.equal(JSON.parse(mixed.sourceEventIds).filter(id=>permits('history',id)).length,1);
    assert.equal(permits('summary',mixed.summaryId),false);
  });
  console.log('PREVIEW',plan.records,plan.counts,plan.ledger,'transfer: 254 histories, mixed summary excluded');
  const legacy=()=>worldsBefore.map(x=>inspect(townFile(x.worldInstanceId),db=>
    ['cognition_history','cognition_soul','persona_cognitions','cognition_summaries'].map(table=>
      db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())));
  const before=legacy();
  async function manualMigration() {
    const backups=new Set();
    const step=()=>protectUniverse(installation,async backup=>{
      assert.equal(backup.status,'verified');assert(!backups.has(backup.name));backups.add(backup.name);
      await holdMemory({...installation,sdk,root,agentId,bundle,backup,expectedDigest});
      return applyMemory({...installation,backup,locksHeld:true,expectedDigest});
    });
    let result=await step();
    const {batchId}=result;
    assert.equal(result.status,'STAGING');assert.equal(result.remaining,plan.records-128);
    assert.equal(pendingUpdate(folder).memoryVersion,2);
    const {service:oldService}=await import(join(target,'lib-v0613/service.mjs'));
    await assert.rejects(oldService(host),/INVALID_HANDOVER/);
    const {checkMemoryStartup}=await import(resolve('src/town-archive.mjs'));
    assert.throws(()=>checkMemoryStartup(installation),/MEMORY_MIGRATION_REQUIRED/);
    const resumed=previewMemory(installation);
    assert.equal(resumed.status,'STAGING');assert.equal(resumed.digest,expectedDigest);
    const checkpoint=()=>inspect(registryFile,db=>db.prepare('SELECT checkpoint FROM memory_migration WHERE batchId=?').get(batchId).checkpoint);
    const checkpoints=[checkpoint()];assert.equal(checkpoints[0],128);
    while(result.remaining) {
      const left=result.remaining;
      result=await step();assert.equal(result.batchId,batchId);
      assert.equal(result.remaining,Math.max(0,left-128));
      checkpoints.push(checkpoint());
      assert.equal(checkpoints.at(-1),plan.records-result.remaining);
    }
    assert.equal(result.status,'ACTIVE');
    const totals=()=>inspect(registryFile,db=>db.prepare(`SELECT (SELECT count(*) FROM memory_entries) entries,
      (SELECT count(*) FROM memory_revisions) revisions,(SELECT count(*) FROM memory_manifest) inputs`).get());
    const active=totals();
    assert.equal((await step()).records,0);assert.deepEqual(totals(),active);
    return {batchId,checkpoints,backups};
  }
  async function onlineMigration() {
    const migrate=(apply,memoryApproval,timeout=10000)=>hotRelease({sdk,root,projectId,agentId,folder,bundle,
      apply,migrateMemory:true,memoryApproval},{timeout});
    const preview=await migrate(),{approval,memory}=preview;
    assert.deepEqual([preview.from,preview.to,preview.phase],['0.6.13','0.6.20','preview']);
    assert.ok(typeof approval==='string' && approval.length>0);
    assert.equal(memory.status,'PREVIEW');assert.equal(memory.ready,true);
    assert.deepEqual(memory.counts,plan.counts);
    const wrong=(approval[0]==='0'?'1':'0')+approval.slice(1);
    for(const token of [undefined,wrong]) {
      await assert.rejects(migrate(true,token),/MEMORY_APPROVAL_REQUIRED/);
      assert.equal(pendingUpdate(folder),null);
    }
    assert.deepEqual(await list(),worldsBefore);
    assert.ok(existsSync(join(target,'lib-v0613/service.mjs')));
    await assert.rejects(migrate(true,approval,100),/HOT_BUILD_TIMEOUT/);
    const hold=pendingUpdate(folder);assert.equal(hold.phase,'hold');
    const checkHold=async()=>{
      const retry=await migrate();
      assert.equal(retry.phase,'hold');assert.equal(retry.approval,approval);
      for(const apply of [false,true]) await assert.rejects(run(apply));
      for(const token of [undefined,wrong]) await assert.rejects(migrate(true,token),/MEMORY_APPROVAL_REQUIRED/);
      assert.deepEqual(pendingUpdate(folder),hold);
      assert.equal(previewMemory(installation).status,'PREVIEW');
      assert.deepEqual(accounts(),budget);
    };
    await checkHold();
    compile('bbbbbbbbbbbb');
    const {service}=await import(join(target,'lib-v0620/service.mjs'));
    let started=false;
    const replacement=service(host,{signal:new AbortController().signal}).then(next=>{started=true;return next;});
    await assert.rejects(migrate(true,approval,200),/HOT_DRAIN_TIMEOUT/);
    await checkHold();
    assert.equal(started,false);assert.equal((await req('state',again)).fault,false);
    assert.throws(()=>acquireWriter(folder),/WRITER_BUSY/);
    async function resumeGenesis() {
      await api.close();
      const {exec}=DatabaseSync.prototype;
      try {
        DatabaseSync.prototype.exec=function(sql,...args) {
          if(sql.includes('CREATE TABLE IF NOT EXISTS memory_install')) {
            DatabaseSync.prototype.exec=exec;
            throw Error('SIMULATED_GENESIS_STOP');
          }
          return exec.call(this,sql,...args);
        };
        await assert.rejects(migrate(true,approval),/SIMULATED_GENESIS_STOP/);
      } finally {DatabaseSync.prototype.exec=exec;}
      const {openProtection}=await import(resolve('src/memory-protection.mjs'));
      const databaseId=inspect(registryFile,db=>db.prepare('SELECT database_id FROM ema_store').get().database_id);
      const credentials=()=>({head:openProtection({folder,databaseId}).head(),
        files:['memory-protection/events','memory-witness'].map(file=>statSync(join(folder,file)).ino)});
      const original=credentials();assert.equal(original.head.seq,0);
      const interrupted=pendingUpdate(folder);
      assert.equal(interrupted.phase,'hold');assert.equal(interrupted.id,hold.id);
      assert.deepEqual(interrupted.first,hold.first);
      const cut=interrupted.onlineMemory;
      assert.equal(cut.approval,approval);assert.equal(cut.input,expectedDigest);
      assert.notEqual(cut.stopped.name,hold.first.name);
      for(const {name,sha256} of [hold.first,cut.stopped]) {
        const batch=verifyUniverse({...installation,name});
        assert.equal(batch.status,'verified');assert.equal(batch.sha256,sha256);
        assert.equal(batch.members.length,worldsBefore.length);
      }
      const checkStopped=()=>{
        assert.equal(started,false);assert.deepEqual(pendingUpdate(folder),interrupted);
        assert.deepEqual(credentials(),original);assert.deepEqual(accounts(),budget);
        inspect(registryFile,db=>assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name GLOB 'memory_*'").all(),[]));
      };
      checkStopped();
      console.log('SIMULATED_GENESIS_STOP: verified pair, no personal tables, hold with both backups');
      await assert.rejects(migrate(true,wrong),/MEMORY_APPROVAL_REQUIRED/);
      const retry=await migrate();
      assert.equal(retry.phase,'hold');assert.equal(retry.approval,approval);
      checkStopped();
      const report=await migrate(true,approval);
      assert.deepEqual(credentials(),original);
      assert.equal(report.memory.digest,cut.input);
      assert.deepEqual(report.backups.find(x=>x.name===cut.stopped.name),cut.stopped);
      console.log('Genesis resumed with original approval, protection pair and stopped backup');
      return report;
    }
    const [report,next]=await (genesis?Promise.all([resumeGenesis(),replacement]):
      Promise.all([migrate(true,approval),replacement,delay(100).then(()=>api.close())]));
    api=next;
    assert.equal(report.phase,'ready');assert.equal(report.sha256,preview.sha256);
    assert.deepEqual([report.prior,report.revision],['aaaaaaaaaaaa','bbbbbbbbbbbb']);
    assert.equal(pendingUpdate(folder),null);
    assert.equal((await run(false)).phase,'current');
    assert.equal(api.healthy(),true);assert.throws(()=>acquireWriter(folder),/WRITER_BUSY/);
    assert.deepEqual((await list()).map(x=>[x.worldInstanceId,x.mode,x.runGeneration]),
      worldsBefore.map(x=>[x.worldInstanceId,x.mode,x.runGeneration+1]));
    assert.equal((await api.handle({method:'GET',path:'/town/state',headers:{'x-ema-world':again.worldInstanceId,
      'x-ema-scope':again.scope,'x-ema-generation':String(again.runGeneration)}})).status,409);
    for(const x of await list()) assert.equal((await req('state',x)).fault,false);
    assert.deepEqual(report.backups[0],hold.first);
    const backups=new Set();
    for(const {name,sha256} of report.backups) {
      const batch=verifyUniverse({...installation,name});
      assert.equal(batch.status,'verified');assert.equal(batch.sha256,sha256);
      assert.deepEqual(new Set(batch.members.map(x=>x.worldInstanceId)),new Set(worldsBefore.map(x=>x.worldInstanceId)));
      backups.add(name);
    }
    assert.ok(backups.size>=2);
    return {report,backups};
  }
  const {report:hot,batchId,checkpoints,backups}=await (online?onlineMigration():manualMigration());
  assert.equal(previewMemory(installation).status,'ACTIVE');
  inspect(registryFile,db=>{
    const migration=db.prepare('SELECT * FROM memory_migration').all();
    assert.equal(migration.length,1);
    if(online) {
      const {backup,checksum}=migration[0];
      assert.notEqual(backup,hot.backups[0].name);
      assert.ok(hot.backups.some(x=>x.name===backup && x.sha256===checksum));
    } else assert.equal(migration[0].batchId,batchId);
    assert.equal(migration[0].checkpoint,plan.records);
    for(const [key,count] of Object.entries(plan.counts))
      assert.equal(db.prepare('SELECT count(*) n FROM memory_manifest WHERE disposition=?').get(key).n,count);
    assert.equal(db.prepare(`SELECT count(*) n FROM memory_entries e JOIN memory_grants g USING(soulId,memoryId,revision)
      WHERE category='summary' AND owner=1 AND self=0 AND public=0`).get().n,1);
  });
  assert.deepEqual(accounts(),budget);
  let report=hot;
  if(!online) {
    report=await release({sdk,root,projectId,agentId,folder,bundle,apply:true,stopped:true,withMaintenance});
    assert.deepEqual([report.action,report.from,report.to,report.dryRun],['upgrade','0.6.13','0.6.20',false]);
    assert.equal(pendingUpdate(folder),null);
    await boot('0620');
  }
  const after=await list(),current=after.find(x=>x.worldInstanceId===dst.worldInstanceId);
  assert.equal(after.find(x=>x.worldInstanceId===wSource).mode,'paused');
  const page=(tab,cursor=null)=>req('growth',current,{schemaVersion:2,id:'alice',tab,cursor});
  const profile=[];
  let cursor=null;
  do {
    const part=await page('profile',cursor);
    assert.ok(part.items.length>0 && part.items.length<=20);
    profile.push(...part.items);cursor=part.nextCursor;
    assert.ok(profile.length<=81);
  } while(cursor);
  assert.equal(profile.length,81);
  assert.equal(profile.filter(x=>x.title==='小镇角色档案' && x.text.includes('alice')).length,1);
  assert.deepEqual(new Set(profile.filter(x=>x.title!=='小镇角色档案').map(x=>x.text)),expectedProfile);
  assert.ok((await page('growth')).items.some(x=>x.text==='sample sleep'));
  await api.close();assert.equal(calls,0);
  // Only the destination and registry are available to the installed personal reader.
  const {personalMemory}=await import(join(target,'lib-v0620/engine/soul-memory.mjs'));
  inspect(registryFile,db=>inspect(townFile(current.worldInstanceId),local=>{
    const databaseId=db.prepare('SELECT database_id FROM ema_store').get().database_id;
    const memory=personalMemory({store:{db,databaseId},folder});
    const id=current.worldInstanceId;
    const subject=who=>db.prepare('SELECT soulId FROM soul_world_bindings WHERE worldInstanceId=? AND personaId=?').get(id,who)?.soulId;
    const resident=p=>!!db.prepare(`SELECT 1 FROM soul_residency WHERE worldInstanceId=? AND soulId=? AND generation=? AND state='RESIDENT'`)
      .get(id,p.soulId,p.generation);
    const port=memory.world(id,resident,subject);
    port.bind(local,()=>local.prepare('SELECT tick FROM world_clock').get().tick);
    const alice={personaId:'alice'};
    for(const purpose of ['memory','context','recall','sleep','notebook']) {
      const history=port.list(alice,'history',{purpose,limit:512}).filter(x=>x.origin===wSource);
      assert.equal(history.length,254);assert.deepEqual(new Set(history.map(x=>x.sourceId)),originals);
      for(const category of ['summary','cognition']) assert.deepEqual(port.list(alice,category,{purpose}),[]);
    }
    assert.deepEqual(port.list({...alice,public:true},'history'),[]);
  }));
  assert.deepEqual(legacy(),before);
  assert.deepEqual(accounts(),budget);assert.equal(outbound,0);
  console.log('0.6.13 → 0.6.20',report.action,online?'online approval, build + drain timeout resumes, generation +1, stale request refused':
    'startup refused before migration and at STAGING, checkpoints',checkpoints??'',
    'ACTIVE, verified backups',backups.size,online?'current':'rerun +0','legacy retained, source paused, owner 78+2+identity and mixed summary, self 254, budget unchanged, attempts/outbound 0');
  }
}
