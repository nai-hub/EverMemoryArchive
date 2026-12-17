import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BilibiliWorld,
  SqliteWorldStore,
  ensureEmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import plugin, { EmaWorldBilibiliPlugin, PACKAGE_NAME, WORLD_ID } from "../src/index.js";

describe("@local/ema-formal-world-bilibili", () => {
  it("restores only the Bilibili state belonging to this workshop", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-bili-scope-"));
    const store = SqliteWorldStore.open(":memory:", WORLD_ID);
    try {
      const config = ensureEmaGlobalConfig(path.join(root, "ema.toml"));
      const instance = new EmaWorldBilibiliPlugin();
      for (const id of ["first", "second"]) {
        const dataDir = path.join(root, id);
        fs.mkdirSync(dataDir);
        if (id === "first") {
          fs.writeFileSync(
            path.join(dataDir, "bilibili-storage-state.json"),
            JSON.stringify({
              cookies: [
                { name: "SESSDATA", value: "offline-fixture" },
                { name: "DedeUserID", value: "12345" },
              ],
            }),
          );
        }
        const world = instance.world({
          config: {
            ...config,
            world: {
              ...config.world,
              dataDir,
              bilibili: { ...config.world.bilibili, dbPath: ":memory:" },
            },
          },
          store,
          dbPath: ":memory:",
        }) as BilibiliWorld;
        try {
          expect(world.getAuthStatus()).toMatchObject({
            authenticated: id === "first",
            uid: id === "first" ? "12345" : null,
          });
        } finally {
          world.dispose();
        }
      }
    } finally {
      store.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("exports plugin metadata and constructs a BilibiliWorld via EmaFormalPlugin.worlds binding", () => {
    expect(PACKAGE_NAME).toBe("@local/ema-formal-world-bilibili");
    expect(WORLD_ID).toBe("bilibili");
    expect(plugin.modules).toContain(EmaWorldBilibiliPlugin);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-world-bilibili-test-"));
    try {
      const cfg = ensureEmaGlobalConfig(path.join(tmpDir, "ema.toml"));
      const dbPath = path.join(tmpDir, "bilibili-world.sqlite");
      const store = SqliteWorldStore.open(path.join(tmpDir, "store.sqlite"), WORLD_ID);
      try {
        const instance = new EmaWorldBilibiliPlugin();
        const world = instance.world({ config: cfg, store, dbPath });
        expect(world).toBeInstanceOf(BilibiliWorld);
        world.dispose?.();
      } finally {
        store.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
