// Child only. One private world per branch, no operations against the caller's home.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import { fork } from "node:child_process";
import { once } from "node:events";
import { cases, isolate, owned, load, save, sha, epoch, hour, seed } from "./s5-v2-common.mjs";
process.umask(0o077);
assert(process.permission && !process.permission.has("fs.write", "/"));
const roots = isolate(process.env),
  root = roots.EMA_S5_EVIDENCE_ROOT;
const manifest = load(root + "/manifest.json");
assert.deepEqual(manifest.roots, roots);
assert.equal(sha(root + "/manifest.json"), process.env.S5_MANIFEST);
const { name, id, branch } = cases.find((c) => c.name === process.argv[2]);
const dir = owned(roots.EMA_WORLD_DATA_DIR + "/" + name, true),
  out = owned(root + "/" + name, true);
const trace = {
  name,
  runId: manifest.runId,
  manifest: process.env.S5_MANIFEST,
  snaps: [],
  turns: [],
  denied: 0,
};
const deny = () => {
  trace.denied++;
  throw Error("offline boundary");
};
net.Socket.prototype.connect = deny;
globalThis.fetch = deny;
let now = epoch + (id === "E-03" ? 0 : 12 * hour),
  state = seed,
  sequence = 0;
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [now]));
  }
  static now() {
    return now;
  }
};
Math.random = () => (state = Math.imul(16807, state) >>> 0) / 2 ** 32;
const A = "reader",
  B = "neighbor",
  home = "home-living-room",
  desk = "study-desk",
  book = "item:short-story-book";
const lamp = "item:light",
  read = `use:read:${book}`,
  generic = "action:read_book";
const on = `use:turn_on:${lamp}`,
  off = `use:turn_off:${lamp}`;
const apply = { personaId: A, dryRun: false },
  fixture = "item:household:reader:lamp";
const { EmaBetaWorldKernelStore: Store } = await import("../packages/ema/dist/kernel/world-kernel.js");
const dbPath = dir + "/world-kernel.sqlite";
if (process.argv[3] === "contender") {
  assert(name === "H-04-race" && process.send);
  const worker = new Store(owned(dbPath));
  const ready = once(process, "message");
  process.send("ready");
  const [request] = await ready;
  const receipt = worker.submitIntent(request);
  worker.close();
  process.send({ pid: process.pid, receipt });
  process.disconnect();
} else await main();

async function main() {
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.deepEqual(fs.readdirSync(out), []);
  const plugin = id === "H-02" || id === "H-05" || name === "H-06-wish" || id === "E-03";
  const api = plugin ? await import("../packages/use-ema/dist/module.js") : null;
  api?.setDataRootOverride(dir);
  const cfg = api?.resolveEmaConfig({ dataRoot: dir });
  const open = () => (plugin ? api.getOrCreateKernelStore(cfg) : new Store(dbPath));
  let k = open();
  const close = () => (plugin ? api.closeAllKernelStores() : k.close());
  const reopen = () => {
    close();
    k = open();
  };
  assert(k.dbPath.startsWith(dir + "/"));
  const sql = (q) => k.db.prepare(q).get();
  trace.pragmas = ["journal_mode", "busy_timeout", "wal_autocheckpoint"].map(
    (s) => Object.values(sql(`PRAGMA ${s}`))[0],
  );
  assert.deepEqual(trace.pragmas, ["wal", 5000, 1000]);
  k.setKillSwitch("s5_reality_projection", false);
  k.setKillSwitch("s5_item_writes", false);
  if (plugin) {
    for (const persona of id === "H-05" ? [A, B] : [A]) {
      api.createPersona({ id: persona, name: "合成读者", owner: "测试" }, cfg.personasDir);
      api.setPersonaModelConfig(
        persona,
        { lightProvider: "penguin-go", lightModelId: "gemini-3.8-flash" },
        cfg.personasDir,
      );
    }
  }
  if (id.startsWith("E") || id === "H-02")
    assert.equal(k.migrateLegacyShortStoryBook({ dryRun: false }).status, "migrated");
  k.ensurePresence(A);
  function snap(label) {
    const p = out + "/" + label + ".sqlite";
    assert(!fs.existsSync(p));
    k.db.prepare("VACUUM INTO ?").run(p);
    trace.snaps.push({ label, now });
  }
  const view = (s = k.getSnapshot(A)) => ({
    op: s.opportunity,
    light: s.readingContext,
    items: s.placeItems,
    held: s.heldItems,
  });
  const choices = (actor = A) => k.computeDecisionOpportunity(actor).allowedTransitions;
  function issued(actionId, actor = A, slot) {
    const op = k.computeDecisionOpportunity(actor);
    const t = op.allowedTransitions.find(
      (t) => t.actionId === actionId && (!slot || t.targetContainerId === slot),
    );
    assert(t, `unavailable: ${actionId} @ ${op.currentLocation.placeId}`);
    return {
      personaId: actor,
      actionId,
      idempotencyKey: `dev:${++sequence}`,
      opportunityId: op.opportunityId,
      expectedGeneration: op.runtimeGeneration,
      expectedFactToken: op.factToken,
      targetLocationId: t.targetLocationId,
      targetItemId: t.targetItemId,
      targetContainerId: t.targetContainerId,
      expectedItemRevision: t.itemRevision,
      expectedContainerRevision: t.containerRevision,
      expectedPlacementRevision: t.placementRevision,
    };
  }
  const act = (action, actor, slot) => {
    const r = k.submitIntent(issued(action, actor, slot));
    assert(r.accepted && !r.replayed && r.authorityDelta === 1, `${action}: ${r.reasonCode}`);
    return r;
  };
  function light(placeId, powered, itemId = lamp, shared = true) {
    const containerId = `slot:mount-${placeId}`;
    k.installPlaceItems({
      ...apply,
      slots: [
        {
          containerId,
          placeId,
          label: "合成支架",
          capacity: 1,
          accessPolicy: shared ? "public" : "owner_only",
        },
      ],
      items: [{ itemId, name: "阅读灯", category: "lamp", powered, containerId, shared, portable: false }],
    });
  }
  function fetchBook() {
    act("move:" + desk);
    act("take:" + book);
    act("move:" + home);
  }
  async function cycle(choose, key) {
    const turn = { key, now, before: view(), calls: [], submits: [] };
    const host = {
      createSession: async () => ({ sessionId: "synthetic" }),
      run: async (sessionId, inputs) => {
        assert.equal(turn.calls.length, 0, "second attempt");
        const prompt = inputs[0].text;
        turn.calls.push({ prompt, answer: choose(prompt) });
        return { sessionId, queued: true };
      },
      sessionResult: async () => ({ status: "completed", error: null, text: turn.calls[0].answer }),
    };
    host.run.autonomousTextLimits = [
      {
        provider: "penguin-go",
        modelId: "gemini-3.8-flash",
        maxAttempts: 1,
        maxInputTokens: 4096,
        maxOutputTokens: 512,
      },
    ];
    const submit = k.submitIntent;
    k.submitIntent = function (input) {
      turn.submits.push(input);
      return submit.call(this, input);
    };
    try {
      const { ok, choicesApplied, authorityDelta, reasonCode, receipts, snapshot } =
        await api.runAutonomousWorldCycle(A, { globalCfg: cfg, host, cycleKey: key });
      trace.turns.push({
        ...turn,
        ok,
        choicesApplied,
        authorityDelta,
        reasonCode,
        receipts,
        after: view(snapshot),
      });
      return choicesApplied > 0;
    } finally {
      k.submitIntent = submit;
    }
  }
  async function replayCycle() {
    snap("after");
    const { key } = trace.turns[0];
    await assert.rejects(cycle(deny, key), /EXECUTION_GUARD_BLOCKED/);
    trace.rejectedKey = key;
    snap("replay");
  }
  async function choice() {
    const box = "container:choice-box";
    const add = () =>
      k.upsertContainer({
        containerId: box,
        placeId: desk,
        label: "收纳盒",
        containerKind: "container_object",
        capacity: 1,
        acceptedTypes: ["book"],
        isOpen: true,
      });
    if (id === "H-02") {
      act("move:" + desk);
      add();
      if (branch === "slots") act("take:" + book);
    } else k.installHousehold(apply);
    snap("before");
    const option = (prompt, re) => {
      const m = options(prompt).filter((o) => re.test(o.label));
      assert.equal(m.length, 1, `missing ${re}`);
      return m[0];
    };
    const choose = {
      unique: (p) => option(p, /^拿起「短篇集」$/).letter,
      slots: (p) => option(p, /收纳盒.*短篇集|短篇集.*收纳盒/).number,
      ambiguous: () => "A 或 B",
      expired: (p) => {
        const key = option(p, /^观察「收纳盒」$/).letter;
        add();
        return key;
      },
      abstain: () => "暂不行动。",
      wish: () => "希望以后能有一份三文鱼。",
    }[branch];
    await cycle(choose, "choice");
    await replayCycle();
  }
  function installation() {
    snap("before");
    trace.preview = k.installHousehold({ personaId: A });
    snap("preview");
    trace.install = k.installHousehold(apply);
    snap("installed");
    for (const action of [
      "use:lie_down:item:household:reader:bed",
      `use:turn_on:${fixture}`,
      `take:${fixture}`,
      "move:kitchen",
    ])
      act(action);
    act(`place:${fixture}`, A, "slot:kitchen:surface");
    for (const use of ["draw_water", "lift_cup", "wash_hands", "wipe"])
      act(choices().find((t) => t.actionId.startsWith(`use:${use}:`)).actionId);
    snap("after");
    reopen();
    trace.again = k.installHousehold(apply);
    assert.throws(() => k.installHousehold({ ...apply, personaId: B }), /HOUSEHOLD_RESIDENCE_CONFLICT/);
    snap("replay");
  }
  function fixed() {
    light(home, false);
    trace.initial = view();
    snap("before");
    const req = issued(on);
    trace.changed = k.submitIntent(req);
    snap("on");
    reopen();
    trace.repeat = k.submitIntent(req);
    trace.lit = view();
    snap("replay");
    act(off);
    trace.dark = view();
    snap("after");
    trace.take = k.submitIntent({ ...issued(on), idempotencyKey: "dev:take", actionId: `take:${lamp}` });
    snap("denied");
  }
  async function moving() {
    if (branch === "race") {
      const target = "item:torch";
      const containerId = "slot:race";
      k.installPlaceItems({
        ...apply,
        slots: [{ containerId, placeId: home, label: "台面", capacity: 1, accessPolicy: "public" }],
        items: [
          {
            containerId,
            itemId: target,
            name: "手电筒",
            category: "lamp",
            powered: false,
            portable: true,
            shared: true,
          },
        ],
      });
      const inputs = [A, B].map((actor) => issued(`take:${target}`, actor));
      snap("before");
      const workers = inputs.map(() => fork(import.meta.filename, [name, "contender"], { timeout: 10000 }));
      const exits = workers.map((w) => once(w, "exit"));
      await Promise.all(workers.map(async (w) => assert.equal((await once(w, "message"))[0], "ready")));
      trace.race = await Promise.all(
        workers.map(async (w, i) => {
          const result = once(w, "message");
          w.send(inputs[i]);
          return { ...(await result)[0], input: inputs[i] };
        }),
      );
      for (const exit of await Promise.all(exits)) assert.deepEqual(exit, [0, null]);
      snap("after");
      reopen();
      trace.rerun = inputs.map((req) => k.submitIntent(req));
      snap("replay");
      return;
    }
    k.installHousehold(apply);
    snap("start");
    act("take:" + fixture);
    act("move:kitchen");
    const slot = {
      containerId: "slot:small",
      placeId: "kitchen",
      containerKind: "place_surface",
      label: "小架",
      capacity: 1,
    };
    k.upsertContainer(slot);
    const req = issued("place:" + fixture, A, slot.containerId);
    if (branch !== "carry") {
      if (branch === "full")
        k.installPlaceItems({
          ...apply,
          items: [
            {
              itemId: "item:filler",
              name: "占位杯",
              containerId: slot.containerId,
              category: "cup",
              portable: true,
            },
          ],
        });
      else k.upsertContainer({ ...slot, accessPolicy: "owner_only", ownerPersonaId: B });
      req.expectedContainerRevision = k.getContainer(slot.containerId).revision;
    }
    trace.before = view();
    snap("before");
    trace.move = k.submitIntent(req);
    snap("after");
    reopen();
    trace.repeat = k.submitIntent(req);
    snap("replay");
  }
  async function custom() {
    const placeId = "synthetic-patio";
    k.upsertPlace({ placeId, name: "合成露台", description: "额外地点", connections: [home] });
    light(placeId, false, lamp, false);
    for (const who of [A, B]) act("move:" + placeId, who);
    const { createUseEmaRoutes } = await import("../packages/use-ema/dist/index.js");
    const app = createUseEmaRoutes({ dataRoot: dir });
    const readViews = async (actor) => {
      const r = await app.request(`/api/plugins/@local/ema-beta/kernel/snapshot?id=${actor}`);
      assert.equal(r.status, 200);
      return [view(k.getSnapshot(actor)), view((await r.json()).snapshot)];
    };
    trace.owner = await readViews(A);
    trace.peer = await readViews(B);
    const req = issued(on);
    if (branch !== "identity")
      k.setKillSwitch(branch === "read-off" ? "s5_reality_projection" : "s5_item_writes", true);
    trace.current = await readViews(A);
    snap("before");
    trace.use = k.submitIntent(req);
    snap("after");
    trace.peerAfter = await readViews(B);
  }
  function use() {
    k.installHousehold(apply);
    act("move:kitchen");
    snap("before");
    const req = issued("use:wipe:item:household:reader:cloth");
    trace.use = k.submitIntent({ ...req, forgedOutcome: { quantity: 0 }, note: "已消耗完毕" });
    snap("after");
    reopen();
    trace.visible = view();
    snap("replay");
  }
  function illumination() {
    const mode = branch.split("-")[0],
      cell = branch.slice(mode.length + 1);
    light("balcony", ["day-on", "night-on", "switch"].includes(cell));
    if (cell === "remote") light(desk, true, "item:remote");
    if (cell === "carried") light(home, true, "item:home");
    now = epoch + (cell.startsWith("day") ? 12 * hour : cell === "dusk" ? 18 * hour - 1000 : 21 * hour);
    let submit;
    if (mode === "journey") {
      const j = k.bookJourneys.propose(A, "synthetic:invite", "keep");
      k.respondProposal({ personaId: A, proposalId: j.proposalId, decision: "accept" });
      let s = 0;
      while (k.ensurePresence(A).currentLocationId !== "balcony") {
        assert(s < 8);
        if (k.getItemProjection(book).holderPersonaId === A && k.ensurePresence(A).currentLocationId === home)
          trace.origin = view();
        const step = k.bookJourneys.advance(A, j.proposalId, s++, k.ensurePresence(A).factToken);
        assert.equal(step.status, "running");
      }
      const token = k.ensurePresence(A).factToken;
      trace.journey = k.bookJourneys.current(A);
      submit = () => k.bookJourneys.advance(A, j.proposalId, s, token);
    } else {
      fetchBook();
      trace.origin = view();
      act("move:balcony");
      const actionId = mode === "generic" ? generic : read;
      const item = k.getItemProjection(book);
      const req = choices().some((t) => t.actionId === actionId)
        ? issued(actionId)
        : {
            actionId,
            personaId: A,
            idempotencyKey: "dark",
            expectedFactToken: k.ensurePresence(A).factToken,
            targetItemId: book,
            expectedItemRevision: item.revision,
            expectedPlacementRevision: item.placementRevision,
          };
      req.nowMs = epoch + 12 * hour;
      trace.request = req;
      submit = () => k.submitIntent(req);
    }
    trace.selection = view();
    snap("selected");
    if (cell === "switch") {
      act("move:balcony", B);
      act(off, B);
    }
    if (cell === "dusk") now += 1000;
    trace.before = view();
    snap("before");
    trace.result = submit();
    snap("after");
    reopen();
    trace.repeat = submit();
    trace.final = view();
    snap("replay");
  }
  function interrupted() {
    light(home, true);
    light(desk, true, "item:other");
    fetchBook();
    now = epoch + 21 * hour;
    const first = { ...issued(read), activityId: "part:session", note: "虚构第九章" };
    trace.partial = k.submitIntent(first);
    const req = issued(read);
    act(off);
    snap("dark");
    trace.blocked = k.submitIntent(req);
    trace.repeat = k.submitIntent(first);
    snap("after");
    reopen();
    now = epoch + 29 * hour;
    trace.before = view();
    trace.context = k.buildContextManifestXml(A);
    trace.peer = view(k.getSnapshot(B));
    snap("before");
    if (branch === "continue") act(on);
    if (branch === "relocate") act("move:" + desk);
    if (["continue", "relocate"].includes(branch)) {
      const next = { ...issued(read), activityId: first.activityId };
      trace.resumed = k.submitIntent(next);
      trace.again = k.submitIntent(next);
    } else if (branch === "stop") act("action:no_action");
    else if (branch === "reschedule")
      trace.plan = k.appendOrRescheduleDailyPlanItem(A, "2026-12-16", {
        actionId: generic,
        placeId: home,
        scheduledMinute: 720,
        note: "稍后再读",
      });
    else if (branch === "revoke") {
      k.db.prepare("UPDATE world_items SET owner_persona_id=? WHERE item_id=?").run(B, book);
      trace.revoked = k.submitIntent(first);
    } else if (branch === "correction") {
      act("move:" + desk);
      act("place:" + book, A, `slot:${desk}:surface`);
      act(`observe:slot:${desk}:surface`);
      snap("observed");
      act("move:" + desk, B);
      act("take:" + book, B);
      trace.stale = k.getItemObservation(A, `slot:${desk}:surface`);
    } else if (branch === "timeout") {
      now = epoch + 36 * hour;
      k.db.exec(
        "CREATE TRIGGER fail_receipt BEFORE INSERT ON commit_receipts BEGIN SELECT RAISE(ABORT,'technical_timeout'); END",
      );
      const next = issued(read);
      assert.throws(() => k.submitIntent(next), /technical_timeout/);
      trace.fault = "technical_timeout";
    }
    reopen();
    trace.final = view();
    trace.xml = k.buildContextManifestXml(A);
    trace.claims = k.readingFactsForClaims(A);
    snap("replay");
  }
  async function twoDays() {
    const { EmaActivityScheduler, EmaActivityRegistry } =
      await import("../packages/ema/dist/activities/scheduler.js");
    const { EmaActivityStore } = await import("../packages/ema/dist/activities/store.js");
    light(desk, branch === "on");
    if (branch === "no-candidate")
      await api.syncActorSleepScheduleTransition(A, {
        globalCfg: cfg,
        personasDir: cfg.personasDir,
        inQuietHours: true,
        nowMs: now,
      });
    const choose = branch === "silent" ? () => "" : branch === "abstain" ? () => "不选" : preference;
    let r = seed,
      error;
    const random = () => (r = Math.imul(r, 16807) >>> 0) / 2 ** 32;
    const scheduler = new EmaActivityScheduler({
      store: new EmaActivityStore(dir + "/schedule.sqlite"),
      registry: new EmaActivityRegistry(),
      pinnedRoute: { world: "web", channelId: "synthetic", scope: "synthetic" },
      policy: { timeZone: "Asia/Shanghai" },
      random,
      deliverIntent: deny,
      runIdleWakeupInActorSession: async (event) => {
        try {
          return { acted: await cycle(choose, `organic_${event.nowMs}`), postedProactive: false };
        } catch (e) {
          error = e;
          throw e;
        }
      },
    });
    trace.ticks = [];
    snap("before");
    try {
      for (let h = 0; h < 48; h += 3) {
        now = epoch + h * hour + Math.floor(random() * 900000);
        const tick = await scheduler.runTick({ dryRun: false });
        if (error) throw error;
        assert.equal(tick.delivered, false);
        assert.equal(trace.denied, 0);
        trace.ticks.push({ now, delivered: tick.delivered, reason: tick.reason, turns: trace.turns.length });
        if (trace.turns.at(-1)?.now === now) snap("wake" + trace.turns.length);
      }
      now = epoch + 48 * hour;
    } finally {
      scheduler.dispose();
    }
    await replayCycle();
  }
  try {
    await {
      "H-01": installation,
      "H-02": choice,
      "H-03": fixed,
      "H-04": moving,
      "H-05": custom,
      "H-06": branch === "wish" ? choice : use,
      "E-01": illumination,
      "E-02": interrupted,
      "E-03": twoDays,
    }[id]();
    assert.equal(trace.denied, 0);
  } finally {
    close();
    api?.closeAllBudgetLedgers();
  }
  save(out + "/trace.json", trace);
}
function options(prompt) {
  return Array.from(prompt.matchAll(/^([A-Z]+)\/(\d+)\. (.+)$/gm), ([, letter, number, label]) => ({
    letter,
    number,
    label,
  }));
}
// Only the rendered actor context is available to this deterministic preference.
function preference(prompt) {
  const menu = options(prompt),
    pick = (re) => menu.find((o) => re.test(o.label))?.letter;
  if (prompt.includes("上次阅读活动（今天）")) return "不选";
  if (pick(/^关闭「阅读灯」$/)) return pick(/^阅读「.*」$/) ?? "不选";
  if (prompt.includes("光线不足")) return pick(/^打开「阅读灯」$/) ?? "不选";
  return pick(/^前往「.*书房.*」$/) ?? "不选";
}
