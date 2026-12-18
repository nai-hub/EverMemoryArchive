import { createHash, randomUUID } from 'node:crypto';

// I04 fixture only. One unit is one final UTF-8 byte on input. The trusted
// one-shot adapter enforces and reports *total* output, including reasoning.
export const fixturePolicy = Object.freeze({
  route: 'synthetic', version: 'fixture-v1', maxRetries: 0, fallback: false,
  includesReasoning: true, inputPrice: 2, outputPrice: 5, fixedFee: 40, embeddingPrice: 1,
  textBytes: 1000, outputUnits: 200, embeddingBytes: 500, fragments: 4,
  rounds: 2, perRound: 2, textAttempts: 3, embeddingAttempts: 1,
  taskAttempts: 4, taskBudget: 9620, rootAttempts: 6, rootBudget: 15000,
  personaAttempts: 6, personaBudget: 10000, worldAttempts: 6, worldBudget: 15000,
  sharedAttempts: 6, sharedBudget: 15000, concurrency: 2,
  rootConcurrency: 2, personaConcurrency: 2, worldConcurrency: 2,
  windowMs: 86_400_000, rootMs: 600_000, timeoutMs: 30_000,
});

// I04. Fixed Penguin DeepSeek V4 Flash route, micro-USD. Rates in
// millionths of a dollar per million tokens. Reserve the full context window
// even for a short request. Never rely on a character/token approximation.
export const penguinPolicy = Object.freeze({
  ...fixturePolicy, route:'penguin', version:'v4-flash-1', inputPrice:142857, outputPrice:285714, fixedFee:0,
  textBytes:98304, outputUnits:2048, embeddingAttempts:0, fragments:0, rounds:3, perRound:1,
  taskAttempts:3, taskBudget:450000, rootBudget:900000,
  personaAttempts:60, worldAttempts:60, sharedAttempts:60,
  personaBudget:1000000, worldBudget:1000000, sharedBudget:1000000,
  concurrency:1, personaConcurrency:1, worldConcurrency:1, rootConcurrency:1,
});
const micro = (tokens,price) => Math.ceil(tokens * price / 1000000);
const hash = (...xs) => createHash('sha256').update(JSON.stringify(xs)).digest('hex');
const fail = reason => ({ ok: false, reason });
const count = n => Number.isSafeInteger(n) && n >= 0;
const id = s => typeof s === 'string' && s.length > 0 && s.isWellFormed();
const fields = ['worldInstanceId', 'personaId', 'turnId', 'rootEventId', 'leaseId',
  'runtimeGeneration', 'permissionVersion', 'expiresAt'];

function context(source) {
  const c = Object.freeze({ ...source });
  if (fields.slice(0, 5).every(k => id(c[k])) && count(c.expiresAt) &&
      [c.runtimeGeneration, c.permissionVersion].every(x => count(x) || id(x))) return c;
}

// Pass the host envelope intact to authorize (scope, schema, project, ...),
// but do not let trace IDs or the dispatch attemptId change the lease digest.
const binding = c => hash(...fields.map(k => c[k]));

function checkedPolicy(policy) {
  if (!policy) return;
  if (policy === penguinPolicy) return penguinPolicy;
  const keys = Object.keys(fixturePolicy);
  const p = Object.freeze({ ...policy });
  if (Object.keys(p).length !== keys.length) return;
  for (const k of keys) {
    if (k === 'maxRetries' || typeof fixturePolicy[k] !== 'number' ||
        ['fixedFee', 'inputPrice', 'outputPrice', 'embeddingPrice'].includes(k)) {
      if (p[k] !== fixturePolicy[k]) return;
    } else if (!count(p[k]) || p[k] > 2_147_483_647) return;
  }
  if (!p.windowMs || !p.timeoutMs || !p.rootMs || !p.outputUnits) return;
  return p;
}

// No attachments, alternate routes, split output limits or caller-supplied prices.
// A vector wire is a single fragment or one serialized array of strings. In
// either case the adapter receives exactly that wire in a single submission.
function measure(p, request) {
  if (!request || Object.keys(request).some(k => !['kind', 'wire', 'round', 'key'].includes(k))) return;
  const { kind, wire, round, key } = request;
  if (!['text', 'embedding'].includes(kind) || !id(key) || !id(wire) ||
      !count(round) || round < 1 || round > p.rounds) return;
  const text = kind === 'text';
  const input = Buffer.byteLength(wire);
  if (input > (text ? p.textBytes : p.embeddingBytes)) return;
  if (!text) {
    if (!p.fragments) return;
    if (wire.trimStart().startsWith('[')) {
      let parts;
      try { parts = JSON.parse(wire); } catch { return; }
      if (!Array.isArray(parts) || !parts.length || parts.length > p.fragments || !parts.every(id)) return;
    }
  }
  if (p === penguinPolicy) {
    if (!text) return;
    const limit = 1000000;
    return {kind,wire,round,key:hash(key),digest:hash(kind,round,wire),input:limit,maxOutputUnits:p.outputUnits,
      worst:micro(limit,p.inputPrice)+micro(p.outputUnits,p.outputPrice)};
  }
  const base = text ? input * p.inputPrice + p.fixedFee : input * p.embeddingPrice;
  const maxOutputUnits = text ? p.outputUnits : 0;
  return { kind, wire, round, key: hash(key), digest: hash(kind, round, wire), input,
    base, maxOutputUnits, worst: base + maxOutputUnits * p.outputPrice };
}

// One row is the reservation in ALL buckets. No balance projection can drift
// from the attempt. Only confirmed non-submissions are excluded from counts.
const schema = `
  CREATE TABLE IF NOT EXISTS gate_control (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), high_water INTEGER NOT NULL,
    policy TEXT, quarantined INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  INSERT OR IGNORE INTO gate_control(singleton,high_water) VALUES(1,0);
  CREATE TABLE IF NOT EXISTS gate_attempt (
    seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL,
    task TEXT NOT NULL, root TEXT NOT NULL, persona TEXT NOT NULL, world TEXT NOT NULL,
    binding TEXT NOT NULL, request_key TEXT NOT NULL, digest TEXT NOT NULL,
    kind TEXT NOT NULL, round INTEGER NOT NULL, ordinal INTEGER NOT NULL,
    opened INTEGER NOT NULL, bucket INTEGER NOT NULL, deadline INTEGER NOT NULL,
    input_units INTEGER NOT NULL, output_cap INTEGER NOT NULL, worst INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('reserved','possible','metered','settled','released','unknown')),
    output_units INTEGER, actual INTEGER, eligible INTEGER NOT NULL DEFAULT 0, reason TEXT,
    UNIQUE(task,request_key)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS gate_handoff(id TEXT PRIMARY KEY REFERENCES gate_attempt(id),
    bytes INTEGER NOT NULL, submittedAt INTEGER NOT NULL) STRICT;
  CREATE INDEX IF NOT EXISTS gate_root ON gate_attempt(root);
  CREATE INDEX IF NOT EXISTS gate_persona ON gate_attempt(persona,bucket);
  CREATE INDEX IF NOT EXISTS gate_world ON gate_attempt(world,bucket);
  CREATE INDEX IF NOT EXISTS gate_window ON gate_attempt(bucket);
  CREATE INDEX IF NOT EXISTS gate_pending ON gate_attempt(state,deadline);
`;

export function createGate({ db, tx, now, authorize, policy }) {
  const p = checkedPolicy(policy);
  const fingerprint = p && hash(...Object.keys(fixturePolicy).map(k => p[k]));
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const write = (sql, ...args) => db.prepare(sql).run(...args).changes;
  const control = () => get('SELECT * FROM gate_control');
  const enabled = () => {
    const row = control();
    return p && !row.quarantined && (!row.policy || row.policy === fingerprint);
  };

  // The host serializes decisions with BEGIN IMMEDIATE, including across
  // processes. Refuse a dummy transaction, or sending inside an outer one.
  function atomic(fn) {
    if (db.isTransaction) throw new Error('gate requires its own transaction');
    const result = tx(() => {
      if (!db.isTransaction) throw new Error('gate requires atomic storage');
      return fn();
    });
    if (db.isTransaction || typeof result?.then === 'function') throw new Error('gate requires synchronous commit');
    return result;
  }

  function clock() {
    const t = now();
    if (!count(t) || t < control().high_water) return null;
    write('UPDATE gate_control SET high_water=? WHERE high_water<?', t, t);
    return t;
  }

  function authorized(c, t) {
    if (t === null || t >= c.expiresAt) return false;
    try { return authorize(c) === true; } catch { return false; }
  }

  // Do not evict another process's live reservation at startup. The send CAS
  // below cannot succeed once recovery releases an expired reservation. No
  // receipt lookup exists for this route: unknown goes straight to attention.
  function recoverAt(t) {
    return write(`UPDATE gate_attempt SET
      state=CASE state WHEN 'reserved' THEN 'released' WHEN 'metered' THEN 'settled' ELSE 'unknown' END,
      reason=CASE state WHEN 'reserved' THEN 'unsent' WHEN 'metered' THEN 'recovered' ELSE 'NEEDS_ATTENTION' END
      WHERE seq IN (SELECT seq FROM gate_attempt WHERE state='metered'
        OR (state IN ('reserved','possible') AND deadline<=?) ORDER BY seq LIMIT 32)`, t);
  }
  const recover = () => atomic(() => recoverAt(clock()));
  atomic(() => { db.exec(schema); recoverAt(clock()); });

  // Task/root limits span all windows. Concurrency always includes older
  // in-flight and unresolved requests, even after a window changes.
  function budget(scopes, bucket, worst) {
    for (const [name, value] of Object.entries(scopes)) {
      const where = name === 'shared' ? '1' : `${name}=?`;
      const args = name === 'shared' ? [] : [value];
      const windowed = name !== 'task' && name !== 'root';
      const used = get(`SELECT count(*) AS n,
        coalesce(sum(CASE WHEN state='settled' THEN actual ELSE worst END),0) AS cost
        FROM gate_attempt WHERE ${where} AND state!='released' ${windowed ? 'AND bucket=?' : ''}`,
      ...args, ...(windowed ? [bucket] : []));
      if (used.n >= p[`${name}Attempts`] || used.cost + worst > p[`${name}Budget`]) return `${name}-budget`;
      const cap = name === 'task' ? 1 : name === 'shared' ? p.concurrency : p[`${name}Concurrency`];
      const { n } = get(`SELECT count(*) AS n FROM gate_attempt WHERE ${where}
        AND state IN ('reserved','possible','unknown')`, ...args);
      if (n >= cap) return `${name}-concurrency`;
    }
  }

  const rootStart = root => get('SELECT opened,world FROM gate_attempt WHERE root=? ORDER BY seq LIMIT 1', root);

  function reserve(c, r) {
    const t = clock();
    if (!enabled()) return fail('disabled');
    if (!authorized(c, t)) return fail('unauthorized');
    recoverAt(t);
    const task = hash(c.turnId), root = hash(c.rootEventId);
    const world = hash(c.worldInstanceId), persona = hash(c.personaId);
    const prior = get('SELECT digest FROM gate_attempt WHERE task=? AND request_key=?', task, r.key);
    if (prior) return fail(prior.digest === r.digest ? 'duplicate' : 'key-conflict');
    const last = get('SELECT * FROM gate_attempt WHERE task=? ORDER BY seq DESC LIMIT 1', task);
    if (last && (last.root !== root || last.world !== world || last.persona !== persona)) return fail('task-conflict');
    const first = rootStart(root);
    const rootEnd = (first?.opened ?? t) + p.rootMs;
    if ((first && first.world !== world) || !count(rootEnd) || t >= rootEnd) return fail('root-invalid');
    const usage = get(`SELECT count(*) AS n, coalesce(max(round),0) AS latest,
      count(*) FILTER (WHERE round=?) AS inRound FROM gate_attempt
      WHERE task=? AND kind=? AND state!='released'`, r.round, task, r.kind);
    if (usage.n >= p[`${r.kind}Attempts`]) return fail('attempt-limit');
    if (r.kind === 'text' && (r.round < usage.latest || r.round > usage.latest + 1 ||
        usage.inRound >= p.perRound)) return fail('round-limit');
    const bucket = Math.floor(t / p.windowMs);
    const reason = budget({ task, root, persona, world, shared: true }, bucket, r.worst);
    if (reason) return fail(reason);
    const attemptId = randomUUID();
    const deadline = Math.min(c.expiresAt, rootEnd, t + p.timeoutMs);
    write('UPDATE gate_control SET policy=? WHERE policy IS NULL', fingerprint);
    write(`INSERT INTO gate_attempt(id,task,root,persona,world,binding,request_key,digest,kind,round,
      ordinal,opened,bucket,deadline,input_units,output_cap,worst,state)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'reserved')`,
    attemptId, task, root, persona, world, binding(c), r.key, r.digest, r.kind, r.round,
    (last?.ordinal ?? 0) + 1, t, bucket, deadline, r.input, r.maxOutputUnits, r.worst);
    return { attemptId, deadline, bucket };
  }

  function markPossible(c, { attemptId, deadline, bucket }) {
    const t = clock();
    if (!enabled() || !authorized(c, t) || t >= deadline || Math.floor(t / p.windowMs) !== bucket) {
      write(`UPDATE gate_attempt SET state='released', reason='unsent' WHERE id=? AND state='reserved'`, attemptId);
      return false;
    }
    return write(`UPDATE gate_attempt SET state='possible' WHERE id=? AND state='reserved'`, attemptId) === 1;
  }

  function freeze(attemptId, breach = false) {
    return atomic(() => {
      if (breach) write('UPDATE gate_control SET quarantined=1');
      write(`UPDATE gate_attempt SET state='unknown',reason=? WHERE id=? AND state IN ('possible','unknown')`,
        breach ? 'meter-violation' : 'NEEDS_ATTENTION', attemptId);
      return fail(breach ? 'meter-violation' : 'unknown');
    });
  }

  function latest(task, kind) {
    return get('SELECT * FROM gate_attempt WHERE task=? AND kind=? ORDER BY seq DESC LIMIT 1', task, kind);
  }

  function valid(ctx) {
    try {
      const c = context(ctx), attemptId = ctx?.attemptId;
      if (!p || !c || !id(attemptId)) return false;
      const check = () => {
        const row = latest(hash(c.turnId), 'text');
        if (row?.id !== attemptId || row.binding !== binding(c) || row.state !== 'settled' ||
            !row.eligible || !enabled()) return false;
        const t = clock();
        return authorized(c, t) && t < rootStart(row.root).opened + p.rootMs;
      };
      // I05 and the fact owner's write fence can share their transaction.
      return db.isTransaction ? check() : atomic(check);
    } catch { return false; }
  }

  function receipt(c, r, a, response, timedOut) {
    const { attemptId, deadline } = a;
    const units = response?.outputUnits;
    const live = p === penguinPolicy;
    if (live && !get('SELECT 1 FROM gate_handoff WHERE id=?',attemptId)) return freeze(attemptId,true);
    const input = live ? response?.inputUnits : r.input;
    const allowed = live ? ['value','outputUnits','inputUnits'] : ['value','outputUnits'];
    if (!count(input) || input>r.input || (live && !input)) return freeze(attemptId,true);
    if (!count(units) || units > r.maxOutputUnits || !Object.hasOwn(response, 'value') ||
        Object.keys(response).some(k => !allowed.includes(k))) return freeze(attemptId, true);
    // Charge the undiscounted input rate even on cache hits.
    const actual = live ? micro(input,p.inputPrice)+micro(units,p.outputPrice) : r.base + units * p.outputPrice;
    // Commit the meter first. A crash from here on can never turn a known
    // bill into a retry, and recovery does not confer dispatch authority.
    const metered = atomic(() => write(`UPDATE gate_attempt SET state='metered',input_units=?,output_units=?,actual=?
      WHERE id=? AND state IN ('possible','unknown')`, input, units, actual, attemptId));
    if (!metered) return fail('duplicate');
    return atomic(() => {
      const t = clock();
      const current = !timedOut && authorized(c, t) && t < deadline && enabled() &&
        latest(hash(c.turnId), r.kind)?.id === attemptId;
      // Another worker may already have settled this exact meter in recovery.
      write(`UPDATE gate_attempt SET state='settled',eligible=?,reason=?
        WHERE id=? AND state IN ('metered','settled')`, current ? 1 : 0, current ? null : 'stale', attemptId);
      return current ? { ok: true, attemptId, value: response.value } : fail('stale');
    });
  }

  async function run(ctx, request, send) {
    if (!p) return fail('disabled');
    try {
      const c = context(ctx), r = measure(p, request);
      if (!c || !r || typeof send !== 'function') return fail('invalid');
      const a = atomic(() => reserve(c, r));
      if (!a.attemptId) return a;
      if (!atomic(() => markPossible(c, a))) return fail('stale');
      const { attemptId, deadline } = a;
      const controller = new AbortController();
      // The commit itself may have stalled or raced revocation. Only this
      // invocation knows it has not yet called send; recovery never assumes so.
      const t = now();
      if (!count(t) || t < control().high_water || t >= deadline || Math.floor(t / p.windowMs) !== a.bucket ||
          !enabled() || !authorized(c, t)) {
        atomic(() => write(`UPDATE gate_attempt SET state='released',reason='unsent'
          WHERE id=? AND state='possible'`, attemptId));
        return fail('stale');
      }
      const remaining = deadline - t;
      let timer, timedOut = false;
      const timeout = new Promise(resolve => {
        timer = setTimeout(() => {
          timedOut = true;
          try { resolve(freeze(attemptId)); } catch { resolve(fail('storage')); }
          controller.abort();
        }, remaining);
      });
      // No lock across send. Keep a handler for a trustworthy late meter even
      // if the substitute ignores cancellation and the caller already returned.
      // SDK initialization can outlive a lease. The live worker asks the
      // same gate again with the size of the final serialized API body.
      const permit = bytes => atomic(()=>{
        const edge=clock();
        if (p!==penguinPolicy || !count(bytes) || !bytes || bytes>131072 || !enabled() ||
            !authorized(c,edge) || edge>=deadline || Math.floor(edge/p.windowMs)!==a.bucket) return false;
        return write(`INSERT OR IGNORE INTO gate_handoff SELECT id,?,? FROM gate_attempt
          WHERE id=? AND binding=? AND state='possible'`,bytes,edge,attemptId,binding(c))===1;
      });
      const submit = async () => {
        let response;
        try {
          // Authorization can itself block on another writer. Re-sample at the
          // synchronous hand-off; neither expiry nor window rollover is billable here.
          const sentAt = now();
          if (!count(sentAt) || sentAt < t || sentAt >= deadline || Math.floor(sentAt / p.windowMs) !== a.bucket) {
            atomic(() => write(`UPDATE gate_attempt SET state='released',reason='unsent'
              WHERE id=? AND state='possible'`, attemptId));
            return fail('stale');
          }
          response = await send(Object.freeze({ attemptId, wire: r.wire, kind: r.kind,
            submitBefore: Math.min(deadline, (a.bucket+1)*p.windowMs),
            signal: controller.signal, deadline, route: p.route, maxRetries: 0, fallback: false,
            maxOutputUnits: r.maxOutputUnits, includesReasoning: true, ...(p===penguinPolicy && {permit}) }));
        } catch (error) {
          if (p===penguinPolicy && error?.unsent===true && atomic(()=>write(`UPDATE gate_attempt
            SET state='released',reason='unsent' WHERE id=? AND state='possible'
            AND NOT EXISTS(SELECT 1 FROM gate_handoff WHERE id=?)`,attemptId,attemptId))) return fail('disabled');
          return freeze(attemptId);
        }
        return receipt(c, r, a, response, timedOut);
      };
      try { return await Promise.race([submit(), timeout]); }
      finally { clearTimeout(timer); }
    } catch { return fail('storage'); }
  }

  function stats() {
    return { ...get(`SELECT count(*) FILTER(WHERE state!='released') AS attempts,
      count(*) FILTER(WHERE state='released') AS released,
      count(*) FILTER(WHERE state='possible') AS possible,
      count(*) FILTER(WHERE state='unknown') AS unknown,
      count(*) FILTER(WHERE state IN ('possible','reserved','unknown')) AS active,
      count(*) FILTER(WHERE state IN ('metered','settled')) AS confirmed,
      count(*) FILTER(WHERE state='settled') AS settled,
      coalesce(sum(worst) FILTER(WHERE state NOT IN ('released','settled')),0) AS reserved,
      coalesce(sum(actual) FILTER(WHERE state='settled'),0) AS spent,
      (SELECT quarantined FROM gate_control) AS quarantined FROM gate_attempt`) };
  }

  return Object.freeze({ run, valid, stats, recover });
}
