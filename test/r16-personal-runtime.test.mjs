// R16-14/17. The personal port is simulated here. The local turn, lease,
// native pending key, projection logic and sleep job ledger are real.
import assert from 'node:assert/strict';
import test from 'node:test';
import {openStore} from '../src/store.mjs';
import {runtime,digest} from '../src/runtime.mjs';
import {cognition,personalDescription} from '../src/cognition.mjs';
import {soulProvenance} from '../src/soul-provenance.mjs';

function fixture(t) {
  const store=openStore({file:':memory:',worldInstanceId:'B',projectId:'test',clock:()=>100000});
  t.after(store.close);
  const {db,tx}=store,actors=runtime(store),personaId='alice';
  actors.register({personaId,profile:'test',tools:['recall']});
  const inputs=soulProvenance(db);
  const wakeId=actors.signal({personaId,sourceId:'life',contentRef:'initiative',deadline:160000});
  actors.confirm(actors.consume(wakeId));
  const c={...actors.claim(personaId),attemptId:'attempt'};
  tx(()=>inputs.begin(c,{scene:{},plan:{},chatInbox:[],memoryCues:{}},{background:true,portableBackground:true}));
  db.exec(`CREATE TABLE world_seed(ref_key TEXT);INSERT INTO world_seed VALUES('synthetic');
    CREATE TABLE native_calls(turnId TEXT,callId TEXT,digest TEXT,attemptId TEXT,state TEXT,PRIMARY KEY(turnId,callId));`);
  const records=new Map(),writes=[],adoptions=new Set();
  let serial=0;
  const personal={
    list(ctx,category,{limit=128}={}) {
      assert.equal(ctx.personaId,personaId);
      return [...records.values()].filter(r=>r.category===category && r.body && (!r.session || r.session===ctx.sessionId) &&
        (!ctx.public || r.public) && (!r.pastWorld || r.independent)).slice(0,limit);
    },
    put(ctx,x) {
      assert.ok(db.isTransaction);
      const origin=x.origin ?? 'B',memoryId=x.memoryId ?? digest([origin,x.category,x.sourceId]);
      const old=records.get(memoryId);
      assert.equal(x.expectedRevision ?? 0,old?.revision ?? 0);
      const revision=(old?.revision ?? 0)+1;
      records.set(memoryId,{...x,memoryId,revision,origin,pastWorld:origin!=='B'});
      writes.push(x);
      return {memoryId,revision};
    },
    reinforce(ctx,row,patch,mode) {
      assert.ok(db.isTransaction);
      const key=digest([ctx.turnId ?? ctx.sleepActivityId,ctx.callId ?? mode,row.memoryId]);
      if (adoptions.has(key)) return;
      adoptions.add(key);
      Object.assign(row.body,patch);
    },
  };
  const memory=cognition({...store,person:actors.person,clock:()=>200,personal,
    soulFor:local=>`soul-${local}`,localFor:soul=>soul?.replace(/^soul-/,''),relationPeer:()=> 'bob'});
  function call(name,args,patch={}) {
    const callId=`call-${++serial}`;
    return tx(()=>{
      db.prepare('INSERT INTO native_calls VALUES(?,?,?,?,?)').run(c.turnId,callId,digest([name,args]),c.attemptId,'pending');
      return memory[name]({...c,callId,...patch},args);
    });
  }
  function seed(sourceId,to,extra={}) {
    const row={category:'history',origin:'A',memoryId:digest(['A',sourceId]),sourceId,revision:1,pastWorld:true,independent:true,
      body:{source:'presence.moved',category:'action',description:{action:'move',from:'河边',to},occurredAt:900,learnedAt:1,
        ageSeconds:30,elapsedSeconds:30,importance:0.8,recallCount:0,version:1,reachability:'vivid'},...extra};
    records.set(row.memoryId,row);
    return row;
  }
  return {db,tx,c,records,memory,writes,adoptions,call,seed};
}

test('ACTIVE I03 and native recall use only authorized history, and reinforce only the adopted selection',t=>{
  const {memory,c,seed,call,tx,adoptions}=fixture(t);
  const row=seed('event','松林渡口');
  seed('other','私人暗号',{session:'private',origin:'B',pastWorld:false,independent:false});
  seed('denied','失效暗号',{independent:false});
  const privateCtx={...c,sessionId:'private',bindingVersion:1};
  assert.match(JSON.stringify(memory.context(privateCtx)),/松林渡口/);
  assert.match(JSON.stringify(memory.context(privateCtx)),/私人暗号/);
  assert.doesNotMatch(JSON.stringify(memory.context(c)),/暗号/);
  assert.deepEqual(memory.context({...c,room:'public'}),[]);
  const memoryCues=memory.emerge(c,'松林渡口',{bionicMemory:true,promptCompact:true});
  assert.match(JSON.stringify(memoryCues),/松林渡口/);
  assert.equal(adoptions.size,0);
  tx(()=>{memory.adopt(c,{memoryCues});memory.adopt(c,{memoryCues});});
  assert.equal(row.body.recallCount,1);
  const result=call('recall',{query:'松林渡口'});
  assert.equal(result.memories.length,1);
  assert.equal(result.memories[0].pastWorld,true);
  assert.equal(row.body.recallCount,2);
  assert.equal(call('recall',{query:'松林渡口'},{leaseId:'stale'}).status,'unknown');
  assert.equal(call('recall',{query:'暗号'}).status,'unknown');
  assert.equal(row.body.recallCount,2);
  assert.deepEqual(personalDescription({actors:[{name:'同伴',targetRef:'no'}],text:'private',targetRef:'no'},'perception.local'),{actors:[{name:'同伴'}]});
});

test('ACTIVE remember prevalidates the whole batch, fences stale leases and revisions and forgets the original id',t=>{
  const {memory,c,seed,call,db,writes,records}=fixture(t);
  const row=seed('cog','',{category:'cognition',owner:true,body:{kind:'preference',subject:'口味',value:'松子茶',visibility:'personal',salience:0.8}});
  const ref=call('recall',{scope:'cognitions',query:'松子茶'}).memories[0].cognitionRef;
  const revise={operation:'revise',cognitionRef:ref,value:'杏仁茶'};
  const store={operation:'store',kind:'fact',subject:'车站',value:'河边'};
  for (const items of [[],[store,{...store,soulId:'another'}],[revise,revise],Array(5).fill(store)]) {
    assert.equal(call('remember',{items}).status,'rejected');
  }
  assert.equal(call('remember',store,{leaseId:'bad'}).status,'rejected');
  assert.equal(memory.remember(c,store).status,'rejected');
  assert.equal(writes.length,0);
  const batch=call('remember',{items:[revise,store]});
  assert.equal(batch.count,2);
  assert.equal(records.get(row.memoryId).body.value,'杏仁茶');
  assert.equal(call('remember',revise).status,'rejected');
  assert.equal(call('remember',{operation:'forget',cognitionRef:batch.results[0].cognitionRef}).status,'forgotten');
  assert.equal(records.get(row.memoryId).body,null);
  assert.equal(call('recall',{query:'杏仁茶',depth:'deep'}).status,'unknown');
  assert.equal(db.prepare('SELECT count(*) n FROM persona_cognitions').get().n,0);
});

test('ACTIVE sleep rechecks omitted inputs, links the entire prompt and never charges a second job',t=>{
  const {memory,c,seed,writes,db}=fixture(t);
  const first=seed('one','松林渡口');
  const other=seed('two','雨中候船',{independent:false,pastWorld:false,origin:'B'});
  seed('private','私聊暗号',{session:'private',origin:'B',pastWorld:false});
  const plan=()=>memory.sleepConsolidationPlan(c.personaId,'sleep');
  const result=scope=>memory.commitSleepConsolidation({...scope,summaryText:'等船',semanticTags:['渡口'],sourceEventIds:[first.memoryId],
    crystallizedCognitions:[{kind:'trait',subject:'自己',value:'喜欢乘船'}]});
  const [scope]=plan().scopes;
  assert.doesNotMatch(JSON.stringify(scope),/私聊暗号/);
  other.revision++;
  assert.throws(()=>result(scope),/STALE_VERSION/);
  assert.equal(writes.length,0);
  assert.equal(result(plan().scopes[0]).crystallizedCount,1);
  for (const write of writes) {
    assert.equal(write.independent,false);
    assert.ok(write.sources.some(s=>s.origin==='B' && s.sourceId==='two'));
    assert.ok(write.sources.some(s=>s.origin==='A' && s.sourceId==='one'));
  }
  assert.equal(first.body.recallCount,0);
  assert.equal(plan(),null);
  assert.equal(db.prepare('SELECT count(*) n FROM cognition_summaries').get().n,0);
});

test('ACTIVE sleep links only authorized endpoints and revoked links stop spreading',t=>{
  const {memory,c,seed,call,records}=fixture(t);
  const first=seed('one','紫藤桥');
  const prior=seed('old','梅花山');
  prior.body.consolidatedAt=1;
  const [scope]=memory.sleepConsolidationPlan(c.personaId,'sleep').scopes;
  const request={...scope,summaryText:'春游',semanticTags:[],sourceEventIds:[first.memoryId]};
  const link={fromRef:'E01',toRef:'H01',weight:0.8};
  assert.throws(()=>memory.commitSleepConsolidation({...request,associations:[link,{fromRef:'E01',toRef:'missing',weight:1}]}),/STALE_VERSION/);
  assert.equal([...records.values()].some(r=>r.category==='summary'),false);
  const receipt=memory.commitSleepConsolidation({...request,associations:[link]});
  assert.equal(receipt.associatedCount,1);
  assert.equal(call('recall',{query:'紫藤桥'}).associatedMemories[0].description.to,'梅花山');
  assert.equal(prior.body.recallCount,1);
  const summary=[...records.values()].find(r=>r.category==='summary');
  records.delete(summary.memoryId);
  assert.equal(call('recall',{query:'紫藤桥'}).associatedMemories,undefined);
  assert.equal(prior.body.recallCount,1);
});

test('ACTIVE habits require distinct settings and retain withdrawal without deleting evidence',t=>{
  const {memory,c,seed,tx}=fixture(t);
  const add=(id,context)=>{
    const row=seed(id,'岸边');
    Object.assign(row.body.description,{choice:'support',topic:'散步',context});
  };
  add('one','清晨');add('two','清晨');
  assert.deepEqual(memory.habits(c),[]);
  add('three','傍晚');
  const [habit]=memory.habits(c);
  assert.equal(habit.state,'candidate');
  tx(()=>assert.ok(memory.stopHabit(c,habit.habitRef,'stop')));
  assert.equal(memory.habits(c)[0].state,'stopped');
  assert.equal(memory.habits(c)[0].evidence.support.length,2);
  assert.deepEqual(memory.cognitions(c),[]);
});

test('ACTIVE directional impressions require a locally perceived peer and the same soul, never just a name',t=>{
  const {db,tx,memory,seed,c}=fixture(t);
  const row=seed('past-relation','',{category:'relation',body:{peerSoul:'soul-bob',version:1,source:'social.spoken',
    eventId:'past',evidenceId:'prior',dimension:'warmth',polarity:'positive',interpretation:'以前一起散步',occurredAt:50}});
  assert.deepEqual(memory.soulRelations(c),[]);
  db.exec('CREATE TABLE social_event_peers(eventId TEXT,personaId TEXT,peerId TEXT)');
  tx(()=>{
    memory.ingest({personaId:'alice',permissionVersion:1,eventId:'now',commitRef:'ref',source:'social.spoken',occurredAt:150,
      description:{status:'heard',speaker:'朋友',text:'原话不携带',place:'海边',directed:true,muffled:false}});
    db.prepare('INSERT INTO social_event_peers VALUES(?,?,?)').run('now','alice','bob');
  });
  assert.equal(memory.relationView(c,'bob').evidence[0].interpretation,'以前一起散步');
  assert.deepEqual(memory.soulRelations(c,'eve'),[]);
  row.body.peerSoul='soul-eve';
  assert.deepEqual(memory.soulRelations(c),[]);
});

test('ACTIVE self-only notebook sources cap owner visibility through recall, review and sleep',t=>{
  const {seed,call,c,tx,memory,writes,db}=fixture(t);
  const note=seed('note','',{category:'note',owner:false,body:{noteRef:'n',audience:'self',kind:'diary',title:'心事',text:'紫藤记号'}});
  const result=call('recall',{query:'紫藤记号',scope:'notes'});
  assert.equal(result.memories[0].shareable,false);
  assert.equal(call('remember',{operation:'store',kind:'preference',subject:'花',value:'紫藤记号'}).status,'remembered');
  assert.equal(writes[0].owner,false);assert.equal(writes[0].ownerProof,false);
  assert.equal(writes[0].sources?.length??0,0);
  assert.equal(db.prepare('SELECT sourceId FROM soul_turn_sources WHERE turnId=?').get(c.turnId).sourceId,note.sourceId);
  const event=seed('event','散步');
  const [scope]=memory.sleepConsolidationPlan(c.personaId,'sleep').scopes;
  memory.commitSleepConsolidation({...scope,summaryText:'紫藤记号',semanticTags:[],sourceEventIds:[event.memoryId],
    crystallizedCognitions:[{kind:'trait',subject:'自己',value:'喜爱紫藤'}]});
  assert.equal(writes.length,3);
  assert.ok(writes.every(r=>!r.owner && !r.ownerProof));
  assert.throws(()=>tx(()=>memory.notebookInputs(c,{status:'notes',entries:[{noteRef:'missing'}]})),/STALE_VERSION/);
});

async function active(t) {
  const {universeFixture}=await import('./r16-universe-fixture.mjs');
  const {sdk,tool}=await import('./ab-fixture.mjs');
  const steps=[],outputs=[];
  const f=await universeFixture(t,{idleRhythm:'legacy30m',sdk:{...sdk,toolCallOutput(args){
    const out=sdk.toolCallOutput(args);outputs.push(JSON.parse(out.payload.output));return out;
  }},generate:async({wire,permit})=>{
    assert.ok(permit(Buffer.byteLength(wire)));
    const step=steps.shift();
    const value=typeof step==='function'?await step(outputs.at(-1)):step ?? sdk.assistantText('');
    return {inputUnits:100,outputUnits:30,value:[value]};
  }});
  await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [w]=await f.list();await f.add(w,'alice');
  const profile=async()=>f.req('growth',(await f.list())[0],{id:'alice',schemaVersion:2,tab:'profile',cursor:null});
  const store=(subject,value)=>tool('remember',{operation:'store',kind:'preference',subject,value});
  const rows=()=>f.read(null,`SELECT e.memoryId,e.tick,e.causal,e.revision,g.owner,r.body FROM memory_entries e
    JOIN memory_revisions r USING(soulId,memoryId,revision) JOIN memory_grants g USING(soulId,memoryId,revision)
    WHERE e.category='cognition' AND e.status='active' ORDER BY e.memoryId`);
  return {...f,steps,outputs,w,profile,store,rows,tool};
}

// A pre-upgrade edge is authoritative even when its meaning cannot be reconstructed.
async function withInheritedDependency(t) {
  const f=await active(t),{steps,pulse,store}=f;
  steps.push(store('茶杯','白瓷杯'));await pulse(1801);
  steps.push(store('杯垫','青木垫'));await pulse(1801);
  await f.edit(null,`INSERT INTO memory_sources SELECT b.soulId,b.memoryId,b.revision,a.memoryId
    FROM memory_entries a JOIN memory_entries b USING(soulId)
    WHERE a.category='cognition' AND b.category='cognition' AND a.rowid<b.rowid`);
  return f;
}

test('ACTIVE dependent revisions reject before any command, barrier or partial change',async t=>{
  const {steps,outputs,w,read,pulse,rows,tool}=await withInheritedDependency(t);
  const before=rows();assert.equal(before.length,2);
  assert.equal(read(null,'SELECT count(*) n FROM memory_sources WHERE memoryId IN (?,?) AND dependsOn IN (?,?)',
    ...before.map(r=>r.memoryId),...before.map(r=>r.memoryId))[0].n,1);
  let first;
  steps.push(tool('recall',{query:'白瓷杯',scope:'cognitions'}),r=>{
    first=r.memories[0].cognitionRef;return tool('recall',{query:'青木垫',scope:'cognitions'});
  },r=>tool('remember',{items:[{operation:'revise',cognitionRef:first,value:'灰瓷杯'},
    {operation:'revise',cognitionRef:r.memories[0].cognitionRef,value:'黑木垫'}]}));
  await pulse(1801);
  assert.deepEqual(outputs.at(-1),{status:'rejected',reasonCode:'CONFLICT'});
  assert.deepEqual(rows(),before);
  assert.equal(read(null,'SELECT count(*) n FROM memory_changes')[0].n,0);
  assert.equal(read(w,"SELECT count(*) n FROM memory_commands WHERE state!='committed'")[0].n,0);
});

test('ACTIVE pure reinforcement preserves the dependent assertion and owner snapshot',async t=>{
  const {steps,outputs,read,pulse,store,rows,profile,boot,close}=await withInheritedDependency(t);
  const before=await profile();
  steps.push(store('茶杯','白瓷杯'));await pulse(1801);
  assert.equal(outputs.at(-1).status,'deduplicated');
  assert.equal(rows().length,2);
  assert.equal((await profile()).viewVersion,before.viewVersion);
  assert.equal(read(null,'SELECT count(*) n FROM memory_changes')[0].n,0);
  await close();await boot();assert.equal(rows().length,2);
  assert.equal(read(null,`SELECT 1 FROM memory_sources JOIN memory_entries USING(soulId,memoryId,revision)
    WHERE category='cognition'`).length,1);
});

test('ACTIVE duplicate keeps timeline key, real correction retains formation time and can continue',async t=>{
  const {steps,outputs,pulse,store,rows,tool,profile}=await active(t);
  steps.push(store('口味','绿茶'));await pulse(1801);
  const [original]=rows();
  steps.push(store('口味','绿茶'));await pulse(1801);
  assert.equal(outputs.at(-1).status,'deduplicated');
  const [same]=rows();
  assert.equal(same.tick,original.tick);assert.equal(same.causal,original.causal);
  assert.equal(JSON.parse(same.body).evidenceCount,2);
  assert.ok(!JSON.parse(same.body).revised);
  steps.push(tool('recall',{query:'绿茶'}),r=>tool('remember',{operation:'revise',cognitionRef:r.memories[0].cognitionRef,value:'红茶'}),
    tool('recall',{query:'红茶'}));await pulse(1801);
  assert.equal(outputs.at(-2).status,'revised');assert.equal(outputs.at(-1).memories[0].value,'红茶');
  const [updated]=rows();
  assert.equal(updated.memoryId,original.memoryId);assert.ok(updated.tick>original.tick);
  assert.equal(JSON.parse(updated.body).formedTick,original.tick);
  assert.match((await profile()).items.find(i=>i.text.includes('红茶')).source,/修正.*原形成时间/);
});

test('ACTIVE a second-round result cannot send after an owner edit changes the internal fence',async t=>{
  const {steps,outputs,w,state,req,pulse,store,rows,tool,profile,read}=await active(t);
  steps.push(store('口味','绿茶'));await pulse(1801);
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  steps.push(tool('recall',{query:'绿茶'}),async()=>{
    entered.resolve();await release.promise;return tool('sendChat',{room:'public',text:'过时回复'});
  });
  const turn=pulse(1801);
  try {
    await Promise.race([entered.promise,turn.then(()=>assert.fail('missing continuation'))]);
    const before=await state(w);
    await req('growth-unlock',w,{version:before.version});
    const {editRef}=(await profile()).items.find(i=>i.editTarget?.kind==='cognition').editTarget;
    await req('growth-edit',w,{personaId:'alice',version:before.version,targetKind:'cognition',editRef,value:'红茶'});
    assert.equal(JSON.parse(rows()[0].body).value,'红茶');
  } finally {release.resolve();await turn;}
  assert.equal(outputs.at(-1).status,'recalled');
  assert.equal(read(w,"SELECT count(*) n FROM town_messages WHERE sender='alice'")[0].n,0);
});

for (const via of ['recall','review']) test(`ACTIVE notebook self → ${via} → remember stays off owner profile`,async t=>{
  const {steps,outputs,pulse,store,rows,tool,profile,read,w}=await active(t);
  steps.push(tool('notebook',{operation:'create',kind:'diary',title:'夜记',text:'紫藤记号',audience:'self'}),
    via==='recall'?tool('recall',{query:'紫藤记号',scope:'notes'}):tool('notebook',{operation:'review',kind:'diary',page:0}),
    store('花园','紫藤记号'));
  await pulse(1801);
  assert.equal(outputs[0].status,'saved');assert.match(JSON.stringify(outputs[1]),/紫藤记号/);
  assert.equal(outputs[2].status,'remembered');
  const [derived]=rows();assert.equal(derived.owner,0);
  assert.equal(read(null,`SELECT count(*) n FROM memory_sources s JOIN memory_entries e ON e.memoryId=s.dependsOn
    WHERE s.memoryId=? AND e.category='note'`,derived.memoryId)[0].n,0);
  assert.equal(read(w,"SELECT 1 FROM soul_turn_sources WHERE category='note'").length,1);
  assert.doesNotMatch(JSON.stringify(await profile()),/紫藤记号/);
});

test('ACTIVE forgotten turn input cannot authorize a projection or block an unrelated remember',async t=>{
  const {steps,outputs,w,read,pulse,store,rows,tool}=await active(t);
  const item=(subject,value)=>({operation:'store',kind:'preference',subject,value});
  steps.push(tool('remember',{items:[item('茶杯','白瓷杯'),item('杯垫','旧杯垫')]}));await pulse(1801);
  assert.equal(rows().length,2);
  steps.push(tool('recall',{query:'白瓷杯',scope:'cognitions'}),r=>
    tool('remember',{operation:'forget',cognitionRef:r.memories[0].cognitionRef}),store('杯垫','青木垫'));
  await pulse(1801);
  assert.equal(outputs.at(-2).status,'forgotten');
  assert.equal(outputs.at(-1).status,'remembered');
  const remaining=rows();assert.equal(remaining.length,2);
  assert.deepEqual(remaining.map(r=>JSON.parse(r.body).value).sort(),['旧杯垫','青木垫'].sort());
  assert.equal(remaining.find(r=>JSON.parse(r.body).value==='青木垫').owner,0);
  assert.equal(read(null,"SELECT 1 FROM memory_entries WHERE category='cognition' AND status='forgotten'").length,1);
  assert.deepEqual(read(null,'SELECT status FROM memory_changes').map(r=>r.status),['APPLIED']);
  assert.equal(read(w,"SELECT count(*) n FROM memory_commands WHERE state!='committed'")[0].n,0);
});

test('ACTIVE registry trial rolls back stale, cascading and failed writes before local commit or barrier',async t=>{
  const {personalMemory}=await import('../src/soul-memory.mjs');
  const {mkdtempDisposableSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const folder=mkdtempDisposableSync(`${tmpdir()}/ema-trial-`);
  t.after(()=>folder.remove());
  let now=10;
  const open=worldInstanceId=>openStore({file:':memory:',worldInstanceId,projectId:'test',clock:()=>now});
  const registry=open('registry'),local=open('B'),{db}=registry;
  t.after(()=>{local.close();registry.close();});
  db.exec("CREATE TABLE soul_registry(soulId TEXT PRIMARY KEY); INSERT INTO soul_registry VALUES('s')");
  const memory=personalMemory({store:registry,folder:folder.path,create:true});
  registry.tx(()=>memory.birth('s','B','alice',1));
  const port=memory.world('B',()=>true,()=>'s');
  port.bind(local.db,()=>1);
  local.db.exec(`CREATE TABLE people(personaId,permissionVersion,runtimeGeneration,enabled);
    INSERT INTO people VALUES('alice',1,1,1);
    CREATE TABLE town_presence(personaId,soulId,generation,state);
    INSERT INTO town_presence VALUES('alice','s',1,'PRESENT');
    CREATE TABLE turns(personaId,turnId,leaseId,expiresAt,state);
    INSERT INTO turns VALUES('alice','t','l',20,'running');
    CREATE TABLE native_calls(turnId,callId,state); INSERT INTO native_calls VALUES('t','c','pending')`);
  const c={personaId:'alice'},native={...c,turnId:'t',callId:'c',leaseId:'l'};
  const ref=sourceId=>({category:'cognition',sourceId});
  const put=(id,sources=[],ctx=c)=>port.put(ctx,{...ref(id),body:{value:id},sources:sources.map(ref)});
  const tx=fn=>port.transaction(local,fn);
  tx(()=>{put('a');put('b',['a']);});
  const count=()=>local.db.prepare('SELECT count(*) n FROM memory_commands').get().n;
  const unchanged=()=>{
    assert.equal(count(),2);
    assert.equal(db.prepare('SELECT count(*) n FROM memory_changes').get().n,0);
    assert.equal(db.prepare('SELECT count(*) n FROM memory_receipts').get().n,2);
    assert.equal(port.ready(),true);
  };
  // Simulate an inconsistent inherited edge without relying on front-end checks.
  db.exec("UPDATE memory_entries SET status='forgotten' WHERE sourceId='a'");
  assert.throws(()=>tx(()=>put('b')),/FORBIDDEN/);
  db.exec("UPDATE memory_entries SET status='active' WHERE sourceId='a'");
  assert.throws(()=>tx(()=>put('b',['missing'])),/FORBIDDEN/);
  assert.throws(()=>tx(()=>put('a',['b'])),/STALE_VERSION/);
  assert.throws(()=>tx(()=>{put('b');put('a');}),/STALE_VERSION/);
  unchanged();
  db.exec(`CREATE TRIGGER fail BEFORE INSERT ON memory_receipts BEGIN SELECT RAISE(ABORT,'fault'); END`);
  assert.throws(()=>tx(()=>put('b')),/fault/);
  db.exec('DROP TRIGGER fail');
  unchanged();
  const late={tx:fn=>local.tx(conn=>{const result=fn(conn);now=20;return result;})};
  assert.throws(()=>port.transaction(late,()=>put('b',[],native)),/FORBIDDEN/);
  unchanged();
  assert.throws(()=>tx(()=>{put('b',[],native);now=20;}),/FORBIDDEN/);
  unchanged();
  local.db.exec('UPDATE turns SET expiresAt=21');
  const endpoint={tx:fn=>{const value=local.tx(fn);now=21;return value;}};
  port.transaction(endpoint,()=>put('b',[],native));
  assert.equal(count(),3);
  assert.equal(db.prepare('SELECT status FROM memory_changes').get().status,'APPLIED');
  local.db.exec("UPDATE native_calls SET state='returned'");
  let job;
  const retry=()=>put('denied',[],{...c,requestId:'old'});
  assert.throws(()=>tx(()=>{
    retry();
    job=local.db.prepare("SELECT * FROM memory_commands WHERE state='pending'").get();
    throw Error('capture');
  }),/capture/);
  const {commandId,batch,fingerprint}=job,denial='rejected:'+digest(['barrier',commandId]);
  local.db.prepare(`INSERT INTO memory_commands(commandId,batch,personaId,fingerprint,state,commitRef)
    VALUES(?,?,'alice',?,'rejected',?)`).run(commandId,batch,fingerprint,denial);
  assert.equal(port.preflight('alice'),false);
  db.prepare("INSERT INTO memory_receipts VALUES(?,'s',?,?,-1)").run(commandId,fingerprint,denial);
  assert.equal(port.preflight('alice'),true);
  port.resume();
  assert.throws(()=>tx(retry),/CONFLICT/);
  tx(()=>put('allowed'));
  local.db.prepare("UPDATE memory_commands SET state='pending',payload=?,commitRef=NULL WHERE commandId=?").run(job.payload,commandId);
  assert.throws(()=>port.resume(),/CONFLICT/);
  assert.equal(db.prepare("SELECT count(*) n FROM memory_entries WHERE sourceId='denied'").get().n,0);
  assert.equal(local.db.prepare('SELECT state FROM memory_commands WHERE commandId=?').get(commandId).state,'pending');
});
