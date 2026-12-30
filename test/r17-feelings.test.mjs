// R17-11: real in-memory registry, protected journal and cognition writers.
// Only the event deliveries and pending native calls are synthetic here.
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {cognition} from '../src/cognition.mjs';
import {digest,runtime} from '../src/runtime.mjs';
import {perceptionTownTools,perceptionCatalogVersion} from '../src/tool-catalog.mjs';
import {personalMemory} from '../src/soul-memory.mjs';
import {soulProvenance} from '../src/soul-provenance.mjs';

import {universeFixture} from './r16-universe-fixture.mjs';
import {sdk,tool,data,result} from './ab-fixture.mjs';

const hope={targetSubjectId:'bb',eventId:'joint',evidenceId:'end-proof',source:'activity.ended',occurredAt:90,
  dimension:'trust',polarity:'positive',uncertain:false,interpretation:'我很期待再一起做事'};
const doubt={...hope,polarity:'negative',uncertain:true,interpretation:'我也担心进度又跟不上'};
const later={...hope,eventId:'heard',source:'social.spoken',occurredAt:99,evidenceId:'speech-proof',interpretation:'我重新想过了'};
const forget=cognitionRef=>({operation:'forget',cognitionRef});

function fixture(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-feelings-'));
  t.after(()=>tmp.remove());
  const open=worldInstanceId=>openStore({file:':memory:',worldInstanceId,projectId:'test',clock:()=>100000});
  const registry=open('registry'),local=open('bay'),{db}=local;
  t.after(()=>{local.close();registry.close();});
  registry.db.exec("CREATE TABLE soul_registry(soulId TEXT PRIMARY KEY); INSERT INTO soul_registry VALUES('aa'),('bb')");
  const personal=personalMemory({store:registry,folder:tmp.path,create:true});
  const actors=runtime(local);
  for (const personaId of ['aa','bb']) {
    actors.register({personaId,profile:personaId,tools:perceptionTownTools,catalogVersion:perceptionCatalogVersion});
    registry.tx(()=>personal.birth(personaId,'bay',personaId,1));
  }
  const port=personal.world('bay',p=>p.generation===1,id=>id);
  port.bind(db,()=>100);
  const tx=fn=>port.transaction(local,fn);
  const inputs=soulProvenance(db);
  const wake=actors.signal({personaId:'aa',sourceId:'life',contentRef:'initiative',deadline:160000});
  actors.confirm(actors.consume(wake));
  const c={...actors.claim('aa'),attemptId:'attempt'};
  db.exec(`CREATE TABLE town_presence(personaId,soulId,generation,state);
    INSERT INTO town_presence VALUES('aa','aa',1,'PRESENT'),('bb','bb',1,'PRESENT');
    CREATE TABLE world_seed(ref_key TEXT); INSERT INTO world_seed VALUES('fixture');
    CREATE TABLE native_calls(turnId,callId,digest,attemptId,state,PRIMARY KEY(turnId,callId))`);
  tx(()=>inputs.begin(c,{scene:{},plan:{},chatInbox:[],memoryCues:{}},{background:true,portableBackground:true}));
  const memory=cognition({...local,tx,clock:()=>100,person:actors.person,personal:port,
    soulFor:id=>id,localFor:id=>id,relationPeer:(_,owner)=>owner==='aa'?'bb':'aa'});
  const receive=({eventId,source,occurredAt},description,personaId='aa')=>tx(()=>memory.ingest({
    personaId,permissionVersion:1,eventId,source,occurredAt,description,commitRef:`${eventId}-${personaId}`}));
  for (const who of ['aa','bb']) receive(hope,{status:'completed',action:'joint',goal:'整理书架',place:'屋内',joinedAt:10,endedAt:90},who);
  let serial=0;
  const remember=(args,patch={})=>tx(()=>{
    const callId='call'+(++serial);
    db.prepare("INSERT INTO native_calls VALUES(?,?,?,'attempt','pending')").run(c.turnId,callId,digest(['remember',args]));
    const result=memory.remember({...c,callId,...patch},args);
    db.prepare("UPDATE native_calls SET state='returned' WHERE callId=?").run(callId);
    return result;
  });
  const record=input=>tx(()=>memory.recordRelation(c,input));
  const clarify=(targetVersion,patch)=>tx(()=>memory.clarifyRelation(c,{...later,targetVersion,...patch}));
  const heard=()=>receive(later,{status:'heard',speaker:'乙',place:'屋内',text:'慢慢来',directed:true,muffled:false});
  const active=()=>memory.soulRelations(c).filter(r=>r.clarifiedByVersion==null);
  return {db,registry,port,c,memory,tx,record,clarify,remember,heard,active};
}

test('R17-11 · a joint fact supports opposite impressions, not a shared verdict or a sleep merge',t=>{
  const {db,port,memory,c,record,active}=fixture(t);
  const fact=port.list(c,'history')[0];
  const a=record(hope),b=record(doubt);
  assert.notEqual(a.version,b.version);
  for (const [item,receipt] of [[hope,a],[doubt,b]]) assert.deepEqual(record(item),{...receipt,replayed:true});
  assert.equal(db.prepare('SELECT evidenceId FROM relationship_evidence WHERE version=1').get().evidenceId,hope.evidenceId);
  assert.equal(db.prepare('SELECT count(*) n FROM relationship_evidence').get().n,2);
  assert.deepEqual(active().map(r=>[r.interpretation,r.evidenceId,!!r.uncertain]),[
    [doubt.interpretation,hope.evidenceId,true],[hope.interpretation,hope.evidenceId,false]]);
  assert.deepEqual(memory.soulRelations({...c,personaId:'bb'}),[]);
  assert.deepEqual(memory.soulRelations({...c,subjectId:'bb'}),[]);
  for (const id of ['aa','bb']) assert.deepEqual(port.page({schemaVersion:2,id,tab:'relations',cursor:null}).items,[]);
  const [scope]=memory.sleepConsolidationPlan('aa','night').scopes;
  assert.doesNotMatch(JSON.stringify(scope),/我很期待|我也担心/);
  memory.commitSleepConsolidation({...scope,summaryText:'一起整理书架',semanticTags:[],sourceEventIds:[fact.memoryId]});
  assert.deepEqual(active().map(r=>r.interpretation),[doubt.interpretation,hope.interpretation]);
  assert.deepEqual(port.list(c,'history')[0].body.description,fact.body.description);
});

test('R17-11 · a later clarification replaces only its uncertain target and keeps protected dependencies',t=>{
  const {c,port,tx,record,clarify,heard,active,remember}=fixture(t);
  record(hope);
  const old=record(doubt).version;
  const [before]=active();
  assert.ok(before.priorRef && before.cognitionRef);
  assert.throws(()=>clarify(old,hope),/FORBIDDEN/);
  heard();
  record({...later,polarity:'neutral',interpretation:'我记住了这次谈话'});
  const result=clarify(old);
  assert.deepEqual(clarify(old),{...result,replayed:true});
  assert.throws(()=>clarify(old,{interpretation:'再改一次'}),/CONFLICT/);
  assert.equal(remember(forget(before.cognitionRef)).status,'rejected');
  assert.deepEqual(active().map(r=>r.version),[result.version,3,1]);
  const source=port.list(c,'history').find(r=>r.sourceId===hope.eventId);
  tx(()=>port.put(c,{memoryId:source.memoryId,category:'history',expectedRevision:source.revision,status:'revoked'}));
  assert.deepEqual(active().map(r=>r.version),[3]);
  assert.throws(()=>record({...doubt,interpretation:'不同的解释'}),/FORBIDDEN/);
});

test('R17-11 · native forget fences the current version; replay cannot re-grant local evidence',t=>{
  const {db,registry,tx,port,memory,c,record,active,remember,heard,clarify}=fixture(t);
  const first=record(doubt);
  const [r]=active();
  assert.ok(r.cognitionRef);
  const request=forget(r.cognitionRef);
  for (const patch of [{leaseId:'stale'},{personaId:'bb'},{permissionVersion:2},{runtimeGeneration:2}]) {
    assert.equal(remember(request,patch).status,'rejected');
  }
  assert.equal(remember(forget(memory.soulRelations({...c,turnId:'another'})[0].cognitionRef)).status,'rejected');
  assert.equal(remember({...request,operation:'revise',value:'改写'}).status,'rejected');
  assert.equal(remember({items:[request,request]}).status,'rejected');
  tx(()=>memory.adopt(c,{plan:{relations:[{cognitionRef:r.cognitionRef}]}}));
  assert.equal(remember({operation:'store',kind:'relationship_note',subject:'合作',value:'我有些担心'}).status,'remembered');
  const notes=port.ownCognitions(c);
  assert.equal(notes[0].owner,false);assert.equal(notes[0].public,false);
  assert.equal(remember(request).status,'forgotten');
  assert.deepEqual(port.ownCognitions(c),notes);
  assert.equal(remember(request).status,'rejected');
  assert.equal(registry.db.prepare("SELECT status FROM memory_entries WHERE category='relation'").get().status,'forgotten');
  assert.equal(db.prepare('SELECT count(*) n FROM relationship_evidence').get().n,1);
  assert.deepEqual(active(),[]);
  assert.equal(memory.relationView(c,'bb').status,'unknown');
  assert.throws(()=>record(doubt),/FORBIDDEN/);
  heard();
  assert.throws(()=>clarify(first.version),/FORBIDDEN/);
  assert.deepEqual(active(),[]);
});

// S-DET: only generation is a stand-in. Use the actual SDK calls, I07
// participation receipts, I08 delivery, protected registry and I11 pages.
async function joint(t) {
  const steps=[],inputs=[],outputs=[];
  const f=await universeFixture(t,{sdk:{...sdk,toolCallOutput(args){
    outputs.push(JSON.parse(args.output));return sdk.toolCallOutput(args);
  }},generate:async({wire,permit})=>{
    assert.ok(permit(Buffer.byteLength(wire)));
    const request=JSON.parse(wire),input=data(request);inputs.push(input);
    const step=steps.shift();
    return {inputUnits:100,outputUnits:30,value:[step?step(input,request):sdk.assistantText('')]};
  }});
  await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [w]=await f.list();
  for (const id of ['aa','bb']) await f.add(w,id);
  async function act(id,...calls) {
    const [w]=await f.list();
    const state=await f.state(w),room=state.people.find(p=>p.id===id).session;
    await f.req('message',w,{room,mention:null,version:state.version,text:'最近如何？'});
    const index=inputs.length,start=outputs.length;
    steps.push(...calls);await f.pulse(6);
    assert.equal(steps.length,0);assert.equal(outputs.length-start,calls.length);
    return {input:inputs[index],statuses:outputs.slice(start).map(r=>r.status)};
  }
  const invite=await act('aa',({scene,plan})=>tool('invite',{targetRef:scene.actors[0].actorRef,goalRef:scene.place.destinationRef,
    timeWindow:{startAt:plan.observedAt+12,endAt:plan.observedAt+100,timeZone:'UTC'}}));
  assert.deepEqual(invite.statuses,['committed']);
  const response=await act('bb',({scene})=>tool('respond',{invitationRef:scene.invitations[0].invitationRef,decision:'accept'}));
  assert.deepEqual(response.statuses,['committed']);
  const start=await act('aa',({scene})=>tool('startJoint',{invitationRef:scene.invitations[0].invitationRef}));
  assert.deepEqual(start.statuses,['accepted']);
  await f.pulse(100);
  const interpret=({dimension,polarity,uncertain,interpretation})=>({plan})=>tool('rememberIntent',{operation:'interpret',
    sourceRef:plan.sources.find(r=>r.interpretationOnly).sourceRef,dimension,polarity,uncertain,text:interpretation});
  return {f,w,act,interpret};
}

test('R17-11 · native joint interpretations, selective forgetting and restart in an ACTIVE installation',async t=>{
  const {f,w,act,interpret}=await joint(t);
  assert.deepEqual((await act('aa',interpret(hope),interpret(doubt),interpret(hope))).statuses,['committed','committed','committed']);
  const [participant]=f.read(w,"SELECT endEventId,endEvidenceId FROM joint_participants WHERE personaId='aa'");
  const originals=f.read(null,`SELECT r.body FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision)
    WHERE e.category='relation' AND e.status='active'`).map(r=>JSON.parse(r.body));
  assert.equal(originals.length,2);
  for (const r of originals) assert.deepEqual([r.eventId,r.evidenceId],[participant.endEventId,participant.endEvidenceId]);
  assert.equal(f.read(w,`SELECT 1 FROM personal_interpretations p JOIN native_calls n ON p.receipt=n.receiptId
    WHERE p.owner='aa' AND n.state='returned'`).length,2);
  const peer=await act('bb');
  assert.doesNotMatch(JSON.stringify(peer.input),/我很期待|我也担心/);
  for (const id of ['aa','bb']) {
    const page=await f.req('growth',w,{schemaVersion:2,id,tab:'relations',cursor:null});
    assert.doesNotMatch(JSON.stringify(page),/我很期待|我也担心|cognitionRef/);
  }
  const own=await act('aa',({plan})=>tool('remember',forget(plan.relations.find(r=>r.uncertain).cognitionRef)));
  assert.deepEqual(own.input.plan.relations.map(r=>r.text),[doubt.interpretation,hope.interpretation]);
  assert.deepEqual(own.statuses,['forgotten']);
  await f.close();await f.boot();
  const next=await act('aa',interpret(doubt));
  assert.deepEqual(next.statuses,['rejected']);
  assert.deepEqual(next.input.plan.relations.map(r=>r.text),[hope.interpretation]);
  assert.deepEqual(f.read(null,"SELECT status FROM memory_entries WHERE category='relation' ORDER BY status").map(r=>r.status),['active','forgotten']);
});

test('R17-11 · a same-turn viewPlan impression caps visibility without making a separate assertion dependent',async t=>{
  const {f,w,act,interpret}=await joint(t);
  const {input,statuses}=await act('aa',interpret(doubt),
    ({plan})=>tool('viewPlan',{timeWindow:{startAt:plan.observedAt,endAt:plan.observedAt+600,timeZone:'UTC'}}),
    (_,request)=>tool('remember',{operation:'store',kind:'relationship_note',subject:'合作',value:result(request).relations[0].text}));
  assert.deepEqual(input.plan.relations,[]);
  assert.deepEqual(statuses,['committed','plan','remembered']);
  const calls=f.read(w,`SELECT n.turnId,json_extract(w.origin,'$.name') name FROM native_calls n
    JOIN world_calls w ON w.receipt_id=n.receiptId WHERE n.state='returned' ORDER BY n.rowid DESC LIMIT 3`).reverse();
  assert.deepEqual(calls.map(r=>r.name),['rememberIntent','viewPlan','remember']);
  assert.equal(new Set(calls.map(r=>r.turnId)).size,1);
  const [source]=f.read(null,"SELECT memoryId FROM memory_entries WHERE category='relation' AND status='active'");
  const [note]=f.read(null,`SELECT e.memoryId,g.owner,g.public,json_extract(r.body,'$.value') value,
      EXISTS(SELECT 1 FROM memory_sources d WHERE d.soulId=e.soulId AND d.memoryId=e.memoryId
        AND d.revision=e.revision AND d.dependsOn=?) linked
    FROM memory_entries e JOIN memory_grants g USING(soulId,memoryId,revision)
      JOIN memory_revisions r USING(soulId,memoryId,revision)
    WHERE e.category='cognition' AND json_extract(r.body,'$.kind')='relationship_note'`,source.memoryId);
  assert.equal(note.value,doubt.interpretation);
  const visible=async()=>{
    const page=await f.req('growth',w,{schemaVersion:2,id:'aa',tab:'relations',cursor:null});
    return JSON.stringify(page).includes(doubt.interpretation);
  };
  const before=await visible();
  const original=await act('aa',({plan})=>tool('remember',forget(plan.relations[0].cognitionRef)));
  assert.deepEqual(original.statuses,['forgotten']);
  const after=await visible();
  const [derived]=f.read(null,'SELECT status FROM memory_entries WHERE memoryId=?',note.memoryId);
  assert.deepEqual({owner:note.owner,public:note.public,linked:note.linked,before,after,status:derived.status},
    {owner:0,public:0,linked:0,before:false,after:false,status:'active'});
  assert.equal(f.read(w,'SELECT 1 FROM soul_turn_sources WHERE turnId=? AND memoryId=?',calls[0].turnId,source.memoryId).length,1);
  assert.equal(f.read(null,'SELECT status FROM memory_entries WHERE memoryId=?',source.memoryId)[0].status,'forgotten');
});

test('R17-11 · a native interpretation stays private in the same SDK turn without rereading the plan',async t=>{
  const {f,w,act,interpret}=await joint(t);
  const {statuses}=await act('aa',interpret(doubt),()=>tool('remember',{operation:'store',kind:'relationship_note',
    subject:'合作',value:doubt.interpretation}));
  assert.deepEqual(statuses,['committed','remembered']);
  const [note]=f.read(null,`SELECT e.memoryId,g.owner,g.public FROM memory_entries e JOIN memory_grants g USING(soulId,memoryId,revision)
    JOIN memory_revisions r USING(soulId,memoryId,revision) WHERE e.category='cognition' AND json_extract(r.body,'$.kind')='relationship_note'`);
  assert.ok(note);assert.equal(note.owner+note.public,0);
  assert.equal(f.read(w,"SELECT 1 FROM soul_turn_sources WHERE category='relation'").length,1);
  assert.equal(f.read(null,'SELECT 1 FROM memory_sources WHERE memoryId=?',note.memoryId).length,0);
});
