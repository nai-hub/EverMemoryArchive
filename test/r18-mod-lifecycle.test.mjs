import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { material } from '../src/material.mjs';
import { delivery } from '../src/delivery.mjs';
import { perceptionCatalogVersion, perceptionTownTools } from '../src/tool-catalog.mjs';
import { createWorld, installWorldPack } from '../src/world.mjs';
import * as protocol from '../src/world-pack.mjs';
import { worldPackOf, catalogPack } from '../src/world-pack-context.mjs';
import { getDef, fixtureTemplatesList, ingredientCatalogList } from '../src/item-catalog.mjs';
import { buildFacility } from '../src/object-rules.mjs';
import { sha256, zip } from '../src/world-pack-archive.mjs';
import { createModState } from '../src/mod-state.mjs';
import { orbitPack } from './r16-orbit-fixture.mjs';

const coil = { defId: 'coil', name: '线圈', kind: 'material', tags: ['coil'], salienceTier: 2, affordances: [] };
const station = { ...coil, defId: 'station', name: '绕线台', kind: 'fixture', template: 'winder', affordances: ['wind'] };
const recipe = { id: 'wind', name: '绕线', applianceTemplates: ['winder'], affordance: 'wind', durationSec: 0,
  minInputs: 1, maxInputs: 2, requiredTags: ['alloy'], outputDefId: 'coil', outputPortions: 1 };
function archive(id = 'sample.wire', defs = [coil, station], recipes = [recipe], dependencies = []) {
  const bytes = Buffer.from(JSON.stringify({ schema: 'ema.content/v1', defs, recipes }));
  const manifest = { schema: 'ema.mod/v1', id, version: '1.0.0', emaApi: '^1.0.0', layers: ['L1'],
    requires: dependencies.map(id => ({ id, versionRange: '^1.0.0' })),
    files: [{ path: 'content.json', size: bytes.length, sha256: sha256(bytes) }] };
  return zip([['mod.json', Buffer.from(JSON.stringify(manifest))], ['content.json', bytes]]).toString('base64');
}
function fixture(t, worldInstanceId = 'A', base = orbitPack(), file = ':memory:') {
  const store = openStore({ projectId: 'test', worldInstanceId, file, clock: () => 1000 });
  t.after(store.close);
  const { db, tx } = store;
  const grant = { subject: 'owner', permissionVersion: 1, runGeneration: 2, scope: 'scope', worldInstanceId, canRead: true, canManage: true };
  let authority = () => grant;
  const create = () => createModState({ store, worldInstanceId, authority: () => authority() });
  const mods = tx(() => {
    installWorldPack(db, worldInstanceId, protocol.validateWorldPack(base), 1, protocol);
    return create();
  });
  const confirm = archives => {
    const { revision, summary } = mods.preview({ archives });
    return { revision, summary, requestId: randomUUID(), archives };
  };
  const change = archives => mods.apply(confirm(archives));
  return { store, mods, db, tx, grant, confirm, change, create, provider(fn) { authority = fn; } };
}
function kernel({ store, db, tx }) {
  db.exec(`CREATE TABLE IF NOT EXISTS world_clock(tick INTEGER NOT NULL);
    INSERT INTO world_clock SELECT 1200 WHERE NOT EXISTS(SELECT 1 FROM world_clock)`);
  const clock = () => db.prepare('SELECT tick FROM world_clock').get().tick;
  const people = runtime(store), deps = { ...store, person: people.person, clock };
  const { publish } = delivery(deps);
  const body = material({ ...deps, publish });
  const world = createWorld({ ...deps, body, publish, authorize: c => !!people.person(c.personaId)?.enabled });
  const personaId = 'one';
  if (!db.prepare('SELECT 1 FROM world_seed').get()) {
    people.register({ personaId, profile: 'test', tools: perceptionTownTools, catalogVersion: perceptionCatalogVersion });
    world.seed({ ...protocol.worldSeed(worldPackOf(db)), actors: [{ personaId, placeId: 'hub' }] });
  }
  const actor = { personaId, worldInstanceId: store.worldInstanceId, turnId: randomUUID(), rootEventId: 'root',
    permissionVersion: 1, runtimeGeneration: 1, leaseId: 'L', attemptId: 'A', expiresAt: 60000, perceptionV8: true };
  const act = (name, args) => world.dispatch(actor, { name, args, callId: randomUUID() }).visible;
  return { act, observe: () => act('observe', {}), place: () => tx(() => buildFacility(db, {
    id: 'winder', name: '绕线台', template: 'sample.wire.winder', placeId: 'hub' })) };
}
const noTables = db => assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name GLOB 'world_mod*'").get().n, 0);
const error = code => ({ code });

test('R18-13 · a frozen same-template pair, no reseed, live catalog, disabled instances and old references', t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'ema-mod-world-'));
  t.after(() => dir.remove());
  const file = join(dir.path, 'test.sqlite');
  const a = fixture(t, 'A', orbitPack(), file), b = fixture(t, 'B');
  const k = kernel(a);
  kernel(b);
  const manifest = db => db.prepare('SELECT * FROM world_pack_manifests').get();
  const count = db => db.prepare('SELECT count(*) n FROM world_entities').get().n;
  const before = manifest(a.db), n = count(a.db);
  const archives = [archive()], body = a.confirm(archives);
  assert.equal(getDef('sample.wire.coil', a.db), null);
  assert.throws(() => b.mods.apply(body), error('MOD_STALE'));
  noTables(a.db); noTables(b.db);
  const result = a.mods.apply(body);
  assert.equal(result.revision, 1);
  assert.ok(Object.isFrozen(getDef('sample.wire.coil', a.db)));
  assert.equal(getDef('sample.wire.coil', b.db), null);
  assert.equal(getDef('sample.wire.coil'), null);
  assert.equal(count(a.db), n);
  assert.equal(catalogPack(a.db).recipes.at(-1).outputDefId, 'sample.wire.coil');
  k.place();
  const use = view => {
    const fac = view.facilities.find(f => f.name === station.name);
    return { targetRef: fac.facilityRef, affordanceRef: fac.affordanceRef,
      inputRefs: [view.items.find(i => i.name === '合金').itemRef] };
  };
  const first = use(k.observe());
  a.change([]);
  assert.equal(k.observe().facilities.find(f => f.name === station.name).affordanceRef, undefined);
  assert.equal(getDef('sample.wire.coil', a.db), null);
  a.change(archives);
  assert.equal(k.act('use', first).status, 'rejected');
  assert.equal(k.act('use', use(k.observe())).output.name, coil.name);
  const inventory = a.db.prepare('SELECT id,defId,holderId FROM world_entities ORDER BY id').all();
  assert.equal(inventory.filter(row => row.defId === 'sample.wire.coil').length, 1);
  assert.deepEqual(manifest(a.db), before);
  a.store.close();
  const reopened = fixture(t, 'A', orbitPack(), file);
  kernel(reopened);
  assert.equal(reopened.mods.list().revision, 3);
  assert.equal(reopened.mods.apply(body).receiptId, result.receiptId);
  assert.equal(getDef('sample.wire.coil', reopened.db).name, coil.name);
  reopened.change([]);
  reopened.store.close();
  const off = fixture(t, 'A', orbitPack(), file);
  kernel(off);
  assert.equal(off.mods.list().mods[0].enabled, false);
  assert.equal(getDef('sample.wire.coil', off.db), null);
  assert.deepEqual(off.db.prepare('SELECT id,defId,holderId FROM world_entities ORDER BY id').all(), inventory);
  assert.deepEqual(manifest(off.db), before);
  assert.equal(count(b.db), n);
  assert.deepEqual(off.db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(off.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});

test('R18-04 · dependencies, source collisions, unsupported actions and domain failures are diagnosed before writes', t => {
  const { db, mods, change } = fixture(t);
  const source = archive('parts', [coil], []);
  const cross = deps => archive('maker', [station], [{ ...recipe, outputDefId: 'parts.coil' }], deps);
  const collision = archive('parts.deep', [coil], []);
  const same = archive('parts', [{ ...coil, defId: 'deep.coil' }], []);
  for (const archives of [[source, cross([])], [cross(['parts'])], [collision, same], [archive('x', [station], [])],
    [archive('x', [{ ...station, template: 'lamp' }], [])], [archive('x', [{ ...coil, category: 'book' }], [])],
    [archive('x', [coil, station], [{ ...recipe, outputDefId: 'station' }])], [archive('x', [coil, station], [{ ...recipe, outputPortions: 65 }])],
    [archive('x', [coil, station], [{ ...recipe, applianceTemplates: ['missing'] }])],
    [archive('item', [{ ...coil, defId: 'custom' }], [])], [archive('part', [{ ...coil, defId: 'alloy' }], [])], [archive('core', [coil], [])]]) {
    assert.throws(() => mods.preview({ archives }), e => e.code === 'MOD_INVALID' && !!e.diagnostic?.hint && !!e.diagnostic.modId && !!e.diagnostic.path);
    noTables(db);
  }
  const valid = [cross(['parts']), source];
  const p = mods.preview({ archives: valid });
  assert.deepEqual(p.mods.map(m => m.id), ['parts', 'maker']);
  assert.deepEqual(p.actions[0], { modId: 'maker', defId: 'maker.station', template: 'maker.winder', affordances: ['wind'] });
  assert.equal(p.warnings[0].path, 'recipes[0]'); // no instance is not an unsupported action
  change(valid);
  assert.equal(catalogPack(db).recipes.at(-1).outputDefId, 'parts.coil');
  assert.throws(() => change([valid[0]]), error('MOD_INVALID'));
  assert.throws(() => change([archive('parts', [{ ...coil, name: 'other' }], [])]), error('MOD_INVALID'));
  change([archive('other.deep', [coil], [])]); change([]);
  assert.throws(() => change([archive('other', [{ ...coil, defId: 'deep.coil' }], [])]), error('MOD_INVALID'));
});

test('R18-13 · authorization is rechecked inside the store fence; replay is read-only, scoped and parameter-bound', t => {
  const f = fixture(t), { grant, mods, confirm, db, store } = f;
  const archives = [archive()], body = confirm(archives);
  for (const [key, value, code] of [['subject','other'], ['permissionVersion','1'], ['scope','other'], ['runGeneration',3],
    ['worldInstanceId','B','MOD_FORBIDDEN'], ['canManage',false,'MOD_FORBIDDEN'], ['canRead',false,'MOD_FORBIDDEN']]) {
    const saved = grant[key]; grant[key] = value;
    assert.throws(() => mods.apply(body), error(code ?? 'MOD_STALE'));
    grant[key] = saved;
  }
  assert.throws(() => mods.apply({ ...body, archives: [] }), error('MOD_STALE'));
  assert.throws(() => mods.preview({ archives, subject: 'owner' }), error('MOD_INVALID'));
  const tx = store.tx;
  store.tx = fn => fn(db);
  assert.throws(() => mods.apply(body), error('MOD_ATOMIC_REQUIRED'));
  store.tx = fn => tx(d => { const result = fn(d); grant.permissionVersion++; return result; });
  assert.throws(() => mods.apply(body), error('MOD_STALE'));
  store.tx = tx;
  noTables(db);
  assert.equal(mods.list().revision, 0);
  assert.throws(() => mods.apply(body), error('MOD_STALE'));
  const next = confirm(archives), old = confirm([]), receipt = mods.apply(next);
  assert.throws(() => mods.apply(old), error('MOD_STALE'));
  grant.permissionVersion++; grant.canManage = false;
  assert.deepEqual(mods.apply(next), { ...receipt, replayed: true });
  assert.throws(() => mods.apply({ ...next, archives: [] }), error('MOD_CONFLICT'));
  grant.canRead = false;
  assert.throws(() => mods.apply(next), error('MOD_FORBIDDEN'));
  f.provider(() => null);
  assert.throws(mods.list, error('MOD_FORBIDDEN'));
});

test('R18-13 · unfinished craft blocks disabling, corrupted immutable bytes fail closed', t => {
  const f = fixture(t), k = kernel(f);
  f.change([archive('sample.wire', [coil, station], [{ ...recipe, durationSec: 10 }])]);
  k.place();
  const view = k.observe(), fac = view.facilities.find(f => f.name === station.name);
  k.act('use', { targetRef: fac.facilityRef, affordanceRef: fac.affordanceRef, inputRefs: [view.items.find(i => i.name === '合金').itemRef] });
  assert.throws(() => f.change([]), error('MOD_BUSY'));
  assert.equal(f.mods.list().revision, 1);
  f.tx(() => f.db.exec("UPDATE world_mods SET archive=x'00'"));
  assert.throws(f.create, error('MOD_REPAIR_REQUIRED'));
});

test('R18-04 · seaside keeps its pinned definitions, templates, recipes and no-op legacy open', t => {
  const f = fixture(t, 'coast', protocol.SEASIDE_PACK);
  const base = getDef('fixture.lamp', f.db), n = ingredientCatalogList(f.db).length;
  noTables(f.db);
  f.change([archive()]);
  assert.equal(worldPackOf(f.db), protocol.SEASIDE_PACK);
  assert.equal(getDef('fixture.lamp', f.db), base);
  assert.ok(fixtureTemplatesList(f.db).some(x => x.id === 'sample.wire.winder'));
  assert.equal(ingredientCatalogList(f.db).length, n + 1);
  f.change([]);
  assert.equal(ingredientCatalogList(f.db).length, n);
  assert.equal(catalogPack(f.db), null);
});
