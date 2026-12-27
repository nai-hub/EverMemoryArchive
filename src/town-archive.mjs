// Operator-only. No HTTP, credential directory walk, model, gateway or scheduler.
import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmdirSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {basename,join,dirname,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {hasProtection,migrationGenesis,openProtection} from './memory-protection.mjs';
import {reviewMaintenance} from './delivery.mjs';
import {checkLedger} from './gate.mjs';
import {digest} from './runtime.mjs';
import {backupExistingStore,backupPinnedStore,openStore} from './store.mjs';
import {acquireWriter,archiveLayout,databaseExists,exists,privateDir,privateFile} from './town-maintenance.mjs';

const magic=Buffer.from('EMA-TOWN-1\n');
const limit=256*1024*1024;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(ok,code='INVALID_ARCHIVE')=>{if (!ok) throw Error(code);};
const write=(path,bytes)=>writeFileSync(path,bytes,{flag:'wx',mode:0o600,flush:true});
const read=(path,max=limit)=>{check(privateFile(path).size<=max,'ARCHIVE_LIMIT');return readFileSync(path);};
function key(folder,create=false) {
  const path=join(folder,'recovery.key');
  if (create && !exists(path)) check(!readdirSync(join(folder,'backups')).some(f=>f.endsWith('.ema')),'MISSING_RECOVERY_KEY');
  if (create && !exists(path)) {
    try {write(path,randomBytes(32));} catch(e) {if(e.code!=='EEXIST') throw e;}
  }
  const value=read(path,32);
  check(value.length===32,'BAD_KEY');
  const fingerprint=join(folder,'recovery.sha256');
  if (create && !exists(fingerprint)) {
    check(!readdirSync(join(folder,'backups')).some(f=>f.endsWith('.ema')),'MISSING_KEY_FINGERPRINT');
    try {write(fingerprint,sha(value));} catch(e) {if(e.code!=='EEXIST') throw e;}
  }
  check(read(fingerprint,64).toString()===sha(value),'KEY_CHANGED');
  return value;
}
function inventory(db) {
  const get=sql=>db.prepare(sql).get();
  check(get('PRAGMA integrity_check').integrity_check==='ok' && !get('PRAGMA foreign_key_check'));
  check(get('SELECT 1 FROM world_seed WHERE singleton=1 AND length(ref_key)=32') && get('SELECT 1 FROM world_places') &&
    get('SELECT 1 FROM gate_control WHERE singleton=1') && get('SELECT 1 FROM town_revision WHERE singleton=1') &&
    get('SELECT 1 FROM world_clock WHERE singleton=1'),'MISSING_WORLD');
  check(!get(`SELECT 1 FROM people p LEFT JOIN town_people t ON t.id=p.personaId LEFT JOIN town_sessions s ON s.id=t.session
    LEFT JOIN world_actors w ON w.id=p.personaId WHERE s.persona IS NOT p.personaId OR w.id IS NULL`));
  check(!get(`SELECT 1 FROM facts f LEFT JOIN fact_scope s USING(eventId) WHERE s.eventId IS NULL`));
  const entityTable=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_entities'").get()?'world_entities':'world_items';
  const counts={};
  for (const table of ['town_people','town_messages','town_moments','world_places',entityTable,'appointments',
    'experiences','facts','gate_attempt','town_channel_outbox']) counts[table]=get(`SELECT count(*) n FROM ${table}`).n;
  return {counts,events:get('SELECT coalesce(max(seq),0) n FROM facts').n,
    version:get('SELECT version FROM town_revision').version,tick:get('SELECT tick FROM world_clock').tick,
    schema:sha(JSON.stringify(db.prepare(`SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name`).all()))};
}
function inspect(file,scope) {
  const store=openStore({file,projectId:scope.projectId,worldInstanceId:scope.worldInstanceId});
  try {
    const {db}=store;
    check(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='ema_recovery'").get(),'ISOLATED_COPY');
    return {databaseId:store.databaseId,...inventory(db)};
  } finally {store.close();}
}
function seal(header,body,secret) {
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret,iv);
  cipher.setAAD(magic);
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(header)+'\n'),cipher.update(body),cipher.final()]);
  return Buffer.concat([magic,iv,cipher.getAuthTag(),encrypted]);
}
function unseal(bytes,secret) {
  const start=magic.length;
  check(bytes.subarray(0,start).equals(magic));
  const cipher=createDecipheriv('aes-256-gcm',secret,bytes.subarray(start,start+12));
  cipher.setAAD(magic);
  cipher.setAuthTag(bytes.subarray(start+12,start+28));
  let plain;
  try {plain=Buffer.concat([cipher.update(bytes.subarray(start+28)),cipher.final()]);}
  catch {throw Error('AUTHENTICATION_FAILED');}
  const end=plain.indexOf(10);
  check(end>0 && end<=8192);
  const header=JSON.parse(plain.toString('utf8',0,end)),body=plain.subarray(end+1);
  check(header.format===1 && header.layout===1 && header.compatible==='0.4.0' && header.generation===1 &&
    header.retentionPolicyVersion===1 && header.deletions===0 && header.objects.length===0 && header.sha256===sha(body));
  return {header,body};
}

const maintenance={passage:true,dispatch:'blocked'};
function checkMode(header,passage) {
  check(passage ? header.passage===true && header.dispatch==='blocked' :
    !Object.hasOwn(header,'passage') && !Object.hasOwn(header,'dispatch'),'ARCHIVE_MODE_MISMATCH');
}
function prepareTown({folder,projectId,worldInstanceId,passage=false},copy,path,batchId) {
  const details=inspect(copy,{projectId,worldInstanceId}),body=read(copy,limit-8192);
  const header={format:1,layout:1,migrationHead:'town-1',generation:1,compatible:'0.4.0',batchId,...(passage && maintenance),
    retentionPolicyVersion:1,deletions:0,objects:[],created:Date.now(),projectId,worldInstanceId,details,sha256:sha(body)};
  // Batches rehearse all members together before publishing the manifest.
  if (!batchId) quarantine(copy,header,header.sha256);
  const secret=key(folder,true),sealed=seal(header,body,secret);
  write(path,sealed);
  unseal(read(path),secret);
  return {name:randomUUID()+'.ema',sha256:sha(sealed),counts:details.counts,created:header.created};
}

export async function protectTown({folder,projectId,worldInstanceId,passage=false}) {
  check(passage===false,'MISSING_REGISTRY');
  privateDir(folder);
  const file=join(folder,'town.sqlite');
  check(databaseExists(file),'MISSING_DATABASE');
  const dir=join(folder,'backups');privateDir(dir,true);
  const temp=mkdtempSync(join(dir,'.snapshot-'));
  try {
    const copy=join(temp,'town.sqlite'),path=join(temp,'archive');
    await backupExistingStore({file,projectId,worldInstanceId},copy);
    const result=prepareTown({folder,projectId,worldInstanceId},copy,path);
    linkSync(path,join(dir,result.name));unlinkSync(path);
    return result;
  } finally {rmSync(temp,{recursive:true,force:true});}
}

// A restoration never replaces a live file. A distinct recovery generation
// marks the copy, preserves the source ledger, and prevents any live dispatch.
function quarantine(file,scope,source,{registry=false,standalone=false}={}) {
  const store=openStore({file,projectId:scope.projectId,worldInstanceId:scope.worldInstanceId});
  try {
    store.tx(db=>{
      db.exec('CREATE TABLE ema_recovery(generation INTEGER PRIMARY KEY,source TEXT NOT NULL) STRICT');
      // No evidence of a non-send can be inferred from a historical reserve.
      const freeze=` SET state=CASE WHEN state='metered' THEN 'settled' ELSE 'unknown' END
        WHERE state IN ('reserved','possible','metered')`;
      if (registry) db.exec('UPDATE universe_attempts'+freeze);
      if (!registry || db.prepare("SELECT 1 FROM sqlite_schema WHERE name='gate_attempt'").get())
        db.exec('UPDATE gate_attempt'+freeze);
      if (standalone && db.prepare("SELECT 1 FROM sqlite_schema WHERE name='town_presence'").get())
        db.exec("UPDATE town_presence SET state='AWAY' WHERE state='PRESENT'");
      if (!registry) db.exec(`UPDATE turns SET state='STALE_VERSION',revision=revision+1 WHERE state IN ('running','queued');
        UPDATE town_inputs SET status='STALE_VERSION' WHERE status='pending';
        UPDATE town_channel_outbox SET due=NULL,status=CASE WHEN claimed=1 THEN 'DELIVERY_UNKNOWN' ELSE 'REJECTED' END
          WHERE due IS NOT NULL;
        UPDATE town_channel_links SET status='EXPIRED',audience=NULL,action=NULL,untilMs=NULL,controlActor=NULL,
          cursor=NULL,bindingVersion=bindingVersion+1 WHERE status<>'DISCONNECTED';
        UPDATE town_commands SET result='{}' WHERE kind='train';
        DELETE FROM town_training;`);
      db.prepare('INSERT INTO ema_recovery VALUES(2,?)').run(source);
      // Layout 1 pins generation 1. Replace only the isolated copy's singleton
      // so even old engines that know nothing about ema_recovery refuse it.
      db.exec(`CREATE TABLE restored_store(singleton INTEGER PRIMARY KEY CHECK(singleton=1),database_id TEXT NOT NULL,
        project_id TEXT NOT NULL,world_instance_id TEXT NOT NULL,recovery_generation INTEGER NOT NULL CHECK(recovery_generation=2),
        host_ms INTEGER NOT NULL) STRICT;
        INSERT INTO restored_store SELECT singleton,database_id,project_id,world_instance_id,2,host_ms FROM ema_store;
        DROP TABLE ema_store;
        ALTER TABLE restored_store RENAME TO ema_store;`);
    });
    store.db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE');
  } finally {store.close();}
  const reader=new DatabaseSync(file,{readOnly:true});
  try {
    reader.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    check(reader.prepare('SELECT 1 FROM ema_store WHERE recovery_generation=2 AND database_id=?').get(registry?scope.databaseId:scope.details.databaseId));
    if (registry) inventoryRegistry(reader,scope.passage===true);
    else check(JSON.stringify(inventory(reader).counts)===JSON.stringify(scope.details.counts));
  } finally {reader.close();}
}
function safeTarget(folder,target) {
  check(typeof target==='string' && target===resolve(target) && target!==folder &&
    !target.split('/').some(n=>['.ema_dev','.penguin','worlds','backups','universe-backups'].includes(n)) &&
    (!target.startsWith(folder+'/') || (dirname(target)===folder && /^[a-zA-Z0-9_-]+$/.test(basename(target)))),'UNSAFE_TARGET');
  privateDir(dirname(target));
}

function unpackTown({folder,projectId,worldInstanceId,name},file,path,passage=false) {
  privateDir(folder);privateDir(join(folder,'backups'));
  check(typeof name==='string' && /^[a-f0-9-]{36}\.ema$/.test(name));
  const bytes=read(path??join(folder,'backups',name)),source=sha(bytes);
  const {header,body}=unseal(bytes,key(folder));
  checkMode(header,passage);
  check(header.projectId===projectId && header.worldInstanceId===worldInstanceId,'SCOPE_MISMATCH');
  write(file,body);
  check(JSON.stringify(inspect(file,header))===JSON.stringify(header.details),'INVALID_SNAPSHOT');
  return {header,source};
}

export function recoverTown({folder,projectId,worldInstanceId,name,target,apply=false}) {
  privateDir(folder);
  check(typeof apply==='boolean');
  const temp=mkdtempSync(join(folder,'.verify-'));
  try {
    const file=join(temp,'copy.sqlite');
    const {header,source}=unpackTown({folder,projectId,worldInstanceId,name},file);
    quarantine(file,header,source,{standalone:true});
    const result={name,sha256:source,created:header.created,counts:header.details.counts,version:header.details.version};
    if (!target) {check(!apply);return {...result,status:'verified'};}
    safeTarget(folder,target);
    const dest=join(target,'town.sqlite');
    if (exists(target)) {
      privateDir(target);
      const entries=readdirSync(target);
      if (entries.length) {
        check(entries.length===1 && entries[0]==='town.sqlite','TARGET_NOT_EMPTY');
        privateFile(dest);
        // Derive expected bytes again from the authenticated source. Never
        // trust a target's own marker or open an unverified SQLite database.
        check(sha(read(file))===sha(read(dest)),'TARGET_NOT_EMPTY');
        return {...result,status:'already-restored'};
      }
    }
    if (!apply) return {...result,status:'ready'};
    privateDir(target,true);
    check(readdirSync(target).length===0,'TARGET_NOT_EMPTY');
    linkSync(file,dest);unlinkSync(file);
    return {...result,status:'restored-isolated',generation:2};
  } finally {rmSync(temp,{recursive:true,force:true});}
}

// The registry is a separate store. Its encrypted manifest is the commit point
// for the batch, including installations which have never had a root town.
const registryId='ema-universe-v1',legacy='seaside-town-1';
const uuid=id=>typeof id==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function worldFolder(folder,id) {
  if (id===legacy) return folder;
  check(uuid(id),'INVALID_WORLD');
  privateDir(join(folder,'worlds'));
  const dir=join(folder,'worlds',id);privateDir(dir);return dir;
}
function reader(file,fn) {
  check(databaseExists(file),'MISSING_DATABASE');
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    return fn(db);
  } finally {db.close();}
}
const hasTable=(db,name)=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const transferCommands=`SELECT requestId,commandDigest,json_extract(result,'$.transferId') AS transferId
  FROM universe_commands WHERE json_type(result,'$.transferId') IS NOT NULL ORDER BY requestId`;
const isDigest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const checkTransfer=ok=>check(ok,'INCOMPLETE_TRANSFER');

// Only the coordinator may finish a pending passage. Reconstruct the chain in
// residence order, not by comparing ticks or assuming that local IDs travel.
function transferHistory(db,rows,passage) {
  let pending;
  const worlds=new Map(rows.map(w=>[w.worldInstanceId,[]])),paths=new Map(),commands=new Map();
  for (const c of db.prepare(transferCommands).iterate()) {
    checkTransfer(uuid(c.transferId) && uuid(c.requestId) && isDigest(c.commandDigest));
    if (!commands.has(c.transferId)) commands.set(c.transferId,new Map());
    commands.get(c.transferId).set(c.requestId,c.commandDigest);
  }
  if (hasTable(db,'soul_transfers')) {
    const transfers=db.prepare(`SELECT t.*,s.birthWorldId,a.personaId AS source,b.personaId AS target
      FROM soul_transfers t JOIN soul_registry s USING(soulId)
      LEFT JOIN soul_world_bindings a ON a.soulId=t.soulId AND a.worldInstanceId=t.fromWorld
      LEFT JOIN soul_world_bindings b ON b.soulId=t.soulId AND b.worldInstanceId=t.toWorld
      ORDER BY t.soulId,t.generation`);
    for (const r of transfers.iterate()) {
      const requests=commands.get(r.transferId);
      // PREPARED -> ... -> DONE takes six steps; each scoped resume
      // increments the version once and has its own I11 request receipt.
      checkTransfer(requests && requests.get(r.requestId)===r.commandDigest && r.source===r.sourceId &&
        r.target===r.targetId && r.fromWorld!==r.toWorld && uuid(r.preparation) &&
        r.sourceTick!==null && r.sourceTick>=0 && r.seq>0);
      if (r.stage==='DONE') {
        checkTransfer(r.issue===null && r.version===6+requests.size && uuid(r.targetReceipt) &&
          r.preparation!==r.targetReceipt && isDigest(r.summary));
      } else {
        checkTransfer(passage && !pending && r.stage==='DEPARTED' && r.issue==='PENDING_DELIVERY' &&
          r.isReturn===0 && r.targetReceipt===null && r.summary===null && r.version===2+requests.size &&
          Number.isInteger(r.autoAttempts) && r.autoAttempts>=0 && r.autoAttempts<=3);
        pending=r;
      }
      commands.delete(r.transferId);
      const path=paths.get(r.soulId)??{world:r.birthWorldId,generation:1,visited:new Set([r.birthWorldId])};
      checkTransfer(!path.pending && r.fromWorld===path.world && r.generation===path.generation+1 && r.isReturn===Number(path.visited.has(r.toWorld)));
      // A reserved binding counts in the chain, but has no local arrival.
      if (r===pending) path.pending=r;
      else {
        path.world=r.toWorld;
        worlds.get(r.toWorld).push(r);
      }
      path.generation=r.generation;path.visited.add(r.toWorld);paths.set(r.soulId,path);
      worlds.get(r.fromWorld).push(r);
    }
  }
  checkTransfer(!commands.size && !!pending===passage);
  for (const r of db.prepare(`SELECT r.*,s.birthWorldId,count(*) AS bindings FROM soul_residency r
    JOIN soul_registry s USING(soulId) JOIN soul_world_bindings b USING(soulId) GROUP BY r.soulId`).iterate()) {
    const path=paths.get(r.soulId);
    check(path?.pending ? r.state==='IN_TRANSIT' && r.transferId===path.pending.transferId :
      r.state==='RESIDENT' && r.transferId===null,'INCOMPLETE_RESIDENCE');
    if (path) checkTransfer(path.generation===r.generation && path.world===r.worldInstanceId && path.visited.size===r.bindings);
    // Pre-passage archives may contain historical null-receipt AWAY bindings.
    else check(r.generation===1 ? r.bindings===1 && r.worldInstanceId===r.birthWorldId :
      r.bindings>1 && r.bindings<=r.generation,'INCOMPLETE_RESIDENCE');
  }
  return {worlds,pending};
}

// Each completed I11 has one local receipt, one finalized crossing and one
// scoped I08 fact on each side. Never read or export the private handoff body.
function checkPassages(db,id,transfers,actual,arrival) {
  for (const table of ['town_passages','world_crossings']) {
    const count=hasTable(db,table)?db.prepare(`SELECT count(*) n FROM ${table}`).get().n:0;
    checkTransfer(count===transfers.length);
  }
  checkTransfer(db.prepare("SELECT count(*) n FROM facts WHERE kind IN ('resident.departed','resident.arrived')").get().n===transfers.length);
  const hash=createHash('sha256').update(JSON.stringify(actual)),last=new Map();
  if (transfers.length) {
    const evidence=db.prepare(`SELECT p.proof,p.personaId,p.stage,p.tick,p.receipt,p.eventId,p.rootEventId,p.kind,p.cutoff,
        p.privateState IS NULL AS cleared,
        CASE WHEN p.privateState IS NOT NULL THEN
          json_type(p.privateState,'$.identity') IS NOT NULL AND json_type(p.privateState,'$.body') IS NOT NULL
          AND (json_type(p.privateState,'$.notes') IS NOT NULL OR (json_type(p.privateState,'$.memoryHead.watermark')='integer' AND json_type(p.privateState,'$.memoryHead.epoch')='integer')) END AS snapshot,p.summary,x.direction,x.soulId,x.binding,x.receiptId,x.placeId,x.actorRevision
      FROM town_passages p JOIN world_crossings x ON x.transferId=p.transferId AND x.personaId=p.personaId AND x.at=p.tick AND x.final=1
      JOIN world_actors a ON a.id=x.personaId AND x.actorRevision<=a.revision
      JOIN world_clock w ON p.tick BETWEEN 0 AND w.tick
      JOIN facts f ON f.seq=p.cutoff AND f.eventId=p.eventId AND f.kind=p.kind AND f.receiptId=p.receipt
        AND f.occurredAt=p.tick AND f.rootEventId=p.rootEventId AND f.turnId='' AND f.schemaVersion=1
        AND f.streamId=p.eventId AND f.streamSeq=1
      JOIN fact_scope s ON s.eventId=f.eventId AND s.sessionId='' AND s.bindingVersion=0
      WHERE p.transferId=?`);
    for (const r of transfers) {
      const p=evidence.get(r.transferId),depart=r.fromWorld===id,kind=depart?'resident.departed':'resident.arrived';
      const prior=last.get(r.soulId);
      const pending=r.stage==='DEPARTED';
      checkTransfer(p && (pending ? depart && p.snapshot : p.cleared) && p.summary===r.summary && p.soulId===r.soulId && uuid(p.eventId) && uuid(p.receiptId) &&
        p.kind===kind && p.rootEventId===digest(['I11',r.commandDigest,r.transferId,kind]) &&
        p.proof===digest([r.transferId,r.soulId,r.fromWorld,r.toWorld,r.generation,r.sourceId,r.targetId]) &&
        p.binding===digest([r.fromWorld,r.toWorld,r.generation,r.sourceTick]) &&
        p.cutoff>(prior?.cutoff??0) && p.actorRevision>(prior?.actorRevision??0) &&
        (depart ? p.direction==='depart' && p.stage==='DEPARTED' && p.personaId===r.sourceId &&
          p.receipt===r.preparation && p.tick===r.sourceTick && p.cutoff===r.seq :
          p.direction==='arrive' && p.stage==='ARRIVED' && p.personaId===r.targetId && p.receipt===r.targetReceipt && p.placeId===r.placeId));
      if (!depart && arrival) check(arrival.get(r.soulId,r.generation)?.startTick===p.tick,'INVALID_MEMORY_INSTALL');
      if (pending) {
        const review=reviewMaintenance(db,id,r.sourceId,r.seq,r.transferId);
        checkTransfer(Number.isSafeInteger(review?.count) && review.count>0);
      }
      last.set(r.soulId,{cutoff:p.cutoff,actorRevision:p.actorRevision,departure:depart?r:null});
      hash.update(JSON.stringify(p)+'\n');
    }
  }
  return {last,watermark:hash.digest('hex')};
}

function inventoryRegistry(db,passage=false) {
  const one=sql=>db.prepare(sql).get();
  check(one('PRAGMA integrity_check').integrity_check==='ok' && !one('PRAGMA foreign_key_check'));
  const rows=db.prepare(`SELECT worldInstanceId,databaseId,packId,packVersion,lifecycle,runGeneration
    FROM world_registry ORDER BY worldInstanceId`).all();
  check(rows.every(r=>r.lifecycle==='READY' && r.databaseId && r.runGeneration>0 &&
    (r.worldInstanceId===legacy || uuid(r.worldInstanceId))),'INCOMPLETE_WORLD');
  check(!one(`SELECT 1 FROM soul_registry s LEFT JOIN soul_residency r USING(soulId)
    LEFT JOIN soul_world_bindings b USING(soulId,worldInstanceId)
    WHERE r.soulId IS NULL OR r.generation<1 OR b.personaId IS NULL
      OR (r.state IS NOT 'RESIDENT' OR r.transferId IS NOT NULL) AND
        NOT (${passage?1:0} AND r.state IS 'IN_TRANSIT' AND r.transferId IS NOT NULL)
      OR NOT EXISTS(SELECT 1 FROM soul_world_bindings WHERE soulId=s.soulId AND worldInstanceId=s.birthWorldId)`),
    'INCOMPLETE_RESIDENCE');
  const budget=one('SELECT * FROM app_budget WHERE singleton=1');
  check(budget && budget.revision>=0 && budget.imported===Number(rows.some(r=>r.worldInstanceId===legacy)) &&
    [0,1].includes(budget.review),'INCOMPLETE_BUDGET');
  check(!one(`SELECT 1 FROM universe_attempts a LEFT JOIN world_registry w USING(worldInstanceId)
    WHERE (a.worldInstanceId IS NOT NULL AND w.databaseId IS NULL) OR a.bucket<0 OR a.worst<0
      OR a.budgetRevision<0 OR a.budgetRevision>(SELECT revision FROM app_budget WHERE singleton=1)
      OR a.state NOT IN ('reserved','possible','unknown','metered','settled','released')
      OR (a.state IN ('settled','metered')) != (a.actual IS NOT NULL) OR a.actual<0`),'INCOMPLETE_LEDGER');
  checkLedger(db,db,null);
  return {rows,history:transferHistory(db,rows,passage)};
}
function checkProjection(db,registry,row,history) {
  const {worldInstanceId:id,databaseId,packId,packVersion}=row;
  const project=registry.prepare('SELECT project_id FROM ema_store').get().project_id;
  check(db.prepare(`SELECT 1 FROM ema_store WHERE singleton=1 AND database_id=? AND project_id=? AND
    world_instance_id=? AND recovery_generation=1`).get(databaseId,project,id),'SCOPE_MISMATCH');
  check(db.prepare('SELECT 1 FROM world_pack_manifests WHERE worldInstanceId=? AND packId=? AND packVersion=?')
    .get(id,packId,packVersion),'WORLD_PACK_CONFLICT');
  const expected=registry.prepare(`SELECT b.personaId,b.soulId,r.generation,r.worldInstanceId FROM soul_world_bindings b
    JOIN soul_residency r USING(soulId) WHERE b.worldInstanceId=? ORDER BY b.personaId`).all(id);
  const actual=db.prepare(`SELECT t.id,p.* FROM town_people t LEFT JOIN town_presence p ON p.personaId=t.id ORDER BY t.id`).all();
  const {pending,worlds}=history;
  if (pending?.toWorld===id) {
    const reservation=expected.findIndex(b=>b.soulId===pending.soulId && b.personaId===pending.targetId);
    checkTransfer(reservation>=0 && !db.prepare(`SELECT 1 FROM people WHERE personaId=?
      UNION ALL SELECT 1 FROM world_actors WHERE id=?`).get(pending.targetId,pending.targetId));
    expected.splice(reservation,1);
  }
  const complete=hasTable(registry,'memory_install') && registry.prepare(
    "SELECT 1 FROM memory_install WHERE status IN ('VERIFIED','ACTIVE')").get();
  const arrival=complete && registry.prepare('SELECT startTick FROM life_segments WHERE soulId=? AND generation=?');
  const {last,watermark}=checkPassages(db,id,worlds.get(id),actual,arrival);
  check(actual.length===expected.length && actual.length===db.prepare('SELECT count(*) n FROM town_presence').get().n &&
    actual.every((a,i)=>{
      const b=expected[i],departure=last.get(b.soulId)?.departure;
      if (a.id!==b.personaId || a.soulId!==b.soulId || !(a.generation>=1)) return false;
      if (pending?.fromWorld===id && pending.soulId===b.soulId)
        return departure===pending && a.state==='AWAY' && a.generation===b.generation-1 && a.transferId===pending.transferId;
      if (b.worldInstanceId===id) return a.state==='PRESENT' && a.generation===b.generation && a.transferId===null;
      return a.state==='AWAY' && a.generation<b.generation && (departure ?
        a.transferId===departure.transferId && a.generation===departure.generation-1 : a.transferId===null);
    }),'INCOMPLETE_RESIDENCE');
  checkLedger(db,registry,id);
  // A pre-withdrawal backup is not a current grant, even when neither
  // residence nor the model ledger changed (operator revocation).
  if (!hasTable(db,'town_choices')) return watermark;
  const hash=createHash('sha256').update(watermark);
  for (const decision of db.prepare('SELECT * FROM town_choices ORDER BY soulId,generation,version').iterate())
    hash.update(JSON.stringify(decision)+'\n');
  return hash.digest('hex');
}
function checkWorldLayout(folder,rows) {
  const hasRoot=rows.some(r=>r.worldInstanceId===legacy);
  const dir=join(folder,'worlds'),hasWorlds=exists(dir);
  if (hasWorlds) privateDir(dir);
  const ids=rows.map(r=>r.worldInstanceId).filter(id=>id!==legacy);
  check(same(ids,hasWorlds?readdirSync(dir).sort():[]),'INCOMPLETE_WORLD');
  if (!hasRoot) {
    check(!databaseExists(join(folder,'town.sqlite')),'INCOMPLETE_WORLD');
    check(!['backups','recovery.key','recovery.sha256'].some(name=>exists(join(folder,name))),'ORPHAN_DATABASE');
  }
}

// Run only on installation admission and archive snapshots, never on world ticks.
// Residence advances at revoke/assign, but the open life segment changes only
// in the transaction that commits DONE. A pending passage still owns its source.
function checkMemoryGraph(db) {
  const reject=sql=>check(!db.prepare(sql).get(),'INVALID_MEMORY_INSTALL');
  reject('PRAGMA foreign_key_check');
  reject(`SELECT 1 FROM soul_registry s LEFT JOIN memory_heads h USING(soulId)
    LEFT JOIN soul_residency r USING(soulId)
    LEFT JOIN soul_transfers t ON t.transferId=r.transferId AND t.soulId=r.soulId
    LEFT JOIN life_segments l ON l.soulId=s.soulId AND l.generation=r.generation-(r.transferId IS NOT NULL)
    WHERE h.soulId IS NULL OR r.soulId IS NULL OR h.epoch<1 OR h.tombstone<0 OR h.elapsed<0
      OR l.soulId IS NULL OR l.endTick IS NOT NULL OR h.elapsed<>l.elapsed
      OR (r.transferId IS NULL AND (r.state<>'RESIDENT' OR l.worldInstanceId<>r.worldInstanceId))
      OR (r.transferId IS NOT NULL AND (t.transferId IS NULL OR t.generation<>r.generation
        OR t.fromWorld<>l.worldInstanceId OR t.sourceId<>l.personaId OR NOT (
          (t.stage IN ('IN_TRANSIT','DEPARTED','STAGED') AND r.state='IN_TRANSIT' AND r.worldInstanceId=t.fromWorld)
          OR (t.stage IN ('ASSIGNED','ARRIVED') AND r.state='RESIDENT' AND r.worldInstanceId=t.toWorld))))`);
  reject(`SELECT 1 FROM life_segments l JOIN soul_registry s USING(soulId) JOIN soul_residency r USING(soulId)
    LEFT JOIN soul_world_bindings b ON b.soulId=l.soulId AND b.worldInstanceId=l.worldInstanceId
    LEFT JOIN life_segments p ON p.soulId=l.soulId AND p.generation=l.generation-1
    WHERE b.personaId IS NOT l.personaId OR l.generation<1 OR l.generation>r.generation-(r.transferId IS NOT NULL)
      OR l.startTick<0 OR l.endTick<coalesce(l.startTick,0) OR l.cutoff<0 OR (l.endTick IS NULL)<>(l.cutoff IS NULL)
      OR (l.generation=1 AND (l.worldInstanceId<>s.birthWorldId OR l.elapsed<>0))
      OR (l.generation>1 AND (p.endTick IS NULL OR l.elapsed<>p.elapsed+p.endTick-coalesce(p.startTick,p.endTick)))`);
  reject(`SELECT 1 FROM soul_transfers t
    LEFT JOIN life_segments a ON a.soulId=t.soulId AND a.generation=t.generation-1
    LEFT JOIN life_segments b ON b.soulId=t.soulId AND b.generation=t.generation
    WHERE t.stage='DONE' AND (a.worldInstanceId IS NOT t.fromWorld OR a.personaId IS NOT t.sourceId
      OR a.endTick IS NOT t.sourceTick OR a.cutoff IS NOT t.seq OR b.worldInstanceId IS NOT t.toWorld OR b.personaId IS NOT t.targetId)`);
  reject(`SELECT 1 FROM memory_heads h LEFT JOIN soul_registry s USING(soulId)
    WHERE s.soulId IS NULL OR h.watermark<>(SELECT count(*) FROM memory_revisions r WHERE r.soulId=h.soulId)`);
  reject(`SELECT 1 FROM memory_revisions r LEFT JOIN memory_entries e USING(soulId,memoryId)
    LEFT JOIN memory_revisions p ON p.soulId=r.soulId AND p.memoryId=r.memoryId AND p.revision=r.parent
    LEFT JOIN memory_grants g ON g.soulId=r.soulId AND g.memoryId=r.memoryId AND g.revision=r.revision
    WHERE e.memoryId IS NULL OR r.revision<1 OR r.revision>e.revision
      OR (r.revision=1 AND r.parent IS NOT NULL) OR (r.revision>1 AND p.revision IS NOT r.revision-1)
      OR (r.revision<e.revision AND r.status='active') OR (r.status<>'active' AND r.body IS NOT NULL)
      OR g.memoryId IS NULL OR g.self NOT IN (0,1) OR g.owner NOT IN (0,1) OR g.public NOT IN (0,1)
      OR g.independent NOT IN (0,1) OR g.permissionVersion<1 OR length(g.proof)<>64 OR g.proof GLOB '*[^a-f0-9]*'
      OR (r.status='active' AND ((g.self=0 AND g.owner=0) OR CASE WHEN json_valid(r.body) THEN json_type(r.body)<>'object' ELSE 1 END))`);
  reject(`SELECT 1 FROM memory_entries e LEFT JOIN memory_heads h USING(soulId)
    LEFT JOIN memory_revisions r USING(soulId,memoryId,revision)
    LEFT JOIN life_segments l USING(soulId,generation)
    WHERE h.soulId IS NULL OR e.watermark NOT BETWEEN 1 AND h.watermark OR r.status IS NOT e.status
      OR e.generation<0 OR (e.generation>0 AND l.soulId IS NULL) OR (e.generation=0 AND e.tick IS NOT NULL)`);
  // The self search index uses the entry rowid, not the revision rowid.
  reject(`SELECT 1 FROM memory_entries e JOIN memory_grants g USING(soulId,memoryId,revision)
    LEFT JOIN memory_terms f ON f.rowid=e.rowid
    WHERE (e.status='active' AND g.self=1)<>(f.rowid IS NOT NULL)
      OR (f.rowid IS NOT NULL AND (f.soulId IS NOT e.soulId OR f.memoryId IS NOT e.memoryId))`);
  reject(`SELECT 1 FROM memory_terms f LEFT JOIN memory_entries e ON e.rowid=f.rowid WHERE e.rowid IS NULL`);
  // Compare the complete owner projection in both directions. Historical grants
  // survive revocation, but only the current active revision can have a timeline.
  reject(`SELECT 1 FROM memory_timeline t LEFT JOIN memory_entries e USING(soulId,memoryId)
    LEFT JOIN memory_revisions r ON r.soulId=e.soulId AND r.memoryId=e.memoryId AND r.revision=e.revision
    LEFT JOIN memory_grants g ON g.soulId=e.soulId AND g.memoryId=e.memoryId AND g.revision=e.revision
    LEFT JOIN memory_views v ON v.soulId=t.soulId AND v.tab=t.tab
    WHERE e.status IS NOT 'active' OR g.owner IS NOT 1 OR v.version IS NULL OR v.version<1 OR v.mutation NOT BETWEEN 0 AND v.version
      OR t.generation<>e.generation OR t.elapsed<>e.elapsed OR t.causal<>e.causal OR t.watermark<>e.watermark
      OR t.category IS NOT coalesce(json_extract(r.body,'$.kind'),e.category)`);
  // Keep this inverse check aligned with sections() in soul-memory.mjs.
  const visible=db.prepare(`SELECT e.category,json_extract(r.body,'$.kind') kind,group_concat(t.tab ORDER BY t.tab) tabs
    FROM memory_entries e JOIN memory_revisions r USING(soulId,memoryId,revision)
    JOIN memory_grants g USING(soulId,memoryId,revision) LEFT JOIN memory_timeline t USING(soulId,memoryId)
    WHERE e.status='active' AND g.owner=1 GROUP BY e.soulId,e.memoryId`);
  const sections=new Map([['identity','profile'],['summary','growth'],['passage','growth'],['exchange','memory,relations'],
    ['moment','growth,memory'],['relation','relations'],['goal','plans']]);
  for (const {category,kind,tabs} of visible.iterate()) {
    const expected=category==='cognition'?(['relation_fact','relationship_note'].includes(kind)?'profile,relations':'profile'):
      category==='note' && ['profile','memory','growth','relations','plans','diary','memos'].includes(kind)?kind:sections.get(category)??null;
    check(tabs===expected,'INVALID_MEMORY_INSTALL');
  }
}

function memoryState(db) {
  const tables=db.prepare(`SELECT name,sql FROM sqlite_schema WHERE type='table' AND
    (name GLOB 'memory_*' OR name='life_segments') ORDER BY name`).all();
  if (!tables.length) return null;
  check(hasTable(db,'memory_install'),'INVALID_MEMORY_INSTALL');
  const rows=db.prepare('SELECT * FROM memory_install').all(),state=rows[0];
  check(rows.length===1 && state.singleton===1 && state.schemaVersion===2 &&
    ['PREVIEW','STAGING','VERIFIED','ACTIVE'].includes(state.status) && state.batchId && state.inputWatermark &&
    Number.isSafeInteger(state.protectionSeq) && state.protectionSeq>=0 && /^[a-f0-9]{64}$/.test(state.protectionDigest),
    'INVALID_MEMORY_INSTALL');
  const names=new Set(tables.map(t=>t.name));
  check(['memory_heads','life_segments','memory_entries','memory_revisions','memory_grants','memory_sources',
    'memory_views','memory_timeline','memory_terms','memory_inbox','memory_receipts','memory_changes',
    'memory_reinforcement','memory_migration','memory_manifest'].every(name=>names.has(name)),'INVALID_MEMORY_INSTALL');
  if (state.status==='ACTIVE' || state.status==='VERIFIED') checkMemoryGraph(db);
  return {state,tables};
}
function checkRepairOption(repairChange,passage) {
  if (repairChange!==undefined) check(!passage && typeof repairChange==='string' &&
    /^[a-f0-9]{64}$/.test(repairChange),'INVALID_REPAIR_CHANGE');
}

// A repair snapshot is evidence, not a restore point. At the SQL watermark
// the only open intent must be the final event, for this exact barrier.
function checkRepairBarrier(db,records,seq,repairChange) {
  const blocked=db.prepare("SELECT changeId,key,kind,soulId FROM memory_changes WHERE status='BLOCKED' LIMIT 2").all();
  const change=blocked[0],intent=records[seq-1];
  check(blocked.length===1 && change.changeId===repairChange && change.kind==='replace' &&
    intent?.status==='INTENT' && intent.changeId===repairChange && intent.kind===change.kind &&
    intent.key===change.key,'MEMORY_PROTECTION_PENDING');
  if (records.length===seq) return;
  // Only the coordinator can commit the SQL edge after a flushed DONE.
  const done=records[seq];
  check(records.length===seq+1 && done.status==='DONE' && done.changeId===repairChange &&
    done.kind===intent.kind && done.key===intent.key,'STALE_BATCH');
  const receipts=db.prepare(`SELECT commandId,soulId FROM memory_receipts
    WHERE revision=-1 AND commitRef=? LIMIT 2`).all('rejected:'+repairChange);
  check(receipts.length===1 && receipts[0].soulId===change.soulId &&
    digest(['barrier',receipts[0].commandId])===repairChange,'STALE_BATCH');
}

function checkProtection(db,folder,{startup=false,restore=false,repairChange}={}) {
  const memory=memoryState(db);
  const repair=repairChange!==undefined;
  if (repair) check(!startup && !restore && memory?.state.status==='ACTIVE','INVALID_REPAIR_CHANGE');
  if (!memory) {
    check(!startup,'MEMORY_MIGRATION_REQUIRED');
    if (hasProtection(folder)) {
      check(!restore,'STALE_BATCH');
      const databaseId=db.prepare('SELECT database_id FROM ema_store WHERE singleton=1').get().database_id;
      const genesisNonce=migrationGenesis(folder,databaseId);
      check(genesisNonce && openProtection({folder,databaseId,genesisNonce}).head().seq===0,'STALE_BATCH');
    }
    return;
  }
  const {state}=memory;
  if (startup || restore) check(state.status==='ACTIVE','MEMORY_MIGRATION_REQUIRED');
  const {database_id:databaseId}=db.prepare('SELECT database_id FROM ema_store WHERE singleton=1').get();
  const protection=openProtection({folder,databaseId}),head=protection.head();
  check(protection.matches(state.protectionSeq,state.protectionDigest) &&
    (head.seq===state.protectionSeq || (startup || repair) && head.seq===state.protectionSeq+1),'STALE_BATCH');
  if (startup && head.seq!==state.protectionSeq) {
    // The journal is flushed before each barrier transaction. Only the
    // coordinator can finish the one uncommitted edge, never an archive.
    const next=protection.records()[state.protectionSeq];
    const change=db.prepare('SELECT key,kind,status FROM memory_changes WHERE changeId=?').get(next.changeId);
    const resumable=next.status==='INTENT' ? !change :
      next.status==='DONE' && change?.status==='BLOCKED' && change.kind===next.kind && change.key===next.key;
    check(resumable,'STALE_BATCH');
  }
  if (!startup) {
    const records=protection.records(),pending=new Set();
    if (repair) check(records.length===head.seq,'STALE_BATCH');
    for (const {changeId,status,seq} of records) {
      if (repair && seq>state.protectionSeq) break;
      if (status==='INTENT') pending.add(changeId);else pending.delete(changeId);
    }
    if (repair && (pending.size || head.seq!==state.protectionSeq)) {
      check(pending.size===1 && pending.has(repairChange),'MEMORY_PROTECTION_PENDING');
      checkRepairBarrier(db,records,state.protectionSeq,repairChange);
      return memory;
    }
    check(!pending.size && !db.prepare("SELECT 1 FROM memory_changes WHERE status='BLOCKED' LIMIT 1").get(),
      'MEMORY_PROTECTION_PENDING');
  }
  return memory;
}

// A legacy chat stays in its original session. Stable records, including
// withdrawn revisions and projections, need an explicit migration decision
// before the first registry write. Older schemas lack some of these tables.
function checkLegacyMemory(db,projectId) {
  check(db.prepare(`SELECT 1 FROM ema_store WHERE singleton=1 AND project_id=? AND world_instance_id=?
    AND recovery_generation=1`).get(projectId,legacy),'SCOPE_MISMATCH');
  const empty=sql=>check(!db.prepare(sql).get(),'MEMORY_MIGRATION_REQUIRED');
  for (const name of ['persona_cognitions','cognition_summaries','relationship_evidence','town_notes','town_moments',
    'commitments','intentions','cognition_soul','town_soul_notes','goal_soul','life_habit_controls']) {
    if (hasTable(db,name)) empty(`SELECT 1 FROM ${name} LIMIT 1`);
  }
  if (hasTable(db,'cognition_history')) empty(`SELECT 1 FROM cognition_history
    WHERE coalesce(session,'')='' OR source NOT IN ('message.received','speech.self') LIMIT 1`);
  // I08 receipts may outlive their history rows. Require a scoped chat receipt
  // for that exception without reading any message text or experience payload.
  if (hasTable(db,'experiences')) empty(`SELECT 1 FROM experiences x LEFT JOIN inbox i USING(commitRef)
    LEFT JOIN fact_scope s USING(eventId) WHERE coalesce(s.sessionId,'')=''
      OR x.source NOT IN ('message.received','speech.self') LIMIT 1`);
}

// Called with the root lease before opening a writable store, or read-only
// by the installer. Pending intents are resolved by the domain coordinator.
export function checkMemoryStartup({folder,projectId}) {
  const layout=archiveLayout(folder);
  if (layout!=='universe') {
    check(!hasProtection(folder),'MISSING_REGISTRY');
    if (layout==='legacy') reader(join(folder,'town.sqlite'),db=>checkLegacyMemory(db,projectId));
    return;
  }
  reader(join(folder,'universe.sqlite'),db=>{
    check(db.prepare(`SELECT 1 FROM ema_store WHERE singleton=1 AND project_id=? AND world_instance_id=?
      AND recovery_generation=1`).get(projectId,registryId),'SCOPE_MISMATCH');
    checkProtection(db,folder,{startup:true});
  });
}

function currentRegistry(folder,projectId,verifiedWatermark,passage=false,restore=verifiedWatermark!==undefined,repairChange) {
  return reader(join(folder,'universe.sqlite'),db=>{
    check(db.prepare(`SELECT 1 FROM ema_store WHERE singleton=1 AND project_id=? AND world_instance_id=? AND
      recovery_generation=1`).get(projectId,registryId),'SCOPE_MISMATCH');
    const {rows,history}=inventoryRegistry(db,passage);
    // Only readBatch supplies a watermark. It binds the registry database ID,
    // membership, residency, transfer history and ledger. Surviving worlds
    // must also match the local receipts not recorded in the registry.
    const restoring=verifiedWatermark!==undefined;
    const memory=checkProtection(db,folder,{restore,repairChange});
    if (restoring) check(recoveryWatermark(db,memory)===verifiedWatermark.registry,'STALE_BATCH');
    checkWorldLayout(folder,rows);
    let missing=false;
    for (const row of rows) {
      const file=join(worldFolder(folder,row.worldInstanceId),'town.sqlite');
      if (!databaseExists(file)) {
        check(restoring,row.worldInstanceId===legacy?'INCOMPLETE_WORLD':'MISSING_DATABASE');
        missing=true;
        continue;
      }
      const mark=reader(file,world=>checkProjection(world,db,row,history));
      if (restoring) check(mark===verifiedWatermark.worlds.get(row.worldInstanceId),'STALE_BATCH');
    }
    return {rows,missing};
  });
}

export function inspectInstallation({folder,projectId,passage=false,repairChange}) {
  checkRepairOption(repairChange,passage);
  check(typeof passage==='boolean');
  const layout=archiveLayout(folder);
  check((!passage && repairChange===undefined) || layout==='universe','MISSING_REGISTRY');
  if (layout!=='universe') return {layout,hasRoot:layout==='legacy'};
  const {rows}=currentRegistry(folder,projectId,undefined,passage,false,repairChange);
  return {layout,hasRoot:rows.some(r=>r.worldInstanceId===legacy)};
}

function residence(db,id) {
  return db.prepare(`SELECT soulId,generation FROM soul_residency WHERE worldInstanceId=? ORDER BY soulId`).all(id);
}
function recoveryWatermark(db,memory) {
  const hash=createHash('sha256');
  for (const sql of ['SELECT database_id FROM ema_store','SELECT * FROM app_budget',
    'SELECT * FROM universe_attempts ORDER BY attemptId','SELECT worldInstanceId,databaseId FROM world_registry ORDER BY worldInstanceId',
    'SELECT * FROM soul_registry ORDER BY soulId','SELECT * FROM soul_residency ORDER BY soulId',
    'SELECT * FROM soul_world_bindings ORDER BY soulId,worldInstanceId',transferCommands,
    ...(hasTable(db,'choice_installation')?['SELECT grantId FROM choice_installation WHERE grantId IS NOT NULL']:[]),
    ...(hasTable(db,'choice_requests')?['SELECT * FROM choice_requests ORDER BY requestId']:[]),
    ...(hasTable(db,'transfer_confirmations')?['SELECT * FROM transfer_confirmations ORDER BY transferId']:[]),
    ...(hasTable(db,'soul_transfers')?['SELECT * FROM soul_transfers ORDER BY transferId']:[])]) {
    for (const row of db.prepare(sql).iterate()) hash.update(JSON.stringify(row)+'\n');
  }
  // Include every personal table, including command receipts, tombstones and
  // migration checkpoints. Do not depend on rowid or index scan order.
  for (const {name,sql} of memory?.tables??[]) {
    check(/^[a-zA-Z0-9_]+$/.test(name),'INVALID_MEMORY_TABLE');
    hash.update(JSON.stringify([name,sql])+'\n');
    const query=`SELECT * FROM "${name}"`;
    const order=db.prepare(query).columns().map((_,i)=>i+1).join(',');
    const stmt=db.prepare(`${query} ORDER BY ${order}`);
    stmt.setReadBigInts(true);stmt.setReturnArrays(true);
    for (const row of stmt.iterate()) hash.update(JSON.stringify(row,(_,v)=>typeof v==='bigint'?{int:String(v)}:v)+'\n');
  }
  return hash.digest('hex');
}

function previewRegistry(db,folder,projectId) {
  const databaseId=db.prepare(`SELECT database_id FROM ema_store WHERE singleton=1 AND project_id=?
    AND world_instance_id=? AND recovery_generation=1`).get(projectId,registryId)?.database_id;
  check(databaseId,'SCOPE_MISMATCH');
  const {rows,history}=inventoryRegistry(db);
  checkWorldLayout(folder,rows);
  return {identity:{databaseId,rows},history};
}

async function capture(folder,projectId,temp,locks,passage,repairChange) {
  const online=locks===null,registryFile=join(folder,'universe.sqlite');
  const discover=()=>reader(registryFile,db=>previewRegistry(db,folder,projectId).identity);
  const initial=online?discover():currentRegistry(folder,projectId,undefined,passage,false,repairChange);
  const {rows}=initial,guards=[];
  const sources=[{folder,worldInstanceId:registryId,file:join(folder,'universe.sqlite')},...rows.map(row=>{
    const root=worldFolder(folder,row.worldInstanceId);
    return {...row,folder:root,file:join(root,'town.sqlite')};
  })];
  try {
    for (const [i,source] of sources.entries()) {
      if (!online && source.folder!==folder) locks.push(acquireWriter(source.folder));
      check(databaseExists(source.file),'MISSING_DATABASE');
      const before=privateFile(source.file),db=new DatabaseSync(source.file,{readOnly:true});
      const guard={db,before,file:source.file};guards.push(guard);
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
      guard.version=db.prepare('PRAGMA data_version').get().data_version;
      source.copy=join(temp,`snapshot-${i}.sqlite`);
    }
    function recheck(versions) {
      for (const {db,before,file,version} of guards) {
        check(databaseExists(file),'MISSING_DATABASE');
        const after=privateFile(file);
        check(before.dev===after.dev && before.ino===after.ino,'STALE_BATCH');
        if (versions) check(version===db.prepare('PRAGMA data_version').get().data_version,'STALE_BATCH');
      }
    }
    if (online) {
      // All baseline reads precede every pin. A pinned connection cannot see
      // later commits, so compare versions only on the original observers.
      for (const guard of guards) {
        check(databaseExists(guard.file),'MISSING_DATABASE');
        guard.pin=new DatabaseSync(guard.file,{readOnly:true});
        guard.pin.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
        guard.pin.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get();
      }
      recheck(true);
      const registry=guards[0].pin;
      const {identity,history}=previewRegistry(registry,folder,projectId);
      check(same(initial,identity),'STALE_BATCH');
      rows.forEach((row,i)=>checkProjection(guards[i+1].pin,registry,row,history));
    }
    for (const [i,source] of sources.entries()) {
      const snapshot=online?await backupPinnedStore(guards[i].pin,source.copy,{...source,projectId}):
        await backupExistingStore({...source,projectId},source.copy);
      check(!source.databaseId || source.databaseId===snapshot.databaseId,'SCOPE_MISMATCH');
      source.databaseId=snapshot.databaseId;
    }
    // Ordinary backups retain the entire locked version window. Live writes
    // after the common cut do not invalidate a pinned snapshot.
    recheck(!online);
    const validate=()=>{
      check(same(initial,discover()),'STALE_BATCH');
      for (const {file,worldInstanceId,databaseId} of sources.slice(1)) {
        reader(file,db=>check(db.prepare(`SELECT 1 FROM ema_store WHERE singleton=1 AND database_id=?
          AND project_id=? AND world_instance_id=? AND recovery_generation=1`).get(databaseId,projectId,worldInstanceId),
          'SCOPE_MISMATCH'));
      }
      recheck(false);
    };
    return {sources,validate:online?validate:undefined};
  } finally {
    for (const {db,pin} of guards) {pin?.close();db.close();}
  }
}

export async function previewUniverseBackup({folder,projectId,repairChange}) {
  return archiveUniverse(folder,projectId,false,true,undefined,repairChange);
}

// A caller-supplied boolean is not evidence that every member is locked.
const maintenanceBatches=new WeakMap();
export function maintenanceProof(batch,folder,projectId) {
  const proof=maintenanceBatches.get(batch);
  return !!proof && folder===proof.folder && projectId===proof.projectId && proof.digest===digest(batch);
}
export async function protectUniverse({folder,projectId,passage=false,repairChange},onVerified) {
  check(typeof passage==='boolean');
  return archiveUniverse(folder,projectId,passage,false,onVerified,repairChange);
}

async function archiveUniverse(folder,projectId,passage,online,onVerified,repairChange) {
  checkRepairOption(repairChange,passage);
  privateDir(folder);
  const unlock=online?null:acquireWriter(folder),locks=[];
  let temp;
  try {
    check(archiveLayout(folder)==='universe','MISSING_REGISTRY');
    temp=mkdtempSync(join(folder,'.batch-'));
    const {sources:[registry,...worlds],validate}=await capture(folder,projectId,temp,online?null:locks,passage,repairChange);
    const dir=join(folder,'universe-backups');privateDir(dir,true);privateDir(join(dir,'backups'),true);
    const batchId=randomUUID(),name=batchId+(passage?'.passage.ema':'.universe.ema'),members=[],staged=[];
    reader(registry.copy,db=>{
      checkProtection(db,folder,{repairChange});
      for (const [i,world] of worlds.entries()) {
        const {worldInstanceId,databaseId}=world,path=join(temp,`member-${i}`);
        privateDir(join(world.folder,'backups'),true);
        const archive=prepareTown({...world,projectId,passage},world.copy,path,batchId);
        members.push({worldInstanceId,databaseId,name:archive.name,sha256:archive.sha256,residence:residence(db,worldInstanceId)});
        staged.push({path,dest:join(world.folder,'backups',archive.name)});
      }
    });
    const body=read(registry.copy),index=Buffer.from(JSON.stringify(members));
    const length=Buffer.alloc(4);length.writeUInt32BE(index.length);
    const payload=Buffer.concat([length,index,body]);
    const header={format:1,layout:1,generation:1,compatible:'0.4.0',retentionPolicyVersion:1,deletions:0,objects:[],
      projectId,worldInstanceId:registryId,created:Date.now(),batchId,...(passage && maintenance),sha256:sha(payload),databaseId:registry.databaseId,registrySha256:sha(body)};
    const path=join(temp,'batch');
    write(path,seal(header,payload,key(dir,true)));
    const {result}=readBatch({folder,projectId,name},mkdtempSync(join(temp,'.verify-')),{path,staged,repairChange});
    validate?.();
    // No manifest is visible until every encrypted member has been verified.
    for (const entry of [...staged,{path,dest:join(dir,'backups',name)}]) {
      linkSync(entry.path,entry.dest);unlinkSync(entry.path);
    }
    if (!onVerified) return result;
    check(!online && !!unlock,'LOCKS_REQUIRED');
    maintenanceBatches.set(result,{folder,projectId,digest:digest(result)});
    try {return await onVerified(result);} finally {maintenanceBatches.delete(result);}
  } finally {
    try {if (temp) rmSync(temp,{recursive:true,force:true});}
    finally {
      try {for (const release of locks.reverse()) release();} finally {unlock?.();}
    }
  }
}

function readBatch({folder,projectId,name,restore=false},temp,prepared) {
  check(typeof name==='string');
  const passage=name.endsWith('.passage.ema'),suffix=passage?'.passage.ema':'.universe.ema';
  check(name.endsWith(suffix) && uuid(name.slice(0,-suffix.length)));
  const dir=join(folder,'universe-backups');privateDir(dir);privateDir(join(dir,'backups'));
  const bytes=read(prepared?.path??join(dir,'backups',name)),source=sha(bytes);
  const {header,body}=unseal(bytes,key(dir));
  checkMode(header,passage);
  check(header.projectId===projectId && header.worldInstanceId===registryId && header.batchId+suffix===name,'SCOPE_MISMATCH');
  const end=4+body.readUInt32BE();
  check(end<body.length && sha(body.subarray(end))===header.registrySha256,'INVALID_SNAPSHOT');
  const members=JSON.parse(body.toString('utf8',4,end));
  const copy=join(temp,'universe.sqlite');write(copy,body.subarray(end));
  const registry=openStore({file:copy,projectId,worldInstanceId:registryId});
  let watermark;
  try {
    const {rows,history}=inventoryRegistry(registry.db,passage);
    check(registry.databaseId===header.databaseId && Array.isArray(members) && members.length===rows.length);
    const memory=restore || prepared?checkProtection(registry.db,folder,{restore,repairChange:prepared?.repairChange}):memoryState(registry.db);
    watermark={registry:recoveryWatermark(registry.db,memory),worlds:new Map()};
    for (const [i,row] of rows.entries()) {
      const member=members[i],id=row.worldInstanceId;
      check(member.worldInstanceId===id && member.databaseId===row.databaseId &&
        same(member.residence,residence(registry.db,id)),'INCOMPLETE_RESIDENCE');
      const scope={folder:worldFolder(folder,id),projectId,worldInstanceId:id,name:member.name};
      const dest=id===legacy?temp:join(temp,'worlds',id);privateDir(dest,true);
      const file=join(dest,'town.sqlite'),town=unpackTown(scope,file,prepared?.staged[i].path,passage);
      check(town.source===member.sha256 && town.header.batchId===header.batchId,'MIXED_BATCH');
      watermark.worlds.set(id,reader(file,db=>checkProjection(db,registry.db,row,history)));
      quarantine(file,town.header,town.source);
    }
  } finally {registry.close();}
  quarantine(copy,header,source,{registry:true});
  const result={name,status:'verified',...(passage && maintenance),sha256:source,databaseId:header.databaseId,
    members:members.map(({worldInstanceId,databaseId,name,sha256})=>({worldInstanceId,databaseId,name,sha256}))};
  return {result,watermark};
}

export function verifyUniverse({folder,projectId,name,current=false}) {
  privateDir(folder);
  const temp=mkdtempSync(join(folder,'.verify-'));
  try {
    const {result,watermark}=readBatch({folder,projectId,name},temp);
    if (current) {
      check(!name.endsWith('.passage.ema'),'RESTORE_BLOCKED');
      check(!currentRegistry(folder,projectId,watermark,false,false).missing,'MISSING_DATABASE');
    }
    return result;
  }
  finally {rmSync(temp,{recursive:true,force:true});}
}

export function recoverUniverse({folder,projectId,name,target,apply=false}) {
  check(typeof name==='string' && name.endsWith('.universe.ema'),'RESTORE_BLOCKED');
  privateDir(folder);safeTarget(folder,target);
  check(typeof apply==='boolean' && !exists(target),'TARGET_EXISTS');
  const temp=mkdtempSync(join(dirname(target),'.restore-'));
  let unlock;
  try {
    if (apply) unlock=acquireWriter(folder);
    const {result,watermark}=readBatch({folder,projectId,name,restore:true},temp);
    // A lost registry can only be reconstructed as a generation-2 copy for
    // inspection. Its ledger and residence must never authorize dispatch.
    if (databaseExists(join(folder,'universe.sqlite'))) {
      if (currentRegistry(folder,projectId,watermark).missing) result.review='MISSING_WORLD';
    } else {
      result.review='MISSING_REGISTRY';
    }
    if (!apply) return {...result,status:'ready',generation:2,dispatch:'blocked'};
    // Reserve the new name exclusively. Rename the complete private tree over
    // our empty reservation so no partially recovered database is observable.
    mkdirSync(target,{mode:0o700});
    try {renameSync(temp,target);} catch(e) {rmdirSync(target);throw e;}
    return {...result,status:'restored-isolated',generation:2,dispatch:'blocked'};
  } finally {
    try {unlock?.();} finally {rmSync(temp,{recursive:true,force:true});}
  }
}
