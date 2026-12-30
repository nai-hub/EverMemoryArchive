import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync,constants as sql} from 'node:sqlite';
import {openTown} from '../src/town.mjs';
import {validNote} from '../src/town-growth.mjs';
import {roomMemoryKey} from '../src/town-room.mjs';
import {chatCatalogVersion, bionicCatalogVersion} from '../src/tool-catalog.mjs';
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};

// S-DET. Local SDK transport, synthetic model records, no provider or adapters.
const sdk=await import(join(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'),'node_modules/@prismshadow/penguin-core/dist/index.js'));
const tool=(name,args,toolCallId=randomUUID())=>sdk.toolCall({name,arguments:JSON.stringify(args),toolCallId});
const output=i=>JSON.parse(i.messages.at(-1).payload.output);
const create=(kind='diary',text='潮声',audience='owner')=>({operation:'create',kind,title:'今天',text,audience});
const empty={items:[],more:false,next:0};
const tabs=['profile','memory','plans','diary','memos','growth','relations'];
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'ema-growth-test-')),file=join(dir,'test.sqlite');
  const requests=[],actions=[];
  let ms=Date.UTC(2026,11,2),allowed=true;
  const args={file,sdk,projectId:'growth-test',world,card:{name:'测试',summary:'测试'},automatic:false,
    authorized:()=>allowed,clock:()=>ms,async generate({permit,wire}) {
      assert.equal(permit(Buffer.byteLength(wire)),true);
      const input=JSON.parse(wire);requests.push(input);
      const record=actions.length?await actions.shift()(input):sdk.assistantText('回信');
      return {value:Array.isArray(record)?record:[record],inputUnits:500,outputUnits:100};
    }};
  let api=openTown(args);
  const db=new DatabaseSync(file);
  t.after(async()=>{await api.close();db.close();rmSync(dir,{recursive:true,force:true});});
  const one=(sql,...params)=>db.prepare(sql).get(...params);
  const version=()=>one('SELECT version FROM town_revision').version;
  async function call(op,body,status=200,host=api) {
    const result=await host.handle({path:'/town/'+op,method:body?'POST':'GET',headers:{'content-type':'application/json'},body});
    assert.equal(result.status,status,`${op} ${result.body.error}`);return result.body;
  }
  const send=(op,data)=>call(op,{...data,version:version(),requestId:randomUUID()});
  const page=async(tab,id='aa',before=0)=>call('growth',{id,tab,before,version:(await call('state')).growthVersion});
  const add=async(id='aa',training='')=>(await send('create',{name:id,id,training,address:'老朋友',avatar:'',profile:'私有人格与内心独白'})).people.find(p=>p.id===id).session;
  const say=(room,text='来信',mention=null)=>send('message',{room,text,mention});
  const pulse=()=>api.pulse(false);
  async function note(room,a) {
    const start=requests.length;
    actions.push(()=>tool('notebook',a));await say(room);
    assert.equal(await pulse(),'completed');
    assert.equal(requests.length,start+2);
    return output(requests.at(-1));
  }
  return {args,db,requests,actions,one,call,send,page,add,say,pulse,note,version,
    revoke:()=>{allowed=false;},wait:()=>{ms+=16000;},restart:async()=>{await api.close();api=openTown(args);}};
}

test('I05/I06 本人主动分享、私存、回顾、改版、撤回，换会话和重启后仍由同一角色持有',async t=>{
  const f=fixture(t),room=await f.add();
  const old=f.version();
  const saved=await f.note(room,create());
  assert.equal(saved.status,'saved');assert.equal(saved.audience,'owner');
  assert.equal(f.requests[0].tools.filter(x=>x.name==='notebook').length,1);
  assert.ok(f.requests[0].tools.length<=26);
  assert.equal(f.version(),old+2);
  const receipt=f.one(`SELECT k.state,r.result FROM town_notes n JOIN town_tools r USING(receipt)
    JOIN native_calls k USING(turnId,callId) WHERE k.receiptId=n.receipt`);
  assert.equal(receipt.state,'returned');assert.deepEqual(JSON.parse(receipt.result),saved);
  const first=await f.page('diary');
  assert.equal(first.items[0].text,'潮声');assert.equal(first.items[0].at,Date.UTC(2026,11,2)/1000);
  const prior=f.version();
  await f.note(room,create('diary','只给自己看的文字','self'));
  assert.equal(f.version(),prior+1);assert.deepEqual(await f.page('diary'),first);
  const fresh=(await f.send('session',{id:'aa'})).people[0].session;
  await f.restart();assert.deepEqual(await f.page('diary'),first);
  const review=await f.note(fresh,{operation:'review',page:0,kind:'diary'});
  assert.equal(review.entries.length,2);
  assert.equal(review.entries[0].text,'只给自己看的文字');
  assert.equal(review.entries[1].noteRef,saved.noteRef);
  assert.doesNotMatch(JSON.stringify(f.requests.at(-2)),/潮声|只给自己看的文字/);
  const next=await f.note(fresh,{...create('diary','改过的记录'),operation:'update',noteRef:saved.noteRef});
  assert.notEqual(next.noteRef,saved.noteRef);
  assert.equal((await f.page('diary')).items[0].text,'改过的记录');
  assert.equal((await f.note(fresh,{operation:'withdraw',noteRef:saved.noteRef})).reasonCode,'NOT_AVAILABLE');
  const withdrawn=await f.note(fresh,{operation:'withdraw',noteRef:next.noteRef});
  assert.equal(withdrawn.status,'withdrawn');await f.restart();
  assert.deepEqual(await f.page('diary'),empty);
  assert.ok((await f.note(fresh,{operation:'review',page:0})).entries.every(n=>n.audience==='self'));
  assert.equal(f.one('PRAGMA foreign_key_check'),undefined);
});

test('I11 只读分页只含授权对话、会话、训练来源和发布回执，保留真实出处',async t=>{
  const f=fixture(t);
  const {training}=await f.send('train',{id:'aa',corpus:'悄悄说一句。\n你好吗？'});
  const room=await f.add('aa',training);
  const baseline=f.one('SELECT profile FROM people').profile;
  await f.say(room,'我说我们去了月球');
  assert.deepEqual(await f.page('memory'),empty);
  await f.pulse();
  await f.say(room,'不答的信');f.actions.push(()=>tool('declineReply',{}));assert.equal(await f.pulse(),'silent');
  await f.send('settings',{id:'aa',budget:1,leisure:0,limit:60,sharing:true,thinking:'low'});
  f.actions.push(()=>tool('compose',{text:'已发布动态'}),i=>{
    const {targets,contentRef}=output(i);
    return tool('share',{purpose:'moments',contentRef,audienceRef:targets[0].audienceRef});
  });
  await f.say('public','公开来信','aa');await f.pulse();f.wait();
  f.actions.push(()=>tool('compose',{text:'未分享草稿'}));
  await f.say('public','另一封','aa');await f.pulse();
  await f.send('session',{id:'aa'});
  const bb=await f.add('bb');await f.say(bb,'乙的私聊');await f.pulse();await f.restart();
  const attempts=f.requests.length,version=f.version();
  const archive=Object.fromEntries(await Promise.all(tabs.map(async tab=>[tab,await f.page(tab)])));
  assert.doesNotMatch(JSON.stringify(archive),/乙的私聊|不答的信|未分享草稿|私有人格|悄悄说|receipt|turnId|noteRef|permissionVersion|thinking/);
  assert.match(JSON.stringify(archive.profile),/本地训练/);
  assert.match(JSON.stringify(archive.growth),/已发布动态/);
  assert.equal(archive.growth.items.filter(x=>x.title.includes('最早可回查')).length,2);
  assert.match(JSON.stringify(archive.memory),/公开来信/);
  const exchange=archive.memory.items.find(item=>item.room===room);
  assert.match(exchange.text,/我说我们去了月球/);assert.match(exchange.source,/对话原文/);
  assert.equal(exchange.seq,2);assert.equal(archive.relations.items.filter(i=>i.room && !i.seq).length,2);
  assert.equal(f.version(),version);assert.equal(f.requests.length,attempts);
  assert.equal(f.one("SELECT profile FROM people WHERE personaId='aa'").profile,baseline);
  assert.doesNotMatch(JSON.stringify(await f.page('memory','bb')),/月球|已发布动态|公开来信/);
});

test('I06 各类分享保留本人视角，约定和进度不宣告履约，也不创建日程',async t=>{
  const f=fixture(t),room=await f.add();
  for (const kind of ['memos','memory','growth','relations']) {
    const note=create(kind,`本人记录-${kind}`);
    await f.note(room,note);
    const row=(await f.page(kind)).items.find(item=>item.text===note.text);
    assert.equal(row.status,'本人自述');assert.match(row.source,/主动分享/);
    assert.deepEqual(Object.keys(row).sort(),['at','source','status','text','title']);
  }
  const plan={...create('plans','明天一起去散步'),dueAt:1800000000,progress:'promise'};
  const {noteRef}=await f.note(room,plan);
  const first=await f.page('plans');
  assert.equal(first.items[0].status,'本人承诺');assert.match(first.items[0].text,/期限/);
  await f.note(room,{...plan,noteRef,operation:'update',progress:'reportedDone'});
  const second=await f.page('plans');
  assert.equal(second.items.length,1);assert.equal(second.items[0].status,'自述已完成');
  assert.equal(f.one('SELECT count(*) n FROM appointments').n,0);
  assert.equal(f.one('SELECT count(*) n FROM intentions').n,0);
  assert.equal(f.one('SELECT count(*) n FROM town_channel_outbox').n,0);
  assert.doesNotMatch(JSON.stringify(await f.call('state')),/本人记录|一起去散步/);
  assert.doesNotMatch(JSON.stringify(await f.call('export',{version:f.version()})),/本人记录|一起去散步/);
});

test('I05 禁止正文、公开任务、冒名和跨角色写读。重复原生调用只提交一次，中止后不执行下一项',async t=>{
  const f=fixture(t),room=await f.add();
  const zero=()=>assert.equal(f.one('SELECT count(*) n FROM town_notes').n,0);
  await f.say(room,JSON.stringify(create()));
  f.actions.push(()=>sdk.assistantText(JSON.stringify({name:'notebook',args:create()})));
  await f.pulse();zero();
  await f.say('public','来信','aa');f.actions.push(()=>tool('notebook',create()));await f.pulse();zero();
  assert.ok(!f.requests.find(r=>r.systemPrompt.includes('本世界公开聊天室')).tools.some(x=>x.name==='notebook'));
  await f.say(room);f.actions.push(()=>[tool('declineReply',{}),tool('notebook',create())]);
  const attempts=f.requests.length;
  assert.equal(await f.pulse(),'silent');assert.equal(f.requests.length,attempts+1);zero();
  assert.equal((await f.note(room,{...create(),personaId:'bb'})).reasonCode,'INVALID_ARGUMENT');zero();
  const callId=randomUUID(),action=()=>tool('notebook',create(),callId);
  await f.say(room);f.actions.push(action,action);await f.pulse();
  const saved=output(f.requests.at(-1));
  assert.equal(saved.status,'saved');assert.equal(f.one('SELECT count(*) n FROM town_notes').n,1);
  assert.equal(f.one('SELECT count(*) n FROM town_tools WHERE callId=?',callId).n,1);
  const bb=await f.add('bb');
  assert.deepEqual((await f.note(bb,{operation:'review',page:0})).entries,[]);
  const withdraw=noteRef=>f.note(bb,{operation:'withdraw',noteRef});
  assert.deepEqual(await withdraw(saved.noteRef),await withdraw(randomUUID()));
  assert.deepEqual(await f.page('diary','bb'),empty);
  assert.equal((await f.page('diary')).items.length,1);
});

test('I05/I11 过期身份与权限失效，非主人、旧版本均不可读，推理中途切换会话不写入',async t=>{
  const f=fixture(t),room=await f.add();
  await f.note(room,create());
  const b={id:'aa',tab:'diary',version:(await f.call('state')).growthVersion,before:0};
  for (const viewer of ['member','ops','guest']) {
    const host=openTown({...f.args,viewer});
    try {await f.call('growth',b,403,host);} finally {await host.close();}
  }
  for (const invalid of [{tab:'experiences'},{before:-1},{before:0.1},{edit:true}]) await f.call('growth',{...b,...invalid},400);
  await f.call('growth',{...b,version:b.version-1},409);
  await f.say(room);
  f.actions.push(async()=>{await f.send('session',{id:'aa'});return tool('notebook',create('memos','过期版本'));});
  await f.pulse();assert.deepEqual(await f.page('memos'),empty);
  f.db.exec("UPDATE people SET enabled=0,permissionVersion=permissionVersion+1,runtimeGeneration=runtimeGeneration+1 WHERE personaId='aa'");
  await f.call('growth',{...b,version:f.version()},404);
  f.db.exec("UPDATE people SET enabled=1 WHERE personaId='aa'");
  assert.deepEqual(await f.page('diary'),empty);assert.deepEqual(await f.page('memory'),empty);
  f.revoke();await f.call('growth',{...b,version:f.version()},403);
});

test('I11 同秒记录稳定翻页，未分享笔记不进入结果或分页计数',async t=>{
  const f=fixture(t),room=await f.add();
  for (let i=0;i<21;i++) await f.note(room,create('memos',`第 ${i} 条`));
  const head=await f.page('memos');assert.equal(head.more,true);assert.equal(head.next,20);
  const tail=await f.page('memos','aa',head.next);assert.equal(tail.more,false);assert.equal(tail.next,0);
  assert.equal(new Set([...head.items,...tail.items].map(i=>i.text)).size,21);
  await f.note(room,create('memos','私密','self'));
  assert.deepEqual(await f.page('memos'),head);assert.deepEqual(await f.page('memos','aa',head.next),tail);
  const review=await f.note(room,{operation:'review',page:1,kind:'memos'});
  assert.equal(review.more,true);assert.equal(review.entries.length,4);
  assert.deepEqual(await f.page('memos','aa',Number.MAX_SAFE_INTEGER),empty);
});

test('I05 严格校验操作、受众、引用、字段与范围',()=>{
  for (const bad of [null,{},[],{...create(),audience:'qq'},{...create(),audience:undefined},{...create(),text:'\0'},
    {...create(),kind:'profile'},{...create(),progress:'todo'},{...create(),noteRef:'extra'},{...create(),operation:'update'},
    {...create(),operation:'withdraw'},{operation:'review',page:-1},{operation:'review',page:0,persona:'aa'},
    create('plans'),{...create('plans'),progress:'constructor'},{...create('plans'),progress:'todo',dueAt:1e17}]) {
    assert.equal(validNote(bad),false);
  }
});

test('I05/I11 无分享依据的意愿、私存笔记和不一致的回执不向主人展示',async t=>{
  const f=fixture(t),room=await f.add();
  f.actions.push(()=>tool('rememberIntent',{operation:'create',text:'未分享的私人意愿'}));
  await f.say(room);await f.pulse();
  assert.equal(f.one('SELECT count(*) n FROM intentions').n,1);
  await f.note(room,{...create('plans','私存计划','self'),progress:'todo'});
  assert.deepEqual(await f.page('plans'),empty);
  assert.doesNotMatch(JSON.stringify(await Promise.all(tabs.map(tab=>f.page(tab)))),/未分享的私人意愿|私存计划/);
  f.db.exec("UPDATE town_notes SET audience='owner'");
  assert.deepEqual(await f.page('plans'),empty);
  await f.note(room,create());
  f.db.exec(`UPDATE native_calls SET state='pending' WHERE receiptId IN (SELECT receipt FROM town_notes WHERE kind='diary')`);
  assert.deepEqual(await f.page('diary'),empty);
});

test('I05 写回执故障原子回滚，不留下分享、版本增量或自动重试',async t=>{
  const f=fixture(t),room=await f.add();
  f.db.exec(`CREATE TRIGGER fail_note_receipt BEFORE INSERT ON town_tools BEGIN SELECT RAISE(ABORT,'fixture'); END`);
  await f.say(room);const before=f.version();
  f.actions.push(()=>tool('notebook',create()));
  assert.equal(await f.pulse(),'NEEDS_ATTENTION');
  assert.equal(f.version(),before);
  assert.equal(f.one('SELECT count(*) n FROM town_notes').n,0);
  assert.deepEqual(await f.page('diary'),empty);
  await f.restart();await f.pulse();assert.equal(f.requests.length,1);
});

test('M01 新回复使成长记录的翻页版本失效，同时保留其他编辑草稿版本',async t=>{
  const f=fixture(t),room=await f.add();
  for(let i=0;i<21;i++) {await f.say(room);await f.pulse();}
  await f.say(room);
  const before=await f.call('state'),first=await f.page('memory');assert.ok(first.more);
  await f.pulse();
  const after=await f.call('state');assert.equal(before.version,after.version);
  assert.ok(after.growthVersion>before.growthVersion);
  await f.call('growth',{id:'aa',tab:'memory',before:first.next,version:before.growthVersion},409);
  const head=await f.page('memory'),tail=await f.page('memory','aa',head.next);
  assert.equal(new Set([...head.items,...tail.items].map(r=>r.seq)).size,22);
});

test('059 · old protocol replies are not republished by the growth views', async t=>{
  const f=fixture(t),room=await f.add();await f.say(room,'owner quote <｜DSML｜calls>');
  assert.equal(await f.pulse(),'completed');
  assert.match(JSON.stringify(await f.page('memory')),/owner quote/);
  f.db.exec("UPDATE town_messages SET text='<｜DSML｜calls>internal' WHERE sender='aa'");
  for(const tab of ['memory','relations','growth']) {
    const page=JSON.stringify(await f.page(tab));
    assert.doesNotMatch(page,/internal/);assert.match(page,/异常输出已隐藏/);
  }
  assert.equal(f.one("SELECT count(*) n FROM town_messages WHERE text LIKE '%internal%'").n,1);
});

import { townGrowth } from '../src/town-growth.mjs';
import { openStore } from '../src/store.mjs';
import { cognition } from '../src/cognition.mjs';
import { runtime, digest, sessionKey } from '../src/runtime.mjs';

test('M2: townGrowth supports onNoteSaved, chatV4/allowAllNotebook full notebook, and searchNotes with publicOnly isolation', t => {
  let ms = 1_700_000_000_000;
  const store = openStore({ file: ':memory:', projectId: 'tg-m2', worldInstanceId: 'tg-w', clock: () => ms++ });
  t.after(() => store.close());
  const { db, tx, now } = store;
  const actors = runtime(store);
  actors.register({ personaId: 'p1', profile: 'p1', tools: ['observe'] });

  db.exec(`
    CREATE TABLE town_people(id TEXT PRIMARY KEY, name TEXT, address TEXT, trainingSource TEXT, session TEXT, at INTEGER) STRICT;
    CREATE TABLE town_sessions(id TEXT PRIMARY KEY, persona TEXT, at INTEGER) STRICT;
    CREATE TABLE town_messages(seq INTEGER PRIMARY KEY, room TEXT, at INTEGER, sender TEXT, text TEXT, mention TEXT, receipt TEXT, replyTo INTEGER) STRICT;
    CREATE TABLE town_moments(seq INTEGER PRIMARY KEY, at INTEGER, sender TEXT, content TEXT, receipt TEXT, audience TEXT) STRICT;
    CREATE TABLE town_tools(turnId TEXT, callId TEXT, receipt TEXT UNIQUE NOT NULL, result TEXT NOT NULL, PRIMARY KEY(turnId, callId)) STRICT;
    CREATE TABLE town_inputs(seq INTEGER, persona TEXT, generation INTEGER, permissionVersion INTEGER, runtimeGeneration INTEGER, deadline INTEGER, turnId TEXT UNIQUE, seenAt INTEGER, status TEXT, PRIMARY KEY(seq, persona)) STRICT;
    CREATE TABLE native_calls(turnId TEXT, callId TEXT, digest TEXT NOT NULL, attemptId TEXT NOT NULL, state TEXT NOT NULL, receiptId TEXT, PRIMARY KEY(turnId, callId)) STRICT;
    INSERT INTO town_people VALUES('p1','P1','主人','','s1',1);
  `);

  const savedEvents = [];
  const tg = townGrowth({
    db,
    now,
    active: () => true,
    changed: () => {},
    onNoteSaved: (c, info) => savedEvents.push({ turnId: c.turnId, ...info }),
  });

  // Create an initiative turn (no town_inputs row, no seenAt)
  const wakeId = actors.signal({ personaId: 'p1', sourceId: 'life:1', contentRef: 'initiative', deadline: ms + 60000 });
  const ack = actors.consume(wakeId);
  actors.confirm(ack);
  const c = actors.claim('p1');
  const attemptId = 'att-1';

  const runNote = (ctx, callId, args) => tx(() => {
    const receipt = `rcpt-${callId}`;
    db.prepare("INSERT INTO native_calls VALUES(?,?,?,?,'pending',NULL)").run(ctx.turnId, callId, digest(['notebook', args]), attemptId);
    const out = tg.execute({ ...ctx, attemptId }, { name: 'notebook', callId, args }, receipt);
    db.prepare("INSERT INTO town_tools VALUES(?,?,?,?)").run(ctx.turnId, callId, receipt, JSON.stringify(out));
    db.prepare("UPDATE native_calls SET state='returned', receiptId=? WHERE turnId=? AND callId=?").run(receipt, ctx.turnId, callId);
    return out;
  });

  // Without chatV4/allowAllNotebook, initiative cannot create "plans" or review
  assert.equal(runNote(c, 'c1', { operation: 'create', kind: 'plans', audience: 'self', title: '计划', text: '散步', progress: 'todo' }).reasonCode, 'NOT_AVAILABLE');
  assert.equal(runNote(c, 'c2', { operation: 'review', page: 0 }).reasonCode, 'NOT_AVAILABLE');

  // With chatV4: true, full notebook works in initiative/solo & any authorized turn without seenAt
  const cV4 = { ...c, chatV4: true };
  const s1 = runNote(cV4, 'c3', { operation: 'create', kind: 'plans', audience: 'self', title: '秘密计划', text: '偷偷做草莓蛋糕', progress: 'todo' });
  assert.equal(s1.status, 'saved');
  const s2 = runNote(cV4, 'c4', { operation: 'create', kind: 'memos', audience: 'owner', title: '公开备忘', text: '周末去海边看莉莉' });
  assert.equal(s2.status, 'saved');
  assert.equal(savedEvents.length, 2);

  // Update triggers onNoteSaved; review & withdraw do NOT trigger onNoteSaved
  const s3 = runNote(cV4, 'c5', { operation: 'update', noteRef: s2.noteRef, kind: 'memos', audience: 'owner', title: '公开备忘v2', text: '周末去海边散步' });
  assert.equal(s3.status, 'saved');
  assert.equal(savedEvents.length, 3);
  const rev = runNote(cV4, 'c6', { operation: 'review', page: 0 });
  assert.equal(rev.status, 'notes');
  assert.equal(rev.entries.length, 2);
  assert.equal(savedEvents.length, 3);

  // searchNotes with publicOnly: true hides audience=self note
  assert.equal(tg.searchNotes('p1', 1, 1, '草莓蛋糕', { publicOnly: true }).length, 0);
  assert.equal(tg.searchNotes('p1', 1, 1, '草莓蛋糕', { publicOnly: false }).length, 1);
  assert.equal(tg.searchNotes('p1', 1, 1, '海边', { publicOnly: true }).length, 1);

  // Withdraw moves audience to self and does not trigger onNoteSaved
  const w1 = runNote(cV4, 'c7', { operation: 'withdraw', noteRef: s3.noteRef });
  assert.equal(w1.status, 'withdrawn');
  assert.equal(savedEvents.length, 3);
  assert.equal(tg.searchNotes('p1', 1, 1, '海边', { publicOnly: true }).length, 0);
});

test('M3 · profile/growth/relations 只读投影跨场景认知与公开或个人入睡摘要，绝不泄露私聊摘要或内部ID', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-growth-m3-'));
  const file = join(dir, 'test.sqlite');
  const actions = [];
  let ms = Date.UTC(2026, 11, 2);
  let api = openTown({
    file, sdk, projectId: 'growth-m3', world, card: {name: '测试', summary: '测试'},
    automatic: false, bodyRule: 2, catalogVersion: chatCatalogVersion, sleepConsolidation: true,
    authorized: () => true, clock: () => ms,
    async generate({permit, wire}) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const input = JSON.parse(wire);
      const record = actions.length ? await actions.shift()(input) : sdk.assistantText('收到');
      return {value: Array.isArray(record) ? record : [record], inputUnits: 500, outputUnits: 100};
    },
  });
  const db = new DatabaseSync(file);
  t.after(async () => { await api.close(); db.close(); rmSync(dir, {recursive: true, force: true}); });
  const call = async (op, body) => {
    const res = await api.handle({path: '/town/' + op, method: body ? 'POST' : 'GET', headers: {'content-type': 'application/json'}, body});
    assert.equal(res.status, 200, op + ': ' + res.body?.error);
    return res.body;
  };
  const send = async (op, data) => call(op, {...data, version: (await call('state')).version, requestId: randomUUID()});
  const page = async (tab, id = 'aa', before = 0) => call('growth', {id, tab, before, version: (await call('state')).growthVersion});

  const room = (await send('create', {name: 'aa', id: 'aa', training: '', address: '老朋友', avatar: '', profile: '海边成长'})).people[0].session;

  // 1) Extract self_alias & owner_alias via real chat flow
  await send('message', {room, text: '以后叫你小星，以后叫我阿明', mention: null});
  actions.push(
    () => tool('readChat', {}),
    () => tool('sendChat', {room, text: '记住啦，阿明！'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(false), 'completed');

  // Native sendChat has no explicit replyTo here. Its real receipt and
  // same-turn reading, not proximity in the conversation, prove the exchange.
  const nativeMemory=await page('memory');
  assert.equal(nativeMemory.items.length,1);
  assert.match(nativeMemory.items[0].source,/已读与发送回执/);
  assert.doesNotMatch(JSON.stringify(nativeMemory),/以后叫你小星|记住啦，阿明/);
  db.exec('UPDATE town_readings SET at=at+60000');
  assert.deepEqual((await page('memory')).items,[]);
  db.exec('UPDATE town_readings SET at=at-60000');

  const gvAfterAlias = (await call('state')).growthVersion;
  const profile1 = await page('profile');
  assert.ok(profile1.items.some(i => i.title === '本人稳定认知 · 自我称呼' && i.text === '小星' && i.source === '跨场景稳定认知 · 只读' && i.at === Math.floor(ms / 1000)));
  assert.ok(profile1.items.some(i => i.title === '本人稳定认知 · 主人称呼' && i.text === 'owner：阿明' && i.source === '跨场景稳定认知 · 只读'));

  // 2) Add preference, growth_trait, habit, relation_fact + retracted cognition; verify growthVersion increments
  ms += 5000;
  db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run('cog-pref', 'aa', 'preference', '饮品', '喜欢海盐乌龙', 1.0, 'personal', 'ev-secret-1', 'sess-secret-1', 'active', ms, ms);
  db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run('cog-trait', 'aa', 'growth_trait', '心态', '更加从容', 1.0, 'public', 'ev-secret-2', 'public', 'active', ms, ms);
  db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run('cog-habit', 'aa', 'habit', '清晨', '去灯塔散步', 1.0, 'personal', null, null, 'active', ms, ms);
  db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run('cog-rel', 'aa', 'relation_fact', 'bob', '一起看日出', 1.0, 'public', 'ev-secret-3', 'public', 'active', ms, ms);
  db.prepare(`INSERT INTO persona_cognitions(cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run('cog-old', 'aa', 'preference', '旧爱好', '已撤回认知', 1.0, 'personal', null, null, 'retracted', ms, ms);

  const gvAfterCog = (await call('state')).growthVersion;
  assert.equal(gvAfterCog, gvAfterAlias + 4);

  const profile2 = await page('profile');
  assert.ok(profile2.items.some(i => i.title === '本人稳定认知 · 偏好' && i.text === '饮品：喜欢海盐乌龙' && i.source === '跨场景稳定认知 · 只读'));
  assert.ok(profile2.items.some(i => i.title === '本人稳定认知 · 成长特征' && i.text === '心态：更加从容' && i.source === '跨场景稳定认知 · 只读'));
  assert.ok(profile2.items.some(i => i.title === '本人稳定认知 · 习惯' && i.text === '清晨：去灯塔散步' && i.source === '跨场景稳定认知 · 只读'));
  assert.ok(profile2.items.some(i => i.title === '小镇角色档案'));

  const relations = await page('relations');
  assert.ok(relations.items.some(i => i.title === '本人关系认知' && i.text === 'bob：一起看日出' && i.source === '跨场景关系认知 · 只读' && i.at === Math.floor(ms / 1000)));

  // 3) Add sleep summaries for personal(''), public(roomMemoryKey('public', pv)) and private DM(roomMemoryKey(room, pv))
  ms += 5000;
  const pv = db.prepare("SELECT permissionVersion FROM people WHERE personaId='aa'").get().permissionVersion;
  const pubKey = roomMemoryKey('public', pv);
  const dmKey = roomMemoryKey(room, pv);
  db.prepare(`INSERT INTO cognition_summaries(summaryId,worldInstanceId,personaId,permissionVersion,session,sleepActivityId,summaryText,semanticTags,sourceEventIds,createdAt,ftsIndexed)
    VALUES(?,?,?,?,?,?,?,?,?,?,0)`).run('sum-life', 'seaside-town-1', 'aa', pv, '', 'sleep-act-1', '独自去灯塔听风', JSON.stringify(['灯塔', '海风']), JSON.stringify(['ev-life-1']), ms);
  db.prepare(`INSERT INTO cognition_summaries(summaryId,worldInstanceId,personaId,permissionVersion,session,sleepActivityId,summaryText,semanticTags,sourceEventIds,createdAt,ftsIndexed)
    VALUES(?,?,?,?,?,?,?,?,?,?,0)`).run('sum-pub', 'seaside-town-1', 'aa', pv, pubKey, 'sleep-act-1', '公开室聊起周末野餐', JSON.stringify([]), JSON.stringify(['ev-pub-1']), ms + 1000);
  db.prepare(`INSERT INTO cognition_summaries(summaryId,worldInstanceId,personaId,permissionVersion,session,sleepActivityId,summaryText,semanticTags,sourceEventIds,createdAt,ftsIndexed)
    VALUES(?,?,?,?,?,?,?,?,?,?,0)`).run('sum-dm', 'seaside-town-1', 'aa', pv, dmKey, 'sleep-act-1', '私聊秘密摘要绝对不能泄露', JSON.stringify(['秘密标签']), JSON.stringify(['ev-dm-1']), ms + 2000);

  const gvAfterSum = (await call('state')).growthVersion;
  assert.equal(gvAfterSum, gvAfterCog + 3);

  const growth = await page('growth');
  assert.ok(growth.items.some(i =>
    i.title === '入睡记忆整理摘要' &&
    i.text === '独自去灯塔听风\n标签：灯塔、海风' &&
    i.source === '入睡阶段摘要 · 只读' &&
    i.at === Math.floor(ms / 1000)));
  assert.ok(growth.items.some(i =>
    i.title === '入睡记忆整理摘要' &&
    i.text === '公开室聊起周末野餐' &&
    i.source === '入睡阶段摘要 · 只读' &&
    i.at === Math.floor((ms + 1000) / 1000)));

  // 4) Strict privacy check across all tabs
  const allTabs = Object.fromEntries(await Promise.all(tabs.map(async tab => [tab, await page(tab)])));
  const serialized = JSON.stringify(allTabs);
  assert.doesNotMatch(serialized, /私聊秘密摘要绝对不能泄露|秘密标签|已撤回认知|receipt|turnId|noteRef|sourceEventId|sourceSessionId|permissionVersion|thinking|sum-life|sum-pub|sum-dm|sleep-act-1|ev-secret|ev-life|ev-pub|ev-dm|cog-pref/);
});

test('R12-11 · growth(profile) 返回只读 groupedCognitions 分组，排除 superseded/forgotten/retracted 与异常协议，且私聊原文零泄露', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-growth-r12-'));
  const file = join(dir, 'test.sqlite');
  const actions = [];
  let ms = Date.UTC(2026, 11, 20);
  const api = openTown({
    file, sdk, projectId: 'growth-r12-11', world, card: {name: '测试', summary: '测试'},
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion, sleepConsolidation: true,
    authorized: () => true, clock: () => ms,
    async generate({permit, wire}) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const input = JSON.parse(wire);
      const record = actions.length ? await actions.shift()(input) : sdk.assistantText('收到');
      return {value: Array.isArray(record) ? record : [record], inputUnits: 500, outputUnits: 100};
    },
  });
  const db = new DatabaseSync(file);
  t.after(async () => { await api.close(); db.close(); rmSync(dir, {recursive: true, force: true}); });
  const call = async (op, body) => {
    const res = await api.handle({path: '/town/' + op, method: body ? 'POST' : 'GET', headers: {'content-type': 'application/json'}, body});
    assert.equal(res.status, 200, op + ': ' + res.body?.error);
    return res.body;
  };
  const send = async (op, data) => call(op, {...data, version: (await call('state')).version, requestId: randomUUID()});
  const page = async (tab, id = 'aa', before = 0) => call('growth', {id, tab, before, version: (await call('state')).growthVersion});

  const room = (await send('create', {name: 'aa', id: 'aa', training: '', address: '老朋友', avatar: '', profile: '海边成长'})).people[0].session;

  // Empty groupedCognitions on initial profile
  const initProfile = await page('profile');
  assert.deepEqual(initProfile.groupedCognitions, {
    aliases: [], preferences: [], traits: [], boundaries: [], relationships: [], wishes: [], facts: [],
  });

  // Private DM: role summarizes structured cognitions via native remember(items), never leaking raw DM transcript
  const secretDmText = '这是绝对不可泄露的私聊秘密原文_XYZ987';
  await send('message', {room, text: secretDmText, mention: null});
  actions.push(
    () => tool('readChat', {}),
    () => tool('remember', {
      items: [
        {operation: 'store', kind: 'self_alias', subject: 'self', value: '莉莉', salience: 9},
        {operation: 'store', kind: 'preference', subject: '茶饮', value: '喜欢热乌龙', salience: 8},
        {operation: 'store', kind: 'boundary', subject: '作息', value: '深夜不喝咖啡', salience: 7},
        {operation: 'store', kind: 'wish', subject: '灯塔', value: '傍晚去看夕阳', targetHint: '傍晚', salience: 9},
      ],
    }),
    () => tool('sendChat', {room, text: '记下啦'}),
    () => sdk.assistantText(''),
  );
  assert.equal(await api.pulse(false), 'completed');

  // Add legacy/extended active kinds + superseded/forgotten/retracted/protocol rows
  ms += 5000;
  const ins = db.prepare(`INSERT INTO persona_cognitions(
    cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience,evidenceCount,lastReinforcedAt
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  ins.run('c-owner', 'aa', 'owner_alias', 'owner', '小舟', 1.0, 'personal', 'ev-dm-1', room, 'active', ms, ms, 0.95, 1, ms);
  ins.run('c-trait', 'aa', 'trait', '性格', '温柔细腻', 1.0, 'public', null, 'public', 'active', ms, ms, 0.85, 1, ms);
  ins.run('c-gtrait', 'aa', 'growth_trait', '观察', '更留意潮汐', 1.0, 'public', null, 'public', 'active', ms, ms, 0.75, 1, ms);
  ins.run('c-habit', 'aa', 'habit', '清晨', '去露台吹风', 1.0, 'personal', null, null, 'active', ms, ms, 0.70, 1, ms);
  ins.run('c-rel1', 'aa', 'relationship_note', 'sakana', '聊得很投机', 1.0, 'public', null, 'public', 'active', ms, ms, 0.80, 1, ms);
  ins.run('c-rel2', 'aa', 'relation_fact', 'owner', '互相信任', 1.0, 'personal', null, null, 'active', ms, ms, 0.88, 1, ms);
  // Excluded statuses & protocol-polluted row
  ins.run('c-sup', 'aa', 'preference', '旧饮品', '已覆盖旧偏好', 1.0, 'personal', null, null, 'superseded', ms, ms, 0.9, 1, ms);
  ins.run('c-fgt', 'aa', 'wish', '旧念头', '已淡忘愿望', 1.0, 'personal', null, null, 'forgotten', ms, ms, 0.9, 1, ms);
  ins.run('c-ret', 'aa', 'boundary', '旧边界', '已撤回边界', 1.0, 'personal', null, null, 'retracted', ms, ms, 0.9, 1, ms);
  ins.run('c-proto', 'aa', 'trait', '异常', '<｜DSML｜calls>泄露', 1.0, 'public', null, null, 'active', ms, ms, 0.99, 1, ms);

  const profile = await page('profile');
  const g = profile.groupedCognitions;
  assert.ok(g && typeof g === 'object');
  assert.deepEqual(Object.keys(g).sort(), ['aliases', 'boundaries', 'facts', 'preferences', 'relationships', 'traits', 'wishes']);

  assert.deepEqual(g.aliases.map(x => [x.kind, x.value]).sort(), [['owner_alias', '小舟'], ['self_alias', '莉莉']]);
  assert.deepEqual(g.preferences.map(x => x.value), ['喜欢热乌龙']);
  assert.deepEqual(g.traits.map(x => x.value).sort(), ['去露台吹风', '更留意潮汐', '温柔细腻']);
  assert.deepEqual(g.boundaries.map(x => x.value), ['深夜不喝咖啡']);
  assert.deepEqual(g.relationships.map(x => x.value).sort(), ['互相信任', '聊得很投机']);
  assert.deepEqual(g.wishes.map(x => x.value), ['傍晚去看夕阳']);

  // Every projected entry carries strictly read-only safe fields
  for (const list of Object.values(g)) {
    for (const item of list) {
      assert.deepEqual(Object.keys(item).sort(), ['kind', 'salience', 'subject', 'updatedAt', 'value', 'visibility']);
      assert.equal(typeof item.salience, 'number');
      assert.ok(['personal', 'public'].includes(item.visibility));
      assert.equal(Number.isSafeInteger(item.updatedAt), true);
    }
  }

  // Zero leak of superseded/forgotten/retracted/protocol/raw private DM/internal IDs
  const allTabs = Object.fromEntries(await Promise.all(tabs.map(async tab => [tab, await page(tab)])));
  const serialized = JSON.stringify(allTabs);
  assert.doesNotMatch(serialized, /这是绝对不可泄露的私聊秘密原文_XYZ987|已覆盖旧偏好|已淡忘愿望|已撤回边界|DSML|cognitionId|cognitionRef|sourceEventId|sourceSessionId|ev-dm-1|c-owner|c-trait|c-sup|c-fgt/);
});

test('12-M3 QA P2-1 · commitSleepConsolidation 仅在 crystallizedCount > 0 时于 write 事务内触发 onCognitionChanged', t => {
  let ms = 1_700_000_000_000;
  const store = openStore({ file: ':memory:', projectId: 'p2-1', worldInstanceId: 'w-p2-1', clock: () => ms++ });
  t.after(() => store.close());
  const { db, tx, now } = store;
  const actors = runtime(store);
  actors.register({ personaId: 'p1', profile: 'p1', tools: ['observe'] });

  let changedCount = 0;
  let shouldThrow = false;
  const cog = cognition({
    db, tx,
    person: pid => actors.person(pid),
    worldInstanceId: 'w-p2-1',
    now,
    clock: () => Math.floor(ms / 1000),
    onCognitionChanged: () => {
      changedCount++;
      if (shouldThrow) throw Error('abort_cb');
    },
  });

  const ev = cog.rememberChat({
    personaId: 'p1', permissionVersion: 1, room: 'public', seq: 1,
    speaker: '主人', text: '今天天气真好', occurredAt: 1000, extract: false,
  });
  const pubSession = ev.session;

  // 1) crystallizedCount === 0: does NOT invoke onCognitionChanged
  const r0 = cog.commitSleepConsolidation({
    personaId: 'p1', permissionVersion: 1, sleepActivityId: 'sleep-0',
    session: pubSession, summaryText: '平淡的一天', semanticTags: ['天气'],
    sourceEventIds: [ev.eventId], crystallizedCognitions: [],
  });
  assert.equal(r0.status, 'committed');
  assert.equal(r0.crystallizedCount, 0);
  assert.equal(changedCount, 0);

  // 2) crystallizedCount > 0 with throwing callback: rolls back BOTH cognition_summaries and persona_cognitions atomically
  shouldThrow = true;
  assert.throws(() => cog.commitSleepConsolidation({
    personaId: 'p1', permissionVersion: 1, sleepActivityId: 'sleep-1',
    session: pubSession, summaryText: '应该回滚的摘要', semanticTags: ['茶'],
    sourceEventIds: [ev.eventId],
    crystallizedCognitions: [{ kind: 'preference', subject: '茶', value: '喜欢热茶', salience: 8 }],
  }), /abort_cb/);
  assert.equal(db.prepare("SELECT count(*) n FROM cognition_summaries WHERE sleepActivityId='sleep-1'").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM persona_cognitions WHERE personaId='p1'").get().n, 0);

  // 3) Retry succeeds and fires onCognitionChanged exactly once
  shouldThrow = false;
  changedCount = 0;
  const r1 = cog.commitSleepConsolidation({
    personaId: 'p1', permissionVersion: 1, sleepActivityId: 'sleep-1',
    session: pubSession, summaryText: '结晶成功', semanticTags: ['茶'],
    sourceEventIds: [ev.eventId],
    crystallizedCognitions: [{ kind: 'preference', subject: '茶', value: '喜欢热茶', salience: 8 }],
  });
  assert.equal(r1.status, 'committed');
  assert.equal(r1.crystallizedCount, 1);
  assert.equal(changedCount, 1);
});

test('EO-04 · 成长与记忆限时编辑模式：隐私保护、6类条目编辑、权限/超时/重启/注入门禁', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-growth-eo04-'));
  const file = join(dir, 'test.sqlite');
  const actions = [];
  let ms = Date.UTC(2026, 11, 22, 10, 0, 0);
  let allowed = true;
  const apiRef = { current: null };
  const g04Owners = {
    cognition: new Set(['persona_cognitions', 'cognition_summaries', 'cognition_history', 'cognition_memory_meta', 'cognition_sleep_jobs', 'cognition_fts', 'cognition_fts_config', 'cognition_fts_content', 'cognition_fts_data', 'cognition_fts_docsize', 'cognition_fts_idx', 'cognition_continuity', 'cognition_successors', 'intentions', 'intent_scope', 'life_habit_controls', 'memory_associations', 'relationship_evidence']),
    'town-growth': new Set(['town_notes']),
    'town-room': new Set(['town_messages', 'town_drafts', 'town_moments', 'town_inputs', 'town_readings', 'town_tools', 'town_rate', 'town_action_views', 'chat_thread_state']),
    'town-identity': new Set(['town_people', 'town_sessions', 'town_training', 'town_baselines']),
    'social-directory': new Set(['social_actors', 'social_actor_state', 'world_place_meta']),
    town: new Set(['town_commands', 'town_revision']),
    store: new Set(['ema_store']),
    core: new Set(['native_calls', 'social_cooldown', 'social_wakes', 'world_agent_calls', 'world_agent_turns', 'world_clock']),
    runtime: new Set(['tool_migrations', 'turn_tool_sets', 'consumption', 'people', 'scope_proof', 'stimuli', 'turns', 'wake_scope']),
    'turn-control': new Set(['turn_cutoff', 'turns']),
    delivery: new Set(['delivery_claim', 'delivery_filter', 'experiences', 'fact_scope', 'facts', 'inbox', 'outbox']),
    gate: new Set(['gate_attempt', 'gate_control', 'gate_handoff', 'gate_model']),
    planning: new Set(['appointments', 'calendars', 'plan_authority', 'plan_outcomes', 'plan_receipts']),
    'plan-schedule': new Set(['schedule_index', 'reminder_cursor', 'due_dispatch', 'reconsider', 'reminder_attempts']),
    cleanup: new Set(['cleanup_failures']),
    'town-budget': new Set(['town_budget', 'town_budget_quotes', 'town_budget_shared', 'town_spending']),
    'town-models': new Set(['town_model_preferences']),
    'town-channels': new Set(['town_channel_conflicts', 'town_channel_inbox', 'town_channel_links', 'town_channel_outbox', 'town_channel_quota', 'town_channel_reads', 'town_channel_requests']),
    'town-connections': new Set(['town_connection_heads']),
    'town-admin': new Set(['town_channel_admin']),
    'world-management': new Set(['town_arrivals', 'town_book_revisions', 'town_builds', 'town_place_connections', 'town_place_sight_configs', 'world_actors', 'world_edges', 'world_entities', 'world_place_regions', 'world_place_sights', 'world_places', 'world_sight_vias', 'world_sights']),
    material: new Set(['mat_activity_carries', 'mat_body_rule_state', 'mat_focus_targets', 'mat_choices', 'mat_body_dimension_registry', 'mat_body_dimensions', 'mat_body_place_history', 'mat_place_temperatures', 'mat_activities', 'mat_blackouts', 'mat_bodies', 'mat_cursors', 'mat_effects', 'mat_environment', 'mat_grants', 'mat_lights', 'mat_pages', 'entity_consumables', 'entity_readables', 'world_entities']),
    social: new Set(['joint_activities', 'joint_consents', 'joint_participants', 'joint_revocations', 'social_actor_state', 'social_actors', 'social_event_peers', 'social_expiry_cursor', 'social_expiry_failures', 'social_hearing', 'social_speeches', 'social_streams', 'world_invitations', 'world_place_meta']),
  };
  const g04Violations = [];
  const g04Seen = new Map();
  let g04TrackEdit = false;
  let g04Ready = false;
  const makeTown = () => openTown({
    connections: {
      view: () => ({}),
      bind(townDb) {
        townDb.setAuthorizer((action, table, _col, database, trigger) => {
          if (g04Ready && database === 'main' && table !== 'sqlite_master' && [sql.SQLITE_INSERT, sql.SQLITE_UPDATE, sql.SQLITE_DELETE].includes(action)) {
            const stack = new Error().stack;
            const mod = trigger ? ({ town_authorization_version: 'town', town_connection_version: 'town', social_cut_grant: 'social' })[trigger] : stack.match(/\/src\/([\w-]+)\.mjs:/)?.[1];
            if (!g04Owners[mod]?.has(table)) g04Violations.push({ mod, table, trigger });
            if (g04TrackEdit) {
              if (!g04Seen.has(table)) g04Seen.set(table, new Set());
              g04Seen.get(table).add(mod);
            }
          }
          return sql.SQLITE_OK;
        });
      },
    },
    file, sdk, projectId: 'growth-eo04', world, card: { name: '测试', summary: '测试' },
    automatic: false, bodyRule: 2, catalogVersion: bionicCatalogVersion, sleepConsolidation: true,
    authorized: () => allowed, clock: () => ms,
    async generate({ permit, wire }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const input = JSON.parse(wire);
      const record = actions.length ? await actions.shift()(input) : sdk.assistantText('收到');
      return { value: Array.isArray(record) ? record : [record], inputUnits: 500, outputUnits: 100 };
    },
  });
  apiRef.current = makeTown();
  g04Ready = true;
  const db = new DatabaseSync(file);
  t.after(async () => { await apiRef.current?.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

  const call = async (op, body, expectedStatus = 200) => {
    const res = await apiRef.current.handle({
      path: '/town/' + op,
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json' },
      body,
    });
    assert.equal(res.status, expectedStatus, `${op}: ${res.body?.error}`);
    return res.body;
  };
  const send = async (op, data, expectedStatus = 200) =>
    call(op, { ...data, version: (await call('state')).version, requestId: randomUUID() }, expectedStatus);
  const page = async (tab, id = 'aa', before = 0) =>
    call('growth', { id, tab, before, version: (await call('state')).growthVersion });

  // Train & create aa (with trainingSource) and bb (for cross-persona isolation)
  const trained = await send('train', { id: 'aa', corpus: '你好呀！\n今天海风真温柔。' });
  const aaRoom = (await send('create', { name: '小星', id: 'aa', training: trained.training, address: '老朋友', avatar: '', profile: '喜欢海边散步' })).people[0].session;
  await send('create', { name: '阿风', id: 'bb', training: '', address: '伙伴', avatar: '', profile: '喜欢天文' });
  await send('settings', { id: 'aa', thinking: 'high', sharing: true });

  // 1) Create owner plan note (with dueAt), self private note, and DM exchange
  await send('message', { room: aaRoom, text: '先写笔记吧', mention: null });
  actions.push(
    () => tool('readChat', {}),
    () => tool('notebook', { operation: 'create', kind: 'plans', audience: 'owner', title: '看灯塔', text: '周末去灯塔看海', progress: 'todo', dueAt: Math.floor(ms / 1000) + 86400 }),
    () => tool('notebook', { operation: 'create', kind: 'diary', audience: 'self', title: '秘密日记', text: '绝不可编辑的私人笔记' }),
    () => tool('sendChat', { room: aaRoom, text: '写好啦' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await apiRef.current.pulse(false), 'completed');

  // Follow-up in focus window produces an exchange with replyTo & turnId receipt
  await send('message', { room: aaRoom, text: '制定一个计划吧', mention: null });
  actions.push(() => sdk.assistantText('计划已经记下啦'));
  assert.equal(await apiRef.current.pulse(false), 'completed');

  // Share a moment from public room turn
  await send('message', { room: 'public', text: '分享一下今天的海边见闻吧', mention: 'aa' });
  actions.push(
    () => tool('readRoom', {}),
    () => tool('compose', { text: '今天在海边捡到了贝壳', illustration: 'sea' }),
    input => {
      const r = JSON.parse(input.messages.at(-1).payload.output);
      return tool('share', { audienceRef: r.targets[0].audienceRef, contentRef: r.contentRef, purpose: 'moments' });
    },
    () => tool('sendChat', { room: 'public', text: '发好朋友圈了' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await apiRef.current.pulse(false), 'completed');

  // Insert cognitions and sleep summaries
  ms += 5000;
  const pv = db.prepare("SELECT permissionVersion FROM people WHERE personaId='aa'").get().permissionVersion;
  const dmKey = roomMemoryKey(aaRoom, pv);
  const insCog = db.prepare(`INSERT INTO persona_cognitions(
    cognitionId,personaId,kind,subject,value,confidence,visibility,sourceEventId,sourceSessionId,status,createdAt,updatedAt,salience
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  insCog.run('cog-self', 'aa', 'self_alias', 'self', '星星', 1.0, 'personal', null, null, 'active', ms, ms, 0.95);
  insCog.run('cog-pref', 'aa', 'preference', '饮品', '喜欢海盐乌龙', 1.0, 'personal', 'ev-sec', 'sess-sec', 'active', ms, ms, 0.85);
  insCog.run('cog-rel-owner', 'aa', 'relation_fact', 'owner', '互相信任', 1.0, 'personal', null, null, 'active', ms, ms, 0.88);
  insCog.run('cog-sup', 'aa', 'preference', '旧爱好', '已被替代', 1.0, 'personal', null, null, 'superseded', ms, ms, 0.7);
  db.prepare(`INSERT INTO cognition_summaries(summaryId,worldInstanceId,personaId,permissionVersion,session,sleepActivityId,summaryText,semanticTags,sourceEventIds,createdAt,ftsIndexed)
    VALUES(?,?,?,?,?,?,?,?,?,?,0)`).run('sum-life', 'seaside-town-1', 'aa', pv, '', 'sleep-act-1', '独自去灯塔听风', JSON.stringify(['灯塔', '海风']), JSON.stringify(['ev-1']), ms);
  db.prepare(`INSERT INTO cognition_summaries(summaryId,worldInstanceId,personaId,permissionVersion,session,sleepActivityId,summaryText,semanticTags,sourceEventIds,createdAt,ftsIndexed)
    VALUES(?,?,?,?,?,?,?,?,?,?,0)`).run('sum-dm', 'seaside-town-1', 'aa', pv, dmKey, 'sleep-act-2', '私聊秘密摘要绝对不能泄露', JSON.stringify(['秘密']), JSON.stringify(['ev-2']), ms + 1000);

  // 2) Before unlock: state.growthEditExpiresAt === 0, growth() has NO editable/editTarget, growth-edit returns 403
  const stBefore = await call('state');
  assert.equal(stBefore.growthEditExpiresAt, 0);
  assert.equal(Object.hasOwn(stBefore, 'growthEditServerNow'), false);
  const profileLocked = await page('profile');
  for (const item of profileLocked.items) {
    assert.equal(Object.hasOwn(item, 'editable'), false);
    assert.equal(Object.hasOwn(item, 'editTarget'), false);
  }
  for (const list of Object.values(profileLocked.groupedCognitions)) {
    for (const item of list) {
      assert.equal(Object.hasOwn(item, 'editable'), false);
      assert.equal(Object.hasOwn(item, 'editTarget'), false);
    }
  }
  await send('growth-edit', { personaId: 'aa', targetKind: 'persona_identity', editRef: 'fake', name: '小星2', address: '朋友' }, 403);

  // 3) Unlock: returns 300_000ms window, does NOT bump town_revision or growthVersion
  const gvBeforeUnlock = (await call('state')).growthVersion;
  const revBeforeUnlock = db.prepare('SELECT version FROM town_revision').get().version;
  const unlockRes = await send('growth-unlock', {});
  assert.equal(unlockRes.unlocked, true);
  assert.equal(unlockRes.serverNow, ms);
  assert.equal(unlockRes.ttlMs, 300_000);
  assert.equal(unlockRes.expiresAt, ms + 300_000);
  const stUnlocked = await call('state');
  assert.equal(stUnlocked.growthEditExpiresAt, ms + 300_000);
  assert.equal(stUnlocked.growthEditServerNow, ms);
  ms += 10_000;
  const stElapsed = await call('state');
  assert.equal(stElapsed.growthEditExpiresAt, unlockRes.expiresAt);
  assert.equal(stElapsed.growthEditServerNow, ms);
  assert.equal((await call('state')).growthVersion, gvBeforeUnlock);
  assert.equal(db.prepare('SELECT version FROM town_revision').get().version, revBeforeUnlock);

  // Client cannot inject editSession directly into /town/growth
  await call('growth', { id: 'aa', tab: 'profile', before: 0, version: gvBeforeUnlock, editSession: { nonce: 'hack' } }, 400);

  // 4) Unlocked growth() includes editable & opaque editTarget, zero raw DB IDs leaked
  const unlockedTabs = Object.fromEntries(await Promise.all(tabs.map(async tab => [tab, await page(tab)])));
  const serializedUnlocked = JSON.stringify(unlockedTabs);
  assert.doesNotMatch(serializedUnlocked, /cog-self|cog-pref|cog-rel-owner|cog-sup|sum-life|sum-dm|绝不可编辑的私人笔记|私聊秘密摘要绝对不能泄露|cognitionId|summaryId|noteId|noteRef|receipt|turnId|sourceEventId|sourceSessionId/);

  // Non-editable metadata rows explicitly have editable: false and no editTarget
  const styleItem = unlockedTabs.profile.items.find(i => i.title === '创建时的表达风格参考');
  assert.equal(styleItem.editable, false);
  assert.equal(styleItem.editTarget, undefined);
  const sessionItem = unlockedTabs.relations.items.find(i => i.title === '建立私聊会话');
  assert.equal(sessionItem.editable, false);
  assert.equal(sessionItem.editTarget, undefined);

  // 5) Edit all 6 targetKinds under G04 authorizer
  g04TrackEdit = true;
  // 5a) cognition: self_alias (cannot change subject, value > 128 rejected, valid value succeeds)
  const selfAliasCard = unlockedTabs.profile.groupedCognitions.aliases.find(x => x.kind === 'self_alias');
  assert.equal(selfAliasCard.editable, true);
  assert.equal(selfAliasCard.editTarget.editableSubject, false);
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: selfAliasCard.editTarget.editRef, subject: 'changed', value: '新昵称' }, 400);
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: selfAliasCard.editTarget.editRef, value: 'x'.repeat(129) }, 400);
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: selfAliasCard.editTarget.editRef, value: '小星星' });

  // 5b) cognition: preference (cannot set subject to 'self' or 'owner', valid subject+value succeeds)
  const prefCard = unlockedTabs.profile.groupedCognitions.preferences[0];
  assert.equal(prefCard.editTarget.editableSubject, true);
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: prefCard.editTarget.editRef, subject: 'self', value: 'x' }, 400);
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: prefCard.editTarget.editRef, subject: 'owner', value: 'x' }, 400);
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: prefCard.editTarget.editRef, subject: '茶饮', value: '偏爱热乌龙' });

  // 5c) cognition: relation_fact with original subject='owner' keeps 'owner' and updates value
  const relCard = unlockedTabs.profile.groupedCognitions.relationships[0];
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: relCard.editTarget.editRef, subject: 'owner', value: '深度互信' });

  // 5d) note: plans with progress (preserves noteRef, kind, audience, receipt, dueAt)
  const planItem = unlockedTabs.plans.items.find(i => i.title === '看灯塔');
  assert.equal(planItem.editable, true);
  assert.equal(planItem.editTarget.kind, 'note');
  assert.equal(planItem.editTarget.tab, 'plans');
  assert.equal(planItem.editTarget.text, '周末去灯塔看海');
  assert.equal(planItem.editTarget.progress, 'todo');
  const oldNoteMeta = db.prepare("SELECT noteId, noteRef, kind, audience, receipt, dueAt FROM town_notes WHERE persona='aa' AND audience='owner'").get();
  await send('growth-edit', { personaId: 'aa', targetKind: 'note', editRef: planItem.editTarget.editRef, title: '夜访灯塔', text: '改期到周五晚上看灯塔', progress: 'ongoing' });
  const newNoteMeta = db.prepare("SELECT noteId, noteRef, kind, audience, receipt, dueAt, title, text, progress FROM town_notes WHERE noteId=?").get(oldNoteMeta.noteId);
  assert.equal(newNoteMeta.noteRef, oldNoteMeta.noteRef);
  assert.equal(newNoteMeta.kind, oldNoteMeta.kind);
  assert.equal(newNoteMeta.audience, 'owner');
  assert.equal(newNoteMeta.receipt, oldNoteMeta.receipt);
  assert.equal(newNoteMeta.dueAt, oldNoteMeta.dueAt);
  assert.equal(newNoteMeta.title, '夜访灯塔');
  assert.equal(newNoteMeta.progress, 'ongoing');

  // 5e) summary: updates summaryText & tags; rejects >12 tags
  const sumItem = unlockedTabs.growth.items.find(i => i.editTarget?.kind === 'summary');
  assert.equal(sumItem.editTarget.text, '独自去灯塔听风');
  assert.deepEqual(sumItem.editTarget.tags, ['灯塔', '海风']);
  await send('growth-edit', {
    personaId: 'aa', targetKind: 'summary', editRef: sumItem.editTarget.editRef,
    text: '傍晚去灯塔散步', tags: Array.from({ length: 13 }, (_, idx) => `t${idx}`),
  }, 400);
  await send('growth-edit', {
    personaId: 'aa', targetKind: 'summary', editRef: sumItem.editTarget.editRef,
    text: '傍晚去灯塔散步', tags: ['傍晚', '灯塔'],
  });

  // 5f) exchange: updates userText & replyText (supports up to 1024 chars replyText; rejects >500 userText or >1024 replyText)
  const exchItem = unlockedTabs.memory.items.find(i => i.editTarget?.kind === 'exchange' && i.editTarget.userText === '制定一个计划吧');
  assert.equal(exchItem.editTarget.replyText, '计划已经记下啦');
  await send('growth-edit', {
    personaId: 'aa', targetKind: 'exchange', editRef: exchItem.editTarget.editRef,
    userText: 'u'.repeat(501), replyText: '正常回复',
  }, 400);
  await send('growth-edit', {
    personaId: 'aa', targetKind: 'exchange', editRef: exchItem.editTarget.editRef,
    userText: '正常来信', replyText: 'r'.repeat(1025),
  }, 400);
  const longReply700 = '夜风吹过灯塔。'.repeat(100);
  assert.equal(longReply700.length, 700);
  await send('growth-edit', {
    personaId: 'aa', targetKind: 'exchange', editRef: exchItem.editTarget.editRef,
    userText: '先写一段长回复测试', replyText: longReply700,
  });
  const memWithLongReply = await page('memory');
  assert.ok(memWithLongReply.items.some(i => i.editTarget?.kind === 'exchange' && i.editTarget.replyText === longReply700));
  await send('growth-edit', {
    personaId: 'aa', targetKind: 'exchange', editRef: exchItem.editTarget.editRef,
    userText: '一起定个灯塔计划吧', replyText: '灯塔计划已经记好啦！',
  });

  // 5g) moment: updates town_drafts.body & feed()
  const momItem = unlockedTabs.memory.items.find(i => i.editTarget?.kind === 'moment');
  assert.equal(momItem.editTarget.text, '今天在海边捡到了贝壳');
  await send('growth-edit', {
    personaId: 'aa', targetKind: 'moment', editRef: momItem.editTarget.editRef,
    text: '今天在海边捡到了漂亮的贝壳',
  });
  const feedRes = await call('feed', { before: 0 });
  assert.equal(feedRes.moments[0].text, '今天在海边捡到了漂亮的贝壳');

  // 5h) persona_identity: updates town_people, displayName, state().people
  const idItem = unlockedTabs.profile.items.find(i => i.editTarget?.kind === 'persona_identity');
  assert.equal(idItem.editTarget.name, '小星');
  assert.equal(idItem.editTarget.address, '老朋友');
  await send('growth-edit', { personaId: 'aa', targetKind: 'persona_identity', editRef: idItem.editTarget.editRef, name: ' 星河', address: '主人' }, 400);
  await send('growth-edit', { personaId: 'aa', targetKind: 'persona_identity', editRef: idItem.editTarget.editRef, name: '星河', address: '挚友' });
  const afterState = await call('state');
  const aaPerson = afterState.people.find(p => p.id === 'aa');
  assert.equal(aaPerson.name, '星河');
  assert.equal(aaPerson.address, '挚友');
  assert.equal(db.prepare("SELECT displayName FROM social_actors WHERE personaId='aa'").get().displayName, '星河');

  g04TrackEdit = false;
  assert.deepEqual(g04Violations, []);
  assert.ok(g04Seen.get('persona_cognitions')?.has('cognition'));
  assert.ok(g04Seen.get('cognition_summaries')?.has('cognition'));
  assert.ok(g04Seen.get('town_notes')?.has('town-growth'));
  assert.ok(g04Seen.get('town_messages')?.has('town-room'));
  assert.ok(g04Seen.get('town_drafts')?.has('town-room'));
  assert.ok(g04Seen.get('town_people')?.has('town-identity'));
  assert.ok(g04Seen.get('social_actors')?.has('social-directory'));
  // Verify updated projections across tabs
  const updatedProfile = await page('profile');
  assert.ok(updatedProfile.items.some(i => i.title === '小镇角色档案' && i.text === '当前名字为星河，称呼小镇主人为挚友。'));
  assert.ok(updatedProfile.groupedCognitions.aliases.some(x => x.kind === 'self_alias' && x.value === '小星星'));
  assert.ok(updatedProfile.groupedCognitions.preferences.some(x => x.subject === '茶饮' && x.value === '偏爱热乌龙'));
  const updatedPlans = await page('plans');
  assert.ok(updatedPlans.items.some(i => i.title === '夜访灯塔' && i.status === '自述进行中' && i.text.includes('改期到周五晚上看灯塔') && i.text.includes('期限（UTC）')));
  const updatedGrowth = await page('growth');
  assert.ok(updatedGrowth.items.some(i => i.title === '入睡记忆整理摘要' && i.text === '傍晚去灯塔散步\n标签：傍晚、灯塔'));
  const updatedMem = await page('memory');
  assert.ok(updatedMem.items.some(i => i.text.includes('一起定个灯塔计划吧') && i.text.includes('灯塔计划已经记好啦！')));
  assert.ok(updatedMem.items.some(i => i.text === '今天在海边捡到了漂亮的贝壳'));

  // 6) Security checks: cross-persona editRef rejected, raw ID as editRef rejected, tool protocol rejected, idempotency/conflict
  await send('growth-edit', { personaId: 'bb', targetKind: 'cognition', editRef: prefCard.editTarget.editRef, subject: '茶饮', value: '越权' }, 404);
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: 'cog-pref', subject: '茶饮', value: '伪造' }, 404);
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: 'cog-sup', subject: '旧爱好', value: '复活' }, 404);
  await send('growth-edit', { personaId: 'aa', targetKind: 'cognition', editRef: prefCard.editTarget.editRef, subject: '茶饮', value: '<｜DSML｜calls>注入' }, 400);
  await send('growth-edit', { personaId: 'aa', targetKind: 'moment', editRef: momItem.editTarget.editRef, text: '<|tool_calls_begin|>注入' }, 400);

  // Idempotency & conflict
  const reqId = randomUUID();
  const verNow = (await call('state')).version;
  const body1 = { version: verNow, requestId: reqId, personaId: 'aa', targetKind: 'moment', editRef: momItem.editTarget.editRef, text: '幂等动态' };
  const r1 = await call('growth-edit', body1);
  const r2 = await call('growth-edit', body1);
  assert.equal(r2.receiptId, r1.receiptId);
  await call('growth-edit', { ...body1, text: '冲突篡改' }, 409);

  // 7) Timeout at exact 300_000 ms invalidates window, removes editTarget, and rejects growth-edit with 403
  ms = unlockRes.expiresAt;
  const stExpired = await call('state');
  assert.equal(stExpired.growthEditExpiresAt, 0);
  assert.equal(Object.hasOwn(stExpired, 'growthEditServerNow'), false);
  const expiredProfile = await page('profile');
  assert.equal(Object.hasOwn(expiredProfile.items[0], 'editable'), false);
  await send('growth-edit', { personaId: 'aa', targetKind: 'moment', editRef: momItem.editTarget.editRef, text: '超时写入' }, 403);

  // 8) Re-unlock then restart: memory unlock state resets to 0 and old editRef is rejected even after new unlock
  await send('growth-unlock', {});
  assert.ok((await call('state')).growthEditExpiresAt > ms);
  await apiRef.current.close();
  g04Ready = false;
  apiRef.current = makeTown();
  g04Ready = true;
  assert.equal((await call('state')).growthEditExpiresAt, 0);
  await send('growth-edit', { personaId: 'aa', targetKind: 'moment', editRef: momItem.editTarget.editRef, text: '重启后旧Ref' }, 403);
  await send('growth-unlock', {});
  await send('growth-edit', { personaId: 'aa', targetKind: 'moment', editRef: momItem.editTarget.editRef, text: '重启后新Nonce拒绝旧Ref' }, 404);
});

test('EO-04 · summary 与 exchange 编辑联动 cognition_fts / cognition_history 索引同步，且拒绝私密笔记/摘要', t => {
  let ms = Date.UTC(2026, 11, 22, 12, 0, 0);
  const store = openStore({ file: ':memory:', projectId: 'eo04-sync', worldInstanceId: 'seaside-town-1', clock: () => ms++ });
  t.after(() => store.close());
  const { db, tx, now } = store;
  const actors = runtime(store);
  actors.register({ personaId: 'aa', profile: 'aa', tools: ['observe', 'recall'] });
  const cog = cognition({
    db, tx,
    person: pid => actors.person(pid),
    worldInstanceId: 'seaside-town-1',
    now,
    clock: () => Math.floor(ms / 1000),
  });

  // Minimal town schema for townGrowth
  db.exec(`
    CREATE TABLE town_people(id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL, avatar TEXT NOT NULL,
      trainingSource TEXT, session TEXT UNIQUE NOT NULL, thinking TEXT NOT NULL DEFAULT 'low',
      attempts INTEGER NOT NULL DEFAULT 60, budget INTEGER NOT NULL DEFAULT 1000000, leisure INTEGER NOT NULL DEFAULT 0,
      sharing INTEGER NOT NULL DEFAULT 0, nextAt INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1) STRICT;
    CREATE TABLE town_sessions(id TEXT PRIMARY KEY, persona TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
    CREATE TABLE town_messages(seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, at INTEGER NOT NULL,
      sender TEXT, text TEXT NOT NULL, replyTo INTEGER, mention TEXT, mentions TEXT, receipt TEXT UNIQUE NOT NULL) STRICT;
    CREATE TABLE town_inputs(seq INTEGER NOT NULL, persona TEXT NOT NULL, generation INTEGER NOT NULL,
      permissionVersion INTEGER NOT NULL, runtimeGeneration INTEGER NOT NULL, deadline INTEGER NOT NULL,
      turnId TEXT UNIQUE, seenAt INTEGER, status TEXT NOT NULL, PRIMARY KEY(seq, persona)) STRICT;
    CREATE TABLE native_calls(turnId TEXT, callId TEXT, digest TEXT NOT NULL, attemptId TEXT NOT NULL, state TEXT NOT NULL, receiptId TEXT, PRIMARY KEY(turnId, callId));
    CREATE TABLE town_tools(turnId TEXT, callId TEXT, receipt TEXT UNIQUE NOT NULL, result TEXT NOT NULL, PRIMARY KEY(turnId, callId)) STRICT;
    CREATE TABLE town_drafts(content TEXT PRIMARY KEY, turnId TEXT UNIQUE, author TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL, art TEXT, targets TEXT NOT NULL) STRICT;
    CREATE TABLE town_moments(seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, sender TEXT NOT NULL, content TEXT UNIQUE, receipt TEXT UNIQUE NOT NULL, audience TEXT NOT NULL) STRICT;
  `);

  let bumped = 0;
  const g = townGrowth({ db, now, active: () => true, changed: () => { bumped++; } });

  const sessId = 'sess-aa-1';
  db.prepare("INSERT INTO town_people(id,name,address,avatar,session,nextAt) VALUES('aa','小星','老朋友','',?,?)").run(sessId, ms);
  db.prepare("INSERT INTO town_sessions(id,persona,at) VALUES(?,'aa',?)").run(sessId, Math.floor(ms / 1000));

  // Create exchange (seq 1 user, seq 2 reply) + completed turn + town_inputs + rememberChat
  const wakeId = 'wake-1', turnId = 'turn-1';
  db.prepare("INSERT INTO stimuli(sourceKey,payloadDigest,wakeId,personaId,permissionVersion,runtimeGeneration,deadline,contentRef,confirmed) VALUES(?,?,?,?,?,?,?,?,1)")
    .run('src-1', 'dig-src-1', wakeId, 'aa', 1, 1, ms + 60000, 'letter:1');
  db.prepare("INSERT INTO turns(turnId,wakeId,rootEventId,depth,rootDeadline,traceId,state,personaId,expiresAt,leaseId) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(turnId, wakeId, 'root-1', 0, ms + 60000, 'trace-1', 'completed', 'aa', ms + 60000, 'lease-1');
  db.prepare("INSERT INTO town_messages(seq,room,at,sender,text,replyTo,receipt) VALUES(1,?,?,NULL,'古老蓝莓派配方',NULL,'rcpt-1')").run(sessId, Math.floor(ms / 1000));
  db.prepare("INSERT INTO town_messages(seq,room,at,sender,text,replyTo,receipt) VALUES(2,?,?,'aa','我会记住蓝莓派',1,?)").run(sessId, Math.floor(ms / 1000), turnId);
  db.prepare("INSERT INTO town_inputs(seq,persona,generation,permissionVersion,runtimeGeneration,deadline,turnId,seenAt,status) VALUES(1,'aa',1,1,1,?,?,?,'completed')")
    .run(ms + 60000, turnId, ms);

  // Also insert a self note & a private DM summary to test authorization boundary with forged editRefs
  db.prepare("INSERT INTO native_calls(turnId,callId,digest,attemptId,state,receiptId) VALUES(?,?,?,?,'returned',?)")
    .run(turnId, 'call-self-note', 'dig-1', 'att-1', 'rcpt-self-note');
  db.prepare("INSERT INTO town_tools(turnId,callId,receipt,result) VALUES(?,?,?,?)")
    .run(turnId, 'call-self-note', 'rcpt-self-note', JSON.stringify({ status: 'saved', audience: 'self', noteRef: 'nr-self', kind: 'diary' }));
  db.prepare("INSERT INTO town_notes(noteId,noteRef,persona,permissionVersion,runtimeGeneration,kind,audience,title,text,at,receipt) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run('note-self-id', 'nr-self', 'aa', 1, 1, 'diary', 'self', '私密', '不要被改', Math.floor(ms / 1000), 'rcpt-self-note');

  const uChat = cog.rememberChat({ personaId: 'aa', permissionVersion: 1, room: sessId, seq: 1, speaker: '主人', text: '古老蓝莓派配方', selfSpoken: false, occurredAt: Math.floor(ms / 1000), extract: false });
  cog.rememberChat({ personaId: 'aa', permissionVersion: 1, room: sessId, seq: 2, speaker: '小星', text: '我会记住蓝莓派', selfSpoken: true, occurredAt: Math.floor(ms / 1000), extract: false });

  const pubChat = cog.rememberChat({ personaId: 'aa', permissionVersion: 1, room: 'public', seq: 3, speaker: '主人', text: '去灯塔散步吧', selfSpoken: false, occurredAt: Math.floor(ms / 1000), extract: false });
  // Public sleep summary + private DM sleep summary
  cog.commitSleepConsolidation({
    personaId: 'aa', permissionVersion: 1, sleepActivityId: 'sleep-pub', session: pubChat.session,
    summaryText: '旧的灯塔风声摘要', semanticTags: ['灯塔'], sourceEventIds: [pubChat.eventId], crystallizedCognitions: [], at: ms,
  });
  const dmKey = roomMemoryKey(sessId, 1);
  const dmSum = cog.commitSleepConsolidation({
    personaId: 'aa', permissionVersion: 1, sleepActivityId: 'sleep-dm', session: dmKey,
    summaryText: '私聊绝密摘要', semanticTags: ['绝密'], sourceEventIds: [uChat.eventId], crystallizedCognitions: [], at: ms,
  });

  const nonce = 'test-nonce-123';
  const memView = tx(() => g.growth({ id: 'aa', tab: 'memory', before: 0, editSession: { nonce } }));
  const growthView = tx(() => g.growth({ id: 'aa', tab: 'growth', before: 0, editSession: { nonce } }));
  const exchRef = memView.items.find(i => i.editTarget?.kind === 'exchange').editTarget.editRef;
  const sumRef = growthView.items.find(i => i.editTarget?.kind === 'summary').editTarget.editRef;

  assert.throws(() => tx(() => g.edit({
    personaId: 'aa', targetKind: 'exchange', editRef: exchRef, nonce,
    userText: '缺委托', replyText: '缺委托', cognition: cog,
  })), /CAPABILITY_UNAVAILABLE/);
  const roomOps = {
    editExchange({ userSeq, replySeq, userText, replyText }) {
      db.prepare('UPDATE town_messages SET text=? WHERE seq=? AND sender IS NULL').run(userText, userSeq);
      db.prepare('UPDATE town_messages SET text=? WHERE seq=? AND replyTo=? AND sender IS NOT NULL').run(replyText, replySeq, userSeq);
    },
  };
  tx(() => {
    g.edit({
      personaId: 'aa', targetKind: 'summary', editRef: sumRef, nonce,
      text: '银色八音盒在窗台旋转', tags: ['音乐盒', '窗台'], cognition: cog,
    });
    g.edit({
      personaId: 'aa', targetKind: 'exchange', editRef: exchRef, nonce,
      userText: '新做的草莓塔秘方', replyText: '记下草莓塔的做法啦', cognition: cog, roomOps,
    });
  });
  assert.equal(bumped, 2);

  // Recall verifies old terms gone and new terms indexed in cognition_fts & cognition_history
  const privCtx = {
    ...actors.person('aa'), worldInstanceId: 'seaside-town-1', turnId: 'turn-1', bindingVersion: 1, privateLifeRecall: true, chatV4: true,
    sessionId: sessionKey({ channelPluginId: 'ema-town', accountRef: 'local', ownerId: 'owner', scope: 'private', senderRef: 'owner', externalConversationRef: sessId, audienceRef: 'owner', bindingVersion: 1 }),
  };
  const pubCtx = {
    ...actors.person('aa'), worldInstanceId: 'seaside-town-1', turnId: 'turn-1', bindingVersion: 1, privateLifeRecall: true, chatV4: true,
    sessionId: sessionKey({ channelPluginId: 'ema-town', accountRef: 'local', ownerId: 'owner', scope: 'public', senderRef: 'owner', externalConversationRef: 'public', audienceRef: 'members', bindingVersion: 1 }),
  };
  assert.equal(cog.recall(privCtx, { query: '古老蓝莓派' }).status, 'unknown');
  assert.equal(cog.recall(pubCtx, { query: '灯塔风声' }).status, 'unknown');
  assert.equal(cog.recall(privCtx, { query: '草莓塔' }).status, 'recalled');
  assert.equal(cog.recall(pubCtx, { query: '音乐盒' }).status, 'recalled');

  // Even with exact nonce known, forged editRef for audience='self' note or private DM summary MUST fail with NOT_AVAILABLE
  const forgedSelfNoteRef = digest([nonce, 'aa', 'note', 'note-self-id']);
  const forgedDmSumRef = digest([nonce, 'aa', 'summary', dmSum.summaryId]);
  assert.throws(() => tx(() => g.edit({
    personaId: 'aa', targetKind: 'note', editRef: forgedSelfNoteRef, nonce, title: '篡改', text: '越权',
  })), /NOT_AVAILABLE/);
  assert.throws(() => tx(() => g.edit({
    personaId: 'aa', targetKind: 'summary', editRef: forgedDmSumRef, nonce, text: '越权修改私密摘要', cognition: cog,
  })), /NOT_AVAILABLE/);
});
