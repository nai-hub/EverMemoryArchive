// A drawing surface only. No world reader, account, writable command, text or
// storage. The caller supplies individual visible poses in stage coordinates.
import {summerAir,responseArt} from './town-breeze.js';

const W=1360,H=765,TAU=2*Math.PI;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const fixed=new Set(['lane','quay','day','room','kitchen','attic','hill','tide','props','cast']);
const pixel=192;
const boat=[1062,441];
const glints={
  attic:[],kitchen:[[1140,298,1282,330]],
  lane:[[1052,427,1223,477],[1180,481,1302,513]],
  quay:[[1034,100,1300,290],[1187,297,1358,457],[1020,568,1348,678],[931,506,1045,582]],
  hill:[[1102,30,1345,199],[1180,255,1356,396],[1020,650,1342,755]],
  room:[[368,284,470,321],[777,290,885,337],[1184,286,1341,333],[1212,403,1355,468]],
  tide:[[1138,25,1349,251],[1163,310,1351,633],[1065,649,1346,760]]
};
glints.day=glints.room;
const stations={
  quay:[],
  hill:[[8,862,402,213],[6,576,422,114],[5,342,686,98],[34,811,323,112]],
  tide:[[10,958,493,157]],
  room:[[3,596,527,103],[4,706,343,34]]
};
stations.day=stations.room;
const silhouettes={traveler:0,sage:0,star:1,tide:2,guest:3};
const sizes={lane:153,quay:143,room:187,day:187,kitchen:168,attic:168,tide:122,hill:108};
function frac(i) {const n=Math.sin(47.231*i+17.7)*21231.426;return n-Math.floor(n);}
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

// Presentation interpolation of already acknowledged segments only. A frame
// never starts a journey or resolves contact with another resident.
function pose(at,t) {
  const m=at.motion;
  if(!m)return at;
  const walked=clamp(1-(m.remainingMs-t)/m.durationMs,0,1);
  let s=0;
  for(let i=1;i<m.path.length;i++)s+=dist(m.path[i],m.path[i-1]);
  let p=s*walked;
  for(let i=1;i<m.path.length;i++){
    const a=m.path[i-1], b=m.path[i], length=dist(a,b);
    if(p<=length||i===m.path.length-1){
      const dx=b.x-a.x,dy=b.y-a.y,f=clamp(p/(length||1),0,1);
      return {...at,x:a.x+dx*f,y:a.y+dy*f,running:m.run,moving:walked<1,
        facing:Math.abs(dx)>Math.abs(dy)?(dx>0?'E':'W'):(dy>0?'S':'N')};
    }
    p-=length;
  }
  return at;
}

async function decode(name,signal){
  const url=new URL('./town-'+name+'.webp',import.meta.url);
  try{
    if(typeof createImageBitmap==='function'){
      const file=await fetch(url,{mode:'same-origin',signal});
      if(!file.ok)return null;
      return await createImageBitmap(await file.blob(),{premultiplyAlpha:'premultiply'});
    }
    const image=new Image();
    image.src=url.href;await image.decode();return image;
  }catch{return null;}
}

export async function makePier(canvas,{signal,fail,painted}) {
  // Only after the player opens the harbor. Start the three public title
  // assets while the engine loads and the browser starts its WebGL context.
  const ctrl=new AbortController();
  const opening=new Map(['props','cast','lane'].map(name=>[name,decode(name,ctrl.signal)]));
  function discard(){
    ctrl.abort();
    for(const task of opening.values())void task.then(image=>image?.close?.());
    opening.clear();
  }
  const engine=await import('./town-pixi.js').catch(error=>{discard();throw error;});
  if(signal.aborted){discard();return;}
  const {Container,Sprite,Texture,ImageSource,WebGLRenderer,Rectangle}=engine;
  const renderer=new WebGLRenderer();
  const stage=new Container(),textures=new Map(),loading=new Map();
  let dead=false,frameId,prev=0,sprites=0,now=0,origin=0,elapsed=0,wind=0;
  let effect,scene,shown,viewport,frameTime=0,zoom=1,lens=1,pan=null,focus=null,advance=0,lastPlayer;
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const stopped=()=>dead||signal.aborted;
  function destroy(){
    if(dead)return;
    dead=true;cancelAnimationFrame(frameId);discard();
    signal.removeEventListener('abort',destroy);
    stage.destroy({children:true});
    for(const item of textures.values())item.drop();
    textures.clear();loading.clear();
    try{renderer.destroy();}catch{ /* Partially initialized context. */ }
    canvas.width=canvas.height=0;scene=shown=undefined;
  }
  function lost(event){event?.preventDefault();destroy();fail();}
  try{
    await renderer.init({canvas,width:1,height:1,antialias:false,backgroundAlpha:0,
      resolution:1,roundPixels:false,skipExtensionImports:true,preference:'webgl',powerPreference:'low-power'});
    if(stopped()){destroy();return;}
    signal.addEventListener('abort',destroy,{once:true});
    canvas.addEventListener('webglcontextlost',lost,{signal:ctrl.signal});
  }catch(error){destroy();throw error;}
  async function load(name){
    if(!fixed.has(name))throw Error('Unknown painting');
    if(textures.has(name))return;
    if(loading.has(name))return loading.get(name);
    const job=(async()=>{
      const task=opening.get(name)??decode(name,ctrl.signal);
      opening.delete(name);
      const image=await task;
      const atlas=name==='props'||name==='cast';
      if(stopped()||(!atlas&&scene?.plate!==name)){image?.close?.();return;}
      const [width,height]=name==='props'?[1536,1536]:name==='cast'?[768,1920]:[1920,1080];
      if(image?.width!==width||image.height!==height){
        image?.close?.();throw Error('Damaged painting');
      }
      const source=new ImageSource({resource:image,width,height,scaleMode:'linear'});
      const frames=[];
      if(atlas){
        for(let y=0;y<height;y+=pixel)for(let x=0;x<width;x+=pixel){
          frames.push(new Texture({source,frame:new Rectangle(x+1,y+1,pixel-2,pixel-2)}));
        }
      }else frames.push(new Texture({source}));
      textures.set(name,{frames,drop(){for(const f of frames)f.destroy(false);source.destroy();image.close?.();}});
    })();
    loading.set(name,job);
    try{await job;}finally{loading.delete(name);}
  }
  function add(kind,i,x,y,w,h,alpha=1,rotation=0,anchor=.5,ay=.5,tint=0xffffff){
    if(alpha<=0||!Number.isFinite(w)||!Number.isFinite(h))return;
    const s=stage.children[sprites++]??stage.addChild(new Sprite());
    s.visible=true;s.texture=textures.get(kind).frames[i];
    s.anchor.set(anchor,ay);s.position.set(x,y);s.rotation=rotation;
    s.width=w;s.height=h;s.alpha=Math.min(1,alpha);s.tint=tint;
  }
  const prop=(id,...args)=>add('props',id,...args);
  function shade(x,y,r=68,a=.68){prop(48,x,y,r,r*.335,a);}
  function light(x,y,size,alpha){prop(49,x,y,size,size,alpha);}
  function effects(t,name){
    const water=glints[name];
    for(let i=0;i<water.length*16;i++){
      const [x1,y1,x2,y2]=water[i%water.length];
      const q=(t*(.21+.25*frac(i+224))+frac(i+53))%1;
      const x=x1+(x2-x1)*frac(i+75)+q*17;
      const y=y1+(y2-y1)*frac(i+378)+Math.cos(t+i*2)*2;
      const a=Math.sin(q*Math.PI)**3;
      const r=5+frac(i+32)*13;
      if(i%5===1){
        prop(50,x,y,r*3,r*3,a*.42);
        prop(52,x,y,r*a,r*a,.95*a);
      }else prop(53,x,y,r*1.9,r,a*.66);
    }
    if(name==='quay'){
      const bob=Math.sin(t*1.8)*2.1+Math.sin(t*3.1)*.68;
      const [x,y]=boat;
      prop(48,x+89,y+66,213,72,.55,.26);
      for(let i=0;i<3;i++){
        const f=(i/3+t*.34)%1;
        prop(51,x+89,y+63,161+f*43,47+f*31,.31*(1-f),.29);
      }
      // Rigid hull, with the line joining its cleat to the fixed dock post.
      const dx=50+Math.sin(t*.8)*2,dy=26+bob;
      prop(43,1147,435,Math.hypot(dx,dy)+1,2,.88,Math.atan2(dy,dx),0,.5);
      prop(15,x+90+Math.sin(t*.8)*2,y+49+bob,189,189,1,Math.sin(t*1.8-.3)*.025);
      for(let i=0;i<3;i++){
        const f=(t*.16+i/3)%1;
        prop(53,898-f*45,641-f*29,80,24,(1-f)*.62,.53);
      }
    }
    if(name==='lane'){
      for(let j=0;j<3;j++){
        const x=920+j*58+((t*12+87*j)%360);
        if(x<1350)prop(54,x,140+j*17+Math.sin(t*.65+j)*6,29-j*5,24-j*4,.87);
      }
    }
    if(name==='tide'){
      for(let i=0;i<14;i++){
        const f=(t*.25+frac(i))%1;
        const y=90+i*47;
        const x=1122-150*Math.cos((y-112)/113)-f*14;
        prop(53,Math.min(1123,x),y,42,24,.38*Math.sin(f*Math.PI),1.15);
      }
    }
  }
  function actor(a,t,name){
    const isMe=a.look==='traveler',i=silhouettes[a.look]??3;
    const size=sizes[name]*(a.scale??1)*(a.y<330 && name==='quay'?.94:1);
    const dir=({E:0,N:1,W:2,S:3})[a.facing]??3;
    const cycle=motion.matches?0:Math.floor(t*(a.running?10.5:7.6))%4;
    const blink=!motion.matches&&(t+frac(i)*5)%4.9<.11;
    let cell=isMe?(a.moving?dir*4+cycle:dir===3?16:dir*4+1):(dir<3?28+dir*4+Math.min(i,2):20+i+(blink?4:0));
    if(!isMe&&i===3)cell=23+(blink?4:0);
    const feet=a.y;
    shade(a.x,feet-3,size*.55,.79);
    if(isMe&&!a.moving&&!scene.cover){
      prop(51,a.x,feet-3,size*.48,size*.17,.75);
    }
    add('cast',cell,a.x,feet,size,size,1,0,.5,179/190);
    if(a.activity==='read'){
      prop(13,a.x,feet-size*.33,size*.31,size*.31);
    }else if(a.activity==='sleep'||a.activity==='rest'){
      for(let j=0;j<3;j++)prop(50,a.x+size*.16+j*6,feet-size*.75-j*7-(t+j)%1.5*1.5,7+j*2,7+j*2,.85);
    }
  }
  function render(stamp){
    const name=scene.plate;
    if(!textures.has(name))return;
    const delta=Math.min(82,Math.max(0,stamp-prev));
    prev=stamp;
    if(!scene.paused&&!motion.matches)wind+=delta;
    const t=wind/1000;
    elapsed=stamp-origin;
    const player=scene.player?pose(scene.player,elapsed):null;
    lastPlayer=player;
    const rect=canvas.parentElement.getBoundingClientRect();
    const w=rect.width,h=rect.height;
    if(!w||!h)return;
    const wish=scene.cover?1:zoom;
    lens=motion.matches||shown!==name||Math.abs(wish-lens)<.001?wish:lens+(wish-lens)*(1-Math.exp(-delta*.013));
    const scale=Math.max(w/W,h/H)*lens;
    const dpr=Math.min(devicePixelRatio||1,2,2580/w,1900/h);
    const width=Math.round(w*dpr),height=Math.round(h*dpr);
    if(canvas.width!==width||canvas.height!==height)renderer.resize(width,height);
    // The narrow title crops around the pair on the porch. A landscape
    // title keeps the sea to the right available for the menu.
    const target=scene.cover&&w<=innerHeight?{x:562,y:370}:pan??player??scene.center??{x:680,y:385};
    const tx=target.x,ty=target.y-(pan||scene.center?0:sizes[name]*.37);
    if(!focus||shown!==name)focus={x:tx,y:ty};
    const follow=motion.matches?1:Math.min(1,1-Math.exp(-delta*.018));
    focus.x+=(tx-focus.x)*follow;focus.y+=(ty-focus.y)*follow;
    const x=Math.round(clamp(w*.5-focus.x*scale,w-W*scale,0)*dpr);
    const y=Math.round(clamp(h*.5-focus.y*scale,h-H*scale,0)*dpr);
    viewport={width:w,height:h,x:x/dpr,y:y/dpr,scale};
    stage.position.set(x,y);stage.scale.set(scale*dpr);
    sprites=0;
    add(name,0,0,0,W,H,1,0,0,0);
    effects(t,name);
    const queue=[];
    for(const [tile,xp,yp,size,base,lit] of scene.resident?stations[name]:(scene.objects??[])){
      const id=tile===34?({empty:34,seeded:35,sprout:36,bud:37,bloom:38})[scene.garden]??null:tile;
      if(id==null)continue;
      queue.push([yp,()=>{
        if(id!==4&&id!==44)shade(xp,yp-3,size*(id===25?.66:.72),.55);
        const rel=base??({3:.87,4:.97,5:.92,6:.94,7:.92,8:.99,10:.8})[id]??.92;
        const tint=lit===false&&[9,24].includes(id)?0x76695d:0xffffff;
        prop(id,xp,yp,size,size,1,0,.5,rel,tint);
        if(lit===true&&[9,24].includes(id))light(xp,yp-size*.58,210,.35);
        if(id===6)for(let j=0;j<(scene.rack??0);j++)prop(2,xp-18+j*36,yp-93,47,47,1,.04*Math.sin(t*2+j),.5,0);
        if(id===4&&scene.hanging)prop(2,xp+1,yp-5,81,81,1,.058*Math.sin(t*2),.5,0);
      }]);
    }
    if(scene.vase!=null)prop(scene.vase?42:41,399,290,77,77);
    for(const f of scene.floor??[]){
      const fx=f.x,fy=f.y+12;
      queue.push([fy,()=>{
        shade(fx,fy,36);
        prop(f.tile,fx,fy-12,32,32);
        prop(52,fx+11,fy-27,13,13,.68+.32*Math.sin(5*t));
      }]);
    }
    for(const a of scene.actors??[])queue.push([a.y,()=>actor(a,t,name)]);
    if(player){
      if(player.moving){
        const goal=player.motion.path.at(-1);
        prop(51,goal.x,goal.y,37,14,.96);
        prop(52,goal.x,goal.y-10,12,12,.8);
      }
      queue.push([player.y,()=>actor(player,t,name)]);
    }
    queue.sort((a,b)=>a[0]-b[0]).forEach(([,draw])=>draw());
    if(name==='quay'){
      if(scene.resident){
        light(675,265,83,.12);
        prop(50,529,340,125,52,.105);
      }
      // The front posts of the landing pass in front of a walker on the pier.
      if(player?.x>915&&player.y<397){
        for(const [l,top,r,b] of [[1015,367,1037,433],[1109,367,1128,432]]){
          const tx=textures.get(name),idx=l===1015?1:2;
          const sy=1080/H;
          tx.frames[idx]??=new Texture({source:tx.frames[0].source,frame:new Rectangle(l*sy,top*sy,(r-l)*sy,(b-top)*sy)});
          add(name,idx,l,top,r-l,b-top,1,0,0,0);
        }
      }
    }
    if(!scene.dark&&scene.weather!=='rain'&&scene.phase!=='night')summerAir(prop,t,name);
    if(effect&&player){
      const f=(stamp-effect.at)/1080;
      if(f>=1||player.moving||scene.paused)effect=null;
      else if(f>=0)responseArt(prop,effect,f,player,sizes[name]);
    }
    if(scene.phase==='dusk')prop(58,680,382.5,W,H,.19);
    if(scene.phase==='night'&&name!=='room')prop(57,680,382.5,W,H,.48);
    if(scene.weather==='rain'||scene.weather==='cloudy')prop(59,680,382.5,W,H,.24);
    if(scene.dark)prop(61,680,382.5,W,H,.55);
    if(name==='day')light(780,449,362,.1);
    if(name==='room'){
      light(406,452,304,.32+.015*Math.sin(t*4.8));
      light(401,248,49,.67*(.5+.5*Math.sin(t*1.25))**4);
    }
    if(name==='hill')for(const [ax,ay] of [[571,379],[128,327],[359,605]])light(ax,ay,78,.22+.03*Math.cos(t*2));
    for(let i=0;i<22;i++){
      const s=frac(i+381),k=(frac(i+70)+t*(.024+s*.015))%1;
      const x=frac(i+2)*W+Math.sin(t*.66+i)*16,y=(1-k)*H;
      const r=3+s*6;
      prop(50,x,y,r,r,.6*Math.sin(k*Math.PI));
    }
    if(scene.weather==='rain'&&!['room','day','kitchen','attic'].includes(name)){
      for(let i=0;i<105;i++){
        const f=(frac(i)+t*(.67+frac(i+422)*.5))%1;
        prop(56,frac(i+31)*1430-f*97,H*f,13,24,.48);
      }
    }
    for(let i=sprites;i<stage.children.length;i++)stage.children[i].visible=false;
    renderer.render(stage);
    shown=name;
    canvas.hidden=false;
    painted?.(viewport,player);
  }
  function tick(stamp){
    if(stopped())return;
    frameId=requestAnimationFrame(tick);
    if(!scene||document.hidden)return;
    const moving=scene.player?.motion&&elapsed<scene.player.motion.remainingMs;
    if(stamp-frameTime<(moving?13:motion.matches||scene.paused?92:30))return;
    frameTime=stamp;
    try{render(stamp+advance);}catch{lost();}
  }
  try{await Promise.all([load('props'),load('cast')]);}catch(error){destroy();throw error;}
  if(stopped())return;
  frameId=requestAnimationFrame(tick);
  return {
    // The empty quay is always the first backdrop of a new temporary trip.
    // Never anticipate a location from an existing slot or observed world.
    prepareTrial(){
      if(!stopped()&&!textures.has('quay')&&!opening.has('quay'))opening.set('quay',decode('quay',ctrl.signal));
    },
    async set(next){
      if(stopped())return;
      if(shown!==next.plate){canvas.hidden=true;pan=null;effect=null;focus=null;shown=null;viewport=null;lastPlayer=null;}
      scene=next;origin=performance.now()+advance;
      await load(next.plate);
      if(stopped()||next!==scene)return;
      render(performance.now()+advance);
      // Bound texture memory to the current view and two actor/prop atlases.
      for(const [name,resource] of textures){
        if(!['props','cast',scene.plate].includes(name)){
          resource.drop();textures.delete(name);
        }
      }
    },
    feedback({kind,icon}){if(!motion.matches&&scene?.resident)effect={kind,icon,at:performance.now()+advance};},
    clear(){scene=undefined;effect=null;shown=null;lastPlayer=null;viewport=null;canvas.hidden=true;pan=null;focus=null;},
    point(x,y){
      if(!viewport)return;
      return {x:Math.round((x-viewport.x)/viewport.scale),y:Math.round((y-viewport.y)/viewport.scale)};
    },
    zoom(n){zoom=clamp(n,1,2.3);return zoom;},
    pan(dx,dy){
      if(!focus||!viewport)return;
      const {scale,width,height}=viewport;
      pan={x:clamp((pan??focus).x-dx/scale,width/(2*scale),W-width/(2*scale)),
        y:clamp((pan??focus).y-dy/scale,height/(2*scale),H-height/(2*scale))};
    },
    follow(){pan=null;},
    advance(ms){
      if(scene&&Number.isFinite(ms)&&ms>=0){
        const dt=Math.min(ms,5000);
        advance+=dt;
        if(!scene.paused&&!motion.matches)wind+=dt;
        render(performance.now()+advance);
      }
    },
    stats(){return {plate:shown,zoom,render:'PixiJS WebGL',sprites,images:textures.size,
      ...(lastPlayer&&{x:Math.round(lastPlayer.x),y:Math.round(lastPlayer.y),facing:lastPlayer.facing})};},
    destroy
  };
}
