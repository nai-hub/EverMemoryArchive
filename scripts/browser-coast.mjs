// R18-18 local-only art and control pass. No service. Requires local generated atlases.
import { strict as assert } from 'node:assert';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const entry = new URL('../examples/scene-lab/index.html', import.meta.url);
const out = process.env.EMA_TOWN_SHOTS || mkdtempSync(join(tmpdir(),'ema-coast-'));
mkdirSync(out,{recursive:true});
process.env.HOME=mkdtempSync(join(tmpdir(),'ema-coast-home-'));
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN || '/bin/google-chrome',
  args:['--enable-unsafe-swiftshader']});
try {
  for (const width of [1366,390]) {
    const mobile=width<760;
    const p=await browser.newPage({offline:true,serviceWorkers:'block',locale:'zh-CN',hasTouch:mobile,
      isMobile:mobile,viewport:{width,height:mobile?844:765},reducedMotion:mobile?'reduce':'no-preference'});
    p.setDefaultTimeout(6000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    p.on('request',req=>{if(!req.url().startsWith(new URL('../',entry).href))errors.push(req.resourceType());});
    const click=selector=>mobile?p.tap(selector):p.click(selector);
    const state=()=>p.evaluate(()=>JSON.parse(render_game_to_text()));
    const advance=ms=>p.evaluate(ms=>window.advanceTime(ms),ms);
    const shot=async label=>{
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await p.screenshot({path:join(out,`coast-${width}-${label}.png`)});
    };
    await p.goto(entry.href);
    await p.waitForSelector('#map[data-ready=pixi]');
    const {feet,textures:{sprites,textures}}=await state();
    assert.equal(feet.length,4);
    // Each actor contributes a sprite and a contact shadow to the outdoor queue.
    const total=await p.evaluate(()=>emaStudyFiles.garden.layers.length)+2*feet.length;
    assert(sprites > 0 && sprites < total && textures <= sprites);
    console.log(width, 'visible sprites incl. actors:',sprites,'of',total,'submitted layers;',textures,'active textures');
    await shot('map');
    if (!mobile) {
      await p.mouse.click(313,186);
      await p.waitForFunction(()=>JSON.parse(render_game_to_text()).fade===1);
      assert.equal((await state()).location,'庭院');
      await click('[data-view=auto]');
      await p.waitForFunction(()=>JSON.parse(render_game_to_text()).fade===0);
      await click('#leave');
    }
    await click('#world-card');
    for (const n of [128,192,256]) {
      await p.selectOption('#size',String(n));
      await p.waitForFunction(n=>JSON.parse(render_game_to_text()).size===n,n);
      await click('#next'); await click('#prev'); await click('#stand');
    }
    await click('#visit');
    await p.waitForFunction(()=>JSON.parse(render_game_to_text()).fade===1);
    assert.equal((await state()).status,'阅读');
    await shot('read');
    await click('#desk-light');assert.equal((await state()).lamp,false);
    await click('#desk-light');
    await click('[data-view=outside]');
    await p.waitForFunction(()=>JSON.parse(render_game_to_text()).fade===0);
    assert(!(await state()).feet.some(f=>f.id==='sage'));
    await shot('roof');
    await click('[data-view=auto]');await advance(0);
    await click('#tour');await advance(3300);
    assert.equal((await state()).status,'绕过书桌');
    await shot('desk');
    await click('#tour');const paused=await state();await advance(500);
    assert.deepEqual((await state()).feet,paused.feet);
    await click('#tour');await advance(2950);
    assert.equal((await state()).fade,0);
    await advance(2300);await shot('porch');
    assert.equal((await state()).location,'露台');
    await click('[data-view=inside]');assert.equal((await state()).fade,1);
    await click('[data-view=auto]');assert.equal((await state()).fade,0);
    await advance(3750);assert.equal((await state()).fade,1);
    await advance(6200);assert.equal((await state()).playing,false);
    assert.equal((await state()).status,'阅读');
    await click('#leave');
    const home=await state();
    await click('#handle');await click('#contacts button:nth-of-type(2)');
    await p.fill('#draft','待寄的信');await shot('letter');
    await click(mobile?'#collapse':'#handle');
    assert.deepEqual((await state()).camera,home.camera);
    await click('#handle');assert.equal(await p.inputValue('#draft'),'待寄的信');
    await click('#chat-back');await click(mobile?'#collapse':'#handle');
    await p.focus('#map');await p.keyboard.press('Space');await advance(550);
    assert.equal((await state()).frame,5);
    await advance(3000);assert.equal((await state()).status,'等待确认');
    await click('#world-card');await click('#visit');
    await p.evaluate(()=>document.getElementById('map').dispatchEvent(new Event('webglcontextlost')));
    assert.match(await p.textContent('#description'),/书房[\s\S]*阅读/);
    p.on('request',req=>{if(req.url().endsWith('/study-room.js'))errors.push('interior requested');});
    await p.goto(entry.href+'?view=exterior');await p.waitForSelector('#map[data-ready=pixi]');
    await click('#world-card');assert(!await p.isVisible('#visit'));
    await p.evaluate(()=>document.getElementById('map').dispatchEvent(new Event('webglcontextlost')));
    assert.equal((await state()).mode,'text');
    assert.deepEqual(errors,[]);
    console.log(width,'map / room / lamp / motion / letter / fallback passed');
    await p.close();
  }
  console.log(out);
} finally { await browser.close(); }
