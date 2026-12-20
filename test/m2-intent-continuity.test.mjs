import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setup,tool,sdk,data,result} from './ab-fixture.mjs';
import {personalIntentions,previewSoloIntentions,carrySoloIntention} from '../src/cognition.mjs';
import {previewM2M3Upgrade} from '../src/town-upgrade.mjs';
import {sceneCatalogVersion} from '../src/tool-catalog.mjs';

function inspect(db,fn) {
  db.exec('BEGIN');
  try {return fn();} finally {db.exec('ROLLBACK');}
}
const preview=(f,authorizeTools=true)=>inspect(f.db,()=>previewM2M3Upgrade({
  ...f.args,db:f.db,worldInstanceId:'seaside-town-1',authorizeTools,
}));
const create=text=>()=>tool('rememberIntent',{operation:'create',text});
const silent=()=>sdk.assistantText('');
const originals=['独处甲','独处乙'];
async function fixture(t) {
  const f=setup(t);
  f.room=(await f.add('solo')).people[0].session;
  f.wait(1800);
  f.reply.push(...originals.map(create),silent);
  assert.equal(await f.pulse(),'silent');
  assert.equal(f.one('SELECT count(*) n FROM intentions').n,2);
  return f;
}
const all=(f,table)=>f.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();

test('M2/M3 · one approved transition, three restarts, no private disclosure, fresh solo edits',async t=>{
  const f=await fixture(t);
  const plan=preview(f), before=all(f,'intentions');
  assert.deepEqual(plan.intentions.map(i=>i.intentId),before.map(i=>i.intentId).sort());
  for (const i of plan.intentions) {
    assert.deepEqual(Object.keys(i).sort(),['intentId','permissionVersion','personaId','proof','revision']);
    assert.match(i.proof,/^[a-f0-9]{64}$/);
  }
  const history=()=>['intent_scope','world_calls','native_calls','facts','fact_scope','wake_scope','scope_proof','gate_attempt'].map(k=>all(f,k));
  const prior=history(),requests=f.requests.length;
  Object.assign(f.args,{m2m3Approval:plan.approval,bodyRule:2,catalogVersion:sceneCatalogVersion});
  for (let n=0;n<3;n++) {
    await f.restart();
    assert.equal(preview(f).status,'applied');
    assert.deepEqual(all(f,'intentions').map(r=>({...r})),before.map(r=>({...r,permissionVersion:2})));
    assert.deepEqual(history(),prior);
    assert.equal(all(f,'tool_migrations').length,1);
    assert.equal(f.requests.length,requests);
  }
  await f.say(f.room,'私聊');
  f.reply.push(()=>sdk.assistantText('好'));
  assert.equal(await f.pulse(false),'completed');
  assert.deepEqual(data(f.requests.at(-1)).plan.intentions,[]);
  for (const text of originals) assert.ok(!JSON.stringify(f.requests.at(-1)).includes(text));

  f.wait(1800);
  let visible;
  f.reply.push(i=>{
    visible=data(i).plan.intentions;
    const intentRef=visible.find(v=>v.text===originals[0]).intentRef;
    return tool('rememberIntent',{operation:'revise',intentRef,text:'修改后'});
  },()=>tool('rememberIntent',{operation:'withdraw',intentRef:visible.find(v=>v.text===originals[1]).intentRef}),silent);
  assert.equal(await f.pulse(),'silent');
  assert.deepEqual(visible.map(v=>v.text).sort(),[...originals].sort());
  assert.ok(visible.every(v=>v.scope==='session'));
  assert.deepEqual(f.requests.slice(-2).map(i=>result(i).status),['committed','committed']);
  assert.deepEqual(all(f,'intentions').map(i=>[i.intentId,i.text,i.active,i.revision]),
    [[before[0].intentId,'修改后',1,2],[before[1].intentId,originals[1],0,2]]);
});

test('M2/M3 · fail closed on unproven origin, changed scope, unknown state or excessive inventory',async t=>{
  const f=await fixture(t), {db}=f, {actors}=preview(f);
  assert.throws(()=>previewSoloIntentions(db,actors),/UPGRADE_CONFLICT/);
  for (const patch of [{previewDigest:null},{previewDigest:'other'},{runtimeGeneration:2},{enabled:0}]) {
    inspect(db,()=>assert.throws(()=>previewSoloIntentions(db,[{...actors[0],...patch}]),/UPGRADE_CONFLICT/));
  }
  for (const sql of [
    "UPDATE intentions SET active=2", "UPDATE intentions SET scope='personal'", "UPDATE intentions SET revision=2",
    "UPDATE intentions SET permissionVersion=2", "UPDATE intentions SET text='替换'", "UPDATE intentions SET reconsiderAt=1",
    "UPDATE intentions SET expiresAt=1", "UPDATE intentions SET sourceEventId='other'", "UPDATE intentions SET targetId='x'",
    "UPDATE intent_scope SET sessionId='room'", "UPDATE wake_scope SET sessionId='room'", 'UPDATE wake_scope SET bindingVersion=1',
    "UPDATE wake_scope SET reminderId='item'", "UPDATE scope_proof SET proof='invalid'", "UPDATE turns SET rootEventId='x'",
    "UPDATE stimuli SET runtimeGeneration=2", "UPDATE stimuli SET permissionVersion=2", "UPDATE stimuli SET contentRef='changed'",
    "UPDATE world_calls SET origin=json_set(origin,'$.name','say')", "UPDATE world_calls SET origin='{'",
    "UPDATE world_calls SET response=json_set(response,'$.visible.operation','revise')", "UPDATE native_calls SET state='rejected'",
    "UPDATE facts SET kind='plan.changed'", "UPDATE facts SET streamSeq=2", "UPDATE fact_scope SET sessionId='room'",
    'UPDATE fact_scope SET bindingVersion=1',
    `WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<31)
     INSERT INTO intentions(intentId,personaId,permissionVersion,text,revision,active,receiptId)
     SELECT 'extra'||x,'solo',1,'extra',1,1,'extra' FROM n`,
  ]) inspect(db,()=>{
    db.exec(sql);
    assert.throws(()=>previewSoloIntentions(db,actors),/UPGRADE_CONFLICT/,sql);
  });
  await f.say(f.room,'私聊');
  f.reply.push(create('私聊意愿'),()=>sdk.assistantText('好'));
  assert.equal(await f.pulse(false),'completed');
  assert.equal(all(f,'intentions').length,3);
  assert.throws(()=>preview(f),/UPGRADE_CONFLICT/);
});

test('M2/M3 · stale approval, changed host grant or second-row CAS fault rolls everything back',async t=>{
  const f=await fixture(t),{db}=f;
  const plan=preview(f), [first]=plan.intentions;
  assert.throws(()=>carrySoloIntention(db,first),/UPGRADE_CONFLICT/);
  inspect(db,()=>assert.throws(()=>carrySoloIntention(db,first),/UPGRADE_CONFLICT/));
  const baseline=()=>['people','intentions','tool_migrations','mat_bodies','cognition_continuity','gate_attempt'].map(k=>all(f,k));
  const before=baseline();
  Object.assign(f.args,{m2m3Approval:preview(f,false).approval,bodyRule:2,catalogVersion:sceneCatalogVersion});
  await assert.rejects(f.restart(),/STALE_UPGRADE/);
  assert.deepEqual(baseline(),before);
  f.args.m2m3Approval=plan.approval;
  db.exec('UPDATE facts SET occurredAt=occurredAt+1');
  assert.notEqual(preview(f).approval,plan.approval);
  await assert.rejects(f.restart(),/STALE_UPGRADE/);
  db.exec('UPDATE facts SET occurredAt=occurredAt-1');
  for (const mutation of [
    `AFTER INSERT ON tool_migrations BEGIN UPDATE tool_migrations SET previewDigest='other'; END`,
    `AFTER INSERT ON tool_migrations BEGIN UPDATE facts SET occurredAt=occurredAt+1; END`,
    `BEFORE UPDATE OF permissionVersion ON intentions WHEN EXISTS(SELECT 1 FROM intentions WHERE permissionVersion=2)
      BEGIN SELECT RAISE(IGNORE); END`,
  ]) {
    db.exec('CREATE TRIGGER changed '+mutation);
    await assert.rejects(f.restart(),/UPGRADE_CONFLICT/);
    assert.deepEqual(baseline(),before);
    assert.deepEqual(preview(f),plan);
    db.exec('DROP TRIGGER changed');
  }
  await f.restart();
  inspect(db,()=>assert.throws(()=>carrySoloIntention(db,first),/UPGRADE_CONFLICT/));
});

test('M2/M3 · legacy empty v2 intention table is a read-only no-op',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  personalIntentions(db);
  const columns=()=>db.prepare('PRAGMA table_info(intentions)').all().map(r=>r.name);
  const old=columns();
  assert.ok(!old.includes('scope'));
  inspect(db,()=>{
    assert.deepEqual(previewSoloIntentions(db,[]),[]);
    assert.deepEqual(columns(),old);
  });
});
