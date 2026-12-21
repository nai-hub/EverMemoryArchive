// Operator-only. No HTTP, credential directory walk, model, gateway or scheduler.
import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {linkSync,mkdtempSync,readFileSync,readdirSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {backupExistingStore,openStore} from './store.mjs';
import {exists,privateDir,privateFile} from './town-maintenance.mjs';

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

export async function protectTown({folder,projectId,worldInstanceId}) {
  privateDir(folder);
  const file=join(folder,'town.sqlite');
  privateFile(file);
  const dir=join(folder,'backups');privateDir(dir,true);
  const temp=mkdtempSync(join(dir,'.snapshot-'));
  try {
    const copy=join(temp,'town.sqlite');
    await backupExistingStore({file,projectId,worldInstanceId},copy);
    const details=inspect(copy,{projectId,worldInstanceId}),body=read(copy,limit-8192);
    // Earliest compatible reader for this unchanged archive layout.
    const header={format:1,layout:1,migrationHead:'town-1',generation:1,compatible:'0.4.0',
      retentionPolicyVersion:1,deletions:0,objects:[],created:Date.now(),projectId,worldInstanceId,details,sha256:sha(body)};
    // A backup is publishable only after the same recovery used by apply has succeeded.
    quarantine(copy,header,header.sha256);
    const secret=key(folder,true),sealed=seal(header,body,secret),path=join(temp,'archive');
    write(path,sealed);
    unseal(read(path),secret);
    const name=randomUUID()+'.ema';
    linkSync(path,join(dir,name));unlinkSync(path);
    return {name,sha256:sha(sealed),counts:details.counts,created:header.created};
  } finally {rmSync(temp,{recursive:true,force:true});}
}

// A restoration never replaces a live file. A distinct recovery generation
// marks the copy, preserves the source ledger, and prevents any live dispatch.
function quarantine(file,scope,source) {
  const store=openStore({file,projectId:scope.projectId,worldInstanceId:scope.worldInstanceId});
  try {
    store.tx(db=>{
      db.exec(`CREATE TABLE ema_recovery(generation INTEGER PRIMARY KEY,source TEXT NOT NULL) STRICT;
        UPDATE turns SET state='STALE_VERSION',revision=revision+1 WHERE state IN ('running','queued');
        UPDATE town_inputs SET status='STALE_VERSION' WHERE status='pending';
        UPDATE town_channel_outbox SET due=NULL,status=CASE WHEN claimed=1 THEN 'DELIVERY_UNKNOWN' ELSE 'REJECTED' END
          WHERE due IS NOT NULL;
        UPDATE town_channel_links SET status='EXPIRED',audience=NULL,action=NULL,untilMs=NULL,controlActor=NULL,
          cursor=NULL,bindingVersion=bindingVersion+1 WHERE status<>'DISCONNECTED';
        UPDATE gate_attempt SET state=CASE state WHEN 'reserved' THEN 'released' WHEN 'metered' THEN 'settled' ELSE 'unknown' END,
          reason='isolated recovery' WHERE state IN ('reserved','possible','metered');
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
    inventory(store.db);
    store.db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE');
  } finally {store.close();}
  const reader=new DatabaseSync(file,{readOnly:true});
  try {
    reader.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    check(reader.prepare('SELECT 1 FROM ema_store WHERE recovery_generation=2 AND database_id=?').get(scope.details.databaseId));
    check(JSON.stringify(inventory(reader).counts)===JSON.stringify(scope.details.counts));
  } finally {reader.close();}
}
export function recoverTown({folder,projectId,worldInstanceId,name,target,apply=false}) {
  privateDir(folder);privateDir(join(folder,'backups'));
  check(typeof name==='string' && /^[a-f0-9-]{36}\.ema$/.test(name));
  const bytes=read(join(folder,'backups',name)),source=sha(bytes);
  const {header,body}=unseal(bytes,key(folder));
  check(header.projectId===projectId && header.worldInstanceId===worldInstanceId,'SCOPE_MISMATCH');
  const temp=mkdtempSync(join(folder,'.verify-'));
  try {
    const file=join(temp,'copy.sqlite');write(file,body);
    check(JSON.stringify(inspect(file,header))===JSON.stringify(header.details),'INVALID_SNAPSHOT');
    quarantine(file,header,source);
    const result={name,sha256:source,created:header.created,counts:header.details.counts,version:header.details.version};
    if (!target) {check(!apply);return {...result,status:'verified'};}
    privateDir(dirname(target));
    check(target!==folder && !target.startsWith(folder+'/backups/') && !target.split('/').some(n=>['.ema_dev','.penguin'].includes(n)),'UNSAFE_TARGET');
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
