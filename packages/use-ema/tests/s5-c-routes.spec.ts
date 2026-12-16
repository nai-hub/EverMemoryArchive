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

it("separates offline migration from workbench views and advances only an accepted reading proposal", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-reading-"));
  setDataRootOverride(root);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T12:00:00+08:00"));
  try {
    const app = createUseEmaRoutes({ dataRoot: root });
    const base = "/api/plugins/@local/ema-beta";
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
  } finally {
    vi.useRealTimers();
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
