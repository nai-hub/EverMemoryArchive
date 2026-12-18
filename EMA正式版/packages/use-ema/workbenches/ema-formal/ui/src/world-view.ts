import { itemView } from "./item-view.js";
import { escapeHtml } from "./state.js";
import type {
  KernelNeeds,
  KernelPlaceSummary,
  KernelSnapshot,
  OverworldPayload,
  PublicSocialFeedItem,
  WorldEventItem,
  WorldItemProjection,
  WorldWeatherProjection,
} from "./types.js";
import { periodOf, seasonOf } from "./world-stage.js";

const PERIOD_LABELS: Record<string, string> = {
  deepNight: "深夜",
  dawn: "清晨",
  morning: "上午",
  noon: "正午",
  afternoon: "午后",
  evening: "傍晚",
  night: "夜晚",
};

const SEASON_LABELS: Record<string, string> = {
  spring: "春",
  summer: "夏",
  autumn: "秋",
  winter: "冬",
};

const WEATHER_LABELS: Record<string, string> = {
  sunny: "晴朗",
  cloudy: "多云",
  rainy: "有雨",
  windy: "有风",
};

const POSTURE_LABELS: Record<string, string> = {
  sleeping: "安睡中",
  resting: "歇息中",
  reading: "阅读中",
  organizing: "整理中",
  walking: "漫步中",
  idle: "陪伴中",
};

const FEED_KIND_LABELS: Record<string, { label: string; tone: string }> = {
  speak: { label: "公开发言", tone: "is-speak" },
  invitation: { label: "邀约", tone: "is-invite" },
  encounter: { label: "相遇", tone: "is-encounter" },
  arrive: { label: "来到", tone: "is-encounter" },
  activity: { label: "活动", tone: "is-activity" },
};

const INVITATION_STATUS_LABELS: Record<string, string> = {
  pending: "待回应",
  accepted: "已应邀",
  rejected: "已婉拒",
  expired: "已过期",
  cancelled: "已取消",
};

const WORLD_EVENT_KIND_META: Record<string, { label: string; tone: string }> = {
  weather_gust: { label: "🌦️ 短时天气", tone: "is-weather" },
  supply_shift: { label: "📦 铺面变动", tone: "is-supply" },
  facility_pause: { label: "🔧 临时维护", tone: "is-facility" },
  town_board_notice: { label: "🪧 小镇公告", tone: "is-notice" },
  lost_or_washed_ashore: { label: "🐚 偶遇漂流物", tone: "is-drift" },
};

function getBeijingClockParts(nowMs = Date.now()): { hh: string; mm: string; hour: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Shanghai",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(nowMs));
    const hh = parts.find((p) => p.type === "hour")?.value || "12";
    const mm = parts.find((p) => p.type === "minute")?.value || "00";
    const hourNum = Number(hh);
    return { hh, mm, hour: Number.isFinite(hourNum) ? hourNum % 24 : 12 };
  } catch {
    const d = new Date(nowMs);
    return {
      hh: String(d.getHours()).padStart(2, "0"),
      mm: String(d.getMinutes()).padStart(2, "0"),
      hour: d.getHours(),
    };
  }
}

function formatBeijingHHMM(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const { hh, mm, hour } = getBeijingClockParts(ms);
  const normalizedHour = Number.isFinite(hour) ? String(hour).padStart(2, "0") : hh;
  return `${normalizedHour}:${mm}`;
}

function formatBeijingTimeShort(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(ms));
  } catch {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

function clampMetric(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function formatWeatherText(weather: WorldWeatherProjection | null | undefined, seasonLabel: string): string {
  if (!weather) return seasonLabel || "天气平稳";
  const parts: string[] = [];
  if (weather.summary) {
    parts.push(weather.summary);
  } else if (weather.condition) {
    parts.push(WEATHER_LABELS[weather.condition] || weather.condition);
  }
  if (typeof weather.temperatureC === "number" && Number.isFinite(weather.temperatureC)) {
    parts.push(`${Math.round(weather.temperatureC)}°C`);
  }
  return parts.join(" · ") || seasonLabel || "天气平稳";
}

export function renderWorldViewSharedBar(opts: {
  snap: KernelSnapshot | null;
  overworld: OverworldPayload | null;
  residentCount: number;
}): void {
  const metaEl = document.getElementById("kernel-world-env-meta");
  const weatherChipEl = document.getElementById("world-shared-weather-chip");
  const residentChipEl = document.getElementById("world-shared-residents-chip");
  if (!metaEl && !weatherChipEl && !residentChipEl) return;

  const { hh, mm, hour } = getBeijingClockParts();
  const periodLabel = PERIOD_LABELS[periodOf(hour)] || "日间";
  const seasonLabel = SEASON_LABELS[seasonOf(new Date())] || "";
  const weather = opts.overworld?.worldWeather || opts.snap?.worldWeather || null;
  const weatherText = formatWeatherText(weather, seasonLabel);

  if (metaEl) {
    metaEl.textContent = [`北京时间 ${hh}:${mm}`, periodLabel, weatherText, `${opts.residentCount} 位居民`]
      .filter(Boolean)
      .join(" · ");
  }
  if (weatherChipEl) {
    weatherChipEl.textContent = weatherText;
  }
  if (residentChipEl) {
    residentChipEl.textContent = `${opts.residentCount} 位居民在线`;
  }
}

export function syncWorldViewSsePill(
  text: string,
  toneClass: "" | "is-ok" | "is-err" | "is-warn" = "",
  title = "",
): void {
  const pill = document.getElementById("world-view-sse-pill");
  if (!pill) return;
  pill.classList.remove("is-ok", "is-err", "is-warn");
  if (toneClass) pill.classList.add(toneClass);
  pill.textContent = text;
  pill.title = title || text;
}

function renderNeedRow(label: string, value: number, desc: string, tone: string): string {
  return `
    <div class="world-focus-need-row">
      <div class="world-focus-need-head">
        <span>${escapeHtml(label)}</span>
        <span class="kernel-tabular world-focus-need-val ${tone}">${escapeHtml(desc)} · ${value}%</span>
      </div>
      <div class="kernel-need-bar" aria-hidden="true">
        <div class="kernel-need-fill ${tone}" style="width:${value}%;"></div>
      </div>
    </div>`;
}

function formatSafeItemLabel(item: WorldItemProjection, roleLabel: string): string {
  const qty = item.quantity > 1 ? ` × ${item.quantity}` : "";
  return `${item.name}${qty}（${roleLabel}）`;
}

export function renderWorldViewFocusSummary(opts: {
  snap: KernelSnapshot | null;
  overworld: OverworldPayload | null;
  personaId: string;
  personaName: string;
}): void {
  const container = document.getElementById("world-focus-summary");
  const titleBadge = document.getElementById("world-focus-badge");
  if (!container) return;

  const { snap, overworld, personaId, personaName } = opts;
  if (!personaId || !snap) {
    if (titleBadge) titleBadge.textContent = "未选择角色";
    container.innerHTML = `<div class="kernel-empty-state">请先在上方或角色栏选择一位居民，查看她的即时生活状态与随身物品。</div>`;
    return;
  }

  const resident = overworld?.residents?.find((r) => r.personaId === personaId);
  const needs: KernelNeeds | undefined =
    snap.needs ||
    (resident?.needs
      ? {
          hunger: resident.needs.hunger,
          fatigue: resident.needs.fatigue,
          mood: resident.needs.mood,
          updatedAt: resident.needs.updatedAt ?? 0,
        }
      : undefined) ||
    overworld?.needs ||
    undefined;

  const locName = snap.opportunity?.currentLocation?.name || snap.presence?.currentLocationId || "小镇中";
  const postureRaw = snap.presence?.posture || resident?.posture || "idle";
  const postureText = snap.presence?.enabled === false
    ? "已停用"
    : POSTURE_LABELS[postureRaw] || postureRaw;

  if (titleBadge) {
    titleBadge.textContent = `${locName} · ${postureText}`;
  }

  let needsHtml = `<div class="meta-label">暂无生理状态记录</div>`;
  if (needs) {
    const hunger = clampMetric(needs.hunger);
    const fatigue = clampMetric(needs.fatigue);
    const mood = clampMetric(needs.mood);
    const hungerDesc = hunger >= 75 ? "很饿" : hunger >= 45 ? "微饿" : "饱足";
    const hungerTone = hunger >= 75 ? "is-err" : hunger >= 45 ? "is-warn" : "is-ok";
    const fatigueDesc = fatigue >= 75 ? "疲惫" : fatigue >= 45 ? "微乏" : "充沛";
    const fatigueTone = fatigue >= 75 ? "is-err" : fatigue >= 45 ? "is-warn" : "is-ok";
    const moodDesc = mood >= 75 ? "愉快" : mood >= 45 ? "平和" : "低落";
    const moodTone = mood >= 75 ? "is-ok" : mood >= 45 ? "is-warn" : "is-err";

    needsHtml = `
      <div class="world-focus-needs">
        ${renderNeedRow("饥饿", hunger, hungerDesc, hungerTone)}
        ${renderNeedRow("疲劳", fatigue, fatigueDesc, fatigueTone)}
        ${renderNeedRow("心情", mood, moodDesc, moodTone)}
      </div>`;
  }

  const wornItems = Array.isArray(snap.wornItems) ? snap.wornItems : [];
  const heldItems = Array.isArray(snap.heldItems) ? snap.heldItems : [];
  const gearChips = [
    ...wornItems.map((it) => formatSafeItemLabel(it, "穿着中")),
    ...heldItems.map((it) => formatSafeItemLabel(it, "手里拿着")),
  ];
  const gearHtml = gearChips.length
    ? `<div class="world-focus-chips">${gearChips
        .map((txt) => `<span class="kernel-mini-tag">${escapeHtml(txt)}</span>`)
        .join("")}</div>`
    : `<div class="meta-label">当前两手空空，穿着日常便装</div>`;

  const projection = itemView(snap, personaId);
  const placeItems = Array.isArray(snap.placeItems) ? snap.placeItems : [];
  const objects = Array.isArray(snap.objects) ? snap.objects : [];
  let placeDailyHtml = "";
  if (projection?.html) {
    placeDailyHtml = `<div class="world-focus-projection">${projection.html}</div>`;
  } else if (placeItems.length > 0 || objects.length > 0) {
    const names = [
      ...placeItems.slice(0, 6).map((it) => it.name),
      ...objects.slice(0, 6).map((obj) => obj.name),
    ];
    placeDailyHtml = `<div class="world-focus-chips">${names
      .map((n) => `<span class="kernel-mini-tag">${escapeHtml(n)}</span>`)
      .join("")}</div>`;
  } else {
    placeDailyHtml = `<div class="meta-label">这里安静整洁，暂时没有特别的物件投影</div>`;
  }

  container.innerHTML = `
    <div class="world-focus-block">
      <div class="world-focus-person-row">
        <strong>${escapeHtml(personaName || personaId)}</strong>
        <span class="meta-label">在「${escapeHtml(locName)}」· ${escapeHtml(postureText)}</span>
      </div>
      ${needsHtml}
    </div>
    <div class="world-focus-block">
      <div class="world-focus-sublabel">穿戴与随身携带</div>
      ${gearHtml}
    </div>
    <div class="world-focus-block">
      <div class="world-focus-sublabel">当前地点可见日常事物</div>
      ${placeDailyHtml}
    </div>`;
}

export function renderWorldViewSocialFeed(opts: {
  feed: PublicSocialFeedItem[];
  onJumpToPlace: (placeId: string) => void;
}): void {
  const listEl = document.getElementById("world-social-feed-list");
  const countEl = document.getElementById("world-social-feed-count");
  if (!listEl) return;

  const items = Array.isArray(opts.feed) ? opts.feed : [];
  if (countEl) {
    countEl.textContent = `${items.length} 条动态`;
  }

  if (items.length === 0) {
    listEl.innerHTML = `
      <div class="kernel-empty-state world-social-empty">
        小镇的公共广场与街角暂时很安静，居民们在公共场所相遇、聊天或发出邀约时会显示在这里。
      </div>`;
    return;
  }

  listEl.innerHTML = items
    .map((item) => {
      const kindMeta = FEED_KIND_LABELS[item.kind] || { label: item.kind || "动态", tone: "" };
      const statusLabel = item.status
        ? INVITATION_STATUS_LABELS[item.status] || item.status
        : "";
      const timeLabel = formatBeijingTimeShort(item.createdAt);
      const placeLabel = item.placeName || item.placeId;
      const textHtml = item.text
        ? `<div class="world-feed-quote">“${escapeHtml(item.text)}”</div>`
        : "";

      return `
        <article class="world-feed-item">
          <div class="world-feed-head">
            <div class="world-feed-badges">
              <span class="kernel-mini-tag ${escapeHtml(kindMeta.tone)}">${escapeHtml(kindMeta.label)}</span>
              ${statusLabel ? `<span class="kernel-mini-tag">${escapeHtml(statusLabel)}</span>` : ""}
            </div>
            ${timeLabel ? `<time class="world-feed-time kernel-tabular">${escapeHtml(timeLabel)}</time>` : ""}
          </div>
          <div class="world-feed-summary">${escapeHtml(item.summary)}</div>
          ${textHtml}
          <div class="world-feed-foot">
            <button
              type="button"
              class="world-feed-place-btn"
              data-feed-place="${escapeHtml(item.placeId)}"
              title="切换舞台画布到「${escapeHtml(placeLabel)}」"
            >📍 ${escapeHtml(placeLabel)}</button>
          </div>
        </article>`;
    })
    .join("");

  listEl.querySelectorAll<HTMLButtonElement>("[data-feed-place]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const placeId = btn.getAttribute("data-feed-place") || "";
      if (placeId) opts.onJumpToPlace(placeId);
    });
  });
}

export function renderWorldViewActiveEvents(opts: {
  events: WorldEventItem[];
  places: KernelPlaceSummary[];
  onJumpToPlace: (placeId: string) => void;
}): void {
  const stripEl = document.getElementById("world-active-events-strip");
  if (!stripEl) return;

  const nowMs = Date.now();
  const activeEvents = (Array.isArray(opts.events) ? opts.events : []).filter(
    (ev) => ev && ev.status === "active" && (!ev.expiresAt || ev.expiresAt > nowMs),
  );
  if (activeEvents.length === 0) {
    stripEl.style.display = "none";
    stripEl.innerHTML = "";
    return;
  }

  const places = Array.isArray(opts.places) ? opts.places : [];
  const placeById = new Map(places.map((p) => [p.placeId, p]));

  stripEl.style.display = "";
  stripEl.innerHTML = activeEvents
    .map((ev) => {
      const meta = WORLD_EVENT_KIND_META[ev.eventKind] || {
        label: ev.eventKind || "✨ 小镇动态",
        tone: "",
      };
      const rawPlaceId = typeof ev.placeId === "string" ? ev.placeId.trim() : "";
      const placeObj = rawPlaceId ? placeById.get(rawPlaceId) : undefined;
      const isKnownPrivate =
        Boolean(placeObj?.isPrivate) ||
        rawPlaceId === "private-storage" ||
        rawPlaceId.startsWith("residence-");
      const canJump =
        Boolean(rawPlaceId) &&
        !isKnownPrivate &&
        (placeObj ? !placeObj.isPrivate : ev.scope === "public" || ev.scope === "shared_town");
      const placeLabel = isKnownPrivate
        ? "小镇一角"
        : placeObj?.name || rawPlaceId || "小镇公共区域";
      const expiresHHMM = formatBeijingHHMM(ev.expiresAt);
      const expiresText = expiresHHMM ? `预计 ${expiresHHMM} 恢复` : "短时变化";

      const innerHtml = `
        <div class="world-event-card-head">
          <span class="kernel-mini-tag world-event-kind-tag ${escapeHtml(meta.tone)}">${escapeHtml(meta.label)}</span>
          <span class="world-event-expire kernel-tabular">${escapeHtml(expiresText)}</span>
        </div>
        <div class="world-event-title">${escapeHtml(ev.title)}</div>
        <div class="world-event-desc">${escapeHtml(ev.description)}</div>
        <div class="world-event-foot">
          <span class="world-event-place">📍 ${escapeHtml(placeLabel)}</span>
          ${canJump ? `<span class="world-event-jump-hint">查看舞台 →</span>` : ""}
        </div>`;

      if (canJump) {
        return `
          <button
            type="button"
            class="world-event-card is-clickable"
            data-world-event-place="${escapeHtml(rawPlaceId)}"
            title="跳转到「${escapeHtml(placeLabel)}」舞台画布"
          >${innerHtml}</button>`;
      }
      return `<article class="world-event-card">${innerHtml}</article>`;
    })
    .join("");

  stripEl.querySelectorAll<HTMLButtonElement>("[data-world-event-place]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const placeId = btn.getAttribute("data-world-event-place") || "";
      if (placeId) opts.onJumpToPlace(placeId);
    });
  });
}

export function bindWorldViewControls(opts: {
  onRefresh: () => void;
  onOpenAdmin: () => void;
}): void {
  document.getElementById("btn-world-view-refresh")?.addEventListener("click", () => {
    opts.onRefresh();
  });
  document.getElementById("btn-goto-world-admin")?.addEventListener("click", () => {
    opts.onOpenAdmin();
  });
}
