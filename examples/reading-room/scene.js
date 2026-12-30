// Local read adapter. Only the selected synthetic snapshot enters the painter.
(() => {
  'use strict';
  function readScene(sample,selection) {
    const {fixture,layout,bindings}=sample;
    const {lamp,skin,action,direction,missing}=selection;
    const visible=fixture.objects.filter(o=>o.entityId!==fixture.lampId||lamp!=='hidden');
    const anchor=(id,purpose='stand')=>layout.anchors.find(a=>a.entityId===id&&(a.purpose??'stand')===purpose);
    const objects=visible.map(({entityId,title})=>{
      const b=bindings.find(b=>b.entityId===entityId&&b.slot==='sprite');
      const state=entityId===fixture.lampId && ['on','off'].includes(lamp)?{lit:lamp==='on'}:{};
      const matches=b?.variants?.find(v=>Object.entries(v.when).every(([k,x])=>state[k]===x));
      const unknown=b?.variants?.some(v=>Object.keys(v.when).some(k=>!Object.hasOwn(state,k)));
      const label=entityId===fixture.lampId?title+({on:'亮着',off:'已熄灭',unknown:'状态未知'})[lamp]:title;
      return {anchor:anchor(entityId),sprite:matches?.sprite??(unknown?null:b?.default),label};
    });
    const seat=action==='read'&&visible.some(o=>o.entityId===fixture.usingFacilityId)&&anchor(fixture.usingFacilityId,'seat');
    const pose=action==='read'&&!seat?'idle':action;
    const actor=slot=>bindings.find(b=>b.appearanceId===skin&&b.slot===slot)?.default;
    const label={idle:'站立',walk:'行走',read:seat?'坐在木椅上阅读':'阅读（座位未知）'}[action];
    objects.push({anchor:seat||anchor(fixture.stand),sprite:missing?null:actor(pose)??actor('idle'),label});
    return {objects,direction,description:'书房门口连着露台，沿庭院小路可望见沙滩与栈桥。'+
      objects.map(o=>o.label).join('、')+'，朝'+({S:'南',E:'东',N:'北',W:'西'}[direction]??'向未知')+'。'+(missing?'人物缺图，保留文字。':'')};
  }
  function frame(sprite,image,direction,elapsed) {
    const w=sprite.frameWidth??image.width,h=sprite.frameHeight??image.height;
    const sequence=sprite.directions?.[direction]??sprite.frames??[0];
    const n=Math.floor(elapsed/(sprite.frameDurationMs??1));
    const i=sequence[sprite.loop?n%sequence.length:Math.min(n,sequence.length-1)];
    return {x:i*w%image.width,y:Math.floor(i*w/image.width)*h,w,h,
      pivot:sprite.pivot??{x:Math.floor(w/2),y:h},animated:sequence.length>1&&(sprite.loop||n<sequence.length-1)};
  }
  function mount(canvas) {
    const sample=window.emaSample,{fixture,layout}=sample;
    const {width,height,tileSize:t,layers,tileset}=layout;
    const ctx=canvas.getContext('2d',{alpha:false}),cache=new Map();
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let selection={...fixture.initial},scene,scale,x,y,raf,zero,disposed=false,failed=false;
    const emit=(type,detail)=>canvas.dispatchEvent(new CustomEvent(type,{detail}));
    const clip=(n,max)=>Math.round(Math.max(0,Math.min(max,n)));
    function report() {
      const description=scene.description+(failed?'部分素材加载失败，已保留文字。':'');
      if(!ctx||cache.get(tileset)===null) emit('sceneerror',description);
      else emit('scenechange',{...selection,scale,description});
    }
    function readAsset(path) {
      if(!cache.has(path)) {
        const image=new Image();cache.set(path,image);
        image.onload=()=>{if(cache.get(path)===image) paint();};
        image.onerror=()=>{
          if(cache.get(path)!==image) return;
          cache.set(path,null);failed=true;paint();report();
        };
        image.src=sample.root+path;
      }
      const image=cache.get(path);
      return image?.naturalWidth?image:null;
    }
    function paint() {
      cancelAnimationFrame(raf);
      if(disposed||!ctx||document.hidden) return;
      const atlas=readAsset(tileset);
      ctx.setTransform(scale,0,0,scale,-x,-y);ctx.imageSmoothingEnabled=false;
      ctx.fillStyle='#236aa0';ctx.fillRect(0,0,width*t,height*t);
      if(!atlas) return;
      const elapsed=reduced.matches?0:performance.now()-zero;
      let animated=false;
      for(const layer of layers) {
        for(let j=Math.floor(y/scale/t);j<Math.min(height,(y+canvas.height)/scale/t);j++) {
          for(let i=Math.floor(x/scale/t);i<Math.min(width,(x+canvas.width)/scale/t);i++) {
            const k=layer.tiles[j*width+i]-1;
            if(k>=0) ctx.drawImage(atlas,k*t%atlas.width,Math.floor(k*t/atlas.width)*t,t,t,i*t,j*t,t,t);
          }
        }
        for(const {anchor:a,sprite} of scene.objects) {
          if(a?.layer!==layer.id) continue;
          const image=sprite&&readAsset(sprite.sheet??sprite);
          if(!image) {
            ctx.fillStyle='#27304e';ctx.fillRect(a.x-4,a.y-7,9,7);
            ctx.fillStyle='#ffce75';ctx.fillRect(a.x-1,a.y-5,3,3);continue;
          }
          const f=frame(sprite,image,scene.direction,elapsed);
          ctx.drawImage(image,f.x,f.y,f.w,f.h,a.x-f.pivot.x,a.y-f.pivot.y,f.w,f.h);
          animated||=f.animated;
        }
      }
      if(animated&&!reduced.matches) raf=requestAnimationFrame(paint);
    }
    const minScale=()=>Math.max(1,Math.ceil(canvas.width/(width*t)),Math.ceil(canvas.height/(height*t)));
    function pan(dx,dy) {
      x=clip(x-dx,width*t*scale-canvas.width);y=clip(y-dy,height*t*scale-canvas.height);paint();
    }
    function zoom(factor,cx=canvas.width/2,cy=canvas.height/2) {
      const prev=scale;
      scale=Math.max(minScale(),Math.min(8,Math.round(scale*factor)));
      pan((x+cx)*(1-scale/prev),(y+cy)*(1-scale/prev));report();
    }
    function reset() {
      const focus=canvas.width<=760?layout.anchors.find(a=>a.entityId===fixture.stand):fixture.camera;
      scale=Math.max(minScale(),2);
      x=focus.x*scale-canvas.width/2;y=fixture.camera.y*scale-canvas.height/2;
      pan(0,0);report();
    }
    function resize() {
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(w===canvas.width&&h===canvas.height&&scale) return;
      const dx=(w-canvas.width)/2,dy=(h-canvas.height)/2;
      canvas.width=w;canvas.height=h;
      if(!scale) reset();else {x-=dx;y-=dy;zoom(1);}
    }
    function set(patch) {
      selection={...selection,...patch};scene=readScene(sample,selection);zero=performance.now();
      // Stop listening for an old pose or a target that just became hidden.
      const paths=new Set([tileset,...scene.objects.map(({sprite:s})=>s?.sheet??s)]);
      for(const [name,image] of cache) if(!paths.has(name)&&image) {
        image.onload=image.onerror=null;cache.delete(name);
      }
      failed=[...paths].some(p=>cache.get(p)===null);
      if(!scale) resize();else {paint();report();}
    }
    const observer=new ResizeObserver(resize);
    set({});observer.observe(canvas);
    reduced.addEventListener('change',paint);document.addEventListener('visibilitychange',paint);
    function destroy() {
      disposed=true;cancelAnimationFrame(raf);observer.disconnect();
      reduced.removeEventListener('change',paint);document.removeEventListener('visibilitychange',paint);
      for(const image of cache.values()) if(image) image.onload=image.onerror=null;
      cache.clear();
    }
    return {pan,zoom,reset,set,destroy};
  }
  window.emaScene={mount,readScene,frame};
})();
