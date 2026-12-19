import {resolve} from 'node:path';
import {root,projectId,agentId,sdkPath,folder} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import {parseOptions,release,readBundle} from './friends-release.mjs';

const options=parseOptions(process.argv.slice(2));
const bundle=readBundle(resolve(import.meta.dirname,'../dist'));
const sdk=await import(sdkPath);
const result=await release({sdk,root,projectId,agentId,folder,bundle,...options,
  async withMaintenance(folder,fn,mode) {
    const {withMaintenance}=await import('../src/town-maintenance.mjs');
    return withMaintenance(folder,fn,mode);
  }});
console.log(JSON.stringify(result));
