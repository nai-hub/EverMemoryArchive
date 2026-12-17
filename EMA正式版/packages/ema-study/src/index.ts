import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { Bind, Interface, Module, Use, type Plugin } from "@prismshadow/penguin-core/plugin";
import { join } from "node:path";
import { Invalid, roomOf, session } from "./chat.js";

export const prefix = "/api/plugins/@local/ema-study";
type Env = { Variables: { user?: { userId: string } } };
import type { Brain } from "./agent.js";
export function routes(root: string, brain?: Brain, mount: string = prefix) {
  const app = new Hono<Env>();
  app.use("*", bodyLimit({ maxSize: 8192, onError: (c) => c.json({ error: "消息太长。" }, 413) }));
  app.all("*", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const user = c.get("user")?.userId;
    if (!user || typeof user !== "string") return c.json({ error: "请先登录 Penguin。" }, 401);
    const path = c.req.path.startsWith(mount + "/")
      ? c.req.path.slice(mount.length)
      : c.req.path.replace(/^\/study\//, "/");
    try {
      if (path === "/room" && c.req.method === "GET")
        return c.json(
          await session(root, user, roomOf(c.req.query("room")), undefined, false, brain),
        );
      if ((path === "/send" || path === "/control") && c.req.method === "POST") {
        if (!/^application\/json\b/i.test(c.req.header("content-type") ?? ""))
          return c.json({ error: "需要 JSON 消息。" }, 415);
        const body = await c.req.json().catch(() => null);
        return c.json(
          await session(root, user, roomOf(body?.room), body, path === "/control", brain),
        );
      }
      return c.json({ error: "没有这个入口。" }, 404);
    } catch (e) {
      return e instanceof Invalid
        ? c.json({ error: e.message }, 400)
        : c.json({ error: "暂时无法读取书房，请重试。" }, 503);
    }
  });
  return app;
}

@Interface()
export abstract class StudyPaths {
  abstract root: string;
}
@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-study.card",
        title: "EMA Study",
        titleZh: "EMA 书房",
        descriptionZh: "给小云和小鹿写信，邀请她们听曲，看看声音如何改变阅读进度。",
        shortDescription: "A shared study with two companions.",
        shortDescriptionZh: "双人书房与私聊",
        category: "learning-life",
        icon: "icon.svg",
        preinstall: false,
        onboarding: "ema-study",
      },
    ],
    "PluginLibraryModule.workbenches": [
      { id: "ema-study.workbench", name: "ema-study", path: "workbenches/ema-study" },
    ],
    "HttpModule.routes": [
      {
        id: "StudyRoutes.routes",
        prefix: "/api/plugins/@local/ema-study",
        auth: "user",
        order: 70,
      },
    ],
  },
})
export class EmaStudyPlugin {
  @Use() private readonly paths!: StudyPaths;
  @Bind("StudyRoutes.routes") routes!: Hono<Env>;
  private gpu?: Brain & { close(): Promise<void> };
  async dispose() {
    await this.gpu?.close();
  }
  async setup() {
    if (!this.paths.root) throw Error("Penguin storage unavailable");
    const file = process.env.EMA_STUDY_GGUF;
    const adapter = new URL("../local-gpu.mjs", import.meta.url);
    if (file) this.gpu = await (await import(adapter.href)).loadGPU(file);
    this.routes = routes(join(this.paths.root, "ema-study-m1"), this.gpu);
  }
}
const plugin: Plugin = { modules: [EmaStudyPlugin] };
export default plugin;
