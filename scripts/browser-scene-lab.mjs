// R18-17. Local, synthetic inputs only. Run with an isolated HOME and local Playwright.
import assert from 'node:assert/strict';
import {mkdtempSync,statSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {cpus} from 'node:os';
const base=new URL('../examples/scene-lab/',import.meta.url);
const sheet=new URL('../../tmp/pixel_chars/chestnut_girl/hd/out/chestnut_S_walk_128.png',base);
const classic=new URL('../mods/reading-room/assets/characters/classic.png',base);
const files=['index.html','lab.css','lab.js','draw.js'].map(file=>new URL(file,base));
const allowed=new Set([...files,sheet,classic].map(url=>url.href));
const out=mkdtempSync(join(process.env.EMA_TOWN_SHOTS||tmpdir(),'scene-lab-'));
process.env.HOME=mkdtempSync(join(tmpdir(),'scene-bench-'));
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const hasArt=existsSync(sheet)&&!process.argv.includes('--classic');
const bytes=files.map(file=>statSync(file).size);
console.log({out,cpu:cpus()[0].model,baseBytes:bytes.slice(0,3).reduce((a,b)=>a+b),
  drawBytes:bytes[3],sheetBytes:statSync(hasArt?sheet:classic).size});
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/bin/google-chrome',
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
console.log(browser.version());
try {
  const paths=new Map();
  for(const width of [1366,390]) for(const kind of ['text','canvas','dom']) {
    const mobile=width===390;
    const page=await browser.newPage({viewport:{width,height:mobile?844:765},hasTouch:mobile,isMobile:mobile,
      offline:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('request',r=>{const url=new URL(r.url());url.search='';if(!allowed.has(url.href))errors.push('unexpected request');});
    page.on('console',m=>{if(m.type()==='error' && (hasArt||!m.text().includes('ERR_FILE_NOT_FOUND')))errors.push(m.text());});
    const cdp=await page.context().newCDPSession(page);
    const memory=async()=>{
      const {usedSize,embedderHeapUsedSize,backingStorageSize}=await cdp.send('Runtime.getHeapUsage');
      return {heap:usedSize,embedder:embedderHeapUsedSize,storage:backingStorageSize};
    };
    const counters=()=>cdp.send('Memory.getDOMCounters');
    await page.goto(new URL(`index.html?mode=${kind}${hasArt?'':'&art=classic'}`,base).href);
    await page.waitForSelector(`[data-ready="${kind}"]`);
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
    if(kind==='canvas')paths.set(width,rows.path);
    if(kind==='dom')assert.deepEqual(rows.path,paths.get(width));
    delete rows.path;
    await page.evaluate(()=>lab.frame(.5,0));
    const state=()=>page.evaluate(()=>lab.state());
    const before=await state();
    if(kind!=='text')assert.ok(before.foot.footX>0&&before.foot.footX<width);
    const click=id=>page.locator('#'+id)[mobile?'tap':'click']();
    await page.screenshot({path:join(out,`${width}-${kind}.png`)});
    await click('handle');
    assert.equal((await page.locator('#chat').boundingBox()).width,390);
    assert.deepEqual(await state(),before);
    await page.screenshot({path:join(out,`${width}-${kind}-chat.png`)});
    await click('back');await click('plus');assert.ok((await state()).zoom>1);
    await click('center');await click('light');assert.equal((await state()).lit,false);
    if(mobile){
      for(const [type,touchPoints] of [['touchStart',[{x:110,y:310}]],['touchMove',[{x:170,y:310}]],['touchEnd',[]]])
        await cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    }else await page.locator('#stage').press('ArrowLeft');
    await page.waitForFunction(()=>lab.state().x>0);
    await page.locator('#play').press('Enter');await page.waitForFunction(()=>lab.state().progress>.51);await page.locator('#play').press('Enter');
    const paused=await state();
    assert(!paused.running);await page.waitForTimeout(60);assert.deepEqual(await state(),paused);
    const sample=async()=>{const m=await memory();for(const k in m)peak[k]=Math.max(peak[k],m[k]);};
    await sample();
    for(let i=0;i<5;i++){
      await page.evaluate(k=>lab.open(k),kind);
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
      const create=document.createElement.bind(document);
      window.surfaces=[];
      document.createElement=(tag,...args)=>{
        const item=create(tag,...args);
        if(tag==='canvas')surfaces.push(item);
        return item;
      };
    });
    await page.goto(new URL('index.html?art=classic',base).href);
    for(const kind of ['canvas','dom']){
      await page.waitForSelector(`[data-ready="${kind}"]`);
      const stage=page.locator('#stage');
      const lit=await stage.screenshot({path:join(out,`${width}-${kind}.png`)});
      await page.locator('#light').click();
      assert(!lit.equals(await stage.screenshot()));
      await page.evaluate(()=>lab.release());
      assert(await page.evaluate(()=>surfaces.length>=5&&surfaces.every(s=>!s.width&&!s.height&&!s.isConnected)));
      if(kind==='canvas')await page.evaluate(()=>{surfaces.length=0;return lab.open('dom');});
    }
    await page.close();
  }
  const missing=await browser.newPage({offline:true});
  await missing.route('**/chestnut_S_walk_128.png',route=>route.abort());
  await missing.goto(files[0].href);
  await missing.waitForSelector('[data-ready="text"]',{timeout:4000});
  assert.match(await missing.locator('#status').textContent(),/缺少/);
  console.log('Paths, lighting, teardown and missing-art fallback OK');
} finally {await browser.close();}
