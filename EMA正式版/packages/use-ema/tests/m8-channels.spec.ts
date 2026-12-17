import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import {
  ensureEmaGlobalConfig,
  updateEmaWorldConfig,
  loadEmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { EmaFormalPlugin, setDataRootOverride, setPersonasDirOverride } from "../src/index.js";
import type { QQBotWorld } from "@local/ema-formal-world-qqbot/world";

it("isolates two QQ connections, deduplication, history, Bilibili state and old bindings across restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "ema-m8-"));
  const effects: (() => void | Promise<void>)[] = [];
  const stop = async () => {
    for (const fn of effects.splice(0).reverse()) await fn();
  };
  const network = vi.fn(() => {
    throw Error("no external calls");
  });
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("WebSocket", network);
  vi.stubEnv("EMA_PENGUIN_DATA_ROOT", root);
  try {
    const cfg = ensureEmaGlobalConfig({ dataRoot: root });
    for (const name of ["a", "b", "old"]) mkdirSync(join(cfg.personasDir, name));
    updateEmaWorldConfig(cfg.configPath, (w) => {
      w.installed = ["qqbot"];
      w.installed_by_persona = { old: ["qqbot"], b: ["qqbot"] };
      w.qqbot = {
        ...(w.qqbot as object),
        app_id: "900",
        transport: "passive",
        default_persona: "old",
      };
    });
    let plugin: EmaFormalPlugin;
    const boot = async () => {
      plugin = new EmaFormalPlugin();
      Object.assign(plugin, { paths: { root } });
      await plugin.setup({
        contributions: { personas: [], worlds: [] },
        effect: (fn: () => void) => {
          effects.push(fn);
        },
      } as any);
    };
    const call = async (id: string, body?: object, route = "/world-config", status = 200) => {
      const r = await plugin.routes.fetch(
        new Request(
          "http://localhost" + route + "?personaId=" + id,
          body
            ? {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ personaId: id, ...body }),
              }
            : {},
        ),
      );
      expect(r.status, route).toBe(status);
      return await r.json();
    };
    await boot();
    const setup = (id: string, appId: string, status = 200) =>
      call(
        id,
        {
          action: "configure",
          connector: "qqbot",
          testConnection: false,
          config: { appId, appSecret: "offline-fixture", transport: "passive", defaultPersona: id },
        },
        "/world-config",
        status,
      );
    expect((await call("old")).connectors.qqbot.appId).toBe("900");
    await setup("old", "999", 409);
    expect((await call("old")).connectors.qqbot.appId).toBe("900");
    expect((await call("a")).live.qqbot).toBeNull();
    await Promise.all([setup("a", "100"), setup("b", "100", 409)]);
    await setup("b", "200");
    await setup("b", "100", 409);
    await setup("a", "900", 409);
    await call(
      "a",
      { personaId: "b", action: "uninstall", connector: "qqbot" },
      "/world-config",
      400,
    );
    await call("unknown", undefined, "/world-config", 404);
    for (const id of ["a", "b"]) await call(id, { action: "install", connector: "bilibili" });
    const state = async (id: string) => call(id, undefined, "/world/bilibili/auth/status");
    expect((await state("a")).browserProfileDir).not.toEqual((await state("b")).browserProfileDir);
    const manager = (plugin! as any).personaWorlds;
    expect(manager.qqRoute("old").cfg.world.qqbot.appId).toBe("900");
    expect(manager.qqRoute("a").cfg.world.qqbot.dbPath).not.toBe(manager.qqRoute("b").cfg.world.qqbot.dbPath);
    const respond = vi
      .spyOn(manager.hooks, "respond")
      .mockImplementation(async (id) => "reply-" + id);
    for (const [id, appId] of [
      ["a", "100"],
      ["b", "200"],
    ]) {
      const view = await call(id);
      expect(view.live.qqbot).toMatchObject({ appId, defaultPersona: id });
      expect(JSON.stringify(view)).not.toContain("offline-fixture");
      const bot = manager.hubFor(id, "qqbot").registry.get("qqbot") as QQBotWorld;
      const reply = vi.spyOn(bot, "replyToChannel").mockResolvedValue({} as any);
      const event = {
        eventType: "C2C_MESSAGE_CREATE",
        data: { id: "same", author: { user_openid: "contact" }, content: "text-" + id },
      };
      await bot.handleInboundEvent(event);
      await bot.handleInboundEvent(event);
      await nextTurn();
      expect(reply).toHaveBeenCalledExactlyOnceWith("qqbot:c2c:contact", "reply-" + id, {
        replyToMsgId: "same",
      });
    }
    expect(respond).toHaveBeenCalledTimes(2);
    expect(respond.mock.calls[0][3]).not.toBe(respond.mock.calls[1][3]);
    await stop();
    await boot();
    for (const id of ["a", "b"]) {
      const items = await call(id, undefined, "/world/qqbot/channels/qqbot:c2c:contact/items");
      expect(items.items.map((m: any) => m.content)).toEqual(["text-" + id]);
    }
    const restarted = (plugin! as any).personaWorlds;
    const oldBot = restarted.hubFor("a", "qqbot").registry.get("qqbot") as QQBotWorld;
    const staleReply = vi.spyOn(oldBot, "replyToChannel").mockResolvedValue({} as any);
    const delayed = Promise.withResolvers<string>();
    const pending = vi.spyOn(restarted.hooks, "respond").mockReturnValue(delayed.promise);
    await oldBot.handleInboundEvent({
      eventType: "C2C_MESSAGE_CREATE",
      data: { id: "delayed", author: { user_openid: "contact" }, content: "later" },
    });
    await nextTurn();
    expect(pending).toHaveBeenCalledOnce();
    await setup("a", "300");
    delayed.resolve("late reply");
    await nextTurn();
    expect(staleReply).not.toHaveBeenCalled();
    const freshItems = await call("a", undefined, "/world/qqbot/channels/qqbot:c2c:contact/items");
    expect(freshItems.items).toEqual([]);
    await call("a", { action: "uninstall", connector: "qqbot" });
    await call("a", undefined, "/world/qqbot/status", 404);
    expect(restarted.qqRoute("a")).toBeUndefined();
    expect((await call("b")).live.qqbot.appId).toBe("200");
    expect(loadEmaGlobalConfig(cfg.configPath).world.qqbot?.defaultPersona).toBe("old");
    // Legacy requests carried only "id". They must identify the same private
    // store as the new endpoint, including after a plugin restart.
    const oldRequest = async (body: object, status = 200) => {
      const res = await plugin.routes.fetch(new Request("http://localhost/world-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ connector: "qqbot", ...body }),
      }));
      expect(res.status).toBe(status);
    };
    const mismatch = await plugin!.routes.fetch(new Request(
      "http://localhost/personas/a/world-config?personaId=b", {
        method: "POST", body: JSON.stringify({action:"uninstall",connector:"qqbot"}),
      }));
    expect(mismatch.status).toBe(400);
    await oldRequest({ action: "uninstall" }, 400);
    await oldRequest({ action: "uninstall", id: "unregistered" }, 404);
    const bHub = restarted.hubFor("b", "qqbot");
    await oldRequest({ action: "install", id: "a" });
    await oldRequest({ action: "configure", id: "a", testConnection: false,
      config: { appId: "400", appSecret: "fixture-a", transport: "passive" } });
    expect((await call("a")).live.qqbot.appId).toBe("400");
    await oldRequest({ action: "uninstall", id: "a" });
    expect((await call("a")).installed).not.toContain("qqbot");
    expect((await call("old")).live.qqbot.appId).toBe("900");
    expect(restarted.hubFor("b", "qqbot")).toBe(bHub);
    await oldRequest({ action: "uninstall", id: "old" });
    expect((await call("old")).installed).not.toContain("qqbot");
    await oldRequest({ action: "install", id: "old" });
    await oldRequest({ action: "configure", id: "old", testConnection: false,
      config: { appId: "900", transport: "passive" } }, 400);
    await setup("old", "900");
    await setup("a", "900", 409);
    expect(restarted.hubFor("b", "qqbot")).toBe(bHub);
    await stop();
    await boot();
    expect((await call("b")).live.qqbot.appId).toBe("200");
    expect((await call("old")).live.qqbot.appId).toBe("900");
    expect((await call("a")).installed).not.toContain("qqbot");
    expect(network).not.toHaveBeenCalled();
  } finally {
    await stop();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);
