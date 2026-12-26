// R17-21 / P03, P08, P10. Synthetic sources only; the personal registry,
// trigram index, turn, read projections, adoption and revocation are real.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {runtime,digest} from '../src/runtime.mjs';
import {personalMemory} from '../src/soul-memory.mjs';
import {soulProvenance} from '../src/soul-provenance.mjs';
import {cognition} from '../src/cognition.mjs';
import {createGate,fixturePolicy} from '../src/gate.mjs';

const day=86400,start=Date.UTC(2026,3,1)/1000,now=start+10*day;
const walk=(place,goal='和小雪散步')=>({action:'joint',status:'completed',goal,place});
const item=name=>({action:'take',status:'committed',item:name,place:'藏品室'});
const history=(source,description,occurredAt,version)=>({source,description,occurredAt,version,
  category:source==='activity.ended'?'activity':'action',importance:0.8,reachability:'vivid',recallCount:0});

// Bulk-load only newer interference, in a private :memory: registry. Avoid
// 100k journal flushes; use the production row layout, personal time and FTS terms.
function fill(registry,total) {
  const {db}=registry;
  const count=()=>db.prepare("SELECT count(*) n FROM memory_entries WHERE soulId='a' AND status='active'").get().n;
  const existing=count(),mark=db.prepare("SELECT watermark FROM memory_heads WHERE soulId='a'").get().watermark;
  const entry=db.prepare(`INSERT INTO memory_entries VALUES('a',?,'B',?,?,1,'active',?,1,?,?,?,?)`);
  const revision=db.prepare(`INSERT INTO memory_revisions VALUES('a',?,1,NULL,'active','self',?,?)`);
  const grant=db.prepare(`INSERT INTO memory_grants VALUES('a',?,1,1,1,0,0,1,'','B',?)`);
  const index=db.prepare(`INSERT INTO memory_terms(rowid,soulId,memoryId,terms) VALUES(?,'a',?,?)`);
  registry.tx(()=>{
    for(let i=1;i<=total-existing;i++) {
      const tick=start+5*day+i,sourceId=`filler-${i}`,category=i<=140?'cognition':'history';
      const id=digest(['a','B',category,sourceId]);
      // More than 512 later, strongly reinforced matches, plus unrelated rows.
      const body=category==='cognition' ? {kind:'fact',subject:'雪夜远足',value:`标记${i}`,visibility:'personal'} :
        i<=800 ? {...history('activity.ended',walk('常走的小径'),tick,i),importance:0.99,recallCount:80} :
          history('presence.moved',{action:'move',from:'南廊',to:'北廊'},tick,i);
      const json=JSON.stringify(body);
      const {lastInsertRowid}=entry.run(id,category,sourceId,mark+i,tick-start,mark+i,tick,tick-start);
      revision.run(id,json,sourceId);grant.run(id,sourceId);
      index.run(lastInsertRowid,id,json.normalize('NFKC').toLowerCase());
    }
    db.prepare("UPDATE memory_heads SET watermark=? WHERE soulId='a'").run(mark+total-existing);
  });
  assert.equal(count(),total);
}

function fixture(t,total) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'r17-scale-'));
  const open=worldInstanceId=>openStore({file:':memory:',worldInstanceId,projectId:'scale',clock:()=>now*1000});
  const registry=open('registry'),local=open('B'),{db}=registry;
  t.after(()=>{local.close();registry.close();tmp.remove();});
  const actors=runtime(local);
  createGate({...local,policy:fixturePolicy,authorize:()=>false});
  db.exec("CREATE TABLE soul_registry(soulId TEXT PRIMARY KEY); INSERT INTO soul_registry VALUES ('a'),('b')");
  const domain=personalMemory({store:registry,folder:tmp.path,create:true});
  for(const id of ['a','b']) {
    actors.register({personaId:id,profile:'同名',tools:['recall']});
    registry.tx(()=>domain.birth(id,'B',id,start));
  }
  const port=domain.world('B',p=>p.generation===1,id=>id);
  port.bind(local.db,()=>now);
  local.db.exec(`CREATE TABLE town_presence(personaId,soulId,generation,state);
    INSERT INTO town_presence VALUES('a','a',1,'PRESENT'),('b','b',1,'PRESENT');
    CREATE TABLE native_calls(turnId,callId,digest,attemptId,state,PRIMARY KEY(turnId,callId));`);
  const provenance=soulProvenance(local.db);
  const wake=actors.signal({personaId:'a',sourceId:'scale',contentRef:'initiative',deadline:now*1000+60000});
  actors.confirm(actors.consume(wake));
  const c={...actors.claim('a'),attemptId:'synthetic'};
  local.tx(()=>provenance.begin(c,{scene:{},plan:{},chatInbox:[],memoryCues:{}},{background:true,portableBackground:true}));
  const tx=fn=>port.transaction(local,fn);
  const put=(category,sourceId,body,tick,patch={},personaId='a')=>tx(()=>port.put({personaId},
    {category,sourceId,body,tick,independent:true,...patch}));
  let version=0;
  const event=(id,description,tick,patch,who)=>put('history',id,
    history(description.item?'item.transferred':'activity.ended',description,tick,++version),tick,patch,who);
  const summary=(id,summaryText,semanticTags,rows,associations=[])=>put('summary',id,
    {summaryText,semanticTags,createdAt:start+3*day,sourceEventIds:rows.map(r=>r.memoryId),associations},
    start+3*day,{sources:rows.map(r=>({category:'history',sourceId:r.id}))});
  // An older session-only record and a different owner with the same name
  // preclude claiming a lifetime first or identifying the actor by text.
  event('session',walk('受限原件','和小雪散步 青瓷'),start+1,{session:'sealed',independent:false});
  event('other',walk('他人原件','和小雪散步 青瓷'),start+2,{},'b');
  const first=event('first',walk('旧钟楼'),start+100);
  const exception=event('exception',walk('白鹭桥'),start+day+123);
  event('vessel',item('青瓷'),start+day+130);
  event('kitchen',item('灶台'),start+day+140);
  // The earlier willingness is explicit in a completed choice, not inferred
  // from attendance or recovered from an obsolete cognition revision.
  event('before',{...walk('山口','我愿意雪夜远足'),choice:'support',topic:'雪夜远足',context:'结冰前'},start+day+150);
  put('cognition','now',{kind:'preference',subject:'雪夜远足',value:'如今不愿再冒险',visibility:'personal',salience:0.9},start+2*day);
  summary('overview','河湾散步近况：多次同行，曾改道',['河湾纪行'],[{id:'first',...first},{id:'exception',...exception}]);
  const seed=event('seed',item('铜制风铃'),start+2*day+10);
  const linked=event('linked',item('紫藤花笺'),start+2*day+20);
  const far=event('far',item('第二跳物件'),start+2*day+30);
  summary('bridge','往日物件整理',[],[{id:'seed',...seed},{id:'linked',...linked},{id:'far',...far}],
    [{from:seed.memoryId,to:linked.memoryId,weight:0.9},{from:linked.memoryId,to:far.memoryId,weight:0.8}]);
  fill(registry,total);
  const candidates=new Map();
  let reads=0,rows=0,serial=0;
  const track=fn=>(...args)=>{
    const result=fn(...args);reads++;rows+=result.length;
    for(const r of result) candidates.set(r.memoryId,r.sourceId);
    return result;
  };
  const memory=cognition({...local,tx,clock:()=>now,person:actors.person,
    personal:{...port,list:track(port.list),ownCognitions:track(port.ownCognitions)}});
  const recall=(query,scope='all')=>tx(()=>{
    const args={query,scope,depth:'deep'},callId=`call-${++serial}`;
    local.db.prepare("INSERT INTO native_calls VALUES(?,?,?,?,'pending')").run(c.turnId,callId,digest(['recall',args]),c.attemptId);
    const out=memory.recall({...c,callId},args);
    local.db.prepare("UPDATE native_calls SET state='returned' WHERE callId=?").run(callId);
    return out;
  });
  const emerge=query=>memory.emerge(c,query,{bionicMemory:true,promptCompact:true,focalText:query});
  const attempts=()=>local.db.prepare('SELECT count(*) n FROM gate_attempt').get().n;
  const reinforced=id=>db.prepare("SELECT count(*) n FROM memory_reinforcement WHERE soulId='a' AND memoryId=?").get(id).n;
  const adopted=id=>!!local.db.prepare('SELECT 1 FROM soul_turn_sources WHERE turnId=? AND sourceId=?').get(c.turnId,id);
  const failures=[];
  function check(ok,label) {if(!ok) failures.push(label);}
  // Aggregate failures only after every independent query so a missed first
  // record does not hide regressions in short cues, permissions or adoption.
  function measure(label,fn,targets={},forbidden=[]) {
    candidates.clear();reads=rows=0;
    const before=attempts(),at=performance.now(),out=fn(),ms=performance.now()-at;
    const fragments=out.memories ? [...out.memories,...(out.associatedMemories??[])] :
      [...out.workingMemory,...out.relevantMemories];
    const wire=JSON.stringify(out),bytes=Buffer.byteLength(wire),gate=attempts()-before;
    // [seen at the personal port, one-based output rank]; zero means absent.
    const positions={},sources=new Set(candidates.values());
    for(const [id,marker] of Object.entries(targets)) {
      const rank=fragments.findIndex(m=>JSON.stringify(m).includes(marker))+1;
      positions[id]=[Number(sources.has(id)),rank];
      check(rank>0,`${label}:${id} missing`);
    }
    check(!sources.has('session') && !sources.has('other'),`${label}:unauthorized candidate`);
    check(!['受限原件','他人原件',...forbidden].some(marker=>wire.includes(marker)),`${label}:forbidden`);
    check(gate===0 && reads<=32 && rows<=8192 && bytes<=16384 && fragments.length<=16,`${label}:bounds`);
    t.diagnostic(JSON.stringify({total,label,reads,rows,candidates:candidates.size,taken:fragments.length,
      positions,ms:+ms.toFixed(2),bytes,gate}));
    return out;
  }
  return {db,local,measure,check,failures,recall,emerge,reinforced,adopted,seed,linked,exception,
    adopt:memoryCues=>tx(()=>memory.adopt(c,{memoryCues})),
    forget:(category,id)=>put(category,id,null,now,{expectedRevision:1,status:'forgotten'})};
}

for(const total of [1000,10000,100000]) test(`R17-21 · ${total} personal entries, fixed clues and budget`,t=>{
  const f=fixture(t,total),{check,measure,recall,emerge}=f;
  const first=measure('earliest-available',()=>recall('第一次 小雪 散步'),{first:'旧钟楼'});
  check(first.memories[0]?.description?.place==='旧钟楼','earliest available must rank first');
  check(!/生平第一次|人生首次/.test(JSON.stringify(first)),'unsupported lifetime first');
  const general=measure('variety',()=>recall('小雪 散步'),{first:'旧钟楼',exception:'白鹭桥'});
  check(general.memories.filter(m=>m.description?.place==='常走的小径').length===1,'frequent outcome monopolized recall');
  measure('combined',()=>recall('小雪 白鹭桥 散步'),{exception:'白鹭桥'},['常走的小径']);
  const dated=measure('date',()=>recall('2026-04-02 小雪 散步'),{exception:'白鹭桥'});
  check(dated.memories.some(m=>m.occurredAt===start+day+123 && m.description?.place==='白鹭桥'),'UTC occurrence');
  measure('short',()=>recall('青瓷'),{vessel:'青瓷'});
  measure('synonym',()=>recall('下厨'),{kitchen:'灶台'});
  measure('dated-synonym',()=>recall('2026-04-02 下厨'),{kitchen:'灶台'});
  measure('first-synonym',()=>recall('第一次 下厨'),{kitchen:'灶台'});
  measure('tag',()=>recall('河湾纪行'),{overview:'多次同行'});
  const before=f.reinforced(f.exception.memoryId);
  measure('overview',()=>recall('河湾散步近况'),{overview:'多次同行'},['白鹭桥','旧钟楼','常走的小径']);
  check(f.reinforced(f.exception.memoryId)===before,'overview reinforced original');
  measure('follow-reference',()=>recall('2026-04-02 河湾纪行'),{exception:'白鹭桥'},['旧钟楼','常走的小径']);
  measure('exception',()=>recall('白鹭桥'),{exception:'白鹭桥'});
  measure('change',()=>recall('雪夜远足'),{before:'我愿意雪夜远足',now:'如今不愿再冒险'});
  measure('cognition-intersection',()=>recall('雪夜远足 冒险','cognitions'),{now:'如今不愿再冒险'},['标记']);
  measure('current',()=>recall('雪夜远足','cognitions'),{now:'如今不愿再冒险'},['我愿意雪夜远足']);
  measure('I03-change',()=>emerge('雪夜远足'),{before:'雪夜远足'});
  const cue=()=>emerge('铜制风铃');
  const targets={seed:'铜制风铃',linked:'紫藤花笺'};
  const view=measure('I03-linked',cue,targets,['第二跳物件']);
  for(const [id,marker] of Object.entries(targets)) {
    check(view.relevantMemories.filter(m=>m.what?.includes(marker)).length===1,`I03:${id} expected once in relevant memories`);
  }
  check(!f.reinforced(f.seed.memoryId) && !f.reinforced(f.linked.memoryId),'scan reinforced');
  f.adopt(view);f.adopt(view);
  check(['seed','linked','bridge'].every(f.adopted) && !f.adopted('far'),'I03:one-hop source proof');
  check(f.reinforced(f.seed.memoryId)===1 && f.reinforced(f.linked.memoryId)===1,'one reinforcement per adopted history');
  f.forget('summary','bridge');
  measure('I03-unlinked',cue,{seed:'铜制风铃'},['紫藤花笺','第二跳物件']);
  f.forget('history','seed');
  measure('forgotten',()=>recall('铜制风铃'),{},['铜制风铃','紫藤花笺']);
  f.forget('history','exception');
  measure('revoked-summary',()=>recall('河湾纪行'),{},['多次同行','白鹭桥']);
  measure('restricted',()=>recall('受限原件'));
  measure('same-name',()=>recall('他人原件'));
  f.local.db.exec("UPDATE people SET enabled=0 WHERE personaId='a'");
  const disabled=measure('disabled',()=>recall('青瓷'),{},['青瓷']);
  check(disabled.memories.length===0,'disabled returned data');
  f.local.db.exec("UPDATE people SET enabled=1 WHERE personaId='a'");
  // Fault injection only in this disposable in-memory index, after all writes.
  f.db.exec('ALTER TABLE memory_terms RENAME TO unavailable_terms');
  const missing=measure('index-offline',()=>recall('青瓷'));
  measure('offline-date',()=>recall('2026-04-02'),{vessel:'青瓷'});
  check(missing.incomplete===true,'missing index not reported');
  assert.deepEqual(f.failures,[]);
});
