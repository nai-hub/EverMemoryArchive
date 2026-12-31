import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempDisposableSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { harborAssets, harborGameAssets, isleAssets } from '../scripts/harbor-assets.mjs';
import { issueHarborAccess, revokeHarborAccess } from '../src/harbor-access.mjs';

// Full builds are tested separately in Chrome. A tiny local tree keeps the
// HTTP contract test independent of dist while using the real resident port.
async function fixture(t) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'ema-play-'));
  const home = tmp.path, scripts = join(home, 'scripts'), root = join(home, 'penguin');
  const paths = {HOME:home, PENGUIN_HOME:root, PENGUIN_LIB:join(home, 'no-sdk'),
    PENGUIN_MACHINE_HOME:join(home, 'machine'), TMPDIR:home, XDG_CONFIG_HOME:join(home, 'config'),
    XDG_CACHE_HOME:join(home, 'cache'), XDG_DATA_HOME:join(home, 'data')};
  const old = process.env;
  process.env = {...old, ...paths};
  const servers = [];
  t.after(async () => {
    try { await Promise.all(servers.map(app => app.close())); }
    finally { process.env = old; tmp.remove(); }
  });
  const dist = join(home, 'dist'), build = join(dist, 'ema-friends-local');
  const base = join(build, 'package/workbenches/ema-friends'), lib = join(base, 'lib-v0621');
  mkdirSync(scripts);
  mkdirSync(join(lib, 'engine'), {recursive:true});
  mkdirSync(join(base, 'ui'));
  for (const file of ['play-harbor.mjs', 'play-isle.mjs', 'friends-release.mjs', 'harbor-assets.mjs']) {
    copyFileSync(new URL('../scripts/' + file, import.meta.url), join(scripts, file));
  }
  writeFileSync(join(dist, 'friends-build.txt'), build + '\n');
  for (const path of harborAssets) writeFileSync(join(base, path), path);
  writeFileSync(join(base, 'ui/town.html'), 'not a game asset');
  copyFileSync(new URL('../plugin/workbenches/ema-friends/lib/local.mjs', import.meta.url), join(lib, 'local.mjs'));
  const engine = new URL('../src/harbor-access.mjs', import.meta.url);
  writeFileSync(join(lib, 'engine/harbor-access.mjs'), `export * from ${JSON.stringify(engine.href)};`);
  const {playHarbor} = await import(pathToFileURL(join(scripts, 'play-harbor.mjs')).href);
  const {playIsle} = await import(pathToFileURL(join(scripts, 'play-isle.mjs')).href);
  async function start(options, play = playHarbor) {
    const app = await play(options);
    servers.push(app);
    const {origin} = app;
    const post = (op, data, session, headers = {}) => fetch(origin + '/api/harbor/' + op, {
      method:'POST', headers:{origin, 'x-ema-harbor':'v1', 'content-type':'application/json',
        ...(session && {'x-ema-session':session}), ...headers}, body:JSON.stringify(data)});
    return {...app, post};
  }
  return {start, isle:options => start(options, playIsle), home, base, config:{root, projectId:'default_project'}};
}

test('standalone harbor serves only game assets and same-origin bounded resident commands without an SDK', async t => {
  const {start, home, config} = await fixture(t);
  const {origin, post, close} = await start();
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const page = await fetch(origin);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(page.headers.get('cache-control'), /no-store/);
  assert.match(await page.text(), /ui\/play\.js/);
  assert.match(await (await fetch(origin + '/ui/play.js')).text(), /standalone:true/);
  for (const path of harborGameAssets) assert.equal(await (await fetch(origin + '/' + path)).text(), path);
  for (const path of ['/ui/town-isle.js', '/ui/town.html', '/api/town/state', '/api/town/worlds', '/lib-v0621/local.mjs']) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
  assert.equal((await post('start', {}, null, {origin:'null'})).status, 403);
  assert.equal((await post('start', {}, null, {'content-type':'text/plain'})).status, 415);
  assert.equal((await post('start?model=other', {})).status, 404);
  assert.equal((await post('start', {text:'重'.repeat(3000)})).status, 413);
  const memory = await (await post('start', {})).json();
  assert.equal(memory.mode, 'memory');
  assert.equal(memory.life.available, false);
  assert.equal(existsSync(config.root), false);
  assert.equal(existsSync(join(home, '.ema-harbor')), false);
  assert.equal(existsSync(join(home, '.ema-harbor-access')), false);
  await Promise.all([close(), close()]);
});

test('standalone harbor still accepts legacy codes and resumes the same slot directly', async t => {
  const {start, config} = await fixture(t);
  const a = await start();
  const {code} = await issueHarborAccess(config);
  const opened = await (await a.post('start', {code})).json();
  assert.equal(opened.mode, 'saved');
  assert.equal(opened.life.available, false);
  const act = (app, session, ref) => app.post('act', {requestId:randomUUID(), ref}, session).then(r => r.json());
  const first = await act(a, opened.session, opened.view.join);
  const picked = await act(a, opened.session, first.view.floor[0].ref);
  assert.deepEqual(picked.view.bag.map(e => e.name), ['白贝壳']);
  await a.close();
  const b = await start();
  assert.equal((await b.post('start', {code})).status, 403);
  const current = await (await b.post('start', {local:true})).json();
  const again = await act(b, current.session, current.view.join);
  assert.deepEqual(again.view.bag.map(e => e.name), ['白贝壳']);
  revokeHarborAccess(config);
  assert.equal((await b.post('close', {}, current.session)).status, 403);
});

test('standalone harbor can open local saves without artwork, pairing or SDK', async t => {
  const {start, base, home} = await fixture(t);
  unlinkSync(join(base, 'ui/town-cast.webp'));
  await assert.rejects(start({model:'demo/harbor'}), {code:'ERR_MODULE_NOT_FOUND'});
  assert.equal(existsSync(join(home, '.ema-harbor-access')), false);
  const lines = [];
  t.mock.method(console, 'log', text => lines.push(text));
  const {origin, post} = await start({save:true});
  assert.deepEqual(lines, []);
  assert.equal((await fetch(origin + '/ui/town-cast.webp')).status, 404);
  assert.equal((await post('start', {local:true})).status, 200);
  assert.equal(existsSync(join(home, '.ema-harbor-access')), false);
});

test('island serves only the 3D game, requires an explicit island start and keeps the trial offline', async t => {
  const {start, isle, home} = await fixture(t);
  const app = await isle();
  const entry = await (await fetch(app.origin + '/ui/play.js')).text();
  assert.match(entry, /openIsle/);
  assert.match(entry, /standalone:true,modelReady:false/);
  assert.match(await (await fetch(app.origin)).text(), /town-isle\.css/);
  for (const path of isleAssets) assert.equal(await (await fetch(app.origin + '/' + path)).text(), path);
  for (const path of ['/ui/town-harbor.js', '/ui/town-pixi.js', '/ui/isle/main.js', '/api/town/worlds']) {
    assert.equal((await fetch(app.origin + path)).status, 404);
  }
  assert.equal((await app.post('start', {})).status, 400);
  assert.equal((await (await start()).post('start', {isle:true})).status, 400);
  assert.equal((await app.post('start', {isle:true}, null, {'x-ema-world':'other'})).status, 403);
  assert.equal((await app.post('start', {isle:true}, null, {origin:'null'})).status, 403);
  assert.equal((await app.post('act', {text:'x'.repeat(8192)})).status, 413);
  const opened = await (await app.post('start', {isle:true})).json();
  assert.equal(opened.mode, 'memory');
  assert.equal(opened.life.available, false);
  const joined = await (await app.post('act', {requestId:randomUUID(), ref:opened.view.join}, opened.session)).json();
  assert.equal(joined.receipt.status, 'committed');
  assert.ok(joined.view.isle.map && joined.view.isle.edit);
  assert.equal(existsSync(join(home, '.ema-harbor')), false);
  assert.equal(existsSync(join(home, '.ema-harbor-access')), false);
  await assert.rejects(isle({source:true,model:'demo/isle'}), /SOURCE_OFFLINE_ONLY/);
});

test('local 3D saves use a distinct slot, keep map edits and reject duplicate opens without displacing play', async t => {
  const {start, isle} = await fixture(t);
  const lines = [];
  t.mock.method(console, 'log', text => lines.push(text));
  async function enter(launch, island) {
    const app = await launch({save:true});
    assert.deepEqual(lines, []);
    const options = island ? {isle:true,local:true} : {local:true};
    const opened = await (await app.post('start',options)).json();
    assert.equal(opened.mode, 'saved');
    assert.equal(opened.life.available, false);
    assert.equal((await app.post('start', options)).status, 409);
    const act = async (ref, args={}) => (await app.post('act', {requestId:randomUUID(),ref,...args},opened.session)).json();
    const joined = await act(opened.view.join);
    assert.equal(joined.receipt.status,'committed');
    return {view:joined.view, act, close:app.close};
  }
  const a = await enter(isle, true);
  const {edit,version,map} = a.view.isle;
  const changed = await a.act(edit, {edit:{version,tool:'flower',points:[{x:8,y:23}]}});
  assert.equal(changed.receipt.status,'committed');
  assert.notEqual(changed.view.isle.map,map);
  await a.close();
  const b = await enter(start, false);
  assert.equal(b.view.isle, undefined);
  await b.close();
  const resumed = await enter(isle, true);
  assert.equal(resumed.view.isle.map,changed.view.isle.map);
  await resumed.close();
});

test('both source games share the packaged offline slots and serve their generated renderer modules', async t => {
  const {start, isle, home} = await fixture(t);
  const {playHarbor} = await import('../scripts/play-harbor.mjs');
  const {playIsle} = await import('../scripts/play-isle.mjs');
  for (const [source, packaged, name, body] of [[playHarbor, start, 'pixi', {local:true}],
    [playIsle, isle, 'isle', {local:true,isle:true}]]) {
    const app = await start({source:true, save:true}, source);
    const script = await fetch(`${app.origin}/ui/town-${name}.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);
    assert.ok((await script.text()).length > 1000);
    const opened = await (await app.post('start', body)).json();
    assert.equal(opened.mode, 'saved');
    const requestId = randomUUID();
    const joined = await (await app.post('act', {requestId, ref:opened.view.join}, opened.session)).json();
    assert.equal(joined.receipt.status, 'committed');
    await app.close();
    const next = await packaged();
    const resumed = await (await next.post('start', body)).json();
    assert.equal(resumed.mode, 'saved');
    const receipt = await (await next.post('receipt', {requestId}, resumed.session)).json();
    assert.deepEqual(receipt.receipt, joined.receipt);
    await next.close();
  }
  assert.equal(existsSync(join(home, '.ema-harbor-access')), false);
});
