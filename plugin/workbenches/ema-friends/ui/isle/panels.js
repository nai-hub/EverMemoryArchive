import {el,button,iconButton,item,portrait,round,sites,itemFor} from './widgets.js';
import {regionAt,LANDINGS,isleReach} from '../../../../../src/isle-map.mjs';
const titles={save:'本机存档',map:'潮见岛地图',friends:'朋友手册',bag:'随身背包',ai:'AI 生活',menu:'旅行菜单',
  layout:'庭院布局',import:'替换庭院布局',leave:'结束这次旅行？',install:'挂上风铃？',camera:'画面与取景',help:'旅行指南'};
export function showPanel({current,page,selection,view:v,mode,life,scene,cover,modelReady,standalone,panel,hide,start,go,approach,
  edit,layoutFile,importFile,full,photo,exit,focus,message,host}){
  const section=el('section','ti-card'),head=el('header'),body=el('div','ti-content');
  const person=v?.listeners.find(e=>e.look===selection);
  if(page==='talk'&&!person){message('朋友已离开交谈范围。');return hide();}
  const title=page==='life'?sites[v.area][0]:page==='talk'?person.name:titles[page];
  cover.dataset.page=page;section.setAttribute('aria-label',title);
  head.append(el('h2','',title),round('close','关闭面板',hide));
  if(person&&page==='talk')head.prepend(portrait(selection));
  section.append(head,body);cover.replaceChildren(section);
  const line=(text,cls)=>body.append(el('p',cls,text));
  const entry=(label,action,cls='')=>{const b=button(label,action,cls);body.append(b);return b;};
  const hint=text=>line(text,'ti-hint');
  const opt=(label,fn,icon)=>{const b=iconButton(label,icon,fn);body.append(b);return b;};
  const row=(...parts)=>{const div=el('div','ti-row');div.append(...parts);body.append(div);return div;};
  function field(placeholder,submit,callback,isCode=false){
    const form=el('form','ti-form'),input=el('input');input.type=isCode?'password':'text';input.placeholder=placeholder;
    input.setAttribute('aria-label',placeholder);input.autocomplete='off';input.maxLength=isCode?192:160;
    const b=button(submit,()=>{},'ti-primary');b.type='submit';form.append(input,b);
    form.addEventListener('submit',async e=>{
      e.preventDefault();if(b.disabled||host.busy||!input.value.trim())return;
      const text=input.value.trim();b.disabled=true;if(isCode)input.value='';
      try{if(await callback(text))input.value='';}finally{b.disabled=false;if(input.isConnected)input.focus();}
    });body.append(form);input.focus({preventScroll:true});
  }
  function perform(act){
    if(act.kind==='install')return panel('install',act.ref);
    void host.act(act.ref);
  }
  if(page==='save'){
    line('输入本机签发的一次码，继续独立岛屿。临时试玩不会写入这个档案。');
    field('本机一次码','入住',code=>start(code),true);
    hint('一次码 120 秒内有效。新码会撤销本项目此前的海港与潮见岛许可，请勿分享。');
    body.append(el('code','','pnpm play:isle -- --save'));
    hint('选择 Penguin 模型进入单独的 AI 档后，还要在岛上确认本次费用。');
    body.append(el('code','','pnpm play:isle -- --model 模型ID'));
  }else if(page==='map'){
    const grid=el('div','ti-places');body.append(grid);
    for(const [id,[name,desc,icon]] of Object.entries(sites)){
      const b=iconButton(name,icon,()=>go(id,id==='terrace'?null:'life'));b.dataset.place=id;
      b.append(el('small','',desc));b.disabled=!!v.transit;grid.append(b);
    }
    entry('俯瞰全岛',()=>{hide();scene.overview();},'ti-primary');hint('选择地点后会沿可通行的道路跑过去。点击空地可中途停下。');
  }else if(page==='talk'){
    for(const e of v.heard??[])line(e.name+'　'+e.text,'ti-speech');
    if(!life.active)hint('AI 生活未开启。见面和招呼会记入手册，朋友不会自动回复。');
    else hint('说话会被附近的人听见，朋友们可以自己决定要不要回答。');
    field('想对'+person.name+'说些什么？','说出来',async text=>{
      const listener=current().listeners.find(p=>p.look===selection&&p.name===person.name);
      if(!listener)return false;
      const ok=await host.act(listener.ref,{text});
      if(ok&&cover.dataset.page==='talk'){const phrase=el('p','ti-speech','我　'+text),form=cover.querySelector('form');if(form){form.querySelector('input').value='';form.before(phrase);}}
      return ok;
    });
    const gifts=v.life.actions.filter(e=>e.exchange&&e.look===selection);
    if(v.life.notice)line(v.life.notice);
    for(const a of gifts)entry(a.label,()=>perform(a));
    if(gifts.some(e=>e.kind==='offer'))hint('提出赠送之后，物品仍在你手里，等对方决定是否接受。');
    if(!life.active)entry(life.available?'开启 AI 生活':'了解 AI 生活',()=>panel('ai'));
  }else if(page==='bag'){
    line('背包　'+v.bag.length+' 件');
    for(const o of v.bag){
      const r=row(item(itemFor(o.name)),el('b','',o.name));
      if(o.storeRef)r.append(button('存入箱中',()=>host.act(o.storeRef)));
      r.append(button('放下',()=>host.act(o.ref)));
    }
    if(!v.bag.length)hint('收集两枚贝壳，就能去风铃工坊做一串风铃。');
    for(const o of v.floor)opt('拾取'+o.name,()=>host.act(o.ref),itemFor(o.name));
    if(v.atHome){
      line('松木箱　'+v.box.length+' / 2');
      for(const o of v.box)row(item(itemFor(o.name)),el('b','',o.name),button('取回',()=>host.act(o.ref)));
      if(!isleReach(v.isle.map,v.walk,LANDINGS.home))entry('走到箱子旁',()=>go('home','bag'));
    }else entry('回家收纳',()=>go('home','bag'));
  }else if(page==='friends'){
    line('初识纪念　'+v.album.length+' / 3');
    for(const friend of v.isle.people){
      const met=v.album.find(a=>a.look===friend.look),place=sites[regionAt(friend)][0];
      const caption=el('div');caption.append(el('b','',friend.name),el('small','',place+(friend.activity?' · '+friend.activity:'')));
      if(met)caption.append(el('small','','第 '+met.day+' 天初遇于'+met.place+' · 招呼 '+met.greetings+' 次'));
      row(portrait(friend.look),caption,button(v.listeners.some(p=>p.look===friend.look)?'交谈':'去找她',()=>approach(friend.look)));
    }
    if(!v.album.length)hint('走到朋友身边打个招呼，留下你们初次相遇的地点。');
    entry('AI 生活',()=>panel('ai'));
  }else if(page==='life'){
    const here=v.area,site=sites[here];
    row(item(site[2]),el('b','',site[1]));
    if(v.life.summary)line(v.life.summary);
    if(v.life.garden?.remainingSeconds)hint('约 '+v.life.garden.remainingSeconds+' 秒后开花。');
    for(const action of v.life.actions)entry(action.label,()=>perform(action),'ti-primary');
    if(!isleReach(v.isle.map,v.walk,LANDINGS[here]))entry('走近看看',()=>go(here));
    for(const o of v.floor)opt('拾取'+o.name,()=>host.act(o.ref),itemFor(o.name));
    if(here==='home')opt('打开松木箱',()=>panel('bag'),3);
    if(here==='market'&&!v.life.actions.length)opt('去潮池赶海',()=>go('beach'),0);
    if(here==='beach')opt('去做贝壳风铃',()=>go('market'),2);
    for(const f of v.listeners)entry('跟'+f.name+'说话',()=>approach(f.look));
  }else if(page==='install'){
    line('风铃挂上后成为公共陈设，不能再取回。');
    entry('挂到公共架上',async()=>{if(await host.act(selection))hide();else if(cover.dataset.page==='install')panel('life');},'ti-primary');entry('放回背包',hide);
  }else if(page==='ai'){
    if(!life.available){
      line(mode==='memory'?'你正在临时试玩。':'你正在使用本机离线存档。');
      hint('要让居民自主生活，请用指定 Penguin 模型的一次码进入独立 AI 存档。模型按自己的观察选择说话、行动、休息或保持安静。');
      if(standalone&&!modelReady)body.append(el('code','','pnpm harbor:access -- --list'));
      body.append(el('code','','pnpm play:isle -- --model 模型ID'));
      entry('知道了',hide,'ti-primary');
    }else if(life.active){
      line('自主生活中　'+life.modelId);line('剩余 '+Math.ceil(life.remainingMs/1000)+' 秒，已请求 '+life.attempts+' / '+life.limit+' 次。');
      hint('停止后，已经提交的请求仍可能计费。');
      entry('停止 AI 生活',async()=>{if(await host.stop())hide();},'ti-primary');
    }else{
      line('所选模型　'+life.modelId);
      line('独立档里朋友各自的观察、记忆和听到的话会发给所选模型。朋友可以自己行动、交谈、休息、接受或拒绝风铃。');
      line('本次最多 3 分钟、12 次、0.10 美元。同档每个 UTC 日最多 36 次、0.30 美元。');
      hint('可随时停止。切到后台会请求停用，断线超过 8 秒不再发起新请求。已发出的请求仍可能计费。');
      entry('同意本次费用并开启',async()=>{if(await host.activate()){hide();message('AI 生活已开启。');}},'ti-primary');
    }
  }else if(page==='menu'){
    opt('岛屿地图',()=>panel('map'),11);opt('画面与取景',()=>panel('camera'),20);
    opt('庭院布局',()=>panel('layout'),5);opt('旅行指南',()=>panel('help'),21);
    entry('切换全屏',full);entry('结束旅行',()=>panel('leave'));
  }else if(page==='help'){
    line('点空地行走，点人名去交谈。拖动画面看四周，右键拖动转镜头。触屏可双指缩放、旋转和平移。');
    line('WASD 移动　Shift 跑步　E 互动　空格停下　Q / R 转向　H 跟随　F 全屏　C 取景');
    line('M 地图　B 背包　T 造景　Z / Y 撤销或重做　Esc 返回');
    hint('造景时按住划过地面，松开提交。桥建在水上，清除可拆桥。按住 Shift 拖动平移。房屋、落点与已有物品受到保护。');
    hint('临时试玩关闭后清空，存档需凭一次码进入。一次在场最长 30 分钟。');
  }else if(page==='layout'){
    line('只交换地形和景物。朋友、物品、记忆、入住与模型授权都留在原档。');
    entry('导出布局',layoutFile,'ti-primary');
    const file=el('input');file.type='file';file.accept='.json,application/json';file.hidden=true;
    file.addEventListener('change',()=>importFile(file.files[0]));body.append(file);
    entry('导入布局',()=>file.click());hint('导入前会请你确认。最近 24 笔造景可撤销。');
  }else if(page==='import'){
    line('把当前庭院换成这份布局？本次替换可以撤销。');entry('确认导入',()=>edit('import',selection),'ti-primary');entry('取消',hide);
  }else if(page==='camera'){
    line('画面颗粒');
    for(const [key,label] of [['paper','水彩像素'],['pixel','粗颗粒'],['fine','细线稿']])entry((scene.info.style===key?'✓　':'')+label,()=>{scene.setStyle(key);hide();});
    line('取景光线');hint('仅改变镜头效果，岛上的时间与角色感知不受影响。');
    for(const [key,label] of [['auto','跟随时间'],['day','春晴'],['amber','日落'],['moon','月夜']])entry(label,()=>{scene.tint(key);hide();});
    entry('隐藏界面取景',()=>photo(true),'ti-primary');entry('重置镜头',()=>{focus();hide();});
  }else if(page==='leave'){
    line(mode==='memory'?'结束试玩会清空本次的位置、背包、造景和相遇记录。':'位置、背包与造景留在这座独立小岛。');
    if(life.active)line('本次 AI 生活会停止，已经提交的请求仍可能计费。');
    entry('继续旅行',hide);entry(standalone?'返回标题':'返回工坊',exit,'ti-primary');
  }
}
