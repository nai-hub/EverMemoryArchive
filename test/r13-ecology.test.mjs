import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { openTown } from '../src/town.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../src/store.mjs';
import { createGate } from '../src/gate.mjs';
import { runtime } from '../src/runtime.mjs';
import { cognition } from '../src/cognition.mjs';
import { delivery } from '../src/delivery.mjs';
import { planning } from '../src/planning.mjs';
import { material, syncEnvironmentLights } from '../src/material.mjs';
import { createSocial } from '../src/social.mjs';
import { createWorld } from '../src/world.mjs';
import { createWorldAgent, ensureWorldSources } from '../src/world-agent.mjs';
import { townWorld } from '../src/town-world.mjs';
import { previewEcologyUpgrade, applyEcologyUpgrade } from '../src/town-upgrade.mjs';
import {
  ensureEnvironmentTables, isEnvironmentEnabled, enableEnvironment, seedPlaceEnvironment,
  solarCycle, weatherAt, evaluatePlaceEnvironment, evaluateEntityWetness, sleepLightFactor,
} from '../src/environment-rules.mjs';
import { SPAWN_POOL, salienceTierOf } from '../src/item-catalog.mjs';
import { bionicCatalogVersion, bionicTownTools } from '../src/tool-catalog.mjs';
import { setup, tool, data, result, sdk, world as seaside } from './ab-fixture.mjs';

const repo = resolve(import.meta.dirname, '..');

function localTick(year, month, day, hour, minute = 0) {
  return Math.floor(new Date(year, month - 1, day, hour, minute, 0, 0).getTime() / 1000);
}

function enableEcologyOnFixture(f, atTick) {
  f.db.exec('BEGIN IMMEDIATE');
  try {
    ensureEnvironmentTables(f.db);
    seedPlaceEnvironment(f.db, seaside.places, { overwrite: true });
    enableEnvironment(f.db, atTick);
    ensureWorldSources(f.db, [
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
    syncEnvironmentLights(f.db, atTick);
    f.db.exec('COMMIT');
  } catch (err) {
    if (f.db.isTransaction) f.db.exec('ROLLBACK');
    throw err;
  }
}

function kernelFixture(t, { tick = localTick(2026, 6, 1, 10, 0), pageSize = 16 } = {}) {
  const worldInstanceId = 'seaside-town-1';
  const store = openStore({ file: ':memory:', projectId: 'demo', worldInstanceId, clock: () => 1000 });
  t.after(store.close);
  let at = tick;
  const clock = () => at;
  const people = runtime(store);
  createGate(store);
  const scopeOf = turnId => turnId?.startsWith('wa-') ? { sessionId: null, bindingVersion: 0, subjectKind: 'world_agent' } : { sessionId: null, bindingVersion: null };
  const shared = { ...store, clock, person: people.person, scopeOf };
  const memory = cognition(shared);
  const events = delivery({ ...shared, ingest: memory.ingest });
  const publish = (e, views) => { events.publish(e, views); return true; };
  const body = material({ ...shared, publish, bodyRule: 2 });
  const plans = planning({ ...shared, publish, rootAvailable: () => true });
  const social = createSocial({ ...shared, body, publish });
  const worldAgent = createWorldAgent({ ...shared, body, publish, enabled: true });
  const world = createWorld({
    ...shared, body, plans, memory, social, worldAgent, pageSize,
    authorize: c => c.subjectKind === 'world_agent' || !!people.person(c.personaId)?.enabled,
    publish,
  });

  store.tx(() => {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS world_clock(singleton INTEGER PRIMARY KEY CHECK(singleton=1),tick INTEGER NOT NULL) STRICT;
      INSERT OR REPLACE INTO world_clock VALUES(1, ${at});
      CREATE TABLE IF NOT EXISTS town_revision(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL) STRICT;
      INSERT OR REPLACE INTO town_revision VALUES(1, 1);
      CREATE TABLE IF NOT EXISTS town_people(id TEXT PRIMARY KEY,session TEXT UNIQUE NOT NULL,name TEXT NOT NULL,profile TEXT NOT NULL,avatar TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS town_sessions(id TEXT PRIMARY KEY,persona TEXT NOT NULL REFERENCES town_people(id)) STRICT;
      CREATE TABLE IF NOT EXISTS town_messages(seq INTEGER PRIMARY KEY AUTOINCREMENT,room TEXT NOT NULL,sender TEXT NOT NULL,text TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS town_moments(seq INTEGER PRIMARY KEY AUTOINCREMENT,personaId TEXT NOT NULL,text TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS town_builds(
        requestId TEXT PRIMARY KEY, payloadDigest TEXT NOT NULL, version INTEGER NOT NULL,
        receiptId TEXT NOT NULL UNIQUE, eventId TEXT NOT NULL UNIQUE, at INTEGER NOT NULL,
        source TEXT NOT NULL CHECK(source='I11'), objectId TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL, name TEXT NOT NULL, placeId TEXT NOT NULL REFERENCES world_places,
        region TEXT, texture INTEGER NOT NULL CHECK(texture IN (0,1)), portions INTEGER,
        template TEXT, capacity INTEGER, ruleVersion INTEGER NOT NULL DEFAULT 1) STRICT;
    `);
  });

  world.seed({ ...seaside, actors: [] });
  const tw = townWorld({ db: store.db, worldInstanceId, bodyRule: 2 });

  function addActor(personaId, name = personaId) {
    people.register({ personaId, profile: name, tools: bionicTownTools, catalogVersion: bionicCatalogVersion });
    store.tx(() => {
      store.db.prepare('INSERT INTO town_people VALUES(?,?,?,?,?,?,?)').run(personaId, `sess-${personaId}`, name, name, '', at, at);
      store.db.prepare('INSERT INTO town_sessions VALUES(?,?)').run(`sess-${personaId}`, personaId);
      tw.join(personaId);
    });
  }

  let seq = 0;
  const ctx = (personaId, n = 1) => ({
    worldInstanceId,
    subjectKind: 'persona',
    subjectId: personaId,
    personaId,
    turnId: `turn-${personaId}-${n}`,
    rootEventId: `root-${personaId}-${n}`,
    runtimeGeneration: 1,
    permissionVersion: 1,
    leaseId: `lease-${personaId}-${n}`,
    attemptId: `att-${++seq}`,
    expiresAt: 1_000_000,
    lifeV2: true,
    lifeV3: true,
    bionicMemory: true,
  });

  const agentCtx = (leaseId = 'wa-lease-1', n = 1) => ({
    worldInstanceId,
    subjectKind: 'world_agent',
    subjectId: 'world_agent',
    turnId: `wa-turn-${n}`,
    rootEventId: `wa-root-${n}`,
    runtimeGeneration: 1,
    permissionVersion: 1,
    leaseId,
    attemptId: `wa-att-${++seq}`,
    expiresAt: 1_000_000,
  });

  function setTick(nextTick) {
    at = nextTick;
    worldAgent.withAdvance(nextTick, () => store.tx(() => {
      store.db.prepare('UPDATE world_clock SET tick=?').run(nextTick);
      worldAgent.advance(nextTick);
    }));
    body.advance(nextTick, worldAgent.backlogged);
    events.drain();
  }

  function enableEcology() {
    store.tx(() => {
      const plan = previewEcologyUpgrade({ db: store.db, projectId: 'demo', worldInstanceId });
      assert.equal(plan.status, 'ready');
      applyEcologyUpgrade({ db: store.db, projectId: 'demo', worldInstanceId, approval: plan.approval });
    });
  }

  return {
    ...store,
    world,
    worldAgent,
    body,
    events,
    tw,
    addActor,
    ctx,
    agentCtx,
    setTick,
    enableEcology,
    tick: () => at,
    one: (sql, ...args) => store.db.prepare(sql).get(...args),
  };
}

test('R13-06 · 7-day unmanned fast-forward: deterministic solar/weather/wetness with zero LLM or story backfill', async t => {
  const startTick = localTick(2026, 6, 1, 6, 0); // 06:00 dawn
  let clock = startTick;
  const f = setup(t, { worldClock: () => clock });
  await f.add('pa');
  enableEcologyOnFixture(f, startTick);

  // Verify solarCycle across all 4 phases
  assert.deepEqual(solarCycle(localTick(2026, 6, 1, 5, 30)), { phase: 'dawn', naturalLit: true, lightLevel: 'dim' });
  assert.deepEqual(solarCycle(localTick(2026, 6, 1, 7, 30)), { phase: 'day', naturalLit: true, lightLevel: 'bright' });
  assert.deepEqual(solarCycle(localTick(2026, 6, 1, 17, 30)), { phase: 'dusk', naturalLit: true, lightLevel: 'dim' });
  assert.deepEqual(solarCycle(localTick(2026, 6, 1, 19, 30)), { phase: 'night', naturalLit: false, lightLevel: 'dark' });
  assert.deepEqual(solarCycle(localTick(2026, 6, 2, 3, 0)), { phase: 'night', naturalLit: false, lightLevel: 'dark' });

  // Fast-forward 7 days step-by-step across day/night boundaries with zero LLM calls
  for (let day = 0; day < 7; day++) {
    for (const [hh, mm, expectedPhase, expectedOutdoorLit] of [
      [6, 30, 'dawn', 1],
      [12, 0, 'day', 1],
      [18, 30, 'dusk', 1],
      [22, 0, 'night', 0],
    ]) {
      clock = localTick(2026, 6, 1 + day, hh, mm);
      f.wait(5);
      await f.pulse(false);
      assert.equal(solarCycle(clock).phase, expectedPhase);
      assert.equal(f.one("SELECT lit FROM mat_lights WHERE place='terrace'").lit, expectedOutdoorLit);
      assert.equal(f.one("SELECT lit FROM mat_lights WHERE place='bedroom'").lit, 1); // bedside-lamp is on
    }
  }

  assert.equal(f.requests.length, 0);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM town_moments').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM appointments').n, 0);
});

test('R13-07 · one window x one rain x one bench causal chain: SURFACE_WET, indoor/container shelter, drying recovery, rainAudible, lamp day/night', t => {
  const startTick = localTick(2026, 6, 1, 10, 0); // 10:00 bright day
  const f = kernelFixture(t, { tick: startTick });
  f.addActor('pa', '亚托莉');
  f.enableEcology();

  // Place a floor item outdoors on terrace & check kitchen/study items stay dry
  const cPa = f.ctx('pa');
  assert.equal(f.world.dispatch(cPa, {
    callId: 'take-bread', name: 'take',
    args: { itemRef: f.world.snapshot(cPa).items.find(i => i.name === '奶油面包').itemRef },
  }).outcome, 'committed');

  // Propose a 2-hour rain [10:00, 12:00) on terrace
  const opp = f.worldAgent.createOpportunity({
    opportunityId: 'opp-rain-1',
    naturalKey: 'nk-rain-1',
    reasonClass: 'ambient',
    scopePlaceId: 'terrace',
    allowedKinds: ['rain', 'cloudy', 'clear'],
    submitWindow: { startAt: startTick, endAt: startTick + 300, timeZone: 'UTC' },
    effectiveWindow: { startAt: startTick, endAt: startTick + 7200, timeZone: 'UTC' },
  });
  const wa = f.agentCtx('wa-lease-rain', 1);
  const pub = f.worldAgent.publicContext(opp.opportunityId, wa);
  const weatherSource = pub.sources.find(s => s.kind === 'weather_front');
  const propRes = f.world.dispatch(wa, {
    callId: 'prop-rain-1',
    name: 'proposeEvent',
    args: {
      opportunityRef: pub.opportunity.opportunityRef,
      kind: 'rain',
      sourceRef: weatherSource.sourceRef,
      scopeRef: pub.opportunity.scopeRef,
      effectiveWindow: { startAt: startTick, endAt: startTick + 7200, timeZone: 'UTC' },
      recoveryRef: pub.opportunity.recoveryOptions.find(r => r.kind === 'revert_effect').recoveryRef,
    },
  });
  assert.equal(propRes.visible.status, 'committed');

  // Activate rain at 10:00
  f.setTick(startTick);
  assert.equal(weatherAt(f.db, startTick), 'rain');

  // In study without an open window: rainAudible is false
  const studySceneClosed = f.world.snapshot(cPa);
  assert.equal(studySceneClosed.weather, 'rain');
  assert.equal(studySceneClosed.rainAudible, undefined);

  // Build a window (panel) in study via I11, still closed -> rainAudible false; then open it -> rainAudible true!
  const tw = f.tw;
  f.tx(() => {
    tw.build({ requestId: 'req-study-win', version: 1, kind: 'item', name: '书房北窗', placeId: 'study', template: 'panel' });
  });
  const cPa2 = f.ctx('pa', 2);
  const winItem = f.world.snapshot(cPa2).items.find(i => i.name === '书房北窗');
  assert.equal(f.world.snapshot(cPa2).rainAudible, undefined);
  assert.equal(f.world.dispatch(cPa2, { callId: 'open-win', name: 'open', args: { targetRef: winItem.itemRef } }).outcome, 'committed');
  assert.equal(f.world.snapshot(f.ctx('pa', 3)).rainAudible, true);

  // Move to terrace at 11:30 (1.5h into rain -> +600 wetness => 'wet')
  f.setTick(startTick + 5400);
  const cPaMove = f.ctx('pa', 4);
  const terraceExit = f.world.snapshot(cPaMove).destinations.find(d => d.name === '海景露台');
  assert.equal(f.world.dispatch(cPaMove, { callId: 'mv-terrace', name: 'move', args: { destinationRef: terraceExit.destinationRef } }).outcome, 'committed');

  // Put bread (which was in study + held in hand during rain!) onto terrace at 11:30 -> must be dry right when put!
  const cPaPut = f.ctx('pa', 5);
  const heldBread = f.world.snapshot(cPaPut).inventory.find(i => i.name === '奶油面包');
  assert.equal(heldBread.surface, undefined);
  assert.equal(f.world.dispatch(cPaPut, {
    callId: 'put-bread', name: 'put',
    args: { itemRef: heldBread.itemRef, destinationRef: f.world.snapshot(cPaPut).place.destinationRef },
  }).outcome, 'committed');

  const cPa6 = f.ctx('pa', 6);
  const terraceScene = f.world.snapshot(cPa6);
  const bench = terraceScene.facilities.find(x => x.name === '露台长椅');
  const plant = terraceScene.items.find(x => x.name === '薄荷盆栽');
  const breadOnTerrace = terraceScene.items.find(x => x.name === '奶油面包');
  assert.equal(bench.surface, 'wet');
  assert.equal(plant.surface, 'wet');
  // Bread was settled upon take & put at 11:30, so it starts dry and didn't absorb historical rain!
  assert.equal(breadOnTerrace.surface, undefined);

  // Attempting to sit on wet bench returns SURFACE_WET!
  const sitWet = f.world.dispatch(cPa6, {
    callId: 'sit-wet', name: 'use',
    args: { targetRef: bench.facilityRef, affordanceRef: bench.affordanceRef },
  });
  assert.deepEqual(sitWet.visible, { status: 'rejected', reasonCode: 'SURFACE_WET' });

  // End rain at 12:00 (2h total => bench wetness=800; bread got +200 over 30m => damp)
  f.setTick(startTick + 7200);
  assert.equal(weatherAt(f.db, startTick + 7200), 'post_rain');
  const postRainScene = f.world.snapshot(f.ctx('pa', 8));
  assert.equal(postRainScene.weather, 'post_rain');
  assert.equal(postRainScene.items.find(x => x.name === '奶油面包').surface, 'damp');

  // Check indoor item & item inside cupboard remained completely dry (wetness=0)
  const cupBlue = f.db.prepare("SELECT id,placeId,holderId,parentId FROM world_entities WHERE id='cup-blue'").get();
  const poolBook = f.db.prepare("SELECT id,placeId,holderId,parentId FROM world_entities WHERE id='pool'").get();
  assert.deepEqual(evaluateEntityWetness(f.db, cupBlue, startTick + 7200), { wetness: 0, surfaceState: 'dry' });
  assert.deepEqual(evaluateEntityWetness(f.db, poolBook, startTick + 7200), { wetness: 0, surfaceState: 'dry' });

  // At 14:30 (2.5h of bright sunshine drying at -250/h => 800 - 625 = 175 < 200 => 'dry'!), bench can be sat on!
  f.setTick(startTick + 7200 + 9000);
  assert.equal(weatherAt(f.db, startTick + 7200 + 9000), 'clear');
  const cPa9 = f.ctx('pa', 9);
  const dryScene = f.world.snapshot(cPa9);
  const dryBench = dryScene.facilities.find(x => x.name === '露台长椅');
  assert.equal(dryBench.surface, undefined);
  const sitDry = f.world.dispatch(cPa9, {
    callId: 'sit-dry', name: 'use',
    args: { targetRef: dryBench.facilityRef, affordanceRef: dryBench.affordanceRef },
  });
  assert.equal(sitDry.visible.status, 'committed');

  // Stand back up, move to bedroom, verify lamp behavior in daytime vs nighttime
  const cPa11 = f.ctx('pa', 11);
  const standBench = f.world.snapshot(cPa11).facilities.find(x => x.name === '露台长椅');
  assert.equal(f.world.dispatch(cPa11, {
    callId: 'stand-bench', name: 'use',
    args: { targetRef: standBench.facilityRef, affordanceRef: standBench.affordanceRef },
  }).visible.status, 'committed');
  const cPa12 = f.ctx('pa', 12);
  const toStudy = f.world.snapshot(cPa12).destinations.find(d => d.name.includes('书房'));
  assert.equal(f.world.dispatch(cPa12, { callId: 'mv-study', name: 'move', args: { destinationRef: toStudy.destinationRef } }).visible.status, 'committed');
  const cPa13 = f.ctx('pa', 13);
  const toBed = f.world.snapshot(cPa13).destinations.find(d => d.name.includes('卧室'));
  assert.equal(f.world.dispatch(cPa13, { callId: 'mv-bed', name: 'move', args: { destinationRef: toBed.destinationRef } }).visible.status, 'committed');

  // Switch off bedside-lamp during daytime (14:30) -> room stays lit via natural light!
  const cPa14 = f.ctx('pa', 14);
  const lampDay = f.world.snapshot(cPa14).facilities.find(x => x.template === 'lamp');
  assert.equal(f.world.dispatch(cPa14, {
    callId: 'lamp-off-day', name: 'use',
    args: { targetRef: lampDay.facilityRef, affordanceRef: lampDay.affordanceRef },
  }).visible.lit, false);
  assert.equal(f.one("SELECT lit FROM mat_lights WHERE place='bedroom'").lit, 1);

  // Advance to 21:00 night -> bedroom goes dark because lamp is off!
  f.setTick(localTick(2026, 6, 1, 21, 0));
  assert.equal(f.one("SELECT lit FROM mat_lights WHERE place='bedroom'").lit, 0);
  const nightScene = f.world.snapshot(f.ctx('pa', 15));
  assert.equal(nightScene.visibility, 'limited');
});

test('R13-08 · read/write same source: townWorld.view() matches character observe() across weather & wetness boundaries', t => {
  const startTick = localTick(2026, 6, 1, 10, 0);
  const f = kernelFixture(t, { tick: startTick });
  f.addActor('pa', '亚托莉');
  f.enableEcology();

  // Move actor to terrace
  const c0 = f.ctx('pa', 1);
  f.world.dispatch(c0, { callId: 'mv', name: 'move', args: { destinationRef: f.world.snapshot(c0).destinations.find(d => d.name === '海景露台').destinationRef } });

  // Propose rain [10:00, 12:00)
  const opp = f.worldAgent.createOpportunity({
    opportunityId: 'opp-same-src',
    naturalKey: 'nk-same-src',
    reasonClass: 'ambient',
    scopePlaceId: 'terrace',
    allowedKinds: ['rain'],
    submitWindow: { startAt: startTick, endAt: startTick + 300, timeZone: 'UTC' },
    effectiveWindow: { startAt: startTick, endAt: startTick + 7200, timeZone: 'UTC' },
  });
  const wa = f.agentCtx('wa-same-src', 1);
  const pub = f.worldAgent.publicContext(opp.opportunityId, wa);
  f.world.dispatch(wa, {
    callId: 'prop-same', name: 'proposeEvent',
    args: {
      opportunityRef: pub.opportunity.opportunityRef,
      kind: 'rain',
      sourceRef: pub.sources.find(s => s.kind === 'weather_front').sourceRef,
      scopeRef: pub.opportunity.scopeRef,
      effectiveWindow: { startAt: startTick, endAt: startTick + 7200, timeZone: 'UTC' },
      recoveryRef: pub.opportunity.recoveryOptions.find(r => r.kind === 'revert_effect').recoveryRef,
    },
  });

  const checkSync = (expectedWeather, expectedBenchSurface) => {
    const obs = f.world.snapshot(f.ctx('pa', Math.random() * 100000 | 0));
    const ui = f.tx(() => f.tw.view('pa'));
    assert.equal(ui.environment.enabled, true);
    assert.equal(ui.environment.weather, expectedWeather);
    assert.equal(obs.weather ?? 'clear', expectedWeather);
    const obsBench = obs.facilities.find(x => x.name === '露台长椅');
    const uiBench = ui.facilities.find(x => x.name === '露台长椅');
    assert.equal(obsBench.surface, expectedBenchSurface);
    assert.equal(uiBench.surfaceState, expectedBenchSurface);
    for (const p of ui.places) {
      assert.equal(p.light, evaluatePlaceEnvironment(f.db, p.id, f.tick()).lit);
    }
  };

  f.setTick(startTick); // rain starts
  checkSync('rain', undefined);

  f.setTick(startTick + 3600); // 1h rain -> 400 -> damp
  checkSync('rain', 'damp');

  f.setTick(startTick + 5400); // 1.5h rain -> 600 -> wet
  checkSync('rain', 'wet');

  f.setTick(startTick + 7200); // rain ends -> post_rain
  checkSync('post_rain', 'wet');

  f.setTick(startTick + 7200 + 9000); // dried -> clear & dry
  checkSync('clear', undefined);
});

test('R13-09 · zero-model deterministic world_agent: 0 gate_attempt, replayable PRNG, weights, daily spawn cap, floor LIMIT, allowSpawn=false', t => {
  const startTick = localTick(2026, 6, 1, 10, 0);
  const f = kernelFixture(t, { tick: startTick });
  f.addActor('pa', '亚托莉');
  f.enableEcology();

  // Verify replayability with identical world_agent_seed.ref_key
  const keyBuf = f.db.prepare('SELECT ref_key FROM world_agent_seed WHERE singleton=1').get().ref_key;
  const opp1 = f.worldAgent.createOpportunity({
    opportunityId: 'opp-det-1',
    naturalKey: 'nk-det-1',
    reasonClass: 'ambient',
    scopePlaceId: 'beach',
    allowedKinds: ['clear', 'cloudy', 'rain', 'tide_drop', 'spawn_item'],
    submitWindow: { startAt: startTick, endAt: startTick + 3600, timeZone: 'UTC' },
    effectiveWindow: { startAt: startTick, endAt: startTick + 14400, timeZone: 'UTC' },
  });
  const r1 = f.worldAgent.runDeterministic(opp1.opportunityId, { turnId: 't-det-1', rootEventId: 'r-det-1' });
  assert.ok(['no_proposal', 'proposed'].includes(r1.outcome));

  // Verify distribution over 60 opportunities on beach produces no_proposal, weather, AND tide_drop, and daily spawn cap <= 2!
  const counts = { no_proposal: 0, weather: 0, tide_drop: 0 };
  for (let i = 0; i < 60; i++) {
    const cur = startTick + i * 18000; // every 5 hours (so weather windows expire cleanly and span multiple days)
    f.setTick(cur);
    const o = f.worldAgent.createOpportunity({
      opportunityId: `opp-sample-${i}`,
      naturalKey: `nk-sample-${i}`,
      reasonClass: 'ambient',
      scopePlaceId: 'beach',
      allowedKinds: ['clear', 'cloudy', 'rain', 'tide_drop'],
      submitWindow: { startAt: cur, endAt: cur + 3600, timeZone: 'UTC' },
      effectiveWindow: { startAt: cur, endAt: cur + 14400, timeZone: 'UTC' },
    });
    const res = f.worldAgent.runDeterministic(o.opportunityId, { turnId: `t-s-${i}`, rootEventId: `r-s-${i}` });
    if (res.outcome === 'no_proposal') counts.no_proposal++;
    else if (res.choice === 'weather') counts.weather++;
    else if (res.choice === 'tide_drop') counts.tide_drop++;
    f.setTick(cur + 1); // activate immediate effects if any
  }

  assert.ok(counts.no_proposal > 0, `expected no_proposal > 0, got ${JSON.stringify(counts)}`);
  assert.ok(counts.weather > 0, `expected weather > 0, got ${JSON.stringify(counts)}`);
  assert.ok(counts.tide_drop > 0, `expected tide_drop > 0, got ${JSON.stringify(counts)}`);
  assert.equal(f.db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);

  // Verify spawned entities are strictly from SPAWN_POOL with valid entity_origins and object.changed facts
  const allowedDefIds = new Set(SPAWN_POOL.map(x => x.defId));
  const spawnedOrigins = f.db.prepare(`SELECT e.id, e.defId, e.placeId, o.sourceEvent, f.kind AS factKind
    FROM entity_origins o
    JOIN world_entities e ON e.id = o.entityId
    JOIN facts f ON f.eventId = o.sourceEvent
    WHERE e.placeId = 'beach' AND e.id <> 'shell'`).all();
  assert.ok(spawnedOrigins.length > 0);
  for (const row of spawnedOrigins) {
    assert.ok(allowedDefIds.has(row.defId), row.defId);
    assert.equal(row.factKind, 'environment.applied');
  }
  const objFacts = f.db.prepare("SELECT count(*) n FROM facts WHERE kind='object.changed'").get().n;
  assert.equal(objFacts, spawnedOrigins.length);

  // Verify daily spawn cap < 2 per place per natural day
  const dayGroups = f.db.prepare(`SELECT (committedAt / 86400) AS dayBucket, count(*) AS n
    FROM world_proposals WHERE scopePlaceId='beach' AND kind IN ('tide_drop','spawn_item') AND status='accepted'
    GROUP BY dayBucket`).all();
  for (const g of dayGroups) {
    assert.ok(g.n <= 2, `daily spawn exceeded cap: ${g.n}`);
  }

  // Verify explicit daily cap rejection via direct proposeEvent (3rd spawn on same day -> CONFLICT)
  const capTick = localTick(2026, 7, 1, 10, 0);
  f.setTick(capTick);
  for (let k = 1; k <= 3; k++) {
    const o = f.worldAgent.createOpportunity({
      opportunityId: `opp-cap-${k}`,
      naturalKey: `nk-cap-${k}`,
      reasonClass: 'tide',
      scopePlaceId: 'beach',
      allowedKinds: ['tide_drop'],
      submitWindow: { startAt: capTick, endAt: capTick + 600, timeZone: 'UTC' },
      effectiveWindow: { startAt: capTick + k * 100, endAt: capTick + k * 100 + 50, timeZone: 'UTC' },
    });
    const wa = f.agentCtx(`wa-cap-${k}`, 100 + k);
    const pub = f.worldAgent.publicContext(o.opportunityId, wa);
    const tideSrc = pub.sources.find(s => s.allowSpawn);
    const res = f.world.dispatch(wa, {
      callId: `cap-call-${k}`,
      name: 'proposeEvent',
      args: {
        opportunityRef: pub.opportunity.opportunityRef,
        kind: 'tide_drop',
        sourceRef: tideSrc.sourceRef,
        scopeRef: pub.opportunity.scopeRef,
        effectiveWindow: { startAt: capTick + k * 100, endAt: capTick + k * 100 + 50, timeZone: 'UTC' },
        recoveryRef: pub.opportunity.recoveryOptions.find(r => r.kind === 'revert_effect').recoveryRef,
      },
    });
    if (k <= 2) assert.equal(res.visible.status, 'committed');
    else assert.deepEqual(res.visible, { status: 'rejected', reasonCode: 'CONFLICT' });
  }

  // Verify allowSpawn=false source still returns CAPABILITY_UNAVAILABLE for tide_drop
  f.worldAgent.registerSource({
    sourceId: 'no-spawn-src',
    kind: 'weather_front',
    allowedKinds: ['tide_drop', 'spawn_item'],
    scopePlaceId: 'beach',
    validFrom: 0,
    validUntil: 4102444800,
    allowSpawn: false,
  });
  const oNoSpawn = f.worldAgent.createOpportunity({
    opportunityId: 'opp-no-spawn',
    naturalKey: 'nk-no-spawn',
    reasonClass: 'tide',
    scopePlaceId: 'beach',
    allowedKinds: ['tide_drop'],
    submitWindow: { startAt: capTick, endAt: capTick + 600, timeZone: 'UTC' },
    effectiveWindow: { startAt: capTick + 500, endAt: capTick + 600, timeZone: 'UTC' },
  });
  const waNoSpawn = f.agentCtx('wa-no-spawn', 200);
  const pubNoSpawn = f.worldAgent.publicContext(oNoSpawn.opportunityId, waNoSpawn);
  const weatherSrcOnly = pubNoSpawn.sources.find(s => !s.allowSpawn && s.allowedKinds.includes('tide_drop'));
  const denied = f.world.dispatch(waNoSpawn, {
    callId: 'no-spawn-call',
    name: 'proposeEvent',
    args: {
      opportunityRef: pubNoSpawn.opportunity.opportunityRef,
      kind: 'tide_drop',
      sourceRef: weatherSrcOnly.sourceRef,
      scopeRef: pubNoSpawn.opportunity.scopeRef,
      effectiveWindow: { startAt: capTick + 500, endAt: capTick + 600, timeZone: 'UTC' },
      recoveryRef: pubNoSpawn.opportunity.recoveryOptions.find(r => r.kind === 'revert_effect').recoveryRef,
    },
  });
  assert.deepEqual(denied.visible, { status: 'rejected', reasonCode: 'CAPABILITY_UNAVAILABLE' });

  // Verify replayability: identical seed & key produces identical decision
  assert.ok(keyBuf.length === 32);
  const f2 = kernelFixture(t, { tick: startTick });
  f2.addActor('pa', '亚托莉');
  f2.enableEcology();
  f2.tx(() => f2.db.prepare('UPDATE world_agent_seed SET ref_key=? WHERE singleton=1').run(keyBuf));
  const opp1b = f2.worldAgent.createOpportunity({
    opportunityId: 'opp-det-1',
    naturalKey: 'nk-det-1',
    reasonClass: 'ambient',
    scopePlaceId: 'beach',
    allowedKinds: ['clear', 'cloudy', 'rain', 'tide_drop', 'spawn_item'],
    submitWindow: { startAt: startTick, endAt: startTick + 3600, timeZone: 'UTC' },
    effectiveWindow: { startAt: startTick, endAt: startTick + 14400, timeZone: 'UTC' },
  });
  const r1b = f2.worldAgent.runDeterministic(opp1b.opportunityId, { turnId: 't-det-1', rootEventId: 'r-det-1' });
  assert.equal(r1b.outcome, r1.outcome);
  assert.equal(r1b.choice, r1.choice);
  assert.equal(r1b.kind, r1.kind);
});

test('R13-10 · EO-01 steady-state zero redundant environment fields and <= 12KB observe size', t => {
  const startTick = localTick(2026, 6, 1, 10, 0); // clear bright day
  const f = kernelFixture(t, { tick: startTick });
  f.addActor('pa', '亚托莉');
  f.enableEcology();

  const obs = f.world.snapshot(f.ctx('pa', 1));
  assert.equal(Object.hasOwn(obs, 'weather'), false);
  assert.equal(Object.hasOwn(obs, 'lightLevel'), false);
  assert.equal(Object.hasOwn(obs, 'rainAudible'), false);
  for (const item of obs.items) assert.equal(Object.hasOwn(item, 'surface'), false);
  for (const fac of obs.facilities ?? []) assert.equal(Object.hasOwn(fac, 'surface'), false);
  assert.ok(Buffer.byteLength(JSON.stringify(obs)) <= 12288);

  // Dawn/dusk outputs lightLevel: 'dim'
  f.setTick(localTick(2026, 6, 1, 6, 0));
  const dawnObs = f.world.snapshot(f.ctx('pa', 2));
  assert.equal(dawnObs.lightLevel, 'dim');
  assert.equal(Object.hasOwn(dawnObs, 'weather'), false);
});

test('R13-10a · Layer 1 attention priority pagination: skeleton locked on Page 0, salienceTier sorting, pages[].summary, full lossless traversal', t => {
  const startTick = localTick(2026, 6, 1, 10, 0);
  const f = kernelFixture(t, { tick: startTick, pageSize: 16 });
  f.addActor('pa', '亚托莉');
  f.addActor('pb', '大肥鱼');
  f.enableEcology();

  // Hold one item in inventory so inventory is non-empty too
  const c0 = f.ctx('pa', 1);
  f.world.dispatch(c0, {
    callId: 'hold-bread', name: 'take',
    args: { itemRef: f.world.snapshot(c0).items.find(i => i.name === '奶油面包').itemRef },
  });

  // Add 26 mixed-tier items to study (already has pool [Tier 1], glass [Tier 1])
  f.tx(() => {
    const insertEnt = f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
      VALUES(?,?,?,1,0,NULL,'[]','study',NULL,NULL,'{}',1)`);
    for (let i = 0; i < 8; i++) {
      insertEnt.run(`tier3-${i}`, 'loot.pink_shell', `贝壳${String(i).padStart(2, '0')}`);
    }
    for (let i = 0; i < 8; i++) {
      insertEnt.run(`tier2-${i}`, 'ingredient.seaweed', `海藻${String(i).padStart(2, '0')}`);
      f.db.prepare("INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,'ingredient',1,1,1,'[]')")
        .run(`tier2-${i}`);
    }
    for (let i = 0; i < 8; i++) {
      insertEnt.run(`tier1-food-${i}`, 'food.butter_bread', `餐包${String(i).padStart(2, '0')}`);
      f.db.prepare("INSERT INTO entity_consumables(entityId,kind,rule,total,portions,tags) VALUES(?,'food',1,1,1,'[]')")
        .run(`tier1-food-${i}`);
    }
    // Add 2 Tier 4 panels
    for (let i = 0; i < 2; i++) {
      const pid = `tier4-win-${i}`;
      f.db.prepare(`INSERT INTO world_entities(id,defId,name,rule,fixed,owner,users,placeId,holderId,parentId,state,revision)
        VALUES(?,'object.panel',?,1,1,NULL,'[]','study',NULL,NULL,'{}',1)`).run(pid, `侧窗${i}`);
      f.db.prepare("INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags) VALUES(?,0,0,1,'[]')").run(pid);
    }
  });

  const c1 = f.ctx('pa', 2);
  const page0 = f.world.snapshot(c1);
  assert.equal(page0.partial, true);
  assert.ok(page0.pages.length >= 2);

  // Page 0 MUST lock spatial skeleton: destinations, actors, inventory, facilities!
  assert.equal(page0.destinations.length, 3);
  assert.equal(page0.actors.length, 1);
  assert.equal(page0.inventory.length, 1);
  assert.equal(page0.facilities.length, 2); // study-desk, study-shelf

  // Every page has non-empty summary
  for (const p of page0.pages) {
    assert.equal(typeof p.summary, 'string');
    assert.ok(p.summary.length > 0);
  }

  // Page 0 items must prioritize Tier 1 before Tier 2, Tier 2 before Tier 3, Tier 3 before Tier 4
  assert.equal(page0.items.length, 16);
  const page0Tier1Count = page0.items.filter(i => i.name.startsWith('餐包') || i.name === '《潮池手记》' || i.name === '一壶凉水').length;
  assert.equal(page0Tier1Count, 10); // All 10 Tier 1 items on Page 0!
  const page0Tier2Count = page0.items.filter(i => i.name.startsWith('海藻')).length;
  assert.equal(page0Tier2Count, 6); // Remaining 6 slots filled by Tier 2!
  assert.equal(page0.items.some(i => i.name.startsWith('贝壳')), false); // Tier 3 deferred to Page 1!
  assert.equal(page0.items.some(i => i.name.startsWith('侧窗')), false); // Tier 4 deferred to Page 1!

  // Traverse all pages via nextAreaRef -> 100% items covered, 0 duplicates, <= 12KB per page
  const allItems = [...page0.items];
  let cursor = page0.nextAreaRef;
  let guard = 0;
  while (cursor && guard++ < 10) {
    const next = f.world.dispatch(c1, { callId: `obs-${guard}`, name: 'observe', args: { areaRef: cursor } }).visible;
    assert.equal(next.status, 'observed');
    assert.ok(Buffer.byteLength(JSON.stringify(next)) <= 12288);
    allItems.push(...next.items);
    cursor = next.nextAreaRef;
  }
  assert.equal(allItems.length, 28); // 2 initial + 8*3 + 2 panels = 28
  assert.equal(new Set(allItems.map(i => i.itemRef)).size, 28);

  // Verify steady-state stability (zero jitter)
  const page0Again = f.world.snapshot(c1);
  assert.equal(page0Again.version, page0.version);
  assert.deepEqual(page0Again.items.map(i => i.name), page0.items.map(i => i.name));
  assert.ok(salienceTierOf('book.tide_notes') === 1);
  assert.ok(salienceTierOf('ingredient.seaweed') === 2);
  assert.ok(salienceTierOf('loot.pink_shell') === 3);
  assert.ok(salienceTierOf('object.casement') === 4);
});

test('R13-M2 CLI · upgrade-friends.mjs --ecology preview, --stage & applyEcologyUpgrade idempotency', async t => {
  const home = mkdtempSync(join(tmpdir(), 'ema-eco-cli-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const penguinHome = join(home, '.penguin/data');
  const projectId = 'default_project';
  const agentId = 'ema_leader';
  const worldInstanceId = 'seaside-town-1';
  const scopeHash = createHash('sha256').update(JSON.stringify([penguinHome, projectId, agentId])).digest('hex').slice(0, 24);
  const folder = join(home, '.local/share/ema-friends', scopeHash);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, 'town.sqlite');
  const env = { ...process.env, HOME: home, PENGUIN_HOME: penguinHome };

  const ms = localTick(2026, 6, 1, 21, 0) * 1000; // 21:00 night
  let api = openTown({
    file, projectId, worldInstanceId, world: seaside,
    card: { name: '测试', summary: '测试' },
    sdk, automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    clock: () => ms, authorized: () => true,
  });
  const st0 = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  await api.handle({
    method: 'POST', path: '/town/create',
    headers: { 'content-type': 'application/json' },
    body: { requestId: randomUUID(), version: st0.version, id: 'aa', name: '甲', address: '朋友', profile: '海边少女', training: '', avatar: '' },
  });
  await api.close();

  const cliPreview = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--ecology'], { env, encoding: 'utf8' }));
  assert.equal(cliPreview.status, 'preview');
  assert.equal(cliPreview.places, 6);
  assert.equal(cliPreview.sources, 2);
  assert.equal(cliPreview.catalog, 'ema-tools/5');

  const cliStage = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--ecology', '--stage', cliPreview.approval], { env, encoding: 'utf8' }));
  assert.equal(cliStage.status, 'staged');
  assert.ok(existsSync(join(folder, 'seaside-r13-ecology.json')));
  const staged = JSON.parse(readFileSync(join(folder, 'seaside-r13-ecology.json'), 'utf8'));
  assert.equal(staged.approval, cliPreview.approval);

  // Wrong approval rejects with STALE_UPGRADE
  const raw = new DatabaseSync(file);
  try {
    assert.throws(() => {
      raw.exec('BEGIN IMMEDIATE');
      applyEcologyUpgrade({ db: raw, projectId, worldInstanceId, approval: '0'.repeat(64), ms });
    }, /STALE_UPGRADE/);
    if (raw.isTransaction) raw.exec('ROLLBACK');

    // Apply with valid approval at 21:00 night -> terrace & beach become dark, square & bedroom stay lit (lamps on)!
    raw.exec('BEGIN IMMEDIATE');
    const applied = applyEcologyUpgrade({ db: raw, projectId, worldInstanceId, approval: cliPreview.approval, ms });
    raw.exec('COMMIT');
    assert.equal(applied.status, 'applied');
    assert.equal(isEnvironmentEnabled(raw), true);
    assert.equal(raw.prepare("SELECT sheltered FROM world_place_environment WHERE placeId='terrace'").get().sheltered, 0);
    assert.equal(raw.prepare("SELECT sheltered FROM world_place_environment WHERE placeId='study'").get().sheltered, 1);
    assert.equal(raw.prepare("SELECT lit FROM mat_lights WHERE place='terrace'").get().lit, 0);
    assert.equal(raw.prepare("SELECT lit FROM mat_lights WHERE place='beach'").get().lit, 0);
    assert.equal(raw.prepare("SELECT lit FROM mat_lights WHERE place='square'").get().lit, 1);
    assert.equal(raw.prepare("SELECT lit FROM mat_lights WHERE place='bedroom'").get().lit, 1);
    assert.equal(raw.prepare("SELECT allowSpawn FROM world_sources WHERE sourceId='seaside-beach-tide'").get().allowSpawn, 1);
    assert.equal(raw.prepare('PRAGMA foreign_key_check').get(), undefined);
    assert.equal(raw.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');

    // Idempotent re-apply
    raw.exec('BEGIN IMMEDIATE');
    const again = applyEcologyUpgrade({ db: raw, projectId, worldInstanceId, approval: cliPreview.approval, ms });
    raw.exec('COMMIT');
    assert.equal(again.status, 'applied');
  } finally {
    raw.close();
  }

  // CLI second run sees already applied
  const cliApplied = JSON.parse(execFileSync(process.execPath, [join(repo, 'scripts/upgrade-friends.mjs'), '--ecology'], { env, encoding: 'utf8' }));
  assert.deepEqual(cliApplied, { status: 'applied', approval: cliPreview.approval });

  // Reopen town cleanly and verify GET /town/state projects environment.enabled = true
  api = openTown({
    file, projectId, worldInstanceId, world: seaside,
    card: { name: '测试', summary: '测试' },
    sdk, automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion,
    clock: () => ms, authorized: () => true,
  });
  const stAfter = (await api.handle({ method: 'GET', path: '/town/state' })).body;
  assert.equal(stAfter.fault, false);
  assert.equal(stAfter.world.environment?.enabled, true);
  assert.equal(stAfter.world.environment?.phase, 'night');
  await api.close();
});

test('0.6.5 · light affects sleep recovery (50% lit/bright, 80% dim, 100% dark), sleepNotice, sleepQuality & piecewise integration', t => {
  // 1) Nighttime lamp ON vs lamp OFF in bedroom (rule=2)
  const nightStart = localTick(2026, 6, 1, 22, 0);
  const f = kernelFixture(t, { tick: nightStart });
  f.addActor('pa', '亮灯睡');
  f.addActor('pb', '关灯睡');
  f.enableEcology();

  // Move both actors to bedroom (study -> bedroom)
  for (const id of ['pa', 'pb']) {
    const c = f.ctx(id, 1);
    const dst = f.world.snapshot(c).destinations.find(d => d.name.includes('卧室'));
    assert.equal(f.world.dispatch(c, { callId: 'mv-' + id, name: 'move', args: { destinationRef: dst.destinationRef } }).visible.status, 'committed');
  }

  // Set high fatigue=2400 on both
  f.tx(() => {
    f.db.exec(`UPDATE mat_bodies SET fatigue=2400,hunger=0,thirst=0,at=${nightStart} WHERE personaId IN ('pa','pb')`);
    f.db.exec("UPDATE mat_body_rule_state SET fatigueSub=0,hungerSub=0,thirstSub=0 WHERE personaId IN ('pa','pb')");
  });

  // pa starts sleep(3600) with bedside-lamp ON -> gets sleepNotice
  const sleepA = f.world.dispatch(f.ctx('pa', 2), { callId: 'slp-a', name: 'sleep', args: { duration: 3600 } });
  assert.equal(sleepA.visible.status, 'accepted');
  assert.match(sleepA.visible.activity.sleepNotice, /灯/);

  // Advance 30s PREPARE + 3600s asleep -> settles pa with 50% recovery
  f.setTick(nightStart + 30);
  f.body.advance(nightStart + 30);
  f.setTick(nightStart + 30 + 3600);
  f.body.advance(nightStart + 30 + 3600);

  const bodyA = f.one("SELECT fatigue,fatigueSub FROM mat_bodies JOIN mat_body_rule_state USING(personaId) WHERE personaId='pa'");
  // PREPARE (30s): +30*16 = +480 sub. Asleep (3600s * 0.5): -3600*45*0.5 = -81000 sub.
  // Total sub: 2400*360 + 480 - 81000 = 783480 -> fatigue 2176, sub 120
  assert.equal(bodyA.fatigue, 2176);
  assert.equal(bodyA.fatigueSub, 120);

  const endedA = JSON.parse(f.one("SELECT fact FROM mat_effects WHERE activityId IN (SELECT activityId FROM mat_activities WHERE personaId='pa') ORDER BY revision DESC LIMIT 1").fact);
  assert.equal(endedA.visible.sleepQuality, 'disturbed_by_light');
  assert.ok(endedA.visible.lightEffect);
  assert.deepEqual(Object.keys(endedA.effect).sort(), ['afterBodyRevision', 'amount', 'beforeBodyRevision', 'from', 'unit', 'until']);

  // Now switch off bedside-lamp in bedroom, reset pb's body at current tick, and test dark sleep (100% recovery)
  const darkStart = nightStart + 30 + 3600;
  const cPb3 = f.ctx('pb', 3);
  const lampOff = f.world.snapshot(cPb3).facilities.find(x => x.template === 'lamp');
  assert.equal(f.world.dispatch(cPb3, { callId: 'lamp-off', name: 'use', args: { targetRef: lampOff.facilityRef, affordanceRef: lampOff.affordanceRef } }).visible.lit, false);
  assert.equal(f.one("SELECT lit FROM mat_lights WHERE place='bedroom'").lit, 0);

  f.tx(() => {
    f.db.exec(`UPDATE mat_bodies SET fatigue=2400,hunger=0,thirst=0,at=${darkStart} WHERE personaId='pb'`);
    f.db.exec("UPDATE mat_body_rule_state SET fatigueSub=0,hungerSub=0,thirstSub=0 WHERE personaId='pb'");
  });
  const sleepB = f.world.dispatch(f.ctx('pb', 4), { callId: 'slp-b', name: 'sleep', args: { duration: 3600 } });
  assert.equal(sleepB.visible.status, 'accepted');
  assert.equal(sleepB.visible.activity.sleepNotice, undefined);

  f.setTick(darkStart + 30);
  f.body.advance(darkStart + 30);
  f.setTick(darkStart + 30 + 3600);
  f.body.advance(darkStart + 30 + 3600);

  const bodyB = f.one("SELECT fatigue,fatigueSub FROM mat_bodies JOIN mat_body_rule_state USING(personaId) WHERE personaId='pb'");
  // PREPARE (30s): +480 sub. Asleep (3600s * 1.0): -162000 sub. Total: 2400*360 + 480 - 162000 = 702480 -> fatigue 1951, sub 120
  assert.equal(bodyB.fatigue, 1951);
  assert.equal(bodyB.fatigueSub, 120);

  const endedB = JSON.parse(f.one("SELECT fact FROM mat_effects WHERE activityId IN (SELECT activityId FROM mat_activities WHERE personaId='pb') ORDER BY revision DESC LIMIT 1").fact);
  assert.equal(endedB.visible.sleepQuality, 'restful');
  assert.ok(endedB.visible.lightEffect);

  // 2) Piecewise integration: sleep 7200s starting at 23:30 with lamp ON, turn lamp OFF midway at 00:30:30 (+3600s asleep), finish at 01:30:30
  const midStart = localTick(2026, 6, 2, 23, 30);
  const f2 = kernelFixture(t, { tick: midStart });
  f2.addActor('pa', '中途关灯');
  f2.addActor('pb', '帮忙关灯');
  f2.enableEcology();
  for (const id of ['pa', 'pb']) {
    const c = f2.ctx(id, 1);
    const dst = f2.world.snapshot(c).destinations.find(d => d.name.includes('卧室'));
    assert.equal(f2.world.dispatch(c, { callId: 'mv2-' + id, name: 'move', args: { destinationRef: dst.destinationRef } }).visible.status, 'committed');
  }
  f2.tx(() => {
    f2.db.exec(`UPDATE mat_bodies SET fatigue=2400,hunger=0,thirst=0,at=${midStart} WHERE personaId='pa'`);
    f2.db.exec("UPDATE mat_body_rule_state SET fatigueSub=0,hungerSub=0,thirstSub=0 WHERE personaId='pa'");
  });
  assert.equal(f2.world.dispatch(f2.ctx('pa', 2), { callId: 'slp2', name: 'sleep', args: { duration: 7200 } }).visible.status, 'accepted');
  f2.setTick(midStart + 30);
  f2.body.advance(midStart + 30);
  // Halfway through asleep (3600s in), pb switches off the lamp!
  f2.setTick(midStart + 30 + 3600);
  const cPbMid = f2.ctx('pb', 2);
  const lampMid = f2.world.snapshot(cPbMid).facilities.find(x => x.template === 'lamp');
  assert.equal(f2.world.dispatch(cPbMid, { callId: 'lamp-mid-off', name: 'use', args: { targetRef: lampMid.facilityRef, affordanceRef: lampMid.affordanceRef } }).visible.lit, false);
  // Finish remaining 3600s in dark
  f2.setTick(midStart + 30 + 7200);
  f2.body.advance(midStart + 30 + 7200);

  const bodyMid = f2.one("SELECT fatigue,fatigueSub FROM mat_bodies JOIN mat_body_rule_state USING(personaId) WHERE personaId='pa'");
  // PREPARE: +480 sub. Asleep: 7200 * 45 * 0.75 = 243000 sub.
  // Total: 2400*360 + 480 - 243000 = 621480 -> fatigue 1726, sub 120
  assert.equal(bodyMid.fatigue, 1726);
  assert.equal(bodyMid.fatigueSub, 120);
  const endedMid = JSON.parse(f2.one("SELECT fact FROM mat_effects WHERE activityId IN (SELECT activityId FROM mat_activities WHERE personaId='pa') ORDER BY revision DESC LIMIT 1").fact);
  assert.equal(endedMid.visible.sleepQuality, 'disturbed_by_light');

  // 3) Cross-dawn sleepLightFactor unit check (lamp OFF, 05:00 -> 08:00: 30m*1.0 + 120m*0.8 + 30m*0.5)
  const dawn0 = localTick(2026, 6, 3, 5, 0);
  const dawn1 = localTick(2026, 6, 3, 8, 0);
  const cross = sleepLightFactor(f2.db, 'bedroom', dawn0, dawn1);
  assert.equal(cross.litAtStart, false);
  assert.equal(cross.anyLampLitAtStart, false);
  assert.ok(Math.abs(cross.factor - (30 * 1.0 + 120 * 0.8 + 30 * 0.5) / 180) < 1e-9);

  // 3b) Blackout during bright day gives factor 1.0 (dark room)
  f2.tx(() => {
    f2.db.prepare("INSERT INTO mat_blackouts VALUES('bedroom','eff-bo-sleep',1)").run();
  });
  const boFactor = sleepLightFactor(f2.db, 'bedroom', localTick(2026, 6, 3, 13, 0), localTick(2026, 6, 3, 14, 0));
  assert.equal(boFactor.factor, 1);
  assert.equal(boFactor.litAtStart, false);
  f2.tx(() => {
    f2.db.prepare("DELETE FROM mat_blackouts WHERE place='bedroom'").run();
  });

  // 4) stop() via controlActivity(cancel) while asleep with lamp ON attaches sleepQuality & lightEffect to visible
  const dayStart = localTick(2026, 6, 3, 13, 0);
  f2.setTick(dayStart);
  const sleepDay = f2.world.dispatch(f2.ctx('pa', 4), { callId: 'slp-day', name: 'sleep', args: { duration: 1200 } });
  assert.equal(sleepDay.visible.status, 'accepted');
  assert.match(sleepDay.visible.activity.sleepNotice, /光线较亮/);
  f2.setTick(dayStart + 30);
  f2.body.advance(dayStart + 30);
  f2.setTick(dayStart + 30 + 600);
  const snapDay = f2.body.snapshot(f2.ctx('pa', 5));
  const stopped = f2.world.dispatch(f2.ctx('pa', 5), {
    callId: 'stop-day', name: 'controlActivity',
    args: { activityRef: snapDay.activity.activityRef, operation: 'cancel' },
  });
  assert.equal(stopped.visible.status, 'committed');
  assert.equal(stopped.visible.activity.sleepQuality, 'disturbed_by_light');
  assert.ok(stopped.visible.activity.lightEffect);
});
