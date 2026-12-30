// R18-18: verify local inputs and review controls, not aesthetic quality.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const base=new URL('../examples/scene-lab/',import.meta.url);
const files=['pilot.html','pilot.js','pilot.css','timber.js','bay.js'].map(f=>new URL(f,base));
const hd=new URL('../../tmp/pixel_chars/chestnut_girl/hd/',base);
const inputs=['design','south-256','south-192','south-128'].map(f=>new URL(`summer-pilot/${f}.png`,hd));
const allowed=new Set([...inputs,...files].map(f=>f.href));
const ready=inputs.every(f=>existsSync(f));
if(ready)assert.deepEqual(['ref1','S_h0','S_h1'].map(f=>createHash('sha256').update(readFileSync(new URL(`raw/${f}.jpg`,hd))).digest('hex')),[
  '88d347847edf6c6a281b3f601b3bab207d27066ad4cf14f6e6902b12f916e577',
  '90012ea06c4ac5156c267802394652ac582996a92733c308b4933e6c6b86a208',
  '15554b1c3b9c03ed93107cb1d8a74ca7e000eca83014d2066c6d0c36b3655050'
]);
const out=mkdtempSync(join(process.env.EMA_TOWN_SHOTS||tmpdir(),'character-pilot-'));
process.env.HOME=mkdtempSync(join(tmpdir(),'character-review-'));
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/bin/google-chrome',
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
try{
  if(ready)for(const [width,height] of [[390,844],[768,1024],[1366,765],[1440,900]]){
    const mobile=width===390;
    const page=await browser.newPage({viewport:{width,height},offline:true,hasTouch:mobile,isMobile:mobile,
      colorScheme:'dark',reducedMotion:mobile?'no-preference':'reduce'});
    page.setDefaultTimeout(4000);
    const errors=[];
    page.on('request',r=>{if(!allowed.has(r.url()))errors.push('unexpected request');});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.goto(files[0].href);
    await page.waitForSelector('#review');
    const button=selector=>page.locator(selector)[mobile?'tap':'click']();
    const count=()=>page.locator('#count').textContent();
    assert.equal(await page.locator('#play').textContent(),mobile?'暂停':'播放');
    assert.equal(await page.locator('#strip button').count(),8);
    await button('#strip button:first-child');
    await page.waitForTimeout(180);assert.equal(await count(),'01 / 08');
    await page.keyboard.press('ArrowLeft');assert.equal(await count(),'08 / 08');
    await button('#next');assert.equal(await count(),'01 / 08');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const scene=page.locator('#scene');
    assert(await scene.evaluate(el=>Math.abs(el.scrollLeft*2+el.clientWidth-el.scrollWidth)<=1));
    await page.screenshot({path:join(out,`${width}.png`),fullPage:true});
    const walk=await scene.screenshot();
    await button('#design');assert.equal(await count(),'基准');
    assert(!walk.equals(await scene.screenshot({path:join(out,`${width}-design.png`)})));
    for(const size of ['128','192','256']){
      await page.selectOption('#size',size);
      assert.equal(await page.locator('#strip canvas').first().getAttribute('width'),size);
    }
    await button('#scale');
    assert.equal(await scene.evaluate(el=>el.scrollWidth===el.clientWidth),mobile);
    await button('#scale');await button('#walk');await button('#strip button:first-child');
    await button('#play');
    await page.waitForFunction(()=>document.querySelector('#count').textContent!=='01 / 08');
    await button('#play');const frozen=await count();await page.waitForTimeout(200);assert.equal(await count(),frozen);
    assert.deepEqual(errors,[]);await page.close();
  }
  const page=await browser.newPage({offline:true});
  await page.route('**/design.png',route=>route.abort());
  await page.goto(files[0].href);
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('缺失'),null,{timeout:4000});
  assert.equal(await page.locator('#review').isVisible(),false);
  console.log(ready?'Local sample hashes, 4 viewports, controls and missing-art warning OK':'Inputs absent; warning only, review skipped',out);
}finally{await browser.close();}
