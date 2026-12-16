// One fresh process and one new synthetic database per drill; no services or adapters.
import assert from "node:assert/strict";
import fs from "node:fs";
import { fork } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import net from "node:net";
import { syncBuiltinESMExports } from "node:module";
import {
  checkRoots,
  privatePath,
  load,
  selectedGroups,
  scale,
  zero,
  fileHash,
  digest,
} from "./s5-acceptance-common.mjs";
process.umask(0o077);
const roots = checkRoots(process.env),
  manifest = load(roots.EMA_S5_EVIDENCE_ROOT + "/manifest.json");
for (const k of Object.keys(manifest.roots)) assert.equal(roots[k], manifest.roots[k]);
const name = process.argv[2];
assert(selectedGroups(manifest.selected).includes(name));
const dir = privatePath(roots.EMA_WORLD_DATA_DIR + "/" + name, true),
  path = dir + "/world-kernel.sqlite";
const report = {
  name,
  runId: manifest.runId,
  pid: process.pid,
  branches: [],
  snapshots: [],
  attempts: { ...zero, retries: 0 },
  blockedNetwork: 0,
};
const deny = () => {
  report.blockedNetwork++;
  throw Error("G1: network prohibited");
};
net.Socket.prototype.connect = deny;
globalThis.fetch = deny;
syncBuiltinESMExports();
let clock = Date.parse(manifest.environment.clock),
  seed = manifest.environment.seed;
Date.now = () => clock;
Math.random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
const { EmaBetaWorldKernelStore: Store } = await import("../packages/ema/dist/kernel/world-kernel.js");
const { validateOutboundRealityClaims: guard, matchCommitmentRequiredEffects: match } =
  await import("../packages/ema/dist/kernel/s5-claims.js");
const { equal: eq, deepEqual: same } = assert;
const book = "item:short-story-book",
  old = "obj:short-story-book",
  desk = "slot:study-desk:surface",
  box = "container:test-box",
  A = "alpha",
  B = "bravo",
  day = "2026-12-15";
const branch = (label, data = true) => report.branches.push({ label, data });
let k,
  db,
  seq = 0;
function open(file = path) {
  k = new Store(file);
  db = k.db;
  const pragma = (x) => Object.values(db.prepare(`PRAGMA ${x}`).get())[0];
  report.pragmas = [pragma("journal_mode"), pragma("busy_timeout"), pragma("wal_autocheckpoint")];
  same(report.pragmas, ["wal", 5000, 1000]);
}
function snap(label) {
  const dst = dir + "/" + label + ".sqlite";
  assert(!fs.existsSync(dst));
  db.prepare("VACUUM INTO ?").run(dst);
  report.snapshots.push(label);
}
function restart() {
  k.close();
  open();
}
const intent = (personaId, actionId, fields = {}) => {
  const p = k.ensurePresence(personaId);
  return {
    personaId,
    actionId,
    idempotencyKey: `s5:${name}:${++seq}`,
    expectedFactToken: p.factToken,
    expectedGeneration: p.runtimeGeneration,
    ...fields,
  };
};
function item(actor, kind, fields = {}) {
  const p = k.getItemProjection(book),
    c = fields.targetContainerId || fields.targetSlotId || p.containerId;
  return intent(actor, `${kind}:${book}`, {
    targetItemId: book,
    expectedItemRevision: p.revision,
    expectedPlacementRevision: p.placementRevision,
    ...(c ? { expectedContainerRevision: k.getContainer(c).revision } : {}),
    ...fields,
  });
}
function commit(i) {
  const r = k.submitIntent(i);
  assert(r.accepted && !r.replayed && r.authorityDelta === 1, `${i.actionId}: ${r.reasonCode}`);
  return r;
}
function reject(i, reason) {
  const r = k.submitIntent(i);
  same([r.accepted, r.authorityDelta, r.reasonCode], [false, 0, reason]);
  branch(reason);
}
const move = (actor, targetLocationId) =>
  commit(intent(actor, "move:" + targetLocationId, { targetLocationId }));
function migrate() {
  eq(process.env.S5_MIGRATION_APPLY_ENABLED, "true");
  const m = k.migrateLegacyShortStoryBook({ dryRun: false });
  eq(m.status, "migrated");
  return m;
}
function prepare(...actors) {
  migrate();
  k.setKillSwitch("s5_item_writes", false);
  k.setKillSwitch("s5_reality_projection", false);
  for (const actor of actors) move(actor, "study-desk");
}
function budget(naturalKey, personaId) {
  assert(k.tryConsumeTaskBudget({ naturalKey, personaId, taskType: "recovery", delta: {} }).allowed);
}
function migration() {
  move(A, "study-desk");
  commit(intent(A, "interact:" + old, { targetObjectId: old, note: "纸质书签，第三章" }));
  budget("restore", A);
  snap("before");
  function state() {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return [fileHash(path), db.prepare("SELECT total_changes() AS n").get().n];
  }
  const start = state();
  let preview;
  for (let i = 1; i <= 2; i++) {
    const p = k.migrateLegacyShortStoryBook();
    same(
      [p.status, p.writesExecuted, p.diff.legacyObjectId, p.diff.targetItemId],
      ["would_migrate", 0, old, book],
    );
    same(state(), start);
    if (preview) same(p.diff, preview.diff);
    preview = p;
    branch("dry" + i, { hash: start[0], writes: p.writesExecuted, diff: p.diff });
  }
  const applied = migrate();
  same(applied.diff, preview.diff);
  snap("applied");
  branch("apply", applied.effectKey);
  for (let i = 1; i <= 2; i++) {
    const r = k.migrateLegacyShortStoryBook({ dryRun: false });
    same([r.status, r.writesExecuted], ["already_migrated", 0]);
    snap("repeat" + i);
  }
  reject(intent(A, "interact:" + old, { targetObjectId: old }), "LEGACY_OBJECT_MIGRATED_USE_ITEM_PRIMITIVE");
  k.setKillSwitch("s5_item_writes", false);
  commit(item(A, "take"));
  move(A, "home-living-room");
  commit(item(A, "place", { targetSlotId: "slot:home-living-room:surface" }));
  snap("moved");
  for (let i = 1; i <= 3; i++) {
    restart();
    eq(k.getItemProjection(book).placeId, "home-living-room");
    snap("restart" + i);
  }
  const empty = dir + "/restore";
  fs.mkdirSync(empty, { mode: 0o700 });
  same(fs.readdirSync(empty), []);
  const dst = empty + "/world-kernel.sqlite";
  fs.copyFileSync(dir + "/restart3.sqlite", dst, fs.constants.COPYFILE_EXCL);
  eq(fileHash(dst), fileHash(dir + "/restart3.sqlite"));
  k.close();
  open(dst);
  eq(k.getItemProjection(book).placeId, "home-living-room");
  snap("restored");
  branch("restore", fileHash(dir + "/restart3.sqlite"));
}
function quarantine() {
  const reason = {
    missing: "INVALID_OR_MISSING_PLACE",
    private: "AMBIGUOUS_PRIVATE_OWNERSHIP",
    conflict: "TARGET_ITEM_CONFLICT",
  }[name];
  if (name === "missing") db.prepare("UPDATE world_objects SET place_id='' WHERE object_id=?").run(old);
  if (name === "private")
    db.exec(
      "UPDATE world_places SET is_private=1,owner_persona_id=NULL,name='同名私宅' WHERE place_id IN ('study-desk','balcony')",
    );
  if (name === "conflict") {
    k.upsertItemDefinition({ typeId: "def:other", displayName: "other", category: "other" });
    k.upsertWorldItem({
      itemId: book,
      definitionRef: "def:other",
      placementType: "place_surface",
      placeId: "kitchen",
    });
  }
  snap("before");
  const dry = k.migrateLegacyShortStoryBook();
  same([dry.writesExecuted, dry.reasonCode], [0, reason]);
  snap("dry");
  const r = k.migrateLegacyShortStoryBook({ dryRun: false });
  same([r.status, r.reasonCode], ["quarantined", reason]);
  snap("quarantined");
  restart();
  eq(k.migrateLegacyShortStoryBook({ dryRun: false }).status, "already_quarantined");
  branch("quarantine", reason);
}
async function contend(label, inputs) {
  const children = inputs.map(() =>
    fork(import.meta.filename, [name, "contender"], {
      execArgv: process.execArgv.filter((x) => x !== "--allow-child-process"),
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    }),
  );
  const exits = children.map((c) => once(c, "exit"));
  try {
    const ready = await Promise.all(children.map((c) => once(c, "message")));
    assert(ready.every(([r]) => r === "ready"));
    const messages = children.map((c) => once(c, "message"));
    children.forEach((c, i) => c.send(inputs[i]));
    const rows = (await Promise.all(messages)).map(([r]) => r);
    for (const [code] of await Promise.all(exits)) eq(code, 0);
    branch(label, rows);
    return rows;
  } finally {
    for (const c of children) if (c.connected) c.disconnect();
  }
}
async function contender() {
  assert(process.send && ["race", "epoch"].includes(name));
  privatePath(path);
  open();
  const incoming = once(process, "message");
  process.send("ready");
  const [i] = await incoming;
  let result;
  try {
    const r = k.submitIntent(i);
    result = {
      accepted: r.accepted,
      delta: r.authorityDelta,
      reason: r.reasonCode,
      receipt: r.receiptId,
      event: r.event?.eventId,
    };
  } catch (e) {
    if (!e.message.includes("fixture_write_failure")) throw e;
    result = { fault: "fixture_write_failure" };
  }
  k.close();
  process.send({ ...result, pid: process.pid, actor: i.personaId, network: report.blockedNetwork });
  process.disconnect();
}
async function race() {
  prepare(A, B);
  k.upsertContainer({
    containerId: box,
    placeId: "study-desk",
    label: "box",
    containerKind: "container_object",
    capacity: 1,
    acceptedTypes: ["book"],
    isOpen: true,
  });
  const take = [A, B].map((actor) => item(actor, "take"));
  snap("before");
  if (name === "epoch") {
    db.exec(
      "UPDATE actor_presence SET authority_epoch=authority_epoch+1,runtime_generation=runtime_generation+1",
    );
    snap("advanced");
    const stale = await contend("stale", take);
    assert(stale.every((r) => r.reason === "STALE_GENERATION" && r.delta === 0));
    return;
  }
  async function winner(label, inputs) {
    const rows = await contend(label, inputs);
    const idx = rows.findIndex((x) => x.accepted);
    assert(idx >= 0);
    eq(rows[1 - idx].delta, 0);
    eq(rows[idx].delta, 1);
    const replay = k.submitIntent(inputs[idx]);
    assert(replay.replayed && replay.receiptId === rows[idx].receipt);
    return rows[idx].actor;
  }
  const actor = await winner("take", take);
  snap("held");
  const places = [
    item(actor, "place", { targetSlotId: desk }),
    item(actor, "place", { targetContainerId: box }),
  ];
  db.exec(
    "CREATE TRIGGER inject BEFORE INSERT ON commit_receipts BEGIN SELECT RAISE(ABORT,'fixture_write_failure'); END",
  );
  const failed = await contend("rollback", places);
  assert(failed.every((r) => r.fault));
  snap("rollback");
  db.exec("DROP TRIGGER inject");
  report.attempts.retries = 2;
  await winner("place", places);
}
function observer() {
  prepare(A, B);
  const config = {
    containerId: box,
    placeId: "study-desk",
    label: "box",
    containerKind: "container_object",
    capacity: 1,
    acceptedTypes: ["book"],
    isOpen: true,
  };
  k.upsertContainer(config);
  const visible = (actor) => k.listAuthorizedItems(actor).map((i) => i.itemId);
  snap("before");
  const views = [visible(A), visible(B)];
  same(views, [[book], [book]]);
  branch("shared", views);
  const observe = () =>
    commit(intent(B, "observe:" + box, { expectedContainerRevision: k.getContainer(box).revision }));
  eq(k.getItemObservation(B, box).status, "unknown");
  observe();
  eq(k.getItemObservation(B, box).snapshot.isEmpty, true);
  snap("empty");
  commit(item(A, "take"));
  commit(item(A, "place", { targetContainerId: box }));
  eq(k.getItemObservation(B, box).status, "stale");
  same(visible(B), []);
  snap("stale");
  observe();
  same(visible(B), [book]);
  same(visible(A), []);
  snap("observed");
  k.upsertContainer({ ...config, accessPolicy: "owner_only", ownerPersonaId: A });
  same(visible(B), []);
  eq(k.getItemObservation(B, box).status, "unknown");
  reject(item(B, "take"), "FORBIDDEN_CONTAINER_ACCESS");
  const prior = k.listKnowledge(B);
  k.upsertKnowledge(A, "private-topic", "fixture", "observed");
  same(k.listKnowledge(B), prior);
  branch("revoked");
}
function ttl() {
  prepare(A, B);
  snap("before");
  const first = commit(item(A, "reserve", { activityId: "a1", reservationTtlMs: 30000 })).reservation;
  eq(first.expiresAt, clock + 30000);
  restart();
  clock += 29999;
  reject(item(B, "take"), "ITEM_ALREADY_RESERVED");
  clock++;
  reject(item(A, "take", { activityId: "a1", reservationId: first.reservationId }), "RESERVATION_EXPIRED");
  const second = commit(item(B, "reserve", { activityId: "b1", reservationTtlMs: 120000 })).reservation;
  eq(second.expiresAt, clock + 120000);
  const reservationId = second.reservationId;
  commit(intent(B, "release:" + reservationId, { activityId: "b1", reservationId }));
  reject(item(B, "take", { activityId: "b1", reservationId }), "RESERVATION_FENCE_MISMATCH");
  commit(item(A, "take"));
  for (const [options, code] of [
    [{ capacity: 0 }, "CONTAINER_FULL"],
    [{ acceptedTypes: ["food"] }, "INVALID_CONTAINER_TYPE"],
  ]) {
    k.upsertContainer({
      containerId: box,
      placeId: "study-desk",
      label: "box",
      containerKind: "container_object",
      capacity: 1,
      acceptedTypes: ["book"],
      isOpen: true,
      ...options,
    });
    reject(item(A, "place", { targetContainerId: box }), code);
  }
}
function journey() {
  prepare();
  k.setKillSwitch("s5_commitment_admission", false);
  k.ensurePresence(A);
  k.ensurePresence(B);
  snap("before");
  const j = k.bookJourneys;
  const refuse = j.propose(A, "decline", "keep").proposalId;
  eq(j.advance(A, refuse, 0, k.ensurePresence(A).factToken).status, "pending");
  for (const decision of ["later", "decline"]) {
    k.respondProposal({ personaId: A, proposalId: refuse, decision });
    eq(
      j.advance(A, refuse, 0, k.ensurePresence(A).factToken).status,
      decision === "later" ? "rescheduled" : "rejected",
    );
  }
  snap("declined");
  const proposalId = j.propose(A, "read", "place").proposalId;
  k.respondProposal({ personaId: A, proposalId, decision: "accept" });
  const advance = (step) => k.bookJourneys.advance(A, proposalId, step, k.ensurePresence(A).factToken);
  eq(advance(0).step, 1);
  eq(advance(1).step, 2);
  const links = db.prepare("SELECT connections_json FROM world_places WHERE place_id='study-desk'").get();
  const modify = db.prepare("UPDATE world_places SET connections_json=? WHERE place_id='study-desk'");
  modify.run("[]");
  const partial = advance(2);
  same([partial.step, partial.status, partial.blockedBy], [2, "partial", "UNREACHABLE_LOCATION"]);
  snap("partial");
  modify.run(links.connections_json);
  restart();
  const paused = k.bookJourneys.get(A, proposalId);
  same(advance(paused.step), paused);
  const fact = k.ensurePresence(A).factToken;
  eq(k.bookJourneys.resolvePause(A, paused, fact, "resume"), true);
  eq(k.bookJourneys.resolvePause(A, paused, fact, "resume"), false);
  let state = k.bookJourneys.get(A, proposalId);
  eq(state.step, paused.step + 1);
  for (let i = 0; i < 10 && state.status !== "completed"; i++) state = advance(state.step);
  eq(state.status, "completed");
  same(JSON.stringify(advance(state.step)), JSON.stringify(state));
  snap("completed");
  branch("journey", { proposalId, steps: state.step });
  clock += 86400000;
  commit(item(A, "take"));
  for (let i = 0; i < 26; i++) {
    clock++;
    move(A, i % 2 ? "balcony" : "home-living-room");
  }
  const ctx = k.buildContextManifestXml(A);
  branch("nextDay", { context: digest(ctx), noise: 26 });
  assert(ctx.includes("昨天在"));
  assert(!k.buildContextManifestXml(B).includes("<YesterdayReading>"));
  eq(k.getItemProjection(book).holderPersonaId, A);
}
function movement() {
  prepare();
  k.ensurePresence(A);
  snap("before");
  move(A, "balcony");
  eq(k.ensurePresence(A).currentLocationId, "balcony");
  branch("adjacent");
  move(A, "home-living-room");
  assert(!k.submitIntent(intent(A, "action:read_book")).accepted);
  eq(k.getItemProjection(book).placeId, "study-desk");
  move(A, "study-desk");
  commit(intent(A, "action:sleep"));
  reject(intent(A, "move:balcony", { targetLocationId: "balcony" }), "ACTOR_SLEEPING_LOCKED");
  k.setActorEnabled(B, false);
  reject(intent(B, "move:balcony", { targetLocationId: "balcony" }), "ACTOR_DISABLED_FAIL_CLOSED");
}
function claims() {
  k.ensurePresence(A);
  snap("before");
  const mode = "casual_chat";
  for (const [text, allowed] of [
    ["我想吃三文鱼。", true],
    ["我还没买到三文鱼。", true],
    ["我买到了三文鱼。", false],
    ["（已经买到啦）", false],
  ]) {
    const result = guard({ mode, text });
    eq(result.ok, allowed);
    branch("draft", { input: digest(text), allowed: result.ok });
  }
  const split = guard({ mode: "proactive", bubbles: ["三文鱼已经买", "到了！"] });
  eq(split.ok, false);
  branch("split", split.reasonCode);
  const spec = {
    actorId: A,
    commitmentId: "salmon",
    targetDayDate: day,
    obligationKind: "acquire",
    requiredActionId: "acquire:item:salmon",
    targetItemId: "item:salmon",
    requiredEffects: [{ kind: "item_acquired", itemId: "item:salmon" }],
  };
  for (const primitive of ["rest", "no_action", "activity", "move", "interact"]) {
    const res = match(spec, [
      {
        actorId: A,
        actionId: "action:" + primitive,
        primitive,
        targetRef: "market",
        outcome: "committed",
        occurredAt: clock,
        note: "买到了",
      },
    ]);
    eq(res.matched, false);
    branch(primitive, res.reasonCode);
  }
}
function plan() {
  k.setKillSwitch("s5_commitment_admission", false);
  k.ensurePresence(A);
  snap("before");
  const raw = {
    placeId: "home-living-room",
    actionId: "action:read_book",
    scheduledMinute: 600,
    note: "阅读",
  };
  const first = k.appendOrRescheduleDailyPlanItem(A, day, raw).item;
  const old = k.submitDailyPlanStep(A, day, first);
  assert(old.accepted);
  snap("original");
  const second = k.appendOrRescheduleDailyPlanItem(A, day, {
    ...raw,
    itemId: first.itemId,
    scheduledMinute: 750,
  }).item;
  eq(second.revision, 2);
  eq(k.submitDailyPlanStep(A, day, first).reasonCode, "STALE_PLAN_REVISION");
  eq(k.markDailyPlanItemCompleted(A, day, first.itemId, old.factToken, 2).items[0].status, "pending");
  branch("fenced", first.itemId);
}
function source() {
  k.ensurePresence(A);
  k.ensurePresence(B);
  for (const [placeId, connections, ownerPersonaId] of [
    ["market", ["home-living-room"]],
    ["pier", ["market"]],
    ["hidden", ["home-living-room"], B],
    ["island", ["hidden"]],
  ])
    k.upsertPlace({
      placeId,
      name: "鲜鱼市场",
      description: "有货",
      connections,
      scope: ownerPersonaId ? "residence" : "town_public",
      ownerPersonaId,
    });
  const view = { actionId: "inspect_source", definitionRef: "def:fish" };
  const register = (placeId, extra = {}) =>
    k.sources.registerTrustedCapability({
      ...view,
      placeId,
      capabilityId: "fixture:" + placeId,
      sourceRef: "fixture:test",
      stockPolicy: "unknown",
      serviceStatus: "open",
      expectedRevision: 0,
      ...extra,
    });
  register("hidden", { allowedPersonaId: B, stockPolicy: "sold_out" });
  register("island");
  register("bookshop", { serviceStatus: "closed" });
  snap("before");
  const query = (placeId, reasonCode, canInspect = false) => {
    const r = k.sources.querySource({ ...view, personaId: A, placeId });
    same([r.reasonCode, r.canInspect], [reasonCode, canInspect]);
    if (reasonCode === "UNKNOWN_SOURCE") same(r, { reasonCode, canInspect });
    branch(placeId, r);
  };
  for (const p of ["market", "pier", "hidden", "missing"]) query(p, "UNKNOWN_SOURCE");
  query("island", "UNREACHABLE_LOCATION");
  query("bookshop", "CAPABILITY_CLOSED_OR_DISABLED");
  snap("denied");
  register("bookshop", { expectedRevision: 1 });
  query("bookshop", "UNINSPECTED_STOCK", true);
  register("bookshop", { stockPolicy: "sold_out", expectedRevision: 2 });
  query("bookshop", "UNINSPECTED_STOCK", true);
  db.prepare("UPDATE actor_presence SET current_location_id='bookshop' WHERE persona_id=?").run(A);
  snap("onsite");
  query("bookshop", "OBSERVED_SOLD_OUT");
}
function evolve() {
  const key = { personaId: A, proposalId: "proposal:coast" },
    req = {
      ...key,
      slotId: "slot:coast-exp-1",
      regionId: "coast",
      anchorPlaceId: "lighthouse-square",
      demand: "想吃鱼",
      reason: "海边",
      expectedFactToken: k.ensurePresence(A).factToken,
    };
  snap("before");
  eq(k.sources.proposeEvolution(req).reasonCode, "KILL_SWITCH_ACTIVE:s5_world_evolution");
  k.setKillSwitch("s5_world_evolution", false);
  const second = { ...req, proposalId: "reject" };
  assert(k.sources.proposeEvolution(second).accepted);
  assert(k.sources.reviewEvolution({ ...second, expectedRevision: 1, decision: "reject" }).accepted);
  assert(k.sources.proposeEvolution(req).accepted);
  assert(k.sources.reviewEvolution({ ...key, expectedRevision: 1, decision: "approve" }).accepted);
  snap("approved");
  const apply = { ...key, expectedRevision: 2 };
  const r = k.sources.commitEvolution(apply);
  assert(r.accepted && !r.replayed);
  snap("committed");
  restart();
  same(k.sources.commitEvolution(apply), { ...r, replayed: true });
  branch("commit", r.eventId);
}
function switches() {
  snap("before");
  const flags = k.getKillSwitches();
  branch("defaults", flags);
  for (const key of [
    "s5_commitment_admission",
    "s5_item_writes",
    "s5_reality_projection",
    "s5_world_evolution",
    "proactive_outbound",
    "world_evolution",
  ])
    k.setKillSwitch(key, true);
  assert(k.isOutboundClaimGuardEnforced());
  restart();
  branch("stopped", k.getKillSwitches());
}
function replay() {
  prepare(A, B);
  snap("before");
  const request = item(A, "take"),
    receipt = commit(request);
  budget("recover-A", A);
  budget("recover-B", B);
  const lease = k.tryAcquireExecution("unknown");
  assert(k.settleExecution(lease.tokenId, "delivery_unknown"));
  snap("committed");
  clock += 86400000;
  restart();
  eq(k.tryAcquireExecution("unknown").reasonCode, "QUARANTINED_DELIVERY_UNKNOWN");
  const r = k.submitIntent(request);
  assert(r.replayed && r.receiptId === receipt.receiptId);
  reject({ ...request, quantity: 7 }, "IDEMPOTENCY_PAYLOAD_CONFLICT");
  snap("replayed");
  k.setKillSwitch("s5_item_writes", true);
  reject(item(A, "place", { targetSlotId: desk }), "KILL_SWITCH_ACTIVE:s5_item_writes");
  eq(k.getItemProjection(book).holderPersonaId, A);
  branch("stoppedRead", receipt.receiptId);
}
function joint() {
  k.ensurePresence(A);
  k.ensurePresence(B);
  snap("before");
  for (const participants of [
    [A, B],
    [A, A],
    [A, "unknown"],
    [A, B, "hidden"],
  ])
    for (const w8Approved of [false, true]) {
      const r = k.requestMultiParticipantJointActivity({
        participantPersonaIds: participants,
        w8Approved,
        actionId: "read",
        providerCall: () => {
          report.attempts.text++;
          throw Error("unexpected provider");
        },
      });
      same([r.accepted, r.authorityDelta, r.providerCalls], [false, 0, 0]);
      branch("denied", { participants, w8Approved, code: r.reasonCode });
    }
}
function capacity() {
  const [actors, count] = scale[Number(name.at(-1)) - 1],
    roster = Array.from({ length: actors }, (_, i) => "actor-" + i);
  for (const actor of roster) k.ensurePresence(actor);
  const jobs = Array.from({ length: count }, (_, i) => [roster[i % actors], `backlog:${i % actors}:${i}`]);
  const metrics = (report.metrics = {
    actors,
    count,
    walBytes: 0,
    busy: 0,
    duplicates: 0,
    samples: [],
    locks: [],
    batches: [],
    coldOpens: 0,
  });
  const choices = k.computeDecisionOpportunity(roster[0]).allowedTransitions;
  metrics.opportunity = choices.map((t) => t.actionId);
  const sample = () => {
    const wal = path + "-wal";
    if (fs.existsSync(wal)) metrics.walBytes = Math.max(metrics.walBytes, fs.statSync(wal).size);
    assert(metrics.walBytes < 64 * 1024 ** 2);
  };
  // Bound the admitted window, not the offered workload. Keep a durable input queue in a separate synthetic database.
  const queue = new DatabaseSync(dir + "/queue.sqlite");
  queue.exec(
    "CREATE TABLE jobs(id INTEGER PRIMARY KEY,actor TEXT,key TEXT UNIQUE,done INTEGER DEFAULT 0);BEGIN",
  );
  const add = queue.prepare("INSERT INTO jobs(actor,key) VALUES(?,?)");
  for (const job of jobs) add.run(...job);
  queue.exec("COMMIT");
  const next = queue.prepare("SELECT * FROM jobs WHERE done=0 ORDER BY id LIMIT 20"),
    done = queue.prepare("UPDATE jobs SET done=1 WHERE id=?");
  snap("before");
  sample();
  const measure = () => {
    const exec = db.exec.bind(db);
    let start;
    db.exec = (sql) => {
      const res = exec(sql);
      if (sql.startsWith("BEGIN IMMEDIATE")) start = performance.now();
      if (sql.startsWith("COMMIT")) metrics.locks.push(performance.now() - start);
      return res;
    };
  };
  let completed = 0;
  try {
    while (completed < count) {
      const batch = next.all();
      assert(batch.length > 0);
      metrics.batches.push(batch.length);
      for (const { actor, key, id } of batch) {
        clock =
          Date.parse(manifest.environment.clock) +
          Math.floor(completed / (40 * actors)) * 86400000 +
          completed;
        const lease = k.tryAcquireExecution(key);
        assert(lease.admitted);
        eq(k.tryAcquireExecution(key).reasonCode, "LEASE_ACTIVE");
        budget(key, actor);
        const dest = k.ensurePresence(actor).currentLocationId === "balcony" ? "home-living-room" : "balcony";
        const request = intent(actor, "move:" + dest, { targetLocationId: dest, idempotencyKey: key });
        const original = db.exec;
        measure();
        const start = performance.now(),
          r = commit(request);
        metrics.samples.push(performance.now() - start);
        db.exec = original;
        const replay = k.submitIntent(request);
        if (!replay.replayed || replay.receiptId !== r.receiptId) metrics.duplicates++;
        assert(k.settleExecution(lease.tokenId, "completed"));
        eq(k.tryAcquireExecution(key).reasonCode, "ALREADY_COMPLETED");
        sample();
        done.run(id);
        completed++;
      }
      if (completed === 40) {
        for (let i = 0; i < 3; i++) {
          restart();
          metrics.coldOpens++;
          sample();
          eq(k.tryAcquireExecution(jobs[0][1]).reasonCode, "ALREADY_COMPLETED");
        }
      }
    }
  } catch (e) {
    if (/SQLITE_BUSY|database is locked/.test(e.message)) metrics.busy++;
    throw e;
  } finally {
    queue.close();
  }
  branch("drained", completed);
}
const drills = {
  switches,
  migration,
  missing: quarantine,
  private: quarantine,
  conflict: quarantine,
  race,
  epoch: race,
  observer,
  ttl,
  journey,
  movement,
  claims,
  plan,
  source,
  evolve,
  replay,
  joint,
  scale1: capacity,
  scale2: capacity,
  scale3: capacity,
  scale4: capacity,
};
if (process.argv[3] === "contender") await contender();
else {
  try {
    same(fs.readdirSync(dir), []);
    eq(process.env.S5_MIGRATION_APPLY_ENABLED, "true");
    const free = fs.statfsSync(dir);
    report.freeBytes = free.bavail * free.bsize;
    assert(report.freeBytes >= 512 * 1024 ** 2);
    open();
    await drills[name]();
    snap("after");
    eq(report.blockedNetwork, 0);
  } catch (e) {
    report.error = e.message.slice(0, 400);
    process.stderr.write(e.stack + "\n");
    process.exitCode = 1;
  } finally {
    k?.close();
    process.stdout.write(JSON.stringify(report));
  }
}
