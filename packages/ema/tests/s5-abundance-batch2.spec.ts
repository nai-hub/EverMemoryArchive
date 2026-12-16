import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ABUNDANCE_RECIPES,
  EmaBetaWorldKernelStore,
  evaluateBeverageTemperature,
  evaluateWorldWeather,
  validateOutboundRealityClaims,
  type AllowedTransition,
  type CommitmentSpec,
  type SubmitIntentInput,
} from "../src/index.js";

const A = "atori";
const B = "sora";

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

function restartStore() {
  const file = store.dbPath;
  db.close();
  store.close();
  store = new EmaBetaWorldKernelStore(file);
  db = new DatabaseSync(store.dbPath);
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

function moveTo(personaId: string, targetPlaceId: string) {
  const cur = store.ensurePresence(personaId).currentLocationId;
  if (cur === targetPlaceId) return;
  const places = new Map(store.listPlaces({ personaId }).map((p) => [p.placeId, p]));
  const queue: string[][] = [[cur]];
  const visited = new Set<string>([cur]);
  let pathIds: string[] | null = null;
  while (queue.length > 0) {
    const p = queue.shift()!;
    const tail = p[p.length - 1]!;
    if (tail === targetPlaceId) {
      pathIds = p;
      break;
    }
    const node = places.get(tail);
    for (const n of node?.connections ?? []) {
      const target = places.get(n);
      if (!target || target.isPrivate || visited.has(n)) continue;
      visited.add(n);
      queue.push([...p, n]);
    }
  }
  if (!pathIds) throw new Error(`No path from ${cur} to ${targetPlaceId}`);
  for (let i = 1; i < pathIds.length; i++) {
    submitChoice(personaId, `move:${pathIds[i]}`);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-16T10:00:00+08:00"));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-abundance-b2-"));
  openStore();
});

afterEach(() => {
  vi.useRealTimers();
  closeStore();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("S5.5 Batch 2: installation dryRun, kill switches, idempotency & non-duplication", () => {
  it("supports zero-write dryRun, fails closed on kill switches, and runs idempotently without resetting moved wearables", () => {
    const bareTables = dumpTables();

    // Default dryRun = true writes nothing
    const preview = store.installAbundanceBatch2({ personaId: A });
    expect(preview).toMatchObject({
      dryRun: true,
      applied: false,
      status: "preview",
      newContainerIds: ["container:living:entry-rack", "container:study:wardrobe"],
      newItemIds: [
        "item:wearable:trench-coat",
        "item:wearable:knit-cardigan",
        "item:gear:clear-umbrella",
      ],
      recipeIds: ABUNDANCE_RECIPES.map((r) => r.recipeId),
    });
    expect(dumpTables()).toEqual(bareTables);

    // Fails closed while s5_item_writes / s5_reality_projection disabled
    expect(() => store.installAbundanceBatch2({ personaId: A, dryRun: false })).toThrow(
      /KILL_SWITCH_ACTIVE:/,
    );
    expect(dumpTables()).toEqual(bareTables);

    enableS5();
    const res1 = store.installAbundanceBatch2({ personaId: A, dryRun: false });
    expect(res1.applied).toBe(true);
    expect(res1.status).toBe("installed");
    expect(store.getContainer("container:study:wardrobe")).toMatchObject({
      containerId: "container:study:wardrobe",
      placeId: "study-desk",
      label: "卧室衣柜",
      containerKind: "container_object",
      accessPolicy: "owner_only",
      capacity: 8,
      acceptedTypes: ["wearable", "umbrella"],
    });
    expect(store.getItemProjection("item:wearable:trench-coat")).toMatchObject({
      name: "浅米色风衣",
      category: "wearable",
      containerId: "container:living:entry-rack",
      meta: expect.objectContaining({ warmth: "medium", windproof: true }),
    });
    expect(store.getItemProjection("item:wearable:knit-cardigan")).toMatchObject({
      name: "厚针织开衫",
      category: "wearable",
      containerId: "container:study:wardrobe",
      meta: expect.objectContaining({ warmth: "warm" }),
    });
    expect(store.getItemProjection("item:gear:clear-umbrella")).toMatchObject({
      name: "透明长柄雨伞",
      category: "umbrella",
      containerId: "container:living:entry-rack",
      meta: expect.objectContaining({ rainproof: true, umbrellaOpen: false }),
    });

    // Batch 1 remains cleanly compatible when installed afterwards
    const b1 = store.installAbundanceBatch1({ personaId: A, dryRun: false });
    expect(b1.applied).toBe(true);
    expect(b1.newContainerIds).not.toContain("container:living:entry-rack");

    // Wear trench-coat so its placement moves to actor_worn
    store.ensurePresence(A);
    submitChoice(A, "wear:item:wearable:trench-coat");
    expect(store.getItemProjection("item:wearable:trench-coat")?.placementType).toBe("actor_worn");

    // Re-running Batch 2 is unchanged and does NOT reset or duplicate the worn coat
    const res2 = store.installAbundanceBatch2({ personaId: A, dryRun: false });
    expect(res2.applied).toBe(false);
    expect(res2.status).toBe("unchanged");
    expect(res2.newContainerIds).toEqual([]);
    expect(res2.newItemIds).toEqual([]);
    expect(store.getItemProjection("item:wearable:trench-coat")?.placementType).toBe("actor_worn");
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM world_items WHERE item_id = 'item:wearable:trench-coat'").get(),
    ).toEqual({ n: 1 });
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM item_placements WHERE item_id = 'item:wearable:trench-coat'").get(),
    ).toEqual({ n: 1 });
  });
});

describe("S5.5 Batch 2 (W5): wear/takeoff single slot, wardrobe, umbrella & isolation", () => {
  it("enforces single actor_worn slot without auto-takeoff, unique placement, takeoff to container/held, and umbrella toggle", () => {
    enableS5();
    store.installAbundanceBatch2({ personaId: A, dryRun: false });
    store.ensurePresence(A);
    store.ensurePresence(B);

    // Wear trench-coat from entry rack in living room
    const wearCoat = submitChoice(A, "wear:item:wearable:trench-coat");
    expect(wearCoat.event?.kind).toBe("item_worn");
    expect(wearCoat.item?.placementType).toBe("actor_worn");
    expect(store.getSnapshot(A).wornItems?.map((i) => i.itemId)).toEqual(["item:wearable:trench-coat"]);
    expect(store.getSnapshot(A).heldItems).toEqual([]);
    expect(store.getSnapshot(A).placeItems?.some((i) => i.itemId === "item:wearable:trench-coat")).toBe(false);
    expect(store.buildContextManifestXml(A)).toContain("浅米色风衣");

    // Persona B cannot see or wear A's owner_only wearables
    expect(store.getSnapshot(B).placeItems?.some((i) => i.itemId === "item:gear:clear-umbrella")).toBe(false);
    expect(submitDirect(B, "wear:item:gear:clear-umbrella")).toMatchObject({
      accepted: false,
      reasonCode: "FORBIDDEN_ITEM_OWNERSHIP",
    });

    // Move to study-desk and observe wardrobe
    moveTo(A, "study-desk");
    submitChoice(A, "observe:container:study:wardrobe");
    expect(store.getSnapshot(A).placeItems?.some((i) => i.itemId === "item:wearable:knit-cardigan")).toBe(true);

    // Attempting to wear knit-cardigan while trench-coat is worn -> WORN_SLOT_OCCUPIED, no auto-takeoff
    expect(
      store.computeDecisionOpportunity(A).allowedTransitions.some((t) => t.actionId === "wear:item:wearable:knit-cardigan"),
    ).toBe(false);
    const conflictWear = submitDirect(A, "wear:item:wearable:knit-cardigan");
    expect(conflictWear).toMatchObject({
      accepted: false,
      reasonCode: "WORN_SLOT_OCCUPIED",
    });
    expect(store.getSnapshot(A).wornItems?.map((i) => i.itemId)).toEqual(["item:wearable:trench-coat"]);
    expect(store.getItemProjection("item:wearable:knit-cardigan")?.containerId).toBe("container:study:wardrobe");

    // Takeoff trench-coat directly into wardrobe
    const takeoffToWardrobe = submitChoice(A, "takeoff:item:wearable:trench-coat", {
      targetContainerId: "container:study:wardrobe",
    });
    expect(takeoffToWardrobe.event?.kind).toBe("item_taken_off");
    expect(store.getItemProjection("item:wearable:trench-coat")).toMatchObject({
      placementType: "container_object",
      containerId: "container:study:wardrobe",
      placeId: "study-desk",
    });
    expect(store.getSnapshot(A).wornItems).toEqual([]);

    // Re-observe wardrobe after takeoff bumped its revision, then wearing knit-cardigan succeeds
    submitChoice(A, "observe:container:study:wardrobe");
    submitChoice(A, "wear:item:wearable:knit-cardigan");
    expect(store.getSnapshot(A).wornItems?.map((i) => i.itemId)).toEqual(["item:wearable:knit-cardigan"]);

    // Takeoff without targetContainerId moves into actor_held (when held < 3)
    const takeoffToHeld = submitChoice(A, "takeoff:item:wearable:knit-cardigan", { targetContainerId: undefined });
    expect(takeoffToHeld.item?.placementType).toBe("actor_held");
    expect(store.getSnapshot(A).wornItems).toEqual([]);
    expect(store.getSnapshot(A).heldItems?.map((i) => i.itemId)).toEqual(["item:wearable:knit-cardigan"]);

    // Wear again, fill held items to 3, then takeoff without container hits CARRY_CAPACITY_EXCEEDED
    submitChoice(A, "wear:item:wearable:knit-cardigan");
    store.upsertItemDefinition({ typeId: "def:fill", displayName: "测试小物", category: "misc", allowedUses: ["observe", "take", "place"] });
    for (let i = 0; i < 3; i++) {
      store.upsertWorldItem({
        itemId: `item:test:held-${i}`,
        definitionRef: "def:fill",
        placementType: "actor_held",
        holderPersonaId: A,
      });
    }
    const carryReject = submitDirect(A, "takeoff:item:wearable:knit-cardigan");
    expect(carryReject).toMatchObject({
      accepted: false,
      reasonCode: "CARRY_CAPACITY_EXCEEDED",
    });
    expect(store.getItemProjection("item:wearable:knit-cardigan")?.placementType).toBe("actor_worn");

    // Clear dummy held items, go to living room, take umbrella and toggle open/close
    db.prepare("DELETE FROM item_placements WHERE item_id LIKE 'item:test:held-%'").run();
    db.prepare("DELETE FROM world_items WHERE item_id LIKE 'item:test:held-%'").run();
    moveTo(A, "home-living-room");
    submitChoice(A, "take:item:gear:clear-umbrella");
    const openRes = submitChoice(A, "use:open_umbrella:item:gear:clear-umbrella");
    expect(openRes.item?.meta.umbrellaOpen).toBe(true);
    expect(openRes.item?.stateText).toBe("已撑开");

    // Cannot open_umbrella on a wearable coat
    expect(submitDirect(A, "use:open_umbrella:item:wearable:knit-cardigan")).toMatchObject({
      accepted: false,
      reasonCode: "FORBIDDEN_OR_UNKNOWN_TRANSITION",
    });

    const closeRes = submitChoice(A, "use:close_umbrella:item:gear:clear-umbrella");
    expect(closeRes.item?.meta.umbrellaOpen).toBe(false);
    expect(closeRes.item?.stateText).toBe("已收起");

    // Persistence across restart
    restartStore();
    expect(store.getItemProjection("item:wearable:knit-cardigan")?.placementType).toBe("actor_worn");
    expect(store.getItemProjection("item:gear:clear-umbrella")?.placementType).toBe("actor_held");
  });
});

describe("S5.5 Batch 2: lazy weather & outdoor movement causality", () => {
  it("evaluates deterministic weather & overrides lazily and records realistic indoor->outdoor effects without blocking movement", () => {
    enableS5();
    store.installAbundanceBatch1({ personaId: A, dryRun: false });
    store.installAbundanceBatch2({ personaId: A, dryRun: false });
    store.ensurePresence(A);

    const t0 = Date.parse("2026-12-16T10:00:00+08:00");
    const w1 = evaluateWorldWeather(t0);
    const w2 = evaluateWorldWeather(t0);
    expect(w1).toEqual(w2);
    expect(["sunny", "cloudy", "rainy", "windy"]).toContain(w1.condition);
    expect(["mild", "cool", "cold", "warm"]).toContain(w1.temperature);

    // 1. Rainy + no umbrella -> moving indoor -> outdoor records getting wet, never blocks move
    store.setWeatherOverride({ condition: "rainy", temperature: "cool" });
    expect(store.getSnapshot(A).worldWeather).toMatchObject({
      condition: "rainy",
      temperature: "cool",
      isRainy: true,
      isChilly: true,
    });
    expect(store.buildContextManifestXml(A)).toContain("<WorldWeather");

    const moveRainNoGear = submitChoice(A, "move:lighthouse-square");
    expect(moveRainNoGear.accepted).toBe(true);
    expect(moveRainNoGear.event?.summary).toContain("没带雨伞");

    // 2. Return home, take umbrella (closed), move out -> records holding closed umbrella
    moveTo(A, "home-living-room");
    submitChoice(A, "take:item:gear:clear-umbrella");
    const moveRainClosedUmb = submitChoice(A, "move:lighthouse-square");
    expect(moveRainClosedUmb.event?.summary).toContain("还没撑开");

    // 3. Return home, open umbrella + wear trench-coat -> move out in rainy & windy/cold weather
    moveTo(A, "home-living-room");
    submitChoice(A, "use:open_umbrella:item:gear:clear-umbrella");
    submitChoice(A, "wear:item:wearable:trench-coat");
    const moveRainWithGear = submitChoice(A, "move:lighthouse-square");
    expect(moveRainWithGear.event?.summary).toContain("撑着「透明长柄雨伞」");
    expect(moveRainWithGear.event?.summary).toContain("浅米色风衣");

    // 4. Windy & cold override: compare trench-coat vs no outerwear
    store.setWeatherOverride({ condition: "windy", temperature: "cold" });
    moveTo(A, "home-living-room");
    const moveWindCoat = submitChoice(A, "move:balcony");
    expect(moveWindCoat.event?.summary).toContain("挡住了寒风");

    moveTo(A, "home-living-room");
    submitChoice(A, "takeoff:item:wearable:trench-coat", {
      targetContainerId: "container:living:entry-rack",
    });
    const moveWindBare = submitChoice(A, "move:town-park".replace("town-park", "balcony"));
    expect(moveWindBare.event?.summary).toContain("只穿单衣有些微凉");

    // Clear override restores seasonal deterministic weather
    store.setWeatherOverride(null);
    expect(store.getWeatherOverride()).toBeNull();
    expect(store.getSnapshot(A).worldWeather).toEqual(evaluateWorldWeather(Date.now()));
  });
});

describe("S5.5 Batch 2 (W6): recipes, atomic craft, beverage temp decay & outbound claims", () => {
  it("crafts all 3 recipes atomically, enforces missing-ingredient & carry-cap rollback, and supports craft commitments", () => {
    enableS5();
    store.installHousehold({ personaId: A, dryRun: false });
    store.installAbundanceBatch1({ personaId: A, dryRun: false });
    store.installAbundanceBatch2({ personaId: A, dryRun: false });
    store.ensurePresence(A);
    store.ensurePresence(B);

    // Outside kitchen: craft is not offered and rejected with ACTION_FORBIDDEN_AT_LOCATION
    expect(store.computeDecisionOpportunity(A).allowedTransitions.some((t) => t.kind === "craft")).toBe(false);
    expect(submitDirect(A, "craft:recipe:hot-tea")).toMatchObject({
      accepted: false,
      reasonCode: "ACTION_FORBIDDEN_AT_LOCATION",
    });

    // Inside kitchen with missing ingredients: not offered in menu, shown as missing in snapshot/manifest, and submitDirect returns MISSING_INGREDIENTS with zero writes
    moveTo(A, "kitchen");
    expect(store.computeDecisionOpportunity(A).allowedTransitions.some((t) => t.kind === "craft")).toBe(false);
    const snapMissing = store.getSnapshot(A);
    expect(snapMissing.availableRecipes?.every((r) => !r.craftable && r.missingIngredients.length === 1)).toBe(true);
    expect(store.buildContextManifestXml(A)).toContain("缺：乌龙茶叶");
    const beforeMissing = dumpTables();
    const missRes = submitDirect(A, "craft:recipe:hot-tea");
    expect(missRes).toMatchObject({ accepted: false, reasonCode: "MISSING_INGREDIENTS" });
    expect((dumpTables().world_items as unknown[]).length).toBe((beforeMissing.world_items as unknown[]).length);

    // Go to market and acquire oolong-tea (4 servings), salmon (1 serving), milk (2 servings)
    moveTo(A, "corner-market");
    const teaLeaves = submitChoice(A, "acquire:src:market:oolong-tea");
    const salmon = submitChoice(A, "acquire:src:market:salmon");
    const milk = submitChoice(A, "acquire:src:market:milk");

    // Return to kitchen; put salmon & milk in fridge (leaving fridge unobserved afterwards!)
    moveTo(A, "kitchen");
    submitChoice(A, `place:${salmon.item!.itemId}`, { targetContainerId: "container:kitchen:fridge" });
    submitChoice(A, `place:${milk.item!.itemId}`, { targetContainerId: "container:kitchen:fridge" });

    // B in kitchen cannot steal A's held or owner_only fridge ingredients
    moveTo(B, "kitchen");
    expect(submitDirect(B, "craft:recipe:hot-tea")).toMatchObject({
      accepted: false,
      reasonCode: "MISSING_INGREDIENTS",
    });
    expect(submitDirect(B, "craft:recipe:pan-seared-salmon")).toMatchObject({
      accepted: false,
      reasonCode: "MISSING_INGREDIENTS",
    });

    // A crafts hot-tea (uses held oolong-tea: 4 -> 3 servings)
    const craftTea = submitChoice(A, "craft:recipe:hot-tea");
    expect(craftTea.event?.kind).toBe("item_crafted");
    expect(craftTea.item).toMatchObject({
      name: "一壶热乌龙茶",
      category: "drink",
      quantity: 2,
      placementType: "actor_held",
    });
    expect(typeof craftTea.item?.meta.brewedAtMs).toBe("number");
    expect(store.getItemProjection(teaLeaves.item!.itemId)?.quantity).toBe(3);

    // A crafts pan-seared-salmon (consumes salmon from fridge: 1 -> 0 consumed & placement deleted)
    const craftSalmon = submitChoice(A, "craft:recipe:pan-seared-salmon");
    expect(craftSalmon.event?.kind).toBe("item_crafted");
    expect(craftSalmon.item).toMatchObject({
      name: "香煎三文鱼",
      category: "food",
      quantity: 1,
      placementType: "actor_held",
    });
    expect(store.getItemProjection(salmon.item!.itemId)).toBeNull();
    const rawSalmonRow = db
      .prepare("SELECT lifecycle, quantity FROM world_items WHERE item_id = ?")
      .get(salmon.item!.itemId) as { lifecycle: string; quantity: number };
    expect(rawSalmonRow).toEqual({ lifecycle: "consumed", quantity: 0 });

    // A crafts warm-milk (consumes 1 serving of milk from fridge: 2 -> 1)
    const craftMilk = submitChoice(A, "craft:recipe:warm-milk");
    expect(craftMilk.event?.kind).toBe("item_crafted");
    expect(craftMilk.item).toMatchObject({
      name: "一杯温牛奶",
      category: "drink",
      quantity: 1,
      placementType: "actor_held",
    });
    expect(store.getItemProjection(milk.item!.itemId)?.quantity).toBe(1);

    // Carry full (5 held items): crafted item falls back to kitchen counter (`slot:household:atori:kitchen`)
    // Currently holding: teaLeaves, craftTea, craftSalmon, craftMilk (4). Acquire 1 more item at corner-market -> 5.
    moveTo(A, "corner-market");
    submitChoice(A, "acquire:src:market:salmon");
    moveTo(A, "kitchen");
    expect(store.getSnapshot(A).heldItems).toHaveLength(5);

    const craftOverflowToCounter = submitChoice(A, "craft:recipe:warm-milk");
    expect(craftOverflowToCounter.item?.placementType).toBe("place_surface");
    expect(craftOverflowToCounter.item?.containerId).toBe("slot:household:atori:kitchen");
    expect(store.getItemProjection(milk.item!.itemId)).toBeNull(); // second serving consumed

    // Fill all kitchen counter surfaces to capacity while holding 5 items -> CARRY_CAPACITY_EXCEEDED & rolls back oolong-tea!
    store.upsertItemDefinition({ typeId: "def:fill", displayName: "备用碗碟", category: "cup", allowedUses: ["observe", "take", "place"] });
    for (const [counterId, cap] of [
      ["slot:household:atori:kitchen", 6],
      ["slot:kitchen:surface", 8],
    ] as const) {
      const counterUsed = Number(
        (
          db
            .prepare("SELECT COUNT(*) AS n FROM item_placements WHERE container_id = ?")
            .get(counterId) as { n: number }
        ).n,
      );
      for (let i = counterUsed; i < cap; i++) {
        store.upsertWorldItem({
          itemId: `item:fill-${counterId}-${i}`,
          definitionRef: "def:fill",
          placementType: "place_surface",
          placeId: "kitchen",
          containerId: counterId,
        });
      }
    }
    const teaQtyBeforeFail = store.getItemProjection(teaLeaves.item!.itemId)!.quantity;
    const itemCountBeforeFail = (db.prepare("SELECT COUNT(*) AS n FROM world_items").get() as { n: number }).n;
    const fullFail = submitDirect(A, "craft:recipe:hot-tea");
    expect(fullFail).toMatchObject({ accepted: false, reasonCode: "CARRY_CAPACITY_EXCEEDED" });
    expect(store.getItemProjection(teaLeaves.item!.itemId)!.quantity).toBe(teaQtyBeforeFail);
    expect((db.prepare("SELECT COUNT(*) AS n FROM world_items").get() as { n: number }).n).toBe(itemCountBeforeFail);

    // Craft commitment admission & execution (valid kitchen recipe admitted, fictional recipe rejected)
    const dayDate = "2026-12-16";
    const validCraftSpec: CommitmentSpec = {
      commitmentId: "commit_craft_tea",
      actorId: A,
      obligationKind: "craft",
      requiredActionId: "craft:recipe:hot-tea",
      targetLocationId: "kitchen",
      targetDayDate: dayDate,
      requiredEffects: [{ kind: "item_acquired" }],
      verificationStatus: "verified_spec",
    };
    const admitted = store.appendOrRescheduleDailyPlanItem(A, dayDate, {
      scheduledMinute: 15 * 60,
      placeId: "kitchen",
      actionId: "craft:recipe:hot-tea",
      note: "在厨房泡一壶热乌龙茶",
      commitmentId: validCraftSpec.commitmentId,
      commitmentSpecJson: JSON.stringify(validCraftSpec),
    });
    expect(admitted.accepted).toBe(true);
    // Free 1 held item (place craftSalmon into fridge) and execute the admitted craft plan step
    submitChoice(A, `place:${craftSalmon.item!.itemId}`, { targetContainerId: "container:kitchen:fridge" });
    const planItem = admitted.plan!.items.find((it) => it.commitmentId === validCraftSpec.commitmentId)!;
    const stepReceipt = store.submitDailyPlanStep(A, dayDate, planItem);
    expect(stepReceipt.accepted).toBe(true);
    expect(stepReceipt.event?.kind).toBe("item_crafted");
    const completedPlan = store.markDailyPlanItemCompleted(A, dayDate, planItem.itemId, stepReceipt.factToken, planItem.revision ?? 1);
    expect(completedPlan?.items.find((it) => it.itemId === planItem.itemId)?.status).toBe("completed");

    const fakeCraftSpec: CommitmentSpec = {
      ...validCraftSpec,
      commitmentId: "commit_fake_craft",
      requiredActionId: "craft:recipe:lobster-feast",
    };
    expect(
      store.appendOrRescheduleDailyPlanItem(A, dayDate, {
        scheduledMinute: 16 * 60,
        placeId: "kitchen",
        actionId: "craft:recipe:lobster-feast",
        note: "做龙虾大餐",
        commitmentId: fakeCraftSpec.commitmentId,
        commitmentSpecJson: JSON.stringify(fakeCraftSpec),
      }),
    ).toMatchObject({ accepted: false, reasonCode: "UNKNOWN_ACTION_ID" });
  });

  it("evaluates hot beverage cooling lazily (0m hot -> 45m warm -> 120m cool) with zero DB writes and validates outbound claims", () => {
    enableS5();
    store.installAbundanceBatch1({ personaId: A, dryRun: false });
    store.installAbundanceBatch2({ personaId: A, dryRun: false });
    store.ensurePresence(A);

    // Acquire oolong tea & salmon, place salmon in fridge so held items stay < 3, craft hot tea in kitchen
    moveTo(A, "corner-market");
    submitChoice(A, "acquire:src:market:oolong-tea");
    const rawSalmon = submitChoice(A, "acquire:src:market:salmon");
    moveTo(A, "kitchen");
    submitChoice(A, `place:${rawSalmon.item!.itemId}`, { targetContainerId: "container:kitchen:fridge" });

    const t0 = Date.parse("2026-12-16T10:00:00+08:00");
    vi.setSystemTime(t0);
    const craftTea = submitChoice(A, "craft:recipe:hot-tea");
    const teaProj = craftTea.item!;

    // Snapshot of DB tables right after crafting
    const tablesAfterCraft = dumpTables();

    // 0m -> hot
    expect(evaluateBeverageTemperature(teaProj, t0)).toMatchObject({
      status: "hot",
      label: "热腾腾的",
    });
    expect(store.buildContextManifestXml(A, { nowMs: t0 })).toContain("热腾腾的");

    // 45m -> warm
    const t45 = t0 + 45 * 60_000;
    expect(evaluateBeverageTemperature(teaProj, t45)).toMatchObject({
      status: "warm",
      label: "温热的",
    });
    expect(store.buildContextManifestXml(A, { nowMs: t45 })).toContain("温热的");

    // 120m -> cool
    const t120 = t0 + 120 * 60_000;
    expect(evaluateBeverageTemperature(teaProj, t120)).toMatchObject({
      status: "cool",
      label: "已经放凉了",
    });
    expect(store.buildContextManifestXml(A, { nowMs: t120 })).toContain("已经放凉了");

    // Pure query evaluation MUST NOT modify any database tables
    expect(dumpTables()).toEqual(tablesAfterCraft);

    // Grounded claims for wear, takeoff, open_umbrella, craft & beverage temperature pass; fabricated ones are blocked
    moveTo(A, "home-living-room");
    const wearCoat = submitChoice(A, "wear:item:wearable:trench-coat");
    submitChoice(A, "take:item:gear:clear-umbrella");
    const openUmb = submitChoice(A, "use:open_umbrella:item:gear:clear-umbrella");
    const snapWorn = store.getSnapshot(A, { nowMs: t0 });

    for (const text of [
      "我穿上了浅米色风衣。",
      "我现在穿着浅米色风衣。",
      "我已经撑开了透明长柄雨伞。",
      "我今天泡好了一壶热乌龙茶。",
      "一壶热乌龙茶还热腾腾的。",
    ]) {
      const okCheck = validateOutboundRealityClaims({
        text,
        mode: "controlled_world_turn",
        nowMs: t0,
        snapshot: {
          places: snapWorn.places,
          currentLocation: snapWorn.opportunity.currentLocation,
          heldItems: snapWorn.heldItems,
          wornItems: snapWorn.wornItems,
          placeItems: snapWorn.placeItems,
          todayEvents: snapWorn.recentEvents,
          recentEvents: snapWorn.recentEvents,
        },
        turnEvidences: [
          ...(craftTea.evidences ?? []),
          ...(wearCoat.evidences ?? []),
          ...(openUmb.evidences ?? []),
        ],
      });
      expect(okCheck.ok, text).toBe(true);
    }

    // At t120, saying it cooled passes, while claiming it's still piping hot is blocked
    expect(
      validateOutboundRealityClaims({
        text: "一壶热乌龙茶已经放凉了。",
        mode: "controlled_world_turn",
        nowMs: t120,
        snapshot: {
          places: snapWorn.places,
          currentLocation: snapWorn.opportunity.currentLocation,
          heldItems: snapWorn.heldItems,
          wornItems: snapWorn.wornItems,
          placeItems: snapWorn.placeItems,
          todayEvents: snapWorn.recentEvents,
          recentEvents: snapWorn.recentEvents,
        },
      }).ok,
    ).toBe(true);
    expect(
      validateOutboundRealityClaims({
        text: "一壶热乌龙茶还热腾腾的。",
        mode: "controlled_world_turn",
        nowMs: t120,
        snapshot: {
          places: snapWorn.places,
          currentLocation: snapWorn.opportunity.currentLocation,
          heldItems: snapWorn.heldItems,
          wornItems: snapWorn.wornItems,
          placeItems: snapWorn.placeItems,
          todayEvents: snapWorn.recentEvents,
          recentEvents: snapWorn.recentEvents,
        },
      }).ok,
    ).toBe(false);

    // Take off coat & close umbrella; now claiming wearing coat, open umbrella, or uncrafted salmon/milk is blocked!
    const takeoffCoat = submitChoice(A, "takeoff:item:wearable:trench-coat", {
      targetContainerId: "container:living:entry-rack",
    });
    submitChoice(A, "use:close_umbrella:item:gear:clear-umbrella");
    const snapBare = store.getSnapshot(A, { nowMs: t0 });

    // Grounded takeoff passes
    expect(
      validateOutboundRealityClaims({
        text: "我刚脱下了浅米色风衣。",
        mode: "controlled_world_turn",
        snapshot: {
          places: snapBare.places,
          currentLocation: snapBare.opportunity.currentLocation,
          heldItems: snapBare.heldItems,
          wornItems: snapBare.wornItems,
          placeItems: snapBare.placeItems,
        },
        turnEvidences: takeoffCoat.evidences,
      }).ok,
    ).toBe(true);

    // Fabricated / ungrounded claims (including claiming cooked salmon when only holding raw salmon!) are blocked
    for (const fakeText of [
      "我现在穿着浅米色风衣。",
      "我正穿着厚针织开衫。",
      "我已经撑开了透明长柄雨伞。",
      "我做好了香煎三文鱼。",
      "我温好了一杯温牛奶。",
      "我刚吃了香煎三文鱼。",
      "我刚喝了温牛奶。",
    ]) {
      const blocked = validateOutboundRealityClaims({
        text: fakeText,
        mode: "controlled_world_turn",
        nowMs: t0,
        snapshot: {
          places: snapBare.places,
          currentLocation: snapBare.opportunity.currentLocation,
          heldItems: snapBare.heldItems,
          wornItems: snapBare.wornItems,
          placeItems: snapBare.placeItems,
          todayEvents: snapBare.recentEvents,
          recentEvents: snapBare.recentEvents,
        },
      });
      expect(blocked.ok, fakeText).toBe(false);
    }
  });
});
