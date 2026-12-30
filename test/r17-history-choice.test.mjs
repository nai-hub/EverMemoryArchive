// R17-14. Real installation, autonomous scheduler, native SDK calls and two
// phases of residence. Only generation is a stand-in; no model or channel.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {universeFixture} from './r16-universe-fixture.mjs';
import {sdk,tool,data} from './ab-fixture.mjs';
import {choiceCatalogVersion,perceptionCatalogVersion} from '../src/tool-catalog.mjs';

async function setup(t,extra={}) {
  const requests=[],outputs=[],steps=[];
  const f=await universeFixture(t,{bodyRule:2,idleRhythm:'legacy30m',sleepConsolidation:false,
    catalogVersion:perceptionCatalogVersion,choiceCatalog:choiceCatalogVersion,...extra,
    sdk:{...sdk,toolCallOutput(args){outputs.push(JSON.parse(args.output));return sdk.toolCallOutput(args);}},
    generate:async({wire,permit})=>{
      assert.ok(permit(Buffer.byteLength(wire)));
      const input=data(JSON.parse(wire));requests.push(input);
      return {inputUnits:100,outputUnits:30,value:[steps.shift()?.(input.plan.choices)??sdk.assistantText('')]};
    }},new Date(2026,5,1,12).getTime());
  const {req,preview,read}=f;
  for (let i=0;i<3;i++) await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [a,b,c]=await f.list();await f.add(a,'alice');
  const view=async(w=b)=>(await preview(w)).candidates[0]?.choice;
  async function proposal(action='invite',w=b) {
    const {ref,source,target,generation}=await f.command(w,'alice');
    const command={requestId:randomUUID(),ref,source,target,generation,version:(await view(w))?.version??0,action};
    return {command,result:await req('world/proposal',w,command)};
  }
  async function voluntary(proposalRef,w=b) {
    return {...await f.command(w,'alice'),confirmation:'voluntary',proposalRef};
  }
  async function choose(decision,args) {
    const n=requests.length,offset=outputs.length;
    if (decision) steps.push(v=>decision==='propose'?
      tool('rememberIntent',args??{operation:'propose',destinationRef:v.destinations[0].destinationRef}):
      tool('respond',args??{decision,proposalRef:v.proposals[0].proposalRef}));
    const [{nextAt}]=read(a,"SELECT nextAt FROM town_people WHERE id='alice'");
    await f.pulse(Math.max(1,Math.ceil((nextAt-f.config.clock())/1000)));
    assert.equal(requests.length-n,decision?2:1,JSON.stringify([requests[n]?.plan?.choices,outputs.slice(offset)]));
    assert.equal(outputs.length-offset,decision?1:0);
    return {choices:requests[n].plan.choices,receipt:outputs[offset]};
  }
  const history=()=>read(a,'SELECT * FROM town_choices ORDER BY version');
  return {...f,a,b,c,view,proposal,voluntary,choose,requests,outputs,history,steps};
}

test('R17-14 · only introduced destinations, native proposal, no arrival until explicit confirmation and receipt',async t=>{
  const f=await setup(t),{req,a,b,read}=f;
  assert.equal((await f.view()).status,'none');
  const {command,result}=await f.proposal('introduce');
  assert.deepEqual(await req('world/proposal',b,command),result);
  assert.equal(result.status,'introduced');assert.equal(f.requests.length,0);
  const {choices,receipt}=await f.choose('propose');
  assert.equal(choices.destinations.length,1);assert.deepEqual(choices.proposals,[]);
  assert.doesNotMatch(JSON.stringify(choices),/worldInstanceId|soulId|personaId|generation/);
  assert.equal(receipt.choice,'propose');assert.equal(receipt.status,'committed');
  assert.equal(read(null,'SELECT * FROM soul_transfers').length,0);
  const v=await f.view();assert.equal(v.status,'proposed');
  const order=await f.voluntary(v.proposalRef);
  const done=await req('world/transfer',b,order);assert.equal(done.stage,'DONE');assert.equal(done.cause,'voluntary');
  assert.deepEqual(await req('world/transfer',b,order),done);
  const [ack]=read(null,'SELECT * FROM transfer_confirmations');
  assert.equal(ack.choiceReceipt,f.history().at(-1).receiptId);
  assert.equal(ack.transferId,done.transferId);assert.equal(ack.choiceVersion,v.version);
  assert.equal(read(a,'SELECT * FROM world_effects WHERE receipt_id=?',ack.choiceReceipt).length,0);
  assert.equal(read(b,"SELECT stage FROM town_passages WHERE transferId=?",done.transferId)[0].stage,'ARRIVED');
  assert.equal(read(a,'SELECT count(*) n FROM gate_attempt')[0].n,2);
});

test('R17-14 · silence, defer, late response, refusal, explicit administrative cause, no automatic switch',async t=>{
  const f=await setup(t),{a,b,req,read}=f;
  const {result}=await f.proposal();
  const silent=await f.choose();
  assert.equal(silent.choices.proposals.length,1);
  assert.deepEqual(await f.view(),result);
  await req('world/transfer',b,await f.voluntary(result.proposalRef),409);
  const deferred=await f.choose('defer');assert.equal(deferred.receipt.proposalStatus,'deferred');
  const later=await f.view();assert.equal(later.status,'deferred');
  await req('world/transfer',b,await f.voluntary(later.proposalRef),409);
  const stale=await f.choose('accept',{decision:'accept',proposalRef:deferred.choices.proposals[0].proposalRef});
  assert.equal(stale.receipt.status,'rejected');assert.deepEqual(await f.view(),later);
  await f.choose('decline');assert.equal((await f.view()).status,'declined');
  assert.equal(f.history().length,3);
  assert.equal(read(null,'SELECT * FROM soul_transfers').length,0);
  const cmd=await f.command(b,'alice'),{confirmation,...incomplete}=cmd;
  await req('world/transfer',b,incomplete,400);
  await req('world/transfer',b,{...cmd,proposalRef:result.proposalRef},400);
  const moved=await req('world/transfer',b,cmd);
  assert.equal(moved.cause,'administrative');assert.equal(moved.stage,'DONE');
  assert.equal(read(null,'SELECT choiceReceipt FROM transfer_confirmations')[0].choiceReceipt,null);
  assert.equal(read(a,'SELECT count(*) n FROM gate_attempt')[0].n,7);
});

for (const change of ['withdraw','revoke','expire','target','reinstall','revision']) {
  test(`R17-14 · accepted permission invalidated by ${change}; one proposal, no implicit move`,async t=>{
    const f=await setup(t),{a,b,c,req}=f;
    const {result}=await f.proposal();await f.choose('accept');
    const accepted=await f.view();assert.equal(accepted.status,'accepted');
    assert.notEqual(accepted.proposalRef,result.proposalRef);
    await req('world/transfer',c,await f.voluntary(accepted.proposalRef,c),409);
    let dest=b;
    if (change==='withdraw') {
      const {choices}=await f.choose('withdraw');assert.deepEqual(choices.proposals[0].decisions,['withdraw']);
      assert.equal((await f.view()).status,'withdrawn');
    } else if (change==='revoke') {
      await f.proposal('revoke');assert.equal((await f.view()).status,'revoked');
    } else if (change==='expire') {
      f.advance((accepted.expiresAt-f.config.clock())/1000);assert.equal((await f.view()).status,'expired');
    } else if (change==='target') {
      await f.proposal('invite',c);assert.equal((await f.view(c)).status,'invited');assert.equal((await f.view()).status,'none');
    } else if (change==='revision') {
      await f.proposal();assert.equal((await f.view()).status,'invited');
    } else {
      await f.close();delete f.config.options.choiceCatalog;await f.boot();
      [,dest]=await f.list();assert.equal(await f.view(dest),null);
      await f.close();f.config.options.choiceCatalog=choiceCatalogVersion;await f.boot();
      [,dest]=await f.list();assert.equal((await f.view(dest)).status,'revoked');
    }
    await req('world/transfer',dest,await f.voluntary(accepted.proposalRef,dest),409);
    assert.deepEqual(f.read(null,'SELECT * FROM transfer_confirmations'),[]);
    assert.equal(f.read(null,'SELECT worldInstanceId FROM soul_residency')[0].worldInstanceId,a.worldInstanceId);
  });
}

test('R17-14 · no installation grant or missing capability never means acceptance',async t=>{
  for (const extra of [{choiceCatalog:true},{choiceCatalog:undefined}]) {
    const f=await setup(t,extra),{b,req}=f;
    assert.equal(await f.view(),null);
    const {ref,source,target,generation}=await f.command(b,'alice');
    await req('world/proposal',b,{ref,source,target,generation,version:0,action:'invite'},503);
    assert.equal((await f.choose()).choices,undefined);
    await req('world/transfer',b,await f.voluntary('unsupported'),409);
  }
});

test('R17-14 · restart preserves choice; competing operator commands consume it once, no cross-generation reuse',async t=>{
  const f=await setup(t);await f.proposal();await f.choose('accept');
  const {proposalRef}=await f.view();await f.close();await f.boot();
  const [a,b]=await f.list();assert.equal((await f.view(b)).proposalRef,proposalRef);
  const first=await f.voluntary(proposalRef,b),second={...first,requestId:randomUUID()};
  const [ok]=await Promise.all([f.req('world/transfer',b,first),f.req('world/transfer',b,second,409)]);
  assert.equal(ok.stage,'DONE');assert.equal(ok.cause,'voluntary');
  assert.deepEqual(await f.req('world/transfer',b,first),ok);
  await f.req('world/transfer',a,await f.command(a,'alice'));
  await f.req('world/transfer',b,await f.voluntary(proposalRef,b),409);
  assert.equal(f.read(null,"SELECT count(*) n FROM transfer_confirmations WHERE cause='voluntary'")[0].n,1);
});

test('R17-14 · lost source acknowledgement reserves the global request, even across restart',async t=>{
  const f=await setup(t);
  await f.edit(null,`CREATE TRIGGER lose BEFORE INSERT ON universe_commands WHEN json_extract(NEW.result,'$.status')='invited'
    BEGIN SELECT RAISE(ABORT,'fault'); END`);
  let [,b]=await f.list();
  const {confirmation,...cmd}=await f.command(b,'alice');
  const invite={...cmd,action:'invite',version:0};
  await f.req('world/proposal',b,invite,503);assert.equal(f.history().length,1);
  await f.edit(null,'DROP TRIGGER lose');[,b]=await f.list();
  await f.req('world/transfer',b,{...await f.command(b,'alice'),requestId:cmd.requestId},409);
  const receipt=await f.req('world/proposal',b,invite);
  assert.deepEqual(receipt,await f.view(b));assert.equal(f.history().length,1);
});

test('R17-14 · pre-revocation batch is not a current choice even without a new model attempt',async t=>{
  const {protectUniverse,verifyUniverse,recoverUniverse}=await import('../src/town-archive.mjs');
  const f=await setup(t);await f.proposal();await f.choose('accept');await f.close();
  const {folder,projectId}=f.config,spec={folder,projectId};
  const {name}=await protectUniverse(spec);
  await f.boot();const [,b]=await f.list();await f.proposal('revoke',b);await f.close();
  assert.throws(()=>verifyUniverse({...spec,name,current:true}),/STALE_BATCH/);
  assert.throws(()=>recoverUniverse({...spec,name,target:folder+'/isolated'}),/STALE_BATCH/);
});

for (const roomType of ['public','private']) test(`R17-22 B · ${roomType} can choose on an actual invitation without moving`,async t=>{
  const f=await setup(t),{req,a,read}=f;
  await f.proposal();
  const state=await f.state(a),room=roomType==='public'?'public':state.people.find(p=>p.id==='alice').session;
  const reply=async decision=>{
    const start=f.outputs.length;
    if (decision) f.steps.push(v=>decision==='propose'?
      tool('rememberIntent',{operation:decision,destinationRef:v.destinations[0].destinationRef}):
      tool('respond',{decision,proposalRef:v.proposals[0].proposalRef}));
    await req('message',a,{room,text:'下午好',mention:room==='public'?'alice':null,version:(await f.state(a)).version});
    await f.pulse(16);
    assert.equal(f.outputs.length-start,decision?1:0);
    if (decision) assert.equal(f.outputs.at(-1).choice,decision);
    return (await f.view()).status;
  };
  assert.equal(await reply(),'invited');
  assert.equal(await reply('defer'),'deferred');
  assert.equal(await reply('accept'),'accepted');
  assert.equal(await reply('withdraw'),'withdrawn');
  await f.proposal();
  assert.equal(await reply('decline'),'declined');
  await f.proposal('introduce');
  assert.equal(await reply('propose'),'proposed');
  assert.equal(read(null,'SELECT * FROM soul_transfers').length,0);
  assert.equal(read(a,"SELECT * FROM town_messages WHERE sender='alice'").length,0);
  assert.equal(f.history().length,8);
});
