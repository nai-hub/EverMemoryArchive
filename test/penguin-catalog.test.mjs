import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const sdkPath = join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js');
const adapter = new URL('../src/penguin.mjs', import.meta.url).href;
const key = 'fixture-private-value';
const row = (provider, model, extra = '', prices = '') => `
[[models]]
provider = "${provider}"
model_id = "${model}"
context_window = 1000000
${extra}
[models.pricing]
unit = "usd_per_mtok"
${prices || 'cache_read = 0.4000001\ncache_write = 0.2\noutput = 2.00000001'}
`;
const groups = `
[providers.deepseek]
api_key = "${key}"
[providers.openai]
api_key = "${key}"
base_url = "https://api.openai.com/v1/"
client_type = "openai-official"
[providers.minimax]
api_key = "${key}"
[providers.anthropic]
api_key = "${key}"
`;
const flash = row('deepseek', 'deepseek-v4-flash', 'max_output_tokens = 8192');
const pro = row('deepseek', 'deepseek-v4-pro', 'thinking_levels = ["max", "high"]',
  'cache_read = 0.04\ncache_write = 1.3\noutput = 3.9');
const gpt = row('openai', 'gpt-5.4');
const models = groups + flash + pro + gpt + row('openai', 'gpt-4.1-mini') +
  row('minimax', 'MiniMax-M4') + row('anthropic', 'claude-sonnet-4-6');

// Installed in the subprocess and all SDK workers before any imports. No live
// credentials, environment defaults, SDK stub, or provider connection required.
function mockFetch(appendFileSync) {
  globalThis.fetch = async (url, init) => {
    const { body, redirect } = init;
    const request = JSON.parse(body);
    appendFileSync('capture', JSON.stringify({ url: String(url), redirect, body }) + '\n');
    const headers = new Headers(init.headers);
    if (headers.has('x-fixture-env') ||
        (headers.has('content-length') && Number(headers.get('content-length')) !== Buffer.byteLength(body)) ||
        (headers.get('authorization') !== 'Bearer fixture-private-value' &&
         headers.get('x-api-key') !== 'fixture-private-value')) throw new Error('invalid SDK headers');
    const mode = process.env.MODE;
    if (mode === 'slow') return new Promise(() => {});
    if (mode === 'failure') return new Response('fixture-private-value', { status: 503 });
    const model = request.model;
    const usage = { input_tokens: 120, input_tokens_details: { cached_tokens: 20 },
      output_tokens: 35, output_tokens_details: { reasoning_tokens: 15 }, total_tokens: 155 };
    if (mode === 'missing') delete usage.output_tokens;
    if (mode === 'input-excess') Object.assign(usage,{input_tokens:1000001,total_tokens:1000036});
    if (mode === 'excess') Object.assign(usage, { output_tokens: 2049, total_tokens: 2169 });
    const item = { id: 'fc_1', type: 'function_call', name: 'observe', call_id: 'call_1',
      arguments: '', status: 'in_progress' };
    const events = request.messages ? [
      { type: 'message_start', message: { id: 'msg_1', model, role: 'assistant', type: 'message', content: [],
        usage: { input_tokens: 90, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'call_1', name: 'observe', input: {} } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: mode === 'length' ? 'max_tokens' : 'tool_use', stop_sequence: null },
        usage: { output_tokens: mode === 'length' ? 2048 : 35, input_tokens: 90 } },
      { type: 'message_stop' },
    ] : [
      { type: 'response.output_item.added', output_index: 0, item },
      { type: 'response.function_call_arguments.delta', item_id: item.id, output_index: 0, delta: '{}' },
      { type: 'response.output_item.done', output_index: 0, item: { ...item, status: 'completed', arguments: '{}' } },
      { type: 'response.completed', response: { id: 'resp_1', object: 'response', model,
        status: 'completed', output: [], usage } },
    ];
    const sse = events.map(event => `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`).join('');
    const bytes = new TextEncoder().encode(sse);
    return new Response(new ReadableStream({ start(controller) {
      for (let i = 0; i < bytes.length; i += 37) controller.enqueue(bytes.slice(i, i + 37));
      controller.close();
    } }), { headers: { 'content-type': 'text/event-stream' } });
  };
}

async function run({ sdkPath, adapter, requests }) {
  const { listPenguinModels, generatePenguin } = await import(adapter);
  const options = { sdkPath, root: process.cwd(), projectId: 'fixture' };
  if (!requests) return listPenguinModels(options);
  const sdk = await import(sdkPath);
  const results = [];
  for (const { model, thinking = 'high', deny, overrides, large, long, abort, timeout = 10000 } of requests) {
    const permits = [];
    const wire = JSON.stringify({ systemPrompt: large ? '汉'.repeat(50000) : long ? 'x'.repeat(9000) : 'Test.', thinking, sessionId: 'session',
      messages: [sdk.userText('观察'), sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'old_call' }),
        sdk.toolCallOutput({ output: 'visible', toolCallId: 'old_call', status: 'completed' }), sdk.userText('合成问题')],
      tools: [{ name: 'observe', description: 'Look around',
        parameters: { type: 'object', properties: {}, required: [], additionalProperties: false } }] });
    try {
      const result = await generatePenguin({ ...options, route: 'penguin', model, wire, ...overrides,
        signal: abort ? AbortSignal.abort() : undefined, submitBefore: Date.now() + timeout,
        permit(bytes) { permits.push(bytes); return !deny; } });
      results.push({ permits, result });
    } catch (error) {
      results.push({ permits, code: error.code ?? error.name, unsent: error.unsent, message: error.message });
    }
  }
  return results;
}

async function offline(config, requests, mode = 'ok') {
  const root = await mkdtemp(join(tmpdir(), 'ema-models-'));
  try {
    const dir = join(root, 'projects/fixture');
    await mkdir(dir, { recursive: true });
    const file = join(dir, '.project_config.toml');
    await writeFile(file, config);
    await writeFile(join(root, 'capture'), '');
    const preload = `import {appendFileSync} from 'node:fs'; (${mockFetch})(appendFileSync);`;
    const args = JSON.stringify({ adapter, sdkPath, requests });
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [
      '--import', `data:text/javascript,${encodeURIComponent(preload)}`,
      '-e', `(${run})(${args}).then(result => process.stdout.write(JSON.stringify(result)))`,
    ], { cwd: root, env: { MODE: mode, HOME: root, OPENAI_CUSTOM_HEADERS: 'x-fixture-env: fake', OPENAI_BASE_URL: 'https://invalid.example' } });
    assert.equal(stderr, '');
    assert.ok(!stdout.includes(key));
    assert.equal(await readFile(file, 'utf8'), config);
    const capture = await readFile(join(root, 'capture'), 'utf8');
    if (!requests) assert.equal(capture, '');
    return { results: JSON.parse(stdout), sends: capture.split('\n').filter(Boolean).map(JSON.parse) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const list = async config => (await offline(config)).results;

test('catalog returns only seven public fields and exact supported efforts, offline', async () => {
  const rows = await list(models);
  assert.deepEqual(rows[0], { id: 'deepseek/deepseek-v4-flash', provider: 'deepseek', modelId: 'deepseek-v4-flash',
    contextWindow: 1000000, inputPrice: 400001, outputPrice: 2000001, thinking: ['low', 'high', 'max'] });
  assert.deepEqual(rows[1], { id: 'deepseek/deepseek-v4-pro', provider: 'deepseek', modelId: 'deepseek-v4-pro',
    contextWindow: 1000000, inputPrice: 1300000, outputPrice: 3900000, thinking: ['high', 'max'] });
  assert.deepEqual(rows.slice(2).map(r => [r.id, r.thinking]), [
    ['openai/gpt-5.4', ['low', 'high']], ['openai/gpt-4.1-mini', ['low', 'high', 'max']],
    ['minimax/MiniMax-M4', ['low', 'high', 'max']], ['anthropic/claude-sonnet-4-6', ['low', 'high', 'max']],
  ]);
  for (const row of rows) assert.deepEqual(Object.keys(row), Object.keys(rows[0]));
});

test('one permitted SDK request per selection preserves native calls and charges total tokens', async () => {
  const rows = await list(models);
  const requests = rows.map(model => ({ model, thinking: model.thinking.at(-1) }));
  const { results, sends } = await offline(models, requests);
  assert.equal(sends.length, rows.length, JSON.stringify(results));
  results.forEach(({ result, permits }, index) => {
    assert.ok(result, JSON.stringify(results[index]));
    const send = sends[index];
    assert.equal(send.redirect, 'error');
    assert.deepEqual(permits, [Buffer.byteLength(send.body)]);
    const body = JSON.parse(send.body);
    assert.equal(body.model, rows[index].modelId);
    assert.equal(body.max_output_tokens ?? body.max_tokens, 2048);
    assert.equal(body.stream, true);
    assert.equal(body.tools[0].name, 'observe');
    if (body.messages) assert.ok(body.messages.some(m => m.content.some(p => p.tool_use_id === 'old_call')));
    else assert.ok(body.input.some(p => p.type === 'function_call_output' && p.call_id === 'old_call'));
    assert.equal(result.inputUnits, 120);
    assert.equal(result.outputUnits, 35);
    assert.equal(result.value[0].payload.type, 'tool_call');
    assert.equal(result.value[0].payload.tool_call_id, 'call_1');
  });
});

test('ambiguous, non-chat and unpriced rows stay unavailable', async () => {
  const config = groups + flash + flash.replace('8192', '1024') + pro +
    gpt.replace('cache_write = 0.2', '') + row('openai', 'fast', 'fast_mode = true') +
    row('openai', 'small', 'max_tokens = 2047') + row('openai', 'short', 'max_output_tokens = 0') +
    row('openai', 'text-embedding-3-large') + row('deepseek', 'deepseek-search') +
    row('deepseek', 'deepseek-flash').replace('context_window = 1000000', '') +
    row('minimax', 'MiniMax-M4').replace('cache_read = 0.4000001', 'cache_read = -1');
  assert.deepEqual((await list(config)).map(r => r.id), ['deepseek/deepseek-v4-pro']);
  assert.deepEqual(await list(pro), []);
  assert.deepEqual(await list(`[[models]]\napi_key = "${key}"`), []);
});

test('worker reopens config and rejects stale or forged selections without invoking permit', async () => {
  const [first, second, third, fourth, fifth, sixth] = await list(models);
  const updated = models.replace('0.4000001', '0.6').replace('["max", "high"]', '["high"]')
    .replace('gpt-5.4', 'gpt-5.5').replace('gpt-4.1-mini"', 'gpt-4.1-mini"\nfast_mode = true')
    .replace('MiniMax-M4"', 'MiniMax-M4"\nmax_tokens = 1024') +
    row('anthropic', 'claude-sonnet-4-6');
  const stale = [first, second, third, fourth, fifth, sixth].map(model => ({ model, thinking: model.thinking[0] }));
  const changed = await offline(updated, stale);
  const forged = await offline(models, [
    { model: { ...third, inputPrice: 1 } }, { model: { ...second, contextWindow: 50000 } },
    { model: { ...first, id: second.id } }, { model: { ...second, apiKey: key } },
    { model: { ...third, baseUrl: 'https://invalid.example' } }, { model: { ...second, thinking: ['high'] } },
    { model: first, overrides: { route: 'other' } }, { model: fourth, overrides:{provider:'other'} }, { model: third, thinking: 'max' }, { model: first, overrides: { url: 'https://invalid.example' } },
  ]);
  for (const { sends, results } of [changed, forged]) {
    assert.deepEqual(sends, []);
    for (const failure of results) {
      assert.equal(failure.code, 'PENGUIN_UNAVAILABLE');
      assert.equal(failure.unsent, true);
      assert.deepEqual(failure.permits, []);
    }
  }
});

test('Penguin routes custom gateway and project models without a vendor list, denied permit never sends', async () => {
  const config = ['penguin-go','local-gateway'].map(p => row(p, 'custom/chat-v1',
    `api_key = "${key}"\nclient_type = "openai-responses"\nbase_url = "https://${p}.example/v1"`)).join('');
  const rows = await list(config);
  assert.deepEqual(rows.map(r => r.provider), ['penguin-go','local-gateway']);
  const { results, sends } = await offline(config, [...rows.map(model => ({model})), { model:rows[1], deny:true }]);
  assert.deepEqual(sends.map(s => new URL(s.url).hostname), ['penguin-go.example','local-gateway.example']);
  assert.ok(results[0].result && results[1].result, JSON.stringify(results));
  assert.equal(results[2].permits.length, 1);
  assert.equal(results[2].unsent, true);
});

test('SDK failures and missing or excessive usage never yield records or retry', async () => {
  const config = groups + gpt;
  const [model] = await list(config);
  for (const mode of ['failure', 'missing', 'excess','input-excess']) {
    const { results: [result], sends } = await offline(config, [{ model }], mode);
    assert.equal(sends.length, 1, mode);
    assert.equal(result.permits.length, 1, mode);
    assert.equal(result.unsent, false, mode);
    assert.equal(result.result, undefined, mode);
    if (mode.endsWith('excess')) assert.equal(result.code,'PENGUIN_METER');
    else assert.match(result.code, /^PENGUIN_(TRANSPORT|PROTOCOL)$/);
  }
});

test('selected model keeps input byte limit, abort and deadline fences', async () => {
  const config = groups + flash;
  const [model] = await list(config);
  const { results, sends } = await offline(config, [
    { model, large: true }, { model, abort: true }, { model, timeout: -1 }, { model, timeout: 2500 },
  ], 'slow');
  assert.deepEqual(results.map(r => r.code), ['RangeError', 'PENGUIN_ABORTED', 'PENGUIN_EXPIRED', 'PENGUIN_EXPIRED']);
  assert.deepEqual(results.map(r => r.permits.length), [0, 0, 0, 1]);
  assert.equal(sends.length, 1);
  assert.equal(results[3].unsent, false);
});


test('short contexts reject long input including native tool history before a permit', async () => {
  const config = groups + flash.replace('1000000','4096');
  const [model] = await list(config);
  const {results:[result],sends} = await offline(config,[{model,long:true}]);
  assert.deepEqual(sends, []);
  assert.deepEqual(result.permits, []);
  assert.equal(result.unsent,true);
});

test('Penguin length stop returns a complete meter and no dispatchable records',async()=>{
  const config=groups+row('anthropic','claude-sonnet-4-6');
  const [model]=await list(config);
  const {results:[result],sends}=await offline(config,[{model}],'length');
  assert.equal(sends.length,1);
  assert.deepEqual(result.result,{value:null,inputUnits:120,outputUnits:2048});
});
