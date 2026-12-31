import {join} from 'node:path';
import {statSync,readFileSync} from 'node:fs';
import {characterCards} from './cards.mjs';
import {avatar} from './engine/town-identity.mjs';
import {generatePenguin,listPenguinModels} from './engine/penguin.mjs';
import {acquireWriter,privateFile,exists} from './engine/town-maintenance.mjs';
import {perceptionCatalogVersion} from './engine/tool-catalog.mjs';
import {modelReservation} from './engine/gate.mjs';
import {waitForUpdate,confirmUpdate,checkHandover} from './engine/hot-update.mjs';
import {checkMemoryStartup} from './engine/town-archive.mjs';
import {createHarborAccess} from './engine/harbor-access.mjs';
import {openUniverse} from './engine/universe.mjs';
import {openTown} from './engine/town.mjs';
import {companionBilibili} from './engine/town-bilibili.mjs';
import {hostConnections} from './engine/town-connections.mjs';
import {folder,projectId,agentId,root,sdkPath} from './local.mjs';
import card from './atori.json' with {type:'json'};
import world from './seaside.json' with {type:'json'};

export async function service(host,{qqAccess,signal}={}) {
  const sdk=await import(sdkPath);
  if (host.dataPaths().dataDir!==sdk.workbenchDataDir(root,projectId,agentId,'ema-friends')) throw Error('UNBOUND_INSTALL');
  // Penguin starts the replacement module just before disposing the old one.
  // Only wait for its writer lock. No model, database or platform work here.
  const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const update=await waitForUpdate(folder,pkg.version,signal);
  let release;
  for (let i=0;!release;i++) {
    signal?.throwIfAborted();
    try {release=acquireWriter(folder);} catch (error) {
      if (error.message!=='WRITER_BUSY' || i>=900) throw error;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
  }
  try {
    const handover=checkHandover(folder,update);
    checkMemoryStartup({folder,projectId});
    const api=await start(sdk,qqAccess,signal,handover);
    let retire;
    if (update) {
      try {
        signal?.throwIfAborted();
        const healthy=api.healthy();
        retire=confirmUpdate(folder,update,healthy);
        if (!healthy) throw Error('HANDOVER_UNHEALTHY');
      } catch(error) {await api.close();throw error;}
    }
    // The bound workbench opens the OS user's offline save directly.
    // Provider sessions keep their separate opt-in and independent slot.
    const harbor=createHarborAccess({signal,sdk,root,projectId,sdkPath,localSaves:true});
    const handle=req=>req.path?.startsWith('/harbor/')?harbor.handle(req):api.handle(req);
    let closing;
    async function close() {
      try {retire?.();} finally {try {await harbor.close();} finally {try {await api.close();} finally {release();}}}
    }
    return {...api,handle,close:()=>closing??=close()};
  } catch(error) {release();throw error;}
}

async function start(sdk,qqAccess,signal,handover) {
  const options={root,sdkPath,projectId};
  // Inspect only on startup or a changed project file. Connections remain in
  // the isolated SDK worker. It rechecks the selected model on every send.
  let stamp,pending;
  async function refreshModels() {
    if (pending) return pending;
    if (sdk.buildInfo().commit!=='548102bc9f69bc0e6e525324a0e2e3f0f932c905') return [];
    let current='missing';
    try {
      const s=statSync(sdk.projectConfigPath(root,projectId),{bigint:true});
      current=`${s.ino}:${s.ctimeNs}:${s.size}`;
    } catch { /* No project models available. */ }
    if (stamp===current) return;
    stamp=current;
    if (current==='missing') return [];
    pending=listPenguinModels(options).catch(()=>[]).finally(()=>{pending=undefined;});
    return pending;
  }
  const accounts=new Map();
  let catalog=[];
  async function projectModels() {
    const fresh=await refreshModels();
    if (fresh) catalog=fresh;
    return catalog;
  }
  async function draftRoute() {
    const model=(await projectModels()).find(m=>modelReservation(m)!==undefined);
    if (!model || signal?.aborted) return;
    return {model,sdk,generate:request=>generatePenguin({...options,...request})};
  }
  async function createTown(base,folder,old) {
    const {worldInstanceId}=base;
    let seen;
    async function updates() {
      await projectModels();
      if (seen!==catalog) return seen=catalog;
    }
    const models=await updates();
    signal?.throwIfAborted();
    const plugin=await import('./vendor/companion/qqbot.mjs');
    const qq=hostConnections({plugin,folder,worldInstanceId,accounts,qqAccess:old?qqAccess:undefined,legacy:old && process.env.EMA_FRIENDS_QQ==='1'});
    const {access,connections}=qq;
    let api;
    try {
      signal?.throwIfAborted();
      function approved(feature) {
        if (!old) return;
        const request=join(folder,feature+'.json');
        if (!exists(request)) return;
        if (privateFile(request).size>512) throw Error('INVALID_UPGRADE');
        const {approval,expires,cutover}=JSON.parse(readFileSync(request,'utf8'));
        const now=Date.now();
        if (Number.isSafeInteger(expires) && expires>now && expires<=now+300000 && /^[a-f0-9]{64}$/.test(approval)) return {approval,cutover};
      }
      const upgrade=approved('seaside-life-054'),exact=approved('seaside-m2-m3'),online=approved('seaside-m2-m3-058'),chat=approved('seaside-r11-chat'),memory=approved('seaside-r12-memory'),living=approved('seaside-r13-living'),entities=approved('seaside-r13-entities'),ecology=approved('seaside-r13-ecology'),craft=approved('seaside-r13-craft'),culinary=approved('seaside-r14-culinary'),memoryDedupe=approved('seaside-r14-memory-dedupe'),perception=approved('seaside-r15-perception');
      if ([upgrade,exact,online].filter(Boolean).length>1 || (online && !Number.isSafeInteger(online.cutover))) throw Error('INVALID_UPGRADE');
      const config={...base,bodyRule:2,catalogVersion:perceptionCatalogVersion,viewer:'owner',projectId,worldInstanceId,card,world:old?world:undefined,sdk,
        cards:characterCards(sdk,avatar,root),models,refreshModels:updates,connections,companion:{plugin,access},
        adapters:{bilibili:companionBilibili({folder,worldInstanceId,connections})},
        generate:request=>generatePenguin({...options,...request})};
      try {
        api=openTown({...config,upgradeApproval:upgrade?.approval,m2m3Approval:(online??exact)?.approval,m2m3Cutover:online?.cutover,chatApproval:chat?.approval,memoryApproval:memory?.approval,livingApproval:living?.approval,entitiesApproval:entities?.approval,ecologyApproval:ecology?.approval,craftApproval:craft?.approval,culinaryApproval:culinary?.approval,memoryDedupeApproval:memoryDedupe?.approval,perceptionApproval:perception?.approval});
      } catch (error) {
        // A natural turn may have started during live handoff. Never refresh the
        // approval on its behalf. Reopen unchanged only for a stale/idle fence.
        if (!(online || chat || memory || living || entities || ecology || craft || culinary || memoryDedupe || perception) || !['STALE_UPGRADE','UPGRADE_NOT_IDLE'].includes(error.message)) throw error;
        console.warn(perception ? 'R15 perception upgrade not applied: new operator review required' : memoryDedupe ? 'R14 memory dedupe upgrade not applied: new operator review required' : culinary ? 'R14 culinary upgrade not applied: new operator review required' : craft ? 'R13 craft upgrade not applied: new operator review required' : ecology ? 'R13 ecology upgrade not applied: new operator review required' : entities ? 'R13 entities upgrade not applied: new operator review required' : living ? 'R13 living upgrade not applied: new operator review required' : memory ? 'R12 memory upgrade not applied: new operator review required' : chat ? 'R11 chat upgrade not applied: new operator review required' : 'M2/M3 not applied: new operator review required');
        api=openTown(config);
      }
      qq.attach(api);
      return {...api,async close(){try {await api.close();} finally {qq.close();}}};
    } catch(error) {
      try {qq.close();} finally {await api?.close();}
      throw error;
    }
  }
  return openUniverse({folder,projectId,createTown,draftRoute,
    options:{choiceCatalog:process.env.EMA_FRIENDS_CHOICE_CATALOG},authorized:()=>!signal?.aborted,rootLocked:true,handover,legacyEnforced:'configured'});
}
