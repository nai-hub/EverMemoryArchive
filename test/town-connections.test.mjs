import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {chmodSync,lstatSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setImmediate as immediate} from 'node:timers/promises';
import {hostConnections} from '../src/town-connections.mjs';
import {companionBilibili} from '../src/town-bilibili.mjs';
import {townChannels} from '../src/town-channels.mjs';
import {openStore} from '../src/store.mjs';
import * as plugin from '../vendor/companion/qqbot.mjs';

const worldInstanceId='fixture-sea';
const qq={id:'rain',channel:'qq',remove:false,appId:'1001234',appSecret:'fixture-hidden',privateIds:['peer_one'],sandbox:true,shareTarget:'peer_one'};
const bili={id:'rain',channel:'bilibili',remove:false,remember:false,browse:false};
const png='data:image/png;base64,iVBORw0KGgo=';
function hostFixture(t) {
  const folder=mkdtempSync(join(tmpdir(),'ema-channels-fixture-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const load=()=>{
    const host=hostConnections({folder,worldInstanceId,plugin,fetchImpl:()=>assert.fail('offline'),webSocketFactory:()=>assert.fail('offline')});
    t.after(()=>host.close());return host;
  };
  const host=load();
  return {folder,load,host,...host.connections};
}

test('I11 host configuration is private, survives restart, rejects app collisions and cannot transfer a secret',t=>{
  const {folder,load,host,view,configure}=hostFixture(t);
  assert.deepEqual(view('rain','qq'),{configurable:true,configured:false});
  assert.equal(host.access.availableFor('rain'),false);
  assert.deepEqual(readdirSync(folder),[]);
  for (const bad of [{privateIds:[]},{appSecret:''},{appId:'https://bad'},{privateIds:['peer_one','peer_one']},
    {privateIds:['.']},{shareTarget:'other'},{groups:['all']},{sandbox:1},{appSecret:'contains space'},{id:'../path'}]) {
    assert.throws(()=>configure({...qq,...bad}),{message:'INVALID_ARGUMENT'});
  }
  configure(qq);
  assert.throws(()=>configure({...qq,id:'wave',sandbox:false}),{message:'CONFLICT'});
  assert.throws(()=>configure({...qq,appId:'12345',appSecret:''}),{message:'INVALID_ARGUMENT'});
  assert.throws(()=>configure({...qq,appId:'12345',privateIds:[]}),{message:'INVALID_ARGUMENT'});
  configure({...qq,appSecret:'',privateIds:[],sandbox:false,shareTarget:''});
  configure({...qq,id:'wave',appId:'1005678'});
  const safe={configurable:true,configured:true,appId:qq.appId,sandbox:false,hasSecret:true,privateCount:1};
  assert.deepEqual(view('rain','qq'),safe);
  assert.doesNotMatch(JSON.stringify([host,safe]),/fixture-hidden|peer_one/);
  const files=readdirSync(folder);
  assert.equal(files.length,2);
  for (const name of files) assert.equal(lstatSync(join(folder,name)).mode&0o777,0o600);
  host.close();
  const restored=load().connections;
  assert.deepEqual(restored.view('rain','qq'),safe);
  restored.configure({id:'rain',channel:'qq',remove:true});
  assert.equal(restored.view('rain','qq').configured,false);
  assert.equal(restored.view('wave','qq').configured,true);
  chmodSync(join(folder,readdirSync(folder)[0]),0o644);
  assert.equal(restored.view('wave','qq').configured,false);
  assert.throws(()=>restored.configure({...qq,id:'wave'}),{message:'NOT_AVAILABLE'});
});

function biliFixture(t,{factory}={}) {
  const {host,folder,configure,view}=hostFixture(t);
  const store=openStore({file:':memory:',projectId:'fixture',worldInstanceId});
  t.after(store.close);
  const {db,now}=store;
  let adapter,api,login,seq=0,reads=0,starts=0;
  const make=()=>{
    adapter=companionBilibili({folder,worldInstanceId,connections:host.connections,now,
      loginSessionFactory:async opts=>{
        starts++;
        if (factory) return factory(opts);
        const wait=Promise.withResolvers();
        login={opts,wait};
        return {info:{qrDataUrl:png,expiresAt:now()+180000},waitForScan:()=>wait.promise,
          close:async()=>wait.resolve({success:false})};
      },feedBrowser:async()=>{reads++;return {success:true,authenticated:true,source:'home',
        items:[{bvid:'BV1234567890',author:'fixture',title:'synthetic'}]};}});
    const a=adapter;t.after(()=>a.close());
    api=townChannels({db,tx:fn=>db.isTransaction?fn():store.tx(fn),now,worldInstanceId,adapters:{bilibili:adapter},
      identity:()=>({enabled:true,permissionVersion:1,runtimeGeneration:1}),grant:()=>true});
  };
  make();
  const c=(who='rain')=>api.view(who)[1];
  const action=async (action,personaId='rain')=>{
    api.configure({channel:'bilibili',personaId,action,requestId:`fixture-${++seq}`,version:seq});
    await api.tick();return c(personaId);
  };
  const context=()=>({...db.prepare('SELECT bindingVersion,accountRef,ownerId FROM town_channel_links').get(),
    personaId:'rain',worldInstanceId,channel:'bilibili',worldId:'bilibili',operation:'browse',signal:new AbortController().signal});
  return {configure,view,c,action,folder,db,reads:()=>reads,starts:()=>starts,
    restart:async()=>{await adapter.close();make();},browse:()=>adapter.browse(context()),
    scanned:()=>login.opts.onStatusChange({status:'scanned_waiting_confirm'}),
    confirm:async()=>{
      const auth={uid:'998877',cookies:{SESSDATA:'fixture-secret',DedeUserID:'998877'}};
      writeFileSync(login.opts.cookieSavePath,JSON.stringify(auth),{mode:0o600});
      login.wait.resolve({...auth,success:true});await immediate();
    }};
}

test('I11 explicit Bilibili login, QR refresh and cancellation, no unapproved browse, transient profile removed',async t=>{
  const f=biliFixture(t);
  assert.equal(f.c().status,'DISCONNECTED');
  await assert.rejects(f.action('connect'),{message:'CAPABILITY_UNAVAILABLE'});
  assert.equal(f.starts(),0);
  assert.throws(()=>f.configure({...bili,browse:1}),{message:'INVALID_ARGUMENT'});
  f.configure(bili);
  assert.equal((await f.action('connect')).qr,png);
  f.scanned();assert.match((await f.action('check')).issue,/手机/);
  assert.equal((await f.action('cancel')).status,'DISCONNECTED');
  await f.action('connect');await f.confirm();
  assert.equal(f.c().qr,undefined);
  assert.equal((await f.action('check')).connected,true);
  assert.equal(f.c().browse,false);
  await assert.rejects(f.browse(),{message:'FORBIDDEN'});
  assert.equal(f.reads(),0);
  await f.restart();assert.equal(f.c().connected,false);
  assert.equal(readdirSync(f.folder).some(n=>n.startsWith('bili-')),false);
  await f.action('disconnect');
});

test('remembered profile matches original persona and binding, restores locally and clears on disconnect',async t=>{
  const f=biliFixture(t);
  f.configure({...bili,remember:true,browse:true});
  await f.action('connect');await f.confirm();await f.action('check');
  await f.restart();assert.equal(f.c().connected,true);
  assert.equal((await f.action('check')).connected,true);
  assert.equal(f.starts(),1);assert.equal(f.reads(),0);
  assert.equal((await f.browse()).sourceRef,'BV1234567890');
  assert.equal(f.reads(),1);
  const records=['town_channel_requests','town_channel_links'].map(table=>f.db.prepare(`SELECT * FROM ${table}`).all());
  assert.doesNotMatch(JSON.stringify([f.c(),records]),/fixture-secret|998877|SESSDATA|base64/);
  assert.equal((await f.action('disconnect')).status,'DISCONNECTED');
  assert.equal(readdirSync(f.folder).some(n=>n.startsWith('bili-')),false);
  f.configure({id:'rain',channel:'bilibili',remove:true});
  assert.equal(f.view('rain','bilibili').configured,false);
});

for (const [why,pattern] of [['Chrome fixture-secret',/浏览器/],['missing',/二维码/],['other fixture-secret',/扫码登录失败/]]) {
  test(`Bilibili connector failure is actionable and redacted (${pattern})`,async t=>{
    const f=biliFixture(t,{factory:async()=>{
      if (why!=='missing') throw Error(why);
      return {info:{qrDataUrl:'file:///fixture-secret'},waitForScan:()=>new Promise(()=>{}),close:async()=>{}};
    }});
    f.configure(bili);
    const c=await f.action('connect');
    assert.equal(c.status,'EXPIRED');assert.match(c.issue,pattern);
    assert.doesNotMatch(JSON.stringify(c),/fixture-secret|file:\/\//);
    assert.equal((await f.action('disconnect')).issue,undefined);
  });
}

test('a second persona cannot keep a duplicate Bilibili account or its browser profile',async t=>{
  const f=biliFixture(t);
  for (const who of ['rain','wave']) {
    f.configure({...bili,id:who,remember:true});
    await f.action('connect',who);await f.confirm();await f.action('check',who);
  }
  assert.equal(f.c().connected,true);
  assert.equal(f.c('wave').connected,false);
  assert.match(f.c('wave').issue,/占用/);
  assert.equal(readdirSync(f.folder).filter(n=>n.startsWith('bili-saved-')).length,1);
  await f.action('disconnect');
});

test('I11 real town and managed connectors expose QR only to the dedicated authenticated read',async t=>{
  const {openTown}=await import('../src/town.mjs');
  const {folder,host}=hostFixture(t);
  let starts=0;
  const adapter=companionBilibili({folder,worldInstanceId,connections:host.connections,
    loginSessionFactory:async()=>{
      starts++;
      const wait=Promise.withResolvers();
      return {info:{qrDataUrl:png,expiresAt:Date.now()+180000},waitForScan:()=>wait.promise,close:async()=>wait.resolve({success:false})};
    },feedBrowser:()=>assert.fail('no browsing')});
  const api=openTown({file:':memory:',worldInstanceId,projectId:'fixture',authorized:()=>true,automatic:false,
    card:{name:'Test',summary:'fixture'},world:{places:[{id:'study',name:'Room',neighbors:[]}],items:[]},
    companion:{plugin,access:host.access},connections:host.connections,adapters:{bilibili:adapter}});
  t.after(()=>api.close());host.attach(api);
  const call=async(path,body,status=200)=>{
    const r=await api.handle({path:'/town/'+path,method:body?'POST':'GET',headers:{'content-type':'application/json'},body});
    assert.equal(r.status,status);return r.body;
  };
  const adminCode='fixture password';
  let seq=0;
  const write=async(path,body)=>call(path,{...body,version:(await call('state')).version,requestId:`fixture-test-${++seq}`});
  await write('create',{id:'rain',name:'Rain',address:'Friend',avatar:'',profile:'synthetic',training:''});
  const saved=await write('connection',{...qq,adminCode});
  assert.equal(saved.people[0].channels[0].available,true);
  await write('connection',{...bili,adminCode});
  assert.equal(starts,0);
  await write('channel',{personaId:'rain',channel:'bilibili',action:'connect',adminCode});
  await api.pulse(false);
  const state=await call('state');
  assert.equal(starts,1);
  assert.equal(state.people[0].channels[1].status,'PENDING');
  assert.doesNotMatch(JSON.stringify([saved,state]),/fixture-hidden|peer_one|base64|fixture password/);
  const request={id:'rain',version:state.version};
  await call('qr',request,422);
  assert.deepEqual(await call('qr',{...request,adminCode}),{qr:png});
  await write('channel',{personaId:'rain',channel:'bilibili',action:'cancel',adminCode});
  await api.pulse(false);
  assert.deepEqual(await call('qr',{...request,adminCode,version:(await call('state')).version}),{});
});

const privateNames=folder=>readdirSync(folder).filter(n=>n.endsWith('.json')).sort();
const edit={...qq,appId:'2005678',appSecret:'edited-fixture-only',sandbox:false};
const remove={id:qq.id,channel:qq.channel,remove:true};

test('I11 receipt INSERT failure rolls back enrollment, creation, editing and removal across restarts',async t=>{
  const {openTown}=await import('../src/town.mjs');
  const {folder,load}=hostFixture(t);
  const file=join(folder,'fixture.sqlite');
  let host,api,seq=0;
  const reopen=async()=>{
    await api?.close();host?.close();
    host=load();
    api=openTown({file,worldInstanceId,projectId:'fixture',authorized:()=>true,automatic:false,
      card:{name:'Test',summary:'fixture'},world:{places:[{id:'study',name:'Room',neighbors:[]}],items:[]},
      companion:{plugin,access:host.access},connections:host.connections});
    host.attach(api);
  };
  await reopen();
  const db=new DatabaseSync(file);
  t.after(async()=>{db.close();await api.close();host.close();});
  const call=async(path,body,status=200)=>{
    const r=await api.handle({path:'/town/'+path,method:body?'POST':'GET',headers:{'content-type':'application/json'},body});
    assert.equal(r.status,status);return r.body;
  };
  const write=async(path,body)=>call(path,{...body,version:(await call('state')).version,requestId:`txn-test-${++seq}`});
  for (const id of ['rain','wave']) await write('create',{id,name:id,address:'Friend',avatar:'',profile:'synthetic',training:''});
  const adminCode='transaction fixture';
  const rows=()=>['town_channel_admin','town_commands','town_revision','town_connection_heads'].map(table=>db.prepare(`SELECT * FROM ${table}`).all());
  async function inject(config) {
    const state=await call('state'),before=rows(),names=privateNames(folder);
    const command={...config,version:state.version,requestId:`txn-test-${++seq}`,adminCode};
    db.exec(`CREATE TRIGGER reject_receipt BEFORE INSERT ON town_commands WHEN NEW.kind='connection'
      BEGIN SELECT RAISE(ABORT,'synthetic insert failure'); END`);
    const result=await call('connection',command,503);
    db.exec('DROP TRIGGER reject_receipt');
    assert.deepEqual(result,{error:'NEEDS_ATTENTION'});
    for (const restart of [false,true]) {
      if (restart) await reopen();
      const after=await call('state');
      assert.equal(after.channelAdmin,state.channelAdmin);
      assert.deepEqual(after.people.map(p=>p.channels),state.people.map(p=>p.channels));
      assert.deepEqual(rows(),before);
      assert.deepEqual(privateNames(folder),names);
    }
    return command;
  }
  const first=await inject(qq);
  assert.equal((await call('state')).channelAdmin,'setup');
  const created=await call('connection',first);
  assert.equal(created.channelAdmin,'required');
  assert.equal((await call('connection',first)).receiptId,created.receiptId);
  await write('connection',{...qq,id:'wave',appId:'3005678',adminCode});
  await write('connection',{...bili,adminCode});
  await inject(edit);
  await inject(remove);
  await inject({...bili,browse:true,remember:true});
  await inject({...remove,channel:'bilibili'});
  assert.equal(host.connections.view('rain','qq').appId,qq.appId);
  assert.throws(()=>host.connections.configure({...qq,id:'wave'}),{message:'CONFLICT'});
  const edited=await write('connection',{...edit,adminCode});
  assert.equal(edited.people.find(p=>p.id==='rain').channels[0].appId,edit.appId);
  await reopen();
  assert.equal(host.connections.view('rain','qq').appId,edit.appId);
  await write('connection',{...remove,adminCode});await reopen();
  assert.equal(host.connections.view('rain','qq').configured,false);
  assert.equal(host.connections.view('wave','qq').appId,'3005678');
  assert.equal(host.connections.view('rain','bilibili').browse,false);
  assert.equal(privateNames(folder).length,2);
  assert.doesNotMatch(JSON.stringify(rows()),/fixture-hidden|edited-fixture-only|peer_one|appSecret|privateIds|transaction fixture/);
});

test('bound creation, edit, removal and legacy cutover survive process exit on either side of COMMIT',t=>{
  const {folder,load,host}=hostFixture(t);
  const file=join(folder,'crash.sqlite');
  const options={file,worldInstanceId,projectId:'fixture'};
  const sibling={...qq,id:'wave',appId:'3005678'};
  host.connections.configure(sibling); // pre-pointer configuration
  host.close();
  const child=`
    import {hostConnections} from ${JSON.stringify(new URL('../src/town-connections.mjs',import.meta.url).href)};
    import {openStore} from ${JSON.stringify(new URL('../src/store.mjs',import.meta.url).href)};
    const {folder,options,config,commit}=JSON.parse(process.argv[1]);
    const {db}=openStore(options);
    const {connections}=hostConnections({folder,worldInstanceId:options.worldInstanceId});
    connections.bind(db);
    db.exec('BEGIN IMMEDIATE');
    connections.configure(config);
    if (commit) db.exec('COMMIT');
    // No settle, service close or database close.
    process.exit(0);`;
  const crash=(config,commit)=>{
    const p=spawnSync(process.execPath,['--input-type=module','-e',child,JSON.stringify({folder,options,config,commit})],
      {env:{},encoding:'utf8',timeout:5000});
    assert.equal(p.status,0);
  };
  const verify=(expected,other=sibling)=>{
    const store=openStore(options),h=load();
    try {
      h.connections.bind(store.db);
      assert.equal(h.connections.view('rain','qq').appId,expected?.appId);
      assert.equal(h.connections.view('wave','qq').appId,other.appId);
      assert.equal(privateNames(folder).length,expected?2:1);
      for (const name of privateNames(folder)) assert.equal(lstatSync(join(folder,name)).mode&0o777,0o600);
      assert.doesNotThrow(()=>{h.connections.settle();h.connections.settle();});
    } finally {h.close();store.close();}
  };
  for (const [command,before,after] of [[qq,null,qq],[edit,qq,edit],[remove,edit,null]]) {
    crash(command,false);verify(before);
    crash(command,true);verify(after);
  }
  const moved={...sibling,appId:'4005678'};
  crash(moved,false);verify(null);
  crash(moved,true);verify(null,moved);
  const store=openStore(options),h=load();
  try {
    h.connections.bind(store.db);
    h.connections.configure(qq); // direct host call with no enclosing transaction
    const current=privateNames(folder);
    store.db.exec('BEGIN IMMEDIATE');
    h.connections.configure(edit);
    h.connections.settle();
    assert.equal(h.connections.view('rain','qq').appId,qq.appId);
    store.db.exec('ROLLBACK');h.connections.settle();
    assert.deepEqual(privateNames(folder),current);
  } finally {h.close();store.close();}
  verify(qq,moved);
});

test('unsafe committed version fails closed for that role, never falls back to a stale secret',t=>{
  const {folder,host,load}=hostFixture(t);
  const store=openStore({file:join(folder,'unsafe.sqlite'),worldInstanceId,projectId:'fixture'});
  const {db}=store;
  t.after(store.close);
  host.connections.bind(db);
  host.connections.configure({...qq,id:'wave',appId:'3005678'});
  const [sibling]=privateNames(folder);
  host.connections.configure(qq);
  const old=privateNames(folder).find(n=>n!==sibling);
  db.exec('BEGIN IMMEDIATE');host.connections.configure(edit);db.exec('COMMIT');
  const name=privateNames(folder).find(n=>n!==sibling && n!==old);
  chmodSync(join(folder,name),0o644);
  assert.doesNotThrow(()=>host.connections.settle());
  const verify=h=>{
    assert.equal(h.connections.view('rain','qq').configured,false);
    assert.match(h.connections.view('rain','qq').issue,/不可用/);
    assert.equal(h.connections.view('wave','qq').appId,'3005678');
    assert.equal(h.access.availableFor('rain'),false);
    assert.throws(()=>h.connections.configure({...qq,id:'third'}),{message:'NOT_AVAILABLE'});
  };
  verify(host);host.close();
  const blocked=load();blocked.connections.bind(db);verify(blocked);blocked.close();
  chmodSync(join(folder,name),0o600);
  const restored=load();restored.connections.bind(db);
  assert.equal(restored.connections.view('rain','qq').appId,edit.appId);
  assert.deepEqual(privateNames(folder),[name,sibling].sort());
});
