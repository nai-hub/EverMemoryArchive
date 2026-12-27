import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openUniverse} from '../src/universe.mjs';
import {openTown} from '../src/town.mjs';
import {openStore} from '../src/store.mjs';
import {checkMemoryStartup,protectTown,recoverTown,previewUniverseBackup,protectUniverse,verifyUniverse,recoverUniverse,inspectInstallation} from '../src/town-archive.mjs';
import {acquireWriter,withMaintenance} from '../src/town-maintenance.mjs';
import {card,create,sdk,world} from './ab-fixture.mjs';

const projectId='default_project',legacy='seaside-town-1';
const options={card,sdk,world,async generate({permit,wire}) {
  assert.equal(permit(Buffer.byteLength(wire)),true);
  return {inputUnits:1000,outputUnits:15,value:[sdk.assistantText('收到')]};
}};
function fixture(t) {
  const home=mkdtempSync('/tmp/ema-r16-archive-');
  const env={HOME:home,PENGUIN_HOME:join(home,'host'),PENGUIN_MACHINE_HOME:join(home,'machine'),TMPDIR:home};
  const run=(...args)=>execFileSync(process.execPath,args,{encoding:'utf8',env,stdio:'pipe'});
  const folder=run('--input-type=module','-e',"import {folder} from './plugin/workbenches/ema-friends/lib/local.mjs';process.stdout.write(folder)");
  assert.ok(folder.startsWith(home+'/'));mkdirSync(folder,{recursive:true,mode:0o700});
  const scope={folder,projectId},clock=()=>Date.UTC(2026,0,2);
  let api;
  t.after(async()=>{try {await api?.close();} finally {rmSync(home,{recursive:true,force:true});}});
  const open=async()=>api=await openUniverse({...scope,clock,automatic:false,options});
  const close=()=>api.close();
  const registry=join(folder,'universe.sqlite'),root=join(folder,'town.sqlite');
  const file=id=>id===legacy?root:join(folder,'worlds',id,'town.sqlite');
  const cli=(...args)=>JSON.parse(run('scripts/archive-friends.mjs',...args));
  const upgrade=(...args)=>JSON.parse(run('scripts/upgrade-friends.mjs',...args));
  return {folder,scope,registry,root,clock,file,open,close,cli,upgrade};
}
function query(file,sql,...values) {
  const db=new DatabaseSync(file,{readOnly:true});
  try {return db.prepare(sql).all(...values);} finally {db.close();}
}
function moveFixture(file,dest) {
  for (const suffix of ['','-wal','-shm','-journal']) if (existsSync(file+suffix)) renameSync(file+suffix,dest+suffix);
}
function edit(file,sql,...values) {
  const release=acquireWriter(dirname(file));
  try {
    const db=new DatabaseSync(file);
    try {db.prepare(sql).run(...values);} finally {db.close();}
  } finally {release();}
}
async function request(api,path,body,w) {
  const headers={'content-type':'application/json'};
  if (w) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-generation':String(w.runGeneration),'x-ema-scope':w.scope});
  const r=await api.handle({method:body?'POST':'GET',path:'/town/'+path,headers,body:body && {requestId:randomUUID(),...body}});
  assert.equal(r.status,200,`${path} ${r.body.error}`);return r.body;
}
async function addWorld(api) {
  const {worldInstanceId:id}=await request(api,'world/create',{presetId:'preset.seaside',version:'1.0.0'});
  const w=(await request(api,'worlds')).worlds.find(row=>row.worldInstanceId===id);
  await request(api,'create',{...create('friend'),version:0},w);
  return w;
}

test('0.6.13 · online batch leaves writer leases with the running universe',async t=>{
  const f=fixture(t),api=await f.open(),a=await addWorld(api),b=await addWorld(api);
  const batch=await previewUniverseBackup(f.scope);
  assert.equal(batch.status,'verified');
  assert.deepEqual(batch.members.map(m=>m.worldInstanceId),[a.worldInstanceId,b.worldInstanceId].sort());
  assert.deepEqual(verifyUniverse({...f.scope,name:batch.name}),batch);
  await assert.rejects(protectUniverse({...f.scope,online:true}),/WRITER_BUSY/);
  await assert.rejects(previewUniverseBackup({...f.scope,projectId:'other'}),/SCOPE_MISMATCH/);
  assert.throws(()=>acquireWriter(f.folder),/WRITER_BUSY/);
});

test('0.6.13 · reject changes between pins but keep the common cut during later WAL appends',async t=>{
  const f=fixture(t),api=await f.open(),id=(await addWorld(api)).worldInstanceId;
  await f.close();
  const file=f.file(id),root=acquireWriter(f.folder),child=acquireWriter(dirname(file));
  const writer=new DatabaseSync(file);
  try {
    writer.exec('CREATE TABLE snapshot_probe(n INTEGER)');
    const prepare=DatabaseSync.prototype.prepare;
    let pins=0;
    const mock=t.mock.method(DatabaseSync.prototype,'prepare',function(sql,...args){
      if (sql==='SELECT 1 FROM sqlite_schema LIMIT 1' && ++pins===2) writer.exec('INSERT INTO snapshot_probe VALUES(1)');
      return prepare.call(this,sql,...args);
    });
    await assert.rejects(previewUniverseBackup(f.scope),/STALE_BATCH/);
    mock.mock.restore();
    const pending=previewUniverseBackup(f.scope);
    writer.exec('INSERT INTO snapshot_probe VALUES(2)');
    const batch=await pending,target=join(f.folder,'preview-copy');
    const changed=previewUniverseBackup(f.scope);
    writer.exec("UPDATE ema_store SET database_id='changed'");
    await assert.rejects(changed,/SCOPE_MISMATCH/);
    writer.prepare('UPDATE ema_store SET database_id=?').run(batch.members[0].databaseId);
    writer.close();child();root();
    recoverUniverse({...f.scope,name:batch.name,target,apply:true});
    assert.deepEqual(query(join(target,'worlds',id,'town.sqlite'),'SELECT n FROM snapshot_probe').map(r=>r.n),[1]);
    assert.equal(query(file,'SELECT n FROM snapshot_probe').length,2);
  } finally {if (writer.isOpen) writer.close();child();root();}
});

test('R16-05 · registry-only CLI backup, verification, preview and exclusive isolated apply never seed a root world',async t=>{
  const f=fixture(t),api=await f.open();
  await request(api,'app/budget',{version:0,dayCap:3});await f.close();
  assert.equal(f.upgrade().reason,'NO_LEGACY_WORLD');
  assert.throws(()=>f.upgrade('--stage','0'.repeat(64)),/NO_LEGACY_WORLD/);
  const batch=f.cli('backup');assert.deepEqual(batch.members,[]);
  assert.equal(f.cli('verify',batch.name).status,'verified');
  const target=join(f.folder,'restored-empty');
  assert.equal(f.cli('restore',batch.name,'empty').status,'ready');assert.equal(existsSync(target),false);
  assert.equal(f.cli('restore',batch.name,'empty','--apply').status,'restored-isolated');
  assert.throws(()=>f.cli('restore',batch.name,'empty','--apply'),/TARGET_EXISTS/);
  assert.deepEqual(readdirSync(target),['universe.sqlite']);
  const file=join(target,'universe.sqlite');
  assert.equal(query(file,'SELECT dayCap FROM app_budget')[0].dayCap,3000000);
  assert.throws(()=>openStore({file,projectId,worldInstanceId:'ema-universe-v1'}),/identity/);
  assert.equal(existsSync(f.root),false);assert.equal(existsSync(join(f.folder,'worlds')),false);
});

test('R16-05 · registered worlds, including archived worlds, require all locks, members and the same ledger',async t=>{
  const f=fixture(t),api=await f.open(),a=await addWorld(api),b=await addWorld(api);
  const {worldInstanceId,scope,revision,runGeneration}=b;
  await request(api,'world/mode',{worldInstanceId,scope,revision,runGeneration,mode:'archived'});
  await assert.rejects(protectUniverse(f.scope),/WRITER_BUSY/);await f.close();
  const release=acquireWriter(dirname(f.file(b.worldInstanceId)));
  try {await assert.rejects(withMaintenance(f.folder,()=>assert.fail()),/WRITER_BUSY/);} finally {release();}
  const batch=await withMaintenance(f.folder,result=>{
    assert.throws(()=>acquireWriter(f.folder),/WRITER_BUSY/);
    for (const w of [a,b]) assert.throws(()=>acquireWriter(dirname(f.file(w.worldInstanceId))),/WRITER_BUSY/);
    return result;
  });
  assert.equal(batch.members.length,2);assert.equal(existsSync(f.root),false);
  const spec={...f.scope,name:batch.name},target=join(f.folder,'isolated');
  assert.deepEqual(verifyUniverse(spec),batch);
  assert.equal(recoverUniverse({...spec,target}).status,'ready');assert.equal(existsSync(target),false);
  assert.equal(recoverUniverse({...spec,target,apply:true}).dispatch,'blocked');
  assert.deepEqual(readdirSync(target).sort(),['universe.sqlite','worlds']);
  for (const w of [a,b]) {
    const file=join(target,'worlds',w.worldInstanceId,'town.sqlite');
    assert.equal(query(file,'SELECT recovery_generation n FROM ema_store')[0].n,2);
    assert.equal(query(file,'SELECT id FROM town_people')[0].id,'friend');
    assert.throws(()=>openStore({file,projectId,worldInstanceId:w.worldInstanceId}),/identity/);
  }
  const empty=join(f.folder,'empty');mkdirSync(empty,{mode:0o700});
  const link=join(f.folder,'alias');symlinkSync(empty,link);
  for (const path of [empty,link,f.folder,join(f.folder,'worlds',randomUUID()),join(f.folder,'universe-backups','restore')])
    assert.throws(()=>recoverUniverse({...spec,target:path,apply:true}),/TARGET/);
  const [m]=batch.members,archive=join(dirname(f.file(m.worldInstanceId)),'backups',m.name);
  const bytes=readFileSync(archive);bytes[bytes.length-1]^=1;writeFileSync(archive,bytes);
  const bad=join(f.folder,'bad');assert.throws(()=>recoverUniverse({...spec,target:bad,apply:true}),/AUTHENTICATION/);
  assert.equal(existsSync(bad),false);rmSync(archive);assert.throws(()=>verifyUniverse(spec),/ENOENT/);
});

async function oldTown(f) {
  const release=acquireWriter(f.folder);
  const api=openTown({...options,automatic:false,clock:f.clock,projectId,worldInstanceId:legacy,file:f.root,authorized:()=>true});
  try {
    const birth=await request(api,'create',{version:0,...create('old')});
    for (const text of ['早上好','你好']) {
      const {version}=await request(api,'state');
      await request(api,'message',{version,room:birth.people[0].session,text,mention:null});
      await api.pulse();
    }
  } finally {await api.close();release();}
}

test('R16-19 · session-only legacy chat stays local, stable personal records block registration without writes',async t=>{
  const f=fixture(t);await oldTown(f);
  assert.ok(query(f.root,"SELECT 1 FROM cognition_history WHERE session<>''").length);
  checkMemoryStartup(f.scope);
  const blocked=async()=>{
    const before=readFileSync(f.root);
    assert.throws(()=>checkMemoryStartup(f.scope),/MEMORY_MIGRATION_REQUIRED/);
    await assert.rejects(f.open(),/MEMORY_MIGRATION_REQUIRED/);
    assert.deepEqual(readFileSync(f.root),before);
    for (const file of [f.registry,join(f.folder,'memory-protection'),join(f.folder,'memory-witness')]) assert(!existsSync(file));
  };
  edit(f.root,`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,createdAt,updatedAt)
    VALUES(?,'old','preference','self','fixture',1,1)`,randomUUID());
  await blocked();
  edit(f.root,"DELETE FROM persona_cognitions WHERE personaId='old'");
  checkMemoryStartup(f.scope);
  const [{eventId,session}]=query(f.root,'SELECT eventId,session FROM cognition_history LIMIT 1');
  edit(f.root,"UPDATE cognition_history SET session='' WHERE eventId=?",eventId);
  await blocked();
  edit(f.root,'UPDATE cognition_history SET session=? WHERE eventId=?',session,eventId);
  checkMemoryStartup(f.scope);
  edit(f.root,"UPDATE fact_scope SET sessionId='',bindingVersion=0 WHERE eventId IN (SELECT eventId FROM inbox JOIN experiences USING(commitRef))");
  await blocked();
});

test('R16-05 · legacy root retained, settled and prior-day unresolved costs cannot disappear or roll back',async t=>{
  const f=fixture(t);await oldTown(f);
  const old={...f.scope,worldInstanceId:legacy};
  const original=await protectTown(old);
  assert.ok(original.counts.gate_attempt>=2);
  edit(f.root,"UPDATE gate_attempt SET bucket=bucket-1,state='unknown',actual=NULL WHERE seq=(SELECT min(seq) FROM gate_attempt)");
  await f.open();await f.close();
  const before=query(f.registry,'SELECT attemptId,bucket,state,worst,actual FROM universe_attempts ORDER BY bucket');
  assert.ok(before.some(a=>a.state==='unknown') && before.some(a=>a.state==='settled'));
  const batch=await protectUniverse(f.scope);
  assert.equal(batch.members[0].worldInstanceId,legacy);
  assert.equal(recoverTown({...old,name:original.name}).status,'verified');
  const spec={...f.scope,name:batch.name},target=join(f.folder,'copy');
  recoverUniverse({...spec,target,apply:true});
  assert.deepEqual(query(join(target,'universe.sqlite'),'SELECT attemptId,bucket,state,worst,actual FROM universe_attempts ORDER BY bucket'),before);
  assert.equal(query(join(target,'town.sqlite'),'SELECT id FROM town_people')[0].id,'old');
  assert.equal(query(f.root,'SELECT recovery_generation n FROM ema_store')[0].n,1);
  const next=join(f.folder,'next');
  edit(f.registry,'UPDATE app_budget SET dayCap=0,revision=revision+1');
  assert.throws(()=>recoverUniverse({...spec,target:next,apply:true}),/STALE_BATCH/);
  assert.equal(existsSync(next),false);assert.equal(verifyUniverse(spec).status,'verified');
  edit(f.registry,"DELETE FROM universe_attempts WHERE state='unknown'");
  await assert.rejects(withMaintenance(f.folder,()=>assert.fail()),/INCOMPLETE_LEDGER/);
  assert.throws(()=>f.upgrade(),/INCOMPLETE_LEDGER/);
  assert.deepEqual(readdirSync(join(f.folder,'universe-backups','backups')),[batch.name]);
});

for (const root of [false,true]) test(`R16-05 · missing ${root?'legacy root':'ordinary world'} permits only a complete isolated batch under review`,async t=>{
  const f=fixture(t);
  if (root) await oldTown(f);
  const api=await f.open(),kept=f.file((await addWorld(api)).worldInstanceId);
  const lost=f.file(root?legacy:(await addWorld(api)).worldInstanceId);
  await f.close();
  const batch=await protectUniverse(f.scope),target=join(f.folder,'isolated'),spec={...f.scope,name:batch.name,target};
  const presence=query(lost,'SELECT * FROM town_presence'),ledger=query(f.registry,'SELECT * FROM universe_attempts ORDER BY attemptId');
  const registryBytes=readFileSync(f.registry),keptBytes=readFileSync(kept);
  moveFixture(lost,lost+'.saved');
  assert.deepEqual(verifyUniverse(spec),batch);
  const strict=root?/INCOMPLETE_WORLD/:/MISSING_DATABASE/;
  assert.throws(()=>inspectInstallation(f.scope),strict);
  await assert.rejects(protectUniverse(f.scope),strict);
  await assert.rejects(previewUniverseBackup(f.scope),/MISSING_DATABASE/);
  for (const apply of [false,true]) {
    const result=recoverUniverse({...spec,apply});
    assert.equal(result.status,apply?'restored-isolated':'ready');assert.equal(result.review,'MISSING_WORLD');
    assert.equal(result.dispatch,'blocked');assert.equal(result.generation,2);assert.equal(existsSync(target),apply);
    assert.equal(existsSync(lost),false);assert.equal(existsSync(f.root),false);
    assert.ok(readFileSync(f.registry).equals(registryBytes) && readFileSync(kept).equals(keptBytes));
  }
  const copy=file=>join(target,file.slice(f.folder.length+1));
  for (const file of [f.registry,kept,lost]) assert.equal(query(copy(file),'SELECT recovery_generation n FROM ema_store')[0].n,2);
  assert.deepEqual(query(copy(lost),'SELECT * FROM town_presence'),presence);
  assert.deepEqual(query(copy(f.registry),'SELECT * FROM universe_attempts ORDER BY attemptId'),ledger);
  assert.throws(()=>recoverUniverse({...spec,apply:true}),/TARGET_EXISTS/);
  edit(f.registry,'UPDATE app_budget SET revision=revision+1');
  const next=join(f.folder,'stale');
  for (const apply of [false,true]) assert.throws(()=>recoverUniverse({...spec,target:next,apply}),/STALE_BATCH/);
  assert.equal(existsSync(next),false);
});

test('R16-05 · missing world never excuses unsafe paths, invalid registry, inconsistent peers or incomplete backups',async t=>{
  const f=fixture(t),api=await f.open();await addWorld(api);await addWorld(api);await f.close();
  const {name,members:[a,b]}=await protectUniverse(f.scope),lost=f.file(a.worldInstanceId),kept=f.file(b.worldInstanceId);
  const target=join(f.folder,'refused'),archive=join(dirname(lost),'backups',a.name);
  const reject=reason=>{
    for (const apply of [false,true]) assert.throws(()=>recoverUniverse({...f.scope,name,target,apply}),reason);
    assert.equal(existsSync(target),false);
  };
  moveFixture(lost,lost+'.saved');
  symlinkSync(lost+'.saved',lost);reject(/UNSAFE_FILE/);rmSync(lost);
  writeFileSync(lost+'-wal','',{mode:0o600});reject(/ORPHAN_DATABASE/);rmSync(lost+'-wal');
  edit(f.registry,"UPDATE ema_store SET project_id='other'");reject(/SCOPE_MISMATCH/);
  edit(f.registry,'UPDATE ema_store SET project_id=?',projectId);
  edit(kept,'UPDATE town_presence SET generation=generation+1');reject(/INCOMPLETE_RESIDENCE/);
  edit(kept,'UPDATE town_presence SET generation=generation-1');
  const bytes=readFileSync(archive);bytes[bytes.length-1]^=1;writeFileSync(archive,bytes);reject(/AUTHENTICATION_FAILED/);
  renameSync(archive,archive+'.saved');reject(/ENOENT/);
  assert.equal(existsSync(lost),false);
});

test('R16-05 · lost registry, missing registered root, unmatched legacy data and unregistered directories stop maintenance',async t=>{
  const f=fixture(t);await oldTown(f);await f.open();await f.close();
  const batch=await protectUniverse(f.scope);
  moveFixture(f.registry,f.registry+'.saved');
  await assert.rejects(f.open(),/NEEDS_ATTENTION/);
  assert.equal(f.cli('restore',batch.name,'lost').review,'MISSING_REGISTRY');
  const restored=f.cli('restore',batch.name,'lost','--apply');
  assert.equal(restored.dispatch,'blocked');assert.equal(restored.generation,2);
  assert.equal(existsSync(f.registry),false);
  assert.equal(query(join(f.folder,'restored-lost','universe.sqlite'),'SELECT count(*) n FROM soul_residency')[0].n,1);
  assert.throws(()=>f.cli('backup'),/MISSING_REGISTRY/);
  assert.throws(()=>f.upgrade(),/MISSING_REGISTRY/);
  await assert.rejects(withMaintenance(f.folder,()=>assert.fail()),/MISSING_REGISTRY/);
  moveFixture(f.registry+'.saved',f.registry);moveFixture(f.root,f.root+'.saved');
  assert.throws(()=>f.upgrade(),/INCOMPLETE_WORLD/);
  await assert.rejects(protectUniverse(f.scope),/INCOMPLETE_WORLD/);
  assert.equal(existsSync(f.root),false);moveFixture(f.root+'.saved',f.root);
  const g=fixture(t);await g.open();await g.close();
  await oldTown(g);
  await assert.rejects(g.open(),/NEEDS_ATTENTION/);
  assert.throws(()=>inspectInstallation(g.scope),/INCOMPLETE_WORLD/);
  await assert.rejects(withMaintenance(g.folder,()=>assert.fail()),/INCOMPLETE_WORLD/);
  const h=fixture(t);await h.open();await h.close();
  mkdirSync(join(h.folder,'worlds',randomUUID()),{recursive:true,mode:0o700});
  await assert.rejects(protectUniverse(h.scope),/INCOMPLETE_WORLD/);
  moveFixture(h.registry,h.registry+'.saved');
  assert.throws(()=>h.cli('backup'),/MISSING_REGISTRY/);
  await assert.rejects(withMaintenance(h.folder,()=>assert.fail()),/MISSING_REGISTRY/);
  assert.equal(existsSync(h.registry),false);assert.equal(existsSync(h.root),false);
  writeFileSync(h.registry+'-wal','',{mode:0o600});
  await assert.rejects(withMaintenance(h.folder,()=>assert.fail()),/ORPHAN_DATABASE/);
});

test('R16-05 · a historical member cannot reactivate a departed soul and a superseded batch cannot be applied',async t=>{
  const f=fixture(t),api=await f.open(),a=(await addWorld(api)).worldInstanceId,b=(await addWorld(api)).worldInstanceId;
  await f.close();const batch=await protectUniverse(f.scope);
  const soul=id=>query(f.file(id),'SELECT soulId FROM town_presence')[0].soulId;
  const first=soul(a),second=soul(b);
  // Model the single old identity in the synthetic registry, including the
  // corresponding v2 graph. Keep foreign keys enabled even in the fixture.
  for (const table of ['memory_timeline','memory_views','memory_grants','memory_revisions','memory_entries','life_segments','memory_heads'])
    edit(f.registry,`DELETE FROM ${table} WHERE soulId=?`,second);
  // Model a later completed move with the same local name. The archive must
  // reject a second PRESENT projection even when persona counts still match.
  edit(f.registry,'DELETE FROM soul_residency WHERE soulId=?',second);
  edit(f.registry,'DELETE FROM soul_world_bindings WHERE soulId=?',second);
  edit(f.registry,'DELETE FROM soul_registry WHERE soulId=?',second);
  edit(f.registry,"INSERT INTO soul_world_bindings VALUES(?,?,'friend')",first,b);
  edit(f.registry,'UPDATE soul_residency SET generation=2,worldInstanceId=?',b);
  edit(f.registry,'UPDATE life_segments SET endTick=startTick,cutoff=0 WHERE soulId=?',first);
  edit(f.registry,`INSERT INTO life_segments(soulId,generation,worldInstanceId,personaId,startTick,elapsed)
    VALUES(?,2,?,'friend',0,0)`,first,b);
  edit(f.file(b),'UPDATE town_presence SET generation=2,soulId=?',first);
  await assert.rejects(protectUniverse(f.scope),/INCOMPLETE_RESIDENCE|INVALID_ARCHIVE/);
  edit(f.file(a),"UPDATE town_presence SET state='AWAY'");
  const member=batch.members.find(m=>m.worldInstanceId===a);
  const isolated=join(f.folder,'historical');
  const spec={...member,projectId,folder:dirname(f.file(a)),target:isolated};
  assert.equal(recoverTown(spec).status,'ready');assert.equal(existsSync(isolated),false);
  assert.equal(recoverTown({...spec,apply:true}).status,'restored-isolated');
  assert.equal(query(join(isolated,'town.sqlite'),'SELECT state FROM town_presence')[0].state,'AWAY');
  assert.equal(query(f.file(b),'SELECT state FROM town_presence')[0].state,'PRESENT');
  assert.throws(()=>recoverUniverse({...f.scope,name:batch.name,target:join(f.folder,'prior'),apply:true}),/STALE_BATCH/);
  assert.equal((await protectUniverse(f.scope)).status,'verified');
});

test('R16-05 · legacy observation, configured limits, owner confirmation and current ledger survive two boots',async t=>{
  for (const configured of [false,true]) {
    const f=fixture(t);await oldTown(f);
    if (configured) edit(f.root,'UPDATE town_budget_shared SET dayCap=5000000,dayCalls=75');
    const record=()=>['people','town_people','town_sessions','town_messages','persona_cognitions','gate_attempt']
      .map(table=>query(f.root,`SELECT * FROM ${table} ORDER BY rowid`));
    const before=record();
    const charges=query(f.root,'SELECT id,actual FROM gate_attempt ORDER BY id');
    let api=await f.open();
    const original=await request(api,'app/budget');
    assert.equal(original.dayCap,configured?5:null);assert.equal(original.review,configured);
    assert.equal(original.spent,charges.reduce((n,a)=>n+a.actual,0)/1e6);
    const bindings=()=>query(f.registry,'SELECT * FROM soul_world_bindings');
    const initial=bindings();assert.equal(initial.length,1);
    assert.deepEqual(query(f.registry,'SELECT attemptId AS id,actual FROM universe_attempts ORDER BY id'),charges);
    assert.deepEqual(query(f.registry,'SELECT DISTINCT subjectKey FROM universe_attempts').map(a=>a.subjectKey),[initial[0].soulId]);
    if (configured) {
      const body={dayCap:4,version:original.version};
      const denied=await api.handle({method:'POST',path:'/town/app/budget',headers:{'content-type':'application/json'},body:{...body,requestId:randomUUID()}});
      assert.equal(denied.status,409);
      const saved=await request(api,'app/budget',{...body,confirm:true});assert.equal(saved.review,false);
    }
    await f.close();api=await f.open();
    const current=await request(api,'app/budget');
    assert.equal(current.review,false);assert.equal(current.dayCap,configured?4:null);
    assert.equal(current.spent,original.spent);assert.deepEqual(bindings(),initial);
    assert.deepEqual(record(),before);
  }
});

// Exercise the owner API. Both worlds already have a local 'friend'; only the
// selected generation travels, and the destination must keep its original one.
async function passage(f,from,to,generation,stage='DONE') {
  const api=await f.open();
  try {
    const w=(await request(api,'worlds')).worlds.find(p=>p.worldInstanceId===to);
    const {candidates,target}=await request(api,'world/transfer/preview',null,w);
    const selected=candidates.find(p=>p.source.worldInstanceId===from && p.generation===generation);
    assert.ok(selected);
    const body={confirmation:'administrative',requestId:randomUUID(),source:selected.source,ref:selected.ref,generation,target};
    const result=await request(api,'world/transfer',body,w);
    assert.equal(result.stage,stage);
    if (stage==='DONE') assert.deepEqual(await request(api,'world/transfer',body,w),result);
    return result.transferId;
  } finally {await f.close();}
}

test('R16-06 · two I11 round trips preserve every receipt, one residence and the original budget; old copies stay offline',async t=>{
  const f=fixture(t),api=await f.open(),a=(await addWorld(api)).worldInstanceId,b=(await addWorld(api)).worldInstanceId;
  await request(api,'app/budget',{version:0,dayCap:2});await f.close();
  const presence=(id,file=f.file(id))=>query(file,'SELECT * FROM town_presence ORDER BY personaId');
  const [{soulId}]=presence(a),original=presence(b)[0];
  const budget=()=>query(f.registry,'SELECT * FROM app_budget');
  const before=budget(),initial=await protectUniverse(f.scope);
  const member=initial.members.find(m=>m.worldInstanceId===a);
  const target=join(f.folder,'historical'),old={...member,projectId,folder:dirname(f.file(a)),target};
  let prior=initial,remoteId;
  for (let n=1;n<=4;n++) {
    const [from,to]=n%2?[a,b]:[b,a],transferId=await passage(f,from,to,n);
    const away=presence(from).find(p=>p.soulId===soulId),here=presence(to).find(p=>p.soulId===soulId);
    if (n===1) {
      remoteId=here.personaId;assert.notEqual(remoteId,'friend');
      assert.equal(recoverTown(old).status,'ready');assert.equal(existsSync(target),false);
      assert.equal(recoverTown({...old,apply:true}).status,'restored-isolated');
      const file=join(target,'town.sqlite');
      assert.equal(presence(a,file)[0].state,'AWAY');
      assert.throws(()=>openStore({file,projectId,worldInstanceId:a}),/identity/);
    }
    assert.deepEqual([away.state,away.generation,away.transferId],['AWAY',n,transferId]);
    assert.deepEqual([here.state,here.generation,here.transferId,here.personaId],['PRESENT',n+1,null,to===a?'friend':remoteId]);
    assert.deepEqual(presence(b).find(p=>p.soulId===original.soulId),original);
    assert.equal(query(f.registry,"SELECT count(*) n FROM soul_transfers WHERE stage='DONE'")[0].n,n);
    for (const id of [from,to]) assert.equal(query(f.file(id),'SELECT count(*) n FROM town_passages WHERE privateState IS NULL')[0].n,n);
    const stale={...f.scope,name:prior.name,target:join(f.folder,'stale')};
    assert.equal(verifyUniverse(stale).status,'verified');
    for (const apply of [false,true]) assert.throws(()=>recoverUniverse({...stale,apply}),/STALE_BATCH/);
    assert.equal(existsSync(stale.target),false);
    prior=await protectUniverse(f.scope);
    assert.equal(prior.status,'verified');assert.equal(prior.members.length,2);
    assert.equal(JSON.stringify(prior).includes(soulId),false);
  }
  assert.deepEqual(budget(),before);assert.equal(query(f.registry,'SELECT count(*) n FROM universe_attempts')[0].n,0);
  const copy=join(f.folder,'roundtrip'),spec={...f.scope,name:prior.name,target:copy};
  assert.equal(recoverUniverse(spec).dispatch,'blocked');assert.equal(existsSync(copy),false);
  assert.equal(recoverUniverse({...spec,apply:true}).dispatch,'blocked');
  for (const id of [a,b]) {
    const file=join(copy,'worlds',id,'town.sqlite');
    assert.deepEqual(presence(id,file),presence(id));
    assert.throws(()=>openStore({file,projectId,worldInstanceId:id}),/identity/);
  }
  const sql='SELECT * FROM soul_transfers ORDER BY generation';
  assert.deepEqual(query(join(copy,'universe.sqlite'),sql),query(f.registry,sql));
});

test('R16-06 · an interrupted transfer blocks maintenance until the coordinator resumes from staged receipts',async t=>{
  const f=fixture(t),api=await f.open(),a=(await addWorld(api)).worldInstanceId,b=(await addWorld(api)).worldInstanceId;
  await f.close();const before=await protectUniverse(f.scope);
  edit(f.registry,`CREATE TRIGGER hold_assign BEFORE UPDATE OF stage ON soul_transfers WHEN NEW.stage='ASSIGNED'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  const id=await passage(f,a,b,1,'STAGED');
  await assert.rejects(previewUniverseBackup({...f.scope,passage:true}),/INCOMPLETE_(TRANSFER|RESIDENCE)/);
  await assert.rejects(withMaintenance(f.folder,()=>assert.fail()),/INCOMPLETE_(TRANSFER|RESIDENCE)/);
  const spec={...f.scope,name:before.name,target:join(f.folder,'refused')};
  for (const apply of [false,true]) assert.throws(()=>recoverUniverse({...spec,apply}),/INCOMPLETE_(TRANSFER|RESIDENCE)/);
  assert.equal(existsSync(spec.target),false);
  assert.deepEqual(readdirSync(join(f.folder,'universe-backups','backups')),[before.name]);
  assert.equal(query(f.registry,'SELECT stage FROM soul_transfers WHERE transferId=?',id)[0].stage,'STAGED');
  edit(f.registry,'DROP TRIGGER hold_assign');await f.open();await f.close();
  assert.equal(query(f.registry,'SELECT stage FROM soul_transfers WHERE transferId=?',id)[0].stage,'DONE');
  assert.equal((await protectUniverse(f.scope)).status,'verified');
});

test('R16-06 · incomplete or altered I11 history cannot authorize a batch even after the soul returned',async t=>{
  const f=fixture(t),api=await f.open(),a=(await addWorld(api)).worldInstanceId,b=(await addWorld(api)).worldInstanceId;
  await f.close();const first=await passage(f,a,b,1);await passage(f,b,a,2);
  const batch=await protectUniverse(f.scope),spec={...f.scope,name:batch.name,target:join(f.folder,'refused')};
  // The final segment has no successor from which to infer its arrival tick.
  edit(f.registry,'UPDATE life_segments SET startTick=startTick+1 WHERE generation=3');
  await assert.rejects(protectUniverse(f.scope),/INVALID_MEMORY_INSTALL/);
  edit(f.registry,'UPDATE life_segments SET startTick=startTick-1 WHERE generation=3');
  const here=f.file(a),away=f.file(b);
  async function changed(file,table,field,value,key=first,column='transferId',staleOnly=false) {
    const where=`${table} WHERE ${column}=?`;
    const [{old}]=query(file,`SELECT ${field} AS old FROM ${where}`,key);
    assert.notEqual(old,value);
    const set=v=>edit(file,`UPDATE ${table} SET ${field}=? WHERE ${column}=?`,v,key);
    set(value);
    try {
      if (staleOnly) assert.equal(inspectInstallation(f.scope).layout,'universe');
      else await assert.rejects(protectUniverse(f.scope),/INCOMPLETE_(TRANSFER|RESIDENCE)/);
      const reason=staleOnly?/STALE_BATCH/:/INCOMPLETE_(TRANSFER|RESIDENCE)|STALE_BATCH/;
      for (const apply of [false,true]) assert.throws(()=>recoverUniverse({...spec,apply}),reason);
      assert.equal(existsSync(spec.target),false);
    } finally {set(old);}
  }
  const [{eventId}]=query(here,'SELECT eventId FROM town_passages WHERE transferId=?',first);
  const [{soulId,requestId}]=query(f.registry,'SELECT soulId,requestId FROM soul_transfers WHERE transferId=?',first);
  await changed(away,'town_presence','transferId',first,soulId,'soulId');
  await changed(away,'town_presence','generation',1,soulId,'soulId');
  await changed(f.registry,'soul_transfers','stage','ARRIVED');
  await changed(f.registry,'soul_transfers','sourceId','other');
  await changed(f.registry,'soul_transfers','generation',4);
  await changed(f.registry,'soul_transfers','isReturn',1);
  await changed(f.registry,'universe_commands','commandDigest','1'.repeat(64),requestId,'requestId');
  await changed(here,'town_passages','transferId',randomUUID(),eventId,'eventId');
  await changed(here,'town_passages','proof','2'.repeat(64));
  await changed(here,'town_passages','cutoff',0);
  await changed(here,'town_passages','privateState','{}');
  await changed(away,'town_passages','receipt',randomUUID());
  await changed(away,'town_passages','summary','3'.repeat(64));
  await changed(here,'facts','rootEventId','4'.repeat(64),eventId,'eventId');
  await changed(away,'world_crossings','final',0);
  // This receipt is opaque: it can only be compared against the verified batch.
  await changed(away,'world_crossings','receiptId',randomUUID(),first,'transferId',true);
  assert.deepEqual(readdirSync(join(f.folder,'universe-backups','backups')),[batch.name]);
  assert.equal(recoverUniverse(spec).status,'ready');
});

test('R16-19 · registry memory, journal and encrypted batch must agree before isolated recovery',async t=>{
  const f=fixture(t),api=await f.open(),w=await addWorld(api);await f.close();
  const {openProtection}=await import('../src/memory-protection.mjs');
  const [{database_id:databaseId}]=query(f.registry,'SELECT database_id FROM ema_store');
  const log=openProtection({folder:f.folder,databaseId});
  checkMemoryStartup(f.scope);
  edit(f.registry,'CREATE TABLE memory_probe(id INTEGER PRIMARY KEY,body TEXT)');
  const batch=await protectUniverse(f.scope),target=join(f.folder,'memory-review');
  const spec={...f.scope,name:batch.name,target};
  assert.deepEqual(verifyUniverse({...spec,current:true}),batch);
  edit(f.registry,"INSERT INTO memory_probe VALUES(1,'fixture')");
  assert.throws(()=>recoverUniverse(spec),/STALE_BATCH/);
  assert.throws(()=>verifyUniverse({...spec,current:true}),/STALE_BATCH/);
  const newer=await protectUniverse(f.scope),updated={...spec,name:newer.name};
  const change={key:'a'.repeat(64),kind:'revoke',changeId:'f'.repeat(64)};
  const advance=()=>edit(f.registry,'UPDATE memory_install SET protectionSeq=?,protectionDigest=?',log.head().seq,log.head().digest);
  const ahead=async()=>{
    checkMemoryStartup(f.scope);
    await assert.rejects(protectUniverse(f.scope),/STALE_BATCH/);
    assert.throws(()=>recoverUniverse(updated),/STALE_BATCH/);
    assert.throws(()=>recoverUniverse({...updated,apply:true}),/STALE_BATCH/);
    assert(!existsSync(target));
  };
  log.append({...change,status:'INTENT'});
  await ahead();
  edit(f.registry,`INSERT INTO memory_changes SELECT ?,soulId,?,?,epoch,'BLOCKED',? FROM memory_heads`,
    change.changeId,change.key,change.kind,w.worldInstanceId);
  assert.throws(()=>checkMemoryStartup(f.scope),/STALE_BATCH/);
  advance();await assert.rejects(protectUniverse(f.scope),/PROTECTION_PENDING/);
  log.append({...change,status:'DONE'});
  await ahead();
  edit(f.registry,"UPDATE memory_changes SET status='APPLIED'");
  assert.throws(()=>checkMemoryStartup(f.scope),/STALE_BATCH/);
  advance();assert.throws(()=>recoverUniverse({...updated,apply:true}),/STALE_BATCH/);
  assert(!existsSync(target));
  const latest=await protectUniverse(f.scope),current={...spec,name:latest.name};
  assert.equal(recoverUniverse(current).dispatch,'blocked');
  renameSync(join(f.folder,'memory-witness'),join(f.folder,'lost-witness'));
  assert.throws(()=>checkMemoryStartup(f.scope),/PROTECTION/);
  await assert.rejects(protectUniverse(f.scope),/PROTECTION/);
  assert.throws(()=>recoverUniverse({...current,apply:true}),/PROTECTION/);
  assert(!existsSync(target));
});

test('R16-19 · admission and recovery require intact heads, segments, revisions, grants and owner pages',async t=>{
  const f=fixture(t),api=await f.open();await addWorld(api);await f.close();
  const batch=await protectUniverse(f.scope),target=join(f.folder,'refused');
  const invalid=/INVALID_MEMORY_INSTALL/;
  for (const [damage,repair] of [
    ['ALTER TABLE memory_heads RENAME TO hidden_heads','ALTER TABLE hidden_heads RENAME TO memory_heads'],
    ["UPDATE life_segments SET personaId='unknown'","UPDATE life_segments SET personaId='friend'"],
    ['UPDATE life_segments SET generation=2','UPDATE life_segments SET generation=1'],
    ['UPDATE memory_heads SET watermark=watermark+1','UPDATE memory_heads SET watermark=watermark-1'],
    ['UPDATE memory_entries SET revision=2','UPDATE memory_entries SET revision=1'],
    ['UPDATE memory_revisions SET parent=1','UPDATE memory_revisions SET parent=NULL'],
    ['UPDATE memory_grants SET self=1','UPDATE memory_grants SET self=0'],
    ['UPDATE memory_grants SET owner=0','UPDATE memory_grants SET owner=1'],
    ['UPDATE memory_timeline SET elapsed=elapsed+1','UPDATE memory_timeline SET elapsed=elapsed-1'],
    ["UPDATE memory_timeline SET tab='plans'","UPDATE memory_timeline SET tab='profile'"]
  ]) {
    edit(f.registry,damage);
    assert.throws(()=>checkMemoryStartup(f.scope),invalid,damage);
    await assert.rejects(protectUniverse(f.scope),invalid,damage);
    edit(f.registry,repair);checkMemoryStartup(f.scope);
  }
  edit(f.registry,'DELETE FROM memory_timeline');
  await assert.rejects(f.open(),invalid);
  assert.throws(()=>recoverUniverse({...f.scope,name:batch.name,target,apply:true}),invalid);
  assert(!existsSync(target));
  edit(f.registry,'DELETE FROM memory_grants');
  assert.throws(()=>checkMemoryStartup(f.scope),invalid);
});

test('R16-19 · incomplete staging can be backed up for resume but cannot become a verified installation',async t=>{
  const f=fixture(t),api=await f.open();await addWorld(api);await f.close();
  const status=value=>edit(f.registry,'UPDATE memory_install SET status=?',value);
  status('STAGING');edit(f.registry,'DELETE FROM life_segments');
  const batch=await protectUniverse(f.scope);
  assert.deepEqual(verifyUniverse({...f.scope,name:batch.name,current:true}),batch);
  assert.throws(()=>checkMemoryStartup(f.scope),/MEMORY_MIGRATION_REQUIRED/);
  assert.throws(()=>recoverUniverse({...f.scope,name:batch.name,target:join(f.folder,'staging')}),/MEMORY_MIGRATION_REQUIRED/);
  for (const state of ['VERIFIED','ACTIVE']) {
    status(state);
    await assert.rejects(protectUniverse(f.scope),/INVALID_MEMORY_INSTALL/);
    assert.throws(()=>checkMemoryStartup(f.scope),/INVALID_MEMORY_INSTALL/);
  }
});
