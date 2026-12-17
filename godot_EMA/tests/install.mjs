import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { readFileSync, mkdtempSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const coreEntry=process.env.PENGUIN_CORE_ENTRY || createRequire(import.meta.url).resolve('@prismshadow/penguin-core');
const core=await import(pathToFileURL(coreEntry));
export async function stage(root=resolve(import.meta.dirname,'..')){
 const pkg=core.readLibraryPackage(root);
 assert.equal(pkg.packageName,'@local/godot-ema');
 assert.equal(pkg.name,'godot-ema'); assert.equal(pkg.onboarding,'godot-ema');
 assert.deepEqual(pkg.workbenches.map(w=>w.name),['godot-ema']);
 const files=pkg.workbenches[0].files;
 for(const [file,body] of Object.entries(files)){
  assert(Buffer.byteLength(body)<5*1024*1024,file);
  assert.equal(body,readFileSync(join(root,'workbenches/godot-ema',file),'utf8'));
 }
 assert(Object.values(files).reduce((acc,x)=>acc+Buffer.byteLength(x),0)<20*1024*1024);
 const scratch=mkdtempSync(join(tmpdir(),'godot-ema-install-'));
 const path=join(scratch,'projects/demo/agents/fixture/agent_state/workbenches/godot-ema');
 for(let round=0;round<2;round++){
  await core.assertPluginWorkbenchesInstallable(scratch,'demo','fixture',[pkg]);
  await core.installPluginWorkbenches(scratch,'demo','fixture',pkg);
  assert.equal(readdirSync(join(path,'ui')).length,readdirSync(join(root,'workbenches/godot-ema/ui')).length);
  for(const [file,data] of Object.entries(files))assert.equal(readFileSync(join(path,file),'utf8'),data);
 }
 console.log('Penguin library and repeated isolated install OK',pkg.packageName,Object.keys(files).length);
 return path;
}
if(import.meta.main)await stage(process.argv[2]);
