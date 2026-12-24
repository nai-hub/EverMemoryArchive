// Local operator only. The ordinary release function is the only code publisher.
import {randomUUID} from 'node:crypto';
import {readFileSync,lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {release} from './friends-release.mjs';
import {archiveLayout,exists,privateFile,acquireRelease} from '../src/town-maintenance.mjs';
import {protectUniverse,previewUniverseBackup,verifyUniverse} from '../src/town-archive.mjs';
import {pendingUpdate,saveUpdate,readyUpdate,finishUpdate,topology,persistentHealth} from '../src/hot-update.mjs';

const requireThat=(valid,code)=>{if (!valid) throw Error(code);};
const compatible=new Set(['0.6.12']); // Certified forward predecessors only.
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
function verify(scope,record) {
  requireThat(record?.name?.endsWith('.universe.ema'),'INVALID_HANDOVER');
  const batch=verifyUniverse({...scope,name:record.name});
  requireThat(batch.status==='verified' && batch.sha256===record.sha256 && batch.members.length===record.worlds,'HOT_BACKUP_MISMATCH');
  return batch;
}

export async function hotRelease({sdk,root,projectId,agentId,bundle,folder,apply=false},{timeout=120000}={}) {
  const scope={folder,projectId};
  const base=sdk.workbenchesDir(root,projectId,agentId),target=join(base,'ema-friends');
  const enabled=()=>requireThat(!exists(join(base,'.disabled')) && !exists(join(target,'.disabled')),'WORKBENCH_DISABLED');
  const params={sdk,root,projectId,agentId,bundle,folder,hot:true};
  const inspect=()=>release(params);
  requireThat(archiveLayout(folder)==='universe','MISSING_REGISTRY');
  const unlock=apply?acquireRelease(folder):null;
  try {
    enabled();
    const plan=await inspect();
    let record=pendingUpdate(folder);
    const installed=plan.action==='verify';
    requireThat(!plan.requiresHostStopped && (!plan.recoverStateLink || record?.phase==='hold') && (installed ||
      (plan.action==='upgrade' && compatible.has(plan.from))),'HOT_INCOMPATIBLE');
    if (record) requireThat(record.to===plan.to && record.sha256===plan.sha256 && compatible.has(record.from) &&
      (installed?plan.rollbackVersion===record.from:plan.from===record.from && record.phase==='hold'),'HOT_SCOPE_CHANGED');
    const previousWriter=installed?null:writerOwner(folder);
    const old=record?.prior??build(target);
    requireThat(old,'HOT_BUILD_MISSING');
    if (!apply || (installed && !record)) return {...plan,hot:true,persistent:persistentHealth(folder),phase:record?.phase??(installed?'current':'preview'),revision:old};
    if (!installed) {
      // No exchange can happen without a verified first batch. A retry before
      // publication takes a fresh cut, never reuses a stale point in time.
      const first=brief(await previewUniverseBackup(scope));
      verify(scope,first);
      enabled();
      requireThat(build(target)===old && writerOwner(folder)===previousWriter,'HOT_SCOPE_CHANGED');
      record={id:randomUUID(),phase:'hold',prior:old,from:plan.from,to:plan.to,sha256:plan.sha256,first};
      saveUpdate(folder,record);
    }
    if (!installed || plan.recoverStateLink) {
      if (installed) verify(scope,record.first);
      await release({...params,apply:true,expectedPlan:plan,
        async withMaintenance(path,change,mode) {
          requireThat(path===folder && (mode.online || (installed && plan.recoverStateLink)) && pendingUpdate(folder)?.id===record.id,'HOT_INCOMPATIBLE');
          enabled();
          if (!installed) requireThat(writerOwner(folder)===previousWriter && build(target)===old,'HOT_SCOPE_CHANGED');
          await change();
        }});
    }
    // A crash after atomic exchange is resumed here; never exchange twice.
    async function checkTree() {
      enabled();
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
            const final=verify(scope,second);
            const contains=(a,b)=>a.databaseId===b.databaseId && a.name!==b.name &&
              a.members.every(m=>b.members.some(n=>m.worldInstanceId===n.worldInstanceId && m.databaseId===n.databaseId));
            requireThat(contains(first,final),'HOT_SCOPE_CHANGED');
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
            record={...record,phase:'start',second,revision,baseline:persistentHealth(folder),expected:topology(folder,true)};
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
      if (record.coverage) verify(scope,record.coverage);
    }
    const ready=await until(()=>readyUpdate(folder,record.id),'HOT_START_TIMEOUT',timeout);
    requireThat(ready.healthy===true && ready.id===record.id && ready.sha256===record.sha256,'HOT_START_FAILED');
    await checkTree();
    requireThat(revision===record.revision && build(target)===revision && topology(folder)===record.expected,'HOT_START_CHANGED');
    finishUpdate(folder,record,ready,()=>writerOwner(folder));
    return {...plan,action:'upgrade',from:record.from,dryRun:false,hot:true,phase:'ready',prior:old,revision,
      persistent:record.baseline,backups:[record.first,record.second,...(record.coverage?[record.coverage]:[])]};
  } finally {unlock?.();}
}
