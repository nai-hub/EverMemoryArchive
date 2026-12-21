import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, tool, data, result } from './ab-fixture.mjs';
import { townWorld } from '../src/town-world.mjs';

async function fixture(t, ids = ['aa']) {
  let tick = 1000;
  const f = setup(t, { worldClock: () => tick });
  for (const id of ids) await f.add(id);
  const view = async () => (await f.state()).world;
  async function act(id, name, args, status = 'committed') {
    await f.say(f.one('SELECT session FROM town_people WHERE id=?', id).session, '仅合成私信');
    f.reply.push(input => tool(name, args(data(input))));
    assert.equal(await f.pulse(false), 'completed', name);
    const receipt = result(f.requests.at(-1));
    assert.equal(receipt.status, status, JSON.stringify(receipt));
    return receipt;
  }
  async function advance(seconds) {
    tick += seconds;
    await f.pulse(false);
  }
  // Inject one stale or inaccessible record per transaction on the temporary
  // database. The same owner projection reads it, then the fault rolls back.
  const { world_instance_id: worldInstanceId } = f.one('SELECT world_instance_id FROM ema_store');
  const town = townWorld({ db: f.db, worldInstanceId });
  function fault(sql) {
    f.db.exec('BEGIN');
    try {
      assert.equal(f.db.prepare(sql).run().changes, 1, sql);
      const changes = f.one('SELECT total_changes() n').n;
      const actors = town.view('aa', true).actors;
      assert.equal(f.one('SELECT total_changes() n').n, changes);
      return actors;
    } finally { f.db.exec('ROLLBACK'); }
  }
  return { ...f, act, advance, view, fault };
}

const plain = id => ({ id, placeId: 'study' });
const joint = id => ({ ...plain(id), activity: 'joint_activity', activityLabel: '共同活动' });

test('UX08 · only actual current participation has a public posture, with independent exit and expiry', async t => {
  const f = await fixture(t, ['aa', 'bb', 'cc']);
  await f.act('aa', 'invite', ({ scene }) => ({
    targetRef: scene.actors.find(a => a.name === 'bb').actorRef,
    goalRef: scene.items.find(i => i.pages).itemRef,
    timeWindow: { startAt: 1100, endAt: 1500, timeZone: 'UTC' },
  }));
  await f.act('bb', 'respond', ({ scene }) => ({ invitationRef: scene.invitations[0].invitationRef, decision: 'accept' }));
  await f.advance(100);
  assert.deepEqual((await f.view()).actors, ['aa', 'bb', 'cc'].map(plain));
  const started = await f.act('aa', 'startJoint', ({ scene }) => ({ invitationRef: scene.invitations[0].invitationRef }), 'accepted');
  const feedback = async () => (await f.state()).messages.filter(m=>m.feedback).at(-1).feedback.actions;
  assert.deepEqual(await feedback(), [{status:'accepted',label:'共同活动已受理'}]);
  const map = await f.view();
  assert.deepEqual(map.actors, [joint('aa'), joint('bb'), plain('cc')]);
  const row = f.one('SELECT activityId,invitationId,turnId FROM joint_activities');
  for (const value of [...Object.values(row), started.activityRef, '仅合成私信']) {
    assert.ok(!JSON.stringify(map).includes(value));
  }
  assert.doesNotMatch(JSON.stringify(map.actors), /goal|peer|invitation|Ref|潮池手记|joinedAt|endAt/);
  await f.restart();
  assert.deepEqual((await f.view()).actors, map.actors);
  for (const sql of [
    "UPDATE people SET runtimeGeneration=runtimeGeneration+1 WHERE personaId='bb'",
    "UPDATE people SET permissionVersion=permissionVersion+1 WHERE personaId='bb'",
    "UPDATE joint_participants SET invitationRevision=2 WHERE personaId='bb'",
    "UPDATE joint_participants SET joinedAt=1101 WHERE personaId='bb'",
    "UPDATE joint_consents SET runtimeGeneration=99 WHERE personaId='bb'",
    "INSERT INTO joint_revocations SELECT personaId,permissionVersion,runtimeGeneration,1100 FROM people WHERE personaId='bb'",
    `UPDATE outbox SET permissionVersion=99 WHERE recipientRef='bb' AND eventId IN
      (SELECT eventId FROM facts WHERE kind='activity.started')`,
  ]) assert.deepEqual(f.fault(sql), [joint('aa'), plain('bb'), plain('cc')], sql);
  for (const sql of [
    "UPDATE joint_activities SET stage='legacy'", "UPDATE joint_activities SET sessionId='private'",
    "UPDATE joint_activities SET revision=2", "UPDATE world_invitations SET state='superseded'",
    'UPDATE world_clock SET tick=1500',
    `UPDATE fact_scope SET sessionId='private' WHERE eventId IN (SELECT eventId FROM facts WHERE kind='activity.started')`,
  ]) assert.deepEqual(f.fault(sql), ['aa', 'bb', 'cc'].map(plain), sql);
  for (const sql of [
    "UPDATE social_actor_state SET occluded=1 WHERE personaId='bb'",
    "UPDATE social_actor_state SET isolatedZone='private' WHERE personaId='bb'",
    "UPDATE people SET enabled=0 WHERE personaId='bb'",
  ]) assert.deepEqual(f.fault(sql), [joint('aa'), plain('cc')], sql);
  assert.equal(f.fault("UPDATE world_actors SET place='kitchen' WHERE id='bb'")[1].activity, undefined);
  assert.deepEqual(f.fault("UPDATE world_place_meta SET isPrivate=1 WHERE placeId='study'"), []);
  assert.deepEqual(f.fault("UPDATE mat_lights SET lit=0 WHERE place='study'"), [joint('aa'), joint('bb'), plain('cc')]);
  await f.act('bb', 'leaveJoint', ({ scene }) => ({ activityRef: scene.jointActivities[0].activityRef }));
  assert.deepEqual((await f.view()).actors, [joint('aa'), plain('bb'), plain('cc')]);
  await f.advance(400);
  assert.deepEqual((await f.view()).actors, ['aa', 'bb', 'cc'].map(plain));
});

test('UX08 · preparation, asleep and awake follow committed phases, unknown and stale rows are not rendered', async t => {
  const f = await fixture(t);
  await f.act('aa', 'sleep', () => ({ duration: 60 }), 'accepted');
  await f.advance(29);
  assert.deepEqual((await f.view()).actors, [{ ...plain('aa'), activity: 'preparing', activityLabel: '准备入睡' }]);
  for (const sql of [
    "UPDATE mat_activities SET action='<private>'", "UPDATE mat_activities SET stage='unknown'",
    "UPDATE mat_activities SET stage='asleep'",
    `UPDATE outbox SET permissionVersion=99 WHERE eventId IN (SELECT eventId FROM facts WHERE kind='activity.started')`,
    'UPDATE mat_activities SET generation=2', 'UPDATE mat_activities SET revision=2',
    'UPDATE mat_activities SET runtimeGeneration=2', 'UPDATE mat_activities SET permissionVersion=2',
    'UPDATE mat_activities SET actorRevision=2', 'UPDATE world_clock SET tick=1030',
  ]) assert.deepEqual(f.fault(sql), [plain('aa')], sql);
  await f.advance(1);
  assert.deepEqual((await f.view()).actors, [{ ...plain('aa'), activity: 'sleep', activityLabel: '睡眠中' }]);
  await f.advance(60);
  assert.deepEqual((await f.view()).actors, [plain('aa')]);
});

test('UX08 · current reading needs the original light, book, progress and actor revisions', async t => {
  const f = await fixture(t);
  await f.act('aa', 'read', ({ scene }) => ({ itemRef: scene.items.find(i => i.pages).itemRef }), 'accepted');
  await f.advance(60);
  assert.deepEqual((await f.view()).actors, [{ ...plain('aa'), activity: 'read' }]);
  for (const sql of [
    "UPDATE mat_lights SET revision=revision+1 WHERE place='study'",
    "UPDATE world_entities SET revision=revision+1 WHERE id='pool'",
    "UPDATE world_entities SET placeId='kitchen' WHERE id='pool'",
    'UPDATE mat_activities SET contentRevision=2', 'UPDATE mat_cursors SET progress=0',
    'UPDATE world_actors SET revision=revision+1',
  ]) assert.deepEqual(f.fault(sql), [plain('aa')], sql);
  await f.advance(120);
  assert.deepEqual((await f.view()).actors, [plain('aa')]);
  await f.act('aa', 'rest', () => ({ duration: 120 }), 'accepted');
  assert.deepEqual((await f.view()).actors, [{ ...plain('aa'), activity: 'rest' }]);
});

test('UX08 · V-A12 same world ticks with and without workshop polling leave identical evidence',async t=>{
  const run=async render=>{
    const f=await fixture(t);
    const session=f.one('SELECT session FROM town_people').session;
    await f.act('aa','sleep',()=>({duration:60}),'accepted');
    for (const seconds of [0,30,60,1]) {
      await f.advance(seconds);
      for(let i=0;i<(render?25:0);i++) {
        const actor=(await f.view()).actors[0];
        const {messages}=await f.call('history',{room:session,before:0});
        assert.equal(messages[0].feedback.actions[0].status,'accepted');
        assert.equal(actor.activity,seconds===0?'preparing':seconds===30?'sleep':undefined);
      }
    }
    const rows=sql=>f.db.prepare(sql).all();
    return {
      actors:(await f.view()).actors, states:rows('SELECT action,status,stage,revision,since FROM mat_activities'),
      calls:rows('SELECT state,actual FROM gate_attempt ORDER BY seq'),
      facts:rows('SELECT kind,occurredAt,streamSeq FROM facts ORDER BY seq'),
      readings:rows('SELECT seq,at FROM town_readings'),
      toolResults:rows("SELECT json_extract(response,'$.outcome') outcome FROM world_calls"),
      feedback:(await f.state()).messages.map(m=>m.feedback), deliveries:rows('SELECT state FROM outbox ORDER BY rowid'),
    };
  };
  const headless=await run(false);
  assert.equal(headless.calls.length,2);assert.equal(headless.states[0].stage,'awake');
  assert.deepEqual(await run(true),headless);
});
