import test from 'node:test';
import assert from 'node:assert/strict';
import {syncBuiltinESMExports} from 'node:module';
import childProcess,{execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,existsSync,linkSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {Socket} from 'node:net';
import {homedir,tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {harborAssets,harborEngines} from '../scripts/harbor-assets.mjs';
import {parseOptions,release} from '../scripts/friends-release.mjs';

const repo=resolve(import.meta.dirname,'..');
const presetFiles=['seaside','cyber-loft','arcane-courtyard'].map(id=>`presets/${id}.pack.json`);
const modEngines=['mod-archive','mod-loader','visual-pack','mod-state','mod-content'];
const shipped0619=join(repo,'dist/ema-friends-Bgitns/package');
const soloPackage=join(repo,'dist/ema-friends-upXshy/package');
const townPackages={
  '0.6.19':shipped0619,
  '0.6.13':join(repo,'dist/ema-friends-kTc7a2/package'),
  '0.6.12':join(repo,'dist/ema-friends-UZOkPo/package'),
  '0.6.11':join(repo,'dist/ema-friends-tvbzaF/package'),
  '0.6.10':join(repo,'dist/ema-friends-DWdoBK/package'),
  '0.6.9':join(repo,'dist/ema-friends-v13Kly/package'),
  '0.6.8':join(repo,'dist/ema-friends-iSdlFn/package'),
  '0.6.7':join(repo,'dist/ema-friends-AXyzGj/package'),
  '0.6.6':join(repo,'dist/ema-friends-vPW0nx/package'),
  '0.6.5':join(repo,'dist/ema-friends-1A2PdC/package'),
  '0.6.4':join(repo,'dist/ema-friends-F83Wpx/package'),
  '0.6.3':join(repo,'dist/ema-friends-Da75lV/package'),
  '0.6.2':join(repo,'dist/ema-friends-f7v7OW/package'),
  '0.6.1':join(repo,'dist/ema-friends-aphgu9/package'),
  '0.6.0':join(repo,'dist/ema-friends-5FnheR/package'),
  '0.5.18':join(repo,'dist/ema-friends-a2llcc/package'),
  '0.5.17':join(repo,'dist/ema-friends-3GzGDf/package'),
  '0.5.16':join(repo,'dist/ema-friends-GFXezq/package'),
  '0.5.15':join(repo,'dist/ema-friends-sH2Y0l/package'),
  '0.5.14':join(repo,'dist/ema-friends-Fuis05/package'),
  '0.5.13':join(repo,'dist/ema-friends-NdUEoH/package'),
  '0.5.12':join(repo,'dist/ema-friends-C9ZqaF/package'),
  '0.5.11':join(repo,'dist/ema-friends-hRMtVs/package'),
  '0.5.10':join(repo,'dist/ema-friends-7e4mel/package'),
  '0.5.9':join(repo,'dist/ema-friends-Fm5ILW/package'),
  '0.5.8':join(repo,'dist/ema-friends-dOSD8y/package'),
  '0.5.7':join(repo,'dist/ema-friends-Dpi5ID/package'),
  '0.5.6':join(repo,'dist/ema-friends-8O5aQI/package'),
  '0.5.5':join(repo,'dist/ema-friends-dArYae/package'),
  '0.5.4':join(repo,'dist/ema-friends-CWfRyu/package'),
  '0.5.3':join(repo,'dist/ema-friends-PZ7JFI/package'),
  '0.5.2':join(repo,'dist/ema-friends-Ke2kXj/package'),
  '0.5.1':join(repo,'dist/ema-friends-SZ6RsY/package'),
  '0.3.1':join(repo,'dist/ema-friends-TGOrk1/package'),
  '0.4.0':join(repo,'dist/ema-friends-cnrU6u/package'),
  '0.4.1':join(repo,'dist/ema-friends-Em1bhe/package'),
  '0.4.2':join(repo,'dist/ema-friends-jvf2Dh/package'),
  '0.5.0':join(repo,'dist/ema-friends-rqflfz/package'),
};
const sha=d=>createHash('sha256').update(d).digest('hex');
const json=value=>JSON.stringify(value);
function tree(dir) {
  return readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>{
    const path=join(f.parentPath,f.name);
    return [path.slice(dir.length+1),sha(readFileSync(path))];
  }).sort(([a],[b])=>a<b?-1:1);
}
function put(file,body) {
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,body);
}
function fixture(bundle,version='0.6.21') {
  const legacy=version!=='0.6.21', name='ema-friends';
  const build={'0.2.0':'2026.12.18.2','0.3.1':'2026.12.18.4','0.6.21':'2026.12.31.1'}[version];
  put(join(bundle,'package.json'),json({name:'@local/ema-friends',version}));
  put(join(bundle,'icon.svg'),'<svg/>');
  put(join(bundle,'ifaces.json'),json({hash:'a'.repeat(64),ifaces:{},types:{},modules:{Test:{name:'Test',kind:'component',requires:{},provides:{},children:[],contributes:{
    'PluginLibraryModule.workbenches':[{id:'ema-friends.workbench',name,path:'workbenches/ema-friends'}]
  }}},plugin:{modules:['Test'],replaces:[]}}));
  const code=join(bundle,'workbenches',name);
  put(join(code,'package.json'),json({name,version,penguin:{version:build,modules:[{name:'Workbench'}]}}));
  const lib=legacy?'lib':'lib-v0621';
  const engines=version==='0.2.0'?['cognition','core','delivery','gate','life-tools','material','penguin',
    'penguin-worker','planning','runtime','solo','stages','store','world']:['town','store'];
  if (!legacy) engines.push(...modEngines,...harborEngines,'town-upgrade','life-opportunities','personal-goals','plan-routes','body-dimensions','environment-rules','object-rules','tool-catalog','conversation-tools','cleanup','turn-control','plan-schedule','social-directory','world-management','world-regions','item-catalog','craft-recipes','universe','world-pack','world-design','world-pack-archive','world-pack-ai','memory-protection','soul-memory','soul-migration','town-maintenance','town-archive','town-growth','town-connections','town-admin','town-budget');
  const ui=version==='0.2.0'?['app.js','icon.svg','index.html','style.css','window.svg']:['town.html','town.js','town.css'];
  put(join(code,'index.ts'),`import './${lib}/service.mjs';`);
  for (const file of ['service.mjs','local.mjs','atori.json','seaside.json']) put(join(code,lib,file),version);
  if (!legacy) {
    for (const path of harborAssets) put(join(code,path),version);
    put(join(code,lib,'cards.mjs'),'export default [];');
    put(join(code,lib,'cards.json'),'[]');
    for (const file of presetFiles) {
      put(join(code,lib,file),readFileSync(join(repo,'plugin/workbenches/ema-friends/lib',file)));
    }
  }
  for (const file of engines) put(join(code,lib,'engine',file+'.mjs'),version);
  for (const file of ui) put(join(code,'ui',file),version);
  put(join(code,'ui/avatar.png'),Buffer.from([0,255,1]));
}

// Run SDK imports in a fresh process with no inherited Penguin settings or home.
if (process.argv[2]!=='isolated') {
  const scenarios=['modules','install','upgrade','refuse','failure','lock','exchange','solo','interrupt'];
  if (existsSync(soloPackage)) scenarios.push('solo-offline');
  for (const [version,path] of Object.entries(townPackages)) if (existsSync(path)) scenarios.push(version);
  for (const scenario of scenarios) test(`D03 managed workbench ${scenario}`,t=>{
    const dir=mkdtempSync(join(tmpdir(),'ema-release-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const lib=resolve(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'));
    execFileSync(process.execPath,[import.meta.filename,'isolated',scenario],{cwd:dir,timeout:30000,env:{
      HOME:dir,TMPDIR:dir,PENGUIN_LIB:lib,PENGUIN_HOME:join(dir,'host'),PENGUIN_MACHINE_HOME:join(dir,'machine')}});
  });
} else {
  assert.equal(process.cwd(),process.env.HOME);
  assert.equal(process.env.PENGUIN_HOME,resolve('host'));
  assert.equal(process.env.PENGUIN_MACHINE_HOME,resolve('machine'));
  assert.match(process.cwd(),/\/ema-release-[a-zA-Z0-9]{6}$/);
  Socket.prototype.connect=globalThis.fetch=()=>{throw Error('Network disabled');};
  const sdk=await import(join(process.env.PENGUIN_LIB,'node_modules/@prismshadow/penguin-core/dist/index.js'));
  const root=process.env.PENGUIN_HOME, projectId='default_project',agentId='ema_leader',folder=resolve('private');
  const base=sdk.workbenchesDir(root,projectId,agentId), target=join(base,'ema-friends');
  mkdirSync(dirname(base),{recursive:true});
  const build=resolve('dist/ema-friends-fixture'),bundle=join(build,'package');
  fixture(bundle);
  put(resolve('dist/friends-build.txt'),build+'\n');
  let locks=0;
  const args={sdk,root,projectId,agentId,bundle,folder,async withMaintenance(path,fn){
    assert.equal(path,folder);locks++;return fn();
  }};
  const run=options=>release({...args,...options});
  const apply={apply:true,stopped:true};
  const scenario=process.argv[3];
  if (scenario==='modules') {
    for (const asset of ['ui/town-isle.js','ui/town-isle.css','ui/town-isle.LICENSE.txt']) assert.ok(harborAssets.includes(asset),asset);
    for (const name of ['isle-map','isle-world']) assert.ok(harborEngines.includes(name),name);
    const engine=join(bundle,'workbenches','ema-friends','lib-v0621','engine');
    const plan=await run();
    assert.equal(plan.dryRun,true);
    const files=[...[...modEngines,...harborEngines].map(name=>join(engine,name+'.mjs')),
      ...harborAssets.map(path=>join(bundle,'workbenches','ema-friends',path))];
    for (const file of files) {
      const saved=readFileSync(file);
      rmSync(file);
      await assert.rejects(run(),/Incompatible workbench/);
      put(file,'');
      await assert.rejects(run(),/Incompatible workbench/);
      put(file,saved);
    }
    assert.deepEqual(await run(),plan);
    for (const name of modEngines) rmSync(join(engine,name+'.mjs'));
    await assert.rejects(run(),/Incompatible workbench/);
    if (existsSync(shipped0619)) {
      // Bgitns is a recognized predecessor only, never a candidate.
      await assert.rejects(run({bundle:shipped0619,hot:true}),/legacy lib/);
    }
    assert.equal(locks,0);
    assert.equal(existsSync(target),false);
  } else if (Object.hasOwn(townPackages,scenario)) {
    // Only copy the offline release files into this test's temporary project.
    const {acquireWriter,withMaintenance}=await import('../src/town-maintenance.mjs');
    const pkg=sdk.readLibraryPackage(townPackages[scenario]);
    assert.equal(pkg.version,scenario);
    await sdk.installPluginWorkbenches(root,projectId,agentId,pkg);
    const original=tree(target),online=['0.6.19','0.6.12','0.6.11','0.6.10','0.6.9','0.6.8','0.6.7','0.6.6','0.6.5','0.6.4'].includes(scenario),stopped=scenario==='0.3.1';
    if (scenario==='0.6.19') {
      assert.equal(pkg.workbenches[0].version,'2026.12.27.3');
      assert.equal(sha(json(original)),'0d2db3c581106df74b2d69dfd1cb28fe522abb9133a8a54815bcdb7fdddb68ab');
    } else if (scenario==='0.6.13') {
      assert.equal(pkg.workbenches[0].version,'2026.12.24.4');
      assert.equal(sha(json(original)),'d5ed32671251f0d4ca4ba3978545b9d10e69ac4cc73ecb166aa9ee4ac34f4c7f');
    } else if (scenario==='0.6.12') {
      assert.equal(pkg.workbenches[0].version,'2026.12.24.3');
      assert.equal(sha(json(original)),'4189b22ef68fec9a074234c2e9df3e3cccf9f5e5be628b3fd46b0f2558306459');
    } else if (scenario==='0.6.11') {
      assert.equal(pkg.workbenches[0].version,'2026.12.24.2');
      assert.equal(sha(json(original)),'19fc7c93e44a1f0a819bcc4a1c8204def22b5a710a26c68d55328c1275ca2328');
    } else if (scenario==='0.6.10') {
      assert.equal(pkg.workbenches[0].version,'2026.12.24.1');
      assert.equal(sha(json(original)),'0efd8c7244906c9a0446d71f4e538cd3951c42cf6bf9d88bbc164b6a1e4420f6');
    } else if (scenario==='0.6.9') {
      assert.equal(pkg.workbenches[0].version,'2026.12.23.2');
      assert.equal(sha(json(original)),'fb68497b8e4965d54fcbdcc034fa3ce93c87f67f81d91e53dba27a31bc1beae7');
    } else if (scenario==='0.6.8') {
      assert.equal(pkg.workbenches[0].version,'2026.12.23.1');
      assert.equal(sha(json(original)),'f63e458e180edfe01fc58f5d7d2134fd8a7480c3d7e38fad95ca966c4857cb92');
    } else if (scenario==='0.6.7') {
      assert.equal(pkg.workbenches[0].version,'2026.12.22.2');
      assert.equal(sha(json(original)),'d2e6be82ce14161810d99923bd6f4cf4673e8418b36d016b65fbf1b1948032a6');
    } else if (scenario==='0.6.6') {
      assert.equal(pkg.workbenches[0].version,'2026.12.22.1');
      assert.equal(sha(json(original)),'f5e99f2f9838ba891d656d5ccdb00fa06b11c9b4eae3e6a79d7ee37e27f0377e');
    } else if (scenario==='0.6.5') {
      assert.equal(pkg.workbenches[0].version,'2026.12.21.6');
      assert.equal(sha(json(original)),'ceb287f23bc856ac63e957b289e5221d168a788444bbadbda45ac08ad1ecf765');
    } else if (scenario==='0.6.4') {
      assert.equal(pkg.workbenches[0].version,'2026.12.21.5');
      assert.equal(sha(json(original)),'247994823dba719fadf40c10a358a0dfc89e40d847a2eb0de697725eba5a4610');
    } else if (scenario==='0.6.3') {
      assert.equal(pkg.workbenches[0].version,'2026.12.21.4');
      assert.equal(sha(json(original)),'5ae8ad5ec97a1f224514c022f677bf987e9a39128a7a866ea86c12936ca805e1');
    } else if (scenario==='0.6.2') {
      assert.equal(pkg.workbenches[0].version,'2026.12.21.3');
      assert.equal(sha(json(original)),'8d6f8924e5d74bddb235b12f8f3dd0dbbd389657a95904c60482ee1648ea3771');
    } else if (scenario==='0.6.1') {
      assert.equal(pkg.workbenches[0].version,'2026.12.21.2');
      assert.equal(sha(json(original)),'a119e170569c1051d4924aba20a3a5e9b24be568d8172cd060e8666a2b09d9eb');
    } else if (scenario==='0.6.0') {
      assert.equal(pkg.workbenches[0].version,'2026.12.21.1');
      assert.equal(sha(json(original)),'95b47d111f7f7628edf4607b435ae907cc9a83c418fd32cf077a7d727ac42515');
    } else if (scenario==='0.5.18') {
      assert.equal(pkg.workbenches[0].version,'2026.12.20.8');
      assert.equal(sha(json(original)),'eee59d3a0ddbe78370ae1a64f1e52a913328059d510990e02ac9ac313ea1a6c6');
    } else if (scenario==='0.5.17') {
      assert.equal(pkg.workbenches[0].version,'2026.12.20.7');
      assert.equal(sha(json(original)),'e0b89b68c4555a77b24920aec08d2c62e03ff5a79b7fdd82ac49d42132947161');
    } else if (scenario==='0.5.16') {
      assert.equal(pkg.workbenches[0].version,'2026.12.20.6');
      assert.equal(sha(json(original)),'03ff8adabcf2768504946f037a3717164fa2f131ce0d5d3a711c1fa4095d0f87');
    } else if (scenario==='0.5.15') {
      assert.equal(pkg.workbenches[0].version,'2026.12.20.5');
      assert.equal(sha(json(original)),'f87be036d26a43b10045c0d634acb8e3fde15771dc781c510ee94db2cca6852e');
    } else if (scenario==='0.5.14') {
      assert.equal(pkg.workbenches[0].version,'2026.12.20.4');
      assert.equal(sha(json(original)),'d375c3f946376bfb84200191811bb68f618197dba501e955d96cc0a4d3541291');
    } else if (scenario==='0.5.13') {
      assert.equal(pkg.workbenches[0].version,'2026.12.20.3');
      assert.equal(sha(json(original)),'ed3e048a480b13055751240bfb9e96306f1d4b228974a1cb589b68fb324ad4a6');
    } else if (scenario==='0.5.12') {
      assert.equal(pkg.workbenches[0].version,'2026.12.20.2');
      assert.equal(sha(json(original)),'6ec07cbc1bdc33f50b5dcb37a4f7f7a80285c89df5f1628bfc78da82ca114939');
    } else if (scenario==='0.5.11') {
      assert.equal(pkg.workbenches[0].version,'2026.12.20.1');
      assert.equal(sha(json(original)),'04bd6a6ebc2ff32b8d5c9be9dfbcf42636e97f6a271d4165471bc71096a21099');
    } else if (scenario==='0.5.10') {
      assert.equal(pkg.workbenches[0].version,'2026.12.19.12');
      assert.equal(sha(json(original)),'0dd368ae18683c40619ea8219ef662929b51c776bbe7929ef02cbe942a23ca23');
    } else if (scenario==='0.5.9') {
      assert.equal(pkg.workbenches[0].version,'2026.12.19.11');
      assert.equal(sha(json(original)),'f60259448843320b25f9f0eb8522b67f676de779a1af792c577fa0bf750ed846');
    } else if (scenario==='0.5.8') {
      assert.equal(pkg.workbenches[0].version,'2026.12.19.10');
      assert.equal(sha(json(original)),'56f942813d6dc5fbaa8a0e871bc0c822c08ed2441c3240736b563722f652fd4f');
    } else if (scenario==='0.5.7') {
      assert.equal(pkg.workbenches[0].version,'2026.12.19.9');
      assert.equal(sha(json(original)),'dba2c4bd23a7b852ae28992fd8d2107e1d7fb82fadc294198cb7fe7da2d037fa');
    } else if (scenario==='0.5.6') {
      assert.equal(pkg.workbenches[0].version,'2026.12.19.8');
      assert.equal(sha(json(original)),'3f286f0291fbdf18e8cf0e8e433ab1e9be6856388c5b0f87f64ae5d32a35ecaf');
    } else if (scenario==='0.5.5') {
      assert.equal(pkg.workbenches[0].version,'2026.12.19.7');
      assert.equal(sha(json(original)),'01f43d3463b23789c3cd825d89ea2bbe87acf2939c960041cde2a06b5923134c');
    }
    const plan=await run();
    assert.equal('passage' in plan,false);
    await assert.rejects(run({passage:true,rollback:true}),/--passage is disabled/);
    await assert.rejects(run({passage:true}),/--passage is disabled/);
    assert.equal(plan.from,scenario);assert.equal(plan.to,'0.6.21');
    assert.equal(plan.rollbackVersion,scenario);
    const archive=join(dirname(base),'.ema-friends-releases',plan.sha256);
    assert.equal(plan.requiresHostStopped,stopped || scenario==='0.6.13');
    const lib=join(target,stopped?'lib':'lib-v'+scenario.replaceAll('.',''));
    if (['0.4.2','0.5.0','0.5.1','0.5.2','0.5.3','0.5.4','0.5.5','0.5.6','0.5.7','0.5.8','0.5.9','0.5.10','0.5.11','0.5.12','0.5.13','0.5.14','0.5.15','0.5.16','0.5.17','0.5.18','0.6.0','0.6.1','0.6.2','0.6.3','0.6.4','0.6.5','0.6.6','0.6.7','0.6.8','0.6.9','0.6.10','0.6.11','0.6.12','0.6.13','0.6.19'].includes(scenario)) {
      for (const file of ['cards.mjs','cards.json']) assert.ok(existsSync(join(lib,file)));
    } else {
      put(join(lib,'cards.json'),'[]');
      await assert.rejects(run({apply:true}),/Unmanaged/);
      rmSync(join(lib,'cards.json'));
    }
    const old=readFileSync(join(lib,'service.mjs'));
    put(join(lib,'service.mjs'),'unmanaged changes');
    await assert.rejects(run({apply:true}),/Unknown/);
    put(join(lib,'service.mjs'),old);
    assert.equal(locks,0);
    for (const rollback of [false,true,false]) {
      const before=tree(target),unlock=acquireWriter(folder);
      try {
        // Without a database the online path must stop at the backup guard.
        // Earlier versions must contend for the writer in both directions.
        const stop=stopped || !rollback && scenario==='0.6.13';
        if (stop) await assert.rejects(run({apply:true,rollback}),/--host-stopped/);
        await assert.rejects(run({apply:true,rollback,stopped:stop,withMaintenance}),online&&!rollback?/MISSING_DATABASE/:/WRITER_BUSY/);
        assert.deepEqual(tree(target),before);
      } finally {unlock();}
      const result=await run({apply:true,rollback,stopped:stopped || !rollback && scenario==='0.6.13',withMaintenance:async(path,fn,mode)=>{
        assert.deepEqual(mode,{online:online&&!rollback});return args.withMaintenance(path,fn);
      }});
      assert.equal(result.from,rollback?'0.6.21':scenario);
      assert.equal(result.to,rollback?scenario:'0.6.21');
      if (rollback) assert.deepEqual(tree(target),original);
      else {
        assert.equal(existsSync(lib),false);
        assert.ok(existsSync(join(target,'lib-v0621','service.mjs')));
        assert.equal(sha(json(tree(target))),plan.sha256);
        assert.deepEqual(tree(join(archive,scenario)),original);
        assert.deepEqual(JSON.parse(readFileSync(join(archive,'rollback.json'))),
          {release:plan.sha256,version:scenario,sha256:sha(json(original))});
      }
    }
    assert.equal(locks,3);
    if (online || scenario==='0.5.14' || scenario==='0.5.13' || scenario==='0.5.12' || scenario==='0.5.11' || scenario==='0.5.10' || scenario==='0.5.9' || scenario==='0.5.8' || scenario==='0.5.7' || scenario==='0.5.6') {
      const {DatabaseSync}=await import('node:sqlite');
      const db=new DatabaseSync(join(folder,'town.sqlite'));
      const migrated=tree(target);
      try {
        // Each new marker must protect a partial schema on its own, even if
        // the old life and conversation tables are absent.
        for (const table of ['mat_body_rule_state','mat_focus_targets','world_facilities','facility_occupancy',
          'world_plant_states','world_sights','world_sight_vias','chat_thread_state','persona_cognitions','cognition_memory_meta','memory_associations','cognition_summaries','cognition_sleep_jobs',
          'world_entities','entity_containers','entity_fixtures','entity_occupancy','entity_transient_occupancy','entity_consumables','entity_readables','entity_origins','entity_portions','town_environment_config','world_place_environment','world_weather_spans','world_surface_states','world_notes']) {
          db.exec(`CREATE TABLE ${table}(id TEXT)`);
          assert.equal((await run({rollback:true})).rollbackBlocked,true,table);
          db.exec(`ALTER TABLE ${table} RENAME TO fixture_${table}`);
        }
        assert.equal((await run({rollback:true})).rollbackBlocked,false);
        await assert.rejects(run({...apply,rollback:true,withMaintenance:async(_,fn)=>{
          db.exec('CREATE TABLE life_opportunities(id TEXT)');return fn();
        }}),/INCOMPATIBLE_TOWN_ROLLBACK/);
        assert.equal((await run({rollback:true})).rollbackBlocked,true);
        await assert.rejects(run({...apply,rollback:true}),/INCOMPATIBLE_TOWN_ROLLBACK/);
        assert.deepEqual(tree(target),migrated);
      } finally {db.close();}
    }
  } else if (scenario==='interrupt' || scenario==='crash') {
    const {withMaintenance}=await import('../src/town-maintenance.mjs');
    const state=join(target,'state.json');
    if (scenario==='crash') {
      const exec=childProcess.execFileSync;
      childProcess.execFileSync=(file,argv,options)=>{
        if (argv.at(-2)!==target || argv.at(-1)!=='2') return exec(file,argv,options);
        if (process.argv[4]==='after') exec(file,argv,options);
        process.exit(77); // Hard exit bypasses finally, preserving the second link.
      };
      syncBuiltinESMExports();
      await run({apply:true,withMaintenance,soloDigest:process.argv[5],rollback:process.argv[6]==='back'});
      assert.fail('did not interrupt exchange');
    }
    fixture(resolve('solo'),'0.2.0');
    await sdk.installPluginWorkbenches(root,projectId,agentId,sdk.readLibraryPackage(resolve('solo')));
    args.soloDigest=sha(json(tree(target)));
    put(state,'host state');
    const inode=lstatSync(state).ino;
    for (const direction of ['forward','back']) {
      const rollback=direction==='back';
      for (const point of ['before','after']) {
        const child=spawnSync(process.execPath,[import.meta.filename,'isolated','crash',point,args.soloDigest,direction],{timeout:8000});
        assert.equal(child.status,77,child.stderr.toString());
        assert.equal(lstatSync(state).nlink,2);
        const plan=await run();
        assert.equal(plan.recoverStateLink,true);
        assert.equal(lstatSync(state).nlink,2);
        const change={apply:true,withMaintenance,rollback};
        const archive=join(dirname(base),'.ema-friends-releases',plan.sha256);
        const markers=readdirSync(archive).map(d=>join(archive,d,'state-link.json')).filter(file=>existsSync(file));
        assert.equal(markers.length,1);
        const proof=readFileSync(markers[0]);
        put(markers[0],'{}');
        await assert.rejects(run(change),/Unsafe host state/);
        assert.equal(lstatSync(state).nlink,2);
        put(markers[0],proof);
        await assert.rejects(run({...change,withMaintenance:async()=>{throw Error('busy');}}),/busy/);
        assert.equal(lstatSync(state).nlink,2);
        await run(change);
        assert.equal(lstatSync(state).nlink,1);
        assert.equal(lstatSync(state).ino,inode);
        assert.equal(readFileSync(state,'utf8'),'host state');
        assert.equal((await run()).recoverStateLink,false);
        assert.equal((await run()).from,rollback?'0.2.0':'0.6.21');
        // Return to the starting version for the second crash in each direction.
        if (point==='before') await run({apply:true,withMaintenance,rollback:!rollback});
      }
    }
  } else if (scenario==='solo' || scenario==='solo-offline') {
    const {withMaintenance}=await import('../src/town-maintenance.mjs');
    if (scenario==='solo') fixture(resolve('solo'),'0.2.0');
    const pkg=sdk.readLibraryPackage(scenario==='solo'?resolve('solo'):soloPackage);
    await sdk.installPluginWorkbenches(root,projectId,agentId,pkg);
    const original=tree(target);
    assert.equal(original.length,27);
    if (scenario==='solo') args.soloDigest=sha(json(original));
    const state=join(target,'state.json'),cache=join(target,'.build','nested','output');
    put(state,'host-owned');put(cache,'opaque');
    put(join(target,'.harness','types.d.ts'),'generated');
    const inode=lstatSync(state).ino;
    mkdirSync(folder,{mode:0o700});
    // Even a dangling path is not adopted, recreated or removed by town maintenance.
    const solo=join(folder,'solo.sqlite');
    symlinkSync(resolve('missing'),solo);
    const saved=lstatSync(solo);
    const plan=await run();
    assert.equal(plan.from,'0.2.0');assert.equal(plan.requiresHostStopped,false);
    assert.equal(plan.rollbackVersion,'0.2.0');
    const archive=join(dirname(base),'.ema-friends-releases',plan.sha256);
    assert.equal(existsSync(archive),false);
    const change={apply:true,withMaintenance};
    put(join(target,'other.json'),'unmanaged');
    await assert.rejects(run(change),/Unmanaged/);
    assert.equal(readFileSync(join(target,'other.json'),'utf8'),'unmanaged');
    rmSync(join(target,'other.json'));
    await run(change);
    assert.deepEqual(tree(join(archive,'0.2.0')),original);
    assert.equal(existsSync(join(target,'.build')),false);
    assert.equal(existsSync(join(target,'.harness')),false);
    assert.ok(tree(archive).some(([k,h])=>k.endsWith('/.harness/types.d.ts') && h===sha('generated')));
    assert.equal(existsSync(join(target,'lib')),false);
    assert.equal(existsSync(join(target,'lib-v0621','service.mjs')),true);
    assert.ok(tree(archive).some(([k,h])=>k.endsWith('/.build/nested/output') && h===sha('opaque')));
    assert.equal(lstatSync(state).ino,inode);
    assert.equal(lstatSync(state).nlink,1);
    assert.equal((await run()).rollbackVersion,'0.2.0');
    const pointer=join(archive,'rollback.json');
    const reference=readFileSync(pointer);
    assert.equal(JSON.parse(reference).version,'0.2.0');
    put(pointer,'{}');
    await assert.rejects(run({...change,rollback:true}),/Invalid rollback pointer/);
    put(pointer,reference);
    // A second, valid 0.3.1 backup must not redirect a 0.2.0 rollback.
    fixture(resolve('alternate'),'0.3.1');
    await sdk.installPluginWorkbenches(resolve('second'),projectId,agentId,sdk.readLibraryPackage(resolve('alternate')));
    const other=join(sdk.workbenchesDir(resolve('second'),projectId,agentId),'ema-friends');
    const alternate=tree(other);
    args.legacyDigest=sha(json(alternate));
    for (const [k] of alternate) put(join(archive,'0.3.1',k),readFileSync(join(other,k)));
    const updated=tree(target);
    const back=await run({rollback:true});
    assert.equal(back.to,'0.2.0');assert.equal(back.requiresHostStopped,false);
    put(join(target,'.harness','other.d.ts'),'cache only');
    await run({...change,rollback:true});
    assert.ok(tree(archive).some(([k,h])=>k.endsWith('/.harness/other.d.ts') && h===sha('cache only')));
    assert.deepEqual(tree(target).filter(([k])=>k!=='state.json'),original);
    assert.equal(lstatSync(state).ino,inode);
    linkSync(state,resolve('alias'));
    await assert.rejects(run(),/Unsafe host state/);
    rmSync(resolve('alias'));
    await run(change);
    assert.deepEqual(tree(target),updated);
    assert.equal(lstatSync(solo).ino,saved.ino);
    assert.equal(lstatSync(solo).ctimeMs,saved.ctimeMs);
    assert.equal(existsSync(resolve('missing')),false);
  } else if (scenario==='install') {
    for (const path of ['scripts/install-friends.mjs','scripts/friends-release.mjs','scripts/harbor-assets.mjs','plugin/workbenches/ema-friends/lib/local.mjs']) {
      mkdirSync(dirname(path),{recursive:true});copyFileSync(join(repo,path),path);
    }
    const initial=tree(process.cwd());
    const out=execFileSync(process.execPath,['--permission',`--allow-fs-read=${process.cwd()}`,
      `--allow-fs-read=${process.env.PENGUIN_LIB}`,'scripts/install-friends.mjs']);
    assert.equal(JSON.parse(out).action,'install');
    assert.deepEqual(tree(process.cwd()),initial);
    assert.equal(existsSync(base),false);
    assert.equal(existsSync(resolve('.local')),false);
    assert.throws(()=>parseOptions(['--apply','--force']));
    const defaults={apply:false,rollback:false,stopped:false};
    assert.deepEqual(parseOptions([]),defaults);
    assert.throws(()=>parseOptions(['--','--passage']),/--passage is disabled/);
    assert.throws(()=>parseOptions(['--passage','--rollback']));
    assert.throws(()=>parseOptions(['--passage','--passage']));
    await assert.rejects(run({passage:true}),/--passage is disabled/);
    await assert.rejects(run({passage:'true'}),/Invalid passage/);
    assert.equal((await run({apply:true})).action,'install');
    assert.equal((await run(apply)).action,'verify');
    assert.equal(locks,1);
    await assert.rejects(run({rollback:true}));
    const receipt=JSON.parse(readFileSync(join(target,'.plugin.json')));
    assert.equal(receipt.pluginVersion,'0.6.21');assert.equal(receipt.version,'2026.12.31.1');
    for (const file of ['cards.mjs','cards.json',...presetFiles,...[...modEngines,...harborEngines].map(k=>`engine/${k}.mjs`)]) assert.ok(receipt.files.includes('lib-v0621/'+file));
    for (const asset of harborAssets) assert.ok(receipt.files.includes(asset));
    put(join(target,'lib-v050','service.mjs'),'stale');
    await assert.rejects(run(apply),/Mixed library directories/);
    assert.equal(locks,1);
  } else if (scenario==='lock') {
    const {acquireWriter,withMaintenance}=await import('../src/town-maintenance.mjs');
    const unlock=acquireWriter(folder);
    try {
      await assert.rejects(run({...apply,withMaintenance}),/WRITER_BUSY/);
      assert.equal(existsSync(base),false);
    } finally {unlock();}
    assert.equal((await run({...apply,withMaintenance})).action,'install');
    assert.deepEqual(readdirSync(folder).sort(),['release.lock','writer.lock']);
  } else if (scenario==='refuse') {
    const code=join(bundle,'workbenches','ema-friends');
    const manifest=join(code,'package.json'),savedManifest=readFileSync(manifest);
    const stale=JSON.parse(savedManifest);
    for (const version of ['2026.12.19.2','2026.12.19.9','2026.12.19.10','2026.12.19.11','2026.12.19.12','2026.12.20.1','2026.12.20.8','2026.12.21.1','2026.12.21.5','2026.12.22.1','2026.12.22.2','2026.12.23.1','2026.12.23.2','2026.12.24.3','2026.12.24.4','2026.12.26.1','2026.12.27.1','2026.12.27.2','2026.12.27.3','2026.12.30.1']) {
      stale.penguin.version=version;
      put(manifest,json(stale));
      await assert.rejects(run(apply),/Incompatible workbench/);
    }
    put(manifest,savedManifest);
    for (const file of ['cards.mjs','cards.json',...presetFiles]) {
      const path=join(code,'lib-v0621',file),saved=readFileSync(path);
      rmSync(path);
      await assert.rejects(run(apply),/Incompatible workbench/);
      put(path,'');
      await assert.rejects(run(apply),/Incompatible workbench/);
      put(path,saved);
    }
    for (const old of ['lib-v040','lib-v041','lib-v042','lib-v050','lib-v051','lib-v052','lib-v053','lib-v054','lib-v055','lib-v056','lib-v057','lib-v058','lib-v059','lib-v0510','lib-v0511','lib-v0518','lib-v060','lib-v069','lib-v0619','lib-v0620']) {
      put(join(code,old,'cards.json'),'[]');
      await assert.rejects(run(apply),/legacy lib/);
      rmSync(join(code,old),{recursive:true});
    }
    put(join(code,'lib','extra.mjs'),'mixed');
    await assert.rejects(run(apply),/legacy lib/);
    rmSync(join(code,'lib'),{recursive:true});
    renameSync(join(code,'lib-v0621'),join(code,'lib'));
    await assert.rejects(run(apply),/legacy lib/);
    renameSync(join(code,'lib'),join(code,'lib-v0621'));
    mkdirSync(target,{recursive:true});
    await assert.rejects(run(apply),/Empty/);
    put(join(target,'index.ts'),'local edits');
    await assert.rejects(run(apply),/Unmanaged/);
    put(join(target,'.plugin.json'),json({plugin:'other',files:['../../state.json']}));
    await assert.rejects(run(apply),/Unknown/);
    symlinkSync(resolve('absent'),join(target,'ui'));
    await assert.rejects(run(apply),/unsafe/);
    rmSync(join(target,'ui'));
    linkSync(join(target,'index.ts'),resolve('alias'));
    await assert.rejects(run(apply),/unsafe/);
    fixture(bundle,'0.3.1');
    await assert.rejects(run(apply),/Incompatible/);
    assert.equal(locks,0);
  } else {
    fixture(resolve('legacy'),'0.3.1');
    await sdk.installPluginWorkbenches(root,projectId,agentId,sdk.readLibraryPackage(resolve('legacy')));
    const original=tree(target);
    await assert.rejects(run(apply),/Unknown/); // Same version, different bytes than shipped 0.3.1.
    args.legacyDigest=sha(json(original));
    const plan=await run();
    assert.equal(plan.action,'upgrade');
    assert.equal(plan.rollbackVersion,'0.3.1');
    await assert.rejects(run({apply:true}),/--host-stopped/);
    assert.equal(locks,0);
    if (scenario==='exchange') {
      const exec=childProcess.execFileSync;
      let injected=false;
      childProcess.execFileSync=(file,argv,options)=>{
        const out=exec(file,argv,options);
        if (argv.at(-2)===target && argv.at(-1)==='2') {
          injected=true;
          put(join(target,'index.ts'),'post-switch failure');
        }
        return out;
      };
      syncBuiltinESMExports();
      try {await assert.rejects(run(apply),/Unknown/);}
      finally {childProcess.execFileSync=exec;syncBuiltinESMExports();}
      assert.ok(injected);
      assert.deepEqual(tree(target),original);
    } else if (scenario==='upgrade') {
      await run(apply);
      const updated=tree(target);
      const history=join(dirname(base),'.ema-friends-releases',plan.sha256);
      assert.deepEqual(tree(join(history,'0.3.1')),original);
      assert.equal((await run({rollback:true})).action,'rollback');
      await assert.rejects(run({rollback:true,apply:true}),/--host-stopped/);
      assert.deepEqual(tree(target),updated);
      await run({...apply,rollback:true});
      assert.deepEqual(tree(target),original);
      assert.deepEqual(tree(join(history,'0.6.21')),updated);
      await run(apply);
      assert.deepEqual(tree(target),updated);
      put(join(history,'0.3.1','.plugin.json'),'{}');
      await assert.rejects(run({...apply,rollback:true}),/Unknown/);
      assert.deepEqual(tree(target),updated);
      assert.equal(locks,3);
    } else {
      await assert.rejects(run({...apply,withMaintenance:async()=>{throw Error('busy');}}),/busy/);
      await assert.rejects(run({...apply,sdk:{...sdk,async installPluginWorkbenches(...args){
        await sdk.installPluginWorkbenches(...args);
        put(join(sdk.workbenchesDir(...args),'ema-friends/index.ts'),'bad stage');
      }}}),/Unknown/);
      assert.deepEqual(tree(target),original);
      await assert.rejects(run({...apply,withMaintenance:async(_,fn)=>{
        put(join(target,'index.ts'),'concurrent edit');return fn();
      }}),/Unknown/);
      assert.equal(readFileSync(join(target,'index.ts'),'utf8'),'concurrent edit');
    }
  }
}
