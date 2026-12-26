import {bindResidents,isResident,residentSQL} from './residents.mjs';
import {townTools as tools,lifeCatalogVersion,sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion,sceneTownTools,bionicTownTools,culinaryTownTools,perceptionTownTools} from './tool-catalog.mjs';
import {digest,containsToolProtocol} from './runtime.mjs';
import {cleanupLedger} from './cleanup.mjs';
import {turnControl} from './turn-control.mjs';
import {townModels,originalModel} from './town-models.mjs';
import {townBudget,dailyValid} from './town-budget.mjs';
import {penguinCallLimits} from './gate.mjs';
import {randomUUID} from 'node:crypto';
import {crc32,inflateSync} from 'node:zlib';
import {trainStyle,trainingSource} from './town-training.mjs';

export function requireThat(ok,reason='INVALID_ARGUMENT') {
  if (!ok) throw Error(reason);
}
export const text=(v,max)=>typeof v==='string' && !!v.trim() && v.length<=max && v.isWellFormed() && !v.includes('\0');
export const exact=(obj,keys)=>!!obj && Object.getPrototypeOf(obj)===Object.prototype &&
  Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
const validId=id=>typeof id==='string' && /^[a-zA-Z][a-zA-Z0-9_-]{1,31}$/.test(id) &&
  !['owner','public','world-agent','world_agent','constructor','prototype'].includes(id.toLowerCase());

// Only browser raster exports. Decode the bounded scanlines, reject metadata,
// extra frames, corrupt chunks and disguised files. No arbitrary file storage.
export function avatar(url) {
  if (url==='') return true;
  if (!text(url,100000) || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/u.test(url)) return false;
  const b=Buffer.from(url.slice(22),'base64');
  if (b.toString('base64')!==url.slice(22) || b.toString('hex',0,8)!=='89504e470d0a1a0a') return false;
  let size=0,stride;
  const parts=[];
  for (let i=8;i+12<=b.length;) {
    const len=b.readUInt32BE(i),end=i+8+len,kind=b.toString('latin1',i+4,i+8);
    if (end+4>b.length || crc32(b.subarray(i+4,end))!==b.readUInt32BE(end)) return false;
    if (i===8) {
      if (kind!=='IHDR' || len!==13) return false;
      const w=b.readUInt32BE(16),h=b.readUInt32BE(20);
      if (!w || w>128 || !h || h>128 || b[24]!==8 || ![2,6].includes(b[25]) || b[26] || b[27] || b[28]) return false;
      stride=1+w*(b[25]===6?4:3);size=stride*h;
    } else if (kind==='IDAT') parts.push(b.subarray(i+8,end));
    else if (kind==='IEND' && !len && end+4===b.length) {
      try {
        const decoded=inflateSync(Buffer.concat(parts),{maxOutputLength:size});
        if (decoded.length!==size) return false;
        for (let j=0;j<size;j+=stride) if (decoded[j]>4) return false;
        return true;
      } catch {return false;}
    } else if (!(kind==='sRGB' && len===1 || kind==='pHYs' && len===9)) return false;
    i=end+4;
  }
  return false;
}

export function townIdentity({db,now,core,observeOnly=false,callLimits=penguinCallLimits,catalogVersion=lifeCatalogVersion,geography,reserved=()=>false,reservations=()=>0,cards=[],cleanup=cleanupLedger(db),turns=turnControl(db,cleanup),entries=[originalModel],onJoin,initialNextAt}) {
  requireThat([lifeCatalogVersion,sceneCatalogVersion,chatCatalogVersion,bionicCatalogVersion,ecologyCatalogVersion,culinaryCatalogVersion,perceptionCatalogVersion].includes(catalogVersion));
  db.exec(`CREATE TABLE IF NOT EXISTS town_people(
    id TEXT PRIMARY KEY REFERENCES people, name TEXT NOT NULL, address TEXT NOT NULL,avatar TEXT NOT NULL,
    trainingSource TEXT, session TEXT UNIQUE NOT NULL,thinking TEXT NOT NULL DEFAULT 'low',
    attempts INTEGER NOT NULL DEFAULT 60,budget INTEGER NOT NULL DEFAULT 1000000,leisure INTEGER NOT NULL DEFAULT 0,
    sharing INTEGER NOT NULL DEFAULT 0,nextAt INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1) STRICT;
    CREATE TABLE IF NOT EXISTS town_sessions(id TEXT PRIMARY KEY,persona TEXT NOT NULL REFERENCES town_people,at INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS town_training(id TEXT PRIMARY KEY,token TEXT NOT NULL,style TEXT NOT NULL,source TEXT NOT NULL,expires INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS town_baselines(
      personaId TEXT PRIMARY KEY REFERENCES town_people(id), schemaVersion INTEGER NOT NULL CHECK(schemaVersion=1),
      lockVersion INTEGER NOT NULL CHECK(lockVersion=1), revisionId TEXT UNIQUE NOT NULL, parentRevision TEXT CHECK(parentRevision IS NULL),
      reason TEXT NOT NULL CHECK(reason='creation'),subject TEXT NOT NULL, authorization TEXT NOT NULL, createdAtMs INTEGER NOT NULL, source TEXT NOT NULL,
      templateDigest TEXT NOT NULL, fields TEXT NOT NULL, trainingDigest TEXT, baselineDigest TEXT NOT NULL) STRICT;
    CREATE TRIGGER IF NOT EXISTS town_lock_profile BEFORE UPDATE OF profile,personaId ON people
      WHEN EXISTS(SELECT 1 FROM town_people WHERE id=OLD.personaId)
      BEGIN SELECT RAISE(ABORT,'LOCKED_PROFILE'); END;
    CREATE TRIGGER IF NOT EXISTS town_lock_baseline BEFORE UPDATE ON town_baselines
      BEGIN SELECT RAISE(ABORT,'LOCKED_BASELINE'); END;
    CREATE TRIGGER IF NOT EXISTS town_keep_baseline BEFORE DELETE ON town_baselines
      BEGIN SELECT RAISE(ABORT,'LOCKED_BASELINE'); END;`);
  // A wake can bring forward one idle slot. Keep its ordinary time for
  // revalidation after a restart, expiry or withdrawal before admission.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('town_people') WHERE name='wakeIdleAt'").get()) {
    db.exec('ALTER TABLE town_people ADD COLUMN wakeIdleAt INTEGER');
  }
  const budgets=townBudget(db,requireThat,(b,all)=>{
    write('UPDATE town_people SET attempts=?,budget=?,leisure=?,version=version+1 WHERE id=?',
      b.limit,Math.round(b.budget*1e6),Math.round(b.leisure*1e6),b.id);
    turns.invalidate(all?'':b.id);
  },observeOnly,callLimits);
  const models=townModels(db,entries,requireThat);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const write=(sql,...args)=>db.prepare(sql).run(...args);
  const person=id=>one('SELECT * FROM town_people WHERE id=?',id);
  const must=id=>{requireThat(validId(id) && person(id),'NOT_AVAILABLE');return person(id);};
  const draftFor=id=>one('SELECT * FROM town_training WHERE id=?',id);
  // town_commands may replay only an active training receipt.
  const training=id=>one('SELECT * FROM town_training WHERE id=? AND expires>?',id,now());
  function expireTraining(t) {
    cleanup('training',t,'SELECT token source,expires priority FROM town_training WHERE expires<=?',[t],
      key=>write('DELETE FROM town_training WHERE token=?',key));
  }
  function deferIdle(id,previous,next,wakeIdleAt=null) {
    requireThat(write('UPDATE town_people SET nextAt=?,wakeIdleAt=? WHERE id=? AND nextAt=?',next,wakeIdleAt,id,previous).changes===1,'STALE_VERSION');
  }
  function pushNextAt(id,floorNextAt) {
    if (!Number.isSafeInteger(floorNextAt)) return;
    write('UPDATE town_people SET nextAt=max(nextAt,?),wakeIdleAt=NULL WHERE id=?',floorNextAt,id);
  }
  function train({id,corpus}) {
    requireThat(validId(id));
    requireThat(!person(id) && !reserved(id),'CONFLICT');
    const artifact=corpus===''?null:trainStyle(corpus,id);
    write('DELETE FROM town_training WHERE id=?',id);
    expireTraining(now());
    if (corpus==='') return {training:'',preview:''};
    requireThat(one('SELECT count(*) n FROM town_training').n<32,'LIMIT');
    const {style,preview,source}=artifact,token=randomUUID();
    write('INSERT INTO town_training VALUES(?,?,?,?,?)',id,token,style,source,now()+3600000);
    return {training:token,preview};
  }
  function session(id) {
    must(id);
    const room=randomUUID();
    write('INSERT INTO town_sessions VALUES(?,?,?)',room,id,Math.floor(now()/1000));
    write('UPDATE town_people SET session=? WHERE id=?',room,id);
    return room;
  }
  const supported=catalogVersion===perceptionCatalogVersion?perceptionTownTools:catalogVersion===culinaryCatalogVersion?culinaryTownTools:[bionicCatalogVersion,ecologyCatalogVersion].includes(catalogVersion)?bionicTownTools:[sceneCatalogVersion,chatCatalogVersion].includes(catalogVersion)?sceneTownTools:tools;
  function save(path,b,authorization=randomUUID()) {
    const {id,name,address}=b;
    requireThat(validId(id) && [name,address].every(v=>text(v,24) && v.trim()===v && !/[\r\n]/.test(v)) && avatar(b.avatar));
    if (path==='create') {
      requireThat(!person(id) && !reserved(id) && one(`SELECT count(*) n FROM town_people WHERE ${residentSQL(db,'id')}`).n+reservations()<16,'CONFLICT');
      requireThat(text(b.profile,800));
      const template=cards.find(t=>digest(t)===b.templateRef);
      requireThat(!Object.hasOwn(b,'templateRef') || !!template,'STALE_VERSION');
      const draft=draftFor(id);
      requireThat(draft ? draft.expires>now() && draft.token===b.training : b.training==='','STALE_VERSION');
      // Check the approved projection before registration. No corpus is required.
      if (draft) requireThat(draft.source===trainingSource(draft.style),'STALE_VERSION');
      const profile=[name,b.profile,draft?.style].filter(Boolean).join('\n');
      core.register({personaId:id,profile,tools:supported,catalogVersion});
      geography.join(id);
      const t0=now();
      const firstNextAt=Number.isSafeInteger(b.initialNextAt)?b.initialNextAt
        :typeof initialNextAt==='function'?initialNextAt(id,t0):t0+1800000;
      write(`INSERT INTO town_people(id,name,address,avatar,trainingSource,session,nextAt) VALUES(?,?,?,?,?,?,?)`,
        id,name,address,b.avatar,draft?.source??null,randomUUID(),firstNextAt);
      // Lock the approved input, not a reference to a mutable installed card.
      const initial={name,profile:b.profile};
      const source=template ? (template.source==='内置'?'bundled':'plugin') : 'owner';
      const fields=Object.fromEntries(Object.entries(initial).map(([key,value])=>[key,{
        source:template?.[key]?.trim()===value ? source : 'owner', digest:digest(value)}]));
      requireThat(write(`INSERT INTO town_baselines VALUES(?,1,1,?,NULL,'creation','owner',?,?,?,?,?,?,?)`,
        id,randomUUID(),authorization,now(),source,digest(template??initial),JSON.stringify(fields),
        draft?.source??null,digest([id,profile])).changes===1,'NEEDS_ATTENTION');
      const thinking=models.initial(id);
      if (thinking) write('UPDATE town_people SET thinking=? WHERE id=?',thinking,id);
      budgets.initial(id);
      session(id);
      onJoin?.(id,now());
      write('DELETE FROM town_training WHERE id=?',id);
    } else {
      must(id);
      write('UPDATE town_people SET name=?,address=?,avatar=? WHERE id=?',name,address,b.avatar,id);
    }
    geography.displayName(id,name);
  }
  function renameIdentity({id,name,address}) {
    must(id);
    requireThat([name,address].every(v=>text(v,24) && v.trim()===v && !/[\r\n]/.test(v) && !containsToolProtocol(v)));
    write('UPDATE town_people SET name=?,address=? WHERE id=?',name,address,id);
    geography.displayName(id,name);
  }
  function configure(b) {
    must(b.id);
    requireThat((dailyValid(b) || (observeOnly && !Object.hasOwn(b,'limit'))) &&
      ['low','high','max'].includes(b.thinking) && typeof b.sharing==='boolean');
    models.validate(b);
    if (observeOnly) write('UPDATE town_people SET thinking=?,sharing=?,version=version+1 WHERE id=?',b.thinking,+b.sharing,b.id);
    else write(`UPDATE town_people SET attempts=?,thinking=?,budget=?,leisure=?,sharing=?,version=version+1 WHERE id=?`,
      b.limit,b.thinking,Math.round(b.budget*1e6),Math.round(b.leisure*1e6),+b.sharing,b.id);
    turns.invalidate(b.id);
  }
  // The residence binding identifies the soul, not this world's display name
  // or local ID. No recipient, draft, tool grant or budget belongs here.
  function preferences(p) {
    requireThat([0,1].includes(p.sharing),'NEEDS_ATTENTION');
    return {...models.preferences(p.id),thinking:p.thinking,sharing:p.sharing===1};
  }
  function view(p,ms) {
    const settings=preferences(p),usage=budgets.usage(p,ms,settings);
    const {id,name,address,avatar,session,budget,leisure,attempts:limit}=p;
    const sessions=db.prepare('SELECT id,at FROM town_sessions WHERE persona=? ORDER BY rowid DESC LIMIT 100').all(id);
    // No creation evidence in a legacy archive. Never infer it from current settings.
    const baseline=one('SELECT source,lockVersion FROM town_baselines WHERE personaId=?',id)??{source:'unknown',lockVersion:null};
    if (!observeOnly) Object.assign(settings,budgets.fields(p),{budget:budget/1e6,leisure:leisure/1e6,limit});
    return {id,name,address,avatar,session,sessions,baseline,styleRef:p.trainingSource?.split(':')[1]?.slice(0,12),settings,usage};
  }
  function soulSnapshot(id) {
    const p=must(id),{name,address,avatar,trainingSource}=p;
    const {thinking,sharing,...modelIds}=preferences(p);
    const actor=one('SELECT profile,enabled,tools,toolCatalogVersion,toolCatalogDigest FROM people WHERE personaId=?',id);
    const baseline=one(`SELECT revisionId,authorization,createdAtMs,source,templateDigest,fields,trainingDigest,baselineDigest
      FROM town_baselines WHERE personaId=?`,id)??null;
    return {name,address,avatar,trainingSource,thinking,sharing,actor,baseline,models:modelIds};
  }
  function stageSoul({personaId:id,returning},data) {
    requireThat(validId(id) && db.isTransaction && !!person(id)===returning,'CONFLICT');
    const {name,address,avatar,trainingSource,thinking,actor,baseline:b}=data;
    // Older v1 packets omit sharing. Keep it off until both receipts agree.
    const {sharing=false}=data;
    requireThat(typeof sharing==='boolean','NEEDS_ATTENTION');
    core.stageIdentity(id,actor,supported,returning);
    const t=now(),next=initialNextAt(id,t);
    if (!returning) {
      write(`INSERT INTO town_people(id,name,address,avatar,trainingSource,session,nextAt,thinking,sharing)
        VALUES(?,?,?,?,?,?,?,?,?)`,id,name,address,avatar,trainingSource,randomUUID(),next,thinking,+sharing);
      if (b) write(`INSERT INTO town_baselines VALUES(?,1,1,?,NULL,'creation','owner',?,?,?,?,?,?,?)`,
        id,b.revisionId,b.authorization,b.createdAtMs,b.source,b.templateDigest,b.fields,b.trainingDigest,b.baselineDigest);
      budgets.initial(id);session(id);onJoin(id,t);
    } else {
      requireThat((one('SELECT revisionId FROM town_baselines WHERE personaId=?',id)?.revisionId??null)===(b?.revisionId??null),'NEEDS_ATTENTION');
      write(`UPDATE town_people SET name=?,address=?,avatar=?,thinking=?,sharing=?,nextAt=?,wakeIdleAt=NULL,version=version+1 WHERE id=?`,
        name,address,avatar,thinking,+sharing,next,id);
    }
    models.inherit(id,data.models);
  }
  // An older coordinator may already have staged the destination with its
  // former local switch, or even cleared the sealed packet before DONE.
  function confirmPreferences(id,frozen,legacy) {
    const current=preferences(must(id));
    requireThat(db.isTransaction && current.chatModel===frozen.chatModel && current.lifeModel===frozen.lifeModel &&
      current.thinking===frozen.thinking,'NEEDS_ATTENTION');
    if (current.sharing!==frozen.sharing) {
      requireThat(legacy,'NEEDS_ATTENTION');
      write('UPDATE town_people SET sharing=? WHERE id=?',+frozen.sharing,id);
    }
  }
  return {soulSnapshot,stageSoul,preferences,confirmPreferences,expireTraining,deferIdle,pushNextAt,models,person,must,train,training,session,save,renameIdentity,configure,budgets,admit:budgets.admit,view};
}

// This projection is written only by identity. STAGED rows are resumable if
// the host stops between committing a birth and registering its residence.
export function townPresence(db,residence,{legacy=false}={}) {
  db.exec(`CREATE TABLE IF NOT EXISTS town_presence(
    personaId TEXT PRIMARY KEY REFERENCES town_people(id),soulId TEXT UNIQUE NOT NULL,
    generation INTEGER NOT NULL,state TEXT NOT NULL,transferId TEXT) STRICT;
    CREATE TABLE IF NOT EXISTS town_pause(singleton INTEGER PRIMARY KEY CHECK(singleton=1),at INTEGER NOT NULL) STRICT;`);
  bindResidents(db,residence.current);
  function stage(id,soulId=randomUUID()) {
    db.prepare("INSERT INTO town_presence VALUES(?,?,1,'STAGED',NULL)").run(id,soulId);
  }
  for (const {id} of db.prepare('SELECT id FROM town_people WHERE id NOT IN (SELECT personaId FROM town_presence)').all()) {
    requireThat(legacy,'NEEDS_ATTENTION');
    stage(id,`legacy:${id}`);
  }
  function sync() {
    for (const row of db.prepare('SELECT * FROM town_presence').all()) {
      if (row.state==='AWAY' || row.transferId || residence.transferring?.(row)) {
        requireThat(residence.historical?.(row),'NEEDS_ATTENTION');continue;
      }
      requireThat(['STAGED','PRESENT'].includes(row.state) && residence.claim(row,residence.soulAccess?.personal && db.prepare(`SELECT t.name,t.address,p.permissionVersion FROM town_people t JOIN people p ON p.personaId=t.id WHERE t.id=?`).get(row.personaId)),'NEEDS_ATTENTION');
      if (row.state==='STAGED') db.prepare("UPDATE town_presence SET state='PRESENT' WHERE personaId=?").run(row.personaId);
    }
  }
  function depart({personaId,soulId,generation,transferId}) {
    requireThat(db.prepare(`UPDATE town_presence SET state='AWAY',transferId=? WHERE personaId=? AND soulId=?
      AND generation=? AND state='PRESENT'`).run(transferId,personaId,soulId,generation-1).changes===1,'STALE_VERSION');
  }
  function receive({personaId,soulId,generation,transferId,returning}) {
    if (returning) requireThat(db.prepare(`UPDATE town_presence SET state='STAGED',generation=?,transferId=?
      WHERE personaId=? AND soulId=? AND state='AWAY' AND generation<?`).run(generation,transferId,personaId,soulId,generation).changes===1,'CONFLICT');
    else db.prepare("INSERT INTO town_presence VALUES(?,?,?,'STAGED',?)").run(personaId,soulId,generation,transferId);
  }
  function arrive({personaId,soulId,generation,transferId}) {
    requireThat(residence.current({personaId,soulId,generation,transferId}) && db.prepare(`UPDATE town_presence SET state='PRESENT',transferId=NULL
      WHERE personaId=? AND soulId=? AND generation=? AND state='STAGED' AND transferId=?`).run(personaId,soulId,generation,transferId).changes===1,'STALE_VERSION');
  }
  const present=id=>isResident(db,id);
  function pause(at) {
    if (at!==null) db.prepare('INSERT OR IGNORE INTO town_pause VALUES(1,?)').run(at);
    else {
      const prior=db.prepare('SELECT at FROM town_pause').get();
      if (!prior) return;
      const resumed=residence.resumedAt();
      db.prepare(`UPDATE town_people SET nextAt=?+max(0,nextAt-?),
        wakeIdleAt=?+max(0,wakeIdleAt-?)`).run(resumed,prior.at,resumed,prior.at);
      db.exec('DELETE FROM town_pause');
    }
  }
  return {stage,sync,present,pause,depart,receive,arrive};
}
