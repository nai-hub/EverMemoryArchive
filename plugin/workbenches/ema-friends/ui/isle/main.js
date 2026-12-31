import {gallery} from './gallery.js';
import {createScene} from './scene.js';
import {visit} from './visit.js';
import {controls} from './controls.js';
import {el,button,iconButton,item,glyph,round,sites,toolNames,itemFor} from './widgets.js';
import {LANDINGS,regionAt,canStand,paintIsland,validIsland} from '../../../../../src/isle-map.mjs';
import {showPanel} from './panels.js';
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const coords=({x,y})=>({x,y});
const mapKey='ema.isle.layout.1';
let mounted;
export async function openIsle({signal,returnTo,standalone=false,modelReady=false}){
  if(signal.aborted||mounted)return;
  const ctrl=new AbortController(),local=ctrl.signal;
  const root=mounted=el('dialog','ti');root.id='isle';root.setAttribute('aria-label','潮见岛 · 异世界朋友收集');
  const canvas=el('canvas','ti-world');canvas.tabIndex=0;canvas.setAttribute('aria-label','潮见岛立体场景，点击地面行走');
  const ui=el('div','ti-ui'),labels=el('div','ti-labels'),toast=el('div','ti-toast'),cover=el('div','ti-screen');
  const note=el('div','ti-loading','正在铺开潮见岛…');toast.role='status';toast.hidden=true;cover.hidden=true;
  root.append(canvas,labels,ui,cover,note,toast);document.body.append(root);root.showModal();
  let studio,scene,input,host,view,life,mode,tool,page,selection,goal,notice,frame,previous=0,fullscreen=false,starting=false,menuKey='',lastHeard='',shot=false;
  const markers=new Map();
  function cleanup(){
    if(local.aborted)return;
    ctrl.abort();studio?.dispose();cancelAnimationFrame(frame);clearTimeout(notice);scene?.dispose();
    if(fullscreen&&document.fullscreenElement===document.documentElement)void document.exitFullscreen().catch(()=>{});
    if(window.render_game_to_text===serialize){delete window.render_game_to_text;delete window.advanceTime;}
    root.close();root.remove();mounted=null;
  }
  signal.addEventListener('abort',cleanup,{once:true,signal:local});
  function message(text){
    if(!text||local.aborted||page==='fault')return;
    toast.hidden=false;toast.textContent=text;clearTimeout(notice);notice=setTimeout(()=>{toast.hidden=true;},3150);
  }
  async function exit(){
    if(starting)return;
    if(host&&!await host.close())return;
    cleanup();if(!signal.aborted)returnTo?.();
  }
  try{scene=await createScene(canvas,local);}catch{
    if(local.aborted)return;
    note.textContent='没能打开 3D 画面。请启用浏览器的 WebGL 2 与硬件加速后重试。';
    note.append(button(standalone?'重新加载':'返回工坊',exit));return;
  }
  if(local.aborted){scene.dispose();return;}
  function hide(){
    canvas.hidden=false;ui.hidden=shot;
    cover.hidden=true;ui.inert=canvas.inert=labels.inert=false;cover.replaceChildren();page=selection=null;canvas.focus({preventScroll:true});
  }
  function fault(text,canRead,pending){
    input?.reset();goal=null;note.hidden=true;page='fault';cover.hidden=false;ui.inert=canvas.inert=labels.inert=true;
    shot=false;tool=null;menuKey='';root.querySelector('.ti-restore')?.remove();
    cover.dataset.page='fault';canvas.hidden=ui.hidden=labels.hidden=toast.hidden=true;
    if(view){
      ui.replaceChildren();labels.replaceChildren();markers.clear();
      view=life=mode=null;lastHeard='';root.dataset.screen='fault';scene.clearView();
    }
    const card=el('section','ti-card');card.append(el('h2','',pending?'正在等回执':'暂停旅行'),el('p','',text));
    if(canRead)card.append(button(pending?'查询原单':'重新连接',async()=>{if(await host.sync())hide();},'ti-primary'));
    else card.append(button('回到标题',()=>{hide();title();}));
    if(!standalone||canRead)card.append(button(standalone?'重新开始':'离开潮见岛',exit));cover.replaceChildren(card);
  }
  const available=()=>!!view&&!page&&!shot;
  function update(next,slot,status,receipt,op){
    const old=view;
    view=next;mode=slot;life=status;
    if(!old){scene.reset();hide();note.hidden=true;}
    // Rendering is deliberately narrower than the command view. Keep all
    // action refs, host tickets, speech and inventory in the shell.
    const {map,people}=view.isle,{x,y,motion}=view.walk;
    const {garden,hanging,rack,vase}=view.life??{};
    scene.accept({present:true,isle:{map,people},walk:{x,y,motion},sky:view.sky,
      visibleFloor:view.visibleFloor,life:{garden,hanging,rack,vase}});
    if(!old||old.isle.version!==view.isle.version||JSON.stringify(old.isle.people)!==JSON.stringify(view.isle.people))makeLabels();
    if(view.life?.notice&&old?.life?.notice!==view.life.notice)message(view.life.notice);
    const heard=view.heard?.at(-1),latest=heard?heard.name+'　'+heard.text:'';
    if(latest&&latest!==lastHeard&&page!=='talk')message(latest);
    lastHeard=latest;
    if(receipt?.status==='blocked')goal=null;
    else if(op==='act'&&old&&!view.transit){
      const met=view.album?.find(m=>!old.album?.some(a=>a.look===m.look));
      if(met)message('认识了'+met.name+'，已收进朋友手册');
      else if(receipt?.message)message(receipt.message);
    }
    if(!view.transit&&goal){
      const target=goal;goal=null;
      if(target.page&&distance(view.walk,target.p)<.1)queueMicrotask(()=>panel(target.page,target.selection));
    }
    hud();
    if(page==='talk'&&!view.listeners.some(a=>a.look===selection))hide();
    if(page==='talk'||page==='ai'||page==='life'||page==='bag'||page==='friends')refreshPanel();
  }
  host=visit(local,{update,warning:message,fault});
  async function start(options={}){
    if(starting||view)return;starting=true;hide();note.hidden=false;note.textContent='正在办理入住…';
    try{await host.start(options);}finally{starting=false;note.hidden=true;}
  }
  function closeGallery(){
    studio?.dispose();studio=null;ui.hidden=canvas.hidden=false;title();
  }
  function openGallery(){
    studio=gallery(root,local,closeGallery);ui.hidden=canvas.hidden=true;
  }
  function title(){
    scene.title();note.hidden=true;root.dataset.screen='title';
    const mast=el('section','ti-mast'),wordmark=el('div','ti-brand','EMA　异世界朋友收集');
    wordmark.prepend(glyph('flower'));
    const name=el('h1','','潮见岛');name.append(el('span','','春日篇'));
    const begin=button('本机存档',()=>standalone&&modelReady?panel('save'):start({local:true}),'ti-primary ti-begin');
    begin.id='isle-local';begin.append(glyph('arrow'));
    const trial=button('登岛试玩',()=>start(),'ti-secondary');trial.id='isle-start';
    mast.append(wordmark,name,el('p','ti-sub','しおみじま　・　海风与朋友的日常'),begin,trial,button('春日衣装',openGallery,'ti-secondary'));
    ui.replaceChildren(mast);
    if(!standalone)ui.append(round('close','返回工坊',exit,'ti-return'));
    begin.focus({preventScroll:true});
  }
  async function full(){
    try{if(document.fullscreenElement===document.documentElement){await document.exitFullscreen();fullscreen=false;}
      else{await document.documentElement.requestFullscreen();fullscreen=true;}}
    catch{message('当前窗口不支持全屏。');}
  }
  function makeLabels(){
    labels.replaceChildren();markers.clear();
    for(const person of view.isle.people){
      const b=button(person.name,()=>approach(person.look),'ti-name','找'+person.name);
      if(person.activity)b.append(el('small','',person.activity));
      b.dataset.who=person.look;markers.set(b,person);labels.append(b);
    }
  }
  function placeLabels(){
    if(!view||page==='fault')return;
    const h=canvas.clientHeight,w=canvas.clientWidth;
    labels.hidden=!!tool||!!page||shot;
    if(labels.hidden)return;
    for(const [b,p] of markers){
      const pt=scene.screen(p.x,p.y,2.06);
      b.hidden=pt.x<32||pt.x>w-32||pt.y<34||pt.y>h-70||scene.info.zoom>24;
      if(!b.hidden)b.style.transform=`translate(${Math.round(pt.x)}px,${Math.round(pt.y)}px) translate(-50%,-100%)`;
    }
  }
  function focus(){scene.reset();input.reset();}
  function walk(p,run=false,after){
    if(!p||!view?.walk.ref||host.busy||tool||!available())return;
    if(distance(p,view.walk)===0){if(after?.page)panel(after.page,after.selection);return;}
    if(view.isle.people.some(f=>distance(p,f)===0))return;
    if(!canStand(view.isle.map,p))return message('这里站不住，换一处落脚吧。');
    goal=after?{...after,p}:null;scene.track();
    void host.act(view.walk.ref,{walk:{...coords(p),run}}).then(ok=>{if(!ok)goal=null;});
  }
  function go(place,after='life'){
    hide();tool=null;scene.edit(false);hud();
    if(scene.info.zoom>18)scene.reset();
    walk(LANDINGS[place],true,after?{page:after}:null);
  }
  function approach(look){
    if(!view||tool||view.transit)return;
    const friend=view.isle.people.find(f=>f.look===look);if(!friend)return;
    hide();
    if(view.listeners.some(e=>e.look===look))return panel('talk',look);
    if(scene.info.zoom>18)scene.reset();
    walk(friend.approach,true,{page:'talk',selection:look});
  }
  function stop(){
    goal=null;if(!view?.walk.stop||host.busy)return;
    if(view.walk.motion?.remainingMs<330)return;
    void host.act(view.walk.stop);
  }
  function interact(){
    if(!view||tool||page)return;
    if(view.transit)return stop();
    if(view.listeners[0])return approach(view.listeners[0].look);
    if(view.floor[0])return void host.act(view.floor[0].ref);
    panel('life');
  }
  function click(pos,run){
    if(shot)return photo(false);
    if(view.transit)return stop();
    for(const f of view.isle.people){
      const a=scene.screen(f.x,f.y),b=scene.screen(f.x,f.y,1.88),r=Math.max(18,(a.y-b.y)*.258);
      if(Math.abs(pos.x-a.x)<r&&pos.y<b.y+(a.y-b.y)+5&&pos.y>b.y-4)return approach(f.look);
    }
    for(const o of view.visibleFloor??[]){
      const pt=scene.screen(o.x-.31,o.y+.23,.156);
      if(distance(pos,pt)>21)continue;
      const ready=view.floor.find(f=>f.name===o.name&&distance(f,o)===0);
      if(ready)return void host.act(ready.ref);
      return walk(o,run,{page:'bag'});
    }
    const p=scene.pick(pos.x,pos.y);if(!p)return;
    const {x,y}=p;
    if(!view.atHome&&regionAt(p)==='home')return go('home');
    if(!canStand(view.isle.map,p)){
      if(x>=28&&x<=32&&y>=24&&y<=26)return go('market');
      if(y>=10&&y<=12&&x>=23&&x<=29)return go('garden');
      if(x>=29&&x<=31&&y>=16&&y<=18)return go('square');
      if(view.atHome&&regionAt(p)==='home')return go('home','bag');
    }
    if(view.isle.fixtures?.some(f=>distance(f,p)<1))return go('square');
    if(view.isle.people.some(f=>!distance(f,p)))return approach(view.isle.people.find(f=>!distance(f,p)).look);
    walk(p,run);
  }
  function brush(toolName){
    if(view.transit)return message('停下后再造景。');
    hide();input.reset();tool=toolName;scene.edit(!!tool);hud();
  }
  async function edit(kind,value){
    if(!view.isle.edit||host.busy||view.transit)return;
    const edit={version:view.isle.version,tool:kind};
    if(kind==='import')edit.map=value;
    else if(value){
      edit.points=value;
      if(paintIsland(view.isle.map,kind,value)===view.isle.map)return message(kind==='bridge'?'请在水面上搭桥。':'这里没有可以更改的地块。');
    }
    if(await host.act(view.isle.edit,{edit})&&kind==='import')hide();
  }
  function layoutFile(){
    const file=new Blob([JSON.stringify({format:mapKey,map:view.isle.map})],{type:'application/json'});
    const a=el('a');a.href=URL.createObjectURL(file);a.download='潮见岛-庭院布局.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  async function importFile(file){
    if(!file)return;
    try{
      if(file.size>4096)throw Error();
      const obj=JSON.parse(await file.text());
      if(!obj||obj.format!==mapKey||Object.keys(obj).length!==2||!validIsland(obj.map))throw Error();
      if(page==='layout')panel('import',obj.map);
    }catch{message('无法读取这份布局，原岛未改动。');}
  }
  function photo(value){
    shot=value;hide();input.reset();ui.hidden=shot;labels.hidden=shot;toast.hidden=true;
    if(shot){const restore=button('退出取景',()=>photo(false),'ti-restore');root.append(restore);}
    else root.querySelector('.ti-restore')?.remove();
  }
  function hud(){
    if(!view)return;
    const key=JSON.stringify([tool,view.sky.time,view.area,!!view.transit,view.floor.map(o=>o.name),view.listeners.map(p=>p.name),
      view.bag.length,mode,life.active,view.isle.canUndo,view.isle.canRedo,view.life?.actions?.map(a=>a.kind)]);
    if(key===menuKey)return;menuKey=key;
    root.dataset.screen=tool?'edit':'play';
    const here=el('div','ti-here'),sun=el('div','ti-sun');sun.append(glyph('sun'));
    const desc=el('div');desc.append(el('b','',view.transit?'沿途漫步':sites[view.area][0]),el('span','',view.sky.time+'　'+view.sky.weather+'　'+(mode==='saved'?'已存档':'试玩')));
    here.append(sun,desc);
    const right=el('div','ti-top'),on=button(life.active?'AI 生活中':'AI 生活',()=>panel('ai'),'ti-ai');
    on.classList.toggle('on',life.active);on.prepend(glyph('star'));
    right.append(on,round('map','岛屿地图',()=>panel('map')),round('menu','旅行菜单',()=>panel('menu')));
    const cam=el('div','ti-camera');
    cam.append(round('rotate','左转镜头',()=>scene.rotate(-Math.PI/6,0,true),'ti-mirror'),round('follow','回到身边',focus),
      round('rotate','右转镜头',()=>scene.rotate(Math.PI/6,0,true)),round('minus','拉远',()=>scene.scale(1.23)),round('plus','拉近',()=>scene.scale(.813)));
    const bottom=el('div','ti-bottom');
    right.role=bottom.role='navigation';right.ariaLabel='小岛';bottom.ariaLabel=tool?'庭院布置':'日常';
    ui.replaceChildren(here,right,cam,bottom);
    if(tool){
      const rail=el('div','ti-tools');
      for(const [id,name] of Object.entries(toolNames)){
        const b=button(name,()=>brush(id),'ti-tool');b.dataset.tool=id;b.setAttribute('aria-pressed',String(tool===id));
        const swatch=el('i');if(['raise','lower','pan','erase'].includes(id))swatch.append(glyph(({pan:'pan',raise:'plus',lower:'minus',erase:'close'})[id]));
        b.prepend(swatch);rail.append(b);
      }
      const undo=round('undo','撤销',()=>edit('undo')),redo=round('undo','重做',()=>edit('redo'),'ti-mirror');
      undo.disabled=!view.isle.canUndo;redo.disabled=!view.isle.canRedo;
      bottom.append(undo,redo,button('布局',()=>panel('layout')),button('完成',()=>brush(null),'ti-primary'));
      ui.append(rail);rail.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});return;
    }
    const bar=el('div','ti-context');
    if(view.transit)bar.append(button('停下',stop,'ti-primary'));
    else{
      const person=view.listeners[0];
      if(person){const b=button('和'+person.name+'说话',()=>approach(person.look),'ti-primary');b.prepend(glyph('chat'));bar.append(b);}
      if(view.floor[0])bar.append(iconButton('拾取'+view.floor[0].name,itemFor(view.floor[0].name),()=>{if(view.floor[0])void host.act(view.floor[0].ref);}));
      if(view.area!=='terrace')bar.append(iconButton(({home:'屋内陈设',beach:'赶海',market:'做风铃',square:'风铃架',garden:'照料花圃'})[view.area],sites[view.area][2],()=>panel('life')));
    }
    ui.append(bar);
    for(const [id,name,icon,fn] of [['bag','背包',3,()=>panel('bag')],['friends','朋友',20,()=>panel('friends')],['edit','造景',17,()=>brush('path')]]){
      const b=iconButton(name,icon,fn);b.dataset.game=id;b.disabled=!!view.transit;bottom.append(b);
      if(id==='bag'&&view.bag.length)b.append(el('small','',view.bag.length));
    }
  }
  let panelStamp='',lastPaint=0;
  function refreshPanel(force=false){
    const stamp=JSON.stringify([page,life?.active,Math.ceil((life?.remainingMs??0)/1000),life?.attempts,view?.life?.summary,view?.life?.garden?.remainingSeconds,
      view?.life?.actions?.map(e=>e.label),view?.heard?.map(e=>[e.name,e.text]),view?.album,view?.floor.map(e=>e.name),view?.bag.map(e=>e.name),view?.box.map(e=>e.name)]);
    if(!force&&panelStamp===stamp&&performance.now()-lastPaint<10000)return;
    const prior=page==='talk'&&cover.querySelector('input');
    const draft=prior?.value,caret=prior?.selectionStart;
    if(!force&&draft&&stamp===panelStamp)return;
    const scroll=cover.querySelector('.ti-content')?.scrollTop;
    panelStamp=stamp;lastPaint=performance.now();
    showPanel({current:()=>view,page,selection,view,mode,life,scene,cover,modelReady,standalone,panel,hide,start,go,brush,approach,edit,layoutFile,importFile,full,photo,exit,focus,message,host});
    if(!force&&draft&&cover.querySelector('input')){const field=cover.querySelector('input');field.value=draft;field.setSelectionRange(caret,caret);}
    if(!force&&scroll&&cover.querySelector('.ti-content'))cover.querySelector('.ti-content').scrollTop=scroll;
  }
  function panel(next,who){
    if(!next||starting||host.uncertain||page==='fault')return;
    input.reset();page=next;selection=who;cover.hidden=false;ui.inert=canvas.inert=labels.inert=true;refreshPanel(true);
  }
  function escape(){
    if(studio)return closeGallery();
    if(shot)return photo(false);
    if(page==='fault')return;
    if(page)return hide();
    if(!view)return standalone?undefined:exit();
    if(tool)return brush(null);
    if(view.transit)return stop();panel('menu');
  }
  root.addEventListener('cancel',e=>{e.preventDefault();escape();},{signal:local});
  cover.addEventListener('click',e=>{if(e.target===cover&&page!=='fault')hide();},{signal:local});
  function shortcut(key){
    if(shot&&key!=='c'&&key!=='f')return false;
    const fn={f:full,m:()=>panel('map'),b:()=>panel('bag'),e:interact,' ':interact,h:focus,t:()=>brush(tool?null:'path'),
      c:()=>photo(!shot),z:()=>tool&&edit('undo'),y:()=>tool&&edit('redo')};
    if(!Object.hasOwn(fn,key))return false;fn[key]();return true;
  }
  input=controls(canvas,scene,local,{ready:()=>!!view&&!page,moving:()=>!!view?.transit||host.busy||shot,position:()=>view.walk,
    map:()=>view.isle.map,tool:()=>tool,walk,paint:points=>void edit(tool,points),click,shortcut});
  function serialize(){
    if(studio)return JSON.stringify({state:'gallery',...studio.state});
    if(page==='fault')return JSON.stringify({state:'fault'});
    return JSON.stringify({state:page??root.dataset.screen,mode,tool,photo:shot,coordinateSystem:'x east, y south, integer cell centers',
      area:view?.area,time:view?.sky?.time,player:view&&coords(view.walk),walking:!!view?.transit,
      destination:view?.walk.motion?.path.at(-1),version:view?.isle.version,undo:view?.isle.canUndo,redo:view?.isle.canRedo,
      people:view?.isle.people.map(p=>({name:p.name,x:p.x,y:p.y})),near:view?.listeners.map(p=>p.name),
      items:view?.floor.map(o=>o.name),bag:view?.bag.map(o=>o.name),box:view?.box.map(o=>o.name),album:view?.album?.map(a=>a.name),
      actions:view?.life?.actions?.map(a=>a.kind),garden:view?.life?.garden?.stage,ai:life?.active,render:scene.info,
      landmarks:view&&Object.fromEntries(Object.entries({...LANDINGS,bridge:{x:20,y:22}}).map(([id,p])=>[id,scene.screen(p.x,p.y)])),
      notice:toast.hidden?'':toast.textContent});
  }
  window.render_game_to_text=serialize;
  window.advanceTime=ms=>{scene.frame(Math.max(0,Math.min(ms,5000))/1000);placeLabels();};
  function animate(now){
    if(local.aborted)return;
    frame=requestAnimationFrame(animate);if(document.hidden||now-previous<15)return;
    if(page==='fault'||studio)return;
    input.move();scene.frame(Math.min(.16,(now-previous)/1000));previous=now;placeLabels();
  }
  title();frame=requestAnimationFrame(animate);
}
