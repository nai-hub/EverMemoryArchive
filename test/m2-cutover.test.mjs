import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,world,tool} from './ab-fixture.mjs';
import {previewM2M3Upgrade,cutoverSeconds} from '../src/town-upgrade.mjs';
import {sceneCatalogVersion} from '../src/tool-catalog.mjs';

async function fixture(t) {
  const f=setup(t,{worldClock:()=>2000});
  const {session}=(await f.add('sea')).people[0];
  const preview=(cutover,more={})=>{
    f.db.exec('BEGIN');
    try {return previewM2M3Upgrade({db:f.db,projectId:'demo',worldInstanceId:'seaside-town-1',world,authorizeTools:true,cutover,...more});}
    finally {f.db.exec('ROLLBACK');}
  };
  const clock=tick=>f.db.prepare('UPDATE world_clock SET tick=?').run(tick);
  Object.assign(f.args,{catalogVersion:sceneCatalogVersion,bodyRule:2});
  return {...f,session,preview,clock};
}

test('M2/M3 online approval binds a closed clock interval and cuts at the actual persisted tick',async t=>{
  const f=await fixture(t),from=2000,end=from+cutoverSeconds;
  const exact=f.preview(),plan=f.preview(from);
  assert.notEqual(exact.approval,plan.approval);
  assert.throws(()=>f.preview(from+1),/STALE_UPGRADE/);
  assert.throws(()=>f.preview(from,{authorizeTools:false}),/STALE_UPGRADE/);
  f.clock(end);
  assert.equal(f.preview(from).approval,plan.approval);
  assert.notEqual(f.preview().approval,exact.approval);
  assert.notEqual(f.preview(from+1).approval,plan.approval);
  f.clock(end+1);
  Object.assign(f.args,{m2m3Approval:plan.approval,m2m3Cutover:from});
  await assert.rejects(f.restart(),/STALE_UPGRADE/);
  assert.equal(f.one('SELECT rule FROM mat_bodies').rule,1);
  f.clock(end);await f.restart();
  assert.equal(f.one('SELECT at FROM mat_bodies WHERE rule=2').at,end);
  assert.equal(f.one('SELECT at FROM town_feature_upgrades').at,end);
  f.clock(end+1);await f.restart();await f.restart();
  assert.equal(f.one('SELECT count(*) n FROM tool_migrations').n,1);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,0);
});

test('M2/M3 online approval rejects changed scene, bodies, unconsumed turns or expired rest',async t=>{
  const f=await fixture(t),plan=f.preview(2000);
  for (const sql of ["UPDATE entity_containers SET opened=1-opened WHERE entityId='casement'",
    "UPDATE world_entities SET revision=revision+1 WHERE id='plant'",'UPDATE mat_bodies SET hunger=hunger+1',
    'UPDATE town_revision SET version=version+1']) {
    f.db.exec('BEGIN');
    try {
      f.db.exec(sql);
      const changed=previewM2M3Upgrade({db:f.db,projectId:'demo',worldInstanceId:'seaside-town-1',world,authorizeTools:true,cutover:2000});
      assert.notEqual(changed.approval,plan.approval);
    } finally {f.db.exec('ROLLBACK');}
  }
  await f.say(f.session,'休息');
  assert.throws(()=>f.preview(2000),/UPGRADE_NOT_IDLE/);
  f.reply.push(()=>tool('rest',{duration:600}));
  assert.equal(await f.pulse(false),'completed');
  const {due}=f.one("SELECT due FROM mat_activities WHERE status='active'");
  f.clock(due-1);const resting=f.preview(due-1);
  assert.equal(resting.activities.length,1);
  f.clock(due);assert.throws(()=>f.preview(due-1),/UPGRADE_NOT_IDLE/);
});

test('online preflight defers a new private intent; unapproved reopen keeps all choices',async t=>{
  const f=await fixture(t),plan=f.preview(2000);
  await f.say(f.session,'private');
  f.reply.push(()=>tool('rememberIntent',{operation:'create',text:'private'}));
  assert.equal(await f.pulse(false),'completed');
  assert.throws(()=>f.preview(),/UPGRADE_CONFLICT/);
  Object.assign(f.args,{m2m3Approval:plan.approval,m2m3Cutover:2000});
  await assert.rejects(f.restart(),/UPGRADE_NOT_IDLE/);
  delete f.args.m2m3Approval;delete f.args.m2m3Cutover;
  await f.restart();
  assert.equal(f.one('SELECT count(*) n FROM tool_migrations').n,0);
  assert.equal(f.one('SELECT rule FROM mat_bodies').rule,1);
  assert.equal(f.one('SELECT count(*) n FROM intentions WHERE active=1').n,1);
});
