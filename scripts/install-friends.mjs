import {readFileSync,lstatSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {root,projectId,agentId,sdkPath} from '../plugin/workbenches/ema-friends/lib/local.mjs';
import {inspectPenguin} from '../src/penguin.mjs';

const sdk=await import(sdkPath);
const build=readFileSync(new URL('../dist/friends-build.txt',import.meta.url),'utf8').trim();
assert.equal(realpathSync(join(build,'..')),resolve(import.meta.dirname,'../dist'));
const bundle=join(build,'package');
const plugin=sdk.readLibraryPackage(bundle);
assert.equal(plugin.workbenches.length,1);
assert.equal(plugin.workbenches[0].name,'ema-friends');
assert.ok(!plugin.skills.length && !plugin.mcpServers.length && !plugin.hooks);
const dir=join(sdk.workbenchesDir(root,projectId,agentId),'ema-friends');
assert.equal(realpathSync(join(dir,'..')),resolve(dir,'..'));
await sdk.assertPluginWorkbenchesInstallable(root,projectId,agentId,[plugin]);
const wb=plugin.workbenches[0];
const files=Object.keys({...wb.files,...wb.assets});
function verify() {
  for (const path of files) assert.ok(readFileSync(join(dir,path)).equals(readFileSync(join(bundle,'workbenches',wb.name,path))),`工坊文件存在差异 ${path}`);
}
// First install only. Never overwrite edits to an existing workbench.
if (lstatSync(dir,{throwIfNoEntry:false})) verify();
else await sdk.installPlugin(root,projectId,agentId,plugin);
verify();
const installed=(await sdk.listInstalledWorkbenches(root,projectId,agentId)).find(w=>w.name===wb.name);
assert.equal(installed?.version,wb.version);
console.log('Penguin',projectId,agentId,installed,files.length,'files verified');
console.log('Penguin 模型配置静态检查',await inspectPenguin({sdkPath,root,projectId})?'可用':'受限');
