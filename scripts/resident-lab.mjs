// Isolated single-operator loopback fixture. No installed path, service, model or account.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {acquireSlot} from './resident-slot.mjs';
import {residentSkin} from './resident-skin.mjs';
import {openStore} from '../src/store.mjs';
import {openCore} from '../src/core.mjs';
import {fixturePolicy} from '../src/gate.mjs';
import {coastExchange} from '../src/player-exchange.mjs';
import {isolatedPlayer} from '../src/player.mjs';

export const home={homeId:'home',boxId:'box'};
export function labWorld({file=':memory:',clock=Date.now,coast=false}={}) {
  const options={file,projectId:'ema-resident-lab',worldInstanceId:'coast-fixture',clock};
  const store=openStore(options);
  // Same synthetic-only route, attempt ceilings and no retries. Allow the real
  // scene and personal context to fit when tests supply a synthetic SDK event.
  const policy={...fixturePolicy,textBytes:16384,outputUnits:1024,taskBudget:120000,rootBudget:120000,
    personaBudget:120000,worldBudget:120000,sharedBudget:120000};
  let player,exchange;
  const bridge=coast?{grants:{sage:1,star:1,tide:1},notice:row=>exchange.notice(row),choices:id=>exchange.choices(id).slice(0,16),execute:(...args)=>exchange.execute(...args)}:undefined;
  const core=openCore({...options,store,policy,residentLab:true,coastExchange:bridge,residentPresent:source=>player?.presentAt(source)===true});
  const authority={purpose:'resident',projectId:store.projectId,worldInstanceId:store.worldInstanceId,
    runGeneration:1,permissionVersion:1,subject:'local-player',session:randomUUID(),mode:'running',writable:true,
    expires:clock()+3600000};
  try {
    if (!store.db.prepare('SELECT 1 FROM world_seed').get()) {
      core.advance(100);
      const actors=[{personaId:'sage',placeId:'terrace',name:'缪缪'}];
      if(coast) actors.push({personaId:'star',placeId:'square',name:'星渡'},{personaId:'tide',placeId:'beach',name:'小潮'});
      for(const {personaId,name} of actors)core.register({personaId,profile:name+'，海边小镇演练角色',
        tools:coast?['observe','say','move','rest','listen']:['observe','say']});
      core.seed({places:[
        {id:'home',name:'红瓦小屋',neighbors:['terrace']},
        {id:'terrace',name:'海景露台',neighbors:['home','beach','square']},
        {id:'beach',name:'潮池海岸',neighbors:['terrace','square']},
        {id:'square',name:'灯塔广场',neighbors:['terrace','beach',...(coast?['garden','market']:[])]},
        ...(coast?[{id:'market',name:'风铃工坊',neighbors:['square']},{id:'garden',name:'篱笆菜园',neighbors:['square']}]:[])
      ],actors,
      items:[{id:'shell',placeId:'beach',name:'粉贝壳'},{id:'shell2',placeId:'terrace',name:'白贝壳'}],
      objects:[{id:'box',name:'松木箱',placeId:'home',rule:1,shape:'storage',capacity:2,opened:true}]});
      core.setPlaceMeta('home',{isPrivate:true});
    }
    if(coast!==!!store.db.prepare("SELECT 1 FROM world_places WHERE id='market'").get())throw Error('LAYOUT_MISMATCH');
    player=isolatedPlayer(store,{...home,coast,exchange:bridge,authorize:()=>authority,publishResident:core.publishResident});
    if(coast)exchange=store.tx(()=>coastExchange(store,id=>player.reachable(id)));
    return {player,authority,core,store};
  } catch(e) {core.close();throw e;}
}

const pages=new Map(['index.html','player.css','player.js','scene.js','traveler.png'].map(name=>
  [name==='index.html'?'/':'/'+name,new URL('../examples/resident-lab/'+name,import.meta.url)]));
pages.set('/traveler-directions.png',new URL('../examples/resident-lab/dist/traveler-directions.png',import.meta.url));
for(const name of ['windchime','bedplot','rack','workbench','white-shell','hook','chest']){
  pages.set('/'+name+'.png',new URL(`../examples/resident-lab/art/${name}.png`,import.meta.url));
}
for(const name of ['renderer.js','pixi-view.js','dist/pixi.js','dist/study-garden.js','dist/study-room.js','dist/study-192.js']) {
  pages.set('/'+name,new URL('../examples/scene-lab/'+name,import.meta.url));
}
const media={html:'text/html',css:'text/css',js:'text/javascript',png:'image/png'};
// Only a confirmed rollback at the presence deadline can take this path. One
// cleanup pass, no command resubmission, no new clock tick or destination.
export function settleLab({store,player}){
  try { player.settle(); }
  catch(e) {
    if(e.message!=='Transaction fence failed' || !store.db.prepare(`SELECT 1 FROM player_binding b
      JOIN player_travel t ON t.actorId=b.actorId WHERE b.expires<=?`).get(store.now())) throw e;
    player.settle();
  }
}
export async function serveLab({slot,backup}={}){
  if(backup!==undefined && slot===undefined)throw Error('需要先指定演练槽');
  const disk=slot===undefined?null:acquireSlot(slot);
  let lab;
  try {
    lab=labWorld({coast:true,file:disk?.file});
    if(backup!==undefined)await disk.backup(lab.store,backup);
    return await listen(lab,disk);
  } catch(error){
    lab?.core.close();disk?.release();throw error;
  }
}
async function listen(lab,disk){
  let skin;
  try{skin=residentSkin();}catch{console.warn('秋色素材包不可用，保留原色常服。');}
  const {core,player,authority}=lab;
  let origin, timer, tick=lab.store.db.prepare('SELECT tick FROM world_clock WHERE singleton=1').get().tick, next=Date.now()+1000;
  const app=createServer(async (req,res)=>{
    const send=(status,body,type='application/json')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
        'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"});
      res.end(Buffer.isBuffer(body)?body:JSON.stringify(body));
    };
    if('http://'+req.headers.host!==origin || (req.headers.origin && req.headers.origin!==origin)) return send(403,{error:'来源不符'});
    if(req.method==='GET' && req.url==='/favicon.ico'){res.writeHead(204);res.end();return;}
    if(req.method==='GET' && skin?.has(req.url))return send(200,skin.get(req.url),'image/png');
    if(req.method==='GET' && pages.has(req.url)){
      try{return send(200,readFileSync(pages.get(req.url)),media[pages.get(req.url).pathname.split('.').at(-1)]);}
      catch{return send(404,{error:'本地素材不可用'});}
    }
    if(req.headers['x-ema-lab']!=='resident')return send(403,{error:'仅限本地演练'});
    try {
      if(req.method==='GET' && req.url==='/state') return send(200,{view:player.state()});
      if(req.method!=='POST' || !['/act','/receipt'].includes(req.url) || req.headers.origin!==origin ||
         req.headers['content-type']?.split(';')[0]!=='application/json') return send(400,{error:'操作不可用'});
      let body='';req.setEncoding('utf8');
      for await (const part of req){body+=part;if(body.length>2048)return send(413,{error:'请求过长'});}
      const command=JSON.parse(body);
      const receipt=req.url==='/act'?player.act(command):player.query(command.requestId);
      return send(200,{receipt,view:player.state()});
    } catch(e) {
      if(e.message==='FORBIDDEN' || e instanceof SyntaxError) return send(409,{error:'操作已过期，请重新查看现场。'});
      return send(503,{error:'结果未确认，请按原单核对。'});
    }
  });
  await new Promise((ok,fail)=>{app.once('error',fail);app.listen(0,'127.0.0.1',ok);});
  origin=`http://127.0.0.1:${app.address().port}`;
  timer=setInterval(()=>{
    try {
      if(Date.now()>=authority.expires) return clearInterval(timer);
      if(Date.now()<next){
        if(lab.store.db.prepare('SELECT 1 FROM player_travel').get())settleLab(lab);
        return;
      }
      next=Date.now()+1000;
      const progress=core.advance(++tick);
      if(progress.pending) throw Error('PENDING');
      settleLab(lab);
      core.drain();
      core.dispatchResidentWakes(); // queue only; no provider or scripted response
    }catch{clearInterval(timer);authority.writable=false;console.error('演练时钟已停，禁止继续写入。');}
  },40);
  let closing;
  return {origin,close(){
    clearInterval(timer);
    return closing??=new Promise(ok=>app.close(ok)).then(()=>{core.close();disk?.release();});
  }};
}
if(import.meta.main){
  const args=process.argv.slice(2);
  if(args[0]==='--')args.shift();
  if(args.length && !([2,4].includes(args.length) && args[0]==='--save' && (args.length===2 || args[2]==='--backup'))){
    console.error('用法：node scripts/resident-lab.mjs [--save 短槽名 [--backup 新槽名]]');process.exitCode=1;
  }else{
    const lab=await serveLab({slot:args[1],backup:args[3]});
    const mode=args.length?'独立临时槽，/tmp 清理后会丢失':'仅内存，停止服务后清空';
    console.log(`晴潮来信 · 居民演练（${mode}；未接角色模型）`,lab.origin);
    process.once('SIGINT',()=>lab.close());process.once('SIGTERM',()=>lab.close());
  }
}
