import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, globSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { mock, test } from 'node:test';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';

const question = '潮水会淹到石阶吗？', answer = '我只看见第一级湿了。';
const callId = 'call_harbor', modelId = 'openai/gpt-4.1-mini';
// Two metered rounds at the fixture's cache-write and output prices.
const expectedCost = 2 * (120 * 0.10 + 35 * 0.20);
const config = `
[providers.openai]
api_key = "fixture-only"
base_url = "https://harbor.invalid/v1/"
client_type = "openai-responses"
[[models]]
provider = "openai"
model_id = "gpt-4.1-mini"
context_window = 1000000
[models.pricing]
unit = "usd_per_mtok"
cache_read = 0.05
cache_write = 0.10
output = 0.20
`;

// The SDK receives synthetic Responses SSE only at its final transport edge.
// Each round runs in a separate worker. Keep only evidence in the private cwd.
async function offlineFetch(url, { body }) {
  const request = JSON.parse(body);
  const snapshot = JSON.parse(request.instructions.split('\n').at(-1));
  const result = request.input.find(p => p.type === 'function_call_output');
  const receipt = result && JSON.parse(result.output);
  appendFileSync('evidence', JSON.stringify({
    bytes: Buffer.byteLength(body),
    route: new URL(url).hostname === 'harbor.invalid' && request.model === 'gpt-4.1-mini' && request.stream,
    heard: snapshot.memories.some(m => m.source === 'social.spoken' && m.category === 'reported' &&
      m.description.speaker === '居民' && m.description.directed && m.description.text === question),
    offered: request.tools.some(t => t.name === 'say'),
    paired: result?.call_id === callId && receipt.status === 'committed' && receipt.action === 'say' &&
      receipt.target === '居民' && receipt.text === answer,
  }) + '\n');
  const item = result
    ? { id: 'msg_1', type: 'message', role: 'assistant', status: 'in_progress', content: [] }
    : { id: 'fc_1', type: 'function_call', name: 'say', call_id: callId, arguments: '', status: 'in_progress' };
  const delta = result ? '本轮我没有别的话了。' : JSON.stringify({ text: answer, targetRef: snapshot.scene.residents[0].targetRef });
  const done = result ? { content: [{ type: 'output_text', text: delta, annotations: [] }] } : { arguments: delta };
  const events = [
    { type: 'response.output_item.added', output_index: 0, item },
    { type: result ? 'response.output_text.delta' : 'response.function_call_arguments.delta',
      output_index: 0, item_id: item.id, content_index: 0, delta },
    { type: 'response.output_item.done', output_index: 0, item: { ...item, ...done, status: 'completed' } },
    { type: 'response.completed', response: { id: result ? 'resp_2' : 'resp_1', object: 'response',
      model: request.model, status: 'completed', output: [], usage: {
        input_tokens: 120, input_tokens_details: { cached_tokens: 20 },
        output_tokens: 35, output_tokens_details: { reasoning_tokens: 15 }, total_tokens: 155,
      } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
    { headers: { 'content-type': 'text/event-stream' } });
}

async function exercise() {
  assert.equal(homedir(), process.cwd());
  const { createHarborAccess, issueHarborAccess } = await import('../src/harbor-access.mjs');
  const sdkPath = join(process.env.PENGUIN_LIB, 'node_modules/@prismshadow/penguin-core/dist/index.js');
  const root = process.env.PENGUIN_HOME, projectId = 'fixture';
  mkdirSync(join(root, 'projects', projectId), { recursive: true });
  writeFileSync(join(root, 'projects', projectId, '.project_config.toml'), config);
  writeFileSync('evidence', '');
  // The worker uses real wall time. Keep its permit clear of a UTC bucket boundary.
  let time = Math.ceil(Date.now() / 60000) * 60000;
  const options = { root, projectId, sdkPath, sdk: await import(sdkPath), clock: () => time };
  mock.timers.enable({ apis: ['setInterval'] });
  const host = createHarborAccess(options);
  const headers = { 'x-ema-harbor': 'v1', 'content-type': 'application/json' };
  async function call(op, body, status = 200) {
    const r = await host.handle({ path: '/harbor/' + op, method: body ? 'POST' : 'GET', headers, body });
    assert.equal(r.status, status, op + ' ' + (r.body.error ?? ''));
    return r.body;
  }
  async function tick(ms) {
    time += ms;
    mock.timers.tick(40);
    await setImmediate();
  }
  try {
    const { code } = await issueHarborAccess(options, modelId);
    const open = await call('start', { code });
    headers['x-ema-session'] = open.session;
    const { life } = await call('act', { ref: open.view.join, requestId: randomUUID() });
    assert.equal(life.modelId, modelId);
    assert.equal(life.active, false);
    await call('ai/start', { confirmed: false, ticket: life.ticket }, 403);
    await tick(15000);
    assert.equal((await call('state')).life.attempts, 0);
    assert.equal(readFileSync('evidence', 'utf8'), '');
    const active = await call('ai/start', { confirmed: true, ticket: life.ticket });
    const ref = active.view.listeners.find(e => e.name === '缪缪').ref;
    const spoken = await call('act', { ref, requestId: randomUUID(), text: question });
    assert.equal(spoken.receipt.status, 'committed');
    assert.deepEqual(spoken.view.heard, []);
    assert.equal(spoken.life.attempts, 0);
    await tick(1000);
    let status = await call('state');
    const until = Date.now() + 25000;
    while (status.life.active && status.life.microUSD !== expectedCost && Date.now() < until) {
      await setTimeout(50);
      status = await call('state');
    }
    assert.equal(status.life.active, true);
    assert.equal(status.life.attempts, 2);
    assert.equal(status.life.microUSD, expectedCost);
    assert.deepEqual(status.view.heard.map(({ name, text }) => ({ name, text })), [{ name: '缪缪', text: answer }]);
    const stopped = await call('ai/stop', {});
    assert.equal(stopped.life.active, false);
    assert.equal(stopped.life.reason, 'stopped');
    await tick(15000);
    assert.equal((await call('state')).life.attempts, 2);
  } finally {
    await host.close();
    mock.timers.reset();
  }

  const sends = readFileSync('evidence', 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(sends.length, 2);
  assert.ok(sends.every(s => s.route));
  assert.ok(sends[0].heard && sends[0].offered);
  assert.deepEqual(sends.map(s => s.paired), [false, true]);

  // Check only this test's disposable slot after the writer has closed.
  const [file] = globSync('.ema-harbor/*/resident.sqlite');
  const db = new DatabaseSync(pathToFileURL(file).href + '?immutable=1', { readOnly: true });
  try {
    const rows = db.prepare("SELECT g.id,h.bytes FROM gate_attempt g JOIN gate_handoff h USING(id) " +
      "JOIN gate_model m USING(id) WHERE g.state='settled' AND g.eligible=1 AND m.model=? ORDER BY g.seq").all(modelId);
    assert.deepEqual(rows.map(r => r.bytes), sends.map(s => s.bytes));
    const events = db.prepare("SELECT n.attemptId,w.response,h.eventId FROM native_calls n JOIN world_calls w " +
      "ON w.receipt_id=n.receiptId JOIN social_speeches s ON s.receiptId=n.receiptId " +
      "JOIN player_heard h ON h.eventId=s.eventId WHERE n.callId=? AND n.state='returned'").all(callId);
    assert.equal(events.length, 1);
    assert.equal(events[0].attemptId, rows[0].id);
    assert.deepEqual(JSON.parse(events[0].response).eventIds, [events[0].eventId]);
  } finally { db.close(); }
}

// Node inherits --import in each worker, before penguin-worker captures fetch.
if (import.meta.url.endsWith('?offline')) {
  Socket.prototype.connect = () => assert.fail('unexpected network access');
  globalThis.fetch = offlineFetch;
  if (isMainThread) {
    await exercise();
    process.stdout.write('verified');
  }
} else {
  test('harbor · paired access through the Penguin worker, directed hearing, synthetic SSE say and committed reply', () => {
    const home = mkdtempDisposableSync(join(tmpdir(), 'ema-harbor-worker-'));
    const lib = process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib');
    try {
      const result = execFileSync(process.execPath, ['--import', import.meta.url + '?offline', '--eval', ''], {
        cwd: home.path, encoding: 'utf8', timeout: 90000,
        env: { HOME: home.path, TMPDIR: home.path, PENGUIN_HOME: join(home.path, 'penguin'), PENGUIN_LIB: lib,
          PENGUIN_MACHINE_HOME: join(home.path, 'machine'), XDG_CONFIG_HOME: join(home.path, 'config'),
          XDG_DATA_HOME: join(home.path, 'data'), XDG_CACHE_HOME: join(home.path, 'cache') },
      });
      assert.equal(result, 'verified');
    } finally { home.remove(); }
  });
}
