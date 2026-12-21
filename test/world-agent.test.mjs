import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { material } from '../src/material.mjs';
import { planning } from '../src/planning.mjs';
import { cognition } from '../src/cognition.mjs';
import { createWorld } from '../src/world.mjs';
import { createSocial } from '../src/social.mjs';
import { createWorldAgent } from '../src/world-agent.mjs';

const worldInstanceId = 'wi-vw-1';
const win = (startAt, endAt) => ({ startAt, endAt, timeZone: 'UTC' });
const call = (callId, name, args = {}) => ({ callId, name, args });

function fixture(t, { file = false, enabled = true, tick = 10000 } = {}) {
  let path = ':memory:';
  if (file) {
    const dir = mkdtempSync(join(tmpdir(), 'ema-wa-'));
    path = join(dir, 'wa.sqlite');
    t.after(() => rmSync(dir, { recursive: true, force: true }));
  }
  const f = { host: 100, tick, path, enabled };
  const open = () => {
    const store = openStore({ file: path, projectId: 'proj-vw-1', worldInstanceId, clock: () => f.host });
    const people = runtime(store);
    const clock = () => f.tick;
    const shared = { ...store, clock, person: people.person };
    const memory = cognition(shared);
    const events = delivery(shared);
    const published = [];
    const publish = (e, views) => {
      assert.equal(store.db.isTransaction, true);
      published.push({ e, views });
      events.publish(e, views);
    };
    const body = material({ ...shared, publish });
    const plans = planning({ ...shared, publish });
    const social = createSocial({ ...shared, body, publish });
    const worldAgent = createWorldAgent({ ...shared, body, publish, enabled: f.enabled });
    const world = createWorld({
      ...shared, body, plans, memory, social, worldAgent,
      authorize: c => c.subjectKind === 'world_agent' || !!people.person(c.personaId)?.enabled,
      publish,
    });
    Object.assign(f, { ...store, people, memory, events, body, plans, social, worldAgent, world, published });
  };
  open();
  t.after(() => f.close());

  f.people.register({
    personaId: 'pa',
    profile: '亚托莉',
    tools: ['observe', 'read', 'eat', 'drink', 'controlActivity', 'move', 'say'],
  });
  const pages = Array.from({ length: 120 }, (_, i) => `第${i + 1}段内容`);
  f.world.seed({
    places: [
      { id: 'study', name: '书房', neighbors: ['hall'], lit: true, isPrivate: false },
      { id: 'hall', name: '大厅', neighbors: ['study'], lit: true, isPrivate: false },
      { id: 'bedroom', name: '卧室', neighbors: ['hall'], lit: true, isPrivate: true },
    ],
    actors: [{ personaId: 'pa', name: '亚托莉', placeId: 'study' }],
    items: [
      { id: 'book-1', name: '纸书', placeId: 'study', kind: 'book', pages, contentRevision: 7 },
      { id: 'food-1', name: '饼干', placeId: 'study', kind: 'food', portions: 2 },
    ],
    sources: [
      {
        sourceId: 'facility-maint-17',
        kind: 'facility_maintenance',
        allowedKinds: ['blackout'],
        scopePlaceId: 'study',
        validFrom: 10200,
        validUntil: 13000,
        allowSpawn: false,
      },
    ],
  });

  let seq = 0;
  f.personaCtx = (personaId = 'pa', n = 1) => ({
    worldInstanceId,
    subjectKind: 'persona',
    subjectId: personaId,
    personaId,
    turnId: `turn-${personaId}-${n}`,
    rootEventId: `root-${personaId}-${n}`,
    runtimeGeneration: 1,
    permissionVersion: 1,
    leaseId: `lease-${personaId}-${n}`,
    attemptId: `attempt-${++seq}`,
    expiresAt: 100000,
  });
  f.agentCtx = (leaseId = 'wa-lease-1', n = 1) => ({
    worldInstanceId,
    subjectKind: 'world_agent',
    subjectId: 'world-agent',
    turnId: `wa-turn-${n}`,
    rootEventId: `wa-root-${n}`,
    runtimeGeneration: 1,
    permissionVersion: 1,
    leaseId,
    attemptId: `wa-attempt-${++seq}`,
    expiresAt: 100000,
  });
  f.reopen = (nextEnabled = f.enabled) => {
    f.enabled = nextEnabled;
    f.close();
    open();
  };
  return f;
}

test('V-W15: default enabled=false rejects proposeEvent with zero effects and zero state writes', t => {
  const f = fixture(t, { enabled: false, tick: 11960 });
  assert.equal(f.worldAgent.isEnabled(), false);
  const opp = f.worldAgent.createOpportunity({
    opportunityId: 'opp-off',
    naturalKey: 'nk-off',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11900, 11990),
    effectiveWindow: win(12000, 12300),
  });
  assert.equal(f.worldAgent.leaseOpportunity(opp.opportunityId), null);
  const pub = f.worldAgent.publicContext(opp.opportunityId);
  const res = f.world.dispatch(f.agentCtx(), call('off-1', 'proposeEvent', {
    opportunityRef: pub.opportunity.opportunityRef,
    kind: 'blackout',
    sourceRef: pub.sources[0].sourceRef,
    scopeRef: pub.opportunity.scopeRef,
    effectiveWindow: win(12000, 12300),
    recoveryRef: pub.opportunity.recoveryRef,
  }));
  assert.deepEqual(res.visible, { status: 'rejected', reasonCode: 'CAPABILITY_UNAVAILABLE' });
  assert.equal(res.receiptId, null);
  assert.equal(f.db.prepare('SELECT count(*) n FROM world_calls').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM world_proposals').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM environment_effects').get().n, 0);
  assert.equal(f.published.length, 0);
});

test('strict subject isolation: persona cannot call proposeEvent; world_agent cannot call persona tools', t => {
  const f = fixture(t, { enabled: true, tick: 11960 });
  const pCtx = f.personaCtx();
  const aCtx = f.agentCtx();

  const opp = f.worldAgent.createOpportunity({
    opportunityId: 'opp-iso',
    naturalKey: 'nk-iso',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11900, 11990),
    effectiveWindow: win(12000, 12300),
  });
  const pub = f.worldAgent.publicContext(opp.opportunityId, aCtx);

  const personaPropose = f.world.dispatch(pCtx, call('bad-1', 'proposeEvent', {
    opportunityRef: pub.opportunity.opportunityRef,
    kind: 'blackout',
    sourceRef: pub.sources[0].sourceRef,
    scopeRef: pub.opportunity.scopeRef,
    effectiveWindow: win(12000, 12300),
    recoveryRef: pub.opportunity.recoveryRef,
  }));
  assert.deepEqual(personaPropose.visible, { status: 'rejected', reasonCode: 'FORBIDDEN' });

  for (const [name, args] of [
    ['observe', {}],
    ['say', { text: '伪装发言' }],
    ['move', { destinationRef: 'hall' }],
    ['read', { itemRef: 'book-1' }],
  ]) {
    const waPersonaCall = f.world.dispatch(aCtx, call(`bad-${name}`, name, args));
    assert.deepEqual(waPersonaCall.visible, { status: 'rejected', reasonCode: 'FORBIDDEN' });
  }
  assert.deepEqual(f.world.snapshot(aCtx), { status: 'rejected', reasonCode: 'FORBIDDEN' });
  assert.equal(f.published.length, 0);
});

test('V-W15: P1 blackout lifecycle, idempotent replay, reading pause, consumption preserved, P2/P3 rejected', t => {
  const f = fixture(t, { file: true, enabled: true, tick: 11820 });
  const a = f.personaCtx('pa', 1);

  // Consumption before the outage must survive both light transitions.
  const food = f.world.snapshot(a).items.find(i => i.name === '饼干');
  const ate = f.world.dispatch(a, call('eat-1', 'eat', { itemRef: food.itemRef }));
  assert.equal(ate.outcome, 'committed');
  assert.equal(ate.visible.portions, 1);

  // Start reading book-1 at 11820 -> 12000 is 180s = 3 full pages
  const snap = f.world.snapshot(a);
  const book = snap.items.find(i => i.name === '纸书');
  const readRes = f.world.dispatch(a, call('read-1', 'read', { itemRef: book.itemRef }));
  assert.equal(readRes.outcome, 'accepted');

  // Create P1 (valid), P2 (will expire), P3 (wrong scope / insufficient source)
  const opp1 = f.worldAgent.createOpportunity({
    opportunityId: 'opp-p1',
    naturalKey: 'nk-p1',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11900, 11990),
    effectiveWindow: win(12000, 12300),
  });
  const opp2 = f.worldAgent.createOpportunity({
    opportunityId: 'opp-p2',
    naturalKey: 'nk-p2',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11800, 11900),
    effectiveWindow: win(12000, 12300),
  });
  const opp3 = f.worldAgent.createOpportunity({
    opportunityId: 'opp-p3',
    naturalKey: 'nk-p3',
    reasonClass: 'facility',
    scopePlaceId: 'hall',
    allowedKinds: ['blackout', 'plan'],
    submitWindow: win(11900, 11990),
    effectiveWindow: win(12000, 12300),
  });

  f.tick = 11960;
  const leased1 = f.worldAgent.leaseOpportunity(opp1.opportunityId, { leaseId: 'wa-lease-p1' });
  assert.equal(leased1.state, 'leased');
  const wa1 = f.agentCtx('wa-lease-p1', 1);
  const pub1 = f.worldAgent.publicContext(opp1.opportunityId, wa1);

  const p1Call = call('p1-call', 'proposeEvent', {
    opportunityRef: pub1.opportunity.opportunityRef,
    kind: 'blackout',
    sourceRef: pub1.sources[0].sourceRef,
    scopeRef: pub1.opportunity.scopeRef,
    effectiveWindow: win(12000, 12300),
    recoveryRef: pub1.opportunity.recoveryRef,
  });

  // P1 commits once; scheduled only, light still ON at 11960
  const r1 = f.world.dispatch(wa1, p1Call);
  assert.equal(r1.outcome, 'committed');
  assert.equal(r1.visible.stage, 'scheduled');
  assert.equal(f.body.snapshot(a).lit, true);
  assert.equal(f.worldAgent.effectOf(r1.effectId).state, 'scheduled');

  // Same key replay returns exact original receipt; same key different payload returns CONFLICT
  const r1Replay = f.world.dispatch(wa1, p1Call);
  assert.equal(r1Replay.replayed, true);
  assert.equal(r1Replay.receiptId, r1.receiptId);
  assert.equal(r1Replay.effectId, r1.effectId);
  const r1Conflict = f.world.dispatch(wa1, call('p1-call', 'proposeEvent', {
    ...p1Call.args,
    effectiveWindow: win(12000, 12200),
  }));
  assert.deepEqual(r1Conflict.visible, { status: 'rejected', reasonCode: 'CONFLICT' });

  // P2: expired submitWindow -> rejected, zero environment events
  const pub2 = f.worldAgent.publicContext(opp2.opportunityId, f.agentCtx('wa-lease-p2', 2));
  const r2 = f.world.dispatch(f.agentCtx('wa-lease-p2', 2), call('p2-call', 'proposeEvent', {
    opportunityRef: pub2.opportunity.opportunityRef,
    kind: 'blackout',
    sourceRef: pub2.sources[0].sourceRef,
    scopeRef: pub2.opportunity.scopeRef,
    effectiveWindow: win(12000, 12300),
    recoveryRef: pub2.opportunity.recoveryRef,
  }));
  assert.equal(r2.outcome, 'rejected');

  // P3: facility-maint-17 only allows study, not hall, and 'plan' is forbidden -> rejected, zero environment events
  const wa3 = f.agentCtx('wa-lease-p3', 3);
  const pub3 = f.worldAgent.publicContext(opp3.opportunityId, wa3);
  const r3a = f.world.dispatch(wa3, call('p3-scope', 'proposeEvent', {
    opportunityRef: pub3.opportunity.opportunityRef,
    kind: 'blackout',
    sourceRef: pub3.sources[0].sourceRef,
    scopeRef: pub3.opportunity.scopeRef,
    effectiveWindow: win(12000, 12300),
    recoveryRef: pub3.opportunity.recoveryRef,
  }));
  assert.equal(r3a.visible.reasonCode, 'FORBIDDEN');
  const r3b = f.world.dispatch(wa3, call('p3-plan', 'proposeEvent', {
    opportunityRef: pub3.opportunity.opportunityRef,
    kind: 'plan',
    sourceRef: pub3.sources[0].sourceRef,
    scopeRef: pub3.opportunity.scopeRef,
    effectiveWindow: win(12000, 12300),
    recoveryRef: pub3.opportunity.recoveryRef,
  }));
  assert.equal(r3b.visible.reasonCode, 'FORBIDDEN');
  assert.equal(f.db.prepare('SELECT count(*) n FROM world_proposals').get().n, 1);

  // Advance to 12000: blackout activates -> lamp off -> reading pauses at page 3 with TOO_DARK
  f.tick = 12000;
  const adv1 = f.worldAgent.advance(12000);
  assert.deepEqual(adv1, { activated: 1, expired: 0 });
  assert.equal(f.body.snapshot(a).lit, false);
  const actDuring = f.body.snapshot(a).activity;
  assert.equal(actDuring.status, 'paused');
  assert.equal(actDuring.progress, 3);
  assert.equal(actDuring.reasonCode, 'TOO_DARK');

  f.tick = 12100;
  assert.deepEqual(f.world.snapshot(a).items, []);
  assert.equal(f.world.dispatch(a, call('eat-2', 'eat', {itemRef:food.itemRef})).outcome, 'rejected');

  // Reopen before expiry and advance to 12300: independent environment.expired event,
  // light restored ON, consumption NOT reversed, paused reading NOT auto-resumed!
  f.reopen();
  f.tick = 12300;
  const adv2 = f.worldAgent.advance(12300);
  assert.deepEqual(adv2, { activated: 0, expired: 1 });
  assert.deepEqual(f.worldAgent.advance(12300), { activated: 0, expired: 0 }); // idempotent
  assert.equal(f.body.snapshot(a).lit, true);
  assert.equal(f.body.snapshot(a).activity.status, 'paused'); // NEVER auto-resumed
  assert.equal(f.body.snapshot(a).activity.progress, 3);
  assert.equal(f.db.prepare("SELECT portions FROM entity_consumables WHERE entityId='food-1'").get().portions, 1); // NOT reversed

  const envFacts = f.db.prepare("SELECT f.kind, o.payload FROM facts f JOIN outbox o USING(eventId) WHERE f.kind LIKE 'environment.%' ORDER BY f.seq").all().map(r => [r.kind, JSON.parse(r.payload).stage ?? JSON.parse(r.payload).status]);
  assert.deepEqual(envFacts, [
    ['environment.applied', 'scheduled'],
    ['environment.applied', 'active'],
    ['environment.expired', 'ended'],
  ]);
});

test('V-W16: no_proposal persists across restart, strict publicContext privacy allowlist, no sourceless spawn', t => {
  const f = fixture(t, { file: true, enabled: true, tick: 10000 });

  // Seed sensitive private records in letters, intentions, appointments, experiences, cognition_history
  f.tx(() => {
    f.db.exec(`
      CREATE TABLE IF NOT EXISTS letters(id TEXT PRIMARY KEY, text TEXT NOT NULL);
      INSERT INTO letters VALUES('secret-letter-1', 'C3_PRIVATE_LETTER_SECRET');
    `);
    f.db.prepare('INSERT INTO intentions(intentId,personaId,permissionVersion,text,revision,active,receiptId) VALUES(?,?,?,?,1,1,?)')
      .run('intent-secret', 'pa', 1, 'HIDDEN_INTENT_SECRET', 'r-int');
    f.db.prepare('INSERT INTO calendars VALUES(?,?,1)').run('pa', 'plan-secret');
    f.db.prepare('INSERT INTO appointments VALUES(?,?,?,?,?,?,?,?,?,?,1,1)')
      .run('appt-secret', 'plan-secret', 1, 20000, 21000, 'scheduled',
        JSON.stringify({ kind: 'reminder', label: 'HIDDEN_APPT_SECRET' }), 'turn-pa-1', 'root-pa-1', 'r-appt');
  });

  // Branch N: opportunity resolved with no_proposal -> zero world events, restart does NOT re-ask
  const oppN = f.worldAgent.createOpportunity({
    opportunityId: 'opp-n',
    naturalKey: 'nk-blank',
    reasonClass: 'ambient',
    scopePlaceId: 'hall',
    allowedKinds: ['rain', 'spawn_item'],
    submitWindow: win(10000, 10500),
    effectiveWindow: win(10600, 11000),
  });
  const leasedN = f.worldAgent.leaseOpportunity(oppN.opportunityId, { leaseId: 'lease-n' });
  assert.equal(f.worldAgent.resolveNoProposal(leasedN.opportunityId, 'lease-n'), true);
  assert.equal(f.published.length, 0);

  f.reopen();
  const sameOpp = f.worldAgent.createOpportunity({
    naturalKey: 'nk-blank',
    reasonClass: 'ambient',
    scopePlaceId: 'hall',
    allowedKinds: ['rain', 'spawn_item'],
    submitWindow: win(10000, 10500),
    effectiveWindow: win(10600, 11000),
  });
  assert.equal(sameOpp.opportunityId, 'opp-n');
  assert.equal(sameOpp.state, 'resolved');
  assert.equal(sameOpp.resolution, 'no_proposal');
  assert.equal(f.worldAgent.leaseOpportunity('opp-n'), null);

  // Branch L: publicContext allowlist excludes private places, raw IDs, body values, letters, intents, appointments
  f.worldAgent.registerSource({
    sourceId: 'ambient-weather-1',
    kind: 'weather_front',
    allowedKinds: ['rain', 'spawn_item'],
    scopePlaceId: 'hall',
    validFrom: 10500,
    validUntil: 12000,
    allowSpawn: false,
  });
  const oppL = f.worldAgent.createOpportunity({
    opportunityId: 'opp-l',
    naturalKey: 'nk-l',
    reasonClass: 'ambient',
    scopePlaceId: 'hall',
    allowedKinds: ['rain', 'spawn_item'],
    submitWindow: win(10000, 10500),
    effectiveWindow: win(10600, 11000),
  });
  const pub = f.worldAgent.publicContext(oppL.opportunityId);
  assert.deepEqual(Object.keys(pub).sort(), ['opportunity', 'places', 'recentEvents', 'sources', 'worldTime']);
  assert.deepEqual(pub.places.map(p => p.name), ['大厅', '书房']); // '卧室' (isPrivate: true) is excluded!
  const serialized = JSON.stringify(pub);
  assert.doesNotMatch(serialized, /C3_PRIVATE_LETTER_SECRET|HIDDEN_INTENT_SECRET|HIDDEN_APPT_SECRET|卧室|1800|\bpa\b|opp-l|ambient-weather-1|study|hall/);

  // Also verify private scope opportunity returns null publicContext
  const oppPriv = f.worldAgent.createOpportunity({
    opportunityId: 'opp-priv',
    naturalKey: 'nk-priv',
    reasonClass: 'ambient',
    scopePlaceId: 'bedroom',
    allowedKinds: ['rain'],
    submitWindow: win(10000, 10500),
    effectiveWindow: win(10600, 11000),
  });
  assert.equal(f.worldAgent.publicContext(oppPriv.opportunityId), null);

  // Branch R: sourceless item/place spawn rejected (allowSpawn=false) + unknown sourceRef rejected
  const weatherSource = pub.sources.find(s => s.kind === 'weather_front');
  const waCtx = f.agentCtx('lease-r', 9);
  const spawnAttempt = f.world.dispatch(waCtx, call('r-spawn', 'proposeEvent', {
    opportunityRef: pub.opportunity.opportunityRef,
    kind: 'spawn_item',
    sourceRef: weatherSource.sourceRef,
    scopeRef: pub.opportunity.scopeRef,
    effectiveWindow: win(10600, 10800),
    recoveryRef: pub.opportunity.recoveryRef,
  }));
  assert.deepEqual(spawnAttempt.visible, { status: 'rejected', reasonCode: 'CAPABILITY_UNAVAILABLE' });

  const bogusSource = f.world.dispatch(waCtx, call('r-bogus', 'proposeEvent', {
    opportunityRef: pub.opportunity.opportunityRef,
    kind: 'rain',
    sourceRef: 'nonexistent-source',
    scopeRef: pub.opportunity.scopeRef,
    effectiveWindow: win(10600, 10800),
    recoveryRef: pub.opportunity.recoveryRef,
  }));
  assert.deepEqual(bogusSource.visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.equal(f.db.prepare('SELECT count(*) n FROM world_entities').get().n, 2);
  assert.equal(f.published.length, 0);
});

test('world-agent rejects past backfill, out-of-intersection windows, overlapping conflicts, and advances when reopened disabled', t => {
  const f = fixture(t, { file: true, enabled: true, tick: 11960 });
  const opp = f.worldAgent.createOpportunity({
    opportunityId: 'opp-edge',
    naturalKey: 'nk-edge',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11900, 12100),
    effectiveWindow: win(11950, 12500),
  });
  const wa = f.agentCtx('lease-edge', 1);
  const pub = f.worldAgent.publicContext(opp.opportunityId, wa);
  const base = {
    opportunityRef: pub.opportunity.opportunityRef,
    kind: 'blackout',
    sourceRef: pub.sources[0].sourceRef,
    scopeRef: pub.opportunity.scopeRef,
    recoveryRef: pub.opportunity.recoveryRef,
  };

  // Backfill past (startAt=11955 < clock=11960) -> rejected
  assert.equal(f.world.dispatch(wa, call('past', 'proposeEvent', { ...base, effectiveWindow: win(11955, 12300) })).visible.reasonCode, 'INVALID_ARGUMENT');
  // Outside source.validFrom (10200) / opp.effectiveEnd (12500) -> rejected
  assert.equal(f.world.dispatch(wa, call('over', 'proposeEvent', { ...base, effectiveWindow: win(12200, 12600) })).visible.reasonCode, 'INVALID_ARGUMENT');

  // Valid proposal [12000, 12300) succeeds
  const ok = f.world.dispatch(wa, call('ok', 'proposeEvent', { ...base, effectiveWindow: win(12000, 12300) }));
  assert.equal(ok.outcome, 'committed');

  // Second opportunity overlapping [12100, 12400) on same place/kind -> CONFLICT
  const opp2 = f.worldAgent.createOpportunity({
    opportunityId: 'opp-overlap',
    naturalKey: 'nk-overlap',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11900, 12100),
    effectiveWindow: win(12000, 12500),
  });
  const wa2 = f.agentCtx('lease-overlap', 2);
  const pub2 = f.worldAgent.publicContext(opp2.opportunityId, wa2);
  const overlap = f.world.dispatch(wa2, call('overlap', 'proposeEvent', {
    opportunityRef: pub2.opportunity.opportunityRef,
    kind: 'blackout',
    sourceRef: pub2.sources[0].sourceRef,
    scopeRef: pub2.opportunity.scopeRef,
    effectiveWindow: win(12100, 12400),
    recoveryRef: pub2.opportunity.recoveryRef,
  }));
  assert.deepEqual(overlap.visible, { status: 'rejected', reasonCode: 'CONFLICT' });

  // Reopen with enabled=false: new proposals are blocked, but existing committed effect still advances & expires deterministically
  f.reopen(false);
  f.tick = 12000;
  assert.deepEqual(f.worldAgent.advance(12000), { activated: 1, expired: 0 });
  assert.equal(f.body.snapshot(f.personaCtx()).lit, false);
  f.tick = 12300;
  assert.deepEqual(f.worldAgent.advance(12300), { activated: 0, expired: 1 });
  assert.equal(f.body.snapshot(f.personaCtx()).lit, true);
});

test('M-3: leaseOpportunity before submitStart returns null without consuming attempts; non-blackout rejects/never triggers restore_light; empty place passes delivery', t => {
  const f = fixture(t, { enabled: true, tick: 11800 });

  // 1. Before submitStart (11800 < 11900) -> null and attempts stays 0
  const opp = f.worldAgent.createOpportunity({
    opportunityId: 'opp-early',
    naturalKey: 'nk-early',
    reasonClass: 'facility',
    scopePlaceId: 'hall',
    allowedKinds: ['noise', 'rain'],
    submitWindow: win(11900, 12100),
    effectiveWindow: win(12200, 12500),
  });
  for (let i = 0; i < 5; i++) {
    assert.equal(f.worldAgent.leaseOpportunity(opp.opportunityId), null);
  }
  const stillPending = f.worldAgent.opportunityOf(opp.opportunityId);
  assert.equal(stillPending.state, 'pending');
  assert.equal(stillPending.attempts, 0);
  assert.equal(stillPending.leaseId, null);

  // Inside submitWindow -> leases cleanly with attempts=1
  f.tick = 11950;
  const leased = f.worldAgent.leaseOpportunity(opp.opportunityId, { leaseId: 'wa-lease-early' });
  assert.equal(leased.state, 'leased');
  assert.equal(leased.attempts, 1);

  // 2. Non-blackout proposal with restore_light recovery -> rejected with NOT_AVAILABLE, zero DB proposals/effects
  f.worldAgent.registerSource({
    sourceId: 'hall-noise-src',
    kind: 'street_works',
    allowedKinds: ['noise', 'rain'],
    scopePlaceId: 'hall',
    validFrom: 11900,
    validUntil: 13000,
    allowSpawn: false,
  });
  const wa = f.agentCtx('wa-lease-early', 10);
  const pub = f.worldAgent.publicContext(opp.opportunityId, wa);
  const noiseSrc = pub.sources.find(src => src.kind === 'street_works');
  const restoreLightOpt = pub.opportunity.recoveryOptions.find(o => o.kind === 'restore_light');
  const badRecovery = f.world.dispatch(wa, call('bad-rec', 'proposeEvent', {
    opportunityRef: pub.opportunity.opportunityRef,
    kind: 'noise',
    sourceRef: noiseSrc.sourceRef,
    scopeRef: pub.opportunity.scopeRef,
    effectiveWindow: win(12200, 12400),
    recoveryRef: restoreLightOpt.recoveryRef,
  }));
  assert.deepEqual(badRecovery.visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.equal(f.db.prepare('SELECT count(*) n FROM world_proposals').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM environment_effects').get().n, 0);
  assert.equal(f.published.length, 0);

  // 3. Valid non-blackout proposal in empty place 'hall' -> views=[] goes through events.publish(e, []), never toggles light
  const revertOpt = pub.opportunity.recoveryOptions.find(o => o.kind === 'revert_effect');
  const okNoise = f.world.dispatch(wa, call('ok-noise', 'proposeEvent', {
    opportunityRef: pub.opportunity.opportunityRef,
    kind: 'noise',
    sourceRef: noiseSrc.sourceRef,
    scopeRef: pub.opportunity.scopeRef,
    effectiveWindow: win(12200, 12400),
    recoveryRef: revertOpt.recoveryRef,
  }));
  assert.equal(okNoise.outcome, 'committed');

  f.tick = 12200;
  assert.deepEqual(f.worldAgent.advance(12200), { activated: 1, expired: 0 });
  assert.equal(f.db.prepare("SELECT lit FROM mat_lights WHERE place='hall'").get().lit, 1);

  f.tick = 12400;
  assert.deepEqual(f.worldAgent.advance(12400), { activated: 0, expired: 1 });
  assert.equal(f.db.prepare("SELECT lit FROM mat_lights WHERE place='hall'").get().lit, 1);
  // Empty place produced 3 public environment facts with 0 outbox rows
  assert.equal(f.db.prepare("SELECT count(*) n FROM facts WHERE kind LIKE 'environment.%'").get().n, 3);
  assert.equal(f.db.prepare('SELECT count(*) n FROM outbox').get().n, 0);
});

test('M-2: advance(12500) across [12000, 12300) blackout settles reading strictly at 12000, pauses without auto-resume, and rolls back atomically on publish failure', t => {
  const f = fixture(t, { file: true, enabled: true, tick: 11800 });
  const opp = f.worldAgent.createOpportunity({
    opportunityId: 'opp-span',
    naturalKey: 'nk-span',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11700, 11900),
    effectiveWindow: win(11950, 12500),
  });
  const leased = f.worldAgent.leaseOpportunity(opp.opportunityId, { leaseId: 'wa-lease-span' });
  assert.equal(leased.state, 'leased');
  const wa = f.agentCtx('wa-lease-span', 1);
  const pub = f.worldAgent.publicContext(opp.opportunityId, wa);
  const proposed = f.world.dispatch(wa, call('prop-span', 'proposeEvent', {
    opportunityRef: pub.opportunity.opportunityRef,
    kind: 'blackout',
    sourceRef: pub.sources[0].sourceRef,
    scopeRef: pub.opportunity.scopeRef,
    effectiveWindow: win(12000, 12300),
    recoveryRef: pub.opportunity.recoveryRef,
  }));
  assert.equal(proposed.outcome, 'committed');

  // At 11900, pa starts reading (page 1 due at 11960, page 2 due at 12020 inside blackout!)
  f.tick = 11900;
  const a = f.personaCtx('pa', 1);
  const book = f.world.snapshot(a).items.find(i => i.name === '纸书');
  assert.equal(f.world.dispatch(a, call('read-span', 'read', { itemRef: book.itemRef })).outcome, 'accepted');

  // Atomicity check: inject a publication failure on active environment.applied -> everything rolls back together
  f.tick = 12500;
  const failingWorldAgent = createWorldAgent({
    db: f.db, tx: f.tx, clock: () => f.tick, now: f.now, worldInstanceId, body: f.body, enabled: true,
    publish: e => {
      if (e.type === 'environment.applied' && e.visible?.status === 'active') throw new Error('injected publish failure');
    },
  });
  assert.throws(() => failingWorldAgent.advance(12500), /injected publish failure/);
  assert.equal(f.db.prepare("SELECT lit FROM mat_lights WHERE place='study'").get().lit, 1);
  assert.equal(f.db.prepare("SELECT status, progress FROM mat_activities WHERE personaId='pa'").get().status, 'active');
  assert.equal(f.db.prepare("SELECT status, progress FROM mat_activities WHERE personaId='pa'").get().progress, 0);
  assert.equal(f.worldAgent.effectOf(proposed.effectId).state, 'scheduled');
  assert.equal(f.db.prepare("SELECT count(*) n FROM mat_environment WHERE sourceId LIKE 'env:apply:%'").get().n, 0);

  // Reopen after outage and advance directly to 12500 spanning [12000, 12300)
  f.reopen();
  f.tick = 12500;
  const adv = f.worldAgent.advance(12500);
  assert.deepEqual(adv, { activated: 1, expired: 1 });

  // Reading settled ONLY up to eff.startAt (12000): page 1 (11960) earned, page 2 (12020) NOT earned, paused at 12000
  const snap = f.body.snapshot(a);
  assert.equal(snap.lit, true);
  assert.equal(snap.activity.status, 'paused');
  assert.equal(snap.activity.progress, 1);
  assert.equal(snap.activity.reasonCode, 'TOO_DARK');

  const actRow = f.db.prepare("SELECT since, status, progress FROM mat_activities WHERE personaId='pa'").get();
  assert.equal(actRow.since, 12000);
  assert.equal(actRow.status, 'paused');
  assert.equal(actRow.progress, 1);

  const pausedFact = f.db.prepare("SELECT fact FROM mat_effects WHERE activityId IS NOT NULL ORDER BY rowid DESC LIMIT 1").get();
  assert.equal(JSON.parse(pausedFact.fact).occurredAt, 12000);
  assert.equal(JSON.parse(pausedFact.fact).type, 'activity.paused');

  // After recovery (light is back ON at 12300), body.advance() does NOT auto-resume reading
  assert.equal(f.body.advance(), 0);
  assert.equal(f.body.snapshot(a).activity.status, 'paused');
  assert.equal(f.body.snapshot(a).activity.progress, 1);
});

function scheduleBlackout(f, n, start, end) {
  const id = `power-${n}`, leaseId = `lease-${n}`, window = win(start, end);
  f.worldAgent.createOpportunity({ opportunityId: id, naturalKey: id, reasonClass: 'facility',
    scopePlaceId: 'study', allowedKinds: ['blackout'], submitWindow: win(11900, 11990), effectiveWindow: window });
  f.worldAgent.leaseOpportunity(id, { leaseId });
  const ctx = f.agentCtx(leaseId, n);
  const { opportunity, sources } = f.worldAgent.publicContext(id, ctx);
  const result = f.world.dispatch(ctx, call(id, 'proposeEvent', { opportunityRef: opportunity.opportunityRef,
    kind: 'blackout', sourceRef: sources[0].sourceRef, scopeRef: opportunity.scopeRef,
    effectiveWindow: window, recoveryRef: opportunity.recoveryRef }));
  assert.equal(result.outcome, 'committed');
  return result.effectId;
}

test('V-W15: adjacent outages settle in boundary order across a jump, restart and duplicate advance', t => {
  const f = fixture(t, { file: true, tick: 11960 });
  const first = scheduleBlackout(f, 1, 12000, 12300);
  const second = scheduleBlackout(f, 2, 12300, 12600);
  f.tick = 12400;
  assert.deepEqual(f.worldAgent.advance(), { activated: 2, expired: 1 });
  assert.equal(f.worldAgent.effectOf(first).state, 'ended');
  assert.equal(f.worldAgent.effectOf(second).state, 'active');
  assert.equal(f.body.snapshot(f.personaCtx()).lit, false);
  assert.deepEqual(f.published.filter(p => p.e.occurredAt >= 12000).map(p => [p.e.occurredAt, p.e.visible.status]),
    [[12000, 'active'], [12300, 'ended'], [12300, 'active']]);
  f.reopen(false);
  assert.deepEqual(f.worldAgent.advance(), { activated: 0, expired: 0 });
  assert.equal(f.body.snapshot(f.personaCtx()).lit, false);
  f.tick = 12600;
  assert.deepEqual(f.worldAgent.advance(), { activated: 0, expired: 1 });
  assert.equal(f.body.snapshot(f.personaCtx()).lit, true);
  assert.deepEqual(f.worldAgent.advance(), { activated: 0, expired: 0 });
});

test('V-W15: expiry preserves a previously dark place and subsequent switch choices during an outage', t => {
  for (const [before, change, expected] of [[false, null, false], [true, false, false], [false, true, true]]) {
    const f = fixture(t, { tick: 11960 });
    f.body.light('study', before, 'initial-switch');
    scheduleBlackout(f, 1, 12000, 12300);
    f.tick = 12000;
    f.worldAgent.advance();
    if (change !== null) f.body.light('study', change, 'manual-operation');
    assert.equal(f.body.snapshot(f.personaCtx()).lit, false);
    f.tick = 12300;
    f.worldAgent.advance();
    assert.equal(f.body.snapshot(f.personaCtx()).lit, expected);
    assert.equal(f.db.prepare('SELECT count(*) n FROM mat_blackouts').get().n, 0);
  }
});

test('V-W15: bounded catch-up never activates later outages before earlier expirations', t => {
  const f = fixture(t, { tick: 11960 });
  const a = f.personaCtx();
  const itemRef = f.world.snapshot(a).items.find(i => i.name === '纸书').itemRef;
  for (let i = 0; i < 18; i++) scheduleBlackout(f, i + 1, 12000 + 10 * i, 12010 + 10 * i);
  f.tick = 12175;
  assert.deepEqual(f.worldAgent.advance(), { activated: 16, expired: 16, pending: true });
  assert.equal(f.worldAgent.backlogged(), true);
  assert.equal(f.world.snapshot(a).status, 'rejected');
  assert.equal(f.world.dispatch(a, call('read-between-batches', 'read', { itemRef })).visible.reasonCode, 'NOT_AVAILABLE');
  assert.equal(f.db.prepare('SELECT count(*) n FROM mat_activities').get().n, 0);
  assert.deepEqual(f.worldAgent.advance(), { activated: 2, expired: 1 });
  assert.equal(f.body.snapshot(f.personaCtx()).lit, false);
  f.tick = 12180;
  assert.deepEqual(f.worldAgent.advance(), { activated: 0, expired: 1 });
  assert.equal(f.body.snapshot(f.personaCtx()).lit, true);
});

test('V-W15: a pre-upgrade active outage restores only a proven switch transition', t => {
  for (const initial of [true, false]) {
    const f = fixture(t, { tick: 11960 });
    f.body.light('study', initial, 'initial');
    const effectId = scheduleBlackout(f, 1, 12000, 12300);
    // Emulate the earlier layout using its original material log and no saved switch.
    f.tick = 12000;
    f.body.light('study', false, `env:apply:${effectId}`, f.tick);
    f.tx(() => f.db.prepare("UPDATE environment_effects SET state='active' WHERE effectId=?").run(effectId));
    f.tick = 12300;
    assert.deepEqual(f.worldAgent.advance(), { activated: 0, expired: 1 });
    assert.equal(f.body.snapshot(f.personaCtx()).lit, initial);
    assert.deepEqual(f.worldAgent.advance(), { activated: 0, expired: 0 });
  }
});
