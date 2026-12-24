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

// The host serializes decisions with BEGIN IMMEDIATE, including across
// processes. Refuse a dummy transaction, or sending inside an outer one.
function atomicWrite(db, tx, fn) {
  if (db.isTransaction) throw new Error('gate requires its own transaction');
  const result = tx(() => {
    if (!db.isTransaction) throw new Error('gate requires atomic storage');
    return fn();
  });
  if (db.isTransaction || typeof result?.then === 'function') throw new Error('gate requires synchronous commit');
  return result;
}

export function createGate({ db, tx, now, worldInstanceId, authorize, policy, admit, accepted, selectModel, spendingLimits, recordQuote, appGate }) {
  const p = checkedPolicy(policy);
  const livePolicy = isPenguinPolicy(p);
  const custom = livePolicy && (!!appGate || (typeof spendingLimits==='function' && typeof admit==='function'));
  const dynamic=custom && typeof selectModel==='function';
  const penguinFingerprint = hash(...Object.keys(fixturePolicy).map(k => legacyPenguinPolicy[k]));
  const fingerprint = p && (livePolicy ? penguinFingerprint : hash(...Object.keys(fixturePolicy).map(k => p[k])));
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const write = (sql, ...args) => db.prepare(sql).run(...args).changes;
  const control = () => get('SELECT * FROM gate_control');
  const enabled = () => {
    const row = control();
    return p && (!row.app_required || !!appGate) && !row.quarantined && (!row.policy || row.policy === fingerprint);
  };

  const atomic = fn => atomicWrite(db,tx,fn);
  // Authorizers see the original lease. Accounting uses the writer's scope,
  // so a request cannot redirect its charges or split a world's concurrency.
  const billingWorld = c => appGate?.management ? null : worldInstanceId ?? c.worldInstanceId;

  function clock() {
    const t = now();
    if (!count(t) || t < control().high_water) return null;
    write('UPDATE gate_control SET high_water=? WHERE high_water<?', t, t);
    return t;
  }

  function authorized(c, t, attemptId) {
    if (t === null || t >= c.expiresAt) return false;
    try {
      if (appGate && !appGate.management && worldInstanceId!==undefined && worldInstanceId!==c.worldInstanceId) return false;
      return authorize(c) === true && (!attemptId || !appGate?.authorized || appGate.authorized(c,attemptId)===true);
    } catch { return false; }
  }

  // Do not evict another process's live reservation at startup. The send CAS
  // below cannot succeed once recovery releases an expired reservation. No
  // receipt lookup exists for this route: unknown goes straight to attention.
  let reconcileNeeded=false;
  function recoverAt(t) {
    // Only this Penguin adapter has a durable, mandatory handoff. Legacy
    // rows and any attempt that obtained a permit remain conservative.
    const unsent=`(state='reserved' OR (? AND state='possible' AND reason='awaiting-permit'
      AND NOT EXISTS (SELECT 1 FROM gate_handoff WHERE id=gate_attempt.id)))`;
    const changes=write(`UPDATE gate_attempt SET
      state=CASE WHEN ${unsent} THEN 'released' WHEN state='metered' THEN 'settled' ELSE 'unknown' END,
      reason=CASE WHEN ${unsent} THEN 'unsent' WHEN state='metered' THEN 'recovered'
        WHEN state='possible' AND EXISTS(SELECT 1 FROM gate_model m WHERE m.id=gate_attempt.id
          AND gate_attempt.input_units<m.contextWindow) THEN 'unverified-handoff' ELSE 'NEEDS_ATTENTION' END
      WHERE seq IN (SELECT seq FROM gate_attempt WHERE state='metered'
        OR (state IN ('reserved','possible') AND deadline<=?) ORDER BY seq LIMIT 32)`,
      +livePolicy,+livePolicy,t);
    if (changes) reconcileNeeded=true;
    return changes;
  }
  // The registry must only see committed local receipts. A failed projection
  // keeps its hold and is retried on recovery, even with no newly expired rows.
  function reconcile() {
    if (appGate && reconcileNeeded) {
      appGate.reconcile(db);
      reconcileNeeded=false;
    }
  }
  function project(attemptId) {
    try { appGate.finish(db,attemptId); }
    catch (error) { reconcileNeeded=true;throw error; }
  }
  const recover = () => {
    const changes=atomic(() => recoverAt(clock()));
    reconcile();
    return changes;
  };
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
    if (appGate) {
      // A standalone reopen must not silently fall back to a world-local cap.
      if (!Object.hasOwn(control(),'app_required')) db.exec('ALTER TABLE gate_control ADD COLUMN app_required INTEGER NOT NULL DEFAULT 0');
      write('UPDATE gate_control SET app_required=1 WHERE app_required=0');
    }
    recoverAt(clock());
  };
  if (db.isTransaction) install(); // town reconciles after its boot transaction and residence sync
  else {
    atomic(install);
    appGate?.reconcile(db);
    reconcileNeeded=false;
  }

  // A terminal, metering-unknown handoff keeps its entire charge and attempt
  // count. Only independent roots may use the free execution slot. Legacy
  // ambiguity and meter violations still fail closed, as does any live lease.
  const isolated=`(state='unknown' AND reason IS 'NEEDS_ATTENTION' AND eligible=0 AND actual IS NULL
    AND EXISTS(SELECT 1 FROM gate_handoff h JOIN gate_model m USING(id) WHERE h.id=gate_attempt.id))`;
  function budget(scopes, bucket, worst, c, except='') {
    // The town replaces the legacy fixed dollar ceilings under this same
    // transaction. Keep task/root attempt limits, concurrency and the original
    // policy fingerprint so old receipts stay valid after an upgrade.
    const limits = custom && !appGate ? spendingLimits(c) : null;
    if (custom && !appGate && (!limits || !['sharedAttempts','sharedBudget','taskBudget'].every(k=>limits[k]===null || count(limits[k])))) return 'disabled';
    for (const [name, value] of Object.entries(scopes)) {
      const where = name === 'shared' ? 'id!=?' : `id!=? AND ${name}=?`;
      const args = name === 'shared' ? [except] : [except,value];
      const windowed = name !== 'task' && name !== 'root';
      // With an application ledger only task/root counts and concurrency
      // are local. Daily persona, world and shared ceilings are legacy policy.
      if (!appGate || !windowed) {
        const used = get(`SELECT count(*) AS n,
          coalesce(sum(CASE WHEN state='settled' THEN actual ELSE worst END),0) AS cost
          FROM gate_attempt WHERE ${where} AND state!='released' ${windowed ? 'AND bucket=?' : ''}`,
        ...args, ...(windowed ? [bucket] : []));
        const attempts = !custom || !windowed ? p[`${name}Attempts`] : name==='shared' ? limits.sharedAttempts : null;
        const amount = appGate ? null : custom ? limits[`${name}Budget`]??null : p[`${name}Budget`];
        if ((attempts!==null && used.n>=attempts) || !count(used.cost+worst) ||
            (amount!==null && used.cost+worst>amount)) return `${name}-budget`;
      }
      const cap = name === 'task' ? 1 : name === 'shared' ? p.concurrency : p[`${name}Concurrency`];
      const { n } = get(`SELECT count(*) AS n FROM gate_attempt WHERE ${where}
        AND state IN ('reserved','possible','unknown') ${custom && windowed?`AND NOT ${isolated}`:''}`, ...args);
      if (n >= cap) return `${name}-concurrency`;
    }
  }

  const rootStart = root => get('SELECT opened,world FROM gate_attempt WHERE root=? ORDER BY seq LIMIT 1', root);

  function checkSpend(c,r,t,bucket,attemptId,worst,resize=false) {
    const task=hash(c.turnId),root=hash(c.rootEventId);
    const scopes={task,root,persona:hash(c.personaId),world:hash(billingWorld(c)),shared:true};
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
    const world = hash(billingWorld(c)), persona = hash(c.personaId);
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
    return { attemptId, deadline, bucket, worldInstanceId:billingWorld(c) };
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
        return authorized(c, t, attemptId) && t < rootStart(row.root).opened + p.rootMs;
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
      const current = !timedOut && authorized(c, t, attemptId) && t < deadline && enabled() &&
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
    let held, started=false;
    if (!p) return fail('disabled');
    try {
      const c = context(ctx);
      const model = c && livePolicy && selectModel ? selectModel(c) : undefined;
      if (selectModel && !model) return fail('disabled');
      const r = measure(p, request, model,dynamic);
      if (!c || !r || typeof send !== 'function') return fail('invalid');
      const a = atomic(() => reserve(c, r));
      if (appGate) held=a.attemptId;
      reconcile();
      if (!a.attemptId) return a;
      if (appGate && appGate.reserve(c,a,r.key,r.worst)!==true) return fail('shared-budget');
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
        // SDK serialization can add bytes. Recheck the actual quote and
        // current application policy, excluding only this provisional hold.
        const units=dynamic ? Math.max(r.input,bytes+framing) : r.input;
        const worst=dynamic ? modelReservation(model,units) : r.worst;
        if (!count(worst)) return false;
        const reason=(dynamic && checkSpend(c,r,edge,a.bucket,attemptId,worst,true)) ||
          (appGate && appGate.reserve(c,a,r.key,worst,true)!==true && 'shared-budget');
        if (reason) {
          write(`UPDATE gate_attempt SET state='released',reason='unsent' WHERE id=? AND state='possible'`,attemptId);
          return {reason};
        }
        if (dynamic && write(`UPDATE gate_attempt SET input_units=?,worst=? WHERE id=? AND state='possible'`,units,worst,attemptId)!==1)
          throw Error('STALE_RESERVATION');
        if (write('INSERT INTO gate_handoff VALUES(?,?,?)',attemptId,bytes,edge)!==1) throw Error('STALE_HANDOFF');
        return {units};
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
          // A synthetic adapter has no separate worker permit. Its call is
          // the handoff, so the same revision and ownership CAS is due now.
          if (!livePolicy && appGate && appGate.reserve(c,a,r.key,r.worst,true)!==true) return fail('shared-budget');
          started=true;
          response = await send(Object.freeze({ attemptId, wire: r.wire, kind: r.kind,
            submitBefore: Math.min(deadline, (a.bucket+1)*p.windowMs),
            signal: controller.signal, deadline, route: p.route, maxRetries: 0, fallback: false,
            maxOutputUnits: r.maxOutputUnits, includesReasoning: true, ...(livePolicy && {permit}), ...(model && {model}) }));
        } catch (error) {
          if (!started) return fail('storage');
          if (liveMeterBreach(error,attemptId)) return freeze(attemptId,true,'meter');
          return refusal?fail(refusal):interrupted(safeDiagCode(error));
        }
        if (refusal) return fail(refusal);
        return receipt(c, r, a, response, timedOut);
      };
      // The caller may have returned before a late receipt OR meter error.
      const pending=submit().finally(()=>{if (timedOut && appGate) project(attemptId);});
      try { return await Promise.race([pending, timeout]); }
      finally { clearTimeout(timer); }
    } catch { return fail('storage'); }
    finally {
      if (held) {
        try {
          if (!started) atomic(()=>write(`UPDATE gate_attempt SET state='released',reason='unsent'
            WHERE id=? AND state IN ('reserved','possible') AND NOT EXISTS(SELECT 1 FROM gate_handoff WHERE id=?)`,held,held));
          project(held);
        } catch { return fail('storage'); }
      }
    }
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
    const limits=appGate ? null : custom ? spendingLimits(c,bucket) : p;
    let remaining=Math.min(p.rounds-round,p.textAttempts-task.texts,p.taskAttempts-task.n,p.rootAttempts-root.n,
      limits?.remainingCalls??Infinity);
    if (limits?.sharedAttempts!=null) {
      const shared=get(`SELECT count(*) n FROM gate_attempt WHERE bucket=? AND state!='released'`,bucket);
      remaining=Math.min(remaining,limits.sharedAttempts-shared.n);
    }
    if (!custom && !appGate) {
      const used=get(`SELECT count(*) n FROM gate_attempt WHERE bucket=? AND persona=? AND state!='released'`,bucket,hash(c.personaId));
      const world=get(`SELECT count(*) n FROM gate_attempt WHERE bucket=? AND world=? AND state!='released'`,bucket,hash(c.worldInstanceId));
      remaining=Math.min(remaining,p.personaAttempts-used.n,p.worldAttempts-world.n);
    }
    return remaining;
  }
  return Object.freeze({ run, valid, stats, recover, remainingText });
}

const dayMs=86_400_000;

// Boot and archive readers hold a stable pair of snapshots. Do not run this
// scan during admission: a new local reserve precedes its registry receipt.
function ledgerMatches(local,registry,worldInstanceId) {
  const {n}=registry.prepare('SELECT count(*) n FROM universe_attempts WHERE worldInstanceId IS ?').get(worldInstanceId);
  if (worldInstanceId===null && !local.prepare("SELECT 1 FROM sqlite_schema WHERE name='gate_attempt'").get()) return n===0;
  const budget=registry.prepare('SELECT * FROM app_budget WHERE singleton=1').get();
  if (!count(budget?.revision)) return false;
  const legacy=worldInstanceId==='seaside-town-1';
  if (legacy && (budget.imported!==1 || !count(budget.importedMs))) return false;
  const world=hash(worldInstanceId),find=registry.prepare('SELECT * FROM universe_attempts WHERE attemptId=?');
  let matched=0;
  for (const a of local.prepare('SELECT id,world,task,request_key,bucket,state,worst,actual FROM gate_attempt').iterate()) {
    const billed=a.state==='settled' || a.state==='metered';
    if (a.world!==world || !count(a.bucket) || !count(a.worst)) return false;
    if (billed ? !count(a.actual) || a.actual>a.worst : a.actual!==null || !['reserved','possible','unknown','released'].includes(a.state)) return false;
    const global=find.get(a.id);
    if (!global) {
      // Only the settled history strictly before import was omitted. This
      // cutoff must not slide forward as the registry clock advances.
      if (a.state==='released' || (legacy && a.state==='settled' && a.bucket<Math.floor(budget.importedMs/dayMs))) continue;
      return false;
    }
    if (global.worldInstanceId!==worldInstanceId || global.requestKey!==hash(worldInstanceId,a.task,a.request_key) ||
        global.bucket!==a.bucket || global.state!==a.state || global.worst!==a.worst || global.actual!==a.actual ||
        !count(global.budgetRevision) || global.budgetRevision>budget.revision || !id(global.subjectKey) ||
        (worldInstanceId===null && global.subjectKey!=='host:owner')) return false;
    matched++;
  }
  // Both attempt IDs are unique, so this also rejects registry-only rows.
  return matched===n;
}

export function checkLedger(local,registry,worldInstanceId) {
  try {
    if (ledgerMatches(local,registry,worldInstanceId)) return;
  } catch { /* Missing or unreadable evidence is also incomplete. */ }
  throw Error('INCOMPLETE_LEDGER');
}

// I04. The installation writer owns this connection for its entire lifetime.
// A world-local attempt is an execution receipt, never a second money bucket.
export function applicationBudget({db,tx,now}) {
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const atomic=fn=>atomicWrite(db,tx,fn);
  const config=()=>one('SELECT * FROM app_budget WHERE singleton=1');
  atomic(()=>{
    db.exec(`CREATE TABLE IF NOT EXISTS app_budget(
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), dayCap INTEGER CHECK(dayCap>=0),
      revision INTEGER NOT NULL, imported INTEGER NOT NULL, review INTEGER NOT NULL, importedMs INTEGER) STRICT;
      INSERT OR IGNORE INTO app_budget(singleton,dayCap,revision,imported,review) VALUES(1,NULL,0,0,0);
      CREATE TABLE IF NOT EXISTS universe_attempts(
        attemptId TEXT PRIMARY KEY,requestKey TEXT NOT NULL UNIQUE,worldInstanceId TEXT,subjectKey TEXT NOT NULL,
        bucket INTEGER NOT NULL,state TEXT NOT NULL,worst INTEGER NOT NULL,actual INTEGER,budgetRevision INTEGER NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS universe_day ON universe_attempts(bucket);
      CREATE INDEX IF NOT EXISTS universe_pending ON universe_attempts(worldInstanceId,state);`);
    if (!Object.hasOwn(config(),'importedMs')) db.exec('ALTER TABLE app_budget ADD COLUMN importedMs INTEGER');
  });

  // This hint is only for the owner's current screen. It grants no authority.
  let deniedQuote;
  // store.now() owns the registry clock. Keep the legacy floor in the gate's
  // own singleton: there may be no attempt at all on the last observed day.
  function highWater(floor) {
    const ms=now();
    if (!count(ms) || !count(floor)) throw Error('INVALID_CLOCK');
    return Math.max(ms,floor,(one('SELECT max(bucket) b FROM universe_attempts').b??0)*dayMs);
  }
  const day=cfg=>Math.floor(highWater(cfg.imported ? cfg.importedMs : 0)/dayMs);
  function totals(bucket,except='') {
    return one(`SELECT coalesce(sum(actual) FILTER(WHERE state IN ('settled','metered')),0) spent,
      coalesce(sum(worst) FILTER(WHERE state NOT IN ('settled','metered','released')),0) pending
      FROM universe_attempts WHERE bucket=? AND attemptId!=?`,bucket,except);
  }
  function view({history=true}={}) {
    if (!db.isTransaction) return atomic(()=>view({history}));
    const cfg=config(),bucket=day(cfg),{dayCap,revision,review}=cfg,{spent,pending}=totals(bucket);
    const denied=dayCap!==null && (spent+pending>=dayCap || (deniedQuote?.bucket===bucket &&
      deniedQuote.revision===revision && spent+pending+deniedQuote.worst>dayCap));
    const snapshot={version:revision,review:!!review,denied,dayCap:dayCap===null?null:dayCap/1e6,spent:spent/1e6,pending:pending/1e6,
      remaining:dayCap===null?null:Math.max(0,dayCap-spent-pending)/1e6,resetAt:(bucket+1)*dayMs};
    // Older holds are informational only. Never include them in today's totals.
    if (history) {
      const prior=one(`SELECT count(*) n,total(worst) amount FROM universe_attempts
        WHERE bucket<? AND state IN ('reserved','possible','unknown')`,bucket);
      if (prior.n) snapshot.priorPending={count:prior.n,amount:prior.amount/1e6};
    }
    return snapshot;
  }
  // The owner command may already own the registry transaction for request
  // deduplication. Direct callers get the same compare-and-set semantics.
  function configure(input) {
    if (!db.isTransaction) return atomic(()=>configure(input));
    const {version,dayCap,confirm}=input;
    const micro=Math.round(dayCap*1e6);
    if (!count(micro) || micro/1e6!==dayCap || (confirm!==undefined && typeof confirm!=='boolean')) throw Error('INVALID_ARGUMENT');
    if (!count(version) || !count(version+1) || run(`UPDATE app_budget SET dayCap=?,revision=revision+1,review=0
      WHERE singleton=1 AND revision=? AND (review=0 OR ?=1)`,micro,version,+(confirm===true)).changes!==1) throw Error('STALE_VERSION');
    return view();
  }
  function forWorld(worldInstanceId,subject,canSend) {
    const requestKey=(task,key)=>hash(worldInstanceId,task,key);
    function owner(c) {
      if (canSend(c)!==true) return;
      if (worldInstanceId===null) {
        if (c.worldInstanceId==='ema-universe-v1' && c.subjectKind==='management' && c.personaId==='owner') return 'host:owner';
        return;
      }
      if (c.worldInstanceId!==worldInstanceId) return;
      if (c.subjectKind==='world_agent') {
        if (c.subjectId==='world_agent' && c.personaId==='world_agent') return `world_agent:${worldInstanceId}`;
        return;
      }
      const soul=subject(c.personaId);
      if (id(soul)) return soul;
    }
    // A pause or loss of residence revokes action rights, never the bill.
    function authorized(c,attemptId) {
      const soul=owner(c);
      return !!soul && !!one(`SELECT 1 FROM universe_attempts WHERE attemptId=? AND worldInstanceId IS ?
        AND subjectKey=? AND state IN ('possible','unknown','metered','settled')`,attemptId,worldInstanceId,soul);
    }
    function reserve(c,{attemptId,bucket,deadline,worldInstanceId:source=c.worldInstanceId},key,worst,resize=false) {
      if (source!==worldInstanceId) return false;
      // A host management attempt uses this registry for both receipts. Its
      // final permit can share the synchronous local handoff transaction.
      const commit=worldInstanceId===null && resize && db.isTransaction ? fn=>fn() : atomic;
      return commit(()=>{
        const subjectKey=owner(c),cfg=config();
        if (!subjectKey || !id(attemptId) || !id(key) || !id(c.turnId) || !count(worst) ||
            bucket!==day(cfg) || (deadline!==undefined && now()>=deadline)) return false;
        const {dayCap,revision,review}=cfg;
        const {spent,pending}=totals(bucket,resize?attemptId:'');
        const sum=spent+pending+worst;
        if (!count(sum) || (worst>0 && review)) return false;
        if (worst>0 && dayCap!==null && sum>dayCap) {
          deniedQuote={bucket,revision,worst};
          return false;
        }
        const request=requestKey(hash(c.turnId),key);
        if (resize) return run(`UPDATE universe_attempts SET worst=?,state='possible',budgetRevision=?
          WHERE attemptId=? AND requestKey=? AND worldInstanceId IS ? AND subjectKey=? AND bucket=? AND state='reserved'`,
          worst,revision,attemptId,request,worldInstanceId,subjectKey,bucket).changes===1;
        return run(`INSERT OR IGNORE INTO universe_attempts VALUES(?,?,?,?,?,'reserved',?,NULL,?)`,
          attemptId,request,worldInstanceId,subjectKey,bucket,worst,revision).changes===1;
      });
    }
    function importLegacy(local,enforced) {
      const current=config();
      if (current.imported && current.importedMs!==null) return;
      const importedMs=highWater(local.prepare('SELECT high_water FROM gate_control WHERE singleton=1').get().high_water);
      if (current.imported) {
        // Earlier registry layouts imported charges but not the clock.
        run('UPDATE app_budget SET importedMs=? WHERE singleton=1',importedMs);
        return;
      }
      const original=local.prepare('SELECT dayCap,dayCalls FROM town_budget_shared WHERE singleton=1').get();
      const people=new Map(local.prepare('SELECT id FROM town_people').all().map(p=>[hash(p.id),p.id]));
      // 0.6.9 did not persist its observe/enforce switch. Untouched observer
      // rows carry default per-person fields even when no limit was active.
      // A saved or non-default policy needs review before relaxing any cap.
      if (enforced==='configured') enforced=original.dayCap!==null || original.dayCalls!==null ||
        !!local.prepare(`SELECT 1 FROM town_commands WHERE kind='budget'
          UNION ALL SELECT 1 FROM town_budget WHERE enabled=0 OR hard=0 OR monthCalls IS NOT NULL
            OR monthBase IS NOT NULL OR monthLeisure IS NOT NULL OR taskCap IS NOT NULL
          UNION ALL SELECT 1 FROM town_people WHERE attempts<>60 OR budget<>1000000 OR leisure<>0 LIMIT 1`).get();
      const review=enforced && (people.size>0 || original.dayCalls!==null);
      // Never erase or loosen a cap that was already saved at application scope.
      const cap=enforced && original.dayCap!==null ? Math.min(current.dayCap??original.dayCap,original.dayCap) : current.dayCap;
      run('UPDATE app_budget SET imported=1,importedMs=?,dayCap=?,review=? WHERE singleton=1',importedMs,cap,+review);
      const bucket=Math.floor(importedMs/dayMs);
      for (const a of local.prepare(`SELECT g.*,s.persona AS who FROM gate_attempt g LEFT JOIN town_spending s ON s.attemptId=g.id
        WHERE g.bucket=? OR g.state IN ('possible','reserved','unknown','metered')`).iterate(bucket)) {
        const who=a.who??people.get(a.persona);
        const soul=who ? subject(who) : a.persona;
        if (!id(soul)) throw Error('MISSING_SUBJECT');
        run(`INSERT INTO universe_attempts VALUES(?,?,?,?,?,?,?,?,?)`,a.id,requestKey(a.task,a.request_key),
          worldInstanceId,soul,a.bucket,a.state,a.worst,a.actual,current.revision);
      }
    }
    function settle(local,attemptId) {
      if (local!==db && local.isTransaction) throw Error('UNCOMMITTED_ATTEMPT');
      const row=local.prepare(`SELECT state,actual,worst,world,bucket,task,request_key FROM gate_attempt WHERE id=?`).get(attemptId);
      if (!row) throw Error('MISSING_ATTEMPT');
      const current=one('SELECT * FROM universe_attempts WHERE attemptId=?',attemptId);
      if (!current && row.state==='released') return; // denied before global admission
      if (!current || current.worldInstanceId!==worldInstanceId || row.world!==hash(worldInstanceId) ||
          row.bucket!==current.bucket || current.requestKey!==requestKey(row.task,row.request_key)) throw Error('ATTEMPT_CONFLICT');
      if (!['released','unknown','settled','metered'].includes(row.state)) return;
      if (['settled','metered'].includes(row.state) && !count(row.actual)) throw Error('INVALID_METER');
      if (current.state==='released' || current.state==='settled') return;
      if (current.state==='metered' && row.state!=='settled') return;
      if (current.state===row.state && current.worst===row.worst) return;
      run(`UPDATE universe_attempts SET state=?,actual=?,worst=CASE WHEN ?='released' THEN ? ELSE max(worst,?) END WHERE attemptId=?`,
        row.state,row.actual,row.state,row.worst,row.worst,attemptId);
    }
    function reconcile(local,legacy=false,enforced=false) {
      if (local!==db && local.isTransaction) throw Error('UNCOMMITTED_ATTEMPT');
      atomic(()=>{
        if (legacy) importLegacy(local,enforced);
        // Read committed evidence for the original attempt only. A missing
        // receipt must never be interpreted as a release or trigger a send.
        const pending=db.prepare(`SELECT attemptId FROM universe_attempts WHERE worldInstanceId IS ?
          AND state IN ('reserved','possible','unknown','metered')`).all(worldInstanceId);
        for (const {attemptId} of pending) settle(local,attemptId);
      });
    }
    return {management:worldInstanceId===null,reserve,authorized,reconcile,finish:(local,id)=>atomic(()=>settle(local,id))};
  }
  return {view,configure,forWorld};
}
