// Preview only unless the operator supplies the precise reviewed digest.
// The live database is always read-only here. Only the next sole writer can apply.
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {folder,projectId,localArchive} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
import {previewTownUpgrade} from '../src/town-upgrade.mjs';
import {protectTown,recoverTown} from '../src/town-archive.mjs';
import {privateFile} from '../src/town-maintenance.mjs';
const args=process.argv.slice(2);
if (args.length && (args.length!==2 || args[0]!=='--stage' || !/^[a-f0-9]{64}$/.test(args[1]))) throw Error('USAGE');
const {file}=localArchive();
const scope={projectId,worldInstanceId:'seaside-town-1'};
function inspect() {
  privateFile(file);
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    return previewTownUpgrade({db,...scope,world});
  } finally {db.close();}
}
const plan=inspect();
const {status,approval}=plan;
if (status==='applied') console.log(JSON.stringify({status,approval}));
else {
  const summary={approval,actors:plan.actors.map(({permissionVersion,previewDigest})=>({permissionVersion,previewDigest})),
    added:['open','close','use'],catalog:'ema-tools/2',bookmarks:plan.bookmarks.length,places:plan.places.length,objects:plan.objects.length};
  if (!args.length) console.log(JSON.stringify({...summary,status:'preview'}));
  else {
    if (approval!==args[1]) throw Error('STALE_UPGRADE');
    const backup=await protectTown({folder,...scope});
    if (recoverTown({folder,...scope,name:backup.name}).status!=='verified' || inspect().approval!==approval) throw Error('STALE_UPGRADE');
    writeFileSync(join(folder,'seaside-life-054.json'),JSON.stringify({approval,expires:Date.now()+300000}),{flag:'wx',mode:0o600,flush:true});
    console.log(JSON.stringify({...summary,status:'staged',backup:backup.name}));
  }
}
