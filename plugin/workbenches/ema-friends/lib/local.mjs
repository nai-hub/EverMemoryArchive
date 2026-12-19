import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {lstatSync,mkdirSync,realpathSync} from 'node:fs';

// Penguin gates this shared installation by login and project membership.
export const root=resolve(process.env.PENGUIN_HOME??join(homedir(),'.penguin/data'));
export const projectId='default_project',agentId='ema_leader';
export const sdkPath=join(resolve(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib')),
  'node_modules/@prismshadow/penguin-core/dist/index.js');
const scope=createHash('sha256').update(JSON.stringify([root,projectId,agentId])).digest('hex').slice(0,24);
export const folder=join(homedir(),'.local/share/ema-friends',scope);
export function localArchive() {
  mkdirSync(folder,{recursive:true,mode:0o700});
  const privatePath=path=>{
    const stat=lstatSync(path);
    if (stat.mode&0o077 || stat.uid!==process.getuid() || realpathSync(path)!==path ||
        (path===folder?!stat.isDirectory():!stat.isFile() || stat.nlink!==1)) throw Error('UNSAFE_ARCHIVE');
  };
  privatePath(folder);
  const file=join(folder,'town.sqlite');
  for (const path of [file,`${file}-wal`,`${file}-shm`,`${file}-journal`]) {
    if (lstatSync(path,{throwIfNoEntry:false})) privatePath(path);
  }
  function authorized() {
    try {
      privatePath(folder);privatePath(file);
      return true;
    } catch {return false;}
  }
  return {file,authorized};
}
