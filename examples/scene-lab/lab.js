// Local technical harness only. No real conversation, clock, actors or host API.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const stage=$('stage'), mode=$('mode'), note=$('status');
  const classic=new URLSearchParams(location.search).get('art')==='classic';
  const camera={x:0,y:0,zoom:1};
  let autoplay=!matchMedia('(prefers-reduced-motion:reduce)').matches, manual=false;
  let renderer, running=false, raf, start, ticket=0, controls, sheet;
  const scripts=new Map();
  let progress=0, lit=true, foot;
  const motion={ref:'segment-a',version:1,from:'study',to:'terrace',state:'moving',progress:0,remaining:6};
  const seconds=motion.remaining;
  const clamp=n=>Math.max(0,Math.min(1,n));
  // Synthetic cutaway, in art pixels. Only the caller advances the approved segment.
  const route = [[102,126],[76,126],[60,142],[60,177],[78,195],[163,195],[192,164],[226,164],[270,164],[296,190]];
  const lengths = [0];
  route.slice(1).forEach(([x,y], i) => lengths.push(lengths[i] + Math.hypot(x-route[i][0], y-route[i][1])));
  function position(progress) {
    const distance = progress * lengths.at(-1);
    const i = lengths.findIndex((d, i) => i && d >= distance);
    const t = (distance - lengths[i-1]) / (lengths[i] - lengths[i-1]);
    return route[i-1].map((v, axis) => v + t * (route[i][axis] - v));
  }

  function draw(){
    if(!controls)return;
    const width=stage.clientWidth, height=stage.clientHeight, narrow=width<=760;
    const p=Math.min(.99,progress), [u,v]=position(p), frame=Math.floor(p*40)%8;
    const scale=camera.zoom*Math.min(width/(narrow ? 146 : 456),height/255);
    const x=width/2+camera.x-(narrow ? u+6 : 228)*scale, y=height/2+camera.y-128*scale;
    foot={footX:x+u*scale,footY:y+v*scale,frame};
    if(renderer) renderer.draw({width,height,x,y,scale,u,v,frame,lit});
    else stage.textContent=`海边书房 → 露台\n阿澄 · ${progress===1?'等待确认':'在途'}\n台灯 · ${lit?'亮':'灭'}`;
    $('percent').textContent=Math.floor(progress*100)+'%';
    $('play').textContent=running?'暂停':progress===1?'重播':'继续';
    $('light').textContent=lit?'关灯':'开灯';
  }
  function seek(p){
    progress=clamp(p);
    if(progress===1){ autoplay=running=false; note.textContent='等待确认 · 试播结束，未提交抵达'; }
    draw();
  }
  function tick(now){
    seek((now-start)/(seconds*1000));
    if(running&&!manual)raf=requestAnimationFrame(tick);
  }
  function toggle(){
    if(!controls)return;
    if(running){ cancelAnimationFrame(raf);autoplay=running=false;draw();return; }
    if(progress===1){progress=0;note.textContent='';}
    autoplay=running=true;start=performance.now()-progress*seconds*1000;
    draw();if(!manual)raf=requestAnimationFrame(tick);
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
    on(window,'resize',()=>{syncCover();draw();});
    if(mode.value==='pixi')on(renderer.stage,'webglcontextlost',fallback);
  }
  function release(){
    stage.dataset.ready='';
    ++ticket;cancelAnimationFrame(raf);running=false;controls?.abort();controls=undefined;
    renderer?.destroy();renderer=null;foot=null;stage.replaceChildren();
    sheet?.removeAttribute('src');sheet=null;
  }
  function load(src){
    if(!scripts.has(src))scripts.set(src,new Promise((ok,fail)=>{
      const tag=document.createElement('script');tag.src=src;
      tag.onload=()=>{tag.remove();ok();};
      tag.onerror=()=>{tag.remove();scripts.delete(src);fail(Error(src));};
      document.head.append(tag);
    }));
    return scripts.get(src);
  }
  function fallback(){
    open('text');
    note.textContent='缺少本地行走条或绘制器不可用，已改用文字。';
  }
  async function open(kind){
    release(); const id=ticket;mode.value=kind;note.textContent='正在打开书房…';
    if(kind==='pixi'){
      const img=sheet=new Image();
      try{
        await Promise.all([load('draw.js'),load('pixi-view.js'),load('dist/pixi.js'),
          load(classic?'dist/strip-classic.js':'dist/strip-hd.js')]);
        if(id!==ticket)return;
        const src=classic?window.emaStripClassic:window.emaStripHD;
        if(!src?.startsWith('data:image/png;base64,'))throw Error('strip data');
        img.src=src;
        await img.decode();
        if(id!==ticket)return;
        if(img.naturalWidth!==(classic?512:1024)||img.naturalHeight!==(classic?256:128))throw Error('strip size');
        const next=await window.createLayer(stage,img);
        if(id!==ticket){next.destroy();return;}
        renderer=next;
        stage.append(renderer.stage);
      }catch{
        if(id===ticket)fallback();
        return;
      }
    }
    document.querySelector('header span').textContent=classic&&renderer?'低清对照':'离线试验';
    note.textContent=progress===1?'等待确认 · 试播结束，未提交抵达':'';
    bind();syncCover();
    try{draw();}catch(error){
      if(kind==='text')throw error;
      fallback();return;
    }
    stage.dataset.ready=kind;performance.mark('scene-ready');
    if(autoplay && progress<1)toggle();
  }
  $('play').onclick=toggle;$('mode').onchange=()=>open(mode.value);
  $('plus').onclick=()=>zoom(1.2);$('minus').onclick=()=>zoom(1/1.2);
  $('center').onclick=()=>{Object.assign(camera,{x:0,y:0,zoom:1});draw();};
  $('light').onclick=()=>{lit=!lit;draw();};
  function syncCover(){
    const cover=!$('chat').hidden && innerWidth<=760;
    stage.inert=cover;document.querySelector('nav').inert=cover;
  }
  function chat(show){
    $('chat').hidden=!show;$('handle').setAttribute('aria-expanded',String(show));
    syncCover();
    $('handle').hidden=show;$(show?'back':'handle').focus();
  }
  $('handle').onclick=()=>chat(true);$('back').onclick=()=>chat(false);
  addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('chat').hidden)chat(false);});
  addEventListener('pagehide',release);
  // Drive identical synthetic input, independent of the monitor refresh rate.
  window.lab={open,release,stats:()=>renderer?.stats?.(),frame(p,x){progress=clamp(p);camera.x=x;draw();return foot;},
    state:()=>({progress,...camera,lit,running,foot,bound:!!controls})};
  window.render_game_to_text=()=>JSON.stringify({
    mode:stage.dataset.ready||'loading',from:motion.from,to:motion.to,actor:'阿澄',
    coordinates:'CSS px from viewport top left; +x right, +y down',
    chat:!$('chat').hidden,status:note.textContent,...lab.state()
  });
  window.advanceTime=ms=>{
    if(!Number.isFinite(ms)||ms<0)throw RangeError('Expected elapsed milliseconds');
    manual=true;cancelAnimationFrame(raf);
    if(running)seek(progress+ms/(seconds*1000));
  };
  open(new URLSearchParams(location.search).get('mode')==='text'?'text':'pixi');
})();
