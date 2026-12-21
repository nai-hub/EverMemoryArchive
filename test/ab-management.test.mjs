import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup} from './ab-fixture.mjs';

const build={kind:'place',name:'Test',placeId:'study'};
function counts(f) {
  return Object.fromEntries(['world_places','world_edges','world_entities','world_actors','mat_lights','entity_consumables','town_builds',
    'facts','outbox','town_commands','experiences','turns','gate_attempt','world_calls','appointments'].map(k=>[k,f.one(`SELECT count(*) n FROM ${k}`).n]));
}
test('G04 management facts, replay after restart, no fabricated persona turn or recipient',async t=>{
  const f=setup(t);await f.add('person');await f.pulse();
  const before=counts(f);
  const cmd={...build,requestId:randomUUID(),version:(await f.state()).version};
  const {receiptId}=await f.send('build',cmd);
  assert.equal(counts(f).facts,before.facts+1);
  const fact=f.one('SELECT f.eventId,f.turnId,o.consumerId,o.purpose FROM facts f JOIN outbox o USING(eventId) WHERE f.receiptId=?',receiptId);
  assert.equal(fact.turnId,'');assert.equal(fact.consumerId,'world-map');assert.equal(fact.purpose,'view');
  assert.equal(f.one('SELECT eventId FROM town_builds WHERE receiptId=?',receiptId).eventId,fact.eventId);
  for(let j=0;j<3;j++){await f.restart();await f.pulse();}
  assert.equal(f.one('SELECT state FROM outbox WHERE eventId=?',fact.eventId).state,'confirmed');
  for(let i=0;i<100;i++) assert.equal((await f.call('build',cmd)).receiptId,receiptId);
  await f.call('build',{...cmd,name:'changed'},409);
  await f.call('build',{...cmd,requestId:randomUUID()},409);
  assert.deepEqual(counts(f),{...before,town_builds:1,world_places:before.world_places+1,world_edges:before.world_edges+2,
    mat_lights:before.mat_lights+1,facts:before.facts+1,outbox:before.outbox+1,town_commands:before.town_commands+1});
});
for(const table of ['world_places','mat_lights','world_entities','entity_consumables','town_builds','facts','outbox','town_commands']) {
  test(`G04 I11 rollback after ${table}`,async t=>{
    const f=setup(t);await f.add('person');
    const cmd={...build,requestId:randomUUID(),version:(await f.state()).version};
    if (table==='entity_consumables' || table==='world_entities') Object.assign(cmd,{kind:'water',portions:1});
    f.db.exec(`CREATE TRIGGER inject_abort AFTER INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'abort'); END`);
    const before=counts(f);
    const reply=await f.handle({method:'POST',path:'/town/build',headers:{'content-type':'application/json'},body:cmd});
    assert.notEqual(reply.status,200);
    assert.deepEqual(counts(f),before);
    f.db.exec('DROP TRIGGER inject_abort');
    await f.call('build',cmd);
  });
}

test('G18 unknown activity index aborts the entire openTown schema transaction',async t=>{
  const {openTown}=await import('../src/town.mjs');
  const f=setup(t);await f.add('reader');
  f.db.exec(`DROP INDEX mat_open; CREATE INDEX mat_open ON mat_activities(action);
    DROP TABLE delivery_claim; DROP TABLE delivery_filter; DROP TABLE schedule_index; DROP TABLE reminder_cursor`);
  const schema=()=>f.db.prepare('SELECT name,sql FROM sqlite_schema ORDER BY name').all();
  const before=schema(),data=counts(f);
  assert.throws(()=>openTown(f.args),/UNKNOWN_ACTIVITY_INDEX/);
  assert.deepEqual(schema(),before);assert.deepEqual(counts(f),data);
  f.db.exec("DROP INDEX mat_open; CREATE UNIQUE INDEX mat_open ON mat_activities(personaId) WHERE status IN ('active','paused')");
  await f.restart();
  const upgraded=schema();assert.equal(upgraded.some(r=>r.name==='schedule_index'),true);
  for (let n=0;n<3;n++) {await f.restart();assert.deepEqual(schema(),upgraded);assert.deepEqual(counts(f),data);}
  assert.equal(f.requests.length,0);
});
