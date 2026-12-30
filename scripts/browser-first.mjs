// Companion to browser-resident: real in-memory coast, no model or saved identity.
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {serveLab} from './resident-lab.mjs';

process.env.HOME = mkdtempSync(join(tmpdir(), 'ema-first-'));
const out = process.env.EMA_TOWN_SHOTS || process.env.HOME;
mkdirSync(out, {recursive:true});
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || '/bin/google-chrome', args:['--enable-unsafe-swiftshader']});
try {
  for (const width of [1366, 390]) {
    const lab = await serveLab();
    const mobile = width === 390;
    const p = await browser.newPage({viewport:{width, height:mobile ? 844 : 765}, isMobile:mobile, hasTouch:mobile});
    const actions = [], errors = [];
    p.setDefaultTimeout(9000);
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    p.on('request', req => {
      if (!req.url().startsWith(lab.origin + '/')) errors.push(req.resourceType());
      if (req.url() === lab.origin + '/act') actions.push(req.postDataJSON());
    });
    const click = selector => mobile ? p.tap(selector) : p.click(selector);
    const idle = () => p.waitForSelector('#local:not([hidden]) #pack:enabled');
    const shot = async label => {
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('#bar').getBoundingClientRect().bottom <= innerHeight));
      await p.screenshot({path:join(out, `first-${width}-${label}.png`)});
    };
    // A synthetic ground event tests the host contract, not the renderer's hit testing.
    const point = (x, y) => p.evaluate(detail => window.dispatchEvent(new CustomEvent('resident-point', {detail})), {x, y});
    try {
      await p.goto(lab.origin);
      await p.waitForSelector('#map[data-ready=pixi]');
      await p.evaluate(() => {
        const scene = window.residentScene, camera = window.residentCamera;
        window.framesSeen = []; window.cameraSeen = [];
        window.residentScene = view => {
          if (view) window.framesSeen.push(structuredClone(view));
          return scene(view);
        };
        window.residentCamera = options => {
          window.cameraSeen.push({...options});
          return camera(options);
        };
      });
      await click('#join'); await idle();
      assert.match(await p.textContent('#time'), /^\d\d:\d\d$/);
      assert.equal(await p.textContent('#weather'), '晴');
      await click('#sound'); assert.equal(await p.getAttribute('#sound','aria-pressed'), 'true');
      await click('#skin'); await click('#zoomIn'); await click('#follow');
      const ground = () => mobile ? p.touchscreen.tap(195, 460) : p.mouse.click(525, 420);
      await ground(); await click('#reset');
      assert.deepEqual(await p.evaluate(() => window.cameraSeen.at(-1)), {zoom:1, follow:false, skin:'autumn', reset:true});
      await click('#follow'); await click('#sound');
      assert.equal(actions.length, 1);
      await shot('home');
      assert(await p.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('/autumn/traveler.png'))));

      if (mobile) {
        await click('#run'); await click('[data-dir=S]'); await idle();
        await click('#run');
      } else {
        await p.keyboard.down('Shift'); await p.keyboard.down('s');
        await p.waitForRequest(req => req.url() === lab.origin + '/act' && actions.length >= 3);
        await p.keyboard.up('s'); await p.keyboard.up('Shift'); await idle();
      }
      const steps = actions.slice(1);
      assert(steps.length >= (mobile ? 1 : 2));
      assert.equal(new Set(steps.map(a => a.ref)).size, steps.length);
      assert.equal(new Set(steps.map(a => a.requestId)).size, steps.length);
      for (const a of steps) assert.deepEqual(a.walk, {direction:'S', run:true});
      await point(473, 483); await p.waitForSelector('#stop');
      assert(!await p.isVisible('#local'));
      assert.deepEqual(actions.at(-1).walk, {x:473, y:483, run:false});
      await point(332, 280); await p.locator('#stop').dispatchEvent('click'); await idle();
      assert.equal(actions.length, steps.length + 3);
      assert(!actions.at(-1).walk);
      if (await p.isVisible('[data-exit=terrace]')) await click('[data-exit=terrace]');
      await p.waitForSelector('[data-exit=beach]');
      await p.waitForSelector('#map[data-ready=pixi]:visible');
      assert.match(await p.textContent('#nearby'), /缪缪/);
      await shot('terrace');
      assert(await p.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('/autumn/traveler-directions.png'))));
      const before = actions.length;
      await ground(); await idle();
      assert.equal(actions.length, before + 1);
      assert(Number.isInteger(actions.at(-1).walk?.x));
      const count = actions.length;
      await p.keyboard.press('b'); await p.waitForSelector('#inventory');
      await p.keyboard.press('w'); await point(332, 280); await p.keyboard.press('Escape');
      await p.keyboard.press('t'); await click('#people button');
      await p.keyboard.type('wasd'); await p.keyboard.press('Escape');
      assert.equal(actions.length, count);
      await click('[data-exit=beach]'); await idle();
      await p.keyboard.press('e'); await p.waitForSelector('#actions button');
      await shot('life'); await click('#actions button');
      await p.waitForFunction(() => document.querySelector('#notice').textContent.includes('找到一枚粉贝壳'));
      await click('#mode'); assert.match(await p.textContent('#summary'), /潮池/);
      await click('#mode'); await p.waitForSelector('#map[data-ready=pixi]');
      const frames = await p.evaluate(() => window.framesSeen);
      assert(frames.some(v => v.walk?.motion?.run && v.transit));
      assert(frames.some(v => v.listeners.some(l => l.look === 'sage')));
      assert.doesNotMatch(JSON.stringify(frames), /"(ref|stop|join|leave|heard|text|bag|actions|summary|requestId)":|wasd/);
      assert.deepEqual(errors, []);
      console.log(width, 'coast / camera / held or touch step / real point + synthetic point / stop / panel guards / forage / projection OK');
    } catch (e) {
      console.error(width, errors, await p.evaluate(() => document.body.innerText));
      throw e;
    } finally { await p.close(); await lab.close(); }
  }
  console.log(out);
} finally { await browser.close(); }
