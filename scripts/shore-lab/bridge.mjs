import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdtempSync,
  copyFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { registerHooks } from "node:module";

// Load the actual workspace sources; don't trust an old dist or initialize the plugin.
const hook = registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === "../activities/quiet-policy.js" ? "../activities/quiet-policy.ts" : specifier,
      context,
    );
  },
});
export const { EmaBudgetLedger } = await import("../../packages/ema/src/budget/index.ts");
export const { EmaPersonalMemoStore } =
  await import("../../packages/ema/src/personal/memo-store.ts");
hook.deregister();

export const read = (file) => JSON.parse(readFileSync(file, "utf8"));
export function save(file, data) {
  writeFileSync(file + ".tmp", JSON.stringify(data), { flag: "wx" });
  renameSync(file + ".tmp", file);
}

// Serialize the authoritative world only at this boundary. No hidden state in the
// return value to the actor; even a failed physical action has a receipt.
export async function withWorld(engine, snapshot, run) {
  const dir = mkdtempSync(join(process.cwd(), "engine-"));
  copyFileSync(join(import.meta.dirname, "world.gd"), join(dir, "world.gd"));
  writeFileSync(
    join(dir, "project.godot"),
    'config_version=5\n[application]\nconfig/name="Shore Lab"\n',
  );
  const child = spawn(
    engine,
    [
      "--headless",
      "--audio-driver",
      "Dummy",
      "--path",
      dir,
      "--script",
      "res://world.gd",
      "--",
      dir,
    ],
    { cwd: dir, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "",
    finished = false;
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (log += chunk));
  const exit = new Promise((resolve) => {
    child.on("error", (error) => {
      log += error.message;
    });
    child.once("close", (code) => {
      finished = true;
      resolve(code);
    });
  });
  const timer = setTimeout(() => {
    if (!finished) child.kill("SIGTERM");
  }, 30000);
  let n = 0,
    state = snapshot;
  function send(action) {
    const i = n++;
    save(join(dir, `req${i}.json`), { state, action: { target: "", item: "", ...action } });
    return join(dir, `res${i}.json`);
  }
  async function step(action) {
    const file = send(action);
    const until = Date.now() + 8000;
    while (!existsSync(file)) {
      if (finished || Date.now() > until) throw Error("No Godot reply: " + log);
      await sleep(3);
    }
    const result = read(file);
    assert(result.state && result.view && typeof result.receipt?.ok === "boolean");
    state = result.state;
    return { view: result.view, receipt: result.receipt };
  }
  try {
    const { view, receipt } = await step({ op: "sense" });
    assert(receipt.ok);
    await run(view, step);
    return state;
  } finally {
    if (!finished) send({ op: "quit" });
    const code = await exit;
    clearTimeout(timer);
    writeFileSync(join(dir, "godot.log"), log);
    assert.equal(code, 0, log);
    assert(!log.includes("ERROR:"), log);
  }
}
