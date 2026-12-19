import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {lstatSync,mkdirSync,realpathSync,writeFileSync} from 'node:fs';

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

// Only compatible code exchanges can proceed while the running service owns
// writer.lock. Both service generations must acquire that same lock to start.
export async function withMaintenance(folder,change,{online=false}={}) {
  const unlock=acquireLock(folder,'release.lock','RELEASE_BUSY');
  let release;
  try {
    if (!online) release=acquireWriter(folder);
    const file=join(folder,'town.sqlite');
    if (exists(file)) {
      const {protectTown}=await import('./town-archive.mjs');
      await protectTown({folder,projectId:'default_project',worldInstanceId:'seaside-town-1'});
    } else if (['-wal','-shm','-journal'].some(s=>exists(file+s))) throw Error('ORPHAN_DATABASE');
    else if (online) throw Error('MISSING_DATABASE');
    return await change();
  } finally {
    try {release?.();} finally {unlock();}
  }
}
