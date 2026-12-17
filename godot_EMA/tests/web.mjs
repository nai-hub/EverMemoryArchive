import { stage } from './install.mjs';
import { createRequire } from 'node:module';
import { mkdtempSync,readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve,join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.PW_ENTRY || 'playwright');
const root=resolve(import.meta.dirname,'..');
const staged=await stage();
const dir=mkdtempSync(join(tmpdir(),'godot-ema-test-'));
console.log('Screenshots',dir);
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/opt/google/chrome/chrome',args:['--use-gl=angle','--use-angle=swiftshader','--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking']});
try {
 for(const mode of ['file','plugin']){
 const p=await browser.newPage({viewport:{width:1320,height:960}}), errors=[];
 p.on('pageerror',e=>{console.log(e.message);errors.push(e.message)});p.on('console',m=>{if(m.type()==='error'){console.log('ERROR',m.text().slice(0,140)); errors.push(m.text().slice(0,140))}});
 p.setDefaultTimeout(8500);
 const origin='https://preview.invalid';
 const prefix='/api/projects/demo/agents/fixture/workbenches/godot-ema/ui/';
 await p.route(/^https?:/,r=>{
  const u=new URL(r.request().url());
  if(mode==='plugin'&&u.origin===origin){
   if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:`<body style="margin:0"><iframe sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-downloads" src="${prefix}index.html" style="border:none;width:100%;height:100%"></iframe></body>`});
   if(u.pathname.startsWith(prefix)){
    const name=u.pathname.slice(prefix.length);
    if(/^(index\.html|asset-\d{3}\.txt)$/.test(name))return r.fulfill({contentType:name==='index.html'?'text/html;charset=utf-8':'text/plain',body:readFileSync(join(staged,'ui',name))});
   }
  }
  errors.push('unexpected request: '+u.pathname);return r.abort();
 });
 await p.goto(mode==='file'?pathToFileURL(join(root,'preview.html')).href:origin+'/');
 const shell=mode==='file'?p.mainFrame():p.frames().find(f=>f.url().includes('index.html'));
 await shell.waitForFunction(()=>document.querySelector('#world')?.contentWindow?.cabinState?.room==='living',null,{timeout:20000});
 const g=shell.childFrames().find(f=>f.url()==='about:srcdoc');assert(g);
 const state=()=>g.evaluate(()=>window.cabinState);
 const canvas=g.locator('canvas');
 const shot=async name=>{await p.waitForTimeout(190);await canvas.screenshot({path:join(dir,mode+'-'+name+'.png')})};
 const cmd=async c=>{await shell.locator(`.controls [data-cmd="${c}"]`).click();await p.waitForTimeout(120)};
 const point=async (x,y)=>{const b=await canvas.boundingBox();return [b.x+x*b.width/480,b.y+(y+((await state()).iso?37:19))*b.height/308]};
 async function interact(id,x,y){await p.mouse.click(...await point(x,y));await p.waitForTimeout(180);console.log(mode,id,(await state()).action);await g.waitForFunction(id=>window.cabinState.active===id,id)}
 assert.equal((await state()).iso,true);await shot('living');
 await interact('floor_lamp',404,139);await interact('piano',117,120);
 const deskStage=stage=>g.waitForFunction(s=>window.cabinState.desk.stage===s,stage);
 const bookmark=n=>g.waitForFunction(v=>window.cabinState.reading===v,n);
 await cmd('room:bedroom');await shot('study');
 await g.evaluate(()=>{
   window.steps=[];
   const emit=window.emitCabin;
   window.emitCabin=data=>{emit(data);const step=window.cabinState.desk.stage;
     if(window.steps.at(-1)!==step) window.steps.push(step)};
 });
 await interact('book',154,101);await shot('reading');
 assert.deepEqual((await g.evaluate(()=>window.steps)).slice(-5),['approach','turn','reach','sit','reading']);
 assert.equal((await state()).reading,1);
 await shell.click('#bookNext');await bookmark(2);
 await cmd('light');await cmd('phase:night');assert.equal((await state()).active,'book');
 await p.mouse.click(...await point(110,92));await deskStage('paused');
 assert.equal((await state()).active,'');assert.equal((await state()).reading,2);
 assert(await shell.isDisabled('#bookResume'));await shot('dark');
 await shell.click('#bookLamp');await shell.waitForSelector('#bookResume:enabled');
 assert.equal((await state()).desk.stage,'paused');
 await interact('book',154,101);assert.equal((await state()).reading,2);await shot('lamp');
 assert.match(await shell.innerText('#passage'),/蓝铅笔/);
 await p.screenshot({path:join(dir,mode+'-desk.png')});
 await shell.click('#view');assert.equal((await state()).iso,false);await interact('book',134,115);await shot('front');
 assert.equal((await state()).reading,2);
 await p.mouse.click(...await point(236,212));await deskStage('rise');await deskStage('idle');
 await g.waitForFunction(()=>window.cabinState.action==='停下脚步');
 assert.deepEqual((await state()).at,[236,212]);
 await shell.click('#bookStart');await deskStage('reading');assert.equal((await state()).reading,2);
 await shell.click('#bookNext');await bookmark(3);assert(await shell.isHidden('#bookNext'));
 await shell.click('#bookLeave');await deskStage('idle');
 await shell.click('#view');assert.equal((await state()).iso,true);await cmd('room:kitchen');await interact('tea',217,144);await shot('tea');
 await cmd('room:garden');await interact('chair',343,140);await shot('garden');
 await shell.click('#observer');await g.waitForFunction(()=>window.cabinState.observing);
 for(const [room,posture] of [['bedroom','reading'],['kitchen','organizing'],['garden','resting'],[null,''],['bedroom','sleeping']]){
  await shell.click('#advance');await g.waitForFunction(v=>window.cabinState.posture===v,posture);
  const frame=await state();assert(frame.observing);assert.equal(frame.reading,0);assert.equal(frame.hiddenActor,room===null);if(room)assert.equal(frame.room,room);
  if(!room){await shell.click('#view');await g.waitForFunction(()=>!window.cabinState.iso);assert.equal((await state()).action,frame.action);await shell.click('#view');await g.waitForFunction(()=>window.cabinState.iso)}
  await p.mouse.click(...await point(240,188));await p.keyboard.press('1');await p.waitForTimeout(75);assert.deepEqual(await state(),frame);
 }
 await shell.click('#playground');await g.waitForFunction(()=>!window.cabinState.observing);
 await p.setViewportSize({width:390,height:830});await p.waitForTimeout(400);assert.equal(await shell.evaluate(()=>document.documentElement.scrollWidth),390);
 await cmd('room:bedroom');await shell.click('#bookStart');await deskStage('reading');
 await cmd('phase:night');await deskStage('paused');await shell.click('#bookLamp');await shell.click('#bookResume');
 await deskStage('reading');assert.equal((await state()).reading,1);
 assert.equal(await shell.evaluate(()=>document.documentElement.scrollWidth),390);
 await p.screenshot({path:join(dir,mode+'-mobile.png')});
 await interact('telescope',87,147);
 await shell.evaluate(()=>document.querySelector('#screen').style.display='none');await g.waitForFunction(()=>window.cabinState.paused);
 const a=await g.evaluate(()=>window.cabinTick);await p.waitForTimeout(400);assert.equal(a,await g.evaluate(()=>window.cabinTick));
 await shell.evaluate(()=>document.querySelector('#screen').style.display='');await g.waitForFunction(v=>window.cabinTick>v,a);
 assert.deepEqual(errors,[]);console.log(mode,'PASS');await p.close();
 }
} finally {await browser.close()}
