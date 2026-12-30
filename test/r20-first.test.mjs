import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {labWorld} from '../scripts/resident-lab.mjs';
import {residentSkin} from '../scripts/resident-skin.mjs';
import {course,landing,region,sample} from '../src/coast-path.mjs';
import {sdk,tool} from './ab-fixture.mjs';

function fixture(t){
  let ms=1000,tick=100;
  const {player,core,store,authority}=labWorld({clock:()=>ms,coast:true});
  t.after(()=>core.close());
  const state=player.state, one=(sql,...args)=>store.db.prepare(sql).get(...args);
  const send=(ref,status='committed',walk)=>{
    const request={ref,requestId:randomUUID(),walk};
    assert.equal(player.act(request).status,status);return request;
  };
  send(state().join);
  const go=(...places)=>{for(const id of places){
    send(state().exits.find(e=>e.id===id).ref,'moving');ms+=3000;core.advance(tick+=3);player.settle();
    assert.equal(state().place.id,id);
  }};
  const life=re=>send(state().life.actions.find(e=>re.test(e.label))?.ref);
  const walk=(x,y,status='moving')=>send(state().walk.ref,status,{x,y,run:false});
  function land(){ms+=state().walk.motion.remainingMs;player.settle();}
  async function native(re){
    const personaId='star',callId=randomUUID();let chosen=false,output;
    core.incoming(core.signal({personaId,sourceId:randomUUID(),contentRef:'initiative',deadline:ms+60000}));
    const {turnId}=await core.run(personaId,{sdk,synthetic:async({wire})=>{
      const {input,messages}=JSON.parse(wire);
      if(chosen){output=JSON.parse(messages.find(m=>m.tool_call_id===callId && m.type==='tool_call_output').output);return sdk.assistantText('');}
      chosen=true;
      return tool('handoff',{ref:input.scene.handoffs.find(o=>re.test(o.label)).ref},callId);
    }});
    const row=one(`SELECT w.response,x.kind FROM native_calls n JOIN world_calls w ON w.receipt_id=n.receiptId
      JOIN coast_exchange x ON x.receiptId=n.receiptId WHERE n.turnId=? AND n.callId=? AND n.state='returned' AND x.actorId='star'`,turnId,callId);
    assert.equal(output?.status,'committed');assert.deepEqual(JSON.parse(row.response).visible,output);
    return row.kind;
  }
  function make(pair=false){
    go('terrace');send(state().floor[0].ref);go('beach');
    if(pair){life(/赶海/);life(/赶海/);}
    while(state().floor.length)send(state().floor[0].ref);
    go('square','market');life(/制作/);if(pair)life(/制作/);go('square');
  }
  return {player,authority,store,core,state,one,send,go,life,walk,land,native,make,elapse:n=>{ms+=n;}};
}

test('R20 first · authorized route through every gate; no stepping through a wall, furniture or private zone',()=>{
  const places=['home','terrace','beach','square','market','garden'], allowed=new Set(places);
  for(const a of places)for(const b of places)if(a!==b){
    const route=course(landing(a),{...landing(b),run:false},allowed);
    assert.ok(route,`${a} → ${b}`);
    for(let i=0;i<=100;i++)assert.ok(allowed.has(region(sample(route.path,i/100))));
  }
  assert.equal(course(landing('terrace'),{...landing('home'),run:false},new Set(['terrace'])),null);
  assert.equal(region({x:680,y:320}),null);
});

test('R20 first · point walk, stop midway, same receipt, no remote floor or station use',t=>{
  const {walk,player,state,send,land,elapse,go}=fixture(t);
  walk(270,296,'blocked');walk(612,482,'blocked');
  const req=walk(377,405), moving=state();assert.ok(moving.walk.motion.path.length>2);
  assert.equal(moving.place,undefined);assert.deepEqual(moving.listeners,[]);
  elapse(Math.floor(moving.walk.motion.durationMs/2));send(moving.walk.stop);
  assert.match(player.act(req).message,/停下/);assert.notEqual(state().walk.y,405);
  walk(377,405);land();send(state().floor[0].ref);go('beach');send(state().bag[0].ref);
  const old=state().floor[0].ref;walk(1004,522);land();assert.deepEqual(state().floor,[]);
  assert.deepEqual(state().life.actions,[]);send(old,'blocked');walk(866,510);land();assert.equal(state().floor.length,2);
});

test('R20 first · authority change while moving fences completion and never resumes on rejoin',t=>{
  const {authority,state,walk,send,land,player,elapse}=fixture(t);
  const req=walk(377,405);elapse(state().walk.motion.remainingMs);authority.permissionVersion++;
  player.settle();assert.equal(player.query(req.requestId).status,'blocked');
  send(state().join);assert.equal(state().place.id,'home');walk(377,405);land();assert.equal(state().place.id,'terrace');
});

test('R20 first · real signed player → synthetic native handoff → same unit back, no ghost offer after walking away',async t=>{
  const {state,one,life,player,walk,land,make,native}=fixture(t);make();
  const original=one(`SELECT id,owner FROM world_entities WHERE state='{"coast":"chime"}'`);
  const item=()=>one('SELECT owner,holderId FROM world_entities WHERE id=?',original.id);
  life(/提议.*星渡/);walk(520,492);land();walk(610,480);land();
  assert.ok(!state().life.actions.some(e=>e.label.includes('撤回')));
  life(/提议.*星渡/);assert.equal(item().owner,original.owner);
  assert.equal(await native(/接受/),'accept');assert.equal(item().owner,'star');
  assert.equal(await native(/提议/),'offer');assert.equal(item().holderId,'star');
  const req=life(/接受/);assert.deepEqual(player.act(req),player.query(req.requestId));
  assert.equal(item().owner,original.owner);assert.equal(item().holderId,original.owner);
});

test('R20 first · two real chimes, two independent install receipts, no player must remain online',async t=>{
  const {state,one,life,send,make,native}=fixture(t);make(true);
  life(/提议.*星渡/);await native(/接受/);life(/贡献/);assert.equal(state().life.rack,1);
  send(state().leave);assert.equal(await native(/贡献/),'install');send(state().join);
  assert.equal(one("SELECT count(*) n FROM world_entities WHERE parentId='coast-rack'").n,2);
  assert.match(state().life.summary,/共同建成/);
});

test('R20 first · autumn preview exposes two verified PNGs only, never content or an arbitrary tree',()=>{
  const art=residentSkin();assert.deepEqual([...art.keys()],['/autumn/traveler.png','/autumn/traveler-directions.png']);
  assert.throws(()=>residentSkin(process.cwd()+'/examples/mods/tide-notes'),/INCOMPATIBLE_SKIN/);
});

test('R20 first · loopback restarts at saved tick, new presence, confirmed snapshot can be opened separately',async()=>{
  const {serveLab}=await import('../scripts/resident-lab.mjs');
  const slot=randomUUID().slice(0,16),backup=randomUUID().slice(0,16);
  async function session(options,run){
    const host=await serveLab(options);
    try{
      const get=async command=>{
        const res=await fetch(host.origin+(command?'/act':'/state'),{method:command?'POST':'GET',
          headers:{'x-ema-lab':'resident',origin:host.origin,'content-type':'application/json'},body:command&&JSON.stringify(command)});
        assert.equal(res.status,200);return (await res.json()).view;
      };
      const act=ref=>get({ref,requestId:randomUUID()});
      const start=await get();assert.equal(start.present,false);await run(await act(start.join),act,get);
    }finally{await host.close();}
  }
  await session({slot},async(view,act)=>{
    assert.equal(view.place.id,'home');await act(view.exits[0].ref);
    await new Promise(ok=>setTimeout(ok,2400));
  });
  for(const options of [{slot,backup},{slot:backup}])await session(options,async(view,act,get)=>{
    assert.equal(view.place.id,'terrace');await act(view.floor[0].ref);
    await new Promise(ok=>setTimeout(ok,1200));assert.equal((await get()).bag[0].name,'白贝壳');
  });
});

for(const reverse of [false,true])test(`R20 first · failed landing cannot revive either party's offer (reverse=${reverse})`,async t=>{
  const {state,one,life,send,make,native,core,player,elapse}=fixture(t);make();
  life(/提议.*星渡/);
  if(reverse){await native(/接受/);await native(/提议/);}
  const pending=state().life.actions.find(a=>reverse?/接受/.test(a.label):/撤回/.test(a.label));assert.ok(pending);
  const req=send(state().exits.find(e=>e.id==='garden').ref,'moving');
  core.setPlaceMeta('garden',{isPrivate:true});elapse(3000);core.advance(one('SELECT tick FROM world_clock').tick+3);
  player.settle();assert.equal(player.query(req.requestId).status,'blocked');
  assert.equal(state().place.id,'square');assert.ok(!state().life.actions.some(a=>/接受|撤回/.test(a.label)));
  send(pending.ref,'blocked');assert.equal(one("SELECT count(*) n FROM coast_exchange WHERE kind='accept'").n,Number(reverse));
});

test('R20 first · revoke the origin mid-walk: neither stop nor arrival bypasses the entry check',t=>{
  const {state,one,walk,send,core,player,elapse}=fixture(t);
  const req=walk(377,405),{stop,motion}=state().walk;
  const current=()=>one('SELECT place,revision FROM world_actors JOIN player_binding ON id=actorId');
  const before=current();core.setPlaceMeta('home',{isPrivate:true,isolatedZone:'sealed'});
  elapse(Math.floor(motion.remainingMs/2));send(stop,'blocked');assert.deepEqual(current(),before);
  elapse(motion.remainingMs);player.settle();assert.equal(player.query(req.requestId).status,'blocked');assert.deepEqual(current(),before);
});

test('R20 first · handoff views for both participants, no bystander, memory or rejoin replay',async t=>{
  const {make,state,one,life,send,native,core}=fixture(t);make();life(/提议.*星渡/);
  core.drain();
  const deliveries=()=>one(`SELECT count(*) n FROM outbox o JOIN facts f USING(eventId) JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
    WHERE f.kind='resident.handoff' AND o.state='confirmed' AND i.filtered=0 AND o.recipientRef='star' AND o.purpose='view'`).n;
  assert.equal(deliveries(),1);await native(/拒绝/);core.drain();assert.match(state().life.summary,/星渡谢绝/);
  assert.equal(one(`SELECT count(*) n FROM outbox JOIN facts USING(eventId) WHERE kind IN ('resident.handoff','handoff.changed') AND (purpose<>'view' OR recipientRef<>'star')`).n,0);
  send(state().leave);send(state().join);assert.doesNotMatch(state().life.summary,/谢绝/);
});

test('R20-10 · garden: speech crosses the fence, gifts do not; walk to the gate for both directions',async t=>{
  const {make,go,walk,land,state,player,one,core,life,native}=fixture(t);make();go('garden');
  const personaId='star';let moved;
  core.incoming(core.signal({personaId,sourceId:randomUUID(),contentRef:'initiative',deadline:61000}));
  await core.run(personaId,{sdk,synthetic:async({wire})=>{
    const {input,messages}=JSON.parse(wire),output=messages.find(m=>m.type==='tool_call_output');
    if(output){moved=JSON.parse(output.output);return sdk.assistantText('');}
    return tool('move',{destinationRef:input.scene.destinations.find(d=>d.name==='篱笆菜园').destinationRef},'enter');
  }});
  assert.equal(moved.status,'committed');walk(680,308);land();
  const view=state(),star=view.listeners.find(x=>x.name==='星渡');
  assert.ok(Math.hypot(star.x-680,star.y-308)<80);
  assert.equal(view.life.actions.some(a=>a.label.includes('赠送')),false);
  assert.equal(player.act({requestId:randomUUID(),ref:star.ref,text:'门边见。'}).status,'committed');
  core.drain();assert.ok(core.memories('star').some(m=>m.description.text==='门边见。'));
  walk(695,330,'blocked');walk(748,320);assert.ok(state().walk.motion.path.length>2);land();
  const owner=one('SELECT actorId FROM player_binding').actorId;
  life(/提议.*星渡/);await native(/接受/);await native(/提议/);life(/接受/);
  assert.equal(one(`SELECT owner FROM world_entities WHERE state='{"coast":"chime"}'`).owner,owner);
});
