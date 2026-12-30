import assert from 'node:assert/strict';
import test from 'node:test';
import {data,result,sdk,tool} from './ab-fixture.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';

// R17-22 A / S-DET: synthetic choices, real I05 → I07 → I08 in a temporary installation.
const quote='潮池边有一枚蓝色的贝壳。',privateOnly='未转述的另一行';
const invitation='一起去看看吗？';
const review={operation:'review',kind:'diary',page:0};

async function fixture(t) {
  const steps=[],requests=[];
  const f=await universeFixture(t,{idleRhythm:'legacy30m',async generate({wire,permit}) {
    assert.ok(permit(Buffer.byteLength(wire)));
    const request=JSON.parse(wire),choose=steps.shift();
    requests.push(request);
    const event=choose?choose(data(request),request):sdk.assistantText('');
    return {inputUnits:100,outputUnits:30,value:[event]};
  }});
  await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [w]=await f.list();
  for (const id of ['aa','bb','cc']) await f.add(w,id);
  const read=(sql,...args)=>f.read(w,sql,...args);
  const rooms=Object.fromEntries((await f.state(w)).people.map(p=>[p.id,p.session]));
  async function turn(id,text,...choices) {
    await f.req('message',w,{room:rooms[id],version:(await f.state(w)).version,text,mention:null});
    const start=requests.length;
    steps.push(...choices);await f.pulse(2);
    const rounds=requests.slice(start);
    assert.equal(rounds.length,choices.length+1);
    const turnId=rounds[0].sessionId;
    assert.ok(rounds.every(r=>r.sessionId===turnId));
    assert.equal(read('SELECT state FROM turns WHERE turnId=? AND personaId=?',turnId,id)[0]?.state,'silent');
    const calls=read(`SELECT n.callId FROM native_calls n JOIN turns t USING(turnId)
      WHERE t.personaId=? AND n.turnId=? AND n.state='returned' ORDER BY n.rowid`,id,turnId);
    const outputs=rounds.slice(1).map(r=>r.messages.findLast(m=>m.payload.type==='tool_call_output').payload);
    assert.deepEqual(outputs.map(p=>p.tool_call_id),calls.map(c=>c.callId));
    return {turnId,input:data(rounds[0]),results:outputs.map(p=>JSON.parse(p.output)),rounds};
  }
  const before=await turn('aa',privateOnly,()=>tool('notebook',{operation:'create',kind:'diary',title:privateOnly,text:quote,audience:'self'}));
  assert.equal(before.results[0].status,'saved');
  const departed=before.input.scene.actors.find(a=>a.name==='cc').actorRef;
  const move=await turn('cc','出门',({scene})=>tool('move',{destinationRef:scene.destinations.find(d=>d.name==='小厨房').destinationRef}));
  assert.equal(move.results[0].status,'committed');
  assert.ok(read("SELECT 1 FROM world_actors WHERE id='cc' AND place='kitchen'").length);
  return {turn,read,rooms,departed};
}

function receipt(read,turnId,name) {
  const [row]=read(`SELECT n.callId,n.receiptId,w.response FROM native_calls n JOIN world_calls w
    ON w.receipt_id=n.receiptId AND w.payload_digest=n.digest JOIN turns t USING(turnId) JOIN stimuli s USING(wakeId)
    WHERE n.turnId=? AND n.state='returned' AND t.personaId='aa'
      AND json_extract(w.origin,'$.name')=? AND json_extract(w.origin,'$.callId')=n.callId
      AND json_extract(w.origin,'$.turnId')=n.turnId AND json_extract(w.origin,'$.attemptId')=n.attemptId
      AND json_extract(w.origin,'$.personaId')=t.personaId AND json_extract(w.origin,'$.permissionVersion')=s.permissionVersion
      AND json_extract(w.origin,'$.runtimeGeneration')=s.runtimeGeneration`,turnId,name);
  assert.ok(row,name);
  const r=JSON.parse(row.response);
  assert.deepEqual([r.receiptId,r.callId],[row.receiptId,row.callId]);
  return r;
}

function views(read,turnId,name,kind,visible) {
  const r=receipt(read,turnId,name);
  assert.equal(r.outcome,'committed');assert.deepEqual(r.visible,visible);
  assert.equal(r.eventIds.length,1);
  // Retain pending/filtered/unexpected recipients in the result so extra deliveries fail too.
  const rows=read(`SELECT o.recipientRef,o.state,i.filtered,h.projection,o.payload FROM facts f JOIN outbox o USING(eventId)
    LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
    LEFT JOIN cognition_history h ON h.eventId=i.eventId AND h.commitRef=i.commitRef AND h.personaId=i.recipientRef AND h.source=f.kind
    WHERE f.turnId=? AND f.receiptId=? AND f.eventId=? AND f.kind=? AND o.consumerId='personal' AND o.purpose='memory'
    ORDER BY o.recipientRef`,turnId,r.receiptId,r.eventIds[0],kind);
  assert.deepEqual(rows.map(v=>[v.recipientRef,v.state,v.filtered]),[['aa','confirmed',0],['bb','confirmed',0]]);
  assert.ok(!JSON.stringify(rows).includes(privateOnly));
  const [self,peer]=rows.map(v=>JSON.parse(v.projection));
  assert.deepEqual([self.description.status,self.description.text],['committed',visible.text]);
  assert.deepEqual(peer.description,JSON.parse(rows[1].payload));
  return peer;
}

function noRelay(read,spoken=false) {
  assert.deepEqual(read('SELECT seq FROM town_messages WHERE sender IS NOT NULL'),[]);
  assert.deepEqual(read('SELECT 1 FROM town_moments'),[]);
  const facts=read("SELECT kind FROM facts WHERE kind IN ('social.spoken','invitation.changed') ORDER BY seq");
  assert.deepEqual(facts.map(r=>r.kind),spoken?['social.spoken','invitation.changed']:[]);
}

for (const source of ['readRoom','readChat','notebook']) test(`R17-22 A · ${source} 后同轮定向发言与带文字邀请，离场者不获投递`,async t=>{
  const {turn,read,rooms}=await fixture(t);
  const {turnId,results,rounds}=await turn('aa',quote,()=>tool(source,source==='notebook'?review:{}),
    ({scene},request)=>tool('say',{targetRef:scene.actors.find(a=>a.name==='bb').actorRef,
      text:source==='readRoom'?quote:result(request).entries.at(-1).text}),
    ({scene,plan})=>tool('invite',{targetRef:scene.actors.find(a=>a.name==='bb').actorRef,goalRef:scene.place.destinationRef,
      timeWindow:{startAt:plan.observedAt+60,endAt:plan.observedAt+180,timeZone:'UTC'},text:invitation}));
  const [original,speech,proposal]=results;
  assert.equal(original.status,source==='notebook'?'notes':'history');
  if (source==='readChat') assert.deepEqual(original.entries.map(e=>e.text),[privateOnly,quote]);
  if (source==='notebook') assert.deepEqual(original.entries.map(e=>[e.audience,e.title,e.text]),[['self',privateOnly,quote]]);
  assert.deepEqual([speech.status,proposal.status],['committed','committed']);
  assert.ok(rounds.at(-3).tools.some(d=>d.name==='say') && rounds.at(-2).tools.some(d=>d.name==='invite'));
  const heard=views(read,turnId,'say','social.spoken',speech);
  assert.equal(heard.category,'reported');
  assert.deepEqual(heard.description,{status:'heard',speaker:'aa',place:speech.place,text:quote,muffled:false,directed:true});
  const {description:received}=views(read,turnId,'invite','invitation.changed',proposal);
  assert.deepEqual([received.status,received.from,received.text,received.state],['received','aa',invitation,'open']);
  assert.equal(read("SELECT 1 FROM world_invitations WHERE proposerId='aa' AND recipientId='bb' AND state='open' AND acceptedByRecipient=0").length,1);
  // Hearing the words grants neither the original chat nor the self-only note.
  const peer=await turn('bb','查看记录',()=>tool('readChat',{room:rooms.aa}),()=>tool('notebook',review));
  assert.equal(peer.results[0].status,'rejected');assert.deepEqual(peer.results[1].entries,[]);
  assert.ok(!JSON.stringify(peer.rounds).includes(privateOnly));
  noRelay(read,true);
});

for (const missed of [false,true]) test(`R17-22 A · 读私信后${missed?'向已离场者尝试发言，不改投在场者':'本人沉默，不代说或代邀'}`,async t=>{
  const {turn,read,departed}=await fixture(t);
  const choices=missed?[()=>tool('say',{targetRef:departed,text:quote})]:[];
  const {turnId,input,results,rounds}=await turn('aa',quote,()=>tool('readChat'),...choices);
  assert.deepEqual(input.scene.actors.map(a=>a.name),['bb']);
  assert.equal(results[0].entries.at(-1).text,quote);
  for (const name of ['say','invite']) assert.ok(rounds[1].tools.some(d=>d.name===name));
  if (missed) {
    const r=receipt(read,turnId,'say');
    assert.deepEqual([r.outcome,r.reasonCode,r.eventIds],['rejected','NOT_AVAILABLE',[]]);
    assert.deepEqual(results[1],r.visible);
    assert.doesNotMatch(JSON.stringify(r.visible),/小厨房|kitchen/);
  } else assert.equal(results.length,1);
  noRelay(read);
  assert.deepEqual(read('SELECT 1 FROM social_speeches'),[]);
  assert.deepEqual(read('SELECT 1 FROM world_invitations'),[]);
});
