import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {delivery} from '../src/delivery.mjs';
import {lifeOpportunities} from '../src/life-opportunities.mjs';

const WORLD='d-opportunity-world',PERSON='d-opportunity-person',OTHER='d-opportunity-other';
function fixture(t) {
  let host=1_900_000_000_000,tick=1000,n=0,turnNo=0;
  const store=openStore({file:':memory:',projectId:'d-opportunity-project',worldInstanceId:WORLD,clock:()=>host});
  t.after(()=>store.close());
  const actors=runtime(store);
  actors.register({personaId:PERSON,profile:'baseline',tools:['recall']});
  actors.register({personaId:OTHER,profile:'baseline',tools:['recall']});
  const bus=delivery({...store,person:actors.person,scopeOf:actors.scopeOf});
  const opportunities=lifeOpportunities({...store,person:actors.person,clock:()=>tick});
  const route=(label,personaId)=>({channelPluginId:'internal',accountRef:'owner',externalConversationRef:`conversation-${label}`,
    ownerId:'owner',audienceRef:personaId,scope:'direct',senderRef:'owner',bindingVersion:1});
  function turn(label='a',personaId=PERSON) {
    const wakeId=actors.signal({personaId,sourceId:`source-${++turnNo}`,contentRef:'message',deadline:host+500000,
      route:route(label,personaId)});
    const ack=actors.consume(wakeId);assert.equal(ack.outcome,'queued');assert.equal(actors.confirm(ack),true);
    const c=actors.claim(personaId,ack.turnId);assert.ok(c);return c;
  }
  function publish(c,kind,visible,{recipient=PERSON,worldShared=false}={}) {
    const eventId=`op-event-${++n}`,receiptId=`op-receipt-${n}`;
    store.tx(()=>bus.publish({schemaVersion:1,eventId,receiptId,worldInstanceId:WORLD,personaId:PERSON,
      turnId:c.turnId,rootEventId:c.rootEventId,type:kind,occurredAt:tick,visible,worldShared},
      [{recipientRef:recipient,purpose:'memory',visible}]));
    bus.drain();
    assert.equal(store.db.prepare(`SELECT state FROM outbox WHERE eventId=? AND consumerId='personal'
      AND recipientRef=? AND purpose='memory'`).get(eventId,recipient).state,'confirmed');
    return eventId;
  }
  return {...store,actors,bus,opportunities,turn,publish,advanceHost:ms=>{host+=ms;},
    advanceWorld:s=>{tick+=s;},counts:()=>({stimuli:store.db.prepare('SELECT count(*) n FROM stimuli').get().n,
      turns:store.db.prepare('SELECT count(*) n FROM turns').get().n})};
}

test('G13 · production I08 tables classify, merge and attach only to an existing exact-scope/root turn',t=>{
  const f=fixture(t),c=f.turn('private-a');
  f.publish(c,'item.consumed',{status:'committed',action:'drink',item:'水',portions:1,body:{hunger:'low',thirst:'low',fatigue:'low'}});
  f.advanceWorld(1);
  f.publish(c,'item.consumed',{status:'committed',action:'drink',item:'水',portions:1,body:{hunger:'moderate',thirst:'low',fatigue:'low'}});
  f.advanceWorld(1);
  const significant=f.publish(c,'item.consumed',{status:'committed',action:'drink',item:'水',portions:1,body:{hunger:'high',thirst:'low',fatigue:'low'}});
  f.advanceWorld(1);
  f.publish(c,'plan.changed',{status:'blocked',goal:'去书房'});
  f.advanceWorld(1);
  f.publish(c,'invitation.changed',{status:'received',operation:'respond',state:'superseded',revision:2});
  const before=f.counts();
  assert.deepEqual(f.opportunities.scan(),{checked:5,eligible:1,merged:2,ignored:2});
  assert.deepEqual(f.counts(),before);
  assert.equal(f.db.prepare('SELECT count(*) n FROM life_opportunities').get().n,1);
  assert.deepEqual(f.db.prepare(`SELECT disposition,count(*) n FROM life_opportunity_sources
    GROUP BY disposition ORDER BY disposition`).all().map(r=>({...r})),[
    {disposition:'baseline',n:1},{disposition:'eligible',n:1},{disposition:'merged',n:2},{disposition:'small_change',n:1},
  ]);
  for(let i=0;i<100;i++) assert.equal(f.opportunities.observe({eventId:significant,personaId:PERSON}).status,'duplicate');
  assert.equal(f.db.prepare('SELECT replays FROM life_opportunity_sources WHERE eventId=?').get(significant).replays,100);
  assert.equal(f.db.prepare('SELECT count(*) n FROM life_opportunities').get().n,1);
  assert.deepEqual(f.opportunities.attach({...c,sessionId:'forged-other-session'}),[]);
  const [view]=f.opportunities.attach(c);
  assert.ok(view.opportunityRef);
  assert.equal(view.sourceCount,3);
  assert.deepEqual(new Set(view.sources.map(s=>s.reasonClass)),
    new Set(['body_need_changed','action_blocked','appointment_changed']));
  assert.equal(f.opportunities.attach(c)[0].opportunityRef,view.opportunityRef);
  assert.deepEqual(f.counts(),before);
  assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table' AND name='gate_attempt'").get().n,0);
  assert.equal(f.opportunities.settle(c,view.opportunityRef,'refused'),true);
  assert.equal(f.opportunities.settle(c,view.opportunityRef,'refused'),true);
  assert.deepEqual({...f.db.prepare('SELECT state,terminalReason FROM life_opportunities').get()},
    {state:'resolved',terminalReason:'refused'});
  assert.equal(f.db.prepare('SELECT outcome FROM life_opportunity_outcomes').get().outcome,'refused');
});

test('G13 · a confirmed appointment change attaches to an already-existing recipient turn on the same causal root',t=>{
  const f=fixture(t),sender=f.turn('sender',PERSON);
  const eventId=f.publish(sender,'invitation.changed',{
    status:'received',operation:'respond',state:'superseded',revision:2,
  },{recipient:OTHER,worldShared:true});
  const wakeId=f.actors.signal({personaId:OTHER,sourceId:'existing-social-child',contentRef:'social:invitation',
    deadline:sender.rootDeadline,parentTaskRef:sender.turnId,worldCausal:true});
  const ack=f.actors.consume(wakeId);assert.equal(ack.outcome,'queued');assert.equal(f.actors.confirm(ack),true);
  const recipient=f.actors.claim(OTHER,ack.turnId);assert.ok(recipient);
  const before=f.counts();
  assert.equal(f.opportunities.observe({eventId,personaId:OTHER}).status,'eligible');
  assert.deepEqual(f.opportunities.attach(sender),[]);
  const [view]=f.opportunities.attach(recipient);
  assert.equal(view.sources[0].reasonClass,'appointment_changed');
  assert.equal(view.sourceCount,1);
  assert.deepEqual(f.counts(),before);
});

for (const outcome of ['resource_denied','call_failed']) test(`G13 · ${outcome} has a distinct durable outcome and no new turn`,t=>{
  const f=fixture(t),c=f.turn(outcome),eventId=f.publish(c,'activity.paused',{
    status:'paused',action:'read',reasonCode:'TOO_DARK',progress:2,total:5,
  });
  const before=f.counts();
  assert.equal(f.opportunities.observe({eventId,personaId:PERSON}).status,'eligible');
  const [view]=f.opportunities.attach(c);assert.ok(view);
  assert.equal(f.opportunities.settle(c,view.opportunityRef,outcome),true);
  assert.equal(f.db.prepare('SELECT outcome FROM life_opportunity_outcomes').get().outcome,outcome);
  assert.deepEqual(f.counts(),before);
});

test('G13 · runtime silence is reconciled as silence without retry or a replacement root',t=>{
  const f=fixture(t),c=f.turn('silent'),eventId=f.publish(c,'plan.changed',{status:'blocked',goal:'受阻'});
  assert.equal(f.opportunities.observe({eventId,personaId:PERSON}).status,'eligible');
  assert.equal(f.opportunities.attach(c).length,1);
  const before=f.counts();
  assert.equal(f.actors.finish(c,'silent'),true);
  assert.equal(f.opportunities.expire(),1);
  assert.equal(f.db.prepare('SELECT outcome FROM life_opportunity_outcomes').get().outcome,'silent');
  assert.deepEqual(f.counts(),before);
});

test('G13 · pending opportunities expire, revoke and withdraw with reasons and never transfer roots',t=>{
  const expired=fixture(t),c1=expired.turn('expire');
  const e1=expired.publish(c1,'plan.changed',{status:'blocked',goal:'旧机会'});
  assert.equal(expired.opportunities.observe({eventId:e1,personaId:PERSON}).status,'eligible');
  assert.equal(expired.actors.finish(c1,'silent'),true);
  const c2=expired.turn('new-root');
  assert.deepEqual(expired.opportunities.attach(c2),[]);
  expired.advanceHost(60001);
  assert.equal(expired.opportunities.expire(),1);
  assert.deepEqual({...expired.db.prepare('SELECT state,terminalReason FROM life_opportunities').get()},
    {state:'expired',terminalReason:'deadline'});

  const revoked=fixture(t),r=revoked.turn('revoke');
  const re=revoked.publish(r,'invitation.changed',{status:'received',operation:'respond',state:'withdrawn',revision:2});
  assert.equal(revoked.opportunities.observe({eventId:re,personaId:PERSON}).status,'eligible');
  assert.equal(revoked.actors.rotate(PERSON,1,{enabled:false,tools:[]}),true);
  assert.equal(revoked.opportunities.expire(),1);
  assert.deepEqual({...revoked.db.prepare('SELECT state,terminalReason FROM life_opportunities').get()},
    {state:'revoked',terminalReason:'disabled'});

  const invalid=fixture(t),iv=invalid.turn('invalid-source');
  const ie=invalid.publish(iv,'plan.changed',{status:'blocked',goal:'来源失效'});
  assert.equal(invalid.opportunities.observe({eventId:ie,personaId:PERSON}).status,'eligible');
  invalid.db.prepare('DELETE FROM scope_proof WHERE wakeId=?').run(iv.triggerRef);
  assert.equal(invalid.opportunities.expire(),1);
  assert.deepEqual({...invalid.db.prepare('SELECT state,terminalReason FROM life_opportunities').get()},
    {state:'revoked',terminalReason:'source_invalid'});

  const withdrawn=fixture(t),w=withdrawn.turn('withdraw');
  const we=withdrawn.publish(w,'activity.ended',{status:'cancelled',action:'read',reasonCode:'NOT_AVAILABLE',progress:2,total:5});
  assert.equal(withdrawn.opportunities.observe({eventId:we,personaId:PERSON}).status,'eligible');
  const [view]=withdrawn.opportunities.attach(w);
  assert.equal(withdrawn.opportunities.withdraw(w,view.opportunityRef,'source_withdrawn'),true);
  assert.deepEqual({...withdrawn.db.prepare('SELECT state,terminalReason FROM life_opportunities').get()},
    {state:'withdrawn',terminalReason:'source_withdrawn'});
  assert.equal(withdrawn.db.prepare('SELECT count(*) n FROM facts').get().n,1);
});

test('G13 · expired source, unsupported/micro evidence and invalid outcomes cannot manufacture opportunities',t=>{
  const f=fixture(t),c=f.turn('negative');
  const baseline=f.publish(c,'item.consumed',{status:'committed',action:'drink',item:'水',portions:1,body:{hunger:'low',thirst:'low',fatigue:'low'}});
  const tiny=f.publish(c,'item.consumed',{status:'committed',action:'drink',item:'水',portions:1,body:{hunger:'moderate',thirst:'low',fatigue:'low'}});
  assert.equal(f.opportunities.observe({eventId:baseline,personaId:PERSON}).status,'baseline');
  assert.equal(f.opportunities.observe({eventId:tiny,personaId:PERSON}).status,'small_change');
  assert.equal(f.db.prepare('SELECT count(*) n FROM life_opportunities').get().n,0);
  const blocked=f.publish(c,'plan.changed',{status:'blocked',goal:'稍后'});
  f.advanceHost(600001);
  assert.equal(f.opportunities.observe({eventId:blocked,personaId:PERSON}).status,'expired');
  assert.equal(f.db.prepare('SELECT count(*) n FROM life_opportunities').get().n,0);
  assert.equal(f.opportunities.settle(c,'not-a-real-ref','completed'),false);
  assert.equal(f.opportunities.scan().checked,0);
});

test('G13 · a page of broken proofs is isolated once and does not starve later confirmed sources',t=>{
  const f=fixture(t),bad=f.turn('bad');
  for(let i=0;i<32;i++) f.publish(bad,'plan.changed',{status:'blocked',goal:'旧行程'});
  f.actors.finish(bad,'silent');
  f.db.prepare('DELETE FROM scope_proof WHERE wakeId=?').run(bad.triggerRef);
  const fresh=f.turn('fresh');f.publish(fresh,'plan.changed',{status:'blocked',goal:'新行程'});
  const before=f.counts();
  assert.equal(f.opportunities.scan().ignored,32);
  assert.equal(f.db.prepare("SELECT count(*) n FROM life_opportunity_sources WHERE disposition='invalid_source'").get().n,32);
  assert.equal(f.opportunities.scan().eligible,1);assert.equal(f.opportunities.scan().checked,0);
  assert.equal(f.opportunities.attach(fresh).length,1);assert.deepEqual(f.counts(),before);
});

test('G13 · a failing projection has three local attempts, no orphan opportunity and no model work',t=>{
  const f=fixture(t),c=f.turn('broken');f.publish(c,'plan.changed',{status:'blocked',goal:'失败'});
  const before=f.counts();
  f.db.exec(`CREATE TRIGGER reject_source BEFORE INSERT ON life_opportunity_sources BEGIN SELECT RAISE(IGNORE); END`);
  for (let attempt=1;attempt<=3;attempt++) {
    assert.equal(f.opportunities.scan().ignored,1);
    assert.equal(f.db.prepare("SELECT attempts FROM cleanup_failures WHERE job='life-scan'").get().attempts,attempt);
    assert.equal(f.db.prepare('SELECT count(*) n FROM life_opportunities').get().n,0);
    f.advanceHost(5000);
  }
  assert.equal(f.opportunities.scan().checked,0);
  assert.equal(f.db.prepare("SELECT state FROM cleanup_failures WHERE job='life-scan'").get().state,'NEEDS_ATTENTION');
  assert.deepEqual(f.counts(),before);
});

test('G13 · all 120 sources remain linked, with a bounded view and one root',t=>{
  const f=fixture(t),c=f.turn('merge');
  for(let i=0;i<120;i++) f.publish(c,'plan.changed',{status:'blocked',goal:`行程${i}`});
  const before=f.counts();
  assert.deepEqual(Array.from({length:5},()=>f.opportunities.scan().checked),[32,32,32,24,0]);
  const [view]=f.opportunities.attach(c);
  assert.equal(view.sourceCount,120);assert.equal(view.sources.length,8);
  assert.deepEqual(f.counts(),before);
  assert.equal(f.db.prepare('SELECT count(*) n FROM life_opportunities').get().n,1);
});
