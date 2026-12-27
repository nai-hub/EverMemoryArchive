// R17-17: exercise an actual I11 correction of an I05 assertion, not a
// synthesized journal. Only the generator and the crash cuts are doubles.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openProtection} from '../src/memory-protection.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';
import {sdk,tool} from './ab-fixture.mjs';

for (const [cut,trigger,seq,applied] of [
  ['intent','BEFORE INSERT ON memory_changes',1,0],
  ['registry',"BEFORE INSERT ON memory_receipts WHEN EXISTS(SELECT 1 FROM memory_changes WHERE status='BLOCKED')",1,0],
  ['endpoint',"BEFORE UPDATE OF state ON memory_commands WHEN NEW.state='committed'",1,1],
  ['completion',"BEFORE UPDATE OF status ON memory_changes WHEN NEW.status='APPLIED'",2,1],
]) test(`R17-17 · ${cut}: original assertion, one correction, no repeated effects or bill`,async t=>{
  let calls=0;
  const f=await universeFixture(t,{idleRhythm:'legacy30m',generate:async({wire,permit})=>{
    assert.ok(permit(Buffer.byteLength(wire)));
    const value=++calls===1?tool('remember',{operation:'store',kind:'preference',subject:'茶点',value:'豆糕'}):sdk.assistantText('');
    return {value:[value],inputUnits:100,outputUnits:30};
  }});
  const {read,req}=f;
  for (let i=0;i<2;i++) await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  let [a,b]=await f.list();await f.add(a,'alice');await f.pulse(1801);await f.add(b,'other');
  assert.equal(calls,2);
  const [{database_id:databaseId}]=read(null,'SELECT database_id FROM ema_store');
  const log=openProtection({folder:f.config.folder,databaseId});
  const side=()=>[read(b,'SELECT * FROM town_commands'),read(b,'SELECT * FROM facts'),
    read(null,`SELECT e.* FROM memory_entries e JOIN soul_world_bindings b USING(soulId) WHERE b.personaId='other'`),
    read(null,'SELECT * FROM universe_attempts ORDER BY attemptId'),read(a,'SELECT * FROM gate_attempt'),
    read(a,'SELECT * FROM world_calls'),read(a,'SELECT * FROM town_messages'),read(a,'SELECT * FROM facts')];
  const endpoint=cut==='endpoint'?a:null;
  await f.edit(endpoint,`CREATE TRIGGER interrupt ${trigger} BEGIN SELECT RAISE(ABORT,'simulated stop'); END`);
  [a,b]=await f.list();
  const version=(await f.state(a)).version;
  const unlock=async()=>req('growth-unlock',a,{version:(await f.state(a)).version});
  const all=()=>req('growth',a,{id:'alice',schemaVersion:2,tab:'all',cursor:null});
  await unlock();const initial=await all();
  const entry=initial.items.find(r=>r.editTarget?.kind==='cognition');
  assert.equal(entry.editTarget.value,'豆糕');
  const command={requestId:randomUUID(),version,personaId:'alice',targetKind:'cognition',editRef:entry.editTarget.editRef,value:'桂花糕'};
  const commits=()=>read(null,'SELECT count(*) n FROM memory_receipts')[0].n;
  const before=commits(),unchanged=side();
  assert.equal((await req('growth-edit',a,command,503)).error,'NEEDS_ATTENTION');
  const [ack]=read(a,'SELECT receipt FROM town_commands WHERE requestId=?',command.requestId);
  assert.ok(ack.receipt);assert.equal(commits()-before,applied);assert.equal(log.head().seq,seq);
  // A failed cross-store projection must not serve the old value, or let
  // a second mutation race the still-unresolved receipt.
  assert.equal((await req('growth',a,{id:'alice',schemaVersion:2,tab:'all',cursor:null},403)).error,'FORBIDDEN');
  const pending=()=>[read(a,'SELECT * FROM town_commands ORDER BY rowid'),read(a,'SELECT * FROM memory_commands ORDER BY rowid'),
    read(a,'SELECT version FROM town_revision'),commits(),log.head()];
  const snapshot=pending();
  assert.equal((await req('growth-edit',a,{...command,requestId:randomUUID(),value:'另一项'},403)).error,'FORBIDDEN');
  assert.deepEqual(pending(),snapshot);
  const [local]=read(a,'SELECT * FROM memory_commands ORDER BY rowid DESC LIMIT 1');
  assert.equal(local.state,cut==='completion'?'committed':'pending');
  await f.edit(endpoint,'DROP TRIGGER interrupt');
  for (let i=0;i<3;i++) {
    [a,b]=await f.list();assert.ok(!a.issue && !b.issue);
    const receipt=read(null,'SELECT * FROM memory_receipts WHERE commandId=?',local.commandId);
    assert.equal(receipt.length,1);assert.equal(receipt[0].fingerprint,local.fingerprint);
    const [journal]=read(a,'SELECT * FROM memory_commands WHERE commandId=?',local.commandId);
    assert.equal(journal.attempts,local.attempts);
    assert.equal(journal.state,'committed');assert.equal(journal.commitRef,receipt[0].commitRef);assert.equal(journal.payload,null);
    assert.equal(commits(),before+1);
    const [{protectionSeq,protectionDigest}]=read(null,'SELECT * FROM memory_install');
    assert.deepEqual(log.head(),{seq:protectionSeq,digest:protectionDigest});
    assert.deepEqual(log.records().map(x=>x.status),['INTENT','DONE']);
    assert.equal(new Set(log.records().map(x=>x.changeId)).size,1);
    const changes=read(null,'SELECT changeId,status FROM memory_changes');
    assert.equal(changes.length,1);assert.equal(changes[0].status,'APPLIED');
    assert.equal(changes[0].changeId,log.records()[0].changeId);
    await unlock();
    assert.equal((await req('growth-edit',a,command)).receiptId,ack.receipt);
    assert.equal((await req('growth-edit',a,{...command,value:'另一项'},409)).error,'CONFLICT');
    const page=await all();assert.equal(page.total,initial.total);
    assert.deepEqual(page.items.filter(r=>r.editTarget?.kind==='cognition').map(r=>r.editTarget.value),['桂花糕']);
    assert.deepEqual(side(),unchanged);assert.equal(calls,2);
    for (const w of [null,a,b]) assert.deepEqual(read(w,'PRAGMA foreign_key_check'),[]);
    if (i<2) {await f.close();await f.boot();}
  }
});
