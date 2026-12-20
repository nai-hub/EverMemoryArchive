import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,world,tool,data,result} from './ab-fixture.mjs';
import {previewTownUpgrade} from '../src/town-upgrade.mjs';
import {currentPolicy,townTools,lifeCatalogVersion} from '../src/tool-catalog.mjs';

async function legacy(t,solo=false) {
  const original=structuredClone(world);
  delete original.objects;
  for (const p of original.places) delete p.temperature;
  const f=setup(t,{world:original});
  await f.add('reader');if (!solo) await f.add('other');
  f.db.prepare('UPDATE people SET toolCatalogVersion=NULL,toolCatalogDigest=NULL,tools=?').run(JSON.stringify(townTools.slice(0,-3)));
  f.args.world=world;
  await f.restart();
  f.preview=()=>{
    f.db.exec('BEGIN');
    try {return previewTownUpgrade({...f.args,db:f.db,worldInstanceId:'seaside-town-1'});}
    finally {f.db.exec('ROLLBACK');}
  };
  f.chat=async (id,action)=>{
    f.wait(6);
    await f.say(f.one('SELECT session FROM town_people WHERE id=?',id).session,'test');
    f.reply.push(input=>action(data(input),input.tools));
    assert.equal(await f.pulse(false),'completed');
    return result(f.requests.at(-1));
  };
  return f;
}
const stable=f=>['town_people','town_baselines','town_sessions','town_messages','town_model_preferences','town_budget',
  'world_places','world_edges','world_items','world_actors','mat_bodies','mat_cursors','mat_grants','gate_attempt',
  'facts','experiences','cognition_history','town_channel_links'].map(table=>f.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());

test('G18 explicit upgrade keeps identity, scoped reading, paused progress and resources without replay',async t=>{
  const f=await legacy(t);
  const start=await f.chat('reader',({scene})=>tool('read',{itemRef:scene.items.find(i=>i.pages).itemRef}));
  assert.equal(start.status,'accepted');
  f.wait(180);await f.pulse(false);
  assert.equal(f.one('SELECT status FROM mat_activities').status,'paused');
  const before=stable(f),plan=f.preview();
  assert.equal(plan.actors.length,2);
  assert.equal(plan.bookmarks.length,1);
  assert.deepEqual(f.preview(),plan);
  assert.equal(f.one('SELECT count(*) n FROM tool_migrations').n,0);
  f.args.upgradeApproval=plan.approval;
  await f.restart();await f.restart();
  assert.deepEqual(stable(f),before);
  assert.equal(f.preview().status,'applied');
  for (const [table,count] of Object.entries({tool_migrations:2,town_feature_upgrades:1,cognition_continuity:2,
    mat_place_temperatures:6,mat_body_dimensions:2,world_objects:5,object_portions:2,mat_body_place_history:0}))
    assert.equal(f.one(`SELECT count(*) n FROM ${table}`).n,count,table);
  for(const person of f.db.prepare('SELECT * FROM people').all()) {
    assert.equal(currentPolicy(person).catalogVersion,lifeCatalogVersion);
    assert.equal(person.permissionVersion,2);
    assert.equal(person.runtimeGeneration,2);
  }
  const lookup=()=>tool('recall',{query:'海连成一片'});
  assert.equal((await f.chat('reader',lookup)).status,'recalled');
  assert.equal((await f.chat('other',lookup)).status,'unknown');
  const resumed=await f.chat('reader',({life,plan},tools)=>{
    assert.equal(life.body.temperature,'comfortable');
    assert.equal(life.activity.progress,3);
    assert.ok(Array.isArray(plan.commitments));
    assert.ok(tools.find(t=>t.name==='rememberIntent').parameters.properties.operation.enum.includes('commit'));
    return tool('controlActivity',{operation:'resume',activityRef:life.activity.activityRef});
  });
  assert.equal(resumed.status,'committed');
  f.wait(120);await f.pulse(false);
  assert.equal(f.one('SELECT progress FROM mat_cursors').progress,5);
  await f.send('session',{id:'reader'});
  assert.equal((await f.chat('reader',lookup)).status,'unknown');
  await f.chat('reader',({scene})=>tool('move',{destinationRef:scene.destinations.find(d=>d.name.includes('厨房')).destinationRef}));
  const opened=await f.chat('reader',({scene},tools)=>{
    assert.ok(tools.some(t=>t.name==='open'));
    return tool('open',{targetRef:scene.items.find(i=>i.name==='木柜').itemRef});
  });
  assert.equal(opened.status,'committed');
});

test('G18 stale operator approval and final object fault leave all upgrade writes rolled back',async t=>{
  const f=await legacy(t),before=stable(f);
  f.args.upgradeApproval='0'.repeat(64);
  await assert.rejects(f.restart(),/STALE_UPGRADE/);
  f.args.upgradeApproval=f.preview().approval;
  f.db.exec(`CREATE TRIGGER fail_last BEFORE INSERT ON world_objects WHEN NEW.id='cup-white' BEGIN SELECT RAISE(IGNORE); END`);
  await assert.rejects(f.restart(),/OBJECT_FENCE/);
  assert.deepEqual(stable(f),before);
  for(const table of ['tool_migrations','cognition_continuity','world_objects','mat_body_dimensions','mat_place_temperatures'])
    assert.equal(f.one(`SELECT count(*) n FROM ${table}`).n,0);
  assert.equal(f.one('SELECT max(permissionVersion) n FROM people').n,1);
  f.db.exec('DROP TRIGGER fail_last');
  await f.restart();
  assert.equal(f.preview().status,'applied');
});

test('G07 existing 0.5.3 v2 identities retain their pinned definition and can still use plans',async t=>{
  const f=setup(t),session=(await f.add('reader')).people[0].session;
  const original='12d57dcd9cfae38a631ea1f53d5c5f76c4b68bb8a9a6b0f5ab7d1b18af4b70d2';
  f.db.prepare('UPDATE people SET toolCatalogDigest=?').run(original);
  await f.restart();
  await f.say(session,'test');
  f.reply.push(input=>{
    assert.equal(input.tools.find(t=>t.name==='viewPlan').parameters.properties.pageRef,undefined);
    return tool('viewPlan',{timeWindow:{startAt:1,endAt:2,timeZone:'UTC'}});
  });
  assert.equal(await f.pulse(false),'completed');
  assert.equal(result(f.requests.at(-1)).status,'plan');
  assert.equal(f.one('SELECT toolCatalogDigest FROM people').toolCatalogDigest,original);
});

test('G18 approved memory continuity keeps local public, private and personal scopes distinct',async t=>{
  const f=await legacy(t,true);
  const ask=async (room,text,query)=>{
    f.wait(16);
    await f.say(room,text,room==='public'?'reader':null);
    f.reply.push(()=>tool('recall',{query}));
    assert.equal(await f.pulse(false),'completed');
    return result(f.requests.at(-1));
  };
  const room=f.one("SELECT session FROM town_people WHERE id='reader'").session;
  await ask('public','公开潮汐','无匹配');
  await ask(room,'私人贝壳','无匹配');
  f.args.upgradeApproval=f.preview().approval;
  await f.restart();
  assert.equal((await ask('public','test','公开潮汐')).status,'recalled');
  assert.equal((await ask(room,'test','私人贝壳')).status,'recalled');
  assert.equal((await ask('public','test','私人贝壳')).status,'unknown');
  assert.equal((await ask(room,'test','公开潮汐')).status,'unknown');
  f.db.exec("UPDATE people SET permissionVersion=permissionVersion+1,runtimeGeneration=runtimeGeneration+1 WHERE personaId='reader'");
  assert.equal((await ask(room,'test','私人贝壳')).status,'unknown');
});

test('M2/M3 · second explicit grant carries same-room memory, bookmark and sleep, faults roll back atomically', async t=>{
  const {previewM2M3Upgrade}=await import('../src/town-upgrade.mjs');
  const f=await legacy(t);
  await f.chat('reader',({scene})=>tool('read',{itemRef:scene.items.find(i=>i.pages).itemRef}));
  f.wait(180);await f.pulse(false);
  f.args.upgradeApproval=f.preview().approval;
  await f.restart();
  delete f.args.upgradeApproval;
  await f.chat('other',()=>tool('sleep',{duration:600}));
  f.wait(60);await f.pulse(false);
  const preview=(options={})=>{
    f.db.exec('BEGIN');
    try {return previewM2M3Upgrade({...f.args,db:f.db,worldInstanceId:'seaside-town-1',authorizeTools:true,...options});}
    finally {f.db.exec('ROLLBACK');}
  };
  const plan=preview(),before=stable(f),attempts=f.one('SELECT count(*) n FROM gate_attempt').n;
  assert.throws(()=>preview({projectId:'other'}),/UPGRADE_CONFLICT/);
  assert.notEqual(preview({authorizeTools:false}).approval,plan.approval);
  f.args.m2m3Approval=plan.approval;
  for (const table of ['mat_body_rule_state','tool_migrations','town_feature_upgrades']) {
    f.db.exec(`CREATE TRIGGER fail_migration BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'fault'); END`);
    await assert.rejects(f.restart(),/fault/);
    assert.deepEqual(stable(f),before);
    assert.deepEqual(preview(),plan);
    f.db.exec('DROP TRIGGER fail_migration');
  }
  await f.restart();await f.restart();await f.restart();
  assert.equal(preview().status,'applied');
  assert.equal(f.one('SELECT count(*) n FROM people WHERE permissionVersion=3 AND runtimeGeneration=3').n,2);
  assert.equal(f.one('SELECT count(*) n FROM mat_activities WHERE permissionVersion=3 AND runtimeGeneration=3 AND rule=2').n,2);
  assert.equal(f.one('SELECT count(*) n FROM gate_attempt').n,attempts);
  const lookup=()=>tool('recall',{query:'海连成一片'});
  assert.equal((await f.chat('reader',lookup)).status,'recalled');
  const resumed=await f.chat('reader',({life})=>{
    assert.equal(life.activity.progress,3);
    return tool('controlActivity',{operation:'resume',activityRef:life.activity.activityRef});
  });
  assert.equal(resumed.status,'committed');
  f.wait(600);await f.pulse(false);
  assert.equal(f.one("SELECT count(*) n FROM mat_activities WHERE status='completed'").n,2);
  assert.equal((await f.chat('other',lookup)).status,'unknown');
});
