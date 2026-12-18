import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { openCore } from '../src/core.mjs';
import { openStore } from '../src/store.mjs';
import { fixturePolicy } from '../src/gate.mjs';

const win = (startAt, endAt) => ({ startAt, endAt, timeZone: 'UTC' });

export async function phase6Scenarios(sdk) {
  const policy = {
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
  let hostMs = 1000;
  let seq = 0;
  const file = resolve('phase6-sdk.sqlite');
  const open = (worldAgentEnabled = true) => {
    const store = openStore({ file, projectId: 'p6', worldInstanceId: 'w6', clock: () => hostMs });
    return openCore({
      store,
      projectId: 'p6',
      worldInstanceId: 'w6',
      policy,
      worldAgentEnabled,
      socialCooldownMs: 5000,
    });
  };

  let core = open(true);
  const tools = ['observe', 'inspect', 'move', 'read', 'listen', 'say', 'invite', 'respond', 'startJoint', 'leaveJoint', 'recall'];
  core.register({ personaId: 'pa', profile: '亚托莉', tools });
  core.register({ personaId: 'pb', profile: '大肥鱼', tools });
  core.advance(10000);
  core.seed({
    places: [
      { id: 'square', name: '广场', neighbors: ['study'], acoustic: 'open', isPrivate: false },
      { id: 'study', name: '书房', neighbors: ['square'], acoustic: 'muffled', isPrivate: false },
      { id: 'secret', name: '卧室', neighbors: ['study'], acoustic: 'open', isPrivate: true },
    ],
    actors: [
      { personaId: 'pa', name: '亚托莉', placeId: 'square' },
      { personaId: 'pb', name: '大肥鱼', placeId: 'square' },
    ],
    items: [
      { id: 'book-1', name: '纸书', placeId: 'study', kind: 'book', pages: ['p1', 'p2', 'p3', 'p4', 'p5'], contentRevision: 1 },
    ],
    sources: [
      {
        sourceId: 'maint-1',
        kind: 'facility_maintenance',
        allowedKinds: ['blackout'],
        scopePlaceId: 'study',
        validFrom: 10200,
        validUntil: 15000,
        allowSpawn: false,
      },
    ],
  });

  const runPersona = async (personaId, steps, queued = false) => {
    if (!queued) {
      const ack = core.consume(core.signal({ personaId, sourceId: `s-${++seq}`, contentRef: 'sdk-p6', deadline: hostMs + 60000 }));
      assert.equal(ack.outcome, 'queued');
      assert.ok(core.confirm(ack));
    }
    let r = 0;
    const outs = [];
    const res = await core.run(personaId, {
      sdk,
      synthetic: async ({ wire }) => {
        const { input, messages } = JSON.parse(wire);
        if (r > 0) {
          const out = messages.find(m => m.type === 'tool_call_output');
          if (out) outs.push(JSON.parse(out.output));
        }
        const fn = steps[r++];
        if (!fn) return sdk.assistantText('done');
        const act = fn(input, outs.at(-1));
        if (typeof act === 'string') return sdk.assistantText(act);
        return sdk.toolCall({ name: act[0], toolCallId: `c-${++seq}`, arguments: JSON.stringify(act[1]) });
      },
    });
    return { ...res, outs };
  };

  // 0. Inspect actorRef -> drain() -> allowlisted memory with zero NEEDS_ATTENTION
  const insp = await runPersona('pa', [
    input => ['inspect', { targetRef: input.scene.actors[0].actorRef }],
  ]);
  assert.equal(insp.outs[0].status, 'inspected');
  assert.equal(insp.outs[0].kind, 'actor');
  core.drain();
  assert.ok(core.memories('pa').some(m => m.source === 'perception.local' && m.description.kind === 'actor' && m.description.name === '大肥鱼'));

  // 1. Invite -> bounded wake -> accept -> bounded wake -> startJoint -> leaveJoint -> advance completion
  const inv = await runPersona('pa', [
    input => ['invite', {
      targetRef: input.scene.actors[0].actorRef,
      goalRef: input.scene.place.destinationRef,
      timeWindow: win(10000, 10600),
      text: '一起聊天',
    }],
  ]);
  assert.equal(inv.outs[0].state, 'open');
  core.drain();
  assert.equal(core.dispatchSocialWakes().signaled, 1);

  const acc = await runPersona('pb', [
    input => ['respond', { invitationRef: input.scene.invitations[0].invitationRef, decision: 'accept' }],
  ], true);
  assert.equal(acc.outs[0].state, 'accepted');
  core.drain();
  assert.equal(core.dispatchSocialWakes().signaled, 1);

  const started = await runPersona('pa', [
    input => ['startJoint', { invitationRef: input.scene.invitations[0].invitationRef }],
  ], true);
  assert.equal(started.outs[0].state, 'active');

  core.advance(10300);
  const left = await runPersona('pb', [
    input => ['leaveJoint', { activityRef: input.scene.jointActivities[0].activityRef }],
  ]);
  assert.equal(left.outs[0].leftAt, 10300);

  assert.equal(core.advance(10600).jointCompleted, 1);
  core.drain();
  assert.equal(core.memories('pa').find(m => m.source === 'activity.ended').description.endedAt, 10600);
  assert.equal(core.memories('pb').find(m => m.source === 'activity.ended').description.leftAt, 10300);

  // 2. Move to muffled study -> muffled say -> relation uncertain -> clarifyRelation -> verified isolated
  for (const pid of ['pa', 'pb']) {
    await runPersona(pid, [input => ['move', { destinationRef: input.scene.destinations.find(d => d.name === '书房').destinationRef }]]);
  }
  await runPersona('pa', [input => ['say', { text: '先休息吧', targetRef: input.scene.actors[0].actorRef }]]);
  core.drain();
  hostMs += 6000;
  assert.equal(core.dispatchSocialWakes().signaled, 1);
  await runPersona('pb', [input => {
    const cogHeard = input.memories.find(m => m.source === 'social.spoken' && m.description.muffled);
    assert.equal(cogHeard.description.uncertain, true);
    return '';
  }], true);

  const muffledHeard = core.memories('pb').find(m => m.source === 'social.spoken' && m.description.muffled);
  assert.equal(muffledHeard.description.muffled, true);

  // Record uncertain relation & clarify after open speech
  const ctxWakeB = core.signal({ personaId: 'pb', sourceId: 'rel-check', contentRef: 'rel', deadline: hostMs + 60000 });
  const ctxAckB = core.consume(ctxWakeB);
  core.confirm(ctxAckB);
  const ctxB = { worldInstanceId: 'w6', personaId: 'pb', permissionVersion: 1, turnId: ctxAckB.turnId };
  const rec = core.relations.record(ctxB, {
    targetSubjectId: 'pa',
    eventId: muffledHeard.eventId,
    evidenceId: 'sdk-ev-1',
    source: 'social.spoken',
    polarity: 'uncertain',
    dimension: 'trust',
    uncertain: true,
    occurredAt: muffledHeard.occurredAt,
    interpretation: '隔音没听清',
  });
  await runPersona('pb', [() => '']);

  core.setPlaceMeta('study', { acoustic: 'open' });
  await runPersona('pa', [input => ['say', { text: '我是说先看书', targetRef: input.scene.actors[0].actorRef }]]);
  core.drain();
  const clearHeard = core.memories('pb').find(m => m.source === 'social.spoken' && !m.description.muffled);
  const clar = core.relations.clarify(ctxB, {
    targetSubjectId: 'pa',
    targetVersion: rec.version,
    eventId: clearHeard.eventId,
    evidenceId: 'sdk-ev-2',
    source: 'social.spoken',
    polarity: 'positive',
    dimension: 'trust',
    occurredAt: clearHeard.occurredAt,
    interpretation: '听清了，误会解除',
  });
  assert.equal(clar.clarifiedVersion, rec.version);
  const relB = core.relations.view(ctxB, 'pa');
  assert.equal(relB.status, 'clarified');
  assert.equal(relB.evidence.length, 2);

  // Zero cross-subject leakage from pa's context
  const ctxWakeA = core.signal({ personaId: 'pa', sourceId: 'rel-check-a', contentRef: 'rel', deadline: hostMs + 60000 });
  const ctxAckA = core.consume(ctxWakeA);
  core.confirm(ctxAckA);
  const ctxA = { worldInstanceId: 'w6', personaId: 'pa', permissionVersion: 1, turnId: ctxAckA.turnId };
  assert.equal(core.relations.view(ctxA, 'pb').status, 'unknown');
  await runPersona('pa', [() => '']);

  // 3. Reading + World Agent no_proposal + blackout via Penguin SDK
  core.advance(11820);
  await runPersona('pa', [input => ['read', { itemRef: input.scene.items.find(i => i.name === '纸书').itemRef }]]);

  const oppNo = core.worldAgent.createOpportunity({
    opportunityId: 'sdk-opp-no',
    naturalKey: 'sdk-nk-no',
    reasonClass: 'ambient',
    scopePlaceId: 'square',
    allowedKinds: ['blackout'],
    submitWindow: win(11800, 11990),
    effectiveWindow: win(12000, 12300),
  });
  const noRes = await core.runWorldAgent(oppNo.opportunityId, {
    sdk,
    synthetic: async ({ wire }) => {
      const { input, tools: waTools } = JSON.parse(wire);
      assert.deepEqual(waTools.map(t => t.name), ['proposeEvent']);
      assert.doesNotMatch(JSON.stringify(input.publicContext), /卧室|亚托莉|\bpa\b/);
      return sdk.assistantText('无提案');
    },
  });
  assert.equal(noRes.outcome, 'no_proposal');

  const oppYes = core.worldAgent.createOpportunity({
    opportunityId: 'sdk-opp-yes',
    naturalKey: 'sdk-nk-yes',
    reasonClass: 'facility',
    scopePlaceId: 'study',
    allowedKinds: ['blackout'],
    submitWindow: win(11800, 11990),
    effectiveWindow: win(12000, 12300),
  });
  let waRound = 0;
  const yesRes = await core.runWorldAgent(oppYes.opportunityId, {
    sdk,
    synthetic: async ({ wire }) => {
      const { input } = JSON.parse(wire);
      if (++waRound === 1) {
        const pub = input.publicContext;
        return sdk.toolCall({
          name: 'proposeEvent',
          toolCallId: 'sdk-wa-1',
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
      return sdk.assistantText('停电已排定');
    },
  });
  assert.equal(yesRes.outcome, 'completed');
  assert.equal(yesRes.proposed, true);

  assert.deepEqual(core.advance(12000).environment, { activated: 1, expired: 0 });
  assert.deepEqual(core.advance(12300).environment, { activated: 0, expired: 1 });
  core.drain();
  const attemptsBeforeReopen = core.stats().attempts;
  core.close();

  // Restart check: no_proposal is not re-asked, reading paused at 3 pages without auto-resume
  core = open(true);
  assert.equal((await core.runWorldAgent('sdk-opp-no', { sdk, synthetic: async () => { throw Error('re-asked'); } })).outcome, 'idle');
  await runPersona('pa', [input => {
    assert.equal(input.life.lit, true);
    assert.equal(input.life.activity.status, 'paused');
    assert.equal(input.life.activity.progress, 3);
    assert.equal(input.life.activity.reasonCode, 'TOO_DARK');
    return '停电结束后没有自动继续';
  }]);
  core.close();

  const verifyStore = openStore({ file, projectId: 'p6', worldInstanceId: 'w6' });
  const counts = {
    facts: verifyStore.db.prepare('SELECT count(*) n FROM facts').get().n,
    envScopes: verifyStore.db.prepare("SELECT count(*) n FROM facts f JOIN fact_scope fs USING(eventId) WHERE f.kind LIKE 'environment.%' AND fs.sessionId='' AND fs.bindingVersion=0").get().n,
    relRows: verifyStore.db.prepare('SELECT count(*) n FROM relationship_evidence').get().n,
    attemptsBeforeReopen,
  };
  verifyStore.close();
  assert.equal(counts.envScopes, 3);
  assert.equal(counts.relRows, 2);
  console.log('phase6 multi-actor + world-agent', counts);
}
