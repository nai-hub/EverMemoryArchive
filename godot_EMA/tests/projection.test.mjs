import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createProjection,example,sampleBinding} from '../projection.mjs';
const bind=()=>createProjection(sampleBinding);
test('read only a minimal subset, mapped to real Godot room keys',()=>{
 const mapping=JSON.parse(readFileSync(new URL('../game/rooms.json',import.meta.url)));
 const accept=bind();
 for (const i of [0,1,2,3]){
  const x=example(i,i);x.snapshot.episodes=['fixture-only'];x.snapshot.presence.factToken='fixture-only';
  const r=accept(x);assert.equal(mapping[r.room].place,x.snapshot.presence.currentLocationId);
  assert.deepEqual(Object.keys(r),['revision','room','posture']);
 }
});
test('reject mismatched identity, epoch, generation, repeat or late data',()=>{
 const accept=bind();assert(accept(example(1,12)));
 for(const k of ['personaId','authorityEpoch','runtimeGeneration','enabled']){
  const x=example(2,14);x.snapshot.presence[k]='different';assert.equal(accept(x),null);
 }
 assert.equal(accept({...example(2,14),personaId:'other'}),null);
 for(const revision of [1,12,NaN,13.1,'13'])assert.equal(accept(example(0,revision)),null);
 assert.equal(accept(example(2,13)).room,'kitchen');
});
test('no stale resident on exit, disable, or invalid posture',()=>{
 const accept=bind();assert.equal(accept(example(4,4)).unavailable,'outside');
 assert.equal(accept(example(1,3)),null);
 const x=example(0,5);x.snapshot.presence.enabled=false;assert.equal(accept(x).unavailable,'disabled');
 const y=example(0,6);y.snapshot.presence.posture='invented';assert.equal(accept(y).unavailable,'unknown');
 assert.equal(accept(example(5,7)).posture,'sleeping');
});
