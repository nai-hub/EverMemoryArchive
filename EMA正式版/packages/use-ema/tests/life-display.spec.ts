import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailyPlan, LifeRhythm } from "../workbenches/ema-formal/ui/src/life-display.js";

const node = () => ({
  innerHTML: "", textContent: "", value: "", style: {}, disabled: false,
  classList: { add() {}, remove() {}, toggle() {} }, querySelectorAll: () => [],
  listeners: new Map<string, () => Promise<void>>(),
  addEventListener(event: string, handler: () => Promise<void>) { this.listeners.set(event, handler); },
});
const generate = "btn-generate-daily-plan";
const toggle = "btn-toggle-life-engine";
const step = "btn-trigger-life-step";
const nodes = new Map([
  generate, toggle, step, "toast", "kernel-daily-plan-meta", "kernel-daily-plan-list",
  "kernel-life-rhythm-status", "kernel-life-rhythm-details", "kernel-sleep-status",
  "life-rhythm-grid", "life-rhythm-meta", "life-recent-ticks", "posting-status", "posting-enabled",
  "posting-hour", "posting-minute", "posting-retry", "posting-save", "posting-refresh", "posting-title", "posting-history-list",
  "posting-badge", "publish-panel", "publish-question", "publish-now", "publish-status", "moments-status", "moment-feed",
].map(id => [id, node()] as const));
const el = (id: string) => nodes.get(id)!;
const click = (id: string) => {
  expect(el(id).disabled).toBe(false);
  return el(id).listeners.get("click")!();
};
const list = () => el("kernel-daily-plan-list").innerHTML;
const meta = () => el("kernel-daily-plan-meta").textContent;
const grid = () => el("life-rhythm-grid").innerHTML;
const status = () => el("kernel-life-rhythm-status").textContent;
const details = () => el("kernel-life-rhythm-details").textContent;
const ui = (path: string) => readFileSync(new URL(`../workbenches/ema-formal/ui/${path}`, import.meta.url), "utf8");
const example = (note: string): DailyPlan => ({
  source: "llm",
  items: ["pending", "completed", "rejected", "unexpected"].map(status => ({
    timeLabel: "12:30", placeId: "desk", note, status,
  })),
});
const tick = Date.UTC(2026, 11, 18, 2, 30);
const rhythm = (personaId: string): LifeRhythm => ({
  personaId, enabled: true, engineActive: true, minIntervalMinutes: 18, maxIntervalMinutes: 32,
  modelAvailable: true, modelReason: "BOUNDED_TEXT_AVAILABLE", nextLifeStepAtMs: tick + 1200000,
  lastTick: { tier: "tier2_scheduled", atMs: tick, lastToolAtMs: tick - 60000 },
});
let plan: DailyPlan | null;
let settings: LifeRhythm;
let app: typeof import("../workbenches/ema-formal/ui/src/state.js");
let kernel: typeof import("../workbenches/ema-formal/ui/src/kernel.js");
let budget: typeof import("../workbenches/ema-formal/ui/src/budget.js");
let moments: typeof import("../workbenches/ema-formal/ui/src/moments.js");
const requests: { path: string; body?: unknown }[] = [];
const pending = new Map<string, Promise<Response>>();
function hold(key: string) {
  let send!: (response: Response) => void;
  pending.set(key, new Promise(resolve => { send = resolve; }));
  return (data: unknown, status = 200) => send(Response.json(data, { status }));
}
async function request(url: string, init?: RequestInit) {
  const path = new URL(url, "https://mock.invalid").pathname.split("/").pop()!;
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  requests.push({ path, body });
  const key = `${init?.method || "GET"} ${path}`;
  const delay = pending.get(key);
  if (delay) {
    pending.delete(key);
    return delay;
  }
  if (path === "daily-plan") return Response.json({ plan, reason: "already_planned" });
  if (path === "life-rhythm") {
    if (body?.enabled !== undefined) settings.enabled = body.enabled;
    return Response.json(body ? { ok: true, stepResult: { ok: true, tier: "idle" } } : settings);
  }
  if (path === "sleep-schedule") return Response.json({ posture: "awake" });
  if (path === "moments") return Response.json({
    settings: [{ personaId: "a", enabled: true, time: "19:30", state: "done" }],
    posts: [{ personaId: "a", id: "m", text: "傍晚散步", dayDate: "2026-12-18", imageUrl: "moments/image/m", createdAt: tick }],
  });
  // Unrelated projections stay empty; this suite never starts a server or an actor.
  return Response.json({});
}
function select(id: string) {
  app.state.loadingPersonaId = id;
  kernel.clearKernelPersona();
  ++app.state.personaRequestSeq;
  app.state.currentId = id;
  app.state.loadingPersonaId = null;
  settings = rhythm(id);
}
const refresh = () => Promise.all([kernel.loadKernelSnapshot(), budget.loadLifeRhythmSummary()]);

beforeAll(async () => {
  vi.stubGlobal("window", { location: { pathname: "/" }, addEventListener() {} });
  vi.stubGlobal("document", {
    getElementById: (id: string) => nodes.get(id) ?? null, querySelectorAll: () => [], addEventListener() {},
    querySelector: (selector: string) => selector === "#posting-form fieldset" ? node() : null,
  });
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("EventSource", undefined);
  app = await import("../workbenches/ema-formal/ui/src/state.js");
  const { WorldStageController } = await import("../workbenches/ema-formal/ui/src/world-stage.js");
  vi.spyOn(WorldStageController.prototype, "mount").mockImplementation(() => {});
  vi.spyOn(WorldStageController.prototype, "setSnapshot").mockImplementation(() => {});
  vi.spyOn(WorldStageController.prototype, "setOverworldData").mockImplementation(() => {});
  kernel = await import("../workbenches/ema-formal/ui/src/kernel.js");
  budget = await import("../workbenches/ema-formal/ui/src/budget.js");
  moments = await import("../workbenches/ema-formal/ui/src/moments.js");
  kernel.bindKernelControls();
});
beforeEach(() => {
  requests.length = 0;
  pending.clear();
  app.state.step = "kernel";
  select("a");
  plan = example("散步");
  el("toast").textContent = "";
});
afterAll(() => { app.clearToast(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("three-tier life display", () => {
  it("shares valid counts, source, real gate state, capability and timestamps across both panels", async () => {
    settings.engineActive = false;
    settings.modelAvailable = false;
    settings.modelReason = "BOUNDED_TEXT_NOT_AUTHORIZED";
    plan = example("<午休>");
    await refresh();
    expect(meta()).toBe("大模型规划 · 完成 1 / 有效 2 · 驳回 1");
    expect(grid()).toContain(meta());
    expect(list()).toContain("&lt;午休&gt;");
    expect(list()).toContain("状态未知");
    expect(list().match(/待执行/g)).toHaveLength(1);
    expect(status()).toBe("已暂停（总闸关闭）");
    expect(grid()).toContain(status());
    expect(el(step).disabled).toBe(true);
    for (const text of ["模型不可用", "未授权", "tier2_scheduled", app.fmtClock(tick), app.fmtClock(tick - 60000),
      "下一次检查", app.fmtClock(tick + 1200000), "18–32 分钟"]) {
      expect(details()).toContain(text);
      expect(grid()).toContain(text);
    }
    expect(requests.some(r => /journal/.test(r.path))).toBe(false);
  });

  it("distinguishes no record, free life and errors, clearing previous rows and unknown engine state", async () => {
    plan = null;
    settings.lastTick = null;
    settings.nextLifeStepAtMs = null;
    await refresh();
    expect(meta()).toBe("今日尚未规划");
    expect(grid()).toContain(meta());
    expect(details()).toContain("暂无记录");
    expect(details()).toContain("未安排");
    plan = { source: "fallback", items: [] };
    await refresh();
    expect(meta()).toContain("自由生活 · 兜底日程");
    expect(grid()).toContain(meta());
    hold("GET daily-plan")({}, 503);
    hold("GET life-rhythm")({}, 503);
    await kernel.loadKernelSnapshot();
    expect(meta()).toContain("失败");
    expect(list()).toBe("");
    expect(status()).toContain("失败");
    expect(details()).toBe("");
    expect(el(toggle).disabled).toBe(true);
    expect(el(step).disabled).toBe(true);
  });

  it("discards older GET successes and failures for the same persona, including the summary", async () => {
    const old = hold("GET daily-plan");
    const bad = hold("GET life-rhythm");
    const first = kernel.loadKernelSnapshot();
    const oldSummary = hold("GET daily-plan");
    const firstSummary = budget.loadLifeRhythmSummary();
    plan = { source: "fallback", items: [] };
    await refresh();
    old({ plan: example("过时") });
    bad({}, 500);
    oldSummary({ plan: example("过时") });
    await Promise.all([first, firstSummary]);
    expect(list()).not.toContain("过时");
    expect(status()).toBe("运行中");
    expect(grid()).toContain("自由生活");
    const delayed = hold("GET daily-plan");
    const older = kernel.loadKernelSnapshot();
    hold("GET daily-plan")({}, 500);
    await kernel.loadKernelSnapshot();
    delayed({ plan: example("过时") });
    await older;
    expect(list()).toBe("");
    expect(meta()).toContain("失败");
  });

  it("clears immediately on selection and rejects A → B → A and wrong-person responses", async () => {
    await refresh();
    const oldPlan = hold("GET daily-plan");
    const oldRhythm = hold("GET life-rhythm");
    const old = kernel.loadKernelSnapshot();
    select("b");
    expect(list() + details() + grid()).toBe("");
    expect(el(toggle).disabled).toBe(true);
    select("a");
    oldPlan({ plan: example("过时") });
    oldRhythm(rhythm("a"));
    await old;
    expect(list() + details()).toBe("");
    hold("GET daily-plan")({ personaId: "b", plan: example("别人") });
    hold("GET life-rhythm")(rhythm("b"));
    await kernel.loadKernelSnapshot();
    expect(list() + details()).toBe("");
  });

  it("posts only the intended change, keeps personal intervals and never promises a replan", async () => {
    await kernel.loadKernelSnapshot();
    await click(generate);
    expect(el("toast").textContent).toContain("已有日程");
    await click(step);
    await click(toggle);
    expect(status()).toContain("角色开关关闭");
    await click(toggle);
    expect(requests.filter(r => r.body).map(r => r.body)).toEqual([
      { id: "a" }, { id: "a", triggerNow: true }, { id: "a", enabled: false }, { id: "a", enabled: true },
    ]);
    expect(details()).toContain("18–32 分钟");
    hold("POST daily-plan")({ ok: false, reason: "disabled" });
    await click(generate);
    expect(meta()).toContain("失败");
    expect(list()).toBe("");
  });

  it("does not let old same-person mutations supersede a more recent refresh", async () => {
    await kernel.loadKernelSnapshot();
    const oldPlan = hold("POST daily-plan");
    const oldToggle = hold("POST life-rhythm");
    const old = Promise.all([click(generate), click(toggle)]);
    plan = example("刷新后的日程");
    settings.modelReason = "MODEL_CALLS_DISABLED";
    settings.modelAvailable = false;
    await kernel.loadKernelSnapshot();
    const count = requests.length;
    oldPlan({ plan: example("旧日程") });
    oldToggle({ ok: true, snapshot: {} });
    await old;
    expect(list()).toContain("刷新后的日程");
    expect(details()).toContain("模型调用已关闭");
    expect(el("toast").textContent).toBe("");
    expect(requests).toHaveLength(count);
  });

  it("ignores late POSTs, including stale errors, follow-up reads, toasts and button resets", async () => {
    await kernel.loadKernelSnapshot();
    const oldPlan = hold("POST daily-plan");
    const oldStep = hold("POST life-rhythm");
    const old = Promise.all([click(generate), click(step)]);
    select("b");
    plan = example("新角色");
    await kernel.loadKernelSnapshot();
    const freshPlan = hold("POST daily-plan");
    const fresh = click(generate);
    const count = requests.length;
    oldPlan({ error: "old" }, 500);
    oldStep({ ok: true, snapshot: {} });
    await old;
    expect(requests).toHaveLength(count);
    expect(el("toast").textContent).toBe("");
    expect(el(generate).disabled).toBe(true);
    freshPlan({ plan });
    await fresh;
    expect(list()).toContain("新角色");
    const stale = hold("POST life-rhythm");
    const action = click(toggle);
    ++app.state.personaRequestSeq;
    stale({ ok: true, snapshot: {} });
    await action;
    expect(requests.at(-1)?.body).toEqual({ id: "b", enabled: false });
  });
});

it("keeps moments feed and illustrated history, archive, world chance and ordinary QQ without legacy requests", async () => {
  app.state.step = "posting";
  await moments.loadMoments();
  expect(el("posting-history-list").innerHTML).toContain('class="moment-photo"');
  expect(el("posting-history-list").innerHTML).toContain("傍晚散步");
  app.state.step = "moments";
  await moments.loadMoments();
  expect(el("moment-feed").innerHTML).toContain("傍晚散步");
  expect(requests.map(r => r.path)).toEqual(["moments", "moments"]);
  const source = ["index.html", "style.css", "src/main.ts", "src/kernel.ts", "src/moments.ts", "src/types.ts"].map(ui).join("\n");
  expect(source).not.toMatch(/kernel-journal|daily-journal|DailyJournal|journal\/image|手账|重排今日日程|事件驱动运行中/);
  expect(source).toContain("archive-tab-journal");
  expect(source).toContain("world_chance_events");
  expect(source).toContain("btn-kernel-proactive-qq");
  expect(budget.BUDGET_CATEGORY_LABELS).toMatchObject({ image_gen_moment: "朋友圈配图", image_gen_journal: "历史配图" });
});
