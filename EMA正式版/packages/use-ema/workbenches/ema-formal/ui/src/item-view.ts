import { escapeHtml } from "./state.js";
import type { KernelSnapshot, WorldItemProjection } from "./types.js";

export interface ItemView {
  personaId: string;
  placeId: string;
  html: string;
}

// A legacy object is neither another copy nor a fallback for a hidden item.
export function visibleFixtures(snap: KernelSnapshot) {
  const legacy = new Set(["obj:short-story-book"]);
  for (const item of [...(snap.heldItems ?? []), ...(snap.wornItems ?? []), ...(snap.placeItems ?? [])]) {
    if (item.legacyObjectId) legacy.add(item.legacyObjectId);
  }
  return (snap.objects ?? []).filter((obj) =>
    !obj.projectionOnly && !obj.migratedItemId && !legacy.has(obj.objectId) &&
    obj.placeId === snap.presence.currentLocationId,
  );
}

export function placeDescription(place: { placeId: string; description?: string }): string {
  // Old seeds describe the book as permanently on the desk, even after migration.
  if (place.placeId === "study-desk" && place.description?.includes("短篇")) return "物品位置以当前可见信息为准。";
  return place.description ?? "";
}

// Only translate known primitives, never the transition's free-form label.
const useLabels = {
  "use:turn_on": "开启", "use:turn_off": "关闭", "use:sit": "坐下休息", "use:lie_down": "躺下休息",
  "use:cover": "盖上", "use:draw_water": "取水", "use:lift_cup": "举杯", "use:prepare": "整理备餐用具",
  "use:wash_hands": "洗手", "use:wipe": "擦拭台面", "use:read": "阅读",
  "use:eat": "品尝享用", "use:drink": "饮用", "use:arrange_flower": "插花装饰",
  "use:open_umbrella": "撑开雨伞", "use:close_umbrella": "收起雨伞",
  take: "拿起", place: "放下", acquire: "获取/购买",
  wear: "穿上", takeoff: "脱下", craft: "制作/冲泡",
  goal: "前往达成目标",
};

export function evaluateBeverageTemperatureLabel(
  item: Pick<WorldItemProjection, "meta">,
  nowMs = Date.now(),
): "" | "热腾腾" | "温热" | "已放凉" {
  const rawBrewed = item.meta?.brewedAtMs;
  if (rawBrewed === undefined || rawBrewed === null || rawBrewed === "") return "";
  const brewedAtMs = Number(rawBrewed);
  if (!Number.isFinite(brewedAtMs)) return "";
  const elapsedMs = Math.max(0, nowMs - brewedAtMs);
  if (elapsedMs <= 30 * 60_000) return "热腾腾";
  if (elapsedMs <= 90 * 60_000) return "温热";
  return "已放凉";
}

function weatherSummary(snap: KernelSnapshot, local: boolean): string {
  if (!local) return "";
  const summary = typeof snap.worldWeather?.summary === "string" ? snap.worldWeather.summary.trim() : "";
  if (!summary) return "";
  return `<div class="meta-label" style="overflow-wrap:anywhere"><strong>天气</strong> · ${escapeHtml(summary)}</div>`;
}

function recipesSummary(snap: KernelSnapshot, placeId: string, local: boolean): string {
  if (!local || !Array.isArray(snap.availableRecipes) || !snap.availableRecipes.some((r) => r.placeId === placeId)) {
    return "";
  }
  const canAct = snap.presence.enabled && snap.presence.posture !== "sleeping";
  const transitions = snap.opportunity.allowedTransitions ?? [];
  const lines: string[] = [];
  for (const recipe of snap.availableRecipes) {
    const rawName = (recipe.displayName || "").trim();
    if (!rawName) continue;
    const title = escapeHtml(rawName);
    if (recipe.craftable) {
      const canCraft =
        canAct &&
        transitions.some(
          (t) =>
            t.kind === "craft" &&
            t.actionId === recipe.actionId &&
            (t.targetLocationId === undefined || t.targetLocationId === placeId),
        );
      const choiceText = canCraft ? ` · 角色可选：${useLabels.craft}` : "";
      lines.push(`<div class="meta-label" style="overflow-wrap:anywhere">厨房 · 可制作：${title}${choiceText}</div>`);
    } else {
      const missing = (recipe.missingIngredients ?? []).map((m) => m.trim()).filter(Boolean);
      const missingText = escapeHtml(missing.join("、") || "所需食材");
      lines.push(`<div class="meta-label" style="overflow-wrap:anywhere">厨房 · 缺材料：${missingText}（${title}）</div>`);
    }
  }
  return lines.join("");
}

function placeSourcesSummary(snap: KernelSnapshot, placeId: string, local: boolean): string {
  if (!local || !Array.isArray(snap.placeSources) || !snap.placeSources.length) return "";
  const canAct = snap.presence.enabled && snap.presence.posture !== "sleeping";
  const transitions = snap.opportunity.allowedTransitions ?? [];
  const lines: string[] = [];
  for (const src of snap.placeSources) {
    if (src.placeId !== placeId || src.reasonCode === "SOURCE_DISABLED") continue;
    const rawName = (src.displayName || src.itemName || "").trim();
    if (!rawName) continue;
    const name = escapeHtml(rawName);
    let statusText = "";
    if (src.reasonCode === "SOURCE_CLOSED" || !src.isOpen) {
      statusText = "已打烊";
    } else if (src.reasonCode === "SOURCE_SOLD_OUT" || src.remainingStock <= 0) {
      statusText = "今日已售罄";
    } else {
      statusText = `余 ${src.remainingStock} 份，营业中`;
    }
    const canAcquire =
      canAct &&
      src.reasonCode === "OK" &&
      transitions.some(
        (t) =>
          t.kind === "acquire" &&
          t.actionId === `acquire:${src.sourceId}` &&
          (t.targetLocationId === undefined || t.targetLocationId === placeId),
      );
    const choiceText = canAcquire ? ` · 角色可选：${useLabels.acquire}` : "";
    lines.push(`<div class="meta-label" style="overflow-wrap:anywhere">供应 · ${name}（${statusText}）${choiceText}</div>`);
  }
  return lines.join("");
}

function readingSummary(context: KernelSnapshot["readingContext"]): string {
  if (typeof context?.lit !== "boolean") return "";
  const light = context.lit ? "当前光线充足" : "当前光线不足";
  const progress = typeof context.progressText === "string" ? context.progressText.trim() : "";
  // The authorized progress may already include the current obstacle.
  const text = progress.includes(light) ? progress : `${light}。${progress}`;
  return `<div class="meta-label" style="overflow-wrap:anywhere"><strong>阅读</strong> · ${escapeHtml(text)}</div>`;
}

export function itemView(snap: KernelSnapshot, personaId: string): ItemView | null {
  const loc = snap.opportunity.currentLocation;
  if (!personaId || snap.presence.personaId !== personaId || loc.placeId !== snap.presence.currentLocationId) return null;

  const local = !loc.isPrivate && !snap.places?.some(p => p.placeId === loc.placeId && p.isPrivate);
  const privatePlaceIds = new Set(
    (snap.places ?? [])
      .filter((pl) => pl.isPrivate || pl.placeId === "private-storage")
      .map((pl) => pl.placeId),
  );
  const canAct = snap.presence.enabled && snap.presence.posture !== "sleeping";
  const allowedTransitions = snap.opportunity.allowedTransitions ?? [];
  const goalLines = local
    ? (snap.goals ?? [])
        .filter(
          (g) =>
            g.status === "active" &&
            Boolean(g.title?.trim()) &&
            (!g.targetPlaceId || (g.targetPlaceId !== "private-storage" && !privatePlaceIds.has(g.targetPlaceId))),
        )
        .slice(0, 3)
        .map((g) => {
          const title = escapeHtml(g.title.trim());
          const feedback = typeof g.lastFeedback === "string" ? g.lastFeedback.trim() : "";
          const feedbackText = feedback ? `（${escapeHtml(feedback)}）` : "";
          const canGo =
            canAct &&
            allowedTransitions.some((t) => t.kind === "goal" && t.actionId === `goal:${g.goalId}`);
          const choiceText = canGo ? ` · 角色可选：${useLabels.goal}` : "";
          return `在意的事 · ${title}${feedbackText}${choiceText}`;
        })
    : [];
  const experienceLines = local
    ? [...(snap.recentExperiences ?? [])]
        .filter(
          (exp) =>
            (exp.kind === "setback" || exp.kind === "highlight") &&
            (!exp.personaId || exp.personaId === personaId) &&
            (!exp.placeId || (exp.placeId !== "private-storage" && !privatePlaceIds.has(exp.placeId))) &&
            Boolean(exp.summary?.trim()),
        )
        .sort((a, b) => (b.occurredAt ?? 0) - (a.occurredAt ?? 0))
        .slice(0, 2)
        .map((exp) => `经历 · ${escapeHtml(exp.summary.trim())}`)
    : [];

  const weather = weatherSummary(snap, local);
  const reading = local && canAct
    ? readingSummary(snap.readingContext) : "";
  const sources = placeSourcesSummary(snap, loc.placeId, local);
  const recipes = recipesSummary(snap, loc.placeId, local);
  if (!snap.heldItems && !snap.wornItems && !snap.placeItems && !snap.itemObservations) {
    const extraLines = [...goalLines, ...experienceLines];
    const extraHtml = extraLines.length
      ? `<details class="meta-label" style="overflow-wrap:anywhere"><summary style="cursor:pointer">当前在意与经历</summary>${extraLines.map((line) => `<div>${line}</div>`).join("")}</details>`
      : "";
    const out = weather + reading + sources + recipes + extraHtml;
    return out ? { personaId, placeId: loc.placeId, html: out } : null;
  }
  const observations = new Map((snap.itemObservations ?? [])
    .filter(o => o.personaId === personaId).map(o => [o.targetRef, o]));
  function observationStatus(ref: string, revision: number) {
    const obs = observations.get(ref);
    if (!obs || obs.status === "unknown") return "unknown";
    return obs.status === "observed" && revision > 0 && obs.observedRevision === revision ? "observed" : "stale";
  }
  const statuses = { unknown: "尚未查看", observed: "已查看", stale: "需重新查看" };
  const containers = new Map<string, { label: string; kind: string; visible: boolean; revision: number }>();
  const notes: string[] = [];
  for (const c of snap.authorizedContainers ?? []) {
    if (!local || c.worldId !== "default_world" || c.placeId !== loc.placeId ||
      (c.accessPolicy === "owner_only" && c.ownerPersonaId !== personaId)) continue;
    const status = observationStatus(c.containerId, c.revision);
    const surface = c.containerKind === "place_surface";
    const label = escapeHtml(c.label);
    containers.set(c.containerId, {
      label, kind: c.containerKind, revision: c.revision, visible: c.isOpen && (surface || status === "observed"),
    });
    if (!surface || observations.has(c.containerId)) {
      notes.push(`${label} · ${c.isOpen ? statuses[status] : "已关闭"}`);
    }
  }

  function currentChoices(item: WorldItemProjection, uses: string[], powered?: boolean, umbrellaOpen?: boolean) {
    if (!local || !uses.length) return "";
    // Match the kernel's target tuple, not just an action ID shared by multiple destinations.
    const options = (snap.opportunity.allowedTransitions ?? []).filter(t => {
      if (t.targetItemId !== item.itemId || (t.targetLocationId !== undefined && t.targetLocationId !== loc.placeId) ||
        (t.itemRevision !== undefined && t.itemRevision !== item.revision) ||
        (t.placementRevision !== undefined && t.placementRevision !== item.placementRevision)) return false;
      const target = t.targetContainerId ? containers.get(t.targetContainerId) : undefined;
      if (t.containerRevision !== undefined && t.containerRevision !== target?.revision) return false;
      if (t.kind === "place") return item.placementType === "actor_held" && target?.visible;
      if (t.kind === "take" && (item.placementType === "actor_held" || item.placementType === "actor_worn")) return false;
      if (t.kind === "wear" && item.placementType === "actor_worn") return false;
      if (t.kind === "takeoff") return item.placementType === "actor_worn" && (!t.targetContainerId || Boolean(target?.visible));
      return (t.targetContainerId ?? null) === item.containerId;
    });
    const choices: string[] = [];
    for (const [use, label] of Object.entries(useLabels)) {
      if (use === "use:read" && snap.readingContext?.lit === false) continue;
      if (!uses.includes(use) || (use === "use:turn_on" && powered !== false) ||
        (use === "use:turn_off" && powered !== true) ||
        (use === "use:open_umbrella" && umbrellaOpen !== false) ||
        (use === "use:close_umbrella" && umbrellaOpen !== true)) continue;
      const kind = use.startsWith("use:") ? "use" : use;
      if (options.some(t => t.kind === kind && t.actionId === `${use}:${item.itemId}`)) choices.push(label);
    }
    return choices.length ? ` · 角色可选：${choices.join("、")}` : "";
  }

  const seen = new Set<string>();
  const held: string[] = [];
  const worn: string[] = [];
  const nearby: string[] = [];
  const details: string[] = [];
  function add(item: WorldItemProjection, group: string[], where: string) {
    if (item.worldId !== "default_world" || item.lifecycle !== "active" || !item.itemId ||
      (item.ownerPersonaId && item.ownerPersonaId !== personaId) ||
      !item.name?.trim() || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || seen.has(item.itemId)) return;
    seen.add(item.itemId);
    const uses = Array.isArray(item.allowedUses) ? item.allowedUses : [];
    // s5-household installs both switch primitives and a boolean, even when writes are disabled.
    const powered = uses.includes("use:turn_on") && uses.includes("use:turn_off") && typeof item.meta?.powered === "boolean"
      ? item.meta.powered : undefined;
    const umbrellaOpen = uses.includes("use:open_umbrella") && uses.includes("use:close_umbrella") && typeof item.meta?.umbrellaOpen === "boolean"
      ? item.meta.umbrellaOpen : undefined;
    const tempLabel = evaluateBeverageTemperatureLabel(item);
    const stateParts: string[] = [];
    if (powered !== undefined) stateParts.push(powered ? "已开启" : "已关闭");
    if (umbrellaOpen !== undefined) stateParts.push(umbrellaOpen ? "已撑开" : "已收起");
    if (tempLabel) stateParts.push(tempLabel);
    const state = stateParts.length ? `（${stateParts.join(" · ")}）` : "";
    const name = escapeHtml(item.name) + (item.quantity > 1 ? ` × ${item.quantity}` : "") + state;
    if (powered !== undefined) group.unshift(name); // Keep the current switch state in the two-item preview.
    else group.push(name);

    const functions = currentChoices(item, uses, powered, umbrellaOpen);
    // A past observation may annotate a currently visible item, never restore one.
    const note = observations.has(item.itemId) ? ` · ${statuses[observationStatus(item.itemId, item.revision)]}` : "";
    details.push(`${name} · ${where}${functions}${note}`);
  }
  const place = local ? escapeHtml(loc.name) : "";
  for (const item of snap.heldItems ?? []) {
    if (item.placementType === "actor_held" && item.holderPersonaId === personaId) {
      add(item, held, local ? `随身携带 · ${place}` : "随身携带");
    }
  }
  for (const item of snap.wornItems ?? []) {
    if (item.placementType === "actor_worn" && item.holderPersonaId === personaId) {
      add(item, worn, local ? `穿着中 · ${place}` : "穿着中");
    }
  }
  for (const item of snap.placeItems ?? []) {
    if (!local || item.placeId !== loc.placeId || item.holderPersonaId) continue;
    const container = item.containerId ? containers.get(item.containerId) : undefined;
    if (item.containerId && (!container?.visible || container.kind !== item.placementType)) continue;
    if (item.placementType !== "place_surface" && !(item.placementType === "container_object" && container)) continue;
    add(item, nearby, container ? `${place} · ${container.label}` : place);
  }

  const preview = (names: string[], known: boolean) => names.length
    ? names.slice(0, 2).join("、") + (names.length > 2 ? "等" : "") : known ? "暂无可见物品" : "未知";
  const wornPart = worn.length ? `　穿着：${preview(worn, true)}` : "";
  const summary = `随身：${preview(held, !!snap.heldItems)}${wornPart}` + (local ? `　${place}：${preview(nearby, !!snap.placeItems)}` : "");
  const lines = [...details, ...notes, ...goalLines, ...experienceLines];
  const html = lines.length
    ? `<details class="meta-label" style="overflow-wrap:anywhere"><summary style="cursor:pointer">${summary}</summary>${lines.map(line => `<div>${line}</div>`).join("")}</details>`
    : `<span class="meta-label">${summary}</span>`;
  return { personaId, placeId: loc.placeId, html: weather + reading + sources + recipes + html };
}
