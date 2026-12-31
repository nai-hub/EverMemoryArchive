// The workshop owns only the current page's view and drafts. All facts come from I11.
const APP_VERSION = '0.6.21';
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
function timeOfDayLabel(seconds) {
  if (!Number.isFinite(seconds)) return '未知时段';
  const h = new Date(seconds * 1000).getHours();
  if (h >= 5 && h <= 8) return '清晨';
  if (h >= 9 && h <= 11) return '上午';
  if (h >= 12 && h <= 13) return '中午';
  if (h >= 14 && h <= 17) return '下午';
  if (h >= 18 && h <= 19) return '傍晚';
  if (h >= 20) return '夜晚';
  return '深夜';
}
const phaseLabels = { dawn:'清晨', day:'白昼', dusk:'傍晚', night:'夜晚' };
const weatherLabels = { clear:'晴朗', cloudy:'多云', rain:'降雨中', post_rain:'雨后初晴' };
const plantStages = { seedling:'幼苗期', growing:'生长期', lush:'茂盛期', harvestable:'可采收' };
const dollars = n => Number.isFinite(n) ? `$${n.toFixed(6)}` : '金额暂未提供';
const labels = {
  running:'处理中', no_proposal:'本次未回复', cancelling:'正在取消',disconnecting:'正在解绑',scheduled:'已安排',budget_denied:'未完成',stale_version:'权限或设置已变化',capability_unavailable:'暂不可用',
  place:'地点', facility:'公共设施', house:'住宅', book:'书籍', food:'食物', water:'饮水', ingredient:'烹饪食材', item:'物品',
  panel:'开合装置', storage:'收纳容器', vessel:'盛水容器', solid:'物品',
  seat:'座位设施', planter:'植物盆栽', bed:'床铺', lamp:'灯具', desk:'书桌', cookware:'厨具', cookware_pan:'炒锅 / 煎烤灶台', cookware_pot:'水锅 / 煮茶壶', shelf:'书架', noteboard:'留言板', bulletin:'世界公告栏',
  reserved:'已预留', settled:'已结算', unknown:'待核对', accepted:'已受理', confirmed:'已确认', sleep:'睡眠', rest:'休息', metered:'已计量', expired:'已过期', checking:'检测中', needs_attention:'需人工核对', delivery_unknown:'投递结果未知', sending:'发送中', coalesced:'已合并',
  delivered:'已送达', refused:'已拒绝', rejected:'已拒绝', failed:'失败', pending:'待处理', queued:'已排队',
  sent:'已发送', received:'已接收', silent:'本次未回复', replied:'已回复', posted:'已发布', published:'已发布',
  connected:'已连接', disconnected:'未连接', connecting:'连接中', cancelled:'已取消', canceled:'已取消',
  planned:'已排入', active:'进行中', completed:'已完成', blocked:'受阻', wish:'公开心愿', intention:'活跃意愿',
  reading:'阅读', read:'阅读',
  sleeping:'睡眠', resting:'休息', moving:'移动', released:'已释放', unavailable:'不可用', low:'低', high:'高', max:'最高',
};
function label(v) { const key = String(v).toLowerCase(); return Object.hasOwn(labels, key) ? labels[key] : String(v ?? '暂无记录'); }
const activities = {
  read:'阅读中', reading:'阅读中', rest:'休息中', resting:'休息中', sleep:'睡眠中', sleeping:'睡眠中',
  focus:'持续观察', moving:'移动中', preparing:'准备入睡', joint_activity:'共同活动',
};
function activityText(actor) {
  const title = actor?.activityLabel;
  if (typeof title === 'string' && title.trim()) return title.trim();
  const type = actor?.activity;
  if (!type) return '暂无可见活动';
  return Object.hasOwn(activities,type) ? activities[type] : '活动中';
}
function actorActivityDetail(actor) {
  const base = activityText(actor);
  const using = typeof actor?.using === 'string' && actor.using.trim() ? actor.using.trim() : '';
  if (!using) return base;
  if (!actor?.activity && !(typeof actor?.activityLabel === 'string' && actor.activityLabel.trim())) {
    return `正在使用：${using}`;
  }
  return `${base} · ${using}`;
}
function activityProgress(a) {
  // Only the kernel settles elapsed seconds. A due time is not a completion.
  if (a.activity !== 'focus' || a.stage !== 'focusing') return '';
  const {progress,total,startedAt,expectedEndAt} = a;
  const parts = [];
  if (Number.isSafeInteger(progress) && Number.isSafeInteger(total) && progress >= 0 && progress < total)
    parts.push(`已记录 ${progress}/${total} 秒`);
  if (Number.isSafeInteger(startedAt) && Number.isSafeInteger(expectedEndAt) && expectedEndAt > startedAt)
    parts.push(`${stamp(startedAt)} 开始`, `预计 ${stamp(expectedEndAt)} 结束`);
  return parts.join(' · ');
}
const replies = {
  waiting:'等待处理', processing:'正在处理', delivered:'回复已送达', declined:'对方选择不回复', silent:'本次未回复',
  failed:'回复失败', unavailable:'回复暂不可用', unknown:'回复结果未知', limited:'回复受限', expired:'回复机会已过期',
};
const replyDiag = {
  rate_limited:'模型请求限流 · 请稍后重试',
  invalid_request:'模型参数或工具格式被拒 · 请检查兼容配置',
  auth_error:'模型鉴权失败 · 请检查密钥配置',
  expired:'模型响应超时 · 请稍后重试',
  protocol:'模型返回格式异常',
  meter:'模型输出超出预算上限',
  unavailable:'所选模型暂不可用',
  transport:'模型网络通信失败',
};
const actionResults = {committed:'行动已生效', accepted:'行动已受理', rejected:'行动请求被拒绝', unknown:'行动结果未知'};
function messageFeedback(m) {
  if (m.sender !== null || m.external || m.room === 'public') return;
  const f = m.feedback;
  if (!f || typeof f.read !== 'boolean') return;
  const reply = Object.hasOwn(replies,f.reply) ? f.reply : 'unknown';
  const caution = ['failed','unavailable','unknown','limited','expired'].includes(reply);
  const actions = Array.isArray(f.actions) ? f.actions : [];
  if (!caution && !actions.length) return;
  const result = node('div','feedback');
  if (caution) {
    const diagText = reply === 'unknown' && typeof f.diagCode === 'string' && Object.hasOwn(replyDiag, f.diagCode)
      ? replyDiag[f.diagCode] : replies[reply];
    result.append(node('div','caution',diagText));
  }
  for (const action of actions) {
    const status = Object.hasOwn(actionResults,action?.status) ? action.status : 'unknown';
    const detail = typeof action?.label === 'string' && action.label.trim();
    result.append(node('div','action-state' + (['rejected','unknown'].includes(status) ? ' caution' : ''),detail || actionResults[status]));
  }
  return result;
}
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
// I11 returns complete snapshots, not event deltas. A seq jump alone is not a gap.
function checkSnapshot(data, previous) {
  if (!snapshot(data)) throw Error('snapshot');
  const mark = data.world.watermark, before = previous?.world.watermark;
  const empty = !data.people.length && !data.world.places.length;
  if (data.version < previous?.version || (!empty || mark) && (
    mark?.complete !== true || mark.version !== data.version || mark.tick !== data.world.tick ||
    ['seq','tick','generatedAt'].some(key => !Number.isSafeInteger(mark[key]) || mark[key] < 0 || mark[key] < before?.[key]))) {
    throw Error('stale-view');
  }
}
function failure(error) {
  if (error.message === 'stale-view') return '小镇视图已陈旧或不完整，请刷新后再试。';
  if (error.status === 422 && error.code === 'CHANNEL_PASSWORD') return '渠道管理密码错误，请重新输入。';
  if (/ADMIN|PASSWORD/.test(error.code)) return '渠道管理密码未通过验证，请检查密码和首次设置状态。';
  if (/CHANNEL|CONNECTION|OPENID|SECRET/.test(error.code)) return '渠道操作未完成，请核对平台配置、授权范围和绑定状态。';
  if (error.code === 'CONTAINER_FULL') return '目标容器已满，请换其他容器或直接放在地点中';
  if (error.conflict) return '内容已变化，请核对最新状态和草稿后重新确认。';
  if (error.status === 429) return '请求频繁，请稍后再试。';
  if (/BUDGET|LIMIT|QUOTA/.test(error.code)) return '请求未完成，请稍后再试。';
  if (/UNAVAILABLE|CAPABILITY/.test(error.code)) return '宿主暂未提供这项能力。';
  if (/EXISTS|DUPLICATE/.test(error.code)) return '标识或名称已使用，请核对后更换。';
  if (/TRAIN/.test(error.code)) return '训练草稿无效或已变化，请重新训练或取消训练。';
  if (error.status >= 400 && error.status < 500 || error.code) return '请求未被接受，请检查内容、权限和当前状态。';
  return '未能取得有效响应，请检查宿主连接。';
}

// I11: this tab keeps only an expiring lookup key, never a replayable command.
const worldHeaders = new WeakMap();
const pendingInTab = new Set();
function receiptKey(signal) {
  const id = worldHeaders.get(signal)?.['x-ema-world'];
  return 'ema.town.world-receipt.v1' + (id ? '.' + id : '');
}
const recoveryTTL = 24 * 60 * 60 * 1000;
const hex64 = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
function currentRecovery(pending, state) {
  const age = Date.now() - pending.timestamp;
  return hex64(pending.scope) && pending.scope === state.recoveryScope && pending.version <= state.version &&
    Number.isSafeInteger(pending.timestamp) && age >= 0 && age < recoveryTTL;
}
function removeRecovery(signal) {
  const key = receiptKey(signal);
  pendingInTab.delete(key);
  try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
}
function restoreRecovery(state, signal) {
  try {
    const key = receiptKey(signal);
    const raw = sessionStorage.getItem(key);
    if (raw === null) return;
    // A newly opened tab may inherit a copy of its opener's sessionStorage.
    const navigation = performance.getEntriesByType('navigation')[0]?.type;
    if (raw.length <= 512 && (pendingInTab.has(key) || ['reload','back_forward'].includes(navigation))) {
      const saved = JSON.parse(raw);
      if (saved && Object.keys(saved).length === 6 && ['build','restock','book','connect','place-sight','bulletin','remove-entity'].includes(saved.kind) &&
          typeof saved.requestId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(saved.requestId) &&
          hex64(saved.digest) && Number.isSafeInteger(saved.version) && saved.version >= 0 && currentRecovery(saved,state)) return saved;
    }
  } catch { /* Corrupt or inaccessible data must never start a lookup. */ }
  removeRecovery(signal);
}
function saveRecovery(kind, {requestId,version}, digest, scope, signal) {
  const pending = {kind,requestId,digest,version,timestamp:Date.now(),scope};
  const raw = JSON.stringify(pending);
  try {
    const key = receiptKey(signal);
    sessionStorage.setItem(key,raw);
    if (sessionStorage.getItem(key) === raw) {
      pendingInTab.add(key);
      return pending;
    }
  } catch { /* Fail before dispatch if this tab cannot retain the key. */ }
  removeRecovery(signal);
}

let lifetime;
let openingGame, isleStyle;

function loadIsleStyle() {
  return isleStyle ??= new Promise((resolve,reject) => {
    const link = document.createElement('link');
    link.id = 'isle-sheet';
    link.rel = 'stylesheet';
    link.href = new URL('./town-isle.css',import.meta.url).href;
    link.onload = () => resolve();
    link.onerror = () => { link.remove(); isleStyle = undefined; reject(Error('STYLE_UNAVAILABLE')); };
    document.head.append(link);
  });
}

function gameButton(game, slot, signal, world, chat) {
  const isle = game === 'isle';
  const title = isle ? '潮见岛 3D' : '海港漫游';
  const trigger = button(title, launch);
  trigger.dataset[game] = slot;
  trigger.setAttribute('aria-haspopup','dialog');
  trigger.prepend(icon(game));
  const ready = () => !signal.aborted && trigger.getClientRects().length &&
    !$('app').inert && !document.querySelector('dialog[open]');
  function returnTo() { if (!signal.aborted) trigger.focus({preventScroll:true}); }
  async function launch() {
    if (openingGame === signal || !ready()) return;
    openingGame = signal;
    trigger.setAttribute('aria-busy','true');
    $('game-error')?.remove();
    try {
      if (isle) {
        // Never forward a managed world, its headers or private chat into an island.
        const [{openIsle}] = await Promise.all([import('./town-isle.js'), loadIsleStyle()]);
        if (ready()) await openIsle({signal,returnTo,standalone:false,modelReady:true});
      } else {
        const {openHarbor} = await import('./town-harbor.js');
        if (ready()) await openHarbor({signal,returnTo,world:world && {...world,headers:{...worldHeaders.get(signal)}},chat});
      }
    } catch {
      if (signal.aborted) return;
      const error = node('p','warning',`暂时无法打开「${title}」，请刷新后重试。仍可继续使用工坊。`);
      error.id = 'game-error';
      error.role = 'alert';
      (trigger.closest('.landscape') || trigger.closest('.game-pair') || trigger).after(error);
    } finally {
      trigger.removeAttribute('aria-busy');
      if (openingGame === signal) openingGame = undefined;
    }
  }
  return trigger;
}

function gameButtons(slot, signal, world = null, chat) {
  return [gameButton('isle',slot,signal),gameButton('harbor',slot,signal,world,chat)];
}

function leave() {
  lifetime?.abort();
  lifetime = undefined;
  $('app').replaceChildren();
  for (const key of ['view','hasRoom','threadOpen']) delete $('app').dataset[key];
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
async function request(signal, path, body, cancel = signal) {
  const response = await fetch(`../api/town/${path}`, {
    method:body ? 'POST' : 'GET', headers:{...(body ? {'content-type':'application/json'} : {}), ...worldHeaders.get(signal)},
    body:body && JSON.stringify(body), cache:'no-store', redirect:'error', credentials:'same-origin',
    signal:AbortSignal.any([signal, cancel, AbortSignal.timeout(path === 'message' || path === 'world/ai-draft' ? 90000 : 20000)]),
  });
  signal.throwIfAborted();
  cancel.throwIfAborted();
  const status = response.status;
  if (status === 401 || (status === 403 && path !== 'world/history' && path !== 'growth' && path !== 'growth-edit' && path !== 'world/ai-draft')) {
    if (worldHeaders.has(signal)) removeRecovery(signal);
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
const modeName={normal:'正常',eco:'节能',paused:'暂停',archived:'已封存'};
const incompleteLedger = budget => budget.ledgerIssue === 'INCOMPLETE_LEDGER';
function budgetNotice(budget) {
  const {review,dayCap,remaining,denied} = budget;
  if (incompleteLedger(budget)) return {level:'blocked',message:'应用账目不完整，已暂停所有世界的新增付费调用。请核对档案与备份。'};
  const reasons = [];
  if (review) reasons.push('旧版细分限制待确认，已暂停新增付费调用。');
  if (dayCap === 0) reasons.push('应用每日上限为 0，已停止新增付费调用。');
  else if (remaining === 0) reasons.push('今日应用预算已用尽，已暂停新增付费调用。');
  else if (denied) reasons.push(`应用预算余额不足（剩余 ${dollars(remaining)}），无法支付本次请求。`);
  if (reasons.length) return {level:'blocked',message:reasons.join('')};
  // Compare in microdollars so a balance of exactly 10% is included.
  if (dayCap > 0 && remaining > 0 && Math.round(remaining * 1e6) * 10 <= Math.round(dayCap * 1e6)) {
    return {level:'low',message:`今日应用预算即将用尽，剩余 ${dollars(remaining)}。`};
  }
  return {level:'none',message:''};
}
function renderBudgetNotice(element, budget) {
  const {level,message} = budgetNotice(budget);
  if (element.dataset.level !== level) {
    element.dataset.level = level;
    element.role = level === 'blocked' ? 'alert' : 'status';
  }
  if (element.textContent !== message) element.textContent = message;
}
function budgetPanel(signal, budget) {
  const section = node('details','panel inset universe-budget');
  const summary = node('summary'), reason = node('p','budget-reason'), info = node('p'), status = node('p');
  const history = node('small');
  const input = Object.assign(node('input'), {type:'number',min:'0',step:'0.000001',required:true,id:'app-cap',placeholder:'尚未设置'});
  const form = node('form','stack');
  const save = node('button','primary','保存应用预算');
  const review = Object.assign(node('input'), {type:'checkbox',id:'app-review'});
  const acknowledgment = node('label','check warning',review,
    '我确认所有世界共用以上每日金额。旧版个人、用途和次数限制将停止生效，部分调用可能因此不再受原限制。');
  status.role = 'status';
  function update(next, keepForm = false) {
    budget = next;
    renderBudgetNotice(reason,budget);
    if (incompleteLedger(budget)) {
      summary.replaceChildren('应用设置 · 预算',reason);
      form.replaceWith(node('p','','账目核对完成前，暂不显示金额，也无法修改预算。'));
      return;
    }
    if (!keepForm) {
      input.value = budget.dayCap ?? '';
      acknowledgment.hidden = !budget.review;
      review.required = budget.review;
      review.checked = false;
      save.disabled = budget.review;
    }
    summary.replaceChildren(`应用设置 · 预算　${budget.remaining === null ? '未设上限' : `剩余 ${dollars(budget.remaining)}`}`,reason);
    const prior = budget.priorPending;
    history.textContent = prior?.count ? `往日有 ${prior.count} 笔待核对，预留合计 ${dollars(prior.amount)}，不占用今日额度。` : '';
    const pendingNote = budget.pending > 0 ? '这部分金额在结算或确认未发送前仍占用额度。' : '';
    info.textContent = `今日已结算 ${dollars(budget.spent)}，预留及待核对 ${dollars(budget.pending)}。${pendingNote}下次重置时间为 ${new Date(budget.resetAt).toLocaleString('zh-CN')}（本地时间）。`;
  }
  form.append(info,history,node('label','','EMA 每日总上限（美元）',input),
    node('small','','所有世界、角色和应用任务共享。填 0 停止新增付费调用。调低上限不清账，未设上限时已授权的调用可能持续收费。'),acknowledgment,save,status);
  review.onchange = () => { save.disabled = budget.review && !review.checked; };
  input.oninput = () => { status.textContent = ''; };
  form.onsubmit = async event => {
    event.preventDefault();
    if (incompleteLedger(budget) || save.disabled || (budget.review && !review.checked)) return;
    const command = {requestId:crypto.randomUUID(),version:budget.version,dayCap:input.valueAsNumber};
    if (budget.review) command.confirm = true;
    save.disabled = input.disabled = review.disabled = true;
    status.textContent = '';
    try {
      update(await request(signal,'app/budget',command));
      status.textContent = '应用预算已保存';
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = failure(error);
      if (error.conflict || error.status === 503) {
        try {
          const latest = await request(signal,'app/budget');
          if (incompleteLedger(latest)) update(latest);
          else if (error.conflict) {
            update(latest);
            status.textContent = '应用预算已变化，已载入最新金额，请核对后重新保存。';
          }
        } catch (readError) { status.textContent = failure(readError); }
      }
    } finally {
      input.disabled = review.disabled = false;
      save.disabled = budget.review && !review.checked;
    }
  };
  section.append(summary,form);
  update(budget);
  section.open = budget.review;
  async function refreshBudget() {
    const previous = budget;
    try {
      const latest = await request(signal,'app/budget');
      if (signal.aborted || previous!==budget) return;
      // Only refresh totals for the same settings. Preserve unsaved edits.
      if (latest.version===budget.version || incompleteLedger(latest)) update(latest,true);
    } catch { /* The next visit to the library reads the budget again. */ }
  }
  return {section,refreshBudget};
}
const cycleOptions = {solar_24h:'普通昼夜',perpetual_day:'永昼',perpetual_night:'永夜'};
const itemOptions = {item:'普通物品',material:'材料',water:'饮水',food:'食物',lamp:'灯（点亮）',bed:'床',workbench:'工作台'};
function diagnostic(issue) {
  if (typeof issue === 'string') return issue;
  return [issue.path,issue.message,issue.hint].filter(Boolean).join(' · ');
}
const advancedCycles = {...cycleOptions,custom_cycle:'自定义周期'};
const definitionKinds = {item:'普通物品',material:'材料',consumable:'消耗品',book:'书籍',fixture:'设施或工位'};
const seasideLimit = '海边小镇使用特殊规则，无法转换为可编辑或分享的模板。可直接使用预设开档。';
const archiveLimit = 16 * 1024 * 1024;
function readWorldFile(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
function draftFailure(path, e) {
  const code = e.code || '';
  if (code === 'UNSUPPORTED_TEMPLATE') return seasideLimit;
  if (path === 'world/ai-draft') {
    if (/(^|_)USED|ALREADY_ACCEPTED|DUPLICATE|REPLAY|CONFLICT/.test(code)) return '这次请求已使用，未再次生成。';
    if (/TIMEOUT|EXPIRED|UNKNOWN/.test(code) || e.name === 'TimeoutError') return '生成超时或结果未知，请先核对应用预算。';
    if (/BUDGET|QUOTA|LIMIT/.test(code)) return '应用预算或调用额度不足。';
    if (code === 'NEEDS_ATTENTION') return '调用或账目状态待核对，请先查看应用预算。';
    if (/UNAVAILABLE|DISABLED|AUTH|CONFIG|DENIED|FORBIDDEN/.test(code)) return 'AI 草案暂不可用，请检查模型配置与授权。';
    if (/INVALID|REFUS/.test(code)) return '模型未返回可用的世界设计。';
    return '未取得草案，请先核对调用结果和费用。';
  }
  if (path === 'world/import') return '导入失败，请检查分享包是否完整、内容和引用是否有效，解压前后均不得超过 16 MiB。';
  if (path === 'world/export') return '无法导出，请核对设计和贴图。仅支持无附加内容的静态 8 位 RGB 或 RGBA PNG。';
  return failure(e);
}
// A texture belongs only to the share archive. Never add it to a v1 pack or a creation command.
function shareDesign(signal, worldPack, asset) {
  const section = $('world-share-panel').content.firstElementChild.cloneNode(true);
  const status = section.querySelector('[role=status]'), buttons = section.querySelectorAll('[data-export]');
  const texture = worldPack.meta.theme && asset;
  if (texture) {
    const picker = Object.assign(node('input'),{type:'file',accept:'image/png',id:'world-texture'});
    const image = Object.assign(node('img'),{width:80,height:80,alt:'分享包主题贴图'});
    const remove = button('移除贴图',()=>{picker.value='';update('');},'outline');
    function update(value) {
      asset.value=value;
      image.hidden=remove.hidden=!value;
      if (value) image.src='data:image/png;base64,'+value;
      else image.removeAttribute('src');
      status.textContent='';
    }
    picker.onchange=async()=>{
      const file=picker.files[0];
      if (!file) return;
      update('');
      if (!file.size || file.size>2*1024*1024 || file.type!=='image/png') {
        picker.value='';status.textContent='请选择不超过 2 MiB 的静态 PNG。';return;
      }
      picker.disabled=true;
      for (const b of buttons) b.disabled=true;
      try {
        const header = new DataView(await file.slice(0,29).arrayBuffer());
        if (header.byteLength < 29 || header.getUint32(0)!==0x89504e47 || header.getUint32(4)!==0x0d0a1a0a ||
            header.getUint32(12)!==0x49484452 || ![16,20].every(i=>header.getUint32(i)>0 && header.getUint32(i)<=1024) ||
            header.getUint8(24)!==8 || ![2,6].includes(header.getUint8(25)) || header.getUint8(28)) {
          picker.value='';status.textContent='请选择最大 1024 × 1024 的非交错 8 位 RGB 或 RGBA PNG。';return;
        }
        const value=await readWorldFile(file);
        if (section.isConnected && !signal.aborted) update(value);
      } catch {status.textContent='读取贴图失败，请重新选择。';}
      finally {picker.disabled=false;for (const b of buttons) b.disabled=false;}
    };
    update(asset.value);
    section.querySelector('.inline').before(node('label','','可选主题贴图',picker),node('small','','静态 PNG，最大 1024 × 1024、2 MiB。仅随分享包保存，建档时保留主题设置。'),node('div','inline',image,remove));
  } else if (asset.value) status.textContent='主题已关闭，下载时将不含贴图。';
  for (const trigger of buttons) trigger.onclick = async () => {
    if (trigger.disabled) return;
    for (const b of buttons) b.disabled = true;
    const mode = trigger.dataset.export;
    status.textContent = '正在生成分享包…';
    try {
      const {archive} = await request(signal,'world/export',{mode,worldPack,...(texture?.value && {texture:texture.value})});
      if (!section.isConnected || signal.aborted) return;
      if (!archive || archive.length > 4 * Math.ceil(archiveLimit/3)) throw Error();
      const binary = atob(archive);
      if (!binary.length || binary.length > archiveLimit) throw Error();
      const bytes = new Uint8Array(binary.length);
      for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
      const link = Object.assign(node('a'),{href:url,download:`${worldPack.id}-${mode}.emaworld`});
      try {
        section.append(link);
        link.click();
        status.textContent = `已请求下载${mode==='rules'?'规则模板':'设计初态'}，请查看浏览器下载记录。`;
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url),30000);
      }
    } catch (e) { status.textContent = draftFailure('world/export',e); }
    finally { for (const b of buttons) b.disabled = false; }
  };
  return section;
}
function designNotes(pack, result) {
  const {meta,environment:env,catalog,ecology,entities=[]} = pack;
  const places = new Map(pack.places.map(site => [site.id,site.name]));
  const regions = new Map(pack.regions.map(region => [region.id,region.name]));
  const sights = new Map(pack.sights.map(s => [s.id,s.name]));
  const definitions = new Map(catalog.defs.map(d=>[d.defId,d]));
  const items = new Map(catalog.defs.map(d => {
    const type = d.template || d.consumable?.kind;
    const kind = type ? (type==='workbench'?'工作台':label(type)) : definitionKinds[d.kind];
    return [d.defId,`${d.name}（${kind}${d.consumable?` · ${d.consumable.total} 份`:''}）`];
  }));
  const books = catalog.defs.filter(d => d.pages);
  if (catalog.cookbook) books.push(catalog.cookbook);
  const placement = e => {
    const def = definitions.get(e.defId);
    return node('p','',`${e.name ? e.name+' · ' : ''}${items.get(e.defId)} → ${places.get(e.placeId)}`,
      def?.template==='lamp' ? (e.lit===false?' · 熄灭':' · 点亮') : '',e.capacity?` · 容量 ${e.capacity}`:'',
      catalog.protectedEntityIds?.includes(e.id)?' · 保护':'');
  };
  const weather = env.weatherKinds.map(w => `${w.kind==='rain' && w.label==='雨'?'可降雨':w.label}（权重 ${Object.hasOwn(ecology.weatherWeights,w.kind)?ecology.weatherWeights[w.kind]:0}）`);
  const notes = [node('p','paper',meta.loreSummary),
    node('small','',[meta.tagline,meta.theme && `主题 · ${meta.theme.surface} ${meta.theme.accent}`].filter(Boolean).join(' · ')),
    node('p','',`${advancedCycles[env.cycleMode]} · ${weather.join('、') || '晴朗'}${env.enabled?'':' · 环境演变关闭'}`)];
  if (env.cycleMode==='custom_cycle') notes.push(node('small','',`周期 ${env.cycleSeconds} 秒 · `,
    env.lightCurve.map(t => `${t.startSec}–${t.endSec} ${t.phase}（${t.naturalLit?'明':'暗'}，睡眠 ×${t.sleepFactor}）`).join('、')));
  notes.push(node('h3','',`可达地图 · 出生点为${pack.places[0].name}`),
    ...pack.places.map(site => node('div','paper',node('strong','',`${regions.get(site.regionId)} · ${site.name} · ${site.sheltered ? '室内' : '露天'}`),
      node('small','',site.connectIds.length ? `双向连路 · ${site.connectIds.map(id => places.get(id)).join('、')}` : '独立地点'),
      node('small','',site.sightIds?.length ? `观景 · ${site.sightIds.map(id=>sights.get(id)).join('、')}` : ''))),
    node('h3','',`物品与设施目录 · ${items.size} 项`),node('p','',[...items.values()].join('、') || '未定义物品或设施'),
    node('details','',node('summary','','模板、工位动作与材料标签'),
      ...catalog.defs.map(d=>node('small','',[d.name,d.template,d.affordances.join('、'),d.tags.join('、')].filter(Boolean).join(' · '))),
      ...Object.entries(catalog.tagGroups).map(([tag,tags])=>node('small','',`标签组 · ${tag} → ${tags.join('、')}`))),
    node('h3','',`系统设施 · ${catalog.systemFixtures.length} 件`),...catalog.systemFixtures.map(placement),
    node('h3','',`初始摆放 · ${entities.length} 件`),...entities.map(placement));
  if (catalog.cookbook) notes.push(node('p','',`独立食谱书 · ${catalog.cookbook.name} → ${places.get(catalog.cookbook.placeId)}`,
    catalog.protectedEntityIds?.includes(catalog.cookbook.entityId)?' · 保护':''));
  if (books.length) notes.push(node('h3','','书页审阅'),...books.map(book => Object.assign(node('details','book-review',
    node('summary','',`${book.name} · ${book.pages.length} 页`),
    ...book.pages.map((page,i)=>node('p','paper',`第 ${i+1} 页 · ${page}`))),{open:books.length<=3 && book.pages.length<=4})));
  notes.push(node('h3','','资源来源与诊断'),
    ...pack.recipes.map(r=>node('p','',`${r.name} · ${r.applianceTemplates.join('、')} / ${r.affordance} · ${r.minInputs}–${r.maxInputs} 件（${r.requiredTags.join('、')}） · ${r.durationSec} 秒 → ${items.get(r.outputDefId)} × ${r.outputPortions}`)),
    ...ecology.spawnPool.map(s=>node('p','',`资源池 · ${items.get(s.defId)} · 权重 ${s.weight} · ${s.placeIds ? s.placeIds.map(id=>places.get(id)).join('、') || '未选地点' : '所有公共地点'}${s.limit==null?'':` · 上限 ${s.limit}`}`)),
    node('small','','资源来源只表示可能取得，实际投放和合成由世界运行时判定。'),
    ...result.info.map(i => node('small','',diagnostic(i))),
    ...result.warnings.map(w => node('p','warning',diagnostic(w))));
  return notes;
}
function openWorldGuide(topic) {
  const dialog = $('world-guide-template').content.firstElementChild.cloneNode(true);
  // Keep chapter navigation outside the editor's scroll container.
  $('app').append(dialog);
  const reader = dialog.querySelector('.guide-reader'), search = $('guide-search');
  const topics = $('guide-topics'), select = $('guide-select'), prev = $('guide-prev'), next = $('guide-next');
  const chapters = [...reader.querySelectorAll('section')].map((section,i) => {
    const title = section.querySelector('h3').textContent;
    const link = button(title,() => display(chapter));
    link.dataset.number = String(i+1).padStart(2,'0');
    const chapter = {section,title,link,lines:[...section.querySelectorAll('p,li,h4')]};
    topics.append(link);
    return chapter;
  });
  const initial = chapters.find(c => c.section.dataset.topic===topic) ?? chapters[0];
  let matches, current;
  function display(chapter) {
    current = matches.indexOf(chapter);
    for (const c of chapters) {
      c.section.hidden = c!==chapter;
      c.link.setAttribute('aria-current',String(c===chapter));
    }
    select.selectedIndex = current;
    select.disabled = !chapter;
    prev.disabled = current<=0;
    next.disabled = current===matches.length-1;
    $('guide-empty').hidden = !!chapter;
    $('guide-count').textContent = chapter ? `${search.value.trim()?'匹配':'章节'} ${current+1} / ${matches.length}` : '没有匹配项';
    reader.scrollTop = 0;
    chapter?.link.scrollIntoView({block:'nearest'});
    chapter?.section.querySelector('.guide-hit')?.scrollIntoView({block:'nearest'});
  }
  function filter() {
    const query = search.value.trim().toLowerCase();
    matches = chapters.filter(c => {
      c.link.hidden = !c.section.textContent.toLowerCase().includes(query);
      for (const line of c.lines) line.classList.toggle('guide-hit',!!query && line.textContent.toLowerCase().includes(query));
      return !c.link.hidden;
    });
    select.replaceChildren(...matches.map(c => new Option(c.title)));
    display(query ? matches[0] : initial);
  }
  search.oninput = filter;
  select.onchange = () => display(matches[select.selectedIndex]);
  prev.onclick = () => display(matches[current-1]);
  next.onclick = () => display(matches[current+1]);
  $('guide-close').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  filter();
}
function worldLibrary(list, signal, openBudget) {
  const page = node('main','world-library'), content = node('div','library-inner stack');
  const shelf = node('div','stack'), editor = node('div','stack');
  function guideTopic() {
    const tab = editor.querySelector('.creator-tabs [aria-pressed=true]');
    if (tab) return tab.dataset.guide;
    if (editor.querySelector('.world-preview')) return 'preview';
    if (editor.querySelector('.world-editor')) return 'basic';
    if (editor.querySelector('.world-idea')) return 'idea';
    if (shelf.hidden) return 'presets';
    return budget.open ? 'budget' : 'start';
  }
  const guide = button('使用指南',() => openWorldGuide(guideTopic()),'outline');
  guide.prepend(icon('map'));
  guide.setAttribute('aria-haspopup','dialog');
  const tools = node('div','library-tools row',node('small','eyebrow','EMA · 世界管理'),guide);
  const header = node('div','library-cover',node('small','eyebrow','异世界朋友收集'),
    node('h1','',list.worlds.length ? '我的世界' : '第一个世界，从这里开始'),
    node('div','inline harbor-trial',...gameButtons('library',signal),node('small','','独立试玩 · 不改动原世界')));
  const {section:budget,refreshBudget} = budgetPanel(signal,list.budget);
  if (openBudget) budget.open = true;
  page.append(content);
  $('app').append(tools,page);
  content.append(header,shelf,editor);
  // The harbor has a title screen. An island bookmark only focuses the
  // launcher, so navigation alone cannot start a resident session.
  const bookmark = location.hash;
  if((bookmark==='#harbor'||bookmark==='#isle')&&!openBudget){
    requestAnimationFrame(()=>{
      if(signal.aborted||!header.isConnected)return;
      const button=header.querySelector(bookmark==='#isle'?'[data-isle]':'[data-harbor]');
      if(button&&!document.querySelector('dialog[open]')){
        history.replaceState(history.state,'',location.pathname+location.search);
        if(bookmark==='#isle')button.focus();
        else button.click();
      }
    });
  }
  shelf.append(budget);
  if (list.attention) shelf.append(node('p','warning','有存档需要核对，请保留原文件并从备份核对归属。其他可用世界仍能进入。'));
  let loading;
  function edit(...elements) {
    loading?.abort();
    loading = undefined;
    shelf.hidden = elements.length > 0;
    editor.replaceChildren(...elements);
    page.scrollTop = 0;
  }
  function preview(title, notes, command, back, needsConfirmation = false) {
    const error = node('p','warning');
    error.role = 'alert';
    const accept = Object.assign(node('input'), {type:'checkbox',id:'confirm-warnings'});
    const cancel = button('取消',() => edit());
    const backButton = button(command.presetId ? '返回预设选择' : '返回修改',back,'outline');
    const submit = button('确认创建世界',async () => {
      if (submit.disabled || (needsConfirmation && !accept.checked)) return;
      submit.disabled = cancel.disabled = backButton.disabled = accept.disabled = true;
      error.textContent = '';
      try {
        if (command.worldPack) command.confirmed = accept.checked;
        const result = await request(signal,'world/create',command);
        if (!signal.aborted) enter(result.worldInstanceId);
      } catch (e) {
        error.textContent = failure(e);
        submit.disabled = cancel.disabled = backButton.disabled = accept.disabled = false;
      }
    },'primary');
    if (needsConfirmation) {
      submit.disabled = true;
      accept.onchange = () => { submit.disabled = !accept.checked; };
      notes.push(node('label','check',accept,'我已核对以上风险，仍按当前设计创建世界'));
    }
    const heading = Object.assign(node('h2','',title),{id:'world-preview-title',tabIndex:-1});
    submit.setAttribute('aria-describedby',heading.id);
    edit(node('section','panel inset stack world-preview',node('small','eyebrow','创建前预览'),heading,...notes,
      node('p','','将创建一个没有居民的世界，稍后可自行添加角色。'),error,node('div','inline',cancel,backButton,submit)));
    heading.focus({preventScroll:true});
  }
  function review(form,pack,result,asset={}) {
    const serious = result.warnings.some(w => w.requiresConfirmation);
    const notes = [...designNotes(pack,result),shareDesign(signal,pack,asset)];
    preview(pack.meta.name,notes,{worldPack:pack,requestId:crypto.randomUUID(),summary:result.summary},() => edit(form),serious);
  }
  function advanced(pack,source,texture) {
    if (pack.id==='preset.seaside' || pack.seed) throw Object.assign(Error(),{code:'UNSUPPORTED_TEMPLATE'});
    const asset={value:texture};
    if (texture) source += ' · 含分享贴图，预览时可核对或移除';
    const form = advancedDesign(signal,pack,source,(value,result) => review(form,value,result,asset),() => edit());
    edit(form);
  }
  function blank() {
    const form = designForm(signal,(pack,result) => review(form,pack,result),() => edit(),advanced);
    edit(form);
  }
  // Ignore late decodes from a file, template or AI request once its owner leaves.
  async function loadDraft(path,body,status,trigger,source) {
    if (loading || trigger.disabled) return;
    loading = new AbortController();
    const current = AbortSignal.any([signal,loading.signal]);
    const ai = path==='world/ai-draft';
    trigger.disabled = true;
    status.textContent = ai ? '正在生成，离开此页不会撤销已发出的调用。' : '正在读取设计…';
    try {
      if (path==='world/import') body = {archive:await readWorldFile(body)};
      current.throwIfAborted();
      const response = await request(current,path,body);
      const {worldPack,mode} = response;
      current.throwIfAborted();
      if (mode) source = mode==='rules'?'导入 · 规则模板':'导入 · 设计初态';
      advanced(structuredClone(worldPack),source,response.texture);
    } catch (e) {
      if (!current.aborted) status.textContent = draftFailure(path,e) + (ai?' 未自动重试，可继续手动设计。':'');
    } finally {
      if (!current.aborted) loading = undefined;
      else status.textContent = '';
      if (!ai) trigger.disabled = false;
      else void refreshBudget();
    }
  }
  function copyButton(title,body,status,source) {
    const copy = button(title,() => loadDraft('world/template',body,status,copy,source),'outline template-copy');
    return copy;
  }
  function ideaPanel() {
    const panel = $('world-idea-panel').content.firstElementChild.cloneNode(true);
    edit(panel);
    const idea = $('world-idea'), send = $('idea-submit'), status = panel.querySelector('[role=status]');
    $('idea-cancel').onclick = () => edit();
    $('idea-manual').onclick = blank;
    const validIdea = () => idea.value.trim() && [...idea.value].length<=500;
    idea.oninput = () => {
      send.disabled = !validIdea();
      $('idea-count').textContent = `${[...idea.value].length} / 500 字`;
    };
    send.onclick = async () => {
      if (send.disabled || !validIdea()) return;
      idea.disabled = true;
      await loadDraft('world/ai-draft',{requestId:crypto.randomUUID(),idea:idea.value.trim()},status,send,'AI 草案');
      idea.disabled = false;
    };
    idea.focus({preventScroll:true});
  }
  for (const w of list.worlds) {
    const {worldInstanceId,scope,runGeneration,revision} = w;
    const actions = node('div','inline'), error = node('p','warning');
    error.role = 'alert';
    if (!w.issue && w.mode !== 'archived') actions.append(button(w.mode === 'paused' ? '只读查看' : '进入世界',() => enter(worldInstanceId),'primary'));
    const modes = w.mode === 'archived' ? [['paused','解封为暂停']] : [['normal','正常运行'],['eco','节能'],['paused','暂停'],['archived','封存']];
    for (const [mode,label] of modes) if (mode !== w.mode && !w.issue) actions.append(button(label,async () => {
      shelf.inert = true;
      try {
        await request(signal,'world/mode',{requestId:crypto.randomUUID(),worldInstanceId,scope,runGeneration,revision,mode});
        if (!signal.aborted) enter('library');
      } catch (e) {
        shelf.inert = false;
        error.replaceChildren(failure(e),button('刷新列表',() => enter('library')));
      }
    },'outline'));
    if (w.issue) error.textContent = '存档待恢复，已停止运行。请核对登记信息和备份。';
    const entry = node('article','panel inset stack world-entry',node('div','row',node('h2','',w.name),node('small','eyebrow',w.issue ? '待恢复' : modeName[w.mode])),
      node('p','',`${w.residents} 位居民 · ${stamp(w.tick)} · ${worldInstanceId.slice(0,8)}`),actions,error);
    if (list.worlds.length > 1 && ['paused','archived'].includes(w.mode))
      actions.before(node('small','','要让朋友穿越，请先将两个世界恢复为正常或节能运行。'));
    if (w.packId==='preset.seaside') entry.append(node('small','',seasideLimit));
    else if (!w.issue && w.mode!=='archived') actions.append(copyButton('编辑初始模板副本',
      {worldInstanceId,scope,runGeneration},error,`初始模板副本 · ${w.name}`));
    entry.dataset.world = worldInstanceId;
    shelf.append(entry);
  }
  const choices = node('div','creation-paths');
  choices.append(button('自己设计世界',blank,'outline'),button('选择预设世界卡',() => {
    const cards = node('div','stack');
    for (const p of list.presets) {
      const open = button('预览世界',() => preview(p.name,[node('small','',`预设世界卡 · ${p.version}`),node('p','',p.loreSummary)],
        {requestId:crypto.randomUUID(),presetId:p.id,version:p.version},() => { edit(cards); open.focus(); }),'outline');
      open.setAttribute('aria-label',`预览世界「${p.name}」`);
      const actions = node('div','inline',open), status = node('small','warning');
      status.role = 'status';
      const card = node('article','panel inset stack-sm',node('h2','',p.name),node('p','',p.tagline || p.loreSummary),actions,status);
      if (p.id==='preset.seaside') card.append(node('small','',seasideLimit));
      else actions.append(copyButton('复制为草稿',{presetId:p.id,version:p.version},status,`预设副本 · ${p.name}`));
      cards.append(card);
    }
    cards.append(button('返回世界列表',() => edit()));
    edit(cards);
  },'outline'));
  const file = Object.assign(node('input'),{id:'world-import',type:'file',accept:'.emaworld',hidden:true});
  const status = node('p','warning'), choose = button('导入 .emaworld',() => file.click(),'outline');
  status.role = 'status';
  file.onchange = () => {
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    if (!/\.emaworld$/i.test(selected.name)) status.textContent = '请选择 .emaworld 分享包，不能导入 .ema 备份。';
    else if (!selected.size || selected.size>archiveLimit) status.textContent = '分享包不能为空或超过 16 MiB。';
    else loadDraft('world/import',selected,status,choose,'导入设计');
  };
  shelf.append(node('h2','',list.worlds.length ? '创建另一个世界' : '选择创建方式'),choices,
    node('div','stack-sm',node('div','inline',file,choose,button('AI 草案',ideaPanel,'outline')),
      node('small','','分享包上限 16 MiB。导入或生成后可先编辑，确认创建前不会建档。'),status));
}
function designForm(signal,onPreview,cancel,advanced) {
  const form=node('form','panel inset stack world-editor');
  const input=(id,placeholder,maxLength=64)=>Object.assign(node('input'),{id,placeholder,maxLength,required:true});
  function select(items) {
    const field=node('select');for (const [key,label] of items) field.add(new Option(label,key));return field;
  }
  const name=input('world-name','世界名称'),lore=Object.assign(node('textarea'),{id:'world-lore',rows:3,maxLength:512,required:true});
  const cycle=select(Object.entries(cycleOptions));
  const weather=select([['clear','晴朗'],['rain','可降雨']]);
  const grid=node('div','stack'),stock=node('div','stack'),sites=[],items=[];
  const label=(title,field)=>node('label','',title,field);
  const birth=select([]);
  cycle.id='world-cycle';weather.id='world-weather';birth.id='world-birth';
  const error=node('p','warning'),submit=node('button','primary','预览世界');error.role='alert';
  const addSite=button('添加地点',addPlace,'outline');
  const removeSite=button('移除末尾地点',()=>{
    if (sites.length>1) {sites.pop().row.remove();sync();}
  });
  const addStock=button('添加物品或设施',addItem,'outline');
  let validation;
  function invalidate() {
    validation?.abort();
    validation=undefined;
    submit.disabled=false;
    error.textContent='';
  }
  form.oninput=invalidate;
  function sync() {
    invalidate();
    addSite.disabled=sites.length>=64;
    removeSite.disabled=sites.length===1;
    addStock.disabled=items.length>=1024;
    for (const field of [birth,...items.map(i=>i.where)]) {
      const value=field.value, first=!field.length;
      const options=sites.map((s,i)=>new Option(s.name.value.trim()||`地点 ${i+1}`,s.id));
      if (field!==birth) options.push(new Option('仅定义，暂不摆放','catalog'));
      // Deleting a site must not silently relocate its items or the birth point.
      if (!first && !options.some(o=>o.value===value)) options.unshift(new Option('请重新选择地点',''));
      field.replaceChildren(...options);
      if (!first) field.value=value;
      field.required=true;
    }
    for (const s of sites) for (const [j,c] of s.links.entries()) c.lastChild.textContent=sites[j].name.value.trim()||`地点 ${j+1}`;
  }
  function addPlace() {
    const id='p'+sites.length,title=input('site-'+id,'地点名称'),region=input('region-'+id,'区域名称');
    const shelter=select([['inside','室内'],['outside','露天']]);
    const links=sites.map((s,i)=>{
      const box=Object.assign(node('input'),{type:'checkbox',checked:i===sites.length-1});
      return node('label','check',box,node('span'));
    });
    const row=node('div','design-row stack',node('div','fields',label('地点名称',title),label('所在区域',region),label('遮蔽',shelter)));
    if (sites.length) row.append(node('small','','双向连接到'),node('div','inline',...links));
    title.oninput=sync;
    sites.push({id,name:title,region,shelter,links,row});grid.append(row);sync();
  }
  function addItem() {
    const title=input('thing-'+crypto.randomUUID(),'物品或设施名称'),where=select([]);
    const kind=select(Object.entries(itemOptions));
    const item={title,where,kind};items.push(item);
    const row=node('div','fields design-row stock-row',label('名称',title),label('种类',kind),label('摆放地点',where),button('移除',()=>{items.splice(items.indexOf(item),1);row.remove();sync();}));
    stock.append(row);sync();
  }
  addPlace();
  function basicPack(checkRoute) {
    const regionNames=[...new Set(sites.map(s=>s.region.value.trim()))];
    if (regionNames.length>32) {error.textContent='地图最多支持 32 个区域，请合并相邻区域或修改区域名称。';return;}
    const regions=regionNames.map((name,i)=>({id:`r${i}`,name,allowedNeighbors:[`r${i}`],availableSights:[]}));
    const places=sites.map(s=>({id:s.id,name:s.name.value.trim(),regionId:regions[regionNames.indexOf(s.region.value.trim())].id,sheltered:s.shelter.value==='inside',connectIds:[]}));
    sites.forEach((site,i)=>site.links.forEach((link,j)=>{
      if (!link.firstChild.checked) return;
      for (const [a,b] of [[places[i],places[j]],[places[j],places[i]]]) {
        a.connectIds.push(b.id);
        const allowed=regions.find(r=>r.id===a.regionId).allowedNeighbors;
        if (!allowed.includes(b.regionId)) allowed.push(b.regionId);
      }
    }));
    const start=places.find(s=>s.id===birth.value);
    if (!start || items.some(i=>!i.where.value)) {error.textContent='请重新选择出生点和摆放地点。';return;}
    const reached=new Set([start.id]);
    for (const id of reached) for (const next of places.find(p=>p.id===id).connectIds) reached.add(next);
    const isolated=places.filter(p=>!reached.has(p.id));
    if (checkRoute && isolated.length) {
      error.textContent=`地图中 ${isolated.map(p=>p.name).join('、')} 无法到达出生点「${start.name}」，请在地点下方勾选双向连接。`;
      return;
    }
    const defs=items.map(({title,kind},i)=>{
      const type=kind.value,d={defId:`d${i}`,name:title.value.trim(),tags:[],salienceTier:2,affordances:[]};
      if (type==='water'||type==='food') return {...d,kind:'consumable',consumable:{kind:type,total:1,portions:1}};
      if (type==='item'||type==='material') return {...d,kind:type};
      return {...d,kind:'fixture',template:type,affordances:type==='workbench'?['assemble']:type==='bed'?['lie_down','get_up']:['switch_on','switch_off']};
    });
    const rain=weather.value==='rain';
    return {schema:'ema.world-pack/v1',id:`owner.${crypto.randomUUID()}`,version:'1.0.0',meta:{name:name.value.trim(),loreSummary:lore.value.trim()},
      environment:{enabled:true,cycleMode:cycle.value,weatherKinds:rain?[{kind:'rain',label:'雨',wetDeltaPerHour:30}]:[]},
      regions,sights:[],places:[start,...places.filter(p=>p!==start)],catalog:{templates:[...new Set(defs.map(d=>d.template).filter(Boolean))],tagGroups:{},defs,systemFixtures:[]},
      entities:items.flatMap((item,i)=>item.where.value==='catalog'?[]:[{id:`e${i}`,defId:`d${i}`,placeId:item.where.value,...(item.kind.value==='lamp' && {lit:true})}]),
      recipes:[],ecology:{weatherWeights:rain?{rain:1}:{},spawnPool:[]}};
  }
  const more=button('进阶编辑',()=>{
    invalidate();
    const pack=basicPack(false);
    if (pack) advanced(pack,'手动设计');
    else error.scrollIntoView({block:'center'});
  },'outline');
  form.append(node('div','row',node('h2','','自己设计世界'),more),
    node('small','','进阶编辑会带上已填内容，可继续设计光照、观景、书籍、配方与资源池。'),label('世界名称',name),label('客观背景',lore),node('div','fields',label('昼夜',cycle),label('天气',weather)),
    node('h2','','地图'),node('small','','同名区域会合并，跨区连路会允许两区相邻。每个地点都要有路通往出生点。'),grid,
    node('div','inline',addSite,removeSite),label('出生点',birth),
    node('h2','','物品与初始摆放'),node('small','','每项可放置一件，也可只收录到目录。食物和饮水各为一份。'),stock,addStock,
    error,node('div','inline',button('取消',()=>{invalidate();cancel();}),submit));
  form.onsubmit=async event=>{
    event.preventDefault();
    if (validation) return;
    const blank=[name,lore,...sites.flatMap(site=>[site.name,site.region]),...items.map(item=>item.title)].find(field=>!field.value.trim());
    if (blank) {
      error.textContent=`${blank.parentElement.firstChild.textContent}不能只包含空格。`;
      blank.focus();return;
    }
    validation=new AbortController();
    const draft=AbortSignal.any([signal,validation.signal]);
    error.textContent='';submit.disabled=true;
    try {
      const pack=basicPack(true);
      if (!pack) return;
      const checked=await request(draft,'world-pack/validate',{worldPack:pack});
      if (draft.aborted || !form.isConnected) return;
      if (checked.errors.length) error.textContent=checked.errors.map(diagnostic).join('。');
      else onPreview(pack,checked);
    } catch(e) {
      if (!draft.aborted) error.textContent=failure(e);
    } finally {
      if (!draft.aborted) {validation=undefined;submit.disabled=false;}
    }
  };
  return form;
}
// Work on the complete v1 copy. Only the selected row of each collection is
// mounted, so even a large imported catalog has the same keyboard/touch flow.
function advancedDesign(signal,pack,source,onPreview,cancel) {
  const {meta,environment:env,regions,places,sights,catalog,recipes,ecology} = pack;
  const {defs,systemFixtures} = catalog, entities = pack.entities ?? [];
  const weights = new Map(env.weatherKinds.map(w => [w,{weight:Object.hasOwn(ecology.weatherWeights,w.kind)?ecology.weatherWeights[w.kind]:undefined}]));
  const groups = Object.entries(catalog.tagGroups).map(([tag,tags])=>({tag,tags}));
  const birth = {placeId:places[0].id};
  const form = node('form','panel inset stack world-editor world-advanced');
  const menu = node('div','creator-tabs'), body = node('div','stack creator-body');
  const error = Object.assign(node('div','creator-errors stack-sm'),{role:'alert',tabIndex:-1});
  const submit = node('button','primary','预览世界');
  const tabs = [['世界与节律',rhythm,'rhythm'],['地图与观景',mapEditor,'map'],['目录与摆放',inventory,'inventory'],['配方与资源',rules,'rules']];
  const selected = new Map(), reserved = new Set(), pendingIds = new Map();
  let cycleChanged = false;
  let tab = 0, validation, captions;
  function invalidate() {
    validation?.abort();
    validation = undefined;
    submit.disabled = false;
    error.replaceChildren();
  }
  function draw(focusId) {
    captions = [];
    for (const [i,b] of [...menu.children].entries()) b.setAttribute('aria-pressed',String(i===tab));
    body.replaceChildren(...tabs[tab][1]());
    if (focusId) $(focusId)?.focus({preventScroll:true});
  }
  function action(title,change,focusId) {
    return button(title,()=>{ invalidate(); change(); draw(focusId); },'outline');
  }
  const fields = (...content) => node('div','fields',...content);
  const hint = value => node('small','',value);
  const caption = (element,read) => {
    const refresh = () => {
      const value = read();
      if (element.textContent!==value) element.textContent=value;
    };
    captions.push(refresh); refresh(); return element;
  };
  function field(id,title,row,key,config={}) {
    const {choices,rows,words,optional,after,redraw,min,max,step=1,placeholder='',length=64} = config;
    const control = node(choices?'select':rows?'textarea':'input');
    control.id = id;
    if (choices) {
      if (!choices.some(([value])=>value===(row[key]??''))) {
        const missing = new Option(row[key]?`引用已失效 · ${row[key]}`:'请选择',row[key]??'');
        missing.disabled=true;
        control.add(missing);
      }
      for (const [value,name,reference] of choices) {
        const option = new Option('',value);
        control.add(typeof name==='function'?caption(option,name):Object.assign(option,{text:name}));
        if (reference) captions.push(()=>{if (option.value!==reference()) option.value=reference();});
      }
    } else {
      if (rows) control.rows = rows;
      if (min!=null) Object.assign(control,{type:'number',min,max,step});
      else if (!words) control.maxLength = length;
      control.placeholder = placeholder;
      if (config.list) control.setAttribute('list',config.list);
    }
    control.value = (words?row[key]?.join('、'):row[key]) ?? '';
    control.oninput = () => {
      const value = control.value, old = row[key];
      if (optional && !value) delete row[key];
      else if (words) row[key] = value.split(/[\s,，、]+/).filter(Boolean);
      else if (min!=null) row[key] = value===''?null:Number(value);
      else row[key] = value;
      if (!choices || row[key]!==old) after?.(row[key],old);
      for (const update of captions) update();
    };
    if (redraw) control.onchange = () => draw(id);
    return node('label','',title,control);
  }
  const number = (id,title,row,key,min,max,optional=false,step=1) => field(id,title,row,key,{min,max,optional,step});
  const words = (id,title,row,key,placeholder,optional=false) => field(id,title,row,key,{words:true,placeholder,optional});
  const choose = (id,title,row,key,choices,after,redraw=false) => field(id,title,row,key,{choices,after,redraw});
  const choicesFor = (rows,key='id') => rows.map(r=>[r[key],()=>`${r.name || '未命名'} · ${r[key]}`,()=>r[key]]);
  function toggle(id,title,checked,change,redraw=false) {
    const box = Object.assign(node('input'),{id,type:'checkbox',checked});
    box.onchange = () => { change(box.checked); if (redraw) draw(id); };
    return node('label','check',box,typeof title==='function'?caption(node('span'),title):title);
  }
  const flag = (id,title,row,key) => toggle(id,title,!!row[key],v=>{row[key]=v;});
  function setMember(row,key,value,enabled) {
    if (enabled) {
      const list = row[key] ??= [];
      if (!list.includes(value)) list.push(value);
    } else if (row[key]) row[key] = row[key].filter(v=>v!==value);
  }
  function checks(id,title,row,key,options,reciprocal) {
    const values = row[key] || [];
    const missing = values.filter(v=>!options.some(([value])=>v===value));
    const all = [...options,...missing.map(v=>[v,`引用已失效 · ${v}`])];
    const list = node('div','creator-checks');
    for (const [i,[value,name,reference]] of all.entries()) list.append(toggle(`${id}-${i}`,name,values.includes(value),enabled=>{
      const current = reference?.() ?? value;
      setMember(row,key,current,enabled);
      reciprocal?.(current,enabled);
    },true));
    if (!all.length) list.append(hint('暂无可选项'));
    return Object.assign(node('fieldset','',node('legend','',title),list),{id});
  }
  function fresh(prefix,rows,key='id') {
    let i = rows.length;
    while (reserved.has(prefix+i) || rows.some(r=>(r[key]??r.entityId)===prefix+i)) i++;
    reserved.add(prefix+i);
    return prefix+i;
  }
  const index = (id,rows) => Math.max(0,Math.min(selected.get(id)??0,rows.length-1));
  function collection(id,title,rows,max,create,render,options={}) {
    const at = index(id,rows), row = rows[at];
    const picker = Object.assign(node('select'),{id:`${id}-index`,disabled:!rows.length});
    if (!rows.length) picker.add(new Option(`暂无${title}`,''));
    rows.forEach((r,i)=>picker.add(caption(new Option('',String(i)),()=>`${i+1} · ${options.describe?.(r) || r.name || r.label || r.id || r.defId || '未命名'}`)));
    picker.selectedIndex = at;
    picker.onchange = () => { selected.set(id,picker.selectedIndex); draw(picker.id); };
    const add = action(`添加${title}`,()=>{
      const next = create(row,at);
      const insert = options.insertAfter && row ? at+1 : rows.length;
      rows.splice(insert,0,next); selected.set(id,insert);
    },picker.id);
    add.disabled = rows.length>=max || !!options.disabled;
    const remove = action(`移除${title}`,()=>{
      options.remove?.(row,at);
      if (row.id || row.defId) reserved.add(row.id || row.defId);
      pendingIds.delete(row);
      rows.splice(at,1); selected.set(id,Math.max(0,at-1));
    },picker.id);
    remove.disabled = rows.length<=(options.min || 0);
    return Object.assign(node('section','creator-group stack-sm',
      node('div','creator-list',node('label','',`${title} · ${rows.length}`,picker),add,remove),
      ...(rows.length?render(row,at):[])),{id:`${id}-group`});
  }
  // A partially typed ID can coincide with another row. Keep its old references
  // until the new value is unambiguous, including across page changes.
  function identifier(id,title,row,key,rows,rename) {
    const draft = pendingIds.get(row) ?? {value:row[key],id};
    return field(id,title,draft,'value',{after:value=>{
      if (!value || rows.some(other=>other!==row && (other[key]??other.id??other.entityId)===value)) {
        pendingIds.set(row,draft); return;
      }
      pendingIds.delete(row);
      if (value!==row[key]) rename?.(row[key],value);
      row[key] = value;
    }});
  }
  function replaceRefs(rows,key,old,value) {
    for (const row of rows) {
      if (Array.isArray(row[key])) row[key] = row[key].map(v=>v===old?value:v);
      else if (row[key]===old) row[key]=value;
    }
  }
  function suggestions(id,values) {
    return Object.assign(node('datalist','',...[...new Set(values)].map(v=>new Option(v,v))),{id});
  }
  function daylight() {
    const svg = tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
    const strip = svg('svg');
    strip.setAttribute('viewBox','0 0 1000 16');
    strip.setAttribute('preserveAspectRatio','none');
    strip.setAttribute('aria-hidden','true');
    const paint = () => {
      const scale = 1000/Math.max(1,env.cycleSeconds);
      strip.replaceChildren(...env.lightCurve.map(t=>{
        const segment = svg('rect');
        segment.setAttribute('x',String(t.startSec*scale));
        segment.setAttribute('width',String(Math.max(0,t.endSec-t.startSec)*scale));
        segment.setAttribute('height','16');
        segment.setAttribute('class',t.naturalLit?'lit':'dark');
        return segment;
      }));
    };
    captions.push(paint); paint();
    return node('div','creator-daylight stack-xs',strip,hint('金色为自然光，蓝色为暗段。按秒从左到右覆盖一轮周期。'));
  }
  function rhythm() {
    const controls = [fields(field('world-name','世界名称',meta,'name'),field('world-tagline','一句话介绍（选填）',meta,'tagline',{length:160,optional:true})),
      field('world-lore','客观背景',meta,'loreSummary',{rows:3,length:512}),
      fields(field('pack-id','模板标识',pack,'id'),field('pack-version','版本号',pack,'version')),
      hint('标识使用字母、数字、下划线、点或短横线。首字符只能是字母、数字或下划线。'),
      toggle('world-theme','自定义主题',!!meta.theme,enabled=>{
        if (enabled) meta.theme={accent:'#ffdc99',surface:'night'};
        else delete meta.theme;
      },true)];
    if (meta.theme) {
      const accent = Object.assign(node('input'),{id:'theme-accent',type:'color',value:meta.theme.accent});
      accent.oninput = () => { meta.theme.accent = accent.value; };
      controls.push(fields(node('label','','主题色',accent),field('theme-surface','主题样式标识',meta.theme,'surface')));
    }
    controls.push(fields(choose('world-cycle','昼夜',env,'cycleMode',Object.entries(advancedCycles),mode=>{
      cycleChanged=true;
      if (mode!=='custom_cycle' || env.lightCurve?.length) return;
      env.cycleSeconds ??= 86400;
      env.lightCurve = [{startSec:0,endSec:env.cycleSeconds,phase:'day',naturalLit:true,sleepFactor:0.5}];
      selected.set('curve',0);
    },true),flag('environment-enabled','启用环境演变',env,'enabled')));
    if (env.cycleMode==='custom_cycle') {
      controls.push(number('cycle-seconds','一轮周期（秒）',env,'cycleSeconds',1,31536000),daylight(),
        hint('从第 0 秒开始，不留空隙。添加时段会拆分当前段，睡眠系数范围为 0～1。'),
        collection('curve','时段',env.lightCurve,64,(current,i)=>{
          const endSec = current.endSec;
          current.endSec = Math.floor((current.startSec+endSec)/2);
          return {startSec:current.endSec,endSec,phase:`phase_${i+2}`,naturalLit:!current.naturalLit,sleepFactor:current.naturalLit?1:0.5};
        },t=>[
          fields(number('curve-start','开始秒数',t,'startSec',0,31535999),number('curve-end','结束秒数',t,'endSec',1,31536000)),
          fields(field('curve-phase','时段标识',t,'phase'),number('curve-sleep','睡眠系数',t,'sleepFactor',0,1,false,'any')),
          toggle('curve-lit','有自然光',t.naturalLit,enabled=>{t.naturalLit=enabled;},true),
        ],{min:1,insertAfter:true,describe:t=>`${t.startSec}–${t.endSec} 秒 · ${t.phase} · ${t.naturalLit?'明':'暗'}`,
          remove:(t,i)=>{if (i) env.lightCurve[i-1].endSec=t.endSec; else env.lightCurve[1].startSec=0;}}));
    }
    controls.push(collection('weather','天气',env.weatherKinds,16,()=>{
      const w = {kind:fresh('weather',env.weatherKinds,'kind'),label:'',wetDeltaPerHour:0};
      weights.set(w,{weight:1}); return w;
    },w=>[
      fields(field('weather-label','天气名称',w,'label'),identifier('weather-kind','天气标识',w,'kind',env.weatherKinds)),
      fields(number('weather-weight','出现权重',weights.get(w),'weight',0,100000,true),number('weather-wet','每小时湿度变化',w,'wetDeltaPerHour',-1000,1000)),
      fields(flag('weather-sheltered','仅在遮蔽处',w,'shelteredOnly'),
        choose('weather-dampens','露天受潮', {mode:w.dampensOutdoor==null?'auto':String(w.dampensOutdoor)},'mode',
          [['auto','按湿度变化'],['true','启用'],['false','关闭']],mode=>{
            if (mode==='auto') delete w.dampensOutdoor; else w.dampensOutdoor=mode==='true';
          })),
      hint('权重越大越常见，留空或设为 0 不投放。湿度变化可填负数。'),
    ],{remove:w=>weights.delete(w)}));
    return controls;
  }
  function mapEditor() {
    const paired = (row,others,key) => (id,enabled) => {
      const other = others.find(r=>r.id===id);
      if (other) setMember(other,key,row.id,enabled);
    };
    return [choose('world-birth','出生点',birth,'placeId',choicesFor(places)),
      hint('相邻许可和连路均为双向。同区连路需允许本区相邻。首个地点将按出生点重新排列。'),
      collection('region','区域',regions,32,()=>{
        const id = fresh('r',regions);
        return {id,name:'',allowedNeighbors:[id],availableSights:[]};
      },r=>[
        fields(field('region-name','区域名称',r,'name'),identifier('region-id','区域标识',r,'id',regions,(old,value)=>{
          replaceRefs(regions,'allowedNeighbors',old,value); replaceRefs(places,'regionId',old,value); replaceRefs(sights,'allowedRegions',old,value);
        })),
        field('region-desc','区域介绍（选填）',r,'description',{rows:2,length:512,optional:true}),
        checks('region-neighbors','允许相邻的区域',r,'allowedNeighbors',choicesFor(regions),paired(r,regions,'allowedNeighbors')),
      ],{min:1,remove:r=>{
        for (const other of regions) setMember(other,'allowedNeighbors',r.id,false);
        for (const sight of sights) setMember(sight,'allowedRegions',r.id,false);
      }}),
      collection('sight','景物',sights,128,()=>{
        const id = fresh('s',sights), r = regions[index('region',regions)];
        setMember(r,'availableSights',id,true);
        return {id,name:'',allowedRegions:[r.id],focusable:true};
      },s=>[
        fields(field('sight-name','景物名称',s,'name'),identifier('sight-id','景物标识',s,'id',sights,(old,value)=>{
          replaceRefs(regions,'availableSights',old,value); replaceRefs(places,'sightIds',old,value);
        })),flag('sight-focus','可持续观察',s,'focusable'),
        checks('sight-regions','可观景的区域',s,'allowedRegions',choicesFor(regions),paired(s,regions,'availableSights')),
      ],{remove:s=>{
        for (const region of regions) setMember(region,'availableSights',s.id,false);
        for (const place of places) setMember(place,'sightIds',s.id,false);
      }}),
      collection('place','地点',places,64,previous=>{
        const id = fresh('p',places), region = regions[index('region',regions)];
        const connected = region.allowedNeighbors.includes(previous.regionId);
        if (connected) setMember(previous,'connectIds',id,true);
        return {id,name:'',regionId:region.id,sheltered:true,connectIds:connected?[previous.id]:[]};
      },p=>[
        fields(field('place-name','地点名称',p,'name'),identifier('place-id','地点标识',p,'id',places,(old,value)=>{
          replaceRefs(places,'connectIds',old,value); replaceRefs([...instances(),birth],'placeId',old,value);
          replaceRefs(ecology.spawnPool,'placeIds',old,value);
        })),
        fields(choose('place-region','所在区域',p,'regionId',choicesFor(regions),null,true),
          field('place-temperature','气温',p,'temperature',{choices:[['','默认（温和）'],['cold','寒冷'],['mild','温和'],['hot','炎热']],optional:true})),
        toggle('place-shelter','有遮蔽（室内）',p.sheltered,value=>{p.sheltered=value;},true),
        checks('place-links','双向连路',p,'connectIds',choicesFor(places.filter(other=>other!==p)),paired(p,places,'connectIds')),
        hint('仅露天地点可以观景。切换区域或改为室内后，请取消不再适用的景物。'),
        checks('place-sights','此处可见的景物',p,'sightIds',choicesFor(sights.filter(s=>!p.sheltered && s.allowedRegions.includes(p.regionId)))),
      ],{min:1,remove:p=>{
        for (const other of places) setMember(other,'connectIds',p.id,false);
        if (birth.placeId===p.id) birth.placeId='';
      }}),
    ];
  }
  function pages(book,id) {
    return collection(id,'书页',book.pages,256,()=>'',(_,i)=>[
      field(`${id}-text`,`第 ${i+1} 页`,book.pages,i,{rows:4,length:1024}),
    ],{min:1,describe:page=>page.slice(0,32) || '空白页'});
  }
  function definition(d,onTemplate) {
    const controls = [
      fields(field('def-name','名称',d,'name'),identifier('def-id','定义标识',d,'defId',defs,(old,value)=>{
        replaceRefs([...entities,...systemFixtures,...ecology.spawnPool],'defId',old,value);
        replaceRefs(recipes,'outputDefId',old,value);
      })),
      fields(choose('def-kind','种类',d,'kind',Object.entries(definitionKinds),kind=>{
        delete d.template; delete d.consumable; delete d.pages; delete d.category;
        d.affordances=[];
        if (kind==='fixture') Object.assign(d,{template:'workbench',affordances:['assemble']});
        if (kind==='book') d.pages=[''];
        if (kind==='consumable') d.consumable={kind:'water',total:1,portions:1};
      },true),number('def-tier','显眼程度（1～4）',d,'salienceTier',1,4)),
      words('def-tags','材料标签（用顿号或逗号分隔）',d,'tags','例如 alloy、metal'),
    ];
    if (d.kind==='book') controls.push(pages(d,'book-page'));
    if (d.kind==='fixture') controls.push(
      fields(field('def-template','设施模板标识',d,'template',{list:'fixture-templates',after:onTemplate}),
        words('def-actions','工位动作（最多 8 个）',d,'affordances','例如 assemble、brew')),
      node('small','','休息用床请填写 lie_down、get_up，座椅填写 sit、stand，灯具填写 switch_on、switch_off。'),
      suggestions('fixture-templates',['workbench','alchemy_table','lamp','bed','seat','bulletin','storage','vessel','panel',...defs.map(d=>d.template).filter(Boolean)]),
      hint('模板随设施自动登记。配方按模板和动作匹配工位。灯用 lamp，床用 bed，公告栏用 bulletin。'));
    if (d.kind==='material') controls.push(toggle('def-portioned','按份消耗材料',!!d.consumable,enabled=>{
      if (enabled) d.consumable={kind:'ingredient',total:1,portions:1};
      else delete d.consumable;
    },true));
    if (d.consumable) {
      if (d.kind==='consumable') controls.push(choose('def-consumable','用途',d.consumable,'kind',
        [['water','饮水'],['food','食物'],['ingredient','食材']],()=>{ delete d.category; }));
      controls.push(field('def-total','每件初始份数',d.consumable,'total',{min:1,max:1000,after:n=>{d.consumable.portions=n;}}));
    }
    return controls;
  }
  const instances = () => [...entities,...systemFixtures,...(catalog.cookbook?[catalog.cookbook]:[])];
  const instanceId = () => fresh('e',instances());
  const findDef = id => defs.find(d=>d.defId===id);
  function location(row,id) {
    const key = id==='cookbook'?'entityId':'id';
    return [fields(identifier(`${id}-id`,'摆放标识',row,key,instances(),(old,value)=>replaceRefs([catalog],'protectedEntityIds',old,value)),
      choose(`${id}-place`,'摆放地点',row,'placeId',choicesFor(places))),
      toggle(`${id}-protected`,'保护此实例',!!catalog.protectedEntityIds?.includes(row[key]),
        enabled=>setMember(catalog,'protectedEntityIds',row[key],enabled))];
  }
  function inventory() {
    const placements = node('div','stack');
    const definitions = collection('def','定义',defs,1024,
      ()=>({defId:fresh('d',defs,'defId'),name:'',kind:'item',salienceTier:2,tags:[],affordances:[]}),d=>definition(d,sync));
    const fixed = captions.length;
    // A template change can make a definition eligible for system placement.
    // Refresh only its dependents, leaving focus and composition untouched.
    function sync() {
      captions.length = fixed;
      placements.replaceChildren(...placementControls());
    }
    sync();
    return [hint('目录只定义物品。要让它出现在地图上，请另行添加摆放。一本书可摆放多次。'),definitions,placements];
  }
  function placementControls() {
    const ordinary = defs.filter(d=>d.template!=='bulletin');
    const system = defs.filter(d=>['bulletin','lamp'].includes(d.template));
    const unprotect = row => setMember(catalog,'protectedEntityIds',row.id ?? row.entityId,false);
    const controls = [
      collection('entity','摆放',entities,1024,()=>{
        const chosen = defs[index('def',defs)];
        return {id:instanceId(),defId:(ordinary.includes(chosen)?chosen:ordinary[0]).defId,placeId:birth.placeId};
      },e=>{
        const d = findDef(e.defId);
        const result = [fields(choose('entity-def','物品或设施',e,'defId',choicesFor(ordinary,'defId'),()=>{
          delete e.lit; delete e.capacity;
        },true),field('entity-name','另取名称（选填）',e,'name',{optional:true})),...location(e,'entity')];
        const capacity = d?.kind==='fixture' && d.template!=='panel';
        if (capacity) result.push(number('entity-capacity','容量（选填）',e,'capacity',1,16,true));
        if ((!capacity && 'capacity' in e) || (d?.template!=='lamp' && 'lit' in e)) {
          result.push(action('清除不再适用的容量或灯光设置',()=>{
            if (!capacity) delete e.capacity;
            if (d?.template!=='lamp') delete e.lit;
          }));
        }
        if (d?.template==='lamp') result.push(toggle('entity-lit','初始点亮',e.lit!==false,value=>{e.lit=value;}));
        return result;
      },{disabled:!ordinary.length,remove:unprotect,describe:e=>`${e.name || findDef(e.defId)?.name || e.defId} → ${places.find(p=>p.id===e.placeId)?.name || e.placeId}`}),
      hint('系统设施在两种分享模式下都会保留。请先定义 lamp 灯或 bulletin 公告栏。'),
      collection('system','系统设施',systemFixtures,64,()=>{
        const chosen = defs[index('def',defs)];
        const d = system.includes(chosen)?chosen:system[0];
        return {id:instanceId(),defId:d.defId,placeId:birth.placeId,name:d.name,role:d.template==='lamp'?'eternal_lamp':'bulletin'};
      },e=>[
        fields(choose('system-def','设施定义',e,'defId',choicesFor(system,'defId'),value=>{
          e.role=findDef(value)?.template==='lamp'?'eternal_lamp':'bulletin'; delete e.lit;
        },true),field('system-name','设施名称',e,'name')),
        hint(e.role==='eternal_lamp'?'常亮灯':'公告栏 · 每个世界限一处'),
        ...(system.some(d=>d.defId===e.defId && d.template!==(e.role==='eternal_lamp'?'lamp':'bulletin')) ?
          [action('按新模板更新系统设施用途',()=>{e.role=findDef(e.defId).template==='lamp'?'eternal_lamp':'bulletin'; delete e.lit;})] : []),
        ...location(e,'system'),
      ],{disabled:!system.length,remove:unprotect}),
      toggle('world-cookbook','另设独立食谱书（仅随设计初态分享）',!!catalog.cookbook,enabled=>{
        if (enabled) catalog.cookbook={entityId:instanceId(),name:'',placeId:birth.placeId,pages:['']};
        else { unprotect(catalog.cookbook); pendingIds.delete(catalog.cookbook); delete catalog.cookbook; }
      },true)];
    if (catalog.cookbook) controls.push(field('cookbook-name','食谱书名',catalog.cookbook,'name'),
      ...location(catalog.cookbook,'cookbook'),pages(catalog.cookbook,'cookbook-page'));
    return controls;
  }
  function rules() {
    const portable = defs.filter(d=>['item','material','consumable'].includes(d.kind));
    const work = defs.filter(d=>d.template && d.template!=='bulletin' && d.affordances.length);
    const templates = [...new Set(work.map(d=>d.template))];
    const targets = choicesFor(portable,'defId');
    return [hint('材料标签来自目录定义。标签组可以把原标签扩展一次，例如 alloy 同时算作 metal。'),
      collection('tag','标签组',groups,4096,()=>({tag:fresh('tag',groups,'tag'),tags:[]}),g=>[
        fields(identifier('tag-key','原标签',g,'tag',groups),words('tag-values','扩展标签',g,'tags','例如 metal、hard')),
      ],{describe:g=>g.tag}),
      hint('请先在目录定义带动作的工位和可携带的产物。配方按顺序匹配，耗时大于 0 时需完工后取件。'),
      collection('recipe','配方',recipes,1024,()=>({id:fresh('recipe',recipes),name:'',applianceTemplates:[work[0].template],
        affordance:work[0].affordances[0],durationSec:0,minInputs:1,maxInputs:1,requiredTags:[],outputDefId:portable[0].defId,outputPortions:1}),r=>[
        fields(field('recipe-name','配方名称',r,'name'),identifier('recipe-id','配方标识',r,'id',recipes)),
        checks('recipe-templates','可用工位模板',r,'applianceTemplates',templates.map(t=>[t,`${t} · ${work.filter(d=>d.template===t).map(d=>d.name).join('、')}`])),
        fields(field('recipe-action','工位动作',r,'affordance',{list:'recipe-actions'}),number('recipe-duration','耗时（世界秒）',r,'durationSec',0,604800)),
        suggestions('recipe-actions',work.flatMap(d=>d.affordances)),
        fields(number('recipe-min','最少输入件数',r,'minInputs',1,5),number('recipe-max','最多输入件数',r,'maxInputs',1,5)),
        fields(words('recipe-tags','必需材料标签',r,'requiredTags','例如 metal、wood'),words('recipe-flavors','风味标签（选填）',r,'flavorTags','例如 sweet',true)),
        fields(choose('recipe-output','产物',r,'outputDefId',targets,null,true),number('recipe-portions','产出数量或份数',r,'outputPortions',1,findDef(r.outputDefId)?.consumable?1000:64)),
      ],{disabled:!work.length || !portable.length}),
      hint('资源池仅投放普通物品、消耗品或材料。环境演变关闭、库存上限为 0 或未选中任何限定地点时不投放。'),
      collection('pool','资源',ecology.spawnPool,256,()=>({defId:portable[0].defId,weight:1}),item=>[
        choose('pool-def','投放物品',item,'defId',targets),
        fields(number('pool-weight','投放权重',item,'weight',1,100000),number('pool-limit','地面库存上限（选填）',item,'limit',0,64,true)),
        toggle('pool-restrict','限定投放地点',!!item.placeIds,enabled=>{
          if (enabled) item.placeIds=[]; else delete item.placeIds;
        },true),
        ...(item.placeIds?[checks('pool-places','投放地点',item,'placeIds',choicesFor(places))]:[hint('投放到所有公共地点')]),
      ],{disabled:!portable.length,describe:item=>findDef(item.defId)?.name}),
    ];
  }
  // Submit a snapshot, with the birth point first. Preserve optional sections,
  // array order and every unedited field of a template or imported design.
  function snapshot() {
    const start = places.find(p=>p.id===birth.placeId);
    const order = start?[start,...places.filter(p=>p!==start)]:places;
    const edited = (rows,key='id')=>rows.map(row=>pendingIds.has(row)?{...row,[key]:pendingIds.get(row).value}:row);
    const templates = new Set(defs.filter(d=>d.kind==='fixture').map(d=>d.template));
    const copy = {...pack,places:edited(order),regions:edited(regions),sights:edited(sights),recipes:edited(recipes),
      environment:{...env,weatherKinds:edited(env.weatherKinds,'kind')},
      catalog:{...catalog,defs:edited(defs,'defId'),systemFixtures:edited(systemFixtures),
        templates:[...new Set([...catalog.templates.filter(t=>templates.has(t)),...templates])],
        tagGroups:Object.fromEntries(groups.map(g=>[g.tag,g.tags]))},
      ecology:{...ecology,weatherWeights:Object.fromEntries(env.weatherKinds.filter(w=>weights.get(w).weight!==undefined).map(w=>[w.kind,weights.get(w).weight]))}};
    if (cycleChanged && env.cycleMode!=='custom_cycle') {delete copy.environment.cycleSeconds;delete copy.environment.lightCurve;}
    if (catalog.cookbook) copy.catalog.cookbook=edited([catalog.cookbook],'entityId')[0];
    if (pack.entities || entities.length) copy.entities=edited(entities);
    return {order,value:structuredClone(copy)};
  }
  const sections = [
    ['environment.lightCurve','curve',0],['environment.weatherKinds','weather',0],['ecology.weatherWeights','weather',0],
    ['regions','region',1],['sights','sight',1],['places','place',1],
    ['catalog.tagGroups','tag',3],['catalog.systemFixtures','system',2],['catalog.cookbook','cookbook',2],
    ['entities','entity',2],['catalog','def',2],['recipes','recipe',3],['ecology.spawnPool','pool',3],
  ];
  function missingField(order) {
    const rows = [['regions',regions,'区域'],['places',order,'地点'],['sights',sights,'景物'],
      ['environment.weatherKinds',env.weatherKinds,'天气','label'],['catalog.defs',defs,'定义'],
      ['catalog.systemFixtures',systemFixtures,'系统设施'],['recipes',recipes,'配方']];
    for (const [path,items,title,key='name'] of rows) {
      const i = items.findIndex(item=>!item[key].trim());
      if (i>=0) return {path:`${path}[${i}].${key}`,message:`请填写第 ${i+1} 项${title}的名称`};
    }
    for (const [i,d] of defs.entries()) {
      const page = d.pages?.findIndex(content=>!content.trim());
      if (page>=0) return {path:`catalog.defs[${i}].pages[${page}]`,message:`请填写《${d.name}》第 ${page+1} 页`};
    }
    const recipe=recipes.findIndex(r=>!r.requiredTags.length || !r.applianceTemplates.length);
    if (recipe>=0) return {path:`recipes[${recipe}]`,message:'配方需要工位和至少一个材料标签'};
  }
  function problems(issues,order) {
    error.replaceChildren(...issues.map(issue=>{
      const path = issue.path || '';
      const [,group,target] = sections.find(([prefix])=>path.startsWith(prefix)) ?? ['','',0];
      const jump = button(`定位到${tabs[target][0]}`,()=>{
        tab=target;
        const match = path.match(/\[(\d+)\]/);
        if (match && group) {
          const i=Number(match[1]);
          const rows={place:places,region:regions,sight:sights,def:defs,entity:entities,system:systemFixtures,weather:env.weatherKinds,recipe:recipes}[group];
          const conflict = rows?.findIndex(row=>pendingIds.has(row));
          selected.set(group,conflict>=0?conflict:group==='place'?places.indexOf(order[i]):i);
          const page = path.match(/\.pages\[(\d+)\]/);
          if (page) selected.set(group==='cookbook'?'cookbook-page':'book-page',Number(page[1]));
        }
        draw();
        const pageEdit = path.includes('.pages[') ? $(group==='cookbook'?'cookbook-page-text':'book-page-text') : null;
        const location = pageEdit || $(`${group}-group`) || body;
        const activeId = [...pendingIds.values()].find(field=>field.id.startsWith(group+'-'));
        const control = pageEdit || (activeId && $(activeId.id)) || (group==='tag' && $('tag-key')) ||
          (group==='cookbook' && $('cookbook-name')) ||
          location.querySelector('input,textarea,select');
        control?.focus({preventScroll:true});
        control?.scrollIntoView({block:'center'});
      });
      return node('div','warning',node('p','',diagnostic(issue)),jump);
    }));
    error.focus();
  }
  form.noValidate=true;
  form.oninput=invalidate;
  form.onkeydown=e=>{ if (e.key==='Enter' && (e.isComposing || e.keyCode===229)) e.preventDefault(); };
  form.onsubmit=async event=>{
    event.preventDefault();
    if (validation) return;
    const {order,value}=snapshot();
    if (!places.some(p=>p.id===birth.placeId)) return problems([{path:'places',message:'出生点已移除',hint:'请重新选择出生点'}],order);
    const conflict=groups.findIndex(g=>pendingIds.has(g));
    if (conflict>=0) return problems([{path:`catalog.tagGroups[${conflict}]`,message:'原标签为空或重复',hint:'请为标签组选择不同的原标签'}],order);
    validation=new AbortController();
    const draft=AbortSignal.any([signal,validation.signal]);
    error.replaceChildren(); submit.disabled=true;
    try {
      const result=await request(draft,'world-pack/validate',{worldPack:value});
      if (draft.aborted || !form.isConnected) return;
      if (result.errors.length) {
        const missing = missingField(order);
        problems(missing?[missing,...result.errors]:result.errors,order);
      } else onPreview(value,result);
    } catch(e) {
      if (!draft.aborted) problems([{message:failure(e)}],order);
    } finally {
      if (!draft.aborted) {validation=undefined;submit.disabled=false;}
    }
  };
  tabs.forEach(([title,,topic],i)=>{
    const entry = button(title,()=>{
      if (tab!==i) { tab=i; draw(); }
      menu.scrollIntoView({block:'nearest'});
    });
    entry.dataset.guide = topic;
    menu.append(entry);
  });
  form.append(node('div','stack-xs',node('h2','','进阶编辑'),hint(`${source} · 只修改本页草稿，不影响原世界。`)),
    menu,body,error,node('div','creator-footer inline',button('取消',()=>{invalidate();cancel();}),submit));
  draw();
  return form;
}
function showBudgetReason(budget) {
  const banner = $('app-budget-notice');
  if (!banner || !budget) return;
  renderBudgetNotice(banner.firstChild,budget);
  banner.hidden = !banner.firstChild.textContent;
}
async function enter(target) {
  leave();
  lifetime = new AbortController();
  const {signal} = lifetime;
  show('loading',true);
  $('retry').disabled = true;
  try {
    const list = await request(signal,'worlds');
    if (signal.aborted) return;
    // A target that disappeared must never redirect a tab into a different world.
    const w = target === undefined && list.worlds.length === 1 ? list.worlds[0] : list.worlds.find(w => w.worldInstanceId === target);
    if (!w || w.issue || w.mode === 'archived') {
      show('loading',false);
      worldLibrary(list,signal,target === 'budget');
      return;
    }
    worldHeaders.set(signal,list.legacy ? {} : {'x-ema-world':w.worldInstanceId,'x-ema-scope':w.scope,'x-ema-generation':String(w.runGeneration)});
    const world = {worldInstanceId:w.worldInstanceId, name:list.legacy ? '星渡小镇' : w.name,
      runGeneration:list.legacy ? 1 : w.runGeneration};
    const initial = await request(signal,'state');
    if (signal.aborted) return;
    if (!hex64(initial.recoveryScope)) removeRecovery(signal);
    checkSnapshot(initial);
    show('loading',false);
    $('app').append($('workshop').content.cloneNode(true));
    if (!list.legacy) {
      const manage = () => enter('library');
      const budget = () => enter('budget');
      const banner = node('div','',node('p','budget-reason'),button('查看应用预算',budget));
      banner.id = 'app-budget-notice';
      const notices = node('div','world-notices',banner);
      $('notice').before(notices);
      notices.append($('notice'));
      showBudgetReason(initial.appBudget ?? list.budget);
      if (w.mode === 'paused') {
        const notice = node('div','row paused-banner',node('strong','',w.name+' · 已暂停'),button('返回世界管理',manage,'outline'));
        $('app').replaceChildren(notice,notices,node('main','panel inset stack',node('h1','',w.name),
          node('p','',`只读查看 · 世界时间停在 ${stamp(initial.world.tick)}`),
          node('div','inline game-pair',...gameButtons('paused',signal,world)),
          node('p','',list.worlds.length > 1 ? '要让朋友穿越，请先恢复两个世界的运行。' : ''),
          node('p','',initial.people.map(p => p.name).join('、') || '暂无居民'),...initial.world.places.map(p => node('p','paper',p.name))));
        return;
      }
      const brand = $('app').querySelector('.brand');
      const title = `${w.name} · ${modeName[w.mode]}`;
      brand.replaceChildren(node('strong','world-title',title));
      brand.title = title;
      const open = button('世界管理',manage,'outline');
      open.id = 'world-manager';
      document.querySelector('.toolbar').prepend(open);
      $('role-settings').prepend(button('世界管理与应用预算',manage,'outline'));
      $('welcome').firstElementChild.append(button('稍后再建',() => document.querySelector('nav [data-view=world]').click()));
      $('welcome').querySelector('h1').textContent = w.name+' · 还没有居民';
      $('welcome').querySelector('p').textContent = '可以自己设计一位朋友，也可以从角色卡开始。';
      $('first').textContent = '自己设计角色';
      $('first').after(button('选择角色卡',() => { $('first').click(); $('cards').scrollIntoView(); },'outline'));
      $('cost-observer').querySelector('h2').textContent = '本世界费用明细';
      $('cost-observer').querySelector('.warning').textContent = '此处仅统计本世界。可在「世界管理与应用预算」查看全应用的剩余额度。';
    }
    mount(initial,signal,world,list.legacy ? [] : list.worlds.filter(other => other !== w));
  } catch (error) {
    if (!signal.aborted) showAccessError(failure(error));
  }
}
on('access-dialog', 'cancel', e => e.preventDefault());
click('retry', () => enter());
window.addEventListener('pagehide', leave);
window.addEventListener('pageshow', event => { if (event.persisted) enter(); });
enter();

function mount(state, signal, world, otherWorlds) {
  const {worldInstanceId} = world;
  const api = (path, body) => request(signal, path, body);
  const person = id => state.people.find(p => p.id === id);
  const place = id => state.world.places.find(p => p.id === id);
  const FALLBACK_REGIONS = {
    coastal: { id: 'coastal', name: '沿海带', description: '临海海岸与海景坡面，可直面或开窗望见海面与灯塔。', availableSights: ['sea', 'lighthouse'] },
    town: { id: 'town', name: '镇内街区', description: '小镇内部街道与建筑群，不直面海岸，可观街景与远方灯塔。', availableSights: ['town_view', 'lighthouse'] },
    hillside: { id: 'hillside', name: '山坡高地', description: '背山面镇的坡地与林间高处，可远眺镇景、灯塔与海平线。', availableSights: ['lighthouse', 'town_view', 'sea'] },
  };
  const FALLBACK_SIGHTS = [
    { id: 'sea', name: '海面', allowedRegions: ['coastal', 'hillside'], focusable: true },
    { id: 'lighthouse', name: '灯塔远景', allowedRegions: ['coastal', 'town', 'hillside'], focusable: true },
    { id: 'town_view', name: '小镇街景', allowedRegions: ['town', 'hillside'], focusable: true },
  ];
  const worldRegions = () => state.world.regions && typeof state.world.regions === 'object' ? state.world.regions : FALLBACK_REGIONS;
  const sightCatalog = () => Array.isArray(state.world.sightCatalog) ? state.world.sightCatalog : FALLBACK_SIGHTS;
  const placeRegionId = site => (site?.regionId && Object.hasOwn(worldRegions(), site.regionId)) ? site.regionId : 'town';
  const placeRegionName = site => site?.regionName || worldRegions()[placeRegionId(site)]?.name || '镇内街区';
  const sightsForRegion = regionId => sightCatalog().filter(item => Array.isArray(item.allowedRegions) && item.allowedRegions.includes(regionId));
  const sightIdByName = sightName => sightCatalog().find(item => item.name === sightName)?.id || '';
  const formatSiteName = site => site ? (site.light === false ? `${site.name}（当前无光照）` : site.name) : '暂无可见位置';
  const actor = () => state.world.actors.find(a => a.id === selected);
  const current = () => person(selected);
  const qqPrivateSessions = p => (p?.external || []).filter(s => s.scope === 'private');
  const room = () => publicChat ? 'public' : current()?.session;
  const canReview = (p,key) => p && (key === p.session || p.sessions.some(s => s.id === key) ||
    qqPrivateSessions(p).some(s => s.sessionId === key));
  const name = id => person(id)?.name ?? id;
  const personLabel = p => `${p.name} · ${p.id}`;
  const members = () => state.people.map(p => [p.id, personLabel(p)]);
  const roomDrafts = new Map(), preferences = new Map(), history = new Map();
  const archives = new Map(), positions = new Map();
  let returnFocus, pendingWorld = restoreRecovery(state, signal), restockBusy = false;
  function clearPending() {
    pendingWorld = undefined;
    removeRecovery(signal);
  }
  function checkScope(data) {
    if (data.recoveryScope === state.recoveryScope) return;
    clearPending();
    showAccessError('小镇或访问权限已变化，请重新进入。');
    throw Error('scope');
  }
  function expirePending() {
    if (!pendingWorld || currentRecovery(pendingWorld,state)) return false;
    const supply = pendingWorld.kind === 'restock';
    clearPending();
    if (modal?.id === 'build-recovery') closeSheet();
    if (supply) text('restock-result','');
    controls();
    problem('核对编号已过期，结果仍未知。请先查看小镇现状，避免重复操作。');
    return true;
  }
  let letters;
  let selected = state.people[0]?.id, publicChat = false, mobileThreadOpen = false, view = 'chat', spot, list = false;
  const mobileChatQuery = matchMedia('(max-width:760px) and (min-height:501px), (max-width:459px)');
  let writing = false, offline = false, getting = false, epoch = 0, toastTimer;
  let modal, pendingFile = 0, crop, archiveRoom, viewing = '', oldFeed = [], feedMore, feedLoading = false;
  const settingKeys = ['chatModel','lifeModel','thinking','sharing'];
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
  function syncAppLayoutAttrs() {
    $('app').dataset.view = view;
    $('app').dataset.hasRoom = room() ? 'true' : 'false';
    $('app').dataset.threadOpen = mobileThreadOpen && Boolean(room()) ? 'true' : 'false';
  }
  function choose(id, isPublic = false, openThread = false) {
    growthEasterClicks = 0; growthEasterLastClick = 0;
    if (letters) clearLetters();
    else if (view === 'chat' && viewing) positions.set(viewing, readingPosition($('scroll')));
    returnFocus = undefined;
    selected = id;
    publicChat = isPublic;
    if (openThread) mobileThreadOpen = true;
    if (view === 'feed' && $('feed-filter').value) $('feed-filter').value = id;
    render();
  }
  function navigate(next) {
    if (next !== 'settings') { growthEasterClicks = 0; growthEasterLastClick = 0; }
    if (letters && next !== view) clearLetters();
    else if (view === 'chat' && next !== view && viewing) positions.set(viewing, readingPosition($('scroll')));
    if (next !== 'chat') hideMentionPicker();
    if (next !== 'world' && next !== 'chat') returnFocus = undefined;
    view = next;
    for (const b of $('app').querySelectorAll('nav button[data-view]')) {
      b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false');
      show(b.dataset.view, b.dataset.view === view);
    }
    render();
    $('app').querySelector('main').scrollTo(0, 0);
    if (view === 'chat' && returnFocus) {
      if (room() === returnFocus.room) $(returnFocus.id).focus({preventScroll:true});
      returnFocus = undefined;
    }
  }
  function harborChat(ref) {
    if (signal.aborted || offline || writing || !hex64(ref)) return;
    const friend = person(state.sceneRefs?.[ref]);
    if (!friend?.session) return;
    choose(friend.id, false, true);
    navigate('chat');
  }
  document.querySelector('.contacts .landscape').append(node('div','game-pair',...gameButtons('home',signal,world,harborChat)));
  $('first').before(node('div','game-pair',...gameButtons('welcome',signal,world,harborChat)));
  $('connect-places').before(...gameButtons('world',signal,world,harborChat));
  for (const b of $('app').querySelectorAll('nav button[data-view]')) b.onclick = () => navigate(b.dataset.view);
  on('world-person', 'change', () => choose($('world-person').value));
  mobileChatQuery.addEventListener('change', () => { if (!signal.aborted && view === 'chat') renderChat(); }, {signal});
  for (const id of ['to-world','mobile-world']) {
    let fromDraft = false;
    on(id,'pointerdown', () => { fromDraft = document.activeElement === $('draft'); });
    click(id, event => {
      if (!place(actor()?.placeId)) return;
      returnFocus = {room:room(), id:event.detail && fromDraft ? 'draft' : id};
      list = false;
      $('follow').checked = true;
      navigate('world');
      $('detail').focus({preventScroll:true});
      if (matchMedia('(max-width:760px)').matches) $('detail').scrollIntoView({block:'start'});
    });
  }
  click('visit-public', () => choose(selected, true, true));
  click('chat-back', () => {
    if (viewing) positions.set(viewing, readingPosition($('scroll')));
    hideMentionPicker();
    mobileThreadOpen = false;
    render();
  });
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
    guard('limits', limits, s ? `当前聊天模型 ${s.chatModel}（${strengthLabel(s.thinking)}）、日常行动模型 ${s.lifeModel}、分享${s.sharing ? '开启' : '关闭'}。` : '');
    $('save-settings').disabled = locked || !limits || stale(limits);
    $('status-refresh').disabled = writing || getting;
    const unavailable = !publicChat && Boolean(modelWarning(s));
    $('draft').disabled = !!letters || unavailable;
    $('send').disabled = !!letters || locked || !room() || unavailable || !$('draft').value.trim() || stale(chat);
    text('length', `${$('draft').value.length} / 500`);
    const checkingStock = pendingWorld?.kind === 'restock';
    $('town-build').disabled = $('build').disabled = !state.world.places.length || checkingStock;
    $('connect-places').disabled = state.world.places.length < 2 || checkingStock;
    $('restock').disabled = writing || restockBusy || (!checkingStock && (offline || !!pendingWorld || !place('kitchen')));
    text('restock',restockBusy ? '正在补给…' : checkingStock ? '核对补给回执' : '一键补给');
    $('app').inert = writing;
    if ($('save-connection')) $('save-connection').disabled = locked;
    // A modal dialog escapes ancestor inertness.
    $('sheet').inert = writing;
    if (modal?.id === 'transfer') {
      // Transfers carry their own endpoint and residence versions, not a persona draft.
      const confirm = $('confirm-transfer');
      if (confirm) confirm.disabled = locked || !$('transfer-place').value;
      if ($('retry-transfer')) $('retry-transfer').disabled = locked;
    } else if (modal?.id === 'build-recovery') {
      $('check-build').disabled = writing;
      $('new-build').disabled = locked;
    } else if (modal) {
      const blocked = locked || stale(modal) || Boolean(pendingFile);
      guard(modal.id, modal, modal.id === 'persona' && modal.edit ? `当前资料为 ${personLabel(current())}，称呼 ${current().address}。` : '');
      for (const b of $(modal.id).querySelectorAll('button:not([type=button]), #train, #cancel-training, #new-session, #growth-egg-confirm, #confirm-growth-edit')) b.disabled = blocked;
      if (modal.id === 'growth-easter-egg') {
        $('growth-egg-confirm').disabled = blocked || Boolean(modal.unlocking);
        $('growth-egg-cancel').disabled = Boolean(modal.unlocking);
      }
      if (modal.id === 'growth-item-edit') $('confirm-growth-edit').disabled = blocked || !isGrowthEditActive();
      if (modal.id === 'book-revise' && !modal.reviseLoaded) $('confirm-revise-book').disabled = true;
      if (modal.id === 'place-connect') syncConnectModalState(blocked);
      if (modal.id === 'sight-config') syncSightConfigState(blocked);
      if (modal.id === 'bulletin-form') syncBulletinFormState(blocked);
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
      checkScope(data);
      checkSnapshot(data,state);
      const recovery = offline;
      offline = false;
      if (manual || recovery) {
        show('notice', false); text('sheet-error', ''); clearGrowth();
        if (ledger) ledger.version = -1;
      }
      apply(data);
      return true;
    } catch (e) {
      if (signal.aborted || revision !== epoch) return;
      offline = true; clearGrowth(); clearLetters();
      text('sync', `连接中断 · 版本 ${APP_VERSION} · 上次读取 ${stamp(state.world.tick)}`);
      if (view === 'settings' && panel === 'status') renderSettings();
      problem(`${failure(e)} 当前显示上次读取的内容，已暂停提交。`);
    } finally {
      if (!signal.aborted) { getting = false; controls(); }
    }
  }
  async function write(path, fields, draft, done) {
    if (writing || offline || signal.aborted || stale(draft)) return;
    const worldCommand = ['build','restock','book','connect','place-sight','bulletin','remove-entity'].includes(path);
    if (worldCommand && pendingWorld) return;
    let pending;
    epoch++;
    writing = true;
    problem('');
    controls();
    let reload = false, syncAfter = false;
    try {
      const body = {...fields, version:draft.version, requestId:crypto.randomUUID()};
      if (worldCommand) {
        const digest = await worldDigest(path,body);
        if (signal.aborted) return;
        if (!hex64(state.recoveryScope)) return problem('无法核对小镇权限，未提交操作。请刷新后再试。');
        pending = saveRecovery(path,body,digest,state.recoveryScope,signal);
        if (!pending) return problem('无法保存核对编号，未提交操作。请允许本页使用会话存储。');
        pendingWorld = pending;
      }
      const data = await api(path, body);
      if (signal.aborted || (worldCommand && pendingWorld !== pending)) return;
      if (path === 'train') {
        if (typeof data.training !== 'string' || typeof data.preview !== 'string' || Boolean(data.training) !== Boolean(fields.corpus)) throw Error('training');
        done(data);
      } else {
        checkSnapshot(data,state);
        checkScope(data);
        if (worldCommand) {
          if (!validWorldResult(data,pending,data.version)) throw Error('receipt');
          clearPending();
        }
        apply(data,done);
        text('receipt', data.receiptId ? `回执 ${data.receiptId}` : '已提交');
      }
    } catch (e) {
      if (signal.aborted) return;
      if (path === 'growth-edit' && e.status === 403) {
        expireGrowthEdit();
        syncAfter = true;
        return;
      }
      reload = e.conflict || !e.status || e.status >= 500 || (e.status === 200 && !e.code);
      if (worldCommand) {
        if (pendingWorld !== pending) return;
        if (!pending) {
          reload = false;
          return problem('无法核对请求，未提交操作。');
        }
        if (reload && !e.conflict) {
          if (modal) closeSheet();
          recoverWorld();
          return;
        }
        clearPending();
      }
      if (path === 'restock') text('restock-result',e.conflict ? '小镇已更新，本次未补给。请核对库存后再操作。' : failure(e));
      if (reload && e.code !== 'CONTAINER_FULL') {
        draft.uncertain = true;
        offline = true; clearGrowth();
        getting = false;
      }
      const message = reload && !e.conflict ? '操作结果未知，请核对状态，避免重复提交。'
        : (e.code === 'CONTAINER_FULL' && modal?.id === 'bulletin-form' ? '小镇公告栏已满（最多 12 条），请先擦除旧公告再发布。' : failure(e));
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
        if (reload || syncAfter) await refresh();
      }
    }
  }
  // Autonomous movement, darkness or a newly hidden object can narrow a
  // result's audience without changing the owner command version.
  function actionScope(snapshot,key) {
    const id = snapshot.people.find(p => p.session === key)?.id;
    if (!id) return;
    const {actors,places,items} = snapshot.world;
    const actor = actors.find(a => a.id === id);
    const site = actor?.placeId;
    return JSON.stringify([site,actor?.activity === 'joint_activity',places.filter(p => p.light).map(p => p.id),
      items.filter(o => o.placeId === site && ['panel','storage'].includes(o.kind)).map(o => [o.id,o.name])]);
  }
  function apply(data,done) {
    for (const pages of [history,archives]) for (const [key,cache] of pages) {
      if (actionScope(state,key) === actionScope(data,key)) continue;
      // Preserve authorized text and the scroll anchor. Replacing the cache
      // also prevents a pending page from restoring a withdrawn result.
      const messages = cache.messages.map(m => m.feedback?.actions?.length ?
        {...m,feedback:{...m.feedback,actions:[]}} : m);
      pages.set(key,{...cache,messages,loading:false});
    }
    state = data;
    if (letters && (current()?.session !== letters.room || current()?.historyVersion !== letters.version)) {
      clearLetters();
      toast('查看权限或会话已变化，已关闭回顾。');
    }
    if (data.appBudget) showBudgetReason(data.appBudget);
    done?.(data);
    syncGrowthEditFromState(data);
    // Authorization changes bump the town version. A late page must never revive old feedback.
    const live = new Set(['public', ...state.people.map(p => p.session)]);
    for (const [key,cache] of history) if (!live.has(key) || cache.version !== state.version) history.delete(key);
    for (const key of positions.keys()) if (!live.has(key)) positions.delete(key);
    for (const key of roomDrafts.keys()) if (!live.has(key)) roomDrafts.delete(key);
    if (returnFocus && !live.has(returnFocus.room)) returnFocus = undefined;
    if (view !== 'world' && fingerprints.has('world')) {
      for (const id of ['world-eco','map','entities','detail','events','plans']) $(id).replaceChildren();
      for (const key of ['world','detail','camera']) fingerprints.delete(key);
    }
    if (view !== 'settings') $('identity').replaceChildren();
    if (viewing && (!live.has(viewing) || view !== 'chat')) {
      $('messages').replaceChildren();
      fingerprints.delete('messages');
      if (!live.has(viewing)) { viewing = ''; $('draft').value = ''; }
    }
    for (const key of preferences.keys()) if (!person(key)) preferences.delete(key);
    if ((modal?.owner && !person(modal.owner)) || (archiveRoom && !canReview(current(),archiveRoom))) closeSheet();
    if (!current()) selected = state.people[0]?.id;
    if (!room()) mobileThreadOpen = false;
    if (archiveRoom && archives.get(archiveRoom)?.version !== state.version) loadHistory(archiveRoom,true,true);
    render();
  }
  function render() {
    syncAppLayoutAttrs();
    options('world-person', selected ? members() : [['','暂无角色']], selected || '');
    $('world-person').disabled = !selected;
    text('sync', `工坊视图 · ${offline ? '连接中断 · ' : ''}版本 ${APP_VERSION} · ${stamp(state.world.tick)}`);
    const p = current(), s = p?.settings;
    const warning = !publicChat && s ? modelWarning(s) : '';
    text('chat-hint', publicChat || !s ? '' : warning || `私聊上下文将发送给 Penguin · ${s.chatModel}`);
    $('chat-hint').classList.toggle('chat-hint-warning', Boolean(warning));
    if (view === 'chat') renderChat();
    else renderSummary();
    if (view === 'world') renderWorld();
    if (view === 'feed') renderFeed();
    if (!activePanel('growth')) clearGrowth();
    if (ledger && !activePanel('models')) clearLedger();
    if (!activePanel('channels')) clearChannels();
    if (view === 'settings') renderSettings();
    if (modal?.id === 'construction') updateBuild();
    if (modal?.id === 'place-connect') updateConnectModal();
    if (modal?.id === 'sight-config') updateSightConfigModal();
    if (modal?.id === 'archive') { sessionOptions(); renderMessages(archiveRoom,true); }
    if (modal?.id === 'thread-info') renderThreadInfo();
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
    if (modal?.id === 'transfer') {
      transferPanel.replaceChildren();
      if (modal.changed && !$('welcome').hidden) loadTransfers(welcomeMenu);
    }
    transferMenu.replaceChildren();
    modal = archiveRoom = crop = undefined;
    archives.clear();
    fingerprints.delete('history');
    $('history').replaceChildren();
    $('sessions').replaceChildren();
    $('portrait').replaceChildren();
    $('growth-edit-fields').replaceChildren();
    text('growth-edit-kind-hint', '');
    text('preview', '');
    text('sheet-error', '');
  }
  click('close', closeSheet);
  on('sheet', 'cancel', e => { e.preventDefault(); if (!writing) closeSheet(); });
  const timer = setInterval(() => {
    if (!writing) expirePending();
    refresh();
  }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); }, {signal});
  signal.addEventListener('abort', () => {
    clearInterval(timer);
    clearLetters();
    clearTimeout(toastTimer);
    clearTimeout(growthEditTimer);
    clearInterval(growthEditCountdownTimer);
    for (const [url, timeout] of downloads) {
      clearTimeout(timeout);
      URL.revokeObjectURL(url);
    }
    downloads.clear();
    crop?.bitmap.close();
    pendingWorld = undefined;
    state = modal = crop = selected = spot = archiveRoom = viewing = undefined;
    pendingFile = 0;
    oldFeed = [];
    clearChannels(); clearGrowth(); clearLedger();
    history.clear(); archives.clear(); positions.clear(); preferences.clear(); roomDrafts.clear();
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
  function renderSummary() {
    const p = current();
    const a = actor(), site = place(a?.placeId), activity = activityText(a);
    const location = formatSiteName(site);
    $('to-world').disabled = $('mobile-world').disabled = !site;
    text('mobile-place',location);
    text('mobile-activity',activity);
    $('mobile-world').setAttribute('aria-label',`${site ? '查看地点' : ''}${location} · ${activity}`);
    show('mobile-world', !publicChat && p);
    $('glance').replaceChildren(node('h2','',p?.name || '共享世界'),
      node('p','inline',icon('pin'),location),
      node('p','inline',icon('clock'),stamp(state.world.tick)),
      node('div','paper', activity),
      node('p','', `${state.world.places.length} 处地点　${state.world.items.length} 件可见物品`));
  }
  function buildThreadStatusPills(roomThreads) {
    const pills = [];
    if (publicChat) {
      for (const t of roomThreads) {
        const memberName = person(t.personaId)?.name || t.name || t.personaId;
        const parts = [];
        if (t.inFocusWindow) parts.push('正在查看');
        if (t.hasPendingMention) parts.push('@提醒中');
        if (Number(t.unreadCount) > 0) parts.push(`未读 ${t.unreadCount}`);
        else if (Number(t.lastReadSeq) > 0) parts.push(`已读 #${t.lastReadSeq}`);
        else if (!parts.length) parts.push('暂无未读');
        const cls = t.hasPendingMention ? 'mention' : t.inFocusWindow ? 'focus' : Number(t.unreadCount) > 0 ? 'unread' : Number(t.lastReadSeq) > 0 ? 'read' : 'idle';
        pills.push(node('span', `thread-pill ${cls}`, `${memberName}：${parts.join(' · ')}`));
      }
    } else if (roomThreads.length) {
      const t = roomThreads[0];
      if (t.inFocusWindow) pills.push(node('span', 'thread-pill focus', '正在查看（专注窗口）'));
      if (t.hasPendingMention) pills.push(node('span', 'thread-pill mention', '@提醒中'));
      if (Number(t.unreadCount) > 0) pills.push(node('span', 'thread-pill unread', `未读 ${t.unreadCount} 条`));
      if (Number(t.lastReadSeq) > 0) pills.push(node('span', 'thread-pill read', `已读至 #${t.lastReadSeq}`));
      else if (!pills.length) pills.push(node('span', 'thread-pill idle', '暂未阅读'));
    }
    return pills;
  }
  function renderThreadInfo() {
    const p = current(), s = p?.settings, a = actor(), site = place(a?.placeId);
    const location = formatSiteName(site);
    const activity = activityText(a);
    const progress = a ? activityProgress(a) : '';
    if (publicChat) {
      const here = state.world.actors.map(x => `${name(x.id)}：${place(x.placeId) ? formatSiteName(place(x.placeId)) : '未知地点'}（${activityText(x)}）`);
      text('info-location-text', here.length ? here.join('；') : `${state.world.places.length} 处地点 · 暂无可见角色动态`);
      $('info-world').disabled = !state.world.places.length;
    } else {
      text('info-location-text', `${p?.name || ''} · ${location} · ${activity}${progress ? `（${progress}）` : ''}`);
      $('info-world').disabled = !site;
    }
    show('info-actions-box', !publicChat && Boolean(p));
    const key = room();
    const roomThreads = key && Array.isArray(state.chatThreads) ? state.chatThreads.filter(t => t.room === key) : [];
    const pills = buildThreadStatusPills(roomThreads);
    $('info-status').replaceChildren(...(pills.length ? pills : [node('small', '', '暂无成员阅读状态记录')]));
    text('info-audience', publicChat ? '本世界所有人可见，新成员也可查看历史。可见不等于已读。' : '私聊对其他角色不可见。同一项目的获准成员共享小镇账号，可查看私聊。');
    text('info-model', publicChat
      ? '普通发言将进入大家收件箱等待各自有空查看；@点名 会向对方发送优先提醒，不强迫立即回复。'
      : !s ? '' : modelWarning(s) || `私聊上下文将发送给 Penguin · ${s.chatModel}（思考强度：${strengthLabel(s.thinking)}）`);
  }
  let moreFromDraft = false;
  on('thread-more', 'pointerdown', () => { moreFromDraft = document.activeElement === $('draft'); });
  click('thread-more', () => {
    if (!room()) return;
    openSheet('thread-info', publicChat ? '公开聊天室详情' : `${current()?.name || ''} · 聊天详情`, {owner: publicChat ? undefined : selected, fromDraft: moreFromDraft});
    renderThreadInfo();
  });
  click('info-world', event => {
    const returnId = event.detail && modal?.fromDraft ? 'draft' : 'thread-more';
    closeSheet();
    if (!publicChat && !place(actor()?.placeId)) return;
    returnFocus = {room: room(), id: returnId};
    list = false;
    if (!publicChat) $('follow').checked = true;
    navigate('world');
    $('detail').focus({preventScroll: true});
    if (matchMedia('(max-width:760px)').matches) $('detail').scrollIntoView({block: 'start'});
  });
  click('info-growth', () => { closeSheet(); switchPanel('growth'); });
  function renderChat() {
    const p = current(), key = room();
    if (!letters && key && viewing === key && !positions.has(key) && changed('chat-layout',[actor(),publicChat,p?.name])) {
      positions.set(key,readingPosition($('scroll')));
    }
    if (otherWorlds.length && $('welcome').hidden !== Boolean(key)) {
      if (key) welcomeMenu.replaceChildren();
      else loadTransfers(welcomeMenu);
    }
    show('welcome', !key);
    show('conversation', key && !letters);
    text('count', `${state.people.length} 位朋友`);
    const threads = Array.isArray(state.chatThreads) ? state.chatThreads : [];
    const threadKey = threads.map(t => [t?.personaId, t?.name, t?.room, t?.roomKind, t?.lastReadSeq, t?.unreadCount, Boolean(t?.hasPendingMention), t?.lastMentionSeq, Boolean(t?.inFocusWindow)]);
    if (changed('contacts', [selected, publicChat, state.people.map(x => [x.id,x.name,x.avatar]), threadKey])) {
      const contactMeta = (title, subtitle, items) => {
        const wrap = node('span', '', title, node('small', '', subtitle));
        if (items.length) wrap.append(node('span', 'thread-badges', ...items.map(([txt, cls]) => node('span', `thread-pill ${cls}`, txt))));
        return wrap;
      };
      const pubThreads = threads.filter(t => t.room === 'public');
      const pubUnread = Math.max(0, ...pubThreads.map(t => Number(t.unreadCount) || 0));
      const pubBadges = [];
      if (pubThreads.some(t => t.inFocusWindow)) pubBadges.push(['查看中', 'focus']);
      if (pubThreads.some(t => t.hasPendingMention)) pubBadges.push(['@提醒中', 'mention']);
      if (pubUnread > 0) pubBadges.push([`未读 ${pubUnread}`, 'unread']);
      const town = button(node('span','avatar town', icon('home')), () => choose(selected, true, true), 'contact');
      town.append(contactMeta('公开聊天室', '本世界所有人可见', pubBadges));
      town.setAttribute('aria-pressed', publicChat);
      $('contacts').replaceChildren(town, ...state.people.map(x => {
        const t = threads.find(row => row.personaId === x.id && row.room === x.session);
        const pBadges = [];
        if (t?.inFocusWindow) pBadges.push(['正在查看', 'focus']);
        if (t?.hasPendingMention) pBadges.push(['@提醒中', 'mention']);
        if (Number(t?.unreadCount) > 0) pBadges.push([`未读 ${t.unreadCount}`, 'unread']);
        const b = button(avatar(x), () => choose(x.id, false, true), 'contact');
        b.append(contactMeta(x.name, `私聊 · ${x.id}`, pBadges));
        b.setAttribute('aria-pressed', !publicChat && x.id === selected);
        return b;
      }));
    }
    renderSummary();
    if (letters) return;
    if (!key) {
      text('room-title',''); text('audience','');
      $('thread-status').replaceChildren();
      show('thread-status', false);
      $('messages').replaceChildren();
      fingerprints.delete('messages');
      fingerprints.delete('thread-status');
      return;
    }
    const draft = roomDrafts.get(key);
    if (viewing !== key) {
      $('draft').value = draft?.text || '';
      $('composer-conflict')?.remove();
      hideMentionPicker();
    }
    text('room-title',publicChat ? '公开聊天室' : (mobileChatQuery.matches ? `${p.name} · 单聊` : personLabel(p)));
    text('audience', publicChat ? '本世界所有人可见，新成员也可查看历史。可见不等于已读。' : '私聊对其他角色不可见。同一项目的获准成员共享小镇账号，可查看私聊。');
    const roomThreads = Array.isArray(state.chatThreads) ? state.chatThreads.filter(t => t.room === key) : [];
    if (changed('thread-status', [key, publicChat, roomThreads, state.people.map(x => [x.id, x.name])])) {
      const pills = buildThreadStatusPills(roomThreads);
      $('thread-status').replaceChildren(...pills);
      show('thread-status', pills.length > 0);
    }
    show('review', !publicChat); show('open-growth', !publicChat);
    show('public-tools', publicChat);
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
    const rawText = String(m.text ?? '');
    if (m.room === 'public') {
      const mentionIds = Array.isArray(m.mentions) && m.mentions.length ? m.mentions : (m.mention ? [m.mention] : []);
      const tokens = [], missing = [];
      const tokenMatchesAt = (str, tok, idx) => {
        const beforeOk = idx === 0 || /\s/.test(str[idx - 1]);
        const afterCh = str.slice(idx + tok.length, idx + tok.length + 1);
        return beforeOk && (!afterCh || /[\s,，.。!！?？:：;；、)）\]】]/.test(afterCh));
      };
      const hasToken = tok => {
        let idx = rawText.indexOf(tok);
        while (idx !== -1) {
          if (tokenMatchesAt(rawText, tok, idx)) return true;
          idx = rawText.indexOf(tok, idx + tok.length);
        }
        return false;
      };
      for (const id of mentionIds) {
        const display = name(id), nameTok = `@${display}`, idTok = `@${id}`;
        let found = false;
        if (hasToken(nameTok)) { tokens.push(nameTok); found = true; }
        if (id !== display && hasToken(idTok)) { tokens.push(idTok); found = true; }
        if (!found) missing.push(nameTok);
      }
      for (const prefix of missing) content.append(node('strong', '', `${prefix} `));
      if (tokens.length) {
        const uniqueTokens = [...new Set(tokens)].sort((a, b) => b.length - a.length);
        let pos = 0;
        while (pos < rawText.length) {
          let bestIdx = -1, bestTok = '';
          for (const tok of uniqueTokens) {
            let searchFrom = pos;
            while (searchFrom < rawText.length) {
              const idx = rawText.indexOf(tok, searchFrom);
              if (idx === -1) break;
              if (tokenMatchesAt(rawText, tok, idx)) {
                if (bestIdx === -1 || idx < bestIdx || (idx === bestIdx && tok.length > bestTok.length)) {
                  bestIdx = idx; bestTok = tok;
                }
                break;
              }
              searchFrom = idx + tok.length;
            }
          }
          if (bestIdx === -1) { content.append(rawText.slice(pos)); break; }
          if (bestIdx > pos) content.append(rawText.slice(pos, bestIdx));
          content.append(node('strong', '', bestTok));
          pos = bestIdx + bestTok.length;
        }
      } else content.append(rawText);
    } else content.append(rawText);
    const feedback = messageFeedback(m);
    const legacy = String(m.status).toLowerCase();
    const messageStatus = legacy === 'confirmed' ? (mine && !m.external ? '消息已发送' : '消息已收录') :
      Object.hasOwn(labels,legacy) ? label(legacy) : '状态未知';
    const status = !feedback && m.status ? ` · ${messageStatus}` : '';
    const body = node('div','',node('small','',`${who} · ${stamp(m.at)}${status}`),content);
    if (feedback) body.append(feedback);
    if (mine && Array.isArray(m.readBy)) {
      const readers = m.readBy.map(r => r?.name).filter(Boolean);
      body.append(node('div', 'thread-receipt', `已送达 · ${readers.length ? '已读：' + readers.join('、') : '暂未翻阅'}`));
    }
    line.dataset.seq = m.seq;
    line.append(body);
    return line;
  }
  // A receipt above the viewport can change height without a new message or town revision.
  function readingPosition(scroll) {
    const top = scroll.scrollTop;
    if (scroll.scrollHeight - top - scroll.clientHeight < 40) return {top, bottom:true};
    const start = scroll.getBoundingClientRect().top;
    const first = [...scroll.querySelectorAll('.message')].find(el => el.getBoundingClientRect().bottom > start);
    return {top, seq:first?.dataset.seq, offset:first && first.getBoundingClientRect().top - start};
  }
  function renderMessages(key, archive, reset = false, prepend = false) {
    const cache = (archive ? archives : history).get(key);
    const items = merge(cache?.messages || [], state.messages.filter(m => m.room === key));
    const id = archive ? 'history' : 'messages', earlier = archive ? 'older-archive' : 'earlier';
    const scroll = archive ? $('sheet').querySelector('.sheet-body') : $('scroll');
    const saved = !archive && positions.get(key);
    const readSig = items.map(m => [m.seq, Array.isArray(m.readBy) ? m.readBy.map(r => [r?.id, r?.name]) : null]);
    const redraw = changed(id,[key,items,readSig,members(),cache?.loading,cache?.more]) || reset;
    if (!redraw && !saved) return;
    if (!archive) positions.delete(key);
    const pos = saved || (!reset && readingPosition(scroll));
    const height = scroll.scrollHeight;
    show(earlier, cache?.more ?? (items.length >= 80));
    $(earlier).disabled = Boolean(cache?.loading);
    if (redraw) rows(id, items.map(bubble), cache?.loading ? '正在读取…' : archive ? '这段会话还没有记录。' : '还没有消息，写下第一句问候吧。');
    const anchor = pos?.seq && [...$(id).children].find(el => el.dataset.seq === pos.seq);
    if (anchor) scroll.scrollTop += anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top - pos.offset;
    else if (prepend && pos) scroll.scrollTop = pos.top + scroll.scrollHeight - height;
    else if (!archive && (!pos || pos.bottom)) scroll.scrollTop = scroll.scrollHeight;
    else scroll.scrollTop = pos?.top || 0;
  }
  let mentionMatches = [], mentionIndex = 0, mentionQuery = null, mentionDismissedAt = null;
  function hideMentionPicker() {
    mentionMatches = []; mentionIndex = 0; mentionQuery = null;
    show('mention-picker', false);
    $('mention-picker').replaceChildren();
    $('draft').removeAttribute('aria-activedescendant');
  }
  function activeMentionQuery(value, cursor) {
    if (!publicChat || typeof value !== 'string') return null;
    const pos = Number.isInteger(cursor) ? cursor : value.length;
    const before = value.slice(0, pos);
    const match = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (!match) return null;
    const query = match[1];
    return {start: pos - query.length - 1, end: pos, query};
  }
  function highlightMentionOption() {
    const items = [...$('mention-picker').children];
    items.forEach((el, idx) => el.setAttribute('aria-selected', String(idx === mentionIndex)));
    const active = items[mentionIndex];
    if (active) {
      $('draft').setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({block:'nearest'});
    } else $('draft').removeAttribute('aria-activedescendant');
  }
  function selectMention(p) {
    if (!p || !mentionQuery) return;
    const input = $('draft'), value = input.value;
    const before = value.slice(0, mentionQuery.start), after = value.slice(mentionQuery.end);
    const insert = after.startsWith(' ') ? `@${p.name}` : `@${p.name} `;
    const nextValue = `${before}${insert}${after}`;
    const nextCursor = before.length + insert.length + (after.startsWith(' ') ? 1 : 0);
    input.value = nextValue.slice(0, 500);
    const pos = Math.min(nextCursor, input.value.length);
    input.focus();
    input.setSelectionRange(pos, pos);
    const key = room(), draft = roomDrafts.get(key) || {version:state.version};
    draft.text = input.value;
    draft.selectedMentions = [...(draft.selectedMentions || []), {id:p.id, name:p.name}];
    roomDrafts.set(key, draft);
    mentionDismissedAt = null;
    hideMentionPicker();
    controls();
  }
  function updateMentionPicker(forceReset = true) {
    const query = activeMentionQuery($('draft').value, $('draft').selectionStart);
    if (!query || $('draft').disabled) {
      mentionDismissedAt = null;
      return hideMentionPicker();
    }
    if (mentionDismissedAt === query.start && !forceReset) return;
    if (forceReset) mentionDismissedAt = null;
    const q = query.query.trim().toLowerCase();
    const matches = state.people.filter(p => !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));
    if (!matches.length) return hideMentionPicker();
    mentionQuery = query;
    mentionMatches = matches;
    if (forceReset || mentionIndex >= matches.length) mentionIndex = 0;
    const items = matches.map((p, idx) => {
      const item = button(avatar(p), () => selectMention(p), 'mention-option');
      item.id = `mention-opt-${idx}`;
      item.dataset.id = p.id;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(idx === mentionIndex));
      item.onpointerdown = e => e.preventDefault();
      item.append(node('span', 'mention-meta', node('strong', '', p.name), node('small', '', p.id)));
      return item;
    });
    $('mention-picker').replaceChildren(...items);
    show('mention-picker', true);
    highlightMentionOption();
  }
  function resolveMentions(value, draft) {
    if (!publicChat || typeof value !== 'string' || !value) return [];
    const pickedQueue = [...(draft?.selectedMentions || [])];
    const candidates = [];
    for (const p of state.people) {
      if (p.name) candidates.push({token:p.name, person:p, isName:true});
      if (p.id && p.id !== p.name) candidates.push({token:p.id, person:p, isName:false});
    }
    candidates.sort((a, b) => b.token.length - a.token.length);
    const ids = [], seen = new Set();
    const boundary = /(?:$|[\s,，.。!！?？:：;；、)）\]】])/;
    for (let i = 0; i < value.length; i++) {
      if (value[i] !== '@') continue;
      if (i > 0 && !/\s/.test(value[i - 1])) continue;
      const rest = value.slice(i + 1);
      const hit = candidates.find(c => rest.startsWith(c.token) && boundary.test(rest.slice(c.token.length)));
      if (!hit) continue;
      let chosenId = hit.person.id;
      if (hit.isName) {
        const qIdx = pickedQueue.findIndex(item => item.name === hit.token && person(item.id));
        if (qIdx >= 0) chosenId = pickedQueue.splice(qIdx, 1)[0].id;
      }
      if (!seen.has(chosenId)) { seen.add(chosenId); ids.push(chosenId); }
      i += hit.token.length;
    }
    return ids;
  }
  function editMessage() {
    const key = room(), draft = roomDrafts.get(key) || {version:state.version};
    draft.text = $('draft').value;
    if (draft.text || draft.selectedMentions?.length) roomDrafts.set(key, draft);
    else roomDrafts.delete(key);
    updateMentionPicker(true);
    controls();
  }
  on('draft', 'input', editMessage);
  on('draft', 'click', () => updateMentionPicker(false));
  on('draft', 'keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (!$('mention-picker').hidden && mentionMatches.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        mentionIndex = (mentionIndex + 1) % mentionMatches.length;
        return highlightMentionOption();
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        mentionIndex = (mentionIndex - 1 + mentionMatches.length) % mentionMatches.length;
        return highlightMentionOption();
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        return selectMention(mentionMatches[mentionIndex]);
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        mentionDismissedAt = mentionQuery?.start ?? null;
        return hideMentionPicker();
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!$('send').disabled) $('composer').requestSubmit();
    }
  });
  document.addEventListener('pointerdown', event => {
    if (!$('mention-picker').hidden && !$('composer').contains(event.target)) hideMentionPicker();
  }, {signal});
  submit('composer', () => {
    if (letters || $('send').disabled) return;
    const key = room(), draft = roomDrafts.get(key);
    const mentions = publicChat ? resolveMentions(draft.text, draft) : [];
    hideMentionPicker();
    write('message', {room:key, text:draft.text.trim(), mentions}, draft, () => {
      roomDrafts.delete(key);
      positions.delete(key);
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
    if (archive && !canReview(p,key)) return;
    const pages = archive ? archives : history;
    if (archive && reset) pages.clear();
    const existing = pages.get(key);
    if (!reset && existing?.loading) return;
    const cache = reset || !existing ? {messages:[], more:true, version:state.version} : existing;
    const before = reset ? 0 : cache.messages[0]?.seq ?? state.messages.find(m => m.room === key)?.seq ?? 0;
    cache.loading = true;
    pages.set(key, cache);
    const active = () => !signal.aborted && pages.get(key) === cache && (archive ? archiveRoom === key : view === 'chat' && room() === key);
    renderMessages(key, archive, reset);
    try {
      const owner=selected;
      const data = external ? await api('external',{id:owner,sessionId:key}) : await api('history', {room:key, before});
      if (external) data.messages=data.messages.map((m,i)=>({...m,room:key,seq:i+1,external:true,sender:m.direction==='in'?null:owner}));
      if (signal.aborted || pages.get(key) !== cache) return;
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
    mobileThreadOpen = true;
    archiveRoom = key;
    openSheet('archive', `授权回顾 · ${current().name}`, {owner:selected});
    sessionOptions();
    loadHistory(archiveRoom, true, true);
  }
  click('role-history', () => openHistory());
  // The merged Web transcript has no room key, receipts or send route. Keep
  // it out of the local session caches, where sequence numbers are local.
  function clearLetters() {
    if (!letters) return;
    letters.controller.abort();
    letters = undefined;
    $('letters-list').replaceChildren();
    $('letters-source').replaceChildren();
    text('letters-title',''); text('letters-status','');
    show('letters-older',false); show('letters',false); show('conversation',!!room());
  }
  function returnToChat() {
    clearLetters(); render();
    $(mobileChatQuery.matches ? 'thread-more' : 'review').focus();
  }
  function openLetters(source = null) {
    if (!current() || publicChat) return;
    if (!current().historyVersion) return problem('暂时无法确认回顾权限，请刷新重试。');
    if (!letters) positions.set(room(),readingPosition($('scroll')));
    letters?.controller.abort();
    letters = {id:selected,room:room(),version:current().historyVersion,source,cursor:null,controller:new AbortController()};
    $('letters-list').replaceChildren();
    if (!source) $('letters-source').value = '';
    if (!$('letters-source').length) options('letters-source',[['','全部来源']],'');
    text('letters-title',`${current().name} · 只读回顾`);
    show('letters-older',false); show('conversation',false); show('letters',true);
    controls();
    readLetters();
    $('letters-source').focus();
  }
  async function readLetters() {
    const page = letters;
    if (!page || page.busy) return;
    const {id,source,cursor,controller} = page;
    page.busy = true;
    $('letters-older').disabled = true;
    text('letters-status','正在读取私聊记录…');
    try {
      if (offline) throw Error('offline');
      const data = await request(signal,'world/history',{id,source,cursor},controller.signal);
      if (letters !== page || signal.aborted) return;
      const {messages,sources,chronology,unavailable} = data;
      const labels = new Map(sources.map(({ref,name},i) => [ref,
        sources.some((s,j) => j !== i && s.name === name) ? `${name} · ${i+1}` : name]));
      if (source && !labels.has(source) || !Array.isArray(messages) || messages.some(m => !labels.has(m.source) ||
          source && m.source !== source || !['owner','friend'].includes(m.sender)) ||
          data.cursor !== null && (!data.cursor || data.cursor === cursor || !messages.length)) throw Error('history');
      options('letters-source',[['','全部来源'],...labels],source || '');
      const scroll = $('letters-scroll'), list = $('letters-list');
      const offset = scroll.scrollHeight - scroll.scrollTop;
      const group = document.createDocumentFragment();
      let previous;
      for (const m of messages) {
        if (!previous || previous.segment !== m.segment) {
          group.append(node('p','letter-origin',labels.get(m.source)));
        }
        group.append(bubble({sender:m.sender === 'owner' ? null : id,text:m.text,at:m.at,seq:m.seq}));
        previous = m;
      }
      if (cursor && previous && previous.segment === page.firstSegment) list.firstChild.remove();
      if (messages.length) page.firstSegment = messages[0].segment;
      list.prepend(group);
      page.cursor = data.cursor;
      page.busy = false;
      $('letters-older').disabled = false;
      show('letters-older',!!page.cursor);
      text('letters-status',[unavailable && '部分来源暂不可查。',chronology === 'residence' && '按居住段排列，跨地时间可能不准确。',
        !list.childElementCount && '暂无可查看的私聊记录。'].filter(Boolean).join(' '));
      scroll.scrollTop = scroll.scrollHeight - (cursor ? offset : 0);
      if (cursor) scroll.focus({preventScroll:true});
    } catch {
      if (letters !== page || signal.aborted) return;
      controller.abort();
      $('letters-list').replaceChildren(); $('letters-source').replaceChildren();
      show('letters-older',false);
      text('letters-status','暂时无法确认查看权限或记录已更新，请重新读取。');
    }
  }
  for (const id of ['review','info-review']) click(id, () => {
    if (!worldHeaders.get(signal)?.['x-ema-world']) return openHistory();
    if (modal) closeSheet();
    openLetters();
  });
  on('letters-source','change',() => openLetters($('letters-source').value || null));
  click('letters-older',readLetters);
  click('letters-reload',() => openLetters());
  click('letters-return',returnToChat);
  click('letters-local',() => { returnToChat(); openHistory(); });
  on('letters','keydown',e => { if (e.key === 'Escape' && !e.isComposing) returnToChat(); });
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

  // I11 · The target owns the menu. Neither a card nor a local persona ID is a traveller.
  const transferTitle = '让已有朋友穿越';
  const transferPanel = node('section','stack');
  const transferMenu = node('div','inline transfer-menu');
  const welcomeMenu = node('div','inline transfer-menu');
  const retryTransfers = new Map(); // Exact commands only while viewing this world; never persist them.
  if (otherWorlds.length) {
    $('add').title = '添加朋友';
    $('add').setAttribute('aria-label','添加朋友');
    for (const id of ['invite','add-role']) $(id).lastChild.textContent = '添加朋友';
    transferPanel.id = 'transfer';
    transferPanel.hidden = true;
    $('persona').after(transferPanel);
    $('cards').prepend(transferMenu);
    $('cards').append(node('h3','design-person','自己设计角色'));
    $('visit-public').before(welcomeMenu);
  }
  async function transferPreview() {
    const view = await api('world/transfer/preview');
    const headers = worldHeaders.get(signal);
    if (view.target?.worldInstanceId !== worldInstanceId || view.target.scope !== headers['x-ema-scope'] ||
        String(view.target.runGeneration) !== headers['x-ema-generation'] || ![view.candidates,view.landings,view.pending].every(Array.isArray))
      throw Error('stale-view');
    return view;
  }
  async function loadTransfers(menu) {
    const loading = node('small','','正在查看穿越进度…');
    loading.role = 'status';
    menu.replaceChildren(loading);
    try {
      const view = await transferPreview();
      if (signal.aborted || !loading.isConnected) return;
      menu.replaceChildren();
      for (const [i,status] of view.pending.entries()) {
        const suffix = view.pending.length > 1 ? ` · ${i+1}` : '';
        menu.append(button('穿越待恢复'+suffix,() => openTransfer(view,status),'outline'));
      }
      if (view.candidates.length && view.landings.length) {
        const start = button(transferTitle,() => openTransfer(view),'outline');
        start.prepend(icon('map'));
        menu.append(start);
      } else if (!view.landings.length) menu.append(node('small','','这里暂时没有可用的落点。'));
      if (otherWorlds.some(w => ['paused','archived'].includes(w.mode)))
        menu.append(node('small','','暂停或封存的世界需要先恢复运行，朋友才能穿越。'));
      controls();
    } catch (e) {
      if (signal.aborted || !loading.isConnected) return;
      if (e.status === 404) return menu.replaceChildren(); // Older previews have no transfer routes.
      menu.replaceChildren(node('small','',e.code === 'PAUSED' ? '请先恢复两个世界的运行。' : '暂时无法查看穿越进度。'),
        button('重新查看',() => loadTransfers(menu)));
    }
  }
  function openTransfer(view, pending) {
    if (pendingFile || writing || modal?.training) return;
    const previous = modal;
    const back = button(previous ? '返回添加朋友' : '取消',() => {
      if (!previous) return closeSheet();
      transferPanel.replaceChildren();
      openSheet('persona','添加朋友',previous);
      if (sheet.changed) loadTransfers(transferMenu);
      (transferMenu.querySelector('button') || $('close')).focus();
    },'outline');
    const statusLine = node('p','transfer-progress');
    statusLine.role = 'status';
    openSheet('transfer',pending ? '穿越待恢复' : transferTitle);
    const sheet = modal;
    const renderPanel = (...parts) => {
      transferPanel.replaceChildren(...parts,statusLine);
      transferPanel.closest('.sheet-body').scrollTop = 0;
      controls();
    };
    function landing(places, title, submit, cancel = back) {
      const resume = !!pending;
      const select = node('select');
      select.id = 'transfer-place';
      if (resume) select.add(new Option('请选择新的落点',''));
      for (const place of places) select.add(new Option(place.name,place.id));
      select.onchange = controls;
      const confirm = button(title,() => {
        if (!confirm.disabled && select.value) submit(select.value);
      },'primary');
      confirm.id = 'confirm-transfer';
      return [node('label','',resume ? '改选落点' : '落点',select),node('div','inline actions',cancel,confirm)];
    }
    const choiceLabel = {
      none:'尚无提议', introduced:'已介绍目的地', proposed:'本人主动提出', invited:'已邀请 · 尚未答复',
      accepted:'本人已接受邀请', deferred:'本人决定稍后再说', withdrawn:'本人已撤回', declined:'本人已拒绝',
      expired:'提议已过期', revoked:'提议已撤销',
    };
    function choiceStatus(choice) {
      if (!choice || !Object.hasOwn(choiceLabel,choice.status) || !Number.isSafeInteger(choice.version)) return;
      if (['proposed','accepted','introduced','invited','deferred'].includes(choice.status) &&
          choice.expiresAt !== null && !(choice.expiresAt > Date.now())) return 'expired';
      return choice.status;
    }
    // Proposals never enter transfer recovery. No timers, automatic invites
    // or conversion of an unanswered invitation to a management operation.
    async function updateChoice(c, action) {
      if (writing || offline || signal.aborted || modal !== sheet) return;
      writing = true; epoch++; sheet.changed = true;
      statusLine.textContent = action ? '正在提交…' : '正在查看最新意愿…';
      controls();
      try {
        const {source,ref,generation,choice} = c;
        if (action) {
          const result = await api('world/proposal',{requestId:crypto.randomUUID(),source,target:view.target,ref,generation,action,version:choice.version});
          if (signal.aborted) return;
          if (!choiceStatus(result) || result.version <= choice.version) throw Error('proposal');
          c.choice = result;
        } else {
          const next = await transferPreview();
          if (signal.aborted) return;
          if (!next.landings.length || !next.candidates.some(x=>x.ref===ref)) throw Error('stale-view');
          view = next;
        }
        preview(ref);
      } catch (error) {
        if (signal.aborted) return;
        renderPanel(node('p','warning',error.conflict || error.message==='stale-view'
          ? '朋友或世界已变化，请返回重新查看。' : '暂时无法确认提议状态，请返回核对，不要重复提交。'),back);
      } finally {
        if (!signal.aborted) {
          writing = false; statusLine.textContent = ''; controls(); focusTransfer();
        }
      }
    }
    function preview(selectedRef) {
      const choose = node('select');
      choose.id = 'transfer-friend';
      const details = node('div','stack');
      details.setAttribute('aria-live','polite');
      // Match the identifiers in the library and contact list. Names alone
      // cannot identify a friend when two worlds use the same preset.
      const friend = c => c.localId ? `${c.name} · ${c.localId}` : c.name;
      const origin = c => `${c.sourceName} · ${c.source.worldInstanceId.slice(0,8)}`;
      for (const [i,c] of view.candidates.entries()) choose.add(new Option(`${friend(c)} · ${origin(c)}`,String(i)));
      if (selectedRef) choose.selectedIndex = view.candidates.findIndex(c=>c.ref===selectedRef);
      choose.onchange = () => {
        const c = view.candidates[choose.selectedIndex];
        // Unfinished includes paused work. Never claim the friend is doing it right now.
        const names = {read:'阅读',rest:'休息',sleep:'睡眠',focus:'持续观察',joint:'共同活动'};
        const activityNames = c.activities.map(a => Object.hasOwn(names,a) ? names[a] : '其他活动');
        const route = node('div','paper transfer-route',node('strong','',friend(c)),
          node('div','',icon('map'),node('span','',`从「${origin(c)}」前往「${view.targetName} · ${view.target.worldInstanceId.slice(0,8)}」`)),
          node('p','',`未完成活动：${activityNames.join('、') || '无'}`),
          node('p','',`留在原地的物品：${c.items.join('、') || '无'}`));
        const {source,ref,generation,choice} = c;
        const status = choiceStatus(choice);
        const impact = node('p','','朋友会离开原世界，带着记忆和身体状态来到这里。原世界会继续运行。');
        function confirmMove(confirmation) {
          const voluntary = confirmation === 'voluntary';
          const cancel = button('返回上一步',() => { choose.onchange(); choose.focus(); },'outline');
          const warning = voluntary ? node('p','paper',`${choiceLabel[status]}。仅限这次迁居，提交时会再次核实本人意愿。`)
            : node('p','warning','管理迁居将直接改变居住地，即使朋友未同意或已拒绝。操作将记为管理决定，不代表本人意愿。');
          details.replaceChildren(route,impact,warning,...landing(view.landings,voluntary ? '确认自愿迁居' : '确认管理迁居',placeId => {
            if (voluntary && choiceStatus(choice) !== status) return choose.onchange();
            run({path:'world/transfer',body:{source,target:view.target,ref,generation,requestId:crypto.randomUUID(),placeId,
              confirmation,...(voluntary && {proposalRef:choice.proposalRef})}});
          },cancel));
          controls(); $('transfer-place').focus();
        }
        const actions = node('div','inline actions');
        const info = node('section','stack-sm transfer-choice',node('div','row',
          node('strong','',status ? choiceLabel[status] : '暂不支持征询意愿'),button('刷新意愿',() => updateChoice(c))));
        if (status) {
          if (['none','revoked','declined','withdrawn','expired'].includes(status)) {
            actions.append(button('介绍目的地',()=>updateChoice(c,'introduce'),'outline'),
              button('发出邀请',()=>updateChoice(c,'invite'),'outline'));
            info.append(node('small','','介绍后，朋友可以主动提出迁居。邀请只发送一次，未答复不算同意。新提议会替换原提议。'));
          } else {
            if (Number.isFinite(choice.expiresAt)) info.append(node('small','',`有效期至 ${stamp(choice.expiresAt/1000)}`));
            if (status === 'introduced') actions.append(button('发出邀请',()=>updateChoice(c,'invite'),'outline'));
            if (['proposed','accepted'].includes(status) && typeof choice.proposalRef === 'string' && choice.proposalRef)
              actions.append(button('办理自愿迁居',()=>confirmMove('voluntary'),'primary'));
            actions.append(button(status==='introduced' ? '撤回介绍' : '撤销提议',()=>updateChoice(c,'revoke'),'outline'));
          }
        } else info.append(node('small','','这位朋友当前无法通过工坊表达迁居意愿，不能办理自愿迁居。'));
        info.append(actions);
        details.replaceChildren(route,impact,info,node('div','row transfer-admin',back,
          button('管理迁居',()=>confirmMove('administrative'),'outline')));
        controls();
      };
      choose.onchange();
      renderPanel(node('label','','选择朋友',choose),details);
    }
    function moveLabel({cause}) {
      return cause === 'administrative' ? '管理迁居' : cause === 'voluntary' ? '自愿迁居' : '穿越';
    }
    function progress(status, places) {
      pending = status;
      text('sheet-title','穿越待恢复');
      const {issue,transferId,version,stage} = status;
      const stages = {PREPARED:'正在准备离开',IN_TRANSIT:'正在穿越',DEPARTED:'已离开原世界',STAGED:'正在准备到达',
        ASSIGNED:'正在核对落点',ARRIVED:'正在核对到达记录'};
      const heading = node('strong','',`${moveLabel(status)} · ${view.targetName} · ${Object.hasOwn(stages,stage) ? stages[stage] : '等待核对'}`);
      const check = button('查询进度',() => run());
      if (issue === 'LANDING_REQUIRED' && places.length) {
        renderPanel(node('div','row transfer-stage',heading,check),node('p','warning','原落点已不可用，请在这里重新选择落点。'),
          ...landing(places,'确认改选落点',placeId => run({path:'world/transfer/resume',body:{transferId,version,requestId:crypto.randomUUID(),placeId}})));
      } else {
        const review = issue === 'PENDING_DELIVERY' && status.review;
        const message = review?.residents ? `原世界另有 ${review.residents} 位朋友的 ${review.count} 条旧记录待核对，其中 ${review.filtered} 条因权限变化将被过滤。本次只补齐他们各自的经历，之后再确认穿越朋友的记录。`
          : review ? `离开前有 ${review.count} 条旧记录待核对。继续后会按原回执补齐经历，其中 ${review.filtered} 条因权限变化将被过滤。不会重新执行过去的动作。`
          : issue === 'LANDING_REQUIRED' ? '目前没有可用的落点，请稍后查询进度。'
          : issue === 'PENDING_DELIVERY' ? '离开前的经历还没整理完，朋友尚未到达。'
          : issue === 'NEEDS_ATTENTION' ? '这次穿越需要人工核对。请联系管理员，核对完成后再查询进度。'
          : '这次穿越还需核对，请稍后查询进度，不要重新发起穿越。';
        const actions = node('div','inline actions',back);
        if (issue === 'PENDING_DELIVERY') {
          const original = review ? undefined : retryTransfers.get(transferId);
          const retry = button(review?.residents ? '确认补齐留在原世界的朋友记录' : review ? '确认补齐并继续交接' : original ? '按原单重试' : '继续交接',() => run(original ?? {
            path:'world/transfer/resume',body:{requestId:crypto.randomUUID(),transferId,version,...(review && {deliveryProof:review.proof})},
          }),'primary');
          retry.id = 'retry-transfer';
          actions.append(retry);
        }
        renderPanel(node('div','row transfer-stage',heading,check),node('p',issue === 'NEEDS_ATTENTION' ? 'warning' : '',message),
          ...(review?.unavailable ? [node('p','warning',`另有 ${review.unavailable} 位朋友的记录需要单独核对，本次不会改动。`)] : []),actions);
      }
    }
    async function run(command) {
      if (writing || signal.aborted || modal !== sheet || (command && offline)) return;
      writing = true;
      epoch++;
      problem('');
      sheet.changed = true;
      statusLine.textContent = command ? '正在办理穿越…' : '正在查询进度…';
      controls();
      let done = false;
      try {
        const status = command ? await api(command.path,command.body)
          : await api('world/transfer/status?transferId='+encodeURIComponent(pending.transferId));
        if (signal.aborted) return;
        const {transferId,stage,issue} = status;
        if (command?.body.confirmation && status.cause !== command.body.confirmation) throw Error('status');
        if (typeof transferId !== 'string' || !transferId || (pending && pending.transferId !== transferId) || !Number.isSafeInteger(status.version)) throw Error('status');
        if (issue === 'PENDING_DELIVERY' && command?.path === 'world/transfer') retryTransfers.set(transferId,command);
        else if (issue !== 'PENDING_DELIVERY') retryTransfers.delete(transferId);
        done = stage === 'DONE' && issue === null;
        if (done) {
          statusLine.textContent = '正在更新目标世界…';
          const data = await api('state');
          if (signal.aborted) return;
          checkScope(data);
          checkSnapshot(data,state);
          sheet.changed = false;
          closeSheet();
          apply(data);
          toast(`${moveLabel(status)}完成，已到达「${view.targetName}」。`);
        } else {
          pending = status;
          const fresh = issue === 'LANDING_REQUIRED' ? await transferPreview() : view;
          if (!signal.aborted) progress(status,fresh.landings);
        }
      } catch (e) {
        if (signal.aborted) return;
        const message = done ? '穿越已完成，但未能更新居民列表，请重新查看目标世界。'
          : e.code === 'DELIVERY_REVIEW_REQUIRED' ? '这位朋友的经历需要核对，仍在原世界，尚未发起穿越。'
          : e.code === 'PAUSED' ? '请先将两个世界恢复为正常或节能运行。'
          : e.conflict ? '朋友或世界的状态已变化，请重新查看并确认。'
          : pending ? '暂时无法核对这次穿越，请稍后查询进度。' : '穿越结果尚未确认，请先查看目标世界，不要重复提交。';
        const action = pending && !done ? button('查询进度',() => run(),'outline')
          : button('查看目标世界',() => enter(worldInstanceId),'outline');
        renderPanel(node('p','warning',message),node('div','inline actions',back,action));
      } finally {
        if (!signal.aborted) {
          writing = false;
          statusLine.textContent = '';
          controls();
          if (modal === sheet) focusTransfer();
        }
      }
    }
    function focusTransfer() {
      (transferPanel.querySelector('select') || transferPanel.querySelector('button')).focus();
    }
    if (pending) progress(pending,view.landings);
    else preview();
    focusTransfer();
  }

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
    openSheet('persona', edit ? '编辑资料' : otherWorlds.length ? '添加朋友' : '创建角色', {edit, owner:p?.id, avatar:p?.avatar || ''});
    if (otherWorlds.length && !edit) loadTransfers(transferMenu);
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
      if (submitter !== $('save-only')) { mobileThreadOpen = true; navigate('chat'); }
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
  function actorSummary(a) {
    return `${name(a.id)}（${actorActivityDetail(a)}）`;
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
      if (visitors.length) mark.append(node('small','',visitors.map(actorSummary).join('、')));
      mark.setAttribute('aria-pressed',spot === p.id);
      graph.append(mark);
    }
    $('map').replaceChildren(graph);
  }
  function itemState(item) {
    const parts = [];
    if (typeof item.opened === 'boolean') parts.push(item.opened ? '已打开' : '已关闭');
    if (item.transparent === true) parts.push('透明');
    if (item.kind === 'panel' && Array.isArray(item.sights) && item.sights.length) parts.push(`可见：${item.sights.join('、')}`);
    if (item.portions != null) parts.push(item.capacity != null
      ? `水量 ${item.portions}/${item.capacity} 份` : `${item.portions} 份`);
    if (item.state && typeof item.state.lit === 'boolean') {
      parts.push(item.state.lit ? '已开灯' : '已关灯');
    } else if (typeof item.hydrated === 'boolean') {
      parts.push(item.hydrated ? '已浇水' : '未浇水');
      if (typeof item.stage === 'string' && Object.hasOwn(plantStages, item.stage)) {
        parts.push(plantStages[item.stage]);
      }
      if (Number.isSafeInteger(item.waterUnits)) parts.push(`水量 ${item.waterUnits} 份`);
    } else if (item.template === 'planter' && typeof item.stage === 'string' && Object.hasOwn(plantStages, item.stage)) {
      parts.push(plantStages[item.stage]);
    } else if (item.template === 'bulletin') {
      const count = Number.isSafeInteger(item.occupied) ? item.occupied : (Array.isArray(item.bulletins) ? item.bulletins.length : 0);
      parts.push(Number.isSafeInteger(item.capacity) ? `公告 ${count}/${item.capacity}` : `公告 ${count} 条`);
    } else if (item.template === 'noteboard') {
      const count = Number.isSafeInteger(item.occupied) ? item.occupied : (Array.isArray(item.notes) ? item.notes.length : 0);
      parts.push(Number.isSafeInteger(item.capacity) ? `留言 ${count}/${item.capacity}` : `留言 ${count} 条`);
    } else if (Number.isSafeInteger(item.occupied) && Number.isSafeInteger(item.capacity)) {
      if (item.template === 'shelf') {
        parts.push(`已放 ${item.occupied}/${item.capacity}`);
      } else if (item.template === 'storage' || (item.kind === 'storage' && !item.template)) {
        parts.push(`已存 ${item.occupied}/${item.capacity}`);
      } else if (!item.template || ['seat','bed','desk'].includes(item.template)) {
        parts.push(`已占用 ${item.occupied}/${item.capacity}`);
      } else {
        parts.push(`容量 ${item.capacity}`);
      }
    }
    if (Array.isArray(item.contents)) {
      const names = item.contents.map(c => c?.name).filter(Boolean);
      parts.push(names.length ? `内含：${names.join('、')}` : '暂无物品');
    }
    if (Array.isArray(item.occupants) && item.occupants.length) {
      parts.push(`占用：${item.occupants.join('、')}`);
    }
    if (item.surfaceState === 'wet') parts.push('表面湿润');
    else if (item.surfaceState === 'damp') parts.push('微潮');
    return parts.join(' · ');
  }
  function notePreview(notes) {
    if (!Array.isArray(notes) || !notes.length) return '';
    const latest = notes[notes.length - 1];
    const author = typeof latest?.authorName === 'string' && latest.authorName.trim() ? latest.authorName.trim() : '';
    const raw = typeof latest?.text === 'string' ? latest.text.replace(/\s+/g, ' ').trim() : '';
    const snippet = raw.length > 20 ? `${raw.slice(0, 20)}…` : raw;
    if (author && snippet) return `最新：${author}「${snippet}」`;
    if (snippet) return `最新：「${snippet}」`;
    return author ? `最新：${author}` : '';
  }
  function noteCard(entry) {
    const author = typeof entry?.authorName === 'string' && entry.authorName.trim() ? entry.authorName.trim() : '未知角色';
    const when = Number.isFinite(entry?.createdAt) ? stamp(entry.createdAt) : '未知时间';
    const body = typeof entry?.text === 'string' ? entry.text : '';
    return node('div', 'note-card',
      node('div', 'note-head',
        node('strong', 'note-author', author),
        node('small', 'note-time', when)),
      node('p', 'note-text', body));
  }
  function bulletinPreview(bulletins) {
    if (!Array.isArray(bulletins) || !bulletins.length) return '';
    const items = bulletins.slice(0, 2).map(entry => {
      const title = typeof entry?.title === 'string' && entry.title.trim() ? `【${entry.title.trim()}】` : '';
      const raw = typeof entry?.text === 'string' ? entry.text.replace(/\s+/g, ' ').trim() : '';
      const snippet = raw.length > 18 ? `${raw.slice(0, 18)}…` : raw;
      return `${title}${snippet}`;
    }).filter(Boolean);
    return items.length ? `预览：${items.join('；')}` : '';
  }
  function bulletinCard(entry) {
    const title = typeof entry?.title === 'string' && entry.title.trim() ? entry.title.trim() : '';
    const at = Number.isFinite(entry?.updatedAt) ? entry.updatedAt : entry?.createdAt;
    const edited = Number.isFinite(entry?.updatedAt) && Number.isFinite(entry?.createdAt) && entry.updatedAt > entry.createdAt;
    const when = Number.isFinite(at) ? `${stamp(at)}${edited ? ' · 已修改' : ''}` : '未知时间';
    const body = typeof entry?.text === 'string' ? entry.text : '';
    const editBtn = button('修改', () => openBulletinModal(entry), 'outline bulletin-edit-btn');
    editBtn.dataset.bulletinEdit = entry.noticeId;
    const eraseBtn = button('擦除', () => openBulletinEraseConfirm(entry), 'outline danger bulletin-erase-btn');
    eraseBtn.dataset.bulletinErase = entry.noticeId;
    const head = node('div', 'bulletin-head',
      ...(title ? [node('strong', 'bulletin-title', title)] : []),
      node('small', 'bulletin-time', when));
    return node('div', 'bulletin-card',
      head,
      node('p', 'bulletin-text', body),
      node('div', 'bulletin-actions', editBtn, eraseBtn));
  }
  const planStatusClasses = new Set(['active','wish','intention','scheduled','completed','blocked','cancelled','canceled','expired']);
  function planRecord(e) {
    const raw = String(e.status || '').toLowerCase();
    const cls = planStatusClasses.has(raw) ? (raw === 'canceled' ? 'cancelled' : raw) : 'other';
    return node('div','record plan-record',
      node('div','plan-head',
        node('small','',`${name(e.personaId)} · ${stamp(e.at)}`),
        node('span',`plan-status plan-${cls}`,label(e.status))),
      node('p','',e.text));
  }
  function renderWorld() {
    const {tick,places,actors,items,events,plans,environment} = state.world;
    const env = environment?.enabled ? environment : null;
    const envTick = Number.isFinite(env?.tick) ? env.tick : tick;
    const envKey = env ? [true, env.phase ?? null, env.lightLevel ?? null, env.weather ?? null] : null;
    const kitchen = place('kitchen');
    if (worldHeaders.get(signal)?.['x-ema-world']) show('kitchen-supply',Boolean(kitchen));
    const stock = {food:0,water:0};
    for (const item of items) {
      if (item.placeId === 'kitchen' && Object.hasOwn(stock,item.kind) && Number.isSafeInteger(item.portions) && item.portions > 0)
        stock[item.kind] += item.portions;
    }
    text('kitchen-stock',kitchen?.light === true ? `当前可见：食物 ${stock.food} 份 · 饮水 ${stock.water} 份` : '暂时看不到地面库存');
    const before = spot;
    const followed = place(actor()?.placeId);
    if ($('follow').checked) spot = followed?.id;
    else if (!place(spot)) spot = places[0]?.id;
    const p = place(spot);
    const tod = env && Object.hasOwn(phaseLabels, env.phase) ? phaseLabels[env.phase] : timeOfDayLabel(envTick);
    const weather = env && Object.hasOwn(weatherLabels, env.weather) ? weatherLabels[env.weather] : '';
    const litCount = places.filter(site => site.light === true).length;
    const facilitiesList = Array.isArray(state.world.facilities)
      ? state.world.facilities
      : items.filter(i => i.kind === 'facility');
    const envSummary = weather ? `${tod} · ${weather}` : tod;
    text('world-time', `世界视图 · ${stamp(envTick)}（${envSummary}） · ${places.length} 处地点`);
    $('world-eco').replaceChildren(
      node('span','eco-pill tod',`时段 · ${tod}`),
      ...(weather ? [node('span',`eco-pill weather weather-${env.weather}`,`天气 · ${weather}`)] : []),
      node('span','eco-pill lit',`有光照地点 ${litCount}/${places.length}`),
      node('span','eco-pill actors',`活跃在场 ${actors.length} 人`),
      node('span','eco-pill facs',`可用设施 ${facilitiesList.length} 处`),
    );
    $('follow').disabled = !followed && !$('follow').checked;
    for (const [id,visible] of [['map',!list],['list',list]]) {
      show(id === 'map' ? 'map' : 'entities', visible);
      $(id+'-tab').setAttribute('aria-pressed',visible);
    }
    const worldBooks = Array.isArray(state.world.books) ? state.world.books : [];
    const booksById = new Map(worldBooks.map(b => [b.id, b]));
    if (changed('world',[places, actors, items, worldBooks, members(), envKey])) {
      if (places.length) mapGraph(places);
      else $('map').replaceChildren(empty('还没有可见地点。'));
      const entities = [];
      for (const site of places) {
        const group = node('div','entity');
        const title = button(tile(site), () => locate(site.id));
        title.append(site.name);
        group.append(title);
        const rName = placeRegionName(site);
        const lightText = site.light === false ? '当前无光照' : null;
        const sightText = Array.isArray(site.sights) && site.sights.length ? `直面：${site.sights.join('、')}` : null;
        const shelterText = typeof site.sheltered === 'boolean' ? (site.sheltered ? '室内避雨' : '户外露天') : null;
        const content = [rName, site.region, lightText, shelterText, sightText, ...actors.filter(a => a.placeId === site.id).map(actorSummary),
          ...items.filter(i => i.placeId === site.id).map(i => {
            const isBulletin = i.template === 'bulletin' || Array.isArray(i.bulletins);
            const stateText = isBulletin
              ? `公告 ${Number.isSafeInteger(i.occupied) ? i.occupied : (Array.isArray(i.bulletins) ? i.bulletins.length : 0)}/${i.capacity ?? 12} 条`
              : itemState(i);
            const bookMeta = booksById.get(i.id);
            const bookText = bookMeta && Number.isSafeInteger(bookMeta.pagesCount) ? `${bookMeta.pagesCount} 页` : '';
            const extra = isBulletin
              ? bulletinPreview(i.bulletins)
              : (i.template === 'noteboard' || Array.isArray(i.notes)) ? notePreview(i.notes) : '';
            const summary = [bookText, stateText, extra].filter(Boolean).join(' · ');
            return summary ? `${i.name}（${summary}）` : i.name;
          })].filter(Boolean);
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
    if (!p) { fingerprints.delete('detail'); $('detail').replaceChildren(empty($('follow').checked ? '暂无可见位置' : '选择一个地点查看详情。')); }
    else if (changed('detail',[p,actors,items,places,worldBooks,members(),envKey])) {
      const detail = $('detail');
      const rId = placeRegionId(p);
      const rName = placeRegionName(p);
      const eyebrow = node('small','eyebrow',[p.region,label(p.kind || 'place'),typeof p.light === 'boolean' && (p.light ? '有光照' : '当前无光照')].filter(Boolean).join(' · '));
      const metaRow = node('div','place-meta-row',eyebrow);
      metaRow.append(node('span',`place-region region-${rId}`,rName));
      if (typeof p.sheltered === 'boolean') {
        metaRow.append(node('span',`place-shelter ${p.sheltered ? 'indoor' : 'outdoor'}`,p.sheltered ? '室内避雨' : '户外露天'));
      }
      if (p.light === false) {
        metaRow.append(node('span','place-light dark','当前无光照'));
      }
      if (Array.isArray(p.sights) && p.sights.length) {
        metaRow.append(node('span','place-sight-badge',`直面：${p.sights.join('、')}`));
      }
      const placeSightBtn = button('调整区域与景观', () => openSightConfig(p), 'outline place-sight-btn');
      placeSightBtn.id = 'edit-place-sight';
      detail.replaceChildren(metaRow, node('h2','inline',tile(p),p.name));
      const links = p.neighbors.map(place).filter(Boolean).map(q => button(q.name,() => locate(q.id),'outline'));
      detail.append(node('div','inline',...links.length ? links : ['暂无可见连接'], placeSightBtn));
      const visitors = actors.filter(a => a.placeId === spot).map(a => node('div','inline record',avatar(person(a.id)),
        node('div','',name(a.id),node('small','',actorActivityDetail(a)),node('small','activity-progress',activityProgress(a)))));
      const renderedBookIds = new Set();
      const isProtectedSystem = entry => entry?.template === 'bulletin' ||
        ['town-bulletin', 'square-lamp', 'square-board'].includes(entry?.id) ||
        entry?.removeBlockedReason === '系统固有核心设施不可移除';
      const makeReviseBtn = book => {
        const b = button('续写/修订', () => openBookRevision(book), 'outline revise-book-btn');
        b.dataset.reviseBook = book.id;
        return b;
      };
      const makeSightBtn = panelItem => {
        const b = button('设定视野', () => openSightConfig(p, panelItem), 'outline sight-config-btn');
        b.dataset.panelSight = panelItem.id;
        return b;
      };
      const makeRemoveBtn = entry => {
        const b = button('移除', () => openRemoveEntityConfirm(entry, p), 'outline danger remove-entity-btn');
        b.dataset.removeEntity = entry.id;
        return b;
      };
      const makeRemoveBlockedNote = entry => (!entry || entry.removable !== false || isProtectedSystem(entry) || !entry.removeBlockedReason)
        ? null : node('small', 'remove-blocked-hint', entry.removeBlockedReason);
      const objects = items.filter(i => i.placeId === spot).map(i => {
        const kindLabel = i.template && Object.hasOwn(labels,i.template)
          ? label(i.template)
          : (Object.hasOwn(labels,i.kind) ? label(i.kind) : '物品');
        const bookMeta = booksById.get(i.id);
        const isPanel = i.kind === 'panel';
        const panelSightMissing = isPanel && (!Array.isArray(i.sights) || !i.sights.length);
        const headSummary = [kindLabel, bookMeta?.pagesCount ? `${bookMeta.pagesCount} 页 · 修订 v${bookMeta.contentRevision ?? 1}` : '', itemState(i), panelSightMissing ? '暂未绑定窗外景观' : ''].filter(Boolean).join(' · ');
        const headMain = node('div', 'item-head-main', tile(i), node('span', 'item-name', i.name), node('small', '', headSummary));
        const head = node('div', 'inline item-head', headMain);
        const blockedNote = makeRemoveBlockedNote(i);
        if (i.template === 'bulletin' || Array.isArray(i.bulletins)) {
          const bulletins = Array.isArray(i.bulletins) ? i.bulletins : [];
          const count = Number.isSafeInteger(i.occupied) ? i.occupied : bulletins.length;
          const cap = Number.isSafeInteger(i.capacity) ? i.capacity : 12;
          headMain.append(node('span', 'bulletin-readonly-badge', '世界公告 · 角色只读'));
          const addBtn = button('发布公告', () => openBulletinModal(null, i), 'outline bulletin-add-btn');
          addBtn.dataset.bulletinAdd = 'true';
          addBtn.disabled = count >= cap;
          head.append(addBtn);
          const listBox = node('div', 'bulletin-list',
            ...(bulletins.length ? bulletins.map(bulletinCard) : [node('p', 'bulletin-empty', '暂无世界公告')]));
          return node('div', 'record bulletin-record', head, listBox);
        }
        if (i.template === 'noteboard' || Array.isArray(i.notes)) {
          if (i.removable === true) head.append(makeRemoveBtn(i));
          const notes = Array.isArray(i.notes) ? i.notes : [];
          const notesBox = node('div', 'noteboard-notes',
            ...(notes.length ? notes.map(noteCard) : [node('p', 'noteboard-empty', '暂无留言')]));
          return node('div', 'record noteboard-record', head, ...(blockedNote ? [blockedNote] : []), notesBox);
        }
        if (i.kind === 'book' || bookMeta) {
          const bookInfo = bookMeta || { id: i.id, name: i.name, pagesCount: null, contentRevision: 1 };
          renderedBookIds.add(bookInfo.id);
          const actions = node('div', 'item-actions', makeReviseBtn(bookInfo));
          if (i.removable === true) actions.append(makeRemoveBtn(i));
          head.append(actions);
          return node('div', 'record book-record', head, ...(blockedNote ? [blockedNote] : []));
        }
        const isContainer = Array.isArray(i.contents) || worldBooks.some(bm => bm.parentId === i.id);
        if (isContainer) {
          if (i.removable === true) head.append(makeRemoveBtn(i));
          const box = node('div', 'container-books');
          const seenInContainer = new Set();
          if (Array.isArray(i.contents)) {
            for (const c of i.contents) {
              if (!c?.id) continue;
              seenInContainer.add(c.id);
              const bm = booksById.get(c.id);
              const childBlocked = makeRemoveBlockedNote(c);
              if (bm) {
                renderedBookIds.add(bm.id);
                const actions = node('div', 'item-actions', makeReviseBtn(bm));
                if (c.removable === true) actions.append(makeRemoveBtn(c));
                box.append(node('div', 'container-book-row',
                  node('div', 'container-book-info',
                    node('span', 'container-book-title', bm.name),
                    node('small', 'container-book-meta', `共 ${bm.pagesCount ?? '?'} 页 · 修订 v${bm.contentRevision ?? 1}`),
                    ...(childBlocked ? [childBlocked] : [])),
                  actions));
              } else {
                const row = node('div', 'container-item-row',
                  node('div', 'container-book-info',
                    node('span', 'container-book-title', c.name || c.id),
                    node('small', 'container-book-meta', c.removeBlockedReason && !isProtectedSystem(c) && c.removable === false ? c.removeBlockedReason : '容器内物品')));
                if (c.removable === true) row.append(makeRemoveBtn(c));
                box.append(row);
              }
            }
          }
          for (const bm of worldBooks) {
            if (bm.parentId === i.id && !seenInContainer.has(bm.id)) {
              seenInContainer.add(bm.id);
              renderedBookIds.add(bm.id);
              box.append(node('div', 'container-book-row',
                node('div', 'container-book-info',
                  node('span', 'container-book-title', bm.name),
                  node('small', 'container-book-meta', `共 ${bm.pagesCount ?? '?'} 页 · 修订 v${bm.contentRevision ?? 1}`)),
                makeReviseBtn(bm)));
            }
          }
          if (box.children.length || blockedNote) {
            return node('div', 'record container-record', head, ...(blockedNote ? [blockedNote] : []), ...(box.children.length ? [box] : []));
          }
          return node('div', 'record container-record', head);
        }
        if (isPanel && i.transparent !== false) {
          const actions = node('div', 'item-actions', makeSightBtn(i));
          if (i.removable === true) actions.append(makeRemoveBtn(i));
          head.append(actions);
          return node('div', 'record panel-record', head, ...(blockedNote ? [blockedNote] : []));
        }
        if (i.removable === true) head.append(makeRemoveBtn(i));
        return node('div', 'record', head, ...(blockedNote ? [blockedNote] : []));
      });
      for (const bm of worldBooks) {
        if (bm.placeId === spot && !renderedBookIds.has(bm.id)) {
          renderedBookIds.add(bm.id);
          const headMain = node('div', 'item-head-main', icon('pin'), node('span', 'item-name', bm.name),
            node('small', '', `书籍 · ${bm.pagesCount ?? '?'} 页 · 修订 v${bm.contentRevision ?? 1}`));
          const head = node('div', 'inline item-head', headMain, makeReviseBtn(bm));
          objects.push(node('div', 'record book-record', head));
        }
      }
      detail.append(node('h3','','在这里的朋友'), ...visitors.length ? visitors : [empty('暂无可见角色')],
        node('h3','','物品'), ...objects.length ? objects : [empty('暂无可见物品')]);
    }
    rows('events',events.map(e => node('div','record',node('small','',stamp(e.at)),e.text)),'暂无可见事件。');
    rows('plans',plans.map(planRecord),'暂无可见计划。');
  }
  click('map-tab', () => { list = false; renderWorld(); });
  click('list-tab', () => { list = true; renderWorld(); });
  on('follow','change',renderWorld);
  // Mirror town.mutate's canonical digest for this owner workbench. The server
  // still authorizes the lookup; keep only the correlation, never raw pages.
  async function worldDigest(kind,body) {
    const sorted = Object.fromEntries(Object.keys(body).sort().map(key => [key,body[key]]));
    const payload = JSON.stringify([worldInstanceId,'owner',kind,sorted]);
    const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
  }
  function validWorldResult(data,pending,version) {
    if (typeof data.receiptId !== 'string' || !data.receiptId || !Number.isSafeInteger(version) || version > data.version) return false;
    if (['build','book','connect','place-sight','bulletin','remove-entity'].includes(pending.kind)) return version > pending.version;
    const {food,water} = data.restocked || {};
    return Number.isSafeInteger(food) && food >= 0 && food <= 72 && Number.isSafeInteger(water) && water >= 0 && water <= 96 &&
      (version > pending.version || version === pending.version && food === 0 && water === 0);
  }
  function restockResult({restocked:{food,water}}) {
    text('restock-result',food || water ? `本次新增：食物 ${food} 份 · 饮水 ${water} 份` : '物资已足量，本次未新增。');
  }
  click('restock', async event => {
    if (writing || restockBusy || event.detail > 1) return;
    if (pendingWorld) return recoverWorld();
    if (offline || !place('kitchen')) return;
    restockBusy = true;
    text('restock-result','');
    try {
      await write('restock',{}, {version:state.version},restockResult);
    } finally {
      restockBusy = false;
      if (!signal.aborted) controls();
    }
  });
  function recoverWorld() {
    const supply = pendingWorld.kind === 'restock';
    const operationMap = { restock: '补给', book: '书籍修订', connect: '连通道路', 'place-sight': '视野与区域设置', bulletin: '公告编辑', 'remove-entity': '移除物品', build: '建设' };
    const operation = operationMap[pendingWorld.kind] || '建设';
    const abandonText = supply ? '放弃核对，查看库存' : pendingWorld.kind === 'build' ? '放弃核对，另建新项目' : '放弃核对，返回世界';
    if (supply) text('restock-result','补给结果未知，请核对原回执。');
    text('recovery-note',`${operation}结果未知。请核对原回执，不要重复${operation}。`);
    text('new-build',abandonText);
    openSheet('build-recovery',`核对${operation}结果`);
  }
  async function checkWorld() {
    const pending = pendingWorld;
    if (!pending || writing || expirePending()) return;
    writing = true;
    epoch++;
    controls();
    problem('');
    try {
      const data = await api('receipt',{requestId:pending.requestId});
      if (signal.aborted || pendingWorld !== pending || expirePending()) return;
      if (Object.hasOwn(data,'recoveryScope')) checkScope(data);
      if (data.requestId !== pending.requestId || data.found !== true || data.kind !== pending.kind ||
          data.recoveryScope !== pending.scope || data.digest !== pending.digest || !validWorldResult(data,pending,data.committedVersion)) {
        return problem(data.found === false ? '暂未查到回执，结果仍未知。' : '回执与原请求不符，结果仍未知。');
      }
      checkSnapshot(data,state);
      clearPending();
      closeSheet();
      offline = false;
      show('notice',false);
      apply(data);
      text('receipt',`回执 ${data.receiptId}`);
      if (pending.kind === 'restock') restockResult(data);
      const toastMap = {
        restock: '已核对补给回执。',
        book: '已核对原回执，书籍修订已提交。',
        connect: '已核对原回执，道路已连通。',
        'place-sight': '已核对原回执，视野与区域设置已保存。',
        bulletin: '已核对原回执，世界公告已更新。',
        'remove-entity': '已核对原回执，物品已移除。',
        build: '已核对原回执，建设已提交。',
      };
      toast(toastMap[pending.kind] || '已核对原回执，建设已提交。');
    } catch (e) {
      if (!signal.aborted && pendingWorld === pending) problem(`${failure(e)} 操作结果仍未知。`);
    } finally {
      if (!signal.aborted) { writing = false; controls(); }
    }
  }
  click('check-build', checkWorld);
  click('new-build', () => {
    if (!pendingWorld || writing || offline) return;
    const kind = pendingWorld.kind;
    clearPending();
    closeSheet();
    controls();
    if (kind === 'restock') text('restock-result','已停止核对，补给结果仍未知。请先查看库存。');
    else if (kind === 'build') $('build').click();
  });
  const FALLBACK_INGREDIENT_CATALOG = [
    { defId: 'ingredient.jasmine_tea', name: '茉莉花茶', group: 'tea_coffee', groupLabel: '茶饮花草与咖啡', description: '窨制清雅茉莉花香的茶叶，带着柔和花香与茶韵。' },
    { defId: 'ingredient.coffee_bean', name: '烘焙咖啡豆', group: 'tea_coffee', groupLabel: '茶饮花草与咖啡', description: '中深烘焙咖啡豆，散发焦糖与坚果般的微苦醇香。' },
    { defId: 'ingredient.apple', name: '红富士苹果', group: 'fruit', groupLabel: '水果浆果', description: '脆甜多汁的红苹果，果香清甜饱满。' },
    { defId: 'ingredient.strawberry', name: '奶油草莓', group: 'fruit', groupLabel: '水果浆果', description: '饱满红润的甜草莓，果香浓郁微酸带甜。' },
    { defId: 'ingredient.mushroom', name: '白玉鲜菇', group: 'vegetable', groupLabel: '蔬菜菌菇', description: '洁白饱满的鲜蘑菇，带有温润清甜的菌鲜气息。' },
    { defId: 'ingredient.sea_fish', name: '鲜海鲈鱼', group: 'meat_seafood', groupLabel: '海产肉类', description: '银鳞细嫩的海鲈鱼肉，肉质鲜嫩少刺。' },
    { defId: 'ingredient.milk', name: '鲜牛奶', group: 'staple_dairy', groupLabel: '主食乳蛋', description: '香醇顺滑的牧场鲜牛奶，奶香温润。' },
    { defId: 'ingredient.honey', name: '槐花蜂蜜', group: 'seasoning', groupLabel: '调味糖蜜', description: '清亮香甜的槐花蜂蜜，甜润柔和。' },
  ];
  const INGREDIENT_GROUP_ORDER = [
    ['tea_coffee', '茶饮花草与咖啡'],
    ['fruit', '水果浆果'],
    ['vegetable', '蔬菜菌菇'],
    ['meat_seafood', '海产肉类'],
    ['staple_dairy', '主食乳蛋'],
    ['seasoning', '调味糖蜜'],
  ];
  function ingredientCatalog() {
    const list = state.world?.ingredientCatalog;
    return Array.isArray(list) ? list : FALLBACK_INGREDIENT_CATALOG;
  }
  function ingredientById(defId) {
    return ingredientCatalog().find(item => item.defId === defId) || null;
  }
  function ingredientGroups(catalog = ingredientCatalog()) {
    const map = new Map();
    for (const [id, labelText] of INGREDIENT_GROUP_ORDER) {
      if (catalog.some(item => item.group === id)) map.set(id, labelText);
    }
    for (const item of catalog) {
      if (item.group && !map.has(item.group)) map.set(item.group, item.groupLabel || item.group);
    }
    return [['all', '全部类别'], ...map.entries()];
  }
  const templateHints = {
    '': '普通日常物品，可放置在地点中或放入收纳柜，由朋友们自行查看或取用。',
    seat: '供角色坐下休息或阅读，可设置 1–16 人容量。',
    planter: '可由角色取水浇灌的盆栽植物。',
    vessel: '可盛水、倒水或用于浇水的便携容器，按容量计份。',
    storage: '可开合与存放物品的收纳容器，支持设置格位容量。',
    panel: '可开合的透明窗或隔板，不影响通行，可形成跨室视野。',
    bed: '供角色躺下与安睡（同地占床可加速恢复），可设 1–2 容量。',
    lamp: '可开关房间照明；夜间熄灯后房间视野会受限。',
    desk: '可坐下阅读或专心使用的书桌与工作台。',
    cookware: '厨房灶具/茶壶，供角色自主进行轻烹饪与泡饮。',
    cookware_pan: '适合煎、炒、烤、烘焙与无水主食甜点（1–5 槽）。',
    cookware_pot: '适合烧水、煮茶、现煮咖啡、奶茶与煲汤炖菜（1–5 槽）。',
    shelf: '存放与整理书籍的公共书架（仅收书籍）。',
    noteboard: '公开留言板，供角色张贴便条并由到场者自行查看。',
  };
  const consumableHints = {
    ingredient: '烹饪食材不可直接生吃，朋友们可在炒锅/煎烤灶台或水锅/煮茶壶中自由搭配烹饪。',
    food: '可直接食用的即食食物，也可放入收纳柜保存。',
    water: '可直接饮用或盛入容器的饮水补给。',
    vessel: '可随身携带、接水倒水与浇花的盛水容器（支持直放收纳柜）。',
  };
  const modeNamePlaceholders = {
    book: '例如 《海风散文集》',
    fixture: '例如 靠窗长椅、落地暖灯',
    consumable: '例如 茉莉花茶、红富士苹果、清水',
    place: '例如 山海图书馆',
  };
  const buildDraft = {
    mode: 'book',
    fixtureTemplate: 'seat',
    consumableKind: 'ingredient',
    ingredientGroup: 'all',
    ingredientDefId: '',
    nameTouched: false,
    pages: [''],
    sheltered: true,
    shelteredTouched: false,
    regionId: 'town',
    connectIds: [],
    placeSightId: '',
    panelSightId: '',
  };

  function splitTextToPages(rawText, targetChars = 800, maxPages = 50) {
    const normalized = String(rawText ?? '').replace(/\r\n?/g, '\n').trim();
    if (!normalized) return { pages: [], truncated: false };
    const chars = Array.from(normalized);
    const minCut = Math.floor(targetChars * 0.4);
    const pages = [];
    let start = 0;
    while (start < chars.length) {
      if (pages.length >= maxPages) return { pages, truncated: true };
      const remaining = chars.length - start;
      if (remaining <= targetChars) {
        const tail = chars.slice(start).join('').trim();
        if (tail.length <= 1000) {
          if (tail) pages.push(tail);
          break;
        }
      }
      const windowEnd = Math.min(chars.length, start + Math.min(920, targetChars + 80));
      let slice = chars.slice(start, windowEnd).join('');
      while (slice.length > 950 && slice.length > 1) {
        const sChars = Array.from(slice);
        slice = sChars.slice(0, Math.max(1, sChars.length - 40)).join('');
      }
      let cutLen = -1;
      const paraBreak = slice.lastIndexOf('\n\n', Math.min(slice.length, targetChars));
      if (paraBreak >= minCut) cutLen = paraBreak;
      if (cutLen < 0) {
        const lineBreak = slice.lastIndexOf('\n', Math.min(slice.length, targetChars + 40));
        if (lineBreak >= minCut) cutLen = lineBreak;
      }
      if (cutLen < 0) {
        for (let i = Math.min(slice.length - 1, targetChars + 40); i >= minCut; i--) {
          if ('。！？.!?；;'.includes(slice[i])) { cutLen = i + 1; break; }
        }
      }
      if (cutLen < 0) {
        cutLen = Math.min(slice.length, chars.slice(start, start + targetChars).join('').length);
      }
      const rawChunk = slice.slice(0, Math.max(1, cutLen));
      const piece = rawChunk.trim();
      const advanceCount = Array.from(rawChunk).length;
      if (piece) pages.push(piece);
      start += Math.max(1, advanceCount);
      while (start < chars.length && (chars[start] === '\n' || chars[start] === '\r')) start++;
    }
    return { pages, truncated: false };
  }

  function renderPageList({ containerId, pages, maxPages, onChange, onSummary }) {
    const listEl = $(containerId);
    const cards = pages.map((content, idx) => {
      const card = node('div', 'book-page-card');
      const countEl = node('span', 'book-page-count', `${content.length}/1000`);
      const syncCountStyle = len => {
        countEl.textContent = `${len}/1000`;
        countEl.classList.toggle('warn', len === 0 || len > 1000);
      };
      syncCountStyle(content.length);
      const upBtn = button('上移', () => {
        if (idx <= 0) return;
        [pages[idx - 1], pages[idx]] = [pages[idx], pages[idx - 1]];
        renderPageList({ containerId, pages, maxPages, onChange, onSummary });
        onChange();
      }, 'outline');
      upBtn.disabled = idx === 0;
      upBtn.setAttribute('aria-label', `上移第 ${idx + 1} 页`);
      const downBtn = button('下移', () => {
        if (idx >= pages.length - 1) return;
        [pages[idx + 1], pages[idx]] = [pages[idx], pages[idx + 1]];
        renderPageList({ containerId, pages, maxPages, onChange, onSummary });
        onChange();
      }, 'outline');
      downBtn.disabled = idx === pages.length - 1;
      downBtn.setAttribute('aria-label', `下移第 ${idx + 1} 页`);
      const delBtn = button('删除', () => {
        if (pages.length <= 1) return;
        pages.splice(idx, 1);
        renderPageList({ containerId, pages, maxPages, onChange, onSummary });
        onChange();
      }, 'outline');
      delBtn.disabled = pages.length <= 1;
      delBtn.setAttribute('aria-label', `删除第 ${idx + 1} 页`);
      const head = node('div', 'book-page-head',
        node('div', 'book-page-title-wrap',
          node('span', 'book-page-title', `第 ${idx + 1} / ${pages.length} 页`),
          countEl),
        node('div', 'book-page-actions', upBtn, downBtn, delBtn));
      const area = node('textarea', 'book-page-text');
      area.rows = 4;
      area.maxLength = 1000;
      area.value = content;
      area.placeholder = '支持按回车键在页内分段，不会自动拆成多页…';
      area.setAttribute('aria-label', `第 ${idx + 1} 页正文`);
      area.addEventListener('input', () => {
        pages[idx] = area.value;
        syncCountStyle(area.value.length);
        onSummary?.();
      });
      card.append(head, area);
      return card;
    });
    listEl.replaceChildren(...cards);
    onSummary?.();
  }

  function updateBookSummary() {
    const pages = buildDraft.pages;
    const totalChars = pages.reduce((sum, p) => sum + p.length, 0);
    text('book-pages-summary', `共 ${pages.length} / 50 页 · 合计 ${totalChars} 字 · 页内回车保留分段`);
    $('add-book-page').disabled = pages.length >= 50;
  }

  function renderBuildPages() {
    renderPageList({
      containerId: 'book-pages-list',
      pages: buildDraft.pages,
      maxPages: 50,
      onChange: updateBuild,
      onSummary: () => {
        updateBookSummary();
        if (modal?.id === 'construction') updateBuildPreviewOnly();
      },
    });
  }

  function eligibleContainersFor(placeId, kind, templateId) {
    const itemsAtPlace = state.world.items.filter(i => i.placeId === placeId && (i.kind === 'storage' || i.template === 'shelf'));
    if (kind === 'book') {
      return {
        allCount: itemsAtPlace.length,
        eligible: itemsAtPlace.filter(i => Number.isSafeInteger(i.capacity) && i.capacity > 0 && (i.occupied ?? 0) < i.capacity),
      };
    }
    const portable = kind === 'ingredient' || kind === 'food' || kind === 'water' || (kind === 'item' && (!templateId || templateId === 'vessel'));
    if (!portable) return { allCount: 0, eligible: [] };
    const storages = itemsAtPlace.filter(i => i.kind === 'storage');
    return {
      allCount: storages.length,
      eligible: storages.filter(i => Number.isSafeInteger(i.capacity) && i.capacity > 0 && (i.occupied ?? 0) < i.capacity),
    };
  }

  function renderFixtureGrid() {
    const templates = (state.world.templates || []).filter(t => t.id !== 'vessel' && t.id !== 'bulletin');
    const entries = [
      ...templates.map(t => ({
        id: t.id,
        name: t.name,
        sub: t.maxCapacity > 0 ? (t.id === 'shelf' ? `专收书籍 · 1–${t.maxCapacity}本` : `不可移动 · 容量 1–${t.maxCapacity}`) : '不可移动 · 透明开合',
      })),
      { id: '', name: '普通日常物品', sub: '可携带 · 可放收纳柜' },
    ];
    if (!entries.some(e => e.id === buildDraft.fixtureTemplate)) {
      buildDraft.fixtureTemplate = entries[0]?.id ?? '';
    }
    const grid = $('fixture-grid');
    if (changed('fixture-grid-opts', entries.map(e => [e.id, e.name, e.sub]))) {
      const btns = entries.map(e => {
        const btn = node('button', 'fixture-card', node('strong', '', e.name), node('small', '', e.sub));
        btn.type = 'button';
        btn.setAttribute('role', 'radio');
        btn.dataset.template = e.id;
        btn.onclick = () => {
          buildDraft.fixtureTemplate = e.id;
          const tpl = (state.world.templates || []).find(t => t.id === e.id);
          $('capacity').value = tpl?.defaultCapacity || '';
          updateBuild();
        };
        return btn;
      });
      grid.replaceChildren(...btns);
    }
    for (const btn of grid.children) {
      btn.setAttribute('aria-checked', btn.dataset.template === buildDraft.fixtureTemplate ? 'true' : 'false');
    }
  }

  function applyIngredientNameAutofill(prevIng, nextIng) {
    if (!nextIng) return;
    const currentName = $('building-name').value.trim();
    if (!buildDraft.nameTouched || !currentName || (prevIng && currentName === prevIng.name)) {
      $('building-name').value = nextIng.name;
      buildDraft.nameTouched = false;
    }
  }

  function renderStandardIngredientSelector({ autofill = false, prevDefId = '' } = {}) {
    const catalog = ingredientCatalog();
    const groups = ingredientGroups(catalog);
    if (!groups.some(([id]) => id === buildDraft.ingredientGroup)) {
      buildDraft.ingredientGroup = 'all';
    }
    options('ingredient-group', groups, buildDraft.ingredientGroup);
    const filtered = buildDraft.ingredientGroup === 'all'
      ? catalog
      : catalog.filter(item => item.group === buildDraft.ingredientGroup);
    const prevIng = ingredientById(prevDefId || buildDraft.ingredientDefId);
    if (!filtered.some(item => item.defId === buildDraft.ingredientDefId)) {
      buildDraft.ingredientDefId = filtered[0]?.defId || '';
    }
    const selectEntries = filtered.map(item => [
      item.defId,
      buildDraft.ingredientGroup === 'all' ? `${item.name}（${item.groupLabel}）` : item.name,
    ]);
    options('ingredient-select', selectEntries, buildDraft.ingredientDefId);
    const activeIng = filtered.find(item => item.defId === buildDraft.ingredientDefId) || null;
    if (autofill && activeIng) {
      applyIngredientNameAutofill(prevIng, activeIng);
    }
    text('ingredient-desc', activeIng ? `${activeIng.groupLabel} · ${activeIng.description}` : '');
  }

  function building() {
    const mode = buildDraft.mode;
    const placeId = $('target').value;
    const name = $('building-name').value.trim();
    const texture = $('texture').checked;
    const parentId = $('parent-container').value;
    const templates = state.world.templates || [];
    if (mode === 'place') {
      const kind = $('place-kind').value;
      const b = { kind, placeId, name, texture, sheltered: Boolean(buildDraft.sheltered), regionId: buildDraft.regionId || 'town' };
      if ($('region').value.trim()) b.region = $('region').value.trim();
      if (buildDraft.connectIds.length) b.connectIds = [...buildDraft.connectIds];
      if (!buildDraft.sheltered && buildDraft.placeSightId) b.sightId = buildDraft.placeSightId;
      return { b, isPlace: true, template: null, mode };
    }
    if (mode === 'book') {
      const b = { kind: 'book', placeId, name, texture, pages: [...buildDraft.pages] };
      if (parentId) b.parentId = parentId;
      return { b, isPlace: false, template: null, mode };
    }
    if (mode === 'fixture') {
      const template = templates.find(t => t.id === buildDraft.fixtureTemplate) || null;
      const b = { kind: 'item', placeId, name, texture };
      if (template) {
        b.template = template.id;
        if (template.maxCapacity > 0) b.capacity = $('capacity').valueAsNumber;
        if (template.id === 'panel' && buildDraft.panelSightId) b.sightId = buildDraft.panelSightId;
      } else if (parentId) {
        b.parentId = parentId;
      }
      return { b, isPlace: false, template, mode };
    }
    const sub = buildDraft.consumableKind;
    if (sub === 'vessel') {
      const template = templates.find(t => t.id === 'vessel') || { id: 'vessel', name: '盛水容器', defaultCapacity: 1, maxCapacity: 16 };
      const b = { kind: 'item', placeId, name, texture, template: 'vessel', capacity: $('vessel-capacity').valueAsNumber };
      if (parentId) b.parentId = parentId;
      return { b, isPlace: false, template, mode };
    }
    const b = { kind: sub, placeId, name, texture, portions: $('portions').valueAsNumber };
    if (sub === 'ingredient' && buildDraft.ingredientDefId) {
      b.defId = buildDraft.ingredientDefId;
    }
    if (parentId) b.parentId = parentId;
    return { b, isPlace: false, template: null, mode };
  }

  function updateBuildPreviewOnly() {
    const { b, isPlace, template } = building();
    const targetName = place(b.placeId)?.name || '请选择地点';
    const containerItem = b.parentId ? state.world.items.find(i => i.id === b.parentId) : null;
    const extraCount = isPlace && Array.isArray(b.connectIds) ? b.connectIds.length : 0;
    const locSummary = isPlace
      ? (extraCount ? `连接 ${targetName} 等 ${extraCount + 1} 处` : `连接 ${targetName}`)
      : containerItem ? `放入 ${targetName} · ${containerItem.name}` : `放在 ${targetName}`;
    const ing = b.kind === 'ingredient' && b.defId ? ingredientById(b.defId) : null;
    const ingSummary = ing
      ? (ing.name && b.name && ing.name !== b.name ? `${ing.groupLabel} · ${ing.name}` : ing.groupLabel)
      : '';
    const regionLabel = isPlace && b.regionId ? worldRegions()[b.regionId]?.name : '';
    const sightName = b.sightId ? (sightCatalog().find(x => x.id === b.sightId)?.name || b.sightId) : '';
    const detail = [
      regionLabel,
      b.region,
      template?.name || label(b.kind),
      ingSummary,
      b.name || '未命名',
      isPlace && (b.sheltered ? '室内避雨' : '户外露天'),
      sightName && `景观：${sightName}`,
      b.capacity && `容量 ${b.capacity}`,
      b.pages && `${b.pages.length} 页`,
      b.portions && `${b.portions} 份`,
    ].filter(Boolean);
    $('build-preview').replaceChildren(tile(b), node('div','',detail.join(' · '),node('small','',locSummary)));
  }

  function renderExtraNeighbors(targetId) {
    const candidates = state.world.places.filter(site => site.id !== targetId);
    const validSet = new Set(candidates.map(site => site.id));
    buildDraft.connectIds = buildDraft.connectIds.filter(id => validSet.has(id));
    const box = $('place-extra-neighbors');
    if (changed('extra-neighbors-opts', [targetId, candidates.map(site => [site.id, site.name, placeRegionId(site)])])) {
      if (!candidates.length) {
        box.replaceChildren(empty('当前没有其他可连通地点。'));
      } else {
        const items = candidates.map(site => {
          const cb = node('input');
          cb.type = 'checkbox';
          cb.value = site.id;
          cb.onchange = () => {
            if (cb.checked) {
              if (!buildDraft.connectIds.includes(site.id)) {
                if (buildDraft.connectIds.length >= 16) {
                  cb.checked = false;
                  return problem('额外连通地点最多选择 16 处。');
                }
                buildDraft.connectIds.push(site.id);
              }
            } else {
              buildDraft.connectIds = buildDraft.connectIds.filter(id => id !== site.id);
            }
            problem('');
            updateBuild();
          };
          return node('label', 'check extra-neighbor-item', cb, `${site.name}（${placeRegionName(site)}）`);
        });
        box.replaceChildren(...items);
      }
    }
    for (const cb of box.querySelectorAll('input[type=checkbox]')) {
      cb.checked = buildDraft.connectIds.includes(cb.value);
      cb.disabled = buildDraft.mode !== 'place' || (!cb.checked && buildDraft.connectIds.length >= 16);
    }
    text('place-extra-hint', !candidates.length
      ? '暂无其他公开地点可额外连通。'
      : buildDraft.connectIds.length
        ? `已额外连通 ${buildDraft.connectIds.length} 处地点（连同主连接共 ${buildDraft.connectIds.length + 1} 条双向道路）。`
        : '可选同时连接多个公开地点，形成环形或多通路小镇拓扑（最多 16 个）。');
  }

  function updateBuild({ enteringIngredient = false } = {}) {
    const mode = buildDraft.mode;
    for (const btn of $('build-modes').children) {
      btn.setAttribute('aria-selected', btn.dataset.mode === mode ? 'true' : 'false');
    }
    $('building-name').placeholder = modeNamePlaceholders[mode] || '';
    const currentTarget = $('target').value || spot || state.world.places[0]?.id || '';
    options('target', state.world.places.map(p => [p.id, [placeRegionName(p), p.name].filter(Boolean).join(' / ')]), currentTarget);
    text('target-label', mode === 'place' ? '与哪个地点相连' : '放置地点');

    show('place-presets', mode === 'place' && Object.hasOwn(worldRegions(),'coastal'));
    show('place-fields', mode === 'place');
    show('place-extra-field', mode === 'place');
    $('place-kind').disabled = mode !== 'place';
    $('region-id').disabled = mode !== 'place';
    $('region').disabled = mode !== 'place';
    if (mode === 'place') {
      renderExtraNeighbors($('target').value);
      const connectedIds = [$('target').value, ...buildDraft.connectIds].filter(Boolean);
      const hasCoastalNeighbor = connectedIds.some(id => placeRegionId(place(id)) === 'coastal');
      if (!hasCoastalNeighbor && buildDraft.regionId === 'coastal') buildDraft.regionId = 'town';
      if (!Object.hasOwn(worldRegions(), buildDraft.regionId)) buildDraft.regionId = placeRegionId(place(currentTarget));
      options('region-id', Object.values(worldRegions()).map(r => [r.id, r.name]), buildDraft.regionId);
      for (const opt of $('region-id').options) opt.disabled = opt.value === 'coastal' && !hasCoastalNeighbor;
      text('region-id-hint', Object.hasOwn(worldRegions(),'coastal') && !hasCoastalNeighbor
        ? '需先连接至少一处沿海地点才可设为沿海带'
        : (worldRegions()[buildDraft.regionId]?.description || ''));
    }
    $('shelter-indoor').setAttribute('aria-checked', buildDraft.sheltered ? 'true' : 'false');
    $('shelter-outdoor').setAttribute('aria-checked', !buildDraft.sheltered ? 'true' : 'false');
    text('sheltered-hint', buildDraft.sheltered
      ? '室内避雨：屋顶可遮挡雨水，可用灯具控制室内明暗。'
      : '户外露天：随昼夜太阳自然变化明暗，雨天会打湿地面与长椅。');
    const showPlaceSight = mode === 'place' && !buildDraft.sheltered;
    show('place-sight-field', showPlaceSight);
    $('place-sight-select').disabled = !showPlaceSight;
    if (showPlaceSight) {
      const allowedSights = sightsForRegion(buildDraft.regionId);
      if (buildDraft.placeSightId && !allowedSights.some(item => item.id === buildDraft.placeSightId)) {
        buildDraft.placeSightId = '';
      }
      options('place-sight-select', [['', '不绑定直面景观'], ...allowedSights.map(item => [item.id, item.name])], buildDraft.placeSightId);
      text('place-sight-hint', `当前区域「${worldRegions()[buildDraft.regionId]?.name || '镇内街区'}」可选景观：${allowedSights.map(item => item.name).join('、')}。`);
    }

    show('pages-field', mode === 'book');
    if (mode === 'book') updateBookSummary();

    const templates = state.world.templates || [];
    show('template-fields', mode === 'fixture' && templates.length > 0);
    if (mode === 'fixture') renderFixtureGrid();
    const activeTpl = mode === 'fixture' ? templates.find(t => t.id === buildDraft.fixtureTemplate) : null;
    const capDisplay = mode === 'fixture' && activeTpl && activeTpl.maxCapacity > 0;
    show('capacity-field', capDisplay);
    $('capacity').disabled = !capDisplay;
    $('capacity').required = Boolean(capDisplay);
    if (capDisplay) {
      $('capacity').max = activeTpl.maxCapacity;
      if (!$('capacity').value) $('capacity').value = activeTpl.defaultCapacity;
    }
    const showPanelSight = mode === 'fixture' && activeTpl?.id === 'panel';
    show('panel-sight-field', showPanelSight);
    $('panel-sight').disabled = !showPanelSight;
    if (mode === 'fixture') {
      text('template-hint', templateHints[activeTpl?.id ?? ''] || `${activeTpl.name} · 不可移动摆设，放置后由朋友们自行决定是否前往或使用。`);
      if (showPanelSight) {
        const targetPlace = place($('target').value);
        const targetRegion = placeRegionId(targetPlace);
        const allowedPanelSights = sightsForRegion(targetRegion);
        if (buildDraft.panelSightId && !allowedPanelSights.some(item => item.id === buildDraft.panelSightId)) {
          buildDraft.panelSightId = '';
        }
        options('panel-sight', [['', '暂不绑定窗外景观'], ...allowedPanelSights.map(item => [item.id, item.name])], buildDraft.panelSightId);
        text('panel-sight-hint', `放置地点「${targetPlace?.name || '当前地点'}」位于${placeRegionName(targetPlace)}，可绑定：${allowedPanelSights.map(item => item.name).join('、')}。`);
      }
    }

    show('consumable-fields', mode === 'consumable');
    const sub = buildDraft.consumableKind;
    for (const btn of $('consumable-kinds').children) {
      btn.setAttribute('aria-checked', btn.dataset.consumable === sub ? 'true' : 'false');
    }
    const isPortionKind = mode === 'consumable' && sub !== 'vessel';
    const isVesselKind = mode === 'consumable' && sub === 'vessel';
    const isIngredient = mode === 'consumable' && sub === 'ingredient';
    show('portions-field', isPortionKind);
    $('portions').disabled = !isPortionKind;
    $('portions').required = isPortionKind;
    show('vessel-capacity-field', isVesselKind);
    $('vessel-capacity').disabled = !isVesselKind;
    $('vessel-capacity').required = isVesselKind;
    show('standard-ingredient-field', isIngredient);
    $('ingredient-group').disabled = !isIngredient;
    $('ingredient-select').disabled = !isIngredient;
    if (mode === 'consumable') {
      text('consumable-hint', consumableHints[sub] || '');
      if (isIngredient) {
        renderStandardIngredientSelector({ autofill: enteringIngredient });
      }
    }

    const parentKind = mode === 'book' ? 'book' : mode === 'consumable' ? (sub === 'vessel' ? 'item' : sub) : (mode === 'fixture' && !activeTpl ? 'item' : '');
    const parentTplId = mode === 'consumable' && sub === 'vessel' ? 'vessel' : '';
    const { allCount, eligible } = parentKind ? eligibleContainersFor($('target').value, parentKind, parentTplId) : { allCount: 0, eligible: [] };
    const showParent = Boolean(parentKind);
    show('parent-field', showParent);
    $('parent-container').disabled = !showParent;
    if (showParent) {
      const containerOpts = [['', '直接放在地点中（不放入容器）'], ...eligible.map(c => [
        c.id,
        `${c.name}（${c.template === 'shelf' ? '书架' : '收纳'} · 剩余 ${c.capacity - (c.occupied ?? 0)}/${c.capacity}）`,
      ])];
      const prevParent = $('parent-container').value;
      const validPrev = containerOpts.some(([v]) => v === prevParent) ? prevParent : '';
      options('parent-container', containerOpts, validPrev);
      text('parent-hint', eligible.length
        ? '可选直接放入当前地点未满容容器，不占地面物品格位。'
        : allCount > 0
          ? '当前地点同类容器已满容，暂不可放入，将直接放在地点中。'
          : parentKind === 'book'
            ? '当前地点暂无空闲书架或收纳柜，将直接放在地点中。'
            : '当前地点暂无空闲收纳柜（书架仅限存放书籍），将直接放在地点中。');
    }

    updateBuildPreviewOnly();
  }

  function resetConstructionDraft(mode = 'book') {
    $('construction').reset();
    const catalog = ingredientCatalog();
    buildDraft.mode = mode;
    buildDraft.fixtureTemplate = (state.world.templates || []).some(t => t.id === 'seat') ? 'seat' : (state.world.templates?.[0]?.id ?? '');
    buildDraft.consumableKind = 'ingredient';
    buildDraft.ingredientGroup = 'all';
    buildDraft.ingredientDefId = catalog[0]?.defId || '';
    buildDraft.nameTouched = false;
    buildDraft.pages = [''];
    buildDraft.sheltered = true;
    buildDraft.shelteredTouched = false;
    buildDraft.regionId = 'town';
    buildDraft.connectIds = [];
    buildDraft.placeSightId = '';
    buildDraft.panelSightId = '';
    $('capacity').value = (state.world.templates || []).find(t => t.id === buildDraft.fixtureTemplate)?.defaultCapacity || 1;
    $('vessel-capacity').value = 1;
    $('portions').value = 1;
    show('paste-split-box', false);
    $('paste-split-input').value = '';
    text('paste-split-preview', '');
    renderBuildPages();
  }

  click('build', () => {
    if (pendingWorld) return recoverWorld();
    resetConstructionDraft('book');
    openSheet('construction', '管理小镇');
    options('target', state.world.places.map(p => [p.id, [placeRegionName(p), p.name].filter(Boolean).join(' / ')]), spot || state.world.places[0]?.id || '');
    updateBuild();
  });

  for (const btn of $('build-modes').children) {
    btn.onclick = () => {
      const prevMode = buildDraft.mode;
      const prevIng = prevMode === 'consumable' && buildDraft.consumableKind === 'ingredient'
        ? ingredientById(buildDraft.ingredientDefId)
        : null;
      buildDraft.mode = btn.dataset.mode;
      if (prevIng && buildDraft.mode !== 'consumable' && !buildDraft.nameTouched && $('building-name').value.trim() === prevIng.name) {
        $('building-name').value = '';
      }
      problem('');
      updateBuild({ enteringIngredient: buildDraft.mode === 'consumable' && buildDraft.consumableKind === 'ingredient' && prevMode !== 'consumable' });
    };
  }
  for (const btn of $('consumable-kinds').children) {
    btn.onclick = () => {
      const prevSub = buildDraft.consumableKind;
      const prevIng = prevSub === 'ingredient' ? ingredientById(buildDraft.ingredientDefId) : null;
      buildDraft.consumableKind = btn.dataset.consumable;
      if (prevIng && buildDraft.consumableKind !== 'ingredient' && !buildDraft.nameTouched && $('building-name').value.trim() === prevIng.name) {
        $('building-name').value = '';
      }
      problem('');
      updateBuild({ enteringIngredient: buildDraft.consumableKind === 'ingredient' && prevSub !== 'ingredient' });
    };
  }
  on('ingredient-group', 'change', () => {
    const prevDefId = buildDraft.ingredientDefId;
    buildDraft.ingredientGroup = $('ingredient-group').value;
    const catalog = ingredientCatalog();
    const filtered = buildDraft.ingredientGroup === 'all'
      ? catalog
      : catalog.filter(item => item.group === buildDraft.ingredientGroup);
    const nextDefId = filtered.some(item => item.defId === prevDefId) ? prevDefId : (filtered[0]?.defId || '');
    buildDraft.ingredientDefId = nextDefId;
    problem('');
    renderStandardIngredientSelector({ autofill: nextDefId !== prevDefId, prevDefId });
    updateBuildPreviewOnly();
  });
  on('ingredient-select', 'change', () => {
    const prevDefId = buildDraft.ingredientDefId;
    buildDraft.ingredientDefId = $('ingredient-select').value;
    problem('');
    renderStandardIngredientSelector({ autofill: true, prevDefId });
    updateBuildPreviewOnly();
  });
  click('shelter-indoor', () => { buildDraft.sheltered = true; buildDraft.shelteredTouched = true; updateBuild(); });
  click('shelter-outdoor', () => { buildDraft.sheltered = false; buildDraft.shelteredTouched = true; updateBuild(); });
  on('place-kind', 'change', () => {
    if (!buildDraft.shelteredTouched) buildDraft.sheltered = $('place-kind').value !== 'place';
    updateBuild();
  });
  on('region-id', 'change', () => {
    buildDraft.regionId = $('region-id').value;
    problem('');
    updateBuild();
  });
  on('place-sight-select', 'change', () => {
    buildDraft.placeSightId = $('place-sight-select').value;
    problem('');
    updateBuildPreviewOnly();
  });
  on('panel-sight', 'change', () => {
    buildDraft.panelSightId = $('panel-sight').value;
    problem('');
    updateBuildPreviewOnly();
  });
  on('construction', 'input', event => {
    if (event.target.closest('.book-pages-list, #paste-split-box, #place-extra-neighbors') || event.target.id === 'ingredient-group' || event.target.id === 'ingredient-select') return;
    if (event.target.id === 'building-name') {
      const activeIng = buildDraft.mode === 'consumable' && buildDraft.consumableKind === 'ingredient'
        ? ingredientById(buildDraft.ingredientDefId)
        : null;
      const currentVal = $('building-name').value.trim();
      buildDraft.nameTouched = Boolean(!activeIng || currentVal !== activeIng.name);
    }
    if (event.target.id === 'region-id') buildDraft.regionId = $('region-id').value;
    if (event.target.id === 'place-sight-select') buildDraft.placeSightId = $('place-sight-select').value;
    if (event.target.id === 'panel-sight') buildDraft.panelSightId = $('panel-sight').value;
    updateBuild();
  });
  document.querySelectorAll('#place-presets button').forEach((btn, i) => btn.onclick = () => {
    buildDraft.mode = 'place';
    $('place-kind').value = ['facility', 'facility', 'place', 'house'][i];
    $('building-name').value = btn.textContent;
    $('region').value = ['中心街', '中心街', '沿海', '山麓'][i];
    buildDraft.regionId = ['town', 'town', 'coastal', 'hillside'][i];
    buildDraft.sheltered = [true, true, false, true][i];
    buildDraft.shelteredTouched = false;
    buildDraft.placeSightId = '';
    updateBuild();
  });

  function syncConnectModalState(blocked) {
    if (!modal || modal.id !== 'place-connect') return;
    const from = place($('connect-from').value);
    const to = place($('connect-to').value);
    const same = !from || !to || from.id === to.id;
    const already = !same && from.neighbors.includes(to.id);
    const full = !same && (from.neighbors.length >= 64 || to.neighbors.length >= 64);
    text('connect-status', same
      ? '请选择两处不同的公开地点。'
      : already
        ? `「${from.name}」与「${to.name}」已经连通道路，无需重复修路。`
        : full
          ? '其中一处地点的连接道路已达 64 条上限。'
          : `将在「${from.name}」与「${to.name}」之间新建一条双向道路。`);
    $('confirm-connect').disabled = Boolean(blocked || same || already || full);
  }
  function updateConnectModal() {
    if (!modal || modal.id !== 'place-connect') return;
    const entries = state.world.places.map(site => [site.id, [placeRegionName(site), site.name].filter(Boolean).join(' / ')]);
    const fromVal = place(modal.connectFrom)?.id || entries[0]?.[0] || '';
    const toVal = place(modal.connectTo)?.id || entries.find(([id]) => id !== fromVal)?.[0] || fromVal;
    modal.connectFrom = fromVal;
    modal.connectTo = toVal;
    options('connect-from', entries, fromVal);
    options('connect-to', entries, toVal);
    syncConnectModalState(writing || offline || stale(modal) || Boolean(pendingFile));
  }
  click('connect-places', () => {
    if (pendingWorld) return recoverWorld();
    if (state.world.places.length < 2) return problem('至少需要两处公开地点才可连通道路。');
    const fromId = spot || state.world.places[0]?.id || '';
    const fromSite = place(fromId);
    const toId = state.world.places.find(site => site.id !== fromId && !fromSite?.neighbors.includes(site.id))?.id
      || state.world.places.find(site => site.id !== fromId)?.id || fromId;
    openSheet('place-connect', '连通道路', { connectFrom: fromId, connectTo: toId });
    updateConnectModal();
  });
  for (const id of ['connect-from', 'connect-to']) {
    on(id, 'change', () => {
      if (modal?.id !== 'place-connect') return;
      modal.connectFrom = $('connect-from').value;
      modal.connectTo = $('connect-to').value;
      problem('');
      controls();
    });
  }
  submit('place-connect', () => {
    if (pendingWorld || modal?.id !== 'place-connect') return;
    const from = place($('connect-from').value);
    const to = place($('connect-to').value);
    if (!from || !to || from.id === to.id) return problem('请选择两处不同的公开地点。');
    if (from.neighbors.includes(to.id)) return problem('这两处地点已经连通道路。');
    write('connect', { fromPlaceId: from.id, toPlaceId: to.id }, modal, () => {
      closeSheet();
      toast(`已连通道路 · ${from.name} ↔ ${to.name}`);
    });
  });

  function syncSightConfigState(blocked) {
    if (!modal || modal.id !== 'sight-config') return;
    const site = place(modal.placeId);
    const item = modal.objectId ? state.world.items.find(i => i.id === modal.objectId && i.placeId === modal.placeId) : null;
    const invalidTarget = !site || (modal.objectId && !item);
    let panelConflict = false;
    if (site && !modal.objectId) {
      const targetRegion = modal.regionId || placeRegionId(site);
      const allowedIds = new Set(sightsForRegion(targetRegion).map(s => s.id));
      panelConflict = state.world.items.some(i => i.placeId === site.id && i.kind === 'panel' && Array.isArray(i.sights) &&
        i.sights.some(sn => { const sid = sightIdByName(sn); return sid && !allowedIds.has(sid); }));
    }
    $('confirm-sight-config').disabled = Boolean(blocked || invalidTarget || panelConflict);
  }
  function updateSightConfigModal() {
    if (!modal || modal.id !== 'sight-config') return;
    const site = place(modal.placeId);
    if (!site) return syncSightConfigState(true);
    if (modal.objectId) {
      const item = state.world.items.find(i => i.id === modal.objectId && i.placeId === site.id);
      text('sight-config-meta', `${site.name}（${placeRegionName(site)}） · 窗户：${item?.name || modal.objectName}`);
      show('sight-region-field', false);
      $('sight-region').disabled = true;
      show('sight-select-field', true);
      $('sight-select').disabled = false;
      text('sight-select-label', '窗外可见景观（可选）');
      const allowed = sightsForRegion(placeRegionId(site));
      if (modal.sightId && !allowed.some(s => s.id === modal.sightId)) modal.sightId = '';
      options('sight-select', [['', '清空 / 暂不绑定窗外景观'], ...allowed.map(s => [s.id, s.name])], modal.sightId || '');
      text('sight-select-hint', `当前地点位于${placeRegionName(site)}，可绑定：${allowed.map(s => s.name).join('、')}。`);
    } else {
      text('sight-config-meta', `${site.name} · ${site.sheltered === false ? '户外露天' : '室内避雨'} · 当前区域：${placeRegionName(site)}`);
      show('sight-region-field', true);
      $('sight-region').disabled = false;
      const neighborCoastal = site.neighbors.some(nid => placeRegionId(place(nid)) === 'coastal');
      if (!neighborCoastal && modal.regionId === 'coastal') modal.regionId = 'town';
      if (!Object.hasOwn(worldRegions(), modal.regionId)) modal.regionId = placeRegionId(site);
      options('sight-region', Object.values(worldRegions()).map(r => [r.id, r.name]), modal.regionId);
      for (const opt of $('sight-region').options) opt.disabled = opt.value === 'coastal' && !neighborCoastal;
      const allowedIds = new Set(sightsForRegion(modal.regionId).map(s => s.id));
      const conflictingPanels = state.world.items.filter(i => i.placeId === site.id && i.kind === 'panel' && Array.isArray(i.sights) &&
        i.sights.some(sn => { const sid = sightIdByName(sn); return sid && !allowedIds.has(sid); }));
      text('sight-region-hint', Object.hasOwn(worldRegions(),'coastal') && !neighborCoastal
        ? '需先连接至少一处沿海地点才可设为沿海带'
        : conflictingPanels.length
          ? `窗户「${conflictingPanels.map(i => i.name).join('、')}」当前绑定的景观与「${worldRegions()[modal.regionId]?.name}」不兼容，请先调整或清空窗户视野。`
          : (worldRegions()[modal.regionId]?.description || ''));
      const outdoor = site.sheltered === false;
      show('sight-select-field', outdoor);
      $('sight-select').disabled = !outdoor;
      if (outdoor) {
        text('sight-select-label', '直面景观（可选 · 户外露天）');
        const allowed = sightsForRegion(modal.regionId);
        if (modal.sightId && !allowed.some(s => s.id === modal.sightId)) modal.sightId = '';
        options('sight-select', [['', '清空 / 不绑定直面景观'], ...allowed.map(s => [s.id, s.name])], modal.sightId || '');
        text('sight-select-hint', `「${worldRegions()[modal.regionId]?.name || '镇内街区'}」可选景观：${allowed.map(s => s.name).join('、')}。`);
      }
    }
    syncSightConfigState(writing || offline || stale(modal) || Boolean(pendingFile));
  }
  function openSightConfig(site, item = null) {
    if (pendingWorld) return recoverWorld();
    if (item) {
      openSheet('sight-config', `设定视野 · ${item.name}`, {
        placeId: site.id,
        objectId: item.id,
        objectName: item.name,
        sightId: sightIdByName(item.sights?.[0]) || '',
      });
    } else {
      openSheet('sight-config', `调整区域与景观 · ${site.name}`, {
        placeId: site.id,
        objectId: null,
        regionId: placeRegionId(site),
        sightId: sightIdByName(site.sights?.[0]) || '',
      });
    }
    updateSightConfigModal();
  }
  on('sight-region', 'change', () => {
    if (modal?.id !== 'sight-config') return;
    modal.regionId = $('sight-region').value;
    problem('');
    updateSightConfigModal();
    controls();
  });
  on('sight-select', 'change', () => {
    if (modal?.id !== 'sight-config') return;
    modal.sightId = $('sight-select').value;
    problem('');
  });
  function syncBulletinCounts() {
    const titleLen = [...$('bulletin-title').value].length;
    const bodyLen = [...$('bulletin-body').value].length;
    text('bulletin-title-count', `${titleLen} / 40`);
    text('bulletin-body-count', `${bodyLen} / 240`);
    $('bulletin-title-count').classList.toggle('warn', titleLen > 40);
    $('bulletin-body-count').classList.toggle('warn', bodyLen > 240);
  }
  function syncBulletinFormState(blocked) {
    if (!modal || modal.id !== 'bulletin-form') return;
    syncBulletinCounts();
    const titleLen = [...$('bulletin-title').value].length;
    const bodyRaw = $('bulletin-body').value;
    const bodyLen = [...bodyRaw].length;
    const invalid = !bodyRaw.trim() || titleLen > 40 || bodyLen > 240;
    $('confirm-bulletin').disabled = Boolean(blocked || invalid);
  }
  function openBulletinModal(entry = null) {
    if (pendingWorld) return recoverWorld();
    const isEdit = Boolean(entry?.noticeId);
    openSheet('bulletin-form', isEdit ? '修改世界公告' : '发布世界公告', {
      bulletinMode: isEdit ? 'edit' : 'add',
      noticeId: entry?.noticeId || '',
    });
    text('bulletin-form-meta', '灯塔广场 · 小镇公告栏（角色来到灯塔广场且有光照时可查看，但不可改写；最多 12 条）');
    $('bulletin-title').value = entry?.title || '';
    $('bulletin-body').value = entry?.text || '';
    text('confirm-bulletin', isEdit ? '保存修改' : '发布公告');
    controls();
    $('bulletin-body').focus();
  }
  on('bulletin-title', 'keydown', event => {
    if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) event.preventDefault();
  });
  for (const id of ['bulletin-title', 'bulletin-body']) {
    on(id, 'input', () => {
      if (modal?.id !== 'bulletin-form') return;
      problem('');
      controls();
    });
  }
  click('cancel-bulletin', closeSheet);
  submit('bulletin-form', () => {
    if (pendingWorld || modal?.id !== 'bulletin-form') return;
    const title = $('bulletin-title').value.trim();
    const body = $('bulletin-body').value.trim();
    if ([...title].length > 40) return problem('公告标题最多 40 字。');
    if (!body || [...$('bulletin-body').value].length > 240) return problem('请填写 1–240 字的公告正文。');
    const isEdit = modal.bulletinMode === 'edit';
    const payload = isEdit
      ? { mode: 'edit', noticeId: modal.noticeId, title, body }
      : { mode: 'add', title, body };
    write('bulletin', payload, modal, () => {
      closeSheet();
      toast(isEdit ? '已修改世界公告' : '已发布世界公告');
    });
  });

  function openBulletinEraseConfirm(entry) {
    if (pendingWorld) return recoverWorld();
    openSheet('bulletin-erase-confirm', '确认擦除世界公告', { noticeId: entry.noticeId });
    const titlePart = entry?.title?.trim() ? `【${entry.title.trim()}】` : '';
    text('bulletin-erase-desc', `确定从灯塔广场「小镇公告栏」擦除这条世界公告吗？该操作不可撤销。\n\n${titlePart}${entry?.text || ''}`);
  }
  click('cancel-bulletin-erase', closeSheet);
  submit('bulletin-erase-confirm', () => {
    if (pendingWorld || modal?.id !== 'bulletin-erase-confirm') return;
    write('bulletin', { mode: 'erase', noticeId: modal.noticeId }, modal, () => {
      closeSheet();
      toast('已擦除世界公告');
    });
  });

  function openRemoveEntityConfirm(entry, site) {
    if (pendingWorld) return recoverWorld();
    openSheet('remove-entity-confirm', '确认移除物品/设施', {
      entityId: entry.id,
      entityName: entry.name || entry.id,
      placeId: site?.id || '',
    });
    text('remove-entity-desc', `将从当前地点永久移除「${entry.name || entry.id}」，该操作不可撤销。`);
  }
  click('cancel-remove-entity', closeSheet);
  submit('remove-entity-confirm', () => {
    if (pendingWorld || modal?.id !== 'remove-entity-confirm') return;
    const entityName = modal.entityName;
    write('remove-entity', { entityId: modal.entityId }, modal, () => {
      closeSheet();
      toast(`已移除「${entityName}」`);
    });
  });

  submit('sight-config', () => {
    if (pendingWorld || modal?.id !== 'sight-config') return;
    const site = place(modal.placeId);
    if (!site) return problem('目标地点不存在。');
    const fields = modal.objectId
      ? { placeId: site.id, objectId: modal.objectId, sightId: $('sight-select').value || null }
      : { placeId: site.id, regionId: $('sight-region').value, ...(site.sheltered === false && { sightId: $('sight-select').value || null }) };
    write('place-sight', fields, modal, () => {
      closeSheet();
      toast('视野与区域设置已保存');
    });
  });

  click('add-book-page', () => {
    if (buildDraft.pages.length >= 50) return problem('最多支持 50 页。');
    buildDraft.pages.push('');
    problem('');
    renderBuildPages();
    updateBuildPreviewOnly();
    $('book-pages-list').querySelector('.book-page-card:last-child textarea')?.focus();
  });
  click('toggle-paste-split', () => {
    const next = $('paste-split-box').hidden;
    show('paste-split-box', next);
    if (next) $('paste-split-input').focus();
  });
  click('paste-split-cancel', () => show('paste-split-box', false));
  on('paste-split-input', 'input', () => {
    const res = splitTextToPages($('paste-split-input').value, 800, 50);
    text('paste-split-preview', res.pages.length
      ? `预计切分为 ${res.pages.length} 页${res.truncated ? '（已达 50 页上限，超出部分将被截断）' : ''}`
      : '请输入正文内容');
  });
  function applyBuildSplit(appendMode) {
    const raw = $('paste-split-input').value;
    const limit = appendMode ? Math.max(0, 50 - buildDraft.pages.filter(p => p.trim()).length) : 50;
    if (appendMode && limit <= 0) return problem('当前已满 50 页上限，无法继续追加。');
    const { pages, truncated } = splitTextToPages(raw, 800, limit);
    if (!pages.length) return problem('请先粘贴有效文本再分页。');
    if (appendMode) {
      const existing = buildDraft.pages.length === 1 && !buildDraft.pages[0].trim() ? [] : buildDraft.pages;
      if (existing.length + pages.length > 50) return problem(`追加后将超过 50 页上限（当前 ${existing.length} 页，本次 ${pages.length} 页）。`);
      buildDraft.pages = [...existing, ...pages];
    } else {
      buildDraft.pages = pages;
    }
    show('paste-split-box', false);
    $('paste-split-input').value = '';
    text('paste-split-preview', '');
    problem(truncated ? '文本已按前 50 页导入；超出部分请精简。' : '');
    renderBuildPages();
    updateBuildPreviewOnly();
  }
  click('paste-split-append', () => applyBuildSplit(true));
  click('paste-split-replace', () => applyBuildSplit(false));

  click('import-book-file', () => $('book-file').click());
  on('book-file', 'change', async () => {
    const file = $('book-file').files[0], owner = modal;
    $('book-file').value = '';
    if (!file) return;
    const task = pendingFile = Symbol();
    controls();
    const valid = () => !signal.aborted && owner === modal && pendingFile === task;
    try {
      if (file.size > 512 * 1024) throw Error('size');
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (!valid()) return;
      if (raw.includes('\0')) throw Error('null');
      const { pages, truncated } = splitTextToPages(raw, 800, 50);
      if (!pages.length) throw Error('empty');
      buildDraft.pages = pages;
      renderBuildPages();
      updateBuildPreviewOnly();
      problem(truncated ? '文件较长，已自动分页导入前 50 页。' : '');
      if (!truncated) toast(`已导入并分页为 ${pages.length} 页`);
    } catch {
      if (valid()) problem('请导入 512 KB 以内非空的 UTF-8 .txt 或 .md 文本文件。');
    } finally {
      if (valid()) { pendingFile = 0; controls(); }
    }
  });

  submit('construction', () => {
    if (pendingWorld || modal?.id !== 'construction') return;
    const { b, isPlace, template } = building();
    if (!b.name || !place(b.placeId)) return problem('请填写名称并选择地点。');
    if (b.kind === 'book') {
      if (!Array.isArray(b.pages) || b.pages.length < 1 || b.pages.length > 50 ||
          b.pages.some(page => typeof page !== 'string' || !page.trim() || page.length > 1000)) {
        return problem('请填写 1–50 页书页内容，每页 1–1000 字且不可全为空白。');
      }
    }
    if (b.kind === 'ingredient') {
      const validIng = ingredientCatalog().some(item => item.defId === b.defId);
      if (!b.defId || !validIng) {
        return problem('请选择有效的标准烹饪食材。');
      }
    }
    if (b.template && template?.maxCapacity > 0 && (!Number.isSafeInteger(b.capacity) || b.capacity < 1 || b.capacity > template.maxCapacity)) {
      return problem(`请填写 1–${template.maxCapacity} 的有效容量。`);
    }
    if (b.portions !== undefined && (!Number.isSafeInteger(b.portions) || b.portions < 1 || b.portions > 100)) {
      return problem('请填写 1–100 的有效份数。');
    }
    const old = new Set(state.world.places.map(p => p.id));
    write('build', b, modal, data => {
      closeSheet();
      spot = (isPlace && data.world.places.find(p => !old.has(p.id) && p.name === b.name)?.id) || b.placeId;
      $('follow').checked = false;
      toast(`已提交建设 · ${b.name}`);
    });
  });

  // Existing book revision (append / replace) via /town/book-pages + /town/book
  function renderRevisePages() {
    if (!modal || modal.id !== 'book-revise') return;
    const isAppend = modal.reviseMode === 'append';
    const existingCount = modal.existingPages?.length || 0;
    const maxPages = isAppend ? Math.max(0, 50 - existingCount) : 50;
    const pages = isAppend ? modal.appendPages : modal.replacePages;
    const updateReviseSummary = () => {
      const totalChars = pages.reduce((sum, p) => sum + p.length, 0);
      if (isAppend) {
        text('revise-pages-summary', `本次追加 ${pages.length} 页（原 ${existingCount} 页，最多还可追加 ${maxPages} 页） · 合计 ${totalChars} 字`);
      } else {
        text('revise-pages-summary', `整本修订共 ${pages.length} / 50 页 · 合计 ${totalChars} 字`);
      }
      $('revise-add-page').disabled = pages.length >= Math.max(1, maxPages) || (isAppend && maxPages === 0);
    };
    renderPageList({
      containerId: 'revise-pages-list',
      pages,
      maxPages: Math.max(1, maxPages),
      onChange: updateReviseSummary,
      onSummary: updateReviseSummary,
    });
  }

  function updateBookReviseView() {
    if (!modal || modal.id !== 'book-revise') return;
    const isAppend = modal.reviseMode === 'append';
    const existing = modal.existingPages || [];
    $('revise-mode-append').setAttribute('aria-checked', isAppend ? 'true' : 'false');
    $('revise-mode-replace').setAttribute('aria-checked', !isAppend ? 'true' : 'false');
    text('revise-mode-hint', isAppend
      ? `保留现有 ${existing.length} 页并在末尾追加新页；读者的已有书签进度将安全保留，下次可继续读新增页面。`
      : '用下方编辑内容整体替换全书（1–50 页）；正在阅读的进度会安全重置为从第 1 页重新开始。');
    text('revise-pages-title', isAppend ? '追加新书页' : '全书修订页');
    show('revise-existing-preview', isAppend && existing.length > 0);
    text('revise-existing-summary', `查看当前已有书页（共 ${existing.length} 页）`);
    $('revise-existing-list').replaceChildren(...existing.map((body, idx) =>
      node('div', 'revise-existing-page', node('strong', '', `第 ${idx + 1} 页`), node('p', '', body))));
    if (isAppend && existing.length >= 50) {
      problem('本书已达 50 页上限，无法继续追加；请切换到「整本替换修订」。');
    } else {
      problem('');
    }
    renderRevisePages();
    controls();
  }

  async function loadBookPagesForRevision(book) {
    if (!modal || modal.id !== 'book-revise' || modal.bookId !== book.id) return;
    modal.reviseLoaded = false;
    show('revise-editor', false);
    show('revise-reload', false);
    text('revise-loading', '正在从世界档案读取当前书页…');
    problem('');
    controls();
    try {
      const data = await api('book-pages', { entityId: book.id, version: state.version });
      if (signal.aborted || modal?.id !== 'book-revise' || modal.bookId !== book.id) return;
      if (!Array.isArray(data.pages) || !data.pages.length) throw Error('book-pages');
      modal.reviseLoaded = true;
      modal.contentRevision = data.contentRevision;
      modal.existingPages = [...data.pages];
      modal.appendPages = [''];
      modal.replacePages = [...data.pages];
      modal.reviseMode = data.pages.length >= 50 ? 'replace' : 'append';
      text('revise-book-meta', `《${data.name || book.name}》 · 当前共 ${data.pages.length} 页 · 内容版本 v${data.contentRevision}`);
      text('revise-loading', '');
      show('revise-editor', true);
      show('revise-paste-box', false);
      updateBookReviseView();
    } catch (e) {
      if (signal.aborted || modal?.id !== 'book-revise' || modal.bookId !== book.id) return;
      text('revise-loading', '');
      show('revise-reload', true);
      problem(e.conflict ? '小镇状态已更新，请点击「重新读取书页」。' : failure(e));
      controls();
      if (e.conflict) await refresh();
    }
  }

  function openBookRevision(book) {
    if (pendingWorld) return recoverWorld();
    openSheet('book-revise', `续写/修订 · ${book.name}`, {
      bookId: book.id,
      bookName: book.name,
      reviseLoaded: false,
      reviseMode: 'append',
      existingPages: [],
      appendPages: [''],
      replacePages: [''],
    });
    text('revise-book-meta', `${book.name} · 正在加载书页…`);
    loadBookPagesForRevision(book);
  }

  click('revise-reload', () => {
    if (modal?.id === 'book-revise') loadBookPagesForRevision({ id: modal.bookId, name: modal.bookName });
  });
  click('revise-mode-append', () => {
    if (modal?.id !== 'book-revise' || !modal.reviseLoaded) return;
    modal.reviseMode = 'append';
    updateBookReviseView();
  });
  click('revise-mode-replace', () => {
    if (modal?.id !== 'book-revise' || !modal.reviseLoaded) return;
    modal.reviseMode = 'replace';
    updateBookReviseView();
  });
  click('revise-add-page', () => {
    if (modal?.id !== 'book-revise' || !modal.reviseLoaded) return;
    const isAppend = modal.reviseMode === 'append';
    const pages = isAppend ? modal.appendPages : modal.replacePages;
    const totalAfter = (isAppend ? modal.existingPages.length : 0) + pages.length;
    if (totalAfter >= 50) return problem('总页数最多 50 页。');
    pages.push('');
    problem('');
    renderRevisePages();
    $('revise-pages-list').querySelector('.book-page-card:last-child textarea')?.focus();
  });
  click('revise-toggle-paste', () => {
    const next = $('revise-paste-box').hidden;
    show('revise-paste-box', next);
    if (next) $('revise-paste-input').focus();
  });
  click('revise-paste-cancel', () => show('revise-paste-box', false));
  on('revise-paste-input', 'input', () => {
    if (modal?.id !== 'book-revise') return;
    const maxAllowed = modal.reviseMode === 'append' ? Math.max(1, 50 - modal.existingPages.length) : 50;
    const res = splitTextToPages($('revise-paste-input').value, 800, maxAllowed);
    text('revise-paste-preview', res.pages.length
      ? `预计切分为 ${res.pages.length} 页${res.truncated ? `（已达可用上限 ${maxAllowed} 页）` : ''}`
      : '请输入正文内容');
  });
  function applyReviseSplit(appendIntoList) {
    if (modal?.id !== 'book-revise' || !modal.reviseLoaded) return;
    const isAppend = modal.reviseMode === 'append';
    const maxAllowed = isAppend ? Math.max(0, 50 - modal.existingPages.length) : 50;
    if (maxAllowed <= 0) return problem('总页数已达 50 页上限，请切换到「整本替换修订」。');
    const { pages, truncated } = splitTextToPages($('revise-paste-input').value, 800, maxAllowed);
    if (!pages.length) return problem('请先粘贴有效文本再分页。');
    const targetList = isAppend ? modal.appendPages : modal.replacePages;
    if (appendIntoList) {
      const base = targetList.length === 1 && !targetList[0].trim() ? [] : targetList;
      if (base.length + pages.length > maxAllowed) return problem(`超出可用页数上限（最多 ${maxAllowed} 页）。`);
      const next = [...base, ...pages];
      if (isAppend) modal.appendPages = next;
      else modal.replacePages = next;
    } else {
      if (isAppend) modal.appendPages = pages;
      else modal.replacePages = pages;
    }
    show('revise-paste-box', false);
    $('revise-paste-input').value = '';
    text('revise-paste-preview', '');
    problem(truncated ? `文本已按前 ${maxAllowed} 页导入；超出部分请精简。` : '');
    renderRevisePages();
  }
  click('revise-paste-append', () => applyReviseSplit(true));
  click('revise-paste-replace', () => applyReviseSplit(false));
  click('revise-import-file', () => $('revise-book-file').click());
  on('revise-book-file', 'change', async () => {
    const file = $('revise-book-file').files[0], owner = modal;
    $('revise-book-file').value = '';
    if (!file || owner?.id !== 'book-revise' || !owner.reviseLoaded) return;
    const task = pendingFile = Symbol();
    controls();
    const valid = () => !signal.aborted && owner === modal && pendingFile === task;
    try {
      if (file.size > 512 * 1024) throw Error('size');
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (!valid()) return;
      if (raw.includes('\0')) throw Error('null');
      const isAppend = owner.reviseMode === 'append';
      const maxAllowed = isAppend ? Math.max(0, 50 - owner.existingPages.length) : 50;
      if (maxAllowed <= 0) return problem('总页数已达 50 页上限，请切换到「整本替换修订」。');
      const { pages, truncated } = splitTextToPages(raw, 800, maxAllowed);
      if (!pages.length) throw Error('empty');
      if (isAppend) owner.appendPages = pages;
      else owner.replacePages = pages;
      renderRevisePages();
      problem(truncated ? `文件较长，已自动分页导入前 ${maxAllowed} 页。` : '');
      if (!truncated) toast(`已导入并分页为 ${pages.length} 页`);
    } catch {
      if (valid()) problem('请导入 512 KB 以内非空的 UTF-8 .txt 或 .md 文本文件。');
    } finally {
      if (valid()) { pendingFile = 0; controls(); }
    }
  });

  submit('book-revise', () => {
    if (pendingWorld || modal?.id !== 'book-revise' || !modal.reviseLoaded) return;
    const mode = modal.reviseMode;
    const pages = [...(mode === 'append' ? modal.appendPages : modal.replacePages)];
    if (!pages.length || pages.length > 50 || pages.some(p => typeof p !== 'string' || !p.trim() || p.length > 1000)) {
      return problem('请填写 1–50 页有效内容，每页 1–1000 字且不可全为空白。');
    }
    if (mode === 'append' && modal.existingPages.length + pages.length > 50) {
      return problem(`追加后总页数将超过 50 页上限（现有 ${modal.existingPages.length} 页）。`);
    }
    const bookName = modal.bookName;
    write('book', { entityId: modal.bookId, mode, pages }, modal, data => {
      closeSheet();
      toast(`已${mode === 'append' ? '追加' : '修订'}书页 · ${bookName}（共 ${data.pageCount ?? pages.length} 页）`);
    });
  });

  const categories = $('categories').querySelectorAll('button');
  let panel = 'profile';
  const activePanel = id => view === 'settings' && panel === id && current();
  function switchPanel(next) {
    if (next !== 'growth') { growthEasterClicks = 0; growthEasterLastClick = 0; }
    panel = next;
    for (const b of categories) {
      const id = b.getAttribute('aria-controls');
      b.setAttribute('aria-pressed', id === `${panel}-panel`);
      show(id, id === `${panel}-panel`);
    }
    show('role-settings', !['town','export','status'].includes(panel));
    navigate('settings');
  }
  for (const category of categories) category.onclick = () => {
    const next = category.getAttribute('aria-controls').slice(0,-6);
    if (next === 'growth') {
      const clickNow = Date.now();
      growthEasterClicks = (clickNow - growthEasterLastClick <= 1500) ? growthEasterClicks + 1 : 1;
      growthEasterLastClick = clickNow;
      switchPanel(next);
      if (growthEasterClicks > 5) {
        growthEasterClicks = 0;
        growthEasterLastClick = 0;
        if (isGrowthEditActive()) {
          toast(`测试编辑模式已开启 · 剩余 ${formatGrowthCountdown(growthEditExpiresAt - Date.now())}`);
        } else {
          openSheet('growth-easter-egg', '记忆编辑确认');
        }
      }
      return;
    }
    switchPanel(next);
  };
  for (const id of ['open-growth','role-growth']) click(id, () => switchPanel('growth'));
  click('role-chat', () => { publicChat = false; mobileThreadOpen = true; navigate('chat'); });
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
    text('town-stats',`${w.places.length} 处地点 · ${w.items.length} 件可见物品 · ${state.people.length} 位朋友`);
    $('runtime').replaceChildren(stat('应用版本',APP_VERSION),stat('状态修订',String(state.version)),stat('小镇时间',stamp(w.tick)),
      stat('宿主',offline ? '连接中断' : state.fault ? '运行受阻' : '已连接'),stat('模型调用',offline ? '暂不可知' : state.available ? '可用' : '不可用'),
      stat('兼容模型',`${models().length} 个`),stat('用量待核对',`${state.unknown} 笔`));
    text('runtime-note',p ? modelWarning(p.settings) : '');
    show('preferences',p); show('no-person',!p);
    if (!p) { $('identity').replaceChildren(); return; }
    const draft = preferences.get(selected);
    renderModels(draft || p.settings);
    if (changed('settings',[selected,draft ? 'editing' : p.settings])) {
      $('limits-conflict')?.remove();
      $('sharing').checked = (draft || p.settings).sharing;
    }
    const a = actor();
    $('identity').replaceChildren(avatar(p),node('div','',node('h2','',p.name),
      node('small','',`${selected} · 称你为${p.address}${p.styleRef ? ' · 创建语料版本 '+p.styleRef : ''}`),
      node('small','',`${formatSiteName(place(a?.placeId))} · ${activityText(a)}`)));
    renderCosts(p);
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
    text('chat-cost',chat ? '聊天会按所选模型的实际用量计费。' : `不可用 · ${values.chatModel || '未选择'}`);
    text('life-cost',life ? '自主活动会按所选模型的实际用量计费。' : `不可用 · ${values.lifeModel || '未选择'}`);
    text('life-thinking',life ? `后台自动使用最低思考强度（${strengthLabel(strengths(life)[0])}）。` : '日常行动的后台推理已暂停。');
    const warning = modelWarning(values) || (!life ? '日常行动模型不可用，请重选。' : '');
    text('model-status',warning + (!choices.length ? '仍可保存分享设置。' : '') +
      (chat?.shortContext || life?.shortContext ? '所选模型的上下文较短，可能容不下角色资料和工具。超长请求会在发送前停止，不扣费。' : ''));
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
      id:selected, chatModel:d.chatModel, lifeModel:d.lifeModel, thinking:d.thinking, sharing:d.sharing,
    },d, () => {
      preferences.delete(selected);
      toast('设置已保存');
    });
  });

  function renderCosts(p) {
    const shared = state.shared || {};
    $('cost-summary').replaceChildren(
      stat('今日已结算 · USD',dollars(shared.spent)),
      stat('本月已结算 · USD',dollars(shared.month)),
      stat('本月预留占用 · USD',dollars(shared.monthReserved)),
      stat('待核对占用 · USD',dollars(shared.pending)),
    );
    const attempts = Number.isSafeInteger(shared.attempts) ? `${shared.attempts} 次模型尝试` : '模型尝试次数暂未提供';
    const unknown = Number.isSafeInteger(state.unknown) ? `${state.unknown} 笔待核对` : '待核对笔数暂未提供';
    text('cost-note',`今日共 ${attempts}，当前 ${unknown}。预留与待核对占用不是已结算费用，最终以供应方核对结果为准。`);
    text('ledger-owner',personLabel(p));
    if (panel === 'models' && $('ledger-panel').open) {
      if (ledger?.id !== selected) clearLedger();
      if (ledger?.version !== state.version) searchLedger();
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
    const entries = page.items.map(r => {
      const time = new Date(r.at*1000).toISOString().slice(0,16).replace('T',' ');
      const status = String(r.state).toLowerCase();
      const amount = dollars(r.cost);
      const detail = status === 'unknown' ? `待核对占用 ${amount} · 尚未确认结算` :
        ['settled','metered'].includes(status) ? `实际费用 ${amount}` :
        ['possible','reserved'].includes(status) ? `预留占用 ${amount} · 不是已结算费用` : amount;
      return node('div','row record',node('div','',r.kind === 'leisure' ? '自主活动' : '聊天',node('small','',[time,r.model].filter(Boolean).join(' · '))),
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
    if (!activePanel('models') || !$('ledger-panel').open) return;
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
  on('ledger-panel','toggle', () => { if ($('ledger-panel').open) searchLedger(); });

  // A page belongs to one viewer lifetime, role, tab and state revision.
  let growth, growthTab = 'profile';
  let growthEasterClicks = 0, growthEasterLastClick = 0;
  let growthEditExpiresAt = 0, growthEditTimer, growthEditCountdownTimer, growthEditLastServerExpiresAt = 0, growthEditLocallyExpiredFor = 0;
  const isGrowthEditActive = () => growthEditExpiresAt > Date.now();
  function formatGrowthCountdown(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }
  function syncGrowthEditBanner() {
    const remaining = growthEditExpiresAt - Date.now();
    if (remaining <= 0) {
      if (growthEditExpiresAt > 0) expireGrowthEdit();
      else {
        text('growth-edit-banner', '');
        show('growth-edit-banner', false);
      }
      return;
    }
    text('growth-edit-banner', `测试编辑模式已开启 · 剩余 ${formatGrowthCountdown(remaining)}，到期后自动关闭并恢复只读`);
    show('growth-edit-banner', true);
  }
  function startGrowthEditTimer(remainingMs) {
    clearTimeout(growthEditTimer);
    clearInterval(growthEditCountdownTimer);
    growthEditTimer = growthEditCountdownTimer = undefined;
    if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
      expireGrowthEdit();
      return;
    }
    growthEditExpiresAt = Date.now() + remainingMs;
    growthEditTimer = setTimeout(() => expireGrowthEdit(), remainingMs);
    growthEditCountdownTimer = setInterval(() => syncGrowthEditBanner(), 1000);
    syncGrowthEditBanner();
  }
  function expireGrowthEdit() {
    const wasActive = growthEditExpiresAt > 0 || Boolean(growthEditTimer) || Boolean(growthEditCountdownTimer);
    if (growthEditLastServerExpiresAt > 0) growthEditLocallyExpiredFor = growthEditLastServerExpiresAt;
    growthEditExpiresAt = 0;
    clearTimeout(growthEditTimer);
    clearInterval(growthEditCountdownTimer);
    growthEditTimer = growthEditCountdownTimer = undefined;
    text('growth-edit-banner', '');
    show('growth-edit-banner', false);
    if (modal && ['growth-item-edit', 'growth-easter-egg'].includes(modal.id)) closeSheet();
    clearGrowth();
    if (activePanel('growth')) renderGrowth();
    controls();
    if (wasActive) toast('5 分钟记忆编辑模式已结束，已恢复只读原样');
  }
  function syncGrowthEditFromState(data) {
    if (typeof data?.growthEditExpiresAt !== 'number') return;
    if (data.growthEditExpiresAt === 0) {
      growthEditLastServerExpiresAt = 0;
      growthEditLocallyExpiredFor = 0;
      if (growthEditExpiresAt > 0) expireGrowthEdit();
      return;
    }
    if (data.growthEditExpiresAt > 0) {
      if (data.growthEditExpiresAt === growthEditLocallyExpiredFor) return;
      growthEditLastServerExpiresAt = data.growthEditExpiresAt;
      if (growthEditExpiresAt === 0) {
        const serverNow = Number.isFinite(data.growthEditServerNow) && data.growthEditServerNow > 0
          ? data.growthEditServerNow
          : (Number.isFinite(data.world?.watermark?.generatedAt) && data.world.watermark.generatedAt > 1e12
            ? data.world.watermark.generatedAt
            : Date.now());
        const remaining = Math.max(0, data.growthEditExpiresAt - serverNow);
        if (remaining > 0) startGrowthEditTimer(remaining);
      }
    }
  }
  for (const [id,title] of Object.entries({all:'全部',profile:'档案',memory:'共同记忆',plans:'待办与约定',diary:'日记',memos:'备忘',growth:'成长',relations:'关系'})) {
    const tab = button(title, () => { growthTab = id; renderGrowth(); });
    tab.dataset.tab = id;
    $('growth-tabs').append(tab);
  }
  const cognitionKindLabels = {
    self_alias:'自我称呼', owner_alias:'主人称呼', preference:'偏好', trait:'性格', growth_trait:'成长',
    habit:'习惯', boundary:'底线', wish:'念头', relationship_note:'人际印象', relation_fact:'关系认知',
    fact:'见闻事实',
  };
  const growthKinds = {
    ...cognitionKindLabels, identity:'角色档案', exchange:'共同交流', moment:'动态', passage:'穿越经历',
    summary:'阶段摘要', relation:'关系', goal:'目标', plans:'待办与约定', diary:'日记', memos:'备忘',
  };
  const growthProgressOptions = [
    ['todo', '待办'],
    ['promise', '本人承诺'],
    ['ongoing', '自述进行中'],
    ['postponed', '本人推迟'],
    ['cancelled', '本人取消'],
    ['reportedDone', '自述已完成'],
  ];
  const growthEditKindHints = {
    cognition: '修改这条稳定认知内容，保存后将同步更新角色认知记录。',
    note: '修改这条公开笔记的内容与进度状态。',
    summary: '修改这条阶段生活摘要正文与标签（最多 12 个标签）。',
    exchange: '修改这段对话记录中的双方文本（对方消息最多 500 字，角色回复最多 1024 字），保存后将同步记忆检索索引。',
    moment: '修改这条公开朋友圈动态的正文内容。',
    persona_identity: '修改角色的显示名与对你的称呼。',
  };
  function buildGrowthField(labelText, control) {
    return node('label', '', labelText, control);
  }
  function openGrowthEditModal(target) {
    if (!isGrowthEditActive() || !target || !current()) return;
    openSheet('growth-item-edit', '修改记忆内容', { owner: selected, editTarget: target });
    text('growth-edit-kind-hint', growthEditKindHints[target.kind] || '修改记忆内容。');
    const fields = [];
    if (target.kind === 'cognition') {
      if (target.editableSubject) {
        const subj = node('input');
        subj.id = 'growth-edit-subject';
        subj.maxLength = 64;
        subj.value = target.subject || '';
        subj.placeholder = '可留空或填写具体对象';
        fields.push(buildGrowthField('主题对象（可选）', subj));
      }
      const val = node('textarea');
      val.id = 'growth-edit-value';
      val.rows = 3;
      val.maxLength = ['self_alias', 'owner_alias'].includes(target.cognitionKind) ? 128 : 512;
      val.required = true;
      val.value = target.value || '';
      fields.push(buildGrowthField('认知内容', val));
    } else if (target.kind === 'note') {
      const titleEl = node('input');
      titleEl.id = 'growth-edit-title';
      titleEl.maxLength = 64;
      titleEl.required = true;
      titleEl.value = target.title || '';
      fields.push(buildGrowthField('标题', titleEl));
      if (target.progress !== undefined) {
        const prog = node('select');
        prog.id = 'growth-edit-progress';
        const opts = growthProgressOptions.some(([v]) => v === target.progress)
          ? growthProgressOptions
          : [[target.progress, target.progress], ...growthProgressOptions];
        for (const [v, t] of opts) prog.append(new Option(t, v));
        prog.value = target.progress;
        fields.push(buildGrowthField('进度状态', prog));
      }
      const body = node('textarea');
      body.id = 'growth-edit-text';
      body.rows = 5;
      body.maxLength = 1024;
      body.required = true;
      body.value = target.text || '';
      fields.push(buildGrowthField('正文', body));
    } else if (target.kind === 'summary') {
      const body = node('textarea');
      body.id = 'growth-edit-text';
      body.rows = 5;
      body.maxLength = 1024;
      body.required = true;
      body.value = target.text || '';
      fields.push(buildGrowthField('摘要正文', body));
      const tags = node('input');
      tags.id = 'growth-edit-tags';
      tags.maxLength = 400;
      tags.placeholder = '逗号或顿号分隔，最多 12 个';
      tags.value = Array.isArray(target.tags) ? target.tags.join(', ') : '';
      fields.push(buildGrowthField('阶段标签（最多 12 个）', tags));
    } else if (target.kind === 'exchange') {
      const u = node('textarea');
      u.id = 'growth-edit-user-text';
      u.rows = 3;
      u.maxLength = 500;
      u.required = true;
      u.value = target.userText || '';
      fields.push(buildGrowthField('对方消息（最多 500 字）', u));
      const r = node('textarea');
      r.id = 'growth-edit-reply-text';
      r.rows = 4;
      r.maxLength = 1024;
      r.required = true;
      r.value = target.replyText || '';
      fields.push(buildGrowthField('角色回复（最多 1024 字）', r));
    } else if (target.kind === 'moment') {
      const body = node('textarea');
      body.id = 'growth-edit-text';
      body.rows = 5;
      body.maxLength = 1000;
      body.required = true;
      body.value = target.text || '';
      fields.push(buildGrowthField('朋友圈正文', body));
    } else if (target.kind === 'persona_identity') {
      const n = node('input');
      n.id = 'growth-edit-name';
      n.maxLength = 24;
      n.required = true;
      n.value = target.name || '';
      fields.push(buildGrowthField('显示名', n));
      const a = node('input');
      a.id = 'growth-edit-address';
      a.maxLength = 24;
      a.required = true;
      a.value = target.address || '';
      fields.push(buildGrowthField('对你的称呼', a));
    }
    $('growth-edit-fields').replaceChildren(...fields);
    controls();
  }
  click('growth-egg-cancel', closeSheet);
  click('growth-egg-confirm', async () => {
    if (!modal || modal.id !== 'growth-easter-egg' || modal.unlocking || writing || offline || signal.aborted || stale(modal)) return;
    epoch++;
    writing = true;
    modal.unlocking = true;
    problem('');
    controls();
    let unlocked = false, reload = false;
    try {
      const data = await api('growth-unlock', { version: modal.version, requestId: crypto.randomUUID() });
      if (signal.aborted) return;
      epoch++;
      const remaining = Math.max(0, (data.expiresAt ?? 0) - (data.serverNow ?? Date.now()));
      growthEditLastServerExpiresAt = data.expiresAt ?? 0;
      growthEditLocallyExpiredFor = 0;
      unlocked = true;
      startGrowthEditTimer(remaining);
      closeSheet();
      clearGrowth();
      renderGrowth();
    } catch (e) {
      if (signal.aborted) return;
      reload = Boolean(e.conflict);
      problem(failure(e));
    } finally {
      if (!signal.aborted) {
        writing = false;
        if (!unlocked && modal?.id === 'growth-easter-egg') modal.unlocking = false;
        controls();
        if (reload) await refresh();
      }
    }
  });
  click('cancel-growth-edit', closeSheet);
  submit('growth-item-edit', () => {
    if (!modal || modal.id !== 'growth-item-edit') return;
    if (!isGrowthEditActive()) { expireGrowthEdit(); return; }
    const target = modal.editTarget;
    if (!target || !modal.owner) return;
    const payload = { personaId: modal.owner, targetKind: target.kind, editRef: target.editRef };
    if (target.kind === 'cognition') {
      const val = $('growth-edit-value').value.trim();
      if (!val) return problem('请填写认知内容。');
      payload.value = val;
      if (target.editableSubject) {
        const subj = $('growth-edit-subject').value.trim();
        if (subj !== target.subject && ['self', 'owner'].includes(subj.toLowerCase())) {
          return problem('主题对象不能改为 self 或 owner。');
        }
        payload.subject = subj;
      }
    } else if (target.kind === 'note') {
      const titleVal = $('growth-edit-title').value.trim();
      const textVal = $('growth-edit-text').value.trim();
      if (!titleVal || !textVal) return problem('请填写标题和正文。');
      payload.title = titleVal;
      payload.text = textVal;
      if (target.progress !== undefined) payload.progress = $('growth-edit-progress').value;
    } else if (target.kind === 'summary') {
      const textVal = $('growth-edit-text').value.trim();
      if (!textVal) return problem('请填写摘要正文。');
      const rawTags = $('growth-edit-tags').value.trim();
      const tags = rawTags ? rawTags.split(/[,，、\n]+/).map(s => s.trim()).filter(Boolean) : [];
      if (tags.length > 12) return problem('阶段标签最多 12 个。');
      if (tags.some(t => t.length > 32)) return problem('单个标签不能超过 32 字。');
      payload.text = textVal;
      payload.tags = tags;
    } else if (target.kind === 'exchange') {
      const userText = $('growth-edit-user-text').value.trim();
      const replyText = $('growth-edit-reply-text').value.trim();
      if (!userText || !replyText) return problem('请填写对方消息和角色回复。');
      payload.userText = userText;
      payload.replyText = replyText;
    } else if (target.kind === 'moment') {
      const textVal = $('growth-edit-text').value.trim();
      if (!textVal) return problem('请填写朋友圈正文。');
      payload.text = textVal;
    } else if (target.kind === 'persona_identity') {
      const nameVal = $('growth-edit-name').value.trim();
      const addrVal = $('growth-edit-address').value.trim();
      if (!nameVal || !addrVal || /[\r\n]/.test(nameVal) || /[\r\n]/.test(addrVal)) {
        return problem('请填写有效的显示名和称呼（不能换行）。');
      }
      payload.name = nameVal;
      payload.address = addrVal;
    }
    write('growth-edit', payload, modal, () => {
      closeSheet();
      clearGrowth();
      renderGrowth();
      toast('记忆内容已更新');
    });
  });
  function renderGroupedCognitions(grouped) {
    if (!grouped || typeof grouped !== 'object') {
      $('growth-cognitions').replaceChildren();
      show('growth-cognitions', false);
      return;
    }
    const editableMode = isGrowthEditActive();
    const buildCard = (item, fallbackKind) => {
      const kindText = cognitionKindLabels[item?.kind] || fallbackKind;
      const visText = item?.visibility === 'public' ? '公开' : '个人';
      const subject = typeof item?.subject === 'string' && item.subject && !['self','owner'].includes(item.subject) ? `${item.subject}：` : '';
      const headRight = node('div', 'cog-item-actions', node('span', 'cog-tag', `${kindText} · ${visText}`));
      if (editableMode && item?.editable !== false && item?.editTarget) {
        headRight.append(button('修改', () => openGrowthEditModal(item.editTarget), 'outline cog-edit-btn'));
      }
      return node('div', 'cog-item',
        node('div', 'cog-item-head',
          node('strong', '', `${subject}${item?.value || ''}`),
          headRight),
        node('small', '', item?.updatedAt ? `更新于 ${stamp(Math.floor(item.updatedAt / 1000))}` : '只读稳定认知'));
    };
    const groups = [
      {title:'称呼约定', items:Array.isArray(grouped.aliases) ? grouped.aliases : [], fallback:'称呼'},
      {title:'喜好习惯', items:Array.isArray(grouped.preferences) ? grouped.preferences : [], fallback:'偏好'},
      {title:'性格成长', items:[
        ...(Array.isArray(grouped.traits) ? grouped.traits : []),
        ...(Array.isArray(grouped.boundaries) ? grouped.boundaries : []),
        ...(Array.isArray(grouped.wishes) ? grouped.wishes : []),
      ], fallback:'性格'},
      {title:'人际印象', items:Array.isArray(grouped.relationships) ? grouped.relationships : [], fallback:'印象'},
      {title:'见闻事实', items:Array.isArray(grouped.facts) ? grouped.facts : [], fallback:'事实'},
    ];
    const sections = groups.map(g => {
      const details = node('details', 'cog-group');
      if (g.items.length) details.open = true;
      details.append(node('summary', '', node('span', '', g.title), node('span', 'badge', `${g.items.length} 条 · ${editableMode ? '可编辑' : '只读'}`)));
      details.append(g.items.length
        ? node('div', 'cog-list', ...g.items.map(it => buildCard(it, g.fallback)))
        : node('p', 'cog-note', '暂未形成相关只读认知。'));
      return details;
    });
    const summaryGroup = node('details', 'cog-group');
    summaryGroup.open = true;
    summaryGroup.append(
      node('summary', '', node('span', '', '公开生活摘要'), node('span', 'badge', '只读指引')),
      node('p', 'cog-note', '入睡记忆整理产生的公开生活摘要与阶段标签，可在上方「成长」分类分页浏览；私聊原文与内部记忆不会在此出现。')
    );
    sections.push(summaryGroup);
    $('growth-cognitions').replaceChildren(...sections);
    show('growth-cognitions', true);
  }
  function growthPosition() {
    const list = $('growth-items'), scroll = list.closest('main');
    const bounds = scroll.getBoundingClientRect();
    const row = [...list.children].find(el => {
      const rect = el.getBoundingClientRect();
      return rect.bottom > bounds.top && rect.top < bounds.bottom;
    });
    if (!row?.dataset.ref) return;
    return {ref:row.dataset.ref, neighbor:(row.nextElementSibling || row.previousElementSibling)?.dataset.ref,
      top:row.getBoundingClientRect().top};
  }
  function restoreGrowth(pos) {
    if (!pos) return;
    const row = [...$('growth-items').children].find(el => el.dataset.ref === pos.ref);
    if (row) row.closest('main').scrollTop += row.getBoundingClientRect().top - pos.top;
  }
  function clearGrowth() {
    if (modal?.id === 'growth-item-edit') closeSheet();
    growth?.controller.abort();
    growth = undefined;
    renderGroupedCognitions();
    $('growth-items').replaceChildren();
    text('growth-total','');
    text('growth-status',offline ? '连接中断，暂时无法确认查看权限。请刷新重试。' : '');
    for (const id of ['more-growth','prev-growth','new-growth']) show(id,false);
  }
  function growthControls(page) {
    show('more-growth',!!page.next);
    show('prev-growth',!!page.prev);
    show('new-growth',!!page.snapshot && page.snapshot !== page.version);
    for (const id of ['more-growth','prev-growth','new-growth']) $(id).disabled = page.busy;
  }
  function renderGrowth(refresh = false) {
    if (!activePanel('growth') || offline || signal.aborted) { clearGrowth(); return; }
    const info = current()?.growth;
    const combined = !!info?.views?.all;
    $('growth-tabs').querySelector('[data-tab=all]').hidden = !combined;
    if (!combined && growthTab === 'all') growthTab = 'profile';
    const legacy = !Object.hasOwn(current(),'growth') && !worldHeaders.get(signal)?.['x-ema-world'];
    const version = legacy ? state.growthVersion ?? state.version : info?.views?.[growthTab];
    const authority = legacy ? version : info?.authority;
    if (!legacy && (!authority || !version)) {
      clearGrowth(); text('growth-status','暂时无法确认查看权限，请刷新重试。'); return;
    }
    if (growth?.id === selected && growth.authority === authority && growth.tab === growthTab && growth.legacy === legacy) {
      if (!refresh) {
        if (growth.version === version) return;
        const pos = growthPosition();
        growth.version = version;
        growthControls(growth); restoreGrowth(pos); return;
      }
    }
    clearGrowth();
    growth = {id:selected,tab:growthTab,version,authority,legacy,next:0,controller:new AbortController()};
    for (const b of $('growth-tabs').children) b.setAttribute('aria-pressed',b.dataset.tab === growthTab);
    if (isGrowthEditActive()) syncGrowthEditBanner();
    loadGrowth();
  }
  async function loadGrowth(direction = 'first', pos, notice = '') {
    const page = growth;
    if (!page || page.busy || signal.aborted) return;
    const {id,tab,version,legacy} = page;
    const cursor = page[direction] || null;
    page.busy = true; growthControls(page); text('growth-status','正在读取记录…');
    try {
      const args = legacy ? {id,tab,before:page.next,version} : {schemaVersion:2,id,tab,cursor,...(pos && {anchorRef:pos.ref})};
      const data = await request(signal,'growth',args,page.controller.signal);
      if (signal.aborted || growth !== page) return;
      if (!Array.isArray(data.items)) throw Error('growth');
      if (legacy) {
        if (data.more && (!Number.isSafeInteger(data.next) || data.next <= 0 || data.next === page.next)) throw Error('growth');
        if (!page.next && tab === 'profile' && data.groupedCognitions) {
          page.hasGrouped = true; renderGroupedCognitions(data.groupedCognitions);
        }
      } else {
        const token = value => typeof value === 'string' && value.length > 0;
        if (!token(data.viewVersion) || data.items.some(item => !token(item.anchorRef)) || data.items.length > 20 ||
            data.state !== (data.items.length ? 'ready' : 'empty') ||
            [data.prevCursor,data.nextCursor].some(c => c !== null && (!token(c) || c === cursor))) throw Error('growth');
        if (cursor && data.viewVersion !== page.snapshot) throw Object.assign(Error(),{code:'STALE_VERSION'});
        if (!cursor && page.version === version) page.version = data.viewVersion;
        page.snapshot = data.viewVersion;
      }
      const list = $('growth-items');
      const keep = pos || (cursor && growthPosition());
      // recordRef is stable across tabs. anchorRef only relocates a row in
      // this particular tab (and is the fallback for older projections).
      const seen = new Set(cursor ? [...list.children].map(el => el.dataset.record) : []);
      const entries = [];
      for (const item of data.items) {
        if (legacy && page.hasGrouped && item.source === '跨场景稳定认知 · 只读') continue;
        const record = item.recordRef || item.anchorRef;
        if (!legacy && seen.has(record)) continue;
        seen.add(record);
        const time = item.precision === 'segment' ? '具体时间不详' : Number.isFinite(item.at) ? stamp(item.at) : '时间不详';
        const kind = Object.hasOwn(growthKinds,item.category) ? growthKinds[item.category] : '';
        const status = growthProgressOptions.find(([key]) => key === item.status)?.[1] || item.status;
        const summary = item.isSummary || item.category === 'summary';
        const entry = node('article','record',node('strong','',item.title),node('p','',item.text),
          node('small','',[!summary && kind !== item.title && kind,`来源 · ${item.source || '未注明'}`,time,status].filter(Boolean).join(' · ')));
        if (summary) entry.prepend(node('small','','阶段摘要 · 整理自过往经历'));
        else if (['passage','exchange','moment'].includes(item.category)) entry.prepend(node('small','','原始经历'));
        if (!legacy) { entry.dataset.ref = item.anchorRef; entry.dataset.record = record; }
        const actions = [], p = current();
        if (legacy && item.room && (p.session === item.room || p.sessions.some(s => s.id === item.room))) {
          actions.push(button('查看原会话', () => openHistory(item.room),'outline'));
        }
        if (isGrowthEditActive() && (legacy ? item.editable !== false : item.editable) && item.editTarget) {
          actions.push(button('修改', () => openGrowthEditModal(item.editTarget), 'outline growth-edit-btn'));
        }
        if (actions.length) entry.append(node('div','inline record-actions',...actions));
        entries.push(entry);
      }
      if (!cursor) {
        list.replaceChildren();
        text('growth-total',tab === 'all' && Number.isSafeInteger(data.total) && data.total >= 0
          ? `共 ${data.total} 条可见记录 · 同一记录在多个栏目只计一次` : '');
      }
      if (direction === 'prev') list.prepend(...entries);
      else list.append(...entries);
      if (direction !== 'prev') page.next = legacy ? data.more && data.next : data.nextCursor;
      if (direction !== 'next') page.prev = data.prevCursor;
      page.busy = false; growthControls(page);
      text('growth-status',list.childElementCount || page.hasGrouped ? notice : '这一栏还没有可见记录。');
      restoreGrowth(keep);
    } catch (e) {
      if (signal.aborted || growth !== page) return;
      page.busy = false;
      if (!legacy && cursor && e.code === 'STALE_VERSION') {
        const anchor = growthPosition();
        $('growth-items').replaceChildren(); text('growth-total',''); page.next = page.prev = page.snapshot = null;
        // A stale cursor can also mean a new residence or revoked permission.
        // Recheck the selected resident before sending any previously seen reference.
        page.busy = true; growthControls(page);
        const confirmed = await refresh();
        if (growth !== page || signal.aborted) return;
        page.busy = false;
        return loadGrowth('first',confirmed && anchor,confirmed && anchor ? '' : '记录已更新，已回到最新。');
      }
      if (pos && e.code === 'ANCHOR_GONE') {
        return pos.neighbor ? loadGrowth('first',{ref:pos.neighbor,top:pos.top}) : loadGrowth('first',undefined,'原记录已失效，已回到最新。');
      }
      if (!legacy && (!e.status || [401,403,409].includes(e.status))) {
        clearGrowth();
        // Keep a failed scope inert until explicit retry or a new authority.
        page.next = page.prev = page.snapshot = null;
        growth = page;
        text('growth-status',e.code === 'CLIENT_UPDATE_REQUIRED' ? '请更新工坊并重新打开。' : '记录暂不可读，请刷新重试。');
      } else {
        growthControls(page); text('growth-status',`读取失败。${failure(e)} 请刷新重试。`);
      }
    }
  }
  click('refresh-growth', () => offline || !growth ? refresh() : renderGrowth(true));
  click('new-growth', () => renderGrowth(true));
  click('prev-growth', () => loadGrowth('prev'));
  click('more-growth', () => loadGrowth('next'));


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
  syncGrowthEditFromState(state);
  navigate(pendingWorld ? 'world' : 'chat');
  if (pendingWorld) {
    recoverWorld();
    checkWorld(); // One read on return to this authorized world. Further checks are explicit.
  }
}
