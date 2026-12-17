import { apiUrl, escapeHtml as h, state, toErrorMessage } from "./state.js";

interface GroupPersonaModel {
  provider: string;
  modelId: string;
  displayName: string;
  source?: string;
}
interface Group {
  messages: { from: string; text: string }[];
  personaModels?: Record<string, GroupPersonaModel>;
}

const el = (id: string) => document.getElementById(id)!;
const nameOf = (id: string) => {
  const persona = state.personas.find((p) => p.id === id);
  return persona?.displayName || persona?.name || id;
};

async function request<T>(path: string, payload?: object): Promise<T> {
  const res = await fetch(
    apiUrl(path),
    payload
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: crypto.randomUUID(), ...payload }),
        }
      : { cache: "no-store" },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
  return data;
}

let group = false;
let openRoomVersion=0;
let sending = false;
let version = 0;
const picked = new Set<string>();
const drafts = new Map<string, string>();
let lastPersona = "";
let groupPersonaModels: Record<string, GroupPersonaModel> = {};

function renderGroupModelsBar() {
  const bar = document.getElementById("group-models-bar");
  if (!bar) return;
  if (!state.personas.length) {
    bar.innerHTML = "";
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  bar.innerHTML = state.personas
    .map((p) => {
      const charName = nameOf(p.id);
      const info = groupPersonaModels[p.id];
      const modelLabel = info
        ? info.displayName || info.modelId || info.provider || "未配置"
        : p.model?.modelId || "读取中…";
      const titleText = info?.provider
        ? `${charName}：${modelLabel} (${info.provider})`
        : `${charName}：${modelLabel}`;
      const pickedClass = picked.has(p.id) ? " is-picked" : "";
      return `<span class="group-model-badge${pickedClass}" data-persona-id="${h(p.id)}" title="${h(titleText)}"><span class="group-model-name">${h(charName)}</span><span class="group-model-sep" aria-hidden="true">：</span><span class="group-model-value">${h(modelLabel)}</span></span>`;
    })
    .join("");
}

export function refreshRooms() {
  el("contact-count").textContent = String(state.personas.length);
  el("contact-list").innerHTML = `
    <button data-group aria-pressed="${group}"><span class="group-symbol"><i class="glyph crystal"></i></span><span>群聊<small>与大家一起聊聊</small></span></button>
    ${state.personas
      .map(
        (
          p,
        ) => `<button data-contact="${h(p.id)}" aria-pressed="${!group && p.id === state.currentId}">
      <img alt="" src="${h(p.avatarDataUrl || "./icon.svg")}"><span>${h(nameOf(p.id))}<small>${h(drafts.get(p.id)?"[草稿] "+drafts.get(p.id):"单聊")}</small></span>
    </button>`,
      )
      .join("")}`;
  el("private-heading").textContent = state.currentId
    ? nameOf(state.currentId) + " · 单聊"
    : "单聊";
  el("mentions").innerHTML = state.personas
    .map(
      (p) =>
        `<button type="button" class="prompt-chip" data-mention="${h(p.id)}" aria-pressed="${picked.has(p.id)}">@${h(nameOf(p.id))}</button>`,
    )
    .join("");
  renderGroupModelsBar();
  el("private-stage").hidden = group;
  el("group-stage").hidden = !group;
  document.body.classList.toggle("group-active", group);
}

export function showPrivate() {
  group = false;
  const input = el("use-chat-input") as HTMLTextAreaElement;
  if (lastPersona !== state.currentId) {
    drafts.set(lastPersona, input.value);
    lastPersona = state.currentId;
    input.value = drafts.get(lastPersona) || "";
  }
  refreshRooms();
}

async function syncGroup(text?: string) {
  if (sending) return;
  const status = el("group-status");
  const input = el("group-input") as HTMLTextAreaElement;
  const targets = state.personas
    .filter(
      (p) => picked.has(p.id) || text?.split(/[\s，,。！？、：:]+/u).includes("@" + nameOf(p.id)),
    )
    .map((p) => p.id);
  if (text && !targets.length) {
    status.textContent = "请先 @ 一位或多位角色";
    return;
  }
  const seq = ++version;
  sending = !!text;
  input.readOnly = sending;
  el("mentions").inert = sending;
  status.textContent = sending ? "等待回复…" : "正在加载…";
  try {
    const data = await request<Group>("group", text ? { text, targets } : undefined);
    if (seq !== version) return;
    if (data.personaModels && typeof data.personaModels === "object") {
      groupPersonaModels = data.personaModels;
    }
    renderGroupModelsBar();
    const stream = el("group-stream");
    stream.innerHTML =
      data.messages
        .map(
          (m) =>
            `<div class="group-message ${m.from === "me" ? "mine" : ""}"><small>${m.from === "me" ? "我" : h(nameOf(m.from))}</small><p>${h(m.text)}</p></div>`,
        )
        .join("") ||
      '<div class="empty-room"><b>大家都在这里</b>选择想一起聊聊的角色，向他们打个招呼吧。</div>';
    stream.scrollTop = stream.scrollHeight;
    if (text) input.value = "";
    status.textContent = "Enter 发送 · Shift + Enter 换行";
  } catch (err) {
    if (seq === version) status.textContent = toErrorMessage(err);
  } finally {
    if (seq === version) {
      sending = false;
      input.readOnly = false;
      el("mentions").inert = false;
    }
  }
}

export function bindRooms(loadPersona: (id: string) => Promise<void>, add: () => void) {
  document
    .querySelectorAll("[data-add-persona]")
    .forEach((btn) => btn.addEventListener("click", add));
  el("contact-list").onclick = (event) => {
    const btn = (event.target as Element).closest("button");
    if (!btn) return;
    ++openRoomVersion;
    el("private-stage").inert=false;
    el("private-stage").classList.remove("opening-chat");
    document.body.classList.add("in-room");
    document.body.classList.remove("chat-options-open");
    if (btn.hasAttribute("data-group")) {
      if(state.loadingPersonaId)state.personaAbortController?.abort();
      group = true;
      el("memory-drawer").style.display = "none";
      refreshRooms();
      void syncGroup();
    } else if (btn.dataset.contact) {
      const id = btn.dataset.contact;
      group=false;
      if(id===state.currentId&&!state.loadingPersonaId)showPrivate();
      else{
        const view=el("private-stage");
        const current=openRoomVersion;
        view.inert=true;
        view.classList.add("opening-chat");
        refreshRooms();
        void loadPersona(id).finally(()=>{
          if(current!==openRoomVersion)return;
          view.inert=false;
          view.classList.remove("opening-chat");
          if(state.currentId!==id)document.body.classList.remove("in-room");
        });
      }
    }
  };
  el("mentions").onclick = (event) => {
    const btn = (event.target as Element).closest("button");
    const id = btn?.dataset.mention;
    if (!btn || !id) return;
    if (picked.has(id)) picked.delete(id);
    else picked.add(id);
    btn.setAttribute("aria-pressed", String(picked.has(id)));
    renderGroupModelsBar();
    el("group-input").focus();
  };
  el("group-form").onsubmit = (event) => {
    event.preventDefault();
    const text = (el("group-input") as HTMLTextAreaElement).value.trim();
    if (text) void syncGroup(text);
  };
  el("group-input").onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      el("group-send").click();
    }
  };
}
