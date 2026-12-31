import {join} from 'node:path';
import {readFileSync,readdirSync,chmodSync,existsSync} from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const [, ,lib,bundle]=process.argv;
const sdk=join(lib,'node_modules/@prismshadow/penguin-core/dist');
const {readLibraryPackage,assertPluginWorkbenchesInstallable,installPluginWorkbenches,workbenchDataDir,workbenchesDir}=await import(join(sdk,'index.js'));
const plugin=readLibraryPackage(bundle);
assert.equal(plugin.version,'0.6.21');
assert.deepEqual(plugin.workbenches.map(w=>w.name),['ema-friends']);
assert.equal(plugin.workbenches[0].version,'2026.12.31.1');
await assertPluginWorkbenchesInstallable(process.cwd(),'demo','demo',[plugin]);
const project='default_project',agent='ema_leader',home=process.env.PENGUIN_HOME;
await assertPluginWorkbenchesInstallable(home,project,agent,[plugin]);
await installPluginWorkbenches(home,project,agent,plugin);
const wk=join(workbenchesDir(home,project,agent),'ema-friends');
assert.deepEqual(readdirSync(wk).filter(name=>/^lib(?:-v\d+)?$/.test(name)),['lib-v0621']);
assert.ok(readFileSync(join(wk,'ui/town.html'),'utf8').includes('data-workbench-base'));
assert.ok(readFileSync(join(wk,'ui/town.js'),'utf8').includes(`APP_VERSION = '${plugin.version}'`));
assert.match(readFileSync(join(wk,'ui/town-isle.LICENSE.txt'),'utf8'),/^three@[^\n]+\n[\s\S]*Permission is hereby granted/);
assert.ok(!existsSync(join(wk,'ui/isle')));
const {parseManifest,bootModules}=await import(join(sdk,'kernel/index.js'));
const server=join(lib,'node_modules/@prismshadow/penguin-server/dist');
const chunk=readdirSync(server).find(n=>/^chunk-.*\.js$/.test(n) && readFileSync(join(server,n),'utf8').startsWith('// src/ifaces.json'));
const {ifaces_default:ifaces}=await import(join(server,chunk));
const hostDecl=ifaces.ifaces['@prismshadow/penguin-server#WorkbenchHost'];
const slot=ifaces.ifaces['@prismshadow/penguin-server#WebShell'].slots.sessionTabs;
const manifest=parseManifest(JSON.parse(readFileSync(join(wk,'package.json'))).penguin.modules[0]);
const mod=await import(join(wk,'index.ts'));
const host={dataPaths:()=>({dataDir:workbenchDataDir(home,project,agent,'ema-friends')})};
const root={manifest,create:mod.default.modules.Workbench.create,children:[]};
const tree=await bootModules(root,{ifaces,resources:{},published:{
  ifaces:{Host:{host:hostDecl},WebModule:{web:{name:'WorkbenchWebSlots',methods:{},slots:{sessionTabs:slot}}}},
  values:{Host:{host},WebModule:{web:{}}}}});
try {
  const main=tree.api('Workbench','main');
  const {folder}=await import(join(wk,'lib-v0621/local.mjs'));
  const headers={'content-type':'application/json','sec-fetch-site':'same-origin'};
  const worlds=async()=> (await main.handle({method:'GET',path:'/town/worlds'})).body;
  const get=()=>main.handle({method:'GET',path:'/town/state',headers});
  const send=(path,body)=>main.handle({method:'POST',path:'/town/'+path,body,headers});
  const initial=await worlds();
  assert.deepEqual(initial.worlds,[]);
  assert.deepEqual(initial.presets.map(p=>p.id),['preset.seaside','preset.cyber_loft','preset.arcane_courtyard']);
  // Exercise the installed module bridge before a managed world exists.
  // An isolated resident must not bootstrap the registry or inherit AI.
  const local={...headers,'x-ema-harbor':'v1'};
  const harbor=(op,body)=>main.handle({method:body?'POST':'GET',path:'/harbor/'+op,headers:local,body});
  for(const isle of [false,true]){
    const opened=await harbor('start',isle?{isle:true}:{});
    assert.equal(opened.status,200);
    assert.equal(opened.body.mode,'memory');
    assert.equal(opened.body.life.available,false);
    assert.equal(opened.body.view.present,false);
    local['x-ema-session']=opened.body.session;
    const requestId=randomUUID();
    const joined=await harbor('act',{requestId,ref:opened.body.view.join});
    assert.equal(joined.status,200);
    assert.equal(joined.body.view.present,true);
    assert.equal(joined.body.receipt.status,'committed');
    assert.equal(Boolean(joined.body.view.isle),isle);
    if(isle)assert.ok(joined.body.view.isle.map && joined.body.view.isle.edit);
    assert.deepEqual((await harbor('receipt',{requestId})).body.receipt,joined.body.receipt);
    assert.equal((await harbor('close',{})).body.closed,true);
    assert.equal((await harbor('state')).status,410);
    delete local['x-ema-session'];
    assert.deepEqual((await worlds()).worlds,[]);
  }
  const preset=initial.presets[1];
  const copy=await send('world/template',{presetId:preset.id,version:preset.version});
  assert.equal(copy.status,200);
  const shared=await send('world/export',{mode:'initial',worldPack:copy.body.worldPack});
  assert.equal(shared.status,200);
  const imported=await send('world/import',{archive:shared.body.archive});
  assert.deepEqual(imported.body.worldPack,copy.body.worldPack);
  assert.deepEqual((await worlds()).worlds,[]);
  assert.equal(existsSync(join(folder,'town.sqlite')),false);
  assert.equal((await send('world/create',{requestId:randomUUID(),presetId:initial.presets[0].id,version:initial.presets[0].version})).status,200);
  const [instance]=(await worlds()).worlds;
  Object.assign(headers,{'x-ema-world':instance.worldInstanceId,'x-ema-scope':instance.scope,'x-ema-generation':String(instance.runGeneration)});
  const first=await get();
  assert.equal(first.status,200);
  const scene=await main.handle({method:'GET',path:'/town/world/scene',headers});
  assert.equal(scene.status,200);
  assert.equal(scene.body.schema,'ema.scene/v1');
  assert.equal(scene.body.worldInstanceId,instance.worldInstanceId);
  assert.deepEqual(scene.body.actors,[]);
  assert.equal((await main.handle({method:'POST',path:'/harbor/start',
    headers:{...headers,'x-ema-harbor':'v1'},body:{}})).status,403);
  assert.equal(existsSync(join(folder,'owner.pair')),false);
  assert.deepEqual(first.body.people,[]);assert.equal(first.body.available,false);
  assert.deepEqual(first.body.cards.map(c=>c.name),['亚托莉','大肥鱼','苍星怜']);
  assert.deepEqual(first.body.models,[]);
  const start={requestId:randomUUID(),version:0,id:'sea',name:'小海',address:'朋友',profile:'爱读书',avatar:'',training:''};
  const began=await send('create',start);
  assert.equal(began.status,200);assert.equal(began.body.people[0].name,'小海');
  assert.deepEqual(began.body.world.plans,[]);
  assert.equal(began.body.shared.pending,0);
  const {usage,settings}=began.body.people[0];
  assert.equal(began.body.budgetMode,'observe');
  assert.deepEqual(Object.keys(settings).sort(),['chatModel','lifeModel','sharing','thinking']);
  assert.deepEqual(began.body.shared,{attempts:0,spent:0,month:0,monthReserved:0,pending:0});
  assert.equal(usage.pending,0);assert.equal(usage.unknown,0);assert.deepEqual(usage.quotes,{});
  assert.equal((await send('create',start)).body.receiptId,began.body.receiptId);
  assert.equal((await send('message',{requestId:randomUUID(),version:1,room:began.body.people[0].session,text:'Hello',mention:null})).status,503);
  assert.equal((await send('advance',{version:1})).status,404);
  assert.equal((await get()).body.people[0].usage.attempts,0);
  assert.equal(began.body.people[0].channels.find(c=>c.channel==='bilibili').status,'DISCONNECTED');
  assert.equal(began.body.people[0].channels.find(c=>c.channel==='qq').status,'UNAVAILABLE');
  assert.equal(began.body.channelAdmin,'setup');
  const command=async(path,values)=>{
    const response=await send(path,{id:'sea',requestId:randomUUID(),version:(await get()).body.version,...values});
    assert.equal(response.status,200,path+' '+(response.body?.error??''));return response.body;
  };
  assert.equal((await send('budget',{id:'sea',requestId:randomUUID(),version:began.body.version})).status,404);
  const policy=await command('settings',settings);
  assert.deepEqual(policy.people[0].settings,settings);
  const read={id:'sea',version:policy.version,before:0};
  assert.ok((await send('growth',{schemaVersion:2,id:read.id,tab:'profile',cursor:null})).body.items.length);
  assert.deepEqual((await send('ledger',{...read,model:'',kind:'all',from:'',to:''})).body.items,[]);
  // The Node permission model forbids fsync even in a permitted folder.
  // This fixture checks rollback. The offline SDK rehearsal verifies commits.
  const rejected=await send('connection',{id:'sea',version:policy.version,requestId:randomUUID(),adminCode:randomUUID(),
    channel:'bilibili',remember:false,browse:false,remove:false});
  assert.equal(rejected.status,404);assert.equal(rejected.body.error,'NOT_AVAILABLE');
  assert.equal((await get()).body.channelAdmin,'setup');
  assert.equal((await get()).body.people[0].usage.attempts,0);
  assert.equal(readdirSync(folder).some(n=>n.startsWith('bili-')),false);
  assert.ok(folder.startsWith(process.cwd()+'/'));
  chmodSync(folder,0o755);
  try {assert.equal((await get()).status,403);} finally {chmodSync(folder,0o700);}
  assert.equal((await get()).status,200);
  console.log('Penguin install and isolated boot verified · town + harbor + isle · no model configured, zero attempts');
} finally {tree.dispose();}
