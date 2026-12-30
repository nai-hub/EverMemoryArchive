import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCore } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { fixturePolicy } from '../src/gate.mjs';

const sdk = await import(join(
  process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js',
));

const POLICY = {
  ...fixturePolicy,
  textBytes: 16384,
  outputUnits: 1024,
  rounds: 3,
  textAttempts: 6,
  taskAttempts: 6,
  taskBudget: 120000,
  rootAttempts: 16,
  rootBudget: 400000,
  personaAttempts: 32,
  personaBudget: 600000,
  worldAttempts: 48,
  worldBudget: 800000,
  sharedAttempts: 48,
  sharedBudget: 800000,
};

const win = (startAt, endAt) => ({ startAt, endAt, timeZone: 'UTC' });
const ALL_PERSONA_TOOLS = [
  'observe', 'inspect', 'move', 'take', 'put', 'read', 'eat', 'drink', 'rest', 'sleep',
  'controlActivity', 'recall', 'rememberIntent', 'viewPlan', 'changePlan',
  'listen', 'say', 'invite', 'respond', 'startJoint', 'leaveJoint',
];

function setupCore(t, { worldAgentEnabled = false, tick = 10000, hostMs = 1000, socialCooldownMs = 5000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-p6-'));
  const file = join(dir, 'phase6.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const s = { hostMs, tick, file, worldAgentEnabled, socialCooldownMs };
  const open = () => {
    const store = openStore({ file, projectId: 'proj-p6', worldInstanceId: 'wi-p6', clock: () => s.hostMs });
    const core = openCore({
      store,
      projectId: 'proj-p6',
      worldInstanceId: 'wi-p6',
      policy: POLICY,
      worldAgentEnabled: s.worldAgentEnabled,
      socialCooldownMs: s.socialCooldownMs,
    });
    core.advance(s.tick);
    s.store = store;
    s.db = store.db;
    s.core = core;
    return core;
  };
  open();
  t.after(() => s.core?.close());

  s.core.register({ personaId: 'pa', profile: '亚托莉\n海边少年身边的少女', tools: ALL_PERSONA_TOOLS });
  s.core.register({ personaId: 'pb', profile: '大肥鱼\n爱散步的朋友', tools: ALL_PERSONA_TOOLS });
  s.core.register({ personaId: 'pc', profile: '小夏\n安静的邻居', tools: ALL_PERSONA_TOOLS });

  const pages = Array.from({ length: 20 }, (_, i) => `第${i + 1}段内容`);
  s.core.seed({
    places: [
      { id: 'square', name: '广场', neighbors: ['garden', 'study'], acoustic: 'open', isPrivate: false },
      { id: 'garden', name: '花园', neighbors: ['square'], acoustic: 'open', isPrivate: false },
      { id: 'study', name: '书房', neighbors: ['square'], acoustic: 'muffled', isPrivate: false },
      { id: 'bedroom', name: '卧室', neighbors: ['study'], acoustic: 'open', isPrivate: true },
    ],
    actors: [
      { personaId: 'pa', name: '亚托莉', placeId: 'square' },
      { personaId: 'pb', name: '大肥鱼', placeId: 'square' },
      { personaId: 'pc', name: '小夏', placeId: 'garden' },
    ],
    items: [
      { id: 'book-1', name: '纸书', placeId: 'study', kind: 'book', pages, contentRevision: 3 },
      { id: 'shell-1', name: '贝壳', placeId: 'square' },
    ],
    sources: [
      {
        sourceId: 'facility-maint-17',
        kind: 'facility_maintenance',
        allowedKinds: ['blackout'],
        scopePlaceId: 'study',
        validFrom: 10200,
        validUntil: 15000,
        allowSpawn: false,
      },
    ],
  });

  let seq = 0;
  s.signalRun = async (personaId, steps, { sourceId = `sig-${++seq}`, route = null, contentRef = 'opportunity' } = {}) => {
    const wake = s.core.signal({ personaId, sourceId, contentRef, deadline: s.hostMs + 60000, route });
    const ack = s.core.consume(wake);
    assert.equal(ack.outcome, 'queued');
    assert.equal(s.core.confirm(ack), true);
    return s.runQueued(personaId, steps);
  };

  s.runQueued = async (personaId, steps) => {
    let round = 0;
    const toolOutputs = [];
    const out = await s.core.run(personaId, {
      sdk,
      synthetic: async ({ wire }) => {
        const { input, tools, messages } = JSON.parse(wire);
        if (round > 0) {
          const outMsg = messages.find(m => m.type === 'tool_call_output');
          if (outMsg) toolOutputs.push(JSON.parse(outMsg.output));
        }
        const fn = steps[round++];
        if (!fn) return sdk.assistantText('');
        const res = await fn({ input, tools, messages, outputs: toolOutputs, last: toolOutputs.at(-1) });
        if (typeof res === 'string') return sdk.assistantText(res);
        if (Array.isArray(res)) {
          return sdk.toolCall({ name: res[0], toolCallId: `c-${++seq}`, arguments: JSON.stringify(res[1]) });
        }
        return res;
      },
    });
    return { ...out, toolOutputs };
  };

  s.reopen = (nextEnabled = s.worldAgentEnabled) => {
    s.worldAgentEnabled = nextEnabled;
    s.core.close();
    return open();
  };

  return s;
}

test('V-B18 / V-W12: co-located silence produces zero speech/relation facts; missed connection reveals no destination', async t => {
  const s = setupCore(t);

  // Branch M3: A and B are co-located in square; A only observes and stays silent
  const obsA = await s.signalRun('pa', [
    ({ input, tools }) => {
      assert.equal(input.scene.actors.length, 1);
      assert.equal(input.scene.actors[0].name, '大肥鱼');
      assert.ok(!tools.some(tl => tl.name === 'proposeEvent'));
      return ['observe', {}];
    },
    () => '',
  ]);
  assert.equal(obsA.outcome, 'silent');
  s.core.drain();
  assert.deepEqual(s.core.dispatchSocialWakes(), { checked: 0, signaled: 0, skipped: 0, wakes: [] });
  assert.equal(s.db.prepare("SELECT count(*) n FROM facts WHERE kind='social.spoken'").get().n, 0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM relationship_evidence').get().n, 0);

  // Branch M2: B moves to garden before A tries directed say with B's stale actorRef
  const bMove = await s.signalRun('pb', [
    ({ input }) => ['move', { destinationRef: input.scene.destinations.find(d => d.name === '花园').destinationRef }],
    () => '去花园啦',
  ]);
  assert.equal(bMove.outcome, 'completed');

  // A still tries to observe or say without seeing B -> B is absent, destination is NOT leaked
  const aAfter = await s.signalRun('pa', [
    ({ input }) => {
      assert.equal(input.scene.actors, undefined);
      assert.doesNotMatch(JSON.stringify(input.scene), /大肥鱼/);
      return ['observe', {}];
    },
    ({ last }) => {
      assert.equal(last.actors, undefined);
      return '没看见人';
    },
  ]);
  assert.equal(aAfter.outcome, 'completed');
  assert.equal(s.db.prepare("SELECT count(*) n FROM facts WHERE kind='social.spoken'").get().n, 0);
});

test('V-B19 / V-W13: say vs hearing separation, late arrival excluded, delayed drain, bounded social wakes & ping-pong cap', async t => {
  const s = setupCore(t, { socialCooldownMs: 5000 });

  // Move A, B, C to study; C is soundproofed so C cannot hear A at commit time
  for (const pid of ['pa', 'pb']) {
    await s.signalRun(pid, [
      ({ input }) => ['move', { destinationRef: input.scene.destinations.find(d => d.name === '书房').destinationRef }],
      () => '',
    ]);
  }
  s.core.setActorState('pc', { soundproofed: true });
  await s.signalRun('pc', [
    ({ input }) => ['move', { destinationRef: input.scene.destinations.find(d => d.name === '广场').destinationRef }],
  ]);
  s.core.drain();
  await s.signalRun('pc', [
    ({ input }) => ['move', { destinationRef: input.scene.destinations.find(d => d.name === '书房').destinationRef }],
  ]);
  s.core.drain();

  // A says to B in muffled study; zero synchronous calls to B inside say!
  const sayA = await s.signalRun('pa', [
    ({ input }) => ['say', { text: '书房里听得清吗', targetRef: input.scene.actors.find(a => a.name === '大肥鱼').actorRef }],
    () => '说完了',
  ]);
  assert.equal(sayA.outcome, 'completed');
  assert.equal(sayA.toolOutputs[0].status, 'committed');
  // Before drain, B has NO queued social wake (no synchronous recursive wakeup!)
  assert.equal(s.db.prepare("SELECT count(*) n FROM turns WHERE personaId='pb' AND state='queued'").get().n, 0);

  // C un-soundproofs BEFORE drain()! Frozen audience at commit time MUST still exclude C!
  s.core.setActorState('pc', { soundproofed: false });
  s.core.drain();
  // Re-draining is idempotent
  assert.equal(s.core.drain(), 0);

  // Check experiences: A has expression (say), B has reported (heard, muffled:true), C has ZERO social.spoken!
  const memA = s.core.memories('pa').filter(m => m.source === 'social.spoken');
  const memB = s.core.memories('pb').filter(m => m.source === 'social.spoken');
  const memC = s.core.memories('pc').filter(m => m.source === 'social.spoken');
  assert.equal(memA.length, 1);
  assert.equal(memA[0].description.action, 'say');
  assert.equal(memB.length, 1);
  assert.equal(memB[0].description.status, 'heard');
  assert.equal(memB[0].description.muffled, true);
  assert.equal(memC.length, 0);

  // Explicit dispatchSocialWakes outside transaction creates ONE wake for B (and ZERO for A or C)
  const w1 = s.core.dispatchSocialWakes();
  assert.equal(w1.signaled, 1);
  assert.equal(w1.wakes[0].recipientId, 'pb');
  assert.equal(w1.wakes[0].outcome, 'queued');
  // Calling dispatchSocialWakes again never duplicates the wake
  assert.equal(s.core.dispatchSocialWakes().checked, 0);

  // B wakes up and chooses SILENCE -> legal terminal state, ZERO auto-reask!
  const silentB = await s.runQueued('pb', [
    ({ input }) => {
      const heard = input.memories.find(m => m.source === 'social.spoken');
      assert.equal(heard.description.uncertain, true);
      return '';
    },
  ]);
  assert.equal(silentB.outcome, 'silent');
  assert.equal(s.core.dispatchSocialWakes().checked, 0);

  // Cooldown test: re-isolate C so only B is in earshot; A sends another speech within 5000ms -> B's wake is suppressed by COOLDOWN
  s.core.setActorState('pc', { soundproofed: true });
  s.hostMs += 100;
  await s.signalRun('pa', [
    ({ input }) => ['say', { text: '补充一句', targetRef: input.scene.actors.find(a => a.name === '大肥鱼').actorRef }],
  ]);
  s.core.drain();
  const wCd = s.core.dispatchSocialWakes();
  assert.equal(wCd.signaled, 0);
  assert.equal(wCd.wakes[0].outcome, 'COOLDOWN');

  // Root-limit / ping-pong cap (V-R14: maxRootTurns=5, maxDepth=3) even when cooldown expires
  s.core.setPlaceMeta('study', { acoustic: 'open' });
  s.hostMs += 10000;
  await s.signalRun('pa', [
    ({ input }) => ['say', { text: 'ping-0', targetRef: input.scene.actors.find(a => a.name === '大肥鱼').actorRef }],
  ], { sourceId: 'ping-root' });
  s.core.drain();

  let turnsInChain = 1;
  let currentSpeaker = 'pa';
  for (let step = 1; step <= 6; step++) {
    s.hostMs += 6000;
    const dw = s.core.dispatchSocialWakes();
    const nextActor = currentSpeaker === 'pa' ? 'pb' : 'pa';
    if (step >= 4) {
      // Depth 3 / Root limit stops infinite ping-pong!
      assert.equal(dw.signaled, 0);
      assert.equal(dw.wakes[0].outcome, 'ROOT_LIMIT');
      break;
    }
    assert.equal(dw.signaled, 1);
    const reply = await s.runQueued(nextActor, [
      ({ input }) => ['say', {
        text: `pong-${step}`,
        targetRef: input.scene.actors.find(a => a.personaId !== nextActor && a.name !== '小夏').actorRef,
      }],
      () => `replied-${step}`,
    ]);
    assert.equal(reply.outcome, 'completed');
    turnsInChain++;
    currentSpeaker = nextActor;
    s.core.drain();
  }
  assert.equal(turnsInChain, 4); // depth 0, 1, 2, 3 -> depth 4 blocked by ROOT_LIMIT
});

test('V-B20 / V-W14: invitation reschedule invalidates old acceptance, decline stays neutral, joint exit isolates intervals', async t => {
  const s = setupCore(t, { tick: 8000 });

  // A invites B for [9000, 9600)
  const inv1 = await s.signalRun('pa', [
    ({ input }) => ['invite', {
      targetRef: input.scene.actors[0].actorRef,
      goalRef: input.scene.place.destinationRef,
      timeWindow: win(9000, 9600),
      text: '一起去散步吗',
    }],
  ]);
  assert.equal(inv1.toolOutputs[0].state, 'open');
  assert.equal(inv1.toolOutputs[0].revision, 1);
  // Invite NEVER creates an appointment for B
  assert.equal(s.db.prepare('SELECT count(*) n FROM appointments').get().n, 0);

  s.core.drain();
  assert.equal(s.core.dispatchSocialWakes().signaled, 1);

  // B accepts rev 1
  const acc1 = await s.runQueued('pb', [
    ({ input }) => ['respond', { invitationRef: input.scene.invitations[0].invitationRef, decision: 'accept' }],
  ]);
  assert.equal(acc1.toolOutputs[0].state, 'accepted');
  s.core.drain();
  assert.equal(s.core.dispatchSocialWakes().signaled, 1);

  // A reschedules accepted rev 1 to [10000, 10600) -> rev 2 (open) while B is about to respond with rev 1's ref!
  // Old accepted NEVER carries over, and late call using rev 1 ref gets STALE_VERSION!
  const bEntered = Promise.withResolvers();
  const bRelease = Promise.withResolvers();
  let staleBOutput;
  const bWakeStale = s.core.signal({ personaId: 'pb', sourceId: 'b-stale-check', contentRef: 'check', deadline: s.hostMs + 60000 });
  s.core.confirm(s.core.consume(bWakeStale));
  let bRound = 0;
  const bStaleRun = s.core.run('pb', {
    sdk,
    synthetic: async ({ wire }) => {
      const { input, messages } = JSON.parse(wire);
      bRound++;
      if (bRound === 1) {
        const ref1 = input.scene.invitations[0].invitationRef;
        bEntered.resolve();
        await bRelease.promise;
        return sdk.toolCall({ name: 'respond', toolCallId: 'b-stale-1', arguments: JSON.stringify({ invitationRef: ref1, decision: 'accept' }) });
      }
      staleBOutput = JSON.parse(messages.find(m => m.type === 'tool_call_output').output);
      return sdk.assistantText('');
    },
  });
  await bEntered.promise;

  const resched = await s.runQueued('pa', [
    ({ input }) => ['invite', {
      targetRef: input.scene.actors[0].actorRef,
      goalRef: input.scene.place.destinationRef,
      timeWindow: win(10000, 10600),
      invitationRef: input.scene.invitations[0].invitationRef,
    }],
  ]);
  assert.equal(resched.toolOutputs[0].revision, 2);
  assert.equal(resched.toolOutputs[0].state, 'open');

  bRelease.resolve();
  await bStaleRun;
  assert.equal(staleBOutput.status, 'rejected');
  assert.equal(staleBOutput.reasonCode, 'STALE_VERSION');

  s.core.drain();
  s.hostMs += 6000;
  assert.equal(s.core.dispatchSocialWakes().signaled, 1);

  // B independently accepts rev 2
  const bResp = await s.runQueued('pb', [
    ({ input }) => ['respond', { invitationRef: input.scene.invitations[0].invitationRef, decision: 'accept' }],
  ]);
  assert.equal(bResp.toolOutputs[0].revision, 2);
  assert.equal(bResp.toolOutputs[0].state, 'accepted');

  // Start joint activity at tick 10000
  s.core.advance(10000);
  const started = await s.signalRun('pa', [
    ({ input }) => ['startJoint', { invitationRef: input.scene.invitations[0].invitationRef }],
  ]);
  assert.equal(started.toolOutputs[0].state, 'active');

  // B leaves at midpoint 10300; A stays until 10600
  s.core.advance(10300);
  const leftB = await s.signalRun('pb', [
    ({ input }) => ['leaveJoint', { activityRef: input.scene.jointActivities[0].activityRef }],
  ]);
  assert.equal(leftB.toolOutputs[0].state, 'left');
  assert.equal(leftB.toolOutputs[0].leftAt, 10300);

  const advResult = s.core.advance(10600);
  assert.equal(advResult.jointCompleted, 1);
  s.core.drain();

  // Verify fact_scope has (sessionId: '', bindingVersion: 0) and separate personal intervals
  const endScopes = s.db.prepare(`SELECT fs.sessionId, fs.bindingVersion FROM facts f
    JOIN fact_scope fs USING(eventId) WHERE f.kind='activity.ended'`).all();
  assert.equal(endScopes.length, 2);
  assert.ok(endScopes.every(r => r.sessionId === '' && r.bindingVersion === 0));

  const endA = s.core.memories('pa').find(m => m.source === 'activity.ended');
  const endB = s.core.memories('pb').find(m => m.source === 'activity.ended');
  assert.equal(endA.description.status, 'completed');
  assert.equal(endA.description.endedAt, 10600);
  assert.equal(endB.description.status, 'stopped');
  assert.equal(endB.description.leftAt, 10300);

  // Decline branch: B declines a new invitation -> zero negative relationship_evidence
  await s.signalRun('pa', [
    ({ input }) => ['invite', {
      targetRef: input.scene.actors[0].actorRef,
      goalRef: input.scene.place.destinationRef,
      timeWindow: win(11000, 11400),
    }],
  ]);
  s.core.drain();
  s.hostMs += 6000;
  s.core.dispatchSocialWakes();
  const decl = await s.runQueued('pb', [
    ({ input }) => ['respond', { invitationRef: input.scene.invitations[0].invitationRef, decision: 'decline' }],
  ]);
  assert.equal(decl.toolOutputs[0].state, 'declined');
  s.core.drain();
  assert.equal(s.db.prepare('SELECT count(*) n FROM relationship_evidence').get().n, 0);
});

test('V-B24 / V-B25: dual-entry single-writer serialization + item take race leaves open choice', async t => {
  const s = setupCore(t);

  // V-B24: Both I01 channel letter and I02 world wake arrive for 'pa'
  const route = {
    channelPluginId: 'web', accountRef: 'acc', externalConversationRef: 'conv-1',
    ownerId: 'owner', audienceRef: 'pa', scope: 'private', senderRef: 'user', bindingVersion: 1,
  };
  const wakeChannel = s.core.signal({ personaId: 'pa', sourceId: 'web-msg-1', contentRef: 'letter-1', deadline: s.hostMs + 60000, route });
  // Duplicate signal with same sourceId returns same wakeId without creating another turn
  assert.equal(s.core.signal({ personaId: 'pa', sourceId: 'web-msg-1', contentRef: 'letter-1', deadline: s.hostMs + 60000, route }), wakeChannel);
  const ackChannel = s.core.consume(wakeChannel);
  s.core.confirm(ackChannel);

  const wakeWorld = s.core.signal({ personaId: 'pa', sourceId: 'world-evt-1', contentRef: 'social-notice', deadline: s.hostMs + 60000 });
  const ackWorld = s.core.consume(wakeWorld);
  s.core.confirm(ackWorld);

  // While turn 1 (channel) is running, concurrent run('pa') MUST return idle (one_writer)!
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const running1 = s.core.run('pa', {
    sdk,
    synthetic: async () => {
      entered.resolve();
      await release.promise;
      return sdk.assistantText('先回私信');
    },
  });
  await entered.promise;
  assert.deepEqual(await s.core.run('pa', { sdk, synthetic: async () => sdk.assistantText('并发') }), { outcome: 'idle' });

  // Meanwhile pb takes '贝壳' from square!
  let paStaleShellRef;
  await s.signalRun('pb', [
    ({ input }) => ['take', { itemRef: input.scene.items.find(i => i.name === '贝壳').itemRef }],
    () => '我拿贝壳啦',
  ]);
  release.resolve();
  const res1 = await running1;
  assert.equal(res1.outcome, 'completed');

  // Turn 2 (world wake) claims and builds fresh context reflecting '贝壳' is already gone
  const res2 = await s.runQueued('pa', [
    ({ input }) => {
      assert.equal(input.scene.items.find(i => i.name === '贝壳'), undefined);
      return '发现贝壳不见了';
    },
  ]);
  assert.equal(res2.outcome, 'completed');

  // V-B25: Two actors observe a fresh item in square ('花环' placed by put), B takes first, A's stale take fails minimally
  await s.signalRun('pb', [
    ({ input }) => ['put', { itemRef: input.scene.inventory[0].itemRef, destinationRef: input.scene.place.destinationRef }],
  ]);
  // A observes and caches itemRef; B observes and takes first
  const wakeA = s.core.signal({ personaId: 'pa', sourceId: 'race-a', contentRef: 'obs', deadline: s.hostMs + 60000 });
  s.core.confirm(s.core.consume(wakeA));
  const enterA = Promise.withResolvers();
  const resumeA = Promise.withResolvers();
  let roundA = 0;
  const runA = s.core.run('pa', {
    sdk,
    synthetic: async ({ wire }) => {
      const { input, messages } = JSON.parse(wire);
      roundA++;
      if (roundA === 1) {
        paStaleShellRef = input.scene.items.find(i => i.name === '贝壳').itemRef;
        enterA.resolve();
        await resumeA.promise;
        return sdk.toolCall({ name: 'take', toolCallId: 'a-take', arguments: JSON.stringify({ itemRef: paStaleShellRef }) });
      }
      const out = JSON.parse(messages.find(m => m.type === 'tool_call_output').output);
      assert.deepEqual(out, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
      assert.doesNotMatch(JSON.stringify(out), /大肥鱼|pb/);
      return sdk.assistantText('被拿走了，那我先休息吧');
    },
  });
  await enterA.promise;
  // B cannot run 'pa' concurrently, but CAN run 'pb' concurrently to take the shell first!
  await s.signalRun('pb', [
    ({ input }) => ['take', { itemRef: input.scene.items.find(i => i.name === '贝壳').itemRef }],
  ]);
  resumeA.resolve();
  const raceResultA = await runA;
  assert.equal(raceResultA.outcome, 'completed');
  // Shell belongs solely to pb
  assert.equal(s.db.prepare("SELECT holderId FROM world_entities WHERE id='shell-1'").get().holderId, 'pb');
});

test('V-W15 / V-W16: disabled worldAgent, privacy allowlist, no_proposal across restart, blackout pause & no auto-resume', async t => {
  // 1. Disabled by default: zero effects, zero model calls
  const s = setupCore(t, { worldAgentEnabled: false, tick: 11820 });
  const oppOff = s.core.worldAgent.createOpportunity({
    opportunityId: 'opp-off',
    naturalKey: 'nk-off',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11800, 11990),
    effectiveWindow: win(12000, 12300),
  });
  let modelCalls = 0;
  const offRes = await s.core.runWorldAgent(oppOff.opportunityId, {
    sdk,
    synthetic: async () => { modelCalls++; return sdk.assistantText('试图停电'); },
  });
  assert.equal(offRes.outcome, 'CAPABILITY_UNAVAILABLE');
  assert.equal(modelCalls, 0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM environment_effects').get().n, 0);

  // 2. Reopen with worldAgentEnabled=true; seed private letters/intents/appointments/relations
  s.reopen(true);
  s.store.tx(() => {
    s.db.exec(`CREATE TABLE IF NOT EXISTS letters(id TEXT PRIMARY KEY, text TEXT NOT NULL);
      INSERT INTO letters VALUES('sec-1', 'SECRET_LETTER_TEXT');`);
  });
  await s.signalRun('pa', [
    ({ input }) => ['move', { destinationRef: input.scene.destinations.find(d => d.name === '书房').destinationRef }],
  ]);
  await s.signalRun('pa', [
    () => ['rememberIntent', { operation: 'create', text: 'SECRET_INTENT_TEXT' }],
    ({ input }) => ['read', { itemRef: input.scene.items.find(i => i.name === '纸书').itemRef }],
  ]);

  // 3. V-W16 Branch N: model outputs prose only (no proposeEvent) -> no_proposal, zero effects, restart does not re-ask
  const oppN = s.core.worldAgent.createOpportunity({
    opportunityId: 'opp-n',
    naturalKey: 'nk-n',
    reasonClass: 'facility',
    scopePlaceId: 'square',
    allowedKinds: ['blackout'],
    submitWindow: win(11800, 11990),
    effectiveWindow: win(12000, 12300),
  });
  const resN = await s.core.runWorldAgent(oppN.opportunityId, {
    sdk,
    synthetic: async ({ wire }) => {
      const { input, tools } = JSON.parse(wire);
      assert.deepEqual(tools.map(tl => tl.name), ['proposeEvent']);
      const serialized = JSON.stringify(input.publicContext);
      assert.doesNotMatch(serialized, /SECRET_LETTER_TEXT|SECRET_INTENT_TEXT|卧室|亚托莉|\bpa\b/);
      return sdk.assistantText('今天很平静，不需要停电。');
    },
  });
  assert.equal(resN.outcome, 'no_proposal');
  assert.equal(resN.proposed, false);
  assert.equal(s.db.prepare('SELECT count(*) n FROM environment_effects').get().n, 0);

  s.reopen(true);
  assert.equal(s.core.worldAgent.opportunityOf('opp-n').resolution, 'no_proposal');
  assert.equal((await s.core.runWorldAgent('opp-n', { sdk, synthetic: async () => { throw Error('must not call'); } })).outcome, 'idle');

  // 4. Subject isolation: persona cannot call proposeEvent; world_agent cannot call persona tools
  const personaBad = await s.signalRun('pa', [
    () => ['proposeEvent', {
      opportunityRef: 'x', kind: 'blackout', sourceRef: 'y', scopeRef: 'z',
      effectiveWindow: win(12000, 12300), recoveryRef: 'r',
    }],
  ]);
  assert.equal(personaBad.toolOutputs[0].status, 'rejected');
  assert.equal(personaBad.toolOutputs[0].reasonCode, 'CAPABILITY_UNAVAILABLE');

  const oppBad = s.core.worldAgent.createOpportunity({
    opportunityId: 'opp-bad',
    naturalKey: 'nk-bad',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11800, 11990),
    effectiveWindow: win(12000, 12300),
  });
  const waBadRes = await s.core.runWorldAgent(oppBad.opportunityId, {
    sdk,
    synthetic: async () => sdk.toolCall({ name: 'say', toolCallId: 'wa-bad', arguments: JSON.stringify({ text: 'hi' }) }),
  });
  assert.equal(waBadRes.outcome, 'NEEDS_ATTENTION');
  assert.equal(waBadRes.proposed, false);
  assert.equal(s.db.prepare('SELECT count(*) n FROM environment_effects').get().n, 0);

  // 5. V-W15 Branch P1: worldAgent calls proposeEvent via sdk.Session + gate.run
  const oppP1 = s.core.worldAgent.createOpportunity({
    opportunityId: 'opp-p1',
    naturalKey: 'nk-p1',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11800, 11990),
    effectiveWindow: win(12000, 12300),
  });

  let waTurn = 0;
  const resP1 = await s.core.runWorldAgent(oppP1.opportunityId, {
    sdk,
    synthetic: async ({ wire }) => {
      const { input } = JSON.parse(wire);
      waTurn++;
      if (waTurn === 1) {
        const pub = input.publicContext;
        return sdk.toolCall({
          name: 'proposeEvent',
          toolCallId: 'wa-good',
          arguments: JSON.stringify({
            opportunityRef: pub.opportunity.opportunityRef,
            kind: 'blackout',
            sourceRef: pub.sources[0].sourceRef,
            scopeRef: pub.opportunity.scopeRef,
            effectiveWindow: win(12000, 12300),
            recoveryRef: pub.opportunity.recoveryRef,
          }),
        });
      }
      return sdk.assistantText('已排定书房停电。');
    },
  });
  assert.equal(resP1.outcome, 'completed');
  assert.equal(resP1.proposed, true);

  // Scheduled -> active at 12000: pauses reading after 3 earned pages (11820 -> 12000 = 180s)
  const priorTick = s.db.prepare('SELECT tick FROM world_clock').get().tick;
  s.db.exec(`CREATE TEMP TRIGGER reject_cut BEFORE INSERT ON facts WHEN NEW.kind='environment.applied'
    BEGIN SELECT RAISE(ABORT,'power publication failed'); END`);
  assert.throws(() => s.core.advance(12000), /power publication failed/);
  assert.equal(s.db.prepare('SELECT tick FROM world_clock').get().tick, priorTick);
  assert.equal(s.db.prepare('SELECT count(*) n FROM mat_blackouts').get().n, 0);
  assert.equal(s.db.prepare("SELECT lit FROM mat_lights WHERE place='study'").get().lit, 1);
  s.db.exec('DROP TRIGGER reject_cut');
  const adv1 = s.core.advance(12000);
  assert.deepEqual(adv1.environment, { activated: 1, expired: 0 });
  s.core.drain();

  const readPaused = await s.signalRun('pa', [
    ({ input }) => {
      assert.equal(input.life.lit, false);
      assert.equal(input.life.activity.status, 'paused');
      assert.equal(input.life.activity.progress, 3);
      assert.equal(input.life.activity.reasonCode, 'TOO_DARK');
      assert.ok(input.memories.some(m => m.source === 'environment.applied' && m.description.kind === 'blackout'));
      return '';
    },
  ]);
  assert.equal(readPaused.outcome, 'silent');

  // Expired at 12300: restores light, NEVER auto-resumes reading!
  const adv2 = s.core.advance(12300);
  assert.deepEqual(adv2.environment, { activated: 0, expired: 1 });
  s.core.drain();

  await s.signalRun('pa', [
    ({ input }) => {
      assert.equal(input.life.lit, true);
      assert.equal(input.life.activity.status, 'paused');
      assert.equal(input.life.activity.progress, 3);
      return '灯亮了但书还没继续读';
    },
  ]);

  // Verify all environment.* facts have fact_scope (sessionId: '', bindingVersion: 0)
  const envScopes = s.db.prepare(`SELECT fs.sessionId, fs.bindingVersion FROM facts f
    JOIN fact_scope fs USING(eventId) WHERE f.kind LIKE 'environment.%'`).all();
  assert.equal(envScopes.length, 3);
  assert.ok(envScopes.every(r => r.sessionId === '' && r.bindingVersion === 0));
});

test('H-1: private chat turn (route != null) say/invite/startJoint deliver to fact_scope("",0), wake peer without private session, and record relation', async t => {
  const s = setupCore(t, { socialCooldownMs: 5000 });
  const route = {
    channelPluginId: 'web',
    accountRef: 'acc-priv',
    externalConversationRef: 'conv-priv-1',
    ownerId: 'owner-1',
    audienceRef: 'pa',
    scope: 'private',
    senderRef: 'owner-1',
    bindingVersion: 1,
  };

  // 1. Private chat turn 1: pa performs private take + shared say to pb
  const sayRes = await s.signalRun('pa', [
    ({ input }) => ['take', { itemRef: input.scene.items.find(i => i.name === '贝壳').itemRef }],
    ({ input }) => ['say', { text: '你好呀，大肥鱼', targetRef: input.scene.actors.find(a => a.name === '大肥鱼').actorRef }],
    () => '已经帮您问候大肥鱼了',
  ], { route });
  assert.equal(sayRes.outcome, 'completed');
  assert.equal(sayRes.toolOutputs[0].status, 'committed');
  assert.equal(sayRes.toolOutputs[1].status, 'committed');
  const tSayId = sayRes.turnId;
  const paScope = s.core.scopeOf(tSayId);
  assert.ok(paScope.sessionId);
  assert.equal(paScope.bindingVersion, 1);

  // Verify social.spoken uses fact_scope("", 0) while private item.transferred stays bound to paScope.sessionId
  const speechFact = s.db.prepare("SELECT eventId, fs.sessionId, fs.bindingVersion FROM facts JOIN fact_scope fs USING(eventId) WHERE kind='social.spoken'").get();
  assert.equal(speechFact.sessionId, '');
  assert.equal(speechFact.bindingVersion, 0);
  const privScope = s.db.prepare("SELECT fs.sessionId, fs.bindingVersion FROM facts JOIN fact_scope fs USING(eventId) WHERE kind='item.transferred'").get();
  assert.equal(privScope.sessionId, paScope.sessionId);
  assert.equal(privScope.bindingVersion, 1);

  assert.equal(s.core.drain(), 3); // item.transferred (pa) + social.spoken (pa, pb)
  assert.equal(s.db.prepare("SELECT count(*) n FROM outbox WHERE state='NEEDS_ATTENTION'").get().n, 0);

  // pb receives heard speech in personal memories and NEVER sees pa's private item.transferred
  const pbHeard = s.core.memories('pb').find(m => m.source === 'social.spoken');
  assert.equal(pbHeard.description.status, 'heard');
  assert.equal(pbHeard.description.text, '你好呀，大肥鱼');
  assert.equal(s.core.memories('pb').some(m => m.source === 'item.transferred'), false);

  // dispatchSocialWakes wakes pb with worldCausal=true: wake_scope is (null, null, null), causal turn chain preserved
  const dw1 = s.core.dispatchSocialWakes();
  assert.equal(dw1.signaled, 1);
  assert.equal(dw1.wakes[0].recipientId, 'pb');
  const pbWakeScope = s.db.prepare('SELECT * FROM wake_scope WHERE wakeId=?').get(dw1.wakes[0].wakeId);
  assert.deepEqual({ ...pbWakeScope }, { wakeId: dw1.wakes[0].wakeId, sessionId: null, bindingVersion: null, reminderId: null });
  const pbTurn = s.db.prepare('SELECT * FROM turns WHERE turnId=?').get(dw1.wakes[0].turnId);
  assert.equal(pbTurn.parentTaskRef, tSayId);
  assert.equal(pbTurn.depth, 1);

  // pb runs queued turn, confirms no private session leakage, and records relation evidence
  let pbTurnCtx;
  await s.runQueued('pb', [
    ({ input }) => {
      assert.doesNotMatch(JSON.stringify(input), /帮我问候大肥鱼/);
      assert.ok(input.memories.some(m => m.source === 'social.spoken' && m.description.text === '你好呀，大肥鱼'));
      pbTurnCtx = { worldInstanceId: 'wi-p6', personaId: 'pb', permissionVersion: 1, turnId: pbTurn.turnId };
      s.core.relations.record(pbTurnCtx, {
        targetSubjectId: 'pa',
        eventId: pbHeard.eventId,
        evidenceId: 'h1-rel-1',
        source: 'social.spoken',
        polarity: 'positive',
        dimension: 'warmth',
        uncertain: false,
        occurredAt: pbHeard.occurredAt,
        interpretation: '主动打招呼很友善',
      });
      return '谢谢你的问候';
    },
  ]);
  assert.equal(s.core.relations.view(pbTurnCtx, 'pa').dimensions.warmth.polarity, 'positive');

  // 2. Private chat turn 2: pa calls invite -> pb wakes without private session and accepts
  s.hostMs += 6000;
  const invRes = await s.signalRun('pa', [
    ({ input }) => ['invite', {
      targetRef: input.scene.actors.find(a => a.name === '大肥鱼').actorRef,
      goalRef: input.scene.place.destinationRef,
      timeWindow: win(10000, 10600),
      text: '广场散步',
    }],
  ], { route });
  assert.equal(invRes.toolOutputs[0].state, 'open');
  s.core.drain();
  assert.equal(s.db.prepare("SELECT count(*) n FROM outbox WHERE state='NEEDS_ATTENTION'").get().n, 0);
  const invScope = s.db.prepare("SELECT fs.sessionId, fs.bindingVersion FROM facts JOIN fact_scope fs USING(eventId) WHERE kind='invitation.changed'").get();
  assert.deepEqual({ ...invScope }, { sessionId: '', bindingVersion: 0 });

  const dw2 = s.core.dispatchSocialWakes();
  assert.equal(dw2.signaled, 1);
  assert.deepEqual({ ...s.db.prepare('SELECT sessionId, bindingVersion, reminderId FROM wake_scope WHERE wakeId=?').get(dw2.wakes[0].wakeId) },
    { sessionId: null, bindingVersion: null, reminderId: null });

  const accRes = await s.runQueued('pb', [
    ({ input }) => ['respond', { invitationRef: input.scene.invitations[0].invitationRef, decision: 'accept' }],
  ]);
  assert.equal(accRes.toolOutputs[0].state, 'accepted');
  s.core.drain();

  // 3. Private chat turn 3: pa calls startJoint -> activity.started & activity.ended land in fact_scope("", 0) for both
  const startRes = await s.signalRun('pa', [
    ({ input }) => ['startJoint', { invitationRef: input.scene.invitations[0].invitationRef }],
  ], { route });
  assert.equal(startRes.toolOutputs[0].state, 'active');
  s.core.drain();
  assert.equal(s.core.advance(10600).jointCompleted, 1);
  s.core.drain();
  assert.equal(s.db.prepare("SELECT count(*) n FROM outbox WHERE state='NEEDS_ATTENTION'").get().n, 0);

  const jointScopes = s.db.prepare("SELECT fs.sessionId, fs.bindingVersion FROM facts JOIN fact_scope fs USING(eventId) WHERE kind IN ('activity.started','activity.ended')").all();
  assert.equal(jointScopes.length, 3); // 1 started + 2 ended
  assert.ok(jointScopes.every(r => r.sessionId === '' && r.bindingVersion === 0));
  assert.ok(s.core.memories('pb').some(m => m.source === 'activity.started' && m.description.action === 'joint'));
  assert.ok(s.core.memories('pb').some(m => m.source === 'activity.ended' && m.description.status === 'completed'));
});

test('H-2: core.run inspect(actorRef) + drain() succeeds with zero NEEDS_ATTENTION and allowlisted memory', async t => {
  const s = setupCore(t);
  const res = await s.signalRun('pa', [
    ({ input }) => ['inspect', { targetRef: input.scene.actors.find(a => a.name === '大肥鱼').actorRef }],
    ({ last }) => {
      assert.equal(last.status, 'inspected');
      assert.equal(last.kind, 'actor');
      assert.equal(last.name, '大肥鱼');
      assert.ok(typeof last.posture === 'string' && last.posture.length > 0);
      return '看到了大肥鱼';
    },
  ]);
  assert.equal(res.outcome, 'completed');
  assert.equal(s.core.drain(), 1);
  assert.equal(s.core.drain(), 0);
  assert.equal(s.db.prepare("SELECT count(*) n FROM outbox WHERE state='NEEDS_ATTENTION'").get().n, 0);

  const inspectedMem = s.core.memories('pa').find(m => m.source === 'perception.local' && m.description.kind === 'actor');
  assert.ok(inspectedMem);
  assert.equal(inspectedMem.description.name, '大肥鱼');
  assert.equal(inspectedMem.description.posture, res.toolOutputs[0].posture);
  assert.doesNotMatch(JSON.stringify(inspectedMem), /actorRef|personaId|pb/);
});

test('V-W15 / V-W16: empty place (views = []) environment event publishes with fact_scope("",0) and advances cleanly', async t => {
  const s = setupCore(t, { worldAgentEnabled: true, tick: 11820 });
  // Move pc out of garden so garden has ZERO actors
  await s.signalRun('pc', [
    ({ input }) => ['move', { destinationRef: input.scene.destinations.find(d => d.name === '广场').destinationRef }],
  ]);
  assert.equal(s.core.drain(), 1);
  s.core.worldAgent.registerSource({
    sourceId: 'garden-maint-1',
    kind: 'facility_maintenance',
    allowedKinds: ['blackout'],
    scopePlaceId: 'garden',
    validFrom: 10200,
    validUntil: 15000,
    allowSpawn: false,
  });
  const oppEmpty = s.core.worldAgent.createOpportunity({
    opportunityId: 'opp-empty-garden',
    naturalKey: 'nk-empty-garden',
    reasonClass: 'facility',
    scopePlaceId: 'garden',
    allowedKinds: ['blackout'],
    submitWindow: win(11800, 11990),
    effectiveWindow: win(12000, 12300),
  });
  let waRound = 0;
  const waRes = await s.core.runWorldAgent(oppEmpty.opportunityId, {
    sdk,
    synthetic: async ({ wire }) => {
      const { input } = JSON.parse(wire);
      if (++waRound === 1) {
        const pub = input.publicContext;
        return sdk.toolCall({
          name: 'proposeEvent',
          toolCallId: 'wa-empty-1',
          arguments: JSON.stringify({
            opportunityRef: pub.opportunity.opportunityRef,
            kind: 'blackout',
            sourceRef: pub.sources.find(src => src.scopeRef === pub.opportunity.scopeRef).sourceRef,
            scopeRef: pub.opportunity.scopeRef,
            effectiveWindow: win(12000, 12300),
            recoveryRef: pub.opportunity.recoveryRef,
          }),
        });
      }
      return sdk.assistantText('无人花园停电已排定');
    },
  });
  assert.equal(waRes.outcome, 'completed');
  assert.equal(waRes.proposed, true);

  assert.deepEqual(s.core.advance(12000).environment, { activated: 1, expired: 0 });
  assert.deepEqual(s.core.advance(12300).environment, { activated: 0, expired: 1 });
  assert.equal(s.core.drain(), 0);
  assert.equal(s.db.prepare("SELECT count(*) n FROM outbox WHERE state='NEEDS_ATTENTION'").get().n, 0);

  const envRows = s.db.prepare("SELECT f.eventId, f.kind, fs.sessionId, fs.bindingVersion FROM facts f JOIN fact_scope fs USING(eventId) WHERE f.kind LIKE 'environment.%'").all();
  assert.equal(envRows.length, 3);
  assert.ok(envRows.every(r => r.sessionId === '' && r.bindingVersion === 0));
  const outboxForEnv = s.db.prepare("SELECT count(*) n FROM outbox o JOIN facts f USING(eventId) WHERE f.kind LIKE 'environment.%'").get().n;
  assert.equal(outboxForEnv, 0);
  for (const pid of ['pa', 'pb', 'pc']) {
    assert.equal(s.core.memories(pid).some(m => m.source.startsWith('environment.')), false);
  }
});

test('M-3 & M-1: reconcile expires stale world_agent_turns and dispatchSocialWakes rolls back atomically on crash without CONFLICT on restart', async t => {
  const s = setupCore(t, { worldAgentEnabled: true });

  // M-3: running world_agent_turn past expiresAt becomes EXPIRED on reconcile()
  s.core.worldAgent.createOpportunity({
    opportunityId: 'opp-exp',
    naturalKey: 'nk-exp',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(10200, 10500),
    effectiveWindow: win(10600, 10900),
  });
  s.store.tx(() => {
    s.db.prepare("INSERT INTO world_agent_turns VALUES('wa-expired-1','opp-exp','opp-exp','lease-exp-1','running',?,1,1,?)")
      .run(s.hostMs - 1, s.hostMs - 100);
  });
  s.core.reconcile();
  assert.equal(s.db.prepare("SELECT state FROM world_agent_turns WHERE turnId='wa-expired-1'").get().state, 'EXPIRED');

  // M-1: crash between signal and social_wakes insert rolls back stimuli/turns atomically -> restart succeeds with zero CONFLICT
  await s.signalRun('pa', [
    ({ input }) => ['say', { text: '原子唤醒测试', targetRef: input.scene.actors.find(a => a.name === '大肥鱼').actorRef }],
  ]);
  s.core.drain();

  const beforeStimuli = s.db.prepare('SELECT count(*) n FROM stimuli').get().n;
  const beforeTurns = s.db.prepare('SELECT count(*) n FROM turns').get().n;
  const beforeWakes = s.db.prepare('SELECT count(*) n FROM social_wakes').get().n;

  s.db.exec("CREATE TEMP TRIGGER fail_social_wake BEFORE INSERT ON social_wakes BEGIN SELECT RAISE(ABORT, 'crash_before_record_wake'); END;");
  assert.equal(s.core.dispatchSocialWakes().signaled,0);
  assert.ok(s.db.prepare("SELECT 1 FROM cleanup_failures WHERE job='social-wake' AND attempts=1").get());
  assert.equal(s.db.prepare('SELECT count(*) n FROM stimuli').get().n, beforeStimuli);
  assert.equal(s.db.prepare('SELECT count(*) n FROM turns').get().n, beforeTurns);
  assert.equal(s.db.prepare('SELECT count(*) n FROM social_wakes').get().n, beforeWakes);

  // Reopen and advance clock so deadline changes -> must succeed without CONFLICT
  s.reopen(true);
  s.hostMs += 1234;
  const dw = s.core.dispatchSocialWakes();
  assert.equal(dw.signaled, 1);
  assert.equal(dw.wakes[0].outcome, 'queued');
});

test('V-W13 / V-B21: SDK listening and relationship evidence stay bound to the original participants', async t => {
  const s = setupCore(t);
  const speak = (pid, text) => s.signalRun(pid, [({ input }) => ['say', {
    text, targetRef: input.scene.actors.find(a => a.name === '大肥鱼').actorRef,
  }]]);
  s.core.setPlaceMeta('square', { acoustic: 'muffled' });
  s.core.setActorState('pc', { soundproofed: true });
  assert.equal((await speak('pa', '原始发言')).toolOutputs[0].status, 'committed');
  s.core.drain();
  const heard = s.core.memories('pb').find(m => m.source === 'social.spoken');
  assert.equal(heard.description.muffled, true);
  s.tick = 10100;
  s.core.advance(s.tick);
  s.core.setPlaceMeta('square', { acoustic: 'open' });
  s.core.setActorState('pc', { soundproofed: false });
  await s.signalRun('pc', [({ input }) => ['move', { destinationRef: input.scene.destinations[0].destinationRef }]]);
  s.reopen();
  const listen = await s.signalRun('pc', [() => ['listen', {}]]);
  assert.deepEqual(listen.toolOutputs[0].sounds, []);
  assert.equal(s.core.memories('pc').some(m => m.source === 'social.spoken'), false);
  const ack = s.core.consume(s.core.signal({ personaId: 'pb', sourceId: 'rel-test', contentRef: 'rel', deadline: s.hostMs + 60000 }));
  s.core.confirm(ack);
  const ctx = { worldInstanceId: 'wi-p6', personaId: 'pb', permissionVersion: 1, turnId: ack.turnId };
  const evidence = { targetSubjectId: 'pa', eventId: heard.eventId, evidenceId: 'heard-1', source: 'social.spoken',
    polarity: 'uncertain', dimension: 'trust', uncertain: true, occurredAt: heard.occurredAt, interpretation: '没听清楚' };
  assert.throws(() => s.core.relations.record(ctx, { ...evidence, targetSubjectId: 'pc' }), /FORBIDDEN/);
  assert.throws(() => s.core.relations.record(ctx, { ...evidence, occurredAt: 10200 }), /NEEDS_ATTENTION/);
  const prior = s.core.relations.record(ctx, evidence);
  assert.equal(s.core.relations.view(ctx, 'pc').status, 'unknown');
  await speak('pc', '另一个人的话');
  s.core.drain();
  const other = s.core.memories('pb').find(m => m.source === 'social.spoken');
  const clarification = { ...evidence, eventId: other.eventId, evidenceId: 'heard-2', occurredAt: other.occurredAt,
    targetVersion: prior.version, polarity: 'positive', uncertain: false, interpretation: '后来听清了' };
  assert.throws(() => s.core.relations.clarify(ctx, clarification), /FORBIDDEN/);
  assert.equal(s.core.relations.view(ctx, 'pa').uncertainCount, 1);
  await speak('pa', '本人澄清');
  s.core.drain();
  const clear = s.core.memories('pb').find(m => m.source === 'social.spoken');
  s.core.relations.clarify(ctx, { ...clarification, eventId: clear.eventId });
  assert.equal(s.core.relations.view(ctx, 'pa').status, 'clarified');
  assert.equal(s.db.prepare("SELECT count(*) n FROM outbox WHERE payload LIKE '%peerId%'").get().n, 0);
});

for (const planned of [false, true]) {
  test(`V-W14: ${planned ? 'planned' : 'native'} move ends only the departing participant across restart`, async t => {
    const s = setupCore(t);
    await s.signalRun('pa', [({ input }) => ['invite', { targetRef: input.scene.actors[0].actorRef,
      goalRef: input.scene.place.destinationRef, timeWindow: win(10100, 10700) }]]);
    await s.signalRun('pb', [({ input }) => ['respond', {
      invitationRef: input.scene.invitations[0].invitationRef, decision: 'accept' }]]);
    s.core.advance(10100);
    const start = await s.signalRun('pa', [({ input }) => ['startJoint', { invitationRef: input.scene.invitations[0].invitationRef }]]);
    assert.equal(start.toolOutputs[0].state, 'active');
    const garden = input => input.scene.destinations.find(d => d.name === '花园').destinationRef;
    if (planned) {
      const plan = await s.signalRun('pb', [({ input }) => ['changePlan', { operation: 'add', planRef: input.plan.planRef,
        goalRef: garden(input), timeWindow: win(10400, 10500) }]]);
      assert.equal(plan.toolOutputs[0].status, 'scheduled');
    }
    s.tick = 10400;
    const adv = s.core.advance(s.tick);
    if (planned) {
      assert.deepEqual(adv.appointments, ['completed']);
      const proof = s.db.prepare(`SELECT fact FROM plan_outcomes p JOIN world_effects e
        ON p.actionReceipt=e.receipt_id AND p.evidenceId=e.evidence_id`).get();
      assert.equal(JSON.parse(proof.fact).type, 'presence.moved');
    } else {
      const move = await s.signalRun('pb', [({ input }) => ['move', { destinationRef: garden(input) }]]);
      assert.equal(move.toolOutputs[0].to, '花园');
    }
    s.reopen();
    assert.equal(s.core.advance(10700).jointCompleted, 1);
    assert.equal(s.core.advance(10700).jointCompleted, 0);
    s.core.drain();
    const ends = id => s.core.memories(id).filter(m => m.source === 'activity.ended').map(m => m.description);
    assert.deepEqual(ends('pb'), [{ status: 'stopped', action: 'joint', goal: '广场', place: '广场', joinedAt: 10100, leftAt: 10400 }]);
    assert.deepEqual(ends('pa'), [{ status: 'completed', action: 'joint', goal: '广场', place: '广场', joinedAt: 10100, endedAt: 10700 }]);
    assert.equal(s.db.prepare("SELECT count(*) n FROM outbox WHERE state!='confirmed'").get().n, 0);
  });
}

test('V-W15: pending outage batches withhold stale light, retain the queued turn and recover before SDK read', async t => {
  const s = setupCore(t, { worldAgentEnabled: true, tick: 11960 });
  await s.signalRun('pa', [({ input }) => ['move', { destinationRef: input.scene.destinations.find(d => d.name === '书房').destinationRef }]]);
  await scheduleOutages(s, Array.from({ length: 18 }, (_, i) => ['study', win(12000 + 10 * i, 12010 + 10 * i)]));
  s.tick = 12175;
  assert.equal(s.core.advance(s.tick).pending, true);
  const attempts = s.core.stats().attempts;
  const pending = await s.signalRun('pa', [() => assert.fail('called a model with unfinished environment effects')]);
  assert.equal(pending.pending, true);
  assert.equal(s.core.stats().attempts, attempts);
  assert.deepEqual(s.core.life({ personaId: 'pa' }), { status: 'pending' });
  assert.equal(s.db.prepare("SELECT count(*) n FROM turns WHERE personaId='pa' AND state='queued'").get().n, 1);
  s.reopen(); // setupCore replays advance at the same tick.
  const read = await s.runQueued('pa', [({ input }) => {
    assert.equal(input.life.lit, false);
    assert.equal(input.scene.visibility, 'limited');
    assert.deepEqual(input.scene.items, []);
    return ['read', { itemRef: 'unavailable-in-dark' }];
  }]);
  assert.deepEqual(read.toolOutputs, [{ status: 'rejected', reasonCode: 'NOT_AVAILABLE' }]);
  assert.equal(s.db.prepare('SELECT count(*) n FROM mat_activities').get().n, 0);
  assert.deepEqual(s.core.advance(12180).environment, { activated: 0, expired: 1 });
});

async function scheduleOutages(s, windows) {
  for (let i = 0; i < windows.length; i++) {
    if (i === 9) s.hostMs += POLICY.windowMs; // Two quota windows, same explicit world clock.
    const id = `outage-${i}`;
    const [scopePlaceId, effectiveWindow] = windows[i];
    s.core.worldAgent.createOpportunity({ opportunityId: id, naturalKey: id, reasonClass: 'facility',
      scopePlaceId, allowedKinds: ['blackout'], submitWindow: win(11900, 11990), effectiveWindow });
    let round = 0;
    const result = await s.core.runWorldAgent(id, { sdk, synthetic: async ({ wire }) => {
      if (round++) return sdk.assistantText('');
      const { opportunity, sources } = JSON.parse(wire).input.publicContext;
      return sdk.toolCall({ name: 'proposeEvent', toolCallId: id, arguments: JSON.stringify({
        opportunityRef: opportunity.opportunityRef, kind: 'blackout', sourceRef: sources.find(src => src.scopeRef === opportunity.scopeRef).sourceRef,
        scopeRef: opportunity.scopeRef, effectiveWindow, recoveryRef: opportunity.recoveryRef }) });
    } });
    assert.equal(result.proposed, true);
  }
}

test('V-R10 / V-W15: a second writer advancing during a reading lease cannot grant pages beyond a pending outage', async t => {
  const s = setupCore(t, { worldAgentEnabled: true, tick: 11960 });
  s.core.worldAgent.registerSource({ sourceId: 'outdoor-light', kind: 'facility_maintenance',
    allowedKinds: ['blackout'], scopePlaceId: 'garden', validFrom: 11900, validUntil: 13000 });
  const garden = Array.from({ length: 16 }, (_, i) => ['garden', win(12021 + i, 12022 + i)]);
  await scheduleOutages(s, [...garden, ['study', win(12046, 12200)]]);
  await s.signalRun('pa', [({ input }) => ['move', { destinationRef: input.scene.destinations.find(d => d.name === '书房').destinationRef }]]);
  const read = await s.signalRun('pa', [({ input }) => ['read', { itemRef: input.scene.items.find(i => i.name === '纸书').itemRef }]]);
  assert.equal(read.toolOutputs[0].status, 'accepted');

  const options = { file: s.file, projectId: 'proj-p6', worldInstanceId: 'wi-p6', clock: () => s.hostMs };
  const writer = openStore(options);
  let interleaved = false;
  const first = openCore({ ...options, policy: POLICY, worldAgentEnabled: true, store: { ...writer, tx(fn) {
    const result = writer.tx(fn);
    // The second connection takes the writer lock between reservation and settlement.
    if (!interleaved && writer.db.prepare("SELECT 1 FROM mat_activities WHERE action='read' AND lease IS NOT NULL").get()) {
      interleaved = true;
      assert.equal(s.core.advance(12150).environment.pending, true);
    }
    return result;
  } } });
  t.after(first.close);
  assert.equal(first.advance(12020).pending, true);
  assert.equal(interleaved, true);
  assert.equal(s.db.prepare('SELECT count(*) n FROM mat_cursors').get().n, 0);
  assert.deepEqual(s.core.advance(12150).environment, { activated: 1, expired: 0 });
  const activity = s.db.prepare("SELECT status,progress,since,reasonCode FROM mat_activities WHERE personaId='pa'").get();
  assert.deepEqual({ ...activity }, { status: 'paused', progress: 1, since: 12046, reasonCode: 'TOO_DARK' });
  assert.equal(s.db.prepare("SELECT progress FROM mat_cursors WHERE personaId='pa' AND itemId='book-1'").get().progress, 1);
  const pages = s.db.prepare('SELECT fact FROM mat_effects WHERE evidenceId IS NOT NULL').all().map(row => JSON.parse(row.fact).effect.page);
  assert.deepEqual(pages, [1]);
});
