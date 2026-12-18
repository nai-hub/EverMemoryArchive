import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

const PROVIDER = 'deepseek';
const MODEL_ID = 'deepseek-v4-flash';
const CLIENT_TYPE = 'deepseek-official';
const OFFICIAL_BASE_URL = 'https://api.deepseek.com';
const CONTEXT_WINDOW = 1_000_000;
const MAX_TOKENS = 2_048;
const MAX_REQUEST_BYTES = 131_072;
const PRICE_LIMITS = Object.freeze({
  cache_read: 0.142857,
  cache_write: 0.142857,
  output: 0.285714,
});
const THINKING = new Set(['low', 'high', 'max']);
const OFFICIAL_PATHS = new Set(['/responses', '/v1/responses']);

// SDK diagnostics can contain request details. This Worker has no logging channel.
for (const method of ['debug', 'info', 'log', 'warn', 'error']) {
  Object.defineProperty(console, method, { value() {}, configurable: false, writable: false });
}

function unavailable() {
  const error = new Error('unavailable');
  error.code = 'unavailable';
  throw error;
}

function protocol() {
  const error = new Error('protocol');
  error.code = 'protocol';
  throw error;
}

function transport() {
  const error = new Error('transport');
  error.code = 'transport';
  throw error;
}

function projectModel(config) {
  if (!config || !Array.isArray(config.models)) unavailable();
  const matches = config.models.filter(entry => entry?.provider === PROVIDER &&
    entry?.model_id === MODEL_ID);
  if (matches.length !== 1) unavailable();
  return matches[0];
}

function boundedPrice(pricing) {
  if (!pricing || pricing.unit !== 'usd_per_mtok') return false;
  return Object.entries(PRICE_LIMITS).every(([bucket, limit]) =>
    Number.isFinite(pricing[bucket]) && pricing[bucket] >= 0 && pricing[bucket] <= limit);
}

function inspectConfig(sdk, config) {
  const entry = projectModel(config);
  const connection = sdk.effectiveConnection(sdk.providerConnectionShape(entry),
    sdk.providerConnectionShape(config.providers?.[PROVIDER]));
  if (entry.context_window !== CONTEXT_WINDOW || !boundedPrice(entry.pricing) ||
      entry.fast_mode === true ||
      (entry.max_output_tokens !== undefined && entry.max_output_tokens < MAX_TOKENS) ||
      (connection.clientType !== undefined && connection.clientType !== CLIENT_TYPE) || connection.baseUrl !== undefined ||
      (entry.max_tokens > 0 && entry.max_tokens < MAX_TOKENS) ||
      typeof connection.apiKey !== 'string' || connection.apiKey.length === 0) unavailable();
  return { entry, connection };
}

function parseWire(wire) {
  let value;
  try {
    value = JSON.parse(wire);
  } catch {
    protocol();
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.systemPrompt !== 'string' || !Array.isArray(value.tools) ||
      !Array.isArray(value.messages) || !THINKING.has(value.thinking) ||
      typeof value.sessionId !== 'string' || value.sessionId.length === 0) protocol();
  const keys = Object.keys(value).sort();
  if (keys.join(',') !== 'messages,sessionId,systemPrompt,thinking,tools') protocol();
  return value;
}

function splitMessages(messages) {
  if (messages.length === 0) protocol();
  const roleOf = record => record?.type === 'model_msg' ? record.payload?.role : undefined;
  const role = roleOf(messages.at(-1));
  if (role !== 'user') protocol();
  let start = messages.length - 1;
  while (start > 0 && roleOf(messages[start - 1]) === role) start -= 1;
  const current = messages.slice(start);
  if (current.some(record => roleOf(record) !== role)) protocol();
  return { history: messages.slice(0, start), current };
}

function bodyText(input, init) {
  const body = init?.body;
  if (typeof body === 'string') return Promise.resolve(body);
  if (body instanceof Uint8Array) return Promise.resolve(Buffer.from(body).toString('utf8'));
  if (typeof Request !== 'undefined' && input instanceof Request) return input.clone().text();
  return Promise.resolve(null);
}

function installFetchGuard({ submitBefore, thinking }) {
  const nativeFetch = globalThis.fetch;
  if (typeof nativeFetch !== 'function') transport();
  let actualSends = 0;
  let attempts = 0;
  globalThis.fetch = async (input, init = {}) => {
    attempts += 1;
    if (attempts !== 1 || actualSends !== 0) transport();
    if (!Number.isSafeInteger(submitBefore) || Date.now() >= submitBefore) {
      const error = new Error('expired');
      error.code = 'expired';
      throw error;
    }
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.protocol !== 'https:' || url.hostname !== 'api.deepseek.com' ||
        url.port !== '' || url.username !== '' || url.password !== '' ||
        url.search !== '' || url.hash !== '' || !OFFICIAL_PATHS.has(url.pathname)) transport();
    if (String(init.method ?? input?.method ?? 'GET').toUpperCase() !== 'POST') transport();
    const text = await bodyText(input, init);
    if (text === null || Buffer.byteLength(text, 'utf8') > MAX_REQUEST_BYTES) protocol();
    let request;
    try {
      request = JSON.parse(text);
    } catch {
      protocol();
    }
    if (request.model !== MODEL_ID || request.store !== false || request.stream !== true ||
        !Number.isSafeInteger(request.max_output_tokens) || request.max_output_tokens <= 0 ||
        request.max_output_tokens > MAX_TOKENS || request.reasoning?.effort !== thinking ||
        !Array.isArray(request.input) || request.input.length === 0 ||
        request.service_tier !== undefined || request.previous_response_id !== undefined) protocol();
    if (request.tools?.some(tool=>tool.type!=='function')) protocol();
    const approved = new Promise(resolve=>parentPort.once('message',resolve));
    parentPort.postMessage({type:'submit',bytes:Buffer.byteLength(text)});
    if (await approved !== true) unavailable();
    // Validation can take time for a near-limit body; expiry is checked again at the send edge.
    if (Date.now() >= submitBefore) {
      const error = new Error('expired');
      error.code = 'expired';
      throw error;
    }
    actualSends += 1;
    return nativeFetch(input, { ...init, redirect: 'error' });
  };
  return () => ({ actualSends, attempts });
}

function acceptedRecord(record) {
  return record?.type === 'model_msg' && record.payload?.role === 'assistant' &&
    (record.payload.type === 'text' || record.payload.type === 'tool_call');
}

function exactUsage(record) {
  if (record?.type !== 'event_msg' || record.payload?.type !== 'token_usage') return null;
  const usage = record.payload.request;
  if (!usage || !Number.isSafeInteger(usage.cache_read) || usage.cache_read < 0 ||
      !Number.isSafeInteger(usage.cache_write) || usage.cache_write < 0 ||
      !Number.isSafeInteger(usage.output) || usage.output < 0 ||
      usage.total !== usage.cache_read + usage.cache_write + usage.output) protocol();
  return usage;
}

async function load() {
  if (typeof workerData.sdkPath !== 'string') unavailable();
  const sdk = await import(pathToFileURL(workerData.sdkPath).href);
  if (typeof sdk.loadProjectConfig !== 'function' || typeof sdk.effectiveConnection !== 'function' ||
      typeof sdk.GenerativeModel !== 'function') unavailable();
  if (sdk.buildInfo().commit!=='548102bc9f69bc0e6e525324a0e2e3f0f932c905') unavailable();
  // loadProjectConfig may auto-migrate a project. Use the SDK's read-only
  // parser instead. Only the worker ever sees the host-owned connection.
  const file=sdk.projectConfigPath(workerData.root,workerData.projectId);
  const config=sdk.projectConfigFromTable(file,sdk.parseProjectConfigToml(await readFile(file,'utf8')));
  return { sdk, config, checked: inspectConfig(sdk, config) };
}

async function generate() {
  const { sdk, checked } = await load();
  const input = parseWire(workerData.wire);
  if (checked.entry.thinking_levels && !checked.entry.thinking_levels.includes(input.thinking)) unavailable();
  const { history, current } = splitMessages(input.messages);
  const fetchCounts = installFetchGuard({
    submitBefore: workerData.submitBefore,
    thinking: input.thinking,
  });
  const model = new sdk.GenerativeModel({
    modelId: MODEL_ID,
    apiKey: checked.connection.apiKey,
    clientType: CLIENT_TYPE,
    baseUrl: OFFICIAL_BASE_URL,
    tools: input.tools,
    systemPrompt: input.systemPrompt,
    contextWindow: CONTEXT_WINDOW,
    maxTokens: MAX_TOKENS,
    maxOutputTokens: checked.entry.max_output_tokens,
    fastMode: false,
    thinkingLevel: input.thinking,
    sessionId: input.sessionId,
  });
  if (history.length > 0) model.setHistory(history);

  const records = [];
  const usages = [];
  const stream = model.streamGenerate({
    newMessages: current,
    thinkingLevel: input.thinking,
  });
  let outcome;
  while (true) {
    const next = await stream.next();
    if (next.done) {
      outcome = next.value;
      break;
    }
    const usage = exactUsage(next.value);
    if (usage) usages.push(usage);
    else if (acceptedRecord(next.value)) records.push(next.value);
  }
  const counts = fetchCounts();
  if (outcome?.status !== 'completed' || counts.actualSends !== 1 || counts.attempts !== 1) transport();
  if (usages.length !== 1 || records.length === 0) protocol();
  const usage = usages[0];
  return {
    value: records,
    inputUnits: usage.cache_read + usage.cache_write,
    outputUnits: usage.output,
  };
}

try {
  if (!parentPort) throw new Error('worker only');
  if (workerData.mode === 'inspect') {
    await load();
    parentPort.postMessage({ ok: true, value: true });
  } else if (workerData.mode === 'generate') {
    parentPort.postMessage({ ok: true, value: await generate() });
  } else {
    protocol();
  }
} catch (error) {
  if (workerData?.mode === 'inspect') {
    parentPort?.postMessage({ ok: true, value: false });
  } else {
    const code = ['unavailable', 'expired', 'protocol', 'transport'].includes(error?.code)
      ? error.code
      : 'transport';
    parentPort?.postMessage({ ok: false, code });
  }
}
