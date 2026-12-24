import test from 'node:test';
import assert from 'node:assert/strict';
import {setup, world, tool, data, result} from './ab-fixture.mjs';
import {sceneCatalogVersion, townTools} from '../src/tool-catalog.mjs';
import {previewTownUpgrade} from '../src/town-upgrade.mjs';
import {worldManagement} from '../src/world-management.mjs';
import {activitySource} from '../src/material.mjs';

const worldInstanceId = 'seaside-town-1';
async function actor(t, options = {}) {
  const f = setup(t, options);
  const room = (await f.add('reader')).people[0].session;
  f.act = async (choose, status = 'committed') => {
    f.wait(6);
    await f.say(room, 'test');
    f.reply.push(input => choose(data(input)));
    assert.equal(await f.pulse(false), 'completed');
    const r = result(f.requests.at(-1));
    assert.equal(r.status, status);
    return r;
  };
  return f;
}

function confirmed(f, kind) {
  const rows = f.db.prepare(`SELECT f.*,o.state,i.cursor,coalesce(w.fact,m.fact) effect FROM facts f
    LEFT JOIN world_effects w ON w.event_id=f.eventId AND w.receipt_id=f.receiptId
    LEFT JOIN mat_effects m ON m.eventId=f.eventId AND m.receiptId=f.receiptId
    LEFT JOIN outbox o ON o.eventId=f.eventId AND o.consumerId='personal' AND o.recipientRef='reader' AND o.purpose='memory'
    LEFT JOIN inbox i USING(eventId,consumerId,recipientRef,purpose)
    WHERE f.streamId=(SELECT streamId FROM facts WHERE kind=? ORDER BY seq LIMIT 1) ORDER BY f.seq`).all(kind);
  assert.ok(rows.length);
  return rows.map((r, index) => {
    const a = JSON.parse(r.effect);
    assert.equal(a.sequenceBasis, 'published');
    assert.equal(a.schemaVersion, 1);
    assert.equal(a.seq, index + 1);
    assert.equal(r.streamSeq, a.seq);
    assert.equal(a.afterRevision, a.beforeRevision + 1);
    assert.equal(r.state, 'confirmed');
    assert.equal(r.cursor, r.seq);
    return a;
  });
}

test('watering changes water revision outside the shared drink and transfer stream', async t => {
  const f = await actor(t, {catalogVersion: sceneCatalogVersion, bodyRule: 2});
  f.db.exec("UPDATE world_entities SET placeId='terrace' WHERE id='glass'");
  await f.act(({scene}) => tool('move', {destinationRef: scene.destinations.find(d => d.name === '海景露台').destinationRef}));
  const glass = scene => [...scene.items, ...scene.inventory].find(i => i.name === '一壶凉水').itemRef;
  const watered = await f.act(({scene}) => {
    const plant = scene.items.find(i => i.name === '薄荷盆栽');
    return tool('use', {targetRef: plant.itemRef, affordanceRef: plant.affordanceRef, inputRefs: [glass(scene)]});
  });
  assert.equal(watered.hydrated, true);
  for (const name of ['drink','take','drink','put','drink']) {
    await f.act(({scene}) => tool(name, {itemRef: glass(scene), ...(name === 'put' && {destinationRef: scene.place.destinationRef})}));
  }
  const events = confirmed(f, 'item.consumed');
  assert.deepEqual(events.map(e => e.type), ['item.consumed','item.transferred','item.consumed','item.transferred','item.consumed']);
  assert.deepEqual(events.map(e => e.beforeRevision), [2,3,4,5,6]);
});

test('approved bookmark upgrade resumes reading across a silent revision', async t => {
  const old = structuredClone(world);
  delete old.objects;
  for (const p of old.places) delete p.temperature;
  const f = await actor(t, {world: old});
  f.db.prepare('UPDATE people SET toolCatalogVersion=NULL,toolCatalogDigest=NULL,tools=?').run(JSON.stringify(townTools.slice(0,-3)));
  f.args.world = world;
  await f.restart();
  await f.act(({scene}) => tool('read', {itemRef: scene.items.find(i => i.pages).itemRef}), 'accepted');
  f.wait(180);
  await f.pulse(false);
  f.db.exec('BEGIN');
  try { f.args.upgradeApproval = previewTownUpgrade({...f.args, db:f.db, worldInstanceId}).approval; }
  finally { f.db.exec('ROLLBACK'); }
  await f.restart();
  await f.act(({life}) => tool('controlActivity', {operation:'resume', activityRef:life.activity.activityRef}));
  f.wait(60);
  await f.pulse(false);
  const events = confirmed(f, 'activity.started');
  assert.equal(events.at(-1).visible.progress, 4);
  assert.equal(events.at(-1).afterRevision, events.length + 1);
  const activity = f.one('SELECT * FROM mat_activities');
  assert.ok(activitySource(f.db, activity));
  assert.equal((await f.state()).world.actors[0].activity, 'read');
  f.db.exec('BEGIN');
  try {
    f.db.prepare(`UPDATE mat_effects SET fact=json_set(fact,'$.beforeRevision',0) WHERE eventId=?`).run(events.at(-1).eventId);
    assert.equal(activitySource(f.db, activity), null);
    f.db.prepare(`UPDATE mat_effects SET fact='{' WHERE eventId=?`).run(events.at(-1).eventId);
    assert.equal(activitySource(f.db, activity), null);
  } finally { f.db.exec('ROLLBACK'); }
});

test('departure and return advance actor revision between two moves', async t => {
  const f = await actor(t);
  const move = () => f.act(({scene}) => tool('move', {destinationRef: scene.destinations[0].destinationRef}));
  await move();
  const w = worldManagement({db:f.db, worldInstanceId, bodyRule:1});
  f.db.exec('BEGIN IMMEDIATE');
  try {
    const ctx = {personaId:'reader', soulId:'soul', generation:2, sourceTick:w.tick()};
    w.depart({...ctx, transferId:'out', fromWorld:worldInstanceId, toWorld:'other'});
    const back = {...ctx, transferId:'back', fromWorld:'other', toWorld:worldInstanceId, generation:3,
      name:'reader', returning:true, tick:w.tick(), placeId:w.landings()[0].id};
    w.arrive(back);
    w.relocate(back);
    f.db.exec('COMMIT');
  } finally { if (f.db.isTransaction) f.db.exec('ROLLBACK'); }
  await move();
  assert.deepEqual(confirmed(f, 'presence.moved').map(e => e.beforeRevision), [1,4]);
});
