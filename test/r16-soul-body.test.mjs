import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { planning } from '../src/planning.mjs';
import { createSocial } from '../src/social.mjs';
import { createWorldAgent } from '../src/world-agent.mjs';
import { createWorld } from '../src/world.mjs';
import { townWorld } from '../src/town-world.mjs';
import { material } from '../src/material.mjs';
import { bindResidents } from '../src/residents.mjs';
import { bindWorldPack } from '../src/world-pack-context.mjs';
import { perceptionCatalogVersion, perceptionTownTools } from '../src/tool-catalog.mjs';

// Synthetic I05 commands, real SQLite and world rules. The local coordinator
// below models only staging and presence; no SDK, host or provider is used.
const places = [
  { id: 'study', name: '书房', neighbors: ['hall', 'hidden'], temperature: 'cold' },
  { id: 'hall', name: '门厅', neighbors: ['study'], temperature: 'hot' },
  { id: 'hidden', name: '隔间', isPrivate: true, neighbors: ['study', 'far'] },
  { id: 'far', name: '远处', neighbors: ['hidden'] },
];
const actor = (personaId, name, opts) => ({ personaId, name, placeId: 'study', ...opts });
const local = actor('aa', '阿甲'), peer = actor('bb', '阿乙');
function fixture(t, worldInstanceId, at, { actors = [local, peer], items = [], objects, facilities, pack, bodyRule = 2 } = {}) {
  const store = openStore({ file: ':memory:', projectId: 'body', worldInstanceId, clock: () => 100 });
  t.after(store.close);
  const { db, tx } = store;
  if (pack) bindWorldPack(db, pack);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  db.exec(`CREATE TABLE world_clock(singleton INTEGER PRIMARY KEY, tick INTEGER NOT NULL);
    CREATE TABLE town_presence(personaId TEXT PRIMARY KEY,soulId TEXT,generation INTEGER,state TEXT)`);
  run('INSERT INTO world_clock VALUES(1,?)', at);
  const clock = () => one('SELECT tick FROM world_clock').tick;
  const advance = dt => tx(() => run('UPDATE world_clock SET tick=tick+?', dt));
  const people = runtime(store);
  const register = personaId => people.register({ personaId, profile: 'synthetic', tools: perceptionTownTools, catalogVersion: perceptionCatalogVersion });
  const deps = { ...store, clock, person: people.person, bodyRule };
  deps.publish = delivery(deps).publish;
  deps.body = material(deps);
  planning(deps); // Install the map's local schedule projections only.
  const world = createWorld({ ...deps, authorize: () => true, social: createSocial(deps), worldAgent: createWorldAgent(deps) });
  const geography = townWorld(deps);
  for (const { personaId } of actors) {
    register(personaId);
    run("INSERT INTO town_presence VALUES(?,?,1,'PRESENT')", personaId, `soul-${personaId}`);
  }
  world.seed({ places: pack?.places ?? places, actors, items, objects, facilities });
  const revoked = new Set();
  bindResidents(db, ({ personaId, soulId }) => !!soulId && !revoked.has(personaId));
  let seq = 0;
  const turn = (personaId = 'aa') => ({ personaId, worldInstanceId, turnId: `turn-${++seq}`, rootEventId: `root-${seq}`,
    leaseId: 'lease', attemptId: 'attempt', permissionVersion: 1, runtimeGeneration: 1, expiresAt: 1000, perceptionV8: true });
  const act = (c, name, args = {}, before) => world.dispatch(c, { name, args, callId: `call-${++seq}` }, before).visible;
  const view = c => act(c, 'observe');
  const map = id => tx(() => geography.view(id));
  const depart = ctx => tx(() => {
    const data = deps.body.depart(ctx);
    const receipt = geography.depart(ctx);
    assert.deepEqual(geography.depart(ctx), receipt);
    run("UPDATE town_presence SET state='AWAY' WHERE personaId=?", ctx.personaId);
    return JSON.parse(JSON.stringify(data));
  });
  const stage = (ctx, data) => tx(() => {
    run(`INSERT INTO town_presence VALUES(?,?,?,'STAGED') ON CONFLICT(personaId) DO UPDATE SET
      state='STAGED', generation=excluded.generation`, ctx.personaId, ctx.soulId, ctx.generation);
    geography.arrive(ctx);
    deps.body.arrive(ctx, data);
  });
  const activate = ctx => tx(() => {
    const receipt = geography.relocate({ ...ctx, tick: clock() });
    run("UPDATE town_presence SET state='PRESENT' WHERE personaId=?", ctx.personaId);
    return receipt;
  });
  return { db, one, run, tx, register, clock, advance, turn, act, view, map, geography, body: deps.body, revoked, depart, stage, activate };
}
const passage = (world, opts = {}) => ({ personaId: 'aa', name: '阿甲', soulId: 'soul-aa', generation: 2, transferId: 'cross-1',
  fromWorld: 'world-a', toWorld: 'world-b', sourceTick: world.clock(), tick: world.clock(), placeId: 'study', returning: false, ...opts });

test('R16-06 · release bed, freeze elapsed sleep, stage across different clocks and reland without counting the wait', t => {
  const a = fixture(t, 'world-a', 50000, { facilities: [{ id: 'bed', template: 'bed', name: '小床', placeId: 'study' }] });
  const b = fixture(t, 'world-b', 4, { actors: [peer] });
  const c = a.turn(), bed = a.view(c).facilities[0];
  assert.equal(a.act(c, 'use', { targetRef: bed.facilityRef, affordanceRef: bed.affordanceRef }).status, 'committed');
  assert.equal(a.act(c, 'sleep', { duration: 300 }).status, 'accepted');
  a.advance(91); // 30s preparing, 61s asleep, no clock pulse in between
  a.revoked.add('aa');
  assert.equal(a.body.advance(), 0);
  assert.equal(a.body.backlogged(), false);
  assert.deepEqual(a.body.snapshot(c), {});
  const ctx = passage(a);
  const data = a.depart(ctx);
  assert.equal(a.one('SELECT count(*) n FROM entity_occupancy').n, 0);
  assert.deepEqual({ ...a.one('SELECT status,progress,stage,due FROM mat_activities') },
    { status: 'cancelled', progress: 61, stage: 'awake', due: null });
  assert.equal(data.hunger * 360 + data.hungerSub, 1800 * 360 + 91 * 48);
  assert.equal(data.fatigue * 360 + data.fatigueSub, 1800 * 360 + 30 * 16 - 61 * 45 - Math.floor(61 * 45 / 4));
  assert.equal(data.thermalLoad, -91);
  assert.deepEqual(a.map('bb').actors.map(x => x.id), ['bb']);
  assert.equal(a.act(c, 'observe').reasonCode, 'FORBIDDEN');
  assert.deepEqual(b.geography.landings(), [{ id: 'study', name: '书房' }, { id: 'hall', name: '门厅' }]);
  b.register('traveler');
  const incoming = { ...ctx, personaId: 'traveler', tick: b.clock(), placeId: 'hall' };
  assert.throws(() => b.stage(incoming, { ...data, fatigue: -1 }), /BODY_FENCE/);
  assert.equal(b.one('SELECT count(*) n FROM world_actors').n, 1);
  b.stage(incoming, data);
  assert.deepEqual(b.map('bb').actors.map(x => x.id), ['bb']);
  b.advance(500);
  b.tx(() => b.run("DELETE FROM world_edges WHERE dst='hall'"));
  assert.throws(() => b.activate(incoming), /NOT_AVAILABLE/);
  assert.equal(b.one("SELECT state FROM town_presence WHERE personaId='traveler'").state, 'STAGED');
  const next = { ...incoming, placeId: 'study' };
  const receipt = b.activate(next);
  assert.deepEqual(b.tx(() => b.geography.relocate(next)), receipt);
  const row = b.one(`SELECT b.at,b.hunger,b.thirst,b.fatigue,d.place,d.actorRevision,d.at temperatureAt,a.revision
    FROM mat_bodies b JOIN mat_body_dimensions d USING(personaId) JOIN world_actors a ON a.id=b.personaId WHERE a.id='traveler'`);
  assert.deepEqual([row.at, row.temperatureAt, row.place, row.actorRevision], [504, 504, 'study', row.revision]);
  assert.deepEqual([row.hunger, row.thirst, row.fatigue], [data.hunger, data.thirst, data.fatigue]);
  assert.equal(b.one('SELECT count(*) n FROM world_crossings').n, 1);
  assert.equal(b.one('SELECT count(*) n FROM mat_activities').n, 0);
  assert.deepEqual(b.tx(() => b.geography.witnesses(next)), ['bb']);
  b.advance(10);
  const onward = b.depart(passage(b, { personaId: 'traveler', fromWorld: 'world-b', toWorld: 'world-a', transferId: 'cross-2' }));
  assert.equal(onward.hunger * 360 + onward.hungerSub, data.hunger * 360 + data.hungerSub + 480);
  assert.equal(onward.thermalLoad, -101);
});

test('R16-06 · private tree and one real page stay local, take and read again only via fresh references', t => {
  const a = fixture(t, 'world-a', 10, { bodyRule: 1,
    items: [{ id: 'book', name: '原书', kind: 'book', placeId: 'study', pages: ['第一页', '第二页', '第三页'] }],
    objects: [{ rule: 1, id: 'bag', name: '布包', shape: 'storage', capacity: 3, opened: false, holder: 'aa' },
      { rule: 1, id: 'cup', name: '水壶', shape: 'vessel', water: 2, capacity: 3, inside: 'bag', owner: 'aa' }] });
  const c = a.turn(), old = a.view(c).items[0].itemRef;
  const taken = a.act(c, 'take', { itemRef: old });
  assert.equal(a.act(c, 'read', { itemRef: taken.itemRef }).status, 'accepted');
  a.advance(89);
  a.tx(() => a.run("INSERT INTO entity_transient_occupancy VALUES('cup','aa','held',500)"));
  const data = a.depart(passage(a));
  assert.equal(a.one('SELECT count(*) n FROM entity_transient_occupancy').n, 0);
  assert.equal(a.one('SELECT count(*) n FROM entity_deposits').n, 2);
  assert.equal(a.one('SELECT count(*) n FROM world_entities WHERE holderId IS NOT NULL').n, 0);
  assert.equal(a.one('SELECT progress FROM mat_cursors').progress, 1);
  assert.doesNotMatch(JSON.stringify([data, a.map('bb'), a.view(a.turn('bb'))]), /布包|水壶|原书|第一页|第二页/);
  a.advance(4000);
  const back = passage(a, { returning: true, transferId: 'cross-2', fromWorld: 'world-b', toWorld: 'world-a', generation: 3 });
  a.stage(back, data);
  a.activate(back);
  const returned = a.turn(), view = a.view(returned);
  assert.deepEqual(view.inventory, []);
  assert.equal(a.one('SELECT hunger FROM mat_bodies WHERE personaId=?', 'aa').hunger, data.hunger);
  assert.equal(a.act(returned, 'take', { itemRef: old }).status, 'rejected');
  const root = view.items.find(i => i.name === '布包');
  assert.deepEqual(root.uses, ['take']);
  assert.equal(a.act(a.turn('bb'), 'take', { itemRef: root.itemRef }).status, 'rejected');
  assert.equal(a.act(returned, 'take', { itemRef: root.itemRef }).status, 'committed');
  assert.deepEqual({ ...a.one(`SELECT parentId,owner,portions FROM world_entities e JOIN entity_consumables c ON c.entityId=e.id WHERE e.id='cup'`) },
    { parentId: 'bag', owner: 'aa', portions: 2 });
  const book = view.items.find(i => i.name === '原书');
  assert.equal(a.act(returned, 'read', { itemRef: book.itemRef }).status, 'rejected');
  const fresh = a.act(returned, 'take', { itemRef: book.itemRef });
  assert.equal(a.one('SELECT count(*) n FROM entity_deposits').n, 0);
  assert.equal(a.act(returned, 'read', { itemRef: fresh.itemRef }).status, 'accepted');
  a.advance(60);
  assert.equal(a.body.advance(), 1);
  assert.equal(a.one('SELECT progress FROM mat_cursors').progress, 2);
  assert.deepEqual(a.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('R16-06 · witnesses require two presence proofs, line of sight, light and wakefulness; focus ends on departure', t => {
  const a = fixture(t, 'world-a', 20, { actors: [local, peer, actor('cc', '遮挡', { occluded: true }),
    actor('dd', '异地', { placeId: 'hall' }), actor('ee', '睡着', { asleep: true }), actor('ff', '已撤权'),
    actor('gg', '隔离', { isolatedZone: 'other' }), actor('hh', '休眠')] });
  a.revoked.add('ff');
  const observers = () => a.tx(() => a.geography.witnesses(passage(a)));
  assert.equal(a.act(a.turn('hh'), 'sleep', { duration: 600 }).status, 'accepted');
  const frozen = observers();
  assert.deepEqual(frozen, ['bb']);
  a.body.light('study', false);
  assert.deepEqual(observers(), []);
  a.body.light('study', true);
  const b = a.turn('bb'), v = a.view(b);
  assert.ok(!v.actors.some(i => i.name === '已撤权'));
  assert.equal(a.act(b, 'focus', { targetRef: v.actors.find(i => i.name === '阿甲').actorRef, duration: 120 }).status, 'accepted');
  a.advance(12);
  a.depart(passage(a));
  assert.deepEqual(frozen, ['bb']);
  assert.deepEqual({ ...a.one("SELECT progress,status FROM mat_activities WHERE personaId='bb'") }, { progress: 12, status: 'cancelled' });
  assert.equal(a.one("SELECT status FROM mat_activities WHERE personaId='hh'").status, 'active');
});

test('R16-06 · timed pack order stays at its station, with one debit, no remote output or stale collection', t => {
  const pack = Object.freeze({ id: 'orbit', places: [
    { id: 'lab', name: '工坊', regionId: 'ring', sheltered: true, neighbors: ['gate'] },
    { id: 'gate', name: '星门', regionId: 'ring', sheltered: true, neighbors: ['lab'] },
  ], regions: [{ id: 'ring', name: '内环', allowedNeighbors: ['ring'], availableSights: [] }], sights: [],
  environment: { enabled: false, cycleMode: 'perpetual_day', weatherKinds: [] }, ecology: { spawnPool: [] },
  catalog: { templates: ['workbench'], tagGroups: {}, protectedEntityIds: [], systemFixtures: [], defs: [
    { defId: 'fixture.bench', name: '操作台', kind: 'fixture', template: 'workbench', tags: [], affordances: ['assemble'] },
    { defId: 'part.blank', name: '坯料', kind: 'item', tags: ['blank'], affordances: [] },
    { defId: 'part.disk', name: '圆片', kind: 'item', tags: ['disk'], affordances: [] },
  ] }, recipes: [{ id: 'disk', name: '加工', applianceTemplates: ['workbench'], affordance: 'assemble', durationSec: 40,
    minInputs: 1, maxInputs: 1, requiredTags: ['blank'], outputDefId: 'part.disk', outputPortions: 2, flavorTags: [] }] });
  const a = fixture(t, 'world-a', 60, { pack, actors: [local, peer].map(p => ({ ...p, placeId: 'lab' })),
    facilities: [{ id: 'bench', defId: 'fixture.bench', name: '操作台', placeId: 'lab', template: 'workbench' }],
    items: [{ id: 'blank', defId: 'part.blank', name: '坯料', placeId: 'lab', kind: 'item' }] });
  assert.equal(a.geography.landings()[0].id, 'lab');
  const c = a.turn(), v = a.view(c), station = v.facilities[0];
  const args = { targetRef: station.facilityRef, affordanceRef: station.affordanceRef, inputRefs: [v.items[0].itemRef] };
  assert.equal(a.act(c, 'use', args).stage, 'processing');
  assert.equal(a.act(c, 'rest', { duration: 300 }).status, 'accepted');
  a.advance(13);
  const data = a.depart(passage(a));
  assert.equal(data.fatigue * 360 + data.fatigueSub, 1800 * 360 - 30 * 13);
  a.advance(300);
  assert.deepEqual({ ...a.one('SELECT remaining,personaId,placeId,readyAt FROM entity_craft_jobs') },
    { remaining: 2, personaId: 'aa', placeId: 'lab', readyAt: 100 });
  assert.equal(a.one("SELECT count(*) n FROM world_entities WHERE defId='part.disk'").n, 0);
  assert.doesNotMatch(JSON.stringify(a.view(a.turn('bb'))), /collect|圆片|坯料/);
  const back = passage(a, { returning: true, transferId: 'cross-2', fromWorld: 'world-b', toWorld: 'world-a', generation: 3, placeId: 'gate' });
  a.stage(back, data);
  a.activate(back);
  const returned = a.turn();
  assert.equal(a.act(returned, 'use', args).status, 'rejected');
  assert.equal(a.act(returned, 'move', { destinationRef: a.view(returned).destinations[0].destinationRef }).status, 'committed');
  const ready = a.view(returned).facilities[0];
  const take = { targetRef: ready.facilityRef, affordanceRef: ready.affordanceOptions.find(o => o.affordance === 'collect').affordanceRef, inputRefs: [] };
  assert.equal(a.act(a.turn('bb'), 'use', take).status, 'rejected');
  assert.equal(a.act(returned, 'use', take).status, 'committed');
  assert.equal(a.act(returned, 'use', take).status, 'rejected');
  assert.equal(a.one("SELECT count(*) n FROM world_entities WHERE defId='part.disk' AND holderId='aa'").n, 2);
  assert.equal(a.one('SELECT count(*) n FROM entity_craft_jobs').n, 0);
  assert.deepEqual(a.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('R16-06 · filter before scene limits and fence a revocation between observation and commit', t => {
  const a = fixture(t, 'world-a', 100, { items: [{ id: 'shell', name: '贝壳', placeId: 'study' }] });
  a.tx(() => {
    for (let i = 0; i < 80; i++) {
      a.run("INSERT INTO world_actors(id,place) VALUES(?,'study')", `absent-${i}`);
      a.run("INSERT INTO town_presence VALUES(?,?,1,'AWAY')", `absent-${i}`, `previous-${i}`);
    }
  });
  const c = a.turn(), view = a.view(c);
  assert.deepEqual(view.actors.map(p => p.name), ['阿乙']);
  assert.equal(a.act(c, 'take', { itemRef: view.items[0].itemRef }, () => a.revoked.add('aa')).reasonCode, 'FORBIDDEN');
  assert.equal(a.one("SELECT placeId FROM world_entities WHERE id='shell'").placeId, 'study');
  a.revoked.add('bb');
  assert.deepEqual(a.tx(() => a.geography.emptyMap()).actors, []);
});

test('R16-06 · failed departure rolls back paid time, stored roots, receipts and activity effects as a unit', t => {
  const a = fixture(t, 'world-a', 8, { items: [{ id: 'shell', name: '贝壳', placeId: 'study' }] });
  const c = a.turn();
  assert.equal(a.act(c, 'take', { itemRef: a.view(c).items[0].itemRef }).status, 'committed');
  assert.equal(a.act(c, 'rest', { duration: 180 }).status, 'accepted');
  a.advance(60);
  const before = a.one('SELECT * FROM mat_bodies WHERE personaId=?', 'aa');
  a.db.exec(`CREATE TEMP TRIGGER reject_crossing AFTER INSERT ON world_crossings BEGIN SELECT RAISE(ABORT,'cut'); END;`);
  assert.throws(() => a.depart(passage(a)), /cut/);
  assert.deepEqual(a.one('SELECT * FROM mat_bodies WHERE personaId=?', 'aa'), before);
  assert.equal(a.one('SELECT status FROM mat_activities').status, 'active');
  assert.equal(a.one('SELECT count(*) n FROM entity_deposits').n, 0);
  assert.equal(a.one("SELECT count(*) n FROM facts WHERE kind='activity.ended'").n, 0);
  assert.equal(a.one("SELECT holderId FROM world_entities WHERE id='shell'").holderId, 'aa');
  a.db.exec('DROP TRIGGER reject_crossing');
  a.depart(passage(a));
  assert.equal(a.one('SELECT progress FROM mat_activities').progress, 60);
  assert.equal(a.one("SELECT count(*) n FROM facts WHERE kind='activity.ended'").n, 1);
});
