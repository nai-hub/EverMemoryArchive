import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { createHarborHost } from '../src/harbor-host.mjs';
import { labWorld } from '../src/harbor-world.mjs';
import { sdk, tool, data, result } from './ab-fixture.mjs';

const base = { 'x-ema-harbor': 'v1', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const trusted = () => ({ subject: randomUUID(), authorized: () => true });
const model = { id: 'demo/harbor', provider: 'demo', modelId: 'harbor', thinking: ['low'],
  contextWindow: 131072, inputPrice: 142857, outputPrice: 285714 };
const command = (ref, more = {}) => ({ requestId: randomUUID(), ref, ...more });

function fixture(t) {
  // Never consult a real user's data, even if the caller omitted a sandbox.
  const home = mkdtempDisposableSync(join(tmpdir(), 'ema-harbor-host-'));
  const saved = process.env.HOME;
  process.env.HOME = home.path;
  t.mock.timers.enable({ apis: ['setInterval'] });
  let ms = 1000;
  const hosts = [];
  t.after(async () => {
    try { await Promise.all(hosts.map(h => h.close())); }
    finally {
      if (saved === undefined) delete process.env.HOME;
      else process.env.HOME = saved;
      home.remove();
    }
  });
  const clock = () => ms;
  function host(trusted, signal) {
    const port = createHarborHost({ clock, trusted, signal });
    hosts.push(port);
    return port;
  }
  function advance(secs = 1) {
    for (let i = 0; i < secs; i++) {
      ms += 1000;
      t.mock.timers.tick(40);
    }
  }
  return { host, clock, advance, elapse: time => { ms += time; }, root: join(home.path, '.ema-harbor') };
}

async function call(port, op, session, body, status = 200) {
  const headers = { ...base, ...(session && { 'x-ema-session': session }) };
  const r = await port.handle({ headers, method: op === 'state' ? 'GET' : 'POST', path: '/harbor/' + op, body });
  assert.equal(r.status, status, op + ' ' + (r.body.error ?? ''));
  assert.match(r.headers['cache-control'], /no-store/);
  return r.body;
}

async function open(port) {
  const initial = await call(port, 'start', null, {});
  assert.equal(initial.view.present, false);
  const { session } = initial;
  const run = (op, body, status) => call(port, op, session, body, status);
  const act = (ref, more) => run('act', command(ref, more));
  const joined = await act(initial.view.join);
  assert.equal(joined.receipt.status, 'committed');
  assert.equal(joined.view.present, true);
  assert.equal(joined.view.validForMs, 300000);
  return { initial, joined, session, run, act, state: () => run('state') };
}

test('Harbor host · explicit creation, no model or player identity from a header, body, query or town', async t => {
  const f = fixture(t), h = f.host();
  const req = { method: 'POST', path: '/harbor/start', headers: base, body: {} };
  for (const patch of [{ headers: {} }, { headers: { ...base, 'sec-fetch-site': 'cross-site' } },
    { headers: { ...base, host: 'example.invalid', origin: 'https://other.invalid' } },
    ...['x-ema-world', 'x-ema-generation', 'x-ema-scope', 'X-EMA-OWNER'].map(key => ({ headers: { ...base, [key]: 'fake' } })),
    { headers: { ...base, 'content-type': 'text/plain' } }, { query: { session: randomUUID() } }]) {
    assert.equal((await h.handle({ ...req, ...patch })).status, 403);
  }
  for (const body of [{ life: true }, { slot: 'persistent' }, { subject: 'me' }, { file: '/tmp' }, null]) {
    assert.equal((await h.handle({ ...req, body })).status, 400);
  }
  assert.equal((await h.handle({ ...req, path: '/town/state' })).status, 404);
  assert.equal((await h.handle({ ...req, method: 'GET' })).status, 404);
  const a = await open(h);
  assert.equal(a.initial.mode, 'memory');
  assert.deepEqual(a.joined.life, { available: false, active: false, reason: 'unavailable' });
  await a.run('ai/start', { confirmed: true, ticket: randomUUID() }, 403);
  await a.run('act', { ...command(a.joined.view.leave), subject: 'another' }, 400);
  assert.equal((await a.state()).view.present, true);
  await a.run('start', {}, 400);
  assert.doesNotMatch(JSON.stringify(a.joined), /"session"|profile|expiresAt|permissionVersion|lease|local-player/);
});

test('Harbor host · bounded individual memory worlds, no cross-session refs or receipts, explicit close', async t => {
  const f = fixture(t), h = f.host();
  const a = await open(h), b = await open(h);
  assert.notEqual(a.session, b.session);
  const leave = command(a.joined.view.leave);
  await b.run('act', leave, 409);
  const out = await a.run('act', leave);
  assert.equal(out.view.present, false);
  assert.equal((await b.state()).view.present, true);
  assert.equal((await b.run('receipt', { requestId: leave.requestId })).receipt, null);
  assert.deepEqual((await a.run('receipt', { requestId: leave.requestId })).receipt, out.receipt);
  assert.equal((await a.act(out.view.join)).view.present, true);
  await a.run('act', command(a.joined.view.leave), 409);
  await open(h);
  await open(h);
  assert.deepEqual(await call(h, 'start', null, {}, 409), { error: 'BUSY' });
  assert.deepEqual(await a.run('close', {}), { closed: true });
  await a.run('state', null, 410);
  await open(h);
  f.elapse(600000);
  await b.run('state', null, 410);
  await Promise.all([h.close(), h.close()]);
  await call(h, 'start', null, {}, 403);
});

test('Harbor host · only the clock settles travel, original receipt is queryable, expiry never renews presence', async t => {
  const f = fixture(t), a = await open(f.host());
  const origin = a.joined.view.place.id;
  const exit = a.joined.view.exits[0], travel = command(exit.ref);
  const started = await a.run('act', travel);
  assert.equal(started.receipt.status, 'moving');
  assert.equal(started.view.place, undefined);
  assert.equal((await a.state()).view.transit.remaining, 2);
  f.advance();
  assert.equal((await a.state()).view.transit.remaining, 1);
  f.advance();
  const arrived = await a.run('receipt', { requestId: travel.requestId });
  assert.notEqual(arrived.view.place.id, origin);
  assert.equal(arrived.view.place.id, exit.id);
  assert.equal(arrived.receipt.status, 'committed');
  assert.deepEqual((await a.run('act', travel)).receipt, arrived.receipt);
  await a.run('act', { ...travel, ref: arrived.view.leave }, 409);
  f.elapse(299000);
  const expired = await a.state();
  assert.equal(expired.view.present, false);
  assert.deepEqual(expired.view.bag, []);
  assert.equal((await a.act(expired.view.join)).view.place.id, exit.id);
  f.elapse(3600000);
  await a.run('state', undefined, 410);
});

test('Harbor host · same trusted owner reopens the independent slot, another owner and a second writer cannot share', async t => {
  const f = fixture(t), owner = trusted();
  const h = f.host(owner), other = f.host(owner);
  const a = await open(h);
  assert.equal(a.initial.mode, 'saved');
  assert.equal(a.joined.life.available, false);
  const leave = command(a.joined.view.leave);
  const original = await a.run('act', leave);
  assert.deepEqual(await call(other, 'start', null, {}, 409), { error: 'BUSY' });
  const unrelated = await open(f.host(trusted()));
  assert.equal((await unrelated.run('receipt', { requestId: leave.requestId })).receipt, null);
  await a.run('close', {});
  const b = await open(other);
  assert.notEqual(b.session, a.session);
  assert.deepEqual((await b.run('receipt', { requestId: leave.requestId })).receipt, original.receipt);
  await b.run('act', command(a.joined.view.leave), 409);
  await b.run('close', {});
  assert.equal(readdirSync(f.root).length, 2);
});

test('Harbor host · unexpected sidecars refuse adoption without changing a single stored byte', async t => {
  const f = fixture(t), h = f.host(trusted());
  const a = await open(h);
  await a.run('close', {});
  const file = join(f.root, readdirSync(f.root)[0], 'resident.sqlite');
  const before = readFileSync(file);
  writeFileSync(file + '-journal', 'fixture', { flag: 'wx', mode: 0o600 });
  await call(h, 'start', null, {}, 503);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(readFileSync(file + '-journal', 'utf8'), 'fixture');
});

test('Harbor host · speech, foraging, crafting, decorating and taking back the same chime after reopening', async t => {
  const f = fixture(t), h = f.host(trusted()), a = await open(h);
  function chime() {
    // Inspect only the isolated fixture after the writer has fully closed.
    const file = join(f.root, readdirSync(f.root)[0], 'resident.sqlite');
    const reader = new DatabaseSync(pathToFileURL(file).href + '?immutable=1', { readOnly: true });
    try {
      const rows = reader.prepare(`SELECT id,parentId,owner,holderId FROM world_entities WHERE state='{"coast":"chime"}'`).all();
      assert.equal(rows.length, 1);
      return rows[0];
    } finally { reader.close(); }
  }
  let view = a.joined.view;
  async function go(id) {
    const trip = await a.act(view.exits.find(e => e.id === id).ref);
    assert.equal(trip.receipt.status, 'moving');
    f.advance(2);
    view = (await a.state()).view;
    assert.equal(view.place.id, id);
  }
  async function commit(ref, more) {
    const input = command(ref, more), { receipt, view: next } = await a.run('act', input);
    assert.equal(receipt.status, 'committed');
    view = next;
    return { input, receipt };
  }
  const action = re => view.life.actions.find(e => re.test(e.label)).ref;
  assert.equal(view.place.id, 'terrace');
  const spoken = await commit(view.listeners.find(e => e.name === '缪缪').ref, { text: '今天适合赶海吗？' });
  assert.equal((await a.run('receipt', { requestId: spoken.input.requestId })).receipt.status, 'committed');
  assert.deepEqual(view.heard, []);
  await commit(view.floor.find(e => e.name === '白贝壳').ref);
  await go('beach');
  assert.equal(view.floor.length, 1);
  await commit(action(/赶海/));
  assert.deepEqual(view.floor.map(e => e.name), ['粉贝壳', '粉贝壳']);
  await commit(view.floor[0].ref);
  await go('square');
  await go('market');
  const crafted = await commit(action(/制作/));
  const repeat = await a.run('act', crafted.input);
  assert.deepEqual(repeat.receipt, crafted.receipt);
  assert.deepEqual(repeat.view.bag.map(e => e.name), ['贝壳风铃']);
  await go('square');
  await go('terrace');
  await go('home');
  await commit(action(/挂上/));
  assert.equal(view.life.hanging, true);
  assert.deepEqual(view.bag, []);
  await a.run('close', {});
  const original = chime();
  assert.equal(original.parentId, 'coast-hook');
  const b = await open(h);
  view = b.joined.view;
  assert.equal(view.place.id, 'home');
  assert.equal(view.life.hanging, true);
  assert.deepEqual((await b.run('receipt', { requestId: crafted.input.requestId })).receipt, crafted.receipt);
  const taken = await b.act(action(/取下/));
  assert.equal(taken.view.life.hanging, false);
  const stored = await b.act(taken.view.bag[0].storeRef);
  assert.deepEqual(stored.view.bag, []);
  assert.deepEqual(stored.view.box.map(e => e.name), ['贝壳风铃']);
  const retrieved = await b.act(stored.view.box[0].ref);
  assert.deepEqual(retrieved.view.box, []);
  assert.deepEqual(retrieved.view.bag.map(e => e.name), ['贝壳风铃']);
  await b.run('close', {});
  assert.deepEqual({ ...chime() }, { id: original.id, parentId: null, owner: original.owner, holderId: original.owner });
});

test('Harbor host · walk and stop have one outcome even if the original walk receipt arrives late', async t => {
  const f = fixture(t), a = await open(f.host());
  const { walk } = a.joined.view;
  const request = command(walk.ref, { walk: { x: walk.x + 16, y: walk.y, run: false } });
  const moving = await a.run('act', request);
  assert.equal(moving.receipt.status, 'moving');
  f.elapse(Math.floor(moving.view.walk.motion.remainingMs / 2));
  const stopped = await a.act(moving.view.walk.stop);
  assert.equal(stopped.receipt.status, 'committed');
  assert.equal(stopped.view.walk.motion, undefined);
  f.advance(2);
  const queried = await a.run('receipt', { requestId: request.requestId });
  assert.deepEqual(queried.receipt, stopped.receipt);
  assert.equal(queried.view.walk.x, stopped.view.walk.x);
  assert.notEqual(queried.view.walk.x, request.walk.x);
});

test('Harbor host · no life without an independent disk and an explicit, single-use consent for this presence', async t => {
  const f = fixture(t);
  let enabled = true, count = 0;
  const owner = { ...trusted(), life: { sdk, model, authorized: () => enabled, generate: async () => {
    count++;
    throw Error('unexpected model call');
  } } };
  const h = f.host(owner), a = await open(h);
  assert.equal(a.initial.life.active, false);
  assert.equal('ticket' in a.initial.life, false);
  const { ticket } = a.joined.life;
  assert.equal(typeof ticket, 'string');
  await a.run('ai/start', { ticket, confirmed: false }, 403);
  await a.run('ai/start', { ticket, confirmed: true, model: 'illegal' }, 403);
  const active = await a.run('ai/start', { ticket, confirmed: true });
  assert.equal(active.life.active, true);
  assert.deepEqual([active.life.limit, active.life.budget, active.life.durationMs], [12, 100000, 180000]);
  assert.equal('ticket' in active.life, false);
  await a.run('ai/start', { ticket, confirmed: true }, 403);
  const stopped = await a.run('ai/stop', {});
  assert.equal(stopped.life.active, false);
  assert.notEqual(stopped.life.ticket, ticket);
  await a.run('ai/start', { ticket, confirmed: true }, 403);
  f.elapse(60001);
  await a.run('ai/start', { ticket: stopped.life.ticket, confirmed: true }, 403);
  const fresh = await a.state();
  await a.run('ai/start', { ticket: fresh.life.ticket, confirmed: true });
  const left = await a.act(fresh.view.leave);
  assert.equal(left.life.active, false);
  assert.equal('ticket' in left.life, false);
  const joined = await a.act(left.view.join);
  assert.equal(joined.life.active, false);
  enabled = false;
  await a.run('ai/start', { ticket: joined.life.ticket, confirmed: true }, 403);
  enabled = true;
  await a.run('ai/start', { ticket: joined.life.ticket, confirmed: true }, 403);
  const configured = await a.state();
  owner.life.model = { ...model, inputPrice: model.inputPrice + 1 };
  await a.run('ai/start', { ticket: configured.life.ticket, confirmed: true }, 403);
  assert.equal((await a.state()).life.available, false);
  owner.life.model = model;
  await a.run('ai/start', { ticket: configured.life.ticket, confirmed: true }, 403);
  await h.close();
  assert.equal((await open(f.host(owner))).joined.life.active, false);
  assert.equal(count, 0);
});

test('Harbor host · only the current explicit heartbeat holds a foreground lease, never a read or resident action', async t => {
  const f = fixture(t);
  let count = 0;
  const h = f.host({ ...trusted(), life: { sdk, model, authorized: () => true, generate: async () => {
    count++;
    throw Error('Unexpected transport');
  } } });
  const a = await open(h);
  const memory = await open(f.host());
  assert.equal('heartbeat' in a.joined.life, false);
  const start = async ticket => (await a.run('ai/start', { ticket, confirmed: true })).life;
  const beat = (heartbeat, expected = 200) => a.run('ai/pulse', { heartbeat }, expected);
  const first = await start(a.joined.life.ticket);
  assert.ok(first.heartbeat && first.heartbeat !== a.joined.life.ticket);
  await memory.run('ai/pulse', { heartbeat: first.heartbeat }, 403);
  await a.run('ai/pulse', { heartbeat: first.heartbeat, confirmed: true }, 403);
  await beat(a.joined.life.ticket, 403);
  f.elapse(7999);
  assert.equal((await a.state()).life.heartbeat, first.heartbeat);
  const request = command(a.joined.view.floor[0].ref);
  assert.equal((await a.run('act', request)).life.active, true);
  await a.run('receipt', { requestId: request.requestId });
  f.elapse(1);
  await beat(first.heartbeat, 403);
  const expired = await a.state();
  assert.equal(expired.life.active, false);
  assert.equal('heartbeat' in expired.life, false);
  assert.deepEqual(expired.view.bag.map(e => e.name), ['白贝壳']);
  f.elapse(15000);
  f.advance();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(count, 0);

  const second = await start(expired.life.ticket);
  assert.notEqual(first.heartbeat, second.heartbeat);
  f.elapse(5100);
  await beat(first.heartbeat, 403);
  f.elapse(2900);
  await beat(second.heartbeat, 403);
  const third = await start((await a.state()).life.ticket);
  assert.deepEqual(await beat(third.heartbeat), { ok: true });
  const stopped = await a.run('ai/stop', {});
  assert.equal(stopped.life.active, false);
  await beat(third.heartbeat, 403);
  const fourth = await start(stopped.life.ticket);
  await beat(third.heartbeat, 403);
  assert.deepEqual(await beat(fourth.heartbeat), { ok: true });
  await a.act(stopped.view.leave);
  await beat(fourth.heartbeat, 403);
  assert.equal(count, 0);
});

test('Harbor host · foreground renewals never extend the original three minute consent', async t => {
  const f = fixture(t);
  const a = await open(f.host({ ...trusted(), life: { sdk, model, authorized: () => true,
    generate: async () => { throw Error('No scheduler pulse'); } } }));
  const { life } = await a.run('ai/start', { ticket: a.joined.life.ticket, confirmed: true });
  const body = { heartbeat: life.heartbeat };
  for (let i = 0; i < 35; i++) {
    f.elapse(5000);
    assert.deepEqual(await a.run('ai/pulse', body), { ok: true });
  }
  f.elapse(4999);
  assert.equal((await a.state()).life.remainingMs, 1);
  await a.run('ai/pulse', body);
  f.elapse(1);
  await a.run('ai/pulse', body, 403);
  assert.equal((await a.state()).life.reason, 'expired');
});

test('Harbor host · an eight second gap blocks a pending provider handoff before the next scheduler tick', async t => {
  const f = fixture(t), wait = Promise.withResolvers();
  let permitted, calls = 0;
  const h = f.host({ ...trusted(), life: { sdk, model, authorized: () => true, generate: async req => {
    calls++;
    await wait.promise;
    permitted = req.permit(Buffer.byteLength(req.wire));
    throw Error('NO_HANDOFF');
  } } });
  const a = await open(h);
  await a.run('ai/start', { ticket: a.joined.life.ticket, confirmed: true });
  await a.act(a.joined.view.listeners[0].ref, { text: '早上好' });
  f.advance();
  await new Promise(resolve => setImmediate(resolve));
  try {
    assert.equal(calls, 1);
    f.elapse(7000);
  } finally { wait.resolve(); }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(permitted, false);
  assert.equal((await a.state()).life.active, false);
  assert.equal(calls, 1);
});

test('Harbor host · a paid synthetic result arriving after foreground loss is metered without executing its native say', async t => {
  const f = fixture(t), wait = Promise.withResolvers();
  let handedOff = false;
  const h = f.host({ ...trusted(), life: { sdk, model, authorized: () => true, generate: async req => {
    handedOff = req.permit(Buffer.byteLength(req.wire));
    const targetRef = data(JSON.parse(req.wire)).scene.residents[0].targetRef;
    await wait.promise;
    return { value: [tool('say', { targetRef, text: '迟到的回答' })], inputUnits: 1000, outputUnits: 100 };
  } } });
  const a = await open(h);
  const { life } = await a.run('ai/start', { ticket: a.joined.life.ticket, confirmed: true });
  await a.act(a.joined.view.listeners[0].ref, { text: '有人吗？' });
  f.advance();
  await new Promise(resolve => setImmediate(resolve));
  try {
    assert.equal(handedOff, true);
    f.elapse(5000);
    assert.deepEqual(await a.run('ai/pulse', { heartbeat: life.heartbeat }), { ok: true });
    f.elapse(8000);
  } finally { wait.resolve(); }
  await new Promise(resolve => setImmediate(resolve));
  const state = await a.state();
  assert.equal(state.life.active, false);
  assert.equal(state.life.attempts, 1);
  assert.deepEqual(state.view.heard, []);
  await h.close();
  const file = join(f.root, readdirSync(f.root)[0], 'resident.sqlite');
  const reader = new DatabaseSync(pathToFileURL(file).href + '?immutable=1', { readOnly: true });
  try {
    assert.equal(reader.prepare("SELECT count(*) n FROM social_speeches WHERE speakerId='sage'").get().n, 0);
    assert.equal(reader.prepare("SELECT count(*) n FROM gate_attempt WHERE state='settled' AND actual>0").get().n, 1);
  } finally { reader.close(); }
});

test('Harbor host · a synthetic Penguin native say reaches the resident through the real world receipt', async t => {
  const f = fixture(t), requests = [];
  const question = '在画什么？', answer = '这片草叶的背面像银子。';
  const generate = async req => {
    assert.ok(req.permit(Buffer.byteLength(req.wire)));
    const input = JSON.parse(req.wire);
    requests.push(input);
    const event = requests.length === 1 ?
      tool('say', { text: answer, targetRef: data(input).scene.residents[0].targetRef }) : sdk.assistantText('');
    return { value: [event], inputUnits: 1000, outputUnits: 100 };
  };
  const h = f.host({ ...trusted(), life: { sdk, model, generate, authorized: () => true } });
  const a = await open(h);
  assert.equal(a.joined.view.place.id, 'terrace');
  const started = await a.run('ai/start', { ticket: a.joined.life.ticket, confirmed: true });
  const spoken = await a.act(started.view.listeners.find(e => e.name === '缪缪').ref, { text: question });
  assert.equal(spoken.receipt.status, 'committed');
  assert.deepEqual(spoken.view.heard, []);
  assert.equal(requests.length, 0);
  f.advance();
  await new Promise(resolve => setImmediate(resolve));
  const state = await a.state();
  assert.equal(requests.length, 2, JSON.stringify(state.life));
  assert.ok(data(requests[0]).memories.some(m => m.description.directed && m.description.text === question));
  assert.deepEqual(result(requests[1]), { status: 'committed', action: 'say', place: '海景露台',
    target: '居民', text: answer });
  assert.deepEqual(state.view.heard, [{ name: '缪缪', text: answer, validForMs: 30000 }]);
  assert.equal(state.life.attempts, 2);
  const left = await a.act(state.view.leave);
  assert.equal(left.life.active, false);
  assert.deepEqual((await a.act(left.view.join)).view.heard, []);
  f.advance(20);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2);
});

test('Harbor host · host loss invalidates old session and all pending player references', async t => {
  const f = fixture(t), ac = new AbortController();
  const owner = trusted(), port = f.host(owner, ac.signal), a = await open(port);
  const subject = owner.subject;
  owner.subject = 'other';
  await a.run('state', undefined, 403);
  owner.subject = subject;
  await a.run('state', undefined, 410);
  ac.abort();
  await port.close();
  await call(port, 'start', null, {}, 403);
});

test('Harbor host · shutdown retains the writer until a late worker is denied and settled', async t => {
  const f = fixture(t), wait = Promise.withResolvers();
  let started = 0, permitted, closed = false;
  const owner = { ...trusted(), life: { sdk, model, authorized: () => true, generate: async req => {
    started++;
    await wait.promise;
    permitted = req.permit(Buffer.byteLength(req.wire));
    throw Error('NO_HANDOFF');
  } } };
  const h = f.host(owner), next = f.host(owner), a = await open(h);
  const consent = await a.run('ai/start', { ticket: a.joined.life.ticket, confirmed: true });
  for (let i = 0; i < 3; i++) {
    f.elapse(5000);
    await a.run('ai/pulse', { heartbeat: consent.life.heartbeat });
  }
  f.advance();
  await new Promise(resolve => setImmediate(resolve));
  const closing = h.close().then(() => { closed = true; });
  try {
    assert.equal(started, 1);
    await a.run('state', undefined, 403);
    assert.deepEqual(await call(next, 'start', null, {}, 409), { error: 'BUSY' });
    assert.equal(closed, false);
  } finally { wait.resolve(); }
  await closing;
  assert.equal(permitted, false);
  assert.equal((await open(next)).joined.life.active, false);
  assert.equal(started, 1);
});

test('Harbor host · original profiles are seeded once and legacy fixtures retain their original profiles', t => {
  const profiles = harbor => {
    const lab = labWorld({ harbor, coast: true });
    try {
      return lab.store.db.prepare('SELECT profile FROM people ORDER BY personaId').all().map(row => row.profile);
    } finally { lab.core.close(); }
  };
  assert.ok(profiles(false).every(text => text.includes('演练角色')));
  const fresh = profiles(true);
  assert.equal(new Set(fresh).size, 3);
  assert.ok(fresh.every(text => text.length > 80 && !text.includes('演练角色')));
  assert.throws(() => labWorld({ harbor: true, host: {}, coast: true }), /FORBIDDEN/);
});
