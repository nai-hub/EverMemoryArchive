import {join} from 'node:path';
import {statSync,readFileSync} from 'node:fs';
import {characterCards} from './cards.mjs';
import {avatar} from './engine/town-identity.mjs';
import {generatePenguin,listPenguinModels} from './engine/penguin.mjs';
import {acquireWriter,privateFile,exists} from './engine/town-maintenance.mjs';
import {openTown} from './engine/town.mjs';
import {companionBilibili} from './engine/town-bilibili.mjs';
import {hostConnections} from './engine/town-connections.mjs';
import {localArchive,folder,projectId,agentId,root,sdkPath} from './local.mjs';
import card from './atori.json' with {type:'json'};
import world from './seaside.json' with {type:'json'};

export async function service(host,{qqAccess,signal}={}) {
  const sdk=await import(sdkPath);
  if (host.dataPaths().dataDir!==sdk.workbenchDataDir(root,projectId,agentId,'ema-friends')) throw Error('UNBOUND_INSTALL');
  // Penguin starts the replacement module just before disposing the old one.
  // Only wait for its writer lock. No model, database or platform work here.
  let release;
  for (let i=0;!release;i++) {
    signal?.throwIfAborted();
    try {release=acquireWriter(folder);} catch (error) {
      if (error.message!=='WRITER_BUSY' || i>=900) throw error;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
  }
  try {
    const api=await start(sdk,qqAccess,signal);
    let closing;
    return {...api,close:()=>closing??=api.close().finally(release)};
  } catch(error) {release();throw error;}
}

async function start(sdk,qqAccess,signal) {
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
  const models=await refreshModels();
  signal?.throwIfAborted();
  const worldInstanceId='seaside-town-1',archive=localArchive();
  const plugin=await import('./vendor/companion/qqbot.mjs');
  const qq=hostConnections({plugin,folder,worldInstanceId,qqAccess,legacy:process.env.EMA_FRIENDS_QQ==='1'});
  const {access,connections}=qq;
  let api;
  try {
    signal?.throwIfAborted();
    const request=join(folder,'seaside-life-054.json');
    let upgradeApproval;
    if (exists(request)) {
      if (privateFile(request).size>512) throw Error('INVALID_UPGRADE');
      const {approval,expires}=JSON.parse(readFileSync(request,'utf8'));
      if (Number.isSafeInteger(expires) && expires>Date.now() && expires<=Date.now()+300000 && /^[a-f0-9]{64}$/.test(approval))
        upgradeApproval=approval;
    }
    api=openTown({...archive,upgradeApproval,viewer:'owner',projectId,worldInstanceId,card,world,sdk,
      cards:characterCards(sdk,avatar,root),models,refreshModels,connections,companion:{plugin,access},
      adapters:{bilibili:companionBilibili({folder,worldInstanceId,connections})},
      generate:request=>generatePenguin({...options,...request})});
    qq.attach(api);
    return {...api,async close(){try {await api.close();} finally {qq.close();}}};
  } catch(error) {
    try {qq.close();} finally {await api?.close();}
    throw error;
  }
}
