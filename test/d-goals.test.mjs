import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,tool,world,data,result,sdk,settings} from './ab-fixture.mjs';
import {lifeCatalogVersion,toolCatalogDigest,toolCatalogVersion,townTools,catalogSnapshot,validToolSet} from '../src/tool-catalog.mjs';
import {toolDefinition,lifeV2Definition,validV2,validArgs} from '../src/life-tools.mjs';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';

async function fixture(t,seed=world) {
  let tick=1000;
  const f=setup(t,{world:seed,budgetMode:'observe',worldClock:()=>tick});
  for(const who of ['aa','bb']) {
    await f.add(who);
    await f.send('settings',settings(who,{budget:10}));
  }
  f.step=async n=>{tick+=n;f.wait(6);await f.pulse(false);};
  f.ask=async (op,who='aa',status='committed')=>{
    let answer,input,error;
    f.wait(6);
    await f.say(f.one('SELECT session FROM town_people WHERE id=?',who).session,'如果你愿意，可以去广场看看');
    f.reply.push(i=>{input=data(i);try{return op(input);}catch(e){error=e;throw e;}},
      i=>{answer=result(i);return sdk.assistantText('收到');});
    const outcome=await f.pulse(false);
    if (error) throw error;
    assert.equal(outcome,'completed');
    assert.equal(answer?.status,status,JSON.stringify(answer));
    return {answer,input};
  };
  f.count=()=>f.one('SELECT count(*) n FROM commitment_effects').n;
  return f;
}
const say=text=>({scene})=>tool('say',{text,targetRef:scene.actors[0].actorRef});
const move=name=>({scene})=>tool('move',{destinationRef:scene.destinations.find(d=>d.name.includes(name)).destinationRef});
const promise=(action,more=()=>({}),deadline=1600)=>d=>tool('rememberIntent',{operation:'commit',
  sourceRef:d.plan.sources.find(i=>i.source===(action==='say'?'social.spoken':'currentLetter')).sourceRef,
  text:'约好试一试',action,deadline,...more(d.scene)});
const link=plan=>plan.commitments.find(c=>c.status==='open').commitmentRef;
const schedule=({scene,plan})=>tool('changePlan',{operation:'add',goalRef:scene.destinations.find(d=>d.name==='小厨房').destinationRef,
  planRef:plan.planRef,commitmentRef:link(plan),timeWindow:{startAt:1010,endAt:1050,timeZone:'UTC'}});

for(const departure of [true,false]) test(`G12 V-B08 · separate promise, rescheduled travel, unrelated action, peer left=${departure}`,async t=>{
  const f=await fixture(t);
  await f.ask(say('下次在厨房告诉我'),'bb');
  const {answer}=await f.ask(promise('say'));
  assert.ok(answer.commitmentRef);
  assert.equal(f.one('SELECT count(*) n FROM appointments').n,0);
  await f.ask(schedule,'aa','scheduled');
  const before=f.one('SELECT * FROM appointments');
  assert.equal(JSON.parse(before.goal).commitmentId,f.one('SELECT commitmentId FROM commitments').commitmentId);
  await f.ask(({plan})=>tool('changePlan',{operation:'reschedule',itemRef:plan.items[0].itemRef,planRef:plan.planRef,
    commitmentRef:link(plan),timeWindow:{startAt:1020,endAt:1060,timeZone:'UTC'}}),'aa','scheduled');
  assert.equal(f.one('SELECT revision FROM appointments WHERE itemId=?',before.itemId).revision,2);
  await f.ask(move('小厨房'),'bb');
  const n=f.requests.length;
  await f.step(10);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='aa'").place,'study');
  await f.step(10);
  assert.equal(f.requests.length,n);
  assert.equal(f.one('SELECT state FROM appointments').state,'completed');
  assert.ok(f.one('SELECT activityId FROM plan_outcomes').activityId);
  assert.equal(f.count(),0);
  const {input}=await f.ask(say('做到了'));
  assert.equal(f.count(),0);
  if (departure) await f.ask(move('书房'),'bb');
  await f.ask(({scene,plan})=>tool('say',{text:'做到了',targetRef:(scene.actors??input.scene.actors)[0].actorRef,
    commitmentRef:link(plan)}),'aa',departure?'rejected':'committed');
  assert.equal(f.count(),departure?0:1);
  if (!departure) {
    const proof=f.one(`SELECT e.evidenceId,p.peerId,w.response FROM commitment_effects e JOIN social_event_peers p USING(eventId)
      JOIN world_calls w ON w.receipt_id=e.receipt WHERE p.personaId='aa'`);
    assert.equal(proof.peerId,'bb');assert.deepEqual(JSON.parse(proof.response).evidenceIds,[proof.evidenceId]);
    const {input}=await f.ask(()=>tool('observe',{}),'aa','observed');
    assert.equal(input.plan.commitments[0].status,'fulfilled');
  }
});

test('G12 · revised and withdrawn promises keep their original source and invalidate earlier travel authority',async t=>{
  const f=await fixture(t);
  await f.ask(say('明天见'),'bb');
  const old=await f.ask(promise('say'));
  await f.ask(schedule,'aa','scheduled');
  await f.ask(()=>tool('rememberIntent',{operation:'withdrawCommitment',commitmentRef:old.answer.commitmentRef}),'aa','rejected');
  await f.ask(({plan})=>tool('rememberIntent',{operation:'reviseCommitment',commitmentRef:link(plan),text:'再考虑一下',deadline:1500}));
  await f.ask(({plan})=>tool('rememberIntent',{operation:'withdrawCommitment',commitmentRef:link(plan)}));
  await f.step(15);
  assert.equal(f.one('SELECT count(*) n FROM life_opportunities WHERE rootEventId=(SELECT rootEventId FROM appointments)').n,0);
  assert.equal(f.one('SELECT count(DISTINCT source) n FROM commitments').n,1);
  assert.equal(f.one('SELECT count(*) n FROM commitments').n,3);
  assert.equal(f.one('SELECT state FROM appointments').state,'blocked');
  assert.equal(f.count(),0);
  assert.equal(f.one("SELECT place FROM world_actors WHERE id='aa'").place,'study');
});

for (const mode of ['linked','unlinked','late']) test(`G12 · only an associated terminal page before deadline fulfills (${mode})`,async t=>{
  const seed=structuredClone(world);seed.items[0].pages=['one','two'];
  const f=await fixture(t,seed),item=scene=>({itemRef:scene.items.find(i=>i.pages===2).itemRef});
  await f.ask(promise('read',item,mode==='late'?1120:1121));
  await f.ask(({scene,plan})=>tool('read',{...item(scene),...(mode!=='unlinked'&&{commitmentRef:link(plan)})}),'aa','accepted');
  assert.equal(f.count(),0);
  await f.step(60);assert.equal(f.count(),0);
  await f.restart();await f.step(60);
  assert.equal(f.one('SELECT progress FROM mat_cursors').progress,2);
  assert.equal(f.count(),mode==='linked'?1:0);
  if(mode==='linked') assert.equal(f.one(`SELECT json_extract(fact,'$.effect.page') page FROM commitment_effects
    JOIN mat_effects USING(evidenceId,eventId)`).page,2);
});

test('G12 V-W19 · same place, different book and shelf, only explicit matching physical storage counts',async t=>{
  const seed=structuredClone(world);
  for (const id of ['shelf-1','shelf-2']) seed.objects.push({id,name:id,rule:1,shape:'storage',placeId:'study',opened:true,capacity:4,fixed:true});
  for (const id of ['book-3','book-4']) seed.objects.push({id,name:id,rule:1,shape:'solid',placeId:'study'});
  const f=await fixture(t,seed);
  const args=(s,name='book-3',shelf='shelf-1')=>({itemRef:[...s.inventory,...s.items].find(i=>i.name===name).itemRef,
    destinationRef:s.items.find(i=>i.name===shelf).destinationRef});
  await f.ask(promise('put',args));
  for (const name of ['book-3','book-4']) await f.ask(({scene})=>tool('take',{itemRef:args(scene,name).itemRef}));
  await f.ask(({scene,plan})=>tool('put',{...args(scene,'book-4'),commitmentRef:link(plan)}),'aa','rejected');
  await f.ask(({scene})=>tool('put',args(scene,'book-4')));
  await f.ask(({scene,plan})=>tool('put',{...args(scene,'book-3','shelf-2'),commitmentRef:link(plan)}),'aa','rejected');
  assert.equal(f.count(),0);
  await f.ask(({scene,plan})=>tool('put',{...args(scene),commitmentRef:link(plan)}));
  const fact=JSON.parse(f.one('SELECT fact FROM world_effects w JOIN commitment_effects c ON w.evidence_id=c.evidenceId').fact);
  assert.equal(fact.changes.to.inside,'shelf-1');assert.equal(fact.objectRef,'book-3');
});

test('G17 · independently interpreted social evidence and a fresh one-sided clarification',async t=>{
  const f=await fixture(t);
  await f.ask(say('可能要下雨了'),'bb');
  const interpret=({plan})=>tool('rememberIntent',{operation:'interpret',sourceRef:plan.sources[0].sourceRef,text:'我不确定',
    polarity:'neutral',dimension:'trust',uncertain:true});
  await f.ask(interpret);
  assert.equal(f.one("SELECT count(*) n FROM relationship_evidence WHERE ownerPersonaId='bb'").n,0);
  await f.ask(interpret,'bb');
  const clarify=({plan})=>tool('rememberIntent',{operation:'clarify',priorRef:plan.relations[0].priorRef,
    sourceRef:plan.sources[0].sourceRef,text:'明白了',polarity:'positive',dimension:'trust'});
  await f.ask(clarify,'aa','rejected');
  await f.ask(say('我只是猜的'),'bb');
  await f.ask(clarify);
  const rows=f.db.prepare('SELECT * FROM relationship_evidence ORDER BY rowid').all();
  assert.equal(rows.length,3);assert.equal(rows[0].clarifiedByVersion,2);assert.equal(rows[1].clarifiedByVersion,null);
  assert.equal(rows[2].clarifiesVersion,1);assert.equal(rows[2].ownerPersonaId,'aa');
  assert.notEqual(rows[0].eventId,rows[2].eventId);
  assert.equal(rows[0].evidenceId,rows[1].evidenceId);
});

test('G07 · v1 remains frozen and extensions require a separately approved digest and current lease',t=>{
  const store=openStore({file:':memory:',projectId:'p',worldInstanceId:'w',clock:()=>1000});t.after(()=>store.close());
  const rt=runtime({...store,projectId:'p',worldInstanceId:'w',validReminder:()=>true});
  rt.register({personaId:'a',profile:'a',tools:townTools,catalogVersion:toolCatalogVersion});
  assert.equal(toolCatalogDigest(),'942969b99886ade3ea5e64164e8f5959465cb244dcf2267b18d7d42fa870c846');
  const v1=catalogSnapshot([toolDefinition('read')]);
  const v2=catalogSnapshot([lifeV2Definition('read')],'persona',lifeCatalogVersion);
  assert.equal(validToolSet(rt.person('a'),v1),true);assert.equal(validToolSet(rt.person('a'),v2),false);
  const next={enabled:true,tools:townTools,catalogVersion:lifeCatalogVersion};
  assert.throws(()=>rt.rotate('a',1,next),/INVALID_POLICY/);
  const {previewDigest}=rt.previewToolMigration('a',1,next);
  assert.ok(rt.authorizeToolMigration('a',1,{...next,previewDigest}));
  assert.equal(validToolSet(rt.person('a'),v1),false);assert.equal(validToolSet(rt.person('a'),v2),true);
  assert.equal(validArgs('read',{itemRef:'a',choice:'voluntary'}),false);
  assert.equal(validV2('read',{itemRef:'a',choice:'voluntary',alternatives:42}),false);
  assert.equal(validV2('read',{itemRef:'a',choice:'voluntary',commitmentRef:'x'}),false);
});
