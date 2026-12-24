import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';
import { exportWorldPack, importWorldPack } from '../src/world-pack-archive.mjs';
import { SEASIDE_PACK, WORLD_PRESETS } from '../src/world-pack.mjs';
import { createCraftEvaluator } from '../src/craft-recipes.mjs';
import { openTown } from '../src/town.mjs';
import { orbitPack } from './r16-orbit-fixture.mjs';
import descriptor from '../plugin/workbenches/ema-friends/lib/presets/seaside.pack.json' with { type: 'json' };

const invalid = new Error('INVALID_WORLD_PACK'), unsupported = new Error('UNSUPPORTED_TEMPLATE');
const json = value => Buffer.from(JSON.stringify(value));
const sha256 = data => createHash('sha256').update(data).digest('hex');
function design() {
  const pack = orbitPack();
  pack.catalog.cookbook = { entityId: 'guide', placeId: 'deck', name: '装配指南', pages: ['用合金组装芯片。'] };
  pack.catalog.protectedEntityIds = ['bench', 'beacon', 'guide', 'screen'];
  return pack;
}

// Independent ZIP32 fixture. Recompute checksums even for malformed designs so
// tests exercise the schema and reference checks after archive verification.
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
function fixtureZip(files) {
  const locals = [], headers = [];
  let offset = 0;
  for (const { name, data, localName = name, attrs = 0, flags = 0x800, method = 8,
    size = data.length, crc = crc32(data), body = deflateRawSync(data) } of files) {
    const fields = [u16(20), u16(flags), u16(method), u16(0), u16(33), u32(crc), u32(body.length), u32(size)];
    const local = Buffer.concat([u32(0x04034b50), ...fields, u16(localName.length), u16(0), Buffer.from(localName), body]);
    locals.push(local);
    headers.unshift(Buffer.concat([u32(0x02014b50), u16(0x0314), ...fields, u16(name.length), Buffer.alloc(8),
      u32(attrs), u32(offset), Buffer.from(name)]));
    offset += local.length;
  }
  const directory = Buffer.concat(headers);
  return Buffer.concat([...locals, directory, u32(0x06054b50), u32(0), u16(files.length), u16(files.length),
    u32(directory.length), u32(offset), u16(0)]);
}
function files(pack = design(), mode = 'initial', texture) {
  const data = Buffer.isBuffer(pack) ? pack : json(pack);
  const name = 'world-pack.json';
  const manifest = { schema: 'ema.world-pack-archive/v1', mode, files: [{ path: name, size: data.length, sha256: sha256(data) }] };
  const payload = [{ name, data }];
  if (texture !== undefined) {
    manifest.texture = 'assets/surface.png';
    manifest.files.push({ path: manifest.texture, size: texture.length, sha256: sha256(texture) });
    payload.push({ name: manifest.texture, data: texture });
  }
  return [{ name: 'manifest.json', data: json(manifest) }, ...payload];
}
const read = entries => importWorldPack(fixtureZip(entries));

test('R16-09 · two in-memory round trips preserve the design and prune only initial instances and their protection', () => {
  const pack = design(), saved = structuredClone(pack);
  const archive = exportWorldPack(pack, 'initial');
  assert.ok(Buffer.isBuffer(archive));
  assert.equal(archive.readUInt32LE(), 0x04034b50);
  assert.deepEqual(importWorldPack(archive), { mode: 'initial', worldPack: saved });
  const rules = exportWorldPack(pack, 'rules');
  const expected = design();
  delete expected.entities;
  delete expected.catalog.cookbook;
  expected.catalog.protectedEntityIds = ['beacon', 'screen'];
  assert.deepEqual(importWorldPack(rules), { mode: 'rules', worldPack: expected });
  assert.equal(rules.includes('用合金组装芯片。'), false);
  assert.deepEqual(pack, saved);
  assert.deepEqual(exportWorldPack(expected, 'rules'), rules);
  assert.ok(Object.isFrozen(importWorldPack(archive).worldPack.catalog.systemFixtures));
  assert.deepEqual(read(files()), { mode: 'initial', worldPack: saved });
  assert.deepEqual(read(files(expected, 'rules')), { mode: 'rules', worldPack: expected });
});

test('R16-09 · imported drafts seed independent empty worlds once, with the designed workbench, inventory and book only in initial', async t => {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'ema-share-'));
  t.after(() => tmp.remove());
  for (const mode of ['rules', 'initial']) {
    const { worldPack } = importWorldPack(exportWorldPack(design(), mode));
    const file = join(tmp.path, mode + '.sqlite');
    const args = { file, projectId: 'demo', worldInstanceId: mode, automatic: false, clock: () => 100000, authorized: () => true };
    for (const requested of [worldPack, undefined]) {
      const town = openTown({ ...args, worldPack: requested });
      await town.close();
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        const rows = db.prepare('SELECT id, placeId, defId FROM world_entities ORDER BY id').all();
        const expected = [['beacon', 'hub'], ['screen', 'hub']];
        if (mode === 'initial') expected.push(['bar', 'hub'], ['bench', 'hub'], ['guide', 'deck']);
        assert.deepEqual(rows.map(r => [r.id, r.placeId]), expected.sort());
        assert.deepEqual(db.prepare('SELECT body FROM mat_pages').all().map(r => r.body), mode === 'initial' ? ['用合金组装芯片。'] : []);
        assert.deepEqual(JSON.parse(db.prepare('SELECT packJson FROM world_pack_manifests').get().packJson), worldPack);
        for (const table of ['people', 'world_actors', 'town_messages', 'gate_attempt']) {
          assert.equal(db.prepare(`SELECT count(*) n FROM ${table}`).get().n, 0);
        }
        if (mode === 'initial') {
          const evaluate = createCraftEvaluator(worldPack);
          const result = evaluate({ applianceDefId: rows.find(r => r.id === 'bench').defId, affordance: 'assemble',
            items: [rows.find(r => r.id === 'bar')] });
          assert.equal(result.output.defId, 'part.chip');
          assert.equal(result.durationSec, 30);
        }
      } finally { db.close(); }
    }
  }
});

test('R16-09 · only exact v1 presets can become independent owner drafts, seaside remains unsupported', () => {
  for (const pack of WORLD_PRESETS.slice(1)) {
    const ids = new Set();
    for (const mode of ['rules', 'initial']) {
      const archive = exportWorldPack(structuredClone(pack), mode);
      const { worldPack } = importWorldPack(archive);
      assert.match(worldPack.id, /^owner\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
      assert.equal(importWorldPack(archive).worldPack.id, worldPack.id);
      ids.add(worldPack.id);
      const expected = structuredClone(pack);
      if (mode === 'rules') delete expected.entities;
      assert.deepEqual({ ...worldPack, id: pack.id }, expected);
      const changed = structuredClone(pack);
      changed.entities[0].name = '自定义摆放';
      assert.throws(() => exportWorldPack(changed, mode), invalid);
      assert.throws(() => read(files(changed, mode)), invalid);
    }
    assert.equal(ids.size, 2);
    assert.match(read(files(pack)).worldPack.id, /^owner\./);
  }
  for (const pack of [descriptor, SEASIDE_PACK]) {
    for (const mode of ['rules', 'initial']) {
      assert.throws(() => exportWorldPack(pack, mode), unsupported);
      assert.throws(() => read(files(pack, mode)), unsupported);
    }
  }
});

test('R16-09 · no runtime fields, forged rules, broken references, accessors or tool protocols cross the boundary', () => {
  for (const change of [p => p.residents = ['sample'], p => p.meta.messages = [], p => p.entities[0].holderId = 'sample',
    p => p.catalog.cookbook.pages.push('<|tool_calls_begin|>'), p => p.seed = {}, p => p.places[0].connectIds = [],
    p => p.recipes[0].outputDefId = 'absent', p => p.catalog.protectedEntityIds.push('absent'),
    p => p.entities[0].placeId = 'absent', p => p.meta.theme = { accent: '#123456', surface: 'assets/a.png' }]) {
    const pack = design();
    change(pack);
    for (const mode of ['rules', 'initial']) {
      assert.throws(() => exportWorldPack(pack, mode), invalid);
      assert.throws(() => read(files(pack, mode)), invalid);
    }
  }
  assert.throws(() => read(files(orbitPack(), 'rules')), invalid);
  const pack = design();
  assert.throws(() => read(files(pack, 'rules')), invalid);
  delete pack.entities;
  pack.catalog.protectedEntityIds = ['guide'];
  assert.throws(() => read(files(pack, 'rules')), invalid);
  delete pack.catalog.cookbook;
  assert.throws(() => read(files(pack, 'rules')), invalid);
  let called = false;
  Object.defineProperty(pack, 'id', { get() { called = true; return 'test.orbit'; } });
  assert.throws(() => exportWorldPack(pack, 'initial'), invalid);
  assert.equal(called, false);
  for (const mode of [undefined, null, 'save', 0]) assert.throws(() => exportWorldPack(design(), mode), invalid);
});

test('R16-09 · manifest schema, mode, exact declarations, byte length and SHA-256 are verified independently of ZIP CRC', () => {
  for (const change of [m => m.schema = 'ema.world-pack-archive/v2', m => m.mode = 'backup', m => m.people = [],
    m => m.files.pop(), m => m.files.push(m.files[0]), m => m.files[0].path = '../world-pack.json',
    m => m.files[0].size++, m => m.files[0].sha256 = '0'.repeat(64), m => m.files[0].url = 'other']) {
    const entries = files(), manifest = JSON.parse(entries[0].data);
    change(manifest);
    entries[0].data = json(manifest);
    assert.throws(() => read(entries), invalid, String(change));
  }
  const duplicate = files();
  duplicate[0].data = Buffer.from(duplicate[0].data.toString().replace('{', '{"m\\u006fde":"rules",'));
  assert.throws(() => read(duplicate), invalid);
  const text = json(design()).toString();
  assert.throws(() => read(files(Buffer.from(text.replace('{', '{"id":"hidden",')))), invalid);
  const badUtf8 = Buffer.from(text);
  badUtf8[badUtf8.indexOf('轨')] = 0xff;
  assert.throws(() => read(files(badUtf8)), invalid);
  const reformatted = Buffer.from(JSON.stringify(design(), null, 2));
  assert.deepEqual(read(files(reformatted)).worldPack, design());
});

test('R16-09 · reject noncanonical paths, duplicate or undeclared files, unsupported assets, symlinks and unsupported ZIP metadata', () => {
  for (const name of ['', '.', '..', '/world-pack.json', 'C:/world-pack.json', '../world-pack.json', './world-pack.json',
    'world-pack.json\0', 'world-pack.json/', 'assets//x', 'assets\\x', 'manifest.json', 'mod.js']) {
    const entries = files();
    entries[1].name = name;
    assert.throws(() => read(entries), invalid, name);
  }
  for (const name of ['assets/theme.png', 'assets/theme.webp', 'assets/theme.svg', 'extra.json']) {
    const entries = files(), manifest = JSON.parse(entries[0].data), data = Buffer.from('fixture');
    entries.push({ name, data });
    assert.throws(() => read(entries), invalid);
    manifest.files.push({ path: name, size: data.length, sha256: sha256(data) });
    entries[0].data = json(manifest);
    assert.throws(() => read(entries), invalid);
  }
  for (const change of [{ localName: '../outside.json' }, { attrs: 0o120777 * 65536 }, { attrs: 0o040755 * 65536 },
    { attrs: 0x10 }, { attrs: 0x400 }, { flags: 1 }, { flags: 8 }, { method: 99 }, { crc: 0 }]) {
    const entries = files();
    Object.assign(entries[1], change);
    assert.throws(() => read(entries), invalid, JSON.stringify(change));
  }
  const bytes = fixtureZip(files());
  const central = bytes.readUInt32LE(bytes.length - 6), local = bytes.readUInt32LE(central + 42);
  for (const change of [b => b.writeUInt16LE(1, local + 6), b => b.writeUInt32LE(0, local + 14),
    b => b.writeUInt32LE(0, central + 42), b => b.writeUInt16LE(1, central + 30), b => b.writeUInt16LE(1, b.length - 18)]) {
    const altered = Buffer.from(bytes);
    change(altered);
    assert.throws(() => importWorldPack(altered), invalid);
  }
  for (const bad of [null, 'path', Buffer.from('EMA-TOWN-1\n'), bytes.subarray(0, -1), Buffer.concat([bytes, bytes])]) {
    assert.throws(() => importWorldPack(bad), invalid);
  }
});

test('R16-09 · compressed and raw byte limits apply before JSON normalization, with no unused DEFLATE payload', () => {
  assert.throws(() => importWorldPack(Buffer.alloc(16 * 1024 * 1024 + 1)), invalid);
  assert.throws(() => read(files(Buffer.from('['.repeat(50) + ']'.repeat(50)))), invalid);
  assert.throws(() => read(files(Buffer.from('[' + '{},'.repeat(100000) + '{}]'))), invalid);
  const data = json(design());
  const atLimit = Buffer.concat([data, Buffer.alloc(4 * 1024 * 1024 - data.length, 32)]);
  assert.deepEqual(read(files(atLimit)).worldPack, design());
  assert.throws(() => read(files(Buffer.concat([atLimit, Buffer.from(' ')]))), invalid);
  const entries = files();
  // Keep declared lengths, hash and CRC valid for the expected JSON. Actual
  // inflated output must still be bounded, and trailing bytes must be consumed.
  entries[1].body = deflateRawSync(atLimit);
  assert.throws(() => read(entries), invalid);
  entries[1].body = Buffer.concat([deflateRawSync(data), Buffer.from('trailing')]);
  assert.throws(() => read(entries), invalid);
  entries[1].body = deflateRawSync(data).subarray(0, -1);
  assert.throws(() => read(entries), invalid);
});

// In-memory synthetic pixels only. PNG chunk fields are big-endian.
const be32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
function chunk(type, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([be32(data.length), body, be32(crc32(body))]);
}
function png({ width = 1, height = 1, depth = 8, color = 6, interlace = 0, before = [], between = [],
  pixels = Buffer.from([0, 30, 60, 90, 255]), compressed = deflateSync(pixels) } = {}) {
  const header = Buffer.concat([be32(width), be32(height), Buffer.from([depth, color, 0, 0, interlace])]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), ...before,
    chunk('IDAT', compressed.subarray(0, 3)), ...between, chunk('IDAT', compressed.subarray(3)), chunk('IEND')]);
}
function themed() {
  const pack = design();
  pack.meta.theme = { accent: '#123456', surface: 'alloy' };
  return pack;
}

test('R16-09 · RGB and RGBA textures round trip outside v1 in both modes, while a surface alone keeps the two-file format', () => {
  const pack = themed();
  const rgb = png({ width: 1024, color: 2, pixels: Buffer.alloc(1 + 1024 * 3), before: [
    chunk('sRGB', Buffer.from([0])), chunk('pHYs', Buffer.concat([be32(3780), be32(3780), Buffer.from([1])])),
  ] });
  for (const mode of ['initial', 'rules']) {
    const plain = exportWorldPack(pack, mode), result = importWorldPack(plain);
    assert.deepEqual(plain, exportWorldPack(pack, mode, undefined));
    assert.equal(plain.readUInt16LE(plain.length - 12), 2);
    assert.equal(Object.hasOwn(result, 'texture'), false);
    assert.ok(plain.includes(files(result.worldPack, mode)[0].data));
    for (const texture of [rgb, png()]) {
      const archive = exportWorldPack(pack, mode, texture);
      const entries = files(result.worldPack, mode, texture);
      assert.equal(archive.readUInt16LE(archive.length - 12), 3);
      assert.ok(archive.includes(entries[0].data));
      assert.ok(archive.includes(entries[1].data));
      const imported = importWorldPack(archive);
      assert.deepEqual(imported, { ...result, texture });
      assert.deepEqual(read(entries), imported);
      assert.deepEqual(exportWorldPack(imported.worldPack, mode, imported.texture), archive);
      imported.texture.fill(0);
      assert.deepEqual(importWorldPack(archive).texture, texture);
    }
  }
  assert.deepEqual(pack, themed());
});

test('R16-09 · a PNG requires a theme surface, one exact manifest mapping and a matching regular file', () => {
  const texture = png();
  assert.throws(() => exportWorldPack(design(), 'initial', texture), invalid);
  assert.throws(() => read(files(design(), 'initial', texture)), invalid);
  for (const bad of [null, new Uint8Array(texture), 'assets/surface.png']) {
    assert.throws(() => exportWorldPack(themed(), 'initial', bad), invalid);
  }
  for (const change of [m => delete m.texture, m => m.texture = 'assets/../surface.png', m => m.files.pop(),
    m => m.files[1].size++, m => m.files[1].sha256 = '0'.repeat(64), m => m.files[1] = m.files[0],
    m => m.files[1].path = 'assets/other.png', (m, e) => e.pop(), (m, e) => e.push(e[2]),
    (m, e) => e[2].attrs = 0o120777 * 65536, (m, e) => e[2].localName = 'assets/../x.png',
    (m, e) => e[2].name = 'assets//surface.png', (m, e) => e[2].name = 'assets/surface.webp']) {
    const entries = files(themed(), 'initial', texture), manifest = JSON.parse(entries[0].data);
    change(manifest, entries);
    entries[0].data = json(manifest);
    assert.throws(() => read(entries), invalid, String(change));
  }
});

test('R16-09 · PNG checks reject invalid pixels, animation, metadata and disguised files even with valid ZIP digests', () => {
  const broken = png();
  broken[32] ^= 1; // IHDR CRC
  const intent = chunk('sRGB', Buffer.from([0]));
  for (const texture of [broken, Buffer.alloc(0), Buffer.alloc(2 * 1024 * 1024 + 1), Buffer.from('<svg/>'), Buffer.from('RIFF0000WEBP'),
    png({ width: 1025, pixels: Buffer.alloc(1 + 1025 * 4) }), png({ height: 1025, pixels: Buffer.alloc(1025 * 5) }),
    png({ width: 0 }), png({ depth: 16 }), png({ color: 3 }), png({ interlace: 1 }), png({ pixels: Buffer.alloc(6) }),
    png({ pixels: Buffer.alloc(4) }), png({ height: 2, pixels: Buffer.from([0, 1, 2, 3, 4, 5, 1, 2, 3, 4]) }),
    png({ before: [chunk('acTL', Buffer.concat([be32(1), be32(0)]))] }), png({ before: [chunk('tEXt', Buffer.from('a\0b'))] }),
    png({ before: [intent, intent] }), png({ between: [intent] }), png({ compressed: Buffer.from('invalid') }),
    png({ compressed: Buffer.concat([deflateSync(Buffer.alloc(5)), Buffer.from('extra')]) }),
    png().subarray(0, -12), Buffer.concat([png(), Buffer.from('extra')])]) {
    assert.throws(() => exportWorldPack(themed(), 'rules', texture), invalid);
    assert.throws(() => read(files(themed(), 'initial', texture)), invalid);
  }
});
