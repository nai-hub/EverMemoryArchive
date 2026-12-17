import { apiUrl, escapeHtml as h, fmtUsd, state, toErrorMessage } from "./state.js";

type MomentImageGen = {
  enabled: boolean;
  todayUsd: number;
  dailyCapUsd: number;
  countToday: number;
  maxPerDay: number;
};

type MomentSetting = {
  personaId: string;
  time: string;
  enabled: boolean;
  status: string;
  todayDate?: string;
  state?: string;
  reason?: string | null;
  updatedAt?: number | null;
  imageGen?: MomentImageGen;
};

type MomentPost = {
  id: string;
  personaId: string;
  text: string;
  dayDate: string;
  imageUrl: string;
  createdAt: number;
};

type MomentHistoryItem = {
  id: string;
  personaId: string;
  dayDate: string;
  state: string;
  status: string;
  text: string | null;
  reason: string | null;
  createdAt: number;
  imageUrl: string | null;
};

type Feed = {
  posts: MomentPost[];
  settings: MomentSetting[];
  history?: MomentHistoryItem[];
};

type Schedule = { enabled: boolean; time: string };
type Change = Schedule | { action: "publish" };
type LoadMomentsOptions = { silent?: boolean; preservePublishStatus?: boolean };

class RequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const PLACEHOLDER_SVG =
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
  `<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.2"/><path d="M7.5 5l1.2-2h6.6l1.2 2"/></svg>`;

let version = 0;
let owner = "";
let confirmation = "";
let activeSetting: {
  personaId: string;
  state: string;
  reason: string | null;
  status: string;
} | null = null;
let workingPollTimer: ReturnType<typeof setTimeout> | null = null;

const busy = new Map<string, string>();
const el = (id: string) => document.getElementById(id)!;
const button = (id: string) => el(id) as HTMLButtonElement;
const select = (id: string) => el(id) as HTMLSelectElement;
const name = (id: string) => state.personas.find((p) => p.id === id)?.name || id;
const scheduleFieldset = () =>
  document.querySelector<HTMLFieldSetElement>("#posting-form fieldset")!;
const enabled = () => el("posting-enabled") as HTMLInputElement;
const valid = () =>
  Boolean(owner && owner === state.currentId && !state.loadingPersonaId && state.step === "posting");
const canSubmit = () => valid() && !busy.has(owner);

function clearWorkingPoll() {
  if (workingPollTimer !== null) {
    clearTimeout(workingPollTimer);
    workingPollTimer = null;
  }
}

function scheduleWorkingPoll(personaId: string) {
  clearWorkingPoll();
  if (state.step !== "posting" || state.currentId !== personaId || state.loadingPersonaId) return;
  workingPollTimer = setTimeout(() => {
    workingPollTimer = null;
    if (state.step !== "posting" || state.currentId !== personaId || state.loadingPersonaId) {
      return;
    }
    if (busy.has(personaId)) {
      scheduleWorkingPoll(personaId);
      return;
    }
    void loadMoments({ silent: true, preservePublishStatus: true });
  }, 3000);
}

function todayShanghaiDate(): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(Date.now());
}

function fmtShanghaiTimestamp(ms: unknown): string {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(n);
}

function getMomentStateMeta(momentState: string): {
  label: string;
  tone: "" | "is-ok" | "is-warn" | "is-err";
} {
  switch (momentState) {
    case "done":
      return { label: "今日已生成", tone: "is-ok" };
    case "working":
      return { label: "正在绘制中…", tone: "is-warn" };
    case "waiting":
      return { label: "等待自动发布", tone: "" };
    case "off":
      return { label: "未开启自动发布", tone: "" };
    case "blocked":
      return { label: "今日受阻", tone: "is-warn" };
    case "unknown_binding":
      return { label: "绑定异常", tone: "is-err" };
    case "failed":
      return { label: "生图失败", tone: "is-err" };
    case "stopped":
      return { label: "已停止", tone: "is-warn" };
    case "expired":
      return { label: "上次未确认", tone: "is-warn" };
    default:
      return { label: momentState || "未知状态", tone: "" };
  }
}

function isEndedAttemptState(momentState: string): boolean {
  return (
    momentState === "blocked" ||
    momentState === "failed" ||
    momentState === "unknown_binding" ||
    momentState === "stopped" ||
    momentState === "expired"
  );
}

function isPublishableState(momentState: string): boolean {
  return momentState === "waiting" || momentState === "off";
}

function formatMomentReason(reason: string): string {
  const code = reason.trim();
  if (!code) return "";
  if (code === "image_gen_disabled") return "AI 生图功能未开启（image_gen_disabled）";
  if (code === "unknown_binding") return "生图模型或价格配置异常（unknown_binding）";
  if (code === "budget_exhausted") return "今日任务预算配额不足（budget_exhausted）";
  if (code === "lease_expired") return "生成租约已超时（lease_expired）";
  if (code === "cancelled") return "设置或角色状态变更，已停止（cancelled）";
  if (code === "exception") return "生成过程中发生异常（exception）";
  if (code.startsWith("image_gen_count_cap_reached")) {
    return `今日生图次数已达上限（${code}）`;
  }
  if (code.startsWith("image_gen_daily_cap_reached")) {
    return `今日生图预算已达上限（${code}）`;
  }
  if (code.startsWith("image_gen_monthly_cap_reached")) {
    return `本月生图预算已达上限（${code}）`;
  }
  if (code.startsWith("t2i_error")) return `生图服务调用失败（${code}）`;
  return code;
}

function setPostingBadge(label: string, tone: "" | "is-ok" | "is-warn" | "is-err") {
  const badge = document.getElementById("posting-badge");
  if (!badge) return;
  badge.className = tone ? `kernel-status-pill ${tone}` : "kernel-status-pill";
  badge.textContent = label;
}

function syncPublishButton() {
  const btn = button("publish-now");
  if (!valid() || busy.has(owner) || confirmation === owner) {
    btn.disabled = true;
    if (busy.has(owner) && busy.get(owner)?.includes("绘制")) {
      btn.textContent = "正在绘制中…";
    } else if (!activeSetting || activeSetting.personaId !== owner) {
      btn.textContent = "立即发布 · 消耗生图预算";
    }
    return;
  }
  if (!activeSetting || activeSetting.personaId !== owner) {
    btn.disabled = true;
    btn.textContent = "立即发布 · 消耗生图预算";
    return;
  }
  const s = activeSetting.state;
  if (s === "done") {
    btn.disabled = true;
    btn.textContent = "今日已生成（每天限一次）";
  } else if (s === "working") {
    btn.disabled = true;
    btn.textContent = "正在绘制中…";
  } else if (isEndedAttemptState(s)) {
    btn.disabled = true;
    btn.textContent = "今日已结束尝试（每天限一次）";
  } else {
    btn.disabled = !canSubmit();
    btn.textContent = "立即发布 · 消耗生图预算";
  }
}

function fillSchedule(config: Schedule) {
  enabled().checked = config.enabled;
  const [hour, minute] = config.time.split(":");
  select("posting-hour").value = hour;
  select("posting-minute").value = minute;
}

function dismiss() {
  confirmation = "";
  el("publish-panel").hidden = true;
  el("publish-question").textContent = "";
  syncPublishButton();
}

function renderFeed(data: Feed) {
  const status = el("moments-status");
  status.textContent = data.posts.length ? "" : "还没有动态。可在设置里为角色开启朋友圈发布。";
  el("moment-feed").innerHTML = data.posts
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((post) => {
      const avatar = state.personas.find((p) => p.id === post.personaId)?.avatarDataUrl || "./icon.svg";
      return `<article data-post="${h(post.id)}"><img class="face" alt="" src="${h(avatar)}"><div><strong>${h(name(post.personaId))}</strong><p>${h(post.text)}</p>
    ${post.imageUrl ? `<a href="${h(apiUrl(post.imageUrl))}" target="_blank" rel="noopener"><img loading="lazy" class="snapshot" src="${h(apiUrl(post.imageUrl))}" alt="查看原图"></a>` : ""}
    <time>${h(post.dayDate)} · ${h(new Date(post.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Shanghai" }))}</time></div></article>`;
    })
    .join("");
}

function renderHistory(personaId: string, data: Feed, todayDate: string) {
  const listEl = document.getElementById("posting-history-list");
  if (!listEl) return;

  const items: MomentHistoryItem[] = Array.isArray(data.history)
    ? data.history.filter((item) => item.personaId === personaId)
    : (data.posts || [])
        .filter((post) => post.personaId === personaId)
        .map((post) => ({
          id: post.id,
          personaId: post.personaId,
          dayDate: post.dayDate,
          state: "done",
          status: "今日已发布",
          text: post.text,
          reason: null,
          createdAt: post.createdAt,
          imageUrl: post.imageUrl,
        }));

  const sorted = items
    .slice()
    .sort((a, b) => b.dayDate.localeCompare(a.dayDate) || Number(b.createdAt || 0) - Number(a.createdAt || 0));

  if (sorted.length === 0) {
    listEl.innerHTML = `<div class="kernel-empty-state">该角色暂时还没有朋友圈生成记录。</div>`;
    return;
  }

  listEl.innerHTML = sorted
    .map((item) => {
      const isToday = item.dayDate === todayDate;
      const meta = getMomentStateMeta(item.state);
      const hasImage = Boolean(item.imageUrl);
      const safeImgUrl = item.imageUrl ? apiUrl(item.imageUrl) : "";
      const placeholderCaption =
        item.state === "working"
          ? "正在绘制朋友圈配图…"
          : item.state === "blocked"
            ? `已受阻：${item.reason ? formatMomentReason(item.reason) : "请检查生图开关和预算"}`
            : item.state === "unknown_binding"
              ? "绑定异常：请检查生图模型与价格配置"
              : item.state === "failed"
                ? `生图失败：${item.reason ? formatMomentReason(item.reason) : "未完成"}`
                : item.state === "stopped"
                  ? `已停止：${item.reason ? formatMomentReason(item.reason) : "设置已变更"}`
                  : item.state === "expired"
                    ? "上次生成未确认"
                    : "暂无配图";
      const bodyText = item.text
        ? `<p class="kernel-journal-story">${h(item.text)}</p>`
        : item.reason
          ? `<p class="kernel-journal-story posting-history-reason">原因：${h(formatMomentReason(item.reason))}</p>`
          : `<p class="kernel-journal-story posting-history-reason">${h(item.status || meta.label)}</p>`;
      const footLabel = item.state === "done" ? "EMA 朋友圈" : item.status || meta.label;
      const timeStr = fmtShanghaiTimestamp(item.createdAt);

      return `<article class="kernel-journal-card${hasImage ? "" : " is-placeholder"}" data-history-id="${h(item.id)}">
        <div class="kernel-journal-photo-wrap">
          ${
            hasImage
              ? `<a class="posting-history-photo-link" href="${h(safeImgUrl)}" target="_blank" rel="noopener" title="查看原图"><img class="kernel-journal-photo" src="${h(safeImgUrl)}" alt="${h(`${item.dayDate} 朋友圈配图`)}" loading="lazy"></a>`
              : `<div class="kernel-journal-photo-placeholder">${PLACEHOLDER_SVG}<span>${h(placeholderCaption)}</span></div>`
          }
        </div>
        <div class="kernel-journal-card-body">
          <div class="kernel-journal-card-head">
            <span class="kernel-journal-date">${h(item.dayDate)}${isToday ? " · 今日" : ""}</span>
            <div class="kernel-journal-badges">
              <span class="kernel-mini-tag ${h(meta.tone)}">${h(meta.label)}</span>
            </div>
          </div>
          ${bodyText}
          <div class="kernel-journal-foot">
            <span>${h(footLabel)}</span>
            <span>${h(timeStr)}</span>
          </div>
        </div>
      </article>`;
    })
    .join("");

  listEl.querySelectorAll<HTMLImageElement>("img.kernel-journal-photo").forEach((img) => {
    img.addEventListener("error", () => {
      const wrap = img.closest(".kernel-journal-photo-wrap");
      if (!wrap) return;
      wrap.innerHTML = `<div class="kernel-journal-photo-placeholder">${PLACEHOLDER_SVG}<span>配图暂时无法加载</span></div>`;
    });
  });
}

function applyPostingFeed(
  id: string,
  data: Feed,
  options: { silent?: boolean; preservePublishStatus?: boolean; preservePostingStatus?: boolean } = {},
) {
  const config = data.settings?.find((c) => c.personaId === id);
  if (!config || !/^([01]\d|2[0-3]):[0-5]\d$/.test(config.time)) {
    throw new Error("未找到当前角色的发布时间。");
  }

  const todayState = config.state || (config.enabled ? "waiting" : "off");
  const reason = config.reason ? String(config.reason) : null;
  const todayDate = config.todayDate || todayShanghaiDate();
  const meta = getMomentStateMeta(todayState);

  activeSetting = {
    personaId: id,
    state: todayState,
    reason,
    status: config.status || "",
  };

  const formNode = document.getElementById("posting-form");
  const formFocused =
    Boolean(formNode && document.activeElement instanceof Node && formNode.contains(document.activeElement));
  if (!options.silent || !formFocused) {
    fillSchedule(config);
  }

  if (!options.preservePostingStatus) {
    el("posting-status").textContent = config.status || "已读取设置";
  }

  setPostingBadge(meta.label, meta.tone);

  const hintEl = document.getElementById("posting-budget-hint");
  if (hintEl) {
    const parts: string[] = [];
    if (config.imageGen) {
      const ig = config.imageGen;
      parts.push(ig.enabled ? "生图开关：已开启" : "生图开关：未开启");
      parts.push(`今日已用 ${fmtUsd(ig.todayUsd)} / ${fmtUsd(ig.dailyCapUsd)}`);
      parts.push(`今日配图 ${ig.countToday}/${ig.maxPerDay} 张`);
    }
    if (reason) {
      parts.push(`原因：${formatMomentReason(reason)}`);
    }
    hintEl.textContent = parts.join(" · ");
  }

  const publishStatusEl = el("publish-status");
  if (isEndedAttemptState(todayState)) {
    const detail = reason
      ? `原因：${formatMomentReason(reason)}`
      : config.status
        ? `状态：${config.status}`
        : "";
    publishStatusEl.textContent = `今日已有「${meta.label}」记录（每天限一次）${detail ? `，${detail}` : ""}。`;
  } else if (todayState === "done") {
    publishStatusEl.textContent = "今日已完成发布（每天限一次）。";
  } else if (todayState === "working") {
    publishStatusEl.textContent = "正在绘制并发布中，页面将每 3 秒自动刷新状态…";
  } else if (!options.preservePublishStatus) {
    publishStatusEl.textContent = "";
  }

  syncPublishButton();
  renderHistory(id, data, todayDate);

  if (todayState === "working" && state.step === "posting" && state.currentId === id && !state.loadingPersonaId) {
    scheduleWorkingPoll(id);
  } else {
    clearWorkingPoll();
  }
}

async function request(id: string, change?: Change): Promise<Feed> {
  const response = await fetch(apiUrl("moments"), {
    cache: "no-store",
    signal: AbortSignal.timeout(change && "action" in change ? 195000 : 15000),
    ...(change
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...change, personaId: id }),
        }
      : {}),
  });
  const data = (await response.json().catch(() => ({}))) as Feed & { error?: string };
  if (!response.ok || data.error) {
    throw new RequestError(data.error || "请求失败，请稍后重试。", response.status);
  }
  return data;
}

export async function loadMoments(options: LoadMomentsOptions = {}) {
  const token = ++version;
  const view = state.step;
  const id = state.currentId;
  const setting = view === "posting";
  const silent = Boolean(options.silent && setting && owner === id);
  const status = el(setting ? "posting-status" : "moments-status");
  const current = () => version === token && state.step === view && (!setting || valid());

  if (!setting) {
    clearWorkingPoll();
  }

  if (setting) {
    clearWorkingPoll();
    if (!silent) {
      owner = id;
      activeSetting = null;
      dismiss();
      button("posting-save").disabled = busy.has(id);
      button("posting-retry").disabled = busy.has(id);
      const refreshBtn = document.getElementById("posting-refresh") as HTMLButtonElement | null;
      if (refreshBtn) refreshBtn.disabled = busy.has(id);
      fillSchedule({ enabled: false, time: "20:00" });
      scheduleFieldset().disabled = true;
      el("posting-retry").hidden = true;
      if (!options.preservePublishStatus) {
        el("publish-status").textContent = "";
      }
      el("posting-title").textContent = id ? name(id) + "的朋友圈" : "朋友圈发布";
      const hintEl = document.getElementById("posting-budget-hint");
      if (hintEl) hintEl.textContent = "";
      if (!valid()) {
        setPostingBadge(state.loadingPersonaId ? "切换中…" : "未选择角色", "");
        status.textContent = state.loadingPersonaId ? "正在切换角色…" : "请先选择角色。";
        const listEl = document.getElementById("posting-history-list");
        if (listEl) {
          listEl.innerHTML = `<div class="kernel-empty-state">${h(
            state.loadingPersonaId ? "正在切换角色…" : "请先选择角色以查看生成历史。",
          )}</div>`;
        }
        return;
      }
      setPostingBadge("读取中…", "");
      const listEl = document.getElementById("posting-history-list");
      if (listEl) {
        listEl.innerHTML = `<div class="kernel-empty-state">正在读取生成历史…</div>`;
      }
      if (busy.has(id)) {
        status.textContent = busy.get(id)!;
        setPostingBadge("正在处理中…", "is-warn");
        syncPublishButton();
        return;
      }
    }
  }

  if (!silent) {
    status.textContent = "正在读取…";
  }

  try {
    const data = await request(id);
    if (!current()) return;
    if (!setting) return renderFeed(data);
    applyPostingFeed(id, data, {
      silent,
      preservePublishStatus: options.preservePublishStatus,
    });
  } catch (err) {
    if (!current()) return;
    if (silent) {
      // Transient background poll failure: stop polling or show status without wiping user edits
      setPostingBadge("读取失败", "is-err");
      el("posting-retry").hidden = false;
      return;
    }
    status.textContent = "读取失败，" + toErrorMessage(err);
    if (setting) {
      activeSetting = null;
      syncPublishButton();
      setPostingBadge("读取失败", "is-err");
      status.textContent += " 当前显示默认值，保存会更新此角色的设置。";
      el("posting-retry").hidden = false;
      const listEl = document.getElementById("posting-history-list");
      if (listEl) {
        listEl.innerHTML = `<div class="kernel-empty-state is-error">加载生成历史失败：${h(toErrorMessage(err))}</div>`;
      }
    }
  } finally {
    if (setting && current()) {
      if (!silent) scheduleFieldset().disabled = busy.has(id);
      const refreshBtn = document.getElementById("posting-refresh") as HTMLButtonElement | null;
      if (refreshBtn) refreshBtn.disabled = busy.has(id);
    }
  }
}

async function submit(change: Change) {
  if (!canSubmit()) return;
  const id = owner;
  const publishing = "action" in change;
  const status = el(publishing ? "publish-status" : "posting-status");
  const message = publishing ? "正在绘制并发布，请稍候…" : "正在保存设置…";
  clearWorkingPoll();
  busy.set(id, message);
  dismiss();
  const token = version;
  const current = () => valid() && version === token;
  button("posting-save").disabled = true;
  button("posting-retry").disabled = true;
  const refreshBtn = document.getElementById("posting-refresh") as HTMLButtonElement | null;
  if (refreshBtn) refreshBtn.disabled = true;
  if (!publishing) scheduleFieldset().disabled = true;
  if (publishing) {
    setPostingBadge("正在绘制中…", "is-warn");
  }
  status.textContent = message;

  let refreshAfterSubmit = false;
  try {
    const data = await request(id, change);
    if (!current()) return;
    const config = data.settings?.find((c) => c.personaId === id);
    if (!config) throw new Error("无法确认操作结果，请重新读取设置。");
    if (publishing) {
      status.textContent = config.status || "已提交发布请求";
      if (el("posting-status").textContent === "等待发布") el("posting-status").textContent = "";
      refreshAfterSubmit = true;
    } else {
      if (config.time !== change.time || config.enabled !== change.enabled) {
        throw new Error("设置未生效，请重新读取后再试。");
      }
      status.textContent = config.enabled
        ? "已保存，每天 " + config.time + " 自动发布。"
        : "已保存时间 " + config.time + "，自动发布已关闭。";
      el("posting-retry").hidden = true;
      applyPostingFeed(id, data, { preservePublishStatus: true, preservePostingStatus: true });
    }
  } catch (err) {
    if (!current()) return;
    status.textContent = (publishing ? "发布反馈：" : "保存失败，") + toErrorMessage(err);
    el("posting-retry").hidden = false;
    if (publishing && err instanceof RequestError && err.status === 409) {
      refreshAfterSubmit = true;
    }
  } finally {
    busy.delete(id);
    if (current()) {
      if (!publishing) scheduleFieldset().disabled = false;
      button("posting-save").disabled = false;
      button("posting-retry").disabled = false;
      if (refreshBtn) refreshBtn.disabled = false;
      syncPublishButton();
      if (refreshAfterSubmit) {
        void loadMoments({ preservePublishStatus: true });
      }
    } else if (state.step === "posting" && state.currentId === id && !state.loadingPersonaId) {
      void loadMoments();
    }
  }
}

export function bindMoments() {
  for (const [id, count] of [
    ["posting-hour", 24],
    ["posting-minute", 60],
  ] as const) {
    const options = Array.from({ length: count }, (_, i) => String(i).padStart(2, "0"));
    select(id).replaceChildren(...options.map((value) => new Option(value, value)));
  }
  const refresh = () => void loadMoments();
  el("moments-refresh").onclick = el("posting-retry").onclick = refresh;
  const postingRefresh = document.getElementById("posting-refresh");
  if (postingRefresh) postingRefresh.onclick = refresh;

  const save = () => {
    if (scheduleFieldset().disabled) return;
    void submit({
      enabled: enabled().checked,
      time: select("posting-hour").value + ":" + select("posting-minute").value,
    });
  };
  button("posting-save").onclick = save;
  el("posting-form").onsubmit = (e) => {
    e.preventDefault();
    save();
  };
  button("publish-now").onclick = () => {
    if (!canSubmit()) return;
    if (activeSetting && activeSetting.personaId === owner && !isPublishableState(activeSetting.state)) {
      return;
    }
    confirmation = owner;
    el("publish-question").textContent =
      "为「" + name(owner) + "」生成并发布一条图文？将消耗该角色的生图预算。";
    el("publish-panel").hidden = false;
    button("publish-now").disabled = true;
    button("publish-confirm").focus();
  };
  button("publish-cancel").onclick = dismiss;
  button("publish-confirm").onclick = () => {
    if (confirmation === owner && canSubmit()) void submit({ action: "publish" });
  };

  if (typeof MutationObserver !== "undefined") {
    const observer = new MutationObserver(() => {
      if (document.body.dataset.view !== "posting") {
        clearWorkingPoll();
      }
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  }
}
