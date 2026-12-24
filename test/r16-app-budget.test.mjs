import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync} from 'node:fs';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {applicationBudget,checkLedger,createGate,fixturePolicy,penguinPolicy} from '../src/gate.mjs';

const day=86_400_000;
const incomplete={message:'INCOMPLETE_LEDGER'};
const model=Object.freeze({id:'fixture/chat',provider:'fixture',modelId:'chat',contextWindow:1000000,
  inputPrice:1000000,outputPrice:1000000});
const q={kind:'text',wire:'x',round:1,key:'one'};
const reply={value:'ok',inputUnits:100,outputUnits:20};
const synthetic=async()=>({value:'ok',outputUnits:10});
const never=()=>assert.fail('unexpected submission');
const lease=(worldInstanceId,turnId=worldInstanceId)=>({worldInstanceId,turnId,rootEventId:turnId,personaId:'alice',
  leaseId:turnId,permissionVersion:1,runtimeGeneration:1,expiresAt:day*3});
const last=db=>db.prepare('SELECT * FROM gate_attempt ORDER BY seq DESC LIMIT 1').get();
const attempt=(host,id)=>host.db.prepare('SELECT * FROM universe_attempts WHERE attemptId=?').get(id);

function setup(t) {
  const dir=mkdtempDisposableSync('/tmp/ema-i04-');
  const opened=[];
  t.after(()=>{for (const s of opened) if (s.db.isOpen) s.close();dir.remove();});
  const clock={ms:1000};
  function open(worldInstanceId) {
    const s=openStore({file:join(dir.path,`${worldInstanceId}.sqlite`),worldInstanceId,projectId:'test',clock:()=>clock.ms});
    opened.push(s);
    return s;
  }
  const host=open('host'),budget=applicationBudget(host);
  const port=id=>budget.forWorld(id,p=>`soul-${id}-${p}`,()=>true);
  const gate=(s,extra={})=>createGate({...s,policy:fixturePolicy,authorize:()=>true,appGate:port(s.worldInstanceId),...extra});
  const live=(s,extra={})=>gate(s,{policy:penguinPolicy,selectModel:()=>model,admit:()=>true,
    spendingLimits:()=>({taskBudget:null,sharedBudget:null,sharedAttempts:null}),...extra});
  return {clock,open,host,budget,port,gate,live};
}

test('R16 I04 · separate registry connections share the final quote, including Embedding and a cut during SDK startup',async t=>{
  const {open,host,budget,live,gate}=setup(t);
  const other=applicationBudget(open('host'));
  budget.configure({version:0,dayCap:0.005072});
  assert.throws(()=>other.configure({version:0,dayCap:1}),/STALE_VERSION/);
  const a=open('a'),b=open('b');
  const first=live(a),second=gate(b,{appGate:other.forWorld('b',()=> 'soul-b',()=>true)});
  const wait=Promise.withResolvers();
  const run=first.run(lease('a'),q,async ({permit,attemptId})=>{
    assert.equal(permit(2000),true);
    assert.equal(permit(2000),false);
    assert.equal(attempt(host,attemptId).subjectKey,'soul-a-alice');
    assert.equal(host.db.isTransaction || a.db.isTransaction,false);
    return wait.promise;
  });
  assert.equal(other.view().pending,0.005072);
  assert.equal((await second.run(lease('b'),{...q,kind:'embedding'},never)).reason,'shared-budget');
  other.configure({version:1,dayCap:0});
  wait.resolve(reply);
  assert.ok((await run).ok);
  assert.equal(budget.view().spent,0.00012);
  assert.equal(budget.view().remaining,0);
  budget.configure({version:2,dayCap:0.005192});
  const denied=await first.run(lease('a','again'),q,async({permit})=>{
    other.configure({version:3,dayCap:0.005191});
    assert.equal(permit(2000),false);
    throw Error('denied');
  });
  assert.equal(denied.reason,'shared-budget');
  assert.equal(budget.view().pending,0);
  assert.equal(attempt(host,last(a.db).id).state,'released');
  assert.equal(a.db.prepare('SELECT count(*) n FROM gate_handoff').get().n,1);
});

test('R16 I04 · no local daily or task money ceilings, task/root and concurrency guards remain',async t=>{
  const {open,budget,live,gate}=setup(t);
  const a=open('a');
  const g=live(a,{spendingLimits:()=>({remainingCalls:0,taskBudget:0,sharedAttempts:0,sharedBudget:0})});
  assert.equal(g.remainingText(lease('a'),0),penguinPolicy.rounds);
  const wait=Promise.withResolvers();
  const run=g.run(lease('a'),q,({permit})=>{assert.ok(permit(1));return wait.promise;});
  assert.equal((await g.run(lease('a','next'),q,never)).reason,'persona-concurrency');
  wait.resolve(reply);assert.ok((await run).ok);
  const b=open('b'),policy={...fixturePolicy,personaAttempts:0,sharedBudget:0,rootAttempts:1};
  const alt=gate(b,{policy});
  assert.ok((await alt.run(lease('b'),q,synthetic)).ok);
  assert.equal((await alt.run({...lease('b','other'),rootEventId:'b'},q,never)).reason,'root-budget');
  assert.equal(budget.view().spent,0.000212);
  assert.equal(budget.view().dayCap,null);
  const detached=createGate({...a,policy:penguinPolicy,authorize:()=>true});
  assert.equal((await detached.run(lease('a','detached'),q,never)).reason,'disabled');
});

test('R16 I04 · revalidate world, authorization, soul and final cap before sending or granting action rights',async t=>{
  const {open,budget,gate,live,host}=setup(t);
  const s=open('a');let allowed=true,soul='old';
  const appGate=budget.forWorld('a',()=>soul,c=>c.worldInstanceId==='a' && allowed);
  const g=live(s,{appGate});
  assert.equal((await g.run(lease('wrong'),q,never)).reason,'unauthorized');
  allowed=Promise.resolve(true);
  assert.equal((await g.run(lease('a','async'),q,never)).reason,'shared-budget');
  allowed=true;
  const stale=await g.run(lease('a'),q,async({permit})=>{soul='new';assert.equal(permit(100),false);throw Error('stale');});
  assert.equal(stale.ok,false);
  const result=await g.run(lease('a','paused'),q,async({permit})=>{assert.ok(permit(10));allowed=false;return reply;});
  assert.equal(result.reason,'stale');
  assert.equal(attempt(host,last(s.db).id).subjectKey,'new');
  assert.equal(budget.view().spent,0.00012);
  allowed=true;
  const current=await g.run(lease('a','valid'),q,async({permit})=>{assert.ok(permit(1));return reply;});
  assert.ok(current.ok);
  const c={...lease('a','valid'),attemptId:current.attemptId};
  assert.equal(g.valid(c),true);soul='other';assert.equal(g.valid(c),false);
  const b=open('b');
  const guarded=gate(b,{tx:fn=>{
    const result=b.tx(fn);
    if (last(b.db)?.state==='possible' && budget.view().version===0) budget.configure({version:0,dayCap:0});
    return result;
  }});
  let sent=0;
  const denied=await guarded.run(lease('b'),q,()=>{sent++;return synthetic();});
  assert.equal(sent,0);assert.equal(denied.reason,'shared-budget');assert.equal(budget.view().pending,0);
});

test('R16 I04 · registry failure, failed handoff and interrupted terminal projection recover without resending',async t=>{
  const {open,budget,host,live,port}=setup(t);
  const a=open('a');
  const g=live(a);
  host.db.exec(`CREATE TRIGGER reject_reserve BEFORE INSERT ON universe_attempts BEGIN SELECT RAISE(ABORT,'fail'); END`);
  assert.equal((await g.run(lease('a'),q,never)).reason,'storage');
  assert.equal(last(a.db).state,'released');
  host.db.exec('DROP TRIGGER reject_reserve');
  a.db.exec(`CREATE TRIGGER reject_permit BEFORE INSERT ON gate_handoff BEGIN SELECT RAISE(ABORT,'fail'); END`);
  const failed=await g.run(lease('a','two'),q,async({permit})=>{permit(4096);throw Error('unsent');});
  assert.equal(failed.ok,false);assert.equal(budget.view().pending,0);
  a.db.exec('DROP TRIGGER reject_permit');
  host.db.exec(`CREATE TRIGGER reject_finish BEFORE UPDATE ON universe_attempts WHEN NEW.state='settled' BEGIN SELECT RAISE(ABORT,'fail'); END`);
  const send=async({permit})=>{assert.ok(permit(1000));return reply;};
  assert.equal((await g.run(lease('a','three'),q,send)).reason,'storage');
  assert.throws(()=>checkLedger(a.db,host.db,'a'),incomplete);
  assert.equal(budget.view().pending,0.004072);
  host.db.exec('DROP TRIGGER reject_finish');
  a.close();const reopened=open('a'),next=live(reopened);
  assert.equal(budget.view().spent,0.00012);assert.equal(budget.view().pending,0);
  assert.equal((await next.run(lease('a','three'),q,never)).reason,'duplicate');
  port('a').reconcile(reopened.db);assert.equal(budget.view().spent,0.00012);
  checkLedger(reopened.db,host.db,'a');
});

test('R16 I04 · late timeout exceptions and meters update only the original UTC bucket',async t=>{
  const {clock,open,host,budget,live}=setup(t);
  const a=open('a'),b=open('b');
  const slow=async s=>{
    const g=live(s),wait=Promise.withResolvers();
    const c={...lease(s.worldInstanceId),expiresAt:clock.ms+25};
    const result=await g.run(c,q,({permit})=>{assert.ok(permit(100));return wait.promise;});
    assert.equal(result.reason,'unknown');
    return {wait,g,c,id:last(s.db).id};
  };
  const [x,y]=await Promise.all([slow(a),slow(b)]);
  assert.equal(budget.view().pending,0.006344);
  assert.equal(budget.view().priorPending,undefined);
  clock.ms=day+10;assert.equal(budget.view().pending,0);
  assert.deepEqual(budget.view().priorPending,{count:2,amount:0.006344});
  assert.equal(budget.view({history:false}).priorPending,undefined);
  y.wait.reject(Object.assign(Error('bad meter'),{code:'PENGUIN_METER'}));
  x.wait.resolve(reply);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempt(host,x.id).actual,120);assert.equal(attempt(host,x.id).bucket,0);
  assert.equal(x.g.valid({...x.c,attemptId:x.id}),false);
  assert.equal(attempt(host,y.id).worst,1002048);
  assert.deepEqual(budget.view().priorPending,{count:1,amount:1.002048});
  assert.equal(attempt(host,y.id).state,'unknown');assert.equal(y.g.stats().quarantined,1);
  clock.ms=500;assert.equal(budget.view().spent,0);assert.equal(budget.view().resetAt,2*day);
});

test('R16 I04 · host tasks share the app cap without a resident or a world',async t=>{
  const {host,budget}=setup(t);
  const verify=()=>checkLedger(host.db,host.db,null);
  verify(); // no management gate installed yet
  const appGate=budget.forWorld(null,null,c=>c.subjectKind==='management');
  const g=createGate({...host,policy:penguinPolicy,selectModel:()=>model,authorize:()=>true,appGate});
  const task={...lease('ema-universe-v1','draft'),subjectKind:'management',personaId:'owner'};
  budget.configure({version:0,dayCap:0.003175});
  const r=await g.run(task,q,async({permit})=>{assert.ok(permit(100));return reply;});
  assert.ok(r.ok,r.reason);
  const receipt=attempt(host,r.attemptId);
  assert.equal(receipt.worldInstanceId,null);assert.equal(receipt.subjectKey,'host:owner');
  assert.equal(budget.view().spent,0.00012);
  assert.equal((await g.run({...task,turnId:'second'},q,never)).reason,'shared-budget');
  assert.equal(budget.view().denied,true);
  verify(); // includes a local-only denial
  host.db.exec("UPDATE universe_attempts SET actual=0 WHERE worldInstanceId IS NULL");
  assert.throws(verify,incomplete);
});

test('R16 I04 · legacy high water survives an empty UTC day, host rollback and a cold registry reopen',async t=>{
  const {clock,open,host,budget,port}=setup(t);
  const legacy='seaside-town-1',a=open(legacy);
  a.db.exec(`CREATE TABLE town_budget_shared(singleton,dayCap,dayCalls);
    INSERT INTO town_budget_shared VALUES(1,NULL,NULL);
    CREATE TABLE town_people(id); CREATE TABLE town_spending(attemptId,persona)`);
  const opts={policy:fixturePolicy,authorize:()=>true};
  const old=createGate({...a,...opts});
  const paid=await old.run(lease(legacy,'past'),q,synthetic);
  assert.ok(paid.ok);
  const pending=await old.run(lease(legacy,'uncertain'),q,async()=>{throw Error('lost receipt');});
  assert.equal(pending.reason,'unknown');
  const hold=last(a.db);
  clock.ms=day+1234;old.recover(); // no attempt on the high-water day
  clock.ms=1000;
  budget.configure({version:0,dayCap:0.001042});
  port(legacy).reconcile(a.db,true);
  assert.equal(budget.view().resetAt,2*day);
  assert.equal(attempt(host,paid.attemptId),undefined);
  assert.equal(attempt(host,hold.id).state,'unknown');
  assert.equal(attempt(host,hold.id).bucket,0);
  checkLedger(a.db,host.db,legacy);
  host.close();

  const registry=open('host'),next=applicationBudget(registry);
  const gate=s=>createGate({...s,...opts,appGate:next.forWorld(s.worldInstanceId,()=> 'alice',()=>true)});
  assert.equal(next.view().resetAt,2*day);
  assert.equal(next.view().pending,0);
  assert.equal(next.view().remaining,0.001042);
  assert.deepEqual(next.view().priorPending,{count:1,amount:hold.worst/1e6});
  const b=open('b');
  assert.equal((await gate(b).run(lease('b'),q,never)).reason,'shared-budget');
  assert.equal(last(b.db).state,'released');
  checkLedger(b.db,registry.db,'b');
  clock.ms=day+2000;
  const current=await gate(a).run(lease(legacy,'today'),q,synthetic);
  assert.ok(current.ok,current.reason);
  assert.equal(attempt(registry,current.attemptId).bucket,1);
  clock.ms=2*day+100;
  next.forWorld(legacy,()=> 'alice',()=>true).reconcile(a.db,true);
  assert.equal(next.view().resetAt,3*day);
  checkLedger(a.db,registry.db,legacy);
  registry.db.prepare('DELETE FROM universe_attempts WHERE attemptId=?').run(current.attemptId);
  assert.throws(()=>checkLedger(a.db,registry.db,legacy),incomplete); // cutoff cannot move on reopen
});

test('R16 I04 · read-only reconciliation checks both sides by attempt ID, including outstanding holds',async t=>{
  const {open,host,gate,budget}=setup(t);
  const a=open('a'),g=gate(a),verify=()=>checkLedger(a.db,host.db,'a');
  const wait=Promise.withResolvers();
  const pending=g.run(lease('a'),q,()=>wait.promise);
  verify();
  assert.equal(budget.view().pending,0.001042);
  wait.resolve(synthetic());assert.ok((await pending).ok);
  verify();
  for (const [db,sql] of [
    [a.db,"UPDATE gate_attempt SET world='other'"],
    [a.db,'DELETE FROM gate_attempt'],
    [host.db,'DELETE FROM universe_attempts'],
    ...["worldInstanceId='other'","requestKey='other'",'bucket=bucket+1',"state='metered'",'actual=0','worst=worst+1',
      'budgetRevision=budgetRevision+1'].map(change=>[host.db,`UPDATE universe_attempts SET ${change}`]),
  ]) {
    db.exec('SAVEPOINT mismatch');
    try {db.exec(sql);assert.throws(verify,incomplete,sql);}
    finally {db.exec('ROLLBACK TO mismatch; RELEASE mismatch');}
  }
  a.db.exec('PRAGMA query_only=ON');host.db.exec('PRAGMA query_only=ON');
  verify();
  checkLedger(host.db,host.db,null);
  assert.throws(()=>checkLedger(host.db,host.db,'b'),incomplete);
});
