// Resident controls belong to the host. The optional map receives no actions or speech.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const toggles = ['quick', 'pack', 'talk'];
  const held = new Map();
  let shift = false, openPanel = null;
  const camera = {zoom:1, follow:true, skin:'day'};
  const pendingKey = 'resident.pending';
  let view, selected, timer, busy = false, polls = 0, textOnly = false;
  let pending, expiry, generation = 0;
  // Keep just the unknown request number across a reload, never refs, speech or a view.
  try { pending = sessionStorage.getItem(pendingKey); } catch { /* Memory only. */ }
  function remember(id) {
    pending = id;
    try {
      if (id) sessionStorage.setItem(pendingKey, id);
      else sessionStorage.removeItem(pendingKey);
    } catch { /* Storage may be disabled in this browser. */ }
  }

  let dismissal;
  function feedback(message = '', warning = false) {
    $('notice').classList.toggle('warning', warning);
    $('notice').textContent = message;
    clearTimeout(dismissal);
    if (message && !warning && !pending && !view?.transit) {
      dismissal = setTimeout(() => feedback(), Math.max(4000, message.length * 160));
    }
  }

  // A local projection, not a chat history. Expiry only removes text, never refreshes the view.
  const heardTimers = [];
  let heardGeneration = 0;
  function showHeard(entries, elapsed) {
    for (const id of heardTimers) clearTimeout(id);
    heardTimers.length = 0;
    const log = $('heard');
    log.replaceChildren();
    if (!Array.isArray(entries)) return;
    for (const entry of entries.slice(-3)) {
      const {name, text, validForMs} = entry || {};
      if (typeof name !== 'string' || typeof text !== 'string' || !Number.isFinite(validForMs) || validForMs <= 0) continue;
      const remaining = validForMs - elapsed;
      if (remaining <= 0) continue;
      const line = document.createElement('p');
      line.textContent = `${name}：「${text}」`;
      log.append(line);
      heardTimers.push(setTimeout(() => line.remove(), remaining));
    }
    // Keep the newest speaker visible even when the last line is very long.
    if (log.lastElementChild) log.scrollTop = log.lastElementChild.offsetTop;
  }

  // Invalidate only hearing, never the command or its original receipt lookup.
  function setTextOnly(value) {
    if (textOnly === value) return;
    textOnly = value;
    release();
    heardGeneration++;
    showHeard();
  }

  function scene() {
    const {present, place, transit, listeners = [], floor = [], walk, sky, life} = view || {};
    const motion = walk?.motion;
    // Rebuild even nested objects: renderers never share mutable host choices.
    const drawing = !textOnly && view && {
      present,
      place: place && {id:place.id, name:place.name},
      transit: transit && {name:transit.name, remaining:transit.remaining},
      listeners: listeners.map(({look, name, activity, x, y}) => ({look, name, activity, x, y})),
      floor: floor.map(({name,x,y}) => ({name,x,y})),
      sky: sky && {time:sky.time, weather:sky.weather, night:sky.night},
      life: life && {hanging:life.hanging, rack:life.rack},
      walk: walk && {x:walk.x, y:walk.y, facing:walk.facing, motion:motion && {
        path:motion.path.map(({x, y}) => ({x, y})), remainingMs:motion.remainingMs,
        durationMs:motion.durationMs, run:motion.run
      }}
    };
    $('map').hidden = !drawing;
    try {
      window.residentScene?.(drawing || null);
      if (!window.residentScene) setTextOnly(true);
    } catch {
      setTextOnly(true);
    }
    document.body.classList.toggle('text', textOnly);
    $('map').hidden = textOnly || !view;
    $('modeLabel').textContent = textOnly ? '地图' : '文字';
    $('camera').hidden = $('skin').hidden = !window.residentCamera || !view;
    $('summary').hidden = !textOnly || !view;
    const describe = entries => entries.map(item => item.activity ? `${item.name}（${item.activity}）` : item.name).join('、') || '暂无';
    const position = walk ? ` · ${walk.x}, ${walk.y}${motion ? '（移动中）' : ''}` : '';
    $('summary').textContent = !view ? '' : !present ? '当前未在场' : transit ? $('place').textContent :
      `当前位置：${place.name}${position}\n附近：${describe(listeners)}\n地上可拿：${describe(floor)}\n背包：${describe(view.bag)}${life?.summary ? `\n${life.summary}` : ''}`;
  }

  // The local scene adapter can also report an asynchronous drawing failure.
  new MutationObserver(() => {
    if (!textOnly && $('map').dataset.ready === 'text') {
      setTextOnly(true);
      scene();
    }
  }).observe($('map'), {attributes:true, attributeFilter:['data-ready']});

  function button(label, click, description = label) {
    const node = document.createElement('button');
    node.textContent = label;
    node.setAttribute('aria-label', description);
    node.onclick = click;
    return node;
  }

  function list(title, entries, action, empty) {
    const heading = document.createElement('h3');
    heading.textContent = title;
    const ul = document.createElement('ul');
    for (const {name, ref, storeRef} of entries) {
      const row = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = name;
      row.append(label, button(action, () => act(ref), `${action} ${name}`));
      if (storeRef) row.append(button('收纳', () => act(storeRef), `收纳 ${name}`));
      ul.append(row);
    }
    $('items').append(heading, entries.length ? ul : empty);
  }

  function choices() {
    const {life} = view;
    $('quick').hidden = !life;
    $('quick').classList.toggle('available', !!life?.actions.length);
    $('lifeSummary').textContent = life?.summary || '';
    for (const {label, ref} of life?.actions || []) {
      $('actions').append(button(label, () => act(ref)));
    }
    if (life && !life.actions.length && !life.summary) $('actions').append('这里暂时没有可做的事。');
    for (const exit of view.exits) {
      const route = button(exit.name, () => act(exit.ref), `前往 ${exit.name}`);
      route.dataset.exit = exit.id;
      $('routes').append(route);
    }
    if (!view.exits.length) $('routes').append('暂无可走的路');
    list('脚边', view.floor, '拿起', '没有可拿的物品');
    list('背包', view.bag, '放下', '背包是空的');
    if (view.atHome) list('家中收纳箱', view.box, '取回', '暂无可取的物品');
    for (const person of view.listeners) {
      const label = document.createElement('p');
      label.textContent = person.activity ? `${person.name} · ${person.activity}` : person.name;
      $('nearby').append(label);
      if (!person.ref) continue;
      $('people').append(button(`对${person.name}说`, () => {
        selected = person;
        $('target').textContent = `对${person.name}说`;
        $('composer').hidden = false;
        $('words').focus();
      }));
    }
    if (!$('people').childElementCount) $('people').append('附近没有可当面说话的人。');
  }

  function panel(open) {
    if (open) release();
    openPanel = open;
    for (const id of toggles) {
      const toggle = $(id);
      const section = $(toggle.getAttribute('aria-controls'));
      section.hidden = id !== open;
      toggle.setAttribute('aria-expanded', String(!section.hidden));
      if (!section.hidden) {
        (section.querySelector('button:not(.close)') || section.querySelector('.close')).focus();
      }
    }
  }

  function render(next, heardTicket, elapsed) {
    clearTimeout(expiry);
    if (next?.present && Number.isFinite(next.validForMs)) {
      expiry = setTimeout(() => {
        render(null);
        feedback('停留已到期，请刷新确认。', true);
        if (!busy) update();
      }, next.validForMs - elapsed);
    }
    const {heard, ...state} = next || {};
    const {present, place, transit, join, leave, sky, walk} = state;
    const local = present && place && !transit;
    const moved = view?.place?.id !== place?.id;
    view = next && state;
    if (!local) heardGeneration++;
    if (!present || !walk || (!walk.motion && (!local || !walk.ref))) release();
    $('sky').hidden = !sky;
    $('weather').textContent = sky?.weather || '';
    $('time').textContent = sky?.time || '';
    $('weatherIcon').setAttribute('href', sky?.night ? '#moon' : sky?.weather === '晴' ? '#sun' : '#cloud');
    $('stop').hidden = !present || !walk?.stop;
    $('pad').hidden = !present || !(walk?.ref || walk?.stop);
    $('follow').hidden = !present;
    if (!present) $('run').setAttribute('aria-pressed', 'false');
    showHeard(local && heardTicket === heardGeneration ? heard : null, elapsed);
    selected = null;
    $('target').textContent = '';
    $('composer').hidden = true;
    if (!present) $('words').value = '';
    $('place').textContent = !next ? '待核实' : !present ? '未在场' : transit ?
      `前往${transit.name} · ${transit.remaining > 0 ? `约 ${transit.remaining} 秒` : '等待确认'}` : place.name;
    $('identity').textContent = present ? '隔离小镇 · 居民' : '隔离小镇';
    $('isolation').hidden = !present;
    $('welcome').hidden = !join;
    $('leave').hidden = !leave;
    $('local').hidden = !local;
    for (const id of ['routes', 'items', 'people', 'actions', 'lifeSummary', 'nearby']) $(id).replaceChildren();
    if (!local || moved || walk?.motion || (openPanel === 'quick' && !state.life)) panel(null);
    if (local) choices();
    scene();
  }

  async function request(path, body) {
    const headers = {'X-EMA-Lab':'resident'};
    if (body) headers['Content-Type'] = 'application/json';
    const startedAt = performance.now();
    const response = await fetch(path, {
      method:body ? 'POST' : 'GET', headers, body:JSON.stringify(body),
      cache:'no-store', redirect:'error', signal:AbortSignal.timeout(8000)
    });
    const data = await response.json();
    if (response.status !== 200) {
      if (response.status >= 500) throw new Error('Unconfirmed');
      return {error:data.error || '操作不可用，请刷新。'};
    }
    return {...data, startedAt};
  }

  function lockControls() {
    for (const node of document.querySelectorAll('#leave,#refresh,#check,#join,#stop,#local section button,textarea,#bar button')) {
      node.disabled = busy || !!(view?.walk?.motion && node.closest('#local'));
    }
  }

  // Only one request can own the view. An interrupted write can only become a lookup.
  async function update(command, poll = false) {
    if (busy) return;
    busy = true;
    let continued = false;
    clearTimeout(timer);
    if (!poll) polls = 0;
    const ticket = generation;
    const heardTicket = heardGeneration;
    const wasMoving = view?.transit;
    const wasPresent = view?.present;
    const focus = document.activeElement;
    $('check').hidden = true;
    lockControls();
    if (!poll && !command?.walk) feedback(command ? '正在确认…' : pending ? '正在查原回执…' : '正在读取小镇…');
    try {
      let result;
      if (command) {
        remember(command.requestId);
        try { result = await request('/act', command); }
        catch { if (ticket === generation) feedback('结果未知，正在查原回执…'); }
        if (ticket !== generation) return;
      }
      if (pending && !result?.receipt && !result?.error) {
        release();
        result = await request('/receipt', {requestId:pending});
        if (!result.receipt) throw new Error('Unconfirmed');
      }
      if (!pending) result = await request('/state');
      if (ticket !== generation) return;
      remember(null);
      const {view:next, receipt, error} = result;
      if (error || !next) {
        render(null);
        feedback(error || '无法读取现场，请刷新。', true);
        return;
      }
      const speech = command?.text && receipt?.status === 'committed' && next.present;
      if (speech) {
        $('words').value = '';
        panel(null);
      }
      const expired = view?.present && !next.present && !receipt;
      // Count transport and decoding against both the presence and each audible line.
      const elapsed = performance.now() - result.startedAt;
      const stale = next.present && Number.isFinite(next.validForMs) && next.validForMs <= elapsed;
      render(stale ? null : next, heardTicket, elapsed);
      if (command?.walk && (!next.walk?.motion || receipt?.status === 'blocked')) release();
      if (command?.walk && next.walk?.motion && receipt?.status !== 'blocked') {
        feedback(next.walk.motion.run ? '跑步中' : '步行中');
        tone(220);
      } else if (receipt) {
        const joined = !wasPresent && next.present && next.walk && receipt.status === 'committed';
        const hint = joined && !textOnly ? matchMedia('(any-pointer:coarse)').matches
          ? '\n点地或按住方向键移动，点「跑」切换跑步。' : '\n点地或按 WASD 行走，按住 Shift 跑步。' : '';
        feedback((speech ? `我说：「${command.text}」\n` : '') + receipt.message + hint, receipt.status === 'blocked');
      }
      else if (stale) feedback('停留已到期，请刷新确认。', true);
      else if (expired) feedback('本次停留已结束，请重新入住。', true);
      else if (wasMoving && next.place) feedback(`当前位置：${next.place.name}`);
      else if (!poll || (!next.walk?.motion && polls)) feedback();
      if (stale) return;
      if (next.transit || next.walk?.motion) {
        // Transit is a route, not permission for another local step.
        const wait = Math.max(40, next.walk?.motion?.remainingMs ?? 700);
        if (++polls <= 15) timer = setTimeout(() => update(null, true), wait);
        else feedback('仍在等待确认，请刷新查看。', true);
      } else {
        // Host references are short-lived. Refresh the choices, never replay a selection.
        timer = setTimeout(() => update(null, true), 55000);
        continued = poll && held.size > 0;
      }
    } catch {
      if (ticket !== generation) return;
      render(null);
      feedback(pending ? '结果未知，请核对原单。' : '无法读取现场，请刷新。', true);
    } finally {
      if (ticket !== generation) return;
      busy = false;
      lockControls();
      $('check').hidden = !pending;
      $('refresh').hidden = !!pending;
      if (document.activeElement === document.body && focus !== document.body) {
        const target = focus.getClientRects().length ? focus : document.querySelector('[aria-expanded=true]')
          || (pending ? $('check') : !view ? $('refresh') : view.join ? $('join') : $('pack'));
        target.focus({preventScroll:true});
      }
      if (continued) step();
    }
  }

  function act(ref, text, walk) {
    if (!ref || busy || pending) return;
    if (!walk) release();
    const command = {requestId:crypto.randomUUID(), ref};
    if (walk) command.walk = walk;
    if (text !== undefined) command.text = text;
    update(command);
  }

  function speak() {
    if (!selected) return;
    if (!$('words').value.trim()) {
      feedback('请先写下想说的话。', true);
      $('words').focus();
      return;
    }
    act(selected.ref, $('words').value);
  }

  $('stop').onclick = () => act(view?.walk?.stop);
  $('join').onclick = () => act(view?.join);
  $('leave').onclick = () => act(view?.leave);
  $('mode').onclick = () => { setTextOnly(!textOnly); scene(); };
  $('check').onclick = $('refresh').onclick = () => update();
  $('send').onclick = speak;
  $('words').onkeydown = event => {
    if (event.isComposing || event.keyCode === 229 || event.shiftKey || event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) speak();
  };
  for (const id of toggles) {
    $(id).onclick = () => panel($(id).getAttribute('aria-expanded') === 'true' ? null : id);
  }
  function close() {
    const toggle = document.querySelector('[aria-expanded=true]');
    panel(null);
    toggle?.focus();
  }
  for (const node of document.querySelectorAll('.close')) node.onclick = close;
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { release(); close(); }
    if (event.repeat && event.key === 'Enter' && event.target.tagName === 'BUTTON') event.preventDefault();
  });
  // Visual settings are local; camera changes never fetch state or submit an action.
  function adjust(reset = false) {
    if (textOnly || !window.residentCamera) return;
    try { window.residentCamera({...camera, reset}); }
    catch { setTextOnly(true); scene(); }
  }
  function zoom(delta) {
    camera.zoom = Math.min(2, Math.max(0.6, Math.round((camera.zoom + delta) * 10) / 10));
    adjust();
  }
  $('zoomIn').onclick = () => zoom(0.2);
  $('zoomOut').onclick = () => zoom(-0.2);
  $('reset').onclick = () => { camera.zoom = 1; adjust(true); };
  $('follow').onclick = () => {
    camera.follow = !camera.follow;
    $('follow').setAttribute('aria-pressed', String(camera.follow));
    $('follow').querySelector('span').textContent = camera.follow ? '跟随' : '观察';
    adjust();
  };
  $('skin').onclick = () => {
    const autumn = camera.skin === 'day';
    camera.skin = autumn ? 'autumn' : 'day';
    $('skin').setAttribute('aria-pressed', String(autumn));
    $('skin').title = autumn ? '恢复原色' : '换上秋色';
    document.body.classList.toggle('autumn', autumn);
    adjust(); scene();
  };

  // A short, quiet tap. No audio context until explicitly enabled.
  let audio;
  function tone(hz) {
    if (!audio) return;
    const node = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime;
    node.frequency.setValueAtTime(hz, now);
    node.frequency.exponentialRampToValueAtTime(hz / 2, now + 0.07);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
    node.connect(gain).connect(audio.destination);
    node.start(); node.stop(now + 0.08);
  }
  $('sound').onclick = () => {
    try {
      if (audio) { audio.close(); audio = null; }
      else audio = new AudioContext();
    } catch { feedback('浏览器无法开启音效。', true); }
    $('sound').setAttribute('aria-pressed', String(!!audio));
    $('sound').title = audio ? '关闭音效' : '开启音效';
    $('sound').querySelector('use').setAttribute('href', audio ? '#volume' : '#mute');
  };
  document.addEventListener('click', event => {
    if (event.target.closest('button:not([data-dir])')) tone(820);
  });

  // One key/pointer choice per settled step, never OS key-repeat or a frame loop.
  const directions = {KeyW:'N', KeyS:'S', KeyA:'W', KeyD:'E'};
  function release() {
    held.clear();
    shift = false;
  }
  function run() { return shift || $('run').getAttribute('aria-pressed') === 'true'; }
  $('run').onclick = () => $('run').setAttribute('aria-pressed', String($('run').getAttribute('aria-pressed') !== 'true'));
  function step() {
    const direction = [...held.values()].at(-1);
    if (!direction || openPanel || view?.transit || view?.walk?.motion || document.hidden) return;
    act(view?.walk?.ref, undefined, {direction, run:run()});
  }
  function hold(key, direction) {
    if ($('pad').hidden || openPanel) return;
    held.set(key, direction);
    step();
  }
  for (const pad of document.querySelectorAll('[data-dir]')) {
    pad.onpointerdown = event => {
      if (event.button !== 0) return;
      pad.setPointerCapture(event.pointerId);
      hold(event.pointerId, pad.dataset.dir);
    };
    pad.onlostpointercapture = pad.onpointercancel = pad.onpointerup = event => held.delete(event.pointerId);
    pad.onclick = event => {
      if (event.detail === 0) { hold('button', pad.dataset.dir); held.delete('button'); }
    };
  }
  window.addEventListener('resident-point', ({detail}) => {
    if (textOnly || openPanel || !camera.follow || $('local').hidden || view?.walk?.motion || held.size) return;
    if (!Number.isSafeInteger(detail?.x) || !Number.isSafeInteger(detail?.y) ||
        detail.x < 0 || detail.x > 1360 || detail.y < 0 || detail.y > 765) return;
    act(view.walk?.ref, undefined, {x:detail.x, y:detail.y, run:run()});
  });
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.repeat || event.defaultPrevented ||
        event.altKey || event.ctrlKey || event.metaKey || openPanel ||
        event.target.closest('textarea,input,select,[contenteditable]')) return;
    shift = event.shiftKey;
    if (event.code in directions) hold(event.code, directions[event.code]);
    const shortcut = {KeyE:'quick', KeyB:'pack', KeyT:'talk'}[event.code];
    if (shortcut && !$('local').hidden && !$(shortcut).hidden) $(shortcut).click();
    if (event.target === $('map')) {
      if (event.key === '+' || event.key === '=') zoom(0.2);
      if (event.key === '-') zoom(-0.2);
      if (event.key === 'Home') $('reset').click();
    }
  });
  document.addEventListener('keyup', event => {
    held.delete(event.code);
    shift = event.shiftKey;
  });
  document.addEventListener('compositionstart', release);
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', release);
  window.addEventListener('pagehide', () => {
    generation++;
    clearTimeout(timer);
    render(null);
    feedback();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      busy = false;
      update();
    }
  });
  update();
})();
