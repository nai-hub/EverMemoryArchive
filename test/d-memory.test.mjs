import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {cognition} from '../src/cognition.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const WORLD='d-memory-world', PERSON='d-memory-person';
const base={worldInstanceId:WORLD,personaId:PERSON,permissionVersion:1,turnId:'d-memory-turn'};

function fixture(t,{worldClock=0}={}) {
  let host=1_900_000_000_000, at=worldClock, sequence=0;
  const store=openStore({file:':memory:',projectId:'d-memory-project',worldInstanceId:WORLD,clock:()=>host++});
  t.after(()=>store.close());
  const actors=runtime(store);
  actors.register({personaId:PERSON,profile:'baseline',tools:['recall']});
  const memory=cognition({...store,person:actors.person,clock:()=>at});
  function deliver(source,description,scope={}) {
    const n=++sequence;
    const event={...scope,personaId:PERSON,permissionVersion:1,eventId:`d-event-${n}`,commitRef:`d-commit-${n}`,
      source,occurredAt:scope.occurredAt??n,description};
    store.tx(()=>memory.ingest(event));
    return event;
  }
  return {...store,actors,memory,deliver,setWorldClock:value=>{at=value;}};
}

function voluntary(topic,context,status='completed',extra={}) {
  return {status,action:'read',stage:status,progress:status==='completed'?3:2,total:3,reasonCode:status==='cancelled'?'REQUESTED':undefined,
    choice:{topic,context,voluntary:true,alternatives:2,constraints:[],...extra}};
}

test('G15 · owner private-life recall is a separate bounded lookup, never a cross-session wildcard',t=>{
  const f=fixture(t);
  f.deliver('activity.progressed',{status:'active',action:'read',stage:'reading',progress:1,total:5,text:'第一页：潮声'});
  f.deliver('activity.progressed',{status:'active',action:'read',stage:'reading',progress:2,total:5,text:'第二页：灯塔'});
  f.deliver('activity.progressed',{status:'active',action:'read',stage:'reading',progress:3,total:5,text:'第三页：白帆'});
  f.deliver('speech.self',{text:'不应跨会话的私人想法'});
  f.deliver('message.received',{speaker:'甲',text:'甲会话私信',sessionId:'private-a'},
    {sessionId:'private-a',bindingVersion:1});
  f.deliver('message.received',{speaker:'乙',text:'乙会话私信',sessionId:'private-b'},
    {sessionId:'private-b',bindingVersion:1});

  const owner={...base,turnId:'owner-chat',sessionId:'private-new',bindingVersion:1,privateLifeRecall:true};
  const recalled=f.memory.recall(owner,{query:'第三页'});
  assert.equal(recalled.status,'recalled');
  assert.equal(recalled.memories.length,1);
  assert.equal(recalled.memories[0].source,'activity.progressed');
  assert.equal(recalled.memories[0].scope,'personal');
  assert.deepEqual(recalled.memories[0].description,{status:'active',action:'read',stage:'reading',progress:3,total:5,text:'第三页：白帆'});
  assert.equal(f.memory.recall(owner,{query:'第四页'}).status,'unknown');
  assert.equal(f.memory.recall({...owner,privateLifeRecall:false},{query:'第三页'}).status,'unknown');
  assert.equal(f.memory.recall({...owner,sessionId:'private-a'},{query:'乙会话'}).status,'unknown');
  assert.equal(f.memory.recall(owner,{query:'甲会话'}).status,'unknown');
  assert.equal(f.memory.recall(owner,{query:'私人想法'}).status,'unknown');
  assert.ok(f.memory.context(owner).some(m=>m.description.text==='第三页：白帆'));
  assert.doesNotMatch(JSON.stringify(f.memory.context(owner)),/甲会话|乙会话|私人想法|eventId|commitRef/);

  f.actors.rotate(PERSON,1,{enabled:false,tools:[]});
  assert.equal(f.memory.recall(owner,{query:'第三页'}).status,'unknown');
  assert.deepEqual(f.memory.context(owner),[]);
});

test('G15 · day-eight continuous/stopped views preserve only committed pages and create no outage story',t=>{
  const dir=mkdtempSync(join(tmpdir(),'ema-d-memory-')), file=join(dir,'town.sqlite');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let host=1_900_000_000_000, worldTime=10;
  let store=openStore({file,projectId:'d-memory-project',worldInstanceId:WORLD,clock:()=>host++});
  let actors=runtime(store);
  actors.register({personaId:PERSON,profile:'baseline',tools:['recall']});
  let memory=cognition({...store,person:actors.person,clock:()=>worldTime});
  for (let page=1;page<=3;page++) store.tx(()=>memory.ingest({personaId:PERSON,permissionVersion:1,
    eventId:`restart-event-${page}`,commitRef:`restart-commit-${page}`,source:'activity.progressed',occurredAt:page*60,
    description:{status:'active',action:'read',stage:'reading',progress:page,total:5,text:`第${page}页可用片段`}}));
  const chat={...base,turnId:'day-eight-chat',sessionId:'day-eight',bindingVersion:8,privateLifeRecall:true};
  worldTime=8*86400;
  const continuous=memory.recall(chat,{query:'可用片段'});
  const before=store.db.prepare('SELECT count(*) n FROM cognition_history').get().n;
  store.close();

  store=openStore({file,projectId:'d-memory-project',worldInstanceId:WORLD,clock:()=>host++});
  actors=runtime(store);
  memory=cognition({...store,person:actors.person,clock:()=>worldTime});
  t.after(()=>store.close());
  const afterRestart=memory.recall(chat,{query:'可用片段'});
  assert.deepEqual(afterRestart,continuous);
  assert.equal(store.db.prepare('SELECT count(*) n FROM cognition_history').get().n,before);
  assert.deepEqual(afterRestart.memories.map(m=>m.description.progress),[3,2,1]);
  assert.equal(memory.recall(chat,{query:'第4页'}).status,'unknown');
});

test('G17 · trusted terminal reading choice projections retain alternatives, contexts, source and active cancellation',t=>{
  const f=fixture(t);
  f.deliver('activity.ended',voluntary('诗集','窗边'));
  f.deliver('activity.ended',voluntary('诗集','树下'));
  f.deliver('activity.ended',voluntary('诗集','旅途','cancelled'));
  for (let i=0;i<4;i++) f.deliver('activity.ended',voluntary('被催阅读',`任务${i}`,'completed',{constraints:['obligation']}));

  const memory=f.memory.recall(base,{query:'诗集'}).memories[0];
  assert.equal(memory.preference.state,'candidate');
  assert.deepEqual(memory.preference.support.map(e=>e.context),['树下','窗边']);
  assert.deepEqual(memory.preference.counter.map(e=>[e.context,e.status]),[['旅途','cancelled']]);
  assert.ok([...memory.preference.support,...memory.preference.counter]
    .every(e=>e.source==='activity.ended' && e.conditions.voluntary && e.conditions.alternatives===2));
  assert.ok(f.memory.recall(base,{query:'被催阅读'}).memories.every(m=>m.preference===undefined && m.description.choice==='limited'));
  assert.equal(f.actors.person(PERSON).profile,'baseline');
});

test('G13 · habit candidates expose contextual evidence, decay and explicit stop without action authority',t=>{
  const f=fixture(t,{worldClock:100});
  f.deliver('activity.ended',voluntary('饭后阅读','家中'),{occurredAt:100});
  f.deliver('activity.ended',voluntary('饭后阅读','庭院'),{occurredAt:200});
  f.deliver('activity.ended',voluntary('饭后阅读','身体不适','cancelled',{constraints:['fatigue']}),{occurredAt:300});
  f.deliver('activity.ended',voluntary('饭后阅读','旅途','cancelled'),{occurredAt:400});
  for (let i=0;i<105;i++) f.deliver('activity.ended',voluntary('饭后阅读','家中'),{occurredAt:401+i});
  f.setWorldClock(505);

  let [habit]=f.memory.habits(base);
  assert.equal(habit.topic,'饭后阅读');
  assert.equal(habit.state,'candidate');
  assert.equal(habit.automatic,false);
  assert.equal(habit.decay.state,'current');
  assert.deepEqual(new Set(habit.applicability.contexts),new Set(['家中','庭院']));
  assert.deepEqual(habit.evidence.counter.map(e=>e.context),['旅途']);
  assert.deepEqual(habit.evidence.boundary.map(e=>e.context),['身体不适']);
  assert.deepEqual(habit.evidence.boundary[0].conditions.constraints,['fatigue']);
  assert.ok(habit.stopConditions.includes('explicit-withdrawal'));
  assert.doesNotMatch(JSON.stringify(habit),/eventId|receiptId|commitRef|personaId|permissionVersion/);
  const candidateRevision=habit.revision;

  f.setWorldClock(505+8*86400);
  assert.equal(f.memory.habits(base)[0].state,'decaying');
  f.setWorldClock(505+31*86400);
  assert.equal(f.memory.habits(base)[0].state,'inactive');
  const historyBefore=f.db.prepare('SELECT count(*) n FROM cognition_history').get().n;
  f.tx(()=>assert.equal(f.memory.stopHabit(base,habit.habitRef,'habit-stop-receipt'),true));
  f.tx(()=>assert.equal(f.memory.stopHabit(base,habit.habitRef,'habit-stop-receipt'),true));
  f.tx(()=>assert.equal(f.memory.stopHabit(base,habit.habitRef,'other-stop-receipt'),false));
  [habit]=f.memory.habits(base);
  assert.equal(habit.state,'stopped');
  assert.ok(habit.revision>candidateRevision);
  assert.equal(habit.automatic,false);
  assert.equal(f.db.prepare('SELECT count(*) n FROM cognition_history').get().n,historyBefore);
  const stoppedRevision=habit.revision;
  f.deliver('activity.ended',voluntary('饭后阅读','停用后新情境'),{occurredAt:505+31*86400});
  habit=f.memory.habits(base)[0];
  assert.equal(habit.state,'stopped');
  assert.equal(habit.revision,stoppedRevision);
  assert.ok(!habit.applicability.contexts.includes('停用后新情境'));
  assert.deepEqual({...f.db.prepare('SELECT state,receiptId FROM life_habit_controls').get()},
    {state:'stopped',receiptId:'habit-stop-receipt'});
  assert.equal(f.db.prepare('SELECT count(*) n FROM turns').get().n,0);
  assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='world_effects'").get().n,0);
});

test('G12 compatibility · suspended/resumed intents and active plans remain historical projections',t=>{
  const f=fixture(t);
  f.deliver('intent.changed',{status:'committed',operation:'suspend'});
  f.deliver('intent.changed',{status:'committed',operation:'resume'});
  f.deliver('plan.changed',{status:'active',goal:'继续阅读'});
  const rows=f.memory.context(base);
  assert.deepEqual(rows.map(r=>r.category),['plan','intent','intent']);
  assert.deepEqual(rows.map(r=>r.description),[
    {status:'active',goal:'继续阅读'}, {operation:'resume'}, {operation:'suspend'},
  ]);
  assert.ok(rows.every(r=>r.assertion.state==='historical'));
});

for (const mode of ['limited', 'counter', 'support'])
    test('G17 decay vs ' + mode, t => {
        const f = fixture(t, { worldClock: 500 });
        f.deliver('activity.ended', voluntary('topic', 'a'), { occurredAt: 100 });
        f.deliver('activity.ended', voluntary('topic', 'b'), { occurredAt: 200 });
        f.setWorldClock(31 * 86400);
        const state = () => f.memory.habits(base)[0].state;
        assert.equal(state(), 'inactive');
        f.deliver('activity.ended', voluntary('topic', 'c', mode === 'counter' ? 'cancelled' : 'completed', mode === 'limited' ? { alternatives: 0, constraints: ['fatigue'] } : {}), { occurredAt: 31 * 86400 });
        assert.equal(f.memory.recall(base,{query:'topic'}).memories[0].preference.state,state());
        if (mode !== 'support')
            assert.equal(state(), 'inactive');
        else
            assert.equal(state(), 'candidate');
    });

test('G17 evidence varies after nine more contexts', t => {
    const f = fixture(t, { worldClock: 1000 });
    for (const name of ['a', 'b'])
        f.deliver('activity.ended', voluntary('topic', name));
    f.deliver('activity.ended', voluntary('topic', 'a', 'cancelled'));
    assert.equal(f.memory.habits(base)[0].state, 'disputed');
    for (let i = 0; i < 9; i++)
        f.deliver('activity.ended', voluntary('topic', 'alternative' + i, 'cancelled'));
    const habit = f.memory.habits(base)[0], pref = f.memory.recall(base, { query: 'topic' }).memories[0].preference;
    assert.equal(habit.state, 'disputed');
    assert.equal(pref.state,habit.state);
    assert.ok(habit.evidence.counter.some(e=>e.context==='a'));
});
