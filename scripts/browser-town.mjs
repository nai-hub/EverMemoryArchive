// Offline S-DET. The preview owns the temporary archive and synthetic Penguin responses.
import {runR18} from './browser-r18.mjs';
import {orbitPack} from '../test/r16-orbit-fixture.mjs';
import {preview,sourcePreview} from './preview-friends.mjs';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';

const flash = 'deepseek/deepseek-v4-flash', pro = 'deepseek/deepseek-v4-pro';
const cached = join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? (existsSync(cached) ? cached : 'playwright'));
const out = sourcePreview ? mkdtempSync(join(process.env.EMA_TOWN_SHOTS ?? tmpdir(),'town-browser-')) : readFileSync(new URL('../dist/friends-build.txt',import.meta.url),'utf8').trim();
console.log(sourcePreview ? 'S-DET worktree' : 'S-DET packaged',out);
const browser = await chromium.launch({
  executablePath:process.env.CHROME_BIN ?? '/bin/google-chrome',
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-default-apps'],
});
try {
  if (process.env.EMA_R17_ONLY!=='1') await runR18(browser,out);
  for (const width of [1366,390]) {
    const r17 = process.env.EMA_R17_ONLY==='1';
    if (r17 || process.env.EMA_M5_ONLY!=='1' && process.env.EMA_M2_ONLY!=='1') {
      if (r17 || process.env.EMA_M6_ONLY!=='1') await journeyReview(width);
      await personalTimeline(width);
    }
    if (r17) continue;
    if (process.env.EMA_M6_ONLY==='1') { await growthEditEasterEgg(width); continue; }
    await creatorFlow(width);
    if (process.env.EMA_M5_ONLY==='1') continue;
    await worldLibraryFlow(width);
    if (process.env.EMA_M2_ONLY==='1') continue;
    await sceneReceipt(width);
    await windowReceipt(width);
    await growthEditEasterEgg(width);
    const app = await preview({town:true});
    try {
      assert.equal(new URL(app.origin).hostname,'127.0.0.1');
      assert.equal('pair' in app,false);
      const page = await browser.newPage({viewport:{width,height:850},locale:'zh-CN',hasTouch:width < 500,serviceWorkers:'block'});
      try { await exercise(page,app,width); }
      finally { await page.close(); }
    } finally { await app.close(); }
  }
} finally { await browser.close(); }


// EO-04: Settings "成长与记忆" 6-click easter egg unlocks 5-minute memory edit mode,
// edits persist across reload, and expiration closes modal & restores read-only UI.
async function growthEditEasterEgg(width) {
  let turnStep = 0;
  const app = await preview({
    town: true,
    choose(sdk) {
      turnStep++;
      if (turnStep === 1) {
        return sdk.toolCall({ name: 'readRoom', arguments: JSON.stringify({ page: 0 }), toolCallId: 'eo04read1' });
      }
      if (turnStep === 2) {
        return sdk.assistantText('早安！');
      }
      if (turnStep === 3) {
        return sdk.assistantText('记住啦！');
      }
      if (turnStep === 4) {
        return sdk.toolCall({
          name: 'notebook',
          arguments: JSON.stringify({
            operation: 'create',
            kind: 'plans',
            audience: 'owner',
            title: '看灯塔',
            text: '周末去灯塔看海',
            progress: 'todo',
          }),
          toolCallId: 'eo04note1',
        });
      }
      return sdk.assistantText('好的，我记下来啦！');
    },
  });
  try {
    const page = await browser.newPage({ viewport: { width, height: 850 }, locale: 'zh-CN', hasTouch: width < 500, serviceWorkers: 'block' });
    const errors = [];
    let expect403 = false;
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', msg => {
      if (msg.type() !== 'error') return;
      if (expect403 && /status of 403/.test(msg.text())) return;
      errors.push(msg.text());
    });
    try {
      await page.route('**/*', route => route.request().url().startsWith(app.origin + '/') ? route.continue() : route.abort());
      const base = app.origin + '/api/town/';
      const created = await page.request.post(base + 'create', {
        headers: { origin: app.origin },
        data: {
          requestId: crypto.randomUUID(),
          version: 0,
          id: 'star_01',
          name: '星川',
          address: '朋友',
          profile: '喜欢看星星与灯塔。',
          training: '',
          avatar: '',
        },
      });
      assert.equal(created.status(), 200);

      await page.clock.install({ time: Date.now() });
      await page.goto(app.origin + '/ui/town.html');
      await page.waitForSelector('#app:not([inert]) main');

      // Turn 1 & 2 in public room: focus room + extract self_alias cognition "小星"
      await page.click('#contacts .contact:first-child');
      await page.fill('#draft', '@星川 早上好');
      await page.click('#send');
      await page.locator('#messages .message:not(.mine)').filter({ hasText: '早安！' }).waitFor({ timeout: 15000 });
      await page.fill('#draft', '@星川 以后就叫你「小星」吧');
      await page.click('#send');
      await page.locator('#messages .message:not(.mine)').filter({ hasText: '记住啦！' }).waitFor({ timeout: 25000 });
      // Turn 3 in DM room: create plans note "看灯塔"
      if (width < 500) await page.click('#chat-back');
      await page.click('#contacts .contact:nth-child(2)');
      await page.fill('#draft', '帮我记一下看灯塔的计划');
      await page.click('#send');
      await page.locator('#messages .message:not(.mine)').filter({ hasText: '好的，我记下来啦！' }).waitFor({ timeout: 15000 });

      const checkBoxLayout = async label => {
        const res = await page.evaluate(() => {
          const root = document.querySelector('dialog[open]') || document;
          const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
          const controls = [...root.querySelectorAll('button,select,textarea,input:not([type=checkbox])')].filter(visible);
          const overflow = [...root.querySelectorAll('.sheet-body,#settings,#growth-panel,#growth-cognitions,#growth-easter-egg,#growth-item-edit')]
            .filter(el => visible(el) && el.scrollWidth > el.clientWidth + 1)
            .map(el => el.id || el.className);
          return {
            fits: document.documentElement.scrollWidth <= innerWidth && (root === document || root.scrollWidth <= root.clientWidth + 1),
            small: controls.filter(e => e.offsetWidth < 40 || e.offsetHeight < 40).map(e => e.id || e.textContent),
            overflow,
          };
        });
        assert.equal(res.fits, true, `EO-04 ${label} fits at ${width}px`);
        assert.deepEqual(res.overflow, [], `EO-04 ${label} overflow at ${width}px: ${res.overflow.join(',')}`);
        assert.deepEqual(res.small, [], `EO-04 ${label} small controls at ${width}px: ${res.small.join(',')}`);
      };

      const clickGrowthCategory = async times => {
        for (let i = 0; i < times; i++) {
          await page.click('#categories button[aria-controls="growth-panel"]');
        }
      };

      // Open settings -> growth panel
      if (width < 500) await page.click('#chat-back');
      await page.click('nav [data-view=settings]');
      await clickGrowthCategory(5);
      await page.waitForSelector('#growth-cognitions .cog-item');
      assert.equal(await page.isVisible('#growth-easter-egg'), false);
      assert.equal(await page.isVisible('#growth-edit-banner'), false);
      assert.equal(await page.locator('.cog-edit-btn,.growth-edit-btn').count(), 0);

      // Switching category resets click streak, so 5 more clicks still must not open dialog
      await page.click('#categories button[aria-controls="profile-panel"]');
      await clickGrowthCategory(5);
      assert.equal(await page.isVisible('#growth-easter-egg'), false);

      // 6th click triggers confirmation modal
      await clickGrowthCategory(1);
      await page.waitForSelector('#sheet[open] #growth-easter-egg:visible');
      assert.match(await page.textContent('#growth-egg-message'), /每位角色都是独立的人，真的要修改角色的记忆吗？/);
      assert.equal(await page.textContent('#growth-egg-cancel'), '算了');
      assert.equal(await page.textContent('#growth-egg-confirm'), '坚持修改');
      await checkBoxLayout('egg-dialog');
      await page.screenshot({ path: join(out, `town-eo04-egg-${width}.png`) });

      // Cancel keeps read-only mode
      await page.click('#growth-egg-cancel');
      assert.equal(await page.locator('#sheet[open]').count(), 0);
      assert.equal(await page.isVisible('#growth-edit-banner'), false);
      assert.equal(await page.locator('.cog-edit-btn,.growth-edit-btn').count(), 0);

      // Click 6 times again and confirm unlock (verify writing blocks concurrent refresh)
      await clickGrowthCategory(6);
      await page.waitForSelector('#sheet[open] #growth-easter-egg:visible');
      let releaseUnlock, unlockStarted;
      const unlockEntered = new Promise(r => { unlockStarted = r; });
      let stateCallsDuringUnlock = 0;
      const countState = route => { stateCallsDuringUnlock++; return route.continue(); };
      await page.route(base + 'state', countState);
      await page.route(base + 'growth-unlock', async route => {
        unlockStarted();
        await new Promise(r => { releaseUnlock = r; });
        await route.continue();
      }, { times: 1 });
      const unlockRespPromise = page.waitForResponse(r => r.url().endsWith('/api/town/growth-unlock') && r.status() === 200);
      await page.click('#growth-egg-confirm');
      await unlockEntered;
      assert.equal(await page.evaluate(() => document.querySelector('#app').inert), true);
      assert.equal(await page.evaluate(() => document.querySelector('#sheet').inert), true);
      assert.equal(await page.isDisabled('#growth-egg-confirm'), true);
      assert.equal(await page.isDisabled('#growth-egg-cancel'), true);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.clock.runFor(50);
      assert.equal(stateCallsDuringUnlock, 0, 'writing must block refresh() while growth-unlock is in flight');
      await page.unroute(base + 'state', countState);
      releaseUnlock();
      await unlockRespPromise;
      await page.waitForSelector('#growth-edit-banner:visible');
      assert.match(await page.textContent('#growth-edit-banner'), /测试编辑模式已开启 · 剩余 0\d:\d\d，到期后自动关闭并恢复只读/);
      await page.waitForSelector('.cog-edit-btn');
      await page.waitForSelector('.growth-edit-btn');
      await checkBoxLayout('unlocked-panel');
      await page.screenshot({ path: join(out, `town-eo04-unlocked-${width}.png`), fullPage: true });

      // Edit 1 cognition card
      await page.locator('.cog-item', { hasText: '小星' }).locator('.cog-edit-btn').click();
      await page.waitForSelector('#sheet[open] #growth-item-edit:visible');
      await checkBoxLayout('edit-cognition-modal');
      await page.screenshot({ path: join(out, `town-eo04-edit-${width}.png`) });
      await page.fill('#growth-edit-value', '小星河');
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/town/growth-edit') && r.status() === 200),
        page.click('#confirm-growth-edit'),
      ]);
      await page.waitForSelector('#growth-cognitions .cog-item:has-text("小星河")');

      // Edit 1 record (plans note)
      await page.click('[data-tab=plans]');
      await page.waitForSelector('#growth-items .record:has-text("看灯塔") .growth-edit-btn');
      await page.locator('#growth-items .record', { hasText: '看灯塔' }).locator('.growth-edit-btn').click();
      await page.waitForSelector('#sheet[open] #growth-item-edit:visible');
      await checkBoxLayout('edit-note-modal');
      await page.fill('#growth-edit-title', '夜访灯塔');
      await page.selectOption('#growth-edit-progress', 'ongoing');
      await page.fill('#growth-edit-text', '改期到周五晚上看海');
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/town/growth-edit') && r.status() === 200),
        page.click('#confirm-growth-edit'),
      ]);
      await page.waitForSelector('#growth-items .record:has-text("夜访灯塔")');
      assert.match(await page.textContent('#growth-items'), /改期到周五晚上看海/);

      // Verify exchange edit allows replyText > 500 and <= 1024 chars (userText remains 500)
      await page.click('[data-tab=memory]');
      await page.waitForSelector('#growth-items .record:has-text("早安！") .growth-edit-btn');
      await page.locator('#growth-items .record', { hasText: '早安！' }).locator('.growth-edit-btn').click();
      await page.waitForSelector('#sheet[open] #growth-item-edit:visible');
      assert.equal(await page.getAttribute('#growth-edit-user-text', 'maxlength'), '500');
      assert.equal(await page.getAttribute('#growth-edit-reply-text', 'maxlength'), '1024');
      assert.match(await page.textContent('#growth-edit-kind-hint'), /1024/);
      const longReply = '星光回响'.repeat(155);
      assert.equal(longReply.length, 620);
      await page.fill('#growth-edit-reply-text', longReply);
      assert.equal((await page.inputValue('#growth-edit-reply-text')).length, 620);
      const [longEditResp] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/town/growth-edit') && r.status() === 200),
        page.click('#confirm-growth-edit'),
      ]);
      assert.equal(longEditResp.request().postDataJSON().replyText.length, 620);
      await page.waitForSelector('#toast:has-text("记忆内容已更新")');
      assert.equal(await page.locator('#sheet[open]').count(), 0);
      await page.locator('#growth-items .record', { hasText: longReply }).waitFor();
      assert.equal(await page.locator('#growth-items .record', { hasText: '早安！' }).count(), 0);
      await page.click('[data-tab=plans]');
      await page.waitForSelector('#growth-items .record:has-text("夜访灯塔")');

      // Reload and verify persisted edits (and active unlock state from server)
      await page.reload();
      await page.waitForSelector('#app:not([inert]) main');
      await page.click('nav [data-view=settings]');
      await page.click('#categories button[aria-controls="growth-panel"]');
      await page.waitForSelector('#growth-cognitions .cog-item:has-text("小星河")');
      await page.click('[data-tab=memory]');
      await page.locator('#growth-items .record', { hasText: longReply }).waitFor();
      assert.equal(await page.locator('#growth-items .record', { hasText: '早安！' }).count(), 0);
      await page.click('[data-tab=plans]');
      await page.waitForSelector('#growth-items .record:has-text("夜访灯塔")');
      assert.match(await page.textContent('#growth-items'), /改期到周五晚上看海/);

      // Open edit modal then fast-forward 5 minutes -> client auto-expires, closes sheet, restores read-only
      await page.locator('#growth-items .record', { hasText: '夜访灯塔' }).locator('.growth-edit-btn').click();
      await page.waitForSelector('#sheet[open] #growth-item-edit:visible');
      await page.clock.fastForward(301000);
      await page.waitForSelector('#toast:has-text("5 分钟记忆编辑模式已结束")');
      assert.equal(await page.locator('#sheet[open]').count(), 0);
      assert.equal(await page.isVisible('#growth-edit-banner'), false);
      assert.equal(await page.locator('.cog-edit-btn,.growth-edit-btn').count(), 0);
      await page.waitForSelector('#growth-items .record:has-text("夜访灯塔")');
      assert.doesNotMatch(await page.textContent('#growth-panel'), /测试编辑模式已开启/);
      await checkBoxLayout('expired-readonly');

      await page.clock.fastForward(3500);
      // Also verify server-side 403 expiration handling closes edit modal and restores read-only without access-dialog
      await clickGrowthCategory(6);
      await page.waitForSelector('#sheet[open] #growth-easter-egg:visible');
      let releaseStaleState, staleStateStarted;
      const staleStateEntered = new Promise(r => { staleStateStarted = r; });
      await page.route(base + 'state', async route => {
        const res = await route.fetch();
        const json = await res.json();
        staleStateStarted();
        await new Promise(r => { releaseStaleState = r; });
        await route.fulfill({ response: res, json: { ...json, growthEditExpiresAt: 0 } });
      }, { times: 1 });
      const staleStateRespPromise = page.waitForResponse(r => r.url().endsWith('/api/town/state') && r.status() === 200);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await staleStateEntered;
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/town/growth-unlock') && r.status() === 200),
        page.click('#growth-egg-confirm'),
      ]);
      await page.waitForSelector('#growth-edit-banner:visible');
      releaseStaleState();
      await staleStateRespPromise;
      await page.clock.runFor(50);
      assert.equal(await page.isVisible('#growth-edit-banner'), true);
      await page.waitForSelector('#growth-items .record:has-text("夜访灯塔") .growth-edit-btn');
      await page.locator('#growth-items .record', { hasText: '夜访灯塔' }).locator('.growth-edit-btn').click();
      await page.waitForSelector('#sheet[open] #growth-item-edit:visible');
      expect403 = true;
      await page.route(base + 'growth-edit', route => route.fulfill({ status: 403, json: { error: 'FORBIDDEN' } }), { times: 1 });
      await page.route(base + 'state', async route => {
        const res = await route.fetch();
        const json = await res.json();
        await route.fulfill({ response: res, json: { ...json, growthEditExpiresAt: 0 } });
      }, { times: 1 });
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/town/growth-edit') && r.status() === 403),
        page.click('#confirm-growth-edit'),
      ]);
      await page.waitForSelector('#toast:has-text("5 分钟记忆编辑模式已结束")');
      assert.equal(await page.locator('#sheet[open],#access-dialog[open]').count(), 0);
      assert.equal(await page.isVisible('#growth-edit-banner'), false);
      assert.equal(await page.locator('.cog-edit-btn,.growth-edit-btn').count(), 0);

      expect403 = false;

      // Verify syncGrowthEditFromState prefers growthEditServerNow over stale world.watermark.generatedAt
      await page.route(base + 'state', async route => {
        const res = await route.fetch();
        const json = await res.json();
        const baseMs = json.world.watermark.generatedAt;
        await route.fulfill({
          response: res,
          json: {
            ...json,
            growthEditExpiresAt: baseMs + 300_000,
            growthEditServerNow: baseMs + 180_000,
          },
        });
      }, { times: 1 });
      await page.reload();
      await page.waitForSelector('#app:not([inert]) main');
      await page.click('nav [data-view=settings]');
      await page.click('#categories button[aria-controls="growth-panel"]');
      await page.waitForSelector('#growth-edit-banner:visible');
      assert.match(await page.textContent('#growth-edit-banner'), /剩余 0(1:5\d|2:00)/);

      assert.deepEqual(errors, []);
      console.log(`EO-04 growth edit easter egg verified at ${width}px`);
    } finally {
      await page.close();
    }
  } finally {
    await app.close();
  }
}

// Synthetic SDK → gate → world → private history → browser. The injected
// choices are test events. No message inspection or HTTP response overrides.
async function windowReceipt(width) {
  const sizes=[];
  let ref;
  const app=await preview({town:true,choose(sdk,scene,tools){
    sizes.push(tools.length);
    const call=(name,args)=>sdk.toolCall({name,arguments:JSON.stringify(args),toolCallId:'probe'+sizes.length});
    switch(sizes.length) {
      case 1: return call('move',{destinationRef:scene.destinations.find(d=>d.name==='小厨房').destinationRef});
      case 2: return sdk.assistantText('到了。');
      case 3: ref=scene.items.find(o=>o.name==='朝海的窗').itemRef;return call('open',{targetRef:ref});
      case 4: return call('inspect',{targetRef:ref});
      default: return call('observe',{});
    }
  }});
  try {
    const page=await browser.newPage({viewport:{width,height:850},locale:'zh-CN',hasTouch:width<500,serviceWorkers:'block'});
    try {
      await page.route('**/*',route=>route.request().url().startsWith(app.origin+'/')?route.continue():route.abort());
      const base=app.origin+'/api/town/';
      const created=await page.request.post(base+'create',{headers:{origin:app.origin},data:{requestId:crypto.randomUUID(),
        version:0,id:'leaf',name:'小叶',address:'朋友',profile:'喜欢在海边散步。',training:'',avatar:''}});
      assert.equal(created.status(),200);
      await page.goto(app.origin+'/ui/town.html');
      if (width < 500) await page.click('#contacts .contact:nth-child(2)');
      const send=async text=>{await page.fill('#draft',text);await page.click('#send');};
      await send('你想去厨房吗？');
      await page.locator('#messages .message:not(.mine)').filter({hasText:'到了。'}).waitFor();
      await send('能开一下窗吗？');
      const visible=page.locator('#messages .action-state').filter({hasText:'朝海的窗已打开'});
      await visible.waitFor();
      const openChatLayer2=async()=>{
        await page.waitForSelector('#app:not([inert]) main');
        if (width < 500 && await page.isVisible('#contacts .contact:nth-child(2)')) {
          await page.click('#contacts .contact:nth-child(2)');
        }
      };
      const verify=async()=>{
        await openChatLayer2();
        await visible.waitFor();
        const mineText = await page.locator('#messages .mine').last().textContent();
        assert.match(mineText,/回复失败朝海的窗已打开/);
        assert.doesNotMatch(mineText,/已读 · 回复失败/);
        assert.match(await page.locator('#messages .mine .thread-receipt').last().textContent(),/已送达 · 已读：小叶/);
        assert.equal(await page.locator('#messages .message:not(.mine)').count(),1);
        assert.equal(await visible.count(),1);
        assert.deepEqual(sizes.slice(2),[27,27,27,27,27,27,27,27,27,27,27,27,0]);
      };
      await verify();
      await page.screenshot({path:join(out,`town-window-${width}.png`)});
      await page.reload();await verify();
      const state=await (await page.request.get(base+'state')).json();
      assert.equal(state.world.items.find(o=>o.name==='朝海的窗').opened,true);
      console.log(`M1 window receipt verified at ${width}px`);
    } finally {await page.close();}
  } finally {await app.close();}
}

// Explicitly grant the scene catalog to a fresh synthetic role only. The UI
// reads the resulting projection, never a scripted activity or timer.
async function sceneReceipt(width) {
  let step = 0;
  const app = await preview({town:true,sceneTools:true,choose(sdk,scene,tools,last) {
    const call = (name,args) => sdk.toolCall({name,arguments:JSON.stringify(args),toolCallId:'scene'+step});
    switch (++step) {
      case 1: return call('move',{destinationRef:scene.destinations.find(d => d.name === '海景露台').destinationRef});
      case 2: return sdk.assistantText('到了。');
      case 3: return call('observe',{});
      case 4: {
        const seat = JSON.parse(last.payload.output).facilities.find(f => f.name === '露台长椅');
        return call('use',{targetRef:seat.facilityRef,affordanceRef:seat.affordanceRef,inputRefs:[]});
      }
      case 5: return call('observe',{});
      case 6: return call('focus',{targetRef:JSON.parse(last.payload.output).sights[0].sightRef,duration:300});
      default: return sdk.assistantText('嗯。');
    }
  }});
  try {
    const page = await browser.newPage({viewport:{width,height:850},locale:'zh-CN',hasTouch:width<500,serviceWorkers:'block'});
    try {
      await page.route('**/*',route => route.request().url().startsWith(app.origin+'/') ? route.continue() : route.abort());
      const base = app.origin+'/api/town/';
      const created = await page.request.post(base+'create',{headers:{origin:app.origin},data:{requestId:crypto.randomUUID(),
        version:0,id:'sea',name:'小海',address:'朋友',profile:'喜欢在海边散步。',training:'',avatar:''}});
      assert.equal(created.status(),200);
      await page.goto(app.origin+'/ui/town.html');
      if (width < 500) await page.click('#contacts .contact:nth-child(2)');
      await page.fill('#draft','下午好。');
      await page.click('#send');
      // Only a fresh turn at the terrace may gain the seat's use capability.
      await page.locator('#messages .bubble').filter({hasText:'到了。'}).waitFor({timeout:15000});
      await page.fill('#draft','那边怎么样？');
      await page.click('#send');
      await page.locator('#messages .action-state').filter({hasText:'专注观察已受理'}).waitFor({timeout:15000});
      assert.equal(step,7);
      if (width === 390) {
        await page.click('#thread-more');
        assert.match(await page.textContent('#info-location-text'),/海景露台.*观察海面/);
        await page.locator('#info-world').press('Enter');
      } else {
        assert.match(await page.textContent('#glance'),/海景露台.*观察海面/);
        await page.locator('#to-world').press('Enter');
      }
      assert.equal(await page.evaluate(() => document.activeElement.id),'detail');
      const ecoText = await page.textContent('#world-eco');
      assert.match(ecoText,/时段 · (?:清晨|上午|中午|下午|傍晚|夜晚|深夜)/);
      assert.match(ecoText,/有光照地点 \d+\/\d+/);
      assert.match(ecoText,/活跃在场 1 人/);
      assert.match(ecoText,/可用设施 \d+ 处/);
      for (const id of ['.marker[aria-pressed=true]','#entities','#detail']) {
        assert.match(await page.textContent(id),/观察海面 · 露台长椅/);
        assert.doesNotMatch(await page.textContent(id),/已完成|focusing|factRef/);
      }
      assert.match(await page.textContent('#detail .activity-progress'),/已记录 0\/300 秒.*开始.*预计.*结束/);
      for (const id of ['#entities','#detail']) assert.match(await page.textContent(id),/露台长椅.*已占用 1\/1.*占用：小海/);
      await page.screenshot({path:join(out,`town-focus-${width}.png`),fullPage:true});
      const state = await (await page.request.get(base+'state')).json();
      assert.equal(state.world.actors[0].activity,'focus');
      assert.equal(state.world.watermark.complete,true);
      assert.equal(step,7,'viewing did not invoke the SDK again');
      console.log(`M3 focus and occupied seat verified at ${width}px`);
    } finally { await page.close(); }
  } finally { await app.close(); }
}

async function exercise(page,{origin},width) {
  const base = `${origin}/api/town/`, errors = [], requests = [], external = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message));
  // Inspect only credential mode and header names supplied by the page.
  await page.addInitScript(() => {
    const fetch = window.fetch;
    window.townFetches = [];
    window.fetch = (url, init) => {
      window.townFetches.push({credentials:init?.credentials, headers:[...new Headers(init?.headers).keys()]});
      return fetch(url,init);
    };
  });
  page.on('request', req => {
    if (req.url().startsWith(base)) requests.push({path:req.url().slice(base.length), method:req.method(),
      custom:Object.keys(req.headers()).some(key => /^(authorization|x-)/i.test(key)),
      body:req.method() === 'POST' ? req.postDataJSON() : null});
  });
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin+'/')) return route.continue();
    external.push(new URL(url).origin);
    return route.abort();
  });
  await page.route(`${origin}/workbench-ui.css`, route =>
    route.fulfill({status:200, contentType:'text/css', body:'body { padding: 16px; }'}));
  const click = selector => page.click(selector);
  const fill = (id,value) => page.fill('#'+id,value);
  const select = (id,value) => page.selectOption('#'+id,value);
  const tab = async id => { if (width === 390 && id !== 'chat' && await page.isVisible('#chat-back')) await click('#chat-back'); await click(`[data-view="${id}"]`); };
  const category = id => click(`#categories [aria-controls="${id}-panel"]`);
  const bodies = path => requests.filter(r => r.path === path).map(r => r.body);
  const writes = () => requests.filter(r => r.method === 'POST' && !['feed','history','external','export','growth','qr','ledger','receipt','book-pages'].includes(r.path));
  const response = path => page.waitForResponse(r => r.url() === base+path);
  async function command(selector,path,fields) {
    const count = bodies(path).length;
    const [r] = await Promise.all([response(path),click(selector)]);
    const result = await r.json();
    assert.equal(r.status(),200,`${path} ${r.status()} ${result.error || ''}`);
    await page.waitForSelector('#app:not([inert])',{state:'attached'});
    assert.equal(bodies(path).length,count+1);
    const b = bodies(path).at(-1);
    assert.deepEqual(Object.keys(b).sort(),['version','requestId',...fields].sort());
    assert.ok(Number.isSafeInteger(b.version));
    assert.match(b.requestId,/^[a-f0-9-]{36}$/);
    return {b,result};
  }
  // The workbench lives inside an iframe. Full-page captures hide overflow and
  // Playwright clicks may scroll obscured controls into view before acting.
  async function checkChatViewport(room) {
    const initial = page.viewportSize();
    const sizes = width === 1366 ? [[1366,850],[1280,580],[1024,480],[871,512],[800,600]] :
      [[390,850],[375,667],[320,568],[320,320],[375,320],[768,420],[667,375]];
    try {
      for (const [w,h] of sizes) {
        await page.setViewportSize({width:w,height:h});
        const issues = await page.evaluate(() => {
          const root = document.documentElement, errors = [];
          if (root.scrollHeight > innerHeight || root.scrollWidth > innerWidth || scrollY || scrollX) errors.push('document');
          for (const box of document.querySelectorAll('main,#conversation')) {
            if (box.scrollHeight > box.clientHeight + 1) errors.push(box.id || 'main');
          }
          const mobileLayer2 = innerWidth <= 459 || (innerWidth <= 760 && innerHeight >= 501);
          const selectors = mobileLayer2
            ? ['#chat-back','#thread-more','#draft','#send','#scroll']
            : ['nav [data-view=chat]','#draft','#send','#scroll'];
          if (mobileLayer2) {
            if (getComputedStyle(document.querySelector('nav')).display !== 'none') errors.push('nav-visible');
            const titleBox = document.querySelector('#room-title').getBoundingClientRect();
            if (titleBox.top < 0 || titleBox.bottom > innerHeight || titleBox.left < 0 || titleBox.right > innerWidth || titleBox.width < 20) errors.push('#room-title');
          }
          for (const selector of selectors) {
            const el = document.querySelector(selector), box = el.getBoundingClientRect();
            if (box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth || box.height < 32 ||
              !el.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2))) errors.push(selector);
          }
          return errors;
        });
        assert.deepEqual(issues,[],`${room} ${w}×${h}: ${issues.join(', ')}`);
      }
      console.log(`${room} viewport verified`,sizes.map(s=>s.join('x')).join(' '));
    } finally { await page.setViewportSize(initial); }
  }
  async function screenshot(name) {
    const layout = await page.evaluate(async () => {
      const root = document.querySelector('#crop[open]') || document.querySelector('dialog[open]') || document;
      const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
      const controls = [...root.querySelectorAll('button,select,textarea,input:not([type=checkbox])')].filter(visible);
      await document.fonts.ready;
      await Promise.all([...document.images].filter(visible).map(i => i.decode()));
      // WCAG relative luminance using the browser's resolved text and backing colors.
      function light(color) {
        const [r,g,b] = color.match(/[\d.]+/g).map(v => v/255).map(c => c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
        return 0.2126*r + 0.7152*g + 0.0722*b;
      }
      let minimum = 21, checked = 0;
      const weak = [];
      function contrast(el,pseudo = null) {
        const style = getComputedStyle(el,pseudo);
        const color = style.webkitTextFillColor || style.color;
        const id = el.id || el.className || el.localName;
        let background;
        for (let parent=el; parent; parent=parent.parentElement) {
          const css = getComputedStyle(parent);
          if (css.opacity !== '1' || css.backgroundImage !== 'none') break;
          if (css.backgroundColor.startsWith('rgb(')) { background = css.backgroundColor; break; }
        }
        if (!background || style.opacity !== '1' || !color.startsWith('rgb(')) {
          weak.push({id,pseudo,color,background,reason:'unresolved or translucent'});
          return;
        }
        const fg = light(color), bg = light(background);
        const ratio = (Math.max(fg,bg)+0.05)/(Math.min(fg,bg)+0.05);
        checked++;
        minimum = Math.min(minimum,ratio);
        if (ratio < 4.5) weak.push({id,pseudo,color,background,ratio});
      }
      for (const el of root.querySelectorAll('*')) {
        if (!visible(el) || el.matches('option')) continue;
        if (el.matches('select,textarea,input:not([type=checkbox],[type=range])') ||
            [...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) contrast(el);
        if (el.placeholder) contrast(el,'::placeholder');
        if (el.matches('select')) for (const option of el.options) contrast(option);
      }
      const overflow = [...root.querySelectorAll('.sheet-body,#settings,#limits,#cost-observer,#cost-summary,#ledger-panel,#ledger-query,#growth-panel,#growth-cognitions,#channels,.role-bar,.models,#card-list,.bubble,.feedback,.thread-head,#mobile-world,#audience,.thread-status,.thread-receipt,#entities,#detail,#build-preview,#build-recovery,#kitchen-supply,#restock-result,.save-row,.setting-menu,.mention-picker,#world-eco,#plans,#template-fields,#construction,#book-revise,#place-connect,#sight-config,#place-extra-neighbors,#place-sight-field,#panel-sight-field,.world-head-actions,.place-meta-row,#build-modes,#fixture-grid,#standard-ingredient-field,#book-pages-list,#revise-pages-list,#consumable-kinds,#sheltered-options,#bulletin-form,#bulletin-erase-confirm,#remove-entity-confirm,.bulletin-list,.bulletin-card,.container-books')]
        .filter(el => visible(el) && el.scrollWidth > el.clientWidth+1).map(el => el.id || el.className);
      return {
        fits:document.documentElement.scrollWidth <= innerWidth && (root === document || root.scrollWidth <= root.clientWidth+1),
        small:controls.filter(e => e.offsetWidth < 40 || e.offsetHeight < 40).map(e => e.id || e.textContent),
        overflow,weak,minimum,checked,
      };
    });
    assert.equal(layout.fits,true,`${name} overflows at ${width}`);
    assert.deepEqual(layout.overflow,[],`${name} ${width} overflow ${layout.overflow.join(',')}`);
    assert.deepEqual(layout.small,[],`small controls at ${name} ${width} ${layout.small.join(',')}`);
    assert.ok(layout.checked > 0);
    assert.deepEqual(layout.weak,[],`${name} ${width} contrast ${JSON.stringify(layout.weak.slice(0,6))}`);
    console.log(`${name} ${width}px · ${layout.checked} text checks · minimum ${layout.minimum.toFixed(2)}:1`);
    await page.screenshot({path:join(out,`town-${name}-${width}.png`),fullPage:true});
  }
  async function entered() {
    await page.waitForSelector('#app:not([inert]) main');
    assert.equal(await page.locator('#access-dialog[open],input[type=password],#pair-code,#logout,#refresh,#person,#mention').count(),0);
    assert.doesNotMatch(await page.textContent('body'),/配对/);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length),0);
    assert.equal(page.url(),origin+'/ui/town.html');
    assert.ok(await page.locator('link[data-workbench-base]').count() > 0);
    const sync = await page.textContent('#sync');
    assert.match(sync, /版本 0\.6\.21(?!\.\d)/);
    assert.doesNotMatch(sync, /版本 \d+(?:\s|·|$)/);
  }
  async function checkHostDefense() {
    const padding = await page.evaluate(async () => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/workbench-ui.css';
      await new Promise((resolve, reject) => {
        link.onload = resolve;
        link.onerror = () => reject(new Error('workbench-ui.css failed to load'));
        document.head.prepend(link);
      });
      try {
        const style = getComputedStyle(document.body);
        return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
      } finally {
        link.remove();
      }
    });
    assert.deepEqual(padding, ['0px', '0px', '0px', '0px']);
    const initial = page.viewportSize();
    const sizes = width === 1366 ? [[1366,850],[800,600]] : [[390,850],[320,568]];
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '20px';
      document.documentElement.style.colorScheme = 'light';
    });
    try {
      for (const [w,h] of sizes) {
        await page.setViewportSize({width:w,height:h});
        for (const view of ['chat', 'world', 'feed', 'settings']) {
          await tab(view);
          const overflow = await page.evaluate(() => {
            const root = document.documentElement;
            return {
              scrollHeight:root.scrollHeight, innerHeight,
              scrollWidth:root.scrollWidth, innerWidth,
              scrollY, scrollX,
            };
          });
          assert.ok(
            overflow.scrollHeight <= overflow.innerHeight &&
            overflow.scrollWidth <= overflow.innerWidth &&
            overflow.scrollY === 0 && overflow.scrollX === 0,
            `host style overflow in ${view} ${w}×${h}: ${JSON.stringify(overflow)}`
          );
        }
      }
      console.log(`host style defense verified at ${width}px`);
    } finally {
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '';
        document.documentElement.style.colorScheme = '';
      });
      await page.setViewportSize(initial);
      await tab('chat');
    }
  }
  async function checkFetches() {
    const calls = await page.evaluate(() => window.townFetches);
    assert.ok(calls.length > 0);
    for (const call of calls) {
      assert.equal(call.credentials,'same-origin');
      assert.ok(call.headers.every(name => name === 'content-type'));
    }
  }
  async function refresh() {
    await Promise.all([response('state'),page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))]);
    await page.waitForSelector('#app:not([inert])',{state:'attached'});
  }
  async function clickAddPerson() {
    if (width === 390 && await page.isVisible('#chat')) {
      if (await page.isVisible('#chat-back')) await click('#chat-back');
      await click('#invite');
    } else await click('#add');
  }
  async function openThreadOnMobile(selector = '#contacts .contact:nth-child(2)') {
    if (width === 390 && await page.isVisible('#contacts')) {
      await click(selector);
    }
  }
  async function selectPerson(id) {
    if (await page.isVisible('#world')) {
      await select('world-person', id);
      return;
    }
    if (await page.isVisible('#settings')) {
      await click(`#role-list button:has(small:text-is("${id}"))`);
      return;
    }
    if (width === 390 && await page.isVisible('#chat-back')) await click('#chat-back');
    await click(`#contacts .contact:has(small:text-is("私聊 · ${id}"))`);
  }
  await page.goto(origin+'/ui/town.html');
  await entered();
  assert.deepEqual(requests.map(r => [r.method,r.path]),[['GET','worlds'],['GET','state']]);
  await checkFetches();
  await page.reload();
  await entered();
  assert.deepEqual(requests.map(r => [r.method,r.path]),[['GET','worlds'],['GET','state'],['GET','worlds'],['GET','state']]);
  await screenshot('welcome');
  await click('#first');
  const chooseCard = id => click(`#card-list [data-card="${id}"]`);
  const templates = await page.locator('.card-tile').evaluateAll(tiles => tiles.map(tile => tile.dataset.card));
  assert.deepEqual(templates.slice(0,3),['atori','sakana','aoi_rei']);
  await screenshot('cards');
  for (const id of templates.slice(0,3)) {
    await chooseCard(id);
    const active = page.locator('.card-tile[aria-pressed=true]');
    assert.equal(await page.inputValue('#identifier'),id);
    assert.equal(await page.inputValue('#name'),await active.locator('strong').textContent());
    assert.ok(await page.inputValue('#address'));
    assert.ok(await page.inputValue('#profile'));
    assert.match(await active.locator('small').textContent(),/^(内置|Penguin 插件)$/);
    assert.equal(await page.getAttribute('#portrait img','src'),await active.locator('img').getAttribute('src'));
  }
  await fill('identifier','lin_01');
  await chooseCard('atori');
  assert.equal(await page.inputValue('#identifier'),'lin_01');
  await click('#remove-photo');
  assert.ok(await page.inputValue('#profile'));
  await fill('name','林溪');
  await fill('address','小舟');
  const png = await page.evaluate(() => {
    const c=document.createElement('canvas'); c.width=160; c.height=120;
    const ctx=c.getContext('2d'); ctx.fillStyle='#ffbc84';ctx.fillRect(0,0,160,120);
    ctx.fillStyle='#38564f';ctx.fillRect(35,28,65,32);
    return c.toDataURL('image/png').split(',')[1];
  });
  const photo = () => page.setInputFiles('#photo-file',{name:'portrait.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await photo();
  await page.waitForSelector('#crop[open]');
  await screenshot('crop');
  await click('#cancel-crop');
  assert.equal(await page.locator('#portrait img').count(),0);
  await photo();
  await click('#rotate'); await click('#flip'); await click('#vertical');
  await page.focus('#zoom'); await page.keyboard.press('ArrowRight');
  await page.focus('#canvas'); await page.keyboard.press('ArrowDown');
  await click('#apply-crop');
  await page.waitForSelector('#portrait img');
  await click('#training summary');
  const samples='今天天气真好呀！\n你喜欢听海吗？\n我们一起去看看。\n谢谢你啦。\n我在这里。';
  await page.setInputFiles('#text-file',{name:'lines.txt',mimeType:'text/plain',buffer:Buffer.from(samples)});
  await page.waitForFunction(value => document.querySelector('#corpus').value===value,samples);
  await command('#train','train',['id','corpus']);
  assert.equal(await page.isEditable('#identifier'),false);
  assert.equal((await command('#cancel-training','train',['id','corpus'])).b.corpus,'');
  await fill('corpus',JSON.stringify(samples.split('\n')));
  const trained = await command('#train','train',['id','corpus']);
  assert.ok(trained.result.training);
  assert.equal(await page.textContent('#preview'),trained.result.preview);
  await screenshot('training');
  const creation = ['id','name','address','profile','avatar','training'];
  const first = await command('#save-person','create',[...creation,'templateRef']);
  assert.equal(first.b.training,trained.result.training);
  assert.match(first.b.avatar,/^data:image\/png;base64,/);
  assert.equal(Buffer.from(first.b.avatar.split(',')[1],'base64').readUInt32BE(16),128);
  const session = first.result.people[0].session;
  const greeting = '你好，<b>海边</b>今天有风吗？';
  await fill('draft',greeting);
  const message = await command('#send','message',['room','text','mentions']);
  assert.equal(message.b.room,session); assert.deepEqual(message.b.mentions,[]);
  await page.waitForSelector('#messages .message:not(.mine) .bubble:text-is("收到啦。")');
  assert.equal(await page.locator('#messages b').count(),0);
  // S-DET preview routes, temporary town and synthetic SDK text. No projection mocks here.
  assert.equal(await page.locator('#messages .mine .feedback,#messages .action-state,#messages .message:not(.mine) .feedback').count(),0);
  assert.match(await page.textContent('#messages .mine .thread-receipt'),/^已送达 · 已读：林溪$/);
  if (width === 390) {
    assert.equal(await page.isVisible('#chat-hint'),false);
    assert.equal(await page.isVisible('#chat-back'),true);
    assert.equal(await page.isVisible('#thread-more'),true);
    assert.equal(await page.isVisible('nav'),false);
    assert.match(await page.textContent('#room-title'),/^林溪 · 单聊$/);
    await click('#chat-back');
    assert.equal(await page.isVisible('#conversation'),false);
    assert.equal(await page.isVisible('#contacts'),true);
    assert.equal(await page.isVisible('.contacts .landscape'),true);
    assert.equal(await page.isVisible('nav'),true);
    await screenshot('chat-layer1');
    await click('#contacts .contact:nth-child(2)');
    assert.equal(await page.isVisible('#conversation'),true);
    assert.equal(await page.isVisible('nav'),false);
  } else {
    assert.match(await page.textContent('#audience'),/其他角色不可见.*获准成员共享小镇账号/);
    assert.match(await page.textContent('#chat-hint'),/私聊上下文将发送给 Penguin/);
  }
  await checkChatViewport('private');
  await screenshot('chat');
  const jump = width === 390 ? '#info-world' : '#to-world';
  const summary = width === 390 ? '#info-location-text' : '#glance';
  const initialActor = message.result.world.actors.find(a => a.id === first.b.id);
  const initialPlace = message.result.world.places.find(p => p.id === initialActor?.placeId);
  if (width === 390) await click('#thread-more');
  if (initialPlace) {
    assert.ok((await page.textContent(summary)).includes(initialPlace.name));
    if (width === 390) {
      assert.match(await page.textContent('#info-model'),/私聊上下文将发送给 Penguin/);
      assert.match(await page.textContent('#info-audience'),/其他角色不可见.*获准成员共享小镇账号/);
    }
    await click(jump);
    assert.equal(await page.textContent('#detail h2'),initialPlace.name);
    await tab('chat');
  } else {
    assert.ok(await page.isDisabled(jump));
    if (width === 390) await click('#close');
  }

  await clickAddPerson();
  await fill('identifier','yu_02');
  const card = {name:'小羽',profile:'喜欢在树荫下读书。',history:'不应导入的字段'};
  await page.setInputFiles('#card-file',{name:'card.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(card))});
  await page.waitForFunction(() => document.querySelector('#profile').value==='喜欢在树荫下读书。');
  await fill('address','舟舟');
  const second = await command('#save-person','create',creation);
  assert.equal(second.b.training,''); assert.equal(second.b.avatar,'');
  assert.equal(second.result.people.length,2);
  assert.equal(await page.locator('#messages .bubble').count(),0);
  await fill('draft','第二位朋友的草稿');
  await selectPerson('lin_01');
  assert.equal(await page.inputValue('#draft'),'');
  await fill('draft','第一位朋友的草稿');
  if (width === 390) await click('#chat-back');
  await click('#contacts .contact:first-child');
  assert.match(await page.textContent('#public-tools'),/普通发言将进入大家收件箱等待各自有空查看.*@点名 会向对方发送优先提醒.*不强迫立即回复/);
  assert.equal(await page.inputValue('#draft'),'');
  // Test '@' above-composer multi-mention picker (keyboard + click + Escape + draft preservation)
  await page.focus('#draft');
  await page.keyboard.type('@');
  await page.waitForSelector('#mention-picker:visible');
  assert.equal(await page.locator('#mention-picker .mention-option').count(), 2);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  assert.equal(await page.isVisible('#mention-picker'), false);
  assert.equal(await page.inputValue('#draft'), '@林溪 ');
  await page.keyboard.type('@yu');
  await page.waitForSelector('#mention-picker [data-id="yu_02"]');
  await click('#mention-picker [data-id="yu_02"]');
  await page.keyboard.type('这里的傍晚真美。');
  assert.equal(await page.inputValue('#draft'), '@林溪 @小羽 这里的傍晚真美。');
  await selectPerson('yu_02');
  assert.equal(await page.inputValue('#draft'),'第二位朋友的草稿');
  if (width === 390) await click('#chat-back');
  await click('#contacts .contact:first-child');
  assert.equal(await page.inputValue('#draft'), '@林溪 @小羽 这里的傍晚真美。');
  const shared = await command('#send','message',['room','text','mentions']);
  assert.equal(shared.b.room,'public');
  assert.deepEqual(shared.b.mentions,['lin_01','yu_02']);
  assert.equal((await page.textContent('#messages')).includes(greeting),false);
  assert.equal(await page.locator('#messages .attention').count(),0);
  assert.deepEqual(await page.locator('#messages .mine').last().locator('.bubble strong').allTextContents(), ['@林溪', '@小羽']);
  assert.match(await page.locator('#messages .mine .thread-receipt').last().textContent(), /^已送达 · (?:已读：|暂未翻阅)/);
  await fill('draft','给所有人问好');
  assert.deepEqual((await command('#send','message',['room','text','mentions'])).b.mentions,[]);
  await checkChatViewport('public');
  await screenshot('public');
  await selectPerson('lin_01');
  assert.equal(await page.inputValue('#draft'),'第一位朋友的草稿');
  assert.ok(await page.isDisabled('#send'));
  await fill('draft','');
  if (width === 390) { await click('#thread-more'); await click('#info-review'); }
  else await click('#review');
  await page.waitForSelector('#history .bubble');
  await command('#new-session','session',['id']);
  assert.equal(await page.locator('#messages .bubble').count(),0);
  if (width === 390) { await click('#thread-more'); await click('#info-review'); }
  else await click('#review');
  await select('sessions',session);
  await page.waitForSelector('#history .bubble');
  assert.ok((await page.textContent('#history')).includes(greeting));
  assert.deepEqual(bodies('history').at(-1),{room:session,before:0});
  assert.equal(await page.locator('#history .mine .feedback').count(),0);
  assert.match(await page.textContent('#history .mine .thread-receipt'),/^已送达 · 已读：林溪$/);
  await screenshot('archive');
  await click('#close');

  await tab('world');
  await page.waitForSelector('.marker');
  await click('#list-tab');
  await click('#entities button:has-text("小厨房")');
  const kitchen = page.locator('#entities .entity').filter({hasText:'小厨房'});
  for (const selector of [kitchen,page.locator('#detail')]) {
    const visible = await selector.textContent();
    for (const name of ['朝海的窗','木柜','蓝杯','玻璃水壶','白杯','蟹肉饭团']) assert.ok(visible.includes(name),name);
    assert.match(visible,/木柜.*已关闭 · 已存 1\/4 · 内含：蓝杯/);
    assert.match(visible,/水量 2\/4 份/); assert.match(visible,/水量 0\/1 份/);
  }
  await click('#entities button:has-text("海边小屋 · 书房")');
  const study = page.locator('#entities .entity').filter({hasText:'海边小屋 · 书房'});
  for (const selector of [study,page.locator('#detail')]) {
    const visible = await selector.textContent();
    assert.match(visible,/公共书架.*已放 0\/8 · 暂无物品/);
    assert.match(visible,/临窗书桌.*已占用 0\/1/);
  }
  await click('#entities button:has-text("灯塔广场")');
  const square = page.locator('#entities .entity').filter({hasText:'灯塔广场'});
  for (const selector of [square,page.locator('#detail')]) {
    const visible = await selector.textContent();
    assert.match(visible,/灯塔公告留言板.*留言 0\/16/);
  }
  await screenshot('entities');
  await click('#map-tab');
  if (await page.isEnabled('#follow')) await page.check('#follow');
  // A full kitchen must produce a real no-op receipt. Its lost response can
  // only be recovered by a read with the original key, never a second POST.
  assert.match(await page.textContent('#kitchen-stock'),/食物 72 份.*饮水 96 份/);
  // Inspect the tab before the intercepted command can reach the server.
  const recoveryKey = 'ema.town.world-receipt.v1';
  const stored = () => page.evaluate(key => {
    if (localStorage.length || sessionStorage.length !== 1) return null;
    return JSON.parse(sessionStorage.getItem(key));
  },recoveryKey);
  async function checkStored(saved,kind,{requestId,version},scope) {
    assert.match(scope,/^[a-f0-9]{64}$/);
    assert.match(saved.digest,/^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(saved.timestamp) && Math.abs(Date.now()-saved.timestamp) < 60000);
    assert.deepEqual(saved,{kind,requestId,version,scope,digest:saved.digest,timestamp:saved.timestamp});
    assert.deepEqual(await stored(),saved);
  }
  const receiptStart = bodies('receipt').length;
  let full, storedRestock;
  await page.route(base+'restock',async route => {
    storedRestock = await stored();
    const r = await route.fetch();
    assert.equal(r.status(),200);
    full = await r.json();
    await route.abort();
  },{times:1});
  await page.route(base+'receipt',async route => {
    const r = await route.fetch();
    await route.fulfill({response:r,json:{...await r.json(),committedVersion:bodies('restock')[0].version-1}});
  },{times:1});
  const restockLost = page.waitForEvent('requestfailed',r => r.url() === base+'restock');
  await page.locator('#restock').evaluate(button => {
    button.click();
    if (!button.disabled) throw Error('restock did not lock synchronously');
    button.click();
  });
  await restockLost;
  await page.reload();
  await page.waitForSelector('#sheet-error:has-text("不符")');
  await page.waitForSelector('#check-build:enabled');
  assert.deepEqual(full.restocked,{food:0,water:0});
  const [request] = bodies('restock');
  assert.deepEqual(Object.keys(request).sort(),['requestId','version']);
  assert.match(await page.textContent('#build-recovery'),/补给结果未知/);
  await checkStored(storedRestock,'restock',request,full.recoveryScope);
  assert.deepEqual(bodies('receipt').slice(receiptStart),[{requestId:request.requestId}]);
  await click('#close'); await click('#restock');
  await click('#check-build'); await page.waitForSelector('#sheet',{state:'hidden'});
  assert.deepEqual(bodies('receipt').slice(receiptStart),Array(2).fill({requestId:request.requestId}));
  assert.equal(bodies('restock').length,1);
  assert.equal(await page.textContent('#receipt'),`回执 ${full.receiptId}`);
  assert.match(await page.textContent('#restock-result'),/足量.*未新增/);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length),0);
  await screenshot('restock-full');
  const previousLookups = bodies('receipt').length;
  // Isolated projection: show the receipt deltas, not a guess from the floor.
  await page.route(base+'restock',async route => {
    const state = await (await page.request.get(base+'state')).json();
    state.version++; state.world.watermark.version = state.version;
    await route.fulfill({json:{...state,receiptId:'synthetic-restock',restocked:{food:3,water:1}}});
  },{times:1});
  await command('#restock','restock',[]);
  assert.match(await page.textContent('#restock-result'),/新增.*食物 3 份.*饮水 1 份/);
  await screenshot('restock-delta');
  await page.reload(); await entered(); await tab('world');
  if (await page.isEnabled('#follow')) await page.check('#follow');
  console.log(`restock receipt, no-op and synthetic delta verified at ${width}px`);
  const buildKeys = ['name','placeId','kind','texture'];
  // 14-M1-D: 4-category build panel (#mode-book, #mode-fixture, #mode-consumable, #mode-place)
  await click('#build');
  assert.equal(await page.getAttribute('#mode-book','aria-selected'),'true');
  await click('#mode-place');
  await click('#place-presets button:first-of-type');
  assert.equal(await page.getAttribute('#shelter-indoor','aria-checked'),'true');
  await fill('building-name','山海图书馆');
  await page.check('#texture');
  await screenshot('build');
  const library = await command('#confirm-build','build',[...buildKeys,'region','regionId','sheltered']);
  assert.equal(library.b.texture,true);
  assert.equal(library.b.sheltered,true);
  assert.equal(library.b.regionId,'town');
  const location = library.result.world.places.find(p => p.name==='山海图书馆');
  assert.ok(location?.neighbors.includes(library.b.placeId));
  assert.equal(location?.sheltered,true);
  assert.equal(location?.regionId,'town');

  // Build outdoor place (sheltered: false) via 海边公园 preset & house (sheltered: true)
  // Verify coastal preset automatically falls back to 'town' when connected only to non-coastal 山海图书馆.
  await click('#build');
  await click('#mode-place');
  await click('#place-presets button:nth-of-type(3)');
  assert.equal(await page.getAttribute('#shelter-outdoor','aria-checked'),'true');
  await select('target',location.id);
  assert.equal(await page.locator('#region-id option[value="coastal"]').evaluate(o => o.disabled),true);
  assert.equal(await page.inputValue('#region-id'),'town');
  assert.match(await page.textContent('#region-id-hint'),/需先连接至少一处沿海地点才可设为沿海带/);
  await fill('building-name','南坡');
  const outdoorPlace = await command('#confirm-build','build',[...buildKeys,'region','regionId','sheltered']);
  assert.equal(outdoorPlace.b.kind,'place');
  assert.equal(outdoorPlace.b.sheltered,false);
  assert.equal(outdoorPlace.b.regionId,'town');

  await click('#build');
  await click('#mode-place');
  await select('place-kind','house');
  assert.equal(await page.getAttribute('#shelter-indoor','aria-checked'),'true');
  await select('target',location.id);
  await fill('building-name','木屋');
  const woodHouse = await command('#confirm-build','build',[...buildKeys,'regionId','sheltered']);
  assert.equal(woodHouse.b.kind,'house');
  assert.equal(woodHouse.b.sheltered,true);
  assert.equal(woodHouse.b.regionId,'town');

  // Verify sheltered badges in #detail and #entities
  await click('.marker:has-text("山海图书馆")');
  assert.match(await page.textContent('#detail'),/室内避雨/);
  await click('.marker:has-text("南坡")');
  assert.match(await page.textContent('#detail'),/户外露天/);
  await click('#list-tab');
  assert.match(await page.locator('#entities .entity').filter({hasText:'南坡'}).textContent(),/户外露天/);
  await click('#map-tab');

  // Mode 1: structured multi-page book editor (newlines inside a page must NOT split pages),
  // page reorder/delete, .txt/.md import auto-pagination, paste auto-split, and direct parentId into shelf.
  await click('#build');
  await select('target','study');
  assert.ok((await page.locator('#parent-container option').allTextContents()).some(t => t.includes('公共书架')));
  await select('parent-container','study-shelf');
  await fill('building-name','《海边风物志》');
  await page.locator('#book-pages-list .book-page-text').nth(0).fill('第一页第一段。\n\n第一页第二段。');
  await click('#add-book-page');
  await page.locator('#book-pages-list .book-page-text').nth(1).fill('第二页：海浪与礁石。');
  await click('#add-book-page');
  await page.locator('#book-pages-list .book-page-text').nth(2).fill('待删除页');
  await page.locator('#book-pages-list .book-page-card').nth(2).getByRole('button',{name:/删除/}).click();
  assert.equal(await page.locator('#book-pages-list .book-page-card').count(),2);
  // Swap page 2 up then back down to verify reorder buttons
  await page.locator('#book-pages-list .book-page-card').nth(1).getByRole('button',{name:/上移/}).click();
  assert.equal(await page.locator('#book-pages-list .book-page-text').nth(0).inputValue(),'第二页：海浪与礁石。');
  await page.locator('#book-pages-list .book-page-card').nth(0).getByRole('button',{name:/下移/}).click();
  await screenshot('build-book');
  const shelvedBook = await command('#confirm-build','build',[...buildKeys,'pages','parentId']);
  assert.equal(shelvedBook.b.parentId,'study-shelf');
  assert.deepEqual(shelvedBook.b.pages,['第一页第一段。\n\n第一页第二段。','第二页：海浪与礁石。']);

  // Import .txt & paste auto-pagination into floor book at 山海图书馆
  await click('#build');
  await select('target',location.id);
  await fill('building-name','春日来信');
  const longArticle = [
    '第一章 清晨海风。\n' + '浪花轻轻拍打着海岸线的石头，'.repeat(48),
    '第二章 午后灯塔。\n' + '阳光洒在灯塔白色的墙壁与窗台上，'.repeat(48),
  ].join('\n\n');
  await page.setInputFiles('#book-file',{name:'spring.txt',mimeType:'text/plain',buffer:Buffer.from(longArticle)});
  await page.waitForFunction(() => document.querySelectorAll('#book-pages-list .book-page-card').length >= 2);
  // Also test paste auto-split replace
  await click('#toggle-paste-split');
  await fill('paste-split-input',longArticle);
  assert.match(await page.textContent('#paste-split-preview'),/预计切分为 [2-9]\d* 页/);
  await click('#paste-split-replace');
  const splitPagesCount = await page.locator('#book-pages-list .book-page-card').count();
  assert.ok(splitPagesCount >= 2);
  const floorBook = await command('#confirm-build','build',[...buildKeys,'pages']);
  assert.equal(floorBook.b.pages.length,splitPagesCount);
  assert.ok(floorBook.b.pages.every(p => p.length <= 1000 && p.trim().length > 0));

  // Existing book revision: append + replace on 《海边风物志》 in study-shelf (via /town/book-pages & /town/book)
  await click('#list-tab');
  await click('#entities button:has-text("海边小屋 · 书房")');
  const shelvedRow = page.locator('#detail .container-book-row').filter({hasText:'《海边风物志》'});
  assert.match(await shelvedRow.textContent(),/共 2 页 · 修订 v1/);
  const verBeforeLoad = floorBook.result.version;
  const [pagesResp] = await Promise.all([response('book-pages'), shelvedRow.locator('.revise-book-btn').click()]);
  assert.equal(pagesResp.status(),200);
  const loadedPages = await pagesResp.json();
  assert.deepEqual(loadedPages.pages,['第一页第一段。\n\n第一页第二段。','第二页：海浪与礁石。']);
  const stateAfterPages = await (await page.request.get(base+'state')).json();
  assert.equal(stateAfterPages.version,verBeforeLoad);
  await page.waitForSelector('#revise-editor:visible');
  await page.locator('#revise-pages-list .book-page-text').nth(0).fill('第三页：夜色里的灯火。\n第二行。');
  await screenshot('book-revise');
  const appended = await command('#confirm-revise-book','book',['entityId','mode','pages']);
  assert.equal(appended.b.mode,'append');
  assert.match(await shelvedRow.textContent(),/共 3 页 · 修订 v2/);

  // Reopen and perform replace revision
  await Promise.all([response('book-pages'), shelvedRow.locator('.revise-book-btn').click()]);
  await page.waitForSelector('#revise-editor:visible');
  await click('#revise-mode-replace');
  assert.equal(await page.locator('#revise-pages-list .book-page-card').count(),3);
  await page.locator('#revise-pages-list .book-page-text').nth(0).fill('修订版第1页\n重新排版。');
  const replaced = await command('#confirm-revise-book','book',['entityId','mode','pages']);
  assert.equal(replaced.b.mode,'replace');
  assert.match(await shelvedRow.textContent(),/共 3 页 · 修订 v3/);
  await click('#map-tab');

  // Mode 3: consumables — 14-M4-D standard ingredient catalog selector + parentId: cupboard, plus food, water & vessel
  await click('#build');
  await click('#mode-consumable');
  assert.equal(await page.locator('#culinary-tags-field').count(),0);
  assert.ok(await page.isVisible('#standard-ingredient-field'));
  assert.equal(await page.locator('#ingredient-group option').count(),7);
  assert.equal(await page.locator('#ingredient-select option').count(),90);
  await select('target','kitchen');
  await select('ingredient-group','tea_coffee');
  await select('ingredient-select','ingredient.jasmine_tea');
  assert.equal(await page.inputValue('#building-name'),'茉莉花茶');
  const ingDesc = await page.textContent('#ingredient-desc');
  assert.match(ingDesc,/茶饮花草与咖啡.*茉莉/);
  assert.doesNotMatch(ingDesc,/配方|合成|公式|投入/);
  // Auto-fill updates default name when user has not manually edited #building-name
  await select('ingredient-select','ingredient.coffee_bean');
  assert.equal(await page.inputValue('#building-name'),'烘焙咖啡豆');
  await fill('portions','2');
  const coffeeBuild = await command('#confirm-build','build',[...buildKeys,'defId','portions']);
  assert.equal(coffeeBuild.b.kind,'ingredient');
  assert.equal(coffeeBuild.b.defId,'ingredient.coffee_bean');
  assert.equal(coffeeBuild.b.name,'烘焙咖啡豆');
  assert.equal(Object.hasOwn(coffeeBuild.b,'tags'),false);

  // Build jasmine_tea with custom display name into cupboard
  await click('#build');
  await click('#mode-consumable');
  await select('target','kitchen');
  await select('parent-container','cupboard');
  await select('ingredient-group','tea_coffee');
  await select('ingredient-select','ingredient.jasmine_tea');
  await fill('building-name','招牌茉莉花茶');
  await fill('portions','3');
  // Switching ingredient preserves user-edited name
  await select('ingredient-select','ingredient.green_tea');
  assert.equal(await page.inputValue('#building-name'),'招牌茉莉花茶');
  await select('ingredient-select','ingredient.jasmine_tea');
  assert.match(await page.textContent('#build-preview'),/茶饮花草与咖啡.*茉莉花茶.*招牌茉莉花茶.*3 份/);
  await screenshot('build-consumable');
  const ingBuild = await command('#confirm-build','build',[...buildKeys,'defId','portions','parentId']);
  assert.equal(ingBuild.b.kind,'ingredient');
  assert.equal(ingBuild.b.defId,'ingredient.jasmine_tea');
  assert.equal(ingBuild.b.name,'招牌茉莉花茶');
  assert.equal(ingBuild.b.parentId,'cupboard');
  assert.equal(Object.hasOwn(ingBuild.b,'tags'),false);

  // Verify 409 CONTAINER_FULL Chinese message in failure(error)
  await click('#build');
  await click('#mode-consumable');
  await select('target','kitchen');
  await select('parent-container','cupboard');
  await select('ingredient-group','fruit');
  await select('ingredient-select','ingredient.wildberry');
  assert.equal(await page.inputValue('#building-name'),'山野蓝莓');
  await page.route(base+'build', route => route.fulfill({status:409, json:{error:'CONTAINER_FULL'}}), {times:1});
  await click('#confirm-build');
  await page.waitForSelector('#sheet-error:has-text("目标容器已满")');
  assert.match(await page.textContent('#sheet-error'),/目标容器已满，请换其他容器或直接放在地点中/);
  await click('#close');

  // Verify shelf is NOT listed as parentContainer for ingredient/food (only for book),
  // and build a portable vessel into cupboard via Mode 3 (盛水容器).
  await click('#build');
  await click('#mode-consumable');
  await select('target','study');
  assert.equal((await page.locator('#parent-container option').allTextContents()).some(t => t.includes('公共书架')), false);
  await click('#consumable-kinds [data-consumable="vessel"]');
  assert.ok(await page.isHidden('#standard-ingredient-field'));
  await select('target','kitchen');
  await select('parent-container','cupboard');
  await fill('building-name','备用水壶');
  await fill('vessel-capacity','2');
  const vesselBuild = await command('#confirm-build','build',[...buildKeys,'template','capacity','parentId']);
  assert.equal(vesselBuild.b.kind,'item');
  assert.equal(vesselBuild.b.template,'vessel');
  assert.equal(vesselBuild.b.capacity,2);
  assert.equal(vesselBuild.b.parentId,'cupboard');

  // Water, food, and plain portable item at 山海图书馆 (standard-ingredient-field hidden; no tags/defId sent)
  for (const [sub, name] of [['water','清水'],['food','米饭']]) {
    await click('#build');
    await click('#mode-consumable');
    await click('#consumable-kinds [data-consumable="' + sub + '"]');
    assert.ok(await page.isHidden('#standard-ingredient-field'));
    await select('target',location.id);
    await fill('building-name',name);
    await fill('portions','3');
    const res = await command('#confirm-build','build',[...buildKeys,'portions']);
    assert.equal(res.b.kind,sub);
    assert.equal(Object.hasOwn(res.b,'tags'),false);
    assert.equal(Object.hasOwn(res.b,'defId'),false);
  }

  // Plain portable item via #mode-fixture -> 普通日常物品
  await click('#build');
  await click('#mode-fixture');
  await select('target',location.id);
  await click('#fixture-grid [data-template=""]');
  await fill('building-name','纸风车');
  const windmill = await command('#confirm-build','build',buildKeys);
  assert.equal(windmill.b.kind,'item');

  await click('.marker:has-text("山海图书馆")');
  assert.match(await page.textContent('#detail'),/春日来信/);
  await screenshot('world');
  await click('#list-tab');
  assert.match(await page.textContent('#entities'),/纸风车/);
  await click('#entities button:has-text("小厨房")');
  assert.match(await page.textContent('#detail'),/烘焙咖啡豆/);
  assert.match(await page.textContent('#detail'),/木柜.*招牌茉莉花茶/);
  await click('#map-tab');

  // UX11 & 14-M1-D: fixed fixture templates in #mode-fixture & vessel in #mode-consumable.
  const prepare = async (template,name) => {
    await click('#build');
    if (template === 'vessel') {
      await click('#mode-consumable');
      await click('#consumable-kinds [data-consumable="vessel"]');
    } else {
      await click('#mode-fixture');
      await click('#fixture-grid [data-template="' + template + '"]');
    }
    await select('target',location.id);
    await fill('building-name',name);
  };
  await prepare('seat','靠窗座位');
  assert.deepEqual(await page.locator('#fixture-grid button').evaluateAll(btns => btns.map(b => b.dataset.template)),
    [...library.result.world.templates.filter(t => t.id !== 'vessel').map(t => t.id), '']);
  assert.equal(await page.inputValue('#capacity'),'1');
  await fill('capacity','17');
  assert.equal(await page.locator('#construction').evaluate(form => form.checkValidity()),false);
  await fill('capacity','2');
  await screenshot('facility');
  const seat = await command('#confirm-build','build',[...buildKeys,'template','capacity']);
  assert.equal(seat.b.template,'seat'); assert.equal(seat.b.capacity,2);
  await prepare('panel','临海玻璃窗');
  assert.ok(await page.isHidden('#capacity'));
  const panel = await command('#confirm-build','build',[...buildKeys,'template']);
  assert.equal(panel.b.template,'panel');
  for (const id of ['#entities','#detail']) {
    assert.match(await page.textContent(id),/靠窗座位.*已占用 0\/2/);
    assert.match(await page.textContent(id),/临海玻璃窗.*已关闭 · 透明/);
  }
  const worldEco = await page.textContent('#world-eco');
  assert.match(worldEco,/时段 · (?:清晨|上午|中午|下午|傍晚|夜晚|深夜)/);
  assert.match(worldEco,/有光照地点 \d+\/\d+/);
  assert.match(worldEco,/可用设施 \d+ 处/);
  assert.equal(await page.locator('#world-eco .eco-pill.weather').count(),0);
  assert.doesNotMatch(await page.textContent('#entities'),/湿润|微潮/);
  // Verify seeded 13-M1 facilities in bedroom (bed + lamp).
  await click('#list-tab');
  await click('#entities button:has-text("阁楼卧室")');
  const bedroomDetail = await page.textContent('#detail');
  assert.match(bedroomDetail,/松木单人床（靠窗）.*床铺 · 已占用 0\/1/);
  assert.match(bedroomDetail,/暖光台灯.*灯具 · 已开灯/);
  await click('#map-tab');
  // Verify all 12 templates (including cookware_pan & cookware_pot) & #template-hint copy + vessel entry.
  assert.equal(library.result.world.templates.length,12);
  for (const [tpl, pattern] of [
    ['lamp', /开关房间照明/],
    ['desk', /书桌/],
    ['cookware_pan', /炒锅|煎|1–5 槽/],
    ['cookware_pot', /水锅|煮茶|1–5 槽/],
    ['shelf', /书架/],
    ['noteboard', /留言板/],
    ['storage', /收纳容器/],
    ['planter', /盆栽/],
    ['bed', /躺下与安睡/],
  ]) {
    await prepare(tpl, '测试设施');
    const hint = await page.textContent('#template-hint');
    assert.match(hint, pattern);
    assert.doesNotMatch(hint, /替角色|直接控制|强制/);
    await click('#close');
  }
  await prepare('cookware_pan','海盐煎锅');
  const panBuild = await command('#confirm-build','build',[...buildKeys,'template','capacity']);
  assert.equal(panBuild.b.template,'cookware_pan');
  assert.equal(panBuild.b.capacity,1);
  await prepare('cookware_pot','青瓷茶壶');
  const potBuild = await command('#confirm-build','build',[...buildKeys,'template','capacity']);
  assert.equal(potBuild.b.template,'cookware_pot');
  assert.equal(potBuild.b.capacity,1);
  assert.match(await page.textContent('#entities'),/海盐煎锅（容量 1）/);
  assert.match(await page.textContent('#entities'),/青瓷茶壶（容量 1）/);
  assert.match(await page.textContent('#detail'),/海盐煎锅.*炒锅 \/ 煎烤灶台/);
  assert.match(await page.textContent('#detail'),/青瓷茶壶.*水锅 \/ 煮茶壶/);
  await prepare('bed','阁楼加床');
  assert.equal(await page.inputValue('#capacity'),'1');
  await fill('capacity','3');
  assert.equal(await page.locator('#construction').evaluate(form => form.checkValidity()),false);
  await fill('capacity','2');
  await screenshot('facility-bed');
  const bedBuild = await command('#confirm-build','build',[...buildKeys,'template','capacity']);
  assert.equal(bedBuild.b.template,'bed'); assert.equal(bedBuild.b.capacity,2);
  for (const id of ['#entities','#detail']) {
    assert.match(await page.textContent(id),/阁楼加床.*已占用 0\/2/);
  }
  // UX12: transport loss *after* commit, then failed/mismatched reads and an
  // authorized lookup. Route.fetch makes a real request to this isolated API.
  const buildCount = bodies('build').length;
  await prepare('planter','窗边的薄荷');
  let committed, storedBuild;
  await page.route(base+'build',async route => {
    storedBuild = await stored();
    const r = await route.fetch();
    assert.equal(r.status(),200);
    committed = await r.json();
    await route.abort();
  },{times:1});
  await page.route(base+'receipt',route => route.fulfill({json:{found:false,requestId:route.request().postDataJSON().requestId}}),{times:1});
  const buildLost = page.waitForEvent('requestfailed',r => r.url() === base+'build');
  await click('#confirm-build');
  await buildLost;
  await page.reload();
  await page.waitForSelector('#sheet-error:has-text("暂未查到")');
  await page.waitForSelector('#check-build:enabled');
  assert.match(await page.textContent('#build-recovery'),/结果未知/);
  assert.ok(await page.isHidden('#confirm-build'));
  const lost = bodies('build').at(-1);
  assert.equal(lost.template,'planter');
  await checkStored(storedBuild,'build',lost,committed.recoveryScope);
  assert.deepEqual(bodies('receipt').slice(previousLookups),[{requestId:lost.requestId}]);
  await screenshot('build-unknown');
  await click('#close'); await selectPerson('yu_02');
  // Selection isn't persisted with a receipt. Reopen the location explicitly.
  await click('#list-tab'); await click('#entities button:has-text("山海图书馆")'); await click('#map-tab');
  await click('#build');
  await page.route(base+'receipt',async route => {
    const r = await route.fetch();
    await route.fulfill({response:r,json:{...await r.json(),digest:'0'.repeat(64)}});
  },{times:1});
  await click('#check-build');
  await page.waitForSelector('#sheet-error:has-text("不符")');
  const [verified] = await Promise.all([response('receipt'),click('#check-build')]);
  const receipt = await verified.json();
  await page.waitForSelector('#sheet',{state:'hidden'});
  assert.equal(await page.inputValue('#world-person'),'yu_02');
  assert.equal(receipt.receiptId,committed.receiptId);
  assert.equal(receipt.digest,storedBuild.digest);
  assert.equal(await page.textContent('#receipt'),`回执 ${committed.receiptId}`);
  assert.deepEqual(bodies('receipt').slice(previousLookups),Array(3).fill({requestId:lost.requestId}));
  assert.equal(bodies('build').length,buildCount+1);
  assert.equal(receipt.world.items.filter(item => item.name === lost.name).length,1);
  assert.match(await page.textContent('#detail'),/窗边的薄荷.*未浇水/);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length),0);
  await selectPerson('lin_01');
  // Second client: a reused key with a different body is not a new command.
  const postBuild = data => page.request.post(base+'build',{headers:{origin},data});
  const changedKey = await postBuild({...lost,capacity:2});
  assert.equal(changedKey.status(),409); assert.equal((await changedKey.json()).error,'CONFLICT');
  await prepare('seat','旧草稿');
  // Inject the other writer immediately before the browser's request arrives.
  await page.route(base+'build',async route => {
    const other = await postBuild({...route.request().postDataJSON(),requestId:crypto.randomUUID(),name:'另一把座椅'});
    assert.equal(other.status(),200);
    await route.continue();
  },{times:1});
  const [conflict] = await Promise.all([response('build'),click('#confirm-build')]);
  assert.equal(conflict.status(),409); assert.equal((await conflict.json()).error,'STALE_VERSION');
  await page.waitForSelector('#construction-conflict button:enabled');
  assert.ok(await page.isDisabled('#confirm-build'));
  assert.equal(await page.inputValue('#building-name'),'旧草稿');
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length),0);
  await click('#close');
  assert.match(await page.textContent('#entities'),/另一把座椅/);
  assert.doesNotMatch(await page.textContent('#entities'),/旧草稿/);
  console.log(`M3 templates, original receipt and conflict verified at ${width}px`);

  // 14-M3-B/C: Multi-neighbor topology, #connect-places modal, objective region constraints,
  // panel sight binding at build time, #sight-config modal & receipt recovery.
  {
    await click('#build');
    await click('#mode-place');
    await select('target','beach');
    // Main target 'beach' must be excluded from #place-extra-neighbors.
    assert.equal(await page.locator('#place-extra-neighbors input[value="beach"]').count(),0);
    await page.locator('#place-extra-neighbors input[value="terrace"]').check();
    assert.equal(await page.locator('#region-id option[value="coastal"]').evaluate(o => o.disabled),false);
    await select('region-id','coastal');
    await click('#shelter-outdoor');
    await select('place-sight-select','sea');
    await fill('building-name','潮汐观景台');
    await screenshot('m14-build-place');
    const coastalViewpoint = await command('#confirm-build','build',[...buildKeys,'regionId','sheltered','connectIds','sightId']);
    assert.deepEqual(coastalViewpoint.b.connectIds,['terrace']);
    assert.equal(coastalViewpoint.b.regionId,'coastal');
    assert.equal(coastalViewpoint.b.sightId,'sea');
    const viewpointPlace = coastalViewpoint.result.world.places.find(p => p.name === '潮汐观景台');
    assert.ok(viewpointPlace?.neighbors.includes('beach'));
    assert.ok(viewpointPlace?.neighbors.includes('terrace'));
    assert.equal(viewpointPlace?.regionId,'coastal');
    assert.deepEqual(viewpointPlace?.sights,['海面']);
    assert.match(await page.textContent('#detail'),/沿海带.*直面：海面/s);

    // Non-coastal town place cannot select 'sea' for panel sight.
    await prepare('panel','街景百叶窗');
    assert.equal(await page.locator('#panel-sight option[value="sea"]').count(),0);
    await select('panel-sight','town_view');
    const townPanel = await command('#confirm-build','build',[...buildKeys,'template','sightId']);
    assert.equal(townPanel.b.sightId,'town_view');
    assert.match(await page.textContent('#detail'),/街景百叶窗.*可见：小镇街景/);

    // Coastal house + panel bound to 'sea' at build time.
    await click('#build');
    await click('#mode-place');
    await select('place-kind','house');
    await select('target','beach');
    await select('region-id','coastal');
    await fill('building-name','海风茶室');
    const teaHouseRes = await command('#confirm-build','build',[...buildKeys,'regionId','sheltered']);
    const teaHouse = teaHouseRes.result.world.places.find(p => p.name === '海风茶室');
    await click('#build');
    await click('#mode-fixture');
    await select('target',teaHouse.id);
    await page.locator('#fixture-grid [data-template="panel"]').click();
    assert.ok((await page.locator('#panel-sight option[value="sea"]').count()) === 1);
    await select('panel-sight','sea');
    await fill('building-name','靠海观景落地窗');
    const seaPanel = await command('#confirm-build','build',[...buildKeys,'template','sightId']);
    assert.equal(seaPanel.b.sightId,'sea');
    assert.match(await page.textContent('#detail'),/靠海观景落地窗.*可见：海面/);

    // Existing panel without bound sight ('临海玻璃窗' at 山海图书馆) -> bind via #sight-config modal.
    await click('#list-tab');
    await click('#entities button:has-text("山海图书馆")');
    await click('#map-tab');
    assert.match(await page.textContent('#detail'),/临海玻璃窗.*暂未绑定窗外景观/);
    await page.locator('#detail .record').filter({hasText:'临海玻璃窗'}).locator('.sight-config-btn').click();
    await page.waitForSelector('#sight-config:visible');
    assert.equal(await page.locator('#sight-select option[value="sea"]').count(),0);
    await select('sight-select','lighthouse');
    await screenshot('m14-sight-config');
    const panelConfigured = await command('#confirm-sight-config','place-sight',['placeId','objectId','sightId']);
    assert.equal(panelConfigured.b.sightId,'lighthouse');
    assert.match(await page.textContent('#detail'),/临海玻璃窗.*可见：灯塔远景/);

    // Adjust place region & direct sight via #edit-place-sight on 南坡.
    await click('.marker:has-text("南坡")');
    await click('#edit-place-sight');
    await page.waitForSelector('#sight-config:visible');
    assert.equal(await page.locator('#sight-region option[value="coastal"]').evaluate(o => o.disabled),true);
    await select('sight-region','hillside');
    await select('sight-select','lighthouse');
    const placeConfigured = await command('#confirm-sight-config','place-sight',['placeId','regionId','sightId']);
    assert.equal(placeConfigured.b.regionId,'hillside');
    assert.equal(placeConfigured.b.sightId,'lighthouse');
    assert.match(await page.textContent('#detail'),/山坡高地.*直面：灯塔远景/s);

    // Road connection modal #connect-places -> #place-connect (+ transport loss recovery check).
    await click('#connect-places');
    await page.waitForSelector('#place-connect:visible');
    await select('connect-from',teaHouse.id);
    await select('connect-to','beach');
    assert.match(await page.textContent('#connect-status'),/已经连通道路/);
    assert.equal(await page.isDisabled('#confirm-connect'),true);
    await select('connect-to',location.id);
    assert.equal(await page.isDisabled('#confirm-connect'),false);
    await screenshot('m14-place-connect');

    // Simulate transport loss after commit on /town/connect and verify worldCommand receipt recovery.
    let committedConnect, storedConnect;
    await page.route(base+'connect',async route => {
      storedConnect = await stored();
      const r = await route.fetch();
      assert.equal(r.status(),200);
      committedConnect = await r.json();
      await route.abort();
    },{times:1});
    const connectLost = page.waitForEvent('requestfailed',r => r.url() === base+'connect');
    await click('#confirm-connect');
    await connectLost;
    await page.waitForSelector('#check-build:enabled');
    assert.match(await page.textContent('#build-recovery'),/连通道路结果未知/);
    const lostConnect = bodies('connect').at(-1);
    await checkStored(storedConnect,'connect',lostConnect,committedConnect.recoveryScope);
    await click('#check-build');
    await page.waitForSelector('#sheet',{state:'hidden'});
    assert.equal(await page.textContent('#receipt'),`回执 ${committedConnect.receiptId}`);
    const afterConnState = await (await page.request.get(base+'state')).json();
    assert.ok(afterConnState.world.places.find(p => p.id === teaHouse.id)?.neighbors.includes(location.id));
    assert.match(await page.textContent('#events'),/连通新道路/);
    console.log(`14-M3 topology, region constraints, sights and connect recovery verified at ${width}px`);
  }

  // EO-05: Town bulletin CRUD in #detail (lighthouse square), square-lamp lit, no bulletin in build fixture-grid.
  {
    await click('#build');
    await click('#mode-fixture');
    assert.equal(await page.locator('#fixture-grid [data-template="bulletin"]').count(), 0);
    await click('#close');

    await click('#list-tab');
    await click('#entities button:has-text("灯塔广场")');
    const squareEntity = page.locator('#entities .entity').filter({ hasText: '灯塔广场' });
    assert.match(await squareEntity.textContent(), /小镇公告栏（公告 0\/12 条）/);
    assert.equal(await squareEntity.locator('.remove-entity-btn').count(), 0);

    const detailText0 = await page.textContent('#detail');
    assert.match(detailText0, /灯塔长明灯.*灯具 · 已开灯/);
    assert.match(detailText0, /小镇公告栏.*世界公告 · 角色只读/);
    assert.match(detailText0, /公告 0\/12/);
    assert.equal(await page.locator('#detail .bulletin-empty').textContent(), '暂无世界公告');
    for (const protectedName of ['小镇公告栏', '灯塔长明灯', '灯塔公告留言板']) {
      const rec = page.locator('#detail .record').filter({ hasText: protectedName });
      assert.equal(await rec.locator('.remove-entity-btn').count(), 0, protectedName);
    }

    await click('#detail [data-bulletin-add="true"]');
    await page.waitForSelector('#bulletin-form:visible');
    assert.equal(await page.isDisabled('#confirm-bulletin'), true);
    await fill('bulletin-title', '灯塔开放时间');
    await fill('bulletin-body', '今晚八点广场举行星空茶会。');
    assert.equal(await page.textContent('#bulletin-title-count'), '6 / 40');
    assert.equal(await page.textContent('#bulletin-body-count'), '13 / 240');
    await screenshot('eo05-bulletin-add');
    const addedNotice = await command('#confirm-bulletin', 'bulletin', ['mode', 'title', 'body']);
    assert.equal(addedNotice.b.mode, 'add');
    assert.equal(await page.locator('#detail .bulletin-card').count(), 1);
    assert.match(await page.textContent('#detail'), /公告 1\/12.*灯塔开放时间.*今晚八点广场举行星空茶会。/s);
    assert.match(await squareEntity.textContent(), /小镇公告栏（公告 1\/12 条 · 预览：【灯塔开放时间】今晚八点广场举行星空茶会。）/);

    await page.locator('#detail .bulletin-edit-btn').first().click();
    await page.waitForSelector('#bulletin-form:visible');
    assert.equal(await page.inputValue('#bulletin-title'), '灯塔开放时间');
    await fill('bulletin-body', '改期至明晚八点半，欢迎携带热茶。');
    const editedNotice = await command('#confirm-bulletin', 'bulletin', ['mode', 'noticeId', 'title', 'body']);
    assert.equal(editedNotice.b.mode, 'edit');
    assert.match(await page.textContent('#detail'), /改期至明晚八点半，欢迎携带热茶。/);

    await page.locator('#detail .bulletin-erase-btn').first().click();
    await page.waitForSelector('#bulletin-erase-confirm:visible');
    await screenshot('eo05-bulletin-erase');
    const erasedNotice = await command('#confirm-bulletin-erase', 'bulletin', ['mode', 'noticeId']);
    assert.equal(erasedNotice.b.mode, 'erase');
    assert.equal(await page.locator('#detail .bulletin-card').count(), 0);
    assert.equal(await page.locator('#detail .bulletin-empty').textContent(), '暂无世界公告');
    assert.match(await page.textContent('#detail'), /公告 0\/12/);

    await page.reload(); await entered(); await tab('world');
    await click('#list-tab');
    await click('#entities button:has-text("灯塔广场")');
    assert.equal(await page.locator('#detail .bulletin-card').count(), 0);
    assert.match(await page.textContent('#detail'), /灯塔长明灯.*已开灯/);
    console.log(`EO-05 bulletin CRUD verified at ${width}px`);
  }

  // EO-06: Remove misbuilt floor items, container children, and empty user-built containers via #detail.
  {
    await click('#build');
    await click('#mode-fixture');
    await select('target', 'study');
    await click('#fixture-grid [data-template=""]');
    await fill('building-name', '错放纸灯笼');
    await command('#confirm-build', 'build', buildKeys);

    await prepare('storage', '临时储物木箱');
    await select('target', 'study');
    await fill('capacity', '2');
    const boxRes = await command('#confirm-build', 'build', [...buildKeys, 'template', 'capacity']);
    const boxEntity = boxRes.result.world.items.find(i => i.placeId === 'study' && i.name === '临时储物木箱');
    assert.ok(boxEntity);

    await click('#build');
    await click('#mode-consumable');
    await click('#consumable-kinds [data-consumable="food"]');
    await select('target', 'study');
    await select('parent-container', boxEntity.id);
    await fill('building-name', '箱内错放红茶');
    await command('#confirm-build', 'build', [...buildKeys, 'portions', 'parentId']);

    await click('#list-tab');
    await click('#entities button:has-text("海边小屋 · 书房")');
    for (const prot of ['公共书架', '临窗书桌']) {
      const protHead = page.locator('#detail .record').filter({ hasText: prot }).locator('.item-head');
      assert.equal(await protHead.locator('.remove-entity-btn').count(), 0, prot);
    }

    const boxRecord = page.locator('#detail .container-record').filter({ hasText: '临时储物木箱' });
    assert.equal(await boxRecord.locator('> .item-head .remove-entity-btn').count(), 0);
    assert.match(await boxRecord.locator('.remove-blocked-hint').textContent(), /请先移除容器内的物品后再删除空容器/);
    const childRow = boxRecord.locator('.container-item-row').filter({ hasText: '箱内错放红茶' });
    assert.equal(await childRow.locator('.remove-entity-btn').count(), 1);
    await childRow.locator('.remove-entity-btn').click();
    await page.waitForSelector('#remove-entity-confirm:visible');
    assert.match(await page.textContent('#remove-entity-desc'), /将从当前地点永久移除「箱内错放红茶」，该操作不可撤销/);
    await screenshot('eo06-remove-confirm');
    await command('#confirm-remove-entity', 'remove-entity', ['entityId']);
    assert.match(await page.textContent('#toast'), /已移除「箱内错放红茶」/);

    assert.equal(await boxRecord.locator('> .item-head .remove-entity-btn').count(), 1);
    await boxRecord.locator('> .item-head .remove-entity-btn').click();
    await page.waitForSelector('#remove-entity-confirm:visible');
    await command('#confirm-remove-entity', 'remove-entity', ['entityId']);

    const lanternRec = page.locator('#detail .record').filter({ hasText: '错放纸灯笼' });
    await lanternRec.locator('.remove-entity-btn').click();
    await page.waitForSelector('#remove-entity-confirm:visible');
    await command('#confirm-remove-entity', 'remove-entity', ['entityId']);

    await page.reload(); await entered(); await tab('world');
    await click('#list-tab');
    await click('#entities button:has-text("海边小屋 · 书房")');
    for (const removedName of ['箱内错放红茶', '临时储物木箱', '错放纸灯笼']) {
      assert.doesNotMatch(await page.textContent('#detail'), new RegExp(removedName));
      assert.doesNotMatch(await page.textContent('#entities'), new RegExp(removedName));
    }
    await click('#map-tab');
    console.log(`EO-06 entity removal verified at ${width}px`);
  }

  // Separate projection fixtures exercise older content without asking anyone to publish.
  const reads = writes().length;
  const at = library.result.world.tick;
  const stateRoute = base+'state';
  // UX08: reject partial and older projections even at the current town
  // version. A subsequent full authorized read converges without a write.
  for (const damage of ['gap','older','missing']) {
    await page.route(stateRoute,async route => {
      const r = await route.fetch(), data = await r.json();
      if (damage === 'gap') data.world.watermark.complete = false;
      if (damage === 'older') data.world.watermark.seq = 0;
      if (damage === 'missing') delete data.world.watermark;
      data.world.items[0].name = '不可采纳的旧物品';
      await route.fulfill({response:r,json:data});
    });
    await refresh();
    assert.match(await page.textContent('#notice'),/陈旧或不完整/);
    assert.doesNotMatch(await page.textContent('#entities'),/不可采纳/);
    if (damage === 'gap') await screenshot('stale');
    await page.unroute(stateRoute); await refresh();
    assert.ok(await page.isHidden('#notice'));
    assert.match(await page.textContent('#entities'),/窗边的薄荷/);
  }
  assert.equal(writes().length,reads);
  const overlay = async (route,extra) => {
    const real = await route.fetch();
    await route.fulfill({response:real,json:{...await real.json(),...extra}});
  };
  // R13-05a container contents projection: shelf with shelved books & empty storage in both #entities and #detail.
  {
    await page.route(stateRoute, async route => {
      const real = await route.fetch(), data = await real.json();
      const patch = item => {
        if (item.id === 'study-shelf') {
          return {...item, occupied:2, capacity:8, contents:[
            {id:'pool', defId:'book.tide_notes', name:'《潮池手记》'},
            {id:'wind', defId:'book.lighthouse_keeper', name:'《灯塔守夜人》'},
          ]};
        }
        if (item.id === 'cupboard') return {...item, occupied:0, capacity:4, contents:[]};
        return item;
      };
      data.world.items = data.world.items.map(patch);
      if (Array.isArray(data.world.facilities)) data.world.facilities = data.world.facilities.map(patch);
      await route.fulfill({response:real, json:data});
    });
    await refresh();
    await click('#list-tab');
    await click('#entities button:has-text("海边小屋 · 书房")');
    const studyShelf = page.locator('#entities .entity').filter({hasText:'海边小屋 · 书房'});
    for (const selector of [studyShelf, page.locator('#detail')]) {
      assert.match(await selector.textContent(), /公共书架.*已放 2\/8 · 内含：《潮池手记》、《灯塔守夜人》/);
    }
    await click('#entities button:has-text("小厨房")');
    const emptyKitchen = page.locator('#entities .entity').filter({hasText:'小厨房'});
    for (const selector of [emptyKitchen, page.locator('#detail')]) {
      assert.match(await selector.textContent(), /木柜.*已关闭 · 已存 0\/4 · 暂无物品/);
    }
    await screenshot('containers');
    await page.unroute(stateRoute);
    await refresh();
    await click('#map-tab');
  }
  // M1 S-DET mock routes. Exercise UI projections the text-only preview cannot produce.
  {
    const room = 'mock-m1', owner = 'lin_01';
    const actor = {id:owner,placeId:location.id,activity:'joint_activity',activityLabel:'一起读《春日来信》'};
    const mockMessage = (seq,text,feedback) => ({room,seq,text,at,sender:null,status:'CAPABILITY_UNAVAILABLE',feedback});
    const result = {read:true,reply:'failed',actions:[{status:'committed',label:'窗已打开'}]};
    const earlier = mockMessage(9,'更早的一封信',{...result,actions:[{status:'accepted',label:'已受理 <b>阅读</b>'}]});
    const states = {waiting:'等待处理',processing:'正在处理',delivered:'回复已送达',declined:'对方选择不回复',silent:'本次未回复',
      unavailable:'回复暂不可用',unknown:'回复结果未知',limited:'回复受限',expired:'回复机会已过期'};
    const messages = Array.from({length:80},(_,i) => mockMessage(10+i,`第 ${i+1} 封信`));
    Object.keys(states).forEach((reply,i) => { messages[i].feedback = {read:i>0,reply,actions:[]}; });
    messages[9].feedback = {...result,actions:['committed','accepted','rejected','unknown'].map(status => ({status}))};
    messages[10].status = 'CONFIRMED';
    messages[11] = {...messages[11],sender:owner,status:'CONFIRMED',feedback:result};
    messages[78].text = '长消息'.repeat(100);
    messages[79] = mockMessage(89,'能开一下窗吗？',result);
    const publicPost = {...mockMessage(90,'大家好',result),room:'public',mention:owner,
      attention:{offered:2,read:1,replied:0,failed:1,pending:true}};
    let visible = true, authorized = true;
    await page.route(stateRoute,async route => {
      const real = await route.fetch(), data = await real.json();
      if (authorized) {
        const p = data.people.find(p => p.id === owner);
        p.session = room;
        p.sessions = [{id:room,at}];
        data.messages = [...messages,publicPost,{...publicPost,seq:91,sender:owner}];
        data.world.actors = visible ? [actor] : [];
      }
      await route.fulfill({response:real,json:data});
    });
    await page.route(base+'history',route => {
      const request = route.request().postDataJSON();
      assert.equal(request.room,room);
      return route.fulfill({json:request.before ? {messages:[earlier],more:false} : {messages,more:true}});
    });
    await tab('chat'); await openThreadOnMobile(); await refresh();
    if (width === 390) {
      await click('#thread-more');
      assert.ok(await page.isVisible(jump));
      assert.match(await page.textContent(summary),/山海图书馆.*一起读《春日来信》/);
      await click('#close');
    } else {
      assert.ok(await page.isVisible(jump));
      assert.match(await page.textContent(summary),/山海图书馆.*一起读《春日来信》/);
    }
    const feedback = await page.locator('#messages .feedback').allTextContents();
    assert.deepEqual(feedback.slice(0,4),['回复暂不可用','回复结果未知','回复受限','回复机会已过期']);
    assert.doesNotMatch(await page.textContent('#messages'),/等待处理|正在处理|回复已送达|对方选择不回复|暂无已读记录 ·/);
    assert.deepEqual(await page.locator('#messages .action-state').allTextContents(),
      ['行动已生效','行动已受理','行动请求被拒绝','行动结果未知','窗已打开']);
    assert.match(await page.textContent('#messages [data-seq="20"] small'),/消息已发送/);
    assert.match(await page.textContent('#messages [data-seq="21"] small'),/消息已收录/);
    for (const seq of [20,21]) assert.doesNotMatch(await page.textContent(`#messages [data-seq="${seq}"]`),/已确认|已读|行动/);
    assert.equal(await page.locator('#messages .message:not(.mine) .feedback').count(),0);
    const last = page.locator('#messages .message').last();
    assert.match(await last.textContent(),/回复失败窗已打开/);
    assert.doesNotMatch(await last.textContent(),/暂不可用|行动已生效|已读 · 回复失败/);
    await screenshot('mock-m1-feedback');
    await click('#earlier');
    await page.waitForSelector('#messages [data-seq="9"]');
    assert.equal(bodies('history').at(-1).before,10);
    assert.match(await page.textContent('#messages [data-seq="9"]'),/已受理 <b>阅读<\/b>/);
    assert.equal(await page.locator('#messages b').count(),0);
    await fill('draft','地点往返草稿');
    const position = await page.evaluate(() => {
      document.querySelector('#draft').setSelectionRange(2,4);
      const scroll = document.querySelector('#scroll');
      scroll.scrollTop = 480;
      return scroll.scrollTop;
    });
    assert.ok(position > 0);
    const readingAnchor = () => page.locator('#scroll').evaluate(scroll => {
      const top=scroll.getBoundingClientRect().top;
      const message=[...scroll.querySelectorAll('.message')].find(el=>el.getBoundingClientRect().bottom>top);
      return {seq:message.dataset.seq,offset:message.getBoundingClientRect().top-top};
    });
    const anchor = await readingAnchor();
    if (width === 390) await click('#thread-more');
    await click(jump);
    assert.equal(await page.textContent('#detail h2'),location.name);
    assert.ok(await page.isChecked('#follow'));
    for (const selector of ['.marker[aria-pressed=true]','#detail','#entities']) {
      assert.match(await page.textContent(selector),/一起读《春日来信》/);
    }
    delete actor.activityLabel;
    await refresh();
    assert.match(await page.textContent('#detail'),/共同活动/);
    await tab('chat');
    const checkReading = async () => {
      assert.equal(await page.inputValue('#draft'),'地点往返草稿');
      assert.deepEqual(await page.evaluate(() => [document.activeElement.id,document.activeElement.selectionStart,document.activeElement.selectionEnd]),['draft',2,4]);
      const current = await readingAnchor();
      assert.equal(current.seq,anchor.seq);
      assert.ok(Math.abs(current.offset-anchor.offset) <= 1);
    };
    await checkReading();
    assert.ok(Math.abs(await page.locator('#scroll').evaluate(el => el.scrollTop) - position) <= 1);
    // Poll with focus intact. A message can lose a result without changing its sequence or version.
    async function poll() {
      await Promise.all([response('state'),page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))]);
      await page.waitForSelector('#app:not([inert])',{state:'attached'});
    }
    const readSummary = async () => {
      if (width !== 390) return page.textContent(summary);
      await click('#thread-more');
      const txt = await page.textContent(summary);
      await click('#close');
      return txt;
    };
    actor.activity = 'preparing';
    messages[79].feedback = {read:true,reply:'unknown',actions:[]};
    await poll();
    await checkReading();
    assert.match(await readSummary(),/准备入睡/);
    assert.match(await last.textContent(),/回复结果未知/);
    assert.doesNotMatch(await last.textContent(),/窗已打开/);
    // Redaction must also remove the previous map, details and raw target.
    actor.activity = 'focus';
    actor.stage = 'focusing'; actor.progress = 10; actor.total = 60;
    actor.target = {name:'不应直接展示的目标'};
    await poll();
    assert.match(await readSummary(),/持续观察/);
    if (width === 390) await click('#thread-more');
    await click(jump);
    assert.match(await page.textContent('#detail'),/已记录 10\/60 秒/);
    assert.doesNotMatch(await page.textContent('#app'),/不应直接展示的目标|一起读《春日来信》/);
    await tab('chat');
    actor.activity = 'mock_internal_mode';
    await poll();
    assert.match(await readSummary(),/活动中/);
    assert.doesNotMatch(await readSummary(),/mock_internal_mode/);
    visible = false;
    await poll();
    if (width === 390) {
      await click('#thread-more');
      assert.ok(await page.isDisabled(jump));
      assert.match(await page.textContent(summary),/暂无可见位置.*暂无可见活动/);
      await click('#close');
    } else {
      assert.ok(await page.isDisabled(jump));
      assert.match(await page.textContent(summary),/暂无可见位置.*暂无可见活动/);
    }
    assert.match(await page.textContent('#messages [data-seq="9"]'),/更早的一封信/);
    assert.equal(await page.locator('#messages [data-seq="9"] .action-state').count(),0,'location loss withdraws earlier results');
    if (width === 390) await click('#chat-back');
    await click('#contacts .contact:first-child');
    assert.equal(await page.locator('#messages .feedback,#messages .attention').count(),0);
    assert.doesNotMatch(await page.textContent('#messages'),/本次即时机会|沉默|未回复|窗已打开|回复失败/);
    await selectPerson(owner);
    if (width === 390) { await click('#thread-more'); await click('#info-review'); }
    else await click('#review');
    await page.waitForSelector('#older-archive:enabled');
    await click('#older-archive');
    await page.waitForSelector('#history [data-seq="9"]');
    messages[79].feedback = result;
    await poll();
    assert.match(await page.textContent('#history'),/窗已打开/);
    authorized = false;
    await poll();
    assert.equal(await page.isVisible('#sheet'),false);
    assert.equal(await page.inputValue('#draft'),'');
    assert.doesNotMatch(await page.textContent('#app'),/窗已打开|更早的一封信|一起读《春日来信》/);
    await page.unroute(base+'history'); await page.unroute(stateRoute);
    assert.equal(writes().length,reads);
    console.log(`M1 mock projections verified at ${width}px`);
  }
  // M3 mock projections: chatThreads badges/pills and m.readBy delivery receipts.
  {
    let showThreads = true, dynamicRead = false;
    await page.route(stateRoute, async route => {
      const real = await route.fetch(), data = await real.json();
      const lin = data.people.find(x => x.id === 'lin_01');
      const yu = data.people.find(x => x.id === 'yu_02');
      if (!showThreads) {
        delete data.chatThreads;
        return route.fulfill({response:real,json:data});
      }
      data.chatThreads = [
        {personaId:lin.id, name:lin.name, room:'public', roomKind:'public', lastReadSeq:12, unreadCount:0, hasPendingMention:false, lastMentionSeq:0, inFocusWindow:true},
        {personaId:yu.id, name:yu.name, room:'public', roomKind:'public', lastReadSeq:9, unreadCount:3, hasPendingMention:true, lastMentionSeq:12, inFocusWindow:false},
        {personaId:lin.id, name:lin.name, room:lin.session, roomKind:'private', lastReadSeq:15, unreadCount:0, hasPendingMention:false, lastMentionSeq:0, inFocusWindow:true},
        {personaId:yu.id, name:yu.name, room:yu.session, roomKind:'private', lastReadSeq:8, unreadCount:2, hasPendingMention:true, lastMentionSeq:10, inFocusWindow:false},
      ];
      const msgBase = data.messages.filter(m => m.room !== 'public' && m.room !== lin.session);
      const readers = dynamicRead ? [{id:lin.id, name:lin.name}] : [];
      data.messages = [
        ...msgBase,
        {seq:901, at, room:'public', sender:null, text:'公开已读测试', mention:null, status:'CONFIRMED', readBy:[{id:lin.id, name:lin.name}, {id:yu.id, name:'<b>小羽</b>'}]},
        {seq:902, at, room:'public', sender:null, text:'公开未翻阅测试', mention:'yu_02', status:'CONFIRMED', readBy:readers},
        {seq:903, at, room:lin.session, sender:null, text:'私聊已读回执测试', mention:null, status:'CONFIRMED', readBy:[{id:lin.id, name:lin.name}], feedback:{read:true, reply:'delivered', actions:[]}},
      ];
      await route.fulfill({response:real,json:data});
    });
    await tab('chat');
    if (width === 390 && await page.isVisible('#chat-back')) await click('#chat-back');
    await refresh();
    const contacts = page.locator('#contacts .contact');
    assert.match(await contacts.nth(0).textContent(), /公开聊天室.*本世界所有人可见/);
    assert.match(await contacts.nth(0).locator('.thread-badges').textContent(), /查看中.*@提醒中.*未读 3/);
    assert.match(await contacts.nth(1).textContent(), /林溪.*私聊 · lin_01/);
    assert.match(await contacts.nth(1).locator('.thread-badges').textContent(), /正在查看/);
    assert.match(await contacts.nth(2).locator('.thread-badges').textContent(), /@提醒中.*未读 2/);
    await click('#contacts .contact:first-child');
    const getStatusText = async () => {
      if (width !== 390) {
        assert.equal(await page.isVisible('#thread-status'), true);
        return page.textContent('#thread-status');
      }
      assert.equal(await page.isVisible('#thread-status'), false);
      await click('#thread-more');
      const txt = await page.textContent('#info-status');
      await click('#close');
      return txt;
    };
    const pubStatus = await getStatusText();
    assert.match(pubStatus, /正在查看 · 已读 #12/);
    assert.match(pubStatus, /@提醒中 · 未读 3/);
    const receipts = await page.locator('#messages .thread-receipt').allTextContents();
    assert.deepEqual(receipts, ['已送达 · 已读：林溪、<b>小羽</b>', '已送达 · 暂未翻阅']);
    assert.equal(await page.locator('#messages b').count(), 0);
    await checkChatViewport('m3-public');
    await screenshot('m3-public-status');
    // Same-version poll updates m.readBy dynamically via renderMessages fingerprint.
    dynamicRead = true;
    await refresh();
    assert.equal(await page.locator('#messages .thread-receipt').nth(1).textContent(), '已送达 · 已读：林溪');
    await selectPerson('lin_01');
    const dmStatus = await getStatusText();
    assert.match(dmStatus, /正在查看（专注窗口）.*已读至 #15/);
    assert.equal(await page.locator('#messages .thread-receipt').last().textContent(), '已送达 · 已读：林溪');
    assert.equal(await page.locator('#messages .mine .feedback').count(), 0);
    await checkChatViewport('m3-private');
    await screenshot('m3-private-status');
    await selectPerson('yu_02');
    assert.match(await getStatusText(), /@提醒中.*未读 2 条.*已读至 #8/);
    showThreads = false;
    await refresh();
    if (width === 390) {
      await click('#chat-back');
      assert.equal(await page.locator('#contacts .thread-badges').count(), 0);
    } else {
      assert.equal(await page.isVisible('#thread-status'), false);
      assert.equal(await page.locator('#contacts .thread-badges').count(), 0);
    }
    await page.unroute(stateRoute);
    await selectPerson('lin_01');
    await refresh();
    console.log(`M3 chatThreads and readBy verified at ${width}px`);
  }
  const moment = {at,seq:3,sender:'yu_02',text:'海边散步。',image:'town-sea.svg'};
  await page.route(stateRoute,route => overlay(route,{moments:[moment,{...moment,seq:2,image:'town-garden.svg'}],more:true}));
  await page.route(base+'feed',route => route.fulfill({json:{moments:[{...moment,seq:1,text:'更早的动态',image:'https://invalid.example/none.png'}],more:false}}));
  await tab('feed'); await refresh();
  await click('#more-feed');
  await page.waitForSelector('.moment:has-text("更早的动态")');
  assert.deepEqual(bodies('feed').at(-1),{before:2});
  assert.equal(await page.locator('.moment>img').count(),2);
  await screenshot('feed');
  await select('feed-filter','lin_01');
  assert.equal(await page.locator('.moment').count(),0);
  await page.unroute(stateRoute); await page.unroute(base+'feed');
  await tab('settings');
  assert.equal(writes().length,reads);
  await category('channels');
  assert.match(await page.textContent('#channels'),/不可用|添加平台/);
  async function checkClosedQQGroup() {
    const channels = page.locator('#channels');
    assert.ok(await channels.getByText('QQ 私聊',{exact:true}).isVisible());
    const group = channels.getByRole('button',{name:'QQ 群聊',exact:true});
    assert.ok(await group.isVisible());
    assert.ok(await channels.getByText('暂未开放',{exact:true}).isVisible());
    assert.ok(await group.evaluate(b => b instanceof HTMLButtonElement && b.disabled && b.type === 'button' && !b.onclick));
    assert.equal(await group.evaluate(b => getComputedStyle(b).backgroundColor),'rgb(232, 232, 232)');
    const start = requests.length;
    await group.click({force:true});
    assert.equal(await page.isVisible('#sheet'),false);
    // The independent five-second state poll can overlap the click.
    assert.deepEqual(requests.slice(start).filter(r => r.method !== 'GET' || r.path !== 'state'),[]);
  }
  await checkClosedQQGroup();
  assert.equal(await page.locator('#channels button:enabled:not(:has-text("添加平台"))').count(),0);
  // Owner-only connector UI. No gateway, browser login or external request.
  let pending=true;
  const qq = {channel:'qq',available:true,connected:true,status:'CONNECTED',sharing:false,destination:{kind:'private',tag:'1234abcd'}};
  await page.route(stateRoute,async route=>{
    const real=await route.fetch(),data=await real.json();
    delete data.channelAdmin;
    data.people[0].external = [{scope:'group',sessionId:'old-group',at},{scope:'private',sessionId:'qq-private',at}];
    data.people[0].channels=[{...qq,
      deliveries:['ACCEPTED','CONFIRMED','REJECTED','DELIVERY_UNKNOWN'].map(status=>({at,status}))},
      {channel:'bilibili',available:true,connected:!pending,status:pending?'PENDING':'CONNECTED',
        ...(pending && {qr:'data:image/png;base64,'+png})}];
    await route.fulfill({response:real,json:data});
  });
  await refresh();await page.waitForSelector('#channels img.login-qr');
  await checkClosedQQGroup();
  assert.ok(await page.locator('#channels .record').filter({hasText:'QQ 私聊'}).getByRole('button',{name:'检测连接'}).isEnabled());
  assert.match(await page.textContent('#channels'),/投递结果未知/);
  await screenshot('channels');
  pending=false;await refresh();assert.equal(await page.locator('.login-qr').count(),0);
  assert.equal(await page.locator('#channels button:has-text("允许自主分享")').count(),1);
  await click('#channels button:has-text("允许自主分享")');
  assert.match(await page.textContent('#question'),/1234abcd/);
  await click('#close');
  qq.sharing=true; await refresh();
  await click('#channels button:has-text("撤销分享")');
  assert.equal(await page.textContent('#sheet-title'),'QQ 私聊 · 撤销分享');
  await click('#close');
  qq.destination={kind:'group',tag:'deadbeef'};
  for (const sharing of [false,true]) {
    qq.sharing=sharing; await refresh();
    assert.doesNotMatch(await page.textContent('#channels'),/deadbeef|自主分享已允许|允许自主分享|撤销分享/);
  }
  Object.assign(qq,{connected:false,status:'DISCONNECTED',sharing:false,destination:null});
  await refresh(); await checkClosedQQGroup();
  await page.locator('#channels').getByRole('button',{name:'连接',exact:true}).click();
  assert.equal(await page.textContent('#sheet-title'),'QQ 私聊 · 连接');
  await click('#close');
  await tab('chat'); await openThreadOnMobile(); if (width === 390) { await click('#thread-more'); await click('#info-review'); } else await click('#review');
  assert.equal(await page.locator('#sessions option[value="old-group"]').count(),0);
  assert.match(await page.textContent('#sessions option[value="qq-private"]'),/QQ 私聊/);
  await page.route(base+'external',route => route.fulfill({json:{messages:[{direction:'in',at,text:'私聊回顾',feedback:{read:true,reply:'delivered',actions:[]}}],more:false}}),{times:1});
  await select('sessions','qq-private');
  await page.waitForSelector('#history .bubble:text-is("私聊回顾")');
  assert.equal(await page.locator('#history .feedback').count(),0);
  assert.deepEqual(bodies('external'),[{id:'lin_01',sessionId:'qq-private'}]);
  await click('#close'); await tab('settings');
  assert.equal(writes().length,reads);
  await page.unroute(stateRoute);await refresh();
  // 13-M1 world eco, lamp/bed state, occupants/using and wish/active/historical plans projections.
  {
    let showPlans = true;
    await page.route(stateRoute, async route => {
      const real = await route.fetch(), data = await real.json();
      data.world.actors = [
        {id:'lin_01', placeId:location.id, activity:'sleep', using:'阁楼加床'},
        {id:'yu_02', placeId:'bedroom', using:'松木单人床（靠窗）'},
      ];
      data.world.items = data.world.items.map(item => {
        if (item.name === '阁楼加床') return {...item, occupied:1, capacity:2, occupants:['林溪']};
        if (item.name === '暖光台灯') return {...item, state:{lit:false}};
        return item;
      });
      data.world.items.push({
        id:'mock-lib-lamp', name:'书房台灯', placeId:location.id, kind:'facility',
        template:'lamp', capacity:1, occupied:0, state:{lit:false}, occupants:[], texture:false,
      });
      data.world.plans = showPlans ? [
        {personaId:'lin_01', at, text:'睡眠中（阁楼加床）', status:'active'},
        {personaId:'lin_01', at, text:'想去灯塔看日出', status:'wish'},
        {personaId:'yu_02', at:at-3600, text:'前往 阁楼卧室', status:'completed'},
      ] : [];
      await route.fulfill({response:real, json:data});
    });
    await tab('world');
    await refresh();
    await click('#list-tab');
    await click('#entities button:has-text("山海图书馆")');
    const eco = await page.textContent('#world-eco');
    assert.match(eco,/活跃在场 2 人/);
    const detailText = await page.textContent('#detail');
    assert.match(detailText,/林溪.*睡眠中 · 阁楼加床/s);
    assert.match(detailText,/阁楼加床.*床铺 · 已占用 1\/2 · 占用：林溪/s);
    assert.match(detailText,/书房台灯.*灯具 · 已关灯/s);
    const entitiesText = await page.textContent('#entities');
    assert.match(entitiesText,/林溪（睡眠中 · 阁楼加床）/);
    assert.match(entitiesText,/小羽（正在使用：松木单人床（靠窗））/);
    assert.match(entitiesText,/暖光台灯（已关灯）/);
    const plansText = await page.textContent('#plans');
    assert.match(plansText,/进行中.*睡眠中（阁楼加床）/s);
    assert.match(plansText,/公开心愿.*想去灯塔看日出/s);
    assert.match(plansText,/已完成.*前往 阁楼卧室/s);
    await click('#map-tab');
    await screenshot('m13-world-eco');
    showPlans = false;
    await refresh();
    assert.match(await page.textContent('#plans'),/暂无可见计划/);
    await page.unroute(stateRoute);
    await refresh();
    assert.equal(writes().length,reads);
    await tab('settings');
    console.log(`13-M1 world eco, bed/lamp, occupants/using and plans verified at ${width}px`);
  }
  // 13-M2 world environment (phase/weather) and entity surface wetness projections.
  {
    let envState = {enabled:true, tick:at, phase:'dusk', lightLevel:'dim', weather:'rain'};
    let squareBoardSurface = 'wet';
    await page.route(stateRoute, async route => {
      const real = await route.fetch(), data = await real.json();
      data.world.environment = {...envState};
      data.world.items = data.world.items.map(item => {
        if (item.name === '灯塔公告留言板' && squareBoardSurface !== 'dry') {
          return {...item, surfaceState:squareBoardSurface};
        }
        return item;
      });
      await route.fulfill({response:real, json:data});
    });
    await tab('world');
    await refresh();
    await click('#list-tab');
    await click('#entities button:has-text("灯塔广场")');
    assert.match(await page.textContent('#world-time'),/傍晚 · 降雨中/);
    assert.equal(await page.textContent('#world-eco .eco-pill.tod'),'时段 · 傍晚');
    assert.equal(await page.textContent('#world-eco .eco-pill.weather'),'天气 · 降雨中');
    for (const selector of ['#entities','#detail']) {
      const visible = await page.textContent(selector);
      assert.match(visible,/灯塔公告留言板.*留言 0\/16 · 表面湿润/);
      assert.doesNotMatch(visible,/微潮/);
    }
    const kitchenWet = await page.locator('#entities .entity').filter({hasText:'小厨房'}).textContent();
    const studyWet = await page.locator('#entities .entity').filter({hasText:'海边小屋 · 书房'}).textContent();
    assert.doesNotMatch(kitchenWet,/湿润|微潮/);
    assert.doesNotMatch(studyWet,/湿润|微潮/);
    await screenshot('m13-m2-rain');

    envState = {enabled:true, tick:at+1800, phase:'night', lightLevel:'dark', weather:'post_rain'};
    squareBoardSurface = 'damp';
    await refresh();
    assert.match(await page.textContent('#world-time'),/夜晚 · 雨后初晴/);
    assert.equal(await page.textContent('#world-eco .eco-pill.tod'),'时段 · 夜晚');
    assert.equal(await page.textContent('#world-eco .eco-pill.weather'),'天气 · 雨后初晴');
    for (const selector of ['#entities','#detail']) {
      const visible = await page.textContent(selector);
      assert.match(visible,/灯塔公告留言板.*留言 0\/16 · 微潮/);
      assert.doesNotMatch(visible,/表面湿润/);
    }
    await screenshot('m13-m2-post-rain');

    envState = {enabled:true, tick:at+3600, phase:'day', lightLevel:'bright', weather:'cloudy'};
    squareBoardSurface = 'dry';
    await refresh();
    assert.match(await page.textContent('#world-time'),/白昼 · 多云/);
    assert.equal(await page.textContent('#world-eco .eco-pill.tod'),'时段 · 白昼');
    assert.equal(await page.textContent('#world-eco .eco-pill.weather'),'天气 · 多云');
    for (const selector of ['#entities','#detail']) {
      assert.doesNotMatch(await page.textContent(selector),/湿润|微潮/);
    }

    envState = {enabled:true, tick:at+7200, phase:'dawn', lightLevel:'dim', weather:'clear'};
    await refresh();
    assert.match(await page.textContent('#world-time'),/清晨 · 晴朗/);
    assert.equal(await page.textContent('#world-eco .eco-pill.tod'),'时段 · 清晨');
    assert.equal(await page.textContent('#world-eco .eco-pill.weather'),'天气 · 晴朗');

    await click('#map-tab');
    await page.unroute(stateRoute);
    await refresh();
    assert.equal(await page.locator('#world-eco .eco-pill.weather').count(),0);
    assert.equal(writes().length,reads);
    await tab('settings');
    console.log(`13-M2 world environment and surface wetness verified at ${width}px`);
  }
  // 13-M3 noteboard per-note rendering, plant growth stages and container item names across viewports.
  {
    let boardNotes = [
      {
        noteId: 'note-1',
        authorName: '林溪',
        text: '今晚潮池退潮早，大家记得带手电筒，还可以顺路去看看灯塔。',
        createdAt: at - 900,
      },
      {
        noteId: 'note-2',
        authorName: '小羽<script>alert(1)</script>',
        text: '<b>收到！</b>我带了一壶凉水和两块奶油面包，顺便附上超长无空格串aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa测试折行。',
        createdAt: at - 120,
      },
    ];
    let plantStage = 'harvestable';
    await page.route(stateRoute, async route => {
      const real = await route.fetch(), data = await real.json();
      const patch = item => {
        if (item.id === 'square-board' || item.name === '灯塔公告留言板') {
          return { ...item, occupied: boardNotes.length, capacity: 16, notes: boardNotes };
        }
        if (item.id === 'plant' || item.name === '薄荷盆栽') {
          return { ...item, template: 'planter', hydrated: true, waterUnits: 2, stage: plantStage, moisture: 760 };
        }
        if (item.id === 'study-shelf' || item.name === '公共书架') {
          return {
            ...item,
            occupied: 2,
            capacity: 8,
            contents: [
              { id: 'pool', defId: 'book.tide_notes', name: '《潮池手记》' },
              { id: 'wind', defId: 'book.lighthouse_keeper', name: '《灯塔守夜人》' },
            ],
          };
        }
        if (item.id === 'cupboard' || item.name === '木柜') {
          return {
            ...item,
            opened: true,
            occupied: 2,
            capacity: 4,
            contents: [
              { id: 'cup-blue', defId: 'vessel.cup_blue', name: '蓝杯' },
              { id: 'cup-white', defId: 'vessel.cup_white', name: '白杯' },
            ],
          };
        }
        return item;
      };
      data.world.items = data.world.items.map(patch);
      if (Array.isArray(data.world.facilities)) data.world.facilities = data.world.facilities.map(patch);
      await route.fulfill({ response: real, json: data });
    });

    await tab('world');
    await refresh();
    await click('#list-tab');

    // Verify noteboard summary in #entities and full per-note rendering in #detail.
    await click('#entities button:has-text("灯塔广场")');
    const squareEntity = page.locator('#entities .entity').filter({ hasText: '灯塔广场' });
    const squareEntityText = await squareEntity.textContent();
    assert.match(squareEntityText, /灯塔公告留言板（留言 2\/16 · 最新：小羽<script>alert\(1\)<\/script>「<b>收到！<\/b>我带了一壶凉水和两块…」）/);
    assert.doesNotMatch(squareEntityText, /测试折行/);

    assert.equal(await page.locator('#detail .noteboard-record').count(), 1);
    assert.equal(await page.locator('#detail .noteboard-empty').count(), 0);
    assert.equal(await page.locator('#detail .note-card').count(), 2);
    assert.equal(await page.locator('#detail .note-card script, #detail .note-card b').count(), 0);

    const card1 = page.locator('#detail .note-card').nth(0);
    assert.equal(await card1.locator('.note-author').textContent(), '林溪');
    assert.ok((await card1.locator('.note-time').textContent()).trim().length >= 4);
    assert.equal(await card1.locator('.note-text').textContent(), '今晚潮池退潮早，大家记得带手电筒，还可以顺路去看看灯塔。');

    const card2 = page.locator('#detail .note-card').nth(1);
    assert.equal(await card2.locator('.note-author').textContent(), '小羽<script>alert(1)</script>');
    assert.ok((await card2.locator('.note-time').textContent()).trim().length >= 4);
    assert.equal(await card2.locator('.note-text').textContent(), '<b>收到！</b>我带了一壶凉水和两块奶油面包，顺便附上超长无空格串aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa测试折行。');
    await screenshot('m13-m3-noteboard');

    if (width === 390) {
      const prevSize = page.viewportSize();
      try {
        await page.setViewportSize({ width: 320, height: 568 });
        const narrowOverflow = await page.evaluate(() => {
          const d = document.getElementById('detail');
          const e = document.getElementById('entities');
          return {
            doc: document.documentElement.scrollWidth > innerWidth,
            detail: d.scrollWidth > d.clientWidth + 1,
            entities: e.scrollWidth > e.clientWidth + 1,
          };
        });
        assert.deepEqual(narrowOverflow, { doc: false, detail: false, entities: false });
      } finally {
        await page.setViewportSize(prevSize);
      }
    }

    // Verify plant growth stages in both #entities and #detail.
    await click('#entities button:has-text("海景露台")');
    const terraceEntity = page.locator('#entities .entity').filter({ hasText: '海景露台' });
    for (const [stageCode, stageText] of [
      ['seedling', '幼苗期'],
      ['growing', '生长期'],
      ['lush', '茂盛期'],
      ['harvestable', '可采收'],
    ]) {
      plantStage = stageCode;
      await refresh();
      for (const selector of [terraceEntity, page.locator('#detail')]) {
        // A five-second poll may have rendered the previous stage while the
        // refresh request was still in flight. Wait for this exact projection.
        await selector.filter({hasText:`已浇水 · ${stageText} · 水量 2 份`}).waitFor({state:'visible'});
        assert.match(await selector.textContent(), new RegExp(`薄荷盆栽.*已浇水 · ${stageText} · 水量 2 份`));
      }
    }

    // Verify container capacity and item names across both viewports.
    await click('#entities button:has-text("海边小屋 · 书房")');
    const studyEntity = page.locator('#entities .entity').filter({ hasText: '海边小屋 · 书房' });
    for (const selector of [studyEntity, page.locator('#detail')]) {
      assert.match(await selector.textContent(), /公共书架.*已放 2\/8 · 内含：《潮池手记》、《灯塔守夜人》/);
    }
    await click('#entities button:has-text("小厨房")');
    const kitchenEntity = page.locator('#entities .entity').filter({ hasText: '小厨房' });
    for (const selector of [kitchenEntity, page.locator('#detail')]) {
      assert.match(await selector.textContent(), /木柜.*已打开 · 已存 2\/4 · 内含：蓝杯、白杯/);
    }

    // Verify empty noteboard state in #detail and #entities.
    boardNotes = [];
    await refresh();
    await click('#entities button:has-text("灯塔广场")');
    assert.match(await squareEntity.textContent(), /灯塔公告留言板（留言 0\/16）/);
    assert.equal(await page.locator('#detail .note-card').count(), 0);
    assert.equal(await page.locator('#detail .noteboard-empty').textContent(), '暂无留言');
    await screenshot('m13-m3-noteboard-empty');

    await click('#map-tab');
    await page.unroute(stateRoute);
    await refresh();
    assert.equal(writes().length, reads);
    await tab('settings');
    console.log(`13-M3 noteboard, plant stages and containers verified at ${width}px`);
  }
  // 14-M3-A: Unlit public place must retain actor location and mark（当前无光照）instead of 暂无可见位置.
  {
    await page.route(stateRoute, async route => {
      const real = await route.fetch(), data = await real.json();
      data.world.places = data.world.places.map(site => site.id === 'terrace' ? {...site, light:false} : site);
      data.world.actors = [{id:'lin_01', placeId:'terrace', activity:'focus', activityLabel:'观察海面'}];
      await route.fulfill({response:real, json:data});
    });
    await tab('chat');
    await refresh();
    await openThreadOnMobile();
    if (width === 390) await click('#thread-more');
    const darkSummary = await page.textContent(summary);
    assert.match(darkSummary,/海景露台（当前无光照）/);
    assert.doesNotMatch(darkSummary,/暂无可见位置/);
    if (width === 390) await click('#close');
    await tab('world');
    await click('.marker:has-text("海景露台")');
    const darkDetail = await page.textContent('#detail');
    assert.match(darkDetail,/当前无光照/);
    assert.match(darkDetail,/林溪.*观察海面/s);
    assert.doesNotMatch(darkDetail,/暂无可见角色/);
    await screenshot('m14-dark-public-place');
    await page.unroute(stateRoute);
    await refresh();
    assert.equal(writes().length, reads);
    await tab('settings');
    console.log(`14-M3-A dark public place visibility verified at ${width}px`);
  }
  // Exercise the sensitive flows against in-memory projections only. No platform request leaves the page.
  const personalState = async route => {
    const real = await route.fetch(), data = await real.json();
    for (const p of data.people) p.growth = {authority:`owner-${p.id}`,views:Object.fromEntries(
      ['profile','memory','plans','diary','memos','growth','relations'].map(tab=>[tab,`view-${tab}`]))};
    await route.fulfill({response:real,json:data});
  };
  const projectionPage = (route,items,nextCursor=null) => {
    const {schemaVersion,tab,cursor} = route.request().postDataJSON();
    assert.equal(schemaVersion,2);
    return route.fulfill({json:{items:items.map(({title,text,source,at,status},i)=>({title,text,source,at,status,
      category:tab,precision:at==null?'unknown':'exact',anchorRef:`${tab}-${cursor}-${i}`})),
      prevCursor:cursor?'prev':null,nextCursor,viewVersion:`view-${tab}`,state:items.length?'ready':'empty'}});
  };
  async function verifyPanels() {
    assert.equal(await page.locator('#categories button').count(),7);
    assert.equal(await page.locator('#role-list .avatar').count(),2);
    await category('town'); await screenshot('town-management');
    await category('status'); await screenshot('runtime');
    const [stateResponse] = await Promise.all([response('state'),click('#status-refresh')]);
    const fixture = await stateResponse.json();
    const owner = fixture.people[0];
    const beforeRead = writes().length;
    await page.route(stateRoute,personalState); await refresh();
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await page.route(base+'growth',async route => {
      const {id,tab,cursor} = route.request().postDataJSON();
      if (tab === 'diary' && id === owner.id) await delayed;
      const items = tab === 'plans' ? [] : [{at,title:id+' · '+tab,text:cursor ? '上一页' : '<b>合成记录</b>',source:'合成来源',status:'已记录'}];
      await projectionPage(route,items,!cursor && tab === 'memory' ? 'older' : null);
    });
    await tab('chat'); await openThreadOnMobile(); if (width === 390) { await click('#thread-more'); await click('#info-growth'); } else await click('#open-growth');
    await page.waitForSelector('#growth-items .record');
    assert.deepEqual(bodies('growth').at(-1),{id:'lin_01',tab:'profile',schemaVersion:2,cursor:null});
    await click('[data-tab=memory]'); await click('#more-growth');
    await page.waitForSelector('#growth-items .record:has-text("上一页")');
    assert.equal(bodies('growth').at(-1).cursor,'older');
    assert.equal(await page.locator('#growth-items b').count(),0);
    assert.match(await page.textContent('#growth-items'),/合成来源/);
    await screenshot('growth');
    assert.equal(await page.locator('#growth-items button').count(),0);
    await click('[data-tab=plans]'); await page.waitForSelector('#growth-status:has-text("没有可见记录")');
    await Promise.all([page.waitForRequest(base+'growth'),click('[data-tab=diary]')]);
    await click('#role-list button:nth-child(2)'); await page.waitForSelector('#growth-items :text-is("yu_02 · diary")');
    release(); await refresh();
    assert.doesNotMatch(await page.textContent('#growth-items'),/lin_01/);
    await click('#refresh-growth'); await page.waitForSelector('#growth-items :text-is("yu_02 · diary")');
    assert.doesNotMatch(await page.textContent('#growth-items'),/lin_01/);
    await category('channels');
    assert.equal(await page.locator('#growth-items .record').count(),0);
    await page.unroute(base+'growth');
    await page.unroute(stateRoute,personalState); await refresh();
    await selectPerson('lin_01');

    const syntheticCode = 'fixture-1234';
    const privateBot = {channel:'qq',configurable:true,configured:false,available:false,connected:false,status:'DISCONNECTED'};
    const video = {...privateBot,channel:'bilibili'};
    let synced = false;
    const projection = route => route.fulfill({json:fixture});
    await page.route(stateRoute, async route => {
      if (!synced) {
        synced = true;
        const real = await route.fetch();
        Object.assign(fixture, await real.json(), {channelAdmin:'setup'});
        fixture.people[0].channels = [privateBot,video];
        return route.fulfill({response:real, json:fixture});
      }
      return projection(route);
    });
    await page.route(base+'connection',route => {
      const {channel,remove} = route.request().postDataJSON();
      fixture.channelAdmin = 'required';
      Object.assign(channel === 'qq' ? privateBot : video,{available:!remove,configured:!remove});
      return projection(route);
    });
    await page.route(base+'channel',route => {
      const {action} = route.request().postDataJSON();
      Object.assign(video,{connected:false,status:action === 'check' ? 'CHECKING' : 'CONNECTING'});
      return projection(route);
    });
    await page.route(base+'qr',route => route.fulfill({json:{qr:'data:image/png;base64,'+png}}));
    await refresh(); await fill('adminCode',syntheticCode); await fill('confirmCode','not-same');
    await click('[data-channel=qq] button:has-text("添加平台")');
    assert.match(await page.textContent('#connection-form'),/专用账号.*q\.qq\.com.*此机器人应用.*QQ 号/);
    await fill('appId','10001'); await fill('appSecret','fixture-only'); await page.check('#sandbox');
    await fill('privateIds','synthetic_a，synthetic_b'); await click('#save-connection');
    assert.equal(writes().length,beforeRead);
    assert.match(await page.textContent('#channel-error'),/不一致/);
    await fill('confirmCode',syntheticCode);
    await screenshot('add-qq');
    const connectionKeys = ['id','channel','remove','adminCode'];
    const bot = await command('#save-connection','connection',[...connectionKeys,'appId','appSecret','sandbox','privateIds','shareTarget']);
    assert.equal(bot.b.adminCode,syntheticCode); assert.equal(bot.b.id,'lin_01'); assert.equal(bot.b.sandbox,true);
    assert.deepEqual(bot.b.privateIds,['synthetic_a','synthetic_b']); assert.equal(bot.b.shareTarget,'');
    assert.equal(await page.locator('#appSecret,#confirmCode').count(),0);
    await fill('adminCode',syntheticCode);
    await page.route(base+'connection',route => route.fulfill({status:422,json:{error:'CHANNEL_PASSWORD'}}),{times:1});
    await click('[data-channel=qq] button:has-text("移除配置")');
    await click('#accept'); await page.waitForSelector('#channel-error:has-text("渠道管理密码错误")');
    assert.equal(await page.inputValue('#adminCode'),'');
    await fill('adminCode',syntheticCode);
    await click('[data-channel=qq] button:has-text("移除配置")');
    const removed = await command('#accept','connection',connectionKeys);
    assert.equal(removed.b.remove,true);
    await click('[data-channel=bilibili] button:has-text("添加平台")'); await page.check('#browse');
    const videoSettings = await command('#save-connection','connection',[...connectionKeys,'remember','browse']);
    assert.equal(videoSettings.b.browse,true); assert.equal(videoSettings.b.remember,false);
    await click('[data-channel=bilibili] button:text-is("连接")');
    const channelKeys = ['personaId','channel','action','adminCode'];
    const qrCount = bodies('qr').length, channelCount = bodies('channel').length;
    await command('#accept','channel',channelKeys);
    assert.equal(bodies('qr').length,qrCount);
    assert.match(await page.textContent('[data-channel=bilibili] .pill'),/连接中/);
    video.status = 'PENDING'; await refresh();
    await page.waitForSelector('#qr-view .login-qr');
    assert.deepEqual(bodies('qr').at(-1),{id:'lin_01',version:fixture.version,adminCode:syntheticCode});
    await screenshot('login-pending');
    await page.waitForSelector('[data-channel=bilibili] .pill:text-is("检测中")');
    assert.ok(await page.isVisible('#qr-view .login-qr'));
    assert.equal(await page.locator('[data-channel=bilibili] button:text-is("检测连接")').count(),0);
    // Let one automatic check interval pass while the server is still checking.
    await page.waitForTimeout(5200);
    assert.equal(bodies('channel').length,channelCount+2);
    video.status = 'PENDING'; await refresh();
    await page.waitForSelector('[data-channel=bilibili] .pill:text-is("检测中")');
    assert.equal(bodies('channel').length,channelCount+3);
    assert.equal(bodies('qr').length,qrCount+1);
    assert.ok(await page.isVisible('#qr-view .login-qr'));
    Object.assign(video,{connected:true,status:'CONNECTED'}); await refresh();
    await page.waitForSelector('[data-channel=bilibili] .pill:text-is("已连接")');
    assert.equal(bodies('channel').at(-1).action,'check');
    assert.equal(bodies('channel').at(-1).adminCode,syntheticCode);
    assert.equal(await page.locator('.login-qr').count(),0);
    await selectPerson('yu_02'); assert.equal(await page.inputValue('#adminCode'),'');
    await selectPerson('lin_01'); await fill('adminCode',syntheticCode);
    Object.assign(video,{connected:false,status:'EXPIRED'});
    await refresh();
    assert.ok(await page.isVisible('[data-channel=bilibili] button:text-is("解除绑定")'));
    assert.match(await page.textContent('[data-channel=bilibili]'),/先解除绑定再重新连接/);
    assert.equal(await page.locator('[data-channel=bilibili] button:text-is("重新连接")').count(),0);
    video.status = 'PENDING'; await refresh();
    await click('#show-qr'); await page.waitForSelector('#qr-view .login-qr');
    await category('profile'); assert.equal(await page.locator('input[type=password]').count(),0);
    assert.equal(await page.evaluate(() => localStorage.length+sessionStorage.length),0);
    assert.equal(await page.locator('.login-qr').count(),0);
    await verifyLedger(fixture);
    assert.equal(bodies('channel').length,channelCount+3);
    for (const path of ['connection','channel','qr','state']) await page.unroute(base+path);
    await refresh();
  }
  async function verifyLedger(fixture) {
    const owner = fixture.people[0];
    const historyModel = 'fixture/archive-model';
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    await page.route(base+'ledger',async route => {
      const {id,kind,model,before} = route.request().postDataJSON();
      if (id !== owner.id) return route.fulfill({json:{items:[],models:['other/model'],more:false,next:0}});
      if (kind === 'base') await wait;
      const at = Date.UTC(2025,0,2,before ? 0 : 23,59)/1000;
      const items = [{at,kind:kind === 'base' ? 'base' : 'leisure',model:model || historyModel,cost:0.001,state:'settled'}];
      await route.fulfill({json:{items,models:[historyModel,flash],more:!before,next:before ? 0 : 73}});
    });
    await refresh(); await category('models');
    assert.equal(await page.locator('#categories [aria-controls="usage-panel"],#budget-form,#save-budget').count(),0);
    assert.equal(bodies('budget').length,0);
    await click('#ledger-panel summary');
    await page.waitForSelector('#ledger .record');
    assert.match(await page.textContent('#ledger-owner'),/lin_01/);
    const prior = writes().length;
    await select('ledger-filter','leisure'); await select('ledger-model',historyModel);
    await fill('ledger-from','2025-01-02'); await fill('ledger-to','2025-01-01');
    await click('#ledger-search'); assert.match(await page.textContent('#ledger-status'),/早于/);
    await fill('ledger-to','2025-01-02'); await click('#ledger-search');
    await page.waitForSelector('#ledger .record');
    const filters = {id:owner.id,kind:'leisure',model:historyModel,from:'2025-01-02',to:'2025-01-02',version:fixture.version};
    assert.deepEqual(bodies('ledger').at(-1),{...filters,before:0});
    assert.match(await page.textContent('#ledger'),/自主活动.*2025-01-02 23:59/s);
    await click('#ledger-next'); await page.waitForSelector('#ledger .record');
    assert.deepEqual(bodies('ledger').at(-1),{...filters,before:73});
    assert.match(await page.textContent('#ledger'),/2025-01-02 00:59/);
    assert.ok(await page.isDisabled('#ledger-next'));
    await screenshot('ledger-filters');
    await click('#ledger-prev'); await page.waitForSelector('#ledger .record');
    assert.deepEqual(bodies('ledger').at(-1),{...filters,before:0});
    await Promise.all([page.waitForRequest(base+'ledger'),select('ledger-filter','base')]);
    await selectPerson('yu_02'); await page.waitForSelector('#ledger .empty');
    assert.deepEqual(bodies('ledger').at(-1),{id:'yu_02',kind:'all',model:'',from:'',to:'',before:0,version:fixture.version});
    const late = response('ledger'); release(); await (await late).finished();
    assert.equal(await page.locator('#ledger .record').count(),0);
    assert.doesNotMatch(await page.textContent('#ledger-model'),/archive-model/);
    assert.equal(writes().length,prior);
    await click('#ledger-panel summary');
    await category('profile'); await selectPerson('lin_01');
    await page.unroute(base+'ledger');
  }
  await verifyPanels();
  // M3 growth panel read-only verification: persona_cognitions & cognition_summaries.
  {
    const beforeGrowthReads = writes().length;
    await page.route(stateRoute,personalState); await refresh();
    await page.route(base+'growth', async route => {
      const {tab} = route.request().postDataJSON();
      const map = {
        profile: [
          {at:null, title:'小镇角色档案', text:'海边小镇的守灯人', source:'小镇角色设定', status:null, room:null},
          {at, title:'本人稳定认知 · 自我称呼', text:'莉莉<b>XSS</b>', source:'跨场景稳定认知 · 只读', status:null, room:null},
        ],
        relations: [{at, title:'本人关系认知', text:'主人：小舟', source:'跨场景关系认知 · 只读', status:null, room:null}],
        growth: [{at, title:'入睡记忆整理摘要', text:'今天约定了海边散步。\n标签：散步、海边', source:'入睡阶段摘要 · 只读', status:null, room:null}],
      };
      await projectionPage(route,map[tab] || []);
    });
    await category('growth');
    await click('[data-tab=profile]');
    await page.waitForSelector('#growth-items .record:has-text("本人稳定认知")');
    assert.equal(await page.isVisible('#growth-cognitions'),false);
    const itemsText = await page.textContent('#growth-items');
    assert.match(itemsText,/小镇角色档案.*海边小镇的守灯人.*小镇角色设定.*莉莉<b>XSS<\/b>.*跨场景稳定认知 · 只读/s);
    assert.equal(await page.locator('#growth-items b').count(),0);
    await click('[data-tab=growth]');
    await page.waitForSelector('#growth-items .record:has-text("入睡记忆整理摘要")');
    assert.match(await page.textContent('#growth-items'), /今天约定了海边散步。.*标签：散步、海边.*入睡阶段摘要 · 只读/s);
    await click('[data-tab=relations]');
    await page.waitForSelector('#growth-items .record:has-text("本人关系认知")');
    assert.match(await page.textContent('#growth-items'), /主人：小舟.*跨场景关系认知 · 只读/);
    assert.equal(await page.locator('#growth-panel button:not(#refresh-growth,#more-growth,#prev-growth,#new-growth,#growth-tabs button)').count(), 0);
    assert.doesNotMatch(await page.textContent('#growth-panel'), /编辑|新增|添加|删除|修改记忆/);
    await screenshot('m3-growth-readonly');
    await category('profile');
    await page.unroute(base+'growth');
    await page.unroute(stateRoute,personalState); await refresh();
    assert.equal(writes().length, beforeGrowthReads);
  }
  // Exercise packaged routes against a private temporary archive after removing the mock responses.
  await category('growth');await click('[data-tab=profile]');
  await page.waitForSelector('#growth-items .record:has-text("小镇角色档案")');
  await click('[data-tab=memory]');
  await page.waitForSelector('#growth-items .record:has-text("对话原文")');
  await screenshot('shared-memory');
  await category('channels');
  const code='only-in-preview';
  for (const channel of ['qq','bilibili']) {
    await fill('adminCode',code);
    if (channel === 'qq') await fill('confirmCode',code);
    await click(`[data-channel=${channel}] button:has-text("添加平台")`);
    if (channel === 'qq') {
      await fill('appId','1001234');await fill('appSecret','synthetic-secret');await fill('privateIds','demo_fixture');
    }
    const fields = ['id','channel','remove','adminCode'];
    const configured = await command('#save-connection','connection',[...fields,...(channel==='qq' ? ['appId','appSecret','sandbox','privateIds','shareTarget'] : ['remember','browse'])]);
    assert.equal(configured.result.channelAdmin,'required');
    assert.ok(!JSON.stringify(configured.result).includes('synthetic-secret'));
    await fill('adminCode',code);
    await click(`[data-channel=${channel}] button:has-text("移除配置")`);
    const removal = await command('#accept','connection',fields);
    assert.equal(removal.result.people[0].channels.find(c=>c.channel===channel).configured,false);
  }
  await category('profile');
  await screenshot('roles');
  await click('#edit-profile');
  assert.equal(await page.isVisible('#cards'),false);
  assert.equal(await page.isVisible('#training'),false);
  await fill('name','林小溪');
  await command('#save-person','profile',['id','name','address','avatar']);
  await category('models');
  assert.equal(await page.inputValue('#chatModel'),flash);
  assert.equal(await page.inputValue('#lifeModel'),flash);
  await select('chatModel',pro);
  await select('thinking','high'); await page.check('#sharing');
  await selectPerson('yu_02');
  assert.equal(await page.isChecked('#sharing'),false);
  assert.equal(await page.inputValue('#chatModel'),flash);
  await selectPerson('lin_01');
  assert.equal(await page.inputValue('#thinking'),'high');
  const keys = ['id','sharing','thinking','chatModel','lifeModel'];
  await page.route(base+'settings',route => route.fulfill({status:409,json:{error:'STALE_VERSION'}}),{times:1});
  await click('#save-settings');
  await page.waitForSelector('#limits-conflict button:enabled');
  assert.ok(await page.isDisabled('#save-settings'));
  assert.equal(bodies('settings').length,1);
  assert.equal(await page.inputValue('#thinking'),'high');
  await click('#limits-conflict button');
  const saved = await command('#save-settings','settings',keys);
  assert.equal(saved.b.id,'lin_01'); assert.equal(saved.b.sharing,true);
  assert.equal(saved.b.chatModel,pro); assert.equal(saved.b.lifeModel,flash);
  assert.match(await page.textContent('#chat-cost'),/聊天.*实际用量计费/);
  assert.match(await page.textContent('#life-cost'),/自主活动.*实际用量计费/);
  assert.equal(await page.locator('#categories [aria-controls="usage-panel"],#budget-form,#save-budget').count(),0);
  assert.equal(bodies('budget').length,0);
  await screenshot('settings');
  await click('#ledger-panel summary');
  await page.waitForSelector('#ledger .record,#ledger .empty');
  await select('ledger-filter','leisure');
  await page.waitForSelector('#ledger .record,#ledger .empty');
  assert.doesNotMatch(await page.textContent('#ledger'),/聊天/);
  await select('ledger-filter','all');
  await page.waitForSelector('#ledger .record,#ledger .empty');
  await screenshot('ledger');
  await click('#ledger-panel summary');
  await category('export');
  await screenshot('export');
  const [download]=await Promise.all([page.waitForEvent('download'),click('#export-data')]);
  const personal=JSON.parse(readFileSync(await download.path(),'utf8'));
  assert.equal(personal.format,'ema-personal-v1');
  assert.equal(personal.people[0].name,'林小溪');
  assert.ok(personal.messages.some(m=>m.room==='public'));
  assert.doesNotMatch(JSON.stringify(personal),/"(?:pair|x-ema-pair|authorization|cookie)":/i);
  assert.deepEqual(bodies('export'),[{version:saved.result.version}]);
  await download.delete();

  await category('models');
  await selectPerson('yu_02');
  await select('lifeModel',pro);
  await select('thinking','low');
  const other = await command('#save-settings','settings',keys);
  assert.equal(other.b.id,'yu_02');
  assert.equal(other.b.chatModel,flash); assert.equal(other.b.lifeModel,pro);
  await checkFetches();
  await page.reload(); await entered(); await tab('settings'); await category('models');
  assert.equal(await page.inputValue('#chatModel'),pro);
  assert.equal(await page.inputValue('#lifeModel'),flash);
  assert.equal(await page.inputValue('#thinking'),'high');
  await selectPerson('yu_02'); await refresh();
  assert.equal(await page.inputValue('#chatModel'),flash);
  assert.equal(await page.inputValue('#lifeModel'),pro);

  // Show a narrower set of capabilities without changing the preview's configuration.
  const limited = other.result.models.filter(m => m.id === flash).map(m => ({...m,thinking:['max','low']}));
  await page.route(stateRoute,route => overlay(route,{models:limited}));
  await refresh();
  assert.equal(await page.inputValue('#lifeModel'),pro);
  assert.match(await page.textContent('#life-cost'),/不可用/);
  await tab('chat');
  await openThreadOnMobile('#contacts .contact:nth-child(3)');
  assert.ok(await page.isEnabled('#draft'));
  await selectPerson('lin_01');
  assert.ok(await page.isDisabled('#draft')); assert.ok(await page.isDisabled('#send'));
  assert.equal(await page.isVisible('#chat-hint'), true);
  assert.match(await page.textContent('#chat-hint'),/聊天模型不可用/);
  await screenshot('missing-chat');
  await tab('settings');
  assert.equal(await page.inputValue('#chatModel'),pro);
  assert.match(await page.textContent('#chatModel option:checked'),/不可用/);
  await select('chatModel',flash);
  assert.deepEqual(await page.locator('#thinking option').evaluateAll(opts => opts.map(o => o.value)),['low','max']);
  assert.equal(await page.inputValue('#thinking'),'low');
  assert.match(await page.textContent('#life-thinking'),/最低.*低/);
  await page.unroute(stateRoute);

  // Unavailable models retain the saved IDs when only other settings are edited.
  await page.route(stateRoute,route => overlay(route,{available:false,models:[]}));
  await checkFetches(); await page.reload(); await entered();
  await openThreadOnMobile();
  assert.ok(await page.isDisabled('#draft'));
  assert.equal(await page.isVisible('#chat-hint'), true);
  assert.match(await page.textContent('#chat-hint'),/Penguin 设置/);
  await tab('settings'); await category('models');
  assert.match(await page.textContent('#model-status'),/Penguin 设置/);
  for (const id of ['chatModel','lifeModel','thinking']) assert.ok(await page.isDisabled('#'+id));
  await screenshot('offline-models');
  await selectPerson('yu_02');
  await page.check('#sharing');
  const retained = await command('#save-settings','settings',keys);
  assert.equal(retained.b.chatModel,flash); assert.equal(retained.b.lifeModel,pro);
  assert.equal(retained.b.thinking,other.b.thinking);
  assert.equal(retained.b.sharing,true);
  await page.unroute(stateRoute); await refresh();
  await selectPerson('lin_01');

  await tab('chat');
  // Simulate the I04 projections independently of provider pricing and the current UTC bucket.
  async function verifyCosts() {
    const when = 1751396400;
    let fixture;
    // The settings receipt predates the refresh above. Overlay costs on the
    // current authorized snapshot, keeping its version and watermark intact.
    await page.route(stateRoute,async route => {
      if (!fixture) {
        const current = await route.fetch();
        assert.equal(current.status(),200);
        fixture = await current.json();
        fixture.available = true;
        fixture.unknown = 2;
        fixture.shared = {attempts:5,spent:0.16,month:0.2,monthReserved:0.05,pending:0.07};
      }
      await route.fulfill({json:fixture});
    });
    await page.route(base+'ledger',route => route.fulfill({json:{models:[pro],more:false,next:0,items:[
      {at:when,kind:'base',state:'unknown',cost:0.03,model:pro},
      {at:when,kind:'leisure',state:'settled',cost:0.01,model:flash},
    ]}}));
    await refresh();
    assert.ok(await page.isEnabled('#draft'));
    assert.doesNotMatch(await page.textContent('#chat-hint'),/暂停|上限|额度/);
    await tab('settings'); await category('models');
    assert.equal(await page.locator('#categories [aria-controls="usage-panel"],#budget-form,#save-budget,#open-budget,#chat-budget').count(),0);
    assert.doesNotMatch(await page.textContent('.setting-menu'),/预算|额度/);
    assert.match(await page.textContent('#cost-observer'),/未设置用户费用或次数上限.*聊天与自主活动可能持续产生实际费用/s);
    const summary = await page.textContent('#cost-summary');
    for (const [label,value] of [['今日已结算','$0.160000'],['本月已结算','$0.200000'],['本月预留占用','$0.050000'],['待核对占用','$0.070000']]) {
      assert.ok(summary.includes(label) && summary.includes(value),summary);
    }
    assert.match(await page.textContent('#cost-note'),/5 次模型尝试.*2 笔待核对.*预留与待核对占用不是已结算费用/);
    await click('#ledger-panel summary');
    await page.waitForSelector('#ledger .record');
    const detail = await page.textContent('#ledger');
    assert.match(detail,/聊天.*待核对.*待核对占用 \$0.030000.*尚未确认结算/s);
    assert.match(detail,/自主活动.*已结算.*实际费用 \$0.010000/s);
    assert.doesNotMatch(detail,/待核对占用 \$0.030000[^]*实际费用 \$0.030000/);
    const [owner] = fixture.people;
    const previousBudgetPosts = bodies('budget').length;
    await page.route(base+'settings',route => {
      const body = route.request().postDataJSON();
      owner.settings = {thinking:body.thinking,sharing:body.sharing,chatModel:body.chatModel,lifeModel:body.lifeModel};
      fixture.version += 1;
      fixture.world.watermark.version = fixture.version;
      return route.fulfill({json:{...fixture,receiptId:'synthetic-settings-receipt'}});
    },{times:1});
    await select('chatModel',flash);
    const changed = await command('#save-settings','settings',['id','sharing','thinking','chatModel','lifeModel']);
    assert.deepEqual(Object.keys(changed.b).sort(),['chatModel','id','lifeModel','requestId','sharing','thinking','version'].sort());
    assert.deepEqual(Object.keys(changed.result.people[0].settings).sort(),['chatModel','lifeModel','sharing','thinking']);
    assert.equal(bodies('budget').length,previousBudgetPosts);
    await screenshot('cost-observer');
    await checkFetches();
    await page.unroute(stateRoute); await page.unroute(base+'ledger'); await page.unroute(base+'settings');
    await page.reload(); await entered();
  }
  await verifyCosts();
  await checkHostDefense();
  await openThreadOnMobile();
  await fill('draft','断线草稿');
  await page.route(stateRoute,route => route.abort(),{times:1});
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForSelector('#notice:visible');
  assert.ok(await page.isDisabled('#send'));
  await screenshot('disconnected');
  await refresh();
  assert.equal(await page.inputValue('#draft'),'断线草稿');
  await page.route(stateRoute,route => overlay(route,{available:false,unknown:1}));
  await refresh();
  assert.ok(await page.isDisabled('#draft'));
  if (width === 390) await click('#chat-back');
  await click('#contacts .contact:first-child');
  assert.ok(await page.isEnabled('#draft'));
  await page.unroute(stateRoute);
  const beforeLock = writes().length;
  async function cleared() {
    assert.equal(await page.locator('#app>*,#history,.moment,.login-qr,#draft').count(),0);
    assert.doesNotMatch(await page.textContent('body'),/林小溪|山海图书馆|断线草稿|配对/);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length),0);
  }
  async function retryAfter(status) {
    await page.waitForSelector('#access-dialog[open] #retry:enabled');
    await cleared();
    assert.match(await page.textContent('#access-message'),status === 401 ? /Penguin.*登录/ : /没有.*权限/);
    await screenshot(`access-${status}`);
    const [r] = await Promise.all([response('state'),click('#retry')]);
    assert.equal(r.status(),200);
    await entered();
    assert.equal(await page.inputValue('#draft'),'');
    assert.equal(await page.getAttribute('#contacts .contact:nth-child(2)','aria-pressed'),'true');
  }
  await page.route(stateRoute,route => route.fulfill({status:401,body:''}),{times:1});
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await retryAfter(401);
  await tab('settings'); await category('models');
  assert.equal(await page.locator('#categories [aria-controls="usage-panel"],#budget-form').count(),0);
  assert.equal(await page.isChecked('#sharing'),true);
  await tab('world');
  await page.waitForSelector('.marker:has-text("木屋")');
  await tab('chat');await openThreadOnMobile();if (width === 390) { await click('#thread-more'); await click('#info-review'); } else await click('#review');await page.waitForSelector('#archive:visible');
  await page.route(stateRoute,route=>route.fulfill({status:403,json:{error:'FORBIDDEN'}}),{times:1});
  await retryAfter(403);

  await page.route(base+'ledger',route => route.fulfill({status:403,json:{error:'FORBIDDEN'}}),{times:1});
  await tab('settings'); await category('models');
  if (!(await page.locator('#ledger-panel').evaluate(details => details.open))) await click('#ledger-panel summary');
  await retryAfter(403);

  // Simulate a bfcache restore. The cached view must be empty before revalidation.
  await openThreadOnMobile();
  await fill('draft','离开前的草稿');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
  await cleared();
  await page.route(stateRoute,route => route.fulfill({status:401,body:''}),{times:1});
  const [restored] = await Promise.all([response('state'),page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))]);
  assert.equal(restored.status(),401);
  await retryAfter(401);
  assert.equal(writes().length,beforeLock);

  // Losing access mid-submit must also release the inert UI and discard the edit.
  await tab('settings'); await category('models'); await page.uncheck('#sharing');
  await page.route(base+'settings',route => route.fulfill({status:403,body:''}),{times:1});
  await click('#save-settings'); await retryAfter(403);
  await tab('settings'); await category('models');
  assert.equal(await page.isChecked('#sharing'),true);
  assert.equal(writes().length,beforeLock+1);

  // Losing access during an original-key lookup also discards its correlation.
  await tab('world'); await prepare('seat','未确认的座位');
  await page.route(base+'build',route => route.abort(),{times:1});
  await click('#confirm-build'); await page.waitForSelector('#check-build:enabled');
  await page.route(base+'receipt',route => route.fulfill({status:403,body:''}),{times:1});
  await click('#check-build'); await retryAfter(403);
  await tab('world'); await click('#build');
  assert.ok(await page.isVisible('#construction'));
  assert.equal(await page.inputValue('#building-name'),'');
  await click('#close'); await tab('chat');
  assert.equal(writes().length,beforeLock+2);

  await checkFetches();
  // A damaged, expired or foreign tab entry cannot authorize even a receipt lookup.
  const readCount = bodies('receipt').length;
  const foreign = (storedBuild.scope[0] === '0' ? '1' : '0') + storedBuild.scope.slice(1);
  for (const raw of ['{', JSON.stringify({...storedBuild,scope:foreign}),
    JSON.stringify({...storedBuild,timestamp:Date.now()-86400001}), JSON.stringify({...storedBuild,pages:[]})]) {
    await page.evaluate(([key,value]) => sessionStorage.setItem(key,value),[recoveryKey,raw]);
    await page.reload(); await entered();
    assert.equal(bodies('receipt').length,readCount);
  }
  // Explicit abandonment discards the old key but does not submit a replacement.
  await page.evaluate(([key,value]) => sessionStorage.setItem(key,value),[recoveryKey,JSON.stringify(storedBuild)]);
  await page.route(base+'receipt',route => route.abort(),{times:1});
  await page.reload(); await page.waitForSelector('#sheet-error:has-text("仍未知")');
  await click('#new-build'); await page.waitForSelector('#construction');
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length),0);
  assert.equal(await page.inputValue('#building-name'),'');
  await click('#close');
  await page.evaluate(() => Object.defineProperty(window,'sessionStorage',{get() { throw new Error('disabled'); }}));
  await click('#restock'); await page.waitForSelector('#notice:has-text("未提交")');
  assert.equal(writes().length,beforeLock+2);
  await page.reload(); await entered();
  assert.deepEqual(bodies('receipt').slice(readCount),[{requestId:lost.requestId}]);

  // A template alone is sufficient, including the avatar. Reuse suggests a free identifier.
  await clickAddPerson(); await chooseCard('aoi_rei');
  const preset = await command('#save-person','create',[...creation,'templateRef']);
  assert.match(preset.b.templateRef,/^[a-f0-9]{64}$/);
  assert.equal(preset.b.id,'aoi_rei');
  assert.match(preset.b.avatar,/^data:image\/png;base64,/);
  assert.ok(preset.b.name && preset.b.address && preset.b.profile);
  await clickAddPerson(); await chooseCard('aoi_rei');
  assert.notEqual(await page.inputValue('#identifier'),'aoi_rei');
  assert.ok(await page.locator('#persona').evaluate(form => form.checkValidity()));
  await click('#close');
  await checkFetches();
  assert.ok(requests.every(r => !r.custom));
  assert.equal(new Set(writes().map(r => r.body.requestId)).size,writes().length);
  assert.ok(requests.every(r => !r.body || !('adminCode' in r.body) || ['qr','channel','connection'].includes(r.path)));
  assert.ok(requests.every(r => !r.body || !('appSecret' in r.body) || r.path === 'connection'));
  assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
  console.log('town browser verified',width,'px');
}

async function worldLibraryFlow(width) {
  const app = await preview({town:true,multiworld:true});
  const page = await browser.newPage({viewport:{width,height:850},locale:'zh-CN',hasTouch:width<500,serviceWorkers:'block'});
  const base = app.origin+'/api/town/';
  const errors = [], writes = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  page.on('response',r => { if (r.status()>=400) errors.push(`${r.url()} ${r.status()}`); });
  page.on('request',r => {
    if (r.url().startsWith(base) && r.method()==='POST') {
      writes.push({path:r.url().slice(base.length),world:r.headers()['x-ema-world'],body:r.postDataJSON()});
    }
  });
  const posts = path => writes.filter(r => r.path===path);
  const button = name => page.getByRole('button',{name,exact:true});
  const click = name => button(name).click();
  const library = async () => (await page.request.get(base+'worlds')).json();
  const worlds = async () => (await library()).worlds;
  async function previewPreset({name,tagline,loreSummary,version}) {
    const card = page.getByRole('article').filter({has:page.getByRole('heading',{name,exact:true})});
    assert.equal(await card.locator('p').innerText(),tagline);
    await card.getByRole('button',{name:`预览世界「${name}」`,exact:true}).click();
    assert.equal(await page.innerText('.world-preview h2'),name);
    const text = await page.innerText('.world-preview');
    assert.ok(text.includes(loreSummary) && text.includes(version));
    await layout('preview '+name);
  }
  async function createPreset(preset) {
    await click('选择预设世界卡');
    await previewPreset(preset);
    await page.screenshot({path:join(out,`${preset.id}-preview-${width}.png`)});
    await click('确认创建世界');
    await page.waitForSelector('#first');
    assert.equal(await page.innerText('#welcome h1'),preset.name+' · 还没有居民');
    const {body} = posts('world/create').at(-1);
    assert.deepEqual(body,{requestId:body.requestId,presetId:preset.id,version:preset.version});
    assert.deepEqual((await worlds()).filter(w => w.packId===preset.id).map(w => w.residents),[0]);
  }
  const entry = id => page.locator(`.world-entry[data-world="${id}"]`);
  const enterWorld = id => entry(id).getByRole('button',{name:'进入世界'}).click();
  const saveRole = async () => {
    await page.click('#save-only');
    await page.waitForSelector('#sheet:not([open])',{state:'attached'});
  };
  const outbound = {chatModel:pro,lifeModel:flash,thinking:'high',sharing:true};
  const returning = {chatModel:flash,lifeModel:pro,thinking:'max',sharing:false};
  async function friendSettings(expected,next) {
    await page.click('nav [data-view=settings]');
    await page.locator('#role-list button').filter({hasText:'小月'}).click();
    await page.click('#categories [aria-controls="models-panel"]');
    const note = page.locator('#friend-settings-note');
    await page.locator('#sharing').scrollIntoViewIfNeeded();
    assert.ok(await note.isVisible());
    assert.match(await note.innerText(),/聊天模型、日常行动模型、聊天思考强度和朋友圈开关.*跟随这位朋友.*是否在当前世界分享由她决定.*旧动态留在原来的世界/);
    assert.deepEqual({
      chatModel:await page.inputValue('#chatModel'),lifeModel:await page.inputValue('#lifeModel'),
      thinking:await page.inputValue('#thinking'),sharing:await page.isChecked('#sharing'),
    },expected);
    await layout('friend settings');
    if (!next) return;
    for (const key of ['chatModel','lifeModel','thinking']) await page.selectOption('#'+key,next[key]);
    await page.setChecked('#sharing',next.sharing);
    await page.click('#save-settings');
    await page.getByText('设置已保存',{exact:true}).waitFor();
  }
  async function layout(stage) {
    const overflow = await page.evaluate(() => {
      const elements = [document.documentElement,...document.querySelectorAll('#app,main,.world-library .panel,.world-notices,.design-row,.world-library button,.toolbar,#limits,.models,.save-row,#sheet[open],.sheet-body,.transfer-menu,#transfer,.transfer-route,#transfer button')];
      return elements.filter(el => el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el => [el.id||el.className,el.clientWidth,el.scrollWidth]);
    });
    assert.deepEqual(overflow,[],`${stage} at ${width}px ${JSON.stringify(overflow)}`);
  }
  const incomplete = {ledgerIssue:'INCOMPLETE_LEDGER',denied:true,remaining:0,spent:3.2,pending:0.2,review:true};
  const ledgerWarning = '应用账目不完整，已暂停所有世界的新增付费调用。请核对档案与备份。';
  async function checkBudgetWarning(selector) {
    const area = page.locator(selector);
    await area.getByText(ledgerWarning,{exact:true}).waitFor();
    assert.doesNotMatch(await area.innerText(),/余额不足|剩余|上限为 0|未设上限|已结算|预留|旧版|\$/);
    assert.equal(await area.locator('#app-cap:enabled,#app-review:enabled,button:enabled:has-text("保存应用预算")').count(),0);
    await layout('incomplete ledger '+selector);
  }
  // Hold JSON after the HTTP response has arrived, including when the tab has
  // since aborted the old fetch. The UI must ignore a decoded stale snapshot.
  async function delayNext(path) {
    await page.evaluate(url => {
      const fetch = window.fetch;
      window.fetch = async (...args) => {
        if (new URL(args[0],location.href).href!==url) return fetch(...args);
        window.fetch = fetch;
        const response = await fetch(...args);
        const json = response.json.bind(response);
        response.json = async () => {
          const data = await json();
          await new Promise(resolve => { window.releaseTownResponse = resolve; });
          return data;
        };
        return response;
      };
    },base+path);
  }
  const held = () => page.waitForFunction(() => Boolean(window.releaseTownResponse));
  const release = () => page.evaluate(async () => {
    window.releaseTownResponse();
    delete window.releaseTownResponse;
    await new Promise(resolve => requestAnimationFrame(resolve));
  });
  try {
    assert.equal(new URL(app.origin).hostname,'127.0.0.1');
    await page.route('**/*',route => {
      if (route.request().url().startsWith(app.origin+'/')) return route.continue();
      errors.push('Unexpected external request');
      return route.abort();
    });
    await page.goto(app.origin);
    await page.waitForSelector('.world-library');
    const {worlds:initial,presets} = await library();
    assert.deepEqual(initial,[]);
    assert.deepEqual(presets.map(p => p.id),['preset.seaside','preset.cyber_loft','preset.arcane_courtyard']);
    const [seaside,...newPresets] = presets;
    await page.click('.universe-budget summary');
    await page.fill('#app-cap','3.5');
    await click('使用指南');
    await page.waitForSelector('.world-guide [data-topic=budget]');
    await click('关闭指南');
    assert.equal(await page.inputValue('#app-cap'),'3.5');
    assert.equal(posts('app/budget').length,0);
    await click('保存应用预算');
    await page.getByText('应用预算已保存').waitFor();
    assert.equal(posts('app/budget')[0].world,undefined);
    assert.deepEqual(Object.keys(posts('app/budget')[0].body).sort(),['dayCap','requestId','version']);
    await layout('empty library');
    await click('选择预设世界卡');
    assert.deepEqual(await page.locator('.world-library article h2').allTextContents(),['海边小镇','雨夜霓虹公寓','浮空魔法庭院']);
    await layout('world presets');
    await page.screenshot({path:join(out,`world-presets-${width}.png`)});
    await previewPreset(seaside);
    await click('返回预设选择');
    await previewPreset(newPresets[0]);
    await click('取消');
    assert.equal(posts('world/create').length,0);
    assert.deepEqual(await worlds(),[]);
    await click('自己设计世界');
    await page.fill('#world-name','已取消的设计');
    await page.fill('#world-lore','不创建此档');
    await page.fill('#site-p0','大厅');
    await page.fill('#region-p0','室内');
    await delayNext('world-pack/validate');
    await click('预览世界');
    await held();
    await click('取消');
    await click('自己设计世界');
    await release();
    assert.equal(await page.inputValue('#world-name'),'');
    assert.deepEqual(await worlds(),[]);
    await page.fill('#world-name','暮光群岛');
    await page.fill('#world-lore','岛屿间架着木桥。');
    await page.fill('#site-p0','港口');
    await page.fill('#region-p0','南岛');
    await page.selectOption('#world-cycle','perpetual_night');
    await page.selectOption('#world-weather','rain');
    await delayNext('world-pack/validate');
    await click('预览世界');
    await held();
    await click('添加地点');
    await release();
    assert.equal(await page.locator('.world-preview').count(),0);
    await page.fill('#site-p1','码头');
    await page.fill('#region-p1','北岛');
    await page.selectOption('#world-birth','p1');
    await page.uncheck('.design-row .check input');
    await click('预览世界');
    await page.getByText(/港口.*无法到达出生点/).waitFor();
    assert.deepEqual(await worlds(),[]);
    await page.check('.design-row .check input');
    await click('添加物品或设施');
    await page.fill('[id^=thing-]','星灯');
    await page.locator('.stock-row select').first().selectOption('lamp');
    await page.locator('.stock-row select').last().selectOption('p1');
    await click('添加物品或设施');
    await page.locator('[id^=thing-]').last().fill('雨水');
    await page.locator('.stock-row').last().locator('select').first().selectOption('water');
    await page.locator('.stock-row select').last().selectOption('catalog');
    await layout('world editor');
    await click('预览世界');
    await page.waitForSelector('#confirm-warnings');
    const previewText = await page.innerText('.world-preview');
    assert.match(previewText,/永夜.*可降雨/);
    assert.match(previewText,/出生点为码头/);
    assert.match(previewText,/北岛.*码头/);
    assert.match(previewText,/星灯.*→ 码头/);
    assert.match(previewText,/初始摆放 · 1 件/);
    assert.match(previewText,/没有饮水/);
    assert.ok(await button('确认创建世界').isDisabled());
    await layout('custom preview');
    await click('返回修改');
    assert.equal(await page.inputValue('#world-birth'),'p1');
    assert.equal(await page.locator('.stock-row select').last().inputValue(),'catalog');
    assert.equal(posts('world/create').length,0);
    await click('预览世界');
    await page.check('#confirm-warnings');
    await click('确认创建世界');
    await page.waitForSelector('#first');
    assert.equal(await button('让已有朋友穿越').count(),0);
    const design = posts('world/create')[0].body;
    assert.equal(design.confirmed,true);
    assert.equal(design.worldPack.places[0].id,'p1');
    assert.deepEqual(design.worldPack.places.map(p => p.connectIds),[['p0'],['p1']]);
    const [first] = await worlds();
    assert.equal(first.residents,0);
    await click('稍后再建');
    await page.waitForSelector('#world:visible');
    assert.ok(await page.isHidden('#kitchen-supply'));
    await page.click('#build');
    await page.click('#mode-place');
    assert.ok(['r0','r1'].includes(await page.inputValue('#region-id')));
    assert.ok(await page.isHidden('#place-presets'));
    await page.click('#close');

    // Only the projection is synthetic. Saving still uses the local registry.
    const banner = page.locator('#app-budget-notice');
    async function budgetView(values,level,message) {
      await page.route(base+'state',async route => {
        const response = await route.fetch(), data = await response.json();
        assert.equal(data.appBudget.dayCap,3.5);
        Object.assign(data.appBudget,values);
        await route.fulfill({response,json:data});
      },{times:1});
      await page.reload();
      await page.waitForSelector('#first');
      const reason = banner.locator('p');
      assert.equal(await reason.getAttribute('data-level'),level);
      assert.equal(await banner.isVisible(),level!=='none');
      assert.doesNotMatch(await banner.textContent(),/预留|待核对/);
      if (message) {
        assert.match(await reason.innerText(),message);
        assert.equal(await reason.getAttribute('role'),level==='blocked'?'alert':'status');
        const colors = await reason.evaluate(el => [getComputedStyle(el).color,getComputedStyle(el.parentElement).backgroundColor]);
        assert.deepEqual(colors,level==='blocked' ? ['rgb(255, 184, 184)','rgb(80, 34, 46)'] : ['rgb(255, 226, 138)','rgb(71, 54, 18)']);
        await layout('budget '+level);
      }
    }
    const pending = {dayCap:3.5,spent:0.4,pending:0.125,remaining:2.975};
    await budgetView({},'none');
    await budgetView(pending,'none');
    await page.route(base+'worlds',async route => {
      const response = await route.fetch(), data = await response.json();
      Object.assign(data.budget,pending,{priorPending:{count:2,amount:0.06}});
      await route.fulfill({response,json:data});
    },{times:1});
    await page.click('#world-manager');
    const summary = page.locator('.universe-budget summary');
    assert.doesNotMatch(await summary.innerText(),/预留|待核对|0\.125000/);
    await summary.click();
    assert.match(await page.innerText('.universe-budget form'),/预留及待核对 \$0\.125000.*仍占用额度/);
    assert.match(await page.innerText('.universe-budget form'),/往日有 2 笔待核对.*0\.060000.*不占用今日额度/);
    await budgetView({dayCap:null,remaining:null,pending:1},'none');
    await budgetView({remaining:0.350001,spent:3.149999},'none');
    await budgetView({remaining:0.35,spent:3.15},'low',/即将用尽.*0\.350000/);
    await budgetView({remaining:0.1,spent:3.2,pending:0.2},'low',/即将用尽.*0\.100000/);
    await budgetView({denied:true,remaining:0.1,spent:3.2,pending:0.2},'blocked',/余额不足.*0\.100000/);
    await budgetView({remaining:0,spent:3.5,denied:true},'blocked',/已用尽/);
    await budgetView({review:true},'blocked',/旧版细分限制待确认/);
    assert.equal((await worlds())[0].worldInstanceId,first.worldInstanceId);
    await budgetView(incomplete,'blocked',/应用账目不完整/);
    await checkBudgetWarning('#app-budget-notice');
    await page.route(base+'worlds',async route => {
      const response = await route.fetch(), data = await response.json();
      data.budget.review = true;
      await route.fulfill({response,json:data});
    },{times:1});
    await click('查看应用预算');
    await page.waitForSelector('#app-review');
    assert.match(await page.innerText('.universe-budget'),/个人、用途和次数限制/);
    assert.ok(await button('保存应用预算').isDisabled());
    await layout('budget review');
    await page.check('#app-review');
    await page.fill('#app-cap','0');
    await click('保存应用预算');
    await page.getByText('应用预算已保存').waitFor();
    assert.ok(await page.isHidden('#app-review'));
    assert.equal(posts('app/budget').length,2);
    assert.equal(posts('app/budget')[1].body.confirm,true);
    assert.equal(posts('app/budget')[1].body.version,1);
    await page.reload();
    await page.waitForSelector('#first');
    assert.match(await page.innerText('#app-budget-notice'),/上限为 0/);
    await click('自己设计角色');
    for (const [id,value] of Object.entries({identifier:'luna',name:'小月',address:'朋友',profile:'喜欢在码头看书'})) await page.fill('#'+id,value);
    await saveRole();
    assert.equal(posts('create')[0].world,first.worldInstanceId);
    assert.equal(posts('create')[0].body.templateRef,undefined);
    assert.equal((await worlds())[0].residents,1);
    assert.match(await page.innerText('#app-budget-notice'),/上限为 0/);
    await friendSettings({chatModel:flash,lifeModel:flash,thinking:'low',sharing:false},outbound);
    await click('世界管理与应用预算');
    await page.click('.universe-budget summary');
    await page.fill('#app-cap','3.5');
    await click('保存应用预算');
    await page.getByText('应用预算已保存').waitFor();
    assert.equal(posts('app/budget')[2].body.confirm,undefined);
    assert.equal(await page.locator('.budget-reason').innerText(),'');
    await click('暂停');
    await click('只读查看');
    assert.equal(await page.locator('#add,#draft,#build').count(),0);
    await layout('paused');
    await click('返回世界管理');
    await click('封存');
    await button('解封为暂停').waitFor();
    await page.reload();
    await click('解封为暂停');
    await button('只读查看').waitFor();
    await click('正常运行');
    await button('暂停').waitFor();
    await createPreset(seaside);
    await click('让已有朋友穿越');
    assert.match(await page.innerText('.transfer-route'),/小月.*暮光群岛/s);
    await layout('empty world transfer');
    await page.keyboard.press('Escape');
    assert.equal(posts('world/transfer').length,0);
    await click('选择角色卡');
    await page.click('.card-tile:first-child');
    await saveRole();
    await page.reload();
    await page.waitForSelector('.world-entry');
    const pair = await worlds();
    assert.deepEqual(pair.map(w => w.residents),[1,1]);
    const second = pair.find(w => w.worldInstanceId!==first.worldInstanceId);
    assert.equal(posts('create')[1].world,second.worldInstanceId);
    await layout('multiple worlds');
    await page.click('.universe-budget summary');
    assert.equal(await page.inputValue('#app-cap'),'3.5');

    // A previously editable budget can become unavailable between read and save.
    await page.route(base+'app/budget',async route => {
      if (route.request().method()==='POST') return route.fulfill({status:503,json:{error:'NEEDS_ATTENTION'}});
      const response = await route.fetch();
      await route.fulfill({response,json:{...await response.json(),...incomplete}});
    },{times:2});
    await click('保存应用预算');
    await checkBudgetWarning('.universe-budget');
    assert.deepEqual(errors.splice(0),[base+'app/budget 503']);
    await page.route(base+'worlds',async route => {
      const response = await route.fetch(), data = await response.json();
      Object.assign(data.budget,incomplete);
      await route.fulfill({response,json:data});
    },{times:1});
    await page.reload();
    await checkBudgetWarning('.universe-budget');
    assert.equal(posts('app/budget').length,4);
    await enterWorld(first.worldInstanceId);
    await page.click('#add');
    await page.click('.card-tile:first-child');
    await saveRole();
    assert.equal(posts('create')[2].body.templateRef,posts('create')[1].body.templateRef);
    assert.equal(posts('create')[2].world,first.worldInstanceId);
    await page.locator('#contacts .contact').first().click();
    await page.fill('#draft','只留在暮光群岛的公开草稿');
    if (width<500) await page.click('#chat-back');
    await delayNext('state');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await held();
    await click('世界管理');
    await enterWorld(second.worldInstanceId);
    await page.waitForSelector('#world-manager');
    await release();
    assert.ok(await page.isHidden('#access-dialog'));
    assert.doesNotMatch(await page.innerText('#contacts'),/小月/);
    await page.locator('#contacts .contact').first().click();
    assert.equal(await page.inputValue('#draft'),'');
    assert.equal(posts('message').length,0);

    // A lost reply in a newly created preset must use that world's receipt,
    // even if a different world is viewed before the user checks the result.
    if (width<500) await page.click('#chat-back');
    await page.click('nav [data-view=world]');
    await page.route(base+'restock',async route => {
      const response = await route.fetch();
      if (!response.ok()) errors.push(`restock ${response.status()}`);
      await route.abort();
    },{times:1});
    await page.click('#restock');
    await page.waitForSelector('#check-build:enabled');
    await page.click('#close');
    await click('世界管理');
    await enterWorld(first.worldInstanceId);
    await page.waitForSelector('#world-manager');
    assert.equal(posts('receipt').length,0);
    await click('世界管理');
    await enterWorld(second.worldInstanceId);
    await page.waitForSelector('#receipt:has-text("回执")');
    assert.equal(posts('restock').length,1);
    assert.equal(posts('receipt').length,1);
    assert.equal(posts('receipt')[0].world,second.worldInstanceId);
    assert.equal(posts('receipt')[0].body.requestId,posts('restock')[0].body.requestId);
    assert.deepEqual(errors,[]);
    console.log(`R16-05 universe library verified at ${width}px`);

    // R16-06: real, separate temp world databases. No route substitutes the
    // preview, movement or arrival snapshot in either direction.
    const home = pair.find(w => w.worldInstanceId===first.worldInstanceId);
    const headers = w => ({'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
    async function state(w) {
      const response = await page.request.get(base+'state',{headers:headers(w)});
      assert.equal(response.status(),200);
      return response.json();
    }
    const original = (await state(home)).people.find(p => p.id==='luna');
    const creates = posts('create').length;
    async function travel(from, to, generation) {
      const [response] = await Promise.all([page.waitForResponse(base+'world/transfer/preview'),page.click('#invite')]);
      for (const [k,v] of Object.entries(headers(to))) assert.equal(response.request().headers()[k],v);
      const {target,candidates,landings} = await response.json();
      const index = candidates.findIndex(c => c.name==='小月');
      const {source,ref} = candidates[index];
      assert.equal(source.worldInstanceId,from.worldInstanceId);
      assert.equal(candidates[index].generation,generation);
      assert.ok(landings.length>1);
      const entry = '让已有朋友穿越';
      await button(entry).waitFor();
      assert.match(await page.innerText('#persona'),/选择角色卡.*自己设计角色/s);
      await page.fill('#name','未提交的草稿');
      await click(entry);
      await click('返回添加朋友');
      assert.equal(await page.inputValue('#name'),'未提交的草稿');
      await click(entry);
      await page.selectOption('#transfer-friend',String(index));
      const preview = await page.innerText('#transfer');
      for (const value of ['小月',from.name,to.name,'原世界会继续运行','未完成活动','留在原地的物品']) assert.ok(preview.includes(value));
      for (const value of [source.scope,target.scope,ref,'soulId','privateState','喜欢在码头看书']) assert.ok(!preview.includes(value));
      assert.equal(await page.locator('#confirm-transfer').count(),0);
      assert.equal(candidates[index].choice,null);
      assert.match(preview,/暂不支持征询意愿/);
      await click('管理迁居');
      assert.match(await page.innerText('#transfer'),/直接改变居住地.*不代表本人意愿/);
      const placeId = landings[1].id;
      await page.selectOption('#transfer-place',placeId);
      await layout('transfer preview');
      await page.screenshot({path:join(out,`transfer-${generation}-${width}.png`)});
      assert.equal(posts('world/transfer').length,generation-1);
      await delayNext('world/transfer');
      const result = page.waitForResponse(base+'world/transfer');
      await click('确认管理迁居');
      await held();
      assert.ok(await button('确认管理迁居').isDisabled());
      await page.evaluate(() => document.querySelector('#confirm-transfer').click());
      assert.equal(posts('world/transfer').length,generation);
      const {body,world} = posts('world/transfer').at(-1);
      assert.equal(world,to.worldInstanceId);
      assert.deepEqual(body,{requestId:body.requestId,source,target,ref,generation,placeId,confirmation:'administrative'});
      const receipt = await (await result).json();
      assert.equal(receipt.stage,'DONE');
      assert.equal(receipt.cause,'administrative');
      const status = await page.request.get(base+'world/transfer/status?transferId='+receipt.transferId,{headers:headers(to)});
      assert.equal(status.status(),200);
      assert.deepEqual(await status.json(),receipt);
      await release();
      await page.waitForSelector('#sheet:not([open])',{state:'attached'});
      await page.locator('#contacts .contact').filter({hasText:'小月'}).waitFor();
      const left = await state(from), arrived = await state(to);
      assert.ok(!left.people.some(p => p.name==='小月'));
      assert.equal(left.people.length,1);
      const residents = arrived.people.filter(p => p.name==='小月');
      assert.equal(residents.length,1);
      assert.equal(arrived.world.actors.find(a => a.id===residents[0].id).placeId,placeId);
      assert.equal(posts('create').length,creates);
      return residents[0];
    }
    await page.click('nav [data-view=chat]');
    await travel(home,second,1);
    await friendSettings(outbound,returning);
    // R16-06 · inspect the actual arrival through the owner's growth panel.
    {
      const read = async (path,selector) => {
        const [response] = await Promise.all([page.waitForResponse(base+path),page.click(selector)]);
        assert.equal(response.status(),200);
        assert.equal(response.request().headers()['x-ema-world'],second.worldInstanceId);
        const data = await response.json();
        await page.waitForFunction(() => !document.querySelector('#growth-status').textContent.includes('正在读取'));
        assert.doesNotMatch(await page.innerText('#growth-status'),/失败/);
        return {data,body:response.request().postDataJSON()};
      };
      const local = await read('growth','#categories [aria-controls="growth-panel"]');
      assert.equal(local.body.schemaVersion,2);
      assert.equal('origins' in local.data,false);
      assert.equal(await page.locator('#growth-scope').count(),0);
      for (const tab of ['memory','growth','relations','plans','diary','memos','profile']) {
        const {body,data}=await read('growth',`#growth-tabs [data-tab=${tab}]`);
        assert.deepEqual(body,{id:local.body.id,schemaVersion:2,tab,cursor:null});
        assert.deepEqual(await page.locator('#growth-items .record strong').allTextContents(),data.items.map(item=>item.title));
        if (tab==='growth') assert.match(await page.innerText('#growth-items'),/离开原世界|来到新世界/);
      }
      await layout('personal timeline');
    }
    await click('世界管理');
    await enterWorld(home.worldInstanceId);
    await page.waitForSelector('#invite');
    assert.doesNotMatch(await page.innerText('#contacts'),/小月/);
    const back = await travel(second,home,2);
    assert.equal(back.id,original.id);
    assert.equal(back.session,original.session);
    await friendSettings(returning);
    assert.deepEqual(posts('settings').map(r => r.world),[home.worldInstanceId,second.worldInstanceId]);
    await page.screenshot({path:join(out,`friend-settings-${width}.png`)});
    await page.click('nav [data-view=chat]');
    assert.deepEqual((await worlds()).map(w => w.residents),[2,1]);
    assert.deepEqual(errors,[]);
    console.log(`R16-06 real transfer round trip and friend settings verified at ${width}px`);

    // Synthetic interruptions only: exercising user-controlled recovery must
    // not require corrupting an active temp database or calling a provider.
    const transferId = crypto.randomUUID();
    const delayed = {transferId,cause:'administrative',stage:'DEPARTED',issue:'PENDING_DELIVERY',version:3};
    const moved = {...delayed,issue:'LANDING_REQUIRED',version:4};
    const statusURL = base+'world/transfer/status?transferId='+transferId;
    await page.route(base+'world/transfer',route => route.fulfill({json:delayed}),{times:2});
    await page.click('#add');
    await click('让已有朋友穿越');
    await click('管理迁居');
    await click('确认管理迁居');
    await click('按原单重试');
    await button('查询进度').waitFor();
    assert.equal(posts('world/transfer').length,4);
    assert.deepEqual(posts('world/transfer').at(-1),posts('world/transfer').at(-2));
    async function reopenPending(status) {
      await page.click('#close');
      await page.reload();
      await enterWorld(home.worldInstanceId);
      await page.route(base+'world/transfer/preview',async route => {
        const response = await route.fetch();
        await route.fulfill({response,json:{...await response.json(),pending:[status],candidates:[]}});
      },{times:1});
      await page.click('#add');
      await button('穿越待恢复').waitFor();
      assert.equal(await button('让已有朋友穿越').count(),0);
      await click('穿越待恢复');
    }
    // P1-02: after a reload the only authority is the current pending status.
    await reopenPending(delayed);
    assert.equal(await button('继续交接').count(),1);
    assert.equal(await button('按原单重试').count(),0);
    assert.equal(await page.locator('#transfer-place').count(),0);
    assert.equal(posts('world/transfer/resume').length,0);
    await layout('pending delivery after reload');
    await page.screenshot({path:join(out,`transfer-continue-${width}.png`)});
    await page.route(base+'world/transfer/resume',route => route.fulfill({json:delayed}),{times:1});
    await delayNext('world/transfer/resume');
    await click('继续交接');
    await held();
    assert.ok(await button('继续交接').isDisabled());
    await release();
    await page.waitForSelector('#retry-transfer:enabled');
    const [delivery] = posts('world/transfer/resume');
    assert.equal(delivery.world,home.worldInstanceId);
    const deliveryId = delivery.body.requestId;
    assert.match(deliveryId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(deliveryId,posts('world/transfer').at(-1).body.requestId);
    assert.deepEqual(delivery.body,{requestId:deliveryId,transferId,version:delayed.version});
    await page.route(statusURL,route => route.fulfill({json:moved}),{times:1});
    const check = page.waitForRequest(statusURL);
    await click('查询进度');
    assert.equal((await check).headers()['x-ema-world'],home.worldInstanceId);
    await button('确认改选落点').waitFor();
    assert.ok(await button('确认改选落点').isDisabled());
    await reopenPending(moved);
    await layout('resume transfer');
    await page.screenshot({path:join(out,`transfer-resume-${width}.png`)});
    await page.selectOption('#transfer-place','p0');
    const review = {...moved,issue:'NEEDS_ATTENTION',version:5};
    await page.route(base+'world/transfer/resume',route => route.fulfill({json:review}),{times:1});
    await click('确认改选落点');
    await page.getByText(/人工核对/).waitFor();
    assert.equal(await page.locator('#transfer-place,#confirm-transfer,#retry-transfer').count(),0);
    await reopenPending(review);
    await page.getByText(/人工核对/).waitFor();
    assert.deepEqual(await page.locator('#transfer button').allTextContents(),['查询进度','返回添加朋友']);
    await layout('manual review only');
    await page.screenshot({path:join(out,`transfer-review-${width}.png`)});
    const resume = posts('world/transfer/resume');
    assert.equal(resume.length,2);
    assert.equal(resume[1].world,home.worldInstanceId);
    const {requestId} = resume[1].body;
    assert.notEqual(requestId,deliveryId);
    assert.notEqual(requestId,posts('world/transfer').at(-1).body.requestId);
    assert.deepEqual(resume[1].body,{requestId,transferId,version:moved.version,placeId:'p0'});
    assert.doesNotMatch(await page.innerText('#sheet'),/NEEDS_ATTENTION|LANDING_REQUIRED|DEPARTED|transferId/);
    assert.equal(posts('world/transfer').length,4);
    assert.deepEqual(errors,[]);
    const recovery = {...delayed,review:{count:63,filtered:37,proof:'a'.repeat(64)}};
    const others = {...delayed,version:2,review:{count:115,filtered:49,residents:2,proof:'b'.repeat(64)}};
    await reopenPending(others);
    await page.getByText(/2 位朋友的 115 条旧记录.*49 条因权限变化/).waitFor();
    await layout('review resident delivery');
    assert.equal(posts('world/transfer/resume').length,2);
    await page.route(base+'world/transfer/resume',route => route.fulfill({json:recovery}),{times:1});
    await click('确认补齐留在原世界的朋友记录');
    await page.getByText(/63 条旧记录.*37 条因权限变化/).waitFor();
    await layout('review historical delivery');
    assert.equal(posts('world/transfer/resume').length,3);
    const residents = posts('world/transfer/resume')[2];
    assert.deepEqual(residents.body,{requestId:residents.body.requestId,transferId,version:others.version,deliveryProof:others.review.proof});
    await page.route(base+'world/transfer/resume',route => route.fulfill({json:review}),{times:1});
    await click('确认补齐并继续交接');
    await page.getByText(/人工核对/).waitFor();
    const third = posts('world/transfer/resume')[3];
    assert.equal(third.world,home.worldInstanceId);
    assert.deepEqual(third.body,{requestId:third.body.requestId,transferId,version:delayed.version,deliveryProof:recovery.review.proof});
    assert.deepEqual(errors,[]);
    console.log(`R16-06 synthetic pending and landing projections verified at ${width}px`);

    await page.click('#close');
    for (const preset of newPresets) {
      await click('世界管理');
      await createPreset(preset);
    }
    assert.equal(posts('create').length,creates);
    assert.deepEqual(errors,[]);
    console.log(`R16-07 preset previews and zero-resident creation verified at ${width}px`);
  } catch (e) {
    console.error(errors,(await page.locator('body').innerText()).slice(0,400));
    throw e;
  } finally { await page.close(); await app.close(); }
}

// Exercise the creator with actual owner APIs and downloads. Only the model
// response is synthetic. A separate installation has no model route at all.
async function creatorFlow(width) {
  const calls=[];
  for (const enabled of [false,true]) {
    const app=await preview({town:true,multiworld:true,draft:enabled?input=>{calls.push(input);return orbitPack();}:undefined});
    const page=await browser.newPage({viewport:{width,height:850},locale:'zh-CN',hasTouch:width<500,serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const worlds=async()=> (await (await page.request.get(app.origin+'/api/town/worlds')).json()).worlds;
    const fill=(id,text)=>page.fill('#'+id,text);
    const select=(id,value)=>page.selectOption('#'+id,value);
    const layout=async()=>assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.world-library, .world-editor, .creator-group, .world-preview, .world-library button')]
      .filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth,el.clientWidth])),[]);
    async function checkGuide(topic, explore=false) {
      const scroll = () => page.locator('.world-library').evaluate(el=>el.scrollTop);
      const before = await scroll();
      const help = page.getByRole('button',{name:'使用指南',exact:true});
      const box = await help.boundingBox();
      assert.ok(box.y>=0 && box.y<40 && box.x+box.width>width/2);
      await help.click();
      const guide = page.getByRole('dialog',{name:'世界管理使用指南'});
      const current = () => guide.locator('section:visible').getAttribute('data-topic');
      assert.equal(await current(),topic);
      if (explore) {
        assert.equal(await guide.locator('section').count(),12);
        await click('下一章');assert.equal(await current(),'manage');
        await click('上一章');assert.equal(await current(),'start');
        if (width===390) await select('guide-select',{label:'进阶 · 目录与摆放'});
        else await guide.getByRole('button',{name:/目录与摆放/}).click();
        assert.equal(await current(),'inventory');
        await fill('guide-search','工位动作');
        assert.ok(await guide.locator('.guide-hit:visible').count()>0);
        await fill('guide-search','地面库存上限');assert.equal(await current(),'rules');
        await fill('guide-search','可选主题贴图');assert.equal(await current(),'share');
        await fill('guide-search','无匹配的词');assert.ok(await page.isVisible('#guide-empty'));
        await fill('guide-search','');assert.equal(await current(),topic);
      }
      assert.deepEqual(await guide.evaluate(el=>[el,...el.querySelectorAll('.guide-reader,.guide-index,#guide-topics,section:not([hidden])')]
        .filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+1).map(n=>n.className)),[]);
      if (topic==='rules' || explore) await guide.screenshot({path:join(out,`guide-${topic}-${width}.png`)});
      if (explore) await page.keyboard.press('Escape'); else await click('关闭指南');
      await page.waitForSelector('.world-guide',{state:'detached'});
      assert.equal(await scroll(),before);
      assert.equal(await page.evaluate(()=>document.activeElement.textContent),'使用指南');
    }
    try {
      await page.goto(app.origin);
      if (enabled) await checkGuide('start',true);
      await click('AI 草案');
      if (enabled) await checkGuide('idea');
      await fill('world-idea','带观测台的环形空间站');await click('确认生成草案');
      if (!enabled) {
        await page.getByText(/未自动重试/).waitFor();
        await click('继续手动设计');await page.waitForSelector('#world-name');
        assert.deepEqual(await worlds(),[]);assert.deepEqual(errors,[]);continue;
      }
      await page.waitForSelector('.world-advanced');
      assert.equal(await page.inputValue('#world-name'),'轨道站');
      assert.equal(calls.length,1);assert.deepEqual(calls[0].tools,[]);
      await click('取消');await click('选择预设世界卡');await checkGuide('presets');
      await page.locator('article').filter({hasText:'浮空魔法庭院'}).getByRole('button',{name:'复制为草稿'}).click();
      await page.waitForSelector('.world-advanced');assert.equal(await page.inputValue('#world-cycle'),'custom_cycle');
      await click('取消');await click('自己设计世界');await checkGuide('basic');await click('进阶编辑');
      await page.waitForSelector('.world-advanced');
      await fill('world-name','风帆岛');await fill('world-lore','两座风车之间有一座木桥。');
      await checkGuide('rhythm');assert.equal(await page.inputValue('#world-name'),'风帆岛');
      await page.check('#world-theme');await fill('theme-surface','wind');
      await select('world-cycle','custom_cycle');await fill('cycle-seconds','3600');await fill('curve-end','3600');
      await click('添加时段');assert.equal(await page.inputValue('#curve-start'),'1800');
      await click('添加天气');await fill('weather-label','海雾');await fill('weather-weight','3');await fill('weather-wet','50');
      await layout();await click('地图与观景');await checkGuide('map');await fill('region-name','海岸');await fill('place-name','船坞');
      await click('添加景物');await fill('sight-name','风车');await click('添加地点');await fill('place-name','栈桥');
      await page.uncheck('#place-shelter');await page.check('#place-sights-0');await select('world-birth','p1');
      await fill('place-id','p0');await click('预览世界');await page.locator('.creator-errors').getByText(/重复/).waitFor();
      await fill('place-id','p1');await layout();await click('目录与摆放');await checkGuide('inventory');
      for (const [name,kind] of [['装配台','fixture'],['帆布','material'],['风帆','item'],['航海志','book']]) {
        await click('添加定义');await fill('def-name',name);await select('def-kind',kind);
        if (kind==='material') await fill('def-tags','cloth');
        if (kind==='book') await fill('book-page-text','北风起时，升起白帆。');
        if (kind!=='item') await click('添加摆放');
      }
      await page.check('#world-cookbook');await fill('cookbook-name','航海食谱');
      await page.locator('#cookbook-page-group').getByRole('button',{name:'添加书页'}).click();
      await fill('cookbook-page-text','第二页');await click('预览世界');await click('定位到目录与摆放');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'cookbook-page-text');
      assert.equal(await page.inputValue('#cookbook-page-index'),'0');
      await fill('cookbook-page-text','第一页');await page.uncheck('#world-cookbook');
      await layout();await click('配方与资源');await click('添加标签组');await fill('tag-key','bad tag');
      await click('预览世界');await click('定位到配方与资源');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'tag-key');
      await fill('tag-key','cloth');await fill('tag-values','fabric');
      await click('添加配方');await fill('recipe-name','缝制风帆');
      await fill('recipe-tags','cloth');await fill('recipe-duration','45');await select('recipe-output','d2');
      await click('添加资源');await fill('pool-weight','2');await fill('pool-limit','3');await layout();
      await checkGuide('rules');assert.equal(await page.inputValue('#recipe-name'),'缝制风帆');
      await page.screenshot({path:join(out,`world-rules-${width}.png`)});
      await click('预览世界');await page.waitForSelector('.world-preview');await layout();
      await checkGuide('preview');assert.deepEqual(await worlds(),[]);assert.equal(calls.length,1);
      const text=await page.innerText('.world-preview');
      for (const part of ['出生点为栈桥','周期 3600 秒','海雾','风车','北风起时','缝制风帆','资源池','初始摆放 · 3 件']) assert.ok(text.includes(part),part);
      const texture=await page.evaluate(()=>{
        const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
        canvas.getContext('2d').fillRect(0,0,1,1);
        return canvas.toDataURL('image/png');
      });
      const image=page.locator('img[alt="分享包主题贴图"]');
      await page.setInputFiles('#world-texture',{name:'surface.png',mimeType:'image/png',buffer:Buffer.from(texture.split(',')[1],'base64')});
      await image.waitFor();await layout();
      const downloads=[];
      for (const mode of ['rules','initial']) {
        const [download]=await Promise.all([page.waitForEvent('download'),page.click(`[data-export="${mode}"]`)]);
        assert.ok(download.suggestedFilename().endsWith('.emaworld'));
        downloads.push({name:download.suggestedFilename(),mimeType:'application/octet-stream',buffer:readFileSync(await download.path())});
      }
      await click('取消');
      for (const [i,file] of downloads.entries()) {
        await page.setInputFiles('#world-import',file);await page.waitForSelector('.world-advanced');
        assert.equal(await page.inputValue('#world-name'),'风帆岛');
        await click('预览世界');await page.waitForSelector('.world-preview');
        assert.ok((await page.innerText('.world-preview')).includes(`初始摆放 · ${i?3:0} 件`));
        assert.equal(await image.getAttribute('src'),texture);
        if (!i) await click('取消');
        else {
          await click('返回修改');await click('预览世界');
          const [request]=await Promise.all([page.waitForRequest('**/world/export'),page.waitForEvent('download'),page.click('[data-export="initial"]')]);
          assert.equal(request.postDataJSON().texture,texture.split(',')[1]);
          await click('移除贴图');await image.waitFor({state:'hidden'});
        }
      }
      assert.deepEqual(await worlds(),[]);
      await page.check('#confirm-warnings');await click('确认创建世界');await page.waitForSelector('#first');
      assert.deepEqual((await worlds()).map(w=>[w.name,w.residents]),[['风帆岛',0]]);assert.deepEqual(errors,[]);
      console.log(`R16-08/09/10 advanced design, sharing and optional draft verified at ${width}px`);
    } catch(error) {
      console.error(errors,(await page.locator('body').innerText()).slice(-1000));throw error;
    } finally {await page.close();await app.close();}
  }
}

// R16-18 / R17-15. Scoped universe projections, with explicit negative cases below.
async function personalTimeline(width) {
  const {universeFixture} = await import('../test/r16-universe-fixture.mjs');
  const {personalMemory} = await import('../src/soul-memory.mjs');
  const {openStore} = await import('../src/store.mjs');
  const {openUniverse} = await import('../src/universe.mjs');
  const {acquireWriter} = await import('../src/town-maintenance.mjs');
  let cleanup,api,app,page;
  const {sdk,tool} = await import('../test/ab-fixture.mjs');
  let delivered = false, withdraw, hold;
  const f = await universeFixture({after:fn => { cleanup=fn; }},{async generate({wire,permit}) {
    assert.ok(permit(Buffer.byteLength(wire)));
    const value = withdraw ? tool('notebook',{operation:'withdraw',noteRef:withdraw}) : delivered ? sdk.assistantText('已收到。') : tool('notebook',{
      operation:'create',kind:'diary',audience:'owner',title:'补投日记',text:'海风吹进窗户。'});
    delivered = true; withdraw = undefined;
    return {inputUnits:1000,outputUnits:50,value:[value]};
  }});
  try {
    for (let i=0;i<2;i++) await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
    const [a,b] = await f.list();
    await f.add(a,'alice');
    for (const destination of [b,a]) await f.req('world/transfer',destination,await f.command(destination,'alice'));
    await f.close();
    const {folder,projectId,clock} = f.config;
    const release = acquireWriter(folder);
    const store = openStore({file:join(folder,'universe.sqlite'),worldInstanceId:'ema-universe-v1',projectId,clock});
    const expected = [];
    try {
      const memory = personalMemory({folder,store});
      const segments = store.db.prepare('SELECT * FROM life_segments ORDER BY generation').all();
      assert.equal(segments.length,3);
      store.tx(() => {
        const {soulId,generation,worldInstanceId:origin,startTick} = segments.at(-1);
        const add = (category,body) => memory.commit({soulId,generation,origin,category,body,sourceId:'shared-'+category,
          owner:true,self:true,permissionVersion:1,tick:startTick+30},crypto.randomUUID());
        add('cognition',{kind:'relationship_note',subject:'小雨',value:'合成关系记录'});
        add('moment',{title:'码头的风',text:'傍晚有风'});
        add('summary',{summaryText:'这一周在码头散步。'});
        for (let i=0;i<44;i++) {
          const {soulId,generation,worldInstanceId:origin,startTick} = segments[Math.floor(i/15)];
          const owner = i%15 !== 7, title = owner ? `日记 ${i}` : '隐藏干扰';
          const {memoryId} = memory.commit({soulId,generation,origin,category:'note',sourceId:`diary-${i}`,owner,self:true,
            permissionVersion:1,tick:i%15 ? startTick+Math.floor(i/2) : null,
            body:{kind:'diary',title,text:'海边的风 <b>合成记录</b>'}},crypto.randomUUID());
          if (owner) expected.push({i,title,memoryId});
        }
      });
    } finally {store.close();release();}
    const order = i => Math.floor(i/15)*100 + (i%15 ? Math.floor(i/2) : -1);
    expected.sort((a,b)=>order(b.i)-order(a.i) || (b.memoryId>a.memoryId ? 1 : -1));
    const titles = expected.map(x=>x.title);
    api = await openUniverse(f.config);
    app = await preview({town:true});
    page = await browser.newPage({viewport:{width,height:850},locale:'zh-CN',serviceWorkers:'block'});
    page.setDefaultTimeout(6000);
    const base = app.origin+'/api/town/', errors = [], reads = [];
    page.on('pageerror',e=>errors.push(e.message));
    let stale=false,gone=false,missingAuthority=false,oldViews=false,scopeHeaders;
    await page.route(base+'**',async route=>{
      const request = route.request(), path = new URL(request.url()).pathname.slice(4);
      const body = request.postDataJSON();
      if (path==='/town/state') scopeHeaders=request.headers();
      if (stale && body?.cursor) { body.cursor='expired'; stale=false; }
      if (gone && body?.anchorRef) { body.anchorRef='gone'; gone=false; }
      const result = await api.handle({method:request.method(),path,headers:request.headers(),body});
      if (missingAuthority && path==='/town/state') delete result.body.people[0].growth;
      if (oldViews && path==='/town/state') delete result.body.people[0].growth.views.all;
      if (path==='/town/growth') {
        reads.push({schema:body.schemaVersion,status:result.status,error:result.body.error});
        if (hold) await hold(result);
      }
      await route.fulfill({status:result.status,json:result.body});
    });
    await page.goto(app.origin);
    await page.locator(`.world-entry[data-world="${a.worldInstanceId}"]`).getByRole('button',{name:'进入世界'}).click();
    await page.click('nav [data-view=settings]');
    const rows = page.locator('#growth-items strong');
    const read = async selector => {
      const [response] = await Promise.all([page.waitForResponse(base+'growth'),page.click(selector)]);
      assert.equal(response.status(),200);
      await page.waitForFunction(()=>!document.querySelector('#growth-status').textContent.includes('正在读取'));
      assert.equal(response.request().postDataJSON().schemaVersion,2);
      return response.json();
    };
    const sections = new Map();
    for (const tab of ['profile','memory','growth','relations','plans','memos','all','diary']) {
      const result = await read(tab==='profile'?'#categories [aria-controls="growth-panel"]':`#growth-tabs [data-tab=${tab}]`);
      assert.deepEqual(await rows.allTextContents(),result.items.map(x=>x.title));
      assert.equal(await page.locator('#growth-panel').evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
      if (tab==='all') {
        const shared = sections.get('profile').find(x=>x.text.includes('合成关系记录'));
        assert.ok(shared.recordRef && sections.get('relations').some(x=>x.recordRef===shared.recordRef));
        const all = [...result.items];
        assert.match(await page.innerText('#growth-total'),new RegExp(`共 ${result.total} 条`));
        assert.match(await page.innerText('#growth-items'),/阶段摘要 · 整理自过往经历/);
        assert.match(await page.innerText('#growth-items'),/原始经历/);
        await page.screenshot({path:join(out,`r17-all-${width}.png`)});
        while (await page.isVisible('#more-growth')) all.push(...(await read('#more-growth')).items);
        assert.equal(result.total,new Set([...sections.values()].flat().map(x=>x.recordRef)).size + titles.length);
        assert.equal(all.length,result.total);
        assert.equal(new Set(all.map(x=>x.recordRef)).size,result.total);
        assert.equal(all.filter(x=>x.recordRef===shared.recordRef).length,1);
        assert.deepEqual(await rows.allTextContents(),all.map(x=>x.title));
        assert.doesNotMatch(await page.innerText('#growth-items'),/隐藏干扰/);
        // Synthetic overlapping last page with a new anchor for the same record.
        await read('#refresh-growth');
        await page.route(base+'growth',route=>route.fulfill({json:{...result,nextCursor:null,
          items:[{...result.items[0],anchorRef:'other-anchor'},all[20]]}}),{times:1});
        await read('#more-growth');
        assert.deepEqual(await rows.allTextContents(),all.slice(0,21).map(x=>x.title));
        console.log(`R17-15 · ${result.total} distinct records, shared sections, summary and overlapping page at ${width}px`);
      } else sections.set(tab,result.items);
    }
    assert.equal(await rows.count(),20);
    assert.equal((await read('#more-growth')).items.length,20);
    assert.deepEqual(await rows.allTextContents(),titles.slice(0,40));
    const anchor = rows.nth(24);
    await anchor.evaluate(el=>{el.closest('article').scrollIntoView();el.closest('main').scrollTop+=3;});
    const top = (await anchor.boundingBox()).y;
    const poll = async () => {
      await Promise.all([page.waitForResponse(base+'state'),page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))]);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    };
    // Let the real five-second timer fire, then exercise resume independently.
    const beforePoll = reads.length;
    await page.waitForResponse(base+'state',{timeout:9000});
    await poll();
    assert.equal(reads.length,beforePoll);
    assert.equal((await anchor.boundingBox()).y,top);
    assert.equal((await read('#more-growth')).items.length,1);
    assert.deepEqual(await rows.allTextContents(),titles);
    assert.equal(await page.locator('#growth-items b').count(),0);
    assert.doesNotMatch(await page.innerText('#growth-items'),/隐藏干扰/);
    await page.screenshot({path:join(out,`personal-${width}.png`)});
    // Leave the viewport in the middle. Corrupt only the cursor sent to the real handler.
    await read('#refresh-growth');
    await read('#more-growth');
    await anchor.evaluate(el=>{el.closest('article').scrollIntoView();el.closest('main').scrollTop+=3;});
    const middle = await anchor.textContent();
    const move = async () => {
      stale = true;
      const located = page.waitForResponse(r=>r.url()===base+'growth' && r.request().postDataJSON().anchorRef && r.status()===200);
      await page.locator('#more-growth').evaluate(el=>el.click());
      await located;
      await page.waitForSelector('#prev-growth:visible');
    };
    await move();
    assert.equal(await rows.first().textContent(),middle);
    assert.ok(Math.abs((await rows.first().boundingBox()).y-top)<2);
    while (await page.isVisible('#prev-growth')) await read('#prev-growth');
    while (await page.isVisible('#more-growth')) await read('#more-growth');
    assert.deepEqual(await rows.allTextContents(),titles);
    await read('#refresh-growth');
    await rows.nth(9).evaluate(el=>{el.closest('article').scrollIntoView();el.closest('main').scrollTop+=3;});
    gone = true;
    await move();
    assert.equal(await rows.first().textContent(),titles[10]);
    while (await page.isVisible('#more-growth')) await read('#more-growth');
    while (await page.isVisible('#prev-growth')) await read('#prev-growth');
    assert.deepEqual(await rows.allTextContents(),titles);
    await read('#refresh-growth');
    f.advance(301);
    await page.locator('#more-growth').evaluate(el=>el.click());
    await page.waitForSelector('#growth-status:has-text("已回到最新")');
    assert.deepEqual(await rows.allTextContents(),titles.slice(0,20));
    await read('#more-growth');
    await anchor.evaluate(el=>{el.closest('article').scrollIntoView();el.closest('main').scrollTop+=3;});
    const headers = {...scopeHeaders,'content-type':'application/json'};
    const call = async (op,body) => {
      const result = await api.handle({path:'/town/'+op,headers,method:body?'POST':'GET',body});
      assert.equal(result.status,200,op+' '+result.body.error);
      return result.body;
    };
    const state = await call('state');
    await call('message',{requestId:crypto.randomUUID(),version:state.version,room:state.people[0].session,text:'离线普通消息',mention:null});
    await poll();
    assert.equal((await anchor.boundingBox()).y,top);
    assert.equal(await page.isVisible('#new-growth'),false);
    f.advance(1);
    await api.pulse();
    await poll();
    await page.waitForSelector('#new-growth:visible');
    assert.equal((await anchor.boundingBox()).y,top);
    assert.deepEqual(await rows.allTextContents(),titles.slice(0,40));
    await read('#more-growth');
    assert.deepEqual(await rows.allTextContents(),titles);
    const fresh = await read('#new-growth');
    assert.ok(fresh.items.some(x=>x.title==='补投日记'));
    while (await page.isVisible('#more-growth')) await read('#more-growth');
    const newSnapshot = await rows.allTextContents();
    assert.equal(newSnapshot.length,42);
    assert.deepEqual(newSnapshot.filter(title=>title!=='补投日记'),titles);
    await read('#refresh-growth');
    await rows.nth(12).evaluate(el=>{el.closest('article').scrollIntoView();el.closest('main').scrollTop+=3;});
    await move();
    assert.ok(await page.isVisible('#more-growth'));
    await read('#prev-growth');
    await read('#more-growth');
    assert.deepEqual(await rows.allTextContents(),newSnapshot);
    assert.equal(await page.locator('.growth-edit-btn').count(),0);
    // Keep a valid response in flight across a real withdrawal and authority change.
    const held = Promise.withResolvers(), resume = Promise.withResolvers();
    hold = async result => { hold = null; held.resolve(result); await resume.promise; };
    await page.click('#refresh-growth');
    try {
      assert.ok((await held.promise).body.items.some(x=>x.title==='补投日记'));
      const [record] = f.read(null,`SELECT json_extract(body,'$.noteRef') ref FROM memory_revisions
        WHERE json_extract(body,'$.title')='补投日记' AND status='active'`);
      withdraw = record.ref;
      const latest = await call('state');
      await call('message',{requestId:crypto.randomUUID(),version:latest.version,room:latest.people[0].session,text:'撤回演练',mention:null});
      f.advance(10);
      await api.pulse();
      const revised = await call('state');
      assert.notEqual(revised.people[0].growth.authority,latest.people[0].growth.authority);
      await poll();
      await rows.first().waitFor();
    } finally {resume.resolve();}
    await poll();
    assert.deepEqual(await rows.allTextContents(),titles.slice(0,20));
    const egg = page.locator('#categories [aria-controls="growth-panel"]');
    await egg.evaluate(el=>{for(let i=0;i<6;i++) el.click();});
    await page.click('#growth-egg-confirm');
    await page.locator('.growth-edit-btn').first().click();
    await page.fill('#growth-edit-title','修改后的日记');
    const [edit] = await Promise.all([page.waitForResponse(base+'growth-edit'),page.click('#confirm-growth-edit')]);
    assert.equal(edit.status(),200);
    await page.waitForSelector('#growth-items strong:has-text("修改后的日记")');
    await page.locator('.growth-edit-btn').first().click();
    await page.waitForSelector('#sheet[open] #growth-item-edit:visible');
    const count = reads.length;
    missingAuthority = true;
    await poll();
    await page.waitForSelector('#growth-status:has-text("无法确认查看权限")');
    assert.equal(await rows.count(),0);
    assert.equal(await page.locator('.growth-edit-btn').count(),0);
    assert.equal(await page.locator('#sheet[open],#growth-edit-fields textarea').count(),0);
    assert.equal(reads.length,count);
    missingAuthority = false;
    await poll();
    await page.waitForSelector('#growth-items strong:has-text("修改后的日记")');
    // Earlier schema 2 servers have no combined view. Never send them tab=all.
    await read('#growth-tabs [data-tab=all]');
    oldViews=true; await poll();
    await page.waitForSelector('#growth-tabs [data-tab=profile][aria-pressed=true]');
    assert.equal(await page.isVisible('#growth-tabs [data-tab=all]'),false);
    assert.equal(await page.innerText('#growth-total'),'');
    await rows.first().waitFor();
    assert.ok(reads.every(r=>r.schema===2));
    assert.deepEqual(errors,[]);
    assert.ok(reads.some(r=>r.error==='STALE_VERSION'));
    assert.equal(reads.filter(r=>r.error==='ANCHOR_GONE').length,3);
    assert.equal(reads.filter(r=>r.status!==200 && r.status!==409).length,0);
    console.log(`R16-18 · seven tabs, 41 visible, 3 hidden, bidirectional anchors, withdrawal and v2 edit at ${width}px`);
  } finally {await page?.close();await app?.close();await api?.close();await cleanup();}
}

// R17-15. Real scoped I11 over the same offline bridge as personalTimeline.
// The old world is empty; identical local sequences must survive the merge.
async function journeyReview(width) {
  const {universeFixture} = await import('../test/r16-universe-fixture.mjs');
  const {openUniverse} = await import('../src/universe.mjs');
  const {perceptionCatalogVersion,choiceCatalogVersion} = await import('../src/tool-catalog.mjs');
  const {sdk,tool,data} = await import('../test/ab-fixture.mjs');
  let cleanup,api,app,page,accept=false,attempts=0;
  const f = await universeFixture({after:fn=>{cleanup=fn;}},{bodyRule:2,idleRhythm:'legacy30m',sleepConsolidation:false,
    catalogVersion:perceptionCatalogVersion,choiceCatalog:choiceCatalogVersion,
    // Stand-in SDK decision only. Real proposal, tool handler, confirmation and arrival.
    async generate({wire,permit}) {
      attempts++; assert.ok(permit(Buffer.byteLength(wire)));
      const proposal = data(JSON.parse(wire)).plan.choices?.proposals[0];
      const answer = accept && proposal?.status==='invited'
        ? tool('respond',{decision:'accept',proposalRef:proposal.proposalRef}) : sdk.assistantText('');
      if (proposal) accept=false;
      return {inputUnits:100,outputUnits:30,value:[answer]};
    }},new Date().setHours(12,0,0,0));
  const letters = (prefix,n) => `WITH RECURSIVE rows(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM rows WHERE i<${n})
    INSERT INTO town_messages(room,at,sender,text,receipt)
    SELECT session,host_ms/1000,CASE WHEN i%2=0 THEN id END,'${prefix}'||i,'${prefix}'||i
    FROM rows,town_people,ema_store WHERE id='alice' ORDER BY i;`;
  try {
    for (let i=0;i<2;i++) await f.req('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
    let [old,here] = await f.list();
    await f.add(old,'alice'); await f.edit(old,letters('旧信',249));
    [old,here] = await f.list(); f.advance(10);
    await f.req('world/transfer',here,await f.command(here,'alice'));
    await f.add(here,'bob'); await f.edit(here,letters('新信',19));
    assert.equal((await f.list())[0].residents,0);
    await f.close(); api = await openUniverse(f.config);
    app = await preview({town:true,multiworld:true});
    page = await browser.newPage({viewport:{width,height:850},locale:'zh-CN',hasTouch:width<500,serviceWorkers:'block'});
    page.setDefaultTimeout(6000);
    const base = app.origin+'/api/town/', errors = [], requests = [];
    page.on('pageerror',e=>errors.push(e.message));
    let hold,version,departed=false,projection,simulated,actor;
    await page.route(base+'**',async route=>{
      const request = route.request(), path = new URL(request.url()).pathname.slice(4);
      const body = request.postDataJSON(), headers = request.headers();
      if (body) requests.push({path,body,world:headers['x-ema-world']});
      const result = await api.handle({method:request.method(),path,headers,body});
      if (path==='/town/world/history' && hold) await hold();
      if (path==='/town/world/transfer/preview') {
        projection=result.body;
        if (simulated) projection.candidates.find(x=>x.name==='alice').choice=simulated;
      }
      // Simulate a new authority and a departing resident on the state poll.
      if (path==='/town/state' && headers['x-ema-world']===here.worldInstanceId) {
        actor=result.body.people.find(p=>p.id==='alice');
        if (version) actor.historyVersion=version;
        if (departed) result.body.people=result.body.people.filter(p=>p.id!=='alice');
      }
      await route.fulfill({status:result.status,json:result.body});
    });
    const enter = w=>page.locator(`.world-entry[data-world="${w.worldInstanceId}"]`).getByRole('button',{name:'进入世界'}).click();
    const contact = name=>page.locator('#contacts .contact').filter({hasText:name}).click();
    const review = async () => {
      if (width<500) await page.click('#thread-more');
      await page.locator(width<500?'#info-review':'#review').press('Enter');
    };
    const poll = async () => {
      await Promise.all([page.waitForResponse(base+'state'),page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))]);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    };
    const layout = async name=>{
      assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('html,#letters,.letters-head,#letters-scroll,#transfer,.sheet-body')]
        .filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.id||el.className)),[]);
      await page.screenshot({path:join(out,`r17-${name}-${width}.png`)});
    };
    await page.goto(app.origin); await enter(here); await contact('alice');
    assert.ok(actor.historyVersion);
    await page.fill('#draft','只发给当前会话'); await review();
    const bubbles = page.locator('#letters-list .bubble'), scroll = page.locator('#letters-scroll');
    await bubbles.last().waitFor();
    assert.deepEqual(requests,[{path:'/town/world/history',world:here.worldInstanceId,body:{id:'alice',source:null,cursor:null}}]);
    assert.equal(await page.isVisible('#composer'),false);
    assert.equal(await page.isDisabled('#send'),true);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'letters-source');
    assert.equal(await bubbles.count(),50);
    assert.equal(await page.locator('.letter-origin').count(),2);
    assert.equal(await scroll.evaluate(el=>Math.abs(el.scrollHeight-el.scrollTop-el.clientHeight)<2),true);
    await page.evaluate(()=>document.querySelector('#composer').requestSubmit());
    await scroll.press('Home'); await page.waitForFunction(()=>document.querySelector('#letters-scroll').scrollTop===0);
    const anchor = bubbles.filter({hasText:/^旧信219$/}), y=(await anchor.boundingBox()).y;
    await page.locator('#letters-older').press('Enter');
    await page.waitForFunction(()=>document.querySelectorAll('#letters-list .bubble').length===100);
    assert.ok(Math.abs((await anchor.boundingBox()).y-y)<2);
    await poll(); assert.ok(Math.abs((await anchor.boundingBox()).y-y)<2);
    assert.equal(requests.length,2);
    for (const size of [150,200,250,268]) {
      await page.click('#letters-older');
      await page.waitForFunction(n=>document.querySelectorAll('#letters-list .bubble').length===n,size);
    }
    assert.deepEqual(await bubbles.allTextContents(),Array.from({length:268},(_,i)=>i<249?'旧信'+(i+1):'新信'+(i-248)));
    assert.equal(await page.locator('.letter-origin').count(),2);
    assert.equal(await page.isVisible('#letters-older'),false);
    await page.locator('.letter-origin').last().evaluate(el=>el.scrollIntoView({block:'center'}));
    await layout('letters');
    const oldLabel = await page.locator('.letter-origin').first().innerText();
    const [source] = await page.selectOption('#letters-source',{label:oldLabel});
    await bubbles.filter({hasText:/^旧信249$/}).waitFor();
    assert.equal(await bubbles.count(),50);
    assert.deepEqual(requests.at(-1).body,{id:'alice',source,cursor:null});
    assert.ok((await bubbles.allTextContents()).every(t=>t.startsWith('旧信')));
    await scroll.press('Escape');
    assert.equal(await page.inputValue('#draft'),'只发给当前会话');
    assert.equal(await bubbles.count(),0);
    assert.equal(await page.evaluate(()=>document.activeElement.id),width<500?'thread-more':'review');
    // Capture a reply without delivering it: only the current local room can be addressed.
    await page.route(base+'message',route=>route.fulfill({status:409,json:{error:'STALE_VERSION'}}),{times:1});
    const [reply] = await Promise.all([page.waitForRequest(base+'message'),page.locator('#draft').press('Enter')]);
    assert.equal(reply.headers()['x-ema-world'],here.worldInstanceId);
    const payload = reply.postDataJSON();
    assert.deepEqual(payload,{requestId:payload.requestId,version:payload.version,room:actor.session,text:'只发给当前会话',mentions:[]});
    // The draft remains editable during the forced 409 refresh. Wait for
    // both the write and the recovery read, not just the textarea.
    await page.waitForFunction(()=>!document.querySelector('#status-refresh').disabled);
    await page.waitForSelector('#draft:enabled');
    // Delay an already authorized page. An abort must not just hide its DOM.
    async function interrupted(change) {
      await review(); await bubbles.last().waitFor();
      const release=Promise.withResolvers();
      hold=async()=>{hold=null;await release.promise;};
      const aborted=page.waitForEvent('requestfailed',r=>r.url()===base+'world/history');
      await Promise.all([page.waitForRequest(base+'world/history'),page.click('#letters-older')]);
      try { await change(); assert.equal(await bubbles.count(),0); }
      finally { release.resolve(); }
      await aborted; await poll();
      assert.equal(await page.locator('#letters-list *,#letters-source option').count(),0);
    }
    await interrupted(async()=>{
      if (width<500) { await page.click('#letters-return'); await page.click('#chat-back'); }
      await contact('bob');
    });
    await review(); await page.waitForSelector('#letters-status:has-text("暂无")');
    await layout('empty'); await page.click('#letters-return');
    if (width<500) await page.click('#chat-back');
    await contact('alice');
    await interrupted(async()=>{version='revoked';await poll();});
    await review(); await bubbles.last().waitFor();
    await page.route(base+'world/history',r=>r.fulfill({status:409,json:{error:'STALE_VERSION'}}),{times:1});
    await page.click('#letters-older'); await page.waitForSelector('#letters-status:has-text("请重新读取")');
    assert.equal(await page.locator('#letters-list *,#letters-source option').count(),0);
    await layout('stale'); await page.click('#letters-return');
    await interrupted(async()=>{departed=true;await poll();});
    assert.ok(requests.every(r=>r.path==='/town/world/history' && !('requestId' in r.body) && r.world===here.worldInstanceId));
    assert.equal(attempts,0); assert.deepEqual(errors,[]);
    console.log(`R17-15 · 268 letters, filter, scroll, keyboard, late pages + simulated revoke/departure at ${width}px`);

    departed=false; version=undefined;
    await page.reload(); await enter(old);
    const button = name=>page.getByRole('button',{name,exact:true});
    const click = name=>button(name).click();
    await click('让已有朋友穿越');
    const index = projection.candidates.findIndex(c=>c.name==='alice');
    await page.selectOption('#transfer-friend',String(index));
    const {source:from,ref,generation,choice} = projection.candidates[index];
    assert.equal(choice.status,'none');
    for (const label of ['alice · alice',here.worldInstanceId.slice(0,8)]) {
      assert.ok((await page.innerText('#transfer-friend option:checked')).includes(label));
      assert.ok((await page.innerText('.transfer-route')).includes(label));
    }
    assert.ok((await page.innerText('.transfer-route')).includes(old.worldInstanceId.slice(0,8)));
    const sendProposal = async (title,action,status,version)=>{
      const [r] = await Promise.all([page.waitForResponse(base+'world/proposal'),click(title)]);
      assert.equal(r.status(),200);
      const body = r.request().postDataJSON();
      assert.deepEqual(body,{requestId:body.requestId,source:from,target:projection.target,ref,generation,action,version});
      assert.equal((await r.json()).status,status);
      await page.waitForSelector('#sheet:not([inert]) .transfer-choice');
    };
    await sendProposal('介绍目的地','introduce','introduced',0);
    await sendProposal('撤回介绍','revoke','revoked',1);
    await sendProposal('发出邀请','invite','invited',2);
    await page.waitForSelector('.transfer-choice:has-text("尚未答复")');
    await poll(); await layout('invited');
    assert.equal(await button('发出邀请').count(),0);
    assert.equal(await button('办理自愿迁居').count(),0);
    assert.equal(attempts,0);
    // Simulated statuses check UI policy, including expiry, refusal and private fields.
    simulated={status:'accepted',version:4,expiresAt:Date.now()-1,proposalRef:'expired-acceptance'};
    await click('刷新意愿'); await page.waitForSelector('.transfer-choice strong:has-text("已过期")');
    assert.equal(await button('办理自愿迁居').count(),0);
    for (const [status,label] of [['deferred','稍后再说'],['withdrawn','已撤回'],['expired','已过期'],['declined','已拒绝'],['proposed','主动提出']]) {
      simulated={status,expiresAt:null,version:4,proposalRef:'not-current',reason:'不应公开的原因'};
      await click('刷新意愿'); await page.waitForSelector(`.transfer-choice strong:has-text("${label}")`);
      assert.doesNotMatch(await page.innerText('#transfer'),/不应公开的原因|not-current/);
      assert.equal(await button('办理自愿迁居').count(),Number(status==='proposed'));
      assert.equal(await page.locator('#confirm-transfer').count(),0);
      if (status==='declined') {
        await click('管理迁居'); await button('确认管理迁居').waitFor();
        assert.match(await page.innerText('#transfer'),/即使朋友未同意或已拒绝/);
        await layout('administrative'); await click('返回上一步');
      }
    }
    assert.equal(requests.filter(r=>r.path==='/town/world/proposal').length,3);
    assert.equal(requests.filter(r=>r.path==='/town/world/transfer').length,0);
    simulated=undefined; accept=true;
    const [{nextAt}] = f.read(here,"SELECT nextAt FROM town_people WHERE id='alice'");
    f.advance(Math.max(1,Math.ceil((nextAt-f.config.clock())/1000)));
    await api.pulse();
    assert.equal(accept,false);
    await click('刷新意愿'); await page.waitForSelector('.transfer-choice:has-text("本人已接受邀请")');
    const candidate = projection.candidates.find(c=>c.name==='alice');
    assert.notEqual(candidate.choice.proposalRef,'not-current');
    await click('办理自愿迁居'); await layout('voluntary');
    assert.equal(await button('确认管理迁居').count(),0);
    const placeId = await page.inputValue('#transfer-place');
    const [response] = await Promise.all([page.waitForResponse(base+'world/transfer'),button('确认自愿迁居').press('Enter')]);
    const order=response.request().postDataJSON(),receipt=await response.json();
    assert.deepEqual(order,{requestId:order.requestId,source:candidate.source,target:projection.target,ref:candidate.ref,generation,
      placeId,confirmation:'voluntary',proposalRef:candidate.choice.proposalRef});
    assert.equal(receipt.cause,'voluntary'); assert.equal(receipt.stage,'DONE');
    await page.waitForSelector('#sheet:not([open])',{state:'attached'});
    assert.match(await page.innerText('#toast'),/自愿迁居完成/);
    assert.equal(f.read(old,"SELECT count(*) n FROM town_presence WHERE personaId='alice' AND state='PRESENT'")[0].n,1);
    assert.deepEqual(errors,[]);
    console.log(`R17-15 · real introduce/revoke/invite, simulated SDK acceptance, actual voluntary DONE at ${width}px`);
  } finally {await page?.close();await app?.close();await api?.close();await cleanup();}
}
