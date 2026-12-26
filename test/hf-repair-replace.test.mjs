import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {universeFixture} from './r16-universe-fixture.mjs';
import {digest} from '../src/runtime.mjs';
import {openStore} from '../src/store.mjs';
import {personalMemory} from '../src/soul-memory.mjs';
import {openProtection} from '../src/memory-protection.mjs';
import {acquireWriter} from '../src/town-maintenance.mjs';
import {protectUniverse,previewUniverseBackup,verifyUniverse,inspectInstallation} from '../src/town-archive.mjs';
import {repairReplace} from '../scripts/repair-replace.mjs';

test('R16-19 rejected replace: scoped archive, two crash edges, no unrelated edits and no replay',async t=>{
  const f=await universeFixture(t),{folder,projectId}=f.config;
  await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [w]=await f.list(),world=w.worldInstanceId;
  await f.add(w,'alice');await f.add(w,'bob');await f.close();
  const dir=join(folder,'worlds',world),file=join(dir,'town.sqlite'),registry=join(folder,'universe.sqlite');
  const root=acquireWriter(folder),unlock=acquireWriter(dir);
  const store=openStore({file:registry,projectId,worldInstanceId:'ema-universe-v1'}),db=store.db,local=new DatabaseSync(file);
  const log=openProtection({folder,databaseId:store.databaseId});
  let commandId,changeId;
  try {
    const mem=personalMemory({store,folder});
    const person=id=>local.prepare('SELECT * FROM town_presence JOIN people USING(personaId) WHERE personaId=?').get(id);
    const {soulId,generation,permissionVersion,runtimeGeneration}=person('alice');
    const base={soulId,generation,permissionVersion,origin:world,category:'cognition',self:true,owner:true};
    const {memoryId}=store.tx(()=>{
      mem.commit({...base,sourceId:'forgot',status:'forgotten'},'old');
      return mem.commit({...base,sourceId:'target',body:{kind:'preference',value:'unchanged'}},'original');
    });
    const epoch=db.prepare('SELECT epoch FROM memory_heads WHERE soulId=?').get(soulId).epoch;
    const x={...base,type:'write',status:'active',sourceId:'target',memoryId,world,personaId:'alice',epoch,runtimeGeneration,
      turnId:'turn',callId:'call',leaseId:'lease',expectedRevision:1,sources:[{origin:world,category:'cognition',sourceId:'forgot'}]};
    commandId=digest([world,soulId,x.turnId,x.callId,x.category,memoryId,1]);changeId=digest(['barrier',commandId]);
    const intent=log.append({kind:'replace',status:'INTENT',key:memoryId,changeId});
    store.tx(()=>{
      db.prepare("INSERT INTO memory_changes VALUES(?,?,?,'replace',?,'BLOCKED',?)").run(changeId,soulId,memoryId,epoch,world);
      db.prepare('UPDATE memory_heads SET epoch=epoch+1 WHERE soulId=?').run(soulId);
      db.prepare('UPDATE memory_install SET protectionSeq=?,protectionDigest=?').run(intent.seq,intent.digest);
    });
    local.exec(`INSERT INTO stimuli VALUES('key','payload','wake','alice',1,1,NULL,2,'initiative',1);
      INSERT INTO turns VALUES('turn','wake','root',NULL,0,2,'trace','running','alice',1,'lease',1);
      INSERT INTO native_calls VALUES('turn','call','hash','a','pending',NULL)`);
    local.prepare("INSERT INTO world_calls VALUES('k','scope','hash','rid',?,'{}')").run(JSON.stringify({name:'remember',turnId:'turn',callId:'call',worldInstanceId:world,attemptId:'a',personaId:'alice'}));
    const put=(key,batch,y,attempts)=>local.prepare('INSERT INTO memory_commands(commandId,batch,personaId,fingerprint,payload,attempts) VALUES(?,?,?,?,?,?)')
      .run(key,batch,y.personaId,digest(y),JSON.stringify(y),attempts);
    put(commandId,'batch',x,2);
    const bob=person('bob');
    for (const sourceId of ['one','two']) put(sourceId,'other',{type:'write',category:'cognition',sourceId,origin:world,self:true,
      soulId:bob.soulId,generation:bob.generation,permissionVersion:bob.permissionVersion,runtimeGeneration:bob.runtimeGeneration,
      memoryId:digest([bob.soulId,world,'cognition',sourceId]),world,personaId:'bob',body:{kind:'preference',value:sourceId},
      epoch:db.prepare('SELECT epoch FROM memory_heads WHERE soulId=?').get(bob.soulId).epoch},0);
  } finally {store.close();local.close();unlock();root();}
  const scope={folder,projectId,repairChange:changeId};
  const others=()=>digest([f.read(w,"SELECT * FROM memory_commands WHERE personaId='bob'"),...['memory_entries','memory_heads','memory_revisions','memory_sources','memory_grants','universe_attempts'].map(k=>f.read(null,`SELECT * FROM ${k}`))]);
  const prior=others(),events=()=>readFileSync(join(folder,'memory-protection/events'),'utf8'),original=events();
  const plan=repairReplace(scope);assert.equal(plan.status,'preview');assert.equal(plan.preserved,2);
  assert.equal(events(),original);assert.equal(others(),prior);
  assert.throws(()=>repairReplace(scope,{apply:true,expected:plan.approval}),/REPAIR/);
  assert.throws(()=>inspectInstallation({folder,projectId}),/PENDING/);
  assert.throws(()=>inspectInstallation({...scope,repairChange:'f'.repeat(64)}),/PENDING/);
  const first=await previewUniverseBackup(scope);
  assert.equal(verifyUniverse({...scope,name:first.name}).status,'verified');
  const apply=batch=>repairReplace(scope,{apply:true,batch,expected:plan.approval});
  for (const [path,trigger] of [[file,'BEFORE UPDATE ON memory_commands'],[registry,'BEFORE UPDATE ON memory_changes']]) {
    await protectUniverse(scope,batch=>{
      const d=new DatabaseSync(path);
      try {
        d.exec(`CREATE TRIGGER inject ${trigger} BEGIN SELECT RAISE(ABORT,'crash'); END`);
        assert.throws(()=>apply(batch),/crash/);
        d.exec('DROP TRIGGER inject');
      } finally {d.close();}
    });
    assert.equal(repairReplace(scope).approval,plan.approval);assert.equal(others(),prior);
  }
  await protectUniverse(scope,batch=>{
    assert.equal(apply(batch).status,'rejected');assert.equal(apply(batch).status,'current');
  });
  assert.equal(others(),prior);assert.ok(events().startsWith(original));assert.equal(log.head().seq,plan.seq+1);
  assert.equal(f.read(null,'SELECT revision FROM memory_receipts WHERE commandId=?',commandId)[0].revision,-1);
  assert.equal(f.read(w,"SELECT state FROM native_calls WHERE callId='call'")[0].state,'FORBIDDEN');
  inspectInstallation({folder,projectId});
  for (let i=0;i<2;i++) {
    await f.boot();const [next]=await f.list();assert.equal((await f.state(next)).fault,false);await f.close();
    assert.equal(f.read(w,"SELECT count(*) n FROM memory_commands WHERE state='pending'")[0].n,0);
    assert.equal(f.read(null,"SELECT count(*) n FROM memory_receipts WHERE commandId IN ('one','two')")[0].n,2);
    assert.equal(log.head().seq,plan.seq+1);
  }
  assert.equal(f.calls(),0);
});
