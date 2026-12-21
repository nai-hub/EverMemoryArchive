import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,world,tool,data,result,sdk} from './ab-fixture.mjs';
import {previewTownUpgrade,migrateChatThreadState,previewChatUpgrade,applyChatUpgrade,previewMemoryUpgrade,applyMemoryUpgrade} from '../src/town-upgrade.mjs';
import {currentPolicy,townTools,lifeCatalogVersion,sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion,bionicTownTools} from '../src/tool-catalog.mjs';
import {runtime} from '../src/runtime.mjs';

async function legacy(t,solo=false) {
  const original=structuredClone(world);
  delete original.objects;
  for (const p of original.places) delete p.temperature;
  const f=setup(t,{world:original});
  await f.add('reader');if (!solo) await f.add('other');
  f.db.prepare('UPDATE people SET toolCatalogVersion=NULL,toolCatalogDigest=NULL,tools=?').run(JSON.stringify(townTools.slice(0,-3)));
  f.args.world=world;
  await f.restart();
  f.preview=()=>{
    f.db.exec('BEGIN');
    try {return previewTownUpgrade({...f.args,db:f.db,worldInstanceId:'seaside-town-1'});}
    finally {f.db.exec('ROLLBACK');}
  };
  f.chat=async (id,action)=>{
    f.wait(6);
    await f.say(f.one('SELECT session FROM town_people WHERE id=?',id).session,'test');
    f.reply.push(input=>action(data(input),input.tools));
    assert.equal(await f.pulse(false),'completed');
    return result(f.requests.at(-1));
  };
  return f;
}
const stable=f=>['town_people','town_baselines','town_sessions','town_messages','town_model_preferences','town_budget',
  'world_places','world_edges','world_entities WHERE id NOT IN (SELECT entityId FROM entity_origins)','world_actors','mat_bodies','mat_cursors','mat_grants','gate_attempt',
  'facts','experiences','cognition_history','town_channel_links'].map(table=>f.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());

test('G18 explicit upgrade keeps identity, scoped reading, paused progress and resources without replay',async t=>{
  const f=await legacy(t);
  const start=await f.chat('reader',({scene})=>tool('read',{itemRef:scene.items.find(i=>i.pages).itemRef}));
  assert.equal(start.status,'accepted');
  f.wait(180);await f.pulse(false);
  assert.equal(f.one('SELECT status FROM mat_activities').status,'paused');
  const before=stable(f),plan=f.preview();
  assert.equal(plan.actors.length,2);
  assert.equal(plan.bookmarks.length,1);
  assert.deepEqual(f.preview(),plan);
  assert.equal(f.one('SELECT count(*) n FROM tool_migrations').n,0);
  f.args.upgradeApproval=plan.approval;
  await f.restart();await f.restart();
  assert.deepEqual(stable(f),before);
  assert.equal(f.preview().status,'applied');
  for (const [table,count] of Object.entries({tool_migrations:2,town_feature_upgrades:1,cognition_continuity:2,
    mat_place_temperatures:6,mat_body_dimensions:2,entity_origins:5,entity_portions:2,mat_body_place_history:0}))
    assert.equal(f.one(`SELECT count(*) n FROM ${table}`).n,count,table);
  for(const person of f.db.prepare('SELECT * FROM people').all()) {
    assert.equal(currentPolicy(person).catalogVersion,lifeCatalogVersion);
    assert.equal(person.permissionVersion,2);
    assert.equal(person.runtimeGeneration,2);
  }
  const lookup=()=>tool('recall',{query:'海连成一片'});
  assert.equal((await f.chat('reader',lookup)).status,'recalled');
  assert.equal((await f.chat('other',lookup)).status,'unknown');
  const resumed=await f.chat('reader',({life,plan},tools)=>{
    assert.equal(life.body.temperature,'comfortable');
    assert.equal(life.activity.progress,3);
    assert.ok(Array.isArray(plan.commitments));
    assert.ok(tools.find(t=>t.name==='rememberIntent').parameters.properties.operation.enum.includes('commit'));
    return tool('controlActivity',{operation:'resume',activityRef:life.activity.activityRef});
  });
  assert.equal(resumed.status,'committed');
  f.wait(120);await f.pulse(false);
  assert.equal(f.one('SELECT progress FROM mat_cursors').progress,5);
  await f.send('session',{id:'reader'});
  assert.equal((await f.chat('reader',lookup)).status,'unknown');
  await f.chat('reader',({scene})=>tool('move',{destinationRef:scene.destinations.find(d=>d.name.includes('厨房')).destinationRef}));
  const opened=await f.chat('reader',({scene},tools)=>{
    assert.ok(tools.some(t=>t.name==='open'));
    return tool('open',{targetRef:scene.items.find(i=>i.name==='木柜').itemRef});
  });
  assert.equal(opened.status,'committed');
});

test('G18 stale operator approval and final object fault leave all upgrade writes rolled back',async t=>{
  const f=await legacy(t),before=stable(f);
  f.args.upgradeApproval='0'.repeat(64);
  await assert.rejects(f.restart(),/STALE_UPGRADE/);
  f.args.upgradeApproval=f.preview().approval;
  f.db.exec(`CREATE TRIGGER fail_last BEFORE INSERT ON world_entities WHEN NEW.id='cup-white' BEGIN SELECT RAISE(IGNORE); END`);
  await assert.rejects(f.restart(),/OBJECT_FENCE/);
  assert.deepEqual(stable(f),before);
  for(const table of ['tool_migrations','cognition_continuity','entity_origins','mat_body_dimensions','mat_place_temperatures'])
    assert.equal(f.one(`SELECT count(*) n FROM ${table}`).n,0);
  assert.equal(f.one('SELECT max(permissionVersion) n FROM people').n,1);
  f.db.exec('DROP TRIGGER fail_last');
  await f.restart();
  assert.equal(f.preview().status,'applied');
});

test('G07 existing 0.5.3 v2 identities retain their pinned definition and can still use plans',async t=>{
  const f=setup(t),session=(await f.add('reader')).people[0].session;
  const original='12d57dcd9cfae38a631ea1f53d5c5f76c4b68bb8a9a6b0f5ab7d1b18af4b70d2';
  f.db.prepare('UPDATE people SET toolCatalogDigest=?').run(original);
  await f.restart();
  await f.say(session,'test');
  f.reply.push(input=>{
    assert.equal(input.tools.find(t=>t.name==='viewPlan').parameters.properties.pageRef,undefined);
    return tool('viewPlan',{timeWindow:{startAt:1,endAt:2,timeZone:'UTC'}});
  });
  assert.equal(await f.pulse(false),'completed');
  assert.equal(result(f.requests.at(-1)).status,'plan');
  assert.equal(f.one('SELECT toolCatalogDigest FROM people').toolCatalogDigest,original);
});

test('G18 approved memory continuity keeps local public, private and personal scopes distinct',async t=>{
  const f=await legacy(t,true);
  const ask=async (room,text,query)=>{
    f.wait(16);
    await f.say(room,text,room==='public'?'reader':null);
    f.reply.push(()=>tool('recall',{query}));
    assert.equal(await f.pulse(false),'completed');
    return result(f.requests.at(-1));
  };
  const room=f.one("SELECT session FROM town_people WHERE id='reader'").session;
  await ask('public','公开潮汐','无匹配');
  await ask(room,'私人贝壳','无匹配');
  f.args.upgradeApproval=f.preview().approval;
  await f.restart();
  assert.equal((await ask('public','test','公开潮汐')).status,'recalled');
  assert.equal((await ask(room,'test','私人贝壳')).status,'recalled');
  assert.equal((await ask('public','test','私人贝壳')).status,'unknown');
  assert.equal((await ask(room,'test','公开潮汐')).status,'unknown');
  f.db.exec("UPDATE people SET permissionVersion=permissionVersion+1,runtimeGeneration=runtimeGeneration+1 WHERE personaId='reader'");
  assert.equal((await ask(room,'test','私人贝壳')).status,'unknown');
});

test('M2/M3 · second explicit grant carries same-room memory, bookmark and sleep, faults roll back atomically', async t=>{
  const {previewM2M3Upgrade}=await import('../src/town-upgrade.mjs');
  const f=await legacy(t);
  await f.chat('reader',({scene})=>tool('read',{itemRef:scene.items.find(i=>i.pages).itemRef}));
  f.wait(180);await f.pulse(false);
  f.args.upgradeApproval=f.preview().approval;
  await f.restart();
  delete f.args.upgradeApproval;
  await f.chat('other',()=>tool('sleep',{duration:600}));
  f.wait(60);await f.pulse(false);
  const preview=(options={})=>{
    f.db.exec('BEGIN');
    try {return previewM2M3Upgrade({...f.args,db:f.db,worldInstanceId:'seaside-town-1',authorizeTools:true,...options});}
    finally {f.db.exec('ROLLBACK');}
  };
  const plan=preview(),before=stable(f),attempts=f.one('SELECT count(*) n FROM gate_attempt').n;
  assert.throws(()=>preview({projectId:'other'}),/UPGRADE_CONFLICT/);
  assert.notEqual(preview({authorizeTools:false}).approval,plan.approval);
  f.args.m2m3Approval=plan.approval;
  for (const table of ['mat_body_rule_state','tool_migrations','town_feature_upgrades']) {
    f.db.exec(`CREATE TRIGGER fail_migration BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'fault'); END`);
    await assert.rejects(f.restart(),/fault/);
    assert.deepEqual(stable(f),before);
    assert.deepEqual(preview(),plan);
    f.db.exec('DROP TRIGGER fail_migration');
  }
  await f.restart();await f.restart();await f.restart();
  assert.equal(preview().status,'applied');
  assert.equal(f.one('SELECT count(*) n FROM people WHERE permissionVersion=3 AND runtimeGeneration=3').n,2);
  assert.equal(f.one('SELECT count(*) n FROM mat_activities WHERE permissionVersion=3 AND runtimeGeneration=3 AND rule=2').n,2);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,attempts);
  const lookup=()=>tool('recall',{query:'海连成一片'});
  assert.equal((await f.chat('reader',lookup)).status,'recalled');
  const resumed=await f.chat('reader',({life})=>{
    assert.equal(life.activity.progress,3);
    return tool('controlActivity',{operation:'resume',activityRef:life.activity.activityRef});
  });
  assert.equal(resumed.status,'committed');
  f.wait(600);await f.pulse(false);
  assert.equal(f.one("SELECT count(*) n FROM mat_activities WHERE status='completed'").n,2);
  assert.equal((await f.chat('other',lookup)).status,'unknown');
});

test('R11-12 · chat_thread_state backfill and previewChatUpgrade are forward-compatible and idempotent', async t => {
  const f = setup(t);
  const readerRoom = (await f.add('reader')).people[0].session;
  await f.add('other');
  await f.say('public', '存量公开消息', 'reader');
  await f.pulse(false);
  await f.say(readerRoom, '存量私聊');
  await f.pulse(false);
  // Simulate pre-M1 archive state without chat_thread_state rows
  f.db.exec('DELETE FROM chat_thread_state');

  const runMigrate = () => {
    f.db.exec('BEGIN');
    try {
      const res = migrateChatThreadState(f.db, f.args.clock());
      f.db.exec('COMMIT');
      return res;
    } catch (e) {
      f.db.exec('ROLLBACK');
      throw e;
    }
  };
  const first = runMigrate();
  assert.equal(first.inserted, 4);
  assert.equal(first.total, 4);
  const second = runMigrate();
  assert.equal(second.inserted, 0);
  assert.equal(second.total, 4);
  const rows = f.db.prepare('SELECT * FROM chat_thread_state ORDER BY personaId, room').all();
  assert.ok(rows.every(r => r.unreadCount === 0 && r.hasPendingMention === 0));
  const pubRow = rows.find(r => r.personaId === 'reader' && r.room === 'public');
  assert.ok(pubRow.lastReadSeq >= 1);

  f.db.exec('BEGIN');
  let plan;
  try {
    plan = previewChatUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', authorizeTools: true});
    f.db.exec('ROLLBACK');
  } catch (e) { f.db.exec('ROLLBACK'); throw e; }
  assert.equal(plan.status, 'ready');
  assert.equal(plan.actors.length, 2);
  assert.ok(plan.actors.every(a => typeof a.previewDigest === 'string'));

  f.db.exec('BEGIN');
  try {
    assert.throws(() => applyChatUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', approval: '0'.repeat(64)}), /STALE_UPGRADE/);
    f.db.exec('ROLLBACK');
  } catch (e) { f.db.exec('ROLLBACK'); throw e; }

  // State-only forward upgrade commits idempotently via approval
  f.db.exec('DELETE FROM chat_thread_state');
  f.db.exec('BEGIN');
  let statePlan;
  try {
    statePlan = previewChatUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', authorizeTools: false});
    f.db.exec('ROLLBACK');
  } catch (e) { f.db.exec('ROLLBACK'); throw e; }
  f.db.exec('BEGIN');
  try {
    const applied1 = applyChatUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', approval: statePlan.approval, authorizeTools: false, ms: f.args.clock()});
    assert.equal(applied1.status, 'applied');
    const applied2 = applyChatUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', approval: statePlan.approval, authorizeTools: false, ms: f.args.clock()});
    assert.equal(applied2.status, 'applied');
    f.db.exec('COMMIT');
  } catch (e) { f.db.exec('ROLLBACK'); throw e; }
  assert.equal(f.one('SELECT count(*) n FROM chat_thread_state').n, 4);
});

test('R11-12b · full applyChatUpgrade({authorizeTools: true}) via openTown chatApproval upgrades ema-tools/3 -> ema-tools/4', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: sceneCatalogVersion});
  const readerRoom = (await f.add('reader')).people[0].session;
  await f.add('other');

  await f.say('public', '海风真舒服', 'reader');
  f.reply.push(() => sdk.assistantText('公聊收到'));
  assert.equal(await f.pulse(false), 'completed');

  f.wait(6);
  await f.say(readerRoom, '私聊暗号：琥珀贝壳');
  f.reply.push(
    () => tool('notebook', {operation: 'create', kind: 'diary', title: '升级前日记', text: '旧日记正文', audience: 'self'}),
    () => sdk.assistantText('记住琥珀贝壳啦'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(f.one('SELECT count(*) n FROM town_notes').n, 1);

  const preview = (opts = {}) => {
    f.db.exec('BEGIN');
    try { return previewChatUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', authorizeTools: true, ...opts}); }
    finally { f.db.exec('ROLLBACK'); }
  };
  const plan = preview();
  assert.equal(plan.status, 'ready');
  assert.equal(plan.actors.length, 2);
  assert.ok(plan.actors.every(a => typeof a.previewDigest === 'string'));

  // Stale approval fails closed
  f.args.chatApproval = '0'.repeat(64);
  await assert.rejects(f.restart(), /STALE_UPGRADE/);

  // Apply real chatApproval and verify idempotent restarts
  f.args.chatApproval = plan.approval;
  await f.restart();
  await f.restart();
  assert.equal(preview().status, 'applied');
  for (const person of f.db.prepare('SELECT * FROM people ORDER BY personaId').all()) {
    assert.equal(currentPolicy(person).catalogVersion, chatCatalogVersion);
    assert.equal(person.permissionVersion, 2);
    assert.equal(person.runtimeGeneration, 2);
  }
  assert.equal(f.one('SELECT count(*) n FROM town_notes').n, 1);
  assert.equal(f.one(`SELECT count(*) n FROM town_messages WHERE room=?`, readerRoom).n, 2);
  assert.equal(f.one(`SELECT count(*) n FROM town_messages WHERE room='public'`).n, 2);

  // Old memories remain recallable after permissionVersion bump (private isolated from other)
  f.wait(6);
  await f.say(readerRoom, '测试升级后工具与记忆');
  f.reply.push(
    i => {
      assert.ok(i.tools.some(x => x.name === 'readChat'));
      assert.ok(i.tools.some(x => x.name === 'sendChat'));
      assert.ok(i.tools.find(x => x.name === 'readRoom').parameters.properties.limit);
      return tool('readChat', {limit: 10});
    },
    () => tool('recall', {query: '琥珀贝壳'}),
    () => tool('sendChat', {room: readerRoom, text: 'v4升级完成且工具立即可用'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  const readOut = result(f.requests.at(-3));
  assert.equal(readOut.status, 'history');
  assert.ok(readOut.entries.some(e => e.text === '私聊暗号：琥珀贝壳'));
  const recallOut = result(f.requests.at(-2));
  assert.equal(recallOut.status, 'recalled');
  const hist = await f.call('history', {room: readerRoom, before: 0});
  assert.equal(hist.messages.at(-2).feedback.reply, 'delivered');

  // Other persona cannot recall reader's private message
  const otherRoom = f.one(`SELECT session FROM town_people WHERE id='other'`).session;
  f.wait(6);
  await f.say(otherRoom, '检查隐私隔离');
  f.reply.push(() => tool('readChat', {}), () => tool('recall', {query: '琥珀贝壳'}), () => tool('sendChat', {room: otherRoom, text: '不知道'}), () => sdk.assistantText(''));
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(result(f.requests.at(-2)).status, 'unknown');
});

test('M2.5 upgrade · restart backfills FTS5 & memory metadata on legacy cognition_history without losing privacy', async t => {
  const f = setup(t, { bodyRule: 2, catalogVersion: chatCatalogVersion });
  await f.add('reader');
  await f.add('other');
  const r1 = f.one("SELECT session FROM town_people WHERE id='reader'").session;
  const r2 = f.one("SELECT session FROM town_people WHERE id='other'").session;

  await f.say(r1, '旧版私密记忆：蓝鲸港湾');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sendChat', { room: r1, text: '记下蓝鲸港湾了' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  // Simulate pre-M2.5 database state (no metadata, associations, or FTS entries)
  f.db.exec(`
    DELETE FROM cognition_memory_meta;
    DELETE FROM memory_associations;
    DELETE FROM cognition_fts;
  `);
  assert.equal(f.one(`SELECT count(*) n FROM cognition_memory_meta`).n, 0);
  assert.equal(f.one(`SELECT count(*) n FROM cognition_fts`).n, 0);

  // Restart triggers idempotent rebuildIndex()
  await f.restart();
  const histCount = f.one(`SELECT count(*) n FROM cognition_history`).n;
  assert.ok(histCount >= 2);
  assert.equal(f.one(`SELECT count(*) n FROM cognition_memory_meta`).n, histCount);
  assert.ok(f.one(`SELECT count(*) n FROM cognition_fts`).n >= 2);

  // Second restart is idempotent
  const ftsCount = f.one(`SELECT count(*) n FROM cognition_fts`).n;
  await f.restart();
  assert.equal(f.one(`SELECT count(*) n FROM cognition_memory_meta`).n, histCount);
  assert.equal(f.one(`SELECT count(*) n FROM cognition_fts`).n, ftsCount);

  // Reader recalls via FTS5; other cannot
  f.wait(6);
  await f.say(r1, '还记得港湾吗');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('recall', { query: '蓝鲸港湾' }),
    () => tool('sendChat', { room: r1, text: '记得' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(result(f.requests.at(-2)).status, 'recalled');

  f.wait(6);
  await f.say(r2, '检查隐私隔离');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('recall', { query: '蓝鲸港湾' }),
    () => tool('sendChat', { room: r2, text: '不知道' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(result(f.requests.at(-2)).status, 'unknown');
});

test('R12-M1 · previewMemoryUpgrade and applyMemoryUpgrade idempotently upgrade ema-tools/4 -> ema-tools/5 with zero data loss', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: chatCatalogVersion});
  const readerRoom = (await f.add('reader')).people[0].session;
  await f.add('other');

  await f.say('public', '海风好轻', 'reader');
  f.reply.push(() => sdk.assistantText('收到公聊'));
  assert.equal(await f.pulse(false), 'completed');

  f.wait(6);
  await f.say(readerRoom, '以后叫我莉莉吧，喜欢热抹茶');
  f.reply.push(
    () => tool('notebook', {operation: 'create', kind: 'diary', title: '茶与海', text: '热抹茶很好喝', audience: 'self'}),
    () => sdk.assistantText('记住啦，莉莉'),
  );
  assert.equal(await f.pulse(false), 'completed');

  f.db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run('cog-seed-1', 'reader', 'self_alias', 'self', '莉莉', 1.0, 'personal', null, readerRoom, 'active', 1000, 1000);

  const txRun = fn => {
    if (f.db.isTransaction) return fn();
    f.db.exec('BEGIN IMMEDIATE');
    try { const out = fn(); f.db.exec('COMMIT'); return out; }
    catch (e) { f.db.exec('ROLLBACK'); throw e; }
  };
  const core = runtime({db: f.db, tx: txRun, now: f.args.clock, projectId: f.args.projectId, worldInstanceId: 'seaside-town-1'});

  // Must run inside transaction
  assert.throws(() => previewMemoryUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1'}), /UPGRADE_CONFLICT/);

  const preview = () => {
    f.db.exec('BEGIN');
    try { return previewMemoryUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1'}); }
    finally { f.db.exec('ROLLBACK'); }
  };

  // Non-v4 actor must fail closed
  f.db.prepare(`UPDATE people SET toolCatalogVersion=? WHERE personaId='other'`).run(sceneCatalogVersion);
  assert.throws(() => preview(), /UPGRADE_CONFLICT/);
  f.db.prepare(`UPDATE people SET toolCatalogVersion=? WHERE personaId='other'`).run(chatCatalogVersion);

  const plan = preview();
  assert.equal(plan.status, 'ready');
  assert.equal(plan.featureKey, 'seaside-r12-memory');
  assert.equal(plan.actors.length, 2);
  assert.ok(plan.actors.every(a => typeof a.previewDigest === 'string'));

  const beforeCognitions = f.db.prepare('SELECT * FROM persona_cognitions ORDER BY rowid').all();
  const beforeNotes = f.db.prepare('SELECT * FROM town_notes ORDER BY rowid').all();
  const beforeMessages = f.db.prepare('SELECT * FROM town_messages ORDER BY rowid').all();
  const beforeHistory = f.db.prepare('SELECT * FROM cognition_history ORDER BY rowid').all();

  // Bad approval rejects with STALE_UPGRADE and writes nothing
  assert.throws(() => txRun(() => applyMemoryUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', core, approval: '0'.repeat(64), ms: f.args.clock()})), /STALE_UPGRADE/);
  assert.equal(f.one('SELECT count(*) n FROM tool_migrations').n, 0);
  assert.equal(f.one('SELECT count(*) n FROM people WHERE toolCatalogVersion=?', chatCatalogVersion).n, 2);

  // Apply valid approval
  const applied1 = txRun(() => applyMemoryUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', core, approval: plan.approval, ms: f.args.clock()}));
  assert.equal(applied1.status, 'applied');
  assert.equal(applied1.approval, plan.approval);

  // Idempotent re-apply and re-preview
  assert.deepEqual(preview(), {status: 'applied', approval: plan.approval});
  const applied2 = txRun(() => applyMemoryUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', core, approval: plan.approval, ms: f.args.clock()}));
  assert.deepEqual(applied2, {status: 'applied', approval: plan.approval});
  assert.throws(() => txRun(() => applyMemoryUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', core, approval: 'f'.repeat(64), ms: f.args.clock()})), /STALE_UPGRADE/);

  // Verify upgraded policies, receipts, continuity & zero data loss
  for (const person of f.db.prepare('SELECT * FROM people ORDER BY personaId').all()) {
    const pol = currentPolicy(person);
    assert.equal(pol.catalogVersion, bionicCatalogVersion);
    assert.deepEqual(pol.tools, bionicTownTools);
    assert.equal(person.permissionVersion, 2);
    assert.equal(person.runtimeGeneration, 2);
  }
  assert.equal(f.one('SELECT count(*) n FROM tool_migrations').n, 2);
  assert.equal(f.one('SELECT count(*) n FROM cognition_continuity').n, 2);
  assert.equal(f.one('SELECT approval FROM town_feature_upgrades WHERE feature=?', 'seaside-r12-memory').approval, plan.approval);
  assert.deepEqual(f.db.prepare('SELECT * FROM persona_cognitions ORDER BY rowid').all(), beforeCognitions);
  assert.deepEqual(f.db.prepare('SELECT * FROM town_notes ORDER BY rowid').all(), beforeNotes);
  assert.deepEqual(f.db.prepare('SELECT * FROM town_messages ORDER BY rowid').all(), beforeMessages);
  assert.deepEqual(f.db.prepare('SELECT * FROM cognition_history ORDER BY rowid').all(), beforeHistory);
  assert.equal(f.db.prepare('PRAGMA foreign_key_check').get(), undefined);

  // Town restart preserves v5 state without regression
  await f.restart();
  assert.equal(f.one('SELECT count(*) n FROM people WHERE toolCatalogVersion=?', bionicCatalogVersion).n, 2);
});
