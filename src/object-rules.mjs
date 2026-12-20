// G10 v1 + M3 facilities/transparent panels/plant hydration. A solid occupies
// exactly one slot, a vessel contains individually traceable water portions.
import {digest,id} from './runtime.mjs';
import {objectGrants} from './tool-catalog.mjs';

const RULE=1, MAX=48, MAX_DEPTH=8;
const TEMPLATES=new Set(['seat','planter','vessel','storage','panel','bed','lamp','desk','cookware','shelf','noteboard']);
export const OCCUPIABLE_TEMPLATES=new Set(['seat','bed','desk']);
const FACILITY_AFFORDANCES={seat:['sit'],planter:['water'],bed:['lie_down','get_up'],lamp:['switch_on','switch_off'],desk:['sit','stand']};
const defaultAffordances=t=>FACILITY_AFFORDANCES[t]??[];
const defaultState=(t,s)=>JSON.stringify(s??(t==='lamp'?{lit:true}:{}));
const valid=ok=>{if(!ok) throw Error('INVALID_OBJECT_RULE');};
const ensure=result=>{if(result.changes!==1) throw Error('OBJECT_FENCE');};
const fields=new Set(['id','name','shape','placeId','inside','holder','capacity','opened','fixed','owner','users','water','rule','transparent']);

export function ensureObjectTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS world_objects(
    id TEXT PRIMARY KEY,name TEXT NOT NULL,rule INTEGER NOT NULL,shape TEXT NOT NULL CHECK(shape IN ('panel','storage','vessel','solid')),
    place TEXT REFERENCES world_places,holder TEXT REFERENCES world_actors,inside TEXT REFERENCES world_objects DEFERRABLE INITIALLY DEFERRED,
    fixed INTEGER NOT NULL,owner TEXT REFERENCES world_actors,users TEXT NOT NULL,capacity INTEGER NOT NULL CHECK(capacity BETWEEN 0 AND 16),
    opened INTEGER NOT NULL CHECK(opened IN (0,1)),revision INTEGER NOT NULL CHECK(revision>0),
    transparent INTEGER NOT NULL DEFAULT 0 CHECK(transparent IN (0,1)),
    CHECK((place IS NOT NULL)+(holder IS NOT NULL)+(inside IS NOT NULL)=1),CHECK(inside IS NOT id)) STRICT;
    CREATE INDEX IF NOT EXISTS objects_inside ON world_objects(inside);
    CREATE TABLE IF NOT EXISTS object_origins(id TEXT PRIMARY KEY REFERENCES world_objects,sourceEvent TEXT UNIQUE NOT NULL,
      rule INTEGER NOT NULL,at INTEGER NOT NULL,definitionDigest TEXT NOT NULL,initialWater INTEGER NOT NULL CHECK(initialWater BETWEEN 0 AND 16)) STRICT;
    CREATE TABLE IF NOT EXISTS object_portions(batch TEXT REFERENCES object_origins,ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 16),
      vessel TEXT REFERENCES world_objects,consumedBy TEXT UNIQUE,revision INTEGER NOT NULL CHECK(revision>0),
      CHECK((vessel IS NULL)<>(consumedBy IS NULL)),PRIMARY KEY(batch,ordinal)) STRICT;
    CREATE INDEX IF NOT EXISTS portions_in ON object_portions(vessel,batch,ordinal);
    CREATE TABLE IF NOT EXISTS object_occupancy(id TEXT PRIMARY KEY REFERENCES world_objects,personaId TEXT NOT NULL,
      receiptId TEXT NOT NULL,untilMs INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS world_facilities(
      id TEXT PRIMARY KEY,name TEXT NOT NULL,placeId TEXT NOT NULL REFERENCES world_places,
      template TEXT NOT NULL CHECK(template IN ('seat','planter','vessel','storage','panel','bed','lamp','desk','cookware','shelf','noteboard')),
      capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 16),affordances TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT '{}',
      rule INTEGER NOT NULL DEFAULT 1,source TEXT NOT NULL DEFAULT 'seed',
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)) STRICT;
    CREATE TABLE IF NOT EXISTS facility_occupancy(
      facilityId TEXT NOT NULL REFERENCES world_facilities,personaId TEXT NOT NULL REFERENCES world_actors,
      receiptId TEXT NOT NULL,activityId TEXT,since INTEGER NOT NULL,
      PRIMARY KEY(facilityId,personaId)) STRICT;
    CREATE TABLE IF NOT EXISTS world_plant_states(
      itemId TEXT PRIMARY KEY,hydrated INTEGER NOT NULL DEFAULT 0 CHECK(hydrated IN (0,1)),
      waterUnits INTEGER NOT NULL DEFAULT 0 CHECK(waterUnits>=0),lastWateredAt INTEGER,lastSourceId TEXT,
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)) STRICT;`);
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='people'").get()) db.exec(`
    CREATE TRIGGER IF NOT EXISTS facility_revoke AFTER UPDATE OF enabled,permissionVersion,runtimeGeneration ON people
    WHEN NEW.enabled=0 OR NEW.permissionVersion<>OLD.permissionVersion OR NEW.runtimeGeneration<>OLD.runtimeGeneration
    BEGIN DELETE FROM facility_occupancy WHERE personaId=OLD.personaId; END;`);
  const cols=new Set(db.prepare('PRAGMA table_info(world_objects)').all().map(r=>r.name));
  if(!cols.has('transparent')) db.exec('ALTER TABLE world_objects ADD COLUMN transparent INTEGER NOT NULL DEFAULT 0 CHECK(transparent IN (0,1))');
  const wfSchema=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='world_facilities'").get();
  const wfCols=new Set(db.prepare('PRAGMA table_info(world_facilities)').all().map(r=>r.name));
  if(wfSchema && (!wfSchema.sql?.includes("'bed'") || !wfCols.has('state'))) {
    if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    const hasOcc=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='facility_occupancy'").get();
    db.exec(`DROP TABLE IF EXISTS temp.world_facilities_bak;
      CREATE TEMP TABLE world_facilities_bak AS
        SELECT id,name,placeId,template,capacity,affordances,${wfCols.has('state')?'state':"'{}'"} AS state,rule,source,revision
        FROM world_facilities ORDER BY rowid ASC;`);
    if(hasOcc) db.exec(`DROP TABLE IF EXISTS temp.facility_occupancy_bak;
      CREATE TEMP TABLE facility_occupancy_bak AS
        SELECT facilityId,personaId,receiptId,activityId,since FROM facility_occupancy ORDER BY rowid ASC;
      DELETE FROM facility_occupancy;`);
    db.exec(`DROP TABLE world_facilities;
      CREATE TABLE world_facilities(
        id TEXT PRIMARY KEY,name TEXT NOT NULL,placeId TEXT NOT NULL REFERENCES world_places,
        template TEXT NOT NULL CHECK(template IN ('seat','planter','vessel','storage','panel','bed','lamp','desk','cookware','shelf','noteboard')),
        capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 16),affordances TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT '{}',
        rule INTEGER NOT NULL DEFAULT 1,source TEXT NOT NULL DEFAULT 'seed',
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)) STRICT;
      INSERT INTO world_facilities(id,name,placeId,template,capacity,affordances,state,rule,source,revision)
        SELECT id,name,placeId,template,capacity,affordances,state,rule,source,revision FROM temp.world_facilities_bak ORDER BY rowid ASC;
      DROP TABLE temp.world_facilities_bak;`);
    if(hasOcc) db.exec(`INSERT INTO facility_occupancy(facilityId,personaId,receiptId,activityId,since)
      SELECT facilityId,personaId,receiptId,activityId,since FROM temp.facility_occupancy_bak ORDER BY rowid ASC;
      DROP TABLE temp.facility_occupancy_bak;`);
    if(db.prepare('PRAGMA foreign_key_check').get()) throw Error('OBJECT_FENCE');
  }
}

// Kept separate from v1 loose world_items: a contained object must never
// simultaneously appear on the floor, in legacy inventory or on the map.
export function floorCount(db,place) {
  const hasFac=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_facilities'").get();
  const fac=hasFac?db.prepare('SELECT count(*) n FROM world_facilities WHERE placeId=?').get(place).n:0;
  return db.prepare(`SELECT (SELECT count(*) FROM world_items WHERE place=?)+(SELECT count(*) FROM world_objects WHERE place=?) n`).get(place,place).n+fac;
}

export function facilityById(db,facilityId) {
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_facilities'").get()) return null;
  const f=db.prepare('SELECT * FROM world_facilities WHERE id=?').get(facilityId);
  if(!f) return null;
  const occupied=db.prepare('SELECT count(*) n FROM facility_occupancy WHERE facilityId=?').get(facilityId).n;
  return {...f,occupied,affordances:JSON.parse(f.affordances),state:f.state?JSON.parse(f.state):{}};
}

export function acquireFacilityOccupancy(db,{facilityId,personaId,receiptId,activityId=null,since}) {
  if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureObjectTables(db);
  const f=db.prepare('SELECT * FROM world_facilities WHERE id=?').get(facilityId);
  if(!f || !OCCUPIABLE_TEMPLATES.has(f.template)) throw Error('NOT_AVAILABLE');
  if(db.prepare('SELECT 1 FROM facility_occupancy WHERE personaId=? AND facilityId<>?').get(personaId,facilityId)) throw Error('NOT_AVAILABLE');
  const existing=db.prepare('SELECT * FROM facility_occupancy WHERE facilityId=? AND personaId=?').get(facilityId,personaId);
  if(existing) {
    if(!activityId) throw Error('NOT_AVAILABLE');
    db.prepare('UPDATE facility_occupancy SET activityId=? WHERE facilityId=? AND personaId=?').run(activityId,facilityId,personaId);
    return;
  }
  const occupied=db.prepare('SELECT count(*) n FROM facility_occupancy WHERE facilityId=?').get(facilityId).n;
  if(occupied>=f.capacity) throw Error('NOT_AVAILABLE');
  ensure(db.prepare('INSERT INTO facility_occupancy VALUES(?,?,?,?,?)').run(facilityId,personaId,receiptId,activityId,since));
}

export function bindFacilityActivity(db,{personaId,activityId}) {
  if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='facility_occupancy'").get()) return 0;
  return db.prepare('UPDATE facility_occupancy SET activityId=? WHERE personaId=? AND activityId IS NULL').run(activityId,personaId).changes;
}

export function releaseFacilityOccupancy(db,{personaId,activityId,facilityId}) {
  if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='facility_occupancy'").get()) return 0;
  if(activityId) return db.prepare('DELETE FROM facility_occupancy WHERE activityId=?').run(activityId).changes;
  if(facilityId && personaId) return db.prepare('DELETE FROM facility_occupancy WHERE facilityId=? AND personaId=?').run(facilityId,personaId).changes;
  if(personaId) return db.prepare('DELETE FROM facility_occupancy WHERE personaId=?').run(personaId).changes;
  return 0;
}

export function ensureTransparentObjects(db,objects=[]) {
  if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureObjectTables(db);
  for(const o of objects) {
    if(o?.transparent===true) {
      db.prepare("UPDATE world_objects SET transparent=1 WHERE id=? AND shape='panel' AND transparent=0").run(o.id);
    }
  }
}

export function seedFacilities(db,facilities=[],idempotent=false,limit=64) {
  if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureObjectTables(db);
  if(!Array.isArray(facilities)) throw Error('INVALID_OBJECT_RULE');
  for(const f of facilities) {
    valid(f && typeof f==='object' && id(f.id) && typeof f.name==='string' && !!f.name.trim() && f.name.length<=64 &&
      TEMPLATES.has(f.template) && !!db.prepare('SELECT 1 FROM world_places WHERE id=?').get(f.placeId));
    const capacity=f.capacity??1;
    valid(Number.isSafeInteger(capacity) && capacity>=1 && capacity<=16);
    const affordances=f.affordances??defaultAffordances(f.template);
    valid(Array.isArray(affordances) && affordances.length<=8 && affordances.every(a=>typeof a==='string' && a.trim()));
    valid(f.state===undefined || (f.state && typeof f.state==='object' && !Array.isArray(f.state) && JSON.stringify(f.state).length<=1024));
    const state=defaultState(f.template,f.state);
    if(idempotent) {
      const prior=db.prepare('SELECT * FROM world_facilities WHERE id=?').get(f.id);
      if(prior) {
        valid(prior.template===f.template && prior.placeId===f.placeId && prior.capacity===capacity && prior.name===f.name &&
          prior.affordances===JSON.stringify(affordances) && prior.source==='seed' && prior.rule===1);
        continue;
      }
    }
    valid(!db.prepare('SELECT 1 FROM world_items WHERE id=?').get(f.id) && !db.prepare('SELECT 1 FROM world_objects WHERE id=?').get(f.id));
    valid(floorCount(db,f.placeId)<limit && db.prepare('SELECT count(*) n FROM world_facilities').get().n<MAX);
    ensure(db.prepare("INSERT INTO world_facilities(id,name,placeId,template,capacity,affordances,state,rule,source,revision) VALUES(?,?,?,?,?,?,?,1,'seed',1)")
      .run(f.id,f.name,f.placeId,f.template,capacity,JSON.stringify(affordances),state));
    if(f.template==='planter') {
      db.prepare('INSERT OR IGNORE INTO world_plant_states VALUES(?,0,0,NULL,NULL,1)').run(f.id);
    }
  }
}

export function seedPlantStates(db,items=[],idempotent=false) {
  if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureObjectTables(db);
  if(!Array.isArray(items)) return;
  for(const item of items) {
    if(item && (item.id==='plant' || item.template==='planter')) {
      if(idempotent) db.prepare('INSERT OR IGNORE INTO world_plant_states VALUES(?,0,0,NULL,NULL,1)').run(item.id);
      else ensure(db.prepare('INSERT INTO world_plant_states VALUES(?,0,0,NULL,NULL,1)').run(item.id));
    }
  }
}

export function buildFacility(db,{id:facId,name,placeId,template,capacity=1,source='I11',limit=64}) {
  if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureObjectTables(db);
  valid(id(facId) && TEMPLATES.has(template) && Number.isSafeInteger(capacity) && capacity>=1 && capacity<=16);
  if(floorCount(db,placeId)>=limit || db.prepare('SELECT count(*) n FROM world_facilities').get().n>=MAX) throw Error('NOT_AVAILABLE');
  const affordances=defaultAffordances(template);
  const state=defaultState(template);
  ensure(db.prepare('INSERT INTO world_facilities(id,name,placeId,template,capacity,affordances,state,rule,source,revision) VALUES(?,?,?,?,?,?,?,1,?,1)')
    .run(facId,name,placeId,template,capacity,JSON.stringify(affordances),state,source));
  if(template==='planter') ensure(db.prepare('INSERT INTO world_plant_states VALUES(?,0,0,NULL,NULL,1)').run(facId));
}

export function buildObject(db,{id:objId,name,placeId,shape,capacity=0,transparent=false,fixed=false,at,source='I11',limit=64}) {
  if(!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureObjectTables(db);
  if(floorCount(db,placeId)>=limit || db.prepare('SELECT count(*) n FROM world_objects').get().n>=MAX) throw Error('NOT_AVAILABLE');
  const bin=shape==='vessel'||shape==='storage';
  valid(id(objId) && ['panel','storage','vessel','solid'].includes(shape) && (bin?capacity>0 && capacity<=16:capacity===0));
  ensure(db.prepare(`INSERT INTO world_objects(id,name,rule,shape,place,holder,inside,fixed,owner,users,capacity,opened,revision,transparent)
    VALUES(?,?,1,?,?,NULL,NULL,?,NULL,'[]',?,0,1,?)`)
    .run(objId,name,shape,placeId,+fixed,capacity,+!!(transparent && shape==='panel')));
  ensure(db.prepare('INSERT INTO object_origins VALUES(?,?,?,?,?,0)')
    .run(objId,digest([source,objId,RULE]),RULE,at,digest({id:objId,name,shape,placeId,capacity,transparent,source})));
}

export function publicFacilities(db) {
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_facilities'").get()) return [];
  const hasSocial=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='social_actors'").get() &&
    !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='social_actor_state'").get() &&
    !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='people'").get();
  const occByFac=new Map();
  if(hasSocial) {
    for(const row of db.prepare(`SELECT o.facilityId,d.displayName FROM facility_occupancy o
      JOIN world_facilities f ON f.id=o.facilityId
      JOIN town_public_places p ON p.id=f.placeId AND p.lit=1
      JOIN world_actors a ON a.id=o.personaId AND a.place=f.placeId
      JOIN people u ON u.personaId=a.id AND u.enabled=1
      JOIN social_actors d ON d.personaId=a.id
      JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
      ORDER BY o.since,o.personaId`).all()) {
      let arr=occByFac.get(row.facilityId);
      if(!arr) occByFac.set(row.facilityId,arr=[]);
      arr.push(row.displayName);
    }
  }
  return db.prepare(`SELECT f.*,p.name AS placeName,b.texture,
      (SELECT count(*) FROM facility_occupancy o WHERE o.facilityId=f.id) AS occupied,
      ps.hydrated,ps.waterUnits
    FROM world_facilities f
    JOIN town_public_places p ON p.id=f.placeId AND p.lit=1
    LEFT JOIN town_builds b ON b.objectId=f.id
    LEFT JOIN world_plant_states ps ON ps.itemId=f.id
    ORDER BY f.placeId,f.id LIMIT ?`).all(MAX)
    .map(r=>({
      id:r.id,name:r.name,placeId:r.placeId,kind:'facility',template:r.template,
      capacity:r.capacity,occupied:r.occupied,affordances:JSON.parse(r.affordances),
      state:r.state?JSON.parse(r.state):{},
      occupants:occByFac.get(r.id)??[],
      texture:!!r.texture,
      ...(r.hydrated!==null && {hydrated:!!r.hydrated,waterUnits:r.waterUnits}),
    }));
}

export function publicPlantStates(db) {
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_plant_states'").get()) return new Map();
  return new Map(db.prepare('SELECT itemId,hydrated,waterUnits FROM world_plant_states').all()
    .map(r=>[r.itemId,{hydrated:!!r.hydrated,waterUnits:r.waterUnits}]));
}

// Reuse the same rule, origin and water checks for the actor and the public map.
function objectEvidence(db) {
  const stock=db.prepare('SELECT count(*) n FROM object_portions WHERE vessel=?');
  const originById=db.prepare('SELECT rule,sourceEvent,initialWater FROM object_origins WHERE id=?');
  const batchById=db.prepare('SELECT count(*) n,coalesce(max(ordinal),0) last FROM object_portions WHERE batch=?');
  const units=key=>stock.get(key).n;
  function supported(o) {
    const origin=originById.get(o.id);
    if(!origin || o.rule!==RULE || origin.rule!==RULE ||
      (origin.sourceEvent!==digest(['seed',o.id,RULE]) && origin.sourceEvent!==digest(['I11',o.id,RULE]))) return false;
    if(o.shape!=='vessel') return origin.initialWater===0;
    const batch=batchById.get(o.id);
    return batch.n===origin.initialWater && batch.last===origin.initialWater && units(o.id)<=o.capacity;
  }
  return {units,supported};
}

// The map has no actor privileges. Only direct, unowned placements are public.
// In particular, opening a cabinet does not publish its contents to the town.
export function publicFloorObjects(db) {
  const {units,supported}=objectEvidence(db);
  return db.prepare(`SELECT o.id,o.name,o.place AS placeId,o.rule,o.shape,o.capacity,o.opened,o.transparent,b.texture
    FROM world_objects o JOIN town_public_places p ON p.id=o.place AND p.lit=1
    LEFT JOIN town_builds b ON b.objectId=o.id
    WHERE o.owner IS NULL AND o.users='[]' AND o.holder IS NULL AND o.inside IS NULL
    ORDER BY o.place,o.id LIMIT ?`).all(MAX).filter(supported)
    .map(({id,name,placeId,shape,opened,capacity,transparent,texture})=>({id,name,placeId,kind:shape,texture:!!texture,
      ...((shape==='panel'||shape==='storage') && {opened:!!opened}),
      ...(shape==='panel' && transparent ? {transparent:true} : {}),
      ...(shape==='vessel' && {portions:units(id),capacity})}));
}

export function objectRules(db,clock,body,limit) {
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  ensureObjectTables(db);
  const {units,supported}=objectEvidence(db);
  const slots=key=>get('SELECT count(*) n FROM world_objects WHERE inside=?',key).n;
  const rows=()=>new Map(db.prepare('SELECT * FROM world_objects ORDER BY id LIMIT ?').all(MAX+1).map(r=>[r.id,r]));
  function path(map,row) {
    const chain=[];
    while (row) {
      if (row.unsupported || row.rule!==RULE || chain.length===MAX_DEPTH || chain.includes(row)) return null;
      chain.push(row);
      if (!row.inside) return chain;
      row=map.get(row.inside);
      if (row?.shape!=='storage') return null;
    }
    return null;
  }
  function seed(objects=[],actors) {
    valid(db.isTransaction && Array.isArray(objects) && objects.length<=MAX);
    const known=who=>actors.some(a=>a.personaId===who);
    for (const o of objects) {
      const {shape,capacity=0,opened=false,water=0,fixed=false,owner=null,users=[],transparent=false}=o;
      const door=shape==='panel'||shape==='storage',bin=shape==='vessel'||shape==='storage';
      valid(Object.keys(o).every(k=>fields.has(k)) && o.rule===RULE && id(o.id) &&
        !get('SELECT 1 FROM world_items WHERE id=?',o.id) && typeof o.name==='string' && o.name.trim() &&
        o.name.length<=64 && o.name.isWellFormed() && !o.name.includes('\0') &&
        [o.placeId,o.holder,o.inside].filter(x=>x!==undefined).length===1 &&
        (o.placeId===undefined || get('SELECT 1 FROM world_places WHERE id=?',o.placeId)) &&
        (o.holder===undefined || known(o.holder)) && (o.inside===undefined || id(o.inside)) &&
        (owner===null || known(owner)) && Array.isArray(users) && users.length<=16 && users.every(known) &&
        (!users.length || owner) && typeof fixed==='boolean' && (!fixed || o.placeId) &&
        typeof opened==='boolean' && (!opened || door) && typeof transparent==='boolean' && (!transparent || shape==='panel') &&
        Number.isSafeInteger(capacity) &&
        (bin?capacity>0 && capacity<=16:capacity===0) && Number.isSafeInteger(water) && water>=0 &&
        (water===0 || shape==='vessel' && water<=capacity));
      ensure(run(`INSERT INTO world_objects(id,name,rule,shape,place,holder,inside,fixed,owner,users,capacity,opened,revision,transparent)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?)`,o.id,o.name,RULE,shape,o.placeId??null,
        o.holder??null,o.inside??null,+fixed,owner,JSON.stringify(users),capacity,+opened,+transparent));
      ensure(run('INSERT INTO object_origins VALUES(?,?,?,?,?,?)',o.id,digest(['seed',o.id,RULE]),RULE,clock(),digest(o),water));
      for(let i=1;i<=water;i++) ensure(run('INSERT INTO object_portions VALUES(?,?,?,NULL,1)',o.id,i,o.id));
    }
    const map=rows();
    for(const o of map.values()) {
      valid(path(map,o) && slots(o.id)<=(o.shape==='storage'?o.capacity:0));
      if(o.place) valid(floorCount(db,o.place)<=limit);
    }
  }
  const permitted=(o,who)=>!o.owner || o.owner===who || JSON.parse(o.users).includes(who);
  const usable=(o,who)=>permitted(o,who) && !o.busy;
  function extend(s,ms) {
    if (!s.lit) return;
    const grants=objectGrants(db,s.viewer.personaId);
    const who=s.viewer.personaId;
    if (get('SELECT 1 FROM world_objects LIMIT 1') && grants) {
      const map=rows();
      if(map.size>MAX) throw Error('OBJECT_LIMIT');
      for (const o of map.values()) {
        o.unsupported=!supported(o);
        o.busy=!!get('SELECT 1 FROM object_occupancy WHERE id=? AND untilMs>?',o.id,ms);
      }
      for (const o of map.values()) {
        const chain=path(map,o);
        if(!chain) continue;
        const root=chain.at(-1);
        if((root.holder!==who && root.place!==s.actor.place) || chain.slice(1).some(p=>!p.opened || !usable(p,who))) continue;
        const itemRef=s.ref('object',chain.map(p=>[p.id,p.revision]));
        const uses=[],info={uses},allowed=usable(o,who);
        if (o.inside) info.inside=chain[1].name;
        if(o.shape==='storage'||o.shape==='panel') {
          info.opened=!!o.opened;
          if(o.shape==='panel' && o.transparent) info.transparent=true;
          if(allowed) uses.push(o.opened?'close':'open');
          if(allowed && grants.has('put') && o.opened && o.shape==='storage' && slots(o.id)<o.capacity){
            uses.push('put');info.destinationRef=s.ref('storage',itemRef);
          }
        }
        if(o.shape==='vessel' && allowed){
          info.portions=units(o.id);info.capacity=o.capacity;
          if(info.portions) uses.push('drink');
          if(grants.has('use') && info.portions<o.capacity){
            uses.push('use');info.affordance='fill one portion of water from input vessel';
            info.affordanceRef=s.ref('fill',itemRef);
          }
        }
        if(allowed && !o.fixed) uses.push(o.holder?'put':'take');
        info.uses=[...new Set(uses.filter(name=>grants.has(name)))];
        const row={...o,itemRef,info,chain,object:true};
        (o.holder ? s.inventory : s.items).push(row);
      }
      s.objects=map;
    }
    // Facilities at current place.
    const facs=db.prepare('SELECT * FROM world_facilities WHERE placeId=? ORDER BY id LIMIT ?').all(s.actor.place,MAX);
    if (facs.length) {
      const otherSeat=!!get('SELECT 1 FROM facility_occupancy WHERE personaId=? AND facilityId NOT IN (SELECT id FROM world_facilities WHERE placeId=?)',who,s.actor.place);
      const anySeated=get('SELECT facilityId FROM facility_occupancy WHERE personaId=?',who)?.facilityId??null;
      const peerById=new Map((s.actors??[]).map(a=>[a.personaId,a]));
      s.facilities=facs.map(f=>{
        const occupied=get('SELECT count(*) n FROM facility_occupancy WHERE facilityId=?',f.id).n;
        const selfSeated=anySeated===f.id;
        const affordances=JSON.parse(f.affordances);
        const parsedState=f.state?JSON.parse(f.state):{};
        const facilityRef=s.ref('facility',f.id,f.revision);
        const uses=[];
        let affordance,affordanceRef,hydrated,waterUnits;
        const occupants=[];
        for(const occ of db.prepare('SELECT personaId FROM facility_occupancy WHERE facilityId=? ORDER BY since,personaId').all(f.id)) {
          const peer=peerById.get(occ.personaId);
          if(peer) {
            occupants.push({name:peer.name,actorRef:peer.actorRef});
            peer.using=f.name;
          }
        }
        if(f.template==='planter') {
          const ps=get('SELECT hydrated,waterUnits,revision FROM world_plant_states WHERE itemId=?',f.id);
          hydrated=!!ps?.hydrated;waterUnits=ps?.waterUnits??0;
          if(grants?.has('use')) {
            uses.push('use');
            affordance='water';
            affordanceRef=s.ref('water',facilityRef,ps?.revision??1);
          }
        } else if(OCCUPIABLE_TEMPLATES.has(f.template) && grants?.has('use')) {
          const enterOp=f.template==='bed'?'lie_down':'sit';
          const leaveOp=f.template==='bed'?'get_up':'stand';
          if(selfSeated) {
            uses.push('use');affordance=leaveOp;affordanceRef=s.ref(leaveOp,facilityRef);
          } else if(!anySeated && !otherSeat && occupied<f.capacity) {
            uses.push('use');affordance=enterOp;affordanceRef=s.ref(enterOp,facilityRef);
          }
        } else if(f.template==='lamp' && grants?.has('use')) {
          const isLit=parsedState.lit!==false;
          uses.push('use');
          affordance=isLit?'switch_off':'switch_on';
          affordanceRef=s.ref(affordance,facilityRef);
        }
        return {...f,facilityRef,occupied,selfSeated,anySeated:!!anySeated,otherSeat,affordances,uses,
          stateObj:parsedState,
          ...(occupants.length && {occupants}),
          ...(affordance && {affordance,affordanceRef}),
          ...(hydrated!==undefined && {hydrated,waterUnits})};
      });
    }
    // Plant hydration states on world_items (e.g. terrace mint plant).
    for(const item of s.items) {
      if(item.object) continue;
      const ps=get('SELECT hydrated,waterUnits,revision FROM world_plant_states WHERE itemId=?',item.id);
      if(!ps) continue;
      item.info={
        uses:grants?.has('use')?['use']:[],
        ...(grants?.has('use') && {affordance:'water',affordanceRef:s.ref('water',item.itemRef,ps.revision)}),
        hydrated:!!ps.hydrated,
        waterUnits:ps.waterUnits,
      };
    }
  }
  function resolveWaterSource(s,inputRef) {
    const list=[...s.items,...s.inventory];
    const other=list.find(i=>i.itemRef===inputRef);
    if(!other) return null;
    if(other.object) {
      if(other.shape!=='vessel') return {rejected:'INCOMPATIBLE'};
      if(!other.info.portions) return {rejected:'INSUFFICIENT_QUANTITY'};
      const unit=get('SELECT batch FROM object_portions WHERE vessel=? ORDER BY batch,ordinal LIMIT 1',other.id);
      const source=s.objects?.get(unit?.batch);
      if(!source || source.unsupported || source.shape!=='vessel') return null;
      return other;
    }
    // mat_items water supply
    const m=get("SELECT portions,kind FROM mat_items WHERE itemId=? AND rule=1",other.id);
    if(!m || m.kind!=='water') return {rejected:'INCOMPATIBLE'};
    if(m.portions<=0) return {rejected:'INSUFFICIENT_QUANTITY'};
    return {...other,matWater:true,portions:m.portions};
  }
  function resolve(s,{name,args}) {
    const list=[...s.items,...s.inventory];
    if(name==='use') {
      let fac=s.facilities?.find(f=>f.facilityRef===args.targetRef);
      if(!fac && s.facilities?.length) {
        const raced=s.facilities.find(f=>OCCUPIABLE_TEMPLATES.has(f.template) && f.revision>1 &&
          s.ref('facility',f.id,f.revision-1)===args.targetRef);
        if(raced && !raced.selfSeated && raced.occupied>=raced.capacity &&
            (args.affordanceRef===s.ref('sit',args.targetRef) || args.affordanceRef===s.ref('lie_down',args.targetRef))) {
          return {rejected:'TARGET_OCCUPIED'};
        }
      }
      if(fac) {
        const inputs=args.inputRefs??[];
        if(OCCUPIABLE_TEMPLATES.has(fac.template)) {
          if(inputs.length>1 || (inputs.length===1 && inputs[0]!==fac.facilityRef)) return {rejected:'INCOMPATIBLE'};
          if(fac.uses.includes('use') && fac.affordanceRef===args.affordanceRef) {
            return {object:true,kind:'seat',fac,op:fac.affordance};
          }
          const enterOp=fac.template==='bed'?'lie_down':'sit';
          if(args.affordanceRef===s.ref(enterOp,fac.facilityRef)) {
            if((fac.anySeated || fac.otherSeat) && !fac.selfSeated) return {rejected:'ACTIVITY_CONFLICT'};
            if(!fac.selfSeated && fac.occupied>=fac.capacity) return {rejected:'TARGET_OCCUPIED'};
          }
          return {rejected:'INCOMPATIBLE'};
        }
        if(fac.template==='lamp') {
          if(!fac.uses.includes('use') || fac.affordanceRef!==args.affordanceRef) return {rejected:'INCOMPATIBLE'};
          if(inputs.length>1 || (inputs.length===1 && inputs[0]!==fac.facilityRef)) return {rejected:'INCOMPATIBLE'};
          return {object:true,kind:'lamp',fac,op:fac.affordance};
        }
        if(fac.template==='planter') {
          if(!fac.uses.includes('use') || fac.affordanceRef!==args.affordanceRef) return {rejected:'INCOMPATIBLE'};
          if(inputs.length!==1) return {rejected:'INCOMPATIBLE'};
          const other=resolveWaterSource(s,inputs[0]);
          if(other?.rejected) return {rejected:other.rejected};
          if(!other) return null;
          return {object:true,kind:'plant',plant:fac,isFacility:true,other};
        }
        return {rejected:'INCOMPATIBLE'};
      }
      const item=list.find(i=>!i.object && i.itemRef===args.targetRef && i.info?.affordance==='water');
      if(item) {
        if(!item.info.uses.includes('use') || item.info.affordanceRef!==args.affordanceRef) return {rejected:'INCOMPATIBLE'};
        const inputs=args.inputRefs??[];
        if(inputs.length!==1) return {rejected:'INCOMPATIBLE'};
        const other=resolveWaterSource(s,inputs[0]);
        if(other?.rejected) return {rejected:other.rejected};
        if(!other) return null;
        return {object:true,kind:'plant',plant:item,isFacility:false,other};
      }
      if(!args.inputRefs || args.inputRefs.length!==1) return null;
    }
    const object=ref=>list.find(i=>i.object && i.itemRef===ref);
    const o=object(args.itemRef??args.targetRef);
    if(!o) return null;
    if(o.busy) return {rejected:'TARGET_OCCUPIED'};
    if(!o.info.uses.includes(name)) {
      if(name==='drink' && o.shape==='vessel' && o.info.portions===0) return {rejected:'INSUFFICIENT_QUANTITY'};
      if(name==='use' && o.shape==='vessel' && o.info.portions>=o.capacity) return {rejected:'CONTAINER_FULL'};
      if(name==='take' && s.handFull) return {rejected:'CONTAINER_FULL'};
      if(name==='put' && args.destinationRef===s.here.destinationRef && s.floorFull) return {rejected:'CONTAINER_FULL'};
      return null;
    }
    const who=s.viewer.personaId;
    if(name==='drink' && !body?.canDrink(s.viewer)) return null;
    if(name==='take' && s.handFull) return {rejected:'CONTAINER_FULL'};
    if(name==='put' && args.destinationRef===s.here.destinationRef && s.floorFull) return {rejected:'CONTAINER_FULL'};
    // Authority to move the outer box does not confer authority over its contents.
    // Require every nested box open, including when empty, to avoid probing it.
    if((name==='take' || name==='put') && o.shape==='storage') {
      const moving=new Set([o.id]);
      for(const parent of moving) {
        if(!s.objects.get(parent).opened) return null;
        for(const child of s.objects.values()) if(child.inside===parent) {
          if(child.unsupported || !usable(child,who)) return null;
          if(child.shape==='storage') moving.add(child.id);
        }
      }
    }
    let other;
    if(name==='put') {
      if(o.holder!==who) return null;
      if(args.destinationRef!==s.here.destinationRef){
        other=list.find(i=>i.object && i.info.destinationRef && i.info.destinationRef===args.destinationRef);
        if(!other) {
          const fullOrBad=list.find(i=>i.object && (i.itemRef===args.destinationRef || args.destinationRef===s.ref('storage',i.itemRef)));
          if(fullOrBad) {
            if(fullOrBad.shape==='storage' && fullOrBad.opened && usable(fullOrBad,who) && slots(fullOrBad.id)>=fullOrBad.capacity) {
              return {rejected:'CONTAINER_FULL'};
            }
            return {rejected:'INCOMPATIBLE'};
          }
          return null;
        }
        if(other.chain.some(p=>p.id===o.id)) return {rejected:'INCOMPATIBLE'};
        // Check descendants too: moving a whole box may deepen existing paths.
        const next=new Map(s.objects);next.set(o.id,{...o,inside:other.id,holder:null});
        for(const v of next.values()) if(!path(next,v)) return {rejected:'INCOMPATIBLE'};
      }
    }
    if(name==='use') {
      if(o.info.affordanceRef!==args.affordanceRef) return {rejected:'INCOMPATIBLE'};
      const input=list.find(i=>i.itemRef===args.inputRefs[0]);
      if(!input) return null;
      if(!input.object || input.shape!=='vessel' || input.id===o.id) return {rejected:'INCOMPATIBLE'};
      if(!input.info.portions) return {rejected:'INSUFFICIENT_QUANTITY'};
      other=input;
    }
    if(name==='use'||name==='drink') {
      const src=other??o;
      const unit=get('SELECT batch FROM object_portions WHERE vessel=? ORDER BY batch,ordinal LIMIT 1',src.id);
      const source=s.objects.get(unit?.batch);
      if(!source || source.unsupported || source.shape!=='vessel') return null;
    }
    return {object:true,o,other};
  }
  function apply(c,name,target,s,receiptId,ms) {
    valid(db.isTransaction && ms<c.expiresAt);
    if(target.kind==='seat') {
      const {fac,op}=target;
      if(op==='sit' || op==='lie_down') {
        acquireFacilityOccupancy(db,{facilityId:fac.id,personaId:c.personaId,receiptId,activityId:null,since:clock()});
      } else {
        if(releaseFacilityOccupancy(db,{facilityId:fac.id,personaId:c.personaId})!==1) throw Error('RESOURCE_FENCE');
        body?.reconcileFocus?.(s.actor.place,clock());
      }
      ensure(run('UPDATE world_facilities SET revision=revision+1 WHERE id=? AND revision=?',fac.id,fac.revision));
      const occupied=get('SELECT count(*) n FROM facility_occupancy WHERE facilityId=?',fac.id).n;
      return {
        type:'object.changed',
        visible:{status:'committed',action:'use',affordance:op,item:fac.name,place:s.actor.name,occupied,capacity:fac.capacity},
        objectRef:fac.id,beforeRevision:fac.revision,afterRevision:fac.revision+1,
        changes:{rule:RULE,facility:{id:fac.id,op,occupied}},
      };
    }
    if(target.kind==='lamp') {
      const {fac,op}=target;
      const nextLit=op==='switch_on';
      const nextState=JSON.stringify({...(fac.stateObj??{}),lit:nextLit});
      ensure(run('UPDATE world_facilities SET state=?,revision=revision+1 WHERE id=? AND revision=?',nextState,fac.id,fac.revision));
      const anyOtherLit=!!get("SELECT 1 FROM world_facilities WHERE placeId=? AND template='lamp' AND id<>? AND json_extract(state,'$.lit')=1",fac.placeId,fac.id);
      const roomLit=nextLit || anyOtherLit;
      body?.light?.(fac.placeId,roomLit);
      return {
        type:'object.changed',
        visible:{status:'committed',action:'use',affordance:op,item:fac.name,place:s.actor.name,lit:nextLit},
        objectRef:fac.id,beforeRevision:fac.revision,afterRevision:fac.revision+1,
        changes:{rule:RULE,facility:{id:fac.id,op,lit:nextLit}},
      };
    }
    if(target.kind==='plant') {
      const {plant,isFacility,other}=target;
      const at=clock();
      let waterChange;
      if(other.matWater) {
        if(!body?.consumeWaterPortion) throw Error('NOT_AVAILABLE');
        waterChange=body.consumeWaterPortion(c,other.id,at);
      } else {
        for(const row of other.chain) ensure(run(`INSERT INTO object_occupancy VALUES(?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET personaId=excluded.personaId,receiptId=excluded.receiptId,untilMs=excluded.untilMs
          WHERE object_occupancy.untilMs<=?`,row.id,c.personaId,receiptId,c.expiresAt,ms));
        const unit=get('SELECT batch,ordinal,revision FROM object_portions WHERE vessel=? ORDER BY batch,ordinal LIMIT 1',other.id);
        if(!unit) throw Error('RESOURCE_FENCE');
        ensure(run(`UPDATE object_portions SET vessel=NULL,consumedBy=?,revision=revision+1
          WHERE batch=? AND ordinal=? AND revision=? AND vessel=? AND consumedBy IS NULL`,
          receiptId,unit.batch,unit.ordinal,unit.revision,other.id));
        waterChange={...unit,from:other.id,to:plant.id,unit:'portion'};
        for(const row of other.chain) {
          ensure(run('UPDATE world_objects SET revision=revision+1 WHERE id=? AND revision=? AND rule=?',row.id,row.revision,RULE));
          ensure(run('DELETE FROM object_occupancy WHERE id=? AND receiptId=?',row.id,receiptId));
        }
      }
      const ps=get('SELECT * FROM world_plant_states WHERE itemId=?',plant.id);
      if(!ps) throw Error('RESOURCE_FENCE');
      ensure(run(`UPDATE world_plant_states SET hydrated=1,waterUnits=waterUnits+1,lastWateredAt=?,lastSourceId=?,revision=revision+1
        WHERE itemId=? AND revision=?`,at,other.id,plant.id,ps.revision));
      if(isFacility) ensure(run('UPDATE world_facilities SET revision=revision+1 WHERE id=? AND revision=?',plant.id,plant.revision));
      const waterUnits=ps.waterUnits+1;
      return {
        type:'object.changed',
        visible:{status:'committed',action:'use',affordance:'water',item:plant.name,place:s.actor.name,hydrated:true,waterUnits,source:other.name},
        objectRef:plant.id,beforeRevision:ps.revision,afterRevision:ps.revision+1,
        changes:{rule:RULE,water:waterChange,plant:{id:plant.id,hydrated:true,waterUnits}},
      };
    }
    const {o,other}=target;
    const involved=new Map([...o.chain,...(other?.chain??[])].map(v=>[v.id,v]));
    // Instant commands acquire and release in the same transaction. Interrupted
    // transactions cannot strand a reservation or expose intermediate stock.
    for(const row of involved.values()) ensure(run(`INSERT INTO object_occupancy VALUES(?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET personaId=excluded.personaId,receiptId=excluded.receiptId,untilMs=excluded.untilMs
      WHERE object_occupancy.untilMs<=?`,row.id,c.personaId,receiptId,c.expiresAt,ms));
    const visible={status:'committed',action:name,item:o.name,place:s.actor.name};
    const changes={rule:RULE,from:{place:o.place,holder:o.holder,inside:o.inside},counterpart:other?.id};
    if(name==='take'||name==='put') {
      changes.to={place:name==='put'&&!other?s.actor.place:null,holder:name==='take'?c.personaId:null,inside:other?.id??null};
      ensure(run('UPDATE world_objects SET place=?,holder=?,inside=? WHERE id=? AND fixed=0',
        changes.to.place,changes.to.holder,changes.to.inside,o.id));
    } else if(name==='open'||name==='close') {
      ensure(run('UPDATE world_objects SET opened=? WHERE id=? AND opened=?',+(name==='open'),o.id,o.opened));
      visible.opened=name==='open';
    } else if(name==='use'||name==='drink') {
      const source=other??o;
      const unit=get('SELECT batch,ordinal,revision FROM object_portions WHERE vessel=? ORDER BY batch,ordinal LIMIT 1',source.id);
      if(!unit || (other && units(o.id)>=o.capacity)) throw Error('RESOURCE_FENCE');
      ensure(run(`UPDATE object_portions SET vessel=?,consumedBy=?,revision=revision+1
        WHERE batch=? AND ordinal=? AND revision=? AND vessel=? AND consumedBy IS NULL`,
        other?o.id:null,other?null:receiptId,unit.batch,unit.ordinal,unit.revision,source.id));
      changes.water={...unit,from:source.id,to:other?o.id:null,unit:'portion'};
      visible.portion=1;visible.portions=units(o.id);
      if(!other) {
        const result=body.drinkPortion(c,clock());
        visible.body=result.body;changes.body=result.effect;
      }
    } else throw Error('INVALID_OPERATION');
    changes.versions=[];
    for(const row of involved.values()) {
      ensure(run('UPDATE world_objects SET revision=revision+1 WHERE id=? AND revision=? AND rule=?',row.id,row.revision,RULE));
      changes.versions.push([row.id,row.revision,row.revision+1]);
      ensure(run('DELETE FROM object_occupancy WHERE id=? AND receiptId=?',row.id,receiptId));
    }
    if(name==='take'||name==='close') body?.reconcileFocus?.(s.actor.place,clock());
    return {type:'object.changed',visible,objectRef:o.id,beforeRevision:o.revision,afterRevision:o.revision+1,changes};
  }
  return {seed,extend,resolve,apply,seedFacilities:(f,idemp)=>seedFacilities(db,f,idemp,limit),seedPlantStates:(items,idemp)=>seedPlantStates(db,items,idemp)};
}
