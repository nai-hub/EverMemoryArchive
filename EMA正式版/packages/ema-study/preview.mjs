import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve, extname } from "node:path";
import { Hono } from "hono";
import { routes, prefix } from "./dist/index.js";
const root = resolve(import.meta.dirname, "../../../.ema_sandbox/m4-preview");
const ui = resolve(import.meta.dirname, "workbenches/ema-study/ui");
const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", { userId: "demo" });
  await next();
});
const gpu = process.env.EMA_STUDY_GGUF
  ? await (await import("./local-gpu.mjs")).loadGPU(process.env.EMA_STUDY_GGUF)
  : undefined;
app.route(prefix, routes(root, gpu));
const server = createServer(async (req, res) => {
  try {
    const host = "127.0.0.1:" + server.address().port;
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== "http://" + host) ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return res.writeHead(403).end();
    const url = new URL(req.url, "http://" + host);
    res.setHeader("Cache-Control", "no-store");
    if (url.pathname.startsWith(prefix + "/")) {
      let size = 0;
      const body = [];
      for await (const part of req) {
        size += part.length;
        if (size > 8192) return res.writeHead(413).end();
        body.push(part);
      }
      const response = await app.request(url.href, {
        method: req.method,
        headers: { "content-type": req.headers["content-type"] || "" },
        body: body.length ? Buffer.concat(body) : undefined,
      });
      res
        .writeHead(response.status, { "Content-Type": "application/json" })
        .end(await response.text());
      return;
    }
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    if (!/^\/[a-z]+\.(html|css|js|svg)$/.test(path)) return res.writeHead(404).end();
    const data = readFileSync(ui + path);
    res
      .writeHead(200, {
        "Content-Type": {
          ".html": "text/html; charset=utf-8",
          ".js": "text/javascript",
          ".css": "text/css",
          ".svg": "image/svg+xml",
        }[extname(path)],
      })
      .end(data);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(Number(process.argv[2] ?? 0), "127.0.0.1", () =>
  console.log("http://127.0.0.1:" + server.address().port),
);
