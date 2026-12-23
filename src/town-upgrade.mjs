import {SEASIDE_INSTANCE} from './world-pack.mjs';
// Local owner only. A tool, message, API request or ordinary restart cannot
// authorize this transition. The approved projection must still match at boot.
import {digest,previewPolicy} from './runtime.mjs';
import {currentPolicy,lifeCatalogVersion,sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion,townTools,sceneTownTools,bionicTownTools,ecologyTownTools,culinaryTownTools,perceptionTownTools} from './tool-catalog.mjs';
import {worldLimit,seedSights} from './world.mjs';
import {objectRules,floorCount,ensureEntityTables,ensureObjectTables,ensureTransparentObjects,seedFacilities,seedPlantStates,seedCraftResources,upgradeLegacyCookware,reviseReadableEntity} from './object-rules.mjs';
import {SEASIDE_COOKBOOK_PAGES} from './craft-recipes.mjs';
import {resolveDefId} from './item-catalog.mjs';
import {enableTemperature,carryBookmark,carryActivity,activitySource,recordActivityCarry,upgradeBodyRule,syncEnvironmentLights} from './material.mjs';
import {ensureEnvironmentTables,enableEnvironment,seedPlaceEnvironment} from './environment-rules.mjs';
import {ensureWorldSources} from './world-agent.mjs';
import {carryMemories,personalIntentions,previewSoloIntentions,carrySoloIntention,remediateMemoryDuplicates} from './cognition.mjs';
import {roomMemoryKey,backfillChatThreadState} from './town-room.mjs';

const policy={enabled:true,tools:townTools,catalogVersion:lifeCatalogVersion};
const scenePolicy={enabled:true,tools:sceneTownTools,catalogVersion:sceneCatalogVersion};
const chatPolicy={enabled:true,tools:sceneTownTools,catalogVersion:chatCatalogVersion};
const bionicPolicy={enabled:true,tools:bionicTownTools,catalogVersion:bionicCatalogVersion};
const ecologyPolicy={enabled:true,tools:ecologyTownTools,catalogVersion:ecologyCatalogVersion};
const culinaryPolicy={enabled:true,tools:culinaryTownTools,catalogVersion:culinaryCatalogVersion};
const perceptionPolicy={enabled:true,tools:perceptionTownTools,catalogVersion:perceptionCatalogVersion};
const check=(ok,reason='UPGRADE_CONFLICT')=>{if (!ok) throw Error(reason);};
const feature='seaside-life-054';
const m2m3Feature='seaside-m2-m3';
const chatFeature='seaside-r11-chat';
const memoryFeature='seaside-r12-memory';
const livingFeature='seaside-r13-living';
const entitiesFeature='seaside-r13-entities';
const ecologyFeature='seaside-r13-ecology';
const craftFeature='seaside-r13-craft';
const culinaryFeature='seaside-r14-culinary';
const memoryDedupeFeature='seaside-r14-memory-dedupe';
const perceptionFeature='seaside-r15-perception';
const hasTbl=(db,n)=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(n);
const m2m3FacilityTemplates=new Set(['seat','planter','vessel','storage','panel']);
const unsettled=[
  "turns WHERE state IN ('running','queued')", "native_calls WHERE state='pending'",
  "world_agent_calls WHERE state='pending'", "gate_attempt WHERE state IN ('possible','reserved','metered')",
];
const pendingTurns=[
  "town_inputs WHERE status='pending'", "outbox WHERE state='pending'",
  "town_channel_outbox WHERE status IN ('SENDING','ACCEPTED')", 'town_channel_links WHERE action IS NOT NULL',
  "life_opportunities WHERE state IN ('pending','attached')",
];
const pendingPlans=[
  "joint_activities WHERE state='active'", "appointments WHERE state IN ('scheduled','active')",
  "world_invitations WHERE state IN ('open','accepted')",
  'commitments',
];
const idle=[...unsettled,...pendingTurns,...pendingPlans,'intentions WHERE active<>0',"mat_activities WHERE status='active'",'mat_place_temperatures',
  'mat_body_dimension_registry','mat_body_dimensions','mat_body_place_history',
];
export function previewTownUpgrade({db,projectId,worldInstanceId,world}) {
  check(db.isTransaction && worldInstanceId===SEASIDE_INSTANCE);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const store=one('SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1',projectId,worldInstanceId);
  check(store && !one("SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'"));
  if (one("SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'")) {
    const prior=one('SELECT approval FROM town_feature_upgrades WHERE feature=?',feature);
    if (prior) return {status:'applied',approval:prior.approval};
  }
  const idleTables=[...idle,...(hasTbl(db,'world_entities')?['entity_origins','entity_portions']:['world_objects','object_origins','object_portions'])];
  for (const condition of idleTables) check(!one(`SELECT 1 FROM ${condition} LIMIT 1`),'UPGRADE_NOT_IDLE_OR_NOT_LEGACY');
  const people=db.prepare(`SELECT p.personaId,p.permissionVersion,p.runtimeGeneration,p.enabled,p.tools,p.toolCatalogVersion,
    p.toolCatalogDigest,t.session,a.place,a.revision FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`).all();
  check(people.length>0 && people.length<=16 && ['people','town_people','world_actors'].every(t=>one(`SELECT count(*) n FROM ${t}`).n===people.length));
  const actors=people.map(p=>{
    check(p.enabled===1 && p.toolCatalogVersion===null && currentPolicy(p));
    const preview=previewPolicy({projectId,worldInstanceId},p,p.permissionVersion,policy);
    check(!preview.removed.length && preview.added.join(',')==='open,close,use');
    return {...p,previewDigest:preview.previewDigest};
  });
  const bookmarks=db.prepare(`SELECT activityId,personaId,permissionVersion,runtimeGeneration,revision,itemId,contentRevision,progress
    FROM mat_activities WHERE status='paused' ORDER BY activityId`).all();
  for (const b of bookmarks) {
    check(actors.some(p=>p.personaId===b.personaId && p.permissionVersion===b.permissionVersion && p.runtimeGeneration===b.runtimeGeneration));
    check(one(`SELECT 1 FROM mat_activities a JOIN mat_cursors USING(personaId,itemId,contentRevision,progress)
      WHERE a.activityId=? AND a.action='read' AND a.lease IS NULL AND a.due IS NULL`,b.activityId));
  }
  const places=world.places.map(({id,temperature})=>({id,temperature}));
  check(places.length===one('SELECT count(*) n FROM world_places').n && places.every(p=>one('SELECT 1 FROM world_places WHERE id=?',p.id)));
  const entityTbl=hasTbl(db,'world_entities')?'world_entities':'world_items';
  for (const o of world.objects) {
    check(!one(`SELECT 1 FROM ${entityTbl} WHERE id=?`,o.id));
    if (o.placeId) check(floorCount(db,o.placeId)+world.objects.filter(v=>v.placeId===o.placeId).length<=worldLimit);
  }
  const projection={feature,store,actors,bookmarks,places,objects:world.objects,revision:one('SELECT version FROM town_revision').version};
  return {status:'ready',approval:digest(projection),actors,bookmarks,places,objects:world.objects};
}

export function applyTownUpgrade(options) {
  const {db,core,approval,ms}=options;
  const pending=previewTownUpgrade(options);
  check(approval===pending.approval,'STALE_UPGRADE');
  if (pending.status==='applied') return;
  const {actors,places,objects,bookmarks}=pending;
  const at=db.prepare('SELECT tick FROM world_clock').get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  for (const actor of actors) {
    const {personaId,permissionVersion,previewDigest,session}=actor;
    check(core.authorizeToolMigration(personaId,permissionVersion,{...policy,previewDigest}));
    carryMemories(db,actor,roomMemoryKey(session,permissionVersion),roomMemoryKey(session,permissionVersion+1),
      roomMemoryKey('public',permissionVersion),roomMemoryKey('public',permissionVersion+1));
  }
  for (const bookmark of bookmarks) carryBookmark(db,bookmark);
  enableTemperature(db,at,places);
  objectRules(db,()=>at,null,worldLimit).seed(objects,actors);
  check(db.prepare('INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)')
    .run(feature,approval,at,ms,actors.length,bookmarks.length).changes===1);
  check(!db.prepare('PRAGMA foreign_key_check').get());
}

// An online owner can approve a bounded clock interval instead of one tick.
// Only the clock can drift. Scene sources, bodies, plans and grants stay fenced.
export const cutoverSeconds=120;
export function previewM2M3Upgrade({db,projectId,worldInstanceId,world,toRule=2,authorizeTools=false,cutover}) {
  check(db.isTransaction && toRule===2 && typeof authorizeTools==='boolean' && worldInstanceId===SEASIDE_INSTANCE);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const store=one('SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1',projectId,worldInstanceId);
  check(store && !one("SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'") && one('SELECT 1 FROM world_seed'));
  const featureKey=authorizeTools?m2m3Feature:m2m3Feature+'-body';
  if (one("SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'")) {
    const prior=one('SELECT approval FROM town_feature_upgrades WHERE feature=?',featureKey);
    if (prior) return {status:'applied',approval:prior.approval};
  }
  // The cutover cannot consume or re-authorize queued choices. A body-only
  // conversion keeps pending plans; a tool grant must wait for them to settle.
  for(const condition of unsettled)
    check(!one(`SELECT 1 FROM ${condition} LIMIT 1`),'UPGRADE_NOT_IDLE');
  if (authorizeTools) {
    for (const condition of [...pendingTurns,...pendingPlans]) check(!one(`SELECT 1 FROM ${condition} LIMIT 1`),'UPGRADE_NOT_IDLE');
  }
  const tick=one('SELECT tick FROM world_clock').tick;
  const online=cutover!==undefined;
  if (online) check(authorizeTools && Number.isSafeInteger(cutover) && cutover>=0 &&
    Number.isSafeInteger(cutover+cutoverSeconds) && tick>=cutover && tick<=cutover+cutoverSeconds,'STALE_UPGRADE');
  const bodies=all('SELECT * FROM mat_bodies ORDER BY personaId');
  const activities=all(`SELECT * FROM mat_activities WHERE status IN ('active','paused') ORDER BY activityId`);
  const bookmarks=activities.filter(a=>a.action==='read' && a.status==='paused');
  const people=all(`SELECT p.*,t.session FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`);
  check(people.length===bodies.length && people.length<=16 && ['people','town_people','world_actors'].every(t=>one(`SELECT count(*) n FROM ${t}`).n===people.length));
  const actors=people.map(p=>{
    const {personaId,permissionVersion,runtimeGeneration,session}=p;
    let preview;
    if(authorizeTools && p.enabled && p.toolCatalogVersion!==sceneCatalogVersion) {
      check(p.toolCatalogVersion===lifeCatalogVersion && currentPolicy(p));
      preview=previewPolicy({projectId,worldInstanceId},p,permissionVersion,scenePolicy);
      check(preview && !preview.removed.length && preview.added.join(',')==='focus');
    }
    return {personaId,permissionVersion,runtimeGeneration,session,enabled:p.enabled,catalog:p.toolCatalogDigest,
      ...(preview && {previewDigest:preview.previewDigest})};
  });
  // A private create, pause or edit during handoff is normal activity, not
  // an invitation to reinterpret the new scope. Evidence/CAS faults still fail.
  if (online) check(!one(`SELECT 1 FROM intentions i JOIN intent_scope s USING(intentId)
    WHERE i.active<>0 AND (s.sessionId<>'' OR i.revision>1 OR i.active=2) LIMIT 1`),'UPGRADE_NOT_IDLE');
  const intentions=authorizeTools?previewSoloIntentions(db,actors):[];
  for (const a of activities) {
    if (online && a.status==='active') check(a.since<=tick && a.due!==null && a.due>tick &&
      one('SELECT 1 FROM mat_grants WHERE activityId=? AND generation=?',a.activityId,a.generation),'UPGRADE_NOT_IDLE');
    check(!a.lease && !a.attempts && actors.some(p=>p.enabled && p.personaId===a.personaId &&
      p.permissionVersion===a.permissionVersion && p.runtimeGeneration===a.runtimeGeneration),'UPGRADE_NOT_IDLE');
  }
  const carries=[];
  for (const a of activities) {
    if (a.status!=='active' || !actors.some(p=>p.personaId===a.personaId && p.previewDigest)) continue;
    const source=activitySource(db,a);
    if (source && a.since<=tick && a.due>tick) carries.push({activityId:a.activityId,source});
  }
  const transparentObjects=(world?.objects??[]).filter(o=>o?.transparent===true && o?.shape==='panel');
  const m2m3WorldFacilities=(world?.facilities??[]).filter(f=>m2m3FacilityTemplates.has(f?.template));
  const facilities=m2m3WorldFacilities.filter(f=>one('SELECT 1 FROM world_places WHERE id=?',f.placeId));
  const sights=(world?.sights??[]).filter(s=>one('SELECT 1 FROM world_places WHERE id=?',s.placeId));
  const plants=(world?.items??[]).filter(i=>i?.id==='plant'||i?.template==='planter');
  const sources=[];
  if (online) {
    check(actors.length && actors.every(a=>a.enabled===1) && bodies.every(b=>b.at<=tick));
    check(facilities.length===m2m3WorldFacilities.length && sights.length===world.sights.length);
    const unified=hasTbl(db,'world_entities');
    for (const o of transparentObjects) {
      const row=unified
        ? one("SELECT e.id,e.name,e.placeId,e.fixed,ec.capacity,ec.opened,ec.transparent,e.rule,e.revision FROM world_entities e JOIN entity_containers ec ON ec.entityId=e.id WHERE e.id=? AND e.placeId=? AND e.fixed=1 AND ec.capacity=0 AND ec.acceptTags='[]'",o.id,o.placeId)
        : one("SELECT id,name,place AS placeId,fixed,capacity,opened,transparent,rule,revision FROM world_objects WHERE id=? AND place=? AND fixed=1 AND shape='panel'",o.id,o.placeId);
      check(row);sources.push(row);
    }
    for (const p of plants) {
      const row=unified
        ? one('SELECT id,name,placeId,holderId,revision FROM world_entities WHERE id=?',p.id)
        : one('SELECT id,name,place AS placeId,holder AS holderId,revision FROM world_items WHERE id=?',p.id);
      check(row);sources.push(row,one('SELECT * FROM world_plant_states WHERE itemId=?',p.id)??null);
    }
    for (const f of facilities) {
      const row=unified
        ? one('SELECT e.id,e.name,e.placeId,ef.template,ef.capacity,ef.affordances,e.rule,ef.source,e.revision FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.id=?',f.id)
        : one('SELECT id,name,placeId,template,capacity,affordances,rule,source,revision FROM world_facilities WHERE id=?',f.id);
      const floor=floorCount(db,f.placeId);
      check(row ? row.source==='seed' && row.template===f.template && row.placeId===f.placeId &&
        row.capacity===f.capacity && row.name===f.name && row.affordances===JSON.stringify(f.affordances) && row.rule===1 :
        floor<worldLimit && (unified ? !one('SELECT 1 FROM world_entities WHERE id=?',f.id)
          : one('SELECT count(*) n FROM world_facilities').n<48 && !one('SELECT 1 FROM world_objects WHERE id=?',f.id) && !one('SELECT 1 FROM world_items WHERE id=?',f.id)));
      sources.push(row??null,floor);
    }
    for (const s of sights) {
      const row=one('SELECT * FROM world_sights WHERE id=?',s.id);
      check(!row || (row.placeId===s.placeId && row.name===s.name && row.focusable===+(s.focusable??true)));
      const vias=all('SELECT * FROM world_sight_vias WHERE sightId=? ORDER BY placeId,objectId',s.id);
      check(vias.every(v=>s.via.some(w=>w.placeId===v.placeId && w.objectId===v.objectId)));
      sources.push(row??null,vias);
    }
  }
  const projection={feature:featureKey,store,projectId,worldInstanceId,toRule,authorizeTools,bodies,activities,bookmarks,
    ...(carries.length && {carries}),intentions,tick:online?{from:cutover,through:cutover+cutoverSeconds,sources}:tick,revision:one('SELECT version FROM town_revision').version,
    transparentObjects,facilities,sights,plants,actors};
  return {status:'ready',featureKey,approval:digest(projection),toRule,bodies,activities,bookmarks,intentions,carries,
    transparentObjects,facilities,sights,plants,actors};
}

export function applyM2M3Upgrade(options) {
  const {db,approval,ms=Date.now(),toRule=2,core,authorizeTools=false}=options;
  const pending=previewM2M3Upgrade(options);
  if (pending.status==='applied') {
    check(approval===pending.approval,'STALE_UPGRADE');
    return {status:'applied',approval:pending.approval};
  }
  check(approval===pending.approval,'STALE_UPGRADE');
  const at=db.prepare('SELECT tick FROM world_clock').get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  upgradeBodyRule(db,at,{toRule,carries:new Set(pending.carries.map(c=>c.activityId))});
  personalIntentions(db).migrate();
  ensureTransparentObjects(db,pending.transparentObjects);
  seedFacilities(db,pending.facilities,true,worldLimit);
  seedPlantStates(db,pending.plants,true);
  seedSights(db,pending.sights,true);
  if (authorizeTools) {
    check(core);
    for (const actor of pending.actors) {
      if (actor.previewDigest) {
        const {personaId,permissionVersion:v,session}=actor;
        check(core.authorizeToolMigration(personaId,v,{...scenePolicy,previewDigest:actor.previewDigest}));
        carryMemories(db,actor,roomMemoryKey(session,v),roomMemoryKey(session,v+1),roomMemoryKey('public',v),roomMemoryKey('public',v+1));
        for (const row of pending.intentions.filter(i=>i.personaId===personaId)) carrySoloIntention(db,row);
        for (const a of pending.activities.filter(a=>a.personaId===personaId)) {
          if (a.action==='read' && a.status==='paused') carryBookmark(db,a);
          else carryActivity(db,a);
        }
      }
    }
  }
  check(db.prepare('INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)')
    .run(pending.featureKey,approval,at,ms,pending.bodies.length,pending.bookmarks.length).changes===1);
  if (pending.carries.length) {
    const upgrade=db.prepare('SELECT * FROM town_feature_upgrades WHERE feature=?').get(pending.featureKey);
    check(upgrade?.approval===approval && upgrade.at===at);
    for (const {activityId,source} of pending.carries) {
      const a=pending.activities.find(a=>a.activityId===activityId);
      const actor=pending.actors.find(p=>p.personaId===a.personaId);
      check(db.prepare(`SELECT 1 FROM tool_migrations WHERE personaId=? AND permissionVersion=? AND previewDigest=?`)
        .get(a.personaId,a.permissionVersion+1,actor.previewDigest));
      recordActivityCarry(db,a,source,upgrade);
    }
  }
  check(!db.prepare('PRAGMA foreign_key_check').get());
  return {status:'applied',approval,at};
}

export function migrateChatThreadState(db, ms = Date.now()) {
  return backfillChatThreadState(db, ms);
}

export function previewChatUpgrade({db, projectId, worldInstanceId, authorizeTools = false}) {
  check(db.isTransaction && typeof authorizeTools === 'boolean' && worldInstanceId === SEASIDE_INSTANCE);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const store = one(`SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1`, projectId, worldInstanceId);
  check(store && !one(`SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'`) && one(`SELECT 1 FROM world_seed`));
  const featureKey = authorizeTools ? chatFeature : chatFeature + '-state';
  if (one(`SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'`)) {
    const prior = one(`SELECT approval FROM town_feature_upgrades WHERE feature=?`, featureKey);
    if (prior) return { status: 'applied', approval: prior.approval };
  }
  const people = all(`SELECT p.*, t.session FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`);
  check(people.length > 0 && people.length <= 16 && ['people','town_people','world_actors'].every(t => one(`SELECT count(*) n FROM ${t}`).n === people.length));
  const actors = people.map(p => {
    const {personaId, permissionVersion, runtimeGeneration, session} = p;
    let preview;
    if (authorizeTools && p.enabled && p.toolCatalogVersion !== chatCatalogVersion) {
      check([sceneCatalogVersion, lifeCatalogVersion].includes(p.toolCatalogVersion) && currentPolicy(p));
      preview = previewPolicy({projectId, worldInstanceId}, p, permissionVersion, chatPolicy);
      check(preview && !preview.removed.length);
    }
    return { personaId, permissionVersion, runtimeGeneration, session, enabled: p.enabled, catalog: p.toolCatalogDigest,
      ...(preview && { previewDigest: preview.previewDigest }) };
  });
  const maxPublic = one(`SELECT coalesce(max(seq),0) s FROM town_messages WHERE room='public'`).s;
  const backfill = people.flatMap(p => {
    const readPublic = one(`SELECT coalesce(max(r.seq),0) s FROM town_readings r JOIN turns t USING(turnId)
      JOIN town_messages m USING(seq) WHERE t.personaId=? AND m.room='public'`, p.personaId).s;
    const rows = [{ personaId: p.personaId, room: 'public', lastReadSeq: Math.max(maxPublic, readPublic) }];
    if (p.session) {
      const maxDm = one(`SELECT coalesce(max(seq),0) s FROM town_messages WHERE room=?`, p.session).s;
      const readDm = one(`SELECT coalesce(max(r.seq),0) s FROM town_readings r JOIN turns t USING(turnId)
        JOIN town_messages m USING(seq) WHERE t.personaId=? AND m.room=?`, p.personaId, p.session).s;
      rows.push({ personaId: p.personaId, room: p.session, lastReadSeq: Math.max(maxDm, readDm) });
    }
    return rows;
  });
  const projection = { feature: featureKey, store, projectId, worldInstanceId, authorizeTools,
    revision: one(`SELECT version FROM town_revision`).version, actors, backfill };
  return { status: 'ready', featureKey, approval: digest(projection), actors, backfill };
}

export function applyChatUpgrade(options) {
  const { db, approval, ms = Date.now(), core, authorizeTools = false } = options;
  const pending = previewChatUpgrade(options);
  if (pending.status === 'applied') {
    check(approval === pending.approval, 'STALE_UPGRADE');
    return { status: 'applied', approval: pending.approval };
  }
  check(approval === pending.approval, 'STALE_UPGRADE');
  const at = db.prepare(`SELECT tick FROM world_clock`).get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  const migration = migrateChatThreadState(db, ms);
  if (authorizeTools) {
    check(core);
    for (const actor of pending.actors) {
      if (actor.previewDigest) {
        const { personaId, permissionVersion: v, session } = actor;
        check(core.authorizeToolMigration(personaId, v, { ...chatPolicy, previewDigest: actor.previewDigest }));
        carryMemories(db, actor, roomMemoryKey(session, v), roomMemoryKey(session, v + 1), roomMemoryKey('public', v), roomMemoryKey('public', v + 1));
      }
    }
  }
  check(db.prepare(`INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)`)
    .run(pending.featureKey, approval, at, ms, pending.actors.length, 0).changes === 1);
  check(!db.prepare(`PRAGMA foreign_key_check`).get());
  return { status: 'applied', approval, at, ...migration };
}

export function previewMemoryUpgrade({db, projectId, worldInstanceId}) {
  check(db.isTransaction && worldInstanceId === SEASIDE_INSTANCE);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const store = one(`SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1`, projectId, worldInstanceId);
  check(store && !one(`SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'`) && one(`SELECT 1 FROM world_seed`));
  const featureKey = memoryFeature;
  if (one(`SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'`)) {
    const prior = one(`SELECT approval FROM town_feature_upgrades WHERE feature=?`, featureKey);
    if (prior) return { status: 'applied', approval: prior.approval };
  }
  const people = all(`SELECT p.*, t.session FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`);
  check(people.length > 0 && people.length <= 16 && ['people','town_people','world_actors'].every(t => one(`SELECT count(*) n FROM ${t}`).n === people.length));
  const actors = people.map(p => {
    const {personaId, permissionVersion, runtimeGeneration, session} = p;
    let preview;
    if (p.enabled && p.toolCatalogVersion !== bionicCatalogVersion) {
      check(p.toolCatalogVersion === chatCatalogVersion && currentPolicy(p));
      preview = previewPolicy({projectId, worldInstanceId}, p, permissionVersion, bionicPolicy);
      check(preview && !preview.removed.length && preview.added.join(',') === 'remember');
    }
    return { personaId, permissionVersion, runtimeGeneration, session, enabled: p.enabled, catalog: p.toolCatalogDigest,
      ...(preview && { previewDigest: preview.previewDigest }) };
  });
  const projection = { feature: featureKey, store, projectId, worldInstanceId,
    revision: one(`SELECT version FROM town_revision`).version, actors };
  return { status: 'ready', featureKey, approval: digest(projection), actors };
}

export function applyMemoryUpgrade(options) {
  const { db, approval, ms = Date.now(), core } = options;
  const pending = previewMemoryUpgrade(options);
  if (pending.status === 'applied') {
    check(approval === pending.approval, 'STALE_UPGRADE');
    return { status: 'applied', approval: pending.approval };
  }
  check(approval === pending.approval, 'STALE_UPGRADE');
  const at = db.prepare(`SELECT tick FROM world_clock`).get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  check(core);
  for (const actor of pending.actors) {
    if (actor.previewDigest) {
      const { personaId, permissionVersion: v, session } = actor;
      check(core.authorizeToolMigration(personaId, v, { ...bionicPolicy, previewDigest: actor.previewDigest }));
      carryMemories(db, actor, roomMemoryKey(session, v), roomMemoryKey(session, v + 1), roomMemoryKey('public', v), roomMemoryKey('public', v + 1));
    }
  }
  check(db.prepare(`INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)`)
    .run(pending.featureKey, approval, at, ms, pending.actors.length, 0).changes === 1);
  check(!db.prepare(`PRAGMA foreign_key_check`).get());
  return { status: 'applied', approval, at };
}

export function previewLivingUpgrade({db, projectId, worldInstanceId, world}) {
  check(db.isTransaction && worldInstanceId === SEASIDE_INSTANCE);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const store = one(`SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1`, projectId, worldInstanceId);
  check(store && !one(`SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'`) && one(`SELECT 1 FROM world_seed`));
  const featureKey = livingFeature;
  if (one(`SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'`)) {
    const prior = one(`SELECT approval FROM town_feature_upgrades WHERE feature=?`, featureKey);
    if (prior) return { status: 'applied', approval: prior.approval };
  }
  const people = all(`SELECT p.personaId FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`);
  check(people.length > 0 && people.length <= 16 && ['people','town_people','world_actors'].every(t => one(`SELECT count(*) n FROM ${t}`).n === people.length));
  const unified = hasTbl(db, 'world_entities');
  const wfSchema = unified ? null : one(`SELECT sql FROM sqlite_schema WHERE type='table' AND name='world_facilities'`);
  const wfCols = new Set(wfSchema ? all(`PRAGMA table_info(world_facilities)`).map(r => r.name) : []);
  const needsDdlMigration = unified ? false : (!wfSchema || !wfSchema.sql?.includes("'bed'") || !wfCols.has('state'));
  const existingFacCount = unified ? 0 : (wfSchema ? one(`SELECT count(*) n FROM world_facilities`).n : 0);
  const placeAdditions = new Map();
  const missingFacilities = [];
  for (const f of world?.facilities ?? []) {
    if (!f || typeof f !== 'object' || !one(`SELECT 1 FROM world_places WHERE id=?`, f.placeId)) continue;
    if (unified) {
      if (one(`SELECT 1 FROM entity_fixtures WHERE entityId=?`, f.id)) continue;
      check(!one(`SELECT 1 FROM world_entities WHERE id=?`, f.id));
    } else {
      if (wfSchema && one(`SELECT 1 FROM world_facilities WHERE id=?`, f.id)) continue;
      check(!one(`SELECT 1 FROM world_items WHERE id=?`, f.id) && !one(`SELECT 1 FROM world_objects WHERE id=?`, f.id));
      check(existingFacCount + missingFacilities.length + 1 <= 48);
    }
    const addedInPlace = (placeAdditions.get(f.placeId) ?? 0) + 1;
    placeAdditions.set(f.placeId, addedInPlace);
    check(floorCount(db, f.placeId) + addedInPlace <= worldLimit);
    missingFacilities.push(f);
  }
  const projection = { feature: featureKey, store, projectId, worldInstanceId, facilities: missingFacilities };
  return { status: 'ready', featureKey, approval: digest(projection), needsDdlMigration, facilities: missingFacilities, actorsCount: people.length };
}

export function applyLivingUpgrade(options) {
  const { db, approval, ms = Date.now() } = options;
  const pending = previewLivingUpgrade(options);
  if (pending.status === 'applied') {
    check(approval === pending.approval, 'STALE_UPGRADE');
    return { status: 'applied', approval: pending.approval };
  }
  check(approval === pending.approval, 'STALE_UPGRADE');
  const at = db.prepare(`SELECT tick FROM world_clock`).get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  ensureObjectTables(db);
  seedFacilities(db, pending.facilities, true, worldLimit);
  check(db.prepare(`INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)`)
    .run(pending.featureKey, approval, at, ms, pending.actorsCount, 0).changes === 1);
  check(!db.prepare(`PRAGMA foreign_key_check`).get());
  return { status: 'applied', approval, at, added: pending.facilities.length };
}

export function previewEntitiesUpgrade({db, projectId, worldInstanceId}) {
  check(db.isTransaction && worldInstanceId === SEASIDE_INSTANCE);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const store = one(`SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1`, projectId, worldInstanceId);
  check(store && !one(`SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'`) && one(`SELECT 1 FROM world_seed`));
  const featureKey = entitiesFeature;
  if (one(`SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'`)) {
    const prior = one(`SELECT approval FROM town_feature_upgrades WHERE feature=?`, featureKey);
    if (prior) return { status: 'applied', approval: prior.approval };
  }
  const people = all(`SELECT p.personaId FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`);
  check(people.length > 0 && people.length <= 16 && ['people','town_people','world_actors'].every(t => one(`SELECT count(*) n FROM ${t}`).n === people.length));

  const unified = hasTbl(db, 'world_entities');
  let entities = [];
  let depletedCount = 0;
  if (unified) {
    entities = all(`SELECT id,defId,placeId,holderId,parentId FROM world_entities ORDER BY id`);
    depletedCount = one(`SELECT count(*) n FROM entity_consumables WHERE portions=0`).n;
  } else {
    const items = hasTbl(db, 'world_items') ? all(`SELECT * FROM world_items`) : [];
    const matMap = new Map((hasTbl(db, 'mat_items') ? all(`SELECT * FROM mat_items`) : []).map(m => [m.itemId, m]));
    const seen = new Set();
    for (const w of items) {
      seen.add(w.id);
      const m = matMap.get(w.id);
      entities.push({
        id: w.id,
        defId: resolveDefId({ id: w.id, kind: m?.kind, name: w.name }),
        placeId: w.place ?? null,
        holderId: w.holder ?? null,
        parentId: null,
      });
    }
    for (const [itemId, m] of matMap.entries()) {
      if (seen.has(itemId)) continue;
      if (m.portions === 0) depletedCount++;
      entities.push({
        id: itemId,
        defId: resolveDefId({ id: itemId, kind: m.kind }),
        placeId: null,
        holderId: null,
        parentId: null,
      });
    }
    if (hasTbl(db, 'world_objects')) {
      for (const o of all(`SELECT * FROM world_objects`)) {
        entities.push({
          id: o.id,
          defId: resolveDefId({ id: o.id, shape: o.shape, name: o.name }),
          placeId: o.place ?? null,
          holderId: o.holder ?? null,
          parentId: o.inside ?? null,
        });
      }
    }
    if (hasTbl(db, 'world_facilities')) {
      for (const f of all(`SELECT * FROM world_facilities`)) {
        entities.push({
          id: f.id,
          defId: resolveDefId({ id: f.id, template: f.template, name: f.name }),
          placeId: f.placeId,
          holderId: null,
          parentId: null,
        });
      }
    }
    entities.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  const projection = { feature: featureKey, store, projectId, worldInstanceId, actorsCount: people.length, entities };
  return {
    status: 'ready',
    featureKey,
    approval: digest(projection),
    needsMigration: !unified,
    entities,
    depletedCount,
    actorsCount: people.length,
  };
}

export function applyEntitiesUpgrade(options) {
  const { db, approval, ms = Date.now() } = options;
  const pending = previewEntitiesUpgrade(options);
  if (pending.status === 'applied') {
    check(approval === pending.approval, 'STALE_UPGRADE');
    return { status: 'applied', approval: pending.approval };
  }
  check(approval === pending.approval, 'STALE_UPGRADE');
  const at = db.prepare(`SELECT tick FROM world_clock`).get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  ensureEntityTables(db);
  check(db.prepare(`INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)`)
    .run(pending.featureKey, approval, at, ms, pending.actorsCount, 0).changes === 1);
  check(!db.prepare(`PRAGMA foreign_key_check`).get());
  check(db.prepare(`PRAGMA integrity_check`).get().integrity_check === 'ok');
  return { status: 'applied', approval, at, entities: pending.entities.length, depleted: pending.depletedCount };
}

export const DEFAULT_ECOLOGY_SOURCES = Object.freeze([
  Object.freeze({
    sourceId: 'seaside-weather-front',
    kind: 'weather_front',
    allowedKinds: ['clear', 'cloudy', 'rain'],
    scopePlaceId: null,
    validFrom: 0,
    validUntil: 4102444800,
    allowSpawn: false,
  }),
  Object.freeze({
    sourceId: 'seaside-beach-tide',
    kind: 'tide',
    allowedKinds: ['tide_drop', 'spawn_item'],
    scopePlaceId: 'beach',
    validFrom: 0,
    validUntil: 4102444800,
    allowSpawn: true,
  }),
]);

export function previewEcologyUpgrade({db, projectId, worldInstanceId}) {
  check(db.isTransaction && worldInstanceId === SEASIDE_INSTANCE);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const store = one(`SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1`, projectId, worldInstanceId);
  check(store && !one(`SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'`) && one(`SELECT 1 FROM world_seed`) && hasTbl(db, 'world_entities'));
  const featureKey = ecologyFeature;
  if (one(`SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'`)) {
    const prior = one(`SELECT approval FROM town_feature_upgrades WHERE feature=?`, featureKey);
    if (prior) return { status: 'applied', approval: prior.approval };
  }
  const people = all(`SELECT p.personaId FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`);
  check(people.length > 0 && people.length <= 16 && ['people','town_people','world_actors'].every(t => one(`SELECT count(*) n FROM ${t}`).n === people.length));

  const existingEnv = hasTbl(db, 'world_place_environment')
    ? new Map(all(`SELECT placeId, sheltered FROM world_place_environment`).map(r => [r.placeId, r.sheltered]))
    : new Map();
  const placeRows = all(`SELECT p.id, b.kind FROM world_places p
    LEFT JOIN town_builds b ON b.objectId=p.id AND b.kind IN ('place','house','facility')
    ORDER BY p.id`);
  const places = placeRows.map(r => ({
    id: r.id,
    sheltered: existingEnv.has(r.id)
      ? existingEnv.get(r.id)
      : ['terrace', 'beach', 'square'].includes(r.id)
        ? 0
        : ['study', 'bedroom', 'kitchen'].includes(r.id)
          ? 1
          : r.kind === 'place' ? 0 : 1,
  }));
  const sources = DEFAULT_ECOLOGY_SOURCES;
  const projection = { feature: featureKey, store, projectId, worldInstanceId, actorsCount: people.length, places, sources };
  return {
    status: 'ready',
    featureKey,
    approval: digest(projection),
    places,
    sources,
    actorsCount: people.length,
  };
}

export function applyEcologyUpgrade(options) {
  const { db, approval, ms = Date.now() } = options;
  const pending = previewEcologyUpgrade(options);
  if (pending.status === 'applied') {
    check(approval === pending.approval, 'STALE_UPGRADE');
    return { status: 'applied', approval: pending.approval };
  }
  check(approval === pending.approval, 'STALE_UPGRADE');
  const at = db.prepare(`SELECT tick FROM world_clock`).get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  ensureEnvironmentTables(db);
  seedPlaceEnvironment(db, pending.places, { overwrite: true });
  enableEnvironment(db, at);
  ensureWorldSources(db, pending.sources);
  syncEnvironmentLights(db, at);
  check(db.prepare(`INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)`)
    .run(pending.featureKey, approval, at, ms, pending.actorsCount, 0).changes === 1);
  check(!db.prepare(`PRAGMA foreign_key_check`).get());
  check(db.prepare(`PRAGMA integrity_check`).get().integrity_check === 'ok');
  return { status: 'applied', approval, at, places: pending.places.length, sources: pending.sources.length };
}


export function previewCraftUpgrade({db, projectId, worldInstanceId}) {
  check(db.isTransaction && worldInstanceId === SEASIDE_INSTANCE);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const store = one(`SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1`, projectId, worldInstanceId);
  check(store && !one(`SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'`) && one(`SELECT 1 FROM world_seed`));
  check(hasTbl(db, 'world_entities'), 'ENTITIES_UPGRADE_REQUIRED');
  check(hasTbl(db, 'town_environment_config') && one(`SELECT enabled FROM town_environment_config WHERE singleton=1`)?.enabled === 1, 'ECOLOGY_UPGRADE_REQUIRED');
  const featureKey = craftFeature;
  if (one(`SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'`)) {
    const prior = one(`SELECT approval FROM town_feature_upgrades WHERE feature=?`, featureKey);
    if (prior) return { status: 'applied', approval: prior.approval };
  }
  const people = all(`SELECT p.*, t.session FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`);
  check(people.length > 0 && people.length <= 16 && ['people','town_people','world_actors'].every(t => one(`SELECT count(*) n FROM ${t}`).n === people.length));

  const actors = people.map(p => {
    const { personaId, permissionVersion, runtimeGeneration, session } = p;
    let preview;
    if (p.enabled && p.toolCatalogVersion !== ecologyCatalogVersion) {
      check(p.toolCatalogVersion === bionicCatalogVersion && currentPolicy(p));
      preview = previewPolicy({ projectId, worldInstanceId }, p, permissionVersion, ecologyPolicy);
      check(preview && !preview.removed.length);
    }
    return {
      personaId, permissionVersion, runtimeGeneration, session, enabled: p.enabled, catalog: p.toolCatalogDigest,
      ...(preview && { previewDigest: preview.previewDigest }),
    };
  });

  const migratingIds = new Set(actors.filter(a => a.previewDigest).map(a => a.personaId));
  const bookmarks = migratingIds.size
    ? all(`SELECT activityId,personaId,permissionVersion,runtimeGeneration,revision,itemId,contentRevision,progress
        FROM mat_activities WHERE status='paused' AND action='read' ORDER BY activityId`)
        .filter(b => migratingIds.has(b.personaId))
    : [];
  for (const b of bookmarks) {
    const act = actors.find(p => p.personaId === b.personaId);
    check(act && act.permissionVersion === b.permissionVersion && act.runtimeGeneration === b.runtimeGeneration);
    check(one(`SELECT 1 FROM mat_activities a JOIN mat_cursors USING(personaId,itemId,contentRevision,progress)
      WHERE a.activityId=? AND a.action='read' AND a.lease IS NULL AND a.due IS NULL`, b.activityId));
  }


  const targetAffordances = [
    { id: 'kitchen-stove', affordances: ['cook', 'discard'] },
    { id: 'tea-kettle', affordances: ['brew', 'discard'] },
    { id: 'study-shelf', affordances: ['leave_note'] },
    { id: 'square-board', affordances: ['post_note'] },
  ];
  const facilities = targetAffordances.filter(t => !!one(`SELECT 1 FROM entity_fixtures WHERE entityId=?`, t.id));

  const items = [];
  const hasKitchen = !!one(`SELECT 1 FROM world_places WHERE id='kitchen'`);
  if (hasKitchen && !one(`SELECT 1 FROM world_entities WHERE id='cookbook'`)) {
    check(floorCount(db, 'kitchen') < worldLimit);
    items.push({ id: 'cookbook', defId: 'book.seaside_cookbook', name: '《海边小厨实用食谱》', kind: 'book', placeId: 'kitchen', pages: SEASIDE_COOKBOOK_PAGES });
  }
  const hasCupboard = hasKitchen && !!one(`SELECT 1 FROM world_entities e JOIN entity_containers ec ON ec.entityId=e.id WHERE e.id='cupboard' AND e.placeId='kitchen'`);
  const cupboardCap = hasCupboard ? one(`SELECT capacity FROM entity_containers WHERE entityId='cupboard'`).capacity : 0;
  let cupboardUsed = hasCupboard ? one(`SELECT count(*) n FROM world_entities WHERE parentId='cupboard'`).n : 0;
  let kitchenFloorUsed = hasKitchen ? floorCount(db, 'kitchen') + items.filter(i => i.placeId === 'kitchen').length : worldLimit;
  for (const ing of [
    { id: 'dried-fish', defId: 'ingredient.dried_fish', name: '鱼干', kind: 'ingredient', portions: 2 },
    { id: 'seaweed', defId: 'ingredient.seaweed', name: '海藻', kind: 'ingredient', portions: 2 },
  ]) {
    if (one(`SELECT 1 FROM world_entities WHERE id=?`, ing.id)) continue;
    if (hasCupboard && cupboardUsed < cupboardCap) {
      cupboardUsed++;
      items.push({ ...ing, parentId: 'cupboard' });
    } else if (hasKitchen && kitchenFloorUsed < worldLimit) {
      kitchenFloorUsed++;
      items.push({ ...ing, placeId: 'kitchen' });
    }
  }

  const projection = {
    feature: featureKey,
    store,
    projectId,
    worldInstanceId,
    revision: one(`SELECT version FROM town_revision`).version,
    actors,
    bookmarks,
    facilities,
    items: items.map(({ id, defId, name, kind, placeId, parentId, portions }) => ({
      id, defId, name, kind, placeId: placeId ?? null, parentId: parentId ?? null, portions: portions ?? null,
    })),
  };
  return { status: 'ready', featureKey, approval: digest(projection), actors, bookmarks, facilities, items };
}

export function applyCraftUpgrade(options) {
  const { db, approval, ms = Date.now(), core } = options;
  const pending = previewCraftUpgrade(options);
  if (pending.status === 'applied') {
    check(approval === pending.approval, 'STALE_UPGRADE');
    return { status: 'applied', approval: pending.approval };
  }
  check(approval === pending.approval, 'STALE_UPGRADE');
  const at = db.prepare(`SELECT tick FROM world_clock`).get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  ensureEntityTables(db);
  seedCraftResources(db, { facilities: pending.facilities, items: pending.items, at, limit: worldLimit });
  if (pending.actors.some(a => a.previewDigest)) {
    check(core);
    for (const actor of pending.actors) {
      if (actor.previewDigest) {
        const { personaId, permissionVersion: v, session } = actor;
        check(core.authorizeToolMigration(personaId, v, { ...ecologyPolicy, previewDigest: actor.previewDigest }));
        carryMemories(db, actor, roomMemoryKey(session, v), roomMemoryKey(session, v + 1), roomMemoryKey('public', v), roomMemoryKey('public', v + 1));
        for (const b of pending.bookmarks.filter(b => b.personaId === personaId)) carryBookmark(db, b);
      }
    }
  }
  check(db.prepare(`INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)`)
    .run(pending.featureKey, approval, at, ms, pending.actors.length, pending.bookmarks.length).changes === 1);
  check(!db.prepare(`PRAGMA foreign_key_check`).get());
  check(db.prepare(`PRAGMA integrity_check`).get().integrity_check === 'ok');
  return { status: 'applied', approval, at, actors: pending.actors.filter(a => a.previewDigest).length, items: pending.items.length, facilities: pending.facilities.length };
}


export function previewCulinaryUpgrade({db, projectId, worldInstanceId}) {
  check(db.isTransaction && worldInstanceId === SEASIDE_INSTANCE);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const store = one(`SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1`, projectId, worldInstanceId);
  check(store && !one(`SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'`) && one(`SELECT 1 FROM world_seed`));
  check(hasTbl(db, 'world_entities'), 'ENTITIES_UPGRADE_REQUIRED');
  check(hasTbl(db, 'town_environment_config') && one(`SELECT enabled FROM town_environment_config WHERE singleton=1`)?.enabled === 1, 'ECOLOGY_UPGRADE_REQUIRED');
  const featureKey = culinaryFeature;
  if (one(`SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'`)) {
    const prior = one(`SELECT approval FROM town_feature_upgrades WHERE feature=?`, featureKey);
    if (prior) return { status: 'applied', approval: prior.approval };
  }
  const people = all(`SELECT p.*, t.session FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`);
  check(people.length > 0 && people.length <= 16 && ['people','town_people','world_actors'].every(t => one(`SELECT count(*) n FROM ${t}`).n === people.length));

  const actors = people.map(p => {
    const { personaId, permissionVersion, runtimeGeneration, session } = p;
    let preview;
    if (p.enabled && p.toolCatalogVersion !== culinaryCatalogVersion) {
      check(p.toolCatalogVersion === ecologyCatalogVersion && currentPolicy(p));
      preview = previewPolicy({ projectId, worldInstanceId }, p, permissionVersion, culinaryPolicy);
      check(preview && !preview.removed.length);
    }
    return {
      personaId, permissionVersion, runtimeGeneration, session, enabled: p.enabled, catalog: p.toolCatalogDigest,
      ...(preview && { previewDigest: preview.previewDigest }),
    };
  });

  const migratingIds = new Set(actors.filter(a => a.previewDigest).map(a => a.personaId));
  const bookmarks = migratingIds.size
    ? all(`SELECT activityId,personaId,permissionVersion,runtimeGeneration,revision,itemId,contentRevision,progress
        FROM mat_activities WHERE status='paused' AND action='read' ORDER BY activityId`)
        .filter(b => migratingIds.has(b.personaId))
    : [];
  for (const b of bookmarks) {
    const act = actors.find(p => p.personaId === b.personaId);
    check(act && act.permissionVersion === b.permissionVersion && act.runtimeGeneration === b.runtimeGeneration);
    check(one(`SELECT 1 FROM mat_activities a JOIN mat_cursors USING(personaId,itemId,contentRevision,progress)
      WHERE a.activityId=? AND a.action='read' AND a.lease IS NULL AND a.due IS NULL`, b.activityId));
  }

  const legacyCookware = all(`SELECT e.id, e.name, e.revision
    FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id
    WHERE e.defId='fixture.cookware' ORDER BY e.id`)
    .filter(r => /茶|壶|汤|煲|炖|水锅/.test(r.name))
    .map(({ id, name, revision }) => ({ id, name, revision }));

  const cookbookRow = one(`SELECT e.id, e.rule, e.owner, e.users, e.revision, rd.rule AS readableRule, rd.total, rd.contentRevision
    FROM world_entities e JOIN entity_readables rd ON rd.entityId=e.id WHERE e.id='cookbook'`);
  const cookbookUpgrade = cookbookRow && cookbookRow.rule === 1 && cookbookRow.readableRule === 1 &&
    cookbookRow.owner === null && cookbookRow.users === '[]' && cookbookRow.total < SEASIDE_COOKBOOK_PAGES.length
    ? { entityId: 'cookbook', fromPages: cookbookRow.total, toPages: SEASIDE_COOKBOOK_PAGES.length, contentRevision: cookbookRow.contentRevision }
    : null;

  const projection = {
    feature: featureKey,
    store,
    projectId,
    worldInstanceId,
    revision: one(`SELECT version FROM town_revision`).version,
    actors,
    bookmarks,
    legacyCookware,
    cookbookUpgrade,
  };
  return { status: 'ready', featureKey, approval: digest(projection), actors, bookmarks, legacyCookware, cookbookUpgrade };
}

export function applyCulinaryUpgrade(options) {
  const { db, approval, ms = Date.now(), core } = options;
  const pending = previewCulinaryUpgrade(options);
  if (pending.status === 'applied') {
    check(approval === pending.approval, 'STALE_UPGRADE');
    return { status: 'applied', approval: pending.approval };
  }
  check(approval === pending.approval, 'STALE_UPGRADE');
  const at = db.prepare(`SELECT tick FROM world_clock`).get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  ensureEntityTables(db);
  const legacyCookware = upgradeLegacyCookware(db);
  if (pending.actors.some(a => a.previewDigest)) {
    check(core);
    for (const actor of pending.actors) {
      if (actor.previewDigest) {
        const { personaId, permissionVersion: v, session } = actor;
        check(core.authorizeToolMigration(personaId, v, { ...culinaryPolicy, previewDigest: actor.previewDigest }));
        carryMemories(db, actor, roomMemoryKey(session, v), roomMemoryKey(session, v + 1), roomMemoryKey('public', v), roomMemoryKey('public', v + 1));
        for (const b of pending.bookmarks.filter(b => b.personaId === personaId)) carryBookmark(db, b);
      }
    }
  }
  if (pending.cookbookUpgrade) {
    reviseReadableEntity(db, { entityId: 'cookbook', mode: 'replace', pages: SEASIDE_COOKBOOK_PAGES });
  }
  check(db.prepare(`INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)`)
    .run(pending.featureKey, approval, at, ms, pending.actors.length, pending.bookmarks.length).changes === 1);
  check(!db.prepare(`PRAGMA foreign_key_check`).get());
  check(db.prepare(`PRAGMA integrity_check`).get().integrity_check === 'ok');
  return {
    status: 'applied',
    approval,
    at,
    actors: pending.actors.filter(a => a.previewDigest).length,
    legacyCookware,
    cookbookUpgraded: !!pending.cookbookUpgrade,
  };
}

export function previewMemoryDedupeUpgrade({db, projectId, worldInstanceId = SEASIDE_INSTANCE}) {
  check(db.isTransaction && worldInstanceId === SEASIDE_INSTANCE);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const store = one(`SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1`, projectId, worldInstanceId);
  check(store && !one(`SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'`) && one(`SELECT 1 FROM world_seed`));
  const featureKey = memoryDedupeFeature;
  if (one(`SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'`)) {
    const prior = one(`SELECT approval FROM town_feature_upgrades WHERE feature=?`, featureKey);
    if (prior) return { status: 'applied', featureKey, approval: prior.approval };
  }
  const plan = remediateMemoryDuplicates(db, { worldInstanceId, apply: false });
  const supersededIds = plan.personaCognitions.clusters.flatMap(c => c.supersededIds).sort();
  const removedEventIds = plan.cognitionHistory.clusters.flatMap(c => c.removedEventIds).sort();
  const projection = {
    feature: featureKey,
    store,
    projectId,
    worldInstanceId,
    personaClusterCount: plan.personaCognitions.clusterCount,
    supersededIds,
    removedEventIds,
    summaryRemapsCount: plan.summaryRemaps.length,
  };
  return {
    status: 'ready',
    featureKey,
    approval: digest(projection),
    summary: {
      personaClusters: plan.personaCognitions.clusterCount,
      supersededCount: plan.personaCognitions.supersededCount,
      historyClusters: plan.cognitionHistory.clusterCount,
      removedCount: plan.cognitionHistory.removedCount,
      summaryRemaps: plan.summaryRemaps.length,
      associationRemaps: plan.associationRemaps.deletedOldEdges,
      totalChanges: plan.totalChanges,
    },
    plan,
  };
}

export function applyMemoryDedupeUpgrade(options) {
  const { db, approval, ms = Date.now(), worldInstanceId = SEASIDE_INSTANCE } = options;
  const pending = previewMemoryDedupeUpgrade({ ...options, worldInstanceId });
  if (pending.status === 'applied') {
    check(approval === pending.approval, 'STALE_UPGRADE');
    return { status: 'applied', featureKey: pending.featureKey, approval: pending.approval };
  }
  check(approval === pending.approval, 'STALE_UPGRADE');
  const at = db.prepare(`SELECT tick FROM world_clock`).get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  const result = remediateMemoryDuplicates(db, { worldInstanceId, apply: true, at: ms });
  const affectedActors = new Set([
    ...pending.plan.personaCognitions.clusters.map(c => c.personaId),
    ...pending.plan.cognitionHistory.clusters.map(c => c.personaId),
  ]).size;
  check(db.prepare(`INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)`)
    .run(pending.featureKey, approval, at, ms, affectedActors, 0).changes === 1);
  check(!db.prepare(`PRAGMA foreign_key_check`).get());
  check(db.prepare(`PRAGMA integrity_check`).get().integrity_check === 'ok');
  return {
    status: 'applied',
    featureKey: pending.featureKey,
    approval,
    at,
    actors: affectedActors,
    summary: pending.summary,
    result,
  };
}

export function previewPerceptionUpgrade({db, projectId, worldInstanceId = SEASIDE_INSTANCE}) {
  check(db.isTransaction && worldInstanceId === SEASIDE_INSTANCE);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const store = one(`SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1`, projectId, worldInstanceId);
  check(store && !one(`SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'`) && one(`SELECT 1 FROM world_seed`));
  check(hasTbl(db, 'world_entities'), 'ENTITIES_UPGRADE_REQUIRED');
  const featureKey = perceptionFeature;
  if (one(`SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'`)) {
    const prior = one(`SELECT approval FROM town_feature_upgrades WHERE feature=?`, featureKey);
    if (prior) return { status: 'applied', approval: prior.approval };
  }
  const people = all(`SELECT p.*, t.session FROM people p JOIN town_people t ON t.id=p.personaId
    JOIN town_sessions s ON s.id=t.session AND s.persona=t.id JOIN world_actors a ON a.id=t.id
    JOIN mat_bodies b ON b.personaId=p.personaId ORDER BY p.personaId`);
  check(people.length > 0 && people.length <= 16 && ['people','town_people','world_actors'].every(t => one(`SELECT count(*) n FROM ${t}`).n === people.length));

  const actors = people.map(p => {
    const { personaId, permissionVersion, runtimeGeneration, session } = p;
    let preview;
    let tools;
    if (p.enabled && p.toolCatalogVersion !== perceptionCatalogVersion) {
      check(p.toolCatalogVersion === culinaryCatalogVersion && currentPolicy(p));
      tools = JSON.parse(p.tools);
      preview = previewPolicy({ projectId, worldInstanceId }, p, permissionVersion, {
        enabled: true,
        tools,
        catalogVersion: perceptionCatalogVersion,
      });
      check(preview && !preview.removed.length && !preview.added.length);
    }
    return {
      personaId, permissionVersion, runtimeGeneration, session, enabled: p.enabled, catalog: p.toolCatalogDigest,
      ...(preview && { previewDigest: preview.previewDigest, tools }),
    };
  });

  const migratingIds = new Set(actors.filter(a => a.previewDigest).map(a => a.personaId));
  const bookmarks = migratingIds.size
    ? all(`SELECT activityId,personaId,permissionVersion,runtimeGeneration,revision,itemId,contentRevision,progress
        FROM mat_activities WHERE status='paused' AND action='read' ORDER BY activityId`)
        .filter(b => migratingIds.has(b.personaId))
    : [];
  for (const b of bookmarks) {
    const act = actors.find(p => p.personaId === b.personaId);
    check(act && act.permissionVersion === b.permissionVersion && act.runtimeGeneration === b.runtimeGeneration);
    check(one(`SELECT 1 FROM mat_activities a JOIN mat_cursors USING(personaId,itemId,contentRevision,progress)
      WHERE a.activityId=? AND a.action='read' AND a.lease IS NULL AND a.due IS NULL`, b.activityId));
  }

  const projection = {
    feature: featureKey,
    store,
    projectId,
    worldInstanceId,
    revision: one(`SELECT version FROM town_revision`).version,
    actors: actors.map(({ tools: _tools, ...rest }) => rest),
    bookmarks,
  };
  return { status: 'ready', featureKey, approval: digest(projection), actors, bookmarks };
}

export function applyPerceptionUpgrade(options) {
  const { db, approval, ms = Date.now(), core, worldInstanceId = SEASIDE_INSTANCE } = options;
  const pending = previewPerceptionUpgrade({ ...options, worldInstanceId });
  if (pending.status === 'applied') {
    check(approval === pending.approval, 'STALE_UPGRADE');
    return { status: 'applied', approval: pending.approval };
  }
  check(approval === pending.approval, 'STALE_UPGRADE');
  const at = db.prepare(`SELECT tick FROM world_clock`).get().tick;
  db.exec(`CREATE TABLE IF NOT EXISTS town_feature_upgrades(feature TEXT PRIMARY KEY,approval TEXT UNIQUE NOT NULL,
    at INTEGER NOT NULL,approvedAtMs INTEGER NOT NULL,actors INTEGER NOT NULL,bookmarks INTEGER NOT NULL) STRICT`);
  if (pending.actors.some(a => a.previewDigest)) {
    check(core);
    for (const actor of pending.actors) {
      if (actor.previewDigest) {
        const { personaId, permissionVersion: v, session, tools } = actor;
        check(core.authorizeToolMigration(personaId, v, {
          ...perceptionPolicy,
          ...(tools && { tools }),
          previewDigest: actor.previewDigest,
        }));
        carryMemories(db, actor, roomMemoryKey(session, v), roomMemoryKey(session, v + 1), roomMemoryKey('public', v), roomMemoryKey('public', v + 1));
        for (const b of pending.bookmarks.filter(b => b.personaId === personaId)) carryBookmark(db, b);
      }
    }
  }
  check(db.prepare(`INSERT INTO town_feature_upgrades VALUES(?,?,?,?,?,?)`)
    .run(pending.featureKey, approval, at, ms, pending.actors.length, pending.bookmarks.length).changes === 1);
  check(!db.prepare(`PRAGMA foreign_key_check`).get());
  check(db.prepare(`PRAGMA integrity_check`).get().integrity_check === 'ok');
  return {
    status: 'applied',
    approval,
    at,
    actors: pending.actors.filter(a => a.previewDigest).length,
    bookmarks: pending.bookmarks.length,
  };
}
