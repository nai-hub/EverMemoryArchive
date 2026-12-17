import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import type { KernelSnapshot } from "@prism-shadow/EverMemoryArchive";
import {
  closeAllKernelStores,
  createUseEmaRoutes,
  getOrCreateKernelStore,
  resolveEmaConfig,
  setDataRootOverride,
  setPersonasDirOverride,
} from "../src/index.js";

it("persists one home and the chosen lamp state through real plugin routes without implicit provisioning", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-s5-home-routes-"));
  setDataRootOverride(root);
  try {
    const id = "atori";
    const app = createUseEmaRoutes({ dataRoot: root });
    const request = async (route: string, body?: Record<string, unknown>, status = 200) => {
      const response = await app.request(
        `/api/plugins/@local/ema-formal${route}`,
        body
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {},
      );
      const data = await response.json();
      expect(response.status, `${route}: ${data.error ?? ""}`).toBe(status);
      return data;
    };
    const snapshot = async (): Promise<KernelSnapshot> =>
      (await request(`/kernel/snapshot?id=${id}`)).snapshot;
    await request("/persona/create", { id, name: "合成住户", owner: "测试" });
    const open = () => getOrCreateKernelStore(resolveEmaConfig({ dataRoot: root }));
    const store = open();
    const preview = store.installHousehold({ personaId: id });
    expect(preview.dryRun).toBe(true);
    expect(preview.newItemIds.length).toBeGreaterThan(0);
    expect((await snapshot()).placeItems).toBeUndefined();
    expect(() => store.installHousehold({ personaId: id, dryRun: false })).toThrow(/KILL_SWITCH/);
    store.setKillSwitch("s5_item_writes", false);
    store.setKillSwitch("s5_reality_projection", false);
    expect((await snapshot()).placeItems).toEqual([]);
    expect(store.installHousehold({ personaId: id, dryRun: false }).newItemIds).toEqual(
      preview.newItemIds,
    );
    const before = await snapshot();
    const lamp = before.placeItems!.find((item) => item.allowedUses.includes("use:turn_on"))!;
    expect(lamp.meta.powered).toBe(false);
    const turnOn = before.opportunity.allowedTransitions.find(
      (t) => t.kind === "use" && t.targetItemId === lamp.itemId,
    )!;
    expect(turnOn.actionId).toMatch(/^use:turn_on:/);
    const cmd = {
      id,
      opportunityId: before.opportunity.opportunityId,
      targetLocationId: turnOn.targetLocationId,
      actionId: turnOn.actionId,
      targetItemId: lamp.itemId,
      targetContainerId: turnOn.targetContainerId,
      expectedFactToken: before.presence.factToken,
      expectedGeneration: before.presence.runtimeGeneration,
      expectedItemRevision: lamp.revision,
      expectedPlacementRevision: lamp.placementRevision,
      expectedContainerRevision: before.authorizedContainers?.find(
        (c) => c.containerId === lamp.containerId,
      )?.revision,
      idempotencyKey: "test:lamp:1",
    };
    await request(
      "/kernel/intent",
      { ...cmd, expectedGeneration: undefined, idempotencyKey: "missing-generation" },
      409,
    );
    await request(
      "/kernel/intent",
      { ...cmd, opportunityId: "stale", idempotencyKey: "wrong-opportunity" },
      409,
    );
    expect(store.getItemProjection(lamp.itemId)?.meta.powered).toBe(false);
    const applied = await request("/kernel/intent", cmd);
    expect(applied.receipt.accepted).toBe(true);
    await request("/kernel/intent", cmd);
    closeAllKernelStores();
    const reopened = open();
    expect(reopened.installHousehold({ personaId: id, dryRun: false }).status).toBe("unchanged");
    const after = await snapshot();
    expect(after.presence.personaId).toBe(id);
    expect(after.placeItems!.filter((it) => it.itemId === lamp.itemId)).toMatchObject([
      { meta: { powered: true } },
    ]);
    const uses = after.opportunity.allowedTransitions.filter(
      (t) => t.kind === "use" && t.targetItemId === lamp.itemId,
    );
    expect(uses.map((t) => t.actionId)).toEqual([`use:turn_off:${lamp.itemId}`]);
    reopened.setKillSwitch("s5_reality_projection", true);
    const hidden = await snapshot();
    expect(hidden.placeItems).toBeUndefined();
    for (const history of [hidden.recentActivities, hidden.recentEvents, hidden.episodes]) {
      expect(JSON.stringify(history)).not.toContain(lamp.itemId);
      expect(JSON.stringify(history)).not.toContain(lamp.name);
    }
    await request("/kernel/intent", cmd, 409);
    await request(`/kernel/items?id=${id}`, undefined, 409);
    expect(reopened.getItemProjection(lamp.itemId)?.meta.powered).toBe(true);
  } finally {
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
