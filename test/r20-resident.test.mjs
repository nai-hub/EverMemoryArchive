import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {labWorld,home,settleLab} from '../scripts/resident-lab.mjs';
import {isolatedPlayer} from '../src/player.mjs';

const cmd=(ref,extra)=>({ref,requestId:randomUUID(),...extra});
function setup(t,opts={}){
  let now=1000,at=100;
  const lab=labWorld({...opts,clock:()=>now});
  const {core,player,store}=lab;
  t.after(()=>core.close());
  const one=sql=>store.db.prepare(sql).get();
  const send=(ref,extra)=>player.act(cmd(ref,extra));
  function go(id){
    const action=cmd(player.state().exits.find(p=>p.id===id).ref);
    assert.equal(player.act(action).status,'moving');
    assert.equal(player.state().place,undefined);
    assert.deepEqual(player.state().listeners,[]);
    core.advance(at+=2);player.settle();
    assert.equal(player.query(action.requestId).status,'committed');
    assert.equal(player.state().place.id,id);
  }
  return {...lab,one,send,go,elapse:ms=>{now+=ms;}};
}

test('R20-01/02 · explicit binding, no model identity, take, drop, store and retrieve one object',t=>{
  const {player,send,go,one}=setup(t);
  const initial=player.state();assert(!initial.present);
  assert.equal(one('SELECT count(*) n FROM player_binding').n,0);
  const request=cmd(initial.join);
  const result=player.act(request);assert.equal(result.status,'committed');
  assert.deepEqual(player.act(request),result);
  assert.equal(one('SELECT count(*) n FROM people').n,1);
  assert.equal(one('SELECT count(*) n FROM world_actors').n,2);
  go('terrace');
  const take=cmd(player.state().floor[0].ref);
  assert.equal(player.act(take).status,'committed');
  assert.equal(player.act(take).status,'committed');
  assert.equal(player.state().bag.length,1);
  assert.throws(()=>player.act({...take,ref:player.state().leave}),/FORBIDDEN/);
  assert.equal(send(take.ref).status,'blocked');
  go('home');
  assert.equal(send(player.state().bag[0].storeRef).status,'committed');
  assert.equal(player.state().bag.length,0);
  assert.equal(send(player.state().box[0].ref).status,'committed');
  assert.equal(send(player.state().bag[0].ref).status,'committed');
  assert.equal(player.state().floor[0].name,'白贝壳');
  assert.equal(one("SELECT placeId FROM world_entities WHERE id='shell2'").placeId,'home');
  assert.equal(one('SELECT count(*) n FROM gate_attempt').n,0);
});

test('R20-03/04 · speech is targeted and never retargeted or copied to chat',t=>{
  const {player,send,go,one}=setup(t);
  send(player.state().join);go('terrace');
  const snapshot=player.state();assert.equal(snapshot.listeners.length,1);
  const speech=cmd(snapshot.listeners[0].ref,{text:'我想去海边散散步。'});
  assert.equal(player.act(speech).status,'committed');
  assert.deepEqual(player.act(speech),player.query(speech.requestId));
  assert.equal(player.state().place.id,'terrace');
  go('beach');assert.equal(player.state().listeners.length,0);
  assert.equal(send(speech.ref,{text:'不再同地'}).status,'blocked');
  assert.equal(one('SELECT count(*) n FROM gate_attempt').n,0);
});

test('R20-01 · generation, expiry, untrusted identity, revoked commit and transit fencing',t=>{
  const {player,send,one,store,authority,elapse}=setup(t);
  const request=cmd(player.state().join);
  assert.throws(()=>player.act({...request,actorId:'sage'}),/FORBIDDEN/);
  let calls=0;
  const guarded=isolatedPlayer(store,{...home,authorize:()=>++calls===3?null:authority});
  const probe=guarded.state();calls=1;
  assert.throws(()=>guarded.act(cmd(probe.join)),/FORBIDDEN/);
  assert.equal(one('SELECT count(*) n FROM player_binding').n,0);
  player.act(request);
  const old=player.state();
  authority.permissionVersion++;
  assert.throws(()=>send(old.leave),/FORBIDDEN/);
  assert.equal(player.state().present,false);
  send(player.state().join);
  const current=player.state();send(current.exits[0].ref);
  send(player.state().leave);
  assert.equal(one('SELECT count(*) n FROM player_travel').n,0);
  assert.throws(()=>send(current.exits[0].ref),/FORBIDDEN/);
  send(player.state().join);elapse(300001);
  assert.equal(player.state().present,false);
  authority.subject='other';assert.throws(()=>player.query(request.requestId),/FORBIDDEN/);
  authority.mode='paused';assert.throws(()=>player.state(),/FORBIDDEN/);
});

test('R20-02 · reopen keeps one home and bag, never renews presence automatically',t=>{
  const file=join(mkdtempSync(join(tmpdir(),'ema-player-')),'town.sqlite');
  const a=setup(t,{file});a.send(a.player.state().join);a.go('terrace');
  const take=cmd(a.player.state().floor[0].ref);const saved=a.player.act(take);
  const old=a.player.state();a.core.close();
  const b=setup(t,{file});assert.equal(b.player.state().present,false);
  assert.throws(()=>b.send(old.leave),/FORBIDDEN/);
  assert.deepEqual(b.player.query(take.requestId),saved);
  b.send(b.player.state().join);const restored=b.player.state();
  assert.equal(restored.place.id,'terrace');assert.equal(restored.bag.length,1);
});

test('R20-02 · clock, arrival authority and destination gate are independent of polling',t=>{
  const {core,player,authority,one,send}=setup(t);
  send(player.state().join);
  const travel=cmd(player.state().exits[0].ref);
  player.act(travel);
  for(let i=0;i<5;i++) assert.equal(player.state().transit.remaining,2);
  core.setPlaceMeta('terrace',{isPrivate:true});core.advance(102);player.settle();
  assert.equal(player.query(travel.requestId).status,'blocked');
  assert.equal(player.state().place.id,'home');
  core.setPlaceMeta('terrace',{isPrivate:false});
  const again=cmd(player.state().exits[0].ref);player.act(again);
  authority.permissionVersion++;core.advance(104);player.settle();
  assert.equal(player.query(again.requestId).status,'blocked');
  assert.equal(one('SELECT count(*) n FROM player_travel').n,0);
  assert.equal(player.state().present,false);
});

test('R20-01 · restricted home cannot be claimed even after a valid offer',t=>{
  const {core,player,one,send}=setup(t);
  const {join}=player.state();
  core.setPlaceMeta('home',{isolatedZone:'restricted'});
  assert.equal(send(join).status,'blocked');
  assert.equal(one('SELECT count(*) n FROM player_binding').n,0);
  assert.equal(one('SELECT count(*) n FROM world_actors').n,1);
});

test('R20-02 · an expired arrival cannot commit even at the last millisecond',t=>{
  let samples=null;
  const lab=labWorld({clock:()=>samples?.shift()??1000});
  const {core,player}=lab;
  t.after(()=>core.close());
  player.act(cmd(player.state().join));
  const trip=cmd(player.state().exits[0].ref);player.act(trip);core.advance(102);
  samples=[300999,300999,301000,301000];
  settleLab(lab);
  assert.equal(player.query(trip.requestId).status,'blocked');
  player.act(cmd(player.state().join));assert.equal(player.state().place.id,'home');
});

test('R20-04 · a saved position never becomes an NPC or an NPC listener',async t=>{
  const {createSocial}=await import('../src/social.mjs');
  const {store,player,send,go,elapse}=setup(t);
  const social=createSocial({...store,clock:()=>100,publish:()=>assert.fail("read-only")});
  const see=()=>store.tx(()=>social.visibleActors({personaId:'sage'},{actor:{place:'terrace'},ref:()=>''}));
  send(player.state().join);go('terrace');
  assert.deepEqual(see(),[]);
  send(player.state().exits[0].ref);assert.deepEqual(see(),[]);
  send(player.state().leave);assert.deepEqual(see(),[]);
  send(player.state().join);elapse(300001);assert.deepEqual(see(),[]);
});
