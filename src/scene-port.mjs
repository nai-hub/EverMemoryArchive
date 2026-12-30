// I08 → I11, one viewport. Only for trusted adapters, not a JS sandbox.
import { maxArchive, maxTexture, sha256, validatePng } from './world-pack-archive.mjs';
import { visualLimits } from './visual-pack.mjs';

const check = ok => { if (!ok) throw Error('unavailable'); };
const version = n => Number.isSafeInteger(n) && n >= 0;
const token = s => typeof s === 'string' && s.length <= 256 && s.trim().length > 0;
const grantFields = ['scopeRef', 'subject', 'worldInstanceId', 'grantGeneration'];
const revisions = ['runGeneration', 'permissionVersion', 'visualRevision'];
const watermark = ['seq', 'version', 'tick', 'generatedAt'];

// Do not forward a provider envelope, private locks or extra nested fields.
// The provider, not this wire allowlist, owns visibility and fact semantics.
function fields(source, keys) {
  const result = {};
  for (const key of keys) if (Object.hasOwn(source, key)) {
    const value = source[key];
    check(typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value));
    result[key] = value;
  }
  return result;
}

function projection(s, scope, previous) {
  check(s.schema === 'ema.scene/v1' && s.worldInstanceId === scope.worldInstanceId &&
    revisions.every(k => s[k] === scope[k]) && s.watermark.complete === true &&
    watermark.every(k => version(s.watermark[k]) && (!previous || s.watermark[k] >= previous[k])) &&
    [s.places, s.edges, s.objects, s.actors].every(Array.isArray) &&
    Number.isFinite(s.clock.rate) && s.clock.rate >= 0 && typeof s.clock.paused === 'boolean');
  const refs = new Set();
  function item(row, keys) {
    const value = fields(row, ['id', 'label', 'place', 'assetRef', ...keys]);
    if (value.assetRef !== undefined) {
      check(token(value.assetRef) && /^[A-Za-z0-9_-][A-Za-z0-9._:-]*$/.test(value.assetRef));
      refs.add(value.assetRef);
    }
    return value;
  }
  const snapshot = {
    ...fields(s, ['schema', 'worldInstanceId', ...revisions, 'weather', 'phase', 'preset']),
    watermark: fields(s.watermark, [...watermark, 'complete']), clock: fields(s.clock, ['rate', 'paused']),
    places: s.places.map(p => fields(p, ['id', 'label', 'light', 'sheltered'])), edges: s.edges.map(e => fields(e, ['from', 'to'])),
    objects: s.objects.map(o => ({ ...item(o, ['lit']),
      ...(o.position && { position: fields(o.position, ['region', 'floor', 'x', 'y', 'scale']) }) })),
    actors: s.actors.map(a => ({ ...item(a, ['activity', 'usingFacilityId']),
      ...(a.motion && { motion: fields(a.motion, ['ref', 'version', 'from', 'to', 'state', 'progress', 'remaining']) }) }))
  };
  return { snapshot, refs };
}

// The provider must bound I/O by lock.size as well. Never expose a pooled
// Buffer or a backing store shared with the host to the renderer.
function decode(raw, lock, budget) {
  check(raw instanceof Uint8Array && raw.byteLength === lock.size);
  const bytes = new Uint8Array(raw), data = Buffer.from(bytes.buffer);
  check(sha256(data) === lock.sha256);
  const { format } = lock;
  if (format === 'swatch/v1') {
    const color = data.toString('utf8');
    check(/^#[a-f0-9]{6}$/i.test(color));
    return { format, color };
  }
  budget.pixels += data.readUInt32BE(16) * data.readUInt32BE(20);
  check(budget.pixels <= visualLimits.pixels);
  validatePng(data);
  return { format, bytes };
}

// readScene(scope, signal) returns {snapshot, locks: Map<assetRef, {format,size,sha256}>}.
// Locks cover already cropped bytes, independently of readAsset(scope, ref, lock, signal).
// authority(identity) and isCurrent(scope, snapshot, locks) are synchronous fences;
// the latter must recheck visibility, visible state, references and locks, not just seq.
// The host must close on invalidation even while idle. paint/clear/release are synchronous;
// render(port) prepares a detached view and never paints it directly.
export function createSceneHost({ authority, readScene, readAsset, isCurrent, paint, clear, release }) {
  check([authority, readScene, readAsset, isCurrent, paint, clear, release].every(f => typeof f === 'function'));
  const registry = new Map();
  let active;

  function register({ pluginId, version: pluginVersion, installGeneration, schema, formats = [], render }) {
    check(token(pluginId) && token(pluginVersion) && version(installGeneration) && !registry.has(pluginId) &&
      schema === 'ema.scene/v1' && Array.isArray(formats) && typeof render === 'function');
    const identity = Object.freeze({ pluginId, pluginVersion, installGeneration, purpose: 'map' });
    registry.set(pluginId, { identity, formats: new Set(formats), render });
  }

  function grant(identity) {
    let a;
    try { a = authority(identity); } catch { throw Error('unavailable'); }
    check(a?.canRead === true && Object.keys(identity).every(k => a[k] === identity[k]));
    const scope = fields(a, [...grantFields, ...revisions]);
    check(token(scope.scopeRef) && token(scope.subject) && token(scope.worldInstanceId) &&
      version(scope.grantGeneration) && revisions.every(k => version(scope[k])));
    return Object.freeze({ ...identity, ...scope });
  }

  function close() {
    const old = active;
    if (!old) return;
    active = undefined;
    const { request, view } = old;
    old.view = old.request = old.watermark = undefined;
    request?.abort();
    try { clear(); } finally { if (view !== undefined) release(view); }
  }

  function unregister(pluginId) {
    registry.delete(pluginId);
    if (active?.scope.pluginId === pluginId) close();
  }

  function mount(pluginId) {
    close();
    const plugin = registry.get(pluginId);
    check(plugin);
    const scope = grant(plugin.identity);
    const session = active = { scope };
    const stop = () => { if (session === active) close(); };

    async function present() {
      check(session === active);
      const request = new AbortController(), prior = session.request;
      session.request = request;
      prior?.abort();
      let frame, locks, view, started = false, done = false;
      const budget = { count: 0, bytes: 0, pixels: 0 };
      function live() {
        check(!done && !request.signal.aborted && session === active && session.request === request);
        try {
          const current = grant(plugin.identity);
          check(Object.keys(scope).every(k => current[k] === scope[k]));
          if (frame) check(isCurrent(scope, frame.snapshot, locks) === true);
          check(!request.signal.aborted);
        } catch {
          if (session.request === request) stop();
          throw Error('unavailable');
        }
      }
      // One complete snapshot per presentation. No port or lock survives refresh.
      const port = Object.freeze({
        async scene(...args) {
          live();
          check(!args.length && !started);
          started = true;
          try {
            const source = await readScene(scope, request.signal);
            live();
            frame = projection(source.snapshot, scope, session.watermark);
            locks = new Map();
            for (const ref of frame.refs) {
              const lock = source.locks?.get(ref);
              if (lock) locks.set(ref, Object.freeze(fields(lock, ['format', 'size', 'sha256'])));
            }
            live();
            session.watermark = frame.snapshot.watermark;
            return structuredClone(frame.snapshot);
          } catch {
            if (session.request === request) stop();
            throw Error('unavailable');
          }
        },
        async asset(ref, revision, ...extra) {
          live();
          check(!extra.length && revision === scope.visualRevision && frame?.refs.has(ref));
          const lock = locks.get(ref);
          if (!lock || !plugin.formats.has(lock.format) || !['image/png', 'swatch/v1'].includes(lock.format) ||
              !version(lock.size) || !lock.size || lock.size > maxTexture || !/^[a-f0-9]{64}$/.test(lock.sha256) ||
              budget.count >= visualLimits.images || budget.bytes + lock.size > maxArchive) return null;
          budget.count++;
          budget.bytes += lock.size;
          let result = null;
          try {
            const raw = await readAsset(scope, ref, lock, request.signal);
            if (!request.signal.aborted) result = decode(raw, lock, budget);
          } catch { /* Missing or broken art keeps authorized text. */ }
          live();
          return result;
        }
      });
      try {
        live();
        const { render } = plugin;
        view = await render(port);
        check(frame && view !== undefined);
        live(); // after decode, immediately before synchronous presentation
        done = true;
        const old = session.view;
        session.view = view;
        view = undefined;
        try { paint(session.view); } finally { if (old !== undefined) release(old); }
      } catch {
        if (session.request === request) stop();
        if (view !== undefined) release(view);
        throw Error('unavailable');
      } finally {
        done = true;
        request.abort();
        frame = locks = undefined;
      }
    }
    return Object.freeze({ present, close: stop });
  }
  return Object.freeze({ register, mount, close, unregister });
}
