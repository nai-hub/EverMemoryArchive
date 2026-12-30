// Isolated single-operator loopback fixture. No installed path, service, model or account.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {acquireSlot} from './resident-slot.mjs';
import {residentSkin} from './resident-skin.mjs';
import {labWorld,settleLab} from '../src/harbor-world.mjs';
export {home,labWorld,settleLab} from '../src/harbor-world.mjs';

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
