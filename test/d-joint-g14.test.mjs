import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { delivery } from '../src/delivery.mjs';
import { material } from '../src/material.mjs';
import { planning } from '../src/planning.mjs';
import { createWorld } from '../src/world.mjs';
import { createSocial, jointBusy, jointWindows } from '../src/social.mjs';
import { setup, tool, settings, data, result } from './ab-fixture.mjs';

const window = (startAt, endAt) => ({ startAt, endAt, timeZone: 'UTC' });

async function choose(f, personaId, name, args, expected = name === 'startJoint' ? 'accepted' : 'committed') {
  const { session } = f.one('SELECT session FROM town_people WHERE id=?', personaId);
  await f.say(session, 'G14 合成输入');
  f.reply.push(input => tool(name, args(data(input).scene)));
  assert.equal(await f.pulse(), 'completed', name);
  const answer = result(f.requests.at(-1));
  assert.equal(answer.status, expected, JSON.stringify(answer));
  return answer;
}

function addAppointment(db, personaId, itemId, startAt, endAt, state = 'scheduled', permissionVersion = 1,
  runtimeGeneration = 1) {
  const planId = `plan-${personaId}`;
  db.prepare('INSERT OR IGNORE INTO calendars VALUES(?,?,1)').run(personaId, planId);
  db.prepare(`INSERT INTO appointments(itemId,planId,revision,startAt,endAt,state,goal,turnId,rootEventId,receiptId,
    permissionVersion,runtimeGeneration) VALUES(?,?,1,?,?,?,'{}',?,?,?, ?,?)`)
    .run(itemId, planId, startAt, endAt, state, `synthetic-${itemId}`, `root-${itemId}`, `receipt-${itemId}`,
      permissionVersion, runtimeGeneration);
}

test('G14 formal openTown entry checks each calendar, exposes only shared windows, and reopens without reinviting', async t => {
  let tick = 1000;
  const f = setup(t, { clock: () => tick * 1000 });
  for (const id of ['aa', 'bb']) {
    await f.add(id);
    await f.send('settings', settings(id, { budget: 10, leisure: 0 }));
  }

  const invited = await choose(f, 'aa', 'invite', scene => ({
    targetRef: scene.actors.find(actor => actor.name === 'bb').actorRef,
    goalRef: scene.place.destinationRef,
    timeWindow: window(1200, 1600),
  }));
  assert.equal(invited.revision, 1);
  assert.deepEqual(jointWindows(f.db, 'aa', 1000, 2000), []);
  assert.equal(jointBusy(f.db, 'aa', 1200, 1600), false);

  addAppointment(f.db, 'bb', 'bb-reading', 1300, 1400, 'active');
  const busyAcceptance = await choose(f, 'bb', 'respond', scene => ({
    invitationRef: scene.invitations[0].invitationRef,
    decision: 'accept',
  }), 'rejected');
  assert.equal(busyAcceptance.reasonCode, 'CONFLICT');
  assert.equal(f.one("SELECT state FROM world_invitations WHERE revision=1").state, 'open');
  assert.equal(f.one('SELECT count(*) n FROM joint_consents').n, 1);

  f.db.prepare("UPDATE appointments SET state='cancelled' WHERE itemId='bb-reading'").run();
  addAppointment(f.db,'aa','aa-late-change',1400,1500);
  const changed=await choose(f,'bb','respond',scene=>({invitationRef:scene.invitations[0].invitationRef,decision:'accept'}),'rejected');
  assert.equal(changed.reasonCode,'CONFLICT');
  assert.equal(f.one('SELECT count(*) n FROM joint_consents').n,1);
  f.db.prepare("UPDATE appointments SET state='cancelled' WHERE itemId='aa-late-change'").run();
  await choose(f, 'bb', 'respond', scene => ({ invitationRef: scene.invitations[0].invitationRef, decision: 'accept' }));
  const shared = [{ startAt: 1200, endAt: 1600, timeZone: 'UTC' }];
  assert.deepEqual(jointWindows(f.db, 'aa', 1000, 2000), shared);
  assert.deepEqual(jointWindows(f.db, 'bb', 1200, 1600), shared);
  assert.equal(jointBusy(f.db, 'aa', 1199, 1200), false);
  assert.equal(jointBusy(f.db, 'aa', 1599, 1700), true);

  // Planning receives the same busy result without learning the other participant's calendar or reason.
  assert.equal(jointBusy(f.db, 'aa', 1300, 1500), true);
  assert.equal(f.one('SELECT count(*) n FROM world_invitations').n, 1);

  // Reopening retains the accepted revision and does not issue another invitation.
  await f.restart();
  assert.deepEqual(jointWindows(f.db, 'aa', 1000, 2000), shared);
  assert.equal(f.one('SELECT count(*) n FROM world_invitations').n, 1);
  assert.equal(f.one('SELECT count(*) n FROM joint_consents').n, 2);
});

function rawFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ema-g14-'));
  const file = join(dir, 'joint.sqlite');
  const f = { tick: 1000, host: 100, file };
  function open() {
    const store = openStore({ file, projectId: 'g14', worldInstanceId: 'g14-world', clock: () => f.host });
    const people = runtime(store);
    const shared = { ...store, clock: () => f.tick, person: people.person };
    const events = delivery(shared);
    const publish = events.publish;
    const body = material({ ...shared, publish });
    const plans = planning({ ...shared, publish });
    const social = createSocial({ ...shared, body, publish });
    const world = createWorld({ ...shared, body, plans, social, publish, authorize: c => !!people.person(c.personaId)?.enabled });
    Object.assign(f, { ...store, people, events, body, plans, social, world });
  }
  open();
  for (const [personaId, name] of [['pa', '甲'], ['pb', '乙']]) {
    f.people.register({ personaId, profile: name, tools: ['invite', 'respond', 'startJoint', 'leaveJoint'] });
  }
  f.world.seed({
    places: [{ id: 'square', name: '广场', neighbors: [] }],
    actors: [{ personaId: 'pa', name: '甲', placeId: 'square' }, { personaId: 'pb', name: '乙', placeId: 'square' }],
    items: [],
  });
  f.ctx = personaId => ({ worldInstanceId: 'g14-world', subjectKind: 'persona', subjectId: personaId, personaId,
    permissionVersion: 1, runtimeGeneration: 1, turnId: `turn-${personaId}`, rootEventId: `root-${personaId}`,
    leaseId: `lease-${personaId}`, attemptId: `attempt-${personaId}`, expiresAt: 100000 });
  f.reopen = () => { f.close(); open(); };
  t.after(() => { f.close(); rmSync(dir, { recursive: true, force: true }); });
  return f;
}

test('G14 start transaction failure reopens on the original call and commits one activity', t => {
  const f = rawFixture(t);
  const a = f.ctx('pa');
  const b = f.ctx('pb');
  let scene = f.world.snapshot(a);
  const invite = f.world.dispatch(a, { callId: 'invite-1', name: 'invite', args: {
    targetRef: scene.actors[0].actorRef, goalRef: scene.place.destinationRef, timeWindow: window(1100, 1500),
  }});
  scene = f.world.snapshot(b);
  assert.equal(f.world.dispatch(b, { callId: 'accept-1', name: 'respond', args: {
    invitationRef: scene.invitations[0].invitationRef, decision: 'accept',
  }}).outcome, 'committed');

  f.tick = 1100;
  scene = f.world.snapshot(a);
  const invitationRef = scene.invitations[0].invitationRef;
  addAppointment(f.db, 'pa', 'late-private-plan', 1150, 1200);
  const planRace = f.world.dispatch(a, { callId: 'start-plan-race', name: 'startJoint', args: { invitationRef } });
  assert.deepEqual(planRace.visible, { status: 'rejected', reasonCode: 'CONFLICT' });
  assert.equal(f.db.prepare('SELECT count(*) n FROM joint_activities').get().n, 0);
  f.db.prepare("UPDATE appointments SET state='cancelled' WHERE itemId='late-private-plan'").run();
  f.social.setActorState('pb', { asleep: true });
  const sleeping = f.world.dispatch(a, { callId: 'start-sleeping', name: 'startJoint', args: { invitationRef } });
  assert.deepEqual(sleeping.visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  f.social.setActorState('pb', { asleep: false });
  const start = { callId: 'start-1', name: 'startJoint', args: { invitationRef } };
  f.db.exec(`CREATE TEMP TRIGGER fail_second_participant BEFORE INSERT ON joint_participants
    WHEN NEW.personaId='pb' BEGIN SELECT RAISE(ABORT,'G14 injected failure'); END`);
  assert.throws(() => f.world.dispatch(a, start), /G14 injected failure/);
  assert.equal(f.db.prepare('SELECT count(*) n FROM joint_activities').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM joint_participants').get().n, 0);
  assert.equal(f.db.prepare("SELECT count(*) n FROM facts WHERE kind='activity.started'").get().n, 0);
  assert.equal(f.db.prepare("SELECT count(*) n FROM world_calls WHERE json_extract(origin,'$.callId')='start-1'").get().n, 0);

  f.reopen();
  const committed = f.world.dispatch(a, start);
  assert.equal(committed.outcome, 'accepted');
  f.reopen();
  const replay = f.world.dispatch(a, start);
  assert.equal(replay.replayed, true);
  assert.equal(replay.activityId, committed.activityId);
  assert.equal(f.db.prepare('SELECT count(*) n FROM world_invitations').get().n, 1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM joint_activities').get().n, 1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM joint_participants').get().n, 2);
  assert.equal(f.db.prepare("SELECT count(*) n FROM facts WHERE kind='activity.started'").get().n, 1);
  assert.equal(invite.outcome, 'committed');
});

test('G14 calendar helpers are read-only, bounded, and reject missing or stale authority', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE calendars(personaId TEXT,planId TEXT); CREATE TABLE appointments(planId TEXT,state TEXT);');
  const before = db.totalChanges;
  assert.equal(jointBusy(db, 'pa', 1, 2), false);
  assert.deepEqual(jointWindows(db, 'pa', 1, 2), []);
  assert.equal(db.totalChanges, before);

  const f = rawFixture(t);
  // Direct synthetic rows exercise the projection bound without creating model or platform work.
  f.tx(() => {
    const invitation = f.db.prepare(`INSERT INTO world_invitations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,1,?,?,?,?)`);
    const consent = f.db.prepare('INSERT INTO joint_consents VALUES(?,?,?,?,?,?)');
    for (let i = 0; i < 40; i++) {
      const id = `bounded-${String(i).padStart(2, '0')}`;
      invitation.run(id, 1, 'pa', 'pb', 'square', 'place', '广场', '{}', 2000 + i * 10, 2005 + i * 10,
        null, 'accepted', `receipt-${id}`, `event-${id}`, 1000, 1000);
      consent.run(id, 1, 'pa', 1, 1, `consent-pa-${id}`);
      consent.run(id, 1, 'pb', 1, 1, `consent-pb-${id}`);
    }
  });
  assert.equal(jointWindows(f.db, 'pa', 1900, 3000).length, 32);
  const changes = f.db.totalChanges;
  assert.equal(jointBusy(f.db, 'pa', 2000, 2001), true);
  assert.equal(f.db.totalChanges, changes);
  f.db.prepare("UPDATE people SET permissionVersion=2,runtimeGeneration=2 WHERE personaId='pb'").run();
  assert.deepEqual(jointWindows(f.db, 'pa', 1900, 3000), []);
  assert.equal(jointBusy(f.db, 'pa', 2000, 2001), false);
});

test('G14 reschedule invalidates old consent and requires both current grants again', t => {
  const f = rawFixture(t);
  const a = f.ctx('pa');
  const b = f.ctx('pb');
  let sceneA = f.world.snapshot(a);
  f.world.dispatch(a, { callId: 'revision-invite', name: 'invite', args: {
    targetRef: sceneA.actors[0].actorRef,
    goalRef: sceneA.place.destinationRef,
    timeWindow: window(1200, 1500),
  }});
  let sceneB = f.world.snapshot(b);
  const oldRefForB = sceneB.invitations[0].invitationRef;
  f.world.dispatch(b, { callId: 'revision-accept-1', name: 'respond', args: {
    invitationRef: oldRefForB, decision: 'accept',
  }});
  assert.deepEqual(jointWindows(f.db, 'pa', 1000, 2000), [window(1200, 1500)]);

  sceneA = f.world.snapshot(a);
  const revised = f.world.dispatch(a, { callId: 'revision-change', name: 'invite', args: {
    targetRef: sceneA.actors[0].actorRef,
    goalRef: sceneA.place.destinationRef,
    invitationRef: sceneA.invitations[0].invitationRef,
    timeWindow: window(1600, 1900),
  }});
  assert.equal(revised.outcome, 'committed');
  assert.deepEqual(jointWindows(f.db, 'pa', 1000, 2000), []);
  assert.deepEqual(f.world.dispatch(a, { callId: 'revision-start-early', name: 'startJoint', args: {
    invitationRef: revised.invitationRef,
  }}).visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });

  const stale = f.world.dispatch(b, { callId: 'revision-stale', name: 'respond', args: {
    invitationRef: oldRefForB, decision: 'accept',
  }});
  assert.deepEqual(stale.visible, { status: 'rejected', reasonCode: 'STALE_VERSION' });
  sceneB = f.world.snapshot(b);
  const accepted = f.world.dispatch(b, { callId: 'revision-accept-2', name: 'respond', args: {
    invitationRef: sceneB.invitations[0].invitationRef, decision: 'accept',
  }});
  assert.equal(accepted.outcome, 'committed');
  assert.deepEqual(jointWindows(f.db, 'pb', 1000, 2000), [window(1600, 1900)]);
  assert.deepEqual(f.db.prepare(`SELECT revision,state,acceptedByProposer,acceptedByRecipient
    FROM world_invitations ORDER BY revision`).all().map(row => ({ ...row })), [
    { revision: 1, state: 'superseded', acceptedByProposer: 1, acceptedByRecipient: 1 },
    { revision: 2, state: 'accepted', acceptedByProposer: 1, acceptedByRecipient: 1 },
  ]);

  f.tick = 1900;
  const missed = f.world.dispatch(a, { callId: 'revision-missed', name: 'startJoint', args: {
    invitationRef: f.world.snapshot(a).invitations?.[0]?.invitationRef ?? revised.invitationRef,
  }});
  assert.deepEqual(missed.visible, { status: 'rejected', reasonCode: 'NOT_AVAILABLE' });
  assert.equal(f.db.prepare('SELECT count(*) n FROM joint_activities').get().n, 0);
});
