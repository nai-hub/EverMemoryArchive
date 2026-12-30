import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {labWorld} from '../scripts/resident-lab.mjs';
import {sdk,tool} from './ab-fixture.mjs';

// Synthetic SDK choices only. No replacement for the scheduler, gate, context,
// tool dispatcher, command receipt, perspective filters or memory ingestion.
function terrace(t){
  let ms=1000;
  const lab=labWorld({clock:()=>ms});
  const {core,player,store}=lab;
  t.after(()=>core.close());
  const one=sql=>store.db.prepare(sql).get();
  const act=(ref,text)=>player.act({ref,requestId:randomUUID(),text});
  act(player.state().join);
  act(player.state().exits[0].ref);
  core.advance(102);player.settle();
  function speak(text){
    const request={requestId:randomUUID(),ref:player.state().listeners[0].ref,text};
    const receipt=player.act(request);
    assert.equal(receipt.status,'committed');
    assert.deepEqual(player.act(request),receipt);
  }
  function deliver(){
    core.drain();core.dispatchSocialWakes();core.dispatchResidentWakes();
    assert.equal(one('SELECT count(*) n FROM gate_attempt').n,0);
    assert.equal(one("SELECT count(*) n FROM turns WHERE state='queued'").n,1);
  }
  return {...lab,one,act,speak,deliver,elapse:n=>{ms+=n;}};
}

const question='今天海边潮水退了吗？';
const answer='我也想去看一眼。';
async function choose(core,first){
  const requests=[];
  const result=await core.run('sage',{sdk,synthetic:async({wire})=>{
    const req=JSON.parse(wire);requests.push(req);
    return requests.length===1?first():sdk.assistantText('');
  }});
  return {result,requests};
}

test('R20-04 · hearing in real context; native public say has its own receipt and a local-only resident view',async t=>{
  const {one,core,player,speak,deliver,elapse}=terrace(t);
  speak(question);speak('我带了一个小桶。');
  assert.equal(one('SELECT count(*) n FROM turns').n,0);
  assert.deepEqual(core.memories('sage'),[]);
  deliver();
  const {result,requests}=await choose(core,()=>tool('say',{text:answer},'coast-say'));
  assert.equal(requests.length,2);
  const heard=requests[0].input.memories.filter(m=>m.source==='social.spoken');
  assert.deepEqual(heard.map(m=>m.description.text).sort(),[question,'我带了一个小桶。'].sort());
  assert.ok(heard.every(m=>m.category==='reported' && m.description.directed && m.description.speaker==='居民'));
  assert.doesNotMatch(JSON.stringify(requests[0]),/local-player|resident-[a-f0-9]{8}-|speechHash|player_binding/);
  const output=requests[1].messages.find(m=>m.type==='tool_call_output');
  assert.deepEqual(JSON.parse(output.output),{status:'committed',action:'say',text:answer,place:'海景露台'});
  const row=one(`SELECT n.turnId,w.response,h.eventId FROM native_calls n JOIN world_calls w ON w.receipt_id=n.receiptId
    JOIN social_speeches s ON s.receiptId=n.receiptId JOIN player_heard h ON h.eventId=s.eventId
    WHERE n.callId='coast-say' AND n.state='returned'`);
  assert.equal(row.turnId,result.turnId);
  assert.deepEqual(JSON.parse(row.response).eventIds,[row.eventId]);
  assert.deepEqual(player.state().heard,[{name:'缪缪',text:answer,validForMs:30000}]);
  assert.equal(one("SELECT count(*) n FROM gate_attempt WHERE state='settled' AND kind='text'").n,2);
  assert.equal(one('SELECT count(DISTINCT root) n FROM gate_attempt').n,1);
  core.drain();core.dispatchResidentWakes();core.dispatchSocialWakes();
  assert.equal(one('SELECT count(*) n FROM turns').n,1);
  assert.equal(one('SELECT count(*) n FROM social_event_peers').n,0);
  assert.equal(core.memories('sage').filter(m=>m.description.action==='say').length,1);
  elapse(30000);assert.deepEqual(player.state().heard,[]);
});

test('R20-04 · silence is terminal and does not create an utterance, retry, relationship or a second opportunity',async t=>{
  const {one,core,player,speak,deliver}=terrace(t);
  speak(question);deliver();
  const {requests,result}=await choose(core,()=>sdk.assistantText(''));
  assert.equal(requests.length,1);assert.equal(result.outcome,'silent');
  assert.equal(requests[0].input.memories.find(m=>m.source==='social.spoken').description.text,question);
  core.drain();core.dispatchResidentWakes();core.dispatchSocialWakes();
  assert.equal((await choose(core,()=>assert.fail())).result.outcome,'idle');
  for(const name of ['turns','gate_attempt','social_speeches','cognition_history']) assert.equal(one(`SELECT count(*) n FROM ${name}`).n,1,name);
  for(const name of ['native_calls','world_calls','social_event_peers','player_heard']) assert.equal(one(`SELECT count(*) n FROM ${name}`).n,0,name);
  assert.deepEqual(player.state().heard,[]);
});

test('R20-04 · departing during a decision prevents player hearing; a new generation cannot catch up',async t=>{
  const {one,core,player,speak,deliver,act}=terrace(t);
  speak(question);deliver();
  const {requests}=await choose(core,()=>{
    act(player.state().leave);
    return tool('say',{text:answer},'after-leave');
  });
  assert.equal(requests.length,2);
  assert.equal(one("SELECT count(*) n FROM social_speeches WHERE speakerId='sage'").n,1);
  assert.equal(one('SELECT count(*) n FROM player_heard').n,0);
  act(player.state().join);assert.deepEqual(player.state().heard,[]);
});

test('R20-04 · no retroactive hearing after an acoustic barrier or a revoked session',async t=>{
  const {one,core,player,store,authority,act}=terrace(t);
  for(const acoustic of ['muffled','open']){
    core.setPlaceMeta('terrace',{acoustic});
    store.tx(()=>core.incoming(core.signal({personaId:'sage',sourceId:acoustic,contentRef:'fixture',deadline:61000})));
    const {requests}=await choose(core,()=>tool('say',{text:answer},acoustic));
    assert.equal(requests.length,2);
    if(acoustic==='muffled') assert.deepEqual(player.state().heard,[]);
  }
  assert.equal(one('SELECT count(*) n FROM player_heard').n,1);
  assert.equal(player.state().heard.length,1);
  authority.permissionVersion++;
  assert.equal(player.state().heard,undefined);
  act(player.state().join);assert.deepEqual(player.state().heard,[]);
});

test('R20-04 · a delayed first acknowledgement cannot shift the conversation root or deadline to the next sentence',t=>{
  const {core,one,store,speak,elapse}=terrace(t);
  speak(question);
  const first=one("SELECT eventId FROM player_receipts WHERE kind='say'").eventId;
  elapse(4000);speak('我再想想。');
  store.tx(()=>store.db.exec(`CREATE TEMP TRIGGER lost_ack BEFORE UPDATE ON outbox
    WHEN NEW.state='confirmed' AND OLD.attempts=0 AND NEW.eventId='${first}' BEGIN SELECT RAISE(IGNORE); END`));
  core.drain();core.dispatchResidentWakes();
  assert.equal(one('SELECT count(*) n FROM turns').n,0);
  elapse(2000);core.drain();core.dispatchResidentWakes();
  assert.equal(one('SELECT count(*) n FROM turns').n,1);
  assert.deepEqual({...one('SELECT rootEventId,rootDeadline FROM turns')},{rootEventId:first,rootDeadline:61000});
  assert.equal(one('SELECT count(DISTINCT rootEventId) n FROM social_wakes').n,1);
  assert.equal(core.memories('sage').length,2);
});

for(const fault of ['ack','dispatch']) test(`R20-04 · recovery of ${fault} cannot re-ask a hearing already in I03`,async t=>{
  const {core,store,speak,one,elapse}=terrace(t);
  core.incoming(core.signal({personaId:'sage',sourceId:'other',contentRef:'initiative',deadline:61000}));
  speak(question);
  store.tx(db=>db.exec(fault==='ack' ? `CREATE TEMP TRIGGER lost BEFORE UPDATE ON outbox
    WHEN NEW.state='confirmed' AND OLD.attempts=0 BEGIN SELECT RAISE(IGNORE); END` :
    `CREATE TEMP TRIGGER lost BEFORE INSERT ON social_wakes
      WHEN (SELECT host_ms FROM ema_store)=1000 BEGIN SELECT RAISE(ABORT,'failed'); END`));
  core.drain();core.dispatchResidentWakes();
  assert.equal(one('SELECT count(*) n FROM social_wakes').n,0);
  const {result,requests}=await choose(core,()=>sdk.assistantText(''));
  assert.equal(result.outcome,'silent');assert.equal(requests[0].input.memories[0].description.text,question);
  elapse(2000);core.drain();assert.equal(core.dispatchResidentWakes().signaled,0);
  assert.equal(one('SELECT outcome FROM social_wakes').outcome,'merged');
  assert.equal((await choose(core,()=>assert.fail())).result.outcome,'idle');
  for(const name of ['resident_inputs','turns','gate_attempt','cognition_history']) assert.equal(one(`SELECT count(*) n FROM ${name}`).n,1,name);
});

test('R20-04 · a new hearing after the input snapshot is not marked as seen or retried',async t=>{
  const {core,one,speak}=terrace(t);
  core.incoming(core.signal({personaId:'sage',sourceId:'other',contentRef:'initiative',deadline:61000}));
  const {requests}=await choose(core,()=>{
    speak(question);core.drain();core.dispatchResidentWakes();
    return sdk.assistantText('');
  });
  assert.equal(requests[0].input.memories.length,0);
  assert.equal(one('SELECT outcome FROM social_wakes').outcome,'INPUT_CLOSED');
  assert.equal(one('SELECT count(*) n FROM resident_inputs').n,0);
  assert.equal(core.dispatchResidentWakes().checked,0);
  assert.equal((await choose(core,()=>assert.fail())).result.outcome,'idle');
});
