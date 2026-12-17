import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it, expect, vi } from "vitest";
import {
  closeAllKernelStores,
  createUseEmaRoutes,
  getOrCreateKernelStore,
  resolveEmaConfig,
  setDataRootOverride,
  setPersonasDirOverride,
} from "../src/index.js";
import { getAgentStateDir } from "../src/shared.js";

it("separates offline migration from workbench views and advances only an accepted reading proposal", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-reading-"));
  setDataRootOverride(root);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T12:00:00+08:00"));
  try {
    const app = createUseEmaRoutes({ dataRoot: root });
    const base = "/api/plugins/@local/ema-formal";
    const request = async (route: string, body?: Record<string, unknown>, status = 200) => {
      const res = await app.request(
        base + route,
        body
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {},
      );
      const json = (await res.json()) as any;
      expect(res.status, `${route}: ${json.error ?? ""}`).toBe(status);
      return json;
    };
    const id = "atori";
    await request("/persona/create", { id, name: "测试读者", owner: "测试" });
    const store = getOrCreateKernelStore(resolveEmaConfig({ dataRoot: root }));
    const initial = await request(`/kernel/snapshot?id=${id}`);
    expect(initial.snapshot.placeItems).toBeUndefined();
    expect(
      await request(`/kernel/source?id=${id}&placeId=fish-market&definitionRef=salmon`),
    ).toMatchObject({ canInspect: false, reasonCode: "UNKNOWN_SOURCE" });
    await request("/kernel/items/migrate-short-story-book", { dryRun: false }, 403);
    expect(store.getItemProjection("item:short-story-book")).toBeNull();
    expect(await request("/kernel/items/migrate-short-story-book", {})).toEqual({
      ok: true,
      quarantined: false,
      dryRun: true,
    });
    store.migrateLegacyShortStoryBook({ dryRun: false });
    await request(`/kernel/items?id=${id}`, undefined, 409);
    store.setKillSwitch("s5_reality_projection", false);
    store.setKillSwitch("s5_item_writes", false);
    store.setKillSwitch("s5_commitment_admission", false);
    expect((await request(`/kernel/items?id=${id}&placeId=study-desk`)).items).toEqual([]);
    await request("/kernel/proposals", {
      id,
      title: "不能伪造角色的邀请",
      suggestedActionId: " journey:balcony-reading ",
    }, 403);
    expect(store.listProposals(id)).toHaveLength(0);
    const { proposalId } = store.bookJourneys.propose(id, "turn-1", "place");
    store.setKillSwitch("s5_reality_projection", true);
    await request("/kernel/proposals/respond", { id, proposalId, decision: "accept" }, 409);
    expect(store.listProposals(id)[0]?.status).toBe("pending");
    store.setKillSwitch("s5_reality_projection", false);
    const first = {
      id,
      proposalId,
      expectedFactToken: initial.snapshot.presence.factToken,
      step: 0,
    };
    expect((await request("/kernel/reading/advance", first)).journey.status).toBe("pending");
    await request(
      "/kernel/intent",
      { ...first, actionId: "move:study-desk", idempotencyKey: "forged" },
      403,
    );
    await request("/kernel/proposals/respond", { id, proposalId, decision: "accept" });
    let result = await request("/kernel/reading/advance", first);
    expect(result.journey.step).toBe(1);
    expect((await request("/kernel/reading/advance", first)).journey.step).toBe(1);
    for (let i = 0; i < 8 && result.journey.status === "running"; i++) {
      result = await request("/kernel/reading/advance", {
        id,
        proposalId,
        step: result.journey.step,
        expectedFactToken: result.snapshot.presence.factToken,
      });
    }
    expect(result.journey.status).toBe("completed");
    expect((await request(`/kernel/items?id=${id}`)).items).toMatchObject([
      { itemId: "item:short-story-book", placeId: "balcony" },
    ]);
    expect(store.listItemLedger().filter((row) => row.primitive === "use:read")).toHaveLength(1);

    // S5.5 Batch 1: template fallback scenes & acquire intent gates
    const marketSceneBefore = await request("/kernel/world-scene?map=corner-market");
    expect(marketSceneBefore.scene.id).toBe("corner-market");
    expect(marketSceneBefore.scene.name.zh).toBe("街角小市集");
    expect(marketSceneBefore.placeThumbs["corner-market"]).toBeTruthy();

    const parkSceneBefore = await request("/kernel/world-scene?map=town-park");
    expect(parkSceneBefore.scene.id).toBe("town-park");
    expect(parkSceneBefore.scene.name.zh).toBe("街角公园");
    expect(parkSceneBefore.placeThumbs["town-park"]).toBeTruthy();

    const batch1 = store.installAbundanceBatch1({ personaId: id, dryRun: false });
    expect(batch1.applied).toBe(true);

    const marketScene = await request(`/kernel/world-scene?map=corner-market&personaId=${id}`);
    expect(marketScene.scene.id).toBe("corner-market");
    expect(marketScene.scene.name.zh).toBe("街角小市集");
    expect(marketScene.mapsIndex.maps.some((m: { id: string }) => m.id === "corner-market")).toBe(true);
    const marketCtrlIds = (marketScene.scene.controls as Array<{ objectId?: string; kind?: string }>).map(
      (c) => c.objectId || c.kind,
    );
    expect(marketCtrlIds).not.toContain("obj:bread-oven");
    expect(marketCtrlIds).not.toContain("obj:pastry-counter");
    expect(marketCtrlIds).toContain("reset");
    expect(marketCtrlIds).toContain("toggle");

    store.upsertObject({
      objectId: "obj:market-stall",
      placeId: "corner-market",
      name: "鲜鱼木摊",
      description: "街角小市集摆着鲜鱼的木摊",
    });
    const marketSceneWithObj = await request(`/kernel/world-scene?map=corner-market&personaId=${id}`);
    const marketCtrlWithObj = marketSceneWithObj.scene.controls as Array<{ objectId?: string; kind?: string; label?: { zh?: string } }>;
    expect(marketCtrlWithObj.some((c) => c.kind === "kernel_interact" && c.objectId === "obj:market-stall")).toBe(true);
    expect(marketCtrlWithObj.some((c) => c.objectId === "obj:bread-oven")).toBe(false);

    const parkScene = await request(`/kernel/world-scene?map=town-park&personaId=${id}`);
    expect(parkScene.scene.id).toBe("town-park");
    expect(parkScene.scene.name.zh).toBe("街角公园");
    expect(parkScene.mapsIndex.maps.some((m: { id: string }) => m.id === "town-park")).toBe(true);

    const cafeScene = await request(`/kernel/world-scene?map=seaside-cafe&personaId=${id}`);
    expect(cafeScene.scene.id).toBe("seaside-cafe");
    expect(cafeScene.scene.name.zh).toBe("海边咖啡馆");

    const moved = await request("/kernel/move-to", { id, targetLocationId: "corner-market" });
    expect(moved.snapshot.presence.currentLocationId).toBe("corner-market");
    expect(moved.snapshot.placeSources.some((s: { sourceId: string }) => s.sourceId === "src:market:salmon")).toBe(true);

    // Kill switch gates for acquire:<sourceId>
    store.setKillSwitch("s5_reality_projection", true);
    await request(
      "/kernel/intent",
      {
        id,
        actionId: "acquire:src:market:salmon",
        targetLocationId: "corner-market",
        expectedFactToken: moved.snapshot.presence.factToken,
        expectedGeneration: moved.snapshot.presence.runtimeGeneration,
        idempotencyKey: "acquire-blocked-proj",
      },
      409,
    );
    store.setKillSwitch("s5_reality_projection", false);
    store.setKillSwitch("s5_item_writes", true);
    await request(
      "/kernel/intent",
      {
        id,
        actionId: "acquire:src:market:salmon",
        targetLocationId: "corner-market",
        expectedFactToken: moved.snapshot.presence.factToken,
        expectedGeneration: moved.snapshot.presence.runtimeGeneration,
        idempotencyKey: "acquire-blocked-writes",
      },
      409,
    );
    store.setKillSwitch("s5_item_writes", false);

    const acquired = await request("/kernel/intent", {
      id,
      actionId: "acquire:src:market:salmon",
      targetLocationId: "corner-market",
      expectedFactToken: moved.snapshot.presence.factToken,
      expectedGeneration: moved.snapshot.presence.runtimeGeneration,
      idempotencyKey: "acquire-salmon-1",
    });
    expect(acquired.receipt.accepted).toBe(true);
    expect(acquired.snapshot.heldItems.some((it: { name: string }) => it.name === "新鲜三文鱼")).toBe(true);
    expect(
      acquired.snapshot.placeSources.find((s: { sourceId: string }) => s.sourceId === "src:market:salmon")?.remainingStock,
    ).toBe(1);

    // S5.5 Batch 2: wear / takeoff / craft route gates + /kernel/items Batch 2 fields
    const batch2 = store.installAbundanceBatch2({ personaId: id, dryRun: false });
    expect(batch2.applied).toBe(true);

    const movedHome = await request("/kernel/move-to", { id, targetLocationId: "home-living-room" });
    expect(movedHome.snapshot.presence.currentLocationId).toBe("home-living-room");

    const itemsPayload = await request(`/kernel/items?id=${id}`);
    expect(Array.isArray(itemsPayload.wornItems)).toBe(true);
    expect(itemsPayload.worldWeather?.summary).toBeTruthy();
    expect(Array.isArray(itemsPayload.availableRecipes)).toBe(true);

    store.setKillSwitch("s5_reality_projection", true);
    await request(`/kernel/items?id=${id}`, undefined, 409);
    const wearChoice = movedHome.snapshot.opportunity.allowedTransitions.find(
      (t: { actionId: string }) => t.actionId === "wear:item:wearable:trench-coat",
    );
    expect(wearChoice).toBeTruthy();
    await request(
      "/kernel/intent",
      {
        id,
        actionId: wearChoice.actionId,
        targetLocationId: wearChoice.targetLocationId,
        targetItemId: wearChoice.targetItemId,
        expectedItemRevision: wearChoice.itemRevision,
        expectedPlacementRevision: wearChoice.placementRevision,
        expectedFactToken: movedHome.snapshot.presence.factToken,
        expectedGeneration: movedHome.snapshot.presence.runtimeGeneration,
        idempotencyKey: "wear-blocked-proj",
      },
      409,
    );
    store.setKillSwitch("s5_reality_projection", false);
    store.setKillSwitch("s5_item_writes", true);
    await request(
      "/kernel/intent",
      {
        id,
        actionId: wearChoice.actionId,
        targetLocationId: wearChoice.targetLocationId,
        targetItemId: wearChoice.targetItemId,
        expectedItemRevision: wearChoice.itemRevision,
        expectedPlacementRevision: wearChoice.placementRevision,
        expectedFactToken: movedHome.snapshot.presence.factToken,
        expectedGeneration: movedHome.snapshot.presence.runtimeGeneration,
        idempotencyKey: "wear-blocked-writes",
      },
      409,
    );
    store.setKillSwitch("s5_item_writes", false);

    const wornRes = await request("/kernel/intent", {
      id,
      actionId: wearChoice.actionId,
      targetLocationId: wearChoice.targetLocationId,
      targetItemId: wearChoice.targetItemId,
      expectedItemRevision: wearChoice.itemRevision,
      expectedPlacementRevision: wearChoice.placementRevision,
      expectedFactToken: movedHome.snapshot.presence.factToken,
      expectedGeneration: movedHome.snapshot.presence.runtimeGeneration,
      idempotencyKey: "wear-trench-coat-1",
    });
    expect(wornRes.receipt.accepted).toBe(true);
    expect(wornRes.snapshot.wornItems.some((it: { name: string }) => it.name === "浅米色风衣")).toBe(true);
    const itemsAfterWear = await request(`/kernel/items?id=${id}`);
    expect(itemsAfterWear.wornItems.some((it: { name: string }) => it.name === "浅米色风衣")).toBe(true);

    const movedKitchen = await request("/kernel/move-to", { id, targetLocationId: "kitchen" });
    expect(movedKitchen.snapshot.presence.currentLocationId).toBe("kitchen");
    const craftChoice = movedKitchen.snapshot.opportunity.allowedTransitions.find(
      (t: { actionId: string }) => t.actionId === "craft:recipe:pan-seared-salmon",
    );
    expect(craftChoice).toBeTruthy();

    store.setKillSwitch("s5_reality_projection", true);
    await request(
      "/kernel/intent",
      {
        id,
        actionId: craftChoice.actionId,
        targetLocationId: "kitchen",
        expectedFactToken: movedKitchen.snapshot.presence.factToken,
        expectedGeneration: movedKitchen.snapshot.presence.runtimeGeneration,
        idempotencyKey: "craft-blocked-proj",
      },
      409,
    );
    store.setKillSwitch("s5_reality_projection", false);
    store.setKillSwitch("s5_item_writes", true);
    await request(
      "/kernel/intent",
      {
        id,
        actionId: craftChoice.actionId,
        targetLocationId: "kitchen",
        expectedFactToken: movedKitchen.snapshot.presence.factToken,
        expectedGeneration: movedKitchen.snapshot.presence.runtimeGeneration,
        idempotencyKey: "craft-blocked-writes",
      },
      409,
    );
    store.setKillSwitch("s5_item_writes", false);

    const craftedRes = await request("/kernel/intent", {
      id,
      actionId: craftChoice.actionId,
      targetLocationId: "kitchen",
      expectedFactToken: movedKitchen.snapshot.presence.factToken,
      expectedGeneration: movedKitchen.snapshot.presence.runtimeGeneration,
      idempotencyKey: "craft-salmon-1",
    });
    expect(craftedRes.receipt.accepted).toBe(true);
    expect(
      [...(craftedRes.snapshot.heldItems ?? []), ...(craftedRes.snapshot.placeItems ?? [])].some(
        (it: { name: string }) => it.name === "香煎三文鱼",
      ),
    ).toBe(true);

    // Goal multi-hop intent route + kill-switch / disabled gates + recentExperiences filtering on /kernel/items
    const atHomeForGoal = await request("/kernel/move-to", { id, targetLocationId: "home-living-room" });
    const salmonGoal = store.createGoal({
      personaId: id,
      title: "再去街角小市集买一份新鲜三文鱼",
      targetPlaceId: "corner-market",
      targetActionId: "acquire:src:market:salmon",
      targetCount: 1,
    });
    const oppForGoal = (await request(`/kernel/snapshot?id=${id}`)).snapshot;
    const goalChoice = oppForGoal.opportunity.allowedTransitions.find(
      (t: { kind: string; goalId?: string }) => t.kind === "goal" && t.goalId === salmonGoal.goalId,
    );
    expect(goalChoice).toBeTruthy();

    store.setKillSwitch("s5_reality_projection", true);
    await request(
      "/kernel/intent",
      {
        id,
        actionId: goalChoice.actionId,
        goalId: salmonGoal.goalId,
        opportunityId: oppForGoal.opportunity.opportunityId,
        expectedFactToken: oppForGoal.presence.factToken,
        expectedGeneration: oppForGoal.presence.runtimeGeneration,
        idempotencyKey: "goal-blocked-proj",
      },
      409,
    );
    store.setKillSwitch("s5_reality_projection", false);

    store.setKillSwitch("s5_item_writes", true);
    await request(
      "/kernel/intent",
      {
        id,
        actionId: goalChoice.actionId,
        goalId: salmonGoal.goalId,
        opportunityId: oppForGoal.opportunity.opportunityId,
        expectedFactToken: oppForGoal.presence.factToken,
        expectedGeneration: oppForGoal.presence.runtimeGeneration,
        idempotencyKey: "goal-blocked-writes",
      },
      409,
    );
    store.setKillSwitch("s5_item_writes", false);

    const disabledMarker = path.join(getAgentStateDir(id, resolveEmaConfig({ dataRoot: root })), ".ema_disabled");
    fs.mkdirSync(path.dirname(disabledMarker), { recursive: true });
    fs.writeFileSync(disabledMarker, "1", "utf8");
    await request(
      "/kernel/intent",
      {
        id,
        actionId: goalChoice.actionId,
        goalId: salmonGoal.goalId,
        opportunityId: oppForGoal.opportunity.opportunityId,
        expectedFactToken: oppForGoal.presence.factToken,
        expectedGeneration: oppForGoal.presence.runtimeGeneration,
        idempotencyKey: "goal-blocked-disabled",
      },
      409,
    );
    fs.rmSync(disabledMarker, { force: true });

    expect(atHomeForGoal.snapshot.presence.currentLocationId).toBe("home-living-room");
    const goalRes = await request("/kernel/intent", {
      id,
      actionId: goalChoice.actionId,
      goalId: salmonGoal.goalId,
      opportunityId: oppForGoal.opportunity.opportunityId,
      expectedFactToken: oppForGoal.presence.factToken,
      expectedGeneration: oppForGoal.presence.runtimeGeneration,
      idempotencyKey: "goal-salmon-route-1",
    });
    expect(goalRes.receipt.accepted).toBe(true);
    expect(goalRes.goalResult.hopReceipts.map((r: { actionId: string }) => r.actionId)).toEqual([
      "move:lighthouse-square",
      "move:corner-market",
    ]);
    expect(goalRes.snapshot.presence.currentLocationId).toBe("corner-market");
    expect(
      goalRes.snapshot.goals.find((g: { goalId: string }) => g.goalId === salmonGoal.goalId)?.status,
    ).toBe("completed");

    // Second goal hits SOURCE_SOLD_OUT setback; /kernel/items filters out thought & private experiences
    await request("/kernel/move-to", { id, targetLocationId: "home-living-room" });
    const soldOutGoal = store.createGoal({
      personaId: id,
      title: "还想去街角小市集买三文鱼",
      targetPlaceId: "corner-market",
      targetActionId: "acquire:src:market:salmon",
      targetCount: 1,
    });
    store.recordActorExperience({
      personaId: id,
      kind: "thought",
      placeId: "corner-market",
      summary: "心里盘算着晚饭吃三文鱼",
      subjectiveNote: "内部草稿不可直接当成事实",
    });
    store.recordActorExperience({
      personaId: id,
      kind: "setback",
      placeId: "private-storage",
      summary: "私密储藏室经历不能出现在公开投影",
    });
    const oppForSoldOut = (await request(`/kernel/snapshot?id=${id}`)).snapshot;
    const soldOutChoice = oppForSoldOut.opportunity.allowedTransitions.find(
      (t: { kind: string; goalId?: string }) => t.kind === "goal" && t.goalId === soldOutGoal.goalId,
    );
    expect(soldOutChoice).toBeTruthy();

    const soldOutRes = await request(
      "/kernel/intent",
      {
        id,
        actionId: soldOutChoice.actionId,
        goalId: soldOutGoal.goalId,
        opportunityId: oppForSoldOut.opportunity.opportunityId,
        expectedFactToken: oppForSoldOut.presence.factToken,
        expectedGeneration: oppForSoldOut.presence.runtimeGeneration,
        idempotencyKey: "goal-salmon-soldout-route",
      },
      409,
    );
    expect(soldOutRes.reasonCode).toBe("SOURCE_SOLD_OUT");
    expect(soldOutRes.snapshot.presence.currentLocationId).toBe("corner-market");
    expect(
      soldOutRes.snapshot.goals.find((g: { goalId: string }) => g.goalId === soldOutGoal.goalId)?.lastFeedback,
    ).toContain("卖完了");

    const itemsWithExp = await request(`/kernel/items?id=${id}`);
    expect(Array.isArray(itemsWithExp.recentExperiences)).toBe(true);
    expect(
      itemsWithExp.recentExperiences.some(
        (e: { kind: string; summary: string }) => e.kind === "setback" && e.summary.includes("卖完了"),
      ),
    ).toBe(true);
    expect(itemsWithExp.recentExperiences.some((e: { kind: string }) => e.kind === "thought")).toBe(false);
    expect(
      itemsWithExp.recentExperiences.some((e: { placeId?: string }) => e.placeId === "private-storage"),
    ).toBe(false);
  } finally {
    vi.useRealTimers();
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
