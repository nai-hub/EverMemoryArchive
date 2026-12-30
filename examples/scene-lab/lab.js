// Local technical harness only. No real conversation, clock, actors or host API.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const stage=$('stage'), mode=$('mode'), note=$('status');
  const classic=new URLSearchParams(location.search).get('art')==='classic';
  const camera={x:0,y:0,zoom:1};
  const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
  let renderer, running=false, raf, start, ticket=0, controls, engine, sheet;
  let progress=0, lit=true, foot;
  const motion={ref:'segment-a',version:1,from:'study',to:'terrace',state:'moving',progress:0,remaining:6};
  const seconds=motion.remaining;
  const clamp=n=>Math.max(0,Math.min(1,n));
  function draw(){
    if(!controls)return;
    if(renderer) foot=renderer.draw({...camera,progress:Math.min(.99,progress),lit});
    else stage.textContent=`海边书房 → 露台\n阿澄 · ${progress===1?'等待确认':'在途'}\n台灯 · ${lit?'亮':'灭'}`;
    $('percent').textContent=Math.floor(progress*100)+'%';
    $('play').textContent=running?'暂停':progress===1?'重播':'继续';
    $('light').textContent=lit?'关灯':'开灯';
  }
  function tick(now){
    progress=clamp((now-start)/(seconds*1000));
    if(progress===1){ running=false; note.textContent='等待确认 · 试播结束，未提交抵达'; }
    draw();
    if(running)raf=requestAnimationFrame(tick);
  }
  function toggle(){
    if(!controls)return;
    if(running){ cancelAnimationFrame(raf);running=false;draw();return; }
    if(progress===1){progress=0;note.textContent='';}
    running=true;start=performance.now()-progress*seconds*1000;raf=requestAnimationFrame(tick);
  }
  function zoom(factor){camera.zoom=Math.max(.65,Math.min(2,camera.zoom*factor));draw();}
  function pan(x,y){camera.x+=x;camera.y+=y;draw();}
  function bind(){
    controls=new AbortController();
    const on=(target,type,fn)=>target.addEventListener(type,fn,{signal:controls.signal});
    let pointer;
    on(stage,'pointerdown',e=>{stage.setPointerCapture(e.pointerId);pointer=e;});
    on(stage,'pointermove',e=>{if(pointer?.pointerId===e.pointerId){pan(e.clientX-pointer.clientX,e.clientY-pointer.clientY);pointer=e;}});
    on(stage,'lostpointercapture',()=>pointer=undefined);
    on(stage,'wheel',e=>{e.preventDefault();zoom(e.deltaY>0?.9:1.1);});
    on(stage,'keydown',e=>{
      const delta={ArrowLeft:[32,0],ArrowRight:[-32,0],ArrowUp:[0,32],ArrowDown:[0,-32]}[e.key];
      if(delta)pan(...delta);else if(e.key===' ')toggle();else return;
      e.preventDefault();
    });
    on(window,'resize',draw);
  }
  function release(){
    stage.dataset.ready='';
    ++ticket;cancelAnimationFrame(raf);running=false;controls?.abort();controls=undefined;
    renderer?.destroy();renderer=null;foot=null;stage.replaceChildren();
    sheet?.removeAttribute('src');sheet=null;
  }
  function loadEngine(){
    const tag=document.createElement('script');tag.src='draw.js';
    return new Promise((ok,fail)=>{tag.onload=ok;tag.onerror=fail;document.head.append(tag);});
  }
  async function open(kind){
    release(); const id=ticket;mode.value=kind;note.textContent='正在打开书房…';
    if(kind!=='text'){
      const img=sheet=new Image();
      img.src=classic?'../mods/reading-room/assets/characters/classic.png':'../../tmp/pixel_chars/chestnut_girl/hd/out/chestnut_S_walk_128.png';
      try{
        await Promise.all([engine??=loadEngine(),img.decode()]);
        if(id!==ticket)return;
        if(img.naturalWidth!==(classic?512:1024)||img.naturalHeight!==(classic?256:128))throw Error('strip size');
        renderer=window.createLayer(kind,stage,img);
      }catch{
        if(id!==ticket)return;
        await open('text');note.textContent='缺少本地行走条或绘制器不可用，已改用文字。';return;
      }
    }
    document.querySelector('header span').textContent=classic&&renderer?'低清对照':'离线试验';
    note.textContent='';
    bind();draw();stage.dataset.ready=kind;performance.mark('scene-ready');
    if(!reduce && progress<1)toggle();
  }
  $('play').onclick=toggle;$('mode').onchange=()=>open(mode.value);
  $('plus').onclick=()=>zoom(1.2);$('minus').onclick=()=>zoom(1/1.2);
  $('center').onclick=()=>{Object.assign(camera,{x:0,y:0,zoom:1});draw();};
  $('light').onclick=()=>{lit=!lit;draw();};
  function chat(show){
    $('chat').hidden=!show;$('handle').setAttribute('aria-expanded',String(show));
    const cover=show && innerWidth<=390;
    stage.inert=cover;document.querySelector('nav').inert=cover;
    $('handle').hidden=show;$(show?'back':'handle').focus();
  }
  $('handle').onclick=()=>chat(true);$('back').onclick=()=>chat(false);
  addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('chat').hidden)chat(false);});
  addEventListener('pagehide',release);
  // Drive identical synthetic input, independent of the monitor refresh rate.
  window.lab={open,release,frame(p,x){progress=clamp(p);camera.x=x;draw();return foot;},
    state:()=>({progress,...camera,lit,running,foot,bound:!!controls})};
  const candidate=new URLSearchParams(location.search).get('mode');
  open(['text','dom'].includes(candidate)?candidate:'canvas');
})();
