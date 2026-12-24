import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openCore } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { openTown } from '../src/town.mjs';
import { fixturePolicy } from '../src/gate.mjs';
import { previewEcologyUpgrade } from '../src/town-upgrade.mjs';
import { ensureEnvironmentTables, enableEnvironment, isEnvironmentEnabled, seedPlaceEnvironment, evaluateEntityWetness } from '../src/environment-rules.mjs';
import { ensureWorldSources } from '../src/world-agent.mjs';
import { bionicCatalogVersion } from '../src/tool-catalog.mjs';
import { sdk, world as seaside, card } from './ab-fixture.mjs';

function localTick(year, month, day, hour, minute = 0) {
  return Math.floor(new Date(year, month - 1, day, hour, minute, 0, 0).getTime() / 1000);
}

function setupCoreWithEcology(t, { tick = localTick(2026, 6, 1, 10, 0), enabled = true, seedKey = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-eco-rt-'));
  const file = join(dir, 'core.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const store = openStore({ file, projectId: 'proj-eco', worldInstanceId: 'seaside-town-1', clock: () => 1000 });
  const core = openCore({ store, projectId: 'proj-eco', worldInstanceId: 'seaside-town-1', policy: fixturePolicy });
  t.after(() => core.close());

  core.advance(tick);
  core.register({ personaId: 'pa', profile: '亚托莉', tools: ['observe', 'move', 'read'] });
  core.seed({ ...seaside, actors: [{ personaId: 'pa', name: '亚托莉', placeId: 'square' }] });

  if (enabled) {
    store.tx(() => {
      ensureEnvironmentTables(store.db);
      seedPlaceEnvironment(store.db, seaside.places, { overwrite: true });
      enableEnvironment(store.db, tick);
      ensureWorldSources(store.db, [
        {
          sourceId: 'seaside-weather-front',
          kind: 'weather_front',
          allowedKinds: ['clear', 'cloudy', 'rain'],
          scopePlaceId: null,
          validFrom: 0,
          validUntil: 4102444800,
          allowSpawn: false,
        },
        {
          sourceId: 'seaside-beach-tide',
          kind: 'tide',
          allowedKinds: ['tide_drop', 'spawn_item'],
          scopePlaceId: 'beach',
          validFrom: 0,
          validUntil: 4102444800,
          allowSpawn: true,
        },
      ]);
      if (seedKey) {
        store.db.prepare('UPDATE world_agent_seed SET ref_key=? WHERE singleton=1').run(seedKey);
      }
    });
    core.advance(tick);
  }

  return { store, db: store.db, core };
}

test('core.runWorldAgent: zero-arg and { mode: "deterministic" } produce 0 gate_attempt, replay cleanly, and settle proposals/effects/facts', async t => {
  const startTick = localTick(2026, 6, 1, 10, 0);

  // 1. Disabled worldAgent returns CAPABILITY_UNAVAILABLE with 0 gate_attempt
  const off = setupCoreWithEcology(t, { tick: startTick, enabled: false });
  assert.equal(off.core.worldAgent.isEnabled(), false);
  const offOpp = off.core.worldAgent.createOpportunity({
    opportunityId: 'opp-off',
    naturalKey: 'nk-off',
    reasonClass: 'ambient',
    scopePlaceId: 'square',
    allowedKinds: ['clear', 'cloudy', 'rain'],
    submitWindow: { startAt: startTick, endAt: startTick + 14400, timeZone: 'UTC' },
    effectiveWindow: { startAt: startTick, endAt: startTick + 14400, timeZone: 'UTC' },
  });
  assert.deepEqual(await off.core.runWorldAgent(offOpp.opportunityId), { outcome: 'CAPABILITY_UNAVAILABLE' });
  assert.deepEqual(await off.core.runWorldAgent(offOpp.opportunityId, { mode: 'deterministic' }), { outcome: 'CAPABILITY_UNAVAILABLE' });
  assert.equal(off.db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);

  // 2. Enabled dynamically via isEnvironmentEnabled(db): zero-arg & { mode: 'deterministic' }
  const fixedKey = Buffer.alloc(32, 0x42);
  const a = setupCoreWithEcology(t, { tick: startTick, enabled: true, seedKey: fixedKey });
  const b = setupCoreWithEcology(t, { tick: startTick, enabled: true, seedKey: fixedKey });
  assert.equal(a.core.worldAgent.isEnabled(), true);

  let proposedResult = null;
  let noProposalResult = null;
  for (let i = 0; i < 24; i++) {
    const cur = startTick + i * 18000;
    a.core.advance(cur);
    b.core.advance(cur);
    const spec = {
      opportunityId: `opp-det-${i}`,
      naturalKey: `nk-det-${i}`,
      reasonClass: 'ambient',
      scopePlaceId: i % 2 === 0 ? 'square' : 'beach',
      allowedKinds: i % 2 === 0 ? ['clear', 'cloudy', 'rain'] : ['clear', 'cloudy', 'rain', 'tide_drop', 'spawn_item'],
      submitWindow: { startAt: cur, endAt: cur + 14400, timeZone: 'UTC' },
      effectiveWindow: { startAt: cur, endAt: cur + 14400, timeZone: 'UTC' },
    };
    const oppA = a.core.worldAgent.createOpportunity(spec);
    const oppB = b.core.worldAgent.createOpportunity(spec);

    // Run zero-arg on A, { mode: 'deterministic' } on B -> identical deterministic output
    const resA = await a.core.runWorldAgent(oppA.opportunityId);
    const resB = await b.core.runWorldAgent(oppB.opportunityId, { mode: 'deterministic' });
    assert.equal(resA.outcome, resB.outcome);
    assert.equal(resA.proposed, resB.proposed);
    assert.equal(resA.choice, resB.choice);
    assert.equal(resA.kind, resB.kind);

    if (resA.proposed && !proposedResult) proposedResult = { ...resA, cur };
    if (resA.outcome === 'no_proposal' && !noProposalResult) noProposalResult = { ...resA, cur };

    // Activate scheduled edge if any, then replay on resolved opportunity -> idle, zero duplicate proposals
    a.core.advance(cur);
    b.core.advance(cur);
    assert.deepEqual(await a.core.runWorldAgent(oppA.opportunityId), { outcome: 'idle', proposed: false });
    a.core.drain();
    b.core.drain();
  }

  assert.ok(proposedResult, 'expected at least one deterministic proposal');
  assert.ok(noProposalResult, 'expected at least one deterministic no_proposal');
  assert.equal(a.db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
  assert.equal(b.db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);

  // Verify world_proposals -> environment_effects -> facts -> inbox full chain
  const prop = a.db.prepare('SELECT * FROM world_proposals WHERE proposalId=?').get(proposedResult.proposalId);
  assert.equal(prop.status, 'accepted');
  const eff = a.db.prepare('SELECT * FROM environment_effects WHERE effectId=?').get(proposedResult.effectId);
  assert.ok(['scheduled', 'active', 'ended'].includes(eff.state));
  const appliedFact = a.db.prepare('SELECT * FROM facts WHERE eventId=?').get(eff.appliedEventId);
  assert.equal(appliedFact.kind, 'environment.applied');

  // Verify core.advance syncs solar lights at night -> day
  const nightTick = startTick + 24 * 18000;
  const dNight = new Date(nightTick * 1000);
  dNight.setHours(21, 0, 0, 0);
  const tNight = Math.floor(dNight.getTime() / 1000) + 86400;
  a.core.advance(tNight);
  assert.equal(a.db.prepare("SELECT lit FROM mat_lights WHERE place='terrace'").get().lit, 0);
  assert.equal(a.db.prepare("SELECT lit FROM mat_lights WHERE place='beach'").get().lit, 0);
  assert.equal(a.db.prepare("SELECT lit FROM mat_lights WHERE place='square'").get().lit, 1);
  assert.equal(a.db.prepare("SELECT lit FROM mat_lights WHERE place='bedroom'").get().lit, 1);

  const tNextDay = tNight + 12 * 3600; // 09:00 next morning
  a.core.advance(tNextDay);
  assert.equal(a.db.prepare("SELECT lit FROM mat_lights WHERE place='square'").get().lit, 1);
  assert.equal(a.db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
});

test('openTown: ecologyApproval enables environment & worldAgent persistently across restarts and rejects stale approval', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-town-eco-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'town.sqlite');
  const projectId = 'proj-town-eco';
  const worldInstanceId = 'seaside-town-1';
  const ms = localTick(2026, 6, 1, 12, 0) * 1000;

  let api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    clock: () => ms, authorized: () => true,
  });
  const st0 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.notEqual(st0.world.environment?.enabled, true);
  await api.handle({
    method: 'POST', path: '/town/create',
    headers: { 'content-type': 'application/json' },
    body: { requestId: randomUUID(), version: st0.version, id: 'aa', name: '甲', address: '朋友', profile: '海边少女', training: '', avatar: '' },
  });
  await api.close();

  const raw = new DatabaseSync(file);
  let approval;
  try {
    raw.exec('BEGIN IMMEDIATE');
    const preview = previewEcologyUpgrade({ db: raw, projectId, worldInstanceId });
    raw.exec('COMMIT');
    assert.equal(preview.status, 'ready');
    approval = preview.approval;
    assert.equal(isEnvironmentEnabled(raw), false);
  } finally {
    raw.close();
  }

  // Wrong approval fails closed with STALE_UPGRADE
  assert.throws(() => openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    ecologyApproval: '0'.repeat(64),
    clock: () => ms, authorized: () => true,
  }), /STALE_UPGRADE/);

  // Valid ecologyApproval enables environment & persists
  api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    ecologyApproval: approval,
    clock: () => ms, authorized: () => true,
  });
  const st1 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(st1.fault, false);
  assert.equal(st1.world.environment?.enabled, true);
  await api.close();

  // Reopen without passing ecologyApproval -> still persistently enabled
  api = openTown({
    file, projectId, worldInstanceId, world: seaside, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    clock: () => ms, authorized: () => true,
  });
  const st2 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(st2.fault, false);
  assert.equal(st2.world.environment?.enabled, true);
  await api.close();

  const checkDb = new DatabaseSync(file);
  try {
    assert.equal(isEnvironmentEnabled(checkDb), true);
    assert.equal(checkDb.prepare("SELECT feature FROM town_feature_upgrades WHERE feature='seaside-r13-ecology'").get().feature, 'seaside-r13-ecology');
  } finally {
    checkDb.close();
  }
});

test('R13-06 runtime: 7-day offline fast-forward + town.pulse(true) never backfills past buckets, 0 gate_attempt, deterministic lights/weather/wetness', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-eco-7d-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'town.sqlite');
  const projectId = 'proj-7d';
  const worldInstanceId = 'seaside-town-1';
  let tick = localTick(2026, 6, 1, 10, 0);
  const hostMs = tick * 1000;
  let modelCalls = 0;

  const baseConfig = {
    file,
    projectId,
    worldInstanceId,
    world: seaside,
    card,
    sdk,
    automatic: false,
    bodyRule: 2,
    catalogVersion: bionicCatalogVersion,
    clock: () => hostMs,
    worldClock: () => tick,
    authorized: () => true,
    generate: async () => { modelCalls++; return { inputUnits: 1, outputUnits: 1, value: [sdk.assistantText('')] }; },
  };

  let api = openTown(baseConfig);
  const st0 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  await api.handle({
    method: 'POST', path: '/town/create',
    headers: { 'content-type': 'application/json' },
    body: { requestId: randomUUID(), version: st0.version, id: 'aa', name: '甲', address: '朋友', profile: '海边少女', training: '', avatar: '' },
  });
  await api.close();

  const db = new DatabaseSync(file);
  t.after(() => db.close());
  const preview = (() => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const p = previewEcologyUpgrade({ db, projectId, worldInstanceId });
      db.exec('COMMIT');
      return p;
    } catch (e) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw e;
    }
  })();

  api = openTown({ ...baseConfig, ecologyApproval: preview.approval });
  t.after(() => api.close());

  const attemptsBefore = db.prepare('SELECT count(*) n FROM gate_attempt').get().n;
  const bucket0 = Math.floor(tick / 14400);

  // Two pulses in initial bucket cover both square weather and beach tide opportunities
  await api.pulse(true);
  await api.pulse(true);
  const oppsAfterBoot = db.prepare('SELECT naturalKey, state, resolution FROM world_opportunities ORDER BY naturalKey').all();
  assert.equal(oppsAfterBoot.length, 2);
  assert.deepEqual(oppsAfterBoot.map(o => o.naturalKey), [`auto:tide:${bucket0}`, `auto:weather:${bucket0}`]);
  assert.ok(oppsAfterBoot.every(o => o.state === 'resolved'));
  assert.equal(db.prepare('SELECT count(*) n FROM gate_attempt').get().n, attemptsBefore);

  // Third pulse in same bucket is idempotent no-op
  await api.pulse(true);
  assert.equal(db.prepare('SELECT count(*) n FROM world_opportunities').get().n, 2);

  // Inject an outdoor rain span during the 7-day offline window so we also verify wetness & drying settlement
  const rainStart = tick + 86400;
  const rainEnd = rainStart + 7200; // 2 hours of rain -> +800 wetness -> wet
  db.exec('BEGIN IMMEDIATE');
  db.prepare(`INSERT INTO world_weather_spans(spanId, kind, startAt, endAt, intensity, sourceEffectId) VALUES(?,?,?,?,?,?)`)
    .run('offline-rain-1', 'rain', rainStart, rainEnd, 100, null);
  db.exec('COMMIT');

  const bench = db.prepare("SELECT * FROM world_entities WHERE id='terrace-bench'").get();
  assert.equal(evaluateEntityWetness(db, bench, rainEnd).surfaceState, 'wet');

  // Fast-forward 7 days (to 21:00 night on day 8) and pulse(true)
  tick = localTick(2026, 6, 8, 21, 0);
  const bucketDay8 = Math.floor(tick / 14400);
  assert.ok(bucketDay8 - bucket0 >= 40);

  await api.pulse(true);
  await api.pulse(true);

  // Must NOT backfill the ~40 missed buckets! Only initial bucket (2) + day 8 current bucket (2) = 4 max!
  const allOpps = db.prepare('SELECT naturalKey, state FROM world_opportunities ORDER BY naturalKey').all();
  assert.equal(allOpps.length, 4);
  assert.deepEqual(
    allOpps.map(o => o.naturalKey),
    [`auto:tide:${bucket0}`, `auto:tide:${bucketDay8}`, `auto:weather:${bucket0}`, `auto:weather:${bucketDay8}`].sort(),
  );

  // Zero LLM gate_attempt increment
  assert.equal(db.prepare('SELECT count(*) n FROM gate_attempt').get().n, attemptsBefore);
  assert.equal(modelCalls, 0);

  // Deterministic lights at 21:00 night & bench dried after 6+ days
  assert.equal(db.prepare("SELECT lit FROM mat_lights WHERE place='terrace'").get().lit, 0);
  assert.equal(db.prepare("SELECT lit FROM mat_lights WHERE place='beach'").get().lit, 0);
  assert.equal(db.prepare("SELECT lit FROM mat_lights WHERE place='square'").get().lit, 1);
  assert.equal(db.prepare("SELECT lit FROM mat_lights WHERE place='bedroom'").get().lit, 1);
  assert.equal(evaluateEntityWetness(db, bench, tick).surfaceState, 'dry');

  const stDay8 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(stDay8.fault, false);
  assert.equal(stDay8.world.environment?.enabled, true);
  assert.equal(stDay8.world.environment?.phase, 'night');
});

test('service.mjs: parses seaside-r13-ecology approval and matches plugin version 0.6.10', () => {
  const pkg = JSON.parse(readFileSync('plugin/package.json', 'utf8'));
  assert.equal(pkg.version, '0.6.10');
  const svcSource = readFileSync('plugin/workbenches/ema-friends/lib/service.mjs', 'utf8');
  assert.match(svcSource, /approved\('seaside-r13-ecology'\)/);
  assert.match(svcSource, /ecologyApproval:\s*ecology\?\.approval/);
});
