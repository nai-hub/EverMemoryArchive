import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {cognition} from '../src/cognition.mjs';
import {setup,tool,result,sdk} from './ab-fixture.mjs';

const worldInstanceId = 'g16-world';
const actor = {worldInstanceId,personaId:'g16-reader',permissionVersion:1,turnId:'g16-turn'};
const other = {...actor,personaId:'g16-other'};
const scene = (observedAt, place, ...items) => ({
  source:'world',scope:'local',status:'observed',observedAt,version:`scene-${observedAt}-${items.length}`,
  place:{name:place},items:items.map(name=>({name})),inventory:[],destinations:[],
});

function fixture(t) {
  let learned = 1_000;
  const store = openStore({file:':memory:',projectId:'g16',worldInstanceId,clock:()=>learned++});
  t.after(store.close);
  const {db,tx} = store;
  db.exec(`CREATE TABLE world_observations(
    receiptId TEXT PRIMARY KEY,personaId TEXT,scopeKey TEXT,ambiguous INTEGER,partial INTEGER,observedAt INTEGER)`);
  const people = runtime(store);
  people.register({personaId:actor.personaId,profile:'reader',tools:['recall']});
  people.register({personaId:other.personaId,profile:'other',tools:['recall']});
  const open = () => cognition({...store,person:people.person});
  let memory = open(), sequence = 0;
  function deliver(source,description,{ctx=actor,eventId=`g16-event-${++sequence}`,occurredAt=description.observedAt ?? sequence,
    scopeKey,ambiguous=0,partial=0}={}) {
    const event = {...ctx,eventId,commitRef:`g16-commit-${eventId}`,source,occurredAt,description};
    tx(()=>{
      if (source === 'perception.local' && scopeKey !== undefined) {
        db.prepare('INSERT INTO world_observations VALUES(?,?,?,?,?,?)')
          .run(eventId,ctx.personaId,scopeKey,ambiguous,partial,description.observedAt);
      }
      memory.ingest(event);
    });
    return event;
  }
  return {db,tx,people,deliver,reopen(){ memory=open(); return memory; },memory:()=>memory};
}

function recalled(s,query,ctx=actor) { return s.memory().recall(ctx,{query}).memories; }

test('G16: same display names compare only inside the trusted local scope',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(10,'阅览室','同名书'),{scopeKey:'private-shelf-a',occurredAt:100});
  s.deliver('perception.local',scene(20,'阅览室','同名书'),{scopeKey:'private-shelf-b',occurredAt:200});
  s.deliver('perception.local',scene(30,'阅览室'),{scopeKey:'private-shelf-a',occurredAt:300});

  const books=recalled(s,'同名书');
  assert.deepEqual(books.map(v=>v.assertion.state),['asObserved','outdated']);
  assert.deepEqual(books.map(v=>v.observedAt),[20,10]);
  assert.deepEqual(books.map(v=>v.occurredAt),[200,100]);
  assert.ok(books.every(v=>v.learnedAt>=1_000));
  assert.equal(books[1].assertion.revisedAt,30);
  assert.doesNotMatch(JSON.stringify(books),/private-shelf/);

  s.deliver('perception.local',{...scene(40,'阅览室'),status:'inspected',kind:'item',name:'同名书',held:true},
    {scopeKey:'private-book-a'});
  s.deliver('perception.local',{...scene(41,'阅览室'),status:'inspected',kind:'item',name:'同名书',held:false},
    {scopeKey:'private-book-b'});
  const inspected=recalled(s,'同名书').filter(v=>v.description.status==='inspected');
  assert.deepEqual(inspected.map(v=>v.assertion.state),['asObserved','asObserved']);
});

test('G16: delayed delivery and reopen use observation time, not arrival time',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(50,'书桌'),{scopeKey:'private-desk',occurredAt:500});
  s.reopen();
  s.deliver('perception.local',scene(40,'书桌','同名书'),{scopeKey:'private-desk',occurredAt:400});
  let [old]=recalled(s,'同名书');
  assert.equal(old.assertion.state,'outdated');
  assert.equal(old.assertion.revisedAt,50);
  assert.ok(old.learnedAt>recalled(s,'书桌')[1].learnedAt);

  s.deliver('perception.local',scene(50,'书桌','同名书'),{scopeKey:'private-desk',occurredAt:501});
  [old]=recalled(s,'同名书');
  assert.equal(old.assertion.state,'disputed');
});

test('G16: moves and reports remain historical/reported and cannot replace observation evidence',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(10,'书桌','同名书'),{scopeKey:'private-desk'});
  s.deliver('object.changed',{status:'committed',action:'take',item:'同名书',place:'书桌'});
  s.deliver('speech.heard',{speaker:'访客',text:'同名书已经被搬走了'});
  const rows=recalled(s,'同名书');
  assert.deepEqual(rows.map(v=>v.assertion.state),['reportedOnly','historical','asObserved']);
  assert.equal(rows[2].assertion.state,'asObserved');
});

test('G16: ambiguous, partial, missing and wrong-person evidence fail closed',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(10,'书桌','同名书'),{scopeKey:'private-desk'});
  s.deliver('perception.local',scene(20,'书桌'),{scopeKey:'private-desk',ambiguous:1});
  s.deliver('perception.local',scene(30,'书桌'),{scopeKey:'private-desk',partial:1});
  const rows=recalled(s,'书桌');
  assert.equal(rows.find(v=>v.observedAt===10).assertion.state,'asObserved');
  assert.equal(rows.find(v=>v.observedAt===20).assertion.state,'historical');
  assert.equal(rows.find(v=>v.observedAt===20).description.ambiguous,true);
  assert.equal(rows.find(v=>v.observedAt===30).assertion.state,'historical');
  assert.equal(rows.find(v=>v.observedAt===30).description.partial,true);
  assert.equal(s.db.prepare('SELECT count(*) n FROM cognition_history WHERE claimKey IS NOT NULL').get().n,1);

  assert.throws(()=>s.deliver('perception.local',scene(40,'书桌'),{scopeKey:undefined}),/NEEDS_ATTENTION/);
  const d=scene(41,'书桌');
  assert.throws(()=>s.tx(()=>{
    s.db.prepare('INSERT INTO world_observations VALUES(?,?,?,?,?,?)').run('wrong-person',other.personaId,'private',0,0,41);
    s.memory().ingest({...actor,eventId:'wrong-person',commitRef:'wrong-person-commit',source:'perception.local',occurredAt:41,description:d});
  }),/NEEDS_ATTENTION/);
});

test('G16: legacy direct rows without observation evidence stay historical and cannot be backfilled by name',t=>{
  const s=fixture(t);
  const legacy=s.deliver('perception.local',scene(10,'同名阅览室','同名书'),{scopeKey:'private-legacy'});
  s.db.prepare('UPDATE cognition_history SET observedAt=NULL WHERE eventId=?').run(legacy.eventId);
  s.db.prepare('DELETE FROM world_observations WHERE receiptId=?').run(legacy.eventId);
  s.reopen();
  s.deliver('perception.local',scene(20,'同名阅览室','同名书'),{scopeKey:'private-current'});
  const rows=recalled(s,'同名书');
  assert.deepEqual(rows.map(v=>v.assertion.state),['asObserved','historical']);
  assert.equal(Object.hasOwn(rows[1],'observedAt'),false);
  assert.equal(Object.hasOwn(rows[1].assertion,'revisedAt'),false);
  assert.doesNotMatch(JSON.stringify(rows),/private-(legacy|current)/);
});

test('G16: revoked authority cannot read old evidence and a new generation does not inherit it',t=>{
  const s=fixture(t);
  s.deliver('perception.local',scene(10,'书桌','同名书'),{scopeKey:'private-desk'});
  s.people.rotate(actor.personaId,1,{enabled:false,tools:[]});
  assert.deepEqual(s.memory().context(actor),[]);
  s.people.rotate(actor.personaId,2,{enabled:true,tools:['recall']});
  const current={...actor,permissionVersion:3,turnId:'new-turn'};
  assert.deepEqual(s.memory().context(current),[]);
  assert.deepEqual(s.memory().recall(current,{query:'同名书'}).memories,[]);
});

test('G16: a database without private observation evidence cannot trust payload prose',t=>{
  const store=openStore({file:':memory:',projectId:'g16-no-evidence',worldInstanceId,clock:()=>1_000});
  t.after(store.close);
  const people=runtime(store);
  people.register({personaId:actor.personaId,profile:'reader',tools:['recall']});
  const memory=cognition({...store,person:people.person});
  assert.throws(()=>store.tx(()=>memory.ingest({...actor,eventId:'no-private-evidence',commitRef:'no-private-commit',
    source:'perception.local',occurredAt:10,description:scene(10,'书桌','同名书')})),/NEEDS_ATTENTION/);
  assert.equal(store.db.prepare('SELECT count(*) n FROM cognition_history').get().n,0);
});

test('G10/G11 cognition projection: object actions and visible body dimensions are strict allowlists',t=>{
  const s=fixture(t);
  const body={observedAt:7,hunger:'low',thirst:'moderate',fatigue:'high',temperature:'cold',preciseTemperature:-1200};
  for (const action of ['open','close','use','take','put','drink']) {
    s.deliver('object.changed',{status:'committed',action,item:'水杯',place:'桌面',body,...(action==='drink'&&{portion:1}),objectId:'private-id'});
  }
  const rows=recalled(s,'水杯');
  assert.equal(s.db.prepare("SELECT count(*) n FROM cognition_history WHERE source='object.changed'").get().n,6);
  assert.deepEqual(rows.map(v=>v.description.action),['drink','put','take','use','close']);
  assert.ok(rows.every(v=>v.description.body.temperature==='cold'));
  assert.doesNotMatch(JSON.stringify(rows),/objectId|preciseTemperature|private-id/);
  for (const description of [
    {status:'committed',action:'eat',item:'水杯',place:'桌面'},
    {status:'committed',action:'open',item:1,place:'桌面'},
    {status:'committed',action:'open',item:'水杯',place:1},
    {status:'committed',action:'drink',item:'水杯',place:'桌面',portion:2},
    {status:'committed',action:'use',item:'水杯',place:'桌面',body:{...body,hunger:'exact'}},
  ]) assert.throws(()=>s.deliver('object.changed',description),/NEEDS_ATTENTION/);
});

test('G16 S-DET: openTown keeps two same-name books isolated across report, travel and disappearance',async t=>{
  const seed={
    places:[
      {id:'study',name:'同名阅览室',neighbors:['annex']},
      {id:'annex',name:'同名阅览室',neighbors:['study']},
    ],
    items:[
      {id:'same-book-a',placeId:'study',name:'同名书',kind:'book',pages:['甲地内容']},
      {id:'same-book-b',placeId:'annex',name:'同名书',kind:'book',pages:['乙地内容']},
    ],
    objects:[],
  };
  const f=setup(t,{world:seed});
  const created=await f.add('g16-town-reader');
  const person=created.people.find(v=>v.id==='g16-town-reader');
  async function native(prompt,call) {
    let visible;
    await f.say(person.session,prompt);
    f.reply.push(call,input=>{ visible=result(input); return sdk.assistantText('知道了。'); });
    assert.equal(await f.pulse(),'completed');
    return visible;
  }
  async function pair(prompt,firstCall,secondCall) {
    let first,second;
    await f.say(person.session,prompt);
    f.reply.push(firstCall,input=>{ first=result(input); return secondCall(first); },
      input=>{ second=result(input); return sdk.assistantText('知道了。'); });
    assert.equal(await f.pulse(),'completed');
    return [first,second];
  }

  const [first,moved]=await pair('传闻暗号：另一处的同名书似乎消失了',()=>tool('observe'),
    view=>tool('move',{destinationRef:view.destinations[0].destinationRef}));
  assert.deepEqual(first.items.map(v=>v.name),['同名书']);
  assert.equal(first.place.name,'同名阅览室');
  assert.equal(moved.status,'committed');
  f.wait(1);
  const [second,taken]=await pair('看看并拿起眼前这本',()=>tool('observe'),
    view=>tool('take',{itemRef:view.items[0].itemRef}));
  assert.deepEqual(second.items.map(v=>v.name),['同名书']);
  assert.equal(second.place.name,'同名阅览室');
  assert.equal(taken.status,'committed');
  f.wait(1);
  const [missing,returned]=await pair('确认现场后回去',()=>tool('observe'),
    view=>tool('move',{destinationRef:view.destinations[0].destinationRef}));
  assert.deepEqual(missing.items,[]);
  assert.deepEqual(missing.inventory.map(v=>v.name),['同名书']);
  assert.equal(returned.status,'committed');
  f.wait(1);
  const back=await native('看看原来的房间',()=>tool('observe'));
  assert.deepEqual(back.items.map(v=>v.name),['同名书']);
  assert.deepEqual(back.inventory.map(v=>v.name),['同名书']);

  const report=await native('回想传闻',()=>tool('recall',{query:'传闻暗号'}));
  assert.equal(report.memories[0].category,'reported');
  assert.equal(report.memories[0].assertion.state,'reportedOnly');
  const recalledBooks=await native('回想两处所见',()=>tool('recall',{query:'同名书'}));
  const direct=recalledBooks.memories.filter(v=>v.category==='direct');
  assert.equal(direct.length,4);
  assert.deepEqual(direct.map(v=>v.assertion.state).toSorted(),
    ['asObserved','asObserved','outdated','outdated']);
  assert.equal(direct.find(v=>v.observedAt===first.observedAt).assertion.revisedAt,back.observedAt);
  assert.equal(direct.find(v=>v.observedAt===second.observedAt).assertion.revisedAt,missing.observedAt);

  const observations=f.db.prepare(`SELECT o.scopeKey,o.observedAt,h.claimKey,h.projection
    FROM world_observations o JOIN cognition_history h ON h.eventId=o.receiptId
    WHERE o.personaId=? ORDER BY o.observedAt,h.version`).all(person.id);
  assert.equal(observations.length,4);
  assert.equal(new Set(observations.map(v=>v.scopeKey)).size,2);
  assert.deepEqual([...new Set(observations.map(v=>v.claimKey))].length,2);
  assert.ok(observations.every(v=>!v.projection.includes(v.scopeKey)));
  assert.doesNotMatch(JSON.stringify(recalledBooks),/same-book-|scopeKey|itemRef|areaRef|destinationRef/);
  assert.equal(f.one("SELECT count(*) n FROM cognition_history WHERE source='presence.moved'").n,2);
  assert.equal(f.one("SELECT count(*) n FROM cognition_history WHERE source IN ('item.transferred','object.changed')").n,1);
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE name='同名书' AND placeId='study' AND holderId IS NULL").n,1);
  assert.equal(f.one("SELECT count(*) n FROM world_entities WHERE name='同名书' AND holderId=?",person.id).n,1);
});

test('G16 S-DET · indistinguishable books keep the inspection ambiguous without a stable object claim',async t=>{
  const items=['first','second'].map(id=>({id,placeId:'study',name:'相同封面',kind:'book',pages:['内容']}));
  const f=setup(t,{world:{places:[{id:'study',name:'阅览室'}],items}}),p=(await f.add('reader')).people[0];
  await f.say(p.session,'test');
  f.reply.push(()=>tool('observe'),i=>tool('inspect',{targetRef:result(i).items[0].itemRef}),
    i=>{assert.equal(result(i).name,'相同封面');return sdk.assistantText('OK');});
  assert.equal(await f.pulse(),'completed');
  const row=f.one(`SELECT o.ambiguous,h.claimKey,h.projection FROM world_observations o JOIN cognition_history h ON h.eventId=o.receiptId
    WHERE json_extract(h.projection,'$.description.status')='inspected'`);
  assert.equal(row.ambiguous,1);assert.equal(row.claimKey,null);assert.equal(JSON.parse(row.projection).description.ambiguous,true);
  assert.doesNotMatch(row.projection,/first|second|scopeKey|itemRef/);
});
