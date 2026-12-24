// Local operator / workbench rendezvous. No HTTP, project configuration,
// database writes, or user-supplied paths. The runtime never opens backups.
import {watch,readFileSync,writeFileSync,renameSync,unlinkSync,openSync,closeSync,fsyncSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import {privateDir,privateFile,exists,databaseExists,attentionCount,acquireHandover} from './town-maintenance.mjs';

const journal='hot-update.json';
const validId=id=>typeof id==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
const requireValid=ok=>{if(!ok) throw Error('INVALID_HANDOVER');};
function read(folder,name) {
  const path=join(folder,name);
  if (!exists(path)) return null;
  privateDir(folder);
  requireValid(privateFile(path).size<4096);
  const result=JSON.parse(readFileSync(path,'utf8'));
  requireValid(result && typeof result==='object');
  return result;
}
function persist(folder,name,value) {
  privateDir(folder);
  const path=join(folder,name);
  if (exists(path)) privateFile(path);
  if (value===null) unlinkSync(path);
  else {
    const tmp=join(folder,`.handover-${randomUUID()}`);
    writeFileSync(tmp,JSON.stringify(value),{mode:0o600,flag:'wx',flush:true});
    renameSync(tmp,path);
  }
  const fd=openSync(folder,'r');
  try {fsyncSync(fd);} finally {closeSync(fd);}
}
const matches=(re,value)=>typeof value==='string' && re.test(value);
const hash=value=>matches(/^[a-f0-9]{64}$/,value);
const build=value=>matches(/^[a-f0-9]{8,64}$/,value);
const version=value=>matches(/^\d+\.\d+\.\d+$/,value);
const batch=value=>value?.status==='verified' && hash(value.sha256) && Number.isSafeInteger(value.worlds) &&
  value.worlds>=0 && typeof value.name==='string' && value.name.endsWith('.universe.ema') &&
  validId(value.name.slice(0,-'.universe.ema'.length));
function validate(record) {
  if (record===null) return null;
  requireValid(validId(record?.id) && version(record.from) && version(record.to) && record.from!==record.to &&
    build(record.prior) && hash(record.sha256) && batch(record.first));
  if (record.phase==='hold') requireValid(!('second' in record || 'revision' in record || 'expected' in record));
  else {
    requireValid(record.phase==='start' && batch(record.second) && record.second.name!==record.first.name &&
      build(record.revision) && record.revision!==record.prior && hash(record.expected) &&
      ['attention','unknown','review'].every(key=>Number.isSafeInteger(record.baseline?.[key]) && record.baseline[key]>=0));
    if (record.coverage) requireValid(batch(record.coverage) && record.coverage.worlds===record.second.worlds &&
      record.coverage.worlds>record.first.worlds && record.coverage.name!==record.second.name);
    else requireValid(record.second.worlds===record.first.worlds);
  }
  return record;
}
export function pendingUpdate(folder) {return validate(read(folder,journal));}
export function saveUpdate(folder,record) {persist(folder,journal,validate(record));}
const receipt=id=>{requireValid(validId(id));return `hot-ready-${id}.json`;};
export function readyUpdate(folder,id) {return read(folder,receipt(id));}
export function clearReady(folder,id) {persist(folder,receipt(id),null);}

// A crashed installer leaves an explicit hold. A re-run can finish the same
// handoff. No timer, stale-lock deletion or maintenance timeout grants access.
export async function waitForUpdate(folder,version,signal) {
  signal?.throwIfAborted();
  const check=()=>{
    const record=pendingUpdate(folder);
    if (!record) return null;
    requireValid(record.to===version);
    return record.phase==='start'?record:false;
  };
  const first=check();
  if (first!==false) return first;
  return new Promise((resolve,reject)=>{
    const watcher=watch(folder,{persistent:false},poll);
    const abort=()=>finish(signal.reason);
    function finish(error,record) {
      watcher.close();signal?.removeEventListener('abort',abort);
      if (error) reject(error);else resolve(record);
    }
    function poll() {
      try {
        const record=check();
        requireValid(record!==null);
        if (record) finish(null,record);
      }
      catch(error){finish(error);}
    }
    watcher.once('error',finish);signal?.addEventListener('abort',abort,{once:true});
    if (signal?.aborted) abort();else poll();
  });
}
// Multiple reloads can share a Penguin PID. Serialize the last live check
// with both receipt replacement and disposal, and bind it to one module.
function transition(folder,fn) {
  const unlock=acquireHandover(folder);
  try {return fn();} finally {unlock();}
}
export function confirmUpdate(folder,record,healthy) {
  const bootId=randomUUID();
  requireValid(JSON.stringify(persistentHealth(folder))===JSON.stringify(record.baseline));
  transition(folder,()=>{
    const live=pendingUpdate(folder);
    requireValid(live?.id===record.id && live.phase==='start' && live.sha256===record.sha256);
    persist(folder,receipt(record.id),{id:record.id,sha256:record.sha256,pid:process.pid,bootId,healthy:healthy===true});
  });
  return ()=>transition(folder,()=>{
    if (readyUpdate(folder,record.id)?.bootId===bootId) clearReady(folder,record.id);
  });
}
export function finishUpdate(folder,record,ready,owner) {
  transition(folder,()=>{
    const live=pendingUpdate(folder),now=readyUpdate(folder,record.id);
    requireValid(live?.phase==='start' && live.id===record.id && live.sha256===record.sha256 &&
      validId(ready.bootId) && now?.bootId===ready.bootId && now.id===record.id && now.sha256===record.sha256 &&
      now.healthy===true && now.pid===ready.pid && now.pid===owner());
    saveUpdate(folder,null);clearReady(folder,record.id);
  });
}

// Compare the stopped registry with the new owner's actual run generations.
// Retain only a digest. No clock, message, or prompt belongs in this journal.
export function topology(folder,next=false) {
  const file=join(folder,'universe.sqlite');
  requireValid(databaseExists(file));
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    const worlds=db.prepare(`SELECT worldInstanceId,databaseId,mode,revision,runGeneration,lifecycle
      FROM world_registry ORDER BY worldInstanceId`).all();
    if (next) for (const row of worlds) if (row.mode!=='archived') row.runGeneration++;
    return createHash('sha256').update(JSON.stringify(worlds)).digest('hex');
  } finally {db.close();}
}

// Recheck after acquiring the writer. A delayed or duplicate module may have
// waited across an entire handoff while another module owned the lock.
export function checkHandover(folder,record) {
  if (!record) {requireValid(!pendingUpdate(folder));return;}
  return transition(folder,()=>admit(folder,record));
}
function admit(folder,record) {
  const live=pendingUpdate(folder);
  requireValid(record && live?.phase==='start' && live.id===record.id && live.sha256===record.sha256 &&
    live.expected===record.expected && JSON.stringify(persistentHealth(folder))===JSON.stringify(live.baseline));
  // All generations advance in one registry transaction. The receipt may
  // still be pending if the module exited immediately after that commit.
  const committed=topology(folder)===live.expected;
  requireValid(committed || topology(folder,true)===live.expected);
  if (readyUpdate(folder,live.id)) clearReady(folder,live.id);
  return committed?'resume':'advance';
}

// Compare historical terminal failures and unresolved fees without clearing
// them. The archive and startup also check ledger correspondence separately.
export function persistentHealth(folder) {
  function inspect(file,read) {
    requireValid(databaseExists(file));
    const db=new DatabaseSync(file,{readOnly:true});
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
      return read(db);
    } finally {db.close();}
  }
  return inspect(join(folder,'universe.sqlite'),db=>{
    const {review}=db.prepare('SELECT review FROM app_budget WHERE singleton=1').get();
    const {unknown}=db.prepare("SELECT count(*) unknown FROM universe_attempts WHERE state='unknown'").get();
    let attention=0;
    for (const {worldInstanceId:id} of db.prepare('SELECT worldInstanceId FROM world_registry').all()) {
      let path=folder;
      if (id!=='seaside-town-1') {
        requireValid(validId(id));
        privateDir(join(folder,'worlds'));
        path=join(folder,'worlds',id);privateDir(path);
      }
      attention+=inspect(join(path,'town.sqlite'),attentionCount);
    }
    return {attention,unknown,review};
  });
}
