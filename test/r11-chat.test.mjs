import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup, tool, data, result, sdk, world} from './ab-fixture.mjs';
import {openTown} from '../src/town.mjs';
import {openStore} from '../src/store.mjs';
import {openCore} from '../src/core.mjs';
import {penguinPolicy, penguinCallLimits} from '../src/gate.mjs';
import {turnControl} from '../src/turn-control.mjs';
import {cleanupLedger} from '../src/cleanup.mjs';
import {townWorld} from '../src/town-world.mjs';
import {townIdentity} from '../src/town-identity.mjs';
import {townChannels} from '../src/town-channels.mjs';
import {townRoom} from '../src/town-room.mjs';
import {townGrowth} from '../src/town-growth.mjs';
import {chatCatalogVersion, sceneCatalogVersion, perceptionCatalogVersion} from '../src/tool-catalog.mjs';
import {createWorld} from '../src/world.mjs';
import {migrateChatThreadState, previewChatUpgrade, applyChatUpgrade} from '../src/town-upgrade.mjs';

const count = (f, from) => f.one(`SELECT count(*) n FROM ${from}`).n;

test('R11-05 · unmentioned public chat messages trigger zero model calls and accumulate unreadCount', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: sceneCatalogVersion});
  await f.add('aa');
  await f.add('bb');
  await f.add('cc');

  for (let i = 1; i <= 5; i++) {
    await f.say('public', `普通群消息-${i}`);
  }
  await f.pulse(false);

  assert.equal(f.requests.length, 0);
  assert.equal(count(f, 'town_inputs'), 0);
  for (const id of ['aa', 'bb', 'cc']) {
    const state = f.one(`SELECT lastReadSeq, unreadCount, hasPendingMention FROM chat_thread_state WHERE personaId=? AND room='public'`, id);
    assert.deepEqual({...state}, {lastReadSeq: 0, unreadCount: 5, hasPendingMention: 0});
  }
});

test('R11-06 · idle persona sees unreadCount and may readRoom then stay silent without sending', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: sceneCatalogVersion});
  await f.add('aa');
  await f.send('settings', {id: 'aa', budget: 1, leisure: 1, limit: 60, sharing: false, thinking: 'high'});
  for (let i = 1; i <= 5; i++) {
    await f.say('public', `空闲群消息-${i}`);
  }
  assert.equal(f.requests.length, 0);

  f.wait(1801);
  f.reply.push(
    () => tool('readRoom', {page: 0}),
    () => sdk.assistantText('看过了，先不说话。'),
  );
  assert.equal(await f.pulse(true), 'completed');

  // Initiative turn had chatInbox in mind snapshot (via core.mjs) without dumping raw messages beforehand
  const req0 = f.requests[0];
  const snap = JSON.parse(req0.systemPrompt.split('\n').at(-1));
  assert.equal(snap.scene.status, 'observed');
  const readRes = result(f.requests[1]);
  assert.equal(readRes.status, 'history');
  assert.equal(readRes.entries.length, 5);

  // readRoom advanced cursor and cleared unread; initiative prose did NOT write to town_messages
  const row = f.one(`SELECT lastReadSeq, unreadCount, hasPendingMention FROM chat_thread_state WHERE personaId='aa' AND room='public'`);
  assert.deepEqual({...row}, {lastReadSeq: 5, unreadCount: 0, hasPendingMention: 0});
  assert.equal(count(f, 'town_messages WHERE sender IS NOT NULL'), 0);
});

test('R11-07 · @mention wakes only the awake mentioned persona while bystanders stay at zero calls', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: sceneCatalogVersion});
  await f.add('atori');
  await f.add('bb');
  await f.add('cc');

  await f.say('public', '早上好呀', 'atori');
  const atoriState = f.one(`SELECT unreadCount, hasPendingMention, lastMentionSeq FROM chat_thread_state WHERE personaId='atori' AND room='public'`);
  assert.deepEqual({...atoriState}, {unreadCount: 1, hasPendingMention: 1, lastMentionSeq: 1});
  for (const bystander of ['bb', 'cc']) {
    const st = f.one(`SELECT unreadCount, hasPendingMention FROM chat_thread_state WHERE personaId=? AND room='public'`, bystander);
    assert.deepEqual({...st}, {unreadCount: 1, hasPendingMention: 0});
  }

  f.reply.push(() => sdk.assistantText('早安！'));
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(f.requests.length, 1);
  assert.equal(data(f.requests[0]).identity.displayName, 'atori');
  assert.equal(data(f.requests[0]).identity.mentioned, true);

  // No further wakes for bb or cc
  f.wait(16);
  assert.equal(await f.pulse(false), undefined);
  assert.equal(f.requests.length, 1);
});

test('R11-08 · @mention during sleep does not interrupt or expire and wakes on first awake pulse', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: sceneCatalogVersion});
  const room = (await f.add('atori')).people[0].session;
  await f.add('bb');

  await f.say(room, '去睡一会儿');
  f.reply.push(() => tool('sleep', {duration: 180}), () => sdk.assistantText('晚安。'));
  assert.equal(await f.pulse(false), 'completed');
  const reqsAfterSleep = f.requests.length;

  f.wait(30);
  await f.say('public', '醒着吗', 'atori');
  await f.say('public', '普通聊天1');
  await f.say('public', '普通聊天2');

  // Tick during sleep past 90s: zero interruption and mention is NOT expired
  f.wait(100);
  await f.pulse(false);
  assert.equal(f.requests.length, reqsAfterSleep);
  assert.equal(count(f, `town_inputs WHERE persona='atori' AND status='EXPIRED'`), 0);
  const sleepingState = f.one(`SELECT unreadCount, hasPendingMention FROM chat_thread_state WHERE personaId='atori' AND room='public'`);
  assert.deepEqual({...sleepingState}, {unreadCount: 3, hasPendingMention: 1});

  // Advance past sleep duration (30 + 100 + 80 = 210s > 180s) -> wakes up on first pulse
  f.wait(80);
  f.reply.push(() => tool('readRoom', {page: 0}), () => sdk.assistantText('刚醒来，看到你叫我啦。'));
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(f.requests.length, reqsAfterSleep + 2);
  assert.equal(data(f.requests[reqsAfterSleep]).identity.displayName, 'atori');
  assert.equal(data(f.requests[reqsAfterSleep]).identity.mentioned, true);
});

test('R11-09 · multi-role public chatroom exposes both user and other personas messages', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: sceneCatalogVersion});
  await f.add('aa');
  await f.add('bb');
  const ccRoom = (await f.add('cc')).people[2].session;

  await f.say('public', '大家好，今天去哪玩？', 'aa');
  f.reply.push(() => sdk.assistantText('我想去灯塔看海。'));
  assert.equal(await f.pulse(false), 'completed');

  f.wait(16);
  await f.say('public', 'bb觉得呢？', 'bb');
  f.reply.push(() => sdk.assistantText('我也想跟aa一起去灯塔！'));
  assert.equal(await f.pulse(false), 'completed');

  const bbPrior = data(f.requests.at(-1)).prior.map(e => [e.speaker, e.text, e.assertion]);
  assert.deepEqual(bbPrior, [
    ['朋友', '大家好，今天去哪玩？', 'reportedOnly'],
    ['aa', '我想去灯塔看海。', 'reportedOnly'],
  ]);

  // cc reads public room from private session and sees user + aa + bb
  await f.say(ccRoom, '看看大家说了什么');
  f.reply.push(() => tool('readRoom', {page: 0}), () => sdk.assistantText('大家都想去灯塔。'));
  assert.equal(await f.pulse(false), 'completed');
  const entries = result(f.requests.at(-1)).entries.map(e => [e.speaker, e.text]);
  assert.deepEqual(entries, [
    ['朋友', '大家好，今天去哪玩？'],
    ['aa', '我想去灯塔看海。'],
    ['朋友', 'bb觉得呢？'],
    ['bb', '我也想跟aa一起去灯塔！'],
  ]);
});

test('R11-10 · multi-role group chat stays bounded without reply storm loops', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: sceneCatalogVersion, callLimits: {...penguinCallLimits, rootTasks: 5}});
  await f.add('aa');
  await f.add('bb');
  await f.add('cc');

  // Put all 3 in active focusWindow on public and post one message; even then rootTasks + cooldown caps responses
  f.db.prepare(`UPDATE chat_thread_state SET focusUntilMs=? WHERE room='public'`).run(f.args.clock() + 120_000);
  await f.say('public', '大家自由聊聊');
  for (let i = 0; i < 10; i++) {
    await f.pulse(false);
    f.wait(5);
  }
  assert.ok(f.requests.length <= 3);
  assert.equal(count(f, 'turns'), 3);
  assert.equal(count(f, 'gate_attempt'), f.requests.length);
});

test('R11-11 · ema-tools/4 readChat/sendChat/readRoom, focusWindow low-latency reply and activity/timeout fallback', async t => {
  let ms = Date.UTC(2026, 10, 7);
  const store = openStore({file: ':memory:', projectId: 'demo', worldInstanceId: 'seaside-town-1', clock: () => ms});
  t.after(() => store.close());
  const tx = fn => store.db.isTransaction ? fn(store.db) : store.tx(fn);
  const {db, now} = store;

  let identity, room, turns, cleanup, growth, geography, channels, core;
  const committedEvents = [];
  tx(() => {
    cleanup = cleanupLedger(db);
    const shared = {db, tx, now, worldInstanceId: 'seaside-town-1', cleanup};
    const conversation = Object.fromEntries(['freezeAction', 'privateLetter', 'supports', 'definitions', 'execute', 'valid', 'lookup', 'browse']
      .map(key => [key, (...args) => room.port[key](...args)]));
    core = openCore({
      store: {...store, tx}, projectId: 'demo', worldInstanceId: 'seaside-town-1', policy: penguinPolicy,
      authority: () => true, onFinish: (c, r) => room.finish(c, r), conversation, personalInChat: true,
      chatInbox: c => room.inboxSnapshot(c),
      onActivityCommitted: (c, name, visible) => {
        if (['move', 'sleep', 'rest', 'read', 'eat', 'drink', 'focus', 'startJoint'].includes(name) && visible?.status !== 'rejected') {
          room.clearFocus(c.personaId);
        }
      },
      accepted: c => room.seen(c),
    });
    db.exec(`CREATE TABLE IF NOT EXISTS town_revision(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO town_revision VALUES(1,0)`);
    turns = turnControl(db, cleanup);
    geography = townWorld({...shared, bodyRule: 2});
    identity = townIdentity({
      ...shared, observeOnly: true, catalogVersion: chatCatalogVersion, core, geography, turns,
      onJoin: (pid, at) => room.initMember(pid, at),
    });
    channels = townChannels({...shared, active: () => true, grant: () => false, incoming: () => ''});
    room = townRoom({
      ...shared, cleanup, clock: () => ms, core, turns, geography, identity, channels,
      active: () => true, available: () => true, changed: () => {}, growth: () => growth,
      onChatCommitted: ev => committedEvents.push(ev),
    });
    growth = townGrowth({db, now, active: () => true, changed: () => {}});
    core.advance(Math.floor(ms / 1000));
    core.seed({...world, actors: []});
    identity.save('create', {id: 'lily', name: '莉莉', address: '朋友', profile: '爱看海', training: '', avatar: ''});
    identity.save('create', {id: 'bob', name: '鲍勃', address: '朋友', profile: '爱散步', training: '', avatar: ''});
  });

  const lily = tx(() => identity.person('lily'));
  const bob = tx(() => identity.person('bob'));
  assert.equal(room.isChatV4('lily'), true);

  // Verify world.mjs trustedContext recognizes ema-tools/4 as lifeV3/lifeV2
  const w = createWorld({
    db, pageSize: 16, person: id => db.prepare('SELECT * FROM people WHERE personaId=?').get(id),
    tx, now, clock: () => Math.floor(ms / 1000), worldInstanceId: 'seaside-town-1',
    authorize: () => true, publish: () => {},
  });

  const runTurn = (personaId, fn) => tx(() => {
    const turnId = room.offer(ms);
    if (!turnId) throw Error('NO_OFFER');
    const wakeRow = db.prepare(`SELECT t.*, s.contentRef, s.permissionVersion, s.runtimeGeneration, s.wakeId triggerRef
      FROM turns t JOIN stimuli s USING(wakeId) WHERE t.turnId=?`).get(turnId);
    const scope = core.scopeOf(turnId);
    db.prepare(`UPDATE turns SET state='running', leaseId=?, expiresAt=? WHERE turnId=?`).run(randomUUID(), ms + 60000, turnId);
    const running = db.prepare('SELECT * FROM turns WHERE turnId=?').get(turnId);
    const c = Object.freeze({
      schemaVersion: 1, projectId: 'demo', worldInstanceId: 'seaside-town-1',
      subjectKind: 'persona', subjectId: personaId, personaId,
      permissionVersion: wakeRow.permissionVersion, runtimeGeneration: wakeRow.runtimeGeneration,
      leaseId: running.leaseId, expiresAt: running.expiresAt, turnId, triggerRef: wakeRow.triggerRef,
      contentRef: wakeRow.contentRef, rootEventId: running.rootEventId, rootDeadline: running.rootDeadline,
      ...(scope.sessionId && {sessionId: scope.sessionId, bindingVersion: scope.bindingVersion}),
      lifeV2: true, lifeV3: true, chatV4: true,
    });
    room.seen(c);
    const out = fn(c);
    db.prepare(`UPDATE turns SET state='completed' WHERE turnId=?`).run(turnId);
    return out;
  });

  // 1. DM arrives while NOT in focusWindow: prose reply must NOT be implicitly written to town_messages
  tx(() => room.message({room: lily.session, text: '第一句私聊', mention: null, requestId: randomUUID()}));
  runTurn('lily', c => {
    const defs = room.port.definitions(c).map(d => d.name);
    assert.ok(defs.includes('readChat') && defs.includes('sendChat') && defs.includes('readRoom') && defs.includes('notebook'));
    assert.equal(w.context(c).scene.status, 'observed');
    assert.equal(room.inFocusWindow('lily', lily.session), false);
    const snap = room.inboxSnapshot(c).find(x => x.room === lily.session);
    assert.equal(snap.inFocusWindow, false);
    assert.equal(snap.recentMessages, undefined);
    assert.equal(snap.mentionPreview, '朋友发来一条私聊消息');
    room.finish(c, {outcome: 'completed', reply: '只是内部思考，不该发出'});
  });
  assert.equal(db.prepare('SELECT count(*) n FROM town_messages WHERE sender IS NOT NULL').get().n, 0);

  // 2. Lily opens readChat -> enters focusWindow; same-turn finish prose WITHOUT sendChat must NOT send (P1-1: read-silent)
  ms += 5000;
  tx(() => room.message({room: lily.session, text: '第二句私聊', mention: null, requestId: randomUUID()}));
  runTurn('lily', c => {
    const readRes = room.port.execute(c, {name: 'readChat', args: {}, callId: randomUUID()}).visible;
    assert.equal(readRes.status, 'history');
    assert.deepEqual(readRes.entries.map(e => e.speaker), ['朋友', '朋友']);
    assert.equal(room.inFocusWindow('lily', lily.session), true);
    const snap = room.inboxSnapshot(c).find(x => x.room === lily.session);
    assert.equal(snap.inFocusWindow, true);
    assert.deepEqual(snap.recentMessages.map(e => e.speaker), ['朋友', '朋友']);
    assert.equal(snap.unreadCount, 0);

    // Cross-room readChat / sendChat to bob's private session is rejected
    assert.equal(room.port.execute(c, {name: 'readChat', args: {room: bob.session}, callId: randomUUID()}).visible.reasonCode, 'NOT_AVAILABLE');
    assert.equal(room.port.execute(c, {name: 'sendChat', args: {room: bob.session, text: '越权'}, callId: randomUUID()}).visible.reasonCode, 'NOT_AVAILABLE');

    room.finish(c, {outcome: 'completed', reply: '同轮readChat后的内部思考，不该发出'});
  });
  assert.equal(db.prepare(`SELECT count(*) n FROM town_messages WHERE sender='lily'`).get().n, 0);

  // 2b. Next turn while focusWindow is ALREADY active before turn -> low-latency direct reply works
  ms += 5000;
  tx(() => room.message({room: lily.session, text: '第二句追问', mention: null, requestId: randomUUID()}));
  runTurn('lily', c => {
    const snap = room.inboxSnapshot(c).find(x => x.room === lily.session);
    assert.equal(snap.inFocusWindow, true);
    assert.ok(snap.recentMessages.some(m => m.text === '第二句追问'));
    room.finish(c, {outcome: 'completed', reply: '专注窗低延迟直接答复！'});
  });
  assert.equal(db.prepare(`SELECT text FROM town_messages WHERE sender='lily'`).get().text, '专注窗低延迟直接答复！');

  // 3. Within 120s focusWindow, a follow-up DM can directly reply via finish OR via sendChat (without duplicate)
  ms += 10_000;
  tx(() => room.message({room: lily.session, text: '第三句私聊', mention: null, requestId: randomUUID()}));
  runTurn('lily', c => {
    const snap = room.inboxSnapshot(c).find(x => x.room === lily.session);
    assert.equal(snap.inFocusWindow, true);
    assert.ok(snap.recentMessages.some(m => m.text === '第三句私聊'));
    // Send explicitly via sendChat (requires native_calls row for sentViaTool check)
    const callId = randomUUID();
    const sent = room.port.execute(c, {name: 'sendChat', args: {room: lily.session, text: '通过sendChat回复'}, callId});
    assert.equal(sent.visible.status, 'sent');
    db.prepare(`INSERT INTO native_calls VALUES(?,?,?,?, 'returned', ?)`).run(c.turnId, callId, 'd', 'a', sent.receiptId);
    // finish prose must NOT duplicate a second message
    room.finish(c, {outcome: 'completed', reply: '内部结束语'});
  });
  assert.equal(db.prepare(`SELECT count(*) n FROM town_messages WHERE sender='lily'`).get().n, 2);
  const dmHist = tx(() => room.history(lily.session));
  assert.equal(dmHist.messages.find(m => m.text === '第三句私聊').feedback.reply, 'delivered');

  // 4. Switching to physical activity (clearFocus) or timing out > 120s exits focusWindow
  tx(() => room.clearFocus('lily'));
  assert.equal(room.inFocusWindow('lily', lily.session), false);

  ms += 5000;
  tx(() => room.message({room: lily.session, text: '切换活动后发来', mention: null, requestId: randomUUID()}));
  runTurn('lily', c => {
    assert.equal(room.inFocusWindow('lily', lily.session), false);
    // Open public focusWindow via readRoom, then expire by advancing 121s
    const pub = room.port.execute(c, {name: 'readRoom', args: {limit: 5}, callId: randomUUID()}).visible;
    assert.equal(pub.status, 'history');
    assert.equal(room.inFocusWindow('lily', 'public'), true);
    // Also sendChat to public @bob
    const sc = room.port.execute(c, {name: 'sendChat', args: {room: 'public', text: '大家好', mention: 'bob'}, callId: randomUUID()}).visible;
    assert.equal(sc.status, 'sent');
    assert.equal(sc.mention, 'bob');
    room.finish(c, {outcome: 'completed', reply: '私聊思考不发出'});
  });
  assert.equal(db.prepare(`SELECT hasPendingMention FROM chat_thread_state WHERE personaId='bob' AND room='public'`).get().hasPendingMention, 1);
  assert.equal(db.prepare(`SELECT count(*) n FROM town_messages WHERE room=? AND sender='lily'`).get(lily.session).n, 2);

  // Advance 121s -> public focusWindow expires automatically
  ms += 121_000;
  assert.equal(room.inFocusWindow('lily', 'public'), false);
  assert.ok(committedEvents.some(e => e.kind === 'send' && e.room === 'public' && e.mention === 'bob'));
});

test('R11-12 · legacy archive migration initializes chat_thread_state idempotently without unread storm', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: sceneCatalogVersion});
  const s1 = (await f.add('aa')).people[0].session;
  await f.add('bb');
  for (let i = 0; i < 4; i++) await f.say('public', `旧公聊-${i}`);
  await f.say(s1, '旧私聊');
  await f.pulse(false);

  // Drop chat_thread_state rows to simulate legacy pre-M1 database
  f.db.exec('DELETE FROM chat_thread_state');
  f.db.exec('BEGIN');
  const first = migrateChatThreadState(f.db, f.args.clock());
  f.db.exec('COMMIT');
  assert.equal(first.inserted, 4);
  assert.equal(first.total, 4);

  // Re-running migration is strictly idempotent
  f.db.exec('BEGIN');
  const second = migrateChatThreadState(f.db, f.args.clock() + 1000);
  f.db.exec('COMMIT');
  assert.equal(second.inserted, 0);
  assert.equal(second.total, 4);

  const states = f.db.prepare('SELECT * FROM chat_thread_state ORDER BY personaId, room').all();
  assert.ok(states.every(s => s.unreadCount === 0 && s.hasPendingMention === 0));
  assert.equal(states.find(s => s.personaId === 'aa' && s.room === 'public').lastReadSeq, 4);

  // Preview and apply state upgrade idempotently
  f.db.exec('BEGIN');
  const plan = previewChatUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', authorizeTools: false});
  f.db.exec('ROLLBACK');
  f.db.exec('BEGIN');
  const res1 = applyChatUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', approval: plan.approval, authorizeTools: false, ms: f.args.clock()});
  const res2 = applyChatUpgrade({...f.args, db: f.db, worldInstanceId: 'seaside-town-1', approval: plan.approval, authorizeTools: false, ms: f.args.clock()});
  f.db.exec('COMMIT');
  assert.equal(res1.status, 'applied');
  assert.equal(res2.status, 'applied');
});

test('R11-01~12 E2E · openTown(ema-tools/4) full decoupled chat + cross-scene Lili memory + upgrade', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: chatCatalogVersion});
  const sAtori = (await f.add('atori')).people[0].session;
  await f.add('bob');
  await f.send('settings', {id: 'atori', budget: 1, leisure: 1, limit: 60, sharing: false, thinking: 'high'});
  await f.send('settings', {id: 'bob', budget: 1, leisure: 1, limit: 60, sharing: false, thinking: 'high'});

  // 1. Private chat: "以后叫你莉莉，我今天偷偷藏了草莓蛋糕"
  await f.say(sAtori, '以后叫你莉莉，我今天偷偷藏了草莓蛋糕');
  // First turn: NOT in focusWindow yet -> reads via readChat and sends via sendChat
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sendChat', {room: sAtori, text: '记住啦，以后叫我莉莉！'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  // Non-focusWindow first request must NOT have recentMessages pre-stuffed, and tools include readChat/sendChat
  const req0 = f.requests[0];
  assert.ok(req0.tools.some(x => x.name === 'sendChat') && req0.tools.some(x => x.name === 'readChat'));
  assert.doesNotMatch(req0.systemPrompt, /草莓蛋糕/);
  const snap0 = data(req0);
  assert.equal(snap0.chatInbox.find(x => x.room === sAtori).inFocusWindow, false);
  assert.equal(snap0.chatInbox.find(x => x.room === sAtori).recentMessages, undefined);

  // 2. Start NEW private session for atori ("开始新会话") -> "莉莉在吗？"
  const sAtori2 = (await f.send('session', {id: 'atori'})).people.find(p => p.id === 'atori').session;
  assert.notEqual(sAtori2, sAtori);
  await f.say(sAtori2, '莉莉在吗？');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sendChat', {room: sAtori2, text: '莉莉在的！'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  const reqNew = f.requests.at(-3);
  const snapNew = data(reqNew);
  assert.ok(snapNew.memoryCues.selfCognitions.some(c => c.kind === 'self_alias' && c.value === '莉莉'));
  assert.doesNotMatch(reqNew.systemPrompt, /草莓蛋糕/);

  // 3. Public chat room: unmentioned post -> 0 model calls; @bob replies; atori idle wakes, readRoom sees both, recall finds Lili without strawberry cake leak, notebook works in public!
  const beforePubCount = f.requests.length;
  await f.say('public', '莉莉今天海边有风');
  await f.pulse(false);
  assert.equal(f.requests.length, beforePubCount);

  await f.say('public', 'bob来聊聊', 'bob');
  f.reply.push(
    () => tool('readRoom', {limit: 10}),
    () => tool('sendChat', {room: 'public', text: '风确实很舒服呀'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  assert.equal(data(f.requests.at(-3)).chatInbox.find(x => x.room === 'public').mentionPreview, '朋友在公开聊天室@了你');

  // Advance idle for atori -> wakes with public unreadCount=3 -> reads room (sees user + bob), recalls '莉莉', writes notebook, sends public reply
  f.wait(1801);
  const outBase = f.outputs.length;
  f.reply.push(
    () => tool('readRoom', {limit: 10}),
    () => tool('recall', {query: '莉莉'}),
    () => tool('recall', {query: '草莓蛋糕'}),
    () => tool('notebook', {operation: 'create', kind: 'diary', title: '海边群聊', text: '大家在群里聊海风', audience: 'self'}),
    () => tool('sendChat', {room: 'public', text: '我来啦，听见大家在聊天！'}),
  );
  assert.equal(await f.pulse(true), 'completed');

  // Verify atori's public readRoom saw BOTH user and bob's message
  const reqIdle0 = f.requests.at(-5);
  assert.doesNotMatch(reqIdle0.systemPrompt, /草莓蛋糕/);
  const [readRoomOut, recallLili, recallCake, noteOut, sendOut] = f.outputs.slice(outBase).map(o => JSON.parse(o.payload.output));
  assert.ok(readRoomOut.entries.some(e => e.text === '莉莉今天海边有风'));
  assert.ok(readRoomOut.entries.some(e => e.speaker === 'bob' && e.text === '风确实很舒服呀'));

  // Verify recall('莉莉') succeeded, recall('草莓蛋糕') returned unknown (0 leak!)
  assert.equal(recallLili.status, 'recalled');
  assert.ok(recallLili.memories.some(m => JSON.stringify(m).includes('莉莉')));
  assert.equal(recallCake.status, 'unknown');
  assert.deepEqual(recallCake.memories, []);

  // Verify notebook create and sendChat succeeded in non-private scene
  assert.equal(noteOut.status, 'saved');
  assert.equal(sendOut.status, 'sent');

  // 4. Verify physical move within focusWindow (<120s) immediately clears focusUntilMs to 0
  assert.equal(f.one(`SELECT focusUntilMs FROM chat_thread_state WHERE personaId='atori' AND room='public'`).focusUntilMs > 0, true);
  f.wait(5);
  await f.say(sAtori2, '我去厨房看看');
  f.reply.push(
    i => tool('move', {destinationRef: data(i).scene.destinations.find(d => d.name === '小厨房').destinationRef}),
    () => sdk.assistantText('我去厨房啦'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(f.one(`SELECT focusUntilMs FROM chat_thread_state WHERE personaId='atori' AND room='public'`).focusUntilMs, 0);

  // 5. Verify applyChatUpgrade({authorizeTools: true}) upgrades ema-tools/3 -> ema-tools/4 cleanly via openTown(chatApproval)
  const f3 = setup(t, {bodyRule: 2, catalogVersion: sceneCatalogVersion});
  const sLeg = (await f3.add('legacy')).people[0].session;
  await f3.say(sLeg, '升级前私聊：大海真蓝');
  f3.reply.push(
    () => tool('notebook', {operation: 'create', kind: 'diary', title: '升级前日记', text: '旧日记内容', audience: 'self'}),
    () => sdk.assistantText('升级前回复'),
  );
  assert.equal(await f3.pulse(false), 'completed');
  f3.db.exec('BEGIN');
  const upgPlan = previewChatUpgrade({...f3.args, db: f3.db, worldInstanceId: 'seaside-town-1', authorizeTools: true});
  f3.db.exec('ROLLBACK');
  assert.equal(upgPlan.status, 'ready');
  f3.args.chatApproval = upgPlan.approval;
  await f3.restart();
  await f3.restart();
  const legRow = f3.one(`SELECT permissionVersion, runtimeGeneration, toolCatalogVersion FROM people WHERE personaId='legacy'`);
  assert.equal(legRow.permissionVersion, 2);
  assert.equal(legRow.runtimeGeneration, 2);
  assert.equal(legRow.toolCatalogVersion, chatCatalogVersion);
  assert.equal(f3.one(`SELECT count(*) n FROM town_notes WHERE persona='legacy'`).n, 1);
  assert.equal(f3.one(`SELECT count(*) n FROM town_messages WHERE room=?`, sLeg).n, 2);
  await f3.say(sLeg, '升级后消息');
  f3.reply.push(
    () => tool('readChat', {limit: 10}),
    () => tool('sendChat', {room: sLeg, text: '升级后立即能用v4工具'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f3.pulse(false), 'completed');
  const legReqs = f3.requests.at(-3);
  assert.ok(legReqs.tools.some(x => x.name === 'readChat') && legReqs.tools.some(x => x.name === 'sendChat'));
  const legHist = await f3.call('history', {room: sLeg, before: 0});
  assert.equal(legHist.messages.at(-2).feedback.reply, 'delivered');
});

test('P1-1 · first read never sends; direct reply in a pre-existing window survives rereading', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: chatCatalogVersion});
  const sAtori = (await f.add('atori')).people[0].session;

  // Turn 1: Not in focusWindow -> calls readChat + outputs prose (NO sendChat) => 0 sent, feedback.reply === 'silent'
  await f.say(sAtori, '第一句：在忙吗？');
  f.reply.push(
    () => tool('readChat', {}),
    () => sdk.assistantText('（我看过了，先保持沉默不回复）'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(count(f, `town_messages WHERE room='${sAtori}' AND sender IS NOT NULL`), 0);
  const h1 = await f.call('history', {room: sAtori, before: 0});
  assert.deepEqual(h1.messages[0].feedback, {read: true, reply: 'silent', actions: []});

  // Turn 2: Now in focusWindow from Turn 1 -> NO readChat, NO sendChat, outputs direct reply => delivered!
  f.wait(5);
  await f.say(sAtori, '第二句：方便聊吗？');
  f.reply.push(() => sdk.assistantText('方便呀，现在直接回你！'));
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(count(f, `town_messages WHERE room='${sAtori}' AND sender IS NOT NULL`), 1);
  const h2 = await f.call('history', {room: sAtori, before: 0});
  assert.equal(h2.messages.at(-2).feedback.reply, 'delivered');
  assert.equal(h2.messages.at(-1).text, '方便呀，现在直接回你！');

  // Turn 3: Rereading the original thread does not cancel an already open reply window.
  f.wait(5);
  await f.say(sAtori, '第三句：我又发了一条');
  f.reply.push(
    () => tool('readChat', {}),
    () => sdk.assistantText('刚看了上一句。'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(count(f, `town_messages WHERE room='${sAtori}' AND sender IS NOT NULL`), 2);
  const h3 = await f.call('history', {room: sAtori, before: 0});
  assert.equal(h3.messages.at(-2).feedback.reply, 'delivered');
  assert.equal(h3.messages.at(-1).text, '刚看了上一句。');

  f.wait(5);
  await f.say(sAtori, '第四句');
  f.reply.push(() => tool('readChat', {}), () => sdk.assistantText(''));
  assert.equal(await f.pulse(false), 'silent');
  assert.equal(count(f, `town_messages WHERE room='${sAtori}' AND sender IS NOT NULL`), 2);
  assert.equal((await f.call('history', {room: sAtori, before: 0})).messages.at(-1).feedback.reply, 'silent');
});

test('P1-2 · trimToolResult preserves 20-32 latest entries for readRoom({limit:20}) and readChat({limit:32})', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: chatCatalogVersion});
  const sAtori = (await f.add('atori')).people[0].session;
  await f.send('settings', {id: 'atori', budget: 1, leisure: 1, limit: 60, sharing: false, thinking: 'high'});

  // Seed 35 public messages & 35 DM messages (~400B each so 20-32 entries exceed 16KB but stay within 65KB)
  const pad = '海风吹过灯塔，'.repeat(30);
  const nowSec = Math.floor(f.args.clock() / 1000);
  for (let i = 1; i <= 35; i++) {
    f.db.prepare(`INSERT INTO town_messages(room,at,sender,text,mention,receipt) VALUES('public',?,NULL,?,NULL,?)`)
      .run(nowSec - 300 + i, `pub-${i}:${pad}`, randomUUID());
  }
  for (let i = 1; i <= 35; i++) {
    f.db.prepare(`INSERT INTO town_messages(room,at,sender,text,mention,receipt) VALUES(?,?,NULL,?,NULL,?)`)
      .run(sAtori, nowSec - 200 + i, `dm-${i}:${pad}`, randomUUID());
  }

  await f.say(sAtori, 'dm-36:请读最近消息');
  const outIdx = f.outputs.length;
  f.reply.push(
    () => tool('readRoom', {limit: 20}),
    () => tool('readChat', {limit: 32}),
    () => tool('sendChat', {room: sAtori, text: '都看完了！'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  const pubOut = JSON.parse(f.outputs[outIdx].payload.output);
  const dmOut = JSON.parse(f.outputs[outIdx + 1].payload.output);
  assert.equal(pubOut.status, 'history');
  assert.equal(pubOut.entries.length, 20);
  assert.ok(pubOut.entries[0].text.startsWith('pub-16:'));
  assert.ok(pubOut.entries.at(-1).text.startsWith('pub-35:'));

  assert.equal(dmOut.status, 'history');
  assert.equal(dmOut.entries.length, 32);
  assert.ok(dmOut.entries[0].text.startsWith('dm-5:'));
  assert.ok(dmOut.entries.at(-1).text.startsWith('dm-36:'));
});

test('P2-1 & P2-2 · focusWindow seen triggers alias extraction without duplicate history; public readRoom filters by mention audience', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: chatCatalogVersion});
  const sAtori = (await f.add('atori')).people[0].session;
  await f.add('bob');

  // 1) Enter DM focusWindow via Turn 1 readChat + sendChat
  await f.say(sAtori, '以后叫我海星');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sendChat', {room: sAtori, text: '你好！'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  assert.equal(f.one(`SELECT subject FROM persona_cognitions WHERE personaId='atori' AND kind='owner_alias' AND value='海星'`).subject, 'owner');

  // 2) P2-1: Next DM inside focusWindow arrives with alias -> seen() direct receive extracts '小星' without duplicate cognition_history
  f.wait(5);
  const beforeHistCount = count(f, `cognition_history WHERE personaId='atori'`);
  await f.say(sAtori, '以后叫你小星，以后叫我船长');
  f.reply.push(() => sdk.assistantText('记住啦，叫我小星！'));
  assert.equal(await f.pulse(false), 'completed');
  const afterHistCount = count(f, `cognition_history WHERE personaId='atori'`);
  // Only 1 message.received + 1 speech.self (not duplicated by seen extract)
  const receivedRows = f.db.prepare(`SELECT count(*) n FROM cognition_history WHERE personaId='atori' AND source='message.received' AND json_extract(projection,'$.description.text')='以后叫你小星，以后叫我船长'`).get().n;
  assert.equal(receivedRows, 1);
  assert.equal(f.one(`SELECT subject FROM persona_cognitions WHERE personaId='atori' AND kind='owner_alias' AND value='船长'`).subject, 'owner');
  assert.ok(afterHistCount >= beforeHistCount + 1);
  assert.equal(f.db.prepare(`SELECT count(*) n FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias' AND value='小星'`).get().n, 1);

  // 3) P2-2: Public room @bob '以后叫你大壮' + @atori '以后叫你妮妮'
  f.wait(5);
  await f.say('public', '以后叫你大壮', 'bob');
  f.reply.push(() => tool('readRoom', {limit: 10}), () => tool('sendChat', {room: 'public', text: '收到'}), () => sdk.assistantText(''));
  assert.equal(await f.pulse(false), 'completed');

  f.wait(16);
  await f.say('public', '以后叫你妮妮', 'atori');
  f.reply.push(
    () => tool('readRoom', {limit: 10}),
    () => tool('sendChat', {room: 'public', text: '好呀，叫我妮妮'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  const atoriAliases = f.db.prepare(`SELECT value FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias'`).all().map(r => r.value);
  assert.ok(atoriAliases.includes('小星'));
  assert.ok(atoriAliases.includes('妮妮'));
  assert.equal(atoriAliases.includes('大壮'), false);

  // Even if atori is in public focusWindow and another @bob message arrives, seen() does not extract it to atori
  f.wait(16);
  await f.say('public', '以后叫你老王', 'bob');
  f.reply.push(() => sdk.assistantText(''), () => sdk.assistantText(''));
  await f.pulse(false);
  f.wait(16);
  await f.pulse(false);
  const atoriAliasesAfter = f.db.prepare(`SELECT value FROM persona_cognitions WHERE personaId='atori' AND kind='self_alias'`).all().map(r => r.value);
  assert.equal(atoriAliasesAfter.includes('老王'), false);
});

test('P2-3 · sendChat without replyToSeq yields feedback.reply === delivered in /town/history', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: chatCatalogVersion});
  const sAtori = (await f.add('atori')).people[0].session;

  await f.say(sAtori, '请不传 replyToSeq 回复我');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sendChat', {room: sAtori, text: '直接回复你啦'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  const hist = await f.call('history', {room: sAtori, before: 0});
  assert.equal(hist.messages.length, 2);
  assert.deepEqual(hist.messages[0].feedback, {read: true, reply: 'delivered', actions: []});
});

test('M2.5 E2E · openTown(ema-tools/4) sleep consolidation runs once via I04, isolates scopes, and recalls semantic tags', async t => {
  const f = setup(t, { bodyRule: 2, catalogVersion: chatCatalogVersion });
  const sAtori = (await f.add('atori')).people[0].session;

  // Advance past boot + 30s so autonomy and consolidation windows are active
  f.wait(35);

  // 1) Private DM experience (readChat + sendChat)
  await f.say(sAtori, '我今天偷偷藏了草莓甜点');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sendChat', { room: sAtori, text: '哇，我帮你保密！' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  // 2) Public room experience
  f.wait(10);
  await f.say('public', '海边今天风真大呀', 'atori');
  f.reply.push(
    () => tool('readRoom', { limit: 10 }),
    () => tool('sendChat', { room: 'public', text: '是呀，海风很舒服' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  // 3) Put persona to sleep (starts in preparing stage)
  f.wait(10);
  await f.say(sAtori, '晚安，去休息吧');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sleep', { duration: 3600 }),
    () => tool('sendChat', { room: sAtori, text: '晚安，我去睡觉啦' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  const sleepAct = f.one(`SELECT * FROM mat_activities WHERE personaId='atori' AND action='sleep' AND status='active'`);
  assert.equal(sleepAct.stage, 'preparing');

  // Still preparing -> no consolidation job yet
  f.wait(10);
  await f.pulse(true);
  assert.equal(count(f, 'cognition_sleep_jobs'), 0);

  // 4) Advance past PREPARE (30s) -> stage becomes asleep -> consolidation runs once per scope via I04
  f.wait(25);
  const seenPrompts = [];
  const handleScope = input => {
    assert.deepEqual(input.tools, []);
    const payload = JSON.parse(input.messages[0].payload.text);
    seenPrompts.push(payload);
    if (payload.scopeKind === 'private_session') {
      assert.equal(JSON.stringify(payload.events).includes('海风'), false);
      assert.ok(JSON.stringify(payload.events).includes('草莓甜点'));
      return sdk.assistantText(JSON.stringify({
        summary: '主人私下提到藏了草莓甜点',
        tags: ['蛋糕', '点心', '惊喜'],
      }));
    }
    assert.equal(payload.scopeKind, 'public');
    assert.equal(JSON.stringify(payload.events).includes('草莓甜点'), false);
    return sdk.assistantText(JSON.stringify({
      summary: '在公共房间聊到海边微风',
      tags: ['海风', '散步'],
    }));
  };
  f.reply.push(handleScope, handleScope);
  assert.equal(await f.pulse(true), 'completed');
  assert.equal(seenPrompts.length, 2);

  const job = f.one(`SELECT * FROM cognition_sleep_jobs WHERE personaId='atori' AND sleepActivityId=?`, sleepAct.activityId);
  assert.equal(job.status, 'completed');
  assert.equal(job.scopesTotal, 2);
  assert.equal(job.scopesCompleted, 2);
  assert.equal(count(f, `cognition_summaries WHERE personaId='atori'`), 2);

  // 5) Subsequent pulses while still asleep must NOT re-trigger consolidation
  const requestsBefore = f.requests.length;
  f.wait(120);
  await f.pulse(true);
  assert.equal(f.requests.length, requestsBefore);

  // 6) Wake up after sleep completes -> recall semantic synonym '蛋糕' works in DM, zero leak in public
  f.wait(3600);
  await f.pulse(false);
  assert.equal(f.one(`SELECT status FROM mat_activities WHERE activityId=?`, sleepAct.activityId).status, 'completed');

  f.wait(6);
  await f.say(sAtori, '还记得我藏了什么吗');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('recall', { query: '蛋糕' }),
    () => tool('sendChat', { room: sAtori, text: '当然记得，草莓甜点！' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  const privateRecall = result(f.requests.at(-2));
  assert.equal(privateRecall.status, 'recalled');
  assert.ok(privateRecall.memories.some(m => JSON.stringify(m).includes('草莓甜点')));

  f.wait(10);
  await f.say('public', '今天有什么点心吗', 'atori');
  f.reply.push(
    () => tool('readRoom', { limit: 10 }),
    () => tool('recall', { query: '蛋糕' }),
    () => tool('sendChat', { room: 'public', text: '不太清楚呢' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  const publicRecall = result(f.requests.at(-2));
  assert.equal(publicRecall.status, 'unknown');
  assert.equal(publicRecall.memories.length, 0);
});

test('M2.5 E2E · openTown sleep consolidation degrades cleanly on malformed output without interrupting sleep', async t => {
  const f = setup(t, { bodyRule: 2, catalogVersion: chatCatalogVersion });
  const sAtori = (await f.add('atori')).people[0].session;
  f.wait(35);

  await f.say(sAtori, '晚上喝了温热牛奶');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sleep', { duration: 600 }),
    () => tool('sendChat', { room: sAtori, text: '晚安，睡了' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  // Advance into asleep stage and return non-JSON output during sleep consolidation
  f.wait(35);
  f.reply.push(() => sdk.assistantText('这不是合法JSON'));
  assert.equal(await f.pulse(true), 'degraded');

  const actDuringSleep = f.one(`SELECT * FROM mat_activities WHERE personaId='atori' AND action='sleep'`);
  assert.equal(actDuringSleep.status, 'active');
  assert.equal(actDuringSleep.stage, 'asleep');
  const job = f.one(`SELECT * FROM cognition_sleep_jobs WHERE personaId='atori' AND sleepActivityId=?`, actDuringSleep.activityId);
  assert.equal(job.status, 'degraded');
  assert.equal(job.reason, 'INVALID_OUTPUT');

  // Does not retry during the same sleep
  const reqCount = f.requests.length;
  f.wait(60);
  await f.pulse(true);
  assert.equal(f.requests.length, reqCount);

  // Sleep finishes normally and deterministic FTS5 recall still works after waking up
  f.wait(600);
  await f.pulse(false);
  assert.equal(f.one(`SELECT status FROM mat_activities WHERE activityId=?`, actDuringSleep.activityId).status, 'completed');

  f.wait(6);
  await f.say(sAtori, '睡前喝了什么');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('recall', { query: '温热牛奶' }),
    () => tool('sendChat', { room: sAtori, text: '温热牛奶！' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  const recalled = result(f.requests.at(-2));
  assert.equal(recalled.status, 'recalled');
  assert.ok(recalled.memories.some(m => JSON.stringify(m).includes('温热牛奶')));
});

test('M3 · /town/state chatThreads, /town/history readBy and viewer===member isolation', async t => {
  const f = setup(t, {bodyRule: 2, catalogVersion: chatCatalogVersion});
  const sAtori = (await f.add('atori')).people[0].session;
  const sBob = (await f.add('bob')).people[1].session;

  // 1) Initial chatThreads: 2 actors * 2 rooms in town_people.rowid order, all zeros
  const initState = await f.state();
  assert.deepEqual(initState.chatThreads, [
    {personaId: 'atori', name: 'atori', room: 'public', roomKind: 'public', lastReadSeq: 0, unreadCount: 0, hasPendingMention: false, lastMentionSeq: 0, inFocusWindow: false},
    {personaId: 'atori', name: 'atori', room: sAtori, roomKind: 'private', lastReadSeq: 0, unreadCount: 0, hasPendingMention: false, lastMentionSeq: 0, inFocusWindow: false},
    {personaId: 'bob', name: 'bob', room: 'public', roomKind: 'public', lastReadSeq: 0, unreadCount: 0, hasPendingMention: false, lastMentionSeq: 0, inFocusWindow: false},
    {personaId: 'bob', name: 'bob', room: sBob, roomKind: 'private', lastReadSeq: 0, unreadCount: 0, hasPendingMention: false, lastMentionSeq: 0, inFocusWindow: false},
  ]);

  // 2) Unmentioned public post (seq=1) + @bob public post (seq=2)
  await f.say('public', '大家早上好');
  await f.say('public', 'bob早安', 'bob');
  const afterPub = await f.state();
  assert.deepEqual(afterPub.chatThreads.find(x => x.personaId === 'atori' && x.room === 'public'), {
    personaId: 'atori', name: 'atori', room: 'public', roomKind: 'public',
    lastReadSeq: 0, unreadCount: 2, hasPendingMention: false, lastMentionSeq: 0, inFocusWindow: false,
  });
  assert.deepEqual(afterPub.chatThreads.find(x => x.personaId === 'bob' && x.room === 'public'), {
    personaId: 'bob', name: 'bob', room: 'public', roomKind: 'public',
    lastReadSeq: 0, unreadCount: 2, hasPendingMention: true, lastMentionSeq: 2, inFocusWindow: false,
  });

  // 3) bob wakes, calls readRoom + sendChat (seq=3) -> bob enters focusWindow, unread=0, readBy=[bob]
  f.reply.push(
    () => tool('readRoom', {limit: 10}),
    () => tool('sendChat', {room: 'public', text: '早安！'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  const afterBob = await f.state();
  assert.deepEqual(afterBob.chatThreads.find(x => x.personaId === 'bob' && x.room === 'public'), {
    personaId: 'bob', name: 'bob', room: 'public', roomKind: 'public',
    lastReadSeq: 3, unreadCount: 0, hasPendingMention: false, lastMentionSeq: 2, inFocusWindow: true,
  });
  assert.equal(afterBob.chatThreads.find(x => x.personaId === 'atori' && x.room === 'public').unreadCount, 3);

  const pubHist1 = await f.call('history', {room: 'public', before: 0});
  assert.deepEqual(pubHist1.messages.map(m => ({seq: m.seq, readBy: m.readBy})), [
    {seq: 1, readBy: [{id: 'bob', name: 'bob'}]},
    {seq: 2, readBy: [{id: 'bob', name: 'bob'}]},
    {seq: 3, readBy: []},
  ]);
  assert.ok(pubHist1.messages[0].attention && pubHist1.messages[1].attention);

  // 4) DM to atori (seq=4) -> atori reads and replies (seq=5) -> private thread focusWindow + readBy
  await f.say(sAtori, '私聊消息');
  assert.deepEqual((await f.state()).chatThreads.find(x => x.personaId === 'atori' && x.room === sAtori), {
    personaId: 'atori', name: 'atori', room: sAtori, roomKind: 'private',
    lastReadSeq: 0, unreadCount: 1, hasPendingMention: true, lastMentionSeq: 4, inFocusWindow: false,
  });
  f.reply.push(
    () => tool('readChat', {limit: 10}),
    () => tool('sendChat', {room: sAtori, text: '收到私聊啦'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.deepEqual((await f.state()).chatThreads.find(x => x.personaId === 'atori' && x.room === sAtori), {
    personaId: 'atori', name: 'atori', room: sAtori, roomKind: 'private',
    lastReadSeq: 5, unreadCount: 0, hasPendingMention: false, lastMentionSeq: 4, inFocusWindow: true,
  });
  const dmHist = await f.call('history', {room: sAtori, before: 0});
  assert.deepEqual(dmHist.messages[0].readBy, [{id: 'atori', name: 'atori'}]);
  assert.equal(dmHist.messages[0].feedback.reply, 'delivered');
  assert.deepEqual(dmHist.messages[1].readBy, []);

  // 5) Advance past focusWindow -> inFocusWindow becomes false; atori reads public -> readBy sorted by town_people.rowid
  f.wait(121);
  const expiredState = await f.state();
  assert.equal(expiredState.chatThreads.every(x => x.inFocusWindow === false), true);

  await f.say('public', 'atori来看看', 'atori');
  f.reply.push(
    () => tool('readRoom', {limit: 10}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'silent');
  const pubHist2 = await f.call('history', {room: 'public', before: 0});
  // seq 1..3 read by both atori (rowid 1) and bob (rowid 2); seq 6 read by atori only
  assert.deepEqual(pubHist2.messages.find(m => m.seq === 1).readBy, [
    {id: 'atori', name: 'atori'},
    {id: 'bob', name: 'bob'},
  ]);
  assert.deepEqual(pubHist2.messages.find(m => m.seq === 3).readBy, [
    {id: 'atori', name: 'atori'},
  ]);
  assert.deepEqual(pubHist2.messages.find(m => m.seq === 6).readBy, [
    {id: 'atori', name: 'atori'},
  ]);

  // 6) viewer === 'member' / 'ops' / 'guest' never expose chatThreads or readBy or private sessions
  for (const viewer of ['member', 'ops', 'guest']) {
    const host = openTown({...f.args, viewer});
    try {
      const st = await f.call('state', null, 200, host);
      assert.equal(Object.hasOwn(st, 'chatThreads'), false);
      if (viewer === 'member') {
        assert.ok(st.messages.every(m => !Object.hasOwn(m, 'readBy') && !Object.hasOwn(m, 'attention')));
        const h = await f.call('history', {room: 'public', before: 0}, 200, host);
        assert.ok(h.messages.every(m => !Object.hasOwn(m, 'readBy') && !Object.hasOwn(m, 'attention')));
        await f.call('history', {room: sAtori, before: 0}, 403, host);
      }
    } finally {
      await host.close();
    }
  }
});

test('15-M1 · townRoom isHardBusy preserves focusWindow during focus/rest, finalOnly fallback commits authorized reply, and sleep/decline/unmentioned-public stay silent', async t => {
  let ms = Date.UTC(2026, 10, 7, 12, 0);
  const store = openStore({file: ':memory:', projectId: 'demo-15', worldInstanceId: 'seaside-town-1', clock: () => ms});
  t.after(() => store.close());
  const tx = fn => store.db.isTransaction ? fn(store.db) : store.tx(fn);
  const {db, now} = store;

  let identity, room, turns, cleanup, growth, geography, channels, core;
  tx(() => {
    cleanup = cleanupLedger(db);
    const shared = {db, tx, now, worldInstanceId: 'seaside-town-1', cleanup};
    const conversation = Object.fromEntries(['freezeAction', 'privateLetter', 'supports', 'definitions', 'execute', 'valid', 'lookup', 'browse']
      .map(key => [key, (...args) => room.port[key](...args)]));
    core = openCore({
      store: {...store, tx}, projectId: 'demo-15', worldInstanceId: 'seaside-town-1', policy: penguinPolicy,
      authority: () => true, onFinish: (c, r) => room.finish(c, r), conversation, personalInChat: true,
      chatInbox: c => room.inboxSnapshot(c), accepted: c => room.seen(c),
    });
    db.exec(`CREATE TABLE IF NOT EXISTS town_revision(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO town_revision VALUES(1,0)`);
    turns = turnControl(db, cleanup);
    geography = townWorld({...shared, bodyRule: 2});
    identity = townIdentity({
      ...shared, observeOnly: true, catalogVersion: perceptionCatalogVersion, core, geography, turns,
      onJoin: (pid, at) => room.initMember(pid, at),
    });
    channels = townChannels({...shared, active: () => true, grant: () => false, incoming: () => ''});
    room = townRoom({
      ...shared, cleanup, clock: () => Math.floor(ms / 1000), core, turns, geography, identity, channels,
      active: () => true, available: () => true, changed: () => {}, growth: () => growth,
    });
    growth = townGrowth({db, now, active: () => true, changed: () => {}});
    core.advance(Math.floor(ms / 1000));
    core.seed({...world, actors: []});
    identity.save('create', {id: 'lily', name: '莉莉', address: '朋友', profile: '爱看海', training: '', avatar: ''});
    identity.save('create', {id: 'bob', name: '鲍勃', address: '朋友', profile: '爱散步', training: '', avatar: ''});
  });

  const lily = tx(() => identity.person('lily'));
  assert.equal(room.isChatV4('lily'), true);

  const runTurn = (personaId, fn) => tx(() => {
    const turnId = room.offer(ms);
    if (!turnId) throw Error('NO_OFFER');
    const wakeRow = db.prepare(`SELECT t.*, s.contentRef, s.permissionVersion, s.runtimeGeneration, s.wakeId triggerRef
      FROM turns t JOIN stimuli s USING(wakeId) WHERE t.turnId=?`).get(turnId);
    const scope = core.scopeOf(turnId);
    db.prepare(`UPDATE turns SET state='running', leaseId=?, expiresAt=? WHERE turnId=?`).run(randomUUID(), ms + 60000, turnId);
    const running = db.prepare('SELECT * FROM turns WHERE turnId=?').get(turnId);
    const c = Object.freeze({
      schemaVersion: 1, projectId: 'demo-15', worldInstanceId: 'seaside-town-1',
      subjectKind: 'persona', subjectId: personaId, personaId,
      permissionVersion: wakeRow.permissionVersion, runtimeGeneration: wakeRow.runtimeGeneration,
      leaseId: running.leaseId, expiresAt: running.expiresAt, turnId, triggerRef: wakeRow.triggerRef,
      contentRef: wakeRow.contentRef, rootEventId: running.rootEventId, rootDeadline: running.rootDeadline,
      ...(scope.sessionId && {sessionId: scope.sessionId, bindingVersion: scope.bindingVersion}),
      lifeV2: true, lifeV3: true, chatV4: true, bionicMemory: true, ecologyV6: true, culinaryV7: true, perceptionV8: true,
    });
    room.seen(c);
    const out = fn(c);
    db.prepare(`UPDATE turns SET state='completed' WHERE turnId=?`).run(turnId);
    return out;
  });

  // 1. Open focusWindow via readChat, then insert lightweight focus & rest mat_activities -> focusWindow stays active & finish delivers prose
  tx(() => room.message({room: lily.session, text: '第一句', mention: null, requestId: randomUUID()}));
  runTurn('lily', c => {
    room.port.execute(c, {name: 'readChat', args: {}, callId: randomUUID()});
    room.port.execute(c, {name: 'sendChat', args: {room: lily.session, text: '在的'}, callId: randomUUID()});
    room.finish(c, {outcome: 'completed', reply: ''});
  });
  assert.equal(room.inFocusWindow('lily', lily.session), true);

  // Insert active focus activity in mat_activities
  tx(() => db.prepare(`INSERT INTO mat_activities(
    activityId,personaId,action,itemId,contentRevision,rule,permissionVersion,runtimeGeneration,
    status,stage,reasonCode,revision,generation,progress,total,place,actorRevision,lightRevision,itemRevision,since,due,attempts,lease,untilMs
  ) VALUES('act-focus-1','lily','focus',NULL,NULL,2,1,1,'active','focusing',NULL,1,1,0,10,'study',1,1,1,100,200,0,NULL,0)`).run());

  assert.equal(room.inFocusWindow('lily', lily.session), true);
  ms += 5000;
  tx(() => room.message({room: lily.session, text: '看着海时聊两句', mention: null, requestId: randomUUID()}));
  runTurn('lily', c => {
    assert.equal(room.inboxSnapshot(c).find(x => x.room === lily.session).inFocusWindow, true);
    room.finish(c, {outcome: 'completed', reply: '一边看海一边陪你聊天！'});
  });
  assert.equal(db.prepare(`SELECT text FROM town_messages WHERE sender='lily' ORDER BY seq DESC LIMIT 1`).get().text, '一边看海一边陪你聊天！');

  // Switch active activity to rest -> still lightweight, focusWindow preserved
  tx(() => db.prepare(`UPDATE mat_activities SET action='rest' WHERE activityId='act-focus-1'`).run());
  assert.equal(room.inFocusWindow('lily', lily.session), true);

  // 2. finalOnly fallback after readChat (without priorFocus) safely commits reply, while declineReply stays silent
  tx(() => db.prepare(`UPDATE mat_activities SET status='completed' WHERE activityId='act-focus-1'`).run());
  tx(() => room.clearFocus('lily'));
  ms += 5000;
  tx(() => room.message({room: lily.session, text: '工具用光了还能回吗', mention: null, requestId: randomUUID()}));
  runTurn('lily', c => {
    room.port.execute(c, {name: 'readChat', args: {}, callId: randomUUID()});
    room.finish(c, {outcome: 'completed', reply: '虽然行动工具用完了，但我还是回复你啦。', finalOnly: true});
  });
  assert.equal(db.prepare(`SELECT text FROM town_messages WHERE sender='lily' ORDER BY seq DESC LIMIT 1`).get().text, '虽然行动工具用完了，但我还是回复你啦。');

  // declineReply must NEVER commit even with finalOnly: true
  tx(() => room.clearFocus('lily'));
  ms += 5000;
  tx(() => room.message({room: lily.session, text: '这句可以不回', mention: null, requestId: randomUUID()}));
  const countBeforeDecline = db.prepare(`SELECT count(*) n FROM town_messages WHERE sender='lily'`).get().n;
  runTurn('lily', c => {
    const cid = randomUUID();
    const dec = room.port.execute(c, {name: 'declineReply', args: {}, callId: cid});
    db.prepare(`INSERT INTO native_calls VALUES(?,?,?,?,'returned',?)`).run(c.turnId, cid, 'd', 'a', dec.receiptId);
    room.finish(c, {outcome: 'silent', reply: '', finalOnly: true});
  });
  assert.equal(db.prepare(`SELECT count(*) n FROM town_messages WHERE sender='lily'`).get().n, countBeforeDecline);

  // 3. Hard busy (sleep) zeroes focusWindow and blocks implicit reply
  ms += 5000;
  tx(() => room.message({room: lily.session, text: '睡前最后一句', mention: null, requestId: randomUUID()}));
  runTurn('lily', c => {
    db.prepare(`UPDATE mat_activities SET action='sleep', status='active' WHERE activityId='act-focus-1'`).run();
    assert.equal(room.inFocusWindow('lily', lily.session), false);
    room.finish(c, {outcome: 'completed', reply: '睡着了不该发', finalOnly: true});
  });
  assert.equal(db.prepare(`SELECT count(*) n FROM town_messages WHERE sender='lily'`).get().n, countBeforeDecline);

  // 4. Unmentioned public chat message triggers zero inputs/calls
  const inputsBeforePub = db.prepare(`SELECT count(*) n FROM town_inputs`).get().n;
  tx(() => room.message({room: 'public', text: '普通群聊不艾特任何人', mention: null, requestId: randomUUID()}));
  assert.equal(db.prepare(`SELECT count(*) n FROM town_inputs`).get().n, inputsBeforePub);
});

test('15-M1 P2 · allowFinalOnlyImplicit requires priorFocus or reading target room in turn', async t => {
  const f = setup(t, {
    bodyRule: 2,
    catalogVersion: perceptionCatalogVersion,
    callLimits: {...penguinCallLimits, toolCalls: 2},
  });
  const sAtori = (await f.add('atori')).people[0].session;

  // 1) DM without priorFocus and without readChat (even after calling readRoom) -> finalOnly monologue stays silent
  await f.say(sAtori, '未读私聊：今天天气如何？');
  f.reply.push(
    () => tool('observe', {}),
    () => tool('readRoom', {limit: 5}),
    () => sdk.assistantText('自言自语：书房光线真不错，不该发给未读私聊。'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(count(f, `town_messages WHERE room='${sAtori}' AND sender='atori'`), 0);
  assert.equal(f.one(`SELECT status FROM town_inputs WHERE persona='atori' ORDER BY seq DESC LIMIT 1`).status, 'silent');
  const dmHist1 = await f.call('history', {room: sAtori, before: 0});
  assert.equal(dmHist1.messages[0].feedback.reply, 'silent');

  // 2) Public @mention without priorFocus and without readRoom -> finalOnly monologue stays silent
  f.wait(121);
  await f.say('public', '未读群聊艾特：atori在吗？', 'atori');
  f.reply.push(
    () => tool('observe', {}),
    () => tool('observe', {}),
    () => sdk.assistantText('自言自语：没有读群聊，不该发到公开聊天室。'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(count(f, `town_messages WHERE room='public' AND sender='atori'`), 0);
  assert.equal(f.one(`SELECT status FROM town_inputs WHERE persona='atori' ORDER BY seq DESC LIMIT 1`).status, 'silent');
  const pubHist = await f.call('history', {room: 'public', before: 0});
  assert.deepEqual(pubHist.messages.at(-1).attention, {offered: 1, read: 0, replied: 0, failed: 0, pending: false});

  // 3) Public @mention without priorFocus WITH readRoom -> finalOnly fallback commits reply
  f.wait(16);
  await f.say('public', '读过群聊后再用光工具', 'atori');
  f.reply.push(
    () => tool('readRoom', {limit: 10}),
    () => tool('observe', {}),
    () => sdk.assistantText('读过群聊后用尽工具仍可回复！'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(
    f.one(`SELECT text FROM town_messages WHERE room='public' AND sender='atori' ORDER BY seq DESC LIMIT 1`).text,
    '读过群聊后用尽工具仍可回复！',
  );

  // 4) Public @mention WITH priorFocus (and without readRoom) -> finalOnly fallback commits reply
  f.wait(16);
  await f.say('public', '公开焦点窗内再艾特一次', 'atori');
  f.reply.push(
    () => tool('observe', {}),
    () => tool('observe', {}),
    () => sdk.assistantText('焦点窗内被艾特，用尽工具也能回复！'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(
    f.one(`SELECT text FROM town_messages WHERE room='public' AND sender='atori' ORDER BY seq DESC LIMIT 1`).text,
    '焦点窗内被艾特，用尽工具也能回复！',
  );

  // 5) DM WITH priorFocus (and without readChat) -> finalOnly fallback commits reply
  f.wait(5);
  await f.say(sAtori, '先打开私聊焦点窗');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sendChat', {room: sAtori, text: '打开私聊窗啦'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(false), 'completed');

  f.wait(5);
  await f.say(sAtori, '私聊焦点窗内如果用光工具呢？');
  f.reply.push(
    () => tool('observe', {}),
    () => tool('observe', {}),
    () => sdk.assistantText('私聊焦点窗内用尽工具也能正常回复！'),
  );
  assert.equal(await f.pulse(false), 'completed');
  assert.equal(
    f.one(`SELECT text FROM town_messages WHERE room=? AND sender='atori' ORDER BY seq DESC LIMIT 1`, sAtori).text,
    '私聊焦点窗内用尽工具也能正常回复！',
  );
});
