// Read-only fixture compositor. Nothing in this file owns an action, clock or receipt.
(() => {
  'use strict';
  const map=document.getElementById('map');
  const loaded=new Map(), decoded=new Map();
  window.emaStudyFiles=Object.create(null);
  function load(path){
    if(!loaded.has(path))loaded.set(path,new Promise((resolve,reject)=>{
      const tag=document.createElement('script');
      tag.onload=resolve;tag.onerror=reject;tag.src=path;document.head.append(tag);
    }));
    return loaded.get(path);
  }
  function decode(url){
    if(!decoded.has(url)){
      const pic=new Image();pic.src=url;decoded.set(url,pic.decode().then(()=>pic));
    }
    return decoded.get(url);
  }
  const camera={zoom:1,follow:true,skin:'day',x:0,y:0};
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let generation=0,stage,start,raf,paint,transform,drag,visibleScope;
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function point(walk,elapsed){
    const m=walk.motion;
    if(!m)return walk;
    const path=m.path, fraction=Math.min(.99,1-Math.max(0,m.remainingMs-elapsed)/m.durationMs);
    let left=path.slice(1).reduce((n,p,i)=>n+dist(path[i],p),0)*fraction;
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],length=dist(a,b);
      if(left<=length){
        const dx=b.x-a.x,dy=b.y-a.y,t=left/(length||1);
        return {x:a.x+t*dx,y:a.y+t*dy,facing:Math.abs(dx)>Math.abs(dy)?(dx>0?'E':'W'):(dy>0?'S':'N')};
      }
      left-=length;
    }
    return walk;
  }
  function reset(){generation++;cancelAnimationFrame(raf);paint=transform=drag=null;}
  function fail(){reset();map.style.visibility='hidden';map.dataset.ready='text';}
  async function draw(view){
    reset();const id=generation, began=performance.now();
    if(!view){visibleScope=null;map.style.visibility='hidden';stage?.render(null,new Map(),null);decoded.clear();return;}
    const walk=view.present?view.walk:null, motion=walk?.motion;
    const indoor=view.place?.id==='home' || (view.transit && walk?.x<405 && walk?.y<348);
    const people=view.listeners.filter(p=>['sage','star','tide'].includes(p.look));
    // Invalidate the old frame before a late room script or item decode can
    // block the replacement. Pure walking within the same scope stays smooth.
    const scope=JSON.stringify([!!walk,!!indoor,view.place?.id,people.map(p=>p.look),
      view.floor.map(f=>f.name),view.life?.hanging,view.life?.rack]);
    try {
      if(scope!==visibleScope){
        map.style.visibility='hidden';
        if(visibleScope!=null)stage?.render(null,new Map(),null);
        visibleScope=null;
      }
      const need=['/dist/pixi.js','/pixi-view.js','/renderer.js','/dist/study-garden.js'];
      if(indoor)need.push('/dist/study-room.js');
      if(people.length)need.push('/dist/study-192.js');
      await Promise.all(need.map(load));if(id!==generation)return;
      start??=window.emaPixiView(map);const surface=await start;if(id!==generation)return;
      stage??=window.emaPixelRenderer(surface);
      const garden=emaStudyFiles.garden,room=indoor?emaStudyFiles.room:null;
      const objects=[],layers=[],actors=[],sprites={},urls=new Map();
      const place=indoor?'home':'coast';
      function layer(assetRef,url,shape,where='coast'){
        const key='layer-'+objects.length;
        objects.push({id:key,assetRef,place:where});urls.set(assetRef,url);layers.push({...shape,id:key});
      }
      for(const {assetRef,...shape} of [...garden.layers,...(room?.layers??[])]){
        const inside=shape.kind==='interior';
        if(indoor && (assetRef==='wall'||assetRef==='roof'))continue;
        layer(assetRef,(inside?room:garden).images[assetRef].src,{...shape,room:inside?'home':undefined},inside?'home':'coast');
      }
      // Permanent landmarks belong to the public layout, not to the runtime
      // contents of the workbench, the plants or the installation ledger.
      for(const [asset,x,y,width,height] of [['rack',585,316,78,80],
        ['bedplot',669,331,57,60],['workbench',274,581,104,91]]){
        layer(asset,'/'+asset+'.png',{x,y,width,height,depth:y+height-4});
      }
      if(walk && view.place?.id==='home'){
        layer('chest','/chest.png',{x:188,y:249,width:60,height:45,depth:294},place);
        layer('hook','/hook.png',{x:373,y:88,width:19,height:25,depth:230},place);
      }
      if(walk){
        urls.set('contact',garden.images.contact.src);objects.push({id:'shadow',assetRef:'contact',place});
        function actor(key,url,x,y,sheet=false){
          urls.set(key,url);actors.push({id:key,assetRef:key,place});
          sprites[key]={x,y,size:192,height:128,columns:sheet?4:1,frames:sheet?16:1,pivotX:96,pivotY:180,contact:'shadow'};
        }
        const sheet=!!motion || walk.facing!=='S';
        const base=sheet?'/traveler-directions.png':'/traveler.png';
        let costume=base;
        if(camera.skin==='autumn'){
          try{await decode('/autumn'+base);costume='/autumn'+base;}catch{/* keep base art */}
          if(id!==generation)return;
        }
        actor('self',costume,walk.x,walk.y,sheet);
        for(const p of people)actor(p.look,emaStudyFiles[192][p.look+'-192-idle'].src,p.x,p.y);
        const chime=(x,y)=>layer('chime','/windchime.png',{x,y,width:30,height:48,depth:y+80},place);
        if(view.life?.hanging)chime(368,106);
        for(let i=0;i<view.life?.rack;i++)chime(595+i*29,322);
        for(const [i,f] of view.floor.slice(0,5).entries()){
          const x=f.x-28-i*13,y=f.y+5;
          layer('contact',garden.images.contact.src,{x:x-6,y:y-6,width:33,height:11,depth:y-2},place);
          if(f.name.includes('风铃'))chime(x,y-35);
          else if(f.name.includes('贝壳')){
            const white=f.name==='白贝壳';
            layer(white?'white-shell':'shell',white?'/white-shell.png':garden.images.seashell.src,{x,y:y-17,width:20,height:18,depth:y+1},place);
          }
        }
      }
      const images=new Map(await Promise.all([...urls].map(async ([name,url])=>[name,await decode(url)])));
      if(id!==generation)return;
      for(const url of decoded.keys())if(![...urls.values()].includes(url))decoded.delete(url);
      const scene={schema:'ema.scene/v1',watermark:{complete:true},objects,actors,places:[{id:'coast'},...(indoor?[{id:'home'}]:[])],edges:[]};
      const layout={width:1360,height:765,layers,sprites};
      const clamp=(n,max)=>Math.min(max,Math.max(-max,n));
      paint=()=>{
        cancelAnimationFrame(raf);
        if(id!==generation)return;
        const elapsed=performance.now()-began, pos=walk && point(walk,elapsed);
        const width=map.clientWidth,height=map.clientHeight;
        const zoom=Math.max(.87,camera.zoom*(walk?1.18:1)),scale=zoom*Math.max(width/1360,height/765);
        const dx=pos && camera.follow?(680-pos.x)*scale+(width>780?width*.12:0):camera.x;
        const dy=pos && camera.follow?(432-pos.y)*scale-height*.09:camera.y;
        const x=clamp(dx,790*scale-width/2),y=clamp(dy,475*scale-height/2);
        const resolution=Math.min(devicePixelRatio,2);
        const snap=n=>Math.round(n*resolution)/resolution;
        transform={left:snap((width-1360*scale)/2+x),top:snap((height-765*scale)/2+y),scale,x,y};
        let frame=0;
        if(pos){
          sprites.self.x=pos.x;sprites.self.y=pos.y;
          const row={E:0,N:1,W:2,S:3}[pos.facing]??3;
          frame=row*4+(motion && !reduced.matches?Math.floor(elapsed/(motion.run?76:112))%4:0);
        }
        const {missing}=stage.render(scene,images,layout,{width,height,zoom,x,y,frames:{self:frame},
          resolution,mode:indoor?'inside':'outside',room:'home'});
        if(missing.length)return fail();
        map.style.filter=[camera.skin==='autumn'?'sepia(.12) hue-rotate(-8deg) saturate(1.1)':'',
          view.sky?.night?'brightness(.7) hue-rotate(16deg)':''].join(' ').trim()||'none';
        visibleScope=scope;map.dataset.ready='pixi';map.style.visibility='visible';
        if(motion && elapsed<motion.remainingMs && !reduced.matches)raf=requestAnimationFrame(paint);
      };
      paint();
    }catch{if(id===generation)fail();}
  }
  window.residentCamera=({zoom,follow,skin,reset})=>{
    if(camera.follow && !follow && transform)Object.assign(camera,{x:transform.x,y:transform.y});
    if(reset)camera.x=camera.y=0;
    Object.assign(camera,{zoom,follow,skin});paint?.();
  };
  map.addEventListener('pointerdown',e=>{
    if(!transform || e.button!==0 || !e.isPrimary)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,dx:transform.x,dy:transform.y};map.setPointerCapture(e.pointerId);
  });
  map.addEventListener('pointermove',e=>{
    if(!drag || drag.id!==e.pointerId || camera.follow)return;
    camera.x=drag.dx+e.clientX-drag.x;camera.y=drag.dy+e.clientY-drag.y;paint?.();
  });
  map.addEventListener('pointerup',e=>{
    const initial=drag;drag=null;
    if(!initial || initial.id!==e.pointerId || !transform || !camera.follow || Math.hypot(e.clientX-initial.x,e.clientY-initial.y)>7)return;
    const {left,top,scale}=transform;
    window.dispatchEvent(new CustomEvent('resident-point',{detail:{x:Math.round((e.clientX-left)/scale),y:Math.round((e.clientY-top)/scale)}}));
  });
  map.addEventListener('pointercancel',()=>{drag=null;});
  map.addEventListener('webglcontextlost',fail);
  window.addEventListener('resize',()=>paint?.());
  window.addEventListener('pagehide',()=>{reset();stage?.destroy();stage=start=null;decoded.clear();});
  window.residentScene=draw;
})();
