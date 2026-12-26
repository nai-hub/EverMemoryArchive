// R17-07/08: synthetic personal.list passage evidence, real I03/I06,
// personal command journal, adoption and reinforcement. No real transfers.
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {runtime,digest} from '../src/runtime.mjs';
import {personalMemory} from '../src/soul-memory.mjs';
import {soulProvenance} from '../src/soul-provenance.mjs';
import {cognition} from '../src/cognition.mjs';
import {createGate,fixturePolicy} from '../src/gate.mjs';

const day=86400,now=Date.UTC(2026,3,1)/1000;
function fixture(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'r17-passage-'));
  const open=worldInstanceId=>openStore({file:':memory:',worldInstanceId,projectId:'test',clock:()=>now*1000});
  const registry=open('registry'),local=open('bay'),{db}=registry;
  t.after(()=>{local.close();registry.close();tmp.remove();});
  const actors=runtime(local);
  createGate({...local,policy:fixturePolicy,authorize:()=>false});
  actors.register({personaId:'a',profile:'小雨',tools:['recall']});
  db.exec("CREATE TABLE soul_registry(soulId TEXT PRIMARY KEY); INSERT INTO soul_registry VALUES ('a')");
  const domain=personalMemory({store:registry,folder:tmp.path,create:true});
  registry.tx(()=>domain.birth('a','bay','a',1));
  const port=domain.world('bay',p=>p.generation===1,id=>id);
  port.bind(local.db,()=>now);
  local.db.exec(`CREATE TABLE town_presence(personaId,soulId,generation,state);
    INSERT INTO town_presence VALUES('a','a',1,'PRESENT');
    CREATE TABLE native_calls(turnId,callId,digest,attemptId,state,PRIMARY KEY(turnId,callId));`);
  const provenance=soulProvenance(local.db);
  const wake=actors.signal({personaId:'a',sourceId:'opportunity',contentRef:'initiative',deadline:now*1000+60000});
  actors.confirm(actors.consume(wake));
  const c={...actors.claim('a'),attemptId:'synthetic'};
  local.tx(()=>provenance.begin(c,{scene:{},plan:{},chatInbox:[],memoryCues:{}},{background:true,portableBackground:true}));
  const tx=fn=>port.transaction(local,fn);
  const views=new Map();
  // The small fixture supplies a superset of lexical candidates: JS must
  // recheck only the projected fields, never a transfer ID or the raw body.
  function list(ctx,category,options) {
    if(category!=='history') return port.list(ctx,category,options);
    return port.list(ctx,category,{...options,tokens:[]}).map(r=>{
      const {description,pastWorld=false,...fields}=views.get(r.sourceId)??{};
      Object.assign(r.body,fields);
      Object.assign(r.body.description,description);
      return {...r,pastWorld};
    });
  }
  const memory=cognition({...local,tx,person:actors.person,clock:()=>now,personal:{...port,list}});
  const passage=(eventId,source,ageSeconds,description,pastWorld=false,self=true)=>{
    views.set(eventId,{description,pastWorld,ageSeconds,elapsedSeconds:ageSeconds});
    tx(()=>memory.ingest({personaId:'a',permissionVersion:1,eventId,source,occurredAt:now,commitRef:`commit-${eventId}`,
      description:{self,name:'小雨',place:'码头',visit:'伪造',worldName:'伪造',transferId:'管理单'}}));
  };
  const history=(sourceId,source,description,ageSeconds,importance=0.5,occurredAt=now)=>{
    views.set(sourceId,{ageSeconds,elapsedSeconds:ageSeconds,pastWorld:occurredAt!==now});
    tx(()=>port.put(c,{category:'history',sourceId,independent:true,body:{source,description,importance,occurredAt,
      category:source==='perception.local'?'direct':'activity',version:1}}));
  };
  const emerge=(query='',context=c)=>memory.emerge(context,query,{isInitiative:true,bionicMemory:true,promptCompact:true,focalText:query});
  const recall=(query,depth='deep')=>memory.recall(c,{query,depth,scope:'personal'}).memories;
  const call=query=>tx(()=>{
    const args={query},callId='request';
    local.db.prepare("INSERT INTO native_calls VALUES(?,?,?,?,'pending')").run(c.turnId,callId,digest(['recall',args]),c.attemptId);
    const result=memory.recall({...c,callId},args);
    local.db.prepare("UPDATE native_calls SET state='returned' WHERE callId=?").run(callId);
    assert.deepEqual(memory.recall({...c,callId},args).memories,[]);
    return result.memories;
  });
  const reinforced=()=>db.prepare(`SELECT sourceId FROM memory_reinforcement JOIN memory_entries USING(soulId,memoryId)
    ORDER BY sourceId`).all().map(r=>r.sourceId);
  const adopted=()=>local.db.prepare('SELECT sourceId FROM soul_turn_sources ORDER BY sourceId').all().map(r=>r.sourceId);
  const wish=value=>tx(()=>port.put(c,{category:'cognition',sourceId:'wish',independent:true,
    body:{kind:'wish',subject:'画展',value,visibility:'personal',salience:0.9,createdAt:now*1000}}));
  return {c,local,passage,history,wish,views,emerge,recall,call,reinforced,adopted,raw:()=>port.list(c,'history'),
    adopt:memoryCues=>tx(()=>memory.adopt(c,{memoryCues}))};
}

const arrived='resident.arrived',departed='resident.departed';
const home={worldName:'云港',visit:'再次回到'};
const seen=place=>({status:'observed',place});

test('R17-07 · only projected evidence distinguishes first, return, unknown and a same-name witness',t=>{
  const f=fixture(t);
  f.passage('first',arrived,510,{worldName:'石城',visit:'首次来到'},true);
  f.passage('left',departed,390,{worldName:'石城'},true);
  f.passage('back',arrived,270,home);
  f.passage('unknown',arrived,150,{worldName:'松岛'});
  f.passage('witness',arrived,30,{},false,false);
  const raw=f.raw();
  for(const r of raw) assert.deepEqual(Object.keys(r.body.description).sort(),['name','place','self']);
  const view=f.emerge('云港');
  const lines=view.workingMemory.map(m=>m.what);
  assert.match(lines[0],/^小雨.*抵达.*码头/);
  assert.match(lines[1],/^我抵达.*松岛/);
  assert.match(lines[2],/^我再次回到.*云港/);
  assert.match(lines[3],/^我.*离开.*石城/);
  assert.match(lines[4],/^我首次来到.*石城/);
  assert.equal(view.workingMemory[3].pastWorld,true);
  assert.equal(view.workingMemory[2].priv,true);
  const [witness,unknown]=f.recall('码头');
  assert.deepEqual(witness.description,{self:false,name:'小雨',place:'码头'});
  assert.deepEqual(unknown.description,{self:true,name:'小雨',place:'码头',worldName:'松岛'});
  assert.deepEqual(view.relevantMemories,[]);
  assert.doesNotMatch(JSON.stringify(view),/重逢|兴奋|回家|管理单|伪造|transferId/);
  assert.deepEqual(f.raw(),raw);
  assert.deepEqual(f.reinforced(),[]);
});

test('R17-07 · active lexical checks follow world, direction and verified visit, including a later return',t=>{
  const f=fixture(t);
  f.passage('first',arrived,4*day,{worldName:'云港',visit:'首次来到'});
  f.passage('left',departed,3*day,{worldName:'云港'});
  f.passage('back',arrived,2*day,home);
  f.passage('again',arrived,day,{worldName:'石城',visit:'再次回到'},true);
  f.passage('unknown',arrived,120,{worldName:'松岛'});
  const names=query=>f.recall(query).map(r=>r.description.worldName);
  assert.deepEqual(names('云港'),['云港','云港','云港']);
  assert.deepEqual(names('归来'),['石城','云港']);
  assert.deepEqual(names('重返 云港'),['云港']);
  assert.deepEqual(names('重返云港'),['云港']);
  assert.deepEqual(names('云港归来'),['云港']);
  assert.deepEqual(names('初访'),['云港']);
  assert.deepEqual(names('最早 归来'),['云港']);
  assert.deepEqual(names('离开'),['云港']);
  assert.deepEqual(names('抵达'),['松岛','石城','云港','云港']);
  assert.deepEqual(names('管理单'),[]);
  assert.deepEqual(f.reinforced(),[]);
  assert.deepEqual(f.call('云港 归来').map(m=>m.description),[{self:true,name:'小雨',place:'码头',...home}]);
  assert.deepEqual(f.adopted(),['back']);
  assert.deepEqual(f.reinforced(),['back']);
});

test('R17-08 · one ordinary window and decay curve, no automatic emotion, priority or wake',t=>{
  const f=fixture(t);
  f.passage('return',arrived,60,home);
  f.history('ordinary','perception.local',seen('青石桥'),30);
  assert.equal(f.raw().find(r=>r.sourceId==='return').body.importance,0.5);
  assert.deepEqual(f.emerge('',{...f.c,runtimeGeneration:2}).workingMemory,[]);
  const first=f.emerge();
  assert.match(first.workingMemory[0].what,/石桥/);
  assert.match(first.workingMemory[1].what,/再次回到.*云港/);
  assert.equal(first.moodResidue,undefined);
  for(const age of [2*day+1,8*day,16*day]) {
    for(const row of f.views.values()) Object.assign(row,{ageSeconds:age,elapsedSeconds:age});
    assert.deepEqual(f.emerge().workingMemory,[]);
    assert.deepEqual(f.emerge().relevantMemories,[]);
    for(const clue of ['云港 归来','青石桥']) {
      const matches=f.emerge(clue).relevantMemories;
      assert.equal(matches.length,age===16*day?0:1,clue);
      assert.equal(matches[0]?.clarity,age===8*day?'fuzzy':undefined);
      if(matches.length && clue.includes('云港')) assert.match(matches[0].what,/再次回到.*云港/);
    }
  }
  assert.deepEqual(f.recall('归来','surface'),[]);
  assert.equal(f.recall('归来')[0].clarity,'fuzzy_recalled');
  assert.deepEqual(f.adopted(),[]);
  assert.deepEqual(f.reinforced(),[]);
  assert.equal(f.local.db.prepare('SELECT count(*) n FROM stimuli').get().n,1);
  assert.equal(f.local.db.prepare('SELECT count(*) n FROM gate_attempt').get().n,0);
});

test('R17-08 · stronger ordinary evidence can win; only actual I03 choices reinforce once',t=>{
  const f=fixture(t);
  f.passage('unselected',arrived,3*day,home);
  for(let i=0;i<6;i++) f.history(`ordinary${i}`,'perception.local',seen(`云港画展${i}`),4*day,0.8);
  assert.equal(f.emerge('云港').moodResidue,undefined);
  f.wish('想再看看画展');
  const view=f.emerge('云港');
  assert.deepEqual(view.moodResidue,['心头惦记：想再看看画展']);
  assert.equal(view.relevantMemories.length,6);
  assert.ok(view.relevantMemories.every(m=>m.what.includes('画展')));
  assert.deepEqual(f.reinforced(),[]);
  f.adopt(view);f.adopt(view);
  const ids=Array.from({length:6},(_,i)=>`ordinary${i}`);
  assert.deepEqual(f.reinforced(),ids);
  assert.deepEqual(f.adopted(),[...ids,'wish']);
});

test('R17-08 · setback residue uses personal time across inverted clocks and adopts only shown representatives',t=>{
  const f=fixture(t);
  f.passage('back',arrived,2,home);
  for(let i=0;i<7;i++) f.history(`near${i}`,'perception.local',seen('石桥'),10+i);
  const blocked=action=>({action,status:'paused',reasonCode:'TOO_DARK'});
  f.history('recent','activity.paused',blocked('read'),3600,0.5,now-30*day);
  f.history('duplicate','activity.paused',blocked('read'),7200,0.5,now-30*day);
  f.history('old','activity.paused',blocked('cook'),7*3600,0.5,now+30*day);
  const view=f.emerge('归来');
  assert.equal(view.workingMemory.length,8);
  assert.deepEqual(view.relevantMemories,[]);
  assert.equal(view.moodResidue?.length,1);
  assert.match(view.moodResidue[0],/近期受阻.*read/);
  f.adopt(view);f.adopt(view);
  const ids=['back',...Array.from({length:7},(_,i)=>`near${i}`),'recent'];
  assert.deepEqual(f.adopted(),ids);
  assert.deepEqual(f.reinforced(),ids);
});
