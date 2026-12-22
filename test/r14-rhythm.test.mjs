import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import * as qqPlugin from '../vendor/companion/qqbot.mjs';
import { openTown } from '../src/town.mjs';
import { chatCatalogVersion, ecologyCatalogVersion } from '../src/tool-catalog.mjs';
import card from '../plugin/workbenches/ema-friends/lib/atori.json' with { type: 'json' };
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with { type: 'json' };

const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js'));

const localMs = (year, month, day, hour, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0, 0).getTime();

function makeHost(t, { startMs, catalogVersion = ecologyCatalogVersion, idleRhythm, useWorldClock = false, companion } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-r14-rhythm-'));
  const file = join(dir, 'town.sqlite');
  const headers = { 'content-type': 'application/json' };
  let ms = startMs;
  let worldSec = Math.floor(startMs / 1000);
  const requests = [];
  const reply = [];
  const args = {
    file,
    projectId: 'r14-rhythm',
    world,
    card,
    sdk,
    automatic: false,
    bodyRule: 2,
    sleepConsolidation: false,
    catalogVersion,
    ...(idleRhythm !== undefined && { idleRhythm }),
    clock: () => ms,
    ...(useWorldClock && { worldClock: () => worldSec }),
    authorized: () => true,
    ...(companion && { companion }),
    async generate({ wire, permit }) {
      assert.equal(permit(Buffer.byteLength(wire)), true);
      const input = JSON.parse(wire);
      requests.push(input);
      const fn = reply.shift();
      const value = fn ? await fn(input) : sdk.assistantText('');
      return { inputUnits: 300, outputUnits: 30, value: [value] };
    },
  };
  const api = openTown(args);
  const db = new DatabaseSync(file);
  t.after(async () => {
    await api.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = async (op, b, status = 200) => {
    const r = await api.handle({ method: b ? 'POST' : 'GET', path: '/town/' + op, headers, body: b });
    assert.equal(r.status, status, `${op}: ${r.body?.error}`);
    return r.body;
  };
  const state = () => call('state');
  const send = async (op, b, status = 200) => call(op, { requestId: randomUUID(), version: (await state()).version, ...b }, status);
  const add = id => send('create', { id, name: id, address: '朋友', profile: '喜欢在海边看潮汐', training: '', avatar: '' });
  const nextAtOf = id => db.prepare('SELECT nextAt FROM town_people WHERE id=?').get(id).nextAt;
  return {
    api, db, requests, reply, state, send, add, nextAtOf,
    getMs: () => ms,
    setMs: v => { ms = v; },
    advanceMs: delta => { ms += delta; worldSec = Math.floor(ms / 1000); },
    setWorldSec: v => { worldSec = v; },
  };
}

test('R14-02 · daytime smart rhythm uses deterministic [35m, 45m] intervals and staggers multiple actors', async t => {
  const t0 = localMs(2026, 6, 1, 10, 0);
  const h = makeHost(t, { startMs: t0 });
  await h.add('aa');
  await h.add('bb');
  await h.add('cc');

  // Initial nextAt for all 3 personas lies within [35m, 45m] and staggers deterministically
  const initNexts = ['aa', 'bb', 'cc'].map(id => h.nextAtOf(id));
  for (const nxt of initNexts) {
    const delta = nxt - t0;
    assert.ok(delta >= 2_100_000 && delta <= 2_700_000, `initial delta ${delta} outside [35m, 45m]`);
  }
  assert.equal(new Set(initNexts).size, 3, 'three actors should have staggered nextAt values');

  // Boot grace is 30s; advance 20m -> still 0 initiative calls
  h.advanceMs(20 * 60_000);
  await h.api.pulse(true);
  assert.equal(h.requests.length, 0);

  // Advance to earliest persona's nextAt and run multiple initiative rounds
  for (let round = 0; round < 3; round++) {
    const earliest = ['aa', 'bb', 'cc']
      .map(id => ({ id, nextAt: h.nextAtOf(id) }))
      .sort((a, b) => a.nextAt - b.nextAt || (a.id < b.id ? -1 : 1))[0];
    const jump = Math.max(0, earliest.nextAt - h.getMs());
    h.advanceMs(jump);
    const dispatchAt = h.getMs();
    const beforeCalls = h.requests.length;
    const outcome = await h.api.pulse(true);
    assert.equal(outcome, 'silent');
    assert.equal(h.requests.length, beforeCalls + 1);
    const afterNext = h.nextAtOf(earliest.id);
    const scheduledInterval = afterNext - dispatchAt;
    assert.ok(
      scheduledInterval >= 2_100_000 && scheduledInterval <= 2_700_000,
      `round ${round} interval ${scheduledInterval} outside [35m, 45m]`
    );
  }

  // Backward compatibility: chatCatalogVersion defaults to legacy30m (1800000ms)
  const hLegacy = makeHost(t, { startMs: t0, catalogVersion: chatCatalogVersion });
  await hLegacy.add('legacy');
  assert.equal(hLegacy.nextAtOf('legacy') - t0, 1_800_000);
});

test('R14-03a · late-night awake [75m, 90m], sleeping zero-call & wake nextAt push without stale burst', async t => {
  const tNight = localMs(2026, 6, 2, 1, 0);
  const h = makeHost(t, { startMs: tNight, useWorldClock: true });
  await h.add('aa');
  await h.add('bb');

  for (const id of ['aa', 'bb']) {
    const delta = h.nextAtOf(id) - tNight;
    assert.ok(delta >= 4_500_000 && delta <= 5_400_000, `night initial delta ${delta} outside [75m, 90m]`);
  }

  // Put bb to sleep via direct turn tool call
  const bbSession = (await h.state()).people.find(p => p.id === 'bb').session;
  await h.send('message', { room: bbSession, text: '晚安，早点睡吧', mention: null });
  h.reply.push(
    () => sdk.toolCall({ name: 'sleep', toolCallId: randomUUID(), arguments: JSON.stringify({ duration: 6 * 3600 }) }),
    () => sdk.assistantText('晚安。'),
  );
  assert.equal(await h.api.pulse(true), 'completed');
  const bbSleepNextAt = h.nextAtOf('bb');
  assert.ok(bbSleepNextAt - h.getMs() >= 4_500_000, 'post-turn push at night should be >= 75m');

  // Advance 50m (past legacy 30m and daytime 45m, still inside night 75-90m): ZERO initiative calls!
  h.advanceMs(50 * 60_000);
  const reqsBefore = h.requests.length;
  await h.api.pulse(true);
  assert.equal(h.requests.length, reqsBefore);

  // Advance to aa's nextAt -> aa runs initiative and gets pushed [75m, 90m]; bb is sleeping so skipped
  const aaDue = h.nextAtOf('aa');
  h.advanceMs(Math.max(0, aaDue - h.getMs()));
  const aaDispatchAt = h.getMs();
  assert.equal(await h.api.pulse(true), 'silent');
  const aaNextDelta = h.nextAtOf('aa') - aaDispatchAt;
  assert.ok(aaNextDelta >= 4_500_000 && aaNextDelta <= 5_400_000, `night initiative delta ${aaNextDelta} outside [75m, 90m]`);

  // Force bb's nextAt to the past while bb is still asleep -> pulse(true) must NOT wake bb, and monotonically pushes bb's nextAt
  h.db.prepare("UPDATE town_people SET nextAt=? WHERE id='bb'").run(h.getMs() - 10_000);
  h.db.prepare("UPDATE town_people SET nextAt=? WHERE id='aa'").run(h.getMs() + 10 * 3600_000);
  const reqsWhileSleeping = h.requests.length;
  await h.api.pulse(true);
  assert.equal(h.requests.length, reqsWhileSleeping, 'sleeping actor must have 0 initiative calls');
  assert.ok(h.nextAtOf('bb') > h.getMs(), 'sleeping stale nextAt should be pushed forward');

  // Fast-forward 6h+30s so bb wakes up naturally at daytime (~07:00+) with stale nextAt from before jump
  h.db.prepare("UPDATE town_people SET nextAt=? WHERE id='bb'").run(h.getMs() + 1_000);
  h.advanceMs(6 * 3600_000 + 60_000);
  const tWake = h.getMs();
  const reqsBeforeWake = h.requests.length;
  await h.api.pulse(true);
  assert.equal(
    h.requests.length,
    reqsBeforeWake,
    'waking up naturally must push nextAt and NOT immediately trigger stale initiative'
  );
  assert.equal(h.db.prepare("SELECT status,stage FROM mat_activities WHERE personaId='bb' AND action='sleep'").get().status, 'completed');
  assert.ok(h.nextAtOf('bb') >= tWake + 2_100_000, 'wake push must grant at least 35m cooldown');
});

test('R14-03b · owner DM, public room, QQ DM, social: wake, and plan-due push nextAt without delaying instant triggers', async t => {
  const tDay = localMs(2026, 6, 1, 14, 0);
  const posts = [];
  const host = { worldInstanceId: 'seaside-town-1', personaId: 'aa', ownerId: 'owner', accountRef: 'robot' };
  const auth = { getAccessToken: async () => 'fixture', invalidate() {} };
  const fetchImpl = async (_url, init) => {
    posts.push(JSON.parse(init.body));
    return Response.json({ id: 'fixture.' + posts.length });
  };
  const access = {
    control(ctx) {
      host.bindingVersion = ctx.bindingVersion;
      return ctx.action === 'connect' ? { ...host, status: 'CONNECTED' } : { status: 'DISCONNECTED' };
    },
    binding: () => ({ ...host, exclusiveSender: true, sandbox: true, auth, fetchImpl }),
    authorize: () => true,
    audience: c => c.operation === 'allow' ? { scope: 'private', externalConversationRef: 'qqbot:c2c:peer', audienceRef: 'peer' } : c.scope === 'private' ? 'peer' : 'group-a',
  };

  const h = makeHost(t, { startMs: tDay, companion: { plugin: qqPlugin, access } });
  await h.add('aa');
  await h.add('bb');
  const aaSession = (await h.state()).people.find(p => p.id === 'aa').session;
  h.advanceMs(35_000); // pass 30s boot grace

  // 1) Web DM when nextAt was only 10m away -> pushed >= tEnd + 35m; advancing 20m causes 0 initiative
  h.db.prepare("UPDATE town_people SET nextAt=? WHERE id='aa'").run(h.getMs() + 10 * 60_000);
  h.db.prepare("UPDATE town_people SET nextAt=? WHERE id='bb'").run(h.getMs() + 60 * 60_000);
  await h.send('message', { room: aaSession, text: '你好呀', mention: null });
  h.reply.push(() => sdk.assistantText('你好！'));
  assert.equal(await h.api.pulse(true), 'completed');
  const tAfterDm = h.getMs();
  assert.ok(h.nextAtOf('aa') >= tAfterDm + 2_100_000, 'Web DM must push nextAt >= 35m');
  h.advanceMs(20 * 60_000);
  const reqsAfterDmWait = h.requests.length;
  await h.api.pulse(true);
  assert.equal(h.requests.length, reqsAfterDmWait, '20m after Web DM must not fire idle initiative');

  // 2) Instant response guarantee: even though nextAt is >15m in the future, a new DM responds IMMEDIATELY
  await h.send('message', { room: aaSession, text: '立刻回我一下', mention: null });
  h.reply.push(() => sdk.assistantText('马上来！'));
  assert.equal(await h.api.pulse(true), 'completed');
  assert.equal(h.requests.length, reqsAfterDmWait + 1, 'new DM must respond immediately regardless of nextAt');

  // 3) Public room @mention reply (even silent/declined) pushes nextAt >= 35m
  h.db.prepare("UPDATE town_people SET nextAt=? WHERE id='aa'").run(h.getMs() + 10 * 60_000);
  await h.send('message', { room: 'public', text: '大家下午好', mention: 'aa' });
  h.reply.push(() => sdk.assistantText('下午好呀'));
  assert.equal(await h.api.pulse(true), 'completed');
  assert.ok(h.nextAtOf('aa') >= h.getMs() + 2_100_000, 'public room reply must push nextAt >= 35m');

  // 4) QQ DM pushes nextAt >= 35m
  await h.send('channel', { personaId: 'aa', channel: 'qq', action: 'connect' });
  await h.api.pulse(false);
  await h.send('channel', { personaId: 'aa', channel: 'qq', action: 'allow' });
  h.db.prepare("UPDATE town_people SET nextAt=? WHERE id='aa'").run(h.getMs() + 5 * 60_000);
  const qqAccept = h.api.gateway(host, {
    eventType: 'C2C_MESSAGE_CREATE',
    data: { id: 'qq-src-1', timestamp: new Date(h.getMs()).toISOString(), content: 'QQ来信', author: { user_openid: 'peer' } },
  });
  assert.equal(qqAccept.status, 'ACCEPTED');
  h.reply.push(() => sdk.assistantText('QQ收到啦'));
  assert.equal(await h.api.pulse(true), 'completed');
  assert.ok(h.nextAtOf('aa') >= h.getMs() + 2_100_000, 'QQ DM must push nextAt >= 35m');

  // 5) social: wake pushes peer bb's nextAt >= 35m
  h.db.prepare("UPDATE town_people SET nextAt=? WHERE id='bb'").run(h.getMs() + 8 * 60_000);
  await h.send('message', { room: aaSession, text: '跟身边朋友打个招呼', mention: null });
  h.reply.push(
    () => sdk.toolCall({ name: 'say', toolCallId: randomUUID(), arguments: JSON.stringify({ text: '嗨，下午好呀！' }) }),
    () => sdk.assistantText('打过招呼了。'),
  );
  assert.equal(await h.api.pulse(true), 'completed');
  // Next pulse dispatches social: wake for bb
  h.reply.push(() => sdk.assistantText(''));
  assert.equal(await h.api.pulse(true), 'silent');
  assert.ok(h.nextAtOf('bb') >= h.getMs() + 2_100_000, 'social: wake must push peer nextAt >= 35m');

  // 6) Monotonicity & failure exclusion: CAPABILITY_UNAVAILABLE / abort does NOT push nextAt
  const prevNext = h.nextAtOf('aa');
  h.db.prepare("UPDATE town_people SET nextAt=? WHERE id='aa'").run(h.getMs() + 5 * 60_000);
  const shortNext = h.nextAtOf('aa');
  await h.send('message', { room: aaSession, text: '失败测试', mention: null });
  h.reply.push(() => { throw Error('boom'); });
  assert.equal(await h.api.pulse(true), 'NEEDS_ATTENTION');
  assert.equal(h.nextAtOf('aa'), shortNext, 'NEEDS_ATTENTION turn must NOT push nextAt');
  assert.ok(prevNext > shortNext);
});

test('0.6.5 · openTown bodyRule=2 observe posture, directed say wakes sleeping peer on bed via social_wakes and releases bed', async t => {
  const t0 = localMs(2026, 6, 1, 14, 0);
  const h = makeHost(t, { startMs: t0, useWorldClock: true });
  await h.add('aa');
  await h.add('bb');
  const aaSession = h.db.prepare("SELECT session FROM town_people WHERE id='aa'").get().session;
  const bbSession = h.db.prepare("SELECT session FROM town_people WHERE id='bb'").get().session;

  const parseSnap = input => JSON.parse(input.systemPrompt.split('\n').at(-1));
  const lastToolJson = input => JSON.parse(input.messages.findLast(m => m.payload?.type === 'tool_call_output').payload.output);

  // 1) bb moves from study -> bedroom, sits on bed, starts sleep(120)
  await h.send('message', { room: bbSession, text: '回阁楼卧室睡觉', mention: null });
  h.reply.push(
    input => {
      const dest = parseSnap(input).scene.destinations.find(d => d.name === '阁楼卧室');
      return sdk.toolCall({ name: 'move', toolCallId: randomUUID(), arguments: JSON.stringify({ destinationRef: dest.destinationRef }) });
    },
    input => {
      const bed = lastToolJson(input).scene.facilities.find(f => f.template === 'bed');
      return sdk.toolCall({ name: 'use', toolCallId: randomUUID(), arguments: JSON.stringify({ targetRef: bed.facilityRef, affordanceRef: bed.affordanceRef, inputRefs: [] }) });
    },
    () => sdk.toolCall({ name: 'sleep', toolCallId: randomUUID(), arguments: JSON.stringify({ duration: 120 }) }),
    () => sdk.assistantText('先睡一会儿'),
  );
  assert.equal(await h.api.pulse(true), 'completed');

  // Advance 40s so bb transitions preparing -> asleep (+10s asleep)
  h.advanceMs(40_000);
  await h.api.pulse(false);
  assert.equal(h.db.prepare("SELECT stage,rule FROM mat_activities WHERE personaId='bb'").get().stage, 'asleep');
  assert.equal(h.db.prepare("SELECT count(*) n FROM entity_occupancy WHERE personaId='bb'").get().n, 1);

  // 2) aa moves to bedroom, observes bb as sleeping/asleep (bodyRule=2), and sends undirected say (must NOT wake)
  let bbActorRef;
  await h.send('message', { room: aaSession, text: '去卧室看看情况', mention: null });
  h.reply.push(
    input => {
      const dest = parseSnap(input).scene.destinations.find(d => d.name === '阁楼卧室');
      return sdk.toolCall({ name: 'move', toolCallId: randomUUID(), arguments: JSON.stringify({ destinationRef: dest.destinationRef }) });
    },
    () => sdk.toolCall({ name: 'observe', toolCallId: randomUUID(), arguments: '{}' }),
    input => {
      const obs = lastToolJson(input);
      const bbView = obs.actors.find(a => a.name === 'bb');
      assert.equal(bbView.posture, 'sleeping');
      assert.equal(bbView.wakefulness, 'asleep');
      bbActorRef = bbView.actorRef;
      return sdk.toolCall({ name: 'say', toolCallId: randomUUID(), arguments: JSON.stringify({ text: '房间里好安静' }) });
    },
    () => sdk.assistantText('他还在睡'),
  );
  assert.equal(await h.api.pulse(true), 'completed');
  assert.equal(h.db.prepare("SELECT status,stage FROM mat_activities WHERE personaId='bb'").get().stage, 'asleep');
  assert.equal(h.db.prepare("SELECT count(*) n FROM social_wakes WHERE recipientId='bb'").get().n, 0);

  // 3) aa sends directed say to bb -> wakes bb immediately, releases bed, and triggers social_wakes turn for bb
  await h.send('message', { room: aaSession, text: '叫醒bb', mention: null });
  h.reply.push(
    input => {
      const ref = parseSnap(input).scene.actors.find(a => a.name === 'bb').actorRef;
      return sdk.toolCall({ name: 'say', toolCallId: randomUUID(), arguments: JSON.stringify({ text: 'bb，醒醒！', targetRef: ref }) });
    },
    () => sdk.toolCall({ name: 'observe', toolCallId: randomUUID(), arguments: '{}' }),
    input => {
      const bbAfter = lastToolJson(input).actors.find(a => a.name === 'bb');
      assert.equal(bbAfter.posture, 'present');
      assert.equal(bbAfter.wakefulness, 'awake');
      return sdk.assistantText('叫醒啦');
    },
  );
  assert.equal(await h.api.pulse(true), 'completed');

  const actRow = h.db.prepare("SELECT status,stage,reasonCode,progress FROM mat_activities WHERE personaId='bb'").get();
  assert.deepEqual({ ...actRow }, { status: 'paused', stage: 'awake', reasonCode: 'WOKEN', progress: 10 });
  assert.equal(h.db.prepare("SELECT count(*) n FROM entity_occupancy WHERE personaId='bb'").get().n, 0);

  // Next pulse dispatches bb's queued social_wakes turn (proving bb is no longer blocked by sleeping gate)
  let bbTurnInput;
  h.reply.push(input => {
    bbTurnInput = input;
    return sdk.assistantText('唔，我醒了');
  });
  assert.equal(await h.api.pulse(true), 'completed');
  assert.ok(bbTurnInput);
  const wakeRow = h.db.prepare("SELECT outcome FROM social_wakes WHERE recipientId='bb' ORDER BY rowid DESC LIMIT 1").get();
  assert.equal(wakeRow.outcome, 'queued');
});
