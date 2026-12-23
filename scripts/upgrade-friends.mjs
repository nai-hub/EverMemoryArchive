// Preview only unless the operator supplies the precise reviewed digest.
// The live database is always read-only here. Only the next sole writer can apply.
import {backup as sqliteBackup, DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chmodSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {folder,projectId} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import world from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
import {previewTownUpgrade,previewM2M3Upgrade,previewChatUpgrade,previewMemoryUpgrade,previewLivingUpgrade,previewEntitiesUpgrade,applyEntitiesUpgrade,previewEcologyUpgrade,applyEcologyUpgrade,previewCraftUpgrade,previewCulinaryUpgrade,previewMemoryDedupeUpgrade,previewPerceptionUpgrade,cutoverSeconds} from '../src/town-upgrade.mjs';
import {inspectInstallation,recoverTown} from '../src/town-archive.mjs';
import {exists,privateDir,privateFile,withMaintenance} from '../src/town-maintenance.mjs';
const args=process.argv.slice(2);
const memoryDedupe=args[0]==='--memory-dedupe';
const perception=!memoryDedupe && args[0]==='--perception';
const culinary=!memoryDedupe && !perception && args[0]==='--culinary';
const craft=!culinary && args[0]==='--craft';
const ecology=!culinary && !craft && args[0]==='--ecology';
const entities=!culinary && !craft && !ecology && args[0]==='--entities';
const living=!culinary && !craft && !ecology && !entities && args[0]==='--living';
const memory=!culinary && !craft && !ecology && !entities && !living && args[0]==='--memory';
const chat=!culinary && !craft && !ecology && !entities && !living && !memory && args[0]==='--chat';
const scene=!culinary && !craft && !ecology && !entities && !living && !memory && !chat && args[0]==='--m2-m3';
if (memoryDedupe || perception || culinary || craft || ecology || entities || living || memory || chat || scene) args.shift();
let cutover;
if (scene && args[0]==='--cutover') {
  args.shift();const from=args.shift();
  if (from==='now' && !args.length) cutover='now';
  else if (/^\d+$/.test(from)) cutover=Number(from);
  else throw Error('USAGE');
}
if (args.length && (args.length!==2 || args[0]!=='--stage' || !/^[a-f0-9]{64}$/.test(args[1]))) throw Error('USAGE');
const file=join(folder,'town.sqlite');
const scope={projectId,worldInstanceId:'seaside-town-1'};
const hasTable=(db,name)=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
function approved(feature) {
  const request=join(folder,feature+'.json');
  if (!exists(request)) return;
  if (privateFile(request).size>512) throw Error('INVALID_UPGRADE');
  const {approval,expires}=JSON.parse(readFileSync(request,'utf8'));
  const now=Date.now();
  if (Number.isSafeInteger(expires) && expires>now && expires<=now+300000 && /^[a-f0-9]{64}$/.test(approval)) return approval;
}
async function inspect() {
  privateFile(file);
  const db=new DatabaseSync(file,{readOnly:true});
  let tempDir;
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    if (cutover==='now') cutover=db.prepare('SELECT tick FROM world_clock').get().tick;
    if (culinary || ecology || craft) {
      const hasEntities=hasTable(db,'world_entities');
      const hasEcology=hasTable(db,'town_environment_config') && db.prepare('SELECT enabled FROM town_environment_config WHERE singleton=1').get()?.enabled===1;
      const entitiesApproval=hasEntities?null:approved('seaside-r13-entities');
      const ecologyApproval=((craft || culinary) && !hasEcology)?approved('seaside-r13-ecology'):null;
      if ((!hasEntities && entitiesApproval) || ((craft || culinary) && hasEntities && !hasEcology && ecologyApproval)) {
        tempDir=mkdtempSync(join(tmpdir(),'ema-upgrade-preview-'));
        chmodSync(tempDir,0o700);
        privateDir(tempDir);
        const copyPath=join(tempDir,'town.sqlite');
        await sqliteBackup(db,copyPath);
        const copyDb=new DatabaseSync(copyPath);
        try {
          copyDb.exec('PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE');
          if (!hasEntities) applyEntitiesUpgrade({db:copyDb,...scope,approval:entitiesApproval});
          if ((craft || culinary) && !hasEcology && ecologyApproval) applyEcologyUpgrade({db:copyDb,...scope,approval:ecologyApproval});
          return culinary?previewCulinaryUpgrade({db:copyDb,...scope,world}):craft?previewCraftUpgrade({db:copyDb,...scope,world}):previewEcologyUpgrade({db:copyDb,...scope,world});
        } finally {
          if (copyDb.isOpen) {
            if (copyDb.isTransaction) try {copyDb.exec('ROLLBACK');} catch {}
            copyDb.close();
          }
        }
      }
    }
    return memoryDedupe?previewMemoryDedupeUpgrade({db,...scope}):perception?previewPerceptionUpgrade({db,...scope}):culinary?previewCulinaryUpgrade({db,...scope,world}):craft?previewCraftUpgrade({db,...scope,world}):ecology?previewEcologyUpgrade({db,...scope,world}):entities?previewEntitiesUpgrade({db,...scope,world}):living?previewLivingUpgrade({db,...scope,world}):memory?previewMemoryUpgrade({db,...scope,authorizeTools:true}):chat?previewChatUpgrade({db,...scope,authorizeTools:true}):scene?previewM2M3Upgrade({db,...scope,world,authorizeTools:true,cutover}):previewTownUpgrade({db,...scope,world});
  } finally {
    try {db.close();} finally {
      if (tempDir) rmSync(tempDir,{recursive:true,force:true});
    }
  }
}
const {layout,hasRoot}=inspectInstallation({folder,projectId});
if (!hasRoot) {
  if (args.length) throw Error('NO_LEGACY_WORLD');
  console.log(JSON.stringify({status:'not-applicable',reason:'NO_LEGACY_WORLD'}));
  process.exit(0);
}
const plan=await inspect();
const {status,approval}=plan;
if (status==='applied') console.log(JSON.stringify({status,approval}));
else {
  const summary=memoryDedupe
    ? {approval,...plan.summary}
    : perception
    ? {approval,actors:plan.actors.map(({personaId,permissionVersion,previewDigest})=>({...(personaId && {personaId}),permissionVersion,...(previewDigest && {previewDigest})})),catalog:'ema-tools/8'}
    : culinary
    ? {approval,actors:plan.actors.map(({personaId,permissionVersion,previewDigest})=>({...(personaId && {personaId}),permissionVersion,...(previewDigest && {previewDigest})})),legacyCookware:plan.legacyCookware.map(f=>({id:f.id,name:f.name})),cookbookUpgrade:plan.cookbookUpgrade,catalog:'ema-tools/7'}
    : craft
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
    await withMaintenance(folder,async snapshot=>{
      const batch=layout==='universe';
      const backup=batch?snapshot?.members?.find(m=>m.worldInstanceId===scope.worldInstanceId):snapshot;
      if (!backup || batch!==(snapshot.status==='verified') || inspectInstallation({folder,projectId}).layout!==layout ||
          recoverTown({folder,...scope,name:backup.name}).status!=='verified' || (await inspect()).approval!==approval) throw Error('STALE_UPGRADE');
      writeFileSync(join(folder,memoryDedupe?'seaside-r14-memory-dedupe.json':perception?'seaside-r15-perception.json':culinary?'seaside-r14-culinary.json':craft?'seaside-r13-craft.json':ecology?'seaside-r13-ecology.json':entities?'seaside-r13-entities.json':living?'seaside-r13-living.json':memory?'seaside-r12-memory.json':chat?'seaside-r11-chat.json':scene?(cutover===undefined?'seaside-m2-m3.json':'seaside-m2-m3-058.json'):'seaside-life-054.json'),JSON.stringify({approval,cutover,expires:Date.now()+300000}),{flag:'wx',mode:0o600,flush:true});
      console.log(JSON.stringify({...summary,status:'staged',backup:backup.name,...(batch && {batch:snapshot.name})}));
    },{online:layout==='legacy'});
  }
}
