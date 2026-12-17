// Exercise the actual exported Godot bridge. Intercept every model call locally.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {skinPoses} from '../studio.mjs';
const root=resolve(import.meta.dirname,'..');
const read=file=>readFileSync(join(root,file));
const out=mkdtempSync(join(tmpdir(),'ema-studio-'));
console.log('Screenshots',out);
assert.deepEqual(skinPoses,JSON.parse(read('assets.json')).assets.guest.frames);
assert.deepEqual(JSON.parse(read('game/house.gd').toString().match(/const POSES = (\[.*\])/)[1]),skinPoses);
const {chromium}=createRequire(import.meta.url)(process.env.PW_ENTRY || 'playwright');
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/opt/google/chrome/chrome',args:['--use-gl=angle','--use-angle=swiftshader','--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking']});
const prefix='/api/projects/demo/agents/fixture/workbenches/godot-ema/';
const tools='/api/projects/demo/multimodal-tools/';
const original='sources/t2i-33715d3b.png';
try {
 for(const plugin of [false,true]) {
  const page=await browser.newPage({viewport:{width:1344,height:856}});
  const errors=[],calls=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  page.on('console',m=>{if(m.type()==='error' && !m.text().startsWith('Failed to load resource'))errors.push(m.text().slice(0,180))});
  await page.route(/^https?:/,route=>{
    const req=route.request(), path=new URL(req.url()).pathname;
    if(plugin && path.startsWith(prefix+'ui/'))return route.fulfill({body:read('workbenches/godot-ema/'+path.slice(prefix.length)),contentType:path.endsWith('.html')?'text/html;charset=utf-8':'text/plain'});
    if (plugin && path==='/api/projects/demo/models/tool-bindings') return route.fulfill({json:{bindings:['t2i','i2t'].map(key=>({package:'@penguinharness/multimodal-tools',key,model:{modelId:'fixture'}}))}});
    if (plugin && path===prefix+'api/media-session')return route.fulfill({json:{sessionId:'sample'}});
    if (plugin && path===tools+'sessions/sample/files/example.png')return route.fulfill({contentType:'image/png',body:read(original)});
    if (plugin && path===tools+'i2t/run') {
      calls.push('i2t');assert(req.postDataJSON().image.data);return route.fulfill({json:{text:'青色长发，橙色发饰'}});
    }
    if (plugin && path===tools+'t2i/run') {
      calls.push('t2i'); const body=req.postDataJSON();assert(!body.image && body.text.includes('橙色发饰') && body.sessionId==='sample');
      if(calls.length===3) return route.fulfill({status:502,json:{error:'fixture'}});
      return route.fulfill({json:{files:[{name:'example.png',mimeType:'image/png'}]}});
    }
    errors.push(path);return route.abort();
  });
  await page.goto(plugin?'https://preview.invalid'+prefix+'ui/index.html':pathToFileURL(join(root,'preview.html')).href);
  const state=()=>page.evaluate(()=>document.getElementById('world').contentWindow.cabinState);
  await page.waitForFunction(()=>document.querySelector('#world')?.contentWindow.cabinState?.room==='living');
  const canvas=page.frameLocator('#world').locator('canvas');
  if(!plugin) {
    assert.deepEqual(await canvas.evaluate(node=>[node.width,node.height]),[960,616]);
    await page.waitForSelector('#log li');
    await page.screenshot({path:join(out,'overview.png')});
    for(const name of ['living','bedroom','kitchen','garden']) {
      await page.click(`[data-cmd="room:${name}"]`);await page.waitForTimeout(320);
      assert.equal(await page.locator('#roomName').textContent(),{living:'客厅',bedroom:'卧室书房',kitchen:'厨房',garden:'海景阳台'}[name]);
      await canvas.screenshot({path:join(out,name+'.png')});
    }
  }
  await page.click('#openStudio');await page.waitForSelector('#frames canvas');
  assert.equal(await page.locator('#frames canvas').count(),12);
  assert((await state()).paused);
  await page.setInputFiles('#reference',join(root,'docs/resident.png'));
  await page.waitForSelector('#colors i');
  assert.deepEqual(calls,[]);
  if(plugin){
    await page.click('#describe'); await page.click('#generate');
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('生成完成'));
    assert.deepEqual(calls,['i2t','t2i']);
    await page.screenshot({path:join(out,'studio.png')});
    assert.deepEqual(await page.locator('#frames canvas').evaluateAll(frames=>frames.map(c=>{
      const data=c.getContext('2d').getImageData(0,0,64,80).data;
      let last=-1;
      for (let i=3;i<data.length;i+=4) if (data[i]) last=Math.floor(i/256);
      return last;
    })),Array(12).fill(77));
    await page.click('#generate');await page.waitForSelector('#status[data-error="true"]');
    assert.deepEqual(calls,['i2t','t2i','t2i']);
  } else {
    assert(await page.isDisabled('#generate'));
    await page.setInputFiles('#atlas',join(root,'game/art/axon/desk.png'));
    await page.waitForSelector('#status[data-error="true"]');
    assert.equal((await state()).customSkin,false);
    await page.setInputFiles('#atlas',join(root,original));
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('已导入'));
    const download=page.waitForEvent('download');await page.click('#saveSkin');
    await (await download).saveAs(join(out,'guest.png'));
    await page.setInputFiles('#atlas',join(out,'guest.png'));
    await page.waitForSelector('#applySkin:enabled');
  }
  const prev=await state();
  await page.click('#applySkin');await page.waitForFunction(()=>{
    const active=document.querySelector('#world').contentWindow.cabinState;
    return active.customSkin && !active.paused;
  });
  const after=await state();assert.equal(after.room,prev.room);assert.deepEqual(after.at,prev.at);assert.equal(after.paused,false);
  await page.click('[data-cmd="room:bedroom"]');await page.click('#view');assert((await state()).customSkin);
  await page.click('#view');await page.waitForTimeout(300);
  if (!plugin) await canvas.screenshot({path:join(out,'custom.png')});
  await page.click('#bookStart');
  await page.waitForFunction(()=>document.querySelector('#world').contentWindow.cabinState.desk.stage==='reading');
  assert((await state()).customSkin);
  await page.click('#bookNext');
  await page.waitForFunction(()=>document.querySelector('#world').contentWindow.cabinState.reading===2);
  await page.setViewportSize({width:390,height:830});await page.click('#openStudio');
  assert(await page.evaluate(()=>{const panel=document.querySelector('#studio');return panel.scrollWidth<=panel.clientWidth}));
  await page.click('#resetSkin');assert.equal((await state()).customSkin,false);assert.equal((await state()).reading,2);
  assert.deepEqual(errors,[]);await page.close();console.log(plugin?'plugin':'offline','studio PASS');
 }
} finally {await browser.close()}
