import { DatabaseSync } from "node:sqlite";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  loadEmaGlobalConfig,
  validateBudgetPolicyConfig,
  type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import type { UseEmaRuntimeOptions } from "../shared.js";
import { getAgentStateDir, SAFE_SEGMENT_RE } from "../shared.js";
import { getOrCreateKernelStore } from "../routes/kernel-world.js";
import { getOrCreateBudgetLedgerForPersona } from "./budget-ledger.js";
import { generateMomentIllustration } from "./world-asset-gen.js";
import { listPersonas } from "./persona-store.js";

type Cfg = EmaGlobalConfig;
const deadline = 180000;
const zone = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const clock = (ms: number) => zone.format(ms).split(" ");
const statusText: Record<string, string> = {
  working: "正在绘制",
  done: "今日已发布",
  blocked: "请检查生图开关和预算",
  unknown_binding: "请检查 Penguin 生图模型及价格配置，今日已停止发布",
  failed: "生图未完成，今日不再自动尝试",
  stopped: "设置已变更，已停止发布",
  expired: "上次生成未确认，今日不再自动尝试",
};
function open(cfg: Cfg) {
  const db = new DatabaseSync(join(cfg.world.dataDir, "moments.sqlite"));
  try {
    db.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS schedules(actor TEXT PRIMARY KEY,enabled INTEGER NOT NULL,time TEXT NOT NULL,revision INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS entries(actor TEXT NOT NULL,day TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,text TEXT,reason TEXT,PRIMARY KEY(actor,day));`);
    const cols = db.prepare("PRAGMA table_info(entries)").all() as Array<{ name?: string }>;
    if (!cols.some((c) => c.name === "reason")) {
      db.exec("ALTER TABLE entries ADD COLUMN reason TEXT;");
    }
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
function valid(cfg: Cfg, id: string) {
  if (typeof id !== "string" || !SAFE_SEGMENT_RE.test(id)) return false;
  try {
    return (
      lstatSync(join(cfg.personasDir, id)).isDirectory() &&
      lstatSync(join(cfg.personasDir, id, "persona.toml")).isFile()
    );
  } catch {
    return false;
  }
}
function roster(cfg: Cfg) {
  return listPersonas(cfg.personasDir)
    .map((p) => p.id)
    .filter((id) => valid(cfg, id));
}
function schedule(db: DatabaseSync, id: string) {
  const row = db.prepare("SELECT * FROM schedules WHERE actor=?").get(id);
  return {
    enabled: !!row?.enabled,
    time: String(row?.time ?? "20:00"),
    revision: Number(row?.revision ?? 0),
  };
}
function feed(cfg: Cfg, db: DatabaseSync, now: number) {
  const ids = roster(cfg);
  const [today] = clock(now);
  const latestCfg = (() => {
    try {
      return loadEmaGlobalConfig(cfg.configPath);
    } catch {
      return cfg;
    }
  })();
  const policy = validateBudgetPolicyConfig(latestCfg.budget);
  const kernel = getOrCreateKernelStore(cfg);
  const imageGenAllowed =
    policy.imageGenEnabled &&
    policy.modelCallsEnabled &&
    !kernel.isKillSwitchDisabled("image_gen") &&
    !kernel.isKillSwitchDisabled("world_evolution");
  const settings = ids.map((personaId) => {
    const { enabled, time } = schedule(db, personaId);
    const entry = db
      .prepare("SELECT status,created,reason FROM entries WHERE actor=? AND day=?")
      .get(personaId, today);
    const state = !entry
      ? enabled
        ? "waiting"
        : "off"
      : entry.status === "working" && Number(entry.created) + deadline <= now
        ? "expired"
        : String(entry.status);
    const presence = kernel.ensurePresence(personaId);
    const disabledFile = actorDisabled(cfg, personaId);
    const summary = getOrCreateBudgetLedgerForPersona(personaId, cfg.personasDir)?.getSummary(
      policy,
      now,
    )?.imageGen;
    return {
      personaId,
      enabled,
      time,
      status: statusText[state] ?? (enabled ? "等待发布" : "未开启自动发布"),
      todayDate: today,
      state,
      reason: entry?.reason ? String(entry.reason) : null,
      updatedAt: entry?.created ? Number(entry.created) : null,
      imageGen: {
        enabled: Boolean(imageGenAllowed && presence.enabled && !disabledFile),
        todayUsd: summary?.todayUsd ?? 0,
        dailyCapUsd: summary?.dailyCapUsd ?? policy.imageGenDailyCapUsd,
        countToday: summary?.countToday ?? 0,
        maxPerDay: summary?.maxPerDay ?? policy.maxImageGenPerDay,
      },
    };
  });
  const posts = db
    .prepare(
      "SELECT actor,day,text,created FROM entries WHERE status='done' ORDER BY created DESC,actor LIMIT 100",
    )
    .all()
    .filter((r) => ids.includes(String(r.actor)))
    .map((r) => ({
      id: r.actor + "_" + r.day,
      personaId: r.actor,
      dayDate: r.day,
      text: r.text,
      createdAt: r.created,
      imageUrl: "moments/image?personaId=" + r.actor + "&day=" + r.day,
    }));
  const history = db
    .prepare(
      "SELECT actor,day,status,created,text,reason FROM entries ORDER BY day DESC,created DESC",
    )
    .all()
    .filter((r) => ids.includes(String(r.actor)))
    .slice(0, 60)
    .map((r) => {
      const actor = String(r.actor);
      const day = String(r.day);
      const createdAt = Number(r.created);
      const rawStatus = String(r.status);
      const state =
        rawStatus === "working" && createdAt + deadline <= now ? "expired" : rawStatus;
      return {
        id: actor + "_" + day,
        personaId: actor,
        dayDate: day,
        state,
        status: statusText[state] ?? state,
        text: r.text ?? null,
        reason: r.reason ? String(r.reason) : null,
        createdAt,
        imageUrl: state === "done" ? "moments/image?personaId=" + actor + "&day=" + day : null,
      };
    });
  return { posts, settings, history };
}
// Only world-confirmed activity and public scenery may enter a shared illustration.
// Do not pass chat, private archives, model instructions or account credentials to T2I.
function draft(cfg: Cfg, id: string, day: string) {
  const seed = createHash("sha256")
    .update(id + "/" + day)
    .digest()[0];
  const path = join(cfg.world.dataDir, "living.sqlite");
  const actor = "p_" + id;
  let kind = "",
    place = "study";
  if (existsSync(path)) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const row = db.prepare("SELECT entities,life FROM m1_state WHERE id=1").get();
      if (row) {
        const life = JSON.parse(String(row.life));
        place =
          JSON.parse(String(row.entities)).find((e: { id: string }) => e.id === actor)?.parentId ??
          "study";
        const me = life.actors[actor];
        if (me?.activity && !me.activity.paused) kind = me.activity.kind;
        else if (life.social?.music && place === "study") kind = "music";
        else if (
          JSON.parse(String(row.entities)).some(
            (e: { parentId: string; id: string }) => e.id === "book" && e.parentId === actor,
          )
        )
          kind = "book";
      }
    } finally {
      db.close();
    }
  }
  const scenes: Record<string, [string, string]> = {
    read: [
      "正读到一段舍不得翻过去的文字。",
      "an open book, a tiny star bookmark and warm lamplight",
    ],
    book: ["书在手里，下一页会写什么呢？", "a small clothbound book resting in a pair of hands"],
    tea: [
      "正在泡茶。等茶叶一点一点舒展开，也很有意思。",
      "a teapot steeping fresh leaves and a tiny blue cup",
    ],
    eat: ["吃饭时间，先把手里的事放一放。", "a simple cozy meal on a wooden table"],
    music: [
      "八音盒正响着，想把这一小段旋律也分享给你。",
      "an open clockwork music box playing under fairy lights",
    ],
    hall: [
      "在门厅站了一会儿，觉得这里也值得画下来。",
      "a fantasy entrance hall with wooden arches",
    ],
    cafe: ["今天这一页，想留给咖啡馆。", "a tiny medieval cafe window"],
    study: [
      "给书房画张小像。安静的一角也可以是一整个世界。",
      "a small reading room, wooden desk and lamp",
    ],
  };
  const [caption, scene] = scenes[kind] ?? scenes[place] ?? scenes.study;
  const mood = ["暖橙色", "薄荷绿", "星空蓝", "丁香紫", "蜂蜜金", "蔷薇粉"][seed % 6];
  const text = [
    caption + " 今天想用" + mood + "。",
    caption + " 这一页的颜色是" + mood + "。",
    caption + " 用" + mood + "记下来。",
  ][seed % 3];
  return {
    text,
    prompt:
      "Detailed 16-bit pixel art fantasy diary, square composition, " +
      scene +
      ", " +
      mood +
      " palette, carved wood, crisp pixels and tiny magical highlights, NO text, no signatures or watermark.",
  };
}
type Options = { runtime?: UseEmaRuntimeOptions; now?: () => number; active?: () => boolean };
function actorDisabled(cfg: Cfg, id: string) {
  return existsSync(join(getAgentStateDir(id, cfg), ".ema_disabled")) ||
    existsSync(join(cfg.personasDir, id, ".ema_disabled"));
}
function allowed(cfg: Cfg, id: string, auto: boolean) {
  const kernel = getOrCreateKernelStore(cfg);
  const policy = validateBudgetPolicyConfig(loadEmaGlobalConfig(cfg.configPath).budget);
  return (
    valid(cfg, id) &&
    !actorDisabled(cfg, id) &&
    kernel.ensurePresence(id).enabled &&
    policy.imageGenEnabled &&
    policy.modelCallsEnabled &&
    !kernel.isKillSwitchDisabled("image_gen") &&
    !kernel.isKillSwitchDisabled("world_evolution") &&
    (!auto || !kernel.isKillSwitchDisabled("autonomous_cycle"))
  );
}
export async function publishMoment(cfg: Cfg, id: string, auto: boolean, opts: Options = {}) {
  const now = opts.now ?? Date.now;
  const start = now();
  const [day, time] = clock(start);
  if (!valid(cfg, id)) return "角色不存在";
  const db = open(cfg);
  try {
    const pref = schedule(db, id);
    if (auto && (!pref.enabled || time < pref.time)) return "未到发布时间";
    const current = db.prepare("SELECT * FROM entries WHERE actor=? AND day=?").get(id, day);
    if (current)
      return current.status === "done"
        ? ""
        : current.status === "working" && Number(current.created) + deadline <= start
          ? statusText.expired
          : (statusText[String(current.status)] ?? "今日已尝试");
    if (!allowed(cfg, id, auto)) return "请检查角色状态、生图开关和预算";
    const { text, prompt } = draft(cfg, id, day);
    const kernel = getOrCreateKernelStore(cfg);
    const presence = kernel.ensurePresence(id);
    const key = "moments:" + id + ":" + day;
    if (
      !db
        .prepare("INSERT OR IGNORE INTO entries(actor,day,status,created) VALUES(?,?,'working',?)")
        .run(id, day, start).changes
    )
      return "正在绘制";
    const finish = (status: string, reason?: string | null) =>
      db
        .prepare(
          "UPDATE entries SET status=?,text=?,reason=?,created=? WHERE actor=? AND day=? AND status='working'",
        )
        .run(
          status,
          status === "done" ? text : null,
          status === "done" ? null : (reason ?? null),
          now(),
          id,
          day,
        );
    const lease = kernel.tryAcquireExecution(key, 1, deadline, start);
    if (!lease.admitted || !lease.tokenId) {
      finish("expired", "lease_expired");
      return statusText.expired;
    }
    let result: "failed" | "completed" | "delivery_unknown" = "failed";
    const canSubmit = () => {
      const current = kernel.ensurePresence(id);
      return (
        (opts.active?.() ?? true) &&
        now() < start + deadline &&
        clock(now())[0] === day &&
        schedule(db, id).revision === pref.revision &&
        allowed(cfg, id, auto) &&
        current.authorityEpoch === presence.authorityEpoch &&
        current.runtimeGeneration === presence.runtimeGeneration
      );
    };
    try {
      const budget = kernel.tryConsumeTaskBudget({
        naturalKey: key,
        personaId: id,
        taskType: "daily_moment",
        delta: { contextItems: 1 },
      });
      if (!budget.allowed) {
        finish("blocked", "budget_exhausted");
        return statusText.blocked;
      }
      const image = await generateMomentIllustration({
        personaId: id,
        dayDate: day,
        imagePrompt: prompt,
        personasDir: cfg.personasDir,
        globalCfg: cfg,
        runtime: opts.runtime,
        executionAttempt: lease.attemptNumber,
        canSubmit,
        trigger: auto ? "idle_wakeup" : "manual_test",
      });
      if (!image.generated) {
        const status =
          image.skippedReason === "unknown_binding" ? "unknown_binding" : image.skippedReason === "cancelled"
            ? "stopped"
            : image.skippedReason.startsWith("t2i_error")
              ? "failed"
              : "blocked";
        finish(status, image.skippedReason);
        return statusText[status];
      }
      if (!canSubmit()) {
        finish("stopped", "cancelled");
        return statusText.stopped;
      }
      finish("done");
      result = "completed";
      return "";
    } catch {
      finish("failed", "exception");
      result = "delivery_unknown";
      return statusText.failed;
    } finally {
      kernel.settleExecution(lease.tokenId, result, now());
    }
  } finally {
    db.close();
  }
}
export async function handleMoments(
  cfg: Cfg,
  path: string,
  method: string,
  query: Record<string, string>,
  body: unknown,
  runtime: UseEmaRuntimeOptions,
) {
  const json = (data: object, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  const db = open(cfg);
  try {
    if (path === "/moments/image") {
      const id = query.personaId,
        day = query.day;
      if (
        method !== "GET" ||
        !valid(cfg, id) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !db.prepare("SELECT 1 FROM entries WHERE actor=? AND day=? AND status='done'").get(id, day)
      )
        return json({ error: "动态不存在" }, 404);
      const dir = join(cfg.personasDir, id, "moments"),
        file = join(dir, day + ".png");
      if (!existsSync(file) || !lstatSync(dir).isDirectory() || !lstatSync(file).isFile())
        return json({ error: "配图不可用" }, 404);
      return new Response(new Uint8Array(readFileSync(file)), {
        headers: {
          "Content-Type": "image/png",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, max-age=3600",
        },
      });
    }
    if (method === "POST") {
      const { personaId, enabled, time, action } = (body ?? {}) as Record<string, unknown>;
      if (typeof personaId !== "string" || !valid(cfg, personaId))
        return json({ error: "请选择已有角色" }, 400);
      if (action === "publish") {
        const error = await publishMoment(cfg, personaId, false, { runtime });
        if (error) return json({ error }, 409);
      } else {
        if (
          action !== undefined ||
          typeof enabled !== "boolean" ||
          typeof time !== "string" ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
        )
          return json({ error: "请设置有效时间" }, 400);
        db.prepare(
          "INSERT INTO schedules VALUES(?,?,?,1) ON CONFLICT(actor) DO UPDATE SET enabled=excluded.enabled,time=excluded.time,revision=revision+1",
        ).run(personaId, Number(enabled), time);
      }
    } else if (method !== "GET") return json({ error: "请求方法无效" }, 405);
    return json(feed(cfg, db, Date.now()));
  } finally {
    db.close();
  }
}
export async function runMomentTick(cfg: Cfg, opts: Options = {}) {
  if (!existsSync(join(cfg.world.dataDir, "moments.sqlite"))) return;
  const db = open(cfg);
  try {
    const [day, time] = clock((opts.now ?? Date.now)());
    const rows = db
      .prepare(
        "SELECT actor FROM schedules s WHERE enabled=1 AND time<=? AND NOT EXISTS(SELECT 1 FROM entries e WHERE e.day=? AND e.actor=s.actor) ORDER BY time,actor",
      )
      .all(time, day);
    const next = rows.find(
      (r) => valid(cfg, String(r.actor)) && allowed(cfg, String(r.actor), true),
    );
    if (next) await publishMoment(cfg, String(next.actor), true, opts);
  } finally {
    db.close();
  }
}
export function startMoments(cfg: Cfg) {
  let running: Promise<void> | undefined;
  let active = true;
  const timer = setInterval(() => {
    if (!active || running) return;
    running = runMomentTick(cfg, { active: () => active })
      .catch(() => console.warn("[EMA] 朋友圈发布未完成"))
      .finally(() => {
        running = undefined;
      });
  }, 60000);
  timer.unref();
  return async () => {
    active = false;
    clearInterval(timer);
    await running;
  };
}
