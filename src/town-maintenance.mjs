import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {lstatSync,mkdirSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';

export function privateDir(path,create=false) {
  if (create) mkdirSync(path,{recursive:true,mode:0o700});
  const stat=lstatSync(path);
  if (!stat.isDirectory() || realpathSync(path)!==path || stat.uid!==process.getuid() || stat.mode&0o077) throw Error('UNSAFE_DIRECTORY');
}
export function privateFile(path) {
  const stat=lstatSync(path);
  if (!stat.isFile() || stat.nlink!==1 || stat.uid!==process.getuid() || stat.mode&0o077 || realpathSync(path)!==path) throw Error('UNSAFE_FILE');
  return stat;
}
export const exists=path=>!!lstatSync(path,{throwIfNoEntry:false});

// A dedicated SQLite lock, independent of town transactions. Process death
// releases it without trusting a PID file or a timeout. Never unlink this file.
function acquireLock(folder,name,busy) {
  privateDir(folder,true);
  const path=join(folder,name);
  if (!exists(path)) {
    try {writeFileSync(path,'',{mode:0o600,flag:'wx'});} catch(e) {if(e.code!=='EEXIST') throw e;}
  }
  privateFile(path);
  const lock=new DatabaseSync(path,{timeout:0});
  try {lock.exec('PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE');}
  catch {lock.close();throw Error(busy);}
  return ()=>{if (lock.isOpen) lock.close();};
}

export const acquireWriter=folder=>acquireLock(folder,'writer.lock','WRITER_BUSY');

// Check sidecars before SQLite can follow them, even for read-only previews.
export function databaseExists(file) {
  const present=exists(file);
  if (present) privateFile(file);
  for (const suffix of ['-wal','-shm','-journal']) if (exists(file+suffix)) {
    if (!present) throw Error('ORPHAN_DATABASE');
    privateFile(file+suffix);
  }
  return present;
}

// Loss of a registry must not silently select the old single-file backup path.
export function archiveLayout(folder) {
  if (!exists(folder)) return 'empty';
  privateDir(folder);
  const file=join(folder,'town.sqlite'),worlds=join(folder,'worlds');
  const root=databaseExists(file),registered=databaseExists(join(folder,'universe.sqlite'));
  if (exists(worlds)) privateDir(worlds);
  if (registered) return 'universe';
  if (exists(join(folder,'universe-backups')) || (exists(worlds) && readdirSync(worlds).length)) throw Error('MISSING_REGISTRY');
  if (root) {
    const db=new DatabaseSync(file,{readOnly:true});
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name IN ('town_presence','town_pause')").get()) throw Error('MISSING_REGISTRY');
    } finally {db.close();}
    return 'legacy';
  }
  if (['backups','recovery.key','recovery.sha256'].some(name=>exists(join(folder,name)))) throw Error('MISSING_DATABASE');
  return 'empty';
}

// Online legacy exchanges keep their existing read-only snapshot path. A
// registered installation needs the host lock through the entire cutover.
export async function withMaintenance(folder,change,{online=false}={}) {
  const unlock=acquireLock(folder,'release.lock','RELEASE_BUSY');
  let release;
  try {
    const scope={folder,projectId:'default_project'};
    if (exists(join(folder,'universe.sqlite'))) {
      const {protectUniverse}=await import('./town-archive.mjs');
      return await protectUniverse(scope,change);
    }
    if (!online) release=acquireWriter(folder);
    const layout=archiveLayout(folder);
    if (layout==='universe') throw Error('STALE_BATCH');
    let backup;
    if (layout==='legacy') {
      const {protectTown}=await import('./town-archive.mjs');
      backup=await protectTown({...scope,worldInstanceId:'seaside-town-1'});
    } else if (online) throw Error('MISSING_DATABASE');
    if (archiveLayout(folder)!==layout) throw Error('STALE_BATCH');
    return await change(backup);
  } finally {
    try {release?.();} finally {unlock();}
  }
}
