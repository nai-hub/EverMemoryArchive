import {strict as assert} from 'node:assert';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {serveLab} from './resident-lab.mjs';
const out=process.env.EMA_TOWN_SHOTS || mkdtempSync(join(tmpdir(),'ema-resident-'));
mkdirSync(out,{recursive:true});
process.env.HOME=mkdtempSync(join(tmpdir(),'ema-resident-home-'));
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/bin/google-chrome',args:['--enable-unsafe-swiftshader']});
try {
  for(const width of [1366,390]){
    const lab=await serveLab();
    const p=await browser.newPage({viewport:{width,height:width===390?844:765},hasTouch:width===390,isMobile:width===390});
    const errors=[];
    try {
      p.setDefaultTimeout(7500);
      p.on('console',m=>{if(m.type()==='error')errors.push(m.location().url+' '+m.text());});
      p.on('pageerror',e=>errors.push(e.message));
      p.on('request',req=>{if(!req.url().startsWith(lab.origin+'/'))errors.push(req.resourceType());});
      const click=selector=>width===390?p.tap(selector):p.click(selector);
      const wait=(selector,value)=>p.waitForFunction(([selector,value])=>document.querySelector(selector)?.textContent===value,[selector,value]);
      const shot=async label=>{
        await p.waitForSelector('#map[data-ready=pixi]:visible');
        assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await p.screenshot({path:join(out,`resident-${width}-${label}.png`)});
      };
      const response=await p.goto(lab.origin);assert.equal(response.status(),200);await p.waitForSelector('#join:visible');await shot('start');
      const resources=()=>p.evaluate(()=>performance.getEntriesByType('resource').map(r=>new URL(r.name).pathname));
      const exterior=await resources();
      for(const name of ['/bedplot.png','/rack.png','/workbench.png'])assert(exterior.includes(name));
      for(const name of ['/dist/study-room.js','/hook.png','/chest.png'])assert(!exterior.includes(name));
      await click('#join');await wait('#place','红瓦小屋');await shot('home');
      const interior=await resources();
      for(const name of ['/dist/study-room.js','/hook.png','/chest.png'])assert(interior.includes(name));
      // Hold a real outdoor PNG: the previous indoor frame must already be
      // hidden and cleared, not just covered when the next draw completes.
      const held=Promise.withResolvers();
      await p.route('**/white-shell.png',async route=>{await held.promise;await route.continue();},{times:1});
      const pending=p.waitForRequest('**/white-shell.png');
      try {
        await click('[data-exit=terrace]');await pending;await wait('#place','海景露台');
        assert(await p.locator('#map').evaluate(m=>getComputedStyle(m).visibility==='hidden' && m.width===1 && m.height===1));
      } finally {held.resolve();}
      await shot('terrace');
      await click('#talk');await click('#people button');await p.fill('#words','午后一起去海边吗？');
      await click('#send');await p.waitForFunction(()=>document.querySelector('#notice').textContent.includes('已当面说出'));
      await shot('speak');await click('#pack');await click('[aria-label="拿起 白贝壳"]');
      await p.waitForSelector('[aria-label="放下 白贝壳"]');await click('#pack');
      await click('[data-exit=home]');await wait('#place','红瓦小屋');
      await click('#pack');await click('[aria-label="收纳 白贝壳"]');await p.waitForSelector('[aria-label="取回 白贝壳"]');
      await shot('box');await click('#leave');await p.waitForSelector('#join:visible');
      await click('#join');await wait('#place','红瓦小屋');await click('#mode');
      await click('#pack');await click('[aria-label="取回 白贝壳"]');await p.waitForSelector('[aria-label="放下 白贝壳"]');
      await click('#mode');await shot('return');
      assert.deepEqual(errors,[]);console.log(width,'join / move / say / take / store / rejoin / retrieve / text and map OK');

      // 仅测试：原验收结束后才拦截现场读取。合成文字不代表原生发言或实际听闻。
      const view={present:true,place:{id:'terrace',name:'海景露台'},listeners:[],exits:[],floor:[],bag:[],heard:[
        {name:'甲',text:'潮水退了。',validForMs:30000},
        {name:'乙',text:'x'.repeat(300),validForMs:30000},
        {name:'丙',text:'<b>海风</b>',validForMs:30000}
      ]};
      let lag=0;
      await p.route('**/state',async route=>{
        const body=JSON.stringify({view});
        if(lag)await delay(lag);
        await route.fulfill({contentType:'application/json',body});
      });
      await click('#refresh');await wait('#place','海景露台');
      assert.deepEqual(await p.locator('#heard p').allTextContents(),view.heard.map(h=>`${h.name}：「${h.text}」`));
      assert.equal(await p.locator('#heard b').count(),0);
      assert.equal(await p.inputValue('#words'),'');
      assert.equal(await p.textContent('#notice'),'');
      assert(await p.evaluate(()=>document.querySelector('#bar').getBoundingClientRect().bottom<=innerHeight));
      await shot('heard-test');
      await click('#mode');await wait('#heard','');
      view.heard[0].validForMs=1000;
      await click('#refresh');await p.waitForSelector('#heard p:nth-child(3)');
      await wait('#heard p','乙：「'+view.heard[1].text+'」');
      delete view.heard;
      await click('#refresh');await wait('#heard','');
      assert.deepEqual(errors,[]);console.log(width,'TEST ONLY: synthetic hearing / switch / expiry / missing field OK');

      // 仅测试：请求已发出、尚未返回时切换视图，旧听闻不得回填。
      const delayedRefresh=async (ms,during)=>{
        lag=ms;
        await click('#refresh');await p.waitForSelector('#refresh:disabled');
        if(during)await during();
        await p.waitForSelector('#refresh:enabled');
        assert.equal(await p.textContent('#heard'),'');
      };
      view.heard=[{name:'甲',text:'早先的听闻',validForMs:30000}];
      await delayedRefresh(600,()=>click('#mode'));
      await p.waitForSelector('#map[data-ready=pixi]:visible');
      await delayedRefresh(600,async()=>{
        await p.evaluate(()=>{document.querySelector('#map').dataset.ready='text';});
        await wait('#mode','切换地图');
      });
      view.heard[0].validForMs=500;
      await delayedRefresh(1200);
      view.heard[0].validForMs=30000;
      view.validForMs=500;
      await delayedRefresh(1200);
      assert.equal(await p.isVisible('#local'),false);
      assert.deepEqual(errors,[]);console.log(width,'TEST ONLY: delayed switch / fallback / line and presence expiry OK');
    } catch(e){console.error(p.url(),errors,await p.evaluate(()=>document.body?.innerText).catch(()=>''));throw e;}
    finally{await p.close();await lab.close();}
  }
  console.log(out);
}finally{await browser.close();}
