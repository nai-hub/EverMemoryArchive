import {join} from 'node:path';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const [, ,lib,bundle]=process.argv;
const sdk=join(lib,'node_modules/@prismshadow/penguin-core/dist');
const {readLibraryPackage,assertPluginWorkbenchesInstallable,installPluginWorkbenches,workbenchDataDir,workbenchesDir}=await import(join(sdk,'index.js'));
const plugin=readLibraryPackage(bundle);
assert.deepEqual(plugin.workbenches.map(w=>w.name),['ema-friends']);
await assertPluginWorkbenchesInstallable(process.cwd(),'demo','demo',[plugin]);
const project='default_project',agent='ema_leader',home=process.env.PENGUIN_HOME;
await assertPluginWorkbenchesInstallable(home,project,agent,[plugin]);
await installPluginWorkbenches(home,project,agent,plugin);
const wk=join(workbenchesDir(home,project,agent),'ema-friends');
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
  assert.equal((await main.handle({method:'GET',path:'/state'})).status,401);
  const {localArchive}=await import(join(wk,'lib/local.mjs'));
  const headers={'x-ema-pair':localArchive().pair};
  const get=()=>main.handle({method:'GET',path:'/state',headers});
  const send=(path,body)=>main.handle({method:'POST',path,body,headers});
  const first=await get();
  assert.equal(first.body.started,false);assert.equal(first.body.available,false);
  const start={requestId:randomUUID(),version:0,enabled:true,autonomy:false,thinking:'low'};
  const began=await send('/start',start);
  assert.equal(began.status,200);assert.equal(began.body.persona.name,'亚托莉');
  assert.equal(began.body.activity,null);assert.deepEqual(began.body.plans,[]);
  assert.deepEqual(await send('/start',start),began);
  assert.equal((await send('/message',{requestId:randomUUID(),version:1,text:'Hello'})).status,503);
  assert.equal((await send('/advance',{version:1})).status,404);
  assert.equal((await get()).body.usage.attempts,0);
  console.log('Penguin install and isolated boot verified · paired archive · no model configured, zero attempts');
} finally {tree.dispose();}
