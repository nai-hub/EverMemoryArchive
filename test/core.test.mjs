import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {openStore} from '../src/store.mjs';
import {runtime,digest} from '../src/runtime.mjs';
import {delivery} from '../src/delivery.mjs';
import {createGate,fixturePolicy} from '../src/gate.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'ema4-'));
  const file = join(root,'test.sqlite');
  let ms = 100, s;
  function reopen() {
    s?.close();
    const store = openStore({file,projectId:'p',worldInstanceId:'w',clock:()=>ms});
    const rt = runtime(store);
    s = {...store,rt,events:delivery({...store,person:rt.person}),file,reopen,tick:n=>{ms=n;}};
    return s;
  }
  t.after(()=>{s?.close();rmSync(root,{recursive:true});});
  reopen();
  for (const personaId of ['a','b']) s.rt.register({personaId,profile:'one',tools:['move']});
  return s;
}
const signal = (personaId,sourceId,parentTaskRef=null) => ({personaId,sourceId,parentTaskRef,contentRef:'source',deadline:900000});
const fact = i => ({schemaVersion:1,eventId:`e${i}`,receiptId:`r${i}`,type:'presence.moved',turnId:'t',rootEventId:'root',
  personaId:'a',worldInstanceId:'w',occurredAt:i,visible:{to:'hall'}});

test('V-R16: interrupted offer, consumption rollback, lost ACK, expiry and serial writers',t=>{
  let s = fixture(t);
  const w = s.rt.signal(signal('a','one'));
  s = s.reopen();
  s.db.exec(`CREATE TEMP TRIGGER fail BEFORE INSERT ON consumption BEGIN SELECT RAISE(ABORT,'fault'); END`);
  assert.throws(()=>s.rt.consume(w),/fault/);
  assert.equal(s.db.prepare('SELECT count(*) n FROM turns').get().n,0);
  s = s.reopen();
  const ack = s.rt.consume(w);
  s = s.reopen();
  assert.deepEqual(s.rt.consume(w),ack);
  assert.equal(s.rt.confirm(ack),true);
  assert.throws(()=>s.rt.signal({...signal('a','one'),contentRef:'different'}),/CONFLICT/);
  const next = s.rt.consume(s.rt.signal(signal('a','two')));
  const first = s.rt.claim('a');
  assert.equal(first.turnId,ack.turnId);
  assert.equal(s.rt.claim('a'),null);
  s.tick(70000);
  assert.equal(s.rt.claim('a').turnId,next.turnId);
  assert.equal(s.rt.authorize(first),false);
  assert.equal(s.rt.consume(s.rt.signal({...signal('a','old'),deadline:12})).outcome,'EXPIRED');
});

test('V-R14: five bounded opportunities, conserved root, 1700 units; no sixth or depth four',async t=>{
  const s=fixture(t);
  const gate=createGate({...s,authorize:s.rt.authorize,policy:fixturePolicy});
  const parents=[null];
  const ids=[];
  for(let i=0;i<7;i++) {
    const actor=i%2?'a':'b';
    const msg=signal(actor,`wake${i}`,parents.shift());
    const ack=s.rt.consume(s.rt.signal(msg));
    if(i>=5) {assert.equal(ack.outcome,'ROOT_LIMIT'); continue;}
    const c=s.rt.claim(actor);
    ids.push(c.rootEventId);
    parents.push(c.turnId,c.turnId);
    const r=await gate.run(c,{kind:'text',key:'first',round:1,wire:'x'.repeat(100)},async()=>({value:'x',outputUnits:20}));
    assert.ok(r.ok);
    assert.ok(s.rt.finish(c,'completed'));
    assert.deepEqual(s.rt.consume(s.rt.signal(msg)),ack);
  }
  assert.equal(new Set(ids).size,1);
  assert.equal(gate.stats().spent,1700);
  let parent=null;
  for(let i=0;i<=4;i++) {
    const r=s.rt.consume(s.rt.signal(signal('a',`chain${i}`,parent)));
    assert.equal(r.outcome,i===4?'ROOT_LIMIT':'queued');
    parent=r.turnId;
  }
});

test('V-R07/08: 120 backlog, cancellation, bounded batches and no restart inference',t=>{
  let s=fixture(t);
  s.tx(()=>{for(let i=0;i<120;i++) s.events.publish({...fact(i),personaId:i===70?'b':'a'});});
  const sizes=[s.events.drain()];
  assert.ok(s.rt.rotate('b',1,{enabled:false,tools:[]}));
  for (const ms of [86399999,86400001,5,6]) {
    s.tick(ms); s=s.reopen(); sizes.push(s.events.drain()); s.now();
  }
  assert.deepEqual(sizes,[32,32,32,24,0]);
  assert.equal(s.now(),86400001);
  assert.equal(s.db.prepare('SELECT count(*) n FROM experiences').get().n,119);
  assert.equal(s.events.memories('b').length,0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM turns').get().n,0);
});

test('V-R17: immutable recipient and purpose, stale ACK, replay of consumer commit',t=>{
  let s=fixture(t);
  const views=['a','b'].flatMap(recipientRef=>['memory','view'].map(purpose=>({recipientRef,purpose,visible:{to:'hall'}})));
  s.tx(()=>s.events.publish(fact(0),views));
  const [one,two]=s.events.batch();
  const ack=s.events.consume(one);
  assert.ok(s.events.confirm(ack));
  const old=s.events.consume(two);
  assert.ok(s.events.renew(two));
  assert.equal(s.events.confirm(old),false);
  s=s.reopen();
  assert.equal(s.events.batch().length,3);
  assert.equal(s.events.consume(s.events.batch()[0]).commitRef,old.commitRef);
  assert.equal(s.events.drain(),3);
  assert.equal(s.events.drain(),0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM inbox').get().n,4);
  assert.equal(s.events.memories('a').length,1);
  assert.equal(s.events.memories('b').length,1);
});

test('V-R11: failed personal writes terminate after three attempts across reopen',t=>{
  let s=fixture(t);
  s.tx(()=>s.events.publish(fact(1)));
  s.db.exec(`CREATE TRIGGER fail BEFORE INSERT ON experiences BEGIN SELECT RAISE(ABORT,'fault'); END`);
  for(let i=0;i<3;i++){s=s.reopen();assert.equal(s.events.drain(),1);}
  assert.equal(s.events.drain(),0);
  assert.equal(s.db.prepare('SELECT state FROM outbox').get().state,'NEEDS_ATTENTION');
  assert.equal(s.db.prepare('SELECT count(*) n FROM inbox').get().n,0);
});

for (const same of [true,false]) test(`V-R02/03: independent processes, ${same?'same writer':'last 3040 units'}`,{timeout:10000},async t=>{
  const s=fixture(t);
  for (const actor of ['a','b']) s.rt.consume(s.rt.signal(signal(actor,'one')));
  const workers=['a',same?'a':'b'].map(a=>fork(new URL('./worker.mjs',import.meta.url),[s.file,a],{env:{}}));
  const exits=workers.map(w=>once(w,'exit'));
  await Promise.all(workers.map(w=>once(w,'message')));
  const replies=workers.map(w=>once(w,'message'));
  workers.forEach(w=>w.send('go'));
  const result=(await Promise.all(replies)).map(([reply])=>reply);
  assert.equal(result.filter(r=>r.claimed).length,same?1:2);
  assert.equal(result.filter(r=>r.ok).length,1);
  assert.equal(result.reduce((n,r)=>n+r.received,0),1);
  assert.deepEqual(await Promise.all(exits),[[0,null],[0,null]]);
  assert.equal(s.db.prepare('SELECT sum(actual) cost FROM gate_attempt').get().cost,3040);
});

test('I08: unknown schema blocks later events in the same stream only',t=>{
  const s=fixture(t);
  s.tx(()=>{
    s.events.publish({...fact(1),schemaVersion:2,streamId:'S',seq:1});
    s.events.publish({...fact(2),schemaVersion:1,streamId:'S',seq:2});
    s.events.publish(fact(3));
  });
  assert.equal(s.events.drain(),3);
  assert.deepEqual(s.events.memories('a').map(m=>m.eventId),['e3']);
  assert.equal(s.events.drain(),0);
});

test('I08: zero-row acknowledgement is bounded; no duplicate memory',t=>{
  const s=fixture(t);
  s.tx(()=>s.events.publish(fact(1)));
  s.db.exec(`CREATE TRIGGER lost BEFORE UPDATE ON outbox WHEN NEW.state='confirmed' BEGIN SELECT RAISE(IGNORE); END`);
  assert.deepEqual(Array.from({length:5},()=>s.events.drain()),[1,1,1,0,0]);
  assert.equal(s.events.memories('a').length,1);
});

for(const offset of [31000,86400000]) test(`I04: authorization crosses submission boundary ${offset}`,async t=>{
  const s=fixture(t);
  s.rt.consume(s.rt.signal(signal('a','one')));
  const c=s.rt.claim('a');
  let checks=0,sent=0;
  const gate=createGate({...s,policy:fixturePolicy,authorize:ctx=>{
    const ok=s.rt.authorize(ctx);
    if(++checks===3) s.tick(offset);
    return ok;
  }});
  const r=await gate.run(c,{kind:'text',wire:'x',key:'k',round:1},async()=>{sent++;return {value:'x',outputUnits:1};});
  assert.equal(sent,0);
  assert.equal(r.ok,false);
  assert.equal(gate.stats().reserved,0);
});

import {stages} from '../src/stages.mjs';
function stageFixture(s) {
  return stages({...s,publish:s.events.publish,authorize:(a,receipt)=>{
    const p=s.rt.person(a.personaId);
    return receipt===`grant:${a.turnId}` && p.enabled===1 && p.runtimeGeneration===a.runtimeGeneration && p.permissionVersion===a.permissionVersion;
  }});
}
test('V-R15: five grants, 15 stages, 45 fenced attempts; no fourth stage or model',t=>{
  let s=fixture(t), engine=stageFixture(s), attempts=0;
  const grants=[];
  for(let i=0;i<5;i++) {
    const ack=s.rt.consume(s.rt.signal(signal('a',`grant${i}`,i?grants[Math.floor((i-1)/2)].turnId:null)));
    const c=s.rt.claim('a');
    grants.push({turnId:ack.turnId,activityId:engine.accept(c,`grant:${c.turnId}`,[1,2,3])});
    s.rt.finish(c,'completed');
  }
  for(let stage=1;stage<=3;stage++) {
    engine.advance(stage);
    for(const {activityId} of grants) {
      let old;
      for(let retry=0;retry<3;retry++) {
        const grant=engine.acquire(activityId,stage,stage);
        assert.ok(grant); attempts++;
        if (old) assert.equal(engine.commit(old),null);
        old=grant;
        if(retry<2) s.tick(86400000+1100*attempts);
        else assert.ok(engine.commit(grant));
      }
    }
    s=s.reopen(); engine=stageFixture(s);
  }
  assert.equal(attempts,45);
  assert.equal(s.db.prepare('SELECT count(*) n FROM stage_effects').get().n,15);
  assert.equal(engine.acquire(grants[0].activityId,4,4),null);
  assert.equal(s.events.drain(),15);
});
test('V-R10: stage transaction rollback, pause and fencing',t=>{
  const s=fixture(t), engine=stageFixture(s);
  s.rt.consume(s.rt.signal(signal('a','grant')));
  const c=s.rt.claim('a');
  const key=engine.accept(c,`grant:${c.turnId}`,[1]);
  assert.equal(engine.acquire(key,1,1),null);
  engine.advance(1);
  const first=engine.acquire(key,1,1);
  s.db.exec(`CREATE TEMP TRIGGER fail BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'fault'); END`);
  assert.throws(()=>engine.commit(first),/fault/);
  assert.equal(s.db.prepare('SELECT count(*) n FROM stage_effects').get().n,0);
  assert.ok(engine.pause(key,1));
  assert.equal(engine.commit(first),null);
});

test('V-R10: two independent executors race a single authorized completion', {timeout:10000},async t=>{
  const s=fixture(t),engine=stageFixture(s);
  s.rt.consume(s.rt.signal(signal('a','race')));
  const c=s.rt.claim('a');
  const activityId=engine.accept(c,`grant:${c.turnId}`,[1]);
  s.rt.finish(c,'completed');
  engine.advance(1);
  const workers=[0,1].map(()=>fork(new URL('./worker.mjs',import.meta.url),[s.file,'a',activityId],{env:{}}));
  const exits=workers.map(w=>once(w,'exit'));
  await Promise.all(workers.map(w=>once(w,'message')));
  const replies=workers.map(w=>once(w,'message'));
  workers.forEach(w=>w.send('go'));
  assert.equal((await Promise.all(replies)).filter(([ok])=>ok).length,1);
  assert.deepEqual(await Promise.all(exits),[[0,null],[0,null]]);
  assert.equal(s.db.prepare('SELECT count(*) n FROM stage_effects').get().n,1);
  assert.equal(s.events.drain(),1);
});

import {openCore, session, buildStimuliText} from '../src/core.mjs';
import {createWorld} from '../src/world.mjs';
test('I05/I08: restart after effect commit only looks up durable results, missing command is quarantined',async t=>{
  const s=fixture(t);
  const options={file:s.file,projectId:'p',worldInstanceId:'w',clock:()=>100,policy:fixturePolicy};
  const core=openCore(options);
  core.seed({places:[{id:'r',name:'room'}],actors:[{personaId:'a',placeId:'r'}],items:[{id:'i',name:'book',placeId:'r'}]});
  core.close();
  s.rt.consume(s.rt.signal(signal('a','interrupted')));
  const context=s.rt.claim('a');
  const gate=createGate({...s,authorize:s.rt.authorize,policy:fixturePolicy});
  const model=await gate.run(context,{kind:'text',round:1,key:'first',wire:'x'},async()=>({value:null,outputUnits:0}));
  assert.ok(model.ok);
  const c={...context,attemptId:model.attemptId};
  const world=createWorld({...s,authorize:x=>gate.valid(x),publish:s.events.publish});
  const itemRef=world.snapshot(c).items[0].itemRef;
  for(const k of ['accepted','missing']) s.db.prepare(`INSERT INTO native_calls VALUES(?,?,?,?,'pending',NULL)`).run(c.turnId,k,digest(['take',{itemRef}]),model.attemptId);
  const result=world.dispatch(c,{callId:'accepted',name:'take',args:{itemRef}});
  assert.equal(result.visible.status,'committed');
  s.close();
  for(let i=0;i<3;i++) {
    const resumed=openCore(options);
    assert.equal(resumed.reconcile(),i?0:2);
    assert.equal(resumed.drain(),i?0:1);
    assert.equal(resumed.stats().attempts,1);
    resumed.close();
  }
  const reopened=s.reopen();
  assert.equal(reopened.db.prepare('SELECT count(*) n FROM world_effects').get().n,1);
  assert.equal(reopened.db.prepare("SELECT receiptId FROM native_calls WHERE callId='accepted'").get().receiptId,result.receiptId);
  assert.equal(reopened.db.prepare("SELECT state FROM native_calls WHERE callId='missing'").get().state,'NEEDS_ATTENTION');
});

test('I08: temporary predecessor ACK loss defers, then releases its successor',t=>{
  const s=fixture(t);
  s.tx(()=>{
    for(const seq of [1,2]) s.events.publish({...fact(seq),streamId:'same',seq});
  });
  s.db.exec(`CREATE TEMP TRIGGER fault BEFORE UPDATE ON outbox WHEN NEW.state='confirmed' AND OLD.attempts=0 AND OLD.eventId='e1' BEGIN SELECT RAISE(IGNORE); END`);
  assert.equal(s.events.drain(),2);
  assert.equal(s.events.memories('a').length,1);
  assert.equal(s.events.drain(),2);
  assert.equal(s.events.memories('a').length,2);
  assert.equal(s.events.drain(),0);
});

test('V-R10/11: invalid grants, async/false publication, failed attempts never reused',t=>{
  const s=fixture(t);
  let calls=0;
  const engine=stages({...s,authorize:()=>true,publish:()=>{
    calls++;
    if(calls===1) return false;
    if(calls===2) return Promise.resolve();
    throw Error('PUBLICATION_FAILED');
  }});
  s.rt.consume(s.rt.signal(signal('a','once')));
  const c=s.rt.claim('a');
  assert.throws(()=>engine.accept(c,'grant',[,2]),/INVALID_GRANT/);
  const key=engine.accept(c,'grant',[1]);
  engine.advance(1);
  for(let i=1;i<=3;i++) {
    const grant=engine.acquire(key,1,1);
    assert.ok(grant);
    assert.throws(()=>engine.commit(grant),/PUBLICATION_FAILED/);
    assert.equal(engine.commit(grant),null);
    assert.equal(calls,i);
    s.tick(i*2000);
  }
  assert.equal(engine.acquire(key,1,1),null);
  assert.equal(s.db.prepare('SELECT count(*) n FROM stage_effects').get().n,0);
  assert.equal(s.db.prepare('SELECT state FROM activities').get().state,'NEEDS_ATTENTION');
});

test('V-R10: rejected publication rolls back without terminating the worker',async t=>{
  const s=fixture(t);
  const engine=stages({...s,authorize:()=>true,publish:e=>{
    s.events.publish(e);
    return Promise.reject(Error('rejected publication'));
  }});
  s.rt.consume(s.rt.signal(signal('a','rejection')));
  const c=s.rt.claim('a');
  const key=engine.accept(c,'grant',[1]);
  engine.advance(1);
  assert.throws(()=>engine.commit(engine.acquire(key,1,1)),/PUBLICATION_FAILED/);
  await new Promise(resolve=>setImmediate(resolve));
  for (const table of ['stage_effects','facts','outbox']) {
    assert.equal(s.db.prepare(`SELECT count(*) n FROM ${table}`).get().n,0);
  }
});

test('private parent scope is neither transferable nor valid after rotation',t=>{
  const {rt}=fixture(t);
  const route={channelPluginId:'web',accountRef:'account',externalConversationRef:'chat',ownerId:'owner',
    audienceRef:'reader',scope:'private',senderRef:'user',bindingVersion:1};
  const parent=rt.consume(rt.signal({...signal('a','private'),route})).turnId;
  assert.equal(rt.signal(signal('b','other',parent)),null);
  assert.ok(rt.signal(signal('a','own',parent)));
  assert.ok(rt.rotate('a',1,{enabled:true,tools:[]}));
  assert.equal(rt.signal(signal('a','stale',parent)),null);
});

test('G04 I08 stale claimant and stale ACK across restart never repeat a local commit',t=>{
  let s=fixture(t);
  s.tx(()=>s.events.publish(fact(1)));
  const [d]=s.events.batch(),a=s.events.claim(d);
  assert.ok(a);assert.equal(s.events.claim(d),null);
  const old=s.events.consume(a);
  for(let i=0;i<3;i++){s=s.reopen();assert.equal(s.events.batch().length,0);}
  s.tick(3100);
  const b=s.events.claim(s.events.batch()[0]);
  assert.equal(s.events.confirm(old),false);assert.equal(s.events.consume(a),null);
  const next=s.events.consume(b);assert.equal(next.commitRef,old.commitRef);
  assert.equal(s.events.confirm(next),true);
  assert.equal(s.events.memories('a').length,1);
  assert.equal(s.db.prepare('SELECT count(*) n FROM delivery_claim').get().n,0);
});

test('G04 I08 W17 out-of-order 22,20,21,21 with restart, frozen audience and projection repair',t=>{
  let s=fixture(t);
  const put=(i,type)=>s.tx(()=>s.events.publish({...fact(i),streamId:'room',seq:i,type}));
  // The first 19 facts are outside the memory purpose of this audience.
  s.tx(()=>{for(let i=1;i<20;i++)s.events.publish({...fact(i),streamId:'room',seq:i},
    [{recipientRef:'b',purpose:'view',visible:{}}]);});
  assert.equal(s.events.drain(),19);
  put(22,'social.spoken');assert.equal(s.events.drain(),0);
  put(20,'activity.started');assert.equal(s.events.drain(),1);
  assert.deepEqual(s.events.memories('a').map(r=>r.eventId),['e20']);
  s=s.reopen();put(21,'presence.moved');
  const [arrival,speech]=s.events.batch();assert.equal(s.events.consume(speech),null);
  const ack=s.events.consume(arrival);assert.deepEqual(s.events.consume(arrival),ack);
  assert.ok(s.events.confirm(ack));assert.equal(s.events.drain(),1);
  const prior=s.events.memories('a');assert.deepEqual(prior.map(r=>r.eventId),['e22','e21','e20']);
  s.db.exec('DELETE FROM experiences');
  assert.equal(s.events.repairExperiences('b'),0);
  assert.equal(s.events.repairExperiences('a'),3);assert.equal(s.events.repairExperiences('a'),0);
  assert.deepEqual(s.events.memories('a'),prior);
  s.rt.rotate('a',1,{enabled:true,tools:[]});
  assert.equal(s.events.memories('a').length,0);assert.equal(s.events.repairExperiences('a'),0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM turns').get().n,0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM facts').get().n,22);
});

import { homedir } from 'node:os';
import { sessionKey } from '../src/runtime.mjs';
import { penguinPolicy, createPenguinPolicy } from '../src/gate.mjs';
import { sceneTownTools, sceneCatalogVersion, bionicTownTools, bionicCatalogVersion, catalogSnapshot } from '../src/tool-catalog.mjs';
import { lifeV5Definition } from '../src/life-tools.mjs';

test('M2: openCore exposes cognition, MindSnapshot context/prompt (chatInbox+memoryCues), onActivityCommitted and delivery publicRoom', async t => {
  const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'), 'node_modules/@prismshadow/penguin-core/dist/index.js'));
  const root = mkdtempSync(join(tmpdir(), 'ema-core-m2-'));
  const file = join(root, 'core-m2.sqlite');
  let ms = 1_700_000_000_000;
  const committedActivities = [];
  const notes = [
    { noteRef: 'n1', at: 10, kind: 'memos', audience: 'self', title: '私密', text: '偷偷藏了草莓蛋糕' },
    { noteRef: 'n2', at: 11, kind: 'memos', audience: 'owner', title: '公开', text: '喜欢海边散步' },
  ];
  const core = openCore({
    file,
    projectId: 'p-m2',
    worldInstanceId: 'w-m2',
    clock: () => ms++,
    policy: penguinPolicy,
    personalInChat: true,
    notesLookup: (_pid, _pv, _rg, query, { publicOnly = false } = {}) =>
      notes.filter(n => (!publicOnly || n.audience === 'owner') && (n.title.includes(query) || n.text.includes(query))),
    chatInbox: c => [{
      room: 'public',
      title: '公开聊天室',
      unreadCount: 1,
      hasPendingMention: true,
      mentionPreview: '莉莉今天天气不错',
      inFocusWindow: false,
      recentMessages: [],
    }],
    onActivityCommitted: (c, callName, visible) => {
      committedActivities.push({ turnId: c.turnId, callName, status: visible.status });
    },
  });
  t.after(() => { core.close(); rmSync(root, { recursive: true, force: true }); });

  core.register({ personaId: 'a', profile: '测试角色', tools: [...sceneTownTools], catalogVersion: sceneCatalogVersion });
  core.seed({
    places: [{ id: 'r1', name: '客厅', neighbors: ['r2'] }, { id: 'r2', name: '小厨房', neighbors: ['r1'] }],
    actors: [{ personaId: 'a', placeId: 'r1' }],
    items: [],
  });

  // Record private chat message + alias via core.cognition
  core.cognition.rememberChat({
    personaId: 'a',
    permissionVersion: 1,
    room: 'priv-1',
    sessionId: 'priv-1',
    bindingVersion: 1,
    seq: 1,
    speaker: '主人',
    text: '以后称呼你为莉莉，我今天偷偷藏了草莓蛋糕',
    selfSpoken: false,
    occurredAt: 100,
  });
  assert.equal(core.cognition.list({ personaId: 'a', permissionVersion: 1 }).length, 1);
  assert.equal(core.cognition.list({ personaId: 'a', permissionVersion: 1 })[0].value, '莉莉');

  // Run a live SDK turn in public room with channel.isChatV4: true
  const pubRoute = {
    channelPluginId: 'ema-town', accountRef: 'local', ownerId: 'owner',
    scope: 'public', senderRef: 'owner', externalConversationRef: 'public',
    audienceRef: 'members', bindingVersion: 1,
  };
  const wake = core.signal({ personaId: 'a', sourceId: 'pub-1', contentRef: 'letter:1', deadline: ms + 60000, route: pubRoute });
  const ack = core.consume(wake);
  core.confirm(ack);

  const prompts = [];
  let step = 0;
  const runRes = await core.run('a', {
    sdk,
    expectedTurn: ack.turnId,
    resolve: () => ({
      text: '莉莉今天天气不错',
      scope: 'public',
      background: false,
      thinking: 'low',
      prior: [],
      identity: { displayName: 'a', mentioned: true },
      isChatV4: true,
    }),
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      const req = JSON.parse(wire);
      prompts.push(req.systemPrompt);
      const snap = JSON.parse(req.systemPrompt.split('\n').at(-1));
      if (step++ === 0) {
        const destRef = snap.scene.destinations[0].destinationRef;
        return { value: [sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'c-obs' }),
          sdk.toolCall({ name: 'move', arguments: JSON.stringify({ destinationRef: destRef }), toolCallId: 'c-move' })], inputUnits: 100, outputUnits: 50 };
      }
      return { value: [sdk.assistantText('知道啦，我听见了')], inputUnits: 100, outputUnits: 20 };
    },
  });
  assert.equal(runRes.outcome, 'completed');

  // Verify unified MindSnapshot systemPrompt & strict public privacy
  assert.match(prompts[0], /chatInbox/);
  assert.match(prompts[0], /memoryCues/);
  assert.match(prompts[0], /readChat|readRoom/);
  assert.match(prompts[0], /sendChat/);
  const snap0 = JSON.parse(prompts[0].split('\n').at(-1));
  assert.equal(snap0.chatInbox[0].hasPendingMention, true);
  assert.ok(snap0.memoryCues.selfCognitions.some(x => x.value === '莉莉'));
  assert.doesNotMatch(prompts[0], /草莓蛋糕|sourceSessionId/);

  // onActivityCommitted fired ONLY for move (not observe)
  assert.deepEqual(committedActivities.map(x => x.callName), ['move']);

  // Verify delivery allows trusted publicRoom message.received and rejects forged private session
  const s = fixture(t);
  s.rt.register({ personaId: 'c', profile: 'c', tools: ['recall'] });
  const eventsWithScope = delivery({ ...s, person: s.rt.person, scopeOf: s.rt.scopeOf });
  const pubSession = sessionKey({
    channelPluginId: 'ema-town', accountRef: 'local', ownerId: 'owner',
    scope: 'public', senderRef: 'owner', externalConversationRef: 'public',
    audienceRef: 'members', bindingVersion: 1,
  });
  s.tx(() => eventsWithScope.publish({
    schemaVersion: 1, eventId: 'pub-msg-1', receiptId: 'pub-rcpt-1', type: 'message.received',
    turnId: '', rootEventId: 'pub-root-1', personaId: 'c', worldInstanceId: 'w',
    occurredAt: 50, publicRoom: true, sessionId: pubSession, bindingVersion: 1,
    visible: { speaker: '路人', text: '公开消息' },
  }));
  assert.equal(eventsWithScope.drain(), 1);
  assert.throws(() => s.tx(() => eventsWithScope.publish({
    schemaVersion: 1, eventId: 'forged-priv', receiptId: 'forged-rcpt', type: 'message.received',
    turnId: '', rootEventId: 'forged-root', personaId: 'c', worldInstanceId: 'w',
    occurredAt: 51, publicRoom: true, sessionId: 'forged-private-session', bindingVersion: 1,
    visible: { speaker: '路人', text: '越权' },
  })), /MISSING_SCOPE/);
});

test('M2.5 R11-15 & R11-16: consolidateSleep runs via I04 once per real asleep stage, isolates scopes, and degrades cleanly on failure/budget', async t => {
  const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'), 'node_modules/@prismshadow/penguin-core/dist/index.js'));
  const root = mkdtempSync(join(tmpdir(), 'ema-core-sleep-'));
  const file = join(root, 'core-sleep.sqlite');
  let ms = 1_700_000_100_000;
  let worldTick = 100;
  let denyBudget = false;
  const modelPref = { id: 'deepseek/deepseek-v4-flash', provider: 'deepseek', modelId: 'deepseek-v4-flash', contextWindow: 1000000, inputPrice: 142857, outputPrice: 285714, thinking: ['low'] };
  const core = openCore({
    file,
    projectId: 'p-sleep',
    worldInstanceId: 'w-sleep',
    clock: () => ms++,
    policy: penguinPolicy,
    personalInChat: true,
    selectModel: () => modelPref,
    spendingLimits: () => ({ sharedAttempts: 60, sharedBudget: 1000000, taskBudget: 450000 }),
    admit: () => !denyBudget,
  });
  t.after(() => { core.close(); rmSync(root, { recursive: true, force: true }); });

  core.register({ personaId: 'a', profile: '测试角色', tools: [...sceneTownTools], catalogVersion: sceneCatalogVersion });
  core.seed({
    places: [{ id: 'r1', name: '卧室', neighbors: [] }],
    actors: [{ personaId: 'a', placeId: 'r1' }],
    items: [],
  });

  // Record private & public unconsolidated chat memories
  core.cognition.rememberChat({
    personaId: 'a', permissionVersion: 1, room: 'priv-1', sessionId: 'priv-1', bindingVersion: 1,
    seq: 1, speaker: '主人', text: '今天偷偷准备了草莓甜点', selfSpoken: false, occurredAt: 50,
  });
  core.cognition.rememberChat({
    personaId: 'a', permissionVersion: 1, room: 'public',
    seq: 10, speaker: '路人', text: '广场今天风很大', selfSpoken: false, occurredAt: 60,
  });

  // 1) Not sleeping yet -> consolidateSleep returns null with 0 model calls
  let calls = 0;
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => { calls++; return { value: [], inputUnits: 10, outputUnits: 10 }; } }), null);
  assert.equal(calls, 0);

  // 2) Start real sleep activity -> preparing stage still returns null
  const wake0 = core.signal({ personaId: 'a', sourceId: 'sleep-start', contentRef: 'initiative', deadline: ms + 60000 });
  const ack0 = core.consume(wake0);
  core.confirm(ack0);
  await core.run('a', {
    sdk,
    expectedTurn: ack0.turnId,
    resolve: () => ({ text: '去睡觉', background: true, thinking: 'low', prior: [], identity: { displayName: 'a' }, isChatV4: true }),
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      const req = JSON.parse(wire);
      if (!req.messages.some(m => m.payload.type === 'tool_call_output')) {
        return { value: [sdk.toolCall({ name: 'sleep', arguments: JSON.stringify({ duration: 120 }), toolCallId: 'c-sleep' })], inputUnits: 100, outputUnits: 30 };
      }
      return { value: [sdk.assistantText('')], inputUnits: 100, outputUnits: 10 };
    },
  });
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => { calls++; return { value: [], inputUnits: 10, outputUnits: 10 }; } }), null);
  assert.equal(calls, 0);

  // 3) Advance past PREPARE (30s) -> stage='asleep' -> consolidateSleep runs once per scope (tools=[])
  core.advance(140);
  const prompts = [];
  const res1 = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      calls++;
      const req = JSON.parse(wire);
      prompts.push(req);
      assert.deepEqual(req.tools, []);
      const userObj = JSON.parse(req.messages[0].payload.text);
      if (userObj.scopeKind === 'private_session') {
        assert.doesNotMatch(JSON.stringify(userObj), /广场今天风很大/);
        return { value: [sdk.assistantText(JSON.stringify({ summary: '主人提到藏了草莓甜点', tags: ['蛋糕', '点心'] }))], inputUnits: 100, outputUnits: 40 };
      }
      assert.doesNotMatch(JSON.stringify(userObj), /草莓甜点/);
      return { value: [sdk.assistantText(JSON.stringify({ summary: '广场起风了', tags: ['大风', '天气'] }))], inputUnits: 100, outputUnits: 30 };
    },
  });
  assert.equal(res1.status, 'completed');
  assert.equal(res1.scopesCompleted, 2);
  assert.equal(calls, 2);
  assert.equal(prompts.length, 2);

  // Second call during same sleepActivityId -> returns null (at most once per sleep!)
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => { calls++; return { value: [], inputUnits: 10, outputUnits: 10 }; } }), null);
  assert.equal(calls, 2);

  // 4) Add new private chat & wake up, then start a second sleep to test budget denial -> degraded, no retry, sleep uninterrupted
  core.advance(300); // finish first sleep
  core.cognition.rememberChat({
    personaId: 'a', permissionVersion: 1, room: 'priv-1', sessionId: 'priv-1', bindingVersion: 1,
    seq: 2, speaker: '主人', text: '又买了蓝莓派', selfSpoken: false, occurredAt: 310,
  });
  const wake1 = core.signal({ personaId: 'a', sourceId: 'sleep-start-2', contentRef: 'initiative', deadline: ms + 60000 });
  const ack1 = core.consume(wake1);
  core.confirm(ack1);
  await core.run('a', {
    sdk,
    expectedTurn: ack1.turnId,
    resolve: () => ({ text: '再睡', background: true, thinking: 'low', prior: [], identity: { displayName: 'a' }, isChatV4: true }),
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      const req = JSON.parse(wire);
      if (!req.messages.some(m => m.payload.type === 'tool_call_output')) {
        return { value: [sdk.toolCall({ name: 'sleep', arguments: JSON.stringify({ duration: 120 }), toolCallId: 'c-sleep-2' })], inputUnits: 100, outputUnits: 30 };
      }
      return { value: [sdk.assistantText('')], inputUnits: 100, outputUnits: 10 };
    },
  });
  core.advance(350);

  denyBudget = true;
  const resDegraded = await core.consolidateSleep({
    sdk,
    generate: async () => { calls++; return { value: [], inputUnits: 10, outputUnits: 10 }; },
  });
  assert.equal(resDegraded.status, 'degraded');
  assert.equal(resDegraded.reason, 'local-budget');
  assert.equal(calls, 2);
  // Sleep activity remains active & asleep, and no infinite retry happens
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => { calls++; return { value: [], inputUnits: 10, outputUnits: 10 }; } }), null);
  assert.equal(calls, 2);
  assert.equal(core.life({ personaId: 'a', worldInstanceId: 'w-sleep', turnId: 't-check', permissionVersion: 1, runtimeGeneration: 1, leaseId: 'l', expiresAt: ms + 9999, rootEventId: 'r', projectId: 'p-sleep', schemaVersion: 1, subjectKind: 'persona', subjectId: 'a' }).activity.stage, 'asleep');

  // 5) Third sleep: test unknown meter failure after permit -> NEEDS_ATTENTION, no retry
  denyBudget = false;
  core.advance(550);
  core.cognition.rememberChat({
    personaId: 'a', permissionVersion: 1, room: 'priv-1', sessionId: 'priv-1', bindingVersion: 1,
    seq: 3, speaker: '主人', text: '晚上吃热汤面', selfSpoken: false, occurredAt: 560,
  });
  const wake2 = core.signal({ personaId: 'a', sourceId: 'sleep-start-3', contentRef: 'initiative', deadline: ms + 60000 });
  const ack2 = core.consume(wake2);
  core.confirm(ack2);
  await core.run('a', {
    sdk,
    expectedTurn: ack2.turnId,
    resolve: () => ({ text: '睡三', background: true, thinking: 'low', prior: [], identity: { displayName: 'a' }, isChatV4: true }),
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      const req = JSON.parse(wire);
      if (!req.messages.some(m => m.payload.type === 'tool_call_output')) {
        return { value: [sdk.toolCall({ name: 'sleep', arguments: JSON.stringify({ duration: 120 }), toolCallId: 'c-sleep-3' })], inputUnits: 100, outputUnits: 30 };
      }
      return { value: [sdk.assistantText('')], inputUnits: 100, outputUnits: 10 };
    },
  });
  core.advance(600);
  const resAttn = await core.consolidateSleep({
    sdk,
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      throw Error('post-permit-transport-loss');
    },
  });
  assert.equal(resAttn.status, 'NEEDS_ATTENTION');
  assert.equal(resAttn.reason, 'unknown');
  assert.equal(await core.consolidateSleep({ sdk, generate: async () => ({ value: [], inputUnits: 10, outputUnits: 10 }) }), null);
});

test('Prefix Caching: static rules precede profile, turnNotice sits at end of sorted snapshot JSON, and finalOnly gates hold', async t => {
  const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'), 'node_modules/@prismshadow/penguin-core/dist/index.js'));
  const root = mkdtempSync(join(tmpdir(), 'ema-core-prefix-'));
  let ms = 1_700_000_200_000;

  // Part 1: isChatV4 + isBionicMemory cross-persona shared prefix + multi-round continuation + finalOnly
  const core1 = openCore({
    file: join(root, 'prefix-bionic.sqlite'),
    projectId: 'p-prefix',
    worldInstanceId: 'w-prefix',
    clock: () => ms++,
    policy: createPenguinPolicy({ toolCalls: 2, turnAttempts: 3, rootAttempts: 6 }),
  });
  t.after(() => { core1.close(); rmSync(root, { recursive: true, force: true }); });

  core1.register({ personaId: 'a', profile: 'PROFILE_ALPHA_UNIQUE', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });
  core1.register({ personaId: 'b', profile: 'PROFILE_BETA_UNIQUE', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });
  core1.seed({
    places: [{ id: 'r1', name: '客厅', neighbors: ['r2'] }, { id: 'r2', name: '书房', neighbors: ['r1'] }],
    actors: [{ personaId: 'a', placeId: 'r1' }, { personaId: 'b', placeId: 'r1' }],
    items: [],
  });

  const runLive = async (core, personaId, sourceId, contentRef, resolveFn, genFn) => {
    const wake = core.signal({ personaId, sourceId, contentRef, deadline: ms + 60000 });
    const ack = core.consume(wake);
    core.confirm(ack);
    const reqs = [];
    const res = await core.run(personaId, {
      sdk,
      expectedTurn: ack.turnId,
      resolve: resolveFn,
      generate: async ({ wire, permit }) => {
        permit(Buffer.byteLength(wire));
        const req = JSON.parse(wire);
        reqs.push(req);
        return genFn(req, reqs.length - 1);
      },
    });
    return { res, reqs };
  };

  // Initiative turn on persona a: triggers personalDrivers + 2 tool calls -> finalOnly on round 2
  const initResolve = () => ({
    text: 'initiative',
    scope: 'public',
    background: false,
    thinking: 'low',
    prior: [],
    identity: { displayName: '角色' },
    isChatV4: true,
    bionicMemory: true,
  });
  const { res: resA, reqs: reqsA } = await runLive(core1, 'a', 'init-a', 'initiative', initResolve, (req, idx) => {
    if (idx === 0) {
      return {
        value: [
          sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'c-obs-1' }),
          sdk.toolCall({ name: 'viewPlan', arguments: '{}', toolCallId: 'c-plan-1' }),
        ],
        inputUnits: 120,
        outputUnits: 40,
      };
    }
    return { value: [sdk.assistantText('看好了')], inputUnits: 120, outputUnits: 20 };
  });
  assert.equal(resA.outcome, 'completed');
  assert.equal(reqsA.length, 2);

  // Initiative turn on persona b: distinct profile -> identical static rule prefix before profile
  const { res: resB, reqs: reqsB } = await runLive(core1, 'b', 'init-b', 'initiative', initResolve, () => ({
    value: [sdk.assistantText('知道了')],
    inputUnits: 100,
    outputUnits: 15,
  }));
  assert.equal(resB.outcome, 'completed');

  const idxA = reqsA[0].systemPrompt.indexOf('PROFILE_ALPHA_UNIQUE');
  const idxB = reqsB[0].systemPrompt.indexOf('PROFILE_BETA_UNIQUE');
  assert.ok(idxA > 300);
  assert.equal(idxA, idxB);
  assert.equal(reqsA[0].systemPrompt.slice(0, idxA), reqsB[0].systemPrompt.slice(0, idxB));
  assert.match(reqsA[0].systemPrompt.slice(0, idxA), /本轮最多调用 2 次工具，按需逐一调用。/);
  assert.ok(reqsA[0].systemPrompt.slice(0, idxA).includes('clarity:"fuzzy"'));

  // Multi-round byte-for-byte prefix consistency before ,"turnNotice":
  const marker = ',"turnNotice":';
  const cut0 = reqsA[0].systemPrompt.indexOf(marker);
  const cut1 = reqsA[1].systemPrompt.indexOf(marker);
  assert.ok(cut0 > idxA);
  assert.equal(cut0, cut1);
  assert.equal(reqsA[0].systemPrompt.slice(0, cut0), reqsA[1].systemPrompt.slice(0, cut1));
  assert.ok(reqsA[0].systemPrompt.slice(0, cut0).includes('PROFILE_ALPHA_UNIQUE'));

  // Valid single-line JSON + required fields + key ordering (low-freq -> high-freq)
  const snap0 = JSON.parse(reqsA[0].systemPrompt.split('\n').at(-1));
  const snap1 = JSON.parse(reqsA[1].systemPrompt.split('\n').at(-1));
  for (const snap of [snap0, snap1]) {
    for (const k of ['memoryCues', 'plan', 'scene', 'localTime', 'turnNotice']) {
      assert.ok(Object.hasOwn(snap, k));
    }
  }
  assert.equal(snap0.turnNotice, '本轮还可调用 2 次工具。');
  assert.match(snap1.turnNotice, /本轮无可用工具.*若原计划尚未走完（例如只走到半路），请直接用自然语言如实告知当前所处位置和进度即可。.*不要模拟调用/);
  assert.equal(reqsA[0].messages.every(m => !m.payload?.text?.includes?.('【本轮收尾提示】')), true);
  assert.equal(reqsA[1].messages.at(-1).payload.role, 'user');
  assert.equal(reqsA[1].messages.at(-1).payload.text, `【本轮收尾提示】${snap1.turnNotice}`);
  assert.equal(reqsA[1].messages.filter(m => m.payload?.text?.includes?.('【本轮收尾提示】')).length, 1);
  assert.equal(reqsA[1].messages.at(-2).payload.type, 'tool_call_output');
  assert.ok(sdk.groupHistoryToUniMessages(reqsA[1].messages).length > 1);
  assert.deepEqual(
    Object.keys(snap0),
    ['memoryCues', 'plan', 'prior', 'identity', 'chatInbox', 'life', 'scene', 'localTime', 'turnNotice'],
  );
  assert.deepEqual(
    Object.keys(snap0.memoryCues),
    ['personaCognitions', 'personalDrivers', 'workingMemory', 'relevantMemories'],
  );
  assert.equal(Object.hasOwn(snap0, 'memories'), false);
  assert.equal(Object.hasOwn(snap0.memoryCues, 'selfCognitions'), false);

  // finalOnly safety gate: tools=[] on round 2 & FINAL_TOOL_REQUEST interception if tool_call is emitted
  assert.ok(reqsA[0].tools.length > 0);
  assert.deepEqual(reqsA[1].tools, []);
  const { res: resBlocked, reqs: reqsBlocked } = await runLive(core1, 'a', 'init-a-blocked', 'initiative', initResolve, (req, idx) => {
    if (idx === 0) {
      return {
        value: [
          sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'c-obs-2' }),
          sdk.toolCall({ name: 'viewPlan', arguments: '{}', toolCallId: 'c-plan-2' }),
        ],
        inputUnits: 120,
        outputUnits: 40,
      };
    }
    return {
      value: [sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'c-illegal-final' })],
      inputUnits: 120,
      outputUnits: 20,
    };
  });
  assert.deepEqual(reqsBlocked[1].tools, []);
  assert.match(reqsBlocked[1].messages.at(-1).payload.text, /^【本轮收尾提示】本轮无可用工具/);
  assert.equal(resBlocked.outcome, 'failed');
  assert.equal(resBlocked.endReason, 'FINAL_TOOL_REQUEST');

  // finalOnly safety gate: TOOL_PROTOCOL_TEXT interception & 3-round non-finalOnly prefix preservation
  const { res: resProto, reqs: reqsProto } = await runLive(core1, 'a', 'init-a-proto', 'initiative', initResolve, (_req, idx) => {
    if (idx === 0) {
      return { value: [sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'c-obs-3' })], inputUnits: 120, outputUnits: 20 };
    }
    if (idx === 1) {
      return { value: [sdk.toolCall({ name: 'viewPlan', arguments: '{}', toolCallId: 'c-plan-3' })], inputUnits: 120, outputUnits: 20 };
    }
    return { value: [sdk.assistantText('<｜DSML｜function_calls><｜DSML｜invoke name="observe"></｜DSML｜invoke></｜DSML｜function_calls>')], inputUnits: 120, outputUnits: 20 };
  });
  assert.equal(reqsProto.length, 3);
  assert.equal(reqsProto[0].messages.every(m => !m.payload?.text?.includes?.('【本轮收尾提示】')), true);
  assert.equal(reqsProto[1].messages.every(m => !m.payload?.text?.includes?.('【本轮收尾提示】')), true);
  assert.equal(reqsProto[0].systemPrompt.slice(0, cut0), reqsProto[1].systemPrompt.slice(0, reqsProto[1].systemPrompt.indexOf(marker)));
  assert.equal(reqsProto[0].systemPrompt.slice(0, cut0), reqsProto[2].systemPrompt.slice(0, reqsProto[2].systemPrompt.indexOf(marker)));
  assert.deepEqual(reqsProto[2].tools, []);
  assert.equal(reqsProto[2].messages.filter(m => m.payload?.text?.includes?.('【本轮收尾提示】')).length, 1);
  assert.match(reqsProto[2].messages.at(-1).payload.text, /^【本轮收尾提示】本轮无可用工具/);
  assert.equal(resProto.outcome, 'failed');
  assert.equal(resProto.endReason, 'TOOL_PROTOCOL_TEXT');

  // Part 2: non-isChatV4 branch (sceneCatalogVersion) also puts static rules + room notice before profile and sorts snapshot keys
  const core2 = openCore({
    file: join(root, 'prefix-legacy.sqlite'),
    projectId: 'p-prefix2',
    worldInstanceId: 'w-prefix2',
    clock: () => ms++,
    policy: createPenguinPolicy({ toolCalls: 2, turnAttempts: 3, rootAttempts: 6 }),
  });
  t.after(() => core2.close());
  core2.register({ personaId: 'a2', profile: 'LEGACY_PROFILE_1', tools: [...sceneTownTools], catalogVersion: sceneCatalogVersion });
  core2.register({ personaId: 'b2', profile: 'LEGACY_PROFILE_2', tools: [...sceneTownTools], catalogVersion: sceneCatalogVersion });
  core2.seed({
    places: [{ id: 'r1', name: '广场', neighbors: [] }],
    actors: [{ personaId: 'a2', placeId: 'r1' }, { personaId: 'b2', placeId: 'r1' }],
    items: [],
  });

  const pubResolve = () => ({
    text: 'hi',
    scope: 'public',
    background: false,
    thinking: 'low',
    prior: [],
    identity: { displayName: '角色' },
    isChatV4: false,
  });
  const { res: resL1, reqs: reqsL1 } = await runLive(core2, 'a2', 'leg-a', 'letter:1', pubResolve, (_req, idx) => {
    if (idx === 0) {
      return { value: [sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'c-leg-1' })], inputUnits: 100, outputUnits: 20 };
    }
    return { value: [sdk.assistantText('你好')], inputUnits: 100, outputUnits: 15 };
  });
  const { res: resL2, reqs: reqsL2 } = await runLive(core2, 'b2', 'leg-b', 'letter:2', pubResolve, () => ({
    value: [sdk.assistantText('你好呀')], inputUnits: 100, outputUnits: 15,
  }));
  assert.equal(resL1.outcome, 'completed');
  assert.equal(resL2.outcome, 'completed');
  const idxL1 = reqsL1[0].systemPrompt.indexOf('LEGACY_PROFILE_1');
  const idxL2 = reqsL2[0].systemPrompt.indexOf('LEGACY_PROFILE_2');
  assert.ok(idxL1 > 200);
  assert.equal(idxL1, idxL2);
  assert.equal(reqsL1[0].systemPrompt.slice(0, idxL1), reqsL2[0].systemPrompt.slice(0, idxL2));
  assert.ok(reqsL1[0].systemPrompt.slice(0, idxL1).includes('本世界公开聊天室'));
  assert.equal(
    reqsL1[0].systemPrompt.slice(0, reqsL1[0].systemPrompt.indexOf(marker)),
    reqsL1[1].systemPrompt.slice(0, reqsL1[1].systemPrompt.indexOf(marker)),
  );
  const snapL0 = JSON.parse(reqsL1[0].systemPrompt.split('\n').at(-1));
  const snapL1 = JSON.parse(reqsL1[1].systemPrompt.split('\n').at(-1));
  assert.equal(snapL0.turnNotice, '本轮还可调用 2 次工具。');
  assert.equal(snapL1.turnNotice, '本轮还可调用 1 次工具。');
  assert.deepEqual(
    Object.keys(snapL0),
    ['plan', 'prior', 'identity', 'memories', 'life', 'scene', 'localTime', 'turnNotice'],
  );
});

test('EO-02 · move returning visible.scene indexes new location itemRef into shownItems without separate observe', async t => {
  const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'), 'node_modules/@prismshadow/penguin-core/dist/index.js'));
  let ms = 1_700_000_500_000;
  const store = openStore({ file: ':memory:', projectId: 'p-move', worldInstanceId: 'w-move', clock: () => ms++ });
  t.after(() => store.close());
  const limits = { ...penguinPolicy, rounds: 4 };
  const policy = createPenguinPolicy({ toolCalls: 3, turnAttempts: 4, rootAttempts: 8 });
  const callLimits = { toolCalls: 3, worldAgentToolCalls: 2, turnAttempts: 4, perRound: 1, rootAttempts: 8, rootTasks: 5, rootDepth: 3, rootFanout: 2, rootMs: 600_000, maxRetries: 0, publicOffers: 2 };
  const actors = runtime({ ...store, projectId: 'p-move', worldInstanceId: 'w-move', callLimits, validReminder: () => true });
  actors.register({ personaId: 'a', profile: 'MOVE_PROFILE', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });
  const gate = createGate({ ...store, authorize: actors.authorize, policy });

  const wake = actors.signal({ personaId: 'a', sourceId: 'move-scene-1', contentRef: 'letter:1', deadline: ms + 60000 });
  const ack = actors.consume(wake);
  assert.equal(ack.outcome, 'queued');
  actors.confirm(ack);
  const c = actors.claim('a');
  const toolSet = catalogSnapshot(['observe', 'move', 'read', 'inspect'].map(n => lifeV5Definition(n)), 'persona', bionicCatalogVersion);
  assert.equal(actors.bindToolSet(c, toolSet), true);

  const view = {
    profile: 'MOVE_PROFILE',
    scene: {
      status: 'observed',
      observedAt: 1000,
      place: { name: '客厅' },
      items: [{ name: '旧杯子', itemRef: 'old-cup-ref' }],
      inventory: [],
      destinations: [{ name: '书房', destinationRef: 'dest-study' }],
    },
    memories: [],
    life: { body: { hunger: 'low', thirst: 'low', fatigue: 'low', observedAt: 1000 } },
    plan: { planRef: 'plan-1', items: [], intentions: [], commitments: [] },
    chatInbox: [],
    memoryCues: {},
    tools: toolSet.definitions,
    toolSet,
    inputRef: 'letter:1',
  };

  let remaining = 3;
  const seenShownAtCall = [];
  const reqs = [];
  const res = await session(
    {
      sdk,
      generate: async ({ wire, permit }) => {
        permit(Buffer.byteLength(wire));
        const req = JSON.parse(wire);
        reqs.push(req);
        const idx = reqs.length - 1;
        if (idx === 0) {
          return { value: [sdk.toolCall({ name: 'move', arguments: JSON.stringify({ destinationRef: 'dest-study' }), toolCallId: 'call-move' })], inputUnits: 100, outputUnits: 20 };
        }
        if (idx === 1) {
          return { value: [sdk.toolCall({ name: 'read', arguments: JSON.stringify({ itemRef: 'study-book-ref', choice: 'voluntary' }), toolCallId: 'call-read' })], inputUnits: 100, outputUnits: 20 };
        }
        if (idx === 2) {
          return { value: [sdk.toolCall({ name: 'inspect', arguments: JSON.stringify({ targetRef: 'study-book-ref' }), toolCallId: 'call-inspect' })], inputUnits: 100, outputUnits: 20 };
        }
        return { value: [sdk.assistantText('到了书房，已经开始读新书。')], inputUnits: 100, outputUnits: 20 };
      },
    },
    c,
    view,
    gate,
    async (execution, call) => {
      remaining--;
      seenShownAtCall.push({ name: call.name, shown: new Set(execution.shownItems) });
      if (call.name === 'move') {
        return {
          status: 'committed',
          action: 'move',
          from: '客厅',
          to: '书房',
          scene: {
            status: 'observed',
            observedAt: 1001,
            place: { name: '书房' },
            items: [{ name: '新书', itemRef: 'study-book-ref' }],
            inventory: [{ name: '随身笔记', itemRef: 'inv-note-ref' }],
            destinations: [],
          },
        };
      }
      if (call.name === 'read') {
        return { status: 'accepted', action: 'read' };
      }
      return {
        status: 'inspected',
        scene: {
          status: 'observed',
          items: [{ name: '不应索引', itemRef: 'sneaky-ref' }],
          inventory: [],
        },
      };
    },
    () => ms++,
    true,
    { text: '去书房看书', scope: 'private', background: false, thinking: 'low', prior: [], identity: { displayName: 'a' }, isChatV4: true, bionicMemory: true },
    x => x,
    () => remaining,
    callLimits,
    policy,
  );

  assert.equal(res.outcome, 'completed');
  assert.equal(res.reply, '到了书房，已经开始读新书。');
  assert.equal(seenShownAtCall.length, 3);
  assert.equal(seenShownAtCall[0].shown.has('old-cup-ref'), true);
  assert.equal(seenShownAtCall[0].shown.has('study-book-ref'), false);
  // After move returned visible.scene, read immediately sees study-book-ref & inv-note-ref without observe
  assert.equal(seenShownAtCall[1].shown.has('old-cup-ref'), true);
  assert.equal(seenShownAtCall[1].shown.has('study-book-ref'), true);
  assert.equal(seenShownAtCall[1].shown.has('inv-note-ref'), true);
  // Non-observe/non-move tools returning scene must not leak into shownItems
  assert.equal(seenShownAtCall[2].shown.has('sneaky-ref'), false);
  // finalOnly round 4 checks
  assert.equal(reqs.length, 4);
  assert.deepEqual(reqs[3].tools, []);
  assert.match(reqs[3].messages.at(-1).payload.text, /^【本轮收尾提示】本轮无可用工具/);
  assert.equal(reqs[3].messages.filter(m => m.payload?.text?.includes?.('【本轮收尾提示】')).length, 1);
});

test('R13-04 Unit: buildStimuliText 闲暇朋友圈自然分享线索（非强迫、12h 门限与非闲暇隔离）', () => {
  const nowSec = 1_700_100_000;

  // 1) isInitiative=true && sharing=true && 从未发帖(lastMomentAt:null) && hasRecentHighlight=true -> 注入温和线索
  const firstNeverPosted = buildStimuliText(
    { place: { name: '客厅' }, actors: [], observedAt: nowSec },
    [],
    { text: '一段空闲时间。' },
    {
      isInitiative: true,
      momentContext: { sharing: true, lastMomentAt: null, hasRecentHighlight: true },
    },
  );
  assert.match(firstNeverPosted, /生活随想/);
  assert.match(firstNeverPosted, /compose/);
  assert.match(firstNeverPosted, /share/);
  assert.match(firstNeverPosted, /保持沉默/);

  // 2) 距上次发帖超过 12h (>43200s)，且有 wishes / scene.facilities / scene.sights 其一 -> 注入线索
  const withWish = buildStimuliText(
    { place: { name: '书房' }, actors: [], observedAt: nowSec },
    [],
    null,
    {
      isInitiative: true,
      wishes: [{ kind: 'wish', value: '想在海边喝热茶' }],
      momentContext: { sharing: true, lastMomentAt: nowSec - 43201 },
    },
  );
  assert.match(withWish, /生活随想/);

  const withExtraFacility = buildStimuliText(
    { place: { name: '露台' }, actors: [], observedAt: nowSec },
    [],
    null,
    {
      isInitiative: true,
      scene: { facilities: [{ name: '松木长椅' }] },
      momentContext: { sharing: true, lastMomentAt: nowSec - 50000 },
    },
  );
  assert.match(withExtraFacility, /生活随想/);

  const withSceneSight = buildStimuliText(
    { place: { name: '海岸' }, actors: [], observedAt: nowSec, sights: [{ name: '灯塔' }] },
    [],
    null,
    {
      isInitiative: true,
      momentContext: { sharing: true, lastMomentAt: null },
    },
  );
  assert.match(withSceneSight, /生活随想/);

  // 3) 无近期亮点/愿望/设施/风景时，即使超过 12h 也不强行注入
  const noHighlight = buildStimuliText(
    { place: { name: '走廊' }, actors: [], observedAt: nowSec },
    [],
    null,
    {
      isInitiative: true,
      wishes: [],
      momentContext: { sharing: true, lastMomentAt: null, hasRecentHighlight: false },
    },
  );
  assert.doesNotMatch(noHighlight, /生活随想|compose|share/);

  // 4) lastMomentAt 在 12h 内（含恰好 43200s 边界）-> 不注入
  const within12h = buildStimuliText(
    { place: { name: '海岸' }, actors: [], observedAt: nowSec, sights: [{ name: '灯塔' }] },
    [],
    null,
    {
      isInitiative: true,
      momentContext: { sharing: true, lastMomentAt: nowSec - 3600, hasRecentHighlight: true },
    },
  );
  assert.doesNotMatch(within12h, /生活随想/);

  const exact12h = buildStimuliText(
    { place: { name: '海岸' }, actors: [], observedAt: nowSec, sights: [{ name: '灯塔' }] },
    [],
    null,
    {
      isInitiative: true,
      momentContext: { sharing: true, lastMomentAt: nowSec - 43200, hasRecentHighlight: true },
    },
  );
  assert.doesNotMatch(exact12h, /生活随想/);

  // 5) sharing === false -> 不注入
  const sharingOff = buildStimuliText(
    { place: { name: '海岸' }, actors: [], observedAt: nowSec, sights: [{ name: '灯塔' }] },
    [],
    null,
    {
      isInitiative: true,
      momentContext: { sharing: false, lastMomentAt: null, hasRecentHighlight: true },
    },
  );
  assert.doesNotMatch(sharingOff, /生活随想/);

  // 6) 非 isInitiative（如私聊/群聊）-> 不注入
  const chatTurn = buildStimuliText(
    { place: { name: '客厅' }, actors: [{ name: '主人' }], observedAt: nowSec, sights: [{ name: '灯塔' }] },
    [],
    { text: '今晚吃什么' },
    {
      isInitiative: false,
      momentContext: { sharing: true, lastMomentAt: null, hasRecentHighlight: true },
    },
  );
  assert.doesNotMatch(chatTurn, /生活随想/);

  // 7) 定时提醒轮（contentRef: plan-due）-> 不注入
  const reminderTurn = buildStimuliText(
    { place: { name: '书房' }, actors: [], observedAt: nowSec, sights: [{ name: '灯塔' }] },
    [],
    { text: '你曾安排的提醒到期了' },
    {
      isInitiative: true,
      contentRef: 'plan-due',
      momentContext: { sharing: true, lastMomentAt: null, hasRecentHighlight: true },
    },
  );
  assert.doesNotMatch(reminderTurn, /生活随想/);
});

test('R13-04 Integration: openCore momentContext 仅在 initiative 轮触发，支持自主沉默且保持 EO-01 前缀缓存与 EO-02 收尾门禁', async t => {
  const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'), 'node_modules/@prismshadow/penguin-core/dist/index.js'));
  const root = mkdtempSync(join(tmpdir(), 'ema-core-r13-moment-'));
  let ms = 1_700_200_000_000;
  const seenMomentCtxCalls = [];

  const core = openCore({
    file: join(root, 'moment-core.sqlite'),
    projectId: 'p-r13-m1',
    worldInstanceId: 'w-r13-m1',
    clock: () => ms++,
    policy: createPenguinPolicy({ toolCalls: 2, turnAttempts: 3, rootAttempts: 6 }),
    momentContext: ctx => {
      seenMomentCtxCalls.push({ personaId: ctx.personaId, contentRef: ctx.contentRef, sessionId: ctx.sessionId ?? null });
      return { sharing: true, lastMomentAt: null, hasRecentHighlight: true };
    },
  });
  t.after(() => { core.close(); rmSync(root, { recursive: true, force: true }); });

  core.register({ personaId: 'a', profile: 'PROFILE_MOMENT_A', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });
  core.register({ personaId: 'b', profile: 'PROFILE_MOMENT_B', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });
  core.seed({
    places: [{ id: 'r1', name: '露台', neighbors: ['r2'] }, { id: 'r2', name: '书房', neighbors: ['r1'] }],
    actors: [{ personaId: 'a', placeId: 'r1' }, { personaId: 'b', placeId: 'r1' }],
    items: [],
    sights: [{ id: 'sea', name: '远处海岸灯塔', placeId: 'r1', focusable: true }],
  });

  // 写入一条公开 fact，确认 "生活随想 · ... 近况" 线索可自然触发相关记忆浮现
  core.cognition.record({
    personaId: 'a',
    kind: 'fact',
    subject: '生活随想',
    value: '最近傍晚在露台看灯塔的近况很想记下来',
    at: Math.floor(ms / 1000) - 50000,
  });

  const runLive = async (personaId, sourceId, contentRef, resolveFn, genFn, route = undefined) => {
    const wake = core.signal({ personaId, sourceId, contentRef, deadline: ms + 60000, ...(route && { route }) });
    const ack = core.consume(wake);
    core.confirm(ack);
    const reqs = [];
    const res = await core.run(personaId, {
      sdk,
      expectedTurn: ack.turnId,
      resolve: resolveFn,
      generate: async ({ wire, permit }) => {
        permit(Buffer.byteLength(wire));
        const req = JSON.parse(wire);
        reqs.push(req);
        return genFn(req, reqs.length - 1);
      },
    });
    return { res, reqs };
  };

  const initResolve = () => ({
    text: '一段空闲时间。',
    scope: 'public',
    background: false,
    thinking: 'low',
    prior: [],
    identity: { displayName: '角色' },
    isChatV4: true,
    bionicMemory: true,
  });

  // 1) 闲暇 initiative 轮：调用 momentContext，自然浮现近况记忆，支持仅调用 2 个工具并在 finalOnly 时自主选择沉默
  const { res: resSilent, reqs: reqsSilent } = await runLive('a', 'init-silent', 'initiative', initResolve, (req, idx) => {
    if (idx === 0) {
      return {
        value: [
          sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'm-obs-1' }),
          sdk.toolCall({ name: 'viewPlan', arguments: '{}', toolCallId: 'm-plan-1' }),
        ],
        inputUnits: 120,
        outputUnits: 30,
      };
    }
    // 自主选择沉默，不调用 compose/share 零错误完成
    return { value: [sdk.assistantText('')], inputUnits: 100, outputUnits: 10 };
  });
  assert.equal(resSilent.outcome, 'silent');
  assert.equal(reqsSilent.length, 2);
  assert.ok(seenMomentCtxCalls.some(x => x.personaId === 'a' && x.contentRef === 'initiative' && x.sessionId === null));

  // 验证 EO-01 多轮前缀与 EO-02 finalOnly 收尾提示
  const marker = ',"turnNotice":';
  assert.equal(
    reqsSilent[0].systemPrompt.slice(0, reqsSilent[0].systemPrompt.indexOf(marker)),
    reqsSilent[1].systemPrompt.slice(0, reqsSilent[1].systemPrompt.indexOf(marker)),
  );
  assert.deepEqual(reqsSilent[1].tools, []);
  assert.match(reqsSilent[1].messages.at(-1).payload.text, /^【本轮收尾提示】本轮无可用工具/);

  // 验证生活随想语义线索成功在 memoryCues.personaCognitions.facts 中浮现对应近况认知
  const snapA = JSON.parse(reqsSilent[0].systemPrompt.split('\n').at(-1));
  assert.ok(snapA.memoryCues.personaCognitions.facts.some(f => f.subject === '生活随想'));

  // 2) 对照角色 b 的 initiative 轮：验证 static rules prefix before profile 与 a 完全一致
  const { res: resB, reqs: reqsB } = await runLive('b', 'init-b', 'initiative', initResolve, () => ({
    value: [sdk.assistantText('嗯')],
    inputUnits: 100,
    outputUnits: 10,
  }));
  assert.equal(resB.outcome, 'completed');
  const idxA = reqsSilent[0].systemPrompt.indexOf('PROFILE_MOMENT_A');
  const idxB = reqsB[0].systemPrompt.indexOf('PROFILE_MOMENT_B');
  assert.ok(idxA > 300);
  assert.equal(idxA, idxB);
  assert.equal(reqsSilent[0].systemPrompt.slice(0, idxA), reqsB[0].systemPrompt.slice(0, idxB));

  // 3) 私聊轮（sessionId 非空）：绝不触发 momentContext
  const callsBeforeChat = seenMomentCtxCalls.length;
  const privRoute = {
    channelPluginId: 'ema-town', accountRef: 'local', ownerId: 'owner',
    scope: 'private', senderRef: 'owner', externalConversationRef: 'priv-a',
    audienceRef: 'a', bindingVersion: 1,
  };
  const { res: resChat } = await runLive(
    'a',
    'priv-chat-1',
    'letter:1',
    () => ({
      text: '在吗',
      scope: 'private',
      background: false,
      thinking: 'low',
      prior: [],
      identity: { displayName: 'a' },
      isChatV4: true,
      bionicMemory: true,
    }),
    () => ({ value: [sdk.assistantText('在的')], inputUnits: 80, outputUnits: 10 }),
    privRoute,
  );
  assert.equal(resChat.outcome, 'completed');
  assert.equal(seenMomentCtxCalls.length, callsBeforeChat);

  // 4) 定时提醒轮（plan-due）：绝不触发 momentContext
  const { res: resSchedule } = await runLive('a', 'mk-intent', 'initiative', initResolve, (req, idx) => {
    const snap = JSON.parse(req.systemPrompt.split('\n').at(-1));
    if (idx === 0) {
      return {
        value: [sdk.toolCall({ name: 'rememberIntent', arguments: JSON.stringify({ operation: 'create', text: '提醒我整理笔记' }), toolCallId: 'mk-int-1' })],
        inputUnits: 80,
        outputUnits: 20,
      };
    }
    if (idx === 1) {
      const intentRef = JSON.parse(req.messages.at(-1).payload.output).intentRef;
      const worldSec = snap.scene.observedAt;
      return {
        value: [sdk.toolCall({
          name: 'changePlan',
          arguments: JSON.stringify({
            operation: 'add',
            planRef: snap.plan.planRef,
            goalRef: intentRef,
            timeWindow: { startAt: worldSec + 10, endAt: worldSec + 20, timeZone: 'UTC' },
          }),
          toolCallId: 'mk-plan-1',
        })],
        inputUnits: 80,
        outputUnits: 20,
      };
    }
    return { value: [sdk.assistantText('记下了')], inputUnits: 80, outputUnits: 10 };
  });
  assert.equal(resSchedule.outcome, 'completed');
  const dueSec = 12;
  core.advance(dueSec);
  core.drain();
  const advRes = core.advance(dueSec);
  assert.equal(advRes.reminders, 1);

  const callsBeforeReminder = seenMomentCtxCalls.length;
  const remRes = await core.run('a', {
    sdk,
    resolve: () => ({
      text: '你曾安排的提醒到期了，可查看自己的计划。',
      scope: 'private',
      background: true,
      thinking: 'low',
      prior: [],
      identity: { displayName: 'a' },
      isChatV4: true,
      bionicMemory: true,
    }),
    generate: async ({ wire, permit }) => {
      permit(Buffer.byteLength(wire));
      return { value: [sdk.assistantText('')], inputUnits: 80, outputUnits: 10 };
    },
  });
  assert.equal(remRes.outcome, 'silent');
  assert.equal(seenMomentCtxCalls.length, callsBeforeReminder);
});
