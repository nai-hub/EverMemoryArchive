import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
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
  assert.equal((await f.note(room,{...create(),personaId:'bb'})).reasonCode,'NOT_AVAILABLE');zero();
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
import { runtime, digest } from '../src/runtime.mjs';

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
    aliases: [], preferences: [], traits: [], boundaries: [], relationships: [], wishes: [],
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
  assert.deepEqual(Object.keys(g).sort(), ['aliases', 'boundaries', 'preferences', 'relationships', 'traits', 'wishes']);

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
