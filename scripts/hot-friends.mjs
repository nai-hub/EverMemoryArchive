import {repairReplace} from './repair-replace.mjs';
// Local operator only. The ordinary release function is the only code publisher.
import {randomUUID,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {release} from './friends-release.mjs';
import {archiveLayout,exists,privateFile,databaseExists,acquireRelease} from '../src/town-maintenance.mjs';
import {previewMemory,migrateMemory} from '../src/soul-migration.mjs';
import {checkMemoryStartup,inspectInstallation,protectUniverse,previewUniverseBackup,verifyUniverse} from '../src/town-archive.mjs';
import {pendingUpdate,saveUpdate,readyUpdate,finishUpdate,topology,persistentHealth} from '../src/hot-update.mjs';

const requireThat=(valid,code)=>{if (!valid) throw Error(code);};
const compatible=new Set(['0.6.14','0.6.15','0.6.16','0.6.17','0.6.18','0.6.19']); // Certified forward predecessors only.
// SQLite BEGIN IMMEDIATE owns the POSIX RESERVED byte. A persisted ready
// message alone is insufficient if the service has exited in the meantime.
function writerOwner(folder) {
  const {dev,ino}=privateFile(join(folder,'writer.lock'));
  const owners=[];
  for (const line of readFileSync('/proc/locks','utf8').split('\n')) {
    const [,type,,mode,pid,key,first,last]=line.trim().split(/\s+/);
    if (type!=='POSIX' || mode!=='WRITE' || !(+first<=1073741825 && +last>=1073741825)) continue;
    const [major,minor,inode]=key.split(':');
    // Linux makedev, including the high bits of the minor device number.
    const a=parseInt(major,16),b=parseInt(minor,16);
    if (+inode===ino && (a%4096)*256+Math.floor(a/4096)*2**44+b%256+Math.floor(b/256)*2**20===dev) owners.push(+pid);
  }
  requireThat(owners.length===1 && owners[0]>0,'HOT_WRITER_MISSING');
  return owners[0];
}
function build(target) {
  const file=join(target,'.build','status.json');
  if (!exists(file)) return null;
  const stat=lstatSync(file);
  requireThat(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid() && realpathSync(file)===file && stat.size<=65536,'UNSAFE_BUILD');
  const {ok,revision}=JSON.parse(readFileSync(file,'utf8'));
  requireThat(ok===true && typeof revision==='string' && /^[a-f0-9]{8,64}$/.test(revision),'HOT_BUILD_FAILED');
  return revision;
}
async function until(read,code,limit) {
  const end=performance.now()+limit;
  do {
    const result=await read();
    if (result) return result;
    await delay(150);
  } while(performance.now()<end);
  throw Error(code);
}
const brief=({name,sha256,status,members})=>({name,sha256,status,worlds:members.length});
function verify(scope,record,current=false) {
  requireThat(record?.name?.endsWith('.universe.ema'),'INVALID_HANDOVER');
  const batch=verifyUniverse({...scope,name:record.name,current});
  requireThat(batch.status==='verified' && batch.sha256===record.sha256 && batch.members.length===record.worlds,'HOT_BACKUP_MISMATCH');
  return batch;
}

// Online approval binds the installation and the people, not a moving clock.
// The actual input watermark is bound separately under all writer leases.
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function registry({folder},read) {
  const file=join(folder,'universe.sqlite');
  requireThat(databaseExists(file),'MISSING_REGISTRY');
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    return read(sql=>db.prepare(sql).all());
  } finally {db.close();}
}
function approvalFor(scope,prior,plan) {
  return registry(scope,all=>hash(['online-memory-v1',scope.folder,scope.projectId,'0.6.13',prior,plan.to,plan.sha256,
    topology(scope.folder),all('SELECT database_id FROM ema_store WHERE singleton=1'),
    all('SELECT * FROM soul_registry ORDER BY soulId'),all('SELECT * FROM soul_residency ORDER BY soulId'),
    all('SELECT * FROM soul_world_bindings ORDER BY soulId,worldInstanceId')]));
}
const accounts=scope=>registry(scope,all=>hash([all('SELECT * FROM app_budget'),all('SELECT * FROM universe_attempts ORDER BY attemptId')]));
function checkInput(memory,cut) {
  if (cut?.input) {
    requireThat(cut.input===memory.digest && cut.stopped?.status==='verified' && cut.baseline && cut.accounts,'STALE_MEMORY_PLAN');
    if (memory.status==='ACTIVE') return;
  } else requireThat(memory.status==='PREVIEW','STALE_MEMORY_PLAN');
  requireThat(memory.ready && !memory.ledger.pending && !memory.counts.needs_review,'NEEDS_ATTENTION');
}

export async function hotRelease({sdk,root,projectId,agentId,bundle,folder,apply=false,
  migrateMemory:onlineMemory=false,memoryApproval,repairChange,repairApproval},{timeout=120000}={}) {
  const scope={folder,projectId,repairChange};
  if (repairChange!==undefined) requireThat(!onlineMemory && /^[a-f0-9]{64}$/.test(repairChange),'INVALID_REPAIR_CHANGE');
  const base=sdk.workbenchesDir(root,projectId,agentId),target=join(base,'ema-friends');
  const enabled=()=>requireThat(!exists(join(base,'.disabled')) && !exists(join(target,'.disabled')),'WORKBENCH_DISABLED');
  const params={sdk,root,projectId,agentId,bundle,folder,hot:true,onlineMemory,repairChange};
  const inspect=()=>release(params);
  const certified=from=>onlineMemory?from==='0.6.13':compatible.has(from);
  requireThat(archiveLayout(folder)==='universe','MISSING_REGISTRY');
  let unlock;
  try {
    enabled();
    const plan=await inspect();
    let record=pendingUpdate(folder);
    const installed=plan.action==='verify';
    requireThat(!plan.requiresHostStopped && (!plan.recoverStateLink || record?.phase==='hold') && (installed ||
      (plan.action==='upgrade' && certified(plan.from))),'HOT_INCOMPATIBLE');
    if (record) requireThat(!!record.onlineMemory===onlineMemory && record.to===plan.to && record.sha256===plan.sha256 && certified(record.from) &&
      (installed?plan.rollbackVersion===record.from:plan.from===record.from && record.phase==='hold'),'HOT_SCOPE_CHANGED');
    if (record) requireThat(record.repair?.changeId===repairChange,'HOT_SCOPE_CHANGED');
    const previousWriter=installed?null:writerOwner(folder);
    const old=record?.prior??build(target);
    requireThat(old,'HOT_BUILD_MISSING');
    const current=installed && !record;
    const persistent=persistentHealth(folder);
    const approval=onlineMemory && !current && (record?.phase==='start'?record.onlineMemory.approval:approvalFor(scope,old,plan));
    if (record?.onlineMemory) requireThat(approval===record.onlineMemory.approval,'HOT_SCOPE_CHANGED');
    if (onlineMemory && apply && !current) requireThat(memoryApproval===approval,'MEMORY_APPROVAL_REQUIRED');
    let repair;
    if (repairChange && !current) {
      if (record?.phase==='start') repair=record.repair;
      else {
        const input=repairReplace(scope);
        const approval=hash([input.approval,plan.sha256,old,projectId,folder]);
        repair={...input,approval,input:input.approval};
        requireThat(record ? record.repair.approval===approval : input.status==='preview','HOT_SCOPE_CHANGED');
      }
      if (apply) requireThat(repairApproval===repair.approval,'REPAIR_APPROVAL_REQUIRED');
    }
    const memory=onlineMemory && previewMemory(scope);
    if (!apply || current) return {...plan,hot:true,persistent,phase:record?.phase??(current?'current':'preview'),revision:old,repair,
      ...(onlineMemory && {memory,...(!current && {approval})})};
    unlock=acquireRelease(folder);
    const checkRecord=()=>requireThat(hash(pendingUpdate(folder))===hash(record),'HOT_SCOPE_CHANGED');
    checkRecord();
    if (onlineMemory) {
      checkInput(memory,record?.onlineMemory);
      requireThat(!persistent.review,'NEEDS_ATTENTION');
    }
    if (!installed) {
      // No exchange can happen without a verified first batch. A retry before
      // publication takes a fresh cut, never reuses a stale point in time.
      const first=brief(await previewUniverseBackup(scope));
      verify(scope,first);
      enabled();
      requireThat(build(target)===old && writerOwner(folder)===previousWriter,'HOT_SCOPE_CHANGED');
      checkRecord();
      if (onlineMemory) requireThat(approvalFor(scope,old,plan)===approval,'HOT_SCOPE_CHANGED');
      record={id:randomUUID(),phase:'hold',prior:old,from:plan.from,to:plan.to,sha256:plan.sha256,first,...(repair && {repair}),
        ...(onlineMemory && {onlineMemory:{approval}})};
      saveUpdate(folder,record);
    }
    if (!installed || plan.recoverStateLink) {
      if (installed) verify(scope,record.first);
      await release({...params,apply:true,expectedPlan:plan,memoryApproval,
        async withMaintenance(path,change,mode) {
          requireThat(path===folder && (mode.online || (installed && plan.recoverStateLink)) && pendingUpdate(folder)?.id===record.id,'HOT_INCOMPATIBLE');
          enabled();
          if (!installed) requireThat(writerOwner(folder)===previousWriter && build(target)===old,'HOT_SCOPE_CHANGED');
          checkRecord();
          if (onlineMemory) requireThat(approvalFor(scope,old,plan)===approval,'HOT_SCOPE_CHANGED');
          await change();
        }});
    }
    // A crash after atomic exchange is resumed here; never exchange twice.
    async function checkTree() {
      enabled();
      checkRecord();
      const current=await inspect();
      requireThat(current.action==='verify' && current.sha256===record.sha256 &&
        current.rollbackVersion===record.from && !current.recoverStateLink,'HOT_SCOPE_CHANGED');
    }
    await checkTree();
    const revision=await until(()=>{
      try {const value=build(target);return value && value!==old && value;}
      catch (error) {if (error.code!=='ENOENT' && !(error instanceof SyntaxError)) throw error;}
    },'HOT_BUILD_TIMEOUT',timeout);
    const first=verify(scope,record.first);
    if (record.phase==='hold') {
      await until(async()=>{
        let captured=false;
        try {
          return await protectUniverse(scope,async batch=>{
            captured=true;
            const second=brief(batch);
            const final=verify(scope,second,onlineMemory);
            const contains=(a,b)=>a.databaseId===b.databaseId && a.name!==b.name &&
              a.members.every(m=>b.members.some(n=>m.worldInstanceId===n.worldInstanceId && m.databaseId===n.databaseId));
            requireThat(contains(first,final) && (!onlineMemory || first.members.length===final.members.length),'HOT_SCOPE_CHANGED');
            // A legacy service can finish creating a world after the live cut.
            // Retain that cut, and require two matching full stopped batches.
            if (first.members.length!==final.members.length) {
              const coverage=brief(await previewUniverseBackup(scope));
              const extra=verify(scope,coverage);
              requireThat(contains(final,extra) && final.members.length===extra.members.length,'HOT_SCOPE_CHANGED');
              record={...record,coverage};
            }
            await checkTree();
            requireThat(build(target)===revision,'HOT_BUILD_CHANGED');
            const baseline=persistentHealth(folder),expected=topology(folder,true);
            if (repair) {
              requireThat(!baseline.review && first.members.length===final.members.length,'HOT_SCOPE_CHANGED');
              const ledger=accounts(scope);
              checkRecord();
              repairReplace(scope,{apply:true,batch,expected:repair.input});
              const result=repairReplace(scope);
              requireThat(result.status==='current' && result.approval===repair.input,'REPAIR_REVIEW_REQUIRED');
              checkMemoryStartup({folder,projectId});
              inspectInstallation({folder,projectId});
              requireThat(topology(folder,true)===expected && accounts(scope)===ledger &&
                hash(persistentHealth(folder))===hash(baseline),'HOT_SCOPE_CHANGED');
              await checkTree();
              requireThat(build(target)===revision,'HOT_BUILD_CHANGED');
              record={...record,repair:{...repair,status:'rejected'}};
            }
            if (onlineMemory) {
              const frozen=previewMemory(scope);
              let cut=record.onlineMemory;
              checkInput(frozen,cut);
              requireThat(!baseline.review && approvalFor(scope,old,plan)===approval,'HOT_SCOPE_CHANGED');
              if (cut.input) {
                const original=verify(scope,cut.stopped);
                requireThat(contains(first,original) && first.members.length===original.members.length &&
                  hash(baseline)===hash(cut.baseline) && accounts(scope)===cut.accounts,'STALE_MEMORY_PLAN');
              } else {
                const {records,counts,reinforced,ledger,worlds,souls}=frozen;
                cut={approval,input:frozen.digest,stopped:second,baseline,accounts:accounts(scope),
                  summary:{records,counts,reinforced,ledger,worlds,souls}};
                checkRecord();
                record={...record,onlineMemory:cut};
                saveUpdate(folder,record);
              }
              // Only this exact batch carries the live, non-serializable lock proof.
              if (frozen.status!=='ACTIVE') await migrateMemory({...scope,expectedDigest:cut.input,backup:batch,locksHeld:true});
              const active=previewMemory(scope);
              requireThat(active.status==='ACTIVE' && active.digest===cut.input,'STALE_MEMORY_PLAN');
              checkMemoryStartup(scope);
              inspectInstallation(scope);
              await checkTree();
              requireThat(build(target)===revision && approvalFor(scope,old,plan)===approval &&
                topology(folder,true)===expected && accounts(scope)===cut.accounts &&
                hash(persistentHealth(folder))===hash(baseline),'HOT_SCOPE_CHANGED');
            }
            record={...record,phase:'start',second,revision,baseline,expected};
            // The host still has to acquire writer.lock after this notification.
            saveUpdate(folder,record);
            return true;
          });
        } catch(error) {
          if (!captured && error.message==='WRITER_BUSY') return false;
          throw error;
        }
      },'HOT_DRAIN_TIMEOUT',timeout);
    } else {
      verify(scope,record.second);
      if (onlineMemory) {
        requireThat(memory.status==='ACTIVE' && memory.digest===record.onlineMemory.input,'STALE_MEMORY_PLAN');
        if (record.onlineMemory.stopped.name!==record.second.name) verify(scope,record.onlineMemory.stopped);
      }
      if (record.coverage) verify(scope,record.coverage);
    }
    const ready=await until(()=>readyUpdate(folder,record.id),'HOT_START_TIMEOUT',timeout);
    requireThat(ready.healthy===true && ready.id===record.id && ready.sha256===record.sha256,'HOT_START_FAILED');
    await checkTree();
    requireThat(revision===record.revision && build(target)===revision && topology(folder)===record.expected,'HOT_START_CHANGED');
    finishUpdate(folder,record,ready,()=>writerOwner(folder));
    return {...plan,action:'upgrade',from:record.from,dryRun:false,hot:true,phase:'ready',prior:old,revision,...(record.repair && {repair:record.repair}),
      ...(onlineMemory && {memory:{...record.onlineMemory.summary,status:'ACTIVE',digest:record.onlineMemory.input}}),
      persistent:record.baseline,backups:[record.first,record.second,...(record.coverage?[record.coverage]:[]),
        ...(onlineMemory && record.onlineMemory.stopped.name!==record.second.name?[record.onlineMemory.stopped]:[])]};
  } finally {unlock?.();}
}
