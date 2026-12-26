import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {legacyPolicy} from '../src/soul-migration.mjs';
import {digest} from '../src/runtime.mjs';
import {cognition,soulMemoryPolicy} from '../src/cognition.mjs';

const person={personaId:'p',permissionVersion:1,runtimeGeneration:2,state:'AWAY',enabled:1};
const note={persona:'p',permissionVersion:1,runtimeGeneration:1,receipt:'r',noteRef:'n',kind:'memo',audience:'owner'};
const cog={cognitionId:'c',kind:'profile',subject:'tea',value:'green',visibility:'personal',sourceEventId:'w',targetHint:null};
function fixture(t,edit='',name='rememberIntent') {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE turns(turnId,wakeId,personaId,rootEventId); INSERT INTO turns VALUES('t','w','p','root');
    CREATE TABLE stimuli(wakeId,personaId,permissionVersion,runtimeGeneration); INSERT INTO stimuli VALUES('w','p',1,1);
    CREATE TABLE wake_scope(wakeId,sessionId,bindingVersion,reminderId); INSERT INTO wake_scope VALUES('w',NULL,NULL,NULL);
    CREATE TABLE scope_proof(wakeId,proof);
    CREATE TABLE soul_turn_inputs(turnId,wakeId,personaId,permissionVersion,portable,restrictedBy);
    INSERT INTO soul_turn_inputs VALUES('t','w','p',1,1,NULL);
    CREATE TABLE native_calls(turnId,callId,digest,attemptId,state,receiptId);
    INSERT INTO native_calls VALUES('t','k','d','a','returned','r');
    CREATE TABLE town_tools(turnId,callId,receipt,result);
    INSERT INTO town_tools VALUES('t','k','r','{"status":"saved","noteRef":"n","kind":"memo","audience":"owner"}');
    CREATE TABLE world_calls(business_key,payload_digest,receipt_id,origin,response);
    CREATE TABLE intentions(intentId,personaId,permissionVersion,scope,sourceEventId,revision,text,active,expiresAt,receiptId);
    INSERT INTO intentions VALUES('i','p',1,'personal','t',1,'learn',1,10,'r');
    CREATE TABLE intent_scope(intentId,sessionId); INSERT INTO intent_scope VALUES('i','');
    CREATE TABLE facts(eventId,turnId,streamId,streamSeq,receiptId,kind,seq);
    INSERT INTO facts VALUES('e','t','i',1,'r','intent.changed',1),('s','t','x',1,'other','social.spoken',2);
    CREATE TABLE commitments(commitmentId,revision,owner,scope,source,peer,goal,description,deadline,withdrawn,receipt);
    CREATE TABLE social_event_peers(eventId,personaId,peerId); INSERT INTO social_event_peers VALUES('s','p','q');
    CREATE TABLE commitment_effects(commitmentId,evidenceId,eventId,occurredAt,receipt);
    CREATE TABLE commitment_actions(receipt,commitmentId,revision);
    CREATE TABLE cognition_soul_grants(cognitionId,permissionVersion,fingerprint,turnId);
    CREATE TABLE persona_cognitions(cognitionId,personaId,status,visibility,sourceSessionId,kind,subject,value,targetHint,sourceEventId);
    INSERT INTO persona_cognitions VALUES('c','p','active','personal',NULL,'profile','tea','green',NULL,'w')`);
  db.prepare("INSERT INTO cognition_soul_grants VALUES('c',1,?,'t')").run(digest(['p','profile','tea','green',null,'personal','w',null]));
  db.prepare("INSERT INTO commitments VALUES('g',1,'p',?,'s','q','{\"action\":\"say\"}','reply',30,0,'r')")
    .run(digest(['world','p',1,1,'',0]));
  db.prepare("INSERT INTO scope_proof VALUES('w',?)").run(digest(db.prepare('SELECT * FROM wake_scope').get()));
  const origin={name,worldInstanceId:'world',personaId:'p',turnId:'t',callId:'k',rootEventId:'root',permissionVersion:1,runtimeGeneration:1,attemptId:'a'};
  const visible=name==='remember'?{...cog,status:'remembered'}:{status:'committed',revision:1};
  db.prepare("INSERT INTO world_calls VALUES('b','d','r',?,?)").run(JSON.stringify(origin),JSON.stringify({visible,callId:'k',receiptId:'r',
    commandId:'cmd',businessKey:'b',payloadDigest:'d',outcome:'committed',eventIds:['e']}));
  db.exec(edit+'; PRAGMA query_only=ON');
  const bind={db,now:()=>12,tx:()=>{throw Error("READ_ONLY");},worldInstanceId:'world',person:()=>person,soulFor:x=>x,localFor:x=>x,clock:()=>12};
  const memory=cognition(bind);
  return legacyPolicy({...bind,policy:soulMemoryPolicy(bind,'cognition'),memory:{permitsSoul:(p,v,r)=>
    r.category==='history'?['s','e'].includes(r.sourceId):memory.permitsSoul(p,v,r)}});
}
const intention=m=>m.goal('p',1,'intention',{intentId:'i'},12,2);
const commitment=m=>m.goal('p',1,'commitment',{commitmentId:'g',revision:1},12,2);
test('旧意愿核对创建事实、到期、原生调用和输入范围',t=>{
  assert.equal(intention(fixture(t)).body.status,'expired');
  for (const edit of ["UPDATE intentions SET sourceEventId='other'","UPDATE native_calls SET attemptId='other'",
    "UPDATE scope_proof SET proof='x'","UPDATE intent_scope SET sessionId='private'","UPDATE native_calls SET state='pending'"])
    assert.equal(intention(fixture(t,edit)),null);
});
test('旧承诺绑定当时世代、社交对象与来源',t=>{
  assert.deepEqual(commitment(fixture(t)).sources,['s']);
  assert.equal(commitment(fixture(t,"UPDATE commitments SET scope='wrong'")),null);
  assert.equal(commitment(fixture(t,"DELETE FROM social_event_peers")),null);
});
test('旧主人笔记可见与本人携带分离，撤回或错人不能授权',t=>{
  const r=fixture(t,'UPDATE soul_turn_inputs SET portable=0').note(person,note,true);
  assert.equal(r.owner,true);assert.equal(r.self,false);
  for (const edit of ["UPDATE stimuli SET personaId='q'","UPDATE town_tools SET result=replace(result,'saved','withdrawn')"])
    assert.equal(fixture(t,edit).note(person,note,true).body,null);
});
test('认知原生回执匹配后去除唤醒标识，错误载荷不能携带',t=>{
  const read=edit=>fixture(t,edit,'remember').cognitionProof('p',1,cog,cog);
  assert.deepEqual(read(''),{sourceEventId:null});
  assert.equal(read("UPDATE native_calls SET digest='x'"),null);
  assert.equal(read("UPDATE world_calls SET response=replace(response,'green','black')"),null);
});
