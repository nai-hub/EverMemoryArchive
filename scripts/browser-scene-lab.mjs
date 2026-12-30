// R18-17. Local, synthetic inputs only. Run with an isolated HOME and local Playwright.
import assert from 'node:assert/strict';
import {mkdtempSync,statSync,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {cpus} from 'node:os';
const base=new URL('../examples/scene-lab/',import.meta.url);
const sheet=new URL('../../tmp/pixel_chars/chestnut_girl/hd/out/chestnut_S_walk_128.png',base);
const classic=new URL('../mods/reading-room/assets/characters/classic.png',base);
const files=['bench.html','lab.css','lab.js','draw.js'].map(file=>new URL(file,base));
const out=mkdtempSync(join(process.env.EMA_TOWN_SHOTS||tmpdir(),'scene-lab-'));
process.env.HOME=mkdtempSync(join(tmpdir(),'scene-bench-'));
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const hasArt=existsSync(sheet)&&!process.argv.includes('--classic');
const art=hasArt?sheet:classic;
const [view,engine,wrapped]=['pixi-view.js','dist/pixi.js',hasArt?'dist/strip-hd.js':'dist/strip-classic.js']
  .map(file=>new URL(file,base));
const allowed=new Set([...files,view,engine,wrapped].map(url=>url.href));
for(const file of [view,engine,wrapped])assert(existsSync(file),'Run pnpm build:scene-lab first');
assert.equal(readFileSync(wrapped,'utf8').split('base64,')[1],readFileSync(art).toString('base64')+'";\n',
  'The WebGL strip must match the PNG. Rebuild with pnpm build:scene-lab');
const bytes=files.map(file=>statSync(file).size);
console.log({out,cpu:cpus()[0].model,baseBytes:bytes.slice(0,3).reduce((a,b)=>a+b),
  drawBytes:bytes[3],sheetBytes:statSync(art).size,pixiViewBytes:statSync(view).size,
  pixiEngineBytes:statSync(engine).size,pixiWrappedStripBytes:statSync(wrapped).size});
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/bin/google-chrome',
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
console.log(browser.version());
try {
  const paths=new Map();
  for(const width of [1366,390]) for(const kind of ['text','pixi']) {
    const mobile=width===390;
    const page=await browser.newPage({viewport:{width,height:mobile?844:765},hasTouch:mobile,isMobile:mobile,
      offline:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(6000);
    const errors=[],requests=new Set();
    page.on('pageerror',err=>errors.push(err.message));
    page.on('request',r=>{const url=new URL(r.url());url.search='';requests.add(url.href);if(!allowed.has(url.href))errors.push('unexpected request');});
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    const cdp=await page.context().newCDPSession(page);
    const memory=async()=>{
      const {usedSize,embedderHeapUsedSize,backingStorageSize}=await cdp.send('Runtime.getHeapUsage');
      return {heap:usedSize,embedder:embedderHeapUsedSize,storage:backingStorageSize};
    };
    const counters=()=>cdp.send('Memory.getDOMCounters');
    await page.goto(new URL(`bench.html?mode=${kind}${hasArt?'':'&art=classic'}`,base).href);
    await page.waitForSelector(`[data-ready="${kind}"]`);
    assert.equal(requests.has(files[3].href),kind!=='text');
    for(const file of [view,engine,wrapped])assert.equal(requests.has(file.href),kind==='pixi');
    assert.equal(await page.evaluate(()=>lab.state().running),false);
    const cold=await page.evaluate(()=>performance.getEntriesByName('scene-ready')[0].startTime);
    const initial=await counters(), peak=await memory();
    const rows=await page.evaluate(async()=>{
      const times=[],frames=[],path=[];let previous;
      for(let i=0;i<60;i++){
        await new Promise(requestAnimationFrame);
        const now=performance.now();
        if(previous)frames.push(now-previous);
        previous=now;
        path.push(lab.frame(i/60,Math.round(18*Math.sin(i*.16))));
        times.push(performance.now()-now);
      }
      const p95=a=>a.sort((a,b)=>a-b)[Math.ceil(.95*a.length)-1];
      return {path,draw95:p95(times),frame95:p95(frames)};
    });
    if(kind==='text')paths.set(width,rows.path);
    else assert.deepEqual(rows.path,paths.get(width));
    delete rows.path;
    await page.evaluate(()=>lab.frame(.5,0));
    const state=()=>page.evaluate(()=>lab.state());
    const before=await state();
    assert.ok(before.foot.footX>0&&before.foot.footX<width);
    if(kind==='pixi'){
      rows.pixi=await page.evaluate(()=>{
        const surface=document.querySelector('#stage canvas');
        const gl=surface.getContext('webgl2')||surface.getContext('webgl');
        const debug=gl.getExtension('WEBGL_debug_renderer_info');
        return {version:PIXI.VERSION,gl:gl.getParameter(gl.VERSION),
          backend:gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL??gl.RENDERER),...lab.stats()};
      });
      assert.equal(rows.pixi.version,'8.24.0');
      assert.equal(rows.pixi.textures,6);assert.equal(rows.pixi.frames,13);
    }
    const click=id=>page.locator('#'+id)[mobile?'tap':'click']();
    await page.screenshot({path:join(out,`${width}-${kind}.png`)});
    await click('handle');
    assert.equal((await page.locator('#chat').boundingBox()).width,390);
    assert.deepEqual(await state(),before);
    assert.equal(await page.evaluate(()=>document.getElementById('stage').inert),mobile);
    await page.screenshot({path:join(out,`${width}-${kind}-chat.png`)});
    await click('back');await click('plus');assert.ok((await state()).zoom>1);
    await click('center');await click('light');assert.equal((await state()).lit,false);
    if(kind==='pixi')assert.equal(await page.evaluate(()=>lab.stats().textures),5);
    if(mobile){
      for(const [type,touchPoints] of [['touchStart',[{x:110,y:310}]],['touchMove',[{x:170,y:310}]],['touchEnd',[]]])
        await cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    }else await page.locator('#stage').press('ArrowLeft');
    await page.waitForFunction(()=>lab.state().x>0);
    await page.locator('#play').press('Enter');await page.waitForFunction(()=>lab.state().progress>.51);await page.locator('#play').press('Enter');
    const paused=await state();
    assert(!paused.running);await page.waitForTimeout(60);assert.deepEqual(await state(),paused);
    await click('play');await page.waitForFunction(p=>lab.state().progress>p,paused.progress);
    await click('play');assert.equal((await state()).running,false);
    const sample=async()=>{const m=await memory();for(const k in m)peak[k]=Math.max(peak[k],m[k]);};
    await sample();
    for(let i=0;i<5;i++){
      assert.equal(await page.evaluate(async k=>{await lab.open(k);return document.querySelector('#stage').dataset.ready;},kind),kind);
      await sample();
    }
    await page.evaluate(()=>lab.release());
    assert.equal(await page.locator('#stage > *').count(),0);
    assert.equal((await state()).bound,false);
    await cdp.send('HeapProfiler.collectGarbage');
    const after=await counters();
    assert(after.jsEventListeners<=initial.jsEventListeners);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,kind,cold,...rows,peak,end:await memory(),listeners:[initial.jsEventListeners,after.jsEventListeners]}));
    await page.close();
  }
  // Extra checks outside timing runs. Retain references only here to inspect teardown.
  for(const width of [768,1440]){
    const page=await browser.newPage({viewport:{width,height:900},offline:true,reducedMotion:'reduce',colorScheme:'dark'});
    await page.addInitScript(()=>{
      const get=HTMLCanvasElement.prototype.getContext;
      window.contextTypes=[];
      HTMLCanvasElement.prototype.getContext=function(type,...args){
        contextTypes.push(type);
        if(type==='2d')throw Error('Unexpected second rendering route');
        return get.call(this,type,...args);
      };
      window.bitmaps=[];
      const bitmap=window.createImageBitmap;
      window.createImageBitmap=async(...args)=>{
        const image=await bitmap(...args);bitmaps.push(image);return image;
      };
      window.textures=new Map();
      for(const {prototype} of [WebGLRenderingContext,WebGL2RenderingContext]){
        const allocate=prototype.createTexture;
        prototype.createTexture=function(...args){
          const texture=allocate.apply(this,args);
          if(!textures.has(this))textures.set(this,[]);
          textures.get(this).push(texture);
          return texture;
        };
      }
    });
    await page.goto(new URL('bench.html'+(hasArt?'':'?art=classic'),base).href);
    await page.waitForSelector('[data-ready="pixi"]');
    const stage=page.locator('#stage');
    const lit=await stage.screenshot({path:join(out,`${width}-pixi.png`)});
    await page.locator('#light').click();
    assert(!lit.equals(await stage.screenshot()));
    await page.locator('#light').click();
    // Inspect actual screen crops and the order of the textures passed to the shared compositor.
    const orders=await page.evaluate(async()=>{
      const create=emaPixiView,orders=[];
      window.emaPixiView=async canvas=>{
        const view=await create(canvas);
        return {...view,paint(camera,layers){
          orders.push(layers.map(layer=>layer.image.width));view.paint(camera,layers);
        }};
      };
      await lab.open('pixi');window.emaPixiView=create;
      for(const p of [0,.45,.76])lab.frame(p,0);
      return orders.slice(-3);
    });
    const actor=hasArt?1024:512;
    assert.deepEqual(orders,[[1024,39,actor,106,91,455],[1024,106,91,39,actor,455],[1024,39,actor,106,91,455]]);
    for(const p of [0,.45,.76]){
      const {footX,footY}=await page.evaluate(p=>lab.frame(p,0),p);
      const scale=width/456;
      const clip={x:footX-16*scale,y:footY-58*scale,width:32*scale,height:62*scale};
      await page.screenshot({clip,path:join(out,`${width}-pixi-${p}.png`)});
    }
    assert(await page.evaluate(()=>[...textures].some(([gl,all])=>
      all.filter(t=>gl.isTexture(t)).length>=6)));
    assert(await page.evaluate(()=>contextTypes.every(type=>type.includes('webgl'))));
    await page.evaluate(()=>lab.release());
    assert(await page.evaluate(()=>bitmaps.length>=5&&bitmaps.every(s=>!s.width&&!s.height)));
    assert(await page.evaluate(()=>[...textures].every(([gl,all])=>
      !gl.canvas.isConnected&&!gl.canvas.width&&!gl.canvas.height&&gl.isContextLost()&&!all.some(t=>gl.isTexture(t)))));
    // A delayed renderer must not reclaim the viewport after switching back to text.
    assert(await page.evaluate(async()=>{
      const create=emaPixiView;
      let resolve,started;
      const ready=new Promise(r=>started=r),gate=new Promise(r=>resolve=r);
      window.emaPixiView=async canvas=>{const view=await create(canvas);started();await gate;return view;};
      const late=lab.open('pixi');
      await Promise.race([ready,late.then(()=>{throw Error('Pixi view failed to open');})]);
      await lab.open('text');resolve();await late;
      return document.querySelector('#stage').dataset.ready==='text'&&!document.querySelector('#stage canvas')&&
        [...textures.keys()].every(gl=>gl.isContextLost());
    }));
    await page.close();
  }
  // Autoplay is an initial preference. A user's explicit pause survives switches and WebGL loss.
  const controls=await browser.newPage({viewport:{width:600,height:844},offline:true,reducedMotion:'no-preference'});
  const state=()=>controls.evaluate(()=>JSON.parse(render_game_to_text()));
  const ready=kind=>controls.waitForSelector(`[data-ready="${kind}"]`,{timeout:4000});
  await controls.goto(new URL('bench.html?art=classic',base).href);
  await ready('pixi');
  await controls.waitForFunction(()=>lab.state().progress>0);
  await controls.locator('#stage').press('Space');
  const paused=await state();assert(!paused.running);
  for(const kind of ['text','pixi']){
    await controls.selectOption('#mode',kind);await ready(kind);
    await controls.waitForTimeout(60);
    assert.deepEqual(await state(),{...paused,mode:kind});
  }
  await controls.click('#handle');
  for(const width of [600,760,761,390]){
    await controls.setViewportSize({width,height:844});
    await controls.waitForFunction(covered=>document.querySelector('main').inert===covered&&
      document.querySelector('nav').inert===covered,width<=760);
    assert.equal((await controls.locator('#chat').boundingBox()).width,width<=760?width:390);
    if(width===600)await controls.screenshot({path:join(out,'600-chat.png')});
  }
  await controls.keyboard.press('Escape');
  assert.equal((await state()).chat,false);
  assert(await controls.evaluate(()=>!document.querySelector('main').inert&&!document.querySelector('nav').inert));
  await controls.evaluate(()=>{
    const canvas=document.querySelector('#stage canvas');
    (canvas.getContext('webgl2')||canvas.getContext('webgl')).getExtension('WEBGL_lose_context').loseContext();
  });
  await ready('text');await controls.waitForTimeout(60);
  assert.equal((await state()).progress,paused.progress);
  assert.match((await state()).status,/缺少/);
  assert.equal((await state()).running,false);
  await controls.evaluate(()=>advanceTime(500));
  assert.equal((await state()).progress,paused.progress);
  await controls.selectOption('#mode','pixi');await ready('pixi');
  await controls.click('#play');await controls.evaluate(()=>advanceTime(600));
  assert.equal((await state()).progress,paused.progress+.1);
  await controls.evaluate(()=>advanceTime(6000));
  const end=await state();assert.equal(end.progress,1);assert.equal(end.running,false);
  assert.match(end.status,/等待确认/);
  await controls.close();
  for(const failure of ['strip','engine','webgl','bitmap']){
    const missing=await browser.newPage({offline:true,reducedMotion:'reduce'});
    if(failure==='webgl')await missing.addInitScript(()=>{
      const get=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args){
        return type.includes('webgl')?null:get.call(this,type,...args);
      };
    });
    if(failure==='bitmap')await missing.addInitScript(()=>{
      window.createImageBitmap=async()=>{throw Error('Simulated missing bitmap support');};
    });
    const resource={strip:new URL('dist/strip-classic.js',base),engine}[failure];
    if(resource)await missing.route(resource.href,route=>route.abort());
    await missing.goto(new URL('bench.html?art=classic',base).href);
    await missing.waitForSelector('[data-ready="text"]',{timeout:4000});
    assert.match(await missing.locator('#status').textContent(),/缺少/);
    assert.equal(await missing.locator('#stage canvas').count(),0);
    await missing.close();
  }
  console.log('PixiJS WebGL, path, layers, lighting, teardown, pause, full-width chat and fallback OK');
} finally {await browser.close();}
