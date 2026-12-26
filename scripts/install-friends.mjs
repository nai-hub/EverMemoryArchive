import {resolve} from 'node:path';
import {root,projectId,agentId,sdkPath,folder} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import {parseOptions,release,readBundle} from './friends-release.mjs';

const args=process.argv.slice(2);
const hot=args.includes('--hot'),migrateMemory=args.includes('--migrate-memory');
const repair=args.includes('--repair-replace');
if ((hot || migrateMemory || repair) && (!hot || repair && migrateMemory || new Set(args).size!==args.length ||
    args.some(x=>!['--','--hot','--migrate-memory','--repair-replace','--apply'].includes(x)))) throw Error('Use --hot [--migrate-memory | --repair-replace] [--apply]');
const options=parseOptions(args.filter(x=>x!=='--hot' && x!=='--migrate-memory' && x!=='--repair-replace'));
if (repair) Object.assign(options,{repairChange:process.env.EMA_REPAIR_CHANGE??'',repairApproval:process.env.EMA_REPAIR_APPROVAL});
if (migrateMemory) Object.assign(options,{migrateMemory,memoryApproval:process.env.EMA_MEMORY_APPROVAL});
const bundle=readBundle(resolve(import.meta.dirname,'../dist'));
const sdk=await import(sdkPath);
const install=hot?(await import('./hot-friends.mjs')).hotRelease:release;
const result=await install({sdk,root,projectId,agentId,folder,bundle,...options,
  async withMaintenance(folder,fn,mode) {
    const {withMaintenance}=await import('../src/town-maintenance.mjs');
    return withMaintenance(folder,fn,mode);
  }});
console.log(JSON.stringify(result));
