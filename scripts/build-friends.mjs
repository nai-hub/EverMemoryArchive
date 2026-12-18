import {cpSync,mkdirSync,mkdtempSync,rmSync,symlinkSync,copyFileSync,readFileSync,writeFileSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const repo=resolve(import.meta.dirname,'..');
const lib=resolve(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'));
const tmp=mkdtempSync(join(tmpdir(),'ema-friends-build-'));
const sdk=join(lib,'node_modules/@prismshadow/penguin-core');
const bundle=join(tmp,'package'),wk=join(bundle,'workbenches/ema-friends');
const env={HOME:tmp,TMPDIR:tmp,PENGUIN_HOME:join(tmp,'p'),PENGUIN_MACHINE_HOME:join(tmp,'m'),PENGUIN_LIB:lib,PATH:process.env.PATH};
const run=(file,args,cwd=tmp)=>execFileSync(file,args,{cwd,env,timeout:60000,stdio:'inherit'});
try {
  cpSync(join(repo,'plugin'),bundle,{recursive:true,filter:file=>!file.split('/').some(p=>p.startsWith('.')||p==='node_modules'||p==='state.json')});
  cpSync(join(repo,'src'),join(wk,'lib/engine'),{recursive:true});
  copyFileSync(join(wk,'ui/icon.svg'),join(bundle,'icon.svg'));
  symlinkSync(join(lib,'node_modules'),join(bundle,'node_modules'),'dir');
  run(process.execPath,[join(sdk,'bin/penguin-kit.mjs'),'build','--project','tsconfig.json','--out','ifaces.json'],bundle);
  rmSync(join(bundle,'node_modules'));
  for (const file of ['src','tsconfig.json']) rmSync(join(bundle,file),{recursive:true});
  run(process.execPath,['--check',join(wk,'ui/app.js')]);
  const probe=join(repo,'scripts/check-friends.mjs');
  run(process.execPath,['--permission','--allow-worker',`--allow-fs-read=${lib}`,`--allow-fs-read=${probe}`,`--allow-fs-read=${tmp}`,
    `--allow-fs-write=${tmp}`,probe,lib,bundle]);
  const dest=join(repo,'dist');
  mkdirSync(dest,{recursive:true});
  const out=mkdtempSync(join(dest,'ema-friends-'));
  cpSync(bundle,join(out,'package'),{recursive:true});
  run('zip',['-q','-X','-r',join(out,'ema-friends.zip'),'.'],wk);
  run('tar',['-czf',join(out,'ema-friends.tgz'),'package']);
  assert.ok(readFileSync(join(out,'ema-friends.zip')).length>0);
  writeFileSync(join(dest,'friends-build.txt'),out+'\n');
  console.log('Penguin workbench and plugin',out);
} finally {rmSync(tmp,{recursive:true,force:true});}
