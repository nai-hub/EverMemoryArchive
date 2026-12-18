import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { closeAllKernelStores, createPersona, getOrCreateKernelStore, resolveEmaConfig } from "../src/module.js";
import { createEmaFormalRoutes } from "../src/routes.js";

it("retires all illustrated QQ routes without executing or deleting historical schedules", async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), "ema-retired-"));
  const cfg = resolveEmaConfig({ dataRoot });
  try {
    createPersona({ id: "first", name: "First", summary: "fixture" }, cfg.personasDir, cfg);
    getOrCreateKernelStore(cfg);
    closeAllKernelStores();
    const db = new DatabaseSync(join(cfg.world.dataDir, "world-kernel.sqlite"));
    try {
      db.exec(`CREATE TABLE daily_journals(persona_id TEXT, status TEXT);
        INSERT INTO daily_journals VALUES ('first','planned'),('first','delivered')`);
      const app = createEmaFormalRoutes({ dataRoot });
      for (const [method, route] of [
        ["GET", "daily-journal"], ["GET", "journal/image"],
        ["POST", "daily-journal/schedule"], ["POST", "daily-journal/trigger"],
      ] as const) {
        const res = await app.request(`/kernel/${route}?personaId=first`, {
          method, ...(method === "POST" ? { body: JSON.stringify({ personaId: "first", force: true }) } : {}),
        });
        expect(res.status).toBe(404);
      }
      const state = await app.request("/kernel/life-rhythm?id=first");
      expect(await state.json()).toMatchObject({ personaId: "first", modelAvailable: false, lastTick: null });
      expect(db.prepare("SELECT status FROM daily_journals ORDER BY rowid").all())
        .toEqual([{ status: "planned" }, { status: "delivered" }]);
    } finally { db.close(); }
  } finally {
    closeAllKernelStores();
    rmSync(dataRoot, { recursive: true, force: true });
  }
});
