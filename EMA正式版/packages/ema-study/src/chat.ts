import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { decide, remember, setupMemory, type Brain } from "./agent.js";
import { perceive, StudyWorld, type StudyActor } from "@prism-shadow/EverMemoryArchive/m1";
import { witnessed, socialAction, initLetters, letterCommand, inbox } from "./together.js";
import { scene } from "./projection.js";

export type Room = StudyActor | "group";
type Message = { from: StudyActor | "me"; text: string };
export class Invalid extends Error {}
export function roomOf(x: unknown): Room {
  if (x === "yun" || x === "lu" || x === "group") return x;
  throw new Invalid("请选择书房群聊、小云或小鹿。");
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const actions = new Map<string, [string, string, string?, string?]>([
  ["读书", ["start", "read", undefined, "开始读这一章了。"]],
  ["阅读", ["start", "read", undefined, "开始读这一章了。"]],
  ["泡茶", ["start", "tea", undefined, "把杯子和茶叶备好了，等五分钟吧。"]],
  ["吃饭", ["start", "eat", undefined, "先吃点东西。"]],
  ["进食", ["start", "eat", undefined, "先吃点东西。"]],
  ["睡觉", ["start", "sleep", undefined, "准备睡上八小时。"]],
  ["睡眠", ["start", "sleep", undefined, "准备睡上八小时。"]],
  ["暂停", ["pause", "activity", undefined, "先停一下。"]],
  ["继续", ["resume", "activity", undefined, "接着刚才的进度继续。"]],
  ["取消活动", ["cancel", "activity", undefined, "停下手里的事了。"]],
  ["拿书", ["take", "book", undefined, "拿到书了。"]],
  ["放回桌上", ["put", "book", "desk", "把书放回桌上了。"]],
  ["放进抽屉", ["put", "book", "drawer", "把书放进抽屉了。"]],
  ["打开抽屉", ["open", "drawer", undefined, "拉开了抽屉。"]],
  ["关闭抽屉", ["close", "drawer", undefined, "合上了抽屉。"]],
  ["去门厅", ["move", "hall", undefined, "到门厅了。"]],
  ["去书房", ["move", "study", undefined, "回到书房了。"]],
  ["去咖啡馆", ["move", "cafe", undefined, "走进咖啡馆了。"]],
  ["用错钥匙", ["unlock", "door", "wrong-key", "锁打开了。"]],
  ["解锁", ["unlock", "door", "key", "用铜钥匙解开了锁，门还关着。"]],
  ["开门", ["open", "door", undefined, "推开了咖啡馆的门。"]],
]);

function parse(room: Room, text: string) {
  if (room !== "group") return { targets: [room], body: text };
  const targets: StudyActor[] = [];
  const body = text
    .replace(/[@＠](小云|小鹿)/g, (_, name) => {
      const actor = name === "小云" ? "yun" : "lu";
      if (!targets.includes(actor)) targets.push(actor);
      return "";
    })
    .trim()
    .replace(/^[，,、：: ]+/, "");
  if (!targets.length || /[@＠]/.test(body))
    throw new Invalid("群聊请用 @小云 或 @小鹿 指定收件人。");
  if (!body) throw new Invalid("请写下想说的话。");
  return { targets, body };
}

function answer(
  actor: StudyActor,
  body: string,
  secret: string | undefined,
  world: StudyWorld,
  id: string,
  expected: number,
) {
  const yun = actor === "yun";
  const query = body.replace(/[。！!？?～~]+$/, "").trim();
  const social = socialAction(world, actor, query, expected, hash(id + ":" + actor));
  if (social) return social;
  if (query === "共同经历") return witnessed(world, actor);
  if (query === "状态" || query === "在做什么") {
    const person = world.life().actors[actor];
    const task = person.activity;
    const labels: Record<string, string> = {
      read: "读书",
      tea: "泡茶",
      eat: "吃饭",
      sleep: "睡觉",
    };
    const now = world.social().music?.joint
      ? "正在一起听曲"
      : task
        ? labels[task.kind] +
          (task.paused ? "暂停中" : "中") +
          "，已过 " +
          task.progress +
          "/" +
          task.duration +
          " 分钟"
        : "现在有空";
    return (
      now +
      "。已读 " +
      person.chapters +
      " 章，饥饿 " +
      Math.round(person.hunger) +
      "，疲劳 " +
      Math.round(person.fatigue) +
      "。"
    );
  }
  const action = actions.get(query.replace(/^(请|帮我|麻烦你)\s*/, ""));
  if (action) {
    const [tool, target, to, success] = action;
    const receipt = world.submit({
      actor,
      actionId: hash(id + ":" + actor),
      expected,
      tool,
      target,
      to,
    });
    if (receipt.ok) return (yun ? "嗯，我" : "嘿，我") + success;
    if (receipt.code === "STALE") return "慢了一步，刚才看到的情况已经变了。";
    const life = world.life();
    const active = life.actors[actor].activity;
    if (life.social.music?.joint && tool === "start") return "我们还在听曲，等曲子结束再开始吧。";
    if (
      ((tool === "resume" && active?.kind === "read") || (tool === "start" && target === "read")) &&
      life.social.music?.volume === "loud" &&
      world.observe(actor).entities.find((e) => e.id === actor)?.parentId === "study"
    )
      return "八音盒太响了，等安静下来再读吧。";
    if (tool === "resume" && active?.kind === "read" && !life.power)
      return "灯还没亮，等来电才能看书。";
    if (
      tool === "resume" &&
      active?.kind === "read" &&
      (life.actors[actor].hunger === 100 || life.actors[actor].fatigue === 100)
    )
      return "我现在读不进去，先取消活动，吃饭或睡觉吧。";
    if (tool === "resume" || tool === "pause" || tool === "cancel")
      return "现在没有可以这样调整的活动。";
    if (active) return "手头还有事，得先做完或取消活动。";
    if (tool === "start") {
      const here = world.observe(actor).entities.find((e) => e.id === actor)?.parentId;
      if (here !== "study") return "我得先回书房。";
      if (target === "read") {
        if (!life.power) return "停电了，等灯亮了再读吧。";
        if (!world.observe(actor).entities.some((e) => e.id === "book" && e.parentId === actor))
          return "我得先拿到书。";
        return life.actors[actor].hunger === 100 ? "太饿了，先吃饭吧。" : "太困了，先睡觉吧。";
      }
      if (target === "tea") return "现在没有可用的杯子或茶叶了。";
      if (target === "eat") return "现在没有可以吃的餐食了。";
    }
    if (query === "用错钥匙") return "这把钥匙转不动，锁还没打开。";
    if (query === "去咖啡馆") return "没走过去。先到门厅，让小云解锁，再开门。";
    if (query === "拿书")
      return receipt.code === "BUSY" ? "书已经在我手上了。" : "我现在拿不到这本书。";
    if (query === "放进抽屉") return "放不进去。得先拿着书，在书房打开抽屉。";
    return "现在做不到，先让我看看周围吧。";
  }
  if (/^记住\s+\S/.test(body)) return yun ? "好，我记下了。" : "记住啦！";
  if (/暗号|记住了什么/.test(query))
    return secret ? "我记得，是「" + secret + "」。" : "这段对话里还没有约定暗号。";
  if (/看看|在哪|周围|看到|书呢/.test(query)) {
    const visible = world.observe(actor).entities;
    const room = visible.find((e) => e.id === actor)?.parentId;
    const here = visible.find((e) => e.id === room)?.name;
    const book = visible.find((e) => e.id === "book");
    return (
      "我在" +
      here +
      "。" +
      (!book
        ? "这里看不见书。"
        : book.parentId === actor
          ? "书在我手上。"
          : book.parentId === "drawer"
            ? "书在抽屉里。"
            : "书在桌上。")
    );
  }
  if (/你好|嗨|早安|晚上好/.test(query))
    return yun ? "你好，我是小云。今天想一起看书吗？" : "嗨！我是小鹿，来试试谁先拿到书？";
  return yun
    ? "我听到了。想让我做什么，可以说「拿书」或「看看」。"
    : "我在呢！试试说「看看」，或者跟我约一个暗号吧。";
}

export async function session(
  root: string,
  user: string,
  room: Room,
  input?: Record<string, unknown>,
  control = false,
  brain?: Brain,
) {
  const dir = join(root, hash(user));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, "chat.sqlite"));
  let world: StudyWorld | undefined;
  try {
    db.exec("PRAGMA busy_timeout=5000");
    const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
    if (version > 1) throw Error("Unsupported chat schema");
    world = new StudyWorld(join(dir, "world.sqlite"));
    db.exec("BEGIN IMMEDIATE");
    db.exec(`CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,digest TEXT NOT NULL,room TEXT NOT NULL,messages TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS by_room ON turns(room);
   CREATE TABLE IF NOT EXISTS codes(room TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    setupMemory(db);
    initLetters(db);
    db.exec("CREATE INDEX IF NOT EXISTS pending_by_time ON decisions(status,started)");
    if (version === 0) db.exec("PRAGMA user_version=1");
    // Quarantine expired work without re-submitting prompts or re-running any tool.
    db.prepare(
      "UPDATE decisions SET status='needs-attention' WHERE rowid IN (SELECT rowid FROM decisions WHERE status='pending' AND started<? ORDER BY started,rowid LIMIT 16)",
    ).run(Date.now() - 150000);
    db.exec("COMMIT");
    db.exec("BEGIN IMMEDIATE");
    if (input) {
      const { text, id, expected } = input;
      if (
        typeof id !== "string" ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(id) ||
        typeof expected !== "number" ||
        !Number.isSafeInteger(expected) ||
        expected < 0
      )
        throw new Invalid("消息或版本无效，请刷新后重试。");
      if (control) {
        const { minute, power, advance } = input;
        if (input.event !== undefined) {
          if (
            typeof input.event !== "string" ||
            !["maintenance", "none"].includes(input.event) ||
            Object.keys(input).some(
              (k) => !["minute", "room", "id", "expected", "event"].includes(k),
            ) ||
            typeof minute !== "number" ||
            !Number.isSafeInteger(minute) ||
            minute < 0
          )
            throw new Invalid("环境事件无效。");
          const proposal =
            input.event === "none"
              ? { kind: "none" }
              : { kind: "disable", source: "maintenance", target: "music", duration: 30 };
          const result = world.propose(proposal, "host/" + hash(id), expected, minute);
          if (!result.ok) throw new Invalid("未通过提案。请核对当前时间、检修次数和设备状态。");
        } else {
          const clock =
            typeof advance === "number" &&
            Number.isSafeInteger(advance) &&
            advance > 0 &&
            advance <= 31 * 1440 &&
            power === undefined;
          const supply = typeof power === "boolean" && advance === undefined;
          if (
            (!clock && !supply) ||
            typeof minute !== "number" ||
            !Number.isSafeInteger(minute) ||
            minute < 0 ||
            text !== undefined
          )
            throw new Invalid("请选择有效的时间或供电操作。");
          const receipt = world.control(
            "host/" + hash(id),
            expected,
            minute,
            clock ? { advance } : { power: power as boolean },
          );
          if (!receipt.ok)
            throw new Invalid(
              receipt.code === "CONFLICT"
                ? "操作编号冲突，请刷新。"
                : "书房已有变化，请刷新后重试。",
            );
        }
      } else {
        if (typeof text !== "string" || !text.trim() || text.length > 500)
          throw new Invalid("消息长度需为 1 至 500 个字符。");
        const { targets, body } = parse(room, text.trim());
        const isLetter = /^来信(?:\s|$)|^读信$/u.test(body);
        if (isLetter && (room === "group" || text.trim() === "来信"))
          throw new Invalid("请在私聊中写下来信正文。");
        const useAI = input.ai === true && !isLetter;
        if (useAI && !brain) throw new Invalid("当前宿主未加载模型，请切换到指令模式。");
        const digest = hash(
          JSON.stringify(useAI ? [room, text, expected, "ai"] : [room, text, expected]),
        );
        const old = db.prepare("SELECT digest FROM turns WHERE id=?").get(id);
        if (old && old.digest !== digest) throw new Invalid("消息编号重复，请重新发送。");
        if (!old) {
          const messages: Message[] = [
            { from: "me", text: isLetter && text.trim() !== "读信" ? "〔投递私信〕" : text },
          ];
          const previous = db.prepare("SELECT * FROM decisions WHERE id=?").get(id);
          if (previous?.status === "needs-attention")
            throw new Invalid("上次处理已中断。请核对书房状态，再发一条新消息。");
          if (previous) throw new Invalid("这条消息已提交，未确认的操作不会重复执行。请刷新查看。");
          if (useAI) {
            db.prepare("INSERT INTO decisions VALUES(?,?,?,?)").run(
              id,
              digest,
              "pending",
              Date.now(),
            );
            db.exec("COMMIT");
          }
          const minute = world.life().minute;
          for (const actor of targets) {
            const view = perceive(world, actor);
            remember(db, actor, room, "observed", id, view.seq, minute, view.facts.join(" "));
            if (!view.visible.some((e) => e.id === "book"))
              remember(
                db,
                actor,
                room,
                "unknown",
                id,
                view.seq,
                minute,
                "当前视野内未见书，去向未知。",
              );
            const apply = (action: string) =>
              answer(actor, action, undefined, world!, id, expected);
            let reply: string;
            if (isLetter) {
              reply = letterCommand(db, world, actor, body.replace(/^来信\s+/, "来信 "), id);
            } else if (useAI && brain) {
              try {
                reply = await decide({
                  db,
                  world,
                  actor,
                  room,
                  body,
                  id,
                  expected,
                  dir,
                  brain,
                  apply,
                });
              } catch {
                reply = "本次推理未能确认，请刷新查看书房状态。";
              }
            } else {
              const secret = body.match(/^记住\s+(.+)$/s)?.[1];
              if (secret)
                db.prepare(
                  "INSERT INTO codes VALUES(?,?) ON CONFLICT(room) DO UPDATE SET value=excluded.value",
                ).run(room, secret);
              const code = db.prepare("SELECT value FROM codes WHERE room=?").get(room)?.value as
                string | undefined;
              reply = answer(actor, body, code, world, id, expected);
            }
            messages.push({ from: actor, text: reply });
          }
          if (useAI) {
            db.exec("BEGIN IMMEDIATE");
            db.prepare("UPDATE decisions SET status=? WHERE id=?").run(
              messages.some((m) => m.from !== "me" && m.text.includes("未能确认"))
                ? "needs-attention"
                : "done",
              id,
            );
          }
          if (!isLetter)
            for (const member of room === "group" ? (["yun", "lu"] as const) : [room]) {
              remember(db, member, room, "reported", id, expected, minute, "用户说：" + body);
              for (const msg of messages)
                if (msg.from !== "me" && msg.from !== member)
                  remember(
                    db,
                    member,
                    room,
                    "reported",
                    id + "/" + msg.from,
                    expected,
                    minute,
                    (msg.from === "yun" ? "小云" : "小鹿") + "说：" + msg.text,
                  );
            }
          db.prepare("INSERT INTO turns VALUES(?,?,?,?)").run(
            id,
            digest,
            room,
            JSON.stringify(messages),
          );
        }
      }
    }
    const messages = db
      .prepare("SELECT messages FROM turns WHERE room=? ORDER BY rowid DESC LIMIT 80")
      .all(room)
      .reverse()
      .flatMap((row) => JSON.parse(String(row.messages)) as Message[]);
    const { minute, power, teaLeaves, cups, meals, brewed, actors } = world.life();
    // Keep lease tokens, deadlines, callback IDs and internal receipts on the host.
    const status = (actor: StudyActor) => {
      const { hunger, fatigue, chapters, activity } = actors[actor];
      return {
        hunger,
        fatigue,
        chapters,
        activity: activity && {
          kind: activity.kind,
          progress: activity.progress,
          duration: activity.duration,
          paused: activity.paused,
          reason: activity.reason,
        },
      };
    };
    const result = {
      room,
      messages,
      ...scene(world),
      model: brain?.name ?? null,
      social: world.social(),
      letters: inbox(db, room),
      life: {
        minute,
        power,
        teaLeaves,
        cups,
        meals,
        brewed,
        actors: { yun: status("yun"), lu: status("lu") },
      },
    };
    db.exec("COMMIT");
    return result;
  } finally {
    world?.close();
    db.close();
  }
}
