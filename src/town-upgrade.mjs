// Local owner only. A tool, message, API request or ordinary restart cannot
// authorize this transition. The approved projection must still match at boot.
import {digest,previewPolicy} from './runtime.mjs';
import {currentPolicy,lifeCatalogVersion,townTools} from './tool-catalog.mjs';
import {worldLimit} from './world.mjs';
import {objectRules,floorCount} from './object-rules.mjs';
import {enableTemperature,carryBookmark} from './material.mjs';
import {carryMemories} from './cognition.mjs';
import {roomMemoryKey} from './town-room.mjs';

const policy={enabled:true,tools:townTools,catalogVersion:lifeCatalogVersion};
const check=(ok,reason='UPGRADE_CONFLICT')=>{if (!ok) throw Error(reason);};
const feature='seaside-life-054';
const idle=[
  "turns WHERE state IN ('running','queued')", "native_calls WHERE state='pending'",
  "world_agent_calls WHERE state='pending'", "gate_attempt WHERE state IN ('possible','reserved','metered')",
  "town_inputs WHERE status='pending'", "outbox WHERE state='pending'",
  "town_channel_outbox WHERE status IN ('SENDING','ACCEPTED')", 'town_channel_links WHERE action IS NOT NULL',
  "life_opportunities WHERE state IN ('pending','attached')", "mat_activities WHERE status='active'",
  "joint_activities WHERE state='active'", "appointments WHERE state IN ('scheduled','active')",
  "world_invitations WHERE state IN ('open','accepted')", 'intentions WHERE active<>0',
  'commitments','world_objects','object_origins','object_portions','mat_place_temperatures',
  'mat_body_dimension_registry','mat_body_dimensions','mat_body_place_history',
];
export function previewTownUpgrade({db,projectId,worldInstanceId,world}) {
  check(db.isTransaction && worldInstanceId==='seaside-town-1');
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const store=one('SELECT database_id FROM ema_store WHERE project_id=? AND world_instance_id=? AND recovery_generation=1',projectId,worldInstanceId);
  check(store && !one("SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'"));
  if (one("SELECT 1 FROM sqlite_schema WHERE name='town_feature_upgrades'")) {
    const prior=one('SELECT approval FROM town_feature_upgrades WHERE feature=?',feature);
    if (prior) return {status:'applied',approval:prior.approval};
  }
  for (const condition of idle) check(!one(`SELECT 1 FROM ${condition} LIMIT 1`),'UPGRADE_NOT_IDLE_OR_NOT_LEGACY');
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
  for (const o of world.objects) {
    check(!one('SELECT 1 FROM world_items WHERE id=?',o.id));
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
