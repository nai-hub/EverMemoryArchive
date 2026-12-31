// Offline preview for integration tests. No project identity, sessions or external transport.
import {harborAssets} from './harbor-assets.mjs';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {tmpdir,homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
// Source runs are explicit: never silently replace the packaged release gate.
export const sourcePreview=process.env.EMA_TOWN_SOURCE==='1';
const repo=join(import.meta.dirname,'..');
const folder=sourcePreview ? join(repo,'plugin/workbenches/ema-friends') :
  join(readFileSync(join(repo,'dist/friends-build.txt'),'utf8').trim(),'package/workbenches/ema-friends');
const lib=join(folder,sourcePreview?'lib':'lib-v0621');
const engine=sourcePreview?join(repo,'src'):join(lib,'engine');
import {openSolo} from '../src/solo.mjs';
const sdk=await import(join(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'),'node_modules/@prismshadow/penguin-core/dist/index.js'));
const {createHarborAccess}=await import(join(engine,'harbor-access.mjs'));
const {createHarborHost}=await import(join(engine,'harbor-host.mjs'));
const {openTown}=await import(join(engine,'town.mjs'));
const {characterCards}=await import(join(lib,'cards.mjs'));
const {avatar}=await import(join(engine,'town-identity.mjs'));
const {originalModel}=await import(join(engine,'town-models.mjs'));
const models=[originalModel,{...originalModel,id:'deepseek/deepseek-v4-pro',modelId:'deepseek-v4-pro',inputPrice:250000,outputPrice:500000}];
const plugin=await import(join(sourcePreview?repo:lib,'vendor/companion/qqbot.mjs'));
const {companionBilibili}=await import(join(engine,'town-bilibili.mjs'));
const {hostConnections}=await import(join(engine,'town-connections.mjs'));
export async function preview({town=false,choose,sceneTools=false,multiworld=false,worldClock,draft,harborOptions,harborFixture}={}) {
  const {sceneCatalogVersion} = sceneTools ? await import(join(engine,'tool-catalog.mjs')) : {};
  const dir=mkdtempSync(join(tmpdir(),'friends-ui-'));
  // The packaged host persists and validates fixture settings in the temp
  // directory. No platform transport or browser adapter is attached.
  const offline=()=>{throw Error('offline preview');};
  const worldInstanceId='seaside-town-1';
  const host=town && !multiworld && hostConnections({folder:dir,worldInstanceId,plugin,fetchImpl:offline,webSocketFactory:offline});
  const access=multiworld?{models,cards:characterCards(null,avatar)}:town?{connections:host.connections,companion:{plugin,access:host.access},
    adapters:{bilibili:companionBilibili({folder:dir,worldInstanceId,connections:host.connections,loginSessionFactory:offline,feedBrowser:offline})},authorized:()=>true,models,cards:characterCards(null,avatar)}:{pair:randomUUID()};
  const ui=town?folder:join(import.meta.dirname,'../plugin/workbenches/ema-friends');
  const read=name=>JSON.parse(readFileSync(join(lib,`${name}.json`)));
  let count=0;
  const options={projectId:'preview',file:join(dir,town?'town.sqlite':'solo.sqlite'),card:read('atori'),world:read('seaside'),sdk,...access,
    ...(sceneTools && {catalogVersion:sceneCatalogVersion}),
    generate:async ({wire,permit})=>{
      if (!permit(Buffer.byteLength(wire))) throw Error('DENIED');
      const input=JSON.parse(wire);
      const scene=JSON.parse(input.systemPrompt.split('\n').at(-1)).scene;
      const itemRef=scene.items.find(i=>i.uses?.includes('read'))?.itemRef;
      const record=choose?choose(sdk,scene,input.tools,input.messages.at(-1)):!town && count++===0?sdk.toolCall({name:'read',arguments:JSON.stringify({itemRef}),toolCallId:'reading'}):sdk.assistantText('收到啦。');
      return {inputUnits:1000,outputUnits:100,value:[record]};
    }};
  // Only the explicitly configured offline creator fixture has a draft route.
  const draftRoute=draft && (async()=>({model:originalModel,sdk,generate:async({wire,permit})=>{
    if (!permit(Buffer.byteLength(wire))) throw Error('DENIED');
    const worldPack=draft(JSON.parse(wire));
    return {inputUnits:500,outputUnits:800,value:[sdk.assistantText(JSON.stringify(worldPack))]};
  }}));
  const api=multiworld ? await (await import(join(engine,'universe.mjs'))).openUniverse({folder:dir,projectId:'preview',options,draftRoute,clock:worldClock})
    : (town?openTown:openSolo)(options);
  const mime={'town-glyphs.png':'image/png','town-scene.png':'image/png','town-overworld.webp':'image/webp','town.js':'text/javascript','town.html':'text/html','town.css':'text/css','town-sea.svg':'image/svg+xml','town-garden.svg':'image/svg+xml','index.html':'text/html','app.js':'text/javascript','style.css':'text/css','avatar.png':'image/png','window.svg':'image/svg+xml','icon.svg':'image/svg+xml','icon.webp':'image/webp'};
  // No credentials or live SDK route in the preview. Integration tests may
  // pass a synthetic provider explicitly, never through a browser parameter.
  if(harborFixture&&(!harborFixture.generate||!harborFixture.listModels))throw Error('Missing synthetic transport');
  const harbor=town && (harborOptions?createHarborHost(harborOptions):createHarborAccess({
    root:process.env.PENGUIN_HOME??join(homedir(),'.penguin/data'),projectId:'default_project',localSaves:true,
    ...(harborFixture&&{sdk,sdkPath:harborFixture.sdkPath,generate:harborFixture.generate,listModels:harborFixture.listModels})
  }));
  const generated=new Map();
  if(town){
    for(const path of harborAssets){
      const name=path.slice(3);
      mime[name]={'webp':'image/webp','js':'text/javascript','css':'text/css','txt':'text/plain'}[name.split('.').at(-1)];
    }
    if(sourcePreview) {
      const pixi=await (await import('./pixi-bundle.mjs')).pixiBundle({module:true});
      generated.set('town-pixi.js',pixi.bundle);
      generated.set('town-pixi.LICENSE.txt',pixi.license);
    }
  }
  let origin;
  const server=createServer(async(req,res)=>{
    const finish=(status,data='',type='application/json')=>{
      res.writeHead(status,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff',
        'content-security-policy':"default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});
      res.end(data);
    };
    try {
      if (`http://${req.headers.host}`!==origin || req.headers.origin && req.headers.origin!==origin ||
          req.method==='POST' && (req.headers.origin!==origin || req.headers['content-type']!=='application/json')) return finish(403);
      if (req.url==='/' && req.method==='GET') {res.writeHead(302,{location:town?'/ui/town.html':'/ui/index.html'});return res.end();}
      if (req.url.startsWith('/ui/') && req.method==='GET') {
        const file=req.url.slice(4);
        if (Object.hasOwn(mime,file) && ((file==='icon.svg' || file==='icon.webp') || file.startsWith('town')===town)) {
          if(sourcePreview && town && (file==='town-isle.js' || file==='town-isle.LICENSE.txt')){
            const {isleBundle}=await import('./isle-bundle.mjs');
            const {bundle,license}=await isleBundle({development:true});
            return finish(200,file.endsWith('.js')?bundle:license,mime[file]);
          }
          const bytes=generated.get(file)??readFileSync(join(ui,'ui',file));
          return finish(200,file==='index.html'?bytes.toString().replace('真实单人生活','离线界面测试').replace('对话上下文会发送给 Penguin DeepSeek V4 Flash。','当前仅有离线测试响应，正式工坊使用 Penguin DeepSeek V4 Flash。'):bytes,mime[file]);
        }
      }
      if (!req.url.startsWith('/api/')) return finish(404);
      // The import envelope holds a bounded base64 ZIP. Decode UTF-8 only
      // after joining chunks, including when a CJK character spans two reads.
      const max=multiworld && req.url==='/api/town/world/import' ? 23*1024*1024 :
        multiworld && ['/api/town/world-pack/validate','/api/town/world/create','/api/town/world/export'].includes(req.url) ? 8*1024*1024 : 262144;
      const chunks=[];let length=0;
      for await (const chunk of req) {
        length+=chunk.length;
        if (length>max) return finish(413);
        chunks.push(chunk);
      }
      const text=Buffer.concat(chunks).toString('utf8');
      // Original single-town fixtures still exercise their direct HTTP contract.
      if (town && !multiworld && req.method==='GET' && req.url==='/api/town/worlds')
        return finish(200,JSON.stringify({legacy:true,worlds:[{worldInstanceId}]}));
      const {pathname,searchParams}=new URL(req.url,origin);
      const route=harbor && pathname.startsWith('/api/harbor/')?harbor:api;
      const {status,body}=await route.handle({path:pathname.slice(4),query:Object.fromEntries(searchParams),method:req.method,headers:req.headers,body:text?JSON.parse(text):null});
      return finish(status,JSON.stringify(body));
    } catch {return finish(400);}
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  origin=`http://127.0.0.1:${server.address().port}`;
  return {origin,...(!town && access),close:async()=>{server.close();if(harbor)await harbor.close();await api.close();if(host) host.close();rmSync(dir,{recursive:true,force:true});}};
}
if (import.meta.main) {
  const game=process.argv.includes('--harbor');
  const app=await preview({town:true,multiworld:game});
  console.log(game?'EMA~异世界朋友收集 · 本机离线试玩':'浏览器回归专用 · 合成响应 · 临时存档',
    app.origin+(game?'/ui/town.html#harbor':''));
  const close=()=>void app.close();
  process.once('SIGINT',close);
  process.once('SIGTERM',close);
}
