import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { labWorld } from '../scripts/resident-lab.mjs';
import { coastEffect, coastView, disposeChimes, setupCoast } from '../src/player-coast.mjs';
import { worldLimit } from '../src/world.mjs';

const cmd = ref => ({ ref, requestId: randomUUID() });
function fixture(t, file) {
  let now = 1000;
  const { core, player, store, authority } = labWorld({ file, clock: () => now, coast: true });
  t.after(() => core.close());
  const { db, tx } = store;
  const one = (sql, ...params) => db.prepare(sql).get(...params);
  const tick = () => one('SELECT tick FROM world_clock').tick;
  const entity = id => one('SELECT * FROM world_entities WHERE id=?', id);
  const write = sql => tx(() => db.exec(sql));
  const state = () => player.state();
  const send = (ref, status = 'committed') => {
    const request = cmd(ref), result = player.act(request);
    assert.equal(result.status, status);
    return request;
  };
  function go(...places) {
    for (const place of places) {
      const request = send(state().exits.find(p => p.id === place).ref, 'moving');
      now += 5000;
      core.advance(tick() + 5);
      player.settle();
      assert.equal(player.query(request.requestId).status, 'committed');
      assert.equal(state().place.id, place);
    }
  }
  assert.equal(state().present, false);
  send(state().join);
  const { actorId } = one('SELECT actorId FROM player_binding');
  const held = () => disposeChimes(db, actorId);
  const action = match => state().life.actions.find(a => match.test(a.label))?.ref;
  function toBench() {
    go('terrace'); send(state().floor[0].ref);
    go('beach'); send(state().floor[0].ref);
    go('square', 'market');
  }
  return { core, player, db, tx, one, tick, entity, write, state, send, go, actorId, held, action, toBench, authority };
}

test('R20-05 · lazy tide pool, last-unit race, exact intervals, saturation and no replay yield', t => {
  const { go, state, action, send, player, core, tick, entity, one, actorId } = fixture(t);
  go('terrace', 'beach');
  const start = tick(), pool = () => entity('coast-pool');
  const req = send(action(/赶海/));
  assert.deepEqual(player.act(req), player.query(req.requestId));
  const last = action(/赶海/);
  send(last); send(last, 'blocked');
  assert.equal(action(/赶海/), undefined);
  assert.equal(state().floor.length, 3);
  assert.equal(state().bag.length, 0);
  const origin = one(`SELECT o.entityId FROM entity_origins o JOIN player_receipts r ON r.eventId=o.sourceEvent WHERE r.requestId=?`, req.requestId);
  assert.equal(entity(origin.entityId).owner, null);
  while (state().floor.length) send(state().floor[0].ref);
  assert.equal(entity(origin.entityId).owner, actorId);
  const dry = pool();
  core.advance(start + 1799);
  assert.equal(action(/赶海/), undefined);
  core.advance(start + 1800);
  assert.match(state().life.summary, /1\/2/);
  assert.deepEqual(pool(), dry);
  send(action(/赶海/));
  assert.equal(action(/赶海/), undefined);
  core.advance(start + 43200 * 30 + 1799);
  assert.match(state().life.summary, /2\/2/);
  send(action(/赶海/)); send(action(/赶海/));
  core.advance(tick() + 1);
  assert.equal(action(/赶海/), undefined);
});

test('R20-05 · no harvesting in darkness, high tide, pause or with no floor space', t => {
  const { go, action, send, player, core, entity, write, authority } = fixture(t);
  go('terrace', 'beach');
  const before = entity('coast-pool'), ref = action(/赶海/);
  authority.mode = 'paused';
  assert.throws(() => player.act(cmd(ref)), /FORBIDDEN/);
  authority.mode = 'running';
  write("UPDATE mat_lights SET lit=0 WHERE place='beach'");
  assert.equal(action(/赶海/), undefined);
  send(ref, 'blocked');
  write("UPDATE mat_lights SET lit=1 WHERE place='beach'");
  const low = action(/赶海/);
  core.advance(21600);
  assert.equal(action(/赶海/), undefined);
  send(low, 'blocked');
  core.advance(43200);
  const free = action(/赶海/);
  write(`WITH RECURSIVE slots(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM slots WHERE n<${worldLimit - 2})
    INSERT INTO world_entities(id,defId,name,placeId) SELECT 'extra-'||n,'item.custom','石头','beach' FROM slots`);
  send(free, 'blocked');
  assert.deepEqual(entity('coast-pool'), before);
});

test('R20-06 · pin two distinct, usable, owned shells and roll back even after both were consumed', t => {
  const { toBench, db, tx, one, tick, action, send, entity, player, write, held } = fixture(t);
  toBench();
  const row = one('SELECT b.*,a.place,a.revision FROM player_binding b JOIN world_actors a ON a.id=b.actorId');
  const [craft] = tx(() => coastView(db, row, tick()).actions);
  const [site, input] = JSON.parse(craft.id);
  assert.throws(() => tx(() => coastEffect(db, row, { ...craft, id: JSON.stringify([site, input, input]) },
    { tick: tick(), eventId: randomUUID(), receiptId: randomUUID() })), /BLOCKED/);
  const stale = action(/制作/);
  write("UPDATE world_entities SET revision=revision+1 WHERE id='shell2'");
  send(stale, 'blocked');
  for (const invalid of ["owner='sage'", "defId='object.solid'", "owner=NULL"]) {
    const ref = action(/制作/);
    write(`UPDATE world_entities SET ${invalid} WHERE id='shell'`);
    assert.equal(action(/制作/), undefined);
    send(ref, 'blocked');
    write("UPDATE world_entities SET owner=holderId,defId='loot.pink_shell' WHERE id='shell'");
  }
  const before = ['shell', 'shell2', 'coast-bench'].map(entity);
  write(`CREATE TEMP TRIGGER fail_output BEFORE INSERT ON entity_origins
    BEGIN SELECT RAISE(ABORT,'after consumption'); END`);
  const request = cmd(action(/制作/));
  assert.throws(() => player.act(request), /after consumption/);
  assert.equal(player.query(request.requestId), null);
  assert.deepEqual(['shell', 'shell2', 'coast-bench'].map(entity), before);
  assert.deepEqual(held(), []);
});

test('R20-06/09 · original instance survives drop, storage, hanging and reopening; stale authority does not', t => {
  const file = join(mkdtempSync(join(tmpdir(), 'coast-lab-')), 'coast.sqlite');
  const a = fixture(t, file);
  a.toBench();
  const craft = a.send(a.action(/制作/));
  const receipt = a.player.query(craft.requestId);
  const [unit] = a.held();
  assert.deepEqual(Object.keys(unit), ['id', 'name', 'revision']);
  assert.deepEqual(disposeChimes(a.db, 'sage'), []);
  assert.equal(a.one(`SELECT entityId FROM entity_origins JOIN player_receipts ON eventId=sourceEvent WHERE requestId=?`, craft.requestId).entityId, unit.id);
  for (const id of ['shell', 'shell2']) {
    assert.equal(a.entity(id).holderId, null);
    assert.equal(JSON.parse(a.entity(id).state).spentIn, unit.id);
  }
  a.send(a.state().bag[0].ref);
  assert.equal(a.entity(unit.id).owner, a.actorId);
  assert.deepEqual(disposeChimes(a.db, 'sage'), []);
  assert.deepEqual(a.held(), []);
  a.send(a.state().floor[0].ref);
  a.go('square', 'terrace', 'home');
  const occupied = a.action(/挂上/);
  a.write("UPDATE entity_containers SET opened=0 WHERE entityId='coast-hook'");
  a.send(occupied, 'blocked');
  assert.equal(a.held()[0].id, unit.id);
  a.write("UPDATE entity_containers SET opened=1 WHERE entityId='coast-hook'");
  const old = a.action(/挂上/);
  a.send(a.state().bag[0].storeRef);
  assert.deepEqual(a.held(), []);
  a.send(a.state().box[0].ref);
  a.send(old, 'blocked');
  a.send(a.action(/挂上/));
  assert.equal(a.state().life.hanging, true);
  const unhang = a.action(/取下/);
  a.core.close();
  const b = fixture(t, file);
  assert.deepEqual(b.player.act(craft), receipt);
  assert.throws(() => b.player.act(cmd(unhang)), /FORBIDDEN/);
  assert.equal(b.state().life.hanging, true);
  assert.equal(b.entity(unit.id).parentId, 'coast-hook');
  b.send(b.action(/取下/));
  assert.equal(b.held()[0].id, unit.id);
  assert.equal(b.held()[0].revision, unit.revision + 6);
  b.go('terrace');
  assert.equal(b.state().life.hanging, false);
  assert.deepEqual(b.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('R20-08 · explicit public conversion only; two installs by the same player are not cooperation', t => {
  const { go, state, send, action, held, actorId, one, write, entity, tx, db } = fixture(t);
  go('terrace'); send(state().floor[0].ref);
  go('beach');
  send(action(/赶海/)); send(action(/赶海/));
  while (state().floor.length) send(state().floor[0].ref);
  go('square', 'market');
  send(action(/制作/)); send(action(/制作/));
  const chimes = held();
  assert.equal(chimes.length, 2);
  go('square');
  const stale = action(/贡献/);
  tx(() => db.prepare(`INSERT INTO entity_transient_occupancy VALUES(?,?,'occupied',60000)`).run(chimes[0].id, actorId));
  assert.deepEqual(held(), [chimes[1]]);
  send(stale, 'blocked');
  send(action(/转为公共陈设/));
  assert.equal(state().life.rack, 1);
  assert.equal(entity(chimes[1].id).owner, null);
  assert.equal(entity(chimes[1].id).parentId, 'coast-rack');
  write('UPDATE entity_transient_occupancy SET untilMs=0');
  send(stale, 'blocked');
  const last = action(/贡献/);
  send(last); send(last, 'blocked');
  tx(() => setupCoast(db));
  assert.equal(state().life.rack, 2);
  assert.doesNotMatch(state().life.summary, /共同/);
  assert.deepEqual(held(), []);
  assert.equal(one(`SELECT count(*) n FROM player_receipts WHERE kind='coast.install'
    AND json_extract(result,'$.status')='committed' AND json_extract(evidence,'$.actorId')=?`, actorId).n, 2);
  go('terrace');
  assert.equal(state().life.rack, 0);
  assert.equal(one('SELECT count(*) n FROM gate_attempt').n, 0);
});
