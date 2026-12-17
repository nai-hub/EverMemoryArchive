import type { WorkbenchPackage } from "@prismshadow/penguin-server/plugin";

// A media session gives Penguin a place to store generated files. No chat turn runs.
export default {
  modules: {
    Workbench: {
      create(ctx) {
        return {
          api: {
            main: {
              async handle(req) {
                if (req.method === "GET" && ["/health", "/api/health"].includes(req.path)) {
                  return { body: { ok: true, workbench: "godot-ema", source: "fixture", writable: false } };
                }
                if (req.method === "POST" && req.path === "/media-session") {
                  const { sessionId } = await ctx.use.host.createSession({ approvalMode: "deny-all" });
                  return { body: { sessionId } };
                }
                return { status: 404, body: { error: "not_found" } };
              },
            },
          },
        };
      },
    },
  },
} satisfies WorkbenchPackage;
