import { loadGPU } from "./local-gpu.mjs";
import { routes, prefix } from "./dist/index.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import assert from "node:assert/strict";
const root = mkdtempSync(join(tmpdir(), "ema-e13-"));
const gpu = await loadGPU(process.env.EMA_STUDY_GGUF);
const app = new Hono();
let attempts = 0;
app.use("*", async (c, next) => {
  c.set("user", { userId: "synthetic" });
  await next();
});
app.route(
  prefix,
  routes(root, {
    ...gpu,
    generate(p, signal) {
      attempts++;
      const t = performance.now();
      return gpu
        .generate(p, signal)
        .then((raw) => {
          const d = JSON.parse(raw);
          console.log({
            attempts,
            ms: Math.round(performance.now() - t),
            input: gpu.count(p),
            action: d.action,
            recall: !!d.recall,
            hasIntent: !!d.intent,
          });
          return raw;
        })
        .catch((e) => {
          console.error(e.message.slice(0, 160));
          throw e;
        });
    },
  }),
);
try {
  let expected = 0;
  const together = process.argv.includes("--m4");
  const inputs = together
    ? [
        ["lu", "看看小云在不在，要是你有兴趣，可以约她听一首曲子。"],
        ["yun", "你想怎么安排接下来的时间？你自己决定。"],
        ["lu", "你想继续刚才的计划，还是做点别的？"],
      ]
    : [
        ["yun", "今天下午有点无聊，你有什么打算？"],
        ["yun", "请帮我拿起桌上的书，先别读。"],
        ["lu", "你觉得一起喝杯茶怎么样？"],
      ];
  for (const [room, text] of inputs) {
    const request = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: crypto.randomUUID(), expected, room, text, ai: true }),
    };
    const v = await (await app.request(prefix + "/send", request)).json();
    const before = attempts;
    console.log({ room, reply: v.messages.at(-1).text, seq: v.seq });
    expected = v.seq;
    await app.request(prefix + "/send", request);
    assert.equal(attempts, before);
  }
  assert.ok(attempts > 0 && attempts <= 6);
} finally {
  await gpu.close();
  rmSync(root, { recursive: true, force: true });
}
