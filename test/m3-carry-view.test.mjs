import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, data, tool, result } from './ab-fixture.mjs';
import { previewM2M3Upgrade } from '../src/town-upgrade.mjs';
import { townWorld } from '../src/town-world.mjs';
import { sceneCatalogVersion } from '../src/tool-catalog.mjs';

const worldInstanceId = 'seaside-town-1';
const plain = id => ({ id, placeId: 'study' });
async function fixture(t, actions) {
  let tick = 1000;
  const f = setup(t, { worldClock: () => tick });
  const { db, one } = f;
  for (const id of Object.keys(actions)) await f.add(id);
  async function start(id) {
    const name = actions[id];
    await f.say(one('SELECT session FROM town_people WHERE id=?', id).session, '合成私信');
    f.reply.push(i => tool(name, name === 'read' ? { itemRef: data(i).scene.items.find(x => x.pages).itemRef } : { duration: 120 }));
    assert.equal(await f.pulse(false), 'completed');
    assert.equal(result(f.requests.at(-1)).status, 'accepted');
  }
  async function advance(at) { tick = at; await f.pulse(false); }
  const clock = at => db.prepare('UPDATE world_clock SET tick=?').run(tick = at);
  function preview(cutover) {
    db.exec('BEGIN');
    try { return previewM2M3Upgrade({ ...f.args, db, worldInstanceId, authorizeTools: true, cutover }); }
    finally { db.exec('ROLLBACK'); }
  }
  function approve(cutover) {
    Object.assign(f.args, { m2m3Approval: preview(cutover).approval, m2m3Cutover: cutover, bodyRule: 2, catalogVersion: sceneCatalogVersion });
  }
  const town = townWorld({ db, worldInstanceId });
  function fault(sql) {
    db.exec('BEGIN');
    try {
      db.exec(sql);
      const changes = one('SELECT total_changes() n').n;
      const actors = town.view(Object.keys(actions)[0], true).actors;
      assert.equal(one('SELECT total_changes() n').n, changes);
      return actors;
    } finally { db.exec('ROLLBACK'); }
  }
  return { ...f, start, advance, clock, preview, approve, fault, actors: async () => (await f.state()).world.actors };
}

test('R03 · approved cutover preserves the four live phases, not new choices, events or deliveries', async t => {
  const f = await fixture(t, { aa: 'rest', bb: 'sleep', cc: 'sleep', dd: 'read' });
  for (const id of ['aa', 'bb', 'dd']) await f.start(id);
  await f.advance(1060);
  await f.start('cc');
  const before = [{ ...plain('aa'), activity: 'rest' }, { ...plain('bb'), activity: 'sleep', activityLabel: '睡眠中' },
    { ...plain('cc'), activity: 'preparing', activityLabel: '准备入睡' }, { ...plain('dd'), activity: 'read' }];
  assert.deepEqual(await f.actors(), before);
  const evidence = () => ['mat_grants', 'mat_effects', 'world_calls', 'native_calls', 'facts', 'outbox', 'inbox', 'gate_attempt']
    .map(table => f.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  const history = evidence(), requests = f.requests.length;
  f.approve(1060);
  f.clock(1070);
  for (let n = 0; n < 3; n++) {
    await f.restart();
    assert.deepEqual(await f.actors(), before);
    assert.deepEqual(evidence(), history);
    assert.equal(f.requests.length, requests);
    assert.equal(f.one('SELECT count(*) n FROM mat_activity_carries').n, 4);
  }
  assert.deepEqual(f.db.prepare('SELECT since,progress,due FROM mat_activities ORDER BY personaId').all().map(r => Object.values(r)),
    [[1070,70,1120],[1070,40,1150],[1060,0,1090],[1060,1,1120]]);
  for (const sql of ["UPDATE mat_lights SET revision=revision+1 WHERE place='study'", "UPDATE world_entities SET revision=revision+1 WHERE id='pool'",
    'UPDATE mat_cursors SET progress=0', "UPDATE outbox SET permissionVersion=2 WHERE recipientRef='dd'"])
    assert.deepEqual(f.fault(sql), [...before.slice(0,3), plain('dd')], sql);
  assert.deepEqual(f.fault("UPDATE facts SET kind='activity.started' WHERE kind='activity.progressed' AND occurredAt=1030"),
    [before[0], plain('bb'), ...before.slice(2)]);
  await f.advance(1090);
  assert.deepEqual((await f.actors())[2], { ...plain('cc'), activity: 'sleep', activityLabel: '睡眠中' });
  await f.advance(1120);
  assert.deepEqual((await f.actors()).map(a => a.activity), [undefined, 'sleep', 'sleep', 'read']);
  await f.advance(1210);
  assert.deepEqual(await f.actors(), ['aa','bb','cc','dd'].map(plain));
  assert.equal(f.one("SELECT count(*) n FROM mat_activities WHERE status='completed' AND action IN ('sleep','rest') AND progress=120").n, 3);
  assert.equal(f.one(`SELECT count(*) n FROM facts f JOIN outbox o USING(eventId) JOIN mat_activities m ON m.activityId=f.streamId
    WHERE o.state<>'confirmed'`).n, 0);
  assert.equal(f.one(`SELECT count(*) n FROM facts f JOIN mat_activities m ON m.activityId=f.streamId
    WHERE f.streamSeq<>(SELECT count(*) FROM facts p WHERE p.streamId=f.streamId AND p.streamSeq<=f.streamSeq)`).n, 0);
  await f.restart();
  assert.deepEqual((await f.actors()).map(a => a.activity), Array(4).fill(undefined));
  assert.equal(f.requests.length, requests);
});

test('R03 · exact approval does not bypass visibility, current authority, grant, original fact or cutoff', async t => {
  const f = await fixture(t, { aa: 'rest' });
  await f.start('aa');
  f.clock(1010); f.approve(); await f.restart();
  assert.deepEqual(await f.actors(), [{ ...plain('aa'), activity: 'rest' }]);
  for (const sql of ['UPDATE social_actor_state SET occluded=1', "UPDATE social_actor_state SET isolatedZone='secret'",
    "UPDATE world_place_meta SET isPrivate=1 WHERE placeId='study'"])
    assert.deepEqual(f.fault(sql), [], sql);
  assert.deepEqual(f.fault("UPDATE mat_lights SET lit=0 WHERE place='study'"), [{ ...plain('aa'), activity: 'rest' }]);
  for (const sql of [
    'UPDATE people SET permissionVersion=3', 'UPDATE people SET runtimeGeneration=3', "UPDATE people SET tools='[]'",
    "UPDATE tool_migrations SET previewDigest='x'", "UPDATE tool_migrations SET source='other'", 'DELETE FROM tool_migrations',
    "UPDATE town_feature_upgrades SET approval='x'", 'UPDATE town_feature_upgrades SET at=1009', 'DELETE FROM town_feature_upgrades',
    'UPDATE mat_activities SET revision=revision+1', 'UPDATE mat_activities SET generation=2', 'UPDATE mat_activities SET since=1009',
    'UPDATE mat_activities SET progress=11', 'UPDATE mat_activities SET due=1121', 'UPDATE world_actors SET revision=2',
    "UPDATE mat_grants SET rootEventId='x'", "UPDATE mat_effects SET fact='{'", "UPDATE native_calls SET state='pending'",
    "UPDATE facts SET occurredAt=999 WHERE kind='activity.started'", "UPDATE facts SET receiptId='x' WHERE kind='activity.started'",
    "UPDATE outbox SET permissionVersion=99", "UPDATE outbox SET state='NEEDS_ATTENTION'", "UPDATE outbox SET payload='{}'",
    'UPDATE inbox SET filtered=1', 'UPDATE world_clock SET tick=1009', 'UPDATE world_clock SET tick=1120',
    "UPDATE mat_activity_carries SET proof='x'", 'DELETE FROM mat_activity_carries',
  ]) assert.deepEqual(f.fault(sql), [plain('aa')], sql);
  f.db.exec('DELETE FROM mat_activity_carries');
  await f.restart(); await f.restart();
  assert.deepEqual(await f.actors(), [plain('aa')]);
});


test('R03 · a changed source after preview or a substituted host approval cannot seal a carry', async t => {
  const f = await fixture(t, { aa: 'sleep' });
  await f.start('aa');
  f.clock(1005);
  f.approve();
  const unchanged = () => {
    assert.equal(f.one('SELECT permissionVersion FROM people').permissionVersion, 1);
    assert.equal(f.one('SELECT rule FROM mat_activities').rule, 1);
    assert.equal(f.one('SELECT count(*) n FROM tool_migrations').n, 0);
    assert.equal(f.one("SELECT 1 FROM sqlite_schema WHERE name='mat_activity_carries'"), undefined);
  };
  const { eventId, payload } = f.one("SELECT eventId,payload FROM facts JOIN outbox USING(eventId) WHERE kind='activity.started'");
  const update = f.db.prepare('UPDATE outbox SET payload=? WHERE eventId=?');
  update.run('{}', eventId);
  await assert.rejects(f.restart(), /STALE_UPGRADE/);
  unchanged();
  update.run(payload, eventId);
  f.db.exec(`CREATE TRIGGER substitute AFTER INSERT ON tool_migrations BEGIN
    UPDATE tool_migrations SET previewDigest='unapproved' WHERE personaId=NEW.personaId;
  END`);
  await assert.rejects(f.restart(), /UPGRADE_CONFLICT/);
  unchanged();
  f.db.exec('DROP TRIGGER substitute');
  await f.restart();
  assert.deepEqual(await f.actors(), [{ ...plain('aa'), activity: 'preparing', activityLabel: '准备入睡' }]);
});
