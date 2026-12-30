import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { labWorld, settleLab } from '../src/harbor-world.mjs';
import { disposeChimes, setupCoast } from '../src/player-coast.mjs';
import { worldLimit } from '../src/world.mjs';

const request = (ref, more) => ({ ref, requestId: randomUUID(), ...more });
function fixture(t, file, harbor = true) {
  let now = 1000;
  const lab = labWorld({ file, clock: () => now, coast: true, harbor });
  const { player, core, store, authority } = lab;
  const { db, tx } = store;
  t.after(() => { if (db.isOpen) core.close(); });
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const write = (sql, ...args) => tx(() => db.prepare(sql).run(...args));
  const entity = id => one('SELECT * FROM world_entities WHERE id=?', id);
  const bed = () => entity('harbor-bed');
  const tick = () => one('SELECT tick FROM world_clock').tick;
  const advance = seconds => { core.advance(tick() + seconds); settleLab(lab); };
  const view = () => player.state();
  const action = re => view().life.actions.find(a => re.test(a.label))?.ref;
  const send = (ref, status = 'committed', more) => {
    const input = request(ref, more);
    assert.equal(player.act(input).status, status);
    return input;
  };
  function go(...places) {
    for (const place of places) {
      send(view().exits.find(e => e.id === place).ref, 'moving');
      advance(2);
      assert.equal(view().place.id, place);
    }
  }
  function walk(x, y) {
    send(view().walk.ref, 'moving', { walk: { x, y, run: false } });
    now += 2000;
    advance(2);
    assert.equal(view().walk.y, y);
  }
  function grow() {
    send(action(/种下/));
    send(action(/浇水/));
    advance(30);
  }
  send(view().join);
  const { actorId } = one('SELECT actorId FROM player_binding');
  return { db, tx, core, player, authority, actorId, one, write, entity, bed, tick, advance, view, action, send, go, walk, grow };
}

test('Harbor · the player sows and waters, only the world clock grows one flower, only harvest creates an item', t => {
  const { go, view, action, send, advance, tick, one, bed, player, actorId, entity, db } = fixture(t);
  assert.equal(view().life.garden, undefined);
  go('square', 'garden');
  assert.deepEqual([view().walk.x, view().walk.y], [730, 305]);
  const expect = (stage, remainingSeconds = 0) =>
    assert.deepEqual(view().life.garden, { stage, remainingSeconds });
  advance(3600);
  expect('empty');
  const sow = action(/种下/);
  send(sow);
  send(sow, 'blocked');
  advance(3600);
  expect('seeded');
  assert.equal(action(/采摘/), undefined);
  const water = send(action(/浇水/));
  expect('sprout', 30);
  const watered = bed();
  const changes = () => one('SELECT total_changes() n').n;
  const count = changes();
  for (let i = 0; i < 4; i++) {
    expect('sprout', 30);
    assert.equal(player.query(water.requestId).status, 'committed');
  }
  assert.equal(changes(), count);
  advance(14); expect('sprout', 16);
  advance(1); expect('bud', 15);
  advance(14); expect('bud', 1);
  assert.equal(view().life.actions.length, 0);
  advance(1); expect('bloom');
  advance(86400); expect('bloom');
  assert.deepEqual(bed(), watered);
  assert.deepEqual(view().bag, []);
  const harvest = send(action(/采摘/));
  const claimed = bed();
  assert.equal(claimed.revision, watered.revision + 1);
  assert.deepEqual(player.act(harvest), player.query(harvest.requestId));
  send(harvest.ref, 'blocked');
  assert.deepEqual(bed(), claimed);
  assert.deepEqual(view().bag.map(e => e.name), ['海风花']);
  const origin = one(`SELECT o.* FROM entity_origins o JOIN player_receipts r ON o.sourceEvent=r.eventId
    WHERE r.requestId=? AND r.kind='coast.harvest'`, harvest.requestId);
  assert.equal(origin.at, tick());
  assert.equal(entity(origin.entityId).owner, actorId);
  assert.equal(entity(origin.entityId).holderId, actorId);
  assert.deepEqual(disposeChimes(db, actorId), []);
  advance(120);
  expect('empty');
  send(sow, 'blocked');
  send(action(/种下/));
  expect('seeded');
  assert.equal(one('SELECT count(*) n FROM gate_attempt').n, 0);
});

test('Harbor · old, distant, dark, revoked and occupied plot choices fail without changing the crop', t => {
  const { go, view, action, send, bed, walk, authority, player, write } = fixture(t);
  go('square', 'garden');
  const near = action(/种下/), before = bed();
  walk(734, 391);
  assert.equal(view().place.id, 'garden');
  assert.equal(action(/种下/), undefined);
  send(near, 'blocked');
  walk(730, 305);
  send(near, 'blocked');
  const ready = action(/种下/);
  authority.permissionVersion++;
  assert.throws(() => player.act(request(ready)), /FORBIDDEN/);
  assert.equal(view().present, false);
  send(view().join);
  const light = action(/种下/);
  write("UPDATE mat_lights SET lit=0 WHERE place='garden'");
  assert.equal(view().life.garden, undefined);
  send(light, 'blocked');
  write("UPDATE mat_lights SET lit=1 WHERE place='garden'");
  const free = action(/种下/);
  write("INSERT INTO entity_occupancy VALUES('harbor-bed','sage','occupied',NULL,1)");
  assert.equal(action(/种下/), undefined);
  send(free, 'blocked');
  assert.deepEqual(bed(), before);
});

test('Harbor · a full bag or failed origin write cannot consume the bloom or leave a second receipt', t => {
  const { go, grow, view, action, send, actorId, write, bed, player } = fixture(t);
  go('square', 'garden');
  grow();
  const full = action(/采摘/), before = bed();
  write(`WITH RECURSIVE slots(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM slots WHERE n<?)
    INSERT INTO world_entities(id,defId,name,holderId) SELECT 'stone-'||n,'item.custom','石头',? FROM slots`, worldLimit, actorId);
  send(full, 'blocked');
  assert.match(view().life.summary, /背包已满/);
  assert.equal(action(/采摘/), undefined);
  assert.deepEqual(bed(), before);
  send(view().bag[0].ref);
  const input = request(action(/采摘/));
  write("CREATE TEMP TRIGGER fail_flower BEFORE INSERT ON entity_origins BEGIN SELECT RAISE(ABORT,'no origin'); END");
  assert.throws(() => player.act(input), /no origin/);
  assert.equal(player.query(input.requestId), null);
  assert.deepEqual(bed(), before);
  assert.equal(view().bag.some(e => e.name === '海风花'), false);
  write('DROP TRIGGER fail_flower');
  assert.equal(player.act(input).status, 'committed');
  assert.equal(view().bag.length, worldLimit);
});

test('Harbor · growth, floor, box, vase and reopened home retain the original flower alongside a separate chime', t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'harbor-garden-'));
  const file = join(dir.path, 'fixture.sqlite');
  const a = fixture(t, file);
  a.send(a.view().floor[0].ref);
  a.go('square', 'garden');
  a.send(a.action(/种下/));
  const water = a.send(a.action(/浇水/));
  a.advance(12);
  const crop = a.bed();
  a.core.close();
  const b = fixture(t, file);
  assert.deepEqual(b.bed(), crop);
  assert.equal(b.view().life.garden.remainingSeconds, 18);
  assert.equal(b.player.act(water).status, 'committed');
  b.go('square', 'market');
  assert.equal(b.view().life.garden, undefined);
  b.advance(10);
  b.go('square', 'garden');
  const picked = b.send(b.action(/采摘/));
  const { id } = b.one("SELECT id FROM world_entities WHERE name='海风花' AND holderId=?", b.actorId);
  b.send(b.view().bag.find(u => u.name === '海风花').ref);
  assert.equal(b.entity(id).placeId, 'garden');
  b.send(b.view().floor[0].ref);
  assert.equal(b.entity(id).holderId, b.actorId);
  b.go('square', 'market');
  assert.equal(b.action(/制作/), undefined); // one shell and one flower
  b.go('square', 'beach');
  b.send(b.view().floor[0].ref);
  b.go('square', 'market');
  b.send(b.action(/制作/));
  b.go('square', 'terrace', 'home');
  assert.equal(b.view().life.vase, false);
  const old = b.action(/插进/);
  b.send(b.view().bag.find(u => u.name === '海风花').storeRef);
  assert.equal(b.entity(id).parentId, 'box');
  assert.equal(b.action(/插进/), undefined);
  b.send(b.view().box[0].ref);
  b.send(old, 'blocked');
  b.send(b.action(/挂上/));
  const vase = b.action(/插进/);
  b.write("UPDATE entity_containers SET opened=0 WHERE entityId='harbor-vase'");
  b.send(vase, 'blocked');
  b.write("UPDATE entity_containers SET opened=1 WHERE entityId='harbor-vase'");
  b.send(b.action(/插进/));
  assert.equal(b.entity(id).parentId, 'harbor-vase');
  assert.deepEqual(b.view().bag, []);
  const take = b.action(/取回海风花/);
  b.core.close();
  const c = fixture(t, file);
  assert.equal(c.view().life.hanging, true);
  assert.equal(c.view().life.vase, true);
  assert.throws(() => c.player.act(request(take)), /FORBIDDEN/);
  assert.equal(c.player.act(picked).status, 'committed');
  c.send(c.action(/取回海风花/));
  assert.equal(c.view().life.hanging, true);
  assert.equal(c.view().life.vase, false);
  assert.equal(c.entity(id).holderId, c.actorId);
  assert.equal(c.entity(id).owner, c.actorId);
  assert.deepEqual(c.db.prepare('PRAGMA foreign_key_check').all(), []);
  c.core.close();
});

test('Harbor · opt-in, atomic fixture addition leaves the original six-place lab and tide pool unchanged', t => {
  const { db, tx, entity, go, view, bed, write, actorId } = fixture(t, undefined, false);
  assert.equal(entity('harbor-vase'), undefined);
  assert.equal(bed(), undefined);
  assert.equal(view().life.vase, undefined);
  go('terrace', 'square', 'garden');
  assert.equal(view().life.garden, undefined);
  assert.deepEqual(view().life.actions, []);
  const pool = entity('coast-pool');
  write(`WITH RECURSIVE slots(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM slots WHERE n<?)
    INSERT INTO world_entities(id,defId,name,placeId) SELECT 'old-'||n,'item.custom','石头','home' FROM slots`, worldLimit - 2);
  tx(() => setupCoast(db, true));
  assert.equal(bed(), undefined);
  assert.equal(entity('harbor-vase'), undefined);
  assert.equal(entity('old-1').placeId, 'home');
  write("UPDATE world_entities SET placeId=NULL,holderId=? WHERE id='old-1'", actorId);
  tx(() => setupCoast(db, true));
  const initial = bed();
  tx(() => setupCoast(db, true));
  assert.equal(initial.revision, 1);
  assert.deepEqual(bed(), initial);
  assert.deepEqual(entity('coast-pool'), pool);
  assert.equal(view().life.garden, undefined);
});

test('Harbor · a marker alone cannot create a harvested flower, malformed plot times never grant a harvest', t => {
  const { write, view, action, send, go, actorId, tick } = fixture(t);
  write(`INSERT INTO world_entities(id,defId,name,state,owner,holderId)
    VALUES('imitation','item.custom','海风花','{"coast":"flower"}',?,?)`, actorId, actorId);
  assert.deepEqual(view().bag, []);
  go('home');
  assert.equal(action(/插进/), undefined);
  go('terrace', 'square', 'garden');
  const before = action(/种下/);
  for (const invalid of ['invalid', '{}', '{"seed":true,"sownAt":null,"wateredAt":1}',
    JSON.stringify({ seed: false, sownAt: 8, wateredAt: 2 }),
    JSON.stringify({ seed: false, sownAt: 3, wateredAt: tick() + 1 })]) {
    write("UPDATE world_entities SET state=? WHERE id='harbor-bed'", invalid);
    assert.equal(view().life.garden, undefined);
    assert.deepEqual(view().life.actions, []);
    send(before, 'blocked');
  }
});
