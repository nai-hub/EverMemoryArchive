// R16-06: two isolated engines and real I08 delivery; only the host's
// residency/permission lookup and the source traces are synthetic. No SDK.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {soulProvenance,portableTurn} from '../src/soul-provenance.mjs';
import {runtime} from '../src/runtime.mjs';
import {cognition,personalIntentions} from '../src/cognition.mjs';
import {personalGoals} from '../src/personal-goals.mjs';
import {delivery} from '../src/delivery.mjs';

const day=86400;
function fixture(t) {
  const blocked=new Set(),origins=new Map(),requests=[];
  let checking=false;
  function world(worldInstanceId,personaId,start) {
    let tick=start,serial=0;
    const store=openStore({file:':memory:',projectId:'r16',worldInstanceId,clock:()=>100000000});
    t.after(store.close);
    const {db,tx}=store;
    const run=(q,...a)=>db.prepare(q).run(...a);
    const get=(q,...a)=>db.prepare(q).get(...a);
    const actors=runtime(store);
    const peer=`friend-${worldInstanceId}`;
    const map=new Map([[personaId,'traveller'],[peer,'friend'],['stranger',`other-${worldInstanceId}`]]);
    for (const key of map.keys()) actors.register({personaId:key,profile:'test',tools:['recall']});
    db.exec(`CREATE TABLE world_seed(ref_key TEXT); INSERT INTO world_seed VALUES('synthetic');
      CREATE TABLE social_event_peers(eventId TEXT,personaId TEXT,peerId TEXT);
      CREATE TABLE world_calls(receipt_id TEXT,origin TEXT,response TEXT);`);
    const inputs=soulProvenance(db);
    const wakeId=actors.signal({personaId,sourceId:'life',contentRef:'initiative',deadline:100060000});
    assert.equal(actors.consume(wakeId).outcome,'queued');
    const c={...actors.claim(personaId),lifeV2:true};
    tx(()=>inputs.begin(c,{scene:{},plan:{},chatInbox:[],memoryCues:{}},{background:true,portableBackground:true}));
    assert.equal(portableTurn(db,c.turnId),true);
    const privateCtx={...c,turnId:'private',sessionId:'hidden-session',bindingVersion:1};
    const shared={...store,clock:()=>tick,person:actors.person,
      scopeOf:turn=>turn==='private'?privateCtx:actors.scopeOf(turn),
      soulFor:key=>map.get(key),localFor:soul=>[...map].find(([,s])=>s===soul)?.[0],
      soulAuthority:r=>{
        requests.push(r);
        if (checking || r.soulId!=='traveller' || blocked.has(r.worldInstanceId) || blocked.has(`${r.category}:${r.sourceId}`)) return false;
        const source=origins.get(r.worldInstanceId);
        checking=true;
        try {
          const owner=['commitment','intention'].includes(r.category)?source.goals:source.memory;
          return owner.permitsSoul(source.c.personaId,r.permissionVersion,r);
        } finally { checking=false; }
      },
      relationPeer:(event,key)=>get('SELECT peerId FROM social_event_peers WHERE eventId=? AND personaId=?',event,key)?.peerId};
    const open=()=>cognition(shared);
    const memory=open(),goals=personalGoals({...shared,memory});
    origins.set(worldInstanceId,{memory,goals,c});
    const events=delivery({...shared,ingest:memory.ingest});
    const emit=(type,visible,ctx=c,streamId)=>{
      const eventId=`event-${++serial}`,receiptId=`receipt-${serial}`;
      tx(()=>events.publish({...ctx,eventId,receiptId,type,visible,streamId,schemaVersion:1,rootEventId:eventId,occurredAt:tick}));
      return {eventId,receiptId};
    };
    const drain=()=>assert.equal(events.cutoff(personaId,get('SELECT max(seq) n FROM facts').n),true);
    const move=(to,ctx)=>emit('presence.moved',{status:'committed',action:'move',from:'码头',to},ctx);
    const say=()=>{
      const {eventId,receiptId}=emit('social.spoken',{status:'heard',speaker:'友人',place:'长桥',text:'不搬走发言原文',directed:true,muffled:false});
      tx(()=>{
        run('INSERT INTO social_event_peers VALUES(?,?,?)',eventId,personaId,peer);
        run('INSERT INTO world_calls VALUES(?,?,?)',receiptId,'{}',JSON.stringify({outcome:'committed',eventIds:[eventId],evidenceIds:['proof']}));
      });
      drain();
      return eventId;
    };
    const storeCog=(kind,subject,value,ctx=c)=>memory.remember(ctx,{operation:'store',kind,subject,value});
    const recall=(query,opts={},ctx=c)=>memory.recall(ctx,{query,...opts}).memories;
    return {db,tx,c,actors,privateCtx,peer,get,run,events,emit,move,drain,say,open,memory,goals,storeCog,recall,
      tick:()=>tick,advance:seconds=>{tick+=seconds;}};
  }
  const a=world('A','local',100000000),b=world('B','different',20);
  function packet(source,target,generation) {
    const common={soulId:'traveller',transferId:`transfer-${generation}`,generation,
      fromWorld:source.c.worldInstanceId,toWorld:target.c.worldInstanceId,sourceTick:source.tick(),
      seq:source.get('SELECT coalesce(max(seq),0) n FROM facts').n};
    const origin={...common,personaId:source.c.personaId,tick:source.tick()};
    const ctx={...common,personaId:target.c.personaId,tick:target.tick()};
    const data={memory:source.memory.soulSnapshot(origin),goals:source.goals.soulSnapshot(origin)};
    assert.deepEqual(JSON.parse(JSON.stringify(data)),data);
    const stageOnly=()=>target.tx(()=>{
      target.memory.stageSoul(ctx,data.memory);
      target.goals.stageSoul(ctx,data.goals);
    });
    const activate=(patch={})=>target.tx(()=>{
      const arrived={...ctx,tick:target.tick(),...patch};
      target.memory.activateSoul(arrived);
      target.goals.activateSoul(arrived);
    });
    const stage=()=>{stageOnly();activate();};
    return {data,ctx,stageOnly,activate,stage};
  }
  return {a,b,blocked,packet,requests};
}

test('R16-06 I08 cutoff + domain authorization, session isolation and atomic staging',t=>{
  const {a,b,blocked,packet}=fixture(t);
  a.move('隐私地点',a.privateCtx);
  a.emit('message.received',{speaker:'来信人',text:'秘密原文'},a.privateCtx);
  a.emit('object.changed',{status:'committed',action:'use',item:'书架',place:'小屋',text:'别人笔记'});
  a.storeCog('preference','隐藏偏好','私聊咖啡',a.privateCtx);
  a.storeCog('preference','口味','抹茶拿铁');
  a.memory.recordCognition({personaId:a.c.personaId,kind:'fact',subject:'无证据',value:'缺少许可'});
  a.drain();
  const {eventId}=a.move('白桦古城');
  assert.doesNotMatch(JSON.stringify(packet(a,b,2).data),/白桦古城/);
  a.drain();
  const first=packet(a,b,2);
  const payload=JSON.stringify(first.data);
  assert.doesNotMatch(payload,/隐私地点|秘密原文|别人笔记|隐藏偏好|私聊咖啡|缺少许可|hidden-session|lease-A/);
  assert.match(payload,/白桦古城/);
  assert.throws(()=>b.memory.stageSoul(first.ctx,first.data.memory),/TRANSACTION_REQUIRED/);
  assert.throws(()=>b.tx(()=>b.memory.stageSoul({...first.ctx,personaId:'stranger'},first.data.memory)),/FORBIDDEN/);
  assert.throws(()=>b.tx(()=>{
    b.memory.stageSoul(first.ctx,first.data.memory);
    b.goals.stageSoul(first.ctx,{...first.data.goals,digest:'changed'});
  }),/CONFLICT/);
  assert.equal(b.get('SELECT count(*) n FROM cognition_soul').n,0);
  first.stage();first.stage();
  assert.equal(b.get('SELECT count(*) n FROM cognition_history').n,0);
  assert.equal(b.get('SELECT count(*) n FROM cognition_soul WHERE sourceId=?',eventId).n,1);
  const reopened=b.open();
  const hits=reopened.emerge(b.c,'白桦古城').relevantMemories;
  assert.ok(hits.some(m=>m.pastWorld && m.description.to==='白桦古城' && m.shareable===false));
  assert.equal(b.recall('白桦古城')[0].assertion.state,'historical');
  for (const c of [b.privateCtx,{...b.c,isPublicRoom:true},{...b.c,personaId:'stranger'},{...b.c,permissionVersion:2}]) {
    assert.deepEqual(b.recall('白桦古城',{},c),[]);
    assert.deepEqual(b.recall('抹茶拿铁',{},c),[]);
  }
  blocked.add('A');
  assert.deepEqual(b.recall('白桦古城'),[]);
  assert.deepEqual(b.memory.emerge(b.c,'白桦古城').relevantMemories,[]);
  assert.equal(b.recall('抹茶拿铁')[0].value,'抹茶拿铁'); // independent self-knowledge
  assert.doesNotMatch(JSON.stringify(packet(b,a,3).data),/白桦古城/);
});

test('R16-06 same soul, new local refs, revise/forget and return without resurrection',t=>{
  const {a,b,packet}=fixture(t);
  const original=a.storeCog('preference','饮料','葡萄汽水');
  a.storeCog('wish','周末','拜访古塔');
  packet(a,b,2).stage();
  const revise=b.recall('葡萄汽水',{scope:'cognitions'})[0];
  const forget=b.memory.emerge(b.c).personaCognitions.wishes[0];
  assert.ok(revise.cognitionRef && forget.cognitionRef);
  assert.notEqual(revise.cognitionRef,original.cognitionRef);
  assert.equal(b.memory.remember(b.c,{operation:'forget',cognitionRef:original.cognitionRef}).status,'rejected');
  const entries=[{operation:'revise',cognitionRef:revise.cognitionRef,value:'现在喜欢柠檬茶'},
    {operation:'forget',cognitionRef:forget.cognitionRef}];
  assert.equal(b.memory.remember(b.c,{items:entries}).status,'batch');
  b.move('湖边小径');b.drain();
  const back=packet(b,a,3);
  assert.doesNotMatch(JSON.stringify(back.data),/葡萄汽水|拜访古塔/);
  back.stage();back.stage();
  assert.deepEqual(a.recall('葡萄汽水'),[]);
  assert.deepEqual(a.recall('拜访古塔'),[]);
  assert.equal(a.recall('柠檬茶')[0].value,'现在喜欢柠檬茶');
  assert.equal(a.recall('湖边小径')[0].description.to,'湖边小径');
  assert.equal(a.get("SELECT status FROM persona_cognitions WHERE kind='preference'").status,'superseded');
  assert.equal(a.get("SELECT status FROM persona_cognitions WHERE kind='wish'").status,'forgotten');
  packet(a,b,4).stage();
  assert.equal(b.recall('柠檬茶').length,1);
  assert.deepEqual(b.recall('拜访古塔'),[]);
});

test('R16-06 decay uses lived seconds and subsequent personal experiences, not epoch differences',t=>{
  const {a,b,packet}=fixture(t);
  const {eventId}=a.move('远山客栈');a.drain();
  a.advance(day);
  packet(a,b,2).stage();
  a.advance(500*day);
  b.advance(70*day);
  b.move('新站');b.drain();
  const back=packet(b,a,3);
  const record=back.data.memory.records.find(r=>r.sourceId===eventId && r.origin==='A');
  assert.equal(record.body.versionGap,1);
  assert.equal(record.body.ageSeconds,71*day);
  assert.equal(record.body.elapsedSeconds,71*day);
  back.stage();
  assert.deepEqual(a.recall('远山客栈',{depth:'surface'}),[]);
  const deep=a.recall('远山客栈')[0];
  assert.equal(deep.occurredAt,100000000);
  assert.equal(deep.ageSeconds,71*day);
  assert.equal(deep.clarity,'fuzzy_recalled');
  a.advance(20);
  const again=packet(a,b,4);
  const h=again.data.memory.records.find(r=>r.sourceId===eventId && r.origin==='A');
  assert.equal(h.body.elapsedSeconds,20);
  assert.equal(h.body.ageSeconds,71*day+20);
  assert.equal(h.body.recallCount,1);
  again.stage();
  assert.equal(b.recall('远山客栈',{depth:'surface'}).length,1);
});

test('R16-06 relationship evidence follows an identified friend, never a name or a channel',t=>{
  const {a,b,packet,blocked,requests}=fixture(t);
  const eventId=a.say();
  a.tx(()=>a.memory.recordRelation(a.c,{targetSubjectId:a.peer,eventId,evidenceId:'own-impression',source:'social.spoken',
    polarity:'positive',dimension:'trust',uncertain:false,occurredAt:a.tick(),interpretation:'她守信用'}));
  a.tx(()=>a.memory.recordRelation(a.privateCtx,{targetSubjectId:a.peer,eventId,evidenceId:'private-impression',source:'social.spoken',
    polarity:'positive',dimension:'trust',uncertain:false,occurredAt:a.tick(),interpretation:'私下的印象'}));
  const first=packet(a,b,2);
  assert.doesNotMatch(JSON.stringify(first.data),/不搬走发言原文|私下的印象/);
  first.stage();
  assert.equal(b.memory.relationView(b.c,b.peer).evidence.length,0);
  b.say();
  const read=()=>b.memory.relationView(b.c,b.peer).evidence;
  assert.ok(read().some(r=>r.interpretation==='她守信用' && r.subjectId===b.peer && r.pastWorld));
  assert.ok(b.goals.view(b.c).relations.some(r=>r.text==='她守信用' && !r.priorRef));
  assert.deepEqual(b.memory.relationView(b.c,'stranger').evidence,[]);
  assert.deepEqual(b.memory.relationView(b.privateCtx,b.peer).evidence,[]);
  const relation=requests.find(r=>r.category==='relation');
  const check=patch=>a.memory.permitsSoul(a.c.personaId,1,{...relation,...patch});
  const before=requests.length;
  a.tx(()=>a.actors.retireIdentity(a.c.personaId));
  assert.equal(check({}),true);
  assert.equal(check({version:relation.version+1}),false);
  assert.equal(check({peerSoul:'other-A'}),false);
  assert.equal(check({sourceId:'unknown'}),false);
  assert.equal(requests.length,before);
  a.tx(()=>a.run(`UPDATE social_event_peers SET peerId='stranger' WHERE eventId=?`,eventId));
  assert.equal(read().some(r=>r.pastWorld),false);
  a.tx(()=>a.run('UPDATE social_event_peers SET peerId=? WHERE eventId=?',a.peer,eventId));
  assert.ok(read().some(r=>r.pastWorld));
  blocked.add('A');
  assert.equal(read().some(r=>r.pastWorld),false);
});

test('R16-06 commitments and personal intentions are history, not executable plans',t=>{
  const {a,b,packet,blocked,requests}=fixture(t);
  const source=a.say();
  const intentions=personalIntentions(a.db);
  const record=(receiptId,ctx,eventId)=>a.run('INSERT INTO world_calls VALUES(?,?,?)',receiptId,
    JSON.stringify({...ctx,name:'rememberIntent'}),JSON.stringify({receiptId,outcome:'committed',
      visible:{status:'committed',revision:1},eventIds:eventId?[eventId]:[]}));
  a.tx(()=>{
    record('promise',a.c);
    a.goals.apply(a.c,{operation:'commit',text:'以后还书',deadline:a.tick()+3600},
      {source,peer:a.peer,goal:{action:'put',itemId:'cannot-carry',storageId:'old-box'}},'promise');
    record('letter',a.privateCtx);
    a.goals.apply(a.privateCtx,{operation:'commit',text:'秘密承诺',deadline:a.tick()+3600},
      {source,peer:a.peer,goal:{action:'say'}},'letter');
  });
  for (const [ctx,intentId,text] of [[a.c,'first','想学帆船'],[a.privateCtx,'second','秘密意愿']]) {
    const {receiptId,eventId}=a.emit('intent.changed',{operation:'create',status:'committed',text},ctx,intentId);
    a.tx(()=>{
      record(receiptId,ctx,eventId);
      intentions.save(ctx,{intentId,operation:'create',keep:true,text,scope:'personal',sourceEventId:ctx.turnId,revision:1,receiptId});
    });
  }
  a.drain();
  const first=packet(a,b,2);
  assert.doesNotMatch(JSON.stringify(first.data),/秘密承诺|秘密意愿|cannot-carry|old-box|hidden-session/);
  first.stage();
  const view=b.goals.view(b.c);
  assert.deepEqual(view.goalHistory.map(r=>r.text),['以后还书','想学帆船']);
  assert.deepEqual(view.commitments,[]);
  assert.doesNotMatch(JSON.stringify(view.goalHistory),/Ref|deadline|itemId/);
  assert.equal(b.get('SELECT count(*) n FROM commitments').n,0);
  const commitment=requests.find(r=>r.category==='commitment');
  const intention=requests.find(r=>r.category==='intention');
  a.tx(()=>a.actors.retireIdentity(a.c.personaId));
  const before=requests.length;
  for (const r of [commitment,intention]) {
    assert.equal(a.goals.permitsSoul(a.c.personaId,1,r),true);
    assert.equal(a.goals.permitsSoul(a.c.personaId,2,r),false);
    assert.equal(a.goals.permitsSoul(a.c.personaId,1,{...r,proof:'mismatch'}),false);
    assert.equal(a.goals.permitsSoul(a.c.personaId,1,{...r,purpose:'share'}),false);
  }
  assert.equal(a.goals.permitsSoul(a.c.personaId,1,{...commitment,revision:2}),false);
  assert.equal(a.goals.permitsSoul(a.c.personaId,1,{...commitment,commitmentId:'other'}),false);
  assert.equal(requests.length,before);
  assert.equal(b.goals.view(b.c).goalHistory.length,2);
  a.tx(()=>a.run(`UPDATE intent_scope SET sessionId='private' WHERE intentId='first'`));
  assert.deepEqual(b.goals.view(b.c).goalHistory.map(r=>r.category),['commitment']);
  a.tx(()=>a.run(`UPDATE world_calls SET response='{}' WHERE receipt_id='promise'`));
  assert.equal(b.goals.view(b.c).goalHistory,undefined);
  blocked.add('A');
  assert.equal(b.goals.view(b.c).goalHistory,undefined);
});

test('R16-06 transfer event keeps the observer perspective; no spurious action or new history',t=>{
  const {a,b,packet}=fixture(t);
  a.db.exec(`CREATE TABLE town_passages(receipt TEXT,eventId TEXT,tick INTEGER,kind TEXT,rootEventId TEXT)`);
  a.tx(()=>{
    const row={receipt:'left',eventId:'departure',kind:'resident.departed',tick:a.tick(),rootEventId:'transfer-root'};
    a.run('INSERT INTO town_passages VALUES(?,?,?,?,?)',row.receipt,row.eventId,row.tick,row.kind,row.rootEventId);
    a.events.residentFact(row,[a.c.personaId,a.peer].map(recipientRef=>({recipientRef,
      visible:{name:'甲',place:'白桦码头',self:recipientRef===a.c.personaId}})));
  });
  a.drain();
  const first=packet(a,b,2);
  first.stage();
  const own=b.recall('白桦码头')[0];
  assert.equal(own.description.self,true);
  assert.equal(own.source,'resident.departed');
  assert.equal(b.get('SELECT count(*) n FROM facts').n,0);
  a.events.drain();
  const observer=a.actors.signal({personaId:a.peer,sourceId:'life',contentRef:'initiative',deadline:100060000});
  assert.equal(a.actors.consume(observer).outcome,'queued');
  const other=a.recall('白桦码头',{}, {...a.actors.claim(a.peer),lifeV2:true});
  assert.equal(other[0].description.self,false);
});

test('R16-06 I02 trigger provenance: local reflection survives, personal label alone cannot declassify',t=>{
  const {a,b,packet,blocked}=fixture(t);
  const actor=a.c.personaId;
  const c=a.c,wakeId=c.triggerRef;
  assert.equal(a.storeCog('trait','性格','我有耐心',c).status,'remembered');
  a.storeCog('preference','来历不明','禁止跨域',{...c,triggerRef:'unverified'});
  a.storeCog('fact','见闻','曾经下雨',c);
  const event=a.move('蓝色海岸');
  a.drain();
  a.memory.recordCognition({personaId:actor,kind:'habit',subject:'沿海',value:'清晨散步',sourceEventId:event.eventId});
  a.tx(()=>a.run(`INSERT INTO cognition_summaries VALUES('sum','A',?,1,'','sleep','海边散心','["清晨"]',?,1,0)`,actor,JSON.stringify([event.eventId])));
  const first=packet(a,b,2);
  assert.doesNotMatch(JSON.stringify(first.data),/禁止跨域/);
  assert.ok(!JSON.stringify(first.data).includes(wakeId));
  first.stage();
  assert.equal(b.recall('海边散心')[0].category,'summary');
  assert.equal(b.recall('清晨散步')[0].kind,'habit');
  assert.equal(b.recall('曾经下雨')[0].kind,'fact');
  assert.equal(b.storeCog('trait','性格','我有耐心').status,'deduplicated');
  assert.equal(b.recall('我有耐心')[0].evidenceCount,2);
  blocked.add(`history:${event.eventId}`);
  assert.deepEqual(b.recall('海边散心'),[]);
  assert.deepEqual(b.recall('清晨散步'),[]);
  assert.deepEqual(b.recall('蓝色海岸'),[]);
  assert.equal(b.recall('曾经下雨').length,1);
  blocked.add('A');
  assert.deepEqual(b.recall('曾经下雨'),[]);
  assert.deepEqual(b.recall('海边散心'),[]);
  assert.deepEqual(b.recall('清晨散步'),[]);
  assert.equal(b.recall('我有耐心').length,1);
  blocked.delete('A');
  packet(b,a,3).stage();
  assert.equal(a.recall('我有耐心')[0].evidenceCount,2);
});

test('R16-06 full history beyond the working window; stale snapshot cannot reset arrival or recall',t=>{
  const {a,b,packet}=fixture(t);
  a.move('起点石碑');
  for (let n=0;n<90;n++) a.move(`石阶${n}`);
  a.drain();
  const first=packet(a,b,2);
  assert.equal(first.data.memory.records.filter(r=>r.category==='history').length,91);
  first.stage();
  b.advance(61);
  const oldest=b.recall('起点石碑')[0];
  assert.equal(oldest.ageSeconds,61);
  first.stage();
  const back=packet(b,a,3);
  assert.equal(back.data.memory.records[0].body.recallCount,1);
  back.stage();
  packet(a,b,4).stage();
  assert.throws(first.stage,/STALE_VERSION/);
  assert.equal(b.recall('起点石碑').length,1);
});

test('R16-06 per-source authorization follows real receipt, visibility and edits, not a stale copy',t=>{
  const {a,b,packet,requests}=fixture(t);
  const person=a.c.personaId;
  const {eventId}=a.move('潮汐灯塔');a.drain();
  const old=a.memory.recordCognition({personaId:person,kind:'habit',subject:'散步',value:'早晨观潮',sourceEventId:eventId});
  a.tx(()=>a.run(`INSERT INTO cognition_summaries VALUES('sum-test','A',?,1,'','sleep','山路札记','[]',?,1,0)`,person,JSON.stringify([eventId])));
  packet(a,b,2).stage();
  a.tx(()=>a.actors.retireIdentity(person));
  const checks=['history','summary','cognition'].map(category=>requests.find(r=>r.category===category));
  const before=requests.length;
  for (const r of checks) {
    assert.equal(a.memory.permitsSoul(person,1,r),true);
    assert.equal(a.memory.permitsSoul('stranger',1,r),false);
    assert.equal(a.memory.permitsSoul(person,1,{...r,purpose:'share'}),false);
    assert.equal(a.memory.permitsSoul(person,1,{...r,sourceId:'other'}),false);
    assert.equal(a.memory.permitsSoul(person,1,{...r,proof:'wrong'}),false);
  }
  assert.equal(requests.length,before);
  assert.doesNotMatch(JSON.stringify(requests),/潮汐灯塔|山路札记|早晨观潮|bindingVersion|sessionId|leaseId/);
  for (const q of ['潮汐灯塔','山路札记','早晨观潮']) assert.equal(b.recall(q).length,1);
  a.tx(()=>a.run(`UPDATE inbox SET filtered=1 WHERE eventId=?`,eventId));
  for (const q of ['潮汐灯塔','山路札记','早晨观潮']) assert.deepEqual(b.recall(q),[]);
  a.tx(()=>{
    a.run(`UPDATE inbox SET filtered=0 WHERE eventId=?`,eventId);
    a.run(`UPDATE cognition_summaries SET summaryText='另有记载' WHERE summaryId='sum-test'`);
    a.run(`UPDATE persona_cognitions SET status='forgotten' WHERE cognitionId=?`,old.cognitionId);
  });
  assert.deepEqual(b.recall('山路札记'),[]);
  assert.deepEqual(b.recall('早晨观潮'),[]);
  assert.equal(b.recall('潮汐灯塔').length,1);
  a.tx(()=>a.run(`UPDATE fact_scope SET sessionId='secret' WHERE eventId=?`,eventId));
  assert.deepEqual(b.recall('潮汐灯塔'),[]);
});

test('R16-06 activation reanchors once before arrival delivery, excluding STAGED waiting in both directions',t=>{
  const {a,b,packet}=fixture(t);
  a.move('长夜港');a.drain();a.advance(71);
  const first=packet(a,b,2);
  first.stageOnly();
  b.advance(300*day);
  assert.deepEqual(b.recall('长夜港'),[]);
  assert.throws(()=>first.activate({transferId:'other'}),/STALE_VERSION/);
  assert.throws(()=>first.activate({generation:3}),/STALE_VERSION/);
  assert.throws(()=>b.memory.activateSoul(first.ctx),/TRANSACTION_REQUIRED/);
  first.activate();
  b.advance(33);first.activate();
  const h=b.recall('长夜港',{depth:'surface'})[0];
  assert.equal(h.ageSeconds,104);
  b.advance(12);
  const back=packet(b,a,3);
  back.stageOnly();a.advance(400*day);back.activate();a.advance(9);
  assert.equal(a.recall('长夜港',{depth:'surface'})[0].ageSeconds,125);
});
