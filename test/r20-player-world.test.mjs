import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.mjs';
import { openCore } from '../src/core.mjs';
import { fixturePolicy } from '../src/gate.mjs';
import { worldLimit } from '../src/world.mjs';
import { playerEffect, playerPlace } from '../src/player-world.mjs';

const ctx = { actorId: 'visitor', homeId: 'home', boxId: 'chest' };
const shell = { id: 'shell', name: '贝壳', revision: 1 };
function fixture(t) {
  const options = { worldInstanceId: 'lab', projectId: 'ema-resident-lab', file: ':memory:', clock: () => 1000 };
  const store = openStore(options);
  const { db, tx } = store;
  const core = openCore({ ...options, store, policy: fixturePolicy });
  t.after(() => core.close());
  core.advance(100);
  core.seed({ places: [
    { id: 'home', name: '小屋', isPrivate: true, neighbors: ['pier', 'private', 'zone'] },
    { id: 'pier', name: '码头', neighbors: ['home', 'path'] },
    { id: 'path', name: '石径' },
    { id: 'private', name: '别人的房间', isPrivate: true },
    { id: 'zone', name: '隔离区', isolatedZone: 'closed' },
  ], actors: [{ personaId: 'peer', name: '邻居', placeId: 'pier' }],
  items: [{ id: shell.id, name: shell.name, placeId: 'pier' },
    { id: 'food', name: '食物', kind: 'food', portions: 2, placeId: 'pier' }],
  objects: [
    { id: 'chest', name: '木箱', shape: 'storage', fixed: true, rule: 1, placeId: 'home', opened: true, capacity: 1 },
    { id: 'stone', name: '石子', shape: 'solid', rule: 1, placeId: 'home' },
    { id: 'hidden', name: '私物', shape: 'solid', rule: 1, placeId: 'pier', owner: 'peer' },
    { id: 'wall', name: '固定物', shape: 'solid', rule: 1, placeId: 'pier', fixed: true },
    { id: 'held', name: '随身物', shape: 'solid', rule: 1, holder: 'peer' },
  ] });
  // Simulate only the host's explicit join, never a persona or a role tool call.
  const write = sql => tx(() => db.exec(sql));
  write(`INSERT INTO world_actors(id,place) VALUES('visitor','home');
    UPDATE world_entities SET owner='visitor',revision=revision+1 WHERE id='chest';`);
  const read = () => tx(() => playerPlace(db, ctx));
  const act = (kind, id, revision, boxVersion) => tx(() => playerEffect(db, ctx, { kind, id, revision, boxVersion }));
  const changes = () => db.prepare('SELECT total_changes() n').get().n;
  function blocked(...args) {
    const before = changes();
    assert.throws(() => act(...args), { message: 'BLOCKED' });
    assert.equal(changes(), before);
  }
  return { db, tx, core, read, act, write, changes, blocked };
}

test('R20-02 · reads are local and pure, arrival rechecks directed edges and place permissions', t => {
  const { read, changes, act, blocked, core, db } = fixture(t);
  const before = changes();
  assert.deepEqual(read(), { place: { id: 'home', name: '小屋' }, exits: [{ id: 'pier', name: '码头' }],
    atHome: true, boxVersion: 2, box: [], bag: [], floor: [{ id: 'stone', name: '石子', revision: 1 }] });
  assert.equal(changes(), before);
  for (const id of ['private', 'zone', 'path', 'home', 'unknown']) blocked('move', id);
  blocked('take', 'shell', 1);
  core.setPlaceMeta('pier', { isPrivate: true });
  blocked('move', 'pier');
  core.setPlaceMeta('pier', { isPrivate: false });
  assert.deepEqual(act('move', 'pier'), { kind: 'move', revision: 2 });
  assert.deepEqual(read().floor, [shell]);
  assert.equal(read().boxVersion, null);
  for (const id of ['held', 'hidden', 'wall', 'food', 'unknown']) blocked('take', id, 1);
  act('move', 'path');
  blocked('move', 'pier');
  assert.equal(db.prepare('SELECT count(*) n FROM people').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
});

test('R20-03 · carry, store, retrieve, drop the same unowned unit; stale and full operations do not write', t => {
  const { db, read, act, blocked } = fixture(t);
  act('move', 'pier');
  blocked('take', 'shell');
  act('take', 'shell', 1);
  blocked('take', 'shell', 1);
  blocked('store', 'shell', 2, 2);
  act('move', 'home');
  blocked('drop', 'shell', 1);
  blocked('store', 'shell', 2, 1);
  blocked('store', 'shell', 2);
  assert.deepEqual(act('store', 'shell', 2, 2), { kind: 'store', revision: 3, boxVersion: 3 });
  assert.deepEqual(read().box, [{ ...shell, revision: 3 }]);
  assert.deepEqual(read().bag, []);
  blocked('take', 'shell', 3);
  act('take', 'stone', 1);
  blocked('store', 'stone', 2, 3);
  blocked('retrieve', 'shell', 3, 2);
  act('retrieve', 'shell', 3, 3);
  assert.equal(read().boxVersion, 4);
  act('drop', 'shell', 4);
  assert.deepEqual(read().floor, [{ ...shell, revision: 5 }]);
  assert.deepEqual({ ...db.prepare(`SELECT placeId,holderId,parentId,owner FROM world_entities WHERE id='shell'`).get() },
    { placeId: 'home', holderId: null, parentId: null, owner: null });
});

test('R20-03 · occupancy, closed or reassigned box and container cycles deny access without leaking contents', t => {
  const { read, act, write, blocked } = fixture(t);
  write(`INSERT INTO entity_occupancy VALUES('stone','peer','occupied',NULL,1)`);
  blocked('take', 'stone', 1);
  write(`UPDATE entity_occupancy SET entityId='wall'`);
  act('take', 'stone', 1);
  act('store', 'stone', 2, 2);
  for (const sql of [
    `UPDATE entity_containers SET opened=0 WHERE entityId='chest'`,
    `UPDATE entity_containers SET opened=1; UPDATE world_entities SET owner='peer' WHERE id='chest'`,
    `UPDATE world_entities SET owner=NULL WHERE id='chest'`,
    `UPDATE world_entities SET owner='visitor' WHERE id='chest';
     INSERT INTO entity_transient_occupancy VALUES('chest','peer','in-use',2000)`,
    `UPDATE entity_transient_occupancy SET untilMs=0;
     UPDATE world_entities SET fixed=0,placeId=NULL,parentId='stone' WHERE id='chest'`,
  ]) {
    write(sql);
    assert.deepEqual(read().box, []);
    assert.equal(read().boxVersion, null);
    blocked('retrieve', 'stone', 3, 3);
  }
});

test('R20-03 · all occupied slots count, including hidden objects; the outer transaction can roll back both revisions', t => {
  const { db, tx, read, act, write, blocked } = fixture(t);
  act('take', 'stone', 1);
  const before = read();
  assert.throws(() => tx(() => {
    playerEffect(db, ctx, { kind: 'store', id: 'stone', revision: 2, boxVersion: 2 });
    throw Error('receipt failed');
  }), /receipt failed/);
  assert.deepEqual(read(), before);
  write(`WITH RECURSIVE slots(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM slots WHERE n<${worldLimit - 1})
    INSERT INTO world_entities(id,defId,name,placeId,owner) SELECT 'extra-'||n,'item.custom','不可见','home','peer' FROM slots`);
  blocked('drop', 'stone', 2);
  write(`UPDATE world_entities SET placeId=NULL,holderId='visitor' WHERE owner='peer' AND placeId='home'`);
  act('move', 'pier');
  blocked('take', 'shell', 1);
  assert.deepEqual(read().floor, [shell]);
});

test('R20-03 · another holder wins before commit; no substitute or disclosure of the new location', t => {
  const { db, act, read, write, blocked } = fixture(t);
  act('move', 'pier');
  const [seen] = read().floor;
  write(`UPDATE world_entities SET placeId=NULL,holderId='peer',revision=revision+1 WHERE id='shell'`);
  blocked('take', seen.id, seen.revision);
  blocked('take', seen.id, seen.revision + 1);
  assert.deepEqual(read().floor, []);
  assert.deepEqual(read().bag, []);
  assert.equal(db.prepare(`SELECT holderId FROM world_entities WHERE id='shell'`).get().holderId, 'peer');
  assert.throws(() => playerEffect(db, ctx, { kind: 'move', id: 'home' }), { message: 'BLOCKED' });
});
