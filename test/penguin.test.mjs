import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import test from 'node:test';

import { generatePenguin, inspectPenguin } from '../src/penguin.mjs';

const sdkPath = join(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'),'node_modules/@prismshadow/penguin-core/dist/index.js');
const adapterUrl = pathToFileURL(resolve('src/penguin.mjs')).href;

const goodConfig = `
[providers.deepseek]
client_type = "deepseek-official"
api_key = "fixture-only-key"

[[models]]
provider = "deepseek"
model_id = "deepseek-v4-flash"
context_window = 1000000
max_output_tokens = 8192

[models.pricing]
unit = "usd_per_mtok"
cache_read = 0.1
cache_write = 0.14
output = 0.28
`;

async function fixture(config = goodConfig) {
  const root = await mkdtemp(join(tmpdir(), 'ema-penguin-'));
  const projectId = 'fixture';
  await mkdir(join(root, 'projects', projectId), { recursive: true });
  await writeFile(join(root, 'projects', projectId, '.project_config.toml'), config);
  return { root, projectId, async close() { await rm(root, { recursive: true, force: true }); } };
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

async function offlineGeneration(root, projectId, mode = 'ok') {
  const dir = await mkdtemp(join(tmpdir(), 'ema-penguin-hook-'));
  const capture = join(dir, 'capture.jsonl');
  const preload = join(dir, 'preload.mjs');
  const runner = join(dir, 'runner.mjs');
  const sse = [
    ['response.output_item.added', { type: 'response.output_item.added', output_index: 0,
      item: { id: 'msg_fixture', type: 'message', role: 'assistant', status: 'in_progress', content: [] } }],
    ['response.output_text.delta', { type: 'response.output_text.delta', item_id: 'msg_fixture',
      output_index: 0, content_index: 0, delta: 'fixture answer' }],
    ['response.output_item.done', { type: 'response.output_item.done', output_index: 0,
      item: { id: 'msg_fixture', type: 'message', role: 'assistant', status: 'completed',
        content: [{ type: 'output_text', text: 'fixture answer', annotations: [] }] } }],
    ['response.output_item.added', { type: 'response.output_item.added', output_index: 1,
      item: { id: 'fc_fixture', type: 'function_call', call_id: 'call_fixture',
        name: 'remember', arguments: '', status: 'in_progress' } }],
    ['response.function_call_arguments.delta', { type: 'response.function_call_arguments.delta',
      item_id: 'fc_fixture', output_index: 1, delta: '{"fact":"blue"}' }],
    ['response.output_item.done', { type: 'response.output_item.done', output_index: 1,
      item: { id: 'fc_fixture', type: 'function_call', call_id: 'call_fixture',
        name: 'remember', arguments: '{"fact":"blue"}', status: 'completed' } }],
    ['response.completed', { type: 'response.completed', response: {
      id: 'resp_fixture', object: 'response', created_at: 1, status: 'completed',
      model: 'deepseek-v4-flash', output: [], parallel_tool_calls: true,
      usage: { input_tokens: 120, input_tokens_details: { cached_tokens: 20 },
        output_tokens: 35, output_tokens_details: { reasoning_tokens: 15 }, total_tokens: 155 },
    } }],
  ].map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('') +
    'data: [DONE]\n\n';

  await writeFile(preload, `
import { appendFile } from 'node:fs/promises';
const responseBody = ${JSON.stringify(sse)};
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
  const body = typeof init.body === 'string' ? init.body : '';
  await appendFile(process.env.EMA_CAPTURE, JSON.stringify({ url, body, redirect: init.redirect }) + '\\n');
  if (process.env.EMA_MODE === 'failure') return new Response('unavailable', { status: 503 });
  let response=responseBody;
  if (['solo','final'].includes(process.env.EMA_MODE)) {
    const count=JSON.parse(body).input.filter(item=>item.type==='function_call_output').length;
    const follow=count>=(process.env.EMA_MODE==='final'?12:1);
    if (count>0) response=response.replaceAll('call_fixture','call_'+(count+1));
    response=response.split('\\n\\n').filter(block=>!follow || !block.includes('fc_fixture'))
      .join('\\n\\n').replaceAll('remember','observe').replaceAll('{\\\\"fact\\\\":\\\\"blue\\\\"}','{}');
  }
  return new Response(response, { status: 200, headers: { 'content-type': 'text/event-stream' } });
};
`);
  await writeFile(runner, `
import { generatePenguin } from ${JSON.stringify(adapterUrl)};
const sdk = await import(${JSON.stringify(pathToFileURL(sdkPath).href)});
const history = [
  sdk.userText('old question'),
  sdk.toolCall({ name: 'remember', arguments: '{\"fact\":\"old\"}', toolCallId: 'old_call' }),
  sdk.toolCallOutput({ output: 'observed', toolCallId: 'old_call', status: 'completed' }),
  sdk.assistantText('old answer'),
];
const current = [sdk.userText('new question')];
const wire = JSON.stringify({
  systemPrompt: 'fixture system',
  tools: [{ name: 'remember', description: 'Remember one fact', parameters: {
    type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'], additionalProperties: false,
  } }],
  messages: [...history, ...current],
  thinking: 'high',
  sessionId: 'fixture-session',
});
try {
  const result = await generatePenguin({permit:()=>true, sdkPath: ${JSON.stringify(sdkPath)}, root: process.env.EMA_ROOT,
    projectId: process.env.EMA_PROJECT, wire, submitBefore: Date.now() + 10_000 });
  process.stdout.write(JSON.stringify({ ok: true, result }));
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, code: error.code, message: error.message }));
}
`);
  if (mode==='solo' || mode==='final') await writeFile(runner, `
import {generatePenguin} from ${JSON.stringify(adapterUrl)};
import {openSolo} from ${JSON.stringify(pathToFileURL(resolve('src/solo.mjs')).href)};
import card from ${JSON.stringify(pathToFileURL(resolve('plugin/workbenches/ema-friends/lib/atori.json')).href)} with {type:'json'};
import world from ${JSON.stringify(pathToFileURL(resolve('plugin/workbenches/ema-friends/lib/seaside.json')).href)} with {type:'json'};
const sdkPath=${JSON.stringify(sdkPath)},root=process.env.EMA_ROOT,projectId=process.env.EMA_PROJECT;
const pair=crypto.randomUUID(),headers={'x-ema-pair':pair};
const app=openSolo({file:root+'/solo.sqlite',card,world,pair,projectId,sdk:await import(sdkPath),automatic:false,
  generate:request=>generatePenguin({sdkPath,root,projectId,...request})});
const post=(path,body)=>app.handle({method:'POST',path,body:{requestId:crypto.randomUUID(),...body},headers});
await post('/start',{version:0,autonomy:false,enabled:true,thinking:'low'});
await post('/message',{version:1,text:'窗边有什么？'});
await app.pulse();
const {body}=await app.handle({method:'GET',path:'/state',headers});
await app.close();process.stdout.write(JSON.stringify(body));
`);
  const result = await runNode(['--import', preload, runner], {
    EMA_CAPTURE: capture,
    EMA_MODE: mode,
    EMA_ROOT: root,
    EMA_PROJECT: projectId,
  });
  let captures = [];
  try {
    captures = (await readFile(capture, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await rm(dir, { recursive: true, force: true });
  return { ...result, payload: JSON.parse(result.stdout), captures };
}

test('inspectPenguin accepts only the fixed native bounded route', async () => {
  const good = await fixture();
  const defaults=await fixture(goodConfig.replace('client_type = "deepseek-official"',''));
  const custom=await fixture(goodConfig.replace('context_window =', 'base_url = "https://invalid.example"\ncontext_window ='));
  const expensive = await fixture(goodConfig.replace('output = 0.28', 'output = 0.29'));
  try {
    assert.equal(await inspectPenguin({ sdkPath, root: good.root, projectId: good.projectId }), true);
    assert.equal(await inspectPenguin({ sdkPath, root: defaults.root, projectId: defaults.projectId }), true);
    assert.equal(await inspectPenguin({ sdkPath, root: custom.root, projectId: custom.projectId }), false);
    assert.equal(await inspectPenguin({ sdkPath, root: expensive.root, projectId: expensive.projectId }), false);
  } finally {
    await good.close();
    await expensive.close();await defaults.close();await custom.close();
  }
});

test('generatePenguin uses Penguin streamProjectModel, preserves native records, and exact usage', async () => {
  const f = await fixture();
  try {
    const run = await offlineGeneration(f.root, f.projectId);
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.stderr, '');
    assert.equal(run.payload.ok, true, JSON.stringify(run.payload));
    assert.equal(run.captures.length, 1);
    assert.equal(run.captures[0].url, 'https://api.deepseek.com/responses');
    assert.equal(run.captures[0].redirect, 'error');
    const request = JSON.parse(run.captures[0].body);
    assert.equal(request.model, 'deepseek-v4-flash');
    assert.equal(request.max_output_tokens, 2048);
    assert.equal(request.reasoning.effort, 'high');
    assert.equal(request.store, false);
    assert.equal(request.stream, true);
    assert.ok(request.input.some(item => item.type === 'function_call_output' && item.call_id === 'old_call'));
    assert.ok(request.input.some(item => item.type === 'message' && item.role === 'user' &&
      item.content?.some(part => part.text === 'new question')));
    assert.ok(Buffer.byteLength(run.captures[0].body) <= 131_072);
    assert.deepEqual(run.payload.result.value.map(record => record.payload.type), ['text', 'tool_call']);
    assert.equal(run.payload.result.value[0].payload.text, 'fixture answer');
    assert.equal(run.payload.result.value[1].payload.name, 'remember');
    assert.equal(run.payload.result.inputUnits, 120);
    assert.equal(run.payload.result.outputUnits, 35);
  } finally {
    await f.close();
  }
});

test('the Worker guard permits only one actual send when the SDK wants to retry', async () => {
  const f = await fixture();
  try {
    const run = await offlineGeneration(f.root, f.projectId, 'failure');
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.payload.ok, false);
    assert.equal(run.payload.code, 'PENGUIN_TRANSPORT');
    assert.equal(run.captures.length, 1);
  } finally {
    await f.close();
  }
});

test('expired work fails before a Worker can send', async () => {
  const f = await fixture();
  try {
    await assert.rejects(generatePenguin({
      sdkPath, root: f.root, projectId: f.projectId,
      wire: JSON.stringify({ systemPrompt: '', tools: [], messages: [], thinking: 'low', sessionId: 's' }),
      submitBefore: Date.now() - 1,
    }), error => error.code === 'PENGUIN_EXPIRED');
  } finally {
    await f.close();
  }
});

test('owner letter through SDK session and provider adapter returns an actual correlated observation',async()=>{
  const f=await fixture();
  try {
    const run=await offlineGeneration(f.root,f.projectId,'solo');
    assert.equal(run.payload.messages[0].outcome,'completed',JSON.stringify(run.payload));
    assert.equal(run.payload.messages[0].reply,'fixture answer');
    assert.equal(run.captures.length,2);
    const next=JSON.parse(run.captures[1].body);
    assert.equal(next.tools.length,15);
    const result=next.input.find(item=>item.type==='function_call_output');
    assert.equal(result.call_id,'call_fixture');
    assert.match(JSON.stringify(result.output),/observed/);
    assert.equal(run.payload.usage.attempts,2);
    assert.equal(run.payload.usage.reserved,0);
  } finally {await f.close();}
});

test('UX01 · offline Penguin worker hands off all twelve results and no tools on the final expression',async()=>{
  const f=await fixture();
  try {
    const run=await offlineGeneration(f.root,f.projectId,'final');
    assert.equal(run.payload.messages[0].outcome,'completed');
    assert.equal(run.payload.messages[0].reply,'fixture answer');
    assert.equal(run.payload.usage.attempts,13);
    assert.equal(run.captures.length,13);
    const bodies=run.captures.map(c=>JSON.parse(c.body));
    for(const req of bodies.slice(0,12)) assert.equal(req.tools.length,15);
    const last=bodies.at(-1);
    assert.deepEqual(last.tools??[],[]);
    const paired=last.input.filter(m=>m.type==='function_call_output');
    assert.deepEqual(paired.map(m=>m.call_id),['call_fixture','call_2','call_3','call_4','call_5','call_6','call_7','call_8','call_9','call_10','call_11','call_12']);
    for(const r of paired) assert.match(JSON.stringify(r.output),/observed/);
  } finally {await f.close();}
});
