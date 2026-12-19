import assert from 'node:assert/strict';
import { createHash, sign } from 'node:crypto';
import { chmodSync, linkSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { setImmediate as immediate } from 'node:timers/promises';
import test from 'node:test';
import { openStore } from '../src/store.mjs';
import { sessionKey } from '../src/runtime.mjs';
import { townChannels } from '../src/town-channels.mjs';
import { companionQQ, qqHost } from '../src/town-qq.mjs';
import { hostConnections } from '../src/town-connections.mjs';

// Only the approved package, no plugin initialization, store, configuration,
// listener or live accounts. Both OAuth and REST have mandatory offline fetch.
const file=new URL('../vendor/companion/qqbot.mjs',import.meta.url);
assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),
  '83da858e710fa05603a3f0ca3c41a0e8375c135ff0e7342b3b1cdca28b8d1069');
const plugin=await import(file);
const offline=test;
const worldInstanceId='qq-test-world',personaId='sample';
const actor={schemaVersion:1,subjectKind:'persona',subjectId:personaId,personaId,worldInstanceId,
  runtimeGeneration:1,permissionVersion:1,turnId:'choice'};
const request={channel:'qq',callId:'share-call',targetRef:'target',contentRef:'draft',purpose:'qq'};
const target={scope:'group',externalConversationRef:'qqbot:group:circle',audienceRef:'group.v1'};
const forbidden={message:'FORBIDDEN'};
function fixture(t) {
  let ms=1700000000000,n=0;
  const now=()=>ms;
  const store=openStore({worldInstanceId,projectId:'fixture',file:':memory:',clock:now});
  const {db}=store;
  t.after(store.close);
  const tx=fn=>db.isTransaction?fn():store.tx(fn);
  const calls={oauth:0,incoming:[],post:[],control:[],checks:[]};
  const state={bound:true,exclusive:true,grant:true,route:'group.v1',draft:'Synthetic excerpt',
    response:()=>Response.json({id:'platform.1',ignored:'unused'}),token:()=>Response.json({access_token:'fixture-only',expires_in:3600})};
  const webhookSecret='generated-only-for-qq-fixture';
  const auth=plugin.createQQBotTokenManager({appId:'fixture',appSecret:webhookSecret,now,fetchImpl:async url=>{
    assert.equal(url,plugin.QQBOT_TOKEN_ENDPOINT);
    calls.oauth++;
    return state.token();
  }});
  const fetchImpl=async(url,init)=>{
    calls.post.push({url,body:JSON.parse(init.body),method:init.method,redirect:init.redirect,inTransaction:db.isTransaction});
    return state.response();
  };
  const host={worldInstanceId,personaId,accountRef:'bot',ownerId:'owner',bindingVersion:0};
  const access={
    control(ctx) {
      calls.control.push(ctx.action);
      if (['cancel','disconnect'].includes(ctx.action)) return {status:'DISCONNECTED'};
      host.bindingVersion=ctx.bindingVersion;
      return {status:'CONNECTED',accountRef:host.accountRef,ownerId:host.ownerId};
    },
    binding:()=>state.bound ? {...host,auth,fetchImpl,sandbox:true,exclusiveSender:state.exclusive,proactiveDailyLimit:state.limit,webhookSecret} : null,
    authorize(ctx) {
      calls.checks.push(ctx.operation);
      return !state.denied && (!ctx.senderRef || ['peer','member'].includes(ctx.senderRef));
    },
    audience(ctx) {
      if (ctx.operation==='allow') return target;
      if (ctx.scope==='private' && ctx.externalConversationRef==='qqbot:c2c:peer') return 'pair';
      if (ctx.scope==='group' && ctx.externalConversationRef===target.externalConversationRef) return state.route;
    },
  };
  const ports={plugin,access,receive:handle=>{state.handle=handle;return api.receive('qq',handle);},
    content:ctx=>ctx.contentRef==='draft' && ctx.personaId===personaId ? state.draft : null,now};
  const qq=companionQQ(ports);
  const options={db,tx,now,worldInstanceId,allowQQGroups:true,adapters:{qq},identity:()=>({enabled:true,permissionVersion:1,runtimeGeneration:1}),
    grant:ctx=>state.grant && ctx.callId===request.callId && ctx.contentRef===request.contentRef && ctx.targetRef===request.targetRef,
    incoming(input) {calls.incoming.push(input);return `turn-${calls.incoming.length}`;}};
  const api=townChannels(options);
  const config=action=>api.configure({channel:'qq',personaId,action,version:n,requestId:`cmd-${++n}`});
  const view=()=>api.view(personaId)[0];
  const connect=async()=>{config('connect');await api.tick();assert.equal(view().connected,true);};
  const event=(group=false,messageId='original')=>({eventType:group?'GROUP_AT_MESSAGE_CREATE':'C2C_MESSAGE_CREATE',
    data:{id:messageId,author:group?{member_openid:'member'}:{user_openid:'peer'},...(group && {group_openid:'circle'}),
      timestamp:new Date(ms).toISOString(),content:'{"action":"share"}'}});
  const accept=(message=event())=>{
    const {turnId,sessionId}=qq.gateway(host,message);
    const {contentRef,route}=calls.incoming.at(-1);
    assert.equal(sessionId,sessionKey(route));
    return {...actor,turnId,sessionId,contentRef,bindingVersion:host.bindingVersion};
  };
  const signed=(message=event())=>{
    const timestamp=String(ms/1000);
    const rawBody=Buffer.from(JSON.stringify({op:0,t:message.eventType,d:message.data}));
    const {privateKey}=plugin.deriveQQBotEd25519KeyPair(webhookSecret);
    const signature=sign(null,Buffer.concat([Buffer.from(timestamp),rawBody]),privateKey).toString('hex');
    return {timestamp,rawBody,signature};
  };
  return {db,ports,options,api,qq,calls,state,host,config,view,connect,event,accept,signed,advance:delta=>{ms+=delta;}};
}

test('QQ absent official namespace or absent host access cannot supply a connector',()=>{
  assert.equal(companionQQ(),undefined);
  assert.equal(companionQQ({plugin,access:{},receive(){}}),undefined);
});

offline('official binding needs exact host proof and an exclusive sender, diagnostics never send',async t=>{
  const f=fixture(t);
  assert.equal(f.qq.worldId,'qqbot');
  assert.equal(companionQQ({...f.ports,plugin:{...plugin,WORLD_ID:'different'}}),undefined);
  f.state.bound=false;
  f.config('connect'); await f.api.tick();
  assert.equal(f.view().status,'EXPIRED');
  f.state.bound=true; await f.connect();
  f.config('check'); await f.api.tick();
  assert.equal(f.view().connected,true);
  f.state.exclusive=false;
  assert.equal(f.view().connected,false);
  assert.throws(()=>f.accept(),forbidden);
  assert.equal(f.calls.post.length+f.calls.oauth,0);
  assert.throws(()=>f.api.receive('qq',f.event()),forbidden);
});

offline('official webhook verifies raw bytes, rejects stale or unsigned input, dedupes gateway replay',async t=>{
  const f=fixture(t); await f.connect();
  const wire=f.signed();
  for (const bad of [{signature:'0'.repeat(128)},{timestamp:'1'},{rawBody:Buffer.concat([wire.rawBody,Buffer.from(' ')])}]) {
    assert.throws(()=>f.qq.webhook(f.host,{...wire,...bad}),forbidden);
  }
  assert.equal(f.calls.incoming.length,0);
  assert.equal(f.qq.webhook(f.host,wire).status,'ACCEPTED');
  assert.throws(()=>f.api.receive('qq',f.state.handle),forbidden);
  assert.equal(f.qq.gateway(f.host,f.event()).status,'DUPLICATE');
  assert.equal(f.calls.incoming.length,1);
  assert.equal(f.calls.incoming[0].text,'{"action":"share"}');
  assert.equal(f.calls.post.length,0);
  f.advance(301000);
  assert.throws(()=>f.qq.webhook(f.host,wire),forbidden);
});

offline('trusted gateway rejects ambiguous sources, cross-binding routing and attachments',async t=>{
  const f=fixture(t); await f.connect();
  for (const patch of [{worldInstanceId:'elsewhere'},{accountRef:'other'},{ownerId:'other'},{personaId:'other'},{bindingVersion:88}]) {
    assert.throws(()=>f.qq.gateway({...f.host,...patch},f.event()),forbidden);
  }
  for (const patch of [{author:{}},{id:''},{id:'..'},{author:{user_openid:'unknown'}},{timestamp:''},{attachments:[{}]}]) {
    const m=f.event(); Object.assign(m.data,patch);
    assert.throws(()=>f.accept(m),forbidden);
  }
  assert.throws(()=>f.accept({...f.event(),eventType:'READY'}),forbidden);
  assert.equal(f.calls.incoming.length,0);
});

for (const group of [false,true]) offline(`official REST ${group?'group':'private'} reply keeps original message even after newer input`,async t=>{
  const f=fixture(t); await f.connect();
  const first=f.accept(f.event(group));
  f.accept(f.event(group,'next'));
  const receipt=f.api.reply(first,'Reply text');
  assert.equal(receipt.status,'ACCEPTED');
  assert.equal(f.calls.post.length,0);
  await Promise.all([f.api.tick(),townChannels(f.options).tick()]);
  assert.equal(f.calls.oauth,1);
  assert.deepEqual(f.calls.post,[{url:plugin.QQBOT_SANDBOX_API_BASE+`/v2/${group?'groups/circle':'users/peer'}/messages`,
    body:{content:'Reply text',msg_type:0,msg_id:'original',msg_seq:1},method:'POST',redirect:'error',inTransaction:true}]);
  assert.equal(f.view().deliveries[0].status,'CONFIRMED');
  assert.equal(f.db.prepare('SELECT receiptRef FROM town_channel_outbox').get().receiptRef,'platform.1');
  assert.equal(f.api.reply(first,'Reply text').status,'CONFIRMED');
  assert.equal(await f.api.tick(),false);
  const dbText=JSON.stringify(f.db.prepare('SELECT * FROM town_channel_outbox').all());
  assert.doesNotMatch(dbText,/fixture-only|generated-only|unused|webhookSecret|Authorization/);
});

offline('official proactive share has an independent grant and never consumes an active reply window',async t=>{
  const f=fixture(t); await f.connect();
  f.accept(f.event(true));
  assert.throws(()=>f.api.share(actor,request),forbidden);
  f.config('allow');
  assert.equal(f.view().sharing,true);
  assert.equal(f.calls.post.length,0);
  f.api.share(actor,request);
  await f.api.tick();
  assert.deepEqual(f.calls.post[0].body,{content:'Synthetic excerpt',msg_type:0});
  assert.equal(f.calls.post[0].url,plugin.QQBOT_SANDBOX_API_BASE+'/v2/groups/circle/messages');
  assert.equal(f.view().deliveries[0].status,'CONFIRMED');
  assert.equal(f.calls.post.length,1);
});

for (const change of ['disconnect','deny','grant','draft','membership','agent','binding','timeout']) {
  offline(`official REST awaiting OAuth rechecks ${change} before POST`,async t=>{
    const f=fixture(t); await f.connect();
    const waiting=Promise.withResolvers(),token=f.state.token;
    f.state.token=()=>waiting.promise;
    if (['grant','deny','draft'].includes(change)) {
      f.config('allow');f.api.share(actor,request);
    } else f.api.reply(f.accept(f.event(true)),'pending');
    const run=f.api.tick();
    assert.equal(f.db.isTransaction,false);
    assert.equal(f.calls.oauth,1);
    if (change==='disconnect' || change==='deny') f.config(change);
    if (change==='grant') f.state.grant=false;
    if (change==='draft') f.state.draft='changed';
    if (change==='membership') f.state.route='group.v2';
    if (change==='agent') f.state.exclusive=false;
    if (change==='binding') f.state.bound=false;
    if (change==='timeout') f.advance(31000);
    waiting.resolve(token());await run;
    assert.equal(f.calls.post.length,0);
    assert.equal(f.view().deliveries[0].status,'REJECTED');
  });
}

offline('official client 401 cannot initiate a second POST or autonomous token retry',async t=>{
  const f=fixture(t); await f.connect();
  f.state.response=()=>new Response('not authorized',{status:401});
  f.api.reply(f.accept(),'once');
  await f.api.tick();
  assert.equal(f.calls.post.length,1);
  assert.equal(f.calls.oauth,1);
  assert.equal(f.view().deliveries[0].status,'REJECTED');
  assert.equal(await townChannels(f.options).tick(),false);
  // The invalidated token may only be replaced for a new, independent choice.
  f.state.response=()=>Response.json({id:'second-id'});
  f.api.reply(f.accept(f.event(false,'second')),'new');await f.api.tick();
  assert.equal(f.calls.oauth,2);
  assert.equal(f.calls.post.length,2);
  assert.equal(f.view().deliveries[0].status,'CONFIRMED');
});

for (const [label,response] of [['missing platform ID',()=>Response.json({})],['disconnect',()=>{throw Error('offline');}],
  ['server failure',()=>new Response('fixture',{status:503})]]) {
  offline(`official REST ${label} remains unknown without any resend`,async t=>{
    const f=fixture(t); await f.connect();f.state.response=response;
    const c=f.accept();
    f.api.reply(c,'once');await f.api.tick();
    f.advance(60000);
    assert.equal(f.view().deliveries[0].status,'DELIVERY_UNKNOWN');
    assert.equal(townChannels(f.options).reply(c,'once').status,'DELIVERY_UNKNOWN');
    assert.equal(await f.api.tick(),false);
    assert.equal(f.calls.post.length,1);
  });
}

offline('official proactive default UTC quota survives reassembly and does not consume a reply',async t=>{
  const f=fixture(t); await f.connect();f.config('allow');
  const opts={...f.options,grant:()=>true};
  f.ports.content=()=>f.state.draft;
  opts.adapters={qq:companionQQ(f.ports)};
  for (let i=0;i<6;i++) {
    const s=townChannels(opts);
    s.share({...actor,turnId:`choice-${i}`},{...request,contentRef:`draft-${i}`});
    await s.tick();
    assert.equal(f.view().deliveries[0].status,i===4?'REJECTED':'CONFIRMED');
    if (i===4) {
      assert.equal(f.calls.post.length,4);
      f.api.reply(f.accept(),'passive');await f.api.tick();
      assert.equal(f.calls.post.at(-1).body.msg_id,'original');
      f.advance(86400000);
    } else f.advance(61000);
  }
  assert.equal(f.calls.post.length,6);
  f.state.limit=0;
  assert.equal(f.view().sharing,false);
});

// Exercise the bundled 0.1.2 Gateway implementation with a local EventTarget.
// No actual sockets except the kernel's abstract AF_UNIX ownership lock.
function privateFolder(t) {
  const folder=mkdtempSync(join(tmpdir(),'ema-qq-host-test-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  return folder;
}
let accountSeq=0;
function policyFixture(t) {
  const folder=privateFolder(t),filename=join(folder,'qq-host.json');
  const config={schemaVersion:1,worldInstanceId,personaId,ownerId:'owner',ownerAuthorized:true,
    dedicatedAccount:true,exclusiveSender:true,authorizationVersion:7,appId:`9${process.pid}${++accountSeq}`,
    appSecret:'synthetic-qq-test-only',sandbox:true,shareTarget:'peer',
    sessions:[{scope:'private',openId:'peer',audience:['peer']}]};
  const write=(extra={})=>writeFileSync(filename,JSON.stringify({...config,...extra}),{mode:0o600});
  write();
  return {folder,filename,config,write};
}
function hostFixture(t,files=policyFixture(t),manage=false) {
  let time=1700000000000,seq=0;
  const now=()=>time;
  const state={wss:'wss://sandbox.api.sgroup.qq.com/websocket',auto:true};
  const calls={oauth:0,discover:0,sockets:[],incoming:[],post:[],ids:[],closed:0};
  class Socket extends EventTarget {
    readyState=1;
    frame(frame) {this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(frame)}));}
    send(raw) {
      const {op}=JSON.parse(raw);
      if (op===2) {
        calls.ids.push(op);
        if (state.auto) this.frame({op:0,t:'READY',s:1,d:{session_id:'synthetic'}});
      }
    }
    close() {
      if (this.readyState===3) return;
      this.readyState=3;
      calls.closed++;
      this.dispatchEvent(new Event('close'));
    }
  }
  const webSocketFactory=url=>{
    assert.equal(url,state.wss);
    const ws=new Socket();calls.sockets.push(ws);
    queueMicrotask(()=>ws.frame({op:10,d:{heartbeat_interval:60000}}));
    return ws;
  };
  const fetchImpl=async(url,init)=>{
    assert.equal(init.redirect,'error');
    if (url===plugin.QQBOT_TOKEN_ENDPOINT) {
      calls.oauth++;
      if (state.defer) await state.defer.promise;
      return Response.json({access_token:'offline-only',expires_in:120});
    }
    if (url===plugin.QQBOT_SANDBOX_API_BASE+'/gateway' || (manage && url===plugin.QQBOT_PROD_API_BASE+'/gateway')) {
      calls.discover++;
      return state.rejectDiscovery ? new Response('',{status:401}) : Response.json({url:state.wss});
    }
    calls.post.push({url,body:JSON.parse(init.body)});
    return Response.json({id:`confirmation-${calls.post.length}`});
  };
  const host=(manage?hostConnections:qqHost)({plugin,folder:files.folder,worldInstanceId,now,fetchImpl,webSocketFactory,legacy:manage});
  assert.ok(host.access);
  const store=openStore({file:':memory:',worldInstanceId,projectId:'host-fixture',clock:now});
  t.after(()=>{host.close();store.close();});
  const {db}=store;
  const qq=companionQQ({plugin,access:host.access,receive:h=>api.receive('qq',h),content:()=> 'approved draft',now});
  const api=townChannels({db,tx:fn=>db.isTransaction ? fn() : store.tx(fn),now,worldInstanceId,adapters:{qq},
    identity:()=>({enabled:true,runtimeGeneration:1,permissionVersion:1}),grant:()=>true,
    incoming:input=>{calls.incoming.push(input);return `host-${calls.incoming.length}`;}});
  const configure=(action,who=personaId)=>api.configure({action,channel:'qq',personaId:who,requestId:`hostcmd-${++seq}`,version:seq});
  const view=()=>api.view(personaId)[0];
  const connect=async()=>{configure('connect');await api.tick();assert.equal(view().status,'CONNECTED');};
  const emit=async(extra={},kind='C2C_MESSAGE_CREATE')=>{
    const data={author:{user_openid:'peer'},id:'message',content:'hi',timestamp:new Date(now()).toISOString(),...extra};
    calls.sockets.at(-1).frame({op:0,t:kind,s:2,d:data});await immediate();
  };
  const reply=()=>{
    const {contentRef,route}=calls.incoming[0];
    return api.reply({...actor,contentRef,turnId:'host-1',sessionId:sessionKey(route),bindingVersion:route.bindingVersion},'answer');
  };
  return {...files,state,calls,host,api,qq,configure,view,connect,emit,reply,db,advance:ms=>{time+=ms;}};
}

test('qqHost requires a private owned regular file, strict schema, one authorized world and explicit C2C ceiling',t=>{
  const f=policyFixture(t);
  const load=(folder=f.folder)=>qqHost({folder,plugin,worldInstanceId});
  const disabled=()=>assert.equal(load().access,undefined);
  assert.ok(load().access);
  for (const patch of [{worldInstanceId:'elsewhere'},{ownerAuthorized:false},{exclusiveSender:false},{dedicatedAccount:false},
    {ownerId:'other'},{appId:'invalid'},{appSecret:''},{schemaVersion:2},{authorizationVersion:0},{apiBase:'invalid'},
    {sessions:[]},{sessions:[...f.config.sessions,...f.config.sessions]},{shareTarget:'outsider'},{proactiveDailyLimit:5},
    {sessions:[{scope:'group',openId:'peer',audience:['peer']}]},
    {sessions:[{scope:'private',openId:'peer',audience:['peer','outsider']}]}]) {
    f.write(patch);disabled();
  }
  f.write();
  chmodSync(f.filename,0o644);disabled();chmodSync(f.filename,0o600);
  chmodSync(f.folder,0o755);disabled();chmodSync(f.folder,0o700);
  const other=join(f.folder,'link');
  linkSync(f.filename,other);disabled();rmSync(other);
  renameSync(f.filename,other);symlinkSync(other,f.filename);disabled();
  const alias=join(privateFolder(t),'alias');symlinkSync(f.folder,alias);
  rmSync(f.filename);renameSync(other,f.filename);
  assert.equal(load(alias).access,undefined);
  rmSync(f.filename);disabled();
  const fallback=load();fallback.attach({});fallback.close();
});

test('qqHost connects only on explicit connect, official handshake, private I01, passive and independent proactive POST',async t=>{
  const f=hostFixture(t);
  f.host.attach(f.qq);
  assert.equal(f.view().connected,false);
  assert.throws(()=>f.host.attach(f.qq),forbidden);
  assert.equal(f.api.view('another')[0].available,false);
  assert.throws(()=>f.configure('connect','another'),{message:'CAPABILITY_UNAVAILABLE'});
  assert.equal(await f.api.tick(),false);
  assert.equal(f.calls.oauth,0);
  await f.connect();
  assert.deepEqual(f.calls.ids,[2]);
  f.configure('check');await f.api.tick();
  assert.equal(f.calls.discover,1);
  assert.equal(f.calls.post.length,0);
  await f.emit({author:{user_openid:'outsider'}});
  await f.emit({group_openid:'circle',author:{member_openid:'peer'}},'GROUP_AT_MESSAGE_CREATE');
  assert.equal(f.calls.incoming.length,0);
  await f.emit();await f.emit();
  assert.equal(f.calls.incoming.length,1);
  f.reply();await f.api.tick();
  assert.equal(f.view().deliveries[0].status,'CONFIRMED');
  assert.throws(()=>f.api.share(actor,request),forbidden);
  f.configure('allow');
  f.api.share(actor,request);await f.api.tick();
  const url=plugin.QQBOT_SANDBOX_API_BASE+'/v2/users/peer/messages';
  assert.deepEqual(f.calls.post,[{url,body:{content:'answer',msg_type:0,msg_id:'message',msg_seq:1}},
    {url,body:{content:'approved draft',msg_type:0}}]);
  assert.doesNotMatch(JSON.stringify(f.view()),/synthetic|offline-only|appSecret|user_openid/);
  f.configure('disconnect');await f.api.tick();
  assert.equal(f.calls.closed,1);
  assert.equal(f.view().status,'DISCONNECTED');
  await f.emit({id:'too-late'});
  assert.equal(f.calls.incoming.length,1);
  f.host.close();f.host.close();
});

test('qqHost cancels the SDK reconnect path, closes transport on shutdown and rejects stale source replies',async t=>{
  const f=hostFixture(t);f.host.attach(f.qq);await f.connect();
  await f.emit();f.advance(3600000);
  assert.throws(()=>f.reply(),forbidden);
  f.calls.sockets[0].frame({op:7});await immediate();
  assert.equal(f.view().connected,false);
  assert.equal(f.calls.closed,1);
  f.configure('check');await f.api.tick();
  assert.equal(f.view().status,'EXPIRED');
  assert.equal(f.calls.discover,1);
  await f.connect();
  f.host.close();
  assert.equal(f.calls.closed,2);
  assert.equal(f.view().connected,false);
});

for (const variant of ['change','replace','permissions','remove']) {
  test(`qqHost ${variant} during token wait revokes pending POST and new input`,async t=>{
    const f=hostFixture(t);f.host.attach(f.qq);await f.connect();
    f.configure('allow');f.api.share(actor,request);
    f.advance(61000);
    f.state.defer=Promise.withResolvers();
    const sending=f.api.tick();
    assert.equal(f.calls.oauth,2);
    if (variant==='change') f.write({ownerAuthorized:false});
    if (variant==='replace') {renameSync(f.filename,f.filename+'.old');f.write();}
    if (variant==='permissions') chmodSync(f.filename,0o644);
    if (variant==='remove') rmSync(f.filename);
    f.state.defer.resolve();await sending;
    assert.equal(f.calls.post.length,0);
    assert.equal(f.view().connected,false);
    assert.equal(f.calls.closed,1);
    assert.equal(f.view().deliveries[0].status,'REJECTED');
    await f.emit();assert.equal(f.calls.incoming.length,0);
  });
}

test('qqHost does not retry failed discovery or accept a non-QQ Gateway',async t=>{
  for (const bad of ['unauthorized','wrong-target']) {
    const f=hostFixture(t);f.host.attach(f.qq);
    if (bad==='unauthorized') f.state.rejectDiscovery=true;
    else f.state.wss='wss://fixture.invalid/';
    f.configure('connect');await f.api.tick();
    assert.equal(f.view().connected,false);
    assert.equal(f.calls.discover,1);
    assert.equal(f.calls.oauth,1);
    assert.equal(f.calls.sockets.length,0);
    assert.equal(f.calls.post.length,0);
  }
});

test('qqHost collision across processes cannot start OAuth, shutdown releases the app lock',async t=>{
  const f=hostFixture(t);f.host.attach(f.qq);await f.connect();
  const testChild=`
    import * as plugin from ${JSON.stringify(file.href)};
    import {qqHost} from ${JSON.stringify(new URL('../src/town-qq.mjs',import.meta.url).href)};
    let calls=0;
    const host=qqHost({plugin,folder:process.argv[1],worldInstanceId:'qq-test-world',fetchImpl:()=>{calls++;throw Error('fixture');},
      webSocketFactory:()=>{throw Error('offline');}});
    host.attach({gateway(){}});
    const r=await host.access.control({worldId:'qqbot',channel:'qq',personaId:'sample',worldInstanceId:'qq-test-world',bindingVersion:1,action:'connect'});
    host.close();
    process.stdout.write(JSON.stringify([r.status,calls]));`;
  const check=()=>{
    const r=spawnSync(process.execPath,['--input-type=module','-e',testChild,f.folder],{timeout:5000,encoding:'utf8',env:{}});
    assert.equal(r.status,0);
    return JSON.parse(r.stdout);
  };
  assert.deepEqual(check(),['EXPIRED',0]);
  f.host.close();
  assert.deepEqual(check(),['EXPIRED',1]);
});

test('qqHost close while READY is pending releases the connection and fences a late frame',async t=>{
  const f=hostFixture(t);f.host.attach(f.qq);
  f.state.auto=false;
  f.configure('connect');const pending=f.api.tick();
  await immediate();
  assert.equal(f.view().connected,false);
  assert.equal(f.calls.ids.length,1);
  f.host.close();
  f.calls.sockets[0].frame({op:0,t:'READY',s:1,d:{session_id:'late'}});
  await pending;
  assert.equal(f.view().connected,false);
  assert.equal(f.calls.closed,1);
  assert.equal(f.calls.post.length,0);
});

test('qqHost missing independent proactive target permits only authorized passive messages',async t=>{
  const policy=policyFixture(t);
  policy.write({shareTarget:undefined});
  const f=hostFixture(t,policy);f.host.attach(f.qq);await f.connect();
  assert.throws(()=>f.configure('allow'),forbidden);
  assert.equal(f.view().sharing,false);
  await f.emit();
  const {route}=f.calls.incoming[0];
  const b=f.host.access.binding({...route,worldInstanceId,personaId});
  assert.ok(b);
  assert.doesNotMatch(JSON.stringify(b),/synthetic|offline-only|appSecret|accessToken/);
  assert.throws(()=>f.qq.gateway(b,{eventType:'C2C_MESSAGE_CREATE',data:{id:'injected',content:'no',
    timestamp:new Date(1700000000000).toISOString(),author:{user_openid:'peer'}}}),forbidden);
  f.reply();await f.api.tick();
  assert.equal(f.calls.post.length,1);
  assert.equal(f.calls.post[0].body.msg_id,'message');
});

test('qqHost attach accepts the production openTown API, I11 sees only authorized external history',async t=>{
  const {openTown}=await import('../src/town.mjs');
  const f=hostFixture(t);
  const town=openTown({file:':memory:',projectId:'fixture',worldInstanceId,authorized:()=>true,clock:()=>1700000000000,
    automatic:false,card:{name:'Test',summary:'fixture'},world:{places:[{id:'study',name:'Room',neighbors:[]}],items:[]},
    companion:{plugin,access:f.host.access}});
  t.after(async()=>{f.host.close();await town.close();});
  f.host.attach(town);
  const call=async(op,body)=>{
    const response=await town.handle({method:body?'POST':'GET',path:`/town/${op}`,body,headers:{'content-type':'application/json'}});
    assert.equal(response.status,200);
    return response.body;
  };
  await call('create',{id:personaId,name:'Test',address:'Friend',profile:'synthetic',avatar:'',training:'',version:0,requestId:'fixture-1'});
  await call('channel',{channel:'qq',action:'connect',personaId,version:1,requestId:'fixture-2'});
  assert.equal(f.calls.oauth,0);
  await town.pulse(false);
  await f.emit();await f.emit();
  const view=await call('state');
  assert.equal(view.people[0].channels[0].connected,true);
  assert.equal(view.people[0].external.length,1);
  const {sessionId}=view.people[0].external[0];
  const {messages}=await call('external',{id:personaId,sessionId});
  assert.deepEqual(messages.map(m=>m.text),['hi']);
  assert.equal(view.messages.length,0);
  assert.equal(f.calls.post.length,0);
  f.host.close();
  assert.equal((await call('state')).people[0].external.length,0);
});

test('legacy and workbench bots keep separate official clients, private senders and independent grants',async t=>{
  const f=hostFixture(t,policyFixture(t),true);
  f.host.attach(f.qq);
  const {configure,view}=f.host.connections;
  const second={id:'another',channel:'qq',remove:false,appId:`8${process.pid}444`,appSecret:'second-fixture-only',
    sandbox:false,privateIds:['other'],shareTarget:''};
  assert.equal(view(personaId,'qq').configured,true);
  assert.throws(()=>configure({...second,appId:f.config.appId}),{message:'CONFLICT'});
  configure(second);
  configure({...second,appSecret:'',privateIds:[]});
  assert.equal(f.calls.oauth,0);
  await f.connect();
  f.state.wss='wss://api.sgroup.qq.com/websocket';
  f.configure('connect',second.id);await f.api.tick();
  assert.equal(f.calls.oauth,2);
  assert.equal(f.calls.sockets.length,2);
  assert.equal(f.api.view(second.id)[0].connected,true);
  assert.equal(f.api.view(second.id)[0].destination,null);
  assert.throws(()=>f.configure('allow',second.id),forbidden);
  await f.emit();
  await f.emit({author:{user_openid:'other'}},'GROUP_MESSAGE_CREATE');
  await f.emit({group_openid:'circle',author:{user_openid:'other'}});
  assert.equal(f.calls.incoming.length,0);
  await f.emit({author:{user_openid:'other'}});
  assert.equal(f.calls.incoming.length,1);
  assert.equal(f.calls.incoming[0].personaId,second.id);
  f.configure('disconnect',second.id);await f.api.tick();
  assert.equal(f.view().connected,true);
  assert.equal(f.calls.closed,1);
  const tables=['town_channel_requests','town_channel_links','town_channel_inbox','town_channel_outbox'];
  assert.doesNotMatch(JSON.stringify(tables.map(name=>f.db.prepare(`SELECT * FROM ${name}`).all())),/second-fixture-only|synthetic-qq-test-only/);
  assert.doesNotMatch(JSON.stringify([f.api.view(second.id),view(second.id,'qq')]),/other|second-fixture-only/);
  configure({id:second.id,channel:'qq',remove:true});
  assert.equal(f.api.view(second.id)[0].available,false);
  f.configure('disconnect');await f.api.tick();assert.equal(f.calls.closed,2);
});
