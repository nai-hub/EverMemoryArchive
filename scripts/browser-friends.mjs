import {preview} from './preview-friends.mjs';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';

import {homedir} from 'node:os';
import {existsSync} from 'node:fs';
const cached=join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??(existsSync(cached)?cached:'playwright'));
const out=readFileSync(new URL('../dist/friends-build.txt',import.meta.url),'utf8').trim();
const browser=await chromium.launch({
  executablePath:process.env.CHROME_BIN??'/bin/google-chrome',
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-default-apps'],
});

try {
  for (const width of [1366,390]) {
    const previewApp=await preview();
    const {origin,pair}=previewApp;
    assert.equal(typeof pair,'string');
    assert.ok(pair.length>0,'preview must expose its ephemeral pairing code');
    const page=await browser.newPage({viewport:{width,height:850},locale:'zh-CN'});
    const errors=[];
    const api=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{
      if (request.url().startsWith(`${origin}/api/`)) api.push({
        method:request.method(), url:request.url(), pair:request.headers()['x-ema-pair'],
        body:request.method()==='POST'?request.postDataJSON():null,
      });
    });
    await page.route('**/*',route=>route.request().url().startsWith(`${origin}/`)?route.continue():route.abort());
    page.setDefaultTimeout(12_000);
    try {
      await page.goto(origin);
      await page.waitForSelector('#pair-dialog[open]');
      assert.equal(new URL(page.url()).search,'');
      assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
      assert.equal(api[0].method,'GET');
      assert.equal(api[0].pair,undefined);

      await page.fill('#pair-code',pair);
      await page.click('#pair-submit');
      await page.waitForSelector('#start:enabled');
      assert.equal(await page.inputValue('#pair-code'),'');
      assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
      assert.ok(api.slice(1).every(request=>request.pair===pair));
      await assertLayout(page);
      await page.screenshot({path:join(out,`friends-welcome-${width}.png`),fullPage:true});

      await page.click('#start');
      await page.waitForSelector('#draft:enabled');
      assert.match(await page.textContent('#name'),/\S/);
      assert.equal((await postBodies(api,'/api/start')).length,1);
      assertCommand(postBodies(api,'/api/start')[0],['autonomy','enabled','requestId','thinking','version']);

      await page.fill('#draft','你好，今天想做什么？');
      await page.click('#send');
      await page.waitForFunction(()=>[...document.querySelectorAll('#messages .theirs p')].some(node=>node.textContent==='收到啦。'));
      assert.equal((await postBodies(api,'/api/message')).length,1);
      assertCommand(postBodies(api,'/api/message')[0],['requestId','text','version']);
      assert.match(await page.textContent('#action'),/阅读/);
      assert.equal(await page.inputValue('#draft'),'');
      await assertLayout(page);
      await page.screenshot({path:join(out,`friends-chat-${width}.png`),fullPage:true});

      const writesBeforeReload=api.filter(request=>request.method==='POST').length;
      await page.reload();
      await page.waitForSelector('#pair-dialog[open]');
      assert.equal(api.filter(request=>request.method==='POST').length,writesBeforeReload);
      assert.equal((await page.textContent('body')).includes('收到啦。'),false);
      await page.fill('#pair-code',pair);
      await page.click('#pair-submit');
      await page.waitForSelector('#draft:enabled');
      await page.waitForFunction(()=>[...document.querySelectorAll('#messages .theirs p')].some(node=>node.textContent==='收到啦。'));
      assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);

      assert.equal((await page.textContent('#unknown')).includes('$'),false);
      await page.selectOption('#thinking','high');
      await page.check('#autonomy');
      await page.focus('#thinking');
      const automaticState=page.waitForResponse(response=>response.url().endsWith('/api/state')&&response.request().method()==='GET');
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      assert.equal((await automaticState).ok(),true);
      assert.equal(await page.inputValue('#thinking'),'high');
      assert.equal(await page.isChecked('#autonomy'),true);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'thinking');

      // A second authorized client changes the version while this form has unsaved edits.
      await page.evaluate(async pairCode=>{
        const current=await (await fetch('../api/state',{headers:{'x-ema-pair':pairCode}})).json();
        const response=await fetch('../api/settings',{method:'POST',headers:{'content-type':'application/json','x-ema-pair':pairCode},
          body:JSON.stringify({version:current.version,requestId:crypto.randomUUID(),thinking:'low',autonomy:false,enabled:true})});
        if (!response.ok) throw Error(`concurrent settings failed: ${response.status}`);
      },pair);
      const refreshResponse=page.waitForResponse(response=>response.url().endsWith('/api/state')&&response.request().method()==='GET');
      await page.click('#refresh');
      assert.equal((await refreshResponse).ok(),true);
      await page.waitForSelector('#settings-conflict:not([hidden])');
      assert.equal(await page.inputValue('#thinking'),'high');
      assert.equal(await page.isChecked('#autonomy'),true);
      assert.equal(await page.isDisabled('#save-settings'),true);
      await page.click('#settings-rebase');

      const settingsResponse=page.waitForResponse(response=>response.url().endsWith('/api/settings')&&response.request().method()==='POST');
      await page.click('#save-settings');
      assert.equal((await settingsResponse).ok(),true);
      await page.waitForFunction(()=>document.querySelector('#save-settings').disabled);
      const settingBodies=postBodies(api,'/api/settings');
      assert.equal(settingBodies.length,2);
      for (const body of settingBodies) assertCommand(body,['autonomy','enabled','requestId','thinking','version']);
      assert.equal(settingBodies[1].thinking,'high');
      assert.equal(settingBodies[1].autonomy,true);
      assert.equal(settingBodies[1].enabled,true);
      assert.equal(api.filter(request=>request.method==='POST').length,writesBeforeReload+2);

      await page.route('**/api/state',async route=>{
        const response=await route.fetch();
        const json=await response.json();
        json.usage.unknown=1;
        await route.fulfill({response,json});
      });
      await page.fill('#draft','待核对测试');
      const unknownState=page.waitForResponse(response=>response.url().endsWith('/api/state')&&response.request().method()==='GET');
      await page.click('#refresh');
      assert.equal((await unknownState).ok(),true);
      await page.waitForSelector('#host-warning:not([hidden])');
      assert.match(await page.textContent('#host-warning'),/用量尚未确认/);
      assert.equal(await page.isDisabled('#send'),true);
      await page.unroute('**/api/state');
      await page.fill('#draft','');
      const clearedState=page.waitForResponse(response=>response.url().endsWith('/api/state')&&response.request().method()==='GET');
      await page.click('#refresh');
      assert.equal((await clearedState).ok(),true);
      await page.waitForFunction(()=>document.querySelector('#host-warning').hidden);

      await page.route('**/api/state',route=>route.abort());
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForFunction(()=>!document.querySelector('#error').hidden&&document.querySelector('#error').textContent.includes('自动更新已中断'));
      assert.equal(await page.textContent('#availability'),'连接中断');
      await page.unroute('**/api/state');
      const recovery=page.waitForResponse(response=>response.url().endsWith('/api/state')&&response.request().method()==='GET');
      await page.click('#refresh');
      assert.equal((await recovery).ok(),true);
      await page.waitForFunction(()=>document.querySelector('#error').hidden);
      assert.ok(api.filter(request=>request.pair).every(request=>request.pair===pair));
      assert.deepEqual(errors,[]);
      await assertLayout(page);
      console.log('friends browser verified',width,'px');
    } finally {
      await page.close();
      await previewApp.close();
    }
  }
} finally {
  await browser.close();
}

function postBodies(api,suffix) {
  return api.filter(request=>request.method==='POST'&&request.url.endsWith(suffix)).map(request=>request.body);
}
function assertCommand(body,keys) {
  assert.deepEqual(Object.keys(body).sort(),[...keys].sort());
  assert.equal(typeof body.requestId,'string');
  assert.equal(Number.isSafeInteger(body.version),true);
}
async function assertLayout(page) {
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'page must not overflow horizontally');
  assert.equal(await page.evaluate(()=>[...document.images].every(image=>image.complete&&image.naturalWidth>0)),true,'all artwork must load');
  const targets=await page.locator('button:visible,input:visible:not([type=checkbox]),select:visible,textarea:visible').evaluateAll(nodes=>nodes.map(node=>{
    const box=node.getBoundingClientRect(); return {width:box.width,height:box.height};
  }));
  assert.ok(targets.every(box=>box.width>=40&&box.height>=40),'visible controls must remain touchable');
}
