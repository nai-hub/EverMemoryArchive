// Shared offline shell. No workbench bootstrap. Camera and chat share only the viewport.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const focus = el => el.focus({preventScroll:true});
  const composing = event => event.isComposing || event.keyCode === 229;
  const map = $('map'), preview = $('preview'), card = $('world-card');
  const arrows = {Left:[64,0], Right:[-64,0], Up:[0,64], Down:[0,-64]};
  let scene;
  function showPreview(open) {
    preview.hidden = !open;
    card.setAttribute('aria-expanded', String(open));
    focus(open ? $('preview-title') : card);
  }
  card.onclick = () => showPreview(preview.hidden);
  $('close-preview').onclick = () => showPreview(false);
  map.addEventListener('scenechange', ({detail}) => {
    $('notice').hidden = true;
    $('playback').disabled = false;
    for (const input of $('playback').querySelectorAll('select,input')) {
      if (!Object.hasOwn(detail,input.id)) continue;
      if (input.type === 'checkbox') input.checked = detail[input.id];
      else input.value = detail[input.id];
    }
    $('scale').value = `${detail.scale}×`;
    if ($('description').textContent !== detail.description) $('description').textContent = detail.description;
  });
  function unavailable(reason) {
    $('notice').textContent = '地图暂不可用，请打开左上角文字视图';
    $('notice').hidden = false;
    $('playback').disabled = true;
    $('description').textContent = `${reason || '无法读取样例。'} 请检查文件是否齐全，再刷新页面。`;
  }
  map.addEventListener('sceneerror', event => unavailable(event.detail));
  $('playback').onchange = ({target}) => {
    scene.set({[target.id]: target.type === 'checkbox' ? target.checked : target.value});
  };
  $('zoom-in').onclick = () => scene?.zoom(2);
  $('zoom-out').onclick = () => scene?.zoom(0.5);
  $('reset').onclick = () => scene?.reset();
  for (const button of $('pan').querySelectorAll('button')) {
    button.onclick = () => scene?.pan(...arrows[button.dataset.pan]);
  }
  map.onkeydown = event => {
    if (composing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    const {key} = event;
    if (key.startsWith('Arrow') && arrows[key.slice(5)]) scene?.pan(...arrows[key.slice(5)]);
    else if (key === '+' || key === '=') scene?.zoom(2);
    else if (key === '-' || key === '−') scene?.zoom(0.5);
    else if (key === 'Home') scene?.reset();
    else return;
    event.preventDefault();
  };
  map.addEventListener('wheel', event => {
    event.preventDefault();
    if (event.deltaY) scene?.zoom(event.deltaY < 0 ? 2 : 0.5, event.clientX, event.clientY);
  }, {passive:false});

  // Pointer capture keeps ownership on the surface where a gesture started.
  const pointers = new Map();
  const distance = () => {
    const [a,b] = pointers.values();
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  };
  let pinch;
  map.onpointerdown = event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    focus(map);
    map.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, event);
    if (pointers.size === 2) pinch = distance();
  };
  map.onpointermove = event => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    pointers.set(event.pointerId, event);
    if (pointers.size === 1) {
      scene?.pan(event.clientX - last.clientX, event.clientY - last.clientY);
    } else {
      const span = distance();
      if (!span || !pinch) { pinch = span; return; }
      if (span / pinch > 1.25 || span / pinch < 0.8) {
        const [a,b] = pointers.values();
        scene?.zoom(span > pinch ? 2 : 0.5, (a.clientX+b.clientX)/2, (a.clientY+b.clientY)/2);
        pinch = span;
      }
    }
  };
  map.onpointerup = map.onpointercancel = map.onlostpointercapture = event => pointers.delete(event.pointerId);
  function stopDrag() {
    for (const id of pointers.keys()) if (map.hasPointerCapture(id)) map.releasePointerCapture(id);
    pointers.clear();
  }
  map.onblur = stopDrag;
  window.addEventListener('blur', stopDrag);
  window.addEventListener('pagehide', event => { if (!event.persisted) scene?.destroy(); });
  try { scene = window.emaScene.mount(map); }
  catch { unavailable(); }

  // Local fiction. Counts are the reader's, not the friends' reading states.
  const avatarUrl = new URL('avatar.png', document.currentScript.src).href;
  const rooms = window.emaSampleRooms ?? [
    {name:'公开聊天室', unread:0, messages:[
      ['阿澄','16:30','谁的风筝挂在邮局门口了？'],
      ['小葵','16:32','我的！那条蓝鲸鱼的尾巴还在吗？'],
      ['阿澄','16:33','在，正替邮局看风向呢。'],
    ]},
    {name:'阿澄', unread:1, messages:[
      ['我','15:08','下午还去找贝壳吗？'], ['阿澄','15:12','带上小桶，等潮水退一点。'],
      ['阿澄','17:36','刚在海边捡了一小兜贝壳，\n想给你做个风铃。'], ['我','17:37','好啊！我要最大的那枚'],
      ['阿澄','17:39','那枚不行，它跑了。'], ['我','17:40','哈哈哈，你把谁家房子捡走了'],
      ['阿澄','17:42','一只寄居蟹的。还好没打孔，\n差点给人家开个天窗。'],
    ]},
    {name:'小葵', unread:0, messages:[['小葵','16:50','风筝找到了！下回给它系两根线。']]},
  ];
  const drawer = $('drawer'), handle = $('handle'), draft = $('draft'), scroll = $('scroll');
  const picker = $('mention-picker'), narrow = matchMedia('(max-width:760px)');
  let room = null;
  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function avatar(name) {
    const icon = node('span', '', 'avatar');
    icon.setAttribute('aria-hidden','true');
    const portrait = rooms.find(r => r.name === name)?.portrait;
    if (portrait || name === '阿澄') {
      const img = node('img');
      img.alt = '';
      img.src = portrait || avatarUrl;
      icon.append(img);
    } else if (name === rooms[0].name) {
      icon.classList.add('town');
      icon.textContent = '镇';
    } else icon.textContent = name.at(-1);
    return icon;
  }
  function refreshContacts() {
    const total = rooms.reduce((n,r) => n + r.unread, 0);
    $('unread').textContent = total;
    $('unread').hidden = !total;
    handle.setAttribute('aria-label', !drawer.hidden ? '收起聊天' : total ? `展开聊天，${total} 条未读` : '展开聊天');
    for (const r of rooms) {
      const copy = node('span',r.name);
      const [author,,body] = r.messages.at(-1) ?? [];
      const recent = author ? `${author}：${body}` : '暂无消息';
      copy.append(node('small', r.draft ? `草稿：${r.draft}` : recent));
      r.contact.replaceChildren(avatar(r.name),copy);
      if (r.unread) {
        const badge = node('span', r.unread, 'count');
        badge.setAttribute('aria-label',`${r.unread} 条未读`);
        r.contact.append(badge);
      }
    }
  }
  function message([author,time,text]) {
    const mine = author === '我';
    const row = node('div','','message' + (mine ? ' mine' : ''));
    if (!mine) row.append(avatar(author));
    const content = node('div');
    content.append(node('small',`${author} · ${time}`),node('div',text,'bubble'));
    row.append(content);
    return row;
  }
  function renderThread() {
    const pub = room === rooms[0];
    $('room-title').textContent = pub ? room.name : `${room.name} · 单聊`;
    $('public-tools').hidden = !pub;
    $('personal').hidden = pub;
    $('audience').textContent = pub ? `本世界成员：我、${rooms.slice(1).map(r => r.name).join('、')}` : `仅我和${room.name}`;
    draft.placeholder = pub ? '在公开聊天室发言…' : `给${room.name}写一条消息…`;
    draft.setAttribute('aria-describedby',pub ? 'public-tools length' : 'length');
    draft.value = room.draft || '';
    updateDraft();
    $('earlier').hidden = !room.start;
    $('messages').replaceChildren(...room.messages.slice(room.start).map(message));
    scroll.scrollTop = room.position ?? scroll.scrollHeight;
    room.unread = 0;
  }
  $('earlier').onclick = () => {
    const first = $('messages').firstChild;
    const y = first.getBoundingClientRect().top;
    $('messages').prepend(...room.messages.slice(0,room.start).map(message));
    room.start = 0;
    $('earlier').hidden = true;
    scroll.scrollTop += first.getBoundingClientRect().top - y;
    focus(scroll);
  };

  // A closed drawer retains its previous layer. Only the mobile navigation
  // depth enters session history; message bodies and drafts stay in memory.
  let depth = 0, resume = 1;
  function syncViewport() {
    $('world').inert = narrow.matches && !drawer.hidden;
    if ($('world').inert && !drawer.contains(document.activeElement)) focus($('collapse'));
    const view = window.visualViewport;
    if (!view || view.scale !== 1) return;
    drawer.style.setProperty('--view-height', `${view.height}px`);
    drawer.style.setProperty('--view-top', `${view.offsetTop}px`);
  }
  narrow.addEventListener('change', syncViewport);
  window.visualViewport?.addEventListener('resize', syncViewport);
  window.visualViewport?.addEventListener('scroll', syncViewport);
  function display(level, selected = room) {
    const previous = depth, from = room;
    if (depth === 2) room.position = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1 ? null : scroll.scrollTop;
    hidePicker();
    if (level && !preview.hidden) showPreview(false);
    depth = level;
    if (level) resume = level;
    if (level >= 2) room = selected;
    drawer.hidden = !level;
    drawer.dataset.threadOpen = String(resume >= 2);
    handle.setAttribute('aria-expanded', String(!!level));
    $('list').hidden = level !== 1;
    $('conversation').hidden = level !== 2;
    $('details').hidden = level !== 3;
    if (level === 2) renderThread();
    syncViewport();
    refreshContacts();
    if (!level) focus(handle);
    if (level === 1) (previous > 1 ? from.contact : $('list-title')).focus();
    if (level === 2) focus(previous === 3 ? $('thread-more') : $('room-title'));
    if (level === 3) focus($('detail-title'));
  }
  function navigate(level, selected) {
    // Some file viewers disallow history changes. In-page controls still work.
    try {
      const current = history.state?.drawerDepth || 0;
      if (level < current) history.go(level - current);
      else if (narrow.matches) {
        for (let i = current + 1; i <= level; i++) history.pushState({drawerDepth:i}, '');
      }
    } catch { /* embedded viewer */ }
    display(level, selected);
  }
  window.addEventListener('popstate', ({state}) => {
    const level = state?.drawerDepth || 0;
    if (depth === 2 && level === 1 && !picker.hidden) {
      hidePicker();
      history.pushState({drawerDepth:2}, '');
      return;
    }
    if (level !== depth) display(room ? level : Math.min(1,level));
  });
  handle.onclick = () => navigate(depth ? 0 : resume);
  $('collapse').onclick = $('to-map').onclick = () => navigate(0);
  $('chat-back').onclick = () => navigate(1);
  $('thread-more').onclick = () => navigate(3);
  $('detail-back').onclick = () => navigate(2);
  for (const [i,r] of rooms.entries()) {
    r.start = Math.max(0,r.messages.length - 5);
    r.contact = node('button','','contact');
    r.contact.onclick = () => navigate(2,r);
    if (i === 1) $('contacts').append(node('h2','通讯录'));
    $('contacts').append(r.contact);
  }
  refreshContacts();

  // As in town.js, select @ at the caret, never parse a message as an action.
  let active = 0;
  function hidePicker() {
    picker.hidden = true;
    draft.removeAttribute('aria-activedescendant');
  }
  function highlight(index) {
    const options = [...picker.children];
    active = (index + options.length) % options.length;
    options.forEach((el,i) => el.setAttribute('aria-selected', String(i === active)));
    draft.setAttribute('aria-activedescendant', options[active].id);
    options[active].scrollIntoView({block:'nearest'});
  }
  function updatePicker() {
    hidePicker();
    if (room !== rooms[0] || draft.selectionStart !== draft.selectionEnd) return;
    const end = draft.selectionStart;
    const match = draft.value.slice(0,end).match(/(?:^|\s)@([^\s@]*)$/u);
    if (!match) return;
    const start = end - match[1].length - 1;
    picker.replaceChildren();
    for (const friend of rooms.slice(1)) {
      if (!friend.name.includes(match[1])) continue;
      const text = `@${friend.name} `;
      const item = node('button',text);
      item.type = 'button';
      item.tabIndex = -1;
      item.id = `mention-${picker.childElementCount}`;
      item.setAttribute('role','option');
      item.onpointerdown = event => event.preventDefault();
      item.onclick = () => {
        hidePicker();
        focus(draft);
        if (draft.value.length + text.length - (end-start) > draft.maxLength) {
          $('length').textContent = '点名后会超过 500 字';
          return;
        }
        draft.setRangeText(text,start,end,'end');
        updateDraft();
      };
      picker.append(item);
    }
    picker.hidden = !picker.childElementCount;
    if (!picker.hidden) highlight(0);
  }
  function updateDraft() {
    room.draft = draft.value;
    $('length').textContent = `${draft.value.length} / ${draft.maxLength}`;
    $('send').disabled = !draft.value.trim() || draft.value.length > draft.maxLength;
  }
  draft.oninput = event => {
    updateDraft();
    if (!event.isComposing) updatePicker();
  };
  draft.onclick = draft.oncompositionend = updatePicker;
  draft.onblur = draft.oncompositionstart = hidePicker;
  document.addEventListener('pointerdown', event => {
    if (event.target !== draft && !picker.contains(event.target)) hidePicker();
  });
  draft.onkeydown = event => {
    if (composing(event)) return;
    const {key} = event;
    if (!picker.hidden && ['ArrowUp','ArrowDown','Enter','Tab','Escape'].includes(key)) {
      event.preventDefault();
      event.stopPropagation();
      if (key === 'Escape') hidePicker();
      else if (key === 'ArrowUp' || key === 'ArrowDown') highlight(active + (key === 'ArrowUp' ? -1 : 1));
      else picker.children[active].click();
    } else if (key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      $('composer').requestSubmit();
    } else if (['ArrowLeft','ArrowRight','Home','End'].includes(key)) hidePicker();
  };
  $('composer').onsubmit = event => {
    event.preventDefault();
    if (depth !== 2 || !draft.value.trim() || draft.value.length > draft.maxLength) return;
    const local = ['我','仅本页',draft.value];
    room.messages.push(local);
    $('messages').append(message(local));
    scroll.scrollTop = scroll.scrollHeight;
    draft.value = '';
    updateDraft();
    hidePicker();
    focus(draft);
  };
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || composing(event)) return;
    if (!preview.hidden) showPreview(false);
    else if (depth) navigate(depth === 3 ? 2 : 0);
  });
})();
