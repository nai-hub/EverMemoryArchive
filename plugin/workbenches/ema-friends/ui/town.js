// The workshop owns only the current page's view and drafts. All facts come from I11.
const $ = id => document.getElementById(id);
const text = (id, value) => { $(id).textContent = value; };
const show = (id, visible) => { $(id).hidden = !visible; };
const on = (id, event, handler) => $(id).addEventListener(event, handler);
const click = (id, handler) => on(id, 'click', handler);
function submit(id, handler) {
  on(id, 'submit', event => { event.preventDefault(); handler(event.submitter); });
}
function node(tag, cls = '', ...children) {
  const el = document.createElement(tag);
  el.className = cls;
  el.append(...children);
  return el;
}
function button(title, fn, cls = '') {
  const b = node('button', cls, title);
  b.type = 'button';
  b.onclick = fn;
  return b;
}
function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#i-${id}`);
  svg.append(use);
  return svg;
}
function options(id, entries, value) {
  const select = $(id);
  if (select.length !== entries.length || entries.some(([v, t], i) => select[i].value !== v || select[i].text !== t)) {
    select.replaceChildren(...entries.map(([v, t]) => new Option(t, v)));
  }
  select.value = value;
}
function empty(s) { return node('p', 'empty', s); }
function stamp(seconds) {
  return new Date(seconds * 1000).toLocaleString('zh-CN', {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false});
}
const dollars = n => Number.isFinite(n) ? `$${n.toFixed(6)}` : '待核对';
const labels = {
  cancelling:'正在取消',disconnecting:'正在解绑',scheduled:'已安排',budget_denied:'额度不足',stale_version:'权限或设置已变化',capability_unavailable:'暂不可用',
  place:'地点', facility:'公共设施', house:'住宅', book:'书籍', food:'食物', water:'饮水', item:'物品',
  reserved:'已预留', settled:'已结算', unknown:'待核对', accepted:'已受理', confirmed:'已确认', sleep:'睡眠', rest:'休息', metered:'已计量', expired:'已过期', checking:'检测中', needs_attention:'需人工核对', delivery_unknown:'投递结果未知', sending:'发送中', coalesced:'已合并',
  delivered:'已送达', refused:'已拒绝', rejected:'已拒绝', failed:'失败', pending:'待处理', queued:'已排队',
  sent:'已发送', received:'已接收', silent:'本次未回复', replied:'已回复', posted:'已发布', published:'已发布',
  connected:'已连接', disconnected:'未连接', connecting:'连接中', cancelled:'已取消', canceled:'已取消',
  planned:'已排入', active:'进行中', completed:'已完成', blocked:'受阻', reading:'阅读', read:'阅读',
  sleeping:'睡眠', resting:'休息', moving:'移动', released:'已释放', unavailable:'不可用', low:'低', high:'高', max:'最高',
};
function label(v) { const key = String(v).toLowerCase(); return Object.hasOwn(labels, key) ? labels[key] : String(v ?? '暂无记录'); }
function safePicture(src) {
  return typeof src === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+=*$/i.test(src);
}
function image(src, alt) {
  const img = node('img');
  img.alt = alt;
  img.onerror = () => img.replaceWith(alt);
  img.src = src;
  return img;
}
function avatar(p) {
  const face = node('span', 'avatar');
  face.append(safePicture(p?.avatar) ? image(p.avatar, '头像') : Array.from(p?.name || '友')[0]);
  return face;
}
function rows(id, entries, message) { $(id).replaceChildren(...(entries.length ? entries : [empty(message)])); }
function merge(a, b) {
  const bySeq = new Map([...a, ...b].map(record => [record.seq, record]));
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq);
}
function snapshot(data) {
  const w = data?.world;
  return Number.isSafeInteger(data?.version) && data.version >= 0 && typeof data.available === 'boolean' &&
    typeof data.fault === 'boolean' && Number.isSafeInteger(data.unknown) && w && Number.isFinite(w.tick) &&
    [w.places,w.items,w.actors,w.events,w.plans,data.messages,data.moments,data.people].every(Array.isArray) &&
    data.people.every(p => p.id && p.session && p.settings && Array.isArray(p.sessions) &&
      Array.isArray(p.channels) && Array.isArray(p.usage?.ledger)) && w.places.every(p => Array.isArray(p.neighbors));
}
function failure(error) {
  if (error.status === 422 && error.code === 'CHANNEL_PASSWORD') return '渠道管理密码错误，请重新输入。';
  if (/ADMIN|PASSWORD/.test(error.code)) return '渠道管理密码未通过验证，请检查密码和首次设置状态。';
  if (/CHANNEL|CONNECTION|OPENID|SECRET/.test(error.code)) return '渠道操作未完成，请核对平台配置、授权范围和绑定状态。';
  if (error.conflict) return '内容已变化，请核对最新状态和草稿后重新确认。';
  if (error.status === 429) return '请求频繁或已达上限，请检查额度并稍后再试。';
  if (/BUDGET|LIMIT|QUOTA/.test(error.code)) return '额度不足，请检查次数、预留费用与每日预算。';
  if (/UNAVAILABLE|CAPABILITY/.test(error.code)) return '宿主暂未提供这项能力。';
  if (/EXISTS|DUPLICATE/.test(error.code)) return '标识或名称已使用，请核对后更换。';
  if (/TRAIN/.test(error.code)) return '训练草稿无效或已变化，请重新训练或取消训练。';
  if (error.status >= 400 && error.status < 500 || error.code) return '请求未被接受，请检查内容、权限和当前状态。';
  return '未能取得有效响应，请检查宿主连接。';
}

let lifetime;
function leave() {
  lifetime?.abort();
  lifetime = undefined;
  $('app').replaceChildren();
  $('app').inert = false;
  show('loading', false);
  $('access-dialog').close();
}
function showAccessError(message) {
  leave();
  text('access-message', message);
  $('retry').disabled = false;
  $('access-dialog').showModal();
}
async function request(signal, path, body) {
  const response = await fetch(`../api/town/${path}`, {
    method:body ? 'POST' : 'GET', headers:body ? {'content-type':'application/json'} : undefined,
    body:body && JSON.stringify(body), cache:'no-store', redirect:'error', credentials:'same-origin',
    signal:AbortSignal.any([signal, AbortSignal.timeout(path === 'message' ? 90000 : 20000)]),
  });
  signal.throwIfAborted();
  const status = response.status;
  if (status === 401 || status === 403) {
    showAccessError(status === 401
      ? '请回到 Penguin 登录，完成后再重试。'
      : '当前账号没有访问小镇的权限，请在 Penguin 确认权限后重试。');
    throw Error('unauthorized');
  }
  const data = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (status !== 200 || !data || data.error) {
    const code = data?.error;
    throw Object.assign(Error('request'), {status, code, conflict:code === 'STALE_VERSION' || status === 409 || status === 412});
  }
  return data;
}
async function enter() {
  leave();
  lifetime = new AbortController();
  const {signal} = lifetime;
  show('loading', true);
  $('retry').disabled = true;
  try {
    const initial = await request(signal, 'state');
    if (signal.aborted) return;
    if (!snapshot(initial)) throw Error('snapshot');
    show('loading', false);
    $('app').append($('workshop').content.cloneNode(true));
    mount(initial, signal);
  } catch (error) {
    if (!signal.aborted) showAccessError(failure(error));
  }
}
on('access-dialog', 'cancel', e => e.preventDefault());
click('retry', enter);
window.addEventListener('pagehide', leave);
window.addEventListener('pageshow', event => { if (event.persisted) enter(); });
enter();

function mount(state, signal) {
  const api = (path, body) => request(signal, path, body);
  const person = id => state.people.find(p => p.id === id);
  const place = id => state.world.places.find(p => p.id === id);
  const actor = () => state.world.actors.find(a => a.id === selected);
  const current = () => person(selected);
  const qqPrivateSessions = p => (p?.external || []).filter(s => s.scope === 'private');
  const room = () => publicChat ? 'public' : current()?.session;
  const name = id => person(id)?.name ?? id;
  const personLabel = p => `${p.name} · ${p.id}`;
  const members = () => state.people.map(p => [p.id, personLabel(p)]);
  const roomDrafts = new Map(), preferences = new Map(), history = new Map();
  let selected = state.people[0]?.id, publicChat = false, view = 'chat', spot, list = false;
  let writing = false, offline = false, getting = false, epoch = 0, toastTimer;
  let modal, pendingFile = 0, crop, archiveRoom, viewing = '', oldFeed = [], feedMore, feedLoading = false;
  const settingKeys = ['chatModel','lifeModel','thinking','sharing'];
  const budgets = new Map();
  const models = () => state.models || [];
  const model = id => models().find(m => m.id === id);
  const strengths = m => ['low','high','max'].filter(level => m?.thinking.includes(level));
  const strengthLabel = level => ({low:'低',high:'高',max:'最高'})[level] || level;
  function modelWarning(s) {
    const issues = [
      !models().length && '暂无可用模型，请在 Penguin 设置中配置带价格和上下文窗口的文字模型，再刷新小镇。',
      !state.available && models().length && !state.fault && '宿主暂时无法调用模型。',
      state.fault && '宿主运行受阻。',
    ].filter(Boolean);
    if (issues.length) return `私聊与后台推理暂停。${issues.join('')}`;
    if (!model(s?.chatModel)) return '聊天模型不可用，请到设置中为这位朋友重选聊天模型。';
    if (!strengths(model(s.chatModel)).includes(s.thinking)) return '当前聊天思考强度不可用，请到设置中重选。';
    return '';
  }
  function problem(message) {
    if (signal.aborted) return;
    const id = modal ? 'sheet-error' : 'notice';
    text(id, message);
    show(id, Boolean(message));
  }
  function toast(message) {
    clearTimeout(toastTimer);
    text('toast', message);
    show('toast', true);
    toastTimer = setTimeout(() => show('toast', false), 3200);
  }
  function choose(id, isPublic = false) {
    selected = id;
    publicChat = isPublic;
    if (view === 'feed' && $('feed-filter').value) $('feed-filter').value = id;
    render();
  }
  function navigate(next) {
    view = next;
    for (const b of document.querySelectorAll('nav button')) {
      b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false');
      show(b.dataset.view, b.dataset.view === view);
    }
    render();
    window.scrollTo(0, 0);
  }
  for (const b of document.querySelectorAll('nav button')) b.onclick = () => navigate(b.dataset.view);
  on('person', 'change', () => choose($('person').value));
  click('to-world', () => { $('follow').checked = Boolean(actor()); navigate('world'); });
  click('visit-public', () => choose(selected, true));
  const downloads = new Map();
  click('export-data', async () => {
    const trigger = $('export-data');
    if (trigger.disabled) return;
    trigger.disabled = true;
    text('export-status', '正在准备个人数据…');
    try {
      const data = await api('export',{version:state.version});
      if (signal.aborted) return;
      const blob = new Blob([JSON.stringify(data)], {type:'application/json'});
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = `ema-town-${new Date().toISOString().slice(0,10)}.json`;
      try {
        document.body.append(link);
        link.click();
        text('export-status', '已请求下载，请在浏览器的下载记录中查看。');
      } finally {
        link.remove();
        downloads.set(url, setTimeout(() => {
          URL.revokeObjectURL(url);
          downloads.delete(url);
        }, 30000));
      }
    } catch (error) {
      if (!signal.aborted) text('export-status', error.conflict
        ? '小镇内容已更新，请刷新后重新导出。'
        : `导出失败。${failure(error)}`);
    } finally {
      trigger.disabled = false;
    }
  });

  // The first edit pins a revision. A poll can mark the draft stale, never rebase it.
  const stale = draft => draft && (draft.uncertain || draft.version !== state.version);
  function guard(form, draft, summary = '') {
    const id = `${form}-conflict`;
    let box = $(id);
    if (!stale(draft)) { box?.remove(); return; }
    if (!box) {
      box = node('div', 'conflict', node('p'), button('核对后沿用草稿', () => {
        if (writing || offline) return;
        draft.version = state.version;
        draft.uncertain = false;
        problem('');
        controls();
      }));
      box.id = id;
      $(form).append(box);
    }
    box.firstChild.textContent = `${draft.uncertain ? '上次结果待核对' : '内容已更新'}，请先核对版本 ${state.version}。${summary}`;
    box.lastChild.disabled = offline || writing;
  }
  function controls() {
    const locked = writing || offline;
    const chat = roomDrafts.get(room()), limits = preferences.get(selected);
    guard('composer', chat);
    const s = current()?.settings;
    guard('limits', limits, s ? `当前聊天模型 ${s.chatModel}（${strengthLabel(s.thinking)}）、日常行动模型 ${s.lifeModel}、${s.limit} 次、预算 ${dollars(s.budget)}、零用钱 ${dollars(s.leisure)}、分享${s.sharing ? '开启' : '关闭'}。` : '');
    $('save-settings').disabled = locked || !limits || stale(limits);
    const budget = budgets.get(selected);
    guard('budget-form',budget,s && budget ? budgetSummary(s) : '');
    $('save-budget').disabled = locked || (!budget && !s?.legacyBudget) || stale(budget);
    $('reset-budget').disabled = !budget;
    $('status-refresh').disabled = writing || getting;
    const unavailable = !publicChat && Boolean(modelWarning(s));
    $('draft').disabled = unavailable;
    $('send').disabled = locked || !room() || unavailable || !$('draft').value.trim() || stale(chat) ||
      Boolean(publicChat && chat?.mention && !person(chat.mention));
    text('length', `${$('draft').value.length} / 500`);
    $('refresh').disabled = writing || getting;
    $('town-build').disabled = $('build').disabled = !state.world.places.length;
    $('app').inert = writing;
    if ($('save-connection')) $('save-connection').disabled = locked;
    // A modal dialog escapes ancestor inertness.
    $('sheet').inert = writing;
    if (modal) {
      const blocked = locked || stale(modal) || Boolean(pendingFile);
      guard(modal.id, modal, modal.id === 'persona' && modal.edit ? `当前资料为 ${personLabel(current())}，称呼 ${current().address}。` : '');
      for (const b of $(modal.id).querySelectorAll('button:not([type=button]), #train, #cancel-training, #new-session')) b.disabled = blocked;
      $('identifier').readOnly = Boolean(modal.edit || modal.training);
      for (const b of $('cards').querySelectorAll('button')) b.disabled = Boolean(pendingFile || modal.training);
      if (modal.training && modal.corpus !== $('corpus').value.trim()) {
        $('save-person').disabled = $('save-only').disabled = true;
        text('preview', '语料已更改，请重新训练或取消训练。');
      } else text('preview', modal.preview || '');
      show('cancel-training', Boolean(modal.training));
    }
  }
  async function refresh(manual = false) {
    if (writing || getting || signal.aborted) return;
    const revision = epoch;
    getting = true;
    controls();
    try {
      const data = await api('state');
      if (signal.aborted || revision !== epoch) return;
      if (!snapshot(data) || data.version < state.version) throw Error('snapshot');
      const recovery = offline;
      offline = false;
      if (manual || recovery) {
        show('notice', false); text('sheet-error', ''); clearGrowth();
        if (ledger) ledger.version = -1;
      }
      apply(data);
    } catch (e) {
      if (signal.aborted || revision !== epoch) return;
      offline = true;
      text('sync', '连接中断 · 上次读取版本 ' + state.version);
      if (view === 'settings' && panel === 'status') renderSettings();
      problem(`${failure(e)} 当前显示上次读取的内容，已暂停提交。`);
    } finally {
      if (!signal.aborted) { getting = false; controls(); }
    }
  }
  async function write(path, fields, draft, done) {
    if (writing || offline || signal.aborted || stale(draft)) return;
    epoch++;
    writing = true;
    problem('');
    controls();
    let reload = false;
    try {
      const data = await api(path, {...fields, version:draft.version, requestId:crypto.randomUUID()});
      if (signal.aborted) return;
      if (path === 'train') {
        if (typeof data.training !== 'string' || typeof data.preview !== 'string' || Boolean(data.training) !== Boolean(fields.corpus)) throw Error('training');
        done(data);
      } else {
        if (!snapshot(data) || data.version < state.version) throw Error('snapshot');
        state = data;
        done(data);
        apply(data);
        text('receipt', data.receiptId ? `回执 ${data.receiptId}` : `已提交 · 版本 ${data.version}`);
      }
    } catch (e) {
      if (signal.aborted) return;
      reload = e.conflict || !e.status || e.status >= 500 || (e.status === 200 && !e.code);
      if (reload) {
        draft.uncertain = true;
        offline = true;
        getting = false;
      }
      const message = reload && !e.conflict ? '操作结果未知，请核对状态，避免重复提交。' : failure(e);
      if (path === 'connection' || path === 'channel') {
        stopLogin();
        if (e.code === 'CHANNEL_PASSWORD') {
          if (modal) closeSheet();
          clearPassword();
        }
        if (!modal) return channelError(message);
      }
      problem(message);
    } finally {
      if (!signal.aborted) {
        writing = false;
        controls();
        if (reload) await refresh();
      }
    }
  }
  function apply(data) {
    state = data;
    const authorized = new Set(['public']);
    for (const p of state.people) {
      authorized.add(p.session);
      qqPrivateSessions(p).forEach(s => authorized.add(s.sessionId));
      p.sessions.forEach(s => authorized.add(s.id));
    }
    for (const key of history.keys()) if (!authorized.has(key)) history.delete(key);
    for (const key of roomDrafts.keys()) if (key !== 'public' && !state.people.some(p => p.session === key)) roomDrafts.delete(key);
    for (const store of [preferences,budgets]) for (const key of store.keys()) if (!person(key)) store.delete(key);
    if (modal && ((modal.owner && !person(modal.owner)) || (archiveRoom && !authorized.has(archiveRoom)))) closeSheet();
    if (!current()) selected = state.people[0]?.id;
    render();
  }
  function render() {
    options('person', selected ? members() : [['','暂无角色']], selected || '');
    $('person').disabled = !selected;
    text('sync', `工坊视图 · ${offline ? '连接中断' : '版本 ' + state.version} · ${stamp(state.world.tick)}`);
    const p = current(), s = p?.settings;
    const held = p?.usage.unknown > 0 ? ` · ${p.name} 有 ${p.usage.unknown} 笔待核对，预留 ${both(p.usage.pending,s.rate ?? 7.25)}` : '';
    text('chat-hint', publicChat || !s ? '' : modelWarning(s) || `私聊上下文将发送给 Penguin · ${s.chatModel}${held}`);
    if (view === 'chat') renderChat();
    if (view === 'world') renderWorld();
    if (view === 'feed') renderFeed();
    if (!activePanel('growth')) clearGrowth();
    if (ledger && !activePanel('usage')) clearLedger();
    if (!activePanel('channels')) clearChannels();
    if (view === 'settings') renderSettings();
    if (modal?.id === 'construction') updateBuild();
    if (modal?.id === 'archive') sessionOptions();
    controls();
  }
  function openSheet(id, title, values = {}) {
    modal = {id, version:state.version, ...values};
    text('sheet-title', title);
    text('sheet-error', '');
    for (const section of document.querySelector('.sheet-body').children) section.hidden = section.id !== id;
    $(id).querySelector('.conflict')?.remove();
    $('sheet').showModal();
    $('sheet').querySelector('.sheet-body').scrollTop = 0;
    controls();
  }
  function closeSheet() {
    if ($('crop').open) $('crop').close();
    $('sheet').close();
    pendingFile = 0;
    if (modal) $(modal.id).reset?.();
    modal = archiveRoom = crop = undefined;
    $('history').replaceChildren();
    $('portrait').replaceChildren();
    text('preview', '');
    text('sheet-error', '');
  }
  click('close', closeSheet);
  on('sheet', 'cancel', e => { e.preventDefault(); if (!writing) closeSheet(); });
  click('refresh', () => refresh(true));
  const timer = setInterval(() => refresh(), 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); }, {signal});
  signal.addEventListener('abort', () => {
    clearInterval(timer);
    clearTimeout(toastTimer);
    for (const [url, timeout] of downloads) {
      clearTimeout(timeout);
      URL.revokeObjectURL(url);
    }
    downloads.clear();
    crop?.bitmap.close();
    state = modal = crop = selected = spot = archiveRoom = viewing = undefined;
    pendingFile = 0;
    oldFeed = [];
    clearChannels(); clearGrowth(); clearLedger(); budgets.clear();
    history.clear(); preferences.clear(); roomDrafts.clear();
  });

  // Keep focused controls and scroll positions intact across identical projections.
  const fingerprints = new Map();
  function changed(id, values) {
    const key = JSON.stringify(values);
    if (fingerprints.get(id) === key) return false;
    fingerprints.set(id, key);
    return true;
  }
  signal.addEventListener('abort', () => fingerprints.clear());
  function renderChat() {
    const p = current(), key = room();
    show('welcome', !key);
    show('conversation', key);
    text('count', `${state.people.length} 位朋友`);
    if (changed('contacts', [selected, publicChat, state.people.map(x => [x.id,x.name,x.avatar])])) {
      const town = button(node('span','avatar town', icon('home')), () => choose(selected, true), 'contact');
      town.append(node('span','', '公开聊天室', node('small','','本世界所有人可见')));
      town.setAttribute('aria-pressed', publicChat);
      $('contacts').replaceChildren(town, ...state.people.map(x => {
        const b = button(avatar(x), () => choose(x.id), 'contact');
        b.append(node('span','', x.name, node('small','',`私聊 · ${x.id}`)));
        b.setAttribute('aria-pressed', !publicChat && x.id === selected);
        return b;
      }));
    }
    const a = actor();
    $('glance').replaceChildren(node('h2','',p?.name || '共享世界'),
      node('p','inline',icon('pin'),place(a?.placeId)?.name || '暂无可见位置'),
      node('p','inline',icon('clock'),stamp(state.world.tick)),
      node('div','paper', a?.activity ? `当前活动 · ${label(a.activity)}` : '暂无可见活动'),
      node('p','', `${state.world.places.length} 处地点　${state.world.items.length} 件物品`));
    if (!key) return;
    const draft = roomDrafts.get(key);
    if (viewing !== key) {
      $('draft').value = draft?.text || '';
      $('composer-conflict')?.remove();
    }
    text('room-title',publicChat ? '公开聊天室' : p.name);
    text('audience', publicChat ? '本世界所有人可见 · 新成员也可查看历史' : `私聊 · 仅你与 ${personLabel(p)} 可见`);
    show('review', !publicChat); show('open-growth', !publicChat);
    show('public-tools', publicChat);
    options('mention', [['','不点名'],...members().map(([v,t]) => [v,`@ ${t}`])], publicChat ? draft?.mention || '' : '');
    $('draft').placeholder = publicChat ? '向小镇里的大家说点什么…' : `给${p.name}写一条消息…`;
    renderMessages(key, false, viewing !== key);
    viewing = key;
  }
  function bubble(m) {
    const mine = m.sender === null;
    const who = mine ? (m.external ? 'QQ 来信' : '我') : person(m.sender) ? personLabel(person(m.sender)) : m.sender;
    const line = node('div','message' + (mine ? ' mine' : ''));
    if (!mine) line.append(avatar(person(m.sender)));
    const content = node('div','bubble');
    if (m.room === 'public' && m.mention) content.append(node('strong','',`@${name(m.mention)} · ${m.mention} `));
    content.append(m.text);
    line.append(node('div','',node('small','',`${who} · ${stamp(m.at)}${m.status ? ' · ' + label(m.status) : ''}`),content));
    return line;
  }
  function renderMessages(key, archive, reset = false, prepend = false) {
    const cache = history.get(key);
    const items = merge(cache?.messages || [], state.messages.filter(m => m.room === key));
    const id = archive ? 'history' : 'messages', earlier = archive ? 'older-archive' : 'earlier';
    const scroll = archive ? $('sheet').querySelector('.sheet-body') : $('scroll');
    const bottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 70;
    const old = scroll.scrollHeight, top = scroll.scrollTop;
    show(earlier, cache?.more ?? (items.length >= 80));
    $(earlier).disabled = Boolean(cache?.loading);
    const budgetChanged = !archive && renderChatBudget(items);
    if (changed(id,[key,items,members()]) || reset || budgetChanged) {
      rows(id, items.map(bubble), cache?.loading ? '正在读取…' : archive ? '这段会话还没有记录。' : '还没有消息，写下第一句问候吧。');
      if (prepend) scroll.scrollTop = top + scroll.scrollHeight - old;
      else if (!archive && (reset || bottom)) scroll.scrollTop = scroll.scrollHeight;
      else if (archive && reset) scroll.scrollTop = 0;
    }
  }
  click('open-budget', () => switchPanel('usage'));
  function renderChatBudget(items) {
    const p = current(), last = items.findLast(m => m.sender === null);
    const denied = !publicChat && p && String(last?.status).toLowerCase() === 'budget_denied';
    const chat = denied && model(p.settings.chatModel);
    const quote = chat && recentQuote(p,chat,'base');
    // Quotes are scoped to a role and model, not a message. Never attach an older quote to a later denial.
    const detail = quote?.denied && quote.at >= last.at;
    if (!changed('chat-budget',denied ? [personLabel(p),last.seq,p.settings,detail && quote,p.usage.attempts,
      p.usage.monthAttempts,p.usage.base,p.usage.monthBase,p.usage.spent,p.usage.reserved,state.shared] : null)) return false;
    show('chat-budget',denied);
    const reason = $('chat-reason');
    reason.replaceChildren();
    if (denied) {
      reason.append(node('strong','',`${personLabel(p)} · 聊天预算被拒`));
      if (detail) {
        const check = budgetCheck(p,chat,'base',p.settings);
        reason.append(node('p','',check.history),node('p',check.short ? 'warning' : '',check.result));
      } else {
        reason.append(node('p','','没有对应的预留明细，无法确定该次金额差额。'));
        const limits = submissionLimits(p.usage,p.settings);
        if (limits.length) reason.append(node('p','warning',['当前提交限制',...limits].join('\n')));
      }
    }
    return true;
  }
  function editMessage() {
    const key = room(), draft = roomDrafts.get(key) || {version:state.version};
    draft.text = $('draft').value;
    draft.mention = publicChat ? $('mention').value : null;
    if (draft.text || draft.mention) roomDrafts.set(key, draft);
    else roomDrafts.delete(key);
    controls();
  }
  on('draft', 'input', editMessage);
  on('mention', 'change', editMessage);
  on('draft', 'keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && !event.shiftKey) {
      event.preventDefault();
      if (!$('send').disabled) $('composer').requestSubmit();
    }
  });
  submit('composer', () => {
    if ($('send').disabled) return;
    const key = room(), draft = roomDrafts.get(key);
    write('message', {room:key, text:draft.text.trim(), mention:publicChat ? draft.mention || null : null}, draft, () => {
      roomDrafts.delete(key);
      viewing = '';
    });
  });
  function sessionOptions() {
    const p = current();
    const entries = [[p.session, '当前会话'], ...p.sessions.filter(s => s.id !== p.session).map((s,i) => [s.id, `${stamp(s.at)} · 归档 ${i+1}`])];
    for (const s of qqPrivateSessions(p)) entries.push([s.sessionId,`QQ 私聊 · ${stamp(s.at)}`]);
    options('sessions', entries, archiveRoom);
  }
  async function loadHistory(key, archive, reset = false) {
    const p = current();
    const external = archive && qqPrivateSessions(p).some(s => s.sessionId === key);
    if (archive && !external && key !== p?.session && !p?.sessions.some(s => s.id === key)) return;
    const existing = history.get(key);
    if (!reset && existing?.loading) return;
    const cache = reset || !existing ? {messages:[], more:true} : existing;
    const before = reset ? 0 : cache.messages[0]?.seq ?? state.messages.find(m => m.room === key)?.seq ?? 0;
    cache.loading = true;
    history.set(key, cache);
    const active = () => !signal.aborted && history.get(key) === cache && (archive ? archiveRoom === key : view === 'chat' && room() === key);
    renderMessages(key, archive, reset);
    try {
      const owner=selected;
      const data = external ? await api('external',{id:owner,sessionId:key}) : await api('history', {room:key, before});
      if (external) data.messages=data.messages.map((m,i)=>({...m,room:key,seq:i+1,external:true,sender:m.direction==='in'?null:owner}));
      if (signal.aborted || history.get(key) !== cache) return;
      if (!Array.isArray(data.messages) || data.messages.some(m => m.room !== key)) throw Error('history');
      cache.messages = merge(data.messages, cache.messages);
      cache.more = Boolean(data.more);
    } catch (e) {
      if (active()) problem(failure(e));
    } finally {
      cache.loading = false;
      if (active()) renderMessages(key, archive, reset, !reset);
    }
  }
  click('earlier', () => loadHistory(room(), false));
  function openHistory(key = current().session) {
    archiveRoom = key;
    openSheet('archive', `授权回顾 · ${current().name}`, {owner:selected});
    sessionOptions();
    loadHistory(archiveRoom, true, true);
  }
  for (const id of ['review','role-history']) click(id, () => openHistory());
  on('sessions', 'change', () => { archiveRoom = $('sessions').value; loadHistory(archiveRoom, true, true); });
  click('older-archive', () => loadHistory(archiveRoom, true));
  click('new-session', () => write('session', {id:selected}, modal, () => { closeSheet(); toast('已开始新会话，旧记录可在回顾中查看。'); }));

  function renderFeed() {
    const filter = person($('feed-filter').value) ? $('feed-filter').value : '';
    options('feed-filter', [['','全部朋友'],...members()], filter);
    const entries = merge(oldFeed, state.moments).reverse().filter(m => !filter || m.sender === filter);
    if (changed('moments',[entries, state.people.map(p => [p.id,p.name,p.avatar])])) {
      rows('moments', entries.map(m => {
        const p = person(m.sender);
        const card = node('article','panel inset moment', node('div','inline', avatar(p),
          node('div','',node('strong','',p ? personLabel(p) : m.sender),node('small','', `${stamp(m.at)} · 朋友圈分享`))), node('p','',m.text));
        if (m.image) card.append(safePicture(m.image) || ['town-sea.svg','town-garden.svg'].includes(m.image) ? image(m.image,'朋友圈配图') : node('small','','配图不可用'));
        return card;
      }), '还没有可见动态。朋友们会自己决定何时分享。');
    }
    show('more-feed', feedMore ?? state.more);
    $('more-feed').disabled = feedLoading;
  }
  on('feed-filter','change',renderFeed);
  click('more-feed', async () => {
    if (feedLoading) return;
    const before = merge(oldFeed,state.moments)[0]?.seq || 0;
    $('more-feed').disabled = feedLoading = true;
    try {
      const data = await api('feed', {before});
      if (signal.aborted) return;
      if (!Array.isArray(data.moments)) throw Error('feed');
      oldFeed = merge(data.moments,oldFeed);
      feedMore = data.more;
    } catch (e) { if (view === 'feed') problem(failure(e)); }
    finally { feedLoading = false; if (!signal.aborted && view === 'feed') renderFeed(); }
  });

  // Creation-only card and training. Import just the displayed fields, never file paths.
  function persona(edit) {
    const p = edit ? current() : null;
    $('persona').reset();
    $('training').open = false;
    show('cards', !edit); show('creation', !edit); show('save-only', !edit); show('id-tip', !edit);
    $('profile').disabled = edit;
    $('identifier').value = p?.id || '';
    $('name').value = p?.name || '';
    $('address').value = p?.address || '';
    text('save-person', edit ? '保存资料' : '创建并私聊');
    $('card-list').replaceChildren(...(edit ? [] : (state.cards || []).map(template => {
      const tile = button(avatar(template), () => card(template, true), 'card-tile');
      tile.dataset.card = template.id;
      tile.setAttribute('aria-pressed','false');
      tile.append(node('strong','',template.name),node('small','',template.source));
      return tile;
    })));
    openSheet('persona', edit ? '编辑资料' : '创建角色', {edit, owner:p?.id, avatar:p?.avatar || ''});
    portrait();
  }
  for (const id of ['invite','first','add','add-role']) click(id, () => persona(false));
  click('edit-profile', () => persona(true));
  function portrait() {
    $('portrait').replaceChildren(avatar({avatar:modal.avatar,name:$('name').value.trim()}));
    show('remove-photo', modal.avatar);
  }
  click('remove-photo', () => { modal.avatar = ''; portrait(); });
  on('name','input',portrait);
  const occupied = id => /^(owner|public|world-agent|world_agent)$/i.test(id) || person(id);
  function freeId(base) {
    let id = base.slice(0,32);
    for (let i=2; occupied(id); i++) {
      const suffix = `_${i}`;
      id = base.slice(0,32-suffix.length) + suffix;
    }
    return id;
  }
  on('identifier','input', () => { modal.manualId = Boolean($('identifier').value); });
  function card(data, template = false) {
    if (typeof data?.name !== 'string' || typeof data.profile !== 'string' || !data.name.trim() || !data.profile.trim() ||
      data.name.length > 24 || data.profile.length > 800) return problem('角色卡需包含 name 和 profile 两个有效文本字段。');
    modal.templateRef = template ? data.templateRef : undefined;
    if (template) {
      if (!modal.manualId) $('identifier').value = freeId(data.id);
      $('address').value = '朋友';
      modal.avatar = safePicture(data.avatar) ? data.avatar : '';
    }
    for (const tile of $('card-list').children) tile.setAttribute('aria-pressed',template && tile.dataset.card === data.id);
    $('name').value = data.name.trim();
    $('profile').value = data.profile.trim();
    portrait();
    problem('');
  }
  for (const [trigger, input] of [['import-card','card-file'],['import-text','text-file'],['photo','photo-file']]) {
    click(trigger, () => $(input).click());
    on(input,'change', async () => {
      const file = $(input).files[0], owner = modal;
      $(input).value = '';
      if (!file) return;
      const task = pendingFile = Symbol();
      controls();
      const valid = () => !signal.aborted && owner === modal && pendingFile === task;
      try {
        if (input === 'photo-file') {
          if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) throw Error('photo');
          const bitmap = await createImageBitmap(file);
          if (valid()) beginCrop(bitmap);
          else bitmap.close();
        } else {
          if (file.size > 128000) throw Error('size');
          const data = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
          if (!valid()) return;
          if (input === 'card-file') card(JSON.parse(data));
          else {
            if (data.length > 24000 || data.includes('\0')) throw Error('text');
            $('corpus').value = data;
            $('training').open = true;
            problem('');
          }
        }
      } catch {
        if (valid()) problem(input === 'photo-file' ? '请选择 12 MB 以内的 PNG、JPEG 或 WebP 图片。' : '请检查 UTF-8 文件格式、字段与长度。');
      } finally {
        if (valid()) { pendingFile = 0; controls(); }
      }
    });
  }
  function checkId() {
    const id = $('identifier').value;
    if (!$('identifier').reportValidity()) return false;
    if (occupied(id)) {
      problem('此标识已使用或为保留字，请换一个。');
      return false;
    }
    return true;
  }
  on('corpus', 'input', controls);
  function train(cancel) {
    const id = $('identifier').value, corpus = cancel ? '' : $('corpus').value.trim();
    if (!cancel && !checkId()) return;
    if (!cancel && !corpus) return problem('请填写或导入表达样例。');
    write('train',{id, corpus},modal, data => {
      Object.assign(modal,{...data, corpus, trainedId:id});
      if (cancel) $('corpus').value = '';
    });
  }
  click('train', () => train(false));
  click('cancel-training', () => train(true));
  submit('persona', submitter => {
    if (pendingFile || submitter?.disabled) return;
    const fields = {id:$('identifier').value, name:$('name').value.trim(), address:$('address').value.trim(), avatar:modal.avatar};
    if (!fields.name || !fields.address) return problem('请填写显示名和称呼。');
    if (modal.edit) return write('profile', fields, modal, () => { closeSheet(); toast('角色资料已保存'); });
    if (!checkId()) return;
    fields.profile = $('profile').value.trim();
    if (!fields.profile) return problem('请填写初始人格。');
    if (modal.training && (modal.trainedId !== fields.id || modal.corpus !== $('corpus').value.trim())) return problem('请重新训练或取消训练。');
    if (!modal.training && $('corpus').value.trim()) return problem('语料还没有训练。请先训练或清空语料。');
    fields.training = modal.training || '';
    if (modal.templateRef) fields.templateRef = modal.templateRef;
    write('create', fields, modal, () => {
      closeSheet();
      selected = fields.id;
      publicChat = false;
      if (submitter !== $('save-only')) navigate('chat');
      toast('已创建角色 · ' + fields.name);
    });
  });

  function beginCrop(bitmap) {
    crop?.bitmap.close();
    crop = {bitmap, angle:0, h:1, v:1, x:0, y:0};
    $('zoom').value = '1';
    drawCrop();
    $('crop').showModal();
  }
  function drawCrop() {
    const ctx = $('canvas').getContext('2d');
    const {bitmap,angle,h,v} = crop;
    const scale = 128 / Math.min(bitmap.width,bitmap.height) * Number($('zoom').value);
    const w = bitmap.width * scale, height = bitmap.height * scale;
    const clamp = (value, size) => Math.max(64-size/2, Math.min(value, size/2-64));
    crop.x = clamp(crop.x, angle % 2 ? height : w);
    crop.y = clamp(crop.y, angle % 2 ? w : height);
    ctx.clearRect(0,0,128,128);
    ctx.save();
    ctx.translate(64+crop.x,64+crop.y);
    ctx.scale(h,v);
    ctx.rotate(angle * Math.PI/2);
    ctx.drawImage(bitmap,-w/2,-height/2,w,height);
    ctx.restore();
  }
  on('zoom','input',drawCrop);
  click('rotate', () => {
    crop.angle += crop.h * crop.v;
    [crop.x,crop.y] = [-crop.y,crop.x];
    drawCrop();
  });
  click('flip', () => { crop.h *= -1; crop.x *= -1; drawCrop(); });
  click('vertical', () => { crop.v *= -1; crop.y *= -1; drawCrop(); });
  on('canvas','pointerdown', e => {
    $('canvas').setPointerCapture(e.pointerId);
    crop.drag = [e.clientX,e.clientY];
  });
  on('canvas','pointermove', e => {
    if (!crop?.drag || !$('canvas').hasPointerCapture(e.pointerId)) return;
    const factor = 128 / $('canvas').clientWidth;
    crop.x += factor * (e.clientX - crop.drag[0]);
    crop.y += factor * (e.clientY - crop.drag[1]);
    crop.drag = [e.clientX,e.clientY];
    drawCrop();
  });
  on('canvas','keydown', e => {
    const delta = {ArrowLeft:[-2,0],ArrowRight:[2,0],ArrowUp:[0,-2],ArrowDown:[0,2]}[e.key];
    if (delta) { e.preventDefault(); crop.x += delta[0]; crop.y += delta[1]; drawCrop(); }
  });
  click('cancel-crop', () => $('crop').close());
  on('crop','close', () => {
    // An earlier dialog may dispatch its close event after a new selection.
    if (signal.aborted || $('crop').open) return;
    crop?.bitmap.close(); crop = undefined;
    $('canvas').getContext('2d').clearRect(0,0,128,128);
  });
  click('apply-crop', () => {
    modal.avatar = $('canvas').toDataURL('image/png');
    $('crop').close(); portrait(); problem('');
  });

  // The map shows adjacency only. Coordinates, texture and camera never mutate the world.
  function tile(object) {
    if (!object.texture) return icon(object.kind === 'house' ? 'home' : 'pin');
    const c = node('canvas','tile');
    c.width = c.height = 64;
    c.setAttribute('aria-label','本地程序贴图');
    const g = c.getContext('2d');
    let seed = 123;
    for (const ch of object.name) seed = (seed*31 + ch.codePointAt(0)) >>> 0;
    const hue = [12,36,85,156,195,255][seed % 6];
    g.fillStyle = `hsl(${hue} 50% 83%)`;
    g.fillRect(0,0,64,64);
    g.fillStyle = `hsl(${hue} 34% 41%)`;
    g.translate(32,32);
    for (let j=0; j<6; j++) {
      g.rotate(Math.PI/3);
      g.beginPath(); g.ellipse(0,17,5,11,0,0,2*Math.PI); g.fill();
      g.fillRect(11,18,4,4);
    }
    g.fillStyle = '#fff3bb'; g.beginPath(); g.arc(0,0,7,0,2*Math.PI); g.fill();
    return c;
  }
  function locate(id) {
    spot = id;
    $('follow').checked = false;
    renderWorld();
    if (matchMedia('(max-width:760px)').matches) $('detail').scrollIntoView({block:'nearest'});
  }
  function mapGraph(places) {
    const graph = node('div','graph');
    const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(places.length))));
    const width = cols*154, height = Math.ceil(places.length/cols)*120+60;
    graph.style.width = width+'px'; graph.style.height = height+'px';
    const lines = document.createElementNS('http://www.w3.org/2000/svg','svg');
    lines.setAttribute('viewBox',`0 0 ${width} ${height}`);
    graph.append(lines);
    const points = new Map(places.map((p,i) => [p.id, [77+(i%cols)*154, 64+120*Math.floor(i/cols)+(i%2)*34]]));
    for (const p of places) {
      const [x,y] = points.get(p.id);
      for (const neighbor of p.neighbors) {
        if (!points.has(neighbor)) continue;
        const [tx,ty] = points.get(neighbor);
        const edge = document.createElementNS(lines.namespaceURI,'path');
        const curve = Math.abs(ty-y) > 120 || Math.abs(tx-x) > 160 ? 100 : 15;
        edge.setAttribute('d',`M${x} ${y} Q${(tx+x)/2+curve} ${(ty+y)/2-curve} ${tx} ${ty}`);
        lines.append(edge);
      }
      const mark = button(tile(p), () => locate(p.id),'marker');
      mark.style.left = x+'px'; mark.style.top = y+'px';
      mark.append(node('span','',p.name));
      const visitors = state.world.actors.filter(a => a.placeId === p.id);
      if (visitors.length) mark.append(node('small','',visitors.map(a => name(a.id)).join('、')));
      mark.setAttribute('aria-pressed',spot === p.id);
      graph.append(mark);
    }
    $('map').replaceChildren(graph);
  }
  function renderWorld() {
    const {tick,places,actors,items,events,plans} = state.world;
    const before = spot;
    if ($('follow').checked && actor()) spot = actor().placeId;
    if (!place(spot)) spot = places[0]?.id;
    const p = place(spot);
    text('world-time', `世界视图 · ${stamp(tick)} · ${places.length} 处地点`);
    $('follow').disabled = !actor();
    for (const [id,visible] of [['map',!list],['list',list]]) {
      show(id === 'map' ? 'map' : 'entities', visible);
      $(id+'-tab').setAttribute('aria-pressed',visible);
    }
    if (changed('world',[places, actors, items, members()])) {
      if (p) mapGraph(places);
      else $('map').replaceChildren(empty('还没有可见地点。'));
      const entities = [];
      for (const site of places) {
        const group = node('div','entity');
        const title = button(tile(site), () => locate(site.id));
        title.append(site.name);
        group.append(title);
        const content = [site.region, ...actors.filter(a => a.placeId === site.id).map(a => name(a.id)),
          ...items.filter(i => i.placeId === site.id).map(i => i.name)].filter(Boolean);
        group.append(node('p','',content.join(' · ') || '暂无可见人物和物品'));
        entities.push(group);
      }
      rows('entities',entities,'还没有可见实体。');
    }
    $('map').querySelectorAll('.marker').forEach((mark,i) => {
      mark.setAttribute('aria-pressed',places[i].id === spot);
      if (!list && places[i].id === spot && (before !== spot || $('follow').checked && changed('camera',[spot]))) {
        $('map').scrollLeft = mark.offsetLeft - $('map').clientWidth/2;
        $('map').scrollTop = mark.offsetTop - $('map').clientHeight/2;
      }
    });
    if (!p) $('detail').replaceChildren(empty('选择一个地点查看详情。'));
    else if (changed('detail',[p,actors,items,places,members()])) {
      const detail = $('detail');
      detail.replaceChildren(node('small','eyebrow',[p.region,label(p.kind || 'place'),typeof p.light === 'boolean' && (p.light ? '有光照' : '无光照')].filter(Boolean).join(' · ')),
        node('h2','inline',tile(p),p.name));
      const links = p.neighbors.map(place).filter(Boolean).map(q => button(q.name,() => locate(q.id),'outline'));
      detail.append(node('div','inline',...links.length ? links : ['暂无可见连接']));
      const visitors = actors.filter(a => a.placeId === spot).map(a => node('div','inline record',avatar(person(a.id)),
        node('div','',name(a.id),node('small','',a.activity ? label(a.activity) : '暂无可见活动'))));
      const objects = items.filter(i => i.placeId === spot).map(i => node('div','inline record',tile(i),i.name,
        node('small','',`${label(i.kind)}${i.portions != null ? ` · ${i.portions} 份` : ''}`)));
      detail.append(node('h3','','在这里的朋友'), ...visitors.length ? visitors : [empty('暂无可见角色')],
        node('h3','','物品'), ...objects.length ? objects : [empty('暂无可见物品')]);
    }
    rows('events',events.map(e => node('div','record',node('small','',stamp(e.at)),e.text)),'暂无可见事件。');
    rows('plans',plans.map(e => node('div','record',node('small','',`${name(e.personaId)} · ${stamp(e.at)} · ${label(e.status)}`),e.text)),'暂无可见计划。');
  }
  click('map-tab', () => { list = false; renderWorld(); });
  click('list-tab', () => { list = true; renderWorld(); });
  on('follow','change',renderWorld);
  function building() {
    const kind = $('kind').value;
    const isPlace = ['place','facility','house'].includes(kind);
    const b = {kind, placeId:$('target').value, name:$('building-name').value.trim(), texture:$('texture').checked};
    if (isPlace && $('region').value.trim()) b.region = $('region').value.trim();
    if (kind === 'book') b.pages = $('pages').value.split('\n').map(x => x.trim());
    if (['food','water'].includes(kind)) b.portions = $('portions').valueAsNumber;
    return {b,isPlace};
  }
  function updateBuild() {
    const {b,isPlace} = building();
    options('target',state.world.places.map(p => [p.id,[p.region,p.name].filter(Boolean).join(' / ')]),b.placeId);
    text('target-label', isPlace ? '与哪个地点相连' : '放置地点');
    for (const [id,display] of [['region',isPlace],['pages',!!b.pages],['portions',b.portions !== undefined]]) {
      show(id+'-field', display);
      $(id).disabled = !display;
      $(id).required = display && id !== 'region';
    }
    const detail = [b.region, label(b.kind), b.name || '未命名', b.pages && `${b.pages.length} 页`, b.portions && `${b.portions} 份`].filter(Boolean);
    $('build-preview').replaceChildren(tile(b), node('div','',detail.join(' · '),node('small','',`${isPlace ? '连接' : '放在'} ${place(b.placeId)?.name || '请选择地点'}`)));
  }
  click('build', () => {
    $('construction').reset();
    openSheet('construction', '管理小镇');
    options('target',state.world.places.map(p => [p.id,p.name]),spot);
    updateBuild();
  });
  on('construction','input',updateBuild);
  document.querySelectorAll('.presets button').forEach((btn,i) => btn.onclick = () => {
    $('kind').value = ['facility','facility','place','house'][i];
    $('building-name').value = btn.textContent;
    $('region').value = ['中心街','中心街','沿海','山麓'][i];
    updateBuild();
  });
  submit('construction', () => {
    const {b,isPlace} = building();
    if (!b.name || !place(b.placeId)) return problem('请填写名称并选择地点。');
    if (b.pages && (b.pages.length > 20 || b.pages.some(page => !page || page.length > 500))) return problem('请填写 1–20 页，每页 1–500 字，不留空行。');
    const old = new Set(state.world.places.map(p => p.id));
    write('build', b, modal, data => {
      closeSheet();
      spot = (isPlace && data.world.places.find(p => !old.has(p.id) && p.name === b.name)?.id) || b.placeId;
      $('follow').checked = false;
      toast(`已提交建设 · ${b.name}`);
    });
  });

  const categories = $('categories').querySelectorAll('button');
  let panel = 'profile';
  const activePanel = id => view === 'settings' && panel === id && current();
  function switchPanel(next) {
    panel = next;
    for (const b of categories) {
      const id = b.getAttribute('aria-controls');
      b.setAttribute('aria-pressed', id === `${panel}-panel`);
      show(id, id === `${panel}-panel`);
    }
    show('role-settings', !['town','export','status'].includes(panel));
    navigate('settings');
  }
  for (const category of categories) category.onclick = () => switchPanel(category.getAttribute('aria-controls').slice(0,-6));
  for (const id of ['open-growth','role-growth']) click(id, () => switchPanel('growth'));
  click('role-chat', () => { publicChat = false; navigate('chat'); });
  click('town-build', () => $('build').click());
  click('town-map', () => { list = false; navigate('world'); });
  click('status-refresh', () => refresh(true));
  const stat = (title,value) => node('div','stat',node('small','',title),node('strong','',value));
  function renderSettings() {
    const p = current(), w = state.world;
    if (changed('roles',[selected,state.people.map(x => [x.id,x.name,x.avatar])])) {
      const buttons = state.people.map(x => {
        const b = button(avatar(x), () => choose(x.id));
        b.append(node('span','',x.name,node('small','',x.id)));
        b.title = personLabel(x);
        b.setAttribute('aria-pressed',x.id === selected);
        return b;
      });
      $('role-list').replaceChildren(...buttons);
      const focus = buttons.find(b => b.getAttribute('aria-pressed') === 'true');
      if (focus) $('role-list').scrollLeft = focus.offsetLeft - ($('role-list').clientWidth - focus.offsetWidth)/2;
    }
    text('town-stats',`${w.places.length} 处地点 · ${w.items.length} 件物品 · ${state.people.length} 位朋友`);
    $('runtime').replaceChildren(stat('视图版本',String(state.version)),stat('小镇时间',stamp(w.tick)),
      stat('宿主',offline ? '连接中断' : state.fault ? '运行受阻' : '已连接'),stat('模型调用',offline ? '暂不可知' : state.available ? '可用' : '不可用'),
      stat('兼容模型',`${models().length} 个`),stat('用量待核对',`${state.unknown} 笔`));
    text('runtime-note',p ? modelWarning(p.settings) : '');
    show('preferences',p); show('no-person',!p);
    if (!p) return;
    const draft = preferences.get(selected);
    renderModels(draft || p.settings);
    if (changed('settings',[selected,draft ? 'editing' : p.settings])) {
      $('limits-conflict')?.remove();
      $('sharing').checked = (draft || p.settings).sharing;
    }
    $('identity').replaceChildren(avatar(p),node('div','',node('h2','',p.name),node('small','',`${selected} · 称你为${p.address}${p.styleRef ? ' · 创建语料版本 '+p.styleRef : ''}`)));
    renderBudget(p);
    if (panel === 'growth') renderGrowth();
    if (panel === 'channels') renderChannels(p);
  }
  function renderModels(values) {
    const choices = models().map(m => [m.id,`${m.modelId} · ${m.provider}${m.shortContext ? '（短上下文）' : ''}`]);
    for (const id of ['chatModel','lifeModel']) {
      const value = values[id] || '';
      const items = model(value) ? choices : [[value,`不可用 · ${value || '未选择'}`],...choices];
      options(id,items,value);
      for (const option of $(id).options) option.disabled = !model(option.value);
      $(id).disabled = !models().length;
    }
    const chat = model(values.chatModel), life = model(values.lifeModel);
    const levels = strengths(chat).map(level => [level,strengthLabel(level)]);
    if (!chat?.thinking.includes(values.thinking)) levels.unshift([values.thinking,`不可用 · ${strengthLabel(values.thinking)}`]);
    options('thinking',levels,values.thinking);
    $('thinking').disabled = !chat || levels.length === 1;
    const p = current();
    const checks = [];
    for (const [kind,id,m,field] of [['base',values.chatModel,chat,'chat-cost'],['leisure',values.lifeModel,life,'life-cost']]) {
      const check = budgetCheck(p,m,kind,p.settings);
      text(field,m ? [check.start,check.history].filter(Boolean).join(' ') : `不可用 · ${id || '未选择'}`);
      if (m && check.short) checks.push(`${check.title} · ${check.result}`);
    }
    text('life-thinking',life ? `后台自动使用最低思考强度（${strengthLabel(strengths(life)[0])}）。` : '日常行动的后台推理已暂停。');
    const warning = modelWarning(values) || (!life ? '日常行动模型不可用，请重选。' : '');
    text('model-status',warning + (!choices.length ? '仍可保存分享设置。' : '') +
      (chat?.shortContext || life?.shortContext ? '所选模型的上下文较短，可能容不下角色资料和工具。超长请求会在发送前停止，不扣费。' : '') +
      (checks.length ? `${personLabel(p)}（按已保存预算）\n${checks.join('\n')}\n仍可保存模型。` : ''));
  }
  on('limits','input', event => {
    const draft = preferences.get(selected) || {version:state.version};
    for (const id of settingKeys) draft[id] = id === 'sharing' ? $(id).checked : $(id).value;
    if (event.target === $('chatModel')) {
      const levels = strengths(model(draft.chatModel));
      if (levels.length && !levels.includes(draft.thinking)) draft.thinking = levels[0];
    }
    if (event.target.tagName === 'SELECT') renderModels(draft);
    preferences.set(selected,draft);
    controls();
  });
  submit('limits', () => {
    const d = preferences.get(selected);
    if (!d) return;
    write('settings', {
      id:selected, chatModel:d.chatModel, lifeModel:d.lifeModel, thinking:d.thinking,
      limit:current().settings.limit, budget:current().settings.budget, leisure:current().settings.leisure, sharing:d.sharing,
    },d, () => {
      preferences.delete(selected);
      toast('设置已保存');
    });
  });

  // Keep the canonical amounts in USD. Only editing a yuan input quantizes its own value.
  const moneyKeys = ['budget','monthlyBudget','leisure','monthlyLeisure','taskBudget','sharedBudget'];
  const countKeys = ['limit','monthlyLimit','sharedLimit'];
  const roundUSD = value => Math.round(value*1e6)/1e6;
  const yuanInput = (amount,rate) => amount == null ? '' : String(Number((amount*rate).toFixed(12)));
  const yuan = (amount,rate) => !Number.isFinite(amount) ? '金额未提供' : `¥${(amount*rate).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:12})}`;
  const both = (amount,rate) => Number.isFinite(amount) ? `${yuan(amount,rate)}（${dollars(amount)}）` : '金额未提供';
  const rateText = rate => `账本用美元结算，1 美元 = ${rate} 元人民币${rate === 1 ? '（按设置 1∶1 换算，两个币种数字相同）' : ''}。`;

  for (const [title,day,month] of [['基础费用','budget','monthlyBudget'],['零用钱','leisure','monthlyLeisure']]) {
    const group = node('div','track',node('strong','',title));
    for (const [period,key] of [['每日',day],['每月',month]]) {
      const progress = node('progress');
      progress.id = `${key}-progress`;
      progress.setAttribute('aria-label',`${title}${period}使用进度`);
      const used = node('small'); used.id = `${key}-used`;
      const input = node('input');
      Object.assign(input,{id:key,type:'number',inputMode:'decimal',required:true,min:'0',step:'any'});
      input.setAttribute('aria-label',`${title}${period}上限（元）`);
      group.append(node('div','meter',node('div','',node('div','row',period,used),progress),node('label','inline','¥',input)));
    }
    $('tracks').append(group);
  }
  function budgetSummary(s) {
    const cap = n => n == null ? '不限' : both(n,s.rate ?? 7.25);
    return `当前每日 / 每月上限为 ${s.limit} / ${s.monthlyLimit} 次，基础 ${cap(s.budget)} / ${cap(s.monthlyBudget)}，零用钱 ${cap(s.leisure)} / ${cap(s.monthlyLeisure)}。单任务 ${cap(s.taskBudget)}，全镇每日 ${s.sharedLimit ?? '不限'} 次，金额 ${cap(s.sharedBudget)}，汇率 ${s.rate ?? 7.25}。`;
  }
  function recentQuote(p,m,kind) {
    const q = p.usage.quotes?.[kind];
    if (m && q?.model === m.id && Number.isFinite(q.amount) && Number.isFinite(q.at)) return q;
  }
  function submissionLimits(u,s) {
    const gaps = [];
    function count(label,cap,used) {
      if (Number.isSafeInteger(cap) && Number.isSafeInteger(used) && used >= cap) gaps.push(`${label}差 ${used+1-cap} 次`);
    }
    if (s.enabled === false) gaps.push('已关闭「允许提交」');
    count('个人每日次数',s.limit,u.attempts);
    if (!s.legacyBudget) count('个人每月次数',s.monthlyLimit,u.monthAttempts);
    count('全镇每日次数',s.sharedLimit,state.shared?.attempts);
    return gaps;
  }
  // I04 owns admission. Compare in microdollars, using each aggregate once. An admitted
  // quote is already reflected in usage and must never be added again as a forecast.
  function budgetCheck(p,m,kind,s) {
    const u = p.usage, shared = state.shared, base = kind === 'base';
    const money = n => both(n,s.rate ?? 7.25);
    const title = base ? '聊天 · 基础费用' : '日常行动 · 零用钱';
    if (!m) return {title,start:`模型不可用 · ${base ? p.settings.chatModel : p.settings.lifeModel}`};
    const start = m.dynamic ? `输出起始预留 ${money(m.reservation)}，总额按本次输入规模动态核算。` : `每次预留 ${money(m.reservation)}。`;
    const q = recentQuote(p,m,kind);
    let history = '';
    if (q) {
      const prior = q.taskUsed > 0 ? `，该任务此前已占 ${money(q.taskUsed)}` : '';
      history = `${stamp(q.at)} 最近一轮需预留 ${money(q.amount)}${prior}。${q.denied ? '该轮被拒，未扣款。' : '历史预留不代表扣款。'}`;
    }
    const need = q?.denied ? q.amount : m.reservation;
    const gaps = submissionLimits(u,s);
    function amount(label,cap,used,soft = false) {
      if (![cap,used,need].every(Number.isFinite)) return;
      const diff = Math.round(need*1e6) + Math.round(used*1e6) - Math.round(cap*1e6);
      if (diff > 0) gaps.push(`${label}差 ${money(diff/1e6)}${soft ? '（仅预警）' : ''}`);
    }
    amount('单任务上限',s.taskBudget,q?.denied ? q.taskUsed : 0);
    amount('全镇每日预算',s.sharedBudget,shared?.spent);
    if (s.legacyBudget) amount('旧版合并日限',s.budget,u.spent+u.reserved);
    if (!base) {
      amount('每日零用钱',s.leisure,u.leisure);
      if (!s.legacyBudget) amount('每月零用钱',s.monthlyLeisure,u.monthLeisure);
    } else if (!s.legacyBudget) {
      amount('每日基础预算',s.budget,u.base,s.hardBudget === false);
      amount('每月基础预算',s.monthlyBudget,u.monthBase,s.hardBudget === false);
    }
    const basis = q?.denied ? '按上次被拒金额复算 · 新请求金额可能变化' : m.dynamic ? '仅按输出起始额估算' : '按每次预留估算';
    const result = gaps.length ? [basis,...gaps].join('\n') : q?.denied ? '按上次金额复算，当前可见额度无差额。新请求会重新核算。' : '';
    return {title,start,history,result,short:gaps.length > 0};
  }
  function budgetCards(p,s) {
    const cards = ['base','leisure'].map(kind => {
      const m = model(kind === 'base' ? p.settings.chatModel : p.settings.lifeModel);
      const check = budgetCheck(p,m,kind,s);
      return node('div','',node('strong','',check.title),node('p','',check.start),
        node('p','',check.history || ''),node('p',check.short ? 'warning' : '',check.result || ''));
    });
    const cap = n => n == null ? '不限' : both(n,s.rate ?? 7.25);
    cards.push(node('p','',`单任务上限 ${cap(s.taskBudget)} · 全镇每日上限 ${cap(s.sharedBudget)} · ${s.sharedLimit == null ? '次数不限' : s.sharedLimit+' 次'}`));
    return cards;
  }
  function budgetValues(s) {
    const values = {rate:s.rate ?? 7.25,enabled:s.enabled ?? true,hardBudget:s.hardBudget ?? true};
    for (const key of countKeys) values[key] = s[key] ?? null;
    for (const key of moneyKeys) values[key] = s[key] == null ? null : roundUSD(s[key]);
    return values;
  }
  function renderBudget(p) {
    const {settings:s,usage:u} = p;
    const draft = budgets.get(selected), values = draft?.values ?? budgetValues(s);
    const {rate} = values;
    if (changed('budget-inputs',[selected,draft ? 'editing' : values])) {
      $('budget-form-conflict')?.remove();
      for (const key of moneyKeys) $(key).value = draft?.inputs[key] ?? yuanInput(values[key],rate);
      for (const key of [...countKeys,'rate']) $(key).value = draft?.inputs[key] ?? values[key] ?? '';
      for (const key of ['enabled','hardBudget']) $(key).checked = values[key];
    }
    const savedRate = s.rate ?? 7.25, money = amount => both(amount,savedRate);
    text('budget-owner',`${personLabel(p)} · 当前生效`);
    text('budget-rate',rateText(savedRate));
    show('legacy-budget',s.legacyBudget === true);
    const townLimits = [];
    if (s.sharedBudget != null) townLimits.push(money(s.sharedBudget));
    if (s.sharedLimit != null) townLimits.push(`${s.sharedLimit} 次`);
    text('shared-notice',townLimits.length ? `当前全镇每日共享上限（${townLimits.join('、')}）。可在高级设置中更改或清空，保存后对所有角色生效。` : '');
    $('spending').replaceChildren(...[['今日',u.spent,u.reserved],['本月',u.month,u.monthReserved]].map(([period,spent,reserved]) => {
      const box = stat(`${period}已扣款`,yuan(spent,savedRate));
      if (Number.isFinite(spent)) box.append(node('small','',dollars(spent)));
      box.append(node('small','',`已预留 ${money(reserved)}`));
      return box;
    }));
    const shared = state.shared;
    show('pending',state.unknown > 0);
    $('pending').replaceChildren();
    if (state.unknown > 0) {
      $('pending').append(node('strong','',`全镇待核对 ${state.unknown} 笔 · 持有 ${money(shared?.pending)}`));
      let visible = 0;
      for (const role of state.people) if (role.usage.unknown > 0) {
        visible += role.usage.unknown;
        $('pending').append(node('p','',`${personLabel(role)} · ${role.usage.unknown} 笔 · 预留 ${money(role.usage.pending)}`));
      }
      if (visible < state.unknown) $('pending').append(node('p','',`另有 ${state.unknown-visible} 笔未提供角色明细。`));
      $('pending').append(node('small','','以上为所有日期的预留，尚未确认扣款。占用保留，其他请求按可用额度独立核算。'));
    }
    $('usage').replaceChildren(...budgetCards(p,s));
    if (shared) {
      const left = shared.attemptsLeft === null ? '次数不限' : `剩余 ${shared.attemptsLeft ?? '—'} 次`;
      const balance = shared.remaining === null ? '不限' : money(shared.remaining);
      $('usage').append(node('p','',`全镇今日已占 ${money(shared.spent)} · ${shared.attempts ?? '—'} 次，剩余金额 ${balance}，${left}。`));
    }
    const valid = !$('budget-form').querySelector('input:invalid');
    text('budget-mode',draft ? `未保存 · ${valid ? '按草稿试算' : '请补全有效数值'}` : '当前生效');
    show('budget-preview',draft);
    $('budget-preview').replaceChildren();
    if (draft) {
      $('budget-preview').append(node('strong','',`${personLabel(p)} · 保存后试算（尚未生效）`));
      if (valid) $('budget-preview').append(node('p','',rateText(rate)),...budgetCards(p,values));
      else $('budget-preview').append(node('p','','请补全有效数值后再试算。'));
    }
    const old = !draft && s.legacyBudget;
    for (const [id,used] of [['budget',old ? u.spent+u.reserved : u.base],['monthlyBudget',u.monthBase],['leisure',u.leisure],['monthlyLeisure',u.monthLeisure]]) {
      const cap = values[id], progress = $(`${id}-progress`);
      const ratio = cap ? (used || 0)/cap : used ? 1 : 0;
      const inactive = old && id.startsWith('monthly');
      progress.value = inactive ? 0 : Math.min(1,ratio);
      progress.classList.toggle('full',!inactive && ratio >= 1);
      const left = roundUSD(cap-used);
      text(`${id}-used`,inactive ? '未启用' : `${old && id === 'budget' ? '合并' : ''}已占 ${yuan(used,rate)}${valid && Number.isFinite(left) ? ` · ${left < 0 ? '超出' : '余'} ${yuan(Math.abs(left),rate)}` : ''}`);
    }
    text('day-count',`今日已用 ${u.attempts} 次`);
    text('month-count',old ? '月限未启用' : `本月已用 ${u.monthAttempts ?? '—'} 次`);
    if (panel === 'usage') {
      if (ledger?.id !== selected) clearLedger();
      if (ledger?.version !== state.version) searchLedger();
      else if (ledger.rate !== savedRate && ledger.items) renderLedger(ledger);
    }
  }

  // Cursor history belongs to one role, version and filter set. Never combine pages across revisions.
  let ledger;
  function clearLedger(reset = true) {
    ledger = undefined;
    $('ledger').replaceChildren();
    text('ledger-status',''); show('ledger-pages',false);
    if (reset) {
      $('ledger-query').reset();
      options('ledger-model',[['','全部模型']],'');
    }
  }
  function renderLedger(page) {
    page.rate = current().settings.rate ?? 7.25;
    const entries = page.items.map(r => {
      const time = new Date(r.at*1000).toISOString().slice(0,16).replace('T',' ');
      const status = String(r.state).toLowerCase();
      const amount = both(r.cost,page.rate);
      const detail = status === 'unknown' ? `预留 ${amount} · 尚未确认扣款` :
        ['settled','metered'].includes(status) ? `实际费用 ${amount}` :
        ['possible','reserved'].includes(status) ? `预留 ${amount}` : amount;
      return node('div','row record',node('div','',r.kind === 'leisure' ? '零用钱' : '基础费用',node('small','',[time,r.model].filter(Boolean).join(' · '))),
        node('div','',status === 'possible' ? '已预留' : label(r.state),node('small','',detail)));
    });
    rows('ledger',entries,'没有符合条件的消费记录。');
    const index = page.cursors.length;
    text('ledger-page',`第 ${index} 页 · ${entries.length} 条`);
    $('ledger-prev').disabled = index === 1;
    $('ledger-next').disabled = !page.next;
    show('ledger-pages',index > 1 || page.next > 0);
  }
  function searchLedger() {
    if (!activePanel('usage')) return;
    const filters = {kind:$('ledger-filter').value,model:$('ledger-model').value,from:$('ledger-from').value,to:$('ledger-to').value};
    loadLedger(filters,[0]);
  }
  async function loadLedger(filters,cursors) {
    const id = selected, version = state.version, before = cursors.at(-1);
    clearLedger(false);
    const page = ledger = {id,version,filters,cursors};
    if (filters.from && filters.to && filters.from > filters.to) return text('ledger-status','结束日期不能早于开始日期。');
    if (!$('ledger-query').checkValidity()) return text('ledger-status','请填写有效的日期。');
    text('ledger-status','正在读取消费记录…');
    try {
      const data = await api('ledger',{id,version,...filters,before});
      if (signal.aborted || ledger !== page) return;
      if (!Array.isArray(data.items) || !Array.isArray(data.models) || data.models.some(m => typeof m !== 'string') ||
        (data.more && (!Number.isSafeInteger(data.next) || data.next <= 0 || cursors.includes(data.next)))) throw Error('ledger');
      const choices = [...new Set([...data.models,filters.model].filter(Boolean))];
      options('ledger-model',[['','全部模型'],...choices.map(m => [m,m])],filters.model);
      page.items = data.items;
      page.next = data.more ? data.next : 0;
      renderLedger(page);
      $('ledger').scrollTop = 0;
      text('ledger-status','');
    } catch (error) {
      if (!signal.aborted && ledger === page) text('ledger-status',`消费记录读取失败。${failure(error)} 请重新查询。`);
    }
  }
  submit('ledger-query',searchLedger);
  for (const id of ['ledger-from','ledger-to']) on(id,'input', () => {
    clearLedger(false);
    ledger = {id:selected,version:state.version};
    text('ledger-status','日期已更改，点击「查询记录」查看结果。');
  });
  for (const id of ['ledger-filter','ledger-model']) on(id,'change',searchLedger);
  click('ledger-reset', () => { $('ledger-query').reset(); searchLedger(); });
  click('ledger-next', () => { if (ledger?.next) loadLedger(ledger.filters,[...ledger.cursors,ledger.next]); });
  click('ledger-prev', () => { if (ledger?.cursors.length > 1) loadLedger(ledger.filters,ledger.cursors.slice(0,-1)); });
  on('budget-form','input',({target}) => {
    const draft = budgets.get(selected) || {version:state.version,values:budgetValues(current().settings),inputs:{}};
    const {values,inputs} = draft, key = target.id;
    if (target.type === 'checkbox') values[key] = target.checked;
    else {
      inputs[key] = target.value;
      if (key === 'rate') {
        if (target.validity.valid) {
          values.rate = roundUSD(target.valueAsNumber);
          for (const id of moneyKeys) inputs[id] = $(id).value = yuanInput(values[id],values.rate);
        }
      } else values[key] = !target.value ? null : moneyKeys.includes(key) ? roundUSD(target.valueAsNumber/values.rate) : target.valueAsNumber;
    }
    budgets.set(selected,draft);
    // The field already has the user's text, including a partially typed decimal.
    changed('budget-inputs',[selected,'editing']);
    renderBudget(current()); controls();
  });
  $('budget-form').addEventListener('invalid',e => { if (e.target.closest('details')) $('advanced').open = true; },true);
  click('reset-budget', () => { budgets.delete(selected); renderBudget(current()); controls(); });
  submit('budget-form', () => {
    const s = current().settings;
    const draft = budgets.get(selected) ?? (s.legacyBudget && {version:state.version,values:budgetValues(s),inputs:{}});
    if (!draft) return;
    budgets.set(selected,draft);
    write('budget',{id:selected,...draft.values},draft, () => { budgets.delete(selected); toast('预算已保存'); });
  });

  // A page belongs to one viewer lifetime, role, tab and state revision.
  let growth, growthTab = 'profile';
  for (const [id,title] of Object.entries({profile:'档案',memory:'共同记忆',plans:'待办与约定',diary:'日记',memos:'备忘',growth:'成长',relations:'关系'})) {
    const tab = button(title, () => { growthTab = id; renderGrowth(); });
    tab.dataset.tab = id;
    $('growth-tabs').append(tab);
  }
  function clearGrowth() {
    if (!growth) return;
    growth = undefined;
    $('growth-items').replaceChildren(); text('growth-status',''); show('more-growth',false);
  }
  function renderGrowth() {
    if (growth?.id === selected && growth?.tab === growthTab && growth?.version === (state.growthVersion ?? state.version)) return;
    for (const b of $('growth-tabs').children) b.setAttribute('aria-pressed',b.dataset.tab === growthTab);
    clearGrowth();
    growth = {id:selected,tab:growthTab,version:state.growthVersion ?? state.version,next:0};
    loadGrowth();
  }
  async function loadGrowth() {
    const page = growth;
    if (!page || page.busy) return;
    const {id,tab,version,next:before} = page;
    page.busy = true;
    show('more-growth',false); text('growth-status','正在读取记录…');
    try {
      const data = await api('growth',{id,tab,before,version});
      if (signal.aborted || growth !== page) return;
      if (!Array.isArray(data.items) || (data.more && (!Number.isSafeInteger(data.next) || data.next <= 0 || data.next === before))) throw Error('growth');
      const p = current();
      const entries = data.items.map(item => {
        const entry = node('article','record',node('strong','',item.title),node('p','',item.text),
          node('small','',[`来源 · ${item.source || '未注明'}`,item.at && stamp(item.at),item.status].filter(Boolean).join(' · ')));
        if (item.room && (p.session === item.room || p.sessions.some(s => s.id === item.room))) {
          entry.append(button('查看原会话', () => openHistory(item.room),'outline'));
        }
        return entry;
      });
      $('growth-items').append(...entries);
      page.next = data.next;
      text('growth-status',$('growth-items').childElementCount ? '' : '这一栏还没有可见记录。');
      show('more-growth',data.more);
    } catch (e) {
      if (!signal.aborted && growth === page) {
        text('growth-status',`读取失败。${failure(e)}`);
        show('more-growth',before > 0);
      }
    } finally { page.busy = false; }
  }
  click('refresh-growth', () => { clearGrowth(); renderGrowth(); });
  click('more-growth',loadGrowth);

  // Channel secrets live only in the active editor, never in a saved draft or confirmation.
  let channelScope, login;
  function stopLogin() {
    clearTimeout(login?.timer);
    login = undefined;
    if (channelScope) channelScope.awaitingCode = false;
    $('qr-view')?.replaceChildren();
    if ($('show-qr')) show('show-qr',true);
  }
  function clearChannels() {
    if (!channelScope) return;
    stopLogin();
    for (const field of $('channels-panel').querySelectorAll('input,textarea')) field.value = '';
    $('channels').replaceChildren(); $('channel-auth').replaceChildren();
    channelScope = undefined;
    text('channel-error','');
  }
  function channelError(message) {
    text('channel-error',message);
    if (message) $('channel-error').scrollIntoView({block:'nearest'});
  }
  function field(parent,title,id,type = 'text',value = '') {
    const input = node(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') input.type = type;
    Object.assign(input,{id,autocomplete:'off',spellcheck:false});
    if (type === 'checkbox') input.checked = Boolean(value);
    else input.value = value;
    parent.append(node('label',type === 'checkbox' ? 'check' : '',...(type === 'checkbox' ? [input,title] : [title,input])));
    return input;
  }
  function renderAuth() {
    const auth = $('channel-auth');
    show('channel-auth',Boolean(state.channelAdmin));
    if (!state.channelAdmin) return;
    const setup = state.channelAdmin === 'setup';
    auth.append(node('small','',setup ? '首次设置渠道管理密码，8–128 个字符。首次提交渠道操作时生效，请妥善保存。' : '仅管理渠道和查看登录码需要密码。离开本页或切换角色后需重新输入。'));
    const inputs = node('div',setup ? 'fields' : '');
    auth.append(inputs);
    const password = field(inputs,setup ? '设置渠道管理密码' : '渠道管理密码','adminCode','password');
    const fields = [password];
    if (setup) fields.push(field(inputs,'再次输入密码','confirmCode','password'));
    for (const input of fields) {
      input.maxLength = 128;
      input.oninput = () => { stopLogin(); channelError(''); };
    }
  }
  function clearPassword() {
    if (!$('adminCode')) return;
    $('adminCode').value = '';
    if ($('confirmCode')) $('confirmCode').value = '';
    $('adminCode').focus();
  }
  function credentials() {
    if (!state.channelAdmin) return {};
    const input = $('adminCode'), adminCode = input.value;
    if (adminCode.length < 8 || adminCode.length > 128) {
      input.focus(); channelError('请输入 8–128 个字符的渠道管理密码。'); return;
    }
    if (state.channelAdmin === 'setup' && adminCode !== $('confirmCode').value) {
      $('confirmCode').focus(); channelError('两次输入的密码不一致，请重新核对。'); return;
    }
    channelError('');
    return {adminCode};
  }
  const connection = id => current()?.channels.find(c => c.channel === id);
  const loginStatus = () => connection('bilibili')?.status?.toLowerCase();
  const isPending = () => loginStatus() === 'pending';
  function renderChannels(p) {
    if (channelScope?.id !== selected || channelScope?.admin !== state.channelAdmin) {
      clearChannels();
      channelScope = {id:selected,admin:state.channelAdmin};
      renderAuth();
    }
    if (!['connecting','pending','checking'].includes(loginStatus())) stopLogin();
    const fingerprint = JSON.stringify(p.channels);
    if (channelScope.fingerprint !== fingerprint) {
      channelScope.fingerprint = fingerprint;
      $('channels').replaceChildren(...['qq','bilibili'].map(id => channelView(id,connection(id))));
      if (login?.qr) displayQR(login.qr);
    }
    if (isPending() && !state.channelAdmin && connection('bilibili').qr && !$('qr-view')?.childElementCount) displayQR(connection('bilibili').qr);
    if (isPending() && channelScope.awaitingCode) {
      channelScope.awaitingCode = false;
      showQR();
    }
  }
  function displayQR(qr) {
    if (!$('qr-view') || !safePicture(qr) || !qr.startsWith('data:image/png;base64,')) return false;
    if ($('show-qr')) show('show-qr',false);
    const img = image(qr,'B 站登录二维码'); img.className = 'login-qr';
    $('qr-view').replaceChildren(img,node('small','','请用本人的哔哩哔哩 App 扫码并确认。请勿转发二维码。'));
    return true;
  }
  async function showQR() {
    if (login || !isPending() || !activePanel('channels')) return;
    const auth = credentials();
    if (!auth) return;
    stopLogin();
    const task = login = {id:selected,checks:0,expires:Date.now()+180000};
    const version = state.version;
    if ($('show-qr')) show('show-qr',false);
    text('qr-view','正在读取登录码…');
    try {
      const data = await api('qr',{id:selected,version,...auth});
      if (signal.aborted || task !== login) return;
      if (state.version !== version || !displayQR(data.qr)) {
        stopLogin();
        return channelError(state.version === version && data.issue || '登录码暂不可用，请检测连接或重新连接。');
      }
      task.qr = data.qr;
      scheduleCheck(task);
    } catch (e) {
      if (signal.aborted || login !== task) return;
      stopLogin();
      if (e.code === 'CHANNEL_PASSWORD') clearPassword();
      channelError(failure(e));
    }
  }
  // CHECKING is an accepted command. Only a subsequent PENDING snapshot permits another check.
  function scheduleCheck(task) {
    if (task !== login) return;
    task.timer = setTimeout(async () => {
      if (signal.aborted || task !== login || selected !== task.id) return;
      if (task.checks >= 36 || Date.now() > task.expires) {
        channelError('自动检测已暂停，请手动检测连接，或取消后重新连接。');
        return;
      }
      if (!isPending() || document.hidden || writing || offline || modal || $('connection-form')) return scheduleCheck(task);
      const auth = credentials();
      if (!auth) return stopLogin();
      task.checks++;
      await write('channel',{personaId:selected,channel:'bilibili',action:'check',...auth},{version:state.version},() => {});
      scheduleCheck(task);
    },5000);
  }
  function editConnection(channel,c,box) {
    $('connection-form')?.remove();
    const draft = {version:state.version};
    const form = node('form','stack');
    form.id = 'connection-form'; form.autocomplete = 'off';
    const qq = channel === 'qq';
    form.append(node('strong','',`${c.configured ? '编辑' : '添加'} · ${personLabel(current())}`));
    if (qq) {
      form.append(node('small','','建议使用专用账号，在 QQ 开放平台（q.qq.com）创建官方机器人并取得应用凭据。'));
      field(form,'官方机器人 AppID','appId','text',c.appId || '').required = true;
      field(form,c.hasSecret ? 'AppSecret（留空保留）' : 'AppSecret','appSecret','password').required = !c.hasSecret;
      field(form,'使用沙箱环境','sandbox','checkbox',c.sandbox);
      field(form,'授权私聊 OpenID','privateIds','textarea').placeholder = '用换行、逗号或空格分隔';
      form.append(node('small','',`请填写此机器人应用下的用户 OpenID，不能填写 QQ 号或其他应用的 OpenID。可填写 1–32 个。${c.privateCount ? `已授权 ${c.privateCount} 个，留空保留。` : '请先添加获授权的私聊对象。'}`));
      field(form,'主动分享对象 OpenID','shareTarget').placeholder = '留空关闭主动分享';
      form.append(node('small','','仅限上面的授权私聊对象，连接后还需单独允许自主分享。'));
    } else {
      field(form,'允许宿主记住登录状态','remember','checkbox',c.remember);
      field(form,'允许角色自主浏览推荐标题','browse','checkbox',c.browse);
      form.append(node('small','','保存后连接并扫码。仅授权以上用途，不能代你评论、投稿或发私信。'));
    }
    const save = node('button','primary','保存配置'); save.id = 'save-connection';
    form.append(node('div','inline actions',button('取消编辑',() => form.remove()),save));
    form.onsubmit = event => {
      event.preventDefault();
      if (stale(draft)) return channelError('配置版本已变化，请重新打开编辑并核对当前设置。');
      const auth = credentials();
      if (!auth) return;
      const fields = {id:selected,channel,remove:false,...auth};
      if (qq) {
        const privateIds = $('privateIds').value.split(/[\s,，;；、]+/u).filter(Boolean);
        if (privateIds.length > 32 || (!privateIds.length && !c.privateCount)) return channelError('请填写 1–32 个授权私聊 OpenID。');
        Object.assign(fields,{appId:$('appId').value.trim(),appSecret:$('appSecret').value,sandbox:$('sandbox').checked,privateIds,shareTarget:$('shareTarget').value.trim()});
      } else Object.assign(fields,{remember:$('remember').checked,browse:$('browse').checked});
      write('connection',fields,draft, () => { form.remove(); channelError(''); toast('平台配置已保存'); });
    };
    box.append(form);
    form.scrollIntoView({block:'nearest'});
  }
  function channelView(channel,c) {
    const qq = channel === 'qq', title = qq ? 'QQ 私聊' : 'Bilibili';
    const status = c?.status?.toLowerCase() || 'disconnected';
    const configured = c?.configured ?? c?.available;
    const stageLabel = !configured ? '未添加' : status === 'pending' ? '等待扫码' : label(status);
    const box = node('div','record platform',node('div','row',node('strong','',title),node('span','pill',stageLabel)));
    box.dataset.channel = channel;
    const stage = c?.connected ? 3 : configured ? 2 : 1;
    const steps = node('div','platform-steps');
    for (const [index,step] of ['配置',qq ? '连接' : '扫码','启用'].entries()) {
      const part = node('span',index < stage ? 'reached' : '',step);
      if (index+1 === stage) part.setAttribute('aria-current','step');
      steps.append(part);
    }
    box.append(steps);
    box.append(node('p','',qq ? '仅支持 QQ 官方机器人，按授权名单接收和回复私聊。' : '扫码连接哔哩哔哩账号，可单独授权浏览推荐标题。'));
    if (!c?.available && (!c?.configurable || configured)) box.append(node('p','','官方连接能力不可用，暂不能绑定或外发。'));
    if (c?.issue) box.append(node('p','warning',c.issue));
    if (c?.configurable === false) box.append(node('small','','当前宿主未开放配置权限。'));
    const actions = node('div','inline');
    const destination = c?.destination?.kind === 'private' ? `宿主限定的私聊 · ${c.destination.tag}` : '';
    const sharing = c?.sharing && (!c.destination || c.destination.kind === 'private');
    function action(action,titleText) {
      actions.append(button(titleText, () => {
        if (!credentials()) return;
        const remove = action === 'remove';
        const fields = remove ? {id:selected,channel,remove:true} : {personaId:selected,channel,action};
        openSheet('confirm',`${title} · ${titleText}`,{owner:selected,fields});
        const detail = remove ? '将移除这位角色的平台配置。' : action === 'allow' ? `仅授权向${destination}自主分享，用户不能代发。` : qq ? '平台绑定与分享授权分别管理，检测不会发送消息。' : '检测不会浏览或发布。';
        text('question',`确认对 ${personLabel(current())} 执行「${titleText}」？${detail}`);
      },'outline'));
    }
    if (configured) {
      if (qq) {
        if (c.appId) box.append(node('small','',`AppID ${c.appId} · ${c.sandbox ? '沙箱' : '正式'} · ${c.privateCount ?? 0} 个授权对象`));
        if (c.connected) box.append(node('small','',destination || '未配置可授权的分享对象。'),node('small','',`自主分享${sharing ? '已允许' : '未允许'}`));
      } else {
        box.append(node('small','',`${c.remember ? '记住登录' : '仅本次运行'} · ${c.browse ? '允许浏览推荐标题' : '未授权浏览'}`));
        if (status === 'pending' || status === 'checking') {
          const qr = node('div'); qr.id = 'qr-view'; box.append(qr);
          if (status === 'pending' && (state.channelAdmin || !c.qr)) {
            const trigger = button('查看登录二维码',showQR,'outline');
            trigger.id = 'show-qr'; trigger.hidden = Boolean(login);
            actions.append(trigger);
          }
        }
      }
      if (status === 'pending' || (c.connected && status === 'connected')) action('check','检测连接');
      if (qq && c.connected && status === 'connected' && (sharing || destination)) action(sharing ? 'deny' : 'allow',sharing ? '撤销分享' : '允许自主分享');
      if (['connecting','pending','checking','needs_attention'].includes(status)) action('cancel','取消连接');
      if (!c.connected && c.available && status === 'disconnected') action('connect','连接');
      if (status === 'expired') box.append(node('p','warning','绑定已过期，请先解除绑定再重新连接。'));
      if (c.connected || ['expired','needs_attention'].includes(status)) action('disconnect','解除绑定');
    }
    if (c?.configurable) {
      if (!c.connected && (!configured || status === 'disconnected')) {
        actions.append(button(configured ? '编辑配置' : '添加平台',() => editConnection(channel,c,box),configured ? 'outline' : 'primary'));
        if (configured) action('remove','移除配置');
      } else box.append(node('small','','请先取消连接或解除绑定，再编辑或移除配置。'));
    }
    box.append(actions);
    for (const d of c?.deliveries || []) box.append(node('small','',`${stamp(d.at)} · ${label(d.status)}`));
    if (qq) {
      const group = node('button','qq-group','QQ 群聊');
      group.type = 'button'; group.disabled = true;
      const note = node('small','','暂未开放'); note.id = 'qq-group-note';
      group.setAttribute('aria-describedby',note.id);
      box.append(node('div','inline',group,note));
    }
    return box;
  }
  submit('confirm', async () => {
    const auth = credentials();
    if (!auth) return closeSheet();
    const fields = modal.fields;
    let success = false;
    await write(fields.remove ? 'connection' : 'channel',{...fields,...auth},modal, () => {
      success = true; closeSheet(); toast('已提交，请查看渠道状态。');
    });
    if (!signal.aborted && success && fields.channel === 'bilibili' && fields.action === 'connect' && activePanel('channels')) {
      if (isPending()) showQR();
      else if (loginStatus() === 'connecting') channelScope.awaitingCode = true;
    }
  });
  navigate('chat');
}
