// Run the assembled game with its own Penguin adapter and a disposable HOME.
// The browser drives real actions. No model, stored account or managed town.
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir,homedir} from 'node:os';
const cached=join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??(existsSync(cached)?cached:'playwright'));
const out=process.env.EMA_ISLE_SHOTS??mkdtempSync(join(tmpdir(),'isle-review-'));
mkdirSync(out,{recursive:true});
const temp=mkdtempSync(join(tmpdir(),'isle-ui-'));
process.env.PENGUIN_LIB??=join(homedir(),'.penguin/lib');process.env.HOME=temp;
for(const key of ['XDG_DATA_HOME','XDG_CACHE_HOME','XDG_CONFIG_HOME','PENGUIN_HOME','PENGUIN_MACHINE_HOME'])process.env[key]=join(temp,key);
const {playIsle}=await import('./play-isle.mjs');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN??'/bin/google-chrome',args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--disable-background-networking','--no-first-run']});
const source=process.argv.includes('--source');
const app=await playIsle({source});
console.log(source?'Source':'Packaged',out);
async function run(width,height){
  const mobile=width<600;
  const pg=await browser.newPage({viewport:{width,height},hasTouch:mobile,locale:'zh-CN'}),errors=[],posts=[];
  pg.setDefaultTimeout(12500);
  pg.on('pageerror',e=>errors.push(e.message));pg.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,100));});
  if(process.env.EMA_ISLE_TRACE)pg.on('response',async r=>{if(r.url().endsWith('/act')){const a=await r.json();console.log('action',a.view?.area,a.receipt?.status,a.receipt?.message,a.view?.walk?.motion?.path?.at(-1));}});
  pg.on('request',r=>{if(!r.url().startsWith(app.origin+'/'))errors.push('Unexpected origin');if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
  const get=()=>pg.evaluate(()=>JSON.parse(window.render_game_to_text()));
  const wait=async match=>pg.waitForFunction(match=>{
    const s=JSON.parse(window.render_game_to_text());
    return Object.entries(match).every(([k,v])=>JSON.stringify(s[k])===JSON.stringify(v));
  },match,{polling:70});
  const shot=async name=>{await pg.waitForTimeout(480);await pg.screenshot({path:join(out,`${name}-${width}.png`)});};
  const b=(name,selector='#isle')=>pg.locator(selector).getByRole('button',{name,exact:true}).first();
  const click=async(name,selector)=>{const target=b(name,selector);if(mobile)await target.tap();else await target.click();};
  const action=name=>click(name,'.ti-card');
  const close=()=>action('关闭面板');
  const walk=async place=>{
    await click('岛屿地图');await pg.locator(`[data-place=${place}]`).click();
    await wait({walking:false,area:place,state:place==='terrace'?'play':'life'});
  };
  try{
    await pg.goto(app.origin);await pg.waitForFunction(()=>window.render_game_to_text&&JSON.parse(window.render_game_to_text()).render.draws>0);
    await shot('title');assert.deepEqual(posts,[]);
    await click('登岛试玩');await wait({state:'play',area:'terrace'});await shot('spring');
    assert.ok((await get()).render.triangles>10000);
    await click('和缪缪说话');await wait({state:'talk'});await shot('meet');
    await pg.locator('.ti-form input').fill('你好，我刚搬到岛上。');await action('说出来');await wait({album:['缪缪']});await close();
    await click('拾取白贝壳');await wait({bag:['白贝壳']});
    await click('右转镜头');await shot('rotate');await click('回到身边');
    if(!mobile){
      await click('造景');await click('清除');await shot('edit');
      const p=(await get()).landmarks.bridge;await pg.mouse.click(p.x,p.y);await wait({version:2,undo:true});
      await shot('bridge-cut');await click('撤销');await wait({version:3,redo:true});await click('重做');await wait({version:4});
      await click('架桥');const gap=(await get()).landmarks.bridge;await pg.mouse.click(gap.x,gap.y);await wait({version:5});await click('完成');
      await click('岛屿地图');await action('俯瞰全岛');await pg.waitForTimeout(650);await shot('island');await click('回到身边');
      await pg.keyboard.press('ArrowDown');await wait({player:{x:15,y:23},walking:false});
      await pg.keyboard.press('f');await pg.waitForFunction(()=>!!document.fullscreenElement);await pg.keyboard.press('f');await pg.waitForFunction(()=>!document.fullscreenElement);
    }else{
      await click('造景');await click('野花');await shot('edit');
      await pg.touchscreen.tap(149,511);await wait({version:2});await click('撤销');await wait({version:3});await click('完成');
    }
    await walk('beach');await action('拾取粉贝壳');await wait({bag:['粉贝壳','白贝壳']});await close();await shot('beach');
    await walk('market');await pg.locator('.ti-card button').filter({hasText:'制作贝壳风铃'}).click();await wait({bag:['贝壳风铃']});await close();await shot('studio');
    await walk('garden');await action('种下海风花');await wait({garden:'seeded'});await action('给海风花浇水');await wait({garden:'sprout'});await close();await shot('garden');
    await walk('home');await pg.locator('.ti-card button').filter({hasText:/挂上|挂起|挂到/}).first().click();await wait({bag:[]});await close();await shot('home');assert.ok((await get()).render.houseOpen);
    await walk('terrace');await click('旅行菜单');await action('画面与取景');await action('日落');await shot('sunset');
    await click('AI 生活');assert.match(await pg.locator('.ti-card').innerText(),/临时试玩/);await close();
    await click('旅行菜单');await action('结束旅行');await action('返回标题');await pg.locator('#isle-start').waitFor();
    assert.ok(posts.includes('/api/harbor/close'));assert.ok(!posts.some(p=>p.includes('/ai/')));assert.deepEqual(errors,[]);
    console.log('OK',width,'real receipts, walking, editing, friends, garden, crafting and house');
  }catch(error){await shot('error');console.log('FAIL',width,errors,await get().catch(()=>null));throw error;}
  finally{await pg.close();}
}
try{await run(1440,900);await run(390,844);}finally{await browser.close();await app.close();}
