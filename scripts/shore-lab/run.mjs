import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { withWorld, EmaBudgetLedger, EmaPersonalMemoStore, read, save } from "./bridge.mjs";
import { body, feedback, think, observe, remember, describe, fresh } from "./mind.mjs";
import { probes } from "./tests.mjs";

const godot = process.argv[2];
const epoch = Date.parse("2026-01-01T00:00:00+08:00");
const id = "shore:synthetic:01";
const hash = (obj) => createHash("sha256").update(JSON.stringify(obj)).digest("hex");
const day = (t) => Math.floor(t / 1440);
const caps = [4, 8, 16];
const source = (file) => readFileSync(join(import.meta.dirname, file), "utf8");
const root = process.cwd();
assert.match(root, /\/ema-shore-[\w-]+$/);
assert.equal(process.env.HOME, join(root, "home"), "Use run.py in a fresh directory");
const version = spawnSync(godot, ["--version"], { timeout: 5000, encoding: "utf8" });
assert.equal(version.status, 0, version.stderr);
assert.match(version.stdout, /^4\.8\./);

// Planned cold checkpoints: only serialized Godot state and scoped EMA memory
// cross the boundary. Broken/missing records fail closed, never re-seed a day.
async function experiment(cap, attention) {
  const dir = join(root, `${attention ? "attention" : "baseline"}-${cap}`);
  mkdirSync(dir);
  const policy = { maxModelSubmissionsPerDay: cap };
  const frames = [],
    decisions = [];
  let checkpoint = null;
  for (let part = 0; part < 8; part++) {
    const prior = part ? read(checkpoint) : null;
    let minute = prior?.minute ?? 420;
    const now = () => epoch + minute * 60000;
    const budget = new EmaBudgetLedger(join(dir, "budget.sqlite"), { now });
    const memos = new EmaPersonalMemoStore(join(dir, "memo.sqlite"), { now });
    const counts = () => budget.getSummary(policy, now()).submissions;
    const reserve = (key) =>
      budget.reserveAutonomousText({
        attemptKey: key,
        provider: "synthetic",
        model: "offline-utility",
        world: "shore",
        summary: "lab decision slot",
        maxCostMicros: 1,
        policy,
      });
    try {
      let mind;
      if (!prior) mind = fresh();
      else {
        assert.equal(prior.id, id);
        assert.equal(prior.worldDigest, hash(prior.state));
        const memo = memos.getItem(prior.memoId, id);
        assert(memo && !memos.getItem(prior.memoId, "shore:other"));
        mind = JSON.parse(memo.content);
        assert.equal(hash(mind), prior.digest);
        assert.equal(counts().month, decisions.length);
        assert.equal(reserve(decisions.at(-1).key).reason, "attempt_already_reserved");
      }
      const state = await withWorld(godot, prior?.state ?? null, async (view, step) => {
        assert.equal(view.minute, minute);
        if (prior) assert.deepEqual(view, prior.view);
        if (!part) observe(mind, view);
        const startDay = day(minute);
        let capped = false;
        for (let tick = 0; tick < 100; tick++) {
          const before = minute;
          let decided = false,
            note = "",
            action,
            goal;
          const night = minute % 1440 >= 21 * 60;
          if (night) {
            action = view.room === "bedroom" ? { op: "sleep" } : { op: "move", target: "bedroom" };
            goal = "准备入睡";
          } else if (view.energy < 18) {
            action = { op: "rest" };
            goal = "恢复体力";
          } else {
            if (!mind.plan && !capped && minute >= mind.next) {
              const key = `${id}:${minute}`;
              const auth = reserve(key);
              if (auth.allow) {
                // This is the only high-level reasoning boundary. No provider client.
                const packet = { perception: structuredClone(view), memory: structuredClone(mind) };
                const plan = think(packet.perception, packet.memory);
                decisions.push({ key, packet, plan: structuredClone(plan) });
                // A/B: only the length of an explicit idle intent changes. Cancel the
                // extension on a change to the perceived environment, never wake per tick.
                if (attention && plan.key === "idle")
                  plan.steps = Array.from({ length: 4 }, () => ({ op: "wait" }));
                mind.last[plan.key] = minute;
                mind.plan = plan;
                decided = true;
                assert(
                  budget.settleProviderSubmission(auth.reservationId, {
                    costMicros: 1,
                    promptTokens: 0,
                    responseTokens: 0,
                  }),
                );
              } else {
                assert.equal(auth.reason, "model_daily_submission_cap");
                capped = true;
                note = "今日决策额度用尽，仅维持作息";
              }
            }
            goal = mind.plan?.text ?? (capped ? "只维持作息" : "留一会儿空白");
            action = body(view, mind);
            if (!action) {
              mind.plan = null;
              note = "寻找未果，先搁置";
              action = { op: "wait" };
            }
          }
          const used = counts().today;
          const sleeping = action.op === "sleep";
          const { view: after, receipt } = await step(action);
          minute = after.minute;
          assert.equal(minute - before, receipt.spent);
          assert(!receipt.ok || minute > before);
          const result = feedback(mind, after, action, receipt);
          if (result) note = result;
          if (
            mind.plan?.key === "idle" &&
            (after.weather !== view.weather ||
              after.light !== view.light ||
              after.tide !== view.tide ||
              after.room !== view.room ||
              after.visible.join() !== view.visible.join())
          )
            mind.plan = null;
          const oldBook = mind.seen.book;
          observe(mind, after);
          if (oldBook && !mind.seen.book) note = "图鉴不在记得的位置";
          else if (!oldBook && mind.seen.book) note = "在这里看到了图鉴";
          if (!mind.plan) mind.next = minute + (!receipt.ok ? 60 : 0);
          if (!night && !mind.plan && action.op !== "wait" && action.op !== "rest")
            mind.next = Math.max(mind.next, minute + 20);
          if (sleeping) note = "一夜过去";
          frames.push({
            ...after,
            action: describe(action),
            goal,
            used: sleeping ? 0 : used,
            decided,
            ok: receipt.ok,
            note,
            memory: remember(mind),
            op: action.op,
            before,
            reason: receipt.reason,
            limited: capped && !night,
          });
          view = after;
          if (day(minute) !== startDay || (part === 0 && decisions.length === 3)) {
            assert.equal(day(minute), part);
            return;
          }
        }
        throw Error("step bound exceeded");
      });
      assert.equal(state.minute, minute);
      const memo = memos.addItem({
        scope: id,
        kind: "memo",
        title: `checkpoint ${part}`,
        content: JSON.stringify(mind),
      });
      checkpoint = join(dir, `checkpoint-${part}.json`);
      const { room, visible, held, weather, tide, light, energy } = frames.at(-1);
      save(checkpoint, {
        id,
        minute,
        state,
        view: { minute, room, visible, held, weather, tide, light, energy },
        memoId: memo.id,
        digest: hash(mind),
        worldDigest: hash(state),
      });
      assert.equal(counts().month, decisions.length);
    } finally {
      memos.dispose();
      budget.close();
    }
  }
  assert(frames.every((f) => !f.action.includes("undefined")));
  const days = Array.from({ length: 7 }, (_, i) => {
    const rows = frames.filter((f) => day(f.before) === i);
    const admitted = rows.filter((f) => f.decided).length;
    assert(admitted > 0 && admitted <= cap);
    assert.equal(rows.at(-1).op, "sleep");
    assert(rows.every((f) => !f.limited || (!f.decided && ["rest", "wait"].includes(f.op))));
    return {
      admitted,
      actions: rows.length,
      limitedMinutes: rows.reduce((n, f) => n + (f.limited ? f.minute - f.before : 0), 0),
    };
  });
  assert.equal(
    days.reduce((n, d) => n + d.admitted, 0),
    decisions.length,
  );
  save(join(dir, "thoughts.json"), decisions);
  save(join(dir, "frames.json"), frames);
  const summary = {
    cap,
    attention,
    days,
    decisions: decisions.length,
    actions: frames.length,
    rejected: frames.filter((f) => !f.ok).length,
    goalTypes: new Set(decisions.map((d) => d.plan.key.split(":")[0])).size,
    idleDecisions: decisions.filter((d) => d.plan.key === "idle").length,
    collections: frames.filter((f) => f.op === "put" && f.ok).length,
    meals: frames.filter((f) => f.op === "eat" && f.ok).length,
    reading: read(checkpoint).state.progress,
    drawings: read(checkpoint).state.drawings,
    digest: hash(frames),
  };
  console.log(JSON.stringify(summary));
  return { cap, frames: frames.slice(0, -1), summary };
}
const tests = await probes(godot);
const runs = [],
  controls = [];
for (const cap of caps) {
  const control = await experiment(cap, false);
  const run = await experiment(cap, true);
  const firstIdle = control.frames.findIndex((f) => f.goal === "留一会儿空白" && f.decided);
  const n = firstIdle === -1 ? control.frames.length : firstIdle + 1;
  assert.deepEqual(run.frames.slice(0, n), control.frames.slice(0, n));
  controls.push(control.summary);
  runs.push(run);
}
for (const run of runs.slice(1))
  assert.deepEqual(run.frames.slice(0, 4), runs[0].frames.slice(0, 4));
const report = {
  godot: version.stdout.trim(),
  node: process.version,
  mode: "offline-rule-control",
  tests,
  controls,
  results: runs.map((r) => r.summary),
};
writeFileSync("report.json", JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
const template = source("replay.html");
assert(template.trimEnd().endsWith("</html>"), "Incomplete replay template");
assert.equal(template.split("__SHORE_DATA__").length, 2);
writeFileSync(
  "shore.html",
  template.replace("__SHORE_DATA__", () => JSON.stringify(runs).replaceAll("<", "\\u003c")),
  { flag: "wx" },
);
console.log("PASS", join(root, "shore.html"));
