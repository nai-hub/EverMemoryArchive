import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';

// A single local installation. Project web membership alone does not grant
// access to the owner's personal workbench. No pairing data in exported files.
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
  const code=join(folder,'owner.pair');
  if (!lstatSync(code,{throwIfNoEntry:false})) writeFileSync(code,randomBytes(24).toString('base64url'),{mode:0o600,flag:'wx'});
  privatePath(code);
  const pair=readFileSync(code,'ascii');
  if (!/^[\w-]{32}$/.test(pair)) throw Error('INVALID_PAIR');
  const file=join(folder,'solo.sqlite');
  for (const path of [file,`${file}-wal`,`${file}-shm`,`${file}-journal`]) {
    if (lstatSync(path,{throwIfNoEntry:false})) privatePath(path);
  }
  return {pair,file};
}
