// R18-14. Run directly or reuse the browser from browser-town. No preview service.
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';

const entry = new URL('../examples/reading-room/index.html',import.meta.url);

export async function runR18(browser, out, width) {
  const pack = new URL('../mods/reading-room/',entry);
  const {files} = JSON.parse(readFileSync(new URL('mod.json',pack),'utf8'));
  const assets = new Set(files.filter(f => f.path.endsWith('.png')).map(f => new URL(f.path,pack).href)
    .filter(url => url.startsWith(pack.href)));
  for (const w of width ? [width] : [1366,390]) {
    const mobile = w <= 760;
    const page = await browser.newPage({viewport:{width:w,height:mobile ? 844 : 765}, locale:'zh-CN',
      isMobile:mobile, hasTouch:mobile, offline:true, serviceWorkers:'block', reducedMotion:'reduce'});
    try {
      const errors = [];
      page.setDefaultTimeout(5000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
      page.on('request', request => {
        const url = request.url();
        const type = request.resourceType();
        const local = url.startsWith(new URL('.',entry).href) && ['document','script','stylesheet','image'].includes(type);
        if (!local && !(type === 'image' && assets.has(url))) {
          errors.push(`Unexpected ${request.resourceType()} request`);
        }
      });
      await page.route(/^https?:/, route => route.abort());
      await page.addInitScript(() => {
        // Observe attempts even on cache hits. The real Image still loads and decodes each PNG.
        window.previewImages = [];
        window.Image = class extends Image {
          constructor(...args) { super(...args); window.previewImages.push(this); }
        };
        document.addEventListener('scenechange', event => { window.lastScene = {...event.detail}; }, true);
      });
      await page.goto(entry.href);
      assert.equal(await page.evaluate(() => navigator.onLine),false);
      assert.deepEqual(errors,[]);
      await page.locator('#notice').waitFor({state:'hidden'});
      await ready(page);
      await exercise(page,w,mobile,out);
      assert.deepEqual(errors,[]);
      console.log(`R18-14 ${w}px: offline map, gestures, drawer, drafts, preview OK`);
    } finally { await page.close(); }
  }
}

// scenechange can precede both the tileset and the sprites that it unlocks.
async function ready(page) {
  await page.waitForFunction(() => window.previewImages.length >= window.emaSample.fixture.objects.length + 2 &&
    window.previewImages.every(image => image.complete && image.naturalWidth));
}

async function exercise(page,width,mobile,out) {
  const get = selector => page.locator(selector);
  const tap = selector => mobile ? get(selector).tap() : get(selector).click();
  const shot = name => out && page.screenshot({path:join(out,`r18-${width}-${name}.png`)});
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const scene = () => page.evaluate(() => window.lastScene);
  const focused = () => page.evaluate(() => document.activeElement.id);
  const map = get('#map'), draft = get('#draft'), collapse = mobile ? '#collapse' : '#handle';
  const pub = '.contact:nth-of-type(1)', friend = '.contact:nth-of-type(2)';
  const viewport = page.viewportSize();
  const initial = (await scene()).scale;
  const landmark = async () => {
    await frame();
    return page.screenshot({clip:{x:8,y:140,width:Math.min(320,width-100),height:390}});
  };
  assert.deepEqual(await map.boundingBox(),{x:0,y:0,...viewport});
  assert.match(await get('#world-card').innerText(),/离线样例/);
  assert.equal(await get('#unread').textContent(),'1');
  await shot('map');
  await tap('#zoom-in');
  if ((await scene()).scale === initial) await tap('#zoom-out');
  assert.notEqual((await scene()).scale,initial);
  await tap('#reset');
  assert.equal((await scene()).scale,initial);
  const before = await landmark();
  await map.press('+');
  if ((await scene()).scale === initial) await map.press('-');
  assert.notEqual((await scene()).scale,initial);
  await map.press('Home');
  await map.press('ArrowRight');
  const afterKey = await landmark();
  assert(!before.equals(afterKey),'ArrowRight should pan');
  await map.press('Home');
  assert(before.equals(await landmark()),'Home should restore the original camera');
  if (mobile) {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type,...xs) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:xs.map((x,id) => ({id,x,y:300}))});
    await touch('touchStart',240);
    await touch('touchMove',145);
    await touch('touchEnd');
    assert(!before.equals(await landmark()),'one-finger drag');
    await touch('touchStart',150,230);
    await touch('touchMove',110,270);
    await touch('touchEnd');
    if ((await scene()).scale === initial) {
      await touch('touchStart',110,270);
      await touch('touchMove',150,230);
      await touch('touchEnd');
    }
    await cdp.detach();
  } else {
    await page.mouse.move(500,300);
    await page.mouse.down();
    await page.mouse.move(410,360,{steps:5});
    await page.mouse.up();
    assert(!before.equals(await landmark()),'mouse drag');
    await page.mouse.wheel(0,-100);
    await frame();
    if ((await scene()).scale === initial) await page.mouse.wheel(0,100);
  }
  await frame();
  assert.notEqual((await scene()).scale,initial,'pinch or wheel zoom');
  const camera = await landmark(), scale = (await scene()).scale;
  await tap('#handle');
  assert.equal(await focused(),'list-title');
  assert.equal(await get('#unread').textContent(),'1');
  assert.match(await get('.sample-bar').innerText(),/离线样例/);
  assert.deepEqual(await get('#drawer').boundingBox(),{x:mobile ? 0 : width-390,y:0,width:mobile ? width : 390,height:viewport.height});
  assert.equal(await get('#world').evaluate(e => e.inert),mobile);
  assert.deepEqual(await map.boundingBox(),{x:0,y:0,...viewport});
  await shot('list');
  await tap(friend);
  assert.equal(await focused(),'room-title');
  assert.equal(await get('#unread').isHidden(),true);
  await shot('single');
  if (!mobile) assert(camera.equals(await landmark()),'opening chat changed visible map pixels');
  await tap('#earlier');
  await get('#scroll').evaluate(el => { el.scrollTop = 18; });
  await draft.fill('潮声');
  await draft.press('Shift+Enter');
  await draft.press('Home');
  assert.equal(await draft.inputValue(),'潮声\n');
  for (const ime of [{isComposing:true},{keyCode:229}]) {
    await draft.dispatchEvent('keydown',{key:'Enter',...ime});
    assert.equal(await draft.inputValue(),'潮声\n');
  }
  await tap(collapse);
  assert.equal(await focused(),'handle');
  assert.equal((await scene()).scale,scale);
  assert(camera.equals(await landmark()),'closing chat changed visible map pixels');
  await tap('#handle');
  assert.equal(await draft.inputValue(),'潮声\n');
  assert.equal(await get('#scroll').evaluate(el => el.scrollTop),18);
  await tap('#thread-more');
  await page.keyboard.press('Escape');
  assert.equal(await focused(),'thread-more');
  await tap('#chat-back');
  assert(await get(friend).evaluate(el => document.activeElement === el));
  await tap(pub);
  assert.equal(await draft.inputValue(),'');
  await tap('#thread-more');
  assert(await get('#personal').isHidden());
  await tap('#detail-back');
  await draft.fill('@');
  if (mobile) {
    await get('[role=option]').first().tap();
    assert.equal(await draft.inputValue(),'@阿澄 ');
    await draft.fill('@');
    await page.goBack();
  } else await draft.press('Escape');
  assert(await get('#mention-picker').isHidden());
  assert(await draft.isVisible());
  await draft.fill('@');
  await draft.press('ArrowDown');
  await draft.press('Tab');
  await page.keyboard.insertText('@');
  await draft.press('Enter');
  assert.equal(await draft.inputValue(),'@小葵 @阿澄 ');
  await shot('public');
  await tap('#send');
  assert.match(await get('.message').last().innerText(),/仅本页/);
  await draft.fill('潮'.repeat(501));
  assert.equal((await draft.inputValue()).length,500);
  assert.equal(await get('#length').innerText(),'500 / 500');
  const literal = '<b>海</b> {"action":"walk"}';
  await draft.fill(literal);
  await draft.press('Enter');
  assert.equal(await get('.bubble').last().innerText(),literal);
  assert.equal((await scene()).scale,scale);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width);
  assert.equal((await scene()).action,'idle');
  if (mobile) {
    await page.setViewportSize({width,height:320});
    await frame();
    for (const id of ['#room-title','#send','#draft']) {
      const {y,height} = await get(id).boundingBox();
      assert(y >= 0 && y + height <= 320,`short viewport: ${id}`);
    }
    await draft.fill('短屏草稿');
    await tap(collapse);
    assert.equal(await focused(),'handle');
    await tap('#handle');
    assert.equal(await draft.inputValue(),'短屏草稿');
    await page.setViewportSize(viewport);
    await tap('#thread-more');
    for (const id of ['#room-title','#list-title','#handle']) {
      await page.goBack();
      await get(id).waitFor({state:'visible'});
    }
    await shot('returned');
    await page.setViewportSize({width:760,height:600});
    await tap('#handle');
    assert.equal((await get('#drawer').boundingBox()).width,760);
    await page.setViewportSize({width:761,height:600});
    await frame();
    assert.equal((await get('#drawer').boundingBox()).width,390);
    assert.equal(await get('#world').evaluate(el => el.inert),false);
    await tap('#handle');
    await page.setViewportSize(viewport);
    await frame();
  } else {
    await map.press('Home');
    assert.equal((await scene()).scale,initial);
    await draft.press('Escape');
  }
  await tap('#reset');
  await tap('#world-card');
  // Crop the actual stage, excluding controls. A changed label cannot pass this check.
  const clip = mobile ? {x:0,y:140,width:300,height:260} : {x:200,y:120,width:380,height:230};
  const stage = async () => {
    await ready(page);
    await frame();
    return page.screenshot({clip});
  };
  const select = async (id,value) => {
    await get(`#${id}`).selectOption(value);
    const state = await scene();
    assert.equal(state[id],value);
    assert.equal(await get('#description').textContent(),state.description);
    return state.description;
  };
  const standing = await stage();
  await select('action','walk');
  const directions = [];
  for (const value of ['E','N','W','S']) {
    assert.match(await select('direction',value),/行走/);
    const pose = await stage();
    assert(!directions.some(previous => previous.equals(pose)),'distinct four-way poses');
    directions.push(pose);
  }
  // At rest the reduced-motion frame stays fixed; ordinary playback advances.
  assert(directions.at(-1).equals(await stage()));
  await page.emulateMedia({reducedMotion:'no-preference'});
  let moving = false;
  for (let i = 0; i < 8 && !moving; i++) moving = !directions.at(-1).equals(await stage());
  assert(moving,'walking should animate');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.match(await select('action','read'),/坐在木椅上阅读/);
  assert(!standing.equals(await stage()),'seated reading');
  await shot('read');
  assert.doesNotMatch(await select('action','idle'),/阅读/);
  assert(standing.equals(await stage()),'interrupt restores standing');
  await select('skin','mint');
  assert(!standing.equals(await stage()),'skin must change map pixels');
  await select('skin','classic');
  assert(standing.equals(await stage()),'default skin restored');
  assert.match(await select('lamp','off'),/台灯已熄灭/);
  assert(!standing.equals(await stage()),'lamp off');
  assert.match(await select('lamp','on'),/台灯亮着/);
  assert(standing.equals(await stage()),'lamp on');
  const attempts = () => page.evaluate(() => window.previewImages.length);
  const litCount = await attempts();
  assert.match(await select('lamp','unknown'),/台灯状态未知/);
  const unknown = await stage();
  assert(!standing.equals(unknown),'unknown cannot show lit sprite');
  assert.doesNotMatch(await select('lamp','hidden'),/台灯/);
  assert(!unknown.equals(await stage()),'hidden removes even the placeholder');
  assert.equal(await attempts(),litCount,'unknown and hidden must not request lamp assets');
  await select('lamp','on');
  assert(standing.equals(await stage()));
  await get('#missing').check();
  assert.match((await scene()).description,/人物缺图/);
  assert(!standing.equals(await stage()),'missing actor must fall back');
  await shot('preview');
  await get('#missing').uncheck();
  assert(standing.equals(await stage()));
  await page.keyboard.press('Escape');
  assert.equal(await focused(),'world-card');
  await page.reload();
  await ready(page);
  await tap('#handle');
  await tap(friend);
  assert.equal(await draft.inputValue(),'');
  assert.equal(await get('#unread').isHidden(),true);
  await tap('#chat-back');
  await tap(pub);
  assert(!(await get('#messages').innerText()).includes(literal));
  await tap(collapse);
  // Inject corrupt bytes into this page's decoded images only, never the package.
  const corrupt = path => page.evaluate(part => {
    const image = window.previewImages.find(img => img.src.includes(part));
    image.src = 'data:image/png;base64,AA==';
  },path);
  await tap('#world-card');
  await corrupt('/characters/');
  await page.waitForFunction(() => window.lastScene.description.includes('素材加载失败'));
  assert.match(await get('#description').innerText(),/站立/);
  assert(await get('#action').isEnabled());
  await corrupt('/tilesets/');
  await get('#notice').waitFor({state:'visible'});
  assert.match(await get('#description').innerText(),/素材加载失败/);
  assert(await get('#action').isDisabled());
}

if (import.meta.main) {
  const cached = join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
  const out = mkdtempSync(join(process.env.EMA_TOWN_SHOTS || tmpdir(),'r18-browser-'));
  process.env.HOME = mkdtempSync(join(tmpdir(),'r18-home-'));
  const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? (existsSync(cached) ? cached : 'playwright'));
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || '/bin/google-chrome',
    args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  console.log('R18-14 screenshots:',out);
  try { await runR18(browser,out); } finally { await browser.close(); }
}
