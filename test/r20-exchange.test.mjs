// Direct I07 probes, plus synthetic SDK fault injection at the receipt boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { labWorld } from '../scripts/resident-lab.mjs';
import { coastExchange } from '../src/player-exchange.mjs';
import { disposeChimes } from '../src/player-coast.mjs';
import { worldLimit } from '../src/world.mjs';

function fixture(t, two = false) {
  let ms = 1000, reachable = true;
  const { store, core, player, authority } = labWorld({ coast: true, clock: () => ms });
  t.after(() => core.close());
  const { db, tx } = store;
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const write = sql => tx(() => db.exec(sql));
  const tick = () => one('SELECT tick FROM world_clock').tick;
  const send = ref => player.act({ requestId: randomUUID(), ref });
  function go(...ids) {
    for (const id of ids) {
      assert.equal(send(player.state().exits.find(e => e.id === id).ref).status, 'moving');
      ms += 5000;
      core.advance(tick() + 5);
      player.settle();
      assert.equal(player.state().place.id, id);
    }
  }
  const life = re => player.state().life.actions.find(a => re.test(a.label))?.ref;
  assert.equal(send(player.state().join).status, 'committed');
  go('terrace'); send(player.state().floor[0].ref);
  go('beach');
  if (two) { send(life(/赶海/)); send(life(/赶海/)); }
  while (player.state().floor.length) assert.equal(send(player.state().floor[0].ref).status, 'committed');
  go('square', 'market');
  send(life(/制作/));
  if (two) send(life(/制作/));
  go('square');
  const me = one('SELECT actorId FROM player_binding').actorId;
  const held = actor => disposeChimes(db, actor);
  assert.equal(held(me).length, two ? 2 : 1);
  const unit = held(me)[0];
  const item = () => one('SELECT * FROM world_entities WHERE id=?', unit.id);
  const nearby = personaId => reachable ? player.reachable(personaId) : null;
  const exchange = tx(() => coastExchange(store, nearby));
  const choices = actor => tx(() => exchange.choices(actor));
  const ref = (actor, re) => choices(actor).find(c => re.test(c.label))?.ref;
  const evidence = () => ({ eventId: randomUUID(), receiptId: randomUUID(), tick: tick() });
  function act(actor, token, proof = evidence()) {
    assert.ok(token);
    return tx(() => exchange.execute(actor, token, proof));
  }
  const blocked = (actor, token) => assert.throws(() => act(actor, token), { message: 'BLOCKED' });
  return { core, player, authority, exchange, me, unit, held, item, choices, ref, act, blocked, send, go, life, evidence,
    db, tx, write, one, tick, elapse: n => { ms += n; }, reach: ok => { reachable = ok; } };
}

test('R20-07 · two independent choices each way transfer exactly one original; references are actor- and transaction-bound', t => {
  const f = fixture(t);
  const { me, item, unit, ref, act, choices, blocked, held, one } = f;
  assert.throws(() => f.exchange.choices(me), /BLOCKED/);
  assert.deepEqual(choices('sage'), []);
  assert.deepEqual(Object.keys(choices(me)[0]), ['label', 'ref']);
  for (const [giver, receiver] of [[me, 'star'], ['star', me]]) {
    const before = item(), offer = ref(giver, /赠送/);
    blocked(receiver, offer);
    blocked(giver, randomUUID());
    act(giver, offer);
    assert.deepEqual(item(), before);
    blocked(giver, offer);
    const accept = ref(receiver, /接受/), cancel = ref(giver, /撤回/);
    blocked(giver, accept); blocked(receiver, cancel);
    act(receiver, accept);
    blocked(receiver, accept); blocked(giver, cancel);
    assert.equal(item().revision, before.revision + 1);
    assert.equal(item().holderId, receiver);
    assert.equal(item().owner, receiver);
    assert.deepEqual(held(giver), []);
    assert.equal(held(receiver)[0].id, unit.id);
  }
  assert.equal(one(`SELECT count(*) n FROM coast_exchange a JOIN coast_exchange o ON a.previous=o.eventId
    WHERE a.kind='accept' AND o.kind='offer' AND a.itemId=o.itemId AND a.actorId=o.peerId AND o.actorId=a.peerId`).n, 2);
  assert.equal(one('SELECT count(*) n FROM gate_attempt').n, 0);
  assert.equal(one('SELECT count(*) n FROM world_calls').n, 0);
});

test('R20-07 · rejection, withdrawal and silence are distinct, never change the item or revive old decisions', t => {
  const { me, ref, act, blocked, item, one, elapse, core, tick } = fixture(t);
  const before = item();
  for (const [actor, label] of [[me, /撤回/], ['star', /拒绝/]]) {
    const offer = ref(me, /赠送/);
    act(me, offer);
    const accept = ref('star', /接受/);
    act(actor, ref(actor, label));
    blocked('star', accept); blocked(me, offer);
    assert.equal(ref('star', /接受/), undefined);
  }
  act(me, ref(me, /赠送/));
  elapse(59000);
  const late = ref('star', /接受/);
  elapse(1000);
  blocked('star', late);
  assert.equal(ref('star', /拒绝/), undefined);
  act(me, ref(me, /赠送/));
  const old = ref('star', /接受/);
  core.advance(tick() + 60);
  blocked('star', old);
  assert.equal(one("SELECT count(*) n FROM coast_exchange WHERE kind='decline'").n, 1);
  assert.deepEqual(item(), before);
});

test('R20-07 · either position version, access, role generation, player rejoin, taking away and returning the object', t => {
  const { me, ref, act, blocked, reach, go, write, player, send, item } = fixture(t);
  for (const change of [
    () => go('terrace', 'square'),
    () => write(`UPDATE world_actors SET place='beach',revision=revision+1 WHERE id='star';
      UPDATE world_actors SET place='square',revision=revision+1 WHERE id='star'`),
    () => write("UPDATE people SET runtimeGeneration=runtimeGeneration+1 WHERE personaId='star'"),
    () => write("UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='star'"),
    () => { send(player.state().leave); send(player.state().join); },
    () => { send(player.state().bag[0].ref); send(player.state().floor[0].ref); },
  ]) {
    act(me, ref(me, /赠送/));
    const accept = ref('star', /接受/);
    change();
    blocked('star', accept);
    assert.equal(ref('star', /接受/), undefined);
    assert.equal(item().owner, me);
  }
  act(me, ref(me, /赠送/));
  const accept = ref('star', /接受/);
  reach(false);
  blocked('star', accept);
  assert.equal(ref('star', /接受/), undefined);
});

test('R20-07 · full recipient, occupied item, rollback after transfer and failed receipt all leave the offer intact', t => {
  const { me, act, ref, blocked, write, one, item, unit, tx, exchange, evidence } = fixture(t);
  act(me, ref(me, /赠送/));
  const accept = ref('star', /接受/), before = item();
  write(`WITH RECURSIVE slots(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM slots WHERE n<${worldLimit})
    INSERT INTO world_entities(id,defId,name,holderId) SELECT 'extra-'||n,'item.custom','石头','star' FROM slots`);
  blocked('star', accept);
  assert.ok(ref('star', /拒绝/));
  write(`UPDATE world_entities SET holderId=NULL,placeId='garden' WHERE id='extra-1';
    INSERT INTO entity_transient_occupancy VALUES('${unit.id}','star','occupied',90000)`);
  blocked('star', accept);
  write('UPDATE entity_transient_occupancy SET untilMs=0');
  assert.throws(() => tx(() => {
    exchange.execute('star', accept, evidence());
    assert.equal(item().owner, 'star');
    throw Error('outer receipt failure');
  }), /outer receipt failure/);
  assert.deepEqual(item(), before);
  tx(() => {
    const duplicate = one('SELECT receiptId FROM coast_exchange');
    assert.throws(() => exchange.execute('star', accept, { ...evidence(), ...duplicate }), /BLOCKED/);
    assert.deepEqual(item(), before);
  });
  act('star', accept);
  assert.equal(item().owner, 'star');
});

test('R20-08 · two independently installed originals, last-slot version race and role contribution while player absent', t => {
  const { me, act, ref, blocked, send, life, player, item, one, unit, db } = fixture(t, true);
  act(me, ref(me, /赠送/));
  act('star', ref('star', /接受/));
  const stale = ref('star', /贡献/);
  send(life(/贡献/));
  assert.equal(player.state().life.rack, 1);
  blocked('star', stale);
  const giveBack = ref('star', /赠送/);
  act('star', giveBack);
  const accept = ref(me, /接受/);
  send(player.state().leave);
  const install = ref('star', /贡献/);
  act('star', install);
  blocked('star', install);
  send(player.state().join);
  blocked(me, accept);
  assert.equal(item().parentId, 'coast-rack');
  assert.equal(item().owner, null);
  assert.equal(item().holderId, null);
  assert.equal(player.state().life.rack, 2);
  assert.match(player.state().life.summary, /共同建成/);
  assert.equal(one(`SELECT x.actorId FROM coast_exchange x JOIN world_entities e ON e.id=x.itemId
    WHERE x.kind='install' AND x.receiptId=json_extract(e.state,'$.installation') AND e.id=?`, unit.id).actorId, 'star');
  assert.equal(one("SELECT count(*) n FROM player_receipts WHERE kind='coast.install' AND json_extract(result,'$.status')='committed'").n, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('R20-07/08 · a role can withdraw or hear no; installing a pending gift wins against stale acceptance', t => {
  const { me, ref, act, blocked, item, player } = fixture(t);
  act(me, ref(me, /赠送/));
  act('star', ref('star', /接受/));
  const before = item();
  for (const [actor, label] of [['star', /撤回/], [me, /拒绝/]]) {
    act('star', ref('star', /赠送/));
    const accept = ref(me, /接受/);
    act(actor, ref(actor, label));
    blocked(me, accept);
    assert.deepEqual(item(), before);
  }
  act('star', ref('star', /赠送/));
  const accept = ref(me, /接受/);
  act('star', ref('star', /贡献/));
  blocked(me, accept);
  assert.equal(item().parentId, 'coast-rack');
  assert.equal(player.state().life.rack, 1);
  assert.doesNotMatch(player.state().life.summary, /共同/);
});


test('R20-07 · host-signed player request is idempotent and links to the kernel event, not a role receipt', t => {
  const { player, me, life, act, ref, item, one } = fixture(t);
  const request = { requestId: randomUUID(), ref: life(/赠送/) };
  const result = player.act(request);
  assert.equal(result.status, 'committed');
  assert.equal(item().owner, me);
  assert.deepEqual(player.act(request), result);
  assert.equal(one(`SELECT count(*) n FROM coast_exchange x JOIN player_receipts r USING(eventId,receiptId)
    WHERE x.kind='offer' AND x.actorId=? AND r.requestId=?`, me, request.requestId).n, 1);
  act('star', ref('star', /接受/));
  assert.deepEqual(player.act(request), result);
  assert.equal(item().owner, 'star');
  act('star', ref('star', /赠送/));
  const accepted = { requestId: randomUUID(), ref: life(/接受/) };
  assert.equal(player.act(accepted).status, 'committed');
  const original = item();
  assert.equal(original.owner, me);
  player.act(accepted);
  assert.deepEqual(item(), original);
});

for (const fault of ['revoke', 'expire']) test(`P1-1 · ${fault} after native acceptance receipt before commit rolls back the entire handoff`, async t => {
  const { sdk, tool } = await import('./ab-fixture.mjs');
  const { core, authority, db, write, one, send, life, item, elapse } = fixture(t);
  const original = item();
  assert.equal(send(life(/赠送/)).status, 'committed');
  // The response reference and role lease are fresh, the original offer is not.
  if (fault === 'expire') elapse(59000);
  let injected = 0;
  db.function('invalidate_offer', () => {
    if (fault === 'revoke') authority.permissionVersion++;
    else elapse(1000);
    return ++injected;
  });
  write(`CREATE TEMP TRIGGER interrupt_handoff AFTER INSERT ON world_calls
    WHEN json_extract(NEW.origin,'$.name')='handoff' AND json_extract(NEW.response,'$.outcome')='committed'
    BEGIN SELECT invalidate_offer(); END`);
  core.incoming(core.signal({ personaId: 'star', sourceId: randomUUID(), contentRef: 'initiative', deadline: 145000 }));
  let attempted = false;
  const result = await core.run('star', { sdk, synthetic: async ({ wire }) => {
    if (attempted) return sdk.assistantText('');
    attempted = true;
    const accept = JSON.parse(wire).input.scene.handoffs.find(o => o.label.startsWith('接受'));
    return tool('handoff', { ref: accept.ref }, 'accept');
  } });
  assert.equal(injected, 1);
  assert.deepEqual(item(), original);
  assert.equal(result.outcome, 'NEEDS_ATTENTION');
  assert.equal(one('SELECT count(*) n FROM coast_exchange').n, 1);
  for (const table of ['world_calls', 'world_effects', 'native_calls']) assert.equal(one(`SELECT count(*) n FROM ${table}`).n, 0, table);
  assert.equal(one("SELECT count(*) n FROM facts WHERE kind='handoff.changed'").n, 0);
});

test('P1-1 · player acceptance composes the proposal deadline with the host commit fence', t => {
  const { me, act, ref, item, player, life, elapse, db, write, one } = fixture(t);
  act(me, ref(me, /赠送/));
  act('star', ref('star', /接受/));
  act('star', ref('star', /赠送/));
  const before = item();
  elapse(59000);
  const request = { requestId: randomUUID(), ref: life(/接受/) };
  db.function('expire_after_receipt', () => { elapse(1000); return 1; });
  write(`CREATE TEMP TRIGGER expire_at_commit AFTER INSERT ON player_receipts
    WHEN NEW.kind='gift' BEGIN SELECT expire_after_receipt(); END`);
  assert.throws(() => player.act(request), /Transaction fence failed/);
  assert.equal(player.query(request.requestId), null);
  assert.deepEqual(item(), before);
  assert.equal(one('SELECT count(*) n FROM coast_exchange').n, 3);
});
