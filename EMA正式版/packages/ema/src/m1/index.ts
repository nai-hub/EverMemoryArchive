import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

export type StudyActor = "yun" | "lu";
export interface StudyEntity {
  id: string;
  name: string;
  kind: "room" | "actor" | "door" | "desk" | "container" | "item" | "device";
  parentId: string | null;
  revision: number;
  open?: boolean;
  locked?: boolean;
  on?: boolean;
}
export interface StudySnapshot {
  seq: number;
  entities: StudyEntity[];
}
export interface StudyCommand {
  actor: StudyActor;
  actionId: string;
  expected: number;
  tool: string;
  target: string;
  to?: string;
}
type Refusal = "NOT_AVAILABLE" | "STALE" | "INVALID" | "BLOCKED" | "BUSY" | "CONFLICT";
export interface StudyReceipt {
  ok: boolean;
  code: Refusal | "OK";
  seq: number;
}
interface Change {
  before: StudyEntity | null;
  after: StudyEntity;
}
interface Fact {
  seq: number;
  actionId: string;
  actor: StudyActor | "host";
  tool: string;
  changes: Change[];
  life?: StudyLife;
  effects?: LifeEffect[];
}

const schemaVersion = 3;
type Member = { id: string; name: string };
const defaults: Member[] = [
  { id: "yun", name: "小云" },
  { id: "lu", name: "小鹿" },
];

function members(roster: Member[]): Member[] {
  if (!Array.isArray(roster) || !roster.length) throw Error("Empty study roster");
  const ids = new Set<string>();
  return roster.map(({ id, name }) => {
    if (
      typeof id !== "string" ||
      !id.trim() ||
      id.length > 256 ||
      id.includes("\0") ||
      Object.hasOwn(Object.prototype, id) ||
      ["host", "music", "activity"].includes(id) ||
      ids.has(id) ||
      typeof name !== "string" ||
      !name.trim() ||
      name.includes("\0")
    )
      throw Error("Invalid study roster");
    ids.add(id);
    return { id, name };
  });
}
const day = 1440;
const durations = { read: 30, tea: 5, eat: 15, sleep: 480 } as const;
type ActivityKind = keyof typeof durations;
export interface StudyActivity {
  id: string;
  generation: number;
  kind: ActivityKind;
  started: number;
  progress: number;
  duration: number;
  paused: boolean;
  reason: "manual" | "power" | "noise" | null;
  due: number | null;
}
interface Person {
  hunger: number;
  fatigue: number;
  chapters: number;
  activity: StudyActivity | null;
}
export interface StudyLife {
  social: StudySocial;
  minute: number;
  power: boolean;
  teaLeaves: number;
  cups: number;
  meals: number;
  brewed: number;
  actors: Record<string, Person>;
}
type LifeEffect =
  | { type: "midnight"; minute: number; day: number }
  | {
      type: "completed";
      minute: number;
      actor: StudyActor;
      activityId: string;
      generation: number;
      kind: ActivityKind;
    };
const person = (): Person => ({ hunger: 30, fatigue: 20, chapters: 0, activity: null });
function initialLife(roster: Member[]): StudyLife {
  return {
    social: newSocial(roster),
    minute: 0,
    power: true,
    teaLeaves: 1,
    cups: 1,
    meals: 2,
    brewed: 0,
    actors: Object.fromEntries(roster.map(({ id }) => [id, person()])),
  };
}

function checkLife(life: StudyLife, state: StudySnapshot) {
  const count = (n: number, max = Number.MAX_SAFE_INTEGER) =>
    Number.isSafeInteger(n) && n >= 0 && n <= max;
  if (
    !count(life.minute, Number.MAX_SAFE_INTEGER - day * 32) ||
    typeof life.power !== "boolean" ||
    !count(life.teaLeaves, 1) ||
    !count(life.meals, 2) ||
    !count(life.cups, 1) ||
    !count(life.brewed)
  )
    throw Error("Invalid study clock or stock");
  // An expired deadline left in a save could move advance() backwards.
  const { music, disabledUntil, invite } = life.social;
  const future = (n: number) => count(n) && n > life.minute;
  if (
    (music && !future(music.until)) ||
    (disabledUntil !== 0 && !future(disabledUntil)) ||
    (invite?.status === "pending" && !future(invite.expires))
  )
    throw Error("Invalid study deadline");
  const items = index(state);
  const actors = Object.keys(life.actors) as StudyActor[];
  const encounters = life.social.encounters;
  if (
    actors.length !== state.entities.filter((e) => e.kind === "actor").length ||
    actors.length !== Object.keys(encounters).length ||
    actors.some((id) => items.get(id)?.kind !== "actor" || !Array.isArray(encounters[id])) ||
    (invite &&
      (invite.from === invite.to ||
        !actors.includes(invite.from) ||
        !actors.includes(invite.to))) ||
    (music?.joint && invite?.status !== "accepted")
  )
    throw Error("Invalid study participants");
  let cupUsers = 0,
    eaters = 0;
  for (const actor of actors) {
    const person = life.actors[actor];
    if (!count(person.hunger, 100) || !count(person.fatigue, 100) || !count(person.chapters))
      throw Error("Invalid study needs");
    const a = person.activity;
    if (a === null) continue;
    if (
      !a.id ||
      !Object.hasOwn(durations, a.kind) ||
      a.duration !== durations[a.kind] ||
      !count(a.progress, a.duration - 1) ||
      !count(a.started, life.minute - a.progress) ||
      !count(a.generation) ||
      a.generation === 0 ||
      a.paused !== (a.reason !== null) ||
      ![null, "manual", "power", "noise"].includes(a.reason) ||
      (a.reason === "power" && (a.kind !== "read" || life.power)) ||
      a.due !== (a.paused ? null : life.minute + a.duration - a.progress) ||
      items.get(actor)?.parentId !== "study" ||
      (a.kind === "read" && (items.get("book")?.parentId !== actor || (!a.paused && !life.power)))
    )
      throw Error("Invalid study activity");
    if (a.kind === "tea") cupUsers++;
    if (a.kind === "eat") eaters++;
  }
  if (cupUsers + life.cups !== 1 || cupUsers > life.teaLeaves || eaters > life.meals)
    throw Error("Invalid study reservation");
}

function suspend(a: StudyActivity, reason: StudyActivity["reason"], minute: number) {
  a.generation++;
  a.reason = reason;
  a.paused = reason !== null;
  a.due = a.paused ? null : minute + a.duration - a.progress;
}

function reconcileReading(life: StudyLife) {
  for (const p of Object.values(life.actors)) {
    const a = p.activity;
    if (a?.kind !== "read" || a.reason === "manual") continue;
    const reason = !life.power
      ? "power"
      : life.social.music?.volume === "loud"
        ? "noise"
        : p.hunger >= 100 || p.fatigue >= 100
          ? "manual"
          : null;
    if (a.reason !== reason) suspend(a, reason, life.minute);
  }
}

function activityCommand(
  life: StudyLife,
  state: StudySnapshot,
  action: StudyCommand,
): Refusal | undefined {
  const { actor, target, tool, to } = action;
  const person = life.actors[actor];
  const a = person.activity;
  if (to !== undefined) return "INVALID";
  if (tool === "start") {
    if (a || listening(life.social, actor)) return "BUSY";
    if (!Object.hasOwn(durations, target)) return "INVALID";
    const kind = target as ActivityKind;
    const entities = index(state);
    if (entities.get(actor)?.parentId !== "study") return "NOT_AVAILABLE";
    if (kind === "read" && entities.get("book")?.parentId !== actor) return "NOT_AVAILABLE";
    if (
      kind === "read" &&
      (!life.power ||
        life.social.music?.volume === "loud" ||
        person.fatigue >= 100 ||
        person.hunger >= 100)
    )
      return "BLOCKED";
    if (kind === "tea") {
      if (!life.cups) return "BUSY";
      if (!life.teaLeaves) return "NOT_AVAILABLE";
      life.cups--;
    }
    if (
      kind === "eat" &&
      Object.values(life.actors).filter((p) => p.activity?.kind === "eat").length >= life.meals
    )
      return "NOT_AVAILABLE";
    const duration = durations[kind];
    person.activity = {
      id: action.actionId,
      kind,
      generation: 1,
      started: life.minute,
      progress: 0,
      duration,
      paused: false,
      reason: null,
      due: life.minute + duration,
    };
    return;
  }
  if (target !== "activity") return "INVALID";
  if (!a) return "NOT_AVAILABLE";
  if (tool === "cancel") {
    if (a.kind === "tea") life.cups++;
    person.activity = null;
    return;
  }
  if (tool === "pause" && a.reason !== "manual") {
    suspend(a, "manual", life.minute);
    return;
  }
  if (
    tool === "resume" &&
    a.paused &&
    (a.kind !== "read" ||
      (life.power &&
        life.social.music?.volume !== "loud" &&
        person.fatigue < 100 &&
        person.hunger < 100))
  ) {
    suspend(a, null, life.minute);
    return;
  }
  return "BLOCKED";
}

// All time is integer simulated minutes. Need ticks use absolute boundaries;
// extra observations, partial advances and process restarts cannot round them away.
function advance(
  state: StudySnapshot,
  life: StudyLife,
  minute: number,
  effects: LifeEffect[],
): Refusal | undefined {
  if (
    !Number.isSafeInteger(minute) ||
    minute > Number.MAX_SAFE_INTEGER - day * 32 ||
    minute - life.minute > 31 * day
  )
    return "INVALID";
  if (minute < life.minute) return "STALE";
  const actors = Object.keys(life.actors) as StudyActor[];
  while (life.minute < minute) {
    const midnight = (Math.floor(life.minute / day) + 1) * day;
    const next = Math.min(
      minute,
      midnight,
      life.social.music?.until ?? Infinity,
      life.social.disabledUntil || Infinity,
      life.social.invite?.status === "pending" ? life.social.invite.expires : Infinity,
      ...actors.map((id) => {
        const p = life.actors[id];
        const task = p.activity;
        if (!task || task.paused) return Infinity;
        if (task.kind !== "read") return task.due!;
        // Stop on the actual absolute need tick, independent of how the host slices time.
        const limit = (period: number, value: number) =>
          (Math.floor(life.minute / period) + 100 - value) * period;
        return Math.min(task.due!, limit(8, p.hunger), limit(12, p.fatigue));
      }),
    );
    const ticks = (period: number) => Math.floor(next / period) - Math.floor(life.minute / period);
    for (const actor of actors) {
      const person = life.actors[actor],
        a = person.activity;
      person.hunger = Math.min(100, person.hunger + ticks(8));
      person.fatigue =
        a?.kind === "sleep" && !a.paused
          ? Math.max(0, person.fatigue - ticks(4))
          : Math.min(100, person.fatigue + ticks(12));
      if (!a || a.paused) continue;
      a.progress += next - life.minute;
      if (a.due !== next) {
        if (a.kind === "read" && (person.hunger >= 100 || person.fatigue >= 100))
          suspend(a, "manual", next);
        continue;
      }
      if (a.kind === "tea") {
        life.cups++;
        life.teaLeaves--;
        life.brewed++;
      }
      if (a.kind === "read") person.chapters++;
      if (a.kind === "eat") {
        life.meals--;
        person.hunger = Math.max(0, person.hunger - 55);
      }
      effects.push({
        type: "completed",
        minute: next,
        actor,
        activityId: a.id,
        generation: a.generation,
        kind: a.kind,
      });
      person.activity = null;
    }
    life.minute = next;
    processDeadlines(state, life);
    reconcileReading(life);
    // End the preceding interval before provisioning the next day's stock.
    if (next === midnight) {
      life.teaLeaves = 1;
      life.meals = 2;
      effects.push({ type: "midnight", minute: next, day: next / day });
    }
  }
  return;
}

function initial(roster: Member[]): StudySnapshot {
  const entity = (
    id: string,
    name: string,
    kind: StudyEntity["kind"],
    parentId: string | null,
    revision = 1,
  ): StudyEntity => ({ id, name, kind, parentId, revision });
  return {
    seq: 0,
    entities: [
      entity("study", "书房", "room", null),
      entity("hall", "门厅", "room", null),
      entity("cafe", "咖啡馆", "room", null),
      ...roster.map(({ id, name }) => entity(id, name, "actor", "study")),
      entity("desk", "书桌", "desk", "study"),
      { ...entity("drawer", "抽屉", "container", "desk"), open: false },
      entity("book", "书", "item", "desk", 7),
      { ...entity("door", "咖啡馆的门", "door", "hall"), locked: true, open: false },
      entity("key", "铜钥匙", "item", roster[0].id),
      entity("wrong-key", "旧钥匙", "item", roster[0].id),
      entity("lamp", "台灯", "device", "desk"),
    ],
  };
}

function index(state: StudySnapshot) {
  const entities = new Map(state.entities.map((e) => [e.id, e]));
  if (entities.size !== state.entities.length) throw new Error("Duplicate entity ID");
  return entities;
}

function validate(state: StudySnapshot, origin: Member[]) {
  const entities = index(state);
  if (!Number.isSafeInteger(state.seq) || state.seq < 0) throw new Error("Invalid sequence");
  for (const baseline of initial(origin).entities) {
    if (entities.get(baseline.id)?.kind !== baseline.kind) throw new Error("Invalid study fixture");
  }
  const checked = new Set<string>();
  for (const e of state.entities) {
    if (
      !e.id ||
      !Number.isSafeInteger(e.revision) ||
      e.revision < 1 ||
      (e.kind === "room") !== (e.parentId === null) ||
      (e.kind === "actor" && entities.get(e.parentId!)?.kind !== "room") ||
      (e.open && e.locked)
    )
      throw new Error("Invalid entity");
    const trail = new Set<string>();
    let cursor: StudyEntity = e;
    while (!checked.has(cursor.id)) {
      if (trail.has(cursor.id)) throw new Error("Containment cycle");
      trail.add(cursor.id);
      if (cursor.parentId === null) break;
      const parent = entities.get(cursor.parentId);
      if (!parent || !["room", "desk", "container", "actor"].includes(parent.kind))
        throw new Error("Invalid location");
      cursor = parent;
    }
    for (const id of trail) checked.add(id);
  }
}

function visible(e: StudyEntity, actor: StudyActor, entities: Map<string, StudyEntity>): boolean {
  const room = entities.get(actor)!.parentId;
  if (e.id === "door" && room === "cafe") return true;
  let cursor = e;
  while (cursor.parentId !== null) {
    cursor = entities.get(cursor.parentId)!;
    if (cursor.kind === "container" && !cursor.open) return false;
    if (cursor.kind === "actor" && cursor.id !== actor) return false;
  }
  return cursor.id === room;
}

function decide(state: StudySnapshot, action: StudyCommand): Change | Refusal {
  const { actor, tool, target, to } = action;
  const entities = index(state);
  const who = entities.get(actor)!;
  const room = who.parentId!;
  const door = entities.get("door")!;
  const change = (before: StudyEntity, patch: Partial<StudyEntity>): Change => ({
    before,
    after: { ...before, ...patch, revision: before.revision + 1 },
  });
  if (!["put", "unlock"].includes(tool) && to !== undefined) return "INVALID";
  if (tool === "move") {
    if ((room === "hall" && target === "study") || (room === "study" && target === "hall"))
      return change(who, { parentId: target });
    if (
      ((room === "cafe" && target === "hall") || (room === "hall" && target === "cafe")) &&
      !door.locked &&
      door.open
    )
      return change(who, { parentId: target });
    return "BLOCKED";
  }
  const obj = entities.get(target);
  if (!obj || !visible(obj, actor, entities)) return "NOT_AVAILABLE";
  switch (tool) {
    case "unlock":
      if (obj !== door || !door.locked || to !== "key" || entities.get(to)?.parentId !== actor)
        return "BLOCKED";
      return change(door, { locked: false });
    case "close":
    case "open": {
      const open = tool === "open";
      if ((obj !== door && obj.kind !== "container") || obj.locked || !!obj.open === open)
        return "BLOCKED";
      return change(obj, { open });
    }
    case "take":
    case "put": {
      if (obj.kind !== "item" && (obj.kind !== "container" || obj.id === "drawer"))
        return "BLOCKED";
      if (tool === "take") {
        if (obj.parentId === actor) return "BUSY";
        return change(obj, { parentId: actor });
      }
      if (obj.parentId !== actor) return "BLOCKED";
      const dest = entities.get(to ?? "");
      if (!dest || !visible(dest, actor, entities)) return "NOT_AVAILABLE";
      if (dest.kind !== "desk" && (dest.kind !== "container" || !dest.open)) return "BLOCKED";
      let cur: StudyEntity | undefined = dest;
      while (cur) {
        if (cur === obj) return "INVALID";
        cur = entities.get(cur.parentId ?? "");
      }
      if (dest.kind === "container" && state.entities.some((e) => e.parentId === dest.id))
        return "BUSY";
      return change(obj, { parentId: dest.id });
    }
    default:
      return "INVALID";
  }
}

// One isolated study per file. Each commit writes the receipt, snapshot and
// immutable delta together. The delta log doubles as the projection outbox.
export class StudyWorld {
  private readonly db: DatabaseSync;
  private readonly origin: Member[];
  constructor(path: string, roster?: Member[]) {
    const requested = roster === undefined ? undefined : members(roster);
    this.db = new DatabaseSync(path);
    try {
      this.db.exec("PRAGMA busy_timeout=5000");
      this.origin = this.write(() => {
        this.db.exec(`CREATE TABLE IF NOT EXISTS m1_state (
          id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, seq INTEGER NOT NULL, entities TEXT NOT NULL
        );`);
        const row = this.db.prepare("SELECT version FROM m1_state WHERE id=1").get();
        if (row && ![1, 2, schemaVersion].includes(Number(row.version)))
          throw Error("Unsupported study schema");
        const hasLife = this.db
          .prepare("PRAGMA table_info(m1_state)")
          .all()
          .some((c) => c.name === "life");
        if (!hasLife) {
          if (row?.version === schemaVersion) throw Error("Missing study life");
          this.db.exec("ALTER TABLE m1_state ADD COLUMN life TEXT");
        }
        if (
          !row &&
          this.db
            .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='m1_events'")
            .get()
        )
          throw Error("Missing study checkpoint");
        // The original names and key owner are part of sequence zero. Later changes
        // are deltas, so replay never depends on today's workshop roster.
        this.db.exec(
          "CREATE TABLE IF NOT EXISTS m1_origin (id INTEGER PRIMARY KEY CHECK(id=1), roster TEXT NOT NULL)",
        );
        const saved = this.db.prepare("SELECT roster FROM m1_origin WHERE id=1").get();
        const origin = saved
          ? members(JSON.parse(String(saved.roster)))
          : row
            ? defaults
            : (requested ?? defaults);
        if (!row) {
          if (saved) throw Error("Missing study checkpoint");
          if (requested)
            this.db.prepare("INSERT INTO m1_origin VALUES(1,?)").run(JSON.stringify(origin));
          const state = initial(origin);
          this.db
            .prepare("INSERT INTO m1_state(id,version,seq,entities,life) VALUES (1,?,?,?,?)")
            .run(
              schemaVersion,
              state.seq,
              JSON.stringify(state.entities),
              JSON.stringify(initialLife(origin)),
            );
        }
        const state = this.snapshot();
        if (!row || row.version !== schemaVersion) {
          for (const e of state.entities) if (e.kind === "device") e.on ??= false;
          this.db
            .prepare("UPDATE m1_state SET version=?, entities=?, life=COALESCE(life,?) WHERE id=1")
            .run(
              schemaVersion,
              JSON.stringify(state.entities),
              JSON.stringify(initialLife(origin)),
            );
        }
        validate(state, origin);
        const life = this.life();
        checkLife(life, state);
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS m1_receipts(action_id TEXT PRIMARY KEY, digest TEXT NOT NULL, receipt TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS m1_events(seq INTEGER PRIMARY KEY, fact TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS m1_cursors(consumer TEXT PRIMARY KEY, seq INTEGER NOT NULL);
        `);
        const head = this.db.prepare("SELECT MAX(seq) AS seq FROM m1_events").get()!;
        if ((head.seq ?? 0) !== state.seq) throw Error("Study checkpoint mismatch");
        if (row && requested) this.updateRoster(state, life, requested, origin);
        return origin;
      });
    } catch (err) {
      this.db.close();
      throw err;
    }
  }
  // Add or rename by stable ID only. An omitted member may still own items,
  // hold reservations or be party to a pending invitation.
  private updateRoster(state: StudySnapshot, life: StudyLife, roster: Member[], origin: Member[]) {
    const entities = index(state);
    const changes: Change[] = [];
    for (const { id, name } of roster) {
      const before = entities.get(id);
      if (before) {
        if (before.kind !== "actor") throw Error("Study actor conflicts with existing entity");
        if (before.name === name) continue;
        const after = { ...before, name, revision: before.revision + 1 };
        state.entities[state.entities.indexOf(before)] = after;
        changes.push({ before, after });
      } else {
        const after: StudyEntity = { id, name, kind: "actor", revision: 1, parentId: "study" };
        state.entities.push(after);
        life.actors[id] = person();
        life.social.encounters[id] = [];
        changes.push({ before: null, after });
      }
    }
    if (!changes.length) return;
    validate(state, origin);
    this.commit(state, {
      seq: state.seq + 1,
      actionId: "roster/" + (state.seq + 1),
      actor: "host",
      tool: "roster",
      changes,
      life,
    });
  }
  private write<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
  close() {
    this.db.close();
  }
  snapshot(): StudySnapshot {
    const row = this.db.prepare("SELECT seq,entities FROM m1_state WHERE id=1").get()!;
    return { seq: Number(row.seq), entities: JSON.parse(String(row.entities)) };
  }
  life(): StudyLife {
    const life: StudyLife = JSON.parse(
      String(this.db.prepare("SELECT life FROM m1_state WHERE id=1").get()!.life),
    );
    life.social ??= newSocial();
    return life;
  }
  social(): StudySocial {
    return this.life().social;
  }
  propose(proposal: unknown, actionId: string, expected: number, minute?: number): StudyReceipt {
    const invalid: StudyReceipt = { ok: false, code: "INVALID", seq: this.snapshot().seq };
    if (
      !proposal ||
      typeof proposal !== "object" ||
      Object.getPrototypeOf(proposal) !== Object.prototype
    )
      return invalid;
    const p = proposal as Record<string, unknown>;
    const keys = Reflect.ownKeys(p);
    if (keys.some((key) => !Object.hasOwn(Object.getOwnPropertyDescriptor(p, key)!, "value")))
      return invalid;
    const none = p.kind === "none" && keys.length === 1;
    if (
      !none &&
      !(
        keys.length === 4 &&
        p.kind === "disable" &&
        p.source === "maintenance" &&
        p.target === "music" &&
        p.duration === 30
      )
    )
      return invalid;
    return this.transition(
      "host",
      "propose",
      actionId,
      ["propose", expected, p.kind, minute],
      (state, life) => {
        if (state.seq !== expected || (minute !== undefined && life.minute !== minute))
          return "STALE";
        if (none) return;
        return maintenance(state, life);
      },
    );
  }
  observe(actor: StudyActor): StudySnapshot {
    const state = this.snapshot();
    const entities = index(state);
    if (entities.get(actor)?.kind !== "actor") throw new Error("Invalid study actor");
    return { seq: state.seq, entities: state.entities.filter((e) => visible(e, actor, entities)) };
  }
  private commit(state: StudySnapshot, fact: Fact) {
    if (fact.life) checkLife(fact.life, state);
    const update = this.db
      .prepare(
        "UPDATE m1_state SET seq=?,entities=?,life=COALESCE(?,life) WHERE id=1 AND version=? AND seq=?",
      )
      .run(
        fact.seq,
        JSON.stringify(state.entities),
        fact.life ? JSON.stringify(fact.life) : null,
        schemaVersion,
        state.seq,
      );
    if (update.changes !== 1) throw new Error("Stale study snapshot");
    this.db.prepare("INSERT INTO m1_events VALUES(?,?)").run(fact.seq, JSON.stringify(fact));
  }
  // Host-only fixture extension. All inserts pass the same graph validation.
  install(items: StudyEntity[]) {
    if (!items.length || items.some((e) => !["item", "container", "device"].includes(e.kind)))
      throw new Error("Invalid fixture");
    this.write(() => {
      const state = this.snapshot();
      state.entities.push(...items);
      validate(state, this.origin);
      this.commit(state, {
        seq: state.seq + 1,
        actionId: "install/" + (state.seq + 1),
        actor: "host",
        tool: "install",
        changes: items.map((after) => ({ before: null, after })),
      });
    });
  }
  submit(action: StudyCommand): StudyReceipt {
    const { actor, actionId, expected, tool, target, to } = action;
    if (
      typeof actor !== "string" ||
      !Number.isSafeInteger(expected) ||
      expected < 0 ||
      ![actionId, tool, target, ...(to === undefined ? [] : [to])].every(
        (s) => typeof s === "string" && s.length > 0 && s.length <= 256 && !s.includes("\0"),
      )
    )
      return { ok: false, code: "INVALID", seq: this.snapshot().seq };
    return this.transition(
      actor,
      tool,
      actionId,
      [actor, expected, tool, target, to],
      (state, life) => {
        if (!Object.hasOwn(life.actors, actor)) return "INVALID";
        if (expected !== state.seq) return "STALE";
        if (["invite", "accept", "decline", "reschedule", "play", "lower", "stop"].includes(tool))
          return socialCommand(state, life, action);
        if (["start", "pause", "resume", "cancel"].includes(tool))
          return activityCommand(life, state, action);
        if (life.actors[actor].activity) return "BUSY";
        const result = decide(state, action);
        if (typeof result !== "string" && tool === "move" && listening(life.social, actor))
          endTrack(state, life, result.before!.name + "离开书房");
        return result;
      },
    );
  }

  // Host controls persist the full observed command in the same deduplication domain
  // as the world. A replay must resolve before testing the current observation.
  control(
    actionId: string,
    expected: number,
    minute: number,
    change: { advance: number } | { power: boolean },
  ): StudyReceipt {
    const clock = "advance" in change;
    const value = clock ? change.advance : change.power;
    return this.transition(
      "host",
      clock ? "advance" : "power",
      actionId,
      ["control", expected, minute, clock ? "advance" : "power", value],
      (state, life, effects) => {
        if (state.seq !== expected || life.minute !== minute) return "STALE";
        if (clock) {
          if (!Number.isSafeInteger(change.advance) || change.advance <= 0) return "INVALID";
          return advance(state, life, minute + change.advance, effects);
        }
        return this.setPower(life, change.power);
      },
    );
  }

  advanceTo(minute: number, actionId: string): StudyReceipt {
    return this.transition(
      "host",
      "advance",
      actionId,
      ["advance", minute],
      (state, life, effects) => advance(state, life, minute, effects),
    );
  }

  power(on: boolean, actionId: string): StudyReceipt {
    return this.transition("host", "power", actionId, ["power", on], (_state, life) =>
      this.setPower(life, on),
    );
  }
  private setPower(life: StudyLife, on: boolean): Refusal | undefined {
    if (typeof on !== "boolean") return "INVALID";
    life.power = on;
    return;
  }

  // A timer is only authority to advance to its exact persisted deadline.
  // Old generations must not advance the clock or release another holder's cup.
  finish(
    actor: StudyActor,
    activityId: string,
    generation: number,
    minute: number,
    actionId: string,
  ): StudyReceipt {
    return this.transition(
      "host",
      "finish",
      actionId,
      ["finish", actor, activityId, generation, minute],
      (state, life, effects) => {
        if (typeof actor !== "string" || !Object.hasOwn(life.actors, actor)) return "INVALID";
        const a = life.actors[actor].activity;
        if (
          !a ||
          a.id !== activityId ||
          a.generation !== generation ||
          a.paused ||
          a.due !== minute
        )
          return "STALE";
        return advance(state, life, minute, effects);
      },
    );
  }

  private transition(
    actor: Fact["actor"],
    tool: string,
    actionId: string,
    request: unknown[],
    apply: (
      state: StudySnapshot,
      life: StudyLife,
      effects: LifeEffect[],
    ) => Refusal | Change | undefined,
  ): StudyReceipt {
    if (
      typeof actionId !== "string" ||
      !actionId.length ||
      actionId.length > 256 ||
      actionId.includes("\0")
    )
      return { ok: false, code: "INVALID", seq: this.snapshot().seq };
    const digest = createHash("sha256").update(JSON.stringify(request)).digest("hex");
    return this.write(() => {
      const old = this.db
        .prepare("SELECT digest,receipt FROM m1_receipts WHERE action_id=?")
        .get(actionId);
      const state = this.snapshot();
      if (old)
        return old.digest === digest
          ? JSON.parse(String(old.receipt))
          : { ok: false, code: "CONFLICT", seq: state.seq };
      const life = this.life();
      const before = JSON.stringify(life);
      const effects: LifeEffect[] = [];
      const result = apply(state, life, effects);
      if (typeof result !== "string") reconcileReading(life);
      const receipt: StudyReceipt = {
        ok: typeof result !== "string",
        code: typeof result === "string" ? result : "OK",
        seq: state.seq,
      };
      if (typeof result !== "string" && (result || JSON.stringify(life) !== before)) {
        if (result) state.entities[state.entities.indexOf(result.before!)] = result.after;
        receipt.seq++;
        this.commit(state, {
          seq: receipt.seq,
          actionId,
          actor,
          tool,
          changes: result ? [result] : [],
          ...(result && JSON.stringify(life) === before ? {} : { life, effects }),
        });
      }
      this.db
        .prepare("INSERT INTO m1_receipts VALUES(?,?,?)")
        .run(actionId, digest, JSON.stringify(receipt));
      return receipt;
    });
  }

  // Host diagnostics only. Never forward the global event log to a character.
  events(afterSeq = 0): Fact[] {
    return this.db
      .prepare("SELECT fact FROM m1_events WHERE seq > ? ORDER BY seq")
      .all(afterSeq)
      .map((row) => JSON.parse(String(row.fact)));
  }
  // Reconstruct from committed deltas only, without invoking commands or resending anything.
  replay(): StudySnapshot {
    return this.replayAll().state;
  }
  replayAll(): { state: StudySnapshot; life: StudyLife } {
    let life = initialLife(this.origin);
    const state = initial(this.origin);
    for (const entity of state.entities) if (entity.kind === "device") entity.on ??= false;
    const entities = index(state);
    for (const fact of this.events()) {
      if (fact.seq !== state.seq + 1) throw new Error("Study event gap");
      for (const { before, after } of fact.changes) {
        if (!isDeepStrictEqual(entities.get(after.id) ?? null, before))
          throw new Error("Study event precondition failed");
        entities.set(after.id, after);
      }
      if (fact.life) {
        if (fact.life.minute < life.minute) throw Error("Non-monotonic study time");
        life = fact.life;
        life.social ??= newSocial();
      }
      state.seq = fact.seq;
    }
    state.entities = [...entities.values()];
    validate(state, this.origin);
    checkLife(life, state);
    return { state, life };
  }
  // Idempotent, synchronous projection only. A throw leaves the cursor unchanged.
  drain(consumer: string, apply: (snapshot: StudySnapshot) => void): void {
    this.write(() => {
      const state = this.snapshot();
      const cursor = this.db.prepare("SELECT seq FROM m1_cursors WHERE consumer=?").get(consumer);
      if (cursor && Number(cursor.seq) >= state.seq) return;
      const seq = state.seq;
      const result: unknown = apply(state);
      if (result instanceof Promise) throw new Error("Study projection must be synchronous");
      this.db
        .prepare(
          "INSERT INTO m1_cursors VALUES(?,?) ON CONFLICT(consumer) DO UPDATE SET seq=excluded.seq",
        )
        .run(consumer, seq);
    });
  }
}

/**
 * The character-facing view is derived only from one authorized local observation.
 * Do not consult events, previous observations, inventory of peers or reported claims.
 * A closed container gives no evidence for or against the presence of an item.
 */
export function perceive(world: StudyWorld, actor: StudyActor) {
  const observed = world.observe(actor);
  const byId = index(observed);
  const parents = new Set(observed.entities.map((e) => e.parentId));
  const facts: string[] = [];
  const visible = observed.entities.map((e) => {
    // A doorway is visible from either side, but its opposite room may not be.
    const parent = e.parentId === null ? undefined : byId.get(e.parentId);
    const place = parent?.id === actor ? "我手里" : parent?.name;
    if (e.id === actor && place) facts.push("我在" + place + "。");
    else if (e.kind !== "room" && place) facts.push(e.name + "在" + place + "。");
    if (e.kind === "container" || e.kind === "door") {
      if (e.open && e.kind === "container" && !parents.has(e.id)) {
        facts.push(e.name + "已打开，里面是空的。");
      } else {
        facts.push(e.name + (e.locked ? "已上锁。" : e.open ? "已打开。" : "已关闭。"));
      }
    }
    return {
      id: e.id,
      name: e.name,
      parentId: parent?.id ?? null,
      ...(typeof e.open === "boolean" ? { open: e.open } : {}),
      ...(typeof e.locked === "boolean" ? { locked: e.locked } : {}),
    };
  });
  if (byId.has("study")) {
    const social = world.social();
    if (social.disabledUntil) facts.push("八音盒检修中。");
    else if (social.music)
      facts.push(social.music.volume === "loud" ? "八音盒正在大声播放。" : "八音盒正在轻声播放。");
    else facts.push("书房有八音盒，可以播放。");
  }
  return { seq: observed.seq, visible, facts };
}

// M4 social events share the world transaction and clock.
type Invitation = {
  id: string;
  version: number;
  from: StudyActor;
  to: StudyActor;
  status: "pending" | "accepted" | "declined" | "expired" | "ended";
  notBefore: number;
  expires: number;
};
type Entry = { seq: number; minute: number; text: string; seenBy: StudyActor[] };
export interface StudySocial {
  invite: Invitation | null;
  music: null | {
    volume: "loud" | "low";
    started: number;
    until: number;
    joint: boolean;
    location: "study";
    actor: StudyActor;
  };
  disabledUntil: number;
  lastMaintenance: number | null;
  log: Entry[];
  encounters: Record<string, { peer: StudyActor; minutes: number; eventSeq: number }[]>;
}
export function newSocial(roster: Member[] = defaults): StudySocial {
  return {
    invite: null,
    music: null,
    disabledUntil: 0,
    lastMaintenance: null,
    log: [],
    encounters: Object.fromEntries(roster.map(({ id }) => [id, []])),
  };
}
function listening(social: StudySocial, actor: StudyActor) {
  return social.music?.joint && (social.invite?.from === actor || social.invite?.to === actor);
}
const present = (s: StudySnapshot) =>
  s.entities
    .filter((e) => e.kind === "actor" && e.parentId === "study")
    .map((e) => e.id as StudyActor);
function note(
  s: StudySnapshot,
  l: StudyLife,
  text: string,
  seenBy = present(s).filter((id) => l.actors[id].activity?.kind !== "sleep"),
) {
  l.social.log.push({ seq: s.seq + 1, minute: l.minute, text, seenBy });
  if (l.social.log.length > 40) l.social.log.shift();
}
export function endTrack(s: StudySnapshot, l: StudyLife, why: string) {
  const soc = l.social,
    m = soc.music;
  if (!m) return;
  const minutes = l.minute - m.started;
  if (m.joint) {
    soc.invite!.status = "ended";
    const { from, to } = soc.invite!;
    for (const id of [from, to]) {
      const rows = soc.encounters[id];
      rows.push({ peer: id === from ? to : from, minutes, eventSeq: s.seq + 1 });
      if (rows.length > 32) rows.shift();
    }
  }
  note(s, l, why + "，" + (m.joint ? "两人一起听了" : "八音盒播放了") + minutes + " 分钟。");
  soc.music = null;
}

export function processDeadlines(s: StudySnapshot, l: StudyLife) {
  const soc = l.social;
  if (soc.music?.until === l.minute) endTrack(s, l, "曲子结束");
  if (soc.invite?.status === "pending" && soc.invite.expires === l.minute) {
    soc.invite.status = "expired";
    note(s, l, "听曲邀请已过期。");
  }
  if (soc.disabledUntil && soc.disabledUntil === l.minute) {
    soc.disabledUntil = 0;
    note(s, l, "检修结束，八音盒恢复可用。");
  }
}

export function socialCommand(
  s: StudySnapshot,
  l: StudyLife,
  a: StudyCommand,
): "STALE" | "INVALID" | "BUSY" | "NOT_AVAILABLE" | "BLOCKED" | undefined {
  const { actor, tool, to, target } = a;
  const soc = l.social,
    inv = soc.invite,
    now = l.minute;
  const people = index(s);
  const neighbors = present(s);
  const audio = () => ({
    volume: "loud" as const,
    started: now,
    until: now + 15,
    joint: tool === "accept",
    location: "study" as const,
    actor,
  });
  if (!neighbors.includes(actor)) return "NOT_AVAILABLE";
  const who = people.get(actor)!.name;
  if (l.actors[actor].activity?.kind === "sleep") return "BUSY";
  if (["accept", "decline", "reschedule"].includes(tool)) {
    if (
      !inv ||
      inv.status !== "pending" ||
      inv.id !== target ||
      to !== String(inv.version) ||
      now >= inv.expires
    )
      return "STALE";
    if (inv.to !== actor) return "BLOCKED";
    if (tool === "decline") {
      inv.status = "declined";
      note(s, l, who + "婉拒了听曲邀请。");
    } else if (tool === "reschedule") {
      if (!neighbors.includes(inv.from) || l.actors[inv.from].activity?.kind === "sleep")
        return "NOT_AVAILABLE";
      inv.version++;
      [inv.from, inv.to] = [inv.to, inv.from];
      inv.notBefore = now + 30;
      inv.expires = now + 90;
      note(s, l, who + "提议改到 30 分钟后听曲，请" + people.get(inv.to)!.name + "重新确认。");
    } else {
      if (now < inv.notBefore || soc.disabledUntil || !neighbors.includes(inv.from))
        return "BLOCKED";
      if (soc.music || [inv.from, inv.to].some((id) => l.actors[id].activity)) return "BUSY";
      inv.status = "accepted";
      soc.music = audio();
      note(s, l, who + "接受了" + people.get(inv.from)!.name + "的邀请，两人开始听曲。");
    }
    return;
  }
  if (target !== "music" || (tool !== "invite" && to !== undefined)) return "INVALID";
  if (tool === "invite") {
    // Preserve the implicit recipient of the original two-person study.
    const recipient =
      to === undefined && Object.keys(l.actors).length === 2
        ? neighbors.find((id) => id !== actor)
        : neighbors.find((id) => id === to && id !== actor);
    if (!recipient || l.actors[recipient].activity?.kind === "sleep") return "NOT_AVAILABLE";
    if (soc.music || soc.invite?.status === "pending" || l.actors[actor].activity) return "BUSY";
    if (soc.disabledUntil) return "BLOCKED";
    soc.invite = {
      id: "invite-" + (s.seq + 1),
      version: 1,
      from: actor,
      to: recipient,
      status: "pending",
      notBefore: now,
      expires: now + 60,
    };
    note(s, l, who + "邀请" + people.get(recipient)!.name + "一起听曲，等待答复。");
  } else if (tool === "play") {
    if (soc.disabledUntil) return "BLOCKED";
    if (soc.music || l.actors[actor].activity) return "BUSY";
    soc.music = audio();
    note(s, l, who + "在书房播放八音盒，音量较大。");
  } else if (tool === "lower") {
    if (!soc.music || soc.music.volume === "low") return "NOT_AVAILABLE";
    soc.music.volume = "low";
    note(s, l, who + "调低了八音盒音量。");
  } else if (tool === "stop") {
    if (!soc.music) return "NOT_AVAILABLE";
    endTrack(s, l, who + "关掉八音盒");
  } else return "INVALID";
  return;
}

export function maintenance(s: StudySnapshot, l: StudyLife) {
  const soc = l.social;
  if (
    soc.lastMaintenance !== null &&
    (Math.floor(l.minute / 1440) === Math.floor(soc.lastMaintenance / 1440) ||
      l.minute - soc.lastMaintenance < 60)
  )
    return "BLOCKED" as const;
  endTrack(s, l, "八音盒开始检修");
  soc.lastMaintenance = l.minute;
  soc.disabledUntil = l.minute + 30;
  note(s, l, "八音盒检修，暂停使用 30 分钟。");
  return;
}
