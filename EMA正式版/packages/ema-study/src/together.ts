import { type StudyWorld, type StudyActor } from "@prism-shadow/EverMemoryArchive/m1";
import type { DatabaseSync } from "node:sqlite";

const labels = { yun: "小云", lu: "小鹿" };
const verbs = {
  邀请听曲: "invite",
  确认邀请: "accept",
  改期: "reschedule",
  婉拒: "decline",
  播放八音盒: "play",
  调低音量: "lower",
  停止播放: "stop",
} as const;

export function socialAction(
  world: StudyWorld,
  actor: StudyActor,
  command: string,
  expected: number,
  actionId: string,
) {
  if (!Object.hasOwn(verbs, command)) return;
  const tool = verbs[command as keyof typeof verbs];
  const { invite } = world.social();
  const response = tool === "accept" || tool === "decline" || tool === "reschedule";
  if (response && !invite) return "目前没有听曲邀请。";
  const result = world.submit({
    actor,
    expected,
    actionId,
    tool,
    target: response ? invite!.id : "music",
    to: response ? String(invite!.version) : undefined,
  });
  if (!result.ok) {
    if (result.code === "STALE") return "这份邀请或现场已经有变化，先刷新确认一下。";
    if (response && invite?.status !== "pending") return "这份邀请已经结束或处理过了。";
    if (response && invite?.to !== actor) return "这份邀请要由对方来回答。";
    if (tool === "accept" && invite && invite.notBefore > world.life().minute)
      return "还没到约好的时间，待会儿再确认吧。";
    if (result.code === "NOT_AVAILABLE") return "我现在做不到，先确认一下位置和八音盒状态吧。";
    if (
      result.code === "BLOCKED" &&
      world.observe(actor).entities.some((e) => e.id === "study") &&
      world.social().disabledUntil > world.life().minute
    )
      return "八音盒正在检修，等修好再试吧。";
    return "这次没有成功。先看看双方的位置、活动和八音盒状态吧。";
  }
  const replies = {
    invite: "我向" + labels[actor === "yun" ? "lu" : "yun"] + "发出了听曲邀请，等她答复。",
    accept: "我确认了邀请，我们开始一起听曲了。",
    reschedule: "我提议半小时后再听，等对方确认。",
    decline: "我婉拒了这次邀请。",
    play: "我打开了八音盒。",
    lower: "我把音量调低了。",
    stop: "我停下了八音盒。",
  };
  return replies[tool] + " 〔记录 " + result.seq + "〕";
}

export function socialContext(
  world: StudyWorld,
  actor: StudyActor,
  here: string | null | undefined,
) {
  const s = world.social();
  const { minute: now, actors } = world.life();
  const self = actors[actor];
  const peer = actor === "yun" ? "lu" : "yun";
  const together = world
    .observe(actor)
    .entities.some((e) => e.id === peer && e.parentId === "study");
  const invite = s.invite;
  const hereNow = here === "study" && self.activity?.kind !== "sleep";
  const available = hereNow && s.disabledUntil <= now;
  const actions: string[] = [];
  if (available && together && !self.activity && invite?.status !== "pending" && !s.music)
    actions.push("邀请听曲");
  if (hereNow && invite?.status === "pending" && invite.to === actor) {
    actions.push("婉拒");
    if (together) actions.push("改期");
    if (available && together && !self.activity && invite.notBefore <= now && !s.music)
      actions.push("确认邀请");
  }
  if (available && !self.activity && !s.music) actions.push("播放八音盒");
  if (hereNow && s.music) {
    actions.push("停止播放");
    if (s.music.volume === "loud") actions.push("调低音量");
  }
  return {
    actions,
    context: {
      正在共同听曲: !!s.music?.joint,
      邀请:
        invite?.status === "pending"
          ? {
              发起: labels[invite.from],
              由谁回答: labels[invite.to],
              可确认时间: invite.notBefore,
              截止: invite.expires,
            }
          : null,
      现场声音: hereNow
        ? !available
          ? "八音盒检修中"
          : s.music?.volume === "loud"
            ? "较响"
            : s.music
              ? "轻声"
              : "安静"
        : undefined,
      亲历: s.log
        .filter((e) => e.seenBy.includes(actor))
        .slice(-4)
        .map((e) => [e.minute, e.text]),
    },
  };
}

export function initLetters(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS letters(id TEXT PRIMARY KEY,receiver TEXT NOT NULL,minute INTEGER NOT NULL,body TEXT NOT NULL,opened INTEGER);
 CREATE INDEX IF NOT EXISTS by_receiver ON letters(receiver,opened,minute)`);
}
export function inbox(db: DatabaseSync, room: string) {
  if (room === "group") return [];
  return db
    .prepare(
      "SELECT minute,body AS text,opened FROM letters WHERE receiver=? ORDER BY rowid DESC LIMIT 20",
    )
    .all(room)
    .map((r) => ({ minute: Number(r.minute), text: String(r.text), read: r.opened !== null }));
}
export function letterCommand(
  db: DatabaseSync,
  world: StudyWorld,
  actor: StudyActor,
  text: string,
  id: string,
) {
  const now = world.life().minute;
  if (text.startsWith("来信 ")) {
    const content = text.slice(3).trim();
    db.prepare("INSERT INTO letters(id,receiver,minute,body) VALUES (?,?,?,?)").run(
      id,
      actor,
      now,
      content,
    );
    return "信已投进" + labels[actor] + "的信箱。";
  }
  if (world.life().actors[actor].activity || world.social().invite?.status === "accepted")
    return "我手头还有事，等空下来再读信。";
  const letter = db
    .prepare(
      "SELECT id,body FROM letters WHERE receiver=? AND opened IS NULL ORDER BY rowid LIMIT 1",
    )
    .get(actor);
  if (!letter) return "现在没有未读来信。";
  db.prepare("UPDATE letters SET opened=? WHERE id=? AND opened IS NULL").run(now, letter.id!);
  db.prepare("INSERT OR IGNORE INTO experiences VALUES(?,?,?,?,?,?,?)").run(
    actor,
    actor,
    "reported",
    "letter/" + letter.id,
    world.snapshot().seq,
    now,
    "用户来信：" + letter.body,
  );
  return "我读到了你写的信：「" + letter.body + "」";
}

// Only the host can quote a numbered social event. Never attribute a
// publisher's account to an actor who did not witness it.
export function witnessed(world: StudyWorld, actor: StudyActor, count = 4) {
  const rows = world
    .social()
    .log.filter((e) => e.seenBy.includes(actor))
    .slice(-count);
  return (
    rows.map((e) => "〔记录 " + e.seq + "〕" + e.text).join("\n") ||
    "我还没有见证过书房里的共同事件。"
  );
}
