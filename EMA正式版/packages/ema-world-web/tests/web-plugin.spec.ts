import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  SqliteWorldStore,
  WebWorld,
  ensureEmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import plugin, {
  EmaWorldWebPlugin,
  PACKAGE_NAME,
  WORLD_ID,
} from "../src/index.js";

describe("@local/ema-formal-world-web", () => {
  it("exports plugin metadata and constructs a WebWorld via EmaFormalPlugin.worlds binding", () => {
    expect(PACKAGE_NAME).toBe("@local/ema-formal-world-web");
    expect(WORLD_ID).toBe("web");
    expect(plugin.modules).toContain(EmaWorldWebPlugin);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-world-web-test-"));
    try {
      const cfg = ensureEmaGlobalConfig(path.join(tmpDir, "ema.toml"));
      const dbPath = path.join(tmpDir, "web-world.sqlite");
      const store = SqliteWorldStore.open(path.join(tmpDir, "store.sqlite"), WORLD_ID);
      try {
        const instance = new EmaWorldWebPlugin();
        const world = instance.world({ config: cfg, store, dbPath });
        expect(world).toBeInstanceOf(WebWorld);
        world.dispose?.();
      } finally {
        store.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
