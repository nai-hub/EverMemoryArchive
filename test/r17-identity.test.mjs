// R17-01: real personal registry and local command journal, no live data.
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempDisposableSync} from 'node:fs';
import {cognition} from '../src/cognition.mjs';
import {digest} from '../src/runtime.mjs';
import {soulProvenance} from '../src/soul-provenance.mjs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {personalMemory} from '../src/soul-memory.mjs';

function fixture(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'ema-r17-'));
  t.after(()=>tmp.remove());
  const open=worldInstanceId=>openStore({file:':memory:',worldInstanceId,projectId:'test',clock:()=>100});
  const registry=open('registry'),local=open('B'),{db}=registry;
  t.after(()=>{local.close();registry.close();});
  db.exec("CREATE TABLE soul_registry(soulId TEXT PRIMARY KEY); INSERT INTO soul_registry VALUES('a'),('b')");
  const memory=personalMemory({store:registry,folder:tmp.path,create:true});
  registry.tx(()=>{for(const id of ['a','b']) memory.birth(id,'B',id,1);});
  const port=memory.world('B',p=>p.generation===1,id=>id);
  port.bind(local.db,()=>10);
  local.db.exec(`CREATE TABLE people(personaId,permissionVersion,runtimeGeneration,enabled);
    INSERT INTO people VALUES('a',2,3,1),('b',2,3,1);
    CREATE TABLE town_presence(personaId,soulId,generation,state);
    INSERT INTO town_presence VALUES('a','a',1,'PRESENT'),('b','b',1,'PRESENT')`);
  const c={personaId:'a',permissionVersion:2,runtimeGeneration:3};
  const put=(id,value,patch={})=>port.transaction(local,()=>port.put(c,{
    category:'cognition',sourceId:id,body:{kind:'self_alias',subject:'self',value,visibility:'personal'},...patch}));
  return {db,local,port,c,put};
}

test('R17-01 · 旧标志不否决本人认知；查询不公开原件、不改授权或历史',t=>{
  const {db,port,c,put}=fixture(t);
  const old=put('legacy','山雨青',{self:false,owner:true,session:'old',scopeWorld:'A',author:'migration'});
  put('private','私人原文',{category:'history',session:'old',body:{description:{text:'私人原文'}}});
  put('note','',{category:'note',session:'old',body:{text:'仅笔记'}});
  put('control','',{body:{kind:'habit',habitControl:'stop'}});
  const before=db.prepare('SELECT total_changes() n').get().n;
  for (const ctx of [c,{...c,public:true},{...c,sessionId:'new',room:'private'}]) {
    for(const purpose of ['context','recall','sleep']) {
      const found=port.ownCognitions(ctx,{purpose,query:purpose==='recall'?'山雨青':''});
      assert.deepEqual(found.map(r=>r.memoryId),[old.memoryId]);
      assert.equal(found[0].public,false);
      assert.equal(found[0].independent,false);
    }
    for(const category of ['history','note']) assert.deepEqual(port.list(ctx,category),[]);
  }
  assert.equal(db.prepare('SELECT total_changes() n').get().n,before);
  assert.deepEqual(port.ownCognitions({...c,personaId:'b',soulId:'a'}),[]);
  assert.throws(()=>port.ownCognitions({...c,runtimeGeneration:2}),/FORBIDDEN/);
  assert.throws(()=>port.ownCognitions({...c,permissionVersion:1}),/FORBIDDEN/);
});

test('R17-01 · 当前版本、遗忘和居住权收窄优先于旧认知',t=>{
  const {port,c,local,put}=fixture(t);
  put('alias','雨声');
  put('alias','风声',{expectedRevision:1});
  assert.deepEqual(port.ownCognitions(c).map(r=>r.body.value),['风声']);
  put('alias','',{body:null,expectedRevision:2,status:'forgotten'});
  assert.deepEqual(port.ownCognitions(c),[]);
  local.db.exec("UPDATE town_presence SET soulId='b' WHERE personaId='a'");
  assert.throws(()=>port.ownCognitions(c),/FORBIDDEN/);
});

test('R17-02 · 真实个人域按称呼类型先筛后限，不被近期普通认知挤出',t=>{
  const {port,c,put}=fixture(t);
  put('alias','雨青');
  for(let i=0;i<128;i++) put(`fact${i}`,'',{body:{kind:'fact',subject:'事',value:`近况${i}`}});
  assert.equal(port.list(c,'cognition').some(r=>r.sourceId==='alias'),false);
  const options={purpose:'context',kind:'self_alias',limit:3};
  assert.deepEqual(port.ownCognitions(c,options).map(r=>r.body.value),['雨青']);
});

test('R17-01 · 自称匹配保留原 Unicode 形式，未入旧索引也能按 NFKC 检索',t=>{
  const {port,c,put}=fixture(t);
  put('indexed','ＡＢＣ');
  put('legacy','ＡＢＣ旧称',{self:false,owner:true,author:'migration'});
  for(const query of ['abc','ＡＢＣ']) {
    assert.equal(port.list(c,'cognition',{query}).length,1);
    assert.deepEqual(port.ownCognitions(c,{query}).map(r=>r.body.value),['ＡＢＣ旧称','ＡＢＣ']);
  }
});

test('R17-01 · 本人派生保留来源保护，不继承旧误拦，也不把内部控制项当成认知',t=>{
  const {port,c,put}=fixture(t);
  const legacy={self:false,owner:true,session:'old',author:'migration'};
  put('legacy','青山',legacy);
  const source=sourceId=>[{category:'cognition',sourceId}];
  put('derived','登山',{sources:source('legacy'),independent:true,public:true,
    body:{kind:'fact',subject:'路',value:'登山',visibility:'public'}});
  const derived=port.ownCognitions(c,{kind:'fact'})[0];
  assert.equal(derived.public,false);
  assert.equal(derived.owner,false);
  assert.equal(derived.independent,false);
  assert.deepEqual(port.list({...c,public:true},'cognition'),[]);
  put('control','',{...legacy,body:{kind:'habit',habitControl:'stop'}});
  assert.throws(()=>put('invalid','不允许',{sources:source('control')}),/FORBIDDEN/);
  put('legacy','',{expectedRevision:1,status:'forgotten',body:null});
  assert.deepEqual(port.ownCognitions(c),[]);
});

// R17-19: use the real command journal / registry with a synthetic sleep clock.
function sleeper(t) {
  const f=fixture(t),{local,port,c,put}=f;
  const memory=cognition({...local,clock:()=>10,person:()=>({...c,enabled:true}),personal:port,
    tx:fn=>port.transaction(local,fn)});
  const event=id=>put(id,'',{category:'history',independent:true,body:{source:'presence.moved',version:1,
    importance:0.8,occurredAt:10,category:'action',description:{action:'move',from:'河岸',to:id}}});
  const fact=(id,value,subject='清晨',patch={})=>put(id,'',{body:{kind:'fact',subject,value,salience:0.6,
    evidenceCount:1,createdAt:2,updatedAt:3,visibility:'personal'},...patch});
  const plan=id=>memory.sleepConsolidationPlan('a',id).scopes[0];
  const submit=(scope,patch={})=>memory.commitSleepConsolidation({...scope,semanticTags:[],sourceEventIds:[],
    coveredEventIds:scope.events.map(r=>r.eventId),...patch});
  return {...f,memory,event,fact,plan,submit,list:()=>port.ownCognitions(c),summaries:()=>port.list(c,'summary')};
}

test('R17-19 · 真实个人域合并、归档与反例；同键只取原回执，遗忘后不复活',t=>{
  const {event,fact,plan,submit,list,summaries,db,put,port,c}=sleeper(t);
  const fresh=event('港口');fact('a1','晨间散步');fact('a2','早上散步');fact('a3','暴雨时不散步');fact('a4','曾在港口','昨日');
  const scope=plan('night'),ref=value=>scope.existingCognitions.find(r=>r.value===value).cogRef;
  const proposal={summaryText:'散步',sourceEventIds:[fresh.memoryId],
    merges:[{keepRef:ref('晨间散步'),dropRefs:[ref('早上散步')],equivalent:true,mergedValue:'早晨散步'}],
    prunes:[{cogRef:ref('曾在港口'),action:'archive'}]};
  const result=submit(scope,proposal);
  assert.deepEqual([result.mergedCount,result.prunedCount,result.archivedCount,result.crystallizedCount],[1,1,1,0]);
  assert.deepEqual(list().map(r=>r.body.value).sort(),['早晨散步','暴雨时不散步']);
  assert.deepEqual(port.ownCognitions(c,{purpose:'recall',query:'曾在港口'}).map(r=>r.sourceId),['a4']);
  assert.deepEqual(port.ownCognitions(c,{purpose:'recall',query:'早上散步'}),[]);
  const keep=list().find(r=>r.sourceId==='a1');assert.equal(keep.revision,2);assert.equal(keep.body.createdAt,2);
  assert.equal(keep.body.evidenceCount,1);assert.equal(summaries().length,1);
  assert.equal(db.prepare("SELECT count(*) n FROM memory_entries WHERE category='cognition' AND status='active'").get().n,4);
  const proof=port.proof('a');assert.deepEqual(submit(scope,proposal),result);assert.deepEqual(port.proof('a'),proof);
  assert.throws(()=>submit(scope,{...proposal,summaryText:'换内容'}),/CONFLICT/);
  put('a2','',{body:null,status:'forgotten',expectedRevision:2});
  assert.ok(!list().some(r=>r.sourceId==='a1'));assert.equal(summaries().length,0);
  assert.ok(list().some(r=>r.sourceId==='a3'));assert.deepEqual(submit(scope,proposal),result);
  assert.equal(summaries().length,0);assert.equal(port.ready(),true);
});

test('R17-19 · 保持可以零新增；仅确认已覆盖经历，未引用资料仍限制派生，摘要按原键修订',t=>{
  const {event,plan,submit,list,summaries,db,port,c,put}=sleeper(t);
  const first=event('第一天'),second=event('第二天');
  const keep=submit(plan('one'),{coveredEventIds:[first.memoryId]});
  assert.equal(keep.coveredCount,1);assert.equal(keep.summaryId,null);assert.deepEqual(summaries(),[]);assert.deepEqual(list(),[]);
  const scope=plan('two');assert.deepEqual(scope.events.map(r=>r.eventId),[second.memoryId]);
  const receipt=submit(scope,{sourceEventIds:[second.memoryId],summaryText:'日出',
    crystallizedCognitions:[{kind:'preference',subject:'雨天',value:'愿意出门',sourceRefs:['E01']}]});
  assert.equal(receipt.crystallizedCount,1);
  const [before]=list(),[summary]=summaries();assert.equal(summary.revision,1);
  const third=event('第三天');const next=plan('three');
  const update={summaryRef:'S01',summaryText:'随天气改变',sourceEventIds:[third.memoryId],
    updates:[{cogRef:'C01',action:'revise',value:'小雨愿出门，雷雨留家里',sourceRefs:['E01']}]};
  const revised=submit(next,update);assert.equal(revised.revisedCount,1);
  assert.equal(revised.summaryId,receipt.summaryId);assert.equal(summaries().length,1);
  assert.equal(summaries()[0].revision,2);assert.equal(summaries()[0].memoryId,summary.memoryId);
  assert.deepEqual(summaries()[0].body.sourceEventIds,[second.memoryId,third.memoryId]);
  assert.equal(list()[0].memoryId,before.memoryId);assert.equal(list()[0].revision,2);
  assert.equal(list()[0].body.previousValue,before.body.value);
  const fourth=event('第四天'),last=plan('four');
  const support={updates:[{cogRef:'C01',action:'reinforce',sourceRefs:['E01']}]};
  const strengthened=submit(last,support);assert.equal(strengthened.reinforcedCount,1);
  assert.deepEqual(submit(last,support),strengthened);
  assert.equal(list()[0].body.evidenceCount,2);assert.ok(list()[0].body.evidenceIds.includes(fourth.memoryId));
  assert.equal(db.prepare("SELECT count(*) n FROM memory_changes WHERE status='BLOCKED'").get().n,0);
  assert.equal(port.list(c,'history').length,4);
  put('第一天','',{category:'history',body:null,status:'forgotten',expectedRevision:1});
  assert.deepEqual(list(),[]);assert.deepEqual(summaries(),[]);assert.equal(port.ready(),true);
});

test('R17-19 · 过期输入、越界引用、互斥操作、歧义或保护项整批拒绝，未开屏障',t=>{
  const {event,fact,plan,submit,db,port,put,c}=sleeper(t);
  const evidence=event('出门');fact('a1','早晨出门');fact('a2','坐在屋里','雷雨时');put('name','小雨');
  const scope=plan('one');const proof=port.proof('a');
  const ref=value=>scope.existingCognitions.find(r=>r.value===value).cogRef;
  const a=ref('早晨出门'),b=ref('坐在屋里');
  for (const patch of [{prunes:[{cogRef:a,action:'demote'},{cogRef:a,action:'archive'}]},
    {prunes:[{cogRef:ref('小雨'),action:'archive'}]}, {merges:[{keepRef:a,dropRefs:[b],equivalent:true}]},
    {updates:[{action:'revise',value:'改写',sourceRefs:['E77'],cogRef:b}]},
    {merges:[{keepRef:a,dropRefs:[b]}]}, {summaryRef:'S02'}, {replayEventIds:['H01']}]) {
    assert.throws(()=>submit(scope,{sourceEventIds:[evidence.memoryId],summaryText:'不应写入',...patch}),/CONFLICT|STALE_VERSION|INVALID_ARGUMENT/);
    assert.deepEqual(port.proof('a'),proof);
  }
  assert.equal(port.list(c,'history')[0].body.consolidatedAt,undefined);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_changes').get().n,0);
  fact('a1','仅晴天出门');
  assert.throws(()=>submit(scope),/STALE_VERSION/);assert.equal(port.ready(),true);
});

test('R17-19 · 登记库已提交而世界确认中断，两次续办只取原回执',t=>{
  const {local,db,plan,submit,event,fact,list,port}=sleeper(t);
  event('下雨');fact('weather','常下雨');
  const scope=plan('lost'),request={updates:[{cogRef:'C01',action:'reinforce',sourceRefs:['E01']}]};
  local.db.exec(`CREATE TEMP TRIGGER lose_ack BEFORE UPDATE OF state ON memory_commands
    WHEN NEW.state='committed' BEGIN SELECT RAISE(ABORT,'lost_ack'); END`);
  assert.throws(()=>submit(scope,request),/lost_ack/);
  const count=()=>db.prepare('SELECT count(*) n FROM memory_receipts').get().n;
  const after=count();assert.ok(db.prepare("SELECT 1 FROM memory_changes WHERE status='BLOCKED'").get());
  local.db.exec('DROP TRIGGER lose_ack');port.resume();port.resume();
  assert.equal(submit(scope,request).reinforcedCount,1);
  assert.equal(list()[0].body.evidenceCount,2);assert.equal(list()[0].revision,2);assert.equal(count(),after);
  assert.equal(local.db.prepare("SELECT count(*) n FROM memory_commands WHERE state!='committed'").get().n,0);
  assert.equal(port.ready(),true);
});

test('R17-19 · 不能只凭同义声明吞掉相反认识、条件差异或无关内容',t=>{
  const {plan,event,submit,fact,list,port}=sleeper(t);
  event('清晨');
  for (const [i,value] of ['喜欢散步','不喜欢散步','暴雨时喜欢散步','看书','喜欢走2公里','喜欢走8公里','只在晴天散步','只在雨天散步','每天早上散步','每天晚上散步'].entries()) fact('v'+i,value);
  const scope=plan('bad-merge'),ref=value=>scope.existingCognitions.find(r=>r.value===value).cogRef;
  const proof=port.proof('a');
  for (const [left,right] of [['喜欢散步','不喜欢散步'],['喜欢散步','暴雨时喜欢散步'],['喜欢散步','看书'],['喜欢走2公里','喜欢走8公里'],
    ['只在晴天散步','只在雨天散步'],['每天早上散步','每天晚上散步']]) {
    assert.throws(()=>submit(scope,{merges:[{keepRef:ref(left),dropRefs:[ref(right)],equivalent:true}]}),/CONFLICT/);
  }
  assert.deepEqual(port.proof('a'),proof);assert.equal(list().length,10);
});

// R17-20: synthetic pending I05 calls, real permission/version checks and journal.
function nativeRemember({local,c,port,memory}) {
  local.db.exec(`CREATE TABLE world_seed(ref_key TEXT); INSERT INTO world_seed VALUES('fixture');
    CREATE TABLE turns(turnId TEXT PRIMARY KEY,personaId,leaseId,state,expiresAt);
    INSERT INTO turns VALUES('turn','a','lease','running',2000);
    CREATE TABLE native_calls(turnId,callId,digest,attemptId,state,PRIMARY KEY(turnId,callId))`);
  soulProvenance(local.db);
  let serial=0;
  return args=>port.transaction(local,()=>{
    const callId='call'+(++serial);
    local.db.prepare("INSERT INTO native_calls VALUES('turn',?,?,'attempt','pending')").run(callId,digest(['remember',args]));
    const result=memory.remember({...c,turnId:'turn',leaseId:'lease',attemptId:'attempt',callId},args);
    local.db.prepare("UPDATE native_calls SET state='returned' WHERE callId=?").run(callId);
    return result;
  });
}

test('R17-20 · remember 与睡眠新增均在截断前查重，保留不同对象与反例',t=>{
  const f=sleeper(t),{fact,event,port,c,plan,submit,db}=f;
  const old=fact('old','ＡＢＣ   晨光','旧  港');
  f.put('archived','',{body:{kind:'fact',subject:'旧港',value:'在北面',visibility:'personal',sleepState:'archived'}});
  for(let i=0;i<516;i++) fact('f'+i,'近日'+i,'无关');
  assert.ok(!port.ownCognitions(c,{limit:512}).some(r=>r.memoryId===old.memoryId));
  const remember=nativeRemember(f),entry={operation:'store',kind:'fact',subject:'旧 港',value:'abc 晨光'};
  const repeat=remember(entry);
  assert.equal(repeat.status,'deduplicated');assert.equal(repeat.evidenceCount,2);
  assert.equal(repeat.value,'ＡＢＣ   晨光');
  assert.equal(remember({...entry,value:'没有晨光'}).status,'remembered');
  const wish={operation:'store',kind:'wish',subject:'行程',value:'想去散步'};
  assert.equal(remember({...wish,targetHint:'甲地'}).status,'remembered');
  assert.equal(remember({...wish,targetHint:'乙地'}).status,'remembered');
  assert.equal(remember({...wish,targetHint:'甲地'}).status,'deduplicated');
  const fresh=event('清晨');
  const scope=plan('sleep');
  const added=submit(scope,{sourceEventIds:[fresh.memoryId],crystallizedCognitions:[
    {kind:'fact',subject:'旧 港',value:'abc 晨光'}, {kind:'fact',subject:'旧港',value:'在北面'},
    {kind:'fact',subject:'新港',value:'在北面'}]});
  assert.equal(added.crystallizedCount,1);
  assert.equal(db.prepare("SELECT count(*) n FROM memory_entries WHERE category='cognition' AND status='active'").get().n,522);
  assert.equal(port.ownCognitions(c,{ids:[old.memoryId]})[0].revision,2);
});

test('R17-20 · 持续新增与超过512条积压：最早、近期、轮换页、旧主题与反例都可进入',t=>{
  const {event,fact,put,plan,submit,port,c}=sleeper(t);
  fact('older','晴天见到白鹿','栈桥北岸');fact('opposite','雨天没有见到白鹿','栈桥北岸');
  for(let i=0;i<105;i++) fact('f'+i,'别处'+i,'近况');
  for(let i=0;i<6;i++) put('s'+i,'',{category:'summary',body:{summaryText:i?'近日'+i:'栈桥北岸旧事',semanticTags:[]}});
  const first=event('栈桥北岸');
  for(let i=0;i<520;i++) event('路标'+i);
  const latest=event('今天');
  const scope=plan('night1');
  assert.ok(scope.events.some(r=>r.eventId===first.memoryId));
  assert.ok(scope.events.some(r=>r.eventId===latest.memoryId));
  assert.ok(scope.events.length<=24 && scope.existingCognitions.length<=96 && scope.recentSummaries.length<=3);
  assert.equal(scope.existingCognitions.filter(r=>r.subject==='栈桥北岸').length,2);
  assert.ok(scope.recentSummaries.some(s=>s.summaryText==='栈桥北岸旧事'));
  assert.equal(submit(scope,{coveredEventIds:[latest.memoryId]}).coveredCount,1);
  const added=event('明天'),next=plan('night2');
  assert.ok(next.events.some(r=>r.eventId===added.memoryId));
  assert.ok(next.events.some(r=>r.eventId===first.memoryId));
  assert.ok(!next.events.some(r=>r.eventId===latest.memoryId));
  assert.ok(next.events.some(r=>r.description.to.startsWith('路标') && Number(r.description.to.slice(2))>=15 &&
    Number(r.description.to.slice(2))<490 && !scope.events.some(e=>e.eventId===r.eventId)));
  assert.ok(next.recentAnchors.some(a=>next.eventRefMap[a.eventRef]===latest.memoryId));
  assert.equal(submit(next,{coveredEventIds:[first.memoryId]}).coveredCount,1);
  assert.ok(port.list(c,'history',{purpose:'sleep',consolidated:true}).some(r=>r.memoryId===first.memoryId));
  assert.ok(!plan('night3').events.some(r=>r.eventId===first.memoryId));
});

test('R17-20 · 跨日重复保留原件，组覆盖与内容依据分开，遗漏仍待处理且约束派生',t=>{
  const {plan,submit,put,port,c,summaries,local}=sleeper(t);
  const walk=(id,at,to)=>put(id,'',{category:'history',independent:true,body:{source:'presence.moved',category:'action',
    occurredAt:at,version:1,importance:0.28,description:{action:'move',from:'河岸',to}}});
  const a=walk('a',1,'山路'),b=walk('b',86401,'山路'),exception=walk('c',86402,'车站');
  const scope=plan('group'),group=scope.events.find(r=>r.description.to==='山路');
  assert.equal(scope.events.length,2);
  assert.deepEqual([group.repeatCount,group.firstOccurredAt,group.lastOccurredAt],[2,1,86401]);
  const request={summaryText:'两次走山路',coveredEventIds:[group.eventId],sourceEventIds:[group.eventId]};
  const hidden=[a,b].find(r=>r.memoryId!==group.eventId);
  assert.throws(()=>submit(scope,{coveredEventIds:[hidden.memoryId]}),/STALE_VERSION/);
  assert.throws(()=>submit(scope,{...request,sourceEventIds:[exception.memoryId]}),/STALE_VERSION/);
  const receipt=submit(scope,request);
  assert.equal(receipt.coveredCount,2);assert.equal(receipt.sourceCount,2);
  assert.deepEqual(submit(scope,request),receipt);
  assert.deepEqual(new Set(summaries()[0].body.sourceEventIds),new Set([a.memoryId,b.memoryId]));
  assert.deepEqual(plan('next').events.map(r=>r.eventId),[exception.memoryId]);
  assert.equal(port.list(c,'history').length,3);
  assert.equal(local.db.prepare("SELECT count(*) n FROM cognition_sleep_jobs WHERE status='completed'").get().n,1);
  put('c','',{category:'history',status:'forgotten',expectedRevision:1,body:null});
  assert.deepEqual(summaries(),[]);assert.equal(plan('empty'),undefined);
});

test('R17-20 · I08 重送幂等，批内折叠超过24条原件不增加调用，命令与保护依赖均有界',t=>{
  const {local,port,c,memory,plan,submit,fact,db}=sleeper(t);
  const deliver=(i,to='旧渡口')=>port.transaction(local,()=>memory.ingest({...c,eventId:`ev${i}`,commitRef:`ack${i}`,
    source:'presence.moved',occurredAt:i,description:{status:'committed',action:'move',from:'河岸',to}}));
  for(let i=0;i<48;i++) deliver(i);
  deliver(0);
  assert.throws(()=>deliver(0,'别处'),/CONFLICT/);
  assert.equal(port.list(c,'history').length,48);
  for(let i=0;i<100;i++) fact('fact'+i,`记录${i}`);
  const scope=plan('many'),[group]=scope.events;
  assert.equal(scope.events.length,1);
  assert.ok(group.repeatCount>24 && group.repeatCount<=48);
  assert.ok(scope.existingCognitions.length+group.repeatCount<=128);
  const result=submit(scope,{summaryText:'去过旧渡口',sourceEventIds:[group.eventId],
    crystallizedCognitions:[{kind:'fact',subject:'去处',value:'旧渡口',sourceRefs:[group.eventRef]}]});
  assert.equal(result.coveredCount,group.repeatCount);
  assert.equal(result.crystallizedCount,1);
  assert.equal(port.list(c,'history',{purpose:'sleep',consolidated:false}).length,48-group.repeatCount);
  assert.equal(memory.sleepConsolidationPlan('a','many'),null);
  assert.ok(local.db.prepare('SELECT max(n) n FROM (SELECT count(*) n FROM memory_commands GROUP BY batch)').get().n<=128);
  assert.ok(db.prepare('SELECT max(n) n FROM (SELECT count(*) n FROM memory_sources GROUP BY memoryId,revision)').get().n<=128);
});

test('R17-04 · 个人域只排除来源可证的旧自动解释，先过滤再限量，不改历史',t=>{
  const {db,port,c,put}=fixture(t);
  db.exec(`CREATE TABLE soul_world_bindings(soulId,worldInstanceId,personaId);
    INSERT INTO soul_world_bindings VALUES('a','B','A-local'),('b','B','B-local')`);
  const insert=(key,evidenceId)=>put(key,'',{category:'relation',body:{peerSoul:'b',eventId:'shared',
    interpretation:'见过几次',dimension:'familiarity',polarity:'positive',evidenceId}});
  insert('mine','by-choice');
  insert('auto',digest(['auto-co-presence','B','A-local',2,'B-local','shared']));
  assert.deepEqual(port.list(c,'relation',{limit:1}).map(r=>r.sourceId),['mine']);
  assert.equal(db.prepare("SELECT count(*) n FROM memory_entries WHERE status='active'").get().n,2);
  db.exec("UPDATE soul_world_bindings SET personaId='unknown' WHERE soulId='b'");
  assert.equal(port.list(c,'relation').length,2);
});

test('R17-21 · 工作记忆只折叠同一活动进度；摘要只覆盖明确引用，未引用的例外仍在',t=>{
  const {memory,put,c}=sleeper(t);
  const add=(id,source,stage,activityGroup)=>put(id,'',{category:'history',independent:true,
    body:{source,activityGroup,category:'activity',occurredAt:10,importance:0.8,description:{action:'craft',stage,goal:'风筝'}}});
  add('unrelated','activity.progressed','装线');add('another','activity.progressed','装线');
  const cited=add('cited','activity.ended','起飞');
  add('other','activity.paused','断线','other');
  for(let i=0;i<12;i++) add('p'+i,'activity.progressed','制作'+i,'stable');
  put('summary','',{category:'summary',body:{summaryText:'风筝近况',semanticTags:[],sourceEventIds:[cited.memoryId]},
    sources:[{category:'history',sourceId:'cited'},{category:'history',sourceId:'other'}]});
  const ctx={...c,turnId:'turn',worldInstanceId:'B'};
  const view=memory.emerge(ctx,'风筝',{bionicMemory:true});
  const stages=view.workingMemory.map(h=>h.description.stage);
  assert.deepEqual(stages,['制作11','断线','起飞','装线','装线']);
  assert.equal(view.relevantMemories.length,0);
  assert.doesNotMatch(JSON.stringify(view),/activityGroup|stable/);
  const recalled=memory.recall(ctx,{query:'风筝近况'});
  assert.equal(recalled.memories[0].category,'summary');
  assert.doesNotMatch(JSON.stringify(recalled),/起飞/);
});
