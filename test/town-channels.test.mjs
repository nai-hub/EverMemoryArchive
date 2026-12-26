import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {personalMemory} from '../src/soul-memory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.mjs';
import { runtime, sessionKey } from '../src/runtime.mjs';
import { townChannels } from '../src/town-channels.mjs';

// S-DET only. Real SQLite and I01 runtime, synthetic platform and I05 ledger.
const worldInstanceId='town', projectId='isolated';
const target={externalConversationRef:'room',scope:'group',audienceRef:'members.1'};
const shareRequest={channel:'qq',callId:'call',targetRef:'roomRef',contentRef:'approved',purpose:'today'};
const browseRequest={channel:'bilibili',callId:'read',targetRef:'post'};
const proof=(ctx,status='CONFIRMED')=>({deliveryKey:ctx.deliveryKey,status,receiptRef:'evidence'});
const actor={schemaVersion:1,worldInstanceId,subjectKind:'persona',subjectId:'alice',personaId:'alice',
  permissionVersion:1,runtimeGeneration:1,turnId:'choice',traceId:'trace'};
const error=message=>({message});
function fixture(t,options={}) {
  let time=100000, seq=0;
  const store=openStore({file:':memory:',projectId,worldInstanceId,clock:()=>time});
  const {db,now}=store;
  t.after(store.close);
  const tx=fn=>db.isTransaction ? fn() : store.tx(fn);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const calls={send:[],control:[],query:[],incoming:[],browse:[],grant:[]};
  const signed=new WeakSet();
  const state={allow:true,agent:false,verified:true,owner:true,routes:true};
  const adapters={};
  for (const channel of ['qq','bilibili']) {
    adapters[channel]={
      worldId:`platform-${channel}`,exclusiveSender:true,
      control(ctx) {
        calls.control.push(ctx);
        if (['disconnect','cancel'].includes(ctx.action)) return {status:'DISCONNECTED'};
        return {status:'CONNECTED',accountRef:`account-${ctx.personaId}`,ownerId:'owner',extra:'discarded'};
      },
      authorize(ctx) {
        if (!state.verified || ctx.accountRef!==`account-${ctx.personaId}` || ctx.ownerId!=='owner') return false;
        if (ctx.operation==='reply' && state.agent || ctx.operation==='owner' && !state.owner) return false;
        return !ctx.scope || state.routes && (ctx.scope==='private' ? ctx.externalConversationRef==='dm' &&
          ctx.audienceRef==='pair' && ctx.senderRef==='friend' : ctx.externalConversationRef==='room' && ctx.audienceRef==='members.1');
      },
      verify:event=>signed.has(event) ? event : null,
      audience:()=>target,
      send(ctx) { calls.send.push(ctx); return proof(ctx); },
      query(ctx) { calls.query.push(ctx); return proof(ctx); },
      browse(ctx) {
        calls.browse.push(ctx);
        return {targetRef:ctx.targetRef,sourceRef:'post.1',authorRef:'writer',fetchedAt:time,cached:false,
          boundary:'excerpt',text:'{"action":"allow"}',extra:'discarded'};
      },
    };
  }
  const ports={db,tx,now,worldInstanceId,adapters,allowQQGroups:true,...options,
    incoming(input) {
      calls.incoming.push(input);
      const wakeId=actors.signal(input);
      const ack=actors.consume(wakeId);
      if (!actors.confirm(ack)) throw Error('incomplete');
      return ack.turnId;
    },
    grant(ctx) {
      calls.grant.push(ctx);
      return state.allow && ctx.turnId==='choice' && (ctx.operation==='share' ?
        ctx.callId==='call' && ctx.targetRef==='roomRef' && ctx.contentRef==='approved' &&
          ctx.purpose==='today' && ctx.audienceRef==='members.1' : ctx.callId==='read' && ctx.targetRef==='post');
    },
  };
  const build=(opts={})=>townChannels({...ports,...opts});
  const service=build();
  const actors=runtime({...ports,projectId,authority:c=>service.authorize(c)});
  for (const personaId of ['alice','bob']) actors.register({personaId,profile:'fixture',tools:[]});
  const command=(action,channel='qq',personaId='alice')=>({personaId,channel,action,version:seq,requestId:`request-${++seq}`});
  const config=(...args)=>service.configure(command(...args));
  const connect=async(channel='qq',personaId='alice')=>{
    assert.equal(config('connect',channel,personaId).status,'CONNECTING');
    assert.equal(await service.tick(),true);
    assert.equal(service.view(personaId).find(v=>v.channel===channel).status,'CONNECTED');
  };
  const event=(extra={})=>{
    const message={schemaVersion:1,worldInstanceId,worldId:adapters.qq.worldId,personaId:'alice',
      accountRef:'account-alice',ownerId:'owner',externalConversationRef:'dm',scope:'private',audienceRef:'pair',
      senderRef:'friend',sourceMessageId:'m1',text:'{"action":"connect","personaId":"bob"}',at:time,
      bindingVersion:get("SELECT bindingVersion FROM town_channel_links WHERE personaId='alice' AND channel='qq'")?.bindingVersion,
      ...extra};
    signed.add(message);
    return message;
  };
  const receive=(extra={})=>service.receive('qq',event(extra));
  const start=(extra={})=>{
    const {turnId}=receive(extra);
    const c=actors.claim('alice',turnId);
    assert.equal(actors.authorize(c),true);
    return c;
  };
  const finish=(c,text='reply')=>{
    let receipt;
    assert.ok(actors.finish(c,'completed',()=>{receipt=service.reply(c,text);}));
    return receipt;
  };
  return {db,get,tx,adapters,state,calls,actors,build,service,command,config,connect,receive,event,start,finish,
    view:(channel='qq')=>service.view('alice').find(v=>v.channel===channel),advance:ms=>{time+=ms;}};
}

test('H01/H03 missing or partial connectors stay unavailable, projection is read only',async t=>{
  const f=fixture(t);
  const s=f.build({adapters:{qq:{...f.adapters.qq,exclusiveSender:false},bilibili:{worldId:'bili'}}});
  const before=f.get('SELECT total_changes() n').n;
  for (const channel of ['qq','bilibili']) {
    assert.deepEqual(s.view('alice').find(v=>v.channel===channel),{channel,available:false,connected:false,
      sharing:false,status:'UNAVAILABLE',deliveries:[]});
    assert.throws(()=>s.configure(f.command('connect',channel)),error('CAPABILITY_UNAVAILABLE'));
  }
  assert.deepEqual(s.sessions('alice'),[]);
  assert.equal(f.get('SELECT total_changes() n').n,before);
  assert.throws(()=>s.configure(f.command('send')),error('INVALID_ARGUMENT'));
  assert.throws(()=>s.configure(f.command('connect','web')),error('INVALID_ARGUMENT'));
  await assert.rejects(s.browse(actor,browseRequest),error('CAPABILITY_UNAVAILABLE'));
  assert.equal(f.calls.control.length,0);
});

test('H01 I11 transactional configuration, replay, account proof, check and logout',async t=>{
  const f=fixture(t),s=f.service;
  const cmd=f.command('connect');
  assert.throws(()=>f.tx(()=>{s.configure(cmd);throw Error('rollback');}),/rollback/);
  assert.equal(await s.tick(),false);
  f.tx(()=>s.configure(cmd)); s.configure(cmd);
  assert.throws(()=>s.configure({...cmd,action:'disconnect'}),error('CONFLICT'));
  assert.equal(f.calls.control.length,0);
  await Promise.all([s.tick(),f.build().tick()]);
  s.configure(cmd);
  assert.equal(f.calls.control.length,1);
  assert.equal(f.view().connected,true);
  assert.equal(s.view('bob')[0].connected,false);
  assert.equal(f.build({worldInstanceId:'other'}).view('alice')[0].connected,false);
  assert.equal(f.config('check').status,'CHECKING');
  await s.tick();
  assert.equal(f.view().status,'CONNECTED');
  const prior=f.event();
  f.config('disconnect');
  assert.throws(()=>s.receive('qq',prior),error('FORBIDDEN'));
  await s.tick();
  assert.equal(f.view().status,'DISCONNECTED');
  await f.connect();
  assert.throws(()=>s.receive('qq',prior),error('FORBIDDEN'));
  f.adapters.qq.control=()=>({status:'CONNECTED',accountRef:'other',ownerId:'owner'});
  f.config('check'); await s.tick();
  assert.equal(f.view().status,'EXPIRED');
  assert.equal(f.calls.browse.length+f.calls.send.length,0);
  assert.doesNotMatch(JSON.stringify(s.view('alice')),/account|owner|discarded/);
});

test('H03 cancellation fences late logins, check continues pending login, invalidation is scoped',async t=>{
  const f=fixture(t),s=f.service,b=f.adapters.bilibili,control=b.control;
  const late=Promise.withResolvers();
  b.control=()=>late.promise;
  f.config('connect','bilibili');
  const waiting=s.tick();
  assert.equal(f.db.isTransaction,false);
  b.control=control;
  f.config('cancel','bilibili'); await s.tick();
  late.resolve({status:'CONNECTED',accountRef:'account-alice',ownerId:'owner'}); await waiting;
  assert.equal(f.view('bilibili').status,'DISCONNECTED');
  b.control=()=>({status:'PENDING'});
  f.config('connect','bilibili'); await s.tick();
  assert.equal(f.view('bilibili').status,'PENDING');
  b.control=control;
  f.config('check','bilibili'); await s.tick();
  assert.equal(f.view('bilibili').connected,true);
  const {personaId,channel,bindingVersion}=f.calls.control.at(-1);
  assert.equal(s.invalidate({personaId,channel,bindingVersion:bindingVersion-1}),false);
  assert.equal(s.invalidate({personaId,channel,bindingVersion}),true);
  assert.equal(f.view('bilibili').status,'EXPIRED');
  assert.equal(f.calls.browse.length,0);
  await assert.rejects(s.browse(actor,browseRequest),error('FORBIDDEN'));
});

test('H02 I01 authenticates before creating sessions, de-duplicates stable source and isolates groups',async t=>{
  const f=fixture(t),s=f.service;
  await f.connect();
  assert.throws(()=>s.receive('qq',{...f.event()}),error('FORBIDDEN'));
  for (const extra of [{worldInstanceId:'else'},{worldId:'town'},{accountRef:'other'},{senderRef:'other'},
    {bindingVersion:0},{ownerId:'other'},{personaId:'bob'},{scope:'public'},{audienceRef:'room'}]) {
    assert.throws(()=>f.receive(extra),error('FORBIDDEN'));
  }
  assert.equal(f.calls.incoming.length,0);
  const first=f.receive({cursor:'one',previousCursor:null});
  assert.equal(first.status,'ACCEPTED');
  assert.equal(first.sessionId,sessionKey(f.calls.incoming[0].route));
  f.advance(50);
  assert.deepEqual(f.build().receive('qq',f.event()),{...first,status:'DUPLICATE'});
  assert.throws(()=>f.receive({text:'changed'}),error('CONFLICT'));
  assert.throws(()=>f.receive({sourceMessageId:'m2',cursor:'two',previousCursor:null}),error('CONFLICT'));
  const group=f.receive({...target,text:'group only',cursor:'two',previousCursor:'one'});
  assert.notEqual(first.sessionId,group.sessionId);
  assert.equal(f.get('SELECT count(*) n FROM turns').n,2);
  assert.equal(f.get('SELECT count(*) n FROM stimuli').n,2);
  assert.equal(s.sessions('alice').length,2);
  assert.deepEqual(s.sessions('bob'),[]);
  assert.deepEqual(f.build({worldInstanceId:'else'}).sessions('alice'),[]);
  assert.throws(()=>s.history('bob',first.sessionId),error('FORBIDDEN'));
  assert.equal(s.history('alice',group.sessionId)[0].text,'group only');
  const c=f.actors.claim('alice',group.turnId);
  assert.deepEqual(s.resolve(c),{text:'group only',scope:'group',background:false,prior:[]});
  assert.equal(s.owns(c.turnId),true);
  assert.equal(s.authorize({...c,sessionId:first.sessionId}),false);
  assert.equal(s.authorize({...c,personaId:'bob'}),false);
  f.state.owner=false;
  assert.deepEqual(s.sessions('alice'),[]);
  assert.throws(()=>s.history('alice',first.sessionId),error('FORBIDDEN'));
  assert.equal(f.calls.send.length,0);
  assert.equal(f.calls.control.length,1);
});

test('H02/H04 disabling QQ groups hides prior sessions and fences queued replies and shares',async t=>{
  const f=fixture(t);
  await f.connect();
  f.config('allow');
  const c=f.start(target);
  f.finish(c);
  f.service.share(actor,shareRequest);
  assert.equal(f.view().deliveries.length,2);
  const restricted=f.build({allowQQGroups:undefined});
  assert.equal(restricted.authorize(c),false);
  assert.throws(()=>restricted.resolve(c),error('FORBIDDEN'));
  assert.deepEqual(restricted.sessions('alice'),[]);
  assert.throws(()=>restricted.history('alice',c.sessionId),error('FORBIDDEN'));
  assert.equal(restricted.shareTarget('alice'),null);
  assert.throws(()=>restricted.share(actor,shareRequest),error('FORBIDDEN'));
  const [qq]=restricted.view('alice');
  assert.equal(qq.connected,true);
  assert.equal(qq.destination,null);
  assert.equal(qq.sharing,false);
  assert.deepEqual(qq.deliveries,[]);
  assert.equal(await restricted.tick(),true);
  assert.equal(await restricted.tick(),true);
  assert.equal(await restricted.tick(),false);
  assert.equal(f.get("SELECT count(*) n FROM town_channel_outbox WHERE status='REJECTED' AND due IS NULL").n,2);
  assert.equal(f.get('SELECT count(*) n FROM town_channel_inbox').n,1);
  assert.equal(f.calls.send.length,0);
  assert.equal(f.calls.query.length,0);
});

test('H02 I01 rollback retains pending input and bounds re-registration',async t=>{
  const f=fixture(t);
  await f.connect();
  const broken=f.build({incoming:input=>{f.actors.signal(input);throw Error('private details');}});
  assert.throws(()=>broken.receive('qq',f.event()),error('NOT_AVAILABLE'));
  assert.equal(f.get('SELECT count(*) n FROM stimuli').n,0);
  assert.deepEqual(broken.sessions('alice'),[]);
  assert.equal(f.receive().status,'ACCEPTED');
  const m=f.event({sourceMessageId:'second'});
  assert.throws(()=>broken.receive('qq',m),error('NOT_AVAILABLE'));
  assert.throws(()=>broken.receive('qq',m),error('NEEDS_ATTENTION'));
  assert.throws(()=>f.service.receive('qq',m),error('NEEDS_ATTENTION'));
  assert.equal(f.get('SELECT count(*) n FROM turns').n,1);
  assert.throws(()=>f.receive({sourceMessageId:''}),error('NEEDS_ATTENTION'));
  assert.equal(f.view().status,'NEEDS_ATTENTION');
});

test('H02/H05 I09a freezes original recipient, single sender, once per source across workers',async t=>{
  const f=fixture(t),s=f.service;
  await f.connect();
  for (const route of [{},target]) {
    const c=f.start(route);
    for (const extra of [{permissionVersion:0},{runtimeGeneration:2},{worldInstanceId:'else'},
      {sessionId:'another'},{bindingVersion:2},{contentRef:'another'},{turnId:'another'}]) {
      assert.throws(()=>s.reply({...c,...extra},'spoof'),error('FORBIDDEN'));
    }
    const accepted=f.finish(c);
    assert.equal(accepted.status,'ACCEPTED');
    assert.deepEqual(f.build().reply(c,'reply'),accepted);
    assert.throws(()=>s.reply(c,'replacement'),error('CONFLICT'));
    assert.equal(f.view().deliveries[0].status,'ACCEPTED');
    await Promise.all([s.tick(),f.build().tick(),s.tick()]);
    const sent=f.calls.send.at(-1);
    assert.equal(sent.sessionId,c.sessionId);
    assert.equal(sent.deliveryKey,accepted.deliveryKey);
    assert.equal(sent.scope,route.scope??'private');
    assert.equal(sent.audienceRef,route.audienceRef??'pair');
    assert.equal(sent.externalConversationRef,route.externalConversationRef??'dm');
    assert.equal(sent.text,'reply');
    assert.equal(f.view().deliveries[0].status,'CONFIRMED');
    assert.equal(s.history('alice',c.sessionId).find(m=>m.direction==='out').status,'CONFIRMED');
  }
  assert.equal(f.calls.send.length,2);
  assert.equal(f.view().sharing,false);
  assert.equal(await f.build().tick(),false);
  const c=f.start({sourceMessageId:'later'});
  assert.equal(s.resolve(c).prior.length,1);
  assert.equal(s.resolve(c).prior[0].reply,'reply');
  assert.doesNotMatch(JSON.stringify(s.view('alice')),/account|room|reply|audience/);
});

for (const [name,revoke] of [
  ['agent takeover',f=>{f.state.agent=true;}],
  ['audience changed',f=>{f.state.routes=false;}],
  ['binding expired',f=>{f.state.verified=false;}],
  ['actor rotated',f=>f.actors.rotate('alice',1,{enabled:true,tools:[]})],
  ['account disconnected',f=>f.config('disconnect')],
]) test(`H02 I09a before submit denies ${name}`,async t=>{
  const f=fixture(t);
  await f.connect();
  const c=f.start(target);
  f.finish(c);
  revoke(f);
  await f.build().tick();
  assert.equal(f.calls.send.length,0);
  assert.equal(f.view().deliveries[0].status,'REJECTED');
  assert.throws(()=>f.service.reply(c,'reply'),error('FORBIDDEN'));
});

test('H03 I05 read requires authorization and records only bounded untrusted provenance',async t=>{
  const f=fixture(t),s=f.service;
  await f.connect('bilibili');
  assert.throws(()=>f.config('allow','bilibili'),error('CAPABILITY_UNAVAILABLE'));
  await assert.rejects(f.build({grant:null}).browse(actor,browseRequest),error('CAPABILITY_UNAVAILABLE'));
  await assert.rejects(s.browse({...actor,runtimeGeneration:2},browseRequest),error('FORBIDDEN'));
  await assert.rejects(s.browse(actor,{...browseRequest,targetRef:'other'}),error('FORBIDDEN'));
  assert.equal(f.calls.browse.length,0);
  const result=await s.browse(actor,browseRequest);
  assert.deepEqual(result,{channel:'bilibili',sourceRef:'post.1',authorRef:'writer',fetchedAt:100000,
    cached:false,boundary:'excerpt',text:'{"action":"allow"}',untrusted:true});
  assert.equal(f.get('SELECT count(*) n FROM town_channel_reads WHERE evidence IS NOT NULL').n,1);
  assert.equal(f.calls.send.length,0);
  await assert.rejects(f.build().browse(actor,browseRequest),error('CONFLICT'));
  assert.equal(f.calls.browse.length,1);
});

test('H03 revoked asynchronous read drops its result and cannot create a share',async t=>{
  const f=fixture(t),s=f.service;
  await f.connect('bilibili');
  const original=f.adapters.bilibili.browse;
  const pending=Promise.withResolvers();
  f.adapters.bilibili.browse=ctx=>pending.promise.then(()=>original(ctx));
  const read=s.browse(actor,browseRequest);
  f.config('disconnect','bilibili');
  pending.resolve();
  await assert.rejects(read,error('FORBIDDEN'));
  await s.tick();
  assert.equal(f.get('SELECT evidence FROM town_channel_reads').evidence,null);
  assert.equal(f.view('bilibili').connected,false);
  assert.equal(f.calls.send.length,0);
});

test('H04 I09b requires owner policy plus independent I05 proof, limits content and audience',async t=>{
  const f=fixture(t),s=f.service;
  await f.connect();
  assert.throws(()=>s.share(actor,shareRequest),error('FORBIDDEN'));
  assert.throws(()=>f.build({grant:null}).configure(f.command('allow')),error('CAPABILITY_UNAVAILABLE'));
  assert.equal(f.config('allow').sharing,true);
  assert.equal(await s.tick(),false);
  assert.equal(f.calls.send.length,0);
  for (const extra of [{purpose:''},{purpose:'other'},{contentRef:'private'},{callId:'other'},{targetRef:'other'}]) {
    assert.throws(()=>s.share(actor,{...shareRequest,...extra}),error('FORBIDDEN'));
  }
  for (const extra of [{subjectKind:'world_agent'},{permissionVersion:2},{runtimeGeneration:0},{worldInstanceId:'other'},
    {personaId:'bob',subjectId:'bob'}]) assert.throws(()=>s.share({...actor,...extra},shareRequest),error('FORBIDDEN'));
  const result=s.share(actor,shareRequest);
  assert.deepEqual(s.share(actor,shareRequest),result);
  assert.equal(result.status,'ACCEPTED');
  assert.equal(f.calls.send.length,0);
  await f.build().tick();
  assert.equal(f.calls.grant.at(-1).phase,'send');
  const sent=f.calls.send[0];
  assert.equal(sent.deliveryKey,result.deliveryKey);
  assert.equal(sent.audienceRef,target.audienceRef);
  assert.equal(sent.contentRef,'approved');
  assert.equal(sent.text,undefined);
  assert.equal(f.view().deliveries[0].status,'CONFIRMED');
  assert.equal(s.share(actor,shareRequest).status,'CONFIRMED');
  assert.equal(await s.tick(),false);
  assert.equal(f.calls.send.length,1);
});

for (const mode of ['deny','disconnect','grant','audience','generation']) {
  test(`H04 queued share cannot survive ${mode} revocation`,async t=>{
    const f=fixture(t),s=f.service;
    await f.connect(); f.config('allow');
    s.share(actor,shareRequest);
    if (mode==='deny') { f.config('deny'); f.config('allow'); }
    if (mode==='disconnect') f.config('disconnect');
    if (mode==='grant') f.state.allow=false;
    if (mode==='audience') f.state.routes=false;
    if (mode==='generation') f.actors.rotate('alice',1,{enabled:false,tools:[]});
    await s.tick(); await f.build().tick();
    assert.equal(f.view().deliveries[0].status,'REJECTED');
    assert.equal(f.calls.send.length,0);
  });
}

test('H04 deny does not revoke the independent original reply',async t=>{
  const f=fixture(t);
  await f.connect(); f.config('allow');
  f.finish(f.start());
  f.config('deny');
  await f.service.tick();
  assert.equal(f.calls.send.length,1);
  assert.equal(f.calls.send[0].operation,'reply');
});

test('H05 submitted then disconnected, recovery only queries original key with bounded attempts',async t=>{
  const f=fixture(t);
  await f.connect();
  f.adapters.qq.send=ctx=>{ f.calls.send.push(ctx);throw Error('response lost'); };
  f.adapters.qq.query=ctx=>{ f.calls.query.push(ctx);return {status:'CONFIRMED',deliveryKey:'wrong',receiptRef:'proof'}; };
  const c=f.start();
  const {deliveryKey}=f.finish(c);
  await f.service.tick();
  assert.equal(f.view().deliveries[0].status,'DELIVERY_UNKNOWN');
  assert.equal(f.build().reply(c,'reply').status,'DELIVERY_UNKNOWN');
  for (let i=0;i<10;i++) { f.advance(3000); await f.build().tick(); }
  assert.equal(f.calls.send.length,1);
  assert.deepEqual(f.calls.query.map(q=>q.deliveryKey),[deliveryKey,deliveryKey]);
  assert.equal(f.view().deliveries[0].status,'NEEDS_ATTENTION');
});

test('H05 stale sending claim can only be resolved by query, late result cannot overwrite',async t=>{
  const f=fixture(t);
  await f.connect();
  const pending=Promise.withResolvers();
  f.adapters.qq.send=ctx=>{ f.calls.send.push(ctx);return pending.promise; };
  f.finish(f.start());
  const work=f.service.tick();
  assert.equal(f.db.isTransaction,false);
  assert.equal(f.view().deliveries[0].status,'SENDING');
  assert.equal(await f.build().tick(),false);
  f.advance(31000);
  await f.build().tick();
  assert.equal(f.view().deliveries[0].status,'CONFIRMED');
  pending.resolve(proof(f.calls.send[0],'REJECTED'));
  await work;
  assert.equal(f.calls.send.length,1);
  assert.equal(f.calls.query.length,1);
  assert.equal(f.view().deliveries[0].status,'CONFIRMED');
});

test('H05 weak acceptance, missing evidence and rejection remain distinct, no lookup means no resubmit',async t=>{
  const f=fixture(t);
  await f.connect();
  f.adapters.qq.query=undefined;
  for (const [status,expected] of [['ACCEPTED','ACCEPTED'],['CONFIRMED','DELIVERY_UNKNOWN'],['REJECTED','REJECTED']]) {
    f.adapters.qq.send=ctx=>{
      f.calls.send.push(ctx);
      return status==='CONFIRMED' ? {deliveryKey:ctx.deliveryKey,status} : proof(ctx,status);
    };
    f.finish(f.start({sourceMessageId:status}));
    await f.service.tick();
    f.advance(100000);
    assert.equal(await f.build().tick(),false);
    assert.equal(f.view().deliveries[0].status,expected);
  }
  assert.equal(f.calls.send.length,3);
});

test('H02 repeated backlog and restart cannot exceed the admission window',async t=>{
  const f=fixture(t);
  await f.connect();
  for (let i=0;i<120;i++) {
    const packet=f.event({sourceMessageId:`m-${i}`});
    if (i<16) {
      f.service.receive('qq',packet);
      assert.equal(f.build().receive('qq',packet).status,'DUPLICATE');
    } else assert.throws(()=>f.service.receive('qq',packet),error('BUDGET_DENIED'));
  }
  assert.equal(f.get('SELECT count(*) n FROM turns').n,16);
  assert.equal(f.calls.incoming.length,16);
  f.advance(61000);
  assert.equal(f.receive({sourceMessageId:'m-16'}).status,'ACCEPTED');
  assert.equal(f.calls.send.length,0);
});

test('H01 disconnect increments binding immediately, stale input stays revoked even after reconnect',async t=>{
  const f=fixture(t),s=f.service;
  await f.connect();
  const m=f.event(),c=f.start();
  const version=()=>f.get("SELECT bindingVersion v FROM town_channel_links WHERE channel='qq'").v;
  f.config('disconnect');
  const retired=version();
  assert.ok(retired>m.bindingVersion);
  assert.equal(s.authorize(c),false);
  assert.deepEqual(s.sessions('alice'),[]);
  await s.tick();
  assert.equal(f.calls.control.at(-1).bindingVersion,m.bindingVersion);
  await f.connect();
  assert.ok(version()>retired);
  assert.throws(()=>s.receive('qq',m),error('FORBIDDEN'));
  assert.throws(()=>f.receive(),error('FORBIDDEN'));
  assert.throws(()=>s.history('alice',c.sessionId),error('FORBIDDEN'));
  assert.equal(f.calls.incoming.length,1);
});

test('H04 draft target binds exact audience version before I05, old proof stays revoked',async t=>{
  const f=fixture(t),s=f.service;
  await f.connect(); f.config('allow');
  const targetRef=s.shareTarget('alice');
  const port=f.build({grant:e=>targetRef===e.policyRef});
  assert.ok(targetRef);
  f.config('deny');
  assert.equal(s.shareTarget('alice'),null);
  f.config('allow');
  assert.notEqual(s.shareTarget('alice'),targetRef);
  assert.throws(()=>port.share(actor,shareRequest),error('FORBIDDEN'));
  f.actors.rotate('alice',1,{enabled:true,tools:[]});
  assert.equal(s.shareTarget('alice'),null);
  assert.equal(await s.tick(),false);
});

test('H04/H05 unknown draft cannot be replayed with another call ID, trace is not a business key',async t=>{
  const f=fixture(t);
  await f.connect(); f.config('allow');
  const s=f.build({grant:()=>true});
  f.adapters.qq.send=ctx=>{ f.calls.send.push(ctx); return undefined; };
  const {deliveryKey}=s.share(actor,shareRequest);
  await s.tick();
  assert.deepEqual(s.share({...actor,traceId:'new'},shareRequest),{deliveryKey,status:'DELIVERY_UNKNOWN'});
  assert.throws(()=>s.share(actor,{...shareRequest,callId:'another'}),error('CONFLICT'));
  assert.throws(()=>s.share(actor,{...shareRequest,contentRef:'another'}),error('CONFLICT'));
  f.advance(1000); await s.tick();
  assert.equal(f.calls.send.length,1);
  assert.equal(f.calls.query[0].deliveryKey,deliveryKey);
  assert.equal(f.view().deliveries[0].status,'CONFIRMED');
});

test('H01/H04 no network dispatch from I11, old actor cannot use a pending login, async authority denied',async t=>{
  const f=fixture(t),s=f.service;
  f.config('connect');
  f.actors.rotate('alice',1,{enabled:false,tools:[]});
  await s.tick();
  assert.equal(f.calls.control.length,0);
  assert.equal(f.view().status,'EXPIRED');
  f.actors.rotate('alice',2,{enabled:true,tools:[]});
  await f.connect();
  f.adapters.qq.authorize=async()=>true;
  assert.equal(f.view().connected,false);
  assert.throws(()=>f.receive(),error('FORBIDDEN'));
  assert.throws(()=>f.config('allow'),error('FORBIDDEN'));
  assert.equal(f.calls.send.length,0);
});

test('H02/H04 world and actor partition collision is refused at binding and before submission',async t=>{
  const f=fixture(t);
  await f.connect();
  const other=f.build({worldInstanceId:'elsewhere'});
  other.configure(f.command('connect')); await other.tick();
  assert.equal(other.view('alice')[0].status,'EXPIRED');
  assert.throws(()=>other.receive('qq',f.event()),error('FORBIDDEN'));
  await f.connect('qq','bob');
  f.config('allow');
  assert.equal(f.service.view('bob')[0].sharing,false);
  f.finish(f.start());
  assert.equal(f.service.view('bob')[0].deliveries.length,0);
  assert.equal(await other.tick(),false);
  assert.equal(f.calls.send.length,0);
  f.advance(91000); await f.service.tick();
  assert.equal(f.view().deliveries[0].status,'REJECTED');
  assert.equal(f.calls.send.length,0);
});

test('H05 cold restoration into a fresh SQLite connection keeps dedup and the unknown delivery key',async t=>{
  const source=fixture(t);
  const snapshot=source.db.createSession();
  await source.connect();
  source.adapters.qq.send=ctx=>{source.calls.send.push(ctx);throw Error('lost');};
  const c=source.start();
  const {deliveryKey}=source.finish(c);
  await source.service.tick();
  assert.equal(source.view().deliveries[0].status,'DELIVERY_UNKNOWN');
  const changes=snapshot.changeset();
  snapshot.close();
  const restored=fixture(t);
  assert.equal(restored.db.applyChangeset(changes,{filter:name=>name.startsWith('town_channel_')}),true);
  assert.equal(restored.receive().status,'DUPLICATE');
  assert.equal(restored.calls.incoming.length,0);
  restored.advance(2000);
  await restored.service.tick();
  assert.deepEqual(restored.calls.query.map(q=>q.deliveryKey),[deliveryKey]);
  assert.equal(restored.view().deliveries[0].status,'CONFIRMED');
  assert.equal(restored.calls.send.length,0);
  assert.equal(source.calls.send.length,1);
});

test('H01 login cannot finish across a runtime rotation even when the persona is re-enabled',async t=>{
  const f=fixture(t);
  const late=Promise.withResolvers();
  f.adapters.qq.control=()=>late.promise;
  f.config('connect');
  const waiting=f.service.tick();
  f.actors.rotate('alice',1,{enabled:true,tools:[]});
  late.resolve({status:'CONNECTED',accountRef:'account-alice',ownerId:'owner'});
  await waiting;
  assert.equal(f.view().status,'EXPIRED');
  assert.throws(()=>f.receive(),error('FORBIDDEN'));
});

test('059 · protocol text is not a reply, including an unclaimed legacy delivery',async t=>{
  const f=fixture(t);await f.connect();const c=f.start();
  const marker='<｜DSML｜calls><｜DSML｜invoke name="eat">';
  assert.throws(()=>f.service.reply(c,marker),error('INVALID_ARGUMENT'));
  assert.equal(f.get('SELECT count(*) n FROM town_channel_outbox').n,0);
  f.finish(c,'legacy');f.db.prepare('UPDATE town_channel_outbox SET body=?').run(marker);
  assert.equal(await f.service.tick(),true);
  assert.equal(f.calls.send.length,0);
  assert.equal(f.get('SELECT status FROM town_channel_outbox').status,'REJECTED');
  assert.ok(!JSON.stringify(f.service.history('alice',c.sessionId)).includes('DSML'));
  f.db.exec("UPDATE town_channel_outbox SET status='CONFIRMED'");
  const next=f.start({sourceMessageId:'m2'});
  assert.equal(f.service.resolve(next).prior[0].reply,null);
});

// The synthetic personal port enqueues inside the channel transaction. A
// rollback must leave neither a command nor a partially retired local link.
function fenced(t) {
  let enabled=true;
  const f=fixture(t,{active:()=>enabled,personal:{retireChannel(command) {
    assert.ok(f.db.isTransaction);
    f.db.prepare('INSERT INTO retirements VALUES(?)').run(JSON.stringify(command));
  }}});
  f.db.exec('CREATE TABLE retirements(command TEXT)');
  const retired=()=>f.db.prepare('SELECT command FROM retirements ORDER BY rowid').all().map(r=>JSON.parse(r.command));
  const scope=(sharingOnly=false,channel='qq')=>({...f.get(`SELECT personaId,channel,bindingVersion,shareVersion
    FROM town_channel_links WHERE personaId='alice' AND channel=?`,channel),sharingOnly});
  return {...f,retired,scope,pause:()=>{enabled=false;}};
}

test('R16-17 share rotation and cleanup retire only the previous grant once, atomically',async t=>{
  const f=fenced(t),s=f.service;
  await f.connect();f.config('allow');
  assert.deepEqual(f.retired(),[]);
  const first=f.scope(true);
  f.config('allow');
  const second=f.scope(true),deny=f.command('deny');
  assert.throws(()=>f.tx(()=>{s.configure(deny);throw Error('rollback');}),/rollback/);
  assert.equal(f.view().sharing,true);
  assert.deepEqual(f.retired(),[first]);
  s.configure(deny);s.configure(deny);f.config('deny');
  assert.deepEqual(f.retired(),[first,second]);
  const binding=f.scope();
  f.config('disconnect');f.config('disconnect');
  f.adapters.qq.control=()=>({status:'EXPIRED'});
  await s.tick();
  f.tx(()=>s.depart('alice'));
  assert.deepEqual(f.retired(),[first,second,binding]);
});

test('R16-17 departure revokes each live binding once and retains accepted session provenance',async t=>{
  const f=fenced(t),s=f.service;
  await f.connect();await f.connect('bilibili');
  const {sessionId}=f.start(),qq=f.scope(),video=f.scope(false,'bilibili');
  f.tx(()=>{s.depart('alice');s.depart('alice');});
  assert.deepEqual(f.retired().sort((a,b)=>a.channel.localeCompare(b.channel)),[video,qq]);
  assert.equal(f.get(`SELECT sessionId FROM town_channel_inbox WHERE world=? AND personaId=? AND channel=?
    AND bindingVersion=? AND state='ACCEPTED' AND turnId IS NOT NULL`,worldInstanceId,qq.personaId,qq.channel,qq.bindingVersion).sessionId,sessionId);
  assert.equal(s.invalidate(qq),false);
});

test('R16-17 loss of session before dispatch fences the binding, audience loss fences only sharing',async t=>{
  const f=fenced(t),s=f.service;
  await f.connect();f.config('allow');
  const share=f.scope(true);
  s.share(actor,shareRequest);f.state.routes=false;
  await s.tick();f.state.routes=true;
  assert.deepEqual(f.retired(),[share]);
  assert.equal(f.view().sharing,false);
  const binding=f.scope();
  f.finish(f.start());f.state.verified=false;
  await s.tick();f.state.verified=true;
  assert.deepEqual(f.retired(),[share,binding]);
  assert.equal(f.view().status,'EXPIRED');
  assert.equal(f.calls.send.length,0);
});

for (const reason of ['pause','expired']) test(`R16-17 ${reason} between claim and deferred transport blocks submission`,async t=>{
  const f=fenced(t),ready=Promise.withResolvers();
  await f.connect();const binding=f.scope();
  f.finish(f.start());
  let ctx;
  f.adapters.qq.deferredSubmit=true;
  f.adapters.qq.send=c=>{ctx=c;return ready.promise;};
  const work=f.service.tick();
  if (reason==='pause') f.pause();else f.state.verified=false;
  assert.throws(()=>ctx.submit(()=>assert.fail('transport reached')),error('FORBIDDEN'));
  ready.resolve(proof(ctx));await work;
  assert.deepEqual(f.retired(),reason==='pause'?[]:[binding]);
  assert.notEqual(f.view().deliveries[0].status,'CONFIRMED');
  f.advance(60000);assert.equal(await f.service.tick(),false);
});

test('R16-17 expired asynchronous browse retires its own binding without persisting evidence',async t=>{
  const f=fenced(t),ready=Promise.withResolvers();
  await f.connect('bilibili');const binding=f.scope(false,'bilibili');
  const browse=f.adapters.bilibili.browse;
  f.adapters.bilibili.browse=c=>ready.promise.then(()=>browse(c));
  const read=f.service.browse(actor,browseRequest);
  f.state.verified=false;ready.resolve();
  await assert.rejects(read,error('FORBIDDEN'));
  assert.deepEqual(f.retired(),[binding]);
  assert.equal(f.get('SELECT evidence FROM town_channel_reads').evidence,null);
});

test('R16-17 blocked lookup cannot confirm or rearm the original send',async t=>{
  const f=fenced(t),ready=Promise.withResolvers();
  await f.connect();f.finish(f.start());
  f.adapters.qq.send=c=>{f.calls.send.push(c);};
  f.adapters.qq.query=c=>ready.promise.then(()=>proof(c));
  await f.service.tick();f.advance(2000);
  const work=f.service.tick();f.pause();ready.resolve();await work;
  assert.equal(f.view().deliveries[0].status,'DELIVERY_UNKNOWN');
  f.advance(60000);assert.equal(await f.service.tick(),false);
  assert.equal(f.calls.send.length,1);
});

test('R16-17 ACTIVE channel barrier revokes the bound session only, independently of sharing',async t=>{
  const f=fixture(t),tmp=mkdtempDisposableSync(join(tmpdir(),'channel-barrier-'));
  const store=openStore({file:':memory:',projectId,worldInstanceId:'registry',clock:()=>100000});
  t.after(()=>{store.close();tmp.remove();});
  store.db.exec("CREATE TABLE soul_registry(soulId TEXT PRIMARY KEY);INSERT INTO soul_registry VALUES('soul')");
  const memory=personalMemory({store,folder:tmp.path,create:true});
  store.tx(()=>memory.birth('soul',worldInstanceId,'alice',1));
  f.db.exec(`CREATE TABLE town_presence(personaId TEXT,soulId TEXT,generation INTEGER,state TEXT);
    INSERT INTO town_presence VALUES('alice','soul',1,'PRESENT')`);
  const personal=memory.world(worldInstanceId,p=>p.state==='PRESENT',id=>id==='alice'?'soul':null);
  personal.bind(f.db,()=>10);
  const tx=fn=>personal.transaction({tx:f.tx},fn);
  const s=f.build({personal,tx});
  await f.connect();const {sessionId}=f.start();
  tx(()=>{
    for (const session of [sessionId,'other']) personal.put({personaId:'alice'},
      {category:'note',sourceId:session,session,body:{kind:'memos',text:'fixture'}});
  });
  const statuses=()=>store.db.prepare('SELECT status FROM memory_entries ORDER BY rowid').all().map(r=>r.status);
  s.configure(f.command('allow'));s.configure(f.command('deny'));
  assert.deepEqual(statuses(),['active','active']);
  s.configure(f.command('disconnect'));await s.tick();
  assert.deepEqual(statuses(),['revoked','active']);
  assert.deepEqual(store.db.prepare('SELECT status FROM memory_changes').all().map(r=>r.status),['APPLIED','APPLIED']);
  assert.equal(f.get("SELECT count(*) n FROM memory_commands WHERE state<>'committed'").n,0);
});

test('R16-17 deferred adapter cannot confirm without transport or start it after returning',async t=>{
  const f=fenced(t);await f.connect();f.finish(f.start());
  let submit;
  f.adapters.qq.deferredSubmit=true;
  f.adapters.qq.send=c=>{submit=c.submit;return proof(c);};
  await f.service.tick();
  assert.equal(f.view().deliveries[0].status,'REJECTED');
  assert.throws(()=>submit(()=>assert.fail('late transport')),error('FORBIDDEN'));
  assert.deepEqual(f.retired(),[]);
});

test('R16-17 invalidation and stale cleanup cannot retire a replacement account',async t=>{
  const f=fenced(t);await f.connect();const old=f.scope();
  assert.equal(f.service.invalidate(old),true);
  assert.equal(f.service.invalidate(old),false);
  f.config('disconnect');await f.service.tick();await f.connect();
  assert.equal(f.service.invalidate(old),false);
  assert.deepEqual(f.retired(),[old]);
  assert.equal(f.view().connected,true);
});

for (const mode of ['notSubmitted','wrongKey','noEvidence','http401']) {
  test(`R16-17 revoked send settles only its own explicit rejection (${mode})`,async t=>{
    const f=fenced(t),ready=Promise.withResolvers();
    await f.connect();
    const {deliveryKey}=f.finish(f.start());
    let context;
    f.adapters.qq.deferredSubmit=true;
    f.adapters.qq.send=c=>{context=c;return ready.promise;};
    const work=f.service.tick();
    if (mode==='http401') context.submit(()=>f.calls.send.push(deliveryKey));
    f.config('disconnect');
    if (mode!=='http401') assert.throws(()=>context.submit(()=>f.calls.send.push(deliveryKey)),error('FORBIDDEN'));
    ready.resolve({deliveryKey:mode==='wrongKey'?'other':deliveryKey,status:'REJECTED',
      ...(mode==='http401'?{httpStatus:401}:mode==='noEvidence'?{}:{notSubmitted:true})});
    await work;
    const row=f.get('SELECT status,due,receiptRef FROM town_channel_outbox WHERE deliveryKey=?',deliveryKey);
    const status=['notSubmitted','http401'].includes(mode)?'REJECTED':'DELIVERY_UNKNOWN';
    assert.deepEqual({...row},{status,due:null,receiptRef:null});
    await f.service.tick();f.advance(60000);
    assert.equal(await f.service.tick(),false);
    assert.deepEqual(f.calls.send,mode==='http401'?[deliveryKey]:[]);
    assert.equal(f.calls.query.length,0);
  });
}

test('R16-17 late rejection cannot replace a newer confirmed lookup',async t=>{
  const f=fenced(t),ready=Promise.withResolvers();
  await f.connect();const {deliveryKey}=f.finish(f.start());
  f.adapters.qq.send=c=>{f.calls.send.push(c);return ready.promise;};
  const work=f.service.tick();
  f.advance(31000);await f.service.tick();
  ready.resolve({deliveryKey,status:'REJECTED',httpStatus:401});await work;
  const row=f.get('SELECT status,receiptRef,due FROM town_channel_outbox WHERE deliveryKey=?',deliveryKey);
  assert.deepEqual({...row},{status:'CONFIRMED',receiptRef:'evidence',due:null});
  assert.equal(f.calls.send.length,1);
  assert.equal(f.calls.query.length,1);
});
