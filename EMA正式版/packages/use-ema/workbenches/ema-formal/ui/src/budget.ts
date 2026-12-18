import {
  apiUrl,
  escapeHtml,
  fmtClock,
  fmtUsd,
  inputById,
  selectById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import type { BudgetLedgerEntry, BudgetSummaryData, BudgetSummaryPayload } from "./types.js";
import { dailyPlanFor, describeDailyPlan, describeLifeRhythm, lifeRequests } from "./life-display.js";

const USD_TO_RMB = 7.25;

const CATEGORY_COLORS: Record<string, string> = {
  chat_reply: "#3b82f6",
  dream_d0: "#8b5cf6",
  dream_d1: "#a855f7",
  user_media_listen: "#10b981",
  user_media_watch: "#f59e0b",
  user_media_inspect: "#ec4899",
  system_maintenance: "#64748b",
  world_proactive: "#06b6d4",
  world_browse: "#0ea5e9",
  world_listen_clip: "#34d399",
  world_listen_full: "#2dd4bf",
  world_watch_frames: "#fb923c",
  world_inspect: "#f472b6",
  image_gen_place: "#6366f1",
  image_gen_object: "#ec4899",
  image_gen_action: "#f97316",
  image_gen_manual: "#a855f7",
  image_gen_moment: "#f43f5e",
  image_gen_journal: "#94a3b8",
};

function getCategoryColor(category: string): string {
  return CATEGORY_COLORS[category] || "#71717a";
}

function renderTrackSegments(
  containerId: string,
  breakdown: Array<{ category: string; count: number; costUsd: number }> | undefined,
  spentUsd: number,
  capUsd: number,
): void {
  const el = document.getElementById(containerId);
  if (!el) return;
  const fillPct = capUsd > 0 ? Math.min(100, (spentUsd / capUsd) * 100) : spentUsd > 0 ? 100 : 0;
  const items = (breakdown || [])
    .filter((b) => Number(b.costUsd) > 0)
    .sort((a, b) => b.costUsd - a.costUsd);
  const sumUsd = items.reduce((s, b) => s + Number(b.costUsd || 0), 0);

  if (fillPct <= 0 || sumUsd <= 0) {
    el.innerHTML = "";
    return;
  }

  el.innerHTML = items
    .map((item) => {
      const share = Number(item.costUsd) / sumUsd;
      const w = fillPct * share;
      const color = getCategoryColor(item.category);
      const label = BUDGET_CATEGORY_LABELS[item.category] || item.category;
      const pctLabel = Math.round(share * 100);
      return `<div class="budget-seg" style="width:${w.toFixed(2)}%;background:${color};" title="${escapeHtml(`${label} · ${fmtRmbClean(item.costUsd)} (${pctLabel}%)`)}"></div>`;
    })
    .join("");
}

export const BUDGET_CATEGORY_LABELS: Record<string, string> = {
  chat_reply: "陪聊对话",
  dream_d0: "短期记忆整理",
  dream_d1: "长期记忆整理",
  user_media_inspect: "查看内容详情",
  user_media_watch: "看视频画面",
  user_media_listen: "听歌",
  system_maintenance: "系统整理",
  world_browse: "逛逛动态",
  world_inspect: "查看视频详情",
  world_watch_frames: "看视频画面",
  world_listen_clip: "听歌片段",
  world_listen_full: "完整听歌",
  world_proactive: "自主逛逛",
  image_gen_place: "新地点贴图",
  image_gen_object: "新物品贴图",
  image_gen_action: "新动作贴图",
  image_gen_manual: "状态贴图补绘",
  image_gen_moment: "朋友圈配图",
  image_gen_journal: "历史配图",
};

function humanizeLedgerTitle(entry: BudgetLedgerEntry): string {
  const raw = String(entry.summary || "").trim();
  if (/^后台短期记忆归档/.test(raw)) return "整理短期记忆";
  if (/^后台长期记忆压缩/.test(raw)) return "整理长期记忆";
  const qqMatch = raw.match(/^回复\s+\w+\s+消息(?:\s*\((\d+)\s*条\))?/);
  if (qqMatch) {
    return qqMatch[1] ? `回复消息 · ${qqMatch[1]} 条` : "回复消息";
  }
  return raw || BUDGET_CATEGORY_LABELS[entry.category] || entry.category;
}

function formatFriendlyTime(tsMs: unknown): string {
  const n = Number(tsMs || 0);
  if (!Number.isFinite(n) || n <= 0) return fmtClock(tsMs);
  const d = new Date(n);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `今天 ${hh}:${mm}`;
  }
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${mo}-${day} ${hh}:${mm}`;
}

function getLedgerIconSpec(category: string): { cls: string; svg: string } {
  if (category === "chat_reply") {
    return {
      cls: "chat",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`,
    };
  }
  if (category === "dream_d0" || category === "dream_d1" || category === "system_maintenance") {
    return {
      cls: "memory",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>`,
    };
  }
  if (category.includes("listen")) {
    return {
      cls: "audio",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
    };
  }
  if (category.includes("watch") || category.includes("inspect")) {
    return {
      cls: "vision",
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><polygon points="10 9 15 12 10 15 10 9"/></svg>`,
    };
  }
  return {
    cls: "world",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>`,
  };
}

const MODE_LABELS: Record<string, string> = {
  allowance: "零用钱自主",
  text_only: "仅文本",
  ask_before_heavy: "重消费询问",
};

type LedgerFilter = "all" | "leisure" | "essential" | "image_gen";

type BudgetSection = "general" | "submissions";

let activeLedgerFilter: LedgerFilter = "all";
let ledgerExpanded = false;
const pendingSections = new Set<BudgetSection>();
let saving = false;
let policyRevision = 0;
let autoSaveTimer: number | null = null;
let savedClearTimer: number | null = null;

function fmtRmbClean(usd: unknown): string {
  const rmb = Number(usd || 0) * USD_TO_RMB;
  if (rmb === 0) return "¥0.00";
  if (rmb < 0.01) return `¥${rmb.toFixed(3)}`;
  if (rmb >= 100) return `¥${Math.round(rmb)}`;
  return `¥${rmb.toFixed(2)}`;
}

function rmbToUsd(rmb: number): number {
  return Math.max(0, Math.round((rmb / USD_TO_RMB) * 1000) / 1000);
}

function setSaveStatus(text: string, saved = false): void {
  const el = document.getElementById("budget-save-status");
  if (!el) return;
  if (savedClearTimer !== null) {
    window.clearTimeout(savedClearTimer);
    savedClearTimer = null;
  }
  el.textContent = text;
  el.classList.toggle("saved", saved);
  if (saved && text) {
    savedClearTimer = window.setTimeout(() => {
      el.textContent = "";
      el.classList.remove("saved");
      savedClearTimer = null;
    }, 1800);
  }
}

function updateLiveBarPreview(kind: "essential" | "leisure" | "image_gen", capRmb: number): void {
  const summary = state.budget?.summary;
  if (!summary) return;
  const capUsd = rmbToUsd(capRmb);
  const spentUsd =
    kind === "essential"
      ? summary.essential.todayUsd
      : kind === "image_gen"
        ? (summary.imageGen?.todayUsd ?? 0)
        : summary.leisure.todayUsd;
  const spentRmb = spentUsd * USD_TO_RMB;
  const pct = capRmb > 0 ? Math.round((spentRmb / capRmb) * 100) : 0;

  if (kind === "essential") {
    const pctEl = document.getElementById("budget-ess-pct");
    const badge = document.getElementById("budget-ess-badge");
    const warn = capRmb > 0 && spentRmb >= capRmb;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (badge) badge.style.display = warn ? "inline" : "none";
    renderTrackSegments("budget-ess-segments", summary.essential.todayBreakdown, spentUsd, capUsd);
  } else if (kind === "image_gen") {
    const pctEl = document.getElementById("budget-img-pct");
    const badge = document.getElementById("budget-img-badge");
    const capped = capRmb > 0 && spentRmb >= capRmb;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (badge) {
      badge.style.display = capped ? "inline" : "none";
      badge.textContent = "超额";
    }
    renderTrackSegments("budget-img-segments", summary.imageGen?.todayBreakdown, spentUsd, capUsd);
  } else {
    const pctEl = document.getElementById("budget-leis-pct");
    const badge = document.getElementById("budget-leis-badge");
    const capped = capRmb > 0 && spentRmb >= capRmb;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (badge && state.budgetMode !== "text_only") {
      badge.style.display = capped ? "inline" : "none";
      badge.textContent = "超额";
    }
    renderTrackSegments("budget-leis-segments", summary.leisure.todayBreakdown, spentUsd, capUsd);
  }
}

export function scheduleBudgetAutoSave(delayMs = 600, section: BudgetSection = "general"): void {
  policyRevision++;
  pendingSections.add(section);
  if (autoSaveTimer !== null) {
    window.clearTimeout(autoSaveTimer);
  }
  setSaveStatus("保存中…");
  autoSaveTimer = window.setTimeout(() => {
    autoSaveTimer = null;
    void saveBudgetPolicy({ silent: true });
  }, delayMs);
}

export function flushBudgetAutoSave(): void {
  if (autoSaveTimer !== null) {
    window.clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
    void saveBudgetPolicy({ silent: true });
  }
}

export function onDailyRmbCapInput(kind: "essential" | "leisure" | "image_gen"): void {
  const input = inputById(
    kind === "essential"
      ? "input-ess-daily-rmb"
      : kind === "image_gen"
        ? "input-img-daily-rmb"
        : "input-leis-daily-rmb",
  );
  if (!input || input.value.trim() === "") return;
  const rmb = Number(input.value);
  if (!Number.isFinite(rmb) || rmb < 0) return;

  const usd = rmbToUsd(rmb);
  const monthlyInput = inputById(
    kind === "essential"
      ? "input-ess-monthly"
      : kind === "image_gen"
        ? "input-img-monthly"
        : "input-leis-monthly",
  );
  if (monthlyInput) {
    monthlyInput.value = String(Math.round(usd * 20 * 100) / 100);
  }
  updateLiveBarPreview(kind, rmb);
  scheduleBudgetAutoSave(600);
}

export function setBudgetLedgerFilter(filter: LedgerFilter): void {
  activeLedgerFilter = filter;
  ledgerExpanded = false;
  document.querySelectorAll("#budget-ledger-filters .budget-filter-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-ledger-filter") === filter);
  });
  renderLedgerRows(state.budget?.summary?.recentEntries || []);
}

export function toggleBudgetLedgerExpanded(): void {
  ledgerExpanded = !ledgerExpanded;
  renderLedgerRows(state.budget?.summary?.recentEntries || []);
}

export function markBudgetDirty(dirty: boolean): void {
  if (dirty) {
    scheduleBudgetAutoSave(400);
  }
}

const summaryRequests = lifeRequests();

export function clearLifeRhythmSummary(): void {
  summaryRequests.invalidate();
  const metaEl = document.getElementById("life-rhythm-meta");
  if (metaEl) metaEl.textContent = state.loadingPersonaId ? "切换中…" : "待读取";
  for (const id of ["life-rhythm-grid", "life-recent-ticks"]) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = "";
  }
}

export async function loadLifeRhythmSummary(): Promise<void> {
  clearLifeRhythmSummary();
  const metaEl = document.getElementById("life-rhythm-meta");
  const gridEl = document.getElementById("life-rhythm-grid");
  const ticksEl = document.getElementById("life-recent-ticks");
  const { pid, current } = summaryRequests.begin();
  if (!gridEl || !current()) return;
  if (metaEl) metaEl.textContent = "读取中…";
  try {
    const q = `id=${encodeURIComponent(pid)}`;
    const [sleepRes, rhythmRes, planRes, activityRes] = await Promise.all([
      fetch(apiUrl(`kernel/sleep-schedule?${q}`))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(apiUrl(`kernel/life-rhythm?${q}`))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(apiUrl(`kernel/daily-plan?${q}`))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(apiUrl(`world/activity/status?personaId=${encodeURIComponent(pid)}`))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    if (!current()) return;
    if (!sleepRes && !rhythmRes && !planRes) {
      if (metaEl) metaEl.textContent = "生活状态暂不可用";
      return;
    }

    const p = activityRes?.personas?.[pid] ?? null;
    if (metaEl) {
      const metaParts: string[] = [
        p?.pinnedRoute?.label ? `所在群聊：${p.pinnedRoute.label}` : "三层生活引擎",
      ];
      if (p && typeof p.personaSentTodayCount === "number") {
        metaParts.push(`今日主动消息 ${p.personaSentTodayCount} / ${p.quietPolicy?.dailyProactiveCap ?? 4}`);
      }
      metaEl.textContent = metaParts.join(" · ");
    }

    const isSleeping = sleepRes?.posture === "sleeping";
    const fatigue = typeof sleepRes?.needs?.fatigue === "number" ? Number(sleepRes.needs.fatigue) : null;
    const mood = typeof sleepRes?.needs?.mood === "number" ? Number(sleepRes.needs.mood) : null;
    const feelingLabel =
      fatigue !== null && fatigue >= 75
        ? "有些困倦"
        : mood !== null && mood >= 85
          ? "兴致高昂"
          : "状态平稳";
    const currentStateVal = sleepRes
      ? isSleeping
        ? "安睡中"
        : `清醒活动中（${feelingLabel}）`
      : "暂无数据";

    const autonomousSleep = sleepRes
      ? typeof sleepRes.autonomousSleep === "boolean"
        ? sleepRes.autonomousSleep
        : !sleepRes.hasExplicitOverride
      : null;
    const sleepModeVal =
      autonomousSleep === null
        ? "暂无数据"
        : autonomousSleep
          ? "自主节律（随疲劳与心情）"
          : "固定时段覆盖";

    const rhythm = describeLifeRhythm(rhythmRes, pid);
    const dailyPlanVal = describeDailyPlan(dailyPlanFor(planRes, pid));
    gridEl.innerHTML = [
      { label: "当前状态", val: currentStateVal },
      { label: "作息方式", val: sleepModeVal },
      { label: "生活引擎", val: rhythm?.status ?? "读取失败" },
      { label: "文本模型", val: rhythm?.model ?? "暂无数据" },
      { label: "最近检查", val: rhythm?.last ?? "暂无数据" },
      { label: "下一次检查", val: rhythm?.next ?? "暂无数据" },
      { label: "今日日程", val: dailyPlanVal },
    ]
      .map(
        (box) =>
          `<div class="life-stat-box"><span class="life-stat-label">${escapeHtml(box.label)}</span><span class="life-stat-val">${escapeHtml(box.val)}</span></div>`,
      )
      .join("");

    const ticks: Array<Record<string, unknown>> = Array.isArray(p?.recentTicks)
      ? p.recentTicks.slice(0, 3)
      : [];
    if (ticksEl) {
      ticksEl.innerHTML = ticks.length
        ? ticks
            .map((t) => {
              const policyAction = String(t.policyAction || "");
              const deliveryStatus = String(t.deliveryStatus || "");
              const rawReason = String(t.intentReason || "");
              const isSilentCap =
                policyAction === "record_as_diary_only" ||
                rawReason.includes("missing spoken text");
              const statusTag =
                deliveryStatus === "delivered"
                  ? "已发送"
                  : t.intentKind === "diary_only"
                    ? "记了日记"
                    : isSilentCap
                      ? "没打扰"
                      : deliveryStatus === "failed"
                        ? "未发送"
                        : "安静待着";
              const rawTitle = String(t.messagePreview || t.title || "").trim();
              const preview =
                !rawTitle || rawTitle === "actor_session_idle"
                  ? isSilentCap
                    ? "今日主动消息已达上限，安静待着没打扰"
                    : "醒来看了一眼，没有发消息"
                  : rawTitle;
              return `<div class="life-tick-row"><span class="life-tick-main"><strong>[${escapeHtml(statusTag)}]</strong> ${escapeHtml(preview)}</span><span class="life-tick-time">${escapeHtml(fmtClock(t.evaluatedAtMs))}</span></div>`;
            })
            .join("")
        : `<div class="meta-label">暂无近期动态</div>`;
    }
  } catch {
    if (!current()) return;
    gridEl.innerHTML = "";
    if (ticksEl) ticksEl.innerHTML = "";
    if (metaEl) metaEl.textContent = "生活状态暂不可用";
  }
}

export function updateTopbarBudgetPill(summary: BudgetSummaryData | null | undefined): void {
  const pillText = document.getElementById("topbar-budget-text");
  const pillDot = document.getElementById("topbar-budget-dot");
  if (!pillText || !summary?.leisure) return;
  const l = summary.leisure;
  const img = summary.imageGen;
  pillText.textContent = img
    ? `零用钱 ${fmtRmbClean(l.todayUsd)}/${fmtRmbClean(l.dailyCapUsd)} · 生图 ${fmtRmbClean(img.todayUsd)}/${fmtRmbClean(img.dailyCapUsd)}`
    : `零用钱 ${fmtRmbClean(l.todayUsd)} / ${fmtRmbClean(l.dailyCapUsd)}`;
  if (pillDot) {
    pillDot.classList.remove("warn", "capped");
    if (
      l.dailyCapped ||
      l.monthlyCapped ||
      img?.dailyCapped ||
      img?.monthlyCapped ||
      img?.countCapped
    ) {
      pillDot.classList.add("capped");
    } else if (
      l.dailyPercent >= 75 ||
      (img?.dailyPercent ?? 0) >= 75 ||
      (summary.pendingApprovals || []).length > 0
    ) {
      pillDot.classList.add("warn");
    }
  }
}

export async function loadBudgetSummary(opts: { silent?: boolean } = {}): Promise<void> {
  // A refresh must not replace a pending edit (especially a zero limit) with stale values.
  if (autoSaveTimer !== null || saving) {
    if (!opts.silent) flushBudgetAutoSave();
    return;
  }
  const revision = policyRevision;
  try {
    const q = state.currentId ? `?personaId=${encodeURIComponent(state.currentId)}` : "";
    const res = await fetch(apiUrl(`budget${q}`));
    const data = (await res.json()) as BudgetSummaryPayload;
    if (revision !== policyRevision) return;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.budget = data;
    updateTopbarBudgetPill(data.summary);
    if (!opts.silent) {
      pendingSections.clear();
      setSaveStatus("");
      renderBudgetView(data);
    }
  } catch (err) {
    if (!opts.silent) {
      showError(`加载预算账本失败: ${toErrorMessage(err)}`);
    }
  }
}

function renderMergedBreakdown(summary: BudgetSummaryData): void {
  const el = document.getElementById("budget-today-breakdown");
  if (!el) return;
  const rows: Array<{
    track: "essential" | "leisure" | "image_gen";
    category: string;
    count: number;
    costUsd: number;
  }> = [
    ...(summary.essential.todayBreakdown || []).map((b) => ({ track: "essential" as const, ...b })),
    ...(summary.leisure.todayBreakdown || []).map((b) => ({ track: "leisure" as const, ...b })),
    ...(summary.imageGen?.todayBreakdown || []).map((b) => ({ track: "image_gen" as const, ...b })),
  ].sort((a, b) => b.costUsd - a.costUsd);

  const totalUsd = rows.reduce((sum, r) => sum + Math.max(0, r.costUsd), 0);
  if (rows.length === 0 || totalUsd <= 0) {
    el.innerHTML = "";
    return;
  }

  const top = rows.slice(0, 6);
  const listHtml = top
    .map((item) => {
      const label = BUDGET_CATEGORY_LABELS[item.category] || item.category;
      const pct = Math.round((Math.max(0, item.costUsd) / totalUsd) * 100);
      const color = getCategoryColor(item.category);
      return `<div class="budget-cat-row">
        <span class="budget-cat-name">
          <span class="budget-cat-swatch" style="background:${color};" aria-hidden="true"></span>
          ${escapeHtml(label)}<span class="budget-cat-count">×${item.count}</span>
        </span>
        <span class="budget-cat-pct">${pct}%</span>
        <span class="budget-cat-val">${fmtRmbClean(item.costUsd)}</span>
      </div>`;
    })
    .join("");

  el.innerHTML = `<div class="budget-breakdown-list">${listHtml}</div>`;
}

function renderLedgerRows(allEntries: BudgetLedgerEntry[]): void {
  const ledgerEl = document.getElementById("budget-ledger-list");
  const moreWrap = document.getElementById("budget-ledger-more-wrap");
  const moreBtn = document.getElementById("btn-budget-ledger-more");
  if (!ledgerEl) return;

  const filtered =
    activeLedgerFilter === "all"
      ? allEntries
      : allEntries.filter((e) => e.track === activeLedgerFilter);

  if (filtered.length === 0) {
    ledgerEl.innerHTML = `<div class="meta-label" style="padding: 20px; text-align: center;">暂无消费记录</div>`;
    if (moreWrap) moreWrap.style.display = "none";
    return;
  }

  const limit = ledgerExpanded ? filtered.length : 8;
  const visible = filtered.slice(0, limit);
  ledgerEl.innerHTML = visible
    .map((e) => {
      const trackLabel =
        e.track === "essential" ? "基础" : e.track === "image_gen" ? "生图" : "零用钱";
      const icon = getLedgerIconSpec(e.category);
      const title = humanizeLedgerTitle(e);
      const metaParts = [formatFriendlyTime(e.createdAtMs), trackLabel];
      if (Number(e.audioSeconds) > 0) metaParts.push(`${e.audioSeconds} 秒`);
      if (Number(e.frameCount) > 0) metaParts.push(`${e.frameCount} 帧`);
      const tooltipParts = [e.summary || e.category];
      if (e.model) tooltipParts.push(e.model);
      return `<div class="budget-ledger-row" title="${escapeHtml(tooltipParts.join(" · "))}">
        <div class="budget-ledger-left">
          <span class="budget-ledger-icon ${icon.cls}" aria-hidden="true">${icon.svg}</span>
          <div class="budget-ledger-text">
            <span class="budget-ledger-summary">${escapeHtml(title)}</span>
            <span class="budget-ledger-meta">${escapeHtml(metaParts.join(" · "))}</span>
          </div>
        </div>
        <span class="budget-ledger-cost">${fmtRmbClean(e.costUsd)}</span>
      </div>`;
    })
    .join("");

  if (moreWrap && moreBtn) {
    if (filtered.length > 8) {
      moreWrap.style.display = "flex";
      moreBtn.textContent = ledgerExpanded ? "收起" : `展开全部 (${filtered.length})`;
    } else {
      moreWrap.style.display = "none";
    }
  }
}

function renderSubmissions({ policy, submissions }: BudgetSummaryData): void {
  const group = document.getElementById("budget-submissions") as HTMLFieldSetElement | null;
  if (!group) return;
  const enabled = inputById("input-model-calls-enabled");
  const daily = inputById("input-model-max-day");
  const monthly = inputById("input-model-max-month");
  if (!enabled || !daily || !monthly) return;
  group.disabled = false;
  const dayLimit = policy.maxModelSubmissionsPerDay ?? 200;
  const monthLimit = policy.maxModelSubmissionsPerMonth ?? 3000;
  enabled.checked = policy.modelCallsEnabled ?? true;
  if (document.activeElement !== daily) daily.value = String(dayLimit);
  if (document.activeElement !== monthly) monthly.value = String(monthLimit);
  daily.removeAttribute("aria-invalid");
  monthly.removeAttribute("aria-invalid");
  const error = document.getElementById("budget-submission-error");
  if (error) error.textContent = "";

  const today = document.getElementById("budget-submissions-today");
  const month = document.getElementById("budget-submissions-month");
  const status = document.getElementById("budget-submission-status");
  if (today)
    today.textContent = `今日已用 ${submissions?.today ?? "—"} · 剩余 ${submissions?.todayRemaining ?? "—"}`;
  if (month)
    month.textContent = `本月已用 ${submissions?.month ?? "—"} · 剩余 ${submissions?.monthRemaining ?? "—"}`;
  if (status) {
    if (!enabled.checked || dayLimit === 0 || monthLimit === 0) status.textContent = "已禁用";
    else if (!submissions) status.textContent = "暂无统计";
    else if (submissions.monthRemaining === 0) status.textContent = "本月次数已用完";
    else if (submissions.todayRemaining === 0) status.textContent = "今日次数已用完";
    else status.textContent = "";
  }
}

function readSubmissionPolicy() {
  const enabled = inputById("input-model-calls-enabled");
  const daily = inputById("input-model-max-day");
  const monthly = inputById("input-model-max-month");
  if (!enabled || !daily || !monthly || enabled.matches(":disabled")) return null;
  const valid = (input: HTMLInputElement): boolean => {
    const ok = /^\d+$/.test(input.value) && input.validity.valid;
    input.setAttribute("aria-invalid", String(!ok));
    return ok;
  };
  const dayValid = valid(daily);
  const monthValid = valid(monthly);
  const error = document.getElementById("budget-submission-error");
  if (!dayValid || !monthValid) {
    if (error) error.textContent = "每日和每月上限都必须是 0 到 1000000 之间的整数。";
    return null;
  }
  if (error) error.textContent = "";
  return {
    modelCallsEnabled: enabled.checked,
    maxModelSubmissionsPerDay: daily.valueAsNumber,
    maxModelSubmissionsPerMonth: monthly.valueAsNumber,
  };
}

export function renderBudgetView(data: BudgetSummaryPayload | null | undefined): void {
  const summary = data?.summary;
  if (!summary) return;
  const { essential: ess, leisure: leis, imageGen: img, policy } = summary;
  state.budgetMode = policy.mode;
  renderSubmissions(summary);

  // Left Pane: Unified Budget (hero total + 3 in-bar rows)
  const monthTotal = document.getElementById("budget-month-total");
  if (monthTotal) {
    monthTotal.textContent = `本月 ${fmtRmbClean(ess.monthUsd + leis.monthUsd + (img?.monthUsd ?? 0))}`;
  }

  const todayTotal = document.getElementById("budget-today-total");
  if (todayTotal) {
    const formatted = fmtRmbClean(ess.todayUsd + leis.todayUsd + (img?.todayUsd ?? 0));
    const numPart = formatted.replace(/^¥/, "");
    todayTotal.innerHTML = `<span class="budget-hero-currency">¥</span>${escapeHtml(numPart)}`;
  }

  // Row 1: Essential
  const essSpent = document.getElementById("budget-ess-spent");
  const essPctEl = document.getElementById("budget-ess-pct");
  const essBadge = document.getElementById("budget-ess-badge");
  const essPct = ess.dailyWarnUsd > 0 ? Math.round((ess.todayUsd / ess.dailyWarnUsd) * 100) : 0;
  if (essSpent) essSpent.textContent = fmtRmbClean(ess.todayUsd);
  if (essPctEl) essPctEl.textContent = `${essPct}%`;
  if (essBadge) {
    const warn = Boolean(ess.dailyWarnTriggered || ess.monthlyWarnTriggered);
    essBadge.style.display = warn ? "inline" : "none";
    essBadge.textContent = "预警";
  }
  renderTrackSegments("budget-ess-segments", ess.todayBreakdown, ess.todayUsd, ess.dailyWarnUsd);

  // Row 2: Leisure
  const leisSpent = document.getElementById("budget-leis-spent");
  const leisPctEl = document.getElementById("budget-leis-pct");
  const leisBadge = document.getElementById("budget-leis-badge");
  const leisPct = leis.dailyCapUsd > 0 ? Math.round((leis.todayUsd / leis.dailyCapUsd) * 100) : 0;
  if (leisSpent) leisSpent.textContent = fmtRmbClean(leis.todayUsd);
  if (leisPctEl) leisPctEl.textContent = `${leisPct}%`;
  if (leisBadge) {
    if (policy.mode === "text_only") {
      leisBadge.style.display = "inline";
      leisBadge.textContent = "仅文本";
    } else if (leis.dailyCapped || leis.monthlyCapped) {
      leisBadge.style.display = "inline";
      leisBadge.textContent = "超额";
    } else {
      leisBadge.style.display = "none";
    }
  }
  renderTrackSegments("budget-leis-segments", leis.todayBreakdown, leis.todayUsd, leis.dailyCapUsd);

  // Row 3: Image Generation
  const imgSpent = document.getElementById("budget-img-spent");
  const imgPctEl = document.getElementById("budget-img-pct");
  const imgBadge = document.getElementById("budget-img-badge");
  const imgCountEl = document.getElementById("budget-img-count");
  const imgTodayUsd = img?.todayUsd ?? 0;
  const imgDailyCap = img?.dailyCapUsd ?? policy.imageGenDailyCapUsd ?? 0.5;
  const imgPct = imgDailyCap > 0 ? Math.round((imgTodayUsd / imgDailyCap) * 100) : 0;
  if (imgSpent) imgSpent.textContent = fmtRmbClean(imgTodayUsd);
  if (imgPctEl) imgPctEl.textContent = `${imgPct}%`;
  if (imgCountEl)
    imgCountEl.textContent = `${img?.countToday ?? 0}/${img?.maxPerDay ?? policy.maxImageGenPerDay ?? 20} 张`;
  if (imgBadge) {
    if (policy.imageGenEnabled === false || img?.enabled === false) {
      imgBadge.style.display = "inline";
      imgBadge.textContent = "已关闭";
    } else if (img?.dailyCapped || img?.monthlyCapped || img?.countCapped) {
      imgBadge.style.display = "inline";
      imgBadge.textContent = "超额";
    } else {
      imgBadge.style.display = "none";
    }
  }
  renderTrackSegments("budget-img-segments", img?.todayBreakdown, imgTodayUsd, imgDailyCap);

  const builderPill = document.getElementById("kernel-builder-budget-pill");
  if (builderPill) {
    builderPill.textContent = `生图 ${fmtRmbClean(imgTodayUsd)} / ${fmtRmbClean(imgDailyCap)} · ${img?.countToday ?? 0}/${img?.maxPerDay ?? 20} 张`;
  }

  renderMergedBreakdown(summary);

  // Sync inline cap inputs & advanced settings (without clobbering active typing focus)
  const modeSummary = document.getElementById("budget-mode-summary");
  if (modeSummary) {
    modeSummary.textContent = MODE_LABELS[policy.mode] || policy.mode;
  }

  document.querySelectorAll("#budget-mode-selector .budget-mode-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-budget-mode") === policy.mode);
  });

  const setValIfNotFocused = (id: string, v: unknown): void => {
    const el = inputById(id);
    if (el && document.activeElement !== el) {
      el.value = String(v);
    }
  };
  setValIfNotFocused("input-ess-daily-rmb", (policy.essentialDailyWarnUsd * USD_TO_RMB).toFixed(2));
  setValIfNotFocused("input-leis-daily-rmb", (policy.leisureDailyCapUsd * USD_TO_RMB).toFixed(2));
  setValIfNotFocused("input-ess-monthly", policy.essentialMonthlyWarnUsd);
  setValIfNotFocused("input-leis-monthly", policy.leisureMonthlyCapUsd);
  setValIfNotFocused("input-max-watch-day", policy.maxWatchFramesPerDay);
  setValIfNotFocused("input-max-listen-day", policy.maxListenClipsPerDay);
  setValIfNotFocused("input-max-listen-sec", policy.maxListenClipSeconds);
  setValIfNotFocused("input-confirm-usd", policy.confirmThresholdUsd);
  setValIfNotFocused(
    "input-img-daily-rmb",
    ((policy.imageGenDailyCapUsd ?? 0.5) * USD_TO_RMB).toFixed(2),
  );
  setValIfNotFocused("input-img-monthly", policy.imageGenMonthlyCapUsd ?? 5.0);
  setValIfNotFocused("input-img-max-day", policy.maxImageGenPerDay ?? 20);
  const imgEnabledEl = inputById("input-img-enabled");
  if (imgEnabledEl) imgEnabledEl.checked = policy.imageGenEnabled !== false;

  const audioKey = `${policy.audioProvider}::${policy.audioModel}`;
  const visionKey = `${policy.visionProvider}::${policy.visionModel}`;
  const audioSel = selectById("select-audio-model");
  const visionSel = selectById("select-vision-model");
  if (audioSel && Array.from(audioSel.options).some((o) => o.value === audioKey)) {
    audioSel.value = audioKey;
  }
  if (visionSel && Array.from(visionSel.options).some((o) => o.value === visionKey)) {
    visionSel.value = visionKey;
  }

  // Pending approvals
  const approvalsCard = document.getElementById("budget-approvals-card");
  const approvalsList = document.getElementById("budget-approvals-list");
  const pending = Array.isArray(summary.pendingApprovals) ? summary.pendingApprovals : [];
  if (approvalsCard && approvalsList) {
    if (pending.length === 0) {
      approvalsCard.style.display = "none";
      approvalsList.innerHTML = "";
    } else {
      approvalsCard.style.display = "flex";
      approvalsList.innerHTML = pending
        .map(
          (req) => `<div class="budget-approval-row">
            <div class="budget-ledger-text">
              <span class="budget-ledger-summary">${escapeHtml(req.title || req.itemId)} (${escapeHtml(req.modality)})</span>
              <span class="budget-ledger-meta">预估 ${fmtRmbClean(req.estimatedUsd)} (${fmtUsd(req.estimatedUsd)}) · ${escapeHtml(req.reason)}</span>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button class="btn btn-primary btn-sm" data-approve-id="${escapeHtml(req.id)}" data-decision="approved" type="button">放行</button>
              <button class="btn btn-ghost btn-sm" data-approve-id="${escapeHtml(req.id)}" data-decision="denied" type="button">拒绝</button>
            </div>
          </div>`,
        )
        .join("");
      approvalsList.querySelectorAll("button[data-approve-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          void resolveBudgetApproval(
            btn.getAttribute("data-approve-id"),
            btn.getAttribute("data-decision"),
          );
        });
      });
    }
  }

  renderLedgerRows(Array.isArray(summary.recentEntries) ? summary.recentEntries : []);
}

function readGeneralPolicy() {
  const num = (id: string, fallback: number): number => {
    const v = Number(inputById(id)?.value);
    return Number.isFinite(v) ? v : fallback;
  };
  const splitModel = (
    id: string,
    defP: string,
    defM: string,
  ): { provider: string; model: string } => {
    const raw = String(selectById(id)?.value || "");
    const idx = raw.indexOf("::");
    return idx > 0
      ? { provider: raw.slice(0, idx), model: raw.slice(idx + 2) }
      : { provider: defP, model: defM };
  };
  const audio = splitModel("select-audio-model", "penguin-go", "gemini-4-argon");
  const vision = splitModel("select-vision-model", "penguin-go", "gemini-3.8-flash");
  const imgModel = splitModel("select-img-model", "penguin-go", "gemini-nano-banana-2.1");
  const imgEnabledEl = inputById("input-img-enabled");
  return {
    mode: state.budgetMode || "allowance",
    leisureDailyCapUsd: rmbToUsd(num("input-leis-daily-rmb", 0.36)),
    leisureMonthlyCapUsd: num("input-leis-monthly", 1.0),
    essentialDailyWarnUsd: rmbToUsd(num("input-ess-daily-rmb", 7.25)),
    essentialMonthlyWarnUsd: num("input-ess-monthly", 20.0),
    maxWatchFramesPerDay: num("input-max-watch-day", 4),
    maxListenClipsPerDay: num("input-max-listen-day", 3),
    maxListenClipSeconds: num("input-max-listen-sec", 60),
    confirmThresholdUsd: num("input-confirm-usd", 0.01),
    audioProvider: audio.provider,
    audioModel: audio.model,
    visionProvider: vision.provider,
    visionModel: vision.model,
    imageGenEnabled: imgEnabledEl ? imgEnabledEl.checked : true,
    imageGenDailyCapUsd: rmbToUsd(num("input-img-daily-rmb", 3.63)),
    imageGenMonthlyCapUsd: num("input-img-monthly", 5.0),
    maxImageGenPerDay: num("input-img-max-day", 20),
    imageGenProvider: imgModel.provider,
    imageGenModel: imgModel.model,
  };
}

export async function saveBudgetPolicy(opts: { silent?: boolean } = {}): Promise<void> {
  if (saving) return;
  // PUT accepts a patch: changing submission limits must not re-save rounded RMB caps.
  const all = pendingSections.size === 0;
  const submissions = all || pendingSections.has("submissions") ? readSubmissionPolicy() : {};
  if (!submissions) {
    setSaveStatus("未保存");
    return;
  }
  const policy = {
    ...(all || pendingSections.has("general") ? readGeneralPolicy() : {}),
    ...submissions,
  };
  pendingSections.clear();
  saving = true;
  try {
    const res = await fetch(apiUrl("budget"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: state.currentId, policy }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.budget = data;
    updateTopbarBudgetPill(data.summary);
    if (pendingSections.size) return;
    renderBudgetView(data);
    setSaveStatus("已保存", true);
    if (!opts.silent) {
      showToast(data.message || "预算策略已保存");
    }
  } catch (err) {
    setSaveStatus("保存失败");
    showError(`保存预算策略失败: ${toErrorMessage(err)}`);
  } finally {
    saving = false;
    // A debounce may have fired while the preceding request was in flight.
    if (pendingSections.size && autoSaveTimer === null) void saveBudgetPolicy({ silent: true });
  }
}

export async function resolveBudgetApproval(
  approvalId: string | null,
  decision: string | null,
): Promise<void> {
  if (!approvalId || !decision) return;
  try {
    const res = await fetch(apiUrl(`budget/approvals/${encodeURIComponent(approvalId)}`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: state.currentId, decision }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.budget = { ...(state.budget || {}), summary: data.summary };
    updateTopbarBudgetPill(data.summary);
    renderBudgetView(state.budget);
    showToast(decision === "approved" ? "已放行本次请求" : "已拒绝本次请求");
  } catch (err) {
    showError(`审批处理失败: ${toErrorMessage(err)}`);
  }
}
