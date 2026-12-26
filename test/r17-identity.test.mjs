// R17-01: real personal registry and local command journal, no live data.
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempDisposableSync} from 'node:fs';
import {cognition} from '../src/cognition.mjs';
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
  return {...f,event,fact,plan,submit,list:()=>port.ownCognitions(c),summaries:()=>port.list(c,'summary')};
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
