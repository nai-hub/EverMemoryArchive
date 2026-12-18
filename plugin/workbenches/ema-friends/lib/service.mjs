import {generatePenguin,inspectPenguin} from './engine/penguin.mjs';
import {openSolo} from './engine/solo.mjs';
import {localArchive,projectId,agentId,root,sdkPath} from './local.mjs';
import card from './atori.json' with {type:'json'};
import world from './seaside.json' with {type:'json'};

export async function service(host) {
  const sdk=await import(sdkPath);
  if (host.dataPaths().dataDir!==sdk.workbenchDataDir(root,projectId,agentId,'ema-friends')) throw Error('UNBOUND_INSTALL');
  const options={root,sdkPath,projectId};
  const ready=sdk.buildInfo().commit==='548102bc9f69bc0e6e525324a0e2e3f0f932c905' &&
    await inspectPenguin(options).catch(()=>false);
  return openSolo({...localArchive(),projectId,card,world,sdk,
    generate:ready?request=>generatePenguin({...options,...request}):null});
}
