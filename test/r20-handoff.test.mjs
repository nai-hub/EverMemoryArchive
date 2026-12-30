import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {openCore} from '../src/core.mjs';
import {fixturePolicy} from '../src/gate.mjs';
import {configuredToolPolicy,toolPolicy,coastCatalogVersion} from '../src/tool-catalog.mjs';
import {toolDefinition} from '../src/life-tools.mjs';
import {sdk,tool} from './ab-fixture.mjs';

// The domain port is a transaction-aware double. Everything from the SDK
// event to the turn set, gate, receipts, effects and self view is real.
function fixture(t,{projectId='ema-resident-lab',residentLab=true,six=true,installed=true}={}) {
  const options={projectId,worldInstanceId:'isolated',clock:()=>1000,file:':memory:'};
  const store=openStore(options), {db}=store;
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const attempts=[];
  const port={
    grants:{sage:1,tide:1},
    choices(personaId) {
      assert.ok(db.isTransaction);
      return ['接受','拒绝'].map(label=>({label,ref:`raw-token:${personaId}:${label}`,private:'not-visible'}));
    },
    execute(personaId,ref,{eventId,receiptId,tick}) {
      assert.ok(db.isTransaction);
      attempts.push({personaId,ref,eventId,receiptId,tick});
      db.prepare('INSERT INTO sample_effect VALUES(?,?)').run(eventId,receiptId);
      if (port.blocked) throw Error('BLOCKED');
      return ref.endsWith('拒绝')?'已拒绝，原物未转移。':'已收下风铃。';
    },
  };
  const policy={...fixturePolicy,rounds:3,textBytes:16384,outputUnits:1024,taskBudget:120000,rootBudget:120000,
    personaBudget:120000,worldBudget:120000,sharedBudget:120000};
  const core=openCore({...options,store,residentLab,policy,coastExchange:installed?port:undefined});
  t.after(()=>core.close());
  store.tx(()=>db.exec('CREATE TEMP TABLE sample_effect(eventId TEXT PRIMARY KEY,receiptId TEXT UNIQUE)'));
  core.advance(100);
  const places=['home','terrace','beach','square','market','garden'].slice(0,six?6:4).map(id=>({id,name:id,neighbors:[]}));
  const actors=['sage','tide'].map(personaId=>({personaId,placeId:'terrace',name:personaId}));
  for (const {personaId} of actors) core.register({personaId,profile:'演练角色',tools:['observe','say','move','rest','listen']});
  core.seed({actors,places,items:[]});
  async function run(personaId,...choices) {
    core.incoming(core.signal({personaId,sourceId:randomUUID(),contentRef:'initiative',deadline:61000}));
    const requests=[],outputs=[];
    const result=await core.run(personaId,{sdk,synthetic:async({wire})=>{
      const req=JSON.parse(wire);
      requests.push(req);
      for (const m of req.messages) if(m.type==='tool_call_output') outputs.push(JSON.parse(m.output));
      return choices.shift()?.(req.input.scene.handoffs) ?? sdk.assistantText('');
    }});
    assert.doesNotMatch(JSON.stringify(requests),/raw-token|not-visible|receiptId|eventId/);
    return {requests,outputs,...result};
  }
  return {core,one,port,run,attempts,store};
}

for (const [index,label] of ['接受','拒绝'].entries()) test(`R20-07 · native ${label}, same-key replay and exact scoped proof`,async t=>{
  const {core,one,run,attempts}=fixture(t);
  const prior=one("SELECT * FROM people WHERE personaId='sage'");
  const select=offers=>tool('handoff',{ref:offers[index].ref},'choice');
  const {requests,outputs,turnId}=await run('sage',select,select);
  assert.deepEqual(requests[0].input.scene.handoffs.map(a=>a.label),['接受','拒绝']);
  assert.ok(requests[0].tools.some(t=>t.name==='handoff'));
  assert.deepEqual(outputs,[0,1].map(()=>({status:'committed',action:'handoff',message:index?'已拒绝，原物未转移。':'已收下风铃。'})));
  assert.equal(attempts.length,1);
  const proof=one(`SELECT f.eventId,f.receiptId,w.response,w.origin,s.catalogVersion FROM native_calls n
    JOIN turn_tool_sets s USING(turnId) JOIN world_calls w ON w.receipt_id=n.receiptId
    JOIN world_effects e ON e.receipt_id=w.receipt_id JOIN facts f ON f.eventId=e.event_id
    JOIN sample_effect d ON d.receiptId=f.receiptId AND d.eventId=f.eventId
    WHERE n.state='returned' AND n.turnId=? AND n.callId='choice' AND f.kind='handoff.changed'`,turnId);
  assert.deepEqual(attempts[0],{personaId:'sage',ref:`raw-token:sage:${label}`,eventId:proof.eventId,receiptId:proof.receiptId,tick:100});
  assert.equal(proof.catalogVersion,coastCatalogVersion);
  assert.equal(JSON.parse(proof.origin).name,'handoff');
  assert.deepEqual(JSON.parse(proof.response).eventIds,[proof.eventId]);
  assert.equal(one("SELECT count(*) n FROM gate_attempt WHERE kind='text' AND state='settled'").n,3);
  core.drain();
  assert.deepEqual({...one('SELECT recipientRef,purpose,state FROM outbox WHERE eventId=?',proof.eventId)},
    {recipientRef:'sage',purpose:'view',state:'confirmed'});
  assert.deepEqual(one("SELECT * FROM people WHERE personaId='sage'"),prior);
  assert.equal(one('SELECT count(*) n FROM social_event_peers').n,0);
});

test('R20-07 · silence, stale or foreign ref, extra authority and domain refusal never transfer',async t=>{
  const {port,run,attempts,one}=fixture(t);
  let old;
  const silent=await run('sage',offers=>{old=offers[0].ref;return sdk.assistantText('');});
  assert.equal(silent.outcome,'silent');
  assert.equal(one('SELECT count(*) n FROM native_calls').n,0);
  const invalid=await run('tide',()=>tool('handoff',{ref:old}),a=>tool('handoff',{ref:a[1].ref,personaId:'sage'}));
  assert.deepEqual(invalid.outputs.map(o=>o.reasonCode),['NOT_AVAILABLE','INVALID_ARGUMENT']);
  assert.equal(attempts.length,0);
  port.blocked=true;
  const denied=await run('sage',offers=>tool('handoff',{ref:offers[1].ref}));
  assert.equal(denied.outputs[0].reasonCode,'NOT_AVAILABLE');
  assert.equal(attempts.length,1);
  assert.equal(one('SELECT count(*) n FROM sample_effect').n,0);
  assert.equal(one('SELECT count(*) n FROM world_effects').n,0);
  assert.equal(one("SELECT count(*) n FROM facts WHERE kind='handoff.changed'").n,0);
});

test('R20-07 · no default grant, installed catalog change, or legacy world activation',async t=>{
  assert.equal(toolDefinition('handoff'),undefined);
  assert.equal(toolPolicy('handoff'),undefined);
  assert.throws(()=>configuredToolPolicy(['handoff']));
  for (const config of [{six:false},{residentLab:false},{installed:false},{projectId:'ordinary'}]) {
    const {run,attempts}=fixture(t,config);
    const {requests,outputs}=await run('sage',()=>tool('handoff',{ref:'unissued'}));
    assert.ok(!requests[0].tools.some(t=>t.name==='handoff'));
    assert.equal(requests[0].input.scene.handoffs,undefined);
    assert.equal(outputs[0].reasonCode,'CAPABILITY_UNAVAILABLE');
    assert.equal(attempts.length,0);
  }
});

test('R20-07 · revoking the role during the SDK attempt invalidates the issued choice',async t=>{
  const {core,run,attempts,one}=fixture(t);
  const result=await run('sage',offers=>{
    core.rotate('sage',1,{enabled:false,tools:[]});
    return tool('handoff',{ref:offers[0].ref});
  });
  assert.equal(result.outcome,'STALE_VERSION');
  assert.equal(attempts.length,0);
  assert.equal(one('SELECT count(*) n FROM world_calls').n,0);
});

test('R20-07 · missing receipt rolls back domain mutation, event, and self delivery together',async t=>{
  const {store,run,attempts,one}=fixture(t);
  store.tx(db=>db.exec(`CREATE TEMP TRIGGER lost BEFORE INSERT ON world_calls BEGIN SELECT RAISE(IGNORE); END`));
  const result=await run('sage',offers=>tool('handoff',{ref:offers[0].ref}));
  assert.equal(result.outcome,'NEEDS_ATTENTION');
  assert.equal(attempts.length,1);
  for(const table of ['sample_effect','world_effects','world_calls','facts','outbox']) {
    assert.equal(one(`SELECT count(*) n FROM ${table}`).n,0,table);
  }
});

test('QA P1-3 · only a current explicit grant and intact lab tool scope may expose handoff',async t=>{
  for (const [tools,grant] of [[[],2],[['observe'],2],[['observe','say','move','rest','listen'],1]]) {
    const {core,port,run,attempts}=fixture(t);
    core.rotate('sage',1,{enabled:true,tools});
    port.grants.sage=grant;
    const {requests}=await run('sage');
    assert.equal(requests.length,1);
    assert.equal(requests[0].input.scene.handoffs,undefined);
    assert.ok(!requests[0].tools.some(t=>t.name==='handoff'));
    assert.equal(attempts.length,0);
  }
});

test('QA P1-3 · missing or revoked grant cannot mint or spend a handoff ref',async t=>{
  const {port,run,attempts,one}=fixture(t);
  delete port.grants.tide;
  const absent=await run('tide');
  assert.equal(absent.requests[0].input.scene.handoffs,undefined);
  await run('sage',offers=>{
    delete port.grants.sage;
    return tool('handoff',{ref:offers[0].ref});
  });
  assert.equal(attempts.length,0);
  assert.equal(one('SELECT count(*) n FROM world_calls').n,0);
});

test('QA P1-3 · revocation after domain execution rolls back the choice and receipt',async t=>{
  const {port,run,attempts,one}=fixture(t);
  const execute=port.execute;
  port.execute=(...args)=>{
    const message=execute(...args);
    delete port.grants.sage;
    return message;
  };
  const result=await run('sage',offers=>tool('handoff',{ref:offers[0].ref}));
  assert.equal(result.outcome,'NEEDS_ATTENTION');
  assert.equal(attempts.length,1);
  for (const table of ['sample_effect','world_calls','world_effects','facts','outbox']) {
    assert.equal(one(`SELECT count(*) n FROM ${table}`).n,0,table);
  }
});
