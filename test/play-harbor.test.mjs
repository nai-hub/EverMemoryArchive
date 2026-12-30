import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempDisposableSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { harborAssets } from '../scripts/harbor-assets.mjs';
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
  const base = join(build, 'package/workbenches/ema-friends'), lib = join(base, 'lib-v0620');
  mkdirSync(scripts);
  mkdirSync(join(lib, 'engine'), {recursive:true});
  mkdirSync(join(base, 'ui'));
  for (const file of ['play-harbor.mjs', 'friends-release.mjs', 'harbor-assets.mjs']) {
    copyFileSync(new URL('../scripts/' + file, import.meta.url), join(scripts, file));
  }
  writeFileSync(join(dist, 'friends-build.txt'), build + '\n');
  for (const path of harborAssets) writeFileSync(join(base, path), path);
  writeFileSync(join(base, 'ui/town.html'), 'not a game asset');
  copyFileSync(new URL('../plugin/workbenches/ema-friends/lib/local.mjs', import.meta.url), join(lib, 'local.mjs'));
  const engine = new URL('../src/harbor-access.mjs', import.meta.url);
  writeFileSync(join(lib, 'engine/harbor-access.mjs'), `export * from ${JSON.stringify(engine.href)};`);
  const {playHarbor} = await import(pathToFileURL(join(scripts, 'play-harbor.mjs')).href);
  async function start(options) {
    const app = await playHarbor(options);
    servers.push(app);
    const {origin} = app;
    const post = (op, data, session, headers = {}) => fetch(origin + '/api/harbor/' + op, {
      method:'POST', headers:{origin, 'x-ema-harbor':'v1', 'content-type':'application/json',
        ...(session && {'x-ema-session':session}), ...headers}, body:JSON.stringify(data)});
    return {...app, post};
  }
  return {start, home, base, config:{root, projectId:'default_project'}};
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
  for (const path of harborAssets) assert.equal(await (await fetch(origin + '/' + path)).text(), path);
  for (const path of ['/ui/town.html', '/api/town/state', '/api/town/worlds', '/lib-v0620/local.mjs']) {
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

test('standalone harbor reopens the same local slot only after renewed consent', async t => {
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
  const renewed = await issueHarborAccess(config);
  const current = await (await b.post('start', {code:renewed.code})).json();
  const again = await act(b, current.session, current.view.join);
  assert.deepEqual(again.view.bag.map(e => e.name), ['白贝壳']);
  revokeHarborAccess(config);
  assert.equal((await b.post('close', {}, current.session)).status, 403);
});

test('standalone harbor can start without artwork, prints a requested code only in the terminal and fails closed without SDK', async t => {
  const {start, base, home} = await fixture(t);
  unlinkSync(join(base, 'ui/town-cast.webp'));
  await assert.rejects(start({model:'demo/harbor'}), {code:'ERR_MODULE_NOT_FOUND'});
  assert.equal(existsSync(join(home, '.ema-harbor-access')), false);
  const lines = [];
  t.mock.method(console, 'log', text => lines.push(text));
  const {origin, post} = await start({save:true});
  const code = lines.at(-1);
  assert.ok(/^[\w-]{24}$/.test(code));
  for (const path of ['/', '/ui/play.js']) {
    assert.ok(!(await (await fetch(origin + path)).text()).includes(code));
  }
  assert.equal((await fetch(origin + '/ui/town-cast.webp')).status, 404);
  assert.equal((await post('start', {code})).status, 200);
});
