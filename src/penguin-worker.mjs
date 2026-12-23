import { isUtf8 } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { fitsPenguinInput, penguinPolicy, modelReservation } from './gate.mjs';

const MAX_TOKENS = penguinPolicy.outputUnits;
const THINKING = new Set(['low', 'high', 'max']);
const NON_CHAT = /(?:^|[-_/:])(image|video|tts|asr|search|fetch|embedding|embed|rerank|whisper|moderation|nano-banana)(?:$|[-_/:])/i;
const DIAG_CODES = new Set([
  'unavailable', 'expired', 'protocol', 'meter',
  'transport', 'rate_limited', 'invalid_request', 'auth_error',
]);
const send = globalThis.fetch;
if (!isMainThread && parentPort) {
  // Only Penguin project connections can supply credentials and overrides.
  for (const name of Object.keys(process.env)) {
    if (/_(?:CUSTOM_HEADERS|BASE_URL|API_KEY|LOG_LEVEL)$/i.test(name)) delete process.env[name];
  }
  globalThis.fetch = async () => unavailable();
  for (const method of ['debug','info','log','warn','error']) {
    Object.defineProperty(console, method, { value() {}, configurable: false, writable: false });
  }
}

function normalizeSchemaNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return structuredClone(node);
  const needsStringType = Object.hasOwn(node, 'enum') && node.type === undefined &&
    Array.isArray(node.enum) && node.enum.length > 0 && node.enum.every(v => typeof v === 'string');
  const dropBooleanEnum = node.type === 'boolean' && Object.hasOwn(node, 'enum');
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'enum' && dropBooleanEnum) continue;
    if (k === 'enum' && needsStringType) {
      out.type = 'string';
      out.enum = structuredClone(v);
      continue;
    }
    if ((k === 'properties' || k === '$defs' || k === 'definitions' || k === 'patternProperties') &&
        v && typeof v === 'object' && !Array.isArray(v)) {
      const mapped = {};
      for (const [pk, pv] of Object.entries(v)) mapped[pk] = normalizeSchemaNode(pv);
      out[k] = mapped;
    } else if (k === 'items') {
      out[k] = Array.isArray(v) ? v.map(normalizeSchemaNode)
        : v && typeof v === 'object' ? normalizeSchemaNode(v) : structuredClone(v);
    } else if ((k === 'anyOf' || k === 'oneOf' || k === 'allOf' || k === 'prefixItems') && Array.isArray(v)) {
      out[k] = v.map(normalizeSchemaNode);
    } else if ((k === 'additionalProperties' || k === 'not' || k === 'if' || k === 'then' || k === 'else') &&
        v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = normalizeSchemaNode(v);
    } else {
      out[k] = structuredClone(v);
    }
  }
  return out;
}

export function normalizeOutboundTools(tools) {
  if (!Array.isArray(tools)) return structuredClone(tools);
  return tools.map(tool => {
    if (!tool || typeof tool !== 'object' || Array.isArray(tool)) return structuredClone(tool);
    const out = {};
    for (const [k, v] of Object.entries(tool)) {
      out[k] = k === 'parameters' && v && typeof v === 'object' && !Array.isArray(v)
        ? normalizeSchemaNode(v)
        : structuredClone(v);
    }
    return out;
  });
}

export function classifyDiagCode(error, code) {
  if (code === 'expired' || ['ModelIdleTimeoutError', 'TimeoutError', 'AbortError'].includes(error?.name)) {
    return 'expired';
  }
  if (code === 'protocol') return 'protocol';
  if (code === 'meter') return 'meter';
  if (code === 'unavailable') return 'unavailable';
  let status;
  let errorType;
  let errorName = error?.name;
  let message = typeof error?.message === 'string' ? error.message : '';
  for (let cur = error, depth = 0; cur && typeof cur === 'object' && depth < 5; cur = cur.cause, depth++) {
    if (status === undefined) {
      if (typeof cur.status === 'number') status = cur.status;
      else if (typeof cur.statusCode === 'number') status = cur.statusCode;
    }
    if (errorType === undefined && typeof cur.errorType === 'string') errorType = cur.errorType;
    if (depth > 0 && typeof cur.message === 'string' && !message) message = cur.message;
  }
  if (errorType === 'RateLimitExceeded' || errorName === 'RateLimitExceeded' ||
      status === 429 || /rate\s*limit|\b429\b/i.test(message)) {
    return 'rate_limited';
  }
  if (errorType === 'InvalidRequestError' || errorType === 'UnsupportedParameterError' ||
      errorName === 'InvalidRequestError' || errorName === 'UnsupportedParameterError' ||
      status === 400) {
    return 'invalid_request';
  }
  if (errorType === 'AuthenticationError' || errorType === 'PermissionDeniedError' ||
      errorName === 'AuthenticationError' || errorName === 'PermissionDeniedError' ||
      status === 401 || status === 403) {
    return 'auth_error';
  }
  return 'transport';
}
function fail(code) { throw Object.assign(new Error(code), {code}); }
function unavailable() { fail('unavailable'); }
function protocol() { fail('protocol'); }

async function load() {
  const sdk = await import(pathToFileURL(workerData.sdkPath).href);
  if (sdk.buildInfo().commit !== '548102bc9f69bc0e6e525324a0e2e3f0f932c905') unavailable();
  // Use the SDK's read-only parser. loadProjectConfig may migrate the project.
  const file = sdk.projectConfigPath(workerData.root, workerData.projectId);
  const config = sdk.projectConfigFromTable(file, sdk.parseProjectConfigToml(await readFile(file, 'utf8')));
  return {sdk, config};
}

function projectRoute(sdk, config, entry) {
  const {provider, model_id: modelId, context_window: contextWindow, pricing} = entry;
  if (NON_CHAT.test(modelId) || entry.fast_mode || pricing?.unit !== 'usd_per_mtok' ||
      pricing.tool?.output !== undefined || ![pricing.cache_read, pricing.cache_write, pricing.output]
        .every(n => Number.isFinite(n) && n >= 0) ||
      (entry.max_output_tokens !== undefined && entry.max_output_tokens < MAX_TOKENS) ||
      (entry.max_tokens !== undefined && entry.max_tokens !== -1 && entry.max_tokens < MAX_TOKENS)) return;
  const ref = {provider, model_id:modelId};
  const connection = sdk.resolveEntryCredential(entry, sdk.providerConnectionShape(config.providers?.[provider]));
  if (!connection.apiKey) return;
  sdk.projectModelClient({config, model:ref}); // local construction only
  const info = sdk.modelThinkingInfo(modelId, connection.clientType, connection.baseUrl);
  const levels = entry.thinking_levels ?? info?.levels;
  const thinking = [...THINKING].filter(level => levels?.includes(level));
  // If the project's only setting is outside the three EMA presets, let
  // Penguin use its own default. Do not invent an effort for that model.
  const model = {id:`${provider}/${modelId}`, provider, modelId, contextWindow,
    inputPrice:Math.ceil(Math.max(pricing.cache_write, pricing.cache_read)*1e6),
    outputPrice:Math.ceil(pricing.output*1e6), thinking:thinking.length ? thinking : ['low']};
  if (modelReservation(model) === undefined) return;
  return {model, ref, effort:thinking.length>0};
}

function catalog(sdk, config) {
  const routes = new Map();
  for (const entry of config.models) {
    const id = `${entry.provider}/${entry.model_id}`;
    try { routes.set(id, routes.has(id) ? undefined : projectRoute(sdk, config, entry)); }
    catch { routes.set(id, undefined); }
  }
  return [...routes.values()].filter(Boolean);
}

// Only the legacy single-person demo has a fixed route and a fixed tariff.
function legacy(sdk, config, routes) {
  const route = routes.find(r => r.model.id === 'deepseek/deepseek-v4-flash');
  if (!route || route.model.contextWindow !== 1000000 || route.model.inputPrice > penguinPolicy.inputPrice ||
      route.model.outputPrice > penguinPolicy.outputPrice) unavailable();
  const entry = sdk.getModel(config, route.ref);
  const {baseUrl,clientType} = sdk.resolveEntryCredential(entry, sdk.providerConnectionShape(config.providers?.deepseek));
  if (baseUrl !== undefined || (clientType !== undefined && clientType !== 'deepseek-official')) unavailable();
  return route;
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

// I04 only. Do not parse or rewrite the SDK request or its response. Block
// retries and redirects, and obtain the persistent permit at actual handoff.
function requirePermit(window) {
  let attempted = false;
  let firstStatus;
  globalThis.fetch = async (input, init = {}) => {
    if (attempted) {
      throw Object.assign(new Error('transport'), {
        code: 'transport',
        ...(firstStatus !== undefined ? { status: firstStatus } : {}),
      });
    }
    attempted = true;
    const body = init.body ?? (input instanceof Request && await input.clone().arrayBuffer());
    // Only the SDK's plain UTF-8 text transport has the byte bound used by
    // the town. Encoded/compressed payload sizes cannot prove input size.
    const headers=new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    if (headers.has('content-encoding') && headers.get('content-encoding')!=='identity') unavailable();
    if (typeof body!=='string' && (!(body instanceof ArrayBuffer || ArrayBuffer.isView(body)) || !isUtf8(body))) unavailable();
    const bytes = typeof body === 'string' ? Buffer.byteLength(body) : body?.byteLength;
    if (!fitsPenguinInput(bytes, window)) unavailable();
    if (Date.now() >= workerData.submitBefore) fail('expired');
    const approval = new Promise(resolve => parentPort.once('message', resolve));
    parentPort.postMessage({type:'submit', bytes});
    if (await approval !== true) unavailable();
    if (Date.now() >= workerData.submitBefore) fail('expired');
    const response = await send(input, {...init, redirect:'error'});
    firstStatus = response?.status;
    return response;
  };
}

async function generate(sdk, config, route) {
  const input = parseWire(workerData.wire);
  if (!route?.model.thinking.includes(input.thinking)) unavailable();
  if (input.messages.at(-1)?.payload?.role !== 'user' || input.messages.some(({type,payload}) =>
    type !== 'model_msg' || !['text','tool_call','tool_call_output'].includes(payload?.type) || payload.images?.length)) protocol();
  const messages = sdk.groupHistoryToUniMessages(input.messages);
  const outboundTools = normalizeOutboundTools(input.tools);
  const uniConfig = sdk.buildUniConfig({...input, tools: outboundTools, maxTokens:MAX_TOKENS});
  if (route.effort) uniConfig.thinking_level = sdk.mapThinkingLevel(input.thinking);
  const window = route.model.contextWindow;
  if (!fitsPenguinInput(Buffer.byteLength(workerData.wire), window) ||
      !fitsPenguinInput(Buffer.byteLength(JSON.stringify({messages, uniConfig})), window)) unavailable();
  const translator = new sdk.EventTranslator();
  const records = [];
  let end;
  requirePermit(window);
  const stream = sdk.streamProjectModel({config, model:route.ref, messages, uniConfig, sessionId:input.sessionId,
    signal:AbortSignal.timeout(Math.max(1, workerData.submitBefore-Date.now()))}, result => { end = result; });
  for await (const event of stream) {
    for (const record of translator.pushEvent(event)) {
      if (record.type === 'model_msg' && record.payload.role === 'assistant' &&
          ['text', 'tool_call'].includes(record.payload.type)) records.push(record);
    }
  }
  // The SDK and the parent worker deadline may expire in either order.
  if (end?.status === 'aborted') fail('expired');
  if (end?.status !== 'completed' || !translator.stopped || !end.usageByModality ||
      end.usage.response_tokens === null || end.usage.prompt_tokens === null) protocol();
  const usage = translator.getRequestTokens();
  const inputUnits = usage.cache_read + usage.cache_write;
  const outputUnits = usage.output;
  if (inputUnits > window || outputUnits > MAX_TOKENS) fail('meter');
  if (!Number.isSafeInteger(inputUnits) || inputUnits <= 0 ||
      !Number.isSafeInteger(outputUnits) || outputUnits <= 0) protocol();
  // A stop with a complete meter is billable even when output ran out of
  // space. Never expose partial text or dispatch a truncated native call.
  const value = translator.truncatedBy === null && records.length ? records : null;
  return {value, inputUnits, outputUnits};
}

if (!isMainThread && parentPort) {
  try {
    const {sdk,config} = await load();
    const routes = catalog(sdk,config);
    if (workerData.mode === 'list') {
      parentPort.postMessage({ok:true, value:routes.map(r => r.model)});
    } else {
      const route = workerData.model === undefined ? legacy(sdk,config,routes) :
        routes.find(r => isDeepStrictEqual(r.model, workerData.model));
      if (!route) unavailable();
      const value = workerData.mode === 'inspect' || await generate(sdk,config,route);
      parentPort.postMessage({ok:true, value});
    }
  } catch (error) {
    const code = ['unavailable','expired','protocol','meter'].includes(error?.code) ? error.code : 'transport';
    const rawDiag = classifyDiagCode(error, code);
    const diagCode = DIAG_CODES.has(rawDiag) ? rawDiag : 'transport';
    parentPort?.postMessage({ok:false, code, diagCode});
  }
}
