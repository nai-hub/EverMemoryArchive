import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import { normalizeOutboundTools, classifyDiagCode } from '../src/penguin-worker.mjs';
import { generatePenguin, listPenguinModels } from '../src/penguin.mjs';
import { createGate, penguinPolicy } from '../src/gate.mjs';
import { lifeV8Definition } from '../src/life-tools.mjs';
import { chatTools, tools as convTools } from '../src/conversation-tools.mjs';
import {
  perceptionCatalogVersion,
  perceptionTownTools,
  toolCatalogDigest,
  catalogSnapshot,
} from '../src/tool-catalog.mjs';
import { setup } from './ab-fixture.mjs';

const sdkPath = join(
  process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js',
);
const adapterUrl = pathToFileURL(resolve('src/penguin.mjs')).href;
const gateUrl = pathToFileURL(resolve('src/gate.mjs')).href;

function collectSchemaIssues(node, path = 'root', issues = []) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return issues;
  if (Object.hasOwn(node, 'enum') && node.type === undefined) {
    issues.push(`${path}: enum without type`);
  }
  if (node.type === 'boolean' && Object.hasOwn(node, 'enum')) {
    issues.push(`${path}: boolean with redundant enum`);
  }
  if (node.properties && typeof node.properties === 'object' && !Array.isArray(node.properties)) {
    for (const [k, v] of Object.entries(node.properties)) {
      collectSchemaIssues(v, `${path}.properties.${k}`, issues);
    }
  }
  if (node.items) {
    if (Array.isArray(node.items)) {
      node.items.forEach((item, i) => collectSchemaIssues(item, `${path}.items[${i}]`, issues));
    } else {
      collectSchemaIssues(node.items, `${path}.items`, issues);
    }
  }
  for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) {
    if (Array.isArray(node[key])) {
      node[key].forEach((item, i) => collectSchemaIssues(item, `${path}.${key}[${i}]`, issues));
    }
  }
  for (const key of ['additionalProperties', 'not', 'if', 'then', 'else']) {
    if (node[key] && typeof node[key] === 'object' && !Array.isArray(node[key])) {
      collectSchemaIssues(node[key], `${path}.${key}`, issues);
    }
  }
  return issues;
}

function runNode(args, env) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, args, {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('exit', code => resolvePromise({ code, stdout, stderr }));
  });
}

test('HF-1: normalizeOutboundTools fixes ema-tools/8 + chatTools + compose/share without mutating catalog or digest', async t => {
  const beforeDigest = toolCatalogDigest('persona', perceptionCatalogVersion);
  const rawTools = [
    ...perceptionTownTools.map(name => lifeV8Definition(name)),
    chatTools.readChat,
    chatTools.sendChat,
    chatTools.readRoom,
    convTools.compose,
    convTools.share,
  ];
  const rawSnapshot = structuredClone(rawTools);

  // Confirm raw catalog intentionally contains the offending patterns
  assert.equal(rawTools.find(x => x.name === 'viewPlan').parameters.properties.timeWindow.properties.timeZone.type, undefined);
  assert.equal(rawTools.find(x => x.name === 'compose').parameters.properties.illustration.type, undefined);
  assert.deepEqual(rawTools.find(x => x.name === 'rememberIntent').parameters.properties.uncertain, {
    type: 'boolean',
    enum: [true, false],
  });

  const normalized = normalizeOutboundTools(rawTools);

  // Original input and catalog digest remain untouched
  assert.deepEqual(rawTools, rawSnapshot);
  assert.equal(toolCatalogDigest('persona', perceptionCatalogVersion), beforeDigest);
  const snapV8 = catalogSnapshot([
    ...perceptionTownTools.map(name => lifeV8Definition(name)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', perceptionCatalogVersion);
  assert.equal(snapV8.catalogDigest, beforeDigest);

  // Every normalized tool schema has zero offending patterns
  for (const tool of normalized) {
    assert.deepEqual(collectSchemaIssues(tool.parameters, tool.name), []);
  }
  assert.deepEqual(
    normalized.find(x => x.name === 'viewPlan').parameters.properties.timeWindow.properties.timeZone,
    { type: 'string', enum: ['UTC'] },
  );
  assert.deepEqual(
    normalized.find(x => x.name === 'changePlan').parameters.properties.timeWindow.properties.timeZone,
    { type: 'string', enum: ['UTC'] },
  );
  assert.deepEqual(
    normalized.find(x => x.name === 'compose').parameters.properties.illustration,
    { type: 'string', enum: ['sea', 'garden'] },
  );
  assert.deepEqual(
    normalized.find(x => x.name === 'share').parameters.properties.purpose,
    { type: 'string', enum: ['moments', 'qq'] },
  );
  assert.deepEqual(
    normalized.find(x => x.name === 'rememberIntent').parameters.properties.uncertain,
    { type: 'boolean' },
  );

  // End-to-end offline worker invocation using google-official client_type (gemini-4-hydrogen)
  const dir = await mkdtemp(join(tmpdir(), 'ema-hf-schema-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'penguin');
  const projectId = 'fixture';
  await mkdir(join(root, 'projects', projectId), { recursive: true });
  await writeFile(join(root, 'projects', projectId, '.project_config.toml'), `
[providers.penguin-go]
client_type = "openai-responses"
api_key = "fixture-only-key"
base_url = "https://penguin-go.example/v1"

[[models]]
provider = "penguin-go"
model_id = "gemini-4-hydrogen"
context_window = 1000000
max_output_tokens = 8192

[models.pricing]
unit = "usd_per_mtok"
cache_read = 0.1
cache_write = 0.14
output = 0.28
`);

  const capture = join(dir, 'capture.json');
  const preload = join(dir, 'preload.mjs');
  const runner = join(dir, 'runner.mjs');

  const sse = [
    ['response.output_item.added', { type: 'response.output_item.added', output_index: 0,
      item: { id: 'msg_1', type: 'message', role: 'assistant', status: 'in_progress', content: [] } }],
    ['response.output_text.delta', { type: 'response.output_text.delta', item_id: 'msg_1',
      output_index: 0, content_index: 0, delta: 'normalized ok' }],
    ['response.output_item.done', { type: 'response.output_item.done', output_index: 0,
      item: { id: 'msg_1', type: 'message', role: 'assistant', status: 'completed',
        content: [{ type: 'output_text', text: 'normalized ok', annotations: [] }] } }],
    ['response.completed', { type: 'response.completed', response: {
      id: 'resp_1', object: 'response', created_at: 1, status: 'completed',
      model: 'gemini-4-hydrogen', output: [], parallel_tool_calls: true,
      usage: { input_tokens: 120, input_tokens_details: { cached_tokens: 20 },
        output_tokens: 15, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 135 },
    } }],
  ].map(([ev, d]) => `event: ${ev}\ndata: ${JSON.stringify(d)}\n\n`).join('') + 'data: [DONE]\n\n';

  await writeFile(preload, `
import { writeFile } from 'node:fs/promises';
globalThis.fetch = async (input, init = {}) => {
  const body = typeof init.body === 'string' ? init.body : '';
  await writeFile(${JSON.stringify(capture)}, body);
  return new Response(${JSON.stringify(sse)}, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
};
`);

  await writeFile(runner, `
import { generatePenguin, listPenguinModels } from ${JSON.stringify(adapterUrl)};
const sdk = await import(${JSON.stringify(pathToFileURL(sdkPath).href)});
const wire = JSON.stringify({
  systemPrompt: 'sys',
  tools: ${JSON.stringify(rawTools)},
  messages: [sdk.userText('hello')],
  thinking: 'low',
  sessionId: 'sess-hf1',
});
const [model] = await listPenguinModels({ sdkPath: ${JSON.stringify(sdkPath)}, root: ${JSON.stringify(root)}, projectId: ${JSON.stringify(projectId)} });
const result = await generatePenguin({
  permit: () => true,
  sdkPath: ${JSON.stringify(sdkPath)},
  root: ${JSON.stringify(root)},
  projectId: ${JSON.stringify(projectId)},
  model,
  wire,
  submitBefore: Date.now() + 10_000,
});
process.stdout.write(JSON.stringify({ ok: true, result }));
`);

  const run = await runNode(['--import', preload, runner], {});
  assert.equal(run.code, 0, run.stderr);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.result.value[0].payload.text, 'normalized ok');

  const { readFile } = await import('node:fs/promises');
  const sentBody = JSON.parse(await readFile(capture, 'utf8'));
  const decls = sentBody.tools;
  for (const decl of decls) {
    assert.deepEqual(collectSchemaIssues(decl.parameters, decl.name), []);
  }
  const viewPlanDecl = decls.find(d => d.name === 'viewPlan');
  assert.deepEqual(viewPlanDecl.parameters.properties.timeWindow.properties.timeZone, { type: 'string', enum: ['UTC'] });
  const composeDecl = decls.find(d => d.name === 'compose');
  assert.deepEqual(composeDecl.parameters.properties.illustration, { type: 'string', enum: ['sea', 'garden'] });
  const rememberIntentDecl = decls.find(d => d.name === 'rememberIntent');
  assert.deepEqual(rememberIntentDecl.parameters.properties.uncertain, { type: 'boolean' });
});

test('HF-2: worker + penguin + gate propagate diagCode, preserve freeze invariants, and upgrade legacy DB idempotently', async t => {
  // Unit check for classifyDiagCode
  assert.equal(classifyDiagCode({ errorType: 'RateLimitExceeded', message: 'too fast' }, 'transport'), 'rate_limited');
  assert.equal(classifyDiagCode({ status: 429, message: 'err' }, 'transport'), 'rate_limited');
  assert.equal(classifyDiagCode({ message: 'Rate limit exceeded' }, 'transport'), 'rate_limited');
  assert.equal(classifyDiagCode({ errorType: 'InvalidRequestError', status: 400 }, 'transport'), 'invalid_request');
  assert.equal(classifyDiagCode({ name: 'UnsupportedParameterError' }, 'transport'), 'invalid_request');
  assert.equal(classifyDiagCode({ errorType: 'AuthenticationError', status: 401 }, 'transport'), 'auth_error');
  assert.equal(classifyDiagCode({ errorType: 'PermissionDeniedError', status: 403 }, 'transport'), 'auth_error');
  assert.equal(classifyDiagCode({ name: 'ModelIdleTimeoutError' }, 'transport'), 'expired');
  assert.equal(classifyDiagCode({ name: 'TimeoutError' }, 'transport'), 'expired');
  assert.equal(classifyDiagCode({ name: 'AbortError' }, 'transport'), 'expired');
  assert.equal(classifyDiagCode(new Error('network reset'), 'transport'), 'transport');

  // Legacy DB upgrade without diag_code column
  const db = new DatabaseSync(':memory:');
  t.after(() => { if (db.isOpen) db.close(); });
  db.exec(`
    CREATE TABLE gate_control (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), high_water INTEGER NOT NULL,
      policy TEXT, quarantined INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    INSERT INTO gate_control(singleton,high_water) VALUES(1,0);
    CREATE TABLE gate_attempt (
      seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL,
      task TEXT NOT NULL, root TEXT NOT NULL, persona TEXT NOT NULL, world TEXT NOT NULL,
      binding TEXT NOT NULL, request_key TEXT NOT NULL, digest TEXT NOT NULL,
      kind TEXT NOT NULL, round INTEGER NOT NULL, ordinal INTEGER NOT NULL,
      opened INTEGER NOT NULL, bucket INTEGER NOT NULL, deadline INTEGER NOT NULL,
      input_units INTEGER NOT NULL, output_cap INTEGER NOT NULL, worst INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('reserved','possible','metered','settled','released','unknown')),
      output_units INTEGER, actual INTEGER, eligible INTEGER NOT NULL DEFAULT 0, reason TEXT,
      UNIQUE(task,request_key)
    ) STRICT;
    INSERT INTO gate_attempt(id,task,root,persona,world,binding,request_key,digest,kind,round,ordinal,opened,bucket,deadline,input_units,output_cap,worst,state,output_units,actual,eligible,reason)
    VALUES('legacy-1','t-old','r-old','p-old','w-old','b-old','k-old','d-old','text',1,1,100,0,5000,100,10,50,'settled',5,10,1,NULL);
  `);
  const tx = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const res = fn(); db.exec('COMMIT'); return res; }
    catch (err) { if (db.isTransaction) db.exec('ROLLBACK'); throw err; }
  };
  const makeGate = () => createGate({
    db, tx, policy: penguinPolicy, now: () => 1000, authorize: () => true,
  });
  // Run createGate twice to verify idempotency
  makeGate();
  const gate = makeGate();
  assert.equal(db.prepare('PRAGMA table_info(gate_attempt)').all().some(c => c.name === 'diag_code'), true);
  const oldRow = db.prepare('SELECT * FROM gate_attempt WHERE id=?').get('legacy-1');
  assert.equal(oldRow.state, 'settled');
  assert.equal(oldRow.diag_code, null);

  // Offline worker + gate tests for 429, 400, 401, and timeout expired
  const dir = await mkdtemp(join(tmpdir(), 'ema-hf-diag-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'penguin');
  const projectId = 'fixture';
  await mkdir(join(root, 'projects', projectId), { recursive: true });
  await writeFile(join(root, 'projects', projectId, '.project_config.toml'), `
[providers.penguin-go]
client_type = "openai-responses"
api_key = "fixture-only-key"
base_url = "https://penguin-go.example/v1"

[[models]]
provider = "penguin-go"
model_id = "gemini-4-hydrogen"
context_window = 1000000
max_output_tokens = 8192

[models.pricing]
unit = "usd_per_mtok"
cache_read = 0.1
cache_write = 0.14
output = 0.28
`);

  const preload = join(dir, 'preload.mjs');
  const runner = join(dir, 'runner.mjs');

  await writeFile(preload, `
globalThis.fetch = async (input, init = {}) => {
  const mode = process.env.EMA_DIAG_MODE;
  if (mode === '429') {
    return new Response(JSON.stringify({ error: { message: 'rate limit', type: 'RateLimitExceeded' } }), {
      status: 429, headers: { 'content-type': 'application/json' },
    });
  }
  if (mode === '400') {
    return new Response(JSON.stringify({ error: { message: 'bad schema', type: 'InvalidRequestError' } }), {
      status: 400, headers: { 'content-type': 'application/json' },
    });
  }
  if (mode === '401') {
    return new Response(JSON.stringify({ error: { message: 'bad key', type: 'AuthenticationError' } }), {
      status: 401, headers: { 'content-type': 'application/json' },
    });
  }
  if (mode === 'slow') {
    await new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
    });
  }
  return new Response('unexpected', { status: 500 });
};
`);

  await writeFile(runner, `
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { generatePenguin, listPenguinModels } from ${JSON.stringify(adapterUrl)};
import { createGate, penguinPolicy } from ${JSON.stringify(gateUrl)};

const sdk = await import(${JSON.stringify(pathToFileURL(sdkPath).href)});
const db = new DatabaseSync(':memory:');
let t = Date.now();
const tx = fn => {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { if (db.isTransaction) db.exec('ROLLBACK'); throw e; }
};
const [model] = await listPenguinModels({ sdkPath: ${JSON.stringify(sdkPath)}, root: ${JSON.stringify(root)}, projectId: ${JSON.stringify(projectId)} });
const gate = createGate({
  db, tx, policy: penguinPolicy, now: () => t, authorize: () => true,
  selectModel: () => model, admit: () => true,
  spendingLimits: () => ({ taskBudget: null, sharedBudget: null, sharedAttempts: null }),
});
const wire = JSON.stringify({
  systemPrompt: 'sys',
  tools: [],
  messages: [sdk.userText('hi')],
  thinking: 'low',
  sessionId: 'sess-diag',
});
const mode = process.env.EMA_DIAG_MODE;
const turnId = 'turn-' + mode;
const ctx = {
  worldInstanceId: 'w', personaId: 'p', turnId, rootEventId: 'root-' + mode,
  leaseId: 'lease-' + mode, runtimeGeneration: 1, permissionVersion: 1, expiresAt: t + 100000,
};
const timeoutMs = mode === 'slow' ? 2500 : 10000;
if (mode === 'slow') ctx.expiresAt = t + timeoutMs;

let caughtError;
const res = await gate.run(ctx, { kind: 'text', key: 'k1', round: 1, wire }, async env => {
  try {
    return await generatePenguin({
      ...env,
      sdkPath: ${JSON.stringify(sdkPath)},
      root: ${JSON.stringify(root)},
      projectId: ${JSON.stringify(projectId)},
      model,
    });
  } catch (err) {
    caughtError = { code: err.code, diagCode: err.diagCode, unsent: err.unsent };
    throw err;
  }
});

const taskHash = createHash('sha256').update(JSON.stringify([turnId])).digest('hex');
const row = db.prepare('SELECT state, reason, eligible, actual, diag_code FROM gate_attempt WHERE task=?').get(taskHash);
const handoffs = db.prepare('SELECT count(*) n FROM gate_handoff').get().n;
const retry = await gate.run(ctx, { kind: 'text', key: 'k2', round: 2, wire }, () => { throw new Error('must not retry'); });
process.stdout.write(JSON.stringify({ res, caughtError, row, handoffs, retry }));
`);

  for (const [mode, expectedDiag] of [
    ['429', 'rate_limited'],
    ['400', 'invalid_request'],
    ['401', 'auth_error'],
    ['slow', 'expired'],
  ]) {
    const out = await runNode(['--import', preload, runner], { EMA_DIAG_MODE: mode });
    assert.equal(out.code, 0, `${mode}: ${out.stderr}`);
    const data = JSON.parse(out.stdout);
    assert.deepEqual(data.res, { ok: false, reason: 'unknown' }, mode);
    assert.equal(data.handoffs, 1, mode);
    assert.deepEqual(data.row, {
      state: 'unknown',
      reason: 'NEEDS_ATTENTION',
      eligible: 0,
      actual: null,
      diag_code: expectedDiag,
    }, mode);
    if (mode !== 'slow') {
      assert.equal(data.caughtError.diagCode, expectedDiag, mode);
      assert.equal(data.caughtError.unsent, false, mode);
    }
    assert.equal(data.retry.ok, false, mode);
    assert.equal(data.retry.reason, 'task-concurrency', mode);
  }

  // Also test preflight unavailable/expired diagCode on generatePenguin directly & meter-violation non-overwrite
  await assert.rejects(
    generatePenguin({
      sdkPath, root, projectId,
      wire: JSON.stringify({ systemPrompt: 's', tools: [], messages: [], thinking: 'low', sessionId: 's' }),
      submitBefore: Date.now() - 1,
    }),
    err => err.code === 'PENGUIN_EXPIRED' && err.diagCode === 'expired',
  );

  // Non-whitelist diagCode is sanitized to null (must run before meter-violation quarantine)
  const badDiagRes = await gate.run({
    worldInstanceId: 'w', personaId: 'p', turnId: 'turn-bad-diag', rootEventId: 'root-bad-diag',
    leaseId: 'lease-bad-diag', runtimeGeneration: 1, permissionVersion: 1, expiresAt: 100000,
  }, { kind: 'text', key: 'kbd', round: 1, wire: 'hello' }, async ({ permit }) => {
    assert.equal(permit(100), true);
    throw Object.assign(new Error('secret api_key=sk-123'), { diagCode: 'secret_leak_not_allowed' });
  });
  assert.deepEqual(badDiagRes, { ok: false, reason: 'unknown' });
  const badHash = createHash('sha256').update(JSON.stringify(['turn-bad-diag'])).digest('hex');
  const badRow = db.prepare('SELECT state, reason, diag_code FROM gate_attempt WHERE task=?').get(badHash);
  assert.deepEqual({ ...badRow }, { state: 'unknown', reason: 'NEEDS_ATTENTION', diag_code: null });

  // meter-violation keeps 'meter' and quarantines gate
  const mdb = new DatabaseSync(':memory:');
  t.after(() => { if (mdb.isOpen) mdb.close(); });
  const mtx = fn => {
    mdb.exec('BEGIN IMMEDIATE');
    try { const res = fn(); mdb.exec('COMMIT'); return res; }
    catch (err) { if (mdb.isTransaction) mdb.exec('ROLLBACK'); throw err; }
  };
  const mgate = createGate({ db: mdb, tx: mtx, policy: penguinPolicy, now: () => 1000, authorize: () => true });
  const meterRes = await mgate.run({
    worldInstanceId: 'w-meter', personaId: 'p-meter', turnId: 'turn-meter', rootEventId: 'root-meter',
    leaseId: 'lease-meter', runtimeGeneration: 1, permissionVersion: 1, expiresAt: 100000,
  }, { kind: 'text', key: 'km', round: 1, wire: 'hello' }, async ({ permit }) => {
    assert.equal(permit(100), true);
    throw Object.assign(new Error('meter'), { code: 'PENGUIN_METER', diagCode: 'meter' });
  });
  assert.deepEqual(meterRes, { ok: false, reason: 'meter-violation' });
  const meterHash = createHash('sha256').update(JSON.stringify(['turn-meter'])).digest('hex');
  const meterRow = mdb.prepare('SELECT state, reason, diag_code FROM gate_attempt WHERE task=?').get(meterHash);
  assert.deepEqual({ ...meterRow }, { state: 'unknown', reason: 'meter-violation', diag_code: 'meter' });
});

test('HF-3: town-room feedback() reads diagCode only when reply === "unknown" in private DM without touching delivered/public/null', async t => {
  const f = setup(t);
  const { session } = (await f.add('reader')).people[0];

  // 1. Delivered private DM -> no diagCode
  await f.say(session, 'hello delivered');
  await f.pulse(false);
  let hist = await f.call('history', { room: session, before: 0 });
  let dm1 = hist.messages.find(m => m.text === 'hello delivered');
  assert.equal(dm1.feedback.reply, 'delivered');
  assert.equal(Object.hasOwn(dm1.feedback, 'diagCode'), false);

  // 2. Unknown private DM with diagCode 'rate_limited'
  f.reply.push(() => {
    const err = new Error('Penguin request failed');
    err.code = 'PENGUIN_TRANSPORT';
    err.diagCode = 'rate_limited';
    throw err;
  });
  await f.say(session, 'hello 429');
  await f.pulse(false);
  hist = await f.call('history', { room: session, before: 0 });
  const dm429 = hist.messages.find(m => m.text === 'hello 429');
  assert.equal(dm429.feedback.reply, 'unknown');
  assert.equal(dm429.feedback.diagCode, 'rate_limited');

  // 3. Unknown private DM without diagCode (generic transport failure with no diagCode)
  f.reply.push(() => {
    throw new Error('opaque failure');
  });
  await f.say(session, 'hello opaque');
  await f.pulse(false);
  hist = await f.call('history', { room: session, before: 0 });
  const dmOpaque = hist.messages.find(m => m.text === 'hello opaque');
  assert.equal(dmOpaque.feedback.reply, 'unknown');
  assert.equal(Object.hasOwn(dmOpaque.feedback, 'diagCode'), false);

  // 4. Public room message never leaks diagCode in attention
  f.reply.push(() => {
    const err = new Error('Penguin request failed');
    err.code = 'PENGUIN_TRANSPORT';
    err.diagCode = 'invalid_request';
    throw err;
  });
  await f.say('public', 'hello public', 'reader');
  await f.pulse(false);
  const pubHist = await f.call('history', { room: 'public', before: 0 });
  const pubMsg = pubHist.messages.find(m => m.text === 'hello public');
  assert.equal(pubMsg.attention.unknown, 1);
  assert.equal(Object.hasOwn(pubMsg.attention, 'diagCode'), false);
  assert.equal(Object.hasOwn(pubMsg, 'feedback'), false);
});
