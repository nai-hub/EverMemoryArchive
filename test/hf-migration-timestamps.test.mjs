import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {sdk,world,card,create,tool} from './ab-fixture.mjs';
import {universeFixture} from './r16-universe-fixture.mjs';
import {legacyPolicy,migrateMemory,previewMemory} from '../src/soul-migration.mjs';
import {personalMemory} from '../src/soul-memory.mjs';
import {cognition,soulMemoryPolicy} from '../src/cognition.mjs';
import {digest} from '../src/runtime.mjs';
import {openStore} from '../src/store.mjs';
import {openUniverse} from '../src/universe.mjs';
import {checkMemoryStartup,protectUniverse,verifyUniverse} from '../src/town-archive.mjs';
import {acquireWriter} from '../src/town-maintenance.mjs';

test('HF-16/17 · legacyPolicy 对 note/intention/commitment 返回精确秒级 tick', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE turns(turnId,wakeId,personaId,rootEventId); INSERT INTO turns VALUES('t','w','p','root');
      CREATE TABLE stimuli(wakeId,personaId,permissionVersion,runtimeGeneration); INSERT INTO stimuli VALUES('w','p',1,1);
      CREATE TABLE wake_scope(wakeId,sessionId,bindingVersion,reminderId); INSERT INTO wake_scope VALUES('w',NULL,NULL,NULL);
      CREATE TABLE scope_proof(wakeId,proof);
      CREATE TABLE soul_turn_inputs(turnId,wakeId,personaId,permissionVersion,portable,restrictedBy);
      INSERT INTO soul_turn_inputs VALUES('t','w','p',1,1,NULL);
      CREATE TABLE native_calls(turnId,callId,digest,attemptId,state,receiptId);
      INSERT INTO native_calls VALUES('t','k','d','a','returned','r');
      CREATE TABLE town_tools(turnId,callId,receipt,result);
      INSERT INTO town_tools VALUES('t','k','r','{"status":"saved","noteRef":"n","kind":"diary","audience":"owner"}');
      CREATE TABLE world_calls(business_key,payload_digest,receipt_id,origin,response);
      CREATE TABLE intentions(intentId,personaId,permissionVersion,scope,sourceEventId,revision,text,active,expiresAt,receiptId);
      INSERT INTO intentions VALUES('i','p',1,'personal','t',1,'learn',1,1798002000,'r');
      CREATE TABLE intent_scope(intentId,sessionId); INSERT INTO intent_scope VALUES('i','');
      CREATE TABLE facts(eventId,turnId,streamId,streamSeq,receiptId,kind,occurredAt,seq);
      INSERT INTO facts VALUES('e','t','i',1,'r','intent.changed',1798000123,1),('s','t','x',1,'other','social.spoken',1798000456,2);
      CREATE TABLE commitments(commitmentId,revision,owner,scope,source,peer,goal,description,deadline,withdrawn,receipt);
      CREATE TABLE social_event_peers(eventId,personaId,peerId); INSERT INTO social_event_peers VALUES('s','p','q');
      CREATE TABLE commitment_effects(commitmentId,evidenceId,eventId,occurredAt,receipt);
      CREATE TABLE commitment_actions(receipt,commitmentId,revision);
      CREATE TABLE cognition_soul_grants(cognitionId,permissionVersion,fingerprint,turnId);
      CREATE TABLE persona_cognitions(cognitionId,personaId,status,visibility,sourceSessionId,kind,subject,value,targetHint,sourceEventId);`);
    db.prepare("INSERT INTO commitments VALUES('g',1,'p',?,'s','q','{\"action\":\"say\"}','reply',1798009999,0,'r')")
      .run(digest(['world','p',1,1,'',0]));
    db.prepare("INSERT INTO scope_proof VALUES('w',?)").run(digest(db.prepare('SELECT * FROM wake_scope').get()));
    db.exec('PRAGMA query_only=ON');
    const person = {personaId:'p',permissionVersion:1,runtimeGeneration:1,state:'PRESENT',enabled:1};
    const noteRow = {persona:'p',permissionVersion:1,runtimeGeneration:1,receipt:'r',noteRef:'n',kind:'diary',title:'标题',text:'内容',progress:null,dueAt:null,at:1798000789,audience:'owner'};
    const mk = name => {
      const origin = {name,worldInstanceId:'world',personaId:'p',turnId:'t',callId:'k',rootEventId:'root',permissionVersion:1,runtimeGeneration:1,attemptId:'a'};
      const visible = {status:'committed',revision:1};
      const bind = {db,now:()=>1798001000000,tx:()=>{throw Error('READ_ONLY');},worldInstanceId:'world',person:()=>person,soulFor:x=>x,localFor:x=>x,clock:()=>1798001000};
      const memory = cognition(bind);
      return {bind,origin,visible,memory};
    };
    db.exec('PRAGMA query_only=OFF');
    const origin = {name:'rememberIntent',worldInstanceId:'world',personaId:'p',turnId:'t',callId:'k',rootEventId:'root',permissionVersion:1,runtimeGeneration:1,attemptId:'a'};
    db.prepare("INSERT INTO world_calls VALUES('b','d','r',?,?)").run(JSON.stringify(origin), JSON.stringify({
      visible:{status:'committed',revision:1},callId:'k',receiptId:'r',commandId:'cmd',businessKey:'b',payloadDigest:'d',outcome:'committed',eventIds:['e']
    }));
    db.exec('PRAGMA query_only=ON');
    const {bind,memory} = mk('rememberIntent');
    const policy = legacyPolicy({...bind,policy:soulMemoryPolicy(bind,'cognition'),memory:{permitsSoul:(p,v,r)=>
      r.category==='history'?['s','e'].includes(r.sourceId):memory.permitsSoul(p,v,r)}});
    assert.equal(policy.note(person,noteRow,true).tick, 1798000789);
    assert.equal(policy.goal('p',1,'intention',{intentId:'i'},1798001000,2).tick, 1798000123);
    assert.equal(policy.goal('p',1,'commitment',{commitmentId:'g',revision:1},1798001000,2).tick, 1798000456);
  } finally {
    db.close();
  }
});

test('HF-16/17 · 未来 0.6.13 → 0.6.15 迁移：已穿越角色 identity generation/tick 与认知 formedTick/摘要/交流/朋友圈全量精确', async t => {
  const home = mkdtempSync(join(tmpdir(),'ema-hf-mig-'));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const folder = join(home,'data'), projectId = 'default_project';
  mkdirSync(folder,{recursive:true,mode:0o700});
  const oldPkg = resolve('dist/ema-friends-kTc7a2/package/workbenches/ema-friends/lib-v0613/engine');
  const {openUniverse: open0613} = await import(join(oldPkg,'universe.mjs'));
  const {chatCatalogVersion} = await import(join(oldPkg,'tool-catalog.mjs'));
  let now = Date.UTC(2026,11,20,10,0,0);
  const actions = [];
  const boot0613 = () => open0613({folder,projectId,automatic:false,clock:()=>now,
    options:{world,card,sdk,catalogVersion:chatCatalogVersion,async generate({wire,permit}){
      assert.ok(permit(Buffer.byteLength(wire)));
      return {inputUnits:100,outputUnits:30,value:[actions.shift()??sdk.assistantText('')]};
    }}});
  const req0613 = async (api,op,w,body) => {
    const headers = {'content-type':'application/json'};
    if (w) Object.assign(headers,{'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
    const r = await api.handle({method:body?'POST':'GET',path:'/town/'+op,headers,body:body && {requestId:randomUUID(),...body}});
    assert.equal(r.status,200,r.body?.error);
    return r.body;
  };
  let api = await boot0613();
  await req0613(api,'world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  now += 60_000;
  await req0613(api,'world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [wA, wB] = (await req0613(api,'worlds')).worlds;
  await req0613(api,'create',wA,{...create('alice'),version:(await req0613(api,'state',wA)).version});
  const sA0 = await req0613(api,'state',wA);
  const room = sA0.people[0].session;
  await req0613(api,'message',wA,{version:sA0.version,room,text:'第一封私信',mention:null});
  actions.push(tool('readChat',{}), tool('sendChat',{room,text:'已读回执回复'}));
  await api.pulse(1);
  now += 60_000;
  // 转发到世界 B
  const preview = await req0613(api,'world/transfer/preview',wB);
  const cand = preview.candidates.find(x => x.name === 'alice');
  await req0613(api,'world/transfer',wB,{generation:cand.generation,ref:cand.ref,source:cand.source,target:preview.target});
  await api.pulse(1);
  await api.close();

  // 在 0.6.13 源世界插入 persona_cognitions (含 supersedesId 链 + superseded) 与 cognition_summaries
  const fileA = join(folder,'worlds',wA.worldInstanceId,'town.sqlite');
  const unlockRoot = acquireWriter(folder), unlockA = acquireWriter(join(folder,'worlds',wA.worldInstanceId));
  let t1, t2, tSum, tEx;
  try {
    const dbA = new DatabaseSync(fileA);
    try {
      const pv = dbA.prepare("SELECT permissionVersion FROM people WHERE personaId='alice'").get().permissionVersion;
      const baseTick = dbA.prepare('SELECT tick FROM world_clock').get().tick - 100;
      t1 = baseTick; t2 = baseTick + 30; tSum = baseTick + 40;
      tEx = dbA.prepare("SELECT at FROM town_messages WHERE sender='alice' ORDER BY seq DESC LIMIT 1").get().at;
      dbA.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,createdAt,updatedAt,status)
        VALUES('c_root','alice','preference','drink','绿茶',?,?,'superseded')`).run(t1*1000, t1*1000);
      dbA.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,createdAt,updatedAt,supersedesId,status)
        VALUES('c_rev','alice','preference','drink','乌龙茶',?,?, 'c_root','active')`).run(t2*1000, t2*1000);
      dbA.prepare(`INSERT INTO cognition_summaries VALUES(?,?,?,?, '', 'sleep', '海边记忆整理', '["散步"]', '[]', ?, 0)`).run(
        randomUUID(), wA.worldInstanceId, 'alice', pv, tSum*1000
      );
    } finally {dbA.close();}
  } finally {unlockA(); unlockRoot();}

  const plan = previewMemory({folder,projectId});
  assert.equal(plan.ready,true,JSON.stringify(plan));
  await protectUniverse({folder,projectId}, async batch => {
    const verified = verifyUniverse({folder,projectId,name:batch.name,current:true});
    assert.equal(verified.status,'verified');
    const active = await migrateMemory({folder,projectId,expectedDigest:plan.digest,backup:batch,locksHeld:true});
    assert.equal(active.status,'ACTIVE');
  });

  checkMemoryStartup({folder,projectId});
  const store = openStore({file:join(folder,'universe.sqlite'),projectId,worldInstanceId:'ema-universe-v1'});
  try {
    const idRow = store.db.prepare("SELECT * FROM memory_entries WHERE category='identity'").get();
    assert.equal(idRow.generation, 2);
    assert.ok(Number.isSafeInteger(idRow.tick) && idRow.elapsed === 0);

    const cogActive = store.db.prepare(`SELECT e.tick,e.elapsed,r.body FROM memory_entries e
      JOIN memory_revisions r USING(soulId,memoryId,revision)
      WHERE e.category='cognition' AND e.status='active'`).get();
    assert.equal(cogActive.tick, t2);
    assert.equal(JSON.parse(cogActive.body).formedTick, t1);

    const cogOld = store.db.prepare("SELECT tick,status FROM memory_entries WHERE category='cognition' AND sourceId='c_root'").get();
    assert.equal(cogOld.status,'superseded');
    assert.equal(cogOld.tick, t1);

    const sumRow = store.db.prepare("SELECT tick FROM memory_entries WHERE category='summary'").get();
    assert.equal(sumRow.tick, tSum);

    const exRow = store.db.prepare("SELECT tick FROM memory_entries WHERE category='exchange'").get();
    assert.equal(exRow.tick, tEx);
  } finally {store.close();}

  // 确认通过 0.6.15 openUniverse growth page 读取全部返回 exact 且不含“不详”
  const u = await openUniverse({folder,projectId,automatic:false,clock:()=>now,options:{world,card,sdk,generate:async()=>{throw Error('unexpected');}}});
  try {
    const worlds = (await u.handle({method:'GET',path:'/town/worlds'})).body.worlds;
    const dst = worlds.find(x => x.worldInstanceId === wB.worldInstanceId);
    const headers = {'content-type':'application/json','x-ema-world':dst.worldInstanceId,'x-ema-scope':dst.scope,'x-ema-generation':String(dst.runGeneration)};
    for (const tab of ['profile','growth','memory']) {
      const res = await u.handle({method:'POST',path:'/town/growth',headers,body:{schemaVersion:2,id:'alice',tab,cursor:null}});
      assert.equal(res.status,200);
      assert.ok(res.body.items.length > 0, tab);
      for (const item of res.body.items) {
        assert.equal(item.precision,'exact');
        assert.ok(Number.isSafeInteger(item.at));
        assert.doesNotMatch(item.source,/不详/);
      }
    }
  } finally {await u.close();}
});

test('HF-16/17 · 遗留 0.6.14 ACTIVE 库前向兼容幂等回填：dry-run、openUniverse 自动修复、对照组零变动与严格幂等', async t => {
  const f = await universeFixture(t);
  const {req, list, add, read} = f;
  await req('world/create', null, {presetId:'preset.seaside',version:'1.0.0'});
  f.advance(100);
  await req('world/create', null, {presetId:'preset.seaside',version:'1.0.0'});
  f.advance(100);
  const [a, b] = await list();
  const aId = a.worldInstanceId, bId = b.worldInstanceId;
  await add(a, 'alice');
  await req('world/transfer', b, await f.command(b, 'alice'));
  const [{soulId}] = read(b, "SELECT soulId FROM town_presence WHERE personaId='alice'");
  await f.close();

  const {folder, projectId, clock} = f.config;
  const unlock = acquireWriter(folder);
  let cog1Tick, cog2Tick, sumTick, ctrlSelfId, ctrlGen0Id;
  try {
    const store = openStore({file:join(folder,'universe.sqlite'),projectId,worldInstanceId:'ema-universe-v1',clock});
    try {
      const mem = personalMemory({store,folder});
      const seg1 = store.db.prepare('SELECT * FROM life_segments WHERE soulId=? AND generation=1').get(soulId);
      cog1Tick = seg1.startTick + 10;
      cog2Tick = seg1.startTick + 25;
      sumTick = seg1.startTick + 30;
      store.tx(() => {
        const c1 = mem.commit({soulId,generation:1,origin:aId,category:'cognition',sourceId:'cog_src_1',owner:true,self:true,
          permissionVersion:1,tick:cog1Tick,body:{kind:'preference',subject:'tea',value:'green',createdAt:cog1Tick*1000,updatedAt:cog1Tick*1000}},randomUUID());
        const c2 = mem.commit({soulId,generation:1,origin:aId,category:'cognition',sourceId:'cog_src_2',owner:true,self:true,
          permissionVersion:1,tick:cog2Tick,body:{kind:'preference',subject:'tea',value:'oolong',supersedesId:'cog_src_1',createdAt:cog2Tick*1000,updatedAt:cog2Tick*1000}},randomUUID());
        const s1 = mem.commit({soulId,generation:1,origin:aId,category:'summary',sourceId:'sum_src_1',owner:true,self:false,
          permissionVersion:1,tick:sumTick,body:{summaryText:'summary',semanticTags:[],sourceEventIds:[],createdAt:sumTick*1000}},randomUUID());
        // 对照组 1：author='self' 且 tick=null
        const ctrlSelf = mem.commit({soulId,generation:1,origin:aId,category:'cognition',sourceId:'ctrl_self',owner:true,self:true,
          permissionVersion:1,tick:null,body:{kind:'preference',subject:'snack',value:'cake',createdAt:(seg1.startTick+5)*1000,updatedAt:(seg1.startTick+5)*1000}},randomUUID());
        ctrlSelfId = ctrlSelf.memoryId;
        assert.ok(c1.memoryId && c2.memoryId && s1.memoryId);
      });
    } finally {store.close();}
  } finally {unlock();}

  // 构造遗留 0.6.14 状态：identity origin=bId 且误设为 generation=1/tick=null，cognition/summary author='migration'/tick=null/elapsed=-1
  // 以及对照组 2：generation=0 且 tick=null (author='migration')
  const udb = new DatabaseSync(join(folder,'universe.sqlite'));
  const tdb = new DatabaseSync(join(folder,'worlds',aId,'town.sqlite'));
  try {
    const seg1 = udb.prepare('SELECT * FROM life_segments WHERE soulId=? AND generation=1').get(soulId);
    udb.exec('BEGIN IMMEDIATE');
    udb.prepare("UPDATE memory_entries SET origin=?, generation=1, tick=NULL, elapsed=-1, ageAnchor=0 WHERE soulId=? AND category='identity'").run(bId,soulId);
    udb.prepare("UPDATE memory_timeline SET generation=1, elapsed=-1 WHERE soulId=? AND category='identity'").run(soulId);
    udb.prepare("UPDATE memory_entries SET tick=NULL, elapsed=-1, ageAnchor=0 WHERE soulId=? AND sourceId IN ('cog_src_1','cog_src_2','sum_src_1')").run(soulId);
    udb.prepare("UPDATE memory_timeline SET elapsed=-1 WHERE soulId=? AND memoryId IN (SELECT memoryId FROM memory_entries WHERE soulId=? AND sourceId IN ('cog_src_1','cog_src_2','sum_src_1'))").run(soulId,soulId);
    udb.prepare("UPDATE memory_revisions SET author='migration' WHERE soulId=? AND memoryId IN (SELECT memoryId FROM memory_entries WHERE soulId=? AND (category='identity' OR sourceId IN ('cog_src_1','cog_src_2','sum_src_1')))").run(soulId,soulId);

    tdb.prepare(`INSERT INTO cognition_summaries(worldInstanceId, sleepActivityId, summaryId, personaId, permissionVersion, session, summaryText, semanticTags, sourceEventIds, createdAt)
      VALUES(?, 'sleep_1', 'sum_revoked', 'alice', 1, '', 'summary', '[]', '[]', ?)`).run(aId, sumTick*1000);
    const wm = udb.prepare('SELECT watermark FROM memory_heads WHERE soulId=?').get(soulId).watermark + 1;
    ctrlGen0Id = digest([soulId, aId, 'cognition', 'ctrl_gen0']);
    const revSumId = digest([soulId, aId, 'summary', 'sum_revoked']);
    udb.prepare('UPDATE memory_heads SET watermark=? WHERE soulId=?').run(wm + 1, soulId);
    udb.prepare(`INSERT INTO memory_entries VALUES(?, ?, ?, 'summary', 'sum_revoked', 1, 'revoked', ?, 1, -1, 0, NULL, 0)`).run(soulId, revSumId, aId, wm);
    udb.prepare(`INSERT INTO memory_revisions VALUES(?, ?, 1, NULL, 'revoked', 'migration', NULL, 'cmd_s1')`).run(soulId, revSumId);
    udb.prepare(`INSERT INTO memory_grants VALUES(?, ?, 1, 1, 0, 1, 0, 1, '', ?, ?)`).run(soulId, revSumId, aId, digest(['proof_s1']));
    udb.prepare(`INSERT INTO memory_entries VALUES(?, ?, ?, 'cognition', 'ctrl_gen0', 1, 'active', ?, 0, -1, 0, NULL, 0)`).run(soulId, ctrlGen0Id, aId, wm + 1);
    udb.prepare(`INSERT INTO memory_revisions VALUES(?, ?, 1, NULL, 'active', 'migration', ?, 'cmd_g0')`).run(
      soulId, ctrlGen0Id, JSON.stringify({kind:'preference',subject:'gen0',value:'none',createdAt:(seg1.startTick+5)*1000})
    );
    udb.prepare(`INSERT INTO memory_grants VALUES(?, ?, 1, 1, 0, 1, 0, 0, '', ?, ?)`).run(soulId, ctrlGen0Id, aId, digest(['proof_g0']));
    udb.prepare(`INSERT INTO memory_timeline VALUES(?, 'profile', ?, 'preference', 0, -1, 0, ?)`).run(soulId, ctrlGen0Id, wm + 1);
    udb.prepare(`INSERT OR IGNORE INTO memory_views VALUES(?, 'profile', 1, 0)`).run(soulId);
    udb.exec('COMMIT');
  } finally {tdb.close(); udb.close();}

  // 1. 验证默认 dry-run 不改库
  const storeDry = openStore({file:join(folder,'universe.sqlite'),projectId,worldInstanceId:'ema-universe-v1'});
  try {
    const mem = personalMemory({store:storeDry,folder});
    const dry = mem.remediateMigrationTimestamps();
    assert.equal(dry.applied,false);
    assert.equal(dry.identity,1);
    assert.equal(dry.ticks,3); // cog_src_1, cog_src_2, sum_src_1
    assert.equal(dry.formedTicks,1); // cog_src_2
    assert.equal(dry.totalChanges,5);
    assert.equal(storeDry.db.prepare("SELECT tick FROM memory_entries WHERE soulId=? AND category='identity'").get(soulId).tick, null);
  } finally {storeDry.close();}

  // 2. 启动 openUniverse 自动回填并检查 API 输出与顺序
  await f.boot();
  const [, wB] = await list();
  const page = await req('growth', wB, {schemaVersion:2,id:'alice',tab:'profile',cursor:null});
  const cog2Item = page.items.find(i => i.text.includes('oolong'));
  const cog1Item = page.items.find(i => i.text.includes('green'));
  const idItem = page.items.find(i => i.title === '小镇角色档案');
  assert.equal(idItem?.precision,'exact');
  assert.equal(cog1Item?.precision,'exact');
  assert.equal(cog2Item?.precision,'exact');
  assert.doesNotMatch(cog2Item.source,/不详/);
  // gen 2 (identity) -> gen 1 cog2 (elapsed 25) -> gen 1 cog1 (elapsed 10) -> gen 0 ctrlGen0
  assert.ok(page.items.indexOf(idItem) < page.items.indexOf(cog2Item));
  assert.ok(page.items.indexOf(cog2Item) < page.items.indexOf(cog1Item));
  await f.close();

  // 3. 验证落盘结果、对照组零变动与严格幂等
  checkMemoryStartup({folder,projectId});
  const store2 = openStore({file:join(folder,'universe.sqlite'),projectId,worldInstanceId:'ema-universe-v1'});
  try {
    const mem = personalMemory({store:store2,folder});
    const idEntry = store2.db.prepare("SELECT * FROM memory_entries WHERE soulId=? AND category='identity'").get(soulId);
    assert.equal(idEntry.generation, 2);
    assert.ok(Number.isSafeInteger(idEntry.tick) && idEntry.elapsed === 0);

    const c1 = store2.db.prepare("SELECT * FROM memory_entries WHERE soulId=? AND sourceId='cog_src_1'").get(soulId);
    const c2 = store2.db.prepare("SELECT * FROM memory_entries WHERE soulId=? AND sourceId='cog_src_2'").get(soulId);
    const s1 = store2.db.prepare("SELECT * FROM memory_entries WHERE soulId=? AND sourceId='sum_src_1'").get(soulId);
    const sRev = store2.db.prepare("SELECT * FROM memory_entries WHERE soulId=? AND sourceId='sum_revoked'").get(soulId);
    assert.equal(c1.tick, cog1Tick); assert.equal(c1.elapsed, 10);
    assert.equal(c2.tick, cog2Tick); assert.equal(c2.elapsed, 25);
    assert.equal(s1.tick, sumTick); assert.equal(s1.elapsed, 30);
    assert.equal(sRev.tick, sumTick); assert.equal(sRev.elapsed, 30);

    const c2Rev = store2.db.prepare("SELECT body FROM memory_revisions WHERE soulId=? AND memoryId=? AND revision=1").get(soulId,c2.memoryId);
    assert.equal(JSON.parse(c2Rev.body).formedTick, cog1Tick);

    // 对照组零变动
    const ctrlSelf = store2.db.prepare('SELECT tick,elapsed FROM memory_entries WHERE soulId=? AND memoryId=?').get(soulId,ctrlSelfId);
    const ctrlGen0 = store2.db.prepare('SELECT tick,elapsed FROM memory_entries WHERE soulId=? AND memoryId=?').get(soulId,ctrlGen0Id);
    assert.deepEqual({...ctrlSelf},{tick:null,elapsed:-1});
    assert.deepEqual({...ctrlGen0},{tick:null,elapsed:-1});

    // 严格幂等
    const second = mem.remediateMigrationTimestamps({apply:true});
    assert.equal(second.totalChanges, 0);
    assert.equal(second.applied, false);

    assert.equal(store2.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(store2.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {store2.close();}
});
