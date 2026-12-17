import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { KernelSnapshot, WorldItemProjection } from "../workbenches/ema-formal/ui/src/types.js";

const desk = "study-desk";
const book: WorldItemProjection = {
  revision: 5, worldId: "default_world", itemId: "item:secret-id", name: "短篇集", quantity: 1,
  lifecycle: "active", placementType: "place_surface", placeId: desk, containerId: null,
  holderPersonaId: null, ownerPersonaId: null, legacyObjectId: "obj:short-story-book",
};
const held: WorldItemProjection = {
  ...book, placementType: "actor_held", holderPersonaId: "a", placeId: null,
};
const lamp = {
  ...book, itemId: "item:household:a:lamp", name: "床头灯", legacyObjectId: null, placementRevision: 2,
  allowedUses: ["observe", "take", "place", "use:turn_on", "use:turn_off"],
  meta: { powered: false, note: "secret-meta" }, stateText: "已开启 secret-state", description: "secret-description",
};
function transition(use: string, item = lamp.itemId) {
  return { kind: use.split(":")[0], actionId: `${use}:${item}`, targetItemId: item, label: "secret-label" };
}
const drawer = {
  worldId: "default_world", containerId: "drawer-id", placeId: desk, containerKind: "container_object",
  label: "抽屉", accessPolicy: "owner_only", ownerPersonaId: "a", isOpen: true, revision: 5,
} as const;
const observation = {
  targetRef: drawer.containerId, personaId: "a", observedRevision: 5, status: "observed",
  snapshot: { name: "旧藏品", count: 90210 }, evidenceId: "secret-evidence",
} as const;

function snapshot(overrides: Partial<KernelSnapshot> = {}): KernelSnapshot {
  return {
    presence: { personaId: "a", currentLocationId: desk, posture: "idle", enabled: true,
      factToken: "local", authorityEpoch: 1, runtimeGeneration: 1 },
    opportunity: {
      currentLocation: { placeId: desk, name: "书房", description: "摆着台灯、笔记本和未读完的短篇书。" },
      allowedTransitions: ["take", "use", "place", "observe", "activity"].map(kind => ({
        kind, label: "旧书操作", actionId: kind === "activity" ? "action:read_book" : `${kind}:item:secret-id`,
      })),
    },
    goals: [], proposals: [], episodes: [], recentEvents: [],
    guardSummary: { totalRecords: 0, completed: 0, deliveryUnknown: 0, leased: 0, needsAttentionActivities: 0 },
    heldItems: [], placeItems: [], authorizedContainers: [], itemObservations: [],
    ...overrides,
  } as KernelSnapshot;
}

let items: typeof import("../workbenches/ema-formal/ui/src/item-view.js");
let kernel: typeof import("../workbenches/ema-formal/ui/src/kernel.js");
let app: typeof import("../workbenches/ema-formal/ui/src/state.js");
const node = () => ({ innerHTML: "", textContent: "", style: {}, hidden: false, querySelectorAll: () => [],
  classList: { add() {}, remove() {} }, addEventListener() {} });
const elements = new Map<string, ReturnType<typeof node>>();
const chat = "quick-prompts-row-items";
const world = "kernel-objects-list-items";
const html = (id = chat) => elements.get(id)!.innerHTML;
const request = vi.fn();
let stream: Stream;
class Stream extends EventTarget {
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 1;
  onopen?: () => void;
  onerror?: () => void;
  constructor() { super(); stream = this; }
  close() { this.readyState = 2; }
  hint(revision: number) {
    this.dispatchEvent(new MessageEvent("invalidate", { data: JSON.stringify({ revision, personaId: "a",
      factToken: "secret-token", heldItems: [book] }) }));
  }
}
function response(revision: number, snap = snapshot(), killSwitches?: Record<string, boolean>) {
  return { ok: true, json: async () => ({ ok: true, personaId: snap.presence.personaId, revision, snapshot: snap, killSwitches }) };
}

beforeAll(async () => {
  for (const id of [chat, world, "kernel-presence-cards", "kernel-fact-token", "kernel-transitions",
    "kernel-goals-list", "kernel-proposals-list", "kernel-episodes-list", "kernel-events-list",
    "kernel-guard-summary", "kernel-objects-list", "kernel-objects-place-meta", "world-stage-controls"]) {
    elements.set(id, node());
  }
  vi.stubGlobal("window", { location: { pathname: "/" } });
  vi.stubGlobal("document", { getElementById: (id: string) => elements.get(id) ?? null, querySelectorAll: () => [] });
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("EventSource", Stream);
  app = await import("../workbenches/ema-formal/ui/src/state.js");
  items = await import("../workbenches/ema-formal/ui/src/item-view.js");
  const { WorldStageController } = await import("../workbenches/ema-formal/ui/src/world-stage.js");
  // Map asset loading is independent of the snapshot request under test.
  vi.spyOn(WorldStageController.prototype as any, "ensureMapLoaded").mockResolvedValue(undefined);
  kernel = await import("../workbenches/ema-formal/ui/src/kernel.js");
});
afterAll(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("S5 C03 · read-only authorized projections", () => {
  it("shows projected power and only current, item-specific choices, never a remote control", () => {
    const s = snapshot({ placeItems: [lamp] });
    const show = () => items.itemView(s, "a")!.html;
    s.opportunity.allowedTransitions = [transition("use:turn_on"), transition("take"), transition("use:turn_off")];
    expect(show()).toContain("书房：床头灯（已关闭）");
    expect(show()).toContain("角色可选：开启、拿起");
    expect(show()).not.toMatch(/已开启|、关闭|secret|item:|use:|button|input|data-/);

    s.placeItems = [{ ...lamp, revision: 6, meta: { powered: true } }];
    s.opportunity.allowedTransitions = [transition("use:turn_off")];
    expect(show()).toContain("床头灯（已开启） · 书房 · 角色可选：关闭");
    expect(show()).not.toMatch(/已关闭|拿起|角色可选：开启/);
    s.opportunity.allowedTransitions = [
      { ...transition("use:turn_off"), targetItemId: "other" },
      { ...transition("use:turn_off", "other"), targetItemId: lamp.itemId },
      { ...transition("use:turn_off"), kind: "activity" }, transition("use:sit"),
    ];
    expect(show()).toContain("床头灯（已开启）");
    expect(show()).not.toContain("角色可选");
  });

  it("keeps the current switch state but drops choices for a stale or hidden target", () => {
    const surface = { ...drawer, containerKind: "place_surface" as const, label: "起居休息区" };
    const s = snapshot({ authorizedContainers: [surface], placeItems: [{ ...lamp, containerId: surface.containerId }] });
    const on = { ...transition("use:turn_on"), targetLocationId: desk, targetContainerId: surface.containerId,
      itemRevision: lamp.revision, placementRevision: lamp.placementRevision, containerRevision: surface.revision };
    const show = () => items.itemView(s, "a")!.html;
    s.opportunity.allowedTransitions = [on];
    expect(show()).toContain("床头灯（已关闭） · 书房 · 起居休息区 · 角色可选：开启");
    s.opportunity.allowedTransitions = [
      { ...on, targetLocationId: "balcony" }, { ...on, targetContainerId: "other" },
      { ...on, itemRevision: 4 }, { ...on, placementRevision: 1 }, { ...on, containerRevision: 4 },
    ];
    expect(show()).toContain("床头灯（已关闭）");
    expect(show()).not.toContain("角色可选");
    s.opportunity.allowedTransitions = [on];
    s.authorizedContainers = [{ ...surface, ownerPersonaId: "b" }];
    expect(show()).not.toMatch(/床头灯|起居休息区|开启|关闭/);
  });

  it("lists carried uses once without revealing destinations or inferring power from unrelated metadata", () => {
    const cup = { ...held, name: "水杯", allowedUses: ["place", "use:lift_cup", "use:secret"], meta: { powered: true } };
    const s = snapshot({ heldItems: [cup], authorizedContainers: [drawer], itemObservations: [observation] });
    const place = { ...transition("place", cup.itemId), targetContainerId: drawer.containerId };
    s.opportunity.allowedTransitions = [place, place, transition("use:lift_cup", cup.itemId), transition("use:secret", cup.itemId)];
    const show = () => items.itemView(s, "a")!.html;
    expect(show()).toContain("水杯 · 随身携带 · 书房 · 角色可选：举杯、放下");
    expect(show()).not.toMatch(/已开启|放下、放下|secret|drawer-id/);
    s.authorizedContainers = [];
    expect(show()).not.toMatch(/放下|抽屉/);
    s.heldItems = [{ ...cup, ownerPersonaId: "b" }];
    expect(show()).not.toMatch(/水杯|举杯/);
  });

  it("ignores missing or malformed power, cached descriptions and private locations", () => {
    const s = snapshot();
    s.opportunity.allowedTransitions = [transition("use:turn_on")];
    const show = () => items.itemView(s, "a")!.html;
    for (const meta of [undefined, { powered: "false" }, { powered: 0 }]) {
      s.placeItems = [{ ...lamp, meta }];
      expect(show()).toContain("书房：床头灯");
      expect(show()).not.toMatch(/开启|关闭|secret/);
    }
    s.placeItems = [lamp];
    s.heldItems = [held];
    s.opportunity.currentLocation.isPrivate = true;
    expect(show()).toContain("随身：短篇集");
    expect(show()).not.toMatch(/床头灯|书房|开启|关闭|secret/);
  });

  it("shows the same instance only once when carried, moved or put down, without inventing a table", () => {
    const show = (s: KernelSnapshot) => items.itemView(s, "a")!.html;
    expect(show(snapshot({ placeItems: [book] }))).toContain("书房：短篇集");
    const carrying = show(snapshot({ placeItems: [book], heldItems: [held] }));
    expect(carrying).toContain("随身：短篇集");
    expect(carrying).not.toContain("书房：短篇集");
    const next = snapshot({ heldItems: [held] });
    next.presence.currentLocationId = "balcony";
    next.opportunity.currentLocation = { placeId: "balcony", name: "阳台", description: "" };
    expect(show(next)).toContain("随身携带 · 阳台");
    next.heldItems = [];
    next.placeItems = [{ ...book, placeId: "balcony" }];
    expect(show(next)).toContain("阳台：短篇集");
    expect(show(next)).not.toMatch(/随身：短篇集|小桌|书房|secret|button|input/);
  });

  it("does not derive items from stale observations, hidden containers, other actors or metadata", () => {
    const s = snapshot({ authorizedContainers: [drawer], placeItems: [
      { ...book, placementType: "container_object", containerId: drawer.containerId },
      { ...book, itemId: "x", name: "私物", ownerPersonaId: "b" },
      { ...book, itemId: "y", name: "远处", placeId: "balcony" },
      { ...book, itemId: "z", name: "别处", worldId: "other" },
    ], heldItems: [{ ...held, holderPersonaId: "b", name: "他人随身" }] });
    const show = () => items.itemView(s, "a")!.html;
    expect(show()).toContain("尚未查看");
    for (const obs of [{ ...observation, status: "stale" as const }, { ...observation, observedRevision: 4 }]) {
      s.itemObservations = [obs];
      expect(show()).toContain("需重新查看");
      expect(show()).not.toMatch(/短篇集|旧藏品|90210|secret|私物|他人随身|远处|别处/);
    }
    s.itemObservations = [{ ...observation, personaId: "b" }];
    expect(show()).not.toContain("短篇集");
    s.itemObservations = [observation];
    expect(show()).toContain("短篇集 · 书房 · 抽屉");
    expect(show()).not.toMatch(/旧藏品|90210|secret|drawer-id/);
    s.authorizedContainers = [{ ...drawer, isOpen: false }];
    expect(show()).not.toContain("短篇集");
    s.authorizedContainers = [];
    expect(show()).not.toMatch(/短篇集|抽屉/);
    expect(items.itemView(s, "b")).toBeNull();
  });

  it("uses only a matching observation revision for an item still present in the authorized projection", () => {
    const s = snapshot({ heldItems: [held], itemObservations: [{ ...observation, targetRef: held.itemId }] });
    expect(items.itemView(s, "a")?.html).toContain("已查看");
    s.heldItems = [{ ...held, revision: 6 }];
    expect(items.itemView(s, "a")?.html).toContain("需重新查看");
    s.heldItems = [];
    expect(items.itemView(s, "a")?.html).not.toMatch(/查看|短篇集|旧藏品|90210|secret/);
  });

  it("supports legacy/empty snapshots, private locations and escaped display names", () => {
    const s = snapshot({ heldItems: undefined, placeItems: undefined, itemObservations: undefined });
    expect(items.itemView(s, "a")).toBeNull();
    expect(items.itemView(snapshot(), "a")?.html).toContain("暂无可见物品");
    s.placeItems = [{ ...book, name: "<img onerror='x'>" }];
    expect(items.itemView(s, "a")?.html).toContain("&lt;img");
    s.opportunity.currentLocation.isPrivate = true;
    expect(items.itemView(s, "a")?.html).not.toContain("img");
  });

  it("shows only authorized reading light and escaped progress, even without an item list", () => {
    const readingContext = { lit: false, progressText: "《短篇集》累计读过 2 次，未确认读完。当前光线不足，无法继续阅读。",
      note: "secret-note", activityId: "secret-activity" };
    const s = snapshot({ readingContext, heldItems: undefined, placeItems: undefined, itemObservations: undefined });
    const show = () => items.itemView(s, "a")?.html;
    expect(show()).toContain(readingContext.progressText);
    expect(show()?.match(/光线不足/g)).toHaveLength(1);
    expect(show()).not.toMatch(/已读完|secret|未知|button/);
    s.readingContext = { lit: true, progressText: "读过 <b>一段</b>" };
    expect(show()).toContain("光线充足");
    expect(show()).toContain("&lt;b&gt;一段&lt;/b&gt;");
    expect(show()).not.toMatch(/<b>|光线不足|已读完/);
    expect(items.itemView(s, "b")).toBeNull();
    s.opportunity.currentLocation.isPrivate = true;
    expect(show()).toBeUndefined();
    s.opportunity.currentLocation.isPrivate = false;
    s.presence.posture = "sleeping";
    expect(show()).toBeUndefined();
    s.presence.posture = "idle";
    s.readingContext = { lit: "false" as unknown as boolean, progressText: "secret" };
    expect(show()).toBeUndefined();
  });

  it("does not infer progress from a lamp, a book, or a stale reading choice", () => {
    const s = snapshot({ readingContext: { lit: false }, placeItems: [lamp, { ...book, allowedUses: ["use:read"] }] });
    s.opportunity.allowedTransitions = [transition("use:read", book.itemId)];
    const show = () => items.itemView(s, "a")!.html;
    expect(show()).toContain("光线不足");
    expect(show()).not.toMatch(/角色可选：阅读|读完|读过/);
    s.readingContext = { lit: true };
    expect(show()).toContain("光线充足");
    expect(show()).toContain("角色可选：阅读");
    delete s.readingContext;
    expect(show()).not.toMatch(/光线|读完|读过/);
  });

  it("renders the real world controls without old desk text, legacy objects or item write buttons", async () => {
    app.state.step = "kernel";
    app.state.currentId = "a";
    const obj = { objectId: "obj:short-story-book", name: "旧物", placeId: desk, description: "", stateText: "", interactionCount: 0 };
    const s = snapshot({ heldItems: [held], placeItems: [lamp], objects: [obj, { ...obj, objectId: "other", projectionOnly: true }] });
    s.opportunity.allowedTransitions.push(transition("use:turn_on"));
    request.mockResolvedValueOnce(response(10, s));
    await kernel.loadKernelSnapshot(true);
    expect(html(world)).toContain("随身：短篇集");
    expect(html(world)).toContain("床头灯（已关闭） · 书房 · 角色可选：开启");
    expect(html(world)).toBe(html());
    expect(html("kernel-transitions")).not.toMatch(/旧书操作|secret/);
    expect(html("kernel-objects-list")).not.toMatch(/旧物|data-object-interact/);
    expect(html("kernel-presence-cards")).not.toContain("未读完");
    expect(elements.get("kernel-objects-place-meta")?.textContent).not.toContain("短篇");
  });

  it("clears reading on a new snapshot and keeps invitation consent separate from reading progress", async () => {
    kernel.clearKernelPersona();
    app.state.step = "kernel";
    app.state.currentId = "a";
    const proposal = { proposalId: "p1", title: "要不要带短篇集去阳台读一会儿？读过后放回书桌。",
      suggestedActionId: "journey:balcony-reading", status: "pending" };
    const list = () => html("kernel-proposals-list");
    request.mockClear().mockResolvedValueOnce(response(1, snapshot({ proposals: [proposal],
      readingContext: { lit: false, progressText: "昨天读了 1 次，未确认读完。" } })));
    await kernel.loadKernelSnapshot(true);
    expect(html()).toBe(html(world));
    expect(html()).toContain("昨天读了 1 次");
    expect(list()).toContain(proposal.title);
    for (const decision of ["accept", "reschedule", "reject"]) {
      expect(list()).toContain(`data-prop-dec="${decision}"`);
    }
    request.mockResolvedValueOnce(response(2, snapshot({ proposals: [{ ...proposal, status: "accepted", rescheduledNote: "secret" }] })));
    await kernel.loadKernelSnapshot(true);
    expect(list()).toContain("已接受");
    expect(list()).not.toMatch(/已读完|secret|data-prop-dec/);
    for (const id of [chat, world]) expect(html(id)).not.toMatch(/光线|昨天读了|读完/);
    expect(request.mock.calls.every(([url]) => url.endsWith("/kernel/snapshot?id=a"))).toBe(true);
  });

  it("drops stale invitations and reading data on revocation without hiding unrelated proposals", async () => {
    kernel.clearKernelPersona();
    app.state.step = "use";
    app.state.currentId = "a";
    const invite = { personaId: "a", proposalId: "p1", title: "要不要带短篇集去阳台读一会儿？",
      suggestedActionId: "journey:balcony-reading", status: "rescheduled" };
    const s = snapshot({ readingContext: { lit: true, progressText: "昨天读了 1 次。" }, proposals: [invite,
      { ...invite, personaId: "b", title: "secret-invitation" },
      { ...invite, proposalId: "p2", title: "泡茶", suggestedActionId: "action:brew_tea" }] });
    const list = () => html("kernel-proposals-list");
    request.mockResolvedValueOnce(response(1, s)).mockResolvedValueOnce(response(2, s, { s5_reality_projection: true }));
    await kernel.loadKernelSnapshot(true);
    expect(list()).toContain("已改期");
    expect(list()).not.toContain("secret");
    expect(html()).toContain("昨天读了 1 次");
    await kernel.loadKernelSnapshot(true);
    expect(list()).toContain("泡茶");
    expect(list()).not.toMatch(/短篇集|secret|p1/);
    expect(html()).toBe("");
    expect(html(world)).toBe("");
    kernel.clearKernelPersona();
    expect(list()).toBe("");
  });

  it("hides the room projection on a remote map and drops stale scene shortcuts", async () => {
    const { WorldStageController, FURNITURE_KERNEL_OBJECT_MAP } = await import("../workbenches/ema-formal/ui/src/world-stage.js");
    expect(FURNITURE_KERNEL_OBJECT_MAP.wall_decor).toBeUndefined();
    expect(FURNITURE_KERNEL_OBJECT_MAP.desk).toBeUndefined();
    const stage = new WorldStageController({ onInteractObject: vi.fn(), onMoveTo: vi.fn() });
    const s = snapshot({ heldItems: [held], readingContext: { lit: true } });
    // Exercise the actual controls renderer without loading external scene assets or timers.
    const room = stage as any;
    room.snapshot = s;
    room.viewedPlaceId = desk;
    room.viewedMapId = "bedroom";
    room.cache.set("bedroom", { scene: { controls: [
      { kind: "event", id: "read_bedroom", label: "旧快捷阅读" },
      { kind: "kernel_interact", objectId: "obj:short-story-book", label: "旧书热点" },
    ] } });
    stage.setItemView(items.itemView(s, "a"));
    room.renderControls();
    expect(html("world-stage-controls")).toContain("短篇集");
    expect(html("world-stage-controls")).toContain("光线充足");
    expect(html("world-stage-controls")).not.toMatch(/旧快捷阅读|旧书热点|data-stage-ctrl/);
    room.viewedPlaceId = "balcony";
    room.renderControls();
    expect(html("world-stage-controls")).not.toMatch(/短篇集|光线/);
  });

  it("invalidates synchronously, coalesces out-of-order hints, reloads on reconnect and fences actor switches", async () => {
    kernel.clearKernelPersona();
    app.state.step = "kernel";
    app.state.currentId = "a";
    request.mockClear().mockResolvedValueOnce(response(10, snapshot({ heldItems: [held], placeItems: [lamp],
      readingContext: { lit: true, progressText: "昨天读了 1 次。" } })));
    await kernel.loadKernelSnapshot(true);
    expect(html()).toContain("随身：短篇集");
    expect(html()).toContain("床头灯（已关闭）");
    expect(html()).toContain("昨天读了 1 次");
    app.state.step = "use";
    const pending = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(response(13));
    stream.hint(13);
    expect(html()).toBe("");
    stream.hint(11);
    pending.resolve(response(12, snapshot({ heldItems: [held] })));
    await vi.waitFor(() => expect(html()).toContain("暂无可见物品"));
    expect(html()).not.toMatch(/短篇集|床头灯|已关闭|光线|昨天读了|secret/);
    stream.onerror?.();
    expect(html()).toBe("");
    request.mockResolvedValueOnce(response(9)).mockResolvedValueOnce(response(14, snapshot({ placeItems: [book] })));
    stream.onopen?.();
    await vi.waitFor(() => expect(html()).toContain("书房：短篇集"));
    const late = Promise.withResolvers<ReturnType<typeof response>>();
    request.mockReturnValueOnce(late.promise);
    const loading = kernel.loadKernelSnapshot();
    kernel.clearKernelPersona();
    app.state.currentId = "b";
    expect(html(world)).toBe("");
    request.mockResolvedValueOnce(response(15, snapshot({ heldItems: [held] })));
    await kernel.loadKernelSnapshot();
    late.resolve(response(16, snapshot({ heldItems: [held] })));
    await loading;
    expect(html()).toBe("");
    for (const [url, init] of request.mock.calls) {
      expect(url).toMatch(/\/kernel\/snapshot\?id=[ab]$/);
      expect(init.method).toBeUndefined();
    }
  });

  it("renders S5.5 Batch 1 consumable/flower labels, placeSources states, and new place map labels", async () => {
    const bakery = "midnight-bakery";
    const croissant: WorldItemProjection = {
      ...book,
      itemId: "item:acquired:croissant:1",
      name: "牛角面包",
      legacyObjectId: null,
      allowedUses: ["observe", "take", "place", "use:eat"],
    };
    const cocoa: WorldItemProjection = {
      ...book,
      itemId: "item:acquired:cocoa:1",
      name: "热可可",
      legacyObjectId: null,
      allowedUses: ["observe", "take", "place", "use:drink"],
    };
    const flower: WorldItemProjection = {
      ...book,
      itemId: "item:acquired:chamomile:1",
      name: "洋甘菊鲜花",
      legacyObjectId: null,
      allowedUses: ["observe", "take", "place", "use:arrange_flower"],
    };

    const s = snapshot({
      presence: {
        personaId: "a",
        currentLocationId: bakery,
        posture: "idle",
        enabled: true,
        factToken: "bakery-1",
        authorityEpoch: 1,
        runtimeGeneration: 1,
      },
      opportunity: {
        currentLocation: { placeId: bakery, name: "深夜面包房", description: "暖黄橱窗里摆着现烤牛角面包。" },
        allowedTransitions: [
          { kind: "use", actionId: `use:eat:${croissant.itemId}`, targetItemId: croissant.itemId, targetLocationId: bakery, label: "eat" },
          { kind: "use", actionId: `use:drink:${cocoa.itemId}`, targetItemId: cocoa.itemId, targetLocationId: bakery, label: "drink" },
          { kind: "use", actionId: `use:arrange_flower:${flower.itemId}`, targetItemId: flower.itemId, targetLocationId: bakery, label: "arrange" },
          { kind: "acquire", actionId: "acquire:src:bakery:croissant", targetLocationId: bakery, label: "取得牛角面包" },
        ],
      },
      placeItems: [
        { ...croissant, placeId: bakery },
        { ...cocoa, placeId: bakery },
        { ...flower, placeId: bakery },
      ],
      placeSources: [
        {
          sourceId: "src:bakery:croissant",
          placeId: bakery,
          displayName: "牛角面包",
          itemName: "牛角面包",
          category: "food",
          unit: "个",
          servings: 1,
          dailyQuota: 3,
          remainingStock: 3,
          opensHour: 18,
          closesHour: 2,
          isOpen: true,
          reasonCode: "OK",
          dayDate: "2026-12-16",
          description: "酥脆牛角面包",
        },
        {
          sourceId: "src:bakery:cocoa",
          placeId: bakery,
          displayName: "热可可",
          itemName: "热可可",
          category: "drink",
          unit: "杯",
          servings: 1,
          dailyQuota: 2,
          remainingStock: 0,
          opensHour: 18,
          closesHour: 2,
          isOpen: true,
          reasonCode: "SOURCE_SOLD_OUT",
          dayDate: "2026-12-16",
          description: "浓醇热可可",
        },
        {
          sourceId: "src:market:salmon",
          placeId: "corner-market",
          displayName: "新鲜三文鱼",
          itemName: "新鲜三文鱼",
          category: "ingredient",
          unit: "份",
          servings: 1,
          dailyQuota: 2,
          remainingStock: 2,
          opensHour: 7,
          closesHour: 21,
          isOpen: false,
          reasonCode: "SOURCE_CLOSED",
          dayDate: "2026-12-16",
          description: "远程地点不应在此渲染",
        },
      ],
    });

    const rendered = items.itemView(s, "a")!.html;
    expect(rendered).toContain("牛角面包 · 深夜面包房 · 角色可选：品尝享用");
    expect(rendered).toContain("热可可 · 深夜面包房 · 角色可选：饮用");
    expect(rendered).toContain("洋甘菊鲜花 · 深夜面包房 · 角色可选：插花装饰");
    expect(rendered).toContain("供应 · 牛角面包（余 3 份，营业中） · 角色可选：获取/购买");
    expect(rendered).toContain("供应 · 热可可（今日已售罄）");
    expect(rendered).not.toMatch(/新鲜三文鱼|src:|item:|button|input|data-/);

    // Closed shop status
    s.placeSources = [
      {
        sourceId: "src:market:salmon",
        placeId: "corner-market",
        displayName: "新鲜三文鱼",
        itemName: "新鲜三文鱼",
        category: "ingredient",
        unit: "份",
        servings: 1,
        dailyQuota: 2,
        remainingStock: 2,
        opensHour: 7,
        closesHour: 21,
        isOpen: false,
        reasonCode: "SOURCE_CLOSED",
        dayDate: "2026-12-16",
        description: "街角小市集供应",
      },
    ];
    s.presence.currentLocationId = "corner-market";
    s.opportunity.currentLocation = { placeId: "corner-market", name: "街角小市集", description: "街角小市集" };
    s.opportunity.allowedTransitions = [];
    const closedRendered = items.itemView(s, "a")!.html;
    expect(closedRendered).toContain("供应 · 新鲜三文鱼（已打烊）");
    expect(closedRendered).not.toContain("获取/购买");

    // WorldStageController resolves corner-market / town-park / seaside-cafe without falling back to living
    const { WorldStageController } = await import("../workbenches/ema-formal/ui/src/world-stage.js");
    const stage = new WorldStageController({ onInteractObject: vi.fn(), onMoveTo: vi.fn() }) as any;
    stage.snapshot = snapshot({
      places: [
        { placeId: "home-living-room", name: "客厅", connections: ["lighthouse-square"], regionId: "town" },
        { placeId: "lighthouse-square", name: "灯塔广场", connections: ["home-living-room", "corner-market", "town-park", "seaside-cafe"], regionId: "town" },
        { placeId: "corner-market", name: "街角小市集", connections: ["lighthouse-square"], regionId: "town" },
        { placeId: "town-park", name: "街角公园", connections: ["lighthouse-square"], regionId: "town" },
        { placeId: "seaside-cafe", name: "海边咖啡馆", connections: ["lighthouse-square"], regionId: "coast" },
      ],
    });
    expect(stage.resolveMapForPlace("corner-market")).toMatchObject({ id: "corner-market", kernelPlaceId: "corner-market", label: "街角小市集", icon: "🧺" });
    expect(stage.resolveMapForPlace("town-park")).toMatchObject({ id: "town-park", kernelPlaceId: "town-park", label: "街角公园", icon: "🌳" });
    expect(stage.resolveMapForPlace("seaside-cafe")).toMatchObject({ id: "seaside-cafe", kernelPlaceId: "seaside-cafe", label: "海边咖啡馆", icon: "☕" });
  });

  it("renders S5.5 Batch 2 weather, wornItems, beverage temperatures, recipes, and corner-market switching", async () => {
    const now = Date.now();
    const kitchen = "kitchen";
    const coat: WorldItemProjection = {
      ...book,
      itemId: "item:wearable:trench-coat",
      name: "浅米色风衣",
      legacyObjectId: null,
      placementType: "actor_worn",
      holderPersonaId: "a",
      placeId: null,
      allowedUses: ["observe", "take", "place", "wear", "takeoff"],
    };
    const umbrella: WorldItemProjection = {
      ...held,
      itemId: "item:gear:clear-umbrella",
      name: "透明长柄雨伞",
      legacyObjectId: null,
      allowedUses: ["observe", "take", "place", "use:open_umbrella", "use:close_umbrella"],
      meta: { umbrellaOpen: false },
    };
    const hotTea: WorldItemProjection = {
      ...held,
      itemId: "item:crafted:hot-tea:1",
      name: "一壶热乌龙茶",
      quantity: 2,
      legacyObjectId: null,
      allowedUses: ["observe", "take", "place", "use:drink"],
      meta: { brewedAtMs: now - 5 * 60_000 },
    };
    const warmMilk: WorldItemProjection = {
      ...book,
      itemId: "item:crafted:warm-milk:1",
      name: "一杯温牛奶",
      legacyObjectId: null,
      placeId: kitchen,
      allowedUses: ["observe", "take", "place", "use:drink"],
      meta: { brewedAtMs: now - 45 * 60_000 },
    };
    const coldTea: WorldItemProjection = {
      ...book,
      itemId: "item:crafted:cold-tea:1",
      name: "冰掉的乌龙茶",
      legacyObjectId: null,
      placeId: kitchen,
      allowedUses: ["observe", "take", "place", "use:drink"],
      meta: { brewedAtMs: now - 120 * 60_000 },
    };
    const cardigan: WorldItemProjection = {
      ...book,
      itemId: "item:wearable:knit-cardigan",
      name: "厚针织开衫",
      legacyObjectId: null,
      placeId: kitchen,
      allowedUses: ["observe", "take", "place", "wear", "takeoff"],
    };

    const s = snapshot({
      presence: {
        personaId: "a",
        currentLocationId: kitchen,
        posture: "idle",
        enabled: true,
        factToken: "kitchen-1",
        authorityEpoch: 1,
        runtimeGeneration: 1,
      },
      opportunity: {
        currentLocation: { placeId: kitchen, name: "厨房", description: "暖灯照着料理台。" },
        allowedTransitions: [
          { kind: "takeoff", actionId: `takeoff:${coat.itemId}`, targetItemId: coat.itemId, targetLocationId: kitchen, label: "脱下" },
          { kind: "use", actionId: `use:open_umbrella:${umbrella.itemId}`, targetItemId: umbrella.itemId, targetLocationId: kitchen, label: "撑开" },
          { kind: "wear", actionId: `wear:${cardigan.itemId}`, targetItemId: cardigan.itemId, targetLocationId: kitchen, label: "穿上" },
          { kind: "craft", actionId: "craft:recipe:pan-seared-salmon", targetLocationId: kitchen, label: "香煎三文鱼" },
        ],
      },
      worldWeather: {
        condition: "rainy",
        temperature: "cool",
        summary: "下雨，气温微凉，出门记得带伞",
        isRainy: true,
        isChilly: true,
      },
      heldItems: [umbrella, hotTea],
      wornItems: [coat],
      placeItems: [warmMilk, coldTea, cardigan],
      availableRecipes: [
        {
          recipeId: "recipe:pan-seared-salmon",
          actionId: "craft:recipe:pan-seared-salmon",
          displayName: "香煎三文鱼",
          outputName: "香煎三文鱼",
          outputCategory: "food",
          outputServings: 1,
          placeId: kitchen,
          available: true,
          craftable: true,
          atRequiredPlace: true,
          missingIngredients: [],
          requiredIngredients: [{ name: "新鲜三文鱼", requiredQuantity: 1, availableQuantity: 1 }],
        },
        {
          recipeId: "recipe:hot-tea",
          actionId: "craft:recipe:hot-tea",
          displayName: "泡一壶热乌龙茶",
          outputName: "一壶热乌龙茶",
          outputCategory: "drink",
          outputServings: 2,
          placeId: kitchen,
          available: false,
          craftable: false,
          atRequiredPlace: true,
          missingIngredients: ["乌龙茶叶"],
          requiredIngredients: [{ name: "乌龙茶叶", requiredQuantity: 1, availableQuantity: 0 }],
        },
      ],
    });

    const rendered = items.itemView(s, "a")!.html;
    expect(rendered).toContain("<strong>天气</strong> · 下雨，气温微凉，出门记得带伞");
    expect(rendered).toContain("穿着：浅米色风衣");
    expect(rendered).toContain("浅米色风衣 · 穿着中 · 厨房 · 角色可选：脱下");
    expect(rendered).toContain("透明长柄雨伞（已收起） · 随身携带 · 厨房 · 角色可选：撑开雨伞");
    expect(rendered).toContain("一壶热乌龙茶 × 2（热腾腾）");
    expect(rendered).toContain("一杯温牛奶（温热）");
    expect(rendered).toContain("冰掉的乌龙茶（已放凉）");
    expect(rendered).toContain("厚针织开衫 · 厨房 · 角色可选：穿上");
    expect(rendered).toContain("厨房 · 可制作：香煎三文鱼 · 角色可选：制作/冲泡");
    expect(rendered).toContain("厨房 · 缺材料：乌龙茶叶（泡一壶热乌龙茶）");
    expect(rendered).not.toMatch(/item:|recipe:|use:|wear:|craft:|button|input|data-/);

    // corner-market switching & Batch 2 posture/reaction mapping in WorldStageController
    const { WorldStageController } = await import("../workbenches/ema-formal/ui/src/world-stage.js");
    const stage = new WorldStageController({ onInteractObject: vi.fn(), onMoveTo: vi.fn() }) as any;
    stage.selectMap("corner-market", true);
    expect(stage.viewedMapId).toBe("corner-market");
    expect(stage.viewedPlaceId).toBe("corner-market");

    stage.setLastAction("wear:item:wearable:trench-coat");
    expect(stage.behaviorId).toBe("wear");
    stage.setLastAction("craft:recipe:pan-seared-salmon");
    expect(stage.behaviorId).toBe("craft");
    stage.setLastAction("use:open_umbrella:item:gear:clear-umbrella");
    expect(stage.behaviorId).toBe("open_umbrella");
    stage.setLastAction("takeoff:item:wearable:trench-coat");
    expect(stage.behaviorId).toBe("takeoff");
  });

  it("renders recent setback/highlight experiences (filtering thoughts) and activeGoals without numeric or ID leaks", async () => {
    const now = Date.now();
    const s = snapshot({
      places: [
        { placeId: desk, name: "书房", isPrivate: false },
        { placeId: "private-vault", name: "隐私储物间", isPrivate: true },
      ],
      goals: [
        {
          goalId: "goal-salmon-1",
          title: "去街角小市集买新鲜三文鱼",
          status: "active",
          progressCount: 0,
          targetCount: 1,
          targetPlaceId: "corner-market",
          lastFeedback: "兴冲冲去了街角小市集，但今天的三文鱼已经卖完了",
        },
        {
          goalId: "goal-done-1",
          title: "已完成的心愿不应该出现",
          status: "completed",
          progressCount: 1,
          targetCount: 1,
        },
      ],
      recentExperiences: [
        {
          experienceId: "exp_thought_draft",
          personaId: "a",
          kind: "thought",
          placeId: "corner-market",
          summary: "内心念头：想去街角小市集买三文鱼",
          subjectiveNote: "secret-subjective-thought",
          occurredAt: now + 300,
        },
        {
          experienceId: "exp_private_setback",
          personaId: "a",
          kind: "setback",
          placeId: "private-vault",
          summary: "隐私地点的小遗憾不应该泄露",
          occurredAt: now + 250,
        },
        {
          experienceId: "exp_highlight_old",
          personaId: "a",
          kind: "highlight",
          placeId: "town-park",
          summary: "在街角公园吹了会儿晚风",
          occurredAt: now + 50,
        },
        {
          experienceId: "exp_setback_recent",
          personaId: "a",
          kind: "setback",
          reasonCode: "SOURCE_SOLD_OUT",
          placeId: "corner-market",
          summary: "兴冲冲去了街角小市集，但今天的三文鱼已经卖完了",
          subjectiveNote: "secret-note-hidden",
          occurredAt: now + 200,
        },
        {
          experienceId: "exp_highlight_recent",
          personaId: "a",
          kind: "highlight",
          placeId: "seaside-cafe",
          summary: "在海边咖啡馆闻到了刚烤好的肉桂卷香气",
          occurredAt: now + 150,
        },
      ],
    });
    s.opportunity.allowedTransitions = [
      {
        kind: "goal",
        actionId: "goal:goal-salmon-1",
        goalId: "goal-salmon-1",
        targetLocationId: "corner-market",
        label: "去「街角小市集」完成：去街角小市集买新鲜三文鱼",
      },
    ];

    const rendered = items.itemView(s, "a")!.html;
    expect(rendered).toContain("在意的事 · 去街角小市集买新鲜三文鱼");
    expect(rendered).toContain("角色可选：前往达成目标");
    expect(rendered).toContain("经历 · 兴冲冲去了街角小市集，但今天的三文鱼已经卖完了");
    expect(rendered).toContain("经历 · 在海边咖啡馆闻到了刚烤好的肉桂卷香气");
    expect(rendered).not.toContain("在街角公园吹了会儿晚风");
    expect(rendered).not.toContain("内心念头");
    expect(rendered).not.toContain("隐私地点的小遗憾");
    expect(rendered).not.toContain("已完成的心愿不应该出现");
    expect(rendered).not.toMatch(/goal:|goal-salmon-1|exp_|SOURCE_SOLD_OUT|secret-subjective-thought|secret-note-hidden|0\/1/);

    const { WorldStageController } = await import("../workbenches/ema-formal/ui/src/world-stage.js");
    const stage = new WorldStageController({ onInteractObject: vi.fn(), onMoveTo: vi.fn() }) as any;
    stage.setSnapshot(s);
    stage.setLastAction("goal:goal-salmon-1");
    expect(stage.behaviorId).toBe("goal");
  });
});
