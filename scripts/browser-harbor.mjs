// S-DET: packaged workbench with real EMA stores, native receipts and PixiJS.
// The transport in the opt-in AI cases and explicit fault fixtures are synthetic.
// Use no account data.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempDisposableSync, mkdtempSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';

const cached=join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??(existsSync(cached)?cached:'playwright'));
const out=process.env.EMA_HARBOR_SHOTS??mkdtempSync(join(tmpdir(),'harbor-shots-'));
mkdirSync(out,{recursive:true,mode:0o700});
const temp=mkdtempDisposableSync(join(tmpdir(),'harbor-test-'));
process.env.PENGUIN_LIB=resolve(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'));
process.env.HOME=temp.path;
for(const key of ['XDG_DATA_HOME','XDG_CACHE_HOME','XDG_CONFIG_HOME','PENGUIN_HOME','PENGUIN_MACHINE_HOME']){
  process.env[key]=join(temp.path,key);
}
const {preview,sourcePreview}=await import('./preview-friends.mjs');
const {issueHarborAccess,revokeHarborAccess}=await import('../src/harbor-access.mjs');
const {sdk,tool,data,result}=await import('../test/ab-fixture.mjs');
const previewAccess={root:process.env.PENGUIN_HOME,projectId:'default_project'};
const browser=await chromium.launch({
  executablePath:process.env.CHROME_BIN??'/bin/google-chrome',
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run',
    '--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--disable-default-apps'],
});
console.log(sourcePreview?'Source':'Packaged','harbor',out);
const desktop={width:1360,height:765},mobile={width:390,height:844};
const title='#harbor';
async function run(name,scenario,options={},viewport=desktop){
  const direct=name==='standalone';
  const app=direct?await (await import('./play-harbor.mjs')).playHarbor():
    await preview({town:true,multiworld:true,...options});
  const page=await browser.newPage({viewport,locale:'zh-CN',hasTouch:viewport.width<500,serviceWorkers:'block'});
  const errors=[],writes=[];
  page.setDefaultTimeout(8500);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    if(!r.url().startsWith(app.origin+'/'))errors.push('External request');
    if(r.method()==='POST')writes.push(new URL(r.url()).pathname);
  });
  page.on('console',m=>{
    if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))errors.push(m.text().slice(0,180));
  });
  const ui=page.locator('dialog.sea[open]');
  const btn=label=>ui.getByRole('button',{name:label,exact:typeof label==='string'}).and(ui.locator('button:not([inert] *)'));
  const press=key=>page.keyboard.press(key);
  const click=label=>btn(label).first().click();
  const wait=label=>btn(label).first().waitFor();
  const state=()=>page.evaluate(()=>JSON.parse(window.render_game_to_text()));
  const check=async(fn,arg,timeout=11500)=>page.waitForFunction(fn,arg,{timeout,polling:65});
  const at=async place=>check(place=>{
    const a=JSON.parse(window.render_game_to_text());
    return a.place===place&&!a.moving&&a.graphics?.plate&&a.visible.length>0;
  },place);
  const sheet=async key=>check(key=>JSON.parse(window.render_game_to_text()).activePage===key,key);
  const snap=async id=>{
    await page.waitForTimeout(120);
    await page.screenshot({path:join(out,id+'.png')});
  };
  const boot=async()=>{
    await page.goto(app.origin+(direct?'/':'/ui/town.html'+title));
    await wait('入住试玩');
    await check(()=>JSON.parse(window.render_game_to_text()).graphics?.plate==='lane');
    assert.equal((await state()).graphics.render,'PixiJS WebGL');
  };
  const trial=async()=>{await click('入住试玩');await at('海景露台');};
  const route=async place=>{
    await ui.locator('button.sea-pin.exit').filter({hasText:place}).click();
    await at(place);
  };
  const close=async()=>{await press('Escape');await sheet(null);};
  const speak=async(text,person)=>{
    await click('与'+person+'说话');
    await sheet('talk');
    const field=ui.getByLabel('当面说的话');
    await field.fill(text);
    await field.press('Enter');
    await ui.locator('.sea-mywords').filter({hasText:text}).waitFor();
    await check(p=>JSON.parse(window.render_game_to_text()).album.includes(p),person);
  };
  const inBag=async list=>check(list=>JSON.stringify(JSON.parse(window.render_game_to_text()).items?.sort())===JSON.stringify(list),list.sort());
  const act=async label=>{await click(label);await sheet('life');};
  const api=async(path,world,payload)=>{
    const headers=world?{'x-ema-world':world.worldInstanceId,'x-ema-scope':world.scope,'x-ema-generation':String(world.runGeneration)}:{};
    const spec={headers:{...headers,origin:app.origin}};
    const url=app.origin+'/api/town/'+path;
    const r=payload?await page.request.post(url,{...spec,data:{requestId:randomUUID(),...payload}}):await page.request.get(url,spec);
    assert.equal(r.status(),200,path);
    return r.json();
  };
  try{
    await scenario({app,page,ui,state,btn,click,press,boot,snap,check,wait,at,sheet,close,trial,route,speak,inBag,act,api,writes});
    assert.deepEqual(errors,[]);
    console.log('OK',name);
  }catch(e){
    // Never print raw responses, session headers, model tickets or a pairing input.
    const mode=await state().catch(()=>null);
    if(mode?.activePage!=='pair')await snap('error-'+name).catch(()=>{});
    console.error(name,mode,errors);
    throw e;
  }finally{
    await page.close();await app.close();
  }
}

async function summer({page,ui,click,btn,press,boot,snap,wait,check,trial,state,close,speak,inBag,at,sheet,route,act,api,writes}){
  await boot();await snap('cover');
  assert.deepEqual(writes,[]);
  assert.equal((await api('worlds')).worlds.length,0);
  await trial();await snap('terrace');
  assert.deepEqual((await state()).album,[]);
  await press('e');await inBag(['白贝壳']);
  await speak('这片叶子是什么颜色的？','缪缪');
  await snap('conversation');
  await close();await press('m');await sheet('map');await snap('chart');
  assert.ok(await btn('篱笆菜园').isDisabled());
  await click('潮池海岸');await at('潮池海岸');await snap('beach');
  await click('拾取粉贝壳');await inBag(['粉贝壳','白贝壳']);
  await speak('潮池里有小螃蟹吗？','小潮');await close();
  await route('灯塔广场');await snap('square');
  await speak('我带来了两枚贝壳。','星渡');await close();
  await press('j');await sheet('people');
  assert.equal(await ui.locator('.sea-card b').count(),3);await snap('journal');
  await click('翻看与缪缪的相遇');await sheet('memory');await snap('keepsake');
  assert.ok((await ui.locator('.sea-paper').innerText()).includes('海景露台'));
  assert.equal(await btn('和缪缪说话').count(),0);
  await press('Escape');await sheet('people');await close();
  await route('篱笆菜园');
  await act('海风花圃');await click('种下海风花');await wait('给海风花浇水');
  await click('给海风花浇水');await ui.locator('progress').waitFor();await snap('seed');await close();
  await route('灯塔广场');await route('风铃工坊');await snap('workshop');
  await act('手作台');await snap('crafting');await click(/^制作贝壳风铃/);
  await inBag(['贝壳风铃']);await close();
  await route('灯塔广场');await act('公共风铃架');
  await click(/^贡献并安装/);await sheet('confirm');await click('放回背包');await sheet('life');await close();
  await inBag(['贝壳风铃']);
  await click('与星渡说话');await sheet('talk');
  await click(/^提议赠送/);await wait(/^撤回给星渡/);await inBag(['贝壳风铃']);await snap('offer');
  await click(/^撤回给星渡/);await wait(/^提议赠送/);await close();
  await route('篱笆菜园');
  await check(()=>JSON.parse(window.render_game_to_text()).garden==='bloom',null,36000);
  await snap('bloom');await act('海风花圃');await click('采摘海风花');await inBag(['海风花','贝壳风铃']);await close();
  await route('灯塔广场');await route('海景露台');await route('红瓦小屋');
  await act('小屋布置');await click('挂上贝壳风铃');await wait('取下贝壳风铃');
  await click('把海风花插进花瓶');await wait('取回海风花');await inBag([]);await close();await snap('home');
  await act('小屋布置');await click('取回海风花');await inBag(['海风花']);
  await click('收纳与取回');await click('存入箱中');await inBag([]);await click('取回');await inBag(['海风花']);
  await close();await act('小屋布置');await click('把海风花插进花瓶');await inBag([]);await close();
  await press('Escape');await click('暂时离场，保留本次进度');await wait('回到海港');
  await click('回到海港');await at('红瓦小屋');await act('小屋布置');
  await wait('取下贝壳风铃');await wait('取回海风花');await close();
  assert.equal((await state()).album.length,3);
  await click('离开海港');await click('结束试玩并回工坊');await ui.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>typeof window.render_game_to_text),'undefined');
  assert.equal((await api('worlds')).worlds.length,0);
  assert.ok(writes.every(s=>s.startsWith('/api/harbor/')&&!s.includes('/ai/')));
}
// Use real pointer clicks. Scripted element.click() skips browser hover
// bookkeeping and cannot detect retained sheets after closing the dialog.
async function reopen({page,app,ui,check,trial,press,click,wait,writes}){
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.goto(app.origin+'/ui/town.html');
  await page.evaluate(()=>{window.closedHarbors=[];});
  const launcher=page.locator('[data-harbor=library]');
  const listeners=[];
  for(let i=0;i<5;i++){
    await launcher.click();await wait('入住试玩');
    await check(()=>JSON.parse(window.render_game_to_text()).graphics?.plate==='lane');
    await trial();
    await ui.evaluate(el=>{window.closedHarbors.push(new WeakRef(el));});
    await press('Escape');await click('结束试玩并回工坊');await ui.waitFor({state:'detached'});
    await check(()=>document.activeElement?.dataset.harbor==='library'&&typeof window.render_game_to_text==='undefined');
    await page.waitForTimeout(240);
    await cdp.send('HeapProfiler.collectGarbage');
    const {metrics}=await cdp.send('Performance.getMetrics');
    listeners.push(metrics.find(m=>m.name==='JSEventListeners').value);
  }
  await cdp.send('HeapProfiler.collectGarbage');
  const held=await page.evaluate(()=>window.closedHarbors.filter(ref=>ref.deref()).length);
  console.log('Five harbor exits, retained dialogs:',held,'page listeners:',listeners);
  assert.equal(held,0);
  assert.equal(await page.locator('canvas.sea-canvas').count(),0);
  assert.equal(writes.filter(p=>p.endsWith('/close')).length,5);
}

async function phone({page,ui,btn,boot,wait,trial,at,click,press,close,check,state,snap,sheet,route,inBag}){
  await boot();
  for(const [width,height] of [[320,480],[640,320],[680,380],[720,720],[721,720],[390,844]]){
    await page.setViewportSize({width,height});
    await page.waitForTimeout(160);
    assert.ok(await ui.locator('.sea-start').evaluate(d=>[...d.children].every(e=>{
      const r=e.getBoundingClientRect();
      return r.left>=0&&r.top>0&&r.bottom<=innerHeight&&r.right<=innerWidth&&
        e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    })));
    if(width===721)assert.ok((await ui.locator('.sea-viewport').boundingBox()).height<height*.7);
    await snap('cover-'+width);
  }
  await trial();
  await snap('phone');
  const stick=await ui.locator('.sea-stick').boundingBox();
  assert.ok(stick);
  await page.touchscreen.tap(stick.x+stick.width*.28,stick.y+stick.height/2);
  await check(()=>{const a=JSON.parse(window.render_game_to_text());return !a.moving&&a.graphics.x<657;});
  await page.touchscreen.tap(stick.x+stick.width*.72,stick.y+stick.height/2);
  await check(()=>{const a=JSON.parse(window.render_game_to_text());return !a.moving&&a.graphics.x===657;});
  for(const label of ['红瓦小屋','灯塔广场','潮池海岸']){
    const rect=await btn(label).boundingBox();
    assert.ok(rect.x>=0&&rect.x+rect.width<=390&&rect.y>=0&&rect.y+rect.height<=844);
  }
  await btn('地图 M').tap();await sheet('map');await snap('phone-chart');await close();
  await btn('拾取白贝壳').first().tap();await inBag(['白贝壳']);
  await btn('与缪缪说话').tap();await sheet('talk');
  const input=ui.getByLabel('当面说的话');
  await input.fill('海岸上的纸飞机');await page.waitForTimeout(1800);
  assert.equal(await input.inputValue(),'海岸上的纸飞机');
  assert.ok(await input.evaluate(e=>document.activeElement===e));
  await btn('说出来').tap();
  await ui.locator('.sea-mywords').waitFor();await snap('phone-say');await close();
  await press('j');await sheet('people');await snap('phone-people');
  await btn('翻看与缪缪的相遇').tap();await sheet('memory');await snap('phone-keepsake');
  await btn('和缪缪说话').tap();await sheet('talk');await close();
  await route('红瓦小屋');await snap('phone-home');
  await click('设置和操作说明');await click('使用文字视图');await sheet('text');
  assert.equal((await state()).graphics,'文字');
  await click('海景露台');
  await check(()=>JSON.parse(window.render_game_to_text()).place==='海景露台');
  await wait('背包与收纳');await snap('phone-text');
  await click('切回画面');await at('海景露台');await inBag(['白贝壳']);
  await press('Escape');await click('暂时离场，保留本次进度');await wait('回到海港');
  await click('回工坊');await sheet('discard');await click('继续游玩');
  await at('海景露台');await inBag(['白贝壳']);
}

async function coastTouch({page,ui,boot,trial,snap,sheet,at,inBag,btn,close}){
  await boot();await trial();
  const clear=async()=>{
    const hits=await ui.locator('.sea-pin:not([hidden])').evaluateAll(els=>els.flatMap(el=>{
      const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width*.5,r.y+r.height*.5);
      return el.contains(hit)?[]:[el.ariaLabel+' under '+hit?.className];
    }));
    assert.deepEqual(hits,[]);
  };
  const walk=async(label,shot)=>{
    await btn(label).tap();await at(label);
    await page.waitForTimeout(490);await clear();
    if(shot)await snap(shot);
  };
  await btn('拾取白贝壳').first().tap();await inBag(['白贝壳']);
  await walk('潮池海岸','touch-pool');
  await page.setViewportSize({width:680,height:380});await page.waitForTimeout(350);
  await clear();await snap('touch-pool-before');
  // Drop the white shell directly beside the pink one. Hit both drawn
  // centers, without a toolbar shortcut or Playwright's click relocation.
  await btn('背包 B').tap();await btn('放下').tap();await inBag([]);await close();
  const finds=ui.locator('.sea-pin.find:not([hidden])');
  const touchFind=async label=>{
    const box=await finds.and(btn(label)).boundingBox();
    assert.ok(box);
    await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
  };
  assert.equal(await finds.count(),2);await clear();await snap('touch-pair');
  await page.setViewportSize(mobile);await page.waitForTimeout(350);await clear();
  await page.setViewportSize({width:680,height:380});await page.waitForTimeout(350);await clear();
  await touchFind('拾取粉贝壳');await inBag(['粉贝壳']);
  assert.equal(await finds.count(),1);await clear();
  await touchFind('拾取白贝壳');await inBag(['白贝壳','粉贝壳']);
  assert.equal(await finds.count(),0);
  await page.setViewportSize(mobile);await page.waitForTimeout(350);
  await clear();await walk('灯塔广场','touch-square');await walk('风铃工坊','touch-workshop');
  await btn('手作台').first().tap();await sheet('life');await btn(/^制作贝壳风铃/).tap();
  await inBag(['贝壳风铃']);await btn('收起').tap();await sheet(null);
  await walk('灯塔广场');await walk('篱笆菜园','touch-garden');await walk('灯塔广场');
  for(const [width,height] of [[320,568],[640,320]]){
    await page.setViewportSize({width,height});await page.waitForTimeout(360);await clear();
    await walk('潮池海岸','touch-pool-'+width);await walk('灯塔广场','touch-square-'+width);
  }
  await walk('海景露台');await walk('红瓦小屋');await walk('海景露台');
}
async function paired({page,ui,btn,boot,at,click,press,close,check,wait,snap,inBag,writes}){
  const redeem=async()=>{
    const {code}=await issueHarborAccess(previewAccess);
    await click('本机存档');
    await ui.getByLabel('本机一次码').fill(code);
    await click('打开存档');await at('海景露台');
    assert.ok(!(await page.url()).includes(code));
    assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
  };
  await boot();await click('本机存档');await snap('save');
  await ui.getByLabel('本机一次码').fill('x'.repeat(24));await click('打开存档');
  await ui.getByText(/一次码无效/).waitFor();
  await redeem();await press('e');await inBag(['白贝壳']);
  await press('Escape');await click('离开并回工坊');await ui.waitFor({state:'detached'});
  await page.locator('[data-harbor=library]').click();
  await redeem();await inBag(['白贝壳']);await press('t');
  await ui.getByLabel('当面说的话').fill('仅在当前窗口编辑的内容');
  revokeHarborAccess(previewAccess);
  await wait('本机存档');assert.equal(await ui.locator('input').count(),0);
  assert.ok(!writes.some(s=>s.includes('/ai/')));
}

async function standalone({page,ui,boot,press,snap,wait,click,at,trial,inBag,state,writes,close}){
  await boot();await snap('direct-cover');
  assert.equal(await ui.locator('.sea-quit').count(),0);
  await click('本机存档');
  await ui.locator('summary').click();
  assert.ok((await ui.innerText()).includes('pnpm play:harbor -- --model'));
  await snap('direct-access');await close();
  assert.deepEqual(writes,[]);
  await trial();await snap('direct-terrace');
  await press('e');await inBag(['白贝壳']);
  await press('Escape');await click('结束试玩，返回标题');
  await wait('入住试玩');
  const open=async()=>{
    const {code}=await issueHarborAccess(previewAccess);
    await click('本机存档');await ui.getByLabel('本机一次码').fill(code);
    await click('打开存档');await at('海景露台');assert.ok(!page.url().includes(code));
  };
  await open();await inBag([]);
  await press('e');await inBag(['白贝壳']);
  await press('Escape');await click('关闭存档，返回标题');await wait('入住试玩');
  await open();await inBag(['白贝壳']);
  await page.setViewportSize(mobile);await press('j');await snap('direct-book');
  await click('了解 AI 生活');await snap('direct-ai');await close();
  assert.equal((await state()).modelActive,false);
  assert.ok(writes.every(p=>p.startsWith('/api/harbor/')&&!p.includes('/ai/')));
  revokeHarborAccess(previewAccess);
  await wait('本机存档');
}

async function modelRun(autonomous=false){
  const requests=[];
  const model={id:'demo/harbor',provider:'demo',modelId:'harbor',thinking:['low'],contextWindow:131072,inputPrice:142857,outputPrice:285714};
  const file=sdk.projectConfigPath(previewAccess.root,previewAccess.projectId);
  mkdirSync(dirname(file),{recursive:true});writeFileSync(file,'isolated-fixture',{mode:0o600});
  const question='你想把什么颜色留在拓印册里？',answer='我想留下叶脉间的银绿。';
  const harborFixture={
    sdkPath:join(process.env.PENGUIN_LIB,'node_modules/@prismshadow/penguin-core/dist/index.js'),
    listModels:async()=>[model],
    generate:async req=>{
      assert.ok(req.permit(Buffer.byteLength(req.wire)));
      const input=JSON.parse(req.wire);
      requests.push(input);
      let event=sdk.assistantText('');
      if(autonomous){
        if(requests.length===1)event=tool('move',{
          destinationRef:data(input).scene.destinations.find(d=>d.name==='灯塔广场').destinationRef
        });
        if(requests.length===2)event=tool('rest',{duration:60});
      }else if(requests.length===1)event=tool('say',{text:answer,targetRef:data(input).scene.residents[0].targetRef});
      return {inputUnits:1000,outputUnits:100,value:[event]};
    }
  };
  const {code}=await issueHarborAccess({...previewAccess,...harborFixture,sdk},model.id);
  if(autonomous)return run('autonomy',async({ui,boot,at,click,press,close,snap,check,state,writes,route,speak})=>{
    await boot();await click('本机存档');
    await ui.getByLabel('本机一次码').fill(code);await click('打开存档');await at('海景露台');
    assert.deepEqual((await state()).people,['缪缪']);
    await press('j');await click('开启 AI 自主生活');await click('同意本次费用并开启');
    await check(()=>JSON.parse(window.render_game_to_text()).modelActive===true);
    const n=writes.filter(p=>p.endsWith('/act')).length;
    await check(()=>JSON.parse(window.render_game_to_text()).people?.length===0,null,26000);
    assert.equal(writes.filter(p=>p.endsWith('/act')).length,n); // No player input sparked the turn.
    assert.equal(requests.length,2);
    assert.equal(result(requests[1]).status,'committed');assert.equal(result(requests[1]).to,'灯塔广场');
    assert.equal(await ui.locator('button.sea-pin.friend').count(),0);
    await snap('after-native-move');
    await press('j');await click('管理 AI 生活');await click('停止 AI 生活');
    await check(()=>JSON.parse(window.render_game_to_text()).modelActive===false);
    await route('灯塔广场');
    assert.deepEqual((await state()).people.sort(),['缪缪','星渡'].sort());
    await press('j');await ui.getByText('休息',{exact:true}).waitFor();await snap('after-native-rest');await close();
    await speak('这里看得见灯塔。','缪缪');await close();
    await press('j');await click('翻看与缪缪的相遇');
    await ui.getByText('灯塔广场 · 初识',{exact:true}).waitFor();await snap('square-keepsake');
    assert.equal(requests.length,2);
    console.log('Two synthetic decisions, real native move receipt and rest seen from a second location');
  },{harborFixture});
  await run('consent',async({page,ui,boot,at,click,press,close,speak,snap,check,state,writes,wait})=>{
    await boot();await click('本机存档');
    await ui.getByLabel('本机一次码').fill(code);await click('打开存档');await at('海景露台');
    assert.deepEqual((await state()).items,[]);
    await press('j');await click('开启 AI 自主生活');
    const consent=await ui.locator('.sea-paper').innerText();
    for(const phrase of [model.id,'0.10','0.30','赠回','拒绝','安装','记忆','8 秒']){
      assert.ok(consent.includes(phrase),phrase);
    }
    await snap('consent');assert.equal(requests.length,0);
    await click('同意本次费用并开启');
    await check(()=>JSON.parse(window.render_game_to_text()).modelActive===true);
    await speak(question,'缪缪');await ui.locator('.sea-replies').filter({hasText:answer}).waitFor();
    assert.equal(requests.length,2);
    assert.ok(data(requests[0]).memories.some(m=>m.description.directed&&m.description.text===question));
    assert.equal(result(requests[1]).status,'committed');
    await snap('synthetic-say');await close();await press('j');await click('管理 AI 生活');await click('停止 AI 生活');
    await check(()=>JSON.parse(window.render_game_to_text()).modelActive===false);
    assert.equal(writes.filter(p=>p.endsWith('/ai/start')).length,1);
    assert.equal(writes.filter(p=>p.endsWith('/ai/stop')).length,1);
    const start=async()=>{
      await press('j');await click('开启 AI 自主生活');await click('同意本次费用并开启');
      await check(()=>JSON.parse(window.render_game_to_text()).modelActive===true);
    };
    await start();
    const beat=await page.waitForResponse('**/api/harbor/ai/pulse');
    assert.equal(beat.status(),200);
    await page.route('**/api/harbor/state',r=>r.abort(),{times:1});
    await wait('停用并核验');await snap('lost-contact');
    const pulses=writes.filter(p=>p.endsWith('/ai/pulse')).length;
    await page.waitForTimeout(8600);
    assert.equal(writes.filter(p=>p.endsWith('/ai/pulse')).length,pulses);
    await click('停用并核验');await at('海景露台');
    assert.equal((await state()).modelActive,false);
    await start();
    await page.route('**/api/harbor/close',r=>r.abort(),{times:1});
    await click('离开海港');await click('离开并回工坊');await wait('停用并核验');
    assert.ok(await ui.isVisible());await click('停用并核验');await ui.waitFor({state:'detached'});
    assert.equal(requests.length,2);
    const next=await issueHarborAccess({...previewAccess,...harborFixture,sdk},model.id);
    await page.locator('[data-harbor=library]').click();
    await click('本机存档');await ui.getByLabel('本机一次码').fill(next.code);
    await click('打开存档');await at('海景露台');await start();
    revokeHarborAccess(previewAccess);
    await wait('停用并核验');await click('停用并核验');
    await wait('返回标题，不再核验');await snap('revoked');
    await click('返回标题，不再核验');await wait('本机存档');
    assert.ok((await ui.innerText()).includes('未取得停用回执'));
    assert.equal(requests.length,2);
    console.log('Synthetic native say, actual EMA hearing, two metered synthetic requests, no provider contacted');
  },{harborFixture});
}

// Model the latency of an otherwise authorized snapshot. An expired line
// must never appear. Each still visible line disappears on its own deadline.
async function hearing({page,ui,boot,trial,press}){
  await boot();await trial();await press('t');
  await ui.getByLabel('当面说的话').waitFor();
  const block=Promise.withResolvers();let shown=false;
  await page.route('**/api/harbor/state',async r=>{
    const answer=await r.fetch();const payload=await answer.json();
    if(!shown){
      shown=true;
      payload.view.heard=['已过期','近时','最新'].map((text,i)=>({name:'缪缪',text,validForMs:[15,850,3200][i]}));
      await new Promise(resolve=>setTimeout(resolve,140));
    }else await block.promise;
    await r.fulfill({response:answer,json:payload});
  });
  try{
    const lines=ui.locator('.sea-replies p');
    await lines.filter({hasText:'近时'}).waitFor();
    assert.equal(await lines.count(),2);
    await lines.filter({hasText:'近时'}).waitFor({state:'detached'});
    assert.equal(await lines.count(),1);
    assert.ok((await lines.innerText()).includes('最新'));
    await lines.waitFor({state:'detached'});
    assert.equal(await ui.locator('.sea-said').count(),0);
  }finally{block.resolve();}
}

async function keys({page,ui,boot,trial,press,at,wait,check,state,snap,click,inBag,writes}){
  await boot();await trial();
  await page.keyboard.down('Shift');await page.keyboard.down('a');
  await check(()=>JSON.parse(window.render_game_to_text()).graphics.x<610);
  await page.keyboard.up('a');await page.keyboard.up('Shift');await at('海景露台');
  const x=(await state()).graphics.x;assert.ok(x<657);
  await page.mouse.click(789,280);
  await wait('停下');await click('停下');await at('海景露台');
  assert.ok((await state()).graphics.y>280);
  await page.mouse.move(620,460);await page.mouse.wheel(0,-120);await page.waitForTimeout(170);
  assert.ok((await state()).graphics.zoom>1);
  await page.mouse.down();await page.mouse.move(780,500,{steps:4});await page.mouse.up();
  await press('-');await check(()=>JSON.parse(window.render_game_to_text()).graphics.zoom===1);
  await press('f');await check(()=>!!document.fullscreenElement);await press('f');await check(()=>!document.fullscreenElement);
  await page.waitForTimeout(550);
  if(await ui.locator('.sea-pin.find[aria-label="走近白贝壳"]').isVisible()){
    await click('走近白贝壳');
    await check(()=>{const s=JSON.parse(window.render_game_to_text());return s.graphics.x===657&&!s.moving;});
  }
  await wait('拾取白贝壳');
  // The host commits, but both the response and the first lookup are lost.
  // A human rechecks the same key. No second POST may mutate the world.
  const n=writes.filter(p=>p.endsWith('/act')).length;
  let id;
  await page.route('**/api/harbor/act',async r=>{id=r.request().postDataJSON().requestId;await r.fetch();await r.abort();},{times:1});
  await page.route('**/api/harbor/receipt',async r=>{
    assert.equal(r.request().postDataJSON().requestId,id);
    const answer=await r.fetch();await r.fulfill({response:answer,json:{...await answer.json(),receipt:null}});
  },{times:1});
  await press('e');await wait('查询原单');await snap('lookup');
  await press('Escape');await wait('查询原单');
  await click('离开海港');await wait('继续查询');await snap('confirm-recovery');
  await press('Escape');await wait('查询原单');
  assert.equal(writes.filter(p=>p.endsWith('/close')).length,0);
  await click('查询原单');await at('海景露台');await inBag(['白贝壳']);
  assert.equal(writes.filter(p=>p.endsWith('/act')).length,n+1);
  await snap('recovered');
}

async function observation({app,page,ui,btn,api,click,snap,sheet,trial,wait,press,close,inBag,writes,state}){
  await api('world/create',null,{presetId:'preset.seaside',version:'1.0.0'});
  const [world]=(await api('worlds')).worlds;
  const scene=await api('world/scene',world);
  assert.equal(scene.phase,'day');
  const fixtures=id=>scene.objects.filter(o=>o.place===id).map(o=>o.id);
  for(const id of ['casement','cupboard','kitchen-stove','cup-white','jug']){
    assert.ok(fixtures('kitchen').includes(id),id);
  }
  assert.ok(!fixtures('kitchen').includes('cup-blue')); // Still inside the cupboard.
  assert.equal(fixtures('bedroom').filter(id=>id.startsWith('attic-bed-')).length,3);
  let current=await api('state',world);
  for(const [id,name] of [['sea_a','南星'],['sea_b','秋帆']]){
    current=await api('create',world,{version:current.version,id,name,address:'朋友',profile:'喜欢在海边散步。',training:'',avatar:''});
  }
  await page.goto(app.origin);await page.locator('[data-harbor=home]').click();
  await trial();await press('e');await inBag(['白贝壳']);
  await press('Escape');await click('暂时离场，保留本次进度');await wait('回到海港');
  const old=writes.length;
  await page.route('**/api/town/world/scene',r=>r.fulfill({status:403,json:{error:'FORBIDDEN'}}),{times:1});
  await click('看望朋友');await ui.getByText(/公开场景暂时不可用/).waitFor();
  await wait('回到海港');assert.equal(writes.length,old);
  await click('回到海港');await inBag(['白贝壳']);
  await click('离开海港');await click('结束试玩并回工坊');await ui.waitFor({state:'detached'});
  await page.locator('[data-harbor=home]').click();
  const n=writes.length;
  await click('看望朋友');await wait('朋友手册 J');await snap('observe');
  assert.equal((await state()).mode,'watch');
  for(const [label,plate] of [[/厨房/,'kitchen'],[/阁楼卧室/,'attic'],['海景露台','quay'],['潮池海岸','tide'],['灯塔广场','hill']]){
    await press('m');await click(label);await sheet(null);
    await page.waitForFunction(value=>JSON.parse(window.render_game_to_text()).graphics.plate===value,plate);
    await snap('watch-'+plate);
  }
  await press('m');await click(/书房/);await sheet(null);
  await press('j');await click('秋帆');await sheet('friend');await click('回工坊私聊');
  await page.locator('.thread-head h2').filter({hasText:'秋帆'}).waitFor();
  assert.equal(writes.length,n);
  if(await page.locator('#chat-back').isVisible())await page.click('#chat-back');
  await page.click('#world-manager');
  const entry=page.locator('.world-entry').first();
  await entry.getByRole('button',{name:'暂停',exact:true}).click();
  await entry.getByRole('button',{name:'只读查看'}).click();
  await page.locator('[data-harbor=paused]').click();await click('看望朋友');
  await wait('地图 M');await ui.locator('.sea-weather').filter({hasText:'已暂停'}).waitFor();
  const shot=()=>ui.locator('.sea-canvas').screenshot();
  const before=await shot();await page.waitForTimeout(480);assert.ok(before.equals(await shot()));
  await snap('paused');
}

async function delayedArt({app,page,wait,trial,writes,state,at,route}){
  // Enter before the title illustration arrives. The late texture cannot
  // displace the quay, survive in the cache or start a second trip.
  const held=Promise.withResolvers(),arrived=Promise.withResolvers();
  const loaded=[];
  page.on('request',r=>{
    const name=new URL(r.url()).pathname.split('/').at(-1);
    if(name.endsWith('.webp'))loaded.push(name);
  });
  await page.route('**/town-lane.webp',async r=>{
    const response=await r.fetch();arrived.resolve();await held.promise;await r.fulfill({response});
  },{times:1});
  try{
    await page.goto(app.origin+'/ui/town.html#harbor',{waitUntil:'domcontentloaded'});
    await wait('入住试玩');await arrived.promise;
    assert.deepEqual(writes,[]);
    assert.ok(!loaded.includes('town-quay.webp'));
    await trial();
    assert.equal((await state()).graphics.images,3);
  }finally{held.resolve();}
  await page.waitForTimeout(550);
  await at('海景露台');
  const {graphics}=await state();
  assert.equal(graphics.plate,'quay');assert.equal(graphics.images,3);
  assert.equal(loaded.filter(s=>s==='town-quay.webp').length,1);
  assert.equal(writes.filter(s=>s.endsWith('/start')).length,1);
  await route('红瓦小屋');assert.equal((await state()).graphics.images,3);
}

async function fallback({app,page,ui,click,press,wait,sheet,snap,inBag}){
  await page.route('**/town-cast.webp',r=>r.abort());
  await page.goto(app.origin+'/ui/town.html#harbor');
  await click('入住试玩');await sheet('text');await click('拾取白贝壳');await inBag(['白贝壳']);
  await click('朋友手册');await sheet('people');await click('缪缪');await sheet('talk');await snap('text-say');
  await press('Escape');await sheet('text');await click('离开海港');await click('结束试玩并回工坊');
  await ui.waitFor({state:'detached'});
}
async function reordered({page,boot,trial,route,press,click,ui,at,inBag,close,sheet}){
  await boot();await trial();await press('e');await inBag(['白贝壳']);
  await route('潮池海岸');await press('e');await inBag(['白贝壳','粉贝壳']);
  await press('b');await sheet('bag');
  const first=ui.locator('.sea-row').first(),selected=await first.locator('b').innerText();
  const hold=Promise.withResolvers(),arrived=Promise.withResolvers();
  await page.route('**/api/harbor/state',async r=>{
    const answer=await r.fetch();const payload=await answer.json();
    payload.view.bag.reverse();arrived.resolve();
    await hold.promise;await r.fulfill({response:answer,json:payload});
  },{times:1});
  await arrived.promise;
  try{await first.getByRole('button',{name:'放下'}).click();}finally{hold.resolve();}
  await inBag(['白贝壳','粉贝壳'].filter(label=>label!==selected));
  await close();await at('潮池海岸');await click('拾取'+selected);await inBag(['粉贝壳','白贝壳']);
}
// Optional measurements for the built local game. Mark actual WebGL draws,
// not unrelated CSS animations or empty requestAnimationFrame callbacks.
async function timings({page,boot,trial,state,writes}){
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.addInitScript(()=>{
    const log=window.harborTiming={times:[],cover:0,joined:0,terrace:0};
    document.addEventListener('click',e=>{
      if(e.target.closest('.sea-start .sea-primary'))log.joined=performance.now();
    },true);
    for(const {prototype} of [WebGLRenderingContext,WebGL2RenderingContext]){
      const draw=prototype.drawElements;
      prototype.drawElements=function(...args){
        const value=draw.apply(this,args);
        if(this.canvas.classList?.contains('sea-canvas')){
          if(!log.cover)log.cover=performance.now();
          if(log.joined&&!log.terrace&&document.querySelector('.sea[data-mode=play]')){
            log.terrace=performance.now()-log.joined;
          }
          const stamp=document.timeline.currentTime;
          if(stamp!==log.times.at(-1))log.times.push(stamp);
        }
        return value;
      };
    }
  });
  await boot();await trial();
  await page.keyboard.press('+');await page.keyboard.press('+');
  await page.waitForTimeout(500);
  const {width,height}=page.viewportSize();
  const [x,y]=await page.evaluate(()=>{
    for(const [u,v] of [[.64,.49],[.39,.43],[.28,.6],[.45,.7]]){
      const x=Math.round(innerWidth*u),y=Math.round(innerHeight*v);
      if(document.elementFromPoint(x,y)?.matches('canvas.sea-canvas'))return [x,y];
    }
    throw Error('No exposed ground to pan');
  });
  await page.mouse.move(x,y);await page.mouse.down();
  await page.evaluate(()=>{window.harborTiming.times.length=0;});
  let peak=0;
  for(let i=0;i<150;i++){
    await page.mouse.move(x+Math.sin(i*.091)*width*.18,y+Math.sin(i*.09)*height*.09);
    if(i%10===0){
      const {metrics}=await cdp.send('Performance.getMetrics');
      peak=Math.max(peak,metrics.find(m=>m.name==='JSHeapUsedSize').value);
    }
  }
  await page.mouse.up();
  const {times,cover,terrace}=await page.evaluate(()=>window.harborTiming);
  const {graphics}=await state();
  const intervals=times.slice(1).map((t,i)=>t-times[i]).sort((a,b)=>a-b);
  assert.ok(cover>0&&terrace>0&&intervals.length>0);
  assert.equal(writes.filter(p=>p.endsWith('/act')).length,1);
  assert.ok(!writes.some(p=>p.includes('/ai/')));
  const ms=n=>Math.round(n*100)/100;
  console.log(JSON.stringify({width,height,coverMs:ms(cover),terraceMs:ms(terrace),
    frames:times.length,p95Ms:ms(intervals[Math.ceil(intervals.length*.95)-1]),peak,
    images:graphics.images,sprites:graphics.sprites}));
}

const scenarios={summer,phone,coastTouch,reopen,delayedArt,paired,keys,observation,fallback,reordered,hearing,model:modelRun,autonomy:modelRun,
  ...(!sourcePreview&&{standalone})};
try{
  for(const name of process.argv.length>2?process.argv.slice(2):Object.keys(scenarios)){
    if(name==='timings'&&!sourcePreview){
      console.log('Isolated local renderer',browser.version());
      for(const size of [{width:1366,height:765},mobile]){
        for(let i=0;i<3;i++)await run('standalone',timings,{},size);
      }
      continue;
    }
    assert.ok(Object.hasOwn(scenarios,name),'Unknown scenario for this build');
    previewAccess.root=process.env.PENGUIN_HOME=join(temp.path,'project-'+name);
    if(name==='model'||name==='autonomy')await modelRun(name==='autonomy');
    else {
      // Daylight in the isolated seaside preset, independent of the test host's time zone.
      const options=name==='observation'?{worldClock:()=>new Date(2026,5,1,11,30).getTime()}:{};
      await run(name,scenarios[name],options,['phone','coastTouch'].includes(name)?mobile:desktop);
    }
  }
}finally{
  await browser.close();temp.remove();
}
