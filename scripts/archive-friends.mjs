import {folder,projectId} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import {protectTown,recoverTown} from '../src/town-archive.mjs';
import {join} from 'node:path';
const args=process.argv.slice(2);
if (args[0]==='--') args.shift();
const [command,name,target,flag]=args;
const scope={folder,projectId,worldInstanceId:'seaside-town-1'};
try {
  let result;
  if (command==='backup' && args.length===1) result=await protectTown(scope);
  else if (command==='verify' && args.length===2) result=recoverTown({...scope,name});
  else if (command==='restore' && /^[a-zA-Z0-9_-]{1,48}$/.test(target??'') &&
    (args.length===3 || args.length===4 && flag==='--apply')) {
    result=recoverTown({...scope,name,target:join(folder,'restored-'+target),apply:flag==='--apply'});
  } else throw Error('USAGE');
  console.log(JSON.stringify(result));
} catch (e) {
  console.error(e.message==='USAGE'?'pnpm friends:archive backup | verify <name.ema> | restore <name.ema> <label> [--apply]':
    /^[A-Z_]+$/.test(e.message)?e.message:'ARCHIVE_UNAVAILABLE');
  process.exitCode=1;
}
