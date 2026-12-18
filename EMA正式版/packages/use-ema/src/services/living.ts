import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "smol-toml";
import {
  StudyWorld,
  perceive,
  type StudyActor,
  type StudyReceipt,
} from "@prism-shadow/EverMemoryArchive/m1";
import { DEFAULT_QUIET_POLICY, getLocalTimeParts, type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { getOrCreateKernelStore } from "../routes/kernel-world.js";
import { recallPersona } from "./cognition.js";
import { recordExperiences } from "./living-memory.js";
import { listPersonas } from "./persona-store.js";
import type { UseEmaRuntimeOptions } from "../shared.js";
import {
  LOCAL_CHAT_MODEL_OPTION,
  LOCAL_CHAT_MODEL_PROVIDER,
  listAvailableChatModels,
  resolveEffectivePersonaModel,
  type EffectiveModelSource,
} from "./model-catalog.js";

export type GroupPersonaModelInfo = {
  provider: string;
  modelId: string;
  displayName: string;
  source: EffectiveModelSource;
};

type Message = { from: string; text: string };
type Context = {
  check: () => void;
  world: string;
  actions: string[];
  apply: (command: string) => string;
};
export type LivingChat = {
  private?: (body: any, context: Context) => Promise<unknown>;
  group?: (
    body: Context & { id: string; message: string; requestId: string; history: Message[] },
  ) => Promise<{ reply: string; action: string }>;
};
export class LivingError extends Error {}
const key = (id: string) => ("p_" + id) as StudyActor;
const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const commands = new Map<string, [string, string, string?]>([
  ["去书房", ["move", "study"]],
  ["去门厅", ["move", "hall"]],
  ["解锁", ["unlock", "door", "key"]],
  ["开门", ["open", "door"]],
  ["去咖啡馆", ["move", "cafe"]],
  ["拿书", ["take", "book"]],
  ["放回桌上", ["put", "book", "desk"]],
  ["读书", ["start", "read"]],
  ["泡茶", ["start", "tea"]],
  ["吃饭", ["start", "eat"]],
  ["睡觉", ["start", "sleep"]],
  ["暂停", ["pause", "activity"]],
  ["继续", ["resume", "activity"]],
  ["取消活动", ["cancel", "activity"]],
  ["播放八音盒", ["play", "music"]],
  ["调低音量", ["lower", "music"]],
  ["停止播放", ["stop", "music"]],
  ["邀请听曲", ["invite", "music"]],
  ["确认邀请", ["accept", ""]],
  ["改期", ["reschedule", ""]],
  ["婉拒", ["decline", ""]],
]);
const kind = { read: "阅读", tea: "泡茶", eat: "吃饭", sleep: "睡觉" };
function roster(cfg: EmaGlobalConfig) {
  return listPersonas(cfg.personasDir).flatMap((p) => {
    const file = join(cfg.personasDir, p.id, "persona.toml");
    if (!existsSync(file)) return [];
    const profile = parse(readFileSync(file, "utf8")).persona as any;
    return [
      {
        id: key(p.id),
        name: String(profile?.display_name || profile?.name || p.name || p.id).trim() || p.id,
      },
    ];
  });
}
function using<T>(
  cfg: EmaGlobalConfig,
  fn: (w: StudyWorld, people: ReturnType<typeof roster>) => T,
) {
  const people = roster(cfg);
  if (!people.length) throw new LivingError("请先添加角色。");
  mkdirSync(cfg.world.dataDir, { recursive: true, mode: 0o700 });
  const w = new StudyWorld(join(cfg.world.dataDir, "living.sqlite"), people);
  try {
    return fn(w, people);
  } finally {
    w.close();
  }
}
function result(receipt: StudyReceipt, label: string) {
  if (receipt.ok) return "已执行「" + label + "」。";
  return {
    STALE: "世界已经变化，请刷新。",
    BLOCKED: "条件尚未满足，请检查地点、物品或时间。",
    BUSY: "当前活动尚未结束。",
    NOT_AVAILABLE: "这里暂时做不了这件事。",
    INVALID: "无法执行该操作。",
    CONFLICT: "操作编号冲突。",
    OK: "",
  }[receipt.code];
}
function checkGate(cfg: EmaGlobalConfig, id?: string, auto = false) {
  const store = getOrCreateKernelStore(cfg);
  if (
    store.isKillSwitchDisabled("world_evolution") ||
    (auto && store.isKillSwitchDisabled("autonomous_cycle"))
  )
    throw new LivingError("轻世界已暂停。");
  if (id) {
    const p = store.ensurePresence(id);
    if (!p.enabled || p.posture === "sleeping") throw new LivingError("角色当前已暂停或正在睡觉。");
  }
}
function act(
  cfg: EmaGlobalConfig,
  w: StudyWorld,
  actor: StudyActor,
  expected: number,
  actionId: string,
  command: string,
  peer?: StudyActor,
) {
  const tuple = commands.get(command);
  if (!tuple) throw new LivingError("请选择可用动作。");
  const [tool, target, to] = tuple;
  const invite = w.social().invite;
  if (tool === "invite" && !peer) throw new LivingError("请选择邀请对象。");
  if (!target && !invite) throw new LivingError("目前没有邀请。");
  return result(
    rememberOutcome(
      cfg,
      w,
      w.submit({
        actor,
        expected,
        actionId,
        tool,
        target: target || invite!.id,
        to: tool === "invite" ? peer : target ? to : String(invite!.version),
      }),
    ),
    command,
  );
}
function describe(w: StudyWorld, id: StudyActor) {
  const { facts, visible, seq } = perceive(w, id);
  const { actors, social } = w.life();
  const { activity, hunger, fatigue } = actors[id];
  const inv = social.invite;
  const invitation = inv?.status === "pending" && inv.to === id;
  const actions = Array.from(commands.keys()).filter(
    (c) => c !== "邀请听曲" && (invitation || !!commands.get(c)![1]),
  );
  const world = [
    ...facts,
    activity
      ? (activity.paused ? "暂停" : "正在") +
        kind[activity.kind] +
        " " +
        activity.progress +
        "/" +
        activity.duration +
        "分钟"
      : "空闲",
    "饥饿 " + hunger + "，疲劳 " + fatigue,
    ...social.log
      .filter((l) => l.seenBy.includes(id))
      .slice(-3)
      .map((l) => l.text),
  ].join(" ");
  return { world, actions, seq, visible };
}
export function livingPerception(cfg: EmaGlobalConfig, id: string) {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return "";
  try {
    const store = getOrCreateKernelStore(cfg);
    if (
      !store.isKillSwitchDisabled("s5_reality_projection") &&
      !store.isKillSwitchDisabled("s5_item_writes")
    ) {
      const activeRoster = roster(cfg);
      if (!activeRoster.some((p) => p.id === key(id))) return "";
      const snap = store.getSnapshot(id);
      const placeNames = new Map(snap.places.map((pl) => [pl.placeId, pl.name]));
      const peerNames = new Map(
        activeRoster.map((p) => [p.id.slice(2), p.name]),
      );
      const formatItem = (it: NonNullable<typeof snap.heldItems>[number]) => {
        const details: string[] = [];
        if (it.stateText) {
          details.push(it.stateText);
        }
        if (
          !/剩余\s*\d+/.test(it.stateText || "") &&
          (it.quantity > 1 ||
            (it.quantity === 1 &&
              (it.category === "food" || it.category === "drink" || it.category === "ingredient")))
        ) {
          details.push(`剩余 ${it.quantity} 份`);
        }
        return details.length > 0 ? `${it.name}（${details.join("，")}）` : it.name;
      };

      const parts: string[] = [
        `所在地点：${snap.opportunity.currentLocation.name}（状态：${snap.presence.posture}）`,
      ];

      const held = (snap.heldItems ?? []).map(formatItem);
      parts.push(`手里拿着：${held.length > 0 ? held.join("、") : "空"}`);

      const placeItems = (snap.placeItems ?? []).map(formatItem);
      const objItems = snap.objects
        .filter((o) => !o.projectionOnly)
        .map((o) => (o.stateText ? `${o.name}（${o.stateText}）` : o.name));
      const sceneThings = [...placeItems, ...objItems];
      parts.push(`现场物品：${sceneThings.length > 0 ? sceneThings.join("、") : "无"}`);

      const openContainers = (snap.authorizedContainers ?? []).filter(
        (c) => c.isOpen && c.placeId === snap.opportunity.currentLocation.placeId,
      );
      const allLocationItems =
        openContainers.length > 0
          ? store.listAuthorizedItems(id, {
              placeId: snap.opportunity.currentLocation.placeId,
              includeUnobservedContainers: true,
            })
          : [];
      for (const c of openContainers) {
        const inside = allLocationItems.filter((it) => it.containerId === c.containerId);
        if (inside.length > 0) {
          parts.push(`${c.label}里有：${inside.map(formatItem).join("、")}`);
        }
      }

      if (snap.needs) {
        parts.push(`饥饿 ${snap.needs.hunger}，疲劳 ${snap.needs.fatigue}，心情 ${snap.needs.mood}`);
      }

      const peersHere = (snap.socialContext?.peersHere ?? []).map((p) => {
        const name = peerNames.get(p.personaId) || p.personaId;
        return `${name}（${p.posture}）`;
      });
      parts.push(`同处同伴：${peersHere.length > 0 ? peersHere.join("、") : "无"}`);

      const pendingInvs = (snap.socialContext?.pendingInvitations ?? []).map((inv) => {
        const fromName = peerNames.get(inv.fromPersonaId) || inv.fromPersonaId;
        const toName = peerNames.get(inv.toPersonaId) || inv.toPersonaId;
        const dest = placeNames.get(inv.placeId) || inv.placeId;
        return inv.toPersonaId === id
          ? `收到 ${fromName} 去「${dest}」${inv.activityKind}的邀请（${inv.message}）`
          : `已邀请 ${toName} 去「${dest}」${inv.activityKind}`;
      });
      if (pendingInvs.length > 0) {
        parts.push(`待处理邀请：${pendingInvs.join("；")}`);
      }

      let timeZone =
        cfg.activities?.personas?.[id]?.quietPolicy?.timeZone || DEFAULT_QUIET_POLICY.timeZone;
      try {
        const rawSleepMeta = store.getMeta(`sleep_schedule:${id}`);
        if (rawSleepMeta) {
          const parsedSleep = JSON.parse(rawSleepMeta) as { timeZone?: unknown };
          if (typeof parsedSleep?.timeZone === "string" && parsedSleep.timeZone.trim()) {
            timeZone = parsedSleep.timeZone.trim();
          }
        }
      } catch {
        // ignore invalid sleep_schedule meta
      }
      const dayDate = getLocalTimeParts(Date.now(), timeZone).localTimeText.slice(0, 10);
      const dailyPlan = store.getDailyPlan(id, dayDate);
      const pendingPlanItems = (dailyPlan?.items ?? []).filter((it) => it.status === "pending");
      if (pendingPlanItems.length > 0) {
        const planSummary = pendingPlanItems
          .slice(0, 5)
          .map((it) => {
            const pName = placeNames.get(it.placeId) || it.placeId;
            const timePart = it.timeLabel ? `${it.timeLabel} ` : "";
            return `${timePart}在「${pName}」${it.note || it.actionId}`;
          })
          .join("；");
        parts.push(`今日尚未完成日程：${planSummary}`);
      }

      const exps = (snap.recentExperiences ?? []).slice(0, 3).map((e) => e.summary);
      if (exps.length > 0) {
        parts.push(`最近经历：${exps.join("；")}`);
      }

      const activeWorldEvents = (snap.activeWorldEvents ?? []).map((ev) =>
        ev.description ? `${ev.title}（${ev.description}）` : ev.title,
      );
      if (activeWorldEvents.length > 0) {
        parts.push(`眼前环境变化：${activeWorldEvents.join("；")}`);
      }

      return parts.join("；");
    }
  } catch {
    // fallback to legacy living.sqlite
  }
  if (!existsSync(join(cfg.world.dataDir, "living.sqlite"))) return "";
  return using(cfg, (w, people) =>
    people.some((p) => p.id === key(id)) ? describe(w, key(id)).world : "",
  );
}
export function contextFor(cfg: EmaGlobalConfig, id: string, requestId: string): Context {
  const actor = key(id);
  return using(cfg, (w, people) => {
    if (!people.some((p) => p.id === actor)) throw new LivingError("角色不存在。");
    const { world, seq, actions, visible } = describe(w, actor);
    const peers = people.filter((p) => p.id !== actor && visible.some((v) => v.id === p.id));
    const invites = new Map(peers.map((p) => ["邀请听曲@" + p.id.slice(2), p.id]));
    actions.push(...invites.keys());
    const check = () => {
      checkGate(cfg, id, true);
      using(cfg, (now, current) => {
        const active = now.life().actors[actor]?.activity;
        if (!current.some((p) => p.id === actor) || (active?.kind === "sleep" && !active.paused))
          throw new LivingError("角色不在场或已入睡。");
      });
    };
    return {
      world,
      actions,
      check,
      apply: (command: string) => {
        check();
        if (!actions.includes(command)) throw new LivingError("无效动作。");
        const peer = invites.get(command);
        return using(cfg, (fresh, current) => {
          if (!current.some((p) => p.id === actor) || (peer && !current.some((p) => p.id === peer)))
            throw new LivingError("角色列表已改变。");
          return act(
            cfg,
            fresh,
            actor,
            seq,
            "chat/" + digest([actor, requestId]),
            peer ? "邀请听曲" : command,
            peer,
          );
        });
      },
    };
  });
}
// Project committed outcomes only. IDs and sequence cursors make receipt replays harmless.
function rememberOutcome(cfg: EmaGlobalConfig, w: StudyWorld, receipt: StudyReceipt) {
  if (!receipt.ok) return receipt;
  const event = w.events(receipt.seq - 1)[0];
  if (event?.seq !== receipt.seq || !event.life) return receipt;
  const { social } = event.life;
  const records = new Map<string, string[]>();
  function add(actor: string, summary: string) {
    if (!actor.startsWith("p_")) return;
    const entries = records.get(actor) ?? [];
    entries.push(summary);
    records.set(actor, entries);
  }
  for (const effect of event.effects ?? []) {
    if (effect.type === "completed")
      add(effect.actor, "世界第" + effect.minute + "分钟，我完成了" + kind[effect.kind] + "。");
  }
  for (const [actor, meetings] of Object.entries(social.encounters)) {
    for (const meeting of meetings.filter((m) => m.eventSeq === receipt.seq && m.minutes > 0)) {
      const peer = w.snapshot().entities.find((e) => e.id === meeting.peer);
      if (peer) add(actor, "我和" + peer.name + "一起听了" + meeting.minutes + "分钟八音盒。");
    }
  }
  if (records.size) flushExperiences(cfg, records, receipt.seq);
  return receipt;
}
// One durable, bounded delivery queue for the file projection. Never retry a provider.
function flushExperiences(cfg: EmaGlobalConfig, records?: Map<string, string[]>, seq?: number) {
  const path = join(cfg.world.dataDir, "experience-outbox.sqlite");
  if (!records && !existsSync(path)) return;
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS pending(actor TEXT,seq INTEGER,entries TEXT,attempts INTEGER DEFAULT 0,status TEXT DEFAULT 'pending',PRIMARY KEY(actor,seq))",
    );
    if (records)
      for (const [actor, items] of records)
        db.prepare("INSERT OR IGNORE INTO pending(actor,seq,entries) VALUES(?,?,?)").run(
          actor.slice(2),
          seq!,
          JSON.stringify(items),
        );
    for (const row of db
      .prepare("SELECT * FROM pending WHERE status='pending' ORDER BY seq LIMIT 16")
      .all()) {
      const actor = String(row.actor);
      const n = Number(row.seq);
      const claimed = db
        .prepare(
          "UPDATE pending SET attempts=attempts+1,status=CASE WHEN attempts>=2 THEN 'needs-attention' ELSE 'pending' END WHERE actor=? AND seq=? AND attempts=? AND status='pending'",
        )
        .run(actor, n, Number(row.attempts));
      if (!claimed.changes) continue;
      try {
        recordExperiences(cfg, actor, n, JSON.parse(String(row.entries)));
        db.prepare("DELETE FROM pending WHERE actor=? AND seq=?").run(actor, n);
      } catch {
        console.warn("[ema-formal] 生活记忆待检查", actor, n);
      }
    }
  } finally {
    db.close();
  }
}
export function lifeView(cfg: EmaGlobalConfig, body?: any) {
  if (!body && !roster(cfg).length)
    return { seq: 0, minute: 0, actors: [], log: [], invite: null, book: "书桌", power: false };
  return using(cfg, (w, people) => {
    let reply = "";
    const member = (id: string) => people.some((p) => p.id === key(id));
    if (body) {
      if (!Number.isSafeInteger(body.expected) || body.expected < 0)
        throw new LivingError("请刷新生活动态。");
      checkGate(cfg);
      if (body.advance !== undefined) {
        if (![1, 5, 15, 30].includes(body.advance)) throw new LivingError("无效的时间跨度。");
        reply = result(
          rememberOutcome(
            cfg,
            w,
            w.control("host/" + body.id, body.expected, body.minute ?? w.life().minute, {
              advance: body.advance,
            }),
          ),
          "推进 " + body.advance + " 分钟",
        );
      } else {
        if (
          !member(body.actor) ||
          (body.command === "邀请听曲" && (!member(body.peer) || body.peer === body.actor))
        )
          throw new LivingError("请选择有效角色。");
        checkGate(cfg, body.actor);
        if (body.command === "邀请听曲") checkGate(cfg, body.peer);
        reply = act(
          cfg,
          w,
          key(body.actor),
          body.expected,
          "ui/" + body.id,
          body.command,
          body.peer ? key(body.peer) : undefined,
        );
      }
    }
    const { seq, entities } = w.snapshot();
    const life = w.life();
    const { music, invite, log } = life.social;
    const parent = (id: string) =>
      entities.find((e) => e.id === entities.find((e) => e.id === id)?.parentId);
    const holder = parent("book");
    return {
      seq,
      minute: life.minute,
      power: !!music,
      book: holder?.kind === "actor" ? holder.id.slice(2) : holder?.name,
      reply,
      actors: people.map(({ id, name }) => {
        const { activity: a, hunger, fatigue, chapters } = life.actors[id];
        return {
          id: id.slice(2),
          name,
          location: parent(id)?.name,
          activity: a ? (a.paused ? "已暂停 · " : "") + kind[a.kind] : "空闲",
          progress: a?.progress ?? 0,
          duration: a?.duration ?? 0,
          hunger,
          fatigue,
          chapters,
        };
      }),
      log: log.slice(-60).map(({ seq, minute, text }) => ({ seq, minute, text })),
      invite:
        invite?.status === "pending"
          ? {
              from: invite.from.slice(2),
              to: invite.to.slice(2),
              status: "等待回应",
              expires: invite.expires,
              notBefore: invite.notBefore,
            }
          : null,
    };
  });
}
export function checkRequest(body: any) {
  if (typeof body?.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.id))
    throw new LivingError("请求编号无效。");
}
export async function groupChat(
  cfg: EmaGlobalConfig,
  chat: LivingChat,
  body?: any,
  runtime?: UseEmaRuntimeOptions,
) {
  mkdirSync(cfg.world.dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(cfg.world.dataDir, "group.sqlite"));
  try {
    db.exec(
      "PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,digest TEXT NOT NULL,messages TEXT,status TEXT NOT NULL)",
    );
    const history = () =>
      db
        .prepare(
          "SELECT messages FROM turns WHERE messages IS NOT NULL ORDER BY rowid DESC LIMIT 60",
        )
        .all()
        .reverse()
        .flatMap((row) => JSON.parse(String(row.messages)) as Message[]);
    const rosterIds = roster(cfg).map((p) => p.id.slice(2));
    if (body) {
      checkRequest(body);
      const text = typeof body.text === "string" ? body.text.trim() : "";
      const ids = rosterIds;
      const targets: string[] = body.targets;
      if (
        !text ||
        text.length > 500 ||
        !Array.isArray(targets) ||
        targets.length < 1 ||
        targets.length > 8 ||
        new Set(targets).size !== targets.length ||
        !targets.every((t) => ids.includes(t))
      )
        throw new LivingError("请 @ 1 至 8 位在场角色，并输入 1 至 500 字。");
      const hash = digest([targets, text]);
      const won = db
        .prepare("INSERT OR IGNORE INTO turns VALUES(?,?,NULL,'pending')")
        .run(body.id, hash);
      if (!won.changes) {
        const prev = db.prepare("SELECT * FROM turns WHERE id=?").get(body.id)!;
        if (prev.digest !== hash || !prev.messages)
          throw new LivingError("本次请求冲突或尚未确认，请刷新群聊。");
      } else {
        try {
          const past = history();
          const messages: Message[] = [{ from: "me", text }];
          const message =
            text
              .replace(/[@＠][^\s，,。！？、：:]+/gu, "")
              .replace(/^[\s，,。！？、：:]+/u, "")
              .trim() || text;
          let failed = false;
          for (const id of targets) {
            const requestId = digest(["group", id, body.id]);
            const context = contextFor(cfg, id, requestId);
            let reply: string;
            if (/^\/?状态$/.test(message)) reply = context.world;
            else if (/^\/?帮助$/.test(message)) reply = "可以问我「状态」，或聊聊想一起做的事。";
            else if (context.actions.includes(message)) {
              try {
                reply = context.apply(message);
              } catch (e) {
                if (!(e instanceof LivingError)) throw e;
                reply = e.message;
              }
            } else if (chat.group) {
              try {
                context.check();
                reply = (await chat.group({ ...context, id, message, requestId, history: past }))
                  .reply;
              } catch (e) {
                failed = true;
                reply =
                  e instanceof LivingError ||
                  (e instanceof Error && e.constructor.name === "ChatError")
                    ? e.message
                    : "本次未能取得回复，请检查模型和预算。";
              }
            } else {
              failed = true;
              reply = "群聊模型未连接，可输入「状态」。";
            }
            messages.push({ from: id, text: reply });
          }
          db.prepare("UPDATE turns SET messages=?,status=? WHERE id=?").run(
            JSON.stringify(messages),
            failed ? "needs-attention" : "done",
            body.id,
          );
        } catch (e) {
          db.prepare("UPDATE turns SET status='needs-attention' WHERE id=?").run(body.id);
          throw e;
        }
      }
    }
    let available: Awaited<ReturnType<typeof listAvailableChatModels>> = {
      models: [],
      recommended: null,
      recommendedLight: null,
    };
    try {
      available = await listAvailableChatModels(runtime);
    } catch {
      available = { models: [], recommended: null, recommendedLight: null };
    }
    const displayNames = new Map(
      available.models.map((m) => [`${m.provider}::${m.modelId}`, m.displayName]),
    );
    const personaModels: Record<string, GroupPersonaModelInfo> = {};
    for (const id of rosterIds) {
      const effective = await resolveEffectivePersonaModel(
        id,
        cfg.personasDir,
        runtime,
        undefined,
        undefined,
        available,
      );
      const isLocal = effective.provider === LOCAL_CHAT_MODEL_PROVIDER;
      personaModels[id] = {
        provider: effective.provider,
        modelId: effective.modelId,
        displayName: isLocal
          ? LOCAL_CHAT_MODEL_OPTION.displayName
          : displayNames.get(`${effective.provider}::${effective.modelId}`) || effective.modelId,
        source: effective.source,
      };
    }
    return { messages: history(), personaModels };
  } finally {
    db.close();
  }
}
// One shared clock tick per real minute. No catch-up and no provider work on boot.
export function tickClock(cfg: EmaGlobalConfig, now: number) {
  flushExperiences(cfg);
  const store = getOrCreateKernelStore(cfg);
  if (
    store.isKillSwitchDisabled("world_evolution") ||
    store.isKillSwitchDisabled("autonomous_cycle") ||
    !roster(cfg).some((p) => store.ensurePresence(p.id.slice(2)).enabled)
  )
    return;
  return using(cfg, (w) =>
    rememberOutcome(
      cfg,
      w,
      w.control("clock/" + Math.floor(now / 60000), w.snapshot().seq, w.life().minute, {
        advance: 1,
      }),
    ),
  );
}
export function tickLiving(cfg: EmaGlobalConfig, id: string, now: number) {
  try {
    checkGate(cfg, id, true);
  } catch (e) {
    if (e instanceof LivingError) return;
    throw e;
  }
  const slot = Math.floor(now / 60000);
  return using(cfg, (w, people) => {
    const actor = key(id);
    if (!people.some((p) => p.id === actor)) return;

    const { activity, hunger, fatigue } = w.life().actors[actor];
    if (activity) return;
    const life = w.life();
    const scene = w.snapshot();
    const here = scene.entities.find((e) => e.id === actor)?.parentId;
    const holder = scene.entities.find((e) => e.id === "book")?.parentId;
    const preference = recallPersona(cfg, id, "喜欢 阅读 看书 茶 音乐 八音盒", "life");
    const choices = [
      { key: "book", pattern: /读书|看书|阅读|小说/u },
      { key: "tea", pattern: /泡茶|喝茶|红茶|绿茶/u },
      { key: "music", pattern: /音乐|听歌|听曲|八音盒/u },
    ]
      .map(({ key, pattern }) => {
        let score = 0;
        for (const line of preference.split(/[，。；！【】]/u)) {
          if (!pattern.test(line)) continue;
          if (/讨厌|不喜欢|不想|不爱|反感/u.test(line)) score -= 8;
          else if (/喜欢|爱好|热爱|偏爱|想要|习惯/u.test(line)) score += 4;
          else if (/完成了|一起听了/u.test(line)) score -= 1;
          else score++;
        }
        return { key, score };
      })
      .sort((a, b) => b.score - a.score);
    let command: string | undefined;
    if (here !== "study") return;
    if (fatigue >= 70) command = "睡觉";
    else if (hunger >= 60 && life.meals) command = "吃饭";
    else if (holder === actor) command = life.actors[actor].chapters > 0 ? "放回桌上" : "读书";
    else
      for (const option of choices) {
        if (option.score <= 0) continue;
        if (
          option.key === "book" &&
          holder === "desk" &&
          life.power &&
          !life.actors[actor].chapters
        )
          command = "拿书";
        if (option.key === "tea" && life.cups && life.teaLeaves) command = "泡茶";
        if (
          option.key === "music" &&
          !life.social.music &&
          !life.social.disabledUntil &&
          life.social.invite?.status !== "pending" &&
          life.minute % 30 < 5
        )
          command = "播放八音盒";
        if (command) break;
      }
    if (!command && life.cups && life.teaLeaves && choices.find((c) => c.key === "tea")!.score >= 0)
      command = "泡茶";
    if (!command) return;
    return act(cfg, w, actor, w.snapshot().seq, "daily/" + id + "/" + slot, command);
  });
}
