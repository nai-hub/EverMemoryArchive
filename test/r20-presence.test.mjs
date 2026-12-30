import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {labWorld} from '../scripts/resident-lab.mjs';
import {sdk,tool} from './ab-fixture.mjs';

// Only the choice is synthetic. Run each I05 event through the real gate,
// receipt ledger and SDK continuation, not through a direct world dispatch.
function terrace(t,coast=true,join=true) {
  let ms=1000;
  const lab=labWorld({coast,clock:()=>ms});
  const {core,player,store:{db}}=lab;
  t.after(()=>core.close());
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const act=(ref,text)=>player.act({ref,text,requestId:randomUUID()});
  if (join) {
    act(player.state().join);
    act(player.state().exits.find(e=>e.id==='terrace').ref);
    core.advance(100+player.state().transit.remaining);player.settle();
    assert.equal(player.state().place.id,'terrace');
  }
  async function choose(personaId,name,choice=()=>({}),reply=false) {
    if (!reply) core.incoming(core.signal({personaId,sourceId:randomUUID(),contentRef:'initiative',deadline:ms+60000}));
    const callId=randomUUID(),requests=[];
    const {turnId,outcome}=await core.run(personaId,{sdk,synthetic:async({wire})=>{
      const request=JSON.parse(wire);requests.push(request);
      return requests.length===1 ? tool(name,choice(request.input),callId) : sdk.assistantText('');
    }});
    assert.equal(requests.length,2,outcome);
    assert.ok(requests[0].tools.some(t=>t.name===name));
    assert.doesNotMatch(JSON.stringify(requests),/local-player|resident-[a-f0-9]{8}-|player_binding|speechHash/);
    const output=requests[1].messages.find(m=>m.type==='tool_call_output' && m.tool_call_id===callId);
    const receipt=one(`SELECT w.response FROM native_calls n JOIN world_calls w ON w.receipt_id=n.receiptId
      WHERE n.turnId=? AND n.callId=? AND n.state='returned' AND json_extract(w.origin,'$.personaId')=?`,turnId,callId,personaId);
    const result=JSON.parse(receipt.response);
    assert.deepEqual(JSON.parse(output.output),result.visible);
    return result.visible;
  }
  return {...lab,act,choose,one,elapse:n=>{ms+=n;}};
}

const resident=({scene})=>scene.residents[0].targetRef;
const approach=({scene})=>({destinationRef:scene.destinations.find(d=>d.name==='海景露台').destinationRef});

test('R20-04 · initiative: a separate sight and scoped say; a witness only overhears',async t=>{
  const {choose,one,core,player}=terrace(t);
  const seen=await choose('sage','observe');
  const ref=seen.residents[0].targetRef;
  assert.deepEqual(seen.residents,[{name:'居民',targetRef:ref,tool:'say'}]);
  assert.equal(seen.actors,undefined);
  const move=await choose('star','move',approach);
  assert.equal(move.status,'committed');
  assert.equal(move.scene.residents[0].name,'居民');
  const text='海边起风了。';
  const said=await choose('sage','say',input=>{
    assert.notEqual(resident(input),ref);
    return {targetRef:resident(input),text};
  });
  assert.deepEqual(said,{status:'committed',action:'say',place:'海景露台',target:'居民',text});
  assert.equal(one(`SELECT count(*) n FROM social_speeches s JOIN player_binding b ON b.actorId=s.targetId
    JOIN player_heard h USING(eventId) WHERE s.speakerId='sage'`).n,1);
  assert.deepEqual(player.state().heard.map(h=>[h.name,h.text]),[['缪缪',text]]);
  core.drain();assert.equal(core.dispatchSocialWakes().signaled,0);
  assert.equal(core.memories('sage').find(m=>m.description.action==='say').description.target,'居民');
  assert.equal(core.memories('star').find(m=>m.description.text===text).description.directed,false);
  assert.deepEqual(core.memories('tide'),[]);
  assert.equal(one('SELECT count(*) n FROM social_event_peers').n,0);
  assert.equal(one("SELECT count(*) n FROM gate_attempt WHERE state='settled' AND kind='text'").n,6);
});

test('R20-04 · a confirmed hearing enables a separate choice to address the current resident',async t=>{
  const {player,act,choose,core}=terrace(t);
  const question='灯塔那边呢？';
  act(player.state().listeners.find(p=>p.name==='缪缪').ref,question);
  core.drain();assert.equal(core.dispatchResidentWakes().signaled,1);
  const said=await choose('sage','say',input=>{
    assert.ok(input.memories.some(m=>m.description.directed && m.description.text===question));
    return {targetRef:resident(input),text:'我没过去。'};
  },true);
  assert.equal(said.target,'居民');
  assert.equal(player.state().heard[0].text,said.text);
});

test('R20-04 · move and rest have separate receipts, visible posture, and clock settlement',async t=>{
  const {core,one,choose,player}=terrace(t);
  const moved=await choose('tide','move',input=>{
    assert.equal(input.scene.residents,undefined);
    return approach(input);
  });
  assert.equal(moved.to,'海景露台');
  const rest=await choose('tide','rest',()=>({duration:60}));
  assert.equal(rest.status,'accepted');
  const publicActivity=()=>player.state().listeners.find(a=>a.name==='小潮').activity;
  assert.equal(publicActivity(),'休息');
  assert.equal((await choose('sage','observe')).actors.find(a=>a.name==='小潮').posture,'rest');
  const activity=()=>one("SELECT status,due FROM mat_activities WHERE personaId='tide' AND action='rest'");
  assert.equal(activity().status,'active');
  assert.equal(core.advance(activity().due).activities,1);
  assert.equal(activity().status,'completed');
  assert.equal(publicActivity(),undefined);
});

for (const change of ['leave','rejoin','transit','expiry','revoked','muffled']) {
  test(`R20-04 · ${change} between perception and say cannot turn it into a broadcast`,async t=>{
    const {player,core,authority,choose,act,one,elapse}=terrace(t);
    if (change==='expiry') elapse(player.state().validForMs-1);
    const result=await choose('sage','say',input=>{
      const targetRef=resident(input);
      if (change==='leave' || change==='rejoin') act(player.state().leave);
      if (change==='rejoin') act(player.state().join);
      if (change==='transit') act(player.state().exits[0].ref);
      if (change==='expiry') elapse(1);
      if (change==='revoked') authority.permissionVersion++;
      if (change==='muffled') core.setPlaceMeta('terrace',{acoustic:'muffled'});
      return {text:'听到吗？',targetRef};
    });
    assert.equal(result.reasonCode,'NOT_AVAILABLE');
    assert.equal(one('SELECT count(*) n FROM social_speeches').n,0);
    if (!['rejoin','muffled'].includes(change)) assert.equal((await choose('sage','observe')).residents,undefined);
  });
}

test('R20-04 · resident refs cannot substitute for an exit or cross turns; legacy scenes have none',async t=>{
  assert.equal((await terrace(t,false).choose('sage','observe')).residents,undefined);
  const {choose}=terrace(t);
  let old;
  const move=await choose('sage','move',input=>{old=resident(input);return {destinationRef:old};});
  assert.equal(move.status,'rejected');
  assert.equal((await choose('sage','say',()=>({targetRef:old,text:'你好'}))).status,'rejected');
});

test('R20-04 · losing the resident after hearing freezes rolls back the entire native dispatch',async t=>{
  const {core,store,authority,one}=terrace(t);
  const prior=authority.permissionVersion;
  store.db.function('revoke_resident',()=>++authority.permissionVersion);
  store.tx(db=>db.exec(`CREATE TEMP TRIGGER revoke AFTER INSERT ON world_calls
    WHEN json_extract(NEW.origin,'$.name')='say' BEGIN SELECT revoke_resident(); END`));
  core.incoming(core.signal({personaId:'sage',sourceId:randomUUID(),contentRef:'initiative',deadline:61000}));
  const result=await core.run('sage',{sdk,synthetic:async({wire})=>
    tool('say',{targetRef:resident(JSON.parse(wire).input),text:'还在吗？'},'fenced')});
  assert.equal(authority.permissionVersion,prior+1);
  assert.equal(result.outcome,'NEEDS_ATTENTION');
  for (const table of ['social_speeches','player_heard','social_hearing','world_calls','native_calls']) {
    assert.equal(one(`SELECT count(*) n FROM ${table}`).n,0,table);
  }
  assert.equal(one("SELECT count(*) n FROM facts WHERE kind='social.spoken'").n,0);
});

test('QA P1-5 · the lab home is not a role exit before or after joining; restricted exits fail closed',async t=>{
  const {core,player,act,choose,one}=terrace(t,true,false);
  const exits=async()=> (await choose('sage','observe')).destinations.map(d=>d.name);
  assert.deepEqual(await exits(),['潮池海岸','灯塔广场']);
  act(player.state().join);
  assert.equal(player.state().place.id,'home');
  const blocked=await choose('sage','move',({scene})=>{
    const destinationRef=scene.destinations.find(d=>d.name==='潮池海岸').destinationRef;
    core.setPlaceMeta('beach',{isolatedZone:'closed'});
    return {destinationRef};
  });
  assert.equal(blocked.status,'rejected');
  assert.deepEqual(await exits(),['灯塔广场']);
  assert.equal(one("SELECT place FROM world_actors WHERE id='sage'").place,'terrace');
  assert.equal(one("SELECT count(*) n FROM facts WHERE kind='presence.moved'").n,0);
});
