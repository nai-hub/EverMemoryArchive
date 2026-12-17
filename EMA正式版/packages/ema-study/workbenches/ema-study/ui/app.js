"use strict";

const el = id => document.getElementById(id);
const names = { group: "三人群聊", yun: "小云", lu: "小鹿", me: "我" };
const rooms = ["group","yun","lu"];
const tabs = document.querySelectorAll("[data-room]");
const mentions = document.querySelectorAll("[data-person]");
const historyBox = el("history");
const form = document.querySelector("footer form");
const draft = form.querySelector("textarea");
const dialog = document.querySelector("dialog");
const base = "/api/plugins/@local/ema-study";
const drafts = new Map();
const pending = new Map();
const uncertain = new Map();
let room;
let seq;
let generation = 0;
let life;
let social;
let ai;
function showMode(model) {
 if(ai===undefined)ai=!!model;
 el("mode").disabled=!model;
 el("mode").textContent=ai&&model?"AI 对话":"指令模式";
 el("mode").setAttribute("aria-pressed",String(ai&&!!model));
 el("mode").title=model||"宿主未加载模型";
 document.querySelector(".local").textContent=model?model+" · 每人每天 6 次推理":"本地指令模式";
}
el("mode").onclick=()=>{ai=!ai;showMode(el("mode").title);};

let controlling;
const activityNames = { read: "读书", tea: "泡茶", eat: "吃饭", sleep: "睡觉" };
const steps = document.querySelectorAll("[data-advance]");
const events = document.querySelectorAll("[data-event]");
let expanded = window.matchMedia("(min-width: 860px) and (min-height: 730px)").matches;
let together = false;

function controls() {
  const busy = pending.has(room);
  const unavailable = !!controlling || pending.size > 0 || !life;
  for (const button of steps) button.disabled = unavailable;
  for (const button of events) button.disabled = unavailable || !social;
  el("switch").disabled = unavailable;
  el("send").disabled = !!controlling || busy || seq == null || !draft.value.trim();
  el("send").firstChild.data = busy ? "发送中" : "发送";
  el("reload").disabled = busy || !!controlling;
  el("race").hidden = room !== "group";
  for (const button of mentions) {
    button.hidden = room !== "group";
    button.setAttribute("aria-pressed",String(draft.value.includes(button.textContent)));
  }
}

function menu(open) {
  el("menu").hidden = !open;
  el("actions").setAttribute("aria-expanded",String(open));
}

function fill(text) {
  draft.value = text;
  drafts.set(room,text);
  menu(false);
  controls();
  draft.focus();
}

function clock(min) {
  const pad = value => String(value).padStart(2,"0");
  return "第 " + (Math.floor(min / 1440) + 1) + " 天 " + pad(Math.floor(min / 60) % 24) + ":" + pad(min % 60);
}

function entry(list, label, text) {
  const item = document.createElement("li");
  const caption = document.createElement("small");
  caption.textContent = label;
  item.append(caption, text);
  list.append(item);
}

function readSocial(data) {
  social = data?.social;
  const letters = el("letters");
  const log = el("witnesses");
  letters.replaceChildren();
  log.replaceChildren();
  el("mail-title").textContent = "";
  el("mail").hidden = room === "group" || !social;
  el("together").hidden = !social;
  el("social").hidden = !together || !social;
  if (!social) return;
  const { invite, music, disabledUntil } = social;
  const state = { pending: "待确认", accepted: "已同意", declined: "已婉拒", expired: "已过期", ended: "已结束" };
  let invitation = "还没有约定。可先在群聊选一位发起人。";
  if (invite) {
    invitation = names[invite.from] + " 邀请 " + names[invite.to] + " · 第 " + invite.version + " 版 · " + state[invite.status];
    if (invite.status === "pending") {
      invitation += "。";
      if (life.minute < invite.notBefore) invitation += clock(invite.notBefore) + " 起，";
      invitation += "请" + names[invite.to] + "在" + clock(invite.expires) + " 前回应。";
    }
  }
  el("invitation").textContent = invitation;
  el("music").textContent = disabledUntil > life.minute ? "检修至" + clock(disabledUntil)
    : music ? (music.volume === "loud" ? "大音量 · 会打断阅读" : "轻声播放") + " · " + clock(music.until) + " 结束"
    : "安静中 · 每曲 15 分钟";
  if (room !== "group") {
    el("mail-title").textContent = "给" + names[room] + "的信";
    for (const letter of [...(data.letters || [])].reverse()) {
      entry(letters, clock(letter.minute) + (letter.read ? " · 已读" : " · 未读"), letter.text);
    }
    if (!letters.childElementCount) letters.textContent = "还没有投信。";
  }
  for (const event of [...social.log].sort((a,b) => b.seq - a.seq)) {
    const who = event.seenBy.map(actor => names[actor]).join("、");
    entry(log, clock(event.minute) + " · 记录 " + event.seq + " · " + (who ? who + "在场" : "无人见证"), event.text);
  }
  if (!log.childElementCount) log.textContent = "还没有新见闻。";
}

function readScene(data) {
  for (const node of document.querySelectorAll("dd")) node.textContent = data?.scene[node.id] ?? "—";
  seq = data?.seq;
  life = data?.life;
  readSocial(data);
  el("life").hidden = !life;
  el("update").textContent = "";
  if (life) {
    el("clock").textContent = clock(life.minute);
    el("power").textContent = life.power ? "有电" : "停电中";
    el("life").classList.toggle("dark", !life.power);
    el("switch").textContent = life.power ? "停电" : "来电";
    for (const actor of ["yun","lu"]) {
      const card = el(actor + "-life");
      const state = life.actors[actor];
      const act = state.activity;
      card.querySelector("span").textContent = social?.music?.joint ? "一起听曲中" : act
        ? activityNames[act.kind] + (act.paused ? (act.reason === "noise" ? " 因噪声暂停" : act.reason === "power" ? " 因停电暂停" : " 暂停") : "") + " " + act.progress + "/" + act.duration + " 分"
        : "空闲";
      const bar = card.querySelector("progress");
      bar.max = social?.music?.joint ? 15 : act?.duration || 1;
      bar.value = social?.music?.joint ? life.minute - social.music.started : act?.progress || 0;
      bar.classList.toggle("paused", !!act?.paused);
      card.querySelector("small").textContent = "饥饿 " + Math.round(state.hunger) + " · 疲劳 " + Math.round(state.fatigue) + " · 读完 " + state.chapters + " 章";
    }
    el("stock").textContent = "茶叶 " + life.teaLeaves + " 份　可用杯 " + life.cups + " 只　成茶 " + life.brewed + " 杯　餐食 " + life.meals + " 份";
    showPanel(expanded);
  }
  el("version").textContent = data ? "第 " + seq + " 步" : "";
}

function intro() {
  const isGroup = room === "group";
  const example = isGroup ? "@小云 @小鹿 拿书" : room === "yun" ? "记住 橘子汽水" : "暗号是什么";
  const card = el("intro").content.cloneNode(true);
  card.querySelector("h2").textContent = isGroup ? "一本书，谁先拿到？" : "和" + names[room] + "说悄悄话";
  card.querySelector("p").textContent = isGroup ? "两个人同时伸手，也只有一人能拿到。试试一起叫她们。" : "和小云约个暗号，再分别问问她们。";
  const button = card.querySelector("button");
  button.textContent = example + "　↗";
  button.onclick = () => fill(example);
  return card;
}

function display(data) {
  showMode(data.model);
  readScene(data);
  historyBox.replaceChildren();
  el("notice").textContent = "";
  if (!data.messages.length) historyBox.append(intro());
  for (const { from, text } of data.messages) {
    const row = document.createElement("div");
    row.className = "row";
    if (from === "me") row.classList.add("mine");
    else {
      const img = document.createElement("img");
      img.src = from === "yun" ? "yun.svg" : "lu.svg";
      img.alt = "";
      row.append(img);
    }
    const body = document.createElement("div");
    const author = document.createElement("small");
    author.textContent = names[from];
    const message = document.createElement("p");
    message.textContent = text;
    body.append(author,message);
    row.append(body);
    historyBox.append(row);
  }
  historyBox.scrollTop = data.messages.length ? historyBox.scrollHeight : 0;
}

async function request(target, payload, operation = "/send") {
  const response = await fetch(base + (payload ? operation : "/room?room=" + target), {
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(115000),
    ...(payload && { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(payload) })
  });
  if (response.status === 401 || response.status === 403) throw new Error("请在登录后的 Penguin 工作台打开书房。");
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || "请求失败，请刷新会话。");
  if (data.room !== target || !Number.isSafeInteger(data.seq) || !data.scene || !Array.isArray(data.messages)) {
    throw new Error("会话校验失败，请刷新。");
  }
  return data;
}

function errorMessage(error) {
  return error instanceof TypeError || error instanceof SyntaxError || error.name === "TimeoutError"
    ? "暂时无法确认结果，请刷新会话再试。"
    : error.message;
}

async function select(target) {
  const ticket = ++generation;
  room = target;
  readScene(null);
  menu(false);
  historyBox.replaceChildren();
  el("notice").textContent = "正在读取会话…";
  el("title").textContent = names[room] + (room === "group" ? "" : " · 私聊");
  el("hint").textContent = room === "group" ? "两人都看得到，只有被 @ 的人回复" : "仅你和" + names[room] + "可见，物品变化共享";
  draft.placeholder = room === "group" ? "@小云 看看" : "给" + names[room] + "发消息…";
  draft.value = drafts.get(room) || "";
  for (const tab of tabs) tab.setAttribute("aria-pressed",String(tab.dataset.room === room));
  controls();
  // Three conversations share a clock. Wait for any outstanding write before reading it.
  await Promise.all([...pending.values(), controlling]);
  if (ticket !== generation) return;
  try {
    const data = await request(target);
    if (ticket !== generation) return;
    display(data);
  } catch (err) {
    if (ticket === generation) el("notice").textContent = errorMessage(err);
  } finally {
    if (ticket === generation) controls();
  }
}

form.onsubmit = event => {
  event.preventDefault();
  if (el("send").disabled) return;
  const text = draft.value.trim();
  if (room === "group" && !/@小[云鹿]/.test(text)) {
    el("notice").textContent = "请先 @小云 或 @小鹿，也可以同时选两人。";
    return;
  }
  const target = room;
  const ticket = generation;
  const saved = draft.value;
  const last = uncertain.get(target);
  const payload = last?.text === text && last.ai===ai ? last : { room, text, ai, id: crypto.randomUUID(), expected: seq };
  uncertain.set(target,payload);
  menu(false);
  el("notice").textContent = "";
  if(ai) el("notice").textContent="正在想怎么回应…";
  const sending = request(target,payload).then(data => {
    uncertain.delete(target);
    if (drafts.get(target) === saved) {
      drafts.delete(target);
      if (room === target) draft.value = "";
    }
    if (ticket === generation) display(data);
  }).catch(err => {
    if (ticket === generation) el("notice").textContent = errorMessage(err);
  }).finally(() => {
    pending.delete(target);
    if (room === target) controls();
  });
  pending.set(target,sending);
  controls();
};

function showPanel(open) {
  if (open && together) showSocial(false);
  expanded = open;
  el("panel").hidden = !open;
  el("toggle").setAttribute("aria-expanded",String(open));
}

function showSocial(open) {
  if (open) showPanel(false);
  together = open;
  el("social").hidden = !open;
  el("together").setAttribute("aria-expanded", String(open));
}

async function adjust(change) {
  if (!life || controlling || pending.size) return;
  const ticket = generation;
  const operation = {room, id: crypto.randomUUID(), expected: seq, minute: life.minute, ...change};
  controlling = request(room, operation, "/control").then(data => {
    if (generation !== ticket) return;
    // Time controls do not navigate, overwrite drafts or add text to the chat.
    showMode(data.model);
    readScene(data);
  }).catch(error => {
    if (generation !== ticket) return;
    el("update").textContent = errorMessage(error) + " 请刷新核对时间。";
  }).finally(() => {
    controlling = undefined;
    controls();
  });
  controls();
  await controlling;
}

el("toggle").onclick = () => showPanel(!expanded);
el("together").onclick = () => showSocial(!together);
for (const button of events) button.onclick = () => adjust({ event: button.dataset.event });
for (const button of document.querySelectorAll("[data-command]")) button.onclick = () => {
  const invite = social?.invite;
  const responding = button.hasAttribute("data-reply") && invite?.status === "pending";
  const target = responding ? "@" + names[invite.to] : draft.value.match(/@小[云鹿]/)?.[0] || "@小云";
  fill((room === "group" ? target + " " : "") + button.textContent);
};
el("write-letter").onclick = () => {
  if (room !== "group") fill("来信 " + draft.value.replace(/^来信\s*/, ""));
};
el("switch").onclick = () => adjust({ power: !life.power });
for (const button of steps) button.onclick = () => adjust({ advance: Number(button.dataset.advance) });

for (const tab of tabs) tab.onclick = () => select(tab.dataset.room);
for (const button of mentions) button.onclick = () => {
  const name = button.textContent;
  const value = draft.value;
  fill(value.includes(name) ? value.replace(name,"").trimStart() : name + " " + value);
};
el("race").onclick = () => fill("@小云 @小鹿 拿书");
el("actions").onclick = () => menu(el("menu").hidden);
for (const action of ["共同经历","看看","拿书","读书","泡茶","吃饭","睡觉","状态","暂停","继续","取消活动","放回桌上","打开抽屉","放进抽屉","关闭抽屉","去门厅","去书房","去咖啡馆","用错钥匙","解锁","开门","记住 橘子汽水","暗号是什么"]) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = action;
  button.onclick = () => {
    const targets = draft.value.match(/@小[云鹿]/g) || [];
    fill((room === "group" ? (targets.join(" ") || "@小云") + " " : "") + action);
  };
  el("menu").append(button);
}
el("help").onclick = () => dialog.showModal();
el("reload").onclick = () => select(room);
draft.oninput = () => {
  drafts.set(room,draft.value);
  controls();
};
draft.onkeydown = event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    form.requestSubmit();
  }
};
document.addEventListener("keydown",event => {
  if (event.key === "Escape") menu(false);
});
document.addEventListener("click",event => {
  if (!event.target.closest("#menu,#actions")) menu(false);
});
select("group");
