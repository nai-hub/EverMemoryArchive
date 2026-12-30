// Harbor workbench shell. All world operations stay here. The art module never
// sees sessions, model configuration, conversations, commands or receipts.
import {title,names,locations,landmarks,site,tile,doing,sky,playing,seen,validate} from './town-tales.js';

const node=(tag,cls,text)=>{
  const e=document.createElement(tag);
  if(cls)e.className=cls;
  if(text!=null)e.textContent=text;
  return e;
};
function button(text,act,cls='',label=text){
  const e=node('button',cls,text);
  e.type='button';
  e.setAttribute('aria-label',label);
  e.addEventListener('click',act);
  return e;
}
function glyph(id){
  const e=node('i','sea-icon sea-'+id);
  e.setAttribute('aria-hidden','true');
  return e;
}
function item(id){
  const e=node('i','sea-item');
  e.style.setProperty('--col',id%8);e.style.setProperty('--row',Math.floor(id/8));e.setAttribute('aria-hidden','true');
  return e;
}
function face(look){
  const e=node('i','sea-face');
  e.style.setProperty('--col',({sage:0,star:1,tide:2,guest:3})[look]??3);
  e.setAttribute('aria-hidden','true');
  return e;
}
const waitCSS=()=>{
  const old=document.getElementById('harbor-sheet');
  if(old?.sheet)return Promise.resolve();
  const css=old??node('link');
  css.rel='stylesheet';css.id='harbor-sheet';
  css.href=new URL('./town-harbor.css',import.meta.url).href;
  return new Promise((resolve,reject)=>{
    css.addEventListener('load',resolve,{once:true});
    css.addEventListener('error',()=>{css.remove();reject(Error('STYLE_UNAVAILABLE'));},{once:true});
    if(!old)document.head.append(css);
  });
};
const trim=s=>s?.slice(0,96)??'';
const now=()=>performance.now();
const directions={ArrowUp:'N',w:'N',ArrowLeft:'W',a:'W',ArrowRight:'E',d:'E',ArrowDown:'S',s:'S'};
const keyOf=e=>e.key.length===1?e.key.toLowerCase():e.key;
const num=n=>String(n).padStart(2,'0');
const failures={
  BUSY:'这座海港暂时住满了，请先关掉其他试玩窗口。',
  NEEDS_ATTENTION:'海港暂时无法继续，已停止本次操作。',
  STALE_VIEW:'眼前的东西变了，请重新选择。',
  EXPIRED:'这次停留已结束。',FORBIDDEN:'这次进入许可已失效。',
  SCENE_UNAVAILABLE:'暂时看不到这个世界的公开场景。'
};
let mounted;
export async function openHarbor({world,signal,chat,returnTo}){
  if(mounted||signal.aborted)return;
  await waitCSS();
  if(signal.aborted||mounted)return;
  const root=mounted=node('dialog','sea');
  root.setAttribute('aria-label',title);
  const ctrl=new AbortController(),local=ctrl.signal;
  const view=node('div','sea-viewport'), canvas=node('canvas','sea-canvas');
  canvas.tabIndex=0;canvas.setAttribute('aria-label','海港。点击地面行走，按 M 查看地图。');
  const labels=node('div','sea-labels'),hud=node('div','sea-hud'),front=node('div','sea-front');
  const lamp=node('div','sea-clock'), where=node('div','sea-where'), tools=node('div','sea-tools');
  const bottom=node('div','sea-bottom'), news=node('div','sea-news'), toast=node('div','sea-toast');
  toast.setAttribute('role','status');news.setAttribute('aria-live','polite');
  const sheet=node('div','sea-curtain'),paper=node('section','sea-paper');
  sheet.hidden=true;sheet.append(paper);toast.hidden=true;
  const blind=node('div','sea-blind','正在展开海图…');
  const sound=music();
  let mode='front',pier=null,noArt=false,userText=false,zoom=1,gen=0,busy=false;
  let session,slot,player,life,snapshot,place,activePage,selected,stamp=0,heardUntil=0;
  let expiry=0,expires,poll,notice,hearing,frame,prevFocus,ready,backSoon,stopQueued=false;
  let labelsDrawn=[],held=new Map(),moving=false,sprinting=false,look,drag,dirty=false,area,checkout;
  let lastHit='',draft='',spoken,lastRead=0,target,receiptPending,justArrived;
  const on=(el,type,fn,opts={})=>el.addEventListener(type,fn,{...opts,signal:local});
  function action(text,fn,cls='',label){
    const el=button(text,()=>{if(!local.aborted)fn();},cls,label);
    return el;
  }
  function tool(id,label,fn){
    const el=action('',fn,'sea-tool',label);
    el.title=label;el.append(glyph(id));return el;
  }
  function info(message,ms=3000){
    clearTimeout(notice);
    toast.textContent=message;toast.hidden=!message;
    if(message)notice=setTimeout(()=>{toast.hidden=true;},ms);
  }
  const available=()=>mode==='play'&&player?.present===true&&expiry>now();
  const expired=()=>local.aborted||document.hidden;
  const textMode=()=>noArt||userText;
  function coords(){return {stage:'1360 × 765，左上角为原点，右为正 x，下为正 y',
      mode,place:place?.label??player?.place?.name??names[player?.area],activePage:activePage??null,
      graphics:textMode()?'文字':pier?.stats(),visible:labelsDrawn.filter(v=>!v.el.hidden).map(({el,x,y})=>({label:el.ariaLabel,x,y})),
      people:mode==='play'?player?.listeners.map(a=>a.name):mode==='watch'?look?.visible.map(p=>p.label):[],
      items:player?.bag.map(x=>x.name),message:!toast.hidden?toast.textContent:undefined};}
  const expose=()=>JSON.stringify(coords());
  const advance=ms=>pier?.advance(ms);
  const savedHooks={render_game_to_text:window.render_game_to_text,advanceTime:window.advanceTime};
  function cleanupHooks(){
    for(const [k,fn] of Object.entries({render_game_to_text:expose,advanceTime:advance})){
      if(window[k]===fn){
        if(savedHooks[k]===undefined)delete window[k];else window[k]=savedHooks[k];
      }
    }
  }
  function position(v){
    frame=v;
    for(const {x,y,el} of labelsDrawn){
      const cx=v.x+x*v.scale,cy=v.y+y*v.scale;
      el.hidden=textMode()||cx<8||cx>v.width-8||cy<8||cy>v.height-8;
      if(!el.hidden){
        const dx=Math.round(cx),dy=Math.round(cy);
        if(el._x!==dx||el._y!==dy){
          el.style.transform='translate('+dx+'px,'+dy+'px) translate(-50%,-50%)';
          el._x=dx;el._y=dy;
        }
      }
    }
  }
  async function show(scene){
    if(!scene){pier?.clear();return;}
    if(!pier||textMode()||expired())return;
    const old=gen;
    try{
      await pier.set(scene);
      if(!local.aborted&&old===gen)blind.hidden=true;
    }catch{if(!local.aborted&&old===gen)fallback();}
  }
  function fallback(){
    if(local.aborted||noArt)return;
    pier?.destroy();pier=null;noArt=true;
    root.dataset.art='off';blind.hidden=true;canvas.hidden=true;
    render();
    info('图形暂不可用。可以在文字视图里进行同样的操作。',5000);
  }
  function clear(){
    clearTimeout(poll);clearTimeout(expires);clearTimeout(hearing);held.clear();
    pier?.clear();player=snapshot=look=place=undefined;heardUntil=0;expiry=0;
    hud.inert=labels.inert=canvas.inert=false;hud.hidden=true;front.replaceChildren();labels.replaceChildren();labelsDrawn=[];news.replaceChildren();
    sheet.hidden=true;paper.replaceChildren();activePage=null;draft='';spoken=selected=target=undefined;
    labels.hidden=true;bottom.replaceChildren();info('');
  }
  function close(sendTo){
    if(local.aborted)return;
    gen++;clear();clearTimeout(notice);ctrl.abort();cleanupHooks();sound.close();
    if(session)void dismiss(session);
    session=null;
    if(document.fullscreenElement===root)void document.exitFullscreen().catch(()=>{});
    root.close();root.remove();mounted=null;
    if(!signal.aborted){returnTo?.();if(sendTo)chat?.(sendTo);}
  }
  async function dismiss(id){
    try{await fetch('../api/harbor/close',{method:'POST',cache:'no-store',keepalive:true,
      headers:{'content-type':'application/json','x-ema-harbor':'v1','x-ema-session':id},body:'{}'});}catch{}
  }
  async function request(op,body){
    const reading=op==='watch';
    const headers=reading?{...world.headers}:{'x-ema-harbor':'v1'};
    if(!reading&&op!=='start'&&session)headers['x-ema-session']=session;
    if(body!==undefined)headers['content-type']='application/json';
    const response=await fetch(reading?'../api/town/world/scene':'../api/harbor/'+op,{
      signal:AbortSignal.any([local,AbortSignal.timeout(5000)]),cache:'no-store',headers,
      method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body)});
    if(!response.ok){
      const code=await response.json().catch(()=>({}));
      const error=Error(code.error??'UNAVAILABLE');error.status=response.status;throw error;
    }
    return response.json();
  }
  function entry(reason){
    ++gen;clear();mode='front';root.dataset.mode=mode;busy=false;
    ready=true;blind.hidden=true;root.dataset.art=textMode()?'off':'on';
    const cover=node('div','sea-cover');
    const mast=node('div','sea-brand'),brand=node('span','','E M A');
    mast.append(glyph('sail'),brand,node('span','sea-stamp','夏日篇'));
    const h=node('h1','sea-title','异世界');
    h.append(node('br'),document.createTextNode('朋友收集'));
    const options=node('div','sea-start');
    if(world){
      const watch=action('看望朋友',observe,'sea-primary');
      watch.prepend(glyph('map'));options.append(watch);
    }
    const begin=action(session?'回到海港':'入住试玩',join,world?'':'sea-primary');
    begin.prepend(glyph('sail'));options.append(begin);
    cover.append(mast,h,node('p','sea-tagline','沿着海风，去见一位新朋友。'),options,
      node('small','sea-caption',session?'保留本次背包与位置 · 重新入场':world?'观察当前世界  /  试玩使用独立存档':'独立海港 · 试玩不会改动原来的世界'));
    if(reason)cover.append(node('p','sea-report',reason));
    const exit=action('回工坊',()=>close(),'sea-quit');
    front.append(cover,exit);front.hidden=false;
    if(!textMode())void show({plate:'quay',cover:true,center:{x:649,y:350},actors:[]});
    options.firstElementChild?.focus({preventScroll:true});
  }
  function fail(error){
    const denied=[403,410].includes(error.status);
    if(denied||error.message==='NEEDS_ATTENTION'){
      if(session)void dismiss(session);
      session=null;
    }
    if(!local.aborted)entry(failures[error.message]??(mode==='watch'?'公开场景暂时不可用，请稍后重新进入。':'没有取得海港回执，请稍后再试。'));
  }
  function loading(message){
    blind.textContent=message;blind.hidden=false;front.hidden=true;
    hud.hidden=true;labels.hidden=true;pier?.clear();
  }
  function schedule(delay){
    clearTimeout(poll);
    if(!expired()&&mode!=='front')poll=setTimeout(sync,delay);
  }
  function expire(ms){
    clearTimeout(expires);
    expiry=now()+ms;
    expires=setTimeout(()=>{
      if(!local.aborted&&mode!=='front'){
        ++gen;clear();loading('正在重新确认现场…');busy=false;void sync();
      }
    },ms);
  }
  async function sync(){
    if(expired()||mode==='front')return;
    if(busy)return schedule(100);
    const epoch=gen,t0=now();busy=true;
    try{
      if(mode==='watch'){
        const data=await request('watch');
        if(epoch!==gen||expired())return;
        const old=snapshot;
        validate(data,world,old);
        if(old&&(old.permissionVersion!==data.permissionVersion||old.visualRevision!==data.visualRevision))clear();
        snapshot=data;
        const first=snapshot.actors[0]?.place;
        place=data.places.find(p=>p.id===place?.id)??data.places.find(p=>p.id===first)??data.places.find(p=>p.id==='terrace')??data.places[0];
        if(!place)throw Error('SCENE_UNAVAILABLE');
        expire(8800-(now()-t0));render();schedule(snapshot.clock.paused?4500:2200);
      }else{
        const result=receiptPending?await request('receipt',{requestId:receiptPending}):await request('state');
        if(epoch!==gen||expired())return;
        if(receiptPending&&result.receipt){
          info(result.receipt.message);receiptPending=null;
        }
        accept(result,t0);
      }
    }catch(e){
      if(epoch!==gen||local.aborted)return;
      if(mode==='play'&&session&&!e.status&&receiptPending)return uncertain();
      fail(e);
    }finally{
      if(epoch===gen){busy=false;resume();}
    }
  }
  function accept(result,t0){
    if(!result?.view)throw Error('UNAVAILABLE');
    const v=result.view;
    if(!v.present){
      life=result.life;
      entry('你已离场。再次入住会回到上次的位置。');return;
    }
    if(!v.walk||!Object.hasOwn(names,v.area)||!Number.isFinite(v.validForMs)||v.validForMs<=now()-t0){
      throw Error('EXPIRED');
    }
    player=v;life=result.life;slot=result.mode;lastRead=now();
    expire(Math.min(9000,v.validForMs-(now()-t0)));
    if(v.walk.motion)v.walk.motion={...v.walk.motion,remainingMs:Math.max(0,v.walk.motion.remainingMs-(now()-t0)*.5)};
    if(area!==v.area){
      if(area)justArrived=now();
      area=v.area;target=undefined;
      if(activePage&&!['help','map','notes'].includes(activePage))hideSheet();
      pier?.follow();
    }
    if(v.transit)spoken=undefined;
    if(v.place)backSoon=v.place.name;
    if(selected&&!v.listeners.some(a=>a.look===selected)&&activePage==='talk')hideSheet();
    render();
    schedule(v.walk.motion?Math.min(1500,v.walk.motion.remainingMs+18):v.transit?Math.max(80,Math.min(850,v.transit.remaining*1000)):1550);
  }
  async function observe(){
    if(busy||!world)return;
    ++gen;clear();mode='watch';loading('沿着海风，去看朋友…');
    await sync();
  }
  async function join(){
    if(busy)return;
    const epoch=++gen;
    clear();busy=true;mode='play';area=null;loading('把行李带到码头…');
    try{
      const start=await request(session?'state':'start',session?undefined:{});
      if(epoch!==gen||local.aborted){
        if(start.session)void dismiss(start.session);
        return;
      }
      if(start.session)session=start.session;
      slot=start.mode;
      if(start.view.present){accept(start,now());return;}
      busy=false;
      await act(start.view.join,{},true);
    }catch(e){if(epoch===gen)fail(e);}
    finally{if(epoch===gen){busy=false;resume();}}
  }
  function uncertain(){
    ++gen;clear();busy=false;
    loading('上次操作的结果还未确认。');
    const retry=action('查询原单',()=>void sync(),'sea-primary');
    blind.replaceChildren(node('p','','上次操作的结果还未确认。'),retry,action('离开海港',()=>close()));
  }
  async function act(ref,extra={},joining=false){
    if(!ref||busy||receiptPending||(!joining&&!available()))return false;
    const epoch=gen,t0=now(),requestId=crypto.randomUUID();
    busy=true;clearTimeout(poll);
    const cmd={requestId,ref,...extra};
    const departed=ref===player?.leave;
    try{
      let result;
      try{result=await request('act',cmd);}
      catch(e){
        if([400,403,409,410].includes(e.status))throw e;
        if(epoch!==gen)return false;
        receiptPending=requestId;
        result=await request('receipt',{requestId});
        if(!result?.receipt){uncertain();return false;}
        receiptPending=null;
      }
      if(epoch!==gen||expired())return false;
      const answer=result.receipt;
      if(answer?.status==='blocked'){
        if(!extra.walk||!extra.walk.direction)info(extra.walk?'这里走不过去。试试石板路或台阶。':answer.message);
        held.clear();target=null;
      }else if(answer?.status==='committed'&&!departed&&!joining){
        if(extra.text){spoken=extra.text;draft='';}
        info(answer.message);
        sound.play(extra.text?'say':'take');
      }
      accept(result,t0);
      if(joining&&result.view.present)sound.play('enter');
      return answer.status!=='blocked';
    }catch(e){
      if(epoch!==gen)return false;
      if(receiptPending){uncertain();return false;}
      if(e.status===409&&!joining){
        info(failures[e.message]??'现场有变化，请再选一次。');
        schedule(10);
      }else fail(e);
      return false;
    }finally{
      if(epoch===gen){busy=false;resume();}
    }
  }
  function travel(id){
    if(!available())return;
    const exit=player.exits.find(e=>e.id===id);
    if(!exit)return;
    hideSheet();pier?.follow();held.clear();
    if(locations[id]===locations[player.area]){
      const [,,x,y]=landmarks[player.area][id];
      return walk({x,y},true);
    }
    sound.play('step');
    void act(exit.ref);
  }
  function walk(point,run=false){
    if(!available()||busy||!player.walk.ref||activePage)return;
    pier?.follow();
    void act(player.walk.ref,{walk:{...point,run}}).then(ok=>{if(ok)sound.play('step');});
  }
  function stop(){
    held.clear();target=null;
    if(player?.walk?.stop&&!busy)void act(player.walk.stop);else if(busy)stopQueued=true;
  }
  function resume(){
    if(!available()||busy||activePage||expired())return;
    if(stopQueued){stopQueued=false;if(player.walk.stop){stop();return;}}
    if(player.transit)return;
    if(target){
      const {x,y,next}=target;target=null;
      if(Math.hypot(x-player.walk.x,y-player.walk.y)<4){next();return;}
    }
    if(held.size&&player.walk.ref){
      const direction=[...held.values()].at(-1);
      queueMicrotask(()=>{if(held.size)walk({direction},sprinting);});
    }
  }
  function approach(x,y,next){
    if(!available()||busy||!player.walk.ref)return;
    if(Math.hypot(player.walk.x-x,player.walk.y)<=72)return next();
    target={x,y,next};walk({x,y},true);
  }
  function marker(x,y,label,fn,kind,content,decoration){
    const el=action('',fn,'sea-pin '+kind,label);
    el.title=label;
    if(decoration)el.append(glyph(decoration));
    el.append(node('span','',content));
    labelsDrawn.push({el,x,y});labels.append(el);
  }
  function hudMarkers(){
    labels.replaceChildren();labelsDrawn=[];
    if(textMode())return;
    if(mode==='watch'){
      look.draw?.actors.forEach((a,i)=>{
        const p=look.visible[i];
        marker(a.x,a.y-117,p.label,()=>page('friend',p.id),'friend',p.label);
      });
    }else if(available()&&!player.transit){
      for(const e of player.exits){
        const at=landmarks[player.area]?.[e.id];if(!at)continue;
        marker(at[0],at[1],e.name,()=>travel(e.id),'exit',e.name,'arrow');
      }
      for(const a of player.listeners){
        marker(a.x,a.y-(player.area==='terrace'?130:107),'与'+a.name+'说话',()=>page('talk',a.look),'friend',a.name,'chat');
      }
      const at=site[player.area];
      if(at)marker(at[0],at[1]-37,at[4],()=>approach(at[2],at[3],()=>page('life')),'work',at[4],'star');
      player.floor.slice(0,8).forEach((f,i)=>marker(f.x+37+i%3*22,f.y-8+Math.floor(i/3)*17,
        '拾取'+f.name,()=>void act(f.ref),'find',f.name));
    }
    if(frame)position(frame);
  }
  function primary(){
    if(mode==='watch')return page('people');
    if(!available())return;
    if(player.transit)return stop();
    if(player.floor.length)return void act(player.floor[0].ref);
    if(site[player.area]){
      const [,,x,y]=site[player.area];return approach(x,y,()=>page('life'));
    }
    if(player.listeners.length)return page('talk',player.listeners[0].look);
    page('map');
  }
  function hudState(){
    const live=mode==='play',here=live?player.area:place.id;
    const clock=live?player.sky.time:snapshot.clock.paused?'已暂停':sky[snapshot.phase]??'观察中';
    const daytime=live?!player.sky.night:snapshot.phase!=='night';
    const weather=live?player.sky.weather:sky[snapshot.weather];
    const time=node('strong','',clock),areaName=node('b','',live?names[here]:place.label);
    const top=node('div','sea-weather');
    if(live||snapshot.weather||snapshot.phase)top.append(glyph(weather==='雨'?'rain':daytime?'sun':'moon'));
    top.append(time);
    if(weather)top.append(node('span','',weather));
    lamp.replaceChildren(top,areaName);
    const line=live?(slot==='saved'?'独立存档':'试玩')+'  ·  '+(life.active?'AI 生活中':'AI 关闭'):trim(world.name)+'  ·  只看朋友';
    where.textContent=line;
    tools.replaceChildren(tool('map','地图 M',()=>page('map')),tool('people','朋友手册 J',()=>page('people')));
    if(live)tools.append(tool('bag','背包 B',()=>page('bag')));
    tools.append(tool('more','设置和操作说明',()=>page('help')),tool('cross','离开海港',leave));
    bottom.replaceChildren();
    if(live&&player.transit){
      bottom.append(node('span','sea-route','前往 '+player.transit.name));
      if(player.walk.stop)bottom.append(action('停下',stop,'sea-stop'));
    }else{
      let label='查看朋友',pic;
      if(live){
        if(player.floor.length){label='拾取'+player.floor[0].name;pic=tile(player.floor[0].name);}
        else if(site[here]){label=site[here][4];pic=({home:3,market:5,square:2,beach:0})[here];}
        else if(player.listeners.length)label='和'+player.listeners[0].name+'说话';
        else label='打开地图';
      }
      const main=action(label,primary,'sea-context');
      if(pic!=null)main.prepend(item(pic));else main.prepend(glyph('chat'));
      main.append(node('kbd','','E'));bottom.append(main);
      if(live&&player.area!=='terrace'&&player.listeners.length)bottom.append(tool('chat','当面交谈 T',()=>page('talk',player.listeners[0].look)));
    }
    if(live&&player.heard?.length){
      clearTimeout(hearing);const v=player.heard.at(-1);
      const next=node('div','sea-said');next.append(node('b','',v.name),node('span','',v.text));
      news.replaceChildren(next);heardUntil=now()+v.validForMs;
      hearing=setTimeout(()=>{news.replaceChildren();if(activePage==='talk')fillSheet();},Math.max(1,v.validForMs-100));
    }else{news.replaceChildren();heardUntil=0;}
  }
  function render(){
    if(local.aborted)return;
    if(mode==='front')return entry();
    if(!player&&!snapshot)return;
    root.dataset.mode=mode;front.hidden=true;blind.hidden=true;hud.hidden=false;
    if(mode==='watch')look=seen(snapshot,place);
    const textual=textMode()||(mode==='watch'&&!look.draw);
    root.dataset.art=textual?'off':'on';labels.hidden=textual;
    canvas.hidden=textual;hudState();hudMarkers();
    if(textual){
      pier?.clear();
      if(!activePage)page('text');else fillSheet();
    }else{
      void show(mode==='play'?playing(player):look.draw);
      if(activePage)fillSheet();
    }
  }
  function page(name,who){
    if(local.aborted)return;
    held.clear();sprinting=false;
    if(!activePage)prevFocus=document.activeElement;
    if(name!==activePage||who!==selected){draft='';spoken=undefined;paper.scrollTop=0;}
    activePage=name;selected=who;sheet.hidden=false;
    labels.inert=true;hud.inert=true;canvas.inert=true;
    fillSheet(true);
    (paper.querySelector('input')??paper.querySelector('button'))?.focus({preventScroll:true});
    sound.play('open');
  }
  function hideSheet(){
    activePage=null;sheet.hidden=true;paper.replaceChildren();
    labels.inert=false;hud.inert=false;canvas.inert=false;draft='';spoken=undefined;
    if(prevFocus?.isConnected&&!prevFocus.hidden)prevFocus.focus({preventScroll:true});
    else if(!canvas.hidden)canvas.focus({preventScroll:true});
    if(root.dataset.art==='off'&&mode!=='front'&&(player||snapshot))page('text');
  }
  function leave(){
    if(mode==='play'&&player?.present)return page('leave');
    if(mode==='watch'){entry();return;}
    close();
  }
  function back(){
    if(activePage==='text')return leave();
    if(activePage)hideSheet();else leave();
  }
  function goSee(id){
    const dest=snapshot?.places.find(p=>p.id===id);
    if(!dest)return;
    place=dest;hideSheet();pier?.follow();render();
  }
  async function ai(on){
    if(!available()||busy||!life.available||on&&!life.ticket)return;
    busy=true;const epoch=gen,t0=now();clearTimeout(poll);
    try{
      const result=await request(on?'ai/start':'ai/stop',on?{ticket:life.ticket,confirmed:true}:{});
      if(epoch!==gen||expired())return;
      accept(result,t0);hideSheet();info(life.active?'朋友们可以自己决定接下来做什么。':'本次 AI 生活已结束。');
    }catch(e){
      if(epoch===gen){
        if([403,410].includes(e.status))fail(e);
        else{info('没有确认启停结果。正在重新读取状态。');schedule(40);}
      }
    }finally{if(epoch===gen)busy=false;}
  }
  function fillSheet(newPage=false){
    if(!activePage)return;
    const live=mode==='play',v=player;
    const scroll=paper.scrollTop;
    const focus=paper.contains(document.activeElement)?document.activeElement?.ariaLabel:null;
    const p=activePage;
    const activeInput=p==='talk'&&!newPage&&paper.querySelector('input');
    // Never tear down an IME composition on a state refresh. Recheck the
    // target and obtain its current reference at submit time.
    if(activeInput){
      const heard=paper.querySelector('.sea-replies');
      if(heard)heard.replaceChildren(...replies());
      return;
    }
    const titleMap={help:'旅行设置',life:site[v?.area]?.[4]??'生活',bag:'随身背包',
      map:live?'海港地图':'世界地图',people:'朋友手册',talk:'当面交谈',friend:'朋友近况',
      text:'眼前的风景',leave:'离开海港',model:'AI 自主生活',notes:'贝壳风铃'};
    const head=node('header','sea-head'),body=node('div','sea-content');
    const icon=({bag:3,map:20,life:2,people:13,friend:13,model:24,notes:2})[p];
    if(icon!=null)head.append(item(icon));
    head.append(node('h2','',titleMap[p]),tool('cross',p==='text'?'返回':'收起',back));
    paper.replaceChildren(head,body);
    paper.dataset.page=p;
    const line=(text,cls='')=>body.append(node('p',cls,text));
    const hint=text=>body.append(node('small','',text));
    const row=(...els)=>{const r=node('div','sea-row');r.append(...els);body.append(r);return r;};
    const pick=(name,fn,cls='',pic)=>{
      const b=action(name,fn,cls);
      if(pic!=null)b.prepend(item(pic));return b;
    };
    const link=(name,fn,cls='',pic)=>body.append(pick(name,fn,cls,pic));
    const go=(name,screen)=>link(name,()=>page(screen));
    function travelList(){
      const dest=live?v.exits:snapshot.places;
      const grid=node('div','sea-grid');
      for(const d of dest){
        const b=pick(d.name??d.label,()=>live?travel(d.id):goSee(d.id),'sea-destination',
          live||snapshot.preset==='preset.seaside'?({home:40,terrace:11,garden:7,square:8,market:5,beach:0,study:13,kitchen:27,bedroom:25})[d.id]:20);
        b.disabled=!live&&d.id===place.id;
        grid.append(b);
      }
      body.append(grid);
    }
    function friendList(){
      const people=live?v.listeners:snapshot.actors;
      if(!people.length)line(live?'身边暂时没有可以搭话的朋友。':'这里还没有可见的朋友。');
      for(const [index,a] of people.entries()){
        const actorLook=live?a.look:['sage','star','tide','guest'][Number.parseInt(a.id.slice(0,2),16)%4];
        const b=pick(a.name??a.label,()=>live?page('talk',a.look):page('friend',a.id),'sea-entry');
        b.prepend(face(actorLook));
        b.append(node('small','',live?a.activity??'可以搭话':doing[a.activity]??snapshot.places.find(p=>p.id===a.place)?.label));
        body.append(b);
      }
    }
    function replies(){
      const result=[];
      if(spoken)result.push(node('p','sea-mywords','我　'+spoken));
      if(heardUntil>now())for(const a of player?.heard??[])result.push(node('p','',a.name+'　'+a.text));
      return result;
    }
    function bag(){
      if(!v.bag.length)line('背包里空空的。露台和潮池边有贝壳可以捡。');
      v.bag.forEach((f,i)=>{
        const r=row(item(tile(f.name)),node('b','',f.name));
        if(f.storeRef)r.append(pick('存入箱中',()=>void act(player?.bag[i]?.storeRef)));
        r.append(pick('放下',()=>void act(player?.bag[i]?.ref)));
      });
      if(v.atHome){
        const near=Math.hypot(v.walk.x-676,v.walk.y-538)<=80;
        if(!near){link('走到松木箱旁',()=>{hideSheet();approach(676,538,()=>page('bag'));});return;}
        line('松木箱　'+v.box.length+' / 2','sea-divider');
        v.box.forEach((f,i)=>row(item(tile(f.name)),node('b','',f.name),pick('取回',()=>void act(player?.box[i]?.ref))));
      }
      for(const f of v.floor)link('拾取'+f.name,()=>void act(f.ref),'',tile(f.name));
    }
    if(p==='map'){
      line('你在 '+(live?names[v.area]:place.label),'sea-intro');
      if(live){
        hint(v.transit?'正在前往 '+v.transit.name:'选择一条相连的小路，或回到画面点击路标。');
        if(!v.transit){
          const path=node('div','sea-itinerary');
          for(const id of ['home','terrace','beach','square','garden','market']){
            const e=pick(names[id],()=>travel(id));
            e.dataset.place=id;
            if(v.area===id)e.classList.add('sea-current');
            e.disabled=!v.exits.some(a=>a.id===id);path.append(e);
          }
          body.append(path);
          hint('广场往北是菜园，往南是风铃工坊。');
          go('查看风铃手记','notes');
        }
      }else{
        travelList();
        const adjacent=snapshot.edges.filter(e=>e.from===place.id).map(e=>snapshot.places.find(p=>p.id===e.to)?.label);
        if(adjacent.length)hint('小路通往　'+adjacent.join('、'));
        if(look.items.length)line('在这里可以看到　'+look.items.map(i=>i.label).join('、'));
      }
    }
    if(p==='notes'){
      const count=v.bag.filter(a=>/贝壳$/.test(a.name)).length;
      line(v.bag.some(a=>a.name==='贝壳风铃')?'背包里有一串做好的风铃。':'你随身带了 '+count+' 枚贝壳。','sea-intro');
      row(item(1),node('p','','到海景露台和潮池海岸各捡一枚贝壳。退潮时也可以在潮池里找。'));
      row(item(5),node('p','','沿石板路到灯塔广场，向南走到绿屋顶的风铃工坊，用两枚贝壳做一串风铃。'));
      row(item(2),node('p','','把风铃挂在家中，或安装到广场的公共架上。成为公共陈设的风铃无法取回。'));
      go('打开地图','map');
    }
    if(p==='bag')bag();
    if(p==='people'){
      hint(live?'只有此刻能听见你说话的朋友，才会出现在这里。':'点开朋友，看看此刻在哪里、在做什么。');
      friendList();
      if(live)link(life.active?'管理 AI 生活':'了解 AI 生活',()=>page('model'));
    }
    if(p==='friend'){
      const a=snapshot.actors.find(x=>x.id===selected);
      if(!a)return hideSheet();
      const at=snapshot.places.find(k=>k.id===a.place);
      const using=snapshot.objects.find(k=>k.id===a.usingFacilityId&&k.place===a.place);
      row(face(['sage','star','tide','guest'][Number.parseInt(a.id.slice(0,2),16)%4]),node('h2','',a.label));
      line(at.label+(a.activity?'　·　'+doing[a.activity]:'')+(using?'　·　'+using.label:''));
      link('去这里看看',()=>goSee(a.place),'sea-primary');
      if(chat)link('回工坊私聊',()=>close(a.id));
    }
    if(p==='talk'){
      const a=v.listeners.find(a=>a.look===selected);
      if(!a)return hideSheet();
      row(face(a.look),node('h2','',a.name),node('small','',a.activity??names[v.area]));
      const words=node('div','sea-replies');words.append(...replies());body.append(words);
      const form=node('form','sea-talk'),input=node('input');
      input.maxLength=160;input.placeholder='想对'+a.name+'说些什么？';input.value=draft;
      input.setAttribute('aria-label','当面说的话');input.autocomplete='off';
      input.addEventListener('input',()=>{draft=input.value;});
      const submit=node('button','sea-primary','说出来');
      submit.type='submit';
      form.addEventListener('submit',async e=>{
        e.preventDefault();
        const text=input.value.trim(),listener=player?.listeners.find(p=>p.look===a.look&&p.name===a.name);
        if(!text||!listener||busy||submit.disabled)return;
        submit.disabled=true;
        try{
          if(await act(listener.ref,{text})){
            input.value='';words.replaceChildren(...replies());
          }
        }finally{submit.disabled=false;input.focus();}
      });
      form.append(input,submit);body.append(form);
      hint(life.active?'对方可以回应，也可以选择安静地待一会儿。':'AI 已关闭。对方能听见，但不会自动回复。');
      if(life.available&&!life.active)go('开启 AI 自主生活','model');
      for(const option of v.life?.actions??[])if(option.label.includes(a.name))link(option.label,()=>void act(option.ref));
    }
    if(p==='life'){
      if(v.life?.summary)line(v.life.summary,'sea-intro');
      for(const e of v.life?.actions??[])link(e.label,()=>void act(e.ref),'sea-primary');
      for(const e of v.floor)link('拾取'+e.name,()=>void act(e.ref),'',tile(e.name));
      if(v.atHome)go('收纳与取回','bag');
      if(!v.life?.actions.length||v.area==='market')go('风铃手记','notes');
      if(v.listeners.length)go('看看身边的朋友','people');
    }
    if(p==='model'){
      if(!life.available){
        line('当前是独立试玩。你可以四处走走、说话、捡贝壳、做风铃，朋友不会自动作答。');
        hint('开启自主生活需要由单人宿主确认使用者和模型。已有世界的朋友仍沿用原来的运行设置。');
      }else if(life.active){
        line('朋友们正在自主生活。剩余最多 '+Math.ceil(life.remainingMs/1000)+' 秒。');
        hint('已请求 '+life.attempts+' / '+life.limit+' 次。停止后，已经交给模型的请求仍可能计费。');
        link('停止 AI 生活',()=>void ai(false),'sea-primary');
      }else{
        line('启用后，朋友可以自己观察、走动、交谈或休息。会将这个独立存档中角色各自看到的现场与记忆发送给所选模型。');
        hint('本次最多 3 分钟、12 次、0.10 美元。同档每日最多 36 次、0.30 美元。可提前停止，离场后停止。');
        if(life.reason==='budget')hint('上一轮已达到限额。');
        link('同意本次费用并开启',()=>void ai(true),'sea-primary');
      }
    }
    if(p==='help'){
      line('点地面走动，拖动画面看远处，点人物或路标互动。连续点两下地面可跑步。');
      hint('方向键 / WASD 移动，Shift 跑步，E 互动，T 说话，B 背包，M 地图，J 朋友，F 全屏，Esc 返回。');
      if(live){
        hint((slot==='memory'?'临时档 · 关闭海港后清空':'本机独立档 · 离场保留背包与位置')+'。每次在场五分钟，到时可以再次入住。');
        row(pick('贝壳风铃',()=>page('notes')),pick('AI 生活',()=>page('model')));
      }
      if(!noArt)row(pick('缩小',()=>scale(-.17)),pick('跟随',()=>{pier.follow();hideSheet();}),pick('放大',()=>scale(.17)));
      row(pick(sound.enabled?'关闭声音':'开启声音',()=>{sound.toggle();fillSheet();}),pick('全屏',fullscreen));
      if(!noArt)link(userText?'切回画面':'使用文字视图',toggleText);
      if(live)link('暂时离场',()=>void act(v.leave));
      link('返回工坊',leave);
    }
    if(p==='leave'){
      line(slot==='memory'?'回工坊会清空这次临时试玩的背包、位置和记录。':'本次 AI 生活会结束。背包和位置会留在这座独立海港。');
      link('继续游玩',()=>{if(textMode())page('text');else hideSheet();},'sea-primary');
      link('暂时离场，保留本次进度',()=>void act(v.leave));
      link(slot==='memory'?'结束试玩并回工坊':'离开并回工坊',()=>close());
    }
    if(p==='text'){
      line(live?names[v.area]:place.label,'sea-intro');
      if(live){
        if(v.transit){line('正在前往 '+v.transit.name);if(v.walk.stop)link('停下',stop);}
        else{
          row(...['N','W','S','E'].map((direction,i)=>pick(['上','左','下','右'][i],()=>void act(player.walk.ref,{walk:{direction,run:false}}))));
          for(const e of v.floor)link('拾取'+e.name,()=>void act(e.ref));
          if(site[v.area]){
            const [,,x,y,label]=site[v.area];
            if(Math.hypot(v.walk.x-x,v.walk.y-y)>72)link('走近'+label,()=>void act(player.walk.ref,{walk:{x,y,run:false}}));
            else link(label,()=>page('life'));
          }
          go('背包与收纳','bag');
        }
      }else{
        if(!look.draw)hint('这个地点暂用文字展示。');
        for(const item of look.items)line(item.label);
      }
      friendList();travelList();
      go('设置与离场','help');
      if(!noArt&&userText)link('切回画面',toggleText);
      link('离开海港',leave);
    }
    paper.scrollTop=scroll;
    if(focus&&!newPage)Array.from(paper.querySelectorAll('button')).find(e=>e.ariaLabel===focus)?.focus({preventScroll:true});
  }
  function toggleText(){
    userText=!userText;hideSheet();render();
    if(!userText&&activePage==='text'&&root.dataset.art==='on')hideSheet();
  }
  function scale(amount){if(pier)zoom=pier.zoom(zoom+amount);}
  function fullscreen(){
    const req=document.fullscreenElement?document.exitFullscreen():root.requestFullscreen?.();
    if(!req)return info('当前窗口不支持全屏。');
    req.catch(()=>info('当前窗口不能全屏。'));
  }
  function keyDown(e){
    if(e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
    const key=keyOf(e);
    if(key==='Escape'){
      e.preventDefault();e.stopPropagation();
      if(!e.repeat)back();return;
    }
    if(e.target.matches('input,textarea')||activePage||mode==='front')return;
    if(key==='Shift'){sprinting=true;return;}
    if(available()&&Object.hasOwn(directions,key)){
      e.preventDefault();if(e.repeat)return;
      held.set(key,directions[key]);sprinting=e.shiftKey;
      resume();return;
    }
    const commands={m:()=>page('map'),j:()=>page('people'),f:fullscreen,e:primary,
      b:()=>available()&&!player.transit&&page('bag'),t:()=>available()&&
        (player.listeners.length?page('talk',player.listeners[0].look):info('身边没有可以搭话的朋友。')),
      '+':()=>scale(.15),'=':()=>scale(.15),'-':()=>scale(-.15)};
    if(Object.hasOwn(commands,key)&&!e.repeat){e.preventDefault();commands[key]();}
  }
  function tap(e){
    const rect=canvas.getBoundingClientRect();
    const pt=pier?.point(e.clientX-rect.left,e.clientY-rect.top);
    if(!pt)return;
    if(mode==='watch'){
      const i=look.draw?.actors.findIndex(a=>Math.abs(pt.x-a.x)<44&&pt.y<a.y+5&&pt.y>a.y-132);
      if(i>=0)page('friend',look.visible[i].id);else page('map');
      return;
    }
    if(!available()||activePage)return;
    if(player.transit){
      if(player.walk.stop)stop();
      return;
    }
    const a=player.listeners.find(a=>Math.abs(pt.x-a.x)<42&&pt.y<a.y+5&&pt.y>a.y-117);
    if(a)return page('talk',a.look);
    const current=site[player.area];
    if(current&&Math.hypot(pt.x-current[0],pt.y-current[1])<54)return approach(current[2],current[3],()=>page('life'));
    for(const d of player.exits){
      const gate=landmarks[player.area]?.[d.id];
      if(gate&&Math.hypot(pt.x-gate[0],pt.y-gate[1])<49)return travel(d.id);
    }
    const running=e.shiftKey||now()-lastHit<380;
    lastHit=now();walk(pt,running);
  }
  function hook(){
    on(canvas,'pointerdown',e=>{
      if(e.button!==0)return;
      canvas.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
    });
    on(canvas,'pointermove',e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(drag.moved||Math.hypot(dx,dy)>6){
        drag.moved=true;pier?.pan(dx,dy);drag.x=e.clientX;drag.y=e.clientY;
      }
    });
    on(canvas,'pointerup',e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const click=!drag.moved;drag=null;
      if(click)tap(e);
    });
    on(canvas,'pointercancel',()=>{drag=null;held.clear();});
    on(canvas,'wheel',e=>{e.preventDefault();scale(e.deltaY<0?.14:-.14);},{passive:false});
    on(root,'cancel',e=>{e.preventDefault();back();});
    on(sheet,'click',e=>{if(e.target===sheet&&activePage!=='text')back();});
    on(document,'keydown',keyDown,{capture:true});
    on(document,'keyup',e=>{const k=keyOf(e);if(k==='Shift')sprinting=false;held.delete(k);});
    on(window,'blur',()=>{held.clear();sprinting=false;});
    on(window,'pagehide',()=>close());
    on(signal,'abort',()=>close(),{once:true});
    on(document,'visibilitychange',()=>{
      held.clear();sprinting=false;drag=null;
      if(document.hidden){
        sound.suspend();++gen;clear();busy=false;loading('回到海港…');
      }else{
        sound.resume();
        if(mode==='front')entry();
        else if(session||mode==='watch')void sync();
        else entry();
      }
    });
  }
  view.append(canvas,labels);const status=node('div','sea-status');status.append(lamp,where);
  hud.append(status,tools,bottom,news);
  root.append(view,blind,hud,front,sheet,toast);document.body.append(root);
  root.showModal();hook();hud.hidden=true;
  window.render_game_to_text=expose;window.advanceTime=advance;
  try{
    const {makePier}=await import('./town-pier.js');
    pier=await makePier(canvas,{signal:local,fail:fallback,painted:position});
  }catch{noArt=true;}
  if(!local.aborted)entry();
}

// Entirely local synthesis. Only explicit sound settings start an audio device.
function music(){
  let ctx,master,sea;
  function play(kind){
    if(!ctx||ctx.state!=='running')return;
    const notes={open:[523],enter:[392,494,587,784],take:[659,988],say:[392,523],step:[109]}[kind]??[];
    notes.forEach((hz,i)=>{
      const osc=ctx.createOscillator(),gain=ctx.createGain(),at=ctx.currentTime+i*.095;
      osc.type=kind==='step'?'triangle':'sine';osc.frequency.value=hz;
      gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(kind==='step'?.07:.15,at+.013);
      gain.gain.exponentialRampToValueAtTime(.0001,at+(kind==='step'?.1:.68));
      osc.connect(gain).connect(master);osc.start(at);osc.stop(at+.78);
    });
  }
  function close(){if(ctx){sea?.stop();void ctx.close().catch(()=>{});ctx=null;sea=null;}}
  function toggle(){
    if(ctx)return close();
    if(!window.AudioContext)return;
    ctx=new AudioContext();
    master=ctx.createGain();master.gain.value=.38;master.connect(ctx.destination);
    const buffer=ctx.createBuffer(1,ctx.sampleRate*6,ctx.sampleRate);
    const data=buffer.getChannelData(0);
    for(let i=0;i<data.length;i++)data[i]=(Math.random()*2-1)*(.15+.13*Math.sin(i*2*Math.PI/data.length));
    sea=ctx.createBufferSource();sea.loop=true;sea.buffer=buffer;
    const filter=ctx.createBiquadFilter();filter.type='lowpass';filter.frequency.value=690;
    sea.connect(filter).connect(master);sea.start();void ctx.resume().then(()=>play('enter'));
  }
  return {play,toggle,close,get enabled(){return !!ctx;},suspend:()=>ctx?.suspend(),resume:()=>ctx?.resume()};
}
