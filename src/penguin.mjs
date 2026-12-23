import { isAbsolute } from 'node:path';
import { Worker } from 'node:worker_threads';

const WORKER_URL = new URL('./penguin-worker.mjs', import.meta.url);
const MAX_WIRE_BYTES = 131_072;
const INSPECT_TIMEOUT_MS = 10_000;
const MODEL_FIELDS = ['id', 'provider', 'modelId', 'contextWindow', 'inputPrice', 'outputPrice', 'thinking'];
const CONNECTION_FIELDS = ['apiKey', 'api_key', 'baseUrl', 'base_url', 'clientType', 'client_type',
  'url', 'provider', 'model_id', 'modelId'];

function requiredString(value, name) {
  if (typeof value !== 'string' || value.length === 0 || !value.isWellFormed()) {
    throw new TypeError(`${name} must be a non-empty well-formed string`);
  }
  return value;
}

function commonOptions(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Penguin options must be an object');
  }
  const sdkPath = requiredString(options.sdkPath, 'sdkPath');
  const root = requiredString(options.root, 'root');
  const projectId = requiredString(options.projectId, 'projectId');
  if (!isAbsolute(sdkPath) || !sdkPath.endsWith('/@prismshadow/penguin-core/dist/index.js')) {
    throw new TypeError('sdkPath must be an absolute penguin-core/dist/index.js path');
  }
  if (projectId === '.' || projectId === '..' || /[\\/\0]/.test(projectId)) {
    throw new TypeError('projectId must be a project name');
  }
  if (!isAbsolute(root)) throw new TypeError('root must be absolute');
  return { sdkPath, root, projectId };
}

const DIAG_CODES = new Set([
  'unavailable', 'expired', 'aborted', 'protocol', 'meter',
  'transport', 'rate_limited', 'invalid_request', 'auth_error',
]);

function safeDiagCode(diagCode, fallback) {
  if (typeof diagCode === 'string' && DIAG_CODES.has(diagCode)) return diagCode;
  if (typeof fallback === 'string' && DIAG_CODES.has(fallback)) return fallback;
  return 'protocol';
}

function workerFailure(code, diagCode) {
  const messages = {
    unavailable: 'Penguin configuration is unavailable',
    expired: 'Penguin submission expired',
    aborted: 'Penguin generation was aborted',
    protocol: 'Penguin returned an invalid response',
    meter: 'Penguin reported usage beyond the request bounds',
    transport: 'Penguin request failed',
  };
  const resolvedCode = typeof code === 'string' && Object.hasOwn(messages, code) ? code : undefined;
  const error = new Error(messages[code] ?? messages.protocol);
  error.code = `PENGUIN_${String(code ?? 'protocol').toUpperCase()}`;
  error.diagCode = safeDiagCode(diagCode, resolvedCode ?? 'protocol');
  return error;
}

function runWorker(workerData, { signal, deadline, permit } = {}) {
  const inspect = workerData.mode === 'inspect';
  const list = workerData.mode === 'list';
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const worker = new Worker(WORKER_URL, { workerData, stdout: true, stderr: true });

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      fn(value);
    };
    let handedOff = false;
    const fail = (code, diagCode) => {
      const error=workerFailure(code, diagCode);
      error.unsent=!handedOff;
      finish(reject,error);
    };
    const onAbort = () => fail('aborted');

    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });

    const remaining = deadline === undefined ? INSPECT_TIMEOUT_MS : deadline - Date.now();
    if (!(remaining > 0)) return fail('expired');
    timer = setTimeout(() => fail(deadline === undefined ? 'transport' : 'expired'),
      Math.min(remaining, 2_147_483_647));
    timer.unref?.();

    worker.on('message', message => {
      if (settled) return;
      if (message?.type==='submit') {
        if (inspect || list || handedOff || signal?.aborted || Date.now()>=deadline) return fail('expired');
        try {
          if (permit?.(message.bytes)!==true) return fail('unavailable');
          handedOff=true;
          worker.postMessage(true);
        } catch {fail('unavailable');}
        return;
      }
      if (inspect) {
        finish(resolve, message?.ok === true && message.value === true);
      } else if (list) {
        finish(resolve, message?.ok === true && Array.isArray(message.value) ? message.value : []);
      } else if (message?.ok === true && handedOff) {
        finish(resolve, message.value);
      } else {
        fail(message?.code, message?.diagCode);
      }
    });
    worker.once('error', () => inspect ? finish(resolve, false) : fail('transport'));
    worker.once('exit', code => {
      if (!settled && code !== 0) inspect ? finish(resolve, false) : fail('transport');
    });
  });
}

/** Check the fixed, bounded DeepSeek route without issuing a provider request. */
export async function inspectPenguin(options) {
  const common = commonOptions(options);
  return runWorker({ mode: 'inspect', ...common });
}

/** Read local project capabilities only. A listing never probes the provider. */
export async function listPenguinModels(options) {
  return runWorker({ mode: 'list', ...commonOptions(options) });
}

/** Run exactly one bounded Penguin streamProjectModel request in an isolated Worker. */
export async function generatePenguin(options) {
  const common = commonOptions(options);
  const wire = requiredString(options.wire, 'wire');
  if (Buffer.byteLength(wire, 'utf8') > MAX_WIRE_BYTES) {
    throw new RangeError('wire exceeds the bounded request size');
  }
  const deadline = options.submitBefore instanceof Date
    ? options.submitBefore.getTime()
    : options.submitBefore;
  if (!Number.isSafeInteger(deadline) || deadline <= Date.now()) {
    throw workerFailure('expired');
  }
  const signal = options.signal;
  if (signal !== undefined && (signal === null || typeof signal.aborted !== 'boolean' ||
      typeof signal.addEventListener !== 'function')) {
    throw new TypeError('signal must be an AbortSignal');
  }
  const { model } = options;
  // Only the gate's fixed route tag is allowed. Validate the public shape before
  // structured cloning. The worker separately compares all values to the project.
  if (model !== undefined && (!model || typeof model !== 'object' ||
      Reflect.ownKeys(model).length !== MODEL_FIELDS.length || !MODEL_FIELDS.every(k => Object.hasOwn(model, k)) ||
      ![model.id, model.provider, model.modelId].every(s => typeof s === 'string' && s.length <= 301) ||
      ![model.contextWindow, model.inputPrice, model.outputPrice].every(Number.isSafeInteger) ||
      !Array.isArray(model.thinking) || !model.thinking.length || model.thinking.length > 3 ||
      !model.thinking.every(t => ['low', 'high', 'max'].includes(t)) ||
      (options.route !== undefined && options.route !== 'penguin') ||
      CONNECTION_FIELDS.some(key => Object.hasOwn(options, key)))) {
    const error = workerFailure('unavailable');
    error.unsent = true;
    throw error;
  }
  return runWorker({ mode: 'generate', ...common, wire, model, submitBefore: deadline },
    { signal, deadline, permit:options.permit });
}
