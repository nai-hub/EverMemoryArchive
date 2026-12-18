import {
  CURRENT_PROJECT_ID,
  apiUrl,
  escapeHtml,
  fmtClock,
  fmtMinutesToHHMM,
  fmtRmbApprox,
  fmtUsd,
  isLocalPreview,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import type {
  DailyJournalEntry,
  DailyJournalPayload,
  ExplorationProgressItem,
  KernelLifeStepResponse,
  KernelNeeds,
  KernelProvisionWorldResponse,
  KernelSnapshot,
  KernelSocialContext,
  OverworldPayload,
  WorldEventItem,
  PlacesCatalogPayload,
  PresetPlaceCatalogItem,
  TopologyUpdatePatch,
  WorldRegionSummary,
  WorldSlotItem,
} from "./types.js";
import { itemView, placeDescription, visibleFixtures } from "./item-view.js";
import { periodOf, seasonOf, WorldStageController } from "./world-stage.js";
import { selectExistingPersona, switchStep } from "./personas.js";
import {
  bindWorldViewControls,
  renderWorldViewFocusSummary,
  renderWorldViewSharedBar,
  renderWorldViewActiveEvents,
  renderWorldViewSocialFeed,
  syncWorldViewSsePill,
} from "./world-view.js";
import { loadBudgetSummary } from "./budget.js";
import { syncChatSessionFromSse } from "./chat.js";

interface KernelWorldObject {
  objectId: string;
  placeId: string;
  name: string;
  description: string;
  stateText: string;
  interactionCount: number;
  lastInteractedBy?: string;
  lastInteractedAt?: number;
}

interface KernelCommitReceipt {
  accepted?: boolean;
  reasonCode?: string;
  actionId?: string;
  [key: string]: unknown;
}

interface KernelProactivePreference {
  personaId?: string;
  category: string;
  enabled: boolean;
  pausedUntilMs: number | null;
  consecutiveUnanswered?: number;
  pauseReason?: string | null;
  updatedAt?: number;
}

interface KernelProactiveCandidate {
  candidateId: string;
  category: string;
  dayDate?: string;
  sourceType?: string;
  title?: string;
  reason?: string;
  status: string;
  createdAt?: number;
}

interface KernelProactiveDecision {
  decisionId: string;
  candidateId?: string;
  category: string;
  channelId?: string;
  decision: string;
  reasonCode?: string;
  requiresModelCall?: boolean;
  shadowOnly?: boolean;
  createdAt?: number;
}

interface KernelProactiveAudit {
  preferences?: KernelProactivePreference[];
  candidates?: KernelProactiveCandidate[];
  decisions?: KernelProactiveDecision[];
}

interface KernelBilibiliSenseResponse {
  ok?: boolean;
  status?: string;
  evidenceTier?: string;
  degradedByBudget?: boolean;
  bvid?: string;
  title?: string;
  summary?: string;
  error?: string;
  snapshot?: KernelSnapshotPayload["snapshot"];
}

interface KernelSnapshotPayload {
  ok: boolean;
  personaId: string | null;
  revision?: number;
  killSwitches?: Record<string, boolean>;
  proactivePreferences?: KernelProactivePreference[];
  snapshot: KernelSnapshot | null;
}

const KILL_SWITCH_ITEMS: Array<{
  key: string;
  label: string;
  desc: string;
  defaultDisabled: boolean;
}> = [
  { key: "autonomous_cycle", label: "自主行动周期", desc: "定时/手动世界行动", defaultDisabled: false },
  { key: "proactive_outbound", label: "主动外发总闸", desc: "跨渠道主动消息总开关", defaultDisabled: false },
  { key: "bilibili_sense", label: "B站只读感知", desc: "浏览/查看/画面/音频", defaultDisabled: false },
  { key: "bilibili_write", label: "B站公开发布", desc: "默认锁定·禁发评论动态", defaultDisabled: true },
  { key: "qq_proactive", label: "QQ 主动私聊", desc: "QQ 主动分享触达", defaultDisabled: false },
  { key: "world_evolution", label: "角落世界演变", desc: "环境与事物状态演变", defaultDisabled: false },
  { key: "world_chance_events", label: "世界偶然事件（WorldAgent）", desc: "允许独立世界模型在白名单与冷却内制造短时环境变化或选择留白", defaultDisabled: false },
  { key: "proactive_candidate", label: "主动候选评估", desc: "筛选与生成主动分享候选", defaultDisabled: false },
  { key: "qq_group_observer", label: "QQ 群主动观察", desc: "默认锁定·禁群聊主动发言", defaultDisabled: true },
  { key: "dreaming", label: "记忆做梦整理", desc: "D0/D1 记忆巩固与归纳", defaultDisabled: false },
  { key: "image_gen", label: "AI 生图总闸", desc: "控制手账配图与世界自动生图开关", defaultDisabled: false },
  { key: "sse", label: "SSE 实时推送", desc: "内核无效化自动刷新", defaultDisabled: false },
];

const PROACTIVE_CATEGORY_META: Record<string, { label: string; desc: string }> = {
  commitment_followup: { label: "约定跟进", desc: "已接受提案与目标提醒" },
  life_share: { label: "日常分享", desc: "世界见闻与 B 站感知分享" },
  thought_share: { label: "灵感随想", desc: "阶段性感受与随笔想法" },
  user_checkin: { label: "轻声问候", desc: "日常关心与状态问候" },
  social_chat: { label: "闲聊互动", desc: "轻松话题与日常闲聊" },
};

const DEFAULT_KILL_SWITCHES: Record<string, boolean> = Object.fromEntries(
  KILL_SWITCH_ITEMS.map((item) => [item.key, item.defaultDisabled]),
);

let latestSnapshot: KernelSnapshotPayload["snapshot"] = null;
let latestRevision: number | null = null;
let latestKillSwitches: Record<string, boolean> = { ...DEFAULT_KILL_SWITCHES };
let latestProactivePrefs: KernelProactivePreference[] = [];
let latestProactiveAudit: KernelProactiveAudit | null = null;
let lastRenderedPersonaId: string | null = null;

let kernelEventSource: EventSource | null = null;
let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let sseReconnectAttempts = 0;
let snapshotRefreshInFlight = false;
let snapshotRefreshQueued = false;
let dailyJournalAbortController: AbortController | null = null;
let dailyJournalRequestSeq = 0;
let kernelSnapshotRequestSeq = 0;
let dailyJournalData: DailyJournalPayload | null = null;
let dailyJournalTriggerPersonaId: string | null = null;
let dailyJournalSchedulePersonaId: string | null = null;
let latestOverworld: OverworldPayload | null = null;
let latestPlacesCatalog: PlacesCatalogPayload | null = null;
let latestWorldEventsDebug: {
  ok?: boolean;
  killSwitchDisabled?: boolean;
  activeEvents?: WorldEventItem[];
  recentEvents?: WorldEventItem[];
} | null = null;
let lastWorldChanceTickSummary: {
  ok: boolean;
  text: string;
  atMs: number;
} | null = null;
let expandingCatalogSlotId: string | null = null;
let lifeEngineEnabled = true;
let selectPersonaHandler: (personaId: string) => void = selectExistingPersona;

const worldStage = new WorldStageController({
  onSelectResident: (personaId: string) => {
    if (personaId) selectPersonaHandler(personaId);
  },
  onMoveTo: async (targetLocationId: string) => {
    await moveToLocation(targetLocationId);
  },
  onInteractObject: async (objectId: string) => {
    return await submitKernelIntent(`interact:${objectId}`);
  },
  onTriggerTransition: async (actionId: string) => {
    return await submitKernelIntent(actionId);
  },
  onNotify: (msg: string) => {
    showToast(msg);
  },
  onUpdateTopology: async (patch: TopologyUpdatePatch) => {
    await updateKernelTopology(patch);
  },
  onExpandSlot: async (input) => {
    await expandWorldSlot(input);
  },
  onJumpToBuilder: (slotId?: string) => {
    jumpToOverworldCatalog(slotId);
  },
});

function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function kernelFetch<T>(subPath: string, init?: RequestInit): Promise<T> {
  const requestPersona = state.currentId;
  const res = await fetch(apiUrl(subPath), {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string | { message?: string; code?: string } };
  if (init?.method === "POST" && requestPersona !== state.currentId) throw new Error("角色已切换");
  if (!res.ok && !(data as { receipt?: unknown }).receipt) {
    const errMsg = typeof data.error === "string"
      ? data.error
      : (data.error && typeof data.error === "object" ? (data.error.message || data.error.code) : "");
    throw new Error(errMsg || `HTTP ${res.status}`);
  }
  return data;
}

function isKernelViewActive(): boolean {
  if (state.step === "world-view" || state.step === "kernel" || state.step === "use") return true;
  const worldView = document.getElementById("step-world-view");
  if (worldView && worldView.style.display !== "none") return true;
  const view = document.getElementById("step-kernel");
  return Boolean(view && view.style.display !== "none");
}

function setSseStatus(
  mode: "connecting" | "connected" | "reconnecting" | "disabled" | "unsupported",
  detail?: string,
): void {
  let text = "SSE 不可用";
  let tone: "" | "is-ok" | "is-err" | "is-warn" = "";
  if (mode === "connected") {
    text = latestRevision != null ? `SSE 实时 · #${latestRevision}` : "SSE 实时同步";
    tone = "is-ok";
  } else if (mode === "connecting") {
    text = "SSE 连接中...";
  } else if (mode === "reconnecting") {
    text = "SSE 重连中...";
    tone = "is-warn";
  } else if (mode === "disabled") {
    text = "SSE 已熔断";
    tone = "is-err";
  }
  const title = detail || text;
  syncWorldViewSsePill(text, tone, title);
  const el = document.getElementById("kernel-sse-status");
  if (!el) return;
  el.classList.remove("is-ok", "is-err", "is-warn");
  if (tone) el.classList.add(tone);
  el.textContent = text;
  el.title = title;
}

function closeKernelStream(): void {
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
  if (kernelEventSource) {
    try {
      kernelEventSource.close();
    } catch {
      // ignore close errors
    }
    kernelEventSource = null;
  }
}

const balconyReading = "journey:balcony-reading";
function proposalStatus(pr: KernelSnapshot["proposals"][number]): string {
  if (pr.suggestedActionId === balconyReading) {
    switch (pr.status) {
      case "pending": return "等待回应";
      case "rescheduled": return "已改期";
      case "accepted": return "已接受邀请";
      case "rejected": return "已拒绝邀请";
      default: return "邀请状态未知";
    }
  }
  return pr.status + (pr.rescheduledNote ? ` · ${pr.rescheduledNote}` : "");
}

function renderProjections(snap: KernelSnapshot | null, projectionDisabled = false): void {
  const view = snap && !projectionDisabled ? itemView(snap, state.currentId) : null;
  worldStage.setItemView(view);
  for (const anchorId of ["quick-prompts-row", "kernel-objects-list"]) {
    const id = `${anchorId}-items`;
    let host = document.getElementById(id);
    if (!host && view) {
      const anchor = document.getElementById(anchorId);
      if (!anchor) continue;
      host = document.createElement("div");
      host.id = id;
      host.style.cssText = "min-width:0;max-height:8em;overflow:auto";
      anchor.before(host);
    }
    if (host) {
      host.hidden = !view;
      host.innerHTML = view?.html ?? "";
    }
  }

  // Invalidate consent controls with the snapshot, including during chat.
  const propsEl = document.getElementById("kernel-proposals-list");
  if (!propsEl) return;
  if (!snap) {
    propsEl.innerHTML = "";
    return;
  }
  const proposals = (snap.proposals ?? []).filter(pr => (!pr.personaId || pr.personaId === state.currentId) &&
    (pr.suggestedActionId !== balconyReading || (!projectionDisabled && snap.presence.enabled)));
  propsEl.innerHTML = proposals.length
    ? proposals
        .map(
          (pr) => `
      <div class="kernel-row">
        <div>
          <strong>${esc(pr.title)}</strong>
          <span class="meta-label"> [${esc(proposalStatus(pr))}]</span>
        </div>
        ${
          pr.status === "pending" || pr.status === "rescheduled"
            ? `<div class="kernel-actions-row">
                <button class="btn btn-primary btn-sm" type="button" data-prop-dec="accept" data-prop-id="${esc(pr.proposalId)}">接受</button>
                <button class="btn btn-ghost btn-sm" type="button" data-prop-dec="reschedule" data-prop-id="${esc(pr.proposalId)}">改期</button>
                <button class="btn btn-ghost btn-sm" type="button" data-prop-dec="reject" data-prop-id="${esc(pr.proposalId)}">拒绝</button>
              </div>`
            : ""
        }
      </div>`,
        )
        .join("")
    : `<div class="meta-label">暂无提案（未接受的提案不会生成活动）</div>`;

  propsEl.querySelectorAll<HTMLButtonElement>("[data-prop-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const proposalId = btn.getAttribute("data-prop-id") || "";
      const decision = btn.getAttribute("data-prop-dec") as "accept" | "reject" | "reschedule";
      void respondProposal(proposalId, decision);
    });
  });
}

function invalidateProjections(): void {
  ++kernelSnapshotRequestSeq;
  renderProjections(null);
}

export function clearKernelPersona(): void {
  invalidateProjections();
  latestRevision = null;
  latestOverworld = null;
  latestPlacesCatalog = null;
  lastRenderedPersonaId = null;
  worldStage.setOverworldData(null);
  renderSnapshot(null);
  renderWorldEnvMeta(null);
  renderResidentsBar(null);
  renderWorldViewPanels(null);
  renderPersonaAdminHeader(null);
  renderOverworldCatalog();
  lifeEngineEnabled = true;
  const sleepPill = document.getElementById("kernel-sleep-status");
  if (sleepPill) {
    sleepPill.textContent = "读取中…";
    sleepPill.classList.remove("is-ok", "is-warn");
  }
  const clearSleepBtn = document.getElementById("btn-clear-sleep-override") as HTMLButtonElement | null;
  if (clearSleepBtn) clearSleepBtn.style.display = "none";
  const lifePill = document.getElementById("kernel-life-rhythm-status");
  if (lifePill) {
    lifePill.textContent = "事件驱动运行中（无事件 0 模型调用）";
    lifePill.classList.remove("is-ok", "is-warn");
  }
  const toggleLifeBtn = document.getElementById("btn-toggle-life-engine") as HTMLButtonElement | null;
  if (toggleLifeBtn) {
    toggleLifeBtn.textContent = "暂停引擎";
    toggleLifeBtn.dataset.enabled = "true";
  }
}

function scheduleSnapshotRefresh(): void {
  // Invalidate even an outstanding GET before coalescing a burst of hints.
  invalidateProjections();
  if (!state.currentId || !isKernelViewActive()) return;
  if (snapshotRefreshInFlight) {
    snapshotRefreshQueued = true;
    return;
  }
  snapshotRefreshInFlight = true;
  void loadKernelSnapshot()
    .catch(() => {
      // errors are surfaced by loadKernelSnapshot
    })
    .finally(() => {
      snapshotRefreshInFlight = false;
      if (snapshotRefreshQueued) {
        snapshotRefreshQueued = false;
        scheduleSnapshotRefresh();
      }
    });
}

function connectKernelStream(force = false): void {
  if (typeof EventSource === "undefined") {
    setSseStatus("unsupported");
    return;
  }
  if (latestKillSwitches.sse === true) {
    closeKernelStream();
    setSseStatus("disabled", "sse Kill Switch 已关闭");
    return;
  }
  if (!force && kernelEventSource && kernelEventSource.readyState !== EventSource.CLOSED) {
    return;
  }
  closeKernelStream();
  setSseStatus("connecting");

  const es = new EventSource(apiUrl("/kernel/stream"));
  kernelEventSource = es;

  es.onopen = () => {
    if (kernelEventSource !== es) return;
    sseReconnectAttempts = 0;
    setSseStatus("connected");
    scheduleSnapshotRefresh();
  };

  es.addEventListener("invalidate", (evt: Event) => {
    if (kernelEventSource !== es) return;
    const msg = evt as MessageEvent<string>;
    let payload: {
      personaId?: string;
      revision?: number;
      reason?: string;
    } = {};
    try {
      payload = msg.data ? (JSON.parse(msg.data) as typeof payload) : {};
    } catch {
      payload = {};
    }
    // Revisions are global. Another actor may have moved a shared item. Never
    // use an SSE payload (even an old/duplicate hint) as the display model.
    if (!payload || typeof payload !== "object") payload = {};
    if (typeof payload.revision === "number" && Number.isSafeInteger(payload.revision)) {
      latestRevision = Math.max(latestRevision ?? 0, payload.revision);
    }
    scheduleSnapshotRefresh();

    const targetPid = payload.personaId;
    const matchesCurrentPersona =
      !targetPid ||
      targetPid === "*" ||
      (Boolean(state.currentId) && targetPid === state.currentId);

    if (
      matchesCurrentPersona &&
      state.currentId &&
      (payload.reason === "chat_updated" || payload.reason === "proactive_outcome_recorded")
    ) {
      void syncChatSessionFromSse(state.currentId);
    }
  });

  es.onerror = () => {
    if (kernelEventSource !== es) return;
    if (latestKillSwitches.sse === true) {
      closeKernelStream();
      setSseStatus("disabled", "sse Kill Switch 已关闭");
      return;
    }
    snapshotRefreshQueued = false;
    invalidateProjections();
    setSseStatus("reconnecting");
    if (es.readyState === EventSource.CLOSED) {
      try {
        es.close();
      } catch {
        // ignore close errors
      }
      kernelEventSource = null;
      if (!sseReconnectTimer) {
        const delayMs = Math.min(15000, 1500 * Math.pow(2, sseReconnectAttempts));
        sseReconnectAttempts += 1;
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null;
          connectKernelStream(true);
        }, delayMs);
      }
    }
  };
}

function setCycleOutput(opts: {
  text?: string;
  html?: string;
  statusText: string;
  tone?: "idle" | "ok" | "err";
}): void {
  const personaAdminWrap = document.getElementById("world-admin-persona") as HTMLDetailsElement | null;
  if (personaAdminWrap) {
    personaAdminWrap.open = true;
  }
  const wrap = document.getElementById("kernel-cycle-wrap") as HTMLDetailsElement | null;
  const outputEl = document.getElementById("kernel-cycle-output");
  const statusEl = document.getElementById("kernel-cycle-status");
  if (wrap) {
    wrap.style.display = "block";
    wrap.open = true;
  }
  if (outputEl) {
    if (opts.html !== undefined) {
      outputEl.innerHTML = opts.html;
    } else {
      outputEl.innerHTML = `<pre class="kernel-pre">${esc(opts.text || "")}</pre>`;
    }
  }
  if (statusEl) {
    statusEl.textContent = opts.statusText;
    statusEl.classList.remove("is-ok", "is-err");
    if (opts.tone === "ok") statusEl.classList.add("is-ok");
    if (opts.tone === "err") statusEl.classList.add("is-err");
  }
}

function resolvePeerDisplayName(personaId: string): string {
  const matched = latestOverworld?.residents?.find((r) => r.personaId === personaId);
  return matched?.name || personaId;
}

function resolvePlaceDisplayName(placeId: string, snap?: KernelSnapshot | null): string {
  const fromSnap = snap?.places?.find((pl) => pl.placeId === placeId)?.name;
  if (fromSnap) return fromSnap;
  const fromOv = latestOverworld?.overworld?.places?.find((pl) => pl.placeId === placeId)?.name;
  if (fromOv) return fromOv;
  return placeId;
}

function clampMetric(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function renderNeedsCardHtml(needs?: KernelNeeds): string {
  if (!needs) {
    return `
      <div class="kernel-stat kernel-stat-needs">
        <div class="kernel-stat-label">生理状态（饥饿 / 疲劳 / 心情）</div>
        <div class="kernel-stat-val meta-label">暂无生理状态数据</div>
      </div>`;
  }
  const hunger = clampMetric(needs.hunger);
  const fatigue = clampMetric(needs.fatigue);
  const mood = clampMetric(needs.mood);

  const hungerDesc = hunger >= 75 ? "很饿" : hunger >= 45 ? "微饿" : "饱足";
  const hungerTone = hunger >= 75 ? "is-err" : hunger >= 45 ? "is-warn" : "is-ok";
  const fatigueDesc = fatigue >= 75 ? "疲惫" : fatigue >= 45 ? "微乏" : "充沛";
  const fatigueTone = fatigue >= 75 ? "is-err" : fatigue >= 45 ? "is-warn" : "is-ok";
  const moodDesc = mood >= 75 ? "愉快" : mood >= 45 ? "平和" : "低落";
  const moodTone = mood >= 75 ? "is-ok" : mood >= 45 ? "is-tier" : "is-warn";

  const rows = [
    { label: "饥饿", val: hunger, desc: hungerDesc, tone: hungerTone },
    { label: "疲劳", val: fatigue, desc: fatigueDesc, tone: fatigueTone },
    { label: "心情", val: mood, desc: moodDesc, tone: moodTone },
  ];

  return `
    <div class="kernel-stat kernel-stat-needs">
      <div class="kernel-stat-label">生理状态（饥饿 / 疲劳 / 心情）</div>
      <div class="kernel-needs-list">
        ${rows
          .map(
            (r) => `
            <div class="kernel-need-row">
              <div class="kernel-need-head">
                <span class="kernel-need-name">${esc(r.label)}</span>
                <span class="kernel-need-val kernel-tabular">${esc(String(r.val))}/100 · ${esc(r.desc)}</span>
              </div>
              <div class="kernel-need-bar" aria-hidden="true">
                <div class="kernel-need-fill ${r.tone}" style="width:${r.val}%;"></div>
              </div>
            </div>`,
          )
          .join("")}
      </div>
    </div>`;
}

function renderSocialSummaryCardHtml(social: KernelSocialContext | undefined, snap: KernelSnapshot): string {
  if (!social) {
    return `
      <div class="kernel-stat kernel-stat-social">
        <div class="kernel-stat-label">多角色位置与社交互动</div>
        <div class="kernel-stat-val meta-label">暂无社交上下文（兼容模式）</div>
      </div>`;
  }

  const peersHere = Array.isArray(social.peersHere) ? social.peersHere : [];
  const knownPeers = Array.isArray(social.knownPeers) ? social.knownPeers : [];
  const pendingInvitations = Array.isArray(social.pendingInvitations) ? social.pendingInvitations : [];
  const recentEvents = Array.isArray(social.recentPublicRoomEvents) ? social.recentPublicRoomEvents : [];
  const bonds = Array.isArray(social.bonds) ? social.bonds : [];

  const peersHereHtml = peersHere.length
    ? peersHere
        .map(
          (peer) =>
            `<span class="kernel-mini-tag is-ok">${esc(resolvePeerDisplayName(peer.personaId))} · ${esc(peer.posture)}</span>`,
        )
        .join("")
    : `<span class="meta-label">当前独处</span>`;

  const otherKnownPeers = knownPeers.filter((kp) => !kp.isHere);
  const knownPeersHtml = otherKnownPeers.length
    ? otherKnownPeers
        .map((kp) => {
          const name = resolvePeerDisplayName(kp.personaId);
          const postureText = kp.posture === "sleeping" ? "睡眠中" : "清醒";
          const locText = kp.currentLocationName
            ? `@ ${kp.currentLocationName}`
            : kp.currentLocationId
              ? `@ ${resolvePlaceDisplayName(kp.currentLocationId, snap)}`
              : "私人空间/待命";
          const stateCls = !kp.enabled ? "is-lock" : kp.posture === "sleeping" ? "is-warn" : "";
          return `<span class="kernel-mini-tag ${stateCls}">${esc(name)} · ${esc(postureText)} · ${esc(locText)}</span>`;
        })
        .join("")
    : `<span class="meta-label">暂无其他同伴在线动态</span>`;

  const invitationsHtml = pendingInvitations.length
    ? pendingInvitations
        .slice(0, 4)
        .map((inv) => {
          const fromName = resolvePeerDisplayName(inv.fromPersonaId);
          const toName = resolvePeerDisplayName(inv.toPersonaId);
          const placeName = resolvePlaceDisplayName(inv.placeId, snap);
          return `
            <div class="kernel-social-line">
              <span class="kernel-mini-tag is-tier">${esc(inv.status)}</span>
              <span><strong>${esc(fromName)}</strong> → <strong>${esc(toName)}</strong> · ${esc(placeName)}</span>
              ${inv.message ? `<span class="meta-label">“${esc(inv.message)}”</span>` : ""}
            </div>`;
        })
        .join("")
    : `<div class="meta-label">暂无待处理社交邀请</div>`;

  const eventsHtml = recentEvents.length
    ? recentEvents
        .slice(0, 4)
        .map((ev) => {
          const actorName = resolvePeerDisplayName(ev.actorId);
          const targetName = ev.targetId ? resolvePeerDisplayName(ev.targetId) : "";
          const content = ev.text || ev.summary || ev.kind;
          const timeText = ev.createdAt ? fmtClock(ev.createdAt) : "";
          return `
            <div class="kernel-social-line">
              ${timeText ? `<span class="meta-label kernel-tabular">${esc(timeText)}</span>` : ""}
              <span><strong>${esc(actorName)}</strong>${targetName ? ` → <strong>${esc(targetName)}</strong>` : ""}：${esc(content)}</span>
            </div>`;
        })
        .join("")
    : `<div class="meta-label">近期同地暂无公开社交动态</div>`;

  const bondsHtml = bonds.length
    ? bonds
        .map((b) => {
          const peerName = resolvePeerDisplayName(b.peerId);
          return `
            <div class="kernel-social-bond-pill">
              <strong>${esc(peerName)}</strong>
              <span class="kernel-tabular">好感 ${esc(String(Math.round(b.warmth)))} · 熟悉 ${esc(String(Math.round(b.familiarity)))}</span>
              ${b.lastSummary ? `<span class="meta-label">· ${esc(b.lastSummary)}</span>` : ""}
            </div>`;
        })
        .join("")
    : `<span class="meta-label">暂无同伴好感/熟悉度记录</span>`;

  return `
    <div class="kernel-stat kernel-stat-social">
      <div class="kernel-stat-label">多角色位置与社交互动摘要</div>
      <div class="kernel-social-grid">
        <div class="kernel-social-block">
          <div class="kernel-social-subhead">同处同伴 (${peersHere.length})</div>
          <div class="kernel-social-tags">${peersHereHtml}</div>
          ${otherKnownPeers.length ? `<div class="kernel-social-subhead" style="margin-top:6px;">其他同伴位置</div><div class="kernel-social-tags">${knownPeersHtml}</div>` : ""}
        </div>
        <div class="kernel-social-block">
          <div class="kernel-social-subhead">待处理社交邀请 (${pendingInvitations.length})</div>
          <div class="kernel-social-lines">${invitationsHtml}</div>
        </div>
        <div class="kernel-social-block">
          <div class="kernel-social-subhead">近期同地公开动态 (${recentEvents.length})</div>
          <div class="kernel-social-lines">${eventsHtml}</div>
        </div>
        <div class="kernel-social-block">
          <div class="kernel-social-subhead">同伴熟悉度与好感 (${bonds.length})</div>
          <div class="kernel-social-tags">${bondsHtml}</div>
        </div>
      </div>
    </div>`;
}

function formatLifeStepHtml(res: KernelLifeStepResponse): string {
  const steps = Array.isArray(res.steps) ? res.steps : [];
  const fallbackToolCalls = Array.isArray(res.toolCalls) ? res.toolCalls : [];
  const displaySteps = steps.length
    ? steps
    : fallbackToolCalls.map((tc, idx) => ({
        stepIndex: idx,
        tool: tc.tool,
        target: tc.target,
        extra: tc.extra,
        text: tc.text,
        thought: tc.thought,
        accepted: res.ok !== false,
        reasonCode: res.reasonCode || "",
        feedback: "",
      }));

  const stepThoughts = displaySteps
    .map((s) => (typeof s.thought === "string" ? s.thought.trim() : ""))
    .filter(Boolean);
  const thoughtText = (typeof res.thoughtText === "string" && res.thoughtText.trim())
    ? res.thoughtText.trim()
    : stepThoughts.join(" / ");

  const stepsHtml = displaySteps.length
    ? displaySteps
        .map((s, idx) => {
          const okBadge = s.accepted === false
            ? `<span class="kernel-mini-tag is-lock">未通过${s.reasonCode ? ` · ${esc(s.reasonCode)}` : ""}</span>`
            : `<span class="kernel-mini-tag is-ok">已执行${s.reasonCode ? ` · ${esc(s.reasonCode)}` : ""}</span>`;
          const targetPart = s.target
            ? `<span class="kernel-cycle-kv"><strong>target:</strong> ${esc(s.target)}</span>`
            : "";
          const extraPart = s.extra
            ? `<span class="kernel-cycle-kv"><strong>extra:</strong> ${esc(s.extra)}</span>`
            : "";
          const textPart = s.text
            ? `<div class="kernel-cycle-say">“${esc(s.text)}”</div>`
            : "";
          const feedbackPart = s.feedback
            ? `<div class="kernel-cycle-feedback">世界反馈：${esc(s.feedback)}</div>`
            : "";
          const stepThoughtPart = s.thought && s.thought.trim() && s.thought.trim() !== thoughtText
            ? `<div class="meta-label">想法：${esc(s.thought.trim())}</div>`
            : "";
          return `
            <div class="kernel-cycle-step">
              <div class="kernel-cycle-step-head">
                <span class="kernel-mini-tag is-tier">#${idx + 1} · ${esc(s.tool)}</span>
                ${targetPart}
                ${extraPart}
                ${okBadge}
              </div>
              ${stepThoughtPart}
              ${textPart}
              ${feedbackPart}
            </div>`;
        })
        .join("")
    : `<div class="meta-label">${res.error ? `执行提示：${esc(res.error)}` : "未产生工具调用步骤"}</div>`;

  const recallHtml = res.recalledMemory
    ? `<div class="kernel-cycle-section"><div class="kernel-cycle-label">回忆检索${res.recallQuery ? `（${esc(res.recallQuery)}）` : ""}</div><div class="kernel-cycle-text">${esc(res.recalledMemory)}</div></div>`
    : "";

  const receipts = Array.isArray(res.receipts) ? res.receipts : [];
  const receiptTags = receipts.length
    ? `<div class="kernel-cycle-section"><div class="kernel-cycle-label">世界提交回执 (${receipts.length})</div><div class="kernel-social-tags">${receipts
        .map((r) => {
          const rObj = r as Record<string, unknown>;
          const code = typeof rObj.reasonCode === "string" ? rObj.reasonCode : (typeof rObj.actionId === "string" ? rObj.actionId : "committed");
          const ok = rObj.accepted !== false;
          return `<span class="kernel-mini-tag ${ok ? "is-ok" : "is-lock"}">${esc(code)}</span>`;
        })
        .join("")}</div></div>`
    : "";

  const nextNeeds = res.needs ?? res.snapshot?.needs;
  const nextSocial = res.socialContext ?? res.snapshot?.socialContext;
  const needsHtml = nextNeeds
    ? `<span class="kernel-mini-tag">饥饿 ${esc(String(clampMetric(nextNeeds.hunger)))}/100</span>
       <span class="kernel-mini-tag">疲劳 ${esc(String(clampMetric(nextNeeds.fatigue)))}/100</span>
       <span class="kernel-mini-tag is-ok">心情 ${esc(String(clampMetric(nextNeeds.mood)))}/100</span>`
    : `<span class="meta-label">生理状态无变化</span>`;

  const peersHereCount = nextSocial?.peersHere?.length ?? 0;
  const invCount = nextSocial?.pendingInvitations?.length ?? 0;
  const evtCount = nextSocial?.recentPublicRoomEvents?.length ?? 0;
  const socialHtml = nextSocial
    ? `<span class="kernel-mini-tag">同处同伴 ${peersHereCount}</span>
       <span class="kernel-mini-tag">待处理邀请 ${invCount}</span>
       <span class="kernel-mini-tag">近期动态 ${evtCount}</span>`
    : `<span class="meta-label">暂无社交摘要</span>`;

  return `
    <div class="kernel-cycle-card">
      <div class="kernel-cycle-section">
        <div class="kernel-cycle-label">内心想法</div>
        <div class="kernel-cycle-thought">${thoughtText ? esc(thoughtText) : "（本轮未附带内心想法）"}</div>
      </div>
      <div class="kernel-cycle-section">
        <div class="kernel-cycle-label">Tool-Use 行动与世界反馈</div>
        <div class="kernel-cycle-steps">${stepsHtml}</div>
      </div>
      ${recallHtml}
      ${receiptTags}
      ${res.error && !displaySteps.some((s) => s.feedback) ? `<div class="kernel-empty-state is-error">错误：${esc(res.error)}</div>` : ""}
      <div class="kernel-cycle-section">
        <div class="kernel-cycle-label">更新后生理状态与社交摘要</div>
        <div class="kernel-social-tags">${needsHtml}${socialHtml}</div>
      </div>
    </div>`;
}

function renderKillSwitches(switches?: Record<string, boolean>): void {
  if (switches) {
    latestKillSwitches = { ...DEFAULT_KILL_SWITCHES, ...switches };
  }
  const container = document.getElementById("kernel-kill-switches");
  const summaryEl = document.getElementById("kernel-kill-switch-summary");
  if (!container) return;

  const disabledCount = KILL_SWITCH_ITEMS.filter((item) => Boolean(latestKillSwitches[item.key])).length;
  const activeCount = KILL_SWITCH_ITEMS.length - disabledCount;
  if (summaryEl) {
    summaryEl.textContent = `放行 ${activeCount} · 熔断/锁定 ${disabledCount}`;
  }

  container.innerHTML = KILL_SWITCH_ITEMS.map((item) => {
    const isDisabled = Boolean(latestKillSwitches[item.key]);
    const stateLabel = isDisabled
      ? item.defaultDisabled
        ? "已锁定"
        : "已熔断"
      : "已放行";
    const lockTag =
      item.defaultDisabled && isDisabled
        ? `<span class="kernel-mini-tag is-lock">默认锁定</span>`
        : "";
    return `
      <div class="kernel-switch-item ${isDisabled ? "is-disabled" : "is-enabled"}">
        <div class="kernel-switch-meta">
          <div class="kernel-switch-title-row">
            <span class="kernel-switch-label">${esc(item.label)}</span>
            ${lockTag}
          </div>
          <div class="kernel-switch-key-row">
            <code class="kernel-switch-key">${esc(item.key)}</code>
            <span class="kernel-switch-desc">${esc(item.desc)}</span>
          </div>
        </div>
        <button
          type="button"
          class="kernel-switch-btn ${isDisabled ? "is-off" : "is-on"}"
          role="switch"
          aria-checked="${isDisabled ? "false" : "true"}"
          aria-label="${esc(item.label)} (${esc(item.key)})"
          data-kill-switch="${esc(item.key)}"
          data-disabled="${isDisabled ? "true" : "false"}"
        >
          <span class="kernel-switch-dot" aria-hidden="true"></span>
          <span>${stateLabel}</span>
        </button>
      </div>`;
  }).join("");

  container.querySelectorAll<HTMLButtonElement>("[data-kill-switch]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const key = btn.getAttribute("data-kill-switch") || "";
      if (!key) return;
      const curDisabled = btn.getAttribute("data-disabled") === "true";
      const nextDisabled = !curDisabled;
      btn.disabled = true;
      try {
        const res = await kernelFetch<{ ok: boolean; killSwitches?: Record<string, boolean> }>(
          "/kernel/kill-switch",
          {
            method: "POST",
            body: JSON.stringify({ key, disabled: nextDisabled }),
          },
        );
        if (res.killSwitches) {
          renderKillSwitches(res.killSwitches);
        } else {
          latestKillSwitches[key] = nextDisabled;
          renderKillSwitches();
        }
        if (key === "sse") {
          if (latestKillSwitches.sse) {
            closeKernelStream();
            setSseStatus("disabled", "sse Kill Switch 已关闭");
          } else {
            connectKernelStream(true);
          }
        }
        if (key === "world_chance_events") {
          void loadWorldEventsDebug();
        }
                const itemLabel = KILL_SWITCH_ITEMS.find((i) => i.key === key)?.label || key;
        showToast(`${itemLabel}已${nextDisabled ? "关闭/锁定" : "放行"}`);
      } catch (err) {
        showError(`切换开关失败：${toErrorMessage(err)}`);
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function renderBilibiliResult(res: KernelBilibiliSenseResponse | null, errorMsg?: string): void {
  const resultEl = document.getElementById("kernel-bilibili-result");
  const statusPill = document.getElementById("kernel-bilibili-status");
  if (!resultEl) return;

  if (errorMsg) {
    if (statusPill) {
      statusPill.textContent = "失败";
      statusPill.classList.remove("is-ok");
      statusPill.classList.add("is-err");
    }
    resultEl.innerHTML = `<div class="kernel-empty-state is-error">感知失败：${esc(errorMsg)}</div>`;
    return;
  }

  if (!res) {
    if (statusPill) {
      statusPill.textContent = "待命";
      statusPill.classList.remove("is-ok", "is-err");
    }
    resultEl.innerHTML = `<div class="kernel-empty-state">选择模式后点击「逛 B 站感知」，展示真实 evidenceTier 与预算降级状态。</div>`;
    return;
  }

  const isFailed = res.ok === false || res.status === "blocked" || res.status === "error";
  if (statusPill) {
    statusPill.textContent = res.status || (isFailed ? "未完成" : "已完成");
    statusPill.classList.remove("is-ok", "is-err");
    statusPill.classList.add(isFailed ? "is-err" : "is-ok");
  }

  const tierText = res.evidenceTier || "unknown";
  const degradedBadge = res.degradedByBudget
    ? `<span class="kernel-mini-tag is-warn">degradedByBudget · 预算降级</span>`
    : `<span class="kernel-mini-tag is-ok">预算正常</span>`;
  const bvidTag = res.bvid ? `<code class="kernel-switch-key">${esc(res.bvid)}</code>` : "";

  resultEl.innerHTML = `
    <div class="kernel-bilibili-card-inner">
      <div class="kernel-bilibili-badges">
        <span class="kernel-mini-tag">${esc(res.status || "observed")}</span>
        <span class="kernel-mini-tag is-tier">evidenceTier: ${esc(tierText)}</span>
        ${degradedBadge}
        ${bvidTag}
      </div>
      <div class="kernel-bilibili-title">${esc(res.title || "未获取到视频标题")}</div>
      <div class="kernel-bilibili-summary">${esc(res.summary || "暂无感知摘要")}</div>
    </div>`;
}

const WORLD_CHANCE_KIND_LABELS: Record<string, string> = {
  weather_gust: "🌦️ 短时天气",
  supply_shift: "📦 铺面变动",
  facility_pause: "🔧 临时维护",
  town_board_notice: "🪧 小镇公告",
  lost_or_washed_ashore: "🐚 偶遇漂流物",
};

const WORLD_CHANCE_STATUS_META: Record<string, { label: string; tone: string }> = {
  active: { label: "生效中", tone: "is-ok" },
  expired: { label: "已过期", tone: "is-warn" },
  resolved: { label: "已恢复", tone: "" },
  rejected: { label: "已拒绝", tone: "is-err" },
};

function resolveWorldEventPlaceLabel(placeId: string): string {
  const places = latestOverworld?.overworld?.places || latestSnapshot?.places || [];
  const matched = places.find((pl) => pl.placeId === placeId);
  if (matched) return matched.isPrivate ? "私密地点" : matched.name || placeId;
  return placeId || "未知地点";
}

function renderWorldEventsDebug(
  res: {
    ok?: boolean;
    killSwitchDisabled?: boolean;
    activeEvents?: WorldEventItem[];
    recentEvents?: WorldEventItem[];
  } | null,
  errorMsg?: string,
): void {
  const listEl = document.getElementById("kernel-world-chance-list");
  const statusPill = document.getElementById("kernel-world-chance-status");
  if (!listEl) return;

  if (errorMsg) {
    if (statusPill) {
      statusPill.textContent = "读取失败";
      statusPill.classList.remove("is-ok", "is-warn");
      statusPill.classList.add("is-err");
    }
    listEl.innerHTML = `<div class="kernel-empty-state is-error">读取世界偶然事件失败：${esc(errorMsg)}</div>`;
    return;
  }

  if (!res) {
    if (statusPill) {
      statusPill.textContent = "待命";
      statusPill.classList.remove("is-ok", "is-err", "is-warn");
    }
    listEl.innerHTML = `<div class="kernel-empty-state">点击上方按钮可进行只读机会预检或抽样执行一次世界事件。</div>`;
    return;
  }

  const activeEvents = Array.isArray(res.activeEvents) ? res.activeEvents : [];
  const recentEvents = Array.isArray(res.recentEvents) ? res.recentEvents : [];
  const disabled = Boolean(res.killSwitchDisabled);

  if (statusPill) {
    statusPill.classList.remove("is-ok", "is-err", "is-warn");
    if (disabled) {
      statusPill.textContent = "开关已熔断";
      statusPill.classList.add("is-err");
    } else if (activeEvents.length > 0) {
      statusPill.textContent = `生效中 ${activeEvents.length} 条`;
      statusPill.classList.add("is-ok");
    } else {
      statusPill.textContent = "待命 · 暂无活跃事件";
    }
  }

  const tickBannerHtml = lastWorldChanceTickSummary
    ? `<div class="kernel-world-chance-tick-banner ${lastWorldChanceTickSummary.ok ? "is-ok" : "is-warn"}">
        <span>${esc(lastWorldChanceTickSummary.text)}</span>
        <span class="meta-label kernel-tabular">${esc(fmtClock(lastWorldChanceTickSummary.atMs))}</span>
      </div>`
    : "";

  const renderItem = (ev: WorldEventItem): string => {
    const kindLabel = WORLD_CHANCE_KIND_LABELS[ev.eventKind] || ev.eventKind || "世界事件";
    const statusMeta = WORLD_CHANCE_STATUS_META[ev.status] || { label: ev.status || "未知", tone: "" };
    const placeLabel = resolveWorldEventPlaceLabel(ev.placeId);
    const startText = ev.startsAt ? fmtClock(ev.startsAt) : "—";
    const expireText = ev.expiresAt ? fmtClock(ev.expiresAt) : "—";
    return `
      <div class="kernel-world-chance-item">
        <div class="kernel-world-chance-item-head">
          <div class="kernel-world-chance-badges">
            <span class="kernel-mini-tag">${esc(kindLabel)}</span>
            <span class="kernel-mini-tag ${esc(statusMeta.tone)}">${esc(statusMeta.label)}</span>
            <span class="meta-label">📍 ${esc(placeLabel)}</span>
          </div>
          <span class="meta-label kernel-tabular">${esc(startText)} ~ ${esc(expireText)}</span>
        </div>
        <div class="kernel-world-chance-title">${esc(ev.title)}</div>
        <div class="kernel-world-chance-desc">${esc(ev.description)}</div>
      </div>`;
  };

  if (activeEvents.length === 0 && recentEvents.length === 0) {
    listEl.innerHTML = `${tickBannerHtml}<div class="kernel-empty-state">暂无世界偶然事件记录（日常大多数时刻保持安静留白）。</div>`;
    return;
  }

  const activeIds = new Set(activeEvents.map((e) => e.eventId));
  const historyEvents = recentEvents.filter((e) => !activeIds.has(e.eventId));

  const sections: string[] = [];
  if (activeEvents.length > 0) {
    sections.push(`
      <div class="kernel-world-chance-section">
        <div class="kernel-world-chance-section-title">当前生效事件（${activeEvents.length}）</div>
        <div class="kernel-world-chance-items">${activeEvents.map(renderItem).join("")}</div>
      </div>`);
  }
  if (historyEvents.length > 0) {
    sections.push(`
      <div class="kernel-world-chance-section">
        <div class="kernel-world-chance-section-title">近期事件记录（${historyEvents.length}）</div>
        <div class="kernel-world-chance-items">${historyEvents.slice(0, 10).map(renderItem).join("")}</div>
      </div>`);
  }

  listEl.innerHTML = `${tickBannerHtml}${sections.join("")}`;
}

async function loadWorldEventsDebug(): Promise<void> {
  if (isLocalPreview) {
    renderWorldEventsDebug(null);
    return;
  }
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      killSwitchDisabled?: boolean;
      activeEvents?: WorldEventItem[];
      recentEvents?: WorldEventItem[];
    }>("/kernel/world-events", { cache: "no-store" });
    latestWorldEventsDebug = res;
    renderWorldEventsDebug(res);
  } catch (err) {
    renderWorldEventsDebug(null, toErrorMessage(err));
  }
}

async function triggerWorldChanceTick(mode: "dryrun" | "sample"): Promise<void> {
  const dryBtn = document.getElementById("btn-world-chance-dryrun") as HTMLButtonElement | null;
  const sampleBtn = document.getElementById("btn-world-chance-sample") as HTMLButtonElement | null;
  const statusPill = document.getElementById("kernel-world-chance-status");
  const isDry = mode === "dryrun";

  const prevDry = dryBtn?.textContent || "只读机会预检";
  const prevSample = sampleBtn?.textContent || "抽样执行一次世界事件";
  if (dryBtn) {
    dryBtn.disabled = true;
    if (isDry) dryBtn.textContent = "预检中...";
  }
  if (sampleBtn) {
    sampleBtn.disabled = true;
    if (!isDry) sampleBtn.textContent = "抽样执行中...";
  }
  if (statusPill) {
    statusPill.textContent = isDry ? "预检中..." : "抽样执行中...";
    statusPill.classList.remove("is-ok", "is-err", "is-warn");
  }

  try {
    const body = isDry
      ? { dryRun: true, ignoreActiveHours: true }
      : { dryRun: false, forceRollEligible: true, ignoreActiveHours: true };
    const res = await kernelFetch<{
      ok?: boolean;
      usedModel?: boolean;
      expiredCount?: number;
      resolvedCount?: number;
      skippedNone?: boolean;
      proposedEvent?: WorldEventItem;
      reason?: string;
      slotKey?: string;
      activeEvents?: WorldEventItem[];
    }>("/kernel/world-chance/tick", {
      method: "POST",
      body: JSON.stringify(body),
    });

    const reason = res.reason || "ok";
    const summaryText = isDry
      ? `只读预检结果：${reason}${res.slotKey ? ` · slot=${res.slotKey}` : ""}`
      : res.proposedEvent
        ? `已生成事件：${res.proposedEvent.title}（${reason}）`
        : res.skippedNone
          ? `WorldAgent 选择留白（${reason}）`
          : `抽样执行完成：${reason}${res.usedModel ? " · 已调用 WorldAgent" : " · 0 模型调用"}`;

    lastWorldChanceTickSummary = {
      ok: Boolean(res.ok),
      text: summaryText,
      atMs: Date.now(),
    };

    await Promise.all([
      loadWorldEventsDebug(),
      state.currentId ? loadKernelSnapshot() : Promise.resolve(),
    ]);
    if (!state.currentId) {
      renderWorldViewActiveEvents({
        events: res.activeEvents || latestWorldEventsDebug?.activeEvents || [],
        places: latestOverworld?.overworld?.places || latestSnapshot?.places || [],
        onJumpToPlace: jumpStageToPlace,
      });
    }
    showToast(summaryText);
  } catch (err) {
    const msg = toErrorMessage(err);
    lastWorldChanceTickSummary = {
      ok: false,
      text: `${isDry ? "预检" : "抽样执行"}失败：${msg}`,
      atMs: Date.now(),
    };
    renderWorldEventsDebug(latestWorldEventsDebug, msg);
    showError(`世界偶然事件操作失败：${msg}`);
  } finally {
    if (dryBtn) {
      dryBtn.disabled = false;
      dryBtn.textContent = prevDry;
    }
    if (sampleBtn) {
      sampleBtn.disabled = false;
      sampleBtn.textContent = prevSample;
    }
  }
}

function renderProactivePreferences(prefs?: KernelProactivePreference[]): void {
  if (prefs) {
    latestProactivePrefs = prefs;
  }
  const listEl = document.getElementById("kernel-proactive-prefs");
  const countEl = document.getElementById("kernel-proactive-prefs-count");
  if (!listEl) return;

  if (!state.currentId) {
    if (countEl) countEl.textContent = "0 类";
    listEl.innerHTML = `<div class="kernel-empty-state">请先创建或选择一位角色。</div>`;
    return;
  }

  const items = latestProactivePrefs;
  if (countEl) countEl.textContent = `${items.length} 类`;

  if (!items.length) {
    listEl.innerHTML = `<div class="kernel-empty-state">暂无主动分享偏好记录（等待审计接口返回）。</div>`;
    return;
  }

  const now = Date.now();
  listEl.innerHTML = items
    .map((pref) => {
      const meta = PROACTIVE_CATEGORY_META[pref.category] || {
        label: pref.category,
        desc: "主动触达分类",
      };
      const isPaused = typeof pref.pausedUntilMs === "number" && pref.pausedUntilMs > now;
      const statusText = !pref.enabled
        ? "已关闭"
        : isPaused
          ? `暂停至 ${fmtClock(pref.pausedUntilMs)}${pref.pauseReason ? ` (${pref.pauseReason})` : ""}`
          : "已开启";
      const unansweredText =
        typeof pref.consecutiveUnanswered === "number" && pref.consecutiveUnanswered > 0
          ? ` · 连续未回复 ${pref.consecutiveUnanswered}`
          : "";

      return `
        <div class="kernel-pref-row" data-pref-category="${esc(pref.category)}">
          <div class="kernel-pref-info">
            <div class="kernel-pref-title-row">
              <strong>${esc(meta.label)}</strong>
              <code class="kernel-switch-key">${esc(pref.category)}</code>
            </div>
            <div class="meta-label">${esc(meta.desc)} · ${esc(statusText)}${esc(unansweredText)}</div>
          </div>
          <div class="kernel-actions-row">
            ${
              isPaused
                ? `<button class="btn btn-secondary btn-sm" type="button" data-pref-reset="${esc(pref.category)}">解除 1 周暂停</button>`
                : pref.enabled
                  ? `<button class="btn btn-ghost btn-sm" type="button" data-pref-pause="${esc(pref.category)}">暂停 1 周</button>`
                  : ""
            }
            <button
              class="btn ${pref.enabled ? "btn-secondary" : "btn-primary"} btn-sm"
              type="button"
              data-pref-toggle="${esc(pref.category)}"
              data-pref-enabled="${pref.enabled ? "true" : "false"}"
            >${pref.enabled ? "关闭" : "开启"}</button>
          </div>
        </div>`;
    })
    .join("");

  listEl.querySelectorAll<HTMLButtonElement>("[data-pref-toggle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.currentId) return;
      const category = btn.getAttribute("data-pref-toggle") || "";
      const curEnabled = btn.getAttribute("data-pref-enabled") === "true";
      btn.disabled = true;
      try {
        await updateProactivePreference({ category, enabled: !curEnabled });
      } finally {
        btn.disabled = false;
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>("[data-pref-reset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.currentId) return;
      const category = btn.getAttribute("data-pref-reset") || "";
      btn.disabled = true;
      try {
        await updateProactivePreference({
          category,
          enabled: true,
          pausedUntilMs: null,
          pauseReason: "",
        });
        showToast("已解除 1 周暂停");
      } finally {
        btn.disabled = false;
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>("[data-pref-pause]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.currentId) return;
      const category = btn.getAttribute("data-pref-pause") || "";
      btn.disabled = true;
      try {
        await updateProactivePreference({
          category,
          pausedUntilMs: Date.now() + 7 * 86_400_000,
          pauseReason: "manual_pause_7d",
        });
        showToast("已暂停该分类 1 周");
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function renderProactiveAudit(audit: KernelProactiveAudit | null, errorMsg?: string): void {
  latestProactiveAudit = audit;
  const el = document.getElementById("kernel-proactive-audit");
  const countEl = document.getElementById("kernel-proactive-audit-count");
  if (!el) return;

  if (!state.currentId) {
    if (countEl) countEl.textContent = "0 条";
    el.innerHTML = `<div class="kernel-empty-state">请先创建或选择一位角色。</div>`;
    return;
  }

  if (errorMsg) {
    if (countEl) countEl.textContent = "不可用";
    el.innerHTML = `<div class="kernel-empty-state">审计加载暂不可用：${esc(errorMsg)}</div>`;
    return;
  }

  const candidates = Array.isArray(audit?.candidates) ? audit.candidates : [];
  const decisions = Array.isArray(audit?.decisions) ? audit.decisions : [];

  if (countEl) {
    countEl.textContent = `候选 ${candidates.length} · 决策 ${decisions.length}`;
  }

  if (candidates.length === 0 && decisions.length === 0) {
    el.innerHTML = `<div class="kernel-empty-state">暂无候选或主动决策审计记录，可点击右上角「Shadow 预演」试运行（0 真实外发）。</div>`;
    return;
  }

  const recentDecisions = decisions.slice(0, 8);
  const recentCandidates = candidates.slice(0, 6);

  const decisionsHtml = recentDecisions.length
    ? recentDecisions
        .map((d) => {
          const catLabel = PROACTIVE_CATEGORY_META[d.category]?.label || d.category;
          const decisionTone =
            d.decision === "admit"
              ? "is-ok"
              : d.decision === "shadow"
                ? "is-tier"
                : d.decision === "suppress"
                  ? "is-warn"
                  : "";
          return `
            <div class="kernel-audit-row">
              <div class="kernel-audit-top">
                <span class="kernel-mini-tag ${decisionTone}">${esc(d.decision)}</span>
                <strong>${esc(catLabel)}</strong>
                ${d.shadowOnly ? `<span class="kernel-mini-tag is-tier">Shadow</span>` : ""}
                <span class="kernel-mini-tag">${d.requiresModelCall ? "模型生成" : "0 模型"}</span>
                ${d.channelId ? `<span class="meta-label">${esc(d.channelId)}</span>` : ""}
              </div>
              <div class="kernel-audit-meta">
                <code class="kernel-switch-key">${esc(d.reasonCode || "-")}</code>
                ${d.createdAt ? `<span class="meta-label">${esc(fmtClock(d.createdAt))}</span>` : ""}
              </div>
            </div>`;
        })
        .join("")
    : `<div class="meta-label">暂无近期决策记录</div>`;

  const candidatesHtml = recentCandidates.length
    ? recentCandidates
        .map((c) => {
          const catLabel = PROACTIVE_CATEGORY_META[c.category]?.label || c.category;
          return `
            <div class="kernel-audit-row">
              <div class="kernel-audit-top">
                <span class="kernel-mini-tag">${esc(c.status)}</span>
                <strong>${esc(c.title || catLabel)}</strong>
                <span class="meta-label">${esc(catLabel)}${c.sourceType ? ` · ${esc(c.sourceType)}` : ""}</span>
              </div>
              <div class="kernel-audit-meta">
                <span>${esc(c.reason || "-")}</span>
                ${c.dayDate ? `<span class="meta-label">${esc(c.dayDate)}</span>` : ""}
              </div>
            </div>`;
        })
        .join("")
    : `<div class="meta-label">暂无近期候选记录</div>`;

  el.innerHTML = `
    <div class="kernel-audit-group">
      <div class="kernel-audit-group-label">近期决策 (${decisions.length})</div>
      <div class="kernel-audit-items">${decisionsHtml}</div>
    </div>
    <div class="kernel-audit-group">
      <div class="kernel-audit-group-label">近期候选 (${candidates.length})</div>
      <div class="kernel-audit-items">${candidatesHtml}</div>
    </div>`;
}

async function updateProactivePreference(input: {
  category: string;
  enabled?: boolean;
  pausedUntilMs?: number | null;
  pauseReason?: string;
}): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{
      ok: boolean;
      preferences?: KernelProactivePreference[];
      preference?: KernelProactivePreference;
    }>("/kernel/proactive-preferences", {
      method: "POST",
      body: JSON.stringify({
        id: state.currentId,
        ...input,
      }),
    });
    if (Array.isArray(res.preferences)) {
      renderProactivePreferences(res.preferences);
    } else if (res.preference) {
      const next = [...latestProactivePrefs];
      const idx = next.findIndex((p) => p.category === res.preference?.category);
      if (idx >= 0) next[idx] = res.preference;
      else next.push(res.preference);
      renderProactivePreferences(next);
    }
    await loadProactiveAudit(state.currentId);
  } catch (err) {
    showError(`更新主动偏好失败：${toErrorMessage(err)}`);
  }
}

async function loadProactiveAudit(personaId: string): Promise<void> {
  if (!personaId) {
    renderProactivePreferences([]);
    renderProactiveAudit(null);
    return;
  }
  try {
    const res = await kernelFetch<{ ok: boolean; audit?: KernelProactiveAudit }>(
      `/kernel/proactive-audit?id=${encodeURIComponent(personaId)}`,
    );
    const audit = res.audit || null;
    if (Array.isArray(audit?.preferences)) {
      renderProactivePreferences(audit.preferences);
    }
    renderProactiveAudit(audit);
  } catch (err) {
    renderProactiveAudit(null, toErrorMessage(err));
  }
}

const ENV_PERIOD_LABELS: Record<string, string> = {
  deepNight: "深夜",
  dawn: "黎明",
  morning: "清晨",
  noon: "正午",
  afternoon: "午后",
  evening: "傍晚",
  night: "夜晚",
};

const ENV_SEASON_LABELS: Record<string, string> = {
  spring: "春",
  summer: "夏",
  autumn: "秋",
  winter: "冬",
};

const WEATHER_CONDITION_LABELS: Record<string, string> = {
  sunny: "晴朗",
  cloudy: "多云",
  rainy: "小雨",
  windy: "微风",
};

function currentPersonaDisplayName(targetId?: string): string {
  const id = targetId || state.loadingPersonaId || state.currentId;
  if (!id) return "角色";
  const isLoadedCurrent = id === state.currentId;
  const matched =
    latestOverworld?.residents?.find((r) => r.personaId === id)?.name ||
    (isLoadedCurrent ? state.persona?.profile?.displayName || state.persona?.profile?.name : undefined) ||
    state.personas.find((p) => p.id === id)?.displayName ||
    state.personas.find((p) => p.id === id)?.name;
  return matched || "角色";
}

function postureDisplayLabel(posture?: string | null, enabled = true): string {
  if (!enabled) return "已停用";
  switch ((posture || "").toLowerCase()) {
    case "sleeping":
      return "安睡中";
    case "resting":
      return "歇息中";
    case "reading":
      return "阅读中";
    case "organizing":
      return "整理中";
    case "walking":
      return "漫步中";
    case "idle":
      return "陪伴中";
    default:
      return posture ? String(posture) : "待命";
  }
}

function renderWorldEnvMeta(snap: KernelSnapshotPayload["snapshot"]): void {
  const residentIds = new Set<string>();
  for (const p of state.personas) {
    if (p?.id) residentIds.add(p.id);
  }
  for (const r of latestOverworld?.residents || []) {
    if (r?.personaId) residentIds.add(r.personaId);
  }
  const residentCount = residentIds.size;
  renderWorldViewSharedBar({
    snap,
    overworld: latestOverworld,
    residentCount,
  });
}

function jumpStageToPlace(placeId: string): void {
  if (!placeId) return;
  const mapId =
    placeId === "home-living-room" || placeId === "kitchen"
      ? "living"
      : placeId === "study-desk"
        ? "bedroom"
        : placeId === "balcony"
          ? "garden"
          : placeId;
  worldStage.selectMap(mapId, true, placeId);
  const stageWrap = document.getElementById("kernel-world-stage-wrap");
  if (stageWrap) {
    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    stageWrap.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
  }
}

function renderWorldViewPanels(snap: KernelSnapshotPayload["snapshot"]): void {
  const pid = state.loadingPersonaId || state.currentId || "";
  renderWorldViewActiveEvents({
    events: latestOverworld?.activeWorldEvents || snap?.activeWorldEvents || [],
    places: latestOverworld?.overworld?.places || snap?.places || [],
    onJumpToPlace: jumpStageToPlace,
  });
  renderWorldViewFocusSummary({
    snap,
    overworld: latestOverworld,
    personaId: pid,
    personaName: pid ? currentPersonaDisplayName(pid) : "",
  });
  renderWorldViewSocialFeed({
    feed: latestOverworld?.publicSocialFeed || [],
    onJumpToPlace: jumpStageToPlace,
  });
}

function renderPersonaAdminHeader(snap: KernelSnapshotPayload["snapshot"]): void {
  const activeId = state.loadingPersonaId || state.currentId;
  const titleEl = document.getElementById("world-admin-persona-title");
  if (titleEl) {
    titleEl.textContent = activeId
      ? `当前角色配置与调试 · ${currentPersonaDisplayName(activeId)}`
      : "当前角色配置与调试";
  }
  const pillEl = document.getElementById("world-admin-persona-pill");
  if (pillEl) {
    pillEl.textContent = snap
      ? `${snap.presence.enabled ? "已启用" : "已停用"} · ${postureDisplayLabel(snap.presence.posture, snap.presence.enabled)}`
      : activeId
        ? "读取中"
        : "未选择角色";
  }
}

function renderResidentsBar(snap: KernelSnapshotPayload["snapshot"]): void {
  const bar = document.getElementById("kernel-residents-bar");
  if (!bar) return;

  const residentMap = new Map((latestOverworld?.residents || []).map((r) => [r.personaId, r]));
  const personaMap = new Map(state.personas.map((p) => [p.id, p]));
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const p of state.personas) {
    if (p?.id && !seen.has(p.id)) {
      seen.add(p.id);
      orderedIds.push(p.id);
    }
  }
  for (const r of latestOverworld?.residents || []) {
    if (r?.personaId && !seen.has(r.personaId)) {
      seen.add(r.personaId);
      orderedIds.push(r.personaId);
    }
  }

  if (orderedIds.length === 0) {
    bar.innerHTML = `<div class="kernel-empty-state">暂无在编居民，请先创建或导入角色。</div>`;
    return;
  }

  const activeId = state.loadingPersonaId || state.currentId;
  bar.innerHTML = orderedIds
    .map((id) => {
      const persona = personaMap.get(id);
      const resident = residentMap.get(id);
      const isCurrent = id === state.currentId;
      const isActive = id === activeId;
      const avatar =
        (isCurrent && state.persona?.avatarDataUrl) ||
        persona?.avatarDataUrl ||
        persona?.avatarUrl ||
        "./icon.svg";
      const name =
        resident?.name ||
        (isCurrent && (state.persona?.profile?.displayName || state.persona?.profile?.name)) ||
        persona?.displayName ||
        persona?.name ||
        id;
      const locId =
        isCurrent && snap?.opportunity?.currentLocation?.placeId
          ? snap.opportunity.currentLocation.placeId
          : resident?.currentLocationId || "";
      const locName =
        isCurrent && snap?.opportunity?.currentLocation?.name
          ? snap.opportunity.currentLocation.name
          : locId
            ? resolvePlaceDisplayName(locId, snap)
            : "待命";
      const enabled = resident
        ? resident.enabled !== false
        : isCurrent && snap
          ? snap.presence.enabled
          : true;
      const posture = isCurrent && snap ? snap.presence.posture : resident?.posture;
      const postureText = postureDisplayLabel(posture, enabled);

      const bubbleText = resident?.lastBubble?.text ? String(resident.lastBubble.text).trim() : "";
      const bubbleHintHtml = bubbleText
        ? `<span class="world-resident-bubble" title="${esc(bubbleText)}">💬 ${esc(bubbleText)}</span>`
        : "";
      const titleText = bubbleText
        ? `${name} · ${locName} · ${postureText}（${bubbleText}）`
        : `${name} · ${locName} · ${postureText}`;

      return `
        <button
          type="button"
          class="world-resident-pill${isActive ? " is-active" : ""}"
          data-resident-persona="${esc(id)}"
          aria-pressed="${isActive ? "true" : "false"}"
          title="${esc(titleText)}"
        >
          <img class="world-resident-avatar" src="${esc(avatar)}" alt="" />
          <span class="world-resident-info">
            <span class="world-resident-name">${esc(name)}</span>
            <span class="world-resident-meta">${esc(locName)} · ${esc(postureText)}</span>
            ${bubbleHintHtml}
          </span>
        </button>`;
    })
    .join("");

  bar.querySelectorAll<HTMLButtonElement>("[data-resident-persona]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-resident-persona") || "";
      if (targetId) selectPersonaHandler(targetId);
    });
  });
}

function renderObjects(snap: KernelSnapshotPayload["snapshot"]): void {
  const listEl = document.getElementById("kernel-objects-list");
  const countEl = document.getElementById("kernel-objects-count");
  const placeMetaEl = document.getElementById("kernel-objects-place-meta");
  const evolveBtn = document.getElementById("btn-kernel-evolve") as HTMLButtonElement | null;
  const evolveInput = document.getElementById("kernel-evolve-note") as HTMLInputElement | null;

  if (!listEl) return;

  if (!snap) {
    listEl.innerHTML = `<div class="kernel-empty-state">请先创建或导入一位角色，再查看当前地点的可交互事物。</div>`;
    if (countEl) countEl.textContent = "0 项事物";
    if (placeMetaEl) placeMetaEl.textContent = "";
    if (evolveBtn) evolveBtn.disabled = true;
    if (evolveInput) evolveInput.disabled = true;
    return;
  }

  const isSleeping = snap.presence?.posture === "sleeping";
  if (evolveBtn) evolveBtn.disabled = isSleeping;
  if (evolveInput) evolveInput.disabled = isSleeping;

  const loc = snap.opportunity.currentLocation;
  if (placeMetaEl) {
    placeMetaEl.textContent = `${loc.name} · ${placeDescription(loc)}`;
  }

  const objects = Array.isArray(snap.objects) ? snap.objects : [];
  if (countEl) {
    countEl.textContent = `${objects.length} 项事物`;
  }

  if (objects.length === 0) {
    listEl.innerHTML = `<div class="kernel-empty-state">当前地点暂无可交互事物（可在下方「世界管理 → 全局世界管理」输入对角落的布置或演变想法）。</div>`;
    return;
  }

  listEl.innerHTML = objects
    .map(
      (obj) => `
      <div class="kernel-object-item" data-object-id="${esc(obj.objectId)}">
        <div>
          <div class="kernel-object-top">
            <span class="kernel-object-name">${esc(obj.name)}</span>
            <span class="kernel-object-count">互动 ${obj.interactionCount} 次</span>
          </div>
          <div class="kernel-object-desc">${esc(obj.description)}</div>
          <div class="kernel-object-state">状态：${esc(obj.stateText)}</div>
        </div>
        <div class="kernel-object-actions">
          <input
            type="text"
            class="field-input field-input-sm kernel-object-note"
            data-object-note="${esc(obj.objectId)}"
            aria-label="${esc(obj.name)} 互动附言"
            maxlength="120"
            placeholder="${isSleeping ? "入睡期间暂不可互动" : "附言（可选，直接点互动使用默认）"}"
            ${isSleeping ? "disabled" : ""}
          />
          <button
            class="btn btn-secondary btn-sm"
            type="button"
            data-object-interact="${esc(obj.objectId)}"
            ${isSleeping ? `disabled title="${esc(currentPersonaDisplayName())} 入睡期间不可操作角色"` : ""}
          >互动</button>
        </div>
      </div>`,
    )
    .join("");

  listEl.querySelectorAll<HTMLInputElement>("[data-object-note]").forEach((input) => {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        if (e.isComposing || e.keyCode === 229) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        const objectId = input.getAttribute("data-object-note") || "";
        const btn = listEl.querySelector<HTMLButtonElement>(
          `[data-object-interact="${CSS.escape(objectId)}"]`,
        );
        btn?.click();
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>("[data-object-interact]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const objectId = btn.getAttribute("data-object-interact") || "";
      if (!objectId) return;
      const noteInput = listEl.querySelector<HTMLInputElement>(
        `[data-object-note="${CSS.escape(objectId)}"]`,
      );
      const note = noteInput?.value.trim() || undefined;
      btn.disabled = true;
      const prevLabel = btn.textContent;
      btn.textContent = "互动中...";
      try {
        const accepted = await submitKernelIntent(`interact:${objectId}`, undefined, note);
        if (accepted && noteInput) {
          noteInput.value = "";
        }
      } finally {
        btn.disabled = false;
        btn.textContent = prevLabel || "互动";
      }
    });
  });
}

function renderSnapshot(snap: KernelSnapshotPayload["snapshot"]): void {
  if (snap) snap = { ...snap, objects: visibleFixtures(snap) };
  latestSnapshot = snap;
  worldStage.setSnapshot(snap);
  renderWorldEnvMeta(snap);
  renderResidentsBar(snap);
  renderWorldViewPanels(snap);
  renderPersonaAdminHeader(snap);
  const cards = document.getElementById("kernel-presence-cards");
  const tokenEl = document.getElementById("kernel-fact-token");
  const transEl = document.getElementById("kernel-transitions");
  const goalsEl = document.getElementById("kernel-goals-list");
  const epsEl = document.getElementById("kernel-episodes-list");
  const evtsEl = document.getElementById("kernel-events-list");
  const guardEl = document.getElementById("kernel-guard-summary");

  if (!cards || !tokenEl || !transEl || !goalsEl || !epsEl || !evtsEl || !guardEl) {
    return;
  }

  renderObjects(snap);
  const objPlaceSel = document.getElementById("select-new-object-place") as HTMLSelectElement | null;
  if (objPlaceSel && snap?.places) {
    const prevVal = objPlaceSel.value;
    objPlaceSel.innerHTML = snap.places
      .filter((pl) => !pl.isPrivate)
      .map((pl) => `<option value="${esc(pl.placeId)}">${esc(pl.name)} (${esc(pl.placeId)})</option>`)
      .join("");
    if (prevVal && Array.from(objPlaceSel.options).some((o) => o.value === prevVal)) {
      objPlaceSel.value = prevVal;
    }
  }

  if (!snap) {
    cards.innerHTML = `<div class="kernel-stat"><div class="kernel-stat-label">状态</div><div class="kernel-stat-val">请先创建或导入一位角色</div></div>`;
    tokenEl.textContent = "factToken: -";
    transEl.innerHTML = "";
    goalsEl.innerHTML = "";
    epsEl.innerHTML = "";
    evtsEl.innerHTML = "";
    guardEl.textContent = "";
    return;
  }

  const p = snap.presence;
  const loc = snap.opportunity.currentLocation;
  const baseCardsHtml = [
    ["当前位置", `${esc(loc.name)} (${esc(loc.placeId)})`],
    ["状态 / 姿态", `${p.enabled ? "已启用" : "已禁用(保护)"} · ${esc(p.posture)}`],
    ["Authority / Gen", `epoch=${p.authorityEpoch} · gen=${p.runtimeGeneration}`],
    ["位置说明", esc(placeDescription(loc))],
  ]
    .map(
      ([label, val]) =>
        `<div class="kernel-stat"><div class="kernel-stat-label">${label}</div><div class="kernel-stat-val">${val}</div></div>`,
    )
    .join("");
  cards.innerHTML = baseCardsHtml + renderNeedsCardHtml(snap.needs) + renderSocialSummaryCardHtml(snap.socialContext, snap);

  tokenEl.textContent = `factToken: ${p.factToken}`;

  const isSleeping = p.posture === "sleeping";
  const autoCycleBtn = document.getElementById("btn-kernel-auto-cycle") as HTMLButtonElement | null;
  const proactiveBtn = document.getElementById("btn-kernel-proactive-qq") as HTMLButtonElement | null;
  const chatSendBtn = document.getElementById("btn-use-send") as HTMLButtonElement | null;
  const chatInput = document.getElementById("use-chat-input") as HTMLTextAreaElement | null;
  if (autoCycleBtn) autoCycleBtn.disabled = isSleeping;
  if (proactiveBtn) proactiveBtn.disabled = isSleeping;
  const lifeStepBtn = document.getElementById("btn-trigger-life-step") as HTMLButtonElement | null;
  if (lifeStepBtn) lifeStepBtn.disabled = isSleeping;
  const genPlanBtn = document.getElementById("btn-generate-daily-plan") as HTMLButtonElement | null;
  if (genPlanBtn) genPlanBtn.disabled = isSleeping;
  if (chatSendBtn) chatSendBtn.disabled = isSleeping;
  if (chatInput) {
    chatInput.disabled = isSleeping;
    chatInput.placeholder = isSleeping
      ? `${currentPersonaDisplayName()} 正在安睡中（入睡期间不可操作角色）...`
      : "输入消息... (Enter 发送，Shift+Enter 换行)";
  }

  const directTransitions = snap.opportunity.allowedTransitions.filter(
    (t) => ["move", "activity", "rest", "no_action"].includes(t.kind) && t.actionId !== "action:read_book",
  );
  transEl.innerHTML = isSleeping
    ? `<span class="meta-label">🌙 角色正在安睡整理记忆中，入睡期间暂不可操作角色。</span>`
    : directTransitions
        .map(
          (t) =>
            `<button class="btn btn-secondary btn-sm" type="button" data-kernel-action="${esc(t.actionId)}" data-kernel-target="${esc(t.targetLocationId || "")}">${esc(t.label)}</button>`,
        )
        .join("");

  transEl.querySelectorAll<HTMLButtonElement>("[data-kernel-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const actionId = btn.getAttribute("data-kernel-action") || "";
      const targetLocationId = btn.getAttribute("data-kernel-target") || undefined;
      void submitKernelIntent(actionId, targetLocationId);
    });
  });

  goalsEl.innerHTML = snap.goals.length
    ? snap.goals
        .map(
          (g) => `
      <div class="kernel-row">
        <div>
          <strong>${esc(g.title)}</strong>
          <span class="meta-label"> [${esc(g.status)} · ${g.progressCount}/${g.targetCount}]</span>
        </div>
        <div class="kernel-actions-row">
          ${
            g.status === "active"
              ? `<button class="btn btn-ghost btn-sm" type="button" data-goal-status="paused" data-goal-id="${esc(g.goalId)}">暂停</button>`
              : g.status === "paused"
                ? `<button class="btn btn-ghost btn-sm" type="button" data-goal-status="active" data-goal-id="${esc(g.goalId)}">恢复</button>`
                : ""
          }
        </div>
      </div>`,
        )
        .join("")
    : `<div class="meta-label">暂无目标（目标进度仅随已提交事件推进）</div>`;

  goalsEl.querySelectorAll<HTMLButtonElement>("[data-goal-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const goalId = btn.getAttribute("data-goal-id") || "";
      const status = btn.getAttribute("data-goal-status") || "";
      void updateGoalStatus(goalId, status);
    });
  });

  epsEl.innerHTML = snap.episodes.length
    ? snap.episodes
        .map(
          (ep) =>
            `<div class="kernel-row"><div><strong>[${esc(ep.dayDate)}] ${esc(ep.title)}</strong><div class="meta-label">${esc(ep.summary)} · 覆盖 ${esc(ep.surfaces.join("/"))}</div></div></div>`,
        )
        .join("")
    : `<div class="meta-label">暂无共享经历</div>`;

  guardEl.textContent = `ExecutionGuard: total=${snap.guardSummary.totalRecords}, completed=${snap.guardSummary.completed}, delivery_unknown=${snap.guardSummary.deliveryUnknown}, needs_attention=${snap.guardSummary.needsAttentionActivities}`;

  evtsEl.innerHTML = snap.recentEvents.length
    ? snap.recentEvents
        .map(
          (ev) =>
            `<div class="kernel-row"><span>${esc(ev.summary)}</span><span class="meta-label">${esc(ev.factToken)}</span></div>`,
        )
        .join("")
    : `<div class="meta-label">暂无已提交事件</div>`;
}

async function loadDailyPlan(): Promise<void> {
  if (!state.currentId) return;
  const listEl = document.getElementById("kernel-daily-plan-list");
  const metaEl = document.getElementById("kernel-daily-plan-meta");
  if (!listEl) return;
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      dayDate?: string;
      plan?: {
        source?: string;
        model?: string;
        items?: Array<{
          itemId: string;
          timeLabel: string;
          placeId: string;
          actionId: string;
          note: string;
          status: string;
          rejectReason?: string;
        }>;
      } | null;
    }>(`/kernel/daily-plan?id=${encodeURIComponent(state.currentId)}`);
    renderDailyPlan(res.plan || null);
  } catch {
    if (metaEl) metaEl.textContent = "加载失败";
  }
}

function renderDailyPlan(plan: {
  source?: string;
  model?: string;
  items?: Array<{
    itemId: string;
    timeLabel: string;
    placeId: string;
    actionId: string;
    note: string;
    status: string;
    rejectReason?: string;
  }>;
} | null): void {
  const listEl = document.getElementById("kernel-daily-plan-list");
  const metaEl = document.getElementById("kernel-daily-plan-meta");
  if (!listEl) return;
  if (!plan || !Array.isArray(plan.items) || plan.items.length === 0) {
    if (metaEl) metaEl.textContent = "今日尚未规划";
    listEl.innerHTML = `<div class="meta-label">今天还没有日程，点击「生成 / 重排今日日程」或等待晨间唤醒后自动规划。</div>`;
    return;
  }
  const doneCnt = plan.items.filter((i) => i.status === "completed").length;
  const validCnt = plan.items.filter((i) => i.status !== "rejected").length;
  if (metaEl) {
    metaEl.textContent = `${plan.source === "llm" ? "大模型规划" : "兜底日程"} · ${doneCnt}/${validCnt} 完成`;
  }
  listEl.innerHTML = plan.items
    .map((it) => {
      const badge =
        it.status === "completed"
          ? "✅ 已完成"
          : it.status === "rejected"
            ? `⛔ 内核驳回(${it.rejectReason || "无效"})`
            : "🕒 待执行";
      return `<div class="kernel-row" style="padding:6px 10px;">
        <div><strong>[${esc(it.timeLabel)}]</strong> <span>${esc(it.note)}</span> <span class="meta-label">@ ${esc(it.placeId)}</span></div>
        <span class="meta-label">${esc(badge)}</span>
      </div>`;
    })
    .join("");
}

async function loadLifeRhythm(): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      enabled: boolean;
      minIntervalMinutes?: number;
      maxIntervalMinutes?: number;
      nextLifeStepAtMs?: number | null;
    }>(`/kernel/life-rhythm?id=${encodeURIComponent(state.currentId)}`);
    lifeEngineEnabled = Boolean(res.enabled);
    const pill = document.getElementById("kernel-life-rhythm-status");
    const toggleBtn = document.getElementById("btn-toggle-life-engine") as HTMLButtonElement | null;
    if (pill) {
      pill.textContent = lifeEngineEnabled ? "事件驱动运行中（无事件 0 模型调用）" : "已暂停";
      pill.classList.toggle("is-ok", lifeEngineEnabled);
      pill.classList.toggle("is-warn", !lifeEngineEnabled);
    }
    if (toggleBtn) {
      toggleBtn.textContent = lifeEngineEnabled ? "暂停引擎" : "开启引擎";
      toggleBtn.dataset.enabled = lifeEngineEnabled ? "true" : "false";
    }
  } catch {
    // non-fatal
  }
}

async function loadSleepSchedule(): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      posture?: string;
      hasExplicitOverride?: boolean;
      autonomousSleep?: boolean;
      needs?: KernelNeeds | null;
    }>(`/kernel/sleep-schedule?id=${encodeURIComponent(state.currentId)}`);
    const pillEl = document.getElementById("kernel-sleep-status");
    const clearBtn = document.getElementById("btn-clear-sleep-override") as HTMLButtonElement | null;
    const hasOverride = res.hasExplicitOverride === true;
    if (clearBtn) {
      clearBtn.style.display = hasOverride ? "" : "none";
    }
    if (pillEl) {
      pillEl.classList.toggle("is-warn", hasOverride);
      pillEl.classList.toggle("is-ok", !hasOverride);
      if (hasOverride) {
        pillEl.textContent = "存在固定作息覆盖";
      } else if (res.posture === "sleeping") {
        pillEl.textContent = "自主作息中（安睡中）";
      } else {
        const fatigue = typeof res.needs?.fatigue === "number" ? clampMetric(res.needs.fatigue) : null;
        const energyLabel =
          fatigue === null
            ? "状态平稳"
            : fatigue >= 75
              ? "有些困倦"
              : fatigue >= 45
                ? "略感疲乏"
                : "精力充沛";
        pillEl.textContent = `自主作息中（清醒 · ${energyLabel}）`;
      }
    }
  } catch {
    // non-fatal
  }
}


function formatClockHHMM(ms: number | null | undefined, fallbackMinute?: number): string {
  if (typeof ms === "number" && Number.isFinite(ms) && ms > 0) {
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      return `${hh}:${mm}`;
    }
  }
  return fmtMinutesToHHMM(fallbackMinute ?? 20 * 60 + 30);
}

function getJournalStatusMeta(entry: DailyJournalEntry | null): {
  pillText: string;
  toneClass: "" | "is-ok" | "is-warn" | "is-err";
  cardBadge: string;
} {
  if (!entry) {
    return { pillText: "待规划（20:00 后）", toneClass: "", cardBadge: "待规划" };
  }
  const timeStr = fmtMinutesToHHMM(entry.scheduledMinute);
  switch (entry.status) {
    case "delivered": {
      const sentAt = formatClockHHMM(entry.deliveredAtMs, entry.scheduledMinute);
      return {
        pillText: `今日已发送 · ${sentAt}`,
        toneClass: "is-ok",
        cardBadge: `已发送 · ${sentAt}`,
      };
    }
    case "generating":
      return { pillText: "生成中...", toneClass: "is-warn", cardBadge: "生成中..." };
    case "skipped":
      return { pillText: "已跳过", toneClass: "is-warn", cardBadge: "已跳过" };
    case "failed":
      return { pillText: "分享失败", toneClass: "is-err", cardBadge: "分享失败" };
    case "planned":
    default:
      return {
        pillText: `今晚 ${timeStr} 自动分享`,
        toneClass: "",
        cardBadge: `今晚 ${timeStr} 计划`,
      };
  }
}

function syncDailyJournalActionButtons(): void {
  const triggerBtn = document.getElementById("btn-trigger-daily-journal") as HTMLButtonElement | null;
  const saveTimeBtn = document.getElementById("btn-save-journal-time") as HTMLButtonElement | null;
  const timeInput = document.getElementById("input-journal-time") as HTMLInputElement | null;
  const hasPersona = Boolean(state.currentId);
  const todayStatus =
    dailyJournalData && dailyJournalData.personaId === state.currentId
      ? dailyJournalData.todayJournal?.status
      : undefined;

  const isScheduleBusy =
    dailyJournalSchedulePersonaId !== null && dailyJournalSchedulePersonaId === state.currentId;
  const isTriggerBusy =
    dailyJournalTriggerPersonaId !== null && dailyJournalTriggerPersonaId === state.currentId;

  if (saveTimeBtn) {
    saveTimeBtn.disabled = !hasPersona || isScheduleBusy;
  }
  if (timeInput) {
    timeInput.disabled = !hasPersona || isScheduleBusy;
  }
  if (triggerBtn) {
    if (!hasPersona) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "立即生成并分享到 QQ";
      triggerBtn.title = "请先创建或选择一位角色";
    } else if (isTriggerBusy) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "生成并发送中...";
      triggerBtn.title = "正在选取今日经历并生成手账配图...";
    } else if (todayStatus === "delivered") {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "今日手账已分享到 QQ";
      triggerBtn.title = "每日一次手账分享已完成，明天 20:00 后会再为你准备新的一张";
    } else if (todayStatus === "generating") {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "手账生成中...";
      triggerBtn.title = "正在后台生成手账配图...";
    } else {
      triggerBtn.disabled = false;
      triggerBtn.textContent = "立即生成并分享到 QQ";
      triggerBtn.title = "立即选取今天最有意义的经历生成 AI 配图并发送到 QQ";
    }
  }
}

function renderDailyJournal(
  data: DailyJournalPayload | null,
  mode: "ready" | "loading" | "empty" | "error" = "ready",
  errorMsg?: string,
): void {
  const metaEl = document.getElementById("kernel-daily-journal-meta");
  const listEl = document.getElementById("kernel-daily-journal-list");
  const hintEl = document.getElementById("kernel-daily-journal-budget-hint");
  const timeInput = document.getElementById("input-journal-time") as HTMLInputElement | null;

  syncDailyJournalActionButtons();

  if (!listEl) return;

  if (mode === "empty" || (!data && mode === "ready")) {
    if (metaEl) {
      metaEl.classList.remove("is-ok", "is-warn", "is-err");
      metaEl.textContent = "未选择角色";
    }
    if (hintEl) hintEl.textContent = "";
    listEl.innerHTML = `<div class="kernel-empty-state">请先创建或选择一位角色以查看每日配图手账。</div>`;
    return;
  }

  if (mode === "loading") {
    if (metaEl) {
      metaEl.classList.remove("is-ok", "is-warn", "is-err");
      metaEl.textContent = "加载中...";
    }
    if (hintEl) hintEl.textContent = "";
    listEl.innerHTML = `<div class="kernel-empty-state">正在读取每日手账与配图记录...</div>`;
    return;
  }

  if (mode === "error") {
    if (metaEl) {
      metaEl.classList.remove("is-ok", "is-warn");
      metaEl.classList.add("is-err");
      metaEl.textContent = "加载失败";
    }
    if (hintEl) hintEl.textContent = "";
    listEl.innerHTML = `<div class="kernel-empty-state is-error">加载每日手账失败：${escapeHtml(errorMsg || "未知错误")}</div>`;
    return;
  }

  if (!data) return;

  const statusMeta = getJournalStatusMeta(data.todayJournal);
  if (metaEl) {
    metaEl.classList.remove("is-ok", "is-warn", "is-err");
    if (statusMeta.toneClass) metaEl.classList.add(statusMeta.toneClass);
    metaEl.textContent = statusMeta.pillText;
  }

  if (timeInput && document.activeElement !== timeInput) {
    timeInput.value = data.todayJournal
      ? fmtMinutesToHHMM(data.todayJournal.scheduledMinute)
      : "20:30";
  }

  if (hintEl) {
    const s = data.imageGenSummary;
    if (s) {
      const enabledText = s.enabled ? "" : "（生图预算总开关未开启） · ";
      hintEl.textContent = `${enabledText}生图预算：今日已用 ${fmtUsd(s.todayUsd)} (${fmtRmbApprox(s.todayUsd)}) / 日上限 ${fmtUsd(s.dailyCapUsd)} · 今日配图 ${s.countToday}/${s.maxPerDay} 张`;
    } else {
      hintEl.textContent = "";
    }
  }

  const entries: DailyJournalEntry[] = Array.isArray(data.journals) ? [...data.journals] : [];
  const hasTodayInList = entries.some((j) => j.dayDate === data.todayDate);
  if (!hasTodayInList) {
    if (data.todayJournal) {
      entries.unshift(data.todayJournal);
    } else if (data.todayDate) {
      entries.unshift({
        personaId: data.personaId,
        dayDate: data.todayDate,
        scheduledMinute: 20 * 60 + 30,
        status: "planned",
        title: "今日手账 · 待晚间绘制",
        storyText: "20:00 后角色会自主挑一个安静的时刻，选取今天最有意义的一件事生成配图手账并发送到 QQ。",
      });
    }
  }

  if (entries.length === 0) {
    listEl.innerHTML = `<div class="kernel-empty-state">暂时还没有手账记录，今晚 20:00 后会自动为你准备第一张手账。</div>`;
    return;
  }

  const placeholderSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.2"/><path d="M7.5 5l1.2-2h6.6l1.2 2"/></svg>`;

  listEl.innerHTML = entries
    .map((entry) => {
      const isToday = entry.dayDate === data.todayDate;
      const entryMeta = getJournalStatusMeta(entry);
      const hasImage = Boolean(entry.imageFile);
      const timeStr = fmtMinutesToHHMM(entry.scheduledMinute);
      const imgUrl = hasImage
        ? apiUrl(
            `kernel/journal/image?personaId=${encodeURIComponent(data.personaId)}&file=${encodeURIComponent(entry.imageFile || "")}`,
          )
        : "";
      const titleText =
        entry.title ||
        (entry.status === "delivered"
          ? "今日手账"
          : entry.status === "generating"
            ? "手账绘制中..."
            : entry.status === "skipped"
              ? "今日手账已跳过"
              : entry.status === "failed"
                ? "今日手账未完成"
                : "今晚的手账约定");
      const storyText =
        entry.storyText ||
        (entry.status === "skipped"
          ? `因条件或预算限制已跳过（${entry.reason || "skipped"}）。`
          : entry.status === "failed"
            ? `生成或发送失败（${entry.reason || "failed"}）。`
            : entry.status === "generating"
              ? "正在回想今天最值得纪念的瞬间并绘制配图..."
              : `预定今晚 ${timeStr} 自动选取今日经历生成配图并发送至 QQ。`);
      const costVal = Number(entry.costUsd || 0);
      const costBadge =
        costVal > 0
          ? `<span class="kernel-journal-cost-tag" title="归入 image_gen_journal 预算">${escapeHtml(fmtUsd(costVal))} · ${escapeHtml(fmtRmbApprox(costVal))}</span>`
          : "";
      const toneTagClass =
        entryMeta.toneClass === "is-ok"
          ? "is-ok"
          : entryMeta.toneClass === "is-warn" || entryMeta.toneClass === "is-err"
            ? "is-warn"
            : "";
      const channelLabel = entry.channelId
        ? entry.channelId.startsWith("qqbot")
          ? "QQ 私聊"
          : entry.channelId
        : "晚间自动分享";
      const placeholderCaption =
        entry.status === "generating"
          ? "正在绘制手账插画..."
          : entry.status === "skipped"
            ? `已跳过：${entry.reason || "预算或开关限制"}`
            : entry.status === "failed"
              ? `生成失败：${entry.reason || "请稍后重试"}`
              : `今晚 ${timeStr} 自动绘制配图`;

      return `<article class="kernel-journal-card${hasImage ? "" : " is-placeholder"}">
        <div class="kernel-journal-photo-wrap">
          ${
            hasImage
              ? `<img class="kernel-journal-photo" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(`${entry.dayDate} ${titleText}`)}" loading="lazy">`
              : `<div class="kernel-journal-photo-placeholder">${placeholderSvg}<span>${escapeHtml(placeholderCaption)}</span></div>`
          }
        </div>
        <div class="kernel-journal-card-body">
          <div class="kernel-journal-card-head">
            <span class="kernel-journal-date">${escapeHtml(entry.dayDate)}${isToday ? " · 今天" : ""}</span>
            <div class="kernel-journal-badges">
              ${costBadge}
              <span class="kernel-mini-tag ${toneTagClass}">${escapeHtml(entryMeta.cardBadge)}</span>
            </div>
          </div>
          <div class="kernel-journal-title">${escapeHtml(titleText)}</div>
          <p class="kernel-journal-story">${escapeHtml(storyText)}</p>
          <div class="kernel-journal-foot">
            <span>${escapeHtml(channelLabel)}</span>
            <span>${escapeHtml(entry.deliveredAtMs ? `发送于 ${formatClockHHMM(entry.deliveredAtMs, entry.scheduledMinute)}` : `计划 ${timeStr}`)}</span>
          </div>
        </div>
      </article>`;
    })
    .join("");

  listEl.querySelectorAll<HTMLImageElement>("img.kernel-journal-photo").forEach((img) => {
    img.addEventListener("error", () => {
      const wrap = img.parentElement;
      if (!wrap) return;
      wrap.innerHTML = `<div class="kernel-journal-photo-placeholder">${placeholderSvg}<span>配图暂时无法加载</span></div>`;
    });
  });
}

export async function loadDailyJournal(targetPersonaId = state.currentId): Promise<void> {
  if (!targetPersonaId || (state.currentId && targetPersonaId !== state.currentId)) {
    return;
  }
  if (dailyJournalAbortController) {
    dailyJournalAbortController.abort();
    dailyJournalAbortController = null;
  }
  const reqSeq = ++dailyJournalRequestSeq;

  const controller = new AbortController();
  dailyJournalAbortController = controller;
  if (!dailyJournalData || dailyJournalData.personaId !== targetPersonaId) {
    renderDailyJournal(null, "loading");
  }

  try {
    const res = await fetch(
      apiUrl(`kernel/daily-journal?personaId=${encodeURIComponent(targetPersonaId)}&limit=14`),
      { signal: controller.signal },
    );
    const data = (await res.json().catch(() => ({}))) as DailyJournalPayload & { error?: string };
    if (reqSeq !== dailyJournalRequestSeq || state.currentId !== targetPersonaId) return;
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    dailyJournalData = data;
    renderDailyJournal(data, "ready");
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return;
    if (reqSeq !== dailyJournalRequestSeq || state.currentId !== targetPersonaId) return;
    renderDailyJournal(null, "error", toErrorMessage(err));
  } finally {
    if (dailyJournalAbortController === controller) {
      dailyJournalAbortController = null;
    }
  }
}

export async function saveDailyJournalSchedule(): Promise<void> {
  const pid = state.currentId;
  if (!pid) {
    showError("请先创建或选择一位角色");
    return;
  }
  if (dailyJournalSchedulePersonaId === pid) return;
  const timeInput = document.getElementById("input-journal-time") as HTMLInputElement | null;
  const timeVal = timeInput?.value.trim() || "";
  const m = /^(\d{1,2}):(\d{2})$/.exec(timeVal);
  if (!m) {
    showError("请选择有效的晚间时间（HH:MM）");
    return;
  }
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || hh * 60 + mm < 20 * 60) {
    showError("每日手账晚间分享时间需设定在 20:00 及以后");
    return;
  }
  const normalizedTime = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;

  dailyJournalSchedulePersonaId = pid;
  syncDailyJournalActionButtons();
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      personaId?: string;
      journal?: DailyJournalEntry;
      timeLabel?: string;
    }>("/kernel/daily-journal/schedule", {
      method: "POST",
      body: JSON.stringify({ personaId: pid, time: normalizedTime }),
    });
    if (state.currentId !== pid) return;
    showToast(`已设定今日手账晚间分享时间：${res.timeLabel || normalizedTime}`);
    await loadDailyJournal(pid);
  } catch (err) {
    if (state.currentId !== pid) return;
    showError(`设定分享时间失败：${toErrorMessage(err)}`);
  } finally {
    if (dailyJournalSchedulePersonaId === pid) {
      dailyJournalSchedulePersonaId = null;
    }
    if (state.currentId === pid) {
      syncDailyJournalActionButtons();
    }
  }
}

async function updateKernelTopology(patch: TopologyUpdatePatch): Promise<void> {
  const pid = state.currentId;
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      places?: KernelSnapshot["places"];
      minimapLayout?: Record<string, [number, number]>;
      snapshot?: KernelSnapshot | null;
    }>("/kernel/topology", {
      method: "POST",
      body: JSON.stringify({
        ...(pid ? { personaId: pid } : {}),
        ...patch,
      }),
    });
    if (pid === state.currentId) await loadKernelSnapshot(true);
    if (patch.resetLayout) {
      showToast("已重置小地图节点布局");
    } else if (patch.connect) {
      showToast("已建立地点双向连接");
    } else if (patch.disconnect) {
      showToast("已断开地点连接");
    }
  } catch (err) {
    showError(`更新世界拓扑失败：${toErrorMessage(err)}`);
    throw err;
  }
}

function formatDailyJournalFailureReason(reason?: string, error?: string, status?: string): string {
  const code = (reason || error || "").trim();
  if (!code) {
    return `未能生成并分享今日手账（${status || "未知原因"}）`;
  }
  if (code === "NO_QQBOT_C2C_CHANNEL") {
    return "未能分享到 QQ：尚未发现可用的 QQ 私聊渠道，请先在「World」绑定 QQ 机器人并向角色发送一条私聊消息后再试";
  }
  if (code === "QUIET_HOURS_ACTIVE") {
    return "当前处于夜间静默时段，手账自动分享已暂停";
  }
  if (code === "actor_disabled" || code === "ACTOR_DISABLED_FAIL_CLOSED") {
    return "当前角色已停用（保护锁定中），请先启用角色后再试";
  }
  if (code === "ACTOR_SLEEPING_LOCKED") {
    return "角色正在安睡中，醒来后再生成今日手账";
  }
  if (code === "kill_switch_blocked") {
    return "「主动外发总闸」「QQ 主动私聊」或「AI 生图总闸」已关闭，请先开启对应开关";
  }
  if (code === "CATEGORY_DISABLED") {
    return "「日常分享」主动偏好已关闭或处于暂停状态";
  }
  if (code === "BEFORE_20_00") {
    return "尚未到达晚间 20:00 分享时段";
  }
  if (code === "already_delivered_today" || code === "already_claimed") {
    return "今日手账已生成或正在分享中";
  }
  if (code === "image_gen_disabled") {
    return "AI 生图功能未开启，请在「预算管理」启用生图后再试";
  }
  if (code.startsWith("image_gen_count_cap_reached")) {
    const detail = code.split(":")[1];
    return detail
      ? `今日 AI 生图次数已达上限（${detail}），无法继续生成手账配图`
      : "今日 AI 生图次数已达上限，无法继续生成手账配图";
  }
  if (code.startsWith("image_gen_daily_cap_reached")) {
    return "今日 AI 生图预算已达上限，无法继续生成手账配图";
  }
  if (code.startsWith("image_gen_monthly_cap_reached")) {
    return "本月 AI 生图预算已达上限，无法继续生成手账配图";
  }
  if (code.startsWith("task_budget_blocked")) {
    const detail = code.split(":").slice(1).join(":");
    return detail
      ? `今日手账/自主任务预算配额不足（${detail}），请稍后或调整预算后再试`
      : "今日手账/自主任务预算配额已达上限，暂时无法触发";
  }
  if (code.startsWith("execution_guard_blocked")) {
    return "手账任务并发保护拦截中，请稍后再试";
  }
  if (code === "persona_dir_not_found") {
    return "未找到当前角色档案目录，请重新选择角色后再试";
  }
  if (code === "image_exceeds_qq_limit") {
    return "生成的手账配图体积超出 QQ 发送限制";
  }
  if (code.startsWith("t2i_error")) {
    return "手账配图生成服务调用失败，请检查生图模型配置与额度";
  }
  if (code.startsWith("image_postprocess_error")) {
    return "手账配图后处理失败，请稍后重试";
  }
  return `未能完成手账分享：${code}`;
}

export async function triggerDailyJournalNow(): Promise<void> {
  const pid = state.currentId;
  if (!pid) {
    showError("请先创建或选择一位角色");
    return;
  }
  if (dailyJournalTriggerPersonaId === pid) return;
  if (dailyJournalData?.personaId === pid && dailyJournalData.todayJournal?.status === "delivered") {
    showToast("今日手账已经分享到 QQ 了");
    syncDailyJournalActionButtons();
    return;
  }

  dailyJournalTriggerPersonaId = pid;
  syncDailyJournalActionButtons();
  try {
    const rawRes = await fetch(apiUrl("/kernel/daily-journal/trigger"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personaId: pid,
        force: true,
        projectId: CURRENT_PROJECT_ID,
      }),
    });
    const res = (await rawRes.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: string;
      reason?: string;
      error?: string;
      journal?: DailyJournalEntry | null;
    };
    if (state.currentId !== pid) return;
    if (rawRes.ok && (res.ok === true || res.status === "delivered")) {
      showToast("今日配图手账已生成并分享到 QQ");
    } else if (res.status === "abstained" && res.reason === "already_delivered_today") {
      showToast("今日手账已经分享到 QQ 了");
    } else {
      showError(
        formatDailyJournalFailureReason(
          res.reason,
          typeof res.error === "string" ? res.error : (!rawRes.ok ? `HTTP ${rawRes.status}` : undefined),
          res.status,
        ),
      );
    }
    await Promise.all([loadDailyJournal(pid), loadBudgetSummary({ silent: true })]);
  } catch (err) {
    if (state.currentId !== pid) return;
    showError(`触发每日手账失败：${toErrorMessage(err)}`);
    await Promise.all([loadDailyJournal(pid), loadBudgetSummary({ silent: true })]);
  } finally {
    if (dailyJournalTriggerPersonaId === pid) {
      dailyJournalTriggerPersonaId = null;
    }
    if (state.currentId === pid) {
      syncDailyJournalActionButtons();
    }
  }
}

function jumpToOverworldCatalog(slotId?: string): void {
  if (state.step !== "kernel") {
    switchStep("kernel");
  }
  const globalAdminWrap = document.getElementById("world-admin-global") as HTMLDetailsElement | null;
  if (globalAdminWrap) globalAdminWrap.open = true;
  const wrap = document.getElementById("kernel-builder-wrap") as HTMLDetailsElement | null;
  if (wrap) wrap.open = true;
  const target = slotId
    ? document.querySelector<HTMLElement>(`[data-catalog-slot-id="${CSS.escape(slotId)}"]`)
    : document.getElementById("kernel-overworld-catalog-wrap");
  if (target) {
    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
    target.classList.add("is-highlighted");
    setTimeout(() => target.classList.remove("is-highlighted"), 1400);
    const inputEl = target.querySelector<HTMLInputElement>("input[type=\"text\"]");
    if (inputEl) inputEl.focus();
  }
}

async function expandWorldSlot(input: {
  slotId: string;
  mode: "preset" | "custom";
  name?: string;
  kind?: string;
  description?: string;
}): Promise<void> {
  if (!state.currentId) {
    showError("请先创建或选择一位角色");
    return;
  }
  const statusEl = document.getElementById("kernel-builder-status");
  if (statusEl) {
    statusEl.textContent = input.mode === "preset"
      ? "正在解锁预置地点..."
      : "正在建造新地点并按区域画风生成贴图...";
  }
  expandingCatalogSlotId = input.slotId;
  renderOverworldCatalog();
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      mapId?: string;
      place?: { placeId: string; name: string };
      assetGen?: { generated?: boolean; skippedReason?: string };
      overworld?: OverworldPayload["overworld"];
      snapshot?: KernelSnapshotPayload["snapshot"];
    }>("/kernel/places/expand", {
      method: "POST",
      body: JSON.stringify({
        personaId: state.currentId,
        slotId: input.slotId,
        mode: input.mode,
        ...(input.name ? { name: input.name } : {}),
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.description ? { description: input.description } : {}),
      }),
    });
    if (res.overworld && latestOverworld) {
      latestOverworld = { ...latestOverworld, overworld: res.overworld };
      worldStage.setOverworldData(latestOverworld);
    }
    worldStage.invalidateMapCache();
    await Promise.all([loadKernelSnapshot(), loadBudgetSummary({ silent: true })]);
    if (res.mapId) {
      worldStage.selectMap(res.mapId, true, res.place?.placeId);
    }
    const placeName = res.place?.name || input.name || input.slotId;
    const msg =
      input.mode === "preset"
        ? `已解锁地点「${placeName}」（0 生图消耗）`
        : res.assetGen?.generated
          ? `已建造「${placeName}」并按区域画风生成贴图`
          : `已建造「${placeName}」（未生图：${res.assetGen?.skippedReason || "skipped"}）`;
    if (statusEl) statusEl.textContent = msg;
    showToast(msg);
  } catch (err) {
    const msg = toErrorMessage(err);
    if (statusEl) statusEl.textContent = `扩建失败：${msg}`;
    showError(`地点解锁/扩建失败：${msg}`);
    throw err;
  } finally {
    expandingCatalogSlotId = null;
    renderOverworldCatalog();
  }
}

function renderOverworldCatalog(): void {
  const affinitiesEl = document.getElementById("kernel-region-affinities");
  const listEl = document.getElementById("kernel-slot-catalog-list");
  if (!affinitiesEl || !listEl) return;

  const regions: WorldRegionSummary[] =
    latestPlacesCatalog?.regions ||
    latestOverworld?.overworld?.regions ||
    latestSnapshot?.regions ||
    [];
  const slots: WorldSlotItem[] =
    latestPlacesCatalog?.slots ||
    latestOverworld?.overworld?.slots ||
    latestSnapshot?.slots ||
    [];
  const presetCatalog: PresetPlaceCatalogItem[] =
    latestPlacesCatalog?.presetCatalog ||
    latestOverworld?.overworld?.presetCatalog ||
    [];
  const progressList: ExplorationProgressItem[] =
    latestPlacesCatalog?.explorationProgress ||
    latestOverworld?.overworld?.explorationProgress ||
    latestSnapshot?.explorationProgress ||
    [];
  const affinities: Record<string, number> =
    latestPlacesCatalog?.regionAffinities ||
    latestOverworld?.overworld?.regionAffinities ||
    latestSnapshot?.regionAffinities ||
    {};

  const regionNameById = new Map(regions.map((r) => [r.regionId, r.name]));
  const presetByPlaceId = new Map(presetCatalog.map((item) => [item.placeId, item]));
  const progressByTarget = new Map(progressList.map((ep) => [ep.targetId, ep]));
  const residentById = new Map((latestOverworld?.residents || []).map((r) => [r.personaId, r]));
  const visiblePlaceById = new Map((latestSnapshot?.places || []).map((pl) => [pl.placeId, pl]));

  if (regions.length === 0) {
    affinitiesEl.innerHTML = `<span class="meta-label">区域契合度将在加载轻世界后显示</span>`;
  } else {
    affinitiesEl.innerHTML = regions
      .map((r) => {
        const score = affinities[r.regionId] ?? r.affinityScore ?? 0;
        const unlockedCount =
          r.places?.length ??
          (latestSnapshot?.places || []).filter((pl) => (pl.regionId || "town") === r.regionId && !pl.isPrivate).length;
        return `
          <div class="kernel-region-affinity-chip" title="${esc(r.description)}">
            <span class="kernel-region-affinity-name">${esc(r.name)}</span>
            <span class="kernel-region-affinity-score kernel-tabular">契合 ${score}</span>
            <span class="meta-label">${unlockedCount} 处</span>
          </div>`;
      })
      .join("");
  }

  if (slots.length === 0) {
    listEl.innerHTML = `<div class="kernel-empty-state">暂无大世界插槽数据，请先选择或创建角色后刷新快照。</div>`;
    return;
  }

  const presetSlots = slots.filter((s) => s.slotType === "preset");
  const expansionSlots = slots.filter((s) => s.slotType === "expansion");
  const townLots = slots.filter((s) => s.slotType === "town_lot");
  const orderedSlots = [...presetSlots, ...expansionSlots, ...townLots];

  listEl.innerHTML = orderedSlots
    .map((slot) => {
      const regName = regionNameById.get(slot.regionId) || slot.regionId;
      const isOccupied = slot.status === "occupied" && Boolean(slot.occupiedPlaceId);
      const isBusy = expandingCatalogSlotId === slot.slotId;

      if (slot.slotType === "preset") {
        const preset = slot.presetPlaceId ? presetByPlaceId.get(slot.presetPlaceId) : undefined;
        const prog = slot.presetPlaceId ? progressByTarget.get(slot.presetPlaceId) : undefined;
        const count = prog?.progressCount ?? 0;
        const target = prog?.targetCount ?? preset?.unlockRule?.targetCount ?? 3;
        const pct = Math.min(100, Math.round((count / Math.max(1, target)) * 100));
        const title = preset?.name || slot.label;
        const desc = isOccupied ? (preset?.description || slot.teaser) : slot.teaser;
        const enterPlaceId = slot.occupiedPlaceId || slot.presetPlaceId || "";
        const enterMapId = enterPlaceId;

        return `
          <div class="kernel-slot-card ${isOccupied ? "is-unlocked" : "is-locked"}" data-catalog-slot-id="${esc(slot.slotId)}">
            <div class="kernel-slot-card-head">
              <div>
                <div class="kernel-slot-card-title">${esc(title)}</div>
                <div class="kernel-slot-card-tags">
                  <span class="kernel-mini-tag">${esc(regName)}</span>
                  <span class="kernel-mini-tag ${isOccupied ? "is-ok" : "is-tier"}">${isOccupied ? "已解锁" : `待探索 ${count}/${target}`}</span>
                </div>
              </div>
            </div>
            <div class="kernel-slot-card-desc">${esc(desc)}</div>
            ${!isOccupied && preset?.unlockStoryHint ? `<div class="meta-label">线索：${esc(preset.unlockStoryHint)}</div>` : ""}
            ${
              !isOccupied
                ? `<div class="kernel-slot-progress-bar" aria-hidden="true"><div class="kernel-slot-progress-fill" style="width:${pct}%;"></div></div>`
                : ""
            }
            <div class="kernel-slot-card-actions">
              ${
                isOccupied
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-catalog-enter-place="${esc(enterPlaceId)}" data-catalog-enter-map="${esc(enterMapId)}">🚪 进入地点</button>`
                  : `<button type="button" class="btn btn-primary btn-sm" data-catalog-unlock-slot="${esc(slot.slotId)}" ${isBusy ? "disabled" : ""}>${isBusy ? "解锁中..." : "🔓 立即解锁"}</button>`
              }
            </div>
          </div>`;
      }

      if (slot.slotType === "expansion") {
        const occupiedPlace = slot.occupiedPlaceId ? visiblePlaceById.get(slot.occupiedPlaceId) : undefined;
        const enterPlaceId = slot.occupiedPlaceId || "";
        return `
          <div class="kernel-slot-card ${isOccupied ? "is-unlocked" : "is-expansion"}" data-catalog-slot-id="${esc(slot.slotId)}">
            <div class="kernel-slot-card-head">
              <div>
                <div class="kernel-slot-card-title">${isOccupied ? esc(occupiedPlace?.name || slot.label) : `+ ${esc(slot.label)}`}</div>
                <div class="kernel-slot-card-tags">
                  <span class="kernel-mini-tag">${esc(regName)}</span>
                  <span class="kernel-mini-tag ${isOccupied ? "is-ok" : ""}">${isOccupied ? "已扩建" : "空白扩建插槽"}</span>
                </div>
              </div>
            </div>
            <div class="kernel-slot-card-desc">${esc(isOccupied ? ((occupiedPlace && placeDescription(occupiedPlace)) || slot.teaser) : slot.teaser)}</div>
            ${
              isOccupied
                ? `<div class="kernel-slot-card-actions"><button type="button" class="btn btn-secondary btn-sm" data-catalog-enter-place="${esc(enterPlaceId)}" data-catalog-enter-map="${esc(enterPlaceId)}">🚪 进入地点</button></div>`
                : `<div class="kernel-slot-expand-form">
                    <input type="text" class="field-input field-input-sm" data-exp-name="${esc(slot.slotId)}" placeholder="新地点名称（如：林间木屋茶室）" aria-label="${esc(slot.label)} 新地点名称">
                    <select class="field-select-sm" data-exp-kind="${esc(slot.slotId)}" aria-label="${esc(slot.label)} 场景类型">
                      <option value="outdoor">户外场景</option>
                      <option value="room">室内场景</option>
                    </select>
                    <input type="text" class="field-input field-input-sm" data-exp-desc="${esc(slot.slotId)}" placeholder="场景描述（将结合「${esc(regName)}」画风生图）" aria-label="${esc(slot.label)} 场景描述">
                    <button type="button" class="btn btn-primary btn-sm" data-catalog-build-slot="${esc(slot.slotId)}" ${isBusy ? "disabled" : ""}>${isBusy ? "建造生图中..." : "🧱 填装建造并生图"}</button>
                  </div>`
            }
          </div>`;
      }

      // town_lot
      const occupant = slot.occupiedByPersonaId ? residentById.get(slot.occupiedByPersonaId) : undefined;
      const occupantLabel = occupant ? occupant.name : (slot.occupiedByPersonaId || "");
      const canEnterLot = Boolean(isOccupied && slot.occupiedPlaceId && visiblePlaceById.has(slot.occupiedPlaceId));
      return `
        <div class="kernel-slot-card is-town-lot ${isOccupied ? "is-unlocked" : ""}" data-catalog-slot-id="${esc(slot.slotId)}">
          <div class="kernel-slot-card-head">
            <div>
              <div class="kernel-slot-card-title">🏡 ${esc(slot.label)}</div>
              <div class="kernel-slot-card-tags">
                <span class="kernel-mini-tag">${esc(regName)}</span>
                <span class="kernel-mini-tag ${isOccupied ? "is-ok" : ""}">${isOccupied ? `已归属：${esc(occupantLabel)}` : "空闲宅基地"}</span>
              </div>
            </div>
          </div>
          <div class="kernel-slot-card-desc">${esc(slot.teaser)}</div>
          ${
            canEnterLot && slot.occupiedPlaceId
              ? `<div class="kernel-slot-card-actions"><button type="button" class="btn btn-secondary btn-sm" data-catalog-enter-place="${esc(slot.occupiedPlaceId)}" data-catalog-enter-map="${esc(slot.occupiedPlaceId)}">🚪 拜访小屋</button></div>`
              : ""
          }
        </div>`;
    })
    .join("");

  listEl.querySelectorAll<HTMLButtonElement>("[data-catalog-enter-place]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pid = btn.getAttribute("data-catalog-enter-place") || "";
      const mid = btn.getAttribute("data-catalog-enter-map") || pid;
      if (!mid) return;
      if (state.step !== "world-view") {
        switchStep("world-view");
      }
      worldStage.selectMap(mid, true, pid);
      const stageWrap = document.getElementById("kernel-world-stage-wrap");
      if (stageWrap) {
        const reduceMotion =
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        stageWrap.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>("[data-catalog-unlock-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slotId = btn.getAttribute("data-catalog-unlock-slot") || "";
      if (!slotId || expandingCatalogSlotId) return;
      void expandWorldSlot({ slotId, mode: "preset" });
    });
  });

  listEl.querySelectorAll<HTMLInputElement>("[data-exp-name], [data-exp-desc]").forEach((inp) => {
    inp.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        const slotId = inp.getAttribute("data-exp-name") || inp.getAttribute("data-exp-desc") || "";
        const buildBtn = listEl.querySelector<HTMLButtonElement>(`[data-catalog-build-slot="${CSS.escape(slotId)}"]`);
        buildBtn?.click();
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>("[data-catalog-build-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slotId = btn.getAttribute("data-catalog-build-slot") || "";
      if (!slotId || expandingCatalogSlotId) return;
      const nameEl = listEl.querySelector<HTMLInputElement>(`[data-exp-name="${CSS.escape(slotId)}"]`);
      const kindEl = listEl.querySelector<HTMLSelectElement>(`[data-exp-kind="${CSS.escape(slotId)}"]`);
      const descEl = listEl.querySelector<HTMLInputElement>(`[data-exp-desc="${CSS.escape(slotId)}"]`);
      const name = nameEl?.value.trim() || "";
      if (!name) {
        showError("请先填写要建造的新地点名称");
        nameEl?.focus();
        return;
      }
      void expandWorldSlot({
        slotId,
        mode: "custom",
        name,
        kind: kindEl?.value || "outdoor",
        description: descEl?.value.trim() || undefined,
      });
    });
  });
}

// Unversioned action responses cannot safely replace a newer snapshot. After
// a mutation, and for chat, read only the authoritative snapshot endpoint.
export async function loadKernelSnapshot(snapshotOnly = false): Promise<void> {
  const pid = state.currentId;
  if (!pid || (state.loadingPersonaId && state.loadingPersonaId !== pid)) {
    clearKernelPersona();
    return;
  }
  if (lastRenderedPersonaId && lastRenderedPersonaId !== pid) clearKernelPersona();
  const reqSeq = ++kernelSnapshotRequestSeq;
  const chat = state.step === "use";
  const full = !snapshotOnly && !chat;
  if (pid !== lastRenderedPersonaId) {
    lastRenderedPersonaId = pid || null;
    renderBilibiliResult(null);
  renderWorldEventsDebug(null);
    const shadowOut = document.getElementById("kernel-proactive-shadow-output");
    if (shadowOut) {
      shadowOut.style.display = "none";
      shadowOut.innerHTML = "";
    }
    const lastReceipt = document.getElementById("kernel-last-receipt");
    if (lastReceipt) {
      lastReceipt.style.display = "none";
      lastReceipt.textContent = "";
    }
    const cycleWrap = document.getElementById("kernel-cycle-wrap") as HTMLDetailsElement | null;
    if (cycleWrap) cycleWrap.style.display = "none";
    dailyJournalData = null;
    renderDailyJournal(null, pid ? "loading" : "empty");
  }

  const query = `?id=${encodeURIComponent(pid)}`;
  const current = () => reqSeq === kernelSnapshotRequestSeq && state.currentId === pid;
  const fetchSnapshot = () => kernelFetch<KernelSnapshotPayload>(`/kernel/snapshot${query}`, { cache: "no-store" });
  try {
    const [first, overworldRes, catalogRes] = await Promise.all([
      fetchSnapshot(),
      full ? kernelFetch<OverworldPayload>(`/kernel/overworld${query}`).catch(() => null) : null,
      full ? kernelFetch<PlacesCatalogPayload>(`/kernel/places/catalog?personaId=${encodeURIComponent(pid)}`).catch(() => null) : null,
      full && loadProactiveAudit(pid),
      full && loadSleepSchedule(),
      full && loadLifeRhythm(),
      full && loadDailyPlan(),
      full && loadDailyJournal(pid),
      full && loadWorldEventsDebug(),
    ]);
    if (!current()) return;
    const behind = (data: KernelSnapshotPayload) => latestRevision !== null &&
      (typeof data.revision !== "number" || !Number.isSafeInteger(data.revision) || data.revision < latestRevision);
    const payload = behind(first) ? await fetchSnapshot() : first;
    if (!current()) return;
    if (behind(payload) || !payload.ok || payload.personaId !== pid || payload.snapshot?.presence.personaId !== pid) {
      renderProjections(null);
      return;
    }
    if (typeof payload.revision === "number") {
      latestRevision = payload.revision;
      if (kernelEventSource && kernelEventSource.readyState === EventSource.OPEN) setSseStatus("connected");
    }
    renderProjections(payload.snapshot, payload.killSwitches?.s5_reality_projection);
    if (chat) return;
    if (payload.killSwitches) {
      renderKillSwitches(payload.killSwitches);
    } else {
      renderKillSwitches();
    }
    if (Array.isArray(payload.proactivePreferences)) {
      renderProactivePreferences(payload.proactivePreferences);
    }
    if (full) {
      latestOverworld = overworldRes;
      latestPlacesCatalog = catalogRes;
      worldStage.setOverworldData(latestOverworld);
    }
    renderSnapshot(payload.snapshot);
    renderOverworldCatalog();
    connectKernelStream();
  } catch (err) {
    if (!current()) return;
    renderProjections(null);
    if (!chat) showError(`加载轻世界失败：${toErrorMessage(err)}`);
  }
}

async function triggerBilibiliSense(): Promise<void> {
  if (!state.currentId) {
    showError("请先创建或选择一位角色");
    return;
  }
  const btn = document.getElementById("btn-kernel-bilibili-sense") as HTMLButtonElement | null;
  const modeEl = document.getElementById("kernel-bilibili-mode") as HTMLSelectElement | null;
  const keywordEl = document.getElementById("kernel-bilibili-keyword") as HTMLInputElement | null;
  const statusPill = document.getElementById("kernel-bilibili-status");
  const resultEl = document.getElementById("kernel-bilibili-result");

  const mode = (modeEl?.value || "browse") as "browse" | "inspect" | "watch" | "listen";
  const rawInput = keywordEl?.value.trim() || "";
  const isBvid = /^BV[0-9A-Za-z]{8,}$/i.test(rawInput);

  const body: {
    id: string;
    mode: "browse" | "inspect" | "watch" | "listen";
    keyword?: string;
    bvid?: string;
  } = {
    id: state.currentId,
    mode,
  };
  if (rawInput) {
    if (isBvid) body.bvid = rawInput;
    else body.keyword = rawInput;
  }

  const prevLabel = btn?.textContent || "逛 B 站感知";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "感知中...";
  }
  if (statusPill) {
    statusPill.textContent = "感知中";
    statusPill.classList.remove("is-ok", "is-err");
  }
  if (resultEl) {
    resultEl.innerHTML = `<div class="kernel-empty-state">正在执行 B 站 ${esc(mode)} 只读感知，请稍候...</div>`;
  }

  try {
    const res = await kernelFetch<KernelBilibiliSenseResponse>("/kernel/bilibili-sense", {
      method: "POST",
      body: JSON.stringify(body),
    });
    renderBilibiliResult(res);
    await loadKernelSnapshot();
    showToast(res.degradedByBudget ? "已完成感知（零用钱已达上限，已自动降级）" : "已完成 B 站只读感知");
  } catch (err) {
    const msg = toErrorMessage(err);
    renderBilibiliResult(null, msg);
    showError(`B 站感知失败：${msg}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
  }
}

async function triggerProactiveShadowPreview(): Promise<void> {
  if (!state.currentId) {
    showError("请先创建或选择一位角色");
    return;
  }
  const btn = document.getElementById("btn-kernel-proactive-shadow") as HTMLButtonElement | null;
  const shadowOut = document.getElementById("kernel-proactive-shadow-output");
  const prevLabel = btn?.textContent || "Shadow 预演";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "预演中...";
  }
  if (shadowOut) {
    shadowOut.style.display = "block";
    shadowOut.innerHTML = `<div class="meta-label">正在执行 Shadow 预演（仅评估候选与策略门禁，0 真实外发）...</div>`;
  }
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      status?: string;
      message?: string;
      evaluation?: unknown;
      snapshot?: KernelSnapshotPayload["snapshot"];
      [key: string]: unknown;
    }>("/kernel/proactive-share", {
      method: "POST",
      body: JSON.stringify({ id: state.currentId, shadowOnly: true }),
    });

    if (shadowOut) {
      const statusText = res.status || (res.ok === false ? "blocked" : "shadow");
      const msgText = res.message || "已完成 Shadow 评估（无真实外发）";
      shadowOut.style.display = "block";
      shadowOut.innerHTML = `
        <div class="kernel-shadow-head">
          <span class="kernel-mini-tag is-tier">Shadow 预演 · ${esc(statusText)}</span>
          <span class="meta-label">0 真实外发</span>
        </div>
        <div class="kernel-shadow-msg">${esc(msgText)}</div>
        ${res.evaluation ? `<pre class="kernel-pre">${esc(JSON.stringify(res.evaluation, null, 2))}</pre>` : ""}`;
    }

    setCycleOutput({
      text: JSON.stringify({ ok: res.ok, status: res.status, skipped: res.skipped, delivered: res.delivered }, null, 2),
      statusText: `Shadow 预演 · ${res.status || "完成"}`,
      tone: res.ok === false ? "err" : "ok",
    });

    await loadKernelSnapshot();
    showToast("已完成 Shadow 预演（0 真实外发）");
  } catch (err) {
    const msg = toErrorMessage(err);
    if (shadowOut) {
      shadowOut.style.display = "block";
      shadowOut.innerHTML = `<div class="kernel-empty-state is-error">Shadow 预演失败：${esc(msg)}</div>`;
    }
    showError(`Shadow 预演失败：${msg}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
  }
}

async function submitKernelIntent(
  actionId: string,
  targetLocationId?: string,
  note?: string,
): Promise<boolean> {
  if (!state.currentId || !latestSnapshot) {
    showError("请先创建或选择一位角色");
    return false;
  }
  const activeGoal = latestSnapshot.goals.find((g) => g.status === "active");
  try {
    const res = await kernelFetch<{
      receipt: KernelCommitReceipt;
      snapshot: KernelSnapshotPayload["snapshot"];
    }>("/kernel/intent", {
      method: "POST",
      body: JSON.stringify({
        id: state.currentId,
        actionId,
        targetLocationId,
        goalId: activeGoal?.goalId,
        ...(note?.trim() ? { note: note.trim() } : {}),
        idempotencyKey: `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        expectedFactToken: latestSnapshot.presence.factToken,
        expectedGeneration: latestSnapshot.presence.runtimeGeneration,
      }),
    });
    const pre = document.getElementById("kernel-last-receipt");
    if (pre) {
      pre.style.display = "block";
      pre.textContent = JSON.stringify({ accepted: res.receipt?.accepted, reason: res.receipt?.reasonCode }, null, 2);
    }
    if (res.snapshot) await loadKernelSnapshot(true);
    if (res.snapshot && res.snapshot.presence.personaId !== state.currentId) return false;
    if (res.receipt?.accepted === false) {
      showError(`动作未提交：${res.receipt.reasonCode || "REJECTED"}`);
      return false;
    }
    worldStage.setLastAction(actionId);
    if (actionId.startsWith("interact:")) {
      showToast("已完成事物互动并记录世界变化");
    } else if (actionId.startsWith("evolve:")) {
      showToast("已更新当前角落状态");
    }
    return true;
  } catch (err) {
    showError(`提交动作失败：${toErrorMessage(err)}`);
    return false;
  }
}


async function moveToLocation(targetLocationId: string): Promise<void> {
  if (!state.currentId) {
    showError("请先创建或选择一位角色");
    return;
  }
  try {
    const res = await kernelFetch<{
      ok?: boolean;
      receipt?: KernelCommitReceipt;
      snapshot?: KernelSnapshotPayload["snapshot"];
    }>("/kernel/move-to", {
      method: "POST",
      body: JSON.stringify({
        id: state.currentId,
        targetLocationId,
      }),
    });
    await loadKernelSnapshot(true);
    showToast(`${currentPersonaDisplayName()} 已来到这里`);
  } catch (err) {
    showError(`移动失败：${toErrorMessage(err)}`);
  }
}

async function updateGoalStatus(goalId: string, status: string): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/goals/status", {
      method: "POST",
      body: JSON.stringify({ id: state.currentId, goalId, status }),
    });
    await loadKernelSnapshot(true);
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

async function respondProposal(proposalId: string, decision: "accept" | "reject" | "reschedule"): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{
      snapshot: KernelSnapshotPayload["snapshot"];
      expandResult?: { accepted?: boolean; place?: { placeId: string; name: string } };
      overworld?: OverworldPayload["overworld"];
    }>("/kernel/proposals/respond", {
      method: "POST",
      body: JSON.stringify({ id: state.currentId, proposalId, decision }),
    });
    await loadKernelSnapshot(true);
    if (res.overworld && latestOverworld) {
      latestOverworld = { ...latestOverworld, overworld: res.overworld };
      worldStage.setOverworldData(latestOverworld);
    }
    if (res.expandResult?.accepted) {
      worldStage.invalidateMapCache();
      await Promise.all([loadKernelSnapshot(), loadBudgetSummary({ silent: true })]);
      if (res.expandResult.place?.name) {
        showToast(`已接受扩建提案并解锁「${res.expandResult.place.name}」`);
      }
    } else {
      renderOverworldCatalog();
    }
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

export function bindKernelControls(onSelectPersona?: (personaId: string) => void): void {
  selectPersonaHandler = onSelectPersona || selectExistingPersona;
  document.querySelector('#kernel-proposal-action option[value="action:read_book"]')?.remove();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) scheduleSnapshotRefresh();
  });
  renderKillSwitches();
  renderBilibiliResult(null);
  renderProactivePreferences([]);
  renderProactiveAudit(null);
  renderDailyJournal(null, state.currentId ? "loading" : "empty");
  renderOverworldCatalog();
  worldStage.mount();
  bindWorldViewControls({
    onRefresh: () => {
      void loadKernelSnapshot();
    },
    onOpenAdmin: () => {
      switchStep("kernel");
      void loadWorldEventsDebug();
    },
  });
  document.getElementById("btn-goto-world-view")?.addEventListener("click", () => {
    switchStep("world-view");
  });
  connectKernelStream();

  window.addEventListener("beforeunload", () => {
    worldStage.unmount();
    closeKernelStream();
  });

  // Dynamic World Expansion + Penguin t2i Auto Texture Generation
  const setBuilderStatus = (text: string) => {
    const el = document.getElementById("kernel-builder-status");
    if (el) el.textContent = text;
  };

  document.getElementById("btn-create-world-place")?.addEventListener("click", async () => {
    const nameEl = document.getElementById("input-new-place-name") as HTMLInputElement | null;
    const regionEl = document.getElementById("select-new-place-region") as HTMLSelectElement | null;
    const descEl = document.getElementById("input-new-place-desc") as HTMLInputElement | null;
    const kindEl = document.getElementById("select-new-place-kind") as HTMLSelectElement | null;
    const btn = document.getElementById("btn-create-world-place") as HTMLButtonElement | null;
    const name = nameEl?.value.trim() || "";
    if (!name) {
      showError("请填写新地点名称");
      return;
    }
    if (btn) btn.disabled = true;
    setBuilderStatus("正在创建地点并调用 Penguin t2i 生成场景贴图...");
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        mapId?: string;
        assetGen?: { generated?: boolean; skippedReason?: string; costUsd?: number };
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/places", {
        method: "POST",
        body: JSON.stringify({
          name,
          regionId: regionEl?.value || "town",
          kind: kindEl?.value || "outdoor",
          description: descEl?.value.trim() || undefined,
          personaId: state.currentId,
        }),
      });
      if (nameEl) nameEl.value = "";
      if (descEl) descEl.value = "";
      worldStage.invalidateMapCache();
      if (res.mapId) worldStage.selectMap(res.mapId, true);
      void loadKernelSnapshot();
      void loadBudgetSummary({ silent: true });
      const genText = res.assetGen?.generated
        ? "已生成地点场景贴图并计入生图预算"
        : `地点已创建（未生图：${res.assetGen?.skippedReason || "skipped"}）`;
      setBuilderStatus(genText);
      showToast(genText);
    } catch (err) {
      setBuilderStatus(`失败：${toErrorMessage(err)}`);
      showError(`创建地点失败：${toErrorMessage(err)}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("btn-propose-by-preference")?.addEventListener("click", async () => {
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const btn = document.getElementById("btn-propose-by-preference") as HTMLButtonElement | null;
    const prevText = btn?.textContent || "✨ 让角色依喜好提议拓展地点";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "分析喜好中...";
    }
    setBuilderStatus("正在结合角色性格与区域契合度生成拓展提议...");
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        proposal?: { title?: string; reason?: string };
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/places/propose-by-preference", {
        method: "POST",
        body: JSON.stringify({ personaId: state.currentId }),
      });
      await loadKernelSnapshot();
      const title = res.proposal?.title || "新的地点拓展提案";
      setBuilderStatus(`已生成偏好提议：${title}`);
      showToast(`角色提出了新建议：${title}（可在下方提案列表中接受）`);
    } catch (err) {
      const msg = toErrorMessage(err);
      setBuilderStatus(`生成喜好提议失败：${msg}`);
      showError(`生成喜好提议失败：${msg}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    }
  });

  document.getElementById("btn-regenerate-overworld")?.addEventListener("click", async () => {
    const btn = document.getElementById("btn-regenerate-overworld") as HTMLButtonElement | null;
    const prevText = btn?.textContent || "🎨 重绘大世界全景底图";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "重绘底图中...";
    }
    setBuilderStatus("正在调用 Penguin t2i 重绘大世界全景底图...");
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        generated?: boolean;
        skippedReason?: string;
        costUsd?: number;
      }>("/kernel/overworld/regenerate", {
        method: "POST",
        body: JSON.stringify({ personaId: state.currentId || undefined }),
      });
      worldStage.bumpOverworldImageVersion();
      await Promise.all([loadKernelSnapshot(), loadBudgetSummary({ silent: true })]);
      const msg = res.generated
        ? "已重绘大世界全景底图并计入生图预算"
        : `大世界底图未更新（${res.skippedReason || "skipped"}）`;
      setBuilderStatus(msg);
      showToast(msg);
    } catch (err) {
      const msg = toErrorMessage(err);
      setBuilderStatus(`重绘大世界底图失败：${msg}`);
      showError(`重绘大世界底图失败：${msg}`);
      void loadBudgetSummary({ silent: true });
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    }
  });

  document.getElementById("btn-create-world-object")?.addEventListener("click", async () => {
    const placeEl = document.getElementById("select-new-object-place") as HTMLSelectElement | null;
    const nameEl = document.getElementById("input-new-object-name") as HTMLInputElement | null;
    const descEl = document.getElementById("input-new-object-desc") as HTMLInputElement | null;
    const btn = document.getElementById("btn-create-world-object") as HTMLButtonElement | null;
    const placeId = placeEl?.value.trim() || "";
    const name = nameEl?.value.trim() || "";
    if (!placeId || !name) {
      showError("请选择所在地点并填写物品名称");
      return;
    }
    if (btn) btn.disabled = true;
    setBuilderStatus("正在创建物品并调用 Penguin t2i 生成透明贴图...");
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        mapId?: string;
        assetGen?: { generated?: boolean; skippedReason?: string };
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/objects", {
        method: "POST",
        body: JSON.stringify({
          placeId,
          name,
          description: descEl?.value.trim() || undefined,
          personaId: state.currentId,
        }),
      });
      if (nameEl) nameEl.value = "";
      if (descEl) descEl.value = "";
      if (res.snapshot) await loadKernelSnapshot(true);
      worldStage.invalidateMapCache(res.mapId);
      if (res.mapId) worldStage.selectMap(res.mapId, true);
      void loadBudgetSummary({ silent: true });
      const genText = res.assetGen?.generated
        ? "已生成物品 UI 贴图并计入生图预算"
        : `物品已创建（未生图：${res.assetGen?.skippedReason || "skipped"}）`;
      setBuilderStatus(genText);
      showToast(genText);
    } catch (err) {
      setBuilderStatus(`失败：${toErrorMessage(err)}`);
      showError(`创建物品失败：${toErrorMessage(err)}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("btn-create-world-action")?.addEventListener("click", async () => {
    const titleEl = document.getElementById("input-new-action-title") as HTMLInputElement | null;
    const postureEl = document.getElementById("select-new-action-posture") as HTMLSelectElement | null;
    const btn = document.getElementById("btn-create-world-action") as HTMLButtonElement | null;
    const title = titleEl?.value.trim() || "";
    if (!title) {
      showError("请填写动作名称");
      return;
    }
    if (btn) btn.disabled = true;
    setBuilderStatus("正在创建交互动作并调用 Penguin t2i 生成角色状态贴图...");
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        action?: { actionId: string };
        assetGen?: { generated?: boolean; skippedReason?: string };
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/actions", {
        method: "POST",
        body: JSON.stringify({
          title,
          posture: postureEl?.value || "idle",
          personaId: state.currentId,
        }),
      });
      if (titleEl) titleEl.value = "";
      if (res.snapshot) await loadKernelSnapshot(true);
      worldStage.invalidateMapCache();
      if (res.action?.actionId) {
        await submitKernelIntent(res.action.actionId);
      }
      void loadBudgetSummary({ silent: true });
      const genText = res.assetGen?.generated
        ? "已生成动作状态贴图并计入生图预算"
        : `动作已创建（未生图：${res.assetGen?.skippedReason || "skipped"}）`;
      setBuilderStatus(genText);
      showToast(genText);
    } catch (err) {
      setBuilderStatus(`失败：${toErrorMessage(err)}`);
      showError(`创建动作失败：${toErrorMessage(err)}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("btn-generate-daily-plan")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    btn.disabled = true;
    const prev = btn.textContent || "生成 / 重排今日日程";
    btn.textContent = "规划中...";
    try {
      const res = await kernelFetch<{ ok?: boolean; reason?: string; plan?: any }>("/kernel/daily-plan", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId, force: true }),
      });
      if (res.plan) renderDailyPlan(res.plan);
      showToast(res.reason === "planned_by_llm" ? "已通过大模型生成今日日程并完成内核裁决" : "已生成今日兜底日程");
    } catch (err) {
      showError(`生成日程失败：${toErrorMessage(err)}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  });

  document.getElementById("btn-toggle-life-engine")?.addEventListener("click", async (e) => {
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const btn = e.currentTarget as HTMLButtonElement;
    const nextEnabled = !lifeEngineEnabled;
    btn.disabled = true;
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        enabled?: boolean;
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/life-rhythm", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          enabled: nextEnabled,
          minIntervalMinutes: 3,
          maxIntervalMinutes: 5,
        }),
      });
      lifeEngineEnabled = typeof res.enabled === "boolean" ? res.enabled : nextEnabled;
      if (res.snapshot) await loadKernelSnapshot(true);
      await loadLifeRhythm();
      showToast(lifeEngineEnabled ? "已开启三层生活引擎" : "已暂停三层生活引擎");
    } catch (err) {
      showError(`切换生活引擎失败：${toErrorMessage(err)}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("btn-trigger-life-step")?.addEventListener("click", async (e) => {
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        enabled?: boolean;
        snapshot?: KernelSnapshotPayload["snapshot"];
        stepResult?: { ok?: boolean; reason?: string };
      }>("/kernel/life-rhythm", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          enabled: lifeEngineEnabled,
          triggerNow: true,
        }),
      });
      if (typeof res.enabled === "boolean") lifeEngineEnabled = res.enabled;
      if (res.snapshot) await loadKernelSnapshot(true);
      await loadLifeRhythm();
      showToast(
        res.stepResult?.ok
          ? `${currentPersonaDisplayName()} 刚推进了一次生活`
          : `未推进生活：${res.stepResult?.reason || "skipped"}`,
      );
    } catch (err) {
      showError(`推进生活失败：${toErrorMessage(err)}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("btn-clear-sleep-override")?.addEventListener("click", async (e) => {
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        snapshot?: KernelSnapshotPayload["snapshot"];
      }>("/kernel/sleep-schedule", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          clearOverride: true,
        }),
      });
      if (res.snapshot) await loadKernelSnapshot(true);
      await loadSleepSchedule();
      showToast("已恢复自主作息节律");
    } catch (err) {
      showError(`恢复自主作息失败：${toErrorMessage(err)}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("btn-kernel-refresh")?.addEventListener("click", () => {
    void loadKernelSnapshot();
  });

  document.getElementById("btn-kernel-bilibili-sense")?.addEventListener("click", () => {
    void triggerBilibiliSense();
  });

  document.getElementById("btn-world-chance-dryrun")?.addEventListener("click", () => {
    void triggerWorldChanceTick("dryrun");
  });

  document.getElementById("btn-world-chance-sample")?.addEventListener("click", () => {
    void triggerWorldChanceTick("sample");
  });

  document.getElementById("world-admin-debug")?.addEventListener("toggle", (e) => {
    if ((e.currentTarget as HTMLDetailsElement).open) {
      void loadWorldEventsDebug();
    }
  });

  const bilibiliKeywordEl = document.getElementById("kernel-bilibili-keyword") as HTMLInputElement | null;
  bilibiliKeywordEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      if (e.isComposing || e.keyCode === 229) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      void triggerBilibiliSense();
    }
  });

  document.getElementById("kernel-bilibili-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    void triggerBilibiliSense();
  });

  document.getElementById("btn-kernel-proactive-shadow")?.addEventListener("click", () => {
    void triggerProactiveShadowPreview();
  });

  document.getElementById("btn-kernel-auto-cycle")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const requestPersona = state.currentId;
    const prevText = btn.textContent || "自主行动一轮";
    btn.disabled = true;
    btn.textContent = "自主行动中...";
    setCycleOutput({
      text: "正在执行 Tool-Use 自主行动一轮，请稍候...",
      statusText: "执行中",
      tone: "idle",
    });
    try {
      const httpRes = await fetch(apiUrl("/kernel/life/step"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: requestPersona }),
      });
      const res = (await httpRes.json().catch(() => ({}))) as KernelLifeStepResponse;
      if (requestPersona !== state.currentId) throw new Error("角色已切换");
      if (!httpRes.ok && !Array.isArray(res.steps) && !res.snapshot && !res.error) {
        throw new Error(`HTTP ${httpRes.status}`);
      }
      await loadKernelSnapshot();
      const statusText = res.ok === false ? (res.reasonCode || "未提交") : "自主行动完成";
      setCycleOutput({
        html: formatLifeStepHtml(res),
        statusText,
        tone: res.ok === false ? "err" : "ok",
      });
      showToast(res.ok === false ? `自主行动未完成：${res.error || statusText}` : "自主行动完成");
    } catch (err) {
      const msg = toErrorMessage(err);
      setCycleOutput({
        text: `自主行动失败：${msg}`,
        statusText: "失败",
        tone: "err",
      });
      showError(`自主行动失败：${msg}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });

  document.getElementById("btn-provision-living-world")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const prevText = btn.textContent || "🏘️ 补齐住宅与生活物资";
    btn.disabled = true;
    btn.textContent = "补齐中...";
    try {
      const res = await kernelFetch<KernelProvisionWorldResponse>("/kernel/provision-world", {
        method: "POST",
        body: JSON.stringify({ dryRun: false }),
      });
      worldStage.invalidateMapCache();
      await loadKernelSnapshot();
      const count = Array.isArray(res.personas) ? res.personas.length : 0;
      const toastMsg =
        res.status === "unchanged"
          ? "所有角色的住宅与生活物资已齐备"
          : `已为 ${count} 位角色补齐住宅与生活物资`;
      showToast(toastMsg);
    } catch (err) {
      showError(`补齐住宅与生活物资失败：${toErrorMessage(err)}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });

  document.getElementById("btn-kernel-proactive-qq")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const prevText = btn.textContent || "主动 QQ 分享今日";
    btn.disabled = true;
    btn.textContent = "分享投递中...";
    setCycleOutput({
      text: "正在汇总今日世界经历并投递 QQ 主动分享...",
      statusText: "投递中",
      tone: "idle",
    });
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        delivered?: boolean;
        skipped?: boolean;
        reason?: string;
        snapshot?: KernelSnapshotPayload["snapshot"];
        [key: string]: unknown;
      }>("/kernel/proactive-share", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId, force: true }),
      });
      const isSkipped =
        res.status === "no_candidate" ||
        res.status === "no_channel" ||
        res.status === "abstained" ||
        res.delivered === false ||
        res.skipped === true;
      const isDelivered = res.status === "delivered" || (res.ok !== false && !isSkipped);
      const reasonSuffix = res.reason ? `（${res.reason}）` : "";
      const statusText = isDelivered ? "已发送 QQ 分享" : isSkipped ? `已跳过${reasonSuffix}` : `投递失败${reasonSuffix}`;
      setCycleOutput({
        text: JSON.stringify({ ok: res.ok, status: res.status, skipped: res.skipped, delivered: res.delivered }, null, 2),
        statusText,
        tone: isDelivered ? "ok" : isSkipped ? "idle" : "err",
      });
      await loadKernelSnapshot();
      showToast(statusText);
    } catch (err) {
      const msg = toErrorMessage(err);
      setCycleOutput({
        text: `主动 QQ 分享失败：${msg}`,
        statusText: "失败",
        tone: "err",
      });
      showError(`主动 QQ 分享失败：${msg}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });

  document.getElementById("btn-kernel-toggle-enabled")?.addEventListener("click", async () => {
    if (!state.currentId || !latestSnapshot) return;
    try {
      const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/actor-enabled", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId, enabled: !latestSnapshot.presence.enabled }),
      });
      await loadKernelSnapshot(true);
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  const evolveNoteEl = document.getElementById("kernel-evolve-note") as HTMLInputElement | null;
  evolveNoteEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) {
      e.preventDefault();
    }
  });

  document.getElementById("kernel-evolve-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentId || !latestSnapshot) {
      showError("请先创建或选择一位角色");
      return;
    }
    const note = evolveNoteEl?.value.trim() || "";
    if (!note) {
      evolveNoteEl?.focus();
      return;
    }
    const submitBtn = document.getElementById("btn-kernel-evolve") as HTMLButtonElement | null;
    const placeId = latestSnapshot.opportunity.currentLocation.placeId;
    if (submitBtn) submitBtn.disabled = true;
    try {
      const accepted = await submitKernelIntent(`evolve:${placeId}`, undefined, note);
      if (accepted && evolveNoteEl) {
        evolveNoteEl.value = "";
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  document.getElementById("kernel-goal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentId) return;
    const titleEl = document.getElementById("kernel-goal-title") as HTMLInputElement | null;
    const targetEl = document.getElementById("kernel-goal-target") as HTMLInputElement | null;
    const title = titleEl?.value.trim() || "";
    if (!title) return;
    try {
      const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/goals", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          title,
          targetCount: Number(targetEl?.value || 3),
        }),
      });
      if (titleEl) titleEl.value = "";
      await loadKernelSnapshot(true);
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  document.getElementById("kernel-proposal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentId) return;
    const titleEl = document.getElementById("kernel-proposal-title") as HTMLInputElement | null;
    const actEl = document.getElementById("kernel-proposal-action") as HTMLSelectElement | null;
    const title = titleEl?.value.trim() || "";
    if (!title) return;
    try {
      const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/proposals", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          title,
          suggestedActionId: actEl?.value || "action:rest",
        }),
      });
      if (titleEl) titleEl.value = "";
      await loadKernelSnapshot(true);
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  document.getElementById("btn-kernel-import-preview")?.addEventListener("click", async () => {
    const pathEl = document.getElementById("kernel-snapshot-path") as HTMLInputElement | null;
    const out = document.getElementById("kernel-import-output");
    if (!pathEl?.value.trim()) return;
    try {
      const res = await kernelFetch<unknown>("/kernel/import-legacy-preview", {
        method: "POST",
        body: JSON.stringify({ snapshotPath: pathEl.value.trim(), actorId: 1 }),
      });
      if (out) {
        out.style.display = "block";
        out.textContent = JSON.stringify(res, null, 2);
      }
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  document.getElementById("kernel-import-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pathEl = document.getElementById("kernel-snapshot-path") as HTMLInputElement | null;
    const out = document.getElementById("kernel-import-output");
    if (!pathEl?.value.trim()) return;
    try {
      const res = await kernelFetch<unknown>("/kernel/import-legacy-apply", {
        method: "POST",
        body: JSON.stringify({ snapshotPath: pathEl.value.trim(), actorId: 1 }),
      });
      if (out) {
        out.style.display = "block";
        out.textContent = JSON.stringify(res, null, 2);
      }
      showToast("已从只读快照导入副本角色");
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });
}
