import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openCore } from '../src/core.mjs';
import { delivery } from '../src/delivery.mjs';
import { fixturePolicy } from '../src/gate.mjs';
import { material } from '../src/material.mjs';
import { runtime } from '../src/runtime.mjs';
import { openStore } from '../src/store.mjs';
import { createWorldAgent } from '../src/world-agent.mjs';
import { createWorld } from '../src/world.mjs';

// G09 · P06/P09 · I08/I10 · S-DET. Synthetic kernel calls only. The core
// stays disabled for new proposals, including on each restart.
const window = (startAt, endAt) => ({ startAt, endAt, timeZone: 'UTC' });
const opportunity = (id, end = 110) => ({ opportunityId: id, naturalKey: id, reasonClass: 'facility',
  scopePlaceId: 'room', allowedKinds: ['blackout'], submitWindow: window(90, end), effectiveWindow: window(180, 300) });

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'g09-environment-'));
  const f = { host: 1000 };
  const options = { file: join(dir, 'test.sqlite'), worldInstanceId: 'g09', projectId: 'fixture', clock: () => f.host };
  function open(target = f) {
    const store = openStore(options);
    const core = openCore({ ...options, store, policy: fixturePolicy });
    assert.equal(core.worldAgent.isEnabled(), false);
    const { db, tx } = store;
    const one = (sql, ...args) => db.prepare(sql).get(...args);
    const clock = () => one('SELECT tick FROM world_clock').tick;
    const people = runtime(store);
    const shared = { ...store, clock, person: people.person, scopeOf: people.scopeOf };
    const { publish } = delivery(shared);
    const body = material({ ...shared, publish });
    const agent = createWorldAgent({ ...shared, body, publish, enabled: true });
    const world = createWorld({ ...shared, body, publish, worldAgent: agent,
      authorize: c => c.subjectKind === 'world_agent' || people.authorize(c) });
    // Preserve the core's outer transaction, including its clock write.
    const settle = (tick, beforeCommit) => tx(() => {
      if (tick < clock()) throw Error('WORLD_TIME_ROLLBACK');
      db.prepare('UPDATE world_clock SET tick=?').run(tick);
      const result = agent.advance(tick);
      beforeCommit?.(result);
      return result;
    });
    const advance = tick => agent.withAdvance(tick, () => settle(tick));
    Object.assign(target, { core, db, one, clock, agent, people, world, settle, advance });
  }
  t.after(() => { f.core?.close(); rmSync(dir, { recursive: true, force: true }); });
  f.peer = () => {
    const peer = {};
    open(peer);
    return peer;
  };
  f.reopen = () => { f.core.close(); open(); };
  open();
  f.core.advance(100);
  f.core.register({ personaId: 'a', profile: 'reader', tools: ['read'] });
  f.core.seed({ places: [{ id: 'room', name: '书房' }], actors: [{ personaId: 'a', name: '甲', placeId: 'room' }],
    items: [{ id: 'book', kind: 'book', name: '书', placeId: 'room', pages: ['一', '二', '三', '四'] }],
    sources: [{ sourceId: 'grid', kind: 'maintenance', allowedKinds: ['blackout'], scopePlaceId: 'room', validFrom: 0, validUntil: 500 }] });
  return f;
}

function outage(f) {
  const id = 'grid-work';
  f.agent.createOpportunity(opportunity(id));
  const { leaseId } = f.agent.leaseOpportunity(id);
  const context = { subjectKind: 'world_agent', worldInstanceId: 'g09', turnId: 'grid-turn', rootEventId: id,
    leaseId, runtimeGeneration: 1, permissionVersion: 1, attemptId: 'synthetic', expiresAt: 30000 };
  const { opportunity: target, sources } = f.agent.publicContext(id, context);
  const result = f.world.dispatch(context, { name: 'proposeEvent', callId: 'cut', args: {
    opportunityRef: target.opportunityRef, kind: 'blackout', scopeRef: target.scopeRef, sourceRef: sources[0].sourceRef,
    effectiveWindow: window(180, 300), recoveryRef: target.recoveryRef } });
  assert.equal(result.outcome, 'committed');
}

function reader(f) {
  f.core.consume(f.core.signal({ personaId: 'a', sourceId: 'read', contentRef: 'fixture', deadline: 500000 }));
  const c = { ...f.people.claim('a'), attemptId: 'synthetic' };
  const { itemRef } = f.world.snapshot(c).items[0];
  return callId => f.world.dispatch(c, { callId, name: 'read', args: { itemRef } });
}

const expired = f => f.one("SELECT count(*) n FROM world_opportunities WHERE resolution='expired'").n;

test('G09 · 120 mixed expiries drain in 32/32/32/24/0 without delaying physical edges or creating attempts', t => {
  const f = fixture(t);
  outage(f);
  for (let i = 0; i < 120; i++) {
    const id = `job-${String(i).padStart(3, '0')}`;
    f.agent.createOpportunity(opportunity(id, 180));
    if (i % 2) assert.equal(f.agent.leaseOpportunity(id).state, 'leased');
  }
  f.agent.createOpportunity(opportunity('later', 181));
  f.core.advance(179);
  assert.equal(expired(f), 0);
  const counts = [];
  for (let i = 0; i < 5; i++) {
    const before = expired(f);
    const result = f.core.advance(180);
    assert.equal(result.environment.activated, i === 0 ? 1 : 0);
    assert.equal(f.one('SELECT lit FROM mat_lights').lit, 0);
    if (!i) {
      assert.equal(f.agent.opportunityOf('job-031').resolution, 'expired');
      assert.equal(f.agent.opportunityOf('job-032').state, 'pending');
      assert.equal(f.agent.leaseOpportunity('job-032'), null);
      assert.equal(f.agent.resolveNoProposal('job-119', f.agent.opportunityOf('job-119').leaseId), false);
    }
    counts.push(expired(f) - before);
    f.reopen();
  }
  assert.deepEqual(counts, [32, 32, 32, 24, 0]);
  assert.equal(f.agent.opportunityOf('later').state, 'pending');
  assert.equal(f.one('SELECT count(*) n FROM world_proposals').n, 1);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM world_agent_turns').n, 0);
});

function breakEnd(f) {
  f.db.function('fail_end', () => ++f.writes);
  f.db.exec(`CREATE TEMP TRIGGER fault AFTER INSERT ON facts WHEN NEW.kind='environment.expired' AND fail_end()>0
    BEGIN SELECT RAISE(ABORT,'injected end failure'); END`);
}

function assertRolledBack(f, facts) {
  assert.equal(f.clock(), 100);
  assert.equal(expired(f), 0);
  assert.equal(f.one('SELECT state FROM environment_effects').state, 'scheduled');
  assert.equal(f.one('SELECT lit FROM mat_lights').lit, 1);
  assert.equal(f.one('SELECT count(*) n FROM mat_environment').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM mat_cursors').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM facts').n, facts);
  assert.equal(f.one('SELECT count(*) n FROM outbox').n, facts);
  assert.deepEqual(f.core.life({ personaId: 'a' }), { status: 'pending' });
}

test('G09 · failed second edge rolls back clock, expiry, pages and facts, then retries the original interval once', t => {
  const f = fixture(t);
  outage(f);
  f.agent.createOpportunity(opportunity('expired'));
  assert.equal(reader(f)('start').outcome, 'accepted');
  f.writes = 0;
  breakEnd(f);
  assert.throws(() => f.advance(350), /injected end failure/);
  assertRolledBack(f, 2);
  f.reopen();
  assertRolledBack(f, 2);
  assert.equal(f.advance(175).pending, true);
  assert.equal(f.clock(), 100);
  assert.deepEqual(f.advance(350), { activated: 1, expired: 1 });
  assert.equal(expired(f), 1);
  assert.deepEqual(Object.values(f.one('SELECT status,since,progress,reasonCode FROM mat_activities')),
    ['paused', 180, 1, 'TOO_DARK']);
  assert.equal(f.one('SELECT progress FROM mat_cursors').progress, 1);
  assert.equal(f.one('SELECT count(*) n FROM environment_advance').n, 0);
  assert.equal(f.core.advance(350).activities, 0);
  assert.equal(f.one('SELECT count(*) n FROM mat_environment').n, 2);
});

test('G09 · after three failures across reopens an unresolved blackout denies even a previously valid read', async t => {
  const f = fixture(t);
  outage(f);
  const read = reader(f);
  f.writes = 0;
  for (let n = 1; n <= 3; n++) {
    breakEnd(f);
    assert.throws(() => f.advance(350 + n), /injected end failure/);
    f.reopen();
    assertRolledBack(f, 1);
    assert.equal(f.one('SELECT attempts FROM environment_advance').attempts, n);
    if (n === 2) {
      f.host = 0;
      assert.equal(f.advance(400).pending, true);
      f.host = 3000;
    }
  }
  f.host += 10000;
  for (let i = 0; i < 3; i++) {
    f.reopen();
    assert.equal(f.advance(500 + i).reasonCode, 'NEEDS_ATTENTION');
    assertRolledBack(f, 1);
    assert.equal(read(`late-${i}`).visible.reasonCode, 'NOT_AVAILABLE');
    assert.deepEqual(await f.core.run('a'), { outcome: 'idle', pending: true });
  }
  assert.equal(f.writes, 3);
  assert.equal(f.one('SELECT count(*) n FROM mat_activities').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n, 0);
});

test('G09 · one broken expiry rolls back the batch, yields to an outage and stops after three tries', t => {
  const f = fixture(t);
  outage(f);
  for (const key of ['a', 'b', 'c']) f.agent.createOpportunity(opportunity(key));
  let writes = 0;
  function inject() {
    f.db.function('fail_expiry', () => ++writes);
    f.db.exec(`CREATE TEMP TRIGGER broken BEFORE UPDATE OF resolution ON world_opportunities
      WHEN NEW.opportunityId='b' AND fail_expiry()>0 BEGIN SELECT RAISE(ABORT,'broken expiry'); END`);
  }
  inject();
  assert.throws(() => f.advance(180), /broken expiry/);
  assertRolledBack(f, 1);
  assert.equal(f.advance(180).activated, 1);
  assert.equal(f.one('SELECT lit FROM mat_lights').lit, 0);
  assert.equal(f.advance(180).activated, 0);
  assert.equal(f.agent.opportunityOf('c').resolution, 'expired');
  f.advance(180);
  assert.equal(expired(f), 2);
  assert.equal(writes, 1);
  for (const host of [2000, 4000]) {
    f.reopen();
    f.host = host;
    inject();
    assert.throws(() => f.advance(180), /broken expiry/);
  }
  f.reopen();
  inject();
  f.host = 50000;
  assert.equal(f.advance(300).expired, 1);
  f.advance(400);
  assert.equal(f.agent.leaseOpportunity('b'), null);
  assert.equal(writes, 3);
  assert.deepEqual(Object.values(f.one('SELECT attempts,state FROM world_expiry_failures')), [3, 'NEEDS_ATTENTION']);
  assert.equal(f.agent.backlogged(), false);
  assert.equal(f.one('SELECT lit FROM mat_lights').lit, 1);
});

test('G09 · a second writer can take over an expired reservation and the stale writer cannot replay it', t => {
  const f = fixture(t);
  outage(f);
  const peer = f.peer();
  try {
    assert.throws(() => f.agent.withAdvance(350, () => {
      assert.equal(peer.advance(350).pending, true);
      assert.equal(peer.clock(), 100);
      assert.equal(peer.one('SELECT attempts FROM environment_advance').attempts, 1);
      f.host += 30000;
      assert.deepEqual(peer.advance(350), { activated: 1, expired: 1 });
      return f.settle(350);
    }), /EXPIRED_STAGE_LEASE/);
    assert.equal(f.clock(), 350);
    assert.equal(f.one('SELECT count(*) n FROM mat_environment').n, 2);
    assert.equal(f.one('SELECT count(*) n FROM facts').n, 3);
    assert.equal(f.agent.backlogged(), false);
  } finally { peer.core.close(); }
});

test('G09 · rollback after settlement but before outer commit preserves the attempt across restart', t => {
  const f = fixture(t);
  outage(f);
  for (let n = 1; n <= 3; n++) {
    assert.throws(() => f.agent.withAdvance(350, () => f.settle(350, result => {
      assert.deepEqual(result, { activated: 1, expired: 1 });
      assert.equal(f.clock(), 350);
      assert.equal(f.one('SELECT state FROM environment_effects').state, 'ended');
      throw Error('injected outer rollback');
    })), /injected outer rollback/);
    f.reopen();
    assertRolledBack(f, 1);
    assert.equal(f.one('SELECT attempts FROM environment_advance').attempts, n);
    f.host += 60000;
  }
  assert.equal(f.advance(400).reasonCode, 'NEEDS_ATTENTION');
  assertRolledBack(f, 1);
});
