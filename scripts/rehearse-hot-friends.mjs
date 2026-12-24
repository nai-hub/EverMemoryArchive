import assert from 'node:assert/strict';
import {mkdirSync,readdirSync,existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {tmpdir,homedir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {Socket} from 'node:net';
Socket.prototype.connect=globalThis.fetch=()=>{throw Error('Network disabled');};
// An actual SDK install in a fresh disposable home. Only the compile event
// and module disposal are simulated. Workers inherit the network block.
if (!process.argv[2]) {
  const home=mkdtempSync(join(tmpdir(),'ema-hot-'));
  const offline='data:text/javascript,'+encodeURIComponent(`import {Socket} from 'node:net';
    Socket.prototype.connect=globalThis.fetch=()=>{throw Error('Network disabled');};`);
  try {
    execFileSync(process.execPath,['--import',offline,import.meta.filename,'isolated'],{
      cwd:resolve(import.meta.dirname,'..'),stdio:'inherit',timeout:60000,env:{HOME:home,TMPDIR:home,
        PENGUIN_HOME:join(home,'host'),PENGUIN_MACHINE_HOME:join(home,'machine'),
        PENGUIN_LIB:resolve(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'))}});
  } finally {rmSync(home,{recursive:true,force:true});}
} else {
  assert.equal(process.argv[2],'isolated');
  const {root,projectId,agentId,folder,sdkPath}=await import(resolve('plugin/workbenches/ema-friends/lib/local.mjs'));
  assert.match(process.env.HOME,/\/ema-hot-[a-zA-Z0-9]{6}$/);
  assert.ok(root.startsWith(process.env.HOME+'/')&&folder.startsWith(process.env.HOME+'/'));
  assert(!existsSync(root)&&!existsSync(folder));
  const sdk=await import(sdkPath),{readBundle}=await import(resolve('scripts/friends-release.mjs')),{verifyUniverse}=await import(resolve('src/town-archive.mjs'));
  const base=sdk.workbenchesDir(root,projectId,agentId),target=join(base,'ema-friends'),bundle=readBundle(resolve('dist'));
  const {hotRelease}=await import(resolve('scripts/hot-friends.mjs'));
  const {pendingUpdate}=await import(resolve('src/hot-update.mjs'));
  const run=(apply,timeout=10000)=>hotRelease({sdk,root,projectId,agentId,folder,bundle,apply},{timeout});
  mkdirSync(dirname(base),{recursive:true});
  await sdk.installPluginWorkbenches(root,projectId,agentId,sdk.readLibraryPackage(resolve('dist/ema-friends-UZOkPo/package')));

  const {world,card,create}=await import(resolve('test/ab-fixture.mjs'));
  const {acquireWriter}=await import(resolve('src/town-maintenance.mjs'));

  let now=Date.now(),calls=0,api;
  async function boot() {
    const {openUniverse}=await import(join(target,'lib-v0612/engine/universe.mjs'));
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
  function sample(w,person,n,origin){
   const dir=join(folder,'worlds',w.worldInstanceId),rootUnlock=acquireWriter(folder),unlock=acquireWriter(dir),db=new DatabaseSync(join(dir,'town.sqlite'));
   try{
    const stmt=db.prepare(`insert into persona_cognitions(cognitionId,personaId,kind,subject,value,createdAt,updatedAt) values(?,?,'preference','self',?,1,1)`);
    for(let i=0;i<n;i++)stmt.run(randomUUID(),person,origin+i);
    if(n===78)db.prepare(`INSERT INTO cognition_summaries VALUES(?,?,?,1,'','sleep','sample sleep','[]','["legacy"]',1000,0)`).run(randomUUID(),w.worldInstanceId,person);
   }finally{db.close();unlock();rootUnlock()}
  }
  sample(w,'alice',78,'old');
  await boot();
  const [,dst]=await list();
  const view=await req('world/transfer/preview',dst);
  const {generation,ref,source}=view.candidates.find(x=>x.name==='alice');
  const {stage}=await req('world/transfer',dst,{generation,ref,source,target:view.target});
  assert.equal(stage,'DONE');await api.close();
  sample(dst,'alice',1,'new');
  await boot();
  const [,again]=await list();
  const args={id:'alice',version:(await req('state',again)).growthVersion,tab:'profile',before:0};
  assert.equal((await req('growth',again,args)).origins,undefined);
  const {worldInstanceId,scope,revision,runGeneration}=(await list())[2];
  await req('world/mode',null,{worldInstanceId,scope,revision,runGeneration,mode:'paused'});
  const worldsBefore=await list();
  function compile(revision) {
    mkdirSync(join(target,'.build'));
    writeFileSync(join(target,'.build/status.json'),JSON.stringify({ok:true,revision}),{flag:'wx'});
  }
  compile('aaaaaaaaaaaa');
  const plan=await run(false);
  assert.equal(plan.from,'0.6.12');assert.equal(plan.to,'0.6.13');assert.equal(plan.phase,'preview');
  assert.equal(pendingUpdate(folder),null);
  await assert.rejects(run(true,100),/HOT_BUILD_TIMEOUT/);
  const hold=pendingUpdate(folder);assert.equal(hold.phase,'hold');
  assert.equal((await run(false)).action,'verify');
  compile('bbbbbbbbbbbb');
  const {service}=await import(join(target,'lib-v0613/service.mjs'));
  const host={dataPaths:()=>({dataDir:sdk.workbenchDataDir(root,projectId,agentId,'ema-friends')})};
  let started=false;
  const replacement=service(host,{signal:new AbortController().signal}).then(api=>{started=true;return api;});
  await assert.rejects(run(true,200),/HOT_DRAIN_TIMEOUT/);
  assert.equal(started,false);assert.equal((await req('state',again)).fault,false);
  assert.throws(()=>acquireWriter(folder),/WRITER_BUSY/);
  const resume=run(true);
  await delay(100);await api.close();
  const [report,next]=await Promise.all([resume,replacement]);api=next;
  assert.equal(report.phase,'ready');assert.equal(report.sha256,plan.sha256);
  assert.deepEqual(report.backups[0],hold.first);assert.equal(pendingUpdate(folder),null);
  assert.equal((await run(true)).phase,'current');
  const names=readdirSync(join(folder,'universe-backups/backups'));assert.equal(names.length,2);
  for(const name of names){
    const a=verifyUniverse({folder,projectId,name});assert.equal(a.status,'verified');assert.equal(a.members.length,3);
  }
  const currentWorlds=await list();assert.equal(api.healthy(),true);
  assert.deepEqual(currentWorlds.map(w=>[w.worldInstanceId,w.mode,w.runGeneration]),
    worldsBefore.map(w=>[w.worldInstanceId,w.mode,w.runGeneration+1]));
  assert.equal(currentWorlds[2].mode,'paused');
  assert.equal((await api.handle({method:'GET',path:'/town/state',headers:{'x-ema-world':again.worldInstanceId,
    'x-ema-scope':again.scope,'x-ema-generation':String(again.runGeneration)}})).status,409);
  for(const w of currentWorlds) assert.equal((await req('state',w)).fault,false);
  const [,b]=currentWorlds;
  args.version=(await req('state',b)).growthVersion;
  const current=await req('growth',b,args);
  assert.equal(current.groupedCognitions.preferences[0].value,'new0');assert.equal(current.origins.length,1);
  const query={...args,ref:current.origins[0].ref,mode:'archive'};const values=[];
  for(;;){
    const v=await req('world/growth',b,query);values.push(...v.groupedCognitions.preferences.map(i=>i.value));
    if(!v.more)break;
    query.before=v.next;
  }
  assert.equal(values.length,78);assert.equal(new Set(values).size,78);assert.ok(values.every(v=>v.startsWith('old')));
  const sleep=await req('world/growth',b,{...query,before:0,tab:'growth'});assert.equal(sleep.items[0].text,'sample sleep');
  await api.close();assert.equal(calls,0);
  const registry=new DatabaseSync(join(folder,'universe.sqlite'),{readOnly:true});
  try {assert.equal(registry.prepare('SELECT count(*) n FROM universe_attempts').get().n,0);}
  finally {registry.close();}
  console.log('0.6.12 -> 0.6.13',report.sha256,'build and drain timeout resumes, two verified batches, three healthy worlds, pause preserved, stale scope rejected, 78 archived + 1 summary, 1 new, zero attempts');
}
