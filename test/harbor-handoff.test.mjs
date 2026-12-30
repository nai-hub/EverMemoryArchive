import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { labWorld } from '../src/harbor-world.mjs';
import { createHarborLife, harborCoast, harborGrant } from '../src/harbor-life.mjs';
import { openStore } from '../src/store.mjs';
import { coastCatalogVersion } from '../src/tool-catalog.mjs';
import { sdk, tool, data, result } from './ab-fixture.mjs';

// Real Penguin SDK and isolated live-policy gate. Only the provider's model,
// usage and selected events are synthetic. No account, network or live town.
const ids = { projectId: 'ema-resident-lab', worldInstanceId: 'coast-fixture' };
const model = { id: 'demo/harbor', provider: 'demo', modelId: 'harbor', thinking: ['low'],
  contextWindow: 131072, inputPrice: 142857, outputPrice: 285714 };
const offered = input => data(input).scene.handoffs;
const select = (pattern, callId) => input => tool('handoff',
  { ref: offered(input).find(e => pattern.test(e.label)).ref }, callId);

function fixture(t) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'ema-harbor-handoff-'));
  const requests = [], replies = [], routes = [];
  let time = 1000, trusted = true;
  const host = { sdk, model, authorized: () => trusted, async generate(req) {
    routes.push([req.route, req.model.id, req.maxRetries, req.fallback]);
    assert.equal(req.permit(Buffer.byteLength(req.wire)), true);
    const input = JSON.parse(req.wire);
    requests.push(input);
    const value = await replies.shift()?.(input) ?? sdk.assistantText('');
    return { value: [value], inputUnits: 1000, outputUnits: 100 };
  } };
  const lab = labWorld({ coast: true, harbor: true, host, clock: () => time, file: join(dir.path, 'resident.sqlite') });
  const { store, core, player, life } = lab;
  t.after(async () => { await life.close(); core.close(); dir.remove(); });
  const one = (sql, ...args) => store.db.prepare(sql).get(...args);
  const view = () => player.state();
  const act = (ref, args) => player.act({ requestId: randomUUID(), ref, ...args });
  function advance(seconds) {
    time += seconds * 1000;
    core.advance(one('SELECT tick FROM world_clock').tick + seconds);
    player.settle();
  }
  function go(id) {
    assert.equal(act(view().exits.find(e => e.id === id).ref).status, 'moving');
    advance(2);
    assert.equal(view().place.id, id);
  }
  function walk(x, y) {
    assert.equal(act(view().walk.ref, { walk: { x, y, run: false } }).status, 'moving');
    advance(2);
    assert.deepEqual([view().walk.x, view().walk.y], [x, y]);
  }
  function action(pattern) {
    const choice = view().life.actions.find(e => pattern.test(e.label));
    assert.ok(choice, String(pattern));
    assert.equal(act(choice.ref).status, 'committed');
  }
  async function pulse() {
    core.drain();
    await life.pulse(core);
    core.drain();
  }
  async function turn(choose) {
    advance(6);
    replies.push(choose);
    const listener = view().listeners.find(e => e.name === '星渡');
    assert.equal(act(listener.ref, { text: '今天天气怎么样？' }).status, 'committed');
    await pulse();
  }
  assert.equal(act(view().join).status, 'committed');
  assert.equal(act(view().floor.find(e => e.name === '白贝壳').ref).status, 'committed');
  go('beach');
  assert.equal(act(view().floor.find(e => e.name === '粉贝壳').ref).status, 'committed');
  go('square');
  go('market');
  action(/^制作/);
  go('square');
  assert.equal(view().life.actions.some(e => /^提议赠送/.test(e.label)), false);
  walk(650, 490);
  action(/^提议赠送.*星渡/);
  const { itemId, actorId } = one("SELECT itemId,actorId FROM coast_exchange WHERE kind='offer'");
  const item = () => ({ ...one('SELECT id,holderId,owner,parentId,revision FROM world_entities WHERE id=?', itemId) });
  const original = item();
  assert.equal(original.owner, actorId);
  assert.equal(original.holderId, actorId);
  const start = () => life.start({ confirmed: true, player });
  return { ...lab, pulse, turn, view, act, action, start, advance, walk, requests, replies, routes,
    item, original, one, revoke: () => { trusted = false; } };
}

test('harbor handoff · only the original coast capability can bind the genuine bridge once', t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'ema-harbor-cap-'));
  t.after(() => dir.remove());
  const file = join(dir.path, 'resident.sqlite');
  const store = openStore({ ...ids, file });
  const host = { sdk, model, authorized: () => true, generate: assert.fail };
  const fake = { grants: { star: 1 }, execute: assert.fail, choices: assert.fail };
  const open = opts => harborGrant(store, { ...ids, store, residentLab: true, ...opts });
  const plain = createHarborLife({ store, ...host, coastExchange: fake });
  const { bridge, life } = harborCoast(store, { ...host, coastExchange: fake });
  assert.notEqual(bridge, fake);
  assert.ok(Object.isFrozen(bridge) && Object.isFrozen(bridge.grants));
  assert.throws(() => open({ ...plain.options, coastExchange: bridge }), /FORBIDDEN/);
  assert.throws(() => open({ ...life.options, coastExchange: fake }), /FORBIDDEN/);
  assert.throws(() => open({ ...life.options, coastExchange: { ...bridge } }), /FORBIDDEN/);
  assert.throws(() => open(life.options), /FORBIDDEN/);
  assert.equal(open({ ...life.options, coastExchange: bridge }).exchange, bridge);
  assert.throws(() => open({ ...life.options, coastExchange: bridge }), /FORBIDDEN/);
  store.close();
});

test('harbor handoff · acceptance and a return proposal require independent native decisions and visible receipts', async t => {
  const f = fixture(t);
  f.advance(15);
  await f.pulse();
  assert.equal(f.requests.length, 0);
  f.start();
  await f.pulse();
  assert.equal(f.requests.length, 0);
  await f.turn(select(/^接受/, 'accept-1'));
  assert.equal(f.requests.length, 2, JSON.stringify(f.life.status()));
  assert.deepEqual(f.requests[0].tools.map(d => d.name).sort(), ['handoff', 'listen', 'move', 'observe', 'rest', 'say']);
  assert.deepEqual(offered(f.requests[0]).map(x => x.label), ['接受居民玩家的贝壳风铃', '拒绝居民玩家的贝壳风铃']);
  assert.match(result(f.requests[1]).message, /收下/);
  assert.deepEqual(f.item(), { ...f.original, owner: 'star', holderId: 'star', revision: f.original.revision + 1 });
  assert.match(f.view().life.summary, /星渡已收下/);
  assert.deepEqual(f.view().bag, []);
  const proof = f.one(`SELECT x.eventId,x.itemId,s.catalogVersion,w.origin,w.response,n.turnId FROM native_calls n
    JOIN turn_tool_sets s USING(turnId) JOIN world_calls w ON w.receipt_id=n.receiptId
    JOIN world_effects e ON e.receipt_id=n.receiptId JOIN facts f ON f.eventId=e.event_id
    JOIN coast_exchange x ON x.eventId=f.eventId AND x.receiptId=n.receiptId AND x.kind='accept'
    JOIN gate_attempt g ON g.id=n.attemptId JOIN gate_handoff a ON a.id=g.id JOIN gate_model m ON m.id=g.id
    WHERE n.callId='accept-1' AND n.state='returned' AND g.state='settled' AND g.eligible=1 AND m.model=?
    AND f.kind='handoff.changed'`, model.id);
  assert.equal(proof.itemId, f.original.id);
  assert.equal(proof.catalogVersion, coastCatalogVersion);
  assert.deepEqual(JSON.parse(proof.response).eventIds, [proof.eventId]);
  assert.equal(JSON.parse(proof.origin).turnId, proof.turnId);
  assert.equal(JSON.parse(proof.origin).callId, 'accept-1');
  const views = f.store.db.prepare('SELECT recipientRef,purpose,state FROM outbox WHERE eventId=?').all(proof.eventId);
  assert.deepEqual(views.map(v => ({ ...v })), [{ recipientRef: 'star', purpose: 'view', state: 'confirmed' }]);
  await f.turn(select(/^提议赠送/, 'offer-2'));
  assert.equal(f.item().owner, 'star');
  assert.match(f.view().life.summary, /星渡向你提议/);
  f.action(/^接受星渡/);
  assert.deepEqual(f.item(), { ...f.original, revision: f.original.revision + 2 });
  assert.deepEqual(f.view().bag.map(e => e.name), ['贝壳风铃']);
  assert.deepEqual(f.routes, Array(4).fill(['penguin', model.id, 0, false]));
  assert.equal(f.life.status().microUSD, 4 * (143 + 29));
  assert.doesNotMatch(JSON.stringify(f.requests), /local-player|player_binding|resident-[a-f0-9]{8}-|receiptId|eventId/);
});

test('harbor handoff · voluntary installation at the square moves the same original into a public slot', async t => {
  const f = fixture(t);
  f.start();
  await f.turn(select(/^接受/));
  await f.turn(select(/^贡献并安装/, 'install'));
  assert.equal(f.requests.length, 4, JSON.stringify(f.life.status()));
  assert.match(result(f.requests[3]).message, /公共陈设/);
  assert.deepEqual(f.item(), { ...f.original, owner: null, holderId: null, parentId: 'coast-rack',
    revision: f.original.revision + 2 });
  assert.equal(f.view().life.rack, 1);
  assert.equal(f.one("SELECT actorId FROM coast_exchange WHERE kind='install'").actorId, 'star');
});

test('harbor handoff · silence, words of acceptance and a stale token do nothing, only native decline rejects', async t => {
  const f = fixture(t);
  let old;
  f.start();
  await f.turn(input => { old = offered(input)[0].ref; return sdk.assistantText(''); });
  await f.turn(() => sdk.assistantText('我收下风铃了。'));
  assert.equal(f.one('SELECT count(*) n FROM native_calls').n, 0);
  await f.turn(() => tool('handoff', { ref: old }));
  assert.equal(result(f.requests[3]).reasonCode, 'NOT_AVAILABLE');
  assert.equal(f.one('SELECT count(*) n FROM coast_exchange').n, 1);
  await f.turn(select(/^拒绝/, 'decline'));
  assert.match(result(f.requests[5]).message, /拒绝/);
  assert.match(f.view().life.summary, /星渡谢绝/);
  assert.deepEqual(f.item(), f.original);
  assert.equal(f.one("SELECT count(*) n FROM coast_exchange WHERE kind='decline'").n, 1);
});

test('harbor handoff · initiative can accept without a scripted hearing, then offer and withdraw without a transfer', async t => {
  const f = fixture(t);
  f.start();
  f.advance(15);
  await f.pulse(); // sage
  assert.equal(offered(f.requests[0]), undefined);
  assert.ok(!f.requests[0].tools.some(t => t.name === 'handoff'));
  f.replies.push(select(/^接受/, 'chosen'));
  f.advance(15);
  await f.pulse(); // star
  assert.equal(f.one('SELECT count(*) n FROM social_speeches').n, 0);
  assert.equal(f.item().owner, 'star');
  await f.turn(select(/^提议赠送/));
  const expired = f.view().life.actions.find(e => /^接受/.test(e.label)).ref;
  await f.turn(select(/^撤回/));
  assert.match(f.view().life.summary, /星渡撤回/);
  assert.equal(f.act(expired).status, 'blocked');
  assert.equal(f.item().owner, 'star');
  assert.equal(f.one("SELECT count(*) n FROM coast_exchange WHERE kind='accept'").n, 1);
});

for (const change of ['distance', 'withdraw', 'occupied', 'revoked']) {
  test('harbor handoff · ' + change + ' during inference invalidates only the current choice', async t => {
    const f = fixture(t);
    f.start();
    await f.turn(input => {
      const selected = select(/^接受/)(input);
      if (change === 'distance') { f.walk(530, 490); f.walk(650, 490); }
      if (change === 'withdraw') f.action(/^撤回/);
      if (change === 'occupied') f.store.tx(db => db.prepare(
        "INSERT INTO entity_transient_occupancy VALUES(?,'star','occupied',90000)").run(f.original.id));
      if (change === 'revoked') f.revoke();
      return selected;
    });
    assert.deepEqual(f.item(), f.original);
    assert.equal(f.one("SELECT count(*) n FROM coast_exchange WHERE kind='accept'").n, 0);
    if (change === 'revoked') {
      assert.equal(f.life.status().active, false);
      assert.equal(f.requests.length, 1);
      assert.equal(f.one('SELECT count(*) n FROM native_calls').n, 0);
      assert.deepEqual({ ...f.one('SELECT state,eligible,reason FROM gate_attempt') },
        { state: 'settled', eligible: 0, reason: 'stale' });
    } else {
      assert.equal(f.requests.length, 2, JSON.stringify(f.life.status()));
      assert.equal(result(f.requests[1]).reasonCode, 'NOT_AVAILABLE');
    }
  });
}

for (const fault of ['native binding', 'host authority', 'free item']) {
  test('harbor handoff · losing ' + fault + ' after the I07 receipt rolls back the entire transfer and publication', async t => {
    const f = fixture(t);
    let injected = 0;
    f.store.db.function('interrupt_choice', () => {
      if (fault === 'host authority') f.revoke();
      return ++injected;
    });
    f.store.tx(db => db.exec(`CREATE TEMP TRIGGER harbor_interrupt AFTER INSERT ON world_calls
      WHEN json_extract(NEW.origin,'$.name')='handoff' AND json_extract(NEW.response,'$.outcome')='committed'
      BEGIN SELECT interrupt_choice();
      ${fault === 'native binding' ? "UPDATE native_calls SET digest='stale' WHERE state='pending';" : ''}
      ${fault === 'free item' ? `INSERT INTO entity_transient_occupancy
        SELECT itemId,'star','occupied',90000 FROM coast_exchange WHERE kind='accept';` : ''}
      END`));
    f.start();
    await f.turn(select(/^接受/));
    assert.equal(injected, 1);
    assert.deepEqual(f.item(), f.original);
    assert.equal(f.requests.length, 1);
    assert.equal(f.life.status().active, false);
    assert.equal(f.one("SELECT count(*) n FROM coast_exchange WHERE kind='accept'").n, 0);
    assert.equal(f.one("SELECT count(*) n FROM facts WHERE kind='handoff.changed'").n, 0);
    assert.equal(f.one("SELECT count(*) n FROM entity_transient_occupancy WHERE receiptId='occupied'").n, 0);
    for (const table of ['world_calls', 'world_effects', 'native_calls']) {
      assert.equal(f.one('SELECT count(*) n FROM ' + table).n, 0, table);
    }
    assert.equal(f.one("SELECT count(*) n FROM gate_attempt WHERE state='settled'").n, 1);
  });
}
