import test from 'node:test';
import {universeFixture} from './r16-universe-fixture.mjs';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openProtection} from '../src/memory-protection.mjs';

function fixture(t) {
  const folder=mkdtempSync('/tmp/ema-protection-'),databaseId=randomUUID();
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const open=(create=false)=>openProtection({folder,databaseId,create});
  return {folder,open,log:join(folder,'memory-protection','events'),witness:join(folder,'memory-witness')};
}
const intent={kind:'forget',key:'a'.repeat(64),changeId:'b'.repeat(64),status:'INTENT'};

test('R16-19 · intent and completion are durable and replay returns the same receipt',t=>{
  const f=fixture(t);
  assert.throws(()=>f.open(),/PROTECTION/);
  const writer=f.open(true),genesis=writer.head();
  assert.equal(genesis.seq,0);
  assert.throws(()=>f.open(true),/PROTECTION/);
  assert.throws(()=>openProtection({folder:f.folder,databaseId:randomUUID()}),/PROTECTION/);
  for (const invalid of [{key:'body'},{changeId:'text'},{kind:'unknown'},{status:'DONE'},{status:'ok'}])
    assert.throws(()=>writer.append({...intent,...invalid}),/PROTECTION/);
  const first=writer.append({...intent,text:'never persisted'});
  assert.equal(first.seq,1);assert.deepEqual(f.open().records(),[first]);
  assert.throws(()=>writer.append({...intent,kind:'replace'}),/PROTECTION/);
  const done={...intent,status:'DONE'},second=f.open().append(done);
  assert.equal(second.seq,2);assert.deepEqual(writer.append(done),second);
  assert.deepEqual(writer.append(intent),first);
  assert.deepEqual(writer.records(),[first,second]);
  assert.equal(f.open().head().digest,second.digest);
  for (const file of [f.log,f.witness]) assert(!readFileSync(file,'utf8').includes('never persisted'));
});

test('R16-19 · lost witness, truncated records, divergent digest or torn writes never self-heal',t=>{
  const f=fixture(t),writer=f.open(true),initial=readFileSync(f.log);
  writer.append(intent);
  const full=readFileSync(f.log);
  for (const changed of [initial,full.subarray(0,-1),full.toString().replace(intent.key,'c'.repeat(64))]) {
    writeFileSync(f.log,changed);
    assert.throws(()=>f.open(),/PROTECTION/);
    assert.throws(()=>writer.head(),/PROTECTION/);
    writeFileSync(f.log,full);
  }
  renameSync(f.witness,f.witness+'.lost');
  assert.throws(()=>writer.append({...intent,status:'DONE'}),/PROTECTION/);
  assert.throws(()=>f.open(true),/PROTECTION/);
  assert.deepEqual(readFileSync(f.log),full);
});


for (const [boundary,trigger] of [
  ['intent','BEFORE INSERT ON memory_changes'],
  ['barrier','BEFORE INSERT ON memory_receipts'],
  ['endpoint',"BEFORE UPDATE OF state ON memory_commands WHEN NEW.state='committed'"],
  ['completion',"BEFORE UPDATE OF status ON memory_changes WHEN NEW.status='APPLIED'"],
]) test(`R16-19 · second world's restriction resumes once at ${boundary}`,async t=>{
  const f=await universeFixture(t);
  for (let i=0;i<2;i++) await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [,b]=await f.list();await f.add(b,'alice');
  const endpoint=boundary==='endpoint'?b:null;
  await f.edit(endpoint,`CREATE TRIGGER interrupt ${trigger} BEGIN SELECT RAISE(ABORT,'simulated stop'); END;`);
  const count=()=>f.read(null,'SELECT count(*) n FROM memory_receipts')[0].n;
  const before=count();
  await assert.rejects(f.edit(b,"UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='alice'"),/PROTECTION/);
  assert.equal(count()-before,['endpoint','completion'].includes(boundary)?1:0);
  await f.edit(endpoint,'DROP TRIGGER interrupt');
  for (let n=0;n<2;n++) {
    const worlds=await f.list();assert.equal(worlds.length,2);
    for (const w of worlds) {assert.equal(w.issue,undefined);assert.equal((await f.state(w)).fault,false);}
    assert.equal(count()-before,1);
    assert.deepEqual(f.read(null,'SELECT status FROM memory_changes').map(r=>r.status),['APPLIED']);
    assert.equal(f.read(null,"SELECT count(*) n FROM memory_entries WHERE status='active' AND category='identity'")[0].n,0);
    assert.equal(f.read(b,"SELECT count(*) n FROM memory_commands WHERE state!='committed'")[0].n,0);
    assert.equal(f.read(null,'SELECT protectionSeq FROM memory_install')[0].protectionSeq,2);
    await f.close();await f.boot();
  }
  assert.equal(f.calls(),0);
});
