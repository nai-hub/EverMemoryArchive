// Preview only unless the operator supplies the precise reviewed digest.
// The live database is always read-only here. Only the next sole writer can apply.
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {folder,projectId,localArchive} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
import {previewTownUpgrade,previewM2M3Upgrade,previewChatUpgrade,previewMemoryUpgrade,previewLivingUpgrade,previewEntitiesUpgrade,previewEcologyUpgrade,previewCraftUpgrade,cutoverSeconds} from '../src/town-upgrade.mjs';
import {protectTown,recoverTown} from '../src/town-archive.mjs';
import {privateFile} from '../src/town-maintenance.mjs';
const args=process.argv.slice(2);
const craft=args[0]==='--craft';
const ecology=!craft && args[0]==='--ecology';
const entities=!craft && !ecology && args[0]==='--entities';
const living=!craft && !ecology && !entities && args[0]==='--living';
const memory=!craft && !ecology && !entities && !living && args[0]==='--memory';
const chat=!craft && !ecology && !entities && !living && !memory && args[0]==='--chat';
const scene=!craft && !ecology && !entities && !living && !memory && !chat && args[0]==='--m2-m3';
if (craft || ecology || entities || living || memory || chat || scene) args.shift();
let cutover;
if (scene && args[0]==='--cutover') {
  args.shift();const from=args.shift();
  if (from==='now' && !args.length) cutover='now';
  else if (/^\d+$/.test(from)) cutover=Number(from);
  else throw Error('USAGE');
}
if (args.length && (args.length!==2 || args[0]!=='--stage' || !/^[a-f0-9]{64}$/.test(args[1]))) throw Error('USAGE');
const {file}=localArchive();
const scope={projectId,worldInstanceId:'seaside-town-1'};
function inspect() {
  privateFile(file);
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    if (cutover==='now') cutover=db.prepare('SELECT tick FROM world_clock').get().tick;
    return craft?previewCraftUpgrade({db,...scope,world}):ecology?previewEcologyUpgrade({db,...scope,world}):entities?previewEntitiesUpgrade({db,...scope,world}):living?previewLivingUpgrade({db,...scope,world}):memory?previewMemoryUpgrade({db,...scope,authorizeTools:true}):chat?previewChatUpgrade({db,...scope,authorizeTools:true}):scene?previewM2M3Upgrade({db,...scope,world,authorizeTools:true,cutover}):previewTownUpgrade({db,...scope,world});
  } finally {db.close();}
}
const plan=inspect();
const {status,approval}=plan;
if (status==='applied') console.log(JSON.stringify({status,approval}));
else {
  const summary=craft
    ? {approval,actors:plan.actors.map(({personaId,permissionVersion,previewDigest})=>({...(personaId && {personaId}),permissionVersion,...(previewDigest && {previewDigest})})),facilities:plan.facilities.map(f=>f.id),items:plan.items.map(i=>i.id),catalog:'ema-tools/6'}
    : ecology
    ? {approval,places:plan.places.length,sources:plan.sources.length,catalog:'ema-tools/5'}
    : entities
    ? {approval,needsMigration:plan.needsMigration,entities:plan.entities.length,depleted:plan.depletedCount,catalog:'ema-tools/5'}
    : living
    ? {approval,needsDdlMigration:plan.needsDdlMigration,facilities:plan.facilities.map(({id,name,placeId,template})=>({id,name,placeId,template})),catalog:'ema-tools/5'}
    : {approval,actors:plan.actors.map(({personaId,permissionVersion,previewDigest})=>({...(personaId && {personaId}),permissionVersion,previewDigest})),
      ...(memory?{added:['remember'],catalog:'ema-tools/5'}
        :chat?{added:['readChat','readRoom','sendChat'],catalog:'ema-tools/4',backfill:plan.backfill.length}
        :{bookmarks:plan.bookmarks.length,...(scene?{added:['focus'],catalog:'ema-tools/3',rule:plan.toRule,
          ...(cutover!==undefined && {cutover,through:cutover+cutoverSeconds}),
          soloIntentions:plan.intentions.length,bodies:plan.bodies.length,activities:plan.activities.length,facilities:plan.facilities.length,sights:plan.sights.length}
          :{added:['open','close','use'],catalog:'ema-tools/2',places:plan.places.length,objects:plan.objects.length})})};
  if (!args.length) console.log(JSON.stringify({...summary,status:'preview'}));
  else {
    if (approval!==args[1]) throw Error('STALE_UPGRADE');
    const backup=await protectTown({folder,...scope});
    if (recoverTown({folder,...scope,name:backup.name}).status!=='verified' || inspect().approval!==approval) throw Error('STALE_UPGRADE');
    writeFileSync(join(folder,craft?'seaside-r13-craft.json':ecology?'seaside-r13-ecology.json':entities?'seaside-r13-entities.json':living?'seaside-r13-living.json':memory?'seaside-r12-memory.json':chat?'seaside-r11-chat.json':scene?(cutover===undefined?'seaside-m2-m3.json':'seaside-m2-m3-058.json'):'seaside-life-054.json'),JSON.stringify({approval,cutover,expires:Date.now()+300000}),{flag:'wx',mode:0o600,flush:true});
    console.log(JSON.stringify({...summary,status:'staged',backup:backup.name}));
  }
}
