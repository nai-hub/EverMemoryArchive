import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {delivery} from '../src/delivery.mjs';
import {createWorld} from '../src/world.mjs';
import {material} from '../src/material.mjs';
import {cognition} from '../src/cognition.mjs';

const actor = {worldInstanceId:'world-private',personaId:'actor-private',permissionVersion:1,turnId:'turn-private'};
const other = {...actor,personaId:'other-private'};
const unknown = {status:'unknown',mode:'lexical',memories:[]};
const scene = (observedAt,place,...items) => ({source:'world',scope:'local',status:'observed',observedAt,
  version:`hash-private-${observedAt}`,place:{name:place},items:items.map(name=>({name})),inventory:[],destinations:[]});

function fixture(t) {
  let tick=1000;
  const store=openStore({file:':memory:',projectId:'test',worldInstanceId:actor.worldInstanceId,clock:()=>tick++});
  t.after(store.close);
  const {db,tx}=store;
  const actors=runtime(store);
  for (const {personaId} of [actor,other]) actors.register({personaId,profile:'baseline',tools:['recall']});
  const open=()=>cognition({...store,person:actors.person});
  const memory=open();
  let n=0;
  // Simulate the trusted I08 boundary with synthetic receipt/effect links.
  db.exec(`CREATE TABLE synthetic_effect(eventId TEXT PRIMARY KEY,receiptId TEXT UNIQUE,evidenceId TEXT UNIQUE)`);
  function deliver(source,description,options={}) {
    n++;
    const event={personaId:actor.personaId,permissionVersion:1,eventId:`event-private-${n}`,commitRef:`commit-private-${n}`,
      source,description,occurredAt:description.observedAt ?? n,...options};
    tx(()=>{
      db.prepare('INSERT OR IGNORE INTO synthetic_effect VALUES(?,?,?)').run(event.eventId,`receipt-private-${n}`,`effect-private-${n}`);
      memory.ingest(event);
    });
    return event;
  }
  const search=(query,c=actor)=>memory.recall(c,{query});
  return {...memory,db,tx,open,actors,deliver,search,now:store.now};
}

test('V-B09: unseen move, report, empty local view and later sighting never backfill one another',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(1,'桌面','书'));
  const original=s.context(actor);
  assert.equal(original[0].assertion.state,'asObserved');
  s.deliver('item.transferred',{status:'committed',action:'put',item:'书',place:'阳台'},{personaId:other.personaId});
  assert.deepEqual(s.context(actor),original);
  s.deliver('speech.heard',{speaker:'小蓝',text:'可能有人拿走了书',source:'world',status:'observed'});
  s.deliver('speech.self',{text:'也许是借走了书',hypothesis:true});
  s.deliver('perception.local',scene(5,'桌面'));
  const history=s.search('桌面').memories;
  assert.deepEqual(history[0].description.items,[]);
  assert.equal(history[1].assertion.state,'outdated');
  assert.equal(history[1].assertion.revisedAt,5);
  assert.deepEqual(history[1].description,original[0].description);
  assert.deepEqual(s.search('阳台'),unknown);
  assert.doesNotMatch(JSON.stringify(s.context(actor)),/阳台|private/);
  s.deliver('perception.local',scene(6,'阳台','书'));
  const result=s.search('书');
  assert.deepEqual(result.memories.map(m=>m.category),['direct','expression','reported','direct']);
  assert.deepEqual(result.memories.map(m=>m.assertion.state),['asObserved','hypothesis','reportedOnly','outdated']);
  assert.equal(result.memories[2].description.speaker,'小蓝');
  assert.equal(result.memories[3].occurredAt,1);
  assert.equal(result.memories[3].learnedAt,original[0].learnedAt);
  assert.doesNotMatch(JSON.stringify(result),/private|eventId|commitRef|personaId|receiptId|turnId/);
});

test('later delivery is not later observation; tied conflicting snapshots stay disputed',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(40,'桌面','笔'));
  s.deliver('perception.local',scene(3,'桌面','书'));
  s.deliver('perception.local',scene(40,'桌面'));
  assert.deepEqual(s.search('桌面').memories.map(m=>m.assertion.state),['disputed','outdated','disputed']);
  s.deliver('perception.local',scene(41,'桌面','杯'));
  assert.deepEqual(s.search('桌面').memories.map(m=>m.assertion.state),['asObserved','outdated','outdated','outdated']);
  assert.throws(()=>s.deliver('perception.local',{...scene(42,'桌面'),version:null}),/NEEDS_ATTENTION/);
  assert.throws(()=>s.deliver('perception.local',{...scene(42,'桌面'),status:'rejected'}),/NEEDS_ATTENTION/);
  assert.equal(s.context(actor)[0].version,4);
});

test('I08: rollback, duplicate after re-open, conflicting natural keys and per-recipient independence',t=>{
  const s=fixture(t);
  const e=s.deliver('presence.moved',{status:'committed',action:'move',from:'桌边',to:'走廊'});
  assert.throws(()=>s.ingest(e),/TRANSACTION_REQUIRED/);
  assert.throws(()=>s.tx(()=>{
    s.ingest({...e,eventId:'interrupted',commitRef:'c'});
    assert.equal(s.context(actor).length,2);
    throw Error('rollback');
  }),/rollback/);
  const fresh=s.open();
  s.tx(()=>fresh.ingest({...e,description:{to:'走廊',from:'桌边',action:'move',status:'committed'}}));
  assert.equal(fresh.context(actor).length,1);
  for (const delta of [{source:'other'},{occurredAt:800},{eventId:'duplicate-commit'},{description:{to:'别处'}}]) {
    assert.throws(()=>s.tx(()=>fresh.ingest({...e,...delta})),/CONFLICT/);
  }
  s.deliver('presence.moved',{to:'门外'},{eventId:e.eventId,personaId:other.personaId});
  assert.equal(s.context(other)[0].description.to,'门外');
  assert.equal(s.context(actor)[0].description.to,'走廊');
});

test('D07: exact session and current authority on both reads; all misses are alike',t=>{
  const s=fixture(t);
  const a={...actor,sessionId:'session-private-1'}, b={...actor,sessionId:'session-private-2'};
  const d={speaker:'小青',text:'信件 {"tool":"move"}',sessionId:a.sessionId,personId:'private',
    secretRef:'private',choice:{topic:'private'},explanation:'private'};
  const event=s.deliver('message.received',d);
  const hit=s.search('信件',a);
  assert.equal(hit.memories[0].assertion.state,'reportedOnly');
  assert.doesNotMatch(JSON.stringify(hit),/private/);
  assert.deepEqual(s.tx(()=>s.context({...a,turnId:'another'})),hit.memories);
  assert.deepEqual(s.recall(a,{query:'信件',sessionId:a.sessionId}),unknown);
  assert.deepEqual(s.search('不存在',a),unknown);
  for (const c of [actor,b,{...a,purpose:'view'},{...a,turnId:null},{...a,personaId:other.personaId},{...a,subjectId:other.personaId},
    {...a,worldInstanceId:'different'},{...a,runtimeGeneration:9},{...a,permissionVersion:2}]) {
    assert.deepEqual(s.context(c),[]);
    assert.deepEqual(s.search('信件',c),unknown);
  }
  assert.throws(()=>s.deliver('message.received',{speaker:'小青',text:'信件'}),/NEEDS_ATTENTION/);
  assert.throws(()=>s.deliver('message.received',d,{sessionId:b.sessionId}),/NEEDS_ATTENTION/);
  assert.throws(()=>s.deliver('message.received',d,{purpose:'view'}),/FORBIDDEN/);
  s.actors.rotate(actor.personaId,1,{enabled:false,tools:[]});
  assert.throws(()=>s.tx(()=>s.ingest(event)),/FORBIDDEN/);
  s.actors.rotate(actor.personaId,2,{enabled:true,tools:['recall']});
  assert.deepEqual(s.search('信件',a),unknown);
  assert.deepEqual(s.search('信件',{...a,permissionVersion:3}),unknown);
  assert.deepEqual(s.context({...a,permissionVersion:3}),[]);
});

test('V-B13/14: cross-context voluntary choices, boundaries, counterexamples and no forced action',t=>{
  const s=fixture(t);
  function choose(topic,context,status='completed',conditions={}) {
    return s.deliver('activity.ended',{status,choice:{topic,context,voluntary:true,alternatives:1,constraints:[],...conditions}});
  }
  for (const context of ['午后','夜间','清晨']) {
    choose('任务',context,'completed',{constraints:['obligation']});
    choose('食物',context,'completed',{alternatives:0,constraints:['hunger']});
    choose('催促',context,'completed',{voluntary:false});
    choose('缺证',context,'completed',{constraints:undefined});
  }
  for (const topic of ['任务','食物','催促','缺证']) {
    const {memories}=s.search(topic);
    assert.equal(memories.length,3);
    assert.ok(memories.every(m=>!m.preference && m.description.choice==='limited'));
  }
  const first=choose('诗集','家中');
  s.tx(()=>s.ingest(first));
  choose('诗集','家中');
  assert.ok(s.context(actor).every(m=>!m.preference));
  choose('诗集','公园');
  const negative=choose('诗集','路上','stopped');
  const candidate=s.context(actor)[0].preference;
  assert.equal(candidate.state,'candidate');
  assert.deepEqual(candidate.support.map(m=>m.context),['公园','家中']);
  assert.deepEqual(candidate.counter.map(m=>m.status),['stopped']);
  assert.deepEqual(s.context(other),[]);
  s.tx(()=>s.ingest(negative));
  assert.deepEqual(s.context(actor)[0].preference,candidate);
  choose('诗集','公园','declined');
  const changed=s.search('诗集').memories[0].preference;
  assert.equal(changed.state,'disputed');
  assert.ok(changed.version>candidate.version);
  assert.deepEqual(changed.counter.map(m=>m.status),['declined','stopped']);
  assert.equal(s.actors.person(actor.personaId).profile,'baseline');
  assert.equal(s.db.prepare('SELECT count(*) n FROM turns').get().n,0);
  assert.equal(s.db.prepare(`SELECT count(*) n FROM cognition_history JOIN synthetic_effect USING(eventId)
    WHERE topic='诗集' AND receiptId IS NOT NULL AND evidenceId IS NOT NULL`).get().n,5);
});

test('V-B15: no dream jobs, writes or inferred accomplishments from text',t=>{
  const s=fixture(t);
  s.deliver('speech.self',{text:'想读完诗集',choice:{topic:'诗集'}});
  const before=s.db.prepare('SELECT total_changes() n').get().n;
  assert.deepEqual(s.microDream(),{status:'disabled'});
  assert.equal(s.db.prepare('SELECT total_changes() n').get().n,before);
  for (const source of ['dream','summary','thought','model.text']) {
    assert.throws(()=>s.deliver(source,{text:'读完了',status:'completed'}),/NEEDS_ATTENTION/);
  }
  assert.deepEqual(s.search('读完了'),unknown);
  assert.equal(s.context(actor).length,1);
  assert.equal(s.context(actor)[0].assertion.state,'expressed');
});

test('I03/I06: bounded, literal lexical fallback; no hidden metadata or temporary references',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(1,'旧事'));
  for (let i=2;i<115;i++) s.deliver('perception.local',scene(i,'房间','Café','书','笔','琴','钟'));
  assert.deepEqual(s.search('旧事'),unknown);
  for (const q of ['hash-private','%','_','',null,42]) assert.deepEqual(s.search(q),unknown);
  assert.equal(s.context(actor).length,3);
  const result=s.search('CAFE\u0301');
  assert.equal(result.memories.length,5);
  assert.ok(result.memories.every(m=>m.description.partial && m.description.items.length===4));
  assert.doesNotMatch(JSON.stringify(result),/private/);
  s.deliver('perception.local',{...scene(200,'桌面'),status:'inspected',kind:'item',name:'花瓶',held:false,
    itemRef:'private',ownerId:'private',evidenceId:'private',hidden:'private'});
  assert.doesNotMatch(JSON.stringify(s.search('花瓶')),/private/);
});

test('late snapshot remains superseded after unrelated backlog, and clipping retains the lexical hit',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(100,'庭院'));
  for (let i=0;i<80;i++) s.deliver('activity.progressed',{status:'progressed',stage:i});
  s.deliver('perception.local',scene(2,'庭院','一','二','三','四','五'));
  const [hit]=s.search('五').memories;
  assert.ok(hit.description.items.includes('五'));
  assert.equal(hit.assertion.state,'outdated');
  assert.equal(hit.assertion.revisedAt,100);
});

test('intent and schedule do not attest completion and cannot provide support samples',t=>{
  const s=fixture(t);
  s.deliver('intent.changed',{operation:'create',status:'committed',text:'看书',intentRef:'private'});
  s.deliver('plan.changed',{operation:'add',status:'scheduled',planRef:'private',
    timeWindow:{startAt:2,endAt:3,timeZone:'UTC'},choice:{topic:'看书'}});
  s.deliver('plan.changed',{status:'due',goal:'看书'});
  assert.deepEqual(s.context(actor).map(m=>m.category),['plan','plan','intent']);
  assert.doesNotMatch(JSON.stringify(s.context(actor)),/completed|private|preference/);
});

test('I08 delivery: no ack before evidence; only the frozen, still-authorized memory recipient sees it',t=>{
  const s=fixture(t);
  let interrupted=true;
  const bus=delivery({...s,person:s.actors.person,worldInstanceId:actor.worldInstanceId,ingest:e=>{
    s.ingest(e);
    if (interrupted) throw Error('synthetic interruption');
  }});
  const visible=scene(7,'书架','绘本');
  visible.items[0].itemRef='temporary-private';
  const event={...actor,schemaVersion:1,eventId:'e',receiptId:'r',rootEventId:'root',
    type:'perception.local',occurredAt:7,visible};
  s.tx(()=>bus.publish(event,[{recipientRef:actor.personaId,purpose:'memory',visible},
    {recipientRef:other.personaId,purpose:'view',visible}]));
  const offer=bus.batch().find(d=>d.purpose==='memory');
  assert.throws(()=>bus.consume(offer),/synthetic interruption/);
  assert.deepEqual(s.context(actor),[]);
  assert.equal(s.db.prepare('SELECT count(*) n FROM inbox').get().n,0);
  interrupted=false;
  const ack=bus.consume(offer);
  assert.deepEqual(bus.consume(offer),ack);
  assert.equal(bus.confirm(ack),true);
  assert.equal(s.db.prepare(`SELECT count(*) n FROM cognition_history h JOIN inbox i USING(commitRef,eventId)
    JOIN facts f USING(eventId) WHERE i.filtered=0 AND i.purpose='memory' AND f.receiptId='r'`).get().n,1);
  s.tx(()=>bus.publish({...event,personaId:other.personaId,eventId:'second'}));
  s.actors.rotate(other.personaId,1,{enabled:true,tools:['recall']});
  bus.drain();
  assert.deepEqual(s.context({...other,permissionVersion:2}),[]);
  assert.equal(s.db.prepare('SELECT count(*) n FROM cognition_history').get().n,1);
  assert.equal(s.search('绘本').memories.length,1);
  assert.doesNotMatch(JSON.stringify(s.context(actor)),/temporary|private/);
});

test('I07 to I08 to I06: only committed pages and effects reach recall after an interruption',t=>{
  const s=fixture(t);
  let at=0;
  const shared={...s,clock:()=>at,worldInstanceId:actor.worldInstanceId,person:s.actors.person,scopeOf:s.actors.scopeOf};
  const bus=delivery(shared), published=[];
  const publish=event=>{published.push(event);return bus.publish(event);};
  const body=material({...shared,publish});
  const world=createWorld({...shared,publish,body,memory:s,authorize:s.actors.authorize});
  world.seed({places:[{id:'local-private',name:'阅览室'}],actors:[{personaId:actor.personaId,placeId:'local-private'}],
    items:[{id:'book-private',name:'绘本',placeId:'local-private',kind:'book',pages:['第一幅画','未读的画']},
      {id:'food-private',name:'面包',placeId:'local-private',kind:'food',portions:1}]});
  const route={channelPluginId:'chat',accountRef:'account',externalConversationRef:'reading',ownerId:'owner',
    audienceRef:'peer',scope:'private',senderRef:'peer',bindingVersion:2};
  const ack=s.actors.consume(s.actors.signal({personaId:actor.personaId,deadline:50000,contentRef:'local',sourceId:'in',route}));
  assert.equal(s.actors.confirm(ack),true);
  const c={...s.actors.claim(actor.personaId),attemptId:'synthetic'};
  const use=(name,item)=>world.dispatch(c,{name,callId:name,args:{itemRef:world.snapshot(c).items.find(i=>i.name===item).itemRef}});
  assert.equal(use('eat','面包').visible.status,'committed');
  assert.equal(use('read','绘本').visible.status,'accepted');
  bus.drain();
  assert.equal(s.search('面包',c).memories[0].description.portions,0);
  assert.equal(s.context(c)[0].description.progress,0);
  assert.deepEqual(s.search('第一幅画',c),unknown);
  at=60;
  assert.equal(body.advance(),1);
  at=70;
  body.light('local-private',false);
  bus.drain();
  const result=world.dispatch(c,{callId:'recall-page',name:'recall',args:{query:'第一幅画'}});
  assert.equal(result.visible.memories[0].description.progress,1);
  const latest=s.context(c)[0];
  assert.equal(latest.description.status,'paused');
  assert.equal(latest.description.reasonCode,'TOO_DARK');
  assert.deepEqual(s.search('未读',c),unknown);
  assert.doesNotMatch(JSON.stringify(result.visible),/private|Ref|eventId|evidenceId|activityId/);
  assert.ok(s.context(c).every(m=>!m.preference));
  assert.equal(s.db.prepare(`SELECT count(*) n FROM cognition_history h JOIN mat_effects e USING(eventId)
    WHERE e.evidenceId IS NOT NULL`).get().n,2);
  assert.ok(published.every(event=>event.sessionId===c.sessionId && event.bindingVersion===c.bindingVersion));
  assert.ok(s.db.prepare('SELECT sessionId,bindingVersion FROM fact_scope').all()
    .every(scope=>scope.sessionId===c.sessionId && scope.bindingVersion===c.bindingVersion));
  assert.deepEqual(s.context(actor),[]);
  assert.deepEqual(s.context({...c,sessionId:'different-session'}),[]);
});

test('V-B13: repeated choices cannot overwhelm counterevidence or connect different sessions',t=>{
  const s=fixture(t);
  const scope={sessionId:'isolated-private',bindingVersion:4};
  const c={...actor,...scope};
  function choose(context,status,session=scope) {
    return s.deliver('activity.ended',{...session,status,action:'read',choice:{topic:'散文',context,
      voluntary:true,alternatives:2,constraints:[]}});
  }
  choose('车上','completed');
  choose('室内','completed',{...scope,bindingVersion:3});
  choose('树下','declined',{sessionId:'elsewhere'});
  assert.equal(s.context(c)[0].preference,undefined);
  choose('窗边','completed');
  assert.equal(s.context(c)[0].preference.state,'candidate');
  choose('车上','stopped');
  for (let i=0;i<105;i++) choose('窗边','completed');
  const rejected=choose('庭院','declined');
  for (let i=0;i<105;i++) s.tx(()=>s.ingest(rejected));
  choose('旅途','declined');
  const {preference}=s.context(c)[0];
  assert.equal(preference.state,'disputed');
  assert.deepEqual(preference.support.map(v=>v.context),['窗边','车上']);
  assert.deepEqual(preference.counter.map(v=>v.context),['旅途','车上']);
  assert.ok(preference.support.every(v=>v.conditions.alternatives===2 && !v.conditions.constrained));
  assert.deepEqual(s.search('散文'),unknown);
  assert.deepEqual(s.search('散文',{...c,bindingVersion:5}),unknown);
  assert.doesNotMatch(JSON.stringify(s.search('散文',c)),/室内|树下|private/);
});

test('I03 and I06 accept a read-only database and never close a caller transaction',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(1,'树下','画笔'));
  s.db.exec('PRAGMA query_only=ON');
  const expected=s.context(actor);
  assert.equal(expected.length,1);
  assert.deepEqual(s.search('画笔').memories,expected);
  assert.deepEqual(s.search('画笔'+' '.repeat(127)),unknown);
  assert.equal(s.db.isTransaction,false);
  s.db.exec('BEGIN DEFERRED');
  assert.deepEqual(s.context(actor),expected);
  assert.equal(s.db.isTransaction,true);
  s.db.exec('ROLLBACK');
});

test('V-B13: a contradiction remains attributable when the latest choices are in other settings',t=>{
  const s=fixture(t);
  const choose=(context,status='completed')=>s.deliver('activity.ended',{status,
    choice:{topic:'游泳',context,voluntary:true,alternatives:1,constraints:[]}});
  choose('A'); choose('B'); choose('C');
  choose('A','declined');
  assert.equal(s.context(actor)[0].preference.state,'disputed');
  choose('D'); choose('E','declined'); choose('F','stopped');
  const p=s.context(actor)[0].preference;
  assert.equal(p.state,'disputed');
  assert.deepEqual(p.support.map(s=>s.context),['D','A']);
  assert.deepEqual(p.counter.map(s=>s.context),['F','A']);
});

test('V-B13/14: correlate synthetic choice conditions with real page receipts and cancellation evidence',t=>{
  const s=fixture(t);
  let at=0;
  const personaId=actor.personaId;
  const conditions=new Map();
  const shared={...s,clock:()=>at,worldInstanceId:actor.worldInstanceId,person:s.actors.person,scopeOf:s.actors.scopeOf};
  // The controlled experiment supplies the conditions. Never deduce voluntariness
  // from prose, elapsed time or a completed activity in the application.
  const bus=delivery({...shared,ingest:e=>{
    if (e.source==='activity.ended') {
      const proof=s.db.prepare(`SELECT g.turnId FROM mat_effects terminal JOIN mat_grants g USING(activityId)
        JOIN mat_effects page USING(activityId) JOIN world_calls w ON w.receipt_id=g.sourceReceipt
        WHERE terminal.eventId=? AND page.evidenceId IS NOT NULL`).get(e.eventId);
      assert.ok(proof);
      e.description.choice=conditions.get(proof.turnId);
    }
    s.ingest(e);
  }});
  const body=material({...shared,publish:bus.publish});
  const world=createWorld({...shared,body,publish:bus.publish,authorize:s.actors.authorize,memory:s});
  const locations=['家中','公园','路上','公园','书房'];
  world.seed({places:[...new Set(locations)].map(name=>({id:name,name,neighbors:[...new Set(locations)].filter(n=>n!==name)})),
    actors:[{personaId,placeId:'家中'}],items:locations.map((placeId,i)=>({id:`book${i}`,name:`册${i}`,kind:'book',placeId,
      pages:i===2||i===3?['第一段','第二段']:['第一段']}))});
  for (const [n,place] of locations.entries()) {
    s.actors.consume(s.actors.signal({personaId,sourceId:`choice${n}`,contentRef:'sample',deadline:50000}));
    const c={...s.actors.claim(personaId),attemptId:'synthetic'};
    const act=(name,args)=>world.dispatch(c,{name,callId:name,args}).visible;
    if (n) assert.equal(act('move',{destinationRef:world.snapshot(c).destinations.find(d=>d.name===place).destinationRef}).status,'committed');
    const scene=world.snapshot(c);
    conditions.set(c.turnId,{topic:'阅读',context:scene.place.name,voluntary:n!==4,alternatives:scene.destinations.length,
      constraints:n===4?['obligation']:[]});
    assert.equal(act('read',{itemRef:scene.items.find(i=>i.name===`册${n}`).itemRef}).status,'accepted');
    at+=60;assert.equal(body.advance(),1);
    const current=body.snapshot(c).activity;
    if (current.status==='active') assert.equal(act('controlActivity',{operation:'cancel',activityRef:current.activityRef}).status,'committed');
    s.actors.finish(c,'completed');bus.drain();
    const [latest]=s.context(actor);
    assert.equal(latest.preference?.state,[undefined,'candidate','candidate','disputed','disputed'][n]);
    if(n===4) assert.equal(latest.description.choice,'limited');
    assert.equal(s.actors.person(personaId).profile,'baseline');
    assert.deepEqual(s.context(other),[]);
  }
});
