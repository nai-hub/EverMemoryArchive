import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCore } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { fixturePolicy } from '../src/gate.mjs';
import { townWorld } from '../src/town-world.mjs';

// S-DET. The SDK only carries synthetic calls through core's normal I05 route.
// No provider, wall clock, production archive or actual I11 account is used.
const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js'));
const policy = { ...fixturePolicy, textBytes: 16384, outputUnits: 1024, taskBudget: 100000,
  rootBudget: 100000, personaAttempts: 32, worldAttempts: 48, sharedAttempts: 48,
  personaBudget: 600000, worldBudget: 800000, sharedBudget: 800000 };
const tools = ['observe', 'move', 'read', 'rest', 'eat', 'drink', 'take', 'changePlan', 'rememberIntent', 'say'];
const route = { channelPluginId: 'web', accountRef: 'acc', ownerId: 'owner', externalConversationRef: 'dm',
  senderRef: 'user', audienceRef: 'aa', scope: 'private', bindingVersion: 1 };
const library = { requestId: 'lib', version: 5, kind: 'facility', name: '图书馆', placeId: 'study', region: '东区', texture: true };
const book = { requestId: 'book', version: 9, kind: 'book', name: '潮汐表', pages: ['第一段未读原文', '第二段未读原文'] };

function fixture(t, { disk = false, seed = true, worldAgentEnabled = false } = {}) {
  const dir = disk && mkdtempSync(join(tmpdir(), 'ema-town-world-'));
  const options = { file: dir ? join(dir, 'fixture.sqlite') : ':memory:', projectId: 'test',
    worldInstanceId: 'test-town', clock: () => 1000, policy, worldAgentEnabled };
  const f = {};
  function open() {
    const store = openStore(options);
    const core = openCore({ ...options, store });
    const town = townWorld(store);
    Object.assign(f, { ...store, store, core, town });
  }
  open();
  t.after(() => {
    f.core.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  f.reopen = () => { f.core.close(); open(); };
  f.one = (sql, ...args) => f.db.prepare(sql).get(...args);
  f.changes = () => f.one('SELECT total_changes() n').n;
  f.build = cmd => f.tx(() => f.town.build(cmd));
  f.view = (personaId = 'aa') => f.tx(() => f.town.view(personaId));
  f.register = personaId => f.core.register({ personaId, tools, profile: '保密人格\n内心独白' });
  f.join = personaId => f.tx(() => f.town.join(personaId));
  f.core.advance(100);
  f.register('aa');
  if (seed) f.core.seed({ places: [
    { id: 'study', name: '书房', neighbors: ['square', 'private'] },
    { id: 'square', name: '广场', neighbors: ['study'] },
    { id: 'private', name: '私密地点', isPrivate: true, neighbors: ['study'] },
  ], actors: [{ personaId: 'aa', name: '甲', placeId: 'study' }], items: [
    { id: 'shell', placeId: 'study', name: '贝壳' }, { id: 'hidden', placeId: 'private', name: '私密物品' },
  ] });
  let seq = 0;
  f.act = async (personaId, name, args, message) => {
    const call = `call-${++seq}`;
    f.tx(() => {
      const wake = f.core.signal({ personaId, sourceId: call, deadline: 61000,
        contentRef: 'fixture', route: message ? route : null });
      f.core.incoming(wake, message);
    });
    let input, result;
    const out = await f.core.run(personaId, { sdk, synthetic: async ({ wire }) => {
      const request = JSON.parse(wire);
      if (!input) {
        input = request.input;
        return sdk.toolCall({ name, toolCallId: call, arguments: JSON.stringify(args(input)) });
      }
      result = JSON.parse(request.messages.find(m => m.type === 'tool_call_output').output);
      return sdk.assistantText('');
    } });
    assert.equal(out.outcome, 'silent');
    assert.ok(result);
    return { input, result };
  };
  return f;
}
const move = name => ({ scene }) => ({ destinationRef: scene.destinations.find(p => p.name === name).destinationRef });
const use = name => ({ scene }) => ({ itemRef: scene.items.find(i => i.name === name).itemRef });

test('W01/W03/W04/T3 追加后可从两端往返，重开重放不添副本，阅读进度只到亲历的一页', async t => {
  const f = fixture(t, { disk: true });
  f.register('bb');
  const arrival = f.join('bb');
  assert.ok(arrival.receiptId);
  assert.equal(f.one('SELECT at FROM mat_bodies WHERE personaId=?', 'bb').at, 100);
  assert.equal((await f.act('aa', 'rest', () => ({ duration: 300 }))).result.status, 'accepted');
  const before = f.one('SELECT * FROM mat_activities');
  const old = f.one('SELECT count(*) n FROM facts');
  const lib = f.build(library);
  const put = { ...book, placeId: lib.id };
  const copy = f.build(put);
  assert.ok(copy.receiptId && lib.receiptId && copy.receiptId !== lib.receiptId);
  assert.equal(f.one('SELECT source FROM town_builds WHERE receiptId=? AND version=9', copy.receiptId).source, 'I11');
  assert.equal(f.one('SELECT count(*) n FROM facts').n, old.n + 2);
  assert.equal(f.one("SELECT count(*) n FROM experiences WHERE source='construction.created'").n, 0);
  assert.deepEqual(f.one('SELECT * FROM mat_activities'), before);
  assert.equal(f.one('SELECT count(*) n FROM appointments').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM mat_cursors').n, 0);
  const view = f.view();
  assert.deepEqual(view.places.find(p => p.id === lib.id), { id: lib.id, name: '图书馆', neighbors: ['study'],
    kind: 'facility', region: '东区', texture: true, light: true });
  assert.ok(view.places.find(p => p.id === 'study').neighbors.includes(lib.id));
  assert.deepEqual(view.items.find(i => i.id === copy.id), { id: copy.id, defId: 'book.custom', name: '潮汐表', kind: 'book', placeId: lib.id, texture: false });
  assert.equal(view.events.length, 2);
  f.reopen();
  assert.deepEqual(f.build(library), lib);
  assert.deepEqual(f.build(put), copy);
  assert.throws(() => f.build({ ...put, pages: ['另一本'] }), /CONFLICT/);
  assert.deepEqual(f.view(), view);
  const trip = await f.act('bb', 'move', move('图书馆'));
  assert.doesNotMatch(JSON.stringify(trip.input.scene), /潮汐表|未读原文/);
  assert.equal(trip.result.status, 'committed');
  assert.deepEqual(f.join('bb'), arrival);
  const read = await f.act('bb', 'read', use('潮汐表'));
  assert.equal(read.result.status, 'accepted');
  assert.equal(read.result.activity.progress, 0);
  assert.doesNotMatch(JSON.stringify(read.input.scene), /未读原文/);
  f.core.advance(160);
  const after = f.core.life({ worldInstanceId: f.worldInstanceId, personaId: 'bb', permissionVersion: 1, runtimeGeneration: 1 });
  assert.equal(after.activity.text, book.pages[0]);
  assert.equal(after.activity.progress, 1);
  assert.deepEqual(f.view().actors, [{ id: 'aa', placeId: 'study', activity: 'rest' },
    { id: 'bb', placeId: lib.id, activity: 'read' }]);
  assert.doesNotMatch(JSON.stringify(f.view('bb')), /未读原文|保密人格|内心独白|progress|hunger|turnId/);
  f.core.advance(220);
  assert.equal((await f.act('bb', 'move', move('书房'))).result.status, 'committed');
  assert.equal(f.one('SELECT count(*) n FROM mat_cursors WHERE personaId=?', 'aa').n, 0);
  assert.equal(f.one('PRAGMA foreign_key_check'), undefined);
});

test('W05–W07 预置扩建、住宅、普通物品、物资来源与实际消耗，重投不补回已用库存', async t => {
  const f = fixture(t);
  const start = f.one('SELECT * FROM mat_bodies');
  const park = f.build({ ...library, requestId: 'park', kind: 'place', name: '公园', texture: false });
  const home = f.build({ ...library, requestId: 'home', kind: 'house', name: '小屋', placeId: park.id });
  const item = f.build({ requestId: 'stone', version: 7, kind: 'item', name: '石头', placeId: home.id, texture: true });
  const water = { requestId: 'water', version: 8, placeId: 'study', name: '水', kind: 'water' };
  const supply = f.build(water);
  f.build({ ...water, requestId: 'food', version: 9, kind: 'food', name: '饭', portions: 2 });
  assert.deepEqual(f.one('SELECT * FROM mat_bodies'), start);
  const v = f.view();
  assert.equal(v.places.find(p => p.id === home.id).kind, 'house');
  assert.equal(v.places.find(p => p.id === park.id).texture, false);
  assert.equal(v.items.find(i => i.id === item.id).texture, true);
  assert.deepEqual(v.actors, [{ id: 'aa', placeId: 'study' }]);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n, 0);
  assert.equal((await f.act('aa', 'drink', use('水'))).result.portions, 0);
  assert.equal((await f.act('aa', 'eat', use('饭'))).result.portions, 1);
  assert.deepEqual(f.build(water), supply);
  assert.ok(!f.view().items.some(i => i.id === supply.id));
  assert.equal(f.view().items.find(i => i.name === '饭').portions, 1);
  assert.equal(f.one(`SELECT m.portions FROM town_builds b JOIN entity_consumables m ON m.entityId=b.objectId
    WHERE b.receiptId=? AND b.portions=1`, supply.receiptId).portions, 0);
  assert.equal(f.one('PRAGMA foreign_key_check'), undefined);
});

test('W02/W08 只看所选角色的公开移动回执，私聊、个人提醒、记忆、现场发言正文均不投到地图', async t => {
  const f = fixture(t);
  f.register('bb');
  f.join('bb');
  const plan = (startAt, reminder = false) => ({ scene, plan }) => ({ operation: 'add', planRef: plan.planRef,
    goalRef: reminder ? plan.intentions[0].intentRef : scene.destinations.find(p => p.name === '广场').destinationRef,
    timeWindow: { startAt, endAt: startAt + 50, timeZone: 'UTC' } });
  const privatePlan = await f.act('aa', 'changePlan', plan(500), '私聊秘密');
  assert.equal(privatePlan.result.status, 'scheduled');
  await f.act('aa', 'rememberIntent', () => ({ operation: 'create', text: '个人秘密' }));
  assert.equal((await f.act('aa', 'changePlan', plan(600, true))).result.status, 'scheduled');
  assert.equal((await f.act('aa', 'say', () => ({ text: '现场秘密' }))).result.status, 'committed');
  f.core.drain();
  assert.ok(f.one('SELECT count(*) n FROM experiences').n > 0);
  assert.deepEqual(f.view().plans, []);
  assert.equal((await f.act('aa', 'changePlan', plan(200))).result.status, 'scheduled');
  assert.deepEqual(f.view().plans, [{ at: 200, text: '移动计划', status: 'scheduled' }]);
  assert.deepEqual(f.view('bb').plans, []);
  assert.equal(f.view().actors[0].placeId, 'study');
  assert.deepEqual(f.view().events, [{at:100,text:'现场交流 · 书房 有人说话'}]);
  assert.doesNotMatch(JSON.stringify(f.view()), /秘密|保密人格|独白|turnId|goal|permissionVersion/);
  f.core.advance(200);
  assert.equal(f.view().actors[0].placeId, 'square');
  assert.deepEqual(f.view().plans, [{ at: 200, text: '移动计划', status: 'completed' }]);
  f.core.setPlaceMeta('square', { isPrivate: true });
  assert.deepEqual(f.view().plans, []);
  assert.deepEqual(f.view().actors, [{ id: 'bb', placeId: 'study' }]);
  assert.doesNotMatch(JSON.stringify(f.view()), /广场|square|private|私密/);
});

test('W01/W08/W09 物理投影按当前可见范围裁剪，100 次刷新零写入、零唤醒', async t => {
  const f = fixture(t);
  f.register('bb');
  f.join('bb');
  const lib = f.build(library);
  f.build({ ...book, placeId: lib.id });
  await f.act('bb', 'take', use('贝壳'));
  f.core.setActorState('bb', { occluded: true });
  f.core.setPlaceMeta(lib.id, { isPrivate: true });
  const changes = f.changes();
  assert.throws(() => f.build(library), /NOT_AVAILABLE/);
  const view = f.view();
  assert.deepEqual(Object.keys(view), ['tick', 'places', 'items', 'actors', 'events', 'plans']);
  assert.deepEqual(view.places.find(p => p.id === 'study').neighbors, ['square']);
  assert.deepEqual(view.items, []);
  assert.deepEqual(view.actors, [{ id: 'aa', placeId: 'study' }]);
  assert.deepEqual(view.events, []);
  assert.doesNotMatch(JSON.stringify(view), /private|私密|贝壳|bb|图书馆|潮汐|东区/);
  for (let n = 0; n < 100; n++) assert.deepEqual(f.view(), view);
  assert.equal(f.changes(), changes);
  f.core.setActorState('bb', { occluded: false, isolatedZone: 'private' });
  assert.deepEqual(f.view().actors, view.actors);
  f.core.rotate('bb', 1, { enabled: false, tools });
  assert.throws(() => f.view('bb'), /FORBIDDEN/);
  assert.throws(() => f.join('bb'), /FORBIDDEN/);
});

test('W09/W10/T4 管理请求不能执行角色动作、越界建设、探测私密空间或切换世界', t => {
  const f = fixture(t);
  const before = f.view(), changes = f.changes();
  for (const kind of ['move', 'take', 'read', 'changePlan', 'rememberIntent', 'post', 'advance', 'sleep', 'light', 'proposeEvent']) {
    assert.throws(() => f.build({ ...library, kind }), /INVALID_ARGUMENT/);
  }
  for (const patch of [{ holder: 'aa' }, { personaId: 'aa' }, { action: 'move' }, { lit: false }, { pages: ['x'] },
    { tools }, { neighbors: ['private'] }, { portions: 1 }, { region: '' }, { region: '城'.repeat(21) },
    { requestId: '' }, { version: -1 }, { version: 0.1 }, { version: '1' }, { placeId: [] }, { name: '\0' },
    { name: '\ud800' }, { texture: 'https://example.invalid' }, { texture: 0 }, { name: ' ' }, { name: 'x'.repeat(257) }]) {
    assert.throws(() => f.build({ ...library, ...patch }), /INVALID_ARGUMENT/);
  }
  for (const pages of [[], [''], ['\0'], ['x'.repeat(1025)], '原文', [false], new Array(1), Array(257).fill('x')]) {
    assert.throws(() => f.build({ ...book, placeId: 'study', pages }), /INVALID_ARGUMENT/);
  }
  for (const portions of [null, '1', 0, 1.5, 1001]) {
    assert.throws(() => f.build({ kind: 'food', requestId: 'f', version: 1, placeId: 'study', name: '饭', portions }), /INVALID_ARGUMENT/);
  }
  for (const placeId of ['private', 'missing']) {
    assert.throws(() => f.build({ ...library, placeId }), /NOT_AVAILABLE/);
    assert.throws(() => f.build({ ...book, placeId }), /NOT_AVAILABLE/);
  }
  assert.throws(() => f.town.build(library), /FORBIDDEN/);
  assert.throws(() => f.town.join('aa'), /FORBIDDEN/);
  assert.throws(() => f.town.view('aa'), /FORBIDDEN/);
  assert.throws(() => f.join('aa'), /CONFLICT/);
  assert.throws(() => f.join('unknown'), /FORBIDDEN/);
  assert.throws(() => f.view('unknown'), /FORBIDDEN/);
  assert.throws(() => townWorld({ ...f.store, worldInstanceId: 'another' }), /FORBIDDEN/);
  assert.deepEqual(f.view(), before);
  assert.equal(f.changes(), changes);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM world_calls').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM outbox').n, 0);
});

test('未 seed 不能追加，事务失败回滚全部角色、路径、书页和回执，重试仍可提交', t => {
  const empty = fixture(t, { seed: false });
  assert.throws(() => empty.join('aa'), /NOT_AVAILABLE/);
  assert.throws(() => empty.build(library), /NOT_AVAILABLE/);
  const f = fixture(t);
  f.register('bb');
  const before = f.view();
  const tx = () => {
    const world = townWorld({ ...f.store, tx: () => assert.fail('nested tx') });
    world.join('bb');
    const lib = world.build(library);
    world.build({ ...book, placeId: lib.id });
  };
  assert.throws(() => f.tx(() => { tx(); throw Error('fixture rollback'); }), /fixture rollback/);
  assert.deepEqual(f.view(), before);
  for (const table of ['town_arrivals', 'town_builds', 'entity_consumables', 'entity_readables', 'mat_pages']) {
    assert.equal(f.one(`SELECT count(*) n FROM ${table}`).n, 0);
  }
  f.tx(tx);
  assert.equal(f.view().actors.length, 2);
  assert.equal(f.one('SELECT count(*) n FROM mat_pages').n, 2);
  assert.equal(f.one('PRAGMA foreign_key_check'), undefined);
});

test('W03/W04 世界容量边界拒绝新写入，已提交请求在满载时仍可重放', t => {
  const f = fixture(t);
  const lib = f.build(library);
  const first = { ...book, placeId: lib.id, pages: Array(256).fill('页'.repeat(1024)) };
  const copy = f.build(first);
  f.tx(() => {
    for (let i = 1; i < 64; i++) f.town.build({ kind: 'water', name: `水${i}`, placeId: lib.id,
      version: 20 + i, requestId: `water${i}`, portions: 1000 });
    for (let i = 4; i < 64; i++) f.town.build({ ...library, name: `设施${i}`, requestId: `place${i}`, version: 90 + i });
  });
  assert.throws(() => f.build({ ...book, requestId: 'overflow-item', placeId: lib.id }), /NOT_AVAILABLE/);
  assert.throws(() => f.build({ ...library, requestId: 'overflow-place' }), /NOT_AVAILABLE/);
  assert.deepEqual(f.build(first), copy);
  assert.deepEqual(f.build(library), lib);
  const view = f.view();
  assert.equal(view.events.length, 32);
  assert.equal(view.items.filter(i => i.placeId === lib.id).length, 64);
  assert.equal(view.places.length, 63); // Private room excluded.
  assert.equal(f.one('SELECT count(*) n FROM mat_pages').n, 256);
  assert.doesNotMatch(JSON.stringify(view), /页页页/);
});

test('W08 新馆接入已有环境规则，预告不冒充停电，恢复光照不代为续读', async t => {
  const f = fixture(t, { worldAgentEnabled: true });
  const { id: scopePlaceId } = f.build(library);
  f.build({ ...book, placeId: scopePlaceId });
  await f.act('aa', 'move', move('图书馆'));
  await f.act('aa', 'read', use('潮汐表'));
  const allowedKinds = ['blackout'];
  const effectiveWindow = { startAt: 150, endAt: 190, timeZone: 'UTC' };
  f.core.worldAgent.registerSource({ sourceId: 'fixture', kind: 'facility_maintenance', scopePlaceId,
    allowedKinds, validFrom: 100, validUntil: 300 });
  const { opportunityId } = f.core.worldAgent.createOpportunity({ naturalKey: 'test', reasonClass: 'facility',
    scopePlaceId, allowedKinds, submitWindow: { startAt: 100, endAt: 120, timeZone: 'UTC' }, effectiveWindow });
  let first = true;
  const response = await f.core.runWorldAgent(opportunityId, { sdk, synthetic: async ({ wire }) => {
    if (!first) return sdk.assistantText('');
    first = false;
    const { opportunity, sources } = JSON.parse(wire).input.publicContext;
    return sdk.toolCall({ name: 'proposeEvent', toolCallId: 'outage', arguments: JSON.stringify({
      kind: 'blackout', opportunityRef: opportunity.opportunityRef, scopeRef: opportunity.scopeRef,
      recoveryRef: opportunity.recoveryRef, sourceRef: sources[0].sourceRef, effectiveWindow }) });
  } });
  assert.equal(response.proposed, true);
  const light = () => f.view().places.find(p => p.id === scopePlaceId).light;
  assert.equal(light(), true);
  assert.doesNotMatch(JSON.stringify(f.view()), /停电/);
  f.core.advance(150);
  assert.equal(light(), false);
  assert.deepEqual(f.view().events[0], { at: 150, text: '图书馆 · 停电' });
  f.core.advance(190);
  assert.equal(light(), true);
  assert.deepEqual(f.view().events[0], { at: 190, text: '图书馆 · 停电结束' });
  assert.equal(f.view().actors[0].activity, undefined);
  assert.equal(f.one('SELECT status FROM mat_activities').status, 'paused');
  assert.equal(f.one('SELECT count(*) n FROM mat_cursors').n, 0);
});

test('W01/W10 新成员沿用注册身份和当前世界时刻，达到同地中断上限后不重置既有成员', t => {
  const f = fixture(t);
  f.core.advance(420);
  for (let i = 1; i < 16; i++) {
    f.register(`new-${i}`);
    f.join(`new-${i}`);
  }
  assert.equal(f.view().actors.length, 16);
  assert.equal(f.one('SELECT count(*) n FROM mat_bodies WHERE at=420').n, 15);
  assert.equal(f.one('SELECT count(*) n FROM social_actors WHERE displayName LIKE ?', '%保密%').n, 0);
  f.register('overflow');
  const before = f.changes();
  assert.throws(() => f.join('overflow'), /NOT_AVAILABLE/);
  assert.throws(() => f.view('overflow'), /FORBIDDEN/);
  assert.ok(f.join('new-1').receiptId);
  assert.equal(f.changes(), before);
});
