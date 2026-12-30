import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, linkSync, mkdirSync, mkdtempDisposableSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadMod, packMod, resolveMods, satisfies } from '../src/mod-loader.mjs';
import { exportWorldPack, importWorldPack, maxArchive, maxJson, parseJson, zip } from '../src/world-pack-archive.mjs';
import { orbitPack } from './r16-orbit-fixture.mjs';

const json = value => Buffer.from(JSON.stringify(value));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = { schema: 'ema.mod/v1', id: 'test.orbit', version: '1.0.0', emaApi: '^1.0.0', layers: ['L1'], requires: [] };
const content = () => ({ schema: 'ema.content/v1', defs: orbitPack().catalog.defs, recipes: orbitPack().recipes });
const logic = { 'content.json': json(content()) };
const art = { 'visuals.json': json({ schema: 'ema.visual/v1', bindings: [
  { id: 'night', kind: 'theme', slot: 'surface', surface: 'night', default: '#102030' },
] }) };
const world = { 'world-pack.json': json(orbitPack()) };
const requirement = (id, versionRange = '^1.0.0') => ({ id, versionRange });
function archive(payload = logic, changes = {}) {
  const files = Object.entries(payload).map(([path, bytes]) => ({ path, size: bytes.length, sha256: hash(bytes) }));
  return zip([['mod.json', json({ ...manifest, files, ...changes })], ...Object.entries(payload)]);
}
function directory(t, payload, meta = manifest) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'ema-mod-'));
  t.after(() => tmp.remove());
  const root = join(tmp.path, 'source');
  mkdirSync(root);
  writeFileSync(join(root, 'mod.json'), json(meta));
  for (const [path, data] of Object.entries(payload)) writeFileSync(join(root, path), data);
  return root;
}
function rejects(fn, file = 'mod.json', path = /./) {
  assert.throws(fn, error => {
    const d = error.diagnostic;
    assert.equal(d?.file, file, error.message);
    assert.match(d.path, path);
    assert.ok(d.message && d.hint);
    return true;
  });
}

test('R18-04 · source, canonical STORE and reordered package agree on bytes and frozen local IDs', t => {
  const root = directory(t, { ...art, ...logic });
  const mod = loadMod(root), bytes = packMod(root);
  assert.deepEqual(mod, loadMod(bytes));
  assert.deepEqual(mod, loadMod(archive({ ...art, ...logic })));
  assert.deepEqual(bytes, packMod(root));
  assert.equal(mod.digest, hash(bytes));
  assert.deepEqual(mod.manifest.files.map(f => f.path), ['content.json', 'visuals.json']);
  assert.deepEqual(mod.content, content());
  assert.equal(mod.worldPack, null);
  assert.equal(mod.visual.visuals.bindings[0].surface, 'night');
  assert.throws(() => { mod.manifest.files[0].path = 'other'; }, TypeError);
  assert.throws(() => { mod.content.recipes[0].requiredTags.pop(); }, TypeError);
  assert.throws(() => { mod.visual.visuals.bindings[0].default = '#000000'; }, TypeError);
  bytes.fill(0);
  assert.deepEqual(loadMod(root), mod);
  writeFileSync(join(root, 'mod.json'), json(mod.manifest));
  assert.deepEqual(loadMod(root), mod);
  writeFileSync(join(root, 'content.json'), Buffer.concat([logic['content.json'], Buffer.from(' ')]));
  rejects(() => packMod(root), 'mod.json', /size/);
});

test('R18-04a · content, art and standalone templates stay distinct from world shares', () => {
  assert.equal(loadMod(archive()).visual, null);
  assert.equal(loadMod(archive(art)).content, null);
  assert.deepEqual(loadMod(archive({ ...world, ...art })).worldPack, orbitPack());
  rejects(() => loadMod(archive({ ...world, ...logic })));
  rejects(() => loadMod(archive({ ...logic, 'assets/icons/x.png': Buffer.from('x') })));
  rejects(() => loadMod(archive({ 'world-pack.json': json({ ...orbitPack(), seed: {} }) })), 'world-pack.json', /seed/);
  rejects(() => loadMod(archive({ 'world-pack.json': json({ ...orbitPack(), id: 'preset.cyber_loft' }) })), 'world-pack.json', /id/);
  const noHandler = orbitPack();
  noHandler.catalog.defs.find(d => d.template === 'lamp').affordances = ['unimplemented'];
  rejects(() => loadMod(archive({ 'world-pack.json': json(noHandler) })), 'world-pack.json', /affordances/);
  const bad = orbitPack();
  bad.places[1].connectIds = [];
  rejects(() => loadMod(archive({ 'world-pack.json': json(bad) })), 'world-pack.json', /connectIds/);
  rejects(() => loadMod(exportWorldPack(orbitPack(), 'initial')));
  assert.throws(() => importWorldPack(archive(world)), /INVALID_WORLD_PACK/);
});

test('R18-04 · new template cookware needs an executable v1 recipe, not a seaside action name', () => {
  for (const [template, action] of [['cookware','cook'],['cookware_pan','discard'],['cookware_pot','brew']]) {
    const pack = orbitPack();
    pack.catalog.templates[0] = template;
    Object.assign(pack.catalog.defs[0], { template, affordances: [action] });
    Object.assign(pack.recipes[0], { applianceTemplates: [template], affordance: action });
    const read = () => loadMod(archive({ 'world-pack.json': json(pack) }));
    assert.deepEqual(read().worldPack, pack);
    pack.recipes = [];
    rejects(read, 'world-pack.json', /affordances/);
  }
});

test('R18-04 · only a complete L1 declaration is accepted; digests are checked independently of CRC', () => {
  const files = loadMod(archive()).manifest.files, [row] = files;
  for (const changes of [
    { schema: 'ema.mod/v2' }, { id: 'constructor' }, { id: '../x' }, { version: '^1.1.0' }, { emaApi: '^2.0.0' },
    { layers: [] }, { layers: ['L1', 'L2'] }, { layers: ['L3'] }, { layers: ['L4'] }, { tools: [] }, { entry: 'mod.js' },
    { requires: [requirement('abc', '*')] }, { requires: [requirement('abc'), requirement('abc')] },
    { files: undefined }, { files: [] }, { files: [{ ...row, path: 'mod.json' }] }, { files: [{ ...row, path: '../x' }] },
    { files: [{ ...row, size: row.size + 1 }] }, { files: [{ ...row, sha256: '0'.repeat(64) }] }, { files: [{ ...row, run: true }] },
  ]) rejects(() => loadMod(archive(logic, changes)));
  rejects(() => loadMod(archive({ ...art, ...logic }, { files: [row, row] })));
  rejects(() => loadMod(archive({ ...art, ...logic }, { files })));
  rejects(() => loadMod(archive({})));
});

test('R18-04 · reject unknown content fields, malformed v1 rows and out-of-range local definitions', () => {
  for (const change of [
    c => { c.seed = {}; }, c => { c.rules = []; }, c => { c.defs = []; c.recipes = []; },
    c => { c.defs[0].script = 'x'; }, c => { c.defs[0].defId = 'x'.repeat(64); }, c => c.defs.push(c.defs[0]),
    c => { c.defs[0].tags = ['__proto__']; }, c => { c.defs[0].affordances = Array(9).fill('x'); },
    c => { c.defs[3].consumable = { kind: 'ingredient', total: 1, portions: 1, seed: true }; },
    c => { c.recipes[0].matchGuard = 'x'; }, c => { c.recipes[0].maxInputs = 6; }, c => { c.recipes[0].durationSec = -1; },
  ]) {
    const value = content();
    change(value);
    rejects(() => loadMod(archive({ 'content.json': json(value) })), 'content.json');
  }
});

test('R18-04 · reject paths outside the whitelist, links, executable entries, duplicate names and damaged CRC', t => {
  for (const name of ['../content.json', '/content.json', 'assets\\icons\\a.png', 'assets//a.png', 'assets/maps/../a.json',
    'rules.json', 'personas/a.json', 'main.mjs', 'assets/icons/a.svg', 'manifest.json']) {
    rejects(() => loadMod(archive({ ...logic, [name]: Buffer.from('x') })));
  }
  rejects(() => loadMod(zip([['mod.json', json(manifest)], ['mod.json', json(manifest)]])));
  const broken = archive();
  broken[broken.indexOf(logic['content.json'])] ^= 1;
  rejects(() => loadMod(broken), 'content.json', /crc/);
  for (const mode of [0o120777, 0o100755]) {
    const bytes = archive();
    bytes.writeUInt32LE(mode * 65536, bytes.readUInt32LE(bytes.length - 6) + 38);
    rejects(() => loadMod(bytes));
  }
  rejects(() => loadMod('relative'));
  const root = directory(t, logic), alias = join(root, '..', 'alias');
  symlinkSync(root, alias);
  rejects(() => loadMod(alias));
  symlinkSync(root, join(root, 'assets'));
  rejects(() => loadMod(root));
  const linked = directory(t, logic);
  linkSync(join(linked, 'content.json'), join(linked, '..', 'other'));
  rejects(() => loadMod(linked), 'content.json');
  const executable = directory(t, logic);
  chmodSync(join(executable, 'content.json'), 0o755);
  rejects(() => loadMod(executable), 'content.json', /mode/);
});

test('R18-04 · bound input before normalization, duplicate member aliases, nesting, node count and raw size', t => {
  for (const bytes of [Buffer.from('{"schema":1,"\\u0073chema":2}'), Buffer.from([0xff]), json([[[[[[[[[[[[[[[[0]]]]]]]]]]]]]]]]),
    json(Array(100000).fill(0))]) assert.throws(() => parseJson(bytes));
  assert.equal(parseJson(json(Array(99999).fill(0))).length, 99999);
  const bytes = Buffer.alloc(maxJson, 32);
  world['world-pack.json'].copy(bytes);
  assert.deepEqual(loadMod(archive({ 'world-pack.json': bytes })).worldPack, orbitPack());
  const oversized = { 'world-pack.json': Buffer.concat([bytes, Buffer.from(' ')]) };
  rejects(() => loadMod(archive(oversized)));
  const root = directory(t, oversized);
  rejects(() => loadMod(root), 'world-pack.json', /size/);
  rejects(() => loadMod(Buffer.alloc(maxArchive + 1)));
  const many = Object.fromEntries(Array.from({ length: 256 }, (_, i) => [`assets/icons/${i}.png`, Buffer.from('x')]));
  rejects(() => loadMod(archive(many)), 'mod.json', /^files$/);
});

test('R18-04 · exact releases and caret ranges compare numerically, including zero-major releases', () => {
  for (const [version, range, ok] of [
    ['1.0.0', '1.0.0', true], ['1.0.1', '1.0.0', false], ['1.10.0', '^1.9.9', true], ['1.2.4', '^1.2.5', false],
    ['2.0.0', '^1.2.3', false], ['0.2.5', '^0.2.4', true], ['0.3.0', '^0.2.0', false], ['0.0.2', '^0.0.1', false],
    ['0.0.0', '^0.0.0', true], ['1.0.0', '1.x', false], ['01.0.0', '^1.0.0', false], ['1.0.0', null, false],
  ]) assert.equal(satisfies(version, range), ok, `${version} ${range}`);
});

const candidate = (id, requires = [], payload = logic, version = '1.0.0') => loadMod(archive(payload, { id, requires, version }));
test('R18-04 · exact closure in deterministic dependency layers, independent of selection order', () => {
  const a = candidate('a', [requirement('m')]), b = candidate('b', [requirement('z')]);
  const m = candidate('m'), z = candidate('z');
  const skin = candidate('skin', [requirement('a'), requirement('b')], art);
  const selected = Object.freeze([skin, b, z, a, m]);
  const ordered = resolveMods(selected);
  assert.deepEqual(ordered, [m, z, a, b, skin]);
  assert.equal(ordered[2], a);
  assert.deepEqual(resolveMods([...selected].reverse()), ordered);
  assert.deepEqual(resolveMods([]), []);
});

test('R18-04 · missing, cyclic, ambiguous or incompatible dependencies and logic depending on art fail closed', () => {
  const a = candidate('a', [requirement('b')]), b = candidate('b');
  for (const closure of [
    [a], [a, candidate('b', [requirement('a')])], [candidate('c', [requirement('c')])], [b, b],
    [a, b, candidate('b', [], logic, '1.1.0')], [a, b, candidate('c', [requirement('b', '2.0.0')])],
    [a, candidate('b', [], art)], [candidate('a', [requirement('b')], { ...logic, ...art }), candidate('b', [], art)],
  ]) rejects(() => resolveMods(closure));
  assert.throws(() => resolveMods([b, candidate('b', [], { ...logic, ...art })]), /摘要冲突/);
});
