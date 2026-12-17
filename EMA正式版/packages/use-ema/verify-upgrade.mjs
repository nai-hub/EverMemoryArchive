import { mkdtempSync, symlinkSync, rmSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { Hono } from "hono";
import assert from "node:assert/strict";
import { readLibraryPackage } from "@prismshadow/penguin-core";
const tmp = mkdtempSync(join(tmpdir(), "ema-upgrade-"));
const rel = resolve(import.meta.dirname, "../../../.ema_releases");
try {
  symlinkSync(resolve(import.meta.dirname, "node_modules"), join(tmp, "node_modules"), "dir");
  for (const [dir, archive] of [
    ["m4", "local-ema-study-0.4.0.tgz"],
    ["m5", "local-ema-formal-0.9.0.tgz"],
  ]) {
    const cwd = join(rel, dir);
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd });
    const destination = join(tmp, dir);
    mkdirSync(destination);
    execFileSync("tar", ["xzf", archive, "-C", destination, "--strip-components=1"], { cwd });
  }
  const plugin = readLibraryPackage(join(tmp, "m5"));
  assert.equal(plugin.onboarding, "ema-formal");
  assert.ok(plugin.workbenches[0].files["ui/study/index.html"]);
  const old = await import(join(tmp, "m4/dist/index.js"));
  const next = await import(join(tmp, "m5/dist/index.js"));
  const embedded = await import(join(tmp, "m5/dist/study.js"));
  const dataRoot = join(tmp, "data");
  const dir = join(dataRoot, "ema-study-m1");
  const current = next.USE_EMA_API_PREFIX;
  const make = (legacy) => {
    const app = new Hono();
    app.use("*", async (c, n) => {
      c.set("user", { userId: "test" });
      await n();
    });
    if (legacy) app.route(old.prefix, old.routes(dir));
    else
      app.route(
        current,
        next.createEmaFormalRoutes({
          dataRoot,
          study: embedded.routes(dir, undefined, current + "/study"),
        }),
      );
    return async (room, body) => {
      const r = await app.request(
        (legacy ? old.prefix : current + "/study") + (body ? "/send" : "/room?room=" + room),
        body
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ room, ...body }),
            }
          : undefined,
      );
      assert.equal(r.status, 200);
      return r.json();
    };
  };
  const before = make(true);
  await before("yun", { id: "private", expected: 0, text: "来信 书签" });
  const action = { id: "invite", expected: 0, text: "邀请听曲" };
  await before("lu", action);
  const prior = await before("yun");
  for (const legacy of [false, false, true]) {
    const use = make(legacy);
    assert.deepEqual(await use("yun"), prior);
    assert.equal((await use("lu", action)).seq, 1);
    assert.equal((await use("group")).letters.length, 0);
  }
  const done = await make(false)("yun", { id: "accept", expected: 1, text: "确认邀请" });
  assert.equal(done.social.music.joint, true);
  assert.deepEqual(await make(true)("yun"), done);
  assert.equal((await embedded.routes(dir).request("/room?room=group")).status, 401);
  console.log("M4 → M5 → M4 OK, private letter, pending/accepted invite, dedup, auth, embedded UI");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
