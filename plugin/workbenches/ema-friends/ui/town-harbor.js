// Harbor workbench shell. All world operations stay here. The art module never
// sees sessions, model configuration, conversations, commands or receipts.
import {thumbstick,labelPoint,pickupTargets} from './town-breeze.js';
import {title,names,locations,landmarks,site,tile,doing,sky,playing,seen,validate,beachcombing,portrait} from './town-tales.js';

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
const failures={
  INVALID_CODE:'一次码无效或已经过期，请在本机重新签发。',
  MODEL_UNAVAILABLE:'这次选择的模型不可用。请核对本机项目，再签发新的许可。',
  BUSY:'海港正忙，请先关闭占用同一存档的窗口。使用本机档时请重新签发一次码。',
  NEEDS_ATTENTION:'海港暂时无法继续，已停止本次操作。',
  STALE_VIEW:'眼前的东西变了，请重新选择。',
  EXPIRED:'这次停留已结束。',FORBIDDEN:'这次进入许可已失效。',
  SCENE_UNAVAILABLE:'暂时看不到这个世界的公开场景。'
};
let mounted;
export async function openHarbor({world,signal,chat,returnTo,standalone=false,modelReady=false}){
  if(mounted||signal.aborted)return;
  await waitCSS();
  if(signal.aborted||mounted)return;
  const root=mounted=node('dialog','sea');
  root.setAttribute('aria-label',title);
  const endTrial=standalone?'结束试玩，返回标题':'结束试玩并回工坊';
  const endSave=standalone?'关闭存档，返回标题':'离开并回工坊';
  root.classList.toggle('sea-standalone',standalone);
  const ctrl=new AbortController(),local=ctrl.signal;
  const view=node('div','sea-viewport'), canvas=node('canvas','sea-canvas');
  canvas.tabIndex=0;canvas.setAttribute('aria-label','海港。点击地面行走，按 M 查看地图。');
  const labels=node('div','sea-labels'),hud=node('div','sea-hud'),front=node('div','sea-front');
  const lamp=node('div','sea-clock'), where=node('div','sea-where'), tools=node('div','sea-tools');
  const stick=node('div','sea-stick'),knob=node('i','sea-knob');
  stick.setAttribute('aria-hidden','true');stick.append(knob);
  const bottom=node('div','sea-bottom'), news=node('div','sea-news'), toast=node('div','sea-toast');
  toast.setAttribute('role','status');news.setAttribute('aria-live','polite');
  const sheet=node('div','sea-curtain'),paper=node('section','sea-paper');
  sheet.hidden=true;sheet.append(paper);toast.hidden=true;
  const blind=node('div','sea-blind','正在展开海图…');
  const sound=music();
  let mode='front',pier=null,noArt=false,userText=false,zoom=1,gen=0,busy=false;
  let session,slot,player,life,snapshot,place,activePage,selected;
  let expiry=0,expires,poll,notice,hearing,frame,prevFocus,reading=false,stopQueued=false;
  let labelsDrawn=[],held=new Map(),sprinting=false,look,drag,area,pendingInput,journey;
  let lastHit=-Infinity,draft='',spoken,target,receiptPending,confirmAction;
  let chargePossible=false,heartbeat,pulseTimer,exiting=false;
  const on=(el,type,fn,opts={})=>el.addEventListener(type,fn,{...opts,signal:local});
  const resetStick=thumbstick(stick,knob,on,(direction,run)=>{
    if(!direction){
      held.delete('touch');sprinting=false;
      return;
    }
    if(!available()||activePage||expired())return;
    target=redirect=undefined;sprinting=run;
    if(held.get('touch')!==direction){held.set('touch',direction);resume();}
  });
  function action(text,fn,cls='',label){
    const el=button(text,()=>{if(local.aborted)return;
      if(reading&&mode==='play'){pendingInput=fn;return;}
      fn();},cls,label);
    return el;
  }
  function tool(id,label,fn){
    const el=action('',fn,'sea-tool',label);
    el.title=label;el.append(glyph(id));return el;
  }
  function info(message,ms=2350){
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
      items:player?.bag.map(x=>x.name),album:player?.album?.map(x=>x.name),garden:player?.life?.garden?.stage,
      moving:player?.transit?.name,modelActive:life?.active,message:!toast.hidden?toast.textContent:undefined};}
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
    if(!labelsDrawn.length)return;
    const {width:w,height:h,scale}=v;
    const reserved=[lamp,where,tools,stick,bottom].map(e=>e.getBoundingClientRect()).filter(r=>r.height&&r.width);
    const poses=[];
    const room=look?.draw?.plate??locations[player?.area];
    const height=({quay:143,hill:108,tide:122,room:187,day:187})[room]??168;
    const people=player&&!player.transit?[player.walk,...player.listeners]:look?.draw?.actors??[];
    for(const a of people){
      const x=v.x+a.x*scale,y=v.y+a.y*scale,size=height*scale;
      poses.push({left:x-size*.17,right:x+size*.17,top:y-size*.87,bottom:y-size*.28});
    }
    const finds=[];
    for(const {x,y,kind,el} of labelsDrawn)if(kind==='find'){
      const px=Math.round(v.x+x*scale),py=Math.round(v.y+y*scale);
      if(px<1||px>w-1||py<1||py>h-1)continue;
      finds.push({x:px,y:py,el});
      reserved.push({left:px-21,right:px+21,top:py-20,bottom:py+20});
    }
    pickupTargets(finds);
    for(const {x,y,el,kind} of labelsDrawn){
      const cx=v.x+x*scale,cy=v.y+y*scale,pin=kind==='exit';
      el.hidden=textMode()||(!pin&&(cx<1||cx>w-1||cy<1||cy>h-1));
      if(!el.hidden){
        const side=(el._half??=el.offsetWidth/2)+6;
        const {x:dx,y:dy}=kind==='find'?{x:Math.round(cx),y:Math.round(cy)}:labelPoint(cx,cy,side,v,reserved,poses);
        if(pin){
          const edge=Math.hypot(cx-dx,cy-dy)>22;
          el.classList.toggle('edge',edge);
          const r=(edge?Math.atan2(cy-dy,cx-dx):Math.atan2(cy-h/2,cx-w/2))*180/Math.PI+45;
          if(Math.abs(r-(el._r??999))>=1){el.style.setProperty('--dir',r+'deg');el._r=r;}
        }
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
    clearTimeout(poll);clearTimeout(expires);clearTimeout(hearing);held.clear();resetStick();
    pier?.clear();player=snapshot=look=place=life=frame=undefined;expiry=0;
    root.classList.remove('sea-crossing');
    confirmAction=pendingInput=prevFocus=redirect=undefined;reading=stopQueued=sprinting=false;drag=null;lastHit=-Infinity;
    front.inert=hud.inert=labels.inert=canvas.inert=false;hud.hidden=true;front.replaceChildren();labels.replaceChildren();labelsDrawn=[];news.replaceChildren();
    sheet.hidden=true;paper.replaceChildren();activePage=null;draft='';spoken=selected=target=undefined;
    labels.hidden=true;bottom.replaceChildren();info('');
  }
  function stopHeartbeat(){
    clearTimeout(pulseTimer);heartbeat=null;
  }
  function beginHeartbeat(key){
    if(!key||expired()||!available())return;
    stopHeartbeat();heartbeat=key;
    async function beat(){
      if(key!==heartbeat||expired()||!available())return;
      try{
        const res=await request('ai/pulse',{heartbeat:key},3400);
        if(res.ok!==true)throw Error('STALE_VIEW');
        if(key===heartbeat)pulseTimer=setTimeout(beat,2400);
      }catch(e){
        if(key===heartbeat&&!local.aborted)feeWarning(false,e.status===403);
      }
    }
    pulseTimer=setTimeout(beat,2400);
  }
  // Only a confirmed start can arm the foreground lease. Re-reading an active
  // snapshot after losing contact must not renew it or resume any billing.
  function feeWarning(leaving=false,denied=false){
    ++gen;clear();stopHeartbeat();chargePossible=true;busy=exiting=false;
    mode='play';loading('');
    const line='没有收到停用确认，AI 仍可能计费。海港已停止续期，服务端在最后一次续期 8 秒后停止新请求。已发出的请求仍可能产生费用。';
    const note=node('p','sea-fee-notice',line);
    // A denial can come from the host or its enclosing service. The client
    // cannot equate either with a stop receipt, but can discard its own grant.
    const forget=action('返回标题，不再核验',()=>{
      if(busy)return;
      const id=session;
      chargePossible=false;session=receiptPending=journey=null;
      if(id)void dismiss(id);
      entry('已停止续期，未取得停用回执。已发出的 AI 请求仍可能产生费用。');
    });
    forget.hidden=!denied;
    if(denied)note.prepend('本次许可不可用。');
    const verify=action('停用并核验',async()=>{
      if(busy||!session)return;
      const epoch=gen;busy=true;verify.disabled=true;
      try{
        const t0=now(),r=await request('ai/stop',{});
        if(epoch!==gen||local.aborted)return;
        if(r.life?.active!==false)throw Error('UNKNOWN');
        chargePossible=false;busy=false;
        if(leaving)return void close();
        if(receiptPending){uncertain();return;}
        accept(r,t0);info('已确认 AI 生活停止。');
      }catch(e){
        if(epoch!==gen||local.aborted)return;
        if(e.status===410){session=receiptPending=journey=null;chargePossible=false;entry('海港已关闭。');}
        else{
          busy=false;verify.disabled=false;forget.hidden=false;
          note.textContent=(e.status===403?'本次许可不可用。':'暂时无法核验，请检查连接。')+line;
        }
      }
    },'sea-primary');
    blind.replaceChildren(note,verify,action('关闭海港',()=>close()),forget);
    verify.focus();
  }
  async function close(sendTo,forced=false){
    if(local.aborted||exiting&&!forced)return;
    stopHeartbeat();
    if(!forced&&session&&chargePossible){
      const epoch=++gen;
      clear();exiting=true;loading('正在关闭海港并停止 AI 生活…');
      try{
        const answer=await request('close',{});
        if(answer.closed!==true)throw Error('UNKNOWN');
      }catch(e){
        if(local.aborted||epoch!==gen)return;
        if(e.status!==410){feeWarning(true,e.status===403);return;}
      }
      if(local.aborted||epoch!==gen)return;
      chargePossible=false;session=null;
    }
    gen++;clear();clearTimeout(notice);ctrl.abort();cleanupHooks();sound.close();
    if(session)void dismiss(session);
    session=receiptPending=journey=null;
    if(ownsFullscreen&&document.fullscreenElement===document.documentElement)void document.exitFullscreen().catch(()=>{});
    // Detach the hover targets as well. A pointer-triggered close can keep
    // the hidden curtain, its ancestors and their listeners alive in Blink.
    root.close();root.replaceChildren();root.remove();mounted=null;
    if(!signal.aborted){returnTo?.();if(sendTo)chat?.(sendTo);}
  }
  async function dismiss(id){
    try{await fetch('../api/harbor/close',{method:'POST',cache:'no-store',keepalive:true,
      headers:{'content-type':'application/json','x-ema-harbor':'v1','x-ema-session':id},body:'{}'});}catch{}
  }
  async function request(op,body,timeout=5000){
    const reading=op==='watch';
    const headers=reading?{...world.headers}:{'x-ema-harbor':'v1'};
    if(!reading&&op!=='start'&&session)headers['x-ema-session']=session;
    if(body!==undefined)headers['content-type']='application/json';
    const response=await fetch(reading?'../api/town/world/scene':'../api/harbor/'+op,{
      signal:AbortSignal.any([local,AbortSignal.timeout(timeout)]),cache:'no-store',headers,keepalive:op==='ai/stop'||op==='close',
      method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body)});
    if(!response.ok){
      const code=await response.json().catch(()=>({}));
      const error=Error(code.error??'UNAVAILABLE');error.status=response.status;throw error;
    }
    return response.json();
  }
  function entry(reason){
    ++gen;clear();mode='front';root.dataset.mode=mode;busy=false;
    blind.hidden=true;root.dataset.art=textMode()?'off':'on';
    const cover=node('div','sea-cover');
    const mast=node('div','sea-brand'),brand=node('span','','E M A');
    mast.append(glyph('sail'),brand,node('span','sea-stamp','夏日篇'));
    const h=node('h1','sea-title','异世界');
    h.append(node('br'),document.createTextNode('朋友收集'));
    const options=node('div','sea-start');
    const begin=action(session?'回到海港':'入住试玩',()=>void join(),'sea-primary');
    begin.prepend(glyph('sail'));options.append(begin);
    if(!session)options.append(action('本机存档',()=>page('pair')));
    if(world){
      const watch=action('看望朋友',observe);
      watch.prepend(glyph('map'));options.append(watch);
    }
    cover.append(mast,h,node('p','sea-tagline','沿着海风，去见一位新朋友。'),options,
      node('small','sea-caption',session?'重新入场 · 保留本次背包与位置':'试玩不调用模型，原存档不变。'));
    if(reason)cover.append(node('p','sea-report',reason));
    front.append(cover);
    if(!standalone||session)front.append(action(standalone?'结束旅程':'回工坊',leave,'sea-quit'));
    front.hidden=false;
    if(!textMode())void show({plate:'lane',cover:true,center:{x:730,y:375},actors:[]});
    options.firstElementChild?.focus({preventScroll:true});
  }
  function fail(error){
    const denied=[403,410].includes(error.status);
    if(mode==='play'&&chargePossible&&session&&error.status!==410)return feeWarning(false,error.status===403);
    if(mode==='play'){stopHeartbeat();chargePossible=false;}
    // A read-only scene grant and a temporarily parked resident session are
    // independent. A failed observation must never discard their backpack.
    if(mode==='play'&&(denied||error.message==='NEEDS_ATTENTION')){
      if(session)void dismiss(session);
      session=receiptPending=journey=null;
    }
    if(!local.aborted)entry(mode==='watch'?'公开场景暂时不可用，请稍后重新进入。':
      failures[error.message]??'没有取得海港回执，请稍后再试。');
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
        if(chargePossible)return feeWarning();
        ++gen;clear();loading('正在重新确认现场…');busy=false;void sync();
      }
    },ms);
  }
  async function sync(){
    if(expired()||mode==='front')return;
    if(busy)return schedule(100);
    const epoch=gen,t0=now();busy=reading=true;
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
        const id=receiptPending??journey;
        const result=id?await request('receipt',{requestId:id}):await request('state');
        if(epoch!==gen||expired())return;
        if(id){
          if(!result.receipt){receiptPending=id;return uncertain();}
          if(receiptPending||result.receipt.status==='blocked')info(result.receipt.message);
          receiptPending=null;
          journey=result.receipt.status==='moving'?id:null;
          if(result.receipt.status==='blocked')target=null;
        }
        accept(result,t0);
      }
    }catch(e){
      if(epoch!==gen||local.aborted)return;
      if(mode==='play'&&session&&!e.status&&receiptPending)return uncertain();
      fail(e);
    }finally{
      if(epoch===gen){
        busy=reading=false;
        const input=pendingInput;pendingInput=null;
        if(input&&available())input();
        resume();
      }
    }
  }
  function accept(result,t0){
    if(!result?.view)throw Error('UNAVAILABLE');
    const v=result.view;
    if(result.life?.active!==true){
      if(chargePossible){
        const message={budget:'已达到模型费用或次数上限。',failed:'模型未能完成本轮，已停止 AI 生活。',expired:'本轮授权时间已到。',revoked:'本轮授权已失效。'};
        if(message[result.life?.reason])info(message[result.life.reason],4500);
      }
      stopHeartbeat();chargePossible=false;
    }else if(!heartbeat){
      return feeWarning();
    }
    if(!v.present){
      life=result.life;journey=null;
      entry('你已离场。再次入住会回到上次的位置。');return;
    }
    if(!v.walk||!Object.hasOwn(names,v.area)||!Number.isFinite(v.validForMs)||v.validForMs<=now()-t0){
      throw Error('EXPIRED');
    }
    // Each locally heard line has its own lifetime. Deduct the entire round
    // trip and never let a newer line, open sheet or re-render renew an older one.
    v.heard=(v.heard??[]).map(a=>({...a,until:t0+a.validForMs})).filter(a=>a.until>now());
    const previous=player;
    player=v;life=result.life;slot=result.mode;
    if(v.life?.notice&&v.life.notice!==previous?.life?.notice)info(v.life.notice,5500);
    if(!v.transit)journey=null;
    expire(Math.min(9000,v.validForMs-(now()-t0)));
    if(v.walk.motion)v.walk.motion={...v.walk.motion,remainingMs:Math.max(0,v.walk.motion.remainingMs-(now()-t0)*.5)};
    if(area!==v.area){
      area=v.area;target=undefined;
      if(pier&&area)zoom=pier.zoom(['garden','market'].includes(area)?(innerWidth>720?1.43:1.16):1);
      if(activePage&&!['help','map','notes'].includes(activePage))hideSheet();
      pier?.follow();
    }
    if(v.transit){
      spoken=undefined;
      if(!previous?.transit)info('');
    }
    if(selected&&!v.listeners.some(a=>a.look===selected)&&activePage==='talk')hideSheet();
    render();
    schedule(v.walk.motion?Math.min(1500,v.walk.motion.remainingMs+18):v.transit?Math.max(80,Math.min(850,v.transit.remaining*1000)):1550);
  }
  async function observe(){
    if(busy||!world)return;
    ++gen;clear();mode='watch';loading('沿着海风，去看朋友…');
    await sync();
  }
  async function join(code){
    if(busy)return;
    const epoch=++gen;
    clear();busy=true;mode='play';area=null;loading('把行李带到码头…');
    try{
      if(!session&&!code&&!textMode())pier?.prepareTrial();
      if(session&&receiptPending){busy=false;return sync();}
      const t0=now(),start=await request(session?'state':'start',session?undefined:code?{code}:{});
      if(epoch!==gen||local.aborted){
        if(start.session)void dismiss(start.session);
        return;
      }
      if(start.session)session=start.session;
      slot=start.mode;
      if(start.view.present){accept(start,t0);return;}
      busy=false;
      await act(start.view.join,{},true);
    }catch(e){if(epoch===gen)fail(e);}
    finally{if(epoch===gen){busy=false;resume();}}
  }
  function uncertain(){
    if(chargePossible)return feeWarning();
    ++gen;clear();busy=false;
    loading('上次操作的结果还未确认。');
    const retry=action('查询原单',()=>void sync(),'sea-primary');
    const leaveUnknown=action('离开海港',()=>{
      if(busy)return;
      if(slot!=='memory')return void close();
      activePage='receiptExit';
      const stay=action('继续查询',uncertain,'sea-primary');
      blind.replaceChildren(node('p','sea-fee-notice','上次操作的结果还没确认。结束试玩会清空临时背包、位置和记录。'),
        stay,action(endTrial,()=>close()));
      stay.focus();
    });
    blind.replaceChildren(node('p','','上次操作的结果还未确认。'),retry,leaveUnknown);
    retry.focus();
  }
  async function act(ref,extra={},joining=false){
    if(!ref||busy||receiptPending||(!joining&&!available()))return false;
    const epoch=gen,t0=now(),requestId=crypto.randomUUID();
    busy=true;clearTimeout(poll);
    const cmd={requestId,ref,...extra};
    // Hiding the page can interrupt any await, including the first send.
    // On return only query this id, never replay an uncertain operation.
    receiptPending=requestId;
    const departed=ref===player?.leave;
    const old=player;
    try{
      let result;
      try{result=await request('act',cmd);}
      catch(e){
        if(epoch!==gen)return false;
        if([400,403,409,410].includes(e.status)){receiptPending=null;throw e;}
        result=await request('receipt',{requestId});
      }
      if(epoch!==gen||expired())return false;
      const answer=result.receipt;
      if(!answer){uncertain();return false;}
      receiptPending=null;
      if(answer.status==='moving')journey=requestId;
      if(answer.status==='blocked'){
        if(!extra.walk||!extra.walk.direction)info(extra.walk?'这里走不过去。试试石板路或台阶。':answer.message);
        held.clear();target=null;
      }else if(answer.status==='committed'&&!departed&&!joining){
        if(extra.text){spoken=extra.text;draft='';}
        const met=extra.text&&result.view.album?.find(p=>!player?.album?.some(a=>a.look===p.look));
        if(met)info('初识 '+met.name+'  ·  已收进朋友手册',4000);
        else if(!extra.text&&ref!==player?.walk.stop)info(answer.message);
        sound.play(extra.text?'say':'take');
      }
      accept(result,t0);
      if(joining&&result.view.present)sound.play('enter');
      if(answer.status==='committed'&&old&&old.area===player?.area&&!textMode()){
        const item=old.floor.find(f=>f.ref===ref)??old.box.find(f=>f.ref===ref);
        const choice=old.life?.actions.find(a=>a.ref===ref);
        const kind=choice?.kind;
        const icon=item?tile(item.name):({craft:2,harvest:39,unhang:2,unvase:39,accept:2})[kind];
        if(item||kind)pier?.feedback({kind,icon});
      }
      return answer.status!=='blocked';
    }catch(e){
      if(epoch!==gen)return false;
      if([403,410].includes(e.status)){fail(e);return false;}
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
    if(!available()||busy)return;
    const exit=player.exits.find(e=>e.id===id);
    if(!exit)return;
    hideSheet();pier?.follow();held.clear();
    if(locations[id]===locations[player.area]){
      const [,,x,y]=landmarks[player.area][id];
      return walk({x,y},true);
    }
    const here=player.area;
    const [,,x,y]=landmarks[here][id];
    approach(x,y,()=>{
      const gate=player.exits.find(e=>e.id===id);
      if(here!==player.area||!gate)return;
      sound.play('step');
      void act(gate.ref);
    });
  }
  function walk(point,run=false){
    if(!available()||busy||!player.walk.ref||activePage&&activePage!=='text')return;
    pier?.follow();
    void act(player.walk.ref,{walk:{...point,run}}).then(ok=>{if(ok)sound.play('step');});
  }
  let redirect,ownsFullscreen=false;
  function stop(next){
    held.clear();target=null;redirect=next;
    if(player?.walk?.stop&&!busy)void act(player.walk.stop);
    else if(busy)stopQueued=true;
    else resume();
  }
  function resume(){
    if(!available()||busy||activePage&&activePage!=='text'||expired())return;
    if(stopQueued){stopQueued=false;if(player.walk.stop){stop(redirect);return;}}
    if(player.transit)return;
    if(redirect){const next=redirect;redirect=null;next();return;}
    if(target){
      const {x,y,next}=target;target=null;
      if(Math.hypot(x-player.walk.x,y-player.walk.y)<4){next();return;}
    }
    if(held.size&&player.walk.ref&&!activePage){
      const direction=[...held.values()].at(-1);
      queueMicrotask(()=>{if(held.size)walk({direction},sprinting);});
    }
  }
  function approach(x,y,next,radius=72){
    if(!available()||busy||!player.walk.ref)return;
    if(Math.hypot(player.walk.x-x,player.walk.y-y)<=radius)return next();
    if(activePage&&activePage!=='text')hideSheet();
    target={x,y,next};
    walk({x,y},true);
  }
  function meet(a){
    if(!available()||!a)return;
    const open=()=>{
      const peer=player.listeners.find(p=>p.look===a.look&&p.name===a.name);
      if(peer)page('talk',peer.look);
      else info('对方已经离开了。');
    };
    if(a.near||!a.approach)return open();
    approach(a.approach.x,a.approach.y,open,1);
  }
  function pickUp(f){
    if(f.ref)return void act(f.ref);
    approach(f.x,f.y,()=>{
      const near=player.floor.find(p=>p.x===f.x&&p.y===f.y&&p.name===f.name);
      info(near?'已走近，按 E 或再点一次拾取。':'这件东西已经不在这里了。');
    },1);
  }
  function marker(x,y,label,fn,kind,content,decoration){
    const el=action('',fn,'sea-pin '+kind,label);
    el.title=label;
    if(decoration)el.append(glyph(decoration));
    el.append(node('span','',content));
    labelsDrawn.push({el,x,y,kind});labels.append(el);
  }
  function hudMarkers(){
    labels.replaceChildren();labelsDrawn=[];
    if(textMode())return;
    if(mode==='watch'){
      look.draw?.actors.forEach((a,i)=>{
        const p=look.visible[i];
        const tall=['day','room','kitchen','attic'].includes(look.draw.plate);
        marker(a.x,a.y-(tall?159:117),p.label,()=>page('friend',p.id),'friend',p.label);
      });
    }else if(available()&&!player.transit){
      for(const a of player.listeners){
        marker(a.x,a.y-(player.area==='terrace'?130:107),'与'+a.name+'说话',()=>meet(a),'friend',a.name,'chat');
      }
      const at=site[player.area];
      if(at)marker(at[0],at[1]-37,at[4],()=>approach(at[2],at[3],()=>page('life')),'work',at[4],'star');
      for(const e of player.exits){
        const at=landmarks[player.area]?.[e.id];if(!at)continue;
        marker(at[0],at[1],e.name,()=>travel(e.id),'exit',e.name,'arrow');
      }
      for(const f of beachcombing(player))marker(f.cx,f.cy,(f.ref?'拾取':'走近')+f.name,()=>pickUp(f),'find',f.name);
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
    if(player.listeners.length)return meet(player.listeners[0]);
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
      bottom.append(node('span','sea-route',player.walk.motion&&player.transit.name===names[here]?
        (player.walk.motion.run?'奔跑中':'步行中'):'前往 '+player.transit.name));
      if(player.walk.stop)bottom.append(action('停下',stop,'sea-stop'));
    }else{
      let label='查看朋友',pic;
      if(live){
        if(player.floor.length){label='拾取'+player.floor[0].name;pic=tile(player.floor[0].name);}
        else if(site[here]){label=site[here][4];pic=({home:3,market:5,square:2,beach:0,garden:39})[here];}
        else if(player.listeners.length)label='和'+player.listeners[0].name+'说话';
        else label='打开地图';
      }
      const main=action(label,primary,'sea-context');
      if(pic!=null)main.prepend(item(pic));else main.prepend(glyph('chat'));
      main.append(node('kbd','','E'));bottom.append(main);
      if(live&&player.area!=='terrace'&&player.listeners.length)bottom.append(tool('chat','当面交谈 T',()=>meet(player.listeners[0])));
    }
    showHeard();
  }
  function showHeard(){
    clearTimeout(hearing);
    const lines=(player?.heard??[]).filter(a=>a.until>now());
    news.replaceChildren();
    if(!lines.length)return;
    const v=lines.at(-1),next=node('div','sea-said');
    next.append(node('b','',v.name),node('span','',v.text));
    news.append(next);
    const earliest=Math.min(...lines.map(a=>a.until));
    hearing=setTimeout(()=>{
      showHeard();
      if(activePage==='talk')fillSheet();
    },Math.max(1,earliest-now()));
  }
  function render(){
    if(local.aborted)return;
    if(mode==='front')return entry();
    if(!player&&!snapshot)return;
    root.dataset.mode=mode;front.hidden=true;blind.hidden=true;hud.hidden=false;
    if(mode==='watch')look=seen(snapshot,place);
    const textual=textMode()||(mode==='watch'&&!look.draw);
    root.dataset.art=textual?'off':'on';labels.hidden=textual;
    root.classList.toggle('sea-crossing',!!(player?.transit&&!player.walk.motion));
    if(activePage==='text'&&!textual)hideSheet();
    canvas.hidden=textual;hudState();hudMarkers();
    if(textual){
      pier?.clear();
      if(!activePage)page('text');else fillSheet();
    }else{
      void show(mode==='play'?playing(player,activePage==='talk'?selected:null):look.draw);
      if(activePage)fillSheet();
    }
  }
  function page(name,who){
    if(local.aborted||mode==='play'&&!player||mode==='watch'&&!snapshot)return;
    held.clear();resetStick();sprinting=false;target=redirect=null;
    if(!activePage)prevFocus=document.activeElement;
    if(name!==activePage||who!==selected){draft='';spoken=undefined;paper.scrollTop=0;}
    activePage=name;selected=who;sheet.hidden=false;
    front.inert=labels.inert=hud.inert=canvas.inert=true;
    fillSheet(true);
    (paper.querySelector('input')??paper.querySelector('button'))?.focus({preventScroll:true});
    if(name==='talk'&&!textMode()){
      const peer=player.listeners.find(a=>a.look===selected);
      const x=peer&&frame?frame.x+Math.max(peer.x,player.walk.x)*frame.scale:0;
      paper.dataset.edge=x>innerWidth*.62?'left':'right';
      pier?.follow();
      void show(playing(player,selected));
    }
    sound.play('open');
  }
  function hideSheet(){
    activePage=null;sheet.hidden=true;paper.replaceChildren();
    front.inert=labels.inert=hud.inert=canvas.inert=false;draft='';spoken=confirmAction=undefined;
    if(prevFocus?.isConnected&&!prevFocus.hidden)prevFocus.focus({preventScroll:true});
    else if(!canvas.hidden)canvas.focus({preventScroll:true});
    if(root.dataset.art==='off'&&mode!=='front'&&(player||snapshot))page('text');
  }
  function leave(){
    if(mode==='play'&&player?.present)return page('leave');
    if(mode==='watch'){entry();return;}
    if(mode==='front'&&session&&slot==='memory')return page('discard');
    if(mode==='front'&&standalone&&!session)return;
    close();
  }
  function back(){
    // Escape must never discard a pending operation, its save, or the chance
    // to check a stop receipt. The recovery view has explicit choices.
    if(mode==='play'&&!player){
      if(activePage==='receiptExit'&&!busy)uncertain();
      return;
    }
    if(activePage==='text')return leave();
    if(activePage==='memory')return page('people');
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
    if(on)chargePossible=true;
    else stopHeartbeat();
    try{
      const result=await request(on?'ai/start':'ai/stop',on?{ticket:life.ticket,confirmed:true}:{});
      if(epoch!==gen||expired())return;
      if(on&&result.life?.active)beginHeartbeat(result.life.heartbeat);
      accept(result,t0);
      if(epoch!==gen)return;
      hideSheet();info(life.active?'朋友们可以自己决定接下来做什么。':'本次 AI 生活已结束。');
    }catch(e){
      if(epoch===gen)fail(e);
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
      talkChoices(paper.querySelector('.sea-gifts'));
      return;
    }
    const titleMap={help:'旅行设置',life:site[v?.area]?.[4]??'生活',bag:'随身背包',
      map:live?'海港地图':'世界地图',people:'朋友手册',talk:'当面交谈',friend:'朋友近况',
      text:'眼前的风景',leave:'离开海港',model:'AI 自主生活',notes:'海边手记',
      pair:'本机存档',discard:'结束试玩',confirm:'挂在广场',memory:'相遇纪念'};
    const head=node('header','sea-head'),body=node('div','sea-content');
    const icon=({bag:3,map:20,life:({garden:39,home:40,market:5,beach:0})[v?.area]??2,
      people:13,friend:13,model:24,notes:2,pair:40,confirm:2,memory:13})[p];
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
      for(const a of people){
        const actorLook=live?a.look:portrait(snapshot,a.id);
        const b=pick(a.name??a.label,()=>live?meet(a):page('friend',a.id),'sea-entry');
        b.prepend(face(actorLook));
        b.append(node('small','',live?a.activity??(a.near?'当面交谈':'走近交谈'):describe(a)));
        body.append(b);
      }
    }
    function describe(a){
      const at=id=>snapshot.places.find(p=>p.id===id)?.label;
      return a.motion?[at(a.motion.from),at(a.motion.to)].join(' → '):[at(a.place),doing[a.activity]].filter(Boolean).join(' · ');
    }
    function talkChoices(container){
      if(!container)return;
      const gifts=(v.life?.actions??[]).filter(e=>e.exchange&&e.look===selected);
      const help=life.active?'对方可以回应，也可以保持安静。':'对方能听见你说话。AI 关闭时不会自动回应。';
      const hint=node('small','',help);
      const choices=[hint];
      if(life.available&&!life.active)choices.push(action('开启 AI 自主生活',()=>page('model')));
      if(v.life?.notice)choices.push(node('p','sea-intro',v.life.notice));
      if(gifts.some(e=>e.kind==='offer'||e.kind==='withdraw')){
        choices.push(node('small','','提议后风铃仍在你手里。只有对方当面收下，风铃才会交给对方。'));
      }
      for(const gift of gifts){
        const b=action(gift.label,()=>void act(gift.ref),'sea-gift');
        b.prepend(item(2));choices.push(b);
      }
      container.replaceChildren(...choices);
    }
    function replies(){
      const result=[];
      if(spoken)result.push(node('p','sea-mywords','我　'+spoken));
      for(const a of player?.heard??[])if(a.until>now())result.push(node('p','',a.name+'　'+a.text));
      return result;
    }
    function bag(){
      if(!v.bag.length)line('背包里空空的。露台和潮池边有贝壳可以捡。');
      v.bag.forEach(f=>{
        const r=row(item(tile(f.name)),node('b','',f.name));
        if(f.storeRef)r.append(pick('存入箱中',()=>void act(f.storeRef)));
        r.append(pick('放下',()=>void act(f.ref)));
      });
      if(v.atHome){
        const near=Math.hypot(v.walk.x-676,v.walk.y-538)<=80;
        if(!near){link('走到松木箱旁',()=>{hideSheet();approach(676,538,()=>page('bag'));});return;}
        line('松木箱　'+v.box.length+' / 2','sea-divider');
        v.box.forEach(f=>row(item(tile(f.name)),node('b','',f.name),pick('取回',()=>void act(f.ref))));
      }
      for(const f of v.floor)link('拾取'+f.name,()=>void act(f.ref),'',tile(f.name));
    }
    if(p==='pair'){
      line('在这台电脑上继续你的旅程。','sea-intro');
      if(standalone&&modelReady){
        hint('填入启动游戏时终端显示的 24 位一次码。AI 档与离线档分开保存。进入后在朋友手册里确认本轮费用，才会启用模型。');
      }else{
        hint(standalone?'填入启动游戏时终端显示的 24 位一次码。也可以在 EMA 项目另开终端，运行下方命令取得离线码。':
          '在 EMA 项目目录运行以下命令，把得到的 24 位一次码填在这里。离线档和 AI 档分开保存。');
        body.append(node('code','sea-command','pnpm harbor:access'));
      }
      const form=node('form','sea-talk'),code=node('input');
      code.type='password';code.placeholder='本机一次码';
      code.setAttribute('aria-label','本机一次码');code.autocomplete='off';code.spellcheck=false;
      code.maxLength=24;code.required=true;code.pattern='[A-Za-z0-9_\\-]{24}';
      const submit=node('button','sea-primary','打开存档');
      submit.type='submit';
      form.addEventListener('submit',e=>{
        e.preventDefault();
        if(busy||session||!code.validity.valid)return;
        const value=code.value;code.value='';
        void join(value);
      });
      form.append(code,submit);body.append(form);
      hint('一次码两分钟内有效。新码会撤销旧许可。本次绑定最多一小时，重新签发可继续同一存档。');
      const detail=node('details','sea-more-info');
      detail.append(node('summary','','使用 Penguin 模型'),
        node('p','',standalone?
          (modelReady?'如需换码，可在另一个终端查询可用模型并重新签发。':'请在 EMA 项目目录另开终端，先列出模型，再以所选模型启动游戏。请打开新终端显示的地址。'):
          '在运行插件的本机列出项目可用模型，再用选中的模型 ID 签发一次码。离线预览不接入模型。'),
        node('code','sea-command','pnpm harbor:access -- --list'),
        node('code','sea-command',standalone&&!modelReady?'pnpm play:harbor -- --model 模型ID':'pnpm harbor:access -- --model 模型ID'),
        node('p','','入场后在朋友手册确认本轮费用，才会启用。要撤销本项目的许可，可以运行'),
        node('code','sea-command','pnpm harbor:access -- --revoke'));
      body.append(detail);
    }
    if(p==='discard'){
      const chatRef=!live&&mode==='watch'?selected:null;
      line('结束试玩会清空这次临时旅程的背包、位置和手册。');
      if(chatRef)link('继续观察',()=>page('friend',chatRef),'sea-primary');
      else link('继续游玩',()=>void join(),'sea-primary');
      link(chatRef?'结束试玩并打开私聊':endTrial,()=>close(chatRef));
    }
    if(p==='map'){
      line('你在 '+(live?names[v.area]:place.label),'sea-intro');
      if(live){
        hint(v.transit?'正在前往 '+v.transit.name:'选择一条相连的小路，或回到画面点击路标。');
        if(!v.transit){
          const path=node('div','sea-itinerary');
          const chart={home:[313,72],terrace:[196,148],beach:[362,241],square:[206,269],garden:[73,76],market:[68,233]};
          for(const [id,[x,y]] of Object.entries(chart)){
            const e=pick(names[id],()=>travel(id));
            e.dataset.place=id;e.style.left=(100*x/440)+'%';e.style.top=(100*y/356)+'%';
            if(v.area===id){e.classList.add('sea-current');e.setAttribute('aria-current','location');}
            e.disabled=!v.exits.some(a=>a.id===id);path.append(e);
          }
          body.append(path);
          hint('从广场能走到菜园和风铃工坊。');
          go('风铃与海风花','notes');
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
      row(item(39),node('p','','到广场北边的篱笆菜园播种、浇水。过 30 个世界秒，摘一朵海风花带回家插瓶。'));
      go('打开地图','map');
    }
    if(p==='bag')bag();
    if(p==='people'){
      if(live){
        const album=v.album??[];
        if(v.transit)hint('到达后可以翻看相遇记录。');
        else{
          line('初识纪念　'+album.length+' / 3','sea-intro');
          const grid=node('div','sea-album');
          for(let n=0;n<3;n++){
            const a=album[n],stamp=a?action('',()=>page('memory',a.look),'sea-card','翻看与'+a.name+'的相遇'):node('article','sea-card');
            if(a)stamp.append(face(a.look),node('b','',a.name),node('small','',a.place),node('small','','第 '+a.day+' 天'));
            else stamp.append(glyph('sail'),node('small','','待相遇'));
            grid.append(stamp);
          }
          body.append(grid);
          hint(album.length?'点开一张纪念卡，翻看你们在哪里相遇。':'向身边的朋友打个招呼，收藏你们第一次相遇的风景。');
          line('在你身边','sea-divider');friendList();
        }
        link(life.active?'管理 AI 生活':life.available?'开启 AI 自主生活':'了解 AI 生活',()=>page('model'));
      }else{
        hint('点开朋友，看看此刻在哪里、在做什么。');friendList();
      }
    }
    if(p==='memory'){
      const a=v.album?.find(card=>card.look===selected);
      if(!a)return page('people');
      const label='第 '+a.day+' 天';
      const print=node('article','sea-print');
      print.dataset.place=Object.keys(names).find(id=>names[id]===a.place)??'';
      const photo=node('div','sea-photo'),caption=node('div','sea-caption-row');
      const image=face(a.look);
      const seal=node('div','sea-seal');
      seal.append(glyph('sail'),node('small','',label));
      photo.append(image,seal);
      caption.append(node('strong','',a.name),node('small','',a.place+' · 初识'));
      print.append(photo,caption);body.append(print);
      if(a.greetings===1)line('第 '+a.day+' 天，你在'+a.place+'第一次向'+a.name+'打了招呼。');
      else {
        line('你在 '+a.days+' 天里，一共向'+a.name+'说了 '+a.greetings+' 次话。');
        hint('最近一次打招呼　'+a.lastPlace+' · 第 '+a.lastDay+' 天');
      }
      const here=v.listeners.find(x=>x.look===a.look);
      if(here)link('和'+a.name+'说话',()=>meet(here),'sea-primary');
      link('回到朋友手册',()=>page('people'));
    }
    if(p==='friend'){
      const a=snapshot.actors.find(x=>x.id===selected);
      if(!a)return hideSheet();
      const at=snapshot.places.find(k=>k.id===a.place);
      const using=snapshot.objects.find(k=>k.id===a.usingFacilityId&&k.place===a.place);
      row(face(portrait(snapshot,a.id)),node('h2','',a.label));
      line(describe(a)+(using?'　·　'+using.label:''));
      if(at)link('去这里看看',()=>goSee(a.place),'sea-primary');
      if(chat)link('回工坊私聊',()=>session&&slot==='memory'?page('discard',a.id):close(a.id));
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
      const choices=node('div','sea-gifts');body.append(choices);talkChoices(choices);
    }
    if(p==='confirm'){
      if(!confirmAction||v.area!=='square'||!v.life?.actions.some(e=>e.kind==='install'))return hideSheet();
      line('这串风铃会留在灯塔广场，成为大家的公共陈设。安装后无法取回。');
      link('放回背包',()=>page('life'));
      link('确认捐出并安装',async()=>{
        const choice=confirmAction;
        if(await act(choice.ref)&&activePage==='confirm')hideSheet();
      },'sea-primary');
    }
    if(p==='life'){
      if(v.life?.summary)line(v.life.summary,'sea-intro');
      if(v.life?.garden?.remainingSeconds){
        const remaining=v.life.garden.remainingSeconds;
        const meter=node('progress','sea-growth');
        meter.max=30;meter.value=30-remaining;meter.setAttribute('aria-label','海风花生长进度');
        body.append(meter);hint('预计还有 '+remaining+' 个世界秒开花，可以先去别处转转。');
      }
      for(const e of v.life?.actions??[]){
        if(e.exchange)continue;
        link(e.label,()=>{
          if(e.kind==='install'){confirmAction=e;page('confirm');}
          else void act(e.ref);
        },'sea-primary',({sow:35,water:31,harvest:39,vase:42,unvase:39,hang:2,craft:2,forage:0})[e.kind]);
      }
      for(const e of v.floor)link('拾取'+e.name,()=>void act(e.ref),'',tile(e.name));
      if(v.atHome)go('收纳与取回','bag');
      if(!v.life?.actions.length||v.area==='market')go('海边手记','notes');
      if(v.listeners.length)go('看看身边的朋友','people');
    }
    if(p==='model'){
      if(!life.available){
        line(slot==='saved'?'本机离线存档':'临时试玩','sea-intro');
        line('可以走动、说话、赶海、手作和种花，朋友不会自动作答。');
        hint('想和会自己行动的朋友一起生活，请从标题页选择「本机存档」，使用指定 Penguin 模型的一次码进入独立 AI 档。');
        if(standalone&&!modelReady){
          hint('在项目目录另开终端，先列出可用模型，再启动新窗口。');
          body.append(node('code','sea-command','pnpm harbor:access -- --list'),
            node('code','sea-command','pnpm play:harbor -- --model 模型ID'));
        }
      }else if(life.active){
        line('朋友们正在自主生活。剩余最多 '+Math.ceil(life.remainingMs/1000)+' 秒。');
        hint('已请求 '+life.attempts+' / '+life.limit+' 次。停止后，已经交给模型的请求仍可能计费。');
        link('停止 AI 生活',()=>void ai(false),'sea-primary');
      }else{
        line('所选模型　'+life.modelId,'sea-intro');
        line('这个独立存档中，朋友各自的见闻、记忆以及听见的交谈会发给所选模型。');
        hint('朋友可以自己观察、走动、交谈、休息，接受或拒绝风铃，当面赠回、安装自己的风铃，也可以什么都不做。提议本身不交货。');
        line('本次最多 3 分钟、12 次、0.10 美元。同档每个 UTC 日最多 36 次、0.30 美元。');
        hint('可随时停止。切到后台会请求停用，断线超过 8 秒不再发出新请求。已发出的请求仍可能计费。');
        if(life.reason==='budget')hint('上一轮已达到限额。');
        if(life.ticket)link('同意本次费用并开启',()=>void ai(true),'sea-primary');
      }
    }
    if(p==='help'){
      line(live?'点地面走动，拖动画面看远处，点人物或路标互动。双击地面跑步。触屏可按住左下摇杆，推到外侧跑步。':'点朋友查看公开近况，拖动镜头看远处。地图可切换有权限查看的地点。');
      hint((live?'方向键 / WASD 移动，Shift 跑步，E 互动，T 说话，B 背包，':'')+'M 地图，J 朋友，F 全屏，Esc 返回。');
      if(live){
        hint((slot==='memory'?'临时档 · 关闭海港后清空':'本机独立档 · 离场保留背包与位置')+'。每次在场五分钟，到时可以再次入住。');
        row(pick('贝壳风铃',()=>page('notes')),pick('AI 生活',()=>page('model')));
      }
      if(!noArt)row(pick('缩小',()=>scale(-.17)),pick('跟随',()=>{pier.follow();hideSheet();}),pick('放大',()=>scale(.17)));
      row(pick(sound.enabled?'关闭声音':'开启声音',()=>{sound.toggle();fillSheet();}),pick('全屏',fullscreen));
      if(!noArt)link(userText?'切回画面':'使用文字视图',toggleText);
      if(live)link('暂时离场',()=>void act(v.leave));
      link(standalone?'离开海港':'返回工坊',leave);
    }
    if(p==='leave'){
      line(slot==='memory'?'结束试玩会清空这次临时旅程的背包、位置和记录。':
        (life.active?'本次 AI 生活会结束。':'')+'背包和位置会留在这座独立海港。');
      link('继续游玩',()=>{if(textMode())page('text');else hideSheet();},'sea-primary');
      link('暂时离场，保留本次进度',()=>void act(v.leave));
      link(slot==='memory'?endTrial:endSave,()=>close());
    }
    if(p==='text'){
      line(live?names[v.area]:place.label,'sea-intro');
      if(live){
        if(v.transit){line('正在前往 '+v.transit.name);if(v.walk.stop)link('停下',stop);}
        else{
          row(...['N','W','S','E'].map((direction,i)=>pick(['上','左','下','右'][i],()=>void act(player.walk.ref,{walk:{direction,run:false}}))));
          for(const e of beachcombing(v))link((e.ref?'拾取':'走近')+e.name,()=>pickUp(e));
          if(site[v.area]){
            const [,,x,y,label]=site[v.area];
            if(Math.hypot(v.walk.x-x,v.walk.y-y)>72)link('走近'+label,()=>void act(player.walk.ref,{walk:{x,y,run:false}}));
            else link(label,()=>page('life'));
          }
          go('背包与收纳','bag');go('朋友手册','people');go('海边手记','notes');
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
    // HTML disallows requestFullscreen() on a dialog itself. The workbench
    // remains inert under its modal while the document owns fullscreen.
    const entering=!document.fullscreenElement;
    const req=entering?document.documentElement.requestFullscreen?.():document.exitFullscreen();
    if(!req)return info('当前窗口不支持全屏。');
    req.then(()=>{ownsFullscreen=entering;}).catch(()=>info('当前窗口不能全屏。'));
  }
  function keyDown(e){
    if(e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
    const key=keyOf(e);
    if(key==='Escape'){
      e.preventDefault();e.stopPropagation();
      if(!e.repeat)back();return;
    }
    if(e.target.matches('input,textarea')||activePage||mode==='front'||!player&&!snapshot)return;
    if(key==='Shift'){sprinting=true;return;}
    if(available()&&Object.hasOwn(directions,key)){
      e.preventDefault();if(e.repeat)return;
      target=redirect=undefined;
      held.set(key,directions[key]);sprinting=e.shiftKey;
      resume();return;
    }
    const commands={m:()=>page('map'),j:()=>page('people'),f:fullscreen,e:primary,
      b:()=>available()&&!player.transit&&page('bag'),t:()=>available()&&
        (player.listeners.length?meet(player.listeners[0]):info('身边没有可以搭话的朋友。')),
      '+':()=>scale(.15),'=':()=>scale(.15),'-':()=>scale(-.15)};
    if(Object.hasOwn(commands,key)&&!e.repeat){
      e.preventDefault();
      if(reading&&mode==='play')pendingInput=commands[key];else commands[key]();
    }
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
    if(reading){pendingInput=()=>tap(e);return;}
    const running=e.shiftKey||now()-lastHit<420;
    lastHit=now();
    if(player.transit||busy){
      if(player.walk.stop||busy)stop(()=>walk(pt,running));
      return;
    }
    const a=player.listeners.find(a=>Math.abs(pt.x-a.x)<42&&pt.y<a.y+5&&pt.y>a.y-117);
    if(a)return meet(a);
    const current=site[player.area];
    if(current&&Math.hypot(pt.x-current[0],pt.y-current[1])<54)return approach(current[2],current[3],()=>page('life'));
    for(const d of player.exits){
      const gate=landmarks[player.area]?.[d.id];
      if(gate&&Math.hypot(pt.x-gate[0],pt.y-gate[1])<49)return travel(d.id);
    }
    walk(pt,running);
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
    on(document,'fullscreenchange',()=>{if(!document.fullscreenElement)ownsFullscreen=false;});
    on(window,'blur',()=>{resetStick();held.clear();sprinting=false;});
    on(window,'pagehide',()=>void close(null,true));
    on(signal,'abort',()=>void close(null,true),{once:true});
    on(document,'visibilitychange',()=>{
      held.clear();sprinting=false;drag=null;
      if(document.hidden){
        sound.suspend();stopHeartbeat();++gen;clear();busy=exiting=false;loading('回到海港…');
        if(chargePossible&&session){
          const epoch=gen;
          void request('ai/stop',{}).then(r=>{
            if(gen===epoch&&r.life?.active===false)chargePossible=false;
          }).catch(()=>{});
        }
      }else{
        sound.resume();
        if(mode==='front')entry();
        else if(session||mode==='watch')void sync();
        else entry();
      }
    });
  }
  view.append(canvas,labels);const status=node('div','sea-status');status.append(lamp,where);
  hud.append(status,tools,bottom,news,stick);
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
