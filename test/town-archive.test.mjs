import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs';
import {openCore} from '../src/core.mjs';
import {openTown} from '../src/town.mjs';
import {protectTown,recoverTown} from '../src/town-archive.mjs';
import {acquireWriter,withMaintenance} from '../src/town-maintenance.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with {type:'json'};
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
const sdk=await import(join(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'),'node_modules/@prismshadow/penguin-core/dist/index.js'));
function fixture(t) {
  const folder=mkdtempSync(join(tmpdir(),'ema-d08-')),scope={folder,projectId:'default_project',worldInstanceId:'seaside-town-1'};
  const file=join(folder,'town.sqlite'),requests=[],actions=[];
  const args={...scope,file,sdk,authorized:()=>true,world,card,automatic:false,clock:()=>1720000000000,
    async generate({wire,permit}) {
      assert.ok(permit(Buffer.byteLength(wire)));requests.push(wire);
      return {inputUnits:800,outputUnits:30,value:[actions.length?actions.shift()(JSON.parse(wire)):sdk.assistantText('回信')]};
    }};
  const api=openTown(args),db=new DatabaseSync(file);
  t.after(async()=>{await api.close();db.close();rmSync(folder,{recursive:true,force:true});});
  const call=async(op,body,status=200,host=api)=>{
    const result=await host.handle({method:body?'POST':'GET',path:'/town/'+op,body,headers:{'content-type':'application/json'}});
    assert.equal(result.status,status,op+': '+result.body.error);return result.body;
  };
  const send=async(op,body)=>call(op,{requestId:randomUUID(),version:(await call('state')).version,...body});
  const add=async(id,training='')=>send('create',{name:id,id,address:'朋友',profile:'私人初始人格',training,avatar:''});
  const say=(room,text)=>send('message',{room,text,mention:null});
  const target=join(folder,'restored');
  return {folder,scope,api,db,requests,actions,args,call,send,add,say,target};
}
test('D01 owner export projects authorized current and archived sessions only, no effect or secret',async t=>{
  const {api,args,call,send,add,say,db,requests}=fixture(t);
  const first=(await add('lin')).people[0];await say(first.session,'可导出的私信');await api.pulse();
  await send('session',{id:'lin'});
  const other=(await add('mei')).people[1];await say(other.session,'撤权内容');await say('public','公开内容');
  db.exec("UPDATE people SET enabled=0 WHERE personaId='mei'");
  const {version}=await call('state');
  await call('export',{version:version-1},409);await call('export',{version,viewer:'owner'},400);
  for (const viewer of ['member','guest','ops']) {
    const restricted=openTown({...args,viewer});
    try {await call('export',{version},403,restricted);} finally {await restricted.close();}
  }
  const out=await call('export',{version});
  assert.equal(out.sessions.length,2);
  assert.deepEqual(out.messages.map(m=>m.text),['可导出的私信','回信','公开内容']);
  assert.doesNotMatch(JSON.stringify(out),/撤权内容|私人初始人格|receipt|profile|lease|accessToken|training|experiences/);
  assert.ok(!JSON.stringify(out).includes(args.file));
  assert.equal((await call('state')).version,version);assert.equal(requests.length,1);
});

test('D01/D02 live WAL, verified protected copy, replay and isolated restore of identity, world, history and cost',async t=>{
  const {scope,api,db,args,actions,folder,call,send,say,add,requests,target}=fixture(t);
  const {training}=await send('train',{id:'lin',corpus:'小镇好美。\n今天去书店吧！'});
  const {session}=(await add('lin',training)).people[0];
  actions.push(input=>{
    const {scene,plan}=JSON.parse(input.systemPrompt.split('\n').at(-1));
    return sdk.toolCall({name:'changePlan',toolCallId:randomUUID(),arguments:JSON.stringify({operation:'add',planRef:plan.planRef,
      goalRef:scene.destinations[0].destinationRef,timeWindow:{startAt:scene.observedAt+120,endAt:scene.observedAt+300,timeZone:'UTC'}})});
  });
  await say(session,'私信');await api.pulse();
  assert.equal(db.prepare('SELECT count(*) n FROM appointments').get().n,1);
  const attempts=requests.length;
  await say('public','上午好');await add('mei');
  const built=await send('build',{kind:'facility',name:'图书馆',placeId:'square',texture:true});
  await send('build',{kind:'book',name:'潮水',pages:['今日满月'],placeId:built.world.places.find(p=>p.name==='图书馆').id});
  db.exec("CREATE TABLE unrelated(n INTEGER); INSERT INTO unrelated VALUES(7)");
  assert.ok(statSync(args.file+'-wal').size>32);
  const secret='NOT-AN-ARCHIVE-SECRET';writeFileSync(join(folder,'owner.pair'),secret,{mode:0o600});
  const protectedCopy=await protectTown(scope);
  const path=join(folder,'backups',protectedCopy.name);
  for (const term of [secret,'私人初始人格','私信','SQLite format 3']) assert.ok(!readFileSync(path).includes(term));
  assert.equal(statSync(path).mode&0o777,0o600);assert.equal(statSync(join(folder,'recovery.key')).mode&0o777,0o600);
  const spec={...scope,name:protectedCopy.name};
  assert.equal(recoverTown(spec).status,'verified');assert.equal(recoverTown({...spec,target}).status,'ready');
  assert.ok(!existsSync(target));
  assert.equal(recoverTown({...spec,target,apply:true}).status,'restored-isolated');
  const file=join(target,'town.sqlite');
  for(let i=0;i<2;i++) assert.equal(recoverTown({...spec,target,apply:true}).status,'already-restored');
  const copy=new DatabaseSync(file,{readOnly:true});
  try {
    for(const table of ['town_people','people','town_messages','town_sessions','world_places','world_entities','appointments',
      'experiences','gate_attempt','town_spending','unrelated']) {
      const sql=`SELECT * FROM ${table} ORDER BY rowid`;
      assert.deepEqual(copy.prepare(sql).all(),db.prepare(sql).all(),table);
    }
    assert.equal(copy.prepare('SELECT recovery_generation FROM ema_store').get().recovery_generation,2);
    assert.deepEqual(copy.prepare("SELECT text FROM town_messages WHERE room='public'").all().map(m=>m.text),['上午好']);
    assert.ok(copy.prepare('SELECT trainingSource FROM town_people WHERE id=?').get('lin').trainingSource);
    assert.ok(copy.prepare('SELECT count(*) n FROM experiences').get().n>0);
    assert.equal(copy.prepare("SELECT count(*) n FROM town_inputs WHERE persona='mei'").get().n,0);
  } finally {copy.close();}
  await say('public','备份之后');
  assert.throws(()=>openTown({...args,file,automatic:true}),/identity/);
  assert.throws(()=>openCore({...args,file}),/identity/);
  assert.equal(requests.length,attempts);
  assert.equal(recoverTown({...spec,target,apply:true}).status,'already-restored');
  assert.equal((await call('state')).messages.at(-1).text,'备份之后');
});

test('D02 tamper, foreign scope, symlink, nonempty target and insecure key are rejected',async t=>{
  const {scope,folder,target}=fixture(t);
  const {name}=await protectTown(scope),path=join(folder,'backups',name),spec={...scope,name,target,apply:true};
  const bytes=readFileSync(path);bytes[bytes.length-1]^=1;writeFileSync(path,bytes);
  assert.throws(()=>recoverTown(spec),/AUTHENTICATION/);assert.ok(!existsSync(target));
  bytes[bytes.length-1]^=1;writeFileSync(path,bytes);
  assert.throws(()=>recoverTown({...spec,projectId:'else'}),/SCOPE_MISMATCH/);
  assert.throws(()=>recoverTown({...spec,name:'../town.sqlite'}),/INVALID_ARCHIVE/);
  symlinkSync(folder,target);assert.throws(()=>recoverTown(spec),/UNSAFE/);rmSync(target);
  mkdirSync(target,{mode:0o700});writeFileSync(join(target,'keep'),'unchanged');
  assert.throws(()=>recoverTown(spec),/TARGET_NOT_EMPTY/);assert.equal(readFileSync(join(target,'keep'),'utf8'),'unchanged');
  chmodSync(join(folder,'recovery.key'),0o644);assert.throws(()=>recoverTown(spec),/UNSAFE/);
});

test('D03 cross-process maintenance lock, automatic verified snapshot and failure cleanup',async t=>{
  const {folder,scope,api}=fixture(t);await api.close();
  const release=acquireWriter(folder);
  try {
    const script=`import {acquireWriter} from './src/town-maintenance.mjs';import assert from 'node:assert/strict';
      assert.throws(()=>acquireWriter(process.argv[1]),/WRITER_BUSY/);`;
    execFileSync(process.execPath,['--input-type=module','-e',script,folder]);
    await assert.rejects(withMaintenance(folder,()=>assert.fail()),/WRITER_BUSY/);
  } finally {release();}
  await assert.rejects(withMaintenance(folder,()=>{throw Error('cutover failure');}),/cutover failure/);
  const files=readdirSync(join(folder,'backups'));assert.equal(files.length,1);
  assert.equal(recoverTown({...scope,name:files[0]}).status,'verified');
  acquireWriter(folder)();
});

for (const fault of ['seed','schema','key','rotated']) test(`D03 incomplete recovery blocks cutover (${fault})`,async t=>{
  const {folder,scope,db,api,add}=fixture(t);await add('lin');await api.close();
  await protectTown(scope);
  if (fault==='seed') db.exec('DELETE FROM world_seed');
  if (fault==='schema') db.exec('ALTER TABLE town_training RENAME TO missing_training');
  if (fault==='key') rmSync(join(folder,'recovery.key'));
  if (fault==='rotated') writeFileSync(join(folder,'recovery.key'),Buffer.alloc(32));
  let switched=false;
  await assert.rejects(withMaintenance(folder,()=>{switched=true;}));
  assert.equal(switched,false);
  assert.equal(readdirSync(join(folder,'backups')).length,1);
  assert.equal(db.prepare('SELECT count(*) n FROM people').get().n,1);
  if(fault==='key') assert.equal(existsSync(join(folder,'recovery.key')),false);
});

test('D02 old tasks, unknown platform handoff and pending provider attempts stay quarantined',async t=>{
  const {scope,target,add,db,api,say}=fixture(t);
  const {session}=(await add('lin')).people[0];await say(session,'hello');await api.pulse();
  await say('public','queued');
  db.exec(`UPDATE gate_attempt SET state='possible';
    INSERT INTO town_channel_outbox VALUES('d1','seaside-town-1','lin','qq',1,'share',NULL,'{}',NULL,'SENDING',1,1,1,0,2,NULL);
    INSERT INTO town_channel_outbox VALUES('d2','seaside-town-1','lin','qq',1,'reply',NULL,'{}',NULL,'ACCEPTED',1,1,0,0,2,NULL)`);
  const {name}=await protectTown(scope);
  recoverTown({...scope,target,name,apply:true});
  const copy=new DatabaseSync(join(target,'town.sqlite'),{readOnly:true});
  try {
    assert.deepEqual(copy.prepare('SELECT status FROM town_channel_outbox ORDER BY deliveryKey').all().map(x=>x.status),['DELIVERY_UNKNOWN','REJECTED']);
    assert.equal(copy.prepare('SELECT count(*) n FROM town_channel_outbox WHERE due IS NOT NULL').get().n,0);
    assert.equal(copy.prepare("SELECT count(*) n FROM town_inputs WHERE status='pending'").get().n,0);
    assert.equal(copy.prepare('SELECT state FROM gate_attempt').get().state,'unknown');
    assert.equal(db.prepare('SELECT state FROM gate_attempt').get().state,'possible');
  } finally {copy.close();}
});

test('D03 online code exchange holds a separate lock, verified snapshot and a single runtime writer',async t=>{
  const {folder,scope,add}=fixture(t);await add('lin');
  const release=acquireWriter(folder);
  try {
    await withMaintenance(folder,async()=>{
      assert.throws(()=>acquireWriter(folder),/WRITER_BUSY/);
      for (const online of [false,true]) await assert.rejects(withMaintenance(folder,()=>assert.fail(),{online}),/RELEASE_BUSY/);
      const files=readdirSync(join(folder,'backups'));assert.equal(files.length,1);
      assert.equal(recoverTown({...scope,name:files[0]}).counts.town_people,1);
    },{online:true});
    assert.throws(()=>acquireWriter(folder),/WRITER_BUSY/);
    chmodSync(join(folder,'recovery.key'),0o644);
    await assert.rejects(withMaintenance(folder,()=>assert.fail(),{online:true}),/UNSAFE/);
  } finally {release();}
  const empty=join(folder,'empty');
  await assert.rejects(withMaintenance(empty,()=>assert.fail(),{online:true}),/MISSING_DATABASE/);
});
