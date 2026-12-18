'use strict';

const byId = id => document.getElementById(id);
const setText = (id, text = '') => { byId(id).textContent = text; };
const isText = value => typeof value === 'string';
const isTime = value => Number.isFinite(value) && value >= 0;
const isMoney = value => Number.isFinite(value) && value >= 0;
const listOf = (value, check) => Array.isArray(value) && value.every(check);
const outcomes = new Set(['queued','running','completed','silent','BUDGET_DENIED','CAPABILITY_UNAVAILABLE','NEEDS_ATTENTION','failed','EXPIRED','STALE_VERSION']);
const pendingOutcomes = new Set(['queued','running']);
const labels = {
  low:'低档', high:'高档', max:'最高', moderate:'中等', sleep:'睡眠',rest:'休息',due:'已到期',expired:'已过期',read:'阅读', reading:'阅读', read_book:'阅读',
  queued:'已收件', running:'正在回应', completed:'已完成', silent:'已读，未回复',
  BUDGET_DENIED:'预算受限', CAPABILITY_UNAVAILABLE:'能力暂不可用', NEEDS_ATTENTION:'需要留意',
  failed:'处理失败', EXPIRED:'已过期', STALE_VERSION:'状态已变化', active:'进行中', paused:'已暂停',
  scheduled:'已排期', planned:'已计划', pending:'待开始', blocked:'受阻', cancelled:'已取消', canceled:'已取消', done:'已完成',
};
const label = value => Object.hasOwn(labels, value) ? labels[value] : value;

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}
function renderList(id, items, empty, makeRow) {
  const rows = items.map(makeRow);
  byId(id).replaceChildren(...(rows.length ? rows : [element('li', 'empty', empty)]));
}
function validSnapshot(data) {
  if (data?.mode !== 'solo' || typeof data.started !== 'boolean' || typeof data.available !== 'boolean' ||
      !Number.isSafeInteger(data.version) || data.version < 0 || !['low','high','max'].includes(data.settings?.thinking) ||
      typeof data.settings.autonomy !== 'boolean' || typeof data.settings.enabled !== 'boolean') return false;
  if (!data.started) return true;
  const {persona, scene, body, activity, plans, memories, messages, usage, lastDecision} = data;
  return isTime(data.time) && (isText(data.watermark) || Number.isSafeInteger(data.watermark)) &&
    isText(persona?.name) && isText(persona.profile) && isText(scene?.place) &&
    listOf(scene.items, isText) && listOf(scene.inventory, isText) && listOf(scene.neighbors, isText) &&
    isText(body?.hunger) && isText(body.thirst) && isText(body.fatigue) &&
    (activity === null || (isText(activity?.action) && isText(activity.status) && Number.isFinite(activity.progress) &&
      Number.isFinite(activity.total) && (activity.text == null || isText(activity.text)))) &&
    listOf(plans, p => isText(p?.goal) && isTime(p.startAt) && isTime(p.endAt) && isText(p.state) &&
      Number.isSafeInteger(p.revision) && isText(p.itemId)) &&
    listOf(memories, m => isText(m?.eventId) && isTime(m.at) && isText(m.text)) &&
    listOf(messages, m => isText(m?.id) && isText(m.text) && isTime(m.at) && outcomes.has(m.outcome) &&
      (m.reply == null || isText(m.reply))) &&
    Number.isSafeInteger(usage?.attempts) && usage.attempts >= 0 && isMoney(usage.spent) && isMoney(usage.reserved) && Number.isSafeInteger(usage.unknown) && usage.unknown >= 0 &&
    (lastDecision === null || (isTime(lastDecision?.at) && outcomes.has(lastDecision.outcome)));
}
function timeText(seconds, withDate = false) {
  return new Intl.DateTimeFormat('zh-CN', {month:withDate?'short':undefined, day:withDate?'numeric':undefined,
    hour:'2-digit', minute:'2-digit', second:withDate?undefined:'2-digit', hour12:false}).format(new Date(seconds * 1000));
}
function dollars(value) { return `$${value.toFixed(value ? 6 : 2)}`; }
function requestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
}

let snapshot = null;
let pair = '';
let busy = false;
let stale = false;
let settingsDirty = false;
let settingsBaseVersion = null;
let settingsConflict = false;
let currentOperation = null;
let offline = false;
let pollTimer = 0;
let activeRequest = null;

const settings = byId('settings');
const draft = byId('draft');
function placeSettings(started) {
  const target = byId(started ? 'workbench-settings' : 'invitation-settings');
  if (settings.parentElement !== target) target.append(settings);
  byId('enabled-row').hidden = !started;
}
function syncSettings(data) {
  byId('thinking').value = data.settings.thinking;
  byId('autonomy').checked = data.settings.autonomy;
  byId('enabled').checked = data.settings.enabled;
  settingsDirty = false;
  settingsBaseVersion = null;
  settingsConflict = false;
  byId('settings-conflict').hidden = true;
}
function updateControls(operation = null) {
  const authenticated = Boolean(pair);
  byId('refresh').disabled = busy || !authenticated;
  byId('start').disabled = busy || stale || !authenticated || snapshot?.started !== false;
  byId('save-settings').hidden = !snapshot?.started;
  byId('save-settings').disabled = busy || stale || settingsConflict || !authenticated || !snapshot || !settingsDirty;
  const editingLocked = (busy && currentOperation !== 'state') || stale || !snapshot;
  for (const control of settings.elements) if (!['save-settings','settings-rebase'].includes(control.id)) control.disabled = editingLocked;
  byId('settings-rebase').disabled = busy || stale || !snapshot || !settingsConflict;
  const sendable = !busy && !offline && !stale && !snapshot?.usage?.unknown && authenticated && snapshot?.started && snapshot.available && snapshot.settings.enabled && draft.value.trim().length > 0;
  draft.disabled = !authenticated || !snapshot?.started || !snapshot.available || !snapshot.settings.enabled;
  byId('send').disabled = !sendable;
  setText('start-label', currentOperation === 'start' ? '正在创建…' : '开始相遇');
  byId('pair-submit').disabled = busy;
  byId('pair-submit').textContent = busy ? '正在连接…' : '连接';
}
function showError(message, keepView = true) {
  setText('error', `${keepView && snapshot?.started ? '下方保留上次读取的状态。' : ''}${message}`);
  byId('error').hidden = false;
}
function clearError() { byId('error').hidden = true; }
function openPair(message = '') {
  clearError();
  pair = '';
  snapshot = null;
  stale = false;
  clearTimeout(pollTimer);
  renderSnapshot(null);
  setText('pair-error', message);
  byId('pair-error').hidden = !message;
  const dialog = byId('pair-dialog');
  if (!dialog.open) dialog.showModal();
  requestAnimationFrame(() => byId('pair-code').focus());
}
function failureMessage(status, writing, error) {
  if (status === 409 || status === 412) return '状态已在别处变化。请刷新核对，你的消息草稿仍在。';
  if (status === 429) return '请求过于频繁，请稍后手动刷新。';
  if (status === 400 || status === 422) return '请求未被接受，请核对内容后再试。';
  if (status === 503) return '宿主暂时不可用，请稍后手动刷新。';
  const reason = error?.name === 'AbortError' ? '等待服务响应超时' : !status ? '无法连接服务' :
    status >= 400 ? `服务返回 HTTP ${status}` : '服务返回了无法识别的状态';
  return `${reason}。${writing ? '操作结果未知，请刷新核对，不要重复提交。' : '请手动刷新重试。'}`;
}

function renderActivity(activity) {
  setText('action', activity ? label(activity.action) : '暂无活动');
  byId('activity-status').hidden = !activity;
  setText('activity-status', activity ? label(activity.status) : '');
  setText('excerpt', activity?.text ?? '');
  const valid = activity && activity.total > 0 && activity.progress >= 0 && activity.progress <= activity.total;
  byId('measure').hidden = !valid;
  if (valid) { byId('progress').max = activity.total; byId('progress').value = activity.progress; }
  setText('amount', valid ? `${activity.progress} / ${activity.total}` : '');
}
function renderMessages(messages) {
  const wasNearBottom = byId('messages').scrollHeight - byId('messages').scrollTop - byId('messages').clientHeight < 80;
  renderList('messages', messages, '还没有消息。向她打声招呼吧。', message => {
    const group = element('li', 'message-group');
    const mine = element('article', 'bubble mine');
    mine.append(element('p', '', message.text), element('time', '', timeText(message.at)));
    const state = element('span', `message-state outcome-${message.outcome}`, label(message.outcome));
    mine.append(state);
    group.append(mine);
    if (message.reply) {
      const reply = element('article', 'bubble theirs');
      reply.append(element('p', '', message.reply));
      group.append(reply);
    } else if (message.outcome === 'silent') {
      group.append(element('p', 'silent-note', '她读过了，这次没有回复。'));
    }
    return group;
  });
  if (wasNearBottom) requestAnimationFrame(() => { byId('messages').scrollTop = byId('messages').scrollHeight; });
}
function renderSnapshot(data) {
  if (!data) {
    for (const id of ['name','profile','place','hunger','thirst','fatigue','items','inventory','neighbors','messages','plans','memories','attempts','spent','reserved','unknown','last-decision','availability','updated']) byId(id).replaceChildren();
    renderActivity(null);
  }
  const started = Boolean(data?.started);
  byId('invitation').hidden = !data || started;
  byId('workbench').hidden = !started;
  if (!data) { updateControls(); return; }
  placeSettings(started);
  if (!settingsDirty) syncSettings(data);
  byId('settings-conflict').hidden = !settingsConflict;
  if (!started) { updateControls(); return; }
  setText('name', data.persona.name); setText('profile', data.persona.profile); setText('place', data.scene.place);
  for (const need of ['hunger','thirst','fatigue']) setText(need, label(data.body[need]));
  renderList('items', data.scene.items, '暂无', x => element('li', '', x));
  renderList('inventory', data.scene.inventory, '空空的', x => element('li', '', x));
  renderList('neighbors', data.scene.neighbors, '暂无通路', x => element('li', '', x));
  renderActivity(data.activity);
  renderList('plans', data.plans, '暂未安排日程', plan => {
    const row = element('li'); const head = element('div', 'row');
    head.append(element('span', 'stamp', `${timeText(plan.startAt, true)} – ${timeText(plan.endAt)}`), element('span', 'badge', label(plan.state)));
    row.append(head, element('p', '', plan.goal)); return row;
  });
  renderList('memories', data.memories, '暂无客观经历', memory => {
    const row = element('li'); row.append(element('span', 'stamp', timeText(memory.at, true)), element('p', '', memory.text)); return row;
  });
  renderMessages(data.messages);
  setText('attempts', String(data.usage.attempts)); setText('spent', dollars(data.usage.spent));
  setText('reserved', dollars(data.usage.reserved)); setText('unknown', String(data.usage.unknown));
  setText('last-decision', data.lastDecision ? `上次自主机会 · ${timeText(data.lastDecision.at, true)} · ${label(data.lastDecision.outcome)}` : '尚无自主决策记录。');
  setText('availability', data.available ? (data.settings.enabled ? '生活中' : '已暂停') : '宿主未就绪');
  byId('availability').className = `status-pill ${data.available && data.settings.enabled ? 'online' : ''}`;
  setText('updated', `${timeText(data.time, true)} · 水位 ${data.watermark}`);
  byId('host-warning').hidden = data.available && !data.usage.unknown;
  setText('host-warning',data.usage.unknown ? '上次模型请求的用量尚未确认。已冻结预留并暂停新请求，请核对供应方账单。' :
    '请检查 Penguin 的 DeepSeek V4 Flash 配置并重新加载工坊。已保存的生活记录仍可查看。');
  updateControls();
}
function schedulePoll() {
  clearTimeout(pollTimer);
  if (!snapshot?.started || !pair || document.hidden || stale) return;
  const urgent = snapshot.messages.some(message => pendingOutcomes.has(message.outcome));
  pollTimer = setTimeout(() => request('state', null, {quiet:true}), urgent ? 1200 : 10000);
}
async function request(operation, body = null, {quiet = false} = {}) {
  const writing = operation !== 'state';
  if (busy || (!pair && writing) || (writing && (stale || !snapshot))) return false;
  clearTimeout(pollTimer);
  busy = true;
  currentOperation = operation;
  updateControls(operation);
  if (!quiet) clearError();
  const controller = new AbortController(); activeRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    const options = {method: writing ? 'POST' : 'GET', cache:'no-store', mode:'same-origin', redirect:'error', signal:controller.signal,
      headers:pair ? {'x-ema-pair':pair} : {}};
    if (writing) { options.headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(body); }
    response = await fetch(`../api/${operation}`, options);
    if (response.status === 401 || response.status === 403) {
      openPair(response.status === 403 ? '配对码不正确或已经失效，请重新输入。' : '请输入本机配对码后继续。');
      return false;
    }
    if (!response.ok) throw new Error('HTTP');
    const data = await response.json();
    if (!validSnapshot(data) || (snapshot && data.version < snapshot.version)) throw new Error('INVALID_STATE');
    if (['settings','start'].includes(operation)) {
      settingsDirty = false; settingsBaseVersion = null; settingsConflict = false;
    } else if (settingsDirty && data.version !== settingsBaseVersion) {
      settingsConflict = true;
    }
    snapshot = data; stale = false; renderSnapshot(data);
    if (offline) { offline = false; clearError(); }
    if (operation === 'message' && draft.value.trim()===body.text) { draft.value = ''; updateDraft(); }
    setText('notice', operation === 'message' ? '消息已收件，正在后台处理' : operation === 'settings' ? '设置已保存' : operation === 'start' ? '新朋友已经开始生活' : '状态已刷新');
    if (operation === 'start') byId('name').focus({preventScroll:true});
    return true;
  } catch (error) {
    if (quiet && !writing) {
      if (!document.hidden) {
        offline = true;
        showError('自动更新已中断，当前显示上次状态。请检查连接或手动刷新。');
        if (snapshot?.started) { setText('availability', '连接中断'); byId('availability').className = 'status-pill'; }
      }
      return false;
    }
    stale = true;
    showError(failureMessage(response?.status, writing, error));
    return false;
  } finally {
    clearTimeout(timeout); if (activeRequest === controller) activeRequest = null;
    busy = false; currentOperation = null; updateControls(); schedulePoll();
  }
}

const tabs = [...document.querySelectorAll('[role="tab"]')];
function showTab(selected) {
  for (const tab of tabs) { const active = tab === selected; tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; byId(tab.getAttribute('aria-controls')).hidden = !active; }
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => showTab(tab));
  tab.addEventListener('keydown', event => {
    const next = {ArrowLeft:index-1, ArrowRight:index+1, Home:0, End:tabs.length-1}[event.key];
    if (typeof next !== 'number') return; event.preventDefault(); const target = tabs[(next + tabs.length) % tabs.length]; showTab(target); target.focus();
  });
});
function updateDraft() { setText('count', `${draft.value.length} / 500`); updateControls(); }
draft.addEventListener('input', updateDraft);
draft.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); byId('composer').requestSubmit(); } });
byId('composer').addEventListener('submit', event => {
  event.preventDefault(); const text = draft.value.trim(); if (!text || text.length > 500 || !snapshot?.available || !snapshot.settings.enabled || offline || snapshot.usage.unknown) return;
  request('message', {version:snapshot.version, requestId:requestId(), text});
});
settings.addEventListener('input', () => {
  if (!settingsDirty) settingsBaseVersion = snapshot?.version ?? null;
  settingsDirty = true; updateControls();
});
byId('settings-rebase').addEventListener('click', () => {
  settingsConflict = false; settingsBaseVersion = snapshot.version;
  byId('settings-conflict').hidden = true; updateControls();
  setText('notice', '已采用最新版本，请核对保留的修改后再保存');
});
settings.addEventListener('submit', event => {
  event.preventDefault(); if (!snapshot?.started || !settingsDirty || settingsConflict || snapshot.version!==settingsBaseVersion) return;
  request('settings', {version:snapshot.version, requestId:requestId(), thinking:byId('thinking').value,
    autonomy:byId('autonomy').checked, enabled:snapshot.started ? byId('enabled').checked : snapshot.settings.enabled});
});
byId('start').addEventListener('click', () => request('start', {version:snapshot.version, requestId:requestId(),
  thinking:byId('thinking').value, autonomy:byId('autonomy').checked, enabled:true}));
byId('refresh').addEventListener('click', () => request('state'));
byId('pair-form').addEventListener('submit', async event => {
  event.preventDefault(); const candidate = byId('pair-code').value.trim(); if (!candidate) return;
  pair = candidate; byId('pair-code').value = '';
  const ok = await request('state'); if (ok) byId('pair-dialog').close();
});
byId('pair-dialog').addEventListener('cancel', event => event.preventDefault());
document.addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(pollTimer); activeRequest?.abort(); } else if (pair && snapshot) request('state', null, {quiet:true}); });

request('state');
