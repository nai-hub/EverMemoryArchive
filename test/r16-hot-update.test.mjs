import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempDisposableSync,writeFileSync,statSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {pendingUpdate,saveUpdate,waitForUpdate,confirmUpdate,finishUpdate,readyUpdate,checkHandover,topology,persistentHealth} from '../src/hot-update.mjs';
import {withMaintenance,acquireRelease,acquireWriter} from '../src/town-maintenance.mjs';
import {openUniverse} from '../src/universe.mjs';
import {openTown} from '../src/town.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';

const batch=()=>({name:randomUUID()+'.universe.ema',status:'verified',sha256:'1'.repeat(64),worlds:2});
const hold=()=>({id:randomUUID(),from:'0.6.12',to:'0.6.13',prior:'aaaaaaaaaaaa',phase:'hold',sha256:'2'.repeat(64),first:batch()});
const start=record=>({...record,phase:'start',revision:'bbbbbbbbbbbb',second:batch(),expected:'3'.repeat(64),baseline:{attention:0,unknown:0,review:0}});
function temporary(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-hot-update-'));t.after(()=>tmp.remove());return tmp.path;
}

test('hot: hold blocks ordinary maintenance and late modules, abort never grants startup',async t=>{
  const folder=temporary(t),record=hold();
  assert.equal(await waitForUpdate(folder,record.to),null);
  const unlock=acquireRelease(folder);
  try {assert.throws(()=>acquireRelease(folder),/RELEASE_BUSY/);} finally {unlock();}
  saveUpdate(folder,record);
  assert.equal(statSync(join(folder,'hot-update.json')).mode&0o777,0o600);
  await assert.rejects(withMaintenance(folder,()=>assert.fail()),/HANDOVER_PENDING/);
  await assert.rejects(waitForUpdate(folder,record.from),/INVALID_HANDOVER/);
  assert.throws(()=>checkHandover(folder,null),/INVALID_HANDOVER/);
  const control=new AbortController();
  const stopped=waitForUpdate(folder,record.to,control.signal);control.abort();
  await assert.rejects(stopped,{name:'AbortError'});
  assert.deepEqual(pendingUpdate(folder),record);
  const next=start(record),waiting=waitForUpdate(folder,record.to);
  saveUpdate(folder,next);
  const timeout=new AbortController();
  try {
    assert.deepEqual(await Promise.race([waiting,delay(2000,null,{signal:timeout.signal})]),next);
  } finally {timeout.abort();}
});

test('hot: malformed or incomplete checkpoints never count as permission',async t=>{
  const folder=temporary(t),next=start(hold());
  for (const invalid of [null,{...next,expected:''},{...next,second:undefined},{...next,first:next.second},
    {...next,revision:next.prior},{...next,baseline:{}},{...next,second:{...batch(),name:'../other.universe.ema'}}]) {
    writeFileSync(join(folder,'hot-update.json'),JSON.stringify(invalid),{mode:0o600});
    await assert.rejects(waitForUpdate(folder,next.to),/INVALID_HANDOVER/);
  }
});

test('hot: failed second open advances no generations, restart after commit preserves one advance and changes scope',async t=>{
  const {config,req,list,close,calls}=await universeFixture(t);
  for(let i=0;i<2;i++) await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const before=await list();await close();
  const {folder}=config,prior=topology(folder);
  const record={...start(hold()),expected:topology(folder,true),baseline:persistentHealth(folder)};
  saveUpdate(folder,record);
  let count=0;
  await assert.rejects(openUniverse({...config,handover:'advance',createTown:options=>{
    if (++count===2) throw Error('injected');return openTown(options);
  }}),/HANDOVER_UNHEALTHY/);
  assert.equal(count,2);assert.equal(topology(folder),prior);
  async function boot(phase) {
    const unlock=acquireWriter(folder);
    try {
      const handover=checkHandover(folder,record);assert.equal(handover,phase);
      assert.equal(readyUpdate(folder,record.id),null);
      const api=await openUniverse({...config,handover,rootLocked:true});
      try {
        assert.equal(topology(folder),record.expected);assert.equal(api.healthy(),true);
        const response=await api.handle({path:'/town/worlds',method:'GET'});
        assert.deepEqual(response.body.worlds.map(w=>w.runGeneration),before.map(w=>w.runGeneration+1));
        const retire=confirmUpdate(folder,record,api.healthy());
        const ready=readyUpdate(folder,record.id);
        assert.equal(ready.pid,process.pid);
        return {scope:response.body.worlds[0].scope,ready,retire};
      } finally {await api.close();}
    } finally {unlock();}
  }
  const first=await boot('advance');
  const second=await boot('resume');assert.notEqual(second.scope,first.scope);
  first.retire();
  assert.throws(()=>finishUpdate(folder,record,first.ready,()=>process.pid),/INVALID_HANDOVER/);
  assert.throws(()=>finishUpdate(folder,record,second.ready,()=>-1),/INVALID_HANDOVER/);
  assert.deepEqual(pendingUpdate(folder),record);
  second.retire();
  assert.throws(()=>finishUpdate(folder,record,second.ready,()=>process.pid),/INVALID_HANDOVER/);
  saveUpdate(folder,null);assert.throws(()=>checkHandover(folder,record),/INVALID_HANDOVER/);
  assert.equal(calls(),0);
});
