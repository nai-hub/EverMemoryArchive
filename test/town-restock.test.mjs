import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,world,tool,data,result} from './ab-fixture.mjs';

const bare=()=>({...world,items:world.items.filter(i=>i.placeId!=='kitchen')});
const stock=f=>f.db.prepare(`SELECT kind,portions FROM entity_consumables c JOIN world_entities e ON e.id=c.entityId
  LEFT JOIN entity_origins o ON o.entityId=e.id
  WHERE o.entityId IS NULL AND e.placeId='kitchen' AND c.portions>0 ORDER BY kind`).all().map(r=>[r.kind,r.portions]);

test('I11 · one restock, two real supplies, replay and stale clients; no automatic feeding or inference',async t=>{
  const f=setup(t,{world:bare()});
  const {people,version}=await f.add('guest');
  const before=f.one('SELECT * FROM mat_bodies');
  const command={version,requestId:randomUUID()};
  const a=await f.call('restock',command);
  assert.deepEqual(a.restocked,{food:72,water:96});
  assert.deepEqual(stock(f),[['food',72],['water',96]]);
  await f.restart();
  assert.equal((await f.call('restock',command)).receiptId,a.receiptId);
  await f.call('restock',{...command,version:a.version},409);
  await f.call('restock',{...command,requestId:randomUUID()},409);
  await f.send('restock',{food:99},400);
  const b=await f.send('restock',{});
  assert.deepEqual(b.restocked,{food:0,water:0});
  const rec=await f.call('receipt',{requestId:command.requestId});
  assert.deepEqual(rec.restocked,a.restocked);
  assert.equal(rec.committedVersion,a.version);
  assert.equal(f.one('SELECT count(*) n FROM town_builds').n,2);
  assert.equal(f.one('SELECT count(*) n FROM turns').n,0);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,0);
  assert.deepEqual(f.one('SELECT * FROM mat_bodies'),before);
  f.authorize(false);await f.call('restock',command,403);f.authorize(true);
  await f.say(people[0].session,'合成选择');
  f.reply.push(i=>tool('move',{destinationRef:data(i).scene.destinations.find(d=>d.name==='小厨房').destinationRef}),
    ()=>tool('observe'),i=>tool('eat',{itemRef:result(i).items.find(x=>x.name==='补给饭团').itemRef}));
  assert.equal(await f.pulse(false),'completed');
  assert.equal(result(f.requests.at(-1)).status,'committed');
  assert.deepEqual((await f.send('restock',{})).restocked,{food:1,water:0});
});

test('I11 · second supply failure rolls back first item, facts, inventory and command',async t=>{
  const f=setup(t,{world:bare()});
  const {version}=await f.add('guest');
  const command={version,requestId:randomUUID()};
  const n=f.one('SELECT count(*) n FROM facts').n;
  f.db.exec(`CREATE TRIGGER no_water BEFORE INSERT ON entity_consumables WHEN NEW.kind='water'
    BEGIN SELECT RAISE(ABORT,'NOT_AVAILABLE'); END`);
  await f.call('restock',command,404);
  assert.deepEqual(stock(f),[]);
  assert.equal(f.one('SELECT count(*) n FROM facts').n,n);
  assert.equal(f.one('SELECT count(*) n FROM town_builds').n,0);
  assert.equal((await f.state()).version,version);
  assert.equal((await f.call('receipt',{requestId:command.requestId})).found,false);
});

test('I11 · public actor focus remains readable during restock and receipt lookup',async t=>{
  const {sceneCatalogVersion}=await import('../src/tool-catalog.mjs');
  const f=setup(t,{world:bare(),catalogVersion:sceneCatalogVersion,bodyRule:2});
  const room=(await f.add('reader')).people[0].session;
  await f.add('peer');
  await f.say(room,'合成观察');
  f.reply.push(i=>tool('focus',{targetRef:data(i).scene.actors[0].actorRef,duration:100}));
  assert.equal(await f.pulse(false),'completed');
  const state=await f.state();
  const requestId=randomUUID();
  const sent=await f.call('restock',{requestId,version:state.version});
  const rec=await f.call('receipt',{requestId});
  for(const view of [state,sent,rec]) assert.deepEqual(view.world.actors.find(a=>a.id==='reader').target,{kind:'actor',name:'peer'});
  assert.equal(rec.receiptId,sent.receiptId);
  assert.deepEqual(rec.restocked,{food:72,water:96});
});
