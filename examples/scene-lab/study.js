// R18-18. A local projection adapter and manual transport, never a clock or command for a world.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const people = [
    {id:'sage', label:'缪缪', x:446, y:456},
    {id:'star', label:'亚托莉', x:613, y:479},
    {id:'tide', label:'苍星怜', x:729, y:423},
    {id:'whale', label:'大肥鱼', x:844, y:496}
  ];
  const names = people.map(p => p.label).join('、');
  const sizes = [128,192,256], stepMS = 110, frames = 24;
  const span = stepMS * frames;
  const stepY = 8 * 106 / 320;
  const clamp = (v,min,max) => Math.max(min, Math.min(v,max));
  const scripts = new Map();
  window.emaStudyFiles = Object.create(null);

  function load(key) {
    if (!scripts.has(key)) scripts.set(key, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = key === 'pixi' ? 'dist/pixi.js' : 'dist/study-' + key + '.js';
      script.onload = () => { script.remove(); resolve(); };
      script.onerror = () => { script.remove(); scripts.delete(key); reject(Error('missing file')); };
      document.head.append(script);
    }));
    return scripts.get(key);
  }

  // Only the adapter handles file: data. The renderer accepts decoded images, never URLs.
  async function decode(files) {
    const entries = await Promise.all(Object.entries(files).map(async ([key, file]) => {
      if (!file.src.startsWith('data:image/png;base64,') || file.src.length > 2800000 ||
          file.width > 1024 || file.height > 1024) throw Error('bad sample');
      const image = new Image();
      image.src = file.src;
      await image.decode();
      if (image.naturalWidth !== file.width || image.naturalHeight !== file.height) throw Error('bad art');
      return [key, image];
    }));
    return new Map(entries);
  }

  function mount(map) {
    const controls = new AbortController();
    const listen = (node,type,callback) => node.addEventListener(type,callback,{signal:controls.signal});
    const params = new URLSearchParams(window.location.search);
    let friend = people.find(p => p.id === params.get('friend')) || people[1];
    let size = sizes.includes(+params.get('size')) ? +params.get('size') : 256;
    let closed = false, ticket = 0, ready = false, playing = false, walking = false;
    let elapsed = 0, last = null, request, manual = false;
    let garden, stage, surface, assets = new Map(), props, layout, feet = [];
    const porch = window.emaPorch;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const canEnter = params.get('view') !== 'exterior';
    let visit=false, replay=false, mode='auto', lamp=true, fade=0, fadeAt=0, fading, lastMode='outside';
    let location='庭院', boat, boatY;
    const camera = {zoom:1,x:0,y:0};
    const notify = (name,detail) => map.dispatchEvent(new CustomEvent(name,{detail}));
    const currentFrame = () => Math.min(frames-1,Math.floor(elapsed/stepMS))%8;
    const coordinate = () => friend.y + (walking ? stepY*Math.min(elapsed/stepMS, frames*.99) : 0);
    const status = () => replay ? porch.sample(elapsed,playing,size).label : !walking ? '站立' : elapsed === span ? '等待确认' : playing ? '向南走' : '已暂停';

    function state() {
      return {mode:map.dataset.ready || 'loading', coordinates:'CSS px · top left origin, x right, y down',
        friend:friend.id, size, status:status(), playing, walking, elapsed, frame:replay?porch.sample(elapsed,playing,size).frame:currentFrame(),
        camera:{...camera},feet,visit,location,roof:mode,fade,lamp, textures:surface?.stats()};
    }
    function cameraView() {
      const width = map.clientWidth, height = map.clientHeight;
      const {width:w,height:h,left,top} = garden.bounds;
      const scale = Math.max(width/1360,height/765) * camera.zoom;
      const dx = width/2 - (width<=760 ? 615 : 680)*scale;
      const dy = height/2 - 382.5*scale;
      camera.x = clamp(camera.x,width-(left+w)*scale-dx,-left*scale-dx);
      camera.y = clamp(camera.y,height-(top+h)*scale-dy,-top*scale-dy);
      return {width,height,zoom:camera.zoom,x:camera.x+(width<=760 ? 65*scale : 0),
        y:camera.y,resolution:Math.min(2,window.devicePixelRatio || 1)};
    }

    function draw() {
      if (!ready || closed) return;
      const active=replay && porch.sample(elapsed,playing,size);
      const inside=visit && (mode==='inside' || (mode==='auto' && active?.inside===true));
      const target=inside?'inside':'outside';
      const now=performance.now();
      if (lastMode!==target) { lastMode=target; fadeAt=now; }
      if (reduced.matches || manual || !visit) fade=Number(inside);
      else fade=clamp(fade+(now-fadeAt)/290*(inside?1:-1),0,1);
      fadeAt=now;
      cancelAnimationFrame(fading);
      if (fade!==Number(inside) && !playing) fading=requestAnimationFrame(draw);
      location=replay ? active.inside?'书房':'露台' : '庭院';
      const actors = people.map(({id,label,x,y}) => {
        const sample = id==='sage' && active;
        const moving = sample ? !!sample.actor.motion : walking && id === friend.id;
        const n = sample ? sample.sprite.size : size;
        layout.sprites[id]={x,y,height:128,route:[[x,y],[x,y+stepY*frames]],contact:'shadow-path',
          ...(sample && sample.sprite),size:n,columns:moving?4:1,frames:moving?8:1,pivotX:n/2,pivotY:n*15/16};
        if (sample) return sample.actor;
        const assetRef = id+'-'+size+(moving ? '-walk' : '-idle');
        if (!moving) return {id,label,assetRef,place:'path'};
        return {id,label,assetRef,motion:{ref:'south-study',version:1,from:'path',to:'bend',
          state:playing ? 'moving' : 'paused',progress:elapsed/span,remaining:(span-elapsed)/1000}};
      });
      if (boat) boat.y=boatY+(reduced.matches?0:Math.sin(elapsed*.003)*1.8);
      const scene = {
        schema:'ema.scene/v1', worldInstanceId:'local-study', runGeneration:1, permissionVersion:1,
        visualRevision:size, clock:{rate:1,paused:!playing}, weather:'晴',
        watermark:{seq:1+Math.floor(elapsed),version:1,tick:63720+elapsed/1000,
          generatedAt:1798588800000+Math.floor(elapsed),complete:true},
        places:porch.places.filter(p=>canEnter || ['path','bend'].includes(p.id)),
        edges:porch.edges.filter(e=>canEnter || e.to==='bend'),
        objects:lamp?props:props.filter(p=>p.id!=='lamp'), actors
      };
      const result = stage.render(scene,assets,layout,{...cameraView(),focus:friend.id,
        mode:fade>0?'inside':'outside',room:'den',fade,
        frames:{[friend.id]:active?active.frame:currentFrame()}});
      if (result.missing.length) { fail('缺少本地人物或场景素材。'); return; }
      feet = result.feet;
      if (visit) {
        $('tour-label').textContent=replay?'缪缪 · '+status()+' · '+location:'红瓦住宅 · '+(inside?'书房':'屋外');
        $('tour').textContent=playing?'暂停':elapsed>=porch.duration?'重播':elapsed?'继续':'试播往返';
        $('desk-light').disabled=!inside;
        $('desk-light').textContent=lamp?'关灯':'开灯';
        for (const btn of document.querySelectorAll('[data-view]')) btn.setAttribute('aria-pressed',String(btn.dataset.view===mode));
      }
      $('frame').textContent = visit ? '书房' : walking ? (currentFrame()+1) + ' / 8' : '站立';
      $('stand').setAttribute('aria-pressed',String(!walking));
      $('walk').textContent = playing && !visit ? '暂停' : walking && elapsed<span ? '继续' : '向南走';
      $('near').textContent = camera.zoom>1.5 ? '全景' : '近看';
      notify('scenechange',{friend:friend.id,size,scale:+camera.zoom.toFixed(2),
        description:(visit ? '红瓦住宅 · '+location+'。' : '石路通往右侧栈桥。'+names+'在庭院里。') + '\n' +
          friend.label + ' · ' + status() + '。仅试播画面。'});
    }

    function pause() {
      cancelAnimationFrame(request);
      last = null;
      playing = false;
    }
    function advance(ms) {
      if (!playing || !ready || closed) return;
      const limit=visit?porch.duration:span;
      elapsed = Math.min(limit,elapsed+ms);
      if (elapsed === limit) pause();
      draw();
    }
    function tick(now) {
      if (!playing || !ready || closed || manual) return;
      advance(last === null ? 0 : now-last);
      if (playing) {last = now;request = requestAnimationFrame(tick);}
    }
    function toggle() {
      if (!ready || closed) return;
      if (playing) pause();
      else {
        if (visit && !replay) { replay=true;mode='auto';elapsed=0; }
        if (elapsed >= (visit?porch.duration:span)) elapsed = 0;
        playing=true;
        walking=!visit;
        last = null;
        if (!manual && !document.hidden) request = requestAnimationFrame(tick);
      }
      draw();
    }
    function closeGuide() {
      if (!$('preview').hidden) $('close-preview').click();
      map.focus({preventScroll:true});
    }
    function aim(x,y,z) {
      const w=map.clientWidth,h=map.clientHeight;
      const scale=Math.max(w/1360,h/765)*z;
      Object.assign(camera,{zoom:z,x:((w<=760?615:680)-x)*scale,y:(382.5-y)*scale});
    }
    function leave() {
      if (!visit) return;
      pause(); elapsed=0; walking=false; visit=false; replay=false; mode='auto';
      $('house').hidden=true;
    }
    function enter(play=false) {
      if (!ready || !canEnter) return;
      pause(); elapsed=0; walking=false; visit=true; replay=play; friend=people[0]; mode=play?'auto':'inside';
      $('house').hidden=false;
      const w=map.clientWidth,h=map.clientHeight;
      aim(302,275,clamp(Math.min(w/344,(h-170)/405)/Math.max(w/1360,h/765),1,2.1));
      closeGuide();draw();
    }
    $('visit').hidden=!canEnter;
    listen($('visit'),'click',()=>enter(true));
    listen($('pier'),'click',()=>{leave();closeGuide();aim(1110,508,1.8);draw();});
    listen($('leave'),'click',()=>{closeGuide();reset();});
    listen($('tour'),'click',toggle);
    listen($('desk-light'),'click',()=>{lamp=!lamp;draw();});
    listen($('read'),'click',()=>{pause();elapsed=0;replay=true;mode='auto';draw();});
    for (const btn of document.querySelectorAll('[data-view]')) {
      listen(btn,'click',()=>{mode=btn.dataset.view;draw();});
    }
    function step(delta) {
      if (!ready || closed) return;
      pause();
      leave();
      const idx = walking ? currentFrame()+delta : delta>0 ? 0 : 7;
      walking = true;
      elapsed = ((idx+8)%8)*stepMS;
      draw();
    }
    function stand() { leave(); pause(); walking=false; elapsed=0; draw(); }
    function restart() { stand(); toggle(); }
    function pan(dx,dy) {
      if (!ready) return;
      camera.x += dx; camera.y += dy; draw();
    }
    function reset() { leave(); Object.assign(camera,{zoom:1,x:0,y:0}); draw(); }
    function zoom(factor,x=map.clientWidth/2,y=map.clientHeight/2) {
      if (!ready) return;
      const z = clamp(camera.zoom*factor,1,4);
      const relative = z/camera.zoom;
      camera.x = camera.x*relative+(x-map.clientWidth/2)*(1-relative);
      camera.y = camera.y*relative+(y-map.clientHeight/2)*(1-relative);
      camera.zoom = z;
      draw();
    }
    function focus() {
      const w=map.clientWidth,h=map.clientHeight;
      const scale=Math.max(w/1360,h/765)*camera.zoom;
      camera.x=((w<=760 ? 615 : 680)-friend.x)*scale;
      camera.y=(382.5-coordinate()+50)*scale;
      draw();
    }
    function near() {
      if (!ready) return;
      if (visit) { reset(); return; }
      if (camera.zoom>1.5) reset();
      else { camera.zoom=2.5; focus(); }
    }
    function select(person) {
      if (!ready || !person) return;
      friend = person;
      stand();
      if (map.clientWidth <= 760 || camera.zoom>1) focus();
    }
    async function changeSize(next) {
      if (!ready || !sizes.includes(next)) return;
      if (size === next) { ++ticket;return; }
      const id=++ticket;
      pause();
      draw();
      $('size').value=String(next);
      try {
        await load(next);
        if (closed || id!==ticket) return;
        const decoded=await decode(emaStudyFiles[next]);
        if (closed || id!==ticket) return;
        for (const key of Object.keys(emaStudyFiles[size])) assets.delete(key);
        for (const [key,im] of decoded) assets.set(key,im);
        size=next;
        draw();
      } catch { if (id===ticket) fail('此档人物贴图未生成。'); }
    }
    function set(patch) {
      if (patch.friend) select(people.find(p => p.id === patch.friend));
      if (patch.size) return changeSize(+patch.size);
    }

    function destroy() {
      if (closed) return;
      closed=true;
      ++ticket;
      pause(); ready=false; feet=[];
      cancelAnimationFrame(fading);
      controls.abort();
      assets.clear();
      stage?.destroy();
      stage=surface=props=garden=layout=null;
      window.emaStudyFiles=Object.create(null);
      map.dataset.ready='closed';
    }
    function fail(reason) {
      if (closed) return;
      const text=ready ? $('description').textContent : '没有可确认的场景。';
      $('house').hidden=true;
      destroy();
      map.dataset.ready='text';
      notify('sceneerror',reason+' '+text);
    }
    async function init() {
      try {
        await Promise.all([load('pixi'),load('garden'),load(size),canEnter && load('room')]);
        if (closed) return;
        garden = emaStudyFiles.garden;
        const room=canEnter ? emaStudyFiles.room : {images:{},layers:[]};
        const art=await decode({...garden.images,...room.images,...emaStudyFiles[size]});
        if (closed) return;
        assets=art;
        const pixi = await window.emaPixiView(map);
        if (closed) { pixi.destroy(); return; }
        surface=pixi;
        stage=window.emaPixelRenderer(surface);
        const layers=[];
        props=[];
        for (const [i,{assetRef,...shape}] of [...garden.layers,...room.layers].entries()) {
          if (shape.kind==='interior' && !canEnter) continue;
          const id=shape.kind==='interior'?assetRef:'part-'+i;
          if (['wall','roof'].includes(assetRef)) Object.assign(shape,{kind:'roof',room:'den'});
          props.push({id,place:shape.kind==='interior'?'den':'path',label:assetRef,assetRef});
          const layer={...shape,id};
          if (assetRef==='boat') {boat=layer;boatY=layer.y;}
          layers.push(layer);
        }
        for (const {id:place} of porch.places) if (canEnter || place==='path') {
          props.push({id:'shadow-'+place,label:'足影',place,assetRef:'contact'});
        }
        layout={width:1360,height:765,layers,sprites:{},rooms:{den:'den',hall:'den',seat:'den'},floors:{den:'room'}};
        listen(map,'webglcontextlost',()=>fail('WebGL 已中断。'));
        ready=true;
        draw();
        if (!closed) {
          map.dataset.ready='pixi';
          performance.mark('study-ready');
        }
      } catch { fail('本地素材或 PixiJS WebGL 不可用。'); }
    }
    for (const [id,handler] of Object.entries({walk:()=>{leave();toggle();},stand,restart,near,prev:()=>step(-1),next:()=>step(1)})) {
      listen($(id),'click',handler);
    }
    let tap;
    listen(map,'pointerdown',e => {tap=e.isPrimary && e.button===0 ? e : null;});
    listen(map,'pointermove',e => {
      if (tap && Math.hypot(e.clientX-tap.clientX,e.clientY-tap.clientY)>5) tap=null;
    });
    listen(map,'pointercancel',()=>{tap=null;});
    listen(map,'pointerup',e => {
      if (!ready || !tap || tap.pointerId!==e.pointerId) return;
      tap=null;
      const s=Math.max(map.clientWidth/1360,map.clientHeight/765)*camera.zoom;
      const hit=feet.findLast(f => Math.abs(e.clientX-f.x)<=29*s && e.clientY>=f.y-110*s && e.clientY<f.y+4*s);
      if (!hit) {
        const v=cameraView();
        const x=680+(e.clientX-v.width/2-v.x)/s, y=382.5+(e.clientY-v.height/2-v.y)/s;
        if (!visit && x>155 && x<451 && y>40 && y<365) enter();
        return;
      }
      if (hit.id===friend.id) toggle();
      else select(people.find(p => p.id===hit.id));
    });
    listen(map,'keydown',e=>{
      if (e.altKey || e.metaKey || e.ctrlKey || e.isComposing || e.keyCode===229) return;
      if (e.key==='Escape' && visit && $('preview').hidden) reset();
      else if (e.key===' ') toggle();
      else if (e.key==='[') step(-1);
      else if (e.key===']') step(1);
      else if (e.key==='r') restart();
      else if (e.key==='z') near();
      else if (/^[1-4]$/.test(e.key)) select(people[+e.key-1]);
      else if (e.key==='f' && document.fullscreenEnabled) {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(()=>{});
      } else return;
      e.preventDefault();
    });
    listen(window,'resize',draw);
    listen(document,'visibilitychange',()=>{
      if (document.hidden) {pause();draw();}
    });
    listen(window,'pagehide',e=>{if (!e.persisted) destroy();});
    window.render_game_to_text = () => JSON.stringify(state());
    window.advanceTime = ms => {
      if (!Number.isFinite(ms) || ms<0) throw RangeError('Expected elapsed milliseconds');
      manual=true;cancelAnimationFrame(request);advance(ms);
    };
    init();
    return {pan,zoom,reset,set,destroy};
  }

  window.emaScene={mount};
  // The postal drawer is a separate, local example. It has no relationship to the map projection.
  window.emaSampleRooms=[
    {name:'公开聊天室',unread:0,messages:[
      ['小满','16:30','谁的风筝挂在邮局门口了？'],['林舟','16:32','蓝鲸鱼那只？'],
      ['小满','16:33','对，尾巴还在替邮局看风向呢。']]},
    {name:'阿澄',unread:1,messages:[
      ['我','15:08','下午还去找贝壳吗？'],['阿澄','15:12','带上小桶，等潮水退一点。'],
      ['阿澄','17:36','刚在海边捡了一小兜贝壳，\n想给你做个风铃。'],['我','17:37','好啊！我要最大的那枚'],
      ['阿澄','17:39','那枚不行，它跑了。'],['我','17:40','哈哈哈，你把谁家房子捡走了'],
      ['阿澄','17:42','一只寄居蟹的。还好没打孔，\n差点给人家开个天窗。']]},
    {name:'小满',unread:0,messages:[['小满','16:51','屋檐下的花开了。']]},
    {name:'林舟',unread:0,messages:[['林舟','15:28','在码头等你。']]},
    {name:'南枝',unread:0,messages:[['南枝','14:30','下午我去一趟邮局。']]},
    {name:'白露',unread:0,messages:[['白露','12:22','贝壳已经晒干啦。']]}
  ];
})();
