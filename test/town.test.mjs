import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {companionBilibili} from '../src/town-bilibili.mjs';
import * as qqPlugin from '../vendor/companion/qqbot.mjs';
import {originalModel} from '../src/town-models.mjs';
import {openTown} from '../src/town.mjs';
import {legacyCallLimits,penguinCallLimits} from '../src/gate.mjs';
import {openStore} from '../src/store.mjs';
import {runtime} from '../src/runtime.mjs';
import {townChannels} from '../src/town-channels.mjs';
import {chatCatalogVersion, bionicCatalogVersion} from '../src/tool-catalog.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with {type:'json'};
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
const sdk=await import(join(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'),'node_modules/@prismshadow/penguin-core/dist/index.js'));
const tool=(name,args={},toolCallId=randomUUID())=>sdk.toolCall({name,arguments:JSON.stringify(args),toolCallId});
const result=i=>JSON.parse(i.messages.at(-1).payload.output);
const data=i=>JSON.parse(i.systemPrompt.split('\n').at(-1));
const create=id=>({id,name:id,address:'朋友',profile:'喜欢在海边读书',training:'',avatar:''});
const settings=(id,more)=>({id,budget:1,leisure:0,limit:60,sharing:false,thinking:'high',...more});
function setup(t,options={}) {
  const dir=mkdtempSync(join(tmpdir(),'ema7-test-')),headers={'content-type':'application/json'};
  let ms=Date.UTC(2026,10,7),allowed=true;
  const reply=[],requests=[],routes=[];
  // Retain the historical capped cases as explicit rollback coverage.
  const args={budgetMode:'enforced',sdk,file:join(dir,'town.sqlite'),projectId:'demo',world,card,clock:()=>ms,automatic:false,
    authorized:()=>allowed,async generate({wire,permit,model}) {
      routes.push(model?.id);
      assert.equal(permit(Buffer.byteLength(wire)),true);
      const input=JSON.parse(wire);requests.push(input);
      const fn=reply.shift();
      const value=fn?await fn(input):sdk.assistantText('收到啦。');
      return {inputUnits:1000,outputUnits:52,value:[value]};
    },...options};
  if (options.bili) args.adapters={bilibili:companionBilibili({worldInstanceId:'seaside-town-1',folder:dir,now:args.clock,...options.bili})};
  let api=openTown(args);
  const db=new DatabaseSync(args.file);
  const one=(q,...a)=>db.prepare(q).get(...a);
  async function call(op,b,status=200,host=api) {
    const r=await host.handle({method:b?'POST':'GET',path:'/town/'+op,headers,body:b});
    assert.equal(r.status,status,op+': '+r.body?.error);return r.body;
  }
  const state=()=>call('state');
  const send=async(op,b,status=200)=>call(op,{requestId:randomUUID(),version:(await state()).version,...b},status);
  const add=id=>send('create',create(id));
  const say=(room,text,mention=null)=>send('message',{room,text,mention});
  const wait=(s=6)=>ms+=s*1000;
  const pulse=()=>api.pulse();
  const restart=async()=>{
    await api.close();
    if (options.bili) args.adapters={bilibili:companionBilibili({worldInstanceId:'seaside-town-1',folder:dir,now:args.clock,...options.bili})};
    api=openTown(args);
  };
  t.after(async()=>{await api.close();db.close();rmSync(dir,{recursive:true,force:true});});
  return {dir,routes,handle:req=>api.handle(req),gateway:(...a)=>api.gateway(...a),one,state,send,add,say,wait,pulse,requests,reply,args,call,restart,db,authorize:v=>{allowed=v;}};
}
test('A01–04 / M04 one creator wins, versioned drafts never retrain an existing persona',async t=>{
  const f=setup(t);
  const first=await f.send('train',{id:'rain',corpus:'你好呀！\n海风真轻呢。'});
  const latest=await f.send('train',{id:'rain',corpus:'测试用语料不应进入记忆\n请问你在哪儿？'});
  await f.send('create',{...create('rain'),training:first.training},409);
  const cmd={...create('rain'),training:latest.training,version:0,requestId:randomUUID()};
  const a=await f.send('create',cmd);
  assert.equal((await f.send('create',cmd)).receiptId,a.receiptId);
  await f.send('create',{...cmd,name:'different'},409);
  await f.send('train',{id:'rain',corpus:'新语料'},409);
  await f.send('profile',{id:'rain',profile:'changed',name:'新',address:'你好',avatar:''},400);
  const profile=()=>f.one('SELECT profile FROM people').profile;
  const before=profile();
  assert.equal(f.one('SELECT count(*) n FROM experiences').n,0);
  assert.equal(f.one('SELECT count(*) n FROM town_training').n,0);
  await f.send('profile',{id:'rain',name:'小雨',address:'路人',avatar:''});
  await f.restart();assert.equal(profile(),before);
  assert.equal((await f.state()).people[0].name,'小雨');
  assert.equal(f.requests.length,0);
});
test('C01–02/M01 private session follows immutable identity, old records separated on reset and reload',async t=>{
  const f=setup(t);const {session}= (await f.add('rain')).people[0];
  await f.say(session,'第一封私信');assert.equal(await f.pulse(),'completed');
  await f.say(session,'第二封信');await f.pulse();
  assert.equal(data(f.requests[1]).prior[0].text,'第一封私信');
  const fresh=(await f.send('session',{id:'rain'})).people[0].session;
  assert.notEqual(fresh,session);await f.restart();
  assert.equal((await f.state()).messages.length,0);
  assert.equal((await f.call('history',{room:session,before:0})).messages.length,4);
  await f.send('message',{room:session,text:'旧的会话',mention:null},404);
  await f.say(fresh,'开始新会话');await f.pulse();
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)),/第一封私信/);
  assert.equal(f.one('SELECT count(*) n FROM town_readings').n,3);
  assert.equal(f.one("SELECT count(*) n FROM experiences WHERE source='message.received'").n,3);
});
test('C03–08 T1: a named resident may stay silent without forcing bystanders. Later arrivals can read without a retroactive wake',async t=>{
  const f=setup(t);const room=(await f.add('alpha')).people[0].session;
  await f.add('beta');await f.say(room,'私聊密语');await f.pulse();
  const command={requestId:randomUUID(),version:3,room:'public',text:'小镇早安',mention:'alpha'};
  await f.send('message',command);await f.send('message',command);
  assert.equal(f.one('SELECT count(*) n FROM town_inputs WHERE seq=3').n,1);
  assert.equal(f.one('SELECT count(*) n FROM town_readings WHERE seq=3').n,0);
  f.reply.push(()=>tool('declineReply'));
  assert.equal(await f.pulse(),'silent');
  assert.equal(data(f.requests.at(-1)).identity.mentioned,true);
  f.wait();assert.equal(await f.pulse(),undefined);
  assert.doesNotMatch(JSON.stringify(f.requests.slice(1)),/私聊密语/);
  const publicHistory=async()=> (await f.call('history',{room:'public',before:0})).messages;
  assert.deepEqual((await publicHistory()).map(m=>m.sender),[null]);
  const late=(await f.add('late')).people.at(-1).session;
  f.wait(100);await f.pulse();assert.equal(f.requests.length,2);
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE persona='late'").n,0);
  await f.say(late,'看看聊天室');f.reply.push(()=>tool('readRoom',{page:0}),i=>sdk.assistantText(result(i).entries[0].text));
  assert.equal(await f.pulse(),'completed');
  assert.equal((await f.state()).messages.at(-1).text,'小镇早安');
  assert.equal(f.one('SELECT count(*) n FROM town_readings WHERE seq=3').n,2);
  assert.equal((await publicHistory()).length,1);
});
for (const bits of [0,1,3]) test(`C07 independent responses combination ${bits}`,async t=>{
  const f=setup(t);await f.add('aa');await f.add('bb');
  if (bits===3) f.db.prepare("UPDATE chat_thread_state SET focusUntilMs=? WHERE room='public'").run(f.args.clock()+120000);
  await f.say('public','有人吗',bits===3?null:'aa');
  const turns=bits===3?2:1;
  for(let i=0;i<turns;i++) {f.reply.push(()=>bits & 1<<i?sdk.assistantText('你好'):tool('declineReply'));await f.pulse();f.wait();}
  const actual=(await f.state()).messages.filter(m=>m.sender).map(m=>m.sender);
  assert.deepEqual(actual,['aa','bb'].filter((_,i)=>bits&1<<i));
  assert.equal(f.requests.length,turns);await f.pulse();assert.equal(f.requests.length,turns);
});
test('F01–04 native compose and separate share receipt, private prose cannot publish, no cron',async t=>{
  const f=setup(t);const {session}=(await f.add('sea')).people[0];
  await f.send('settings',settings('sea',{sharing:true}));
  await f.say(session,'发动态');f.reply.push(()=>sdk.assistantText('{"name":"share"}'));await f.pulse();
  for (const name of ['compose','share']) assert.ok(f.requests[0].tools.some(x=>x.name===name));
  assert.equal(f.one('SELECT count(*) n FROM town_drafts').n,0);
  assert.equal((await f.state()).moments.length,0);
  f.reply.push(()=>tool('compose',{text:'潮水正退。',illustration:'sea'}),i=>{
    const r=result(i);return tool('share',{contentRef:r.contentRef,purpose:'moments',audienceRef:r.targets[0].audienceRef});
  });
  await f.say('public','早','sea');assert.equal(await f.pulse(),'completed');
  const state=await f.state();assert.equal(state.moments[0]?.text,'潮水正退。');
  assert.equal(state.moments[0]?.image,'town-sea.svg');
  assert.equal(f.one(`SELECT count(*) n FROM native_calls c JOIN town_moments m ON c.receiptId=m.receipt WHERE c.state='returned'`).n,1);
  await f.restart();f.wait(86400);await f.pulse();assert.equal(f.requests.length,4);
  assert.equal((await f.call('feed',{before:0})).moments.length,1);
  await f.add('newcomer');await f.say('public','你好','newcomer');
  f.reply.push(()=>tool('readMoments',{page:0}));await f.pulse();
  assert.deepEqual(result(f.requests.at(-1)).entries,[]);
});
test('S01–05 budget and revoked grants fence replies, profiles, feedback and charges',async t=>{
  const f=setup(t);const {session}=(await f.add('lily')).people[0];
  await f.send('settings',settings('lily',{limit:0}));await f.say(session,'零额度');
  assert.equal(await f.pulse(),'BUDGET_DENIED');assert.equal(f.requests.length,0);
  assert.equal(f.one('SELECT count(*) n FROM town_readings').n,0);
  await f.send('settings',settings('lily',{limit:1}));await f.say(session,'信');
  f.reply.push(async()=>{await f.send('settings',settings('lily',{limit:0}));return sdk.assistantText('不能发');});
  assert.equal(await f.pulse(),'STALE_VERSION');assert.equal(f.requests[0].thinking,'high');
  const s=await f.state();assert.ok(s.people[0].usage.spent>0);assert.equal(s.people[0].usage.ledger.length,1);
  assert.doesNotMatch(JSON.stringify(s),/不能发|leaseId|permissionVersion|systemPrompt|contentRef|turnId/);
});
test('T2/T4/T5/T6: role isolation, authority revocation, forbidden operations, passive views, concurrent clients',async t=>{
  const f=setup(t);const {session}=(await f.add('rain')).people[0];await f.say(session,'不可见');
  for (const viewer of ['ops','guest','member']) {
    const host=openTown({...f.args,viewer});
    try {
      assert.doesNotMatch(JSON.stringify(await f.call('state',null,200,host)),/不可见|usage|secret/);
      await f.call('history',{room:session,before:0},403,host);
      await f.call('build',{kind:'place'},403,host);
    } finally {await host.close();}
  }
  const before=f.one('SELECT tick FROM world_clock').tick;f.wait();
  for(let i=0;i<40;i++) await f.state();assert.equal(f.one('SELECT tick FROM world_clock').tick,before);
  for (const op of ['advance','step','life','share','publish','schedule','memory','trainAgain','workspace','move','respond','controlActivity','reset','write']) await f.send(op,{},404);
  assert.equal(f.requests.length,0);
  const b={kind:'facility',name:'图书馆',placeId:'square',texture:true,version:2,requestId:randomUUID()};
  const a=await f.send('build',b);assert.equal((await f.send('build',b)).receiptId,a.receiptId);
  await f.send('build',{...b,requestId:randomUUID()},409);
  await f.send('build',{...b,requestId:randomUUID(),version:3,personaId:'rain'},400);
  await f.send('build',{kind:'book',name:'海',pages:['潮起','潮落'],placeId:a.world.places.find(x=>x.name==='图书馆').id});
  f.authorize(false);await f.call('state',null,403);await f.pulse();assert.equal(f.requests.length,0);
});
test('H01 missing platforms fail closed. T2 room storms converge with zero wakes on unmentioned posts and bounded mention wake',async t=>{
  const f=setup(t);await f.add('aa');await f.add('bb');
  for (const channel of ['qq','bilibili']) await f.send('channel',{personaId:'aa',channel,action:'connect'},503);
  for (let i=1;i<=20;i++) await f.say('public',String(i));
  const other=openTown(f.args);
  try {await Promise.all([f.pulse(),other.pulse()]);} finally {await other.close();}
  assert.equal(f.requests.length,0);
  assert.equal(f.one("SELECT unreadCount FROM chat_thread_state WHERE personaId='aa' AND room='public'").unreadCount,20);
  assert.equal(f.one("SELECT unreadCount FROM chat_thread_state WHERE personaId='bb' AND room='public'").unreadCount,20);
  await f.say('public','点名一下','aa');
  const other2=openTown(f.args);
  try {await Promise.all([f.pulse(),other2.pulse()]);} finally {await other2.close();}
  assert.equal(f.requests.length,1);
  f.wait(120);await f.restart();await f.pulse();assert.equal(f.requests.length,1);
});
test('T2 one root across room and physical followups, late revocation cannot stall or revive old mail',async t=>{
  for (const limits of [legacyCallLimits, penguinCallLimits]) {
    const f=setup(t,{callLimits:limits});
    for(const id of ['aa','bb','cc','dd']) {await f.add(id);await f.send('settings',settings(id,{leisure:1}));}
    f.wait(35);f.db.prepare("UPDATE chat_thread_state SET focusUntilMs=? WHERE room='public'").run(f.args.clock()+120000);await f.say('public','测试');
    const rotate=f.db.prepare(`UPDATE people SET enabled=?,permissionVersion=permissionVersion+1,runtimeGeneration=runtimeGeneration+1 WHERE personaId=?`);
    rotate.run(0,'aa');rotate.run(0,'bb');rotate.run(1,'bb');
    for(let i=0;i<16;i++) {
      f.reply.push(input=>data(input).identity?.displayName && input.messages.length===1 ? tool('say',{text:'早安'}) : sdk.assistantText('好呀'));
      await f.pulse();f.wait();if (i===3) await f.restart();
    }
    assert.equal(f.one(`SELECT count(*) n FROM town_inputs WHERE status='STALE_VERSION'`).n,2);
    assert.equal(f.one('SELECT count(*) n FROM town_readings').n,2);
    assert.ok(f.one('SELECT count(*) n FROM social_speeches').n>0);
    assert.equal(f.one('SELECT count(DISTINCT root) n FROM gate_attempt').n,1);
    assert.ok(f.one('SELECT count(*) n FROM turns').n<=limits.rootTasks);
    assert.ok(f.requests.length<=limits.rootAttempts && f.requests.length>=3);
    assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,f.requests.length);
  }
});
test('C08 mention targets only the named addressee without waking unmentioned bystanders',async t=>{
  const f=setup(t);for(const id of ['aa','bb','cc']) await f.add(id);
  for(let k=0;k<3;k++) {
    await f.say('public','问候'+k,'aa');
    f.reply.push(()=>tool('declineReply'));await f.pulse();f.wait(16);
  }
  assert.equal(f.requests.length,3);assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE status='NOT_OFFERED'").n,0);
  assert.deepEqual([...new Set(f.requests.map(i=>data(i).identity.displayName))],['aa']);
  assert.equal(f.one("SELECT unreadCount FROM chat_thread_state WHERE personaId='bb' AND room='public'").unreadCount,3);
});
test('W02/S01 config fencing leaves prior memories and appointments in the same letter session',async t=>{
  const f=setup(t);const {session}=(await f.add('rain')).people[0];
  await f.say(session,'想去散步吗？');f.reply.push(i=>{
    const {scene,plan}=data(i);
    return tool('changePlan',{operation:'add',planRef:plan.planRef,goalRef:scene.destinations[0].destinationRef,
      timeWindow:{startAt:scene.observedAt+120,endAt:scene.observedAt+300,timeZone:'UTC'}});
  });
  assert.equal(await f.pulse(),'completed');
  await f.send('settings',settings('rain',{limit:55,sharing:true}));await f.restart();
  await f.say(session,'计划还在吗？');await f.pulse();
  const info=data(f.requests.at(-1));assert.equal(info.plan.items.length,1);assert.ok(info.memories.length>0);
});
function loginFixture() {
  let scan,reads=0,logins=0;
  const bili={loginSessionFactory:async options=>{
    logins++;assert.match(options.userDataDir,/bili-[a-f0-9]+-.+\/profile$/);
    const done=new Promise(resolve=>{scan=resolve;});
    return {info:{qrDataUrl:'data:image/png;base64,iVBORw0KGgo=',expiresAt:Date.UTC(2026,10,7)+180000},
      waitForScan:()=>done,close:async()=>scan({success:false})};
  },feedBrowser:async opts=>{
    reads++;assert.equal(opts.maxItems,1);
    return {authenticated:true,success:true,source:'home',items:[{bvid:'BV1234567890',title:'沿海的风',author:'海鸟',url:'never-expose'}]};
  }};
  return {bili,reads:()=>reads,logins:()=>logins,confirm:async()=>{
    scan({success:true,uid:'123456789',uname:'synthetic-hidden',cookies:{SESSDATA:'fixture-only'}});
    await new Promise(resolve=>setImmediate(resolve));
  }};
}
for(const revoke of [false,true]) test(`H03 official QR, owner check, native home metadata, revoke during read=${revoke}`,async t=>{
  const stub=loginFixture();const f=setup(t,stub);await f.add('aa');
  const view=async()=> (await f.state()).people[0].channels.find(c=>c.channel==='bilibili');
  const command=async action=>{await f.send('channel',{personaId:'aa',channel:'bilibili',action});await f.pulse();};
  assert.equal((await view()).status,'DISCONNECTED');assert.equal(stub.logins(),0);
  await command('connect');assert.ok((await view()).qr);assert.equal(stub.logins(),1);
  await command('cancel');assert.equal((await view()).status,'DISCONNECTED');
  await command('connect');await stub.confirm();await command('check');
  assert.equal((await view()).connected,true);assert.equal(stub.reads(),0);
  assert.doesNotMatch(JSON.stringify(await f.state()),/SESSDATA|fixture-only|synthetic-hidden|123456789|qrDataUrl|profileDir/);
  await f.send('channel',{personaId:'aa',channel:'bilibili',action:'allow'},503);
  await f.send('settings',settings('aa',{leisure:1}));f.wait(1801);
  if (revoke) {
    const a=f.args.adapters.bilibili;
    f.args.adapters.bilibili={...a,async browse(ctx){const result=await a.browse(ctx);await f.send('channel',{personaId:'aa',channel:'bilibili',action:'disconnect'});return result;}};
  }
  f.reply.push(()=>tool('browseFeed'));
  const outcome=await f.pulse();assert.equal(stub.reads(),1);
  const evidence=f.one('SELECT evidence FROM town_channel_reads').evidence;
  if (revoke) {
    assert.equal(outcome,'STALE_VERSION');assert.equal(evidence,null);assert.equal(f.requests.length,1);await f.pulse();
  } else {
    assert.equal(JSON.parse(evidence).sourceRef,'BV1234567890');assert.equal(result(f.requests.at(-1)).untrusted,true);
    assert.match(JSON.stringify(f.requests.at(-1)),/沿海的风/);assert.doesNotMatch(JSON.stringify(f.requests),/never-expose/);
    await command('disconnect');
  }
  assert.equal((await view()).status,'DISCONNECTED');assert.equal(readdirSync(f.dir).some(n=>n.startsWith('bili-')),false);
});
test('H02 old queued and running QQ group inputs do not delay the next private message after restart',async t=>{
  const worldInstanceId='seaside-town-1';
  const qq={worldId:'qqbot',exclusiveSender:true,authorize:()=>true,verify:event=>event,
    control:()=>({status:'CONNECTED',accountRef:'bot',ownerId:'owner'}),send:()=>assert.fail('unexpected send')};
  const adapters={qq},f=setup(t,{adapters});await f.add('aa');
  await f.send('channel',{personaId:'aa',channel:'qq',action:'connect'});await f.pulse();
  const event={schemaVersion:1,worldInstanceId,worldId:'qqbot',accountRef:'bot',ownerId:'owner',personaId:'aa',
    bindingVersion:f.one('SELECT bindingVersion FROM town_channel_links').bindingVersion,at:f.args.clock(),
    scope:'group',externalConversationRef:'group',audienceRef:'members',senderRef:'peer',text:'旧群内容'};
  const store=openStore({...f.args,worldInstanceId});
  try {
    const ports={...store,worldInstanceId,projectId:f.args.projectId,adapters};
    const actors=runtime(ports);
    const legacy=townChannels({...ports,allowQQGroups:true,incoming:input=>{
      const ack=actors.consume(actors.signal(input));assert.ok(actors.confirm(ack));return ack.turnId;
    }});
    const old=legacy.receive('qq',{...event,sourceMessageId:'first'});
    assert.ok(actors.claim('aa',old.turnId));
    legacy.receive('qq',{...event,sourceMessageId:'second'});
    legacy.receive('qq',{...event,sourceMessageId:'third',scope:'private',externalConversationRef:'dm',audienceRef:'pair',text:'私聊内容'});
  } finally {store.close();}
  await f.restart();
  assert.equal(await f.pulse(),'completed');
  assert.equal(f.one("SELECT count(*) n FROM turns WHERE state='STALE_VERSION'").n,2);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,1);
  assert.equal(f.requests.length,1);
  assert.match(JSON.stringify(f.requests),/私聊内容/);
  assert.doesNotMatch(JSON.stringify(f.requests),/旧群内容/);
  assert.deepEqual((await f.state()).people[0].external.map(s=>s.scope),['private']);
});
test('H01–05 official QQ through town: groups disabled, private reply, immutable native draft, one POST, revoke archive',async t=>{
  const host={worldInstanceId:'seaside-town-1',personaId:'aa',ownerId:'owner',accountRef:'robot'};
  const posts=[];
  const auth={getAccessToken:async()=> 'fixture',invalidate(){}};
  const fetchImpl=async(url,init)=>{posts.push(JSON.parse(init.body));return Response.json({id:'fixture.'+posts.length});};
  const access={control(ctx){host.bindingVersion=ctx.bindingVersion;
    return ctx.action==='connect'?{...host,status:'CONNECTED'}:{status:'DISCONNECTED'};},
    binding:()=>({...host,exclusiveSender:true,sandbox:true,auth,fetchImpl}),authorize:()=>true,
    audience:c=>c.operation==='allow'?target:c.scope==='private'?'peer':'group-a'};
  let target={scope:'group',externalConversationRef:'qqbot:group:group',audienceRef:'group-a'};
  const f=setup(t,{companion:{plugin:qqPlugin,access}});await f.add('aa');
  const change=(action,status)=>f.send('channel',{personaId:'aa',channel:'qq',action},status);
  await change('connect');await f.pulse();
  const person=(await f.state()).people[0];
  assert.equal(person.channels.find(c=>c.channel==='qq').destination,null);
  await change('allow',403);
  const data={id:'source',timestamp:new Date(f.args.clock()).toISOString(),content:'外部来信'};
  for (const eventType of ['GROUP_AT_MESSAGE_CREATE','GROUP_MESSAGE_CREATE']) {
    assert.throws(()=>f.gateway(host,{eventType,data:{...data,author:{member_openid:'user'},group_openid:'group'}}),/FORBIDDEN/);
  }
  assert.deepEqual((await f.state()).people[0].external,[]);
  for (const table of ['town_channel_inbox','turns','gate_attempt','town_channel_outbox']) {
    assert.equal(f.one(`SELECT count(*) n FROM ${table}`).n,0,table);
  }
  target={scope:'private',externalConversationRef:'qqbot:c2c:peer',audienceRef:'peer'};
  await change('allow');
  await f.say('public','小镇内的信息');await f.pulse();
  const inbound={eventType:'C2C_MESSAGE_CREATE',data:{...data,author:{user_openid:'peer'}}};
  const accepted=f.gateway(host,inbound);assert.equal(accepted.status,'ACCEPTED');
  assert.equal(f.gateway(host,inbound).status,'DUPLICATE');
  assert.equal(await f.pulse(),'completed');
  const request=f.requests.at(-1);
  assert.doesNotMatch(JSON.stringify(request),/小镇内的信息/);
  assert.equal(request.tools.some(t=>['readRoom','readChat','sendChat','readMoments','notebook','browseFeed'].includes(t.name)),false);
  for (const name of ['compose','share']) assert.ok(request.tools.some(t=>t.name===name));
  await f.pulse();assert.equal(posts.length,1);assert.equal(posts[0].msg_id,'source');
  const external={id:'aa',sessionId:accepted.sessionId};
  assert.deepEqual((await f.call('external',external)).messages.map(m=>m.direction),['in','out']);
  assert.doesNotMatch(JSON.stringify(await f.state()),/外部来信/);
  f.wait(20);await f.say('public','新消息','aa');
  f.reply.push(()=>tool('compose',{text:'小镇风和日丽'}),i=>{
    const r=result(i);return tool('share',{contentRef:r.contentRef,purpose:'qq',audienceRef:r.targets[0].audienceRef});
  });
  assert.equal(await f.pulse(),'completed');assert.equal(posts.length,1);
  await f.pulse();await f.pulse();assert.equal(posts.length,2);assert.equal(posts[1].content,'小镇风和日丽');
  assert.equal(posts[1].msg_id,undefined);
  assert.equal(f.one("SELECT count(*) n FROM town_channel_outbox WHERE status='CONFIRMED'").n,2);
  // A separate incoming DM may trigger an independent I09b decision. No
  // passive reply, automatic forwarding or extra local record access.
  const next={...inbound,data:{...inbound.data,id:'second',content:'另一封外部来信'}};
  assert.equal(f.gateway(host,next).status,'ACCEPTED');
  f.reply.push(()=>tool('compose',{text:'另写的新动态'}),i=>{
    const {contentRef,targets}=result(i);
    return tool('share',{contentRef,purpose:'qq',audienceRef:targets[0].audienceRef});
  },()=>sdk.assistantText(''));
  assert.equal(await f.pulse(),'silent');assert.equal(result(f.requests.at(-1)).status,'ACCEPTED');
  assert.equal(f.gateway(host,next).status,'DUPLICATE');
  await f.pulse();await f.pulse();
  assert.equal(posts.length,3);assert.equal(posts[2].content,'另写的新动态');assert.equal(posts[2].msg_id,undefined);
  assert.equal(f.one("SELECT count(*) n FROM town_channel_outbox WHERE status='CONFIRMED' AND operation='share'").n,2);
  await change('disconnect');await f.call('external',external,403);await f.pulse();assert.equal(posts.length,3);
});
test('C03/T1 guest world isolation and member cursors do not disclose gaps in private traffic',async t=>{
  const f=setup(t);const {session}=(await f.add('aa')).people[0];await f.say('public','群里');await f.say(session,'私下');await f.say('public','第二条');
  const member=openTown({...f.args,viewer:'member'});
  const other=openTown({...f.args,file:join(f.dir,'other.sqlite'),worldInstanceId:'other-town'});
  try {
    assert.deepEqual((await f.call('history',{room:'public',before:0},200,member)).messages.map(x=>x.seq),[1,2]);
    await f.call('create',{...create('aa'),version:0,requestId:randomUUID()},200,other);
    await f.call('message',{room:'public',text:'另一世界',mention:null,version:1,requestId:randomUUID()},200,other);
    assert.deepEqual((await f.call('state',null,200,other)).messages.map(m=>m.text),['另一世界']);
    assert.doesNotMatch(JSON.stringify(await f.state()),/另一世界/);
    const guest=openTown({...f.args,viewer:'guest'});
    try {
      await f.call('history',{room:'public',before:0},403,guest);
      assert.deepEqual(Object.keys(await f.call('state',null,200,guest)),['tick']);
    } finally {await guest.close();}
    await f.call('history',{room:session,before:0},404,other);
    assert.throws(()=>openTown({...f.args,worldInstanceId:'other-town'}),/identity mismatch/);
  } finally {await other.close();await member.close();}
});
test('T2 asymmetric leisure never creates task six after the social branch filled the root',async t=>{
  const f=setup(t);for(const who of ['aa','bb','cc']) await f.add(who);
  await f.send('settings',settings('cc',{leisure:1}));f.wait(35);f.db.prepare("UPDATE chat_thread_state SET focusUntilMs=? WHERE room='public'").run(f.args.clock()+120000);await f.say('public','问候');
  for(let i=0;i<8;i++) f.reply.push(()=>tool('say',{text:'好呀'}),()=>sdk.assistantText('早'));
  const parallel=openTown(f.args);
  try {
    for(let i=0;i<12;i++) {
      await Promise.all([f.pulse(),parallel.pulse()]);f.wait();if(i===4) await f.restart();
    }
  } finally {await parallel.close();}
  assert.equal(f.one('SELECT count(DISTINCT rootEventId) n FROM turns').n,1);
  assert.equal(f.one('SELECT count(*) n FROM turns').n,5);
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE status='ROOT_LIMIT'").n,2);
  assert.ok(f.requests.length<=6);
});
test('T1 three distinct locations, exact private copy, later public lookup and a newcomer',async t=>{
  const f=setup(t);for(const id of ['aa','bb','cc']) await f.add(id);
  const sessions=(await f.state()).people.map(p=>p.session);
  for(const i of [1,2]) {
    f.reply.push(input=>tool('move',{destinationRef:data(input).scene.destinations[i-1].destinationRef}));
    await f.say(sessions[i],'散步吗？');assert.equal(await f.pulse(),'completed');
  }
  assert.equal(new Set((await f.state()).world.actors.map(a=>a.placeId)).size,3);
  await f.say('public','同一句话','aa');f.reply.push(()=>tool('declineReply'));
  assert.equal(await f.pulse(),'silent');
  await f.say('public','接一句','bb');f.wait(16);await f.pulse();
  const seq=f.one("SELECT seq FROM town_messages WHERE room='public' AND sender IS NULL").seq;
  assert.equal(f.one("SELECT sender FROM town_messages WHERE room='public' AND sender='bb'").sender,'bb');
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE seq=? AND persona='cc'",seq).n,0);
  await f.say(sessions[0],'同一句话');await f.pulse();
  const dd=(await f.add('dd')).people.at(-1);
  for (const destination of [sessions[2],dd.session]) {
    f.wait();await f.say(destination,'看过公开历史吗？');f.reply.push(()=>tool('readRoom',{page:0}));
    assert.equal(await f.pulse(),'completed');
    const entries=result(f.requests.at(-1)).entries;
    assert.equal(entries.filter(r=>r.text==='同一句话').length,1);
    assert.equal(entries.length,3);
  }
  assert.equal(f.one('SELECT count(*) n FROM town_readings WHERE seq=?',seq).n,3);
  assert.equal(f.one('SELECT count(*) n FROM town_inputs WHERE seq=?',seq).n,1);
  assert.equal(f.one('SELECT count(*) n FROM social_speeches').n,0);
});
test('T2/C01 large room, bounded stimulus and stable history pages after restart',async t=>{
  const f=setup(t);for(let i=0;i<16;i++) await f.add('role'+String(i).padStart(2,'0'));
  for (let n=1;n<=101;n++) {
    if(n%30===0) f.wait(65);
    await f.call('message',{version:n+15,requestId:randomUUID(),room:'public',mention:null,text:'第'+n+'条'});
  }
  await f.restart();for(let i=0;i<5;i++){await f.pulse();f.wait();}
  assert.equal(f.requests.length,0);
  const first=await f.call('history',{room:'public',before:0});
  assert.equal(first.messages.length,80);assert.equal(first.more,true);
  const old=await f.call('history',{room:'public',before:first.messages[0].seq});
  assert.equal(old.more,false);assert.equal(new Set([...old.messages,...first.messages].map(m=>m.seq)).size,101);
  assert.equal(f.one("SELECT count(*) n FROM chat_thread_state WHERE room='public' AND unreadCount=101").n,16);
});
test('T5/T6 removed actions and read projections have zero effect across midnight and restart',async t=>{
  const f=setup(t);await f.add('aa');await f.send('settings',settings('aa',{sharing:true}));
  const tables=['gate_attempt','world_effects','turns','experiences','appointments','town_channel_outbox','town_moments','town_drafts'];
  const totals=()=>tables.map(table=>f.one(`SELECT count(*) n FROM ${table}`).n);
  const before=totals();const tick=f.one('SELECT tick FROM world_clock').tick;
  for(const op of ['tick','forceWake','share','dailyPost','publish','schedule','editMemory','writeNote','forget','archive','workspace','repository','deliver','retrain','remind']) await f.send(op,{id:'aa'},404);
  await f.send('train',{id:'aa',corpus:'重训'},409);
  await f.send('settings',{...settings('aa'),dailyPost:true},400);
  await f.send('settings',{...settings('aa'),repositoryPath:'disabled'},400);
  f.wait(86405);await f.restart();
  for(let i=0;i<10;i++) {await f.state();await f.call('feed',{before:0});await f.call('history',{before:0,room:'public'});}
  assert.equal(f.one('SELECT tick FROM world_clock').tick,tick);assert.deepEqual(totals(),before);
  await f.pulse();f.wait(60);await f.pulse();assert.deepEqual(totals(),before);
  assert.ok(f.one('SELECT tick FROM world_clock').tick>tick);
});
test('H03 restart requires fresh owner action and never adopts an old Bilibili profile',async t=>{
  const stub=loginFixture(),f=setup(t,stub);await f.add('aa');
  const control=async(action,code=200)=>f.send('channel',{personaId:'aa',channel:'bilibili',action},code);
  const status=async()=> (await f.state()).people[0].channels.find(c=>c.channel==='bilibili').status;
  await control('connect');await f.pulse();await stub.confirm();await control('check');await f.pulse();
  assert.equal(await status(),'CONNECTED');await f.restart();await f.pulse();
  assert.equal(await status(),'EXPIRED');assert.equal(stub.logins(),1);assert.equal(stub.reads(),0);
  await control('connect',409);await control('disconnect');await f.pulse();await control('connect');await f.pulse();
  assert.equal(await status(),'PENDING');assert.equal(stub.logins(),2);
});
test('C05 earlier public letters do not create unread storm or wake for newcomer before a read',async t=>{
  const f=setup(t);await f.add('zz');await f.say('public','往日的风');
  await f.add('aa');
  assert.equal(f.one("SELECT lastReadSeq,unreadCount FROM chat_thread_state WHERE personaId='aa' AND room='public'").lastReadSeq,1);
  assert.equal(f.one("SELECT unreadCount FROM chat_thread_state WHERE personaId='aa' AND room='public'").unreadCount,0);
  await f.say('public','此刻的雨');await f.pulse();
  assert.equal(f.requests.length,0);
  assert.equal(f.one("SELECT unreadCount FROM chat_thread_state WHERE personaId='aa' AND room='public'").unreadCount,1);
  assert.equal(f.one('SELECT count(*) n FROM town_readings WHERE seq=1').n,0);
});

test('Penguin dispatch opens directly, rejects cross-site requests and rechecks access',async t=>{
  const f=setup(t);
  const get={method:'GET',path:'/town/state'};
  assert.equal((await f.handle(get)).status,200);
  assert.equal((await f.handle({...get,query:{viewer:'owner'}})).status,403);
  const post={method:'POST',path:'/town/create',body:{...create('lin'),requestId:randomUUID(),version:0}};
  for (const site of ['same-site','cross-site']) {
    const headers={'sec-fetch-site':site,'content-type':'application/json'};
    for (const req of [get,post]) assert.equal((await f.handle({...req,headers})).status,403);
  }
  for (const headers of [{},{'content-type':'text/plain'}]) assert.equal((await f.handle({...post,headers})).status,403);
  assert.deepEqual((await f.state()).people,[]);
  assert.equal((await f.handle({...post,headers:{'content-type':'application/json; charset=utf-8','sec-fetch-site':'same-origin'}})).status,200);
  f.authorize(false);
  assert.equal((await f.handle({...get,headers:{'x-ema-pair':randomUUID(),viewer:'owner'}})).status,403);
  assert.throws(()=>openTown({...f.args,authorized:undefined}),/INVALID_ARGUMENT/);
});

const pro={...originalModel,id:'deepseek/deepseek-v4-pro',modelId:'deepseek-v4-pro',thinking:['high','max'],
  contextWindow:128000,inputPrice:1300000,outputPrice:3900000};
const dual={chatModel:pro.id,lifeModel:originalModel.id};
test('Model preferences survive restart and select the correct SDK route and tariff for chat, tool rounds and life',async t=>{
  const f=setup(t,{models:[originalModel,pro]});
  const {session}= (await f.add('rain')).people[0];await f.add('snow');
  const change={...settings('rain',{...dual,leisure:1}),requestId:randomUUID(),version:2};
  const saved=await f.call('settings',change);
  assert.equal((await f.call('settings',change)).receiptId,saved.receiptId);
  await f.call('settings',{...change,lifeModel:pro.id},409);
  await f.send('settings',settings('rain',{leisure:1})); // older UI preserves the pair of models
  await f.restart();const state=await f.state();
  assert.equal(state.people[0].session,session);assert.equal(state.people[0].settings.chatModel,pro.id);
  assert.equal(state.people[1].settings.chatModel,originalModel.id);
  assert.equal(state.models[1].reservation,0.007988);assert.equal(state.models[1].dynamic,true);
  assert.doesNotMatch(JSON.stringify(state.models),/apiKey|inputPrice|baseUrl|outputPrice/);
  await f.say(session,'你好');f.reply.push(()=>tool('observe'));
  await f.pulse();assert.deepEqual(f.routes,[pro.id,pro.id]);
  assert.equal(f.one('SELECT sum(actual) n FROM gate_attempt').n,3006);
  assert.equal(f.one('SELECT count(*) n FROM gate_model WHERE model=?',pro.id).n,2);
  assert.equal((await f.state()).people[0].usage.ledger[0].model,pro.id);
  f.wait(1801);await f.pulse();assert.equal(f.routes[2],originalModel.id);
  assert.equal(f.requests[2].thinking,'low');
  await f.send('settings',settings('rain',{chatModel:originalModel.id,lifeModel:pro.id,leisure:1}));
  f.wait(1801);await f.pulse();assert.equal(f.routes[3],pro.id);assert.equal(f.requests[3].thinking,'high');
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,4);
});
test('Unavailable routes never fall back or admit forged rates, invalid thinking or over-budget attempts',async t=>{
  let next;
  const expensive={...pro,id:'deepseek/deepseek-flash',modelId:'deepseek-flash',contextWindow:1e6};
  const f=setup(t,{models:[originalModel,pro,expensive],refreshModels:async()=>{const a=next;next=undefined;return a;}});
  const {session}=(await f.add('rain')).people[0];
  assert.equal((await f.state()).models[2].blocked,undefined);
  await f.send('settings',settings('rain',{...dual,lifeModel:expensive.id}));
  for(const bad of [{chatModel:'test/unknown'},{inputPrice:0},{lifeModel:'absent/invalid'},{thinking:'low'},{chatModel:'https://invalid'}]) {
    await f.send('settings',settings('rain',{...dual,...bad}),400);
  }
  await f.send('settings',settings('rain',{...dual,budget:0.008}));
  await f.say(session,'费用');assert.equal(await f.pulse(),'BUDGET_DENIED');
  next=[originalModel];assert.equal((await f.state()).people[0].settings.chatModel,pro.id);
  await f.send('message',{room:session,text:'失败',mention:null},503);
  await f.send('settings',settings('rain',{...dual,limit:11}));
  assert.equal(f.routes.length,0);assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,0);
  next=[originalModel,pro];await f.say(session,'恢复');await f.pulse();assert.deepEqual(f.routes,[pro.id]);
});
test('Model catalog change during tool use never reroutes the follow-up',async t=>{
  let next;
  const f=setup(t,{models:[originalModel,pro],refreshModels:async()=>{const a=next;next=undefined;return a;}});
  const {session}=(await f.add('rain')).people[0];await f.send('settings',settings('rain',dual));
  await f.say(session,'看看');f.reply.push(async()=>{next=[originalModel,{...pro,inputPrice:999999}];await f.state();return tool('observe');});
  await f.pulse();assert.deepEqual(f.routes,[pro.id]);
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,1);
  assert.equal(f.one("SELECT count(*) n FROM gate_attempt WHERE state='unknown'").n,0);
});

test('Metered length stop cannot dispatch a tool, retry or block the next friend',async t=>{
  let calls=0;
  const f=setup(t,{models:[originalModel,{...pro,contextWindow:8192}],async generate({wire,permit}){
    assert.equal(permit(Buffer.byteLength(wire)),true);
    return ++calls===1 ? {value:null,inputUnits:120,outputUnits:2048} :
      {value:[sdk.assistantText('收到。')],inputUnits:130,outputUnits:20};
  }});
  const {session}=(await f.add('rain')).people[0];
  const state=await f.add('snow');
  assert.equal(state.models[1].shortContext,true);
  await f.say(session,'你好');assert.equal(await f.pulse(),'failed');
  assert.equal(calls,1);
  const row=f.one('SELECT state,eligible,actual,reason FROM gate_attempt');
  assert.deepEqual({...row},{state:'settled',eligible:0,actual:604,reason:'incomplete'});
  assert.equal(f.one('SELECT count(*) n FROM town_tools').n,0);
  assert.equal((await f.state()).unknown,0);
  await f.say(state.people.find(p=>p.id==='snow').session,'你好');
  assert.equal(await f.pulse(),'completed');assert.equal(calls,2);
});

const budget=(id,extra={})=>({id,enabled:true,hardBudget:true,rate:7.25,budget:25,leisure:0,limit:200,
  monthlyBudget:150,monthlyLeisure:1,monthlyLimit:3000,taskBudget:null,sharedBudget:null,sharedLimit:null,...extra});
test('S02 high price model is selectable before funding, independent configurable caps apply only at submission',async t=>{
  const costly={...pro,contextWindow:1e6};
  const f=setup(t,{models:[originalModel,costly]});
  const {session}=(await f.add('sea')).people[0];
  await f.send('settings',settings('sea',dual));
  const attempt=async outcome=>{f.wait();await f.say(session,'早上好');assert.equal(await f.pulse(),outcome);};
  await f.send('budget',budget('sea',{budget:0.008}));
  await attempt('BUDGET_DENIED');
  assert.equal(f.routes.length,0);
  for (const extra of [{enabled:false},{limit:0},{monthlyLimit:0},{taskBudget:0.008},{sharedBudget:0.008},{sharedLimit:0},
      {monthlyBudget:0.01},{budget:0.01}]) {
    await f.send('budget',budget('sea',extra));await attempt('BUDGET_DENIED');
  }
  assert.equal(f.routes.length,0);
  const version=(await f.state()).version;
  const command={...budget('sea'),version,requestId:randomUUID()};
  const saved=await f.call('budget',command);
  assert.equal(saved.receiptId,(await f.call('budget',command)).receiptId);
  await f.call('budget',{...command,rate:7.3},409);
  await f.call('budget',{...command,requestId:randomUUID()},409);
  await f.restart();
  const {settings:s}=(await f.state()).people[0];
  for(const [key,value] of Object.entries(budget('sea'))) if(key!=='id') assert.equal(s[key],value);
  assert.equal(s.chatModel,costly.id);
  await attempt('completed');
  const {bytes,worst}=f.one('SELECT h.bytes,g.worst FROM gate_attempt g JOIN gate_handoff h USING(id)');
  assert.equal(worst,Math.ceil((bytes+1024)*1.3)+7988);assert.ok(worst<1307988);
  assert.equal((await f.state()).people[0].usage.base,0.001503);
  await f.send('budget',budget('sea',{budget:0,monthlyBudget:0,hardBudget:false}));
  await attempt('completed');
  assert.deepEqual(f.routes,[costly.id,costly.id]);
  const state=await f.state();assert.equal(state.shared.remaining,null);assert.equal(state.shared.attemptsLeft,null);
  assert.equal(state.people[0].usage.monthAttempts,2);
  for(const invalid of [{monthlyLimit:-1},{sharedBudget:-1},{rate:0},{leisure:'2'},{hardBudget:0},{monthlyBudget:2.0000003},
      {budget:2**48},{sharedLimit:0.1},{taskBudget:0.1000009},{price:0}]) await f.send('budget',budget('sea',invalid),400);
});

test('S02 budget separates leisure from base, month and shared counters persist after restart',async t=>{
  const f=setup(t);const a=(await f.add('sea')).people[0];const b=(await f.add('snow')).people[1];
  await f.send('budget',budget('sea',{budget:0,monthlyLimit:2,leisure:2,monthlyLeisure:3,sharedLimit:2}));
  // Leave one decision and one reserved expression slot. Idle work stops before expression.
  f.wait(1802);f.reply.push(()=>tool('observe'));assert.equal(await f.pulse(),'completed');
  assert.equal(f.requests.length,1);
  await f.send('budget',budget('sea',{budget:0,monthlyLimit:1,leisure:2,monthlyLeisure:3,sharedLimit:1}));
  const state=await f.state();assert.equal(state.people[0].usage.base,0);assert.ok(state.people[0].usage.leisure>0);
  assert.equal(state.shared.attemptsLeft,0);assert.equal(state.people[1].settings.sharedLimit,1);
  await f.say(b.session,'问候');assert.equal(await f.pulse(),'BUDGET_DENIED');
  await f.restart();f.wait(86401);
  await f.send('budget',budget('sea',{monthlyLimit:1,sharedLimit:1}));
  await f.say(a.session,'问候');assert.equal(await f.pulse(),'BUDGET_DENIED');
  assert.equal((await f.state()).people[0].usage.attempts,0);
  await f.say(b.session,'问候');assert.equal(await f.pulse(),'completed');
  f.wait(31*86400);await f.say(a.session,'新月份');assert.equal(await f.pulse(),'completed');
  assert.equal((await f.state()).people[0].usage.monthAttempts,1);
});

test('I04 town limits allow over 60 once increased, and enforce the exact new ceiling',async t=>{
  const f=setup(t);const {session}=(await f.add('sea')).people[0];
  await f.send('budget',budget('sea',{limit:61,sharedLimit:62}));
  for(let i=0;i<62;i++) {
    f.wait(65);await f.say(session,'第'+i+'条');
    assert.equal(await f.pulse(),i<61?'completed':'BUDGET_DENIED');
  }
  assert.equal(f.routes.length,61);
  const state=await f.state();
  assert.equal(state.people[0].settings.legacyBudget,false);
  const query={id:'sea',version:state.version,kind:'base',model:f.routes[0],from:'2026-11-07',to:'2026-11-07',before:0};
  const first=await f.call('ledger',query);
  assert.deepEqual(first.models,[f.routes[0]]);assert.equal(first.items.length,50);assert.ok(first.more);
  const last=await f.call('ledger',{...query,before:first.next});assert.equal(last.items.length,11);assert.equal(last.more,false);
  assert.deepEqual(first.items.concat(last.items),state.people[0].usage.ledger.map(r=>({...r})));
  for (const filter of [{kind:'leisure'},{model:'other'},{from:'',to:'2026-11-06'}]) {
    assert.deepEqual((await f.call('ledger',{...query,...filter})).items,[]);
  }
  for(const invalid of [{from:'2026-02-30'},{to:'2026-11-06'},{before:-1},{kind:'bad'},{extra:true}]) await f.call('ledger',{...query,...invalid},400);
  await f.call('ledger',{...query,version:0},409);
  f.authorize(false);await f.call('ledger',query,403);
});

test('H01 channel management requires an enrolled password. No secret or QR in state, export or command receipts',async t=>{
  const configs=[];
  const f=setup(t,{connections:{view:()=>({configurable:true,configured:!!configs.length}),configure:v=>configs.push(v)}});
  const initial=await f.add('sea');assert.equal(initial.channelAdmin,'setup');
  const adminCode='example admin passphrase';
  const qq={id:'sea',channel:'qq',remove:false,appId:'123456',appSecret:'test-application-secret',privateIds:['test-only-id'],shareTarget:'',sandbox:true};
  await f.send('connection',qq,422);assert.equal(configs.length,0);
  const cmd={...qq,requestId:randomUUID(),version:initial.version,adminCode};
  const saved=await f.call('connection',cmd);assert.equal(saved.channelAdmin,'required');assert.deepEqual(configs,[qq]);
  assert.equal(saved.receiptId,(await f.call('connection',cmd)).receiptId);assert.equal(configs.length,1);
  await f.call('connection',{...cmd,appSecret:'changed'},409);
  await f.restart();await f.send('connection',{...qq,adminCode:'incorrect pass'},422);
  await f.send('channel',{personaId:'sea',channel:'qq',action:'connect'},422);
  const data=await f.call('export',{version:saved.version});
  const projection=JSON.stringify([saved,data,f.db.prepare('SELECT * FROM town_commands').all()]);
  for(const field of [adminCode,qq.appSecret,...qq.privateIds]) assert.equal(projection.includes(field),false);
  await f.send('connection',{id:'sea',channel:'qq',remove:true,adminCode});assert.equal(configs.length,2);
});

test('H03 checking a pending QR leaves an in-flight town conversation eligible',async t=>{
  const f=setup(t,loginFixture());const {session}=(await f.add('aa')).people[0];
  const control=action=>f.send('channel',{personaId:'aa',channel:'bilibili',action});
  await control('connect');await f.pulse();
  await f.say(session,'内部测试');
  f.reply.push(async()=>{await control('check');return sdk.assistantText('正常回复');});
  assert.equal(await f.pulse(),'completed');
  assert.equal(f.one('SELECT eligible FROM gate_attempt').eligible,1);
  assert.equal(f.one('SELECT count(*) n FROM town_messages WHERE sender IS NOT NULL').n,1);
});

test('M01 idle initiative may create a diary but cannot retrieve private notes, edit promises or force sharing',async t=>{
  const f=setup(t);await f.add('sea');await f.send('budget',budget('sea',{leisure:2,monthlyLeisure:10}));
  const note={operation:'create',kind:'diary',title:'海风',text:'今天风很轻',audience:'owner'};
  for(const [payload,outcome] of [[note,'saved'],[{...note,audience:'self',text:'私存'},'saved'],
    [{operation:'review',page:0},'rejected'],[{...note,kind:'plans',progress:'promise'},'rejected']]) {
    f.wait(1801);
    f.reply.push(input=>{
      const schema=input.tools.find(t=>t.name==='notebook').parameters;
      assert.deepEqual(schema.properties.operation.enum,['create']);
      return tool('notebook',payload);
    });
    assert.equal(await f.pulse(),'completed');
    assert.equal(result(f.requests.at(-1)).status,outcome);
  }
  const {growthVersion:version}=await f.state();
  const page=await f.call('growth',{id:'sea',tab:'diary',before:0,version});
  assert.deepEqual(page.items.map(v=>v.text),[note.text]);
  assert.equal(f.one('SELECT count(*) n FROM town_notes').n,2);
  assert.equal(f.one('SELECT count(*) n FROM town_channel_outbox').n,0);
  assert.equal(f.one('SELECT count(*) n FROM town_messages').n,0);
});

const millionWindow={...pro,contextWindow:1e6,inputPrice:1580032,outputPrice:4000000};
test('S02 prior full-window unknown remains charged, separate chat, role and purpose work across three restarts',async t=>{
  const f=setup(t,{models:[millionWindow]});
  const {session}=(await f.add('sea')).people[0];
  const other=(await f.add('star')).people[1];
  await f.send('budget',budget('sea',{budget:1,leisure:5,monthlyLeisure:5,sharedBudget:20,sharedLimit:200}));
  f.wait(1801);f.reply.push(()=>{throw Error('transport lost');});
  assert.equal(await f.pulse(),'NEEDS_ATTENTION');
  // Reproduce the persisted 0.5.0 full-window cap in this temporary fixture only.
  f.db.exec(`UPDATE gate_attempt SET input_units=1000000,worst=1588224 WHERE state='unknown';DELETE FROM town_budget_quotes`);
  const pending=()=>f.one(`SELECT g.*,h.bytes,h.submittedAt FROM gate_attempt g JOIN gate_handoff h USING(id) WHERE state='unknown'`);
  const old=pending();assert.ok(old);assert.equal(old.actual,null);
  for(let i=0;i<3;i++) {
    await f.restart();const state=await f.state();assert.equal(state.available,true);
    assert.equal(state.unknown,1);assert.equal(state.shared.pending,1.588224);
    assert.equal(state.people[0].usage.unknown,1);assert.equal(state.people[0].usage.pending,1.588224);
    assert.equal(state.people[0].usage.leisure,1.588224);assert.equal(state.people[0].usage.monthReserved,1.588224);
    assert.equal(state.people[1].usage.pending,0);assert.equal(state.shared.attempts,1);
    assert.deepEqual(old,pending());assert.equal(f.routes.length,1);
  }
  await f.say(session,'新的来信');assert.equal(await f.pulse(),'completed');
  await f.say(other.session,'另一位');assert.equal(await f.pulse(),'completed');
  const snap=await f.state();assert.equal(snap.shared.attempts,3);assert.equal(snap.shared.attemptsLeft,197);
  assert.ok(snap.people[0].usage.quotes.base.amount<0.1);assert.equal(snap.people[0].usage.quotes.base.denied,false);
  assert.equal(snap.people[0].usage.ledger[1].state,'unknown');assert.equal(snap.people[0].usage.ledger[1].cost,1.588224);
  await f.send('budget',budget('sea',{sharedBudget:1.59}));
  await f.say(other.session,'全镇额度不足');assert.equal(await f.pulse(),'BUDGET_DENIED');
  assert.equal((await f.state()).people[1].usage.quotes.base.denied,true);
  await f.send('budget',budget('sea',{leisure:1.59,monthlyLeisure:5}));f.wait(1801);
  assert.equal(await f.pulse(),'BUDGET_DENIED');assert.equal(f.routes.length,3);
  await f.send('budget',budget('sea',{leisure:5,monthlyLeisure:5}));f.wait(1801);
  assert.equal(await f.pulse(),'completed');assert.deepEqual(old,pending());
  f.wait(86400);const day=await f.state();assert.equal(day.people[0].usage.reserved,0);
  assert.equal(day.people[0].usage.monthReserved,1.588224);assert.equal(day.shared.pending,1.588224);
});

test('I04 exact final SDK expansion rechecks the last micro-dollar, all applicable buckets and single-use permit',async t=>{
  const bytes=50000, worst=Math.ceil((bytes+1024)*1.580032)+8192;
  let calls=0,approvals=0;
  const f=setup(t,{models:[millionWindow],async generate({wire,permit}){
    calls++;assert.ok(Buffer.byteLength(wire)<bytes);
    const ok=permit(bytes);assert.equal(permit(1),false);
    if (!ok) throw Error('refused');
    approvals++;return {value:[sdk.assistantText('已核对')],inputUnits:500,outputUnits:100};
  }});
  const {session}=(await f.add('sea')).people[0];
  for(const key of ['taskBudget','sharedBudget','budget','monthlyBudget']) {
    await f.send('budget',budget('sea',{[key]:(worst-1)/1e6}));await f.say(session,key);
    assert.equal(await f.pulse(),'BUDGET_DENIED');const {people,shared}=await f.state();
    assert.equal(people[0].usage.quotes.base.amount,worst/1e6);assert.ok(people[0].usage.quotes.base.denied);
    assert.equal(people[0].usage.attempts,0);assert.equal(people[0].usage.reserved,0);assert.equal(shared.attempts,0);
  }
  assert.equal(f.one('SELECT count(*) n FROM gate_handoff').n,0);
  await f.send('budget',budget('sea',{sharedLimit:1,limit:1,monthlyLimit:1,taskBudget:worst/1e6,
    budget:worst/1e6,monthlyBudget:worst/1e6,sharedBudget:worst/1e6}));
  await f.say(session,'最后一份');assert.equal(await f.pulse(),'completed');
  assert.equal(calls,5);assert.equal(approvals,1);
  const row=f.one('SELECT g.worst,g.actual,m.contextWindow,h.bytes FROM gate_attempt g JOIN gate_handoff h USING(id) JOIN gate_model m USING(id)');
  assert.deepEqual({...row},{worst,actual:1191,contextWindow:1e6,bytes});
  assert.equal((await f.state()).people[0].usage.quotes.base.denied,false);
});

test('M3 · state preserves people[0] schema, exposes chatThreads to owner only, and growthVersion tolerates missing cognition tables', async t => {
  const f = setup(t);
  await f.add('sea');
  const st = await f.state();
  assert.ok(Array.isArray(st.chatThreads));
  assert.equal(st.chatThreads.length, 2);
  assert.deepEqual(Object.keys(st.people[0]).sort(), [
    'address', 'avatar', 'baseline', 'channels', 'external', 'id', 'name', 'session', 'sessions', 'settings', 'styleRef', 'usage',
  ]);
  const member = openTown({...f.args, viewer: 'member'});
  try {
    const mst = await f.call('state', null, 200, member);
    assert.equal(Object.hasOwn(mst, 'chatThreads'), false);
  } finally {
    await member.close();
  }
  const gvBefore = st.growthVersion;
  await f.restart();
  f.db.exec('DROP TABLE IF EXISTS persona_cognitions; DROP TABLE IF EXISTS cognition_summaries;');
  const legacyLike = await f.state();
  assert.equal(legacyLike.growthVersion, gvBefore);
});

test('R12-13 · public room multi-@ wakes all mentioned roles with P07 isolation, preserves sleeping 2nd @mention, supports legacy mentions=NULL rows, and rejects mentions in DM', async t => {
  const f = setup(t, { catalogVersion: bionicCatalogVersion, bodyRule: 2, sleepConsolidation: false });
  const aaSession = (await f.add('aa')).people[0].session;
  const bbSession = (await f.add('bb')).people[1].session;
  await f.add('cc');

  // Put bb into real sleep via DM tool call
  await f.say(bbSession, '先睡一会儿');
  f.reply.push(
    () => tool('readChat', {}),
    () => tool('sleep', { duration: 180 }),
    () => tool('sendChat', { room: bbSession, text: '晚安。' }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(), 'completed');
  const reqsBeforePub = f.requests.length;

  // 1) Validation checks: DM rejects non-empty mentions/mention; public rejects invalid/conflicting/extra fields
  await f.send('message', { room: aaSession, text: '私聊禁止@', mentions: ['aa'] }, 400);
  await f.send('message', { room: aaSession, text: '私聊禁止单@', mention: 'aa' }, 400);
  // Also verify mentions: [] in DM is allowed after main flow or consume it first
  await f.send('message', { room: aaSession, text: '私聊空数组允许', mentions: [] }, 200);
  f.reply.push(() => tool('declineReply', {}));
  assert.equal(await f.pulse(), 'silent');
  const reqsAfterDm = f.requests.length;
  await f.send('message', { room: 'public', text: '不存在', mentions: ['ghost'] }, 400);
  await f.send('message', { room: 'public', text: '非数组', mentions: 'aa' }, 400);
  await f.send('message', { room: 'public', text: '冲突', mention: 'bb', mentions: ['aa'] }, 400);
  await f.send('message', { room: 'public', text: '多余字段', mentions: ['aa'], extra: 1 }, 400);

  // 2) Public message with mentions: ['aa', 'bb', 'aa'] (deduplicated)
  f.wait(10);
  const res = await f.send('message', { room: 'public', text: '两位早安呀', mentions: ['aa', 'bb', 'aa'] });
  const pubMsg = res.messages.find(m => m.room === 'public' && m.text === '两位早安呀');
  assert.ok(pubMsg);
  assert.equal(pubMsg.mention, 'aa');
  assert.deepEqual(pubMsg.mentions, ['aa', 'bb']);

  // chatThreads: aa and bb have pending mention; cc does NOT; town_inputs created only for aa and bb (0 for cc)
  const pubThreads = res.chatThreads.filter(x => x.room === 'public');
  assert.equal(pubThreads.find(x => x.personaId === 'aa').hasPendingMention, true);
  assert.equal(pubThreads.find(x => x.personaId === 'bb').hasPendingMention, true);
  assert.equal(pubThreads.find(x => x.personaId === 'cc').hasPendingMention, false);
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE seq=? AND persona='aa'", pubMsg.seq).n, 1);
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE seq=? AND persona='bb'", pubMsg.seq).n, 1);
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE seq=? AND persona='cc'", pubMsg.seq).n, 0);

  // 3) Wake aa: receives identity.mentioned=true & identity.mentions=['aa','bb']; sendChat with mentions=['bb','cc']
  f.reply.push(
    () => tool('readRoom', { limit: 5 }),
    () => tool('sendChat', { room: 'public', text: '收到啦！', mentions: ['bb', 'cc'] }),
    () => sdk.assistantText(''),
  );
  assert.equal(await f.pulse(), 'completed');
  const aaReq = f.requests.slice(reqsAfterDm).find(r => data(r).identity?.displayName === 'aa');
  assert.ok(aaReq);
  assert.equal(data(aaReq).identity.mentioned, true);
  assert.deepEqual(data(aaReq).identity.mentions, ['aa', 'bb']);

  // 4) Advance past 90s while bb is still sleeping (< 180s sleep) -> bb's 2nd-@mention input must NOT expire!
  f.wait(100);
  f.reply.push(() => tool('declineReply', {}));
  assert.equal(await f.pulse(), 'silent'); // wakes cc from aa's sendChat mentions:['bb','cc']
  assert.equal(f.one("SELECT status FROM town_inputs WHERE seq=? AND persona='bb'", pubMsg.seq).status, 'pending');
  const histAfterAa = await f.call('history', { room: 'public', before: 0 });
  const aaSent = histAfterAa.messages.find(m => m.sender === 'aa');
  assert.ok(aaSent);
  assert.equal(aaSent.mention, 'bb');
  assert.deepEqual(aaSent.mentions, ['bb', 'cc']);
  assert.equal(f.one("SELECT status FROM town_inputs WHERE seq=? AND persona='bb'", aaSent.seq).status, 'pending');

  // 5) Advance past sleep duration (PREPARE 30s + 180s = 210s; 10 + 100 + 110 = 220s) -> bb wakes and receives pending @mention
  f.wait(110);
  f.reply.push(() => tool('declineReply', {}));
  assert.equal(await f.pulse(), 'silent');
  const bbReq = f.requests.slice(reqsAfterDm).find(r => data(r).identity?.displayName === 'bb');
  assert.ok(bbReq);
  assert.equal(data(bbReq).identity.mentioned, true);
  assert.deepEqual(data(bbReq).identity.mentions, ['aa', 'bb']);

  // 6) Verify unmentioned bystander dd gets 0 town_inputs & 0 model calls on multi-@ post
  await f.add('dd');
  await f.send('message', { room: 'public', text: '再点名两位', mention: 'aa', mentions: ['aa', 'bb'] });
  assert.equal(f.one("SELECT count(*) n FROM town_inputs WHERE persona='dd'").n, 0);
  const ddReqsBefore = f.requests.length;
  f.wait(20);
  f.reply.push(() => tool('declineReply', {}));
  await f.pulse();
  assert.equal(f.requests.slice(ddReqsBefore).some(r => data(r).identity?.displayName === 'dd'), false);

  // 7) Legacy mentions=NULL row compatibility in history & export
  const clockNow = f.one('SELECT tick FROM world_clock').tick;
  f.db.prepare(`INSERT INTO town_messages(room,at,sender,text,mention,mentions,receipt) VALUES('public',?,NULL,'存量单@消息','cc',NULL,?)`)
    .run(clockNow + 10, randomUUID());
  const pubHist = await f.call('history', { room: 'public', before: 0 });
  const legacyMsg = pubHist.messages.find(m => m.text === '存量单@消息');
  assert.equal(legacyMsg.mention, 'cc');
  assert.deepEqual(legacyMsg.mentions, ['cc']);

  const exported = await f.call('export', { version: (await f.state()).version });
  const expMulti = exported.messages.find(m => m.text === '两位早安呀');
  const expLegacy = exported.messages.find(m => m.text === '存量单@消息');
  assert.deepEqual(expMulti.mentions, ['aa', 'bb']);
  assert.deepEqual(expLegacy.mentions, ['cc']);
});

test('EO-04 · growth-unlock 与 growth-edit 的 viewer 权限、同源/JSON 门禁、超时与重启失效验证', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ema-town-eo04-'));
  const file = join(dir, 'town.sqlite');
  let ms = Date.UTC(2026, 11, 22, 8, 0, 0);
  let allowed = true;
  const open = (viewer = 'owner') => openTown({
    budgetMode: 'enforced', sdk, file, projectId: 'eo04-town', world, card,
    clock: () => ms, automatic: false, authorized: () => allowed, viewer,
    async generate() { return { inputUnits: 100, outputUnits: 10, value: [sdk.assistantText('ok')] }; },
  });
  let ownerApi = open('owner');
  t.after(async () => { await ownerApi.close(); rmSync(dir, { recursive: true, force: true }); });

  const callOwner = async (op, body, expected = 200, headers = { 'content-type': 'application/json' }) => {
    const res = await ownerApi.handle({ method: body ? 'POST' : 'GET', path: '/town/' + op, headers, body });
    assert.equal(res.status, expected, `${op}: ${res.body?.error}`);
    return res.body;
  };

  await callOwner('create', { ...create('aa'), version: (await callOwner('state')).version, requestId: randomUUID() });
  const stInit = await callOwner('state');
  assert.equal(stInit.growthEditExpiresAt, 0);
  assert.equal(Object.hasOwn(stInit, 'growthEditServerNow'), false);

  // Cross-site & wrong content-type rejected with 403
  await callOwner('growth-unlock', { version: (await callOwner('state')).version, requestId: randomUUID() }, 403, {
    'content-type': 'application/json', 'sec-fetch-site': 'cross-site',
  });
  await callOwner('growth-unlock', { version: (await callOwner('state')).version, requestId: randomUUID() }, 403, {
    'content-type': 'text/plain',
  });

  // Un-unlocked growth-edit rejected with 403
  await callOwner('growth-edit', {
    version: (await callOwner('state')).version, requestId: randomUUID(),
    personaId: 'aa', targetKind: 'persona_identity', editRef: 'any', name: '新名', address: '伙伴',
  }, 403);

  // Owner unlocks for 300_000 ms
  const ver = (await callOwner('state')).version;
  const unlocked = await callOwner('growth-unlock', { version: ver, requestId: randomUUID() });
  assert.equal(unlocked.unlocked, true);
  assert.equal(unlocked.expiresAt, ms + 300_000);
  const stAfterUnlock = await callOwner('state');
  assert.equal(stAfterUnlock.growthEditExpiresAt, ms + 300_000);
  assert.equal(stAfterUnlock.growthEditServerNow, ms);
  {
    const ro = new DatabaseSync(file, { readOnly: true });
    try {
      const hostBefore = ro.prepare('SELECT host_ms FROM ema_store').get().host_ms;
      assert.equal(hostBefore, ms);
      ms += 5_000;
      const stAdvanced = await callOwner('state');
      assert.equal(stAdvanced.growthEditExpiresAt, hostBefore + 300_000);
      assert.equal(stAdvanced.growthEditServerNow, ms);
      assert.equal(ro.prepare('SELECT host_ms FROM ema_store').get().host_ms, hostBefore);
    } finally {
      ro.close();
    }
  }
  const gProfile = await callOwner('growth', { id: 'aa', tab: 'profile', before: 0, version: (await callOwner('state')).growthVersion });
  const editRef = gProfile.items.find(i => i.editTarget?.kind === 'persona_identity').editTarget.editRef;

  // Non-owner viewers (member / guest / ops) cannot see growthEditExpiresAt or call growth-unlock / growth-edit
  await ownerApi.close();
  for (const viewer of ['member', 'guest', 'ops']) {
    const nonOwner = open(viewer);
    const st = await nonOwner.handle({ method: 'GET', path: '/town/state', headers: {} });
    assert.equal(st.status, 200);
    assert.equal(Object.hasOwn(st.body, 'growthEditExpiresAt'), false);
    assert.equal(Object.hasOwn(st.body, 'growthEditServerNow'), false);
    const rUnlock = await nonOwner.handle({
      method: 'POST', path: '/town/growth-unlock', headers: { 'content-type': 'application/json' },
      body: { version: ver, requestId: randomUUID() },
    });
    assert.equal(rUnlock.status, 403);
    const rEdit = await nonOwner.handle({
      method: 'POST', path: '/town/growth-edit', headers: { 'content-type': 'application/json' },
      body: { version: ver, requestId: randomUUID(), personaId: 'aa', targetKind: 'persona_identity', editRef, name: 'hack', address: 'hack' },
    });
    assert.equal(rEdit.status, 403);
    await nonOwner.close();
  }

  // Reopen owner after restart: unlock state is automatically reset (0) and old editRef cannot edit
  ownerApi = open('owner');
  assert.equal((await callOwner('state')).growthEditExpiresAt, 0);
  await callOwner('growth-edit', {
    version: (await callOwner('state')).version, requestId: randomUUID(),
    personaId: 'aa', targetKind: 'persona_identity', editRef, name: '重启后', address: '伙伴',
  }, 403);

  // Unlock again, verify edit succeeds, then advance clock by 300_000ms and verify 403
  const u2 = await callOwner('growth-unlock', { version: (await callOwner('state')).version, requestId: randomUUID() });
  const g2 = await callOwner('growth', { id: 'aa', tab: 'profile', before: 0, version: (await callOwner('state')).growthVersion });
  const ref2 = g2.items.find(i => i.editTarget?.kind === 'persona_identity').editTarget.editRef;
  const edited = await callOwner('growth-edit', {
    version: (await callOwner('state')).version, requestId: randomUUID(),
    personaId: 'aa', targetKind: 'persona_identity', editRef: ref2, name: '小星改', address: '挚友',
  });
  assert.equal(edited.edited, true);
  assert.equal(edited.people[0].name, '小星改');

  ms = u2.expiresAt;
  const stExp = await callOwner('state');
  assert.equal(stExp.growthEditExpiresAt, 0);
  assert.equal(Object.hasOwn(stExp, 'growthEditServerNow'), false);
  await callOwner('growth-edit', {
    version: (await callOwner('state')).version, requestId: randomUUID(),
    personaId: 'aa', targetKind: 'persona_identity', editRef: ref2, name: '超时', address: '挚友',
  }, 403);
});
