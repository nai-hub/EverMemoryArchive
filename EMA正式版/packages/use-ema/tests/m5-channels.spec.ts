import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { BilibiliWorld } from "@prism-shadow/EverMemoryArchive";
import { EmaWorldBilibiliPlugin } from "../../ema-world-bilibili/src/index.js";
import { EmaWorldQQBotPlugin, QQBotWorld } from "../../ema-world-qqbot/src/index.js";
import {
  EmaFormalPlugin,
  setDataRootOverride,
  setPersonasDirOverride,
  type EmaWorldFactory,
} from "../src/index.js";

function contribution(name: string, moduleName: string, code: EmaWorldFactory) {
  const file = new URL(`../../ema-world-${name}/ifaces.json`, import.meta.url);
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  const [data] = manifest.modules[moduleName].contributes["EmaFormalPlugin.worlds"];
  expect(data.worldId).toBe(name);
  return { id: data.id, data, code };
}

it("mounts the formal QQ and Bilibili plugins and clears live QQ routing on unbind", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-m5-channels-"));
  const dispose: (() => void | Promise<void>)[] = [];
  const network = vi.fn(() => {
    throw new Error("network disabled");
  });
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("WebSocket", network);
  vi.stubEnv("EMA_PENGUIN_DATA_ROOT", root);
  try {
    const plugin = new EmaFormalPlugin();
    Object.assign(plugin, { paths: { root } });
    const qq = new EmaWorldQQBotPlugin();
    const bili = new EmaWorldBilibiliPlugin();
    const dispatch = vi.fn(async () => ({
      personaId: "test_persona",
      handledByAgent: true,
      replyText: "already handled",
    }));
    await plugin.setup({
      contributions: {
        personas: [],
        worlds: [
          contribution("qqbot", "EmaWorldQQBotPlugin", (deps) =>
            qq.world({ ...deps, dispatchToCompanion: dispatch }),
          ),
          contribution("bilibili", "EmaWorldBilibiliPlugin", bili.world),
        ],
      },
      effect: (fn: () => void | Promise<void>) => {
        dispose.push(fn);
      },
    } as Parameters<EmaFormalPlugin["setup"]>[0]);
    const request = async (route: string, body?: object, status = 200) => {
      const response = await plugin.routes.fetch(
        new Request(
          "http://localhost" + route,
          body
            ? {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
              }
            : {},
        ),
      );
      const data = await response.json();
      expect(response.status, route).toBe(status);
      return data;
    };
    const qqWorld = plugin.worldHub.registry.get("qqbot") as QQBotWorld;
    expect(qqWorld).toBeInstanceOf(QQBotWorld);
    expect(plugin.worldHub.registry.get("bilibili")).toBeInstanceOf(BilibiliWorld);
    const config = await request("/world-config");
    expect(config.server.activeWorlds).toEqual(expect.arrayContaining(["qqbot", "bilibili"]));
    expect(config.live.qqbot).toMatchObject({ configured: false, dispatchMode: "active-hook" });
    expect(config.live.bilibili).toMatchObject({ passive: true, authenticated: false });
    const auth = await request("/world/bilibili/auth/status");
    expect(auth.browserProfileDir).toBe(path.join(config.server.dataDir, "bilibili-profile"));
    expect(auth.browserProfileDir.startsWith(root + path.sep)).toBe(true);
    expect(auth.qr.state).toBe("idle");
    const { actions } = await request("/world/bilibili/actions");
    expect(actions.map((a: { name: string }) => a.name)).toEqual(
      expect.arrayContaining(["browse", "inspect", "watch", "listen"]),
    );
    await request("/world/bilibili/actions/comment", {}, 403);
    const bind = (personaId: string) =>
      request("/world-config", { action: "bind", connector: "qqbot", personaId });
    await bind("test_persona");
    expect((await request("/world/qqbot/status")).defaultPersona).toBe("test_persona");
    const event = {
      eventType: "C2C_MESSAGE_CREATE",
      data: { id: "m1", content: "你好", author: { user_openid: "friend" } },
    };
    await qqWorld.handleInboundEvent(event);
    await qqWorld.handleInboundEvent(event);
    await nextTurn();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        worldId: "qqbot",
        channelId: "qqbot:c2c:friend",
        messageId: "m1",
        preferredPersonaId: "test_persona",
        content: "你好",
      }),
    );
    await bind("");
    expect((await request("/world-config")).bindings.qqbot).toBeUndefined();
    expect((await request("/world/qqbot/status")).defaultPersona).toBeNull();
    expect(network).not.toHaveBeenCalled();
  } finally {
    for (const fn of dispose.reverse()) await fn();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
