import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,linkSync,lstatSync,mkdirSync,mkdtempSync,openSync,readFileSync,
  readdirSync,realpathSync,renameSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';

const name='ema-friends', receipt='.plugin.json';
const current='0.6.19', prior0618='0.6.18', prior0617='0.6.17', prior0616='0.6.16', prior0615='0.6.15', prior0614='0.6.14', prior0613='0.6.13', prior0612='0.6.12', prior0611='0.6.11', prior0610='0.6.10', prior069='0.6.9', prior068='0.6.8', prior067='0.6.7', prior066='0.6.6', prior066hf='0.6.6-hf', direct='0.6.5', prior064='0.6.4', prior063='0.6.3', prior062='0.6.2', prior062r14='0.6.2-r14', prior061='0.6.1', prior060='0.6.0', prior0518='0.5.18', prior0517='0.5.17', prior0516='0.5.16', prior0515='0.5.15', prior0514='0.5.14', prior0513='0.5.13', prior0512='0.5.12', prior0511='0.5.11', prior0510='0.5.10', prior059='0.5.9', prior058='0.5.8', prior057='0.5.7', prior056='0.5.6', prior055='0.5.5', priorE='0.5.4', priorD='0.5.3', priorAB='0.5.2', models='0.5.1', budgets='0.5.0', cardsRelease='0.4.2', prior='0.4.1', paired='0.4.0', previous='0.3.1', solo='0.2.0';
// F83Wpx (live 0.6.4), Da75lV (0.6.3), f7v7OW (0.6.2), & 1q88B2 (0.6.2-r14) with SDK receipts. Only forward exchange from these builds can be live.
const prior0618Digest='46f6731d58d2fe37b40d2c726466682ba7023af3c55d2c37c48d60e8953dfd33'; // zKZsE6 with SDK receipt
const prior0617Digest='3dffaf07645b0d904b450f42e4472d56758db954983d4cdd5481bac088701ce9'; // x4xNxU with SDK receipt
const prior0616Digest='ee5c737f215b90ffab23d21a9b84b35c46a91feb0078e51f3d85220ab4118045';
const prior0615Digest='9388eb953025aaa634c1866162c3fe90ecd5842de4e79f532a93c0e3520c1984';
const prior0614Digest='0058742ac9f1bad9c17fd8e127100155a7ec5c3cfc38e151f6392dc5540dc2a2';
const prior0613Digest='d5ed32671251f0d4ca4ba3978545b9d10e69ac4cc73ecb166aa9ee4ac34f4c7f';
const prior0612Digest='4189b22ef68fec9a074234c2e9df3e3cccf9f5e5be628b3fd46b0f2558306459';
const prior0611Digest='19fc7c93e44a1f0a819bcc4a1c8204def22b5a710a26c68d55328c1275ca2328';
const prior0610Digest='0efd8c7244906c9a0446d71f4e538cd3951c42cf6bf9d88bbc164b6a1e4420f6';
const prior069Digest='fb68497b8e4965d54fcbdcc034fa3ce93c87f67f81d91e53dba27a31bc1beae7';
const prior068Digest='f63e458e180edfe01fc58f5d7d2134fd8a7480c3d7e38fad95ca966c4857cb92';
const prior067Digest='d2e6be82ce14161810d99923bd6f4cf4673e8418b36d016b65fbf1b1948032a6';
const prior066Digest='f5e99f2f9838ba891d656d5ccdb00fa06b11c9b4eae3e6a79d7ee37e27f0377e';
const prior066hfDigest='0cf32337a277ea6b6dcf3ad1b70969eeb24fe62e8f7f07e3cfad300cab9e7068';
const directDigest='ceb287f23bc856ac63e957b289e5221d168a788444bbadbda45ac08ad1ecf765';
const prior064Digest='247994823dba719fadf40c10a358a0dfc89e40d847a2eb0de697725eba5a4610';
const prior063Digest='5ae8ad5ec97a1f224514c022f677bf987e9a39128a7a866ea86c12936ca805e1';
const prior062Digest='8d6f8924e5d74bddb235b12f8f3dd0dbbd389657a95904c60482ee1648ea3771';
const prior062r14Digest='6b1228b796cab6a17d0f87eed1c4975f3eed0709271443d105f34dd669616576';
const prior061Digest='a119e170569c1051d4924aba20a3a5e9b24be568d8172cd060e8666a2b09d9eb';
const prior060Digest='95b47d111f7f7628edf4607b435ae907cc9a83c418fd32cf077a7d727ac42515';
const prior0518Digest='eee59d3a0ddbe78370ae1a64f1e52a913328059d510990e02ac9ac313ea1a6c6';
const prior0517Digest='e0b89b68c4555a77b24920aec08d2c62e03ff5a79b7fdd82ac49d42132947161';
const prior0516Digest='03ff8adabcf2768504946f037a3717164fa2f131ce0d5d3a711c1fa4095d0f87';
const prior0515Digest='f87be036d26a43b10045c0d634acb8e3fde15771dc781c510ee94db2cca6852e';
const prior0514Digest='d375c3f946376bfb84200191811bb68f618197dba501e955d96cc0a4d3541291';
const prior0513Digest='ed3e048a480b13055751240bfb9e96306f1d4b228974a1cb589b68fb324ad4a6';
const prior0512Digest='6ec07cbc1bdc33f50b5dcb37a4f7f7a80285c89df5f1628bfc78da82ca114939';
const prior0511Digest='04bd6a6ebc2ff32b8d5c9be9dfbcf42636e97f6a271d4165471bc71096a21099';
const prior0510Digest='0dd368ae18683c40619ea8219ef662929b51c776bbe7929ef02cbe942a23ca23';
const prior059Digest='f60259448843320b25f9f0eb8522b67f676de779a1af792c577fa0bf750ed846';
const prior058Digest='56f942813d6dc5fbaa8a0e871bc0c822c08ed2441c3240736b563722f652fd4f';
const prior057Digest='dba2c4bd23a7b852ae28992fd8d2107e1d7fb82fadc294198cb7fe7da2d037fa';
const prior056Digest='3f286f0291fbdf18e8cf0e8e433ab1e9be6856388c5b0f87f64ae5d32a35ecaf';
const prior055Digest='01f43d3463b23789c3cd825d89ea2bbe87acf2939c960041cde2a06b5923134c';
const priorEDigest='f066a3bf83427f8cbd816313f29d358e22d68b5354aba3615cc08b44bcd2475a';
const priorDDigest='b4efa280985c59df425d660de55b82cf34673f64b50e26fe646633d8de804590';
const priorABDigest='092c1284a6e4da934d6d9ac260e3f3222f10055e043b119fb446ea6fcfa9502a';
const modelsDigest='4f65b79ce1eed416c5f5d539cc579f5e88016fd52e1a58865153c261e603d6ca';
const budgetsDigest='480f22c214351e5443d2d1acd7b802fdbce92a0cd46f6ba8fb14c8f03494fb4b';
// jvf2Dh and earlier releases require exclusive writer maintenance.
const cardsDigest='11b5970e4a0b97a3de5148b291702a95ae8292d250ff279787e2005e4ab8a16d';
const priorDigest='1d1da79b533730adeca1ef966f188556ab54b531333884f778ec29fa3cf6399d';
// cnrU6u, including the SDK install receipt. Require exclusive writer maintenance.
const pairedDigest='19746d7f7f5ace29a9dcc7381c40249797b5c78677fbcb356dcd4cd0aec6e350';
// upXshy, 26 workbench files plus the receipt from a clean SDK 0.2.23 install.
const pinnedSolo='74f2121a147c9439a0d081c2d7126b1214032df9234ebcfba489ff0ced9ab229';
// Phase 07, TGOrk1 (ZIP SHA256 7be86329…bae2e9), including SDK 0.2.23 receipt.
const previousDigest='8149c7e34a5fcf7f56dab35fa89f0001e1fe6e03f3b329ce6bcb903b2f1ac3ad';
const sha=data=>createHash('sha256').update(data).digest('hex');
const digest=files=>sha(JSON.stringify(Object.keys(files).sort().map(k=>[k,sha(files[k])])));
const stat=path=>lstatSync(path,{throwIfNoEntry:false});
function check(ok,reason) {if (!ok) throw Error(reason);}

export function parseOptions(args) {
  if (args[0]==='--') args=args.slice(1);
  check(!args.includes('--passage'),'--passage is disabled for 0.6.19');
  check(new Set(args).size===args.length && args.every(arg=>['--apply','--rollback','--host-stopped'].includes(arg)),
    'Usage: pnpm friends:install [--rollback] [--apply] [--host-stopped]');
  return {apply:args.includes('--apply'),rollback:args.includes('--rollback'),stopped:args.includes('--host-stopped')};
}

function directory(path) {
  check(resolve(path)===path && stat(path)?.isDirectory() && realpathSync(path)===path,'Unsafe code directory');
}
function read(path) {
  directory(dirname(path));
  const before=stat(path);
  check(before?.isFile() && before.nlink===1,'Missing or unsafe code file');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const s=fstatSync(fd);
    check(s.isFile() && s.nlink===1 && s.ino===before.ino && s.dev===before.dev,'Changed code file');
    return readFileSync(fd);
  } finally {closeSync(fd);}
}
export function readBundle(dist) {
  const build=read(join(dist,'friends-build.txt')).toString().trim();
  check(dirname(build)===dist && /^ema-friends-[\w-]+$/.test(basename(build)),'Invalid build pointer');
  directory(build);
  return join(build,'package');
}

// Never derive read paths from a receipt. Reject extra entries before opening files.
const caches=['.build','.harness'];
const cards=['lib-v0619/cards.mjs','lib-v0619/cards.json'];
const presets=['seaside','cyber-loft','arcane-courtyard'].map(name=>`presets/${name}.pack.json`);
const assets=new Set(['index.ts','package.json','lib/local.mjs','lib/service.mjs','lib/atori.json','lib/seaside.json',
  ...presets.map(path=>`lib/${path}`),
  'lib/vendor/companion/qqbot.mjs','lib/vendor/companion/bilibili.mjs','lib/vendor/companion/LICENSE',
  'lib/vendor/companion/NOTICE.md','ui/avatar.png','ui/app.js','ui/index.html','ui/style.css','ui/window.svg',
  'ui/town.html','ui/town.js','ui/town.css','ui/town-sea.svg','ui/town-garden.svg','ui/icon.svg','ui/icon.webp',
  'ui/town-scene.png','ui/town-overworld.webp','ui/town-glyphs.png','ui/town-sources.txt']);
function inventory(dir,installed=false,live=false) {
  const paths=[];
  let library;
  function visit(prefix) {
    const here=resolve(dir,prefix);
    directory(here);
    const entries=readdirSync(here,{withFileTypes:true});
    check(entries.length,'Empty code directory');
    for (const entry of entries) {
      const rel=prefix+entry.name;
      // Host-owned sidecars are opaque. Never traverse a generated cache or
      // read or include host state in a code backup. Only the live tree can have them.
      if (live && caches.includes(rel) && entry.isDirectory()) continue;
      if (live && rel==='state.json' && entry.isFile()) continue;
      // Match the shared asset list without rewriting the actual digest paths.
      const key=rel.replace(/^lib-v(?:04[012]|05[0-9]|051[0-8]|06[0-9]|061[0123456789])(?=\/|$)/,'lib');
      if (key==='lib') {
        check(installed || rel==='lib-v0619','Incompatible legacy lib in 0.6.19');
        check(!library,'Mixed library directories');
        library=rel;
      }
      if (entry.isDirectory()) {
        check(['lib','lib/engine','lib/presets','lib/vendor','lib/vendor/companion','ui'].includes(key),'Unmanaged directory');
        visit(rel+'/');
      } else {
        check(entry.isFile() && (cards.includes(rel) || (installed && /^lib-v(?:042|05[0-9]|051[0-8]|06[0-9]|061[012345678])\/cards\.(mjs|json)$/.test(rel)) || assets.has(key) || /^lib\/engine\/[a-z][a-z0-9-]*\.mjs$/.test(key) ||
          (installed && rel===receipt)),'Unmanaged or unsafe file');
        paths.push(rel);
      }
    }
  }
  visit('');
  if (installed) check(paths.includes(receipt),'Unmanaged workbench');
  return Object.fromEntries(paths.map(k=>[k,read(join(dir,k))]));
}
function exact(dir,keys) {
  directory(dir);
  check(JSON.stringify(readdirSync(dir).sort())===JSON.stringify(keys.sort()),'Unexpected package contents');
}
function candidate(sdk,bundle,hot) {
  exact(bundle,['package.json','ifaces.json','icon.svg','workbenches']);
  exact(join(bundle,'workbenches'),[name]);
  for (const file of ['package.json','ifaces.json','icon.svg']) read(join(bundle,file));
  const files=inventory(join(bundle,'workbenches',name));
  const pkg=JSON.parse(files['package.json']);
  check(pkg.name===name && pkg.version===current && pkg.penguin?.version==='2026.12.27.3' &&
    [...cards,...presets.map(path=>`lib-v0619/${path}`),
      ...['life-opportunities','personal-goals','plan-routes','body-dimensions','environment-rules','object-rules','tool-catalog','conversation-tools','cleanup','turn-control','plan-schedule','social-directory','world-management','world-regions','item-catalog','craft-recipes','universe','world-pack','world-design','world-pack-archive','world-pack-ai','memory-protection','soul-memory','soul-migration'].map(k=>`lib-v0619/engine/${k}.mjs`),
      ...['budget','growth','admin','connections','upgrade'].map(k=>`lib-v0619/engine/town-${k}.mjs`),'index.ts','lib-v0619/service.mjs','lib-v0619/local.mjs','lib-v0619/engine/town-maintenance.mjs','lib-v0619/engine/town-archive.mjs',
      'lib-v0619/engine/town.mjs','lib-v0619/engine/store.mjs','ui/town.html','ui/town.js','ui/town.css'].every(k=>files[k]?.length),
    'Incompatible workbench package');
  if (hot) check(files['lib-v0619/engine/hot-update.mjs']?.length &&
    files['lib-v0619/service.mjs'].includes('await waitForUpdate(') && files['lib-v0619/service.mjs'].includes('confirmUpdate(') &&
    files['index.ts'].includes('lib-v0619/service.mjs'),'Missing hot update support');
  const plugin=sdk.readLibraryPackage(bundle);
  const [wb]=plugin.workbenches;
  check(plugin.name===name && plugin.packageName==='@local/ema-friends' && plugin.version===current &&
    plugin.workbenches.length===1 && wb.name===name && wb.version===pkg.penguin.version &&
    !plugin.skills.length && !plugin.hooks && !plugin.mcpServers.length,'Incompatible plugin package');
  const payload={...wb.files,...wb.assets};
  check(digest(payload)===digest(files),'SDK package mismatch');
  files[receipt]=Buffer.from(JSON.stringify({name,plugin:name,version:wb.version,pluginVersion:current,files:Object.keys(payload)}));
  const id=digest(files);
  // Only the exact shipped Bgitns tree (including its SDK receipt) predates M1.
  // This is not a new upgrade or rollback predecessor for same-version builds.
  const shipped0619='0d2db3c581106df74b2d69dfd1cb28fe522abb9133a8a54815bcdb7fdddb68ab';
  check(id===shipped0619 || ['mod-archive','mod-loader','visual-pack','mod-state','mod-content']
    .every(k=>files[`lib-v0619/engine/${k}.mjs`]?.length),'Incompatible workbench package');
  return {plugin,id};
}
function inspect(dir,expected,live=false) {
  const files=inventory(dir,true,live);
  check(digest(files)===expected,'Unknown release, receipt or local edits');
  return files;
}
function copy(dir,files) {
  mkdirSync(dir,{mode:0o700});
  for (const [rel,data] of Object.entries(files)) {
    const file=join(dir,rel);
    mkdirSync(dirname(file),{recursive:true,mode:0o700});
    writeFileSync(file,data,{mode:0o600,flag:'wx'});
  }
}

// Node rename cannot exchange nonempty directories. Linux renameat2 either
// publishes the whole tree or leaves both names intact. No two-rename fallback.
function publish(source,target,exchange) {
  execFileSync('/usr/bin/python3',['-I','-B','-S','-c',`
import ctypes, os, sys
rename = ctypes.CDLL(None, use_errno=True).renameat2
if rename(-100, os.fsencode(sys.argv[1]), -100, os.fsencode(sys.argv[2]), int(sys.argv[3])):
    e = ctypes.get_errno()
    raise OSError(e, os.strerror(e))
`,source,target,exchange?'2':'1'],{env:{},stdio:'pipe'});
}

// The archived writers cannot interpret newer grants, objects or life dispatch.
// Recheck the migration guard under writer.lock before any rollback.
async function migratedTown(folder) {
  if (['universe.sqlite','universe.sqlite-wal','universe.sqlite-shm','universe.sqlite-journal','universe-backups','worlds']
    .some(name=>stat(join(folder,name)))) return true;
  const file=join(folder,'town.sqlite');
  if (!stat(file)) return false;
  directory(folder);
  check(stat(file).isFile() && stat(file).nlink===1,'Unsafe town database');
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    return !!db.prepare(`SELECT 1 FROM sqlite_schema WHERE name IN
      ('town_presence','town_pause','ema_recovery','cleanup_failures','world_stage_grants','joint_consents','mat_reading','schedule_index','turn_cutoff',
       'life_opportunities','life_dispatch','commitments','world_objects','town_baselines','turn_tool_sets','mat_body_dimension_registry','town_action_views',
       'mat_body_rule_state','mat_focus_targets','world_facilities','facility_occupancy','world_plant_states',
       'world_sights','world_sight_vias','chat_thread_state','persona_cognitions','cognition_memory_meta','memory_associations','cognition_summaries','cognition_sleep_jobs','cognition_fts',
       'world_entities','entity_containers','entity_fixtures','entity_occupancy','entity_transient_occupancy','entity_consumables','entity_readables','entity_origins','entity_portions','town_environment_config','world_place_environment','world_weather_spans','world_surface_states','world_notes','town_book_revisions','world_place_regions','world_place_sights','town_place_connections','town_place_sight_configs','intent_continuations') LIMIT 1`).get();
  } finally {db.close();}
}

// The pinned predecessor checks this rendezvous before and after acquiring
// its writer. A crash during migration must not let it reopen the old tables.
export async function holdMemory({sdk,root,projectId,agentId,folder,bundle,backup,expectedDigest}) {
  const {maintenanceProof}=await import('../src/town-archive.mjs');
  const {pendingUpdate,saveUpdate}=await import('../src/hot-update.mjs');
  check(maintenanceProof(backup,folder,projectId) && /^[a-f0-9]{64}$/.test(expectedDigest),'BACKUP_PROOF_REQUIRED');
  const target=join(sdk.workbenchesDir(root,projectId,agentId),name);
  inspect(target,prior0613Digest,true);
  const {id:sha256}=candidate(sdk,bundle,false),existing=pendingUpdate(folder);
  if (existing) {
    check(existing.phase==='hold' && existing.memoryVersion===2 && existing.input===expectedDigest && existing.sha256===sha256 &&
      existing.from===prior0613 && existing.to===current,'HANDOVER_PENDING');
    return existing;
  }
  const status=JSON.parse(read(join(target,'.build','status.json')));
  check(status.ok && /^[a-f0-9]{8,64}$/.test(status.revision),'HOT_BUILD_FAILED');
  const first={name:backup.name,sha256:backup.sha256,status:backup.status,worlds:backup.members.length};
  const record={id:randomUUID(),phase:'hold',memoryVersion:2,input:expectedDigest,from:prior0613,to:current,prior:status.revision,sha256,first};
  saveUpdate(folder,record);return record;
}

export async function release({sdk,root,projectId,agentId,folder,bundle,withMaintenance,
  apply=false,hot=false,expectedPlan,onlineMemory=false,memoryApproval,repairChange,rollback=false,passage=false,stopped=false,legacyDigest=previousDigest,soloDigest=pinnedSolo}) {
  check(typeof passage==='boolean','Invalid passage option');
  check(!passage,'--passage is disabled for 0.6.19');
  const {plugin,id}=candidate(sdk,bundle,hot);
  const base=sdk.workbenchesDir(root,projectId,agentId), parent=dirname(base), target=join(base,name);
  const history=join(parent,'.ema-friends-releases'), archive=join(history,id);
  const versions=new Map([[id,current],[prior0618Digest,prior0618],[prior0617Digest,prior0617],[prior0616Digest,prior0616],[prior0615Digest,prior0615],[prior0614Digest,prior0614],[prior0613Digest,prior0613],[prior0612Digest,prior0612],[prior0611Digest,prior0611],[prior0610Digest,prior0610],[prior069Digest,prior069],[prior068Digest,prior068],[prior067Digest,prior067],[prior066Digest,prior066],[prior066hfDigest,prior066hf],[directDigest,direct],[prior064Digest,prior064],[prior063Digest,prior063],[prior062Digest,prior062],[prior062r14Digest,prior062r14],[prior061Digest,prior061],[prior060Digest,prior060],[prior0518Digest,prior0518],[prior0517Digest,prior0517],[prior0516Digest,prior0516],[prior0515Digest,prior0515],[prior0514Digest,prior0514],[prior0513Digest,prior0513],[prior0512Digest,prior0512],[prior0511Digest,prior0511],[prior0510Digest,prior0510],[prior059Digest,prior059],[prior058Digest,prior058],[prior057Digest,prior057],[prior056Digest,prior056],[prior055Digest,prior055],[priorEDigest,priorE],[priorDDigest,priorD],[priorABDigest,priorAB],[modelsDigest,models],[budgetsDigest,budgets],[cardsDigest,cardsRelease],[priorDigest,prior],
    [pairedDigest,paired],[legacyDigest,previous],[soloDigest,solo]]);
  const digests=new Map([...versions].map(([hash,version])=>[version,hash]));
  const pointer=join(archive,'rollback.json');
  // A new build can have multiple predecessors in its archive. Only the recorded
  // source of this upgrade is eligible, never a directory picked by sort order.
  function record(version) {
    return JSON.stringify({release:id,version,sha256:digests.get(version)});
  }
  function rollbackVersion() {
    if (!stat(pointer)) return null;
    const data=read(pointer).toString();
    const version=[...digests.keys()].find(v=>v!==current && record(v)===data);
    check(version,'Invalid rollback pointer');
    return version;
  }
  const state=join(target,'state.json');
  // The two directory inodes survive RENAME_EXCHANGE in either order. Record
  // them before linking so a crash on either side of the syscall is recoverable.
  function linkRecord(stage,file) {
    const pair=[target,stage].map(path=>{
      const s=stat(path);
      return `${s.dev}:${s.ino}`;
    }).sort();
    return JSON.stringify({release:id,pair,dev:file.dev,ino:file.ino});
  }
  function pendingLink() {
    const live=stat(state);
    if (!live) return null;
    check(live.isFile() && [1,2].includes(live.nlink),'Unsafe host state');
    if (live.nlink===1) return null;
    check(stat(archive),'Unsafe host state');
    directory(archive);
    for (const entry of readdirSync(archive,{withFileTypes:true})) {
      if (!entry.isDirectory() || !/^\.stage-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
      const tmp=join(archive,entry.name), owner=stat(tmp);
      if (owner.uid!==process.getuid() || owner.mode&0o077) continue;
      const marker=join(tmp,'state-link.json');
      const proofStat=stat(marker);
      if (!proofStat || proofStat.uid!==owner.uid || proofStat.mode&0o077) continue;
      const proof=read(marker).toString();
      // Never take a path from disk. Only our fixed staging locations qualify.
      for (const stage of [join(tmp,name),join(sdk.workbenchesDir(tmp,projectId,agentId),name)]) {
        if (!stat(stage)) continue;
        directory(stage);
        const other=join(stage,'state.json'), saved=stat(other);
        if (saved?.isFile() && saved.nlink===2 && saved.dev===live.dev && saved.ino===live.ino &&
            proof===linkRecord(stage,live)) {
          const stagedHash=digest(inventory(stage,true,true));
          check(versions.has(stagedHash) && (stagedHash===id)!==(before===id),'Unsafe recovery tree');
          return {other,marker,restoring:stage===join(tmp,name)};
        }
      }
    }
    throw Error('Unsafe host state');
  }
  function active() {
    directory(parent);
    if (!stat(base)) return null;
    directory(base);
    if (!stat(target)) return null;
    const files=inventory(target,true,true);
    const hash=digest(files);
    check(versions.has(hash),'Unknown release, receipt or local edits');
    return hash;
  }
  const before=active();
  if (stat(history)) {
    directory(history);
    if (stat(archive)) directory(archive);
  }
  const pending=before && pendingLink();
  const from=versions.get(before)??null;
  const recorded=rollbackVersion();
  const fallback=before===id?recorded:from;
  const oldCopy=fallback && join(archive,fallback);
  const resumeRollback=pending?.restoring && from===recorded;
  if (rollback) check(recorded && (before===id || resumeRollback),'Rollback requires a recorded predecessor of this release');
  const next=rollback?digests.get(recorded):id;
  const {pendingUpdate,saveUpdate}=stat(join(folder,'hot-update.json'))?await import('../src/hot-update.mjs'):{};
  const hold=pendingUpdate?.(folder);
  if (repairChange!==undefined) {
    check(typeof repairChange==='string' && /^[a-f0-9]{64}$/.test(repairChange),'INVALID_REPAIR_CHANGE');
    // After exchange only verify this upgrade or finish its proven state link.
    check(hot===true && !rollback && !stopped && !onlineMemory && memoryApproval===undefined &&
      current==='0.6.16' && (before===prior0615Digest || before===id && recorded===prior0615 &&
        (!apply || pending && !pending.restoring && hold?.phase==='hold')) &&
      stat(folder) && (!hold || !hold.onlineMemory && !hold.memoryVersion && hold.from===prior0615 &&
        hold.to===current && hold.sha256===id),'HOT_INCOMPATIBLE');
  }
  // Only the dedicated, approved handover may publish a waiting service
  // before the memory domain is active. Ordinary and offline paths stay closed.
  if (hold?.onlineMemory) check(onlineMemory,'HANDOVER_PENDING');
  if (onlineMemory) {
    check(hot && !rollback && !stopped && next===id && (before===prior0613Digest ||
      before===id && recorded===prior0613),'HOT_INCOMPATIBLE');
    if (hold) check(!hold.memoryVersion && hold.from===prior0613 && hold.to===current && hold.sha256===id &&
      /^[a-f0-9]{64}$/.test(hold.onlineMemory?.approval) && (before===id || hold.phase==='hold'),'HANDOVER_PENDING');
    if (apply) check(hold?.phase==='hold' && memoryApproval===hold.onlineMemory.approval,'MEMORY_APPROVAL_REQUIRED');
  }
  const online=(onlineMemory && before===prior0613Digest || before===prior0618Digest || before===prior0617Digest || before===prior0616Digest || before===prior0615Digest || before===prior0614Digest || before===prior0612Digest || before===prior0611Digest || before===prior0610Digest || before===prior069Digest || before===prior068Digest || before===prior067Digest || before===prior066Digest || before===prior066hfDigest || before===directDigest || before===prior064Digest) && next===id;
  // The archived solo application uses its own separate store. Keep the conservative
  // migration guard until a predecessor is explicitly certified for downgrade.
  const townRollback=rollback && recorded!==solo;
  const compatibleMemory=async()=>{
    if (!rollback && stat(folder)) {
      const {checkMemoryStartup}=await import('../src/town-archive.mjs');
      try {checkMemoryStartup({folder,projectId});}
      catch (error) {
        if (!(onlineMemory && (hold?.phase==='hold' || !hold && before===prior0613Digest) &&
          error.message==='MEMORY_MIGRATION_REQUIRED')) throw error;
      }
    }
  };
  await compatibleMemory();
  if (!townRollback && stat(folder)) {
    const {inspectInstallation}=await import('../src/town-archive.mjs');
    inspectInstallation({folder,projectId,repairChange});
  }
  const rollbackBlocked=!!(townRollback && await migratedTown(folder));
  if (rollback) inspect(oldCopy,next);
  const action=rollback?'rollback':before===null?'install':before===id?'verify':'upgrade';
  const report={action,dryRun:!apply,from,to:versions.get(next),rollbackVersion:fallback,
    recoverStateLink:!!pending,...(rollback && {rollbackBlocked}),sha256:next,requiresHostStopped:before===legacyDigest || next===legacyDigest || before===prior0613Digest && next===id && !onlineMemory};
  if (hot && apply) check(!rollback && !stopped && expectedPlan?.dryRun===true &&
    Object.keys(report).every(key=>key==='dryRun' || report[key]===expectedPlan[key]),'HOT_SCOPE_CHANGED');
  const backup=before && join(archive,report.from);
  if (before && before!==next && stat(backup)) inspect(backup,before);
  const migration=hold?.memoryVersion===2;
  if (migration) {
    check(hold.phase==='hold' && hold.from===prior0613 && hold.to===current && hold.sha256===next &&
      (before===prior0613Digest || before===next && recorded===prior0613),'HANDOVER_PENDING');
    const {previewMemory}=await import('../src/soul-migration.mjs');
    const plan=previewMemory({folder,projectId});
    check(plan.status==='ACTIVE' && plan.digest===hold.input,'STALE_MEMORY_PLAN');
    report.requiresHostStopped=true;report.memoryHold=true;
  }
  if (!apply || (before===next && !pending && !migration)) return report;
  check(!rollbackBlocked,'INCOMPATIBLE_TOWN_ROLLBACK');
  check(!report.requiresHostStopped || stopped,'Stop the host and declare --host-stopped before changing legacy code');
  await withMaintenance(folder,async batch=>{
    if (migration) {
      const {maintenanceProof,verifyUniverse}=await import('../src/town-archive.mjs');
      check(maintenanceProof(batch,folder,projectId) && verifyUniverse({folder,projectId,name:hold.first.name}).sha256===hold.first.sha256,'STALE_BATCH');
    }
    await compatibleMemory();
    check(active()===before && rollbackVersion()===recorded,'Release changed before maintenance');
    if (townRollback) check(!await migratedTown(folder),'INCOMPATIBLE_TOWN_ROLLBACK');
    if (before) check(pendingLink()?.other===pending?.other,'Host state changed before maintenance');
    const finish=()=>{
      if (!migration) return;
      check(active()===next && pendingUpdate(folder)?.id===hold.id,'HANDOVER_PENDING');
      saveUpdate(folder,null);
    };
    if (pending) {
      unlinkSync(pending.other);
      unlinkSync(pending.marker);
      check(stat(state)?.nlink===1,'Failed to recover host state');
    }
    if (before===next) return finish();
    for (const dir of [base,history,archive]) {
      if (!stat(dir)) mkdirSync(dir,{mode:0o700});
      directory(dir);
    }
    const tmp=mkdtempSync(join(archive,'.stage-'));
    let preserve=false;
    try {
      let stage;
      if (rollback) {
        stage=join(tmp,name);
        copy(stage,inspect(oldCopy,next));
      } else {
        await sdk.assertPluginWorkbenchesInstallable(tmp,projectId,agentId,[plugin]);
        await sdk.installPluginWorkbenches(tmp,projectId,agentId,plugin);
        stage=join(sdk.workbenchesDir(tmp,projectId,agentId),name);
      }
      inspect(stage,next);
      if (before) {
        if (!stat(backup)) {
          const snapshot=join(tmp,'backup');
          copy(snapshot,inspect(target,before,true));
          inspect(snapshot,before);
          publish(snapshot,backup,false);
        }
        inspect(backup,before);
      }
      check(active()===before && rollbackVersion()===recorded,'Release changed during staging');
      if (!rollback && from) {
        const metadata=join(tmp,'rollback.json');
        writeFileSync(metadata,record(from),{mode:0o600,flag:'wx'});
        renameSync(metadata,pointer);
        check(rollbackVersion()===from,'Failed to record rollback target');
      } else if (!before && recorded) {
        // A fresh install has no predecessor, even after a manual uninstall.
        publish(pointer,join(tmp,'stale-pointer'),false);
      }
      // Share the existing state inode across the exchange, then release the
      // retired name. Even an open writer keeps the same file. No state bytes
      // are copied into the package or its backup.
      const retired=join(stage,'state.json'), marker=join(tmp,'state-link.json');
      const original=before && stat(state);
      if (original) {
        check(original.isFile() && original.nlink===1,'Unsafe host state');
        writeFileSync(marker,linkRecord(stage,original),{mode:0o600,flag:'wx',flush:true});
        linkSync(state,retired);
      }
      const staged=stat(stage);
      try {
        publish(stage,target,!!before);
      } catch (error) {
        // A helper could exit after the syscall. Resolve ambiguous completion
        // from the directory identity before cleaning up either tree.
        const live=stat(target);
        if (live?.ino!==staged.ino || live.dev!==staged.dev) throw error;
      }
      try {
        if (before) inspect(stage,before,true);
        inspect(target,next,true);
        const saved=stat(retired);
        check(saved?.ino===original?.ino && saved?.dev===original?.dev,'Host state changed during switch');
        if (original) {
          const live=stat(state);
          check(live?.ino===original.ino && live.dev===original.dev,'Host state changed during switch');
        }
      } catch (error) {
        preserve=true;
        // Once an online exchange is visible, the replacement may already
        // own the writer. Never auto-start the old writer against its schema.
        if (online) throw Error('ONLINE_EXCHANGE_NEEDS_ATTENTION',{cause:error});
        publish(target,stage,!!before);
        if (original && stat(retired)?.ino===original.ino) unlinkSync(retired);
        check(active()===before,'Failed to verify restored release');
        throw error;
      }
      if (before) {
        preserve=true;
        if (original) {unlinkSync(retired);unlinkSync(marker);}
        // Keep opaque build outputs out of the new executable tree. Preserve
        // the whole retired tree if the host populated its cache while live.
        preserve=caches.some(key=>stat(join(stage,key)));
      }
    } finally {
      if (!preserve) rmSync(tmp,{recursive:true,force:true});
    }
    finish();
  },{online,...(migration && {memoryHold:hold.id})});
  return report;
}
