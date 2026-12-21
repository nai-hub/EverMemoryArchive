import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { openTown } from '../src/town.mjs';
import { previewCraftUpgrade, applyCraftUpgrade, previewEcologyUpgrade, applyEcologyUpgrade } from '../src/town-upgrade.mjs';
import { ecologyCatalogVersion } from '../src/tool-catalog.mjs';
import { WORLD_REGIONS, canPlaceUseRegion, canObserveSightInRegion } from '../src/world-regions.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with { type: 'json' };
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with { type: 'json' };

const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js'));

const tool = (name, args = {}, toolCallId = randomUUID()) =>
  sdk.toolCall({ name, arguments: JSON.stringify(args), toolCallId });
const parseSnap = i => JSON.parse(i.systemPrompt.split('\n').at(-1));
const parseOut = i => JSON.parse(i.messages.at(-1).payload.output);
const localTick = (year, month, day, hour, minute = 0) =>
  Math.floor(new Date(year, month - 1, day, hour, minute, 0, 0).getTime() / 1000);

async function makeTownHost(t, { startTick = localTick(2026, 6, 1, 12, 0) } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r14-m3-'));
  const file = join(dir, 'town.sqlite');
  const headers = { 'content-type': 'application/json' };
  let worldSec = startTick;
  let ms = startTick * 1000;
  const requests = [];
  const reply = [];
  const projectId = 'r14-m3';
  const worldInstanceId = 'seaside-town-1';

  const makeApi = () => openTown({
    file, projectId, worldInstanceId, world, card, sdk,
    automatic: false, bodyRule: 2, catalogVersion: ecologyCatalogVersion,
    clock: () => ms, worldClock: () => worldSec, authorized: () => true,
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const input = JSON.parse(wire);
      requests.push(input);
      const fn = reply.shift();
      const value = fn ? await fn(input) : sdk.assistantText('');
      return { inputUnits: 400, outputUnits: 40, value: [value] };
    },
  });

  let api = makeApi();
  let upgraded = false;
  function ensureUpgraded() {
    if (upgraded) return;
    upgraded = true;
    const raw = new DatabaseSync(file);
    try {
      raw.exec('BEGIN IMMEDIATE');
      const ecoPlan = previewEcologyUpgrade({ db: raw, projectId, worldInstanceId });
      if (ecoPlan.status === 'ready') applyEcologyUpgrade({ db: raw, projectId, worldInstanceId, approval: ecoPlan.approval, ms });
      const craftPlan = previewCraftUpgrade({ db: raw, projectId, worldInstanceId });
      if (craftPlan.status === 'ready') applyCraftUpgrade({ db: raw, projectId, worldInstanceId, approval: craftPlan.approval, ms });
      raw.exec('COMMIT');
    } finally {
      if (raw.isTransaction) raw.exec('ROLLBACK');
      raw.close();
    }
  }

  const db = new DatabaseSync(file);
  t.after(async () => {
    await api.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const call = async (op, b, status = 200) => {
    const r = await api.handle({ method: b ? 'POST' : 'GET', path: '/town/' + op, headers, body: b });
    assert.equal(r.status, status, `${op}: ${r.body?.error}`);
    return r.body;
  };
  const state = () => call('state');
  const send = async (op, b, status = 200) => call(op, { requestId: randomUUID(), version: (await state()).version, ...b }, status);
  const add = async id => {
    const res = await send('create', { id, name: id, address: '朋友', profile: '海边小伙伴', training: '', avatar: '' });
    ensureUpgraded();
    return res;
  };
  const restart = async () => {
    await api.close();
    api = makeApi();
  };
  const setTime = (hour, minute = 0) => {
    worldSec = localTick(2026, 6, 1, hour, minute);
    ms = worldSec * 1000;
  };
  const advanceSec = sec => { worldSec += sec; ms += sec * 1000; };
  const turn = async (room, text, fn) => {
    await send('message', { room, text, mention: null });
    reply.push(fn, () => sdk.assistantText('好的'));
    assert.equal(await api.pulse(true), 'completed');
  };
  return {
    get api() { return api; },
    db, file, projectId, worldInstanceId, requests, reply,
    call, state, send, add, restart, setTime, advanceSec, turn,
    getTick: () => worldSec,
  };
}

test('R14-15 · nighttime unlit public place keeps actor in view().actors while preserving observe() limits, privacy/occlusion & W01/G10 item hiding', async t => {
  const h = await makeTownHost(t, { startTick: localTick(2026, 6, 1, 12, 0) });
  await h.add('sakana');
  const sakanaSession = (await h.state()).people[0].session;

  // Move sakana to terrace (海景露台) during daytime
  await h.turn(sakanaSession, '去海景露台', i =>
    tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name === '海景露台').destinationRef }));

  const dayState = await h.state();
  assert.equal(dayState.world.places.find(p => p.id === 'terrace').light, true);
  assert.deepEqual(dayState.world.actors, [{ id: 'sakana', placeId: 'terrace' }]);
  assert.ok(dayState.world.items.some(i => i.placeId === 'terrace' && i.name === '薄荷盆栽'));

  // Advance to 22:00 night -> terrace becomes lit=0
  h.setTime(22, 0);
  await h.api.pulse(false);
  assert.equal(h.db.prepare("SELECT lit FROM mat_lights WHERE place='terrace'").get().lit, 0);

  const nightState = await h.state();
  const terraceView = nightState.world.places.find(p => p.id === 'terrace');
  assert.equal(terraceView.light, false);
  // Actor remains visible in owner world map with exact shape (no extra keys)
  assert.deepEqual(nightState.world.actors, [{ id: 'sakana', placeId: 'terrace' }]);
  // W01/G10: floor items in unlit place stay excluded from world.items
  assert.equal(nightState.world.items.some(i => i.placeId === 'terrace'), false);

  // Character's own observe() in unlit terrace remains limited and hides peers/sights
  await h.send('message', { room: sakanaSession, text: '夜晚看看四周', mention: null });
  let darkObs = null;
  h.reply.push(
    i => {
      const snap = parseSnap(i);
      assert.equal(snap.scene.visibility, 'limited');
      assert.equal(snap.scene.sights, undefined);
      return tool('observe');
    },
    i => {
      darkObs = parseOut(i);
      return sdk.assistantText('好黑呀');
    },
  );
  assert.equal(await h.api.pulse(true), 'completed');
  assert.equal(darkObs.visibility, 'limited');
  assert.equal(darkObs.actors, undefined);
  assert.equal(darkObs.sights, undefined);

  // Occlusion & privacy boundaries STILL hide the actor
  h.db.exec("UPDATE social_actor_state SET occluded=1 WHERE personaId='sakana'");
  assert.deepEqual((await h.state()).world.actors, []);
  h.db.exec("UPDATE social_actor_state SET occluded=0 WHERE personaId='sakana'");
  h.db.exec("UPDATE world_place_meta SET isPrivate=1 WHERE placeId='terrace'");
  assert.deepEqual((await h.state()).world.actors, []);
});

test('R14-16 · multi-neighbor build connectIds & POST /town/connect topology, idempotency, conflict & privacy guards', async t => {
  const h = await makeTownHost(t);
  await h.add('aa');

  // Build coastal teahouse connected simultaneously to beach, square, and terrace
  const teahouse = await h.send('build', {
    kind: 'house',
    name: '海湾茶馆',
    placeId: 'beach',
    connectIds: ['square', 'terrace', 'beach'], // duplicates & primary deduplicated
    regionId: 'coastal',
    texture: true,
  });
  const teahousePlace = teahouse.world.places.find(p => p.name === '海湾茶馆');
  assert.ok(teahousePlace);
  assert.deepEqual([...teahousePlace.neighbors].sort(), ['beach', 'square', 'terrace']);
  for (const neighborId of ['beach', 'square', 'terrace']) {
    assert.ok(teahouse.world.places.find(p => p.id === neighborId).neighbors.includes(teahousePlace.id));
  }
  // Events include both main road and extra connections
  assert.ok(teahouse.world.events.some(e => e.text.includes('海湾茶馆') && e.text.includes('连通新道路')));

  // Non-place build with connectIds rejected (400)
  await h.send('build', { kind: 'item', name: '石子', placeId: 'beach', connectIds: ['square'] }, 400);
  // Private/nonexistent target in connectIds rejected uniformly with 404
  await h.send('build', { kind: 'place', name: '空地', placeId: 'beach', connectIds: ['no-such-place'] }, 404);

  // POST /town/connect connects study and square atomically
  const reqId = randomUUID();
  const verBefore = (await h.state()).version;
  const connRes = await h.call('connect', { requestId: reqId, version: verBefore, fromPlaceId: 'study', toPlaceId: 'square' });
  assert.ok(connRes.receiptId);
  assert.ok(connRes.world.places.find(p => p.id === 'study').neighbors.includes('square'));
  assert.ok(connRes.world.places.find(p => p.id === 'square').neighbors.includes('study'));
  assert.ok(connRes.world.events.some(e => e.text === '小镇建设 · 海边小屋 · 书房 与 灯塔广场 连通新道路'));

  // Idempotent replay succeeds with same receiptId; altered payload returns 409 CONFLICT
  const replay = await h.call('connect', { requestId: reqId, version: verBefore, fromPlaceId: 'study', toPlaceId: 'square' });
  assert.equal(replay.receiptId, connRes.receiptId);
  await h.call('connect', { requestId: reqId, version: verBefore, fromPlaceId: 'study', toPlaceId: 'beach' }, 409);

  // Duplicate edge with fresh requestId -> 409 CONFLICT
  await h.send('connect', { fromPlaceId: 'study', toPlaceId: 'square' }, 409);
  // Self-loop -> 400 INVALID_ARGUMENT
  await h.send('connect', { fromPlaceId: 'study', toPlaceId: 'study' }, 400);
  // Stale version -> 409 STALE_VERSION
  await h.call('connect', { requestId: randomUUID(), version: verBefore, fromPlaceId: 'study', toPlaceId: 'beach' }, 409);

  // Private place & missing place both return 404 NOT_AVAILABLE without leaking
  h.db.exec(`INSERT INTO world_places VALUES('secret-bay','秘密港湾');
    INSERT INTO world_place_meta(placeId,isPrivate,acoustic) VALUES('secret-bay',1,'open');
    INSERT INTO mat_lights(place,lit,revision) VALUES('secret-bay',1,1);`);
  await h.send('connect', { fromPlaceId: 'study', toPlaceId: 'secret-bay' }, 404);
  await h.send('connect', { fromPlaceId: 'study', toPlaceId: 'nonexistent-bay' }, 404);
});

test('R14-17 · objective region connectivity gate prevents fake inland sea views', async t => {
  // Pure predicate checks
  assert.equal(canPlaceUseRegion('coastal', ['town']), false);
  assert.equal(canPlaceUseRegion('coastal', ['town', 'coastal']), true);
  assert.equal(canPlaceUseRegion('town', ['coastal']), true);
  assert.equal(canObserveSightInRegion('sea', 'town'), false);
  assert.equal(canObserveSightInRegion('sea', 'coastal'), true);
  assert.equal(canObserveSightInRegion('town_view', 'town'), true);

  const h = await makeTownHost(t);
  await h.add('aa');
  const st = await h.state();
  assert.deepEqual(Object.keys(st.world.regions).sort(), ['coastal', 'hillside', 'town']);
  assert.deepEqual(st.world.sightCatalog.map(s => s.id).sort(), ['lighthouse', 'sea', 'town_view']);
  for (const [placeId, expected] of [['terrace', 'coastal'], ['beach', 'coastal'], ['square', 'coastal'], ['kitchen', 'coastal'], ['study', 'coastal'], ['bedroom', 'town']]) {
    assert.equal(st.world.places.find(p => p.id === placeId).regionId, expected);
  }

  // Build inland library in 'town'
  const libState = await h.send('build', { kind: 'house', name: '图书馆', placeId: 'square', regionId: 'town', region: '镇中心' });
  const libId = libState.world.places.find(p => p.name === '图书馆').id;

  // Trying to build a 'coastal' place connected ONLY to 'town' library must be rejected (400)
  await h.send('build', { kind: 'house', name: '假海景茶馆', placeId: libId, regionId: 'coastal' }, 400);

  // Building a 'town' annex connected to library succeeds
  const annexState = await h.send('build', { kind: 'house', name: '镇内茶室', placeId: libId, regionId: 'town' });
  const annexId = annexState.world.places.find(p => p.name === '镇内茶室').id;

  // Trying to bind 'sea' onto a window in 'town' annex must be rejected (400)
  await h.send('build', { kind: 'item', name: '内街木窗', placeId: annexId, template: 'panel', sightId: 'sea' }, 400);
  // Binding 'town_view' onto a window in 'town' annex succeeds
  const winOk = await h.send('build', { kind: 'item', name: '街景玻璃窗', placeId: annexId, template: 'panel', sightId: 'town_view' });
  assert.deepEqual(winOk.world.items.find(i => i.name === '街景玻璃窗' && i.placeId === annexId).sights, ['小镇街景']);

  // Sheltered house cannot take direct place sightId (must use panel)
  await h.send('build', { kind: 'house', name: '封闭海屋', placeId: 'beach', regionId: 'coastal', sightId: 'sea' }, 400);

  // Open-air coastal deck with direct sightId='sea' succeeds
  const deckState = await h.send('build', { kind: 'place', name: '观海木栈台', placeId: 'beach', regionId: 'coastal', sightId: 'sea' });
  const deck = deckState.world.places.find(p => p.name === '观海木栈台');
  assert.equal(deck.regionId, 'coastal');
  assert.deepEqual(deck.sights, ['海面']);
});

test('R14-18 · window panel sightId & open-air world_place_sights complete observe() and focus loop', async t => {
  const h = await makeTownHost(t);
  await h.add('aa');
  const aaSession = (await h.state()).people[0].session;

  const teaState = await h.send('build', { kind: 'house', name: '海风茶室', placeId: 'beach', regionId: 'coastal' });
  const teaId = teaState.world.places.find(p => p.name === '海风茶室').id;
  const winState = await h.send('build', { kind: 'item', name: '观海落地窗', placeId: teaId, template: 'panel', sightId: 'sea' });
  const winItem = winState.world.items.find(i => i.name === '观海落地窗' && i.placeId === teaId);
  assert.equal(winItem.kind, 'panel');
  assert.equal(winItem.transparent, true);
  assert.deepEqual(winItem.sights, ['海面']);

  // Walk aa: study -> terrace -> beach -> 海风茶室
  for (const dst of ['海景露台', '潮池海岸', '海风茶室']) {
    await h.turn(aaSession, `前往${dst}`, i =>
      tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name === dst).destinationRef }));
  }

  // Observe closed transparent window -> sea (muffled), then focus on it
  let focusRes = null;
  await h.send('message', { room: aaSession, text: '从落地窗看海', mention: null });
  h.reply.push(
    i => {
      const s = parseSnap(i).scene.sights.find(x => x.name === '海面' && x.via === '观海落地窗');
      assert.ok(s);
      assert.equal(s.sound, 'muffled');
      assert.equal(s.focusable, true);
      return tool('focus', { targetRef: s.sightRef, duration: 60 });
    },
    i => {
      focusRes = parseOut(i);
      return sdk.assistantText('海面好平静');
    },
  );
  assert.equal(await h.api.pulse(true), 'completed');
  assert.equal(focusRes.status, 'accepted');

  // Owner map reflects focus target '观察海面'
  const midState = await h.state();
  const aaView = midState.world.actors.find(a => a.id === 'aa');
  assert.equal(aaView.activity, 'focus');
  assert.equal(aaView.activityLabel, '观察海面');
  assert.deepEqual(aaView.target, { kind: 'sight', name: '海面' });

  // Finish focus, open window -> sound becomes clear
  h.advanceSec(60);
  await h.api.pulse(false);
  await h.turn(aaSession, '推开落地窗', i =>
    tool('open', { targetRef: parseSnap(i).scene.items.find(x => x.name === '观海落地窗').itemRef }));
  await h.send('message', { room: aaSession, text: '再听听海声', mention: null });
  h.reply.push(
    i => {
      const s = parseSnap(i).scene.sights.find(x => x.name === '海面' && x.via === '观海落地窗');
      assert.equal(s.sound, 'clear');
      return tool('observe');
    },
    () => sdk.assistantText('海浪声很清楚'),
  );
  assert.equal(await h.api.pulse(true), 'completed');

  // Also verify direct world_place_sights on an open-air coastal deck
  await h.send('build', { kind: 'place', name: '珊瑚看海平台', placeId: 'beach', regionId: 'coastal', sightId: 'sea' });
  await h.turn(aaSession, '去潮池海岸', i =>
    tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name === '潮池海岸').destinationRef }));
  await h.turn(aaSession, '去珊瑚看海平台', i =>
    tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name === '珊瑚看海平台').destinationRef }));
  let deckFocus = null;
  await h.send('message', { room: aaSession, text: '在平台看海', mention: null });
  h.reply.push(
    i => {
      const s = parseSnap(i).scene.sights.find(x => x.name === '海面' && !x.via);
      assert.ok(s);
      assert.equal(s.sound, 'clear');
      return tool('focus', { targetRef: s.sightRef, duration: 60 });
    },
    i => {
      deckFocus = parseOut(i);
      return sdk.assistantText('吹着海风看海');
    },
  );
  assert.equal(await h.api.pulse(true), 'completed');
  assert.equal(deckFocus.status, 'accepted');
  const deckMap = await h.state();
  assert.equal(deckMap.world.actors[0].activityLabel, '观察海面');
});

test('R14-19 · smooth forward migration of legacy 0.6.2/0.6.3 database & POST /town/place-sight binding', async t => {
  const h = await makeTownHost(t);
  await h.add('sakana');
  const sakanaSession = (await h.state()).people[0].session;

  // Build legacy-style places & unbound window (like existing 0.6.2/0.6.3 live saves)
  const libRes = await h.send('build', { kind: 'facility', name: '图书馆', placeId: 'square', region: '东区', texture: true });
  const libId = libRes.world.places.find(p => p.name === '图书馆').id;
  const teaRes = await h.send('build', { kind: 'house', name: '浮日隐海茶馆', placeId: 'beach', region: '沿海', texture: true });
  const teaId = teaRes.world.places.find(p => p.name === '浮日隐海茶馆').id;
  const winRes = await h.send('build', { kind: 'item', name: '靠海观景落地窗', placeId: teaId, template: 'panel' });
  const winId = winRes.world.items.find(i => i.name === '靠海观景落地窗' && i.placeId === teaId).id;

  // Simulate pre-14-M3 DB by dropping the new tables before restart
  await h.api.close();
  const raw = new DatabaseSync(h.file);
  raw.exec(`
    DROP TABLE IF EXISTS town_place_sight_configs;
    DROP TABLE IF EXISTS town_place_connections;
    DROP TABLE IF EXISTS world_place_sights;
    DROP TABLE IF EXISTS world_place_regions;
  `);
  raw.close();

  // Reopen with openTown -> idempotent migration & safe region backfill
  await h.restart();
  const migrated = await h.state();
  assert.equal(migrated.world.places.find(p => p.id === libId).regionId, 'town');
  assert.equal(migrated.world.places.find(p => p.id === teaId).regionId, 'coastal');
  assert.deepEqual(migrated.world.items.find(i => i.id === winId).sights, []);

  // Reject binding 'sea' onto cupboard (not a transparent panel) or onto a window in 'town' library
  await h.send('place-sight', { placeId: 'kitchen', objectId: 'cupboard', sightId: 'sea' }, 400);
  const libWin = await h.send('build', { kind: 'item', name: '书馆小窗', placeId: libId, template: 'panel' });
  const libWinId = libWin.world.items.find(i => i.name === '书馆小窗' && i.placeId === libId).id;
  await h.send('place-sight', { placeId: libId, objectId: libWinId, sightId: 'sea' }, 400);
  // Reject setting 'town' on teahouse if not valid? Wait: setting 'town' on teahouse before binding 'sea' is fine,
  // and setting 'coastal' on library (no coastal neighbor -> square IS coastal, so library COULD be coastal if owner explicitly sets it;
  // whereas an inland room behind library cannot!). Let's verify inland room behind library cannot be set to coastal:
  const innerRes = await h.send('build', { kind: 'house', name: '里屋', placeId: libId, regionId: 'town' });
  const innerId = innerRes.world.places.find(p => p.name === '里屋').id;
  await h.send('place-sight', { placeId: innerId, regionId: 'coastal' }, 400);

  // Bind 'sea' onto existing 靠海观景落地窗 in 浮日隐海茶馆
  const bindReqId = randomUUID();
  const bindVer = (await h.state()).version;
  const bound = await h.call('place-sight', { requestId: bindReqId, version: bindVer, placeId: teaId, objectId: winId, sightId: 'sea' });
  assert.ok(bound.receiptId);
  assert.deepEqual(bound.world.items.find(i => i.id === winId).sights, ['海面']);

  // Idempotent replay & conflict check
  const replay = await h.call('place-sight', { requestId: bindReqId, version: bindVer, placeId: teaId, objectId: winId, sightId: 'sea' });
  assert.equal(replay.receiptId, bound.receiptId);
  await h.call('place-sight', { requestId: bindReqId, version: bindVer, placeId: teaId, objectId: winId, sightId: 'lighthouse' }, 409);

  // Sakana walks to 浮日隐海茶馆 -> observe() immediately sees 海面 through 靠海观景落地窗
  for (const dst of ['海景露台', '潮池海岸', '浮日隐海茶馆']) {
    await h.turn(sakanaSession, `去${dst}`, i =>
      tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name === dst).destinationRef }));
  }
  await h.send('message', { room: sakanaSession, text: '从茶馆落地窗看海', mention: null });
  h.reply.push(
    i => {
      const sights = parseSnap(i).scene.sights ?? [];
      assert.ok(sights.some(s => s.name === '海面' && s.via === '靠海观景落地窗' && s.sound === 'muffled'));
      return tool('observe');
    },
    () => sdk.assistantText('看到大海啦'),
  );
  assert.equal(await h.api.pulse(true), 'completed');

  // Unbind with sightId: null, verify integrity & foreign keys
  const unbound = await h.send('place-sight', { placeId: teaId, objectId: winId, sightId: null });
  assert.deepEqual(unbound.world.items.find(i => i.id === winId).sights, []);
  assert.equal(h.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(h.db.prepare('PRAGMA foreign_key_check').get(), undefined);
});

test('R14-20 · P1-1 direct=0 catalog anchor isolation, P1-2 terrace sea clear & region gate, P2-2 configurePlaceSight replay shape', async t => {
  const h = await makeTownHost(t);
  await h.add('aa');
  const aaSession = (await h.state()).people[0].session;

  // 1. P1-1: Binding 'town_view' / 'lighthouse' onto a panel in a 'town' room must NOT pollute coastal 'square'
  assert.deepEqual((await h.state()).world.places.find(p => p.id === 'square').sights, []);
  const libRes = await h.send('build', { kind: 'house', name: '镇内书屋', placeId: 'square', regionId: 'town' });
  const libId = libRes.world.places.find(p => p.name === '镇内书屋').id;
  await h.send('build', { kind: 'item', name: '街景窗', placeId: libId, template: 'panel', sightId: 'town_view' });
  const winLighthouse = await h.send('build', { kind: 'item', name: '灯塔窗', placeId: libId, template: 'panel', sightId: 'lighthouse' });

  const townViewRow = h.db.prepare("SELECT id, placeId, direct FROM world_sights WHERE id='town_view'").get();
  assert.equal(townViewRow.direct, 0);
  const lighthouseRow = h.db.prepare("SELECT id, placeId, direct FROM world_sights WHERE id='lighthouse'").get();
  assert.equal(lighthouseRow.direct, 0);

  // square's view().places must still have no direct sights
  assert.deepEqual(winLighthouse.world.places.find(p => p.id === 'square').sights, []);

  // Move aa to square -> observe() must NOT see 小镇街景 or 灯塔远景
  for (const dst of ['海景露台', '潮池海岸', '灯塔广场']) {
    await h.turn(aaSession, `去${dst}`, i =>
      tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name === dst).destinationRef }));
  }
  let squareObs = null;
  await h.send('message', { room: aaSession, text: '看看广场周围', mention: null });
  h.reply.push(
    i => {
      const sights = parseSnap(i).scene.sights ?? [];
      assert.equal(sights.some(s => s.name === '小镇街景' || s.name === '灯塔远景'), false);
      return tool('observe');
    },
    i => {
      squareObs = parseOut(i);
      return sdk.assistantText('广场很宽敞');
    },
  );
  assert.equal(await h.api.pulse(true), 'completed');
  assert.equal((squareObs.sights ?? []).some(s => s.name === '小镇街景' || s.name === '灯塔远景'), false);

  // 2. P1-2: terrace initially has world_sights(id='sea', placeId='terrace', direct=1)
  const beforeTerrace = (await h.state()).world.places.find(p => p.id === 'terrace');
  assert.equal(beforeTerrace.regionId, 'coastal');
  assert.deepEqual(beforeTerrace.sights, ['海面']);

  // Changing terrace to 'town' without clearing direct sea sight MUST fail with INVALID_ARGUMENT
  const rejectTerrace = await h.send('place-sight', { placeId: 'terrace', regionId: 'town' }, 400);
  assert.equal(rejectTerrace.error, 'INVALID_ARGUMENT');

  // Clearing direct sea sight + changing terrace to 'town' in one request MUST succeed
  const clearReqId = randomUUID();
  const clearVer = (await h.state()).version;
  const cleared = await h.call('place-sight', { requestId: clearReqId, version: clearVer, placeId: 'terrace', regionId: 'town', sightId: null });
  assert.equal(cleared.placeId, 'terrace');
  assert.equal(cleared.regionId, 'town');
  assert.equal(Object.hasOwn(cleared, 'sightId'), true);
  assert.equal(cleared.sightId, null);
  assert.deepEqual(cleared.world.places.find(p => p.id === 'terrace').sights, []);
  // kitchen's casement still sees 海面
  assert.deepEqual(cleared.world.items.find(i => i.id === 'casement').sights, ['海面']);

  // P2-2: idempotent HTTP replay preserves exact response keys including sightId: null
  const clearedReplay = await h.call('place-sight', { requestId: clearReqId, version: clearVer, placeId: 'terrace', regionId: 'town', sightId: null });
  assert.equal(clearedReplay.receiptId, cleared.receiptId);
  assert.equal(Object.hasOwn(clearedReplay, 'sightId'), true);
  assert.equal(clearedReplay.sightId, null);

  // P2-2: direct worldManagement().configurePlaceSight() replay aligns shape with initial call
  const { worldManagement } = await import('../src/world-management.mjs');
  const mgmt = worldManagement({ db: h.db, worldInstanceId: h.worldInstanceId, bodyRule: 2 });
  const directReqId = randomUUID();
  const directVer = (await h.state()).version;
  h.db.exec('BEGIN IMMEDIATE');
  const firstDirect = mgmt.configurePlaceSight({ requestId: directReqId, version: directVer, placeId: 'terrace', sightId: null });
  const replayDirect = mgmt.configurePlaceSight({ requestId: directReqId, version: directVer, placeId: 'terrace', sightId: null });
  h.db.exec('COMMIT');
  assert.deepEqual(replayDirect, firstDirect);
  assert.equal(Object.hasOwn(replayDirect, 'sightId'), true);
  assert.equal(replayDirect.sightId, null);

  // Move aa back to terrace -> observe() must NOT see 海面
  for (const dst of ['潮池海岸', '海景露台']) {
    await h.turn(aaSession, `去${dst}`, i =>
      tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name === dst).destinationRef }));
  }
  let terraceObs = null;
  await h.send('message', { room: aaSession, text: '看看露台周围', mention: null });
  h.reply.push(
    i => {
      const sights = parseSnap(i).scene.sights ?? [];
      assert.equal(sights.some(s => s.name === '海面'), false);
      return tool('observe');
    },
    i => {
      terraceObs = parseOut(i);
      return sdk.assistantText('露台现在面向镇子');
    },
  );
  assert.equal(await h.api.pulse(true), 'completed');
  assert.equal((terraceObs.sights ?? []).some(s => s.name === '海面'), false);

  // Move aa to kitchen -> casement window STILL lets aa observe & focus 海面
  await h.turn(aaSession, '去小厨房', i =>
    tool('move', { destinationRef: parseSnap(i).scene.destinations.find(d => d.name === '小厨房').destinationRef }));
  let kitchenFocus = null;
  await h.send('message', { room: aaSession, text: '从朝海的窗看海', mention: null });
  h.reply.push(
    i => {
      const s = (parseSnap(i).scene.sights ?? []).find(x => x.name === '海面' && x.via === '朝海的窗');
      assert.ok(s);
      return tool('focus', { targetRef: s.sightRef, duration: 60 });
    },
    i => {
      kitchenFocus = parseOut(i);
      return sdk.assistantText('厨房窗外还是能看见海');
    },
  );
  assert.equal(await h.api.pulse(true), 'completed');
  assert.equal(kitchenFocus.status, 'accepted');
  assert.deepEqual((await h.state()).world.actors.find(a => a.id === 'aa').target, { kind: 'sight', name: '海面' });

  // Also check idempotent migration when world_sights lacks 'direct' column
  await h.api.close();
  const raw = new DatabaseSync(h.file);
  raw.exec(`
    PRAGMA foreign_keys=OFF;
    CREATE TABLE world_sights_legacy (
      id TEXT PRIMARY KEY, name TEXT NOT NULL,
      placeId TEXT NOT NULL REFERENCES world_places,
      focusable INTEGER NOT NULL DEFAULT 1 CHECK(focusable IN (0, 1))
    ) STRICT;
    INSERT INTO world_sights_legacy(id, name, placeId, focusable)
      SELECT id, name, placeId, focusable FROM world_sights;
    DROP TABLE world_sights;
    ALTER TABLE world_sights_legacy RENAME TO world_sights;
    PRAGMA foreign_keys=ON;
  `);
  raw.close();
  await h.restart();
  const cols = h.db.prepare('PRAGMA table_info(world_sights)').all().map(r => r.name);
  assert.ok(cols.includes('direct'));
  assert.equal(h.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(h.db.prepare('PRAGMA foreign_key_check').get(), undefined);
});
