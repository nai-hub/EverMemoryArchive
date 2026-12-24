import {resolve} from 'node:path';
import {root,projectId,agentId,sdkPath,folder} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import {parseOptions,release,readBundle} from './friends-release.mjs';

const args=process.argv.slice(2);
const hot=args.includes('--hot');
if (hot && (args.filter(x=>x==='--hot').length!==1 || args.some(x=>!['--','--hot','--apply'].includes(x)))) throw Error('Use --hot [--apply]');
const options=parseOptions(args.filter(x=>x!=='--hot'));
const bundle=readBundle(resolve(import.meta.dirname,'../dist'));
const sdk=await import(sdkPath);
const install=hot?(await import('./hot-friends.mjs')).hotRelease:release;
const result=await install({sdk,root,projectId,agentId,folder,bundle,...options,
  async withMaintenance(folder,fn,mode) {
    const {withMaintenance}=await import('../src/town-maintenance.mjs');
    return withMaintenance(folder,fn,mode);
  }});
console.log(JSON.stringify(result));
