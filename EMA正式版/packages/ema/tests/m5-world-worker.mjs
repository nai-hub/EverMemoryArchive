import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { StudyWorld } from "../src/m1/index.ts";

const [file, mode] = process.argv.slice(2);
const w = new StudyWorld(file);
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const midnight = (day) => w.advanceTo(day * 1440, "midnight/" + day);
const resumed = mode.startsWith("resume-");
const interrupted = mode === "before" || mode === "after";
if (resumed) {
  const committed = mode === "resume-after";
  assert.equal(w.life().minute, 15 * 1440 - (committed ? 0 : 15));
  assert.equal(w.social().encounters.yun.length, committed ? 15 : 14);
  assert.equal(w.social().invite.status, committed ? "ended" : "accepted");
  assert.equal(w.life().teaLeaves, committed ? 1 : 0);
  assert.deepEqual(w.replayAll(), { state: w.snapshot(), life: w.life() });
  const seq = w.snapshot().seq;
  const receipt = midnight(15);
  assert.deepEqual(receipt, { ok: true, code: "OK", seq: seq + (committed ? 0 : 1) });
  assert.deepEqual(midnight(15), receipt);
  assert.deepEqual(w.advanceTo(15 * 1440, "reconcile/15"), receipt);
}

function simulate(day) {
  const base = (day - 1) * 1440;
  let step = 0;
  const key = () => day + "/" + ++step;
  const send = (actor, tool, target, to, code = "OK") => {
    const action = { actor, tool, target, to, actionId: key(), expected: w.snapshot().seq };
    const receipt = w.submit(action);
    assert.equal(receipt.code, code, JSON.stringify({ action, receipt }));
    assert.deepEqual(w.submit(action), receipt);
  };
  const at = (t) => assert.ok(w.advanceTo(base + t, key()).ok);
  const actors = ["yun", "lu"];
  for (const actor of actors) send(actor, "start", "sleep");
  at(480);
  for (const actor of actors) {
    assert.equal(w.life().actors[actor].fatigue, 0);
    send(actor, "start", "eat");
  }
  at(495);
  assert.equal(w.life().meals, 0);
  for (const actor of actors) assert.equal(w.life().actors[actor].hunger, day === 1 ? 36 : 45);
  const reader = day % 2 ? "yun" : "lu";
  const peer = reader === "yun" ? "lu" : "yun";
  send(reader, "take", "book");
  send(reader, "start", "read");
  at(505);
  send(peer, "play", "music");
  at(510);
  const paused = w.life().actors[reader].activity;
  assert.equal(paused.progress, 10);
  assert.equal(paused.reason, "noise");
  send(peer, "lower", "music");
  assert.equal(w.finish(reader, paused.id, 1, base + 525, key()).code, "STALE");
  at(530);
  assert.equal(w.life().actors[reader].activity, null);
  send(reader, "put", "book", "desk");
  send(peer, "start", "tea");
  send(reader, "start", "tea", undefined, "BUSY");
  at(535);
  assert.equal(w.life().brewed, day);
  assert.equal(w.life().cups, 1);
  assert.equal(w.life().teaLeaves, 0);

  send(peer, "move", "hall");
  const maintenance = { kind: "disable", source: "maintenance", duration: 30, target: "music" };
  const args = [maintenance, key(), w.snapshot().seq, base + 535];
  const response = w.propose(...args);
  assert.ok(response.ok);
  assert.deepEqual(w.propose(...args), response);
  assert.deepEqual(w.social().log.at(-1).seenBy, [reader]);
  send(reader, "play", "music", undefined, "BLOCKED");
  at(565);
  assert.equal(w.social().disabledUntil, 0);
  assert.deepEqual(w.social().log.at(-1).seenBy, [reader]);
  send(peer, "move", "study");

  at(1395);
  send(reader, "invite", "music");
  const { id } = w.social().invite;
  send(peer, "reschedule", id, "1");
  at(1425);
  send(peer, "accept", id, "1", "STALE");
  send(reader, "accept", id, "2");
  assert.equal(w.social().music.until, day * 1440);
  if (interrupted && day === 15) {
    // This child exits inside the actual SQLite transaction. No caller receives a receipt.
    const exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function (sql) {
      if (sql === "COMMIT") {
        if (mode === "after") exec.call(this, sql);
        process.exit(45);
      }
      return exec.call(this, sql);
    };
  }
  const receipt = midnight(day);
  assert.ok(receipt.ok);
  assert.deepEqual(midnight(day), receipt);
}

let previousSeq = 0;
for (let day = resumed ? 15 : 1; day <= 31; day++) {
  if (!resumed || day !== 15) simulate(day);
  const life = w.life(),
    state = w.snapshot();
  assert.equal(life.minute, day * 1440);
  assert.deepEqual([life.meals, life.cups, life.teaLeaves, life.brewed], [2, 1, 1, day]);
  assert.equal(state.entities.find((e) => e.id === "book").parentId, "desk");
  assert.equal(life.social.invite.status, "ended");
  assert.deepEqual(life.social.log.at(-1).seenBy, ["yun", "lu"]);
  assert.ok(life.social.log.length <= 40);
  for (const actor of ["yun", "lu"]) {
    assert.deepEqual(life.actors[actor], {
      hunger: 100,
      fatigue: 80,
      activity: null,
      chapters: actor === "yun" ? Math.ceil(day / 2) : Math.floor(day / 2),
    });
    const rows = life.social.encounters[actor];
    assert.equal(rows.length, day);
    assert.deepEqual(rows.at(-1), {
      peer: actor === "yun" ? "lu" : "yun",
      minutes: 15,
      eventSeq: state.seq,
    });
  }
  const events = w
    .events(previousSeq)
    .filter((e) => e.actionId.startsWith(day + "/") || e.actionId === "midnight/" + day);
  previousSeq = state.seq;
  assert.deepEqual(events.at(-1).effects, [{ type: "midnight", minute: day * 1440, day }]);
  const completed = events.flatMap((e) => e.effects ?? []).filter((e) => e.type === "completed");
  assert.deepEqual(
    completed.map((e) => e.kind),
    ["sleep", "sleep", "eat", "eat", "read", "tea"],
  );
  console.log(JSON.stringify({ day, digest: hash([state, life, events]) }));
}
const state = w.snapshot(),
  life = w.life();
assert.deepEqual(w.replayAll(), { state, life });
const events = w.events();
const effects = events.flatMap((e) => e.effects ?? []);
const log = events.flatMap((e) => e.life?.social.log.filter((row) => row.seq === e.seq) ?? []);
const totals = Object.fromEntries(
  ["sleep", "eat", "read", "tea"].map((kind) => [
    kind,
    effects.filter((e) => e.kind === kind).length,
  ]),
);
assert.equal(new Set(events.map((e) => e.actionId)).size, events.length);
console.log(
  JSON.stringify({
    minutes: life.minute,
    events: events.length,
    midnights: effects.filter((e) => e.type === "midnight").length,
    completed: totals,
    chapters: [life.actors.yun.chapters, life.actors.lu.chapters],
    brewed: life.brewed,
    jointMinutes: life.social.encounters.yun.reduce((sum, e) => sum + e.minutes, 0),
    singleWitness: log.filter((row) => row.seenBy.length === 1).length,
    bothWitnesses: log.filter((row) => row.seenBy.length === 2).length,
    retained: life.social.log.length,
    eventsSha256: hash(events),
  }),
);
w.close();
