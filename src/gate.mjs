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

export const legacyCallLimits = Object.freeze({
  toolCalls: 2, worldAgentToolCalls: 2, turnAttempts: 3, perRound: 1,
  rootAttempts: 6, rootTasks: 5, rootDepth: 3, rootFanout: 2,
  rootMs: 600_000, maxRetries: 0, publicOffers: 2,
});
export const m11CallLimits = Object.freeze({
  ...legacyCallLimits, toolCalls: 5, turnAttempts: 6, rootAttempts: 12,
});
export const penguinCallLimits = Object.freeze({
  ...legacyCallLimits, toolCalls: 12, turnAttempts: 13, rootAttempts: 26,
});
const callLimitKeys = Object.keys(legacyCallLimits);
export function resolveCallLimits(overrides = {}) {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides) ||
      Object.keys(overrides).some(k => !callLimitKeys.includes(k))) {
    throw Error("INVALID_CALL_LIMITS");
  }
  const limits = Object.freeze({ ...penguinCallLimits, ...overrides });
  for (const k of callLimitKeys) {
    const v = limits[k];
    if (k === "maxRetries" ? v !== 0 : (!Number.isSafeInteger(v) || v <= 0 || v > 2_147_483_647)) {
      throw Error("INVALID_CALL_LIMITS");
    }
  }
  if (limits.perRound !== 1 || limits.turnAttempts < limits.toolCalls + 1 || limits.rootAttempts < limits.turnAttempts) {
    throw Error("INVALID_CALL_LIMITS");
  }
  if (callLimitKeys.every(k => limits[k] === penguinCallLimits[k])) return penguinCallLimits;
  if (callLimitKeys.every(k => limits[k] === m11CallLimits[k])) return m11CallLimits;
  if (callLimitKeys.every(k => limits[k] === legacyCallLimits[k])) return legacyCallLimits;
  return limits;
}

// I04. Shared limits and legacy DeepSeek V4 Flash rate, micro-USD. Rates in
// millionths of a dollar per million tokens. The legacy solo example retains
// full-window pricing. Only the metered town has two-stage admission.
const penguinBasePolicy = Object.freeze({
  ...fixturePolicy, route:'penguin', version:'v4-flash-1', inputPrice:142857, outputPrice:285714, fixedFee:0,
  textBytes:98304, outputUnits:2048, embeddingAttempts:0, fragments:0, rounds:3, perRound:1,
  taskAttempts:3, taskBudget:450000, rootBudget:900000,
  personaAttempts:60, worldAttempts:60, sharedAttempts:60,
  personaBudget:1000000, worldBudget:1000000, sharedBudget:1000000,
  concurrency:1, personaConcurrency:1, worldConcurrency:1, rootConcurrency:1,
});
const penguinPolicies = new WeakMap();
export function createPenguinPolicy(overrides = penguinCallLimits) {
  const limits = resolveCallLimits(overrides);
  const poolBudget = Math.max(1000000, limits.rootAttempts * 150000);
  const policy = Object.freeze({
    ...penguinBasePolicy,
    rounds: limits.turnAttempts,
    perRound: limits.perRound,
    textAttempts: limits.turnAttempts,
    taskAttempts: limits.turnAttempts,
    rootAttempts: limits.rootAttempts,
    rootMs: limits.rootMs,
    maxRetries: limits.maxRetries,
    taskBudget: Math.max(450000, limits.turnAttempts * 150000),
    rootBudget: Math.max(900000, limits.rootAttempts * 150000),
    personaBudget: poolBudget,
    worldBudget: poolBudget,
    sharedBudget: poolBudget,
  });
  penguinPolicies.set(policy, limits);
  return policy;
}
export const legacyPenguinPolicy = createPenguinPolicy(legacyCallLimits);
export const m11PenguinPolicy = createPenguinPolicy(m11CallLimits);
export const penguinPolicy = createPenguinPolicy(penguinCallLimits);
export const isPenguinPolicy = policy => penguinPolicies.has(policy);
export function callLimitsOf(policy = penguinPolicy) {
  const registered = penguinPolicies.get(policy);
  if (registered) return registered;
  const toolCalls = legacyCallLimits.toolCalls;
  const turnAttempts = Math.max(toolCalls + 1, Number.isSafeInteger(policy?.textAttempts) && policy.textAttempts > 0 ? policy.textAttempts : legacyCallLimits.turnAttempts);
  const rootAttempts = Math.max(turnAttempts, Number.isSafeInteger(policy?.rootAttempts) && policy.rootAttempts > 0 ? policy.rootAttempts : legacyCallLimits.rootAttempts);
  const rootMs = Number.isSafeInteger(policy?.rootMs) && policy.rootMs > 0 ? policy.rootMs : legacyCallLimits.rootMs;
  return Object.freeze({
    ...legacyCallLimits,
    turnAttempts,
    perRound: 1,
    rootAttempts,
    rootMs,
    maxRetries: 0,
  });
}
const micro = (tokens,price) => Math.ceil(tokens * price / 1000000);
const contextWindow=1_000_000;
// Text-only SDK requests. Charge one input unit per UTF-8 byte, including
// tool definitions and history, plus the same framing allowance used for
// context admission. Never use an average characters/token estimate.
const framing=1024;
export function fitsPenguinInput(bytes,window=contextWindow) {
  return Number.isSafeInteger(bytes) && bytes>0 && bytes<=131072 && bytes+framing+penguinPolicy.outputUnits<=window;
}
export const penguinReservation=micro(contextWindow,penguinPolicy.inputPrice)+micro(penguinPolicy.outputUnits,penguinPolicy.outputPrice);
// Model prices come exclusively from the trusted project catalog. Retain the
// persisted policy fingerprint and all shared limits across route changes.
export function modelReservation(model,input=model?.contextWindow) {
  if (!model || typeof model.provider!=='string' || typeof model.modelId!=='string' ||
      !/^[a-zA-Z0-9_.-]{1,100}$/.test(model.provider) || !/^[a-zA-Z0-9_./:-]{1,200}$/.test(model.modelId) ||
      model.id!==`${model.provider}/${model.modelId}` || !Number.isSafeInteger(model.contextWindow) ||
      model.contextWindow<=penguinPolicy.outputUnits || ![model.inputPrice,model.outputPrice].every(n=>
        Number.isSafeInteger(n) && n>=0 && Number.isSafeInteger(n*model.contextWindow))) return;
  if (!count(input) || input>model.contextWindow) return;
  return micro(input,model.inputPrice)+micro(penguinPolicy.outputUnits,model.outputPrice);
}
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
  if (isPenguinPolicy(policy)) return policy;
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
function measure(p, request, model, dynamic) {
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
  if (isPenguinPolicy(p)) {
    if (!text) return;
    const units=dynamic ? input+framing : model?.contextWindow??contextWindow;
    const worst=model ? modelReservation(model,units) : penguinReservation;
    if (worst===undefined || !fitsPenguinInput(input,model?.contextWindow)) return;
    return {kind,wire,round,key:hash(key),digest:hash(kind,round,wire,model),model,
      input:units,maxOutputUnits:p.outputUnits,worst};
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
    diag_code TEXT,
    UNIQUE(task,request_key)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS gate_model(id TEXT PRIMARY KEY REFERENCES gate_attempt(id),
    model TEXT NOT NULL,contextWindow INTEGER NOT NULL,inputPrice INTEGER NOT NULL,outputPrice INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS gate_handoff(id TEXT PRIMARY KEY REFERENCES gate_attempt(id),
    bytes INTEGER NOT NULL, submittedAt INTEGER NOT NULL) STRICT;
  CREATE INDEX IF NOT EXISTS gate_root ON gate_attempt(root);
  CREATE INDEX IF NOT EXISTS gate_persona ON gate_attempt(persona,bucket);
  CREATE INDEX IF NOT EXISTS gate_world ON gate_attempt(world,bucket);
  CREATE INDEX IF NOT EXISTS gate_window ON gate_attempt(bucket);
  CREATE INDEX IF NOT EXISTS gate_pending ON gate_attempt(state,deadline);
`;

export function createGate({ db, tx, now, authorize, policy, admit, accepted, selectModel, spendingLimits, recordQuote }) {
  const p = checkedPolicy(policy);
  const livePolicy = isPenguinPolicy(p);
  const custom = livePolicy && typeof spendingLimits==='function' && typeof admit==='function';
  const dynamic=custom && typeof selectModel==='function';
  const penguinFingerprint = hash(...Object.keys(fixturePolicy).map(k => legacyPenguinPolicy[k]));
  const fingerprint = p && (livePolicy ? penguinFingerprint : hash(...Object.keys(fixturePolicy).map(k => p[k])));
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
    // Only this Penguin adapter has a durable, mandatory handoff. Legacy
    // rows and any attempt that obtained a permit remain conservative.
    const unsent=`(state='reserved' OR (? AND state='possible' AND reason='awaiting-permit'
      AND NOT EXISTS (SELECT 1 FROM gate_handoff WHERE id=gate_attempt.id)))`;
    return write(`UPDATE gate_attempt SET
      state=CASE WHEN ${unsent} THEN 'released' WHEN state='metered' THEN 'settled' ELSE 'unknown' END,
      reason=CASE WHEN ${unsent} THEN 'unsent' WHEN state='metered' THEN 'recovered'
        WHEN state='possible' AND EXISTS(SELECT 1 FROM gate_model m WHERE m.id=gate_attempt.id
          AND gate_attempt.input_units<m.contextWindow) THEN 'unverified-handoff' ELSE 'NEEDS_ATTENTION' END
      WHERE seq IN (SELECT seq FROM gate_attempt WHERE state='metered'
        OR (state IN ('reserved','possible') AND deadline<=?) ORDER BY seq LIMIT 32)`,
      +livePolicy,+livePolicy,t);
  }
  const recover = () => atomic(() => recoverAt(clock()));
  // Schema installation can join the host's synchronous boot transaction.
  // Reservations, submissions and settlement still require their own commit.
  const DIAG_CODES = new Set([
    'unavailable', 'expired', 'aborted', 'protocol', 'meter',
    'transport', 'rate_limited', 'invalid_request', 'auth_error',
  ]);
  function safeDiagCode(errorOrCode) {
    const raw = typeof errorOrCode === 'string'
      ? errorOrCode
      : errorOrCode?.diagCode ?? errorOrCode?.code;
    if (typeof raw !== 'string') return null;
    if (DIAG_CODES.has(raw)) return raw;
    if (raw.startsWith('PENGUIN_')) {
      const lower = raw.slice(8).toLowerCase();
      if (DIAG_CODES.has(lower)) return lower;
    }
    return null;
  }
  const install = () => {
    db.exec(schema);
    if (!db.prepare('PRAGMA table_info(gate_attempt)').all().some(col => col.name === 'diag_code')) {
      db.exec('ALTER TABLE gate_attempt ADD COLUMN diag_code TEXT');
    }
    recoverAt(clock());
  };
  if (db.isTransaction) install(); else atomic(install);

  // A terminal, metering-unknown handoff keeps its entire charge and attempt
  // count. Only independent roots may use the free execution slot. Legacy
  // ambiguity and meter violations still fail closed, as does any live lease.
  const isolated=`(state='unknown' AND reason IS 'NEEDS_ATTENTION' AND eligible=0 AND actual IS NULL
    AND EXISTS(SELECT 1 FROM gate_handoff h JOIN gate_model m USING(id) WHERE h.id=gate_attempt.id))`;
  function budget(scopes, bucket, worst, c, except='') {
    // The town replaces the legacy fixed dollar ceilings under this same
    // transaction. Keep task/root attempt limits, concurrency and the original
    // policy fingerprint so old receipts stay valid after an upgrade.
    const limits = custom ? spendingLimits(c) : null;
    if (custom && (!limits || !['sharedAttempts','sharedBudget','taskBudget'].every(k=>limits[k]===null || count(limits[k])))) return 'disabled';
    for (const [name, value] of Object.entries(scopes)) {
      const where = name === 'shared' ? 'id!=?' : `id!=? AND ${name}=?`;
      const args = name === 'shared' ? [except] : [except,value];
      const windowed = name !== 'task' && name !== 'root';
      const used = get(`SELECT count(*) AS n,
        coalesce(sum(CASE WHEN state='settled' THEN actual ELSE worst END),0) AS cost
        FROM gate_attempt WHERE ${where} AND state!='released' ${windowed ? 'AND bucket=?' : ''}`,
      ...args, ...(windowed ? [bucket] : []));
      const attempts = !custom || name==='task' || name==='root' ? p[`${name}Attempts`] :
        name==='shared' ? limits.sharedAttempts : null;
      const amount = custom ? limits[`${name}Budget`]??null : p[`${name}Budget`];
      if ((attempts!==null && used.n>=attempts) || !count(used.cost+worst) ||
          (amount!==null && used.cost+worst>amount)) return `${name}-budget`;
      const cap = name === 'task' ? 1 : name === 'shared' ? p.concurrency : p[`${name}Concurrency`];
      const { n } = get(`SELECT count(*) AS n FROM gate_attempt WHERE ${where}
        AND state IN ('reserved','possible','unknown') ${custom && windowed?`AND NOT ${isolated}`:''}`, ...args);
      if (n >= cap) return `${name}-concurrency`;
    }
  }

  const rootStart = root => get('SELECT opened,world FROM gate_attempt WHERE root=? ORDER BY seq LIMIT 1', root);

  function checkSpend(c,r,t,bucket,attemptId,worst,resize=false) {
    const task=hash(c.turnId),root=hash(c.rootEventId);
    const scopes={task,root,persona:hash(c.personaId),world:hash(c.worldInstanceId),shared:true};
    const except=resize?attemptId:'';
    let reason=budget(scopes,bucket,worst,c,except);
    if (!reason && admit && admit(c,{attemptId,bucket,worst,resize})!==true) reason='local-budget';
    if (dynamic && recordQuote && (!reason || reason.endsWith('-budget'))) {
      const prior=get(`SELECT coalesce(sum(CASE WHEN state='settled' THEN actual ELSE worst END),0) amount
        FROM gate_attempt WHERE task=? AND id!=? AND state!='released'`,task,except);
      recordQuote(c,{at:t,model:r.model.id,amount:worst,taskUsed:prior.amount,denied:!!reason});
    }
    return reason;
  }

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
    const attemptId = randomUUID();
    const reason=checkSpend(c,r,t,bucket,attemptId,r.worst);
    if (reason) return fail(reason);
    const deadline = Math.min(c.expiresAt, rootEnd, t + p.timeoutMs);
    write('UPDATE gate_control SET policy=? WHERE policy IS NULL', fingerprint);
    write(`INSERT INTO gate_attempt(id,task,root,persona,world,binding,request_key,digest,kind,round,
      ordinal,opened,bucket,deadline,input_units,output_cap,worst,state)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'reserved')`,
    attemptId, task, root, persona, world, binding(c), r.key, r.digest, r.kind, r.round,
    (last?.ordinal ?? 0) + 1, t, bucket, deadline, r.input, r.maxOutputUnits, r.worst);
    if (r.model) write('INSERT INTO gate_model VALUES(?,?,?,?,?)',attemptId,r.model.id,r.model.contextWindow,r.model.inputPrice,r.model.outputPrice);
    return { attemptId, deadline, bucket };
  }

  function markPossible(c, { attemptId, deadline, bucket }) {
    const t = clock();
    if (!enabled() || !authorized(c, t) || t >= deadline || Math.floor(t / p.windowMs) !== bucket) {
      write(`UPDATE gate_attempt SET state='released', reason='unsent' WHERE id=? AND state='reserved'`, attemptId);
      return false;
    }
    return write(`UPDATE gate_attempt SET state='possible',reason=? WHERE id=? AND state='reserved'`,
      livePolicy?'awaiting-permit':null,attemptId) === 1;
  }

  function liveMeterBreach(error,attemptId) {
    return livePolicy && error?.code==='PENGUIN_METER' && get('SELECT 1 FROM gate_handoff WHERE id=?',attemptId);
  }

  function freeze(attemptId, breach = false, diagCode = null) {
    // Persist the violation and the circuit breaker independently. Either
    // surviving write must stop new work, even after process death. Recovery
    // cannot classify a crashed dynamic handoff as an ordinary transport loss.
    const safeDiag = safeDiagCode(diagCode);
    try {
      atomic(() => {
        const route=breach && dynamic && get('SELECT contextWindow,inputPrice,outputPrice FROM gate_model WHERE id=?',attemptId);
        const exposure=route ? micro(route.contextWindow,route.inputPrice)+micro(p.outputUnits,route.outputPrice) : 0;
        write(`UPDATE gate_attempt SET state='unknown',reason=?,worst=max(worst,?),
          diag_code=coalesce(?,diag_code)
          WHERE id=? AND state IN ('possible','unknown') AND reason IS NOT 'meter-violation'`,
          breach ? 'meter-violation' : 'NEEDS_ATTENTION', exposure, safeDiag, attemptId);
      });
    } finally {
      if (breach) atomic(()=>write('UPDATE gate_control SET quarantined=1'));
    }
    return fail(breach ? 'meter-violation' : 'unknown');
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
    const live = livePolicy;
    if (live && !get('SELECT 1 FROM gate_handoff WHERE id=?',attemptId)) return freeze(attemptId,true);
    const input = live ? response?.inputUnits : r.input;
    const allowed = live ? ['value','outputUnits','inputUnits'] : ['value','outputUnits'];
    if (!count(input) || input>r.input || (live && !input)) return freeze(attemptId,true);
    if (!count(units) || units > r.maxOutputUnits || !Object.hasOwn(response, 'value') ||
        Object.keys(response).some(k => !allowed.includes(k))) return freeze(attemptId, true);
    // Charge the undiscounted input rate even on cache hits.
    const rate=r.model??p;
    const actual = live ? micro(input,rate.inputPrice)+micro(units,rate.outputPrice) : r.base + units * p.outputPrice;
    // Commit the meter first. A crash from here on can never turn a known
    // bill into a retry, and recovery does not confer dispatch authority.
    const metered = atomic(() => write(`UPDATE gate_attempt SET state='metered',input_units=?,output_units=?,actual=?
      WHERE id=? AND state IN ('possible','unknown')`, input, units, actual, attemptId));
    if (!metered) return fail('duplicate');
    return atomic(() => {
      const t = clock();
      const current = !timedOut && authorized(c, t) && t < deadline && enabled() &&
        latest(hash(c.turnId), r.kind)?.id === attemptId;
      const incomplete = live && response.value === null;
      const reason = !current ? 'stale' : incomplete ? 'incomplete' : null;
      // Another worker may already have settled this exact meter in recovery.
      write(`UPDATE gate_attempt SET state='settled',eligible=?,reason=?
        WHERE id=? AND state IN ('metered','settled')`, reason ? 0 : 1, reason, attemptId);
      if (current && r.round===1) accepted?.(c);
      return reason ? fail(reason) : { ok: true, attemptId, value: response.value };
    });
  }

  async function run(ctx, request, send) {
    if (!p) return fail('disabled');
    try {
      const c = context(ctx);
      const model = c && livePolicy && selectModel ? selectModel(c) : undefined;
      if (selectModel && !model) return fail('disabled');
      const r = measure(p, request, model,dynamic);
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
      // The database is authoritative across startup failures, deadline
      // races, cancellation and transport errors. A late permit can only
      // claim a still-possible row. No exception flag can undo a handoff.
      const interrupted=(diagCode=null)=>{
        const unsent=livePolicy && atomic(()=>write(`UPDATE gate_attempt SET state='released',reason='unsent'
          WHERE id=? AND state='possible' AND reason='awaiting-permit'
          AND NOT EXISTS(SELECT 1 FROM gate_handoff WHERE id=?)`,attemptId,attemptId));
        return unsent?fail('disabled'):freeze(attemptId,false,diagCode);
      };
      let timer, timedOut = false;
      const timeout = new Promise(resolve => {
        timer = setTimeout(() => {
          timedOut = true;
          try { resolve(interrupted('expired')); } catch { resolve(fail('storage')); }
          controller.abort();
        }, remaining);
      });
      // No lock across send. Keep a handler for a trustworthy late meter even
      // if the substitute ignores cancellation and the caller already returned.
      // SDK initialization can outlive a lease. The live worker asks the
      // same gate again with the size of the final serialized API body.
      let refusal;
      const authorizeBody = bytes => atomic(()=>{
        const edge=clock();
        if (!livePolicy || refusal || (model && selectModel(c)!==model) || !fitsPenguinInput(bytes,model?.contextWindow) || !enabled() ||
            !authorized(c,edge) || edge>=deadline || Math.floor(edge/p.windowMs)!==a.bucket) return false;
        if (!get(`SELECT 1 FROM gate_attempt WHERE id=? AND binding=? AND state='possible'
          AND NOT EXISTS(SELECT 1 FROM gate_handoff WHERE id=?)`,attemptId,binding(c),attemptId)) return false;
        if (dynamic) {
          // SDK serialization can add bytes. Include the larger representation
          // and recheck every bucket excluding ONLY this provisional hold.
          const units=Math.max(r.input,bytes+framing),worst=modelReservation(model,units);
          const reason=checkSpend(c,r,edge,a.bucket,attemptId,worst,true);
          if (reason) {
            write(`UPDATE gate_attempt SET state='released',reason='unsent' WHERE id=? AND state='possible'`,attemptId);
            return {reason};
          }
          if (write(`UPDATE gate_attempt SET input_units=?,worst=? WHERE id=? AND state='possible'`,units,worst,attemptId)!==1)
            throw Error('STALE_RESERVATION');
        }
        if (write('INSERT INTO gate_handoff VALUES(?,?,?)',attemptId,bytes,edge)!==1) throw Error('STALE_HANDOFF');
        return {units:dynamic ? Math.max(r.input,bytes+framing) : r.input};
      });
      const permit = bytes => {
        const approval=authorizeBody(bytes);
        if (!approval) return false;
        if (approval.reason) {refusal=approval.reason;return false;}
        r.input=approval.units;
        return true;
      };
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
            maxOutputUnits: r.maxOutputUnits, includesReasoning: true, ...(livePolicy && {permit}), ...(model && {model}) }));
        } catch (error) {
          if (liveMeterBreach(error,attemptId)) return freeze(attemptId,true,'meter');
          return refusal?fail(refusal):interrupted(safeDiagCode(error));
        }
        if (refusal) return fail(refusal);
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
      count(*) FILTER(WHERE state IN ('possible','reserved','unknown') ${custom?`AND NOT ${isolated}`:''}) AS active,
      ${custom?`count(*) FILTER(WHERE state='unknown' AND NOT ${isolated}) AS blocking,`:''}
      count(*) FILTER(WHERE state IN ('metered','settled')) AS confirmed,
      count(*) FILTER(WHERE state='settled') AS settled,
      coalesce(sum(worst) FILTER(WHERE state NOT IN ('released','settled')),0) AS reserved,
      coalesce(sum(actual) FILTER(WHERE state='settled'),0) AS spent,
      (SELECT quarantined FROM gate_control) AS quarantined FROM gate_attempt`) };
  }

  // Upper bound for constructing the next persona request. Only reserve()
  // can admit it, including the price, deadline and concurrency checks.
  function remainingText(c,round) {
    const task=get(`SELECT count(*) n,count(*) FILTER(WHERE kind='text') texts
      FROM gate_attempt WHERE task=? AND state!='released'`,hash(c.turnId));
    const root=get(`SELECT count(*) n FROM gate_attempt WHERE root=? AND state!='released'`,hash(c.rootEventId));
    const bucket=Math.floor(now()/p.windowMs);
    const limits=custom?spendingLimits(c,bucket):p;
    let remaining=Math.min(p.rounds-round,p.textAttempts-task.texts,p.taskAttempts-task.n,p.rootAttempts-root.n,
      limits?.remainingCalls??Infinity);
    if (limits?.sharedAttempts!=null) {
      const shared=get(`SELECT count(*) n FROM gate_attempt WHERE bucket=? AND state!='released'`,bucket);
      remaining=Math.min(remaining,limits.sharedAttempts-shared.n);
    }
    if (!custom) {
      const used=get(`SELECT count(*) n FROM gate_attempt WHERE bucket=? AND persona=? AND state!='released'`,bucket,hash(c.personaId));
      const world=get(`SELECT count(*) n FROM gate_attempt WHERE bucket=? AND world=? AND state!='released'`,bucket,hash(c.worldInstanceId));
      remaining=Math.min(remaining,p.personaAttempts-used.n,p.worldAttempts-world.n);
    }
    return remaining;
  }
  return Object.freeze({ run, valid, stats, recover, remainingText });
}
