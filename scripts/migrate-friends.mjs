// Operator-only. A migration approval is independent of package publication.
import {resolve} from 'node:path';
import {readBundle,holdMemory} from './friends-release.mjs';
import {pendingUpdate} from '../src/hot-update.mjs';
import {folder,projectId,root,agentId,sdkPath} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import {inspectInstallation,verifyUniverse} from '../src/town-archive.mjs';
import {withMaintenance} from '../src/town-maintenance.mjs';
import {previewMemory,migrateMemory} from '../src/soul-migration.mjs';

const scope={folder,projectId};
const check=(ok,code)=>{if (!ok) throw Error(code);};
function preview() {
  check(inspectInstallation(scope).layout==='universe','REGISTERED_INSTALL_REQUIRED');
  const plan=previewMemory(scope);
  check(/^[a-f0-9]{64}$/.test(plan?.digest),'INVALID_MEMORY_PLAN');
  return plan;
}
async function main(args) {
  if (args[0]==='--') args.shift();
  if (!args.length) return {...preview(),dryRun:true};
  const [apply,stopped,expectedDigest]=args;
  check(args.length===3 && apply==='--apply' && stopped==='--host-stopped' && /^[a-f0-9]{64}$/.test(expectedDigest),'USAGE');
  check(process.env.EMA_MEMORY_APPROVAL===expectedDigest,'MEMORY_APPROVAL_REQUIRED');
  const plan=preview();check(plan.digest===expectedDigest,'STALE_MEMORY_PLAN');
  if (plan.status==='ACTIVE') return plan;
  check(plan.ready,'NEEDS_ATTENTION');
  const pending=pendingUpdate(folder);
  const sdk=await import(sdkPath),bundle=readBundle(resolve(import.meta.dirname,'../dist'));
  return withMaintenance(folder,async batch=>{
    check(batch?.name?.endsWith('.universe.ema'),'REGISTERED_INSTALL_REQUIRED');
    const verified=verifyUniverse({...scope,name:batch.name,current:true});
    check(verified.status==='verified' && verified.sha256===batch.sha256,'STALE_BATCH');
    check(preview().digest===expectedDigest,'STALE_MEMORY_PLAN');
    const backup=batch;
    await holdMemory({...scope,sdk,root,agentId,bundle,backup,expectedDigest});
    const result=await migrateMemory({...scope,expectedDigest,backup,locksHeld:true});
    return {dryRun:false,name:backup.name,sha256:backup.sha256,digest:expectedDigest,status:result?.status};
  },{memoryHold:pending?.id});
}
try {console.log(JSON.stringify(await main(process.argv.slice(2))));}
catch (error) {
  console.error(error.message==='USAGE'?'node scripts/migrate-friends.mjs [--apply --host-stopped <digest>]':
    /^[A-Z_]+$/.test(error.message)?error.message:'MEMORY_MIGRATION_UNAVAILABLE');
  process.exitCode=1;
}
