import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, create, sdk, data, result, tool } from './ab-fixture.mjs';
import { universeFixture } from './r16-universe-fixture.mjs';
import { orbitPack } from './r16-orbit-fixture.mjs';
import { bionicCatalogVersion } from '../src/tool-catalog.mjs';
import { workshopScene } from '../src/town-scene.mjs';

const route = 'world/scene';
const request = { method: 'GET', path: '/town/' + route };
const access = () => ({ canRead: true, publicOnly: true, details: true });
const harbor = () => ({ viewer: access(), plugin: access(), permissionVersion: 3, grantGeneration: 2 });

test('Harbor · map reads cannot wake a town, refresh models, write a clock or count private commands', async t => {
  let refreshes = 0;
  const f = setup(t, { refreshModels: async () => { refreshes++; } });
  const empty = await f.call(route);
  assert.equal(empty.schema, 'ema.scene/v1');
  assert.equal(empty.preset, 'preset.seaside');
  assert.equal(empty.watermark.complete, true);
  assert.equal(empty.places.length, 6);
  assert.equal(empty.edges.length, 12);
  assert.deepEqual(empty.actors, []);
  assert.equal('weather' in empty || 'phase' in empty, false);
  assert.equal(empty.places.find(p => p.id === 'terrace').sheltered, false);
  assert.equal(empty.objects.find(o => o.id === 'square-lamp').lit, true);
  assert.ok(empty.objects.every(o => empty.places.some(p => p.id === o.place)));
  assert.ok(!empty.objects.some(o => o.id === 'cup-blue'));
  assert.equal(refreshes, 0);
  const { people: [person], sceneRefs } = await f.send('create', { ...create('reader'), name: '小杉' });
  const first = await f.call(route);
  const [ref] = Object.keys(sceneRefs);
  assert.equal(sceneRefs[ref], person.id);
  assert.deepEqual(first.actors, [{ id: ref, place: 'study', label: '小杉' }]);
  assert.ok(first.watermark.seq > empty.watermark.seq);
  assert.match(ref, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(first), /reader|海边读书|个人|profile|messages|session|avatar|contents|plans|templates|globalSeq|eventId/);
  await f.say(person.session, '这是私聊，不在地图上出现');
  const version = () => f.one('PRAGMA data_version').data_version;
  const before = [version(), refreshes];
  f.wait(70);
  for (let i = 0; i < 3; i++) {
    const { status, headers, body } = await f.handle(request);
    assert.equal(status, 200);
    assert.equal(headers['cache-control'], 'no-store, private');
    assert.deepEqual(body, { ...first, watermark: { ...first.watermark, generatedAt: f.args.clock() } });
  }
  assert.deepEqual([version(), refreshes], before);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n, 0);
  assert.deepEqual(f.requests, []);
  f.authorize(false);
  assert.equal((await f.handle(request)).status, 403);
});

test('Harbor · private, isolated or occluded rows and ungranted references disappear without side channels', async t => {
  const f = setup(t);
  await f.add('reader');
  const read = () => f.call(route);
  const initial = await read();
  assert.equal(initial.actors.length, 1);
  // Fault fixtures are local to this test and do not cross a production lock.
  f.db.exec("UPDATE social_actor_state SET occluded=1 WHERE personaId='reader'");
  assert.deepEqual((await read()).actors, []);
  assert.deepEqual((await f.state()).sceneRefs, {});
  f.db.exec(`UPDATE social_actor_state SET occluded=0 WHERE personaId='reader';
    UPDATE world_place_meta SET isPrivate=1 WHERE placeId='study';
    UPDATE world_place_meta SET isolatedZone='private' WHERE placeId='bedroom'`);
  const hidden = await read();
  assert.deepEqual(hidden.actors, []);
  assert.doesNotMatch(JSON.stringify(hidden), /study|bedroom|书房|卧室|暖光台灯|小杉|reader/);
  f.db.exec("UPDATE social_actors SET displayName='不可见更名' WHERE personaId='reader'");
  assert.deepEqual(await read(), hidden);
  f.db.exec('UPDATE world_place_meta SET isPrivate=1');
  const none = await read();
  for (const key of ['places', 'objects', 'actors', 'edges']) assert.deepEqual(none[key], []);
  assert.equal('preset' in none, false);
});

test('Harbor · independent plugin and viewer scope can only narrow current public rows', async t => {
  let grant = harbor();
  const f = setup(t, { sceneAuthority(identity) {
    assert.ok(Object.isFrozen(identity));
    assert.equal(identity.purpose, 'map');
    assert.equal(identity.pluginId, 'ema.harbor');
    return grant;
  } });
  await f.add('reader');
  grant.viewer.places = new Set(['study', 'terrace', 'kitchen']);
  grant.plugin.places = new Set(['study', 'terrace', 'bedroom']);
  grant.plugin.objects = new Set(['study-desk', 'pool']);
  grant.viewer.objects = new Set(['study-desk']);
  const view = await f.call(route);
  assert.equal(view.permissionVersion, 3);
  assert.deepEqual(view.places.map(p => p.id), ['study', 'terrace']);
  assert.deepEqual(view.objects, [{ id: 'study-desk', place: 'study', label: '临窗书桌' }]);
  assert.equal(view.edges.length, 2);
  assert.equal(view.actors.length, 1);
  grant.plugin.edges = new Map([['terrace', new Set(['study'])]]);
  assert.deepEqual((await f.call(route)).edges, [{ from: 'terrace', to: 'study' }]);
  for (const party of ['plugin', 'viewer']) {
    grant = harbor();
    grant[party].actors = new Set();
    grant[party].details = false;
    const basic = await f.call(route);
    assert.deepEqual(basic.actors, []);
    assert.doesNotMatch(JSON.stringify(basic), /sheltered|light|preset|"lit"/);
    grant[party].canRead = false;
    assert.deepEqual(await f.call(route, undefined, 403), { error: 'FORBIDDEN' });
  }
  grant = null;
  assert.equal((await f.handle(request)).status, 403);
  grant = { ...harbor(), permissionVersion: 4, grantGeneration: 3 };
  const next = await f.call(route);
  assert.equal(next.permissionVersion, 4);
  assert.equal(next.watermark.seq, 1);
  for (const more of [{ body: { purpose: 'admin' } }, { query: { viewer: 'owner' } },
    { headers: { 'sec-fetch-site': 'cross-site' } }, { headers: { 'x-ema-world': 'other' } }]) {
    assert.equal((await f.handle({ ...request, ...more })).status, 403);
  }
  assert.equal((await f.handle({ ...request, method: 'POST', headers: { 'content-type': 'application/json' } })).status, 404);
});

test('Harbor · the workshop never grants map access to a guest, member or ops view', async t => {
  for (const viewer of ['guest', 'member', 'ops']) {
    const f = setup(t, { viewer });
    assert.equal((await f.handle(request)).status, 403);
  }
});

test('Harbor · synthetic SDK chooses a native read, real receipt and phase determine the visible action', async t => {
  const grant = harbor();
  const f = setup(t, { catalogVersion: bionicCatalogVersion, bodyRule: 2, sceneAuthority: () => grant });
  const { session } = (await f.add('reader')).people[0];
  await f.say(session, '测试入座');
  f.reply.push(input => {
    const desk = data(input).scene.facilities.find(site => site.template === 'desk');
    return tool('use', { targetRef: desk.facilityRef, affordanceRef: desk.affordanceRef, inputRefs: [] }, 'take-seat');
  }, () => sdk.assistantText(''));
  await f.pulse(false);
  assert.equal(result(f.requests.at(-1)).affordance, 'sit');
  assert.equal('activity' in (await f.call(route)).actors[0], false);
  f.wait(6);
  await f.say(session, '测试阅读');
  f.reply.push(input => tool('read', { itemRef: data(input).scene.items.find(i => i.pages === 5).itemRef }, 'pick-book'),
    () => sdk.assistantText(''));
  await f.pulse(false);
  assert.equal(result(f.requests.at(-1)).status, 'accepted');
  const receipt = f.one(`SELECT n.receiptId,f.kind,o.recipientRef,o.purpose FROM native_calls n
    JOIN facts f ON f.receiptId=n.receiptId JOIN outbox o ON o.eventId=f.eventId
    WHERE n.callId='pick-book' AND f.kind='activity.started' AND o.consumerId='personal'`);
  assert.equal(receipt?.recipientRef, 'reader');
  assert.equal(receipt.purpose, 'memory');
  const active = await f.call(route);
  assert.equal(active.actors[0].activity, 'read');
  assert.equal(active.actors[0].usingFacilityId, 'study-desk');
  grant.plugin.objects = new Set(['pool']);
  const restricted = await f.call(route);
  assert.equal(restricted.actors[0].activity, 'read');
  assert.equal('usingFacilityId' in restricted.actors[0], false);
  delete grant.plugin.objects;
  assert.equal(JSON.stringify(active).includes(receipt.receiptId), false);
  assert.doesNotMatch(JSON.stringify(active), /pick-book|测试阅读|motion|activityId|expectedEndAt/);
  f.wait(185);
  await f.pulse(false);
  assert.equal(f.one("SELECT status FROM mat_activities WHERE action='read'").status, 'paused');
  const stopped = await f.call(route);
  assert.equal('activity' in stopped.actors[0], false);
  assert.equal('usingFacilityId' in stopped.actors[0], false);
  assert.equal(stopped.actors[0].id, active.actors[0].id);
});

test('Harbor · coincident sequence numbers never revive the previous authorization', () => {
  const grant = harbor();
  let now = 1000;
  const scene = workshopScene({ worldInstanceId: 'bay', databaseId: 'fixture',
    clock: () => now, basis: () => ({ scopeRef: 'a', runGeneration: 1, paused: false }),
    capture: () => ({ tick: 7, places: [], actors: [], items: [] }), authority: () => grant });
  const before = scene.read();
  now = 900;
  assert.equal(scene.read().watermark.generatedAt, 1000);
  grant.permissionVersion++;
  grant.grantGeneration++;
  const after = scene.read();
  assert.equal(before.watermark.seq, after.watermark.seq);
  assert.equal(scene.current(before), false);
  assert.equal(scene.current(after), true);
});

test('Harbor · a custom world never borrows seaside weather or visuals', async t => {
  const f = setup(t, { worldInstanceId: 'orbit-1', worldPack: orbitPack(), world: undefined });
  const s = await f.call(route);
  assert.deepEqual(s.places.map(p => p.id), ['deck', 'hub']);
  assert.equal(s.phase, 'day');
  assert.equal('weather' in s || 'preset' in s, false);
  assert.equal(s.objects.find(o => o.id === 'beacon').lit, true);
});

test('Harbor · separate worlds, frozen pause, stale generation and archived handles', async t => {
  const f = await universeFixture(t);
  const createWorld = () => f.req('world/create', null, { presetId: 'preset.seaside', version: '1.0.0' });
  await createWorld();
  await createWorld();
  let [a, b] = await f.list();
  await f.add(a, 'reader');
  await f.add(b, 'reader');
  const one = await f.req(route, a), two = await f.req(route, b);
  assert.equal(one.worldInstanceId, a.worldInstanceId);
  assert.notEqual(one.actors[0].id, two.actors[0].id);
  assert.equal(one.weather, 'clear');
  assert.ok(one.phase);
  await f.req(route, undefined, undefined, 409);
  await f.req(route, { ...a, scope: b.scope }, undefined, 409);
  await f.req(route, a, undefined, 403, { scope: a.scope });
  async function change(mode) {
    const { worldInstanceId, revision, scope, runGeneration } = a;
    await f.req('world/mode', null, { worldInstanceId, revision, scope, runGeneration, mode });
    await f.req(route, a, undefined, 409);
    [a] = await f.list();
  }
  await change('paused');
  const paused = await f.req(route, a);
  assert.deepEqual(paused.clock, { rate: 0, paused: true });
  f.advance(300);
  const frozen = await f.req(route, a);
  assert.deepEqual(frozen, { ...paused, watermark: { ...paused.watermark,
    generatedAt: paused.watermark.generatedAt + 300000 } });
  await f.req('message', a, {}, 409);
  await change('normal');
  assert.equal((await f.req(route, a)).clock.paused, false);
  await change('archived');
  await f.req(route, a, undefined, 409);
  assert.equal((await f.req(route, b)).worldInstanceId, b.worldInstanceId);
  assert.equal(f.calls(), 0);
});

test('Harbor · revocation while awaiting the town response cannot publish the stale snapshot', async t => {
  const grant = harbor();
  let revoke = false;
  const f = await universeFixture(t, { sceneAuthority() {
    if (revoke) queueMicrotask(() => { grant.plugin.canRead = false; });
    return grant;
  } });
  await f.req('world/create', null, { presetId: 'preset.seaside', version: '1.0.0' });
  const [w] = await f.list();
  await f.req(route, w);
  revoke = true;
  assert.deepEqual(await f.req(route, w, undefined, 403), { error: 'FORBIDDEN' });
});
