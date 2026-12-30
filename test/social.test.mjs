import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { material } from '../src/material.mjs';
import { planning } from '../src/planning.mjs';
import { createWorld } from '../src/world.mjs';
import { createSocial } from '../src/social.mjs';
import { lifeDefinition, validLife } from '../src/life-tools.mjs';

const worldInstanceId = 'wi-social-1';
const win = (startAt, endAt) => ({ startAt, endAt, timeZone: 'UTC' });
const call = (callId, name, args = {}) => ({ callId, name, args });

function fixture(t, { file = false, placeOverrides = {}, actorOverrides = {} } = {}) {
  let path = ':memory:';
  if (file) {
    const dir = mkdtempSync(join(tmpdir(), 'ema-social-'));
    path = join(dir, 'social.sqlite');
    t.after(() => rmSync(dir, { recursive: true, force: true }));
  }
  const f = { host: 100, tick: 1000, path };
  const open = () => {
    const store = openStore({ file: path, projectId: 'proj-s', worldInstanceId, clock: () => f.host });
    const people = runtime(store);
    const clock = () => f.tick;
    const shared = { ...store, clock, person: people.person };
    const events = delivery(shared);
    const published = [];
    const publish = (e, views) => {
      assert.equal(store.db.isTransaction, true);
      published.push({ e, views });
      events.publish(e, views);
    };
    const body = material({ ...shared, publish });
    const plans = planning({ ...shared, publish });
    const social = createSocial({ ...shared, body, publish });
    const world = createWorld({ ...shared, body, plans, social, publish, authorize: c => !!people.person(c.personaId)?.enabled });
    Object.assign(f, { ...store, people, events, body, plans, social, world, published });
  };
  open();
  t.after(() => f.close());

  const actorDefs = [
    { personaId: 'pa', name: '亚托莉', placeId: 'square', ...actorOverrides.pa },
    { personaId: 'pb', name: '大肥鱼', placeId: 'square', ...actorOverrides.pb },
    { personaId: 'pc', name: '小夏', placeId: 'garden', ...actorOverrides.pc },
  ];
  for (const a of actorDefs) {
    f.people.register({
      personaId: a.personaId,
      profile: `${a.name}\n测试角色`,
      tools: ['observe', 'inspect', 'move', 'take', 'put', 'listen', 'say', 'invite', 'respond', 'startJoint', 'leaveJoint', 'sleep', 'controlActivity'],
    });
  }
  const places = [
    { id: 'square', name: '广场', neighbors: ['garden', 'study'], acoustic: 'open', isPrivate: false, ...placeOverrides.square },
    { id: 'garden', name: '花园', neighbors: ['square'], acoustic: 'open', isPrivate: false, ...placeOverrides.garden },
    { id: 'study', name: '书房', neighbors: ['square'], acoustic: 'muffled', isPrivate: true, ...placeOverrides.study },
  ];
  f.world.seed({
    places,
    actors: actorDefs,
    items: [{ id: 'bench-1', name: '长椅', placeId: 'square' }],
  });
  let seq = 0;
  f.ctx = (personaId, overrides = {}) => ({
    worldInstanceId,
    subjectKind: 'persona',
    subjectId: personaId,
    personaId,
    turnId: `turn-${personaId}-${overrides.turn ?? 1}`,
    rootEventId: `root-${personaId}`,
    runtimeGeneration: 1,
    permissionVersion: 1,
    leaseId: `lease-${personaId}`,
    attemptId: `attempt-${++seq}`,
    expiresAt: 100000,
    ...overrides,
  });
  f.act = (c, name, args, hook) => f.world.dispatch(c, call(`call-${++seq}`, name, args), hook);
  f.reopen = () => { f.close(); open(); };
  return f;
}

test('life-tools Phase 6 schemas validate strictly and isolate proposeEvent', () => {
  assert.ok(lifeDefinition('listen'));
  assert.ok(lifeDefinition('say'));
  assert.ok(lifeDefinition('invite'));
  assert.ok(lifeDefinition('respond'));
  assert.ok(lifeDefinition('startJoint'));
  assert.ok(lifeDefinition('leaveJoint'));
  assert.equal(lifeDefinition('proposeEvent'), undefined);
  assert.equal(lifeDefinition('proposeEvent', 'persona'), undefined);
  assert.ok(lifeDefinition('proposeEvent', 'world_agent'));
  assert.equal(lifeDefinition('say', 'world_agent'), undefined);
  assert.equal(lifeDefinition('move', 'world_agent'), undefined);

  assert.equal(validLife('listen', {}), true);
  assert.equal(validLife('listen', { directionRef: 'exit-1' }), true);
  assert.equal(validLife('listen', { directionRef: '' }), false);
  assert.equal(validLife('say', { text: '你好' }), true);
  assert.equal(validLife('say', { text: '你好', targetRef: 'peer-1' }), true);
  assert.equal(validLife('say', { text: '   ' }), false);
  assert.equal(validLife('say', { text: 'a'.repeat(257) }), false);
  assert.equal(validLife('invite', { targetRef: 'p1', goalRef: 'g1', timeWindow: win(10, 20) }), true);
  assert.equal(validLife('invite', { targetRef: 'p1', goalRef: 'g1', timeWindow: win(20, 20) }), false);
  assert.equal(validLife('invite', { targetRef: 'p1', goalRef: 'g1', timeWindow: win(10, 20), invitationRef: 'inv-1', text: '改时间' }), true);
  assert.equal(validLife('respond', { invitationRef: 'inv-1', decision: 'accept' }), true);
  assert.equal(validLife('respond', { invitationRef: 'inv-1', decision: 'accept', timeWindow: win(10, 20) }), false);
  assert.equal(validLife('respond', { invitationRef: 'inv-1', decision: 'reschedule' }), false);
  assert.equal(validLife('respond', { invitationRef: 'inv-1', decision: 'reschedule', timeWindow: win(30, 40) }), true);
  assert.equal(validLife('startJoint', { invitationRef: 'inv-1' }), true);
  assert.equal(validLife('leaveJoint', { activityRef: 'act-1' }), true);

  const validProposal = {
    opportunityRef: 'opp-1', kind: 'blackout', sourceRef: 'src-1',
    scopeRef: 'scope-1', effectiveWindow: win(100, 200), recoveryRef: 'rec-1',
  };
  assert.equal(validLife('proposeEvent', validProposal), false);
  assert.equal(validLife('proposeEvent', validProposal, 'persona'), false);
  assert.equal(validLife('proposeEvent', validProposal, 'world_agent'), true);
  assert.equal(validLife('proposeEvent', { ...validProposal, effectiveWindow: win(200, 100) }, 'world_agent'), false);
  assert.equal(validLife('say', { text: 'hi' }, 'world_agent'), false);
});

test('V-W12 / V-B18: encounter, missed connection, silence, and zero private leakage', t => {
  const f = fixture(t);
  const a = f.ctx('pa'), b = f.ctx('pb'), c = f.ctx('pc');

  // C is alone in garden: snapshot preserves original shape without actors/invitations keys
  const soloView = f.world.snapshot(c);
  assert.equal(soloView.actors, undefined);
  assert.equal(soloView.invitations, undefined);
  assert.equal(soloView.jointActivities, undefined);

  // Helper: collect *Ref values, ensure no personaId key anywhere, and strip cryptographic *Ref/version fields before regex check
  const assertNoPrivateLeak = (obj, extraPattern = /pb|pa|pc|turn-|lease-/) => {
    const refs = [];
    const walk = node => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      assert.equal(Object.hasOwn(node, 'personaId'), false);
      for (const [k, v] of Object.entries(node)) {
        if (k.endsWith('Ref') && typeof v === 'string') refs.push(v);
        walk(v);
      }
    };
    walk(obj);
    assert.ok(refs.length > 0);
    for (const r of refs) {
      assert.ok(!['pa', 'pb', 'pc'].includes(r));
    }
    const stripped = JSON.stringify(obj, (k, v) => (k === 'version' || k.endsWith('Ref')) ? undefined : v);
    assert.doesNotMatch(stripped, extraPattern);
  };

  // M1: A and B are both in square -> A sees scoped actorRef for B, never personaId/private state
  const viewA = f.world.snapshot(a);
  assert.equal(viewA.actors.length, 1);
  assert.equal(viewA.actors[0].name, '大肥鱼');
  assert.equal(viewA.actors[0].posture, 'present');
  assertNoPrivateLeak(viewA);

  const inspected = f.act(a, 'inspect', { targetRef: viewA.actors[0].actorRef });
  assert.equal(inspected.visible.status, 'inspected');
  assert.equal(inspected.visible.kind, 'actor');
  assert.equal(inspected.visible.name, '大肥鱼');
  assert.equal(inspected.visible.posture, 'present');
  assert.equal(inspected.visible.hunger, undefined);

  // M3: Co-located silence produces zero speech/relation facts
  assert.equal(f.published.length, 0);

  // M2: B leaves square before A's directed say/inspect/invite commits -> NOT_AVAILABLE, no destination leak, no broadcast
  const stalePeerRef = viewA.actors[0].actorRef;
  const gardenExit = f.world.snapshot(b).destinations.find(d => d.name === '花园');
  const missedSay = f.act(a, 'say', { text: '早安', targetRef: stalePeerRef }, () => {
    assert.equal(f.act(b, 'move', { destinationRef: gardenExit.destinationRef }).visible.status, 'committed');
  });
  assert.deepEqual(missedSay.visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE', reasonHint: '当前现场无法向这个对象传话。' });
  assert.deepEqual(f.act(a, 'inspect', { targetRef: stalePeerRef }).visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.deepEqual(f.act(a, 'invite', {
    targetRef: stalePeerRef,
    goalRef: viewA.place.destinationRef,
    timeWindow: win(2000, 2600),
  }).visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE', reasonHint: '当前现场无法向这个对象发出邀请。' });

  // Only B's move event was published; zero social.spoken events
  assert.equal(f.published.filter(p => p.e.type === 'social.spoken').length, 0);
  const afterA = f.world.snapshot(a);
  assert.equal(afterA.actors, undefined);
  assertNoPrivateLeak(afterA, /大肥鱼|pb|pa|pc|turn-|lease-/);
});

test('V-W13 / V-B19: say vs hearing separation, acoustic boundaries, frozen views on delayed drain', t => {
  // Put pa, pb, pc in square; pc is in an isolated subzone
  const f = fixture(t, {
    placeOverrides: { square: { isolatedZone: 'booth', isolatedActors: ['pc'] } },
    actorOverrides: { pc: { placeId: 'square' } },
  });
  // Add pd who is sleeping in square
  f.people.register({ personaId: 'pd', profile: '小眠', tools: ['observe', 'sleep'] });
  f.tx(() => {
    f.db.prepare('INSERT INTO world_actors(id, place) VALUES(?,?)').run('pd', 'square');
    f.db.prepare('INSERT INTO mat_bodies VALUES(?,?,1,?,1800,1800,1800)').run('pd', 1, 1000);
    f.db.prepare('INSERT INTO social_actors VALUES(?,?)').run('pd', '小眠');
    f.db.prepare('INSERT INTO social_actor_state VALUES(?,0,0,NULL,0)').run('pd');
  });

  const a = f.ctx('pa'), b = f.ctx('pb'), c = f.ctx('pc'), d = f.ctx('pd');
  assert.equal(f.act(d, 'sleep', { duration: 100 }).outcome, 'accepted');
  f.tick = 1040; // pd is asleep (>30s preparation)
  assert.equal(f.body.advance(), 1); // preparing -> asleep at 1030

  const viewA = f.world.snapshot(a);
  // A sees B (present) and D (sleeping), does NOT see C (in isolatedZone 'booth')
  assert.deepEqual(viewA.actors.map(x => [x.name, x.posture]), [['大肥鱼', 'present'], ['小眠', 'sleeping']]);
  const refB = viewA.actors.find(x => x.name === '大肥鱼').actorRef;

  const spoken = f.act(a, 'say', { text: '广场集合啦', targetRef: refB });
  assert.equal(spoken.outcome, 'committed');
  assert.deepEqual(spoken.visible, {
    status: 'committed', action: 'say', place: '广场', text: '广场集合啦', target: '大肥鱼',
  });

  // Exactly 1 social.spoken event; frozen views include only A (speaker) and B (present, awake, same zone)
  const speechEvents = f.published.filter(p => p.e.type === 'social.spoken');
  assert.equal(speechEvents.length, 1);
  assert.deepEqual(speechEvents[0].views.map(v => v.recipientRef), ['pa', 'pb']);

  // Delay drain: move C out of isolatedZone into main zone, wake D -> replay/drain still must NOT recompute audience!
  f.social.setActorState('pc', { isolatedZone: null });
  f.social.setActorState('pd', { asleep: false });
  assert.equal(f.act(d, 'controlActivity', { activityRef: f.body.snapshot(d).activity.activityRef, operation: 'cancel' }).outcome, 'committed');

  f.events.drain();
  assert.equal(f.events.drain(), 0);

  const memA = f.events.memories('pa').filter(m => m.source === 'social.spoken');
  const memB = f.events.memories('pb').filter(m => m.source === 'social.spoken');
  const memC = f.events.memories('pc').filter(m => m.source === 'social.spoken');
  const memD = f.events.memories('pd').filter(m => m.source === 'social.spoken');
  assert.equal(memA.length, 1);
  assert.deepEqual(memA[0].description, { status: 'committed', action: 'say', place: '广场', text: '广场集合啦', target: '大肥鱼' });
  assert.equal(memB.length, 1);
  assert.deepEqual(memB[0].description, { status: 'heard', speaker: '亚托莉', place: '广场', text: '广场集合啦', muffled: false, directed: true });
  assert.equal(memC.length, 0);
  assert.equal(memD.length, 0);

  // Adjacent listen through wall: C moves to garden and listens toward square -> muffled without identifying speaker
  const gardenExit = f.world.snapshot(c).destinations.find(x => x.name === '花园');
  f.act(c, 'move', { destinationRef: gardenExit.destinationRef });
  const cSnap = f.world.snapshot(c);
  const backToSquare = cSnap.destinations.find(x => x.name === '广场');
  assert.deepEqual(f.act(c, 'listen', { directionRef: backToSquare.destinationRef }).visible.sounds, []);
  assert.equal(f.act(a, 'say', { text: '现在在隔壁' }).outcome, 'committed');
  const listened = f.act(c, 'listen', { directionRef: backToSquare.destinationRef });
  assert.equal(listened.receiptId !== null, true);
  assert.equal(listened.commandId, undefined); // read-only query!
  assert.equal(listened.visible.status, 'listened');
  assert.equal(listened.visible.sounds.length, 1);
  assert.equal(listened.visible.sounds[0].text, '现在在隔壁');
  assert.equal(listened.visible.sounds[0].muffled, true);
  assert.equal(listened.visible.sounds[0].speaker, undefined);

  // Soundproof place: speaker commits, listeners receive nothing
  f.social.setPlaceMeta('square', { acoustic: 'soundproof' });
  const silentSay = f.act(a, 'say', { text: '隔音测试' });
  assert.equal(silentSay.outcome, 'committed');
  f.events.drain();
  assert.equal(f.events.memories('pb').filter(m => m.source === 'social.spoken').length, 2);
});

test('V-W14 / V-B20: invitation version machine, stale rejections, decline neutrality & joint intervals', t => {
  const f = fixture(t, { file: true });
  let a = f.ctx('pa', { turn: 1 }), b = f.ctx('pb', { turn: 1 });

  // 1. A invites B -> revision 1 (open), does NOT create any plan/appointment for B
  const viewA1 = f.world.snapshot(a);
  const inv1 = f.act(a, 'invite', {
    targetRef: viewA1.actors[0].actorRef,
    goalRef: viewA1.place.destinationRef,
    timeWindow: win(9000, 9600),
    text: '一起散步吧',
  });
  assert.equal(inv1.outcome, 'committed');
  assert.equal(inv1.visible.revision, 1);
  assert.equal(inv1.visible.state, 'open');
  assert.equal(f.db.prepare('SELECT count(*) n FROM appointments').get().n, 0);

  // 2. B reschedules -> revision 1 becomes superseded, revision 2 created as open
  const viewB1 = f.world.snapshot(b);
  assert.equal(viewB1.invitations.length, 1);
  const bInvRef1 = viewB1.invitations[0].invitationRef;
  const resched = f.act(b, 'respond', {
    invitationRef: bInvRef1,
    decision: 'reschedule',
    timeWindow: win(9200, 9800),
  });
  assert.equal(resched.outcome, 'committed');
  assert.equal(resched.visible.revision, 2);
  assert.equal(resched.visible.state, 'open');

  // Late response to revision 1 -> STALE_VERSION
  assert.deepEqual(f.act(b, 'respond', { invitationRef: bInvRef1, decision: 'accept' }).visible, {
    status: 'rejected', reasonCode: 'STALE_VERSION',
  });

  // 3. A accepts revision 2 -> revision 2 becomes accepted
  a = f.ctx('pa', { turn: 2 });
  const aView2 = f.world.snapshot(a);
  const aInvRef2 = aView2.invitations[0].invitationRef;
  const acc2 = f.act(a, 'respond', { invitationRef: aInvRef2, decision: 'accept' });
  assert.equal(acc2.visible.revision, 2);
  assert.equal(acc2.visible.state, 'accepted');

  // 4. A reschedules accepted revision 2 to [10000, 10600) -> revision 3 (open); old accepted NEVER migrates!
  const bView2 = f.world.snapshot(b);
  const bInvRef2 = bView2.invitations[0].invitationRef; // stale once A reschedules
  const inv3 = f.act(a, 'invite', {
    targetRef: aView2.actors[0].actorRef,
    goalRef: aView2.place.destinationRef,
    timeWindow: win(10000, 10600),
    invitationRef: acc2.visible.invitationRef,
  });
  assert.equal(inv3.visible.revision, 3);
  assert.equal(inv3.visible.state, 'open');

  // B's late response on revision 2 -> STALE_VERSION
  assert.deepEqual(f.act(b, 'respond', { invitationRef: bInvRef2, decision: 'accept' }).visible, {
    status: 'rejected', reasonCode: 'STALE_VERSION',
  });

  // Cannot startJoint on revision 3 before B accepts revision 3
  f.tick = 10000;
  assert.deepEqual(f.act(a, 'startJoint', { invitationRef: inv3.visible.invitationRef }).visible, {
    status: 'rejected', reasonCode: 'NOT_AVAILABLE',
  });

  // B accepts revision 3
  b = f.ctx('pb', { turn: 2 });
  const bView3 = f.world.snapshot(b);
  const acc3 = f.act(b, 'respond', { invitationRef: bView3.invitations[0].invitationRef, decision: 'accept' });
  assert.equal(acc3.visible.revision, 3);
  assert.equal(acc3.visible.state, 'accepted');

  // Reopen DB to verify persistence across restart
  f.reopen();
  a = f.ctx('pa', { turn: 3 });
  b = f.ctx('pb', { turn: 3 });

  // 5. Start joint activity at 10000 -> accepted / active (NOT completed)
  const started = f.act(a, 'startJoint', { invitationRef: f.world.snapshot(a).invitations[0].invitationRef });
  assert.equal(started.outcome, 'accepted');
  assert.equal(started.visible.state, 'active');
  const activityId = started.activityId;
  assert.equal(f.social.jointOf(activityId).activity.state, 'active');

  // 6. B leaves at midpoint (10300); A continues to 10600
  f.tick = 10300;
  const bSnap = f.world.snapshot(b);
  assert.equal(bSnap.jointActivities.length, 1);
  const left = f.act(b, 'leaveJoint', { activityRef: bSnap.jointActivities[0].activityRef });
  assert.equal(left.outcome, 'committed');
  assert.equal(left.visible.leftAt, 10300);
  assert.equal(left.evidenceIds.length, 1);

  // B cannot leave twice
  assert.deepEqual(f.act(b, 'leaveJoint', { activityRef: bSnap.jointActivities[0].activityRef }).visible, {
    status: 'rejected', reasonCode: 'NOT_AVAILABLE',
  });

  // Activity is still active for A until 10600
  assert.equal(f.social.jointOf(activityId).activity.state, 'active');
  assert.equal(f.social.advance(10599), 0);

  f.tick = 10600;
  assert.equal(f.social.advance(10600), 1);
  assert.equal(f.social.advance(10600), 0); // idempotent

  const finalJoint = f.social.jointOf(activityId);
  assert.equal(finalJoint.activity.state, 'completed');
  const pA = finalJoint.participants.find(p => p.personaId === 'pa');
  const pB = finalJoint.participants.find(p => p.personaId === 'pb');
  assert.equal(pA.state, 'completed');
  assert.equal(pA.leftAt, null);
  assert.equal(pB.state, 'left');
  assert.equal(pB.leftAt, 10300);
  assert.notEqual(pA.endEvidenceId, pB.endEvidenceId);

  f.events.drain();
  const memA = f.events.memories('pa').filter(m => m.source === 'activity.ended');
  const memB = f.events.memories('pb').filter(m => m.source === 'activity.ended');
  assert.equal(memA.length, 1);
  assert.equal(memA[0].description.status, 'completed');
  assert.equal(memA[0].description.endedAt, 10600);
  assert.equal(memB.length, 1);
  assert.equal(memB[0].description.status, 'stopped');
  assert.equal(memB[0].description.leftAt, 10300);

  // 7. Decline branch: legal, zero negative relationship penalty
  const declineInv = f.act(a, 'invite', {
    targetRef: f.world.snapshot(a).actors[0].actorRef,
    goalRef: f.world.snapshot(a).place.destinationRef,
    timeWindow: win(11000, 11200),
  });
  const declined = f.act(b, 'respond', {
    invitationRef: f.world.snapshot(b).invitations.find(i => i.revision === 1 && i.state === 'open').invitationRef,
    decision: 'decline',
  });
  assert.equal(declined.visible.state, 'declined');
});

test('social idempotency, conflict, beforeCommit startJoint race, and duplicate-key rejection', t => {
  const f = fixture(t);
  const a = f.ctx('pa'), b = f.ctx('pb');
  const viewA = f.world.snapshot(a);
  const refB = viewA.actors[0].actorRef;

  // Idempotent replay & CONFLICT on say
  const req = call('say-1', 'say', { text: '一起去花园吗', targetRef: refB });
  const r1 = f.world.dispatch(a, req);
  assert.equal(r1.outcome, 'committed');
  const r2 = f.world.dispatch(a, req);
  assert.equal(r2.replayed, true);
  assert.equal(r2.receiptId, r1.receiptId);
  assert.deepEqual(f.world.dispatch(a, call('say-1', 'say', { text: '换句话', targetRef: refB })).visible, {
    status: 'rejected', reasonCode: 'CONFLICT',
  });

  // Invite for adjacent exit '花园'; B accepts; B moves away during beforeCommit of startJoint -> NOT_AVAILABLE
  const garden = viewA.destinations.find(d => d.name === '花园');
  const inv = f.act(a, 'invite', {
    targetRef: refB,
    goalRef: garden.destinationRef,
    timeWindow: win(2000, 2600),
  });
  const bView = f.world.snapshot(b);
  assert.equal(f.act(b, 'respond', { invitationRef: bView.invitations[0].invitationRef, decision: 'accept' }).visible.state, 'accepted');

  // Before startAt (tick=1000 < 2000) -> NOT_AVAILABLE
  assert.deepEqual(f.act(a, 'startJoint', { invitationRef: inv.visible.invitationRef }).visible, {
    status: 'rejected', reasonCode: 'NOT_AVAILABLE',
  });

  // Both move to garden at 2000, but B leaves right before commit -> NOT_AVAILABLE
  f.tick = 2000;
  f.act(a, 'move', { destinationRef: garden.destinationRef });
  f.act(b, 'move', { destinationRef: bView.destinations.find(d => d.name === '花园').destinationRef });
  const aAtGarden = f.world.snapshot(a);
  const racedStart = f.act(a, 'startJoint', { invitationRef: aAtGarden.invitations[0].invitationRef }, () => {
    const bAtGarden = f.world.snapshot(b);
    f.act(b, 'move', { destinationRef: bAtGarden.destinations.find(d => d.name === '广场').destinationRef });
  });
  assert.deepEqual(racedStart.visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.equal(f.db.prepare('SELECT count(*) n FROM joint_activities').get().n, 0);
});

test('M-4 / H-1: cannot reschedule after startJoint, item-goal missing rejects startJoint, and social events carry worldShared without sessionId', t => {
  const f = fixture(t);
  const a = f.ctx('pa', { sessionId: 'sess-private-pa', bindingVersion: 7 });
  const b = f.ctx('pb', { sessionId: 'sess-private-pb', bindingVersion: 9 });
  const c = f.ctx('pc');

  // 1. Place-goal invitation accepted & started -> reschedule on accepted revision must reject with CONFLICT
  const viewA = f.world.snapshot(a);
  const refB = viewA.actors[0].actorRef;
  const invRes = f.act(a, 'invite', {
    targetRef: refB,
    goalRef: viewA.place.destinationRef,
    timeWindow: win(2000, 2600),
  });
  assert.equal(invRes.outcome, 'committed');

  const viewB = f.world.snapshot(b);
  const accRes = f.act(b, 'respond', {
    invitationRef: viewB.invitations[0].invitationRef,
    decision: 'accept',
  });
  assert.equal(accRes.visible.state, 'accepted');

  f.tick = 2000;
  const started = f.act(a, 'startJoint', {
    invitationRef: f.world.snapshot(a).invitations[0].invitationRef,
  });
  assert.equal(started.outcome, 'accepted');

  // Rescheduling the accepted invitation that already spawned a joint activity -> CONFLICT
  const afterStartA = f.world.snapshot(a);
  const reschedAfterJoint = f.act(a, 'invite', {
    targetRef: afterStartA.actors[0].actorRef,
    goalRef: afterStartA.place.destinationRef,
    timeWindow: win(3000, 3600),
    invitationRef: afterStartA.invitations[0].invitationRef,
  });
  assert.deepEqual(reschedAfterJoint.visible, { status: 'rejected', reasonCode: 'CONFLICT' });
  assert.equal(f.db.prepare("SELECT count(*) n FROM world_invitations WHERE state='superseded'").get().n, 0);

  // Verify H-1: social events have worldShared=true & no sessionId/bindingVersion; joint_activities has NULL sessionId/bindingVersion
  const jaRow = f.social.jointOf(started.activityId).activity;
  assert.equal(jaRow.sessionId, null);
  assert.equal(jaRow.bindingVersion, null);

  // Also trigger say & leaveJoint & advance to cover all 4 social event types
  assert.equal(f.act(a, 'say', { text: '开始活动啦' }).outcome, 'committed');
  assert.equal(f.act(b, 'leaveJoint', { activityRef: f.world.snapshot(b).jointActivities[0].activityRef }).outcome, 'committed');
  f.tick = 2600;
  assert.equal(f.social.advance(2600), 1);

  const socialEvents = f.published
    .map(p => p.e)
    .filter(e => ['social.spoken', 'invitation.changed', 'activity.started', 'activity.ended'].includes(e.type));
  assert.equal(socialEvents.length, 6); // invite, accept, startJoint, say, leaveJoint, advance(pa)
  for (const e of socialEvents) {
    assert.equal(e.worldShared, true);
    assert.equal(e.sessionId, undefined);
    assert.equal(e.bindingVersion, undefined);
  }

  // 2. Item-goal invitation: item taken away before startJoint -> NOT_AVAILABLE
  f.tick = 4000;
  const a2 = f.ctx('pa', { turn: 2 });
  const b2 = f.ctx('pb', { turn: 2 });
  const snapA2 = f.world.snapshot(a2);
  const bench = snapA2.items.find(i => i.name === '长椅');
  const itemInv = f.act(a2, 'invite', {
    targetRef: snapA2.actors[0].actorRef,
    goalRef: bench.itemRef,
    timeWindow: win(5000, 5600),
  });
  assert.equal(itemInv.outcome, 'committed');

  const snapB2 = f.world.snapshot(b2);
  const openItemInv = snapB2.invitations.find(i => i.goal === '长椅');
  assert.equal(f.act(b2, 'respond', { invitationRef: openItemInv.invitationRef, decision: 'accept' }).visible.state, 'accepted');

  // C walks into square, takes 长椅, and carries it back to garden
  const toSquare = f.world.snapshot(c).destinations.find(d => d.name === '广场');
  assert.equal(f.act(c, 'move', { destinationRef: toSquare.destinationRef }).outcome, 'committed');
  const cInSquare = f.world.snapshot(c);
  const benchForC = cInSquare.items.find(i => i.name === '长椅');
  assert.equal(f.act(c, 'take', { itemRef: benchForC.itemRef }).outcome, 'committed');
  const backGarden = f.world.snapshot(c).destinations.find(d => d.name === '花园');
  assert.equal(f.act(c, 'move', { destinationRef: backGarden.destinationRef }).outcome, 'committed');

  // At startAt=5000, item is neither on square floor nor held by pa/pb -> startJoint rejected with NOT_AVAILABLE
  f.tick = 5000;
  const invForStart = f.world.snapshot(a2).invitations.find(i => i.goal === '长椅');
  const deniedStart = f.act(a2, 'startJoint', { invitationRef: invForStart.invitationRef });
  assert.deepEqual(deniedStart.visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.equal(f.db.prepare('SELECT count(*) n FROM joint_activities').get().n, 1); // still only the first activity
});

test('V-W13: listening preserves original hearing limits across sleep, isolation, restart and grant changes', t => {
  const f = fixture(t, { file: true });
  const a = f.ctx('pa'), b = f.ctx('pb');
  const listen = (ctx = b) => f.act(ctx, 'listen', {}).visible.sounds;
  for (const state of [{ asleep: true }, { soundproofed: true }, { isolatedZone: 'booth' }]) {
    f.social.setActorState('pb', state);
    f.act(a, 'say', { text: '当时听不到' });
    f.social.setActorState('pb', { asleep: false, soundproofed: false, isolatedZone: null });
    assert.deepEqual(listen(), []);
  }
  f.social.setPlaceMeta('square', { acoustic: 'muffled' });
  f.act(a, 'say', { text: '听不清' });
  f.social.setPlaceMeta('square', { acoustic: 'open' });
  f.act(a, 'say', { text: '听得清' });
  f.social.setActorState('pb', { soundproofed: true });
  assert.deepEqual(listen(), []);
  f.social.setActorState('pb', { soundproofed: false });
  f.reopen();
  assert.deepEqual(listen(), [
    { text: '听得清', muffled: false, speaker: '亚托莉', occurredAt: 1000 },
    { text: '听不清', muffled: true, occurredAt: 1000 },
  ]);
  assert.ok(f.people.rotate('pb', 1, { enabled: true, tools: ['listen'] }));
  assert.deepEqual(listen(f.ctx('pb', { permissionVersion: 2, runtimeGeneration: 2 })), []);
});

test('V-B20: all responses recheck the proposer on commit and leave the open revision intact on failure', t => {
  const f = fixture(t);
  const a = f.ctx('pa'), b = f.ctx('pb');
  const scene = f.world.snapshot(a);
  f.act(a, 'invite', { targetRef: scene.actors[0].actorRef, goalRef: scene.place.destinationRef, timeWindow: win(1200, 1600) });
  const { invitationRef } = f.world.snapshot(b).invitations[0];
  for (const [args, change] of [
    [{ decision: 'decline' }, () => f.social.setActorState('pa', { occluded: true })],
    [{ decision: 'reschedule', timeWindow: win(1700, 1800) }, () => f.social.setActorState('pa', { isolatedZone: 'booth' })],
    [{ decision: 'accept' }, () => f.act(a, 'move', { destinationRef: scene.destinations[0].destinationRef })],
  ]) {
    f.social.setActorState('pa', { occluded: false, isolatedZone: null });
    const result = f.act(b, 'respond', { invitationRef, ...args }, change);
    assert.deepEqual(result.visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
    assert.deepEqual(result.eventIds, []);
    assert.equal(f.world.snapshot(b).invitations[0].state, 'open');
  }
  assert.equal(f.published.filter(p => p.e.type === 'invitation.changed').length, 1);
});

test('V-W14: move and participation end share a receipt, roll back together and replay exactly once', t => {
  const f = fixture(t);
  const a = f.ctx('pa'), b = f.ctx('pb');
  const scene = f.world.snapshot(a);
  const invite = f.act(a, 'invite', { targetRef: scene.actors[0].actorRef, goalRef: scene.place.destinationRef, timeWindow: win(1100, 1500) });
  f.act(b, 'respond', { invitationRef: f.world.snapshot(b).invitations[0].invitationRef, decision: 'accept' });
  f.tick = 1100;
  const started = f.act(a, 'startJoint', { invitationRef: invite.invitationRef });
  f.tick = 1300;
  const move = call('midpoint', 'move', { destinationRef: f.world.snapshot(b).destinations[0].destinationRef });
  f.db.exec(`CREATE TEMP TRIGGER fail_move BEFORE INSERT ON facts WHEN NEW.kind='presence.moved'
    BEGIN SELECT RAISE(ABORT,'injected failure'); END`);
  assert.throws(() => f.world.dispatch(b, move), /injected failure/);
  assert.equal(f.world.snapshot(b).place.name, '广场');
  assert.ok(f.social.jointOf(started.activityId).participants.every(p => p.state === 'active'));
  assert.equal(f.db.prepare("SELECT count(*) n FROM facts WHERE kind='activity.ended'").get().n, 0);
  f.db.exec('DROP TRIGGER fail_move');
  const result = f.world.dispatch(b, move);
  assert.equal(result.eventIds.length, 2);
  assert.equal(result.evidenceIds.length, 2);
  assert.equal(f.world.dispatch(b, move).replayed, true);
  const peer = f.social.jointOf(started.activityId).participants.find(p => p.personaId === 'pb');
  assert.equal(peer.leaveReceiptId, result.receiptId);
  assert.equal(peer.leftAt, 1300);
  assert.equal(f.db.prepare('SELECT count(*) n FROM facts WHERE receiptId=?').get(result.receiptId).n, 2);
  assert.equal(f.world.snapshot(b).jointActivities, undefined);
});

test('0.6.5 · same-room directed say wakes sleeping peer (preparing & asleep) and delivers heard, while undirected, other-target, acoustic-blocked and synthetic asleep=1 do not', t => {
  const f = fixture(t);
  f.people.register({ personaId: 'pd', profile: '小眠', tools: ['observe', 'sleep', 'controlActivity'] });
  f.tx(() => {
    f.db.prepare('INSERT INTO world_actors(id, place) VALUES(?,?)').run('pd', 'square');
    f.db.prepare('INSERT INTO mat_bodies VALUES(?,?,1,?,1800,1800,1800)').run('pd', 1, 1000);
    f.db.prepare('INSERT INTO social_actors VALUES(?,?)').run('pd', '小眠');
    f.db.prepare('INSERT INTO social_actor_state VALUES(?,0,0,NULL,0)').run('pd');
  });

  const a = f.ctx('pa'), b = f.ctx('pb'), d = f.ctx('pd');
  const peerRef = name => f.world.snapshot(a).actors.find(x => x.name === name).actorRef;

  // A) preparing stage: undirected say & other-target say must NOT wake pd
  assert.equal(f.act(d, 'sleep', { duration: 100 }).outcome, 'accepted');
  assert.equal(f.body.sleeping(d), true);
  assert.equal(f.act(a, 'say', { text: '广场上好热闹' }).outcome, 'committed');
  assert.equal(f.act(a, 'say', { text: '大肥鱼你看', targetRef: peerRef('大肥鱼') }).outcome, 'committed');
  f.events.drain();
  assert.equal(f.body.sleeping(d), true);
  assert.equal(f.events.memories('pd').filter(m => m.source === 'social.spoken').length, 0);

  // B) acoustic blocked (soundproof room / listener soundproofed) & synthetic asleep=1 must NOT wake pd
  f.social.setActorState('pd', { soundproofed: true });
  assert.equal(f.act(a, 'say', { text: '隔音测试', targetRef: peerRef('小眠') }).outcome, 'committed');
  f.social.setActorState('pd', { soundproofed: false });

  f.social.setPlaceMeta('square', { acoustic: 'soundproof' });
  assert.equal(f.act(a, 'say', { text: '隔音房间', targetRef: peerRef('小眠') }).outcome, 'committed');
  f.social.setPlaceMeta('square', { acoustic: 'open' });

  f.social.setActorState('pd', { asleep: true });
  assert.equal(f.act(a, 'say', { text: '合成静音', targetRef: peerRef('小眠') }).outcome, 'committed');
  f.social.setActorState('pd', { asleep: false });

  f.events.drain();
  assert.equal(f.body.sleeping(d), true);
  assert.equal(f.events.memories('pd').filter(m => m.source === 'social.spoken').length, 0);

  // C) directed say during preparing wakes pd without fatigue recovery
  f.tick = 1015;
  const wakePrep = f.act(a, 'say', { text: '小眠先别睡', targetRef: peerRef('小眠') });
  assert.equal(wakePrep.outcome, 'committed');
  f.events.drain();
  assert.equal(f.body.sleeping(d), false);
  const prepRow = f.db.prepare("SELECT status,stage,reasonCode,progress FROM mat_activities WHERE personaId='pd' ORDER BY rowid DESC LIMIT 1").get();
  assert.deepEqual({ ...prepRow }, { status: 'paused', stage: 'awake', reasonCode: 'WOKEN', progress: 0 });
  assert.equal(f.db.prepare("SELECT fatigue FROM mat_bodies WHERE personaId='pd'").get().fatigue, 1800);
  const prepHeard = f.events.memories('pd').filter(m => m.source === 'social.spoken');
  assert.equal(prepHeard.length, 1);
  assert.deepEqual(prepHeard[0].description, {
    status: 'heard', speaker: '亚托莉', place: '广场', text: '小眠先别睡', muffled: false, directed: true,
  });
  const prepPaused = f.events.memories('pd').filter(m => m.source === 'activity.paused');
  assert.equal(prepPaused.length, 1);
  assert.equal(prepPaused[0].description.reasonCode, 'WOKEN');
  assert.equal(prepPaused[0].description.stage, 'awake');

  // D) directed say during asleep settles earned asleep recovery and wakes pd
  const d2 = f.ctx('pd', { turn: 2 });
  assert.equal(f.act(d2, 'controlActivity', { activityRef: f.body.snapshot(d2).activity.activityRef, operation: 'resume' }).outcome, 'committed');
  f.tick = 1045; // 1015 + 30 = 1045 -> asleep
  assert.equal(f.body.advance(), 1);
  f.tick = 1085; // 40s asleep
  assert.equal(f.act(a, 'say', { text: '小眠醒醒', targetRef: peerRef('小眠') }).outcome, 'committed');
  f.events.drain();
  assert.equal(f.body.sleeping(d), false);
  const asleepRow = f.db.prepare("SELECT status,stage,reasonCode,progress FROM mat_activities WHERE personaId='pd' ORDER BY rowid DESC LIMIT 1").get();
  assert.deepEqual({ ...asleepRow }, { status: 'paused', stage: 'awake', reasonCode: 'WOKEN', progress: 40 });
  assert.ok(f.db.prepare("SELECT fatigue FROM mat_bodies WHERE personaId='pd'").get().fatigue < 1800);
  const pdActorView = f.world.snapshot(a).actors.find(x => x.name === '小眠');
  assert.deepEqual([pdActorView.posture, pdActorView.wakefulness], ['present', 'awake']);
  assert.equal(f.events.memories('pd').filter(m => m.source === 'social.spoken').length, 2);
  assert.equal(f.tx(() => f.body.wakeBySpeech('pd', a, 'unused', f.tick)), false);
});
