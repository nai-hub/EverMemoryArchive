// I07/I08 resident port. This is a distinct, finite world for each explicit
// start. It has no path to a managed town, a chat room or a user-selected DB.
import { randomUUID } from 'node:crypto';
import { digest } from './runtime.mjs';
import { labWorld, settleLab } from './harbor-world.mjs';
import { acquireHarborSlot } from './harbor-slot.mjs';

const idleMs = 600000, ticketMs = 60000, foregroundMs = 8000, memoryLimit = 4;
const uuid = s => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const plain = value => value && typeof value === 'object' && !Array.isArray(value) &&
  [null, Object.prototype].includes(Object.getPrototypeOf(value));
const exact = (body, ...keys) => plain(body) && Object.keys(body).length === keys.length &&
  keys.every(key => Object.hasOwn(body, key));
const response = (body, status = 200) => ({ status, body, headers: { 'cache-control': 'no-store, private' } });
const fail = (status, error) => response({ error }, status);
const methods = new Map([['state', 'GET'], ...['start','act','receipt','close','ai/start','ai/pulse','ai/stop'].map(op => [op,'POST'])]);

// Penguin/preview owns origin validation and project authentication. Reject
// mixed-purpose requests even if another adapter would accept the same header.
function headersAdmitted(headers, query) {
  if (!plain(headers) || !plain(query) || Object.keys(query).length ||
      headers['x-ema-harbor'] !== 'v1' || ![undefined, 'same-origin'].includes(headers['sec-fetch-site'])) return false;
  if (headers.origin !== undefined) {
    try {
      const origin = new URL(headers.origin);
      if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== headers.origin ||
          (headers.host && origin.host !== headers.host)) return false;
    } catch { return false; }
  }
  return !Object.keys(headers).some(k => /^x-ema-/i.test(k) && !['x-ema-harbor', 'x-ema-session'].includes(k));
}

// Apply the same request boundary before opening a local save or pairing.
const jsonPost = headers => /^application\/json(?:\s*;|$)/i.test(headers['content-type']);
function saveRequest({ path, method, headers = {}, query = {}, body } = {}, key) {
  return path === '/harbor/start' && method === 'POST' && headersAdmitted(headers, query) &&
    headers['x-ema-session'] === undefined && jsonPost(headers) &&
    (exact(body, key) || (exact(body, key, 'isle') && body.isle === true));
}
export const isHarborPairRequest = request => saveRequest(request, 'code');
export const isHarborLocalRequest = request => saveRequest(request, 'local') && request.body.local === true;

// Pass trusted only for a single user whose identity the enclosing service
// independently rechecks. A project-wide role or a browser header cannot do so.
// The optional life adapter is the only path to a metered provider.
export function createHarborHost({ signal, trusted, clock = Date.now } = {}) {
  const principal = trusted?.subject, provider = trusted?.life;
  if (trusted !== undefined && (typeof principal !== 'string' || !principal.trim() || principal.length > 256 ||
      !principal.isWellFormed() || principal.includes('\0') || typeof trusted.authorized !== 'function' ||
      (provider !== undefined && typeof provider?.authorized !== 'function'))) throw Error('FORBIDDEN');
  const modelDigest = provider && digest(provider.model);
  const sessions = new Map(), closing = new Set();
  let closed = false, stopping, fault = false, latest = 0;
  function now() {
    const time = clock();
    if (!Number.isSafeInteger(time) || time < 0) throw Error('INVALID_CLOCK');
    return latest = Math.max(time, latest);
  }
  function authorized() {
    try {
      return !closed && !signal?.aborted && (!trusted || (trusted.subject === principal &&
        trusted.authorized() === true));
    } catch { return false; }
  }
  function modelAllowed() {
    try { return !!provider && trusted.life === provider && authorized() && provider.authorized() === true &&
      digest(provider.model) === modelDigest; }
    catch { return false; }
  }

  // Invalidate before waiting for a worker. Release the writer only after both
  // the worker and its ledger have settled and SQLite has closed the database.
  function retire(s) {
    if (s.closing) return s.closing;
    sessions.delete(s.key);
    clearInterval(s.timer);
    s.lab.authority.writable = false;
    s.closing = (async () => {
      try { await s.lab.life?.close(); }
      finally {
        s.lab.core.close();
        s.disk?.release();
      }
    })().catch(() => { fault = true; }).finally(() => closing.delete(s.closing));
    closing.add(s.closing);
    return s.closing;
  }
  function expired(s, time) {
    return time >= s.lab.authority.expires || time >= s.last + idleMs;
  }
  function pulse(s) {
    if (s.closing) return;
    try {
      const time = now();
      if (!authorized() || expired(s, time)) return void retire(s);
      const { core, life } = s.lab;
      if (time < s.next) {
        if (s.travelling.get()) settleLab(s.lab);
        return;
      }
      // No catch-up loop after a suspended process or a slow model round.
      s.next = time + 1000;
      if (life && !modelAllowed()) { s.ticket = null; life.stop(); }
      if (core.advance(++s.tick).pending) throw Error('NEEDS_ATTENTION');
      settleLab(s.lab);
      core.drain();
      if (life) void life.pulse(core).catch(() => {
        // The life adapter has already closed its grant. A failed retirement
        // is a storage fault, so do not schedule another attempt.
        if (!s.closing) {
          try { life.stop(); } catch { void retire(s); }
        }
      });
      else core.dispatchResidentWakes();
    } catch {
      void retire(s);
    }
  }

  function start(isle) {
    if (sessions.size + closing.size >= (trusted ? 1 : memoryLimit)) return fail(409, 'BUSY');
    // Separate namespace, including the disk slot, identity and receipt history.
    const key = randomUUID(), subject = trusted ? digest([isle ? 'ema-isle-v1' : 'ema-harbor-v1', principal]) : randomUUID();
    const disk = trusted && acquireHarborSlot(subject, !!provider);
    let lab;
    try {
      // Only a metered decision needs foreground presence. The life adapter
      // consults this same predicate during scheduling, the final gate permit
      // and native dispatch, even while a pending worker outlives its window.
      const foreground = { until: 0 };
      const inFront = () => modelAllowed() && now() < foreground.until;
      lab = labWorld({ coast: true, harbor: true, isle, subject, file: disk?.file, clock: now,
        authorized, host: provider && { ...provider, authorized: inFront } });
      const { db } = lab.store;
      const time = now(), s = { key, lab, disk, isle, foreground, last: time, next: time + 1000,
        tick: db.prepare('SELECT tick FROM world_clock WHERE singleton=1').get().tick,
        travelling: db.prepare('SELECT 1 FROM player_travel') };
      const body = snapshot(s);
      sessions.set(key, s);
      s.timer = setInterval(() => pulse(s), 40).unref();
      return response({ session: key, ...body });
    } catch (e) {
      try { lab?.core.close(); } finally { disk?.release(); }
      throw e;
    }
  }

  function snapshot(s) {
    const view = s.lab.player.state();
    if (!authorized()) throw Error('FORBIDDEN');
    const time = now();
    const life = s.lab.life;
    const status = life && modelAllowed() ? { ...life.status(), available: true, modelId: provider.model.id } :
      { available: false, active: false, reason: 'unavailable' };
    if (life && (!view.present || !status.available)) life.stop();
    if (status.active) status.heartbeat = s.foreground.id;
    if (view.present && status.available && !status.active) {
      if (!s.ticket || time >= s.ticket.until) {
        s.ticket = { id: randomUUID(), until: time + Math.min(view.validForMs, ticketMs) };
      }
      status.ticket = s.ticket.id;
    } else s.ticket = null;
    return { view, mode: s.disk ? 'saved' : 'memory', life: status, expiresInMs: s.lab.authority.expires - time };
  }

  async function handle({ path, method, headers = {}, query = {}, body } = {}) {
    let s;
    try {
      if (!authorized()) {
        for (const session of sessions.values()) void retire(session);
        return fail(403, 'FORBIDDEN');
      }
      if (!headersAdmitted(headers, query)) return fail(403, 'FORBIDDEN');
      const op = typeof path === 'string' && path.startsWith('/harbor/') && path.slice(8);
      if (!methods.has(op) || method !== methods.get(op)) return fail(404, 'NOT_FOUND');
      if (method === 'POST' && !jsonPost(headers)) return fail(403, 'FORBIDDEN');
      if (method === 'GET' ? body != null : !plain(body)) return fail(400, 'INVALID_ARGUMENT');
      if (fault) return fail(503, 'NEEDS_ATTENTION');
      const key = headers['x-ema-session'];
      if (op === 'start') {
        const isle = exact(body, 'isle') && body.isle === true;
        if (key !== undefined || (!isle && !exact(body))) return fail(400, 'INVALID_ARGUMENT');
        return start(isle);
      }
      s = sessions.get(key);
      if (!s || expired(s, now())) {
        if (s) await retire(s);
        return fail(410, 'EXPIRED');
      }
      const { player, life } = s.lab;
      let receipt;
      if (op === 'close') {
        if (!exact(body)) return fail(400, 'INVALID_ARGUMENT');
        await retire(s);
        return fault ? fail(503, 'NEEDS_ATTENTION') : response({ closed: true });
      }
      if (op === 'act') {
        if (!uuid(body.requestId) || !uuid(body.ref) || (body.walk !== undefined && !plain(body.walk)) ||
            Object.keys(body).some(k => !['requestId','ref','text','walk'].includes(k) &&
              !(k === 'edit' && s.isle && plain(body.edit)))) return fail(400, 'INVALID_ARGUMENT');
        receipt = player.act(body);
      }
      if (op === 'receipt') {
        if (!exact(body, 'requestId') || !uuid(body.requestId)) return fail(400, 'INVALID_ARGUMENT');
        receipt = player.query(body.requestId);
      }
      if (op === 'ai/start') {
        if (!life || !modelAllowed()) {
          s.ticket = null;
          life?.stop();
          return fail(403, 'FORBIDDEN');
        }
        if (!exact(body, 'confirmed', 'ticket') || body.confirmed !== true ||
            !s.ticket || s.ticket.id !== body.ticket || s.ticket.until <= now()) return fail(403, 'FORBIDDEN');
        s.ticket = null;
        s.foreground.id = randomUUID();
        s.foreground.until = now() + foregroundMs;
        try { life.start({ confirmed: true, player }); }
        catch (error) { s.foreground.until = 0; throw error; }
      }
      if (op === 'ai/pulse') {
        // Never let a late beat renew an expired grant, or a previous tab
        // renew a new consent. No snapshot, player references or model work.
        if (!life || !exact(body, 'heartbeat') || !uuid(body.heartbeat) ||
            body.heartbeat !== s.foreground.id || !life.active()) return fail(403, 'FORBIDDEN');
        const time = now();
        if (time >= s.foreground.until) return fail(403, 'FORBIDDEN');
        // life.active also checks the original, non-renewable consent and
        // resident leases on every use. The beat never modifies either.
        s.foreground.until = time + foregroundMs;
        return response({ ok: true });
      }
      if (op === 'ai/stop') {
        if (!exact(body)) return fail(400, 'INVALID_ARGUMENT');
        s.ticket = null;
        s.foreground.until = 0;
        life?.stop();
      }
      const state = snapshot(s);
      s.last = now();
      return response(receipt === undefined ? state : { ...state, receipt });
    } catch (e) {
      if (!authorized()) {
        if (s) await retire(s);
        return fail(403, 'FORBIDDEN');
      }
      if (e.message === 'WRITER_BUSY') return fail(409, 'BUSY');
      if (e.message === 'FORBIDDEN' || e.message === 'Transaction fence failed')
        return s ? fail(409, 'STALE_VIEW') : fail(403, 'FORBIDDEN');
      if (s) await retire(s);
      return fail(503, 'NEEDS_ATTENTION');
    }
  }
  function close() {
    closed = true;
    signal?.removeEventListener('abort', abort);
    for (const s of sessions.values()) void retire(s);
    return stopping ??= Promise.all([...closing]).then(() => {
      if (fault) throw Error('NEEDS_ATTENTION');
    });
  }
  // The explicit caller of close() still observes failures after an abort.
  const abort = () => { void close().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  return Object.freeze({ handle, close });
}
