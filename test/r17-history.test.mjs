// R17-13 / HF-22. Scoped I11 calls and real transfers in isolated managed
// worlds. Synthetic letters only; no provider or channel is invoked.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {soulHistory} from '../src/soul-history.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';

const page=(f,w,changes={},status=200)=>f.req('world/history',w,{id:'alice',source:null,cursor:null,...changes},status);
const mode=(f,{worldInstanceId,scope,revision,runGeneration},mode)=>f.req('world/mode',null,{worldInstanceId,scope,revision,runGeneration,mode});
async function fixture(t) {
  const f=await universeFixture(t);
  for (let i=0;i<2;i++) await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [a]=await f.list();await f.add(a,'alice');
  return f;
}
async function move(f,target) {
  const cmd=await f.command(target,'alice');
  assert.equal((await f.req('world/transfer',target,cmd)).stage,'DONE');
}
async function send(f,w,text) {
  const {version,people}=await f.state(w);
  await f.req('message',w,{version,room:people.find(p=>p.id==='alice').session,text,mention:null});
}
const letters=(prefix,n)=>`WITH RECURSIVE numbers(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM numbers WHERE i<${n})
  INSERT INTO town_messages(room,at,sender,text,receipt)
  SELECT session,host_ms/1000,CASE WHEN i%2=0 THEN id END,'${prefix}'||i,'${prefix}'||i
  FROM numbers,town_people,ema_store WHERE id='alice' ORDER BY i;`;
const snapshot=(f,...worlds)=>[
  ...worlds.map(w=>['town_messages','town_people','town_inputs','chat_thread_state','town_readings',
    'town_channel_links','gate_attempt','world_clock','town_revision','town_commands'].map(table=>f.read(w,`SELECT * FROM ${table}`))),
  ...['memory_heads','memory_entries','memory_reinforcement','soul_residency','universe_commands'].map(table=>f.read(null,`SELECT * FROM ${table}`))
];

test('R17-13 · 249+19, stable keysets across new letters, paused / archived empty origin and revocation',async t=>{
  const f=await fixture(t);let [a,b]=await f.list();
  await f.edit(a,letters('A',249));[a,b]=await f.list();
  f.advance(10);await move(f,b);
  await f.add(b,'bob');
  await f.edit(b,letters('B',19)+`UPDATE chat_thread_state SET unreadCount=3,focusUntilMs=123456789 WHERE personaId='alice';`);
  [a,b]=await f.list();assert.equal(a.residents,0);
  const before=snapshot(f,a,b),first=await page(f,b);
  assert.equal(first.chronology,'host');assert.equal(first.unavailable,false);
  assert.equal(first.sources.length,2);assert.equal(first.messages.length,50);assert.ok(first.cursor);
  assert.equal(first.messages[0].text,'A219');assert.equal(first.messages.at(-1).text,'B19');
  assert.equal(first.messages.at(-1).at,f.config.clock()/1000);
  const source=first.messages[0].source;
  assert.equal((await page(f,b,{source})).messages.at(-1).text,'A249');
  await page(f,b,{source,cursor:first.cursor},409);await page(f,b,{id:'bob',cursor:first.cursor},409);
  await page(f,b,{id:'bob',source},409);await page(f,b,{source:a.worldInstanceId},409);
  await page(f,b,{cursor:'invented'},409);await page(f,b,{soulId:'alice'},400);await page(f,b,{file:'other'},400);
  await page(f,a,{},403);await page(f,b,{id:'unknown'},403);
  assert.deepEqual(snapshot(f,a,b),before);
  await send(f,b,'new');
  const after=snapshot(f,a,b),messages=[...first.messages];let cursor=first.cursor;
  while (cursor) {
    const next=await page(f,b,{cursor});
    assert.deepEqual(next.sources,first.sources);assert.ok(next.messages.length<=50 && next.messages.length);
    messages.unshift(...next.messages);cursor=next.cursor;assert.ok(messages.length<=268);
  }
  assert.deepEqual(messages.map(m=>m.text),[...Array.from({length:249},(_,i)=>`A${i+1}`),...Array.from({length:19},(_,i)=>`B${i+1}`)]);
  assert.ok(messages.every(m=>typeof m.seq==='string' && /^[a-f0-9]{64}$/.test(m.seq)));
  assert.equal(new Set(messages.map(m=>m.source+':'+m.seq)).size,268);
  assert.equal(new Set(messages.map(m=>m.segment)).size,2);
  assert.equal((await page(f,b)).messages.at(-1).text,'new');assert.deepEqual(snapshot(f,a,b),after);
  const expires=performance.now()+300_001;
  const clock=t.mock.method(performance,'now',()=>expires);
  await page(f,b,{cursor:first.cursor},409);clock.mock.restore();
  const sessionPage=await page(f,b);
  await f.req('session',b,{id:'alice',version:(await f.state(b)).version});
  await page(f,b,{cursor:sessionPage.cursor},409);await page(f,b,{source},409);
  const fresh=(await page(f,b)).messages[0].source;
  for (const state of ['paused','archived']) {
    await mode(f,a,state);[a,b]=await f.list();
    const frozen=snapshot(f,a,b);
    assert.equal((await page(f,b,{source:fresh})).messages.at(-1).text,'A249');
    assert.equal((await f.list())[0].mode,state);assert.deepEqual(snapshot(f,a,b),frozen);
  }
  const archived=await page(f,b);
  await f.edit(a,"UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='alice'");
  [a,b]=await f.list();await page(f,b,{cursor:archived.cursor},409);await page(f,b,{source:fresh},409);
  const restricted=await page(f,b);
  assert.equal(restricted.sources.length,1);assert.equal(restricted.messages.length,20);
  assert.equal(restricted.cursor,null);assert.equal(restricted.unavailable,false);
  assert.doesNotMatch(JSON.stringify(restricted),/A[0-9]|soulId|databaseId|room|receipt|permissionVersion|total|count/);
  assert.equal(f.calls(),0);
});

test('R17-13 · same local id, old sessions, public/external/other-party and protocol exclusions',async t=>{
  const f=await fixture(t);let [a,b]=await f.list();
  await f.add(a,'bob');await send(f,a,'<|DSML|owner');
  await f.req('session',a,{id:'alice',version:(await f.state(a)).version});
  await send(f,a,'second');
  await f.edit(a,`INSERT INTO town_messages(room,at,sender,text,receipt) SELECT session,host_ms/1000,id,'reply','r' FROM town_people,ema_store WHERE id='alice';
    INSERT INTO town_messages(room,at,sender,text,receipt) SELECT session,0,id,'<|DSML|hidden','p' FROM town_people WHERE id='alice';
    INSERT INTO town_messages(room,at,sender,text,receipt) SELECT session,0,'bob','wrong sender','w' FROM town_people WHERE id='alice';
    INSERT INTO town_messages(room,at,text,receipt) SELECT session,0,'other','o' FROM town_people WHERE id='bob';
    INSERT INTO town_messages(room,at,text,receipt) VALUES('public',0,'public','u'),('outside',0,'not a web room','x');`);
  [a,b]=await f.list();await f.add(b,'alice');await send(f,b,'different soul');
  f.advance(5);await move(f,b);
  const friend=(await f.state(b)).people.find(p=>p.id!=='alice');assert.ok(friend);
  const view=await page(f,b,{id:friend.id});
  assert.equal(view.chronology,'host');
  assert.deepEqual(view.messages.map(m=>[m.sender,m.text]),[['owner','<|DSML|owner'],['owner','second'],['friend','reply']]);
  assert.deepEqual((await page(f,b)).messages.map(m=>m.text),['different soul']);
  assert.deepEqual(Object.keys(view.messages[0]).sort(),['at','segment','sender','seq','source','sourceName','text']);
  assert.equal(f.calls(),0);
});

test('R17-13 · return segments, same-second ties and host time outside a residence',async t=>{
  const f=await fixture(t);let [a,b]=await f.list();
  await send(f,a,'first');f.advance(10);await move(f,b);await send(f,b,'middle');
  f.advance(10);await move(f,a);await send(f,a,'last');
  const history=await page(f,a);
  assert.equal(history.chronology,'host');assert.equal(history.sources.length,2);
  assert.deepEqual(history.messages.map(m=>m.text),['first','middle','last']);
  assert.equal(new Set(history.messages.map(m=>m.segment)).size,3);
  await f.edit(b,"UPDATE town_messages SET at=0 WHERE text='middle'");[a,b]=await f.list();
  const partial=await page(f,a);
  assert.equal(partial.chronology,'residence');assert.deepEqual(partial.messages.map(m=>m.text),['first','middle','last']);
  assert.equal(f.calls(),0);
});

test('R17-13 · loss of a source invalidates the entire snapshot, fresh reads omit the unavailable store',async t=>{
  const f=await fixture(t);let [a,b]=await f.list();
  await f.edit(a,letters('origin',60));[a,b]=await f.list();await move(f,b);await send(f,b,'here');
  const {folder}=f.config,db=new DatabaseSync(join(folder,'universe.sqlite'),{readOnly:true});
  t.after(()=>db.close());
  const lookup=id=>db.prepare('SELECT * FROM world_registry WHERE worldInstanceId=?').get(id);
  const h={id:b.worldInstanceId,row:lookup(b.worldInstanceId)};
  let blocked=false;
  const history=soulHistory({store:{db},lookup,handles:new Map([[h.id,h]]),scope:()=>b.scope,inspect(row,read){
    if (blocked && row.worldInstanceId===a.worldInstanceId) throw Error('offline');
    const local=new DatabaseSync(join(folder,'worlds',row.worldInstanceId,'town.sqlite'),{readOnly:true});
    try {return read(local);} finally {local.close();}
  }});
  const query={id:'alice',source:null,cursor:null},all=history(h,query);
  assert.ok(all.cursor);assert.equal(all.unavailable,false);
  const before=history.version(h,'alice');
  blocked=true;
  assert.notEqual(history.version(h,'alice'),before);
  assert.throws(()=>history(h,{...query,cursor:all.cursor}),/STALE_VERSION/);
  const partial=history(h,query);
  assert.equal(partial.unavailable,true);assert.equal(partial.sources.length,1);
  assert.equal(partial.cursor,null);assert.deepEqual(partial.messages.map(m=>m.text),['here']);
  assert.doesNotMatch(JSON.stringify(partial),/origin|offline|total|count/);
});

test('R17-13 · ambiguous repeated stay keeps local sequence across pages; hidden rows do not add a page',async t=>{
  const f=await fixture(t);let [a,b]=await f.list();
  await f.edit(a,letters('A',50)+`INSERT INTO town_messages(room,at,sender,text,receipt)
    SELECT session,1,id,'<|DSML|hidden','redacted' FROM town_people;`);
  [a,b]=await f.list();assert.equal((await page(f,a)).cursor,null);
  await move(f,b);await send(f,b,'same second');await move(f,a);await send(f,a,'again');
  const first=await page(f,a),next=await page(f,a,{cursor:first.cursor});
  assert.equal(first.chronology,'residence');assert.equal(first.chronology,next.chronology);assert.equal(next.cursor,null);
  const rows=[...next.messages,...first.messages];
  assert.equal(rows.length,52);
  assert.deepEqual(rows.filter(m=>m.text!=='same second').map(m=>m.text),[...Array.from({length:50},(_,i)=>`A${i+1}`),'again']);
  assert.equal(f.calls(),0);
});
