// G10 v1. Engine seed only. A solid occupies exactly one slot, a vessel
// contains individually traceable water portions. No other implicit recipes.
import {digest,id} from './runtime.mjs';
import {objectGrants} from './tool-catalog.mjs';

const RULE=1, MAX=48, MAX_DEPTH=8;
const valid=ok=>{if(!ok) throw Error('INVALID_OBJECT_RULE');};
const ensure=result=>{if(result.changes!==1) throw Error('OBJECT_FENCE');};
const fields=new Set(['id','name','shape','placeId','inside','holder','capacity','opened','fixed','owner','users','water','rule']);

// Kept separate from v1 loose world_items: a contained object must never
// simultaneously appear on the floor, in legacy inventory or on the map.
export function floorCount(db,place) {
  return db.prepare(`SELECT (SELECT count(*) FROM world_items WHERE place=?)+(SELECT count(*) FROM world_objects WHERE place=?) n`).get(place,place).n;
}
// Reuse the same rule, origin and water checks for the actor and the public map.
function objectEvidence(db) {
  const stock=db.prepare('SELECT count(*) n FROM object_portions WHERE vessel=?');
  const originById=db.prepare('SELECT rule,sourceEvent,initialWater FROM object_origins WHERE id=?');
  const batchById=db.prepare('SELECT count(*) n,coalesce(max(ordinal),0) last FROM object_portions WHERE batch=?');
  const units=key=>stock.get(key).n;
  function supported(o) {
    const origin=originById.get(o.id);
    if(!origin || o.rule!==RULE || origin.rule!==RULE || origin.sourceEvent!==digest(['seed',o.id,RULE])) return false;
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
  return db.prepare(`SELECT o.id,o.name,o.place AS placeId,o.rule,o.shape,o.capacity,o.opened
    FROM world_objects o JOIN town_public_places p ON p.id=o.place AND p.lit=1
    WHERE o.owner IS NULL AND o.users='[]' AND o.holder IS NULL AND o.inside IS NULL
    ORDER BY o.place,o.id LIMIT ?`).all(MAX).filter(supported)
    .map(({id,name,placeId,shape,opened,capacity})=>({id,name,placeId,kind:shape,texture:false,
      ...((shape==='panel'||shape==='storage') && {opened:!!opened}),
      ...(shape==='vessel' && {portions:units(id),capacity})}));
}

export function objectRules(db,clock,body,limit) {
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  db.exec(`CREATE TABLE IF NOT EXISTS world_objects(
    id TEXT PRIMARY KEY,name TEXT NOT NULL,rule INTEGER NOT NULL,shape TEXT NOT NULL CHECK(shape IN ('panel','storage','vessel','solid')),
    place TEXT REFERENCES world_places,holder TEXT REFERENCES world_actors,inside TEXT REFERENCES world_objects DEFERRABLE INITIALLY DEFERRED,
    fixed INTEGER NOT NULL,owner TEXT REFERENCES world_actors,users TEXT NOT NULL,capacity INTEGER NOT NULL CHECK(capacity BETWEEN 0 AND 16),
    opened INTEGER NOT NULL CHECK(opened IN (0,1)),revision INTEGER NOT NULL CHECK(revision>0),
    CHECK((place IS NOT NULL)+(holder IS NOT NULL)+(inside IS NOT NULL)=1),CHECK(inside IS NOT id)) STRICT;
    CREATE INDEX IF NOT EXISTS objects_inside ON world_objects(inside);
    CREATE TABLE IF NOT EXISTS object_origins(id TEXT PRIMARY KEY REFERENCES world_objects,sourceEvent TEXT UNIQUE NOT NULL,
      rule INTEGER NOT NULL,at INTEGER NOT NULL,definitionDigest TEXT NOT NULL,initialWater INTEGER NOT NULL CHECK(initialWater BETWEEN 0 AND 16)) STRICT;
    CREATE TABLE IF NOT EXISTS object_portions(batch TEXT REFERENCES object_origins,ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 16),
      vessel TEXT REFERENCES world_objects,consumedBy TEXT UNIQUE,revision INTEGER NOT NULL CHECK(revision>0),
      CHECK((vessel IS NULL)<>(consumedBy IS NULL)),PRIMARY KEY(batch,ordinal)) STRICT;
    CREATE INDEX IF NOT EXISTS portions_in ON object_portions(vessel,batch,ordinal);
    CREATE TABLE IF NOT EXISTS object_occupancy(id TEXT PRIMARY KEY REFERENCES world_objects,personaId TEXT NOT NULL,
      receiptId TEXT NOT NULL,untilMs INTEGER NOT NULL) STRICT;`);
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
      const {shape,capacity=0,opened=false,water=0,fixed=false,owner=null,users=[]}=o;
      const door=shape==='panel'||shape==='storage',bin=shape==='vessel'||shape==='storage';
      valid(Object.keys(o).every(k=>fields.has(k)) && o.rule===RULE && id(o.id) &&
        !get('SELECT 1 FROM world_items WHERE id=?',o.id) && typeof o.name==='string' && o.name.trim() &&
        o.name.length<=64 && o.name.isWellFormed() && !o.name.includes('\0') &&
        [o.placeId,o.holder,o.inside].filter(x=>x!==undefined).length===1 &&
        (o.placeId===undefined || get('SELECT 1 FROM world_places WHERE id=?',o.placeId)) &&
        (o.holder===undefined || known(o.holder)) && (o.inside===undefined || id(o.inside)) &&
        (owner===null || known(owner)) && Array.isArray(users) && users.length<=16 && users.every(known) &&
        (!users.length || owner) && typeof fixed==='boolean' && (!fixed || o.placeId) &&
        typeof opened==='boolean' && (!opened || door) && Number.isSafeInteger(capacity) &&
        (bin?capacity>0 && capacity<=16:capacity===0) && Number.isSafeInteger(water) && water>=0 &&
        (water===0 || shape==='vessel' && water<=capacity));
      ensure(run('INSERT INTO world_objects VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)',o.id,o.name,RULE,shape,o.placeId??null,
        o.holder??null,o.inside??null,+fixed,owner,JSON.stringify(users),capacity,+opened));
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
    if (!s.lit || !get('SELECT 1 FROM world_objects LIMIT 1')) return;
    const grants=objectGrants(db,s.viewer.personaId);
    if(!grants) return;
    const map=rows(),who=s.viewer.personaId;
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
  function resolve(s,{name,args}) {
    const list=[...s.items,...s.inventory];
    const object=ref=>list.find(i=>i.object && i.itemRef===ref);
    const o=object(args.itemRef??args.targetRef);
    if(!o || !o.info.uses.includes(name)) return null;
    const who=s.viewer.personaId;
    if(name==='drink' && !body?.canDrink(s.viewer)) return null;
    if(name==='take' && s.handFull) return null;
    if(name==='put' && args.destinationRef===s.here.destinationRef && s.floorFull) return null;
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
        if(!other || other.chain.some(p=>p.id===o.id)) return null;
        // Check descendants too: moving a whole box may deepen existing paths.
        const next=new Map(s.objects);next.set(o.id,{...o,inside:other.id,holder:null});
        for(const v of next.values()) if(!path(next,v)) return null;
      }
    }
    if(name==='use') {
      other=object(args.inputRefs[0]);
      if(o.info.affordanceRef!==args.affordanceRef || other?.shape!=='vessel' || !other.info.portions || other.id===o.id) return null;
    }
    if(name==='use'||name==='drink') {
      const src=other??o;
      const unit=get('SELECT batch FROM object_portions WHERE vessel=? ORDER BY batch,ordinal LIMIT 1',src.id);
      const source=s.objects.get(unit?.batch);
      if(!source || source.unsupported || source.shape!=='vessel') return null;
    }
    return {object:true,o,other};
  }
  function apply(c,name,{o,other},s,receiptId,ms) {
    valid(db.isTransaction && ms<c.expiresAt);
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
    return {type:'object.changed',visible,objectRef:o.id,beforeRevision:o.revision,afterRevision:o.revision+1,changes};
  }
  return {seed,extend,resolve,apply};
}
