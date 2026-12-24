import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {soulProvenance,portableTurn} from '../src/soul-provenance.mjs';
import {runtime} from '../src/runtime.mjs';
import {cognition} from '../src/cognition.mjs';
import {delivery} from '../src/delivery.mjs';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openUniverse} from '../src/universe.mjs';
import {card,world,sdk,create,tool} from './ab-fixture.mjs';

function fixture(t) {
  const blocked=new Set(),origins=new Map(),requests=[];
  let checking=false;
  function world(worldInstanceId,personaId,start) {
    const tick=start;
    let serial=0;
    const store=openStore({file:':memory:',projectId:'r16',worldInstanceId,clock:()=>100000000});
    t.after(store.close);
    const {db,tx}=store;
    const run=(q,...a)=>db.prepare(q).run(...a);
    const actors=runtime(store),map=new Map([[personaId,'traveller'],['stranger','other']]);
    const get=(q,...a)=>db.prepare(q).get(...a);
    for (const key of map.keys()) actors.register({personaId:key,profile:'test',tools:['recall']});
    const inputs=soulProvenance(db);
    const wakeId=actors.signal({personaId,sourceId:'life',contentRef:'initiative',deadline:100060000});
    assert.equal(actors.consume(wakeId).outcome,'queued');
    const c={...actors.claim(personaId),lifeV2:true};
    tx(()=>inputs.begin(c,{scene:{},plan:{},chatInbox:[],memoryCues:{}},{background:true,portableBackground:true}));
    const shared={...store,clock:()=>tick,person:actors.person,
      soulFor:key=>map.get(key),localFor:soul=>[...map].find(([,s])=>s===soul)?.[0],
      soulAuthority:r=>{
        requests.push(r);
        if (checking || r.soulId!=='traveller' || blocked.has(r.worldInstanceId) || blocked.has(`${r.category}:${r.sourceId}`)) return false;
        const source=origins.get(r.worldInstanceId);
        checking=true;
        try {
          return source.memory.permitsSoul(source.c.personaId,r.permissionVersion,r);
        } finally { checking=false; }
      }};
    const memory=cognition(shared);
    origins.set(worldInstanceId,{memory,c});
    const events=delivery({...shared,ingest:memory.ingest});
    const emit=(type,visible,ctx=c,streamId)=>{
      const eventId=`event-${++serial}`,receiptId=`receipt-${serial}`;
      tx(()=>events.publish({...ctx,eventId,receiptId,type,visible,streamId,schemaVersion:1,rootEventId:eventId,occurredAt:tick}));
      return {eventId,receiptId};
    };
    const drain=()=>assert.equal(events.cutoff(personaId,get('SELECT max(seq) n FROM facts').n),true);
    const move=(to,ctx)=>emit('presence.moved',{status:'committed',action:'move',from:'码头',to},ctx);
    const storeCog=(kind,subject,value)=>memory.remember(c,{operation:'store',kind,subject,value});
    return {db,tx,c,get,run,move,drain,memory,storeCog,tick};
  }
  const a=world('A','local',100000000),b=world('B','different',20);
  function packet(source,target,generation) {
    const common={soulId:'traveller',transferId:`transfer-${generation}`,generation,
      fromWorld:source.c.worldInstanceId,toWorld:target.c.worldInstanceId,sourceTick:source.tick,
      seq:source.get('SELECT coalesce(max(seq),0) n FROM facts').n};
    const origin={...common,personaId:source.c.personaId,tick:source.tick};
    const ctx={...common,personaId:target.c.personaId,tick:target.tick};
    const data=source.memory.soulSnapshot(origin);
    const stageOnly=()=>target.tx(()=>target.memory.stageSoul(ctx,data));
    const activate=()=>target.tx(()=>target.memory.activateSoul(ctx));
    return {stageOnly,activate};
  }
  return {a,b,blocked,packet,requests};
}

async function universe(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-provenance-'));
  let time=Date.UTC(2026,1,1);
  const steps=[],requests=[],outputs=[];
  const api=await openUniverse({folder:tmp.path,projectId:'test',automatic:false,clock:()=>time,
    options:{world,card,idleRhythm:'legacy30m',sdk:{...sdk,toolCallOutput(args){
      const event=sdk.toolCallOutput(args);outputs.push(JSON.parse(event.payload.output));return event;
    }},generate:async({wire,permit})=>{
      assert.ok(permit(Buffer.byteLength(wire)));
      requests.push(JSON.parse(wire));
      return {inputUnits:100,outputUnits:30,value:[steps.shift()??sdk.assistantText('')]};
    }}});
  t.after(async()=>{await api.close();tmp.remove();});
  async function req(op,w,body) {
    const headers={'content-type':'application/json'};
    if (w) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
    const res=await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,body:body && (op.endsWith('growth')?body:{requestId:randomUUID(),...body})});
    assert.equal(res.status,200,`${op}: ${res.body.error}`);return res.body;
  }
  function read(w,fn) {
    const db=new DatabaseSync(join(tmp.path,'worlds',w.worldInstanceId,'town.sqlite'),{readOnly:true});
    try {return fn(db);} finally {db.close();}
  }
  for (let i=0;i<2;i++) {
    await req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
    time+=100000;
  }
  const [a,b]=(await req('worlds')).worlds;
  await req('create',a,{...create('alice'),version:(await req('state',a)).version});
  const pulse=async(seconds=1)=>{time+=seconds*1000;await api.pulse();};
  const transfer=async(w,name)=>{
    const {candidates,target}=await req('world/transfer/preview',w);
    const {ref,generation,source}=candidates.find(p=>p.name===name);
    assert.equal((await req('world/transfer',w,{ref,generation,source,target})).stage,'DONE');
  };
  return {a,b,req,read,pulse,transfer,steps,requests,outputs};
}

const page=(b,patch={})=>b.memory.growthProjection({personaId:b.c.personaId,permissionVersion:1,origin:'A',tab:'profile',before:0,limit:20,...patch});
const empty={rows:[],nextBefore:null};

test('owner projection requires activation and current identity, strips references and rechecks origins',t=>{
  const {a,b,packet,blocked,requests}=fixture(t);
  assert.ok(portableTurn(a.db,a.c.turnId));
  assert.equal(a.storeCog('preference','口味','绿茶').status,'remembered');
  a.memory.recordCognition({personaId:'local',kind:'habit',subject:'旧档',value:'无证明'});
  const {eventId}=a.move('港口');a.drain();
  a.memory.recordCognition({personaId:'local',kind:'relation_fact',subject:'友人',value:'同行',sourceEventId:eventId});
  a.tx(()=>a.run(`INSERT INTO cognition_summaries VALUES('sum','A','local',1,'','sleep','散步','["港口"]',?,1,0)`,JSON.stringify([eventId])));
  const p=packet(a,b,2);p.stageOnly();assert.deepEqual(page(b),empty);p.activate();
  requests.length=0;
  const profile=page(b);
  assert.equal(profile.rows.length,2,JSON.stringify(profile));
  for (const row of profile.rows) assert.deepEqual(Object.keys(row),['kind','subject','value','salience','visibility','updatedAt']);
  assert.deepEqual(page(b,{tab:'relations'}).rows.map(r=>r.value),['同行']);
  assert.deepEqual(page(b,{tab:'growth'}),{rows:[{createdAt:1,summaryText:'散步',semanticTags:['港口']}],nextBefore:null});
  assert.ok(requests.length && requests.every(r=>r.purpose==='growth'));
  for (const patch of [{personaId:'stranger'},{permissionVersion:2},{origin:'B'},{origin:'C'},{before:-1},{limit:0},{tab:'history'}]) assert.deepEqual(page(b,patch),empty);
  blocked.add(`history:${eventId}`);
  assert.deepEqual(page(b,{tab:'relations'}),empty);assert.deepEqual(page(b,{tab:'growth'}),empty);
  blocked.clear();a.run(`UPDATE cognition_summaries SET summaryText='更新'`);
  assert.deepEqual(page(b,{tab:'growth'}),empty);
  blocked.add('A');assert.deepEqual(page(b).rows.map(r=>r.value),['绿茶']);
  b.run(`UPDATE cognition_soul SET independent=0 WHERE independent=1`);
  assert.deepEqual(page(b),empty);
  b.run(`UPDATE cognition_soul SET independent=1 WHERE category='cognition'`);
  assert.deepEqual(page(b).rows.map(r=>r.value),['绿茶']);
  b.run(`UPDATE cognition_soul SET body=json_set(body,'$.value','伪造') WHERE independent=1`);
  assert.deepEqual(page(b),empty);
});

test('bounded scan advances across revoked entries',t=>{
  const {a,b,packet,blocked,requests}=fixture(t);
  const {eventId}=a.move('港口');a.drain();
  for(let i=0;i<6;i++) a.memory.recordCognition({personaId:'local',kind:'fact',subject:`地方${i}`,value:`路标${i}`,sourceEventId:eventId});
  const p=packet(a,b,2);p.stageOnly();p.activate();
  blocked.add('A');requests.length=0;
  assert.deepEqual(page(b,{limit:2}),{rows:[],nextBefore:4});assert.equal(requests.length,4);
  blocked.clear();assert.equal(page(b,{limit:2,before:4}).rows.length,2);
});

test('autonomous I05 remember receipt creates a new portable grant and survives transfer',async t=>{
  const {a,b,req,read,pulse,transfer,steps,outputs,requests}=await universe(t);
  steps.push(tool('remember',{operation:'store',kind:'preference',subject:'self',value:'松子茶'}));
  await pulse(1801);
  assert.equal(outputs[0]?.status,'remembered');
  read(a,db=>assert.ok(db.prepare(`SELECT 1 FROM persona_cognitions p JOIN cognition_soul_grants g USING(cognitionId)
    JOIN soul_turn_inputs i USING(turnId) WHERE i.portable=1 AND p.value='松子茶'`).get()));
  await transfer(b,'alice');
  read(b,db=>assert.ok(db.prepare(`SELECT 1 FROM cognition_soul WHERE category='cognition' AND independent=1 AND json_extract(body,'$.value')='松子茶'`).get()));
  const calls=requests.length;
  const state=await req('state',b);
  const query={id:state.people.find(p=>p.name==='alice').id,tab:'profile',before:0,version:state.growthVersion};
  const {origins}=await req('growth',b,query);
  const result=await req('world/growth',b,{...query,ref:origins[0].ref,mode:'carried'});
  assert.match(JSON.stringify(result.groupedCognitions.preferences),/松子茶/);
  assert.equal(requests.length,calls);
});

test('clean sleep consolidation retains real evidence, closed or unproven projections fail closed',t=>{
  const {a,b,packet}=fixture(t);
  const {eventId}=a.move('山顶');a.drain();
  const scope=a.memory.sleepConsolidationPlan('local','sleep').scopes.find(r=>r.session==='');
  assert.equal(scope.portableInputs,true);
  a.memory.commitSleepConsolidation({...scope,summaryText:'登山',semanticTags:['山顶'],sourceEventIds:[eventId],
    crystallizedCognitions:[{kind:'trait',subject:'自己',value:'喜欢登山',salience:8}]});
  const p=packet(a,b,2);p.stageOnly();p.activate();
  assert.deepEqual(page(b).rows.map(r=>r.value),['喜欢登山']);
  assert.deepEqual(page(b,{tab:'growth'}).rows.map(r=>r.summaryText),['登山']);
  for (const [w,persona] of [[a,'local'],[b,'different']]) {
    w.run('UPDATE people SET enabled=0 WHERE personaId=?',persona);
    assert.deepEqual(page(b),empty);
    w.run('UPDATE people SET enabled=1 WHERE personaId=?',persona);
  }
  a.run('UPDATE inbox SET filtered=1 WHERE eventId=?',eventId);
  assert.deepEqual(page(b),empty);assert.deepEqual(page(b,{tab:'growth'}),empty);
  a.run('UPDATE inbox SET filtered=0 WHERE eventId=?',eventId);
  assert.equal(page(b).rows.length,1);
  b.run('UPDATE cognition_soul SET authority=NULL');
  assert.deepEqual(page(b),empty);assert.deepEqual(page(b,{tab:'growth'}),empty);
});
