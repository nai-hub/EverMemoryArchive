import { isAbsolute } from 'node:path';
import { Worker } from 'node:worker_threads';

const WORKER_URL = new URL('./penguin-worker.mjs', import.meta.url);
const MAX_WIRE_BYTES = 131_072;
const INSPECT_TIMEOUT_MS = 10_000;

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
  if (!isAbsolute(root)) throw new TypeError('root must be absolute');
  return { sdkPath, root, projectId };
}

function workerFailure(code) {
  const messages = {
    unavailable: 'Penguin configuration is unavailable',
    expired: 'Penguin submission expired',
    aborted: 'Penguin generation was aborted',
    protocol: 'Penguin returned an invalid response',
    transport: 'Penguin request failed',
  };
  const error = new Error(messages[code] ?? messages.protocol);
  error.code = `PENGUIN_${String(code ?? 'protocol').toUpperCase()}`;
  return error;
}

function runWorker(workerData, { signal, deadline, permit, inspect = false } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const worker = new Worker(WORKER_URL, { workerData });

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      fn(value);
    };
    let handedOff = false;
    const fail = code => {
      const error=workerFailure(code);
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
        if (inspect || handedOff || signal?.aborted || Date.now()>=deadline) return fail('expired');
        try {
          if (permit?.(message.bytes)!==true) return fail('unavailable');
          handedOff=true;
          worker.postMessage(true);
        } catch {fail('unavailable');}
        return;
      }
      if (inspect) {
        finish(resolve, message?.ok === true && message.value === true);
      } else if (message?.ok === true && handedOff) {
        finish(resolve, message.value);
      } else {
        fail(message?.code);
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
  return runWorker({ mode: 'inspect', ...common }, { inspect: true });
}

/** Run exactly one bounded Penguin GenerativeModel request in an isolated Worker. */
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
  return runWorker({ mode: 'generate', ...common, wire, submitBefore: deadline },
    { signal, deadline, permit:options.permit });
}
