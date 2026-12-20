import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGate, fixturePolicy, penguinPolicy, m11PenguinPolicy, legacyPenguinPolicy, legacyCallLimits, m11CallLimits, penguinCallLimits, resolveCallLimits, createPenguinPolicy, isPenguinPolicy, callLimitsOf } from '../src/gate.mjs';

function file(t) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'ema-synthetic-gate-'));
  t.after(() => dir.remove());
  return join(dir.path, 'ledger.sqlite');
}

const lease = (turnId = 'a', personaId = 'A', extra = {}) => ({
  turnId, personaId, rootEventId: `root-${turnId}`, leaseId: `lease-${turnId}`,
  runtimeGeneration: 1, permissionVersion: 1, expiresAt: 200_000_000,
  projectId: 'fixture', worldInstanceId: 'world', ...extra,
});
const text = (key = '1', round = 1, wire = 'x'.repeat(1000)) => ({ kind: 'text', key, round, wire });
const vector = (wire = 'y'.repeat(500)) => ({ kind: 'embedding', key: 'v', round: 1, wire });
const reply = (outputUnits = 200) => ({ value: 'native fixture', outputUnits });

function open(t, { path = ':memory:', policy = fixturePolicy, time = 1000 } = {}) {
  const db = new DatabaseSync(path);
  t.after(() => { if (db.isOpen) db.close(); });
  const host = { db, time, received: [], allowed: true };
  host.tx = fn => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      host.afterCommit?.(); // simulate process loss outside the transaction
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  };
  host.create = policy => createGate({ db, tx: host.tx, policy, now: () => host.time,
    authorize: c => host.allowed && c.projectId === 'fixture' });
  host.gate = host.create(policy);
  host.send = async envelope => {
    host.received.push(envelope);
    return reply(envelope.maxOutputUnits);
  };
  host.run = (c = lease(), q = text(), send = host.send) => host.gate.run(c, q, send);
  host.last = () => db.prepare('SELECT * FROM gate_attempt ORDER BY seq DESC LIMIT 1').get();
  return host;
}

const denied = (result, reason) => assert.deepEqual(result, { ok: false, reason });

test('V-R01/06: only explicit synthetic one-shot policy; no alternate prices or hidden retries', async t => {
  const h = open(t);
  const bad = [{ route: 'other' }, { maxRetries: 1 }, { fallback: true }, { includesReasoning: false },
    { inputPrice: undefined }, { outputPrice: 0 }, { embeddingPrice: 0 }, { fixedFee: -1 },
    { retry: true }, { timeoutMs: Infinity }, { sharedBudget: 1.2 }];
  for (const policy of [undefined, null, {}, ...bad.map(b => ({ ...fixturePolicy, ...b }))]) {
    const gate = h.create(policy);
    for (const q of [text(), vector()]) denied(await gate.run(lease(), q, h.send), 'disabled');
  }
  assert.equal(h.received.length, 0);
  assert.equal(h.gate.stats().attempts, 0);
});

test('V-R01: exact final bytes, vector batch and combined output limits at submission', async t => {
  const h = open(t);
  const wire = '界'.repeat(333) + '!';
  for (const q of [text('k', 1, wire + '!'), vector('z'.repeat(501)), vector('["1","2","3","4","5"]'),
    vector('[{}]'), text('k', 1, '\ud800'), { ...text(), attachments: [{}] }, { ...text(), outputUnits: 201 },
    { ...text(), reasoning: 200 }, { ...text(), kind: 'image' }, { ...text(), route: 'other' }, text('k', 0)]) {
    denied(await h.run(lease(), q), 'invalid');
  }
  assert.equal(h.received.length, 0);
  assert.equal(h.gate.stats().reserved, 0);
  const result = await h.run(lease(), text('k', 1, wire));
  assert.ok(result.ok);
  const [env] = h.received;
  assert.equal(env.wire, wire);
  assert.equal(env.attemptId, result.attemptId);
  assert.ok(env.signal instanceof AbortSignal);
  assert.equal(env.maxOutputUnits, 200);
  assert.ok(env.includesReasoning && !env.fallback && env.maxRetries === 0 && Object.isFrozen(env));
  assert.equal(h.gate.stats().spent, 3040);
  assert.equal(h.last().input_units, 1000);
  assert.ok(!JSON.stringify(h.last()).includes(wire));
  const four = '["a","b","c","d"]';
  assert.ok((await h.run(lease(), vector(four))).ok);
  assert.equal(h.received[1].maxOutputUnits, 0);
  assert.equal(h.gate.stats().spent, 3040 + Buffer.byteLength(four));
});

test('V-R02: independent connections fence same key, changed payload, task and policy', async t => {
  const path = file(t), h = open(t, { path });
  const hold = Promise.withResolvers();
  const first = h.run(lease(), text(), async e => { h.received.push(e); return hold.promise; });
  assert.equal(h.db.isTransaction, false);
  const peer = open(t, { path });
  assert.equal(peer.gate.stats().possible, 1);
  assert.equal(peer.gate.stats().reserved, 3040);
  denied(await peer.run({ ...lease(), traceId: 'changed' }), 'duplicate');
  denied(await peer.run(lease(), text('1', 1, 'changed')), 'key-conflict');
  denied(await peer.run(lease(), { ...vector(), key: '1' }), 'key-conflict');
  denied(await peer.run(lease(), text('2')), 'task-concurrency');
  denied(await peer.run(lease('a', 'B'), text('2')), 'task-conflict');
  denied(await peer.create({ ...fixturePolicy, worldBudget: 20000 }).run(lease('b'), text(), peer.send), 'disabled');
  hold.resolve(reply(10));
  assert.ok((await first).ok);
  denied(await peer.run(), 'duplicate');
  assert.equal(h.received.length + peer.received.length, 1);
  assert.equal(peer.gate.stats().spent, 2090);
  assert.equal(peer.gate.stats().reserved, 0);
});

test('V-R03: last world balance is atomic, zero world count and other buckets block independently', async t => {
  const path = file(t), policy = { ...fixturePolicy, worldBudget: 3040 };
  const a = open(t, { path, policy }), b = open(t, { path, policy });
  const hold = Promise.withResolvers();
  const active = a.run(lease(), text(), () => hold.promise);
  denied(await b.run(lease('b', 'B')), 'world-budget');
  assert.equal(b.gate.stats().reserved, 3040);
  hold.resolve(reply());
  assert.ok((await active).ok);
  denied(await b.run(lease('b', 'B')), 'world-budget');
  assert.equal(b.received.length, 0);
  for (const name of ['task', 'root', 'persona', 'world', 'shared']) {
    for (const [suffix, value] of [['Budget', 3039], ['Attempts', 0]]) {
      const h = open(t, { policy: { ...fixturePolicy, [`${name}${suffix}`]: value } });
      denied(await h.run(), `${name}-budget`);
      assert.equal(h.received.length, 0);
    }
  }
});

test('V-R03/06: shared slots include vectors and outstanding calls from an older window', async t => {
  const h = open(t);
  const hold = Promise.withResolvers();
  const a = h.run(lease(), text(), () => hold.promise);
  const b = h.run(lease('b', 'B'), vector(), () => hold.promise);
  assert.equal(h.gate.stats().active, 2);
  assert.equal(h.gate.stats().reserved, 3540);
  h.time += fixturePolicy.windowMs;
  denied(await h.run(lease('c', 'C', { worldInstanceId: 'elsewhere' })), 'shared-concurrency');
  assert.equal(h.gate.stats().unknown, 2);
  hold.resolve(reply(0));
  denied(await a, 'stale');
  denied(await b, 'stale');
  assert.equal(h.gate.stats().active, 0);
  assert.equal(h.gate.stats().spent, 2540);
  assert.ok((await h.run(lease('c', 'C'))).ok);
});

test('V-R04: authorization at reserve, pre-submit, receipt and dispatch', async t => {
  const h = open(t);
  h.allowed = false;
  denied(await h.run(), 'unauthorized');
  h.allowed = true;
  denied(await h.run({ ...lease(), expiresAt: h.time }), 'unauthorized');
  h.afterCommit = () => { h.allowed = false; };
  denied(await h.run(), 'stale');
  assert.equal(h.received.length, 0);
  assert.equal(h.gate.stats().released, 1);
  assert.equal(h.gate.stats().attempts, 0);
  h.afterCommit = undefined;
  h.allowed = true;
  const hold = Promise.withResolvers();
  const c = { ...lease(), expiresAt: 2000 };
  const pending = h.run(c, text('next'), () => hold.promise);
  const { id } = h.last();
  h.allowed = false;
  h.time = 2001;
  hold.resolve(reply(20));
  denied(await pending, 'stale');
  assert.equal(h.gate.stats().spent, 2140);
  assert.equal(h.gate.valid({ ...c, attemptId: id }), false);
  h.allowed = true;
  denied(await h.run(lease(), text('next')), 'duplicate');
});

test('V-R04/05: only latest admitted successful text on this exact lease can dispatch', async t => {
  const h = open(t);
  const r = await h.run();
  const c = { ...lease(), attemptId: r.attemptId };
  assert.ok(h.tx(() => h.gate.valid(c)));
  for (const field of Object.keys(c)) assert.equal(h.gate.valid({ ...c, [field]: 'other' }), false, field);
  h.allowed = false;
  assert.equal(h.gate.valid(c), false);
  h.allowed = true;
  const v = await h.run(lease(), vector());
  assert.ok(v.ok && h.gate.valid(c));
  assert.equal(h.gate.valid({ ...c, attemptId: v.attemptId }), false);
  const hold = Promise.withResolvers();
  const pending = h.run(lease(), text('continue', 2), () => hold.promise);
  assert.equal(h.gate.valid(c), false);
  hold.resolve(reply());
  const next = await pending;
  assert.ok(next.ok && h.gate.valid({ ...c, attemptId: next.attemptId }));
  assert.equal(h.gate.valid(c), false);
  h.time = c.expiresAt;
  assert.equal(h.gate.valid({ ...c, attemptId: next.attemptId }), false);
});

test('V-R05/06: 3 text + 1 vector = 9620; two tasks share 6 submissions costing 13160', async t => {
  const h = open(t);
  denied(await h.run(lease(), text('jump', 2)), 'round-limit');
  for (const q of [text(), text('retry'), vector()]) assert.ok((await h.run(lease(), q)).ok);
  denied(await h.run(lease(), text('extra')), 'round-limit');
  denied(await h.run(lease(), { ...vector(), key: 'v2' }), 'attempt-limit');
  assert.ok((await h.run(lease(), text('continue', 2))).ok);
  denied(await h.run(lease(), text('again', 2)), 'attempt-limit');
  denied(await h.run(lease(), text('extra', 3)), 'invalid');
  assert.equal(h.gate.stats().spent, 9620);
  const b = lease('b', 'B');
  assert.ok((await h.run(b, vector())).ok);
  assert.ok((await h.run(b, text())).ok);
  denied(await h.run(b, text('more', 2, 'x')), 'world-budget');
  denied(await h.run(lease('c', 'C', { worldInstanceId: 'another' }), vector()), 'shared-budget');
  assert.equal(h.received.length, 6);
  assert.equal(h.gate.stats().confirmed, 6);
  assert.equal(h.gate.stats().spent, 13160);
});

test('root attempts, task, root deadline and host high water survive restarts and window changes', async t => {
  const path = file(t), policy = { ...fixturePolicy, windowMs: 500, rootAttempts: 2 };
  const h = open(t, { path, policy });
  assert.ok((await h.run()).ok);
  h.db.close();
  const b = open(t, { path, policy, time: 1500 });
  const child = lease('child', 'B', { rootEventId: lease().rootEventId });
  assert.ok((await b.run(child)).ok);
  denied(await b.run(lease(), text('more')), 'root-budget');
  denied(await b.run(lease(), text()), 'duplicate');
  b.db.close();
  const again = open(t, { path, policy, time: 1000 });
  denied(await again.run(lease('fresh')), 'unauthorized');
  again.time = 1000 + policy.rootMs;
  denied(await again.run(child, text('late')), 'root-invalid');
  assert.equal(again.received.length, 0);
  assert.equal(again.gate.stats().spent, 6080);
});

for (const [gap, sent, spent, reserved] of [
  ['reserved', 0, 0, 0], ['possible', 0, 0, 3040], ['metered', 1, 2140, 0],
]) {
  test(`V-R09: crash after durable ${gap}; reopen three times without resubmission`, async t => {
    const path = file(t), h = open(t, { path });
    h.afterCommit = () => { if (h.last()?.state === gap) throw Error('crash'); };
    denied(await h.run(lease(), text(), async e => { h.received.push(e); return reply(20); }), 'storage');
    assert.equal(h.last().state, gap);
    assert.equal(h.received.length, sent);
    const { id, deadline } = h.last();
    h.db.close();
    for (let i = 0; i < 3; i++) {
      const peer = open(t, { path, time: deadline + i });
      const s = peer.gate.stats();
      assert.equal(s.reserved, reserved);
      assert.equal(s.spent, spent);
      assert.equal(s.settled, sent);
      assert.equal(s.unknown, +(gap === 'possible'));
      assert.equal(s.released, +(gap === 'reserved'));
      assert.equal(peer.gate.valid({ ...lease(), attemptId: id }), false);
      denied(await peer.run(), 'duplicate');
      if (gap === 'possible') denied(await peer.run(lease(), text('retry')), 'task-concurrency');
      assert.equal(peer.received.length, 0);
      peer.db.close();
    }
  });
}

test('V-R09: substitute receives then disconnects; frozen despite new lease, key or window', async t => {
  const path = file(t), h = open(t, { path });
  denied(await h.run(lease(), text(), async e => { h.received.push(e); throw Error('lost'); }), 'unknown');
  assert.equal(h.received.length, 1);
  h.db.close();
  const peer = open(t, { path, time: fixturePolicy.windowMs + 1 });
  denied(await peer.run({ ...lease(), leaseId: 'new' }, text('new')), 'root-invalid');
  assert.equal(peer.gate.stats().reserved, 3040);
  assert.equal(peer.gate.stats().unknown, 1);
  assert.equal(peer.gate.stats().confirmed, 0);
  assert.equal(peer.received.length, 0);
});

test('timeout aborts once and a late trusted meter settles without dispatch rights', async t => {
  const h = open(t, { policy: { ...fixturePolicy, timeoutMs: 10 } });
  const hold = Promise.withResolvers();
  denied(await h.run(lease(), text(), e => { h.received.push(e); return hold.promise; }), 'unknown');
  const [env] = h.received;
  assert.ok(env.signal.aborted);
  assert.equal(h.gate.stats().reserved, 3040);
  denied(await h.run(lease(), text('retry')), 'task-concurrency');
  hold.resolve(reply(10));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.gate.stats().spent, 2090);
  assert.equal(h.gate.stats().reserved, 0);
  assert.equal(h.gate.valid({ ...lease(), attemptId: env.attemptId }), false);
  assert.equal(h.received.length, 1);
});

test('untrusted metering quarantines the only synthetic route persistently', async t => {
  for (const bad of [reply(201), reply(-1), reply(0.5), { value: 'missing' }, { ...reply(), reasoningUnits: 1 }]) {
    const path = file(t), h = open(t, { path });
    denied(await h.run(lease(), text(), async () => bad), 'meter-violation');
    h.db.close();
    const peer = open(t, { path });
    denied(await peer.run(lease('other'), vector()), 'disabled');
    assert.equal(peer.gate.stats().quarantined, 1);
    assert.equal(peer.gate.stats().reserved, 3040);
    assert.equal(peer.received.length, 0);
  }
});

test('V-R04: revocation during possible-send commit prevents the known unsent call', async t => {
  const h = open(t);
  h.afterCommit = () => { if (h.last()?.state === 'possible') h.allowed = false; };
  denied(await h.run(), 'stale');
  assert.equal(h.received.length, 0);
  assert.equal(h.gate.stats().released, 1);
  assert.equal(h.gate.stats().reserved, 0);
});

test('V-R05: SDK fixture overrides and a root deadline shorter than the lease', async t => {
  const policy = { ...fixturePolicy, textBytes: 8192, outputUnits: 512, rounds: 3,
    taskBudget: 60000, rootBudget: 60000, personaBudget: 60000, worldBudget: 60000, sharedBudget: 60000 };
  const h = open(t, { policy });
  let last;
  for (let i = 1; i <= 3; i++) {
    last = await h.run(lease(), text(`decision:${i}`, i, 'w'.repeat(8192)));
    assert.ok(last.ok);
  }
  assert.equal(h.gate.stats().spent, 3 * (8192 * 2 + 512 * 5 + 40));
  const c = { ...lease(), attemptId: last.attemptId };
  assert.ok(h.gate.valid(c));
  h.time += policy.rootMs;
  assert.equal(h.gate.valid(c), false);
});

test('I04 short model window rejects both long wire and expanded SDK body without a handoff or unknown charge',async t=>{
  const h=open(t,{policy:penguinPolicy});
  const model=Object.freeze({provider:'demo',modelId:'chat',id:'demo/chat',contextWindow:4096,
    inputPrice:1000000,outputPrice:1000000});
  const gate=createGate({db:h.db,tx:h.tx,policy:penguinPolicy,now:()=>h.time,authorize:()=>true,selectModel:()=>model});
  denied(await gate.run(lease(),text('1',1,'汉'.repeat(3000)),h.send),'invalid');
  assert.equal(h.received.length,0);
  let allowed;
  denied(await gate.run(lease(),text('2',1,'ok'),async ({permit})=>{
    allowed=permit(9000);
    throw Object.assign(new Error('too large'),{unsent:true});
  }),'disabled');
  assert.equal(allowed,false);
  assert.equal(h.db.prepare('SELECT count(*) n FROM gate_handoff').get().n,0);
  assert.equal(gate.stats().unknown,0);
  assert.equal(gate.stats().reserved,0);
});

test('I04 a timeout before Penguin permit releases the reservation and invalidates any late permit',async t=>{
  for(const handed of [false,true]) {
    const h=open(t,{policy:penguinPolicy});
    let authorize;
    const result=await h.gate.run(lease('slow','A',{expiresAt:h.time+20}),text(),({permit})=>{
      authorize=permit;
      if(handed) assert.ok(permit(1000));
      return new Promise(()=>{});
    });
    denied(result,handed?'unknown':'disabled');
    assert.equal(authorize(1000),false);
    for(let i=0;i<3;i++) {
      const stats=h.create(penguinPolicy).stats();
      assert.equal(stats.active,+handed);assert.equal(stats.unknown,+handed);
    }
  }
});

test('I04 recovery uses committed Penguin permit evidence, preserving legacy cases without the guard',async t=>{
  for(const mode of ['unsent','legacy','sent']) {
    const h=open(t,{policy:penguinPolicy});
    const send=async({permit})=>{
      if(mode==='sent') assert.ok(permit(1000));
      if(mode==='legacy') h.db.exec('UPDATE gate_attempt SET reason=NULL');
      h.time+=120000;
      const stats=h.create(penguinPolicy).stats();
      assert.equal(stats.released,+(mode==='unsent'));assert.equal(stats.unknown,+(mode!=='unsent'));
      assert.equal(permit(1000),false);
      throw Error('simulation ended');
    };
    await h.gate.run(lease(),text(),send);
    assert.equal(h.gate.stats().released,+(mode==='unsent'));
    assert.equal(h.gate.stats().unknown,+(mode!=='unsent'));
  }
});

test('I04 UTC rollover or startup exception before the Penguin permit cannot freeze the next day',async t=>{
  for(const sent of [false,true]) {
    const h=open(t,{policy:penguinPolicy,time:86400000-1});
    const result=await h.gate.run(lease(),text(),async ({submitBefore,permit})=>{
      if (sent) assert.ok(permit(1000));
      h.time++;
      assert.equal(h.time,submitBefore);
      throw sent?Object.assign(Error('ambiguous'),{unsent:true}):Error('STALE');
    });
    denied(result,sent?'unknown':'disabled');
    for(let i=0;i<3;i++) assert.equal(h.create(penguinPolicy).stats().unknown,+sent);
    if (!sent) {
      const next=await h.gate.run(lease('next','B'),text(),async ({permit})=>{
        assert.ok(permit(1000));return {...reply(),inputUnits:100};
      });
      assert.ok(next.ok);assert.equal(h.gate.stats().settled,1);
    }
  }
});

test('I04 Penguin expiration before construction of the SDK worker does not reserve funds',async t=>{
  const {generatePenguin}=await import('../src/penguin.mjs');
  const h=open(t,{policy:penguinPolicy});let expired=false;
  const result=await h.gate.run(lease(),text(),async request=>{
    try {
      return await generatePenguin({...request,root:'/synthetic',projectId:'fixture',
        sdkPath:'/synthetic/@prismshadow/penguin-core/dist/index.js',submitBefore:1});
    } catch (e) {expired=e.code==='PENGUIN_EXPIRED';throw e;}
  });
  denied(result,'disabled');assert.equal(expired,true);
  assert.equal(h.gate.stats().reserved,0);assert.equal(h.gate.stats().unknown,0);
});

function dynamicGate(h) {
  const model=Object.freeze({provider:'fixture',modelId:'chat',id:'fixture/chat',contextWindow:1e6,inputPrice:1000000,outputPrice:1000000});
  return createGate({db:h.db,tx:h.tx,policy:penguinPolicy,authorize:()=>true,now:()=>h.time,selectModel:()=>model,
    admit:()=>true,spendingLimits:()=>({taskBudget:null,sharedBudget:null,sharedAttempts:null})});
}
test('I04 unknown cannot retry its task or root, new work competes for one slot, late meter only settles its own row',async t=>{
  const path=file(t),h=open(t,{path,policy:penguinPolicy}),gate=dynamicGate(h);
  const slow=Promise.withResolvers();let sends=0;
  const old=lease('slow','A',{expiresAt:h.time+20});
  denied(await gate.run(old,text(),({permit})=>{assert.ok(permit(2000));sends++;return slow.promise;}),'unknown');
  const original=h.last();assert.equal(gate.stats().reserved,5072);assert.equal(gate.stats().active,0);
  const peer=dynamicGate(open(t,{path,policy:penguinPolicy}));
  const no=()=>assert.fail('duplicate submission');
  denied(await peer.run(old,text(),no),'duplicate');
  denied(await peer.run(old,text('second',2),no),'task-concurrency');
  denied(await peer.run(lease('descendant','B',{rootEventId:old.rootEventId}),text(),no),'root-concurrency');
  const held=Promise.withResolvers(),next=gate.run(lease('new'),text(),({permit})=>{
    assert.ok(permit(3000));sends++;return held.promise;
  });
  for(let i=0;i<120;i++) denied(await peer.run(lease('blocked'+i,'B'),text(),no),'world-concurrency');
  slow.resolve({...reply(),inputUnits:450});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(gate.stats().unknown,0);assert.equal(gate.stats().spent,650);assert.equal(gate.stats().reserved,6072);
  assert.equal(gate.valid({...old,attemptId:original.id}),false);
  held.resolve({...reply(),inputUnits:650});assert.equal((await next).ok,true);
  assert.equal(sends,2);assert.equal(gate.stats().spent,1500);
});

test('I04 handoff and final amount roll back together, legacy ambiguity and metering breaches stay blocked',async t=>{
  for (const mode of ['rollback','legacy','overrun','worker-overrun']) {
    const h=open(t,{policy:penguinPolicy}),gate=dynamicGate(h);
    if (mode==='rollback') h.db.exec(`CREATE TRIGGER injected BEFORE INSERT ON gate_handoff BEGIN SELECT RAISE(ABORT,'stop'); END`);
    const r=await gate.run(lease(),text(),async({permit})=>{
      if(mode==='legacy') {h.db.exec(`UPDATE gate_attempt SET reason=NULL`);throw Error('legacy');}
      assert.ok(permit(5000));
      if(mode==='worker-overrun') throw Object.assign(Error('violation'),{code:'PENGUIN_METER'});
      return {...reply(),inputUnits:6025};
    });
    assert.equal(r.ok,false);
    if (mode==='rollback') {
      assert.equal(gate.stats().released,1);assert.equal(gate.stats().reserved,0);
      assert.equal(h.db.prepare('SELECT count(*) n FROM gate_handoff').get().n,0);
    } else {
      assert.equal(gate.stats().blocking,1);
      if(mode.endsWith('overrun')) assert.equal(gate.stats().reserved,1002048);
      assert.equal((await gate.run(lease('new','B'),text(),()=>assert.fail('unexpected'))).ok,false);
    }
  }
});

test('I04 independent durable stops survive failed quarantine, failed meter write and crash recovery',async t=>{
  for (const mode of ['control','attempt','both']) {
    const h=open(t,{policy:penguinPolicy}),gate=dynamicGate(h);
    if(mode!=='attempt') h.db.exec(`CREATE TRIGGER injected_control BEFORE UPDATE OF quarantined ON gate_control BEGIN SELECT RAISE(ABORT,'stop'); END`);
    if(mode!=='control') h.db.exec(`CREATE TRIGGER injected_attempt BEFORE UPDATE ON gate_attempt WHEN NEW.reason='meter-violation' BEGIN SELECT RAISE(ABORT,'stop'); END`);
    denied(await gate.run(lease(),text(),async({permit})=>{
      assert.ok(permit(2000));return {...reply(),inputUnits:3025};
    }),'storage');
    h.db.exec('DROP TRIGGER IF EXISTS injected_control; DROP TRIGGER IF EXISTS injected_attempt');
    h.time+=31000;
    const reopened=dynamicGate(h);
    if(mode==='control') {assert.equal(h.last().reason,'meter-violation');assert.equal(reopened.stats().reserved,1002048);}
    if(mode==='both') assert.equal(h.last().reason,'unverified-handoff');
    assert.equal(reopened.stats().blocking,1);
    let sent=false;
    const next=await reopened.run(lease('new','B'),text(),()=>{sent=true;});
    assert.equal(next.ok,false);assert.equal(sent,false);
  }
});

test('I04 unified call limits, policy registry and legacy database fingerprint upgrade compatibility', async t => {
  assert.deepEqual(legacyCallLimits, {
    toolCalls: 2, worldAgentToolCalls: 2, turnAttempts: 3, perRound: 1,
    rootAttempts: 6, rootTasks: 5, rootDepth: 3, rootFanout: 2,
    rootMs: 600_000, maxRetries: 0, publicOffers: 2,
  });
  assert.deepEqual(m11CallLimits, {
    ...legacyCallLimits, toolCalls: 5, turnAttempts: 6, rootAttempts: 12,
  });
  assert.deepEqual(penguinCallLimits, {
    ...legacyCallLimits, toolCalls: 12, turnAttempts: 13, rootAttempts: 26,
  });
  assert.equal(resolveCallLimits(), penguinCallLimits);
  assert.equal(resolveCallLimits(m11CallLimits), m11CallLimits);
  assert.equal(resolveCallLimits(legacyCallLimits), legacyCallLimits);
  assert.equal(callLimitsOf(legacyPenguinPolicy), legacyCallLimits);
  assert.equal(callLimitsOf(m11PenguinPolicy), m11CallLimits);
  assert.equal(callLimitsOf(penguinPolicy), penguinCallLimits);
  assert.equal(callLimitsOf(fixturePolicy).toolCalls, 2);
  assert.equal(callLimitsOf(fixturePolicy).rootAttempts, 6);
  assert.equal(isPenguinPolicy(legacyPenguinPolicy), true);
  assert.equal(isPenguinPolicy(m11PenguinPolicy), true);
  assert.equal(isPenguinPolicy(penguinPolicy), true);
  assert.equal(isPenguinPolicy(fixturePolicy), false);
  assert.equal(isPenguinPolicy({ ...penguinPolicy }), false);
  assert.equal(legacyPenguinPolicy.personaBudget, 1_000_000);
  assert.equal(m11PenguinPolicy.personaBudget, 1_800_000);
  assert.equal(penguinPolicy.personaBudget, 3_900_000);
  assert.equal(penguinPolicy.worldBudget, 3_900_000);
  assert.equal(penguinPolicy.sharedBudget, 3_900_000);

  for (const invalid of [
    null, [], { unknownKey: 1 }, { perRound: 2 }, { maxRetries: 1 },
    { toolCalls: 0 }, { toolCalls: 5, turnAttempts: 5 },
    { toolCalls: 8, turnAttempts: 8 },
    { toolCalls: 12, turnAttempts: 12 },
    { toolCalls: 12, turnAttempts: 13, rootAttempts: 12 },
    { rootAttempts: 2_147_483_648 },
  ]) {
    assert.throws(() => resolveCallLimits(invalid), /INVALID_CALL_LIMITS/);
    assert.throws(() => createPenguinPolicy(invalid), /INVALID_CALL_LIMITS/);
  }

  // Upgrade compatibility: 0.5.0-0.5.5 DB initialized with legacyPenguinPolicy
  // seamlessly upgrades to m11PenguinPolicy (5/6/12) and then penguinPolicy (8/9/18)
  // with identical gate_control.policy fingerprint.
  const h = open(t, { policy: legacyPenguinPolicy });
  const send = async ({ permit }) => {
    assert.ok(permit(1000));
    return { ...reply(), inputUnits: 100 };
  };
  const oldTask = lease('legacy-task', 'A', { rootEventId: 'shared-root' });
  let lastOld;
  for (let r = 1; r <= 3; r++) {
    lastOld = await h.gate.run(oldTask, text(`old-${r}`, r), send);
    assert.equal(lastOld.ok, true);
  }
  denied(await h.gate.run(oldTask, text('old-4', 4), send), 'invalid');
  denied(await h.gate.run(oldTask, text('old-3b', 3), send), 'attempt-limit');
  const fingerprint = h.db.prepare('SELECT policy FROM gate_control').get().policy;
  assert.equal(fingerprint, '76a7e5e2d0e081be1aedfdd6bb50dc89023ed1c10cbc8a72ba452f1993f0986c');

  // Unregistered clone is rejected even if all fields match penguinPolicy
  const forged = h.create({ ...penguinPolicy });
  denied(await forged.run(lease('forged', 'A'), text(), send), 'disabled');

  // Stage 1 -> 2: Reopen with M1.1 m11PenguinPolicy (5/6/12)
  const m11Upgraded = h.create(m11PenguinPolicy);
  assert.equal(m11Upgraded.valid({ ...oldTask, attemptId: lastOld.attemptId }), true);
  const nextTask = lease('m11-task', 'A', { rootEventId: 'shared-root' });
  for (let r = 1; r <= 6; r++) {
    const res = await m11Upgraded.run(nextTask, text(`m11-${r}`, r), send);
    assert.equal(res.ok, true);
  }
  denied(await m11Upgraded.run(nextTask, text('m11-7', 7), send), 'invalid');
  denied(await m11Upgraded.run(nextTask, text('m11-6b', 6), send), 'attempt-limit');
  const thirdTask = lease('m11-task-2', 'A', { rootEventId: 'shared-root' });
  for (let r = 1; r <= 3; r++) {
    assert.equal((await m11Upgraded.run(thirdTask, text(`t3-${r}`, r), send)).ok, true);
  }
  // 3 (legacyTask) + 6 (nextTask) + 3 (thirdTask) = 12 rootAttempts reached under M1.1
  denied(await m11Upgraded.run(thirdTask, text('t3-4', 4), send), 'root-budget');
  assert.equal(h.db.prepare('SELECT policy FROM gate_control').get().policy, fingerprint);

  // Stage 2 -> 3: Reopen with upgraded penguinPolicy (12/13/26)
  const upgraded = h.create(penguinPolicy);
  assert.equal(upgraded.valid({ ...oldTask, attemptId: lastOld.attemptId }), true);
  const fourthTask = lease('v2-shared-task', 'A', { rootEventId: 'shared-root' });
  for (let r = 1; r <= 13; r++) {
    assert.equal((await upgraded.run(fourthTask, text(`t4-${r}`, r), send)).ok, true);
  }
  denied(await upgraded.run(fourthTask, text('t4-14', 14), send), 'invalid');
  denied(await upgraded.run(fourthTask, text('t4-13b', 13), send), 'attempt-limit');
  const fifthTask = lease('v2-shared-task-2', 'A', { rootEventId: 'shared-root' });
  assert.equal((await upgraded.run(fifthTask, text('t5-1', 1), send)).ok, true);
  // 12 (previous) + 13 (fourthTask) + 1 (fifthTask) = 26 rootAttempts reached on shared-root
  denied(await upgraded.run(fifthTask, text('t5-2', 2), send), 'root-budget');
  assert.equal(h.db.prepare('SELECT policy FROM gate_control').get().policy, fingerprint);

  // Non-custom createGate(penguinPolicy) completes full 13 rounds / 26 rootAttempts
  // on a fresh root without premature persona-budget/world-budget/shared-budget failures.
  const fresh = open(t, { policy: penguinPolicy });
  const thirteenTask1 = lease('thirteen-1', 'A', { rootEventId: 'root-13' });
  for (let r = 1; r <= 13; r++) {
    assert.equal((await fresh.gate.run(thirteenTask1, text(`n1-${r}`, r), send)).ok, true);
  }
  denied(await fresh.gate.run(thirteenTask1, text('n1-14', 14), send), 'invalid');
  denied(await fresh.gate.run(thirteenTask1, text('n1-13b', 13), send), 'attempt-limit');
  const thirteenTask2 = lease('thirteen-2', 'A', { rootEventId: 'root-13' });
  for (let r = 1; r <= 13; r++) {
    assert.equal((await fresh.gate.run(thirteenTask2, text(`n2-${r}`, r), send)).ok, true);
  }
  const thirteenTask3 = lease('thirteen-3', 'A', { rootEventId: 'root-13' });
  denied(await fresh.gate.run(thirteenTask3, text('n3-1', 1), send), 'root-budget');
});
