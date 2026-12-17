import { createServer } from "node:http";
import { Readable } from "node:stream";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { join, resolve, extname } from "node:path";
import { Hono } from "hono";
import * as studio from "./dist/index.js";
import { groupReply, localChat } from "./local-chat.mjs";

import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

const root = process.argv.includes("--test")
  ? mkdtempSync(join(tmpdir(), "ema-m5-ui-"))
  : resolve(import.meta.dirname, "../../../.ema_sandbox/m5-preview");
mkdirSync(root, { recursive: true, mode: 0o700 });
const ui = resolve(import.meta.dirname, "workbenches/ema-formal/ui");
const base = studio.USE_EMA_API_PREFIX;
const sandbox = {
  dataRoot: root,
  appDataDir: join(root, "app"),
  personasDir: join(root, "personas"),
  configPath: join(root, "config.toml"),
};
studio.setDataRootOverride(root);
const config = () => studio.resolveEmaConfig(sandbox);
const cfg = config();
const metadata = (name, slot) => {
  const dir = resolve(import.meta.dirname, "../ema-" + name);
  const manifest = JSON.parse(readFileSync(join(dir, "ifaces.json"), "utf8"));
  const [data] = Object.values(manifest.modules)[0].contributes["EmaFormalPlugin." + slot];
  return {
    ...data,
    contributionId: data.id,
    ...(slot === "personas" ? { personaDir: join(dir, "persona") } : {}),
  };
};
const builtinPersonas = ["atori", "aoi-rei", "sakana"].map((n) =>
  metadata("persona-" + n, "personas"),
);
const worldPlugins = ["web", "qqbot", "bilibili"].map((n) => metadata("world-" + n, "worlds"));
if (!existsSync(join(root, ".initialized")) && !studio.listPersonas(cfg.personasDir).length) {
  studio.importPersonaCard("atori", cfg.personasDir, builtinPersonas, cfg);
  mkdirSync(join(root, ".initialized"));
}
const gpu = process.env.EMA_STUDY_GGUF
  ? await (await import("../ema-study/local-gpu.mjs")).loadGPU(process.env.EMA_STUDY_GGUF)
  : undefined;
const model = gpu ? { provider: "local", modelId: gpu.name, label: gpu.name } : null;
const available = { models: model ? [model] : [], recommended: model, recommendedLight: model };
const app = new Hono();
const denied = () =>
  Response.json(
    { error: "此操作需要 Penguin 宿主。预览仅保存本地数据，未连接外部账号。" },
    { status: 403 },
  );
const safeWrites = new Set([
  "/moments",
  "/life",
  "/group",
  "/budget",
  "/persona/profile",
  "/persona/update",
  "/persona/avatar",
  "/persona/session",
  "/persona/story",
  "/persona/append-line",
  "/persona/archive/memory-edit",
  "/persona/archive/open-loop",
  "/kernel/intent",
  "/kernel/actor-enabled",
  "/kernel/kill-switch",
  "/kernel/proactive-preferences",
  "/kernel/goals",
  "/kernel/goals/status",
  "/kernel/proposals",
  "/kernel/proposals/respond",
  "/kernel/move-to",
  "/kernel/topology",
  "/kernel/sleep-schedule",
  "/kernel/life-rhythm",
  "/kernel/daily-plan",
  "/kernel/daily-journal/schedule",
  "/kernel/reading/advance",
  "/kernel/reading/cancel",
  "/kernel/items/observe",
  "/kernel/items/take",
  "/kernel/items/place",
  "/kernel/items/read",
  "/kernel/items/reserve",
  "/kernel/items/release",
]);
app.use("*", async (c, next) => {
  c.set("user", { userId: "demo" });
  const path = c.req.path.slice(base.length);
  const get = c.req.method === "GET";

  if (path === "/models" && get) return c.json({ ...available, success: true });
  if (path === "/persona/model" && get)
    return c.json({ success: true, available, model, lightModel: model });
  if (path === "/world/activity/status" && get)
    return c.json({ ok: true, personas: [], active: false });
  if (path === "/world/bilibili/auth/status" && get)
    return c.json({ authenticated: false, qr: { state: "idle" } });
  if (path.startsWith("/world/") || path === "/agents") return denied();
  if (!get) {
    const body = await c.req.raw
      .clone()
      .json()
      .catch(() => null);
    if (!body || typeof body !== "object") return c.json({ error: "请求无效" }, 400);
    try {
      if(path==="/moments"&&body.action==="publish")return denied();
      if (path === "/persona/create")
        return c.json(studio.createPersona(body, cfg.personasDir, config()));
      if (path === "/persona/import")
        return c.json(
          studio.importPersonaCard(body.cardId, cfg.personasDir, builtinPersonas, config(), {
            targetId: body.targetId,
          }),
        );
      if (path === "/world-config") {
        if (
          !["install", "uninstall", "bind"].includes(body.action) ||
          !worldPlugins.some((w) => w.worldId === body.connector)
        )
          return denied();
      } else if (path !== "/persona/chat" && !safeWrites.has(path)) return denied();
    } catch (err) {
      return c.json({ error: err.message }, 400);
    }
  }
  return next();
});
app.route(
  base,
  studio.createEmaFormalRoutes({
    ...sandbox,
    builtinPersonas,
    worldPlugins,
    chat: {
      private: (body, ctx) => localChat(studio, config(), gpu, body, ctx),
      group: (body) => groupReply(studio, config(), gpu, body),
    },
  }),
);
const server = createServer(async (req, res) => {
  const host = "127.0.0.1:" + server.address().port;
  if (
    req.headers.host !== host ||
    (req.headers.origin && req.headers.origin !== "http://" + host) ||
    req.headers["sec-fetch-site"] === "cross-site"
  )
    return res.writeHead(403).end();
  try {
    const url = new URL(req.url, "http://" + host);
    res.setHeader("Cache-Control", "private, no-store");
    if (url.pathname.startsWith(base + "/")) {
      if (url.pathname.includes("%") || url.pathname.includes("//"))
        return res.writeHead(400).end();
      const chunks = [];
      let size = 0;
      for await (const buf of req) {
        size += buf.length;
        if (size > 2 * 1024 * 1024) return res.writeHead(413).end();
        chunks.push(buf);
      }
      const signal = new AbortController();
      res.on("close", () => signal.abort());
      const response = await app.request(url.href, {
        method: req.method,
        headers: { "content-type": req.headers["content-type"] || "" },
        body: chunks.length ? Buffer.concat(chunks) : undefined,
        signal: signal.signal,
      });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body)
        Readable.fromWeb(response.body)
          .on("error", () => res.destroy())
          .pipe(res);
      else res.end();
      return;
    }
    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (!/^(study\/|dist\/)?[a-z-]+\.(html|js|css|svg)$/.test(file))
      return res.writeHead(404).end();
    let bytes = readFileSync(join(ui, file));
    if (file === "index.html")
      bytes = bytes
        .toString()
        .replace(
          /<div id="local-preview-note" hidden>.*?<\/div>/,
          '<div id="local-preview-note">本地工坊 · 角色与预算保存在本机。QQ 和 B 站需在 Penguin 中连接，预览不会外发消息。</div>',
        );
    res
      .writeHead(200, {
        "Content-Type":
          {
            ".js": "text/javascript",
            ".css": "text/css",
            ".html": "text/html",
            ".svg": "image/svg+xml",
          }[extname(file)] + "; charset=utf-8",
      })
      .end(bytes);
  } catch {
    res.writeHead(500).end();
  }
});
server.listen(0, "127.0.0.1", () => console.log("http://127.0.0.1:" + server.address().port));
