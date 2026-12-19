// Offline S-DET. The preview owns the temporary archive and synthetic Penguin responses.
import {preview} from './preview-friends.mjs';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const cached = join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? (existsSync(cached) ? cached : 'playwright'));
const out = readFileSync(new URL('../dist/friends-build.txt',import.meta.url),'utf8').trim();
const browser = await chromium.launch({
  executablePath:process.env.CHROME_BIN ?? '/bin/google-chrome',
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-default-apps'],
});
try {
  for (const width of [1366,390]) {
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
  const click = selector => page.click(selector);
  const fill = (id,value) => page.fill('#'+id,value);
  const select = (id,value) => page.selectOption('#'+id,value);
  const tab = id => click(`[data-view="${id}"]`);
  const category = id => click(`#categories [aria-controls="${id}-panel"]`);
  const flash = 'deepseek/deepseek-v4-flash', pro = 'deepseek/deepseek-v4-pro';
  const bodies = path => requests.filter(r => r.path === path).map(r => r.body);
  const writes = () => requests.filter(r => r.method === 'POST' && !['feed','history','external','export','growth','qr','ledger'].includes(r.path));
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
      const overflow = [...root.querySelectorAll('.sheet-body,#settings,#limits,#budget-form,#usage,#budget-preview,#pending,#chat-budget,#ledger-panel,#ledger-query,#growth-panel,#channels,.role-bar,.models,#card-list,.bubble,.save-row,.setting-menu')]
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
    await page.waitForSelector('#app:not([inert]) #add');
    assert.equal(await page.locator('#access-dialog[open],input[type=password],#pair-code,#logout').count(),0);
    assert.doesNotMatch(await page.textContent('body'),/配对/);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length),0);
    assert.equal(page.url(),origin+'/ui/town.html');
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
    await Promise.all([response('state'),click('#refresh')]);
    await page.waitForSelector('#refresh:enabled');
  }
  await page.goto(origin+'/ui/town.html');
  await entered();
  assert.deepEqual(requests.map(r => [r.method,r.path]),[['GET','state']]);
  await checkFetches();
  await page.reload();
  await entered();
  assert.deepEqual(requests.map(r => [r.method,r.path]),[['GET','state'],['GET','state']]);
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
  const message = await command('#send','message',['room','text','mention']);
  assert.equal(message.b.room,session); assert.equal(message.b.mention,null);
  await page.waitForSelector('#messages .message:not(.mine) .bubble:text-is("收到啦。")');
  assert.equal(await page.locator('#messages b').count(),0);
  await screenshot('chat');

  await click('#add');
  await fill('identifier','yu_02');
  const card = {name:'林溪',profile:'喜欢在树荫下读书。',history:'不应导入的字段'};
  await page.setInputFiles('#card-file',{name:'card.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(card))});
  await page.waitForFunction(() => document.querySelector('#profile').value==='喜欢在树荫下读书。');
  await fill('address','舟舟');
  const second = await command('#save-person','create',creation);
  assert.equal(second.b.training,''); assert.equal(second.b.avatar,'');
  assert.equal(second.result.people.length,2);
  assert.equal(await page.locator('#messages .bubble').count(),0);
  await fill('draft','第二位朋友的草稿');
  await select('person','lin_01');
  assert.equal(await page.inputValue('#draft'),'');
  await fill('draft','第一位朋友的草稿');
  await click('#contacts .contact:first-child');
  assert.match(await page.textContent('#audience'),/本世界所有人可见/);
  assert.equal(await page.inputValue('#draft'),'');
  await select('mention','yu_02');
  await fill('draft','这里的傍晚真美。');
  await select('person','yu_02');
  assert.equal(await page.inputValue('#draft'),'第二位朋友的草稿');
  await click('#contacts .contact:first-child');
  assert.equal(await page.inputValue('#mention'),'yu_02');
  const shared = await command('#send','message',['room','text','mention']);
  assert.equal(shared.b.room,'public'); assert.equal(shared.b.mention,'yu_02');
  assert.equal((await page.textContent('#messages')).includes(greeting),false);
  await fill('draft','给所有人问好');
  assert.equal((await command('#send','message',['room','text','mention'])).b.mention,null);
  await screenshot('public');
  await select('person','lin_01');
  assert.equal(await page.inputValue('#draft'),'第一位朋友的草稿');
  assert.ok(await page.isDisabled('#send'));
  await fill('draft','');
  await click('#review');
  await page.waitForSelector('#history .bubble');
  await command('#new-session','session',['id']);
  assert.equal(await page.locator('#messages .bubble').count(),0);
  await click('#review');
  await select('sessions',session);
  await page.waitForSelector('#history .bubble');
  assert.ok((await page.textContent('#history')).includes(greeting));
  assert.deepEqual(bodies('history').at(-1),{room:session,before:0});
  await screenshot('archive');
  await click('#close');

  await tab('world');
  await page.waitForSelector('.marker');
  await click('#list-tab'); await click('#entities button'); await click('#map-tab');
  if (await page.isEnabled('#follow')) await page.check('#follow');
  const buildKeys = ['name','placeId','kind','texture'];
  await click('#build');
  await click('.presets button:first-of-type');
  await fill('building-name','山海图书馆');
  await page.check('#texture');
  await screenshot('build');
  const library = await command('#confirm-build','build',[...buildKeys,'region']);
  assert.equal(library.b.texture,true);
  const location = library.result.world.places.find(p => p.name==='山海图书馆');
  assert.ok(location?.neighbors.includes(library.b.placeId));
  for (const [kind,name] of [['book','春日来信'],['water','清水'],['food','米饭'],['item','纸风车'],['place','南坡'],['house','木屋']]) {
    await click('#build'); await select('kind',kind); await select('target',location.id); await fill('building-name',name);
    const keys = [...buildKeys];
    if (kind==='book') { keys.push('pages'); await fill('pages','春天到了。\n海风也来了。'); }
    if (['food','water'].includes(kind)) { keys.push('portions'); await fill('portions','3'); }
    const result = await command('#confirm-build','build',keys);
    assert.equal(result.b.texture,false);
    assert.equal(result.b.kind,kind);
    if (kind==='book') assert.deepEqual(result.b.pages,['春天到了。','海风也来了。']);
  }
  await click('.marker:has-text("山海图书馆")');
  assert.match(await page.textContent('#detail'),/春日来信/);
  await screenshot('world');

  // Separate projection fixtures exercise older content without asking anyone to publish.
  const reads = writes().length;
  const at = library.result.world.tick;
  const stateRoute = base+'state';
  const overlay = async (route,extra) => {
    const real = await route.fetch();
    await route.fulfill({response:real,json:{...await real.json(),...extra}});
  };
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
  await tab('chat'); await click('#review');
  assert.equal(await page.locator('#sessions option[value="old-group"]').count(),0);
  assert.match(await page.textContent('#sessions option[value="qq-private"]'),/QQ 私聊/);
  await page.route(base+'external',route => route.fulfill({json:{messages:[{direction:'in',at,text:'私聊回顾'}],more:false}}),{times:1});
  await select('sessions','qq-private');
  await page.waitForSelector('#history .bubble:text-is("私聊回顾")');
  assert.deepEqual(bodies('external'),[{id:'lin_01',sessionId:'qq-private'}]);
  await click('#close'); await tab('settings');
  assert.equal(writes().length,reads);
  await page.unroute(stateRoute);await refresh();
  // Exercise the sensitive flows against in-memory projections only. No platform request leaves the page.
  async function verifyPanels() {
    assert.equal(await page.locator('#categories button').count(),8);
    assert.equal(await page.locator('#role-list .avatar').count(),2);
    await category('town'); await screenshot('town-management');
    await category('status'); await screenshot('runtime');
    const [stateResponse] = await Promise.all([response('state'),click('#refresh')]);
    const fixture = await stateResponse.json();
    const owner = fixture.people[0];
    const beforeRead = writes().length;
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await page.route(base+'growth',async route => {
      const {id,tab,before} = route.request().postDataJSON();
      if (tab === 'diary' && id === owner.id) await delayed;
      const items = tab === 'plans' ? [] : [{at,title:id+' · '+tab,text:before ? '上一页' : '<b>合成记录</b>',source:'合成来源',status:'已记录',room:owner.session}];
      await route.fulfill({json:{items,more:!before && tab === 'memory',next:before ? 0 : 12}});
    });
    await tab('chat'); await click('#open-growth');
    await page.waitForSelector('#growth-items .record');
    assert.deepEqual(bodies('growth').at(-1),{id:'lin_01',tab:'profile',before:0,version:fixture.growthVersion});
    await click('[data-tab=memory]'); await click('#more-growth');
    await page.waitForSelector('#growth-items .record:has-text("上一页")');
    assert.equal(bodies('growth').at(-1).before,12);
    assert.equal(await page.locator('#growth-items b').count(),0);
    assert.match(await page.textContent('#growth-items'),/合成来源/);
    await screenshot('growth');
    await click('#growth-items button'); await page.waitForSelector('#archive:visible'); await click('#close');
    await click('[data-tab=plans]'); await page.waitForSelector('#growth-status:has-text("没有可见记录")');
    await Promise.all([page.waitForRequest(base+'growth'),click('[data-tab=diary]')]);
    await click('#role-list button:nth-child(2)'); await page.waitForSelector('#growth-items :text-is("yu_02 · diary")');
    const late = response('growth'); release(); await (await late).finished();
    assert.doesNotMatch(await page.textContent('#growth-items'),/lin_01/);
    await click('#refresh-growth'); await page.waitForSelector('#growth-items :text-is("yu_02 · diary")');
    assert.doesNotMatch(await page.textContent('#growth-items'),/lin_01/);
    await category('channels');
    assert.equal(await page.locator('#growth-items .record').count(),0);
    await page.unroute(base+'growth');
    assert.equal(writes().length,beforeRead);
    await select('person','lin_01');

    const syntheticCode = 'fixture-1234';
    fixture.channelAdmin = 'setup';
    const privateBot = {channel:'qq',configurable:true,configured:false,available:false,connected:false,status:'DISCONNECTED'};
    const video = {...privateBot,channel:'bilibili'};
    owner.channels = [privateBot,video];
    const projection = route => route.fulfill({json:fixture});
    await page.route(stateRoute,projection);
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
    await select('person','yu_02'); assert.equal(await page.inputValue('#adminCode'),'');
    await select('person','lin_01'); await fill('adminCode',syntheticCode);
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
    await verifyLedger(fixture,projection);
    assert.equal(bodies('channel').length,channelCount+3);
    for (const path of ['connection','channel','qr','state']) await page.unroute(base+path);
    await refresh();
  }
  async function verifyLedger(fixture,projection) {
    const owner = fixture.people[0];
    Object.assign(owner.settings,{legacyBudget:true,sharedLimit:60,sharedBudget:1,monthlyLimit:200,monthlyBudget:5,monthlyLeisure:1});
    await page.route(base+'budget',route => {
      owner.settings.legacyBudget = false;
      return projection(route);
    },{times:1});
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
    await refresh(); await category('usage');
    await page.waitForSelector('#ledger .record');
    assert.match(await page.textContent('#legacy-budget'),/合并日限.*月限尚未启用/);
    assert.ok(await page.isVisible('#legacy-budget'));
    assert.match(await page.textContent('#shared-notice'),/60 次.*高级设置.*清空/);
    assert.ok(await page.isEnabled('#save-budget'));
    await command('#save-budget','budget',['id','limit','budget','leisure','monthlyLimit','monthlyBudget','monthlyLeisure','enabled','hardBudget','rate','taskBudget','sharedBudget','sharedLimit']);
    assert.ok(await page.isHidden('#legacy-budget'));
    const prior = writes().length;
    await select('ledger-filter','leisure'); await select('ledger-model',historyModel);
    await fill('ledger-from','2025-01-02'); await fill('ledger-to','2025-01-01');
    await click('#ledger-search'); assert.match(await page.textContent('#ledger-status'),/早于/);
    await fill('ledger-to','2025-01-02'); await click('#ledger-search');
    await page.waitForSelector('#ledger .record');
    const filters = {id:owner.id,kind:'leisure',model:historyModel,from:'2025-01-02',to:'2025-01-02',version:fixture.version};
    assert.deepEqual(bodies('ledger').at(-1),{...filters,before:0});
    assert.match(await page.textContent('#ledger'),/2025-01-02 23:59/);
    await click('#ledger-next'); await page.waitForSelector('#ledger .record');
    assert.deepEqual(bodies('ledger').at(-1),{...filters,before:73});
    assert.match(await page.textContent('#ledger'),/2025-01-02 00:59/);
    assert.ok(await page.isDisabled('#ledger-next'));
    await screenshot('ledger-filters');
    await click('#ledger-prev'); await page.waitForSelector('#ledger .record');
    assert.deepEqual(bodies('ledger').at(-1),{...filters,before:0});
    await Promise.all([page.waitForRequest(base+'ledger'),select('ledger-filter','base')]);
    await select('person','yu_02'); await page.waitForSelector('#ledger .empty');
    assert.deepEqual(bodies('ledger').at(-1),{id:'yu_02',kind:'all',model:'',from:'',to:'',before:0,version:fixture.version});
    const late = response('ledger'); release(); await (await late).finished();
    assert.equal(await page.locator('#ledger .record').count(),0);
    assert.doesNotMatch(await page.textContent('#ledger-model'),/archive-model/);
    assert.equal(writes().length,prior);
    await category('profile'); await select('person','lin_01');
    await page.unroute(base+'ledger');
  }
  await verifyPanels();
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
  await category('usage');
  await click('#advanced summary');
  await fill('rate','7.25');
  await fill('budget','0.895056');
  await fill('monthlyBudget','29'); await fill('monthlyLeisure','7.25');
  await fill('leisure','0.29'); await fill('limit','60'); await fill('monthlyLimit','500');
  await fill('taskBudget',''); await fill('sharedBudget',''); await fill('sharedLimit','');
  await page.check('#hardBudget'); await page.check('#enabled');
  await fill('rate','8'); assert.equal(await page.inputValue('#budget'),'0.987648');
  await fill('rate','7.25');
  await select('person','yu_02'); await select('person','lin_01');
  assert.equal(await page.inputValue('#budget'),'0.895056');
  await page.focus('#budget');
  const automatic = response('state');
  assert.equal((await automatic).status(),200);
  assert.equal(await page.evaluate(() => document.activeElement.id),'budget');
  const budgetKeys = ['id','limit','budget','leisure','monthlyLimit','monthlyBudget','monthlyLeisure','enabled','hardBudget','rate','taskBudget','sharedBudget','sharedLimit'];
  const budget = await command('#save-budget','budget',budgetKeys);
  assert.equal(budget.b.budget,0.123456); assert.equal(budget.b.monthlyBudget,4);
  assert.equal(budget.b.leisure,0.04); assert.equal(budget.b.monthlyLeisure,1);
  assert.equal(budget.b.sharedBudget,null); assert.equal(budget.b.sharedLimit,null); assert.equal(budget.b.taskBudget,null);
  // Blank optional ceilings and explicit zero must remain distinct on the wire.
  await fill('taskBudget','0'); await fill('sharedLimit','0'); await fill('sharedBudget','0');
  await fill('monthlyLimit','0'); await page.uncheck('#hardBudget'); await page.uncheck('#enabled');
  const zero = await command('#save-budget','budget',budgetKeys);
  for (const key of ['taskBudget','sharedLimit','sharedBudget','monthlyLimit']) assert.equal(zero.b[key],0);
  assert.equal(zero.b.hardBudget,false); assert.equal(zero.b.enabled,false);
  assert.equal(zero.b.budget,budget.b.budget);
  await fill('taskBudget',''); await fill('sharedLimit',''); await fill('sharedBudget','');
  await fill('monthlyLimit','500'); await page.check('#hardBudget'); await page.check('#enabled');
  const restoredBudget = await command('#save-budget','budget',budgetKeys);
  for (const key of budgetKeys) assert.equal(restoredBudget.b[key],budget.b[key]);
  await click('#advanced summary');
  await screenshot('budget');
  await category('models');
  assert.equal(await page.inputValue('#chatModel'),flash);
  assert.equal(await page.inputValue('#lifeModel'),flash);
  await select('chatModel',pro);
  await select('thinking','high'); await page.check('#sharing');
  await select('person','yu_02');
  assert.equal(await page.isChecked('#sharing'),false);
  assert.equal(await page.inputValue('#chatModel'),flash);
  await select('person','lin_01');
  assert.equal(await page.inputValue('#thinking'),'high');
  const keys = ['id','limit','budget','leisure','sharing','thinking','chatModel','lifeModel'];
  await page.route(base+'settings',route => route.fulfill({status:409,json:{error:'STALE_VERSION'}}),{times:1});
  await click('#save-settings');
  await page.waitForSelector('#limits-conflict button:enabled');
  assert.ok(await page.isDisabled('#save-settings'));
  assert.equal(bodies('settings').length,1);
  assert.equal(await page.inputValue('#thinking'),'high');
  await click('#limits-conflict button');
  const saved = await command('#save-settings','settings',keys);
  assert.equal(saved.b.id,'lin_01'); assert.equal(saved.b.budget,0.123456); assert.equal(saved.b.sharing,true);
  assert.equal(saved.b.chatModel,pro); assert.equal(saved.b.lifeModel,flash);
  const proModel = saved.result.models.find(m => m.id === pro), flashModel = saved.result.models.find(m => m.id === flash);
  for (const [id,m] of [['chat-cost',proModel],['life-cost',flashModel]]) {
    assert.equal(m.dynamic,true);
    const cost = await page.textContent('#'+id);
    assert.match(cost,/输出起始预留.*动态核算/);
    assert.ok(cost.includes(`$${m.reservation.toFixed(6)}`));
  }
  await screenshot('settings');
  await category('usage');
  const usage = await page.textContent('#usage');
  assert.match(usage,/聊天.*动态核算.*日常行动.*动态核算/s);
  assert.doesNotMatch(usage,/每次预留|个人余额不足/);
  for (const m of [proModel,flashModel]) assert.ok(usage.includes(`$${m.reservation.toFixed(6)}`));
  await select('ledger-filter','leisure');
  await page.waitForSelector('#ledger .record,#ledger .empty');
  assert.doesNotMatch(await page.textContent('#ledger'),/基础费用/);
  await select('ledger-filter','all');
  await page.waitForSelector('#ledger .record,#ledger .empty');
  await click('#advanced summary');
  await screenshot('ledger');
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
  await select('person','yu_02');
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
  await select('person','yu_02'); await refresh();
  assert.equal(await page.inputValue('#chatModel'),flash);
  assert.equal(await page.inputValue('#lifeModel'),pro);

  // Show a narrower set of capabilities without changing the preview's configuration.
  const limited = other.result.models.filter(m => m.id === flash).map(m => ({...m,thinking:['max','low']}));
  await page.route(stateRoute,route => overlay(route,{models:limited}));
  await refresh();
  assert.equal(await page.inputValue('#lifeModel'),pro);
  assert.match(await page.textContent('#life-cost'),/不可用/);
  await tab('chat');
  assert.ok(await page.isEnabled('#draft'));
  await select('person','lin_01');
  assert.ok(await page.isDisabled('#draft')); assert.ok(await page.isDisabled('#send'));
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
  assert.ok(await page.isDisabled('#draft'));
  assert.match(await page.textContent('#chat-hint'),/Penguin 设置/);
  await tab('settings'); await category('models');
  assert.match(await page.textContent('#model-status'),/Penguin 设置/);
  for (const id of ['chatModel','lifeModel','thinking']) assert.ok(await page.isDisabled('#'+id));
  await screenshot('offline-models');
  await select('person','yu_02');
  await page.check('#sharing');
  const retained = await command('#save-settings','settings',keys);
  assert.equal(retained.b.chatModel,flash); assert.equal(retained.b.lifeModel,pro);
  assert.equal(retained.b.thinking,other.b.thinking);
  assert.equal(retained.b.sharing,true);
  await page.unroute(stateRoute); await refresh();
  await select('person','lin_01');

  await tab('chat');
  // Simulate the I04 projections independently of provider pricing and the current UTC bucket.
  async function verifyBudget(fixture) {
    const [owner,other] = fixture.people, when = 1751396400;
    fixture.available = true;
    fixture.unknown = 3;
    fixture.shared = {remaining:0.04,spent:0.16,attemptsLeft:0,attempts:5,pending:0.07};
    fixture.models = fixture.models.map(m => ({...m,reservation:0.01,dynamic:true}));
    for (const p of fixture.people) Object.assign(p.settings,{rate:1,sharedLimit:5,sharedBudget:0.2});
    Object.assign(owner.settings,{chatModel:pro,lifeModel:flash,legacyBudget:false,enabled:true,hardBudget:true,
      limit:3,monthlyLimit:7,budget:0.12,monthlyBudget:0.23,leisure:0.04,monthlyLeisure:0.1,taskBudget:0.09});
    Object.assign(owner.usage,{attempts:3,monthAttempts:7,spent:0.07,month:0.2,reserved:0.05,monthReserved:0.05,
      base:0.1,monthBase:0.2,leisure:0.02,monthLeisure:0.05,unknown:2,pending:0.05,quotes:{}});
    Object.assign(other.usage,{unknown:1,pending:0.02,quotes:{}});
    const quote = {model:pro,amount:0.08,taskUsed:0.03,denied:true,at:when};
    const project = route => route.fulfill({json:fixture});
    await page.route(stateRoute,project);
    await page.route(base+'ledger',route => route.fulfill({json:{models:[pro],more:false,next:0,items:[
      {at:when,kind:'base',state:'unknown',cost:0.03,model:pro},
      {at:when,kind:'base',state:'settled',cost:0.01,model:pro},
    ]}}));
    await refresh();
    assert.ok(await page.isEnabled('#draft'));
    assert.doesNotMatch(await page.textContent('#chat-hint'),/暂停/);
    assert.match(await page.textContent('#chat-hint'),/林小溪.*2 笔待核对.*¥0.05/);
    await fill('draft','这次为什么没有回复？');
    assert.ok(await page.isEnabled('#send'));
    await page.route(base+'message',route => {
      owner.usage.quotes = {base:quote,leisure:{...quote,model:flash,taskUsed:0,amount:0.06}};
      fixture.messages.push({seq:1+Math.max(0,...fixture.messages.map(m => m.seq)),sender:null,room:owner.session,
        at:when,status:'BUDGET_DENIED',text:route.request().postDataJSON().text});
      return project(route);
    },{times:1});
    await command('#send','message',['room','text','mention']);
    await page.waitForSelector('#chat-budget:visible');
    const reason = await page.textContent('#chat-reason');
    assert.match(reason,/林小溪 · lin_01.*聊天预算被拒.*需预留 ¥0.08（\$0.080000）.*此前已占 ¥0.03.*未扣款/);
    for (const [key,gap] of [['单任务上限','02'],['全镇每日预算','04'],['每日基础预算','06'],['每月基础预算','05']]) {
      assert.ok(reason.includes(`${key}差 ¥0.${gap}（$0.${gap}0000）`),reason);
    }
    for (const scope of ['个人每日','个人每月','全镇每日']) assert.ok(reason.includes(`${scope}次数差 1 次`));
    assert.ok(await page.locator('#open-budget').evaluate(button => {
      const box = button.getBoundingClientRect(), scroll = button.closest('#scroll').getBoundingClientRect();
      const title = document.querySelector('#chat-reason strong').getBoundingClientRect();
      return title.top >= scroll.top && box.top >= scroll.top && box.bottom <= scroll.bottom;
    }));
    await screenshot('chat-budget-denied');
    await click('#open-budget');
    await page.waitForSelector('#ledger .record');
    assert.match(await page.textContent('#budget-owner'),/林小溪 · lin_01/);
    assert.match(await page.textContent('#budget-rate'),/1 美元 = 1 元人民币.*1∶1/);
    assert.match(await page.textContent('#pending'),/3 笔.*¥0.07.*lin_01.*2 笔.*¥0.05.*yu_02.*1 笔.*¥0.02.*尚未确认扣款/);
    assert.match(await page.textContent('#usage'),/每日零用钱差 ¥0.04.*每月零用钱差 ¥0.01.*剩余金额 ¥0.04/s);
    assert.match(await page.textContent('#ledger'),/待核对预留 ¥0.03（\$0.030000）.*尚未确认扣款.*已结算实际费用 ¥0.01/);
    await screenshot('budget-pending');
    const before = writes().length;
    await click('#advanced summary');
    await fill('rate','7.25');
    assert.match(await page.textContent('#budget-preview'),/保存后试算.*每日基础预算差 ¥0.435（\$0.060000）/s);
    assert.match(await page.textContent('#usage'),/每日基础预算差 ¥0.06/);
    assert.match(await page.textContent('#ledger'),/预留 ¥0.03/);
    await fill('budget','1.305'); await fill('monthlyBudget','2.03'); await fill('taskBudget','0.7975');
    await fill('limit','4'); await fill('monthlyLimit','8'); await fill('sharedLimit','6'); await fill('sharedBudget','1.74');
    assert.match(await page.textContent('#budget-preview'),/当前可见额度无差额/);
    assert.doesNotMatch(await page.textContent('#budget-preview'),/次数差|基础预算差|全镇每日预算差|单任务上限差/);
    await fill('budget','1.30499275');
    assert.match(await page.textContent('#budget-preview'),/每日基础预算差 ¥0.00000725（\$0.000001）/);
    await page.uncheck('#hardBudget');
    assert.match(await page.textContent('#budget-preview'),/基础预算差.*仅预警/);
    await screenshot('budget-draft');
    await fill('monthlyBudget','');
    assert.match(await page.textContent('#budget-preview'),/补全有效数值/);
    await click('#reset-budget'); await click('#advanced summary');
    assert.ok(await page.isHidden('#budget-preview'));
    await category('models');
    assert.ok(await page.isEnabled('#chatModel'));
    await select('chatModel',flash);
    assert.ok(await page.isEnabled('#save-settings'));
    assert.doesNotMatch(await page.textContent('#chat-cost'),/最近一轮/);
    await select('person',other.id); await tab('chat');
    assert.ok(await page.isHidden('#chat-budget'));
    assert.ok(await page.isEnabled('#draft'));
    await select('person',owner.id);
    owner.usage.quotes.base = {...quote,at:when-1};
    await refresh();
    assert.match(await page.textContent('#chat-reason'),/没有对应的预留明细/);
    assert.doesNotMatch(await page.textContent('#chat-reason'),/¥|\$/);
    assert.match(await page.textContent('#chat-reason'),/个人每月次数差 1 次/);
    delete owner.usage.quotes;
    delete owner.usage.pending;
    delete fixture.shared.pending;
    fixture.models.forEach(m => { delete m.dynamic; });
    await refresh(); await click('#open-budget');
    assert.match(await page.textContent('#pending'),/持有 金额未提供.*lin_01.*金额未提供/);
    assert.match(await page.textContent('#usage'),/每次预留 ¥0.01/);
    fixture.messages.pop();
    fixture.models.forEach(m => { m.dynamic = true; });
    owner.usage.quotes = {base:{...quote,denied:false}};
    Object.assign(owner.settings,{limit:4,monthlyLimit:8,sharedLimit:6});
    fixture.shared.attemptsLeft = 1;
    await refresh();
    assert.match(await page.textContent('#usage'),/历史预留不代表扣款/);
    assert.equal(await page.locator('#usage .warning').count(),0);
    assert.equal(writes().length,before);
    await checkFetches();
    await page.unroute(stateRoute); await page.unroute(base+'ledger');
    await page.reload(); await entered();
  }
  await verifyBudget(structuredClone(retained.result));
  await fill('draft','断线草稿');
  await page.route(stateRoute,route => route.abort(),{times:1});
  await click('#refresh');
  await page.waitForSelector('#notice:visible');
  assert.ok(await page.isDisabled('#send'));
  await screenshot('disconnected');
  await refresh();
  assert.equal(await page.inputValue('#draft'),'断线草稿');
  await page.route(stateRoute,route => overlay(route,{available:false,unknown:1}));
  await refresh();
  assert.ok(await page.isDisabled('#draft'));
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
    assert.equal(await page.inputValue('#person'),'lin_01');
  }
  await page.route(stateRoute,route => route.fulfill({status:401,body:''}),{times:1});
  await click('#refresh');
  await retryAfter(401);
  await tab('settings'); await category('usage');
  assert.equal(await page.inputValue('#budget'),'0.895056');
  assert.equal(await page.isChecked('#sharing'),true);
  await tab('world');
  await page.waitForSelector('.marker:has-text("木屋")');
  await tab('chat');await click('#review');await page.waitForSelector('#archive:visible');
  await page.route(stateRoute,route=>route.fulfill({status:403,json:{error:'FORBIDDEN'}}),{times:1});
  await retryAfter(403);

  await page.route(base+'ledger',route => route.fulfill({status:403,json:{error:'FORBIDDEN'}}),{times:1});
  await tab('settings');
  if (await page.isVisible('#categories [aria-controls="usage-panel"][aria-pressed=false]')) await category('usage');
  await retryAfter(403);

  // Simulate a bfcache restore. The cached view must be empty before revalidation.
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
  await tab('settings'); await category('usage');
  await fill('budget','0.222222');
  await page.route(base+'budget',route => route.fulfill({status:403,body:''}),{times:1});
  await click('#save-budget');
  await retryAfter(403);
  await tab('settings'); await category('usage');
  assert.equal(await page.inputValue('#budget'),'0.895056');
  assert.equal(writes().length,beforeLock+1);
  await category('models'); await page.uncheck('#sharing');
  await page.route(base+'settings',route => route.fulfill({status:403,body:''}),{times:1});
  await click('#save-settings'); await retryAfter(403);
  await tab('settings'); await category('models');
  assert.equal(await page.isChecked('#sharing'),true);
  assert.equal(writes().length,beforeLock+2);

  // A template alone is sufficient, including the avatar. Reuse suggests a free identifier.
  await click('#add'); await chooseCard('aoi_rei');
  const preset = await command('#save-person','create',[...creation,'templateRef']);
  assert.match(preset.b.templateRef,/^[a-f0-9]{64}$/);
  assert.equal(preset.b.id,'aoi_rei');
  assert.match(preset.b.avatar,/^data:image\/png;base64,/);
  assert.ok(preset.b.name && preset.b.address && preset.b.profile);
  await click('#add'); await chooseCard('aoi_rei');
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
