import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmaBetaWorldKernelStore,
  provisionFormalLivingWorldInTx,
  type AllowedTransition,
  type SubmitIntentInput,
} from "../src/index.js";

const ATORI = "atori";
const SAKANA = "sakana-kawaii";

let dir: string;
let store: EmaBetaWorldKernelStore;
let db: DatabaseSync;

function openStore() {
  store = new EmaBetaWorldKernelStore(path.join(dir, "world-kernel.sqlite"));
  db = new DatabaseSync(store.dbPath);
}

function closeStore() {
  db.close();
  store.close();
}

function enableS5() {
  store.setKillSwitch("s5_item_writes", false);
  store.setKillSwitch("s5_reality_projection", false);
  store.setKillSwitch("s5_commitment_admission", false);
  store.setKillSwitch("autonomous_cycle", false);
}

function dumpTables() {
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  return Object.fromEntries(
    tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
  );
}

function submitChoice(
  personaId: string,
  actionId: string,
  extra: Partial<SubmitIntentInput> = {},
) {
  const opp = store.computeDecisionOpportunity(personaId);
  const chosen = opp.allowedTransitions.find(
    (t: AllowedTransition) =>
      t.actionId === actionId &&
      (!("targetContainerId" in extra) || t.targetContainerId === extra.targetContainerId),
  );
  if (!chosen) {
    throw new Error(`Choice not offered: ${actionId} at ${opp.currentLocation.placeId}`);
  }
  const receipt = store.submitIntent({
    personaId,
    opportunityId: opp.opportunityId,
    actionId: chosen.actionId,
    targetLocationId: chosen.targetLocationId,
    targetItemId: chosen.targetItemId,
    targetContainerId: chosen.targetContainerId,
    expectedItemRevision: chosen.itemRevision,
    expectedPlacementRevision: chosen.placementRevision,
    expectedContainerRevision: chosen.containerRevision,
    expectedFactToken: opp.factToken,
    expectedGeneration: opp.runtimeGeneration,
    idempotencyKey: randomUUID(),
    ...extra,
  });
  expect(receipt, `${actionId}:${receipt.reasonCode}`).toMatchObject({
    accepted: true,
    replayed: false,
    authorityDelta: 1,
  });
  return receipt;
}

function submitDirect(
  personaId: string,
  actionId: string,
  extra: Partial<SubmitIntentInput> = {},
) {
  const opp = store.computeDecisionOpportunity(personaId);
  return store.submitIntent({
    personaId,
    actionId,
    expectedFactToken: opp.factToken,
    expectedGeneration: opp.runtimeGeneration,
    idempotencyKey: randomUUID(),
    ...extra,
  });
}

function moveTo(personaId: string, targetPlaceId: string, nowMs?: number) {
  const cur = store.ensurePresence(personaId).currentLocationId;
  if (cur === targetPlaceId) return;
  const places = new Map(store.listPlaces({ personaId }).map((p) => [p.placeId, p]));
  const queue: string[][] = [[cur]];
  const visited = new Set<string>([cur]);
  let pathIds: string[] | null = null;
  while (queue.length > 0) {
    const p = queue.shift()!;
    const last = p[p.length - 1]!;
    if (last === targetPlaceId) {
      pathIds = p;
      break;
    }
    const place = places.get(last);
    if (!place) continue;
    for (const n of place.connections) {
      if (!visited.has(n) && places.has(n)) {
        visited.add(n);
        queue.push([...p, n]);
      }
    }
  }
  if (!pathIds) throw new Error(`No path for ${personaId} from ${cur} to ${targetPlaceId}`);
  for (let i = 1; i < pathIds.length; i++) {
    submitChoice(personaId, `move:${pathIds[i]!}`, nowMs !== undefined ? { nowMs } : {});
  }
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-formal-multi-living-"));
  openStore();
});

afterEach(() => {
  vi.useRealTimers();
  closeStore();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("Formal Multi-Persona Living World Provisioning & Isolation", () => {
  it("supports zero-write dryRun, fails closed on kill switches, and exports provisionFormalLivingWorldInTx", () => {
    expect(typeof provisionFormalLivingWorldInTx).toBe("function");
    const bare = dumpTables();

    const preview = store.provisionFormalLivingWorld({
      personas: [
        { personaId: ATORI, displayName: "亚托莉" },
        { personaId: SAKANA, displayName: "小鱼" },
      ],
    });
    expect(preview.dryRun).toBe(true);
    expect(preview.applied).toBe(false);
    expect(preview.status).toBe("preview");
    expect(preview.publicWorld.newPlaceIds).toEqual(
      expect.arrayContaining([
        "corner-market",
        "town-park",
        "midnight-bakery",
        "meadow-greenhouse",
        "seaside-cafe",
      ]),
    );
    expect(preview.publicWorld.newBookIds).toHaveLength(3);
    expect(preview.publicWorld.newOfferingIds).toHaveLength(8);
    expect(preview.personas).toHaveLength(2);
    expect(preview.personas[0]).toMatchObject({
      personaId: ATORI,
      residencePlaceId: "home-living-room",
      kitchenPlaceId: "kitchen",
    });
    expect(preview.personas[1]).toMatchObject({
      personaId: SAKANA,
      residencePlaceId: "residence-sakana-kawaii",
      kitchenPlaceId: "residence-sakana-kawaii",
    });
    expect(preview.personas[1]!.provisionedItemIds).toHaveLength(6);
    expect(dumpTables()).toEqual(bare);

    expect(() =>
      store.provisionFormalLivingWorld({
        personas: [{ personaId: ATORI }],
        dryRun: false,
      }),
    ).toThrow(/KILL_SWITCH_ACTIVE:/);
    expect(dumpTables()).toEqual(bare);
  });

  it("provisions public world, independent residences, 5 containers, wearables, initial foods/books idempotently without resurrecting consumed food", () => {
    enableS5();
    const baseMs = Date.parse("2026-12-17T10:00:00+08:00");
    // Pre-create sakana-kawaii in default home-living-room with 0 committed_events to verify automatic migration
    const preSakana = store.ensurePresence(SAKANA);
    expect(preSakana.currentLocationId).toBe("home-living-room");

    const res = store.provisionFormalLivingWorld({
      personas: [
        { personaId: ATORI, displayName: "亚托莉" },
        { personaId: SAKANA, displayName: "小鱼" },
      ],
      dryRun: false,
      nowMs: baseMs,
    });
    expect(res.dryRun).toBe(false);
    expect(res.applied).toBe(true);
    expect(res.status).toBe("installed");

    // Public places & home-living-room <-> lighthouse-square bidirectional connection
    const home = store.getPlace("home-living-room")!;
    const square = store.getPlace("lighthouse-square")!;
    const bookshop = store.getPlace("bookshop")!;
    const sakanaRes = store.getPlace("residence-sakana-kawaii")!;
    expect(home.connections).toContain("lighthouse-square");
    expect(square.connections).toContain("home-living-room");
    expect(sakanaRes.connections).toEqual(expect.arrayContaining(["lighthouse-square", "bookshop"]));
    expect(square.connections).toContain("residence-sakana-kawaii");
    expect(bookshop.connections).toContain("residence-sakana-kawaii");

    // Sakana migrated from home-living-room into her own residence
    expect(store.ensurePresence(SAKANA).currentLocationId).toBe("residence-sakana-kawaii");
    expect(store.ensurePresence(ATORI).currentLocationId).toBe("home-living-room");

    // Kitchen place resolution
    expect(store.resolveKitchenPlaceId(ATORI)).toBe("kitchen");
    expect(store.resolveKitchenPlaceId(SAKANA)).toBe("residence-sakana-kawaii");

    // Verify containers & items for both personas
    const atoriContainers = store.listAuthorizedContainers(ATORI).map((c) => c.containerId);
    expect(atoriContainers).toEqual(
      expect.arrayContaining([
        "container:kitchen:fridge",
        "container:study:bookshelf",
        "container:living:vase",
        "container:living:entry-rack",
        "container:study:wardrobe",
      ]),
    );
    const sakanaContainers = store.listAuthorizedContainers(SAKANA).map((c) => c.containerId);
    expect(sakanaContainers).toEqual(
      expect.arrayContaining([
        "container:res:sakana-kawaii:fridge",
        "container:res:sakana-kawaii:bookshelf",
        "container:res:sakana-kawaii:wardrobe",
        "container:res:sakana-kawaii:vase",
        "container:res:sakana-kawaii:entry-rack",
      ]),
    );

    const atoriItems = store.listAuthorizedItems(ATORI, { includeUnobservedContainers: true });
    expect(atoriItems.find((i) => i.itemId === "item:prov:atori:fresh-milk")?.quantity).toBe(2);
    expect(atoriItems.find((i) => i.itemId === "item:prov:atori:oolong-tea")?.quantity).toBe(2);
    expect(atoriItems.find((i) => i.itemId === "item:prov:atori:fresh-salmon")?.quantity).toBe(2);
    expect(atoriItems.find((i) => i.itemId === "item:prov:atori:whole-wheat-toast")?.quantity).toBe(3);
    expect(atoriItems.find((i) => i.itemId === "item:prov:atori:honey-cake")?.quantity).toBe(2);
    expect(atoriItems.find((i) => i.itemId === "item:prov:atori:personal-book")?.name).toBe("晨光短篇集");

    const sakanaItems = store.listAuthorizedItems(SAKANA, { includeUnobservedContainers: true });
    expect(sakanaItems.find((i) => i.itemId === "item:prov:sakana-kawaii:fresh-milk")?.quantity).toBe(2);
    expect(sakanaItems.find((i) => i.itemId === "item:prov:sakana-kawaii:oolong-tea")?.quantity).toBe(2);
    expect(sakanaItems.find((i) => i.itemId === "item:prov:sakana-kawaii:fresh-salmon")?.quantity).toBe(2);
    expect(sakanaItems.find((i) => i.itemId === "item:prov:sakana-kawaii:whole-wheat-toast")?.quantity).toBe(3);
    expect(sakanaItems.find((i) => i.itemId === "item:prov:sakana-kawaii:honey-cake")?.quantity).toBe(2);
    expect(sakanaItems.find((i) => i.itemId === "item:prov:sakana-kawaii:personal-book")?.name).toBe("海风漂流日记");
    expect(sakanaItems.find((i) => i.itemId === "item:res:sakana-kawaii:cardigan")?.name).toContain("开衫");
    expect(sakanaItems.find((i) => i.itemId === "item:res:sakana-kawaii:umbrella")?.name).toBe("晴雨折叠伞");

    // Verify provision ledger effect_key
    const ledgerRow = db
      .prepare("SELECT effect_key FROM item_ledger WHERE item_id = ?")
      .get("item:prov:sakana-kawaii:honey-cake") as { effect_key?: string } | undefined;
    expect(ledgerRow?.effect_key).toBe("provision:item:prov:sakana-kawaii:honey-cake");

    // Strict residential isolation: neither can see or enter the other's residence
    expect(store.listPlaces({ personaId: ATORI }).some((p) => p.placeId === "residence-sakana-kawaii")).toBe(false);
    expect(store.listPlaces({ personaId: SAKANA }).some((p) => p.placeId === "home-living-room")).toBe(false);
    expect(store.listPlaces({ personaId: SAKANA }).some((p) => p.placeId === "kitchen")).toBe(false);
    expect(atoriContainers).not.toContain("container:res:sakana-kawaii:fridge");
    expect(sakanaContainers).not.toContain("container:kitchen:fridge");

    // Sakana eats all 2 honey cakes in her residence -> consumed; re-provisioning must NOT resurrect them
    submitChoice(SAKANA, "observe:container:res:sakana-kawaii:fridge", { nowMs: baseMs + 1000 });
    submitChoice(SAKANA, "use:eat:item:prov:sakana-kawaii:honey-cake", { nowMs: baseMs + 2000 });
    submitChoice(SAKANA, "observe:container:res:sakana-kawaii:fridge", { nowMs: baseMs + 2500 });
    submitChoice(SAKANA, "use:eat:item:prov:sakana-kawaii:honey-cake", { nowMs: baseMs + 3000 });
    expect(store.getItemProjection("item:prov:sakana-kawaii:honey-cake")).toBeNull();
    expect(db.prepare("SELECT lifecycle, quantity FROM world_items WHERE item_id = ?").get("item:prov:sakana-kawaii:honey-cake")).toMatchObject({ lifecycle: "consumed", quantity: 0 });

    const replay = store.provisionFormalLivingWorld({
      personas: [
        { personaId: ATORI, displayName: "亚托莉" },
        { personaId: SAKANA, displayName: "小鱼" },
      ],
      dryRun: false,
      nowMs: baseMs + 4000,
    });
    expect(replay.applied).toBe(false);
    expect(replay.status).toBe("unchanged");
    expect(store.getItemProjection("item:prov:sakana-kawaii:honey-cake")).toBeNull();
    expect(db.prepare("SELECT lifecycle, quantity FROM world_items WHERE item_id = ?").get("item:prov:sakana-kawaii:honey-cake")).toMatchObject({ lifecycle: "consumed", quantity: 0 });
  });

  it("crafts all 3 recipes in both atori's kitchen and sakana-kawaii's residence-* kitchen with container overflow", () => {
    enableS5();
    const t0 = Date.parse("2026-12-17T11:00:00+08:00");
    store.provisionFormalLivingWorld({
      personas: [
        { personaId: ATORI, displayName: "亚托莉" },
        { personaId: SAKANA, displayName: "小鱼" },
      ],
      dryRun: false,
      nowMs: t0,
    });

    // Sakana crafts warm-milk, hot-tea, pan-seared-salmon right inside residence-sakana-kawaii
    const snapBefore = store.getSnapshot(SAKANA, { nowMs: t0 });
    expect(snapBefore.availableRecipes?.every((r) => r.available && r.placeId === "residence-sakana-kawaii")).toBe(true);

    const r1 = submitChoice(SAKANA, "craft:recipe:warm-milk", { nowMs: t0 + 1000 });
    expect(r1.item?.name).toBe("一杯温牛奶");
    const r2 = submitChoice(SAKANA, "craft:recipe:hot-tea", { nowMs: t0 + 2000 });
    expect(r2.item?.name).toBe("一壶热乌龙茶");
    const r3 = submitChoice(SAKANA, "craft:recipe:pan-seared-salmon", { nowMs: t0 + 3000 });
    expect(r3.item?.name).toBe("香煎三文鱼");

    // Craft 2 more times so Sakana holds 5 items (MAX_ACQUIRE_HELD_ITEMS), then craft again -> overflows to kitchen counter slot
    submitChoice(SAKANA, "craft:recipe:warm-milk", { nowMs: t0 + 4000 });
    submitChoice(SAKANA, "craft:recipe:hot-tea", { nowMs: t0 + 5000 });
    expect(store.getSnapshot(SAKANA, { nowMs: t0 + 5500 }).heldItems).toHaveLength(5);
    const rOverflow = submitChoice(SAKANA, "craft:recipe:pan-seared-salmon", { nowMs: t0 + 7000 });
    expect(rOverflow.item?.containerId).toBe("slot:household:sakana-kawaii:kitchen");
    expect(rOverflow.item?.placeId).toBe("residence-sakana-kawaii");

    // Cannot craft when away at lighthouse-square
    moveTo(SAKANA, "lighthouse-square", t0 + 8000);
    const awayCraft = submitDirect(SAKANA, "craft:recipe:hot-tea", { nowMs: t0 + 9000 });
    expect(awayCraft.accepted).toBe(false);
    expect(awayCraft.reasonCode).toBe("ACTION_FORBIDDEN_AT_LOCATION");

    // Atori still crafts in "kitchen" as before
    moveTo(ATORI, "kitchen", t0 + 10_000);
    const atoriCraft = submitChoice(ATORI, "craft:recipe:pan-seared-salmon", { nowMs: t0 + 11_000 });
    expect(atoriCraft.accepted).toBe(true);
    expect(atoriCraft.item?.name).toBe("香煎三文鱼");
  });
});

describe("Actor Physiological Needs (actor_needs)", () => {
  it("evaluates lazy hourly drift and updates hunger/fatigue/mood atomically across actions", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = Date.parse("2026-12-17T09:00:00+08:00");
    vi.setSystemTime(t0);
    enableS5();
    store.provisionFormalLivingWorld({
      personas: [{ personaId: SAKANA, displayName: "小鱼" }],
      dryRun: false,
      nowMs: t0,
    });

    const initial = store.getActorNeeds(SAKANA, t0);
    expect(initial).toMatchObject({ hunger: 25, fatigue: 20, mood: 75 });

    // Lazy drift after 2 hours awake: hunger +8, fatigue +6
    const after2h = store.getActorNeeds(SAKANA, t0 + 2 * 3600_000);
    expect(after2h).toMatchObject({ hunger: 33, fatigue: 26, mood: 75 });
    expect(store.getSnapshot(SAKANA, { nowMs: t0 + 2 * 3600_000 }).needs).toEqual(after2h);

    // Move (+3 fatigue, +3 hunger) -> hunger 36, fatigue 29
    const tMove = t0 + 2 * 3600_000;
    vi.setSystemTime(tMove);
    moveTo(SAKANA, "lighthouse-square", tMove);
    expect(store.getActorNeeds(SAKANA, tMove)).toMatchObject({ hunger: 36, fatigue: 29, mood: 75 });

    // Move back to residence (+3 fatigue, +3 hunger) -> hunger 39, fatigue 32
    moveTo(SAKANA, "residence-sakana-kawaii", tMove + 1000);
    expect(store.getActorNeeds(SAKANA, tMove + 1000)).toMatchObject({ hunger: 39, fatigue: 32, mood: 75 });

    // Turn on bedside lamp (works day or night) & read book (+8 mood, +4 fatigue) -> hunger 39, fatigue 36, mood 83
    submitChoice(SAKANA, "use:turn_on:item:household:sakana-kawaii:lamp", { nowMs: tMove + 1500 });
    submitChoice(SAKANA, "observe:container:res:sakana-kawaii:bookshelf", { nowMs: tMove + 2000 });
    vi.setSystemTime(tMove + 3000);
    submitChoice(SAKANA, "use:read:item:prov:sakana-kawaii:personal-book", { nowMs: tMove + 3000 });
    expect(store.getActorNeeds(SAKANA, tMove + 3000)).toMatchObject({ hunger: 39, fatigue: 36, mood: 83 });

    // Sit on sofa (-25 fatigue, +5 mood) -> hunger 39, fatigue 11, mood 88
    submitChoice(SAKANA, "observe:slot:household:sakana-kawaii:living", { nowMs: tMove + 4000 });
    submitChoice(SAKANA, "use:sit:item:household:sakana-kawaii:sofa", { nowMs: tMove + 5000 });
    expect(store.getActorNeeds(SAKANA, tMove + 5000)).toMatchObject({ hunger: 39, fatigue: 11, mood: 88 });

    // Eat toast (-45 hunger -> clamped 0, +10 mood -> 98)
    submitChoice(SAKANA, "observe:container:res:sakana-kawaii:fridge", { nowMs: tMove + 6000 });
    submitChoice(SAKANA, "use:eat:item:prov:sakana-kawaii:whole-wheat-toast", { nowMs: tMove + 7000 });
    expect(store.getActorNeeds(SAKANA, tMove + 7000)).toMatchObject({ hunger: 0, fatigue: 11, mood: 98 });

    // Re-observe fridge after consumption, then drink milk (-15 hunger -> 0, +12 mood -> clamped 100)
    submitChoice(SAKANA, "observe:container:res:sakana-kawaii:fridge", { nowMs: tMove + 7500 });
    submitChoice(SAKANA, "use:drink:item:prov:sakana-kawaii:fresh-milk", { nowMs: tMove + 8000 });
    expect(store.getActorNeeds(SAKANA, tMove + 8000)).toMatchObject({ hunger: 0, fatigue: 11, mood: 100 });

    // Rest action (-25 fatigue -> 0, +5 mood -> 100)
    submitChoice(SAKANA, "action:rest", { nowMs: tMove + 8500 });
    expect(store.getActorNeeds(SAKANA, tMove + 8500)).toMatchObject({ hunger: 0, fatigue: 0, mood: 100 });

    // Sleep and wake_up (fatigue = 10, hunger +20)
    submitChoice(SAKANA, "action:sleep", { nowMs: tMove + 9000 });
    submitChoice(SAKANA, "action:wake_up", { nowMs: tMove + 10_000 });
    expect(store.getActorNeeds(SAKANA, tMove + 10_000)).toMatchObject({ hunger: 20, fatigue: 10, mood: 100 });
  });
});

describe("Multi-Persona Atomic Social Layer", () => {
  it("handles speakInWorld, privacy filtering, and guards against invalid/sleeping/stale states", () => {
    enableS5();
    const t0 = Date.parse("2026-12-17T14:00:00+08:00");
    store.provisionFormalLivingWorld({
      personas: [
        { personaId: ATORI, displayName: "亚托莉" },
        { personaId: SAKANA, displayName: "小鱼" },
      ],
      dryRun: false,
      nowMs: t0,
    });

    // While Sakana is inside her private residence, Atori's social snapshot must NOT leak her residence ID
    const atoriHomeSocial = store.getSocialSnapshot(ATORI, t0);
    expect(atoriHomeSocial.peersHere).toEqual([]);
    const sakanaPeerInfo = atoriHomeSocial.knownPeers.find((p) => p.personaId === SAKANA);
    expect(sakanaPeerInfo).toMatchObject({
      personaId: SAKANA,
      isHere: false,
      currentLocationId: null,
      currentLocationName: null,
    });

    // Speaking inside private residence must NOT appear in Atori's room events
    const privSpeak = store.speakInWorld({
      personaId: SAKANA,
      text: "在自己小屋里整理书架呢。",
      nowMs: t0 + 1000,
    });
    expect(privSpeak.accepted).toBe(true);
    expect(store.getSocialSnapshot(ATORI, t0 + 1000).recentPublicRoomEvents).toEqual([]);

    // Cannot target someone at a different place
    const wrongTarget = store.speakInWorld({
      personaId: ATORI,
      targetPersonaId: SAKANA,
      text: "你在吗？",
      nowMs: t0 + 2000,
    });
    expect(wrongTarget).toMatchObject({ accepted: false, reasonCode: "TARGET_NOT_AT_LOCATION" });

    // Empty / > 120 char validation
    expect(store.speakInWorld({ personaId: ATORI, text: "   ", nowMs: t0 + 2500 })).toMatchObject({
      accepted: false,
      reasonCode: "EMPTY_TEXT",
    });
    expect(
      store.speakInWorld({ personaId: ATORI, text: "字".repeat(121), nowMs: t0 + 2600 }),
    ).toMatchObject({
      accepted: false,
      reasonCode: "TEXT_TOO_LONG",
    });

    // Both move to lighthouse-square -> speakInWorld updates both factTokens & public room events
    moveTo(ATORI, "lighthouse-square", t0 + 3000);
    moveTo(SAKANA, "lighthouse-square", t0 + 4000);

    const sakanaTokenBefore = store.ensurePresence(SAKANA).factToken;
    const atoriTokenBefore = store.ensurePresence(ATORI).factToken;

    const pubSpeak = store.speakInWorld({
      personaId: ATORI,
      targetPersonaId: SAKANA,
      text: "海风好舒服，等会儿一起去咖啡馆吗？",
      expectedFactToken: atoriTokenBefore,
      nowMs: t0 + 5000,
    });
    expect(pubSpeak.accepted).toBe(true);
    expect(pubSpeak.notifiedPersonaIds).toEqual([SAKANA]);
    expect(store.ensurePresence(SAKANA).factToken).not.toBe(sakanaTokenBefore);

    // Stale factToken rejected
    expect(
      store.speakInWorld({
        personaId: ATORI,
        text: "重复一句",
        expectedFactToken: atoriTokenBefore,
        nowMs: t0 + 6000,
      }),
    ).toMatchObject({ accepted: false, reasonCode: "STALE_FACT_TOKEN" });

    const sakanaSnap = store.getSnapshot(SAKANA, { nowMs: t0 + 6000 });
    expect(sakanaSnap.socialContext?.peersHere.map((p) => p.personaId)).toEqual([ATORI]);
    expect(sakanaSnap.socialContext?.recentPublicRoomEvents[0]?.text).toBe(
      "海风好舒服，等会儿一起去咖啡馆吗？",
    );
  });

  it("supports sendSocialInvitation and respondSocialInvitation accept / reschedule / decline / expired / CAS", () => {
    enableS5();
    const t0 = Date.parse("2026-12-17T15:00:00+08:00");
    store.provisionFormalLivingWorld({
      personas: [
        { personaId: ATORI, displayName: "亚托莉" },
        { personaId: SAKANA, displayName: "小鱼" },
      ],
      dryRun: false,
      nowMs: t0,
    });

    // Reject inviting someone to a private residence
    const badPlaceInv = store.sendSocialInvitation({
      fromPersonaId: ATORI,
      toPersonaId: SAKANA,
      activityKind: "喝茶",
      placeId: "home-living-room",
      message: "来我家喝茶吧",
      nowMs: t0 + 1000,
    });
    expect(badPlaceInv).toMatchObject({ accepted: false, reasonCode: "FORBIDDEN_PRIVATE_PLACE" });

    // Send valid invitation to seaside-cafe
    const inv1 = store.sendSocialInvitation({
      fromPersonaId: ATORI,
      toPersonaId: SAKANA,
      activityKind: "下午茶",
      placeId: "seaside-cafe",
      message: "去海边咖啡馆吃草莓蛋糕吧！",
      ttlMs: 60_000,
      nowMs: t0 + 2000,
    });
    expect(inv1.accepted).toBe(true);
    expect(inv1.invitation).toMatchObject({
      fromPersonaId: ATORI,
      toPersonaId: SAKANA,
      placeId: "seaside-cafe",
      status: "pending",
      version: 1,
    });

    // Duplicate unexpired pending invitation rejected
    const dupInv = store.sendSocialInvitation({
      fromPersonaId: SAKANA,
      toPersonaId: ATORI,
      activityKind: "散步",
      placeId: "town-park",
      message: "那去公园呢？",
      nowMs: t0 + 3000,
    });
    expect(dupInv).toMatchObject({ accepted: false, reasonCode: "PENDING_INVITATION_EXISTS" });

    // Reschedule swaps responder and increments version
    const resched = store.respondSocialInvitation({
      personaId: SAKANA,
      invitationId: inv1.invitation!.invitationId,
      expectedVersion: 1,
      decision: "reschedule",
      newPlaceId: "town-park",
      message: "改去街角公园晒太阳好不好？",
      nowMs: t0 + 4000,
    });
    expect(resched.accepted).toBe(true);
    expect(resched.invitation).toMatchObject({
      fromPersonaId: SAKANA,
      toPersonaId: ATORI,
      placeId: "town-park",
      status: "pending",
      version: 2,
    });

    // Stale CAS version rejected
    const staleResp = store.respondSocialInvitation({
      personaId: ATORI,
      invitationId: inv1.invitation!.invitationId,
      expectedVersion: 1,
      decision: "accept",
      nowMs: t0 + 5000,
    });
    expect(staleResp).toMatchObject({ accepted: false, reasonCode: "STALE_INVITATION_VERSION" });

    // If Atori is sleeping, accept fails closed
    moveTo(ATORI, "study-desk", t0 + 6000);
    submitChoice(ATORI, "action:sleep", { nowMs: t0 + 7000 });
    const sleepingResp = store.respondSocialInvitation({
      personaId: ATORI,
      invitationId: inv1.invitation!.invitationId,
      expectedVersion: 2,
      decision: "accept",
      nowMs: t0 + 8000,
    });
    expect(sleepingResp).toMatchObject({ accepted: false, reasonCode: "ACTOR_SLEEPING_LOCKED" });

    // Wake up and accept -> both move atomically to town-park, bonds +6 warmth / +1 familiarity, mood +12, highlight experiences
    submitChoice(ATORI, "action:wake_up", { nowMs: t0 + 9000 });
    const atoriMoodBefore = store.getActorNeeds(ATORI, t0 + 10_000).mood;
    const sakanaMoodBefore = store.getActorNeeds(SAKANA, t0 + 10_000).mood;

    const acceptResp = store.respondSocialInvitation({
      personaId: ATORI,
      invitationId: inv1.invitation!.invitationId,
      expectedVersion: 2,
      decision: "accept",
      message: "好呀，公园见！",
      nowMs: t0 + 10_000,
    });
    expect(acceptResp.accepted).toBe(true);
    expect(acceptResp.invitation).toMatchObject({ status: "accepted", version: 3 });

    expect(store.ensurePresence(ATORI).currentLocationId).toBe("town-park");
    expect(store.ensurePresence(SAKANA).currentLocationId).toBe("town-park");
    expect(store.getActorNeeds(ATORI, t0 + 10_000).mood).toBe(Math.min(100, atoriMoodBefore + 12));
    expect(store.getActorNeeds(SAKANA, t0 + 10_000).mood).toBe(Math.min(100, sakanaMoodBefore + 12));

    const atoriSocial = store.getSocialSnapshot(ATORI, t0 + 10_000);
    const sakanaSocial = store.getSocialSnapshot(SAKANA, t0 + 10_000);
    expect(atoriSocial.bonds[0]).toMatchObject({ peerId: SAKANA, warmth: 56, familiarity: 1 });
    expect(sakanaSocial.bonds[0]).toMatchObject({ peerId: ATORI, warmth: 56, familiarity: 1 });

    const atoriExp = store.listRecentActorExperiences(ATORI, { kind: "highlight" });
    const sakanaExp = store.listRecentActorExperiences(SAKANA, { kind: "highlight" });
    expect(atoriExp.some((e) => e.placeId === "town-park")).toBe(true);
    expect(sakanaExp.some((e) => e.placeId === "town-park")).toBe(true);

    // Re-responding after accept fails CAS
    expect(
      store.respondSocialInvitation({
        personaId: ATORI,
        invitationId: inv1.invitation!.invitationId,
        expectedVersion: 3,
        decision: "decline",
        nowMs: t0 + 11_000,
      }),
    ).toMatchObject({ accepted: false, reasonCode: "INVITATION_NOT_PENDING" });

    // Decline does not deduct warmth
    const inv2 = store.sendSocialInvitation({
      fromPersonaId: ATORI,
      toPersonaId: SAKANA,
      activityKind: "散步",
      message: "晚上去灯塔广场吹吹风吗？",
      ttlMs: 30_000,
      nowMs: t0 + 20_000,
    });
    expect(inv2.accepted).toBe(true);
    const declResp = store.respondSocialInvitation({
      personaId: SAKANA,
      invitationId: inv2.invitation!.invitationId,
      expectedVersion: 1,
      decision: "decline",
      message: "今晚有点累了，下次再约吧！",
      nowMs: t0 + 25_000,
    });
    expect(declResp.accepted).toBe(true);
    expect(declResp.invitation?.status).toBe("declined");
    expect(store.getSocialSnapshot(ATORI, t0 + 25_000).bonds[0]?.warmth).toBe(56);
    expect(store.listRecentActorExperiences(SAKANA).filter((e) => e.reasonCode === "INVITATION_DECLINED")).toHaveLength(1);

    // Expired invitation returns INVITATION_EXPIRED
    const inv3 = store.sendSocialInvitation({
      fromPersonaId: ATORI,
      toPersonaId: SAKANA,
      activityKind: "看书",
      placeId: "bookshop",
      message: "去书店逛逛吗？",
      ttlMs: 10_000,
      nowMs: t0 + 30_000,
    });
    expect(inv3.accepted).toBe(true);
    const expResp = store.respondSocialInvitation({
      personaId: SAKANA,
      invitationId: inv3.invitation!.invitationId,
      expectedVersion: 1,
      decision: "accept",
      nowMs: t0 + 45_000,
    });
    expect(expResp).toMatchObject({ accepted: false, reasonCode: "INVITATION_EXPIRED" });
  });
});
