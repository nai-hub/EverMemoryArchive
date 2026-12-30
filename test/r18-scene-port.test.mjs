import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSceneHost } from '../src/scene-port.mjs';
import { maxTexture, sha256 } from '../src/world-pack-archive.mjs';
import { visualLimits } from '../src/visual-pack.mjs';
import { sample, text, graphic } from '../examples/scene-lab/replay.mjs';

// Synthetic already-cropped projections, no login or domain service.
const denied = { message: 'unavailable' };
const renderer = (pluginId, render, formats = []) => ({ pluginId, render, formats,
  version: '1.0.0', installGeneration: 1, schema: 'ema.scene/v1' });
const lock = (data, format = 'swatch/v1') => ({ format, size: data.length, sha256: sha256(data) });
function fixture(callbacks = {}) {
  const color = Buffer.from('#984512');
  const f = {
    grant: { canRead: true, scopeRef: 'map-a', subject: 'viewer-a', grantGeneration: 1, worldInstanceId: 'bay-a',
      permissionVersion: 1, runGeneration: 1, visualRevision: 1 },
    snapshot: sample({ moving: true }), locks: new Map([['oak', lock(color)]]),
    reads: [], released: [], screen: null
  };
  f.host = createSceneHost({
    authority: identity => ({ ...identity, ...f.grant }),
    readScene: () => f,
    readAsset(scope, ref) { f.reads.push(ref); return color; },
    isCurrent: (scope, snapshot, locks) => snapshot.watermark.seq === f.snapshot.watermark.seq &&
      snapshot.objects[1].lit === f.snapshot.objects[1].lit && locks.get('oak')?.sha256 === f.locks.get('oak')?.sha256,
    paint(view) { f.screen = view; }, clear() { f.screen = null; }, release(view) { f.released.push(view); },
    ...callbacks
  });
  return f;
}

test('R18-07/15 · registration is not permission; one main renderer, independent text and SVG', async () => {
  const f = fixture(), h = f.host;
  const words = renderer('words', text);
  assert.throws(() => h.mount('words'), denied);
  assert.throws(() => h.register({ ...words, schema: 'ema.scene/v2' }), denied);
  h.register({ ...words, canRead: true, subject: 'owner' });
  assert.throws(() => h.register(words), denied);
  for (const patch of [{ canRead: false }, { purpose: 'admin' }, { pluginId: 'other' },
    { pluginVersion: '2.0.0' }, { installGeneration: 2 }, { grantGeneration: undefined }, { subject: '' }]) {
    const grant = f.grant;
    f.grant = { ...grant, ...patch };
    assert.throws(() => h.mount('words'), denied);
    f.grant = grant;
  }
  const first = h.mount('words');
  await first.present();
  const lines = f.screen;
  assert.match(lines, /木椅/);
  assert.match(lines, /50%/);
  assert.deepEqual(f.reads, []);
  h.register(renderer('svg', graphic, ['swatch/v1']));
  const second = h.mount('svg');
  assert.equal(f.screen, null);
  await second.present();
  first.close();
  await assert.rejects(first.present(), denied);
  assert.match(f.screen, /木椅/);
  assert.match(f.screen, /50%/);
  assert.match(f.screen, /#984512/);
  assert.deepEqual(f.reads, ['oak']);
  const svg = f.screen;
  h.unregister('svg');
  h.close();
  assert.equal(f.screen, null);
  assert.deepEqual(f.released, [lines, svg]);
  await assert.rejects(second.present(), denied);
  assert.throws(() => h.mount('svg'), denied);
});

test('R18-10 · port copies only public fields; no hidden, invented or path reads', async () => {
  const f = fixture();
  f.snapshot = sample({ visible: false, moving: true });
  const expected = structuredClone(f.snapshot);
  f.snapshot.messages = ['private'];
  f.snapshot.objects[0].audit = 'private';
  f.snapshot.watermark.globalSeq = 123;
  f.locks.set('portrait', f.locks.get('oak'));
  let old;
  f.host.register(renderer('probe', async port => {
    old = port;
    assert.deepEqual(Object.keys(port), ['scene', 'asset']);
    assert(Object.isFrozen(port));
    await assert.rejects(port.scene({ purpose: 'admin' }), denied);
    await assert.rejects(port.asset('oak', 1), denied);
    const s = await port.scene();
    assert.deepEqual(s, expected);
    s.objects[0].assetRef = 'portrait';
    for (const args of [['portrait', 1], ['missing', 1], ['assets/oak.png', 1], ['oak', 0], ['oak', 1, 'owner']]) {
      await assert.rejects(port.asset(...args), denied);
    }
    return port.asset('oak', 1);
  }, ['swatch/v1']));
  await f.host.mount('probe').present();
  assert.deepEqual(f.screen, { format: 'swatch/v1', color: '#984512' });
  assert.deepEqual(f.reads, ['oak']);
  assert.equal(f.snapshot.objects[0].assetRef, 'oak');
  await assert.rejects(old.asset('oak', 1), denied);
});

test('R18-15 · full snapshots may skip, never regress, cross scope or expose file paths', async () => {
  for (const patch of [{ schema: 'other' }, { worldInstanceId: 'bay-b' }, { runGeneration: 2 },
    { permissionVersion: 0 }, { visualRevision: 3 }, { objects: [{ assetRef: '../lamp.png' }] },
    ...[{ complete: false }, { seq: 8 }, { version: 0 }, { tick: 1 }, { generatedAt: 1 }, { tick: NaN }]
      .map(delta => ({ watermark: { ...sample().watermark, seq: 10, ...delta } }))]) {
    const f = fixture();
    f.host.register(renderer('plain', p => p.scene()));
    const session = f.host.mount('plain');
    await session.present();
    f.snapshot.watermark.seq = 9;
    await session.present();
    assert.equal(f.screen.watermark.seq, 9);
    Object.assign(f.snapshot, patch);
    await assert.rejects(session.present(), denied);
    assert.equal(f.screen, null);
  }
});

test('R18-10a · authority and visible state are rechecked even at the same watermark', async () => {
  for (const change of [f => { f.grant.canRead = false; }, f => { f.grant.grantGeneration++; },
    f => { f.grant.scopeRef = 'map-b'; }, f => { f.grant.subject = 'other'; }, f => { f.grant.worldInstanceId = 'bay-b'; },
    f => { f.grant.visualRevision++; }, f => { f.grant.permissionVersion++; }, f => { f.grant.runGeneration++; },
    f => { f.snapshot.objects[1].lit = true; }, f => { f.locks.get('oak').sha256 = '0'.repeat(64); }]) {
    const f = fixture({ readAsset() { change(f); return Buffer.from('#984512'); } });
    let delivered = false;
    f.host.register(renderer('a', async p => {
      await p.scene();
      await p.asset('oak', 1);
      delivered = true;
      return 'old';
    }, ['swatch/v1']));
    const session = f.host.mount('a');
    await assert.rejects(session.present(), denied);
    assert.equal(delivered, false);
    assert.equal(f.screen, null);
    f.grant.canRead = true;
    await assert.rejects(session.present(), denied);
  }
});

test('R18-15 · switching aborts reads; late snapshots, assets and decoded views cannot repaint', async () => {
  for (const phase of ['scene', 'asset', 'decode']) {
    const wait = Promise.withResolvers(), start = Promise.withResolvers();
    let signal;
    const f = fixture({
      async readScene(scope, abort) {
        if (scope.pluginId === 'old') {
          signal = abort;
          if (phase === 'scene') { start.resolve(); await wait.promise; }
        }
        return f;
      },
      async readAsset() {
        if (phase === 'asset') { start.resolve(); await wait.promise; }
        return Buffer.from('#984512');
      }
    });
    f.host.register(renderer('old', async p => {
      await p.scene();
      await p.asset('oak', 1);
      if (phase === 'decode') { start.resolve(); await wait.promise; }
      return 'late';
    }, ['swatch/v1']));
    f.host.register(renderer('new', p => p.scene()));
    const old = f.host.mount('old').present();
    await start.promise;
    f.snapshot.worldInstanceId = f.grant.worldInstanceId = 'bay-b';
    await f.host.mount('new').present();
    assert(signal.aborted);
    wait.resolve();
    await assert.rejects(old, denied);
    assert.equal(f.screen.worldInstanceId, 'bay-b');
    assert.deepEqual(f.released, phase === 'decode' ? ['late'] : []);
  }
});

test('R18-15 · latest refresh wins; revoke during decode clears the previous display', async () => {
  const f = fixture(), start = Promise.withResolvers(), wait = Promise.withResolvers();
  let n = 0;
  f.host.register(renderer('a', async p => {
    await p.scene();
    const i = ++n;
    if (i === 1) { start.resolve(); await wait.promise; }
    if (i === 3) f.grant.grantGeneration++;
    return i;
  }));
  const s = f.host.mount('a');
  const old = s.present();
  await start.promise;
  await s.present();
  wait.resolve();
  await assert.rejects(old, denied);
  assert.equal(f.screen, 2);
  await assert.rejects(s.present(), denied);
  assert.equal(f.screen, null);
  assert.deepEqual(f.released, [1, 2, 3]);
  await f.host.mount('a').present();
  assert.equal(f.screen, 4);
});

test('R18-10a · pinned static PNG, exact byte isolation, bounded reads and text fallback', async () => {
  const png = readFileSync(new URL('../examples/mods/reading-room/assets/objects/oak-chair.png', import.meta.url));
  const valid = lock(png, 'image/png');
  let payload = png, calls = 0;
  const f = fixture({ readAsset() { calls++; return payload; } });
  f.host.register(renderer('image', async p => {
    const s = await p.scene();
    return await p.asset('oak', s.visualRevision) ?? s.objects[0].label;
  }, ['image/png']));
  const session = f.host.mount('image');
  f.locks.set('oak', valid);
  await session.present();
  assert.equal(f.screen.bytes.buffer.byteLength, png.length);
  assert.deepEqual(Buffer.from(f.screen.bytes), png);
  f.screen.bytes[0] = 0;
  assert.equal(sha256(png), valid.sha256);
  for (const spec of [{ ...valid, size: maxTexture + 1 }, { ...valid, format: 'unknown' }, undefined]) {
    f.locks.set('oak', spec);
    await session.present();
    assert.equal(f.screen, '木椅');
  }
  assert.equal(calls, 1);
  const invalid = Buffer.alloc(png.length);
  for (const [spec, data] of [[{ ...valid, sha256: '0'.repeat(64) }, png], [{ ...valid, size: 10 }, png],
    [lock(invalid, 'image/png'), invalid]]) {
    payload = data;
    f.locks.set('oak', spec);
    await session.present();
    assert.equal(f.screen, '木椅');
  }
  assert.equal(calls, 4);
  payload = Buffer.from('#984512');
  f.locks.set('oak', lock(payload));
  f.host.register(renderer('bounded', async p => {
    await p.scene();
    return Promise.all(Array.from({ length: visualLimits.images + 1 }, () => p.asset('oak', 1)));
  }, ['swatch/v1']));
  await f.host.mount('bounded').present();
  assert.equal(calls, 4 + visualLimits.images);
  assert.equal(f.screen.at(-1), null);
});
