// Rehearse the actual release in a disposable Penguin home. Do not pass
// a real project path to install, recovery or the compiled workbench.
import {mkdtempSync,mkdirSync,rmSync,readdirSync,existsSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {tmpdir,homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const repo=resolve(import.meta.dirname,'..');
const previous=join(repo,'dist/ema-friends-CWfRyu/package');
// Workers inherit --import, including the ones inspecting the synthetic model routes.
const offline='data:text/javascript,'+encodeURIComponent(`
  import {Socket} from 'node:net';
  Socket.prototype.connect=globalThis.fetch=()=>{throw Error('Network disabled');};
`);
if (!process.argv[2]) {
  function rehearse(mode) {
    const dir=mkdtempSync(join(tmpdir(),'ema-rehearsal-'));
    try {
      execFileSync(process.execPath,['--import',offline,import.meta.filename,mode],{cwd:dir,stdio:'inherit',timeout:60000,env:{
        HOME:dir,TMPDIR:dir,PENGUIN_HOME:join(dir,'host'),PENGUIN_MACHINE_HOME:join(dir,'machine'),
        PENGUIN_LIB:resolve(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'))}});
    } finally {rmSync(dir,{recursive:true,force:true});}
  }
  rehearse('isolated');
  if (existsSync(previous)) rehearse('online-054');
  else console.log('0.5.4 online rehearsal skipped · CWfRyu package absent');
} else {
  const online=process.argv[2]==='online-054';
  assert.ok(online || process.argv[2]==='isolated');
  assert.match(process.cwd(),/\/ema-rehearsal-[a-zA-Z0-9]{6}$/);
  assert.equal(process.env.HOME,process.cwd());assert.equal(process.env.PENGUIN_HOME,resolve('host'));
  assert.equal(process.env.PENGUIN_MACHINE_HOME,resolve('machine'));
  assert.ok(process.execArgv.includes(offline));
  const {root,projectId,agentId,folder,sdkPath}=await import('../plugin/workbenches/ema-friends/lib/local.mjs');
  const sdk=await import(sdkPath);
  const {release,readBundle}=await import('./friends-release.mjs');
  const {acquireWriter,withMaintenance}=await import('../src/town-maintenance.mjs');
  const {recoverTown}=await import('../src/town-archive.mjs');
  const bundle=readBundle(join(repo,'dist'));
  const base=sdk.workbenchesDir(root,projectId,agentId),target=join(base,'ema-friends');
  const run=options=>release({sdk,root,projectId,agentId,folder,bundle,withMaintenance,...options});
  mkdirSync(dirname(base),{recursive:true});
  const solo=join(repo,'dist/ema-friends-upXshy/package');
  const legacy=!online && existsSync(solo);
  const host={dataPaths:()=>({dataDir:sdk.workbenchDataDir(root,projectId,agentId,'ema-friends')})};
  const currentService=()=>import(join(target,'lib-v055/service.mjs'));
  const oldService=()=>import(join(target,'lib-v054/service.mjs'));
  const flash='deepseek/deepseek-v4-flash',pro='deepseek/deepseek-v4-pro';
  const defaults={chatModel:flash,lifeModel:flash};
  if (online) {
    const config=sdk.projectConfigPath(root,projectId);
    assert.equal(config,resolve('host','projects',projectId,'.project_config.toml'));
    mkdirSync(dirname(config),{recursive:true});
    writeFileSync(config,`[providers.deepseek]
client_type = "deepseek-official"
api_key = "fixture-only-key"
${[flash,pro].map(route=>`
[[models]]
provider = "deepseek"
model_id = "${route.split('/')[1]}"
context_window = 1000000
max_output_tokens = 8192

[models.pricing]
unit = "usd_per_mtok"
cache_read = 0.1
cache_write = 0.14
output = 0.28
`).join('')}`,{flag:'wx',mode:0o600});
  }
  let api;
  function assertWriterHeld() {
    // Release the probe immediately if exclusion unexpectedly fails.
    assert.throws(()=>acquireWriter(folder)(),/WRITER_BUSY/);
  }
  const verified=new Set();
  function verifyNewBackups(people,version) {
    const names=readdirSync(join(folder,'backups')).filter(name=>!verified.has(name));
    assert.ok(names.length,'Expected a fresh backup for this switch');
    for (const name of names) {
      const result=recoverTown({folder,projectId,worldInstanceId:'seaside-town-1',name});
      assert.equal(result.status,'verified');
      assert.equal(result.counts.town_people,people);
      assert.equal(result.counts.gate_attempt,0);
      assert.equal(result.version,version);
      verified.add(name);
    }
  }
  async function switchOnline(version) {
    assertWriterHeld();
    const result=await run({apply:true});
    assert.equal(result.from,'0.5.4');
    assert.equal(result.to,'0.5.5');
    assert.deepEqual(readdirSync(target).filter(name=>name.startsWith('lib')),['lib-v055']);
    assertWriterHeld();
    verifyNewBackups(1,version);
    // Mimic Penguin starting the new module before disposing the old one.
    const {service}=await currentService();
    const replacement=service(host);
    try {
      const early=await Promise.race([replacement.then(()=>true),delay(2300,false)]);
      assert.equal(early,false,`Replacement started while ${result.from} held the writer`);
      assertWriterHeld();
    } finally {
      await api.close();
      api=await replacement;
    }
    assertWriterHeld();
  }
  async function state() {
    const res=await api.handle({path:'/town/state',method:'GET'});
    assert.equal(res.status,200);return res.body;
  }
  // Compare the fields retained in observation mode and the entire usage history.
  function checkContinuity(current,previous) {
    assert.equal(current.version,previous.version);
    assert.equal(current.shared.pending,0);
    assert.equal(current.budgetMode,'observe');
    assert.deepEqual(current.shared,{attempts:0,spent:0,month:0,monthReserved:0,pending:0});
    assert.equal(previous.shared.pending,0);
    assert.equal(current.people.length,1);
    const person=current.people[0];
    const {pending:amount,unknown,quotes,...usage}=person.usage;
    assert.equal(amount,0);assert.equal(unknown,0);assert.deepEqual(quotes,{});
    assert.equal(usage.attempts,0);
    const {settings,baseline,...rest}=previous.people[0];
    const {chatModel,lifeModel,thinking,sharing}=settings;
    assert.deepEqual(person,{...rest,baseline:baseline??{source:'unknown',lockVersion:null},settings:{chatModel,lifeModel,thinking,sharing}});
    for (const snapshot of [previous,current]) {
      assert.deepEqual(snapshot.models.map(m=>m.id).sort(),[flash,pro]);
      assert.ok(snapshot.models.every(m=>Number.isFinite(m.reservation) && m.reservation>0));
    }
  }
  async function post(op,version,fields) {
    const res=await api.handle({method:'POST',path:'/town/'+op,headers:{'content-type':'application/json'},
      body:{requestId:randomUUID(),version,...fields}});
    assert.equal(res.status,200);return res.body;
  }
  try {
    if (online || legacy) {
      const plugin=sdk.readLibraryPackage(online?previous:solo);
      assert.equal(plugin.version,online?'0.5.4':'0.2.0');
      await sdk.installPluginWorkbenches(root,projectId,agentId,plugin);
    }
    const plan=await run();assert.equal(plan.action,online || legacy?'upgrade':'install');
    assert.equal(plan.to,'0.5.5');
    // Verify the installed tree before loading it. Keep its ESM graph resident across the switch.
    if (online) api=await (await oldService()).service(host);
    else {
      if (legacy) await import(join(target,'lib/service.mjs'));
      await run({apply:true});
      api=await (await currentService()).service(host);
    }
    assertWriterHeld();
    const initial=await state();assert.deepEqual(initial.people,[]);
    const created=await post('create',initial.version,{id:'sea',name:'小海',address:'朋友',profile:'海边读书',training:'',avatar:''});
    const settings={thinking:created.people[0].settings.thinking,sharing:false,...defaults};
    await post('settings',created.version,{id:'sea',...settings});
    const before=await state();
    assert.deepEqual(before.people.map(p=>p.id),['sea']);
    assert.deepEqual(before.people[0].settings,settings);
    let expected=before;
    if (online) {
      // 0.5.4 already observes costs and stores both model choices.
      const life={...settings,chatModel:flash,lifeModel:pro};
      const first=await post('settings',before.version,{id:'sea',...life});
      const policy={budget:0.25,limit:0,leisure:0,monthlyLimit:1200,enabled:false,hardBudget:true,
        monthlyBudget:25,monthlyLeisure:0,sharedBudget:null,sharedLimit:null,rate:7.25,taskBudget:1};
      const original=first;
      assert.deepEqual(original.people[0].settings,life);
      await switchOnline(original.version);
      const upgraded=await state();
      checkContinuity(upgraded,original);
      assert.ok(!original.world.items.some(i=>i.kind==='vessel'));
      assert.ok(upgraded.world.items.some(i=>i.kind==='vessel' && i.portions===2));
      assert.equal(upgraded.world.items.filter(i=>i.kind==='storage').length,1);
      assert.ok(original.world.items.every(i=>upgraded.world.items.some(j=>j.id===i.id)));
      const selected={chatModel:pro,lifeModel:flash};
      const configured={sharing:false,thinking:upgraded.models.find(m=>m.id===pro).thinking[0]};
      const second=await post('settings',upgraded.version,{id:'sea',...configured,...selected});
      // A still-open old UI cannot overwrite the stored model choices or reactivate caps.
      const saved=await post('settings',second.version,{id:'sea',budget:0.25,leisure:0,limit:0,...configured});
      assert.deepEqual(saved.people[0].settings,{...configured,...selected});
      const disabled=await api.handle({method:'POST',path:'/town/budget',headers:{'content-type':'application/json'},
        body:{id:'sea',requestId:randomUUID(),version:saved.version,...policy}});
      assert.equal(disabled.status,404);
      assert.equal((await state()).version,saved.version);
      const plan=await run({rollback:true});
      assert.equal(plan.to,'0.5.4');assert.equal(plan.rollbackBlocked,true);
      await assert.rejects(run({apply:true,rollback:true}),/INCOMPATIBLE_TOWN_ROLLBACK/);
      expected=await state();
      await api.close();
      await assert.rejects(run({apply:true,rollback:true}),/INCOMPATIBLE_TOWN_ROLLBACK/);
      api=await (await currentService()).service(host);
    } else {
      if (legacy) await assert.rejects(run({apply:true,rollback:true}),/WRITER_BUSY/);
      await api.close();
      if (legacy) {
        assert.equal((await run({rollback:true})).to,'0.2.0');
        await run({apply:true,rollback:true});
        assert.equal((await run()).from,'0.2.0');
        await run({apply:true});
      } else await withMaintenance(folder,()=>{});
      verifyNewBackups(1,before.version);
      api=await (await currentService()).service(host);
    }
    assert.equal((await run()).action,'verify');
    assertWriterHeld();
    const after=await state();
    if (online) checkContinuity(after,expected);
    else assert.deepEqual(after.people,expected.people);
    assert.equal(after.version,expected.version);assert.equal(after.people[0].usage.attempts,0);
    assert.equal(existsSync(join(folder,'solo.sqlite')),false);
    const adminCode=randomUUID();
    const platforms=[{channel:'qq',appId:'1001234',appSecret:'fixture-hidden',privateIds:['peer_one'],shareTarget:'',sandbox:true},
      {channel:'bilibili',remember:false,browse:false}];
    const change=async options=>{
      const snapshot=await post('connection',(await state()).version,{id:'sea',adminCode,...options});
      assert.equal(snapshot.channelAdmin,'required');
      assert.equal(snapshot.people[0].channels.find(c=>c.channel===options.channel).configured,!options.remove);
      assert.ok(!JSON.stringify(snapshot).includes('fixture-hidden'));
    };
    for(const options of platforms) await change({...options,remove:false});
    await api.close();api=await (await currentService()).service(host);
    const loaded=await state();assert.equal(loaded.channelAdmin,'required');
    assert.ok(loaded.people[0].channels.every(c=>c.configured && !c.connected));
    for(const {channel} of platforms) await change({channel,remove:true});
    assert.equal((await state()).people[0].usage.attempts,0);
    const scenario=online?'0.5.4 online → 0.5.5 · incompatible rollback blocked · reopen':legacy?'0.2.0 → 0.5.5 → 0.2.0 → 0.5.5':'0.5.5 install + reopen';
    await api.close();
    acquireWriter(folder)();
    console.log(scenario,'· single writer · same role and settings · zero attempts · verified backups',verified.size);
    if (online && existsSync(join(repo,'dist/ema-friends-rqflfz/package'))) await rehearseHold(sdk,target);
  } finally {await api?.close();}
}

// Use the two verified package engines on a separate fixture. Only the old gate
// creates the disputed charge. Never edit an attempt or touch the service DB.
async function rehearseHold(sdk,target) {
  const {DatabaseSync}=await import('node:sqlite');
  const oldLib=join(repo,'dist/ema-friends-rqflfz/package/workbenches/ema-friends/lib-v050');
  const {openTown:openOld}=await import(join(oldLib,'engine/town.mjs'));
  const {default:card}=await import(join(oldLib,'atori.json'),{with:{type:'json'}});
  const {default:world}=await import(join(oldLib,'seaside.json'),{with:{type:'json'}});
  const file=resolve('hold.sqlite'),amount=1.588224;
  assert.equal(existsSync(file),false);
  const route={id:'fixture/chat',provider:'fixture',modelId:'chat',thinking:['high'],
    contextWindow:1000000,inputPrice:1580032,outputPrice:4000000};
  let ms=Date.UTC(2026,10,7),calls=0;
  const args={sdk,file,projectId:'demo',card,world,models:[route],automatic:false,clock:()=>ms,authorized:()=>true,
    async generate({model,wire,permit}) {
      calls++;
      assert.equal(model.id,route.id);
      assert.equal(permit(Buffer.byteLength(wire)),true);
      if (calls===1) throw Error('fixture transport lost after permit');
      assert.equal(calls,2);
      return {value:[sdk.assistantText('收到啦。')],inputUnits:1000,outputUnits:52};
    }};
  let town=openOld(args),session;
  async function call(op,body) {
    const res=await town.handle({method:body?'POST':'GET',path:'/town/'+op,headers:{'content-type':'application/json'},body});
    assert.equal(res.status,200,op+' '+(res.body?.error??''));return res.body;
  }
  const send=async(op,fields)=>call(op,{requestId:randomUUID(),version:(await call('state')).version,...fields});
  function disputed() {
    const db=new DatabaseSync(file,{readOnly:true});
    try {
      return db.prepare(`SELECT g.*,h.bytes,h.submittedAt FROM gate_attempt g JOIN gate_handoff h USING(id)
        WHERE g.state='unknown'`).all();
    } finally {db.close();}
  }
  try {
    session=(await send('create',{id:'sea',name:'小海',address:'朋友',profile:'海边读书',training:'',avatar:''})).people[0].session;
    await send('budget',{id:'sea',enabled:true,hardBudget:true,rate:7.25,budget:1,leisure:5,limit:200,
      monthlyBudget:150,monthlyLeisure:5,monthlyLimit:3000,taskBudget:null,sharedBudget:20,sharedLimit:200});
    ms+=1801000;
    assert.equal(await town.pulse(),'NEEDS_ATTENTION');
    const old=await call('state');
    assert.equal(calls,1);assert.equal(old.unknown,1);assert.equal(old.shared.attempts,1);
    assert.equal(old.people[0].usage.leisure,amount);
  } finally {await town.close();}
  const hold=disputed();
  assert.equal(hold.length,1);assert.equal(hold[0].actual,null);
  assert.equal(hold[0].input_units,1000000);assert.equal(hold[0].worst,1588224);

  const {openTown}=await import(join(target,'lib-v055/engine/town.mjs'));
  town=openTown(args);
  async function checkHold(attempts) {
    const snapshot=await call('state'),person=snapshot.people[0],usage=person.usage;
    assert.equal(snapshot.available,true);assert.equal(snapshot.unknown,1);
    assert.equal(snapshot.shared.pending,amount);assert.equal(snapshot.shared.attempts,attempts);
    assert.equal(person.session,session);assert.equal(snapshot.budgetMode,'observe');assert.equal('budget' in person.settings,false);
    assert.equal(usage.unknown,1);assert.equal(usage.pending,amount);
    assert.equal(usage.leisure,amount);assert.equal(usage.monthReserved,amount);
    assert.equal(calls,attempts);assert.deepEqual(disputed(),hold);
    return snapshot;
  }
  try {
    await town.pulse();
    await checkHold(1);
    await send('message',{room:session,text:'新的来信',mention:null});
    assert.equal(await town.pulse(),'completed');
    await town.pulse();
    const after=await checkHold(2),{usage}=after.people[0];
    assert.equal(after.messages.at(-1).text,'收到啦。');
    assert.equal(usage.quotes.base.denied,false);assert.ok(usage.quotes.base.amount<1);
    assert.deepEqual(usage.ledger.map(({kind,state,cost})=>[kind,state,cost]),
      [['base','settled',0.001789],['leisure','unknown',amount]]);
  } finally {await town.close();}
  console.log('0.5.0 → 0.5.5 · hold.sqlite · $1.588224 unchanged · independent chat settled · two simulated attempts, no replay');
}
