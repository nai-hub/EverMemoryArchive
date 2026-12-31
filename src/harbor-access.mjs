// One local OS user, one Penguin project, fixed independent saves per world
// (with or without a provider). Neither a code nor the UI can name a file.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { modelReservation } from './gate.mjs';
import { createHarborHost, isHarborLocalRequest, isHarborPairRequest } from './harbor-host.mjs';
import { generatePenguin, listPenguinModels } from './penguin.mjs';
import { digest } from './runtime.mjs';
import { acquireHandover, databaseExists, exists, privateDir, privateFile } from './town-maintenance.mjs';

const codeMs = 120000, sessionMs = 3600000;
const invalid = () => fail(403, 'INVALID_CODE');
const unavailable = () => fail(409, 'MODEL_UNAVAILABLE');
const fail = (status, error) => ({ status, body: { error }, headers: { 'cache-control': 'no-store, private' } });
const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const check = ok => { if (!ok) throw Error('INVALID_ACCESS'); };

function scope({ root, projectId, clock = Date.now, sdkPath, sdk, listModels = listPenguinModels,
  generate = generatePenguin }) {
  check(isAbsolute(root) && typeof projectId === 'string' && projectId.length &&
    !['.', '..'].includes(projectId) && !/[\\/\0]/.test(projectId));
  root = resolve(root);
  const home = homedir(), uid = process.getuid();
  const subject = digest(['ema-harbor-access-v1', uid, root, projectId]);
  const parent = join(home, '.ema-harbor-access'), folder = join(parent, subject);
  const file = join(folder, 'permission.json');
  function now() {
    const time = clock();
    check(Number.isSafeInteger(time) && time >= 0 && time <= Number.MAX_SAFE_INTEGER - sessionMs);
    return time;
  }
  function verify(create = false) {
    check(home === homedir() && uid === process.getuid());
    privateDir(parent, create);
    privateDir(folder, create);
  }
  function read() {
    verify();
    check(privateFile(file).size <= 1024);
    const value = JSON.parse(readFileSync(file, 'utf8'));
    check(value.subject === subject);
    return value;
  }
  // Serialize only local, synchronous state transitions across CLI and host.
  // Readers (including the final model permit) see the entire old or new file.
  function change(create, update) {
    if (!create && !exists(parent)) return;
    privateDir(parent, create);
    if (!create && !exists(folder)) return;
    verify(create);
    const lock = join(folder, 'handover.lock');
    if (!create && !exists(file)) return;
    check(databaseExists(lock) || create);
    const unlock = acquireHandover(folder);
    try {
      const previous = exists(file) ? read() : undefined;
      const next = update(previous);
      if (!next) return;
      if (previous?.revocation && !next.revocation) next.revocation = previous.revocation;
      const temporary = join(folder, randomUUID() + '.tmp');
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
      renameSync(temporary, file);
      return next;
    } finally { unlock(); }
  }

  const project = { root, projectId, sdkPath };
  // No configuration contents outside Penguin's existing isolated worker.
  function stamp() {
    check(sdkPath && isAbsolute(sdkPath) && sdk?.buildInfo?.().commit === '548102bc9f69bc0e6e525324a0e2e3f0f932c905');
    const s = statSync(sdk.projectConfigPath(root, projectId), { bigint: true });
    check(s.isFile());
    return digest([sdkPath, String(s.dev), String(s.ino), String(s.ctimeNs), String(s.size)]);
  }
  async function catalog() {
    const revision = stamp();
    const routes = await listModels(project);
    check(revision === stamp());
    const models = routes.filter(m => modelReservation(m) !== undefined &&
      routes.filter(other => other?.id === m.id).length === 1 &&
      Reflect.ownKeys(m).length === 7 && ['id','provider','modelId','contextWindow','inputPrice','outputPrice','thinking']
        .every(k => Object.hasOwn(m, k)) && Array.isArray(m.thinking) && m.thinking.length > 0 && m.thinking.length <= 3 &&
      m.thinking.every(t => ['low', 'high', 'max'].includes(t)));
    return { revision, models };
  }
  async function issue(modelId) {
    let route = null;
    if (modelId !== undefined) {
      const { revision, models } = await catalog();
      const model = models.find(m => m.id === modelId);
      check(model);
      route = { revision, fingerprint: digest(model) };
    }
    const code = randomBytes(18).toString('base64url');
    change(true, () => ({ subject, state: 'issued', issued: now(), proof: digest(code), route }));
    return { code, validForMs: codeMs };
  }
  function consume(code) {
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{24}$/.test(code)) return;
    return change(false, grant => {
      const time = now();
      if (grant?.state !== 'issued' || !Number.isSafeInteger(grant.issued) ||
          time < grant.issued || time >= grant.issued + codeMs || !hash(grant.proof) ||
          !timingSafeEqual(Buffer.from(grant.proof, 'hex'), Buffer.from(digest(code), 'hex'))) return;
      check(grant.route === null || (hash(grant.route?.fingerprint) && hash(grant.route.revision)));
      return { subject, state: 'active', generation: randomUUID(), since: time, route: grant.route };
    });
  }
  async function bind(grant) {
    const { route } = grant;
    const proof = digest(grant);
    let last = grant.since, valid = true;
    function authorized() {
      if (!valid) return false;
      try {
        const time = now();
        valid = time >= last && time < grant.since + sessionMs && proof === digest(read()) &&
          (!route || route.revision === stamp());
        last = time;
      } catch { valid = false; }
      return valid;
    }
    const trusted = { subject, authorized };
    if (route) {
      if (!authorized()) return;
      const { revision, models } = await catalog();
      const model = models.find(m => digest(m) === route.fingerprint);
      if (revision !== route.revision || !model) return;
      trusted.life = { sdk, model, authorized, generate: request => generate({ ...request, ...project }) };
    }
    return authorized() ? trusted : undefined;
  }
  // Opening an offline save neither issues nor consumes a paired grant. Only
  // explicit revocation interrupts an existing local session across processes.
  function offline() {
    const revision = () => exists(file) ? read().revocation : undefined;
    const previous = revision();
    return { subject, authorized: () => home === homedir() && uid === process.getuid() && previous === revision() };
  }
  const revoke = () => change(true, () => ({ subject, state: 'revoked', revocation: randomUUID() }));
  return { issue, consume, bind, offline, revoke, catalog };
}

export const issueHarborAccess = (options, modelId) => scope(options).issue(modelId);
export function revokeHarborAccess(options) { scope(options).revoke(); }

export function createHarborAccess(options) {
  const { clock = Date.now, signal, localSaves = false } = options;
  const local = scope(options);
  const memory = createHarborHost({ clock });
  const direct = new Map();
  let saved, pairing, stopping, closed = !!signal?.aborted;

  async function openLocal(entry, request, isle) {
    if (!entry.trusted?.authorized()) {
      if (entry.host) await entry.host.close();
      if (closed) return fail(403, 'FORBIDDEN');
      entry.trusted = local.offline();
      entry.host = createHarborHost({ clock, trusted: entry.trusted });
    }
    const response = await entry.host.handle({ ...request, body: isle ? { isle: true } : {} });
    if (closed) return fail(403, 'FORBIDDEN');
    if (response.status === 200) entry.session = response.body.session;
    return response;
  }

  async function pair(request) {
    const grant = local.consume(request.body.code);
    if (!grant) return invalid();
    let trusted;
    try { trusted = await local.bind(grant); }
    catch { return unavailable(); }
    if (!trusted) return grant.route ? unavailable() : invalid();
    if (saved) await saved.host.close();
    if (closed || !trusted.authorized()) return fail(403, 'FORBIDDEN');
    const host = createHarborHost({ clock, trusted });
    const response = await host.handle({ ...request, body: request.body.isle === true ? { isle: true } : {} });
    if (response.status !== 200 || closed || !trusted.authorized()) {
      await host.close();
      return response.status === 200 ? fail(403, 'FORBIDDEN') : response;
    }
    saved = { host, session: response.body.session };
    return response;
  }
  async function handle(request) {
    if (closed) return fail(403, 'FORBIDDEN');
    if (isHarborLocalRequest(request)) {
      if (localSaves !== true) return fail(403, 'FORBIDDEN');
      const isle = request.body.isle === true;
      const entry = direct.get(isle) ?? {};
      if (entry.opening) return fail(409, 'BUSY');
      direct.set(isle, entry);
      entry.opening = openLocal(entry, request, isle);
      try { return await entry.opening; }
      catch { return fail(503, 'NEEDS_ATTENTION'); }
      finally { entry.opening = undefined; }
    }
    if (isHarborPairRequest(request)) {
      if (pairing) return invalid();
      pairing = pair(request);
      try { return await pairing; }
      catch { return fail(503, 'NEEDS_ATTENTION'); }
      finally { pairing = undefined; }
    }
    const session = request?.headers?.['x-ema-session'];
    for (const entry of direct.values()) {
      if (session && session === entry.session) return entry.host.handle(request);
    }
    if (saved && session === saved.session) return saved.host.handle(request);
    return memory.handle(request);
  }
  function close() {
    closed = true;
    signal?.removeEventListener('abort', abort);
    return stopping ??= Promise.all([memory.close(), saved?.host.close(), pairing,
      ...[...direct.values()].flatMap(entry => [entry.host?.close(), entry.opening])]).then(() => {});
  }
  const abort = () => { void close().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  return Object.freeze({ handle, close });
}

// The installed engine can also be invoked directly, without a source tree.
export async function harborAccessCLI(args) {
  const usage = 'harbor:access [--list | --model 模型ID | --revoke]';
  if (args[0] === '--') args = args.slice(1);
  const [flag, id] = args;
  if (args.length === 1 && flag === '--help') return console.log(usage);
  if (args.length && !(args.length === 1 && ['--list', '--revoke'].includes(flag)) &&
      !(args.length === 2 && flag === '--model' && id)) {
    process.exitCode = 2;
    return console.error(usage);
  }
  try {
    const options = { root: resolve(process.env.PENGUIN_HOME ?? join(homedir(), '.penguin/data')),
      projectId: 'default_project' };
    if (flag === '--revoke') {
      revokeHarborAccess(options);
      return console.log('已撤销本项目的海港和潮见岛许可。');
    }
    if (flag) {
      options.sdkPath = join(resolve(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib')),
        'node_modules/@prismshadow/penguin-core/dist/index.js');
      options.sdk = await import(pathToFileURL(options.sdkPath).href);
    }
    if (flag === '--list') {
      const { models } = await scope(options).catalog();
      return console.log(models.map(m => m.id).join('\n') || '本项目没有可用的模型。');
    }
    const { code } = await issueHarborAccess(options, id);
    console.log(id ? '独立 AI 存档 · ' + id + '。入场后需另行确认费用才会启用模型。' : '本机离线存档');
    console.log('请在 120 秒内将一次码填入海港或潮见岛的「本机存档」。新码已撤销此前许可，请勿分享。');
    console.log(code);
  } catch {
    process.exitCode = 1;
    console.error('海港许可操作失败。请检查本机权限与所选项目模型。');
  }
}

if (import.meta.main) await harborAccessCLI(process.argv.slice(2));
