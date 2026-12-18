import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGate, fixturePolicy } from '../src/gate.mjs';

function file(t) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'ema-synthetic-gate-'));
  t.after(() => dir.remove());
  return join(dir.path, 'ledger.sqlite');
}

const lease = (turnId = 'a', personaId = 'A', extra = {}) => ({
  turnId, personaId, rootEventId: `root-${turnId}`, leaseId: `lease-${turnId}`,
  runtimeGeneration: 1, permissionVersion: 1, expiresAt: 200_000_000,
  projectId: 'fixture', worldInstanceId: 'world', ...extra,
});
const text = (key = '1', round = 1, wire = 'x'.repeat(1000)) => ({ kind: 'text', key, round, wire });
const vector = (wire = 'y'.repeat(500)) => ({ kind: 'embedding', key: 'v', round: 1, wire });
const reply = (outputUnits = 200) => ({ value: 'native fixture', outputUnits });

function open(t, { path = ':memory:', policy = fixturePolicy, time = 1000 } = {}) {
  const db = new DatabaseSync(path);
  t.after(() => { if (db.isOpen) db.close(); });
  const host = { db, time, received: [], allowed: true };
  host.tx = fn => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      host.afterCommit?.(); // simulate process loss outside the transaction
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  };
  host.create = policy => createGate({ db, tx: host.tx, policy, now: () => host.time,
    authorize: c => host.allowed && c.projectId === 'fixture' });
  host.gate = host.create(policy);
  host.send = async envelope => {
    host.received.push(envelope);
    return reply(envelope.maxOutputUnits);
  };
  host.run = (c = lease(), q = text(), send = host.send) => host.gate.run(c, q, send);
  host.last = () => db.prepare('SELECT * FROM gate_attempt ORDER BY seq DESC LIMIT 1').get();
  return host;
}

const denied = (result, reason) => assert.deepEqual(result, { ok: false, reason });

test('V-R01/06: only explicit synthetic one-shot policy; no alternate prices or hidden retries', async t => {
  const h = open(t);
  const bad = [{ route: 'other' }, { maxRetries: 1 }, { fallback: true }, { includesReasoning: false },
    { inputPrice: undefined }, { outputPrice: 0 }, { embeddingPrice: 0 }, { fixedFee: -1 },
    { retry: true }, { timeoutMs: Infinity }, { sharedBudget: 1.2 }];
  for (const policy of [undefined, null, {}, ...bad.map(b => ({ ...fixturePolicy, ...b }))]) {
    const gate = h.create(policy);
    for (const q of [text(), vector()]) denied(await gate.run(lease(), q, h.send), 'disabled');
  }
  assert.equal(h.received.length, 0);
  assert.equal(h.gate.stats().attempts, 0);
});

test('V-R01: exact final bytes, vector batch and combined output limits at submission', async t => {
  const h = open(t);
  const wire = '界'.repeat(333) + '!';
  for (const q of [text('k', 1, wire + '!'), vector('z'.repeat(501)), vector('["1","2","3","4","5"]'),
    vector('[{}]'), text('k', 1, '\ud800'), { ...text(), attachments: [{}] }, { ...text(), outputUnits: 201 },
    { ...text(), reasoning: 200 }, { ...text(), kind: 'image' }, { ...text(), route: 'other' }, text('k', 0)]) {
    denied(await h.run(lease(), q), 'invalid');
  }
  assert.equal(h.received.length, 0);
  assert.equal(h.gate.stats().reserved, 0);
  const result = await h.run(lease(), text('k', 1, wire));
  assert.ok(result.ok);
  const [env] = h.received;
  assert.equal(env.wire, wire);
  assert.equal(env.attemptId, result.attemptId);
  assert.ok(env.signal instanceof AbortSignal);
  assert.equal(env.maxOutputUnits, 200);
  assert.ok(env.includesReasoning && !env.fallback && env.maxRetries === 0 && Object.isFrozen(env));
  assert.equal(h.gate.stats().spent, 3040);
  assert.equal(h.last().input_units, 1000);
  assert.ok(!JSON.stringify(h.last()).includes(wire));
  const four = '["a","b","c","d"]';
  assert.ok((await h.run(lease(), vector(four))).ok);
  assert.equal(h.received[1].maxOutputUnits, 0);
  assert.equal(h.gate.stats().spent, 3040 + Buffer.byteLength(four));
});

test('V-R02: independent connections fence same key, changed payload, task and policy', async t => {
  const path = file(t), h = open(t, { path });
  const hold = Promise.withResolvers();
  const first = h.run(lease(), text(), async e => { h.received.push(e); return hold.promise; });
  assert.equal(h.db.isTransaction, false);
  const peer = open(t, { path });
  assert.equal(peer.gate.stats().possible, 1);
  assert.equal(peer.gate.stats().reserved, 3040);
  denied(await peer.run({ ...lease(), traceId: 'changed' }), 'duplicate');
  denied(await peer.run(lease(), text('1', 1, 'changed')), 'key-conflict');
  denied(await peer.run(lease(), { ...vector(), key: '1' }), 'key-conflict');
  denied(await peer.run(lease(), text('2')), 'task-concurrency');
  denied(await peer.run(lease('a', 'B'), text('2')), 'task-conflict');
  denied(await peer.create({ ...fixturePolicy, worldBudget: 20000 }).run(lease('b'), text(), peer.send), 'disabled');
  hold.resolve(reply(10));
  assert.ok((await first).ok);
  denied(await peer.run(), 'duplicate');
  assert.equal(h.received.length + peer.received.length, 1);
  assert.equal(peer.gate.stats().spent, 2090);
  assert.equal(peer.gate.stats().reserved, 0);
});

test('V-R03: last world balance is atomic, zero world count and other buckets block independently', async t => {
  const path = file(t), policy = { ...fixturePolicy, worldBudget: 3040 };
  const a = open(t, { path, policy }), b = open(t, { path, policy });
  const hold = Promise.withResolvers();
  const active = a.run(lease(), text(), () => hold.promise);
  denied(await b.run(lease('b', 'B')), 'world-budget');
  assert.equal(b.gate.stats().reserved, 3040);
  hold.resolve(reply());
  assert.ok((await active).ok);
  denied(await b.run(lease('b', 'B')), 'world-budget');
  assert.equal(b.received.length, 0);
  for (const name of ['task', 'root', 'persona', 'world', 'shared']) {
    for (const [suffix, value] of [['Budget', 3039], ['Attempts', 0]]) {
      const h = open(t, { policy: { ...fixturePolicy, [`${name}${suffix}`]: value } });
      denied(await h.run(), `${name}-budget`);
      assert.equal(h.received.length, 0);
    }
  }
});

test('V-R03/06: shared slots include vectors and outstanding calls from an older window', async t => {
  const h = open(t);
  const hold = Promise.withResolvers();
  const a = h.run(lease(), text(), () => hold.promise);
  const b = h.run(lease('b', 'B'), vector(), () => hold.promise);
  assert.equal(h.gate.stats().active, 2);
  assert.equal(h.gate.stats().reserved, 3540);
  h.time += fixturePolicy.windowMs;
  denied(await h.run(lease('c', 'C', { worldInstanceId: 'elsewhere' })), 'shared-concurrency');
  assert.equal(h.gate.stats().unknown, 2);
  hold.resolve(reply(0));
  denied(await a, 'stale');
  denied(await b, 'stale');
  assert.equal(h.gate.stats().active, 0);
  assert.equal(h.gate.stats().spent, 2540);
  assert.ok((await h.run(lease('c', 'C'))).ok);
});

test('V-R04: authorization at reserve, pre-submit, receipt and dispatch', async t => {
  const h = open(t);
  h.allowed = false;
  denied(await h.run(), 'unauthorized');
  h.allowed = true;
  denied(await h.run({ ...lease(), expiresAt: h.time }), 'unauthorized');
  h.afterCommit = () => { h.allowed = false; };
  denied(await h.run(), 'stale');
  assert.equal(h.received.length, 0);
  assert.equal(h.gate.stats().released, 1);
  assert.equal(h.gate.stats().attempts, 0);
  h.afterCommit = undefined;
  h.allowed = true;
  const hold = Promise.withResolvers();
  const c = { ...lease(), expiresAt: 2000 };
  const pending = h.run(c, text('next'), () => hold.promise);
  const { id } = h.last();
  h.allowed = false;
  h.time = 2001;
  hold.resolve(reply(20));
  denied(await pending, 'stale');
  assert.equal(h.gate.stats().spent, 2140);
  assert.equal(h.gate.valid({ ...c, attemptId: id }), false);
  h.allowed = true;
  denied(await h.run(lease(), text('next')), 'duplicate');
});

test('V-R04/05: only latest admitted successful text on this exact lease can dispatch', async t => {
  const h = open(t);
  const r = await h.run();
  const c = { ...lease(), attemptId: r.attemptId };
  assert.ok(h.tx(() => h.gate.valid(c)));
  for (const field of Object.keys(c)) assert.equal(h.gate.valid({ ...c, [field]: 'other' }), false, field);
  h.allowed = false;
  assert.equal(h.gate.valid(c), false);
  h.allowed = true;
  const v = await h.run(lease(), vector());
  assert.ok(v.ok && h.gate.valid(c));
  assert.equal(h.gate.valid({ ...c, attemptId: v.attemptId }), false);
  const hold = Promise.withResolvers();
  const pending = h.run(lease(), text('continue', 2), () => hold.promise);
  assert.equal(h.gate.valid(c), false);
  hold.resolve(reply());
  const next = await pending;
  assert.ok(next.ok && h.gate.valid({ ...c, attemptId: next.attemptId }));
  assert.equal(h.gate.valid(c), false);
  h.time = c.expiresAt;
  assert.equal(h.gate.valid({ ...c, attemptId: next.attemptId }), false);
});

test('V-R05/06: 3 text + 1 vector = 9620; two tasks share 6 submissions costing 13160', async t => {
  const h = open(t);
  denied(await h.run(lease(), text('jump', 2)), 'round-limit');
  for (const q of [text(), text('retry'), vector()]) assert.ok((await h.run(lease(), q)).ok);
  denied(await h.run(lease(), text('extra')), 'round-limit');
  denied(await h.run(lease(), { ...vector(), key: 'v2' }), 'attempt-limit');
  assert.ok((await h.run(lease(), text('continue', 2))).ok);
  denied(await h.run(lease(), text('again', 2)), 'attempt-limit');
  denied(await h.run(lease(), text('extra', 3)), 'invalid');
  assert.equal(h.gate.stats().spent, 9620);
  const b = lease('b', 'B');
  assert.ok((await h.run(b, vector())).ok);
  assert.ok((await h.run(b, text())).ok);
  denied(await h.run(b, text('more', 2, 'x')), 'world-budget');
  denied(await h.run(lease('c', 'C', { worldInstanceId: 'another' }), vector()), 'shared-budget');
  assert.equal(h.received.length, 6);
  assert.equal(h.gate.stats().confirmed, 6);
  assert.equal(h.gate.stats().spent, 13160);
});

test('root attempts, task, root deadline and host high water survive restarts and window changes', async t => {
  const path = file(t), policy = { ...fixturePolicy, windowMs: 500, rootAttempts: 2 };
  const h = open(t, { path, policy });
  assert.ok((await h.run()).ok);
  h.db.close();
  const b = open(t, { path, policy, time: 1500 });
  const child = lease('child', 'B', { rootEventId: lease().rootEventId });
  assert.ok((await b.run(child)).ok);
  denied(await b.run(lease(), text('more')), 'root-budget');
  denied(await b.run(lease(), text()), 'duplicate');
  b.db.close();
  const again = open(t, { path, policy, time: 1000 });
  denied(await again.run(lease('fresh')), 'unauthorized');
  again.time = 1000 + policy.rootMs;
  denied(await again.run(child, text('late')), 'root-invalid');
  assert.equal(again.received.length, 0);
  assert.equal(again.gate.stats().spent, 6080);
});

for (const [gap, sent, spent, reserved] of [
  ['reserved', 0, 0, 0], ['possible', 0, 0, 3040], ['metered', 1, 2140, 0],
]) {
  test(`V-R09: crash after durable ${gap}; reopen three times without resubmission`, async t => {
    const path = file(t), h = open(t, { path });
    h.afterCommit = () => { if (h.last()?.state === gap) throw Error('crash'); };
    denied(await h.run(lease(), text(), async e => { h.received.push(e); return reply(20); }), 'storage');
    assert.equal(h.last().state, gap);
    assert.equal(h.received.length, sent);
    const { id, deadline } = h.last();
    h.db.close();
    for (let i = 0; i < 3; i++) {
      const peer = open(t, { path, time: deadline + i });
      const s = peer.gate.stats();
      assert.equal(s.reserved, reserved);
      assert.equal(s.spent, spent);
      assert.equal(s.settled, sent);
      assert.equal(s.unknown, +(gap === 'possible'));
      assert.equal(s.released, +(gap === 'reserved'));
      assert.equal(peer.gate.valid({ ...lease(), attemptId: id }), false);
      denied(await peer.run(), 'duplicate');
      if (gap === 'possible') denied(await peer.run(lease(), text('retry')), 'task-concurrency');
      assert.equal(peer.received.length, 0);
      peer.db.close();
    }
  });
}

test('V-R09: substitute receives then disconnects; frozen despite new lease, key or window', async t => {
  const path = file(t), h = open(t, { path });
  denied(await h.run(lease(), text(), async e => { h.received.push(e); throw Error('lost'); }), 'unknown');
  assert.equal(h.received.length, 1);
  h.db.close();
  const peer = open(t, { path, time: fixturePolicy.windowMs + 1 });
  denied(await peer.run({ ...lease(), leaseId: 'new' }, text('new')), 'root-invalid');
  assert.equal(peer.gate.stats().reserved, 3040);
  assert.equal(peer.gate.stats().unknown, 1);
  assert.equal(peer.gate.stats().confirmed, 0);
  assert.equal(peer.received.length, 0);
});

test('timeout aborts once and a late trusted meter settles without dispatch rights', async t => {
  const h = open(t, { policy: { ...fixturePolicy, timeoutMs: 10 } });
  const hold = Promise.withResolvers();
  denied(await h.run(lease(), text(), e => { h.received.push(e); return hold.promise; }), 'unknown');
  const [env] = h.received;
  assert.ok(env.signal.aborted);
  assert.equal(h.gate.stats().reserved, 3040);
  denied(await h.run(lease(), text('retry')), 'task-concurrency');
  hold.resolve(reply(10));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.gate.stats().spent, 2090);
  assert.equal(h.gate.stats().reserved, 0);
  assert.equal(h.gate.valid({ ...lease(), attemptId: env.attemptId }), false);
  assert.equal(h.received.length, 1);
});

test('untrusted metering quarantines the only synthetic route persistently', async t => {
  for (const bad of [reply(201), reply(-1), reply(0.5), { value: 'missing' }, { ...reply(), reasoningUnits: 1 }]) {
    const path = file(t), h = open(t, { path });
    denied(await h.run(lease(), text(), async () => bad), 'meter-violation');
    h.db.close();
    const peer = open(t, { path });
    denied(await peer.run(lease('other'), vector()), 'disabled');
    assert.equal(peer.gate.stats().quarantined, 1);
    assert.equal(peer.gate.stats().reserved, 3040);
    assert.equal(peer.received.length, 0);
  }
});

test('V-R04: revocation during possible-send commit prevents the known unsent call', async t => {
  const h = open(t);
  h.afterCommit = () => { if (h.last()?.state === 'possible') h.allowed = false; };
  denied(await h.run(), 'stale');
  assert.equal(h.received.length, 0);
  assert.equal(h.gate.stats().released, 1);
  assert.equal(h.gate.stats().reserved, 0);
});

test('V-R05: SDK fixture overrides and a root deadline shorter than the lease', async t => {
  const policy = { ...fixturePolicy, textBytes: 8192, outputUnits: 512, rounds: 3,
    taskBudget: 60000, rootBudget: 60000, personaBudget: 60000, worldBudget: 60000, sharedBudget: 60000 };
  const h = open(t, { policy });
  let last;
  for (let i = 1; i <= 3; i++) {
    last = await h.run(lease(), text(`decision:${i}`, i, 'w'.repeat(8192)));
    assert.ok(last.ok);
  }
  assert.equal(h.gate.stats().spent, 3 * (8192 * 2 + 512 * 5 + 40));
  const c = { ...lease(), attemptId: last.attemptId };
  assert.ok(h.gate.valid(c));
  h.time += policy.rootMs;
  assert.equal(h.gate.valid(c), false);
});
