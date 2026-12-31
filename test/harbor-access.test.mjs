import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, renameSync, statSync,
  symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHarborAccess, issueHarborAccess, revokeHarborAccess } from '../src/harbor-access.mjs';
import { sdk, tool, data, result } from './ab-fixture.mjs';

const sdkLib = process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib');
const sdkPath = join(sdkLib, 'node_modules/@prismshadow/penguin-core/dist/index.js');
const headers = { 'x-ema-harbor': 'v1', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const model = { id: 'demo/harbor', provider: 'demo', modelId: 'harbor', thinking: ['low'],
  contextWindow: 131072, inputPrice: 142857, outputPrice: 285714 };

function fixture(t) {
  const home = mkdtempDisposableSync(join(tmpdir(), 'ema-harbor-access-'));
  const previous = process.env.HOME;
  process.env.HOME = home.path;
  const root = join(home.path, 'penguin'), projectId = 'default_project';
  const saves = join(home.path, '.ema-harbor'), access = join(home.path, '.ema-harbor-access');
  const file = sdk.projectConfigPath(root, projectId);
  t.mock.timers.enable({ apis: ['setInterval'] });
  let ms = Date.now();
  const config = { root, projectId, clock: () => ms };
  const hosts = [];
  t.after(async () => {
    try { await Promise.all(hosts.map(h => h.close())); }
    finally {
      if (previous === undefined) delete process.env.HOME;
      else process.env.HOME = previous;
      home.remove();
    }
  });
  function host(options = config) {
    const h = createHarborAccess(options);
    hosts.push(h);
    return h;
  }
  function seed(text = 'isolated-fixture') {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, { mode: 0o600 });
  }
  function cli(args, status = 0, lib = sdkLib, script = '../scripts/harbor-access.mjs') {
    const env = { HOME: home.path, PENGUIN_HOME: root, PENGUIN_LIB: lib, PENGUIN_MACHINE_HOME: join(home.path, 'machine'),
      XDG_CONFIG_HOME: join(home.path, 'config'), XDG_DATA_HOME: join(home.path, 'local'),
      XDG_CACHE_HOME: join(home.path, 'cache'), TMPDIR: home.path };
    const run = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args],
      { env, cwd: home.path, encoding: 'utf8' });
    assert.equal(run.status, status);
    assert.ok(![run.stdout, run.stderr].some(s => s.includes('fixture-private-value') || s.includes(home.path)));
    ms = Date.now();
    return run.stdout.trim().split('\n').at(-1);
  }
  return { config, host, cli, seed, saves, access, file, permission: () => join(access, readdirSync(access)[0], 'permission.json'),
    ai: { ...config, sdk, sdkPath, listModels: async () => [model], generate: async () => assert.fail('unexpected provider') },
    elapse: time => { ms += time; }, tick: () => { ms += 1000; t.mock.timers.tick(40); } };
}

async function call(h, op, session, body, status = 200) {
  const r = await h.handle({ path: '/harbor/' + op, method: op === 'state' ? 'GET' : 'POST',
    headers: session ? { ...headers, 'x-ema-session': session } : headers, body });
  assert.equal(r.status, status, op + ' ' + (r.body.error ?? ''));
  assert.match(r.headers['cache-control'], /no-store/);
  return r.body;
}
const pair = (h, code, status) => call(h, 'start', null, { code }, status);
const joinWorld = (h, initial) => call(h, 'act', initial.session, { requestId: randomUUID(), ref: initial.view.join });

test('Local saves · a bound host accepts only the two offline starts and never looks up a provider', async t => {
  const f = fixture(t);
  let catalogs = 0;
  const h = f.host({ ...f.ai, localSaves: true, listModels: async () => { catalogs++; return [model]; } });
  const local = { local: true };
  await call(f.host(), 'start', null, local, 403);
  for (const patch of [{ local: false }, { local: 1 }, { isle: false }, { isle: 'true' }, { code: 'x' },
    { model: 'demo' }, { subject: 'x' }, { path: 'x' }, { slot: 'x' }, { life: {} }]) {
    await call(h, 'start', null, { ...local, ...patch }, 400);
  }
  for (const patch of [{ 'x-ema-world': 'other' }, { 'sec-fetch-site': 'cross-site' },
    { host: 'localhost', origin: 'https://other.invalid' }, { 'content-type': 'text/plain' }]) {
    assert.equal((await h.handle({ path: '/harbor/start', method: 'POST', headers: { ...headers, ...patch },
      body: local })).status, 403);
  }
  assert.equal(existsSync(f.saves), false);
  const memory = await call(h, 'start', null, {});
  await call(h, 'start', memory.session, local, 400);
  const [first, busy, other] = await Promise.all([call(h, 'start', null, local), call(h, 'start', null, local, 409),
    call(h, 'start', null, { ...local, isle: true })]);
  assert.deepEqual(busy, { error: 'BUSY' });
  assert.equal(first.mode, 'saved');
  assert.equal(other.mode, 'saved');
  assert.equal((await joinWorld(h, first)).life.available, false);
  assert.ok((await joinWorld(h, other)).view.isle.map);
  await call(h, 'ai/start', first.session, { confirmed: true, ticket: randomUUID() }, 403);
  f.tick();
  assert.equal(catalogs, 0);
  assert.equal(existsSync(f.access), false);
  assert.equal(existsSync(f.config.root), false);
  assert.equal(readdirSync(f.saves).length, 2);
  assert.equal((await call(h, 'state', memory.session)).mode, 'memory');
  const second = f.host({ ...f.config, localSaves: true });
  assert.deepEqual(await call(second, 'start', null, local, 409), { error: 'BUSY' });
  assert.equal((await call(h, 'state', first.session)).view.present, true);
  await call(h, 'close', first.session, {});
  await call(second, 'start', null, local);
  assert.equal((await call(h, 'state', other.session)).view.present, true);
});

test('Local saves · legacy offline receipts survive, pairing remains usable and revoke ends the active session', async t => {
  const f = fixture(t), h = f.host({ ...f.config, localSaves: true });
  const local = { local: true };
  const { code } = await issueHarborAccess(f.config);
  const initial = await call(h, 'start', null, local);
  const joined = await joinWorld(h, initial);
  const action = { requestId: randomUUID(), ref: joined.view.floor[0].ref };
  const picked = await call(h, 'act', initial.session, action);
  assert.equal(picked.receipt.status, 'committed');
  await call(h, 'close', initial.session, {});
  const paired = await pair(h, code);
  assert.deepEqual((await call(h, 'receipt', paired.session, { requestId: action.requestId })).receipt, picked.receipt);
  await call(h, 'start', null, local, 409);
  assert.equal((await call(h, 'state', paired.session)).mode, 'saved');
  await call(h, 'close', paired.session, {});
  const resumed = await call(h, 'start', null, local);
  assert.deepEqual((await joinWorld(h, resumed)).view.bag.map(i => i.name), ['白贝壳']);
  revokeHarborAccess(f.config);
  await call(h, 'state', resumed.session, undefined, 403);
  const again = await call(h, 'start', null, local);
  assert.notEqual(again.session, resumed.session);
  await issueHarborAccess(f.config);
  assert.equal((await call(h, 'state', again.session)).mode, 'saved');
  assert.equal(readdirSync(f.saves).length, 1);
});

test('Harbor access · an unpaired request never consults a project, opens a slot or consumes a malformed start', async t => {
  const f = fixture(t), noCatalog = { ...f.config, listModels() { assert.fail('offline catalog access'); } };
  const h = f.host(noCatalog);
  const memory = await call(h, 'start', null, {});
  assert.equal(memory.mode, 'memory');
  for (const code of [null, true, {}, ' ', 'x'.repeat(24)]) {
    assert.deepEqual(await pair(h, code, 403), { error: 'INVALID_CODE' });
  }
  assert.equal(existsSync(f.access), false);
  const { code } = await issueHarborAccess(noCatalog);
  assert.match(code, /^[A-Za-z0-9_-]{24}$/);
  const req = { method: 'POST', path: '/harbor/start', headers, body: { code } };
  for (const patch of [{ query: { code } }, { headers: { ...headers, 'x-ema-generation': '1' } },
    { headers: { ...headers, 'sec-fetch-site': 'cross-site' } }, { headers: { ...headers, 'content-type': 'text/plain' } },
    { headers: { ...headers, host: 'local.invalid', origin: 'https://other.invalid' } }]) {
    assert.equal((await h.handle({ ...req, ...patch })).status, 403);
  }
  await call(h, 'start', memory.session, { code }, 400);
  for (const key of ['subject', 'model', 'slot', 'path', 'life']) await call(h, 'start', null, { code, [key]: 'fake' }, 400);
  await pair(f.host({ ...f.config, projectId: 'other' }), code, 403);
  await pair(f.host({ ...f.config, root: f.config.root + '-other' }), code, 403);
  assert.equal(existsSync(f.saves), false);
  assert.equal(existsSync(f.config.root), false);
  assert.equal(statSync(f.access).mode & 0o777, 0o700);
  assert.equal(statSync(f.permission()).mode & 0o777, 0o600);
  assert.equal(readFileSync(f.permission(), 'utf8').includes(code), false);
  const [saved, replay] = await Promise.all([pair(h, code), pair(f.host(), code, 403)]);
  assert.deepEqual(replay, { error: 'INVALID_CODE' });
  assert.equal(saved.mode, 'saved');
  assert.equal(saved.life.available, false);
  assert.equal(saved.view.present, false);
  assert.equal(JSON.stringify(saved).includes(code), false);
  assert.equal(readFileSync(f.permission(), 'utf8').includes(saved.session), false);
  await pair(h, code, 403);
  await pair(h, 'x'.repeat(24), 403);
  assert.equal((await call(h, 'state', saved.session)).mode, 'saved');
  assert.equal((await call(h, 'state', memory.session)).mode, 'memory');
  await call(h, 'ai/start', saved.session, { confirmed: true, ticket: randomUUID() }, 403);
});

test('Harbor access · CLI issuance, expiry, re-pair, durable original receipt, revoke and offline operation without SDK', async t => {
  const f = fixture(t), missing = join(f.config.root, 'no-sdk'), h = f.host();
  f.cli(['--model'], 2, missing);
  f.cli(['--revoke', '--model'], 2, missing);
  f.cli(['--list'], 1, missing);
  assert.equal(existsSync(f.access), false);
  const stale = f.cli([], 0, missing);
  f.elapse(120000);
  await pair(h, stale, 403);
  const superseded = f.cli([], 0, missing), current = f.cli([], 0, missing);
  await pair(h, superseded, 403);
  const first = await pair(h, current);
  const joined = await joinWorld(h, first);
  const leave = { ref: joined.view.leave, requestId: randomUUID() };
  const old = await call(h, 'act', first.session, leave);
  assert.equal(old.receipt.status, 'committed');
  const next = await pair(h, f.cli([], 0, missing));
  assert.notEqual(first.session, next.session);
  await call(h, 'state', first.session, undefined, 410);
  const receipt = await call(h, 'receipt', next.session, { requestId: leave.requestId });
  assert.deepEqual(receipt.receipt, old.receipt);
  f.cli(['--revoke'], 0, missing, '../src/harbor-access.mjs');
  await call(h, 'state', next.session, undefined, 403);
  await h.close();
  assert.equal(readdirSync(f.saves).length, 1);
  assert.equal(existsSync(f.config.root), false);
});

test('Harbor access · clock rollback, expiration, insecure permissions and symlinked grant close access', async t => {
  const f = fixture(t), h = f.host();
  const issue = () => issueHarborAccess(f.config);
  const stale = await issue();
  f.elapse(-1);
  await pair(h, stale.code, 403);
  f.elapse(5);
  const first = await pair(h, (await issue()).code);
  f.elapse(3600000);
  await call(h, 'state', first.session, undefined, 403);
  const second = await pair(h, (await issue()).code);
  chmodSync(f.permission(), 0o644);
  await call(h, 'state', second.session, undefined, 403);
  await assert.rejects(issue);
  chmodSync(f.permission(), 0o600);
  await call(h, 'state', second.session, undefined, 403);
  const permission = f.permission(), original = permission + '.original';
  renameSync(permission, original);
  symlinkSync(original, permission);
  await assert.rejects(issue);
  assert.throws(() => revokeHarborAccess(f.config));
});

test('Harbor access · replacement cannot open a second writer before the previous host has retired', async t => {
  const f = fixture(t), first = f.host(), second = f.host();
  const issue = async () => (await issueHarborAccess(f.config)).code;
  const original = await pair(first, await issue());
  await joinWorld(first, original);
  const fresh = await issue();
  assert.deepEqual(await pair(second, fresh, 409), { error: 'BUSY' });
  await call(first, 'state', original.session, undefined, 403);
  await first.close();
  await pair(second, fresh, 403);
  const resumed = await pair(second, await issue());
  assert.equal(resumed.view.present, false);
  assert.equal(readdirSync(f.saves).length, 1);
});

test('Harbor access · actual local Penguin catalog in a disposable project, no provider request or credential in output', async t => {
  const f = fixture(t);
  f.seed(`[providers.deepseek]
api_key = "fixture-private-value"
[[models]]
provider = "deepseek"
model_id = "deepseek-v4-flash"
context_window = 1000000
max_output_tokens = 8192
[models.pricing]
unit = "usd_per_mtok"
cache_read = 0.01
cache_write = 0.05
output = 0.1`);
  const selected = 'deepseek/deepseek-v4-flash';
  assert.equal(f.cli(['--list']), selected);
  f.cli(['--model', 'unknown/model'], 1);
  assert.equal(existsSync(f.access), false);
  const code = f.cli(['--', '--model', selected]);
  assert.doesNotMatch(readFileSync(f.permission(), 'utf8'), /fixture-private-value|deepseek/);
  const h = f.host({ ...f.config, sdk, sdkPath, generate: async () => assert.fail('unexpected provider') });
  const initial = await pair(h, code);
  const joined = await joinWorld(h, initial);
  assert.equal(joined.life.modelId, selected);
  assert.equal(joined.life.active, false);
  assert.equal(joined.life.attempts, 0);
  assert.doesNotMatch(JSON.stringify(joined), /fixture-private-value|api_key|inputPrice|outputPrice/);
  f.seed('config changed');
  await call(h, 'ai/start', initial.session, { confirmed: true, ticket: joined.life.ticket }, 403);
});

test('Harbor access · missing or changed project, ambiguous model and no provider never fall back to another route', async t => {
  const f = fixture(t);
  await assert.rejects(issueHarborAccess(f.ai, model.id));
  f.seed();
  for (const routes of [[], [model, model], [{ ...model, thinking: [] }], [{ ...model, url: 'private' }]]) {
    await assert.rejects(issueHarborAccess({ ...f.ai, listModels: async () => routes }, model.id));
  }
  const issue = async () => (await issueHarborAccess(f.ai, model.id)).code;
  const preview = f.host();
  assert.deepEqual(await pair(preview, await issue(), 409), { error: 'MODEL_UNAVAILABLE' });
  const changed = f.host({ ...f.ai, listModels: async () => [{ ...model, outputPrice: 10 }] });
  await pair(changed, await issue(), 409);
  const outdated = await issue();
  f.seed('different revision');
  await pair(f.host(f.ai), outdated, 409);
  assert.equal(existsSync(f.saves), false);
});

test('Harbor access · explicit presence and fee consent, synthetic native choice and two fixed slots across model changes', async t => {
  const f = fixture(t);
  f.seed();
  const requests = [], answer = '在水里看见两个月亮了。';
  const h = f.host({ ...f.ai, generate: async req => {
    assert.equal(req.root, f.config.root);
    assert.equal(req.projectId, f.config.projectId);
    assert.equal(req.sdkPath, sdkPath);
    assert.equal(req.model.id, model.id);
    assert.equal(req.permit(Buffer.byteLength(req.wire)), true);
    const input = JSON.parse(req.wire);
    requests.push(input);
    const event = requests.length === 1 ?
      tool('say', { text: answer, targetRef: data(input).scene.residents[0].targetRef }) : sdk.assistantText('');
    return { value: [event], inputUnits: 1000, outputUnits: 100 };
  } });
  const offline = await pair(h, (await issueHarborAccess(f.config)).code);
  assert.equal(offline.life.available, false);
  const { code } = await issueHarborAccess(f.ai, model.id);
  const open = await pair(h, code);
  assert.equal(open.life.modelId, model.id);
  assert.equal(open.life.active, false);
  assert.equal(open.life.ticket, undefined);
  const joined = await joinWorld(h, open);
  const consent = { confirmed: true, ticket: joined.life.ticket };
  await call(h, 'ai/start', open.session, { ...consent, modelId: 'replacement' }, 403);
  const active = await call(h, 'ai/start', open.session, consent);
  await call(h, 'ai/start', open.session, consent, 403);
  assert.equal(active.life.active, true);
  const requestId = randomUUID();
  const action = await call(h, 'act', open.session, { requestId, ref: active.view.listeners.find(e => e.name === '缪缪').ref,
    text: '你在看什么？' });
  assert.equal(requests.length, 0);
  f.tick();
  await new Promise(resolve => setImmediate(resolve));
  const state = await call(h, 'state', open.session);
  assert.equal(requests.length, 2);
  assert.equal(state.life.attempts, 2);
  assert.equal(result(requests[1]).status, 'committed');
  assert.deepEqual(state.view.heard, [{ name: '缪缪', text: answer, validForMs: 30000 }]);
  await call(h, 'close', open.session, {});
  const other = { ...model, id: 'demo/another', modelId: 'another' };
  const config = { ...f.ai, listModels: async () => [other] };
  const next = f.host(config);
  const again = await pair(next, (await issueHarborAccess(config, other.id)).code);
  assert.equal(again.life.active, false);
  assert.equal(again.life.modelId, other.id);
  assert.equal(readdirSync(f.saves).length, 2);
  assert.deepEqual((await call(next, 'receipt', again.session, { requestId })).receipt, action.receipt);
});

test('Harbor access · a changed grant or shutdown during catalog lookup cannot create a late writer', async t => {
  const f = fixture(t);
  f.seed();
  for (const revoke of [true, false]) {
    const wait = Promise.withResolvers(), ac = new AbortController();
    const h = f.host({ ...f.ai, signal: ac.signal, listModels: () => wait.promise });
    const { code } = await issueHarborAccess(f.ai, model.id);
    const starting = pair(h, code, revoke ? 409 : 403);
    if (revoke) revokeHarborAccess(f.config);
    else ac.abort();
    wait.resolve([model]);
    await starting;
    await h.close();
    assert.equal(existsSync(f.saves), false);
  }
});

test('Harbor access · revoke while a provider awaits final gate permit denies dispatch and settles the writer', async t => {
  const f = fixture(t);
  f.seed();
  const wait = Promise.withResolvers();
  let attempts = 0, permitted;
  const h = f.host({ ...f.ai, generate: async req => {
    attempts++;
    await wait.promise;
    permitted = req.permit(Buffer.byteLength(req.wire));
    throw Error('NO_HANDOFF');
  } });
  const open = await pair(h, (await issueHarborAccess(f.ai, model.id)).code);
  const joined = await joinWorld(h, open);
  const started = await call(h, 'ai/start', open.session, { ticket: joined.life.ticket, confirmed: true });
  for (let i = 0; i < 3; i++) {
    f.elapse(5000);
    await call(h, 'ai/pulse', open.session, { heartbeat: started.life.heartbeat });
  }
  f.tick();
  await new Promise(resolve => setImmediate(resolve));
  try {
    assert.equal(attempts, 1);
    revokeHarborAccess(f.config);
    f.tick();
  } finally { wait.resolve(); }
  await h.close();
  assert.equal(permitted, false);
  assert.equal(attempts, 1);
});
