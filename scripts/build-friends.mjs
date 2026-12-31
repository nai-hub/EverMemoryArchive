import {isleBundle} from './isle-bundle.mjs';
import {pixiBundle} from './pixi-bundle.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,mkdirSync,mkdtempSync,openSync,readFileSync,
  realpathSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {harborAssets,harborEngines} from './harbor-assets.mjs';

const repo=resolve(import.meta.dirname,'..');
const lib=resolve(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'));
const workbench='workbenches/ema-friends';
const engine=[
  'item-catalog','craft-recipes','environment-rules','town-upgrade','object-rules','conversation-tools','tool-catalog','body-dimensions','cognition','cleanup','core','delivery','gate','life-tools','life-opportunities','personal-goals','plan-routes','material','penguin','penguin-worker','planning',
  'runtime','turn-control','social-directory','world-management','plan-schedule','social','stages','store','town','town-models','town-budget','town-admin','town-connections','town-growth','hot-update','town-maintenance','town-archive','town-bilibili','town-channels','town-identity',
  'town-qq','town-room','town-training','town-world','world','world-agent','world-regions','world-pack','world-pack-context','world-design','world-pack-archive','world-pack-ai','universe','residents','soul-transfer','soul-history','soul-choices','soul-provenance','memory-protection','soul-memory','soul-migration',
  'mod-archive','mod-loader','visual-pack','mod-state','mod-content',...harborEngines,
];
const assets=[
  ...harborAssets,
  'package.json','index.ts','lib/atori.json','lib/cards.json','lib/cards.mjs','lib/seaside.json',
  'lib/presets/seaside.pack.json','lib/presets/cyber-loft.pack.json','lib/presets/arcane-courtyard.pack.json','lib/local.mjs','lib/service.mjs',
  'ui/town-glyphs.png','ui/town-scene.png','ui/town-overworld.webp','ui/town-sources.txt',
  'ui/town.html','ui/town.js','ui/town.css','ui/town-garden.svg','ui/town-sea.svg','ui/icon.svg','ui/icon.webp',
];
const companion={
  'qqbot.mjs':'83da858e710fa05603a3f0ca3c41a0e8375c135ff0e7342b3b1cdca28b8d1069',
  'bilibili.mjs':'b6f6320e6ccecb346905fc2ae6ec03258857a314b4e558e7602391088ba1cf07',
  'LICENSE':'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4',
  'NOTICE.md':'b1acc0868a373de43d688bb4aeb4d9b38745a437e108c7dd425c47e9ebc98598',
};
const sha256=data=>createHash('sha256').update(data).digest('hex');

// Never enumerate or copy the input trees. Reject linked parents, links at the
// leaf, shared inodes and special files before reading a declared input.
function read(root,name) {
  const file=join(root,name);
  assert.equal(realpathSync(dirname(file)),dirname(file),`Linked parent: ${name}`);
  const before=lstatSync(file);
  assert.ok(before.isFile() && before.nlink===1,`Unsafe input: ${name}`);
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const stat=fstatSync(fd);
    assert.ok(stat.dev===before.dev && stat.ino===before.ino && stat.nlink===1,`Changed input: ${name}`);
    return readFileSync(fd);
  } finally {closeSync(fd);}
}
function write(root,name,data) {
  const file=join(root,name);
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,data,{flag:'wx'});
}

// Use the Python 3 standard library to check entry types, exact membership and
// uncompressed bytes without extracting either archive or following links.
const archive=String.raw`
import hashlib, io, json, pathlib, stat, sys, tarfile, zipfile
expected = json.load(sys.stdin)
prefix = 'workbenches/ema-friends/'
workbench = {k[len(prefix):]: v for k,v in expected.items() if k.startswith(prefix)}
package = {'package/'+k: v for k,v in expected.items()}
root = pathlib.Path('package')
folders = {p for name in package for p in pathlib.Path(name).parents if p != pathlib.Path('.')}
assert root.is_dir() and not root.is_symlink()
assert set(root.rglob('*')) == (folders - {root}) | {pathlib.Path(k) for k in package}
for path in folders:
    assert stat.S_ISDIR(path.lstat().st_mode), path

def verify(name, data, digest):
    assert hashlib.sha256(data).hexdigest() == digest, name

with zipfile.ZipFile('ema-friends.zip','x',zipfile.ZIP_DEFLATED) as z, tarfile.open('ema-friends.tgz','x:gz') as t:
    for name,digest in expected.items():
        path = root / name
        info = path.lstat()
        assert stat.S_ISREG(info.st_mode) and info.st_nlink == 1, name
        data = path.read_bytes()
        verify(name, data, digest)
        member = tarfile.TarInfo(str(path))
        member.size = len(data)
        t.addfile(member, io.BytesIO(data))
        if name.startswith(prefix):
            entry = zipfile.ZipInfo(name[len(prefix):])
            entry.external_attr = (stat.S_IFREG | 0o644) << 16
            z.writestr(entry, data, zipfile.ZIP_DEFLATED)

with zipfile.ZipFile('ema-friends.zip') as z:
    assert sorted(z.namelist()) == sorted(workbench)
    for entry in z.infolist():
        assert stat.S_ISREG(entry.external_attr >> 16), entry.filename
        verify(entry.filename, z.read(entry), workbench[entry.filename])
with tarfile.open('ema-friends.tgz','r:gz') as t:
    assert sorted(t.getnames()) == sorted(package)
    for member in t.getmembers():
        assert member.isfile(), member.name
        verify(member.name, t.extractfile(member).read(), package[member.name])
print('Verified SHA256 per file: package',len(package),'tgz',len(package),'zip',len(workbench))
`;

const tmp=mkdtempSync(join(tmpdir(),'ema-friends-build-'));
const env={HOME:tmp,TMPDIR:tmp,PENGUIN_HOME:join(tmp,'p'),PENGUIN_MACHINE_HOME:join(tmp,'m'),PENGUIN_LIB:lib,PATH:process.env.PATH};
const run=(args,cwd=tmp)=>execFileSync(process.execPath,['--permission',`--allow-fs-read=${lib}`,
  `--allow-fs-read=${tmp}`,`--allow-fs-write=${tmp}`,...args],{cwd,env,timeout:60000,stdio:'inherit'});
try {
  const bundle=join(tmp,'package');
  const hashes={};
  function include(name,data) {
    write(bundle,name,data);
    hashes[name]=sha256(data);
  }
  include('package.json',read(repo,'plugin/package.json'));
  const [pixi,isle]=await Promise.all([pixiBundle({module:true}),isleBundle()]);
  const generated=new Map([
    ['ui/town-pixi.js',pixi.bundle],['ui/town-pixi.LICENSE.txt',pixi.license],
    ['ui/town-isle.js',isle.bundle],['ui/town-isle.LICENSE.txt',isle.license]
  ]);
  for (const name of assets) include(`${workbench}/${name.replace(/^lib\//,'lib-v0621/')}`,
    generated.get(name)??read(repo,`plugin/${workbench}/${name}`));
  include('icon.svg',read(bundle,`${workbench}/ui/icon.svg`));
  for (const name of engine) {
    const data=read(repo,`src/${name}.mjs`);
    include(`${workbench}/lib-v0621/engine/${name}.mjs`,name==='world-pack'
      ? Buffer.from(data.toString().replaceAll('../plugin/workbenches/ema-friends/lib/','../')) : data);
  }
  for (const [name,digest] of Object.entries(companion)) {
    const data=read(repo,`vendor/companion/${name}`);
    assert.equal(sha256(data),digest,`Companion fingerprint mismatch: ${name}`);
    include(`${workbench}/lib-v0621/vendor/companion/${name}`,data);
  }

  // Only the compiler sees node_modules. Only its interface manifest ships.
  const compiler=join(tmp,'compiler');
  for (const name of ['package.json','tsconfig.json','src/index.ts']) write(compiler,name,read(repo,`plugin/${name}`));
  symlinkSync(join(lib,'node_modules'),join(compiler,'node_modules'),'dir');
  const kit=join(lib,'node_modules/@prismshadow/penguin-core/bin/penguin-kit.mjs');
  run([kit,'build','--project','tsconfig.json','--out','ifaces.json'],compiler);
  include('ifaces.json',read(compiler,'ifaces.json'));
  const wk=join(bundle,workbench);
  for (const name of ['ui/town.js',...harborAssets.filter(k=>k.endsWith('.js'))]) run(['--check',join(wk,name)]);
  run(['--input-type=module','-e',"await import('./lib-v0621/engine/town-bilibili.mjs')"],wk);
  write(tmp,'check-friends.mjs',read(repo,'scripts/check-friends.mjs'));
  // Permission-mode Node forbids fsync even for a sandbox-owned file.
  // Bootstrap only the empty registry with the real durable protection log;
  // plugin loading and all HTTP checks stay in the restricted process.
  const init=`import {mkdirSync} from 'node:fs';import {folder,projectId} from './lib-v0621/local.mjs';
    import {openUniverse} from './lib-v0621/engine/universe.mjs';
    if(!folder.startsWith(process.env.HOME+'/') || !process.env.HOME.includes('/ema-friends-build-'))throw Error('UNSAFE_FIXTURE');
    mkdirSync(folder,{recursive:true,mode:0o700});
    const api=await openUniverse({folder,projectId,automatic:false});await api.close();`;
  execFileSync(process.execPath,['--input-type=module','-e',init],{cwd:wk,env,timeout:10000,stdio:'inherit'});
  run(['--allow-worker',join(tmp,'check-friends.mjs'),lib,bundle]);

  const dest=join(repo,'dist');
  mkdirSync(dest,{recursive:true});
  assert.equal(realpathSync(dest),dest,'Linked dist');
  const out=mkdtempSync(join(dest,'ema-friends-'));
  try {
    for (const name of Object.keys(hashes)) write(join(out,'package'),name,read(bundle,name));
    execFileSync('python3',['-I','-B','-S','-c',archive],{cwd:out,env,timeout:60000,
      input:JSON.stringify(hashes),stdio:['pipe','inherit','inherit']});
    // Publish only after all three forms have passed verification.
    write(out,'friends-build.txt',out+'\n');
    renameSync(join(out,'friends-build.txt'),join(dest,'friends-build.txt'));
  } catch (error) {rmSync(out,{recursive:true,force:true});throw error;}
  console.log('Penguin workbench and plugin',out);
} finally {rmSync(tmp,{recursive:true,force:true});}
