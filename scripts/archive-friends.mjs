import {folder,projectId} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import {protectTown,recoverTown,protectUniverse,verifyUniverse,recoverUniverse} from '../src/town-archive.mjs';
import {archiveLayout} from '../src/town-maintenance.mjs';
import {join} from 'node:path';
const args=process.argv.slice(2);
if (args[0]==='--') args.shift();
const [command,name,target,flag]=args;
const scope={folder,projectId,worldInstanceId:'seaside-town-1'};
try {
  let result;
  if (command==='backup' && args.length===1) result=await (archiveLayout(folder)==='universe'?protectUniverse:protectTown)(scope);
  else if (command==='backup' && args.length===2 && name==='--passage') result=await protectUniverse({...scope,passage:true});
  else if (command==='verify' && args.length===2 && name!=='--passage') {
    const batch=name.endsWith('.universe.ema') || name.endsWith('.passage.ema');
    result=(batch?verifyUniverse:recoverTown)({...scope,name});
  } else if (command==='restore' && name!=='--passage' && !name?.endsWith('.passage.ema') && /^[a-zA-Z0-9_-]{1,48}$/.test(target??'') &&
    (args.length===3 || args.length===4 && flag==='--apply')) {
    result=(name.endsWith('.universe.ema')?recoverUniverse:recoverTown)({...scope,name,target:join(folder,'restored-'+target),apply:flag==='--apply'});
  } else throw Error('USAGE');
  console.log(JSON.stringify(result));
} catch (e) {
  console.error(e.message==='USAGE'?'pnpm friends:archive backup [--passage] | verify <name.ema> | restore <name.ema> <label> [--apply]':
    /^[A-Z_]+$/.test(e.message)?e.message:'ARCHIVE_UNAVAILABLE');
  process.exitCode=1;
}
