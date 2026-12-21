import test from 'node:test';
import assert from 'node:assert/strict';
import {statSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {protectTown,recoverTown} from '../src/town-archive.mjs';
import {openTown} from '../src/town.mjs';
import {setup,tool,result,data,sdk} from './ab-fixture.mjs';

test('G18 · live WAL with actual C receipts restores the same claims, water and locked identity in isolation',async t=>{
  const f=setup(t),p=(await f.add('reader')).people[0];
  f.wait(10);await f.say(p.session,'test');
  f.reply.push(i=>tool('move',{destinationRef:data(i).scene.destinations.find(v=>v.name==='小厨房').destinationRef}),
    i=>{assert.equal(result(i).status,'committed');return tool('observe');},
    i=>{assert.equal(result(i).status,'observed');return sdk.assistantText('OK');});
  assert.equal(await f.pulse(),'completed');
  await f.say(p.session,'test');
  f.reply.push(i=>{
    const items=data(i).scene.items,cup=items.find(v=>v.name==='白杯');
    return tool('use',{targetRef:cup.itemRef,affordanceRef:cup.affordanceRef,inputRefs:[items.find(v=>v.name==='玻璃水壶').itemRef]});
  },i=>{assert.equal(result(i).portions,1);return sdk.assistantText('OK');});
  assert.equal(await f.pulse(),'completed');
  const scope={folder:f.dir,worldInstanceId:'seaside-town-1',projectId:'demo'};
  const target=join(f.dir,'restored'),file=join(target,'town.sqlite'),attempts=f.requests.length;
  assert.ok(statSync(f.args.file+'-wal').size>32);
  const {name}=await protectTown(scope),spec={...scope,name,target};
  assert.equal(recoverTown(spec).status,'ready');
  for(const status of ['restored-isolated','already-restored','already-restored'])
    assert.equal(recoverTown({...spec,apply:true}).status,status);
  const copy=new DatabaseSync(file,{readOnly:true});
  try {
    for(const table of ['people','town_baselines','turn_tool_sets','world_observations','cognition_history','world_calls',
      'world_effects','world_entities','entity_origins','entity_portions','mat_body_dimensions','mat_place_temperatures',
      'mat_body_dimension_registry','mat_body_place_history','experiences','facts','outbox','inbox']) {
      const query=`SELECT * FROM ${table} ORDER BY rowid`,rows=f.db.prepare(query).all();
      assert.ok(rows.length>0,table);assert.deepEqual(copy.prepare(query).all(),rows,table);
    }
    assert.equal(copy.prepare("SELECT count(*) n FROM entity_portions WHERE vesselId='cup-white'").get().n,1);
    assert.equal(copy.prepare('SELECT count(*) n FROM entity_transient_occupancy').get().n,0);
  } finally {copy.close();}
  assert.throws(()=>openTown({...f.args,file}),/identity/);
  assert.equal(f.requests.length,attempts);assert.equal(f.one('SELECT count(*) n FROM town_channel_outbox').n,0);
});
