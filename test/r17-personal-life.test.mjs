import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,data,result,sdk,tool} from './ab-fixture.mjs';
import {perceptionCatalogVersion} from '../src/tool-catalog.mjs';

// R17-12 / S-DET. Only generation is a stand-in. No letters, injected wakes,
// private owner views or direct database writes: let the town select each actor.
async function town(t) {
  let tick=new Date(2026,5,1,12).getTime()/1000;
  const f=setup(t,{worldClock:()=>tick,bodyRule:2,catalogVersion:perceptionCatalogVersion,sleepConsolidation:false});
  for (const id of ['aa','bb']) await f.add(id);
  const {one}=f,all=(q,...args)=>f.db.prepare(q).all(...args);
  const count=table=>one(`SELECT count(*) n FROM ${table}`).n;
  function advance(seconds) {tick+=seconds;f.wait(seconds);}
  function next() {
    const {id,nextAt}=one('SELECT id,nextAt FROM town_people ORDER BY nextAt,id LIMIT 1');
    advance(Math.max(0,Math.ceil((nextAt-f.args.clock())/1000)));
    return id;
  }
  const a=next(),b=a==='aa'?'bb':'aa';
  const window={startAt:tick+12,endAt:tick+7200,timeZone:'UTC'};

  // Pair every native choice with the actual I04 attempt, I05 result and I07
  // receipt. An empty choice list is one decision, not a tool or a failure.
  async function turn(who,cause,...choices) {
    const before=f.requests.length,offset=f.outputs.length;
    const expression=choices.at(-1)?.expression;
    if (expression) choices.pop();
    let error;
    const finish=input=>sdk.assistantText(expression?expression(input):'');
    for (const choose of [...choices,finish]) f.reply.push(request=>{
      try {
        assert.equal(one("SELECT personaId FROM turns WHERE turnId=? AND state='running'",request.sessionId).personaId,who);
        return choose(data(request),request);
      } catch (e) {error=e;throw e;}
    });
    const outcome=await f.pulse();
    if (error) throw error;
    assert.equal(outcome,expression?'completed':'silent');
    const requests=f.requests.slice(before);
    assert.equal(requests.length,choices.length+1);
    const {sessionId:turnId}=requests[0];
    assert.ok(requests.every(r=>r.sessionId===turnId));
    const row=one(`SELECT t.*,s.contentRef,s.permissionVersion,s.runtimeGeneration FROM turns t JOIN stimuli s USING(wakeId) WHERE turnId=?`,turnId);
    assert.equal(row.personaId,who);
    if (cause) {
      const wake=one(`SELECT * FROM social_wakes WHERE wakeId=? AND recipientId=? AND outcome='queued'`,row.wakeId,who);
      assert.equal(wake.eventId,cause.eventIds[0]);
      assert.equal(row.parentTaskRef,wake.parentTurnId);
      assert.equal(row.rootEventId,wake.rootEventId);
    } else assert.equal(row.contentRef,'initiative');
    const attempts=all(`SELECT g.id,g.round,s.persona,s.source FROM gate_attempt g JOIN gate_handoff h USING(id)
      JOIN town_spending s ON s.attemptId=g.id WHERE g.state='settled' AND g.actual<=g.worst ORDER BY g.seq`);
    assert.equal(attempts.length,f.requests.length);
    assert.equal(count('gate_attempt'),attempts.length);
    assert.deepEqual(attempts.slice(before).map(r=>[r.round,r.persona,r.source]),requests.map((_,i)=>[i+1,who,row.rootEventId]));
    const ids=f.outputs.slice(offset).map(o=>o.payload.tool_call_id);
    assert.equal(one('SELECT count(*) n FROM native_calls WHERE turnId=?',turnId).n,new Set(ids).size);
    assert.equal(f.outputs.length,offset+choices.length);
    const receipts=f.outputs.slice(offset).map(({payload},i)=>{
      const callId=payload.tool_call_id;
      // A repeated callback must resolve against the original attempt.
      const attempt=attempts[before+ids.indexOf(callId)];
      const call=one(`SELECT w.origin,w.response FROM native_calls n JOIN world_calls w ON w.receipt_id=n.receiptId
        WHERE n.turnId=? AND n.callId=? AND n.attemptId=? AND n.state='returned' AND n.digest=w.payload_digest`,turnId,callId,attempt.id);
      assert.ok(call);
      const origin=JSON.parse(call.origin),r=JSON.parse(call.response);
      assert.equal(origin.personaId,who);
      assert.equal(origin.turnId,turnId);
      assert.equal(origin.callId,callId);
      assert.equal(origin.attemptId,attempt.id);
      assert.equal(origin.permissionVersion,row.permissionVersion);
      assert.equal(origin.runtimeGeneration,row.runtimeGeneration);
      assert.ok(requests[i].tools.some(d=>d.name===origin.name));
      assert.equal(r.callId,callId);
      assert.deepEqual(JSON.parse(payload.output),r.visible);
      assert.deepEqual(requests[i+1].messages.findLast(m=>m.payload?.type==='tool_call_output').payload,payload);
      return r;
    });
    return {input:data(requests[0]),receipts};
  }

  // I08: only a confirmed personal projection of this exact event counts.
  function views(receipt,kind,expected) {
    assert.equal(receipt.eventIds.length,1,JSON.stringify(receipt.visible));
    const [eventId]=receipt.eventIds;
    assert.ok(one('SELECT 1 FROM facts WHERE eventId=? AND receiptId=? AND kind=?',eventId,receipt.receiptId,kind));
    const rows=all(`SELECT h.personaId,h.projection FROM outbox o JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
      JOIN cognition_history h ON h.commitRef=i.commitRef AND h.eventId=i.eventId AND h.personaId=i.recipientRef
      WHERE o.eventId=? AND o.consumerId='personal' AND o.purpose='memory' AND o.state='confirmed' AND i.filtered=0`,eventId);
    assert.equal(rows.length,Object.keys(expected).length);
    assert.equal(one('SELECT count(*) n FROM cognition_history WHERE eventId=?',eventId).n,rows.length);
    const descriptions=Object.fromEntries(rows.map(r=>[r.personaId,JSON.parse(r.projection).description]));
    for (const [id,status] of Object.entries(expected)) assert.equal(descriptions[id].status,status);
    return descriptions;
  }
  function noJoint() {
    for (const table of ['joint_activities','joint_participants','appointments','commitments','relationship_evidence']) assert.equal(count(table),0,table);
    assert.equal(count(`cognition_history WHERE json_extract(projection,'$.description.action')='joint'`),0);
  }
  async function replay() {
    const snapshot=()=>['facts','inbox','cognition_history','world_calls','native_calls','joint_consents','joint_participants',
      'relationship_evidence','social_wakes','gate_attempt','gate_handoff'].map(count);
    const before=snapshot();
    await f.restart();
    for (let i=0;i<2;i++) assert.equal(await f.pulse(false),undefined);
    assert.deepEqual(snapshot(),before);
    assert.equal(count('gate_attempt'),f.requests.length);
    assert.equal(count('town_messages'),0);
    assert.equal(count('town_inputs'),0);
    assert.equal(count(`stimuli WHERE contentRef<>'initiative' AND contentRef NOT LIKE 'social:%'`),0);
  }
  return {...f,a,b,window,next,advance,turn,views,noJoint,replay,count,all};
}

const invite=timeWindow=>({scene})=>tool('invite',{targetRef:scene.actors[0].actorRef,goalRef:scene.place.destinationRef,timeWindow});
const respond=decision=>({scene})=>tool('respond',{invitationRef:scene.invitations[0].invitationRef,decision});
const start=({scene})=>tool('startJoint',{invitationRef:scene.invitations[0].invitationRef});
const say=text=>({scene})=>tool('say',{targetRef:scene.actors[0].actorRef,text});

async function proposal(f,decision,...after) {
  const {a,b}=f;
  const {receipts:[offer]}=await f.turn(a,null,invite(f.window));
  assert.equal(offer.visible.state,'open');
  const seen=f.views(offer,'invitation.changed',{[a]:'committed',[b]:'received'});
  assert.equal(seen[b].from,a);
  assert.deepEqual(seen[b].timeWindow,f.window);
  assert.equal(f.count('joint_consents'),1);
  assert.equal(f.one('SELECT personaId FROM joint_consents').personaId,a);
  f.noJoint();
  f.advance(6);
  const {input,receipts}=await f.turn(b,offer,...(decision?[respond(decision)]:[]),...after);
  assert.equal(input.scene.invitations[0].role,'recipient');
  assert.notEqual(input.scene.invitations[0].invitationRef,offer.visible.invitationRef);
  const state=!decision?'open':decision==='accept'?'accepted':'declined';
  const inv=f.one('SELECT * FROM world_invitations');
  assert.equal(inv.state,state);
  assert.equal(inv.acceptedByRecipient,+(state==='accepted'));
  if (decision) {
    const seen=f.views(receipts[0],'invitation.changed',{[b]:'committed',[a]:'received'});
    assert.equal(seen[a].decision,decision);
    assert.equal(seen[b].state,state);
  }
  assert.deepEqual(f.all('SELECT personaId,receiptId FROM joint_consents WHERE invitationId=? AND revision=? ORDER BY rowid',inv.invitationId,inv.revision)
    .map(r=>[r.personaId,r.receiptId]),[[a,offer.receiptId],...(state==='accepted'?[[b,receipts[0].receiptId]]:[])]);
  f.noJoint();
  return receipts;
}

for (const decision of ['decline',null]) test(`R17-12 · independent ${decision??'silence'} is not consent or a relationship penalty`,async t=>{
  const f=await town(t);
  const [answer]=await proposal(f,decision);
  if (answer) await f.turn(f.a,answer);
  f.advance(7200);
  await f.pulse(false);
  assert.equal(f.one('SELECT state FROM world_invitations').state,decision?'declined':'expired');
  assert.equal(f.count('native_calls'),decision?2:1);
  f.noJoint();
  await f.replay();
});

test('R17-12 · an invitee accepts then leaves before the appointment; no remote participation',async t=>{
  const f=await town(t);
  const [answer,move]=await proposal(f,'accept',({scene})=>tool('move',{destinationRef:scene.destinations.find(d=>d.name==='小厨房').destinationRef}));
  assert.equal(move.outcome,'committed');
  assert.equal(f.one('SELECT place FROM world_actors WHERE id=?',f.b).place,'kitchen');
  f.advance(6);
  const {input,receipts:[missed]}=await f.turn(f.a,answer,start);
  assert.deepEqual(input.scene.actors??[],[]);
  assert.equal(missed.outcome,'rejected');
  assert.equal(missed.reasonCode,'NOT_AVAILABLE');
  assert.deepEqual(missed.eventIds,[]);
  assert.equal(f.one('SELECT count(*) n FROM facts WHERE receiptId=?',missed.receiptId).n,0);
  f.advance(7200);
  await f.pulse(false);
  f.noJoint();
  await f.replay();
});

test('R17-12 · actual attendance ends separately for the one who leaves and the one who stays',async t=>{
  const f=await town(t);
  const [answer]=await proposal(f,'accept');
  f.advance(6);
  const {receipts:[begin]}=await f.turn(f.a,answer,start);
  assert.equal(begin.outcome,'accepted');
  f.views(begin,'activity.started',{[f.a]:'active',[f.b]:'active'});
  const participants=()=>f.all('SELECT * FROM joint_participants WHERE activityId=?',begin.activityId);
  assert.equal(participants().length,2);
  for (const p of participants()) {
    assert.equal(p.state,'active');
    assert.equal(p.joinReceiptId,begin.receiptId);
    assert.equal(p.joinedAt,f.window.startAt);
    assert.equal(p.endEventId,null);
  }
  const leaving=f.next(),staying=leaving===f.a?f.b:f.a;
  const {receipts:[exit]}=await f.turn(leaving,null,({scene})=>tool('leaveJoint',{activityRef:scene.jointActivities[0].activityRef}));
  const departed=participants().find(p=>p.personaId===leaving);
  assert.equal(departed.endEventId,exit.eventIds[0]);
  assert.equal(departed.endEvidenceId,exit.evidenceIds[0]);
  const left=f.views(exit,'activity.ended',{[leaving]:'stopped'})[leaving];
  assert.ok(left.joinedAt<left.leftAt && left.leftAt<f.window.endAt);
  assert.equal(participants().find(p=>p.personaId===staying).state,'active');
  f.advance(f.window.endAt-left.leftAt);
  await f.pulse(false);
  const done=participants().find(p=>p.personaId===staying);
  assert.equal(done.endReason,'completed');
  assert.deepEqual(participants().find(p=>p.personaId===leaving),departed);
  assert.notEqual(done.endEvidenceId,exit.evidenceIds[0]);
  const end=f.views({receiptId:done.endReceiptId,eventIds:[done.endEventId]},'activity.ended',{[staying]:'completed'});
  assert.equal(end[staying].endedAt,f.window.endAt);
  assert.equal(f.count('relationship_evidence'),0);
  await f.replay();
});

test('R17-12 · a sleeper hears no broadcast; an invitation expires without a decision or catch-up',async t=>{
  const f=await town(t);
  const {receipts:[sleep]}=await f.turn(f.a,null,()=>tool('sleep',{duration:3600}));
  assert.equal(sleep.outcome,'accepted');
  f.advance(31);
  assert.equal(f.next(),f.b);
  const {input,receipts:[speech,offer]}=await f.turn(f.b,null,()=>tool('say',{text:'谁想散步？'}),
    ({scene})=>invite({startAt:scene.observedAt+10,endAt:scene.observedAt+120,timeZone:'UTC'})({scene}));
  assert.equal(input.scene.actors[0].posture,'sleeping');
  assert.equal(f.one(`SELECT stage FROM mat_activities WHERE action='sleep'`).stage,'asleep');
  f.views(speech,'social.spoken',{[f.b]:'committed'});
  assert.equal(f.count('social_hearing'),0);
  f.views(offer,'invitation.changed',{[f.b]:'committed',[f.a]:'received'});
  const attempts=f.requests.length;
  await f.pulse();
  assert.equal(f.requests.length,attempts);
  const wake=()=>f.one(`SELECT t.state FROM social_wakes w JOIN turns t USING(wakeId)
    WHERE w.eventId=? AND w.recipientId=?`,offer.eventIds[0],f.a);
  assert.equal(wake().state,'queued');
  f.advance(120);
  await f.pulse();
  assert.equal(f.one('SELECT state FROM world_invitations').state,'expired');
  assert.equal(f.requests.length,attempts);
  assert.equal(wake().state,'EXPIRED');
  f.advance(3600);
  await f.pulse(false);
  assert.equal(f.one(`SELECT stage FROM mat_activities WHERE action='sleep'`).stage,'awake');
  assert.equal(wake().state,'EXPIRED');
  assert.equal(f.count('gate_attempt'),attempts);
  assert.equal(f.count('joint_consents'),1);
  f.noJoint();
  await f.replay();
});

test('R17-12 · a misunderstanding belongs to the listener; clarification is not reconciliation',async t=>{
  const f=await town(t);
  const {a,b}=f,guess='可能在嫌我添乱',revision='原来是分工，不过我还是有顾虑';
  const {receipts:[speech]}=await f.turn(a,null,say('今天不用你来。'));
  const heard=f.views(speech,'social.spoken',{[a]:'committed',[b]:'heard'});
  assert.equal(heard[b].directed,true);
  assert.equal(heard[b].speaker,a);
  assert.equal(heard[b].text,heard[a].text);
  assert.equal(f.one('SELECT listenerId FROM social_hearing WHERE eventId=?',speech.eventIds[0]).listenerId,b);
  assert.equal(f.count('relationship_evidence'),0);
  const interpret=(text,uncertain)=>({plan})=>{
    const source=plan.sources[0];
    assert.equal(source.source,'social.spoken');
    assert.equal(source.description.status,'heard');
    return tool('rememberIntent',{operation:uncertain?'interpret':'clarify',sourceRef:source.sourceRef,
      ...(uncertain?{uncertain}:{priorRef:plan.relations[0].priorRef}),text,dimension:'trust',polarity:'negative'});
  };
  f.advance(6);
  const {receipts:[belief,question]}=await f.turn(b,speech,interpret(guess,true),say('你的意思是？'));
  assert.equal(belief.outcome,'committed');
  f.views(question,'social.spoken',{[b]:'committed',[a]:'heard'});
  f.advance(6);
  const {input,receipts:[explanation]}=await f.turn(a,question,say('上午我值班，下午才轮到你。'));
  assert.deepEqual(input.plan.relations,[]);
  assert.equal(JSON.stringify(input).includes(guess),false);
  f.views(explanation,'social.spoken',{[a]:'committed',[b]:'heard'});
  assert.equal(f.one('SELECT interpretation FROM relationship_evidence').interpretation,guess);
  f.advance(6);
  const {input:listener,receipts:[changed]}=await f.turn(b,explanation,interpret(revision,false));
  assert.equal(listener.plan.relations[0].text,guess);
  assert.equal(changed.outcome,'committed');
  assert.equal(f.count('social_speeches'),3);
  const evidence=f.all(`SELECT r.*,p.receipt FROM relationship_evidence r JOIN personal_interpretations p
    ON p.owner=r.ownerPersonaId AND p.peer=r.targetSubjectId AND p.version=r.version ORDER BY r.version`);
  assert.deepEqual(evidence.map(r=>[r.ownerPersonaId,r.targetSubjectId,r.eventId,r.evidenceId,r.receipt,r.interpretation,r.polarity]),[
    [b,a,speech.eventIds[0],speech.evidenceIds[0],belief.receiptId,guess,'negative'],
    [b,a,explanation.eventIds[0],explanation.evidenceIds[0],changed.receiptId,revision,'negative'],
  ]);
  assert.equal(evidence[0].clarifiedByVersion,evidence[1].version);
  assert.equal(evidence[1].clarifiesVersion,evidence[0].version);
  assert.equal(f.count('relationship_evidence'),2);
  assert.equal(f.count('turns'),4);
  assert.equal(f.count('gate_attempt'),9);
  assert.equal(f.one('SELECT count(DISTINCT root) n FROM gate_attempt').n,1);
  await f.replay();
});

test('R17-12 · duplicate I05, proposer answering for the peer and tool-shaped prose confer no consent',async t=>{
  const f=await town(t);
  let event;
  const {receipts:[offer,repeat,denied]}=await f.turn(f.a,null,
    input=>event=invite(f.window)(input),()=>event,
    (_,request)=>tool('respond',{invitationRef:result(request).invitationRef,decision:'accept'}));
  assert.deepEqual(repeat,offer);
  assert.equal(denied.outcome,'rejected');
  assert.deepEqual(denied.eventIds,[]);
  assert.equal(f.count('world_invitations'),1);
  f.views(offer,'invitation.changed',{[f.a]:'committed',[f.b]:'received'});
  await f.turn(f.b,offer,{expression:({scene})=>'好，我答应。'+JSON.stringify({name:'respond',
    arguments:{invitationRef:scene.invitations[0].invitationRef,decision:'accept'}})});
  assert.equal(f.count('native_calls'),2);
  assert.equal(f.count(`facts WHERE kind='invitation.changed'`),1);
  assert.equal(f.count(`social_wakes WHERE outcome='queued'`),1);
  assert.equal(f.one('SELECT state FROM world_invitations').state,'open');
  assert.equal(f.count('joint_consents'),1);
  f.noJoint();
  await f.replay();
});

test('R17-12 · a counterproposal reverses the roles but cannot carry over the first consent',async t=>{
  const f=await town(t);
  const {a,b}=f;
  const {receipts:[offer]}=await f.turn(a,null,invite(f.window));
  f.views(offer,'invitation.changed',{[a]:'committed',[b]:'received'});
  const later={...f.window,startAt:f.window.startAt+600};
  f.advance(6);
  const {receipts:[counter]}=await f.turn(b,offer,({scene})=>tool('respond',{
    invitationRef:scene.invitations[0].invitationRef,decision:'reschedule',timeWindow:later}));
  const seen=f.views(counter,'invitation.changed',{[b]:'committed',[a]:'received'});
  assert.deepEqual(seen[a].timeWindow,later);
  assert.equal(seen[a].state,'open');
  assert.deepEqual(f.all(`SELECT i.revision,i.state,c.personaId,c.receiptId FROM world_invitations i
    JOIN joint_consents c USING(invitationId,revision) ORDER BY i.revision`).map(r=>[r.revision,r.state,r.personaId,r.receiptId]),
    [[1,'superseded',a,offer.receiptId],[2,'open',b,counter.receiptId]]);
  f.noJoint();
  f.advance(6);
  const {input,receipts:[answer]}=await f.turn(a,counter,respond('decline'));
  assert.equal(input.scene.invitations[0].role,'recipient');
  assert.equal(input.scene.invitations[0].revision,2);
  assert.equal(f.views(answer,'invitation.changed',{[a]:'committed',[b]:'received'})[b].state,'declined');
  f.noJoint();
  await f.replay();
});
