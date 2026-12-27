import {townGrowth} from '../src/town-growth.mjs';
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
import {card,world,sdk,create,tool,settings} from './ab-fixture.mjs';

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
      const next=steps.shift() ?? sdk.assistantText('');
      return {inputUnits:100,outputUnits:30,value:[typeof next==='function'?next(outputs.at(-1)):next]};
    }}});
  t.after(async()=>{await api.close();tmp.remove();});
  async function req(op,w,body,status=200) {
    const headers={'content-type':'application/json'};
    if (w) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
    const res=await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,body:body && (op.endsWith('growth')?body:{requestId:randomUUID(),...body})});
    assert.equal(res.status,status,`${op}: ${res.body.error}`);return res.body;
  }
  function read(w,fn) {
    const db=new DatabaseSync(w ? join(tmp.path,'worlds',w.worldInstanceId,'town.sqlite') : join(tmp.path,'universe.sqlite'),{readOnly:true});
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
    assert.equal((await req('world/transfer',w,{confirmation:'administrative',ref,generation,source,target})).stage,'DONE');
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
  read(a,db=>{
    assert.ok(db.prepare(`SELECT 1 FROM native_calls n JOIN soul_turn_inputs i USING(turnId)
      WHERE n.state='returned' AND i.portable=1 AND n.receiptId IS NOT NULL`).get());
    assert.equal(db.prepare('SELECT count(*) n FROM persona_cognitions').get().n,0);
  });
  const record=()=>read(null,db=>db.prepare(`SELECT e.memoryId,g.independent,g.owner FROM memory_entries e
    JOIN memory_revisions r USING(soulId,memoryId,revision) JOIN memory_grants g USING(soulId,memoryId,revision)
    WHERE e.category='cognition' AND e.status='active' AND json_extract(r.body,'$.value')='松子茶'`).all());
  const before=record();
  assert.equal(before.length,1);
  assert.equal(before[0].independent,1);
  assert.equal(before[0].owner,1);
  await transfer(b,'alice');
  read(b,db=>assert.equal(db.prepare('SELECT count(*) n FROM cognition_soul').get().n,0));
  assert.deepEqual(record(),before);
  const calls=requests.length;
  const state=await req('state',b);
  const query={schemaVersion:2,id:state.people.find(p=>p.name==='alice').id,tab:'profile',cursor:null};
  const result=await req('growth',b,query);
  assert.match(JSON.stringify(result.items),/松子茶/);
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


test('R16-14 native recall and atomic revision in B update A’s single record, forgotten on return',async t=>{
  const {a,b,read,pulse,transfer,steps,outputs,requests}=await universe(t);
  const active=()=>read(null,db=>db.prepare(`SELECT e.memoryId,e.origin,e.revision,e.status,r.body FROM memory_entries e
    JOIN memory_revisions r USING(soulId,memoryId,revision) WHERE category='cognition' ORDER BY e.revision DESC`).all());
  steps.push(tool('remember',{operation:'store',kind:'preference',subject:'口味',value:'桂花茶'}));
  await pulse(1801);
  const [original]=active();
  assert.equal(original.origin,a.worldInstanceId);
  await transfer(b,'alice');
  const start=requests.length;
  steps.push(tool('recall',{query:'桂花茶',scope:'cognitions'}),
    result=>tool('remember',{items:[{operation:'revise',cognitionRef:result.memories[0].cognitionRef,value:'乌龙茶'},
      {operation:'store',kind:'fact',subject:'杯子',value:'青色'}]}),
    result=>tool('remember',{operation:'forget',cognitionRef:result.results[0].cognitionRef}));
  await pulse(1801);
  assert.match(requests[start].systemPrompt,/桂花茶/);
  assert.equal(outputs[1].memories[0].pastWorld,true);
  assert.deepEqual(outputs[2]?.results?.map(r=>r.status),['revised','remembered']);
  assert.equal(outputs[3]?.status,'forgotten');
  const [old,fact]=active();
  assert.equal(old.memoryId,original.memoryId);assert.equal(old.origin,original.origin);
  assert.equal(old.status,'forgotten');assert.equal(old.body,null);
  assert.equal(fact.origin,b.worldInstanceId);assert.equal(fact.status,'active');
  read(b,db=>{
    assert.equal(db.prepare(`SELECT count(*) n FROM native_calls WHERE state='returned' AND receiptId IS NOT NULL`).get().n,3);
    assert.equal(db.prepare(`SELECT count(*) n FROM memory_commands WHERE state!='committed'`).get().n,0);
  });
  await transfer(a,'alice');
  steps.push(tool('recall',{query:'乌龙茶',scope:'cognitions',depth:'deep'}));
  await pulse(1801);
  assert.equal(outputs.at(-1).status,'unknown');
  assert.deepEqual(active(),[old,fact]);
});

test('R16-14 I08 observation survives a move, I03 and I05 each adopt once, owner browsing never adopts',async t=>{
  const {a,b,read,req,pulse,transfer,steps,outputs,requests}=await universe(t);
  steps.push(tool('observe'));
  await pulse(1801);
  assert.equal(outputs[0].status,'observed');
  const place=outputs[0].place.name;
  await transfer(b,'alice');
  const event=read(a,db=>db.prepare(`SELECT h.eventId FROM cognition_history h JOIN inbox i USING(eventId,commitRef)
    WHERE h.source='perception.local' AND i.filtered=0`).get());
  const record=read(null,db=>db.prepare(`SELECT e.memoryId,r.body FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision)
    WHERE category='history' AND origin=? AND sourceId=?`).get(a.worldInstanceId,event.eventId));
  assert.equal(JSON.parse(record.body).description.place,place);
  assert.doesNotMatch(record.body,/itemRef|targetRef|destinationRef|actorRef/);
  const counts=()=>read(null,db=>db.prepare(`SELECT json_extract(body,'$.recallCount') n FROM memory_reinforcement WHERE memoryId=? ORDER BY rowid`)
    .all(record.memoryId).map(r=>r.n));
  assert.deepEqual(counts(),[]);
  const start=requests.length;
  steps.push(tool('recall',{query:place,scope:'personal'}));
  await pulse(1801);
  const view=JSON.parse(requests[start].systemPrompt.split('\n').at(-1));
  assert.ok(view.memoryCues.workingMemory.some(m=>m.pastWorld && m.what.includes(place)));
  assert.ok(outputs.at(-1).memories.some(m=>m.pastWorld && m.source==='perception.local' && m.description.place===place));
  assert.deepEqual(counts(),[1,2]);
  const state=await req('state',b);
  await req('growth',b,{schemaVersion:2,id:state.people.find(p=>p.name==='alice').id,tab:'growth',cursor:null});
  assert.deepEqual(counts(),[1,2]);
});

test('R16-14 ACTIVE sleep runs once through I04 and binds the summary and crystallization to the same evidence',async t=>{
  const {a,read,pulse,steps,outputs,requests}=await universe(t);
  steps.push(tool('observe'),tool('sleep',{duration:120}));
  await pulse(1801);
  assert.equal(outputs[1]?.status,'accepted');
  const before=requests.length;
  steps.push(sdk.assistantText(JSON.stringify({summary:'看过身边的景色后入睡',tags:['安静'],sourceRefs:['E01'],
    cognitions:[{kind:'trait',subject:'自己',value:'入睡前喜欢安静'}]})));
  await pulse(50);await pulse(5);
  assert.equal(requests.length,before+1);
  assert.deepEqual(requests.at(-1).tools,[]);
  read(a,db=>{
    assert.equal(db.prepare(`SELECT count(*) n FROM cognition_sleep_jobs WHERE status='completed' AND scopesCompleted=1`).get().n,1);
    assert.equal(db.prepare('SELECT count(*) n FROM cognition_summaries').get().n,0);
  });
  read(null,db=>{
    const rows=db.prepare(`SELECT e.category,s.dependsOn FROM memory_entries e JOIN memory_sources s USING(soulId,memoryId,revision)
      JOIN memory_entries h ON h.soulId=s.soulId AND h.memoryId=s.dependsOn
      WHERE e.category IN ('summary','cognition') AND h.category='history' AND e.status='active'`).all();
    const evidence=type=>rows.filter(r=>r.category===type).map(r=>r.dependsOn).sort();
    assert.ok(evidence('summary').length>0);
    assert.deepEqual(evidence('summary'),evidence('cognition'));
  });
});

test('R16-15 ACTIVE personal intention is self-only history in B, without a local plan or target',async t=>{
  const {a,b,read,pulse,transfer,steps,outputs,requests}=await universe(t);
  steps.push(tool('rememberIntent',{operation:'create',scope:'personal',text:'再去海边散步'}));
  await pulse(1801);
  assert.equal(outputs[0].status,'committed');
  const intent=read(a,db=>db.prepare('SELECT intentId FROM intentions').get());
  const goal=read(null,db=>db.prepare(`SELECT g.independent,g.self,g.owner,r.body FROM memory_entries e
    JOIN memory_revisions r USING(soulId,memoryId,revision) JOIN memory_grants g USING(soulId,memoryId,revision)
    WHERE e.category='goal' AND e.sourceId=?`).get(intent.intentId));
  assert.equal(goal.independent,1);assert.equal(goal.self,1);assert.equal(goal.owner,0);
  assert.equal(JSON.parse(goal.body).category,'intention');
  await transfer(b,'alice');
  const start=requests.length;
  await pulse(1801);
  const {plan}=JSON.parse(requests[start].systemPrompt.split('\n').at(-1));
  assert.ok(plan.goalHistory.some(g=>g.text==='再去海边散步' && g.pastWorld));
  assert.doesNotMatch(JSON.stringify(plan.goalHistory),/targetRef|intentRef|itemRef/);
  assert.equal(read(b,db=>db.prepare('SELECT count(*) n FROM intentions').get().n),0);
});

test('ACTIVE confirmed own moment is read-only on both timelines, even after management unlock and transfer',async t=>{
  const {a,b,req,read,pulse,transfer,steps,outputs}=await universe(t);
  const version=async w=>(await req('state',w)).version;
  await req('settings',a,{...settings('alice',{sharing:true}),version:await version(a)});
  steps.push(tool('compose',{text:'未发布草稿'}));
  await pulse(1801);
  assert.equal(outputs.at(-1)?.status,'draft');
  steps.push(tool('compose',{text:'今日海风'}),r=>tool('share',{contentRef:r.contentRef,purpose:'moments',audienceRef:r.targets[0].audienceRef}));
  await pulse(1801);
  assert.deepEqual(outputs.at(-1),{status:'confirmed',purpose:'moments'});
  for (const w of [a,b]) {
    if (w===b) await transfer(b,'alice');
    const state=await req('state',w),id=state.people[0].id;
    await req('growth-unlock',w,{version:state.version});
    const profile=await req('growth',w,{schemaVersion:2,id,tab:'profile',cursor:null});
    const {editRef}=profile.items.find(r=>r.editTarget?.kind==='persona_identity').editTarget;
    const command={version:state.version,personaId:id,editRef};
    await req('growth-edit',w,{...command,targetKind:'moment',text:'改写发布'},404);
    await req('growth-edit',w,{...command,targetKind:'exchange',userText:'改写来信',replyText:'改写回复'},404);
    for (const tab of ['memory','growth']) {
      const page=await req('growth',w,{schemaVersion:2,id,tab,cursor:null});
      const items=page.items.filter(r=>r.category==='moment');
      assert.deepEqual(items.map(r=>r.text),['今日海风']);
      assert.doesNotMatch(JSON.stringify(items),/"(?:contentRef|audience|receipt|editTarget|editRef|seq|turnId)":/);
    }
    if (w===b) {
      await req('growth-edit',w,{...command,targetKind:'persona_identity',name:'alice',address:'伙伴'});
      assert.equal((await req('state',w)).people[0].address,'伙伴');
    }
  }
  assert.equal(read(null,db=>db.prepare("SELECT count(*) n FROM memory_entries WHERE category='moment'").get().n),1);
});

test('ACTIVE one send with multiple read inputs registers once, requires matching receipt and same-turn reads',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(`CREATE TABLE town_sessions(id,persona,at);
    CREATE TABLE town_messages(seq,room,sender,at,receipt,replyTo,text);
    CREATE TABLE town_inputs(seq,turnId,persona,seenAt,status,permissionVersion,runtimeGeneration);
    CREATE TABLE town_readings(turnId,seq,at INTEGER);
    CREATE TABLE town_moments(seq,sender,at,content,receipt);
    CREATE TABLE town_drafts(content,author,turnId,body);
    CREATE TABLE town_tools(turnId,callId,receipt,result);
    CREATE TABLE native_calls(turnId,callId,receiptId,state);
    CREATE TABLE turns(turnId,personaId,wakeId,state,leaseId);
    CREATE TABLE stimuli(wakeId,personaId,permissionVersion,runtimeGeneration);
    INSERT INTO turns VALUES('t','alice','w','running','lease');
    INSERT INTO stimuli VALUES('w','alice',1,1);
    INSERT INTO town_sessions VALUES('private-room','alice',1);
    INSERT INTO town_messages VALUES(1,'private-room',NULL,1,'first',NULL,'来信甲'),
      (2,'private-room',NULL,2,'second',NULL,'来信乙'),(3,'private-room','alice',3,'sent',NULL,'回信正文');
    INSERT INTO town_inputs VALUES(1,'t','alice',2000,'completed',1,1),(2,'t','alice',2000,'completed',1,1);
    INSERT INTO town_readings VALUES('t',1,2100),('t',2,2200);
    INSERT INTO town_tools VALUES('t','call','sent','{"status":"sent","seq":3,"room":"private-room","at":3}');
    INSERT INTO native_calls VALUES('t','call','sent','returned');`);
  const writes=[];
  const growth=townGrowth({db,soulAccess:{personal:{put:(_,r)=>writes.push(r)}}});
  const finish=()=>growth.exchange({turnId:'t',personaId:'alice',permissionVersion:1,runtimeGeneration:1,leaseId:'lease'},{outcome:'silent'});
  finish();
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0],{category:'exchange',sourceId:'3',self:false,owner:true,
    body:{title:'私聊交流',text:'读过主人的来信，并在同一会话中发了消息。',source:'已读与发送回执'}});
  for (const sql of ["UPDATE town_readings SET turnId='other'",'UPDATE town_readings SET at=4000',
    "UPDATE native_calls SET state='pending'","UPDATE town_sessions SET persona='other'",
    "UPDATE town_tools SET result=json_set(result,'$.room','public')",'UPDATE town_messages SET replyTo=9 WHERE seq=3',
    'UPDATE stimuli SET permissionVersion=2','UPDATE town_messages SET at=4 WHERE seq=3']) {
    db.exec(`BEGIN;${sql}`);finish();db.exec('ROLLBACK');assert.equal(writes.length,1,sql);
  }
});

test('R17-19 · actual sleep merges synonymous beliefs and demotes a stale fact in the personal domain',async t=>{
  const {a,read,pulse,steps,outputs,requests}=await universe(t);
  const rows=()=>read(null,db=>db.prepare(`SELECT e.memoryId,e.revision,e.status,r.body FROM memory_entries e
    JOIN memory_revisions r USING(soulId,memoryId,revision) WHERE e.category='cognition'`).all());
  const values=['我爱喝桂花茶','我喜欢喝桂花茶','昨天刚泡好一壶茶'];
  steps.push(tool('remember',{items:values.map((value,i)=>({operation:'store',kind:i===2?'fact':'preference',
    subject:['self','self','昨日茶壶'][i],value}))}),tool('observe'),tool('sleep',{duration:120}));
  await pulse(1801);
  assert.equal(outputs.at(-1)?.status,'accepted');
  const before=rows(),start=requests.length;
  assert.equal(before.length,3);
  const ids=values.map(v=>before.find(r=>JSON.parse(r.body).value===v).memoryId);
  const input=()=>JSON.parse(requests[start].messages[0].payload.text);
  steps.push(()=>{
    const [keepRef,drop,cogRef]=values.map(v=>input().existingCognitions.find(r=>r.value===v).cogRef);
    return sdk.assistantText(JSON.stringify({summary:'入睡前看看四周',tags:['睡前'],sourceRefs:['E01'],
      merges:[{keepRef,dropRefs:[drop],equivalent:true,mergedValue:'我喜欢喝桂花茶',reason:'同一饮茶偏好'}],
      prunes:[{cogRef,action:'demote',reason:'昨日一次性状态'}]}));
  });
  await pulse(50);await pulse(5);
  assert.equal(requests.length,start+1);
  assert.deepEqual(requests[start].tools,[]);
  assert.equal(read(a,db=>db.prepare('SELECT status FROM cognition_sleep_jobs').get().status),'completed');
  const after=rows();
  assert.ok(input().events.every(e=>e.eventRef && !Object.hasOwn(e,'eventId')));
  assert.ok(ids.every(id=>!JSON.stringify(input()).includes(id)));
  assert.deepEqual(ids.map(id=>after.find(r=>r.memoryId===id)?.revision),[2,2,2]);
  const [kept,demoted]=[ids[0],ids[2]].map(id=>JSON.parse(after.find(r=>r.memoryId===id).body));
  assert.equal(kept.value,values[1]);
  assert.ok(demoted.salience<JSON.parse(before.find(r=>r.memoryId===ids[2]).body).salience);
  steps.push(tool('recall',{query:'桂花茶',scope:'cognitions'}));
  await pulse(1801);
  assert.equal(outputs.at(-1).status,'recalled');
  assert.deepEqual(outputs.at(-1).memories.map(m=>m.value),[values[1]]);
});

for (const [label,bad] of [
  ['unknown nested key',{cognitions:[{kind:'fact',subject:'天气',value:'晴',memoryId:'outside'}]}],
  ['cross-scope event',{updates:[{cogRef:'C01',action:'reinforce',sourceRefs:['H01']}]}],
  ['unseen anchor',{replayEventIds:['E01']}],
]) test(`R17-19 · reject the entire sleep proposal: ${label}`,async t=>{
  const {a,read,pulse,steps,requests}=await universe(t);
  steps.push(tool('remember',{operation:'store',kind:'fact',subject:'茶具',value:'青瓷杯'}),tool('sleep',{duration:120}));
  await pulse(1801);
  const start=requests.length;
  steps.push(sdk.assistantText(JSON.stringify({summary:'不可部分提交',tags:[],sourceRefs:['E01'],coveredRefs:['E01'],...bad})));
  await pulse(50);await pulse(5);
  assert.equal(requests.length,start+1);
  assert.equal(read(a,db=>db.prepare('SELECT reason FROM cognition_sleep_jobs').get().reason),'INVALID_OUTPUT');
  assert.equal(read(null,db=>db.prepare("SELECT count(*) n FROM memory_entries WHERE category='summary'").get().n),0);
});

test('R17-19 · keep-only sleep has one gated result, no summary or assertion and no repeat',async t=>{
  const {a,read,pulse,steps,requests}=await universe(t);
  steps.push(tool('observe'),tool('sleep',{duration:120}));await pulse(1801);
  const start=requests.length;
  steps.push(sdk.assistantText(JSON.stringify({coveredRefs:['E01']})));
  await pulse(50);await pulse(1);await pulse(1);
  assert.equal(requests.length,start+1);
  assert.equal(read(a,db=>db.prepare('SELECT status FROM cognition_sleep_jobs').get().status),'completed');
  read(null,db=>{
    assert.equal(db.prepare("SELECT count(*) n FROM memory_entries WHERE category IN ('summary','cognition')").get().n,0);
    const receipts=db.prepare('SELECT commitRef FROM memory_receipts WHERE json_valid(commitRef)').all()
      .map(r=>JSON.parse(r.commitRef).result).filter(Boolean);
    assert.equal(receipts.length,1);assert.equal(receipts[0].coveredCount,1);
    assert.equal(receipts[0].summaryId,null);assert.equal(receipts[0].crystallizedCount,0);
    assert.equal(db.prepare("SELECT count(*) n FROM memory_reinforcement WHERE json_extract(body,'$.consolidatedAt') IS NOT NULL").get().n,1);
  });
});
